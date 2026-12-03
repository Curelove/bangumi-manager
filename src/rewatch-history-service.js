/**
 * 多轮重刷历程与心境流变服务（v1.0.0「典藏加冕礼」）
 * -------------------------------------------------------------------------
 * 职责：
 * 1. 100% 向后兼容的纯文本 Markdown 持久化：
 *    - 未重刷过的既有动画笔记零改动、零迁移负担（空重刷写入时保持原文逐字节不变）；
 *    - 存在重刷记录时在动画笔记中维护干净可读的 `## 重刷记录` 章节（置于 `# 观片手记与评价` 之前，
 *      与观片手札章节彻底隔离互不干扰），并仅在重刷次数 >= 1 时同步 YAML 属性 `重刷次数`。
 * 2. 评分与心境流变汇总：`computeRewatchEvolutionSummary` 计算初看 → 二刷 → 三刷分数差值与轨迹节点。
 * 3. `openRewatchHistoryModal` 弹窗：六大馆藏主题原生令牌融合、支持开启新一轮重温/补录已完成重温、
 *    单轮集数 +1、标记已重温、单条编辑与二次确认删除，兼容桌面端与 390px 移动端窄屏零溢出。
 *
 * 跨端约束：零 Node 模块依赖，100% 兼容桌面端与移动端。
 */
"use strict";

const { isMobileEnv } = require("./platform-env.js");
const noteUtils = require("./note-utils.js");
const animeActivityService = require("./anime-activity-and-random-service.js");
const roxyMascotService = require("./roxy-mascot-service.js");
const v07Core = require("./v07-core.js");
const v07Themes = require("./v07-themes.js");

const REWATCH_MODAL_STYLE_ID = "bm100-rewatch-modal-style";
const REWATCH_SECTION_COMMENT =
  "<!-- 重刷历程：支持在番剧档案馆「多轮重刷」弹窗管理，亦可直接按「- **二刷**｜已重温｜2026-08-12 ~ 2026-08-18｜已看 12 话｜★ 9.5」手写维护 -->";

const CN_ROUND_LABELS = {
  1: "初看",
  2: "二刷",
  3: "三刷",
  4: "四刷",
  5: "五刷",
  6: "六刷",
  7: "七刷",
  8: "八刷",
  9: "九刷",
  10: "十刷"
};

const CN_CHAR_TO_NUM = {
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10
};

const EXTRA_SVG = {
  repeat:
    '<path d="m17 2.5 3.5 3.5L17 9.5"/><path d="M3.5 11.5v-1a4.5 4.5 0 0 1 4.5-4.5h12.5"/><path d="m7 21.5-3.5-3.5L7 14.5"/><path d="M20.5 12.5v1a4.5 4.5 0 0 1-4.5 4.5H3.5"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m13.5 6.5 5.5 5.5-5.5 5.5"/>',
  spark: '<path d="M12 3.5c.6 4.4 2.1 5.9 6.5 6.5-4.4.6-5.9 2.1-6.5 6.5-.6-4.4-2.1-5.9-6.5-6.5 4.4-.6 5.9-2.1 6.5-6.5z"/>'
};

function rwIcon(name, size = 15, extraCls = "") {
  if (EXTRA_SVG[name]) {
    return v07Core.svgEl(
      `<svg class="bm7-ico ${extraCls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA_SVG[name]}</svg>`
    );
  }
  return v07Core.icon(name, size, extraCls);
}

/* ==================== 基础格式化与字段规范化 ==================== */

function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatRoundLabel(round) {
  const n = parseInt(round, 10);
  if (!Number.isFinite(n) || n < 1) return "二刷";
  if (CN_ROUND_LABELS[n]) return CN_ROUND_LABELS[n];
  return `第${n}刷`;
}

function parseRoundFromText(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const cnMatch = s.match(/([二两三四五六七八九十])\s*刷/);
  if (cnMatch && CN_CHAR_TO_NUM[cnMatch[1]]) {
    return CN_CHAR_TO_NUM[cnMatch[1]];
  }
  const numMatch = s.match(/(?:第\s*)?(\d{1,2})\s*(?:刷|轮|周目)/);
  if (numMatch && numMatch[1]) {
    const v = parseInt(numMatch[1], 10);
    if (v >= 2 && v <= 99) return v;
  }
  const enMatch = s.match(/(?:round|rewatch)\s*#?\s*(\d{1,2})/i);
  if (enMatch && enMatch[1]) {
    const v = parseInt(enMatch[1], 10);
    if (v >= 2 && v <= 99) return v;
  }
  return null;
}

function normalizeIsoDate(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const m = s.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
  if (!m) return "";
  const y = m[1];
  const mo = String(Math.max(1, Math.min(12, parseInt(m[2], 10)))).padStart(2, "0");
  const da = String(Math.max(1, Math.min(31, parseInt(m[3], 10)))).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function normalizeOptionalScore(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const s = String(raw).trim();
  if (!s || s === "未评分" || s === "未知" || s === "-" || s === "—") return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > 10) return null;
  return Math.round(n * 10) / 10;
}

function formatScoreOneDecimal(score) {
  const n = normalizeOptionalScore(score);
  if (n === null) return "";
  return n.toFixed(1);
}

function normalizeRewatchStatus(rawStatus, endDate = "") {
  const s = String(rawStatus || "").trim();
  if (/^(?:重温中|重刷中|在看|进行中|watching|in_progress)$/i.test(s)) {
    return "重温中";
  }
  if (/^(?:已重温|已重刷|已完成|已看|完结|done|completed)$/i.test(s)) {
    return "已重温";
  }
  return endDate ? "已重温" : "重温中";
}

function normalizeRewatchEntry(raw, idx = 0) {
  const src = raw && typeof raw === "object" ? raw : {};
  let round = parseInt(src.round, 10);
  if (!Number.isFinite(round) || round < 2) {
    round = idx + 2;
  }
  const startDate = normalizeIsoDate(src.startDate);
  const endDate = normalizeIsoDate(src.endDate);
  const status = normalizeRewatchStatus(src.status, endDate);
  const rawEp = src.progressEp !== undefined && src.progressEp !== null && src.progressEp !== ""
    ? parseInt(src.progressEp, 10)
    : null;
  const progressEp = Number.isFinite(rawEp) && rawEp >= 0 ? rawEp : null;
  const score = normalizeOptionalScore(src.score);
  const note = String(src.note ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
  const id = String(src.id || "").trim() || `rw_${round}_${idx + 1}`;

  return {
    id,
    round,
    roundLabel: formatRoundLabel(round),
    status,
    startDate,
    endDate,
    progressEp,
    score,
    note
  };
}

function sortAndNormalizeRewatches(list) {
  const raw = Array.isArray(list) ? list : [];
  const normalized = raw.map((entry, idx) => normalizeRewatchEntry(entry, idx));
  normalized.sort((a, b) => a.round - b.round);
  return normalized;
}

/* ==================== 无损 Markdown `## 重刷记录` 章节读写 ==================== */

function findRewatchesSectionRange(content) {
  const source = String(content || "");
  const headingRe = /^#{1,3}\s*重刷记录\s*$/m;
  const match = headingRe.exec(source);
  if (!match || match.index === undefined) return null;

  const headingStart = match.index;
  const headingLine = match[0];
  const bodyStart = headingStart + headingLine.length;
  const afterHeading = source.slice(bodyStart);
  const nextHeadingMatch = afterHeading.match(/^#{1,2}\s+[^\r\n]+/m);
  const sectionEnd =
    nextHeadingMatch && nextHeadingMatch.index !== undefined
      ? bodyStart + nextHeadingMatch.index
      : source.length;

  return {
    headingStart,
    headingLine,
    bodyStart,
    sectionEnd,
    rawBody: source.slice(bodyStart, sectionEnd)
  };
}

function parseSingleRewatchBullet(headerLine, noteLines, idx) {
  const cleanedHeader = String(headerLine || "").replace(/<!--[\s\S]*?-->/g, "").trim();
  const parts = cleanedHeader.split(/[｜|]/).map((p) => p.trim()).filter(Boolean);

  let round = null;
  let status = "";
  let startDate = "";
  let endDate = "";
  let progressEp = null;
  let score = null;
  let inlineNoteFragments = [];

  for (const seg of parts) {
    const plain = seg.replace(/\*\*/g, "").trim();
    if (!plain) continue;

    if (round === null) {
      const r = parseRoundFromText(plain);
      if (r !== null) {
        round = r;
        const rest = plain
          .replace(/(?:第\s*)?(?:[二两三四五六七八九十]|\d{1,2})\s*(?:刷|轮|周目)/, "")
          .trim();
        if (rest && /^(?:重温中|重刷中|已重温|已重刷|已完成)$/.test(rest)) {
          status = rest;
        }
        continue;
      }
    }

    if (!status && /^(?:重温中|重刷中|已重温|已重刷|已完成|进行中|在看|已看)$/.test(plain)) {
      status = plain;
      continue;
    }

    // 日期区间或单日期
    const rangeMatch = plain.match(
      /(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)\s*(?:[~～至到→]|-{1,2}|—)\s*(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)/
    );
    if (rangeMatch && !startDate && !endDate) {
      startDate = normalizeIsoDate(rangeMatch[1]);
      endDate = normalizeIsoDate(rangeMatch[2]);
      continue;
    }

    const singleDateMatch = plain.match(/(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)/);
    if (singleDateMatch && !startDate && !endDate) {
      const iso = normalizeIsoDate(singleDateMatch[1]);
      if (plain.includes("至") || plain.includes("完成") || plain.includes("止")) {
        endDate = iso;
      } else {
        startDate = iso;
      }
      continue;
    }

    // 评分：★ 9.5 / 评分 9.5 / 9.5分
    const scoreMatch =
      plain.match(/^[★☆⭐]\s*(\d{1,2}(?:\.\d{1,2})?)\s*分?$/) ||
      plain.match(/^(?:评分|打分)\s*[：:]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*分?$/) ||
      plain.match(/^(\d{1,2}(?:\.\d{1,2})?)\s*分$/);
    if (scoreMatch && score === null) {
      score = normalizeOptionalScore(scoreMatch[1]);
      continue;
    }

    // 进度：已看 12 话 / 第 4 话 / 12/12 话 / EP04
    const epMatch =
      plain.match(/^(?:已看|看到|进度|第)\s*(\d{1,4})(?:\s*\/\s*\d{1,4})?\s*[话集話]?$/) ||
      plain.match(/^(\d{1,4})\s*\/\s*\d{1,4}\s*[话集話]?$/) ||
      plain.match(/^EP\s*(\d{1,4})$/i);
    if (epMatch && progressEp === null) {
      progressEp = parseInt(epMatch[1], 10);
      continue;
    }

    // 宽松兜底：手写无分隔符单行（如 "二刷 2026-08-12 9.5分 很好看"）
    if (parts.length === 1) {
      let rem = plain;
      if (round === null) {
        const rr = parseRoundFromText(rem);
        if (rr !== null) {
          round = rr;
          rem = rem.replace(/(?:第\s*)?(?:[二两三四五六七八九十]|\d{1,2})\s*(?:刷|轮|周目)/, " ");
        }
      }
      const dAll = [...rem.matchAll(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g)];
      if (dAll.length >= 2) {
        startDate = normalizeIsoDate(dAll[0][0]);
        endDate = normalizeIsoDate(dAll[1][0]);
        rem = rem.replace(dAll[0][0], " ").replace(dAll[1][0], " ");
      } else if (dAll.length === 1) {
        startDate = normalizeIsoDate(dAll[0][0]);
        rem = rem.replace(dAll[0][0], " ");
      }
      const sInline = rem.match(/(?:[★☆⭐]\s*(\d{1,2}(?:\.\d{1,2})?)|(\d{1,2}(?:\.\d{1,2})?)\s*分)/);
      if (sInline) {
        score = normalizeOptionalScore(sInline[1] || sInline[2]);
        rem = rem.replace(sInline[0], " ");
      }
      const eInline = rem.match(/(?:已看|第)\s*(\d{1,4})\s*[话集話]/);
      if (eInline) {
        progressEp = parseInt(eInline[1], 10);
        rem = rem.replace(eInline[0], " ");
      }
      rem = rem.replace(/[~\-—|｜]+/g, " ").replace(/\s+/g, " ").trim();
      if (rem) inlineNoteFragments.push(rem);
      continue;
    }

    inlineNoteFragments.push(plain);
  }

  const bodyNote = (noteLines || [])
    .map((l) => String(l || "").replace(/^\s*>\s?/, "").replace(/<!--[\s\S]*?-->/g, ""))
    .join("\n")
    .trim();

  const fullNote = [inlineNoteFragments.join(" "), bodyNote].filter(Boolean).join("\n").trim();

  return normalizeRewatchEntry(
    {
      id: `rw_${round || idx + 2}_${idx + 1}`,
      round: round || idx + 2,
      status: status || (endDate ? "已重温" : "重温中"),
      startDate,
      endDate,
      progressEp,
      score,
      note: fullNote
    },
    idx
  );
}

/**
 * 从动画 Markdown 笔记内容解析 `## 重刷记录` 章节。
 * 未包含该章节的旧笔记直接返回 `[]`，零性能负担与零副作用。
 */
function parseNoteRewatchesSection(content) {
  const range = findRewatchesSectionRange(content);
  if (!range) return [];

  const lines = range.rawBody.split(/\r?\n/);
  const entries = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const bulletMatch = line.match(/^\s*[-*+]\s+(.+)$/);
    if (!bulletMatch) {
      i += 1;
      continue;
    }

    const headerText = bulletMatch[1];
    const noteLines = [];
    i += 1;

    while (i < lines.length) {
      const nextLine = lines[i];
      // 下一个顶层列表项开始，结束当前条目
      if (/^\s*[-*+]\s+/.test(nextLine) && !/^\s{2,}[-*+]\s+/.test(nextLine)) {
        break;
      }
      // 遇到新的标题行结束
      if (/^#{1,6}\s+/.test(nextLine)) {
        break;
      }
      // 缩进引用行 `  > ...` 或缩进文本
      if (/^\s+>\s?/.test(nextLine)) {
        noteLines.push(nextLine.replace(/^\s+>\s?/, ""));
        i += 1;
        continue;
      }
      if (/^\s{2,}\S/.test(nextLine)) {
        const cleaned = nextLine.trim().replace(/^[-*+]\s*(?:感言|批注|备注)[：:]\s*/, "");
        if (!/^<!--[\s\S]*-->$/.test(cleaned)) {
          noteLines.push(cleaned);
        }
        i += 1;
        continue;
      }
      if (!nextLine.trim()) {
        // 允许单轮感言中间保留空行，但若下一行是新 bullet 或 EOF 则退出
        const peek = lines[i + 1];
        if (peek && /^\s+>\s?/.test(peek)) {
          noteLines.push("");
          i += 1;
          continue;
        }
        i += 1;
        break;
      }
      break;
    }

    entries.push(parseSingleRewatchBullet(headerText, noteLines, entries.length));
  }

  return sortAndNormalizeRewatches(entries);
}

function formatSingleRewatchMarkdown(entry, idx = 0) {
  const rw = normalizeRewatchEntry(entry, idx);
  const segs = [`**${rw.roundLabel}**`, rw.status];

  if (rw.startDate && rw.endDate) {
    segs.push(`${rw.startDate} ~ ${rw.endDate}`);
  } else if (rw.startDate) {
    segs.push(`${rw.startDate} 起`);
  } else if (rw.endDate) {
    segs.push(`至 ${rw.endDate}`);
  }

  if (rw.progressEp !== null && rw.progressEp > 0) {
    segs.push(`已看 ${rw.progressEp} 话`);
  }

  if (rw.score !== null) {
    segs.push(`★ ${formatScoreOneDecimal(rw.score)}`);
  }

  const lines = [`- ${segs.join("｜")}`];
  if (rw.note) {
    const noteLines = rw.note.split(/\r?\n/);
    for (const nl of noteLines) {
      lines.push(nl ? `  > ${nl}` : "  >");
    }
  }
  return lines.join("\n");
}

function removeRewatchCountFromFrontmatter(content) {
  const source = String(content || "");
  const fm = noteUtils.parseFrontmatter(source);
  if (!fm || fm.fields["重刷次数"] === undefined) return source;
  const newline = fm.full.includes("\r\n") ? "\r\n" : "\n";
  const filteredLines = fm.body.split(/\r?\n/).filter((line) => !/^\s*重刷次数\s*:/.test(line));
  const nextFrontmatter = `---${newline}${filteredLines.join(newline)}${newline}---`;
  return nextFrontmatter + source.slice(fm.full.length);
}

/**
 * 将重刷数组无损写回动画 Markdown 笔记：
 * - 若列表为空且原文不含 `## 重刷记录` 与 `重刷次数`，返回原文逐字节不变（0 重刷零污染）；
 * - 若列表为空但曾有重刷章节，则干净移除章节与 YAML `重刷次数`；
 * - 若列表非空，则维护 `## 重刷记录`（新增时插入 `# 观片手记与评价` / `# 个人总结` 之前，
 *   防止被旧版手札 H1 扫描范围吞并）并同步 YAML `重刷次数`。
 */
function updateNoteRewatchesSection(content, rewatches) {
  const source = String(content || "");
  const normalized = sortAndNormalizeRewatches(rewatches);
  const existingRange = findRewatchesSectionRange(source);
  const parsedFm = noteUtils.parseFrontmatter(source);
  const hasFmCount = Boolean(parsedFm && parsedFm.fields && parsedFm.fields["重刷次数"] !== undefined);

  if (normalized.length === 0) {
    if (!existingRange && !hasFmCount) {
      return source;
    }
    let cleaned = source;
    if (existingRange) {
      const before = cleaned.slice(0, existingRange.headingStart).trimEnd();
      const after = cleaned.slice(existingRange.sectionEnd).trimStart();
      cleaned = after ? `${before}\n\n${after}` : `${before}\n`;
    }
    if (hasFmCount) {
      cleaned = removeRewatchCountFromFrontmatter(cleaned);
    }
    return cleaned;
  }

  const bullets = normalized.map((rw, idx) => formatSingleRewatchMarkdown(rw, idx)).join("\n");
  const sectionBlock = `## 重刷记录\n\n${REWATCH_SECTION_COMMENT}\n\n${bullets}`;

  let updated = source;
  if (existingRange) {
    const before = updated.slice(0, existingRange.headingStart).trimEnd();
    const after = updated.slice(existingRange.sectionEnd).trimStart();
    updated = after
      ? `${before}\n\n${sectionBlock}\n\n${after}`
      : `${before}\n\n${sectionBlock}\n`;
  } else {
    // 优先插入在 `# 观片手记与评价` / `# 个人总结` 之前，确保手札解析器与重刷章节彻底隔离
    const reviewHeadingMatch = updated.match(/^#+\s*(?:观片手记与评价|个人总结)\s*$/m);
    if (reviewHeadingMatch && reviewHeadingMatch.index !== undefined) {
      const before = updated.slice(0, reviewHeadingMatch.index).trimEnd();
      const after = updated.slice(reviewHeadingMatch.index).trimStart();
      updated = `${before}\n\n${sectionBlock}\n\n${after}`;
    } else {
      updated = `${updated.trimEnd()}\n\n${sectionBlock}\n`;
    }
  }

  // 仅当重刷次数 >= 1 且笔记具备 YAML Frontmatter 时同步 `重刷次数`
  if (noteUtils.parseFrontmatter(updated)) {
    updated = noteUtils.updateFrontmatterField(updated, "重刷次数", String(normalized.length));
  }

  return updated;
}

/* ==================== 评分与心境流变汇总纯函数 ==================== */

function computeRewatchEvolutionSummary(item, rewatchesOverride = null) {
  const rewatches = sortAndNormalizeRewatches(
    rewatchesOverride !== null ? rewatchesOverride : item?.rewatches
  );
  const firstWatchScore = normalizeOptionalScore(item?.personalScore);
  const completedCount = rewatches.filter((r) => r.status === "已重温").length;
  const inProgressList = rewatches.filter((r) => r.status === "重温中");
  const inProgressRound = inProgressList.length > 0 ? inProgressList[inProgressList.length - 1] : null;
  const latestRound = rewatches.length > 0 ? rewatches[rewatches.length - 1] : null;

  let latestScoredRound = null;
  for (let i = rewatches.length - 1; i >= 0; i--) {
    if (rewatches[i].score !== null) {
      latestScoredRound = rewatches[i];
      break;
    }
  }
  const latestScore = latestScoredRound ? latestScoredRound.score : null;
  const effectiveScore = latestScore !== null ? latestScore : firstWatchScore;

  let scoreDelta = null;
  let scoreDeltaText = "";
  let trendDirection = "none";
  if (firstWatchScore !== null && latestScore !== null) {
    scoreDelta = Math.round((latestScore - firstWatchScore) * 100) / 100;
    if (Math.abs(scoreDelta) < 0.001) {
      scoreDelta = 0;
      scoreDeltaText = "持平";
      trendDirection = "flat";
    } else if (scoreDelta > 0) {
      scoreDeltaText = `+${scoreDelta.toFixed(1)}`;
      trendDirection = "up";
    } else {
      scoreDeltaText = `${scoreDelta.toFixed(1)}`;
      trendDirection = "down";
    }
  }

  const trajectory = [
    {
      key: "first",
      round: 1,
      label: "初看",
      score: firstWatchScore,
      date: normalizeIsoDate(item?.recordDate || ""),
      status: String(item?.state || "").trim() || "已记录",
      progressEp: Number(item?.watchedEpisodes) || 0,
      note: "",
      deltaFromFirst: null,
      deltaText: ""
    }
  ];

  for (const rw of rewatches) {
    let stepDelta = null;
    let stepDeltaText = "";
    if (firstWatchScore !== null && rw.score !== null) {
      stepDelta = Math.round((rw.score - firstWatchScore) * 100) / 100;
      if (Math.abs(stepDelta) < 0.001) {
        stepDelta = 0;
        stepDeltaText = "持平";
      } else {
        stepDeltaText = stepDelta > 0 ? `+${stepDelta.toFixed(1)}` : stepDelta.toFixed(1);
      }
    }
    trajectory.push({
      key: rw.id,
      round: rw.round,
      label: rw.roundLabel,
      score: rw.score,
      date: rw.endDate || rw.startDate || "",
      status: rw.status,
      progressEp: rw.progressEp,
      note: rw.note,
      deltaFromFirst: stepDelta,
      deltaText: stepDeltaText
    });
  }

  let summaryLine = "尚未记录重刷";
  if (rewatches.length > 0) {
    const targetLabel = (latestScoredRound || latestRound).roundLabel;
    if (firstWatchScore !== null && latestScore !== null) {
      if (scoreDelta === 0) {
        summaryLine = `初看 ${firstWatchScore.toFixed(1)} → ${targetLabel} ${latestScore.toFixed(1)}（持平）`;
      } else {
        summaryLine = `初看 ${firstWatchScore.toFixed(1)} → ${targetLabel} ${latestScore.toFixed(1)} (${scoreDeltaText})`;
      }
    } else if (latestScore !== null) {
      summaryLine = `${targetLabel} ${latestScore.toFixed(1)}（初看未评分）`;
    } else if (inProgressRound) {
      const epTxt = inProgressRound.progressEp ? ` · 已看 ${inProgressRound.progressEp} 话` : "";
      summaryLine = `${inProgressRound.roundLabel}重温中${epTxt}`;
    } else {
      summaryLine = `已完成${latestRound.roundLabel} · 共重温 ${rewatches.length} 轮`;
    }
  }

  let badgeText = "";
  if (inProgressRound) {
    badgeText = `${inProgressRound.roundLabel}中`;
  } else if (latestRound) {
    badgeText = latestRound.roundLabel;
  }

  return {
    rewatchCount: rewatches.length,
    completedCount,
    inProgressCount: inProgressList.length,
    inProgressRound,
    latestRound,
    latestRoundLabel: latestRound ? latestRound.roundLabel : "",
    firstWatchScore,
    latestScore,
    effectiveScore,
    scoreDelta,
    scoreDeltaText,
    trendDirection,
    summaryLine,
    badgeText,
    trajectory
  };
}

function getRewatchBadgeText(item) {
  if (!item || !Array.isArray(item.rewatches) || item.rewatches.length === 0) return "";
  return computeRewatchEvolutionSummary(item).badgeText;
}

/* ==================== 持久化写入与全馆联动 ==================== */

async function saveAnimeRewatchesToNote(plugin, item, nextRewatches, reasonText = "") {
  if (!plugin || !item || !item.file) {
    return { ok: false, error: "未找到对应动画笔记文件" };
  }
  const normalizedList = sortAndNormalizeRewatches(nextRewatches);

  try {
    const file = item.file;
    const rawContent = await plugin.app.vault.read(file);
    const updatedContent = updateNoteRewatchesSection(rawContent, normalizedList);

    if (updatedContent !== rawContent) {
      if (!plugin.isPluginWritingNote) {
        plugin.isPluginWritingNote = new Set();
      }
      plugin.isPluginWritingNote.add(file.path);
      try {
        await plugin.app.vault.modify(file, updatedContent);
      } finally {
        setTimeout(() => {
          if (plugin.isPluginWritingNote) {
            plugin.isPluginWritingNote.delete(file.path);
          }
        }, 1200);
      }
    }

    item.rewatches = normalizedList;
    const summary = computeRewatchEvolutionSummary(item, normalizedList);

    if (normalizedList.length > 0 && animeActivityService && typeof animeActivityService.recordAnimeActivity === "function") {
      const latest = normalizedList[normalizedList.length - 1];
      const snip = latest.note ? latest.note.replace(/\s+/g, " ").trim().slice(0, 28) : "";
      animeActivityService
        .recordAnimeActivity(plugin, {
          type: "rewatch",
          animeName: item.name,
          filePath: file.path,
          cover: item.cover || "",
          status: item.state || "",
          detail: `${latest.roundLabel}（${latest.status}）${latest.score !== null ? ` · ★ ${latest.score.toFixed(1)}` : ""}${snip ? `：${snip}${snip.length >= 28 ? "…" : ""}` : ""}`
        })
        .catch(() => {});
    }

    if (typeof plugin.applyQuickUpdateToOpenDashboards === "function") {
      await plugin.applyQuickUpdateToOpenDashboards(item, { rewatchesUpdated: true });
    }

    if (reasonText && roxyMascotService && typeof roxyMascotService.emitRoxyEvent === "function") {
      roxyMascotService.emitRoxyEvent(plugin, {
        type: "rewatch:saved",
        state: "success",
        category: "重刷历程",
        priority: roxyMascotService.PRIORITY.NORMAL,
        dedupeKey: `rewatch:${item.name}:${normalizedList.length}:${Date.now()}`,
        message: reasonText
      });
    }

    return { ok: true, rewatches: normalizedList, summary };
  } catch (err) {
    console.error("[BangumiRewatch] 写入重刷记录失败:", err);
    if (globalThis.__BangumiManagerNotice) {
      new globalThis.__BangumiManagerNotice(`保存重刷记录失败：${err.message}`);
    }
    return { ok: false, error: err?.message || "写入失败" };
  }
}

/* ==================== 弹窗样式（严格遵循 --bm7-* 令牌与三视口零溢出） ==================== */

const REWATCH_MODAL_CSS = String.raw`
.modal.bm100-rewatch-modal{
  width: min(760px, 94vw) !important;
  max-width: 94vw !important;
  max-height: 88vh !important;
  padding: 0 !important;
  background: var(--bm7-surface) !important;
  color: var(--bm7-ink) !important;
  border: 1px solid var(--bm7-line) !important;
  border-radius: 18px !important;
  box-shadow: var(--bm7-shadow-lift, 0 18px 46px rgba(0, 0, 0, 0.22)) !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  accent-color: var(--bm7-accent);
}
.modal.bm100-rewatch-modal .modal-close-button{
  top: 14px !important;
  right: 14px !important;
  z-index: 10 !important;
  color: var(--bm7-ink-2) !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}
.modal.bm100-rewatch-modal .modal-close-button:hover{
  color: var(--bm7-ink) !important;
  background: var(--bm7-surface-2) !important;
}
.modal.bm100-rewatch-modal .modal-content{
  padding: 0 !important;
  margin: 0 !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
.bm100-rw-shell{
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bm7-bg, var(--bm7-surface));
  color: var(--bm7-ink);
  font-size: 13px;
  line-height: 1.55;
}
.bm100-rw-header{
  padding: 18px 46px 16px 22px;
  background: var(--bm7-surface);
  border-bottom: 1px solid var(--bm7-line);
  display: flex;
  align-items: center;
  gap: 14px;
  flex: 0 0 auto;
}
.bm100-rw-cover{
  width: 48px;
  height: 66px;
  border-radius: 9px;
  overflow: hidden;
  flex: 0 0 auto;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface-2);
}
.bm100-rw-cover img{
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bm100-rw-head-meta{
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.bm100-rw-title-row{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm100-rw-title{
  margin: 0;
  font-size: 16.5px;
  font-weight: 760;
  color: var(--bm7-ink);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  word-break: break-word;
}
.bm100-rw-sub{
  font-size: 12.5px;
  color: var(--bm7-ink-2);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm100-rw-pill{
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: var(--bm7-surface-2);
  color: var(--bm7-ink-2);
  border: 1px solid var(--bm7-line);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.bm100-rw-pill.is-up{
  background: color-mix(in srgb, var(--bm7-ok) 14%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-ok) 38%, var(--bm7-line));
  color: var(--bm7-ok);
}
.bm100-rw-pill.is-down{
  background: color-mix(in srgb, var(--bm7-live) 13%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-live) 34%, var(--bm7-line));
  color: var(--bm7-live);
}
.bm100-rw-pill.is-accent{
  background: var(--bm7-accent-soft, color-mix(in srgb, var(--bm7-accent) 14%, var(--bm7-surface)));
  border-color: color-mix(in srgb, var(--bm7-accent) 36%, var(--bm7-line));
  color: var(--bm7-accent);
}
.bm100-rw-pill.is-gold{
  background: color-mix(in srgb, var(--bm7-gold) 15%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-gold) 40%, var(--bm7-line));
  color: var(--bm7-gold);
}
.bm100-rw-body{
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 18px 22px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 心境与评分流变轨迹条 */
.bm100-rw-ribbon{
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--bm7-surface);
  border: 1px solid var(--bm7-line);
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.bm100-rw-ribbon-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm100-rw-ribbon-title{
  font-size: 13px;
  font-weight: 700;
  color: var(--bm7-ink);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bm100-rw-ribbon-summary{
  font-size: 12.5px;
  font-weight: 640;
  color: var(--bm7-accent);
  font-variant-numeric: tabular-nums;
}
.bm100-rw-track{
  display: flex;
  align-items: stretch;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.bm100-rw-node{
  flex: 0 0 auto;
  min-width: 112px;
  padding: 9px 12px;
  border-radius: 11px;
  background: var(--bm7-surface-2);
  border: 1px solid var(--bm7-line);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.bm100-rw-node.is-latest{
  background: var(--bm7-surface);
  border-color: color-mix(in srgb, var(--bm7-accent) 46%, var(--bm7-line));
}
.bm100-rw-node-top{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--bm7-ink-2);
}
.bm100-rw-node-label{
  font-weight: 700;
  color: var(--bm7-ink);
}
.bm100-rw-node-score{
  font-size: 15px;
  font-weight: 780;
  color: var(--bm7-ink);
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.bm100-rw-node-score .bm7-ico{
  color: var(--bm7-gold);
}
.bm100-rw-node-date{
  font-size: 12px;
  color: var(--bm7-ink-3);
  font-variant-numeric: tabular-nums;
}
.bm100-rw-arrow{
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--bm7-ink-3);
  padding: 0 2px;
}
.bm100-rw-delta-mini{
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.bm100-rw-delta-mini.is-up{ color: var(--bm7-ok); }
.bm100-rw-delta-mini.is-down{ color: var(--bm7-live); }
.bm100-rw-delta-mini.is-flat{ color: var(--bm7-ink-3); }

/* 顶栏动作条 */
.bm100-rw-actions-bar{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm100-rw-actions-left{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bm100-rw-hint{
  font-size: 12px;
  color: var(--bm7-ink-3);
}

/* 按钮清零与主题态 */
.modal.bm100-rewatch-modal button.bm100-rw-btn{
  appearance: none !important;
  height: auto !important;
  min-height: 32px !important;
  padding: 6px 13px !important;
  border-radius: 10px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface) !important;
  color: var(--bm7-ink) !important;
  box-shadow: none !important;
  font-size: 12.5px !important;
  font-weight: 620 !important;
  cursor: pointer !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 6px !important;
  white-space: nowrap !important;
  transition: background .14s ease, border-color .14s ease, opacity .14s ease !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-btn:hover:not(:disabled){
  background: var(--bm7-surface-2) !important;
  border-color: color-mix(in srgb, var(--bm7-accent) 44%, var(--bm7-line)) !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-btn.is-primary{
  background: var(--bm7-accent) !important;
  border-color: var(--bm7-accent) !important;
  color: var(--bm7-accent-ink, #fff) !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-btn.is-primary:hover:not(:disabled){
  filter: brightness(1.06);
}
.modal.bm100-rewatch-modal button.bm100-rw-btn.is-subtle{
  background: transparent !important;
  border-color: transparent !important;
  color: var(--bm7-ink-2) !important;
  padding: 4px 8px !important;
  min-height: 28px !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-btn.is-subtle:hover:not(:disabled){
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-btn.is-danger{
  color: var(--bm7-live) !important;
  border-color: color-mix(in srgb, var(--bm7-live) 36%, var(--bm7-line)) !important;
  background: color-mix(in srgb, var(--bm7-live) 10%, var(--bm7-surface)) !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-btn:disabled{
  opacity: 0.55 !important;
  cursor: not-allowed !important;
}

/* 编辑 / 新增表单卡 */
.bm100-rw-form{
  padding: 16px;
  border-radius: 14px;
  background: var(--bm7-surface);
  border: 1px solid color-mix(in srgb, var(--bm7-accent) 34%, var(--bm7-line));
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bm100-rw-form-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bm100-rw-form-title{
  font-size: 14px;
  font-weight: 720;
  color: var(--bm7-ink);
}
.bm100-rw-grid{
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.bm100-rw-field{
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.bm100-rw-field.is-full{
  grid-column: 1 / -1;
}
.bm100-rw-label{
  font-size: 12.5px;
  font-weight: 640;
  color: var(--bm7-ink-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.bm100-rw-label-hint{
  font-size: 12px;
  font-weight: 500;
  color: var(--bm7-accent);
  font-variant-numeric: tabular-nums;
}
.modal.bm100-rewatch-modal input.bm100-rw-input,
.modal.bm100-rewatch-modal textarea.bm100-rw-textarea{
  width: 100% !important;
  box-sizing: border-box !important;
  border-radius: 9px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  font-size: 13px !important;
  padding: 7px 10px !important;
  box-shadow: none !important;
}
.modal.bm100-rewatch-modal input.bm100-rw-input{
  height: 34px !important;
}
.modal.bm100-rewatch-modal textarea.bm100-rw-textarea{
  min-height: 76px !important;
  resize: vertical !important;
  line-height: 1.55 !important;
}
.modal.bm100-rewatch-modal input.bm100-rw-input:focus,
.modal.bm100-rewatch-modal textarea.bm100-rw-textarea:focus{
  outline: none !important;
  border-color: var(--bm7-accent) !important;
}
.bm100-rw-input-row{
  display: flex;
  align-items: center;
  gap: 6px;
}
.bm100-rw-input-row input.bm100-rw-input{
  flex: 1 1 auto;
  min-width: 0;
}
.bm100-rw-seg{
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bm7-surface-2);
  border: 1px solid var(--bm7-line);
  width: fit-content;
}
.modal.bm100-rewatch-modal button.bm100-rw-seg-btn{
  appearance: none !important;
  height: 28px !important;
  padding: 0 12px !important;
  border-radius: 7px !important;
  border: 1px solid transparent !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--bm7-ink-2) !important;
  font-size: 12.5px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
}
.modal.bm100-rewatch-modal button.bm100-rw-seg-btn.is-active{
  background: var(--bm7-surface) !important;
  color: var(--bm7-ink) !important;
  border-color: var(--bm7-line) !important;
}
.bm100-rw-form-foot{
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

/* 历次重温时间线卡片 */
.bm100-rw-list{
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bm100-rw-card{
  padding: 14px 16px;
  border-radius: 13px;
  background: var(--bm7-surface);
  border: 1px solid var(--bm7-line);
  border-left: 3px solid var(--bm7-accent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bm100-rw-card.is-done{
  border-left-color: var(--bm7-gold);
}
.bm100-rw-card-top{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.bm100-rw-card-left{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.bm100-rw-card-round{
  font-size: 14.5px;
  font-weight: 760;
  color: var(--bm7-ink);
}
.bm100-rw-card-meta{
  font-size: 12.5px;
  color: var(--bm7-ink-2);
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
}
.bm100-rw-card-actions{
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.bm100-rw-card-note{
  padding: 9px 12px;
  border-radius: 9px;
  background: var(--bm7-surface-2);
  color: var(--bm7-ink);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.bm100-rw-empty{
  padding: 28px 18px;
  border-radius: 14px;
  background: var(--bm7-surface);
  border: 1px dashed var(--bm7-line);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--bm7-ink-2);
}
.bm100-rw-empty-title{
  font-size: 14px;
  font-weight: 700;
  color: var(--bm7-ink);
}
.bm100-rw-empty-desc{
  font-size: 12.5px;
  max-width: 440px;
  color: var(--bm7-ink-2);
}

@media (max-width: 600px){
  .modal.bm100-rewatch-modal{
    width: 96vw !important;
    max-width: 96vw !important;
    max-height: 90vh !important;
    border-radius: 14px !important;
  }
  .bm100-rw-header{
    padding: 14px 52px 12px 14px;
    gap: 10px;
  }
  .bm100-rw-body{
    padding: 14px;
    gap: 12px;
  }
  .bm100-rw-grid{
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .bm100-rw-node{
    min-width: 96px;
    padding: 8px 10px;
  }
  .bm100-rw-actions-bar{
    flex-direction: column;
    align-items: stretch;
  }
  .bm100-rw-actions-left{
    flex: 0 0 auto;
  }
  .bm100-rw-form-foot{
    justify-content: stretch;
  }
  .bm100-rw-form-foot button.bm100-rw-btn{
    flex: 1 1 auto;
  }
}
`;

function ensureRewatchModalStyle(targetDoc = null) {
  const docs = [];
  if (typeof document !== "undefined" && document?.head) docs.push(document);
  if (targetDoc && targetDoc !== document && targetDoc.head) docs.push(targetDoc);
  for (const doc of docs) {
    let styleEl = doc.getElementById(REWATCH_MODAL_STYLE_ID);
    if (!styleEl) {
      styleEl = doc.createElement("style");
      styleEl.id = REWATCH_MODAL_STYLE_ID;
      doc.head.appendChild(styleEl);
    }
    if (styleEl.textContent !== REWATCH_MODAL_CSS) {
      styleEl.textContent = REWATCH_MODAL_CSS;
    }
  }
}

/* ==================== 多轮重刷历程弹窗 ==================== */

function openRewatchHistoryModal(plugin, item, options = {}) {
  const ModalClass = globalThis.__BangumiManagerModal;
  const NoticeClass = globalThis.__BangumiManagerNotice;
  if (!ModalClass || !item) return null;

  ensureRewatchModalStyle();

  class RewatchHistoryModal extends ModalClass {
    constructor(app) {
      super(app);
      this.plugin = plugin;
      this.item = item;
      this.onChanged = options.onChanged || options.onUpdated || null;
      this.rewatches = sortAndNormalizeRewatches(item.rewatches);
      this.editingId = null;
      this.composerOpen = Boolean(options.autoOpenComposer);
      this.confirmDeleteId = null;
      this.saving = false;
      this.draft = this.createDraft("active");
    }

    getNextRoundNumber() {
      let maxRound = 1;
      for (const r of this.rewatches) {
        if (r.round > maxRound) maxRound = r.round;
      }
      return maxRound + 1;
    }

    getTotalEpisodesNum() {
      const n = parseInt(this.item?.totalEpisodes, 10);
      return Number.isFinite(n) && n > 0 ? n : null;
    }

    createDraft(mode = "active", existing = null) {
      const today = getTodayIsoDate();
      const totalEp = this.getTotalEpisodesNum();
      if (existing) {
        return {
          id: existing.id,
          round: existing.round,
          status: existing.status,
          startDate: existing.startDate || "",
          endDate: existing.endDate || "",
          progressEp: existing.progressEp !== null ? String(existing.progressEp) : "",
          score: existing.score !== null ? existing.score.toFixed(1) : "",
          note: existing.note || ""
        };
      }
      const nextRound = this.getNextRoundNumber();
      if (mode === "completed") {
        return {
          id: "",
          round: nextRound,
          status: "已重温",
          startDate: today,
          endDate: today,
          progressEp: totalEp ? String(totalEp) : String(Number(this.item?.watchedEpisodes) || ""),
          score: "",
          note: ""
        };
      }
      return {
        id: "",
        round: nextRound,
        status: "重温中",
        startDate: today,
        endDate: "",
        progressEp: "1",
        score: "",
        note: ""
      };
    }

    async onOpen() {
      ensureRewatchModalStyle(this.modalEl?.ownerDocument || document);
      this.modalEl.addClass("bm100-rewatch-modal");
      const appearance = v07Themes.normalizeAppearance(this.plugin?.settings?.archiveAppearance);
      v07Themes.applyTheme(this.modalEl, appearance);

      if (this.item?.file && this.plugin?.app?.vault) {
        try {
          const content = await this.plugin.app.vault.read(this.item.file);
          this.rewatches = parseNoteRewatchesSection(content);
          this.item.rewatches = this.rewatches;
        } catch (_) {}
      }
      if (this.composerOpen && !this.editingId) {
        this.draft = this.createDraft(options.initialMode || "active");
      }
      this.render();
    }

    onClose() {
      this.contentEl.empty();
    }

    async persistRewatches(nextList, reasonMsg) {
      if (this.saving) return false;
      this.saving = true;
      this.render();
      try {
        const res = await saveAnimeRewatchesToNote(this.plugin, this.item, nextList, reasonMsg);
        if (res && res.ok) {
          this.rewatches = res.rewatches;
          this.confirmDeleteId = null;
          if (typeof this.onChanged === "function") {
            try {
              this.onChanged(this.item, res.rewatches, res.summary);
            } catch (_) {}
          }
          if (NoticeClass && reasonMsg) {
            new NoticeClass(reasonMsg, 3200);
          }
          return true;
        }
        return false;
      } finally {
        this.saving = false;
        this.render();
      }
    }

    async handleSubmitDraft() {
      const roundNum = Math.max(2, Math.min(99, parseInt(this.draft.round, 10) || this.getNextRoundNumber()));
      const rawScore = String(this.draft.score || "").trim();
      let scoreVal = null;
      if (rawScore) {
        const parsed = Number(rawScore);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10) {
          if (NoticeClass) new NoticeClass("评分请输入 0.1 到 10 之间的数字，或留空。");
          return;
        }
        scoreVal = Math.round(parsed * 10) / 10;
      }

      const rawEp = String(this.draft.progressEp || "").trim();
      let epVal = null;
      if (rawEp !== "") {
        const parsedEp = parseInt(rawEp, 10);
        if (!Number.isFinite(parsedEp) || parsedEp < 0) {
          if (NoticeClass) new NoticeClass("进度话数请输入非负整数。");
          return;
        }
        epVal = parsedEp;
      }

      const startDate = normalizeIsoDate(this.draft.startDate);
      let endDate = normalizeIsoDate(this.draft.endDate);
      if (this.draft.status === "已重温" && !endDate && startDate) {
        endDate = getTodayIsoDate();
      }

      const entry = normalizeRewatchEntry({
        id: this.editingId || `rw_${roundNum}_${Date.now().toString(36)}`,
        round: roundNum,
        status: this.draft.status,
        startDate,
        endDate: this.draft.status === "重温中" ? "" : endDate,
        progressEp: epVal,
        score: scoreVal,
        note: this.draft.note
      });

      const nextList = this.editingId
        ? this.rewatches.map((r) => (r.id === this.editingId ? entry : r))
        : [...this.rewatches, entry];

      const actionLabel = this.editingId ? `已更新《${this.item.name}》${entry.roundLabel}记录` : `已记下《${this.item.name}》${entry.roundLabel}历程`;
      const ok = await this.persistRewatches(nextList, actionLabel);
      if (ok) {
        this.composerOpen = false;
        this.editingId = null;
        this.render();
      }
    }

    renderHeader(summary) {
      const coverUrl =
        this.item.cover && typeof this.plugin?.getCoverResourceUrl === "function"
          ? this.plugin.getCoverResourceUrl(this.item.cover, this.item.file?.path || "")
          : "";
      const coverBox = v07Core.h("div.bm100-rw-cover", [
        v07Core.coverEl(coverUrl, this.item.name || "番剧", "")
      ]);
      const firstScoreTxt =
        summary.firstWatchScore !== null ? `初看 ★ ${summary.firstWatchScore.toFixed(1)}` : "初看未评分";
      const totalEp = this.getTotalEpisodesNum();
      const epTxt = totalEp ? `全 ${totalEp} 话` : this.item.watchedEpisodes ? `已看 ${this.item.watchedEpisodes} 话` : "";
      const subParts = [this.item.state || "已收录", epTxt, firstScoreTxt].filter(Boolean);

      const pillCls =
        summary.trendDirection === "up"
          ? "is-up"
          : summary.trendDirection === "down"
          ? "is-down"
          : summary.rewatchCount > 0
          ? "is-accent"
          : "";

      return v07Core.h("header.bm100-rw-header", [
        coverBox,
        v07Core.h("div.bm100-rw-head-meta", [
          v07Core.h("div.bm100-rw-title-row", [
            v07Core.h("h2.bm100-rw-title", [
              rwIcon("repeat", 18),
              v07Core.h("span", { text: `《${this.item.name || "未命名番剧"}》重刷历程` })
            ]),
            summary.badgeText
              ? v07Core.h("span.bm100-rw-pill", { cls: pillCls, text: summary.badgeText })
              : null
          ]),
          v07Core.h("div.bm100-rw-sub", { text: subParts.join(" · ") })
        ])
      ]);
    }

    renderEvolutionRibbon(summary) {
      const trackChildren = [];
      summary.trajectory.forEach((node, idx) => {
        if (idx > 0) {
          const deltaCls =
            node.deltaFromFirst === null
              ? ""
              : node.deltaFromFirst > 0
              ? "is-up"
              : node.deltaFromFirst < 0
              ? "is-down"
              : "is-flat";
          trackChildren.push(
            v07Core.h("div.bm100-rw-arrow", [
              node.deltaText
                ? v07Core.h("span.bm100-rw-delta-mini", { cls: deltaCls, text: node.deltaText })
                : null,
              rwIcon("arrowRight", 15)
            ])
          );
        }
        const isLatest = idx === summary.trajectory.length - 1 && summary.rewatchCount > 0;
        trackChildren.push(
          v07Core.h("div.bm100-rw-node", { cls: isLatest ? "is-latest" : "" }, [
            v07Core.h("div.bm100-rw-node-top", [
              v07Core.h("span.bm100-rw-node-label", { text: node.label }),
              v07Core.h("span", { text: node.status || "" })
            ]),
            v07Core.h("div.bm100-rw-node-score", [
              rwIcon("star", 14),
              v07Core.h("span", {
                text: node.score !== null ? node.score.toFixed(1) : "未评分"
              })
            ]),
            v07Core.h("div.bm100-rw-node-date", {
              text: node.date || (idx === 0 ? "首次记录" : "日期待填")
            })
          ])
        );
      });

      return v07Core.h("section.bm100-rw-ribbon", [
        v07Core.h("div.bm100-rw-ribbon-head", [
          v07Core.h("div.bm100-rw-ribbon-title", [
            rwIcon("trend", 15),
            v07Core.h("span", { text: "评分与心境流变" })
          ]),
          v07Core.h("span.bm100-rw-ribbon-summary", { text: summary.summaryLine })
        ]),
        v07Core.h("div.bm100-rw-track", trackChildren)
      ]);
    }

    renderComposer(summary) {
      if (!this.composerOpen) return null;
      const totalEp = this.getTotalEpisodesNum();
      const firstScore = summary.firstWatchScore;

      const scoreHintEl = v07Core.h("span.bm100-rw-label-hint");
      const updateScoreHint = () => {
        const s = normalizeOptionalScore(this.draft.score);
        if (s !== null && firstScore !== null) {
          const diff = Math.round((s - firstScore) * 100) / 100;
          scoreHintEl.textContent =
            Math.abs(diff) < 0.001
              ? "与初看持平"
              : diff > 0
              ? `较初看 +${diff.toFixed(1)}`
              : `较初看 ${diff.toFixed(1)}`;
        } else {
          scoreHintEl.textContent = "支持 0.1 小数，可留空";
        }
      };
      updateScoreHint();

      const roundInput = v07Core.h("input.bm100-rw-input", {
        attr: { type: "number", min: "2", max: "99", step: "1", value: String(this.draft.round) },
        on: {
          input: (e) => {
            this.draft.round = e.target.value;
          }
        }
      });

      const statusSeg = v07Core.h("div.bm100-rw-seg", [
        ...["重温中", "已重温"].map((st) =>
          v07Core.h(
            "button.bm100-rw-seg-btn",
            {
              cls: this.draft.status === st ? "is-active" : "",
              attr: { type: "button" },
              on: {
                click: () => {
                  this.draft.status = st;
                  if (st === "已重温" && !this.draft.endDate) {
                    this.draft.endDate = getTodayIsoDate();
                  }
                  if (st === "已重温" && totalEp && !this.draft.progressEp) {
                    this.draft.progressEp = String(totalEp);
                  }
                  this.render();
                }
              }
            },
            [st]
          )
        )
      ]);

      const epInput = v07Core.h("input.bm100-rw-input", {
        attr: {
          type: "number",
          min: "0",
          step: "1",
          placeholder: totalEp ? `共 ${totalEp} 话` : "话数",
          value: String(this.draft.progressEp ?? "")
        },
        on: {
          input: (e) => {
            this.draft.progressEp = e.target.value;
          }
        }
      });

      const scoreInput = v07Core.h("input.bm100-rw-input", {
        attr: {
          type: "number",
          min: "0.1",
          max: "10",
          step: "0.1",
          placeholder: "例如 9.4",
          value: String(this.draft.score ?? "")
        },
        on: {
          input: (e) => {
            this.draft.score = e.target.value;
            updateScoreHint();
          }
        }
      });

      const startInput = v07Core.h("input.bm100-rw-input", {
        attr: { type: "date", value: this.draft.startDate || "" },
        on: {
          input: (e) => {
            this.draft.startDate = e.target.value;
          }
        }
      });

      const endInput = v07Core.h("input.bm100-rw-input", {
        attr: {
          type: "date",
          value: this.draft.endDate || "",
          disabled: this.draft.status === "重温中" ? true : false
        },
        on: {
          input: (e) => {
            this.draft.endDate = e.target.value;
          }
        }
      });

      const noteArea = v07Core.h("textarea.bm100-rw-textarea", {
        attr: {
          placeholder: "记录这一轮重刷时的心境变化、新发现的伏笔或印象最深的一幕……"
        },
        on: {
          input: (e) => {
            this.draft.note = e.target.value;
          }
        }
      });
      noteArea.value = this.draft.note || "";

      return v07Core.h("section.bm100-rw-form", [
        v07Core.h("div.bm100-rw-form-head", [
          v07Core.h("span.bm100-rw-form-title", {
            text: this.editingId
              ? `编辑 ${formatRoundLabel(this.draft.round)} 记录`
              : `登记 ${formatRoundLabel(this.draft.round)} 重温历程`
          })
        ]),
        v07Core.h("div.bm100-rw-grid", [
          v07Core.h("div.bm100-rw-field", [
            v07Core.h("label.bm100-rw-label", ["重刷轮次（2 = 二刷）"]),
            roundInput
          ]),
          v07Core.h("div.bm100-rw-field", [
            v07Core.h("label.bm100-rw-label", ["当前状态"]),
            statusSeg
          ]),
          v07Core.h("div.bm100-rw-field", [
            v07Core.h("label.bm100-rw-label", [
              "本轮进度（话）",
              totalEp ? v07Core.h("span.bm100-rw-label-hint", { text: `全 ${totalEp} 话` }) : null
            ]),
            v07Core.h("div.bm100-rw-input-row", [
              epInput,
              totalEp
                ? v07Core.h(
                    "button.bm100-rw-btn",
                    {
                      attr: { type: "button", title: "填满全集" },
                      on: {
                        click: () => {
                          this.draft.progressEp = String(totalEp);
                          epInput.value = String(totalEp);
                        }
                      }
                    },
                    ["全集"]
                  )
                : null
            ])
          ]),
          v07Core.h("div.bm100-rw-field", [
            v07Core.h("label.bm100-rw-label", ["本轮评分", scoreHintEl]),
            scoreInput
          ]),
          v07Core.h("div.bm100-rw-field", [
            v07Core.h("label.bm100-rw-label", ["开始日期"]),
            startInput
          ]),
          v07Core.h("div.bm100-rw-field", [
            v07Core.h("label.bm100-rw-label", [
              "完成日期",
              this.draft.status === "重温中"
                ? v07Core.h("span.bm100-rw-label-hint", { text: "重温中无需填写" })
                : null
            ]),
            endInput
          ]),
          v07Core.h("div.bm100-rw-field.is-full", [
            v07Core.h("label.bm100-rw-label", ["当轮重刷感言"]),
            noteArea
          ])
        ]),
        v07Core.h("div.bm100-rw-form-foot", [
          v07Core.h(
            "button.bm100-rw-btn",
            {
              attr: { type: "button", disabled: this.saving },
              on: {
                click: () => {
                  this.composerOpen = false;
                  this.editingId = null;
                  this.render();
                }
              }
            },
            ["取消"]
          ),
          v07Core.h(
            "button.bm100-rw-btn.is-primary",
            {
              attr: { type: "button", disabled: this.saving },
              on: { click: () => this.handleSubmitDraft() }
            },
            [rwIcon("check", 14), v07Core.h("span", { text: this.saving ? "保存中…" : "写入笔记" })]
          )
        ])
      ]);
    }

    renderRoundCards(summary) {
      if (this.rewatches.length === 0) {
        return v07Core.h("div.bm100-rw-empty", [
          rwIcon("repeat", 26),
          v07Core.h("div.bm100-rw-empty-title", { text: "还没有记录过重刷历程" }),
          v07Core.h("div.bm100-rw-empty-desc", {
            text: "未重刷的作品不会修改你的原始笔记；当你开启二刷或补录过往重温时，会自动在笔记中维护整洁的「## 重刷记录」段落。"
          })
        ]);
      }

      const totalEp = this.getTotalEpisodesNum();
      const firstScore = summary.firstWatchScore;
      const cards = [];

      // 展示按最新轮次优先（最新在最上面便于续看 +1），持久化始终按轮次升序
      const displayList = [...this.rewatches].sort((a, b) => b.round - a.round);
      for (const rw of displayList) {
        const isDone = rw.status === "已重温";
        const dateRange =
          rw.startDate && rw.endDate
            ? `${rw.startDate} ~ ${rw.endDate}`
            : rw.startDate
            ? `${rw.startDate} 起`
            : rw.endDate
            ? `至 ${rw.endDate}`
            : "日期未填";
        const epText =
          rw.progressEp !== null
            ? totalEp
              ? `第 ${rw.progressEp} / ${totalEp} 话`
              : `已看 ${rw.progressEp} 话`
            : "";

        let deltaBadge = null;
        if (firstScore !== null && rw.score !== null) {
          const d = Math.round((rw.score - firstScore) * 100) / 100;
          const cls = Math.abs(d) < 0.001 ? "" : d > 0 ? "is-up" : "is-down";
          const txt = Math.abs(d) < 0.001 ? "与初看持平" : d > 0 ? `较初看 +${d.toFixed(1)}` : `较初看 ${d.toFixed(1)}`;
          deltaBadge = v07Core.h("span.bm100-rw-pill", { cls, text: txt });
        }

        const isConfirmingDel = this.confirmDeleteId === rw.id;
        const cardActions = [];

        if (!isDone) {
          cardActions.push(
            v07Core.h(
              "button.bm100-rw-btn.is-subtle",
              {
                attr: { type: "button", title: "本轮重温进度 +1 话", disabled: this.saving },
                on: {
                  click: async () => {
                    const nextEp = (rw.progressEp || 0) + 1;
                    const reachedEnd = Boolean(totalEp && nextEp >= totalEp);
                    const nextList = this.rewatches.map((r) =>
                      r.id === rw.id
                        ? Object.assign({}, r, {
                            progressEp: totalEp ? Math.min(totalEp, nextEp) : nextEp,
                            status: reachedEnd ? "已重温" : r.status,
                            endDate: reachedEnd ? r.endDate || getTodayIsoDate() : r.endDate
                          })
                        : r
                    );
                    await this.persistRewatches(
                      nextList,
                      reachedEnd
                        ? `《${this.item.name}》${rw.roundLabel}已看完第 ${totalEp} 话并标记已重温`
                        : `《${this.item.name}》${rw.roundLabel}进度推进至第 ${nextEp} 话`
                    );
                  }
                }
              },
              [rwIcon("plus", 13), v07Core.h("span", { text: "+1 话" })]
            )
          );
          cardActions.push(
            v07Core.h(
              "button.bm100-rw-btn.is-subtle",
              {
                attr: { type: "button", title: "标记本轮已重温", disabled: this.saving },
                on: {
                  click: async () => {
                    const nextList = this.rewatches.map((r) =>
                      r.id === rw.id
                        ? Object.assign({}, r, {
                            status: "已重温",
                            endDate: r.endDate || getTodayIsoDate(),
                            progressEp: totalEp || r.progressEp
                          })
                        : r
                    );
                    await this.persistRewatches(nextList, `《${this.item.name}》${rw.roundLabel}已标记为已重温`);
                  }
                }
              },
              [rwIcon("check", 13), v07Core.h("span", { text: "完成" })]
            )
          );
        }

        cardActions.push(
          v07Core.h(
            "button.bm100-rw-btn.is-subtle",
            {
              attr: { type: "button", disabled: this.saving },
              on: {
                click: () => {
                  this.editingId = rw.id;
                  this.draft = this.createDraft("edit", rw);
                  this.composerOpen = true;
                  this.confirmDeleteId = null;
                  this.render();
                }
              }
            },
            [rwIcon("pen", 13), v07Core.h("span", { text: "编辑" })]
          )
        );

        if (isConfirmingDel) {
          cardActions.push(
            v07Core.h(
              "button.bm100-rw-btn.is-danger",
              {
                attr: { type: "button", disabled: this.saving },
                on: {
                  click: async () => {
                    const nextList = this.rewatches.filter((r) => r.id !== rw.id);
                    await this.persistRewatches(nextList, `已删除《${this.item.name}》${rw.roundLabel}记录`);
                  }
                }
              },
              ["确认删除"]
            )
          );
          cardActions.push(
            v07Core.h(
              "button.bm100-rw-btn.is-subtle",
              {
                attr: { type: "button" },
                on: {
                  click: () => {
                    this.confirmDeleteId = null;
                    this.render();
                  }
                }
              },
              ["取消"]
            )
          );
        } else {
          cardActions.push(
            v07Core.h(
              "button.bm100-rw-btn.is-subtle",
              {
                attr: { type: "button", title: "删除此轮记录", disabled: this.saving },
                on: {
                  click: () => {
                    this.confirmDeleteId = rw.id;
                    this.render();
                  }
                }
              },
              [rwIcon("trash", 13)]
            )
          );
        }

        cards.push(
          v07Core.h("article.bm100-rw-card", { cls: isDone ? "is-done" : "" }, [
            v07Core.h("div.bm100-rw-card-top", [
              v07Core.h("div.bm100-rw-card-left", [
                v07Core.h("span.bm100-rw-card-round", { text: rw.roundLabel }),
                v07Core.h("span.bm100-rw-pill", {
                  cls: isDone ? "is-gold" : "is-accent",
                  text: rw.status
                }),
                rw.score !== null
                  ? v07Core.h("span.bm100-rw-pill", {
                      cls: "is-gold",
                      text: `★ ${rw.score.toFixed(1)}`
                    })
                  : null,
                deltaBadge
              ]),
              v07Core.h("div.bm100-rw-card-actions", cardActions)
            ]),
            v07Core.h("div.bm100-rw-card-meta", [
              v07Core.h("span", { text: dateRange }),
              epText ? v07Core.h("span", { text: epText }) : null
            ]),
            rw.note ? v07Core.h("div.bm100-rw-card-note", { text: rw.note }) : null
          ])
        );
      }

      return v07Core.h("section.bm100-rw-list", cards);
    }

    render() {
      this.contentEl.empty();
      const summary = computeRewatchEvolutionSummary(this.item, this.rewatches);
      const nextLabel = formatRoundLabel(this.getNextRoundNumber());

      const actionsBar = v07Core.h("div.bm100-rw-actions-bar", [
        v07Core.h("div.bm100-rw-actions-left", [
          v07Core.h(
            "button.bm100-rw-btn.is-primary",
            {
              attr: { type: "button", disabled: this.saving },
              on: {
                click: () => {
                  this.editingId = null;
                  this.draft = this.createDraft("active");
                  this.composerOpen = true;
                  this.confirmDeleteId = null;
                  this.render();
                }
              }
            },
            [rwIcon("play", 13), v07Core.h("span", { text: `开启${nextLabel}重温` })]
          ),
          v07Core.h(
            "button.bm100-rw-btn",
            {
              attr: { type: "button", disabled: this.saving },
              on: {
                click: () => {
                  this.editingId = null;
                  this.draft = this.createDraft("completed");
                  this.composerOpen = true;
                  this.confirmDeleteId = null;
                  this.render();
                }
              }
            },
            [rwIcon("plus", 14), v07Core.h("span", { text: "补录一轮已重温" })]
          )
        ]),
        v07Core.h("span.bm100-rw-hint", {
          text: isMobileEnv() ? "纯文本同步至笔记「重刷记录」" : "实时写入笔记「## 重刷记录」章节，零污染旧笔记"
        })
      ]);

      const shell = v07Core.h("div.bm100-rw-shell", [
        this.renderHeader(summary),
        v07Core.h("div.bm100-rw-body", [
          this.renderEvolutionRibbon(summary),
          actionsBar,
          this.renderComposer(summary),
          this.renderRoundCards(summary)
        ])
      ]);

      this.contentEl.appendChild(shell);
    }
  }

  const modal = new RewatchHistoryModal(plugin.app);
  modal.open();
  return modal;
}

module.exports = {
  REWATCH_MODAL_STYLE_ID,
  formatRoundLabel,
  normalizeRewatchEntry,
  parseNoteRewatchesSection,
  updateNoteRewatchesSection,
  computeRewatchEvolutionSummary,
  getRewatchBadgeText,
  saveAnimeRewatchesToNote,
  openRewatchHistoryModal
};
