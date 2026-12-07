/**
 * Bangumi 个人令牌（PAT）可选双向同步与双栏校书对账服务（v0.9.11「校书与拾音之章」）
 * -------------------------------------------------------------------------
 * 设计原则：
 * 1. 无感兼容：未填写 PAT 时，原有纯用户 ID 只读导入与评分同步 100% 原样工作，零弹窗打扰。
 * 2. Bangumi v0 写接口严谨避坑：
 *    - 收藏写入先 PATCH /v0/users/-/collections/{subject_id}，若 404 自动改调 POST 建档收藏；
 *    - 章节进度先拉取 GET /v0/episodes?subject_id=...&type=0 获取内部 episode_id，再 PATCH .../episodes
 *      （前 N 话 type:2，撤回进度时将多出的后续话数设为 type:0）；
 *    - 小数分防抹平锁：本地 9.5 / 8.7 推送时四舍五入为整数提交；拉回对账时若开启护锁且
 *      Math.round(local) === remote || Math.floor(local) === remote，一律判定已对齐，绝不覆盖本地小数精度。
 * 3. 100% 保护本地笔记正文与观片手札：拉回本地时仅修改状态、集数、评分字段，绝不覆写 Markdown 正文。
 * 4. 跨端安全：严禁裸调 Node 内置模块，兼容桌面端与移动端。
 */

const { isMobileEnv } = require("./platform-env.js");
const v07Core = require("./v07-core.js");
const v07Themes = require("./v07-themes.js");

let obsidianMod = null;
try {
  obsidianMod = require("obsidian");
} catch (_) {}

const BGM_API_BASE = "https://api.bgm.tv";
const BGM_USER_AGENT = "Curelove/bangumi-manager (https://github.com/Curelove/bangumi-manager)";
const BGM_TOKEN_GENERATE_URL = "https://next.bgm.tv/demo/access-token";
const AUTO_PUSH_DEBOUNCE_MS = 2500;
const EPISODE_LIST_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_SHORT_COMMENT_LEN = 380;
const SYNC_MODAL_STYLE_ID = "bm11-bangumi-sync-modal-style";

const DEFAULT_BANGUMI_SYNC_SETTINGS = {
  accessToken: "",
  verifiedUser: null, // { id, username, nickname, avatar, verifiedAtMs }
  autoPushOnEdit: false,
  shortCommentPushMode: "manual", // "manual" | "latest_short"
  protectLocalDecimalScore: true,
  pendingQueue: [],
  lastSyncAtMs: 0
};

const LOCAL_TO_BGM_TYPE = {
  想看: 1,
  已看: 2,
  在看: 3,
  搁置: 4,
  抛弃: 5,
  已弃: 5
};

const BGM_TYPE_TO_LOCAL = {
  1: "想看",
  2: "已看",
  3: "在看",
  4: "搁置",
  5: "抛弃"
};

const _episodeListCache = new Map();

/* ==================== 本地 1.75px 单色线性 SVG 辅助图标 ==================== */

const EXTRA_SVG_PATHS = {
  shield: '<path d="M12 3.5 5 6.3v5.4c0 4.5 3 8.1 7 9.3 4-1.2 7-4.8 7-9.3V6.3z"/><path d="m9.2 12.2 2 2 3.8-4"/>',
  arrowUp: '<path d="M12 18.5V5.5M6.5 11 12 5.5 17.5 11"/>',
  arrowDown: '<path d="M12 5.5v13M6.5 13 12 18.5 17.5 13"/>',
  key: '<circle cx="8.2" cy="14.2" r="3.7"/><path d="m11 11.4 7.5-7.4M15.8 6.7l2.4 2.4M13.3 9.2l2 2"/>',
  eyeOff: '<path d="M3.5 3.5 20.5 20.5"/><path d="M10.6 5.7A9.4 9.4 0 0 1 12 5.5c5.5 0 9.5 6.5 9.5 6.5a16.5 16.5 0 0 1-3.1 3.7"/><path d="M6.4 8.2A16 16 0 0 0 2.5 12s4 6.5 9.5 6.5c1.3 0 2.6-.3 3.7-.8"/>',
  upload: '<path d="M12 15.5V4.5m0 0-4 4m4-4 4 4"/><path d="M4.5 17.5v1.2a1.8 1.8 0 0 0 1.8 1.8h11.4a1.8 1.8 0 0 0 1.8-1.8v-1.2"/>'
};

function syncIcon(name, size = 15, extraCls = "") {
  if (EXTRA_SVG_PATHS[name]) {
    const markup = `<svg class="bm7-ico ${extraCls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA_SVG_PATHS[name]}</svg>`;
    return v07Core.svgEl(markup);
  }
  return v07Core.icon(name, size, extraCls);
}

/* ==================== 设置校验与基础映射纯函数 ==================== */

function ensureBangumiSyncSettings(plugin) {
  if (!plugin || !plugin.settings || typeof plugin.settings !== "object") {
    return Object.assign({}, DEFAULT_BANGUMI_SYNC_SETTINGS, { pendingQueue: [] });
  }
  const raw =
    plugin.settings.bangumiSync && typeof plugin.settings.bangumiSync === "object"
      ? plugin.settings.bangumiSync
      : {};
  const verifiedRaw = raw.verifiedUser && typeof raw.verifiedUser === "object" ? raw.verifiedUser : null;
  const verifiedUser =
    verifiedRaw && (verifiedRaw.id || verifiedRaw.username)
      ? {
          id: Number(verifiedRaw.id) || 0,
          username: String(verifiedRaw.username || "").trim(),
          nickname: String(verifiedRaw.nickname || verifiedRaw.username || "").trim(),
          avatar: String(verifiedRaw.avatar || "").trim(),
          verifiedAtMs: Number(verifiedRaw.verifiedAtMs) || 0
        }
      : null;
  const pendingQueue = Array.isArray(raw.pendingQueue)
    ? raw.pendingQueue
        .filter((x) => x && /^\d+$/.test(String(x.subjectId || "").trim()))
        .map((x) => ({
          subjectId: String(x.subjectId).trim(),
          animeName: String(x.animeName || ""),
          patch: x.patch && typeof x.patch === "object" ? Object.assign({}, x.patch) : {},
          queuedAtMs: Number(x.queuedAtMs) || Date.now(),
          lastError: String(x.lastError || ""),
          retryCount: Math.max(0, Number(x.retryCount) || 0)
        }))
        .slice(-200)
    : [];

  const norm = {
    accessToken: String(raw.accessToken || "").trim(),
    verifiedUser,
    autoPushOnEdit: raw.autoPushOnEdit === true,
    shortCommentPushMode: raw.shortCommentPushMode === "latest_short" ? "latest_short" : "manual",
    protectLocalDecimalScore: raw.protectLocalDecimalScore !== false,
    pendingQueue,
    lastSyncAtMs: Number(raw.lastSyncAtMs) || 0
  };
  plugin.settings.bangumiSync = norm;
  return norm;
}

function hasConfiguredBangumiToken(plugin) {
  const cfg = ensureBangumiSyncSettings(plugin);
  return Boolean(cfg.accessToken && cfg.accessToken.length >= 6);
}

function localStateToBgmType(state) {
  const s = String(state || "").trim();
  return LOCAL_TO_BGM_TYPE[s] || 0;
}

function bgmTypeToLocalState(bgmType) {
  const n = Number(bgmType);
  return BGM_TYPE_TO_LOCAL[n] || "";
}

function toBangumiIntegerRate(localScore) {
  if (localScore === null || localScore === undefined || localScore === "" || localScore === "未评分") {
    return 0;
  }
  const n = Number(localScore);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.min(10, Math.round(n)));
}

/**
 * 小数分防抹平锁：
 * 本地支持 0.1 精度（如 9.5、8.7），Bangumi 云端仅支持 1..10 整数。
 * 开启护锁且本地存在小数位时，若云端整数分等于 Math.round(local) 或 Math.floor(local)，
 * 一律判定为「已对齐（小数精度护锁）」，严禁将本地 9.5 覆盖成 10 或 9。
 */
function isScoreProtectedByDecimalLock(localScore, remoteIntRate, protectEnabled = true) {
  if (!protectEnabled) return false;
  if (localScore === null || localScore === undefined || localScore === "" || localScore === "未评分") {
    return false;
  }
  const local = Number(localScore);
  const remote = Number(remoteIntRate);
  if (!Number.isFinite(local) || local <= 0) return false;
  if (!Number.isFinite(remote) || remote <= 0) return false;
  const hasDecimal = Math.abs(local - Math.round(local)) > 1e-6;
  if (!hasDecimal) return false;
  return Math.round(local) === remote || Math.floor(local) === remote;
}

function extractLatestShortReviewText(item) {
  const reviews = Array.isArray(item?.reviews) ? item.reviews : [];
  if (reviews.length === 0) return "";
  const candidates = reviews
    .filter((r) => r && !r.isPlaceholder && String(r.text || "").trim())
    .sort((a, b) => {
      const prio = (t) => (t === "short" ? 3 : t === "quip" ? 2 : 1);
      const dp = prio(b.type) - prio(a.type);
      if (dp !== 0) return dp;
      return String(b.date || "").localeCompare(String(a.date || ""));
    });
  for (const r of candidates) {
    const clean = String(r.text || "").replace(/\s+/g, " ").trim();
    if (clean && clean.length <= MAX_SHORT_COMMENT_LEN) {
      return clean;
    }
  }
  const first = candidates[0];
  if (first) {
    const clean = String(first.text || "").replace(/\s+/g, " ").trim();
    if (clean) return clean.slice(0, MAX_SHORT_COMMENT_LEN);
  }
  return "";
}

/* ==================== Bangumi v0 HTTP 封装（支持单测 Mock 注入） ==================== */

async function bgmApiRequest(plugin, method, apiPath, options = {}) {
  const cfg = ensureBangumiSyncSettings(plugin);
  const token = options.token !== undefined ? String(options.token || "").trim() : cfg.accessToken;
  const url = /^https?:\/\//i.test(apiPath) ? apiPath : `${BGM_API_BASE}${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;
  const headers = Object.assign(
    {
      "User-Agent": BGM_USER_AGENT,
      Accept: "application/json"
    },
    options.headers || {}
  );
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let bodyStr;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyStr = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }

  const reqPayload = {
    url,
    method: String(method || "GET").toUpperCase(),
    headers,
    ...(bodyStr !== undefined ? { body: bodyStr } : {}),
    throw: false
  };

  const reqFn =
    typeof options.requestFn === "function"
      ? options.requestFn
      : typeof plugin?._bgmSyncRequestFn === "function"
      ? plugin._bgmSyncRequestFn
      : obsidianMod && typeof obsidianMod.requestUrl === "function"
      ? obsidianMod.requestUrl
      : null;

  if (!reqFn) {
    if (typeof fetch === "function") {
      const resp = await fetch(url, {
        method: reqPayload.method,
        headers,
        body: bodyStr
      });
      const text = await resp.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch (_) {}
      return { status: resp.status, text, json };
    }
    throw new Error("当前环境缺少 HTTP 请求接口");
  }

  const timeoutMs = Math.max(3000, Number(options.timeoutMs) || 12000);
  let timer = null;
  try {
    const p = Promise.resolve(reqFn(reqPayload));
    const resp = await Promise.race([
      p,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Bangumi 接口响应超时")), timeoutMs);
      })
    ]);
    const status = Number(resp?.status) || 0;
    const text = typeof resp?.text === "string" ? resp.text : "";
    let json = resp?.json ?? null;
    if (json === null && text) {
      try {
        json = JSON.parse(text);
      } catch (_) {}
    }
    return { status, text, json };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/* ==================== 令牌验证 / 收藏写入 / 章节进度推送 ==================== */

async function verifyBangumiAccessToken(plugin, tokenOverride = undefined, opts = {}) {
  const cfg = ensureBangumiSyncSettings(plugin);
  const token = tokenOverride !== undefined ? String(tokenOverride || "").trim() : cfg.accessToken;
  if (!token) {
    return { ok: false, status: 0, error: "请先粘贴 Bangumi 个人令牌（Access Token）。" };
  }
  try {
    const resp = await bgmApiRequest(plugin, "GET", "/v0/me", {
      token,
      requestFn: opts.requestFn,
      timeoutMs: opts.timeoutMs
    });
    if (resp.status >= 200 && resp.status < 300 && resp.json && (resp.json.id || resp.json.username)) {
      const u = resp.json;
      const verifiedUser = {
        id: Number(u.id) || 0,
        username: String(u.username || u.id || "").trim(),
        nickname: String(u.nickname || u.username || "").trim(),
        avatar: String(u.avatar?.medium || u.avatar?.small || "").trim(),
        verifiedAtMs: Date.now()
      };
      if (plugin && plugin.settings) {
        cfg.accessToken = token;
        cfg.verifiedUser = verifiedUser;
        if (!plugin.settings.bangumiUserId && verifiedUser.id > 0) {
          plugin.settings.bangumiUserId = String(verifiedUser.id);
        }
        if (!opts.skipSave && typeof plugin.saveSettings === "function") {
          await plugin.saveSettings().catch(() => {});
        }
      }
      return { ok: true, status: resp.status, user: verifiedUser };
    }
    if (resp.status === 401 || resp.status === 403) {
      if (plugin && plugin.settings) {
        cfg.verifiedUser = null;
        if (!opts.skipSave && typeof plugin.saveSettings === "function") {
          await plugin.saveSettings().catch(() => {});
        }
      }
      return { ok: false, status: resp.status, error: "个人令牌无效或已过期，请前往 Bangumi 重新生成。" };
    }
    return {
      ok: false,
      status: resp.status,
      retryable: resp.status === 429 || resp.status >= 500,
      error: `验证失败（HTTP ${resp.status || "网络错误"}）`
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      retryable: true,
      error: `网络异常：${err?.message || "请检查网络连接"}`
    };
  }
}

/**
 * 推送作品收藏状态、整数评分或短评至 Bangumi。
 * 先调 PATCH /v0/users/-/collections/{subject_id}；若返回 404（尚未收藏），自动改调 POST 完成建档收藏！
 */
async function pushSubjectCollectionToBangumi(plugin, item, patch = {}, opts = {}) {
  const cfg = ensureBangumiSyncSettings(plugin);
  const token = opts.token !== undefined ? String(opts.token || "").trim() : cfg.accessToken;
  if (!token) {
    return { ok: false, status: 0, error: "尚未配置 Bangumi 个人令牌" };
  }
  const subjectId = String(patch.subjectId || item?.subjectId || "").trim();
  if (!/^\d+$/.test(subjectId)) {
    return { ok: false, status: 0, error: "该作品缺少有效的 Bangumi 条目编号" };
  }

  const body = {};
  if (patch.state !== undefined) {
    const bgmType = localStateToBgmType(patch.state);
    if (bgmType > 0) body.type = bgmType;
  } else if (patch.type !== undefined && Number(patch.type) >= 1 && Number(patch.type) <= 5) {
    body.type = Number(patch.type);
  }

  if (patch.score !== undefined || patch.rate !== undefined) {
    const rawScore = patch.rate !== undefined ? patch.rate : patch.score;
    body.rate = toBangumiIntegerRate(rawScore);
  }

  if (patch.comment !== undefined) {
    body.comment = String(patch.comment || "").replace(/\s+/g, " ").trim().slice(0, MAX_SHORT_COMMENT_LEN);
  }

  if (Object.keys(body).length === 0) {
    const fallbackType = localStateToBgmType(item?.state) || 3;
    body.type = fallbackType;
  }

  try {
    const patchResp = await bgmApiRequest(plugin, "PATCH", `/v0/users/-/collections/${subjectId}`, {
      token,
      body,
      requestFn: opts.requestFn,
      timeoutMs: opts.timeoutMs
    });

    if (patchResp.status >= 200 && patchResp.status < 300) {
      return { ok: true, method: "PATCH", status: patchResp.status, subjectId, payload: body };
    }

    if (patchResp.status === 404) {
      const postBody = Object.assign(
        { type: body.type || localStateToBgmType(item?.state) || 3 },
        body
      );
      const postResp = await bgmApiRequest(plugin, "POST", `/v0/users/-/collections/${subjectId}`, {
        token,
        body: postBody,
        requestFn: opts.requestFn,
        timeoutMs: opts.timeoutMs
      });
      if (postResp.status >= 200 && postResp.status < 300) {
        return {
          ok: true,
          method: "POST",
          createdVia404Fallback: true,
          status: postResp.status,
          subjectId,
          payload: postBody
        };
      }
      return {
        ok: false,
        method: "POST",
        status: postResp.status,
        retryable: postResp.status === 429 || postResp.status >= 500,
        error: `自动建档收藏失败（HTTP ${postResp.status}）`
      };
    }

    return {
      ok: false,
      method: "PATCH",
      status: patchResp.status,
      retryable: patchResp.status === 429 || patchResp.status >= 500,
      error:
        patchResp.status === 401
          ? "个人令牌已失效，请重新验证"
          : `更新云端收藏失败（HTTP ${patchResp.status}）`
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      retryable: true,
      error: `网络异常：${err?.message || "连接失败"}`
    };
  }
}

/**
 * 拉取正篇章节列表（type=0），缓存内部 episode_id 与集数序号映射
 */
async function fetchSubjectMainEpisodes(plugin, subjectId, opts = {}) {
  const sid = String(subjectId || "").trim();
  if (!/^\d+$/.test(sid)) return [];

  if (!opts.force && !opts.requestFn) {
    const cached = _episodeListCache.get(sid);
    if (cached && Date.now() - cached.fetchedAtMs < EPISODE_LIST_CACHE_TTL_MS) {
      return cached.episodes;
    }
  }

  const all = [];
  let offset = 0;
  const limit = 100;
  let guard = 0;
  while (guard < 6) {
    guard += 1;
    const resp = await bgmApiRequest(
      plugin,
      "GET",
      `/v0/episodes?subject_id=${encodeURIComponent(sid)}&type=0&limit=${limit}&offset=${offset}`,
      {
        token: opts.token,
        requestFn: opts.requestFn,
        timeoutMs: opts.timeoutMs
      }
    );
    if (!resp || resp.status < 200 || resp.status >= 300 || !resp.json) {
      break;
    }
    const batch = Array.isArray(resp.json.data) ? resp.json.data : [];
    for (const ep of batch) {
      if (!ep || !Number.isFinite(Number(ep.id))) continue;
      all.push({
        id: Number(ep.id),
        ep: Number.isFinite(Number(ep.ep)) ? Number(ep.ep) : 0,
        sort: Number.isFinite(Number(ep.sort)) ? Number(ep.sort) : 0,
        name: String(ep.name || ""),
        nameCn: String(ep.name_cn || "")
      });
    }
    const total = Number(resp.json.total) || all.length;
    offset += batch.length;
    if (batch.length < limit || offset >= total) break;
  }

  all.sort((a, b) => {
    const ka = a.ep > 0 ? a.ep : a.sort;
    const kb = b.ep > 0 ? b.ep : b.sort;
    if (ka !== kb) return ka - kb;
    return a.id - b.id;
  });

  if (!opts.requestFn && all.length > 0) {
    _episodeListCache.set(sid, { episodes: all, fetchedAtMs: Date.now() });
  }
  return all;
}

/**
 * 纯函数：根据 Bangumi 内部章节列表、目标已看集数与云端原进度构造 PATCH 计划
 * - 前 N 话 internal episode_id 设为 type: 2（看过）
 * - 若云端原进度 > N（撤回进度），将第 N+1..prevRemote 话的 episode_id 设为 type: 0（未看）
 */
function buildEpisodePatchPlan(episodes, targetWatchedCount, previousRemoteEpStatus = 0, opts = {}) {
  const list = Array.isArray(episodes)
    ? episodes
        .filter((e) => e && Number.isFinite(Number(e.id)))
        .slice()
        .sort((a, b) => {
          const ka = Number(a.ep) > 0 ? Number(a.ep) : Number(a.sort) || 0;
          const kb = Number(b.ep) > 0 ? Number(b.ep) : Number(b.sort) || 0;
          return ka !== kb ? ka - kb : Number(a.id) - Number(b.id);
        })
    : [];

  const targetN = Math.max(0, Math.min(list.length, parseInt(targetWatchedCount, 10) || 0));
  const prevN = Math.max(0, Math.min(list.length, parseInt(previousRemoteEpStatus, 10) || 0));

  const watchedIds = list.slice(0, targetN).map((e) => Number(e.id));
  let unwatchedIds = [];
  if (prevN > targetN) {
    unwatchedIds = list.slice(targetN, prevN).map((e) => Number(e.id));
  } else if (opts.forceResetRemaining && targetN < list.length) {
    unwatchedIds = list.slice(targetN).map((e) => Number(e.id));
  }

  return {
    watchedIds,
    unwatchedIds,
    targetCount: targetN,
    totalMainEpisodes: list.length
  };
}

/**
 * 章节进度精准推送：
 * 1. 拉取正篇章节表获得内部 episode_id；
 * 2. PATCH /v0/users/-/collections/{subject_id}/episodes（若 404 则先 POST 收藏再重试 PATCH）；
 * 3. 若用户撤回了进度（previousRemoteEpStatus > watchedEpisodes），将多出的后续话数设为 type: 0。
 */
async function pushEpisodeProgressToBangumi(plugin, item, watchedEpisodes, opts = {}) {
  const cfg = ensureBangumiSyncSettings(plugin);
  const token = opts.token !== undefined ? String(opts.token || "").trim() : cfg.accessToken;
  if (!token) {
    return { ok: false, status: 0, error: "尚未配置 Bangumi 个人令牌" };
  }
  const subjectId = String(opts.subjectId || item?.subjectId || "").trim();
  if (!/^\d+$/.test(subjectId)) {
    return { ok: false, status: 0, error: "该作品缺少有效的 Bangumi 条目编号" };
  }

  const targetEp = Math.max(0, parseInt(watchedEpisodes, 10) || 0);
  const episodes = Array.isArray(opts.episodesOverride)
    ? opts.episodesOverride
    : await fetchSubjectMainEpisodes(plugin, subjectId, {
        token,
        requestFn: opts.requestFn,
        timeoutMs: opts.timeoutMs
      });

  if (episodes.length === 0) {
    return { ok: false, status: 0, error: "未获取到该番剧的 Bangumi 正篇章节列表" };
  }

  const plan = buildEpisodePatchPlan(
    episodes,
    targetEp,
    opts.previousRemoteEpStatus || 0,
    { forceResetRemaining: Boolean(opts.forceResetRemaining) }
  );

  const sendEpPatch = async (episodeIds, epType) => {
    const resp = await bgmApiRequest(plugin, "PATCH", `/v0/users/-/collections/${subjectId}/episodes`, {
      token,
      body: { episode_id: episodeIds, type: epType },
      requestFn: opts.requestFn,
      timeoutMs: opts.timeoutMs
    });
    if (resp.status === 404) {
      // 尚未收藏该番：先 POST 建档收藏，再重试章节进度 PATCH
      const createRes = await bgmApiRequest(plugin, "POST", `/v0/users/-/collections/${subjectId}`, {
        token,
        body: {
          type: localStateToBgmType(item?.state) || (targetEp > 0 ? 3 : 1)
        },
        requestFn: opts.requestFn,
        timeoutMs: opts.timeoutMs
      });
      if (createRes.status < 200 || createRes.status >= 300) {
        return {
          ok: false,
          status: createRes.status,
          retryable: createRes.status === 429 || createRes.status >= 500,
          error: `自动建档收藏失败（HTTP ${createRes.status}）`
        };
      }
      const retryResp = await bgmApiRequest(plugin, "PATCH", `/v0/users/-/collections/${subjectId}/episodes`, {
        token,
        body: { episode_id: episodeIds, type: epType },
        requestFn: opts.requestFn,
        timeoutMs: opts.timeoutMs
      });
      return {
        ok: retryResp.status >= 200 && retryResp.status < 300,
        status: retryResp.status,
        createdVia404Fallback: true,
        retryable: retryResp.status === 429 || retryResp.status >= 500,
        error: retryResp.status >= 200 && retryResp.status < 300 ? "" : `推送章节失败（HTTP ${retryResp.status}）`
      };
    }
    return {
      ok: resp.status >= 200 && resp.status < 300,
      status: resp.status,
      createdVia404Fallback: false,
      retryable: resp.status === 429 || resp.status >= 500,
      error: resp.status >= 200 && resp.status < 300 ? "" : `推送章节失败（HTTP ${resp.status}）`
    };
  };

  let createdVia404Fallback = false;
  if (plan.watchedIds.length > 0) {
    const r1 = await sendEpPatch(plan.watchedIds, 2);
    if (!r1.ok) return r1;
    if (r1.createdVia404Fallback) createdVia404Fallback = true;
  }
  if (plan.unwatchedIds.length > 0) {
    const r2 = await sendEpPatch(plan.unwatchedIds, 0);
    if (!r2.ok) return r2;
    if (r2.createdVia404Fallback) createdVia404Fallback = true;
  }

  return {
    ok: true,
    subjectId,
    watchedIds: plan.watchedIds,
    unwatchedIds: plan.unwatchedIds,
    createdVia404Fallback
  };
}

/**
 * 综合推送单部动画（状态/评分/短评 + 章节进度）
 */
async function pushFullAnimeStateToBangumi(plugin, item, patch = {}, opts = {}) {
  const needsColPatch =
    patch.state !== undefined || patch.score !== undefined || patch.rate !== undefined || patch.comment !== undefined;
  let colRes = null;
  if (needsColPatch) {
    colRes = await pushSubjectCollectionToBangumi(plugin, item, patch, opts);
    if (!colRes.ok) return colRes;
  }

  let epRes = null;
  if (patch.watchedEpisodes !== undefined) {
    epRes = await pushEpisodeProgressToBangumi(plugin, item, patch.watchedEpisodes, {
      token: opts.token,
      requestFn: opts.requestFn,
      timeoutMs: opts.timeoutMs,
      previousRemoteEpStatus: opts.previousRemoteEpStatus ?? patch.previousRemoteEpStatus ?? 0,
      forceResetRemaining: Boolean(opts.forceResetRemaining || patch.forceResetRemaining),
      episodesOverride: opts.episodesOverride
    });
    if (!epRes.ok) return epRes;
  }

  return {
    ok: true,
    collectionResult: colRes,
    episodeResult: epRes
  };
}

/* ==================== 2.5 秒防抖后台推送队列与断网重试 ==================== */

function enqueueBangumiAutoPush(plugin, item, patch = {}) {
  if (!plugin || !item || item.isSamplePreviewItem) return false;
  const cfg = ensureBangumiSyncSettings(plugin);
  if (!cfg.accessToken || !cfg.autoPushOnEdit) return false;
  const subjectId = String(item.subjectId || "").trim();
  if (!/^\d+$/.test(subjectId)) return false;

  const cleanPatch = {};
  if (patch.state !== undefined) cleanPatch.state = patch.state;
  if (patch.watchedEpisodes !== undefined) {
    cleanPatch.watchedEpisodes = Math.max(0, parseInt(patch.watchedEpisodes, 10) || 0);
    if (patch.previousWatchedEpisodes !== undefined && Number(patch.previousWatchedEpisodes) > cleanPatch.watchedEpisodes) {
      cleanPatch.previousRemoteEpStatus = Number(patch.previousWatchedEpisodes);
    }
  }
  if (patch.score !== undefined) cleanPatch.score = patch.score;
  if (patch.comment !== undefined) {
    cleanPatch.comment = String(patch.comment || "").slice(0, MAX_SHORT_COMMENT_LEN);
  } else if (cfg.shortCommentPushMode === "latest_short" && patch.state === "已看") {
    const shortText = extractLatestShortReviewText(item);
    if (shortText) cleanPatch.comment = shortText;
  }

  if (Object.keys(cleanPatch).length === 0) return false;

  const idx = cfg.pendingQueue.findIndex((q) => q.subjectId === subjectId);
  if (idx >= 0) {
    cfg.pendingQueue[idx].patch = Object.assign({}, cfg.pendingQueue[idx].patch, cleanPatch);
    cfg.pendingQueue[idx].animeName = item.name || cfg.pendingQueue[idx].animeName;
    cfg.pendingQueue[idx].queuedAtMs = Date.now();
  } else {
    cfg.pendingQueue.push({
      subjectId,
      animeName: String(item.name || ""),
      patch: cleanPatch,
      queuedAtMs: Date.now(),
      lastError: "",
      retryCount: 0
    });
  }
  if (typeof plugin.saveSettings === "function") {
    plugin.saveSettings().catch(() => {});
  }

  if (plugin._bmSyncFlushTimer) {
    clearTimeout(plugin._bmSyncFlushTimer);
  }
  plugin._bmSyncFlushTimer = setTimeout(() => {
    plugin._bmSyncFlushTimer = null;
    if (!plugin.unloaded) {
      flushBangumiPendingQueue(plugin, { silentNotice: true }).catch(() => {});
    }
  }, AUTO_PUSH_DEBOUNCE_MS);
  return true;
}

async function flushBangumiPendingQueue(plugin, opts = {}) {
  if (!plugin || plugin._bmSyncFlushing) {
    return { pushed: 0, failed: 0, remaining: 0 };
  }
  const cfg = ensureBangumiSyncSettings(plugin);
  if (!cfg.accessToken || cfg.pendingQueue.length === 0) {
    return { pushed: 0, failed: 0, remaining: cfg.pendingQueue.length };
  }

  plugin._bmSyncFlushing = true;
  let pushed = 0;
  let failed = 0;
  const remaining = [];
  try {
    const snapshot = cfg.pendingQueue.slice();
    for (const job of snapshot) {
      const res = await pushFullAnimeStateToBangumi(
        plugin,
        { subjectId: job.subjectId, name: job.animeName, state: job.patch?.state },
        job.patch,
        { requestFn: opts.requestFn, timeoutMs: opts.timeoutMs }
      );
      if (res && res.ok) {
        pushed += 1;
      } else {
        failed += 1;
        remaining.push(
          Object.assign({}, job, {
            lastError: res?.error || "推送失败",
            retryCount: (Number(job.retryCount) || 0) + 1
          })
        );
        // 401 令牌失效或 429 限流时停止继续刷接口，保留余下队列
        if (res && (res.status === 401 || res.status === 429)) {
          const restIdx = snapshot.indexOf(job) + 1;
          for (let j = restIdx; j < snapshot.length; j += 1) {
            remaining.push(snapshot[j]);
          }
          break;
        }
      }
      if (!opts.requestFn && snapshot.length > 1) {
        await new Promise((r) => setTimeout(r, 220));
      }
    }
    cfg.pendingQueue = remaining;
    if (pushed > 0) cfg.lastSyncAtMs = Date.now();
    if (typeof plugin.saveSettings === "function") {
      await plugin.saveSettings().catch(() => {});
    }
    const NoticeClass = globalThis.__BangumiManagerNotice || obsidianMod?.Notice;
    if (!opts.silentNotice && NoticeClass) {
      if (pushed > 0 && failed === 0) {
        new NoticeClass(`已将 ${pushed} 条 Bangumi 变更推送至云端`, 3200);
      } else if (failed > 0) {
        new NoticeClass(`已推送 ${pushed} 条，另有 ${remaining.length} 条留在离线重试队列`, 4000);
      }
    }
    return { pushed, failed, remaining: remaining.length };
  } finally {
    plugin._bmSyncFlushing = false;
  }
}

function stopBangumiSyncService(plugin) {
  if (!plugin) return;
  if (plugin._bmSyncFlushTimer) {
    clearTimeout(plugin._bmSyncFlushTimer);
    plugin._bmSyncFlushTimer = null;
  }
}

/* ==================== 云端片单拉取与双栏校书对账差异引擎 ==================== */

async function fetchBangumiUserCollections(plugin, opts = {}) {
  const cfg = ensureBangumiSyncSettings(plugin);
  let userIdent = String(
    opts.userIdent ||
      cfg.verifiedUser?.username ||
      cfg.verifiedUser?.id ||
      plugin?.settings?.bangumiUserId ||
      ""
  ).trim();

  if (!userIdent && cfg.accessToken) {
    const vRes = await verifyBangumiAccessToken(plugin, cfg.accessToken, {
      requestFn: opts.requestFn,
      timeoutMs: opts.timeoutMs
    });
    if (vRes.ok && vRes.user) {
      userIdent = String(vRes.user.username || vRes.user.id || "").trim();
    }
  }
  if (!userIdent) {
    throw new Error("请先填写 Bangumi 用户 ID 或验证个人令牌后再拉取云端书目。");
  }

  const out = [];
  let offset = 0;
  const limit = 50;
  let guard = 0;
  const maxPages = Math.max(1, Math.min(40, Number(opts.maxPages) || 24));

  while (guard < maxPages) {
    guard += 1;
    const resp = await bgmApiRequest(
      plugin,
      "GET",
      `/v0/users/${encodeURIComponent(userIdent)}/collections?subject_type=2&limit=${limit}&offset=${offset}`,
      {
        requestFn: opts.requestFn,
        timeoutMs: opts.timeoutMs || 14000
      }
    );
    if (!resp || resp.status < 200 || resp.status >= 300 || !resp.json) {
      if (guard === 1) {
        throw new Error(`拉取 Bangumi 云端收藏失败（HTTP ${resp?.status || "网络错误"}）`);
      }
      break;
    }
    const batch = Array.isArray(resp.json.data) ? resp.json.data : [];
    for (const row of batch) {
      if (!row || !row.subject_id) continue;
      const sub = row.subject && typeof row.subject === "object" ? row.subject : {};
      out.push({
        subjectId: String(row.subject_id),
        name: String(sub.name_cn || sub.name || `Subject ${row.subject_id}`).trim(),
        japaneseName: String(sub.name || "").trim(),
        cover: String(sub.images?.medium || sub.images?.common || sub.images?.small || "").trim(),
        bgmType: Number(row.type) || 0,
        remoteState: bgmTypeToLocalState(row.type) || "在看",
        epStatus: Math.max(0, Number(row.ep_status) || 0),
        totalEpisodes: Number(sub.eps) || 0,
        rate: Number(row.rate) || 0,
        comment: String(row.comment || "").trim(),
        updatedAt: String(row.updated_at || "").trim(),
        isPrivate: Boolean(row.private)
      });
    }
    const total = Number(resp.json.total) || out.length;
    offset += batch.length;
    if (batch.length < limit || offset >= total) break;
  }

  return out;
}

/**
 * 纯函数：生成双栏校书对账清单
 * - 自动识别进度/状态差、评分差（尊重小数精度护锁）、仅本地、仅云端与已对齐项
 */
function buildBangumiReconcileEntries(localItems = [], remoteCollections = [], opts = {}) {
  const protectDecimal = opts.protectLocalDecimalScore !== false;
  const localBySid = new Map();
  for (const it of Array.isArray(localItems) ? localItems : []) {
    if (!it || it.isSamplePreviewItem) continue;
    const sid = String(it.subjectId || "").trim();
    if (!/^\d+$/.test(sid)) continue;
    if (!localBySid.has(sid)) localBySid.set(sid, it);
  }

  const remoteBySid = new Map();
  for (const r of Array.isArray(remoteCollections) ? remoteCollections : []) {
    if (!r) continue;
    const sid = String(r.subjectId || r.subject_id || "").trim();
    if (!/^\d+$/.test(sid)) continue;
    if (!remoteBySid.has(sid)) {
      remoteBySid.set(sid, {
        subjectId: sid,
        name: String(r.name || r.subject?.name_cn || r.subject?.name || `Subject ${sid}`).trim(),
        japaneseName: String(r.japaneseName || r.subject?.name || "").trim(),
        cover: String(r.cover || r.subject?.images?.medium || "").trim(),
        bgmType: Number(r.bgmType || r.type) || 0,
        remoteState: String(r.remoteState || bgmTypeToLocalState(r.bgmType || r.type) || "").trim(),
        epStatus: Math.max(0, Number(r.epStatus ?? r.ep_status) || 0),
        totalEpisodes: Number(r.totalEpisodes ?? r.subject?.eps) || 0,
        rate: Number(r.rate) || 0,
        comment: String(r.comment || "").trim(),
        updatedAt: String(r.updatedAt || r.updated_at || "").trim(),
        isPrivate: Boolean(r.isPrivate ?? r.private)
      });
    }
  }

  const allSids = Array.from(new Set([...localBySid.keys(), ...remoteBySid.keys()]));
  const entries = [];

  for (const sid of allSids) {
    const local = localBySid.get(sid) || null;
    const remote = remoteBySid.get(sid) || null;

    if (local && !remote) {
      const localScore = Number.isFinite(Number(local.personalScore)) && Number(local.personalScore) > 0
        ? Number(local.personalScore)
        : null;
      entries.push({
        subjectId: sid,
        title: String(local.name || `Subject ${sid}`),
        localItem: local,
        remoteItem: null,
        presence: "local_only",
        stateDiff: true,
        epDiff: (Number(local.watchedEpisodes) || 0) > 0,
        scoreDiff: localScore !== null,
        scoreDecimalLocked: false,
        scoreLockLabel: "",
        hasDiff: true,
        localAhead: true,
        categories: ["all_diff", "only_one"],
        localReviewCount: Array.isArray(local.reviews) ? local.reviews.length : 0,
        localShortComment: extractLatestShortReviewText(local)
      });
      continue;
    }

    if (!local && remote) {
      entries.push({
        subjectId: sid,
        title: String(remote.name || `Subject ${sid}`),
        localItem: null,
        remoteItem: remote,
        presence: "remote_only",
        stateDiff: true,
        epDiff: remote.epStatus > 0,
        scoreDiff: remote.rate > 0,
        scoreDecimalLocked: false,
        scoreLockLabel: "",
        hasDiff: true,
        localAhead: false,
        categories: ["all_diff", "only_one"],
        localReviewCount: 0,
        localShortComment: ""
      });
      continue;
    }

    // 两端皆有
    const localState = String(local.state || "").trim();
    const remoteState = String(remote.remoteState || "").trim();
    const normState = (s) => (s === "已弃" ? "抛弃" : s);
    const stateDiff = Boolean(normState(localState) && normState(remoteState) && normState(localState) !== normState(remoteState));

    const localEp = Math.max(0, Number(local.watchedEpisodes) || 0);
    const remoteEp = Math.max(0, Number(remote.epStatus) || 0);
    const epDiff = localEp !== remoteEp;

    const rawLocalScore =
      local.personalScore !== null && local.personalScore !== undefined && local.personalScore !== ""
        ? Number(local.personalScore)
        : null;
    const localScore = Number.isFinite(rawLocalScore) && rawLocalScore > 0 ? rawLocalScore : null;
    const remoteRate = Number.isFinite(Number(remote.rate)) && Number(remote.rate) > 0 ? Number(remote.rate) : null;

    const scoreDecimalLocked =
      localScore !== null &&
      remoteRate !== null &&
      isScoreProtectedByDecimalLock(localScore, remoteRate, protectDecimal);

    let scoreDiff = false;
    if (!scoreDecimalLocked) {
      if (localScore === null && remoteRate === null) {
        scoreDiff = false;
      } else if (localScore === null || remoteRate === null) {
        scoreDiff = true;
      } else {
        scoreDiff = Math.abs(localScore - remoteRate) > 1e-6;
      }
    }

    const hasDiff = stateDiff || epDiff || scoreDiff;
    const categories = [];
    if (hasDiff) categories.push("all_diff");
    if (stateDiff || epDiff) categories.push("progress_state");
    if (scoreDiff) categories.push("score");
    if (!hasDiff) categories.push("aligned");

    // 判定“本地领先”：本地集数更高、或本地已看完云端未看完、或本地有分云端无分
    const stateRank = { 想看: 1, 搁置: 2, 抛弃: 2, 在看: 3, 已看: 4 };
    const localAhead = Boolean(
      hasDiff &&
        (localEp > remoteEp ||
          (localEp === remoteEp && (stateRank[localState] || 0) > (stateRank[remoteState] || 0)) ||
          (localEp >= remoteEp && localScore !== null && remoteRate === null))
    );

    entries.push({
      subjectId: sid,
      title: String(local.name || remote.name || `Subject ${sid}`),
      localItem: local,
      remoteItem: remote,
      presence: "both",
      stateDiff,
      epDiff,
      scoreDiff,
      scoreDecimalLocked,
      scoreLockLabel: scoreDecimalLocked ? `小数精度护锁 ${localScore} ≈ ${remoteRate}` : "",
      hasDiff,
      localAhead,
      categories,
      localReviewCount: Array.isArray(local.reviews) ? local.reviews.length : 0,
      localShortComment: extractLatestShortReviewText(local)
    });
  }

  // 排序：有差异且本地领先在前 -> 其他差异 -> 小数护锁已对齐 -> 普通已对齐
  const rankEntry = (e) => {
    if (e.hasDiff && e.presence === "both" && e.localAhead) return 0;
    if (e.hasDiff && e.presence === "both") return 1;
    if (e.presence === "local_only") return 2;
    if (e.presence === "remote_only") return 3;
    if (e.scoreDecimalLocked) return 4;
    return 5;
  };
  entries.sort((a, b) => {
    const r = rankEntry(a) - rankEntry(b);
    if (r !== 0) return r;
    return String(a.title).localeCompare(String(b.title), "zh-Hans-CN");
  });

  const stats = {
    total: entries.length,
    diffCount: entries.filter((e) => e.hasDiff).length,
    progressStateCount: entries.filter((e) => e.categories.includes("progress_state")).length,
    scoreDiffCount: entries.filter((e) => e.categories.includes("score")).length,
    onlyOneCount: entries.filter((e) => e.categories.includes("only_one")).length,
    decimalLockedCount: entries.filter((e) => e.scoreDecimalLocked).length,
    alignedCount: entries.filter((e) => !e.hasDiff).length
  };

  return { entries, stats };
}

/**
 * 将云端状态/集数/评分安全拉回本地笔记：
 * 100% 保护 Markdown 正文、观片手札以及本地小数分护锁！
 */
async function applyRemoteEntryToLocal(plugin, entry, opts = {}) {
  if (!plugin || !entry || !entry.remoteItem) {
    return { ok: false, error: "缺少云端条目数据" };
  }
  const cfg = ensureBangumiSyncSettings(plugin);
  const remote = entry.remoteItem;

  if (entry.localItem) {
    const local = entry.localItem;
    const updates = { _skipAutoPush: true };
    if (remote.remoteState && remote.remoteState !== local.state) {
      updates.state = remote.remoteState;
    }
    if (Number.isFinite(Number(remote.epStatus)) && Number(remote.epStatus) !== (Number(local.watchedEpisodes) || 0)) {
      updates.watchedEpisodes = Number(remote.epStatus);
    }
    if (remote.rate > 0) {
      const locked = isScoreProtectedByDecimalLock(
        local.personalScore,
        remote.rate,
        cfg.protectLocalDecimalScore
      );
      if (!locked && Number(local.personalScore) !== Number(remote.rate)) {
        updates.score = Number(remote.rate);
      }
    }
    if (Object.keys(updates).length <= 1) {
      return { ok: true, unchanged: true };
    }
    if (typeof plugin.quickUpdateAnimeNote === "function") {
      const ok = await plugin.quickUpdateAnimeNote(local, updates);
      return { ok: Boolean(ok), updatedFields: Object.keys(updates).filter((k) => k !== "_skipAutoPush") };
    }
    if (updates.state !== undefined) local.state = updates.state;
    if (updates.watchedEpisodes !== undefined) local.watchedEpisodes = updates.watchedEpisodes;
    if (updates.score !== undefined) local.personalScore = updates.score;
    return { ok: true, updatedFields: Object.keys(updates).filter((k) => k !== "_skipAutoPush") };
  }

  // 仅云端存在：按安全创建流程建档到本地笔记库
  try {
    const bangumiApi = require("./bangumi-api.js");
    const noteManager = require("./note-manager.js");
    const info = await bangumiApi.getAnimeDetail(`https://bgm.tv/subject/${remote.subjectId}`);
    if (!info) return { ok: false, error: "无法获取 Bangumi 作品详情" };
    const seasonInfo = noteManager.getSeasonInfo(info.date || "");
    info.state = remote.remoteState || "想看";
    info.recordDate = new Date().toISOString().slice(0, 10);
    info.year = seasonInfo.year;
    info.season = seasonInfo.season;
    if (remote.rate > 0) {
      info.personalScore = String(remote.rate);
    }
    info.cover = await noteManager.saveCoverLocally(
      plugin.app,
      plugin.settings.coverFolder,
      info.subjectId || remote.subjectId,
      info.Poster || remote.cover || "",
      info.PosterFallback || remote.cover || ""
    );
    await noteManager.createAnimeNote(plugin.app, plugin.settings, info, {
      watchedEpisodes: String(remote.epStatus || 0),
      watchUrl: "",
      personalSummary: remote.comment || "",
      downloadPath: "无",
      netabaEmbedEnabled: plugin.settings.netabaEmbedEnabled,
      animeInfoCollapsedByDefault: plugin.settings.animeInfoCollapsedByDefault === true,
      netabaCollapsedByDefault: plugin.settings.netabaCollapsedByDefault,
      netabaUserId: plugin.settings.netabaUserId,
      netabaCompareUrl: plugin.settings.netabaCompareUrl,
      netabaCompareTitle: plugin.settings.netabaCompareTitle,
      netabaDefaultPage: plugin.settings.netabaDefaultPage,
      netabaShowToolbar: plugin.settings.netabaShowToolbar,
      netabaEmbedHeight: plugin.settings.netabaEmbedHeight
    });
    return { ok: true, created: true };
  } catch (err) {
    return { ok: false, error: err?.message || "导入云端条目失败" };
  }
}

/* ==================== 「双栏校书对账台」样式与弹窗 ==================== */

const SYNC_MODAL_CSS = String.raw`
.modal.bm11-sync-modal{
  width: min(1040px, 95vw) !important;
  max-width: 95vw !important;
  height: min(86vh, 840px) !important;
  max-height: 90vh !important;
  padding: 0 !important;
  background: var(--bm7-surface) !important;
  color: var(--bm7-ink) !important;
  border: 1px solid var(--bm7-line) !important;
  border-radius: 18px !important;
  box-shadow: var(--bm7-shadow-lift) !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  --checkbox-color: var(--bm7-accent);
  --checkbox-color-hover: var(--bm7-accent);
  --checkbox-border-color: var(--bm7-line);
  accent-color: var(--bm7-accent);
}
.modal.bm11-sync-modal .modal-close-button{
  top: 14px !important;
  right: 14px !important;
  color: var(--bm7-ink-2) !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}
.modal.bm11-sync-modal .modal-content{
  padding: 0 !important;
  margin: 0 !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
.bm11-sync-shell{
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bm7-bg, var(--bm7-surface));
  color: var(--bm7-ink);
  font-size: 13px;
}
.bm11-sync-header{
  padding: 18px 48px 14px 22px;
  border-bottom: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 0 0 auto;
}
.bm11-sync-head-top{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.bm11-sync-title-wrap{
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.bm11-sync-title{
  margin: 0;
  font-size: 17px;
  font-weight: 760;
  color: var(--bm7-ink);
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.bm11-sync-pill{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: var(--bm7-surface-2);
  color: var(--bm7-ink-2);
  border: 1px solid var(--bm7-line);
  white-space: nowrap;
}
.bm11-sync-pill.is-ok{
  background: color-mix(in srgb, var(--bm7-ok) 14%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-ok) 36%, var(--bm7-line));
  color: var(--bm7-ok);
}
.bm11-sync-pill.is-gold{
  background: color-mix(in srgb, var(--bm7-gold) 15%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-gold) 42%, var(--bm7-line));
  color: var(--bm7-gold);
}
.bm11-sync-pill.is-warn{
  background: color-mix(in srgb, var(--bm7-live) 13%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-live) 34%, var(--bm7-line));
  color: var(--bm7-live);
}
.bm11-sync-toolbar{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm11-sync-seg-track{
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px;
  padding: 3px;
  border-radius: 11px;
  background: var(--bm7-seg-bg);
  border: 1px solid var(--bm7-line);
}
.modal.bm11-sync-modal button.bm11-sync-seg-btn{
  appearance: none !important;
  height: auto !important;
  min-height: 28px !important;
  padding: 4px 11px !important;
  border-radius: 8px !important;
  border: 1px solid transparent !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--bm7-ink-2) !important;
  font-size: 12.5px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
  display: inline-flex !important;
  align-items: center !important;
  gap: 5px !important;
  white-space: nowrap !important;
  transition: background .15s ease, color .15s ease !important;
}
.modal.bm11-sync-modal button.bm11-sync-seg-btn:hover{
  color: var(--bm7-ink) !important;
}
.modal.bm11-sync-modal button.bm11-sync-seg-btn.is-active{
  background: var(--bm7-seg-active-bg) !important;
  color: var(--bm7-seg-active-ink) !important;
  box-shadow: var(--bm7-seg-active-shadow) !important;
}
.bm11-sync-seg-cnt{
  font-size: 11.5px;
  opacity: .78;
  font-variant-numeric: tabular-nums;
}
.bm11-sync-controls-right{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-sync-search{
  width: 190px;
  max-width: 100%;
  height: 32px !important;
  padding: 4px 10px !important;
  border-radius: 9px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  font-size: 12.5px !important;
}
.modal.bm11-sync-modal button.bm11-btn{
  appearance: none !important;
  height: auto !important;
  min-height: 32px !important;
  padding: 5px 12px !important;
  border-radius: 9px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  box-shadow: none !important;
  font-size: 12.5px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 6px !important;
  white-space: nowrap !important;
  transition: background .14s ease, border-color .14s ease, opacity .14s ease !important;
}
.modal.bm11-sync-modal button.bm11-btn:hover:not(:disabled){
  background: var(--bm7-surface-3) !important;
  border-color: color-mix(in srgb, var(--bm7-accent) 44%, var(--bm7-line)) !important;
}
.modal.bm11-sync-modal button.bm11-btn.is-primary{
  background: var(--bm7-accent) !important;
  border-color: var(--bm7-accent) !important;
  color: var(--bm7-accent-ink) !important;
}
.modal.bm11-sync-modal button.bm11-btn.is-primary:hover:not(:disabled){
  opacity: .92 !important;
}
.modal.bm11-sync-modal button.bm11-btn.is-ghost{
  background: transparent !important;
  border-color: transparent !important;
  color: var(--bm7-ink-2) !important;
}
.modal.bm11-sync-modal button.bm11-btn.is-ghost:hover:not(:disabled){
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
}
.modal.bm11-sync-modal button.bm11-btn:disabled{
  opacity: .48 !important;
  cursor: not-allowed !important;
}
.bm11-sync-banner{
  margin: 12px 22px 0;
  padding: 9px 13px;
  border-radius: 11px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface-2);
  color: var(--bm7-ink-2);
  font-size: 12.5px;
  line-height: 1.5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}
.bm11-sync-banner-msg{
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.bm11-sync-guide-card{
  margin: 10px 22px 0;
  padding: 13px 15px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, var(--bm7-accent) 42%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-accent) 4%, var(--bm7-surface-2));
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 0 0 auto;
}
.bm11-sync-guide-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm11-sync-guide-title{
  font-size: 13px;
  font-weight: 700;
  color: var(--bm7-ink);
}
.bm11-sync-guide-steps{
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.2px;
  line-height: 1.55;
  color: var(--bm7-ink-2);
}
.bm11-sync-guide-form{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-sync-token-inp{
  flex: 1 1 240px;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  color: var(--bm7-ink);
  font-size: 12.5px;
}
.bm11-sync-guide-opt{
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--bm7-ink-2);
  cursor: pointer;
}
.bm11-sync-pill.is-toggle{
  cursor: pointer;
  user-select: none;
  transition: border-color 0.16s ease, background 0.16s ease;
}
.bm11-sync-pill.is-toggle:hover{
  border-color: var(--bm7-accent);
}
.bm11-sync-body{
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 22px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bm11-sync-col-head{
  display: grid;
  grid-template-columns: minmax(0, 1fr) 232px minmax(0, 1fr);
  gap: 12px;
  padding: 0 14px 4px;
  font-size: 12px;
  font-weight: 700;
  color: var(--bm7-ink-3);
}
.bm11-sync-col-head span:nth-child(2){
  text-align: center;
}
.bm11-sync-row{
  border-radius: 13px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.bm11-sync-row.is-selected-push{
  border-color: color-mix(in srgb, var(--bm7-accent) 52%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-accent) 4%, var(--bm7-surface));
}
.bm11-sync-row.is-selected-pull{
  border-color: color-mix(in srgb, var(--bm7-ok) 52%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-ok) 4%, var(--bm7-surface));
}
.bm11-sync-row-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm11-sync-row-title{
  font-size: 14px;
  font-weight: 720;
  color: var(--bm7-ink);
  min-width: 0;
  overflow-wrap: anywhere;
}
.bm11-sync-row-badges{
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.bm11-sync-grid{
  display: grid;
  grid-template-columns: minmax(0, 1fr) 232px minmax(0, 1fr);
  gap: 12px;
  align-items: stretch;
}
.bm11-sync-side{
  border-radius: 10px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface-2);
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.bm11-sync-side-label{
  font-size: 12px;
  font-weight: 700;
  color: var(--bm7-ink-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.bm11-sync-kv-line{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--bm7-ink);
  font-variant-numeric: tabular-nums;
}
.bm11-sync-kv-tag{
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--bm7-surface);
  border: 1px solid var(--bm7-line);
  font-size: 12px;
  color: var(--bm7-ink);
}
.bm11-sync-kv-tag.is-diff{
  border-color: color-mix(in srgb, var(--bm7-accent) 46%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-accent) 10%, var(--bm7-surface));
  font-weight: 680;
}
.bm11-sync-side-note{
  font-size: 12px;
  color: var(--bm7-ink-2);
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.bm11-sync-mid{
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: stretch;
  gap: 6px;
}
.bm11-sync-tri{
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bm7-seg-bg);
  border: 1px solid var(--bm7-line);
}
.modal.bm11-sync-modal button.bm11-tri-btn{
  appearance: none !important;
  height: auto !important;
  min-height: 30px !important;
  padding: 4px 6px !important;
  border-radius: 7px !important;
  border: 1px solid transparent !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--bm7-ink-2) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 3px !important;
  white-space: nowrap !important;
}
.modal.bm11-sync-modal button.bm11-tri-btn.is-active{
  background: var(--bm7-seg-active-bg) !important;
  color: var(--bm7-seg-active-ink) !important;
  box-shadow: var(--bm7-seg-active-shadow) !important;
}
.modal.bm11-sync-modal button.bm11-tri-btn.is-push.is-active{
  background: var(--bm7-accent) !important;
  color: var(--bm7-accent-ink) !important;
}
.modal.bm11-sync-modal button.bm11-tri-btn.is-pull.is-active{
  background: var(--bm7-ok) !important;
  color: #ffffff !important;
}
.modal.bm11-sync-modal button.bm11-tri-btn:disabled{
  opacity: .36 !important;
  cursor: not-allowed !important;
}
.bm11-sync-comment-opt{
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--bm7-ink-2);
  cursor: pointer;
}
.bm11-sync-footer{
  padding: 12px 22px;
  border-top: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}
.bm11-sync-footer-note{
  font-size: 12px;
  color: var(--bm7-ink-2);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bm11-sync-footer-acts{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-sync-state-box{
  margin: auto;
  padding: 36px 24px;
  text-align: center;
  max-width: 480px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: var(--bm7-ink-2);
}
.bm11-sync-state-title{
  font-size: 15px;
  font-weight: 720;
  color: var(--bm7-ink);
}
@media (max-width: 780px){
  .modal.bm11-sync-modal{
    width: 96vw !important;
    height: 90vh !important;
    border-radius: 14px !important;
  }
  .bm11-sync-header{
    padding: 12px 40px 10px 14px;
    gap: 7px;
  }
  .bm11-sync-body{
    padding: 10px 12px 14px;
  }
  .bm11-sync-footer{
    padding: 9px 12px;
    gap: 7px;
  }
  .bm11-sync-col-head{
    display: none;
  }
  .bm11-sync-grid{
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .bm11-sync-search{
    width: 100%;
  }
}
`;

function injectSyncModalStylesAndTheme(modalEl, plugin) {
  const ownerDoc = modalEl?.ownerDocument || (typeof document !== "undefined" ? document : null);
  if (ownerDoc && ownerDoc.head) {
    if (!ownerDoc.getElementById("bangumi-score-dashboard-style") && !ownerDoc.getElementById("bm7-base-tokens-modal")) {
      try {
        const baseCss = require("./v07-styles-base.js");
        if (typeof baseCss === "string" && baseCss) {
          const bSt = ownerDoc.createElement("style");
          bSt.id = "bm7-base-tokens-modal";
          bSt.textContent = baseCss;
          ownerDoc.head.appendChild(bSt);
        }
      } catch (_) {}
    }
    let st = ownerDoc.getElementById(SYNC_MODAL_STYLE_ID);
    if (!st) {
      st = ownerDoc.createElement("style");
      st.id = SYNC_MODAL_STYLE_ID;
      ownerDoc.head.appendChild(st);
    }
    if (st.textContent !== SYNC_MODAL_CSS) {
      st.textContent = SYNC_MODAL_CSS;
    }
  }
  const appearance = v07Themes.normalizeAppearance(plugin?.settings?.archiveAppearance);
  if (modalEl) {
    modalEl.classList.add("bm7-root", "bm11-sync-modal");
    modalEl.setAttribute("data-bm7-theme", appearance.theme || "follow");
    modalEl.setAttribute("data-bm7-motion", appearance.motion ? "on" : "off");
    modalEl.setAttribute("data-bm7-motion-tier", appearance.motionLevel || "off");
  }
}

/**
 * 打开「双栏校书对账台」弹窗
 * 支持 opts.remoteCollectionsOverride（供隔离沙箱实机演示或单元测试预填充，不依赖外部网络）
 */
function openBangumiSyncReconcileModal(plugin, opts = {}) {
  const ModalClass = globalThis.__BangumiManagerModal || obsidianMod?.Modal;
  const NoticeClass = globalThis.__BangumiManagerNotice || obsidianMod?.Notice;
  if (!ModalClass || !plugin) return null;

  class BangumiSyncReconcileModal extends ModalClass {
    constructor(app) {
      super(app);
      this.plugin = plugin;
      this.opts = opts;
      this.loading = true;
      this.executing = false;
      this.errorText = "";
      this.filterKey = opts.initialFilter || "all_diff"; // "all_diff" | "progress_state" | "score" | "only_one" | "aligned"
      this.searchQuery = "";
      this.showLockedInAll = true;
      this.entries = [];
      this.stats = {
        total: 0,
        diffCount: 0,
        progressStateCount: 0,
        scoreDiffCount: 0,
        onlyOneCount: 0,
        decimalLockedCount: 0,
        alignedCount: 0
      };
      this.decisions = new Map(); // subjectId -> "keep" | "push" | "pull"
      this.commentOptIn = new Map(); // subjectId -> boolean
      this.guideExpanded = Boolean(opts.openGuide);
      this.tokenDraft = "";
      this.verifyingToken = false;
    }

    async onOpen() {
      injectSyncModalStylesAndTheme(this.modalEl, this.plugin);
      this.contentEl.empty();
      this.shell = this.contentEl.createDiv("bm11-sync-shell");
      this.render();
      await this.loadData();
    }

    onClose() {
      this.contentEl.empty();
    }

    async loadData() {
      this.loading = true;
      this.errorText = "";
      this.render();
      try {
        const cfg = ensureBangumiSyncSettings(this.plugin);
        const localItems = Array.isArray(this.opts.localItemsOverride)
          ? this.opts.localItemsOverride
          : typeof this.plugin.collectDashboardItems === "function"
          ? await this.plugin.collectDashboardItems()
          : [];

        let remoteCollections = null;
        if (Array.isArray(this.opts.remoteCollectionsOverride)) {
          remoteCollections = this.opts.remoteCollectionsOverride;
        } else {
          const userIdent = String(
            cfg.verifiedUser?.username || cfg.verifiedUser?.id || this.plugin?.settings?.bangumiUserId || ""
          ).trim();
          if (!userIdent && !cfg.accessToken) {
            this.loading = false;
            this.errorText = "NO_ACCOUNT";
            this.render();
            return;
          }
          remoteCollections = await fetchBangumiUserCollections(this.plugin, {
            requestFn: this.opts.requestFn
          });
        }

        const built = buildBangumiReconcileEntries(localItems, remoteCollections, {
          protectLocalDecimalScore: cfg.protectLocalDecimalScore !== false
        });
        this.entries = built.entries;
        this.stats = built.stats;
        this.decisions.clear();
        for (const e of this.entries) {
          this.decisions.set(e.subjectId, "keep");
        }
        // 若外部要求预选本地领先项，自动应用
        if (this.opts.autoSelectLocalAhead) {
          this.selectAllLocalAhead();
        }
      } catch (err) {
        this.errorText = err?.message || "拉取云端书目失败";
      } finally {
        this.loading = false;
        this.render();
      }
    }

    selectAllLocalAhead() {
      const hasToken = hasConfiguredBangumiToken(this.plugin) || Boolean(this.opts.remoteCollectionsOverride);
      if (!hasToken) {
        if (NoticeClass) new NoticeClass("推送至云端需要先配置并验证 Bangumi 个人令牌（PAT）");
        return;
      }
      for (const e of this.entries) {
        if (e.localAhead && e.localItem) {
          this.decisions.set(e.subjectId, "push");
        }
      }
      this.render();
    }

    getSelectedSummary() {
      let pushCount = 0;
      let pullCount = 0;
      for (const [sid, act] of this.decisions.entries()) {
        if (act === "push") pushCount += 1;
        else if (act === "pull") pullCount += 1;
      }
      return { pushCount, pullCount, total: pushCount + pullCount };
    }

    async executeSelectedSync() {
      const sel = this.getSelectedSummary();
      if (sel.total === 0 || this.executing) return;
      const cfg = ensureBangumiSyncSettings(this.plugin);
      if (sel.pushCount > 0 && !cfg.accessToken) {
        if (NoticeClass) new NoticeClass("包含推向云端的项目，请先在设置页配置 Bangumi 个人令牌（PAT）", 4200);
        return;
      }

      this.executing = true;
      this.render();
      let pushedOk = 0;
      let pulledOk = 0;
      let failed = 0;

      try {
        for (const entry of this.entries) {
          const act = this.decisions.get(entry.subjectId) || "keep";
          if (act === "keep") continue;

          if (act === "push" && entry.localItem) {
            const local = entry.localItem;
            const patch = {
              state: local.state || "在看",
              watchedEpisodes: Math.max(0, Number(local.watchedEpisodes) || 0)
            };
            if (local.personalScore !== null && local.personalScore !== undefined && Number(local.personalScore) > 0) {
              patch.score = Number(local.personalScore);
            }
            if (this.commentOptIn.get(entry.subjectId) && entry.localShortComment) {
              patch.comment = entry.localShortComment;
            }
            const res = await pushFullAnimeStateToBangumi(this.plugin, local, patch, {
              previousRemoteEpStatus: entry.remoteItem ? entry.remoteItem.epStatus : 0,
              requestFn: this.opts.requestFn
            });
            if (res && res.ok) {
              pushedOk += 1;
            } else {
              failed += 1;
              if (res && res.retryable) {
                enqueueBangumiAutoPush(this.plugin, local, patch);
              }
            }
          } else if (act === "pull" && entry.remoteItem) {
            const res = await applyRemoteEntryToLocal(this.plugin, entry);
            if (res && res.ok) {
              pulledOk += 1;
            } else {
              failed += 1;
            }
          }
        }

        cfg.lastSyncAtMs = Date.now();
        if (typeof this.plugin.saveSettings === "function") {
          await this.plugin.saveSettings().catch(() => {});
        }
        if (typeof this.plugin.refreshOpenDashboardViews === "function") {
          await this.plugin.refreshOpenDashboardViews().catch(() => {});
        }
        if (typeof this.opts.onSynced === "function") {
          await this.opts.onSynced({ pushedOk, pulledOk, failed });
        }
        if (NoticeClass) {
          new NoticeClass(
            `Bangumi 同步完成：写回云端 ${pushedOk} 部，拉回本地 ${pulledOk} 部${failed > 0 ? `，失败 ${failed} 部` : ""}`,
            4200
          );
        }
        await this.loadData();
      } finally {
        this.executing = false;
        this.render();
      }
    }

    getVisibleEntries() {
      const q = String(this.searchQuery || "").trim().toLowerCase();
      return this.entries.filter((e) => {
        if (this.filterKey === "all_diff") {
          if (!e.hasDiff && !(this.showLockedInAll && e.scoreDecimalLocked)) return false;
        } else if (this.filterKey === "progress_state") {
          if (!e.categories.includes("progress_state")) return false;
        } else if (this.filterKey === "score") {
          if (!e.categories.includes("score") && !e.scoreDecimalLocked) return false;
        } else if (this.filterKey === "only_one") {
          if (!e.categories.includes("only_one")) return false;
        } else if (this.filterKey === "aligned") {
          if (e.hasDiff) return false;
        }
        if (q) {
          const hay = `${e.title} ${e.localItem?.japaneseName || ""} ${e.remoteItem?.japaneseName || ""} ${e.subjectId}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    render() {
      if (!this.shell) return;
      v07Core.clear(this.shell);
      const cfg = ensureBangumiSyncSettings(this.plugin);
      const hasToken = hasConfiguredBangumiToken(this.plugin);
      const canPush = hasToken || Boolean(this.opts.allowPushPreview);
      const sel = this.getSelectedSummary();

      // 1. 顶部汇总栏
      const header = this.shell.createDiv("bm11-sync-header");
      const headTop = header.createDiv("bm11-sync-head-top");
      const titleWrap = headTop.createDiv("bm11-sync-title-wrap");

      const h2 = titleWrap.createEl("h2", { cls: "bm11-sync-title" });
      h2.appendChild(syncIcon("bookOpen", 18));
      h2.createSpan({ text: "Bangumi 账号双向同步" });

      if (cfg.verifiedUser && cfg.accessToken) {
        const uPill = titleWrap.createSpan({ cls: "bm11-sync-pill is-ok" });
        uPill.appendChild(syncIcon("check", 12));
        uPill.createSpan({ text: `已连接 ${cfg.verifiedUser.nickname || cfg.verifiedUser.username} (@${cfg.verifiedUser.username})` });

        const autoPill = titleWrap.createSpan({
          cls: `bm11-sync-pill is-toggle ${cfg.autoPushOnEdit ? "is-ok" : ""}`.trim(),
          attr: {
            title: cfg.autoPushOnEdit
              ? "已开启：在馆内修改进度、状态或评分后自动写回 Bangumi（点击可切回仅手动推送）"
              : "当前仅手动推送：在馆内修改不会自动改云端（点击可开启自动写回）"
          }
        });
        autoPill.appendChild(syncIcon("upload", 12));
        autoPill.createSpan({ text: cfg.autoPushOnEdit ? "自动写回：已开启" : "自动写回：仅手动推送" });
        autoPill.onclick = async () => {
          cfg.autoPushOnEdit = !cfg.autoPushOnEdit;
          if (typeof this.plugin.saveSettings === "function") {
            await this.plugin.saveSettings().catch(() => {});
          }
          if (NoticeClass) {
            new NoticeClass(
              cfg.autoPushOnEdit
                ? "已开启自动写回：在馆内修改集数、状态或评分后将自动同步到 Bangumi"
                : "已切回仅手动推送：不会自动改动 Bangumi 云端记录",
              3600
            );
          }
          this.render();
        };
      } else if (this.plugin?.settings?.bangumiUserId) {
        const roPill = titleWrap.createSpan({ cls: "bm11-sync-pill" });
        roPill.appendChild(syncIcon("user", 12));
        roPill.createSpan({ text: `只读核对 · UID ${this.plugin.settings.bangumiUserId}` });
      } else {
        const noPill = titleWrap.createSpan({ cls: "bm11-sync-pill" });
        noPill.appendChild(syncIcon("info", 12));
        noPill.createSpan({ text: "尚未绑定 Bangumi 令牌" });
      }

      if (cfg.protectLocalDecimalScore) {
        const lockPill = titleWrap.createSpan({ cls: "bm11-sync-pill is-gold" });
        lockPill.appendChild(syncIcon("shield", 12));
        lockPill.createSpan({
          text:
            this.stats.decimalLockedCount > 0
              ? `小数分防抹平锁生效中（${this.stats.decimalLockedCount} 部）`
              : "小数分防抹平锁已开启"
        });
      }

      if (cfg.pendingQueue.length > 0) {
        const qPill = titleWrap.createSpan({ cls: "bm11-sync-pill is-warn" });
        qPill.appendChild(syncIcon("clock", 12));
        qPill.createSpan({ text: `待重试队列 ${cfg.pendingQueue.length} 项` });
      }

      // 筛选胶囊 + 搜索 + 批量按钮（计数直接按各标签实际命中条数去重统计，绝不重复加总）
      const toolbar = header.createDiv("bm11-sync-toolbar");
      const segTrack = toolbar.createDiv("bm11-sync-seg-track");
      const allDiffTabCount = this.entries.filter(
        (e) => e.hasDiff || (this.showLockedInAll && e.scoreDecimalLocked)
      ).length;
      const progressTabCount = this.entries.filter((e) => e.categories.includes("progress_state")).length;
      const scoreTabCount = this.entries.filter(
        (e) => e.categories.includes("score") || e.scoreDecimalLocked
      ).length;
      const onlyOneTabCount = this.entries.filter((e) => e.categories.includes("only_one")).length;
      const filters = [
        { id: "all_diff", label: "全部差异", count: allDiffTabCount },
        { id: "progress_state", label: "进度/状态不同", count: progressTabCount },
        { id: "score", label: "评分不同", count: scoreTabCount },
        { id: "only_one", label: "仅本地 / 仅云端", count: onlyOneTabCount }
      ];
      for (const f of filters) {
        const btn = segTrack.createEl("button", {
          cls: `bm11-sync-seg-btn ${this.filterKey === f.id ? "is-active" : ""}`,
          attr: { type: "button" }
        });
        btn.createSpan({ text: f.label });
        btn.createSpan({ cls: "bm11-sync-seg-cnt", text: String(f.count) });
        btn.onclick = () => {
          this.filterKey = f.id;
          this.render();
        };
      }

      const rightCtrl = toolbar.createDiv("bm11-sync-controls-right");
      const searchInp = rightCtrl.createEl("input", {
        type: "text",
        cls: "bm11-sync-search",
        placeholder: "搜索番名或条目编号…",
        value: this.searchQuery
      });
      searchInp.oninput = () => {
        this.searchQuery = searchInp.value;
        this.renderListBodyOnly();
      };

      const selAheadBtn = rightCtrl.createEl("button", {
        cls: "bm11-btn",
        attr: { type: "button", title: "自动勾选所有本地集数或状态领先于云端的作品为「推向云端」" }
      });
      selAheadBtn.appendChild(syncIcon("arrowUp", 13));
      selAheadBtn.createSpan({ text: "一键全选本地领先项推上云" });
      selAheadBtn.disabled = this.loading || this.executing || !canPush;
      selAheadBtn.onclick = () => this.selectAllLocalAhead();

      const refreshBtn = rightCtrl.createEl("button", {
        cls: "bm11-btn is-ghost",
        attr: { type: "button", title: "重新从 Bangumi 拉取最新云端书目" }
      });
      refreshBtn.appendChild(syncIcon("refresh", 13));
      refreshBtn.createSpan({ text: "重新核对" });
      refreshBtn.disabled = this.loading || this.executing;
      refreshBtn.onclick = () => this.loadData();

      // 未配置个人令牌时提供可选的 3 步开启写回引导条（允许保持关闭、仅做只读对比）
      if (!hasToken && this.errorText !== "NO_ACCOUNT") {
        const gBanner = this.shell.createDiv("bm11-sync-banner");
        const gMsg = gBanner.createDiv("bm11-sync-banner-msg");
        gMsg.appendChild(syncIcon("key", 14));
        gMsg.createSpan({
          text: "当前仅拉取比对，不会修改你的 Bangumi 账号。如需把 Obsidian 里的进度、状态和评分写回 Bangumi，可按 3 步开启（默认关闭）。"
        });
        const toggleGuideBtn = gBanner.createEl("button", {
          cls: "bm11-btn",
          attr: { type: "button" },
          text: this.guideExpanded ? "收起开启步骤 ▴" : "开启写回 Bangumi（3 步）▾"
        });
        toggleGuideBtn.onclick = () => {
          this.guideExpanded = !this.guideExpanded;
          this.render();
        };
        if (this.guideExpanded) {
          this.renderWritebackGuideCard(this.shell);
        }
      }

      // 待重试队列提示条（如有）
      if (cfg.pendingQueue.length > 0 && hasToken) {
        const qBanner = this.shell.createDiv("bm11-sync-banner");
        const qMsg = qBanner.createDiv("bm11-sync-banner-msg");
        qMsg.appendChild(syncIcon("clock", 14));
        qMsg.createSpan({
          text: `离线防抖推送队列尚有 ${cfg.pendingQueue.length} 项变更等待重试（网络恢复后会自动重发，也可立即手动推送）。`
        });
        const retryQBtn = qBanner.createEl("button", {
          cls: "bm11-btn",
          attr: { type: "button" },
          text: "立即重试队列"
        });
        retryQBtn.onclick = async () => {
          retryQBtn.disabled = true;
          await flushBangumiPendingQueue(this.plugin, { silentNotice: false });
          this.render();
        };
      }

      // 2. 主体对照区
      this.bodyHost = this.shell.createDiv("bm11-sync-body");
      this.renderListBodyOnly();

      // 3. 底栏
      const footer = this.shell.createDiv("bm11-sync-footer");
      const note = footer.createDiv("bm11-sync-footer-note");
      note.appendChild(syncIcon("shield", 14));
      note.createSpan({
        text: "拉回本地仅更新状态、集数与评分，100% 保护本地 Markdown 正文与所有观片手札。"
      });

      const footActs = footer.createDiv("bm11-sync-footer-acts");
      if (sel.total > 0) {
        const resetBtn = footActs.createEl("button", {
          cls: "bm11-btn is-ghost",
          attr: { type: "button" },
          text: "重置为保持现状"
        });
        resetBtn.disabled = this.executing;
        resetBtn.onclick = () => {
          for (const e of this.entries) this.decisions.set(e.subjectId, "keep");
          this.render();
        };
      }

      const execBtn = footActs.createEl("button", {
        cls: "bm11-btn is-primary",
        attr: { type: "button" }
      });
      execBtn.appendChild(syncIcon("swap", 14));
      execBtn.createSpan({
        text: this.executing
          ? "正在执行双向同步…"
          : sel.total > 0
          ? `执行已选同步（↑${sel.pushCount} / ↓${sel.pullCount}）`
          : "执行已选同步"
      });
      execBtn.disabled = this.loading || this.executing || sel.total === 0;
      execBtn.onclick = () => this.executeSelectedSync();
    }

    renderWritebackGuideCard(parentEl) {
      const cfg = ensureBangumiSyncSettings(this.plugin);
      const card = parentEl.createDiv("bm11-sync-guide-card");
      card.dataset.syncUi = "writeback-guide";
      const head = card.createDiv("bm11-sync-guide-head");
      head.createSpan({
        cls: "bm11-sync-guide-title",
        text: "3 步开启「Obsidian 写回 Bangumi 账号」（完全可选，不开启则保持纯本地）"
      });
      const openTokenBtn = head.createEl("button", {
        cls: "bm11-btn",
        attr: { type: "button" },
        text: "第 1 步：前往 Bangumi 生成个人令牌 ↗"
      });
      openTokenBtn.onclick = () => {
        try {
          window.open(BGM_TOKEN_GENERATE_URL, "_blank", "noopener,noreferrer");
        } catch (_) {}
      };

      const ol = card.createEl("ol", { cls: "bm11-sync-guide-steps" });
      ol.createEl("li", {
        text: "点击右上角按钮登录你的 Bangumi 账号，随意填写令牌名称（如 Obsidian）并选择有效期，点生成后复制令牌字符串。"
      });
      ol.createEl("li", {
        text: "把令牌粘贴到下方输入框，点击「验证并连接」。连接后可逐条核对并推送观看状态、看到第几话与评分（本地小数评分受保护不被抹平，笔记正文和长篇手札不会外传）。"
      });
      ol.createEl("li", {
        text: "默认采用「仅手动推送」防误改；如希望在馆内改完进度或评分自动写回 Bangumi，可再勾选下方的自动写回开关。"
      });

      const form = card.createDiv("bm11-sync-guide-form");
      const inp = form.createEl("input", {
        type: "password",
        cls: "bm11-sync-token-inp",
        attr: {
          autocomplete: "off",
          placeholder: "在此粘贴 Bangumi 个人令牌（Access Token）…"
        },
        value: this.tokenDraft || cfg.accessToken || ""
      });
      inp.oninput = () => {
        this.tokenDraft = inp.value;
      };

      const verifyBtn = form.createEl("button", {
        cls: "bm11-btn is-primary",
        attr: { type: "button" },
        text: this.verifyingToken ? "验证中…" : "验证并连接"
      });
      verifyBtn.disabled = this.verifyingToken;
      verifyBtn.onclick = async () => {
        const rawVal = String(inp.value || "").trim();
        if (!rawVal) {
          if (NoticeClass) new NoticeClass("请先粘贴从 Bangumi 生成的个人令牌");
          return;
        }
        this.verifyingToken = true;
        verifyBtn.disabled = true;
        verifyBtn.textContent = "验证中…";
        try {
          const res = await verifyBangumiAccessToken(this.plugin, rawVal);
          if (res.ok && res.user) {
            this.tokenDraft = "";
            this.guideExpanded = false;
            if (NoticeClass) {
              new NoticeClass(
                `已连接 Bangumi 账号：${res.user.nickname || res.user.username}（现在可将本地进度与评分写回云端）`,
                4200
              );
            }
            if (typeof this.plugin.refreshOpenDashboardViews === "function") {
              this.plugin.refreshOpenDashboardViews().catch(() => {});
            }
            await this.loadData();
          } else if (NoticeClass) {
            new NoticeClass(res.error || "个人令牌验证失败，请核对是否复制完整", 4500);
          }
        } finally {
          this.verifyingToken = false;
          if (this.modalEl && this.modalEl.isConnected) this.render();
        }
      };

      const autoLabel = card.createEl("label", { cls: "bm11-sync-guide-opt" });
      const autoChk = autoLabel.createEl("input", { type: "checkbox" });
      autoChk.checked = cfg.autoPushOnEdit === true;
      autoChk.onchange = async () => {
        cfg.autoPushOnEdit = Boolean(autoChk.checked);
        if (typeof this.plugin.saveSettings === "function") {
          await this.plugin.saveSettings().catch(() => {});
        }
      };
      autoLabel.createSpan({
        text: "连接后，在馆内修改进度、状态或评分时自动写回 Bangumi（不勾选则仅在你点击「执行已选同步」或「推至 Bangumi」时写入）"
      });
    }

    renderListBodyOnly() {
      if (!this.bodyHost) return;
      v07Core.clear(this.bodyHost);
      const hasToken = hasConfiguredBangumiToken(this.plugin);
      const canPush = hasToken || Boolean(this.opts.allowPushPreview);

      if (this.loading) {
        const box = this.bodyHost.createDiv("bm11-sync-state-box");
        box.appendChild(syncIcon("refresh", 26));
        box.createDiv({ cls: "bm11-sync-state-title", text: "正在从 Bangumi 拉取云端记录并逐条核对…" });
        box.createDiv({ text: "将会核对观看状态、已看集数、个人评分与小数分保护状态。" });
        return;
      }

      if (this.errorText === "NO_ACCOUNT") {
        const box = this.bodyHost.createDiv("bm11-sync-state-box");
        box.appendChild(syncIcon("key", 26));
        box.createDiv({ cls: "bm11-sync-state-title", text: "尚未绑定 Bangumi 账号或个人令牌" });
        box.createDiv({
          text: "只填用户 ID 可做只读拉取；若希望把 Obsidian 中记录的状态、集数和评分写回 Bangumi 账号，直接按下方 3 步绑定个人令牌即可（完全可选）。"
        });
        this.renderWritebackGuideCard(this.bodyHost);
        return;
      }

      if (this.errorText) {
        const box = this.bodyHost.createDiv("bm11-sync-state-box");
        box.appendChild(syncIcon("alert", 26));
        box.createDiv({ cls: "bm11-sync-state-title", text: "无法加载 Bangumi 云端书目" });
        box.createDiv({ text: this.errorText });
        const retryBtn = box.createEl("button", {
          cls: "bm11-btn is-primary",
          attr: { type: "button" },
          text: "重新拉取云端书目"
        });
        retryBtn.onclick = () => this.loadData();
        return;
      }

      const visible = this.getVisibleEntries();
      if (visible.length === 0) {
        const box = this.bodyHost.createDiv("bm11-sync-state-box");
        box.appendChild(syncIcon("check", 26));
        box.createDiv({
          cls: "bm11-sync-state-title",
          text: this.searchQuery ? "没有匹配的番剧条目" : "当前分类下两端书目已全部对齐"
        });
        box.createDiv({
          text: this.searchQuery
            ? "试试换个关键词或清空搜索条件。"
            : `共比对 ${this.stats.total} 部作品，其中 ${this.stats.alignedCount} 部已对齐。`
        });
        if (this.searchQuery) {
          const clrBtn = box.createEl("button", {
            cls: "bm11-btn",
            attr: { type: "button" },
            text: "清空搜索"
          });
          clrBtn.onclick = () => {
            this.searchQuery = "";
            this.render();
          };
        }
        return;
      }

      const colHead = this.bodyHost.createDiv("bm11-sync-col-head");
      colHead.createSpan({ text: "本地馆藏（保护正文与手札）" });
      colHead.createSpan({ text: "同步方向决策" });
      colHead.createSpan({ text: "Bangumi 云端记录" });

      for (const entry of visible.slice(0, 120)) {
        const dec = this.decisions.get(entry.subjectId) || "keep";
        const row = this.bodyHost.createDiv(
          `bm11-sync-row ${dec === "push" ? "is-selected-push" : dec === "pull" ? "is-selected-pull" : ""}`
        );

        // 行抬头：番名 + 差异/护锁徽标
        const rHead = row.createDiv("bm11-sync-row-head");
        rHead.createDiv({ cls: "bm11-sync-row-title", text: `《${entry.title}》` });

        const badges = rHead.createDiv("bm11-sync-row-badges");
        if (entry.presence === "local_only") {
          badges.createSpan({ cls: "bm11-sync-pill", text: "仅本地有档" });
        } else if (entry.presence === "remote_only") {
          badges.createSpan({ cls: "bm11-sync-pill", text: "仅云端有档" });
        }
        if (entry.scoreDecimalLocked) {
          const lp = badges.createSpan({ cls: "bm11-sync-pill is-gold" });
          lp.appendChild(syncIcon("shield", 12));
          lp.createSpan({ text: entry.scoreLockLabel });
        }
        if (!entry.hasDiff && entry.scoreDecimalLocked) {
          const ap = badges.createSpan({ cls: "bm11-sync-pill is-ok" });
          ap.appendChild(syncIcon("check", 12));
          ap.createSpan({ text: "已对齐" });
        }

        // 双栏 + 中轴三态
        const grid = row.createDiv("bm11-sync-grid");

        // 左栏：本地馆藏
        const leftBox = grid.createDiv("bm11-sync-side");
        const leftLabel = leftBox.createDiv("bm11-sync-side-label");
        leftLabel.createSpan({ text: "本地馆藏" });
        if (entry.localReviewCount > 0) {
          leftLabel.createSpan({
            attr: { style: "color:var(--bm7-ok);font-weight:600;" },
            text: `手札 ${entry.localReviewCount} 条受保护`
          });
        }
        if (entry.localItem) {
          const lkv = leftBox.createDiv("bm11-sync-kv-line");
          lkv.createSpan({
            cls: `bm11-sync-kv-tag ${entry.stateDiff ? "is-diff" : ""}`,
            text: entry.localItem.state || "未设置"
          });
          const lTotal = entry.localItem.totalEpisodes ? `/${entry.localItem.totalEpisodes}` : "";
          lkv.createSpan({
            cls: `bm11-sync-kv-tag ${entry.epDiff ? "is-diff" : ""}`,
            text: `第 ${Number(entry.localItem.watchedEpisodes) || 0}${lTotal} 话`
          });
          const lScoreText =
            entry.localItem.personalScore !== null &&
            entry.localItem.personalScore !== undefined &&
            Number(entry.localItem.personalScore) > 0
              ? `评分 ${entry.localItem.personalScore}`
              : "未评分";
          lkv.createSpan({
            cls: `bm11-sync-kv-tag ${entry.scoreDiff ? "is-diff" : ""}`,
            text: lScoreText
          });
          if (entry.localShortComment) {
            leftBox.createDiv({
              cls: "bm11-sync-side-note",
              text: `本地短评摘录：「${entry.localShortComment.slice(0, 66)}${entry.localShortComment.length > 66 ? "…" : ""}」`
            });
          } else {
            leftBox.createDiv({
              cls: "bm11-sync-side-note",
              text: "拉回同步时不会修改笔记正文与剧集手札。"
            });
          }
        } else {
          leftBox.createDiv({
            cls: "bm11-sync-side-note",
            text: "本地笔记库尚未收录这部作品；选择「拉回本地」将自动建档。"
          });
        }

        // 中轴：三态单选
        const midBox = grid.createDiv("bm11-sync-mid");
        const tri = midBox.createDiv("bm11-sync-tri");

        const mkTriBtn = (val, label, iconName, clsExtra, disabled, tip) => {
          const b = tri.createEl("button", {
            cls: `bm11-tri-btn ${clsExtra} ${dec === val ? "is-active" : ""}`,
            attr: { type: "button", title: tip || label }
          });
          if (iconName) b.appendChild(syncIcon(iconName, 12));
          b.createSpan({ text: label });
          b.disabled = Boolean(disabled) || this.executing;
          b.onclick = () => {
            this.decisions.set(entry.subjectId, val);
            this.render();
          };
          return b;
        };

        mkTriBtn(
          "push",
          "推向云端",
          "arrowUp",
          "is-push",
          !entry.localItem || !canPush,
          !canPush ? "需要配置 Bangumi 个人令牌（PAT）后方可推向云端" : "以本地馆藏状态、集数与评分更新 Bangumi 云端"
        );
        mkTriBtn("keep", "保持现状", "", "", false, "跳过此条目，不做改动");
        mkTriBtn(
          "pull",
          "拉回本地",
          "arrowDown",
          "is-pull",
          !entry.remoteItem,
          "将云端状态、集数与整数分安全同步回本地（受小数精度锁与手札保护）"
        );

        if (dec === "push" && entry.localShortComment) {
          const chkLabel = midBox.createEl("label", { cls: "bm11-sync-comment-opt" });
          const chk = chkLabel.createEl("input", { type: "checkbox" });
          chk.checked = Boolean(this.commentOptIn.get(entry.subjectId));
          chk.onchange = () => {
            this.commentOptIn.set(entry.subjectId, chk.checked);
          };
          chkLabel.createSpan({ text: "一并推送这条短评至云端" });
        }

        // 右栏：Bangumi 云端
        const rightBox = grid.createDiv("bm11-sync-side");
        const rightLabel = rightBox.createDiv("bm11-sync-side-label");
        rightLabel.createSpan({ text: "Bangumi 云端" });
        rightLabel.createSpan({
          attr: { style: "color:var(--bm7-ink-3);" },
          text: `#${entry.subjectId}`
        });

        if (entry.remoteItem) {
          const rkv = rightBox.createDiv("bm11-sync-kv-line");
          rkv.createSpan({
            cls: `bm11-sync-kv-tag ${entry.stateDiff ? "is-diff" : ""}`,
            text: entry.remoteItem.remoteState || "未分类"
          });
          const rTotal = entry.remoteItem.totalEpisodes ? `/${entry.remoteItem.totalEpisodes}` : "";
          rkv.createSpan({
            cls: `bm11-sync-kv-tag ${entry.epDiff ? "is-diff" : ""}`,
            text: `第 ${entry.remoteItem.epStatus}${rTotal} 话`
          });
          rkv.createSpan({
            cls: `bm11-sync-kv-tag ${entry.scoreDiff ? "is-diff" : ""}`,
            text: entry.remoteItem.rate > 0 ? `整数分 ${entry.remoteItem.rate}` : "未评分"
          });
          if (entry.remoteItem.comment) {
            rightBox.createDiv({
              cls: "bm11-sync-side-note",
              text: `云端短评：「${entry.remoteItem.comment.slice(0, 66)}${entry.remoteItem.comment.length > 66 ? "…" : ""}」`
            });
          } else {
            rightBox.createDiv({
              cls: "bm11-sync-side-note",
              text: entry.remoteItem.updatedAt ? `云端更新时间：${entry.remoteItem.updatedAt.slice(0, 10)}` : "云端暂无公开短评"
            });
          }
        } else {
          rightBox.createDiv({
            cls: "bm11-sync-side-note",
            text: "Bangumi 账号尚未收藏此条目；推送时将自动先建档收藏再同步章节进度。"
          });
        }
      }
    }
  }

  const modal = new BangumiSyncReconcileModal(plugin.app);
  modal.open();
  return modal;
}

module.exports = {
  BGM_TOKEN_GENERATE_URL,
  DEFAULT_BANGUMI_SYNC_SETTINGS,
  LOCAL_TO_BGM_TYPE,
  BGM_TYPE_TO_LOCAL,
  ensureBangumiSyncSettings,
  hasConfiguredBangumiToken,
  localStateToBgmType,
  bgmTypeToLocalState,
  toBangumiIntegerRate,
  isScoreProtectedByDecimalLock,
  extractLatestShortReviewText,
  verifyBangumiAccessToken,
  pushSubjectCollectionToBangumi,
  fetchSubjectMainEpisodes,
  buildEpisodePatchPlan,
  pushEpisodeProgressToBangumi,
  pushFullAnimeStateToBangumi,
  enqueueBangumiAutoPush,
  flushBangumiPendingQueue,
  stopBangumiSyncService,
  fetchBangumiUserCollections,
  buildBangumiReconcileEntries,
  applyRemoteEntryToLocal,
  openBangumiSyncReconcileModal
};
