"use strict";

/**
 * 私有云盘（OpenList / AList 原生只读 API & 通用 WebDAV PROPFIND）纯 JS 内核（v1.1.0「即点即看」）
 * -------------------------------------------------------------------------
 * 架构约束（一核双壳）：
 * 1. 零宿主耦合：绝不 require("obsidian") 或 Node 内置模块；所有网络请求经注入的 request 适配器或 fetch 完成。
 * 2. 100% 只读安全：仅调用 OpenList /api/auth/login（仅凭据换令牌）、/api/fs/list、/api/fs/get 与 WebDAV PROPFIND，
 *    绝不修改云盘文件或暴露明文密码至日志/UI 文案。
 */

const CLOUD_VIDEO_EXTENSIONS = [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm", ".m4v", ".ts"];
const SERIES_HIT_TTL_MS = 10 * 60 * 1000;
const SERIES_MISS_TTL_MS = 2 * 60 * 1000;
const DIR_LIST_TTL_MS = 8 * 60 * 1000;
const JWT_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 7500;
const MAX_SEASON_BUCKET_EXPANSIONS = 6;

const _jwtCache = new Map();
const _dirListCache = new Map();
const _seriesMatchCache = new Map();

function clearCloudBridgeCaches() {
  _jwtCache.clear();
  _dirListCache.clear();
  _seriesMatchCache.clear();
}

function normalizeServerUrl(rawUrl) {
  let s = String(rawUrl || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) {
    s = `http://${s}`;
  }
  s = s.replace(/\/+$/, "");
  try {
    const u = new URL(s);
    if (!u.hostname) return "";
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch (_) {
    return "";
  }
}

function normalizeCloudRootPath(rawPath) {
  let s = String(rawPath || "/").trim().replace(/\\/g, "/");
  if (!s.startsWith("/")) s = `/${s}`;
  s = s.replace(/\/{2,}/g, "/");
  if (s.length > 1) s = s.replace(/\/+$/, "");
  return s || "/";
}

function joinCloudPath(parentPath, childName) {
  const p = normalizeCloudRootPath(parentPath);
  const c = String(childName || "").trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (!c) return p;
  return p === "/" ? `/${c}` : `${p}/${c}`;
}

function encodeUrlPathSegments(posixPath) {
  const clean = normalizeCloudRootPath(posixPath);
  if (clean === "/") return "/";
  return (
    "/" +
    clean
      .slice(1)
      .split("/")
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join("/")
  );
}

function normalizeUnicodeNfc(str) {
  const s = String(str ?? "");
  try {
    return typeof s.normalize === "function" ? s.normalize("NFC") : s;
  } catch (_) {
    return s;
  }
}

function normalizeTitleForCloudMatch(raw) {
  return normalizeUnicodeNfc(String(raw || ""))
    .toLowerCase()
    .replace(/[《》「」『』\[\]()（）【】·・:：\-—_.,!?！？~～/\\|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CN_SEASON_MAP = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function fallbackParseSeasonNumber(rawName) {
  const s = normalizeUnicodeNfc(String(rawName || ""));
  if (!s) return null;
  const cn = s.match(/第\s*([一二三四五六七八九十\d]{1,2})\s*[季期]/);
  if (cn && cn[1]) {
    const n = /^\d+$/.test(cn[1]) ? parseInt(cn[1], 10) : CN_SEASON_MAP[cn[1]];
    if (n >= 1 && n <= 20) return n;
  }
  const sCode = s.match(/(?:^|[\s_\-\[\(])(?:Season\s*(\d{1,2})|(\d)(?:st|nd|rd|th)\s*Season|S(\d{1,2})(?:E\d{1,3}|\b|[\s_\-\]\)]))/i);
  if (sCode) {
    const n = parseInt(sCode[1] || sCode[2] || sCode[3], 10);
    if (n >= 1 && n <= 20) return n;
  }
  return null;
}

function isVideoFileName(fileName) {
  const s = String(fileName || "").trim().toLowerCase();
  const dot = s.lastIndexOf(".");
  if (dot <= 0) return false;
  return CLOUD_VIDEO_EXTENSIONS.includes(s.slice(dot));
}

function fallbackParseVideoEpisodeMeta(fileName) {
  const raw = normalizeUnicodeNfc(String(fileName || "").trim());
  const dot = raw.lastIndexOf(".");
  const ext = dot > 0 ? raw.slice(dot).toLowerCase() : "";
  const baseName = dot > 0 ? raw.slice(0, dot) : raw;
  const resolutionScore = /2160p|4k|uhd/i.test(baseName)
    ? 4
    : /1440p|2k/i.test(baseName)
    ? 3.5
    : /1080p|fhd/i.test(baseName)
    ? 3
    : /720p|hd/i.test(baseName)
    ? 1
    : 2;
  const formatScore = ext === ".mkv" ? 2 : ext === ".mp4" ? 1.5 : 1;

  const techCleaned = baseName
    .replace(/^\s*\[[^\]]*[A-Za-z\u4e00-\u9fa5][^\]]*\]\s*/, " ")
    .replace(/\[[0-9a-fA-F]{8}\]/g, " ")
    .replace(/\[(?:1080|720|2160|1440|576|480)[pPiI]?(?:@\d+(?:\.\d+)?(?:fps)?)?\]/gi, " ")
    .replace(/(?:1920x1080|1280x720|3840x2160|x264|x265|HEVC|AVC|AV1|10bit|8bit|AAC|FLAC|WEB-DL|WebRip|BDRip|BluRay|MP4|MKV)/gi, " ");

  if (
    /(?:^|[\s_\-\[\(])(?:NCOP|NCED|Creditless\s*(?:OP|ED)|Clean\s*(?:OP|ED)|Menu\s*\d*|PV\s*\d*|CM\s*\d*|Trailer\s*\d*|Preview\s*\d*|SP(?:\s*\d*)?|Specials?|Tokuten|映像特典|特典(?:映像|动画)?|下集预告|番宣)(?:v\d+)?(?=$|[\s_\-\]\).])/i.test(
      techCleaned
    ) ||
    /(?:-\s*|\()(?:NC)?(?:OP|ED)(?:\s*ep\s*\d+|\s*\d{1,2}[a-zA-Z]?)(?:v\d+)?(?=$|[\s_\-\]\).])/i.test(techCleaned)
  ) {
    return { episode: null, version: 1, resolutionScore, formatScore, isExtra: true };
  }

  const frac = techCleaned.match(/(?:^|[\s_\-\[\(])(?:(?:S\d{1,2})?E|EP|Episode\s*|第\s*)?(\d{1,3}\.5)(?:v\d+)?(?=$|[\s_\-\]\)])/i);
  if (frac) {
    return { episode: null, version: 1, resolutionScore, formatScore, isExtra: true, fractionalEp: parseFloat(frac[1]) };
  }

  const explicit = techCleaned.match(/(?:^|[\s_\-\[\(])(?:(?:S\d{1,2})?E|EP|Episode)\s*(\d{1,4})(?:v(\d+))?(?=$|[\s_\-\]\)]|[话集話])/i);
  if (explicit && explicit[1]) {
    return { episode: parseInt(explicit[1], 10), version: explicit[2] ? parseInt(explicit[2], 10) : 1, resolutionScore, formatScore, isExtra: false };
  }

  const cnEp = techCleaned.match(/(?:第\s*(\d{1,4})\s*[话集話]?|(\d{1,3})\s*[话集話])(?:v(\d+))?/i);
  if (cnEp && (cnEp[1] || cnEp[2])) {
    return { episode: parseInt(cnEp[1] || cnEp[2], 10), version: cnEp[3] ? parseInt(cnEp[3], 10) : 1, resolutionScore, formatScore, isExtra: false };
  }

  const dash = techCleaned.match(/-\s*(\d{1,3})(?:v(\d+))?(?=\s*[\[\(]|\s+(?:END|Fin|完)\b|\s*$)/i);
  if (dash && dash[1]) {
    return { episode: parseInt(dash[1], 10), version: dash[2] ? parseInt(dash[2], 10) : 1, resolutionScore, formatScore, isExtra: false };
  }

  const brackets = [...techCleaned.matchAll(/\[(\d{1,3})(?:v(\d+))?(?:\s*(?:END|Fin|完|话|集|話))?\]/gi)];
  for (let i = brackets.length - 1; i >= 0; i--) {
    const ep = parseInt(brackets[i][1], 10);
    if (ep >= 0 && ep < 1900 && ep !== 480 && ep !== 576 && ep !== 720 && ep !== 1080) {
      return { episode: ep, version: brackets[i][2] ? parseInt(brackets[i][2], 10) : 1, resolutionScore, formatScore, isExtra: false };
    }
  }

  const delim = techCleaned.match(/(?:[\s_\-\[\(])(\d{1,3})(?:v(\d+))?(?:[\s_\]\)]|$)/);
  if (delim && delim[1]) {
    const ep = parseInt(delim[1], 10);
    if (ep >= 0 && ep < 1900 && ep !== 480 && ep !== 576 && ep !== 720 && ep !== 264 && ep !== 265) {
      return { episode: ep, version: delim[2] ? parseInt(delim[2], 10) : 1, resolutionScore, formatScore, isExtra: false };
    }
  }

  return { episode: null, version: 1, resolutionScore, formatScore, isExtra: false };
}

function base64EncodeUtf8(str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  if (typeof btoa === "function") {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? alphabet[(triple >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? alphabet[triple & 63] : "=";
  }
  return out;
}

async function performHttpRequest(opts, adapter = null) {
  if (adapter && typeof adapter.request === "function") {
    return await adapter.request(opts);
  }
  if (typeof opts.fetcher === "function") {
    return await opts.fetcher(opts.url, {
      method: opts.method || "GET",
      headers: opts.headers || {},
      body: opts.body
    });
  }
  if (typeof fetch !== "function") {
    return { ok: false, status: 0, error: "当前环境缺少 HTTP 请求适配器" };
  }
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS);
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  if (ctrl) {
    timer = setTimeout(() => {
      try { ctrl.abort(); } catch (_) {}
    }, timeoutMs);
  }
  try {
    const resp = await fetch(opts.url, {
      method: opts.method || "GET",
      headers: opts.headers || {},
      body: opts.body,
      signal: ctrl ? ctrl.signal : undefined
    });
    const text = await resp.text().catch(() => "");
    let json = null;
    if (text && /^\s*[\[{]/.test(text)) {
      try { json = JSON.parse(text); } catch (_) {}
    }
    return { ok: resp.ok, status: resp.status, text, json };
  } catch (err) {
    return { ok: false, status: 0, error: /abort|timeout/i.test(String(err?.message || "")) ? "请求超时" : (err?.message || "请求失败") };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function scoreCloudFolderForAnime(folderName, item, opts = {}) {
  const cleanFolder = String(folderName || "").trim();
  if (!cleanFolder) return 0;
  if (/^(?:OP|ED|SP|PV|CM|Menu|Fonts?|Subtitles?|Subs?|Scans?|CDs?|OST|Extras?)$/i.test(cleanFolder)) {
    return 0;
  }
  const parseSeasonFn = typeof opts.parseExplicitSeasonNumber === "function" ? opts.parseExplicitSeasonNumber : fallbackParseSeasonNumber;
  const itemNames = [item?.name, item?.japaneseName].map(normalizeTitleForCloudMatch).filter(Boolean);
  const candNorm = normalizeTitleForCloudMatch(cleanFolder);
  if (!candNorm || itemNames.length === 0) return 0;

  // 剥离尾部常见年份/压制组标签再比较
  const candStripped = normalizeTitleForCloudMatch(
    cleanFolder
      .replace(/^\s*\[[^\]]+\]\s*/, "")
      .replace(/\s*\(\d{4}\)\s*$/g, "")
      .replace(/\s*\[(?:BD|WEB|1080p|2160p|HEVC|AVC|x264|x265)[^\]]*\]/gi, "")
  );

  let bestScore = 0;
  for (const a of itemNames) {
    const compA = a.replace(/\s+/g, "");
    for (const b of [candNorm, candStripped].filter(Boolean)) {
      const compB = b.replace(/\s+/g, "");
      if (!compA || !compB) continue;
      if (a === b || compA === compB) {
        bestScore = Math.max(bestScore, 140);
      } else if (compA.length >= 2 && compB.includes(compA)) {
        const ratio = compA.length / Math.max(compB.length, 1);
        bestScore = Math.max(bestScore, 75 + ratio * 50);
      } else if (compB.length >= 2 && compA.includes(compB)) {
        const ratio = compB.length / Math.max(compA.length, 1);
        bestScore = Math.max(bestScore, 70 + ratio * 48);
      } else {
        const toksA = new Set(a.split(" ").filter((t) => t.length >= 2));
        const toksB = b.split(" ").filter((t) => t.length >= 2);
        if (toksA.size > 0 && toksB.length > 0) {
          let hit = 0;
          for (const t of toksB) {
            if (toksA.has(t)) hit += 1;
          }
          const overlap = hit / Math.max(toksA.size, toksB.length);
          if (overlap >= 0.5) {
            bestScore = Math.max(bestScore, 56 + overlap * 54);
          }
        }
      }
    }
  }

  if (bestScore < 55) return bestScore;

  let bonus = 0;
  const itemYear = parseInt(item?.year, 10);
  const yearMatch = cleanFolder.match(/(?:19|20)\d{2}/);
  if (Number.isFinite(itemYear) && yearMatch) {
    const candYear = parseInt(yearMatch[0], 10);
    if (candYear === itemYear) bonus += 14;
    else if (Math.abs(candYear - itemYear) <= 1) bonus += 4;
    else bonus -= 8;
  }

  const itemSeason = parseSeasonFn(item?.name || "");
  const candSeason = parseSeasonFn(cleanFolder);
  if (itemSeason && candSeason) {
    bonus += itemSeason === candSeason ? 24 : -36;
  } else if (!itemSeason && candSeason && candSeason >= 2) {
    bonus -= 22;
  }

  return bestScore + bonus;
}

function isSeasonArchiveBucketName(dirName) {
  const s = String(dirName || "").trim();
  if (!s) return false;
  return (
    /^(?:19|20)\d{2}(?:[-年_./\s]*(?:0?[1-9]|1[0-2])月?(?:新番)?)?$/.test(s) ||
    /^(?:19|20)\d{2}\s*年?\s*[春夏秋冬](?:季?新番)?$/.test(s) ||
    /^(?:0?[1-9]|1[0-2])月新番$/.test(s) ||
    /^(?:春季?|夏季?|秋季?|冬季?|新番|连载中|追番)$/.test(s)
  );
}

function scoreArchiveBucketPriority(dirName, item) {
  const s = String(dirName || "").trim();
  let score = isSeasonArchiveBucketName(s) ? 10 : 0;
  const yearMatch = String(item?.year || item?.airDate || "").match(/^(19|20)\d{2}/);
  const yearStr = yearMatch ? yearMatch[0] : "";
  if (yearStr && s.includes(yearStr)) score += 30;
  const seasonStr = item?.season ? String(item.season).replace(/新番$/, "").trim() : "";
  if (seasonStr && s.includes(seasonStr)) score += 15;
  return score;
}

function pickBestCloudEpisodeFile(entries, targetEp, opts = {}) {
  const files = (Array.isArray(entries) ? entries : []).filter((e) => e && !e.isDir && isVideoFileName(e.name));
  if (files.length === 0) return null;

  const parseMetaFn = typeof opts.parseVideoEpisodeMeta === "function" ? opts.parseVideoEpisodeMeta : fallbackParseVideoEpisodeMeta;
  const ep = Math.max(1, parseInt(targetEp, 10) || 1);
  const candidates = [];

  for (const f of files) {
    const meta = parseMetaFn(f.name) || fallbackParseVideoEpisodeMeta(f.name);
    if (meta.isExtra) continue;
    candidates.push({ file: f, meta });
  }

  const exact = candidates.filter((c) => Number(c.meta.episode) === ep);
  if (exact.length > 0) {
    exact.sort((a, b) => {
      if ((b.meta.version || 1) !== (a.meta.version || 1)) return (b.meta.version || 1) - (a.meta.version || 1);
      if ((b.meta.resolutionScore || 0) !== (a.meta.resolutionScore || 0)) return (b.meta.resolutionScore || 0) - (a.meta.resolutionScore || 0);
      return (b.meta.formatScore || 0) - (a.meta.formatScore || 0);
    });
    return exact[0];
  }

  if (candidates.length === 1 && ep === 1) {
    return candidates[0];
  }

  return null;
}

/* ==================== OpenList / AList 原生只读通道 ==================== */

function resolveOpenListAuthMode(cfg) {
  const mode = String(cfg?.authMode || "").trim().toLowerCase();
  if (mode === "none" || mode === "guest") return "none";
  if (mode === "password") return "password";
  if (mode === "token") return "token";
  if (String(cfg?.apiKey || cfg?.token || "").trim()) return "token";
  if (String(cfg?.username || "").trim() && String(cfg?.password || "").trim()) return "password";
  return "none";
}

async function obtainOpenListToken(cfg, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  if (!baseUrl) return { ok: false, error: "请先填写有效的 OpenList / AList 服务器地址" };
  const mode = resolveOpenListAuthMode(cfg);
  if (mode === "none") return { ok: true, token: "" };
  if (mode === "token") {
    const t = String(cfg?.apiKey || cfg?.token || "").trim();
    return t ? { ok: true, token: t } : { ok: false, error: "当前认证模式为永久令牌，请填写 Token" };
  }

  const username = String(cfg?.username || "").trim();
  const password = String(cfg?.password || "");
  if (!username || !password) {
    return { ok: false, error: "请填写 OpenList 用户名与密码" };
  }

  const cacheKey = `${baseUrl}|${username}`;
  const now = Date.now();
  if (!opts.forceRefresh && _jwtCache.has(cacheKey)) {
    const cached = _jwtCache.get(cacheKey);
    if (cached && cached.token && cached.expiresAt > now) {
      return { ok: true, token: cached.token };
    }
    _jwtCache.delete(cacheKey);
  }

  const loginRes = await performHttpRequest(
    {
      url: `${baseUrl}/api/auth/login`,
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ username, password }),
      timeoutMs: opts.timeoutMs,
      fetcher: opts.fetcher
    },
    opts.adapter
  );

  const data = loginRes?.json || (typeof loginRes?.data === "object" ? loginRes.data : null);
  const token = String(data?.data?.token || "").trim();
  if (loginRes?.ok && Number(data?.code) === 200 && token) {
    _jwtCache.set(cacheKey, { token, expiresAt: now + JWT_TOKEN_TTL_MS });
    return { ok: true, token };
  }
  return {
    ok: false,
    status: loginRes?.status || 0,
    error: data?.message || loginRes?.error || "OpenList 登录鉴权失败"
  };
}

async function openListApiPost(cfg, apiPath, payload, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  if (!baseUrl) return { ok: false, error: "OpenList 服务器地址无效" };
  const authMode = resolveOpenListAuthMode(cfg);

  const runOnce = async (forceRefreshToken) => {
    const authRes = await obtainOpenListToken(cfg, Object.assign({}, opts, { forceRefresh: forceRefreshToken }));
    if (!authRes.ok) return authRes;
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (authRes.token) headers.Authorization = authRes.token;

    const res = await performHttpRequest(
      {
        url: `${baseUrl}${apiPath}`,
        method: "POST",
        headers,
        body: JSON.stringify(payload || {}),
        timeoutMs: opts.timeoutMs,
        fetcher: opts.fetcher
      },
      opts.adapter
    );
    const json = res?.json || (typeof res?.data === "object" ? res.data : null);
    const apiCode = json && json.code !== undefined ? Number(json.code) : res?.status;
    return { ok: Boolean(res?.ok && apiCode === 200), status: res?.status || 0, apiCode, json, error: json?.message || res?.error };
  };

  let first = await runOnce(false);
  if (!first.ok && authMode === "password" && (first.status === 401 || first.apiCode === 401)) {
    first = await runOnce(true);
  }
  return first;
}

async function listOpenListDirectory(cfg, dirPath, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  const normDir = normalizeCloudRootPath(dirPath);
  const cacheKey = `openlist|${baseUrl}|${normDir}`;
  const now = Date.now();
  if (!opts.bypassCache && _dirListCache.has(cacheKey)) {
    const cached = _dirListCache.get(cacheKey);
    if (cached && cached.expiresAt > now) return { ok: true, entries: cached.entries, fromCache: true };
    _dirListCache.delete(cacheKey);
  }

  const res = await openListApiPost(
    cfg,
    "/api/fs/list",
    { path: normDir, password: "", page: 1, per_page: 200, refresh: false },
    opts
  );
  if (!res.ok) {
    return { ok: false, status: res.status || 0, error: res.error || "读取 OpenList 目录失败" };
  }
  const rawContent = Array.isArray(res.json?.data?.content) ? res.json.data.content : [];
  const entries = rawContent
    .filter((it) => it && it.name)
    .map((it) => ({
      name: String(it.name),
      path: joinCloudPath(normDir, it.name),
      isDir: Boolean(it.is_dir),
      size: Number(it.size) || 0,
      modified: String(it.modified || ""),
      sign: String(it.sign || "")
    }));
  _dirListCache.set(cacheKey, { entries, expiresAt: now + DIR_LIST_TTL_MS });
  return { ok: true, entries, fromCache: false };
}

async function testOpenListConnection(cfg, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  if (!baseUrl) {
    return { ok: false, error: "请先填写有效的 OpenList / AList 地址（例如 http://192.168.1.10:5233）" };
  }
  const rootPath = normalizeCloudRootPath(cfg?.rootPath || "/");
  const listRes = await listOpenListDirectory(cfg, rootPath, Object.assign({}, opts, { bypassCache: true }));
  if (!listRes.ok) {
    return { ok: false, status: listRes.status, error: listRes.error || "无法连接到 OpenList 服务器" };
  }

  let siteTitle = "OpenList";
  let version = "";
  try {
    const pubRes = await performHttpRequest(
      {
        url: `${baseUrl}/api/public/settings`,
        method: "GET",
        headers: { Accept: "application/json" },
        timeoutMs: Math.min(3000, Number(opts.timeoutMs) || 3000),
        fetcher: opts.fetcher
      },
      opts.adapter
    );
    const pJson = pubRes?.json || pubRes?.data;
    if (pJson?.code === 200 && pJson?.data) {
      if (pJson.data.site_title) siteTitle = String(pJson.data.site_title).trim();
      if (pJson.data.version) version = String(pJson.data.version).trim();
    }
  } catch (_) {}

  return {
    ok: true,
    serverType: "openlist",
    serverLabel: "OpenList",
    serverName: siteTitle || "OpenList",
    version,
    rootPath,
    entryCount: listRes.entries.length
  };
}

async function resolveOpenListEpisode(cfg, item, targetEp = 1, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  const rootPath = normalizeCloudRootPath(cfg?.rootPath || "/");
  if (!baseUrl) return { found: false, reason: "incomplete_config", serverLabel: "OpenList" };
  if (!item || (!item.name && !item.japaneseName)) return { found: false, reason: "invalid_item", serverLabel: "OpenList" };

  const epNum = Math.max(1, parseInt(targetEp, 10) || 1);
  const now = Date.now();
  const seriesKey = `openlist|${baseUrl}|${rootPath}|${item.subjectId || normalizeTitleForCloudMatch(item.name || item.japaneseName)}`;
  let matchedFolder = null;
  let fromSeriesCache = false;

  if (!opts.bypassCache && _seriesMatchCache.has(seriesKey)) {
    const cached = _seriesMatchCache.get(seriesKey);
    if (cached && cached.expiresAt > now) {
      matchedFolder = cached.folder;
      fromSeriesCache = true;
    } else {
      _seriesMatchCache.delete(seriesKey);
    }
  }

  if (!fromSeriesCache) {
    const rootList = await listOpenListDirectory(cfg, rootPath, opts);
    if (!rootList.ok) {
      return { found: false, reason: "network_error", error: rootList.error, serverLabel: "OpenList" };
    }
    const dirs = rootList.entries.filter((e) => e.isDir);
    let bestDir = null;
    let bestScore = 0;

    for (const d of dirs) {
      const sc = scoreCloudFolderForAnime(d.name, item, opts);
      if (sc > bestScore) {
        bestScore = sc;
        bestDir = d;
      }
    }

    // 有界展开一层季度归档目录（如 2026年10月）
    if (bestScore < 120) {
      const buckets = dirs
        .map((d) => ({ dir: d, prio: scoreArchiveBucketPriority(d.name, item) }))
        .filter((b) => b.prio > 0)
        .sort((a, b) => b.prio - a.prio)
        .slice(0, MAX_SEASON_BUCKET_EXPANSIONS);

      for (const b of buckets) {
        const sub = await listOpenListDirectory(cfg, b.dir.path, opts);
        if (!sub.ok) continue;
        for (const sd of sub.entries.filter((e) => e.isDir)) {
          const sc = scoreCloudFolderForAnime(sd.name, item, opts);
          if (sc > bestScore) {
            bestScore = sc;
            bestDir = sd;
          }
        }
        if (bestScore >= 135) break;
      }
    }

    matchedFolder = bestScore >= 65 ? bestDir : null;
    _seriesMatchCache.set(seriesKey, {
      folder: matchedFolder,
      expiresAt: now + (matchedFolder ? SERIES_HIT_TTL_MS : SERIES_MISS_TTL_MS)
    });
  }

  if (!matchedFolder || !matchedFolder.path) {
    return { found: false, reason: "series_not_found", serverLabel: "OpenList", fromCache: fromSeriesCache };
  }

  const epListRes = await listOpenListDirectory(cfg, matchedFolder.path, opts);
  if (!epListRes.ok) {
    return { found: false, reason: "episodes_fetch_error", error: epListRes.error, serverLabel: "OpenList" };
  }

  let epPick = pickBestCloudEpisodeFile(epListRes.entries, epNum, opts);
  if (!epPick) {
    const parseSeasonFn = typeof opts.parseExplicitSeasonNumber === "function" ? opts.parseExplicitSeasonNumber : fallbackParseSeasonNumber;
    const prefSeason = parseSeasonFn(item.name || "") || 1;
    const subDirs = epListRes.entries
      .filter((e) => e.isDir && !/^(?:OP|ED|SP|PV|Menu|Fonts?|Subs?|Subtitles?|Scans?)$/i.test(e.name))
      .sort((a, b) => {
        const sa = parseSeasonFn(a.name);
        const sb = parseSeasonFn(b.name);
        return (sb === prefSeason ? 1 : 0) - (sa === prefSeason ? 1 : 0);
      })
      .slice(0, 3);
    for (const sd of subDirs) {
      const subRes = await listOpenListDirectory(cfg, sd.path, opts);
      if (!subRes.ok) continue;
      epPick = pickBestCloudEpisodeFile(subRes.entries, epNum, opts);
      if (epPick) break;
    }
  }

  if (!epPick || !epPick.file) {
    return {
      found: false,
      reason: "episode_not_found",
      requestedEpisode: epNum,
      seriesName: matchedFolder.name,
      serverLabel: "OpenList"
    };
  }

  const getRes = await openListApiPost(cfg, "/api/fs/get", { path: epPick.file.path, password: "" }, opts);
  const fileInfo = getRes.ok ? getRes.json?.data : null;
  let rawUrl = String(fileInfo?.raw_url || "").trim();
  const sign = String(fileInfo?.sign || epPick.file.sign || "").trim();
  if (!rawUrl) {
    rawUrl = `${baseUrl}/d${encodeUrlPathSegments(epPick.file.path)}${sign ? `?sign=${encodeURIComponent(sign)}` : ""}`;
  } else if (rawUrl.startsWith("/")) {
    rawUrl = `${baseUrl}${rawUrl}`;
  }

  const webUrl = `${baseUrl}${encodeUrlPathSegments(epPick.file.path)}`;
  return {
    found: true,
    serverType: "openlist",
    serverLabel: "OpenList",
    serverName: cfg?.serverName || "OpenList",
    seriesId: matchedFolder.path,
    seriesName: matchedFolder.name || item.name || "",
    episodeId: epPick.file.path,
    episodeName: epPick.file.name,
    episodeNumber: epNum,
    directStreamUrl: rawUrl,
    downloadUrl: rawUrl,
    webUrl,
    needsAuthHeaders: false,
    fromCache: fromSeriesCache && epListRes.fromCache
  };
}

/* ==================== 通用 WebDAV 只读通道（PROPFIND） ==================== */

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function buildWebDavHeaders(cfg, depth = 1) {
  const headers = {
    Depth: String(depth),
    "Content-Type": "application/xml; charset=utf-8",
    Accept: "application/xml, text/xml, */*"
  };
  const user = String(cfg?.username || "");
  const pass = String(cfg?.password || "");
  if (user || pass) {
    headers.Authorization = `Basic ${base64EncodeUtf8(`${user}:${pass}`)}`;
  }
  return headers;
}

function parseWebDavPropfindXml(xmlText, requestUrl) {
  const xml = String(xmlText || "");
  if (!xml) return [];
  let reqOrigin = "";
  let reqPathname = "/";
  try {
    const u = new URL(requestUrl);
    reqOrigin = `${u.protocol}//${u.host}`;
    reqPathname = decodeURIComponent(u.pathname || "/").replace(/\/+$/, "") || "/";
  } catch (_) {}

  const entries = [];
  const respRx = /<(?:[A-Za-z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?response>/gi;
  let m;
  while ((m = respRx.exec(xml)) !== null) {
    const block = m[1];
    const hrefMatch = block.match(/<(?:[A-Za-z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?href>/i);
    if (!hrefMatch || !hrefMatch[1]) continue;
    const rawHref = decodeXmlEntities(hrefMatch[1].trim());
    let hrefPath = rawHref;
    let fullUrl = rawHref;
    try {
      if (/^https?:\/\//i.test(rawHref)) {
        const hu = new URL(rawHref);
        hrefPath = hu.pathname || "/";
        fullUrl = rawHref;
      } else {
        hrefPath = rawHref.startsWith("/") ? rawHref : `/${rawHref}`;
        fullUrl = reqOrigin ? `${reqOrigin}${hrefPath}` : rawHref;
      }
    } catch (_) {}

    let decodedPath = hrefPath;
    try { decodedPath = decodeURIComponent(hrefPath); } catch (_) {}
    const cleanPath = decodedPath.replace(/\/+$/, "") || "/";
    if (cleanPath === reqPathname) {
      continue;
    }

    const dispMatch = block.match(/<(?:[A-Za-z0-9_-]+:)?displayname\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?displayname>/i);
    const isDir = /<(?:[A-Za-z0-9_-]+:)?collection\b[^>]*\/?>/i.test(block) || rawHref.endsWith("/");
    const lenMatch = block.match(/<(?:[A-Za-z0-9_-]+:)?getcontentlength\b[^>]*>(\d+)<\/(?:[A-Za-z0-9_-]+:)?getcontentlength>/i);
    const segName = cleanPath.split("/").filter(Boolean).pop() || "";
    const name = (dispMatch && dispMatch[1] ? decodeXmlEntities(dispMatch[1].trim()) : "") || segName;
    if (!name) continue;

    entries.push({
      name,
      path: cleanPath,
      url: isDir && !fullUrl.endsWith("/") ? `${fullUrl}/` : fullUrl,
      isDir,
      size: lenMatch && lenMatch[1] ? Number(lenMatch[1]) || 0 : 0
    });
  }
  return entries;
}

async function listWebDavDirectory(cfg, dirUrl, opts = {}) {
  const cleanUrl = normalizeServerUrl(dirUrl);
  if (!cleanUrl) return { ok: false, error: "WebDAV 地址无效" };
  const targetUrl = cleanUrl.endsWith("/") ? cleanUrl : `${cleanUrl}/`;
  const cacheKey = `webdav|${targetUrl}`;
  const now = Date.now();
  if (!opts.bypassCache && _dirListCache.has(cacheKey)) {
    const cached = _dirListCache.get(cacheKey);
    if (cached && cached.expiresAt > now) return { ok: true, entries: cached.entries, fromCache: true };
    _dirListCache.delete(cacheKey);
  }

  const propBody =
    '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>';
  const res = await performHttpRequest(
    {
      url: targetUrl,
      method: "PROPFIND",
      headers: buildWebDavHeaders(cfg, 1),
      body: propBody,
      timeoutMs: opts.timeoutMs,
      fetcher: opts.fetcher
    },
    opts.adapter
  );

  if (res?.status === 401 || res?.status === 403) {
    return { ok: false, status: res.status, error: "WebDAV 账号或密码验证未通过（HTTP 401/403）" };
  }
  if (!res?.ok && res?.status !== 207) {
    return { ok: false, status: res?.status || 0, error: res?.error || `WebDAV 返回 HTTP ${res?.status || "异常"}` };
  }

  const entries = parseWebDavPropfindXml(res?.text || "", targetUrl);
  _dirListCache.set(cacheKey, { entries, expiresAt: now + DIR_LIST_TTL_MS });
  return { ok: true, entries, fromCache: false };
}

async function testWebDavConnection(cfg, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  if (!baseUrl) {
    return { ok: false, error: "请先填写有效的 WebDAV 目录地址（例如 https://dav.example.com/anime/）" };
  }
  const res = await listWebDavDirectory(cfg, baseUrl, Object.assign({}, opts, { bypassCache: true }));
  if (!res.ok) return res;
  let hostName = "WebDAV";
  try { hostName = new URL(baseUrl).host || "WebDAV"; } catch (_) {}
  return {
    ok: true,
    serverType: "webdav",
    serverLabel: "WebDAV",
    serverName: hostName,
    entryCount: res.entries.length
  };
}

async function resolveWebDavEpisode(cfg, item, targetEp = 1, opts = {}) {
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  if (!baseUrl) return { found: false, reason: "incomplete_config", serverLabel: "WebDAV" };
  if (!item || (!item.name && !item.japaneseName)) return { found: false, reason: "invalid_item", serverLabel: "WebDAV" };

  const epNum = Math.max(1, parseInt(targetEp, 10) || 1);
  const now = Date.now();
  const seriesKey = `webdav|${baseUrl}|${item.subjectId || normalizeTitleForCloudMatch(item.name || item.japaneseName)}`;
  let matchedFolder = null;
  let fromSeriesCache = false;

  if (!opts.bypassCache && _seriesMatchCache.has(seriesKey)) {
    const cached = _seriesMatchCache.get(seriesKey);
    if (cached && cached.expiresAt > now) {
      matchedFolder = cached.folder;
      fromSeriesCache = true;
    } else {
      _seriesMatchCache.delete(seriesKey);
    }
  }

  if (!fromSeriesCache) {
    const rootList = await listWebDavDirectory(cfg, baseUrl, opts);
    if (!rootList.ok) {
      return { found: false, reason: "network_error", error: rootList.error, serverLabel: "WebDAV" };
    }
    const dirs = rootList.entries.filter((e) => e.isDir);
    let bestDir = null;
    let bestScore = 0;
    for (const d of dirs) {
      const sc = scoreCloudFolderForAnime(d.name, item, opts);
      if (sc > bestScore) {
        bestScore = sc;
        bestDir = d;
      }
    }
    if (bestScore < 120) {
      const buckets = dirs
        .map((d) => ({ dir: d, prio: scoreArchiveBucketPriority(d.name, item) }))
        .filter((b) => b.prio > 0)
        .sort((a, b) => b.prio - a.prio)
        .slice(0, MAX_SEASON_BUCKET_EXPANSIONS);
      for (const b of buckets) {
        const sub = await listWebDavDirectory(cfg, b.dir.url, opts);
        if (!sub.ok) continue;
        for (const sd of sub.entries.filter((e) => e.isDir)) {
          const sc = scoreCloudFolderForAnime(sd.name, item, opts);
          if (sc > bestScore) {
            bestScore = sc;
            bestDir = sd;
          }
        }
        if (bestScore >= 135) break;
      }
    }
    matchedFolder = bestScore >= 65 ? bestDir : null;
    _seriesMatchCache.set(seriesKey, {
      folder: matchedFolder,
      expiresAt: now + (matchedFolder ? SERIES_HIT_TTL_MS : SERIES_MISS_TTL_MS)
    });
  }

  if (!matchedFolder || !matchedFolder.url) {
    return { found: false, reason: "series_not_found", serverLabel: "WebDAV", fromCache: fromSeriesCache };
  }

  const epListRes = await listWebDavDirectory(cfg, matchedFolder.url, opts);
  if (!epListRes.ok) {
    return { found: false, reason: "episodes_fetch_error", error: epListRes.error, serverLabel: "WebDAV" };
  }

  let epPick = pickBestCloudEpisodeFile(epListRes.entries, epNum, opts);
  if (!epPick) {
    const parseSeasonFn = typeof opts.parseExplicitSeasonNumber === "function" ? opts.parseExplicitSeasonNumber : fallbackParseSeasonNumber;
    const prefSeason = parseSeasonFn(item.name || "") || 1;
    const subDirs = epListRes.entries
      .filter((e) => e.isDir && !/^(?:OP|ED|SP|PV|Menu|Fonts?|Subs?|Subtitles?|Scans?)$/i.test(e.name))
      .sort((a, b) => {
        const sa = parseSeasonFn(a.name);
        const sb = parseSeasonFn(b.name);
        return (sb === prefSeason ? 1 : 0) - (sa === prefSeason ? 1 : 0);
      })
      .slice(0, 3);
    for (const sd of subDirs) {
      const subRes = await listWebDavDirectory(cfg, sd.url, opts);
      if (!subRes.ok) continue;
      epPick = pickBestCloudEpisodeFile(subRes.entries, epNum, opts);
      if (epPick) break;
    }
  }

  if (!epPick || !epPick.file) {
    return {
      found: false,
      reason: "episode_not_found",
      requestedEpisode: epNum,
      seriesName: matchedFolder.name,
      serverLabel: "WebDAV"
    };
  }

  const hasAuth = Boolean(String(cfg?.username || "") || String(cfg?.password || ""));
  return {
    found: true,
    serverType: "webdav",
    serverLabel: "WebDAV",
    serverName: cfg?.serverName || "WebDAV",
    seriesId: matchedFolder.path,
    seriesName: matchedFolder.name || item.name || "",
    episodeId: epPick.file.path,
    episodeName: epPick.file.name,
    episodeNumber: epNum,
    directStreamUrl: epPick.file.url,
    downloadUrl: epPick.file.url,
    webUrl: epPick.file.url,
    needsAuthHeaders: hasAuth,
    authBasicToken: hasAuth ? base64EncodeUtf8(`${String(cfg?.username || "")}:${String(cfg?.password || "")}`) : "",
    fromCache: fromSeriesCache && epListRes.fromCache
  };
}

function peekCachedCloudMatch(cfg, item) {
  const serverType = String(cfg?.serverType || "").toLowerCase();
  const baseUrl = normalizeServerUrl(cfg?.serverUrl);
  if (!baseUrl || !item) return null;
  const now = Date.now();
  let key = "";
  if (serverType === "openlist") {
    const rootPath = normalizeCloudRootPath(cfg?.rootPath || "/");
    key = `openlist|${baseUrl}|${rootPath}|${item.subjectId || normalizeTitleForCloudMatch(item.name || item.japaneseName)}`;
  } else if (serverType === "webdav") {
    key = `webdav|${baseUrl}|${item.subjectId || normalizeTitleForCloudMatch(item.name || item.japaneseName)}`;
  } else {
    return null;
  }
  const cached = _seriesMatchCache.get(key);
  if (cached && cached.expiresAt > now && cached.folder) {
    return {
      found: true,
      serverType,
      serverLabel: serverType === "openlist" ? "OpenList" : "WebDAV",
      seriesName: cached.folder.name
    };
  }
  return null;
}

/* ==================== 移动端串流协议与系统离线下载 ==================== */

function buildMobilePlayerStreamSchemes(playerKind, streamUrl, env = {}) {
  const cleanUrl = String(streamUrl || "").trim();
  if (!cleanUrl) return [];
  const kind = String(playerKind || "vlc").trim().toLowerCase();
  const isIos = Boolean(env.isIos);
  const enc = encodeURIComponent(cleanUrl);

  if (kind === "infuse") {
    return [`infuse://x-callback-url/play?url=${enc}`];
  }
  if (kind === "nplayer") {
    return [`nplayer-${cleanUrl}`];
  }
  if (kind === "mpv") {
    return [`mpv://${enc}`];
  }
  if (kind === "vlc") {
    if (isIos) {
      return [`vlc-x-callback://x-callback-url/stream?url=${enc}`];
    }
    const stripped = cleanUrl.replace(/^https?:\/\//i, "");
    return [`vlc://${stripped}`, `vlc-x-callback://x-callback-url/stream?url=${enc}`];
  }
  return [];
}

function buildCloudOfflineDownloadUrl(resolved, cfg = {}) {
  if (!resolved || !resolved.found) return "";
  const sType = String(resolved.serverType || cfg?.serverType || "").toLowerCase();
  if (sType === "openlist" || sType === "webdav") {
    return String(resolved.downloadUrl || resolved.directStreamUrl || "").trim();
  }
  const base = normalizeServerUrl(cfg?.serverUrl);
  const epId = String(resolved.episodeId || "").trim();
  const key = String(cfg?.apiKey || "").trim();
  if (base && epId) {
    return `${base}/Videos/${encodeURIComponent(epId)}/Download${key ? `?api_key=${encodeURIComponent(key)}` : ""}`;
  }
  return String(resolved.directStreamUrl || "").trim();
}

module.exports = {
  CLOUD_VIDEO_EXTENSIONS,
  clearCloudBridgeCaches,
  normalizeServerUrl,
  normalizeCloudRootPath,
  joinCloudPath,
  encodeUrlPathSegments,
  normalizeTitleForCloudMatch,
  scoreCloudFolderForAnime,
  pickBestCloudEpisodeFile,
  resolveOpenListAuthMode,
  obtainOpenListToken,
  testOpenListConnection,
  resolveOpenListEpisode,
  parseWebDavPropfindXml,
  testWebDavConnection,
  resolveWebDavEpisode,
  peekCachedCloudMatch,
  buildMobilePlayerStreamSchemes,
  buildCloudOfflineDownloadUrl
};
