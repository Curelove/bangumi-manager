/**
 * 统一媒体伴随内核（v0.9.10「伴随之章」）
 * -------------------------------------------------------------------------
 * 职责：
 * 1. 外置播放器进度感知：PotPlayer Win32 消息查询（经 bm-game-watcher v2.1.0）与 MPV / IINA 命名管道 IPC 秒级直连，
 *    以及弹弹play / VLC / MPC 等播放器的剧集级诚实识别（Tier A exact_ms vs Tier B episode_only，绝不伪造 00:00 假进度）。
 * 2. 防快进误判（Anti-Scrubbing Guard）：仅在 playing 态且相邻轮询增量合理时累计真实观看秒数，
 *    拖动进度条直跳片尾绝不误判为看完；达标后按策略触发 4.5 秒无焦点微光确认条或可撤回静默 +1。
 * 3. 断点记忆（resumePositions）：按 <animeKey>::ep::<epNum> 滚动保留最近 300 条，片头 <15s、片尾 >=95% 或标为已看自动清理。
 * 4. 实时字幕 3 行快摘缓存 + MPV IPC / FFmpeg 净画帧截取 + 展开自动暂停/收起自动恢复播放。
 *
 * 跨端约束：严禁裸调 Node 内置模块，统一经 ./platform-env.js 惰性安全获取；移动端自动只读安全降级。
 */

const { Notice } = require("obsidian");
const {
  tryRequireNode,
  isDesktopNodeAvailable,
  isMobileEnv,
  toSafeFileUrl,
  normalizeUnicodeNfc
} = require("./platform-env.js");
const noteUtils = require("./note-utils.js");
const localMediaIndexService = require("./local-media-index-service.js");

const MAX_RESUME_ENTRIES = 300;
const COMPANION_POLL_MS = 3500;
const RESUME_MIN_SEC = 15;
const RESUME_CLEAR_PCT = 0.95;
const RESUME_SAVE_DELTA_SEC = 15;
const SUBTITLE_CACHE_MAX = 6;

const DEFAULT_ANIME_COMPANION_SETTINGS = {
  enabled: true,
  autoDetectExternalPlayer: true,
  pauseOnCapsuleExpand: true,
  completionPolicy: "glow_confirm", // "glow_confirm" | "silent_auto" | "off"
  completionThresholdPct: 85, // 75..95
  resumePositions: {}
};

function clampNumber(val, lo, hi, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function pruneResumePositions(mapObj) {
  if (!mapObj || typeof mapObj !== "object" || Array.isArray(mapObj)) return {};
  const entries = Object.entries(mapObj).filter(([k, v]) => k && v && typeof v === "object" && Number(v.positionSec) >= RESUME_MIN_SEC);
  if (entries.length <= MAX_RESUME_ENTRIES) {
    const out = {};
    for (const [k, v] of entries) out[k] = v;
    return out;
  }
  entries.sort((a, b) => (Number(b[1].updatedAtMs) || 0) - (Number(a[1].updatedAtMs) || 0));
  const out = {};
  for (const [k, v] of entries.slice(0, MAX_RESUME_ENTRIES)) {
    out[k] = v;
  }
  return out;
}

function ensureAnimeCompanionSettings(plugin) {
  if (!plugin || !plugin.settings) {
    return Object.assign({}, DEFAULT_ANIME_COMPANION_SETTINGS, { resumePositions: {} });
  }
  const raw =
    plugin.settings.animeCompanion && typeof plugin.settings.animeCompanion === "object"
      ? plugin.settings.animeCompanion
      : {};
  const policy =
    raw.completionPolicy === "silent_auto" || raw.completionPolicy === "off"
      ? raw.completionPolicy
      : "glow_confirm";
  const norm = {
    enabled: raw.enabled !== false,
    autoDetectExternalPlayer: raw.autoDetectExternalPlayer !== false,
    pauseOnCapsuleExpand: raw.pauseOnCapsuleExpand !== false,
    completionPolicy: policy,
    completionThresholdPct: Math.round(
      clampNumber(raw.completionThresholdPct, 75, 95, DEFAULT_ANIME_COMPANION_SETTINGS.completionThresholdPct)
    ),
    resumePositions: pruneResumePositions(raw.resumePositions)
  };
  plugin.settings.animeCompanion = norm;
  return norm;
}

/* ==================== 断点记忆（resumePositions） ==================== */

function getAnimeCompanionKey(itemOrKey) {
  if (!itemOrKey) return "";
  if (typeof itemOrKey === "string") return itemOrKey.trim();
  if (typeof localMediaIndexService.getAnimeBindingKey === "function") {
    const k = localMediaIndexService.getAnimeBindingKey(itemOrKey);
    if (k) return k;
  }
  const sid = String(itemOrKey.subjectId || "").trim();
  if (sid) return `bgm:${sid}`;
  const notePath = String(itemOrKey.file?.path || itemOrKey.path || "").trim().replace(/\\/g, "/");
  if (notePath) return `note:${notePath}`;
  const title = normalizeUnicodeNfc(String(itemOrKey.name || "")).trim().toLowerCase();
  return title ? `title:${title}` : "";
}

function makeResumeKey(animeKey, epNum) {
  const k = String(animeKey || "").trim();
  const ep = Math.max(1, parseInt(epNum, 10) || 1);
  return k ? `${k}::ep::${ep}` : "";
}

function getResumePosition(plugin, itemOrKey, epNum) {
  if (!plugin || !itemOrKey) return null;
  const cfg = ensureAnimeCompanionSettings(plugin);
  const ep = parseInt(epNum, 10);
  if (!Number.isFinite(ep) || ep < 1) return null;

  const candidateKeys = [];
  if (typeof itemOrKey === "string") {
    candidateKeys.push(itemOrKey.trim());
  } else {
    const primary = getAnimeCompanionKey(itemOrKey);
    if (primary) candidateKeys.push(primary);
    const notePath = String(itemOrKey.file?.path || itemOrKey.path || "").trim().replace(/\\/g, "/");
    if (notePath) candidateKeys.push(`note:${notePath}`);
    const title = normalizeUnicodeNfc(String(itemOrKey.name || "")).trim().toLowerCase();
    if (title) candidateKeys.push(`title:${title}`);
  }

  for (const ak of candidateKeys) {
    const rk = makeResumeKey(ak, ep);
    const rec = rk ? cfg.resumePositions[rk] : null;
    if (!rec || typeof rec !== "object") continue;
    const pos = Math.floor(Number(rec.positionSec) || 0);
    const dur = Math.floor(Number(rec.durationSec) || 0);
    if (pos < RESUME_MIN_SEC) continue;
    if (dur > 0 && pos / dur >= RESUME_CLEAR_PCT) continue;
    return Object.assign({}, rec, {
      positionSec: pos,
      durationSec: dur,
      episode: ep,
      formattedTime: noteUtils.formatSecondsToTimestamp(pos, false)
    });
  }
  return null;
}

function saveResumePosition(plugin, entry, opts = {}) {
  if (!plugin || !entry) return { action: "noop" };
  const cfg = ensureAnimeCompanionSettings(plugin);
  const animeKey = getAnimeCompanionKey(entry.animeKey || entry.item);
  const ep = parseInt(entry.episode, 10);
  if (!animeKey || !Number.isFinite(ep) || ep < 1) return { action: "noop" };

  const rk = makeResumeKey(animeKey, ep);
  const posSec = Math.max(0, Math.floor(Number(entry.positionSec) || 0));
  const durSec = Math.max(0, Math.floor(Number(entry.durationSec) || 0));

  // 片头 <15s 或片尾 >=95% 自动清除，避免残留脏断点
  if (posSec < RESUME_MIN_SEC || (durSec > 0 && posSec / durSec >= RESUME_CLEAR_PCT)) {
    const existed = Boolean(cfg.resumePositions[rk]);
    if (existed) {
      delete cfg.resumePositions[rk];
      if (!opts.deferSave && typeof plugin.saveSettings === "function") {
        plugin.saveSettings().catch(() => {});
      }
      return { action: "cleared", key: rk };
    }
    return { action: "skipped_boundary", key: rk };
  }

  cfg.resumePositions[rk] = {
    animeKey,
    animeName: String(entry.animeName || entry.item?.name || ""),
    episode: ep,
    videoPath: String(entry.videoPath || ""),
    positionSec: posSec,
    durationSec: durSec,
    updatedAtMs: Number(entry.updatedAtMs) || Date.now()
  };
  cfg.resumePositions = pruneResumePositions(cfg.resumePositions);

  if (!opts.deferSave && typeof plugin.saveSettings === "function") {
    plugin.saveSettings().catch(() => {});
  }
  return {
    action: "saved",
    key: rk,
    formattedTime: noteUtils.formatSecondsToTimestamp(posSec, false)
  };
}

function clearResumePosition(plugin, itemOrKey, epNum, opts = {}) {
  if (!plugin || !itemOrKey) return false;
  const cfg = ensureAnimeCompanionSettings(plugin);
  const ep = parseInt(epNum, 10);
  if (!Number.isFinite(ep) || ep < 1) return false;

  let removed = false;
  const keys = [];
  if (typeof itemOrKey === "string") {
    keys.push(itemOrKey.trim());
  } else {
    const primary = getAnimeCompanionKey(itemOrKey);
    if (primary) keys.push(primary);
    const notePath = String(itemOrKey.file?.path || itemOrKey.path || "").trim().replace(/\\/g, "/");
    if (notePath) keys.push(`note:${notePath}`);
    const title = normalizeUnicodeNfc(String(itemOrKey.name || "")).trim().toLowerCase();
    if (title) keys.push(`title:${title}`);
  }
  for (const ak of keys) {
    const rk = makeResumeKey(ak, ep);
    if (rk && cfg.resumePositions[rk]) {
      delete cfg.resumePositions[rk];
      removed = true;
    }
  }
  if (removed && !opts.deferSave && typeof plugin.saveSettings === "function") {
    plugin.saveSettings().catch(() => {});
  }
  return removed;
}

function clearCompletedResumePositions(plugin, itemOrKey, watchedUpToEp, opts = {}) {
  if (!plugin || !itemOrKey) return 0;
  const cfg = ensureAnimeCompanionSettings(plugin);
  const upTo = parseInt(watchedUpToEp, 10);
  if (!Number.isFinite(upTo) || upTo < 1) return 0;
  const animeKey = getAnimeCompanionKey(itemOrKey);
  if (!animeKey) return 0;

  let count = 0;
  for (const [rk, rec] of Object.entries(cfg.resumePositions)) {
    if (!rec) continue;
    const sameAnime = rec.animeKey === animeKey || rk.startsWith(`${animeKey}::ep::`);
    if (sameAnime && Number(rec.episode) > 0 && Number(rec.episode) <= upTo) {
      delete cfg.resumePositions[rk];
      count += 1;
    }
  }
  if (count > 0 && !opts.deferSave && typeof plugin.saveSettings === "function") {
    plugin.saveSettings().catch(() => {});
  }
  return count;
}

/* ==================== 播放器标题清洗与番剧集数匹配 ==================== */

function stripPlayerWindowTitleSuffix(rawTitle) {
  let s = normalizeUnicodeNfc(String(rawTitle || "")).trim();
  if (!s) return "";
  // 去掉开头播放图标或状态前缀
  s = s.replace(/^(?:▶|►|⏸|■|\[播放中\]|\[暂停\]|\(Paused\))\s*/i, "").trim();
  // 去掉常见外置播放器窗口后缀
  const suffixPatterns = [
    /\s*[-–—|]\s*(?:Daum\s+)?PotPlayer(?:\s*(?:Mini)?(?:64|32)?)?(?:\s*\[[^\]]*\])?\s*$/i,
    /\s*[-–—|]\s*mpv(?:\s+media\s+player)?\s*$/i,
    /\s*[-–—|]\s*IINA\s*$/i,
    /\s*[-–—|]\s*VLC\s+media\s+player\s*$/i,
    /\s*[-–—|]\s*弹弹play(?:\s*播放器|\s*概念版)?(?:\s*v[\d.]+)?\s*$/i,
    /\s*[-–—|]\s*DanDanPlay(?:\s*Player)?\s*$/i,
    /\s*[-–—|]\s*(?:MPC-HC|MPC-BE|Media\s+Player\s+Classic)(?:\s*x(?:64|86))?\s*$/i,
    /\s*\((?:Paused|已暂停|正在播放)\)\s*$/i
  ];
  let prev = "";
  while (prev !== s) {
    prev = s;
    for (const re of suffixPatterns) {
      s = s.replace(re, "").trim();
    }
  }
  // 剥离开头残留播放列表编号如 "1. "（保留类似 "86 -不存在的战区-" 的作品名数字）
  s = s.replace(/^\[\d+\/\d+\]\s*/, "").trim();
  return s;
}

function normalizeMatchText(str) {
  return normalizeUnicodeNfc(String(str || ""))
    .toLowerCase()
    .replace(/\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts)$/i, "")
    .replace(/【[^】]*】/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*(?:1080|720|2160|4k|hevc|x264|x265|aac|flac|webrip|bdrip|chs|cht|jp|sc|tc)[^)]*\)/gi, " ")
    .replace(/(?:第\s*\d{1,3}\s*[话集話]|(?:S\d{1,2})?E[P]?\s*\d{1,3}|-\s*\d{1,3}(?:v\d+)?(?=\s|$))/gi, " ")
    .replace(/[《》「」『』\[\]()（）【】·・:：\-—_.,!?！？~～/\\|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripFileExtension(name) {
  return String(name || "").replace(/\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts)$/i, "").trim();
}

function normCompareFsPath(p) {
  return normalizeUnicodeNfc(String(p || ""))
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function extractFileBaseName(rawPathOrTitle) {
  const clean = String(rawPathOrTitle || "").trim().replace(/\\/g, "/");
  if (!clean) return "";
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function classifyPlayerSamplePrecision(sample) {
  if (!sample || typeof sample !== "object") return "episode_only";
  const prec = String(sample.precision || "").toLowerCase();
  const durMs = Number(sample.durationMs) || 0;
  if (prec === "exact_ms" && durMs > 0) {
    return "exact_ms";
  }
  return "episode_only";
}

function computeTitleSimilarity(cleanTitleNorm, animeCandidateNorm) {
  if (!cleanTitleNorm || !animeCandidateNorm) return 0;
  if (cleanTitleNorm === animeCandidateNorm) return 1;
  const compactA = cleanTitleNorm.replace(/\s+/g, "");
  const compactB = animeCandidateNorm.replace(/\s+/g, "");
  if (!compactA || !compactB) return 0;
  if (compactA === compactB) return 0.98;
  if (compactB.length >= 2 && compactA.includes(compactB)) {
    const ratio = compactB.length / Math.max(compactA.length, 1);
    return Math.min(0.95, 0.76 + ratio * 0.19);
  }
  if (compactA.length >= 3 && compactB.includes(compactA)) {
    const ratio = compactA.length / Math.max(compactB.length, 1);
    return ratio >= 0.45 ? 0.72 + ratio * 0.18 : 0;
  }
  // Token overlap fallback for Romanized / English titles
  const toksA = new Set(cleanTitleNorm.split(" ").filter((t) => t.length >= 2));
  const toksB = animeCandidateNorm.split(" ").filter((t) => t.length >= 2);
  if (toksB.length >= 2) {
    let hit = 0;
    for (const t of toksB) {
      if (toksA.has(t)) hit += 1;
    }
    const cov = hit / toksB.length;
    if (cov >= 0.75) return 0.72 + cov * 0.15;
  }
  return 0;
}

function matchPlayerSampleToVaultAnime(plugin, sample, vaultItems = [], recentLaunchHint = null) {
  if (!sample || typeof sample !== "object") return null;
  const effectiveHint = recentLaunchHint || (plugin && plugin._bmMediaCompanionRuntime ? plugin._bmMediaCompanionRuntime.recentLaunchHint : null);
  const list = Array.isArray(vaultItems) ? vaultItems.filter((it) => it && !it.isSamplePreviewItem) : [];
  const rawTitle = String(sample.title || "").trim();
  const cleanedTitle = stripPlayerWindowTitleSuffix(rawTitle);
  const sampleVideoPath = String(sample.videoPath || "").trim();
  const samplePathNorm = normCompareFsPath(sampleVideoPath);
  const sampleBaseName = extractFileBaseName(sampleVideoPath || cleanedTitle);
  const sampleStemLower = stripFileExtension(sampleBaseName).toLowerCase();
  const cleanedTitleLower = cleanedTitle.toLowerCase();
  const cleanedStemLower = stripFileExtension(cleanedTitle).toLowerCase();
  const nowMs = Date.now();

  // 优先级 1：匹配馆内刚启动的 recentLaunchHint（核对 IPC / 路径 / 文件名 / 作品名）
  if (effectiveHint && effectiveHint.item) {
    const ageMs = nowMs - (Number(effectiveHint.startedAtMs) || 0);
    if (ageMs >= -5000 && ageMs <= 6 * 3600 * 1000) {
      const hintPathNorm = normCompareFsPath(effectiveHint.videoPath || "");
      const hintBaseLower = extractFileBaseName(effectiveHint.videoPath || effectiveHint.fileName || "").toLowerCase();
      const hintStemLower = stripFileExtension(hintBaseLower).toLowerCase();
      const sameIpc = Boolean(sample.ipcPath && effectiveHint.ipcPath && sample.ipcPath === effectiveHint.ipcPath);
      const samePath = Boolean(samplePathNorm && hintPathNorm && samplePathNorm === hintPathNorm);
      const sameFile = Boolean(
        hintStemLower &&
          hintStemLower.length >= 3 &&
          (cleanedStemLower === hintStemLower ||
            sampleStemLower === hintStemLower ||
            cleanedTitleLower.includes(hintStemLower))
      );
      const samePlayerKind =
        !sample.playerKind ||
        !effectiveHint.playerKind ||
        effectiveHint.playerKind === "system" ||
        sample.playerKind === effectiveHint.playerKind;
      const hintNameNorm = normalizeMatchText(effectiveHint.item.name || "");
      const cleanedNorm = normalizeMatchText(cleanedTitle);
      const titleMatchHint = Boolean(samePlayerKind && hintNameNorm && computeTitleSimilarity(cleanedNorm, hintNameNorm) >= 0.74);

      if (sameIpc || samePath || sameFile || (titleMatchHint && ageMs < 90 * 60 * 1000)) {
        // 如果窗口标题已切换到下一集，同步解析当前真实集数
        const titleMeta = cleanedTitle ? noteUtils.parseVideoEpisodeMeta(cleanedTitle) : null;
        const parsedEp =
          titleMeta && !titleMeta.isExtra && Number.isFinite(Number(titleMeta.episode)) && Number(titleMeta.episode) > 0
            ? Number(titleMeta.episode)
            : Number(effectiveHint.episode) || Math.max(1, (Number(effectiveHint.item.watchedEpisodes) || 0) + 1);
        const liveItem =
          list.find((it) => getAnimeCompanionKey(it) === getAnimeCompanionKey(effectiveHint.item)) ||
          effectiveHint.item;
        let resolvedVideoPath = sampleVideoPath || effectiveHint.videoPath || "";
        if (parsedEp !== Number(effectiveHint.episode) && plugin && isDesktopNodeAvailable()) {
          try {
            const loc = localMediaIndexService.resolveAnimeLocalMedia(plugin, liveItem);
            const epMatch = (loc?.videoFiles || []).find((vf) => Number(vf.episode) === parsedEp);
            if (epMatch && epMatch.path) resolvedVideoPath = epMatch.path;
          } catch (_) {}
        }
        return {
          item: liveItem,
          animeKey: getAnimeCompanionKey(liveItem),
          episode: parsedEp,
          videoPath: resolvedVideoPath,
          cleanedTitle,
          matchedBy: "launch_hint",
          precision: classifyPlayerSamplePrecision(sample)
        };
      }
    }
  }

  if (list.length === 0) return null;

  // 优先级 2A：对照 localMediaIndexService 已绑定视频文件（绝对路径或文件名精准匹配）
  const canInspectLocal = Boolean(plugin && typeof localMediaIndexService.resolveAnimeLocalMedia === "function");
  if (samplePathNorm || cleanedStemLower) {
    for (const item of list) {
      let localFiles = Array.isArray(item._mockLocalVideoFiles) ? item._mockLocalVideoFiles : null;
      if (!localFiles && canInspectLocal && isDesktopNodeAvailable()) {
        try {
          const loc = localMediaIndexService.resolveAnimeLocalMedia(plugin, item);
          if (loc && Array.isArray(loc.videoFiles) && loc.videoFiles.length > 0) {
            localFiles = loc.videoFiles;
          }
        } catch (_) {}
      }
      if (!Array.isArray(localFiles) || localFiles.length === 0) continue;

      for (const vf of localFiles) {
        if (!vf) continue;
        const vfPathNorm = normCompareFsPath(vf.path || "");
        const vfName = String(vf.name || extractFileBaseName(vf.path || "")).trim();
        const vfNameLower = vfName.toLowerCase();
        const vfStemLower = stripFileExtension(vfName).toLowerCase();

        const hitByPath = Boolean(samplePathNorm && vfPathNorm && samplePathNorm === vfPathNorm);
        const hitByExactName = Boolean(
          vfStemLower &&
            vfStemLower.length >= 3 &&
            (cleanedTitleLower === vfNameLower ||
              cleanedStemLower === vfStemLower ||
              sampleStemLower === vfStemLower ||
              (cleanedTitleLower.length >= vfStemLower.length && cleanedTitleLower.includes(vfStemLower)))
        );

        if (hitByPath || hitByExactName) {
          const epMeta = noteUtils.parseVideoEpisodeMeta(vfName || cleanedTitle);
          const ep =
            Number(vf.episode) > 0
              ? Number(vf.episode)
              : epMeta && Number(epMeta.episode) > 0
              ? Number(epMeta.episode)
              : Math.max(1, (Number(item.watchedEpisodes) || 0) + 1);
          return {
            item,
            animeKey: getAnimeCompanionKey(item),
            episode: ep,
            videoPath: sampleVideoPath || vf.path || "",
            cleanedTitle,
            matchedBy: hitByPath ? "local_path" : "local_filename",
            precision: classifyPlayerSamplePrecision(sample)
          };
        }
      }
    }
  }

  // 优先级 2B：窗口标题剥离后缀 + 番名归一化匹配 + noteUtils.parseVideoEpisodeMeta 提取集数
  if (!cleanedTitle) return null;
  const cleanedNorm = normalizeMatchText(cleanedTitle);
  if (!cleanedNorm) return null;

  let bestItem = null;
  let bestScore = 0;

  for (const item of list) {
    const candidates = [
      item.name,
      item.japaneseName,
      item.downloadPath && item.downloadPath !== "无" ? extractFileBaseName(item.downloadPath) : ""
    ].filter(Boolean);

    let itemScore = 0;
    for (const c of candidates) {
      const cNorm = normalizeMatchText(c);
      if (!cNorm) continue;
      const sc = computeTitleSimilarity(cleanedNorm, cNorm);
      if (sc > itemScore) itemScore = sc;
    }
    if (itemScore > bestScore) {
      bestScore = itemScore;
      bestItem = item;
    }
  }

  if (!bestItem || bestScore < 0.74) return null;

  const epMeta = noteUtils.parseVideoEpisodeMeta(cleanedTitle);
  const ep =
    epMeta && !epMeta.isExtra && Number.isFinite(Number(epMeta.episode)) && Number(epMeta.episode) > 0
      ? Number(epMeta.episode)
      : parseInt(bestItem.totalEpisodes, 10) === 1
      ? 1
      : Math.max(1, (Number(bestItem.watchedEpisodes) || 0) + 1);

  let videoPath = sampleVideoPath;
  if (!videoPath && canInspectLocal && isDesktopNodeAvailable()) {
    try {
      const loc = localMediaIndexService.resolveAnimeLocalMedia(plugin, bestItem);
      const found = (loc?.videoFiles || []).find((vf) => Number(vf.episode) === ep);
      if (found && found.path) videoPath = found.path;
    } catch (_) {}
  }

  return {
    item: bestItem,
    animeKey: getAnimeCompanionKey(bestItem),
    episode: ep,
    videoPath,
    cleanedTitle,
    matchedBy: "title_fuzzy",
    precision: classifyPlayerSamplePrecision(sample)
  };
}

/* ==================== 防快进误判与看完触发状态机（纯函数可单测） ==================== */

function createWatchSessionState(match) {
  return {
    sessionKey: `${match.animeKey}::ep::${match.episode}`,
    animeKey: match.animeKey,
    animeName: String(match.item?.name || ""),
    episode: Number(match.episode) || 1,
    videoPath: String(match.videoPath || ""),
    lastPosSec: null,
    lastPollAtMs: 0,
    realWatchedSec: 0,
    completedTriggered: false,
    lastSavedPosSec: -999,
    lastSavedAtMs: 0
  };
}

/**
 * 评估一次播放器采样对当前观片会话的影响：
 * - 仅在 precision === "exact_ms" 且 playState === "playing" 且 0 < deltaPos <= pollIntervalSec * 2.6 时累加 realWatchedSec
 * - 防快进误判：拖动进度条直跳片尾（deltaPos 过大）不计入 realWatchedSec，从而不误触发看完
 * - 达标条件：positionSec / durationSec >= completionThresholdPct / 100 且 realWatchedSec >= minWatchSec
 */
function evaluateWatchProgressStep(sessionState, sample, settings, opts = {}) {
  const cfg = Object.assign({}, DEFAULT_ANIME_COMPANION_SETTINGS, settings || {});
  const nowMs = Number(opts.nowMs) || Date.now();
  const precision = classifyPlayerSamplePrecision(sample);
  const posSec = Math.max(0, (Number(sample?.positionMs) || 0) / 1000);
  const durSec = Math.max(0, (Number(sample?.durationMs) || 0) / 1000);
  const playState = String(sample?.playState || "unknown").toLowerCase();

  if (precision !== "exact_ms" || durSec <= 0) {
    sessionState.lastPollAtMs = nowMs;
    return {
      precision: "episode_only",
      positionSec: null,
      durationSec: null,
      realWatchedSec: sessionState.realWatchedSec,
      deltaPosSec: 0,
      scrubbedSkip: false,
      shouldTriggerCompletion: false,
      resumeAction: "none"
    };
  }

  const pollIntervalSec = Number(opts.pollIntervalSec) > 0
    ? Number(opts.pollIntervalSec)
    : sessionState.lastPollAtMs > 0
    ? Math.max(1, Math.min(30, (nowMs - sessionState.lastPollAtMs) / 1000))
    : COMPANION_POLL_MS / 1000;

  let deltaPosSec = 0;
  let scrubbedSkip = false;

  if (sessionState.lastPosSec !== null) {
    deltaPosSec = posSec - sessionState.lastPosSec;
    if (playState === "playing" && deltaPosSec > 0) {
      if (deltaPosSec <= pollIntervalSec * 2.6) {
        sessionState.realWatchedSec += deltaPosSec;
      } else {
        scrubbedSkip = true;
      }
    }
  }

  sessionState.lastPosSec = posSec;
  sessionState.lastPollAtMs = nowMs;

  const thresholdRatio = clampNumber(cfg.completionThresholdPct, 75, 95, 85) / 100;
  const ratio = posSec / durSec;
  const minWatchSec = durSec < 120 ? durSec * 0.5 : Math.min(480, durSec * 0.45);
  const guardSatisfied = Boolean(opts.bypassMinWatchGuard) || sessionState.realWatchedSec >= minWatchSec;

  let shouldTriggerCompletion = false;
  if (!sessionState.completedTriggered && cfg.completionPolicy !== "off" && ratio >= thresholdRatio && guardSatisfied) {
    sessionState.completedTriggered = true;
    shouldTriggerCompletion = true;
  }

  let resumeAction = "memory_only";
  if (posSec < RESUME_MIN_SEC || ratio >= RESUME_CLEAR_PCT || shouldTriggerCompletion) {
    resumeAction = "clear";
    sessionState.lastSavedPosSec = -999;
    sessionState.lastSavedAtMs = nowMs;
  } else if (
    playState === "paused" ||
    Math.abs(posSec - sessionState.lastSavedPosSec) >= RESUME_SAVE_DELTA_SEC ||
    nowMs - sessionState.lastSavedAtMs >= 15000
  ) {
    resumeAction = "save";
    sessionState.lastSavedPosSec = posSec;
    sessionState.lastSavedAtMs = nowMs;
  }

  return {
    precision: "exact_ms",
    positionSec: posSec,
    durationSec: durSec,
    progressRatio: ratio,
    realWatchedSec: sessionState.realWatchedSec,
    minWatchSec,
    deltaPosSec,
    scrubbedSkip,
    shouldTriggerCompletion,
    resumeAction
  };
}

/* ==================== MPV / IINA 命名管道 IPC 直连 ==================== */

function generateMpvIpcPath() {
  const shortId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const isWin = typeof process !== "undefined" && process.platform === "win32";
  if (isWin) {
    return `\\\\.\\pipe\\bm-mpv-${shortId}`;
  }
  const osMod = tryRequireNode("os");
  const pathMod = tryRequireNode("path");
  const tmpDir = osMod && typeof osMod.tmpdir === "function" ? osMod.tmpdir() : "/tmp";
  return pathMod ? pathMod.join(tmpDir, `bm-mpv-${shortId}.sock`) : `/tmp/bm-mpv-${shortId}.sock`;
}

function sendMpvIpcCommand(ipcPath, commandArray, timeoutMs = 900) {
  return new Promise((resolve) => {
    if (!ipcPath || !Array.isArray(commandArray) || !isDesktopNodeAvailable()) {
      resolve({ ok: false, error: "unavailable" });
      return;
    }
    const netMod = tryRequireNode("net");
    if (!netMod || typeof netMod.createConnection !== "function") {
      resolve({ ok: false, error: "no_net" });
      return;
    }

    let settled = false;
    const reqId = Math.floor(Math.random() * 100000) + 1;
    let buffer = "";
    let sock = null;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (sock) sock.destroy();
      } catch (_) {}
      resolve(res);
    };

    const timer = setTimeout(() => done({ ok: false, error: "timeout" }), Math.max(250, Number(timeoutMs) || 900));

    try {
      sock = netMod.createConnection(ipcPath, () => {
        try {
          sock.write(JSON.stringify({ command: commandArray, request_id: reqId }) + "\n");
        } catch (err) {
          done({ ok: false, error: err?.message || "write_failed" });
        }
      });
      sock.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg && msg.request_id === reqId) {
              if (msg.error === "success") {
                done({ ok: true, data: msg.data });
              } else {
                done({ ok: false, error: String(msg.error || "mpv_error"), data: msg.data });
              }
              return;
            }
          } catch (_) {}
        }
      });
      sock.on("error", (err) => {
        done({ ok: false, error: err?.code || err?.message || "socket_error" });
      });
      sock.on("end", () => {
        done({ ok: false, error: "eof" });
      });
    } catch (err) {
      done({ ok: false, error: err?.message || "connect_failed" });
    }
  });
}

async function queryMpvIpcState(ipcPath) {
  if (!ipcPath || !isDesktopNodeAvailable()) return { ok: false };
  const [posR, durR, pauseR, pathR, titleR] = await Promise.all([
    sendMpvIpcCommand(ipcPath, ["get_property", "time-pos"], 700),
    sendMpvIpcCommand(ipcPath, ["get_property", "duration"], 700),
    sendMpvIpcCommand(ipcPath, ["get_property", "pause"], 700),
    sendMpvIpcCommand(ipcPath, ["get_property", "path"], 700),
    sendMpvIpcCommand(ipcPath, ["get_property", "media-title"], 700)
  ]);
  if (!posR.ok && !durR.ok && !pathR.ok) {
    return { ok: false };
  }
  const posSec = Number(posR.data);
  const durSec = Number(durR.data);
  const paused = Boolean(pauseR.ok ? pauseR.data : false);
  const videoPath = pathR.ok && typeof pathR.data === "string" ? pathR.data : "";
  const title = titleR.ok && typeof titleR.data === "string" ? titleR.data : extractFileBaseName(videoPath);

  return {
    ok: true,
    hwnd: 0,
    pid: 0,
    exe: "mpv",
    path: "",
    title,
    videoPath,
    ipcPath,
    playerKind: "mpv",
    precision: Number.isFinite(durSec) && durSec > 0 ? "exact_ms" : "window_title",
    positionMs: Number.isFinite(posSec) && posSec >= 0 ? Math.round(posSec * 1000) : 0,
    durationMs: Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : 0,
    playState: paused ? "paused" : "playing"
  };
}

async function setMpvPaused(ipcPath, paused) {
  return await sendMpvIpcCommand(ipcPath, ["set_property", "pause", Boolean(paused)], 900);
}

async function captureMpvScreenshot(ipcPath, targetPath) {
  if (!ipcPath || !targetPath) return { ok: false, error: "invalid_args" };
  return await sendMpvIpcCommand(ipcPath, ["screenshot-to-file", String(targetPath), "video"], 2500);
}

/* ==================== 实时 3 行字幕快摘缓存 ==================== */

function getCompanionRuntime(plugin) {
  if (!plugin._bmMediaCompanionRuntime) {
    plugin._bmMediaCompanionRuntime = {
      pollTimer: null,
      pollingBusy: false,
      recentLaunchHint: null,
      activeMpvIpcs: [], // [{ ipcPath, item, episode, videoPath, startedAtMs }]
      activeSession: null, // WatchSessionState + live metadata
      pausedByPlugin: false,
      subtitleCache: new Map(), // videoPathNorm -> { cues, sourceLabel, loadedAtMs }
      subtitleInflight: new Map(),
      cachedVaultItems: [],
      cachedVaultItemsAtMs: 0,
      missingTicks: 0,
      listeners: new Set()
    };
  }
  return plugin._bmMediaCompanionRuntime;
}

function selectNearbySubtitleLines(cues, positionSec) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const sec = Number(positionSec);
  if (!Number.isFinite(sec) || sec < 0) {
    return cues.slice(0, 3).map((c, idx) => ({
      startSec: c.startSec,
      endSec: c.endSec,
      timestamp: noteUtils.formatSecondsToTimestamp(c.startSec, false),
      speaker: c.speaker || "",
      text: c.text || "",
      role: idx === 0 ? "current" : "next"
    }));
  }

  // Binary search / linear scan for active or nearest cue
  let bestIdx = -1;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (sec >= c.startSec - 0.15 && sec <= c.endSec + 0.35) {
      bestIdx = i;
      break;
    }
    if (c.startSec <= sec) {
      bestIdx = i;
    } else if (bestIdx < 0) {
      bestIdx = i;
      break;
    }
  }
  if (bestIdx < 0) bestIdx = 0;

  const out = [];
  if (bestIdx > 0) {
    const prev = cues[bestIdx - 1];
    out.push({
      startSec: prev.startSec,
      endSec: prev.endSec,
      timestamp: noteUtils.formatSecondsToTimestamp(prev.startSec, false),
      speaker: prev.speaker || "",
      text: prev.text || "",
      role: "prev"
    });
  }
  const cur = cues[bestIdx];
  if (cur) {
    out.push({
      startSec: cur.startSec,
      endSec: cur.endSec,
      timestamp: noteUtils.formatSecondsToTimestamp(cur.startSec, false),
      speaker: cur.speaker || "",
      text: cur.text || "",
      role: "current"
    });
  }
  if (bestIdx + 1 < cues.length) {
    const next = cues[bestIdx + 1];
    out.push({
      startSec: next.startSec,
      endSec: next.endSec,
      timestamp: noteUtils.formatSecondsToTimestamp(next.startSec, false),
      speaker: next.speaker || "",
      text: next.text || "",
      role: "next"
    });
  }
  return out;
}

async function getNearbySubtitlesForAnime(plugin, videoPath, positionSec) {
  if (!plugin || !videoPath || !isDesktopNodeAvailable()) return [];
  const rt = getCompanionRuntime(plugin);
  const key = normCompareFsPath(videoPath);
  if (!key) return [];

  let cached = rt.subtitleCache.get(key);
  if (!cached) {
    if (!rt.subtitleInflight.has(key)) {
      const p = (async () => {
        try {
          const mh = require("./multi-hall-archive-service.js");
          if (mh && typeof mh.loadSubtitlesForVideoFile === "function") {
            const loaded = await mh.loadSubtitlesForVideoFile(plugin, videoPath);
            const cues = Array.isArray(loaded?.cues) ? loaded.cues : [];
            const rec = { cues, sourceLabel: loaded?.sourceLabel || "", loadedAtMs: Date.now() };
            rt.subtitleCache.set(key, rec);
            if (rt.subtitleCache.size > SUBTITLE_CACHE_MAX) {
              const firstKey = rt.subtitleCache.keys().next().value;
              if (firstKey) rt.subtitleCache.delete(firstKey);
            }
            return rec;
          }
        } catch (_) {}
        const emptyRec = { cues: [], sourceLabel: "", loadedAtMs: Date.now() };
        rt.subtitleCache.set(key, emptyRec);
        return emptyRec;
      })().finally(() => {
        rt.subtitleInflight.delete(key);
      });
      rt.subtitleInflight.set(key, p);
    }
    cached = await rt.subtitleInflight.get(key);
  }
  if (!cached || !Array.isArray(cached.cues) || cached.cues.length === 0) return [];
  return selectNearbySubtitleLines(cached.cues, positionSec);
}

/* ==================== 净画帧截图（MPV IPC -> FFmpeg -> 诚实剪贴板提示） ==================== */

async function saveBufferAsReviewImageToVault(plugin, item, buf, ext = "jpg", scopeCode = "EP01") {
  if (!plugin?.app?.vault || !buf || buf.length === 0) {
    throw new Error("无效的截图数据");
  }
  const reviewSvc = require("./review-studio-service.js");
  const folderPath = reviewSvc.getReviewImageFolderPath(plugin);
  await plugin.ensureVaultFolder(folderPath);

  const subjToken = item?.subjectId
    ? `bgm${item.subjectId}`
    : String(item?.name || "anime")
        .replace(/[\\/:*?"<>|\s]/g, "_")
        .slice(0, 18);
  const scopeToken = String(scopeCode || "ep")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "") || "ep";
  const randSuffix = Math.random().toString(36).slice(2, 6);
  const fileName = `${subjToken}_${scopeToken}_${Date.now()}_${randSuffix}.${ext}`;
  const vaultRelPath = `${folderPath}/${fileName}`;

  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  await plugin.app.vault.createBinary(vaultRelPath, ab);

  const pathMod = tryRequireNode("path");
  let absFileUrl = "";
  try {
    const basePath =
      plugin.app.vault.adapter && typeof plugin.app.vault.adapter.getBasePath === "function"
        ? plugin.app.vault.adapter.getBasePath()
        : "";
    if (basePath && pathMod) {
      absFileUrl = toSafeFileUrl(pathMod.join(basePath, vaultRelPath));
    }
  } catch (_) {}

  const resourceUrl =
    typeof plugin.getCoverResourceUrl === "function"
      ? plugin.getCoverResourceUrl(vaultRelPath, item?.file?.path || "")
      : absFileUrl;

  const extLower = String(ext || "jpg").toLowerCase();
  const mime =
    extLower === "png" ? "image/png" : extLower === "webp" ? "image/webp" : "image/jpeg";
  const dataUrl =
    buf.length <= 4 * 1024 * 1024
      ? `data:${mime};base64,${Buffer.from(buf).toString("base64")}`
      : "";

  return {
    path: vaultRelPath,
    fileName,
    resourceUrl,
    absFileUrl,
    fileUrl: dataUrl || absFileUrl || resourceUrl
  };
}

async function captureCleanAnimeFrame(plugin, ctx = {}) {
  if (!plugin || !isDesktopNodeAvailable() || isMobileEnv()) {
    return { ok: false, reason: "mobile", hint: "当前环境不支持视频抽帧，可直接粘贴截图" };
  }
  const fsMod = tryRequireNode("fs");
  const pathMod = tryRequireNode("path");
  const osMod = tryRequireNode("os");
  const cp = tryRequireNode("child_process");
  if (!fsMod || !pathMod || !osMod) {
    return { ok: false, reason: "no_node", hint: "请直接使用 Ctrl+V 粘贴截图" };
  }

  const item = ctx.item || null;
  const ep = Math.max(1, parseInt(ctx.episode, 10) || 1);
  const scopeCode = `EP${String(ep).padStart(2, "0")}`;
  const ipcPath = String(ctx.ipcPath || "").trim();
  const videoPath = String(ctx.videoPath || "").trim();
  const sec = Math.max(0, Number(ctx.positionSec) || 0);
  const tmpDir = pathMod.join(osMod.tmpdir(), "bangumi-manager-frame-cap");
  fsMod.mkdirSync(tmpDir, { recursive: true });

  // 路径 1：MPV IPC 原画帧无 UI 截取
  if (ipcPath) {
    const tmpPng = pathMod.join(tmpDir, `mpv_frame_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`);
    const shotRes = await captureMpvScreenshot(ipcPath, tmpPng);
    if (shotRes.ok && fsMod.existsSync(tmpPng)) {
      try {
        const buf = fsMod.readFileSync(tmpPng);
        const saved = await saveBufferAsReviewImageToVault(plugin, item, buf, "png", scopeCode);
        return Object.assign({ ok: true, method: "mpv_ipc" }, saved);
      } finally {
        try { fsMod.unlinkSync(tmpPng); } catch (_) {}
      }
    }
  }

  // 路径 2：FFmpeg 净画帧抽取
  if (videoPath && fsMod.existsSync(videoPath) && cp && typeof cp.execFile === "function") {
    let ffmpegBin = "";
    try {
      const mh = require("./multi-hall-archive-service.js");
      if (mh && typeof mh.resolveFfmpegExecutable === "function") {
        ffmpegBin = mh.resolveFfmpegExecutable(plugin) || "";
      }
    } catch (_) {}

    if (ffmpegBin) {
      const tmpJpg = pathMod.join(tmpDir, `ff_frame_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`);
      const ffOk = await new Promise((resolve) => {
        cp.execFile(
          ffmpegBin,
          ["-nostdin", "-ss", sec.toFixed(2), "-i", videoPath, "-frames:v", "1", "-q:v", "2", "-y", tmpJpg],
          { windowsHide: true, timeout: 10000 },
          (err) => {
            resolve(!err && fsMod.existsSync(tmpJpg));
          }
        );
      });
      if (ffOk) {
        try {
          const buf = fsMod.readFileSync(tmpJpg);
          if (buf && buf.length > 0) {
            const saved = await saveBufferAsReviewImageToVault(plugin, item, buf, "jpg", scopeCode);
            return Object.assign({ ok: true, method: "ffmpeg" }, saved);
          }
        } finally {
          try { fsMod.unlinkSync(tmpJpg); } catch (_) {}
        }
      }
    }
  }

  return {
    ok: false,
    reason: "no_ffmpeg_or_mpv",
    hint: "未检测到 FFmpeg 或 MPV 连接，请直接使用 Ctrl+V 粘贴截图"
  };
}

/* ==================== 播放器控制（展开暂停 / 收起恢复 / 跳转） ==================== */

async function pauseActiveCompanionPlayer(plugin) {
  if (!plugin || !isDesktopNodeAvailable()) return { ok: false };
  const cfg = ensureAnimeCompanionSettings(plugin);
  if (!cfg.pauseOnCapsuleExpand) return { ok: false, skipped: true };
  const rt = getCompanionRuntime(plugin);
  const ses = rt.activeSession;
  if (!ses || ses.playState !== "playing") return { ok: false, notPlaying: true };

  if (ses.playerKind === "mpv" && ses.ipcPath) {
    const res = await setMpvPaused(ses.ipcPath, true);
    if (res.ok) {
      rt.pausedByPlugin = true;
      ses.playState = "paused";
      return { ok: true, playerKind: "mpv" };
    }
  } else if (ses.playerKind === "potplayer" && ses.hwnd > 0) {
    const tracker = require("./game-playtime-tracker-service.js");
    const res = await tracker.sendPotPlayerWindowCommand(plugin, ses.hwnd, "pause");
    if (res && res.ok) {
      rt.pausedByPlugin = true;
      ses.playState = "paused";
      return { ok: true, playerKind: "potplayer" };
    }
  }
  return { ok: false };
}

async function resumeActiveCompanionPlayerIfPausedByPlugin(plugin) {
  if (!plugin || !isDesktopNodeAvailable()) return { ok: false };
  const rt = getCompanionRuntime(plugin);
  if (!rt.pausedByPlugin) return { ok: false, skipped: true };
  rt.pausedByPlugin = false;
  const ses = rt.activeSession;
  if (!ses) return { ok: false };

  if (ses.playerKind === "mpv" && ses.ipcPath) {
    const res = await setMpvPaused(ses.ipcPath, false);
    if (res.ok) ses.playState = "playing";
    return res;
  }
  if (ses.playerKind === "potplayer" && ses.hwnd > 0) {
    const tracker = require("./game-playtime-tracker-service.js");
    const res = await tracker.sendPotPlayerWindowCommand(plugin, ses.hwnd, "play");
    if (res && res.ok) ses.playState = "playing";
    return res;
  }
  return { ok: false };
}

async function seekActiveCompanionPlayer(plugin, targetSec) {
  if (!plugin || !isDesktopNodeAvailable()) return { ok: false };
  const sec = Math.max(0, Number(targetSec) || 0);
  const rt = getCompanionRuntime(plugin);
  const ses = rt.activeSession;
  if (!ses) return { ok: false };
  if (ses.playerKind === "mpv" && ses.ipcPath) {
    return await sendMpvIpcCommand(ses.ipcPath, ["seek", sec, "absolute"], 900);
  }
  if (ses.playerKind === "potplayer" && ses.hwnd > 0) {
    const tracker = require("./game-playtime-tracker-service.js");
    return await tracker.sendPotPlayerWindowCommand(plugin, ses.hwnd, "seek", Math.round(sec * 1000));
  }
  return { ok: false };
}

/* ==================== 看完标记（支持可撤回通知与断点清理） ==================== */

async function markCompanionEpisodeWatched(plugin, item, episode, opts = {}) {
  if (!plugin || !item) return { ok: false };
  const epNum = Math.max(1, parseInt(episode, 10) || 1);
  const prevWatched = Math.max(0, Number(item.watchedEpisodes) || 0);
  const nextWatched = Math.max(prevWatched, epNum);

  clearCompletedResumePositions(plugin, item, nextWatched);

  if (nextWatched === prevWatched) {
    return { ok: true, unchanged: true, prevWatched, nextWatched };
  }

  if (typeof plugin.quickUpdateAnimeNote === "function") {
    await plugin.quickUpdateAnimeNote(item, { watchedEpisodes: nextWatched });
  } else {
    item.watchedEpisodes = nextWatched;
  }

  if (opts.showUndoNotice && Notice && typeof document !== "undefined") {
    const frag = document.createDocumentFragment();
    const wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.gap = "10px";
    wrap.style.flexWrap = "wrap";
    const span = document.createElement("span");
    span.textContent = `已自动记录看完《${item.name}》第 ${epNum} 集`;
    const undoBtn = document.createElement("button");
    undoBtn.textContent = "撤回";
    undoBtn.style.padding = "2px 10px";
    undoBtn.style.borderRadius = "6px";
    undoBtn.style.cursor = "pointer";
    undoBtn.onclick = async () => {
      if (typeof plugin.quickUpdateAnimeNote === "function") {
        await plugin.quickUpdateAnimeNote(item, { watchedEpisodes: prevWatched });
      } else {
        item.watchedEpisodes = prevWatched;
      }
      new Notice(`已撤回《${item.name}》第 ${epNum} 集进度。`, 2800);
    };
    wrap.append(span, undoBtn);
    frag.appendChild(wrap);
    new Notice(frag, 6500);
  }

  return { ok: true, prevWatched, nextWatched };
}

/* ==================== 启动上下文登记与后台轮询循环 ==================== */

function registerRecentPlayerLaunch(plugin, launchCtx = {}) {
  if (!plugin || !launchCtx || !launchCtx.item) return;
  const rt = getCompanionRuntime(plugin);
  const nowMs = Number(launchCtx.startedAtMs) || Date.now();
  const hint = {
    animeKey: getAnimeCompanionKey(launchCtx.item),
    item: launchCtx.item,
    episode: Math.max(1, parseInt(launchCtx.episode, 10) || 1),
    videoPath: String(launchCtx.videoPath || ""),
    fileName: String(launchCtx.fileName || extractFileBaseName(launchCtx.videoPath || "")),
    playerKind: String(launchCtx.playerKind || "system"),
    playerLabel: String(launchCtx.playerLabel || ""),
    ipcPath: String(launchCtx.ipcPath || ""),
    startedAtMs: nowMs
  };
  rt.recentLaunchHint = hint;

  if (hint.ipcPath) {
    rt.activeMpvIpcs = rt.activeMpvIpcs.filter((x) => x.ipcPath !== hint.ipcPath && nowMs - x.startedAtMs < 8 * 3600 * 1000);
    rt.activeMpvIpcs.unshift(hint);
    if (rt.activeMpvIpcs.length > 4) rt.activeMpvIpcs.length = 4;
  }

  // 新发起一次显式播放时清除上次手札“本次关闭”状态，使本次看番正常伴随
  try {
    const capSvc = require("./game-floating-capsule-service.js");
    if (capSvc && typeof capSvc.clearAnimeCapsuleDismissal === "function") {
      capSvc.clearAnimeCapsuleDismissal(plugin);
    }
  } catch (_) {}

  // 若开启伴随服务，短延迟后立即探查一次，快速唤醒侧边胶囊
  const cfg = ensureAnimeCompanionSettings(plugin);
  if (cfg.enabled && isDesktopNodeAvailable() && !isMobileEnv() && !launchCtx.skipAutoPoll) {
    const tid = setTimeout(() => {
      if (!plugin.unloaded) pollMediaCompanionOnce(plugin).catch(() => {});
    }, 1100);
    if (tid && typeof tid.unref === "function") tid.unref();
  }
  return hint;
}

async function getVaultItemsForCompanion(plugin) {
  const rt = getCompanionRuntime(plugin);
  const now = Date.now();
  if (rt.cachedVaultItems.length > 0 && now - rt.cachedVaultItemsAtMs < 30000) {
    return rt.cachedVaultItems;
  }
  if (typeof plugin.collectDashboardItems === "function") {
    try {
      const list = await plugin.collectDashboardItems();
      if (Array.isArray(list)) {
        rt.cachedVaultItems = list;
        rt.cachedVaultItemsAtMs = now;
        return list;
      }
    } catch (_) {}
  }
  return rt.cachedVaultItems;
}

function getActiveAnimeCompanionSession(plugin) {
  const rt = plugin ? plugin._bmMediaCompanionRuntime : null;
  if (!rt || !rt.activeSession) return null;
  return Object.assign({}, rt.activeSession, {
    pausedByPlugin: Boolean(rt.pausedByPlugin)
  });
}

async function pollMediaCompanionOnce(plugin) {
  if (!plugin || plugin.unloaded || !isDesktopNodeAvailable() || isMobileEnv()) return;
  const cfg = ensureAnimeCompanionSettings(plugin);
  if (!cfg.enabled) return;
  const rt = getCompanionRuntime(plugin);
  if (rt.pollingBusy) return;

  rt.pollingBusy = true;
  try {
    const samples = [];

    // 1. 优先查询已挂载 IPC 管道的 MPV / IINA 实例
    const aliveIpcs = [];
    for (const ipcMeta of rt.activeMpvIpcs) {
      const st = await queryMpvIpcState(ipcMeta.ipcPath);
      if (st && st.ok) {
        aliveIpcs.push(ipcMeta);
        samples.push(st);
      } else if (Date.now() - ipcMeta.startedAtMs < 15000) {
        // 刚启动尚未建好管道，保留宽限
        aliveIpcs.push(ipcMeta);
      }
    }
    rt.activeMpvIpcs = aliveIpcs;

    // 2. 通过统一原生守卫查询可见视频播放器窗口（PotPlayer Win32 / 弹弹play / VLC / MPC / 外部 MPV）
    const shouldQueryExternal =
      cfg.autoDetectExternalPlayer ||
      Boolean(rt.recentLaunchHint && Date.now() - rt.recentLaunchHint.startedAtMs < 4 * 3600 * 1000);
    if (shouldQueryExternal) {
      const tracker = require("./game-playtime-tracker-service.js");
      const customExePath = String(plugin?.settings?.localVideoPlayerCustomPath || "").trim();
      const extraExe = customExePath ? extractFileBaseName(customExePath) : "";
      const nativePlayers = await tracker.queryActiveVideoPlayersNative(plugin, {
        extraExe: extraExe ? [extraExe] : [],
        autoCompile: true
      });
      if (Array.isArray(nativePlayers)) {
        for (const np of nativePlayers) {
          if (!np) continue;
          // 避免与已直连的 MPV IPC 重复
          if (np.playerKind === "mpv" && samples.some((s) => s.playerKind === "mpv" && s.ipcPath)) continue;
          samples.push(np);
        }
      }
    }

    if (samples.length === 0) {
      handleNoPlayerDetected(plugin, rt);
      return;
    }

    const vaultItems = await getVaultItemsForCompanion(plugin);
    let matched = null;
    let matchedSample = null;
    for (const smp of samples) {
      const m = matchPlayerSampleToVaultAnime(plugin, smp, vaultItems, rt.recentLaunchHint);
      if (m) {
        matched = m;
        matchedSample = smp;
        break;
      }
    }

    if (!matched || !matchedSample) {
      handleNoPlayerDetected(plugin, rt);
      return;
    }

    rt.missingTicks = 0;
    const targetSessionKey = `${matched.animeKey}::ep::${matched.episode}`;
    let ses = rt.activeSession;
    const isNewSession = !ses || ses.sessionKey !== targetSessionKey;

    if (isNewSession) {
      // 切集前落盘上一集断点
      if (ses && ses.precision === "exact_ms" && ses.lastPosSec !== null) {
        saveResumePosition(plugin, {
          animeKey: ses.animeKey,
          animeName: ses.animeName,
          episode: ses.episode,
          videoPath: ses.videoPath,
          positionSec: ses.lastPosSec,
          durationSec: ses.durationSec || 0
        });
      }
      ses = createWatchSessionState(matched);
      rt.activeSession = ses;
      rt.pausedByPlugin = false;
    }

    ses.item = matched.item;
    ses.videoPath = matched.videoPath || ses.videoPath;
    ses.playerKind = matchedSample.playerKind || "custom";
    ses.hwnd = Number(matchedSample.hwnd) || 0;
    ses.ipcPath = matchedSample.ipcPath || "";
    ses.playState = matchedSample.playState || "unknown";

    const stepRes = evaluateWatchProgressStep(ses, matchedSample, cfg);
    ses.precision = stepRes.precision;
    ses.positionSec = stepRes.positionSec;
    ses.durationSec = stepRes.durationSec;

    if (stepRes.resumeAction === "save" && stepRes.positionSec !== null) {
      saveResumePosition(plugin, {
        animeKey: ses.animeKey,
        animeName: ses.animeName,
        episode: ses.episode,
        videoPath: ses.videoPath,
        positionSec: stepRes.positionSec,
        durationSec: stepRes.durationSec || 0
      });
    } else if (stepRes.resumeAction === "clear") {
      clearResumePosition(plugin, ses.animeKey, ses.episode);
    }

    // 读取当前集附近 3 行字幕（有字幕文件时记忆缓存，无字幕静默返回空数组）
    const subtitles = ses.videoPath
      ? await getNearbySubtitlesForAnime(plugin, ses.videoPath, stepRes.positionSec ?? 0)
      : [];
    ses.subtitles = subtitles;

    // 同步单母体悬浮胶囊（anime 模式）
    try {
      const capSvc = require("./game-floating-capsule-service.js");
      if (capSvc && capSvc.isDesktopCapsuleSupported()) {
        const payloadCtx = {
          animeKey: ses.animeKey,
          item: ses.item,
          episode: ses.episode,
          videoPath: ses.videoPath,
          positionSec: ses.positionSec,
          durationSec: ses.durationSec,
          precision: ses.precision,
          playState: ses.playState,
          playerKind: ses.playerKind,
          hwnd: ses.hwnd,
          ipcPath: ses.ipcPath,
          subtitles,
          pausedByPlugin: Boolean(rt.pausedByPlugin)
        };
        if (isNewSession) {
          capSvc.activateAnimeSideCapsule(plugin, payloadCtx, { source: "companion", expanded: false });
        } else {
          capSvc.updateAnimeCapsuleLiveState(plugin, payloadCtx);
        }

        if (stepRes.shouldTriggerCompletion) {
          if (cfg.completionPolicy === "glow_confirm") {
            capSvc.triggerAnimeCompletionGlowPrompt(plugin, {
              animeKey: ses.animeKey,
              animeName: ses.animeName,
              episode: ses.episode,
              item: ses.item
            });
          } else if (cfg.completionPolicy === "silent_auto") {
            await markCompanionEpisodeWatched(plugin, ses.item, ses.episode, { showUndoNotice: true });
          }
        }
      }
    } catch (_) {}
  } finally {
    rt.pollingBusy = false;
  }
}

function handleNoPlayerDetected(plugin, rt) {
  if (!rt.activeSession) return;
  rt.missingTicks += 1;
  if (rt.missingTicks < 2) return;

  const prev = rt.activeSession;
  if (prev.precision === "exact_ms" && prev.lastPosSec !== null) {
    saveResumePosition(plugin, {
      animeKey: prev.animeKey,
      animeName: prev.animeName,
      episode: prev.episode,
      videoPath: prev.videoPath,
      positionSec: prev.lastPosSec,
      durationSec: prev.durationSec || 0
    });
  }
  rt.activeSession = null;
  rt.pausedByPlugin = false;
  rt.missingTicks = 0;

  try {
    const capSvc = require("./game-floating-capsule-service.js");
    if (capSvc && typeof capSvc.clearAnimeCapsuleDismissal === "function") {
      capSvc.clearAnimeCapsuleDismissal(plugin);
    }
    if (capSvc && typeof capSvc.deactivateAnimeSideCapsule === "function") {
      capSvc.deactivateAnimeSideCapsule(plugin, prev.animeKey);
    }
  } catch (_) {}

  // 播放器关闭落盘断点后刷新打开的追番首屏，使「继续看第 X 集 · MM:SS」立即可见
  if (typeof plugin.refreshOpenDashboardViews === "function") {
    plugin.refreshOpenDashboardViews().catch(() => {});
  }
}

function startAnimeCompanionService(plugin) {
  if (!plugin || isMobileEnv() || !isDesktopNodeAvailable()) return;
  const rt = getCompanionRuntime(plugin);
  const cfg = ensureAnimeCompanionSettings(plugin);
  if (rt.pollTimer) {
    clearInterval(rt.pollTimer);
    rt.pollTimer = null;
  }
  if (!cfg.enabled) return;

  rt.pollTimer = setInterval(() => {
    pollMediaCompanionOnce(plugin).catch(() => {});
  }, COMPANION_POLL_MS);
}

function refreshAnimeCompanionLifecycle(plugin) {
  if (!plugin || isMobileEnv() || !isDesktopNodeAvailable()) return;
  const cfg = ensureAnimeCompanionSettings(plugin);
  if (!cfg.enabled) {
    stopAnimeCompanionService(plugin);
    return;
  }
  startAnimeCompanionService(plugin);
}

function stopAnimeCompanionService(plugin) {
  if (!plugin) return;
  const rt = plugin._bmMediaCompanionRuntime;
  if (!rt) return;
  if (rt.pollTimer) {
    clearInterval(rt.pollTimer);
    rt.pollTimer = null;
  }
  if (rt.activeSession && rt.activeSession.precision === "exact_ms" && rt.activeSession.lastPosSec !== null) {
    saveResumePosition(plugin, {
      animeKey: rt.activeSession.animeKey,
      animeName: rt.activeSession.animeName,
      episode: rt.activeSession.episode,
      videoPath: rt.activeSession.videoPath,
      positionSec: rt.activeSession.lastPosSec,
      durationSec: rt.activeSession.durationSec || 0
    });
  }
  rt.activeSession = null;
  rt.pausedByPlugin = false;
  rt.subtitleCache.clear();
}

module.exports = {
  DEFAULT_ANIME_COMPANION_SETTINGS,
  ensureAnimeCompanionSettings,
  getAnimeCompanionKey,
  makeResumeKey,
  getResumePosition,
  saveResumePosition,
  clearResumePosition,
  clearCompletedResumePositions,
  stripPlayerWindowTitleSuffix,
  classifyPlayerSamplePrecision,
  matchPlayerSampleToVaultAnime,
  createWatchSessionState,
  evaluateWatchProgressStep,
  selectNearbySubtitleLines,
  generateMpvIpcPath,
  sendMpvIpcCommand,
  queryMpvIpcState,
  setMpvPaused,
  captureMpvScreenshot,
  registerRecentPlayerLaunch,
  getNearbySubtitlesForAnime,
  saveBufferAsReviewImageToVault,
  captureCleanAnimeFrame,
  pauseActiveCompanionPlayer,
  resumeActiveCompanionPlayerIfPausedByPlugin,
  seekActiveCompanionPlayer,
  markCompanionEpisodeWatched,
  getActiveAnimeCompanionSession,
  pollMediaCompanionOnce,
  startAnimeCompanionService,
  refreshAnimeCompanionLifecycle,
  stopAnimeCompanionService
};
