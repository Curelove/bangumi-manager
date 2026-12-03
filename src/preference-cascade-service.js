/**
 * 全局默认 + 单番覆写 偏好级联底座（v0.9.9）
 * ------------------------------------------------------------------------
 * 设计原则：
 *   1) 「全局一次设好，单番按需微调」：覆盖保存目录、下载方式、语言桶、封装格式、分辨率、下载弹窗默认视图；
 *   2) 零笔记 YAML 污染：未单独定制的作品不在 Markdown 笔记写任何多余字段，单番覆写统一存在
 *      plugin.settings.animePreferenceOverrides[bindingKey]（与 localMediaBindings 同键且随笔记改名/补绑 ID 自动迁移）；
 *   3) 双向路径兼容：单番设置 saveFolder 时同步兼容笔记「下载路径」字段，恢复默认时自动回落全局路径计算；
 *   4) 跨端安全：零裸 Node 依赖，桌面与移动端均可直接加载运行。
 */
"use strict";

const { normalizeUnicodeNfc } = require("./platform-env.js");

const VALID_DOWNLOADER_IDS = new Set([
  "auto",
  "qb_cli",
  "qb_webui",
  "aria2_rpc",
  "bitcomet",
  "thunder",
  "fdm",
  "system_bt",
  "magnet_copy"
]);

const VALID_LANG_BUCKETS = new Set(["auto", "multi", "chs", "cht", "raw"]);
const VALID_CONTAINERS = new Set(["auto", "mkv", "mp4"]);
const VALID_RESOLUTIONS = new Set(["auto", "1080p", "2160p"]);
const VALID_UI_MODES = new Set(["quick", "pro"]);

const PREFERENCE_FIELD_LABELS = {
  saveFolder: "保存目录",
  downloaderId: "下载方式",
  preferredLangBucket: "字幕语言",
  preferredContainer: "封装格式",
  preferredResolution: "分辨率",
  downloadUiMode: "弹窗视图"
};

const PREFERENCE_KEYS = Object.keys(PREFERENCE_FIELD_LABELS);

const DEFAULT_GLOBAL_PREFS = Object.freeze({
  saveFolder: "",
  downloaderId: "auto",
  preferredLangBucket: "auto",
  preferredContainer: "auto",
  preferredResolution: "auto",
  downloadUiMode: "quick"
});

function normalizeNoteRelKey(rawPath) {
  return normalizeUnicodeNfc(String(rawPath || "").trim())
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
}

/**
 * 与 localMediaIndexService.getAnimeBindingKey 保持 100% 同构的绑定键算法
 */
function getAnimeBindingKey(item) {
  if (!item) return "";
  if (typeof item === "string") return item.trim();
  const sid = String(item.subjectId || "").trim();
  if (sid) return `bgm:${sid}`;
  const notePath = normalizeNoteRelKey(item.file?.path || item.path || "");
  if (notePath) return `note:${notePath}`;
  const title = normalizeUnicodeNfc(String(item.name || "")).trim().toLowerCase();
  return title ? `title:${title}` : "";
}

function getAnimeNoteAliasKey(item) {
  if (!item || typeof item === "string") return "";
  const notePath = normalizeNoteRelKey(item.file?.path || item.path || "");
  return notePath ? `note:${notePath}` : "";
}

function sanitizeFolderSegment(name) {
  return normalizeUnicodeNfc(String(name || "未命名动画"))
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[*"\\/<>:|?]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/[. ]+$/g, "")
    .trim() || "未命名动画";
}

function normalizeFolderValue(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "无" || s === "未设置") return "";
  return s.replace(/\\/g, "/").replace(/\/+$/, "");
}

function normalizeEnumValue(key, raw, fallback) {
  const val = String(raw ?? "").trim().toLowerCase();
  if (key === "downloaderId") return VALID_DOWNLOADER_IDS.has(val) ? val : fallback;
  if (key === "preferredLangBucket") return VALID_LANG_BUCKETS.has(val) ? val : fallback;
  if (key === "preferredContainer") return VALID_CONTAINERS.has(val) ? val : fallback;
  if (key === "preferredResolution") {
    if (val === "4k" || val === "uhd") return "2160p";
    return VALID_RESOLUTIONS.has(val) ? val : fallback;
  }
  if (key === "downloadUiMode") return VALID_UI_MODES.has(val) ? val : fallback;
  if (key === "saveFolder") return normalizeFolderValue(raw);
  return fallback;
}

function ensurePreferenceSettingsShape(plugin) {
  if (!plugin || !plugin.settings || typeof plugin.settings !== "object") return;
  if (
    !plugin.settings.animePreferenceOverrides ||
    typeof plugin.settings.animePreferenceOverrides !== "object" ||
    Array.isArray(plugin.settings.animePreferenceOverrides)
  ) {
    plugin.settings.animePreferenceOverrides = {};
  }
}

/**
 * 基于全局根目录推算单部动画的默认下载目录
 */
function computeDefaultGlobalSaveFolder(plugin, item) {
  const base = normalizeFolderValue(plugin?.settings?.localAnimeRoot || "");
  if (!base) return "";
  if (!item || typeof item === "string") return base;
  const year = String(item.year || new Date().getFullYear()).trim() || String(new Date().getFullYear());
  const season = String(item.season || "10月新番").trim() || "10月新番";
  const safeFolder = sanitizeFolderSegment(item.name || "未命名动画");
  return `${base}/${year}/${season}/${safeFolder}`.replace(/\/{2,}/g, "/");
}

function getGlobalPreferences(plugin, item = null) {
  const s = (plugin && plugin.settings) || {};
  return {
    saveFolder: computeDefaultGlobalSaveFolder(plugin, item),
    downloaderId: normalizeEnumValue("downloaderId", s.defaultDownloaderId, DEFAULT_GLOBAL_PREFS.downloaderId),
    preferredLangBucket: normalizeEnumValue(
      "preferredLangBucket",
      s.preferredLangBucket,
      DEFAULT_GLOBAL_PREFS.preferredLangBucket
    ),
    preferredContainer: normalizeEnumValue(
      "preferredContainer",
      s.preferredContainer,
      DEFAULT_GLOBAL_PREFS.preferredContainer
    ),
    preferredResolution: normalizeEnumValue(
      "preferredResolution",
      s.preferredResolution,
      DEFAULT_GLOBAL_PREFS.preferredResolution
    ),
    downloadUiMode: normalizeEnumValue(
      "downloadUiMode",
      s.downloadUiMode,
      DEFAULT_GLOBAL_PREFS.downloadUiMode
    )
  };
}

function normalizeOverrideRecord(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const key of PREFERENCE_KEYS) {
    if (raw[key] === undefined || raw[key] === null || raw[key] === "") continue;
    if (key === "saveFolder") {
      const f = normalizeFolderValue(raw[key]);
      if (f) clean.saveFolder = f;
    } else {
      const v = normalizeEnumValue(key, raw[key], "");
      if (v) clean[key] = v;
    }
  }
  return clean;
}

function getAnimeOverrideRaw(plugin, itemOrKey) {
  if (!plugin?.settings?.animePreferenceOverrides) return {};
  const map = plugin.settings.animePreferenceOverrides;
  const key = getAnimeBindingKey(itemOrKey);
  if (key && map[key]) {
    return normalizeOverrideRecord(map[key]);
  }
  const alias = getAnimeNoteAliasKey(itemOrKey);
  if (alias && alias !== key && map[alias]) {
    const rec = normalizeOverrideRecord(map[alias]);
    if (key) {
      map[key] = rec;
      delete map[alias];
    }
    return rec;
  }
  return {};
}

function foldersEqual(a, b) {
  const na = normalizeFolderValue(a);
  const nb = normalizeFolderValue(b);
  if (!na && !nb) return true;
  const isWin = typeof process !== "undefined" && process.platform === "win32";
  return isWin ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

/**
 * 解析作品生效偏好（全局默认 + 单番覆写 + 笔记「下载路径」双向兼容）
 */
function resolveAnimePreferences(plugin, item) {
  const bindingKey = getAnimeBindingKey(item);
  const global = getGlobalPreferences(plugin, item);
  const storedOverrides = getAnimeOverrideRaw(plugin, item);
  const effective = Object.assign({}, global);
  const overriddenFields = [];

  for (const key of PREFERENCE_KEYS) {
    if (key === "saveFolder") continue;
    if (storedOverrides[key] !== undefined && storedOverrides[key] !== global[key]) {
      effective[key] = storedOverrides[key];
      overriddenFields.push(key);
    }
  }

  // 保存目录双向兼容：优先单番覆写 saveFolder，其次笔记 downloadPath，再回落全局推算目录
  const noteDownloadPath = normalizeFolderValue(item && typeof item === "object" ? item.downloadPath : "");
  if (storedOverrides.saveFolder) {
    effective.saveFolder = storedOverrides.saveFolder;
    if (!foldersEqual(storedOverrides.saveFolder, global.saveFolder)) {
      overriddenFields.push("saveFolder");
    }
  } else if (noteDownloadPath) {
    effective.saveFolder = noteDownloadPath;
    if (global.saveFolder && !foldersEqual(noteDownloadPath, global.saveFolder)) {
      overriddenFields.push("saveFolder");
    }
  }

  const hasOverrides = overriddenFields.length > 0;
  const fieldLabels = overriddenFields.map((k) => PREFERENCE_FIELD_LABELS[k] || k);
  const badge = hasOverrides
    ? {
        isCustom: true,
        label: "本番独立设置",
        fields: overriddenFields,
        fieldLabels,
        tooltip: `已为本番单独调整：${fieldLabels.join("、")}。点击恢复跟随全局默认。`
      }
    : {
        isCustom: false,
        label: "继承全局",
        fields: [],
        fieldLabels: [],
        tooltip: "当前完全遵循全局下载设置，单番未做额外覆写。"
      };

  return {
    bindingKey,
    global,
    overrides: storedOverrides,
    effective,
    overriddenFields,
    hasOverrides,
    isInherited: !hasOverrides,
    badge
  };
}

/**
 * 保存单番覆写项（与全局一致或传 null/"" 时自动清除该字段，全空则删键保持零冗余）
 */
async function setAnimePreferenceOverride(plugin, item, patch = {}, options = {}) {
  if (!plugin || !patch || typeof patch !== "object") {
    return { ok: false, changed: false, resolved: resolveAnimePreferences(plugin, item) };
  }
  ensurePreferenceSettingsShape(plugin);
  const bindingKey = getAnimeBindingKey(item);
  if (!bindingKey) {
    return { ok: false, changed: false, resolved: resolveAnimePreferences(plugin, item) };
  }

  const global = getGlobalPreferences(plugin, item);
  const next = Object.assign({}, getAnimeOverrideRaw(plugin, item));
  let changed = false;

  for (const key of PREFERENCE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const incoming = patch[key];
    if (incoming === null || incoming === undefined || incoming === "") {
      if (Object.prototype.hasOwnProperty.call(next, key)) {
        delete next[key];
        changed = true;
      }
      continue;
    }
    if (key === "saveFolder") {
      const cleanFolder = normalizeFolderValue(incoming);
      if (!cleanFolder || (global.saveFolder && foldersEqual(cleanFolder, global.saveFolder))) {
        if (Object.prototype.hasOwnProperty.call(next, "saveFolder")) {
          delete next.saveFolder;
          changed = true;
        }
      } else if (next.saveFolder !== cleanFolder) {
        next.saveFolder = cleanFolder;
        changed = true;
      }
    } else {
      const normalized = normalizeEnumValue(key, incoming, "");
      if (!normalized || normalized === global[key]) {
        if (Object.prototype.hasOwnProperty.call(next, key)) {
          delete next[key];
          changed = true;
        }
      } else if (next[key] !== normalized) {
        next[key] = normalized;
        changed = true;
      }
    }
  }

  const map = plugin.settings.animePreferenceOverrides;
  if (Object.keys(next).length === 0) {
    if (Object.prototype.hasOwnProperty.call(map, bindingKey)) {
      delete map[bindingKey];
      changed = true;
    }
  } else {
    map[bindingKey] = next;
  }

  if (changed && options.save !== false && typeof plugin.saveSettings === "function") {
    await plugin.saveSettings().catch(() => {});
  }
  return {
    ok: true,
    changed,
    bindingKey,
    resolved: resolveAnimePreferences(plugin, item)
  };
}

/**
 * 一键清除单番全部覆写，恢复跟随全局默认
 */
async function resetAnimeOverrides(plugin, item, options = {}) {
  if (!plugin) return { ok: false, changed: false };
  ensurePreferenceSettingsShape(plugin);
  const bindingKey = getAnimeBindingKey(item);
  const aliasKey = getAnimeNoteAliasKey(item);
  const map = plugin.settings.animePreferenceOverrides;
  let changed = false;

  if (bindingKey && Object.prototype.hasOwnProperty.call(map, bindingKey)) {
    delete map[bindingKey];
    changed = true;
  }
  if (aliasKey && aliasKey !== bindingKey && Object.prototype.hasOwnProperty.call(map, aliasKey)) {
    delete map[aliasKey];
    changed = true;
  }

  // 若需要同时把笔记内与全局不同的自定义路径恢复为全局路径（由调用方显式控制）
  if (changed && options.save !== false && typeof plugin.saveSettings === "function") {
    await plugin.saveSettings().catch(() => {});
  }
  return {
    ok: true,
    changed,
    bindingKey,
    resolved: resolveAnimePreferences(plugin, item)
  };
}

/**
 * 随动画笔记改名 / 移动或自定义动画补绑 Bangumi ID 同步迁移单番覆写键
 */
function migrateAnimePreferenceOverrideKey(plugin, oldKeyRaw, newKeyRaw) {
  const oldKey = String(oldKeyRaw || "").trim();
  const newKey = String(newKeyRaw || "").trim();
  if (!plugin || !oldKey || !newKey || oldKey === newKey) return false;
  ensurePreferenceSettingsShape(plugin);
  const map = plugin.settings.animePreferenceOverrides;
  if (!Object.prototype.hasOwnProperty.call(map, oldKey)) return false;

  const src = normalizeOverrideRecord(map[oldKey]);
  if (!Object.prototype.hasOwnProperty.call(map, newKey)) {
    if (Object.keys(src).length > 0) {
      map[newKey] = src;
    }
  } else {
    const dst = normalizeOverrideRecord(map[newKey]);
    map[newKey] = Object.assign({}, src, dst);
  }
  delete map[oldKey];
  return true;
}

module.exports = {
  PREFERENCE_KEYS,
  PREFERENCE_FIELD_LABELS,
  DEFAULT_GLOBAL_PREFS,
  VALID_DOWNLOADER_IDS,
  VALID_LANG_BUCKETS,
  VALID_CONTAINERS,
  VALID_RESOLUTIONS,
  VALID_UI_MODES,
  getAnimeBindingKey,
  normalizeFolderValue,
  computeDefaultGlobalSaveFolder,
  ensurePreferenceSettingsShape,
  getGlobalPreferences,
  getAnimeOverrideRaw,
  resolveAnimePreferences,
  setAnimePreferenceOverride,
  resetAnimeOverrides,
  migrateAnimePreferenceOverrideKey
};
