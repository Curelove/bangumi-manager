"use strict";

/**
 * Bangumi Manager v1.0.0 · 私人番剧策展海报工坊
 *
 * 一张海报 = 一本私人出版物。六款装帧各有自己的纸、墨与器物：
 *   roxy   羊皮纸手记  —— 星轨弧线、相角贴、圆形藏书印
 *   paper  活字书目    —— 双线栏、首字下沉、点线引导、朱红方印与版权页
 *   cinema 胶片放映单  —— 两侧齿孔、片格放映场次、字幕卡、撕角入场券
 *   cel    晴空画集    —— 定位尺孔、网点、硬阴影、从封面取色的色指定
 *   glow   柔光展签    —— 墙面光晕、卡纸装裱、错落挂画与展签
 *   follow 极简策展卡  —— 跟随宿主亮暗的瑞士网格与大号数字
 *
 * 纯原生 Canvas 2D 绘制，不依赖任何第三方截图库；封面一律读取字节流后
 * 转 Blob 再解码，画布永不被跨域污染，读不到的封面用书脊占位代替。
 */

const CURATION_POSTER_STYLE_ID = "bm100-curation-poster-style";
const POSTER_W = 1080;
const THEME_IDS = ["roxy", "paper", "cinema", "cel", "glow", "follow"];
const THEME_META = {
  roxy: { name: "羊皮纸手记", hint: "星轨与藏书印" },
  paper: { name: "活字书目", hint: "朱印与版权页" },
  cinema: { name: "胶片放映单", hint: "齿孔与入场券" },
  cel: { name: "晴空画集", hint: "网点与色指定" },
  glow: { name: "柔光展签", hint: "卡纸与展签" },
  follow: { name: "极简卡片", hint: "跟随宿主亮暗" }
};
const SCOPE_META = {
  season: { tab: "本季", kind: "本季汇总" },
  year: { tab: "年度", kind: "年度汇总" },
  hall: { tab: "殿堂", kind: "殿堂精选" }
};
const MAX_WORKS = { season: 15, year: 24, hall: 18 };
const SEASON_NAMES = ["冬", "春", "夏", "秋"];
const SEASON_MONTHS = [1, 4, 7, 10];
const PREFS_KEY = "bm100-curation-poster-prefs";
const DEFAULT_CURATOR = "私人番剧档案馆";
const POSTER_FOLDER = "附件/策展海报";

const SERIF = '"Noto Serif SC","Source Han Serif SC","Source Han Serif CN","Songti SC","STSong","SimSun",serif';
const SANS = '"PingFang SC","Microsoft YaHei","Noto Sans SC","Source Han Sans SC","Hiragino Sans GB",sans-serif';
const KAI = '"LXGW WenKai","KaiTi","STKaiti","Kaiti SC","BiauKai",' + SERIF;
const MONO = '"JetBrains Mono","SF Mono","Cascadia Mono",Consolas,"Courier New",monospace';

// ---------------------------------------------------------------- lazy deps
function obs() {
  try { return require("obsidian"); } catch (_) { return {}; }
}
function penv() {
  try { return require("./platform-env.js"); } catch (_) { return {}; }
}
function themesMod() {
  try { return require("./v07-themes.js"); } catch (_) { return null; }
}
function isMobile() {
  try { const p = penv(); return typeof p.isMobileEnv === "function" ? Boolean(p.isMobileEnv()) : false; } catch (_) { return false; }
}
function nodeMod(name) {
  try { const p = penv(); return typeof p.tryRequireNode === "function" ? p.tryRequireNode(name) : null; } catch (_) { return null; }
}
function hostIsDark() {
  try { return typeof document !== "undefined" && document.body && document.body.classList.contains("theme-dark"); } catch (_) { return false; }
}
function resolvePluginTheme(plugin) {
  const raw = plugin && plugin.settings ? plugin.settings.archiveAppearance : null;
  const m = themesMod();
  try { if (m && typeof m.normalizeAppearance === "function") return m.normalizeAppearance(raw).theme; } catch (_) { /* ignore */ }
  const t = raw && raw.theme;
  return THEME_IDS.includes(t) ? t : "follow";
}

// ---------------------------------------------------------------- pure helpers
function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}
function fmtScore(n) {
  if (n === null || n === undefined) return "";
  return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
}
const CN_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const CN_UPPER = ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖", "拾"];
function cnNumber(n, upper) {
  const t = upper ? CN_UPPER : CN_DIGITS;
  if (n <= 10) return t[n] || String(n);
  if (n < 20) return t[10] + t[n - 10];
  if (n < 100) return t[Math.floor(n / 10)] + t[10] + (n % 10 ? t[n % 10] : "");
  return String(n);
}
function roundLabel(round) {
  return round >= 2 ? `${cnNumber(round)}刷` : "";
}
function normName(s) {
  return String(s || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s·・:：!！?？~〜「」『』()（）[\]【】<>《》,，.。'"“”‘’\-—_/\\|]+/g, "");
}
function titleMatch(a, b) {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const m = Math.min(x.length, y.length);
  return m >= 3 && (x.includes(y) || y.includes(x));
}
function splitPeople(s) {
  return String(s || "")
    .split(/[/／、,，;；&＆×]+|\s+x\s+/i)
    .map((t) => t.trim())
    .filter((t) => t && !["未知", "无", "-", "—", "暂无"].includes(t));
}
function splitTags(s) {
  if (Array.isArray(s)) {
    return s.map((t) => String(t).trim()).filter((t) => t && t.toLowerCase() !== "bangumi");
  }
  return String(s || "")
    .split(/[\s,，、/#;；]+/)
    .map((t) => t.trim())
    .filter((t) => t && t.toLowerCase() !== "bangumi" && Array.from(t).length <= 12);
}
function hashHue(str) {
  let h = 2166136261;
  const s = String(str || "番");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function pad2(n) {
  return String(n).padStart(2, "0");
}
function cleanQuoteText(s) {
  return String(s || "")
    .replace(/!?\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, a, __, b) => b || a)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_=~`>#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
function truncateChars(s, n) {
  const arr = Array.from(String(s || ""));
  return arr.length > n ? arr.slice(0, n).join("") + "…" : arr.join("");
}

function seasonOf(item) {
  let year = num(item && item.year);
  let month = null;
  const m = String((item && item.season) || "").match(/(\d{1,2})\s*月/);
  if (m) month = parseInt(m[1], 10);
  const air = String((item && item.airDate) || "").match(/^(\d{4})[-/.年](\d{1,2})/);
  if (air) {
    if (!year) year = parseInt(air[1], 10);
    if (!month) month = parseInt(air[2], 10);
  }
  if (!month) {
    const s = String((item && item.season) || "");
    if (/冬/.test(s)) month = 1;
    else if (/春/.test(s)) month = 4;
    else if (/夏/.test(s)) month = 7;
    else if (/秋/.test(s)) month = 10;
  }
  if (!year) return { year: null, q: null, key: "", label: "" };
  if (!month || month < 1 || month > 12) return { year, q: null, key: "", label: `${year}` };
  const q = Math.floor((month - 1) / 3);
  return { year, q, key: `${year}-${pad2(SEASON_MONTHS[q])}`, label: `${year} ${SEASON_NAMES[q]}` };
}
function seasonKeyLabel(key) {
  const m = String(key || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return "";
  const q = SEASON_MONTHS.indexOf(parseInt(m[2], 10));
  return q >= 0 ? `${m[1]} ${SEASON_NAMES[q]}季档` : m[1];
}
function currentSeasonKey(now) {
  const d = now || new Date();
  const q = Math.floor(d.getMonth() / 3);
  return `${d.getFullYear()}-${pad2(SEASON_MONTHS[q])}`;
}

function normalizeWork(item, idx) {
  const name = String((item && (item.name || item.title)) || "").trim();
  if (!name) return null;
  const score = num(item.personalScore) !== null ? num(item.personalScore) : num(item.preciseScore);
  const rewatches = Array.isArray(item.rewatches) ? item.rewatches.filter(Boolean) : [];
  const maxRound = rewatches.reduce((m, r) => Math.max(m, num(r.round) || 0), 0);
  const topRound = rewatches.length ? Math.max(maxRound, rewatches.length + 1) : 0;
  const reviews = Array.isArray(item.reviews) ? item.reviews.filter(Boolean) : [];
  const sea = seasonOf(item);
  const watched = num(item.watchedEpisodes);
  const total = num(item.totalEpisodes);
  let episodesText = "";
  if (total && item.state === "已看") episodesText = `全 ${fmtScore(total)} 话`;
  else if (total) episodesText = `${fmtScore(watched || 0)} / ${fmtScore(total)} 话`;
  else if (watched) episodesText = `已看 ${fmtScore(watched)} 话`;
  return {
    key: String(item.subjectId || (item.file && item.file.path) || `${name}#${idx}`),
    name,
    japaneseName: String(item.japaneseName || "").trim(),
    subjectId: item.subjectId || "",
    state: String(item.state || ""),
    score,
    rewatchCount: rewatches.length,
    rewatchLabel: roundLabel(topRound),
    year: sea.year,
    seasonQ: sea.q,
    seasonKey: sea.key,
    seasonText: sea.label,
    animeType: String(item.animeType || "").trim(),
    studio: splitPeople(item.studio).join(" / "),
    studios: splitPeople(item.studio),
    director: splitPeople(item.director).join(" / "),
    directors: splitPeople(item.director),
    tags: splitTags(item.tags),
    episodesText,
    watchedEpisodes: watched || 0,
    reviewCount: reviews.length,
    reviews,
    cover: String(item.cover || "").trim(),
    sourcePath: (item.file && item.file.path) || "",
    note: "",
    _item: item
  };
}

function sortWorks(list) {
  return list.slice().sort((a, b) => {
    const sa = a.score === null ? -1 : a.score;
    const sb = b.score === null ? -1 : b.score;
    if (sb !== sa) return sb - sa;
    if (b.rewatchCount !== a.rewatchCount) return b.rewatchCount - a.rewatchCount;
    if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
    const fa = a.state === "已看" ? 1 : 0;
    const fb = b.state === "已看" ? 1 : 0;
    if (fb !== fa) return fb - fa;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
}

function collectQuoteCandidates(works) {
  const out = [];
  works.forEach((w) => {
    w.reviews.forEach((r, i) => {
      const text = cleanQuoteText(r.text || r.title || "");
      const len = Array.from(text).length;
      if (len < 6) return;
      let weight = 0;
      if (r.type === "quip") weight += 3;
      else if (r.type === "short") weight += 2.5;
      else weight += 0.6;
      if (len >= 10 && len <= 60) weight += 2;
      else if (len > 120) weight -= 1.5;
      weight += (w.score === null ? 6 : w.score) / 5;
      out.push({
        id: String(r.id || `${w.key}#${i}`),
        text: truncateChars(text, 90),
        animeName: w.name,
        workKey: w.key,
        scope: String(r.scopeDisplay || r.scope || "").trim(),
        timestamp: String(r.timestamp || "").trim(),
        date: String(r.date || "").trim(),
        weight
      });
    });
  });
  out.sort((a, b) => b.weight - a.weight);
  return out;
}

function topCounts(values, limit) {
  const m = new Map();
  values.forEach((v) => {
    const k = String(v || "").trim();
    if (!k) return;
    m.set(k, (m.get(k) || 0) + 1);
  });
  return Array.from(m.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN"))
    .slice(0, limit);
}

function countHallLinks(plugin, works) {
  const s = (plugin && plugin.settings) || {};
  const names = [];
  works.forEach((w) => {
    names.push(w.name);
    if (w.japaneseName) names.push(w.japaneseName);
  });
  const hit = (t) => names.some((n) => titleMatch(n, t));
  const chars = Array.isArray(s.characterCollection) ? s.characterCollection : [];
  const ills = Array.isArray(s.illustrationCollection) ? s.illustrationCollection : [];
  const voices = Array.isArray(s.voiceCollection) ? s.voiceCollection : [];
  const characters = chars.filter((c) => c && (hit(c.animeTitle) || (Array.isArray(c.appearances) && c.appearances.some(hit)))).length;
  const illustrations = ills.filter((x) => x && hit(x.animeTitle)).length;
  const voiceCount = voices.filter((x) => x && hit(x.animeTitle)).length;
  return { characters, illustrations, voices: voiceCount, total: characters + illustrations + voiceCount };
}

/**
 * 纯数据模型：单测与渲染共用。
 * opts: { scope, seasonKey, year, theme, showScore, showQuotes, showImprints, showHalls,
 *         curatorName, subtitle, leadText, quoteIds, now }
 */
function buildCurationPosterDataModel(plugin, vaultAnimeItems, opts) {
  const o = opts || {};
  const now = o.now instanceof Date ? o.now : new Date();
  const all = (Array.isArray(vaultAnimeItems) ? vaultAnimeItems : [])
    .map((it, i) => normalizeWork(it || {}, i))
    .filter(Boolean);
  const curated = all.filter((w) => w.state !== "想看" && w.state !== "抛弃");

  const seasonMap = new Map();
  const yearMap = new Map();
  curated.forEach((w) => {
    if (w.seasonKey) seasonMap.set(w.seasonKey, (seasonMap.get(w.seasonKey) || 0) + 1);
    if (w.year) yearMap.set(String(w.year), (yearMap.get(String(w.year)) || 0) + 1);
  });
  const availableSeasons = Array.from(seasonMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([key, count]) => ({ key, label: seasonKeyLabel(key), count }));
  const availableYears = Array.from(yearMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([year, count]) => ({ year, count }));

  const scope = SCOPE_META[o.scope] ? o.scope : "season";
  const theme = THEME_IDS.includes(o.theme) ? o.theme : resolvePluginTheme(plugin);
  const display = {
    showScore: o.showScore !== false,
    showQuotes: o.showQuotes !== false,
    showImprints: o.showImprints !== false,
    showHalls: o.showHalls !== false
  };

  let seasonKey = "";
  let year = "";
  let scoped = [];
  if (scope === "season") {
    const cur = currentSeasonKey(now);
    seasonKey = o.seasonKey && /^\d{4}-\d{2}$/.test(o.seasonKey) ? o.seasonKey : (seasonMap.has(cur) ? cur : ((availableSeasons[0] && availableSeasons[0].key) || cur));
    scoped = curated.filter((w) => w.seasonKey === seasonKey);
  } else if (scope === "year") {
    const curY = String(now.getFullYear());
    year = o.year === "all" ? "all" : (o.year && /^\d{4}$/.test(String(o.year)) ? String(o.year) : (yearMap.has(curY) ? curY : ((availableYears[0] && availableYears[0].year) || "all")));
    scoped = year === "all" ? curated.slice() : curated.filter((w) => String(w.year) === year);
  } else {
    scoped = curated.filter((w) => (w.score !== null && w.score >= 8.5) || w.rewatchCount > 0);
    if (scoped.length < 3) {
      const extra = sortWorks(curated.filter((w) => w.score !== null && !scoped.includes(w))).slice(0, Math.max(0, 6 - scoped.length));
      scoped = scoped.concat(extra);
    }
    if (!scoped.length) scoped = curated.filter((w) => w.state === "已看").slice(0, 6);
  }
  scoped = sortWorks(scoped);

  const cap = MAX_WORKS[scope];
  const shownWorks = scoped.slice(0, cap);
  const moreCount = Math.max(0, scoped.length - shownWorks.length);

  // stats
  const scoredList = scoped.filter((w) => w.score !== null);
  const avgScore = scoredList.length ? scoredList.reduce((s, w) => s + w.score, 0) / scoredList.length : null;
  const stats = {
    total: scoped.length,
    finished: scoped.filter((w) => w.state === "已看").length,
    watching: scoped.filter((w) => w.state === "在看").length,
    avgScore,
    scoredCount: scoredList.length,
    rewatchedWorks: scoped.filter((w) => w.rewatchCount > 0).length,
    rewatchTotal: scoped.reduce((s, w) => s + w.rewatchCount, 0),
    reviewTotal: scoped.reduce((s, w) => s + w.reviewCount, 0),
    episodesWatched: scoped.reduce((s, w) => s + (w.watchedEpisodes || 0), 0)
  };

  // quotes
  const quoteCandidates = collectQuoteCandidates(scoped).slice(0, 18);
  let quotes = [];
  if (Array.isArray(o.quoteIds)) {
    quotes = o.quoteIds.map((id) => quoteCandidates.find((q) => q.id === id)).filter(Boolean).slice(0, 3);
  } else {
    const seen = new Set();
    for (const q of quoteCandidates) {
      if (seen.has(q.workKey)) continue;
      seen.add(q.workKey);
      quotes.push(q);
      if (quotes.length >= 3) break;
    }
  }
  // 每部作品最有代表性的一句（供主展作品使用）
  shownWorks.forEach((w) => {
    const c = quoteCandidates.find((q) => q.workKey === w.key && !quotes.some((x) => x.id === q.id));
    w.note = c ? c.text : "";
  });

  const imprints = {
    studios: topCounts(scoped.flatMap((w) => w.studios), 3),
    directors: topCounts(scoped.flatMap((w) => w.directors), 3),
    styles: topCounts(scoped.flatMap((w) => (w.animeType ? [w.animeType] : []).concat(w.tags.slice(0, 4))), 5)
  };
  const halls = countHallLinks(plugin, scoped);

  // 文案
  const curatorName = String(o.curatorName || "").trim() || DEFAULT_CURATOR;
  const years = scoped.map((w) => w.year).filter(Boolean);
  const minY = years.length ? Math.min(...years) : now.getFullYear();
  const maxY = years.length ? Math.max(...years) : now.getFullYear();
  let title = "";
  let scopeLabel = "";
  let defaultSubtitle = "";
  let periodLabel = "";
  let bigMark = "";
  let issue = "";
  if (scope === "season") {
    const [sy, sm] = seasonKey.split("-");
    const q = SEASON_MONTHS.indexOf(parseInt(sm, 10));
    title = `${sy} ${SEASON_NAMES[q] || ""}季档`;
    scopeLabel = title;
    defaultSubtitle = "这一季，留下来的作品";
    periodLabel = `${sy}.${pad2(SEASON_MONTHS[q])} — ${sy}.${pad2(SEASON_MONTHS[q] + 2)}`;
    bigMark = `${sy}·${SEASON_NAMES[q] || ""}`;
    issue = `${sy}-${q + 1}`;
  } else if (scope === "year") {
    if (year === "all") {
      title = "历年片单";
      scopeLabel = "历年";
      defaultSubtitle = "从第一部到现在";
      periodLabel = minY === maxY ? `${minY}` : `${minY} — ${maxY}`;
      bigMark = "全部";
      issue = "ALL";
    } else {
      title = `${year} 年度片单`;
      scopeLabel = `${year} 年度`;
      defaultSubtitle = "一整年看过、记住的作品";
      periodLabel = `${year}.01 — ${year}.12`;
      bigMark = year;
      issue = year;
    }
  } else {
    title = "殿堂精选";
    scopeLabel = "殿堂精选";
    defaultSubtitle = "给过高分、愿意重看的作品";
    periodLabel = minY === maxY ? `${minY}` : `${minY} — ${maxY}`;
    bigMark = "殿堂";
    issue = "HALL";
  }
  const subtitle = String(o.subtitle || "").trim() || defaultSubtitle;
  const kicker = `${curatorName}　${scope === "hall" ? "历年珍藏" : SCOPE_META[scope].kind}`;

  const autoLead = buildAutoLead(scope, year, stats, display);
  const leadText = String(o.leadText || "").trim();

  return {
    version: "1.0.0",
    scope,
    seasonKey,
    year,
    theme,
    display,
    empty: scoped.length === 0,
    title,
    subtitle,
    defaultSubtitle,
    kicker,
    curatorName,
    scopeLabel,
    periodLabel,
    bigMark,
    issue,
    dateLabel: `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日`,
    dateDot: `${now.getFullYear()}.${pad2(now.getMonth() + 1)}.${pad2(now.getDate())}`,
    lead: leadText || autoLead,
    autoLead,
    works: scoped,
    shownWorks,
    moreCount,
    stats,
    quotes,
    quoteCandidates,
    imprints,
    halls,
    availableSeasons,
    availableYears
  };
}

function buildAutoLead(scope, year, s, display) {
  if (!s.total) return "";
  const avg = display.showScore && s.avgScore !== null ? `，平均给分 ${s.avgScore.toFixed(1)}` : "";
  const rw = s.rewatchedWorks ? `，其中 ${s.rewatchedWorks} 部重刷过` : "";
  const rc = s.reviewTotal ? `，写下 ${s.reviewTotal} 条手札` : "";
  if (scope === "hall") return `这里放着 ${s.total} 部给过高分或重看过的作品${avg}${rc}。`;
  const head = scope === "season" ? "这一季" : (year === "all" ? "这些年" : "这一年");
  const fin = s.finished ? `，看完 ${s.finished} 部` : "";
  return `${head}收录 ${s.total} 部${fin}${avg}${rw}${rc}。`;
}

function statsItems(model) {
  const s = model.stats;
  const d = model.display;
  const out = [
    { label: "收录", value: String(s.total), unit: "部" },
    { label: "看完", value: String(s.finished), unit: "部" }
  ];
  if (d.showScore && s.avgScore !== null) out.push({ label: "均分", value: s.avgScore.toFixed(1), unit: "" });
  if (s.rewatchedWorks > 0) out.push({ label: "重刷", value: String(s.rewatchedWorks), unit: "部" });
  if (s.reviewTotal > 0) out.push({ label: "手札", value: String(s.reviewTotal), unit: "条" });
  return out;
}

// ---------------------------------------------------------------- palettes
function paletteFor(theme) {
  const base = { id: theme, dark: false, top: 0 };
  switch (theme) {
    case "roxy":
      return Object.assign(base, { bg: "#fbf7ee", bg2: "#efe5cf", panel: "#fffdf8", ink: "#282c42", ink2: "#4f5571", ink3: "#7f7e90", accent: "#3d55b0", gold: "#a8823a", line: "rgba(40,44,66,0.22)", seal: "#3d55b0", title: SERIF, body: SERIF, hand: KAI, meta: SERIF, M: 84 });
    case "paper":
      return Object.assign(base, { bg: "#fffcf6", bg2: "#f3e9d8", panel: "#fffefa", ink: "#2e2419", ink2: "#614e3a", ink3: "#8f7c66", accent: "#8f683d", gold: "#8f683d", line: "rgba(46,36,25,0.24)", seal: "#b5432f", title: SERIF, body: SERIF, hand: SERIF, meta: SERIF, M: 84 });
    case "cinema":
      return Object.assign(base, { dark: true, bg: "#1c1916", bg2: "#28231e", panel: "#0e0c0b", ink: "#efe7da", ink2: "#cbbda7", ink3: "#978a76", accent: "#e0a458", gold: "#e0a458", line: "rgba(239,231,218,0.18)", seal: "#e0a458", title: SERIF, body: SERIF, hand: SERIF, meta: MONO, M: 96 });
    case "cel":
      return Object.assign(base, { bg: "#eef6fd", bg2: "#ffffff", panel: "#ffffff", ink: "#14304f", ink2: "#3c5c80", ink3: "#6f88a4", accent: "#2876de", gold: "#f3b33d", line: "rgba(20,48,79,0.18)", seal: "#2876de", title: SANS, body: SANS, hand: SANS, meta: SANS, M: 92, top: 56 });
    case "glow":
      return Object.assign(base, { bg: "#f0ecf3", bg2: "#ffffff", panel: "#ffffff", ink: "#2a2836", ink2: "#565369", ink3: "#85829a", accent: "#4c62b6", gold: "#b48a5a", line: "rgba(42,40,54,0.16)", seal: "#4c62b6", title: SERIF, body: SANS, hand: SERIF, meta: SANS, M: 80 });
    default: {
      const dark = hostIsDark();
      return Object.assign(base, dark
        ? { id: "follow", dark: true, bg: "#141414", bg2: "#1f1f1f", panel: "#1b1b1b", ink: "#f2f2f0", ink2: "#b9b9b5", ink3: "#85857f", accent: "#f08a62", gold: "#f08a62", line: "rgba(242,242,240,0.18)", seal: "#f08a62" }
        : { id: "follow", bg: "#ffffff", bg2: "#f3f3f1", panel: "#ffffff", ink: "#111111", ink2: "#4d4d4d", ink3: "#808080", accent: "#d1492e", gold: "#d1492e", line: "rgba(17,17,17,0.16)", seal: "#d1492e" },
        { title: SANS, body: SANS, hand: SANS, meta: SANS, M: 72 });
    }
  }
}

// ---------------------------------------------------------------- canvas primitives
function F(size, family, weight, style) {
  return `${style ? style + " " : ""}${weight || 400} ${Math.round(size)}px ${family}`;
}
function txt(ctx, s, x, y, o) {
  const op = o || {};
  ctx.save();
  if (op.font) ctx.font = op.font;
  ctx.fillStyle = op.color || "#000";
  ctx.textAlign = op.align || "left";
  ctx.textBaseline = op.baseline || "alphabetic";
  if (op.spacing !== undefined && "letterSpacing" in ctx) ctx.letterSpacing = `${op.spacing}px`;
  if (op.alpha !== undefined) ctx.globalAlpha = op.alpha;
  ctx.fillText(String(s), x, y);
  ctx.restore();
}
function measure(ctx, s, font, spacing) {
  ctx.save();
  ctx.font = font;
  if (spacing !== undefined && "letterSpacing" in ctx) ctx.letterSpacing = `${spacing}px`;
  const w = ctx.measureText(String(s)).width;
  ctx.restore();
  return w;
}
const HANG = /^[，。、！？；：」』）》,.!?;:)\]…]$/;
function wrap(ctx, text, font, maxW, maxLines) {
  const limit = maxLines || 99;
  ctx.save();
  ctx.font = font;
  const src = String(text || "").replace(/\s+/g, " ").trim();
  const tokens = src.match(/[A-Za-z0-9'’\-.&]+|\s|[\s\S]/gu) || [];
  const lines = [];
  let cur = "";
  const widthAt = () => (typeof maxW === "function" ? maxW(lines.length) : maxW);
  const push = () => {
    lines.push(cur.trim());
    cur = "";
  };
  for (const tk of tokens) {
    if (tk === " " && !cur) continue;
    const test = cur + tk;
    if (ctx.measureText(test).width <= widthAt()) {
      cur = test;
      continue;
    }
    if (HANG.test(tk) && cur) {
      cur = test;
      continue;
    }
    if (cur.trim()) push();
    cur = tk === " " ? "" : tk;
    if (ctx.measureText(cur).width > widthAt()) {
      const chars = Array.from(cur);
      cur = "";
      for (const ch of chars) {
        if (cur && ctx.measureText(cur + ch).width > widthAt()) push();
        cur += ch;
      }
    }
  }
  if (cur.trim()) push();
  let out = lines;
  if (lines.length > limit) {
    out = lines.slice(0, limit);
    let last = out[limit - 1];
    const w = typeof maxW === "function" ? maxW(limit - 1) : maxW;
    while (last && ctx.measureText(last + "…").width > w) last = Array.from(last).slice(0, -1).join("");
    out[limit - 1] = last + "…";
  }
  ctx.restore();
  return out;
}
function fit(ctx, text, font, maxW) {
  return wrap(ctx, text, font, maxW, 1)[0] || "";
}
/** 逐行绘制，返回最后一行的基线 y */
function drawLines(ctx, lines, x, y, lh, o) {
  lines.forEach((ln, i) => {
    if (o && o.offsetShadow) txt(ctx, ln, x + o.offsetShadow.dx, y + i * lh + o.offsetShadow.dy, Object.assign({}, o, { color: o.offsetShadow.color }));
    txt(ctx, ln, x, y + i * lh, o);
  });
  return y + Math.max(0, lines.length - 1) * lh;
}
function rr(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r || 0, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}
function star4(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}
function star5(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r * 0.45 : r;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
function diamond(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
function hline(ctx, x1, x2, y, color, width, dash) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width || 1;
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}
function halftone(ctx, x, y, w, h, step, maxR, color, fade) {
  ctx.save();
  ctx.fillStyle = color;
  for (let yy = 0; yy <= h; yy += step) {
    for (let xx = (Math.round(yy / step) % 2) * (step / 2); xx <= w; xx += step) {
      let k = 1;
      if (fade === "left") k = 1 - xx / w;
      else if (fade === "right") k = xx / w;
      else if (fade === "diag") k = clamp((xx / w + (1 - yy / h)) / 2, 0, 1);
      else if (fade === "down") k = 1 - yy / h;
      const r = maxR * k;
      if (r < 0.4) continue;
      ctx.beginPath();
      ctx.arc(x + xx, y + yy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
function speckle(ctx, x, y, w, h, color, count, seed) {
  const rand = mulberry32(seed || 7);
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = 0.35 + rand() * 0.5;
    ctx.beginPath();
    ctx.arc(x + rand() * w, y + rand() * h, 0.6 + rand() * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- covers
function stripCoverRef(raw) {
  let s = String(raw || "").trim();
  const wiki = s.match(/^!?\[\[([^\]|#]+)/);
  if (wiki) s = wiki[1];
  const md = s.match(/^!?\[[^\]]*\]\(([^)]+)\)/);
  if (md) s = md[1];
  s = s.replace(/^["']|["']$/g, "").trim();
  if (["未知", "无", "未设置"].includes(s)) return "";
  return s;
}
function mimeFromPath(p) {
  const ext = String(p || "").split("?")[0].split(".").pop().toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "avif") return "image/avif";
  if (ext === "bmp") return "image/bmp";
  return "image/jpeg";
}
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
}
async function readCoverBytes(plugin, rawRef, sourcePath) {
  const ref = stripCoverRef(rawRef);
  if (!ref) return null;
  const app = plugin && plugin.app;
  if (/^https?:\/\//i.test(ref)) {
    const { requestUrl } = obs();
    if (typeof requestUrl !== "function") return null;
    const res = await withTimeout(requestUrl({ url: ref, method: "GET", throw: false }), 8000);
    if (!res || (res.status && res.status >= 400)) return null;
    return res.arrayBuffer || null;
  }
  if (/^data:image\//i.test(ref)) {
    const r = await fetch(ref);
    return r.arrayBuffer();
  }
  if (/^file:\/\//i.test(ref) || /^[A-Za-z]:[\\/]/.test(ref) || /^\\\\/.test(ref)) {
    const fs = nodeMod("fs");
    if (!fs || !fs.promises) return null;
    let p = ref;
    if (/^file:\/\//i.test(p)) {
      p = decodeURIComponent(p.replace(/^file:\/\/\/?/i, ""));
      if (!/^[A-Za-z]:/.test(p)) p = "/" + p;
    }
    const buf = await fs.promises.readFile(p);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  if (/^(app|capacitor|blob):/i.test(ref) || !app || !app.vault) return null;
  let rel = ref.replace(/^\/+/, "");
  try { rel = decodeURI(rel); } catch (_) { /* keep raw */ }
  try { const p = penv(); if (typeof p.normalizeVaultRelPath === "function") rel = p.normalizeVaultRelPath(rel) || rel; } catch (_) { /* keep raw */ }
  let file = null;
  try { file = app.vault.getAbstractFileByPath(rel); } catch (_) { file = null; }
  if ((!file || !file.extension) && app.metadataCache && typeof app.metadataCache.getFirstLinkpathDest === "function") {
    try { file = app.metadataCache.getFirstLinkpathDest(rel, sourcePath || ""); } catch (_) { file = null; }
  }
  if (file && file.extension && typeof app.vault.readBinary === "function") return app.vault.readBinary(file);
  const adapter = app.vault.adapter;
  if (adapter && typeof adapter.readBinary === "function") {
    const ok = typeof adapter.exists === "function" ? await adapter.exists(rel) : true;
    if (ok) return adapter.readBinary(rel);
  }
  return null;
}
async function bytesToImage(buf, mime) {
  if (!buf || !buf.byteLength) return null;
  const blob = new Blob([buf], { type: mime });
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(blob); } catch (_) { /* fall through */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    return img;
  } catch (_) {
    return null;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
function loadCoverImage(plugin, work, cache) {
  const key = work.cover;
  if (!key) return Promise.resolve(null);
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    try {
      const buf = await withTimeout(readCoverBytes(plugin, key, work.sourcePath), 9000);
      return buf ? await bytesToImage(buf, mimeFromPath(stripCoverRef(key))) : null;
    } catch (_) {
      return null;
    }
  })();
  cache.set(key, p);
  return p;
}
async function preloadCovers(plugin, works, cache) {
  const out = new Map();
  const list = works.slice();
  const lanes = 6;
  let idx = 0;
  async function lane() {
    while (idx < list.length) {
      const w = list[idx++];
      out.set(w.key, await loadCoverImage(plugin, w, cache));
    }
  }
  await Promise.all(Array.from({ length: Math.min(lanes, list.length) }, lane));
  return out;
}
function sampleSwatches(img) {
  try {
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      px.push({ r, g, b, l: (max + min) / 510, s: max === 0 ? 0 : (max - min) / max });
    }
    px.sort((a, b) => a.l - b.l);
    const pick = (lo, hi) => {
      const seg = px.slice(Math.floor(px.length * lo), Math.ceil(px.length * hi));
      seg.sort((a, b) => b.s - a.s);
      const p = seg[0] || px[0];
      return `rgb(${p.r},${p.g},${p.b})`;
    };
    return [pick(0.06, 0.3), pick(0.4, 0.65), pick(0.72, 0.97)];
  } catch (_) {
    return null;
  }
}
function fallbackSwatches(work) {
  const h = hashHue(work.name);
  return [`hsl(${h}, 38%, 32%)`, `hsl(${(h + 24) % 360}, 46%, 56%)`, `hsl(${(h + 48) % 360}, 52%, 84%)`];
}

function drawImageCover(ctx, img, x, y, w, h) {
  const iw = img.width;
  const ih = img.height;
  if (!iw || !ih) return;
  const s = Math.max(w / iw, h / ih);
  const sw = w / s;
  const sh = h / s;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) * 0.2, sw, sh, x, y, w, h);
}
/** 无封面时的精装书脊占位：色相取自作品名，带书脊箍线与竖排题签 */
function drawPlaceholder(ctx, work, x, y, w, h, P) {
  const hue = hashHue(work.name);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  const lift = P.id === "cel" ? 10 : 0;
  g.addColorStop(0, `hsl(${hue}, 32%, ${(P.dark ? 30 : 42) + lift}%)`);
  g.addColorStop(1, `hsl(${(hue + 28) % 360}, 30%, ${(P.dark ? 17 : 27) + lift}%)`);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  if (P.id === "cel") halftone(ctx, x, y + h * 0.55, w, h * 0.45, 9, 2.6, "rgba(255,255,255,0.22)", "down");
  const sw = Math.max(8, w * 0.13);
  ctx.fillStyle = "rgba(0,0,0,0.24)";
  ctx.fillRect(x, y, sw, h);
  ctx.fillStyle = "rgba(255,238,204,0.55)";
  [0.1, 0.9].forEach((k) => {
    ctx.fillRect(x, y + h * k - 4, sw, 2);
    ctx.fillRect(x, y + h * k + 2, sw, 1);
  });
  const first = Array.from(work.name)[0] || "番";
  txt(ctx, first, x + sw + (w - sw) * 0.56, y + h * 0.9, { font: F(Math.round(w * 0.66), SERIF, 700), color: "rgba(255,255,255,0.13)", align: "center" });
  const fs = clamp(Math.round(w * 0.13), 12, 30);
  const maxChars = Math.max(2, Math.floor((h * 0.68) / (fs * 1.12)));
  const chars = Array.from(work.name.replace(/\s+/g, "")).slice(0, maxChars);
  const colX = x + sw + (w - sw) / 2;
  let cy = y + h * 0.14 + fs;
  ctx.save();
  ctx.fillStyle = "rgba(255,250,240,0.12)";
  rr(ctx, colX - fs * 0.85, y + h * 0.12, fs * 1.7, chars.length * fs * 1.12 + fs * 0.6, 4);
  ctx.fill();
  ctx.restore();
  chars.forEach((ch) => {
    txt(ctx, ch, colX, cy, { font: F(fs, SERIF, 700), color: "rgba(255,252,244,0.92)", align: "center" });
    cy += fs * 1.12;
  });
  ctx.restore();
}
function drawCover(R, work, x, y, w, h, radius) {
  const { ctx } = R;
  const img = R.covers.get(work.key);
  ctx.save();
  if (radius) {
    rr(ctx, x, y, w, h, radius);
    ctx.clip();
  }
  if (img) drawImageCover(ctx, img, x, y, w, h);
  else drawPlaceholder(ctx, work, x, y, w, h, R.P);
  ctx.restore();
}
function swatchesOf(R, work) {
  if (!R.swatches.has(work.key)) {
    const img = R.covers.get(work.key);
    R.swatches.set(work.key, (img && sampleSwatches(img)) || fallbackSwatches(work));
  }
  return R.swatches.get(work.key);
}

// ---------------------------------------------------------------- shared blocks
function heroMetaRows(w) {
  return [
    ["播出", [w.seasonText, w.animeType].filter(Boolean).join(" · ")],
    ["监督", w.director],
    ["制作", w.studio],
    ["话数", w.episodesText]
  ].filter((r) => r[1]);
}
function listMeta(w) {
  return [w.seasonText, w.studio].filter(Boolean).join(" · ");
}
function rewatchMark(R, x, yMid, label, style) {
  const { ctx, P } = R;
  if (!label) return 0;
  if (style === "ring") {
    const f = F(24, P.hand, 600);
    const tw = measure(ctx, label, f);
    txt(ctx, label, x + 14, yMid + 8, { font: f, color: P.accent });
    ctx.save();
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x + 14 + tw / 2, yMid, tw / 2 + 14, 20, -0.06, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.ellipse(x + 15 + tw / 2, yMid + 1, tw / 2 + 17, 22, 0.05, 0.3, Math.PI * 1.7);
    ctx.stroke();
    ctx.restore();
    return tw + 34;
  }
  const f = F(20, style === "sticker" ? SANS : P.body, style === "sticker" ? 800 : 600);
  const tw = measure(ctx, label, f, 2);
  const bw = tw + 26;
  const bh = 34;
  const by = yMid - bh / 2;
  ctx.save();
  if (style === "sticker") {
    ctx.fillStyle = P.ink;
    rr(ctx, x + 4, by + 4, bw, bh, 6);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    rr(ctx, x, by, bw, bh, 6);
    ctx.fill();
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    txt(ctx, label, x + bw / 2, yMid + 7, { font: f, color: P.ink, align: "center", spacing: 2 });
  } else if (style === "solid") {
    ctx.fillStyle = P.accent;
    rr(ctx, x, by, bw, bh, 3);
    ctx.fill();
    txt(ctx, label, x + bw / 2, yMid + 7, { font: f, color: P.bg, align: "center", spacing: 2 });
  } else {
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 1.5;
    rr(ctx, x, by, bw, bh, style === "pill" ? bh / 2 : 3);
    ctx.stroke();
    txt(ctx, label, x + bw / 2, yMid + 7, { font: f, color: P.accent, align: "center", spacing: 2 });
  }
  ctx.restore();
  return bw;
}

/**
 * 主展作品的文字栏。c 为主题排版参数。返回底部 y。
 */
function heroText(R, x, top, tw, w, c) {
  const { ctx, P } = R;
  const d = R.model.display;
  let y = top;
  if (c.label) {
    y += c.labelSize || 22;
    txt(ctx, c.label, x, y, { font: F(c.labelSize || 22, c.labelFamily || P.body, c.labelWeight || 600), color: c.labelColor || P.accent, spacing: c.labelSpacing !== undefined ? c.labelSpacing : 6 });
    y += 22;
  }
  const tf = F(c.titleSize, c.titleFamily || P.title, c.titleWeight || 700);
  const tl = wrap(ctx, w.name, tf, tw, 3);
  y += c.titleSize;
  y = drawLines(ctx, tl, x, y, Math.round(c.titleSize * 1.24), { font: tf, color: P.ink, offsetShadow: c.offsetShadow });
  if (w.japaneseName && w.japaneseName !== w.name) {
    const js = c.jpSize || 22;
    const jf = F(js, c.jpFamily || P.body, 400);
    y += 16 + js;
    y = drawLines(ctx, wrap(ctx, w.japaneseName, jf, tw, 2), x, y, Math.round(js * 1.4), { font: jf, color: P.ink3 });
  }
  const rows = heroMetaRows(w);
  const ms = c.metaSize || 21;
  const mf = F(ms, c.metaFamily || P.meta, 400);
  const lf = F(ms - 2, c.metaFamily || P.meta, 600);
  if (rows.length) y += 16;
  rows.forEach(([label, value]) => {
    y += ms + 14;
    if (c.metaStyle === "leaders") {
      txt(ctx, label, x, y, { font: lf, color: P.ink3, spacing: 4 });
      const lw = measure(ctx, label, lf, 4);
      const v = fit(ctx, value, mf, tw - lw - 60);
      const vw = measure(ctx, v, mf);
      txt(ctx, v, x + tw, y, { font: mf, color: P.ink, align: "right" });
      if (tw - lw - vw > 40) hline(ctx, x + lw + 14, x + tw - vw - 14, y - 6, P.line, 1.4, [1.5, 6]);
    } else {
      txt(ctx, label, x, y, { font: lf, color: c.metaLabelColor || P.ink3, spacing: 2 });
      const lw = measure(ctx, label, lf, 2) + 18;
      txt(ctx, fit(ctx, value, mf, tw - lw), x + lw, y, { font: mf, color: P.ink2 });
    }
  });
  const showScore = d.showScore && w.score !== null;
  if (showScore || w.rewatchLabel) {
    const ss = c.scoreSize || 80;
    y += 26 + ss * 0.82;
    let sx = x;
    if (showScore) {
      if (c.starPrefix) {
        star5(ctx, sx + ss * 0.22, y - ss * 0.32, ss * 0.22, c.scoreColor || P.accent);
        sx += ss * 0.5;
      }
      const sf = F(ss, c.scoreFamily || P.title, c.scoreWeight || 700);
      txt(ctx, fmtScore(w.score), sx, y, { font: sf, color: c.scoreColor || P.accent });
      sx += measure(ctx, fmtScore(w.score), sf) + 8;
      const uf = F(Math.round(ss * 0.3), c.unitFamily || P.body, 500);
      txt(ctx, c.scoreUnit || "分", sx, y, { font: uf, color: P.ink2 });
      sx += measure(ctx, c.scoreUnit || "分", uf) + 22;
    }
    if (w.rewatchLabel) rewatchMark(R, sx, y - ss * 0.3, w.rewatchLabel, c.rewatchStyle || "tag");
    y += ss * 0.2;
  }
  if (d.showQuotes && w.note) {
    const nf = F(c.noteSize || 23, c.noteFamily || P.hand, 400);
    const nl = wrap(ctx, `「${w.note}」`, nf, tw - 22, 3);
    y += 26;
    const startY = y;
    y += (c.noteSize || 23);
    y = drawLines(ctx, nl, x + 20, y, Math.round((c.noteSize || 23) * 1.55), { font: nf, color: P.ink2 });
    ctx.save();
    ctx.fillStyle = c.noteBar || P.accent;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(x, startY + 2, 3, y - startY + 6);
    ctx.restore();
    y += 8;
  }
  return y + 10;
}

function drawLead(R, y, c) {
  const { ctx, P, M, CW } = R;
  const text = R.model.lead;
  if (!text) return y;
  const size = c.size || 26;
  const lh = Math.round(size * 1.7);
  const f = F(size, c.family || P.body, c.weight || 400, c.style);
  let top = y + (c.gap !== undefined ? c.gap : 30);
  if (c.dropCap) {
    const chars = Array.from(text);
    const cap = chars[0];
    const rest = chars.slice(1).join("");
    const capF = F(lh * 2 - 10, P.title, 700);
    const capW = measure(ctx, cap, capF) + 16;
    txt(ctx, cap, M, top + lh * 2 - 16, { font: capF, color: P.accent });
    const lines = wrap(ctx, rest, f, (i) => (i < 2 ? CW - capW : CW), 8);
    lines.forEach((ln, i) => txt(ctx, ln, i < 2 ? M + capW : M, top + size + i * lh, { font: f, color: c.color || P.ink2 }));
    return top + Math.max(2, lines.length) * lh + 10;
  }
  const maxW = c.maxW || CW;
  const lines = wrap(ctx, text, f, maxW, 8);
  const align = c.align || "left";
  const x = align === "center" ? R.W / 2 : M + (c.indent || 0);
  if (c.bar) {
    ctx.save();
    ctx.fillStyle = c.bar;
    ctx.fillRect(M, top + 4, 3, lines.length * lh - 8);
    ctx.restore();
  }
  lines.forEach((ln, i) => txt(ctx, ln, x, top + size + i * lh, { font: f, color: c.color || P.ink2, align }));
  return top + lines.length * lh + 6;
}

function drawMore(R, y) {
  const { ctx, P, W } = R;
  txt(ctx, `另有 ${R.model.moreCount} 部作品收在馆里，这张海报放不下了`, W / 2, y + 44, { font: F(21, P.body, 400), color: P.ink3, align: "center" });
  return y + 70;
}

function chipStyleFor(P) {
  switch (P.id) {
    case "roxy": return { font: F(21, P.body, 500), color: P.ink, stroke: P.accent, dash: [4, 4], radius: 6 };
    case "paper": return { font: F(22, P.body, 500), color: P.ink, stroke: P.line, radius: 2 };
    case "cinema": return { font: F(21, P.body, 500), color: P.ink, stroke: P.accent, radius: 3 };
    case "cel": return { font: F(20, SANS, 700), color: P.ink, fill: "#ffffff", stroke: P.ink, width: 2.5, hard: P.ink, radius: 8 };
    case "glow": return { font: F(20, SANS, 500), color: P.ink, fill: "rgba(255,255,255,0.92)", soft: true, radius: 999 };
    default: return { font: F(20, SANS, 600), color: P.ink, fill: P.bg2, radius: 4 };
  }
}
function drawChip(R, x, yTop, text, count, s) {
  const { ctx, P } = R;
  const cf = F(18, P.meta === MONO ? MONO : P.body, 500);
  const countText = count > 1 ? `×${count}` : "";
  const tw = measure(ctx, text, s.font);
  const cw = countText ? measure(ctx, countText, cf) + 8 : 0;
  const w = tw + cw + 32;
  const h = 42;
  ctx.save();
  if (s.hard) {
    ctx.fillStyle = s.hard;
    rr(ctx, x + 4, yTop + 4, w, h, s.radius);
    ctx.fill();
  }
  if (s.soft) {
    ctx.shadowColor = "rgba(60,50,90,0.12)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
  }
  if (s.fill) {
    ctx.fillStyle = s.fill;
    rr(ctx, x, yTop, w, h, s.radius);
    ctx.fill();
  }
  ctx.shadowColor = "transparent";
  if (s.stroke) {
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.width || 1.5;
    if (s.dash) ctx.setLineDash(s.dash);
    rr(ctx, x, yTop, w, h, s.radius);
    ctx.stroke();
  }
  ctx.restore();
  txt(ctx, text, x + 16, yTop + 29, { font: s.font, color: s.color });
  if (countText) txt(ctx, countText, x + 16 + tw + 8, yTop + 29, { font: cf, color: P.ink3 });
  return w;
}
function hallIcon(ctx, kind, x, y, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (kind === "characters") {
    ctx.arc(x + 14, y + 10, 7, 0, Math.PI * 2);
    ctx.moveTo(x + 2, y + 30);
    ctx.quadraticCurveTo(x + 14, y + 14, x + 26, y + 30);
  } else if (kind === "illustrations") {
    ctx.rect(x + 1, y + 3, 26, 24);
    ctx.moveTo(x + 4, y + 24);
    ctx.lineTo(x + 11, y + 15);
    ctx.lineTo(x + 16, y + 20);
    ctx.lineTo(x + 20, y + 16);
    ctx.lineTo(x + 25, y + 23);
  } else {
    [4, 10, 16, 22].forEach((dx, i) => {
      const hgt = [8, 18, 12, 6][i];
      ctx.moveTo(x + dx + 1, y + 15 - hgt / 2);
      ctx.lineTo(x + dx + 1, y + 15 + hgt / 2);
    });
  }
  ctx.stroke();
  ctx.restore();
}
function drawImprints(R, y) {
  const { ctx, P, M, CW, model } = R;
  const d = model.display;
  const s = chipStyleFor(P);
  const rows = [];
  if (d.showImprints) {
    if (model.imprints.studios.length) rows.push(["偏爱制作社", model.imprints.studios]);
    if (model.imprints.directors.length) rows.push(["常看的监督", model.imprints.directors]);
    if (model.imprints.styles.length) rows.push(["风格印记", model.imprints.styles]);
  }
  const labelF = F(20, P.body, 600);
  const labelW = 150;
  let cy = y + 20;
  rows.forEach(([label, list]) => {
    txt(ctx, label, M, cy + 29, { font: labelF, color: P.ink3, spacing: 2 });
    let cx = M + labelW;
    list.forEach((it) => {
      const w = measure(ctx, it.name, s.font) + 64;
      if (cx + w > M + CW && cx > M + labelW) {
        cx = M + labelW;
        cy += 56;
      }
      cx += drawChip(R, cx, cy, it.name, it.count, s) + 14;
    });
    cy += 64;
  });
  if (d.showHalls && model.halls.total > 0) {
    txt(ctx, "关联收录", M, cy + 29, { font: labelF, color: P.ink3, spacing: 2 });
    let cx = M + labelW;
    const items = [["characters", "角色", model.halls.characters], ["illustrations", "画册", model.halls.illustrations], ["voices", "音声", model.halls.voices]];
    const vf = F(26, P.meta === MONO ? MONO : P.title, 700);
    const nf = F(20, P.body, 500);
    items.forEach(([kind, name, n]) => {
      if (!n) return;
      const block = 30 + 10 + measure(ctx, name, nf) + 10 + measure(ctx, String(n), vf) + 36;
      if (cx + block > M + CW && cx > M + labelW) {
        cx = M + labelW;
        cy += 52;
      }
      hallIcon(ctx, kind, cx, cy + 6, P.accent);
      cx += 40;
      txt(ctx, name, cx, cy + 29, { font: nf, color: P.ink2 });
      cx += measure(ctx, name, nf) + 10;
      txt(ctx, String(n), cx, cy + 30, { font: vf, color: P.ink });
      cx += measure(ctx, String(n), vf) + 36;
    });
    cy += 64;
  }
  return cy + 4;
}
function hasImprintBlock(model) {
  const d = model.display;
  const imp = model.imprints;
  const any = imp.studios.length || imp.directors.length || imp.styles.length;
  return (d.showImprints && any) || (d.showHalls && model.halls.total > 0);
}

function drawEmpty(R, y) {
  const { ctx, P, W } = R;
  const top = y + 60;
  const fake = [{ name: "待收录" }, { name: "空白页" }, { name: "下一部" }];
  const cw = 120;
  const ch = 170;
  const startX = W / 2 - (cw * 3 + 40) / 2;
  fake.forEach((f, i) => {
    ctx.save();
    ctx.globalAlpha = 0.5 + i * 0.12;
    drawPlaceholder(ctx, { name: f.name }, startX + i * (cw + 20), top + (i === 1 ? 0 : 18), cw, ch, P);
    ctx.restore();
  });
  let yy = top + ch + 90;
  txt(ctx, "这一页还空着", W / 2, yy, { font: F(40, P.title, 700), color: P.ink, align: "center" });
  const f = F(24, P.body, 400);
  const lines = wrap(ctx, "看完一部作品、给它打个分，或者换一个范围，它就会被收进这张海报。", f, 720, 3);
  yy += 30;
  lines.forEach((ln) => {
    yy += 40;
    txt(ctx, ln, W / 2, yy, { font: f, color: P.ink2, align: "center" });
  });
  return yy + 70;
}

// ================================================================ themes
const T = {};

// ---------------------------------------------------------------- roxy
T.roxy = {
  labels: { hero: "卷首之作", list: "收录手记", quotes: "手札摘句", imprints: "偏爱印记" },
  bg(R) {
    const { ctx, P, W, H } = R;
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, H * 0.42, W * 0.3, W / 2, H * 0.42, Math.max(W, H) * 0.75);
    g.addColorStop(0, "rgba(160,120,60,0)");
    g.addColorStop(1, "rgba(150,112,52,0.13)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const rand = mulberry32(42);
    ctx.save();
    for (let i = 0; i < Math.min(2600, H * 0.7); i++) {
      ctx.fillStyle = `rgba(120,92,52,${0.03 + rand() * 0.06})`;
      ctx.fillRect(rand() * W, rand() * H, 1 + rand() * 4, 1);
    }
    ctx.restore();
  },
  header(R, y) {
    const { ctx, P, W, CW, model } = R;
    const cx = W / 2;
    const cy = 360;
    const rand = mulberry32(9);
    ctx.save();
    for (let k = 0; k < 5; k++) {
      const r = 190 + k * 72;
      ctx.strokeStyle = P.line;
      ctx.lineWidth = k === 2 ? 1.6 : 1.1;
      ctx.setLineDash(k % 2 ? [2, 7] : []);
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI * 1.06, Math.PI * 1.94);
      ctx.stroke();
      for (let s = 0; s < 2; s++) {
        const a = Math.PI * (1.12 + rand() * 0.76);
        star4(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 4 + rand() * 4, P.ink3);
      }
    }
    ctx.restore();
    const big = Math.PI * 1.63;
    star4(ctx, cx + Math.cos(big) * 334, cy + Math.sin(big) * 334, 12, P.accent);
    txt(ctx, model.kicker, cx, y + 104, { font: F(20, P.body, 500), color: P.ink2, align: "center", spacing: 6 });
    const tf = F(62, P.title, 700);
    let by = drawLines(ctx, wrap(ctx, model.title, tf, CW - 80, 2), cx, y + 214, 78, { font: tf, color: P.ink, align: "center" });
    const sf = F(29, P.hand, 400);
    by = drawLines(ctx, wrap(ctx, model.subtitle, sf, CW - 120, 2), cx, by + 58, 42, { font: sf, color: P.ink2, align: "center" });
    txt(ctx, model.periodLabel, cx, by + 46, { font: F(19, P.body, 400), color: P.ink3, align: "center", spacing: 4 });
    let yy = T.roxy.divider(R, by + 64, "");
    yy = drawStatsRow(R, yy, { valueFont: F(40, P.title, 700), labelFont: F(20, P.hand, 400), sep: (x, ym) => star4(ctx, x, ym, 4, P.ink3) });
    return yy;
  },
  divider(R, y, title) {
    const { ctx, P, W, M } = R;
    const ym = y + 34;
    if (!title) {
      hline(ctx, M + 40, W / 2 - 26, ym, P.line, 1.2);
      hline(ctx, W / 2 + 26, W - M - 40, ym, P.line, 1.2);
      star4(ctx, W / 2, ym, 10, P.accent);
      diamond(ctx, M + 40, ym, 3, P.ink3);
      diamond(ctx, W - M - 40, ym, 3, P.ink3);
      return y + 68;
    }
    const f = F(30, P.hand, 600);
    const tw = measure(ctx, title, f, 6);
    txt(ctx, title, W / 2, ym + 10, { font: f, color: P.ink, align: "center", spacing: 6 });
    hline(ctx, M, W / 2 - tw / 2 - 36, ym, P.line, 1.2);
    hline(ctx, W / 2 + tw / 2 + 36, W - M, ym, P.line, 1.2);
    star4(ctx, W / 2 - tw / 2 - 20, ym, 6, P.accent);
    star4(ctx, W / 2 + tw / 2 + 20, ym, 6, P.accent);
    return y + 84;
  },
  hero(R, y, w) {
    const { ctx, P, M, CW } = R;
    const top = y + 30;
    const cw = 300;
    const ch = 424;
    ctx.save();
    ctx.shadowColor = "rgba(70,50,20,0.28)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = P.panel;
    ctx.fillRect(M, top, cw, ch);
    ctx.restore();
    drawCover(R, w, M, top, cw, ch);
    // 相角贴
    const cs = 34;
    [[M, top, 1, 1], [M + cw, top, -1, 1], [M, top + ch, 1, -1], [M + cw, top + ch, -1, -1]].forEach(([x0, y0, sx, sy]) => {
      ctx.save();
      ctx.fillStyle = "#e7dcc3";
      ctx.strokeStyle = "rgba(90,70,40,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0 - sx * 6, y0 - sy * 6);
      ctx.lineTo(x0 + sx * cs, y0 - sy * 6);
      ctx.lineTo(x0 - sx * 6, y0 + sy * cs);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });
    const bottom = heroText(R, M + cw + 48, top - 4, CW - cw - 48, w, {
      label: T.roxy.labels.hero, labelFamily: P.hand, labelSize: 24, titleSize: 46, metaSize: 21, scoreSize: 84,
      rewatchStyle: "ring", noteFamily: P.hand, noteSize: 24
    });
    return Math.max(top + ch, bottom) + 40;
  },
  list(R, y, works) {
    const { ctx, P, M, CW, W } = R;
    const d = R.model.display;
    let yy = y + 6;
    works.forEach((w, i) => {
      const n = i + 2;
      const top = yy;
      const tx = M + 180;
      const scoreW = d.showScore && w.score !== null ? 110 : 0;
      const tw = CW - 180 - scoreW - 16;
      const numText = cnNumber(n, true);
      txt(ctx, numText, M, top + 58, { font: F(numText.length > 1 ? 24 : 30, P.hand, 600), color: P.accent });
      ctx.save();
      ctx.shadowColor = "rgba(70,50,20,0.22)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = P.panel;
      ctx.fillRect(M + 56, top + 14, 96, 136);
      ctx.restore();
      drawCover(R, w, M + 56, top + 14, 96, 136);
      const tf = F(30, P.title, 700);
      const tl = wrap(ctx, w.name, tf, tw, 2);
      let by = drawLines(ctx, tl, tx, top + 50, 40, { font: tf, color: P.ink });
      const mf = F(21, P.body, 400);
      const meta = listMeta(w);
      if (meta) {
        by += 36;
        txt(ctx, fit(ctx, meta, mf, tw + scoreW), tx, by, { font: mf, color: P.ink2 });
      }
      if (w.director) {
        by += 32;
        txt(ctx, fit(ctx, `监督　${w.director}`, mf, tw + scoreW), tx, by, { font: mf, color: P.ink3 });
      }
      if (scoreW) {
        const sf = F(40, P.title, 700);
        txt(ctx, fmtScore(w.score), W - M, top + 54, { font: sf, color: P.ink, align: "right" });
        const endX = tx + measure(ctx, tl[0] || "", tf) + 18;
        const startScore = W - M - measure(ctx, fmtScore(w.score), sf) - 18;
        if (tl.length === 1 && startScore - endX > 40) hline(ctx, endX, startScore, top + 46, P.line, 1.4, [1.5, 6]);
      }
      if (w.rewatchLabel) rewatchMark(R, W - M - 96, top + 104, w.rewatchLabel, "ring");
      const rowH = Math.max(170, by - top + 34);
      yy = top + rowH;
      if (i < works.length - 1) hline(ctx, M + 56, W - M, yy - 8, P.line, 1.2, [1, 6]);
    });
    return yy + 10;
  },
  quotes(R, y, quotes) {
    const { ctx, P, M, CW, W } = R;
    let yy = y + 10;
    quotes.forEach((q) => {
      txt(ctx, "「", M - 6, yy + 78, { font: F(92, P.title, 700), color: P.accent, alpha: 0.2 });
      const f = F(30, P.hand, 400);
      const lines = wrap(ctx, q.text, f, CW - 70, 5);
      const last = drawLines(ctx, lines, M + 60, yy + 50, 48, { font: f, color: P.ink });
      txt(ctx, quoteAttribution(q), W - M, last + 46, { font: F(21, P.hand, 400), color: P.ink3, align: "right" });
      yy = last + 84;
    });
    return yy;
  },
  footer(R, y) {
    const { ctx, P, M, W, model } = R;
    const top = y + 40;
    hline(ctx, M, W - M, top, P.line, 1.2);
    txt(ctx, `策展　${model.curatorName}`, M, top + 76, { font: F(30, P.hand, 600), color: P.ink });
    txt(ctx, model.dateLabel, M, top + 120, { font: F(22, P.hand, 400), color: P.ink2 });
    txt(ctx, "由 Bangumi Manager 排版生成", M, top + 160, { font: F(18, P.body, 400), color: P.ink3 });
    drawRoundSeal(R, W - M - 96, top + 104, 80, model);
    return top + 230;
  }
};
function quoteAttribution(q) {
  return ["——", `《${q.animeName}》`, q.scope, q.timestamp].filter(Boolean).join(" ");
}
function drawStatsRow(R, y, c) {
  const { ctx, P, M, CW } = R;
  const items = statsItems(R.model);
  const n = items.length;
  const cell = CW / n;
  items.forEach((it, i) => {
    const cx = M + cell * i + cell / 2;
    txt(ctx, it.value, cx, y + 50, { font: c.valueFont, color: c.valueColor || P.ink, align: "center" });
    txt(ctx, it.unit ? `${it.label} · ${it.unit}` : it.label, cx, y + 86, { font: c.labelFont, color: c.labelColor || P.ink3, align: "center", spacing: 2 });
    if (i > 0 && c.sep) c.sep(M + cell * i, y + 50);
  });
  return y + 118;
}
function drawRoundSeal(R, cx, cy, r, model) {
  const { ctx, P } = R;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.13);
  ctx.globalAlpha = 0.86;
  ctx.strokeStyle = P.seal;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, r - 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r - 38, 0, Math.PI * 2);
  ctx.stroke();
  const name = Array.from(model.curatorName).slice(0, 8).join("");
  const ring = Array.from(`${name}·藏书印·`);
  const step = (Math.PI * 2) / ring.length;
  ring.forEach((ch, i) => {
    ctx.save();
    ctx.rotate(i * step);
    txt(ctx, ch, 0, -(r - 25), { font: F(17, SERIF, 700), color: P.seal, align: "center", baseline: "middle" });
    ctx.restore();
  });
  const yr = String(model.issue).slice(0, 4);
  star4(ctx, 0, -14, 7, P.seal);
  txt(ctx, /^\d{4}$/.test(yr) ? yr : "珍藏", 0, 18, { font: F(24, SERIF, 700), color: P.seal, align: "center" });
  ctx.restore();
  speckle(ctx, cx - r, cy - r, r * 2, r * 2, P.bg, 46, 11);
}

// ---------------------------------------------------------------- paper
T.paper = {
  labels: { hero: "本册首推", list: "书目", quotes: "批注摘录", imprints: "偏爱印记" },
  bg(R) {
    const { ctx, P, W, H } = R;
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.fillStyle = "rgba(90,64,30,0.03)";
    for (let y = 0; y < H; y += 7) ctx.fillRect(0, y, W, 1);
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, "rgba(140,104,61,0.08)");
    g.addColorStop(0.08, "rgba(140,104,61,0)");
    g.addColorStop(0.92, "rgba(140,104,61,0)");
    g.addColorStop(1, "rgba(140,104,61,0.08)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  },
  header(R, y) {
    const { ctx, P, M, CW, W, model } = R;
    ctx.fillStyle = P.ink;
    ctx.fillRect(M, y + 72, CW, 4);
    ctx.fillRect(M, y + 81, CW, 1.2);
    txt(ctx, model.kicker, M, y + 122, { font: F(20, P.body, 500), color: P.ink2, spacing: 4 });
    txt(ctx, model.periodLabel, W - M, y + 122, { font: F(20, P.body, 500), color: P.ink2, align: "right", spacing: 2 });
    const vchars = Array.from("番剧书目");
    vchars.forEach((ch, i) => txt(ctx, ch, W - M - 16, y + 196 + i * 40, { font: F(28, P.title, 700), color: P.accent, align: "center" }));
    const tf = F(72, P.title, 700);
    let by = drawLines(ctx, wrap(ctx, model.title, tf, CW - 96, 2), M, y + 232, 86, { font: tf, color: P.ink });
    const sf = F(28, P.body, 400);
    by = drawLines(ctx, wrap(ctx, model.subtitle, sf, CW - 96, 2), M, by + 54, 40, { font: sf, color: P.ink2 });
    let top = Math.max(by + 40, y + 360);
    hline(ctx, M, W - M, top, P.ink, 1.2);
    // 活字排印式统计
    const items = statsItems(model);
    const lf = F(19, P.body, 500);
    const vf = F(36, P.title, 700);
    let cx = M;
    let row = top + 62;
    items.forEach((it) => {
      const lw = measure(ctx, it.label, lf, 4);
      const vw = measure(ctx, it.value, vf);
      const uw = it.unit ? measure(ctx, it.unit, lf) + 6 : 0;
      const block = lw + 10 + vw + uw + 44;
      if (cx + block > W - M && cx > M) {
        cx = M;
        row += 56;
      }
      txt(ctx, it.label, cx, row, { font: lf, color: P.ink3, spacing: 4 });
      cx += lw + 10;
      txt(ctx, it.value, cx, row, { font: vf, color: P.ink });
      cx += vw + 4;
      if (it.unit) txt(ctx, it.unit, cx, row, { font: lf, color: P.ink2 });
      cx += uw + 40;
    });
    top = row + 30;
    ctx.fillStyle = P.ink;
    ctx.fillRect(M, top, CW, 1.2);
    ctx.fillRect(M, top + 5, CW, 3);
    return top + 10;
  },
  lead(R, y) {
    return drawLead(R, y, { dropCap: true, size: 26, gap: 34, color: R.P.ink2 });
  },
  divider(R, y, title) {
    const { ctx, P, W, M } = R;
    const ym = y + 40;
    const f = F(26, P.title, 700);
    const tw = measure(ctx, title, f, 12);
    txt(ctx, title, W / 2, ym + 9, { font: f, color: P.ink, align: "center", spacing: 12 });
    hline(ctx, M, W / 2 - tw / 2 - 30, ym, P.ink, 1.2);
    hline(ctx, W / 2 + tw / 2 + 30, W - M, ym, P.ink, 1.2);
    diamond(ctx, W / 2 - tw / 2 - 18, ym, 4, P.accent);
    diamond(ctx, W / 2 + tw / 2 + 18, ym, 4, P.accent);
    return y + 82;
  },
  hero(R, y, w) {
    const { ctx, P, M, CW } = R;
    const top = y + 34;
    const cw = 292;
    const ch = 412;
    const mat = 14;
    ctx.save();
    ctx.shadowColor = "rgba(60,40,20,0.16)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = P.panel;
    ctx.fillRect(M, top, cw + mat * 2, ch + mat * 2);
    ctx.restore();
    ctx.strokeStyle = P.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(M + 0.5, top + 0.5, cw + mat * 2 - 1, ch + mat * 2 - 1);
    drawCover(R, w, M + mat, top + mat, cw, ch);
    txt(ctx, "图版 一", M + (cw + mat * 2) / 2, top + ch + mat * 2 + 34, { font: F(19, P.body, 500), color: P.ink3, align: "center", spacing: 6 });
    const tx = M + cw + mat * 2 + 44;
    const bottom = heroText(R, tx, top - 6, CW - (tx - M), w, {
      label: T.paper.labels.hero, labelSize: 20, labelSpacing: 8, titleSize: 46, metaStyle: "leaders", metaSize: 21,
      scoreSize: 80, rewatchStyle: "tag", noteFamily: P.body
    });
    return Math.max(top + ch + mat * 2 + 50, bottom) + 34;
  },
  list(R, y, works) {
    const { ctx, P, M, CW, W } = R;
    const d = R.model.display;
    const hf = F(18, P.body, 600);
    txt(ctx, "序", M, y + 30, { font: hf, color: P.ink3, spacing: 4 });
    txt(ctx, "书名 · 播出 · 制作", M + 144, y + 30, { font: hf, color: P.ink3, spacing: 4 });
    if (d.showScore) txt(ctx, "评分", W - M, y + 30, { font: hf, color: P.ink3, align: "right", spacing: 4 });
    hline(ctx, M, W - M, y + 46, P.ink, 1);
    let yy = y + 46;
    works.forEach((w, i) => {
      const top = yy;
      const scoreW = d.showScore && w.score !== null ? 100 : (w.rewatchLabel ? 80 : 0);
      const tx = M + 144;
      const tw = CW - 144 - scoreW - 12;
      txt(ctx, pad2(i + 2), M, top + 48, { font: F(22, MONO, 500), color: P.ink3 });
      ctx.strokeStyle = P.line;
      ctx.lineWidth = 1;
      ctx.strokeRect(M + 47.5, top + 21.5, 73, 103);
      drawCover(R, w, M + 48, top + 22, 72, 102);
      const tf = F(28, P.title, 700);
      let by = drawLines(ctx, wrap(ctx, w.name, tf, tw, 2), tx, top + 52, 36, { font: tf, color: P.ink });
      if (w.japaneseName && w.japaneseName !== w.name) {
        by += 30;
        txt(ctx, fit(ctx, w.japaneseName, F(19, P.body, 400), tw), tx, by, { font: F(19, P.body, 400), color: P.ink3 });
      }
      const meta = [listMeta(w), w.director ? `监督 ${w.director}` : ""].filter(Boolean).join(" · ");
      if (meta) {
        by += 30;
        txt(ctx, fit(ctx, meta, F(19, P.body, 400), tw), tx, by, { font: F(19, P.body, 400), color: P.ink2 });
      }
      if (d.showScore && w.score !== null) txt(ctx, fmtScore(w.score), W - M, top + 56, { font: F(38, P.title, 700), color: P.ink, align: "right" });
      if (w.rewatchLabel) {
        const bw = measure(ctx, w.rewatchLabel, F(20, P.body, 600), 2) + 26;
        rewatchMark(R, W - M - bw, top + 92, w.rewatchLabel, "tag");
      }
      yy = top + Math.max(146, by - top + 30);
      hline(ctx, M, W - M, yy, P.line, 1);
    });
    return yy + 10;
  },
  quotes(R, y, quotes) {
    const { ctx, P, M, CW } = R;
    let yy = y + 10;
    quotes.forEach((q) => {
      const f = F(28, P.body, 400);
      const lines = wrap(ctx, q.text, f, CW - 40, 5);
      const start = yy;
      const last = drawLines(ctx, lines, M + 30, yy + 36, 46, { font: f, color: P.ink });
      ctx.fillStyle = P.accent;
      ctx.fillRect(M, start + 6, 3, last - start + 8);
      txt(ctx, quoteAttribution(q), M + 30, last + 42, { font: F(20, P.body, 500), color: P.ink3, spacing: 1 });
      yy = last + 78;
    });
    return yy;
  },
  footer(R, y) {
    const { ctx, P, M, W, CW, model } = R;
    const top = y + 40;
    ctx.fillStyle = P.ink;
    ctx.fillRect(M, top, CW, 3);
    ctx.fillRect(M, top + 7, CW, 1.2);
    const f = F(20, P.body, 500);
    const rows = [["书　名", model.title], ["策　展", model.curatorName], ["印　制", model.dateLabel], ["排　版", "Bangumi Manager"]];
    rows.forEach(([k, v], i) => {
      const ry = top + 54 + i * 36;
      txt(ctx, k, M, ry, { font: f, color: P.ink3, spacing: 2 });
      txt(ctx, fit(ctx, v, f, CW - 330), M + 110, ry, { font: f, color: P.ink });
    });
    drawSquareSeal(R, W - M - 128, top + 34, 124);
    return top + 220;
  }
};
function drawSquareSeal(R, x, y, S) {
  const { ctx, P } = R;
  ctx.save();
  ctx.translate(x + S / 2, y + S / 2);
  ctx.rotate(-0.05);
  ctx.translate(-S / 2, -S / 2);
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = P.seal;
  rr(ctx, 0, 0, S, S, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,248,240,0.9)";
  ctx.lineWidth = 2;
  rr(ctx, 8, 8, S - 16, S - 16, 6);
  ctx.stroke();
  const f = F(Math.round(S * 0.34), SERIF, 700);
  const pos = [["番", 0.72, 0.4], ["剧", 0.72, 0.8], ["私", 0.28, 0.4], ["藏", 0.28, 0.8]];
  pos.forEach(([ch, px, py]) => txt(ctx, ch, S * px, S * py, { font: f, color: "#fff8ef", align: "center" }));
  ctx.restore();
  speckle(ctx, x, y, S, S, P.bg, 60, 23);
}

// ---------------------------------------------------------------- cinema
function sprocketColumn(ctx, x, y0, y1, holeW, holeH, step, color) {
  ctx.save();
  ctx.fillStyle = color;
  for (let y = y0; y + holeH <= y1; y += step) {
    rr(ctx, x, y, holeW, holeH, 3);
    ctx.fill();
  }
  ctx.restore();
}
T.cinema = {
  labels: { hero: "开幕放映", list: "放映场次", quotes: "放映手记", imprints: "偏爱印记" },
  bg(R) {
    const { ctx, P, W, H } = R;
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, -160, 40, W / 2, -160, 980);
    g.addColorStop(0, "rgba(224,164,88,0.22)");
    g.addColorStop(1, "rgba(224,164,88,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, Math.min(H, 1100));
    speckle(ctx, 0, 0, W, H, "rgba(239,231,218,0.06)", Math.min(1800, H * 0.4), 5);
    ctx.fillStyle = "#0f0d0b";
    ctx.fillRect(0, 0, 50, H);
    ctx.fillRect(W - 50, 0, 50, H);
    sprocketColumn(ctx, 15, 14, H, 20, 26, 40, "#463c32");
    sprocketColumn(ctx, W - 35, 14, H, 20, 26, 40, "#463c32");
  },
  header(R, y) {
    const { ctx, P, W, CW, model } = R;
    const cx = W / 2;
    const lf = F(22, P.body, 600);
    const lw = measure(ctx, "放映单", lf, 10) + 40;
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - lw / 2, y + 74, lw, 46);
    txt(ctx, "放映单", cx + 5, y + 105, { font: lf, color: P.accent, align: "center", spacing: 10 });
    txt(ctx, model.kicker, cx, y + 166, { font: F(19, P.body, 400), color: P.ink3, align: "center", spacing: 4 });
    const tf = F(64, P.title, 700);
    let by = drawLines(ctx, wrap(ctx, model.title, tf, CW - 40, 2), cx, y + 252, 80, { font: tf, color: P.ink, align: "center" });
    const sf = F(28, P.body, 400);
    by = drawLines(ctx, wrap(ctx, model.subtitle, sf, CW - 80, 2), cx, by + 56, 40, { font: sf, color: P.ink2, align: "center" });
    txt(ctx, model.periodLabel, cx, by + 52, { font: F(22, MONO, 500), color: P.accent, align: "center", spacing: 4 });
    const ly = by + 92;
    hline(ctx, R.M + 40, W - R.M - 40, ly, "rgba(224,164,88,0.45)", 1);
    [R.M + 40, W - R.M - 40].forEach((x) => {
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, ly, 6, 0, Math.PI * 2);
      ctx.stroke();
    });
    return drawStatsRow(R, ly + 6, {
      valueFont: F(40, MONO, 600), labelFont: F(19, P.body, 400), valueColor: P.ink,
      sep: (x, ym) => {
        ctx.save();
        ctx.fillStyle = "rgba(224,164,88,0.5)";
        ctx.fillRect(x - 0.5, ym - 34, 1, 46);
        ctx.restore();
      }
    });
  },
  lead(R, y) {
    return drawLead(R, y, { align: "center", size: 25, maxW: R.CW - 100, color: R.P.ink2 });
  },
  divider(R, y, title) {
    const { ctx, P, W, M } = R;
    const ym = y + 40;
    const f = F(24, P.body, 600);
    const tw = measure(ctx, title, f, 10);
    txt(ctx, title, W / 2 + 5, ym + 8, { font: f, color: P.accent, align: "center", spacing: 10 });
    hline(ctx, M, W / 2 - tw / 2 - 26, ym, "rgba(224,164,88,0.5)", 1.4, [8, 6]);
    hline(ctx, W / 2 + tw / 2 + 26, W - M, ym, "rgba(224,164,88,0.5)", 1.4, [8, 6]);
    return y + 80;
  },
  hero(R, y, w) {
    const { ctx, P, M, CW } = R;
    const top = y + 30;
    const cw = 300;
    const ch = 424;
    const fw = cw + 60;
    const fh = ch + 36;
    ctx.fillStyle = P.panel;
    ctx.fillRect(M, top, fw, fh);
    sprocketColumn(ctx, M + 9, top + 10, top + fh, 12, 16, 28, "#463c32");
    sprocketColumn(ctx, M + fw - 21, top + 10, top + fh, 12, 16, 28, "#463c32");
    drawCover(R, w, M + 30, top + 18, cw, ch);
    txt(ctx, "01", M + fw - 30, top + fh + 28, { font: F(18, MONO, 500), color: P.ink3, align: "right" });
    const tx = M + fw + 40;
    const bottom = heroText(R, tx, top - 4, CW - fw - 40, w, {
      label: T.cinema.labels.hero, labelSize: 22, labelSpacing: 8, titleSize: 46, metaFamily: MONO, metaSize: 20,
      metaLabelColor: P.accent, scoreSize: 80, scoreColor: P.accent, starPrefix: true, rewatchStyle: "tag", noteFamily: P.body
    });
    return Math.max(top + fh + 40, bottom) + 30;
  },
  list(R, y, works) {
    const { ctx, P, M, CW, W } = R;
    const d = R.model.display;
    const sw = 236;
    const rowH = 300;
    const top0 = y + 10;
    const total = rowH * works.length;
    ctx.fillStyle = P.panel;
    ctx.fillRect(M, top0, sw, total);
    sprocketColumn(ctx, M + 8, top0 + 8, top0 + total, 12, 16, 28, "#463c32");
    sprocketColumn(ctx, M + sw - 20, top0 + 8, top0 + total, 12, 16, 28, "#463c32");
    works.forEach((w, i) => {
      const top = top0 + i * rowH;
      if (i > 0) {
        ctx.fillStyle = "#2c2620";
        ctx.fillRect(M + 26, top - 1, sw - 52, 2);
      }
      drawCover(R, w, M + 28, top + 22, 180, 256);
      const tx = M + sw + 36;
      const scoreW = d.showScore && w.score !== null ? 120 : 0;
      const tw = W - M - tx - scoreW;
      txt(ctx, `第 ${pad2(i + 2)} 场`, tx, top + 52, { font: F(20, MONO, 500), color: P.accent, spacing: 3 });
      const tf = F(34, P.title, 700);
      let by = drawLines(ctx, wrap(ctx, w.name, tf, tw, 2), tx, top + 104, 44, { font: tf, color: P.ink });
      const fullW = W - M - tx;
      if (w.japaneseName && w.japaneseName !== w.name) {
        by += 34;
        txt(ctx, fit(ctx, w.japaneseName, F(20, P.body, 400), fullW), tx, by, { font: F(20, P.body, 400), color: P.ink3 });
      }
      const mf = F(19, MONO, 400);
      [w.seasonText && `${w.seasonText}${w.animeType ? " · " + w.animeType : ""}`, w.director && `监督 ${w.director}`, w.studio && `制作 ${w.studio}`].filter(Boolean).forEach((m) => {
        by += 32;
        if (by < top + rowH - 16) txt(ctx, fit(ctx, m, mf, fullW), tx, by, { font: mf, color: P.ink2 });
      });
      if (scoreW) {
        star5(ctx, W - M - measure(ctx, fmtScore(w.score), F(42, P.title, 700)) - 22, top + 92, 11, P.accent);
        txt(ctx, fmtScore(w.score), W - M, top + 104, { font: F(42, P.title, 700), color: P.accent, align: "right" });
      }
      if (w.rewatchLabel) {
        const bw = measure(ctx, w.rewatchLabel, F(20, P.body, 600), 2) + 26;
        rewatchMark(R, W - M - bw, top + 50 - 6, w.rewatchLabel, "tag");
      }
    });
    return top0 + total + 20;
  },
  quotes(R, y, quotes) {
    const { ctx, P, M, CW, W } = R;
    let yy = y + 10;
    quotes.forEach((q) => {
      const f = F(30, P.body, 500);
      const lines = wrap(ctx, q.text, f, CW - 120, 4);
      const h = 86 + lines.length * 48 + 30;
      ctx.fillStyle = P.panel;
      rr(ctx, M, yy, CW, h, 6);
      ctx.fill();
      const tc = [`《${q.animeName}》`, q.scope, q.timestamp].filter(Boolean).join(" · ");
      txt(ctx, fit(ctx, tc, F(18, MONO, 500), CW - 60), M + 30, yy + 42, { font: F(18, MONO, 500), color: P.accent });
      lines.forEach((ln, i) => {
        txt(ctx, ln, W / 2 + 2, yy + 102 + i * 48 + 2, { font: f, color: "rgba(0,0,0,0.8)", align: "center" });
        txt(ctx, ln, W / 2, yy + 102 + i * 48, { font: f, color: P.ink, align: "center" });
      });
      yy += h + 24;
    });
    return yy;
  },
  footer(R, y) {
    const { ctx, P, M, CW, W, model } = R;
    const top = y + 40;
    const h = 176;
    const cut = M + CW * 0.7;
    ctx.fillStyle = P.bg2;
    rr(ctx, M, top, CW, h, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(224,164,88,0.6)";
    ctx.lineWidth = 1.5;
    rr(ctx, M + 8, top + 8, CW - 16, h - 16, 6);
    ctx.stroke();
    ctx.fillStyle = P.bg;
    [top, top + h].forEach((cy) => {
      ctx.beginPath();
      ctx.arc(cut, cy, 16, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.save();
    ctx.strokeStyle = "rgba(224,164,88,0.6)";
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(cut, top + 22);
    ctx.lineTo(cut, top + h - 22);
    ctx.stroke();
    ctx.restore();
    txt(ctx, "入场券", M + 36, top + 52, { font: F(20, P.body, 600), color: P.accent, spacing: 8 });
    txt(ctx, fit(ctx, model.title, F(32, P.title, 700), cut - M - 70), M + 36, top + 102, { font: F(32, P.title, 700), color: P.ink });
    txt(ctx, fit(ctx, `策展人　${model.curatorName}`, F(20, P.body, 400), cut - M - 70), M + 36, top + 142, { font: F(20, P.body, 400), color: P.ink2 });
    const sx = cut + (W - M - cut) / 2;
    txt(ctx, "No.", sx, top + 56, { font: F(18, MONO, 500), color: P.ink3, align: "center" });
    txt(ctx, model.issue, sx, top + 98, { font: F(30, MONO, 600), color: P.accent, align: "center" });
    txt(ctx, model.dateDot, sx, top + 138, { font: F(18, MONO, 400), color: P.ink2, align: "center" });
    txt(ctx, "由 Bangumi Manager 排版生成", W / 2, top + h + 48, { font: F(18, P.body, 400), color: P.ink3, align: "center" });
    return top + h + 90;
  }
};

// ---------------------------------------------------------------- cel
const CEL_CHIPS = ["#2876de", "#f3b33d", "#ef7d6a", "#4fb58f", "#14304f"];
T.cel = {
  labels: { hero: "封面原画", list: "画集目录", quotes: "手札摘句", imprints: "偏爱印记" },
  bg(R) {
    const { ctx, P, W, H } = R;
    const g = ctx.createLinearGradient(0, 0, 0, Math.min(H, 1000));
    g.addColorStop(0, "#bcdaf7");
    g.addColorStop(1, P.bg);
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, Math.min(H, 1000));
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    [[120, 38, 46], [176, 30, 34], [70, 44, 30], [900, H - 40, 50], [960, H - 30, 36]].forEach(([x, y, r]) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
    const px = 40;
    const py = P.top - 16;
    ctx.fillStyle = P.ink;
    ctx.fillRect(px + 12, py + 12, W - px * 2, H - py * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(px, py, W - px * 2, H - py * 2);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 3;
    ctx.strokeRect(px, py, W - px * 2, H - py * 2);
    halftone(ctx, W * 0.52, py + 24, W * 0.48 - px - 24, 300, 18, 4.6, "rgba(40,118,222,0.2)", "diag");
  },
  header(R, y) {
    const { ctx, P, W, M, CW, model } = R;
    const pegY = y + 36;
    ctx.save();
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 3;
    ctx.fillStyle = P.bg;
    ctx.beginPath();
    ctx.arc(W / 2, pegY, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    [-1, 1].forEach((s) => {
      rr(ctx, W / 2 + s * 130 - 28, pegY - 9, 56, 18, 9);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
    txt(ctx, fit(ctx, model.kicker, F(20, SANS, 700), CW * 0.6), M, y + 110, { font: F(20, SANS, 700), color: P.accent, spacing: 3 });
    txt(ctx, model.periodLabel, W - M, y + 110, { font: F(20, SANS, 600), color: P.ink2, align: "right" });
    const tf = F(68, SANS, 900);
    let by = drawLines(ctx, wrap(ctx, model.title, tf, CW, 2), M, y + 200, 82, { font: tf, color: P.ink, offsetShadow: { dx: 5, dy: 5, color: "rgba(40,118,222,0.35)" } });
    const sf = F(27, SANS, 500);
    by = drawLines(ctx, wrap(ctx, model.subtitle, sf, CW, 2), M, by + 54, 40, { font: sf, color: P.ink2 });
    halftone(ctx, M, by + 26, CW, 14, 14, 3.4, "rgba(20,48,79,0.35)", "right");
    // 色票统计卡
    const items = statsItems(model);
    const gap = 18;
    const top = by + 70;
    const cw = (CW - gap * (items.length - 1)) / items.length;
    items.forEach((it, i) => {
      const x = M + i * (cw + gap);
      ctx.fillStyle = P.ink;
      ctx.fillRect(x + 6, top + 6, cw, 116);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, top, cw, 116);
      ctx.fillStyle = CEL_CHIPS[i % CEL_CHIPS.length];
      ctx.fillRect(x, top, cw, 26);
      ctx.strokeStyle = P.ink;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, top, cw, 116);
      txt(ctx, it.value, x + cw / 2, top + 78, { font: F(36, SANS, 900), color: P.ink, align: "center" });
      txt(ctx, it.unit ? `${it.label}·${it.unit}` : it.label, x + cw / 2, top + 104, { font: F(18, SANS, 600), color: P.ink2, align: "center" });
    });
    return top + 140;
  },
  lead(R, y) {
    return drawLead(R, y, { size: 25, family: SANS, weight: 500, color: R.P.ink2 });
  },
  divider(R, y, title) {
    const { ctx, P, M, CW } = R;
    const f = F(22, SANS, 800);
    const tw = measure(ctx, title, f, 4) + 40;
    const top = y + 22;
    ctx.fillStyle = P.ink;
    rr(ctx, M, top, tw, 42, 6);
    ctx.fill();
    txt(ctx, title, M + 20, top + 29, { font: f, color: "#ffffff", spacing: 4 });
    halftone(ctx, M + tw + 18, top + 21, CW - tw - 18, 0, 13, 4, "rgba(40,118,222,0.55)", "left");
    return y + 92;
  },
  hero(R, y, w) {
    const { ctx, P, M, CW } = R;
    const top = y + 26;
    const cw = 318;
    const ch = 450;
    ctx.fillStyle = P.accent;
    ctx.fillRect(M + 12, top + 12, cw, ch);
    drawCover(R, w, M, top, cw, ch);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 3;
    ctx.strokeRect(M, top, cw, ch);
    ctx.fillStyle = P.ink;
    ctx.fillRect(M - 8, top + 22, 84, 34);
    txt(ctx, "P.01", M + 34, top + 46, { font: F(19, SANS, 800), color: "#ffffff", align: "center", spacing: 2 });
    const sw = swatchesOf(R, w);
    const sy = top + ch + 50;
    txt(ctx, "色指定", M, sy + 7, { font: F(18, SANS, 700), color: P.ink2, spacing: 2 });
    sw.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(M + 100 + i * 46, sy, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = P.ink;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    });
    const tx = M + cw + 52;
    const bottom = heroText(R, tx, top - 4, CW - cw - 52, w, {
      label: T.cel.labels.hero, labelFamily: SANS, labelWeight: 800, labelSize: 20, labelSpacing: 4, titleSize: 46, titleWeight: 900,
      metaSize: 21, metaLabelColor: P.accent, scoreSize: 84, scoreWeight: 900, scoreFamily: SANS, rewatchStyle: "sticker", noteFamily: SANS
    });
    return Math.max(sy + 40, bottom) + 34;
  },
  list(R, y, works) {
    const { ctx, P, M, CW } = R;
    const d = R.model.display;
    const gap = 30;
    const cw = (CW - gap * 2) / 3;
    const ch = Math.round(cw * 1.34);
    let yy = y + 14;
    for (let r = 0; r < works.length; r += 3) {
      const row = works.slice(r, r + 3);
      let rowBottom = yy;
      row.forEach((w, j) => {
        const i = r + j;
        const x = M + j * (cw + gap);
        ctx.fillStyle = P.ink;
        ctx.fillRect(x + 8, yy + 8, cw, ch);
        drawCover(R, w, x, yy, cw, ch);
        ctx.strokeStyle = P.ink;
        ctx.lineWidth = 3;
        ctx.strokeRect(x, yy, cw, ch);
        if (w.rewatchLabel) rewatchMark(R, x - 6, yy + 28, w.rewatchLabel, "sticker");
        if (d.showScore && w.score !== null) {
          const bx = x + cw - 24;
          const byy = yy + ch - 24;
          ctx.fillStyle = P.accent;
          ctx.beginPath();
          ctx.arc(bx, byy, 34, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = P.ink;
          ctx.lineWidth = 3;
          ctx.stroke();
          txt(ctx, fmtScore(w.score), bx, byy + 9, { font: F(26, SANS, 900), color: "#ffffff", align: "center" });
        }
        let by = yy + ch + 44;
        txt(ctx, `P.${pad2(i + 2)}`, x, by, { font: F(18, SANS, 800), color: P.accent, spacing: 1 });
        swatchesOf(R, w).forEach((c, k) => {
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(x + cw - 12 - k * 24, by - 6, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = P.ink;
          ctx.lineWidth = 2;
          ctx.stroke();
        });
        const tf = F(24, SANS, 800);
        by = drawLines(ctx, wrap(ctx, w.name, tf, cw, 2), x, by + 36, 31, { font: tf, color: P.ink });
        if (w.studio) {
          by += 30;
          txt(ctx, fit(ctx, w.studio, F(18, SANS, 500), cw), x, by, { font: F(18, SANS, 500), color: P.ink2 });
        }
        rowBottom = Math.max(rowBottom, by + 46);
      });
      yy = rowBottom;
    }
    return yy;
  },
  quotes(R, y, quotes) {
    const { ctx, P, M, CW } = R;
    let yy = y + 10;
    quotes.forEach((q, i) => {
      const bw = Math.min(CW * 0.84, CW);
      const f = F(26, SANS, 600);
      const lines = wrap(ctx, q.text, f, bw - 64, 5);
      const bh = 52 + lines.length * 40;
      const left = i % 2 === 0;
      const x = left ? M : M + CW - bw;
      ctx.save();
      ctx.fillStyle = P.ink;
      rr(ctx, x + 6, yy + 6, bw, bh, 34);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      rr(ctx, x, yy, bw, bh, 34);
      ctx.fill();
      ctx.strokeStyle = P.ink;
      ctx.lineWidth = 3;
      ctx.stroke();
      const tx = left ? x + 70 : x + bw - 70;
      ctx.beginPath();
      ctx.moveTo(tx - 16, yy + bh - 2);
      ctx.lineTo(tx + (left ? -26 : 26), yy + bh + 34);
      ctx.lineTo(tx + 16, yy + bh - 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(tx - 14, yy + bh - 5, 28, 6);
      ctx.restore();
      lines.forEach((ln, k) => txt(ctx, ln, x + 32, yy + 52 + k * 40 - 8, { font: f, color: P.ink }));
      const at = [`《${q.animeName}》`, q.scope, q.timestamp].filter(Boolean).join(" ");
      txt(ctx, fit(ctx, at, F(18, SANS, 600), CW - 140), left ? tx + 30 : tx - 30, yy + bh + 34, { font: F(18, SANS, 600), color: P.ink2, align: left ? "left" : "right" });
      yy += bh + 66;
    });
    return yy;
  },
  footer(R, y) {
    const { ctx, P, M, W, CW, model } = R;
    const top = y + 30;
    halftone(ctx, M, top, CW, 10, 14, 3.2, "rgba(40,118,222,0.4)", "left");
    txt(ctx, "— 本册完 —", W / 2, top + 66, { font: F(26, SANS, 900), color: P.ink, align: "center", spacing: 6 });
    txt(ctx, fit(ctx, `策展 ${model.curatorName} · ${model.dateDot} · 全 ${model.stats.total} 部`, F(20, SANS, 600), CW), W / 2, top + 106, { font: F(20, SANS, 600), color: P.ink2, align: "center" });
    txt(ctx, "由 Bangumi Manager 排版生成", W / 2, top + 140, { font: F(18, SANS, 500), color: P.ink3, align: "center" });
    return top + 180 + P.top;
  }
};

// ---------------------------------------------------------------- glow
T.glow = {
  labels: { hero: "主展品", list: "展品清单", quotes: "观展札记", imprints: "偏爱印记" },
  bg(R) {
    const { ctx, P, W, H } = R;
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
    [[W * 0.14, 260, 560, "rgba(246,214,200,0.8)"], [W * 0.94, H * 0.4, 640, "rgba(212,224,244,0.85)"], [W * 0.26, H * 0.82, 580, "rgba(232,222,240,0.85)"], [W * 0.8, H * 0.95, 420, "rgba(246,226,206,0.7)"]].forEach(([x, y, r, c]) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c);
      g.addColorStop(1, "rgba(240,236,243,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    });
  },
  header(R, y) {
    const { ctx, P, W, M, CW, model } = R;
    const cx = W / 2;
    const lf = F(20, SANS, 600);
    const lw = measure(ctx, "特展", lf, 12);
    txt(ctx, "特展", cx + 6, y + 112, { font: lf, color: P.accent, align: "center", spacing: 12 });
    hline(ctx, cx - lw / 2 - 64, cx - lw / 2 - 18, y + 105, P.accent, 1.2);
    hline(ctx, cx + lw / 2 + 18, cx + lw / 2 + 64, y + 105, P.accent, 1.2);
    const tf = F(62, P.title, 600);
    let by = drawLines(ctx, wrap(ctx, model.title, tf, CW - 40, 2), cx, y + 212, 80, { font: tf, color: P.ink, align: "center" });
    const sf = F(27, P.title, 400);
    by = drawLines(ctx, wrap(ctx, model.subtitle, sf, CW - 80, 2), cx, by + 54, 40, { font: sf, color: P.ink2, align: "center" });
    txt(ctx, `展期　${model.periodLabel}　·　${model.curatorName}`, cx, by + 50, { font: F(20, SANS, 500), color: P.ink3, align: "center", spacing: 2 });
    const items = statsItems(model);
    const gap = 16;
    const top = by + 88;
    const cw = (CW - gap * (items.length - 1)) / items.length;
    items.forEach((it, i) => {
      const x = M + i * (cw + gap);
      ctx.save();
      ctx.shadowColor = "rgba(70,60,100,0.12)";
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = "rgba(255,255,255,0.94)";
      rr(ctx, x, top, cw, 112, 16);
      ctx.fill();
      ctx.restore();
      txt(ctx, it.value, x + cw / 2, top + 60, { font: F(38, P.title, 600), color: P.ink, align: "center" });
      txt(ctx, it.unit ? `${it.label} · ${it.unit}` : it.label, x + cw / 2, top + 92, { font: F(18, SANS, 500), color: P.ink3, align: "center", spacing: 2 });
    });
    return top + 130;
  },
  lead(R, y) {
    return drawLead(R, y, { size: 26, family: R.P.title, color: R.P.ink2, bar: "rgba(76,98,182,0.5)", indent: 28, maxW: R.CW - 28 });
  },
  divider(R, y, title) {
    const { ctx, P, W } = R;
    const ym = y + 42;
    const f = F(20, SANS, 600);
    const tw = measure(ctx, title, f, 10);
    txt(ctx, title, W / 2 + 5, ym + 7, { font: f, color: P.accent, align: "center", spacing: 10 });
    hline(ctx, W / 2 - tw / 2 - 80, W / 2 - tw / 2 - 20, ym, P.accent, 1);
    hline(ctx, W / 2 + tw / 2 + 20, W / 2 + tw / 2 + 80, ym, P.accent, 1);
    return y + 84;
  },
  hero(R, y, w) {
    const { ctx, P, W, M, CW } = R;
    const d = R.model.display;
    const cw = 380;
    const ch = 537;
    const mat = 38;
    const fw = cw + mat * 2;
    const fh = ch + mat * 2;
    const fx = W / 2 - fw / 2;
    const top = y + 40;
    const g = ctx.createRadialGradient(W / 2, top - 40, 10, W / 2, top + fh * 0.4, fw);
    g.addColorStop(0, "rgba(255,252,246,0.9)");
    g.addColorStop(1, "rgba(255,252,246,0)");
    ctx.fillStyle = g;
    ctx.fillRect(M, top - 60, CW, fh + 120);
    ctx.save();
    ctx.shadowColor = "rgba(60,50,90,0.22)";
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = "#3a3646";
    ctx.fillRect(fx - 8, top - 8, fw + 16, fh + 16);
    ctx.restore();
    ctx.fillStyle = "#fbfaf7";
    ctx.fillRect(fx, top, fw, fh);
    ctx.strokeStyle = "rgba(42,40,54,0.18)";
    ctx.lineWidth = 1;
    ctx.strokeRect(fx + mat - 3.5, top + mat - 3.5, cw + 7, ch + 7);
    drawCover(R, w, fx + mat, top + mat, cw, ch);
    // 展签
    const lw = Math.min(560, CW);
    const lx = W / 2 - lw / 2;
    let ly = top + fh + 46;
    const pad = 34;
    const iw = lw - pad * 2;
    const tf = F(38, P.title, 600);
    const tl = wrap(ctx, w.name, tf, iw, 2);
    const jl = w.japaneseName && w.japaneseName !== w.name ? wrap(ctx, w.japaneseName, F(20, SANS, 400), iw, 2) : [];
    const metas = [[w.seasonText, w.animeType].filter(Boolean).join(" · "), w.studio && `制作　${w.studio}`, w.director && `监督　${w.director}`].filter(Boolean);
    const nl = d.showQuotes && w.note ? wrap(ctx, `「${w.note}」`, F(22, P.title, 400), iw, 3) : [];
    const hasScore = (d.showScore && w.score !== null) || w.rewatchLabel;
    const lh = pad + 30 + tl.length * 48 + jl.length * 30 + metas.length * 32 + (hasScore ? 64 : 0) + (nl.length ? nl.length * 36 + 22 : 0) + pad - 6;
    ctx.save();
    ctx.shadowColor = "rgba(60,50,90,0.14)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = "#ffffff";
    rr(ctx, lx, ly, lw, lh, 4);
    ctx.fill();
    ctx.restore();
    let by = ly + pad + 18;
    txt(ctx, T.glow.labels.hero, lx + pad, by, { font: F(18, SANS, 600), color: P.accent, spacing: 6 });
    by = drawLines(ctx, tl, lx + pad, by + 50, 48, { font: tf, color: P.ink });
    if (jl.length) by = drawLines(ctx, jl, lx + pad, by + 34, 30, { font: F(20, SANS, 400), color: P.ink3 });
    metas.forEach((m) => {
      by += 32;
      txt(ctx, fit(ctx, m, F(19, SANS, 400), iw), lx + pad, by, { font: F(19, SANS, 400), color: P.ink2 });
    });
    if (hasScore) {
      by += 56;
      let sx = lx + pad;
      if (d.showScore && w.score !== null) {
        txt(ctx, "评分", sx, by, { font: F(18, SANS, 500), color: P.ink3, spacing: 2 });
        sx += 56;
        txt(ctx, fmtScore(w.score), sx, by + 4, { font: F(40, P.title, 600), color: P.accent });
        sx += measure(ctx, fmtScore(w.score), F(40, P.title, 600)) + 22;
      }
      if (w.rewatchLabel) rewatchMark(R, sx, by - 10, w.rewatchLabel, "pill");
    }
    if (nl.length) by = drawLines(ctx, nl, lx + pad, by + 50, 36, { font: F(22, P.title, 400), color: P.ink2 });
    return ly + lh + 40;
  },
  list(R, y, works) {
    const { ctx, P, M, CW } = R;
    const d = R.model.display;
    const gap = 30;
    const cw = (CW - gap * 2) / 3;
    const mat = 18;
    const iw = cw - mat * 2;
    const ih = Math.round(iw * 1.41);
    const stagger = [0, 48, 18];
    const colY = [y + 20 + stagger[0], y + 20 + stagger[1], y + 20 + stagger[2]];
    works.forEach((w, i) => {
      const c = i % 3;
      const x = M + c * (cw + gap);
      const top = colY[c];
      ctx.save();
      ctx.shadowColor = "rgba(60,50,90,0.18)";
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = "#fbfaf7";
      ctx.fillRect(x, top, cw, ih + mat * 2);
      ctx.restore();
      ctx.strokeStyle = "rgba(42,40,54,0.35)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.75, top + 0.75, cw - 1.5, ih + mat * 2 - 1.5);
      drawCover(R, w, x + mat, top + mat, iw, ih);
      let by = top + ih + mat * 2 + 38;
      txt(ctx, pad2(i + 2), x, by, { font: F(18, SANS, 700), color: P.accent, spacing: 2 });
      if (d.showScore && w.score !== null) txt(ctx, fmtScore(w.score), x + cw, by + 2, { font: F(26, P.title, 600), color: P.accent, align: "right" });
      const tf = F(24, P.title, 600);
      by = drawLines(ctx, wrap(ctx, w.name, tf, cw, 2), x, by + 36, 32, { font: tf, color: P.ink });
      const meta = [w.seasonText, w.studio].filter(Boolean).join(" · ");
      if (meta) {
        by += 30;
        txt(ctx, fit(ctx, meta, F(18, SANS, 400), cw), x, by, { font: F(18, SANS, 400), color: P.ink2 });
      }
      if (w.rewatchLabel) {
        by += 34;
        rewatchMark(R, x, by - 6, w.rewatchLabel, "pill");
        by += 14;
      }
      colY[c] = by + 56;
    });
    return Math.max(...colY);
  },
  quotes(R, y, quotes) {
    const { ctx, P, M, CW } = R;
    let yy = y + 10;
    quotes.forEach((q) => {
      const f = F(27, P.title, 400);
      const lines = wrap(ctx, q.text, f, CW - 88, 5);
      const h = 52 + lines.length * 44 + 54;
      ctx.save();
      ctx.shadowColor = "rgba(60,50,90,0.12)";
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      rr(ctx, M, yy, CW, h, 16);
      ctx.fill();
      ctx.restore();
      const last = drawLines(ctx, lines, M + 44, yy + 64, 44, { font: f, color: P.ink });
      txt(ctx, fit(ctx, quoteAttribution(q), F(18, SANS, 500), CW - 88), M + 44, last + 42, { font: F(18, SANS, 500), color: P.ink3 });
      yy += h + 24;
    });
    return yy;
  },
  footer(R, y) {
    const { ctx, P, W, model } = R;
    const top = y + 50;
    hline(ctx, W / 2 - 40, W / 2 + 40, top, P.accent, 1.2);
    txt(ctx, `策展人　${model.curatorName}`, W / 2, top + 58, { font: F(26, P.title, 600), color: P.ink, align: "center" });
    txt(ctx, `展期 ${model.periodLabel}　·　${model.dateDot} 布展`, W / 2, top + 98, { font: F(20, SANS, 400), color: P.ink2, align: "center" });
    txt(ctx, "由 Bangumi Manager 排版生成", W / 2, top + 134, { font: F(18, SANS, 400), color: P.ink3, align: "center" });
    return top + 190;
  }
};

// ---------------------------------------------------------------- follow
T.follow = {
  labels: { hero: "01 · 首选", list: "全部作品", quotes: "摘录", imprints: "偏爱" },
  bg(R) {
    const { ctx, P, W, H } = R;
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
  },
  header(R, y) {
    const { ctx, P, W, M, CW, model } = R;
    txt(ctx, fit(ctx, model.kicker, F(20, SANS, 600), CW * 0.62), M, y + 92, { font: F(20, SANS, 600), color: P.ink2, spacing: 2 });
    txt(ctx, model.periodLabel, W - M, y + 92, { font: F(20, SANS, 500), color: P.ink3, align: "right" });
    let size = 168;
    while (size > 90 && measure(ctx, model.bigMark, F(size, SANS, 800), -4) > CW) size -= 8;
    txt(ctx, model.bigMark, M - 6, y + 92 + size * 0.98, { font: F(size, SANS, 800), color: P.ink, spacing: -4 });
    const tf = F(46, SANS, 700);
    let by = drawLines(ctx, wrap(ctx, model.title, tf, CW, 2), M, y + 92 + size + 54, 58, { font: tf, color: P.ink });
    const sf = F(26, SANS, 400);
    by = drawLines(ctx, wrap(ctx, model.subtitle, sf, CW, 2), M, by + 46, 38, { font: sf, color: P.ink2 });
    const top = by + 40;
    ctx.fillStyle = P.ink;
    ctx.fillRect(M, top, CW, 2);
    const items = statsItems(model);
    const cell = CW / items.length;
    items.forEach((it, i) => {
      const x = M + i * cell;
      if (i > 0) {
        ctx.save();
        ctx.fillStyle = P.line;
        ctx.fillRect(x, top + 24, 1, 96);
        ctx.restore();
      }
      txt(ctx, it.value, x + (i ? 22 : 0), top + 86, { font: F(54, SANS, 800), color: P.ink });
      txt(ctx, it.unit ? `${it.label}（${it.unit}）` : it.label, x + (i ? 22 : 0), top + 118, { font: F(18, SANS, 500), color: P.ink2 });
    });
    return top + 140;
  },
  lead(R, y) {
    return drawLead(R, y, { size: 25, family: SANS, color: R.P.ink2, maxW: Math.min(R.CW, 800) });
  },
  divider(R, y, title) {
    const { ctx, P, M, W } = R;
    txt(ctx, title, M, y + 50, { font: F(22, SANS, 700), color: P.ink });
    hline(ctx, M, W - M, y + 66, P.ink, 1);
    return y + 84;
  },
  hero(R, y, w) {
    const { ctx, P, M, CW } = R;
    const top = y + 28;
    const cw = 300;
    const ch = 424;
    drawCover(R, w, M, top, cw, ch);
    const bottom = heroText(R, M + cw + 44, top - 4, CW - cw - 44, w, {
      label: T.follow.labels.hero, labelFamily: SANS, labelWeight: 700, labelSize: 20, labelSpacing: 2, titleSize: 44, titleWeight: 800,
      metaSize: 20, scoreSize: 92, scoreFamily: SANS, scoreWeight: 800, scoreColor: P.ink, scoreUnit: "/ 10", rewatchStyle: "solid", noteFamily: SANS, noteBar: P.accent
    });
    return Math.max(top + ch, bottom) + 40;
  },
  list(R, y, works) {
    const { ctx, P, M, CW } = R;
    const d = R.model.display;
    const gap = 24;
    const cw = (CW - gap * 3) / 4;
    const ch = Math.round(cw * 1.41);
    let yy = y + 16;
    for (let r = 0; r < works.length; r += 4) {
      let rowBottom = yy;
      works.slice(r, r + 4).forEach((w, j) => {
        const i = r + j;
        const x = M + j * (cw + gap);
        drawCover(R, w, x, yy, cw, ch);
        let by = yy + ch + 34;
        txt(ctx, pad2(i + 2), x, by, { font: F(18, SANS, 700), color: P.accent });
        if (d.showScore && w.score !== null) txt(ctx, fmtScore(w.score), x + cw, by, { font: F(22, SANS, 800), color: P.ink, align: "right" });
        const tf = F(21, SANS, 700);
        by = drawLines(ctx, wrap(ctx, w.name, tf, cw, 2), x, by + 32, 28, { font: tf, color: P.ink });
        if (w.rewatchLabel) {
          by += 28;
          txt(ctx, w.rewatchLabel, x, by, { font: F(18, SANS, 600), color: P.ink3 });
        }
        rowBottom = Math.max(rowBottom, by + 44);
      });
      yy = rowBottom;
    }
    return yy;
  },
  quotes(R, y, quotes) {
    const { ctx, P, M, CW, W } = R;
    let yy = y + 6;
    quotes.forEach((q, i) => {
      if (i > 0) hline(ctx, M, W - M, yy, P.line, 1);
      txt(ctx, "“", M, yy + 80, { font: F(72, SANS, 800), color: P.accent });
      const f = F(28, SANS, 500);
      const last = drawLines(ctx, wrap(ctx, q.text, f, CW - 70, 5), M + 64, yy + 56, 44, { font: f, color: P.ink });
      txt(ctx, fit(ctx, quoteAttribution(q), F(18, SANS, 500), CW - 70), M + 64, last + 40, { font: F(18, SANS, 500), color: P.ink2 });
      yy = last + 72;
    });
    return yy;
  },
  footer(R, y) {
    const { ctx, P, M, W, CW, model } = R;
    const top = y + 40;
    ctx.fillStyle = P.ink;
    ctx.fillRect(M, top, CW, 2);
    txt(ctx, fit(ctx, model.curatorName, F(20, SANS, 700), CW * 0.5), M, top + 46, { font: F(20, SANS, 700), color: P.ink });
    txt(ctx, `${model.dateDot}　Bangumi Manager`, W - M, top + 46, { font: F(18, SANS, 500), color: P.ink2, align: "right" });
    return top + 96;
  }
};

function layoutPoster(R) {
  const t = T[R.P.id] || T.follow;
  const model = R.model;
  if (!R.measuring) t.bg(R);
  let y = R.P.top || 0;
  y = t.header(R, y);
  if (model.empty) {
    y = drawEmpty(R, y);
  } else {
    if (model.lead) y = t.lead ? t.lead(R, y) : drawLead(R, y, { size: 26, family: R.P.hand, color: R.P.ink2 });
    const [hero, ...rest] = model.shownWorks;
    if (hero) y = t.hero(R, y + 10, hero);
    if (rest.length) {
      y = t.divider(R, y, t.labels.list);
      y = t.list(R, y, rest);
    }
    if (model.moreCount > 0) y = drawMore(R, y);
    if (model.display.showQuotes && model.quotes.length) {
      y = t.divider(R, y, t.labels.quotes);
      y = t.quotes(R, y, model.quotes);
    }
    if (hasImprintBlock(model)) {
      y = t.divider(R, y, t.labels.imprints);
      y = drawImprints(R, y);
    }
  }
  y = t.footer(R, y);
  return Math.ceil(y);
}

/**
 * 渲染海报。renderOpts: { scale = 2, theme, coverCache: Map, maxPixels }
 * 返回 HTMLCanvasElement（附带 canvas._bmPoster = { theme, scale, width, height }）。
 */
async function renderPosterToCanvas(plugin, posterModel, renderOpts) {
  const ro = renderOpts || {};
  const model = posterModel || buildCurationPosterDataModel(plugin, [], {});
  const theme = THEME_IDS.includes(ro.theme) ? ro.theme : (THEME_IDS.includes(model.theme) ? model.theme : "roxy");
  const P = paletteFor(theme);
  const covers = await preloadCovers(plugin, model.shownWorks || [], ro.coverCache instanceof Map ? ro.coverCache : new Map());
  const W = POSTER_W;
  const base = { W, P, M: P.M, CW: W - P.M * 2, model, covers, swatches: new Map() };
  const mc = document.createElement("canvas");
  mc.width = 8;
  mc.height = 8;
  const H = layoutPoster(Object.assign({}, base, { ctx: mc.getContext("2d"), measuring: true, H: 4000 }));
  let scale = Number(ro.scale) > 0 ? Number(ro.scale) : 2;
  const maxPixels = ro.maxPixels || (isMobile() ? 16000000 : 64000000);
  scale = Math.min(scale, Math.sqrt(maxPixels / (W * H)), 32000 / H);
  scale = Math.max(0.25, scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  layoutPoster(Object.assign({}, base, { ctx, measuring: false, H, swatches: base.swatches }));
  canvas._bmPoster = { theme, scale, width: W, height: H };
  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("画布导出失败"))), "image/png");
    } catch (e) {
      reject(e);
    }
  });
}

// ---------------------------------------------------------------- export helpers
function safeFileName(s) {
  return String(s || "")
    .normalize("NFC")
    .replace(/[\\/:*?"<>|#^[\]]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .trim()
    .slice(0, 80);
}
function stampNow() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}
function posterFileBase(model) {
  return safeFileName(`策展海报-${model.scopeLabel}-${(THEME_META[model.theme] || THEME_META.follow).name}-${stampNow()}`);
}
async function ensureFolder(app, folder) {
  const parts = folder.split("/").filter(Boolean);
  let cur = "";
  for (const p of parts) {
    cur = cur ? `${cur}/${p}` : p;
    if (!app.vault.getAbstractFileByPath(cur)) {
      try { await app.vault.createFolder(cur); } catch (e) { if (!/exist/i.test(String(e && e.message))) throw e; }
    }
  }
}
async function savePosterToVault(plugin, blob, model) {
  const app = plugin.app;
  await ensureFolder(app, POSTER_FOLDER);
  const base = posterFileBase(model);
  let path = `${POSTER_FOLDER}/${base}.png`;
  let n = 2;
  while (app.vault.getAbstractFileByPath(path)) path = `${POSTER_FOLDER}/${base}-${n++}.png`;
  const buf = await blob.arrayBuffer();
  await app.vault.createBinary(path, buf);
  return path;
}
function revealInFolder(plugin, path) {
  const app = plugin.app;
  try {
    if (typeof app.showInFolder === "function") {
      app.showInFolder(path);
      return true;
    }
  } catch (_) { /* fall through */ }
  try {
    const electron = nodeMod("electron");
    const full = app.vault.adapter && typeof app.vault.adapter.getFullPath === "function" ? app.vault.adapter.getFullPath(path) : "";
    if (electron && electron.shell && full) {
      electron.shell.showItemInFolder(full);
      return true;
    }
  } catch (_) { /* ignore */ }
  return false;
}
async function copyBlobToClipboard(blob) {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return true;
    }
  } catch (_) { /* fall through */ }
  try {
    const electron = nodeMod("electron");
    if (electron && electron.clipboard && electron.nativeImage && typeof Buffer !== "undefined") {
      const buf = Buffer.from(new Uint8Array(await blob.arrayBuffer()));
      electron.clipboard.writeImage(electron.nativeImage.createFromBuffer(buf));
      return true;
    }
  } catch (_) { /* ignore */ }
  return false;
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---------------------------------------------------------------- UI
const ICONS = {
  save: '<path d="M12 4v10"/><path d="m7.5 9.5 4.5 4.5 4.5-4.5"/><path d="M5 16v2.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V16"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  download: '<path d="M12 3.5v12"/><path d="m7 11 5 5 5-5"/><path d="M4.5 20.5h15"/>',
  folder: '<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 18 5-5 3.5 3.5 2.5-2.5 4 4"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  quote: '<path d="M6 17c-1-1-1.5-2.2-1.5-3.8C4.5 10 6.5 8 9 7"/><path d="M14 17c-1-1-1.5-2.2-1.5-3.8C12.5 10 14.5 8 17 7"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>'
};
function svgIcon(name, size) {
  const s = size || 16;
  const wrapEl = document.createElement("span");
  wrapEl.className = "bm100-cps-ico";
  wrapEl.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  return wrapEl;
}
function el(tag, cls, attrs, children) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (attrs) {
    Object.keys(attrs).forEach((k) => {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === "text") n.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : String(v));
    });
  }
  (children || []).forEach((c) => c && n.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return n;
}

const POSTER_CSS = `
.modal.bm100-cps-modal{width:min(1180px,96vw);max-width:96vw;height:min(92vh,920px);padding:0;overflow:hidden;display:flex;flex-direction:column;}
.modal.bm100-cps-modal .modal-content{flex:1 1 auto;min-height:0;padding:0;margin:0;display:flex;flex-direction:column;}
.modal.bm100-cps-modal .modal-close-button{z-index:5;}
.bm100-cps{--c-bg:var(--bm7-bg,var(--background-primary));--c-surface:var(--bm7-surface,var(--background-secondary));--c-surface-2:var(--bm7-surface-2,var(--background-primary-alt));--c-ink:var(--bm7-ink,var(--text-normal));--c-ink-2:var(--bm7-ink-2,var(--text-muted));--c-ink-3:var(--bm7-ink-3,var(--text-faint));--c-line:var(--bm7-line,var(--background-modifier-border));--c-accent:var(--bm7-accent,var(--interactive-accent));--c-accent-ink:var(--bm7-accent-ink,var(--text-on-accent));--c-accent-soft:var(--bm7-accent-soft,var(--background-modifier-hover));
  flex:1 1 auto;min-height:0;display:flex;flex-direction:column;background:var(--c-bg);color:var(--c-ink);font-size:14px;position:relative;}
.bm100-cps *{box-sizing:border-box;}
.bm100-cps-head{flex:0 0 auto;display:flex;align-items:flex-end;gap:16px;padding:20px 56px 14px 24px;border-bottom:1px solid var(--c-line);min-width:0;}
.bm100-cps-head h2{margin:0;font-size:20px;line-height:1.3;font-weight:700;color:var(--c-ink);letter-spacing:.04em;}
.bm100-cps-head p{margin:2px 0 0;font-size:13px;color:var(--c-ink-2);line-height:1.5;}
.bm100-cps-body{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 360px;}
.bm100-cps-proof{min-width:0;min-height:0;overflow:auto;padding:28px 32px 40px;background:
  linear-gradient(var(--c-surface-2),var(--c-surface-2));position:relative;}
.bm100-cps-proof::before{content:"";position:absolute;inset:0;pointer-events:none;background-image:radial-gradient(color-mix(in srgb,var(--c-ink) 9%,transparent) 1px,transparent 1.2px);background-size:18px 18px;opacity:.6;}
.bm100-cps-sheet{position:relative;max-width:560px;margin:0 auto;}
.bm100-cps-sheet canvas{display:block;width:100%;height:auto;box-shadow:0 1px 0 rgba(0,0,0,.05),0 14px 40px -12px rgba(0,0,0,.35);border-radius:2px;background:#fff;}
.bm100-cps-sheet-cap{display:flex;justify-content:space-between;gap:12px;margin-top:12px;font-size:12px;color:var(--c-ink-3);font-variant-numeric:tabular-nums;}
.bm100-cps-veil{position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;padding-top:120px;pointer-events:none;opacity:0;transition:opacity .18s ease;}
.bm100-cps-veil.is-on{opacity:1;}
.bm100-cps-veil span{font-size:13px;color:var(--c-ink-2);background:var(--c-bg);border:1px solid var(--c-line);border-radius:999px;padding:6px 14px;}
.bm100-cps-error{max-width:420px;margin:60px auto;text-align:center;color:var(--c-ink-2);font-size:14px;line-height:1.7;}
.bm100-cps-slip{min-width:0;min-height:0;overflow:auto;border-left:1px solid var(--c-line);background:var(--c-surface);display:flex;flex-direction:column;}
.bm100-cps-slip-inner{padding:18px 20px 12px;display:flex;flex-direction:column;gap:22px;}
.bm100-cps-sec h3{margin:0 0 10px;font-size:12px;font-weight:700;letter-spacing:.16em;color:var(--c-ink-3);}
.bm100-cps-tabs{display:flex;gap:4px;border-bottom:1.5px solid var(--c-ink);padding-left:4px;}
.bm100-cps .bm100-cps-tab{appearance:none;-webkit-appearance:none;background:transparent !important;box-shadow:none !important;border:1.5px solid transparent !important;border-bottom:none !important;border-radius:8px 8px 0 0 !important;height:auto !important;padding:8px 16px 7px !important;margin-bottom:-1.5px;font-size:14px;color:var(--c-ink-2) !important;cursor:pointer;font-weight:500;}
.bm100-cps .bm100-cps-tab:hover{color:var(--c-ink) !important;}
.bm100-cps .bm100-cps-tab.is-active{background:var(--c-bg) !important;border-color:var(--c-ink) !important;color:var(--c-ink) !important;font-weight:700;}
.bm100-cps-tabpanel{background:var(--c-bg);border:1.5px solid var(--c-ink);border-top:none;border-radius:0 0 10px 10px;padding:12px;}
.bm100-cps-tabpanel label{display:block;font-size:12px;color:var(--c-ink-3);margin-bottom:6px;}
.bm100-cps select.bm100-cps-select{width:100%;min-width:0;height:34px;font-size:14px;border-radius:8px;border:1px solid var(--c-line);background:var(--c-surface);color:var(--c-ink);padding:0 10px;box-shadow:none;}
.bm100-cps-tabnote{margin:8px 0 0;font-size:12px;color:var(--c-ink-3);line-height:1.6;}
.bm100-cps-themes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;}
.bm100-cps .bm100-cps-theme{appearance:none;-webkit-appearance:none;display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:0 !important;height:auto !important;background:transparent !important;border:none !important;box-shadow:none !important;cursor:pointer;text-align:left;min-width:0;color:var(--c-ink-2) !important;}
.bm100-cps-swatch{position:relative;display:block;height:58px;border-radius:6px;overflow:hidden;border:1px solid rgba(0,0,0,.12);transition:transform .16s ease,box-shadow .16s ease;}
.bm100-cps-swatch i{position:absolute;left:10px;right:10px;height:3px;border-radius:2px;}
.bm100-cps-swatch i:nth-child(1){top:14px;width:46%;}
.bm100-cps-swatch i:nth-child(2){top:24px;opacity:.45;height:2px;}
.bm100-cps-swatch i:nth-child(3){top:31px;opacity:.45;height:2px;width:60%;}
.bm100-cps-swatch b{position:absolute;right:9px;bottom:8px;width:14px;height:14px;border-radius:50%;}
.bm100-cps-swatch[data-t="cinema"]{background-image:repeating-linear-gradient(to bottom,#463c32 0 5px,transparent 5px 10px),repeating-linear-gradient(to bottom,#463c32 0 5px,transparent 5px 10px);background-size:4px 100%,4px 100%;background-position:3px 0,calc(100% - 3px) 0;background-repeat:no-repeat;}
.bm100-cps-swatch[data-t="cel"]{background-image:radial-gradient(rgba(40,118,222,.35) 1.2px,transparent 1.5px);background-size:7px 7px;background-position:right top;}
.bm100-cps-swatch[data-t="paper"] i:nth-child(1){height:2px;box-shadow:0 4px 0 -1px currentColor;}
.bm100-cps-swatch[data-t="glow"]{background-image:radial-gradient(circle at 18% 30%,rgba(246,214,200,.95),transparent 55%),radial-gradient(circle at 90% 80%,rgba(212,224,244,.95),transparent 55%);}
.bm100-cps-swatch[data-t="roxy"]{background-image:radial-gradient(circle at 50% 160%,transparent 52%,rgba(40,44,66,.18) 53%,transparent 54%,transparent 64%,rgba(40,44,66,.14) 65%,transparent 66%);}
.bm100-cps-theme-name{font-size:12px;line-height:1.35;color:var(--c-ink);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bm100-cps-theme-hint{font-size:12px;line-height:1.3;color:var(--c-ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bm100-cps .bm100-cps-theme:hover .bm100-cps-swatch{transform:translateY(-2px);}
.bm100-cps .bm100-cps-theme.is-active .bm100-cps-swatch{box-shadow:0 0 0 2px var(--c-bg),0 0 0 4px var(--c-accent);transform:translateY(-2px);}
.bm100-cps-toggles{display:flex;flex-direction:column;border:1px solid var(--c-line);border-radius:10px;background:var(--c-bg);overflow:hidden;}
.bm100-cps .bm100-cps-toggle{appearance:none;-webkit-appearance:none;display:flex;align-items:center;gap:12px;width:100%;padding:11px 12px !important;height:auto !important;background:transparent !important;border:none !important;border-radius:0 !important;box-shadow:none !important;cursor:pointer;text-align:left;color:var(--c-ink) !important;min-width:0;}
.bm100-cps .bm100-cps-toggle + .bm100-cps-toggle{border-top:1px solid var(--c-line) !important;}
.bm100-cps-toggle-txt{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;}
.bm100-cps-toggle-txt strong{font-size:14px;font-weight:600;}
.bm100-cps-toggle-txt small{font-size:12px;color:var(--c-ink-3);line-height:1.45;white-space:normal;}
.bm100-cps-track{flex:0 0 auto;width:34px;height:20px;border-radius:999px;background:var(--c-line);position:relative;transition:background .18s ease;}
.bm100-cps-track::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--c-bg);box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .18s ease;}
.bm100-cps-toggle[aria-checked="true"] .bm100-cps-track{background:var(--c-accent);}
.bm100-cps-toggle[aria-checked="true"] .bm100-cps-track::after{transform:translateX(14px);}
.bm100-cps-quotes{display:flex;flex-direction:column;gap:8px;}
.bm100-cps .bm100-cps-quote{appearance:none;-webkit-appearance:none;display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;padding:10px 12px !important;height:auto !important;border-radius:10px !important;background:var(--c-bg) !important;border:1px solid var(--c-line) !important;box-shadow:none !important;cursor:pointer;color:var(--c-ink) !important;min-width:0;white-space:normal;}
.bm100-cps .bm100-cps-quote.is-on{border-color:var(--c-accent) !important;background:var(--c-accent-soft) !important;}
.bm100-cps-quote-no{flex:0 0 22px;height:22px;border-radius:50%;border:1.5px solid var(--c-line);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:var(--c-ink-3);font-variant-numeric:tabular-nums;}
.bm100-cps-quote.is-on .bm100-cps-quote-no{background:var(--c-accent);border-color:var(--c-accent);color:var(--c-accent-ink);}
.bm100-cps-quote-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:4px;}
.bm100-cps-quote-body span{font-size:13px;line-height:1.6;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}
.bm100-cps-quote-body small{font-size:12px;color:var(--c-ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bm100-cps-empty-note{font-size:12px;color:var(--c-ink-3);line-height:1.6;padding:10px 12px;border:1px dashed var(--c-line);border-radius:10px;}
.bm100-cps .bm100-cps-link{appearance:none;-webkit-appearance:none;background:transparent !important;border:none !important;box-shadow:none !important;padding:0 !important;height:auto !important;color:var(--c-accent) !important;font-size:12px;cursor:pointer;text-decoration:underline;text-underline-offset:3px;}
.bm100-cps-field{display:flex;flex-direction:column;gap:6px;}
.bm100-cps-field + .bm100-cps-field{margin-top:12px;}
.bm100-cps-field label{font-size:12px;color:var(--c-ink-3);}
.bm100-cps-field input,.bm100-cps-field textarea{width:100%;min-width:0;font-size:14px;line-height:1.6;padding:8px 10px;border-radius:8px;border:1px solid var(--c-line);background:var(--c-bg);color:var(--c-ink);box-shadow:none;font-family:inherit;}
.bm100-cps-field textarea{min-height:76px;resize:vertical;}
.bm100-cps-field input:focus,.bm100-cps-field textarea:focus{outline:none;border-color:var(--c-accent);}
.bm100-cps-actions{position:sticky;bottom:0;margin-top:auto;padding:12px 16px 16px;background:var(--c-surface);border-top:1px solid var(--c-line);display:flex;flex-direction:column;gap:8px;}
.bm100-cps-actions-row{display:flex;gap:6px;min-width:0;flex-wrap:wrap;}
.bm100-cps .bm100-cps-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:1 1 auto;min-width:0;height:38px !important;padding:0 10px !important;border-radius:9px !important;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;background:var(--c-bg) !important;color:var(--c-ink) !important;border:1px solid var(--c-line) !important;box-shadow:none !important;}
.bm100-cps .bm100-cps-btn:hover{border-color:var(--c-ink-3) !important;}
.bm100-cps .bm100-cps-btn.is-primary{background:var(--c-accent) !important;color:var(--c-accent-ink) !important;border-color:var(--c-accent) !important;flex:1.25 1 auto;}
.bm100-cps .bm100-cps-btn[disabled]{opacity:.5;cursor:not-allowed;}
.bm100-cps .bm100-cps-btn span:last-child{overflow:hidden;text-overflow:ellipsis;}
.bm100-cps-ico{display:inline-flex;flex:0 0 auto;}
.bm100-cps-status{min-height:18px;font-size:12px;color:var(--c-ink-2);line-height:1.5;display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
@media (max-width:820px){
  .modal.bm100-cps-modal{width:100vw;max-width:100vw;height:100%;max-height:100%;border-radius:0;}
  .bm100-cps-head{padding:16px 52px 12px 16px;}
  .bm100-cps-body{display:block;overflow:auto;}
  .bm100-cps-proof{overflow:visible;padding:18px 14px 22px;}
  .bm100-cps-sheet{max-width:100%;}
  .bm100-cps-slip{overflow:visible;border-left:none;border-top:1px solid var(--c-line);}
  .bm100-cps-slip-inner{padding:16px 14px 10px;}
  .bm100-cps-actions{padding:10px 14px 14px;}
}
@media (max-width:380px){.bm100-cps-themes{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media (prefers-reduced-motion:reduce){.bm100-cps *{transition:none !important;}}
`;

function ensurePosterStyle(targetDoc) {
  const docs = [];
  if (typeof document !== "undefined" && document && document.head) docs.push(document);
  if (targetDoc && targetDoc !== document && targetDoc.head) docs.push(targetDoc);
  for (const doc of docs) {
    let st = doc.getElementById(CURATION_POSTER_STYLE_ID);
    if (!st) {
      st = doc.createElement("style");
      st.id = CURATION_POSTER_STYLE_ID;
      doc.head.appendChild(st);
    }
    if (st.textContent !== POSTER_CSS) st.textContent = POSTER_CSS;
  }
}

function loadPrefs() {
  try { return JSON.parse(window.localStorage.getItem(PREFS_KEY) || "{}") || {}; } catch (_) { return {}; }
}
function savePrefs(state) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({
      theme: state.theme, showScore: state.showScore, showQuotes: state.showQuotes,
      showImprints: state.showImprints, showHalls: state.showHalls, curatorName: state.curatorName
    }));
  } catch (_) { /* ignore */ }
}

function openCurationPosterStudioModal(plugin, vaultAnimeItems, options) {
  const opt = options || {};
  const { Modal, Notice } = obs();
  const notify = (msg) => { try { if (Notice) new Notice(msg); } catch (_) { /* ignore */ } };
  const items = Array.isArray(vaultAnimeItems) ? vaultAnimeItems : [];
  ensurePosterStyle();

  class CurationPosterStudioModal extends Modal {
    constructor(app) {
      super(app);
      const prefs = loadPrefs();
      const pluginTheme = resolvePluginTheme(plugin);
      this.state = {
        scope: SCOPE_META[opt.scope] ? opt.scope : "season",
        seasonKey: opt.seasonKey || "",
        year: opt.year || "",
        theme: THEME_IDS.includes(opt.theme) ? opt.theme : (THEME_IDS.includes(prefs.theme) ? prefs.theme : pluginTheme),
        showScore: prefs.showScore !== false,
        showQuotes: prefs.showQuotes !== false,
        showImprints: prefs.showImprints !== false,
        showHalls: prefs.showHalls !== false,
        curatorName: typeof prefs.curatorName === "string" ? prefs.curatorName : "",
        subtitle: "",
        leadText: "",
        quoteIds: null
      };
      this.pluginTheme = pluginTheme;
      this.coverCache = new Map();
      this.renderToken = 0;
      this.timer = 0;
      this.busy = false;
      this.model = null;
      this.lastSavedPath = "";
    }

    onOpen() {
      ensurePosterStyle(this.modalEl && this.modalEl.ownerDocument);
      this.modalEl.addClass ? this.modalEl.addClass("bm100-cps-modal") : this.modalEl.classList.add("bm100-cps-modal");
      const content = this.contentEl;
      content.innerHTML = "";
      const root = el("div", "bm100-cps bm7-root");
      root.setAttribute("data-bm7-theme", this.pluginTheme);
      this.root = root;
      content.appendChild(root);
      root.appendChild(el("div", "bm100-cps-head", null, [
        el("div", "", null, [
          el("h2", "", { text: "番剧分享长图" }),
          el("p", "", { text: "选好范围与风格，左侧预览即为最终导出的高清图片。" })
        ])
      ]));
      const body = el("div", "bm100-cps-body");
      root.appendChild(body);
      this.proof = el("div", "bm100-cps-proof");
      this.sheet = el("div", "bm100-cps-sheet");
      this.caption = el("div", "bm100-cps-sheet-cap");
      this.veil = el("div", "bm100-cps-veil", null, [el("span", "", { text: "正在排版…" })]);
      this.proof.appendChild(this.sheet);
      this.proof.appendChild(this.veil);
      this.slip = el("div", "bm100-cps-slip");
      body.appendChild(this.proof);
      body.appendChild(this.slip);
      this.buildSlip();
      this.rebuildModel();
      this.refreshSlip();
      this.renderPreview();
    }

    onClose() {
      clearTimeout(this.timer);
      this.renderToken++;
      this.closed = true;
      this.contentEl.innerHTML = "";
    }

    modelOpts() {
      const s = this.state;
      return {
        scope: s.scope, seasonKey: s.seasonKey, year: s.year, theme: s.theme,
        showScore: s.showScore, showQuotes: s.showQuotes, showImprints: s.showImprints, showHalls: s.showHalls,
        curatorName: s.curatorName, subtitle: s.subtitle, leadText: s.leadText, quoteIds: s.quoteIds
      };
    }

    rebuildModel() {
      this.model = buildCurationPosterDataModel(plugin, items, this.modelOpts());
      if (!this.state.seasonKey && this.model.seasonKey) this.state.seasonKey = this.model.seasonKey;
      if (!this.state.year && this.model.year) this.state.year = this.model.year;
      return this.model;
    }

    schedule(rebuildSlip) {
      clearTimeout(this.timer);
      this.rebuildModel();
      if (rebuildSlip) this.refreshSlip();
      this.timer = setTimeout(() => this.renderPreview(), 160);
    }

    async renderPreview() {
      const token = ++this.renderToken;
      this.veil.classList.add("is-on");
      try {
        const canvas = await renderPosterToCanvas(plugin, this.model, { scale: 1, coverCache: this.coverCache });
        if (token !== this.renderToken || this.closed) return;
        this.sheet.innerHTML = "";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${this.model.title} 海报校样`);
        this.sheet.appendChild(canvas);
        const meta = canvas._bmPoster;
        const ex = Math.min(2, Math.sqrt((isMobile() ? 16000000 : 64000000) / (meta.width * meta.height)), 32000 / meta.height);
        this.caption.textContent = "";
        this.caption.appendChild(el("span", "", { text: `${(THEME_META[meta.theme] || THEME_META.follow).name} · ${this.model.scopeLabel}` }));
        this.caption.appendChild(el("span", "", { text: `导出 ${Math.round(meta.width * ex)} × ${Math.round(meta.height * ex)} px` }));
        this.sheet.appendChild(this.caption);
        this.setStatus(this.model.empty ? "这个范围里还没有可收录的作品，换个范围试试。" : "");
        this.syncActions();
      } catch (e) {
        if (token !== this.renderToken || this.closed) return;
        console.error("[Bangumi Manager] 策展海报排版失败", e);
        this.sheet.innerHTML = "";
        const retry = el("button", "bm100-cps-btn", { type: "button", onclick: () => this.renderPreview() }, [svgIcon("refresh"), el("span", "", { text: "重新排版" })]);
        this.sheet.appendChild(el("div", "bm100-cps-error", null, [
          el("p", "", { text: `排版时出了点问题：${(e && e.message) || "未知错误"}` }),
          retry
        ]));
      } finally {
        if (token === this.renderToken) this.veil.classList.remove("is-on");
      }
    }

    setStatus(text, extra) {
      if (!this.statusEl) return;
      this.statusEl.textContent = "";
      if (text) this.statusEl.appendChild(el("span", "", { text }));
      (extra || []).forEach((n) => this.statusEl.appendChild(n));
    }

    syncActions() {
      const disabled = this.busy || !this.model || this.model.empty;
      (this.actionBtns || []).forEach((b) => { b.disabled = disabled; });
    }

    buildSlip() {
      const inner = el("div", "bm100-cps-slip-inner");
      this.slip.appendChild(inner);

      // 范围
      const scopeSec = el("section", "bm100-cps-sec", null, [el("h3", "", { text: "范围" })]);
      this.tabsEl = el("div", "bm100-cps-tabs", { role: "tablist" });
      this.tabBtns = {};
      Object.keys(SCOPE_META).forEach((k) => {
        const b = el("button", "bm100-cps-tab", { type: "button", role: "tab", text: SCOPE_META[k].tab, onclick: () => {
          if (this.state.scope === k) return;
          this.state.scope = k;
          this.state.quoteIds = null;
          this.state.subtitle = "";
          if (this.subtitleInput) this.subtitleInput.value = "";
          this.schedule(true);
        } });
        this.tabBtns[k] = b;
        this.tabsEl.appendChild(b);
      });
      this.tabPanel = el("div", "bm100-cps-tabpanel");
      scopeSec.appendChild(this.tabsEl);
      scopeSec.appendChild(this.tabPanel);
      inner.appendChild(scopeSec);

      // 装帧
      const themeSec = el("section", "bm100-cps-sec", null, [el("h3", "", { text: "装帧" })]);
      const grid = el("div", "bm100-cps-themes", { role: "radiogroup", "aria-label": "海报装帧" });
      this.themeBtns = {};
      THEME_IDS.forEach((id) => {
        const P = paletteFor(id);
        const sw = el("span", "bm100-cps-swatch", { "data-t": id });
        sw.style.background = P.bg;
        sw.style.color = P.ink;
        if (id === "cinema" || id === "cel" || id === "glow" || id === "roxy") sw.style.backgroundColor = P.bg;
        ["i", "i", "i"].forEach(() => {
          const line = document.createElement("i");
          line.style.background = P.ink;
          sw.appendChild(line);
        });
        const dot = document.createElement("b");
        dot.style.background = id === "paper" ? P.seal : P.accent;
        sw.appendChild(dot);
        const b = el("button", "bm100-cps-theme", { type: "button", role: "radio", title: `${THEME_META[id].name} · ${THEME_META[id].hint}`, onclick: () => {
          if (this.state.theme === id) return;
          this.state.theme = id;
          savePrefs(this.state);
          this.schedule(true);
        } }, [sw, el("span", "bm100-cps-theme-name", { text: THEME_META[id].name }), el("span", "bm100-cps-theme-hint", { text: THEME_META[id].hint })]);
        this.themeBtns[id] = b;
        grid.appendChild(b);
      });
      themeSec.appendChild(grid);
      inner.appendChild(themeSec);

      // 内容
      const contentSec = el("section", "bm100-cps-sec", null, [el("h3", "", { text: "内容" })]);
      const toggles = el("div", "bm100-cps-toggles");
      this.toggleBtns = {};
      [
        ["showScore", "个人评分", "小数分与几刷标记一起显示"],
        ["showQuotes", "手札金句", "从范围内的手札里挑最多三句"],
        ["showImprints", "偏爱印记", "常看的制作社、监督与风格"],
        ["showHalls", "关联收录", "相关角色、画册、音声的收录数"]
      ].forEach(([key, name, hint]) => {
        const b = el("button", "bm100-cps-toggle", { type: "button", role: "switch", onclick: () => {
          this.state[key] = !this.state[key];
          savePrefs(this.state);
          this.schedule(true);
        } }, [el("span", "bm100-cps-toggle-txt", null, [el("strong", "", { text: name }), el("small", "", { text: hint })]), el("span", "bm100-cps-track", { "aria-hidden": "true" })]);
        this.toggleBtns[key] = b;
        toggles.appendChild(b);
      });
      contentSec.appendChild(toggles);
      inner.appendChild(contentSec);

      // 金句
      this.quoteSec = el("section", "bm100-cps-sec");
      inner.appendChild(this.quoteSec);

      // 署名
      const signSec = el("section", "bm100-cps-sec", null, [el("h3", "", { text: "署名与导语" })]);
      const mkField = (label, node) => el("div", "bm100-cps-field", null, [el("label", "", { text: label }), node]);
      this.curatorInput = el("input", "", { type: "text", maxlength: "24", placeholder: DEFAULT_CURATOR });
      this.curatorInput.value = this.state.curatorName;
      this.curatorInput.addEventListener("input", () => {
        this.state.curatorName = this.curatorInput.value;
        savePrefs(this.state);
        this.schedule(false);
      });
      this.subtitleInput = el("input", "", { type: "text", maxlength: "40" });
      this.subtitleInput.addEventListener("input", () => {
        this.state.subtitle = this.subtitleInput.value;
        this.schedule(false);
      });
      this.leadInput = el("textarea", "", { maxlength: "200", rows: "3" });
      let composing = false;
      this.leadInput.addEventListener("compositionstart", () => { composing = true; });
      this.leadInput.addEventListener("compositionend", () => { composing = false; this.state.leadText = this.leadInput.value; this.schedule(false); });
      this.leadInput.addEventListener("input", () => {
        if (composing) return;
        this.state.leadText = this.leadInput.value;
        this.schedule(false);
      });
      signSec.appendChild(mkField("署名", this.curatorInput));
      signSec.appendChild(mkField("副标题", this.subtitleInput));
      signSec.appendChild(mkField("导语（留空则按统计自动写一句）", this.leadInput));
      inner.appendChild(signSec);

      // 导出
      const actions = el("div", "bm100-cps-actions");
      const saveBtn = el("button", "bm100-cps-btn is-primary", { type: "button", onclick: () => this.doExport("save") }, [svgIcon("save"), el("span", "", { text: "保存到仓库" })]);
      const copyBtn = el("button", "bm100-cps-btn", { type: "button", onclick: () => this.doExport("copy") }, [svgIcon("copy"), el("span", "", { text: "复制图片" })]);
      const dlBtn = el("button", "bm100-cps-btn", { type: "button", onclick: () => this.doExport("download") }, [svgIcon("download"), el("span", "", { text: "下载 PNG" })]);
      this.actionBtns = [saveBtn, copyBtn, dlBtn];
      this.actionLabels = new Map(this.actionBtns.map((b) => [b, b.lastChild.textContent]));
      actions.appendChild(el("div", "bm100-cps-actions-row", null, [saveBtn, copyBtn, dlBtn]));
      this.statusEl = el("div", "bm100-cps-status", { "aria-live": "polite" });
      actions.appendChild(this.statusEl);
      this.slip.appendChild(actions);
    }

    refreshSlip() {
      const s = this.state;
      const m = this.model;
      Object.keys(this.tabBtns).forEach((k) => {
        const on = k === s.scope;
        this.tabBtns[k].classList.toggle("is-active", on);
        this.tabBtns[k].setAttribute("aria-selected", on ? "true" : "false");
      });
      // 范围面板
      this.tabPanel.innerHTML = "";
      if (s.scope === "season") {
        const sel = el("select", "bm100-cps-select", { "aria-label": "选择季度" });
        const list = m.availableSeasons.slice();
        if (m.seasonKey && !list.some((x) => x.key === m.seasonKey)) list.unshift({ key: m.seasonKey, label: seasonKeyLabel(m.seasonKey), count: 0 });
        list.forEach((x) => sel.appendChild(el("option", "", { value: x.key, text: `${x.label}　${x.count} 部`, selected: x.key === m.seasonKey })));
        sel.addEventListener("change", () => { s.seasonKey = sel.value; s.quoteIds = null; this.schedule(true); });
        this.tabPanel.appendChild(el("label", "", { text: "季度" }));
        this.tabPanel.appendChild(sel);
        this.tabPanel.appendChild(el("p", "bm100-cps-tabnote", { text: "收录这一季的在看、看完与搁置作品，按你的评分排序。" }));
      } else if (s.scope === "year") {
        const sel = el("select", "bm100-cps-select", { "aria-label": "选择年份" });
        m.availableYears.forEach((x) => sel.appendChild(el("option", "", { value: x.year, text: `${x.year} 年　${x.count} 部`, selected: x.year === m.year })));
        sel.appendChild(el("option", "", { value: "all", text: "全部年份", selected: m.year === "all" }));
        sel.addEventListener("change", () => { s.year = sel.value; s.quoteIds = null; this.schedule(true); });
        this.tabPanel.appendChild(el("label", "", { text: "年份" }));
        this.tabPanel.appendChild(sel);
        this.tabPanel.appendChild(el("p", "bm100-cps-tabnote", { text: `海报最多排 ${MAX_WORKS.year} 部，其余会注明数量。` }));
      } else {
        this.tabPanel.appendChild(el("p", "bm100-cps-tabnote", { text: "收录给过 8.5 分以上，或重看过的作品；不足三部时，按评分补上几部。" }));
      }
      // 装帧
      Object.keys(this.themeBtns).forEach((id) => {
        const on = id === s.theme;
        this.themeBtns[id].classList.toggle("is-active", on);
        this.themeBtns[id].setAttribute("aria-checked", on ? "true" : "false");
      });
      // 开关
      Object.keys(this.toggleBtns).forEach((k) => this.toggleBtns[k].setAttribute("aria-checked", s[k] ? "true" : "false"));
      // 金句
      this.quoteSec.innerHTML = "";
      this.quoteSec.style.display = s.showQuotes ? "" : "none";
      if (s.showQuotes) {
        const head = el("h3", "", { text: "金句（最多三句）" });
        this.quoteSec.appendChild(head);
        const cands = m.quoteCandidates.slice(0, 12);
        if (!cands.length) {
          this.quoteSec.appendChild(el("div", "bm100-cps-empty-note", { text: "这个范围里还没有写下的手札。在手札工作台写几句短评，就能挑来放进海报。" }));
        } else {
          const box = el("div", "bm100-cps-quotes");
          const chosen = m.quotes.map((q) => q.id);
          cands.forEach((q) => {
            const idx = chosen.indexOf(q.id);
            const on = idx >= 0;
            const src = [`《${q.animeName}》`, q.scope, q.timestamp].filter(Boolean).join(" · ");
            const b = el("button", `bm100-cps-quote${on ? " is-on" : ""}`, { type: "button", "aria-pressed": on ? "true" : "false", onclick: () => this.toggleQuote(q.id) }, [
              el("span", "bm100-cps-quote-no", { text: on ? String(idx + 1) : "" }),
              el("span", "bm100-cps-quote-body", null, [el("span", "", { text: q.text }), el("small", "", { text: src })])
            ]);
            box.appendChild(b);
          });
          this.quoteSec.appendChild(box);
          if (Array.isArray(s.quoteIds)) {
            this.quoteSec.appendChild(el("div", "", null, [el("button", "bm100-cps-link", { type: "button", text: "恢复自动挑选", onclick: () => { s.quoteIds = null; this.schedule(true); } })]));
          }
        }
      }
      if (this.subtitleInput) this.subtitleInput.placeholder = m.defaultSubtitle;
      if (this.leadInput) this.leadInput.placeholder = m.autoLead || "写一句这期海报想说的话";
      this.syncActions();
    }

    toggleQuote(id) {
      const s = this.state;
      const cur = Array.isArray(s.quoteIds) ? s.quoteIds.slice() : this.model.quotes.map((q) => q.id);
      const i = cur.indexOf(id);
      let note = "";
      if (i >= 0) cur.splice(i, 1);
      else {
        if (cur.length >= 3) {
          cur.shift();
          note = "最多放三句，已换下最早选的那句。";
        }
        cur.push(id);
      }
      s.quoteIds = cur;
      this.schedule(true);
      if (note) this.setStatus(note);
    }

    async doExport(kind) {
      if (this.busy || !this.model || this.model.empty) return;
      this.busy = true;
      this.syncActions();
      const btn = this.actionBtns[["save", "copy", "download"].indexOf(kind)];
      if (btn) btn.lastChild.textContent = "正在生成…";
      this.setStatus("正在按 2 倍清晰度合成长图…");
      try {
        const model = buildCurationPosterDataModel(plugin, items, this.modelOpts());
        const canvas = await renderPosterToCanvas(plugin, model, { scale: 2, coverCache: this.coverCache });
        const blob = await canvasToBlob(canvas);
        const sizeText = `${canvas.width} × ${canvas.height} px`;
        if (kind === "save") {
          const path = await savePosterToVault(plugin, blob, model);
          this.lastSavedPath = path;
          const extra = [];
          extra.push(el("button", "bm100-cps-link", { type: "button", text: "在仓库中打开", onclick: () => this.openSaved(path) }));
          if (!isMobile()) extra.push(el("button", "bm100-cps-link", { type: "button", text: "在文件夹中显示", onclick: () => { if (!revealInFolder(plugin, path)) notify("当前环境无法打开系统文件夹"); } }));
          this.setStatus(`已保存到 ${path}（${sizeText}）`, extra);
          notify("分享长图已保存到仓库");
        } else if (kind === "copy") {
          const ok = await copyBlobToClipboard(blob);
          if (ok) {
            this.setStatus(`长图已复制到剪贴板（${sizeText}）`);
            notify("分享长图已复制");
          } else {
            this.setStatus("这个环境不支持直接复制图片，可以改用「保存到仓库」或「下载 PNG」。");
          }
        } else {
          downloadBlob(blob, `${posterFileBase(model)}.png`);
          this.setStatus(isMobile() ? "已发起下载；若系统没有反应，请改用「保存到仓库」。" : `已发起下载（${sizeText}）`);
        }
      } catch (e) {
        console.error("[Bangumi Manager] 策展海报导出失败", e);
        const retry = el("button", "bm100-cps-link", { type: "button", text: "再试一次", onclick: () => this.doExport(kind) });
        this.setStatus(`导出失败：${(e && e.message) || "未知错误"}`, [retry]);
      } finally {
        this.busy = false;
        if (btn) btn.lastChild.textContent = this.actionLabels.get(btn);
        this.syncActions();
      }
    }

    openSaved(path) {
      try {
        const f = plugin.app.vault.getAbstractFileByPath(path);
        if (f) plugin.app.workspace.getLeaf(true).openFile(f);
      } catch (_) { notify("打开图片失败"); }
    }
  }

  const modal = new CurationPosterStudioModal(plugin.app);
  modal.open();
  return modal;
}

module.exports = {
  CURATION_POSTER_STYLE_ID,
  buildCurationPosterDataModel,
  renderPosterToCanvas,
  openCurationPosterStudioModal
};
