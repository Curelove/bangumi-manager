"use strict";

/**
 * Bangumi Manager v1.0.0 · 六馆巡礼图谱抽屉
 *
 * 把番剧、监督、制作社、声优、角色、画册、音声与游戏串成一卷可以原地漫游的谱系：
 *   - 顶部是走过的路线（面包屑），每一站都能点回去；
 *   - 焦点铭牌给出这位主创 / 声优在你馆里的个人画像（收录、均分、看完、重刷、手札）；
 *   - 下方按展室 Ⅰ Ⅱ Ⅲ… 依次陈列关联作品年表、角色、手札摘录、画册、台词音声与游戏；
 *   - 卡片上的监督、制作社、声优、角色、作品名都可以继续点，焦点原地切换，不开新窗。
 */

const CROSS_HALL_ATLAS_STYLE_ID = "bm100-cross-hall-atlas-style";
const TYPE_LABEL = {
  anime: "作品",
  director: "监督",
  studio: "制作社",
  cv: "声优",
  character: "角色",
  illustration: "画册",
  voice: "音声",
  game: "游戏"
};
const ROMAN = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ", "Ⅶ", "Ⅷ"];
const LIMITS = { anime: 24, characters: 24, reviews: 12, illustrations: 18, voices: 12, games: 12, hops: 8 };

let activeDrawer = null;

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
function multiHall() {
  try { return require("./multi-hall-archive-service.js"); } catch (_) { return null; }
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
function personMatch(a, b) {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const m = Math.min(x.length, y.length);
  return m >= 4 && (x.includes(y) || y.includes(x));
}
function splitPeople(s) {
  if (Array.isArray(s)) return s.map((t) => String(t).trim()).filter(Boolean);
  return String(s || "")
    .split(/[/／、,，;；&＆×]+|\s+x\s+/i)
    .map((t) => t.replace(/^(CV|cv|声优)[:：\s]*/, "").trim())
    .filter((t) => t && !["未知", "无", "-", "—", "暂无"].includes(t));
}
const CN_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
function roundLabel(n) {
  if (n < 2) return "";
  return n <= 10 ? `${CN_DIGITS[n]}刷` : `${n}刷`;
}
function uniqBy(list, keyFn) {
  const seen = new Set();
  const out = [];
  list.forEach((x) => {
    const k = keyFn(x);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(x);
  });
  return out;
}
function topCounts(values, limit) {
  const m = new Map();
  values.forEach((v) => {
    const k = String(v || "").trim();
    if (k) m.set(k, (m.get(k) || 0) + 1);
  });
  return Array.from(m.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN"))
    .slice(0, limit);
}
function cleanText(s) {
  return String(s || "")
    .replace(/!?\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, a, __, b) => b || a)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_=~`>#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
function seasonText(item) {
  const y = num(item.year) || (String(item.airDate || "").match(/^(\d{4})/) || [])[1];
  const m = String(item.season || "").match(/(\d{1,2})\s*月/);
  const mm = m ? parseInt(m[1], 10) : parseInt((String(item.airDate || "").match(/^\d{4}[-/.](\d{1,2})/) || [])[1], 10);
  if (!y) return "";
  if (!mm) return String(y);
  return `${y} ${["冬", "春", "夏", "秋"][Math.floor((mm - 1) / 3)]}`;
}
function epFromScope(scope) {
  const s = String(scope || "");
  const m = s.match(/EP\s*(\d+)/i) || s.match(/第\s*(\d+)\s*[话集話]/) || s.match(/^(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}
function fmtDuration(sec) {
  const n = num(sec);
  if (!n) return "";
  const m = Math.floor(n / 60);
  const s = Math.round(n % 60);
  return m ? `${m}:${String(s).padStart(2, "0")}` : `${s} 秒`;
}

function animeNode(item, relation) {
  const score = num(item.personalScore) !== null ? num(item.personalScore) : num(item.preciseScore);
  const rewatches = Array.isArray(item.rewatches) ? item.rewatches.filter(Boolean) : [];
  const maxRound = rewatches.reduce((m, r) => Math.max(m, num(r.round) || 0), 0);
  return {
    key: String(item.subjectId || (item.file && item.file.path) || item.name),
    item,
    name: String(item.name || "").trim(),
    japaneseName: String(item.japaneseName || "").trim(),
    year: num(item.year) || num((String(item.airDate || "").match(/^(\d{4})/) || [])[1]),
    seasonText: seasonText(item),
    animeType: String(item.animeType || ""),
    state: String(item.state || ""),
    score,
    rewatchCount: rewatches.length,
    rewatchLabel: rewatches.length ? roundLabel(Math.max(maxRound, rewatches.length + 1)) : "",
    reviewCount: Array.isArray(item.reviews) ? item.reviews.length : 0,
    studios: splitPeople(item.studio),
    directors: splitPeople(item.director),
    cover: item.cover || "",
    sourcePath: (item.file && item.file.path) || "",
    relation: relation || ""
  };
}
function charNode(c) {
  return {
    key: String(c.id || c.bgmCharacterId || c.name),
    record: c,
    name: String(c.name || "").trim(),
    originalName: String(c.originalName || "").trim(),
    cv: splitPeople(c.cv).join(" / "),
    cvs: splitPeople(c.cv),
    animeTitle: String(c.animeTitle || (Array.isArray(c.appearances) && c.appearances[0]) || "").trim(),
    heightCm: num(c.heightCm !== undefined && c.heightCm !== null ? c.heightCm : String(c.height || "").replace(/cm/i, "")),
    birthday: String(c.birthday || "").trim(),
    moeTags: Array.isArray(c.moeTags) && c.moeTags.length
      ? c.moeTags.filter(Boolean).slice(0, 4)
      : Array.isArray(c.moePoints)
      ? c.moePoints.filter(Boolean).slice(0, 4)
      : [],
    avatarPath: c.avatarPath || c.avatar || c.standeePath || "",
    favorite: Boolean(c.favorite)
  };
}
function charTitles(c) {
  return [c.animeTitle].concat(Array.isArray(c.appearances) ? c.appearances : []).filter(Boolean);
}
function itemNames(item) {
  return [item.name, item.japaneseName].filter(Boolean);
}
function itemMatchesTitle(item, title) {
  return itemNames(item).some((n) => titleMatch(n, title));
}
function reviewNode(item, r, idx) {
  const text = cleanText(r.text || r.title || "");
  if (!text) return null;
  const scope = String(r.scopeDisplay || r.scope || "").trim();
  return {
    key: `${(item && (item.subjectId || item.name)) || "x"}#${r.id || idx}`,
    item,
    animeName: item ? item.name : "",
    type: r.type || "",
    scope,
    ep: epFromScope(r.scope || r.scopeDisplay),
    timestamp: String(r.timestamp || "").trim(),
    text,
    date: String(r.date || "").trim()
  };
}
function pickReviews(items, opts) {
  const o = opts || {};
  const out = [];
  items.forEach((item) => {
    const list = Array.isArray(item.reviews) ? item.reviews : [];
    let nodes = list.map((r, i) => reviewNode(item, r, i)).filter(Boolean);
    if (o.mention && o.mention.length) {
      const hit = nodes.filter((n) => o.mention.some((nm) => nm && n.text.includes(nm)));
      nodes = hit.length || !o.mentionOnly ? (hit.length ? hit : nodes) : [];
    }
    nodes.sort((a, b) => {
      const wa = (a.type === "quip" || a.type === "short" ? 2 : 0) + (a.timestamp ? 1 : 0);
      const wb = (b.type === "quip" || b.type === "short" ? 2 : 0) + (b.timestamp ? 1 : 0);
      return wb - wa;
    });
    out.push(...nodes.slice(0, o.perItem || 99));
  });
  return out.slice(0, LIMITS.reviews);
}
function portraitOf(nodes) {
  if (!nodes.length) return null;
  const scored = nodes.filter((n) => n.score !== null);
  return {
    works: nodes.length,
    avgScore: scored.length ? scored.reduce((s, n) => s + n.score, 0) / scored.length : null,
    scoredCount: scored.length,
    finished: nodes.filter((n) => n.state === "已看").length,
    rewatches: nodes.reduce((s, n) => s + n.rewatchCount, 0),
    reviews: nodes.reduce((s, n) => s + n.reviewCount, 0)
  };
}
function sortAnimeNodes(list) {
  return list.slice().sort((a, b) => (b.year || 0) - (a.year || 0) || (b.score === null ? -1 : b.score) - (a.score === null ? -1 : a.score) || a.name.localeCompare(b.name, "zh-Hans-CN"));
}

function normalizeSeed(seed) {
  const s = seed && typeof seed === "object" ? seed : { type: "anime", name: String(seed || "") };
  let type = TYPE_LABEL[s.type] ? s.type : "";
  const it = s.item;
  if (!type) {
    if (it && (it.state !== undefined || it.subjectId || it.watchedEpisodes !== undefined)) type = "anime";
    else if (it && (it.moeTags || it.cv !== undefined)) type = "character";
    else if (it && it.audioPath) type = "voice";
    else if (it && it.imagePath) type = "illustration";
    else if (it && (it.playHours !== undefined || it.developer !== undefined)) type = "game";
    else type = "anime";
  }
  let name = String(s.name || s.title || "").trim();
  if (!name && it) name = String(it.name || it.title || it.quoteText || "").trim();
  if (!name && type === "director") name = String(s.director || "").trim();
  if (!name && type === "studio") name = String(s.studio || "").trim();
  if (!name && type === "cv") name = String(s.cv || "").trim();
  return { type, name, title: s.title || "", subjectId: s.subjectId || (it && it.subjectId) || "", id: s.id || (it && it.id) || "", item: it || null };
}
function seedKey(seed) {
  return `${seed.type}:${normName(seed.subjectId || seed.id || seed.name)}`;
}

/**
 * 纯图谱聚合：单测与 UI 共用。
 */
function buildCrossHallAtlasGraph(plugin, seed, vaultAnimeItems) {
  const sd = normalizeSeed(seed);
  const items = (Array.isArray(vaultAnimeItems) ? vaultAnimeItems : []).filter((x) => x && x.name);
  const st = (plugin && plugin.settings) || {};
  const chars = (Array.isArray(st.characterCollection) ? st.characterCollection : []).filter((c) => c && c.name);
  const ills = (Array.isArray(st.illustrationCollection) ? st.illustrationCollection : []).filter(Boolean);
  const voices = (Array.isArray(st.voiceCollection) ? st.voiceCollection : []).filter(Boolean);
  const games = (Array.isArray(st.gameCollection) ? st.gameCollection : []).filter((g) => g && g.title);

  const g = {
    seed: sd,
    key: seedKey(sd),
    focus: { type: sd.type, typeLabel: TYPE_LABEL[sd.type], name: sd.name, subtitle: "", image: "", sourcePath: "", facts: [], tags: [], note: "", record: null, audioPath: "" },
    portrait: null,
    hops: [],
    sectionTitles: {},
    anime: [],
    characters: [],
    reviews: [],
    illustrations: [],
    voices: [],
    games: [],
    counts: {},
    empty: true
  };

  const charsOfItems = (list) => chars.filter((c) => charTitles(c).some((t) => list.some((it) => itemMatchesTitle(it, t))));
  const itemsOfTitles = (titles) => items.filter((it) => titles.some((t) => itemMatchesTitle(it, t)));
  const illsFor = (titles, charNames) => ills.filter((x) => titles.some((t) => titleMatch(t, x.animeTitle)) || charNames.some((n) => n && normName(n) === normName(x.characterName)));
  const voicesFor = (titles, charNames) => voices.filter((x) => titles.some((t) => titleMatch(t, x.animeTitle)) || charNames.some((n) => n && normName(n) === normName(x.characterName)));
  const gamesForTitles = (titles) => games.filter((x) => titles.some((t) => titleMatch(t, x.title) || titleMatch(t, x.series) || titleMatch(t, x.originalTitle)));
  const allTitlesOf = (list) => list.flatMap(itemNames);

  let animeItems = [];
  let charList = [];
  let illList = [];
  let voiceList = [];
  let gameList = [];
  let reviewList = [];
  const t = sd.type;

  if (t === "anime") {
    const item = (sd.item && sd.item.name ? sd.item : null)
      || (sd.subjectId && items.find((it) => String(it.subjectId) === String(sd.subjectId)))
      || items.find((it) => itemMatchesTitle(it, sd.name || sd.title))
      || null;
    const titles = item ? itemNames(item) : [sd.name || sd.title].filter(Boolean);
    if (item) {
      const n = animeNode(item);
      g.focus.name = n.name;
      g.focus.subtitle = n.japaneseName !== n.name ? n.japaneseName : "";
      g.focus.image = n.cover;
      g.focus.sourcePath = n.sourcePath;
      g.focus.record = item;
      g.focus.facts = [
        ["播出", [n.seasonText, n.animeType].filter(Boolean).join(" · ")],
        ["监督", n.directors.join(" / ")],
        ["制作", n.studios.join(" / ")],
        ["状态", [n.state, item.totalEpisodes ? `${item.watchedEpisodes || 0} / ${item.totalEpisodes} 话` : ""].filter(Boolean).join(" · ")],
        ["评分", n.score !== null ? `${fmtScore(n.score)}${n.rewatchLabel ? " · " + n.rewatchLabel : ""}` : (n.rewatchLabel || "")]
      ].filter((f) => f[1]);
      g.focus.tags = String(item.tags || "").split(/[\s,，、/#]+/).filter((x) => x && x.toLowerCase() !== "bangumi" && Array.from(x).length <= 10).slice(0, 6);
      n.directors.forEach((d) => g.hops.push({ type: "director", name: d, hint: "监督" }));
      n.studios.forEach((s) => g.hops.push({ type: "studio", name: s, hint: "制作" }));
      const related = items.filter((it) => it !== item && (
        splitPeople(it.director).some((d) => n.directors.some((x) => personMatch(x, d)))
        || splitPeople(it.studio).some((s) => n.studios.some((x) => personMatch(x, s)))
      ));
      animeItems = related.map((it) => {
        const d = splitPeople(it.director).find((x) => n.directors.some((y) => personMatch(x, y)));
        const s = splitPeople(it.studio).find((x) => n.studios.some((y) => personMatch(x, y)));
        return animeNode(it, d ? `同监督 · ${d}` : `同制作社 · ${s}`);
      });
      reviewList = pickReviews([item]);
    }
    charList = item ? charsOfItems([item]) : chars.filter((c) => charTitles(c).some((x) => titles.some((y) => titleMatch(x, y))));
    const cvs = uniqBy(charList.flatMap((c) => splitPeople(c.cv)), normName);
    cvs.slice(0, 6).forEach((cv) => g.hops.push({ type: "cv", name: cv, hint: "声优" }));
    const names = charList.map((c) => c.name);
    illList = illsFor(titles, names);
    voiceList = voicesFor(titles, names);
    gameList = gamesForTitles(titles);
    g.sectionTitles = { anime: "同一主创的其他作品", characters: "登场角色", reviews: "观片手札", illustrations: "画册", voices: "台词音声", games: "相关游戏" };
  } else if (t === "director" || t === "studio") {
    const field = t === "director" ? "director" : "studio";
    const matched = items.filter((it) => splitPeople(it[field]).some((p) => personMatch(p, sd.name)));
    animeItems = matched.map((it) => animeNode(it));
    g.portrait = portraitOf(animeItems);
    charList = charsOfItems(matched);
    const titles = allTitlesOf(matched);
    illList = illsFor(titles, []);
    voiceList = voicesFor(titles, []);
    reviewList = pickReviews(matched, { perItem: 2 });
    if (t === "studio") gameList = games.filter((x) => splitPeople(x.developer).some((p) => personMatch(p, sd.name)));
    const otherField = t === "director" ? "studio" : "director";
    topCounts(matched.flatMap((it) => splitPeople(it[otherField])), 6).forEach((x) => g.hops.push({ type: otherField, name: x.name, hint: otherField === "studio" ? `合作 ${x.count} 部` : `执导 ${x.count} 部` }));
    g.focus.subtitle = t === "director" ? "执导作品在你馆中的足迹" : "出品作品在你馆中的足迹";
    const yrs = animeItems.map((n) => n.year).filter(Boolean);
    if (yrs.length) g.focus.facts.push(["跨度", Math.min(...yrs) === Math.max(...yrs) ? `${yrs[0]}` : `${Math.min(...yrs)} — ${Math.max(...yrs)}`]);
    if (t === "studio" && gameList.length) g.focus.facts.push(["游戏", `${gameList.length} 部`]);
    const best = animeItems.filter((n) => n.score !== null).sort((a, b) => b.score - a.score)[0];
    if (best) {
      g.focus.facts.push(["你最爱", `${best.name} · ${fmtScore(best.score)}`]);
      g.focus.image = best.cover;
      g.focus.sourcePath = best.sourcePath;
    }
    g.sectionTitles = { anime: t === "director" ? "执导作品" : "出品作品", characters: "登场角色", reviews: "手札摘录", illustrations: "画册", voices: "台词音声", games: "开发的游戏" };
  } else if (t === "cv") {
    charList = chars.filter((c) => splitPeople(c.cv).some((p) => personMatch(p, sd.name)));
    const titles = uniqBy(charList.flatMap(charTitles), normName);
    const matched = itemsOfTitles(titles);
    animeItems = matched.map((it) => {
      const roles = charList.filter((c) => charTitles(c).some((x) => itemMatchesTitle(it, x))).map((c) => c.name);
      return animeNode(it, roles.length ? `饰 ${roles.slice(0, 2).join("、")}` : "");
    });
    g.portrait = portraitOf(animeItems);
    const names = charList.map((c) => c.name);
    reviewList = pickReviews(matched, { mention: names, perItem: 2 });
    illList = ills.filter((x) => names.some((n) => normName(n) === normName(x.characterName)));
    voiceList = voices.filter((x) => names.some((n) => normName(n) === normName(x.characterName)));
    g.focus.subtitle = "配音角色在你馆中的足迹";
    g.focus.facts.push(["收录角色", `${charList.length} 位`]);
    const fav = charList.filter((c) => c.favorite).map((c) => c.name);
    if (fav.length) g.focus.facts.push(["心头好", fav.slice(0, 3).join("、")]);
    const withAvatar = charList.find((c) => c.avatarPath || c.standeePath);
    if (withAvatar) g.focus.image = withAvatar.avatarPath || withAvatar.standeePath;
    g.sectionTitles = { anime: "配音作品", characters: "配音角色", reviews: "提到这些角色的手札", illustrations: "画册", voices: "台词音声", games: "相关游戏" };
  } else if (t === "character") {
    const rec = (sd.item && sd.item.name && (sd.item.cv !== undefined || sd.item.moeTags) ? sd.item : null)
      || chars.find((c) => (sd.id && (String(c.id) === String(sd.id) || String(c.bgmCharacterId) === String(sd.id))))
      || chars.find((c) => normName(c.name) === normName(sd.name))
      || chars.find((c) => titleMatch(c.name, sd.name) || titleMatch(c.originalName, sd.name))
      || null;
    if (rec) {
      const n = charNode(rec);
      g.focus.name = n.name;
      g.focus.subtitle = n.originalName;
      g.focus.image = n.avatarPath;
      g.focus.record = rec;
      g.focus.facts = [
        ["声优", n.cv],
        ["出处", n.animeTitle],
        ["生日", n.birthday],
        ["身高", n.heightCm ? `${n.heightCm} cm` : ""],
        ["血型", String(rec.bloodType || "").trim()]
      ].filter((f) => f[1]);
      g.focus.tags = n.moeTags;
      g.focus.note = cleanText(rec.personalNote || "");
      n.cvs.forEach((cv) => g.hops.push({ type: "cv", name: cv, hint: "声优" }));
      const titles = charTitles(rec);
      const matched = itemsOfTitles(titles);
      animeItems = matched.map((it) => animeNode(it, "登场"));
      matched.slice(0, 2).forEach((it) => splitPeople(it.director).slice(0, 1).forEach((d) => g.hops.push({ type: "director", name: d, hint: "监督" })));
      charList = n.cvs.length ? chars.filter((c) => c !== rec && splitPeople(c.cv).some((p) => n.cvs.some((x) => personMatch(x, p)))) : [];
      reviewList = pickReviews(matched, { mention: [n.name, n.originalName].filter(Boolean), mentionOnly: false, perItem: 3 });
      illList = ills.filter((x) => normName(x.characterName) === normName(n.name));
      voiceList = voices.filter((x) => normName(x.characterName) === normName(n.name));
      gameList = gamesForTitles(titles);
    }
    g.sectionTitles = { anime: "登场作品", characters: "同一声优的其他角色", reviews: "手札里的 TA", illustrations: "画册", voices: "台词音声", games: "相关游戏" };
  } else if (t === "illustration") {
    const rec = (sd.item && (sd.item.imagePath || sd.item.localPath || sd.item.imageUrl) ? sd.item : null) || ills.find((x) => (sd.id && String(x.id) === String(sd.id)) || titleMatch(x.title, sd.name)) || null;
    if (rec) {
      g.focus.name = rec.title || rec.characterName || "未命名插画";
      g.focus.subtitle = rec.artist ? `画师 ${rec.artist}` : "";
      g.focus.image = rec.imagePath || rec.localPath || rec.imageUrl || "";
      g.focus.record = rec;
      g.focus.facts = [["角色", rec.characterName], ["出处", rec.animeTitle], ["尺寸", rec.width && rec.height ? `${rec.width} × ${rec.height}` : ""]].filter((f) => f[1]);
      g.focus.tags = Array.isArray(rec.tags) ? rec.tags.slice(0, 6) : [];
      const titles = [rec.animeTitle].filter(Boolean);
      const matched = itemsOfTitles(titles);
      animeItems = matched.map((it) => animeNode(it, "出处"));
      charList = chars.filter((c) => normName(c.name) === normName(rec.characterName));
      charList.forEach((c) => g.hops.push({ type: "character", name: c.name, hint: "角色" }));
      illList = ills.filter((x) => x !== rec && ((rec.artist && normName(x.artist) === normName(rec.artist)) || (rec.characterName && normName(x.characterName) === normName(rec.characterName))));
      voiceList = voices.filter((x) => rec.characterName && normName(x.characterName) === normName(rec.characterName));
    }
    g.sectionTitles = { anime: "出处作品", characters: "画中角色", reviews: "手札", illustrations: "同画师或同角色的画", voices: "台词音声", games: "相关游戏" };
  } else if (t === "voice") {
    const rec = (sd.item && sd.item.audioPath !== undefined ? sd.item : null) || voices.find((x) => (sd.id && String(x.id) === String(sd.id)) || titleMatch(x.quoteText, sd.name)) || null;
    if (rec) {
      g.focus.name = cleanText(rec.quoteText) || "未命名台词";
      g.focus.subtitle = [rec.characterName, rec.animeTitle && `《${rec.animeTitle}》`].filter(Boolean).join(" · ");
      g.focus.record = rec;
      g.focus.audioPath = rec.audioPath || rec.vaultPath || rec.localPath || "";
      g.focus.facts = [["角色", rec.characterName], ["出处", rec.animeTitle], ["位置", [rec.episode && `第 ${rec.episode} 话`, rec.timestamp].filter(Boolean).join(" · ")], ["时长", fmtDuration(rec.durationSec)]].filter((f) => f[1]);
      const titles = [rec.animeTitle].filter(Boolean);
      const matched = itemsOfTitles(titles);
      animeItems = matched.map((it) => animeNode(it, "出处"));
      charList = chars.filter((c) => normName(c.name) === normName(rec.characterName));
      charList.forEach((c) => g.hops.push({ type: "character", name: c.name, hint: "角色" }));
      uniqBy(charList.flatMap((c) => splitPeople(c.cv)), normName).forEach((cv) => g.hops.push({ type: "cv", name: cv, hint: "声优" }));
      voiceList = voices.filter((x) => x !== rec && rec.characterName && normName(x.characterName) === normName(rec.characterName));
      illList = ills.filter((x) => rec.characterName && normName(x.characterName) === normName(rec.characterName));
    }
    g.sectionTitles = { anime: "出处作品", characters: "说这句话的角色", reviews: "手札", illustrations: "画册", voices: "同一角色的其他台词", games: "相关游戏" };
  } else if (t === "game") {
    const rec = (sd.item && sd.item.title ? sd.item : null) || games.find((x) => (sd.id && String(x.id) === String(sd.id)) || titleMatch(x.title, sd.name)) || null;
    if (rec) {
      g.focus.name = rec.title;
      g.focus.subtitle = rec.originalTitle && rec.originalTitle !== rec.title ? rec.originalTitle : "";
      g.focus.image = rec.coverUrl || rec.cover || rec.coverPath || "";
      g.focus.record = rec;
      const platforms = Array.isArray(rec.platforms) ? rec.platforms.join(" / ") : String(rec.platforms || "");
      g.focus.facts = [["开发", rec.developer], ["系列", rec.series], ["状态", rec.status], ["时长", num(rec.playHours) ? `${fmtScore(num(rec.playHours))} 小时` : ""], ["评分", num(rec.score) !== null ? fmtScore(num(rec.score)) : ""], ["平台", platforms]].filter((f) => f[1]);
      splitPeople(rec.developer).forEach((d) => g.hops.push({ type: "studio", name: d, hint: "开发" }));
      const titles = [rec.title, rec.series, rec.originalTitle].filter(Boolean);
      const matched = itemsOfTitles(titles);
      animeItems = matched.map((it) => animeNode(it, "同一作品"));
      charList = charsOfItems(matched);
      gameList = games.filter((x) => x !== rec && ((rec.series && titleMatch(x.series, rec.series)) || splitPeople(x.developer).some((p) => splitPeople(rec.developer).some((q) => personMatch(p, q)))));
      const notes = Array.isArray(rec.playNotes) ? rec.playNotes : [];
      reviewList = notes.map((nt, i) => {
        const text = cleanText(nt && nt.text);
        return text ? { key: `game#${i}`, item: null, animeName: rec.title, type: "game", scope: String((nt && nt.chapter) || ""), ep: null, timestamp: "", text, date: String((nt && nt.createdAt) || "").slice(0, 10) } : null;
      }).filter(Boolean).slice(0, LIMITS.reviews);
    }
    g.sectionTitles = { anime: "改编或同名作品", characters: "相关角色", reviews: "游玩手记", illustrations: "画册", voices: "台词音声", games: "同系列或同开发的游戏" };
  }

  g.anime = sortAnimeNodes(uniqBy(animeItems, (n) => n.key)).slice(0, LIMITS.anime);
  g.characters = uniqBy(charList.map(charNode), (n) => n.key).slice(0, LIMITS.characters);
  g.reviews = uniqBy(reviewList, (n) => n.key).slice(0, LIMITS.reviews);
  g.illustrations = uniqBy(illList, (x) => String(x.id || x.imagePath || x.localPath || x.imageUrl || x.title)).slice(0, LIMITS.illustrations).map((x) => ({
    key: String(x.id || x.imagePath || x.localPath || x.imageUrl || x.title), record: x, title: String(x.title || x.characterName || "未命名插画"), artist: String(x.artist || ""), characterName: String(x.characterName || ""), animeTitle: String(x.animeTitle || ""), imagePath: x.imagePath || x.localPath || x.imageUrl || x.filePath || ""
  }));
  g.voices = uniqBy(voiceList, (x) => String(x.id || x.audioPath || x.vaultPath || x.localPath || x.quoteText)).slice(0, LIMITS.voices).map((x) => ({
    key: String(x.id || x.audioPath || x.vaultPath || x.localPath || x.quoteText), record: x, quoteText: cleanText(x.quoteText) || "（未记录台词文本）", characterName: String(x.characterName || ""), animeTitle: String(x.animeTitle || ""), episode: x.episode, timestamp: String(x.timestamp || ""), durationSec: num(x.durationSec), audioPath: x.audioPath || x.vaultPath || x.localPath || ""
  }));
  g.games = uniqBy(gameList, (x) => String(x.id || x.title)).slice(0, LIMITS.games).map((x) => ({
    key: String(x.id || x.title), record: x, title: x.title, originalTitle: x.originalTitle || "", developer: String(x.developer || ""), developers: splitPeople(x.developer), series: x.series || "", status: x.status || "", playHours: num(x.playHours), score: num(x.score), coverUrl: x.coverUrl || x.cover || x.coverPath || ""
  }));
  g.hops = uniqBy(g.hops.filter((h) => h.name && !(h.type === sd.type && normName(h.name) === normName(g.focus.name))), (h) => `${h.type}:${normName(h.name)}`).slice(0, LIMITS.hops);
  g.counts = {
    anime: g.anime.length,
    characters: g.characters.length,
    reviews: g.reviews.length,
    illustrations: g.illustrations.length,
    voices: g.voices.length,
    games: g.games.length
  };
  g.counts.total = Object.values(g.counts).reduce((s, n) => s + n, 0);
  g.empty = g.counts.total === 0 && !g.focus.record && !g.portrait;
  return g;
}

// ---------------------------------------------------------------- media urls
function stripRef(raw) {
  let s = String(raw || "").trim();
  const wiki = s.match(/^!?\[\[([^\]|#]+)/);
  if (wiki) s = wiki[1];
  const md = s.match(/^!?\[[^\]]*\]\(([^)]+)\)/);
  if (md) s = md[1];
  s = s.replace(/^["']|["']$/g, "").trim();
  return ["未知", "无", "未设置"].includes(s) ? "" : s;
}
function resolveMediaUrl(plugin, raw, sourcePath) {
  const ref = stripRef(raw);
  if (!ref) return "";
  if (/^(https?|data|blob|app|capacitor):/i.test(ref)) return ref;
  const mh = multiHall();
  try {
    if (mh && typeof mh.resolveLocalOrVaultImageUrl === "function") {
      const u = mh.resolveLocalOrVaultImageUrl(plugin, ref);
      if (u) return u;
    }
  } catch (_) { /* fall through */ }
  try {
    if (plugin && typeof plugin.getCoverResourceUrl === "function") {
      const u = plugin.getCoverResourceUrl(ref, sourcePath || "");
      if (u) return u;
    }
  } catch (_) { /* fall through */ }
  try {
    const app = plugin && plugin.app;
    if (app && app.vault) {
      const rel = ref.replace(/^\/+/, "");
      let f = app.vault.getAbstractFileByPath(rel);
      if (!f && app.metadataCache) f = app.metadataCache.getFirstLinkpathDest(rel, sourcePath || "");
      if (f && f.extension) return app.vault.getResourcePath(f);
    }
  } catch (_) { /* fall through */ }
  try {
    const p = penv();
    if (/^[A-Za-z]:[\\/]|^\\\\|^file:/i.test(ref) && typeof p.toSafeFileUrl === "function") return p.toSafeFileUrl(ref);
  } catch (_) { /* ignore */ }
  return "";
}

// ---------------------------------------------------------------- DOM helpers
const ICONS = {
  back: '<path d="M15 5.5 8.5 12l6.5 6.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  play: '<path d="M8 5.8v12.4a.6.6 0 0 0 .9.5l9.6-6.2a.6.6 0 0 0 0-1L8.9 5.3a.6.6 0 0 0-.9.5Z"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  open: '<path d="M14 4.5h5.5V10"/><path d="M19.5 4.5 11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  anime: '<rect x="3.5" y="5.5" width="17" height="12" rx="2"/><path d="M8.5 20.5h7"/><path d="m10.5 9.3 4 2.2-4 2.2Z"/>',
  director: '<path d="M4 9.5h16v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5Z"/><path d="m4 9.5 1.3-4.2 15 4.2"/><path d="m9 6.6 1.6 3M14 8l1.6 1.5"/>',
  studio: '<path d="M4 20V9.5l5 3v-3l5 3v-3l6 3.5V20Z"/><path d="M4 20h16"/><path d="M5.5 9.5V4.5h2.5V11"/>',
  cv: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.8 11.5a6.2 6.2 0 0 0 12.4 0"/><path d="M12 17.7v2.8"/>',
  character: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.8 20c.8-3.8 3.7-6 7.2-6s6.4 2.2 7.2 6"/>',
  illustration: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 18 5-5 3.5 3.5 2.5-2.5 4 4"/>',
  voice: '<path d="M4 12h1.5M7.5 8v8M11 5v14M14.5 8.5v7M18 10.5v3M20.5 12H20"/>',
  game: '<path d="M7.5 8.5h9a4 4 0 0 1 4 4.3l-.3 3a2.4 2.4 0 0 1-4.3 1.2L14.5 15h-5l-1.4 2a2.4 2.4 0 0 1-4.3-1.2l-.3-3a4 4 0 0 1 4-4.3Z"/><path d="M8.5 11v3M7 12.5h3"/>',
  note: '<path d="M6.5 3.5h8l3 3v14h-11Z"/><path d="M9 10h6M9 13.5h6M9 17h3.5"/>'
};
function svgIcon(name, size) {
  const s = size || 16;
  const span = document.createElement("span");
  span.className = "bm100-atl-ico";
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;
  return span;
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
function monogram(name, cls) {
  const cleaned = String(name || "?").replace(/^[《「『【\[\(\s"'“‘]+/, "").trim();
  const first = Array.from(cleaned || String(name || "?").trim())[0] || "?";
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const m = el("span", `bm100-atl-mono ${cls || ""}`, { "aria-hidden": "true", text: first });
  m.style.setProperty("--atl-hue", String(h));
  return m;
}
function imgOrMono(plugin, ref, sourcePath, name, cls) {
  const url = resolveMediaUrl(plugin, ref, sourcePath);
  if (!url) return monogram(name, cls);
  const box = el("span", `bm100-atl-img ${cls || ""}`);
  const img = el("img", "", { src: url, alt: "", loading: "lazy", decoding: "async", draggable: "false" });
  img.addEventListener("error", () => {
    box.replaceWith(monogram(name, cls));
  });
  box.appendChild(img);
  return box;
}

const ATLAS_CSS = `
.bm100-atl-layer{position:fixed;inset:0;z-index:calc(var(--layer-modal, 50) + 6);display:flex;justify-content:flex-end;pointer-events:none;}
.bm100-atl-scrim{position:absolute;inset:0;background:rgba(12,10,8,.38);opacity:0;transition:opacity .22s ease;pointer-events:auto;}
.bm100-atl-layer.is-open .bm100-atl-scrim{opacity:1;}
.bm100-atl{--a-bg:var(--bm7-bg,var(--background-primary));--a-surface:var(--bm7-surface,var(--background-secondary));--a-surface-2:var(--bm7-surface-2,var(--background-primary-alt));--a-ink:var(--bm7-ink,var(--text-normal));--a-ink-2:var(--bm7-ink-2,var(--text-muted));--a-ink-3:var(--bm7-ink-3,var(--text-faint));--a-line:var(--bm7-line,var(--background-modifier-border));--a-accent:var(--bm7-accent,var(--interactive-accent));--a-accent-ink:var(--bm7-accent-ink,var(--text-on-accent));--a-accent-soft:var(--bm7-accent-soft,var(--background-modifier-hover));--a-gold:var(--bm7-gold,var(--a-accent));--a-shadow:var(--bm7-shadow,0 18px 48px -16px rgba(0,0,0,.4));
  position:relative;pointer-events:auto;width:min(600px,100vw);height:100%;background:var(--a-bg);color:var(--a-ink);display:flex;flex-direction:column;box-shadow:-24px 0 60px -30px rgba(0,0,0,.5);transform:translateX(104%);transition:transform .26s cubic-bezier(.2,.8,.2,1);font-size:14px;overflow:hidden;}
.bm100-atl-layer.is-open .bm100-atl{transform:none;}
.bm100-atl *{box-sizing:border-box;}
.bm100-atl-top{flex:0 0 auto;padding:14px 18px 10px;border-bottom:1px solid var(--a-line);background:var(--a-bg);display:flex;flex-direction:column;gap:10px;}
.bm100-atl-bar{display:flex;align-items:center;gap:8px;min-width:0;}
.bm100-atl-bar-title{flex:1 1 auto;min-width:0;font-size:12px;letter-spacing:.14em;color:var(--a-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.bm100-atl .bm100-atl-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px !important;padding:0 12px !important;border-radius:999px !important;background:transparent !important;border:1px solid var(--a-line) !important;box-shadow:none !important;color:var(--a-ink) !important;font-size:13px;cursor:pointer;white-space:nowrap;flex:0 0 auto;}
.bm100-atl .bm100-atl-btn:hover{border-color:var(--a-ink-3) !important;}
.bm100-atl .bm100-atl-btn[disabled]{opacity:.4;cursor:default;}
.bm100-atl .bm100-atl-btn.is-icon{width:32px;padding:0 !important;}
.bm100-atl-route{display:flex;align-items:center;gap:0;overflow-x:auto;scrollbar-width:none;min-width:0;padding:2px 0 4px;}
.bm100-atl-route::-webkit-scrollbar{display:none;}
.bm100-atl .bm100-atl-stop{appearance:none;-webkit-appearance:none;position:relative;display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;max-width:180px;height:28px !important;padding:0 10px 0 18px !important;background:transparent !important;border:none !important;box-shadow:none !important;color:var(--a-ink-2) !important;font-size:12px;cursor:pointer;border-radius:6px !important;}
.bm100-atl .bm100-atl-stop::before{content:"";position:absolute;left:5px;top:50%;width:7px;height:7px;margin-top:-3.5px;border-radius:50%;border:1.5px solid currentColor;background:var(--a-bg);}
.bm100-atl .bm100-atl-stop + .bm100-atl-stop{margin-left:14px;}
.bm100-atl .bm100-atl-stop + .bm100-atl-stop::after{content:"";position:absolute;left:-14px;top:50%;width:19px;border-top:1.5px dotted var(--a-ink-3);}
.bm100-atl .bm100-atl-stop:hover{color:var(--a-ink) !important;background:var(--a-accent-soft) !important;}
.bm100-atl .bm100-atl-stop.is-here{color:var(--a-ink) !important;font-weight:700;cursor:default;}
.bm100-atl .bm100-atl-stop.is-here::before{background:var(--a-accent);border-color:var(--a-accent);}
.bm100-atl-stop small{font-size:12px;color:var(--a-ink-3);font-weight:400;}
.bm100-atl-stop span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.bm100-atl-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;}
.bm100-atl-page{padding:22px 22px 48px;display:flex;flex-direction:column;gap:26px;}
.bm100-atl-page.is-enter{animation:bm100AtlIn .22s ease both;}
@keyframes bm100AtlIn{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:none;}}
.bm100-atl-plate{display:grid;grid-template-columns:112px minmax(0,1fr);gap:18px;align-items:start;}
.bm100-atl-plate.is-wide-img{grid-template-columns:150px minmax(0,1fr);}
.bm100-atl-plate-img{width:100%;aspect-ratio:3/4;border-radius:calc(var(--bm7-radius, 12px) * .6);overflow:hidden;background:var(--a-surface);box-shadow:0 10px 26px -14px rgba(0,0,0,.45);}
.bm100-atl-plate-img.is-round{aspect-ratio:1/1;border-radius:50%;}
.bm100-atl-img{display:block;width:100%;height:100%;}
.bm100-atl-img img{display:block;width:100%;height:100%;object-fit:cover;}
.bm100-atl-mono{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:28px;font-weight:700;color:hsl(var(--atl-hue,30),30%,96%);background:linear-gradient(150deg,hsl(var(--atl-hue,30),30%,46%),hsl(calc(var(--atl-hue,30) + 30),28%,30%));font-family:var(--font-text-theme, serif);}
.bm100-atl-plate-body{min-width:0;display:flex;flex-direction:column;gap:6px;}
.bm100-atl-kind{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--a-accent);letter-spacing:.12em;font-weight:600;}
.bm100-atl-name{margin:0;font-size:24px;line-height:1.3;font-weight:700;color:var(--a-ink);word-break:break-word;}
.bm100-atl-sub{font-size:13px;color:var(--a-ink-3);line-height:1.5;word-break:break-word;}
.bm100-atl-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 14px;margin:8px 0 0;font-size:13px;line-height:1.55;}
.bm100-atl-facts dt{color:var(--a-ink-3);white-space:nowrap;}
.bm100-atl-facts dd{margin:0;color:var(--a-ink);min-width:0;word-break:break-word;}
.bm100-atl-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;}
.bm100-atl-tag{font-size:12px;line-height:1;padding:5px 9px;border-radius:999px;background:var(--a-surface);color:var(--a-ink-2);}
.bm100-atl-note{margin-top:8px;font-size:13px;line-height:1.7;color:var(--a-ink-2);padding-left:12px;border-left:2px solid var(--a-accent);}
.bm100-atl-plate-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}
.bm100-atl-ledger{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-top:1.5px solid var(--a-ink);border-bottom:1px solid var(--a-line);}
.bm100-atl-ledger div{padding:12px 4px 10px;text-align:center;min-width:0;}
.bm100-atl-ledger div + div{border-left:1px solid var(--a-line);}
.bm100-atl-ledger b{display:block;font-size:22px;line-height:1.2;font-weight:700;color:var(--a-ink);font-variant-numeric:tabular-nums;}
.bm100-atl-ledger span{display:block;margin-top:4px;font-size:12px;color:var(--a-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.bm100-atl-hops{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.bm100-atl-hops-label{font-size:12px;color:var(--a-ink-3);margin-right:2px;}
.bm100-atl .bm100-atl-hop{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;gap:6px;max-width:100%;height:30px !important;padding:0 12px 0 9px !important;border-radius:999px !important;background:var(--a-surface) !important;border:1px solid transparent !important;box-shadow:none !important;color:var(--a-ink) !important;font-size:13px;cursor:pointer;min-width:0;}
.bm100-atl .bm100-atl-hop:hover{border-color:var(--a-accent) !important;color:var(--a-accent) !important;}
.bm100-atl-hop em{font-style:normal;font-size:12px;color:var(--a-ink-3);}
.bm100-atl-hop span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.bm100-atl-rooms{position:relative;display:flex;flex-direction:column;gap:30px;padding-left:26px;}
.bm100-atl-rooms::before{content:"";position:absolute;left:8px;top:6px;bottom:6px;border-left:1.5px solid var(--a-line);}
.bm100-atl-room{position:relative;min-width:0;}
.bm100-atl-room-head{display:flex;align-items:baseline;gap:10px;margin:0 0 12px;min-width:0;}
.bm100-atl-room-head::before{content:"";position:absolute;left:-23px;top:6px;width:11px;height:11px;border-radius:50%;background:var(--a-bg);border:1.5px solid var(--a-accent);}
.bm100-atl-room-no{font-size:13px;color:var(--a-accent);font-weight:700;font-family:var(--font-text-theme, serif);}
.bm100-atl-room-title{font-size:16px;font-weight:700;color:var(--a-ink);min-width:0;}
.bm100-atl-room-count{font-size:12px;color:var(--a-ink-3);margin-left:auto;white-space:nowrap;font-variant-numeric:tabular-nums;}
.bm100-atl-year{font-size:12px;letter-spacing:.12em;color:var(--a-ink-3);margin:14px 0 8px;font-variant-numeric:tabular-nums;}
.bm100-atl-year:first-child{margin-top:0;}
.bm100-atl-work{display:grid;grid-template-columns:52px minmax(0,1fr) auto;gap:12px;align-items:start;padding:10px 0;border-bottom:1px dashed var(--a-line);}
.bm100-atl-work:last-child{border-bottom:none;}
.bm100-atl-work-cover{width:52px;aspect-ratio:3/4;border-radius:5px;overflow:hidden;background:var(--a-surface);}
.bm100-atl-work-cover .bm100-atl-mono{font-size:18px;}
.bm100-atl-work-body{min-width:0;display:flex;flex-direction:column;gap:4px;}
.bm100-atl .bm100-atl-link{appearance:none;-webkit-appearance:none;display:inline;padding:0 !important;margin:0;height:auto !important;background:transparent !important;border:none !important;box-shadow:none !important;color:var(--a-ink) !important;font-size:15px;font-weight:600;line-height:1.4;text-align:left;cursor:pointer;white-space:normal;word-break:break-word;}
.bm100-atl .bm100-atl-link:hover{color:var(--a-accent) !important;text-decoration:underline;text-underline-offset:3px;}
.bm100-atl-meta{font-size:12px;color:var(--a-ink-3);line-height:1.5;word-break:break-word;}
.bm100-atl-rel{font-size:12px;color:var(--a-accent);}
.bm100-atl-mini-hops{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px;}
.bm100-atl .bm100-atl-mini{appearance:none;-webkit-appearance:none;height:24px !important;padding:0 9px !important;border-radius:6px !important;background:transparent !important;border:1px solid var(--a-line) !important;box-shadow:none !important;color:var(--a-ink-2) !important;font-size:12px;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bm100-atl .bm100-atl-mini:hover{border-color:var(--a-accent) !important;color:var(--a-accent) !important;}
.bm100-atl-score{font-size:18px;font-weight:700;color:var(--a-ink);font-variant-numeric:tabular-nums;text-align:right;line-height:1.2;}
.bm100-atl-score small{display:block;font-size:12px;font-weight:500;color:var(--a-accent);margin-top:2px;}
.bm100-atl-cast{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}
.bm100-atl-person{display:grid;grid-template-columns:46px minmax(0,1fr);gap:10px;align-items:start;padding:10px;border-radius:calc(var(--bm7-radius, 12px) * .8);background:var(--a-surface);min-width:0;}
.bm100-atl-person-av{width:46px;height:46px;border-radius:50%;overflow:hidden;}
.bm100-atl-person-av .bm100-atl-mono{font-size:18px;}
.bm100-atl-person .bm100-atl-link{font-size:14px;}
.bm100-atl-quotes{display:flex;flex-direction:column;gap:12px;}
.bm100-atl-quote{position:relative;padding:12px 14px 12px 16px;border-radius:calc(var(--bm7-radius, 12px) * .7);background:var(--a-surface);min-width:0;}
.bm100-atl-quote p{margin:0;font-size:14px;line-height:1.75;color:var(--a-ink);word-break:break-word;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden;}
.bm100-atl-quote-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:var(--a-ink-3);}
.bm100-atl .bm100-atl-tc{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;gap:4px;height:24px !important;padding:0 9px 0 7px !important;border-radius:999px !important;background:var(--a-bg) !important;border:1px solid var(--a-accent) !important;box-shadow:none !important;color:var(--a-accent) !important;font-size:12px;cursor:pointer;font-variant-numeric:tabular-nums;}
.bm100-atl .bm100-atl-tc:hover{background:var(--a-accent) !important;color:var(--a-accent-ink) !important;}
.bm100-atl-gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;}
.bm100-atl .bm100-atl-frame{appearance:none;-webkit-appearance:none;display:flex !important;flex-direction:column !important;align-items:stretch !important;justify-content:flex-start !important;width:100% !important;gap:6px;padding:0 !important;height:auto !important;min-height:0 !important;border-radius:4px !important;background:transparent !important;border:none !important;box-shadow:none !important;cursor:pointer;text-align:left;min-width:0;overflow:hidden;color:var(--a-ink) !important;}
.bm100-atl-frame-img{display:block;flex:0 0 auto;width:100%;aspect-ratio:3/4;padding:5px;background:var(--a-surface);border-radius:4px;overflow:hidden;box-shadow:0 6px 16px -10px rgba(0,0,0,.45);}
.bm100-atl-frame-img > *{border-radius:2px;overflow:hidden;}
.bm100-atl-frame-cap{display:block;flex:0 0 auto;width:100%;text-align:left;font-size:12px;line-height:1.4;color:var(--a-ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bm100-atl .bm100-atl-frame:hover .bm100-atl-frame-img{outline:1.5px solid var(--a-accent);outline-offset:2px;}
.bm100-atl-tracks{display:flex;flex-direction:column;border-top:1px solid var(--a-line);}
.bm100-atl-track{display:grid;grid-template-columns:36px minmax(0,1fr);gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--a-line);min-width:0;}
.bm100-atl .bm100-atl-play{appearance:none;-webkit-appearance:none;width:36px;height:36px !important;padding:0 !important;border-radius:50% !important;display:inline-flex;align-items:center;justify-content:center;background:var(--a-accent) !important;color:var(--a-accent-ink) !important;border:none !important;box-shadow:none !important;cursor:pointer;}
.bm100-atl .bm100-atl-play[disabled]{background:var(--a-surface) !important;color:var(--a-ink-3) !important;cursor:not-allowed;}
.bm100-atl-track-body{min-width:0;}
.bm100-atl-track-text{font-size:14px;line-height:1.55;color:var(--a-ink);word-break:break-word;}
.bm100-atl-track.is-playing .bm100-atl-track-text{color:var(--a-accent);}
.bm100-atl-track-err{font-size:12px;color:var(--a-ink-3);margin-top:2px;}
.bm100-atl-games{display:flex;flex-direction:column;gap:10px;}
.bm100-atl-gamecard{display:grid;grid-template-columns:72px minmax(0,1fr);gap:12px;align-items:start;min-width:0;}
.bm100-atl-gamecover{width:72px;aspect-ratio:16/10;border-radius:6px;overflow:hidden;background:var(--a-surface);}
.bm100-atl-gamecover .bm100-atl-mono{font-size:18px;}
.bm100-atl-empty{padding:30px 6px 10px;text-align:center;color:var(--a-ink-2);line-height:1.8;font-size:14px;}
.bm100-atl-empty strong{display:block;font-size:16px;color:var(--a-ink);margin-bottom:4px;}
.bm100-atl-ico{display:inline-flex;flex:0 0 auto;}
/* 主题器物细节 */
.bm100-atl[data-bm7-theme="roxy"] .bm100-atl-room-head::before{border-radius:2px;transform:rotate(45deg);width:9px;height:9px;left:-22px;top:7px;}
.bm100-atl[data-bm7-theme="roxy"] .bm100-atl-rooms::before{border-left-style:dashed;}
.bm100-atl[data-bm7-theme="paper"] .bm100-atl-top{border-bottom:none;box-shadow:inset 0 -1px 0 var(--a-line),inset 0 -5px 0 var(--a-bg),inset 0 -6px 0 var(--a-line);}
.bm100-atl[data-bm7-theme="paper"] .bm100-atl-quote{background:transparent;border-left:3px solid var(--a-accent);border-radius:0;}
.bm100-atl[data-bm7-theme="cinema"]::before{content:"";position:absolute;left:0;top:0;bottom:0;width:10px;z-index:2;pointer-events:none;background:repeating-linear-gradient(to bottom,transparent 0 8px,rgba(239,231,218,.18) 8px 16px);border-right:1px solid rgba(0,0,0,.4);}
.bm100-atl[data-bm7-theme="cinema"] .bm100-atl-top,.bm100-atl[data-bm7-theme="cinema"] .bm100-atl-page{padding-left:28px;}
.bm100-atl[data-bm7-theme="cel"] .bm100-atl-person,.bm100-atl[data-bm7-theme="cel"] .bm100-atl-quote{border:2px solid var(--a-ink);box-shadow:4px 4px 0 var(--a-ink);background:var(--a-bg);}
.bm100-atl[data-bm7-theme="cel"] .bm100-atl-plate-img{border:2px solid var(--a-ink);box-shadow:6px 6px 0 var(--a-accent);}
.bm100-atl[data-bm7-theme="glow"] .bm100-atl-person,.bm100-atl[data-bm7-theme="glow"] .bm100-atl-quote{background:var(--a-surface);box-shadow:0 10px 24px -16px rgba(60,50,90,.35);}
@media (max-width:640px){
  .bm100-atl{width:100vw;}
  .bm100-atl-top{padding:12px 14px 8px;}
  .bm100-atl-page{padding:18px 14px 40px;gap:22px;}
  .bm100-atl[data-bm7-theme="cinema"] .bm100-atl-top,.bm100-atl[data-bm7-theme="cinema"] .bm100-atl-page{padding-left:22px;}
  .bm100-atl-plate,.bm100-atl-plate.is-wide-img{grid-template-columns:88px minmax(0,1fr);gap:14px;}
  .bm100-atl-name{font-size:20px;}
  .bm100-atl-ledger{grid-template-columns:repeat(3,minmax(0,1fr));}
  .bm100-atl-ledger div:nth-child(4){border-left:none;}
  .bm100-atl-ledger div:nth-child(n+4){border-top:1px solid var(--a-line);}
  .bm100-atl-cast{grid-template-columns:minmax(0,1fr);}
  .bm100-atl-rooms{padding-left:20px;}
  .bm100-atl-rooms::before{left:5px;}
  .bm100-atl-room-head::before{left:-20px;}
  .bm100-atl-btn-label{display:none;}
}
@media (prefers-reduced-motion:reduce){
  .bm100-atl,.bm100-atl-scrim{transition:none !important;}
  .bm100-atl-page.is-enter{animation:none !important;}
}
`;

function ensureAtlasStyle() {
  if (typeof document === "undefined") return;
  let st = document.getElementById(CROSS_HALL_ATLAS_STYLE_ID);
  if (!st) {
    st = document.createElement("style");
    st.id = CROSS_HALL_ATLAS_STYLE_ID;
    document.head.appendChild(st);
  }
  if (st.textContent !== ATLAS_CSS) st.textContent = ATLAS_CSS;
}

function resolveTheme(plugin) {
  const raw = plugin && plugin.settings ? plugin.settings.archiveAppearance : null;
  const m = themesMod();
  try { if (m && typeof m.normalizeAppearance === "function") return m.normalizeAppearance(raw); } catch (_) { /* ignore */ }
  return { theme: (raw && raw.theme) || "follow", motion: false, motionLevel: "off" };
}

/**
 * 打开六馆巡礼图谱抽屉。
 * callbacks: { onJumpTimestamp(item, ep, timestamp), onOpenAnime(item), onOpenNote(item),
 *              onOpenCharacter(record), onOpenIllustration(record), onOpenGame(record), onNavigate(seed, graph), onClose() }
 */
function openCrossHallAtlasDrawer(plugin, seed, vaultAnimeItems, callbacks) {
  const items = Array.isArray(vaultAnimeItems) ? vaultAnimeItems : [];
  const cb = callbacks || {};
  const { Notice } = obs();
  const notify = (msg) => { try { if (Notice) new Notice(msg); } catch (_) { /* ignore */ } };
  if (activeDrawer) activeDrawer.close();
  ensureAtlasStyle();

  const appearance = resolveTheme(plugin);
  const prevFocus = document.activeElement;
  const layer = el("div", "bm100-atl-layer");
  const scrim = el("div", "bm100-atl-scrim", { "aria-hidden": "true" });
  const drawer = el("aside", "bm100-atl bm7-root", { role: "dialog", "aria-modal": "true", "aria-label": "作品关联" });
  drawer.setAttribute("data-bm7-theme", appearance.theme || "follow");
  drawer.setAttribute("data-bm7-motion", appearance.motion ? "on" : "off");
  drawer.setAttribute(
    "data-bm7-motion-tier",
    appearance.motionLevel || (appearance.motion === false ? "off" : "full")
  );
  drawer.setAttribute("data-bm8-cel-fx", appearance.celFx || "prism");
  layer.appendChild(scrim);
  layer.appendChild(drawer);

  const top = el("header", "bm100-atl-top");
  const bar = el("div", "bm100-atl-bar");
  const backBtn = el("button", "bm100-atl-btn", { type: "button", title: "返回上一节点", "aria-label": "返回上一节点" }, [svgIcon("back"), el("span", "bm100-atl-btn-label", { text: "返回上一节点" })]);
  const barTitle = el("div", "bm100-atl-bar-title", { text: "作品关联" });
  const closeBtn = el("button", "bm100-atl-btn is-icon", { type: "button", title: "关闭（Esc）", "aria-label": "关闭" }, [svgIcon("close")]);
  bar.appendChild(backBtn);
  bar.appendChild(barTitle);
  bar.appendChild(closeBtn);
  const route = el("nav", "bm100-atl-route", { "aria-label": "漫游路线" });
  top.appendChild(bar);
  top.appendChild(route);
  const scroller = el("div", "bm100-atl-scroll");
  drawer.appendChild(top);
  drawer.appendChild(scroller);

  const stack = [];
  let audio = null;
  let playingKey = "";
  let closed = false;

  function stopAudio() {
    if (audio) {
      try { audio.pause(); } catch (_) { /* ignore */ }
      audio.removeAttribute("src");
      try { audio.load(); } catch (_) { /* ignore */ }
    }
    playingKey = "";
    scroller.querySelectorAll(".bm100-atl-track.is-playing").forEach((n) => n.classList.remove("is-playing"));
    scroller.querySelectorAll(".bm100-atl-play[data-playing]").forEach((b) => {
      b.removeAttribute("data-playing");
      b.replaceChildren(svgIcon("play", 16));
      b.setAttribute("aria-label", "试听");
    });
  }

  function playVoice(key, path, btn, row) {
    if (playingKey === key) {
      stopAudio();
      return;
    }
    stopAudio();
    const url = resolveMediaUrl(plugin, path, "");
    const errBox = row.querySelector(".bm100-atl-track-err");
    if (!url) {
      if (errBox) errBox.textContent = "找不到这段音频文件，可能已被移动或删除。";
      return;
    }
    if (!audio) {
      audio = document.createElement("audio");
      audio.preload = "none";
      audio.style.display = "none";
      drawer.appendChild(audio);
      audio.addEventListener("ended", stopAudio);
    }
    audio.onerror = () => {
      const r = scroller.querySelector(`.bm100-atl-track[data-key="${CSS && CSS.escape ? CSS.escape(playingKey) : playingKey}"] .bm100-atl-track-err`);
      if (r) r.textContent = "这段音频无法播放，请检查文件格式或路径。";
      stopAudio();
    };
    audio.src = url;
    playingKey = key;
    row.classList.add("is-playing");
    btn.setAttribute("data-playing", "1");
    btn.replaceChildren(svgIcon("pause", 16));
    btn.setAttribute("aria-label", "暂停");
    if (errBox) errBox.textContent = "";
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        if (errBox) errBox.textContent = "这段音频无法播放，请检查文件格式或路径。";
        stopAudio();
      });
    }
  }

  function openAnime(item) {
    if (!item) return;
    if (typeof cb.onOpenAnime === "function") {
      cb.onOpenAnime(item);
      return;
    }
    if (typeof cb.onOpenNote === "function") {
      cb.onOpenNote(item);
      close();
      return;
    }
    if (item.file && plugin && plugin.app) {
      try {
        plugin.app.workspace.getLeaf(false).openFile(item.file);
        close();
      } catch (_) { notify("打开笔记失败"); }
    } else {
      notify("这部作品还没有对应的笔记");
    }
  }

  function hop(nextSeed) {
    const sd = normalizeSeed(nextSeed);
    if (!sd.name && !sd.item) return;
    const k = seedKey(sd);
    const idx = stack.findIndex((s) => s.key === k);
    if (idx >= 0) {
      if (idx === stack.length - 1) return;
      stack.splice(idx + 1);
    } else {
      stack.push({ seed: sd, key: k, graph: null });
    }
    render();
  }

  function goBack() {
    if (stack.length <= 1) return;
    stack.pop();
    render();
  }

  function renderRoute() {
    route.replaceChildren();
    const visible = stack.length > 6 ? stack.slice(stack.length - 6) : stack;
    const offset = stack.length - visible.length;
    if (offset > 0) route.appendChild(el("span", "bm100-atl-stop", { text: `…前 ${offset} 站`, "aria-hidden": "true" }));
    visible.forEach((s, i) => {
      const here = offset + i === stack.length - 1;
      const g = s.graph;
      const name = (g && g.focus.name) || s.seed.name || "未命名";
      const b = el("button", `bm100-atl-stop${here ? " is-here" : ""}`, { type: "button", title: `${TYPE_LABEL[s.seed.type]} · ${name}`, "aria-current": here ? "page" : false, onclick: () => {
        if (here) return;
        stack.splice(offset + i + 1);
        render();
      } }, [el("small", "", { text: TYPE_LABEL[s.seed.type] }), el("span", "", { text: name })]);
      route.appendChild(b);
    });
    requestAnimationFrame(() => { route.scrollLeft = route.scrollWidth; });
    backBtn.disabled = stack.length <= 1;
  }

  function room(no, title, count, body) {
    const sec = el("section", "bm100-atl-room");
    sec.appendChild(el("h3", "bm100-atl-room-head", null, [
      el("span", "bm100-atl-room-no", { text: ROMAN[no] || String(no + 1) }),
      el("span", "bm100-atl-room-title", { text: title }),
      el("span", "bm100-atl-room-count", { text: `${count} 件` })
    ]));
    sec.appendChild(body);
    return sec;
  }

  function hopBtn(cls, type, name, label) {
    return el("button", cls, { type: "button", title: `切换到${TYPE_LABEL[type]}「${name}」`, onclick: () => hop({ type, name }) }, label);
  }

  function renderPlate(g) {
    const f = g.focus;
    const plate = el("section", "bm100-atl-plate");
    const round = f.type === "cv" || f.type === "character" || f.type === "director";
    const imgBox = el("div", `bm100-atl-plate-img${round && f.type !== "character" ? " is-round" : ""}`);
    if (f.type === "game") plate.classList.add("is-wide-img");
    if (f.image) imgBox.appendChild(imgOrMono(plugin, f.image, f.sourcePath, f.name));
    else imgBox.appendChild(monogram(f.name));
    if (f.type === "voice") imgBox.classList.add("is-round");
    plate.appendChild(imgBox);
    const body = el("div", "bm100-atl-plate-body");
    body.appendChild(el("div", "bm100-atl-kind", null, [svgIcon(f.type, 14), el("span", "", { text: f.typeLabel })]));
    body.appendChild(el("h2", "bm100-atl-name", { text: f.name || "未命名" }));
    if (f.subtitle) body.appendChild(el("div", "bm100-atl-sub", { text: f.subtitle }));
    if (f.facts.length) {
      const dl = el("dl", "bm100-atl-facts");
      f.facts.forEach(([k, v]) => {
        dl.appendChild(el("dt", "", { text: k }));
        dl.appendChild(el("dd", "", { text: v }));
      });
      body.appendChild(dl);
    }
    if (f.tags.length) body.appendChild(el("div", "bm100-atl-tags", null, f.tags.map((t) => el("span", "bm100-atl-tag", { text: t }))));
    if (f.note) body.appendChild(el("div", "bm100-atl-note", { text: f.note }));
    const acts = el("div", "bm100-atl-plate-acts");
    if (f.type === "anime" && f.record && (f.record.file || cb.onOpenAnime || cb.onOpenNote)) {
      acts.appendChild(el("button", "bm100-atl-btn", { type: "button", onclick: () => openAnime(f.record) }, [svgIcon("open", 14), el("span", "", { text: cb.onOpenAnime ? "查看作品" : "打开笔记" })]));
    }
    if (f.type === "character" && f.record && typeof cb.onOpenCharacter === "function") {
      acts.appendChild(el("button", "bm100-atl-btn", { type: "button", onclick: () => cb.onOpenCharacter(f.record) }, [svgIcon("open", 14), el("span", "", { text: "打开角色卡" })]));
    }
    if (f.type === "illustration" && f.record && typeof cb.onOpenIllustration === "function") {
      acts.appendChild(el("button", "bm100-atl-btn", { type: "button", onclick: () => cb.onOpenIllustration(f.record) }, [svgIcon("open", 14), el("span", "", { text: "查看大图" })]));
    }
    if (f.type === "game" && f.record && typeof cb.onOpenGame === "function") {
      acts.appendChild(el("button", "bm100-atl-btn", { type: "button", onclick: () => cb.onOpenGame(f.record) }, [svgIcon("open", 14), el("span", "", { text: "打开游戏卡" })]));
    }
    if (f.type === "voice" && f.audioPath) {
      const fakeRow = el("div", "bm100-atl-track", { "data-key": "__focus__" }, [el("div", "bm100-atl-track-err")]);
      const pb = el("button", "bm100-atl-btn", { type: "button" }, [svgIcon("play", 14), el("span", "", { text: "试听台词" })]);
      pb.addEventListener("click", () => {
        playVoice("__focus__", f.audioPath, pb, fakeRow);
        pb.lastChild.textContent = playingKey === "__focus__" ? "停止试听" : "试听台词";
      });
      fakeRow.style.display = "block";
      fakeRow.style.border = "none";
      fakeRow.style.padding = "0";
      acts.appendChild(pb);
      body.appendChild(acts);
      body.appendChild(fakeRow);
    } else if (acts.childNodes.length) {
      body.appendChild(acts);
    }
    plate.appendChild(body);
    return plate;
  }

  function renderLedger(p) {
    const avg = p.avgScore !== null ? p.avgScore.toFixed(1) : "—";
    const cells = [[String(p.works), "收录作品"], [avg, "你的均分"], [String(p.finished), "已看完"], [String(p.rewatches), "重刷次数"], [String(p.reviews), "手札条数"]];
    return el("section", "bm100-atl-ledger", { "aria-label": "个人画像" }, cells.map(([v, k]) => el("div", "", null, [el("b", "", { text: v }), el("span", "", { text: k })])));
  }

  function renderWorks(list, focusType) {
    const box = el("div", "bm100-atl-timeline");
    let lastYear = null;
    list.forEach((n) => {
      const y = n.year || "年份未记";
      if (y !== lastYear) {
        box.appendChild(el("div", "bm100-atl-year", { text: typeof y === "number" ? `${y}` : y }));
        lastYear = y;
      }
      const row = el("div", "bm100-atl-work");
      const cover = el("div", "bm100-atl-work-cover");
      cover.appendChild(n.cover ? imgOrMono(plugin, n.cover, n.sourcePath, n.name) : monogram(n.name));
      row.appendChild(cover);
      const body = el("div", "bm100-atl-work-body");
      body.appendChild(el("div", "", null, [hopBtn("bm100-atl-link", "anime", n.name, [n.name])]));
      if (n.relation) body.appendChild(el("div", "bm100-atl-rel", { text: n.relation }));
      const meta = [n.seasonText, n.animeType, n.state].filter(Boolean).join(" · ");
      if (meta) body.appendChild(el("div", "bm100-atl-meta", { text: meta }));
      const minis = el("div", "bm100-atl-mini-hops");
      if (focusType !== "director") n.directors.slice(0, 2).forEach((d) => minis.appendChild(hopBtn("bm100-atl-mini", "director", d, [`监督 ${d}`])));
      if (focusType !== "studio") n.studios.slice(0, 2).forEach((s) => minis.appendChild(hopBtn("bm100-atl-mini", "studio", s, [`制作 ${s}`])));
      if (n.item && (n.item.file || cb.onOpenAnime || cb.onOpenNote)) {
        minis.appendChild(el("button", "bm100-atl-mini", { type: "button", title: "打开这部作品的笔记", onclick: () => openAnime(n.item) }, ["笔记 ↗"]));
      }
      if (minis.childNodes.length) body.appendChild(minis);
      row.appendChild(body);
      const score = el("div", "bm100-atl-score");
      if (n.score !== null) score.appendChild(document.createTextNode(fmtScore(n.score)));
      if (n.rewatchLabel) score.appendChild(el("small", "", { text: n.rewatchLabel }));
      row.appendChild(score);
      box.appendChild(row);
    });
    return box;
  }

  function renderCast(list, focusType) {
    const box = el("div", "bm100-atl-cast");
    list.forEach((c) => {
      const card = el("div", "bm100-atl-person");
      const av = el("div", "bm100-atl-person-av");
      av.appendChild(c.avatarPath ? imgOrMono(plugin, c.avatarPath, "", c.name) : monogram(c.name));
      card.appendChild(av);
      const body = el("div", "bm100-atl-work-body");
      body.appendChild(el("div", "", null, [hopBtn("bm100-atl-link", "character", c.name, [c.name])]));
      const meta = [c.animeTitle && `《${c.animeTitle}》`, c.heightCm ? `${c.heightCm} cm` : ""].filter(Boolean).join(" · ");
      if (meta) body.appendChild(el("div", "bm100-atl-meta", { text: meta }));
      if (c.moeTags.length) body.appendChild(el("div", "bm100-atl-meta", { text: c.moeTags.slice(0, 3).join(" / ") }));
      if (focusType !== "cv" && c.cvs.length) {
        const minis = el("div", "bm100-atl-mini-hops");
        c.cvs.slice(0, 2).forEach((cv) => minis.appendChild(hopBtn("bm100-atl-mini", "cv", cv, [`CV ${cv}`])));
        body.appendChild(minis);
      }
      card.appendChild(body);
      box.appendChild(card);
    });
    return box;
  }

  function renderQuotes(list) {
    const box = el("div", "bm100-atl-quotes");
    list.forEach((q) => {
      const card = el("div", "bm100-atl-quote");
      card.appendChild(el("p", "", { text: q.text }));
      const foot = el("div", "bm100-atl-quote-foot");
      if (q.animeName) foot.appendChild(el("span", "", { text: `《${q.animeName}》` }));
      if (q.scope) foot.appendChild(el("span", "", { text: q.scope }));
      if (q.timestamp) {
        if (q.item && typeof cb.onJumpTimestamp === "function") {
          foot.appendChild(el("button", "bm100-atl-tc", { type: "button", title: "跳到这一刻继续看", onclick: () => {
            try { cb.onJumpTimestamp(q.item, q.ep, q.timestamp); } catch (e) { console.error(e); notify("跳转失败"); }
          } }, [svgIcon("play", 12), el("span", "", { text: q.timestamp })]));
        } else {
          foot.appendChild(el("span", "", { text: q.timestamp }));
        }
      }
      if (q.date) foot.appendChild(el("span", "", { text: q.date }));
      card.appendChild(foot);
      box.appendChild(card);
    });
    return box;
  }

  function renderGallery(list) {
    const box = el("div", "bm100-atl-gallery");
    list.forEach((x) => {
      const frame = el("button", "bm100-atl-frame", { type: "button", title: x.title, onclick: () => hop({ type: "illustration", name: x.title, id: x.record.id, item: x.record }) });
      const imgBox = el("span", "bm100-atl-frame-img");
      imgBox.appendChild(imgOrMono(plugin, x.imagePath, "", x.title));
      frame.appendChild(imgBox);
      frame.appendChild(el("span", "bm100-atl-frame-cap", { text: x.artist ? `${x.title} · ${x.artist}` : x.title }));
      box.appendChild(frame);
    });
    return box;
  }

  function renderTracks(list) {
    const box = el("div", "bm100-atl-tracks");
    list.forEach((v) => {
      const row = el("div", "bm100-atl-track", { "data-key": v.key });
      const btn = el("button", "bm100-atl-play", { type: "button", "aria-label": "试听", disabled: !v.audioPath });
      btn.appendChild(svgIcon("play", 16));
      btn.addEventListener("click", () => playVoice(v.key, v.audioPath, btn, row));
      row.appendChild(btn);
      const body = el("div", "bm100-atl-track-body");
      body.appendChild(el("div", "bm100-atl-track-text", { text: v.quoteText }));
      const meta = [v.characterName, v.animeTitle && `《${v.animeTitle}》`, v.episode && `第 ${v.episode} 话`, v.timestamp, fmtDuration(v.durationSec)].filter(Boolean).join(" · ");
      const metaLine = el("div", "bm100-atl-meta");
      if (v.characterName) {
        metaLine.appendChild(hopBtn("bm100-atl-mini", "character", v.characterName, [v.characterName]));
        metaLine.appendChild(document.createTextNode(` ${meta.replace(v.characterName, "").replace(/^ · /, "")}`));
      } else {
        metaLine.textContent = meta;
      }
      body.appendChild(metaLine);
      body.appendChild(el("div", "bm100-atl-track-err", { text: v.audioPath ? "" : "没有登记音频文件" }));
      row.appendChild(body);
      box.appendChild(row);
    });
    return box;
  }

  function renderGames(list) {
    const box = el("div", "bm100-atl-games");
    list.forEach((x) => {
      const card = el("div", "bm100-atl-gamecard");
      const cover = el("div", "bm100-atl-gamecover");
      cover.appendChild(x.coverUrl ? imgOrMono(plugin, x.coverUrl, "", x.title) : monogram(x.title));
      card.appendChild(cover);
      const body = el("div", "bm100-atl-work-body");
      body.appendChild(el("div", "", null, [el("button", "bm100-atl-link", { type: "button", onclick: () => hop({ type: "game", name: x.title, id: x.record.id, item: x.record }) }, [x.title])]));
      const meta = [x.status, x.playHours ? `${fmtScore(x.playHours)} 小时` : "", x.score !== null ? `评分 ${fmtScore(x.score)}` : ""].filter(Boolean).join(" · ");
      if (meta) body.appendChild(el("div", "bm100-atl-meta", { text: meta }));
      if (x.developers.length) {
        const minis = el("div", "bm100-atl-mini-hops");
        x.developers.slice(0, 2).forEach((d) => minis.appendChild(hopBtn("bm100-atl-mini", "studio", d, [`开发 ${d}`])));
        body.appendChild(minis);
      }
      card.appendChild(body);
      box.appendChild(card);
    });
    return box;
  }

  function render() {
    if (closed) return;
    stopAudio();
    const cur = stack[stack.length - 1];
    if (!cur.graph) {
      try {
        cur.graph = buildCrossHallAtlasGraph(plugin, cur.seed, items);
      } catch (e) {
        console.error("[Bangumi Manager] 六馆图谱聚合失败", e);
        cur.graph = null;
      }
    }
    renderRoute();
    const page = el("div", "bm100-atl-page is-enter");
    const g = cur.graph;
    if (!g) {
      const retry = el("button", "bm100-atl-btn", { type: "button", onclick: () => { cur.graph = null; render(); } }, ["重新整理"]);
      page.appendChild(el("div", "bm100-atl-empty", null, [el("strong", "", { text: "整理这一站时出了点问题" }), el("div", "", { text: "可以重试一次，或返回上一节点。" }), retry]));
      scroller.replaceChildren(page);
      return;
    }
    barTitle.textContent = `作品关联 · ${g.focus.typeLabel}`;
    page.appendChild(renderPlate(g));
    if (g.portrait) page.appendChild(renderLedger(g.portrait));
    if (g.hops.length) {
      const hops = el("div", "bm100-atl-hops", null, [el("span", "bm100-atl-hops-label", { text: "顺着走" })]);
      g.hops.forEach((h) => hops.appendChild(el("button", "bm100-atl-hop", { type: "button", title: `切换到${TYPE_LABEL[h.type]}「${h.name}」`, onclick: () => hop({ type: h.type, name: h.name }) }, [svgIcon(h.type, 14), el("em", "", { text: h.hint || TYPE_LABEL[h.type] }), el("span", "", { text: h.name })])));
      page.appendChild(hops);
    }
    const rooms = el("div", "bm100-atl-rooms");
    let no = 0;
    const T = g.sectionTitles;
    if (g.anime.length) rooms.appendChild(room(no++, T.anime || "关联作品", g.anime.length, renderWorks(g.anime, g.focus.type)));
    if (g.characters.length) rooms.appendChild(room(no++, T.characters || "角色", g.characters.length, renderCast(g.characters, g.focus.type)));
    if (g.reviews.length) rooms.appendChild(room(no++, T.reviews || "手札", g.reviews.length, renderQuotes(g.reviews)));
    if (g.illustrations.length) rooms.appendChild(room(no++, T.illustrations || "画册", g.illustrations.length, renderGallery(g.illustrations)));
    if (g.voices.length) rooms.appendChild(room(no++, T.voices || "台词音声", g.voices.length, renderTracks(g.voices)));
    if (g.games.length) rooms.appendChild(room(no++, T.games || "游戏", g.games.length, renderGames(g.games)));
    if (no) page.appendChild(rooms);
    else {
      page.appendChild(el("div", "bm100-atl-empty", null, [
        el("strong", "", { text: `馆里暂时没有和「${g.focus.name || "这一站"}」相关的其他藏品` }),
        el("div", "", { text: stack.length > 1 ? "可以返回上一节点，换一条路继续走。" : "收录更多作品、角色或音声后，这里会慢慢长出脉络。" })
      ]));
    }
    scroller.replaceChildren(page);
    scroller.scrollTop = 0;
    if (typeof cb.onNavigate === "function") {
      try { cb.onNavigate(cur.seed, g); } catch (_) { /* ignore */ }
    }
  }

  function onKey(e) {
    if (closed) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      close();
    } else if (e.key === "ArrowLeft" && e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      goBack();
    } else if (e.key === "Tab") {
      const focusables = Array.from(drawer.querySelectorAll("button:not([disabled]),[href],audio[controls]")).filter((n) => n.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!drawer.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    stopAudio();
    window.removeEventListener("keydown", onKey, true);
    layer.classList.remove("is-open");
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => layer.remove(), reduce ? 0 : 260);
    if (activeDrawer === api) activeDrawer = null;
    try { if (prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) prevFocus.focus(); } catch (_) { /* ignore */ }
    if (typeof cb.onClose === "function") {
      try { cb.onClose(); } catch (_) { /* ignore */ }
    }
  }

  backBtn.addEventListener("click", goBack);
  closeBtn.addEventListener("click", close);
  scrim.addEventListener("click", close);
  window.addEventListener("keydown", onKey, true);

  document.body.appendChild(layer);
  const first = normalizeSeed(seed);
  stack.push({ seed: first, key: seedKey(first), graph: null });
  render();
  requestAnimationFrame(() => {
    layer.classList.add("is-open");
    try { closeBtn.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
  });

  const api = {
    close,
    navigate: (s) => hop(s),
    back: goBack,
    getGraph: () => (stack.length ? stack[stack.length - 1].graph : null),
    element: drawer
  };
  activeDrawer = api;
  return api;
}

module.exports = {
  CROSS_HALL_ATLAS_STYLE_ID,
  buildCrossHallAtlasGraph,
  openCrossHallAtlasDrawer
};
