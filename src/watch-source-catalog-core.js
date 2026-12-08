"use strict";

/**
 * 正版在线播放源映射与看番应用深链纯 JS 内核（v1.1.0「即点即看」）
 * -------------------------------------------------------------------------
 * 架构约束（一核双壳）：
 * 1. 零宿主耦合：绝不 require("obsidian") 或任何 Node 内置模块，所有 I/O 通过注入的 adapter 完成。
 * 2. 零静态膨胀：bangumi-data 仅按需从双镜像异步拉取、在内存中裁剪为纯 onair 精简字典并写入独立文件缓存。
 * 3. B站风控守卫：首屏仅查本地内存字典（0 请求）；仅当点击观看或展开源抽屉时按需执行 md -> ss -> ep 解析，
 *    并对港澳台 -404 / -10403 地区限制做温和整季页降级。
 */

const BANGUMI_DATA_MIRRORS = [
  "https://cdn.jsdelivr.net/npm/bangumi-data@0.3/dist/data.json",
  "https://unpkg.com/bangumi-data@0.3/dist/data.json"
];

const ONAIR_CACHE_KEY = "cache/onair-map.v1.json";
const BILI_EP_CACHE_KEY = "cache/bili-ep-cache.v1.json";
const ONAIR_CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const BILI_EP_CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const BILI_REGION_LIMIT_TTL_MS = 3 * 60 * 1000;
const DEFAULT_FETCH_TIMEOUT_MS = 8000;
const MAX_CACHED_BILI_SEASONS = 300;
const MAX_CACHED_BILI_MEDIAS = 500;

const PRIORITY_ONAIR_SITES = [
  "bilibili",
  "bilibili_hk_mo_tw",
  "bilibili_hk_mo",
  "bilibili_tw",
  "gamer",
  "gamer_hk",
  "acfun",
  "muse_hk",
  "muse_tw",
  "ani_one",
  "ani_one_asia",
  "iqiyi",
  "qq",
  "youku",
  "mgtv",
  "youtube",
  "netflix",
  "disneyplus",
  "crunchyroll"
];

const SITE_DISPLAY_META = {
  bilibili: { title: "哔哩哔哩", shortLabel: "B站", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/" },
  bilibili_hk_mo_tw: { title: "哔哩哔哩（港澳台）", shortLabel: "B站港澳台", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/" },
  bilibili_hk_mo: { title: "哔哩哔哩（港澳）", shortLabel: "B站港澳", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/" },
  bilibili_tw: { title: "哔哩哔哩（台湾）", shortLabel: "B站台湾", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/" },
  gamer: { title: "巴哈姆特动画疯", shortLabel: "动画疯", urlTemplate: "https://ani.gamer.com.tw/animeDetail.php?sn={{id}}" },
  gamer_hk: { title: "动画疯（香港）", shortLabel: "动画疯港区", urlTemplate: "https://ani.gamer.com.tw/animeDetail.php?sn={{id}}" },
  acfun: { title: "AcFun", shortLabel: "AcFun", urlTemplate: "https://www.acfun.cn/bangumi/aa{{id}}" },
  muse_hk: { title: "木棉花（香港）", shortLabel: "木棉花港区", urlTemplate: "https://www.youtube.com/playlist?list={{id}}" },
  muse_tw: { title: "木棉花（台湾）", shortLabel: "木棉花台区", urlTemplate: "https://www.youtube.com/playlist?list={{id}}" },
  ani_one: { title: "Ani-One", shortLabel: "Ani-One", urlTemplate: "https://www.youtube.com/playlist?list={{id}}" },
  ani_one_asia: { title: "Ani-One Asia", shortLabel: "Ani-One", urlTemplate: "https://www.youtube.com/playlist?list={{id}}" },
  netflix: { title: "Netflix", shortLabel: "Netflix", urlTemplate: "https://www.netflix.com/title/{{id}}" },
  disneyplus: { title: "Disney+", shortLabel: "Disney+", urlTemplate: "https://www.disneyplus.com/series/x/{{id}}" },
  crunchyroll: { title: "Crunchyroll", shortLabel: "Crunchyroll", urlTemplate: "https://www.crunchyroll.com/series/{{id}}" },
  youtube: { title: "YouTube", shortLabel: "YouTube", urlTemplate: "https://www.youtube.com/playlist?list={{id}}" },
  iqiyi: { title: "爱奇艺", shortLabel: "爱奇艺", urlTemplate: "https://www.iqiyi.com/a_{{id}}.html" },
  qq: { title: "腾讯视频", shortLabel: "腾讯视频", urlTemplate: "https://v.qq.com/x/cover/{{id}}.html" },
  youku: { title: "优酷", shortLabel: "优酷", urlTemplate: "https://list.youku.com/show/id_z{{id}}.html" },
  mgtv: { title: "芒果TV", shortLabel: "芒果TV", urlTemplate: "https://www.mgtv.com/h/{{id}}.html" }
};

const ANIMEKO_HOMEPAGE_URL = "https://github.com/open-ani/animeko";
const KAZUMI_HOMEPAGE_URL = "https://github.com/Predidit/Kazumi";

function getNowMs(adapter) {
  if (adapter && typeof adapter.nowMs === "function") {
    const v = Number(adapter.nowMs());
    if (Number.isFinite(v)) return v;
  }
  return Date.now();
}

async function defaultFetchJson(url, opts = {}) {
  if (typeof fetch !== "function") {
    throw new Error("当前运行环境缺少 fetchJson 适配器");
  }
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || DEFAULT_FETCH_TIMEOUT_MS);
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  if (ctrl) {
    timer = setTimeout(() => {
      try { ctrl.abort(); } catch (_) {}
    }, timeoutMs);
  }
  try {
    const resp = await fetch(url, {
      method: opts.method || "GET",
      headers: Object.assign({ Accept: "application/json" }, opts.headers || {}),
      signal: ctrl ? ctrl.signal : undefined
    });
    const text = await resp.text().catch(() => "");
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (_) {}
    }
    return { ok: resp.ok, status: resp.status, data, text };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callFetchJson(adapter, url, opts = {}) {
  if (adapter && typeof adapter.fetchJson === "function") {
    return await adapter.fetchJson(url, opts);
  }
  return await defaultFetchJson(url, opts);
}

function isBilibiliSiteKey(siteKey) {
  return (
    siteKey === "bilibili" ||
    siteKey === "bilibili_hk_mo_tw" ||
    siteKey === "bilibili_hk_mo" ||
    siteKey === "bilibili_tw"
  );
}

function getSiteMetaInfo(siteKey, mapSitesMeta = null) {
  const builtin = SITE_DISPLAY_META[siteKey] || null;
  const cached = mapSitesMeta && mapSitesMeta[siteKey] ? mapSitesMeta[siteKey] : null;
  return {
    site: siteKey,
    title: (builtin && builtin.title) || (cached && cached.title) || siteKey,
    shortLabel: (builtin && builtin.shortLabel) || (cached && cached.title) || siteKey,
    urlTemplate: (cached && cached.urlTemplate) || (builtin && builtin.urlTemplate) || ""
  };
}

function buildOnairSiteUrl(siteKey, siteId, directUrl = "", mapSitesMeta = null) {
  const cleanUrl = String(directUrl || "").trim();
  if (/^https?:\/\//i.test(cleanUrl)) return cleanUrl;
  const id = String(siteId || "").trim();
  if (!id) return "";
  const meta = getSiteMetaInfo(siteKey, mapSitesMeta);
  if (meta.urlTemplate) {
    return meta.urlTemplate.replace(/\{\{\s*id\s*\}\}/g, id);
  }
  if (isBilibiliSiteKey(siteKey)) {
    return `https://www.bilibili.com/bangumi/media/md${id}/`;
  }
  return "";
}

/**
 * 从原始 bangumi-data 提取精简字典：仅保留 bangumi subjectId -> onair 站点数组
 * 绝对不存储 title/begin/broadcast/info/resource 冗余字段，控制缓存轻量化。
 */
function extractCompactOnairMap(rawData, nowMs = Date.now()) {
  const siteMeta = rawData && typeof rawData.siteMeta === "object" ? rawData.siteMeta : {};
  const items = Array.isArray(rawData && rawData.items) ? rawData.items : [];
  const prioritySet = new Set(PRIORITY_ONAIR_SITES);
  const priorityRank = new Map(PRIORITY_ONAIR_SITES.map((s, idx) => [s, idx]));

  const isOnairSite = (siteKey) => {
    const meta = siteMeta[siteKey];
    if (meta && meta.type) {
      return meta.type === "onair";
    }
    return prioritySet.has(siteKey);
  };

  const usedSites = {};
  const bySubject = {};
  let subjectCount = 0;

  for (const entry of items) {
    if (!entry || !Array.isArray(entry.sites)) continue;
    let subjectId = "";
    const onairEntries = [];

    for (const s of entry.sites) {
      if (!s || !s.site) continue;
      if (s.site === "bangumi") {
        if (s.id) subjectId = String(s.id).trim();
        continue;
      }
      if (!isOnairSite(s.site)) continue;
      const siteId = String(s.id || "").trim();
      const siteUrl = !siteId && s.url ? String(s.url).trim() : "";
      if (!siteId && !siteUrl) continue;
      onairEntries.push(siteUrl ? [s.site, siteId, siteUrl] : [s.site, siteId]);
      if (!usedSites[s.site]) {
        const meta = siteMeta[s.site] || {};
        const builtin = SITE_DISPLAY_META[s.site];
        usedSites[s.site] = {
          title: String((builtin && builtin.title) || meta.title || s.site),
          urlTemplate: String(meta.urlTemplate || (builtin && builtin.urlTemplate) || "")
        };
      }
    }

    if (!subjectId || onairEntries.length === 0) continue;
    onairEntries.sort((a, b) => {
      const ra = priorityRank.has(a[0]) ? priorityRank.get(a[0]) : 999;
      const rb = priorityRank.has(b[0]) ? priorityRank.get(b[0]) : 999;
      return ra - rb;
    });
    bySubject[subjectId] = onairEntries;
    subjectCount += 1;
  }

  return {
    v: 1,
    updatedAtMs: Number(nowMs) || Date.now(),
    subjectCount,
    sites: usedSites,
    bySubject
  };
}

function isOnairMapFresh(mapData, nowMs = Date.now(), ttlMs = ONAIR_CACHE_TTL_MS) {
  if (!mapData || typeof mapData !== "object" || !mapData.bySubject) return false;
  const updated = Number(mapData.updatedAtMs) || 0;
  return updated > 0 && nowMs - updated < ttlMs;
}

async function fetchBangumiDataFromMirrors(adapter, opts = {}) {
  const mirrors = Array.isArray(opts.mirrors) && opts.mirrors.length > 0 ? opts.mirrors : BANGUMI_DATA_MIRRORS;
  const timeoutMs = Math.max(2000, Number(opts.timeoutMs) || DEFAULT_FETCH_TIMEOUT_MS);
  const errors = [];

  for (const mirrorUrl of mirrors) {
    try {
      const res = await callFetchJson(adapter, mirrorUrl, { timeoutMs, method: "GET" });
      const data = res && res.data ? res.data : res && res.json ? res.json : null;
      if (res && res.ok !== false && data && Array.isArray(data.items)) {
        const compact = extractCompactOnairMap(data, getNowMs(adapter));
        return { ok: true, mirrorUrl, map: compact };
      }
      errors.push(`${mirrorUrl}: HTTP ${res?.status || "invalid"}`);
    } catch (err) {
      errors.push(`${mirrorUrl}: ${err?.message || "fetch failed"}`);
    }
  }
  return { ok: false, error: errors.join(" | ") || "所有正版映射镜像均无法连通" };
}

async function loadOrUpdateOnairMap(adapter, opts = {}) {
  const now = getNowMs(adapter);
  const force = Boolean(opts.force);
  let cached = null;

  if (!force && adapter && typeof adapter.readCacheJson === "function") {
    try {
      cached = await adapter.readCacheJson(ONAIR_CACHE_KEY);
    } catch (_) {
      cached = null;
    }
  }

  if (!force && isOnairMapFresh(cached, now)) {
    return { ok: true, fromCache: true, stale: false, map: cached };
  }

  if (opts.cacheOnly) {
    return cached && cached.bySubject
      ? { ok: true, fromCache: true, stale: true, map: cached }
      : { ok: false, fromCache: false, map: null };
  }

  const fetched = await fetchBangumiDataFromMirrors(adapter, opts);
  if (fetched.ok && fetched.map) {
    if (adapter && typeof adapter.writeCacheJson === "function") {
      try {
        await adapter.writeCacheJson(ONAIR_CACHE_KEY, fetched.map);
      } catch (_) {}
    }
    return {
      ok: true,
      fromCache: false,
      stale: false,
      mirrorUrl: fetched.mirrorUrl,
      map: fetched.map
    };
  }

  if (cached && cached.bySubject) {
    return {
      ok: true,
      fromCache: true,
      stale: true,
      error: fetched.error,
      map: cached
    };
  }

  return { ok: false, error: fetched.error || "未能加载正版番剧映射库", map: null };
}

function getSubjectOnairSites(onairMap, subjectId) {
  const sid = String(subjectId || "").trim();
  if (!sid || !onairMap || !onairMap.bySubject) return [];
  const rawList = onairMap.bySubject[sid];
  if (!Array.isArray(rawList)) return [];

  const sitesMeta = onairMap.sites || {};
  return rawList
    .map((row) => {
      if (!Array.isArray(row) || !row[0]) return null;
      const siteKey = String(row[0]);
      const siteId = String(row[1] || "");
      const directUrl = row[2] ? String(row[2]) : "";
      const meta = getSiteMetaInfo(siteKey, sitesMeta);
      return {
        siteKey,
        siteId,
        title: meta.title,
        shortLabel: meta.shortLabel,
        isBilibili: isBilibiliSiteKey(siteKey),
        isHkMoTw: siteKey === "bilibili_hk_mo_tw" || siteKey === "bilibili_hk_mo" || siteKey === "bilibili_tw",
        url: buildOnairSiteUrl(siteKey, siteId, directUrl, sitesMeta)
      };
    })
    .filter(Boolean);
}

/* ==================== B 站按需单集精准解析（md -> ss -> ep） ==================== */

function isPreviewBiliEpisode(ep) {
  if (!ep || typeof ep !== "object") return true;
  const badge = String(ep.badge || "").trim();
  if (/^(?:预告|花絮|PV|CM|特别篇)$/i.test(badge)) return true;
  const title = String(ep.title || "").trim();
  if (/^(?:PV|CM|预告|先导|MV|OP|ED|NCOP|NCED|SP)\b/i.test(title)) return true;
  return false;
}

function extractBiliEpisodeNumber(ep) {
  const raw = String(ep?.title || "").trim();
  if (!raw) return null;
  if (/^\d{1,4}$/.test(raw)) return parseInt(raw, 10);
  const m = raw.match(/^(?:第\s*)?(\d{1,4})(?:\s*[话集話])?$/);
  if (m && m[1]) return parseInt(m[1], 10);
  return null;
}

function pickBestBiliEpisode(episodes, targetEp) {
  const list = Array.isArray(episodes) ? episodes.filter((e) => e && (e.id || e.ep_id)) : [];
  if (list.length === 0) return null;
  const epNum = Math.max(1, parseInt(targetEp, 10) || 1);

  const regular = list.filter((e) => !isPreviewBiliEpisode(e));
  const pool = regular.length > 0 ? regular : list;

  // 1. 话数精确数字匹配
  const exact = pool.find((e) => extractBiliEpisodeNumber(e) === epNum);
  if (exact) return exact;

  // 2. title 精确字符串匹配
  const strExact = pool.find((e) => String(e.title || "").trim() === String(epNum));
  if (strExact) return strExact;

  // 3. 正片顺序索引兜底
  if (pool.length >= epNum) {
    return pool[epNum - 1];
  }
  return null;
}

function buildBiliLaunchPayload({ mediaId = "", seasonId = "", epId = "", episode = 1, seconds = 0, epTitle = "", regionLimited = false, title = "", isTablet = false, isIos = false, siteKey = "bilibili", mode = "episode", fromCache = false }) {
  const sec = Math.max(0, Math.floor(Number(seconds) || 0));
  const cleanSeason = String(seasonId || "").trim();
  const cleanEp = String(epId || "").trim();
  const cleanMedia = String(mediaId || "").trim();

  let webUrl = "";
  const schemes = [];

  if (cleanEp && !regionLimited) {
    webUrl = `https://www.bilibili.com/bangumi/play/ep${cleanEp}${sec > 0 ? `?t=${sec}` : ""}`;
    if (isTablet && !isIos && cleanSeason) {
      schemes.push(`bilibilihd://bangumi/season/${cleanSeason}`);
    }
    schemes.push(`bilibili://bangumi/play/${cleanEp}`);
    if (cleanSeason) {
      schemes.push(`bilibili://bangumi/season/${cleanSeason}`);
    }
  } else if (cleanSeason) {
    webUrl = `https://www.bilibili.com/bangumi/play/ss${cleanSeason}`;
    if (isTablet && !isIos) {
      schemes.push(`bilibilihd://bangumi/season/${cleanSeason}`);
    }
    schemes.push(`bilibili://bangumi/season/${cleanSeason}`);
  } else if (cleanMedia) {
    webUrl = `https://www.bilibili.com/bangumi/media/md${cleanMedia}/`;
  } else {
    webUrl = `https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(String(title || "").trim())}`;
  }

  return {
    ok: Boolean(webUrl),
    mode,
    siteKey,
    mediaId: cleanMedia,
    seasonId: cleanSeason,
    epId: cleanEp,
    episode: Math.max(1, parseInt(episode, 10) || 1),
    epTitle: String(epTitle || ""),
    seconds: sec,
    timestampAppliedToUrl: Boolean(cleanEp && !regionLimited && sec > 0),
    regionLimited: Boolean(regionLimited),
    webUrl,
    schemes,
    fromCache: Boolean(fromCache)
  };
}

function pruneBiliEpCache(cacheObj) {
  const src = cacheObj && typeof cacheObj === "object" ? cacheObj : {};
  const mediaToSeason = src.mediaToSeason && typeof src.mediaToSeason === "object" ? Object.assign({}, src.mediaToSeason) : {};
  const seasons = src.seasons && typeof src.seasons === "object" ? Object.assign({}, src.seasons) : {};

  const mEntries = Object.entries(mediaToSeason);
  if (mEntries.length > MAX_CACHED_BILI_MEDIAS) {
    mEntries.sort((a, b) => (Number(b[1]?.updatedAtMs) || 0) - (Number(a[1]?.updatedAtMs) || 0));
    for (const [k] of mEntries.slice(MAX_CACHED_BILI_MEDIAS)) delete mediaToSeason[k];
  }
  const sEntries = Object.entries(seasons);
  if (sEntries.length > MAX_CACHED_BILI_SEASONS) {
    sEntries.sort((a, b) => (Number(b[1]?.updatedAtMs) || 0) - (Number(a[1]?.updatedAtMs) || 0));
    for (const [k] of sEntries.slice(MAX_CACHED_BILI_SEASONS)) delete seasons[k];
  }
  return { v: 1, mediaToSeason, seasons };
}

/**
 * B 站单集精准解析（md -> ss -> ep）
 * - 遇到 -404 / -10403（港澳台地区限制）绝不抛错中断，自动降级 ss 整季页并标注 regionLimited: true
 */
async function resolveBilibiliEpisode(opts = {}, adapter = null) {
  const mediaId = String(opts.mediaId || "").trim();
  let seasonId = String(opts.seasonId || "").trim();
  const episode = Math.max(1, parseInt(opts.episode, 10) || 1);
  const seconds = Math.max(0, Number(opts.seconds) || 0);
  const title = String(opts.title || "").trim();
  const siteKey = String(opts.siteKey || "bilibili");
  const isTablet = Boolean(opts.isTablet);
  const isIos = Boolean(opts.isIos);
  const forceRefresh = Boolean(opts.forceRefresh);
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || 3500);
  const now = getNowMs(adapter);

  let biliCache = { v: 1, mediaToSeason: {}, seasons: {} };
  if (adapter && typeof adapter.readCacheJson === "function") {
    try {
      const rawCache = await adapter.readCacheJson(BILI_EP_CACHE_KEY);
      if (rawCache && typeof rawCache === "object") {
        biliCache = pruneBiliEpCache(rawCache);
      }
    } catch (_) {}
  }

  let cacheDirty = false;
  let usedCache = false;

  // 第 1 步：media_id -> season_id
  if (!seasonId && mediaId) {
    const cachedMedia = biliCache.mediaToSeason[mediaId];
    if (!forceRefresh && cachedMedia && cachedMedia.seasonId && now - (Number(cachedMedia.updatedAtMs) || 0) < BILI_EP_CACHE_TTL_MS) {
      seasonId = String(cachedMedia.seasonId);
      usedCache = true;
    } else {
      try {
        const reviewUrl = `https://api.bilibili.com/pgc/review/user?media_id=${encodeURIComponent(mediaId)}`;
        const revRes = await callFetchJson(adapter, reviewUrl, { timeoutMs, method: "GET" });
        const revData = revRes?.data || revRes?.json || null;
        const foundSid = revData?.result?.media?.season_id;
        if (revData && Number(revData.code) === 0 && foundSid) {
          seasonId = String(foundSid);
          biliCache.mediaToSeason[mediaId] = { seasonId, updatedAtMs: now };
          cacheDirty = true;
        }
      } catch (_) {}
    }
  }

  if (!seasonId) {
    return buildBiliLaunchPayload({
      mediaId,
      episode,
      seconds,
      title,
      siteKey,
      isTablet,
      isIos,
      mode: mediaId ? "media_fallback" : "search_fallback"
    });
  }

  // 第 2 步：season_id -> episodes / 地区限制降级
  const cachedSeason = biliCache.seasons[seasonId];
  let seasonRecord = null;
  if (!forceRefresh && cachedSeason) {
    const ttl = cachedSeason.regionLimited ? BILI_REGION_LIMIT_TTL_MS : BILI_EP_CACHE_TTL_MS;
    if (now - (Number(cachedSeason.updatedAtMs) || 0) < ttl) {
      seasonRecord = cachedSeason;
      usedCache = true;
    }
  }

  if (!seasonRecord) {
    try {
      const seasonUrl = `https://api.bilibili.com/pgc/view/web/season?season_id=${encodeURIComponent(seasonId)}`;
      const sRes = await callFetchJson(adapter, seasonUrl, { timeoutMs, method: "GET" });
      const sData = sRes?.data || sRes?.json || null;
      const code = sData && sData.code !== undefined ? Number(sData.code) : (sRes?.status === 404 ? -404 : -1);

      if (code === -404 || code === -10403 || sRes?.status === 404 || sRes?.status === 403) {
        seasonRecord = {
          regionLimited: true,
          code,
          episodes: [],
          updatedAtMs: now
        };
        biliCache.seasons[seasonId] = seasonRecord;
        cacheDirty = true;
      } else if (code === 0 && sData?.result) {
        const rawEps = Array.isArray(sData.result.episodes) ? sData.result.episodes : [];
        const compactEps = rawEps
          .filter((e) => e && (e.id || e.ep_id))
          .map((e) => ({
            id: String(e.id || e.ep_id),
            title: String(e.title || ""),
            longTitle: String(e.long_title || ""),
            badge: String(e.badge || "")
          }));
        seasonRecord = {
          regionLimited: false,
          code: 0,
          episodes: compactEps,
          updatedAtMs: now
        };
        biliCache.seasons[seasonId] = seasonRecord;
        cacheDirty = true;
      }
    } catch (_) {}
  }

  if (cacheDirty && adapter && typeof adapter.writeCacheJson === "function") {
    try {
      await adapter.writeCacheJson(BILI_EP_CACHE_KEY, pruneBiliEpCache(biliCache));
    } catch (_) {}
  }

  if (!seasonRecord) {
    return buildBiliLaunchPayload({
      mediaId,
      seasonId,
      episode,
      seconds,
      title,
      siteKey,
      isTablet,
      isIos,
      mode: "season_fallback"
    });
  }

  if (seasonRecord.regionLimited) {
    return buildBiliLaunchPayload({
      mediaId,
      seasonId,
      episode,
      seconds,
      title,
      siteKey,
      isTablet,
      isIos,
      regionLimited: true,
      mode: "season_region_limited",
      fromCache: usedCache
    });
  }

  const matchedEp = pickBestBiliEpisode(seasonRecord.episodes, episode);
  if (!matchedEp || !matchedEp.id) {
    return buildBiliLaunchPayload({
      mediaId,
      seasonId,
      episode,
      seconds,
      title,
      siteKey,
      isTablet,
      isIos,
      mode: "season_fallback",
      fromCache: usedCache
    });
  }

  return buildBiliLaunchPayload({
    mediaId,
    seasonId,
    epId: matchedEp.id,
    epTitle: matchedEp.longTitle || matchedEp.title || "",
    episode,
    seconds,
    title,
    siteKey,
    isTablet,
    isIos,
    regionLimited: false,
    mode: "episode",
    fromCache: usedCache
  });
}

/* ==================== 外部看番客户端深链与自定义模板 ==================== */

function buildAnimekoDeepLink(subjectId, epNum = null) {
  const sid = String(subjectId || "").trim();
  if (!sid) {
    return {
      available: false,
      url: "",
      homepageUrl: ANIMEKO_HOMEPAGE_URL,
      reason: "missing_subject_id"
    };
  }
  const ep = Number.isFinite(Number(epNum)) && Number(epNum) >= 1 ? Math.floor(Number(epNum)) : null;
  return {
    available: true,
    url: ep ? `ani://subjects/${encodeURIComponent(sid)}?ep=${ep}` : `ani://subjects/${encodeURIComponent(sid)}`,
    homepageUrl: ANIMEKO_HOMEPAGE_URL
  };
}

function buildKazumiDeepLink(subjectId, title = "") {
  const sid = String(subjectId || "").trim();
  if (sid) {
    return {
      available: true,
      mode: "subject",
      url: `kazumi://bangumi/${encodeURIComponent(sid)}`,
      homepageUrl: KAZUMI_HOMEPAGE_URL
    };
  }
  const q = String(title || "").trim();
  if (q) {
    return {
      available: true,
      mode: "search",
      url: `kazumi://search?query=${encodeURIComponent(q)}`,
      homepageUrl: KAZUMI_HOMEPAGE_URL
    };
  }
  return {
    available: false,
    mode: "none",
    url: "",
    homepageUrl: KAZUMI_HOMEPAGE_URL
  };
}

function isSafeExternalLaunchUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return false;
  if (/^(?:javascript|data|vbscript|file):/i.test(raw)) return false;
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) || /^nplayer-https?:\/\//i.test(raw);
}

function normalizeCustomTemplateSlots(rawSlots) {
  if (!Array.isArray(rawSlots)) return [];
  const out = [];
  for (let i = 0; i < rawSlots.length && out.length < 2; i++) {
    const s = rawSlots[i];
    if (!s || typeof s !== "object") continue;
    const id = String(s.id || `slot_${i + 1}`).trim() || `slot_${i + 1}`;
    const name = String(s.name || "").trim().slice(0, 32);
    const urlTemplate = String(s.urlTemplate || "").trim().slice(0, 500);
    const enabled = s.enabled !== false;
    out.push({ id, name, urlTemplate, enabled });
  }
  return out;
}

function renderCustomWatchTemplate(urlTemplate, item, episode = 1) {
  const tpl = String(urlTemplate || "").trim();
  if (!tpl) return "";
  const sid = String(item?.subjectId || "").trim();
  const title = String(item?.name || "").trim();
  const jpTitle = String(item?.japaneseName || title || "").trim();
  const epNum = Math.max(1, parseInt(episode, 10) || 1);
  const epPadded = String(epNum).padStart(2, "0");

  const resolved = tpl
    .replace(/\{\{\s*bgmId\s*\}\}/g, encodeURIComponent(sid))
    .replace(/\{\{\s*titleEncoded\s*\}\}/g, encodeURIComponent(title))
    .replace(/\{\{\s*title\s*\}\}/g, title)
    .replace(/\{\{\s*jpTitleEncoded\s*\}\}/g, encodeURIComponent(jpTitle))
    .replace(/\{\{\s*jpTitle\s*\}\}/g, jpTitle)
    .replace(/\{\{\s*epPadded\s*\}\}/g, epPadded)
    .replace(/\{\{\s*ep\s*\}\}/g, String(epNum));

  return isSafeExternalLaunchUrl(resolved) ? resolved : "";
}

module.exports = {
  BANGUMI_DATA_MIRRORS,
  ONAIR_CACHE_KEY,
  BILI_EP_CACHE_KEY,
  ONAIR_CACHE_TTL_MS,
  BILI_EP_CACHE_TTL_MS,
  PRIORITY_ONAIR_SITES,
  SITE_DISPLAY_META,
  ANIMEKO_HOMEPAGE_URL,
  KAZUMI_HOMEPAGE_URL,
  isBilibiliSiteKey,
  getSiteMetaInfo,
  buildOnairSiteUrl,
  extractCompactOnairMap,
  isOnairMapFresh,
  fetchBangumiDataFromMirrors,
  loadOrUpdateOnairMap,
  getSubjectOnairSites,
  isPreviewBiliEpisode,
  extractBiliEpisodeNumber,
  pickBestBiliEpisode,
  buildBiliLaunchPayload,
  resolveBilibiliEpisode,
  buildAnimekoDeepLink,
  buildKazumiDeepLink,
  isSafeExternalLaunchUrl,
  normalizeCustomTemplateSlots,
  renderCustomWatchTemplate
};
