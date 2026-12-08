/**
 * 整集交互式「剧集台词单」、跨番已缓存台词检索与按需闪卡 / AnkiConnect 制卡服务（v0.9.11「校书与拾音之章」）
 * -------------------------------------------------------------------------
 * 职责：
 * 1. 复用 multi-hall-archive-service.js 的多编码（UTF-8 / UTF-16LE / UTF-16BE / GB18030）字幕解析与 FFmpeg 切片底座，
 *    并提供轻量级内存 + 插件目录磁盘缓存索引，支持跨已浏览剧集即时搜台词定位番剧与秒数。
 * 2. 提供「剧集台词单」弹窗（openEpisodeSubtitleTimelineModal）：
 *    - 支持集数切换、外挂/内嵌字幕轨切换、本集过滤 ⇄ 跨番全局搜台词；
 *    - 每行台词提供「▶ 空降」（同集优先走伴随播放器零重启秒跳）、「✎ 摘入手札」（可选附净画帧截图）、「♪ 存入音声」（存后变为试听）；
 *    - 完整四态（加载内嵌轨提示、无软字幕手动选本地字幕兜底、搜无结果清空按钮、异常重试）。
 * 3. 默认隐藏、按需开启的「台词闪卡 & AnkiConnect 制卡」（plugin.settings.subtitleLearning.enabled 默认 false）：
 *    - 关闭时台词单内完全不展示制卡按钮；
 *    - 开启后支持单行与多选批量导出 Obsidian Markdown 双面闪卡（兼容 spaced-repetition）或通过 Node http
 *      显式 agent: false 绕过系统代理直推本机 AnkiConnect（127.0.0.1:8765）。
 *
 * 跨端约束：严禁裸调 Node 内置模块，统一走 ./platform-env.js 惰性安全获取。
 */

const {
  tryRequireNode,
  isDesktopNodeAvailable,
  isMobileEnv,
  pickNativeFilesOnDesktop,
  normalizeVaultRelPath,
  posixJoin,
  readPluginAssetBinary,
  writePluginAssetBinary,
  toNodeBufferOrUint8
} = require("./platform-env.js");
const noteUtils = require("./note-utils.js");
const localMediaIndexService = require("./local-media-index-service.js");
const v07Core = require("./v07-core.js");
const v07Themes = require("./v07-themes.js");

let obsidianMod = null;
try {
  obsidianMod = require("obsidian");
} catch (_) {}

const SUBTITLE_TIMELINE_STYLE_ID = "bm11-subtitle-timeline-modal-style";
const SUBTITLE_INDEX_CACHE_FILE = ".subtitle-timeline-index.json";
const MAX_CACHED_EPISODES = 60;
const MAX_CUES_PER_CACHED_EP = 1600;

const DEFAULT_SUBTITLE_LEARNING_SETTINGS = {
  enabled: false, // 默认关闭，保持纯正追番手札体验
  ankiConnectUrl: "http://127.0.0.1:8765",
  ankiDeckName: "Bangumi::动漫台词",
  ankiModelName: "Basic",
  markdownFlashcardFolder: "附件/台词闪卡",
  includeAudioClip: true,
  includeFrameScreenshot: true
};

/* ==================== 1.75px 单色线性 SVG 图标辅助 ==================== */

const SUB_SVG_PATHS = {
  subtitles: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path d="M7.5 11.5h4.5M14.5 11.5h2M7.5 15h2.5M12.5 15h4"/>',
  cards: '<rect x="5" y="6.5" width="14" height="11" rx="2"/><path d="M7.5 4h9M9 11h6M9 14h4"/>',
  music: '<path d="M9 17.5V7l10-2v10.5"/><circle cx="6.8" cy="17.5" r="2.2"/><circle cx="16.8" cy="15.5" r="2.2"/>',
  checkSquare: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="m8.5 12 2.4 2.4 4.8-5"/>'
};

function subIcon(name, size = 15, extraCls = "") {
  if (SUB_SVG_PATHS[name]) {
    const markup = `<svg class="bm7-ico ${extraCls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SUB_SVG_PATHS[name]}</svg>`;
    return v07Core.svgEl(markup);
  }
  return v07Core.icon(name, size, extraCls);
}

/* ==================== 设置校验与工具纯函数 ==================== */

function ensureSubtitleLearningSettings(plugin) {
  if (!plugin || !plugin.settings || typeof plugin.settings !== "object") {
    return Object.assign({}, DEFAULT_SUBTITLE_LEARNING_SETTINGS);
  }
  const raw =
    plugin.settings.subtitleLearning && typeof plugin.settings.subtitleLearning === "object"
      ? plugin.settings.subtitleLearning
      : {};
  const target =
    plugin.settings.subtitleLearning &&
    typeof plugin.settings.subtitleLearning === "object" &&
    !Array.isArray(plugin.settings.subtitleLearning)
      ? plugin.settings.subtitleLearning
      : (plugin.settings.subtitleLearning = {});
  Object.assign(target, {
    enabled: raw.enabled === true,
    ankiConnectUrl: String(raw.ankiConnectUrl || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiConnectUrl).trim() || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiConnectUrl,
    ankiDeckName: String(raw.ankiDeckName || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiDeckName).trim() || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiDeckName,
    ankiModelName: String(raw.ankiModelName || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiModelName).trim() || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiModelName,
    markdownFlashcardFolder:
      normalizeVaultRelPath(raw.markdownFlashcardFolder || DEFAULT_SUBTITLE_LEARNING_SETTINGS.markdownFlashcardFolder) ||
      DEFAULT_SUBTITLE_LEARNING_SETTINGS.markdownFlashcardFolder,
    includeAudioClip: raw.includeAudioClip !== false,
    includeFrameScreenshot: raw.includeFrameScreenshot !== false
  });
  return target;
}

function sanitizeVaultFileStem(rawName, fallback = "anime") {
  const s = String(rawName || "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return s || fallback;
}

function escapeHtmlBasic(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseSubtitleTimecodeSec(raw) {
  const s = String(raw || "").trim().replace(",", ".");
  const parts = s.split(":").map((x) => Number(x));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(parts[0]) || 0;
}

/**
 * 自动探测并解码 UTF-8 / UTF-16LE / UTF-16BE / GB18030 字幕字节缓冲（纯函数，可用于磁盘读取与单元测试）
 */
function decodeSubtitleBufferAuto(rawBuf) {
  if (!rawBuf) return "";
  const bytes = rawBuf instanceof Uint8Array ? rawBuf : new Uint8Array(rawBuf);
  if (bytes.length === 0) return "";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    }
    return Buffer.from(bytes.subarray(2)).toString("utf16le");
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8").decode(bytes.subarray(3));
    }
    return Buffer.from(bytes.subarray(3)).toString("utf8");
  }
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (_) {
      try {
        return new TextDecoder("gb18030").decode(bytes);
      } catch (__) {}
    }
  }
  return typeof Buffer !== "undefined" ? Buffer.from(bytes).toString("utf8") : "";
}

/**
 * 复用 multi-hall-archive-service 的解析内核，若在隔离单测环境未加载 Obsidian 则走内置等价解析器
 */
function parseSubtitleTextForTimeline(content, ext = ".srt") {
  try {
    const mh = require("./multi-hall-archive-service.js");
    if (mh && typeof mh.parseSubtitleContent === "function") {
      return mh.parseSubtitleContent(content, ext);
    }
  } catch (_) {}

  const text = String(content || "").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  const cues = [];

  if (/\.ass$|\.ssa$/i.test(ext) || text.includes("[Events]") || text.includes("Dialogue:")) {
    for (const line of lines) {
      if (!line.startsWith("Dialogue:")) continue;
      const body = line.slice("Dialogue:".length).trim();
      const parts = body.split(",");
      if (parts.length < 10) continue;
      const startSec = parseSubtitleTimecodeSec(parts[1]);
      const endSec = parseSubtitleTimecodeSec(parts[2]);
      const style = String(parts[3] || "").trim().replace(/^\*+/, "");
      const rawSpeaker = String(parts[4] || "").trim();
      const speaker = /^(?:ntp|text|default|main|dialogue)$/i.test(rawSpeaker) ? "" : rawSpeaker;
      const rawLine = parts.slice(9).join(",");
      if (/\\p[1-9]/i.test(rawLine)) continue;
      if (/^(OP|ED|特效|注释|staff|title|sign|signs|caption|credit|logo|warning|disclaimer)/i.test(style)) continue;
      if (/^(sign|signs|fx|title|staff|comment|注释|屏幕字|disclaimer)/i.test(speaker)) continue;
      const clean = rawLine.replace(/\{[^}]*\}/g, "").replace(/\\[Nn]/g, " ").trim();
      if (!clean || endSec <= startSec) continue;
      if (/^[♪♫♬〜~…—\-·\s!！?？.。,，、:：;；"'“”‘’]+$/.test(clean)) continue;
      cues.push({ startSec, endSec, speaker, text: clean });
    }
    return cues;
  }

  let i = 0;
  while (i < lines.length) {
    const l = lines[i].trim();
    const tcMatch = l.match(
      /(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{2}:\d{2}[.,]\d{1,3})/
    );
    if (tcMatch) {
      const startSec = parseSubtitleTimecodeSec(tcMatch[1]);
      const endSec = parseSubtitleTimecodeSec(tcMatch[2]);
      const textLines = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== "") {
        textLines.push(lines[i].replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").trim());
        i += 1;
      }
      const clean = textLines.filter(Boolean).join(" ");
      if (clean && endSec > startSec && !/^[♪♫♬〜~…—\-·\s!！?？.。,，、]+$/.test(clean)) {
        cues.push({ startSec, endSec, speaker: "", text: clean });
      }
    }
    i += 1;
  }
  return cues;
}

/* ==================== 跨番已解析字幕索引缓存（内存 + 轻量磁盘持久化） ==================== */

function getSubtitleIndexCacheStore(plugin) {
  if (!plugin) return new Map();
  if (!(plugin._bmSubtitleIndexCache instanceof Map)) {
    plugin._bmSubtitleIndexCache = new Map();
  }
  return plugin._bmSubtitleIndexCache;
}

function makeSubtitleCacheKey(animeKey, episode, videoPath = "") {
  const ak = String(animeKey || "").trim();
  const ep = parseInt(episode, 10);
  if (ak && Number.isFinite(ep) && ep > 0) {
    return `${ak}::ep::${ep}`;
  }
  return String(videoPath || "").trim().replace(/\\/g, "/").toLowerCase();
}

function upsertSubtitleIndexEntry(cacheStore, meta = {}, cues = []) {
  if (!(cacheStore instanceof Map) || !Array.isArray(cues) || cues.length === 0) return null;
  const key = makeSubtitleCacheKey(meta.animeKey, meta.episode, meta.videoPath);
  if (!key) return null;

  const trimmedCues = cues.slice(0, MAX_CUES_PER_CACHED_EP).map((c) => ({
    startSec: Number(c.startSec) || 0,
    endSec: Number(c.endSec) || 0,
    speaker: String(c.speaker || "").trim(),
    text: String(c.text || "").trim()
  }));

  const record = {
    cacheKey: key,
    animeKey: String(meta.animeKey || ""),
    animeName: String(meta.animeName || ""),
    episode: Math.max(0, parseInt(meta.episode, 10) || 0),
    videoPath: String(meta.videoPath || ""),
    sourceLabel: String(meta.sourceLabel || ""),
    cachedAtMs: Number(meta.cachedAtMs) || Date.now(),
    cues: trimmedCues
  };

  if (cacheStore.has(key)) cacheStore.delete(key);
  cacheStore.set(key, record);

  // LRU 裁剪至最多 MAX_CACHED_EPISODES 集
  while (cacheStore.size > MAX_CACHED_EPISODES) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey) cacheStore.delete(oldestKey);
    else break;
  }
  return record;
}

async function hydrateSubtitleIndexFromDisk(plugin) {
  if (!plugin || plugin._bmSubtitleIndexHydrated) return getSubtitleIndexCacheStore(plugin);
  plugin._bmSubtitleIndexHydrated = true;
  const store = getSubtitleIndexCacheStore(plugin);
  try {
    const ab = await readPluginAssetBinary(plugin, SUBTITLE_INDEX_CACHE_FILE);
    const jsonText = decodeSubtitleBufferAuto(new Uint8Array(ab));
    const parsed = JSON.parse(jsonText);
    if (parsed && Array.isArray(parsed.entries)) {
      for (const ent of parsed.entries.slice(-MAX_CACHED_EPISODES)) {
        if (ent && ent.cacheKey && Array.isArray(ent.cues) && ent.cues.length > 0) {
          store.set(ent.cacheKey, ent);
        }
      }
    }
  } catch (_) {
    // 首次无磁盘缓存文件属于正常情况
  }
  return store;
}

async function persistSubtitleIndexToDisk(plugin) {
  if (!plugin) return false;
  const store = getSubtitleIndexCacheStore(plugin);
  try {
    const payload = JSON.stringify({
      version: 1,
      updatedAtMs: Date.now(),
      entries: Array.from(store.values()).slice(-MAX_CACHED_EPISODES)
    });
    const enc = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(payload) : toNodeBufferOrUint8(Buffer.from(payload, "utf8"));
    await writePluginAssetBinary(plugin, SUBTITLE_INDEX_CACHE_FILE, enc);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * 纯函数：跨所有已缓存剧集搜索台词（支持空格分词与说话人匹配）
 */
function searchCachedSubtitlesAcrossAnime(cacheStore, keyword, opts = {}) {
  const q = String(keyword || "").trim().toLowerCase();
  if (!q || !(cacheStore instanceof Map) || cacheStore.size === 0) return [];

  const tokens = q.split(/\s+/).filter(Boolean);
  const limit = Math.max(1, Math.min(300, Number(opts.limit) || 120));
  const animeKeyFilter = String(opts.animeKeyFilter || "").trim();
  const hits = [];

  // 最新浏览过的剧集优先展示
  const entries = Array.from(cacheStore.values()).sort(
    (a, b) => (Number(b.cachedAtMs) || 0) - (Number(a.cachedAtMs) || 0)
  );

  for (const ent of entries) {
    if (!ent || !Array.isArray(ent.cues)) continue;
    if (animeKeyFilter && ent.animeKey !== animeKeyFilter) continue;

    for (const cue of ent.cues) {
      if (!cue || !cue.text) continue;
      const hay = `${cue.speaker || ""} ${cue.text}`.toLowerCase();
      if (!tokens.every((tk) => hay.includes(tk))) continue;
      hits.push({
        animeKey: ent.animeKey,
        animeName: ent.animeName || "未命名动画",
        episode: ent.episode || 1,
        videoPath: ent.videoPath || "",
        sourceLabel: ent.sourceLabel || "",
        startSec: Number(cue.startSec) || 0,
        endSec: Number(cue.endSec) || 0,
        timestamp: noteUtils.formatSecondsToTimestamp(cue.startSec || 0, false),
        speaker: cue.speaker || "",
        text: cue.text
      });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/* ==================== 闪卡导出（Obsidian Markdown + AnkiConnect 无代理直推） ==================== */

/**
 * 纯函数：构造兼容 obsidian-spaced-repetition 的清爽双面 Markdown 闪卡文本
 */
function buildObsidianFlashcardMarkdown(card = {}) {
  const animeName = String(card.animeName || "未命名动画").trim();
  const ep = Math.max(1, parseInt(card.episode, 10) || 1);
  const epTag = `EP${String(ep).padStart(2, "0")}`;
  const ts = String(card.timestamp || noteUtils.formatSecondsToTimestamp(card.startSec || 0, false)).trim();
  const speaker = String(card.speaker || "").trim();
  const quoteText = String(card.text || "").trim();
  const audioRelPath = normalizeVaultRelPath(card.audioPath || "");
  const imageRelPath = normalizeVaultRelPath(card.imagePath || "");
  const noteExtra = String(card.note || "").trim();

  const frontLines = [];
  frontLines.push(speaker ? `**${speaker}**：${quoteText}` : quoteText);
  if (audioRelPath) frontLines.push(`![[${audioRelPath}]]`);
  if (imageRelPath) frontLines.push(`![[${imageRelPath}]]`);

  const backLines = [];
  backLines.push(`出处：《${animeName}》 ${epTag} · ${ts}`);
  if (speaker) backLines.push(`说话人：${speaker}`);
  if (noteExtra) backLines.push(`批注：${noteExtra}`);

  return [
    frontLines.join("\n"),
    "?",
    backLines.join("\n"),
    ""
  ].join("\n");
}

function buildFlashcardFileHeader(animeName) {
  const safeTag = sanitizeVaultFileStem(animeName, "anime").replace(/\s+/g, "_");
  return [
    "---",
    `anime: "${String(animeName || "").replace(/"/g, '\\"')}"`,
    "type: subtitle-flashcards",
    "---",
    "",
    `# 《${animeName}》台词闪卡`,
    "",
    `#flashcards/${safeTag}`,
    ""
  ].join("\n");
}

async function prepareCueFlashcardMedia(plugin, ctx = {}) {
  const cfg = ensureSubtitleLearningSettings(plugin);
  const res = { audioPath: "", audioAbsPath: "", imagePath: "", imageAbsPath: "" };
  if (!isDesktopNodeAvailable()) return res;

  const videoPath = String(ctx.videoPath || "").trim();
  const ep = Math.max(1, parseInt(ctx.episode, 10) || 1);
  const startSec = Math.max(0, Number(ctx.startSec) || 0);
  const endSec = Math.max(startSec + 0.5, Number(ctx.endSec) || startSec + 2.5);

  if (cfg.includeAudioClip && videoPath) {
    try {
      const mh = require("./multi-hall-archive-service.js");
      if (mh && typeof mh.sliceAudioFromVideoWithFfmpeg === "function") {
        const rec = await mh.sliceAudioFromVideoWithFfmpeg(plugin, {
          videoFilePath: videoPath,
          startSec,
          endSec,
          quoteText: ctx.text || "",
          characterName: ctx.speaker || "",
          animeTitle: ctx.animeName || ctx.item?.name || "",
          episode: String(ep)
        });
        if (rec && rec.audioPath) {
          res.audioPath = rec.audioPath;
          const st = typeof mh.resolveVoiceAudioDiskState === "function"
            ? mh.resolveVoiceAudioDiskState(plugin, rec.audioPath)
            : null;
          res.audioAbsPath = st?.absPath || "";
        }
      }
    } catch (_) {}
  }

  if (cfg.includeFrameScreenshot && videoPath) {
    try {
      const companion = require("./media-companion-core.js");
      if (companion && typeof companion.captureCleanAnimeFrame === "function") {
        const shot = await companion.captureCleanAnimeFrame(plugin, {
          item: ctx.item || { name: ctx.animeName || "anime" },
          episode: ep,
          videoPath,
          positionSec: startSec + Math.min(0.6, Math.max(0, (endSec - startSec) * 0.35))
        });
        if (shot && shot.ok && shot.path) {
          res.imagePath = shot.path;
          const pathMod = tryRequireNode("path");
          const basePath = typeof plugin?.app?.vault?.adapter?.getBasePath === "function"
            ? plugin.app.vault.adapter.getBasePath()
            : "";
          if (basePath && pathMod) {
            res.imageAbsPath = pathMod.join(basePath, shot.path);
          }
        }
      }
    } catch (_) {}
  }

  return res;
}

async function exportCueToObsidianFlashcard(plugin, ctx = {}) {
  if (!plugin?.app?.vault) {
    return { ok: false, error: "当前无法访问 Obsidian 笔记库" };
  }
  const cfg = ensureSubtitleLearningSettings(plugin);
  const animeName = String(ctx.animeName || ctx.item?.name || "未命名动画").trim();
  const folder = cfg.markdownFlashcardFolder || DEFAULT_SUBTITLE_LEARNING_SETTINGS.markdownFlashcardFolder;
  const safeName = sanitizeVaultFileStem(animeName, "anime");
  const filePath = normalizeVaultRelPath(posixJoin(folder, `${safeName}.md`));

  const media = ctx.skipMediaCapture ? { audioPath: ctx.audioPath || "", imagePath: ctx.imagePath || "" } : await prepareCueFlashcardMedia(plugin, ctx);
  const cardBlock = buildObsidianFlashcardMarkdown({
    animeName,
    episode: ctx.episode,
    startSec: ctx.startSec,
    timestamp: ctx.timestamp,
    speaker: ctx.speaker,
    text: ctx.text,
    audioPath: media.audioPath,
    imagePath: media.imagePath,
    note: ctx.note || ""
  });

  if (typeof plugin.ensureVaultFolder === "function") {
    await plugin.ensureVaultFolder(folder);
  }
  const existing = plugin.app.vault.getAbstractFileByPath(filePath);
  if (existing) {
    const oldText = await plugin.app.vault.read(existing);
    const sep = oldText.endsWith("\n\n") ? "" : oldText.endsWith("\n") ? "\n" : "\n\n";
    await plugin.app.vault.modify(existing, `${oldText}${sep}${cardBlock}`);
  } else {
    await plugin.app.vault.create(filePath, `${buildFlashcardFileHeader(animeName)}${cardBlock}`);
  }
  return { ok: true, filePath, audioPath: media.audioPath, imagePath: media.imagePath };
}

/**
 * 纯函数：构造 AnkiConnect JSON-RPC 请求体
 */
function buildAnkiConnectRequestPayload(action, params = {}, version = 6) {
  return {
    action: String(action || ""),
    version: Number(version) || 6,
    params: params && typeof params === "object" ? params : {}
  };
}

function buildAnkiConnectAddNotePayload(card = {}, cfg = DEFAULT_SUBTITLE_LEARNING_SETTINGS) {
  const animeName = String(card.animeName || "未命名动画").trim();
  const ep = Math.max(1, parseInt(card.episode, 10) || 1);
  const epTag = `EP${String(ep).padStart(2, "0")}`;
  const ts = String(card.timestamp || noteUtils.formatSecondsToTimestamp(card.startSec || 0, false)).trim();
  const speaker = String(card.speaker || "").trim();
  const quoteHtml = escapeHtmlBasic(card.text || "");

  const frontParts = [];
  frontParts.push(
    speaker
      ? `<div class="bm-anki-quote"><b>${escapeHtmlBasic(speaker)}</b>：${quoteHtml}</div>`
      : `<div class="bm-anki-quote">${quoteHtml}</div>`
  );
  if (card.ankiAudioFilename) {
    frontParts.push(`[sound:${card.ankiAudioFilename}]`);
  }
  if (card.ankiImageFilename) {
    frontParts.push(`<div><img src="${escapeHtmlBasic(card.ankiImageFilename)}"></div>`);
  }

  const backParts = [
    `<div>《${escapeHtmlBasic(animeName)}》 ${epTag} · ${escapeHtmlBasic(ts)}</div>`
  ];
  if (speaker) backParts.push(`<div>角色：${escapeHtmlBasic(speaker)}</div>`);
  if (card.note) backParts.push(`<div>${escapeHtmlBasic(card.note)}</div>`);

  const safeTag = sanitizeVaultFileStem(animeName, "anime").replace(/\s+/g, "_");
  return buildAnkiConnectRequestPayload("addNote", {
    note: {
      deckName: String(cfg?.ankiDeckName || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiDeckName),
      modelName: String(cfg?.ankiModelName || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiModelName),
      fields: {
        Front: frontParts.join("<br>"),
        Back: backParts.join("<br>")
      },
      options: {
        allowDuplicate: false
      },
      tags: ["bangumi-manager", safeTag, epTag]
    }
  });
}

/**
 * 直连本机 AnkiConnect（显式 agent: false 绕过系统代理，防 Clash 劫持 127.0.0.1 回环！）
 */
async function invokeAnkiConnect(plugin, action, params = {}, opts = {}) {
  const cfg = ensureSubtitleLearningSettings(plugin);
  const targetUrlStr = String(opts.url || cfg.ankiConnectUrl || DEFAULT_SUBTITLE_LEARNING_SETTINGS.ankiConnectUrl).trim();
  const payload = buildAnkiConnectRequestPayload(action, params, 6);
  const bodyStr = JSON.stringify(payload);

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrlStr);
  } catch (_) {
    return { ok: false, error: `AnkiConnect 地址格式无效：${targetUrlStr}` };
  }

  const reqOpts = {
    protocol: parsedUrl.protocol,
    hostname: parsedUrl.hostname || "127.0.0.1",
    port: Number(parsedUrl.port) || (parsedUrl.protocol === "https:" ? 443 : 8765),
    path: `${parsedUrl.pathname || "/"}${parsedUrl.search || ""}`,
    method: "POST",
    agent: false, // 关键：显式绕过系统代理 / 全局 Agent，防 Clash 拦截本地回环
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(bodyStr, "utf8")
    },
    timeout: Math.max(1500, Number(opts.timeoutMs) || 4500)
  };

  if (typeof opts.httpRequestFn === "function") {
    return await opts.httpRequestFn(reqOpts, payload);
  }

  if (!isDesktopNodeAvailable()) {
    return {
      ok: false,
      error: "AnkiConnect 直推仅支持桌面端（需连接本机 127.0.0.1:8765）；移动端可改用 Obsidian Markdown 闪卡导出。"
    };
  }

  const netMod = tryRequireNode(parsedUrl.protocol === "https:" ? "https" : "http");
  if (!netMod || typeof netMod.request !== "function") {
    return { ok: false, error: "当前环境不支持本地回环直连" };
  }

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = netMod.request(reqOpts, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const rawText = Buffer.concat(chunks).toString("utf8");
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && parsed.error) {
            finish({ ok: false, error: String(parsed.error), raw: parsed });
          } else {
            finish({ ok: true, result: parsed ? parsed.result : null, raw: parsed });
          }
        } catch (_) {
          finish({ ok: false, error: `AnkiConnect 返回了无法解析的内容（HTTP ${res.statusCode}）` });
        }
      });
    });

    req.on("timeout", () => {
      try {
        req.destroy();
      } catch (_) {}
      finish({
        ok: false,
        error: `连接 AnkiConnect 超时（${targetUrlStr}），请确认本机已打开桌面版 Anki。`
      });
    });

    req.on("error", (err) => {
      const code = err?.code || "";
      const friendly =
        code === "ECONNREFUSED"
          ? `未检测到正在运行的 Anki（${targetUrlStr} 拒绝连接）。请先启动桌面版 Anki 并安装 AnkiConnect 插件。`
          : `连接 AnkiConnect 失败：${err?.message || code || "未知错误"}`;
      finish({ ok: false, error: friendly, code });
    });

    req.write(bodyStr);
    req.end();
  });
}

async function testAnkiConnectConnection(plugin, opts = {}) {
  const res = await invokeAnkiConnect(plugin, "version", {}, opts);
  if (res.ok) {
    return { ok: true, version: res.result, message: `已连通本机 AnkiConnect（协议 v${res.result}）` };
  }
  return { ok: false, error: res.error || "连接失败" };
}

async function exportCueToAnkiConnect(plugin, ctx = {}, opts = {}) {
  const cfg = ensureSubtitleLearningSettings(plugin);
  const fsMod = tryRequireNode("fs");
  const media = ctx.skipMediaCapture ? { audioAbsPath: "", imageAbsPath: "" } : await prepareCueFlashcardMedia(plugin, ctx);

  // 确保目标牌组存在
  await invokeAnkiConnect(plugin, "createDeck", { deck: cfg.ankiDeckName }, opts);

  let ankiAudioFilename = "";
  let ankiImageFilename = "";
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  if (media.audioAbsPath && fsMod && fsMod.existsSync(media.audioAbsPath)) {
    try {
      const b64 = fsMod.readFileSync(media.audioAbsPath).toString("base64");
      const fname = `bm_sub_${stamp}.mp3`;
      const stRes = await invokeAnkiConnect(plugin, "storeMediaFile", { filename: fname, data: b64 }, opts);
      if (stRes.ok) ankiAudioFilename = fname;
    } catch (_) {}
  }

  if (media.imageAbsPath && fsMod && fsMod.existsSync(media.imageAbsPath)) {
    try {
      const b64 = fsMod.readFileSync(media.imageAbsPath).toString("base64");
      const fname = `bm_frame_${stamp}.jpg`;
      const stRes = await invokeAnkiConnect(plugin, "storeMediaFile", { filename: fname, data: b64 }, opts);
      if (stRes.ok) ankiImageFilename = fname;
    } catch (_) {}
  }

  const addPayload = buildAnkiConnectAddNotePayload(
    Object.assign({}, ctx, { ankiAudioFilename, ankiImageFilename }),
    cfg
  );
  const addRes = await invokeAnkiConnect(plugin, "addNote", addPayload.params, opts);
  if (!addRes.ok) {
    return { ok: false, error: addRes.error || "推送到 Anki 失败" };
  }
  return {
    ok: true,
    noteId: addRes.result,
    ankiAudioFilename,
    ankiImageFilename
  };
}

/* ==================== 剧集台词单弹窗样式与实现 ==================== */

const SUBTITLE_TIMELINE_CSS = String.raw`
.modal.bm11-sub-modal{
  width: min(980px, 95vw) !important;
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
.modal.bm11-sub-modal .modal-close-button{
  top: 14px !important;
  right: 14px !important;
  color: var(--bm7-ink-2) !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}
.modal.bm11-sub-modal .modal-content{
  padding: 0 !important;
  margin: 0 !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
.bm11-sub-shell{
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bm7-bg, var(--bm7-surface));
  color: var(--bm7-ink);
  font-size: 13px;
}
.bm11-sub-header{
  padding: 16px 46px 13px 20px;
  border-bottom: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 0 0 auto;
}
.bm11-sub-head-top{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm11-sub-title{
  margin: 0;
  font-size: 16.5px;
  font-weight: 760;
  color: var(--bm7-ink);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.bm11-sub-controls{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-sub-select{
  height: 32px !important;
  max-width: 240px !important;
  padding: 2px 10px !important;
  border-radius: 9px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  font-size: 12.5px !important;
}
.bm11-sub-search-row{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-sub-search-wrap{
  position: relative;
  flex: 1 1 260px;
  min-width: 0;
  display: flex;
  align-items: center;
}
.bm11-sub-search-input{
  width: 100% !important;
  height: 34px !important;
  padding: 5px 12px !important;
  border-radius: 10px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  font-size: 13px !important;
}
.bm11-sub-seg{
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bm7-seg-bg);
  border: 1px solid var(--bm7-line);
}
.modal.bm11-sub-modal button.bm11-sub-seg-btn{
  appearance: none !important;
  height: auto !important;
  min-height: 28px !important;
  padding: 4px 10px !important;
  border-radius: 7px !important;
  border: 1px solid transparent !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--bm7-ink-2) !important;
  font-size: 12.5px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
  white-space: nowrap !important;
}
.modal.bm11-sub-modal button.bm11-sub-seg-btn.is-active{
  background: var(--bm7-seg-active-bg) !important;
  color: var(--bm7-seg-active-ink) !important;
  box-shadow: var(--bm7-seg-active-shadow) !important;
}
.modal.bm11-sub-modal button.bm11-sbtn{
  appearance: none !important;
  height: auto !important;
  min-height: 28px !important;
  padding: 4px 10px !important;
  border-radius: 8px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  box-shadow: none !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 5px !important;
  white-space: nowrap !important;
  transition: background .13s ease, border-color .13s ease !important;
}
.modal.bm11-sub-modal button.bm11-sbtn:hover:not(:disabled){
  background: var(--bm7-surface-3) !important;
  border-color: color-mix(in srgb, var(--bm7-accent) 45%, var(--bm7-line)) !important;
}
.modal.bm11-sub-modal button.bm11-sbtn.is-primary{
  background: var(--bm7-accent) !important;
  border-color: var(--bm7-accent) !important;
  color: var(--bm7-accent-ink) !important;
}
.modal.bm11-sub-modal button.bm11-sbtn.is-ok{
  background: color-mix(in srgb, var(--bm7-ok) 15%, var(--bm7-surface)) !important;
  border-color: color-mix(in srgb, var(--bm7-ok) 45%, var(--bm7-line)) !important;
  color: var(--bm7-ok) !important;
}
.modal.bm11-sub-modal button.bm11-sbtn.is-gold{
  background: color-mix(in srgb, var(--bm7-gold) 15%, var(--bm7-surface)) !important;
  border-color: color-mix(in srgb, var(--bm7-gold) 45%, var(--bm7-line)) !important;
  color: var(--bm7-gold) !important;
}
.modal.bm11-sub-modal button.bm11-sbtn:disabled{
  opacity: .48 !important;
  cursor: not-allowed !important;
}
.bm11-sub-meta-bar{
  padding: 7px 20px;
  border-bottom: 1px solid var(--bm7-line);
  background: var(--bm7-surface-2);
  color: var(--bm7-ink-2);
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}
.bm11-sub-check-opt{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--bm7-ink-2);
  cursor: pointer;
}
.bm11-sub-body{
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bm11-sub-row{
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 9px 12px;
  border-radius: 11px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  transition: border-color .13s ease, background .13s ease;
}
.bm11-sub-row:hover{
  border-color: color-mix(in srgb, var(--bm7-accent) 42%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-accent) 3%, var(--bm7-surface));
}
.bm11-sub-row.is-selected{
  border-color: var(--bm7-accent);
  background: color-mix(in srgb, var(--bm7-accent) 8%, var(--bm7-surface));
}
.bm11-sub-timecol{
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 68px;
}
.bm11-sub-time{
  font-family: var(--font-monospace, monospace);
  font-size: 12.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--bm7-accent);
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--bm7-accent-soft);
}
.bm11-sub-speaker{
  font-size: 11.5px;
  font-weight: 640;
  color: var(--bm7-ink-2);
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--bm7-surface-2);
  border: 1px solid var(--bm7-line);
  max-width: 112px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bm11-sub-textcol{
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.bm11-sub-origin{
  font-size: 12px;
  font-weight: 650;
  color: var(--bm7-ink-2);
}
.bm11-sub-line{
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--bm7-ink);
  overflow-wrap: anywhere;
}
.bm11-sub-line mark{
  background: color-mix(in srgb, var(--bm7-gold) 34%, transparent);
  color: var(--bm7-ink);
  padding: 0 2px;
  border-radius: 3px;
  font-weight: 700;
}
.bm11-sub-actions{
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.bm11-sub-batch-bar{
  padding: 10px 20px;
  border-top: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}
.bm11-sub-state-box{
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
.bm11-sub-state-title{
  font-size: 15px;
  font-weight: 720;
  color: var(--bm7-ink);
}
@media (max-width: 740px){
  .modal.bm11-sub-modal{
    width: 96vw !important;
    height: 90vh !important;
    border-radius: 14px !important;
  }
  .bm11-sub-header{
    padding: 13px 40px 11px 14px;
  }
  .bm11-sub-row{
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .bm11-sub-timecol{
    flex-direction: row;
    align-items: center;
  }
  .bm11-sub-actions{
    justify-content: flex-start;
  }
}
`;

function injectSubtitleModalStylesAndTheme(modalEl, plugin) {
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
    let st = ownerDoc.getElementById(SUBTITLE_TIMELINE_STYLE_ID);
    if (!st) {
      st = ownerDoc.createElement("style");
      st.id = SUBTITLE_TIMELINE_STYLE_ID;
      ownerDoc.head.appendChild(st);
    }
    if (st.textContent !== SUBTITLE_TIMELINE_CSS) {
      st.textContent = SUBTITLE_TIMELINE_CSS;
    }
  }
  const appearance = v07Themes.normalizeAppearance(plugin?.settings?.archiveAppearance);
  if (modalEl) {
    modalEl.classList.add("bm7-root", "bm11-sub-modal");
    modalEl.setAttribute("data-bm7-theme", appearance.theme || "follow");
    modalEl.setAttribute("data-bm7-motion", appearance.motion ? "on" : "off");
    modalEl.setAttribute("data-bm7-motion-tier", appearance.motionLevel || "off");
  }
}

function appendHighlightedText(parentEl, fullText, keyword) {
  const text = String(fullText || "");
  const kw = String(keyword || "").trim();
  if (!kw) {
    parentEl.appendText(text);
    return;
  }
  const tokens = kw.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (tokens.length === 0) {
    parentEl.appendText(text);
    return;
  }
  const re = new RegExp(`(${tokens.join("|")})`, "gi");
  const parts = text.split(re);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      parentEl.createEl("mark", { text: part });
    } else {
      parentEl.appendText(part);
    }
  }
}

/**
 * 打开整集交互式「剧集台词单」弹窗
 * 支持 opts.mockEpisodeData（隔离沙箱实机演示用，避免依赖真实大视频文件）
 */
function openEpisodeSubtitleTimelineModal(plugin, item = null, opts = {}) {
  const ModalClass = globalThis.__BangumiManagerModal || obsidianMod?.Modal;
  const NoticeClass = globalThis.__BangumiManagerNotice || obsidianMod?.Notice;
  if (!ModalClass || !plugin) return null;

  class EpisodeSubtitleTimelineModal extends ModalClass {
    constructor(app) {
      super(app);
      this.plugin = plugin;
      this.opts = opts;
      this.allVaultItems = Array.isArray(opts.vaultAnimeItems) ? opts.vaultAnimeItems : [];
      this.currentItem = item || null;
      this.scopeMode = opts.initialMode === "global" || !item ? "global" : "episode"; // "episode" | "global"
      this.episodes = []; // [{ episode, path, name }]
      this.selectedEpisode = Number(opts.initialEpisode) || 0;
      this.selectedVideoPath = String(opts.initialVideoPath || "");
      this.tracks = [];
      this.selectedTrackIndex = null;
      this.cues = [];
      this.sourceLabel = "";
      this.keyword = String(opts.initialKeyword || "");
      this.loading = false;
      this.errorText = "";
      this.attachFrameOnExcerpt = false;
      this.selectedCueIds = new Set(); // 多选批量制卡
      this.savedVoiceMap = new Map(); // cueKey -> voice record
      this.playingAudio = null;
      this.playingCueKey = "";
      this.renderLimit = 180;
    }

    async onOpen() {
      injectSubtitleModalStylesAndTheme(this.modalEl, this.plugin);
      this.contentEl.empty();
      this.shell = this.contentEl.createDiv("bm11-sub-shell");
      await hydrateSubtitleIndexFromDisk(this.plugin);

      if (this.allVaultItems.length === 0 && typeof this.plugin.collectDashboardItems === "function") {
        try {
          this.allVaultItems = (await this.plugin.collectDashboardItems()).filter((x) => x && !x.isSamplePreviewItem);
        } catch (_) {}
      }

      this.syncExistingVoiceLookup();

      if (this.opts.mockEpisodeData) {
        const mock = this.opts.mockEpisodeData;
        this.currentItem = mock.item || this.currentItem;
        this.episodes = Array.isArray(mock.episodes) ? mock.episodes : [];
        this.selectedEpisode = Number(mock.selectedEpisode || this.episodes[0]?.episode || 1);
        this.selectedVideoPath = mock.videoPath || this.episodes[0]?.path || "";
        this.tracks = Array.isArray(mock.tracks) ? mock.tracks : [];
        this.selectedTrackIndex = mock.selectedSubIndex ?? (this.tracks[0]?.subIndex ?? 0);
        this.cues = Array.isArray(mock.cues) ? mock.cues : [];
        this.sourceLabel = mock.sourceLabel || "外置字幕";
        this.scopeMode = mock.scopeMode || "episode";
        if (this.cues.length > 0 && this.currentItem) {
          upsertSubtitleIndexEntry(
            getSubtitleIndexCacheStore(this.plugin),
            {
              animeKey: localMediaIndexService.getAnimeBindingKey(this.currentItem),
              animeName: this.currentItem.name,
              episode: this.selectedEpisode,
              videoPath: this.selectedVideoPath,
              sourceLabel: this.sourceLabel
            },
            this.cues
          );
        }
        this.render();
        return;
      }

      if (this.currentItem) {
        this.resolveEpisodesForCurrentItem();
        if (this.selectedVideoPath) {
          await this.loadCurrentEpisodeSubtitles(null);
        } else {
          this.render();
        }
      } else {
        this.render();
      }
    }

    onClose() {
      this.stopPreviewAudio();
      this.contentEl.empty();
    }

    stopPreviewAudio() {
      if (this.playingAudio) {
        try {
          this.playingAudio.pause();
        } catch (_) {}
        this.playingAudio = null;
      }
      this.playingCueKey = "";
    }

    makeCueKey(cue, epOverride = null, videoOverride = null) {
      const vp = String(videoOverride || this.selectedVideoPath || "").replace(/\\/g, "/").toLowerCase();
      const ep = epOverride || this.selectedEpisode || 1;
      return `${vp}|${ep}|${Math.round((Number(cue?.startSec) || 0) * 10)}|${String(cue?.text || "").slice(0, 24)}`;
    }

    syncExistingVoiceLookup() {
      this.savedVoiceMap.clear();
      const voices = Array.isArray(this.plugin?.settings?.voiceCollection) ? this.plugin.settings.voiceCollection : [];
      for (const v of voices) {
        if (!v || !v.quoteText) continue;
        const k = `${String(v.sourceVideoPath || "").replace(/\\/g, "/").toLowerCase()}|${v.episode || ""}|${String(v.quoteText || "").slice(0, 24)}`;
        this.savedVoiceMap.set(k, v);
      }
    }

    findSavedVoiceForCue(cue, epOverride = null, videoOverride = null) {
      const vp = String(videoOverride || this.selectedVideoPath || "").replace(/\\/g, "/").toLowerCase();
      const ep = String(epOverride || this.selectedEpisode || "");
      const k = `${vp}|${ep}|${String(cue?.text || "").slice(0, 24)}`;
      return this.savedVoiceMap.get(k) || null;
    }

    resolveEpisodesForCurrentItem() {
      this.episodes = [];
      if (!this.currentItem || !isDesktopNodeAvailable()) return;
      const res = localMediaIndexService.resolveAnimeLocalMedia(this.plugin, this.currentItem);
      const vfs = Array.isArray(res?.videoFiles) ? res.videoFiles : [];
      this.episodes = vfs
        .filter((v) => v && v.path)
        .map((v, idx) => ({
          episode: Number.isFinite(Number(v.episode)) && Number(v.episode) > 0 ? Number(v.episode) : idx + 1,
          path: v.path,
          name: v.name || v.path.split(/[\\/]/).pop() || ""
        }))
        .sort((a, b) => a.episode - b.episode);

      if (this.episodes.length > 0) {
        let picked = null;
        if (this.selectedEpisode > 0) {
          picked = this.episodes.find((e) => e.episode === this.selectedEpisode) || null;
        }
        if (!picked && this.selectedVideoPath) {
          const norm = this.selectedVideoPath.replace(/\\/g, "/").toLowerCase();
          picked = this.episodes.find((e) => e.path.replace(/\\/g, "/").toLowerCase() === norm) || null;
        }
        if (!picked) {
          const nextEp = (Number(this.currentItem.watchedEpisodes) || 0) + 1;
          picked =
            this.episodes.find((e) => e.episode === nextEp) ||
            this.episodes.find((e) => e.episode === Number(this.currentItem.watchedEpisodes)) ||
            this.episodes[0];
        }
        if (picked) {
          this.selectedEpisode = picked.episode;
          this.selectedVideoPath = picked.path;
        }
      } else {
        this.selectedVideoPath = "";
      }
    }

    async loadCurrentEpisodeSubtitles(requestedSubIndex = null) {
      if (!this.selectedVideoPath || !isDesktopNodeAvailable()) {
        this.cues = [];
        this.tracks = [];
        this.sourceLabel = "尚未关联本地视频文件";
        this.render();
        return;
      }
      this.loading = true;
      this.errorText = "";
      this.selectedCueIds.clear();
      this.renderLimit = 180;
      this.render();
      try {
        const mh = require("./multi-hall-archive-service.js");
        const loaded = await mh.loadSubtitlesForVideoFile(this.plugin, this.selectedVideoPath, requestedSubIndex);
        this.cues = Array.isArray(loaded?.cues) ? loaded.cues : [];
        this.tracks = Array.isArray(loaded?.tracks) ? loaded.tracks : [];
        this.selectedTrackIndex = loaded?.selectedSubIndex ?? 0;
        this.sourceLabel = loaded?.sourceLabel || "";

        if (this.cues.length > 0 && this.currentItem) {
          upsertSubtitleIndexEntry(
            getSubtitleIndexCacheStore(this.plugin),
            {
              animeKey: localMediaIndexService.getAnimeBindingKey(this.currentItem),
              animeName: this.currentItem.name,
              episode: this.selectedEpisode || 1,
              videoPath: this.selectedVideoPath,
              sourceLabel: this.sourceLabel
            },
            this.cues
          );
          persistSubtitleIndexToDisk(this.plugin).catch(() => {});
        }
      } catch (err) {
        this.errorText = err?.message || "解析字幕失败";
        this.cues = [];
      } finally {
        this.loading = false;
        this.render();
      }
    }

    async pickManualSubtitleFile() {
      const picked = await pickNativeFilesOnDesktop({
        title: "选择本地字幕文件（.ass / .ssa / .srt / .vtt）",
        multi: false,
        extensions: ["ass", "ssa", "srt", "vtt"]
      });
      if (!picked || !picked[0]) return;
      const fsMod = tryRequireNode("fs");
      const pathMod = tryRequireNode("path");
      if (!fsMod) return;
      try {
        const buf = fsMod.readFileSync(picked[0]);
        const text = decodeSubtitleBufferAuto(buf);
        const ext = pathMod ? pathMod.extname(picked[0]).toLowerCase() : ".srt";
        const parsed = parseSubtitleTextForTimeline(text, ext);
        this.cues = parsed;
        this.sourceLabel = `手动载入：${pathMod ? pathMod.basename(picked[0]) : picked[0]}`;
        this.errorText = "";
        if (parsed.length > 0 && this.currentItem) {
          upsertSubtitleIndexEntry(
            getSubtitleIndexCacheStore(this.plugin),
            {
              animeKey: localMediaIndexService.getAnimeBindingKey(this.currentItem),
              animeName: this.currentItem.name,
              episode: this.selectedEpisode || 1,
              videoPath: this.selectedVideoPath,
              sourceLabel: this.sourceLabel
            },
            parsed
          );
          persistSubtitleIndexToDisk(this.plugin).catch(() => {});
        }
        this.render();
      } catch (err) {
        if (NoticeClass) new NoticeClass(`读取字幕失败：${err?.message || "文件无法解码"}`);
      }
    }

    async handleJumpToCue(rowCtx) {
      const targetItem = rowCtx.item || this.currentItem;
      const ep = Number(rowCtx.episode) || this.selectedEpisode || 1;
      const videoPath = rowCtx.videoPath || this.selectedVideoPath || "";
      const startSec = Math.max(0, Number(rowCtx.startSec) || 0);
      const ts = noteUtils.formatSecondsToTimestamp(startSec, false);

      // 若伴随播放器正播放同一集，优先零重启秒跳
      try {
        const companion = require("./media-companion-core.js");
        const active = companion.getActiveAnimeCompanionSession(this.plugin);
        const targetKey = targetItem ? localMediaIndexService.getAnimeBindingKey(targetItem) : rowCtx.animeKey;
        const sameAnime = active && targetKey && active.animeKey === targetKey;
        const sameEp = active && Number(active.episode) === ep;
        if (sameAnime && sameEp) {
          const seekRes = await companion.seekActiveCompanionPlayer(this.plugin, startSec);
          if (seekRes && seekRes.ok) {
            if (NoticeClass) new NoticeClass(`已秒跳至第 ${ep} 话 ${ts}`, 2200);
            return;
          }
        }
      } catch (_) {}

      try {
        const reviewSvc = require("./review-studio-service.js");
        if (reviewSvc && typeof reviewSvc.launchVideoAtEpisodeAndTimestamp === "function") {
          await reviewSvc.launchVideoAtEpisodeAndTimestamp(
            this.plugin,
            targetItem || { name: rowCtx.animeName || "动画", downloadPath: "" },
            {
              episode: ep,
              timestamp: ts,
              videoPath
            }
          );
          return;
        }
      } catch (_) {}

      if (videoPath) {
        noteUtils.openLocalPathSafely(videoPath);
      } else if (NoticeClass) {
        new NoticeClass("未找到该集的本地视频文件，无法空降播放");
      }
    }

    async handleExcerptToReview(rowCtx) {
      const targetItem = rowCtx.item || this.currentItem;
      if (!targetItem) {
        if (NoticeClass) new NoticeClass("未定位到对应番剧笔记，无法写入手札");
        return;
      }
      const ep = Math.max(1, Number(rowCtx.episode) || this.selectedEpisode || 1);
      const ts = noteUtils.formatSecondsToTimestamp(rowCtx.startSec || 0, false);
      const quoteLine = rowCtx.speaker ? `「${rowCtx.text}」——${rowCtx.speaker}` : `「${rowCtx.text}」`;

      let capturedImage = null;
      if (this.attachFrameOnExcerpt && (rowCtx.videoPath || this.selectedVideoPath)) {
        try {
          const companion = require("./media-companion-core.js");
          const shot = await companion.captureCleanAnimeFrame(this.plugin, {
            item: targetItem,
            episode: ep,
            videoPath: rowCtx.videoPath || this.selectedVideoPath,
            positionSec: Number(rowCtx.startSec) || 0
          });
          if (shot && shot.ok && shot.path) capturedImage = shot;
        } catch (_) {}
      }

      if (typeof this.opts.onExcerptToReview === "function") {
        this.opts.onExcerptToReview({
          episode: ep,
          timestamp: ts,
          text: quoteLine,
          speaker: rowCtx.speaker || "",
          image: capturedImage
        });
        if (NoticeClass) new NoticeClass(`已将第 ${ep} 话 ${ts} 台词填入手札创作栏`, 2600);
        return;
      }

      try {
        const reviewSvc = require("./review-studio-service.js");
        if (targetItem.file && typeof this.plugin.app?.vault?.read === "function") {
          const raw = await this.plugin.app.vault.read(targetItem.file);
          targetItem.reviews = noteUtils.parseNoteReviewsSection(raw);
        }
        const curList = Array.isArray(targetItem.reviews) ? targetItem.reviews : [];
        const scopeCode = `EP${String(ep).padStart(2, "0")}`;
        const newEntry = noteUtils.normalizeReviewEntry(
          {
            type: "quip",
            scopeCode,
            timestamp: ts,
            date: new Date().toISOString().slice(0, 10),
            text: quoteLine,
            images: capturedImage ? [{ path: capturedImage.path, isCover: true, noCover: false }] : [],
            coverImage: capturedImage ? capturedImage.path : ""
          },
          curList.length
        );
        await reviewSvc.saveAnimeReviewsToNote(
          this.plugin,
          targetItem,
          [...curList, newEntry],
          `已将《${targetItem.name}》${scopeCode} [${ts}] 台词摘入手札${capturedImage ? "（附净画帧截图）" : ""}`
        );
      } catch (err) {
        if (NoticeClass) new NoticeClass(`摘入手札失败：${err?.message || "请稍后重试"}`);
      }
    }

    async handleSaveOrPlayVoice(rowCtx, btnEl) {
      const cueKey = this.makeCueKey(rowCtx, rowCtx.episode, rowCtx.videoPath);
      const existing = this.findSavedVoiceForCue(rowCtx, rowCtx.episode, rowCtx.videoPath);

      if (existing) {
        if (this.playingCueKey === cueKey && this.playingAudio) {
          this.stopPreviewAudio();
          this.renderListOnly();
          return;
        }
        try {
          const mh = require("./multi-hall-archive-service.js");
          const disk = mh.resolveVoiceAudioDiskState(this.plugin, existing.audioPath);
          if (!disk.exists || !disk.playUrl) {
            if (NoticeClass) new NoticeClass("音频文件不存在或尚未同步到本机");
            return;
          }
          this.stopPreviewAudio();
          const audio = new Audio(disk.playUrl);
          this.playingAudio = audio;
          this.playingCueKey = cueKey;
          audio.onended = () => {
            this.playingCueKey = "";
            this.playingAudio = null;
            this.renderListOnly();
          };
          await audio.play();
          this.renderListOnly();
        } catch (err) {
          if (NoticeClass) new NoticeClass(`试听失败：${err?.message || "无法播放"}`);
        }
        return;
      }

      const videoPath = rowCtx.videoPath || this.selectedVideoPath;
      if (!videoPath || !isDesktopNodeAvailable()) {
        if (NoticeClass) new NoticeClass("需要关联本地视频文件后方可截取原声");
        return;
      }

      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = "截取中…";
      }
      try {
        const mh = require("./multi-hall-archive-service.js");
        const rec = await mh.sliceAudioFromVideoWithFfmpeg(this.plugin, {
          videoFilePath: videoPath,
          startSec: rowCtx.startSec,
          endSec: rowCtx.endSec,
          quoteText: rowCtx.text,
          characterName: rowCtx.speaker || "",
          animeTitle: rowCtx.animeName || this.currentItem?.name || "",
          episode: String(rowCtx.episode || this.selectedEpisode || 1)
        });
        this.syncExistingVoiceLookup();
        if (NoticeClass) new NoticeClass(`已截取原声存入「音声典藏」（${rec.durationSec}s）`, 3200);
        if (typeof this.opts.onVoiceSaved === "function") {
          this.opts.onVoiceSaved(rec);
        }
      } catch (err) {
        if (NoticeClass) new NoticeClass(`截取音声失败：${err?.message || "请检查 FFmpeg 配置"}`, 4800);
      } finally {
        this.renderListOnly();
      }
    }

    async handleExportFlashcards(rows, targetKind) {
      if (!Array.isArray(rows) || rows.length === 0) return;
      let okCount = 0;
      let lastErr = "";
      let lastPath = "";
      for (const r of rows) {
        if (targetKind === "anki") {
          const res = await exportCueToAnkiConnect(this.plugin, r);
          if (res.ok) okCount += 1;
          else lastErr = res.error || "Anki 推送失败";
        } else {
          const res = await exportCueToObsidianFlashcard(this.plugin, r);
          if (res.ok) {
            okCount += 1;
            lastPath = res.filePath || lastPath;
          } else {
            lastErr = res.error || "写入闪卡失败";
          }
        }
      }
      if (NoticeClass) {
        if (okCount > 0 && !lastErr) {
          new NoticeClass(
            targetKind === "anki"
              ? `已将 ${okCount} 张台词闪卡直推至本机 Anki`
              : `已写入 ${okCount} 张台词闪卡至 ${lastPath || "附件/台词闪卡"}`,
            3800
          );
        } else if (okCount > 0) {
          new NoticeClass(`成功 ${okCount} 张，部分失败：${lastErr}`, 4800);
        } else {
          new NoticeClass(lastErr || "制卡失败", 4800);
        }
      }
      this.selectedCueIds.clear();
      this.render();
    }

    getCurrentVisibleRows() {
      const q = String(this.keyword || "").trim().toLowerCase();
      if (this.scopeMode === "global") {
        const store = getSubtitleIndexCacheStore(this.plugin);
        if (!q) {
          // 展示最近缓存剧集的精选预览条目
          const preview = [];
          for (const ent of Array.from(store.values()).reverse()) {
            for (const c of (ent.cues || []).slice(0, 6)) {
              preview.push({
                animeKey: ent.animeKey,
                animeName: ent.animeName,
                episode: ent.episode,
                videoPath: ent.videoPath,
                startSec: c.startSec,
                endSec: c.endSec,
                timestamp: noteUtils.formatSecondsToTimestamp(c.startSec || 0, false),
                speaker: c.speaker || "",
                text: c.text || "",
                item: this.allVaultItems.find((it) => localMediaIndexService.getAnimeBindingKey(it) === ent.animeKey) || null
              });
              if (preview.length >= 60) return preview;
            }
          }
          return preview;
        }
        return searchCachedSubtitlesAcrossAnime(store, q, { limit: 160 }).map((h) =>
          Object.assign({}, h, {
            item: this.allVaultItems.find((it) => localMediaIndexService.getAnimeBindingKey(it) === h.animeKey) || null
          })
        );
      }

      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const ep = this.selectedEpisode || 1;
      const animeName = this.currentItem?.name || "当前番剧";
      const animeKey = this.currentItem ? localMediaIndexService.getAnimeBindingKey(this.currentItem) : "";

      return this.cues
        .filter((c) => {
          if (tokens.length === 0) return true;
          const hay = `${c.speaker || ""} ${c.text || ""}`.toLowerCase();
          return tokens.every((tk) => hay.includes(tk));
        })
        .map((c) => ({
          animeKey,
          animeName,
          episode: ep,
          videoPath: this.selectedVideoPath,
          startSec: Number(c.startSec) || 0,
          endSec: Number(c.endSec) || 0,
          timestamp: noteUtils.formatSecondsToTimestamp(c.startSec || 0, false),
          speaker: c.speaker || "",
          text: c.text || "",
          item: this.currentItem
        }));
    }

    render() {
      if (!this.shell) return;
      v07Core.clear(this.shell);
      const learnCfg = ensureSubtitleLearningSettings(this.plugin);
      const cacheCount = getSubtitleIndexCacheStore(this.plugin).size;

      // 1. 顶栏
      const header = this.shell.createDiv("bm11-sub-header");
      const headTop = header.createDiv("bm11-sub-head-top");
      const titleEl = headTop.createEl("h2", { cls: "bm11-sub-title" });
      titleEl.appendChild(subIcon("subtitles", 18));
      titleEl.createSpan({
        text:
          this.scopeMode === "global"
            ? "跨番台词检索与剧集台词单"
            : `《${this.currentItem?.name || "剧集"}》台词单`
      });

      const controls = headTop.createDiv("bm11-sub-controls");

      // 若未锁定特定作品或切回本集模式时支持选番
      if (this.allVaultItems.length > 0 && (!this.currentItem || this.opts.allowSwitchAnime)) {
        const animeSel = controls.createEl("select", { cls: "bm11-sub-select" });
        animeSel.createEl("option", { value: "", text: "选择已收录番剧…" });
        for (const it of this.allVaultItems.slice(0, 120)) {
          const k = localMediaIndexService.getAnimeBindingKey(it);
          const opt = animeSel.createEl("option", { value: k, text: it.name || "未命名" });
          if (this.currentItem && localMediaIndexService.getAnimeBindingKey(this.currentItem) === k) {
            opt.selected = true;
          }
        }
        animeSel.onchange = async () => {
          const picked = this.allVaultItems.find((it) => localMediaIndexService.getAnimeBindingKey(it) === animeSel.value) || null;
          if (!picked) return;
          this.currentItem = picked;
          this.scopeMode = "episode";
          this.selectedEpisode = 0;
          this.selectedVideoPath = "";
          this.resolveEpisodesForCurrentItem();
          await this.loadCurrentEpisodeSubtitles(null);
        };
      }

      // 集数切换下拉
      if (this.scopeMode === "episode" && this.episodes.length > 0) {
        const epSel = controls.createEl("select", { cls: "bm11-sub-select" });
        for (const epObj of this.episodes) {
          const opt = epSel.createEl("option", {
            value: String(epObj.episode),
            text: `EP${String(epObj.episode).padStart(2, "0")}`
          });
          if (epObj.episode === this.selectedEpisode) opt.selected = true;
        }
        epSel.onchange = async () => {
          const targetEp = Number(epSel.value);
          const found = this.episodes.find((e) => e.episode === targetEp);
          if (found) {
            this.selectedEpisode = found.episode;
            this.selectedVideoPath = found.path;
            await this.loadCurrentEpisodeSubtitles(null);
          }
        };
      }

      // 字幕轨道切换器
      if (this.scopeMode === "episode" && this.tracks.length > 0) {
        const trSel = controls.createEl("select", { cls: "bm11-sub-select" });
        for (const tr of this.tracks) {
          const val = String(tr.subIndex);
          const opt = trSel.createEl("option", {
            value: val,
            text: tr.displayLabel || `轨道 #${val}`
          });
          if (String(this.selectedTrackIndex) === val) opt.selected = true;
        }
        trSel.onchange = async () => {
          const rawVal = trSel.value;
          const nextIdx = rawVal.startsWith("ext:") ? rawVal : Number(rawVal);
          await this.loadCurrentEpisodeSubtitles(nextIdx);
        };
      }

      // 搜索行 + 本集/跨番切换
      const searchRow = header.createDiv("bm11-sub-search-row");
      const seg = searchRow.createDiv("bm11-sub-seg");
      const epModeBtn = seg.createEl("button", {
        cls: `bm11-sub-seg-btn ${this.scopeMode === "episode" ? "is-active" : ""}`,
        attr: { type: "button" },
        text: "本集台词"
      });
      epModeBtn.disabled = !this.currentItem;
      epModeBtn.onclick = () => {
        this.scopeMode = "episode";
        this.render();
      };
      const globalModeBtn = seg.createEl("button", {
        cls: `bm11-sub-seg-btn ${this.scopeMode === "global" ? "is-active" : ""}`,
        attr: { type: "button" },
        text: `跨番搜台词 (${cacheCount}集)`
      });
      globalModeBtn.onclick = () => {
        this.scopeMode = "global";
        this.render();
      };

      const searchWrap = searchRow.createDiv("bm11-sub-search-wrap");
      const searchInput = searchWrap.createEl("input", {
        type: "text",
        cls: "bm11-sub-search-input",
        placeholder:
          this.scopeMode === "global"
            ? "在所有已缓存剧集台词中搜索印象深刻的句子或说话人…"
            : "在本集台词中筛选关键词或角色名…",
        value: this.keyword
      });
      searchInput.oninput = () => {
        this.keyword = searchInput.value;
        this.renderLimit = 180;
        this.renderListOnly();
      };

      if (this.scopeMode === "episode" && isDesktopNodeAvailable()) {
        const loadExtBtn = searchRow.createEl("button", {
          cls: "bm11-sbtn",
          attr: { type: "button", title: "手动选择本地 .ass / .srt / .vtt 外挂字幕" }
        });
        loadExtBtn.appendChild(subIcon("folder", 13));
        loadExtBtn.createSpan({ text: "载入本地字幕…" });
        loadExtBtn.onclick = () => this.pickManualSubtitleFile();
      }

      // 2. 元信息条
      const metaBar = this.shell.createDiv("bm11-sub-meta-bar");
      this.metaStatusEl = metaBar.createSpan({
        text:
          this.scopeMode === "global"
            ? `已缓存 ${cacheCount} 集字幕索引（每浏览一集自动记入索引）`
            : `${this.sourceLabel || "等待加载字幕"} · 共 ${this.cues.length} 条对白`
      });

      if (isDesktopNodeAvailable()) {
        const frameOpt = metaBar.createEl("label", { cls: "bm11-sub-check-opt" });
        const frameChk = frameOpt.createEl("input", { type: "checkbox" });
        frameChk.checked = this.attachFrameOnExcerpt;
        frameChk.onchange = () => {
          this.attachFrameOnExcerpt = frameChk.checked;
        };
        frameOpt.createSpan({ text: "摘入手札时顺带截取净画帧" });
      }

      // 3. 主体台词列表
      this.listHost = this.shell.createDiv("bm11-sub-body");
      this.renderListOnly();

      // 4. 按需学习制卡批量条（仅当 subtitleLearning.enabled === true 且选中了多条时显示）
      if (learnCfg.enabled) {
        this.batchBarHost = this.shell.createDiv("bm11-sub-batch-bar");
        this.renderBatchBarOnly();
      } else {
        this.batchBarHost = null;
      }
    }

    renderBatchBarOnly() {
      if (!this.batchBarHost) return;
      v07Core.clear(this.batchBarHost);
      const learnCfg = ensureSubtitleLearningSettings(this.plugin);
      const count = this.selectedCueIds.size;
      const left = this.batchBarHost.createDiv({
        attr: { style: "display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--bm7-ink-2);" }
      });
      left.appendChild(subIcon("cards", 14));
      left.createSpan({
        text:
          count > 0
            ? `已勾选 ${count} 句台词准备制卡（牌组：${learnCfg.ankiDeckName}）`
            : `台词制卡扩展已开启 · 可直接点击单行「制卡」或勾选多句批量导出`
      });

      const right = this.batchBarHost.createDiv({ attr: { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap;" } });
      if (count > 0) {
        const rows = this.getCurrentVisibleRows().filter((r) => this.selectedCueIds.has(this.makeCueKey(r, r.episode, r.videoPath)));
        const mdBtn = right.createEl("button", { cls: "bm11-sbtn is-primary", attr: { type: "button" } });
        mdBtn.appendChild(subIcon("note", 13));
        mdBtn.createSpan({ text: `导出 Obsidian 闪卡 (${rows.length})` });
        mdBtn.onclick = () => this.handleExportFlashcards(rows, "obsidian");

        const ankiBtn = right.createEl("button", { cls: "bm11-sbtn is-gold", attr: { type: "button" } });
        ankiBtn.appendChild(subIcon("cards", 13));
        ankiBtn.createSpan({ text: `直推 Anki (${rows.length})` });
        ankiBtn.onclick = () => this.handleExportFlashcards(rows, "anki");
      }
    }

    renderListOnly() {
      if (!this.listHost) return;
      v07Core.clear(this.listHost);
      const learnCfg = ensureSubtitleLearningSettings(this.plugin);

      if (this.loading) {
        const box = this.listHost.createDiv("bm11-sub-state-box");
        box.appendChild(subIcon("refresh", 26));
        box.createDiv({ cls: "bm11-sub-state-title", text: "正在解析该集软字幕轨道…" });
        box.createDiv({ text: "优先匹配同目录外挂字幕，若为内嵌 MKV 字幕将自动提取简体中文轨。" });
        return;
      }

      if (this.errorText) {
        const box = this.listHost.createDiv("bm11-sub-state-box");
        box.appendChild(subIcon("alert", 26));
        box.createDiv({ cls: "bm11-sub-state-title", text: "字幕加载遇到问题" });
        box.createDiv({ text: this.errorText });
        const retryBtn = box.createEl("button", { cls: "bm11-sbtn is-primary", attr: { type: "button" }, text: "重新加载" });
        retryBtn.onclick = () => this.loadCurrentEpisodeSubtitles(null);
        return;
      }

      const rows = this.getCurrentVisibleRows();
      if (rows.length === 0) {
        const box = this.listHost.createDiv("bm11-sub-state-box");
        if (this.keyword) {
          box.appendChild(subIcon("search", 24));
          box.createDiv({ cls: "bm11-sub-state-title", text: `未找到包含「${this.keyword}」的台词` });
          box.createDiv({
            text:
              this.scopeMode === "global"
                ? "试试切换回本集加载更多剧集字幕，或换个关键词搜索。"
                : "换一个短词试试，或点击下方按钮清空关键词。"
          });
          const clrBtn = box.createEl("button", { cls: "bm11-sbtn is-primary", attr: { type: "button" }, text: "清空搜索关键词" });
          clrBtn.onclick = () => {
            this.keyword = "";
            this.render();
          };
        } else if (this.scopeMode === "global") {
          box.appendChild(subIcon("subtitles", 24));
          box.createDiv({ cls: "bm11-sub-state-title", text: "尚未建立跨番台词缓存" });
          box.createDiv({ text: "在任意已关联本地视频的番剧中打开过一次剧集台词单后，即可在此跨番搜出任意一句台词出自第几集。" });
        } else {
          box.appendChild(subIcon("subtitles", 24));
          box.createDiv({ cls: "bm11-sub-state-title", text: "未检测到外挂或内嵌软字幕" });
          box.createDiv({
            text: this.sourceLabel || "该集可能为硬字幕压制或尚未关联外挂字幕，您可以手动指定一份本地 .ass / .srt 字幕文件。"
          });
          if (isDesktopNodeAvailable()) {
            const pickBtn = box.createEl("button", { cls: "bm11-sbtn is-primary", attr: { type: "button" } });
            pickBtn.appendChild(subIcon("folder", 14));
            pickBtn.createSpan({ text: "手动选择本地 .ass / .srt 字幕文件" });
            pickBtn.onclick = () => this.pickManualSubtitleFile();
          }
        }
        return;
      }

      if (this.metaStatusEl && this.scopeMode === "episode") {
        this.metaStatusEl.textContent = `${this.sourceLabel || "软字幕"} · 显示 ${rows.length} / ${this.cues.length} 条对白`;
      }

      const slice = rows.slice(0, this.renderLimit);
      for (const rowCtx of slice) {
        const cueKey = this.makeCueKey(rowCtx, rowCtx.episode, rowCtx.videoPath);
        const isChecked = this.selectedCueIds.has(cueKey);
        const savedVoice = this.findSavedVoiceForCue(rowCtx, rowCtx.episode, rowCtx.videoPath);
        const isPlayingThis = this.playingCueKey === cueKey;

        const rowEl = this.listHost.createDiv(`bm11-sub-row ${isChecked ? "is-selected" : ""}`);

        // 左列：时间码 + 说话人
        const tCol = rowEl.createDiv("bm11-sub-timecol");
        const topMeta = tCol.createDiv({ attr: { style: "display:flex;align-items:center;gap:6px;" } });
        if (learnCfg.enabled) {
          const chk = topMeta.createEl("input", { type: "checkbox" });
          chk.checked = isChecked;
          chk.title = "勾选加入批量制卡";
          chk.onchange = () => {
            if (chk.checked) this.selectedCueIds.add(cueKey);
            else this.selectedCueIds.delete(cueKey);
            rowEl.classList.toggle("is-selected", chk.checked);
            this.renderBatchBarOnly();
          };
        }
        topMeta.createSpan({ cls: "bm11-sub-time", text: rowCtx.timestamp });
        if (rowCtx.speaker) {
          tCol.createSpan({ cls: "bm11-sub-speaker", text: rowCtx.speaker, title: rowCtx.speaker });
        }

        // 中列：跨番出处 + 台词正文（高亮）
        const textCol = rowEl.createDiv("bm11-sub-textcol");
        if (this.scopeMode === "global") {
          textCol.createDiv({
            cls: "bm11-sub-origin",
            text: `《${rowCtx.animeName}》 EP${String(rowCtx.episode).padStart(2, "0")}`
          });
        }
        const lineEl = textCol.createDiv("bm11-sub-line");
        appendHighlightedText(lineEl, rowCtx.text, this.keyword);

        // 右列：三位一体行操作（▶ 空降 / ✎ 摘入手札 / ♪ 存入音声）+ 条件显示「制卡」
        const acts = rowEl.createDiv("bm11-sub-actions");

        const jumpBtn = acts.createEl("button", {
          cls: "bm11-sbtn",
          attr: { type: "button", title: "空降播放至该句时间码（同集伴随播放时零重启秒跳）" }
        });
        jumpBtn.appendChild(subIcon("play", 12));
        jumpBtn.createSpan({ text: "空降" });
        jumpBtn.onclick = () => this.handleJumpToCue(rowCtx);

        const excerptBtn = acts.createEl("button", {
          cls: "bm11-sbtn",
          attr: { type: "button", title: "摘录本句台词连同集数与时间码写入观片手札" }
        });
        excerptBtn.appendChild(subIcon("pen", 12));
        excerptBtn.createSpan({ text: "摘入手札" });
        excerptBtn.onclick = () => this.handleExcerptToReview(rowCtx);

        const voiceBtn = acts.createEl("button", {
          cls: `bm11-sbtn ${savedVoice ? "is-ok" : ""}`,
          attr: {
            type: "button",
            title: savedVoice ? "点击试听已存入音声典藏的本句原声" : "使用 FFmpeg 截取该句原声 MP3 存入音声典藏"
          }
        });
        voiceBtn.appendChild(subIcon(savedVoice ? (isPlayingThis ? "pause" : "play") : "music", 12));
        voiceBtn.createSpan({
          text: savedVoice ? (isPlayingThis ? "停止试听" : "试听已存音声") : "存入音声"
        });
        voiceBtn.onclick = () => this.handleSaveOrPlayVoice(rowCtx, voiceBtn);

        // 仅在 subtitleLearning.enabled === true 时展示制卡按钮
        if (learnCfg.enabled) {
          const cardBtn = acts.createEl("button", {
            cls: "bm11-sbtn is-gold",
            attr: { type: "button", title: "导出为 Obsidian 闪卡或直推本机 AnkiConnect" }
          });
          cardBtn.appendChild(subIcon("cards", 12));
          cardBtn.createSpan({ text: "制卡" });
          cardBtn.onclick = (ev) => {
            ev.stopPropagation();
            v07Core.popover(
              cardBtn,
              (box, close) => {
                const mk = (icoName, label, fn) => {
                  const b = box.createEl("button", { cls: "bm7-menu-item", attr: { type: "button" } });
                  b.appendChild(subIcon(icoName, 14));
                  b.createSpan({ text: label });
                  b.onclick = async () => {
                    close();
                    await fn();
                  };
                };
                mk("note", "导出 Obsidian Markdown 闪卡", () => this.handleExportFlashcards([rowCtx], "obsidian"));
                mk("cards", `直推本机 Anki（${learnCfg.ankiDeckName}）`, () => this.handleExportFlashcards([rowCtx], "anki"));
              },
              { width: 248, alignRight: true, title: "制作台词学习闪卡" }
            );
          };
        }
      }

      if (rows.length > slice.length) {
        const moreWrap = this.listHost.createDiv({ attr: { style: "display:flex;justify-content:center;padding:8px 0;" } });
        const moreBtn = moreWrap.createEl("button", {
          cls: "bm11-sbtn",
          attr: { type: "button" },
          text: `继续加载剩余 ${rows.length - slice.length} 条台词`
        });
        moreBtn.onclick = () => {
          this.renderLimit += 200;
          this.renderListOnly();
        };
      }
    }
  }

  const modal = new EpisodeSubtitleTimelineModal(plugin.app);
  modal.open();
  return modal;
}

module.exports = {
  DEFAULT_SUBTITLE_LEARNING_SETTINGS,
  ensureSubtitleLearningSettings,
  decodeSubtitleBufferAuto,
  parseSubtitleTextForTimeline,
  getSubtitleIndexCacheStore,
  makeSubtitleCacheKey,
  upsertSubtitleIndexEntry,
  hydrateSubtitleIndexFromDisk,
  persistSubtitleIndexToDisk,
  searchCachedSubtitlesAcrossAnime,
  buildObsidianFlashcardMarkdown,
  buildAnkiConnectRequestPayload,
  buildAnkiConnectAddNotePayload,
  invokeAnkiConnect,
  testAnkiConnectConnection,
  exportCueToObsidianFlashcard,
  exportCueToAnkiConnect,
  openEpisodeSubtitleTimelineModal
};
