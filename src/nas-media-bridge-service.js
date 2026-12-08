/**
 * NAS 媒体库（Emby / Jellyfin）轻量只读桥接服务（v1.0.0「典藏加冕礼」）
 * -------------------------------------------------------------------------
 * 设计原则（遵循克制边界）：
 * 1. 默认关闭（enabled: false），设置页默认折叠收纳，纯本地硬盘用户零干扰、零网络请求。
 * 2. 只读感知与匹配：仅调用 Emby / Jellyfin 标准只读查询接口（/System/Info、/Users、/Items、/Shows/.../Episodes），
 *    绝不修改、刮削或写入 NAS 端任何媒体状态。
 * 3. 外置播放器直连串流：桌面端命中时复用用户已选本地播放器（PotPlayer / MPV / VLC / MPC）直接拉起 HTTP 串流；
 *    使用 MPV / IINA 时自动挂载命名管道 IPC，使伴随手札胶囊与自动进度识别继续无缝工作；
 *    移动端或未装支持串流的桌面播放器时优雅在浏览器打开 Emby / Jellyfin 网页播放端。
 * 4. 跨端安全：严禁裸调 Node 内置模块，统一经 ./platform-env.js 安全按需加载。
 */
"use strict";

const {
  tryRequireNode,
  isDesktopNodeAvailable,
  isMobileEnv,
  isIosEnv,
  isAndroidEnv,
  openExternalUrlInSystemBrowser,
  openExternalSchemeWithFallback,
  normalizeUnicodeNfc
} = require("./platform-env.js");
const noteUtils = require("./note-utils.js");
const cloudCore = require("./cloud-storage-bridge-core.js");

let obsidianMod = null;
try {
  obsidianMod = require("obsidian");
} catch (_) {}

const DEFAULT_NAS_BRIDGE_SETTINGS = {
  enabled: false,
  serverType: "jellyfin", // "jellyfin" | "emby" | "openlist" | "webdav"
  serverUrl: "",
  apiKey: "",
  userId: "",
  serverName: "",
  serverId: "",
  rootPath: "/",
  authMode: "token", // "none" | "token" | "password" (OpenList)
  username: "",
  password: "",
  mobilePlayer: "vlc", // "vlc" | "infuse" | "nplayer" | "mpv" | "web"
  lastTestedAtMs: 0
};

const SERIES_CACHE_HIT_TTL_MS = 10 * 60 * 1000;
const SERIES_CACHE_MISS_TTL_MS = 2 * 60 * 1000;
const EPISODES_CACHE_TTL_MS = 8 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 7500;

const _seriesCache = new Map();
const _episodesCache = new Map();

/* ==================== 配置规范化与缓存管理 ==================== */

function normalizeServerType(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "emby") return "emby";
  if (s === "openlist" || s === "alist") return "openlist";
  if (s === "webdav" || s === "dav") return "webdav";
  return "jellyfin";
}

function normalizeMobilePlayerPreference(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "infuse" || s === "nplayer" || s === "mpv" || s === "web" || s === "vlc") return s;
  return "vlc";
}

function normalizeServerUrl(rawUrl) {
  return cloudCore.normalizeServerUrl(rawUrl);
}

function ensureNasBridgeSettings(plugin) {
  if (!plugin || !plugin.settings || typeof plugin.settings !== "object") {
    return Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS);
  }
  const raw =
    plugin.settings.nasBridge && typeof plugin.settings.nasBridge === "object"
      ? plugin.settings.nasBridge
      : {};
  const target =
    plugin.settings.nasBridge &&
    typeof plugin.settings.nasBridge === "object" &&
    !Array.isArray(plugin.settings.nasBridge)
      ? plugin.settings.nasBridge
      : (plugin.settings.nasBridge = {});
  const authModeRaw = String(raw.authMode || "").trim().toLowerCase();
  const authMode = authModeRaw === "none" || authModeRaw === "password" ? authModeRaw : "token";
  Object.assign(target, {
    enabled: raw.enabled === true,
    serverType: normalizeServerType(raw.serverType),
    serverUrl: String(raw.serverUrl || "").trim(),
    apiKey: String(raw.apiKey || "").trim(),
    userId: String(raw.userId || "").trim(),
    serverName: String(raw.serverName || "").trim(),
    serverId: String(raw.serverId || "").trim(),
    rootPath: cloudCore.normalizeCloudRootPath(raw.rootPath || "/"),
    authMode,
    username: String(raw.username || "").trim(),
    password: String(raw.password || ""),
    mobilePlayer: normalizeMobilePlayerPreference(raw.mobilePlayer),
    lastTestedAtMs: Number(raw.lastTestedAtMs) || 0
  });
  return target;
}

function isNasBridgeEnabled(pluginOrCfg) {
  const cfg =
    pluginOrCfg && pluginOrCfg.settings
      ? ensureNasBridgeSettings(pluginOrCfg)
      : Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS, pluginOrCfg || {});
  if (cfg.enabled !== true || !normalizeServerUrl(cfg.serverUrl)) return false;
  const st = normalizeServerType(cfg.serverType);
  if (st === "openlist") {
    const am = cloudCore.resolveOpenListAuthMode(cfg);
    if (am === "token") return Boolean(String(cfg.apiKey || "").trim());
    if (am === "password") return Boolean(String(cfg.username || "").trim() && String(cfg.password || ""));
    return true;
  }
  if (st === "webdav") {
    return true;
  }
  return Boolean(String(cfg.apiKey || "").trim());
}

function getNasServerLabel(serverType) {
  const st = normalizeServerType(serverType);
  if (st === "emby") return "Emby";
  if (st === "openlist") return "OpenList";
  if (st === "webdav") return "WebDAV";
  return "Jellyfin";
}

function clearNasBridgeCache() {
  _seriesCache.clear();
  _episodesCache.clear();
  cloudCore.clearCloudBridgeCaches();
}

/* ==================== HTTP 只读请求封装（兼容 Obsidian requestUrl 与测试桩） ==================== */

function buildNasAuthHeaders(apiKey) {
  const key = String(apiKey || "").trim();
  const headers = {
    Accept: "application/json"
  };
  if (key) {
    headers["X-Emby-Token"] = key;
    headers["X-MediaBrowser-Token"] = key;
    headers.Authorization = `MediaBrowser Client="Bangumi Manager", Device="Obsidian", DeviceId="bangumi-manager-v1", Version="1.0.0", Token="${key}"`;
  }
  return headers;
}

async function nasRequestJson(baseUrl, apiPath, apiKey, opts = {}) {
  const cleanBase = normalizeServerUrl(baseUrl);
  if (!cleanBase) {
    return { ok: false, status: 0, error: "NAS 服务器地址格式无效" };
  }
  const cleanPath = String(apiPath || "").startsWith("/") ? apiPath : `/${apiPath}`;
  const url = `${cleanBase}${cleanPath}`;
  const headers = buildNasAuthHeaders(apiKey);
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || REQUEST_TIMEOUT_MS);

  if (typeof opts.fetcher === "function") {
    try {
      const res = await opts.fetcher(url, { method: "GET", headers });
      const status = Number(res?.status) || (res?.ok ? 200 : 500);
      const data = res?.json !== undefined ? res.json : res?.data !== undefined ? res.data : null;
      if (status >= 200 && status < 300) {
        return { ok: true, status, data };
      }
      return { ok: false, status, error: `服务器返回 HTTP ${status}`, data };
    } catch (err) {
      return { ok: false, status: 0, error: err?.message || "网络请求失败" };
    }
  }

  let timer = null;
  try {
    const reqUrlFn = obsidianMod && typeof obsidianMod.requestUrl === "function" ? obsidianMod.requestUrl : null;
    if (reqUrlFn) {
      const reqPromise = reqUrlFn({
        url,
        method: "GET",
        headers,
        throw: false
      });
      reqPromise.catch(() => {});
      const resp = await Promise.race([
        reqPromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("连接超时，请检查局域网地址或端口")), timeoutMs);
        })
      ]);
      const status = Number(resp?.status) || 0;
      if (status >= 200 && status < 300) {
        let data = resp?.json;
        if (data === undefined && typeof resp?.text === "string" && resp.text.trim()) {
          try {
            data = JSON.parse(resp.text);
          } catch (_) {
            data = null;
          }
        }
        return { ok: true, status, data };
      }
      if (status === 401 || status === 403) {
        return { ok: false, status, error: "API 密钥无权访问（HTTP 401/403），请检查密钥是否正确" };
      }
      return { ok: false, status, error: `服务器返回 HTTP ${status || "未知状态"}` };
    }

    if (typeof fetch === "function") {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      timer = setTimeout(() => {
        try {
          if (ctrl) ctrl.abort();
        } catch (_) {}
      }, timeoutMs);
      const resp = await fetch(url, {
        method: "GET",
        headers,
        signal: ctrl ? ctrl.signal : undefined
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        return { ok: true, status: resp.status, data };
      }
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, status: resp.status, error: "API 密钥无权访问（HTTP 401/403）" };
      }
      return { ok: false, status: resp.status, error: `服务器返回 HTTP ${resp.status}` };
    }

    return { ok: false, status: 0, error: "当前运行环境不支持 HTTP 请求" };
  } catch (err) {
    const msg = String(err?.message || "连接失败");
    if (/abort|timeout/i.test(msg)) {
      return { ok: false, status: 0, error: "连接超时，请检查 NAS 地址与网络连通性" };
    }
    return { ok: false, status: 0, error: `连接失败：${msg}` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ==================== 连接测试与自动匹配用户 ==================== */

function createCloudHttpAdapter(opts = {}) {
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || REQUEST_TIMEOUT_MS);
  const fetcher = typeof opts.fetcher === "function" ? opts.fetcher : null;
  return {
    async request(reqOpts) {
      if (fetcher) {
        const res = await fetcher(reqOpts.url, {
          method: reqOpts.method || "GET",
          headers: reqOpts.headers || {},
          body: reqOpts.body
        });
        const status = Number(res?.status) || (res?.ok ? 200 : 500);
        const text = typeof res?.text === "string" ? res.text : (res?.data && typeof res.data === "string" ? res.data : "");
        const json = res?.json !== undefined ? res.json : (res?.data && typeof res.data === "object" ? res.data : null);
        return { ok: status >= 200 && status < 300, status, text, json };
      }

      const reqUrlFn = obsidianMod && typeof obsidianMod.requestUrl === "function" ? obsidianMod.requestUrl : null;
      if (reqUrlFn) {
        let timer = null;
        try {
          const reqPromise = reqUrlFn({
            url: reqOpts.url,
            method: reqOpts.method || "GET",
            headers: reqOpts.headers || {},
            body: reqOpts.body,
            throw: false
          });
          reqPromise.catch(() => {});
          const resp = await Promise.race([
            reqPromise,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("连接超时，请检查云端地址或网络连通性")), timeoutMs);
            })
          ]);
          const status = Number(resp?.status) || 0;
          const text = typeof resp?.text === "string" ? resp.text : "";
          let json = resp?.json;
          if (json === undefined && text.trim() && /^\s*[\[{]/.test(text)) {
            try { json = JSON.parse(text); } catch (_) { json = null; }
          }
          return { ok: status >= 200 && status < 300, status, text, json };
        } catch (err) {
          return { ok: false, status: 0, error: err?.message || "请求失败" };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      if (typeof fetch === "function") {
        let timer = null;
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        if (ctrl) timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeoutMs);
        try {
          const resp = await fetch(reqOpts.url, {
            method: reqOpts.method || "GET",
            headers: reqOpts.headers || {},
            body: reqOpts.body,
            signal: ctrl ? ctrl.signal : undefined
          });
          const text = await resp.text().catch(() => "");
          let json = null;
          if (text && /^\s*[\[{]/.test(text)) {
            try { json = JSON.parse(text); } catch (_) {}
          }
          return { ok: resp.ok, status: resp.status, text, json };
        } catch (err) {
          return { ok: false, status: 0, error: err?.message || "连接失败" };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      return { ok: false, status: 0, error: "当前运行环境不支持 HTTP 请求" };
    }
  };
}

async function testNasConnection(pluginOrCfg, opts = {}) {
  const cfg =
    pluginOrCfg && pluginOrCfg.settings
      ? ensureNasBridgeSettings(pluginOrCfg)
      : Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS, pluginOrCfg || {});

  const effectiveCfg = Object.assign({}, cfg, {
    serverType: normalizeServerType(opts.serverType !== undefined ? opts.serverType : cfg.serverType),
    serverUrl: opts.serverUrl !== undefined ? opts.serverUrl : cfg.serverUrl,
    apiKey: opts.apiKey !== undefined ? opts.apiKey : cfg.apiKey,
    userId: opts.userId !== undefined ? opts.userId : cfg.userId,
    rootPath: opts.rootPath !== undefined ? opts.rootPath : cfg.rootPath,
    authMode: opts.authMode !== undefined ? opts.authMode : cfg.authMode,
    username: opts.username !== undefined ? opts.username : cfg.username,
    password: opts.password !== undefined ? opts.password : cfg.password
  });

  if (effectiveCfg.serverType === "openlist") {
    return await cloudCore.testOpenListConnection(effectiveCfg, Object.assign({}, opts, { adapter: opts.adapter || createCloudHttpAdapter(opts) }));
  }
  if (effectiveCfg.serverType === "webdav") {
    return await cloudCore.testWebDavConnection(effectiveCfg, Object.assign({}, opts, { adapter: opts.adapter || createCloudHttpAdapter(opts) }));
  }

  const baseUrl = normalizeServerUrl(effectiveCfg.serverUrl);
  const apiKey = String(effectiveCfg.apiKey || "").trim();
  const preferredUserId = String(effectiveCfg.userId || "").trim();

  if (!baseUrl) {
    return { ok: false, error: "请先填写有效的 Emby / Jellyfin 服务器地址（例如 http://192.168.1.10:8096）" };
  }
  if (!apiKey) {
    return { ok: false, error: "请先填写 API 密钥（可在服务器控制台 → API 密钥中生成）" };
  }

  let infoRes = await nasRequestJson(baseUrl, "/System/Info", apiKey, opts);
  if (!infoRes.ok && infoRes.status !== 401 && infoRes.status !== 403) {
    const pubRes = await nasRequestJson(baseUrl, "/System/Info/Public", apiKey, opts);
    if (pubRes.ok) infoRes = pubRes;
  }
  if (!infoRes.ok) {
    return { ok: false, status: infoRes.status, error: infoRes.error || "无法连接到 NAS 服务器" };
  }

  const sysInfo = infoRes.data && typeof infoRes.data === "object" ? infoRes.data : {};
  const serverName = String(sysInfo.ServerName || "").trim() || getNasServerLabel(cfg.serverType);
  const serverId = String(sysInfo.Id || "").trim();
  const version = String(sysInfo.Version || "").trim();
  const productName = String(sysInfo.ProductName || "").trim();
  const detectedType = /emby/i.test(productName)
    ? "emby"
    : /jellyfin/i.test(productName)
    ? "jellyfin"
    : normalizeServerType(cfg.serverType);

  let users = [];
  const usersRes = await nasRequestJson(baseUrl, "/Users", apiKey, opts);
  if (usersRes.ok && Array.isArray(usersRes.data)) {
    users = usersRes.data
      .filter((u) => u && u.Id)
      .map((u) => ({
        id: String(u.Id).trim(),
        name: String(u.Name || "").trim(),
        isAdmin: Boolean(u.Policy && u.Policy.IsAdministrator),
        isDisabled: Boolean(u.Policy && u.Policy.IsDisabled)
      }));
  } else {
    const meRes = await nasRequestJson(baseUrl, "/Users/Me", apiKey, opts);
    if (meRes.ok && meRes.data && meRes.data.Id) {
      users = [
        {
          id: String(meRes.data.Id).trim(),
          name: String(meRes.data.Name || "").trim(),
          isAdmin: Boolean(meRes.data.Policy && meRes.data.Policy.IsAdministrator),
          isDisabled: false
        }
      ];
    }
  }

  let matchedUser = null;
  if (preferredUserId) {
    matchedUser = users.find((u) => u.id === preferredUserId) || null;
  }
  if (!matchedUser && users.length > 0) {
    matchedUser = users.find((u) => !u.isDisabled && u.isAdmin) || users.find((u) => !u.isDisabled) || users[0];
  }

  return {
    ok: true,
    serverType: detectedType,
    serverLabel: getNasServerLabel(detectedType),
    serverName,
    serverId,
    version,
    productName,
    userId: matchedUser ? matchedUser.id : preferredUserId,
    userName: matchedUser ? matchedUser.name : "",
    users
  };
}

/* ==================== 番剧与单集只读匹配纯函数 ==================== */

function normalizeTitleForNasMatch(raw) {
  return normalizeUnicodeNfc(String(raw || ""))
    .toLowerCase()
    .replace(/[《》「」『』\[\]()（）【】·・:：\-—_.,!?！？~～/\\|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractProviderIdCaseInsensitive(providerIds, keyCandidates) {
  if (!providerIds || typeof providerIds !== "object") return "";
  const lowerMap = {};
  for (const [k, v] of Object.entries(providerIds)) {
    lowerMap[String(k || "").toLowerCase()] = String(v || "").trim();
  }
  for (const cand of keyCandidates) {
    const hit = lowerMap[cand.toLowerCase()];
    if (hit) return hit;
  }
  return "";
}

function scoreNasSeriesCandidate(candidate, item) {
  if (!candidate || typeof candidate !== "object") return 0;

  const subjectId = String(item?.subjectId || "").trim();
  const candBgmId = extractProviderIdCaseInsensitive(candidate.ProviderIds, ["Bangumi", "Bgm", "BgmTv"]);
  if (subjectId && candBgmId && candBgmId === subjectId) {
    return 1000;
  }

  const itemTmdbId = String(item?.tmdbId || "").trim();
  const candTmdbId = extractProviderIdCaseInsensitive(candidate.ProviderIds, ["Tmdb", "TheMovieDb"]);
  if (itemTmdbId && candTmdbId && candTmdbId === itemTmdbId) {
    return 820;
  }

  const itemNames = [item?.name, item?.japaneseName]
    .map(normalizeTitleForNasMatch)
    .filter(Boolean);
  const candNames = [candidate.Name, candidate.OriginalTitle]
    .map(normalizeTitleForNasMatch)
    .filter(Boolean);

  if (itemNames.length === 0 || candNames.length === 0) return 0;

  let bestTitleScore = 0;
  for (const a of itemNames) {
    const compA = a.replace(/\s+/g, "");
    for (const b of candNames) {
      const compB = b.replace(/\s+/g, "");
      if (!compA || !compB) continue;
      if (a === b || compA === compB) {
        bestTitleScore = Math.max(bestTitleScore, 140);
      } else if (compA.length >= 2 && compB.includes(compA)) {
        const ratio = compA.length / Math.max(compB.length, 1);
        bestTitleScore = Math.max(bestTitleScore, 75 + ratio * 50);
      } else if (compB.length >= 2 && compA.includes(compB)) {
        const ratio = compB.length / Math.max(compA.length, 1);
        bestTitleScore = Math.max(bestTitleScore, 72 + ratio * 48);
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
            bestTitleScore = Math.max(bestTitleScore, 55 + overlap * 55);
          }
        }
      }
    }
  }

  if (bestTitleScore < 55) return bestTitleScore;

  let bonus = 0;
  const itemYear = parseInt(item?.year, 10);
  const candYear = parseInt(candidate.ProductionYear, 10);
  if (Number.isFinite(itemYear) && Number.isFinite(candYear)) {
    if (itemYear === candYear) bonus += 16;
    else if (Math.abs(itemYear - candYear) <= 1) bonus += 6;
    else bonus -= 8;
  }

  const itemSeason = noteUtils.parseExplicitSeasonNumber(item?.name || "");
  const candSeason = noteUtils.parseExplicitSeasonNumber(candidate.Name || "");
  if (itemSeason && candSeason) {
    bonus += itemSeason === candSeason ? 24 : -35;
  }

  if (String(candidate.Type || "") === "Series") {
    bonus += 5;
  }

  return bestTitleScore + bonus;
}

function buildNasDirectStreamUrl(cfg, itemId, mediaSourceId = "") {
  const base = normalizeServerUrl(cfg?.serverUrl);
  const key = String(cfg?.apiKey || "").trim();
  const id = String(itemId || "").trim();
  if (!base || !id) return "";
  const params = [`static=true`];
  if (mediaSourceId) {
    params.push(`mediaSourceId=${encodeURIComponent(String(mediaSourceId))}`);
  }
  if (key) {
    params.push(`api_key=${encodeURIComponent(key)}`);
  }
  return `${base}/Videos/${encodeURIComponent(id)}/stream?${params.join("&")}`;
}

function buildNasWebUrl(cfg, itemId) {
  const base = normalizeServerUrl(cfg?.serverUrl);
  const id = String(itemId || "").trim();
  if (!base || !id) return "";
  const serverId = String(cfg?.serverId || "").trim();
  const sPart = serverId ? `&serverId=${encodeURIComponent(serverId)}` : "";
  if (normalizeServerType(cfg?.serverType) === "emby") {
    return `${base}/web/index.html#!/item?id=${encodeURIComponent(id)}${sPart}`;
  }
  return `${base}/web/index.html#!/details?id=${encodeURIComponent(id)}${sPart}`;
}

function pickBestNasEpisode(episodes, targetEpNum, preferredSeason = null) {
  const list = Array.isArray(episodes) ? episodes.filter((e) => e && e.Id) : [];
  if (list.length === 0) return null;
  const ep = Math.max(1, parseInt(targetEpNum, 10) || 1);

  // 1. 若番名带显式季度（如第二季），优先匹配该季下的对应话数
  if (preferredSeason && preferredSeason >= 1) {
    const exactSeasonHit = list.find(
      (e) => Number(e.ParentIndexNumber) === preferredSeason && Number(e.IndexNumber) === ep
    );
    if (exactSeasonHit) return exactSeasonHit;
  }

  // 2. 优先匹配正片季（排除 Season 0 特典季）中话数吻合者
  const regularSeasonMatches = list.filter(
    (e) => Number(e.ParentIndexNumber) !== 0 && Number(e.IndexNumber) === ep
  );
  if (regularSeasonMatches.length > 0) {
    regularSeasonMatches.sort((a, b) => (Number(a.ParentIndexNumber) || 1) - (Number(b.ParentIndexNumber) || 1));
    return regularSeasonMatches[0];
  }

  // 3. 兜底：若按连续总集数排序（排除 Season 0），取第 ep 话
  const regulars = list
    .filter((e) => Number(e.ParentIndexNumber) !== 0)
    .sort((a, b) => {
      const ds = (Number(a.ParentIndexNumber) || 1) - (Number(b.ParentIndexNumber) || 1);
      if (ds !== 0) return ds;
      return (Number(a.IndexNumber) || 0) - (Number(b.IndexNumber) || 0);
    });
  if (regulars.length >= ep && ep >= 1) {
    const byPos = regulars[ep - 1];
    if (byPos && (Number(byPos.IndexNumber) === ep || regulars.length <= 200)) {
      return byPos;
    }
  }

  // 4. 最终兜底：包括任意季的精确 IndexNumber 匹配
  return list.find((e) => Number(e.IndexNumber) === ep) || null;
}

/**
 * 零网络快速检查内存中是否已有该作品的云端媒体命中缓存（供主舞台主按钮同步渲染使用）
 */
function peekCachedNasEpisode(pluginOrCfg, item, episodeNum = null) {
  const cfg =
    pluginOrCfg && pluginOrCfg.settings
      ? ensureNasBridgeSettings(pluginOrCfg)
      : Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS, pluginOrCfg || {});
  if (!isNasBridgeEnabled(cfg) || !item) return null;
  const st = normalizeServerType(cfg.serverType);
  if (st === "openlist" || st === "webdav") {
    return cloudCore.peekCachedCloudMatch(cfg, item);
  }
  const baseUrl = normalizeServerUrl(cfg.serverUrl);
  const userId = String(cfg.userId || "").trim();
  if (!baseUrl || !userId) return null;
  const seriesCacheKey = `${baseUrl}|${userId}|${item.subjectId || normalizeTitleForNasMatch(item.name || item.japaneseName)}`;
  const cached = _seriesCache.get(seriesCacheKey);
  const now = Date.now();
  if (!cached || cached.expiresAt <= now || !cached.series) return null;
  if (String(cached.series.Type || "") === "Movie") {
    return { found: true, serverType: st, serverLabel: getNasServerLabel(st), seriesName: cached.series.Name };
  }
  const epCacheKey = `${baseUrl}|${userId}|series:${cached.series.Id}`;
  const cachedEps = _episodesCache.get(epCacheKey);
  if (!cachedEps || cachedEps.expiresAt <= now || !Array.isArray(cachedEps.episodes)) {
    return null;
  }
  const targetEp = Math.max(1, parseInt(episodeNum, 10) || (Number(item.watchedEpisodes) || 0) + 1);
  const preferredSeason = noteUtils.parseExplicitSeasonNumber(item.name || "");
  const matchedEp = pickBestNasEpisode(cachedEps.episodes, targetEp, preferredSeason);
  if (!matchedEp) return null;
  return {
    found: true,
    serverType: st,
    serverLabel: getNasServerLabel(st),
    seriesName: cached.series.Name,
    episodeNumber: Number(matchedEp.IndexNumber) || targetEp
  };
}

/**
 * 只读查询并匹配指定番剧的某集云盘 / NAS 串流信息（带内存 TTL 缓存）。
 * 当 `nasBridge.enabled !== true` 时立即返回 `{ found: false, reason: "disabled" }`，绝不发起任何网络请求！
 */
async function resolveNasEpisodeForAnime(pluginOrCfg, item, episodeNum = null, opts = {}) {
  const cfg =
    pluginOrCfg && pluginOrCfg.settings
      ? ensureNasBridgeSettings(pluginOrCfg)
      : Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS, pluginOrCfg || {});

  if (cfg.enabled !== true) {
    return { found: false, reason: "disabled" };
  }
  const targetEp = Math.max(
    1,
    parseInt(episodeNum, 10) || (Number(item?.watchedEpisodes) || 0) + 1
  );
  const st = normalizeServerType(cfg.serverType);
  if (st === "openlist") {
    return await cloudCore.resolveOpenListEpisode(
      cfg,
      item,
      targetEp,
      Object.assign({}, opts, {
        adapter: opts.adapter || createCloudHttpAdapter(opts),
        parseVideoEpisodeMeta: noteUtils.parseVideoEpisodeMeta,
        parseExplicitSeasonNumber: noteUtils.parseExplicitSeasonNumber
      })
    );
  }
  if (st === "webdav") {
    return await cloudCore.resolveWebDavEpisode(
      cfg,
      item,
      targetEp,
      Object.assign({}, opts, {
        adapter: opts.adapter || createCloudHttpAdapter(opts),
        parseVideoEpisodeMeta: noteUtils.parseVideoEpisodeMeta,
        parseExplicitSeasonNumber: noteUtils.parseExplicitSeasonNumber
      })
    );
  }

  const baseUrl = normalizeServerUrl(cfg.serverUrl);
  const apiKey = String(cfg.apiKey || "").trim();
  const userId = String(cfg.userId || "").trim();
  if (!baseUrl || !apiKey || !userId) {
    return { found: false, reason: "incomplete_config" };
  }
  if (!item || (!item.name && !item.japaneseName)) {
    return { found: false, reason: "invalid_item" };
  }

  const now = Date.now();
  const serverLabel = getNasServerLabel(cfg.serverType);
  const seriesCacheKey = `${baseUrl}|${userId}|${item.subjectId || normalizeTitleForNasMatch(item.name || item.japaneseName)}`;

  let seriesEntry = null;
  let fromCache = false;
  if (!opts.bypassCache && _seriesCache.has(seriesCacheKey)) {
    const cached = _seriesCache.get(seriesCacheKey);
    if (cached && cached.expiresAt > now) {
      seriesEntry = cached.series;
      fromCache = true;
    } else {
      _seriesCache.delete(seriesCacheKey);
    }
  }

  if (!fromCache) {
    const searchTerms = [];
    if (item.name) searchTerms.push(String(item.name).trim());
    if (item.japaneseName && String(item.japaneseName).trim() !== String(item.name || "").trim()) {
      searchTerms.push(String(item.japaneseName).trim());
    }
    const isSingleMovie = parseInt(item.totalEpisodes, 10) === 1;
    const includeTypes = isSingleMovie ? "Series,Movie" : "Series";

    let bestCandidate = null;
    let bestScore = 0;

    for (const term of searchTerms) {
      const query = `/Users/${encodeURIComponent(userId)}/Items?IncludeItemTypes=${encodeURIComponent(includeTypes)}&Recursive=true&Fields=ProviderIds,OriginalTitle,ProductionYear,Path,MediaSources&SearchTerm=${encodeURIComponent(term)}&Limit=20`;
      const res = await nasRequestJson(baseUrl, query, apiKey, opts);
      if (!res.ok) {
        if (bestCandidate) break;
        return { found: false, reason: "network_error", error: res.error, serverLabel };
      }
      const items = Array.isArray(res.data?.Items) ? res.data.Items : [];
      for (const cand of items) {
        const sc = scoreNasSeriesCandidate(cand, item);
        if (sc > bestScore) {
          bestScore = sc;
          bestCandidate = cand;
        }
      }
      if (bestScore >= 135) break;
    }

    seriesEntry = bestScore >= 65 ? bestCandidate : null;
    _seriesCache.set(seriesCacheKey, {
      series: seriesEntry,
      expiresAt: now + (seriesEntry ? SERIES_CACHE_HIT_TTL_MS : SERIES_CACHE_MISS_TTL_MS)
    });
  }

  if (!seriesEntry || !seriesEntry.Id) {
    return { found: false, reason: "series_not_found", serverLabel, fromCache };
  }

  // 剧场版 / 单集电影条目直接返回
  if (String(seriesEntry.Type || "") === "Movie") {
    const msId = Array.isArray(seriesEntry.MediaSources) && seriesEntry.MediaSources[0] ? seriesEntry.MediaSources[0].Id : "";
    return {
      found: true,
      serverType: cfg.serverType,
      serverLabel,
      serverName: cfg.serverName || serverLabel,
      seriesId: String(seriesEntry.Id),
      seriesName: String(seriesEntry.Name || item.name || ""),
      episodeId: String(seriesEntry.Id),
      episodeName: String(seriesEntry.Name || ""),
      episodeNumber: 1,
      seasonNumber: 1,
      directStreamUrl: buildNasDirectStreamUrl(cfg, seriesEntry.Id, msId),
      webUrl: buildNasWebUrl(cfg, seriesEntry.Id),
      fromCache
    };
  }

  const epCacheKey = `${baseUrl}|${userId}|series:${seriesEntry.Id}`;
  let episodesList = null;
  let epFromCache = false;
  if (!opts.bypassCache && _episodesCache.has(epCacheKey)) {
    const cachedEps = _episodesCache.get(epCacheKey);
    if (cachedEps && cachedEps.expiresAt > now) {
      episodesList = cachedEps.episodes;
      epFromCache = true;
    } else {
      _episodesCache.delete(epCacheKey);
    }
  }

  if (!epFromCache) {
    const epQuery = `/Shows/${encodeURIComponent(seriesEntry.Id)}/Episodes?UserId=${encodeURIComponent(userId)}&Fields=MediaSources,Path&IsMissing=false`;
    let epRes = await nasRequestJson(baseUrl, epQuery, apiKey, opts);
    if (!epRes.ok || !Array.isArray(epRes.data?.Items)) {
      const fallbackQuery = `/Users/${encodeURIComponent(userId)}/Items?ParentId=${encodeURIComponent(seriesEntry.Id)}&IncludeItemTypes=Episode&Recursive=true&Fields=MediaSources,Path`;
      epRes = await nasRequestJson(baseUrl, fallbackQuery, apiKey, opts);
    }
    if (!epRes.ok) {
      return { found: false, reason: "episodes_fetch_error", error: epRes.error, serverLabel };
    }
    episodesList = Array.isArray(epRes.data?.Items) ? epRes.data.Items : [];
    _episodesCache.set(epCacheKey, {
      episodes: episodesList,
      expiresAt: now + EPISODES_CACHE_TTL_MS
    });
  }

  const preferredSeason = noteUtils.parseExplicitSeasonNumber(item.name || "");
  const matchedEp = pickBestNasEpisode(episodesList, targetEp, preferredSeason);
  if (!matchedEp || !matchedEp.Id) {
    return {
      found: false,
      reason: "episode_not_found",
      requestedEpisode: targetEp,
      seriesId: String(seriesEntry.Id),
      seriesName: String(seriesEntry.Name || ""),
      serverLabel,
      fromCache: fromCache && epFromCache
    };
  }

  const msId =
    Array.isArray(matchedEp.MediaSources) && matchedEp.MediaSources[0]
      ? String(matchedEp.MediaSources[0].Id || "")
      : "";
  const resolvedEpNum = Number(matchedEp.IndexNumber) || targetEp;

  return {
    found: true,
    serverType: cfg.serverType,
    serverLabel,
    serverName: cfg.serverName || serverLabel,
    seriesId: String(seriesEntry.Id),
    seriesName: String(seriesEntry.Name || item.name || ""),
    episodeId: String(matchedEp.Id),
    episodeName: String(matchedEp.Name || ""),
    episodeNumber: resolvedEpNum,
    seasonNumber: Number.isFinite(Number(matchedEp.ParentIndexNumber)) ? Number(matchedEp.ParentIndexNumber) : null,
    directStreamUrl: buildNasDirectStreamUrl(cfg, matchedEp.Id, msId),
    webUrl: buildNasWebUrl(cfg, matchedEp.Id),
    fromCache: fromCache && epFromCache
  };
}

/* ==================== 外置播放器直连串流拉起与移动端网页端降级 ==================== */

function buildNasPlayerCliArgs(playerKind, exePath, streamUrl, options = {}) {
  const kind = String(playerKind || "").toLowerCase();
  const url = String(streamUrl || "").trim();
  const seconds = Number(options.seconds) > 0 ? Number(options.seconds) : 0;
  const hhmmss = seconds > 0 ? noteUtils.formatSecondsToTimestamp(seconds, true) : "";
  const mediaTitle = String(options.mediaTitle || "").trim();
  const mpvIpcPath = String(options.mpvIpcPath || "").trim();
  const authBasicToken = String(options.authBasicToken || "").trim();

  if (kind === "mpv") {
    const baseName = String(exePath || "").replace(/\\/g, "/").split("/").pop() || "";
    const isIinaCli = /iina(?:-cli)?$/i.test(baseName);
    const args = [];
    if (mpvIpcPath) {
      args.push(isIinaCli ? `--mpv-input-ipc-server=${mpvIpcPath}` : `--input-ipc-server=${mpvIpcPath}`);
    }
    if (mediaTitle) {
      args.push(isIinaCli ? `--mpv-force-media-title=${mediaTitle}` : `--force-media-title=${mediaTitle}`);
    }
    if (authBasicToken) {
      args.push(
        isIinaCli
          ? `--mpv-http-header-fields=Authorization: Basic ${authBasicToken}`
          : `--http-header-fields=Authorization: Basic ${authBasicToken}`
      );
    }
    if (hhmmss) {
      args.push(isIinaCli ? `--mpv-start=${hhmmss}` : `--start=${hhmmss}`);
    }
    args.push(url);
    return args;
  }

  if (kind === "potplayer") {
    return hhmmss ? [url, `/seek=${hhmmss}`] : [url];
  }

  if (kind === "vlc") {
    return seconds > 0 ? [`--start-time=${Math.floor(seconds)}`, url] : [url];
  }

  if (kind === "mpc") {
    return hhmmss ? [url, "/startpos", hhmmss] : [url];
  }

  return [url];
}

function selectDesktopStreamPlayer(playerInfo) {
  const streamCapable = new Set(["potplayer", "mpv", "vlc", "mpc", "custom"]);
  if (playerInfo && playerInfo.activeExePath && streamCapable.has(playerInfo.activeKind)) {
    return {
      kind: playerInfo.activeKind,
      exePath: playerInfo.activeExePath,
      label: playerInfo.activeLabel || playerInfo.activeKind
    };
  }
  const detected = (playerInfo && playerInfo.detected) || {};
  for (const kind of ["potplayer", "mpv", "vlc", "mpc"]) {
    if (detected[kind] && detected[kind].installed && detected[kind].exePath) {
      const labelMap = {
        potplayer: "PotPlayer",
        mpv: "MPV Player",
        vlc: "VLC Media Player",
        mpc: "MPC"
      };
      return {
        kind,
        exePath: detected[kind].exePath,
        label: labelMap[kind] || kind
      };
    }
  }
  return null;
}

function openExternalWebUrl(url) {
  return openExternalUrlInSystemBrowser(url);
}

function getMobileStreamSchemes(playerKind, streamUrl) {
  return cloudCore.buildMobilePlayerStreamSchemes(playerKind, streamUrl, {
    isIos: isIosEnv(),
    isAndroid: isAndroidEnv()
  });
}

function buildCloudOfflineDownloadUrl(resolved, pluginOrCfg) {
  const cfg =
    pluginOrCfg && pluginOrCfg.settings
      ? ensureNasBridgeSettings(pluginOrCfg)
      : Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS, pluginOrCfg || {});
  return cloudCore.buildCloudOfflineDownloadUrl(resolved, cfg);
}

async function downloadNasEpisodeOffline(plugin, item, episodeNum = null, opts = {}) {
  const NoticeClass = globalThis.__BangumiManagerNotice;
  const resolved =
    opts.resolved && opts.resolved.found
      ? opts.resolved
      : await resolveNasEpisodeForAnime(plugin, item, episodeNum, opts);
  if (!resolved || !resolved.found) {
    if (NoticeClass && !opts.silent) {
      new NoticeClass(`未在云盘 / NAS 中找到《${item?.name || "该作品"}》第 ${episodeNum || 1} 集。`, 4000);
    }
    return { ok: false, reason: resolved?.reason || "not_found", resolved };
  }
  const downloadUrl = buildCloudOfflineDownloadUrl(resolved, plugin);
  const opened = openExternalWebUrl(downloadUrl);
  if (NoticeClass && !opts.silent) {
    new NoticeClass(
      opened
        ? `已调用系统浏览器下载《${item?.name || resolved.seriesName}》第 ${String(resolved.episodeNumber).padStart(2, "0")} 集到本地下载目录。`
        : "未能唤起系统下载，请检查服务器直链是否有效。",
      4500
    );
  }
  return { ok: opened, mode: "offline_download", downloadUrl, episodeNumber: resolved.episodeNumber };
}

/**
 * 拉起云盘 / NAS 剧集串流播放：
 * - 桌面端优先调用本地外置播放器（PotPlayer / MPV / VLC / MPC）直连 `directStreamUrl`（MPV 自动挂 IPC 伴随）；
 * - 移动端支持按偏好唤起 VLC / Infuse / nPlayer / MPV 协议硬解串流（带安全回退），或打开网页端播放。
 */
async function launchNasEpisodeStream(plugin, item, episodeNum = null, opts = {}) {
  const NoticeClass = globalThis.__BangumiManagerNotice;
  const cfg =
    plugin && plugin.settings
      ? ensureNasBridgeSettings(plugin)
      : Object.assign({}, DEFAULT_NAS_BRIDGE_SETTINGS, plugin || {});
  const resolved =
    opts.resolved && opts.resolved.found
      ? opts.resolved
      : await resolveNasEpisodeForAnime(plugin, item, episodeNum, opts);

  if (!resolved || !resolved.found) {
    if (NoticeClass && !opts.silent) {
      const label = getNasServerLabel(cfg.serverType);
      const reasonMsg =
        resolved?.reason === "disabled"
          ? "云盘 / NAS 媒体协同尚未开启。"
          : resolved?.reason === "incomplete_config"
          ? `${label} 配置不完整，请先在设置页完成连接测试。`
          : `未在 ${label} 媒体库中找到《${item?.name || "该作品"}》第 ${episodeNum || 1} 集。`;
      new NoticeClass(reasonMsg, 4200);
    }
    return { ok: false, reason: resolved?.reason || "not_found", resolved };
  }

  if (opts.offlineDownload) {
    return await downloadNasEpisodeOffline(plugin, item, resolved.episodeNumber, Object.assign({}, opts, { resolved }));
  }

  const epLabel = `第 ${String(resolved.episodeNumber).padStart(2, "0")} 集`;
  const rawTs = String(opts.timestamp || "").trim();
  const normTs = rawTs ? noteUtils.normalizeTimestampInput(rawTs) : "";
  const seconds = normTs ? noteUtils.parseTimestampToSeconds(normTs) : 0;

  if (isMobileEnv() || !isDesktopNodeAvailable() || opts.preferWeb) {
    const mobilePlayer = opts.preferWeb
      ? "web"
      : String(opts.mobilePlayer || cfg.mobilePlayer || "vlc").toLowerCase();

    if (normTs && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(normTs).catch(() => {});
    }

    if (mobilePlayer === "copy") {
      if (typeof navigator !== "undefined" && navigator.clipboard && resolved.directStreamUrl) {
        await navigator.clipboard.writeText(resolved.directStreamUrl).catch(() => {});
      }
      if (NoticeClass && !opts.silent) {
        new NoticeClass(`已复制 ${resolved.serverLabel}《${item?.name || resolved.seriesName}》${epLabel} 串流直链。`, 3800);
      }
      return {
        ok: true,
        mode: "copy_url",
        serverLabel: resolved.serverLabel,
        directStreamUrl: resolved.directStreamUrl,
        webUrl: resolved.webUrl,
        episodeNumber: resolved.episodeNumber
      };
    }

    if (mobilePlayer !== "web" && resolved.directStreamUrl) {
      const schemes = getMobileStreamSchemes(mobilePlayer, resolved.directStreamUrl);
      if (schemes.length > 0 && typeof openExternalSchemeWithFallback === "function") {
        openExternalSchemeWithFallback(schemes, resolved.webUrl, {
          stepDelayMs: 1550,
          onFallback: opts.onSchemeFallback,
          onLeftApp: opts.onLeftApp
        });
        if (NoticeClass && !opts.silent) {
          new NoticeClass(
            `正在唤起 ${mobilePlayer.toUpperCase()} 串流播放《${item?.name || resolved.seriesName}》${epLabel}${normTs ? `（时间码 ${normTs} 已复制）` : ""}。`,
            3800
          );
        }
        return {
          ok: true,
          mode: "mobile_scheme",
          playerKind: mobilePlayer,
          schemes,
          serverLabel: resolved.serverLabel,
          webUrl: resolved.webUrl,
          directStreamUrl: resolved.directStreamUrl,
          episodeNumber: resolved.episodeNumber
        };
      }
    }

    const opened = openExternalWebUrl(resolved.webUrl);
    if (NoticeClass && !opts.silent) {
      new NoticeClass(
        opened
          ? `已在 ${resolved.serverLabel} 网页端打开《${item?.name || resolved.seriesName}》${epLabel}${normTs ? `（时间码 ${normTs} 已复制）` : ""}。`
          : `未能打开 ${resolved.serverLabel} 网页播放链接，请检查服务器地址。`,
        4000
      );
    }
    return {
      ok: opened,
      mode: "web",
      serverLabel: resolved.serverLabel,
      webUrl: resolved.webUrl,
      directStreamUrl: resolved.directStreamUrl,
      episodeNumber: resolved.episodeNumber
    };
  }

  let playerInfo = null;
  try {
    const reviewSvc = require("./review-studio-service.js");
    if (reviewSvc && typeof reviewSvc.detectInstalledVideoPlayers === "function") {
      playerInfo = reviewSvc.detectInstalledVideoPlayers(plugin);
    }
  } catch (_) {}

  const pickedPlayer = selectDesktopStreamPlayer(playerInfo);
  if (!pickedPlayer || !pickedPlayer.exePath) {
    const opened = openExternalWebUrl(resolved.webUrl);
    if (NoticeClass && !opts.silent) {
      new NoticeClass(
        `未检测到支持串流的桌面播放器，已在 ${resolved.serverLabel} 网页端打开《${item?.name || resolved.seriesName}》${epLabel}。`,
        4500
      );
    }
    return {
      ok: opened,
      mode: "web_fallback",
      serverLabel: resolved.serverLabel,
      webUrl: resolved.webUrl,
      directStreamUrl: resolved.directStreamUrl,
      episodeNumber: resolved.episodeNumber
    };
  }

  let mpvIpcPath = "";
  let companionMod = null;
  try {
    companionMod = require("./media-companion-core.js");
    if (pickedPlayer.kind === "mpv" && companionMod && typeof companionMod.generateMpvIpcPath === "function") {
      mpvIpcPath = companionMod.generateMpvIpcPath();
    }
  } catch (_) {}

  const mediaTitle = `${item?.name || resolved.seriesName} EP${String(resolved.episodeNumber).padStart(2, "0")}`;
  const cliArgs = buildNasPlayerCliArgs(pickedPlayer.kind, pickedPlayer.exePath, resolved.directStreamUrl, {
    seconds,
    mediaTitle,
    mpvIpcPath,
    authBasicToken: resolved.authBasicToken || ""
  });

  const cp = tryRequireNode("child_process");
  if (!cp || typeof cp.spawn !== "function") {
    const opened = openExternalWebUrl(resolved.webUrl);
    return { ok: opened, mode: "web_fallback", webUrl: resolved.webUrl, episodeNumber: resolved.episodeNumber };
  }

  try {
    const child = cp.spawn(pickedPlayer.exePath, cliArgs, {
      detached: true,
      stdio: "ignore",
      windowsHide: false
    });
    child.unref();

    if (companionMod && typeof companionMod.registerRecentPlayerLaunch === "function") {
      try {
        companionMod.registerRecentPlayerLaunch(plugin, {
          item,
          episode: resolved.episodeNumber,
          videoPath: resolved.directStreamUrl,
          fileName: mediaTitle,
          playerKind: pickedPlayer.kind,
          playerLabel: `${pickedPlayer.label} · ${resolved.serverLabel}`,
          ipcPath: mpvIpcPath,
          startedAtMs: Date.now()
        });
      } catch (_) {}
    }

    if (NoticeClass && !opts.silent) {
      new NoticeClass(
        `已通过 ${pickedPlayer.label} 串流播放 ${resolved.serverLabel}《${item?.name || resolved.seriesName}》${epLabel}${normTs ? ` [${normTs}]` : ""}。`,
        4200
      );
    }

    return {
      ok: true,
      mode: "external_player",
      playerKind: pickedPlayer.kind,
      playerLabel: pickedPlayer.label,
      exePath: pickedPlayer.exePath,
      ipcPath: mpvIpcPath,
      serverLabel: resolved.serverLabel,
      directStreamUrl: resolved.directStreamUrl,
      webUrl: resolved.webUrl,
      episodeNumber: resolved.episodeNumber
    };
  } catch (err) {
    const opened = openExternalWebUrl(resolved.webUrl);
    return {
      ok: opened,
      mode: "web_fallback",
      error: err?.message || "启动外置播放器失败",
      webUrl: resolved.webUrl,
      episodeNumber: resolved.episodeNumber
    };
  }
}

module.exports = {
  DEFAULT_NAS_BRIDGE_SETTINGS,
  normalizeServerType,
  normalizeMobilePlayerPreference,
  normalizeServerUrl,
  ensureNasBridgeSettings,
  isNasBridgeEnabled,
  getNasServerLabel,
  clearNasBridgeCache,
  buildNasAuthHeaders,
  buildNasDirectStreamUrl,
  buildNasWebUrl,
  buildNasPlayerCliArgs,
  getMobileStreamSchemes,
  buildCloudOfflineDownloadUrl,
  scoreNasSeriesCandidate,
  pickBestNasEpisode,
  peekCachedNasEpisode,
  testNasConnection,
  resolveNasEpisodeForAnime,
  downloadNasEpisodeOffline,
  launchNasEpisodeStream
};
