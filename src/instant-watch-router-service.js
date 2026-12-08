"use strict";

/**
 * 即点即看统一路由、观看方式轻抽屉与 3 分钟切回进度协同服务（v1.1.0）
 * -------------------------------------------------------------------------
 * 职责：
 * 1. 组装 Obsidian 宿主适配器（requestUrl + 插件 cache/ 文件读写），严禁将正版映射字典写入 data.json。
 * 2. 提供零网络阻塞的 peekBestWatchAction 供主舞台 / 案头卡 / 画廊卡实时计算诚实按钮文案。
 * 3. 接管无本地视频与移动端播放入口：智能直跳首选源、3500ms 超时防连点、openExternalSchemeWithFallback、
 *    港澳台 -404 温和整季降级，以及贴合 6 套主题的「选择观看方式」轻抽屉。
 * 4. 监听页面回到前台（visibilitychange / window.focus），外部看片满 3 分钟且未标已看时弹出底部温和确认浮条。
 */

const {
  isMobileEnv,
  isDesktopNodeAvailable,
  isIosEnv,
  isTabletEnv,
  openExternalUrlInSystemBrowser,
  openExternalSchemeWithFallback,
  pluginAssetExists,
  readPluginAssetBinary,
  writePluginAssetBinary,
  tryRequireNode,
  normalizeUnicodeNfc
} = require("./platform-env.js");
const noteUtils = require("./note-utils.js");
const watchCatalogCore = require("./watch-source-catalog-core.js");
const nasBridgeSvc = require("./nas-media-bridge-service.js");
const v07Core = require("./v07-core.js");
const { normalizeAppearance, stampMotionAttrs } = require("./v07-themes.js");

let obsidianMod = null;
try {
  obsidianMod = require("obsidian");
} catch (_) {}

const RETURN_PROMPT_THRESHOLD_MS = 3 * 60 * 1000;
const BILI_RESOLVE_TIMEOUT_MS = 3500;
const CLOUD_RESOLVE_TIMEOUT_MS = 3500;

const DEFAULT_INSTANT_WATCH_SETTINGS = {
  defaultActionMode: "smart", // "smart" | "official" | "animeko" | "kazumi" | "ask"
  checkInPromptEnabled: true,
  perAnimeOverrides: {},
  customTemplates: []
};

/* ==================== 设置规范化与单番偏好记忆 ==================== */

function getWatchBindingKey(item) {
  if (!item) return "";
  const sid = String(item.subjectId || "").trim();
  if (sid) return `bgm:${sid}`;
  const notePath = normalizeUnicodeNfc(String(item.file?.path || item.path || "")).trim().replace(/\\/g, "/");
  if (notePath) return `note:${notePath}`;
  const title = normalizeUnicodeNfc(String(item.name || "")).trim().toLowerCase();
  return title ? `title:${title}` : "";
}

function normalizeActionMode(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "official" || s === "animeko" || s === "kazumi" || s === "ask") return s;
  return "smart";
}

function ensureInstantWatchSettings(plugin) {
  if (!plugin || !plugin.settings || typeof plugin.settings !== "object") {
    return Object.assign({}, DEFAULT_INSTANT_WATCH_SETTINGS, { perAnimeOverrides: {}, customTemplates: [] });
  }
  const raw =
    plugin.settings.instantWatch &&
    typeof plugin.settings.instantWatch === "object" &&
    !Array.isArray(plugin.settings.instantWatch)
      ? plugin.settings.instantWatch
      : {};
  const target =
    plugin.settings.instantWatch &&
    typeof plugin.settings.instantWatch === "object" &&
    !Array.isArray(plugin.settings.instantWatch)
      ? plugin.settings.instantWatch
      : (plugin.settings.instantWatch = {});

  const overrides =
    raw.perAnimeOverrides && typeof raw.perAnimeOverrides === "object" && !Array.isArray(raw.perAnimeOverrides)
      ? raw.perAnimeOverrides
      : {};

  Object.assign(target, {
    defaultActionMode: normalizeActionMode(raw.defaultActionMode),
    checkInPromptEnabled: raw.checkInPromptEnabled !== false,
    perAnimeOverrides: overrides,
    customTemplates: watchCatalogCore.normalizeCustomTemplateSlots(raw.customTemplates)
  });
  return target;
}

function getAnimeWatchOverride(plugin, item) {
  const iw = ensureInstantWatchSettings(plugin);
  const key = getWatchBindingKey(item);
  if (key && iw.perAnimeOverrides[key] && typeof iw.perAnimeOverrides[key] === "object") {
    return iw.perAnimeOverrides[key];
  }
  const notePath = normalizeUnicodeNfc(String(item?.file?.path || item?.path || "")).trim().replace(/\\/g, "/");
  if (notePath) {
    const alias = `note:${notePath}`;
    if (iw.perAnimeOverrides[alias] && typeof iw.perAnimeOverrides[alias] === "object") {
      return iw.perAnimeOverrides[alias];
    }
  }
  return null;
}

async function setAnimeWatchOverride(plugin, item, overrideObj) {
  const iw = ensureInstantWatchSettings(plugin);
  const key = getWatchBindingKey(item);
  if (!key) return false;
  if (!overrideObj) {
    delete iw.perAnimeOverrides[key];
  } else {
    iw.perAnimeOverrides[key] = Object.assign({}, overrideObj, { updatedAtMs: Date.now() });
  }
  if (typeof plugin?.saveSettings === "function") {
    await plugin.saveSettings().catch(() => {});
  }
  return true;
}

/* ==================== 宿主 I/O 适配器与正版映射独立缓存 ==================== */

function createCatalogHostAdapter(plugin, opts = {}) {
  const defaultTimeout = Math.max(2000, Number(opts.timeoutMs) || 8000);
  return {
    nowMs: () => Date.now(),
    async fetchJson(url, reqOpts = {}) {
      const timeoutMs = Math.max(1500, Number(reqOpts.timeoutMs) || defaultTimeout);
      const reqUrlFn = obsidianMod && typeof obsidianMod.requestUrl === "function" ? obsidianMod.requestUrl : null;
      if (reqUrlFn) {
        let timer = null;
        try {
          const p = reqUrlFn({
            url,
            method: reqOpts.method || "GET",
            headers: Object.assign({ Accept: "application/json" }, reqOpts.headers || {}),
            throw: false
          });
          p.catch(() => {});
          const resp = await Promise.race([
            p,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("请求超时")), timeoutMs);
            })
          ]);
          const status = Number(resp?.status) || 0;
          let data = resp?.json;
          if (data === undefined && typeof resp?.text === "string" && resp.text.trim()) {
            try { data = JSON.parse(resp.text); } catch (_) { data = null; }
          }
          return { ok: status >= 200 && status < 300, status, data, text: resp?.text || "" };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      if (typeof fetch === "function") {
        let timer = null;
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        if (ctrl) timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeoutMs);
        try {
          const resp = await fetch(url, {
            method: reqOpts.method || "GET",
            headers: Object.assign({ Accept: "application/json" }, reqOpts.headers || {}),
            signal: ctrl ? ctrl.signal : undefined
          });
          const data = await resp.json().catch(() => null);
          return { ok: resp.ok, status: resp.status, data };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      return { ok: false, status: 0, data: null };
    },
    async readCacheJson(relKey) {
      if (!plugin) return null;
      try {
        if (!(await pluginAssetExists(plugin, relKey))) return null;
        const ab = await readPluginAssetBinary(plugin, relKey);
        const text = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8").decode(ab) : "";
        return text ? JSON.parse(text) : null;
      } catch (_) {
        return null;
      }
    },
    async writeCacheJson(relKey, data) {
      if (!plugin) return false;
      try {
        const jsonStr = JSON.stringify(data);
        const bytes = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(jsonStr) : null;
        if (!bytes) return false;
        await writePluginAssetBinary(plugin, relKey, bytes);
        return true;
      } catch (_) {
        return false;
      }
    }
  };
}

function getOnairMapStatus(plugin) {
  const m = plugin?._bm11OnairMap || null;
  if (!m || !m.bySubject) {
    return { loaded: false, subjectCount: 0, updatedAtMs: 0 };
  }
  return {
    loaded: true,
    subjectCount: Number(m.subjectCount) || Object.keys(m.bySubject).length,
    updatedAtMs: Number(m.updatedAtMs) || 0
  };
}

function warmupOnairMapInBackground(plugin, onReady = null) {
  if (!plugin || plugin.unloaded) return Promise.resolve(null);
  if (plugin._bm11OnairMap && watchCatalogCore.isOnairMapFresh(plugin._bm11OnairMap)) {
    return Promise.resolve(plugin._bm11OnairMap);
  }
  if (plugin._bm11OnairWarmupPromise) {
    if (typeof onReady === "function") {
      plugin._bm11OnairWarmupPromise.then((m) => {
        if (m && !plugin.unloaded) onReady(m);
      }).catch(() => {});
    }
    return plugin._bm11OnairWarmupPromise;
  }

  const adapter = createCatalogHostAdapter(plugin);
  const job = (async () => {
    try {
      // 1. 优先零网络快速加载本地文件缓存
      const localRes = await watchCatalogCore.loadOrUpdateOnairMap(adapter, { cacheOnly: true });
      if (localRes.ok && localRes.map && !plugin.unloaded) {
        plugin._bm11OnairMap = localRes.map;
        if (typeof onReady === "function") {
          try { onReady(localRes.map); } catch (_) {}
        }
        if (!localRes.stale) return localRes.map;
      }
      // 2. 无缓存或已过 7 天 TTL 时后台静默拉取（不阻塞首屏）
      const netRes = await watchCatalogCore.loadOrUpdateOnairMap(adapter, { force: false });
      if (netRes.ok && netRes.map && !plugin.unloaded) {
        plugin._bm11OnairMap = netRes.map;
        if (typeof onReady === "function") {
          try { onReady(netRes.map); } catch (_) {}
        }
        return netRes.map;
      }
      return plugin._bm11OnairMap || null;
    } catch (_) {
      return plugin._bm11OnairMap || null;
    } finally {
      plugin._bm11OnairWarmupPromise = null;
    }
  })();

  plugin._bm11OnairWarmupPromise = job;
  return job;
}

async function refreshOnairMapNow(plugin) {
  const adapter = createCatalogHostAdapter(plugin);
  const res = await watchCatalogCore.loadOrUpdateOnairMap(adapter, { force: true });
  if (res.ok && res.map && plugin) {
    plugin._bm11OnairMap = res.map;
  }
  return res;
}

/* ==================== 外部打开与防打断温和回退 ==================== */

function openWebExternal(url) {
  const clean = String(url || "").trim();
  if (!clean) return false;
  if (/^https?:\/\//i.test(clean)) {
    return openExternalUrlInSystemBrowser(clean);
  }
  try {
    const el = tryRequireNode("electron");
    if (el && el.shell && typeof el.shell.openExternal === "function") {
      el.shell.openExternal(clean);
      return true;
    }
  } catch (_) {}
  try {
    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open(clean, "_blank", "noopener,noreferrer");
      return true;
    }
  } catch (_) {}
  return false;
}

/**
 * 按运行设备端（PC 桌面端 vs 手机/平板移动端）生成未配置私有云盘时的直观好处说明。
 */
function getCloudSetupBenefitsSummary(mobile = isMobileEnv()) {
  const isMob = Boolean(mobile);
  return {
    deviceKind: isMob ? "mobile" : "desktop",
    title: "尚未连接私有云盘（OpenList / WebDAV / Emby / Jellyfin）",
    benefitText: isMob
      ? "配置后手机可随时直连网盘或家中片库流畅播放原盘字幕，也可按需把单集离线缓存到手机本地。"
      : "配置后无需先把整季下载占硬盘，点击即可直接调起本机播放器流畅播放（支持时间码跳转与手札伴随）。",
    ctaLabel: "连接私有云盘"
  };
}

/**
 * 私有云盘协议 3 步只读连接指引数据（抽屉与设置页同源复用）
 */
function getCloudProtocolGuideSpec(protoKey = "openlist") {
  const k = String(protoKey || "").toLowerCase();
  if (k === "webdav") {
    return {
      key: "webdav",
      label: "通用 WebDAV",
      intro: "适用于坚果云、群晖 NAS、极空间或各类标准 WebDAV 目录（仅只读浏览与串流，绝不改删文件）。",
      urlPlaceholder: "https://dav.example.com/dav/Anime",
      exampleUrl: "",
      docUrl: "",
      steps: [
        {
          title: "复制番剧目录 WebDAV 地址",
          body: "在网盘或 NAS 后台开启 WebDAV，把包含番剧文件夹的完整 WebDAV 地址填入下方（如坚果云在网页端「账户信息 → 安全选项 → 第三方应用管理」查看地址并拼上番剧目录名）。"
        },
        {
          title: "填写账号与应用专用密码",
          body: "若为公开目录可留空；需要验证时填入账号与平台生成的「应用专用密码」（坚果云等服务请勿填写网页登录密码）。"
        },
        {
          title: "点击测试连通即可开看",
          body: "点击底部「测试连接」验证目录可读，连接成功后插件会自动启用只读云盘连接。"
        }
      ]
    };
  }
  if (k === "media" || k === "jellyfin" || k === "emby") {
    return {
      key: "media",
      label: "Jellyfin / Emby",
      intro: "适用于已自建 Jellyfin 或 Emby 家庭媒体库的用户，支持按番名与集数只读匹配直连串流。",
      urlPlaceholder: "http://192.168.1.10:8096",
      exampleUrl: "http://192.168.1.10:8096",
      docUrl: "",
      steps: [
        {
          title: "填写服务器地址",
          body: "填入你的 Jellyfin 或 Emby 局域网/公网访问地址（例如 http://192.168.1.10:8096）。"
        },
        {
          title: "生成一只读 API 密钥",
          body: "登录服务器网页后台 → 右上角进入「控制台」→ 左侧「高级 → API 密钥」→ 点 + 号新建密钥（应用名填 Obsidian）并复制粘贴到下方。"
        },
        {
          title: "测试并自动识别用户 ID",
          body: "用户 ID 可直接留空，点击「测试连接」后会自动识别你的账号并启用只读连接。"
        }
      ]
    };
  }
  return {
    key: "openlist",
    label: "OpenList / AList",
    intro: "可将夸克、阿里云盘、百度网盘、115 或电脑硬盘挂载为统一只读网页目录的开源工具。",
    urlPlaceholder: "http://127.0.0.1:5233",
    exampleUrl: "http://127.0.0.1:5233",
    docUrl: "https://github.com/OpenListTeam/OpenList",
    steps: [
      {
        title: "填写服务地址与番剧目录",
        body: "启动 OpenList 后，把访问网址（如本机 http://127.0.0.1:5233、局域网或公网域名）填入下方；在「网盘根目录起点」填存放番剧的目录（如 /夸克网盘/追番，不确定可保持 /）。"
      },
      {
        title: "选择认证方式",
        body: "在 OpenList 后台「设置 → 其他」复制令牌（Token）粘贴到下方；若目录已开放游客只读可直接选「免登录」，也可改选「账号密码」。"
      },
      {
        title: "测试连通即可开看",
        body: "点击底部「测试连接」验证目录可读，连接成功后插件会自动启用只读云盘连接，返回番剧即可直接串流。"
      }
    ]
  };
}

function getAppearanceForDom(plugin, sourceRoot = null) {
  const raw = plugin?.settings?.archiveAppearance || {};
  const a = normalizeAppearance(raw);
  const theme =
    (sourceRoot && sourceRoot.getAttribute && sourceRoot.getAttribute("data-bm7-theme")) || a.theme || "follow";
  return Object.assign({}, a, { theme });
}

function dismissSchemeFallbackBar() {
  if (typeof document === "undefined") return;
  document.querySelectorAll("body > .bm11-scheme-fallback-bar").forEach((el) => el.remove());
}

function showExternalSchemeFallbackBar(plugin, info = {}) {
  if (typeof document === "undefined" || !document.body) return () => {};
  dismissSchemeFallbackBar();

  const sourceRoot = info.sourceRoot || document.querySelector(".curator-desk-root");
  const appCfg = getAppearanceForDom(plugin, sourceRoot);
  const bar = v07Core.h("div.bm7-root.bm11-floating-bar.bm11-scheme-fallback-bar", {
    attr: { role: "status", "aria-live": "polite" }
  });
  stampMotionAttrs(bar, appCfg, sourceRoot);

  const label = info.appLabel || "外部应用";
  const close = () => bar.remove();

  const msg = v07Core.h("div.bm11-fb-text", [
    v07Core.icon("info", 15),
    v07Core.h("span", { text: `若未自动跳转至 ${label}，可选择其他方式打开` })
  ]);

  const btns = v07Core.h("div.bm11-fb-actions");
  if (info.webUrl) {
    btns.appendChild(
      v07Core.button("改用网页版", {
        variant: "primary",
        cls: "bm11-fb-btn",
        onClick: () => {
          close();
          openWebExternal(info.webUrl);
        }
      })
    );
  }
  if (info.item) {
    btns.appendChild(
      v07Core.button("换其他方式", {
        cls: "bm11-fb-btn",
        onClick: () => {
          close();
          openWatchSourceDrawer(plugin, info.item, {
            episode: info.episode,
            timestamp: info.timestamp,
            sourceRoot
          });
        }
      })
    );
  }
  if (info.homepageUrl) {
    btns.appendChild(
      v07Core.button("客户端主页", {
        variant: "ghost",
        cls: "bm11-fb-btn",
        onClick: () => {
          close();
          openWebExternal(info.homepageUrl);
        }
      })
    );
  }
  btns.appendChild(
    v07Core.iconButton("close", "关闭提示", close, "bm11-fb-close")
  );

  bar.append(msg, btns);
  document.body.appendChild(bar);
  return close;
}

function launchSchemeWithFriendlyFallback(plugin, schemes, webUrl, meta = {}) {
  const list = (Array.isArray(schemes) ? schemes : [schemes]).filter(Boolean);
  if (list.length === 0) {
    return webUrl ? openWebExternal(webUrl) : false;
  }

  // 桌面端直接交给 Electron shell / 系统处理协议；移动端走 openExternalSchemeWithFallback 防止授权弹窗冲突
  if (isDesktopNodeAvailable() && !isMobileEnv()) {
    const ok = openWebExternal(list[0]);
    if (!ok && webUrl) return openWebExternal(webUrl);
    return ok;
  }

  if (typeof openExternalSchemeWithFallback === "function" && typeof window !== "undefined") {
    openExternalSchemeWithFallback(list, webUrl || "", {
      stepDelayMs: 1550,
      onFallback: (fallbackWeb, helpers) => {
        return showExternalSchemeFallbackBar(plugin, {
          appLabel: meta.appLabel || "外部应用",
          webUrl: fallbackWeb || webUrl || "",
          homepageUrl: meta.homepageUrl || "",
          item: meta.item || null,
          episode: meta.episode,
          timestamp: meta.timestamp,
          sourceRoot: meta.sourceRoot || null,
          helpers
        });
      },
      onLeftApp: () => dismissSchemeFallbackBar()
    });
    return true;
  }

  return openWebExternal(list[0] || webUrl);
}

/* ==================== 3 分钟切回底部温和进度浮条 ==================== */

function shouldTriggerWatchReturnPrompt(session, currentItem, nowMs = Date.now(), enabled = true) {
  if (enabled === false) return false;
  if (!session || !session.animeName) return false;
  if (session.prompted === true) return false;
  const ep = Math.max(1, parseInt(session.episode, 10) || 1);
  const launchedAt = Number(session.launchedAtMs) || 0;
  if (!launchedAt || nowMs - launchedAt < RETURN_PROMPT_THRESHOLD_MS) return false;
  const watched = Number(currentItem?.watchedEpisodes) || 0;
  if (watched >= ep) return false;
  return true;
}

function registerExternalWatchSession(plugin, info = {}) {
  if (!plugin || !info.item) return null;
  const ep = Math.max(1, parseInt(info.episode, 10) || (Number(info.item.watchedEpisodes) || 0) + 1);
  const session = {
    itemKey: getWatchBindingKey(info.item),
    filePath: String(info.item?.file?.path || ""),
    subjectId: String(info.item?.subjectId || ""),
    animeName: String(info.item?.name || "该作品"),
    episode: ep,
    launchedAtMs: Number(info.launchedAtMs) || Date.now(),
    sourceLabel: String(info.sourceLabel || "外部观看"),
    prompted: false,
    itemRef: info.item
  };
  plugin._bm11PendingWatchSession = session;
  return session;
}

function findLiveItemForSession(plugin, session) {
  if (!session) return null;
  const items = Array.isArray(plugin?.currentAnimeItems) ? plugin.currentAnimeItems : [];
  if (session.filePath) {
    const byPath = items.find((it) => it?.file?.path === session.filePath);
    if (byPath) return byPath;
  }
  if (session.subjectId) {
    const bySid = items.find((it) => String(it?.subjectId || "") === session.subjectId);
    if (bySid) return bySid;
  }
  if (session.itemKey) {
    const byKey = items.find((it) => getWatchBindingKey(it) === session.itemKey);
    if (byKey) return byKey;
  }
  return session.itemRef || null;
}

function dismissWatchReturnFloatingBar() {
  if (typeof document === "undefined") return;
  document.querySelectorAll("body > .bm11-return-bar").forEach((el) => el.remove());
}

function showWatchReturnFloatingBar(plugin, session, liveItem) {
  if (typeof document === "undefined" || !document.body || !session) return null;
  dismissWatchReturnFloatingBar();

  const sourceRoot = document.querySelector(".curator-desk-root");
  const appCfg = getAppearanceForDom(plugin, sourceRoot);
  const bar = v07Core.h("div.bm7-root.bm11-floating-bar.bm11-return-bar", {
    attr: { role: "dialog", "aria-label": "追番进度确认" }
  });
  stampMotionAttrs(bar, appCfg, sourceRoot);

  const closeSmooth = () => {
    bar.classList.add("is-leaving");
    setTimeout(() => bar.remove(), 180);
  };

  const titleEl = v07Core.h("div.bm11-fb-text", [
    v07Core.icon("tv", 15),
    v07Core.h("span", { text: `刚看完《${session.animeName}》第 ${session.episode} 集？` })
  ]);

  const markBtn = v07Core.button("标为已看 +1", {
    icon: "check",
    variant: "primary",
    cls: "bm11-fb-btn",
    onClick: async () => {
      markBtn.disabled = true;
      try {
        const targetItem = findLiveItemForSession(plugin, session) || liveItem;
        if (targetItem && typeof plugin?.quickUpdateAnimeNote === "function") {
          const cur = Number(targetItem.watchedEpisodes) || 0;
          const next = Math.max(cur + 1, cur < session.episode ? cur + 1 : session.episode);
          await plugin.quickUpdateAnimeNote(targetItem, { watchedEpisodes: next });
        }
      } finally {
        closeSmooth();
      }
    }
  });

  const quipBtn = v07Core.button("顺手记一句", {
    icon: "pen",
    cls: "bm11-fb-btn",
    onClick: () => {
      closeSmooth();
      const targetItem = findLiveItemForSession(plugin, session) || liveItem;
      try {
        const reviewSvc = require("./review-studio-service.js");
        if (reviewSvc && typeof reviewSvc.openAnimeReviewStudioModal === "function" && targetItem) {
          reviewSvc.openAnimeReviewStudioModal(plugin, targetItem, {
            initialEpisode: session.episode,
            initialType: "quip"
          });
        }
      } catch (_) {}
    }
  });

  const laterBtn = v07Core.button("稍后", {
    variant: "ghost",
    cls: "bm11-fb-btn",
    onClick: closeSmooth
  });

  const closeX = v07Core.iconButton("close", "关闭提示", closeSmooth, "bm11-fb-close");

  const actions = v07Core.h("div.bm11-fb-actions", [markBtn, quipBtn, laterBtn, closeX]);
  bar.append(titleEl, actions);
  document.body.appendChild(bar);
  return bar;
}

function checkAndShowPendingReturnPrompt(plugin) {
  if (!plugin || plugin.unloaded) return false;
  const session = plugin._bm11PendingWatchSession;
  if (!session || session.prompted) return false;
  const iw = ensureInstantWatchSettings(plugin);
  const liveItem = findLiveItemForSession(plugin, session);
  if (!shouldTriggerWatchReturnPrompt(session, liveItem, Date.now(), iw.checkInPromptEnabled)) {
    return false;
  }
  session.prompted = true;
  showWatchReturnFloatingBar(plugin, session, liveItem);
  return true;
}

function installWatchReturnPromptListeners(plugin) {
  if (!plugin || typeof document === "undefined" || typeof window === "undefined") return;
  uninstallWatchReturnPromptListeners(plugin);

  const onVis = () => {
    if (document.visibilityState === "visible") {
      checkAndShowPendingReturnPrompt(plugin);
    }
  };
  const onFocus = () => {
    checkAndShowPendingReturnPrompt(plugin);
  };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("focus", onFocus);
  plugin._bm11ReturnListenersCleanup = () => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("focus", onFocus);
    dismissWatchReturnFloatingBar();
    dismissSchemeFallbackBar();
  };
}

function uninstallWatchReturnPromptListeners(plugin) {
  if (plugin && typeof plugin._bm11ReturnListenersCleanup === "function") {
    try { plugin._bm11ReturnListenersCleanup(); } catch (_) {}
    plugin._bm11ReturnListenersCleanup = null;
  }
  dismissWatchReturnFloatingBar();
  dismissSchemeFallbackBar();
}

/* ==================== 同步/零网络片源预览（供主舞台 & 卡片使用） ==================== */

function pickPreferredOnairSite(sites) {
  if (!Array.isArray(sites) || sites.length === 0) return null;
  const biliMainland = sites.find((s) => s.siteKey === "bilibili");
  if (biliMainland) return biliMainland;
  if (sites.length === 1) return sites[0];
  return null; // 多个非大陆主源存在歧义，交给抽屉选择
}

function peekBestWatchAction(plugin, item, episodeNum = null) {
  const ep = Math.max(1, parseInt(episodeNum, 10) || (Number(item?.watchedEpisodes) || 0) + 1);
  if (!item) {
    return { ep, canDirectLaunch: false, label: `在线看第 ${ep} 集`, actionKind: "drawer", showSwitcher: true };
  }

  const iw = ensureInstantWatchSettings(plugin);
  const override = getAnimeWatchOverride(plugin, item);
  const watchUrl = String(item.watchUrl || "").trim();
  const watchMeta = noteUtils.classifyWatchUrl(watchUrl);
  const onairSites = watchCatalogCore.getSubjectOnairSites(plugin?._bm11OnairMap || null, item.subjectId);
  const cloudEnabled = nasBridgeSvc.isNasBridgeEnabled(plugin);
  const cloudCached = cloudEnabled ? nasBridgeSvc.peekCachedNasEpisode(plugin, item, ep) : null;

  // 1. 单番记住的观看方式（锁定偏好，不被全局或智能探源越权覆盖）
  if (override && override.kind) {
    if (override.kind === "cloud" && cloudEnabled) {
      return { ep, canDirectLaunch: true, actionKind: "cloud", lockedByPreference: true, label: `云端播第 ${ep} 集`, sourceLabel: "私有云盘", showSwitcher: true };
    }
    if (override.kind === "official") {
      const hit = onairSites.find((s) => s.siteKey === override.siteKey) || onairSites[0];
      if (hit) {
        return {
          ep,
          canDirectLaunch: true,
          actionKind: "official",
          lockedByPreference: true,
          site: hit,
          label: hit.isHkMoTw ? `去 ${hit.shortLabel} 看` : `去 ${hit.shortLabel} 看第 ${ep} 集`,
          sourceLabel: hit.shortLabel,
          showSwitcher: true
        };
      }
    }
    if (override.kind === "animeko" && item.subjectId) {
      return { ep, canDirectLaunch: true, actionKind: "animeko", lockedByPreference: true, label: `在 Animeko 看第 ${ep} 集`, sourceLabel: "Animeko", showSwitcher: true };
    }
    if (override.kind === "kazumi") {
      return { ep, canDirectLaunch: true, actionKind: "kazumi", lockedByPreference: true, label: `在 Kazumi 看第 ${ep} 集`, sourceLabel: "Kazumi", showSwitcher: true };
    }
    if (override.kind === "custom") {
      const tpl = iw.customTemplates.find((t) => t.id === override.templateId && t.enabled && t.urlTemplate);
      if (tpl) {
        return {
          ep,
          canDirectLaunch: true,
          actionKind: "custom",
          lockedByPreference: true,
          template: tpl,
          label: `用 ${tpl.name || "自定源"} 看第 ${ep} 集`,
          sourceLabel: tpl.name || "自定义源",
          showSwitcher: true
        };
      }
    }
    if (override.kind === "watch_url" && watchMeta.kind === "streaming") {
      return {
        ep,
        canDirectLaunch: true,
        actionKind: "watch_url",
        lockedByPreference: true,
        watchMeta,
        label: watchMeta.siteLabel ? `去 ${watchMeta.siteLabel} 看第 ${ep} 集` : `在线看第 ${ep} 集`,
        sourceLabel: watchMeta.siteLabel || "专属链接",
        showSwitcher: true
      };
    }
  }

  // 2. 单番笔记观看网址（锁定偏好）
  if (watchMeta.kind === "streaming" && watchMeta.url) {
    return {
      ep,
      canDirectLaunch: true,
      actionKind: "watch_url",
      lockedByPreference: true,
      watchMeta,
      label: watchMeta.siteLabel ? `去 ${watchMeta.siteLabel} 看第 ${ep} 集` : `在线看第 ${ep} 集`,
      sourceLabel: watchMeta.siteLabel || "专属链接",
      showSwitcher: true
    };
  }

  // 3. 显式全局偏好（当 defaultActionMode !== "smart" 时严格执行，绝不被云盘越权抢跳）
  if (iw.defaultActionMode === "ask") {
    return { ep, canDirectLaunch: false, actionKind: "drawer", lockedByPreference: true, label: `选择观看方式 · 第 ${ep} 集`, showSwitcher: true };
  }
  if (iw.defaultActionMode === "animeko") {
    if (item.subjectId) {
      return { ep, canDirectLaunch: true, actionKind: "animeko", lockedByPreference: true, label: `在 Animeko 看第 ${ep} 集`, sourceLabel: "Animeko", showSwitcher: true };
    }
    return { ep, canDirectLaunch: false, actionKind: "drawer", lockedByPreference: true, label: `选择观看方式 · 第 ${ep} 集`, showSwitcher: true };
  }
  if (iw.defaultActionMode === "kazumi") {
    return { ep, canDirectLaunch: true, actionKind: "kazumi", lockedByPreference: true, label: `在 Kazumi 看第 ${ep} 集`, sourceLabel: "Kazumi", showSwitcher: true };
  }
  if (iw.defaultActionMode === "official") {
    const preferredOfficial = pickPreferredOnairSite(onairSites) || onairSites[0] || null;
    if (preferredOfficial) {
      return {
        ep,
        canDirectLaunch: true,
        actionKind: "official",
        lockedByPreference: true,
        site: preferredOfficial,
        label: preferredOfficial.isHkMoTw
          ? `去 ${preferredOfficial.shortLabel} 看`
          : `去 ${preferredOfficial.shortLabel} 看第 ${ep} 集`,
        sourceLabel: preferredOfficial.shortLabel,
        showSwitcher: true
      };
    }
    return {
      ep,
      canDirectLaunch: false,
      actionKind: "drawer",
      lockedByPreference: true,
      label: `在线看第 ${ep} 集`,
      hasAnyOfficial: false,
      showSwitcher: true
    };
  }

  // 4. 智能优选（smart）自动档：已命中云盘/NAS 缓存 -> 唯一正版主源或 B站大陆直跳 -> 展开选择抽屉
  if (cloudCached && cloudCached.found) {
    return {
      ep,
      canDirectLaunch: true,
      actionKind: "cloud",
      lockedByPreference: false,
      label: `云端播第 ${ep} 集`,
      sourceLabel: cloudCached.serverLabel || "私有云盘",
      showSwitcher: true
    };
  }

  const smartOfficial = pickPreferredOnairSite(onairSites);
  if (smartOfficial) {
    return {
      ep,
      canDirectLaunch: true,
      actionKind: "official",
      lockedByPreference: false,
      site: smartOfficial,
      label: smartOfficial.isHkMoTw
        ? `去 ${smartOfficial.shortLabel} 看`
        : `去 ${smartOfficial.shortLabel} 看第 ${ep} 集`,
      sourceLabel: smartOfficial.shortLabel,
      showSwitcher: true
    };
  }

  return {
    ep,
    canDirectLaunch: false,
    actionKind: "drawer",
    lockedByPreference: false,
    label: `在线看第 ${ep} 集`,
    hasAnyOfficial: onairSites.length > 0,
    showSwitcher: true
  };
}

/* ==================== 核心单源执行器 ==================== */

async function executeWatchTarget(plugin, item, target, options = {}) {
  const NoticeClass = globalThis.__BangumiManagerNotice;
  const ep = Math.max(1, parseInt(options.episode, 10) || (Number(item?.watchedEpisodes) || 0) + 1);
  const rawTs = String(options.timestamp || "").trim();
  const normTs = rawTs ? noteUtils.normalizeTimestampInput(rawTs) : "";
  const seconds = normTs ? noteUtils.parseTimestampToSeconds(normTs) : 0;
  const sourceRoot = options.sourceRoot || (typeof document !== "undefined" ? document.querySelector(".curator-desk-root") : null);

  const copyTimestampIfNeeded = async (alreadyApplied) => {
    if (normTs && !alreadyApplied && typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(normTs).catch(() => {});
    }
  };

  if (target.kind === "cloud") {
    const res = await nasBridgeSvc.launchNasEpisodeStream(plugin, item, ep, {
      resolved: target.resolved,
      timestamp: normTs,
      mobilePlayer: target.mobilePlayer,
      preferWeb: Boolean(target.preferWeb),
      offlineDownload: Boolean(target.offlineDownload),
      timeoutMs: CLOUD_RESOLVE_TIMEOUT_MS,
      onSchemeFallback: (webUrl) =>
        showExternalSchemeFallbackBar(plugin, {
          appLabel: String(target.mobilePlayer || "外部播放器").toUpperCase(),
          webUrl,
          item,
          episode: ep,
          timestamp: normTs,
          sourceRoot
        }),
      onLeftApp: () => dismissSchemeFallbackBar()
    });
    if (res && res.ok && res.mode !== "external_player" && res.mode !== "offline_download") {
      registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: res.serverLabel || "私有云盘" });
    }
    return res;
  }

  if (target.kind === "official" && target.site) {
    const site = target.site;
    if (site.isBilibili) {
      const adapter = createCatalogHostAdapter(plugin, { timeoutMs: BILI_RESOLVE_TIMEOUT_MS });
      const res = await watchCatalogCore.resolveBilibiliEpisode(
        {
          mediaId: site.siteId,
          episode: ep,
          seconds,
          title: item?.name || "",
          siteKey: site.siteKey,
          isTablet: isTabletEnv(),
          isIos: isIosEnv(),
          timeoutMs: BILI_RESOLVE_TIMEOUT_MS
        },
        adapter
      );

      if (res.regionLimited) {
        if (NoticeClass) {
          new NoticeClass(
            `该作为 B 站港澳台地区番剧，已为您打开整季页（需对应地区网络观看），也可点「换源」改用其他方式。`,
            4800
          );
        }
      } else if (normTs && !res.timestampAppliedToUrl) {
        await copyTimestampIfNeeded(false);
        if (NoticeClass) {
          new NoticeClass(`已为您定位 B 站正季页（时间码 ${normTs} 已复制到剪贴板）。`, 3800);
        }
      } else if (normTs && res.timestampAppliedToUrl && NoticeClass) {
        new NoticeClass(`已为您打开 B 站第 ${ep} 集并定位至 ${normTs}。`, 3400);
      }

      const preferMobileScheme = isMobileEnv() && res.schemes && res.schemes.length > 0;
      const launched = preferMobileScheme
        ? launchSchemeWithFriendlyFallback(plugin, res.schemes, res.webUrl, {
            appLabel: "哔哩哔哩",
            item,
            episode: ep,
            timestamp: normTs,
            sourceRoot
          })
        : openWebExternal(res.webUrl);

      if (launched) {
        registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: site.shortLabel || "B站" });
      }
      return { ok: launched, mode: "bilibili", regionLimited: Boolean(res.regionLimited), webUrl: res.webUrl, epId: res.epId };
    }

    await copyTimestampIfNeeded(false);
    const opened = openWebExternal(site.url);
    if (opened) {
      registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: site.shortLabel || site.title });
      if (NoticeClass) {
        new NoticeClass(
          normTs
            ? `已打开 ${site.shortLabel} 播放页（时间码 ${normTs} 已复制到剪贴板）。`
            : `已打开 ${site.shortLabel} 播放页。`,
          3600
        );
      }
    }
    return { ok: opened, mode: "official_web", url: site.url };
  }

  if (target.kind === "animeko") {
    const linkInfo = watchCatalogCore.buildAnimekoDeepLink(item?.subjectId, ep);
    if (!linkInfo.available) {
      if (NoticeClass) {
        new NoticeClass("当前条目缺少 Bangumi 编号，请改用 Kazumi 搜索或手动绑定网址。", 4000);
      }
      return { ok: false, reason: "missing_subject_id" };
    }
    await copyTimestampIfNeeded(false);
    const ok = launchSchemeWithFriendlyFallback(plugin, [linkInfo.url], "", {
      appLabel: "Animeko",
      homepageUrl: linkInfo.homepageUrl,
      item,
      episode: ep,
      timestamp: normTs,
      sourceRoot
    });
    registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: "Animeko" });
    if (NoticeClass && normTs) {
      new NoticeClass(`正在唤起 Animeko 第 ${ep} 集（时间码 ${normTs} 已复制到剪贴板）。`, 3600);
    }
    return { ok, mode: "animeko", url: linkInfo.url };
  }

  if (target.kind === "kazumi") {
    const linkInfo = watchCatalogCore.buildKazumiDeepLink(item?.subjectId, item?.name || "");
    if (!linkInfo.available) return { ok: false, reason: "missing_query" };
    await copyTimestampIfNeeded(false);
    const ok = launchSchemeWithFriendlyFallback(plugin, [linkInfo.url], "", {
      appLabel: "Kazumi",
      homepageUrl: linkInfo.homepageUrl,
      item,
      episode: ep,
      timestamp: normTs,
      sourceRoot
    });
    registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: "Kazumi" });
    if (NoticeClass && normTs) {
      new NoticeClass(`正在唤起 Kazumi（时间码 ${normTs} 已复制到剪贴板）。`, 3600);
    }
    return { ok, mode: "kazumi", url: linkInfo.url };
  }

  if (target.kind === "custom" && target.template) {
    const rendered = watchCatalogCore.renderCustomWatchTemplate(target.template.urlTemplate, item, ep);
    if (!rendered) {
      if (NoticeClass) new NoticeClass("自定义跳转模板链接无效，请在设置页检查模板格式。", 4000);
      return { ok: false, reason: "invalid_template" };
    }
    await copyTimestampIfNeeded(false);
    const isHttp = /^https?:\/\//i.test(rendered);
    const ok = isHttp
      ? openWebExternal(rendered)
      : launchSchemeWithFriendlyFallback(plugin, [rendered], "", {
          appLabel: target.template.name || "外部应用",
          item,
          episode: ep,
          timestamp: normTs,
          sourceRoot
        });
    if (ok) {
      registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: target.template.name || "自定义源" });
    }
    return { ok, mode: "custom_template", url: rendered };
  }

  if (target.kind === "watch_url") {
    const u = String(target.url || item?.watchUrl || "").trim();
    if (!u) return { ok: false, reason: "empty_url" };
    // 若单番专属链接恰好是 B 站 media/season 页且需要跳集或空降，尽力精准定位单集
    const mdMatch = u.match(/bilibili\.com\/bangumi\/media\/md(\d+)/i);
    const ssMatch = u.match(/bilibili\.com\/bangumi\/play\/ss(\d+)/i);
    if (mdMatch || ssMatch) {
      const adapter = createCatalogHostAdapter(plugin, { timeoutMs: BILI_RESOLVE_TIMEOUT_MS });
      const bRes = await watchCatalogCore.resolveBilibiliEpisode(
        {
          mediaId: mdMatch ? mdMatch[1] : "",
          seasonId: ssMatch ? ssMatch[1] : "",
          episode: ep,
          seconds,
          title: item?.name || "",
          isTablet: isTabletEnv(),
          isIos: isIosEnv(),
          timeoutMs: BILI_RESOLVE_TIMEOUT_MS
        },
        adapter
      );
      if (bRes && bRes.webUrl) {
        if (normTs && !bRes.timestampAppliedToUrl) await copyTimestampIfNeeded(false);
        const preferMobileScheme = isMobileEnv() && bRes.schemes && bRes.schemes.length > 0;
        const ok = preferMobileScheme
          ? launchSchemeWithFriendlyFallback(plugin, bRes.schemes, bRes.webUrl, {
              appLabel: "哔哩哔哩",
              item,
              episode: ep,
              timestamp: normTs,
              sourceRoot
            })
          : openWebExternal(bRes.webUrl);
        if (ok) registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: "B站" });
        return { ok, mode: "bilibili_watch_url", webUrl: bRes.webUrl };
      }
    }
    await copyTimestampIfNeeded(false);
    const ok = openWebExternal(u);
    if (ok) {
      registerExternalWatchSession(plugin, { item, episode: ep, sourceLabel: "专属观看页" });
      if (NoticeClass && normTs) {
        new NoticeClass(`已打开专属观看网址（时间码 ${normTs} 已复制到剪贴板）。`, 3600);
      }
    }
    return { ok, mode: "watch_url", url: u };
  }

  return { ok: false, reason: "unknown_target" };
}

/* ==================== 主路由执行入口（无本地文件 & 移动端统一接管） ==================== */

async function launchOnlineOrCloudWatch(plugin, item, options = {}) {
  const ep = Math.max(1, parseInt(options.episode, 10) || (Number(item?.watchedEpisodes) || 0) + 1);
  if (options.forceDrawer) {
    return openWatchSourceDrawer(plugin, item, Object.assign({}, options, { episode: ep }));
  }

  const triggerBtn = options.triggerBtn || null;
  const prevBtnDisabled = triggerBtn ? triggerBtn.disabled : false;
  const setTriggerLoading = (loading) => {
    if (!triggerBtn || !triggerBtn.isConnected) return;
    triggerBtn.disabled = loading;
    triggerBtn.classList.toggle("is-loading", loading);
  };

  setTriggerLoading(true);
  try {
    const preview = peekBestWatchAction(plugin, item, ep);
    const iw = ensureInstantWatchSettings(plugin);

    // 1. 单番记住偏好 / 单番观看网址 / 显式非智能全局偏好（ask/official/animeko/kazumi）严格优先执行，绝不被云盘越权覆盖
    if (preview.lockedByPreference) {
      if (!preview.canDirectLaunch) {
        return openWatchSourceDrawer(plugin, item, Object.assign({}, options, { episode: ep }));
      }
      const lockedTarget =
        preview.actionKind === "watch_url"
          ? { kind: "watch_url", url: preview.watchMeta?.url || item?.watchUrl }
          : preview.actionKind === "official"
          ? { kind: "official", site: preview.site }
          : preview.actionKind === "animeko"
          ? { kind: "animeko" }
          : preview.actionKind === "kazumi"
          ? { kind: "kazumi" }
          : preview.actionKind === "custom"
          ? { kind: "custom", template: preview.template }
          : preview.actionKind === "cloud"
          ? { kind: "cloud" }
          : null;
      if (lockedTarget) {
        const res = await executeWatchTarget(plugin, item, lockedTarget, options);
        if (res && res.ok) return res;
      }
      return openWatchSourceDrawer(plugin, item, Object.assign({}, options, { episode: ep }));
    }

    // 2. 处于智能优选（smart）且无锁定时：已开启私有云盘优先探测直连串流（3500ms 超时保护）
    if (iw.defaultActionMode === "smart" && nasBridgeSvc.isNasBridgeEnabled(plugin)) {
      const cloudRes = await nasBridgeSvc
        .resolveNasEpisodeForAnime(plugin, item, ep, { timeoutMs: CLOUD_RESOLVE_TIMEOUT_MS })
        .catch(() => null);
      if (cloudRes && cloudRes.found) {
        return await executeWatchTarget(plugin, item, { kind: "cloud", resolved: cloudRes }, options);
      }
    }

    // 3. 若智能优选存在唯一官方正版直跳源（排除已降级的 cloud），直接打开
    if (preview.canDirectLaunch && preview.actionKind !== "cloud") {
      const target =
        preview.actionKind === "official"
          ? { kind: "official", site: preview.site }
          : preview.actionKind === "animeko"
          ? { kind: "animeko" }
          : preview.actionKind === "kazumi"
          ? { kind: "kazumi" }
          : preview.actionKind === "custom"
          ? { kind: "custom", template: preview.template }
          : null;
      if (target) {
        return await executeWatchTarget(plugin, item, target, options);
      }
    }

    // 4. 存在多源歧义或未命中自动直跳源，优雅展开「选择观看方式」轻抽屉
    return openWatchSourceDrawer(plugin, item, Object.assign({}, options, { episode: ep }));
  } finally {
    if (triggerBtn && triggerBtn.isConnected) {
      triggerBtn.disabled = prevBtnDisabled;
      triggerBtn.classList.remove("is-loading");
    }
  }
}

/* ==================== 贴合 6 套主题的「选择观看方式」轻抽屉 ==================== */

function openWatchSourceDrawer(plugin, item, options = {}) {
  if (typeof document === "undefined" || !document.body || !item) return null;
  v07Core.closeAllPopovers();
  document.body.querySelectorAll(":scope > .bm11-watch-drawer").forEach((el) => {
    if (typeof el._bm11Close === "function") el._bm11Close(true);
    else el.remove();
  });

  const sourceRoot = options.sourceRoot || document.querySelector(".curator-desk-root");
  const appCfg = getAppearanceForDom(plugin, sourceRoot);
  const iw = ensureInstantWatchSettings(plugin);
  const mobile = isMobileEnv() || (window.innerWidth || 0) <= 640;

  let currentEp = Math.max(1, parseInt(options.episode, 10) || (Number(item.watchedEpisodes) || 0) + 1);
  const maxEp = parseInt(item.totalEpisodes, 10) || 0;
  const rawTs = String(options.timestamp || "").trim();
  const normTs = rawTs ? noteUtils.normalizeTimestampInput(rawTs) : "";

  let rememberChecked = false;
  let probeSeq = 0;

  const drawer = v07Core.h("div.bm7-root.bm7-drawer.bm11-watch-drawer", {
    attr: { role: "dialog", "aria-modal": "true", "aria-label": `选择观看方式 · ${item.name || ""}` }
  });
  stampMotionAttrs(drawer, appCfg, sourceRoot);

  const close = (immediate = false) => {
    document.removeEventListener("keydown", onKey, true);
    if (immediate) {
      drawer.remove();
      return;
    }
    drawer.classList.add("is-leaving");
    setTimeout(() => drawer.remove(), 190);
  };
  drawer._bm11Close = close;

  const onKey = (e) => {
    if (e.key === "Escape") close(false);
  };

  const scrim = v07Core.h("div.bm7-drawer-scrim.bm11-wd-scrim", { on: { click: () => close(false) } });
  const sheet = v07Core.h("div.bm7-drawer-sheet.bm11-wd-sheet");
  const closeBtn = v07Core.iconButton("close", "关闭观看方式面板", () => close(false), "bm11-wd-close");
  const body = v07Core.h("div.bm7-drawer-body.bm11-wd-body");

  drawer.append(scrim, sheet);
  if (mobile) {
    sheet.append(v07Core.h("div.bm11-wd-grab-wrap", [v07Core.h("span.bm11-wd-grab")]));
  }
  sheet.append(closeBtn, body);

  const coverUrl =
    typeof plugin?.getCoverResourceUrl === "function" && item.cover
      ? plugin.getCoverResourceUrl(item.cover, item.file?.path || "")
      : item.cover || "";

  const headerEl = v07Core.h("header.bm11-wd-head");
  const coverBox = v07Core.h("div.bm11-wd-cover", [v07Core.coverEl(coverUrl, item.name || "")]);
  const titleWrap = v07Core.h("div.bm11-wd-titles", [
    v07Core.h("div.bm11-wd-kicker", { text: "选择观看方式" }),
    v07Core.h("h3.bm11-wd-title", { text: item.name || "未命名作品", title: item.name || "" })
  ]);

  const epLabelEl = v07Core.h("span.bm11-wd-ep-val", { text: `第 ${currentEp} 集` });
  const epDecBtn = v07Core.button("", {
    icon: "chevronLeft",
    iconSize: 13,
    cls: "bm11-wd-ep-btn",
    title: "上一集",
    onClick: () => {
      if (currentEp > 1) {
        currentEp -= 1;
        renderBodyGroups();
      }
    }
  });
  const epIncBtn = v07Core.button("", {
    icon: "chevronRight",
    iconSize: 13,
    cls: "bm11-wd-ep-btn",
    title: "下一集",
    onClick: () => {
      if (!maxEp || currentEp < maxEp) {
        currentEp += 1;
        renderBodyGroups();
      }
    }
  });
  const epStepper = v07Core.h("div.bm11-wd-ep-stepper", [epDecBtn, epLabelEl, epIncBtn]);

  headerEl.append(coverBox, titleWrap, epStepper);

  const noticeHost = v07Core.h("div.bm11-wd-inline-notice", { attr: { hidden: true } });
  const groupsHost = v07Core.h("div.bm11-wd-groups");
  const footerHost = v07Core.h("div.bm11-wd-foot");

  body.append(headerEl, noticeHost, groupsHost, footerHost);

  const showInlineNotice = (text, tone = "info") => {
    v07Core.clear(noticeHost);
    if (!text) {
      noticeHost.setAttribute("hidden", "");
      return;
    }
    noticeHost.removeAttribute("hidden");
    noticeHost.dataset.tone = tone;
    noticeHost.append(
      v07Core.icon(tone === "warn" ? "alert" : "info", 14),
      v07Core.h("span", { text })
    );
  };

  const commitChoiceAndRemember = async (overrideMeta, fn) => {
    if (rememberChecked && overrideMeta) {
      await setAnimeWatchOverride(plugin, item, overrideMeta);
      if (typeof options.onPreferenceChanged === "function") {
        options.onPreferenceChanged();
      }
    }
    return await fn();
  };

  const buildRow = ({ iconName, title, sub, badge, actions }) =>
    v07Core.h("div.bm11-wd-row", [
      v07Core.h("div.bm11-wd-row-main", [
        v07Core.h("span.bm11-wd-row-ico", [v07Core.icon(iconName || "play", 15)]),
        v07Core.h("div.bm11-wd-row-text", [
          v07Core.h("div.bm11-wd-row-title-line", [
            v07Core.h("span.bm11-wd-row-title", { text: title }),
            badge ? v07Core.h("span.bm11-wd-badge", { text: badge }) : null
          ]),
          sub ? v07Core.h("div.bm11-wd-row-sub", { text: sub }) : null
        ])
      ]),
      actions && actions.length ? v07Core.h("div.bm11-wd-row-actions", actions) : null
    ]);

  const renderBodyGroups = () => {
    epLabelEl.textContent = maxEp ? `第 ${currentEp} / ${maxEp} 集` : `第 ${currentEp} 集`;
    epDecBtn.disabled = currentEp <= 1;
    epIncBtn.disabled = Boolean(maxEp && currentEp >= maxEp);
    showInlineNotice("");

    v07Core.clear(groupsHost);
    const mySeq = ++probeSeq;

    /* ---- 1. 本地与私有云盘 ---- */
    const cloudSec = v07Core.h("section.bm11-wd-section");
    cloudSec.appendChild(v07Core.h("div.bm11-wd-sec-title", { text: "本地与私有云盘" }));
    const cloudList = v07Core.h("div.bm11-wd-list");
    cloudSec.appendChild(cloudList);

    let hasLocalEp = false;
    if (isDesktopNodeAvailable()) {
      try {
        const reviewSvc = require("./review-studio-service.js");
        if (reviewSvc && typeof reviewSvc.findLocalEpisodeVideoFile === "function") {
          const localMatch = reviewSvc.findLocalEpisodeVideoFile(item, currentEp, plugin);
          if (localMatch && localMatch.found && localMatch.videoFile) {
            hasLocalEp = true;
            cloudList.appendChild(
              buildRow({
                iconName: "film",
                title: "本地视频播放",
                badge: "已就绪",
                sub: localMatch.fileName || `第 ${currentEp} 集`,
                actions: [
                  v07Core.button("立即播放", {
                    icon: "play",
                    variant: "primary",
                    cls: "bm11-wd-act-btn",
                    onClick: async () => {
                      close(false);
                      await reviewSvc.launchVideoAtEpisodeAndTimestamp(plugin, item, {
                        episode: currentEp,
                        timestamp: normTs
                      });
                    }
                  })
                ]
              })
            );
          }
        }
      } catch (_) {}
    }

    const cloudEnabled = nasBridgeSvc.isNasBridgeEnabled(plugin);
    if (cloudEnabled) {
      const nasCfg = nasBridgeSvc.ensureNasBridgeSettings(plugin);
      const sLabel = nasBridgeSvc.getNasServerLabel(nasCfg.serverType);
      const cloudSlot = v07Core.h("div.bm11-wd-cloud-slot");
      cloudSlot.appendChild(
        buildRow({
          iconName: "cloud",
          title: `${sLabel} 云端播放`,
          badge: "匹配中",
          sub: `正在向 ${nasCfg.serverName || sLabel} 请求第 ${currentEp} 集…`,
          actions: []
        })
      );
      cloudList.appendChild(cloudSlot);

      const probeCloud = (bypassCache = false) => {
        nasBridgeSvc
          .resolveNasEpisodeForAnime(plugin, item, currentEp, {
            timeoutMs: CLOUD_RESOLVE_TIMEOUT_MS,
            bypassCache
          })
          .then((res) => {
            if (probeSeq !== mySeq || !cloudSlot.isConnected) return;
            v07Core.clear(cloudSlot);
            if (res && res.found) {
              if (isMobileEnv()) {
                let chosenMobilePlayer = nasCfg.mobilePlayer || "vlc";
                const playerBar = v07Core.segmented(
                  [
                    { value: "vlc", label: "VLC" },
                    { value: "infuse", label: "Infuse" },
                    { value: "nplayer", label: "nPlayer" },
                    { value: "mpv", label: "MPV" }
                  ],
                  ["vlc", "infuse", "nplayer", "mpv"].includes(chosenMobilePlayer) ? chosenMobilePlayer : "vlc",
                  (val) => {
                    chosenMobilePlayer = val;
                    nasCfg.mobilePlayer = val;
                    if (typeof plugin?.saveSettings === "function") plugin.saveSettings().catch(() => {});
                  },
                  "is-small bm11-wd-player-seg"
                );

                const row = buildRow({
                  iconName: "cloud",
                  title: `${res.serverLabel} · 第 ${res.episodeNumber} 集`,
                  badge: "已就绪",
                  sub: res.episodeName || res.seriesName,
                  actions: [
                    v07Core.button("串流播放", {
                      icon: "play",
                      variant: "primary",
                      cls: "bm11-wd-act-btn",
                      onClick: async () => {
                        await commitChoiceAndRemember(
                          { kind: "cloud", label: res.serverLabel },
                          () =>
                            executeWatchTarget(
                              plugin,
                              item,
                              { kind: "cloud", resolved: res, mobilePlayer: chosenMobilePlayer },
                              { episode: currentEp, timestamp: normTs, sourceRoot }
                            )
                        );
                        close(false);
                      }
                    }),
                    v07Core.button("系统下载离线缓存", {
                      icon: "download",
                      cls: "bm11-wd-act-btn",
                      onClick: async () => {
                        await nasBridgeSvc.downloadNasEpisodeOffline(plugin, item, currentEp, { resolved: res });
                      }
                    })
                  ]
                });
                cloudSlot.append(row, playerBar);
                cloudSlot.appendChild(
                  v07Core.h("div.bm11-wd-hint-line", {
                    text: "将调用系统浏览器保存到手机本地下载目录，不会占用 Obsidian 笔记同步空间。"
                  })
                );
              } else {
                cloudSlot.appendChild(
                  buildRow({
                    iconName: "cloud",
                    title: `${res.serverLabel} · 第 ${res.episodeNumber} 集`,
                    badge: "可串流",
                    sub: res.episodeName || res.seriesName,
                    actions: [
                      v07Core.button("外置播放器", {
                        icon: "play",
                        variant: "primary",
                        cls: "bm11-wd-act-btn",
                        onClick: async () => {
                          await commitChoiceAndRemember(
                            { kind: "cloud", label: res.serverLabel },
                            () =>
                              executeWatchTarget(
                                plugin,
                                item,
                                { kind: "cloud", resolved: res },
                                { episode: currentEp, timestamp: normTs, sourceRoot }
                              )
                          );
                          close(false);
                        }
                      }),
                      v07Core.button("网页播放", {
                        icon: "external",
                        cls: "bm11-wd-act-btn",
                        onClick: async () => {
                          await commitChoiceAndRemember(
                            { kind: "cloud", label: `${res.serverLabel}网页` },
                            () =>
                              executeWatchTarget(
                                plugin,
                                item,
                                { kind: "cloud", resolved: res, preferWeb: true },
                                { episode: currentEp, timestamp: normTs, sourceRoot }
                              )
                          );
                          close(false);
                        }
                      })
                    ]
                  })
                );
              }
            } else {
              cloudSlot.appendChild(
                buildRow({
                  iconName: "alert",
                  title: `${sLabel} 暂未匹配到第 ${currentEp} 集`,
                  sub: res?.error || "可能是当前云盘离线、目录命名差异或暂未收录该集",
                  actions: [
                    v07Core.button("重新检测", {
                      icon: "refresh",
                      cls: "bm11-wd-act-btn",
                      onClick: () => probeCloud(true)
                    }),
                    v07Core.button("检查云盘配置", {
                      variant: "ghost",
                      cls: "bm11-wd-act-btn",
                      onClick: () => {
                        close(true);
                        openCloudSourceConfigDrawer(plugin, {
                          sourceRoot,
                          initialTab: "cloud",
                          returnContext: {
                            item,
                            episode: currentEp,
                            timestamp: normTs,
                            onPreferenceChanged: options.onPreferenceChanged
                          },
                          onConfigChanged: options.onPreferenceChanged
                        });
                      }
                    })
                  ]
                })
              );
            }
          })
          .catch(() => {});
      };
      probeCloud(false);
    } else if (!hasLocalEp) {
      const cloudBenefits = getCloudSetupBenefitsSummary(isMobileEnv());
      cloudList.appendChild(
        v07Core.h("div.bm11-wd-collapsed-tip.is-benefits", [
          v07Core.h("div.bm11-wd-collapsed-tip-body", [
            v07Core.h("div.bm11-wd-collapsed-tip-title", { text: cloudBenefits.title }),
            v07Core.h("div.bm11-wd-collapsed-tip-sub", { text: cloudBenefits.benefitText })
          ]),
          v07Core.button(cloudBenefits.ctaLabel, {
            variant: "ghost",
            cls: "bm11-wd-link-btn",
            onClick: () => {
              close(true);
              openCloudSourceConfigDrawer(plugin, {
                sourceRoot,
                initialTab: "cloud",
                returnContext: {
                  item,
                  episode: currentEp,
                  timestamp: normTs,
                  onPreferenceChanged: options.onPreferenceChanged
                },
                onConfigChanged: options.onPreferenceChanged
              });
            }
          })
        ])
      );
    }
    groupsHost.appendChild(cloudSec);

    /* ---- 2. 正版流媒体直达 ---- */
    const offSec = v07Core.h("section.bm11-wd-section");
    offSec.appendChild(v07Core.h("div.bm11-wd-sec-title", { text: "正版流媒体直达" }));
    const offList = v07Core.h("div.bm11-wd-list");
    const onairSites = watchCatalogCore.getSubjectOnairSites(plugin?._bm11OnairMap || null, item.subjectId);

    if (onairSites.length > 0) {
      for (const site of onairSites) {
        let playSiteBtn = null;
        playSiteBtn = v07Core.button(site.isBilibili ? `打开第 ${currentEp} 集` : "打开播放页", {
          icon: site.isBilibili ? "play" : "external",
          variant: "primary",
          cls: "bm11-wd-act-btn",
          onClick: async () => {
            playSiteBtn.disabled = true;
            const span = playSiteBtn.querySelector("span");
            const prevTxt = span ? span.textContent : "";
            if (site.isBilibili && span) span.textContent = "定位单集中…";
            try {
              const res = await commitChoiceAndRemember(
                { kind: "official", siteKey: site.siteKey, label: site.shortLabel },
                () =>
                  executeWatchTarget(
                    plugin,
                    item,
                    { kind: "official", site },
                    { episode: currentEp, timestamp: normTs, sourceRoot }
                  )
              );
              if (res && res.regionLimited) {
                showInlineNotice(
                  "该作为 B 站港澳台地区番剧，已为您打开整季页（需对应地区网络观看），也可改选下方其他方式。",
                  "warn"
                );
              } else if (res && res.ok) {
                close(false);
              }
            } finally {
              if (playSiteBtn.isConnected) {
                playSiteBtn.disabled = false;
                if (span) span.textContent = prevTxt;
              }
            }
          }
        });

        offList.appendChild(
          buildRow({
            iconName: "tv",
            title: site.title,
            badge: site.isHkMoTw ? "港澳台" : site.isBilibili ? "单集精准" : "正版平台",
            sub: site.isBilibili ? `点击自动定位第 ${currentEp} 集${normTs ? `（带 ${normTs} 空降）` : ""}` : site.url,
            actions: [playSiteBtn]
          })
        );
      }
    } else {
      const mapReady = getOnairMapStatus(plugin).loaded;
      offList.appendChild(
        buildRow({
          iconName: "search",
          title: mapReady ? "暂无正版流媒体收录" : "正版映射库尚未同步完成",
          sub: mapReady
            ? "可前往 B 站搜索本番，或使用下方外部客户端 / 自定义模板"
            : "后台同步完成后将自动展示 B 站、动画疯等官方源",
          actions: [
            v07Core.button("去 B 站搜索", {
              icon: "external",
              cls: "bm11-wd-act-btn",
              onClick: () => {
                const qUrl = `https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(item.name || "")}`;
                openWebExternal(qUrl);
                close(false);
              }
            }),
            !mapReady
              ? v07Core.button("立即同步", {
                  icon: "refresh",
                  variant: "ghost",
                  cls: "bm11-wd-act-btn",
                  onClick: async (e) => {
                    const b = e.currentTarget;
                    if (b) b.disabled = true;
                    await refreshOnairMapNow(plugin);
                    renderBodyGroups();
                  }
                })
              : null
          ]
        })
      );
    }
    offSec.appendChild(offList);
    groupsHost.appendChild(offSec);

    /* ---- 3. 外部看番客户端与自定义模板 ---- */
    const extSec = v07Core.h("section.bm11-wd-section");
    extSec.appendChild(v07Core.h("div.bm11-wd-sec-title", { text: "外部看番客户端" }));
    const extList = v07Core.h("div.bm11-wd-list");

    const aniInfo = watchCatalogCore.buildAnimekoDeepLink(item.subjectId, currentEp);
    extList.appendChild(
      buildRow({
        iconName: "sparkles",
        title: "Animeko",
        badge: aniInfo.available ? "单集直跳" : "缺 BGM 编号",
        sub: aniInfo.available
          ? aniInfo.url
          : "当前为自定义条目，暂缺 Bangumi 编号；可改用 Kazumi 标题检索",
        actions: [
          aniInfo.available
            ? v07Core.button(`打开第 ${currentEp} 集`, {
                icon: "play",
                cls: "bm11-wd-act-btn",
                onClick: async () => {
                  await commitChoiceAndRemember(
                    { kind: "animeko", label: "Animeko" },
                    () =>
                      executeWatchTarget(
                        plugin,
                        item,
                        { kind: "animeko" },
                        { episode: currentEp, timestamp: normTs, sourceRoot }
                      )
                  );
                }
              })
            : v07Core.button("开源主页", {
                variant: "ghost",
                cls: "bm11-wd-act-btn",
                onClick: () => openWebExternal(aniInfo.homepageUrl)
              })
        ]
      })
    );

    const kazInfo = watchCatalogCore.buildKazumiDeepLink(item.subjectId, item.name || "");
    extList.appendChild(
      buildRow({
        iconName: "tv",
        title: "Kazumi",
        badge: kazInfo.mode === "subject" ? "条目直跳" : "标题检索",
        sub: kazInfo.url || "多端番剧播放器",
        actions: [
          v07Core.button("打开 Kazumi", {
            icon: "play",
            cls: "bm11-wd-act-btn",
            onClick: async () => {
              await commitChoiceAndRemember(
                { kind: "kazumi", label: "Kazumi" },
                () =>
                  executeWatchTarget(
                    plugin,
                    item,
                    { kind: "kazumi" },
                    { episode: currentEp, timestamp: normTs, sourceRoot }
                  )
              );
            }
          })
        ]
      })
    );

    for (const tpl of iw.customTemplates) {
      if (!tpl.enabled || !tpl.urlTemplate) continue;
      const previewUrl = watchCatalogCore.renderCustomWatchTemplate(tpl.urlTemplate, item, currentEp);
      extList.appendChild(
        buildRow({
          iconName: "link",
          title: tpl.name || "自定义模板",
          badge: "模板",
          sub: previewUrl || "模板占位符或协议格式无效",
          actions: [
            v07Core.button("打开", {
              icon: "external",
              cls: "bm11-wd-act-btn",
              disabled: !previewUrl,
              onClick: async () => {
                await commitChoiceAndRemember(
                  { kind: "custom", templateId: tpl.id, label: tpl.name || "自定源" },
                  () =>
                    executeWatchTarget(
                      plugin,
                      item,
                      { kind: "custom", template: tpl },
                      { episode: currentEp, timestamp: normTs, sourceRoot }
                    )
                );
              }
            })
          ]
        })
      );
    }

    extSec.appendChild(extList);
    groupsHost.appendChild(extSec);

    /* ---- 4. 单番专属固定链接 ---- */
    const urlSec = v07Core.h("section.bm11-wd-section");
    urlSec.appendChild(v07Core.h("div.bm11-wd-sec-title", { text: "单番专属固定链接" }));
    const urlInput = v07Core.h("input.bm7-input.bm11-wd-url-input", {
      attr: {
        type: "url",
        placeholder: "粘贴任意网页或播放页网址，保存到本番笔记…",
        value: String(item.watchUrl || "")
      }
    });
    const saveUrlBtn = v07Core.button("保存", {
      cls: "bm11-wd-act-btn",
      onClick: async () => {
        const nextUrl = urlInput.value.trim();
        if (nextUrl && !/^https?:\/\//i.test(nextUrl)) {
          showInlineNotice("请输入以 http:// 或 https:// 开头的有效网址。", "warn");
          return;
        }
        saveUrlBtn.disabled = true;
        try {
          item.watchUrl = nextUrl;
          if (typeof plugin?.quickUpdateAnimeNote === "function") {
            await plugin.quickUpdateAnimeNote(item, { watchUrl: nextUrl });
          }
          if (typeof options.onPreferenceChanged === "function") options.onPreferenceChanged();
          showInlineNotice(nextUrl ? "已保存为本番专属观看网址。" : "已清空专属观看网址。", "info");
        } finally {
          if (saveUrlBtn.isConnected) saveUrlBtn.disabled = false;
        }
      }
    });
    const openSavedUrlBtn = v07Core.button("直达", {
      icon: "external",
      cls: "bm11-wd-act-btn",
      onClick: async () => {
        const u = urlInput.value.trim();
        if (!/^https?:\/\//i.test(u)) {
          showInlineNotice("请先输入有效网址后再打开。", "warn");
          return;
        }
        if (u !== String(item.watchUrl || "").trim()) {
          item.watchUrl = u;
          if (typeof plugin?.quickUpdateAnimeNote === "function") {
            await plugin.quickUpdateAnimeNote(item, { watchUrl: u });
          }
        }
        await commitChoiceAndRemember(
          { kind: "watch_url", label: "专属链接" },
          () => executeWatchTarget(plugin, item, { kind: "watch_url", url: u }, { episode: currentEp, timestamp: normTs, sourceRoot })
        );
        close(false);
      }
    });
    urlSec.appendChild(v07Core.h("div.bm11-wd-url-row", [urlInput, saveUrlBtn, openSavedUrlBtn]));
    groupsHost.appendChild(urlSec);

    /* ---- 底部：设为默认观看方式 ---- */
    v07Core.clear(footerHost);
    const curOverride = getAnimeWatchOverride(plugin, item);
    const rememberRow = v07Core.toggleRow({
      label: "记住本次选择作为默认观看方式",
      hint: "开启后，点击本次想用的来源即可记住，下次点主按钮直接打开",
      checked: rememberChecked,
      onChange: (v) => {
        rememberChecked = Boolean(v);
      }
    });
    footerHost.appendChild(rememberRow);
    if (curOverride && curOverride.kind) {
      footerHost.appendChild(
        v07Core.h("div.bm11-wd-remember-cur", [
          v07Core.h("span", { text: `当前已记住首选：${curOverride.label || curOverride.kind}` }),
          v07Core.button("恢复自动判断", {
            variant: "ghost",
            cls: "bm11-wd-link-btn",
            onClick: async () => {
              await setAnimeWatchOverride(plugin, item, null);
              if (typeof options.onPreferenceChanged === "function") options.onPreferenceChanged();
              renderBodyGroups();
            }
          })
        ])
      );
    }
  };

  renderBodyGroups();
  document.body.appendChild(drawer);
  document.addEventListener("keydown", onKey, true);

  // 若映射库尚未加载，打开抽屉时也尝试在后台悄悄同步一次并在就绪后局部刷新正版源列表
  if (!getOnairMapStatus(plugin).loaded) {
    warmupOnairMapInBackground(plugin, () => {
      if (drawer.isConnected) renderBodyGroups();
    });
  }

  return { el: drawer, close };
}

/* ==================== 馆内同主题「私有云盘与在线源快速连接抽屉」（v1.1.2 · 独立程序可复用） ==================== */

function openCloudSourceConfigDrawer(plugin, options = {}) {
  if (typeof document === "undefined" || !document.body || !plugin) return null;
  if (typeof plugin.ensureScoreDashboardStyles === "function") {
    plugin.ensureScoreDashboardStyles();
  }
  v07Core.closeAllPopovers();
  document.body.querySelectorAll(":scope > .bm11-watch-drawer, :scope > .bm11-cloud-drawer").forEach((el) => {
    if (typeof el._bm11Close === "function") el._bm11Close(true);
    else el.remove();
  });

  const sourceRoot = options.sourceRoot || document.querySelector(".curator-desk-root");
  const appCfg = getAppearanceForDom(plugin, sourceRoot);
  const mobile = isMobileEnv() || (window.innerWidth || 0) <= 640;
  const cfg = nasBridgeSvc.ensureNasBridgeSettings(plugin);
  const iwCfg = ensureInstantWatchSettings(plugin);
  const returnCtx = options.returnContext && options.returnContext.item ? options.returnContext : null;
  const NoticeClass = globalThis.__BangumiManagerNotice || obsidianMod?.Notice;

  let activeTab = options.initialTab === "prefs" ? "prefs" : "cloud";
  let guideExpanded = options.expandGuide !== undefined ? Boolean(options.expandGuide) : !String(cfg.serverUrl || "").trim();
  let testingConn = false;
  let updatingMap = false;
  let connState = {
    tone: cfg.enabled && cfg.serverUrl && cfg.lastTestedAtMs ? "ok" : "idle",
    text: cfg.serverUrl
      ? `当前已填：${nasBridgeSvc.getNasServerLabel(cfg.serverType)} · ${cfg.serverUrl}${cfg.serverName ? `（${cfg.serverName}）` : ""}`
      : "填写下方地址与凭据后点「测试连接」，测通将自动开启只读云盘连接（绝不修改云端文件）。"
  };

  const protoGroupOf = (st) => {
    const n = nasBridgeSvc.normalizeServerType(st);
    if (n === "openlist") return "openlist";
    if (n === "webdav") return "webdav";
    return "media";
  };

  const saveAllSettings = async () => {
    if (typeof plugin.saveSettings === "function") {
      await plugin.saveSettings().catch(() => {});
    }
    if (typeof options.onConfigChanged === "function") {
      try { options.onConfigChanged(); } catch (_) {}
    }
  };

  const drawer = v07Core.h("div.bm7-root.bm7-drawer.bm11-watch-drawer.bm11-cloud-drawer", {
    attr: { role: "dialog", "aria-modal": "true", "aria-label": "私有云盘与在线源配置" }
  });
  drawer.dataset.cloudDrawer = "true";
  stampMotionAttrs(drawer, appCfg, sourceRoot);

  const close = (immediate = false) => {
    document.removeEventListener("keydown", onKey, true);
    if (immediate) {
      drawer.remove();
      return;
    }
    drawer.classList.add("is-leaving");
    setTimeout(() => drawer.remove(), 190);
  };
  drawer._bm11Close = close;

  const returnToWatchDrawer = () => {
    close(true);
    if (returnCtx && returnCtx.item) {
      openWatchSourceDrawer(plugin, returnCtx.item, {
        episode: returnCtx.episode,
        timestamp: returnCtx.timestamp,
        sourceRoot,
        onPreferenceChanged: returnCtx.onPreferenceChanged || options.onConfigChanged
      });
    }
  };

  const onKey = (e) => {
    if (e.key === "Escape") close(false);
  };

  const scrim = v07Core.h("div.bm7-drawer-scrim.bm11-wd-scrim", { on: { click: () => close(false) } });
  const sheet = v07Core.h("div.bm7-drawer-sheet.bm11-wd-sheet.bm11-cc-sheet");
  const closeBtn = v07Core.iconButton("close", "关闭配置抽屉", () => close(false), "bm11-wd-close");
  const body = v07Core.h("div.bm7-drawer-body.bm11-wd-body.bm11-cc-body");
  const footer = v07Core.h("div.bm11-cc-footer");

  drawer.append(scrim, sheet);
  if (mobile) {
    sheet.append(v07Core.h("div.bm11-wd-grab-wrap", [v07Core.h("span.bm11-wd-grab")]));
  }
  sheet.append(closeBtn, body, footer);

  const headEl = v07Core.h("header.bm11-cc-head");
  const headTopRow = v07Core.h("div.bm11-cc-head-top");
  if (returnCtx) {
    headTopRow.appendChild(
      v07Core.button("返回观看方式", {
        icon: "chevronLeft",
        iconSize: 14,
        variant: "ghost",
        cls: "bm11-cc-back-btn",
        onClick: returnToWatchDrawer
      })
    );
  }
  const titleCol = v07Core.h("div.bm11-cc-title-col", [
    v07Core.h("h3.bm11-cc-title", { text: "私有云盘与在线源" }),
    v07Core.h("div.bm11-cc-sub", {
      text: returnCtx
        ? `配置后立即返回《${returnCtx.item.name || "当前番剧"}》第 ${returnCtx.episode} 集`
        : "与插件设置实时同步 · 只读访问云盘目录与在线播放偏好"
    })
  ]);
  const tabsHost = v07Core.h("div.bm11-cc-tabs-host");
  headEl.append(headTopRow, titleCol, tabsHost);

  const panelHost = v07Core.h("div.bm11-cc-panel-host");
  body.append(headEl, panelHost);

  const buildFieldRow = ({ label, hint, inputEl, trailingEl }) =>
    v07Core.h("div.bm11-cc-field", [
      v07Core.h("div.bm11-cc-field-head", [
        v07Core.h("span.bm11-cc-field-label", { text: label }),
        hint ? v07Core.h("span.bm11-cc-field-hint", { text: hint }) : null
      ]),
      v07Core.h("div.bm11-cc-input-row", [inputEl, trailingEl || null])
    ]);

  const buildSecretInput = ({ value, placeholder, onInput }) => {
    let revealed = false;
    const inp = v07Core.h("input.bm7-input.bm11-cc-input", {
      attr: {
        type: "password",
        autocomplete: "off",
        spellcheck: "false",
        placeholder: placeholder || ""
      }
    });
    inp.value = value || "";
    inp.addEventListener("input", () => onInput(inp.value));
    const eyeBtn = v07Core.button("显示", {
      cls: "bm11-wd-act-btn bm11-cc-eye-btn",
      onClick: () => {
        revealed = !revealed;
        inp.type = revealed ? "text" : "password";
        const sp = eyeBtn.querySelector("span");
        if (sp) sp.textContent = revealed ? "隐藏" : "显示";
      }
    });
    return { inp, eyeBtn };
  };

  let runConnTestRef = null;

  const renderFooter = () => {
    v07Core.clear(footer);
    const leftSide = v07Core.h("div.bm11-cc-foot-left");
    if (typeof plugin?.openPluginSettingsAtTarget === "function") {
      leftSide.appendChild(
        v07Core.button("打开完整插件设置 ↗", {
          variant: "ghost",
          cls: "bm11-cc-settings-link",
          onClick: () => {
            close(true);
            plugin.openPluginSettingsAtTarget("nas-bridge", "cloud-guide");
          }
        })
      );
    }

    const rightSide = v07Core.h("div.bm11-cc-foot-right");
    if (activeTab === "cloud") {
      const testBtn = v07Core.button(testingConn ? "连接测试中…" : "测试连接", {
        icon: testingConn ? "refresh" : "cloud",
        cls: "bm11-wd-act-btn bm11-cc-test-btn",
        disabled: testingConn,
        onClick: () => {
          if (typeof runConnTestRef === "function") runConnTestRef();
        }
      });
      testBtn.dataset.cloudAction = "test-connection";
      rightSide.appendChild(testBtn);
    }

    const doneBtn = v07Core.button(
      returnCtx ? `完成并返回看第 ${returnCtx.episode} 集` : "完成",
      {
        icon: returnCtx ? "play" : "check",
        variant: "primary",
        cls: "bm11-wd-act-btn bm11-cc-done-btn",
        onClick: () => {
          if (returnCtx) returnToWatchDrawer();
          else close(false);
        }
      }
    );
    doneBtn.dataset.cloudAction = "finish";
    rightSide.appendChild(doneBtn);
    footer.append(leftSide, rightSide);
  };

  const renderCloudTab = () => {
    v07Core.clear(panelHost);
    const curType = nasBridgeSvc.normalizeServerType(cfg.serverType);
    const curGroup = protoGroupOf(curType);
    const guideSpec = getCloudProtocolGuideSpec(curGroup);

    // 1. 启用总开关卡片
    const enableCard = v07Core.h("div.bm11-cc-card.is-enable-card");
    enableCard.appendChild(
      v07Core.toggleRow({
        label: "启用只读云盘连接",
        hint: "仅读取直链播放，绝不修改云端文件；关闭时零网络请求",
        checked: cfg.enabled === true,
        onChange: async (checked) => {
          cfg.enabled = Boolean(checked);
          nasBridgeSvc.clearNasBridgeCache();
          await saveAllSettings();
          renderCloudTab();
        }
      })
    );
    panelHost.appendChild(enableCard);

    // 2. 协议分段选择
    const protoSection = v07Core.h("section.bm11-cc-section");
    protoSection.appendChild(v07Core.h("div.bm11-wd-sec-title", { text: "选择云盘或媒体库类型" }));
    const protoSeg = v07Core.segmented(
      [
        { value: "openlist", label: "OpenList / AList" },
        { value: "media", label: "Jellyfin / Emby" },
        { value: "webdav", label: "WebDAV" }
      ],
      curGroup,
      async (nextGroup) => {
        if (nextGroup === "openlist") cfg.serverType = "openlist";
        else if (nextGroup === "webdav") cfg.serverType = "webdav";
        else cfg.serverType = curType === "emby" ? "emby" : "jellyfin";
        nasBridgeSvc.clearNasBridgeCache();
        await saveAllSettings();
        renderCloudTab();
      },
      "bm11-cc-proto-seg"
    );
    protoSection.appendChild(protoSeg);

    if (curGroup === "media") {
      const subRow = v07Core.h("div.bm11-cc-subproto-row", [
        v07Core.h("span.bm11-cc-subproto-label", { text: "媒体库服务端：" }),
        v07Core.segmented(
          [
            { value: "jellyfin", label: "Jellyfin" },
            { value: "emby", label: "Emby" }
          ],
          curType === "emby" ? "emby" : "jellyfin",
          async (val) => {
            cfg.serverType = val;
            nasBridgeSvc.clearNasBridgeCache();
            await saveAllSettings();
            renderCloudTab();
          },
          "is-small"
        )
      ]);
      protoSection.appendChild(subRow);
    }
    panelHost.appendChild(protoSection);

    // 3. 可折叠「3 步连接指引」
    const guideWrap = v07Core.h("div.bm11-cc-guide-wrap");
    const guideBar = v07Core.h("div.bm11-cc-guide-bar", [
      v07Core.h("span.bm11-cc-guide-bar-text", {
        text: `初次配置 ${guideSpec.label}？按 3 步完成连接`
      }),
      v07Core.button(guideExpanded ? "收起指引 ▴" : "查看 3 步指引 ▾", {
        variant: "ghost",
        cls: "bm11-wd-link-btn",
        onClick: () => {
          guideExpanded = !guideExpanded;
          renderCloudTab();
        }
      })
    ]);
    guideWrap.appendChild(guideBar);

    if (guideExpanded) {
      const guideBox = v07Core.h("div.bm11-cc-guide-box");
      guideBox.dataset.cloudGuideBox = "true";
      const introLine = v07Core.h("div.bm11-cc-guide-intro", [
        v07Core.h("span", { text: guideSpec.intro })
      ]);
      if (guideSpec.docUrl || guideSpec.exampleUrl) {
        const quickActs = v07Core.h("div.bm11-cc-guide-acts");
        if (guideSpec.docUrl) {
          quickActs.appendChild(
            v07Core.button("OpenList 官方文档 ↗", {
              icon: "external",
              iconSize: 13,
              cls: "bm11-wd-act-btn",
              onClick: () => openExternalUrlInSystemBrowser(guideSpec.docUrl)
            })
          );
        }
        if (guideSpec.exampleUrl && !String(cfg.serverUrl || "").trim()) {
          quickActs.appendChild(
            v07Core.button("填入本地示例地址", {
              icon: "copy",
              iconSize: 13,
              cls: "bm11-wd-act-btn",
              onClick: async () => {
                cfg.serverUrl = guideSpec.exampleUrl;
                nasBridgeSvc.clearNasBridgeCache();
                await saveAllSettings();
                renderCloudTab();
              }
            })
          );
        }
        introLine.appendChild(quickActs);
      }
      const ol = v07Core.h("ol.bm11-cc-guide-steps");
      for (const s of guideSpec.steps) {
        ol.appendChild(
          v07Core.h("li", [
            v07Core.h("strong", { text: `${s.title}：` }),
            v07Core.h("span", { text: s.body })
          ])
        );
      }
      guideBox.append(introLine, ol);
      guideWrap.appendChild(guideBox);
    }
    panelHost.appendChild(guideWrap);

    // 4. 协议专属连接表单（仅呈现必需字段）
    const formCard = v07Core.h("div.bm11-cc-card.bm11-cc-form");
    const urlInp = v07Core.h("input.bm7-input.bm11-cc-input", {
      attr: {
        type: "url",
        autocomplete: "off",
        spellcheck: "false",
        placeholder: guideSpec.urlPlaceholder
      }
    });
    urlInp.value = cfg.serverUrl || "";
    urlInp.dataset.cloudField = "serverUrl";
    urlInp.addEventListener("input", () => {
      cfg.serverUrl = urlInp.value.trim();
      nasBridgeSvc.clearNasBridgeCache();
    });
    urlInp.addEventListener("change", () => {
      saveAllSettings();
    });
    formCard.appendChild(
      buildFieldRow({
        label: curType === "webdav" ? "WebDAV 番剧目录地址" : "服务器或云盘网址",
        hint: curType === "openlist" ? "例如 http://127.0.0.1:5233 或公网域名" : curType === "webdav" ? "填到包含番剧文件夹的目录路径" : "例如 http://192.168.1.10:8096",
        inputEl: urlInp
      })
    );

    if (curType === "openlist") {
      const rootInp = v07Core.h("input.bm7-input.bm11-cc-input", {
        attr: { type: "text", autocomplete: "off", spellcheck: "false", placeholder: "/番剧" }
      });
      rootInp.value = cfg.rootPath || "/";
      rootInp.dataset.cloudField = "rootPath";
      rootInp.addEventListener("input", () => {
        cfg.rootPath = rootInp.value.trim() || "/";
        nasBridgeSvc.clearNasBridgeCache();
      });
      rootInp.addEventListener("change", () => saveAllSettings());
      formCard.appendChild(
        buildFieldRow({
          label: "网盘根目录起点",
          hint: "填番剧所在路径（如 /夸克网盘/追番），填得越准匹配越快",
          inputEl: rootInp
        })
      );

      const authRow = v07Core.h("div.bm11-cc-field", [
        v07Core.h("div.bm11-cc-field-head", [
          v07Core.h("span.bm11-cc-field-label", { text: "认证方式" }),
          v07Core.h("span.bm11-cc-field-hint", { text: "公开只读目录可选免登录" })
        ]),
        v07Core.segmented(
          [
            { value: "none", label: "免登录" },
            { value: "token", label: "访问令牌（推荐）" },
            { value: "password", label: "账号密码" }
          ],
          cfg.authMode || "token",
          async (val) => {
            cfg.authMode = val;
            nasBridgeSvc.clearNasBridgeCache();
            await saveAllSettings();
            renderCloudTab();
          },
          "is-small"
        )
      ]);
      formCard.appendChild(authRow);

      if ((cfg.authMode || "token") === "token") {
        const { inp, eyeBtn } = buildSecretInput({
          value: cfg.apiKey,
          placeholder: "在 OpenList 后台「设置 → 其他」复制令牌",
          onInput: (v) => {
            cfg.apiKey = v.trim();
            nasBridgeSvc.clearNasBridgeCache();
          }
        });
        inp.addEventListener("change", () => saveAllSettings());
        formCard.appendChild(
          buildFieldRow({
            label: "访问令牌（Token）",
            inputEl: inp,
            trailingEl: eyeBtn
          })
        );
      } else if (cfg.authMode === "password") {
        const uInp = v07Core.h("input.bm7-input.bm11-cc-input", {
          attr: { type: "text", autocomplete: "off", placeholder: "OpenList 只读用户名" }
        });
        uInp.value = cfg.username || "";
        uInp.addEventListener("input", () => {
          cfg.username = uInp.value.trim();
          nasBridgeSvc.clearNasBridgeCache();
        });
        uInp.addEventListener("change", () => saveAllSettings());
        formCard.appendChild(buildFieldRow({ label: "用户名", inputEl: uInp }));

        const { inp, eyeBtn } = buildSecretInput({
          value: cfg.password,
          placeholder: "输入密码（仅保存在本地）",
          onInput: (v) => {
            cfg.password = v;
            nasBridgeSvc.clearNasBridgeCache();
          }
        });
        inp.addEventListener("change", () => saveAllSettings());
        formCard.appendChild(buildFieldRow({ label: "密码", inputEl: inp, trailingEl: eyeBtn }));
      }
    } else if (curType === "webdav") {
      const uInp = v07Core.h("input.bm7-input.bm11-cc-input", {
        attr: { type: "text", autocomplete: "off", placeholder: "公开目录可留空" }
      });
      uInp.value = cfg.username || "";
      uInp.addEventListener("input", () => {
        cfg.username = uInp.value.trim();
        nasBridgeSvc.clearNasBridgeCache();
      });
      uInp.addEventListener("change", () => saveAllSettings());
      formCard.appendChild(buildFieldRow({ label: "WebDAV 账号（可选）", inputEl: uInp }));

      const { inp, eyeBtn } = buildSecretInput({
        value: cfg.password,
        placeholder: "坚果云等请填写第三方应用专用密码",
        onInput: (v) => {
          cfg.password = v;
          nasBridgeSvc.clearNasBridgeCache();
        }
      });
      inp.addEventListener("change", () => saveAllSettings());
      formCard.appendChild(buildFieldRow({ label: "WebDAV 密码（可选）", inputEl: inp, trailingEl: eyeBtn }));
    } else {
      const { inp, eyeBtn } = buildSecretInput({
        value: cfg.apiKey,
        placeholder: "在控制台 → 高级 → API 密钥中生成",
        onInput: (v) => {
          cfg.apiKey = v.trim();
          nasBridgeSvc.clearNasBridgeCache();
        }
      });
      inp.addEventListener("change", () => saveAllSettings());
      formCard.appendChild(buildFieldRow({ label: "API 密钥", inputEl: inp, trailingEl: eyeBtn }));

      const uidInp = v07Core.h("input.bm7-input.bm11-cc-input", {
        attr: { type: "text", autocomplete: "off", placeholder: "可留空，点击测试连接后自动填入" }
      });
      uidInp.value = cfg.userId || "";
      uidInp.addEventListener("input", () => {
        cfg.userId = uidInp.value.trim();
        nasBridgeSvc.clearNasBridgeCache();
      });
      uidInp.addEventListener("change", () => saveAllSettings());
      formCard.appendChild(buildFieldRow({ label: "用户 ID（自动识别）", inputEl: uidInp }));
    }

    // 移动端默认播放器
    formCard.appendChild(
      v07Core.h("div.bm11-cc-field", [
        v07Core.h("div.bm11-cc-field-head", [
          v07Core.h("span.bm11-cc-field-label", { text: "手机 / 平板默认播放器" }),
          v07Core.h("span.bm11-cc-field-hint", { text: "电脑端继续沿用本地播放器（支持手札与时间码）" })
        ]),
        v07Core.segmented(
          [
            { value: "vlc", label: "VLC" },
            { value: "infuse", label: "Infuse" },
            { value: "nplayer", label: "nPlayer" },
            { value: "mpv", label: "MPV" },
            { value: "web", label: "网页" }
          ],
          cfg.mobilePlayer || "vlc",
          async (val) => {
            cfg.mobilePlayer = nasBridgeSvc.normalizeMobilePlayerPreference(val);
            await saveAllSettings();
          },
          "is-small"
        )
      ])
    );

    panelHost.appendChild(formCard);

    // 5. 四态连通状态栏
    const statusBox = v07Core.h("div.bm11-cc-status", {
      cls: connState.tone === "ok" ? "is-ok" : connState.tone === "err" ? "is-err" : connState.tone === "loading" ? "is-loading" : ""
    });
    statusBox.dataset.cloudStatus = connState.tone;
    statusBox.append(
      v07Core.icon(connState.tone === "ok" ? "check" : connState.tone === "err" ? "alert" : connState.tone === "loading" ? "refresh" : "info", 15),
      v07Core.h("span.bm11-cc-status-text", { text: connState.text })
    );
    if (connState.tone === "err" && !guideExpanded) {
      statusBox.appendChild(
        v07Core.button("查看指引", {
          variant: "ghost",
          cls: "bm11-wd-link-btn",
          onClick: () => {
            guideExpanded = true;
            renderCloudTab();
          }
        })
      );
    }
    panelHost.appendChild(statusBox);

    runConnTestRef = async () => {
      if (testingConn) return;
      testingConn = true;
      connState = { tone: "loading", text: "正在发起只读连接测试，验证地址、目录与凭据…" };
      renderCloudTab();
      renderFooter();
      try {
        await saveAllSettings();
        const res = await nasBridgeSvc.testNasConnection(plugin);
        if (res && res.ok) {
          cfg.serverType = res.serverType || cfg.serverType;
          cfg.serverName = res.serverName || cfg.serverName;
          cfg.serverId = res.serverId || cfg.serverId;
          if (res.userId) cfg.userId = res.userId;
          cfg.lastTestedAtMs = Date.now();
          let autoEnabledNote = "";
          if (!cfg.enabled) {
            cfg.enabled = true;
            autoEnabledNote = " · 已自动启用只读云盘连接";
          }
          nasBridgeSvc.clearNasBridgeCache();
          await saveAllSettings();
          const extra = [];
          if (res.userId) extra.push(`用户 ${res.userName || res.userId}`);
          if (Number.isFinite(Number(res.itemCount))) extra.push(`首层 ${res.itemCount} 项`);
          connState = {
            tone: "ok",
            text: `连接成功：${res.serverName || nasBridgeSvc.getNasServerLabel(cfg.serverType)}（${res.serverLabel || cfg.serverType}${res.version ? ` v${res.version}` : ""}）${extra.length ? ` · ${extra.join(" · ")}` : ""}${autoEnabledNote}`
          };
          if (NoticeClass) {
            new NoticeClass(`私有云盘连接成功：${res.serverName || nasBridgeSvc.getNasServerLabel(cfg.serverType)}`, 3600);
          }
        } else {
          connState = {
            tone: "err",
            text: res?.error || "连接失败，请核对网址端口、根目录路径与令牌/密码后重试。"
          };
        }
      } catch (err) {
        connState = {
          tone: "err",
          text: err?.message || "连接异常，请检查网络或服务器状态后重试。"
        };
      } finally {
        testingConn = false;
        if (drawer.isConnected) {
          renderCloudTab();
          renderFooter();
        }
      }
    };
  };

  const renderPrefsTab = () => {
    v07Core.clear(panelHost);

    // 1. 默认直接观看方式 & 切回打卡
    const prefCard = v07Core.h("div.bm11-cc-card.bm11-cc-form");
    const modeSel = v07Core.h("select.bm7-input.bm11-cc-select");
    const modeOpts = [
      { value: "smart", label: "智能优选（单番记住 → 云盘 → 官方正版，推荐）" },
      { value: "official", label: "优先正版官网 / B站单集" },
      { value: "animeko", label: "优先直接打开 Animeko" },
      { value: "kazumi", label: "优先直接打开 Kazumi" },
      { value: "ask", label: "每次都先展开「选择观看方式」抽屉" }
    ];
    for (const o of modeOpts) {
      const opt = v07Core.h("option", { attr: { value: o.value }, text: o.label });
      if ((iwCfg.defaultActionMode || "smart") === o.value) opt.selected = true;
      modeSel.appendChild(opt);
    }
    modeSel.addEventListener("change", async () => {
      iwCfg.defaultActionMode = normalizeActionMode(modeSel.value);
      await saveAllSettings();
    });
    prefCard.appendChild(
      buildFieldRow({
        label: "无本地视频时的默认观看方式",
        hint: "点主播放按钮旁的「换源 ▾」随时可临时切换其他来源",
        inputEl: modeSel
      })
    );
    prefCard.appendChild(
      v07Core.toggleRow({
        label: "外部看片满 3 分钟切回时提示打卡",
        hint: "跳到外部网页、Animeko / Kazumi 或手机播放器看完切回时，在底部弹出温和浮条询问是否标为已看",
        checked: iwCfg.checkInPromptEnabled !== false,
        onChange: async (checked) => {
          iwCfg.checkInPromptEnabled = Boolean(checked);
          await saveAllSettings();
        }
      })
    );
    panelHost.appendChild(prefCard);

    // 2. 官方正版映射字典
    const mapSt = getOnairMapStatus(plugin);
    const mapCard = v07Core.h("div.bm11-cc-card.bm11-cc-map-card");
    const mapDate = mapSt.updatedAtMs
      ? new Date(mapSt.updatedAtMs).toLocaleString("zh-CN", { hour12: false })
      : "尚未拉取";
    mapCard.append(
      v07Core.h("div.bm11-cc-map-info", [
        v07Core.h("div.bm11-cc-field-label", { text: "官方正版放送源映射（bangumi-data）" }),
        v07Core.h("div.bm11-cc-field-hint", {
          text: mapSt.loaded
            ? `已缓存 ${Number(mapSt.subjectCount) || 0} 部作品的 B站、动画疯等官方源 · 更新于 ${mapDate}`
            : "尚未缓存本地映射字典，联网浏览时会自动同步，也可立即手动更新。"
        })
      ]),
      v07Core.button(updatingMap ? "更新中…" : "立即更新映射", {
        icon: "refresh",
        cls: "bm11-wd-act-btn",
        disabled: updatingMap,
        onClick: async () => {
          if (updatingMap) return;
          updatingMap = true;
          renderPrefsTab();
          try {
            const res = await refreshOnairMapNow(plugin);
            if (NoticeClass) {
              new NoticeClass(
                res?.ok
                  ? `正版放送源映射已更新（共 ${res.subjectCount || 0} 部作品）`
                  : `更新映射失败：${res?.error || "请检查网络后重试"}`,
                3600
              );
            }
          } finally {
            updatingMap = false;
            if (drawer.isConnected && activeTab === "prefs") renderPrefsTab();
          }
        }
      })
    );
    panelHost.appendChild(mapCard);

    // 3. 个人备用网址模板（最多 2 项）
    const tplSec = v07Core.h("section.bm11-cc-section");
    tplSec.append(
      v07Core.h("div.bm11-wd-sec-title", { text: "个人备用网址模板（最多 2 项）" }),
      v07Core.h("div.bm11-cc-field-hint", {
        text: "可用占位符：{{bgmId}}、{{titleEncoded}}、{{jpTitleEncoded}}、{{ep}}、{{epPadded}}"
      })
    );
    const slots = Array.isArray(iwCfg.customTemplates) ? iwCfg.customTemplates.slice(0, 2).map((x) => Object.assign({}, x)) : [];
    while (slots.length < 2) {
      slots.push({
        id: `custom-${slots.length + 1}`,
        name: `自定义来源 ${slots.length + 1}`,
        urlTemplate: "",
        enabled: false
      });
    }
    const persistSlots = async () => {
      const cleaned = [];
      for (const s of slots) {
        const tpl = String(s.urlTemplate || "").trim();
        const nm = String(s.name || "").trim();
        if (tpl || nm !== `自定义来源 ${cleaned.length + 1}` || s.enabled) {
          cleaned.push({
            id: s.id,
            name: nm || `自定义来源 ${cleaned.length + 1}`,
            urlTemplate: tpl,
            enabled: Boolean(s.enabled && tpl)
          });
        }
      }
      iwCfg.customTemplates = cleaned;
      await saveAllSettings();
    };
    slots.forEach((slot, idx) => {
      const card = v07Core.h("div.bm11-cc-card.bm11-cc-tpl-card");
      const nameInp = v07Core.h("input.bm7-input.bm11-cc-input", {
        attr: { type: "text", placeholder: `站点名称 ${idx + 1}` }
      });
      nameInp.value = slot.name || `自定义来源 ${idx + 1}`;
      nameInp.addEventListener("change", () => {
        slot.name = nameInp.value.trim() || `自定义来源 ${idx + 1}`;
        persistSlots();
      });

      const chkWrap = v07Core.h("label.bm11-cc-tpl-chk");
      const chk = v07Core.h("input", { attr: { type: "checkbox" } });
      chk.checked = Boolean(slot.enabled && slot.urlTemplate);
      chkWrap.append(chk, v07Core.h("span", { text: "抽屉显示" }));
      chk.addEventListener("change", () => {
        if (chk.checked && !String(slot.urlTemplate || "").trim()) {
          chk.checked = false;
          if (NoticeClass) new NoticeClass("请先填写下方网址模板后再开启显示", 2600);
          return;
        }
        slot.enabled = chk.checked;
        persistSlots();
      });

      const urlInp = v07Core.h("input.bm7-input.bm11-cc-input.is-mono", {
        attr: { type: "text", placeholder: "https://example.com/search?q={{titleEncoded}}&ep={{ep}}" }
      });
      urlInp.value = slot.urlTemplate || "";
      urlInp.addEventListener("change", () => {
        slot.urlTemplate = urlInp.value.trim();
        if (slot.urlTemplate && !chk.checked) {
          chk.checked = true;
          slot.enabled = true;
        } else if (!slot.urlTemplate) {
          chk.checked = false;
          slot.enabled = false;
        }
        persistSlots();
      });

      card.append(v07Core.h("div.bm11-cc-tpl-top", [nameInp, chkWrap]), urlInp);
      tplSec.appendChild(card);
    });
    panelHost.appendChild(tplSec);
  };

  const renderActiveTab = () => {
    v07Core.clear(tabsHost);
    tabsHost.appendChild(
      v07Core.segmented(
        [
          { value: "cloud", label: "私有云盘与媒体库" },
          { value: "prefs", label: "在线偏好与备用源" }
        ],
        activeTab,
        (next) => {
          activeTab = next;
          renderActiveTab();
        },
        "bm11-cc-main-tabs"
      )
    );
    if (activeTab === "prefs") renderPrefsTab();
    else renderCloudTab();
    renderFooter();
  };

  renderActiveTab();
  document.body.appendChild(drawer);
  document.addEventListener("keydown", onKey, true);
  return { el: drawer, close };
}

/* ==================== 样式表（严守 --bm7-* 令牌与跨明暗高对比） ==================== */

function getInstantWatchStyles() {
  return String.raw`
/* ====================== v1.1.0 即点即看：主舞台分割簇、可点击分集、观看方式轻抽屉与切回浮条 ====================== */
.bm11-play-cluster{display:inline-flex;align-items:stretch;max-width:100%;border-radius:var(--bm7-radius-s);overflow:hidden;
  box-shadow:0 6px 16px -8px color-mix(in srgb,var(--bm7-accent) 75%,transparent);}
.bm7-root .bm11-play-cluster .bm11-play-main,
button.bm11-play-main{appearance:none !important;-webkit-appearance:none !important;border-top-right-radius:0 !important;border-bottom-right-radius:0 !important;
  box-shadow:none !important;min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;}
.bm7-root .bm11-play-cluster .bm11-switch-btn,
button.bm11-switch-btn{appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  display:inline-flex !important;align-items:center !important;justify-content:center !important;gap:3px !important;
  height:auto !important;min-height:34px !important;padding:0 10px !important;margin:0 !important;
  border-radius:0 var(--bm7-radius-s) var(--bm7-radius-s) 0 !important;
  border:1px solid color-mix(in srgb,var(--bm7-accent) 45%,var(--bm7-line)) !important;
  border-left:1px solid color-mix(in srgb,var(--bm7-accent-ink) 28%,transparent) !important;
  background:color-mix(in srgb,var(--bm7-accent) 88%,var(--bm7-surface)) !important;
  color:var(--bm7-accent-ink) !important;font-size:12px !important;font-weight:700 !important;white-space:nowrap !important;cursor:pointer !important;
  flex-shrink:0 !important;transition:filter .15s ease,background .15s ease;}
@container bm7stage (max-width: 440px){
  .bm7-hero-actions .bm11-play-cluster{max-width:100%;flex:1 1 auto;min-width:0;}
  .bm7-hero-actions .bm11-play-cluster .bm11-play-main{flex:1 1 auto !important;min-width:0 !important;padding:0 10px !important;font-size:12px !important;gap:5px !important;}
  .bm7-hero-actions .bm11-play-cluster .bm11-switch-btn{flex:0 0 auto !important;flex-shrink:0 !important;padding:0 8px !important;font-size:12px !important;gap:3px !important;}
}
.bm7-root .bm11-play-cluster .bm11-switch-btn:hover,
button.bm11-switch-btn:hover{filter:brightness(1.08);}
.bm7-root .bm11-play-cluster .bm11-switch-btn.is-soft,
button.bm11-switch-btn.is-soft{
  background:color-mix(in srgb,var(--bm7-surface) 84%,var(--bm7-surface-2)) !important;
  border-color:var(--bm7-line) !important;color:var(--bm7-ink) !important;}
.bm7-root .bm11-play-cluster .bm11-btn.is-loading{opacity:.78;cursor:wait;}

.bm7-root button.bm7-ep,button.bm7-ep{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  padding:0 4px !important;margin:0 !important;cursor:pointer !important;
  font-family:inherit;line-height:1 !important;transition:transform .12s ease,border-color .14s ease,background .14s ease;}
.bm7-root button.bm7-ep:hover,button.bm7-ep:hover{
  transform:translateY(-1px);border-color:var(--bm7-accent) !important;color:var(--bm7-accent);}
.bm7-root button.bm7-ep.is-next:hover,button.bm7-ep.is-next:hover{
  color:var(--bm7-accent-ink) !important;filter:brightness(1.06);}
.bm7-ep-bar-row{display:flex;align-items:center;gap:8px;max-width:540px;min-width:0;}
.bm7-ep-bar-row .bm7-ep-bar{flex:1 1 auto;min-width:0;max-width:none;}
.bm7-root button.bm11-ep-picker-btn,button.bm11-ep-picker-btn{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  display:inline-flex !important;align-items:center !important;gap:4px !important;height:24px !important;min-height:24px !important;
  padding:0 9px !important;border-radius:999px !important;border:1px solid var(--bm7-line) !important;
  background:var(--bm7-surface) !important;color:var(--bm7-ink-2) !important;font-size:12px !important;font-weight:650 !important;
  white-space:nowrap !important;cursor:pointer !important;flex-shrink:0 !important;}
.bm7-root button.bm11-ep-picker-btn:hover,button.bm11-ep-picker-btn:hover{
  border-color:var(--bm7-accent) !important;color:var(--bm7-accent) !important;}
.bm11-ep-grid-pop{display:flex;flex-direction:column;gap:8px;}
.bm11-ep-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;max-height:220px;overflow-y:auto;}
.bm7-root button.bm11-ep-grid-cell,button.bm11-ep-grid-cell{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  height:28px !important;min-height:28px !important;padding:0 4px !important;border-radius:7px !important;
  border:1px solid var(--bm7-line) !important;background:var(--bm7-surface-2) !important;color:var(--bm7-ink) !important;
  font-size:12px !important;font-weight:650 !important;cursor:pointer !important;}
.bm7-root button.bm11-ep-grid-cell.is-watched{background:color-mix(in srgb,var(--bm7-accent) 16%,var(--bm7-surface)) !important;color:var(--bm7-accent) !important;}
.bm7-root button.bm11-ep-grid-cell.is-next{background:var(--bm7-accent) !important;border-color:var(--bm7-accent) !important;color:var(--bm7-accent-ink) !important;}

/* 选择观看方式轻抽屉（严守 --bm7-* 令牌隔离，不混读宿主底色） */
.bm11-watch-drawer{position:fixed;inset:0;z-index:10060;display:flex;align-items:center;justify-content:center;padding:16px;background:transparent !important;}
.bm11-watch-drawer .bm11-wd-scrim{position:absolute;inset:0;background:rgb(10 12 18 / .44);animation:bm7-fade-in .18s ease;}
.bm11-watch-drawer .bm11-wd-sheet{
  position:relative;z-index:1;width:min(540px,100%);height:auto;max-height:min(86vh,760px);
  border-radius:18px;border:1px solid var(--bm7-line);background:var(--bm7-surface);color:var(--bm7-ink);
  box-shadow:0 26px 64px -18px rgb(0 0 0 / .48);display:flex;flex-direction:column;overflow:hidden;min-width:0;
  animation:bm7-pop-in .18s cubic-bezier(.2,.9,.3,1);
}
.bm11-watch-drawer[data-bm7-theme="glow"] .bm11-wd-sheet{
  background:color-mix(in srgb,var(--bm7-bg) 92%,var(--bm7-surface));-webkit-backdrop-filter:blur(22px);backdrop-filter:blur(22px);
}
.bm11-watch-drawer.is-leaving .bm11-wd-sheet{opacity:0;transform:translateY(10px);transition:opacity .18s ease,transform .18s ease;}
.bm11-watch-drawer.is-leaving .bm11-wd-scrim{opacity:0;transition:opacity .18s ease;}
.bm11-wd-grab-wrap{display:flex;justify-content:center;padding:8px 0 2px;flex-shrink:0;}
.bm11-wd-grab{width:38px;height:4px;border-radius:999px;background:color-mix(in srgb,var(--bm7-ink) 22%,transparent);}
.bm7-root button.bm11-wd-close,button.bm11-wd-close{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  position:absolute !important;top:12px;right:12px;z-index:3;width:30px !important;height:30px !important;min-height:30px !important;
  padding:0 !important;border-radius:999px !important;border:1px solid var(--bm7-line) !important;
  background:var(--bm7-surface-2) !important;color:var(--bm7-ink-2) !important;display:inline-flex !important;align-items:center !important;justify-content:center !important;cursor:pointer !important;}
.bm7-root button.bm11-wd-close:hover,button.bm11-wd-close:hover{color:var(--bm7-ink) !important;border-color:var(--bm7-accent) !important;}
.bm11-wd-body{padding:18px 18px 20px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:14px;min-width:0;}
.bm11-wd-head{display:flex;align-items:center;gap:12px;padding-right:34px;min-width:0;}
.bm11-wd-cover{width:42px;flex-shrink:0;border-radius:6px;overflow:hidden;border:1px solid var(--bm7-line);}
.bm11-wd-cover .bm7-cover{aspect-ratio:2/3;}
.bm11-wd-titles{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0;}
.bm11-wd-kicker{font-size:12px;font-weight:700;color:var(--bm7-accent);}
.bm11-wd-title{margin:0;font-size:15px;font-weight:780;color:var(--bm7-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.bm11-wd-ep-stepper{display:inline-flex;align-items:center;gap:4px;padding:3px;border-radius:10px;border:1px solid var(--bm7-line);background:var(--bm7-surface-2);flex-shrink:0;}
.bm7-root button.bm11-wd-ep-btn,button.bm11-wd-ep-btn{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  width:26px !important;height:26px !important;min-height:26px !important;padding:0 !important;border-radius:7px !important;
  border:none !important;background:transparent !important;color:var(--bm7-ink) !important;display:inline-flex !important;align-items:center !important;justify-content:center !important;cursor:pointer !important;}
.bm7-root button.bm11-wd-ep-btn:hover:not(:disabled){background:var(--bm7-surface-3) !important;color:var(--bm7-accent) !important;}
.bm7-root button.bm11-wd-ep-btn:disabled{opacity:.38;cursor:default !important;}
.bm11-wd-ep-val{font-size:12.5px;font-weight:750;color:var(--bm7-ink);padding:0 5px;white-space:nowrap;font-variant-numeric:tabular-nums;}

.bm11-wd-inline-notice{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border-radius:10px;
  border:1px solid color-mix(in srgb,var(--bm7-accent) 40%,var(--bm7-line));
  background:color-mix(in srgb,var(--bm7-accent) 10%,var(--bm7-surface));color:var(--bm7-ink);font-size:12px;line-height:1.5;}
.bm11-wd-inline-notice[hidden]{display:none !important;}
.bm11-wd-inline-notice[data-tone="warn"]{border-color:color-mix(in srgb,var(--bm7-gold) 55%,var(--bm7-line));
  background:color-mix(in srgb,var(--bm7-gold) 12%,var(--bm7-surface));}
.bm11-wd-groups{display:flex;flex-direction:column;gap:14px;min-width:0;}
.bm11-wd-section{display:flex;flex-direction:column;gap:8px;min-width:0;}
.bm11-wd-sec-title{font-size:12px;font-weight:750;color:var(--bm7-ink-2);letter-spacing:.02em;}
.bm11-wd-list{display:flex;flex-direction:column;gap:8px;min-width:0;}
.bm11-wd-cloud-slot{display:flex;flex-direction:column;gap:8px;min-width:0;}
.bm11-wd-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;
  padding:10px 12px;border-radius:12px;border:1px solid var(--bm7-line);background:var(--bm7-surface-2);min-width:0;}
.bm11-wd-row-main{display:flex;align-items:flex-start;gap:9px;flex:1 1 200px;min-width:0;}
.bm11-wd-row-ico{width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;
  color:var(--bm7-accent);background:var(--bm7-accent-soft);}
.bm11-wd-row-text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto;}
.bm11-wd-row-title-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}
.bm11-wd-row-title{font-size:13px;font-weight:700;color:var(--bm7-ink);}
.bm11-wd-badge{font-size:12px;font-weight:650;padding:1px 7px;border-radius:999px;background:var(--bm7-accent-soft);color:var(--bm7-accent);white-space:nowrap;}
.bm11-wd-row-sub{font-size:12px;color:var(--bm7-ink-2);line-height:1.4;word-break:break-all;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}
.bm11-wd-row-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0;}
.bm7-root button.bm11-wd-act-btn,button.bm11-wd-act-btn{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  height:30px !important;min-height:30px !important;padding:0 11px !important;border-radius:8px !important;
  font-size:12px !important;font-weight:650 !important;white-space:nowrap !important;cursor:pointer !important;
  border:1px solid var(--bm7-line) !important;background:var(--bm7-surface) !important;color:var(--bm7-ink) !important;}
.bm7-root button.bm11-wd-act-btn.is-primary,button.bm11-wd-act-btn.is-primary{
  background:var(--bm7-accent) !important;border-color:var(--bm7-accent) !important;color:var(--bm7-accent-ink) !important;}
.bm7-root button.bm11-wd-act-btn.is-ghost,button.bm11-wd-act-btn.is-ghost{
  background:transparent !important;border-color:transparent !important;color:var(--bm7-ink-2) !important;}
.bm7-root button.bm11-wd-act-btn:hover:not(:disabled){border-color:var(--bm7-accent) !important;color:var(--bm7-accent) !important;}
.bm7-root button.bm11-wd-act-btn.is-primary:hover:not(:disabled){color:var(--bm7-accent-ink) !important;filter:brightness(1.06);}
.bm11-wd-collapsed-tip{display:flex;align-items:center;justify-content:space-between;gap:10px 12px;flex-wrap:wrap;
  padding:10px 12px;border-radius:11px;border:1px dashed color-mix(in srgb,var(--bm7-accent) 34%,var(--bm7-line));
  background:color-mix(in srgb,var(--bm7-accent) 4%,var(--bm7-surface-2));font-size:12px;color:var(--bm7-ink-2);}
.bm11-wd-collapsed-tip-body{display:flex;flex-direction:column;gap:3px;flex:1 1 220px;min-width:0;}
.bm11-wd-collapsed-tip-title{font-size:12.5px;font-weight:700;color:var(--bm7-ink);line-height:1.4;}
.bm11-wd-collapsed-tip-sub{font-size:12px;color:var(--bm7-ink-2);line-height:1.5;}
.bm7-root button.bm11-wd-link-btn,button.bm11-wd-link-btn{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  height:auto !important;min-height:24px !important;padding:2px 8px !important;border-radius:6px !important;
  border:none !important;background:var(--bm7-accent-soft) !important;color:var(--bm7-accent) !important;
  font-size:12px !important;font-weight:700 !important;cursor:pointer !important;white-space:nowrap !important;}
.bm11-wd-player-seg{align-self:flex-start;}
.bm11-wd-hint-line{font-size:12px;color:var(--bm7-ink-3);line-height:1.45;padding:0 2px;}
.bm11-wd-url-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}
.bm11-wd-url-input{flex:1 1 200px;min-width:0;height:32px;background:var(--bm7-surface-2) !important;color:var(--bm7-ink) !important;border-color:var(--bm7-line) !important;}
.bm11-wd-foot{padding-top:8px;border-top:1px solid var(--bm7-line);display:flex;flex-direction:column;gap:6px;}
.bm11-wd-remember-cur{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--bm7-ink-2);}

/* 移动端 / 窄屏自动转为底部顺滑上滑抽屉 */
@media (max-width: 640px){
  .bm11-watch-drawer{align-items:flex-end;padding:0;}
  .bm11-watch-drawer .bm11-wd-sheet{
    width:100%;max-width:100vw;max-height:86vh;border-radius:18px 18px 0 0;border-left:none;border-right:none;border-bottom:none;
    animation:bm7-sheet-in .22s cubic-bezier(.2,.9,.3,1);
  }
  .bm11-wd-body{flex:1 1 auto;min-height:0;padding:10px 14px calc(22px + env(safe-area-inset-bottom, 0px));}
  .bm11-wd-head{flex:0 0 auto;flex-wrap:wrap;gap:8px 10px;}
  .bm11-wd-ep-stepper{margin-left:auto;}
  .bm11-wd-row{flex-direction:column;align-items:stretch;}
  .bm11-wd-row-main{flex:0 0 auto;width:100%;}
  .bm11-wd-row-actions{width:100%;justify-content:flex-start;}
  .bm7-root button.bm11-wd-act-btn{min-height:34px !important;}
}

/* 3 分钟切回底部温和浮条 & 外部协议温和回退条 */
.bm11-floating-bar{
  position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom, 0px));transform:translateX(-50%);
  z-index:10055;width:min(640px,calc(100vw - 24px));box-sizing:border-box;
  display:flex;align-items:center;justify-content:space-between;gap:10px 14px;flex-wrap:wrap;
  padding:10px 14px;border-radius:14px;border:1px solid color-mix(in srgb,var(--bm7-accent) 36%,var(--bm7-line));
  background:var(--bm7-surface);color:var(--bm7-ink);box-shadow:0 16px 40px -12px rgb(0 0 0 / .38);
  animation:bm7-sheet-in .22s cubic-bezier(.2,.9,.3,1);
}
.bm11-floating-bar[data-bm7-theme="glow"]{
  background:color-mix(in srgb,var(--bm7-bg) 92%,var(--bm7-surface));-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);
}
.bm11-floating-bar.is-leaving{opacity:0;transform:translateX(-50%) translateY(12px);transition:opacity .18s ease,transform .18s ease;}
.bm11-fb-text{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:680;color:var(--bm7-ink);min-width:0;flex:1 1 200px;}
.bm11-fb-text svg{color:var(--bm7-accent);flex-shrink:0;}
.bm11-fb-actions{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;}
.bm7-root button.bm11-fb-btn,button.bm11-fb-btn{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  height:30px !important;min-height:30px !important;padding:0 11px !important;border-radius:8px !important;
  font-size:12px !important;font-weight:680 !important;white-space:nowrap !important;cursor:pointer !important;
  border:1px solid var(--bm7-line) !important;background:var(--bm7-surface-2) !important;color:var(--bm7-ink) !important;}
.bm7-root button.bm11-fb-btn.is-primary,button.bm11-fb-btn.is-primary{
  background:var(--bm7-accent) !important;border-color:var(--bm7-accent) !important;color:var(--bm7-accent-ink) !important;}
.bm7-root button.bm11-fb-btn.is-ghost,button.bm11-fb-btn.is-ghost{
  background:transparent !important;border-color:transparent !important;color:var(--bm7-ink-2) !important;}
.bm7-root button.bm11-fb-close,button.bm11-fb-close{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  width:28px !important;height:28px !important;min-height:28px !important;padding:0 !important;border-radius:8px !important;
  border:none !important;background:transparent !important;color:var(--bm7-ink-2) !important;display:inline-flex !important;align-items:center !important;justify-content:center !important;cursor:pointer !important;}
@media (max-width: 520px){
  .bm11-floating-bar{flex-direction:column;align-items:stretch;padding:12px 14px;gap:10px;width:calc(100vw - 16px);}
  .bm11-fb-text{flex:0 0 auto;width:100%;}
  .bm11-fb-actions{width:100%;justify-content:flex-end;}
}

/* 馆内同主题「私有云盘与在线源快速连接抽屉」（严守 --bm7-* 令牌隔离） */
.bm11-cloud-drawer .bm11-cc-sheet{width:min(580px,100%);max-height:min(88vh,800px);}
.bm11-cc-body{flex:1 1 auto;min-height:0;gap:12px;}
.bm11-cc-head{display:flex;flex-direction:column;gap:8px;padding-right:34px;min-width:0;}
.bm11-cc-head-top{display:flex;align-items:center;gap:6px;min-width:0;}
.bm11-cc-head-top:empty{display:none;}
.bm7-root button.bm11-cc-back-btn,button.bm11-cc-back-btn{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  height:26px !important;min-height:26px !important;padding:0 8px 0 4px !important;border-radius:7px !important;
  border:1px solid var(--bm7-line) !important;background:var(--bm7-surface-2) !important;color:var(--bm7-ink) !important;
  font-size:12px !important;font-weight:650 !important;gap:3px !important;}
.bm7-root button.bm11-cc-back-btn:hover,button.bm11-cc-back-btn:hover{border-color:var(--bm7-accent) !important;color:var(--bm7-accent) !important;}
.bm11-cc-title-col{display:flex;flex-direction:column;gap:2px;min-width:0;}
.bm11-cc-title{margin:0;font-size:16px;font-weight:780;color:var(--bm7-ink);line-height:1.3;}
.bm11-cc-sub{font-size:12px;color:var(--bm7-ink-2);line-height:1.45;}
.bm11-cc-tabs-host{display:flex;min-width:0;}
.bm11-cc-main-tabs{width:100%;display:grid !important;grid-template-columns:repeat(2,minmax(0,1fr));}
.bm11-cc-proto-seg{width:100%;display:grid !important;grid-template-columns:repeat(3,minmax(0,1fr));}
.bm11-cc-panel-host{display:flex;flex-direction:column;gap:12px;min-width:0;}
.bm11-cc-section{display:flex;flex-direction:column;gap:7px;min-width:0;}
.bm11-cc-subproto-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:2px;}
.bm11-cc-subproto-label{font-size:12px;font-weight:650;color:var(--bm7-ink-2);}
.bm11-cc-card{padding:11px 13px;border-radius:12px;border:1px solid var(--bm7-line);background:var(--bm7-surface-2);display:flex;flex-direction:column;gap:10px;min-width:0;}
.bm11-cc-card.is-enable-card{padding:8px 13px;background:color-mix(in srgb,var(--bm7-accent) 5%,var(--bm7-surface-2));border-color:color-mix(in srgb,var(--bm7-accent) 26%,var(--bm7-line));}
.bm11-cc-guide-wrap{display:flex;flex-direction:column;gap:8px;min-width:0;}
.bm11-cc-guide-bar{display:flex;align-items:center;justify-content:space-between;gap:8px 10px;flex-wrap:wrap;padding:8px 11px;border-radius:10px;border:1px dashed color-mix(in srgb,var(--bm7-accent) 36%,var(--bm7-line));background:color-mix(in srgb,var(--bm7-accent) 4%,var(--bm7-surface-2));}
.bm11-cc-guide-bar-text{font-size:12px;color:var(--bm7-ink-2);line-height:1.45;flex:1 1 180px;min-width:0;}
.bm11-cc-guide-box{padding:11px 13px;border-radius:11px;border:1px solid var(--bm7-line);background:var(--bm7-surface);display:flex;flex-direction:column;gap:9px;min-width:0;}
.bm11-cc-guide-intro{display:flex;align-items:center;justify-content:space-between;gap:8px 10px;flex-wrap:wrap;font-size:12px;color:var(--bm7-ink-2);line-height:1.5;}
.bm11-cc-guide-acts{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;}
.bm11-cc-guide-steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;font-size:12px;line-height:1.55;color:var(--bm7-ink-2);}
.bm11-cc-guide-steps strong{color:var(--bm7-ink);font-weight:700;}
.bm11-cc-field{display:flex;flex-direction:column;gap:5px;min-width:0;}
.bm11-cc-field-head{display:flex;align-items:baseline;justify-content:space-between;gap:4px 10px;flex-wrap:wrap;min-width:0;}
.bm11-cc-field-label{font-size:12.5px;font-weight:700;color:var(--bm7-ink);}
.bm11-cc-field-hint{font-size:12px;color:var(--bm7-ink-3);line-height:1.45;}
.bm11-cc-input-row{display:flex;align-items:center;gap:6px;min-width:0;}
.bm11-cloud-drawer input.bm11-cc-input,.bm11-cloud-drawer select.bm11-cc-select{
  flex:1 1 auto !important;width:100% !important;min-width:0 !important;height:34px !important;
  padding:0 10px !important;border-radius:9px !important;border:1px solid var(--bm7-line) !important;
  background:var(--bm7-surface) !important;color:var(--bm7-ink) !important;font-size:12.5px !important;
  box-sizing:border-box !important;}
.bm11-cloud-drawer input.bm11-cc-input:focus,.bm11-cloud-drawer select.bm11-cc-select:focus{
  border-color:var(--bm7-accent) !important;outline:none !important;box-shadow:0 0 0 2px var(--bm7-accent-soft) !important;}
.bm11-cloud-drawer input.bm11-cc-input.is-mono{font-family:var(--font-monospace,monospace) !important;font-size:12px !important;}
.bm11-cc-eye-btn{flex:0 0 auto !important;height:34px !important;min-height:34px !important;}
.bm11-cc-status{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:10px;border:1px solid var(--bm7-line);background:var(--bm7-surface-2);color:var(--bm7-ink-2);font-size:12px;line-height:1.5;min-width:0;}
.bm11-cc-status svg{flex-shrink:0;margin-top:1px;}
.bm11-cc-status-text{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;}
.bm11-cc-status.is-ok{border-color:color-mix(in srgb,var(--bm7-ok) 44%,var(--bm7-line));background:color-mix(in srgb,var(--bm7-ok) 10%,var(--bm7-surface));color:var(--bm7-ink);}
.bm11-cc-status.is-ok svg{color:var(--bm7-ok);}
.bm11-cc-status.is-err{border-color:color-mix(in srgb,var(--bm7-live) 48%,var(--bm7-line));background:color-mix(in srgb,var(--bm7-live) 9%,var(--bm7-surface));color:var(--bm7-ink);}
.bm11-cc-status.is-err svg{color:var(--bm7-live);}
.bm11-cc-status.is-loading{border-color:color-mix(in srgb,var(--bm7-accent) 42%,var(--bm7-line));background:color-mix(in srgb,var(--bm7-accent) 7%,var(--bm7-surface));color:var(--bm7-ink);}
.bm11-cc-status.is-loading svg{color:var(--bm7-accent);}
.bm11-cc-map-card{flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;}
.bm11-cc-map-info{display:flex;flex-direction:column;gap:3px;flex:1 1 200px;min-width:0;}
.bm11-cc-tpl-card{gap:8px;}
.bm11-cc-tpl-top{display:flex;align-items:center;gap:10px;min-width:0;}
.bm11-cc-tpl-chk{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--bm7-ink-2);white-space:nowrap;cursor:pointer;flex-shrink:0;}
.bm11-cc-footer{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px 10px;flex-wrap:wrap;padding:11px 18px;border-top:1px solid var(--bm7-line);background:var(--bm7-surface);}
.bm11-cc-foot-left,.bm11-cc-foot-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.bm7-root button.bm11-cc-settings-link,button.bm11-cc-settings-link{
  appearance:none !important;-webkit-appearance:none !important;box-shadow:none !important;
  height:auto !important;min-height:28px !important;padding:3px 6px !important;border:none !important;border-radius:7px !important;
  background:transparent !important;color:var(--bm7-ink-2) !important;font-size:12px !important;font-weight:600 !important;cursor:pointer !important;}
.bm7-root button.bm11-cc-settings-link:hover,button.bm11-cc-settings-link:hover{color:var(--bm7-accent) !important;background:var(--bm7-surface-2) !important;}
@media (max-width: 640px){
  .bm11-cc-proto-seg{grid-template-columns:1fr;}
  .bm11-cc-footer{padding:10px 14px calc(14px + env(safe-area-inset-bottom, 0px));flex-direction:column-reverse;align-items:stretch;}
  .bm11-cc-foot-right{width:100%;justify-content:stretch;}
  .bm11-cc-foot-right > button{flex:1 1 auto !important;min-height:36px !important;}
  .bm11-cc-foot-left{justify-content:center;}
}

/* 设置页：自定义模板槽与状态条 */
.bm11-tpl-list{display:flex;flex-direction:column;gap:8px;margin:8px 0 12px;}
.bm11-tpl-card{display:flex;flex-direction:column;gap:7px;padding:10px 12px;border-radius:9px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);}
.bm11-tpl-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.bm11-tpl-inputs{display:grid;grid-template-columns:minmax(120px,180px) minmax(0,1fr);gap:8px;}
@media (max-width: 600px){
  .bm11-tpl-inputs{grid-template-columns:minmax(0,1fr);}
}
`;
}

module.exports = {
  DEFAULT_INSTANT_WATCH_SETTINGS,
  RETURN_PROMPT_THRESHOLD_MS,
  getWatchBindingKey,
  normalizeActionMode,
  ensureInstantWatchSettings,
  getAnimeWatchOverride,
  setAnimeWatchOverride,
  createCatalogHostAdapter,
  getOnairMapStatus,
  warmupOnairMapInBackground,
  refreshOnairMapNow,
  peekBestWatchAction,
  executeWatchTarget,
  launchOnlineOrCloudWatch,
  openWatchSourceDrawer,
  openCloudSourceConfigDrawer,
  getCloudProtocolGuideSpec,
  shouldTriggerWatchReturnPrompt,
  registerExternalWatchSession,
  checkAndShowPendingReturnPrompt,
  showWatchReturnFloatingBar,
  dismissWatchReturnFloatingBar,
  showExternalSchemeFallbackBar,
  dismissSchemeFallbackBar,
  installWatchReturnPromptListeners,
  uninstallWatchReturnPromptListeners,
  getCloudSetupBenefitsSummary,
  getInstantWatchStyles
};
