/**
 * 追番每周放送节目单与 RFC 5545 .ics 日历导出服务（v0.9.10「伴随之章」）
 * -------------------------------------------------------------------------
 * 1. 数据源双轨融合：Bangumi /calendar 6 小时缓存（6000ms 超时、离线韧性回退）+ 本地 airDate 推导 + 个人星期覆写。
 * 2. 双视角切换：「我的追番」（在看/想看连载新番）与「当季全网连载」（已收录显示进度，未收录支持一键 + 想看 / 导入建档）。
 * 3. 诚实三态行动徽标：
 *    - 态 1「本地已备 EP0X ▶」（桌面端本地目录已有未看新集，直连播放器）
 *    - 态 2「已播待下」（桌面端已到/已过本周更新日且本地尚无新集，直达下载助手快速模式）
 *    - 态 3「今日播出 / 周X更新 / 已追平 EP0X」（未到更新日、移动端或已追平最新集）
 * 4. 标准 RFC 5545 UTF-8 .ics 日历导出（含 RRULE:FREQ=WEEKLY;COUNT=13 与规范转义）。
 *
 * 跨端约束：零裸调 Node 内置模块，网络请求走 Obsidian requestUrl，平台探测走 ./platform-env.js。
 */

const { requestUrl, Notice } = require("obsidian");
const {
  isDesktopNodeAvailable,
  isMobileEnv,
  tryRequireNode,
  normalizeUnicodeNfc
} = require("./platform-env.js");
const localMediaIndexService = require("./local-media-index-service.js");

const CALENDAR_API_URL = "https://api.bgm.tv/calendar";
const CALENDAR_TTL_MS = 6 * 60 * 60 * 1000;
const CALENDAR_TIMEOUT_MS = 6000;
const BGM_HEADERS = {
  "User-Agent": "Curelove/bangumi-manager (https://github.com/Curelove/bangumi-manager)",
  Accept: "application/json"
};

const WEEKDAY_META = [
  { id: 1, cn: "周一", short: "一", en: "Mon", ics: "MO" },
  { id: 2, cn: "周二", short: "二", en: "Tue", ics: "TU" },
  { id: 3, cn: "周三", short: "三", en: "Wed", ics: "WE" },
  { id: 4, cn: "周四", short: "四", en: "Thu", ics: "TH" },
  { id: 5, cn: "周五", short: "五", en: "Fri", ics: "FR" },
  { id: 6, cn: "周六", short: "六", en: "Sat", ics: "SA" },
  { id: 7, cn: "周日", short: "日", en: "Sun", ics: "SU" }
];

const WEEKDAY_BY_ID = new Map(WEEKDAY_META.map((w) => [w.id, w]));

function getWeekdayIdFromDate(dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  if (Number.isNaN(d.getTime())) return 1;
  const jsDay = d.getDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 7 : jsDay;
}

function getWeekdayLabel(weekdayId) {
  return WEEKDAY_BY_ID.get(Number(weekdayId))?.cn || "周一";
}

function parseAirDateToDate(rawStr) {
  const s = String(rawStr || "").trim();
  if (!s) return null;
  const m = s.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const da = parseInt(m[3], 10);
  if (y < 1950 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31) return null;
  const dt = new Date(y, mo - 1, da, 0, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function startOfLocalDay(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  return x;
}

function normalizeTitleLookupKey(raw) {
  return normalizeUnicodeNfc(String(raw || ""))
    .toLowerCase()
    .replace(/[《》「」『』\[\]()（）【】·・:：\-—_.,!?！？~～\s]+/g, "")
    .trim();
}

function getAnimeScheduleKey(item) {
  if (!item) return "";
  if (typeof localMediaIndexService.getAnimeBindingKey === "function") {
    const k = localMediaIndexService.getAnimeBindingKey(item);
    if (k) return k;
  }
  const sid = String(item.subjectId || "").trim();
  if (sid) return `bgm:${sid}`;
  const notePath = String(item.file?.path || item.path || "").trim().replace(/\\/g, "/");
  if (notePath) return `note:${notePath}`;
  return item.name ? `title:${normalizeTitleLookupKey(item.name)}` : "";
}

/* ==================== Bangumi /calendar 解析与 6 小时离线韧性缓存 ==================== */

function normalizeCalendarApiResponse(rawList) {
  const buckets = new Map();
  for (const w of WEEKDAY_META) {
    buckets.set(w.id, { weekdayId: w.id, cn: w.cn, short: w.short, en: w.en, items: [] });
  }
  if (!Array.isArray(rawList)) {
    return Array.from(buckets.values());
  }

  for (const dayObj of rawList) {
    if (!dayObj || typeof dayObj !== "object") continue;
    const rawId = Number(dayObj.weekday?.id ?? dayObj.weekdayId ?? 0);
    const weekdayId = rawId >= 1 && rawId <= 7 ? rawId : null;
    if (!weekdayId || !buckets.has(weekdayId)) continue;
    const targetBucket = buckets.get(weekdayId);
    const arr = Array.isArray(dayObj.items) ? dayObj.items : [];
    for (const rawItem of arr) {
      if (!rawItem) continue;
      const sid = String(rawItem.id ?? rawItem.subjectId ?? "").trim();
      if (!sid) continue;
      const nameCn = String(rawItem.name_cn || rawItem.nameCn || "").trim();
      const nameJp = String(rawItem.nameJp || (rawItem.name && rawItem.name !== nameCn ? rawItem.name : "") || "").trim();
      const title = nameCn || String(rawItem.name || "").trim() || nameJp || `Subject ${sid}`;
      const cover = String(
        rawItem.cover ||
          rawItem.images?.common ||
          rawItem.images?.medium ||
          rawItem.images?.large ||
          rawItem.images?.small ||
          ""
      ).trim();
      const scoreNum = Number(rawItem.rating?.score ?? rawItem.rating);
      targetBucket.items.push({
        subjectId: sid,
        name: title,
        nameCn,
        nameJp,
        cover,
        airDate: String(rawItem.air_date || rawItem.airDate || "").trim(),
        rating: Number.isFinite(scoreNum) && scoreNum > 0 ? Number(scoreNum.toFixed(1)) : null,
        rank: Number(rawItem.rank) || null,
        url: String(rawItem.url || `https://bgm.tv/subject/${sid}`).replace(/^http:\/\//i, "https://"),
        weekdayId
      });
    }
  }
  return Array.from(buckets.values());
}

function getCachedBangumiCalendar(plugin) {
  const cache = plugin?.settings?.bgmCalendarCache;
  if (!cache || typeof cache !== "object" || !Array.isArray(cache.days)) {
    return { days: normalizeCalendarApiResponse([]), fetchedAtMs: 0, hasData: false };
  }
  const normalized = normalizeCalendarApiResponse(cache.days);
  const total = normalized.reduce((acc, d) => acc + d.items.length, 0);
  return {
    days: normalized,
    fetchedAtMs: Number(cache.fetchedAtMs) || 0,
    hasData: total > 0
  };
}

async function requestCalendarWithTimeout(timeoutMs = CALENDAR_TIMEOUT_MS) {
  let timer = null;
  const reqPromise = requestUrl({
    url: CALENDAR_API_URL,
    method: "GET",
    headers: BGM_HEADERS,
    throw: false
  });
  reqPromise.catch(() => {});
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("CALENDAR_TIMEOUT")), timeoutMs);
  });
  try {
    return await Promise.race([reqPromise, timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function fetchBangumiCalendar(plugin, opts = {}) {
  const cached = getCachedBangumiCalendar(plugin);
  const nowMs = Date.now();
  const isFresh = cached.hasData && nowMs - cached.fetchedAtMs < CALENDAR_TTL_MS;
  if (!opts.force && isFresh) {
    return {
      ok: true,
      fromCache: true,
      offlineFallback: false,
      fetchedAtMs: cached.fetchedAtMs,
      days: cached.days
    };
  }

  try {
    const resp = await requestCalendarWithTimeout(Number(opts.timeoutMs) || CALENDAR_TIMEOUT_MS);
    if (resp && resp.status >= 200 && resp.status < 300) {
      const json = resp.json || (resp.text ? JSON.parse(resp.text) : null);
      if (Array.isArray(json) && json.length > 0) {
        const days = normalizeCalendarApiResponse(json);
        if (plugin && plugin.settings) {
          plugin.settings.bgmCalendarCache = {
            fetchedAtMs: nowMs,
            days
          };
          if (typeof plugin.saveSettings === "function") {
            plugin.saveSettings().catch(() => {});
          }
        }
        return {
          ok: true,
          fromCache: false,
          offlineFallback: false,
          fetchedAtMs: nowMs,
          days
        };
      }
    }
  } catch (_) {}

  // 断网或接口波动时零报错平滑回退到旧缓存或空骨架
  return {
    ok: false,
    fromCache: cached.hasData,
    offlineFallback: true,
    fetchedAtMs: cached.fetchedAtMs,
    days: cached.days
  };
}

/* ==================== 星期归属推导与个人覆写 ==================== */

function buildCalendarLookupIndex(calendarDays) {
  const bySubjectId = new Map();
  const byTitleKey = new Map();
  for (const day of Array.isArray(calendarDays) ? calendarDays : []) {
    const wd = Number(day.weekdayId || day.weekday?.id);
    if (wd < 1 || wd > 7) continue;
    for (const item of Array.isArray(day.items) ? day.items : []) {
      if (!item) continue;
      const sid = String(item.subjectId || item.id || "").trim();
      const entry = Object.assign({}, item, { subjectId: sid, weekdayId: wd });
      if (sid) bySubjectId.set(sid, entry);
      const k1 = normalizeTitleLookupKey(item.name || item.nameCn || "");
      const k2 = normalizeTitleLookupKey(item.nameJp || "");
      if (k1 && !byTitleKey.has(k1)) byTitleKey.set(k1, entry);
      if (k2 && !byTitleKey.has(k2)) byTitleKey.set(k2, entry);
    }
  }
  return { bySubjectId, byTitleKey };
}

function getAnimeWeekdayOverride(plugin, item) {
  if (!item) return null;
  const direct = parseInt(item.broadcastWeekdayOverride, 10);
  if (Number.isFinite(direct) && direct >= 1 && direct <= 7) return direct;
  const overrides = plugin?.settings?.broadcastWeekdayOverrides;
  if (!overrides || typeof overrides !== "object") return null;
  const key = getAnimeScheduleKey(item);
  if (key && overrides[key]) {
    const val = parseInt(overrides[key], 10);
    if (Number.isFinite(val) && val >= 1 && val <= 7) return val;
  }
  const sid = String(item.subjectId || "").trim();
  if (sid && overrides[`bgm:${sid}`]) {
    const val = parseInt(overrides[`bgm:${sid}`], 10);
    if (Number.isFinite(val) && val >= 1 && val <= 7) return val;
  }
  return null;
}

async function setAnimeBroadcastWeekdayOverride(plugin, item, weekdayId) {
  if (!plugin || !plugin.settings || !item) return false;
  if (!plugin.settings.broadcastWeekdayOverrides || typeof plugin.settings.broadcastWeekdayOverrides !== "object") {
    plugin.settings.broadcastWeekdayOverrides = {};
  }
  const key = getAnimeScheduleKey(item);
  if (!key) return false;
  const wd = parseInt(weekdayId, 10);
  if (Number.isFinite(wd) && wd >= 1 && wd <= 7) {
    plugin.settings.broadcastWeekdayOverrides[key] = wd;
  } else {
    delete plugin.settings.broadcastWeekdayOverrides[key];
  }
  if (typeof plugin.saveSettings === "function") {
    await plugin.saveSettings().catch(() => {});
  }
  return true;
}

function resolveAnimeBroadcastWeekday(plugin, item, calendarIndex) {
  if (!item) return { weekdayId: null, source: "none", calItem: null };

  // 1. 优先匹配个人星期覆写（适配国内/字幕组延后一天等习惯）
  const overrideWd = getAnimeWeekdayOverride(plugin, item);
  const sid = String(item.subjectId || "").trim();
  const calHit =
    (calendarIndex && sid && calendarIndex.bySubjectId.get(sid)) ||
    (calendarIndex && item.name && calendarIndex.byTitleKey.get(normalizeTitleLookupKey(item.name))) ||
    (calendarIndex && item.japaneseName && calendarIndex.byTitleKey.get(normalizeTitleLookupKey(item.japaneseName))) ||
    null;

  if (overrideWd) {
    return { weekdayId: overrideWd, source: "override", calItem: calHit };
  }

  // 2. 其次匹配 Bangumi /calendar 返回的 weekday.id
  if (calHit && calHit.weekdayId >= 1 && calHit.weekdayId <= 7) {
    return { weekdayId: calHit.weekdayId, source: "calendar", calItem: calHit };
  }

  // 3. 再次根据条目 item.airDate 推导星期几
  const airDt = parseAirDateToDate(item.airDate);
  if (airDt) {
    return { weekdayId: getWeekdayIdFromDate(airDt), source: "airDate", calItem: null };
  }

  return { weekdayId: null, source: "none", calItem: null };
}

/* ==================== 诚实三态行动徽标计算 ==================== */

function estimateAiredEpisodes(airDateStr, totalEpisodes, now = new Date()) {
  const airDt = parseAirDateToDate(airDateStr);
  if (!airDt) return null;
  const today0 = startOfLocalDay(now);
  const air0 = startOfLocalDay(airDt);
  const diffDays = Math.floor((today0.getTime() - air0.getTime()) / 86400000);
  if (diffDays < 0) return 0;
  let est = Math.floor(diffDays / 7) + 1;
  const total = parseInt(totalEpisodes, 10) || 0;
  if (total > 0 && est > total) est = total;
  return est;
}

function computeScheduleActionBadge(entry, local = null, opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date();
  const todayWeekdayId = Number(opts.todayWeekdayId) || getWeekdayIdFromDate(now);
  const desktop = opts.desktop !== undefined ? Boolean(opts.desktop) : isDesktopNodeAvailable();
  const wd = Number(entry?.weekdayId) || 1;
  const wdLabel = getWeekdayLabel(wd);

  if (!entry || !entry.inVault) {
    return {
      state: wd === todayWeekdayId ? "today" : "scheduled",
      label: wd === todayWeekdayId ? "今日播出" : `${wdLabel}更新`,
      tone: wd === todayWeekdayId ? "today" : "muted",
      action: "open_bgm",
      targetEp: null
    };
  }

  const watched = Math.max(0, Number(entry.watchedEpisodes) || 0);
  const total = parseInt(entry.totalEpisodes, 10) || 0;
  const nextEp = total > 0 && watched >= total ? null : watched + 1;
  const airedEst = estimateAiredEpisodes(entry.airDate, total, now);

  // 态 1：桌面端本地已有未看新集 -> 主色高亮「本地已备 EP0X ▶」
  const hasLocalNext = Boolean(
    desktop &&
      local &&
      (local.hasLocalNext ||
        local.nextEpisodeFile ||
        (Number(local.maxLocalEpisode) || 0) > watched ||
        (Number(local.newCount) || 0) > 0)
  );
  if (hasLocalNext && nextEp !== null) {
    const playEp = Number(local.nextEpisodeNumber) || nextEp;
    return {
      state: "local_ready",
      label: `本地已备 EP${String(playEp).padStart(2, "0")} ▶`,
      tone: "primary",
      action: "play",
      targetEp: playEp
    };
  }

  // 态 2：桌面端正在追看（在看）且已到/已过本周更新日，进度尚未追平最新已播集且本地无未看文件 -> 暖金「已播待下」
  if (desktop && nextEp !== null && entry.watchState === "在看") {
    const reachedThisWeek = todayWeekdayId >= wd;
    const behindAired =
      airedEst !== null
        ? airedEst > watched && airedEst > 0
        : true;
    if (reachedThisWeek && behindAired) {
      return {
        state: "aired_wait_download",
        label: "已播待下",
        tone: "warm",
        action: "download",
        targetEp: nextEp
      };
    }
  }

  // 态 3：已追平 / 今日播出 / 周X更新
  if ((total > 0 && watched >= total) || (airedEst !== null && watched > 0 && watched >= airedEst)) {
    return {
      state: "caught_up",
      label: `已追平 EP${String(watched).padStart(2, "0")}`,
      tone: "muted",
      action: "open",
      targetEp: null
    };
  }
  if (wd === todayWeekdayId) {
    return {
      state: "today",
      label: "今日播出",
      tone: "today",
      action: "open",
      targetEp: nextEp
    };
  }
  return {
    state: "scheduled",
    label: `${wdLabel}更新`,
    tone: "muted",
    action: "open",
    targetEp: nextEp
  };
}

/* ==================== 双视角节目单模型构建（我的追番 / 当季全网连载） ==================== */

function isLikelyCurrentlyAiringVaultItem(item, resolvedWd, now = new Date()) {
  if (!item) return false;
  if (item.state !== "在看" && item.state !== "想看") return false;
  if (!resolvedWd || !resolvedWd.weekdayId) return false;
  // 1. 在 Bangumi /calendar 命中或用户手动覆写了更新星期 -> 必定纳入
  if (resolvedWd.source === "calendar" || resolvedWd.source === "override") {
    return true;
  }
  // 2. 本地 airDate 推导：未完结且在近 220 天内开播（或未来 45 天即将开播）的追更新番
  const total = parseInt(item.totalEpisodes, 10) || 0;
  const watched = Math.max(0, Number(item.watchedEpisodes) || 0);
  if (total > 0 && watched >= total) return false;
  const airDt = parseAirDateToDate(item.airDate);
  if (!airDt) return false;
  const diffDays = (startOfLocalDay(now).getTime() - startOfLocalDay(airDt).getTime()) / 86400000;
  return diffDays >= -45 && diffDays <= 220;
}

function buildBroadcastScheduleModel(plugin, vaultItems = [], calendarDays = [], opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date();
  const todayWeekdayId = Number(opts.todayWeekdayId) || getWeekdayIdFromDate(now);
  const desktop = opts.desktop !== undefined ? Boolean(opts.desktop) : isDesktopNodeAvailable();
  const getLocal = typeof opts.getLocal === "function" ? opts.getLocal : () => null;
  const getCover = typeof opts.getCover === "function" ? opts.getCover : (it) => (it && it.cover) || "";

  const normalizedDays = normalizeCalendarApiResponse(calendarDays);
  const calIndex = buildCalendarLookupIndex(normalizedDays);
  const realVault = (Array.isArray(vaultItems) ? vaultItems : []).filter((it) => it && !it.isSamplePreviewItem);

  const vaultBySid = new Map();
  const vaultByTitle = new Map();
  for (const it of realVault) {
    const sid = String(it.subjectId || "").trim();
    if (sid) vaultBySid.set(sid, it);
    const tk = normalizeTitleLookupKey(it.name || "");
    if (tk && !vaultByTitle.has(tk)) vaultByTitle.set(tk, it);
    const jk = normalizeTitleLookupKey(it.japaneseName || "");
    if (jk && !vaultByTitle.has(jk)) vaultByTitle.set(jk, it);
  }

  const makeEmptyBuckets = () =>
    WEEKDAY_META.map((w) => ({
      weekdayId: w.id,
      cn: w.cn,
      short: w.short,
      en: w.en,
      isToday: w.id === todayWeekdayId,
      entries: []
    }));

  // 1. 「我的追番」视角
  const mineDays = makeEmptyBuckets();
  const mineEntries = [];
  const seenMineKeys = new Set();

  for (const it of realVault) {
    const resolved = resolveAnimeBroadcastWeekday(plugin, it, calIndex);
    if (!isLikelyCurrentlyAiringVaultItem(it, resolved, now)) continue;
    const key = getAnimeScheduleKey(it);
    if (seenMineKeys.has(key)) continue;
    seenMineKeys.add(key);

    const loc = desktop ? getLocal(it) : null;
    const entry = {
      key,
      inVault: true,
      item: it,
      subjectId: String(it.subjectId || resolved.calItem?.subjectId || ""),
      name: it.name,
      cover: getCover(it) || resolved.calItem?.cover || "",
      watchState: it.state || "",
      watchedEpisodes: Math.max(0, Number(it.watchedEpisodes) || 0),
      totalEpisodes: parseInt(it.totalEpisodes, 10) || 0,
      airDate: it.airDate || resolved.calItem?.airDate || "",
      rating: it.publicScore ?? it.bangumiScore ?? resolved.calItem?.rating ?? null,
      bgmUrl: it.bgmUrl || (it.subjectId ? `https://bgm.tv/subject/${it.subjectId}` : resolved.calItem?.url || ""),
      weekdayId: resolved.weekdayId,
      weekdaySource: resolved.source,
      local: loc
    };
    entry.badge = computeScheduleActionBadge(entry, loc, { todayWeekdayId, desktop, now });
    mineEntries.push(entry);
    const bucket = mineDays[entry.weekdayId - 1];
    if (bucket) bucket.entries.push(entry);
  }

  // 若离线且严格近 220 天为空，温和纳入处于「在看」且未完结、有明确 airDate 的作品避免空洞
  if (mineEntries.length === 0) {
    for (const it of realVault) {
      if (it.state !== "在看") continue;
      const total = parseInt(it.totalEpisodes, 10) || 0;
      const watched = Math.max(0, Number(it.watchedEpisodes) || 0);
      if (total > 0 && watched >= total) continue;
      const resolved = resolveAnimeBroadcastWeekday(plugin, it, calIndex);
      if (!resolved.weekdayId) continue;
      const key = getAnimeScheduleKey(it);
      if (seenMineKeys.has(key)) continue;
      seenMineKeys.add(key);
      const loc = desktop ? getLocal(it) : null;
      const entry = {
        key,
        inVault: true,
        item: it,
        subjectId: String(it.subjectId || ""),
        name: it.name,
        cover: getCover(it),
        watchState: it.state,
        watchedEpisodes: watched,
        totalEpisodes: total,
        airDate: it.airDate || "",
        rating: it.publicScore ?? it.bangumiScore ?? null,
        bgmUrl: it.bgmUrl || (it.subjectId ? `https://bgm.tv/subject/${it.subjectId}` : ""),
        weekdayId: resolved.weekdayId,
        weekdaySource: resolved.source,
        local: loc
      };
      entry.badge = computeScheduleActionBadge(entry, loc, { todayWeekdayId, desktop, now });
      mineEntries.push(entry);
      const bucket = mineDays[entry.weekdayId - 1];
      if (bucket) bucket.entries.push(entry);
    }
  }

  // 排序：本地已备 > 已播待下 > 在看 > 想看
  const badgeRank = { local_ready: 4, aired_wait_download: 3, today: 2, scheduled: 1, caught_up: 0 };
  for (const day of mineDays) {
    day.entries.sort((a, b) => {
      const ra = badgeRank[a.badge?.state] ?? 0;
      const rb = badgeRank[b.badge?.state] ?? 0;
      if (rb !== ra) return rb - ra;
      const sa = a.watchState === "在看" ? 1 : 0;
      const sb = b.watchState === "在看" ? 1 : 0;
      return sb - sa || String(a.name).localeCompare(String(b.name), "zh-CN");
    });
  }

  // 2. 「当季全网连载」视角
  const allDays = makeEmptyBuckets();
  const allEntries = [];
  for (const day of normalizedDays) {
    const bucket = allDays[day.weekdayId - 1];
    if (!bucket) continue;
    for (const calItem of day.items) {
      const sid = String(calItem.subjectId || "").trim();
      const matchedVault =
        (sid && vaultBySid.get(sid)) ||
        vaultByTitle.get(normalizeTitleLookupKey(calItem.name || "")) ||
        vaultByTitle.get(normalizeTitleLookupKey(calItem.nameJp || "")) ||
        null;
      const loc = matchedVault && desktop ? getLocal(matchedVault) : null;
      const entry = {
        key: matchedVault ? getAnimeScheduleKey(matchedVault) : `cal:${sid}`,
        inVault: Boolean(matchedVault),
        item: matchedVault,
        calItem,
        subjectId: sid,
        name: matchedVault ? matchedVault.name : calItem.name,
        cover: matchedVault ? getCover(matchedVault) || calItem.cover : calItem.cover,
        watchState: matchedVault ? matchedVault.state || "" : "",
        watchedEpisodes: matchedVault ? Math.max(0, Number(matchedVault.watchedEpisodes) || 0) : 0,
        totalEpisodes: matchedVault ? parseInt(matchedVault.totalEpisodes, 10) || 0 : 0,
        airDate: calItem.airDate || matchedVault?.airDate || "",
        rating: calItem.rating ?? (matchedVault ? matchedVault.publicScore ?? matchedVault.bangumiScore : null),
        bgmUrl: calItem.url || (sid ? `https://bgm.tv/subject/${sid}` : ""),
        weekdayId: day.weekdayId,
        weekdaySource: "calendar",
        local: loc
      };
      entry.badge = computeScheduleActionBadge(entry, loc, { todayWeekdayId, desktop, now });
      allEntries.push(entry);
      bucket.entries.push(entry);
    }
    // 已收录优先，其次按评分降序
    bucket.entries.sort((a, b) => {
      if (a.inVault !== b.inVault) return a.inVault ? -1 : 1;
      return (Number(b.rating) || 0) - (Number(a.rating) || 0);
    });
  }

  return {
    todayWeekdayId,
    mineDays,
    allDays,
    mineEntries,
    allEntries,
    mineCount: mineEntries.length,
    allCount: allEntries.length
  };
}

/* ==================== 标准 RFC 5545 .ics 日历导出 ==================== */

function escapeIcsText(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function formatIcsDateYmd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${da}`;
}

function formatIcsUtcStamp(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${da}T${hh}${mm}${ss}Z`;
}

function nextDateForWeekday(targetWeekdayId, fromDate = new Date()) {
  const base = startOfLocalDay(fromDate);
  const curWd = getWeekdayIdFromDate(base);
  let delta = Number(targetWeekdayId) - curWd;
  if (delta < 0) delta += 7;
  const out = new Date(base.getTime() + delta * 86400000);
  return out;
}

function generateBroadcastScheduleIcs(entries = [], opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date();
  const calName = String(opts.calendarName || "追番每周放送表");
  const repeatCount = Math.max(1, Math.min(52, parseInt(opts.repeatCount, 10) || 13));
  const dtStamp = formatIcsUtcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Curelove//Bangumi Manager//CN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calName)}`
  ];

  const list = Array.isArray(entries) ? entries.filter((e) => e && e.name && e.weekdayId >= 1 && e.weekdayId <= 7) : [];
  list.forEach((entry, idx) => {
    const wdMeta = WEEKDAY_BY_ID.get(Number(entry.weekdayId)) || WEEKDAY_META[0];
    const startDt = nextDateForWeekday(wdMeta.id, now);
    const endDt = new Date(startDt.getTime() + 86400000);
    const uidToken = String(entry.subjectId || entry.key || idx)
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 32) || String(idx);
    const descParts = [];
    if (entry.inVault) {
      const prog = entry.totalEpisodes
        ? `当前进度：第 ${entry.watchedEpisodes || 0} / ${entry.totalEpisodes} 集`
        : `当前进度：已看 ${entry.watchedEpisodes || 0} 集`;
      descParts.push(prog);
    }
    if (entry.airDate) descParts.push(`开播日期：${entry.airDate}`);
    if (entry.bgmUrl) descParts.push(`Bangumi：${entry.bgmUrl}`);

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:bm-schedule-${uidToken}-w${wdMeta.id}@bangumi-manager`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${formatIcsDateYmd(startDt)}`);
    lines.push(`DTEND;VALUE=DATE:${formatIcsDateYmd(endDt)}`);
    lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${wdMeta.ics};COUNT=${repeatCount}`);
    lines.push(`SUMMARY:${escapeIcsText(`《${entry.name}》更新`)}`);
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`);
    }
    lines.push("END:VEVENT");
  });

  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

async function exportBroadcastScheduleIcs(plugin, entries = [], opts = {}) {
  const list = Array.isArray(entries) ? entries.filter((e) => e && e.name && e.weekdayId >= 1 && e.weekdayId <= 7) : [];
  if (list.length === 0) {
    if (Notice) new Notice("当前节目单视图没有可导出的番剧排期。", 3500);
    return { ok: false, reason: "empty" };
  }

  const icsContent = generateBroadcastScheduleIcs(list, opts);
  const fileName = String(opts.fileName || "追番放送表.ics");
  const vaultRelPath = `附件/${fileName}`;

  try {
    if (plugin && plugin.app && plugin.app.vault) {
      if (typeof plugin.ensureVaultFolder === "function") {
        await plugin.ensureVaultFolder("附件");
      }
      const existing = plugin.app.vault.getAbstractFileByPath(vaultRelPath);
      if (existing) {
        await plugin.app.vault.modify(existing, icsContent);
      } else {
        await plugin.app.vault.create(vaultRelPath, icsContent);
      }

      let absPath = "";
      if (isDesktopNodeAvailable() && !isMobileEnv()) {
        const pathMod = tryRequireNode("path");
        const adapter = plugin.app.vault.adapter;
        if (pathMod && adapter && typeof adapter.getBasePath === "function") {
          absPath = pathMod.join(adapter.getBasePath(), vaultRelPath);
          if (opts.revealInFolder !== false) {
            try {
              const electron = tryRequireNode("electron");
              if (electron?.shell?.showItemInFolder) {
                electron.shell.showItemInFolder(absPath);
              }
            } catch (_) {}
          }
        }
      }

      if (Notice) {
        new Notice(`已导出 ${list.length} 部追番排期至「${vaultRelPath}」（可直接双击导入系统日历 / 手机日历）`, 5200);
      }
      return { ok: true, count: list.length, vaultRelPath, absPath, content: icsContent };
    }
  } catch (err) {
    // 降级触发浏览器 Blob 下载
    if (typeof document !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined") {
      try {
        const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        if (Notice) new Notice(`已生成 ${list.length} 部追番日历文件（${fileName}）`, 4200);
        return { ok: true, count: list.length, method: "blob", content: icsContent };
      } catch (_) {}
    }
    if (Notice) new Notice(`导出 .ics 日历失败：${err?.message || "未知错误"}`, 4500);
    return { ok: false, error: err?.message || "export_failed" };
  }

  return { ok: true, count: list.length, content: icsContent };
}

module.exports = {
  CALENDAR_API_URL,
  CALENDAR_TTL_MS,
  WEEKDAY_META,
  getWeekdayIdFromDate,
  getWeekdayLabel,
  parseAirDateToDate,
  normalizeCalendarApiResponse,
  getCachedBangumiCalendar,
  fetchBangumiCalendar,
  buildCalendarLookupIndex,
  getAnimeWeekdayOverride,
  setAnimeBroadcastWeekdayOverride,
  resolveAnimeBroadcastWeekday,
  estimateAiredEpisodes,
  computeScheduleActionBadge,
  buildBroadcastScheduleModel,
  escapeIcsText,
  generateBroadcastScheduleIcs,
  exportBroadcastScheduleIcs
};
