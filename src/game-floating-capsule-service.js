/**
 * 游戏典藏 · 桌面跨屏侧边半透明胶囊与防唤出任务栏悬浮手札服务
 * -------------------------------------------------------------------------
 * 核心能力：
 * 1. 纯插件内置（BRAT 仅下载 main.js + manifest.json 即可运行，无需外部独立安装包），
 *    桌面端基于 Obsidian 内置 @electron/remote.BrowserWindow 创建透明无边框置顶层，移动端自动安全静默。
 * 2. 智能生命周期：平时在 Obsidian 内未运行游戏时不挂载桌面窄条；当从插件内启动收录游戏 / 开启计时，
 *    或后台静默探测到用户直接从桌面快捷方式（.exe / .lnk / Steam .url）启动了已收录游戏时：
 *      - 若馆内正打开该游戏的手札面板，面板播放向屏幕侧边收拢凝结动效并无缝化作桌面侧边胶囊；
 *      - 若馆内未打开手札面板，屏幕旁侧平滑探出胶囊亮显提示（约 2 秒）后优雅退回窄条/全透明态；
 *      - 游戏退出或结束计时后，侧边胶囊平滑收拢退场。支持「预览侧边胶囊」随时调试外观与位置。
 * 3. 六大馆藏外观专属窄条与浮窗材质（跟随 / 暖色纸本 / 封面柔光 / 夜间影院 / 洛琪希手记 / 晴空画集），
 *    支持静默态不透明度（0% 全透明隐形 ～ 100%）与屏幕边缘间距（0px ～ 28px）实时无级调节。
 * 4. 全链路动效与跨多显示器拖拽磁吸：靠近浮起亮显、点击展开为手札浮窗、收拢回弹、跨屏拖拽与松手边缘弹簧吸附。
 * 5. 0ms 内存直连双向镜像同步：草稿输入、新增/编辑/删除手札、勾选/新增待办、攻略链接及进度/时长/评分与馆内实时同步。
 * 6. 全屏游戏防弹任务栏双层保护：非输入态保持 WS_EX_NOACTIVATE + WS_EX_TOOLWINDOW + screen-saver 置顶绝不抢焦点；
 *    输入打字态支持征求用户同意后临时自动收起系统任务栏（收起浮窗或退出时 100% 自动还原）。
 */

const { Notice } = require("obsidian");
const {
  tryRequireNode,
  isDesktopNodeAvailable,
  isMobileEnv,
  toSafeFileUrl
} = require("./platform-env.js");
const { normalizeAppearance } = require("./v07-themes.js");
const noteUtils = require("./note-utils.js");

function readPluginAppearance(plugin) {
  const s = (plugin && plugin.settings) || {};
  let raw = s.archiveAppearance;
  if (!raw && s.archiveVisualTheme && s.archiveVisualTheme !== "obsidian") {
    raw = {
      theme: s.archiveVisualTheme,
      motion: s.archiveDynamicThemeMotion !== false,
      roxyArt: true
    };
  }
  return normalizeAppearance(raw);
}

const WIN_W = 476;
const WIN_H = 608;
const PROCESS_POLL_MS = 4600;

const DEFAULT_GAME_CAPSULE_SETTINGS = {
  enabled: true,
  autoEnabledV2: true,
  autoDetectExternalProcess: true,
  idleOpacity: 42, // 0 ~ 100（支持 0% 全透明隐形）
  edgeMargin: 6, // 0 ~ 28 px
  stripWidth: 6, // 4 ~ 14 px
  stripHeight: 84, // 52 ~ 148 px
  dockSide: "right", // "left" | "right"
  dockRatioY: 0.42, // 0.08 ~ 0.88
  dockDisplayId: null,
  taskbarPolicy: "ask", // "ask" | "auto_hide" | "keep_system"
  taskbarTempApplied: false
};

const IGNORED_HELPER_EXES = new Set([
  "unitycrashhandler64.exe",
  "unitycrashhandler32.exe",
  "crashreportclient.exe",
  "crashhandler.exe",
  "crashhandler64.exe",
  "bugsplat.exe",
  "bugsplat64.exe",
  "cefsubproc.exe",
  "zfgamebrowser.exe",
  "ue4prereqsetup_x64.exe",
  "ueprereqsetup_x64.exe",
  "unins000.exe",
  "unins001.exe",
  "uninstall.exe",
  "vc_redist.x64.exe",
  "vc_redist.x86.exe",
  "dxsetup.exe",
  "dotnetfx.exe",
  "steamerrorreporter.exe",
  "steamerrorreporter64.exe"
]);

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function ensureGameCapsuleSettings(plugin) {
  if (!plugin || !plugin.settings) {
    return Object.assign({}, DEFAULT_GAME_CAPSULE_SETTINGS);
  }
  const raw =
    plugin.settings.gameCapsule && typeof plugin.settings.gameCapsule === "object"
      ? plugin.settings.gameCapsule
      : {};
  // v2 默认启用迁移：平时未运行游戏时不挂载桌面窗口；旧存档首次升级自动开启，之后完全尊重用户手动开关
  const migratedEnabled = raw.autoEnabledV2 ? Boolean(raw.enabled) : true;
  const target =
    plugin.settings.gameCapsule &&
    typeof plugin.settings.gameCapsule === "object" &&
    !Array.isArray(plugin.settings.gameCapsule)
      ? plugin.settings.gameCapsule
      : (plugin.settings.gameCapsule = {});
  Object.assign(target, {
    enabled: migratedEnabled,
    autoEnabledV2: true,
    autoDetectExternalProcess: raw.autoDetectExternalProcess !== false,
    idleOpacity: Math.round(clampNum(raw.idleOpacity, 0, 100, DEFAULT_GAME_CAPSULE_SETTINGS.idleOpacity)),
    edgeMargin: Math.round(clampNum(raw.edgeMargin, 0, 28, DEFAULT_GAME_CAPSULE_SETTINGS.edgeMargin)),
    stripWidth: Math.round(clampNum(raw.stripWidth, 4, 14, DEFAULT_GAME_CAPSULE_SETTINGS.stripWidth)),
    stripHeight: Math.round(clampNum(raw.stripHeight, 52, 148, DEFAULT_GAME_CAPSULE_SETTINGS.stripHeight)),
    dockSide: raw.dockSide === "left" ? "left" : "right",
    dockRatioY: clampNum(raw.dockRatioY, 0.08, 0.88, DEFAULT_GAME_CAPSULE_SETTINGS.dockRatioY),
    dockDisplayId: raw.dockDisplayId !== undefined && raw.dockDisplayId !== null ? Number(raw.dockDisplayId) : null,
    taskbarPolicy:
      raw.taskbarPolicy === "auto_hide" || raw.taskbarPolicy === "keep_system" ? raw.taskbarPolicy : "ask",
    taskbarTempApplied: Boolean(raw.taskbarTempApplied)
  });
  return target;
}

function getElectronRemote() {
  if (!isDesktopNodeAvailable() || isMobileEnv()) return null;
  try {
    const electron = tryRequireNode("electron");
    const remote = (electron && electron.remote) || tryRequireNode("@electron/remote");
    if (remote && remote.BrowserWindow && remote.screen) {
      return remote;
    }
  } catch (_) {}
  return null;
}

function isDesktopCapsuleSupported() {
  return Boolean(getElectronRemote());
}

/* ==================== Windows 任务栏临时自动隐藏与无损还原守卫 ==================== */

const WIN32_TASKBAR_PS = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class BmTaskbarHelper {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct APPBARDATA {
    public int cbSize;
    public IntPtr hWnd;
    public uint uCallbackMessage;
    public uint uEdge;
    public RECT rc;
    public IntPtr lParam;
  }
  [DllImport("shell32.dll")]
  public static extern UIntPtr SHAppBarMessage(uint dwMessage, ref APPBARDATA pData);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  public static int GetState() {
    IntPtr h = FindWindow("System_TrayWnd", null);
    if (h == IntPtr.Zero) h = FindWindow("Shell_TrayWnd", null);
    if (h == IntPtr.Zero) return -1;
    APPBARDATA abd = new APPBARDATA();
    abd.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
    abd.hWnd = h;
    return (int)SHAppBarMessage(4, ref abd);
  }
  public static int SetAutoHide(bool enable) {
    IntPtr h = FindWindow("System_TrayWnd", null);
    if (h == IntPtr.Zero) h = FindWindow("Shell_TrayWnd", null);
    if (h == IntPtr.Zero) return -1;
    APPBARDATA abd = new APPBARDATA();
    abd.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
    abd.hWnd = h;
    int cur = (int)SHAppBarMessage(4, ref abd);
    int next = enable ? (cur | 1) : (cur & ~1);
    abd.lParam = (IntPtr)next;
    SHAppBarMessage(10, ref abd);
    return cur;
  }
}
"@
`;

function runPowerShellHidden(scriptBody, timeoutMs = 4500) {
  return new Promise((resolve) => {
    if (typeof process === "undefined" || process.platform !== "win32") {
      resolve({ ok: false, stdout: "" });
      return;
    }
    const cp = tryRequireNode("child_process");
    if (!cp || typeof cp.execFile !== "function") {
      resolve({ ok: false, stdout: "" });
      return;
    }
    try {
      const fullScript = `$ProgressPreference = 'SilentlyContinue'\n${scriptBody}`;
      const encoded = Buffer.from(fullScript, "utf16le").toString("base64");
      cp.execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
        { encoding: "utf8", windowsHide: true, timeout: timeoutMs },
        (err, stdout) => {
          resolve({ ok: !err, stdout: String(stdout || "").trim() });
        }
      );
    } catch (_) {
      resolve({ ok: false, stdout: "" });
    }
  });
}

const WIN32_GAME_WIN_PS = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class BmGameWinHelper {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr dpiContext);

  public static string InspectAndRaise(long capHwndVal, string[] procNames) {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
    HashSet<int> pidSet = new HashSet<int>();
    if (procNames != null) {
      foreach (string rawName in procNames) {
        if (string.IsNullOrWhiteSpace(rawName)) continue;
        try {
          Process[] arr = Process.GetProcessesByName(rawName);
          foreach (Process p in arr) { pidSet.Add(p.Id); }
        } catch {}
      }
    }
    IntPtr bestHwnd = IntPtr.Zero;
    long bestArea = 0;
    RECT bestRect = new RECT();
    IntPtr fg = GetForegroundWindow();
    bool bestIsFg = false;

    if (pidSet.Count > 0) {
      EnumWindows((hWnd, lParam) => {
        if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
        uint pid = 0;
        GetWindowThreadProcessId(hWnd, out pid);
        if (!pidSet.Contains((int)pid)) return true;
        RECT r;
        if (!GetWindowRect(hWnd, out r)) return true;
        int w = r.Right - r.Left;
        int h = r.Bottom - r.Top;
        if (w < 480 || h < 320) return true;
        long area = (long)w * (long)h;
        bool isFg = (hWnd == fg);
        if ((isFg && !bestIsFg) || (isFg == bestIsFg && area > bestArea)) {
          bestHwnd = hWnd;
          bestArea = area;
          bestRect = r;
          bestIsFg = isFg;
        }
        return true;
      }, IntPtr.Zero);
    }

    if (capHwndVal > 0) {
      try {
        SetWindowPos(new IntPtr(capHwndVal), new IntPtr(-1), 0, 0, 0, 0, 0x0001u | 0x0002u | 0x0010u | 0x0040u);
      } catch {}
    }

    if (bestHwnd == IntPtr.Zero) return "NONE";
    return bestRect.Left + "," + bestRect.Top + "," + bestRect.Right + "," + bestRect.Bottom + "," + (bestIsFg ? "1" : "0");
  }
}
"@
`;

async function applyTempTaskbarAutoHideIfPermitted(plugin) {
  const cfg = ensureGameCapsuleSettings(plugin);
  if (cfg.taskbarPolicy !== "auto_hide") return;
  if (typeof process === "undefined" || process.platform !== "win32") return;
  const rt = getRuntime(plugin);
  if (rt.taskbarSuppressedNow) return;

  const res = await runPowerShellHidden(
    `${WIN32_TASKBAR_PS}\n$cur = [BmTaskbarHelper]::GetState();\nif ($cur -ge 0 -and (($cur -band 1) -eq 0)) { [void][BmTaskbarHelper]::SetAutoHide($true); Write-Output "APPLIED" } else { Write-Output "SKIP" }`
  );
  if (res.ok && res.stdout.includes("APPLIED")) {
    rt.taskbarSuppressedNow = true;
    cfg.taskbarTempApplied = true;
    plugin.saveSettings().catch(() => {});
  }
}

async function restoreTempTaskbarAutoHide(plugin, force = false) {
  const cfg = ensureGameCapsuleSettings(plugin);
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  const needRestore = Boolean((rt && rt.taskbarSuppressedNow) || cfg.taskbarTempApplied || force);
  if (!needRestore) return;
  if (rt) rt.taskbarSuppressedNow = false;
  if (cfg.taskbarTempApplied) {
    cfg.taskbarTempApplied = false;
    if (plugin && typeof plugin.saveSettings === "function") {
      plugin.saveSettings().catch(() => {});
    }
  }
  if (typeof process !== "undefined" && process.platform === "win32") {
    await runPowerShellHidden(`${WIN32_TASKBAR_PS}\n[void][BmTaskbarHelper]::SetAutoHide($false);`);
  }
}

/* ==================== 任务栏防弹出授权询问弹窗 ==================== */

function promptTaskbarPolicyIfNeeded(plugin, onSettled) {
  const cfg = ensureGameCapsuleSettings(plugin);
  if (cfg.taskbarPolicy !== "ask") {
    if (typeof onSettled === "function") onSettled(cfg.taskbarPolicy);
    return;
  }
  const ModalCls = globalThis.__BangumiManagerModal;
  if (!ModalCls || !plugin || !plugin.app) {
    if (typeof onSettled === "function") onSettled("keep_system");
    return;
  }

  class TaskbarConsentModal extends ModalCls {
    constructor(app) {
      super(app);
      this.decided = false;
    }
    onOpen() {
      const { contentEl, modalEl } = this;
      modalEl.addClass("bm-gcap-consent-modal");
      contentEl.empty();
      contentEl.style.maxWidth = "480px";

      contentEl.createEl("h3", {
        text: "全屏游戏展开手札时，是否隐藏底部系统任务栏？"
      });
      const p1 = contentEl.createEl("p", {
        text: "平时侧边胶囊静默贴边、悬停亮显、跨屏拖动，或展开浏览待办与攻略时，窗口采用无焦点置顶模式，不会打断全屏游戏，也不会唤出任务栏。"
      });
      p1.style.fontSize = "13px";
      p1.style.lineHeight = "1.6";
      p1.style.color = "var(--text-normal)";

      const p2 = contentEl.createEl("p", {
        text: "但当你点击输入框准备用输入法打字记手札的那几秒，Windows 系统可能会因焦点切换把底部任务栏顶出来。若你同意，插件会在展开打字期间临时将任务栏设为自动收起，并在收起手札或退出游戏时立即恢复你原本的系统设置。"
      });
      p2.style.fontSize = "13px";
      p2.style.lineHeight = "1.6";
      p2.style.color = "var(--text-muted)";

      const bar = contentEl.createDiv();
      bar.style.display = "flex";
      bar.style.justifyContent = "flex-end";
      bar.style.gap = "8px";
      bar.style.marginTop = "16px";
      bar.style.flexWrap = "wrap";

      const keepBtn = bar.createEl("button", {
        text: "不改动系统设置（允许任务栏浮现）"
      });
      keepBtn.onclick = async () => {
        this.decided = true;
        cfg.taskbarPolicy = "keep_system";
        await plugin.saveSettings();
        this.close();
        if (typeof onSettled === "function") onSettled("keep_system");
      };

      const allowBtn = bar.createEl("button", {
        cls: "mod-cta",
        text: "同意：打字时临时收起任务栏（推荐）"
      });
      allowBtn.onclick = async () => {
        this.decided = true;
        cfg.taskbarPolicy = "auto_hide";
        await plugin.saveSettings();
        this.close();
        if (typeof onSettled === "function") onSettled("auto_hide");
      };
    }
    onClose() {
      this.contentEl.empty();
      if (!this.decided && typeof onSettled === "function") {
        onSettled(cfg.taskbarPolicy);
      }
    }
  }

  new TaskbarConsentModal(plugin.app).open();
}

/* ==================== 本地封面与主题色解析 ==================== */

const CAPSULE_IMAGE_DATA_URI_CACHE = new Map(); // absPath -> { mtimeMs, dataUrl }
const CAPSULE_IMAGE_CACHE_MAX = 24;
const CAPSULE_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

function guessImageMimeFromExt(extLower) {
  switch (extLower) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".bmp":
      return "image/bmp";
    case ".avif":
      return "image/avif";
    case ".svg":
      return "image/svg+xml";
    default:
      return "image/jpeg";
  }
}

function cleanObsidianImageReference(rawCover) {
  let s = String(rawCover || "").trim();
  if (!s) return "";
  // 1. 剥离 Markdown 图片语法：![alt](<path> "title") 或 ![alt](path)
  const mdMatch = s.match(/^!\[[^\]]*\]\(\s*<?([^>\n"]+?)(?:\s+"[^"]*")?>?\s*\)$/);
  if (mdMatch && mdMatch[1]) {
    s = mdMatch[1].trim();
  }
  // 2. 剥离 Obsidian WikiLink / 嵌入语法：![[path/to/img.jpg|180]] 或 [[path/to/img.jpg#anchor|alias]]
  const wikiMatch = s.match(/^!?\[\[([^\]]+)\]\]$/);
  if (wikiMatch && wikiMatch[1]) {
    s = wikiMatch[1].split("|")[0].split("#")[0].trim();
  } else if (s.includes("|") && !/^https?:/i.test(s) && !/^data:/i.test(s)) {
    s = s.split("|")[0].trim();
  }
  // 3. 剥离外层尖括号或引号
  s = s.replace(/^<(.+)>$/, "$1").replace(/^["'](.+)["']$/, "$1").trim();
  if (!/^(?:https?:|data:)/i.test(s) && /%[0-9a-fA-F]{2}/.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch (_) {}
  }
  return s;
}

function fileUrlToLocalPath(rawUrl) {
  let s = String(rawUrl || "").trim();
  if (!/^file:/i.test(s)) return "";
  s = s.replace(/^file:\/\//i, "");
  try {
    s = decodeURIComponent(s);
  } catch (_) {}
  // Windows file:///C:/... -> C:/...
  if (/^\/[a-zA-Z]:[\\/]/.test(s)) {
    s = s.slice(1);
  }
  return s;
}

function readLocalImageAsDataUriCached(absPath, fsMod, pathMod) {
  if (!absPath || !fsMod || !pathMod) return "";
  try {
    const st = fsMod.statSync(absPath);
    if (!st || !st.isFile() || st.size <= 0 || st.size > CAPSULE_IMAGE_MAX_BYTES) {
      return "";
    }
    const mtimeMs = Number(st.mtimeMs) || 0;
    const hit = CAPSULE_IMAGE_DATA_URI_CACHE.get(absPath);
    if (hit && hit.mtimeMs === mtimeMs && hit.dataUrl) {
      // Refresh LRU order
      CAPSULE_IMAGE_DATA_URI_CACHE.delete(absPath);
      CAPSULE_IMAGE_DATA_URI_CACHE.set(absPath, hit);
      return hit.dataUrl;
    }
    const buf = fsMod.readFileSync(absPath);
    if (!buf || buf.length === 0) return "";
    const ext = String(pathMod.extname(absPath) || "").toLowerCase();
    const mime = guessImageMimeFromExt(ext);
    const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
    CAPSULE_IMAGE_DATA_URI_CACHE.set(absPath, { mtimeMs, dataUrl });
    if (CAPSULE_IMAGE_DATA_URI_CACHE.size > CAPSULE_IMAGE_CACHE_MAX) {
      const oldestKey = CAPSULE_IMAGE_DATA_URI_CACHE.keys().next().value;
      if (oldestKey) CAPSULE_IMAGE_DATA_URI_CACHE.delete(oldestKey);
    }
    return dataUrl;
  } catch (_) {
    return "";
  }
}

function resolveCapsuleCoverFileUrl(plugin, rawCover) {
  const clean = cleanObsidianImageReference(rawCover);
  if (!clean) return "";
  if (/^(?:https?:|data:)/i.test(clean)) return clean;

  const pathMod = tryRequireNode("path");
  const fsMod = tryRequireNode("fs");
  if (!pathMod || !fsMod) return "";

  let absCandidate = "";
  if (/^file:/i.test(clean)) {
    const localFromUrl = fileUrlToLocalPath(clean);
    if (localFromUrl && fsMod.existsSync(localFromUrl)) {
      absCandidate = localFromUrl;
    }
  } else if (fsMod.existsSync(clean)) {
    absCandidate = clean;
  }

  if (!absCandidate) {
    try {
      const basePath =
        plugin?.app?.vault?.adapter && typeof plugin.app.vault.adapter.getBasePath === "function"
          ? plugin.app.vault.adapter.getBasePath()
          : "";
      if (basePath) {
        const relNorm = clean.replace(/^\/+/, "");
        const joined = pathMod.join(basePath, relNorm);
        if (fsMod.existsSync(joined)) {
          absCandidate = joined;
        } else {
          const f = plugin.app?.metadataCache?.getFirstLinkpathDest?.(relNorm, "");
          if (f && f.path) {
            const joined2 = pathMod.join(basePath, f.path);
            if (fsMod.existsSync(joined2)) absCandidate = joined2;
          }
        }
      }
    } catch (_) {}
  }

  if (!absCandidate) return "";
  // 保持 webSecurity: true 不降级，同时兼容 data:text/html 与 file:// 悬浮窗，优先转为带 LRU 缓存的 data:image URI
  const dataUri = readLocalImageAsDataUriCached(absCandidate, fsMod, pathMod);
  return dataUri || toSafeFileUrl(absCandidate);
}

function seedHueFromTitle(title) {
  const s = String(title || "Game");
  let h = 212;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) % 360;
  }
  return h;
}

/* ==================== 快捷方式 / Steam .url -> 可执行进程名缓存解析 ==================== */

function findSteamLibraryDirs(fsMod, pathMod) {
  const candidates = [
    "C:\\Program Files (x86)\\Steam",
    "C:\\Program Files\\Steam",
    "D:\\Steam",
    "E:\\Steam"
  ];
  const libs = new Set();
  for (const root of candidates) {
    try {
      const vdf = pathMod.join(root, "steamapps", "libraryfolders.vdf");
      if (fsMod.existsSync(vdf)) {
        libs.add(pathMod.join(root, "steamapps"));
        const txt = fsMod.readFileSync(vdf, "utf8");
        const matches = txt.matchAll(/"path"\s+"([^"]+)"/g);
        for (const m of matches) {
          const p = m[1].replace(/\\\\/g, "\\");
          const sa = pathMod.join(p, "steamapps");
          if (fsMod.existsSync(sa)) libs.add(sa);
        }
      }
    } catch (_) {}
  }
  return Array.from(libs);
}

function collectFolderGameExes(fsMod, pathMod, dirPath, depth = 0, out = new Set(), maxOut = 24) {
  if (!dirPath || depth > 2 || out.size >= maxOut) return out;
  try {
    const entries = fsMod.readdirSync(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (out.size >= maxOut) break;
      const lower = ent.name.toLowerCase();
      if (ent.isFile() && lower.endsWith(".exe") && !IGNORED_HELPER_EXES.has(lower)) {
        out.add(lower);
      } else if (
        ent.isDirectory() &&
        depth < 2 &&
        !/^(?:redist|_commonredist|mono|directx|support|crash|logs|temp|shader)$/i.test(ent.name)
      ) {
        collectFolderGameExes(fsMod, pathMod, pathMod.join(dirPath, ent.name), depth + 1, out, maxOut);
      }
    }
  } catch (_) {}
  return out;
}

const SUBFOLDER_LAUNCHER_DIR_RE = /^(?:launcher|wegamelauncher|bin|binaries|win64|win32|x64|x86|game|client)$/i;
const GENERIC_STUB_EXE_NAMES = new Set(["launcher.exe", "start.exe", "play.exe", "autorun.exe"]);

function scanExecutableNeighborhood(fsMod, pathMod, targetExe, allowSiblings = true) {
  const found = new Set();
  if (!targetExe || !pathMod) return found;
  const base = pathMod.basename(targetExe).toLowerCase();
  if (base.endsWith(".exe") && !IGNORED_HELPER_EXES.has(base)) {
    found.add(base);
  }
  if (!allowSiblings || !fsMod) return found;
  const dir = pathMod.dirname(targetExe);
  collectFolderGameExes(fsMod, pathMod, dir, 0, found, 24);
  const dirBase = pathMod.basename(dir);
  const parentDir = pathMod.dirname(dir);
  if (parentDir && parentDir !== dir) {
    if (SUBFOLDER_LAUNCHER_DIR_RE.test(dirBase)) {
      collectFolderGameExes(fsMod, pathMod, parentDir, 0, found, 24);
      const grandParent = pathMod.dirname(parentDir);
      if (/^(?:binaries)$/i.test(pathMod.basename(parentDir)) && grandParent && grandParent !== parentDir) {
        collectFolderGameExes(fsMod, pathMod, grandParent, 0, found, 24);
      }
    }
  }
  return found;
}

function buildTrackableExeMap(plugin) {
  const rt = getRuntime(plugin);
  const games = Array.isArray(plugin?.settings?.gameCollection) ? plugin.settings.gameCollection : [];
  const sig = games.map((g) => `${g?.id || ""}:${g?.exePath || ""}:${g?.romPath || ""}`).join("|");
  if (rt.exeMapSig === sig && rt.exeMap) return rt.exeMap;

  const map = new Map(); // exeLower -> game
  const byGameId = new Map(); // gameId -> Set<exeLower>
  const fsMod = tryRequireNode("fs");
  const pathMod = tryRequireNode("path");
  const electron = tryRequireNode("electron");
  if (!fsMod || !pathMod) {
    rt.exeMapSig = sig;
    rt.exeMap = map;
    rt.exeSetByGame = byGameId;
    return map;
  }

  const addForGame = (g, exeSet) => {
    if (!g || !g.id || !exeSet) return;
    if (!byGameId.has(g.id)) byGameId.set(g.id, new Set());
    const bucket = byGameId.get(g.id);
    exeSet.forEach((exeName) => {
      bucket.add(exeName);
      // 避免通用的 launcher.exe 在外部静默扫描时误抢其他游戏，但有明确游戏名 exe 时优先绑定
      if (!map.has(exeName) && (!GENERIC_STUB_EXE_NAMES.has(exeName) || exeSet.size === 1)) {
        map.set(exeName, g);
      }
    });
  };

  let steamLibs = null;
  for (const g of games) {
    if (!g || !g.id) continue;
    const rawPath = String(g.exePath || "").trim();
    if (!rawPath) continue;

    const registerDirOrExe = (targetExe) => {
      if (!targetExe) return;
      const exeSet = scanExecutableNeighborhood(fsMod, pathMod, targetExe, g.launchMode !== "emulator");
      addForGame(g, exeSet);
    };

    const steamMatch = rawPath.match(/^steam:\/\/rungameid\/(\d+)/i);
    if (steamMatch) {
      const appId = steamMatch[1];
      if (!steamLibs) steamLibs = findSteamLibraryDirs(fsMod, pathMod);
      for (const sa of steamLibs) {
        const acf = pathMod.join(sa, `appmanifest_${appId}.acf`);
        if (fsMod.existsSync(acf)) {
          try {
            const acfTxt = fsMod.readFileSync(acf, "utf8");
            const mDir = acfTxt.match(/"installdir"\s+"([^"]+)"/i);
            if (mDir && mDir[1]) {
              const installFull = pathMod.join(sa, "common", mDir[1]);
              const exes = collectFolderGameExes(fsMod, pathMod, installFull, 0, new Set(), 24);
              addForGame(g, exes);
            }
          } catch (_) {}
          break;
        }
      }
      continue;
    }

    if (!fsMod.existsSync(rawPath)) continue;
    const ext = pathMod.extname(rawPath).toLowerCase();
    if (ext === ".exe") {
      registerDirOrExe(rawPath);
    } else if (ext === ".lnk") {
      try {
        if (electron?.shell && typeof electron.shell.readShortcutLink === "function") {
          const info = electron.shell.readShortcutLink(rawPath);
          if (info && info.target) registerDirOrExe(info.target);
        }
      } catch (_) {}
    } else if (ext === ".url") {
      try {
        const txt = fsMod.readFileSync(rawPath, "utf8");
        const mUrl = txt.match(/^\s*URL\s*=\s*(.+)$/im);
        const urlStr = mUrl ? mUrl[1].trim() : "";
        const sm = urlStr.match(/^steam:\/\/rungameid\/(\d+)/i);
        if (sm) {
          if (!steamLibs) steamLibs = findSteamLibraryDirs(fsMod, pathMod);
          for (const sa of steamLibs) {
            const acf = pathMod.join(sa, `appmanifest_${sm[1]}.acf`);
            if (fsMod.existsSync(acf)) {
              const acfTxt = fsMod.readFileSync(acf, "utf8");
              const mDir = acfTxt.match(/"installdir"\s+"([^"]+)"/i);
              if (mDir && mDir[1]) {
                const installFull = pathMod.join(sa, "common", mDir[1]);
                const exes = collectFolderGameExes(fsMod, pathMod, installFull, 0, new Set(), 24);
                addForGame(g, exes);
              }
              break;
            }
          }
        }
      } catch (_) {}
    }
  }

  rt.exeMapSig = sig;
  rt.exeMap = map;
  rt.exeSetByGame = byGameId;
  return map;
}

function collectCandidateExesForGame(plugin, game, extraExePath = "") {
  const out = new Set();
  if (!plugin || !game) return out;
  try {
    const tracker = require("./game-playtime-tracker-service.js");
    if (tracker && typeof tracker.describeGameWatchTargets === "function") {
      const desc = tracker.describeGameWatchTargets(plugin, game);
      if (desc) {
        const pathMod = tryRequireNode("path");
        (desc.fallbackNames || []).forEach((x) => out.add(x));
        (desc.customNames || []).forEach((x) => out.add(x));
        (desc.exactPaths || []).forEach((p) => {
          const base = pathMod ? pathMod.basename(p).toLowerCase() : String(p).toLowerCase();
          if (base && !GENERIC_STUB_EXE_NAMES.has(base)) out.add(base);
        });
      }
    }
  } catch (_) {}
  if (out.size === 0) {
    buildTrackableExeMap(plugin);
    const rt = getRuntime(plugin);
    const cached = rt.exeSetByGame && rt.exeSetByGame.get(game.id);
    if (cached) {
      cached.forEach((x) => out.add(x));
    }
  }
  if (extraExePath) {
    const fsMod = tryRequireNode("fs");
    const pathMod = tryRequireNode("path");
    const extra = scanExecutableNeighborhood(fsMod, pathMod, extraExePath, game.launchMode !== "emulator");
    extra.forEach((x) => {
      if (!GENERIC_STUB_EXE_NAMES.has(x)) out.add(x);
    });
  }
  return out;
}

function queryRunningProcessNamesWin32() {
  return new Promise((resolve) => {
    const cp = tryRequireNode("child_process");
    if (!cp || typeof cp.execFile !== "function") {
      resolve(null);
      return;
    }
    if (typeof process !== "undefined" && process.platform === "win32") {
      cp.execFile(
        "tasklist.exe",
        ["/FO", "CSV", "/NH"],
        { encoding: "utf8", windowsHide: true, timeout: 3500, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null);
            return;
          }
          const set = new Set();
          const lines = stdout.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!line || line[0] !== '"') continue;
            const endQuote = line.indexOf('"', 1);
            if (endQuote > 1) {
              set.add(line.slice(1, endQuote).toLowerCase());
            }
          }
          resolve(set);
        }
      );
    } else {
      cp.execFile("ps", ["-A", "-o", "comm="], { encoding: "utf8", timeout: 3500 }, (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const pathMod = tryRequireNode("path");
        const set = new Set();
        stdout.split(/\r?\n/).forEach((l) => {
          const t = l.trim();
          if (t) set.add((pathMod ? pathMod.basename(t) : t).toLowerCase());
        });
        resolve(set);
      });
    }
  });
}

/* ==================== 运行时状态机与馆内连接器 ==================== */

function getRuntime(plugin) {
  if (!plugin._bmGameCapsuleRuntime) {
    plugin._bmGameCapsuleRuntime = {
      win: null,
      winReady: false,
      concealed: false,
      retiring: false,
      retireTimer: null,
      pendingSyncPayload: null,
      activeGameId: null,
      activeSource: "", // "internal" | "external" | "preview" | "companion" | "studio"
      mode: "game", // "game" | "anime"
      activeAnime: null,
      animeDraftByKey: {},
      animeTimeInputByKey: {},
      animeStagedImagesByKey: {},
      animeCaptureHint: "",
      completionPrompt: null,
      completionPromptTimer: null,
      completionPromptHovered: false,
      completionFlashText: "",
      completionFlashTimer: null,
      pausedByPlugin: false,
      dismissedGameIds: new Set(),
      dismissedAnimeSession: false,
      externalSessionStartMs: 0,
      externalMatchedExe: "",
      adoptedSession: null, // { gameId, candidateExes, finalizeSession }
      protocolWatch: null, // { gameId, candidateExes, expiresAtMs, seenRunning }
      expanded: false,
      pinned: false,
      focusOwnedNow: false,
      dragging: false,
      userDraggedThisSession: false,
      hoverAwake: false,
      greetingActive: false,
      greetingClearTimer: null,
      hostPassThrough: true,
      cursorTimer: null,
      zOrderBurstTimers: [],
      lastZOrderTickMs: 0,
      inModalListeners: new Map(), // gameId -> { syncFromExternal, collapseToEdge }
      stageRefreshListeners: new Set(),
      pollTimer: null,
      pollingBusy: false,
      snapAnimTimer: null,
      dragBaseCursor: null,
      dragBaseWinPos: null,
      exeMapSig: "",
      exeMap: null,
      exeSetByGame: null,
      taskbarSuppressedNow: false,
      hostHtmlPath: ""
    };
  }
  return plugin._bmGameCapsuleRuntime;
}

function registerOpenJournalModalHook(plugin, gameId, hooks) {
  if (!plugin || !gameId) return () => {};
  const rt = getRuntime(plugin);
  rt.inModalListeners.set(gameId, hooks);
  return () => {
    if (rt.inModalListeners.get(gameId) === hooks) {
      rt.inModalListeners.delete(gameId);
    }
  };
}

function registerGameStageRefreshHook(plugin, fn) {
  if (!plugin || typeof fn !== "function") return () => {};
  const rt = getRuntime(plugin);
  rt.stageRefreshListeners.add(fn);
  return () => {
    rt.stageRefreshListeners.delete(fn);
  };
}

function notifyObsidianViewsUpdated(plugin, gameId, origin = "capsule") {
  if (!plugin) return;
  const rt = getRuntime(plugin);
  if (origin === "capsule" && gameId) {
    const modalHook = rt.inModalListeners.get(gameId);
    if (modalHook && typeof modalHook.syncFromExternal === "function") {
      try {
        modalHook.syncFromExternal();
      } catch (_) {}
    }
  }
  if (origin === "capsule") {
    for (const refreshFn of Array.from(rt.stageRefreshListeners)) {
      try {
        refreshFn();
      } catch (_) {}
    }
  }
  if (origin === "obsidian") {
    broadcastToCapsuleWindow(plugin);
  }
}

/* ==================== 显示器几何计算与跨屏弹簧吸附 ==================== */

function resolveTargetDisplay(remote, cfg) {
  const displays = remote.screen.getAllDisplays();
  if (cfg.dockDisplayId !== null) {
    const matched = displays.find((d) => d.id === cfg.dockDisplayId);
    if (matched) return matched;
  }
  try {
    const curWin = remote.getCurrentWindow && remote.getCurrentWindow();
    if (curWin && !curWin.isDestroyed()) {
      const b = curWin.getBounds();
      return remote.screen.getDisplayNearestPoint({
        x: Math.round(b.x + b.width / 2),
        y: Math.round(b.y + b.height / 2)
      });
    }
  } catch (_) {}
  return remote.screen.getPrimaryDisplay();
}

function computeDockedWindowRect(display, cfg) {
  const b = display.bounds;
  const w = Math.min(WIN_W, Math.max(340, b.width - 16));
  const h = Math.min(WIN_H, Math.max(420, b.height - 24));
  const x = cfg.dockSide === "left" ? b.x : b.x + b.width - w;
  const centerY = b.y + Math.round(b.height * clampNum(cfg.dockRatioY, 0.08, 0.88, 0.42));
  const minY = b.y + 8;
  const maxY = Math.max(minY, b.y + b.height - h - 8);
  const y = Math.max(minY, Math.min(maxY, Math.round(centerY - h / 2)));
  return { x, y, width: w, height: h };
}

function animateWindowToPosition(rt, targetX, targetY, durationMs = 280, onDone) {
  if (!rt.win || rt.win.isDestroyed()) {
    if (typeof onDone === "function") onDone();
    return;
  }
  if (rt.snapAnimTimer) {
    clearInterval(rt.snapAnimTimer);
    rt.snapAnimTimer = null;
  }
  const [startX, startY] = rt.win.getPosition();
  const dx = targetX - startX;
  const dy = targetY - startY;
  if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
    rt.win.setPosition(Math.round(targetX), Math.round(targetY));
    if (typeof onDone === "function") onDone();
    return;
  }
  const t0 = Date.now();
  // 带微弱物理吸附弹性的平滑阻尼曲线
  const easeOutBackSoft = (t) => {
    const c1 = 1.18;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };
  rt.snapAnimTimer = setInterval(() => {
    if (!rt.win || rt.win.isDestroyed()) {
      clearInterval(rt.snapAnimTimer);
      rt.snapAnimTimer = null;
      return;
    }
    const p = Math.min(1, (Date.now() - t0) / durationMs);
    const e = p >= 1 ? 1 : easeOutBackSoft(p);
    const nx = Math.round(startX + dx * e);
    const ny = Math.round(startY + dy * e);
    try {
      rt.win.setPosition(nx, ny);
    } catch (_) {}
    if (p >= 1) {
      clearInterval(rt.snapAnimTimer);
      rt.snapAnimTimer = null;
      try {
        rt.win.setPosition(Math.round(targetX), Math.round(targetY));
      } catch (_) {}
      if (typeof onDone === "function") onDone();
    }
  }, 14);
}

/* ==================== 悬浮窗载荷序列化 ==================== */

function findGameForCapsule(plugin, preferredGameId = null) {
  const games = Array.isArray(plugin?.settings?.gameCollection) ? plugin.settings.gameCollection : [];
  if (preferredGameId) {
    const hit = games.find((g) => g && g.id === preferredGameId);
    if (hit) return hit;
  }
  if (games.length > 0) {
    return games[0];
  }
  return null;
}

function buildAnimeCapsuleDto(plugin, rt) {
  let companionCfg = {
    clipFormat: "webp",
    clipDurationSec: 3.5,
    clipWidth: 640,
    clipFps: 15,
    shortcutCaptureFrame: "Alt+S",
    shortcutCaptureClip: "Alt+G",
    shortcutSubmitNote: "Enter",
    autoBlurAfterSubmit: true
  };
  try {
    const companion = require("./media-companion-core.js");
    if (companion && typeof companion.ensureAnimeCompanionSettings === "function") {
      const c = companion.ensureAnimeCompanionSettings(plugin);
      companionCfg = {
        clipFormat: c.clipFormat || "webp",
        clipDurationSec: Number(c.clipDurationSec) || 3.5,
        clipWidth: Number(c.clipWidth) || 640,
        clipFps: Number(c.clipFps) || 15,
        shortcutCaptureFrame: c.shortcutCaptureFrame || "Alt+S",
        shortcutCaptureClip: c.shortcutCaptureClip || "Alt+G",
        shortcutSubmitNote: c.shortcutSubmitNote || "Enter",
        autoBlurAfterSubmit: c.autoBlurAfterSubmit !== false
      };
    }
  } catch (_) {}

  const act = rt.activeAnime;
  if (!act || !act.item) {
    const previewReviews = Array.isArray(rt.previewAnimeReviews) && rt.previewAnimeReviews.length > 0
      ? rt.previewAnimeReviews
      : [
          {
            id: "sample-rev-1",
            scopeCode: "EP03",
            scopeDisplay: "第03话",
            timestamp: "08:45",
            typeLabel: "吐槽",
            text: "这段推轨配弦乐太克制了，情绪刚好顶上来。",
            coverPath: "",
            coverFileUrl: ""
          }
        ];
    return {
      animeKey: "__preview_anime__",
      title: "示例作品 · 看番侧边手札预览",
      watchedEpisodes: 2,
      totalEpisodes: 12,
      episode: 3,
      videoPath: "",
      positionSec: 862,
      durationSec: 1440,
      formattedTime: "14:22",
      precision: "exact_ms",
      playState: "playing",
      playerKind: "potplayer",
      pausedByPlugin: Boolean(rt.pausedByPlugin),
      coverFileUrl: "",
      hue: 215,
      draft: String(rt.animeDraftByKey?.__preview_anime__ || ""),
      manualTimecode: String(rt.animeTimeInputByKey?.__preview_anime__ || ""),
      stagedImages: (rt.animeStagedImagesByKey?.__preview_anime__ || []).slice(0, 6),
      subtitles: [
        { startSec: 858, endSec: 861, timestamp: "14:18", speaker: "", text: "明明大家都很清楚，旅程终会有告别的一天。", role: "prev" },
        { startSec: 861.5, endSec: 865, timestamp: "14:21", speaker: "", text: "可正因为短暂，这段一起走过的时光才弥足珍贵。", role: "current" },
        { startSec: 866, endSec: 869, timestamp: "14:26", speaker: "", text: "走吧，去下一个城镇看看。", role: "next" }
      ],
      captureHint: String(rt.animeCaptureHint || ""),
      frameBusy: Boolean(rt.animeFrameBusy),
      clipBusy: Boolean(rt.animeClipBusy),
      lastSubmitSeq: Number(rt.animeLastSubmitSeq) || 0,
      lastSubmitSummary: String(rt.animeLastSubmitSummary || ""),
      prefs: companionCfg,
      reviews: previewReviews
    };
  }

  const item = act.item;
  const animeKey = act.animeKey || (item.subjectId ? `bgm:${item.subjectId}` : item.name || "anime");
  const ep = Math.max(1, parseInt(act.episode, 10) || Math.max(1, Number(item.watchedEpisodes) || 1));
  const isExact = act.precision === "exact_ms";
  const rawPosNum = Number(act.positionSec);
  const hasAnyPos =
    act.positionSec !== null &&
    act.positionSec !== undefined &&
    act.positionSec !== "" &&
    Number.isFinite(rawPosNum) &&
    rawPosNum >= 0;
  const posSec = isExact && hasAnyPos ? Math.max(0, Math.floor(rawPosNum)) : null;
  const durSec = isExact && Number.isFinite(Number(act.durationSec)) ? Math.max(0, Math.floor(Number(act.durationSec))) : null;
  const fallbackManualTc =
    !isExact && hasAnyPos && rawPosNum > 0 ? noteUtils.formatSecondsToTimestamp(Math.floor(rawPosNum), false) : "";
  const rawStaged = (rt.animeStagedImagesByKey?.[animeKey] || []).slice(0, 6);
  const resolvedStaged = rawStaged.map((im) => {
    if (!im) return im;
    const existingUrl = String(im.fileUrl || "").trim();
    if (existingUrl.startsWith("data:")) return im;
    const resolvedUrl = resolveCapsuleCoverFileUrl(plugin, im.path || existingUrl);
    return Object.assign({}, im, { fileUrl: resolvedUrl || existingUrl });
  });
  const rawReviews = Array.isArray(item.reviews) ? item.reviews : [];
  const mappedReviews = rawReviews
    .slice()
    .reverse()
    .slice(0, 18)
    .map((r, i) => {
      const norm = noteUtils.normalizeReviewEntry(r, i);
      const covPath = norm.coverImage || (Array.isArray(norm.images) && norm.images[0] ? norm.images[0].path : "");
      return {
        id: norm.id,
        scopeCode: norm.scopeCode,
        scopeDisplay: norm.scopeDisplay,
        epStart: norm.epStart,
        timestamp: norm.timestamp || "",
        typeLabel: norm.typeLabel || "吐槽",
        text: norm.text || (norm.isPlaceholder ? "（待补完时间点手札）" : ""),
        coverPath: covPath,
        coverFileUrl: covPath ? resolveCapsuleCoverFileUrl(plugin, covPath) : ""
      };
    });

  return {
    animeKey,
    title: item.name || "未命名动画",
    watchedEpisodes: Math.max(0, Number(item.watchedEpisodes) || 0),
    totalEpisodes: parseInt(item.totalEpisodes, 10) || 0,
    episode: ep,
    videoPath: String(act.videoPath || ""),
    positionSec: posSec,
    durationSec: durSec,
    formattedTime: posSec !== null ? noteUtils.formatSecondsToTimestamp(posSec, false) : "",
    precision: isExact ? "exact_ms" : "episode_only",
    playState: String(act.playState || "unknown"),
    playerKind: String(act.playerKind || ""),
    pausedByPlugin: Boolean(rt.pausedByPlugin),
    coverFileUrl: resolveCapsuleCoverFileUrl(plugin, item.cover),
    hue: seedHueFromTitle(item.name),
    draft: String(rt.animeDraftByKey?.[animeKey] || ""),
    manualTimecode: String(rt.animeTimeInputByKey?.[animeKey] || fallbackManualTc || ""),
    stagedImages: resolvedStaged,
    subtitles: Array.isArray(act.subtitles) ? act.subtitles.slice(0, 3) : [],
    captureHint: String(rt.animeCaptureHint || ""),
    frameBusy: Boolean(rt.animeFrameBusy),
    clipBusy: Boolean(rt.animeClipBusy),
    lastSubmitSeq: Number(rt.animeLastSubmitSeq) || 0,
    lastSubmitSummary: String(rt.animeLastSubmitSummary || ""),
    prefs: companionCfg,
    reviews: mappedReviews
  };
}

function buildCapsuleStatePayload(plugin, extra = {}) {
  const rt = getRuntime(plugin);
  const cfg = ensureGameCapsuleSettings(plugin);
  const appearance = readPluginAppearance(plugin);
  const isDark =
    typeof document !== "undefined" && document.body
      ? document.body.classList.contains("theme-dark")
      : false;
  const mode = rt.mode === "anime" ? "anime" : "game";
  const game = findGameForCapsule(plugin, rt.activeGameId);
  const ui = plugin.__gameJournalUi || (plugin.__gameJournalUi = { tabByGame: {}, drafts: {}, showDone: false });

  let gameDto = null;
  if (game) {
    gameDto = {
      id: game.id,
      title: game.title || "未命名游戏",
      developer: game.developer || "",
      status: game.status || "在玩",
      currentProgress: game.currentProgress || "",
      playHours: Math.round((Number(game.playHours) || 0) * 100) / 100,
      score: game.score !== undefined && game.score !== null && game.score !== "" ? Number(game.score) : "",
      coverFileUrl: resolveCapsuleCoverFileUrl(plugin, game.coverUrl),
      hue: seedHueFromTitle(game.title),
      draft: String(ui.drafts?.[game.id] || ""),
      activeTab: ui.tabByGame?.[game.id] || "notes",
      showDone: Boolean(ui.showDone),
      playNotes: Array.isArray(game.playNotes) ? game.playNotes.slice(0, 60) : [],
      todos: Array.isArray(game.todos) ? game.todos.slice(0, 80) : [],
      strategyUrls: Array.isArray(game.strategyUrls) ? game.strategyUrls.slice(0, 50) : []
    };
  } else {
    gameDto = {
      id: "__preview_placeholder__",
      title: "示例游戏 · 侧边手札预览",
      developer: "收录游戏后将自动关联对应笔记",
      status: "在玩",
      currentProgress: "序章",
      playHours: 1.5,
      score: 9,
      coverFileUrl: "",
      hue: 208,
      draft: "",
      activeTab: "notes",
      showDone: false,
      playNotes: [
        {
          id: "sample-1",
          text: "在游戏运行时，把鼠标移到屏幕边缘即可唤起这枚胶囊，点开随时记录剧情想法、勾选待办或查看攻略。",
          chapter: "序章",
          hoursAtNote: 1.5,
          createdAt: new Date().toISOString()
        }
      ],
      todos: [{ id: "sample-td-1", text: "试试拖动顶栏把胶囊吸附到屏幕左侧或其他显示器", done: false }],
      strategyUrls: []
    };
  }

  const animeDto = mode === "anime" ? buildAnimeCapsuleDto(plugin, rt) : null;

  return Object.assign(
    {
      mode,
      capsule: cfg,
      appearance: {
        theme: appearance.theme || "follow",
        celFx: appearance.celFx || "prism",
        motionLevel: appearance.motionLevel || "full",
        isDark
      },
      runtime: {
        mode,
        source: rt.activeSource || "",
        expanded: Boolean(rt.expanded),
        pinned: Boolean(rt.pinned),
        isPreview: rt.activeSource === "preview",
        isStudio: rt.activeSource === "studio",
        concealed: Boolean(rt.concealed),
        pausedByPlugin: Boolean(rt.pausedByPlugin)
      },
      completionPrompt: rt.completionPrompt || null,
      completionFlashText: String(rt.completionFlashText || ""),
      game: gameDto,
      anime: animeDto
    },
    extra
  );
}

function broadcastToCapsuleWindow(plugin, extra = {}) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt || !rt.win || rt.win.isDestroyed()) return;
  const payload = buildCapsuleStatePayload(plugin, extra);
  if (!rt.winReady) {
    rt.pendingSyncPayload = payload;
    return;
  }
  try {
    rt.win.webContents.send("bm-host-state", payload);
  } catch (_) {}
}

/* ==================== 悬浮窗独立 HTML 构建器（6 主题定制 + 全链路丝滑动效） ==================== */

function ensureCapsuleHostHtmlFile(plugin) {
  const rt = getRuntime(plugin);
  const fsMod = tryRequireNode("fs");
  const pathMod = tryRequireNode("path");
  const osMod = tryRequireNode("os");
  if (!fsMod || !pathMod || !osMod) return "";

  const dir = pathMod.join(osMod.tmpdir(), "bangumi-manager-game-capsule");
  fsMod.mkdirSync(dir, { recursive: true });
  const filePath = pathMod.join(dir, "capsule-overlay-v3.html");
  fsMod.writeFileSync(filePath, CAPSULE_WINDOW_HTML, "utf8");
  rt.hostHtmlPath = filePath;
  return filePath;
}

const CAPSULE_WINDOW_HTML = String.raw`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>游戏侧边手札</title>
<style>
  :root {
    --cap-bg: rgba(250, 250, 252, 0.94);
    --cap-bg-2: rgba(240, 242, 247, 0.92);
    --cap-ink: #1e222b;
    --cap-ink-2: #525968;
    --cap-ink-3: #848d9f;
    --cap-line: rgba(30, 36, 50, 0.11);
    --cap-accent: #4c6ef5;
    --cap-accent-soft: rgba(76, 110, 245, 0.13);
    --cap-strip-bg: linear-gradient(180deg, rgba(255,255,255,0.88), rgba(226,232,248,0.84));
    --cap-strip-border: rgba(76, 110, 245, 0.42);
    --cap-strip-core: #4c6ef5;
    --cap-shadow: 0 18px 44px rgba(12, 18, 32, 0.24), 0 2px 10px rgba(12, 18, 32, 0.10);
    --cap-idle-alpha: 0.42;
    --cap-edge-gap: 6px;
    --cap-strip-w: 6px;
    --cap-strip-h: 84px;
    --cap-hue: 212;
  }
  body.is-dark {
    --cap-bg: rgba(25, 27, 34, 0.94);
    --cap-bg-2: rgba(35, 38, 48, 0.92);
    --cap-ink: #eef1f7;
    --cap-ink-2: #b4bccb;
    --cap-ink-3: #7d8698;
    --cap-line: rgba(255, 255, 255, 0.10);
    --cap-accent: #748ffc;
    --cap-accent-soft: rgba(116, 143, 252, 0.16);
    --cap-strip-bg: linear-gradient(180deg, rgba(46,52,68,0.92), rgba(28,32,44,0.90));
    --cap-strip-border: rgba(116, 143, 252, 0.48);
    --cap-strip-core: #8ce99a;
    --cap-shadow: 0 20px 48px rgba(0, 0, 0, 0.55), 0 2px 12px rgba(0, 0, 0, 0.36);
  }

  /* ── 六大馆藏外观个性化材质（窄条 + 胶囊 + 手札浮窗） ── */
  body[data-theme="paper"] {
    --cap-bg: rgba(251, 247, 239, 0.96);
    --cap-bg-2: rgba(241, 233, 219, 0.94);
    --cap-ink: #34281d;
    --cap-ink-2: #6b5642;
    --cap-ink-3: #99826b;
    --cap-line: rgba(115, 84, 52, 0.16);
    --cap-accent: #8f683d;
    --cap-accent-soft: rgba(143, 104, 61, 0.14);
    --cap-strip-bg: linear-gradient(180deg, #fdfaf3 0%, #eadcc6 100%);
    --cap-strip-border: rgba(143, 104, 61, 0.52);
    --cap-strip-core: #8f683d;
  }
  body.is-dark[data-theme="paper"] {
    --cap-bg: rgba(36, 31, 26, 0.95);
    --cap-bg-2: rgba(48, 41, 34, 0.94);
    --cap-ink: #f3eadc;
    --cap-ink-2: #c8b8a4;
    --cap-ink-3: #92816e;
    --cap-line: rgba(226, 198, 162, 0.14);
    --cap-accent: #d4a373;
    --cap-accent-soft: rgba(212, 163, 115, 0.18);
    --cap-strip-bg: linear-gradient(180deg, #3c3228 0%, #28211a 100%);
    --cap-strip-border: rgba(212, 163, 115, 0.48);
    --cap-strip-core: #d4a373;
  }

  body[data-theme="glow"] {
    --cap-accent: hsl(var(--cap-hue) 68% 52%);
    --cap-accent-soft: hsl(var(--cap-hue) 75% 56% / 0.15);
    --cap-strip-bg: linear-gradient(180deg, hsl(var(--cap-hue) 85% 92% / 0.92), hsl(calc(var(--cap-hue) + 28) 78% 82% / 0.88));
    --cap-strip-border: hsl(var(--cap-hue) 75% 58% / 0.58);
    --cap-strip-core: hsl(var(--cap-hue) 78% 54%);
  }
  body.is-dark[data-theme="glow"] {
    --cap-bg: rgba(24, 24, 33, 0.93);
    --cap-bg-2: rgba(34, 34, 47, 0.92);
    --cap-accent: hsl(var(--cap-hue) 82% 70%);
    --cap-accent-soft: hsl(var(--cap-hue) 82% 66% / 0.18);
    --cap-strip-bg: linear-gradient(180deg, hsl(var(--cap-hue) 52% 32% / 0.92), hsl(calc(var(--cap-hue) + 32) 48% 22% / 0.92));
    --cap-strip-border: hsl(var(--cap-hue) 82% 68% / 0.56);
    --cap-strip-core: hsl(var(--cap-hue) 88% 72%);
  }

  body[data-theme="cinema"] {
    --cap-bg: rgba(23, 20, 17, 0.95);
    --cap-bg-2: rgba(36, 31, 26, 0.94);
    --cap-ink: #f4ece1;
    --cap-ink-2: #c5b6a2;
    --cap-ink-3: #8c7d6b;
    --cap-line: rgba(224, 164, 88, 0.16);
    --cap-accent: #e0a458;
    --cap-accent-soft: rgba(224, 164, 88, 0.16);
    --cap-strip-bg: linear-gradient(180deg, rgba(32, 27, 22, 0.95), rgba(18, 15, 12, 0.95));
    --cap-strip-border: rgba(224, 164, 88, 0.55);
    --cap-strip-core: #e0a458;
  }

  body[data-theme="roxy"] {
    --cap-bg: rgba(246, 240, 227, 0.96);
    --cap-bg-2: rgba(235, 225, 204, 0.94);
    --cap-ink: #2b2723;
    --cap-ink-2: #5d5346;
    --cap-ink-3: #8c7e6a;
    --cap-line: rgba(98, 86, 66, 0.16);
    --cap-accent: #3f56b0;
    --cap-accent-soft: rgba(63, 86, 176, 0.13);
    --cap-strip-bg: linear-gradient(180deg, #f8f2e4 0%, #dfd0b0 100%);
    --cap-strip-border: rgba(63, 86, 176, 0.52);
    --cap-strip-core: #3f56b0;
  }
  body.is-dark[data-theme="roxy"] {
    --cap-bg: rgba(27, 29, 39, 0.95);
    --cap-bg-2: rgba(37, 40, 54, 0.94);
    --cap-ink: #efe9dc;
    --cap-ink-2: #bdb5a4;
    --cap-ink-3: #857f72;
    --cap-line: rgba(142, 168, 255, 0.15);
    --cap-accent: #7b96ff;
    --cap-accent-soft: rgba(123, 150, 255, 0.17);
    --cap-strip-bg: linear-gradient(180deg, #2b3148 0%, #1d2132 100%);
    --cap-strip-border: rgba(123, 150, 255, 0.54);
    --cap-strip-core: #7dd3fc;
  }

  body[data-theme="cel"] {
    --cap-bg: rgba(247, 252, 255, 0.95);
    --cap-bg-2: rgba(231, 244, 255, 0.93);
    --cap-ink: #172b44;
    --cap-ink-2: #486588;
    --cap-ink-3: #7c97b6;
    --cap-line: rgba(44, 123, 229, 0.15);
    --cap-accent: #0ea5e9;
    --cap-accent-soft: rgba(14, 165, 233, 0.13);
    --cap-strip-bg: linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(186,230,253,0.92) 56%, rgba(255,250,235,0.92) 100%);
    --cap-strip-border: rgba(14, 165, 233, 0.58);
    --cap-strip-core: #0ea5e9;
  }
  body.is-dark[data-theme="cel"] {
    --cap-bg: rgba(15, 23, 42, 0.94);
    --cap-bg-2: rgba(24, 36, 62, 0.93);
    --cap-ink: #f0f9ff;
    --cap-ink-2: #bae6fd;
    --cap-ink-3: #6482a6;
    --cap-line: rgba(56, 189, 248, 0.18);
    --cap-accent: #38bdf8;
    --cap-accent-soft: rgba(56, 189, 248, 0.17);
    --cap-strip-bg: linear-gradient(180deg, rgba(30,58,95,0.94) 0%, rgba(15,23,42,0.95) 100%);
    --cap-strip-border: rgba(56, 189, 248, 0.62);
    --cap-strip-core: #7dd3fc;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent !important;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--cap-ink);
    user-select: none;
    -webkit-font-smoothing: antialiased;
  }

  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  /* ── 侧边感应区与窄条/亮显胶囊母体 ── */
  .dock-zone {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    min-width: calc(var(--cap-strip-w) + var(--cap-edge-gap) + 22px);
    height: calc(var(--cap-strip-h) + 38px);
    display: flex;
    align-items: center;
    pointer-events: auto;
    z-index: 20;
    transition: opacity .26s cubic-bezier(.22, 1, .36, 1), transform .32s cubic-bezier(.22, 1, .36, 1);
  }
  body[data-side="right"] .dock-zone {
    right: 0;
    justify-content: flex-end;
    padding-right: var(--cap-edge-gap);
    padding-left: 16px;
  }
  body[data-side="left"] .dock-zone {
    left: 0;
    justify-content: flex-start;
    padding-left: var(--cap-edge-gap);
    padding-right: 16px;
  }
  body.is-expanded .dock-zone {
    opacity: 0;
    pointer-events: none !important;
    transform: translateY(-50%) scale(0.86);
  }

  /* 未亮显窄条（平行于屏幕边缘，保留呼吸边距，支持 0% 全透明隐身） */
  .strip-bar {
    position: relative;
    width: var(--cap-strip-w);
    height: var(--cap-strip-h);
    border-radius: 999px;
    background: var(--cap-strip-bg);
    border: 1px solid var(--cap-strip-border);
    opacity: var(--cap-idle-alpha);
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.16);
    overflow: hidden;
    cursor: pointer;
    transition:
      opacity .24s cubic-bezier(.22, 1, .36, 1),
      transform .28s cubic-bezier(.22, 1, .36, 1),
      width .28s cubic-bezier(.22, 1, .36, 1),
      height .28s cubic-bezier(.22, 1, .36, 1),
      border-radius .28s cubic-bezier(.22, 1, .36, 1),
      box-shadow .28s ease;
  }
  .strip-core {
    position: absolute;
    left: 50%;
    top: 20%;
    bottom: 20%;
    width: 2px;
    border-radius: 99px;
    transform: translateX(-50%);
    background: var(--cap-strip-core);
    opacity: .88;
  }
  /* 晴空画集窄条斜切清玻反光面 */
  body[data-theme="cel"] .strip-bar::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(165deg, rgba(255,255,255,0.55) 0%, transparent 32%, rgba(255,255,255,0.95) 49%, transparent 66%, rgba(186,230,253,0.5) 100%);
  }
  /* 暖色纸本窄条斜裁书签感与纸脊折线 */
  body[data-theme="paper"] .strip-bar {
    border-radius: 3px 3px 6px 6px;
    box-shadow: inset -1px 0 0 rgba(143, 104, 61, 0.28), 0 2px 10px rgba(0, 0, 0, 0.14);
  }
  /* 封面柔光窄条双色呼吸光芯 */
  body[data-theme="glow"] .strip-core {
    top: 12%;
    bottom: 12%;
    width: 3px;
    filter: blur(0.4px);
    background: linear-gradient(180deg, hsl(var(--cap-hue) 88% 68%), hsl(calc(var(--cap-hue) + 36) 84% 62%));
  }
  /* 夜间影院窄条暖琥珀微光灯丝 */
  body[data-theme="cinema"] .strip-core {
    top: 26%;
    bottom: 26%;
    width: 1.5px;
    box-shadow: 0 0 6px rgba(224, 164, 88, 0.85);
  }
  /* 洛琪希手记顶端四芒星微徽与双金箍 */
  .strip-star {
    display: none;
    position: absolute;
    top: 6px;
    left: 50%;
    width: 6px;
    height: 6px;
    transform: translateX(-50%);
    fill: var(--cap-strip-core);
  }
  body[data-theme="roxy"] .strip-star {
    display: block;
  }
  body[data-theme="roxy"] .strip-core {
    top: 28%;
    bottom: 18%;
  }

  /* 悬停唤醒或初现提示态：平滑浮起为亮显侧边胶囊（严禁 backdrop-filter 以保障全屏硬件视频零撕裂） */
  .capsule-pill {
    position: absolute;
    top: 50%;
    display: flex;
    align-items: center;
    gap: 9px;
    height: 46px;
    padding: 5px 12px 5px 6px;
    border-radius: 999px;
    background: var(--cap-bg);
    border: 1px solid var(--cap-strip-border);
    box-shadow: var(--cap-shadow);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    max-width: 268px;
    transition:
      opacity .24s cubic-bezier(.22, 1, .36, 1),
      transform .30s cubic-bezier(.20, 1.12, .32, 1);
  }
  body[data-side="right"] .capsule-pill {
    right: var(--cap-edge-gap);
    transform: translate3d(26px, -50%, 0) scale(0.88);
  }
  body[data-side="left"] .capsule-pill {
    left: var(--cap-edge-gap);
    flex-direction: row-reverse;
    padding: 5px 6px 5px 12px;
    transform: translate3d(-26px, -50%, 0) scale(0.88);
  }

  .dock-zone.is-awake .strip-bar,
  .dock-zone.is-greeting .strip-bar,
  .dock-zone.is-completion-prompt .strip-bar,
  .dock-zone.is-completion-flash .strip-bar {
    opacity: 0 !important;
    transform: scaleY(0.65);
  }
  .dock-zone.is-awake:not(.is-completion-prompt):not(.is-completion-flash) .capsule-pill,
  .dock-zone.is-greeting:not(.is-completion-prompt):not(.is-completion-flash) .capsule-pill {
    opacity: 1;
    pointer-events: auto;
    transform: translate3d(0, -50%, 0) scale(1);
  }

  /* ── 看完 4.5 秒无焦点微光确认条（绝不抢全屏视频焦点，零 backdrop-filter） ── */
  .completion-bar {
    position: absolute;
    top: 50%;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 8px 11px 8px 8px;
    border-radius: 15px;
    background: var(--cap-bg);
    border: 1.5px solid color-mix(in srgb, var(--cap-accent) 76%, var(--cap-line));
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--cap-accent) 18%, transparent),
      var(--cap-shadow);
    opacity: 0;
    pointer-events: none;
    max-width: 446px;
    transition:
      opacity .26s cubic-bezier(.22, 1, .36, 1),
      transform .32s cubic-bezier(.20, 1.12, .32, 1);
  }
  body[data-side="right"] .completion-bar {
    right: var(--cap-edge-gap);
    transform: translate3d(34px, -50%, 0) scale(0.92);
  }
  body[data-side="left"] .completion-bar {
    left: var(--cap-edge-gap);
    transform: translate3d(-34px, -50%, 0) scale(0.92);
  }
  .dock-zone.is-completion-prompt .completion-bar {
    opacity: 1;
    pointer-events: auto;
    transform: translate3d(0, -50%, 0) scale(1);
  }
  .comp-cover {
    width: 34px;
    height: 46px;
    border-radius: 7px;
    overflow: hidden;
    flex-shrink: 0;
    background: var(--cap-accent-soft);
    border: 1px solid var(--cap-line);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 700;
    color: var(--cap-accent);
  }
  .comp-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .comp-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: 2px;
    max-width: 162px;
  }
  .comp-title {
    font-size: 13px;
    font-weight: 750;
    color: var(--cap-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .comp-sub {
    font-size: 12px;
    color: var(--cap-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .comp-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .comp-btn-primary {
    height: 30px;
    padding: 0 11px;
    border-radius: 9px;
    border: none;
    background: var(--cap-accent);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
  }
  .comp-btn-primary:hover { filter: brightness(1.08); }
  .comp-btn-soft {
    height: 30px;
    padding: 0 10px;
    border-radius: 9px;
    border: none;
    background: var(--cap-accent-soft);
    color: var(--cap-accent);
    font-size: 12px;
    font-weight: 650;
    white-space: nowrap;
  }
  .comp-btn-soft:hover {
    background: color-mix(in srgb, var(--cap-accent) 22%, transparent);
  }

  .completion-flash {
    position: absolute;
    top: 50%;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 38px;
    padding: 0 14px;
    border-radius: 999px;
    background: var(--cap-bg);
    border: 1.5px solid color-mix(in srgb, #2f9e44 60%, var(--cap-line));
    box-shadow: var(--cap-shadow);
    color: var(--cap-ink);
    font-size: 12.5px;
    font-weight: 650;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition: opacity .22s ease, transform .26s cubic-bezier(.22, 1, .36, 1);
  }
  body[data-side="right"] .completion-flash {
    right: var(--cap-edge-gap);
    transform: translate3d(20px, -50%, 0) scale(0.92);
  }
  body[data-side="left"] .completion-flash {
    left: var(--cap-edge-gap);
    transform: translate3d(-20px, -50%, 0) scale(0.92);
  }
  .dock-zone.is-completion-flash .completion-flash {
    opacity: 1;
    transform: translate3d(0, -50%, 0) scale(1);
  }
  body.is-dragging .capsule-pill {
    transform: translate3d(0, -50%, 0) scale(1.04) rotate(-1deg);
  }
  body.is-snapping .dock-zone {
    animation: edge-kiss .32s cubic-bezier(.22, 1.28, .36, 1);
  }
  @keyframes edge-kiss {
    0% { transform: translateY(-50%) scaleX(1); }
    42% { transform: translateY(-50%) scaleX(0.92) scaleY(1.05); }
    100% { transform: translateY(-50%) scaleX(1); }
  }

  .pill-cover {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    overflow: hidden;
    flex-shrink: 0;
    background: var(--cap-accent-soft);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 700;
    color: var(--cap-accent);
    border: 1px solid var(--cap-line);
  }
  .pill-cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .pill-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: 1px;
  }
  .pill-title {
    font-size: 12.5px;
    font-weight: 650;
    color: var(--cap-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 164px;
  }
  .pill-sub {
    font-size: 12px;
    color: var(--cap-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 164px;
  }
  .pill-pen {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--cap-accent-soft);
    color: var(--cap-accent);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  /* ── 展开态：悬浮手札主面板（双模共用，严禁 backdrop-filter 保障视频硬件直通零撕裂） ── */
  .journal-card {
    position: absolute;
    top: 14px;
    bottom: 14px;
    width: calc(100% - 22px);
    display: flex;
    flex-direction: column;
    border-radius: 16px;
    background: var(--cap-bg);
    border: 1px solid var(--cap-line);
    box-shadow: var(--cap-shadow);
    overflow: hidden;
    z-index: 30;
    opacity: 0;
    pointer-events: none;
    transition:
      opacity .26s cubic-bezier(.22, 1, .36, 1),
      transform .32s cubic-bezier(.18, 1.04, .30, 1);
  }
  body[data-side="right"] .journal-card {
    right: max(8px, var(--cap-edge-gap));
    transform-origin: 100% 50%;
    transform: translate3d(42px, 0, 0) scale(0.84);
  }
  body[data-side="left"] .journal-card {
    left: max(8px, var(--cap-edge-gap));
    transform-origin: 0% 50%;
    transform: translate3d(-42px, 0, 0) scale(0.84);
  }
  body.is-expanded .journal-card {
    opacity: 1;
    pointer-events: auto;
    transform: translate3d(0, 0, 0) scale(1);
  }

  /* 封面柔光专属环境晕染头 */
  .card-ambient {
    display: none;
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 112px;
    pointer-events: none;
    background: radial-gradient(ellipse at 20% 0%, hsl(var(--cap-hue) 78% 62% / 0.24), transparent 72%);
  }
  body[data-theme="glow"] .card-ambient { display: block; }

  /* 顶栏（可跨屏拖拽手柄 + 进度时长速改 + 钉住/调参/收起） */
  .card-top {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 11px 12px 9px;
    border-bottom: 1px solid var(--cap-line);
    cursor: grab;
  }
  .card-top:active { cursor: grabbing; }
  .head-cover {
    width: 40px;
    height: 54px;
    border-radius: 7px;
    overflow: hidden;
    flex-shrink: 0;
    background: var(--cap-bg-2);
    border: 1px solid var(--cap-line);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    color: var(--cap-accent);
  }
  .head-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .head-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
  .head-row1 { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .head-title {
    font-size: 14.5px;
    font-weight: 700;
    color: var(--cap-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }
  .head-tools { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }

  button {
    appearance: none;
    -webkit-appearance: none;
    border: 1px solid transparent;
    background: transparent;
    color: var(--cap-ink-2);
    font-family: inherit;
    font-size: 12px;
    cursor: pointer;
    padding: 0;
    margin: 0;
    box-shadow: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background .15s ease, color .15s ease, border-color .15s ease, transform .12s ease;
  }
  .icon-btn {
    width: 27px;
    height: 27px;
    border-radius: 8px;
  }
  .icon-btn:hover {
    background: var(--cap-bg-2);
    color: var(--cap-ink);
  }
  .icon-btn.is-on {
    background: var(--cap-accent-soft);
    color: var(--cap-accent);
    border-color: color-mix(in srgb, var(--cap-accent) 34%, transparent);
  }

  body { color-scheme: light; }
  body.is-dark, body[data-theme="cinema"] { color-scheme: dark; }

  .meta-strip {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: nowrap;
    min-width: 0;
  }
  .meta-select, .meta-inp {
    height: 26px;
    padding: 0 7px;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg-2);
    color: var(--cap-ink);
    font-size: 12px;
    font-family: inherit;
    outline: none;
    min-width: 0;
  }
  .meta-inp[type="number"]::-webkit-inner-spin-button,
  .meta-inp[type="number"]::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .meta-select:focus, .meta-inp:focus {
    border-color: var(--cap-accent);
  }
  .meta-inp.is-prog { flex: 1 1 88px; }
  .meta-inp.is-num { width: 48px; text-align: center; font-variant-numeric: tabular-nums; }
  .meta-unit { font-size: 12px; color: var(--cap-ink-3); flex-shrink: 0; }

  /* 快捷外观与透明度/边距实时微调抽屉 */
  .tune-drawer {
    display: none;
    flex-direction: column;
    gap: 8px;
    padding: 9px 12px;
    background: var(--cap-bg-2);
    border-bottom: 1px solid var(--cap-line);
    font-size: 12px;
  }
  .tune-drawer.is-open { display: flex; }
  .tune-row {
    display: grid;
    grid-template-columns: 94px minmax(0, 1fr) 46px;
    align-items: center;
    gap: 8px;
  }
  .tune-lbl { color: var(--cap-ink-2); font-size: 12px; }
  .tune-val { color: var(--cap-accent); font-weight: 650; text-align: right; font-size: 12px; font-variant-numeric: tabular-nums; }
  input[type="range"] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 5px;
    border-radius: 99px;
    background: color-mix(in srgb, var(--cap-accent) 22%, var(--cap-line));
    outline: none;
    cursor: pointer;
  }
  input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--cap-accent);
    border: 2px solid #ffffff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.24);
    transition: transform .12s ease;
  }
  input[type="range"]::-webkit-slider-thumb:hover {
    transform: scale(1.12);
  }

  /* 单一物理承载母体分段切换栏（手札 / 待办 / 攻略） */
  .seg-wrap {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px 6px;
  }
  .seg-rail {
    display: inline-flex;
    padding: 3px;
    border-radius: 10px;
    background: var(--cap-bg-2);
    border: 1px solid var(--cap-line);
    gap: 2px;
  }
  .seg-btn {
    height: 26px;
    padding: 0 11px;
    border-radius: 7px;
    font-size: 12px;
    font-weight: 600;
    color: var(--cap-ink-2);
    gap: 5px;
  }
  .seg-btn.is-active {
    background: var(--cap-bg);
    color: var(--cap-ink);
    box-shadow: 0 1px 4px rgba(0,0,0,0.08);
  }
  .seg-cnt {
    font-size: 12px;
    color: var(--cap-accent);
    font-weight: 700;
  }
  .sync-badge {
    font-size: 12px;
    color: var(--cap-ink-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* 内容滚动区 */
  .card-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    user-select: text;
  }
  .card-body::-webkit-scrollbar { width: 5px; }
  .card-body::-webkit-scrollbar-thumb { background: var(--cap-line); border-radius: 99px; }

  .composer {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 9px;
    border-radius: 11px;
    background: var(--cap-bg-2);
    border: 1px solid var(--cap-line);
  }
  .composer textarea {
    width: 100%;
    min-height: 52px;
    max-height: 140px;
    resize: none;
    border: none;
    outline: none;
    background: transparent;
    color: var(--cap-ink);
    font-family: inherit;
    font-size: 13px;
    line-height: 1.5;
  }
  .composer-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .stamp-note {
    font-size: 12px;
    color: var(--cap-ink-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .primary-btn {
    height: 27px;
    padding: 0 12px;
    border-radius: 8px;
    background: var(--cap-accent);
    color: #fff;
    font-weight: 600;
    font-size: 12px;
  }
  .primary-btn:disabled { opacity: .45; cursor: default; }
  .quiet-btn {
    height: 26px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg);
    color: var(--cap-ink-2);
    font-size: 12px;
  }
  .quiet-btn:hover { color: var(--cap-ink); border-color: var(--cap-accent); }

  .list-col { display: flex; flex-direction: column; gap: 7px; }
  .item-card {
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--cap-line);
    background: color-mix(in srgb, var(--cap-bg) 70%, var(--cap-bg-2));
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .item-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--cap-ink-3);
  }
  .item-chap {
    color: var(--cap-accent);
    font-weight: 600;
  }
  .item-tools { margin-left: auto; display: inline-flex; gap: 6px; }
  .txt-link { font-size: 12px; color: var(--cap-ink-3); }
  .txt-link:hover { color: var(--cap-accent); }
  .txt-link.is-danger:hover { color: #e03131; }
  .item-text {
    font-size: 13px;
    line-height: 1.52;
    color: var(--cap-ink);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .quick-row { display: flex; gap: 6px; }
  .quick-inp {
    flex: 1;
    height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg-2);
    color: var(--cap-ink);
    font-size: 12.5px;
    font-family: inherit;
    outline: none;
    min-width: 0;
  }
  .quick-inp:focus { border-color: var(--cap-accent); }

  .todo-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 7px 9px;
    border-radius: 9px;
    border: 1px solid var(--cap-line);
  }
  .todo-row.is-done .todo-txt {
    text-decoration: line-through;
    color: var(--cap-ink-3);
  }
  .todo-row input[type="checkbox"] {
    margin-top: 3px;
    accent-color: var(--cap-accent);
    cursor: pointer;
  }
  .todo-txt { flex: 1; font-size: 13px; line-height: 1.45; min-width: 0; word-break: break-word; }

  .spoiler-pill {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 6px;
    background: var(--cap-accent-soft);
    color: var(--cap-accent);
    font-size: 12px;
    cursor: pointer;
  }
  .empty-hint {
    padding: 20px 12px;
    text-align: center;
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--cap-ink-3);
  }
  .preview-banner {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: var(--cap-accent-soft);
    border-top: 1px solid var(--cap-line);
    font-size: 12px;
    color: var(--cap-ink-2);
  }
  body.is-preview .preview-banner { display: flex; }

  .session-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    background: var(--cap-bg-2);
    border-top: 1px solid var(--cap-line);
    font-size: 12px;
    color: var(--cap-ink-2);
    flex-shrink: 0;
  }
  body.is-preview .session-footer { display: none; }
  .session-footer-note {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    min-width: 0;
    flex: 1 1 auto;
    line-height: 1.4;
    color: var(--cap-ink-2);
  }
  .session-link-btn {
    padding: 0 2px;
    border-radius: 4px;
    color: var(--cap-accent);
    font-size: 12px;
    font-weight: 600;
    background: transparent;
    border: none;
    line-height: 1.4;
    white-space: nowrap;
  }
  .session-link-btn:hover {
    text-decoration: underline;
    background: var(--cap-accent-soft);
  }
  .session-close-btn {
    height: 26px;
    padding: 0 10px;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg);
    color: var(--cap-ink-2);
    font-size: 12px;
    font-weight: 600;
    gap: 4px;
    white-space: nowrap;
    flex-shrink: 0;
    transition: border-color .14s ease, color .14s ease, background .14s ease;
  }
  .session-close-btn:hover {
    border-color: color-mix(in srgb, var(--cap-accent) 48%, var(--cap-line));
    color: var(--cap-ink);
    background: var(--cap-accent-soft);
  }

  body.is-concealed .stage {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  body.is-retiring .dock-zone,
  body.is-retiring .journal-card {
    opacity: 0 !important;
    pointer-events: none !important;
    transition: opacity .24s ease, transform .26s cubic-bezier(.32, 0, .24, 1) !important;
  }
  body[data-side="right"].is-retiring .dock-zone {
    transform: translate3d(28px, -50%, 0) scale(0.75) !important;
  }
  body[data-side="left"].is-retiring .dock-zone {
    transform: translate3d(-28px, -50%, 0) scale(0.75) !important;
  }
  body[data-side="right"].is-retiring .journal-card {
    transform: translate3d(44px, 0, 0) scale(0.84) !important;
  }
  body[data-side="left"].is-retiring .journal-card {
    transform: translate3d(-44px, 0, 0) scale(0.84) !important;
  }

  .taskbar-ask-banner {
    display: none;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: var(--cap-accent-soft);
    border-top: 1px solid var(--cap-line);
    font-size: 12px;
    line-height: 1.45;
    color: var(--cap-ink-2);
    pointer-events: auto;
  }
  .taskbar-ask-banner.is-open { display: flex; }
  .taskbar-ask-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  /* ── 看番伴随模式专属控件样式（与游戏模式同母体无缝切换） ── */
  .anime-meta-strip {
    display: none;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }
  body[data-mode="anime"] .meta-strip { display: none; }
  body[data-mode="anime"] .seg-wrap { display: none; }
  body[data-mode="anime"] .anime-meta-strip { display: flex; }

  .anime-ep-stepper {
    display: inline-flex;
    align-items: center;
    height: 26px;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg-2);
    overflow: hidden;
    flex-shrink: 0;
  }
  .anime-step-btn {
    width: 24px;
    height: 24px;
    font-size: 13px;
    font-weight: 700;
    color: var(--cap-ink-2);
  }
  .anime-step-btn:hover { background: var(--cap-accent-soft); color: var(--cap-accent); }
  .anime-ep-val {
    padding: 0 7px;
    font-size: 12px;
    font-weight: 750;
    color: var(--cap-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .anime-time-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 5px 0 7px;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg-2);
    color: var(--cap-accent);
  }
  .anime-time-inp {
    width: 62px;
    height: 22px;
    border: none;
    outline: none;
    background: transparent;
    color: var(--cap-ink);
    font-size: 12px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    font-family: inherit;
  }
  .anime-time-inp::placeholder { color: var(--cap-ink-3); font-weight: 500; }
  .anime-sync-btn {
    width: 20px;
    height: 20px;
    border-radius: 5px;
    color: var(--cap-accent);
  }
  .anime-sync-btn:hover { background: var(--cap-accent-soft); }
  .anime-pause-tag {
    display: none;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--cap-accent-soft);
    color: var(--cap-accent);
    font-size: 12px;
    font-weight: 650;
    white-space: nowrap;
  }
  .anime-pause-tag.is-on { display: inline-flex; }

  .anime-tierb-hint {
    display: none;
    padding: 6px 12px;
    background: var(--cap-bg-2);
    border-bottom: 1px solid var(--cap-line);
    font-size: 12px;
    line-height: 1.45;
    color: var(--cap-ink-2);
  }
  .anime-tierb-hint.is-on { display: block; }

  /* 3 行实时字幕快摘胶囊条 */
  .anime-sub-strip {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 9px;
    border-radius: 11px;
    background: var(--cap-bg-2);
    border: 1px solid var(--cap-line);
  }
  .anime-sub-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 650;
    color: var(--cap-ink-3);
    padding: 0 2px 2px;
  }
  .anime-sub-row {
    width: 100%;
    display: flex;
    align-items: baseline;
    gap: 7px;
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    text-align: left;
    color: var(--cap-ink-2);
    font-size: 12px;
    line-height: 1.45;
    justify-content: flex-start;
  }
  .anime-sub-row:hover {
    background: var(--cap-bg);
    border-color: color-mix(in srgb, var(--cap-accent) 42%, var(--cap-line));
    color: var(--cap-ink);
  }
  .anime-sub-row.is-current {
    background: var(--cap-bg);
    border-color: color-mix(in srgb, var(--cap-accent) 55%, var(--cap-line));
    color: var(--cap-ink);
    font-weight: 600;
  }
  .anime-sub-ts {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 700;
    color: var(--cap-accent);
    font-variant-numeric: tabular-nums;
  }
  .anime-sub-txt {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 净画帧截图 / 剪贴板粘贴预览芯片 */
  .anime-img-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 2px;
  }
  .anime-img-chip {
    position: relative;
    width: 78px;
    height: 46px;
    border-radius: 7px;
    overflow: hidden;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg);
    flex-shrink: 0;
  }
  .anime-img-chip img,
  .anime-img-chip video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .anime-img-badge {
    position: absolute;
    left: 3px;
    bottom: 3px;
    padding: 1px 4px;
    border-radius: 4px;
    background: rgba(15, 18, 25, 0.78);
    color: #fff;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: .02em;
    pointer-events: none;
  }
  .anime-img-del {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: rgba(15, 18, 25, 0.78);
    color: #fff;
    font-size: 12px;
    line-height: 1;
  }
  .anime-cap-hint {
    font-size: 12px;
    color: var(--cap-ink-2);
    padding: 4px 8px;
    border-radius: 7px;
    background: var(--cap-accent-soft);
    line-height: 1.45;
  }
  .composer.is-anime { flex-shrink: 0; }
  .anime-sub-strip { flex-shrink: 0; }
  .composer.is-anime .composer-foot {
    align-items: flex-end;
    gap: 8px;
  }
  .composer.is-anime .primary-btn {
    flex: 0 0 auto;
    white-space: nowrap;
    height: 30px;
    padding: 0 11px;
    gap: 5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .anime-comp-tools {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    flex: 1 1 0;
    min-width: 0;
  }
  .anime-tool-btn {
    height: 28px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    background: var(--cap-bg);
    color: var(--cap-ink-2);
    font-size: 12px;
    font-weight: 600;
    gap: 4px;
    white-space: nowrap;
    flex-shrink: 0;
    transition: border-color .15s ease, color .15s ease, background .15s ease, transform .14s ease;
  }
  .anime-tool-btn:hover:not(:disabled) {
    border-color: var(--cap-accent);
    color: var(--cap-accent);
  }
  .anime-tool-btn:active:not(:disabled) { transform: scale(.96); }
  .anime-tool-btn:disabled { opacity: .62; cursor: wait; }
  .anime-tool-btn.is-busy {
    border-color: var(--cap-accent);
    color: var(--cap-accent);
    background: var(--cap-accent-soft);
  }
  .anime-kbd {
    display: inline-flex;
    align-items: center;
    padding: 0 4px;
    height: 16px;
    border-radius: 4px;
    border: 1px solid color-mix(in srgb, var(--cap-line) 90%, transparent);
    background: color-mix(in srgb, var(--cap-bg-2) 85%, transparent);
    color: var(--cap-ink-3);
    font-size: 10px;
    font-weight: 650;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    line-height: 1;
  }
  .primary-btn .anime-kbd {
    border-color: rgba(255,255,255,.35);
    background: rgba(255,255,255,.16);
    color: rgba(255,255,255,.92);
    margin-left: 4px;
  }
  .anime-kbd-rail {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 2px 0;
    font-size: 11px;
    color: var(--cap-ink-3);
    flex-wrap: wrap;
  }
  .anime-kbd-rail strong {
    color: var(--cap-ink-2);
    font-weight: 650;
  }

  /* ── 高确认感提交动效（遵循主题风格与动效档位，<= 0.9s 无阻塞） ── */
  .anime-submit-confirm {
    display: none;
    flex: 0 0 auto;
    flex-shrink: 0;
    min-height: 36px;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 11px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--cap-accent) 48%, var(--cap-line));
    background: color-mix(in srgb, var(--cap-accent) 13%, var(--cap-bg));
    color: var(--cap-ink);
    font-size: 12px;
    overflow: hidden;
    position: relative;
  }
  .anime-submit-confirm.is-visible { display: flex; }
  .anime-submit-confirm-main {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    color: var(--cap-accent);
    min-width: 0;
  }
  .anime-submit-seal {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--cap-accent);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .anime-submit-hint {
    font-size: 11.5px;
    color: var(--cap-ink-2);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .anime-submit-confirm::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(105deg, transparent 22%, color-mix(in srgb, var(--cap-accent) 28%, #fff) 48%, transparent 74%);
    transform: translateX(-115%);
    pointer-events: none;
  }
  @keyframes cap-confirm-pop {
    0% { opacity: 0; transform: translateY(6px) scale(.96); }
    52% { opacity: 1; transform: translateY(-1px) scale(1.015); }
    100% { opacity: 1; transform: none; }
  }
  @keyframes cap-seal-stamp {
    0% { transform: scale(1.65) rotate(-18deg); opacity: .2; }
    55% { transform: scale(.9) rotate(5deg); opacity: 1; }
    100% { transform: scale(1) rotate(0); opacity: 1; }
  }
  @keyframes cap-confirm-sweep {
    0% { transform: translateX(-115%); }
    100% { transform: translateX(125%); }
  }
  @keyframes cap-composer-ack {
    0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--cap-accent) 0%, transparent); border-color: var(--cap-accent); }
    35% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--cap-accent) 26%, transparent); border-color: var(--cap-accent); }
    100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--cap-accent) 0%, transparent); }
  }
  @keyframes cap-card-arrive {
    0% { opacity: 0; transform: translateY(-10px) scale(.97); border-color: var(--cap-accent); }
    65% { opacity: 1; transform: translateY(1px) scale(1.005); border-color: color-mix(in srgb, var(--cap-accent) 52%, var(--cap-line)); }
    100% { opacity: 1; transform: none; }
  }
  body[data-motion-tier="full"] .anime-submit-confirm.is-burst {
    animation: cap-confirm-pop .42s cubic-bezier(.22, 1, .36, 1) both;
  }
  body[data-motion-tier="full"] .anime-submit-confirm.is-burst .anime-submit-seal {
    animation: cap-seal-stamp .46s cubic-bezier(.18, .9, .32, 1.25) both;
  }
  body[data-motion-tier="full"] .anime-submit-confirm.is-burst::after {
    animation: cap-confirm-sweep .68s cubic-bezier(.22, 1, .36, 1) .06s both;
  }
  body[data-motion-tier="full"] .composer.is-anime.is-just-submitted {
    animation: cap-composer-ack .62s cubic-bezier(.22, 1, .36, 1) both;
  }
  body[data-motion-tier="full"] .item-card.is-fresh-arrival {
    animation: cap-card-arrive .48s cubic-bezier(.22, 1, .36, 1) both;
  }
  body[data-motion-tier="lite"] .anime-submit-confirm.is-burst {
    animation: cap-confirm-pop .22s ease-out both;
  }
  body[data-motion-tier="lite"] .item-card.is-fresh-arrival {
    animation: cap-card-arrive .22s ease-out both;
  }
  body[data-motion-tier="off"] .anime-submit-confirm.is-burst,
  body[data-motion-tier="off"] .anime-submit-confirm.is-burst .anime-submit-seal,
  body[data-motion-tier="off"] .anime-submit-confirm.is-burst::after,
  body[data-motion-tier="off"] .composer.is-anime.is-just-submitted,
  body[data-motion-tier="off"] .item-card.is-fresh-arrival {
    animation: none !important;
  }
  body[data-theme="roxy"] .anime-submit-seal {
    border-radius: 6px;
    box-shadow: 0 2px 8px color-mix(in srgb, var(--cap-accent) 42%, transparent);
  }
  body[data-theme="cinema"] .anime-submit-confirm {
    border-style: solid;
    background: color-mix(in srgb, var(--cap-accent) 16%, var(--cap-bg-2));
  }
  .anime-rev-ts {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 7px;
    border-radius: 6px;
    background: var(--cap-accent-soft);
    color: var(--cap-accent);
    font-size: 12px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .anime-rev-ts:hover { filter: brightness(1.06); }
  .anime-rev-thumb {
    width: 100%;
    max-height: 128px;
    object-fit: cover;
    border-radius: 7px;
    border: 1px solid var(--cap-line);
    margin-top: 4px;
    display: block;
    background: #000;
  }

  svg.ico {
    width: 15px;
    height: 15px;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
    fill: none;
  }
</style>
</head>
<body data-theme="follow" data-side="right" data-mode="game">
  <div class="stage" id="stage">
    <!-- 贴边半透明窄条、靠近浮起胶囊与看完 4.5 秒无焦点微光确认条 -->
    <div class="dock-zone" id="dockZone">
      <div class="strip-bar" id="stripBar" title="点击展开手札 · 按住可拖动位置">
        <svg class="strip-star" viewBox="0 0 12 12"><path d="M6 0 L7.4 4.6 L12 6 L7.4 7.4 L6 12 L4.6 7.4 L0 6 L4.6 4.6 Z"/></svg>
        <span class="strip-core"></span>
      </div>
      <div class="capsule-pill" id="capsulePill" title="点击展开手札 · 按住可跨显示器拖动">
        <div class="pill-cover" id="pillCover"></div>
        <div class="pill-info">
          <div class="pill-title" id="pillTitle">侧边手札</div>
          <div class="pill-sub" id="pillSub">点击展开记录</div>
        </div>
        <div class="pill-pen">
          <svg class="ico" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
        </div>
      </div>
      <div class="completion-bar" id="completionBar" role="status" aria-live="polite">
        <div class="comp-cover" id="compCover"></div>
        <div class="comp-info">
          <div class="comp-title" id="compTitle">第 1 集已看完？</div>
          <div class="comp-sub" id="compSub"></div>
        </div>
        <div class="comp-actions">
          <button type="button" class="comp-btn-primary" id="btnCompMarkWatched">记为已看 +1</button>
          <button type="button" class="comp-btn-soft" id="btnCompWriteNote">写句手札</button>
        </div>
      </div>
      <div class="completion-flash" id="completionFlash" role="status" aria-live="polite"></div>
    </div>

    <!-- 展开态悬浮手札面板 -->
    <section class="journal-card" id="journalCard" aria-label="侧边手札悬浮窗">
      <div class="card-ambient"></div>
      <header class="card-top" id="dragHeader">
        <div class="head-cover" id="headCover"></div>
        <div class="head-main">
          <div class="head-row1">
            <div class="head-title" id="headTitle">侧边手札</div>
            <div class="head-tools">
              <button type="button" class="icon-btn" id="btnPin" title="钉住面板（点击外部画面时不自动缩回侧边）">
                <svg class="ico" viewBox="0 0 24 24"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z"/></svg>
              </button>
              <button type="button" class="icon-btn" id="btnTune" title="调节窄条透明度、边距与粗细长短">
                <svg class="ico" viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/></svg>
              </button>
              <button type="button" class="icon-btn" id="btnCollapse" title="收拢回屏幕侧边窄条（Esc）">
                <svg class="ico" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
              </button>
            </div>
          </div>
          <div class="meta-strip">
            <select class="meta-select" id="selStatus" aria-label="游玩状态">
              <option value="在玩">在玩</option>
              <option value="想玩">想玩</option>
              <option value="通关">通关</option>
              <option value="全成就">全成就</option>
              <option value="搁置">搁置</option>
            </select>
            <input type="text" class="meta-inp is-prog" id="inpProgress" placeholder="当前章节 / 进度" />
            <input type="number" class="meta-inp is-num" id="inpHours" step="0.5" min="0" title="游玩时长（小时）" />
            <span class="meta-unit">h</span>
            <input type="number" class="meta-inp is-num" id="inpScore" step="0.5" min="0" max="10" placeholder="评分" title="个人评分（0~10）" />
          </div>
          <div class="anime-meta-strip" id="animeMetaStrip">
            <div class="anime-ep-stepper">
              <button type="button" class="anime-step-btn" id="btnEpDec" title="上一集">−</button>
              <span class="anime-ep-val" id="animeEpVal">EP01</span>
              <button type="button" class="anime-step-btn" id="btnEpInc" title="下一集">+</button>
            </div>
            <div class="anime-time-wrap" id="animeTimeWrap">
              <svg class="ico" style="width:13px;height:13px" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/></svg>
              <input type="text" class="anime-time-inp" id="inpAnimeTime" placeholder="14:22" title="时间码（如 1422 自动转为 14:22）" />
              <button type="button" class="anime-sync-btn" id="btnAnimeSyncTime" title="刷新同步当前播放器秒数">
                <svg class="ico" style="width:12px;height:12px" viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 5v4h-4"/></svg>
              </button>
            </div>
            <span class="anime-pause-tag" id="animePauseTag">已为您暂停播放</span>
          </div>
        </div>
      </header>
      <div class="anime-tierb-hint" id="animeTierBHint"></div>

      <div class="tune-drawer" id="tuneDrawer">
        <div class="tune-row">
          <span class="tune-lbl">窄条不透明度</span>
          <input type="range" id="rngOpacity" min="0" max="100" step="1" />
          <span class="tune-val" id="valOpacity">42%</span>
        </div>
        <div class="tune-row">
          <span class="tune-lbl">距屏幕边缘</span>
          <input type="range" id="rngMargin" min="0" max="28" step="1" />
          <span class="tune-val" id="valMargin">6px</span>
        </div>
        <div class="tune-row">
          <span class="tune-lbl">窄条粗细</span>
          <input type="range" id="rngStripW" min="4" max="14" step="1" />
          <span class="tune-val" id="valStripW">6px</span>
        </div>
        <div class="tune-row">
          <span class="tune-lbl">窄条高度</span>
          <input type="range" id="rngStripH" min="52" max="148" step="4" />
          <span class="tune-val" id="valStripH">84px</span>
        </div>
      </div>

      <div class="seg-wrap">
        <div class="seg-rail" role="tablist">
          <button type="button" class="seg-btn is-active" data-tab="notes">手札 <span class="seg-cnt" id="cntNotes"></span></button>
          <button type="button" class="seg-btn" data-tab="todos">待办 <span class="seg-cnt" id="cntTodos"></span></button>
          <button type="button" class="seg-btn" data-tab="guides">攻略 <span class="seg-cnt" id="cntGuides"></span></button>
        </div>
        <span class="sync-badge" id="syncBadge">与档案馆实时同步</span>
      </div>

      <div class="card-body" id="cardBody"></div>

      <div class="taskbar-ask-banner" id="taskbarAskBanner">
        <span>打字记手札时，是否临时自动收起底部系统任务栏（收起浮窗即恢复）？</span>
        <div class="taskbar-ask-actions">
          <button type="button" class="quiet-btn" id="btnKeepTaskbar">保持系统默认</button>
          <button type="button" class="primary-btn" id="btnAutoHideTaskbar">临时收起（推荐）</button>
        </div>
      </div>

      <footer class="session-footer" id="sessionFooter">
        <div class="session-footer-note">
          <span id="sessionFooterHint">下次看番或游玩时自动恢复 ·</span>
          <button type="button" class="session-link-btn" id="btnOpenCapsuleSettings" title="打开插件设置定位到永久关闭开关">可在设置中永久关闭 ↗</button>
        </div>
        <button type="button" class="session-close-btn" id="btnDismissSession" title="立即关闭本次侧边手札（不影响游玩时长与进度记录）">
          <svg class="ico" style="width:13px;height:13px" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          <span id="lblDismissSession">本次关闭</span>
        </button>
      </footer>

      <footer class="preview-banner" id="previewBanner">
        <span>当前处于侧边胶囊预览模式（可跨屏拖拽测试吸附）</span>
        <button type="button" class="quiet-btn" id="btnExitPreview">结束预览</button>
      </footer>
    </section>
  </div>

<script>
  const { ipcRenderer } = require("electron");

  let state = null;
  let activeTab = "notes";
  let greetingTimer = null;
  let passThrough = true;
  let focusOwned = false;
  let dragging = false;
  let dragMoved = false;
  let dragStartScreen = null;

  const dockZone = document.getElementById("dockZone");
  const completionBar = document.getElementById("completionBar");
  const completionFlash = document.getElementById("completionFlash");
  const journalCard = document.getElementById("journalCard");
  const cardBody = document.getElementById("cardBody");
  const syncBadge = document.getElementById("syncBadge");
  const tuneDrawer = document.getElementById("tuneDrawer");
  const inpAnimeTime = document.getElementById("inpAnimeTime");
  const btnAnimeSyncTime = document.getElementById("btnAnimeSyncTime");
  const animePauseTag = document.getElementById("animePauseTag");
  const animeTierBHint = document.getElementById("animeTierBHint");

  function normalizeTimecodeClient(raw) {
    const s = String(raw || "").trim().replace(/[：.]/g, ":");
    if (!s) return "";
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(s)) {
      const p = s.split(":").map((x) => String(parseInt(x, 10) || 0).padStart(2, "0"));
      return p.join(":");
    }
    if (/^\d{3,4}$/.test(s)) {
      const pad = s.padStart(4, "0");
      const mm = parseInt(pad.slice(0, 2), 10);
      const ss = parseInt(pad.slice(2, 4), 10);
      if (ss < 60) return String(mm).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
    }
    if (/^\d{5,6}$/.test(s)) {
      const pad = s.padStart(6, "0");
      const hh = parseInt(pad.slice(0, 2), 10);
      const mm = parseInt(pad.slice(2, 4), 10);
      const ss = parseInt(pad.slice(4, 6), 10);
      if (mm < 60 && ss < 60) {
        return String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
      }
    }
    return s;
  }

  function send(type, data = {}) {
    ipcRenderer.send("bm-cap-msg", Object.assign({ type }, data));
  }

  function setMousePassThrough(ignore) {
    if (passThrough === ignore) return;
    passThrough = ignore;
    send("set-ignore-mouse", { ignore });
  }

  function requestKeyboardFocus(want) {
    if (focusOwned === want) return;
    focusOwned = want;
    send("set-focusable", { focusable: want });
  }

  function flashBadge(msg) {
    if (syncBadge) {
      syncBadge.textContent = msg;
      clearTimeout(flashBadge._t);
      flashBadge._t = setTimeout(() => {
        syncBadge.textContent = "与档案馆实时同步";
      }, 1800);
    }
  }

  /* ── 鼠标穿透与靠近亮显检测（含 4.5 秒看完微光确认条免焦点可点击） ── */
  window.addEventListener("mousemove", (ev) => {
    if (dragging) {
      setMousePassThrough(false);
      return;
    }
    const expanded = document.body.classList.contains("is-expanded");
    if (expanded) {
      const r = journalCard.getBoundingClientRect();
      const hit = ev.clientX >= r.left - 4 && ev.clientX <= r.right + 4 && ev.clientY >= r.top - 4 && ev.clientY <= r.bottom + 4;
      setMousePassThrough(!hit);
    } else if (dockZone.classList.contains("is-completion-prompt")) {
      const r = completionBar.getBoundingClientRect();
      const hit = ev.clientX >= r.left - 8 && ev.clientX <= r.right + 8 && ev.clientY >= r.top - 8 && ev.clientY <= r.bottom + 8;
      setMousePassThrough(!hit);
    } else {
      const r = dockZone.getBoundingClientRect();
      const near = ev.clientX >= r.left - 8 && ev.clientX <= r.right + 8 && ev.clientY >= r.top - 8 && ev.clientY <= r.bottom + 8;
      dockZone.classList.toggle("is-awake", near);
      setMousePassThrough(!near);
    }
  });

  completionBar.addEventListener("mouseenter", () => {
    send("completion-hover-change", { hovered: true });
  });
  completionBar.addEventListener("mouseleave", () => {
    send("completion-hover-change", { hovered: false });
  });
  document.getElementById("btnCompMarkWatched").onclick = (ev) => {
    ev.stopPropagation();
    send("anime-mark-watched");
  };
  document.getElementById("btnCompWriteNote").onclick = (ev) => {
    ev.stopPropagation();
    send("anime-open-note-from-prompt");
  };

  document.getElementById("btnEpDec").onclick = () => send("anime-step-ep", { delta: -1 });
  document.getElementById("btnEpInc").onclick = () => send("anime-step-ep", { delta: 1 });
  inpAnimeTime.addEventListener("input", () => {
    send("anime-time-input", { value: inpAnimeTime.value });
  });
  inpAnimeTime.addEventListener("blur", () => {
    const norm = normalizeTimecodeClient(inpAnimeTime.value);
    if (norm) {
      inpAnimeTime.value = norm;
      send("anime-time-input", { value: norm });
    }
  });
  inpAnimeTime.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      inpAnimeTime.blur();
    }
  });
  btnAnimeSyncTime.onclick = () => {
    send("anime-sync-time");
  };

  document.addEventListener("mouseleave", () => {
    if (!dragging) {
      dockZone.classList.remove("is-awake");
      if (!document.body.classList.contains("is-expanded")) {
        setMousePassThrough(true);
      }
    }
  });

  /* ── 跨显示器拖拽与点击展开 ── */
  function attachDragAndClick(handleEl, onTap) {
    handleEl.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      if (ev.target.closest("button, input, select, textarea, .completion-bar")) return;
      dragging = true;
      dragMoved = false;
      dragStartScreen = { x: ev.screenX, y: ev.screenY };
      handleEl.setPointerCapture(ev.pointerId);
      send("drag-start");
    });
    handleEl.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const dx = ev.screenX - dragStartScreen.x;
      const dy = ev.screenY - dragStartScreen.y;
      if (!dragMoved && Math.hypot(dx, dy) > 5) {
        dragMoved = true;
        document.body.classList.add("is-dragging");
      }
      if (dragMoved) {
        send("drag-move");
      }
    });
    const finish = (ev) => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove("is-dragging");
      try { handleEl.releasePointerCapture(ev.pointerId); } catch (_) {}
      if (dragMoved) {
        document.body.classList.add("is-snapping");
        setTimeout(() => document.body.classList.remove("is-snapping"), 340);
        send("drag-end");
      } else if (typeof onTap === "function") {
        onTap();
      }
    };
    handleEl.addEventListener("pointerup", finish);
    handleEl.addEventListener("pointercancel", finish);
  }

  attachDragAndClick(dockZone, () => {
    if (dockZone.classList.contains("is-completion-prompt")) return;
    dockZone.classList.remove("is-greeting");
    send("set-expanded", { expanded: true });
  });
  attachDragAndClick(document.getElementById("dragHeader"), null);

  /* ── 按需获取键盘焦点（不打字时绝不抢夺全屏播放器或游戏焦点） ── */
  const taskbarAskBanner = document.getElementById("taskbarAskBanner");
  document.getElementById("btnKeepTaskbar").onclick = () => {
    taskbarAskBanner.classList.remove("is-open");
    send("update-capsule-cfg", { taskbarPolicy: "keep_system" });
    flashBadge("已保持系统任务栏默认设置");
  };
  document.getElementById("btnAutoHideTaskbar").onclick = () => {
    taskbarAskBanner.classList.remove("is-open");
    send("update-capsule-cfg", { taskbarPolicy: "auto_hide" });
    flashBadge("已开启打字时自动收起任务栏");
  };

  document.addEventListener("pointerdown", (ev) => {
    const isField = Boolean(ev.target.closest("textarea, input[type='text'], input[type='number'], input[type='url'], select"));
    if (isField) {
      const target = ev.target;
      if (state && state.capsule && state.capsule.taskbarPolicy === "ask") {
        taskbarAskBanner.classList.add("is-open");
      }
      requestKeyboardFocus(true);
      setTimeout(() => { try { target.focus(); } catch (_) {} }, 35);
    } else if (state && state.mode === "anime" && document.body.classList.contains("is-expanded")) {
      // 看番展开态：点击卡片空白/确认条仅退掉输入框光标，保持窗口键盘监听以便按空格立即续播并收起
      if (!ev.target.closest(".composer, .anime-meta-strip, .anime-sub-strip, .taskbar-ask-banner")) {
        const ae = document.activeElement;
        if (isEditableElement(ae)) {
          try { ae.blur(); } catch (_) {}
        }
      }
    } else if (focusOwned && !ev.target.closest(".composer, .quick-row, .meta-strip, .anime-meta-strip, .anime-sub-strip, .taskbar-ask-banner")) {
      requestKeyboardFocus(false);
    }
  }, true);

  window.addEventListener("blur", () => {
    focusOwned = false;
    if (state && state.runtime && state.runtime.expanded && !state.runtime.pinned) {
      send("set-expanded", { expanded: false });
    }
  });

  function isEditableElement(el) {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || Boolean(el.isContentEditable);
  }

  function matchesShortcutSpec(ev, specStr) {
    const clean = String(specStr || "").trim();
    if (!clean || ev.isComposing) return false;
    const parts = clean.split("+").map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return false;
    let needCtrl = false, needAlt = false, needShift = false, needMeta = false;
    let mainKey = "";
    for (const p of parts) {
      const lo = p.toLowerCase();
      if (lo === "ctrl" || lo === "control") needCtrl = true;
      else if (lo === "alt" || lo === "option") needAlt = true;
      else if (lo === "shift") needShift = true;
      else if (lo === "meta" || lo === "cmd" || lo === "win") needMeta = true;
      else mainKey = lo;
    }
    if (!mainKey) return false;
    if (Boolean(ev.ctrlKey) !== needCtrl) return false;
    if (Boolean(ev.altKey) !== needAlt) return false;
    if (Boolean(ev.shiftKey) !== needShift) return false;
    if (Boolean(ev.metaKey) !== needMeta) return false;
    const k = String(ev.key || "").toLowerCase();
    const c = String(ev.code || "").toLowerCase();
    if (mainKey === "enter") return k === "enter";
    if (mainKey === "space") return k === " " || c === "space";
    if (/^f\d{1,2}$/.test(mainKey)) return k === mainKey;
    if (mainKey.length === 1) {
      return k === mainKey || c === ("key" + mainKey) || c === ("digit" + mainKey);
    }
    return k === mainKey;
  }

  function triggerAnimeFrameCaptureClient() {
    if (!state || state.mode !== "anime" || !state.anime || state.anime.frameBusy) return;
    send("anime-capture-frame", { timecode: inpAnimeTime.value.trim() });
  }

  function triggerAnimeClipCaptureClient() {
    if (!state || state.mode !== "anime" || !state.anime || state.anime.clipBusy) return;
    send("anime-capture-clip", { timecode: inpAnimeTime.value.trim() });
  }

  function triggerAnimeSubmitClient() {
    const ta = document.getElementById("animeDraftInput");
    const subBtn = document.getElementById("btnAnimeSubmit");
    const txt = ta ? ta.value.trim() : "";
    const hasImgs = Boolean(state && state.anime && state.anime.stagedImages && state.anime.stagedImages.length);
    if (!txt && !hasImgs) return false;
    const tc = normalizeTimecodeClient(inpAnimeTime.value);
    if (ta) ta.value = "";
    if (subBtn) subBtn.disabled = true;
    const prefs = (state && state.anime && state.anime.prefs) || {};
    if (prefs.autoBlurAfterSubmit !== false && ta && document.activeElement === ta) {
      ta.blur();
    }
    send("anime-add-review", { text: txt, timecode: tc });
    return true;
  }

  let lastCelebratedSubmitSeq = 0;
  let confirmClearTimer = null;

  document.addEventListener("keydown", (ev) => {
    if (!document.body.classList.contains("is-expanded")) return;
    if (ev.isComposing) return;

    if (ev.key === "Escape") {
      ev.preventDefault();
      requestKeyboardFocus(false);
      send("set-expanded", { expanded: false });
      return;
    }

    if (!state || state.mode !== "anime" || !state.anime) return;
    const prefs = state.anime.prefs || {};
    const inField = isEditableElement(document.activeElement);

    // 1. 截静帧快捷键（默认 Alt+S，输入框内外均生效，不丢光标）
    if (matchesShortcutSpec(ev, prefs.shortcutCaptureFrame || "Alt+S")) {
      ev.preventDefault();
      triggerAnimeFrameCaptureClient();
      return;
    }

    // 2. 截动态片段快捷键（默认 Alt+G，输入框内外均生效，单键一步完成）
    if (matchesShortcutSpec(ev, prefs.shortcutCaptureClip || "Alt+G")) {
      ev.preventDefault();
      triggerAnimeClipCaptureClient();
      return;
    }

    // 3. 记录手札快捷键：防止按钮抢焦导致回车误触发截取，且支持输入框外回车直发
    const submitSpec = prefs.shortcutSubmitNote || "Enter";
    if (
      (submitSpec === "Ctrl+Enter" && matchesShortcutSpec(ev, "Ctrl+Enter")) ||
      (submitSpec === "Enter" && ev.key === "Enter" && !ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey)
    ) {
      if (document.activeElement === inpAnimeTime) return;
      const activeEl = document.activeElement;
      const isDraft = activeEl && activeEl.id === "animeDraftInput";
      if (isDraft || !inField) {
        const hasDraftOrMedia = Boolean(
          (document.getElementById("animeDraftInput")?.value || "").trim() ||
          (state.anime.stagedImages && state.anime.stagedImages.length > 0)
        );
        if (hasDraftOrMedia) {
          ev.preventDefault();
          triggerAnimeSubmitClient();
          return;
        }
      }
    }

    // 4. 非输入态按空格：立即恢复视频播放并收起手札为侧边胶囊
    if (!inField && (ev.code === "Space" || ev.key === " ") && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      requestKeyboardFocus(false);
      send("anime-space-resume-collapse");
      return;
    }

    // 5. 非输入态按 i 快速重新聚焦回手札输入框，方便连续记第二条
    if (!inField && (ev.key === "i" || ev.key === "I") && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      const ta = document.getElementById("animeDraftInput");
      if (ta) {
        ev.preventDefault();
        requestKeyboardFocus(true);
        ta.focus();
      }
    }
  });

  document.getElementById("btnCollapse").onclick = () => {
    requestKeyboardFocus(false);
    send("set-expanded", { expanded: false });
  };
  document.getElementById("btnPin").onclick = () => {
    const next = !(state && state.runtime && state.runtime.pinned);
    send("set-pinned", { pinned: next });
  };
  document.getElementById("btnTune").onclick = () => {
    tuneDrawer.classList.toggle("is-open");
    document.getElementById("btnTune").classList.toggle("is-on", tuneDrawer.classList.contains("is-open"));
  };
  document.getElementById("btnExitPreview").onclick = () => {
    send("close-preview");
  };
  document.getElementById("btnDismissSession").onclick = () => {
    requestKeyboardFocus(false);
    send("dismiss-session");
  };
  document.getElementById("btnOpenCapsuleSettings").onclick = () => {
    requestKeyboardFocus(false);
    send("open-capsule-settings");
  };

  /* ── 顶栏元数据与微调滑块同步 ── */
  const selStatus = document.getElementById("selStatus");
  const inpProgress = document.getElementById("inpProgress");
  const inpHours = document.getElementById("inpHours");
  const inpScore = document.getElementById("inpScore");

  selStatus.onchange = () => { send("update-meta", { status: selStatus.value }); flashBadge("已同步状态"); };
  inpProgress.onchange = () => { send("update-meta", { currentProgress: inpProgress.value.trim() }); flashBadge("已同步进度"); };
  inpHours.onchange = () => { send("update-meta", { playHours: Math.max(0, Number(inpHours.value) || 0) }); flashBadge("已同步时长"); };
  inpScore.onchange = () => {
    const raw = inpScore.value.trim();
    send("update-meta", { score: raw === "" ? "" : Math.min(10, Math.max(0, Number(raw) || 0)) });
    flashBadge("已同步评分");
  };
  [inpProgress, inpHours, inpScore].forEach((el) => {
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); el.blur(); }
    });
  });

  const rngOpacity = document.getElementById("rngOpacity");
  const rngMargin = document.getElementById("rngMargin");
  const rngStripW = document.getElementById("rngStripW");
  const rngStripH = document.getElementById("rngStripH");
  rngOpacity.addEventListener("input", () => {
    const v = Number(rngOpacity.value) || 0;
    document.getElementById("valOpacity").textContent = v === 0 ? "全透明" : v + "%";
    document.documentElement.style.setProperty("--cap-idle-alpha", (v / 100).toFixed(2));
    send("update-capsule-cfg", { idleOpacity: v });
  });
  rngMargin.addEventListener("input", () => {
    const v = Number(rngMargin.value) || 0;
    document.getElementById("valMargin").textContent = v + "px";
    document.documentElement.style.setProperty("--cap-edge-gap", v + "px");
    send("update-capsule-cfg", { edgeMargin: v });
  });
  rngStripW.addEventListener("input", () => {
    const v = Number(rngStripW.value) || 6;
    document.getElementById("valStripW").textContent = v + "px";
    document.documentElement.style.setProperty("--cap-strip-w", v + "px");
    send("update-capsule-cfg", { stripWidth: v });
  });
  rngStripH.addEventListener("input", () => {
    const v = Number(rngStripH.value) || 84;
    document.getElementById("valStripH").textContent = v + "px";
    document.documentElement.style.setProperty("--cap-strip-h", v + "px");
    send("update-capsule-cfg", { stripHeight: v });
  });

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab;
      send("set-tab", { tab: activeTab });
      renderBody(true);
    };
  });

  function setCoverNode(box, url, fallbackTitle) {
    const sig = url || ("txt:" + (fallbackTitle || "?").slice(0, 1));
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = "";
    if (url) {
      const img = document.createElement("img");
      img.src = url;
      img.onerror = () => { box.textContent = (fallbackTitle || "?").slice(0, 1); };
      box.appendChild(img);
    } else {
      box.textContent = (fallbackTitle || "?").slice(0, 1);
    }
  }

  function formatStamp(n) {
    const parts = [];
    const ch = n.chapter || n.progress || "";
    if (ch) parts.push(ch);
    const hrs = n.hoursAtNote !== undefined ? n.hoursAtNote : n.hours;
    if (hrs !== undefined && hrs !== null && Number(hrs) > 0) parts.push(Number(hrs).toFixed(1).replace(/\.0$/, "") + "h");
    return parts.join(" · ");
  }

  function renderBody(preserveDraftFocus = false) {
    if (!state || !state.game) return;
    const g = state.game;

    document.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.tab === activeTab);
    });
    const openTodoCnt = (g.todos || []).filter((t) => t && !t.done).length;
    document.getElementById("cntNotes").textContent = (g.playNotes || []).length || "";
    document.getElementById("cntTodos").textContent = openTodoCnt || "";
    document.getElementById("cntGuides").textContent = (g.strategyUrls || []).length || "";

    // 若当前正在手札输入框内打字，仅局部刷新下方列表，绝不打断输入法光标
    const existingTa = cardBody.querySelector("#noteDraftInput");
    if (preserveDraftFocus && activeTab === "notes" && existingTa && document.activeElement === existingTa) {
      const listHost = cardBody.querySelector("#notesListHost");
      if (listHost) {
        paintNotesList(listHost, g);
        return;
      }
    }

    cardBody.innerHTML = "";

    if (activeTab === "notes") {
      const comp = document.createElement("div");
      comp.className = "composer";
      const ta = document.createElement("textarea");
      ta.id = "noteDraftInput";
      ta.placeholder = "玩到哪儿、想到什么，随手记一笔…（Ctrl+Enter 记下）";
      ta.value = g.draft || "";
      const foot = document.createElement("div");
      foot.className = "composer-foot";
      const stamp = document.createElement("span");
      stamp.className = "stamp-note";
      const curStamp = [g.currentProgress || "未标进度", g.playHours ? g.playHours + "h" : "0h"].join(" · ");
      stamp.textContent = "标记：" + curStamp;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary-btn";
      btn.textContent = "记下";
      btn.disabled = !ta.value.trim();

      const submit = () => {
        const txt = ta.value.trim();
        if (!txt) return;
        ta.value = "";
        btn.disabled = true;
        send("add-note", { text: txt });
        flashBadge("已记入手札");
      };
      ta.addEventListener("input", () => {
        btn.disabled = !ta.value.trim();
        send("draft-input", { text: ta.value });
      });
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
          e.preventDefault();
          submit();
        }
      });
      btn.onclick = submit;
      foot.append(stamp, btn);
      comp.append(ta, foot);
      cardBody.appendChild(comp);

      const listHost = document.createElement("div");
      listHost.className = "list-col";
      listHost.id = "notesListHost";
      paintNotesList(listHost, g);
      cardBody.appendChild(listHost);
    } else if (activeTab === "todos") {
      const row = document.createElement("div");
      row.className = "quick-row";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "quick-inp";
      inp.placeholder = "添加待办目标（如：回收支线结局），回车确认";
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "primary-btn";
      addBtn.textContent = "添加";
      const submitTodo = () => {
        const v = inp.value.trim();
        if (!v) return;
        inp.value = "";
        send("add-todo", { text: v });
        flashBadge("已添加待办");
      };
      addBtn.onclick = submitTodo;
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submitTodo(); }
      });
      row.append(inp, addBtn);
      cardBody.appendChild(row);

      const list = document.createElement("div");
      list.className = "list-col";
      const todos = g.todos || [];
      if (!todos.length) {
        const empty = document.createElement("div");
        empty.className = "empty-hint";
        empty.textContent = "还没有待办。想收集的要素、下次要挑战的目标都可以随手记在这里。";
        list.appendChild(empty);
      } else {
        const ordered = todos.filter((t) => !t.done).concat(todos.filter((t) => t.done));
        ordered.forEach((td) => {
          const item = document.createElement("div");
          item.className = "todo-row" + (td.done ? " is-done" : "");
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = Boolean(td.done);
          cb.onchange = () => {
            send("toggle-todo", { id: td.id, done: cb.checked });
            flashBadge(cb.checked ? "已完成一项" : "已移回待办");
          };
          const txt = document.createElement("div");
          txt.className = "todo-txt";
          txt.textContent = td.text || "";
          const del = document.createElement("button");
          del.type = "button";
          del.className = "txt-link is-danger";
          del.textContent = "删除";
          del.onclick = () => send("delete-todo", { id: td.id });
          item.append(cb, txt, del);
          list.appendChild(item);
        });
      }
      cardBody.appendChild(list);
    } else {
      const row = document.createElement("div");
      row.className = "quick-row";
      const inpUrl = document.createElement("input");
      inpUrl.type = "url";
      inpUrl.className = "quick-inp";
      inpUrl.placeholder = "粘贴 Wiki / 攻略链接，回车收藏";
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "primary-btn";
      addBtn.textContent = "收藏";
      const submitGuide = () => {
        const u = inpUrl.value.trim();
        if (!u) return;
        inpUrl.value = "";
        send("add-guide", { url: u });
        flashBadge("已收藏攻略");
      };
      addBtn.onclick = submitGuide;
      inpUrl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submitGuide(); }
      });
      row.append(inpUrl, addBtn);
      cardBody.appendChild(row);

      const list = document.createElement("div");
      list.className = "list-col";
      const guides = g.strategyUrls || [];
      if (!guides.length) {
        const empty = document.createElement("div");
        empty.className = "empty-hint";
        empty.textContent = "还没有收藏攻略链接。常看的 Wiki 或路线图放进来，玩的时候一点即开。";
        list.appendChild(empty);
      } else {
        guides.forEach((gd) => {
          const card = document.createElement("div");
          card.className = "item-card";
          const top = document.createElement("div");
          top.className = "item-meta";
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "txt-link";
          openBtn.style.color = "var(--cap-accent)";
          openBtn.style.fontWeight = "650";
          openBtn.textContent = (gd.title || gd.url || "攻略链接") + " ↗";
          openBtn.onclick = () => send("open-external", { url: gd.url });
          const tools = document.createElement("div");
          tools.className = "item-tools";
          const del = document.createElement("button");
          del.type = "button";
          del.className = "txt-link is-danger";
          del.textContent = "删除";
          del.onclick = () => send("delete-guide", { id: gd.id, url: gd.url });
          tools.appendChild(del);
          top.append(openBtn, tools);
          card.appendChild(top);
          if (gd.remark) {
            if (gd.spoiler) {
              const sp = document.createElement("span");
              sp.className = "spoiler-pill";
              let shown = false;
              sp.textContent = "含剧透备注 · 点按显示";
              sp.onclick = () => {
                shown = !shown;
                sp.textContent = shown ? gd.remark : "含剧透备注 · 点按显示";
              };
              card.appendChild(sp);
            } else {
              const rm = document.createElement("div");
              rm.className = "item-text";
              rm.textContent = gd.remark;
              card.appendChild(rm);
            }
          }
          list.appendChild(card);
        });
      }
      cardBody.appendChild(list);
    }
  }

  function paintNotesList(listHost, g) {
    listHost.innerHTML = "";
    const notes = g.playNotes || [];
    if (!notes.length) {
      const empty = document.createElement("div");
      empty.className = "empty-hint";
      empty.textContent = "还没有手札。随手记下此刻的剧情推理、吐槽或配装灵感，会自动同步回番剧档案馆。";
      listHost.appendChild(empty);
      return;
    }
    notes.forEach((n) => {
      const card = document.createElement("div");
      card.className = "item-card";
      const meta = document.createElement("div");
      meta.className = "item-meta";
      const st = formatStamp(n);
      if (st) {
        const chap = document.createElement("span");
        chap.className = "item-chap";
        chap.textContent = st;
        meta.appendChild(chap);
      }
      const tools = document.createElement("div");
      tools.className = "item-tools";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "txt-link is-danger";
      del.textContent = "删除";
      del.onclick = () => send("delete-note", { id: n.id, text: n.text });
      tools.appendChild(del);
      meta.appendChild(tools);

      const body = document.createElement("div");
      body.className = "item-text";
      body.textContent = n.text || "";
      card.append(meta, body);
      listHost.appendChild(card);
    });
  }

  function paintAnimeSubtitles(hostEl, anime) {
    const subs = Array.isArray(anime.subtitles) ? anime.subtitles : [];
    if (!subs.length) {
      hostEl.style.display = "none";
      hostEl.innerHTML = "";
      return;
    }
    hostEl.style.display = "";
    hostEl.innerHTML = "";
    const head = document.createElement("div");
    head.className = "anime-sub-head";
    head.textContent = "台词快摘 · 点选插入并对齐时间码";
    hostEl.appendChild(head);

    subs.forEach((cue) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "anime-sub-row" + (cue.role === "current" ? " is-current" : "");
      row.title = (cue.timestamp ? "[" + cue.timestamp + "] " : "") + (cue.text || "");
      const ts = document.createElement("span");
      ts.className = "anime-sub-ts";
      ts.textContent = cue.timestamp || "--:--";
      const txt = document.createElement("span");
      txt.className = "anime-sub-txt";
      txt.textContent = (cue.speaker ? cue.speaker + "：" : "") + (cue.text || "");
      row.append(ts, txt);
      row.onclick = () => {
        const ta = document.getElementById("animeDraftInput");
        const quoteStr = "「" + String(cue.text || "").trim() + "」";
        if (ta) {
          const curVal = ta.value;
          const nextVal = curVal ? (curVal.endsWith("\n") ? curVal + quoteStr : curVal + "\n" + quoteStr) : quoteStr;
          ta.value = nextVal;
          send("anime-draft-input", { text: nextVal });
          const subBtn = document.getElementById("btnAnimeSubmit");
          if (subBtn) subBtn.disabled = false;
        }
        if (cue.timestamp) {
          inpAnimeTime.value = cue.timestamp;
          send("anime-time-input", { value: cue.timestamp });
        }
        requestKeyboardFocus(true);
        setTimeout(() => { try { ta && ta.focus(); } catch (_) {} }, 35);
      };
      hostEl.appendChild(row);
    });
  }

  function isVideoClipPathClient(raw) {
    return /\.(?:mp4|webm|mov|m4v)(?:[?#].*)?$/i.test(String(raw || "").trim());
  }

  function paintAnimeStagedImages(hostEl, anime) {
    const imgs = Array.isArray(anime.stagedImages) ? anime.stagedImages : [];
    if (!imgs.length) {
      hostEl.style.display = "none";
      hostEl.innerHTML = "";
      return;
    }
    hostEl.style.display = "flex";
    hostEl.innerHTML = "";
    imgs.forEach((im, idx) => {
      const chip = document.createElement("div");
      chip.className = "anime-img-chip";
      const src = im.fileUrl || im.resourceUrl || "";
      const isVid = isVideoClipPathClient(im.path || src);
      if (isVid) {
        const vidEl = document.createElement("video");
        vidEl.src = src;
        vidEl.autoplay = true;
        vidEl.loop = true;
        vidEl.muted = true;
        vidEl.playsInline = true;
        chip.appendChild(vidEl);
      } else {
        const imgEl = document.createElement("img");
        imgEl.src = src;
        imgEl.alt = im.isAnimatedClip ? "动态片段" : "手札截图";
        chip.appendChild(imgEl);
      }
      if (isVid || im.isAnimatedClip || /\.gif(?:[?#].*)?$/i.test(String(im.path || ""))) {
        const badge = document.createElement("span");
        badge.className = "anime-img-badge";
        badge.textContent = isVid ? "MP4" : /\.gif/i.test(String(im.path || "")) ? "GIF" : "动图";
        chip.appendChild(badge);
      }
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "anime-img-del";
      delBtn.textContent = "×";
      delBtn.title = "移除附件";
      delBtn.addEventListener("mousedown", (e) => e.preventDefault());
      delBtn.onclick = () => send("anime-remove-image", { index: idx });
      chip.appendChild(delBtn);
      hostEl.appendChild(chip);
    });
  }

  function paintAnimeReviews(listHost, anime, highlightNewest = false) {
    listHost.innerHTML = "";
    const revs = Array.isArray(anime.reviews) ? anime.reviews : [];
    if (!revs.length) {
      const empty = document.createElement("div");
      empty.className = "empty-hint";
      empty.textContent = "还没有观片手札。点选上方台词、截取画面或随手记一句，会自动写入这部动画的笔记。";
      listHost.appendChild(empty);
      return;
    }
    revs.forEach((rev, rIdx) => {
      const card = document.createElement("div");
      card.className = "item-card" + (highlightNewest && rIdx === 0 ? " is-fresh-arrival" : "");
      const meta = document.createElement("div");
      meta.className = "item-meta";

      if (rev.timestamp) {
        const tsBtn = document.createElement("button");
        tsBtn.type = "button";
        tsBtn.className = "anime-rev-ts";
        tsBtn.title = "点击跳转回放该时间点";
        tsBtn.textContent = (rev.scopeCode || "EP") + " · " + rev.timestamp + " ▶";
        tsBtn.addEventListener("mousedown", (e) => e.preventDefault());
        tsBtn.onclick = () => send("anime-seek-review", { episode: rev.epStart || anime.episode, timestamp: rev.timestamp });
        meta.appendChild(tsBtn);
      } else {
        const sc = document.createElement("span");
        sc.className = "item-chap";
        sc.textContent = rev.scopeDisplay || rev.scopeCode || "";
        meta.appendChild(sc);
      }

      const tools = document.createElement("div");
      tools.className = "item-tools";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "txt-link is-danger";
      del.textContent = "删除";
      del.addEventListener("mousedown", (e) => e.preventDefault());
      del.onclick = () => send("anime-delete-review", { id: rev.id });
      tools.appendChild(del);
      meta.appendChild(tools);
      card.appendChild(meta);

      if (rev.text) {
        const body = document.createElement("div");
        body.className = "item-text";
        body.textContent = rev.text;
        card.appendChild(body);
      }
      if (rev.coverFileUrl) {
        if (isVideoClipPathClient(rev.coverPath || rev.coverFileUrl)) {
          const vid = document.createElement("video");
          vid.className = "anime-rev-thumb";
          vid.src = rev.coverFileUrl;
          vid.autoplay = true;
          vid.loop = true;
          vid.muted = true;
          vid.playsInline = true;
          card.appendChild(vid);
        } else {
          const img = document.createElement("img");
          img.className = "anime-rev-thumb";
          img.src = rev.coverFileUrl;
          img.alt = "手札配图";
          card.appendChild(img);
        }
      }
      listHost.appendChild(card);
    });
  }

  function updateAnimeComposerButtons(anime) {
    const prefs = anime.prefs || {};
    const frameKey = prefs.shortcutCaptureFrame || "Alt+S";
    const clipKey = prefs.shortcutCaptureClip || "Alt+G";
    const submitKey = prefs.shortcutSubmitNote || "Enter";
    const fmtLabel = prefs.clipFormat === "gif" ? "GIF" : prefs.clipFormat === "mp4" ? "MP4" : "动图";
    const durLabel = (Number(prefs.clipDurationSec) || 3.5) + "秒";

    const capFrameBtn = cardBody.querySelector("#btnAnimeCapFrame");
    if (capFrameBtn) {
      capFrameBtn.disabled = Boolean(anime.frameBusy);
      capFrameBtn.classList.toggle("is-busy", Boolean(anime.frameBusy));
      capFrameBtn.title = "从当前视频截取干净静帧（快捷键：" + frameKey + "）";
      const sp = capFrameBtn.querySelector(".anime-tool-lbl");
      const kb = capFrameBtn.querySelector(".anime-kbd");
      if (sp) sp.textContent = anime.frameBusy ? "截帧中…" : "静帧";
      if (kb) kb.textContent = frameKey;
    }

    const capClipBtn = cardBody.querySelector("#btnAnimeCapClip");
    if (capClipBtn) {
      capClipBtn.disabled = Boolean(anime.clipBusy);
      capClipBtn.classList.toggle("is-busy", Boolean(anime.clipBusy));
      capClipBtn.title =
        "从原片回溯切取过去 " + durLabel + " 为" + fmtLabel + "（" + (prefs.clipWidth || 640) + "px · " + (prefs.clipFps || 15) + "fps，绝不截暂停帧 · 快捷键：" + clipKey + "）";
      const sp = capClipBtn.querySelector(".anime-tool-lbl");
      const kb = capClipBtn.querySelector(".anime-kbd");
      if (sp) sp.textContent = anime.clipBusy ? "切片中…" : "回溯" + fmtLabel;
      if (kb) kb.textContent = clipKey;
    }

    const markBtn = cardBody.querySelector("#btnAnimeMarkWatched");
    if (markBtn) {
      const lbl = markBtn.querySelector("span");
      if (lbl) lbl.textContent = "看完第 " + anime.episode + " 集";
      markBtn.title = "将第 " + anime.episode + " 集记为已看并清理断点";
    }

    const subBtn = cardBody.querySelector("#btnAnimeSubmit");
    const ta = cardBody.querySelector("#animeDraftInput");
    if (subBtn) {
      subBtn.disabled = !(ta && ta.value.trim()) && !(anime.stagedImages && anime.stagedImages.length);
      const kb = subBtn.querySelector(".anime-kbd");
      if (kb) kb.textContent = submitKey === "Ctrl+Enter" ? "Ctrl+↵" : "↵";
    }

    const rail = cardBody.querySelector("#animeKbdRail");
    if (rail) {
      rail.innerHTML =
        "<span><strong>" + submitKey + "</strong> 记入 · <strong>Space</strong> 续播并收起</span>" +
        "<span>按 <strong>I</strong> 续写 · <strong>Esc</strong> 收起</span>";
    }
  }

  function showAnimeSubmitCelebration(anime) {
    const confirmEl = cardBody.querySelector("#animeSubmitConfirm");
    const compEl = cardBody.querySelector(".composer.is-anime");
    if (!confirmEl) return;
    const theme = document.body.dataset.theme || "follow";
    const themeLabel =
      theme === "roxy"
        ? "手札已落印"
        : theme === "cinema"
        ? "已入片单手札"
        : theme === "sky"
        ? "已收入晴空手札"
        : "已记入手札";
    const summaryText = anime.lastSubmitSummary ? themeLabel + " · " + anime.lastSubmitSummary : themeLabel;
    const txtEl = confirmEl.querySelector(".anime-submit-txt");
    if (txtEl) txtEl.textContent = summaryText;

    confirmEl.classList.remove("is-burst");
    confirmEl.classList.add("is-visible");
    void confirmEl.offsetWidth;
    confirmEl.classList.add("is-burst");

    if (compEl) {
      compEl.classList.remove("is-just-submitted");
      void compEl.offsetWidth;
      compEl.classList.add("is-just-submitted");
      setTimeout(() => compEl.classList.remove("is-just-submitted"), 680);
    }

    clearTimeout(confirmClearTimer);
    confirmClearTimer = setTimeout(() => {
      confirmEl.classList.remove("is-burst");
    }, 820);
  }

  function renderAnimeBody(preserveFocus = true) {
    if (!state || !state.anime) return;
    const anime = state.anime;
    const isFreshSubmit = Number(anime.lastSubmitSeq) > 0 && Number(anime.lastSubmitSeq) !== lastCelebratedSubmitSeq;
    const existingTa = cardBody.querySelector("#animeDraftInput");
    if (preserveFocus && existingTa && cardBody.dataset.renderMode === "anime") {
      if (document.activeElement !== existingTa && existingTa.value !== (anime.draft || "")) {
        existingTa.value = anime.draft || "";
      }
      const subsHost = cardBody.querySelector("#animeSubsHost");
      if (subsHost) paintAnimeSubtitles(subsHost, anime);
      const imgsHost = cardBody.querySelector("#animeImgsHost");
      if (imgsHost) paintAnimeStagedImages(imgsHost, anime);
      const hintHost = cardBody.querySelector("#animeCapHintHost");
      if (hintHost) {
        hintHost.textContent = anime.captureHint || "";
        hintHost.style.display = anime.captureHint ? "block" : "none";
      }
      updateAnimeComposerButtons(anime);
      const revsHost = cardBody.querySelector("#animeReviewsHost");
      if (revsHost) paintAnimeReviews(revsHost, anime, isFreshSubmit);
      if (isFreshSubmit) {
        lastCelebratedSubmitSeq = Number(anime.lastSubmitSeq);
        showAnimeSubmitCelebration(anime);
      }
      return;
    }

    cardBody.innerHTML = "";
    cardBody.dataset.renderMode = "anime";

    // 1. 3 行实时字幕快摘条（无字幕时静默隐藏，绝不留空框）
    const subsHost = document.createElement("div");
    subsHost.className = "anime-sub-strip";
    subsHost.id = "animeSubsHost";
    paintAnimeSubtitles(subsHost, anime);
    cardBody.appendChild(subsHost);

    // 2. 极速纯键盘秒记创作区（自定义静帧/回溯动图/提交快捷键 · 防按钮抢焦 · 提交确认动效）
    const comp = document.createElement("div");
    comp.className = "composer is-anime";

    const prefs = anime.prefs || {};
    const submitKeyLabel = prefs.shortcutSubmitNote || "Enter";
    const ta = document.createElement("textarea");
    ta.id = "animeDraftInput";
    ta.placeholder =
      "记一句本集吐槽或台词感触…（" +
      submitKeyLabel +
      " 记入 · " +
      (prefs.shortcutCaptureFrame || "Alt+S") +
      " 静帧 · " +
      (prefs.shortcutCaptureClip || "Alt+G") +
      " 回溯动图 · Ctrl+V 粘贴图）";
    ta.value = anime.draft || "";

    const imgsHost = document.createElement("div");
    imgsHost.className = "anime-img-chips";
    imgsHost.id = "animeImgsHost";
    paintAnimeStagedImages(imgsHost, anime);

    const hintHost = document.createElement("div");
    hintHost.className = "anime-cap-hint";
    hintHost.id = "animeCapHintHost";
    hintHost.textContent = anime.captureHint || "";
    hintHost.style.display = anime.captureHint ? "block" : "none";

    const foot = document.createElement("div");
    foot.className = "composer-foot";

    const leftTools = document.createElement("div");
    leftTools.className = "anime-comp-tools";

    const capFrameBtn = document.createElement("button");
    capFrameBtn.type = "button";
    capFrameBtn.id = "btnAnimeCapFrame";
    capFrameBtn.className = "anime-tool-btn";
    capFrameBtn.innerHTML =
      '<svg class="ico" style="width:13px;height:13px" viewBox="0 0 24 24"><path d="M4 8.5A2 2 0 0 1 6 6.5h2.2l1.4-2h4.8l1.4 2H18a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.2"/></svg>' +
      '<span class="anime-tool-lbl">静帧</span><kbd class="anime-kbd">Alt+S</kbd>';
    capFrameBtn.addEventListener("mousedown", (e) => e.preventDefault());
    capFrameBtn.onclick = () => {
      triggerAnimeFrameCaptureClient();
      if (ta && document.activeElement !== ta) {
        try { ta.focus(); } catch (_) {}
      }
    };

    const capClipBtn = document.createElement("button");
    capClipBtn.type = "button";
    capClipBtn.id = "btnAnimeCapClip";
    capClipBtn.className = "anime-tool-btn";
    capClipBtn.innerHTML =
      '<svg class="ico" style="width:13px;height:13px" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.2"/><path d="M7 5v14M17 5v14M10.5 9.5l4.2 2.5-4.2 2.5z"/></svg>' +
      '<span class="anime-tool-lbl">回溯动图</span><kbd class="anime-kbd">Alt+G</kbd>';
    capClipBtn.addEventListener("mousedown", (e) => e.preventDefault());
    capClipBtn.onclick = () => {
      triggerAnimeClipCaptureClient();
      if (ta && document.activeElement !== ta) {
        try { ta.focus(); } catch (_) {}
      }
    };

    const markBtn = document.createElement("button");
    markBtn.type = "button";
    markBtn.id = "btnAnimeMarkWatched";
    markBtn.className = "anime-tool-btn";
    markBtn.innerHTML =
      '<svg class="ico" style="width:13px;height:13px" viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7"/></svg><span>看完第 ' + anime.episode + " 集</span>";
    markBtn.addEventListener("mousedown", (e) => e.preventDefault());
    markBtn.onclick = () => send("anime-mark-watched", { fromExpanded: true });

    leftTools.append(capFrameBtn, capClipBtn, markBtn);

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.id = "btnAnimeSubmit";
    submitBtn.className = "primary-btn";
    submitBtn.innerHTML = '<span>记入手札</span><kbd class="anime-kbd">↵</kbd>';
    submitBtn.disabled = !ta.value.trim() && !(anime.stagedImages && anime.stagedImages.length);
    submitBtn.addEventListener("mousedown", (e) => e.preventDefault());
    submitBtn.onclick = () => triggerAnimeSubmitClient();

    ta.addEventListener("input", () => {
      const hasImgs = Boolean(state && state.anime && state.anime.stagedImages && state.anime.stagedImages.length);
      submitBtn.disabled = !ta.value.trim() && !hasImgs;
      const confirmEl = cardBody.querySelector("#animeSubmitConfirm");
      if (confirmEl && ta.value.trim()) confirmEl.classList.remove("is-visible", "is-burst");
      send("anime-draft-input", { text: ta.value });
    });
    ta.addEventListener("paste", (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === "file" && String(it.type || "").startsWith("image/")) {
          const f = it.getAsFile();
          if (!f) continue;
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || "");
            const idx = dataUrl.indexOf(",");
            if (idx > 0) {
              send("anime-paste-image", {
                base64: dataUrl.slice(idx + 1),
                mime: f.type || "image/png",
                name: f.name || "paste.png"
              });
            }
          };
          reader.readAsDataURL(f);
          break;
        }
      }
    });

    foot.append(leftTools, submitBtn);

    const kbdRail = document.createElement("div");
    kbdRail.className = "anime-kbd-rail";
    kbdRail.id = "animeKbdRail";

    comp.append(ta, imgsHost, hintHost, foot, kbdRail);
    cardBody.appendChild(comp);

    // 2.5 提交确认感条（高动效档位呈现印章/扫光动效 + 空格续播提示）
    const confirmBar = document.createElement("div");
    confirmBar.className = "anime-submit-confirm";
    confirmBar.id = "animeSubmitConfirm";
    confirmBar.setAttribute("role", "status");
    confirmBar.innerHTML =
      '<span class="anime-submit-confirm-main">' +
      '<span class="anime-submit-seal"><svg class="ico" style="width:12px;height:12px" viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7"/></svg></span>' +
      '<span class="anime-submit-txt">已记入手札</span>' +
      "</span>" +
      '<span class="anime-submit-hint">按空格续播并收起</span>';
    cardBody.appendChild(confirmBar);

    updateAnimeComposerButtons(anime);

    // 3. 本番最近手札列表
    const revsHost = document.createElement("div");
    revsHost.className = "list-col";
    revsHost.id = "animeReviewsHost";
    paintAnimeReviews(revsHost, anime, isFreshSubmit);
    cardBody.appendChild(revsHost);

    if (isFreshSubmit) {
      lastCelebratedSubmitSeq = Number(anime.lastSubmitSeq);
      showAnimeSubmitCelebration(anime);
    }
  }

  ipcRenderer.on("bm-host-hover", (_ev, data) => {
    if (dragging) return;
    const awake = Boolean(data && data.awake);
    if (!document.body.classList.contains("is-expanded")) {
      dockZone.classList.toggle("is-awake", awake);
    }
  });

  ipcRenderer.on("bm-host-retire", () => {
    document.body.classList.add("is-retiring");
  });

  ipcRenderer.on("bm-host-state", (_ev, next) => {
    const prevExpanded = state && state.runtime ? state.runtime.expanded : false;
    const prevMode = state && state.mode ? state.mode : "game";
    state = next;
    const mode = next.mode === "anime" ? "anime" : "game";
    const cap = next.capsule || {};
    const app = next.appearance || {};
    const rt = next.runtime || {};
    const g = next.game || {};
    const a = next.anime || null;

    document.body.classList.remove("is-retiring");
    document.body.dataset.mode = mode;
    document.title = mode === "anime" ? "看番侧边手札" : "游戏侧边手札";
    document.body.dataset.theme = app.theme || "follow";
    document.body.dataset.motionTier = app.motionLevel || "full";
    document.body.dataset.side = cap.dockSide === "left" ? "left" : "right";
    document.body.classList.toggle("is-dark", Boolean(app.isDark));
    document.body.classList.toggle("is-expanded", Boolean(rt.expanded));
    document.body.classList.toggle("is-preview", Boolean(rt.isPreview));
    document.body.classList.toggle("is-concealed", Boolean(next.concealed ?? rt.concealed));

    const footerHintEl = document.getElementById("sessionFooterHint");
    const footerSettingsBtn = document.getElementById("btnOpenCapsuleSettings");
    const dismissLblEl = document.getElementById("lblDismissSession");
    if (footerHintEl && footerSettingsBtn && dismissLblEl) {
      if (rt.isStudio) {
        footerHintEl.textContent = "手动伴看窗口 ·";
        footerSettingsBtn.textContent = "前往设置 ↗";
        dismissLblEl.textContent = "关闭手札";
      } else if (mode === "anime") {
        footerHintEl.textContent = "关闭后本次看番不再弹出 ·";
        footerSettingsBtn.textContent = "可在设置中永久关闭 ↗";
        dismissLblEl.textContent = "本次关闭";
      } else {
        footerHintEl.textContent = "关闭后本次游玩不再弹出 ·";
        footerSettingsBtn.textContent = "可在设置中永久关闭 ↗";
        dismissLblEl.textContent = "本次关闭";
      }
    }

    if (cap.taskbarPolicy && cap.taskbarPolicy !== "ask") {
      taskbarAskBanner.classList.remove("is-open");
    }

    const collapseIcon = document.querySelector("#btnCollapse svg");
    if (collapseIcon) {
      collapseIcon.style.transform = cap.dockSide === "left" ? "scaleX(-1)" : "none";
    }
    document.getElementById("btnPin").classList.toggle("is-on", Boolean(rt.pinned));

    document.documentElement.style.setProperty("--cap-idle-alpha", ((Number(cap.idleOpacity) || 0) / 100).toFixed(2));
    document.documentElement.style.setProperty("--cap-edge-gap", (Number(cap.edgeMargin) || 0) + "px");
    document.documentElement.style.setProperty("--cap-strip-w", (Number(cap.stripWidth) || 6) + "px");
    document.documentElement.style.setProperty("--cap-strip-h", (Number(cap.stripHeight) || 84) + "px");
    document.documentElement.style.setProperty("--cap-hue", String((mode === "anime" && a ? a.hue : g.hue) || 212));

    if (document.activeElement !== rngOpacity) {
      rngOpacity.value = String(cap.idleOpacity ?? 42);
      document.getElementById("valOpacity").textContent = Number(cap.idleOpacity) === 0 ? "全透明" : cap.idleOpacity + "%";
    }
    if (document.activeElement !== rngMargin) {
      rngMargin.value = String(cap.edgeMargin ?? 6);
      document.getElementById("valMargin").textContent = (cap.edgeMargin ?? 6) + "px";
    }
    if (document.activeElement !== rngStripW) {
      rngStripW.value = String(cap.stripWidth ?? 6);
      document.getElementById("valStripW").textContent = (cap.stripWidth ?? 6) + "px";
    }
    if (document.activeElement !== rngStripH) {
      rngStripH.value = String(cap.stripHeight ?? 84);
      document.getElementById("valStripH").textContent = (cap.stripHeight ?? 84) + "px";
    }

    // 4.5 秒看完微光确认条与完成反馈闪现
    const compPrompt = next.completionPrompt || null;
    const compFlash = String(next.completionFlashText || "").trim();
    dockZone.classList.toggle("is-completion-prompt", Boolean(compPrompt && !rt.expanded));
    dockZone.classList.toggle("is-completion-flash", Boolean(!compPrompt && compFlash && !rt.expanded));
    if (compPrompt) {
      setCoverNode(document.getElementById("compCover"), compPrompt.coverFileUrl || (a && a.coverFileUrl) || "", compPrompt.animeName || (a && a.title) || "");
      document.getElementById("compTitle").textContent = "第 " + compPrompt.episode + " 集已看完？";
      document.getElementById("compSub").textContent = compPrompt.animeName ? "《" + compPrompt.animeName + "》" : "";
    }
    if (compFlash) {
      completionFlash.textContent = compFlash;
    }

    if (mode === "anime" && a) {
      const epPad = "EP" + String(a.episode || 1).padStart(2, "0");
      setCoverNode(document.getElementById("pillCover"), a.coverFileUrl, a.title);
      setCoverNode(document.getElementById("headCover"), a.coverFileUrl, a.title);
      document.getElementById("pillTitle").textContent = a.title || "看番手札";
      const subText =
        next.greetingText ||
        (a.precision === "exact_ms" && a.formattedTime
          ? epPad + " · " + a.formattedTime + (a.playState === "paused" ? " 已暂停" : "")
          : epPad + " · 点击记手札");
      document.getElementById("pillSub").textContent = subText;
      document.getElementById("headTitle").textContent = a.title || "看番手札";
      document.getElementById("animeEpVal").textContent = epPad;

      btnAnimeSyncTime.style.display = a.precision === "exact_ms" ? "inline-flex" : "none";
      animePauseTag.classList.toggle("is-on", Boolean(a.pausedByPlugin));

      if (a.precision === "episode_only") {
        animeTierBHint.textContent = "已识别第 " + a.episode + " 集 · 当前播放器暂不支持自动读取秒数，可手动输入时间码";
        animeTierBHint.classList.add("is-on");
        inpAnimeTime.placeholder = "如 1422";
      } else {
        animeTierBHint.classList.remove("is-on");
        inpAnimeTime.placeholder = a.formattedTime || "14:22";
      }

      if (document.activeElement !== inpAnimeTime) {
        if (a.manualTimecode) {
          inpAnimeTime.value = a.manualTimecode;
        } else if (a.precision === "exact_ms" && a.formattedTime) {
          inpAnimeTime.value = a.formattedTime;
        } else {
          inpAnimeTime.value = "";
        }
      }

      if (prevMode !== "anime") {
        cardBody.dataset.renderMode = "";
      }
      renderAnimeBody(true);

      if (next.focusAnimeInput && rt.expanded) {
        const ta = document.getElementById("animeDraftInput");
        if (ta) {
          requestKeyboardFocus(true);
          setTimeout(() => { try { ta.focus(); } catch (_) {} }, 60);
        }
      }
    } else {
      animeTierBHint.classList.remove("is-on");
      setCoverNode(document.getElementById("pillCover"), g.coverFileUrl, g.title);
      setCoverNode(document.getElementById("headCover"), g.coverFileUrl, g.title);
      document.getElementById("pillTitle").textContent = g.title || "游戏手札";
      document.getElementById("pillSub").textContent = next.greetingText || (g.currentProgress ? "进度：" + g.currentProgress : "点击展开手札");
      document.getElementById("headTitle").textContent = g.title || "游戏手札";

      if (document.activeElement !== selStatus) selStatus.value = g.status || "在玩";
      if (document.activeElement !== inpProgress) inpProgress.value = g.currentProgress || "";
      if (document.activeElement !== inpHours) inpHours.value = String(g.playHours ?? 0);
      if (document.activeElement !== inpScore) inpScore.value = g.score !== "" && g.score !== undefined ? String(g.score) : "";

      if (g.activeTab && !prevExpanded && rt.expanded) {
        activeTab = g.activeTab;
      }

      const ta = document.getElementById("noteDraftInput");
      if (ta && document.activeElement !== ta && ta.value !== (g.draft || "")) {
        ta.value = g.draft || "";
      }

      if (prevMode !== "game") {
        cardBody.dataset.renderMode = "game";
      }
      renderBody(true);
    }

    if (next.greetOnArrive) {
      dockZone.classList.add("is-greeting");
      clearTimeout(greetingTimer);
      greetingTimer = setTimeout(() => {
        dockZone.classList.remove("is-greeting");
      }, 2200);
    }

    if (!rt.expanded && prevExpanded) {
      setMousePassThrough(true);
    }
  });

  send("capsule-ready");
</script>
</body>
</html>`;

/* ==================== 悬浮窗创建、消息总线与数据写回 ==================== */

async function persistCapsuleGameMutation(plugin, game) {
  if (!plugin || !game || game.id === "__preview_placeholder__") return;
  try {
    const mh = require("./multi-hall-archive-service.js");
    if (typeof mh.syncGameMarkdownNote === "function") {
      await mh.syncGameMarkdownNote(plugin, game);
    }
  } catch (_) {}
  try {
    await plugin.saveSettings();
  } catch (_) {}
}

function reassertCapsuleTopmost(rt) {
  if (!rt || !rt.win || rt.win.isDestroyed() || rt.retiring) return;
  try {
    rt.win.setAlwaysOnTop(true, "screen-saver");
    if (typeof rt.win.moveTop === "function") rt.win.moveTop();
    if (typeof rt.win.setVisibleOnAllWorkspaces === "function") {
      rt.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
  } catch (_) {}
}

function setHostMousePassThrough(rt, ignore) {
  if (!rt || !rt.win || rt.win.isDestroyed()) return;
  const wantIgnore = Boolean(ignore);
  if (rt.hostPassThrough === wantIgnore) return;
  rt.hostPassThrough = wantIgnore;
  try {
    if (wantIgnore) {
      rt.win.setIgnoreMouseEvents(true, { forward: true });
    } else {
      rt.win.setIgnoreMouseEvents(false);
    }
  } catch (_) {}
}

function markGreetingActive(rt, durationMs = 2300) {
  if (!rt) return;
  rt.greetingActive = true;
  if (rt.greetingClearTimer) clearTimeout(rt.greetingClearTimer);
  rt.greetingClearTimer = setTimeout(() => {
    rt.greetingActive = false;
    rt.greetingClearTimer = null;
  }, durationMs);
}

function readNativeHwndValue(win) {
  if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== "function") return 0;
  try {
    const buf = win.getNativeWindowHandle();
    if (!buf || !buf.length) return 0;
    if (buf.length >= 8 && typeof buf.readBigUInt64LE === "function") {
      return Number(buf.readBigUInt64LE(0));
    }
    if (buf.length >= 4 && typeof buf.readUInt32LE === "function") {
      return Number(buf.readUInt32LE(0));
    }
  } catch (_) {}
  return 0;
}

async function locateGameWindowAndAssertTop(plugin, game) {
  if (!plugin || typeof process === "undefined" || process.platform !== "win32") return;
  const rt = plugin._bmGameCapsuleRuntime;
  if (!rt || !rt.win || rt.win.isDestroyed() || rt.retiring) return;
  const remote = getElectronRemote();
  if (!remote) return;

  const targetGame = game || findGameForCapsule(plugin, rt.activeGameId);
  const exeSet = targetGame ? collectCandidateExesForGame(plugin, targetGame) : new Set();
  const procBaseNames = Array.from(exeSet)
    .map((x) => String(x || "").replace(/\.exe$/i, "").replace(/['"]/g, "").trim())
    .filter(Boolean)
    .slice(0, 16);

  const capHwnd = readNativeHwndValue(rt.win);
  const namesPsLiteral = procBaseNames.length
    ? `@(${procBaseNames.map((n) => `'${n}'`).join(",")})`
    : `@()`;

  const res = await runPowerShellHidden(
    `${WIN32_GAME_WIN_PS}\n[BmGameWinHelper]::InspectAndRaise(${capHwnd}, [string[]]${namesPsLiteral})`
  );
  if (!res.ok || !res.stdout || res.stdout === "NONE") return;
  if (!rt.win || rt.win.isDestroyed() || rt.retiring) return;

  const parts = res.stdout.split(/\r?\n/).pop().trim().split(",");
  if (parts.length < 4) return;
  const left = Number(parts[0]);
  const top = Number(parts[1]);
  const right = Number(parts[2]);
  const bottom = Number(parts[3]);
  if (![left, top, right, bottom].every(Number.isFinite)) return;
  if (right - left < 480 || bottom - top < 320) return;

  const physCenter = {
    x: Math.round((left + right) / 2),
    y: Math.round((top + bottom) / 2)
  };
  let dipCenter = physCenter;
  try {
    if (typeof remote.screen.screenToDipPoint === "function") {
      dipCenter = remote.screen.screenToDipPoint(physCenter);
    }
  } catch (_) {}

  const gameDisp = remote.screen.getDisplayNearestPoint(dipCenter);
  if (!gameDisp) return;

  if (!rt.userDraggedThisSession && rt.activeSource !== "preview" && !rt.dragging) {
    try {
      const curBounds = rt.win.getBounds();
      const curDisp = remote.screen.getDisplayNearestPoint({
        x: Math.round(curBounds.x + curBounds.width / 2),
        y: Math.round(curBounds.y + curBounds.height / 2)
      });
      if (curDisp && curDisp.id !== gameDisp.id) {
        const cfg = ensureGameCapsuleSettings(plugin);
        const nextRect = computeDockedWindowRect(gameDisp, cfg);
        rt.win.setBounds(nextRect);
        markGreetingActive(rt, 2400);
        broadcastToCapsuleWindow(plugin, {
          greetOnArrive: true,
          greetingText: "已跟随至游戏屏幕边缘"
        });
      }
    } catch (_) {}
  }

  if (!rt.focusOwnedNow) {
    reassertCapsuleTopmost(rt);
  }
}

function clearZOrderBurstTimers(rt) {
  if (!rt || !Array.isArray(rt.zOrderBurstTimers)) return;
  for (const tid of rt.zOrderBurstTimers) {
    clearTimeout(tid);
  }
  rt.zOrderBurstTimers = [];
}

function schedulePostLaunchWindowChecks(plugin, game) {
  const rt = getRuntime(plugin);
  clearZOrderBurstTimers(rt);

  for (const delayMs of [420, 1250, 2500, 4400, 7200]) {
    const tid = setTimeout(() => {
      if (!rt.win || rt.win.isDestroyed() || rt.retiring) return;
      if (!rt.focusOwnedNow && !rt.dragging) {
        reassertCapsuleTopmost(rt);
      }
    }, delayMs);
    rt.zOrderBurstTimers.push(tid);
  }

  if (rt.activeSource !== "preview" && typeof process !== "undefined" && process.platform === "win32") {
    for (const delayMs of [1800, 4900, 9200]) {
      const tid = setTimeout(() => {
        locateGameWindowAndAssertTop(plugin, game);
      }, delayMs);
      rt.zOrderBurstTimers.push(tid);
    }
  }
}

function startOverlayWatchers(plugin) {
  const rt = getRuntime(plugin);
  if (rt.cursorTimer) return;
  rt.lastZOrderTickMs = Date.now();

  rt.cursorTimer = setInterval(() => {
    if (!rt.win || rt.win.isDestroyed()) {
      stopOverlayWatchers(rt);
      return;
    }
    if (!rt.winReady || rt.concealed || rt.retiring) return;

    const now = Date.now();
    if (now - rt.lastZOrderTickMs >= 2200) {
      rt.lastZOrderTickMs = now;
      if (!rt.focusOwnedNow && !rt.dragging) {
        reassertCapsuleTopmost(rt);
      }
    }

    if (rt.dragging) {
      setHostMousePassThrough(rt, false);
      return;
    }

    const remote = getElectronRemote();
    if (!remote) return;
    let cur = null;
    let wb = null;
    try {
      cur = remote.screen.getCursorScreenPoint();
      wb = rt.win.getBounds();
    } catch (_) {
      return;
    }
    if (!cur || !wb) return;

    const cfg = ensureGameCapsuleSettings(plugin);
    if (rt.expanded) {
      const hitCard =
        cur.x >= wb.x + 4 &&
        cur.x <= wb.x + wb.width - 4 &&
        cur.y >= wb.y + 8 &&
        cur.y <= wb.y + wb.height - 8;
      setHostMousePassThrough(rt, !hitCard);
      return;
    }

    const midY = wb.y + wb.height / 2;
    const compShowing = Boolean(rt.completionPrompt || rt.completionFlashText);
    const pillShowing = Boolean(rt.hoverAwake || rt.greetingActive);
    const zoneW = compShowing
      ? Math.min(wb.width, 454 + cfg.edgeMargin)
      : pillShowing
      ? Math.min(wb.width, 278 + cfg.edgeMargin)
      : Math.max(28, cfg.stripWidth + cfg.edgeMargin + 24);
    const zoneH = compShowing
      ? Math.max(cfg.stripHeight + 56, 98)
      : pillShowing
      ? Math.max(cfg.stripHeight + 46, 72)
      : cfg.stripHeight + 44;

    const x0 = cfg.dockSide === "left" ? wb.x - 8 : wb.x + wb.width - zoneW;
    const x1 = cfg.dockSide === "left" ? wb.x + zoneW : wb.x + wb.width + 8;
    const y0 = midY - zoneH / 2;
    const y1 = midY + zoneH / 2;

    const near = cur.x >= x0 && cur.x <= x1 && cur.y >= y0 && cur.y <= y1;
    setHostMousePassThrough(rt, !near);
    if (rt.hoverAwake !== near) {
      rt.hoverAwake = near;
      try {
        rt.win.webContents.send("bm-host-hover", { awake: near });
      } catch (_) {}
    }
  }, 90);
}

function stopOverlayWatchers(rt) {
  if (!rt) return;
  if (rt.cursorTimer) {
    clearInterval(rt.cursorTimer);
    rt.cursorTimer = null;
  }
  if (rt.greetingClearTimer) {
    clearTimeout(rt.greetingClearTimer);
    rt.greetingClearTimer = null;
  }
  if (rt.completionPromptTimer) {
    clearTimeout(rt.completionPromptTimer);
    rt.completionPromptTimer = null;
  }
  if (rt.completionFlashTimer) {
    clearTimeout(rt.completionFlashTimer);
    rt.completionFlashTimer = null;
  }
  clearZOrderBurstTimers(rt);
}

function clearCompletionPromptState(plugin, rt, broadcast = true) {
  if (!rt) return;
  if (rt.completionPromptTimer) {
    clearTimeout(rt.completionPromptTimer);
    rt.completionPromptTimer = null;
  }
  rt.completionPrompt = null;
  rt.completionPromptHovered = false;
  if (broadcast && plugin) {
    broadcastToCapsuleWindow(plugin);
  }
}

function scheduleCompletionPromptDismiss(plugin, rt, delayMs = 4500) {
  if (!rt) return;
  if (rt.completionPromptTimer) {
    clearTimeout(rt.completionPromptTimer);
    rt.completionPromptTimer = null;
  }
  rt.completionPromptTimer = setTimeout(() => {
    rt.completionPromptTimer = null;
    if (rt.completionPromptHovered) return;
    clearCompletionPromptState(plugin, rt, true);
  }, Math.max(1200, Number(delayMs) || 4500));
}

function handleCapsuleIpcMessage(plugin, msg) {
  if (!plugin || !msg || typeof msg !== "object") return;
  const rt = getRuntime(plugin);
  const cfg = ensureGameCapsuleSettings(plugin);
  const remote = getElectronRemote();
  if (!remote) return;

  if (msg.type === "capsule-ready") {
    rt.winReady = true;
    if (rt.pendingSyncPayload) {
      const pending = rt.pendingSyncPayload;
      rt.pendingSyncPayload = null;
      try {
        rt.win.webContents.send("bm-host-state", pending);
      } catch (_) {}
    } else {
      broadcastToCapsuleWindow(plugin);
    }
    return;
  }

  if (msg.type === "set-ignore-mouse") {
    setHostMousePassThrough(rt, Boolean(msg.ignore));
    return;
  }

  if (msg.type === "set-focusable") {
    if (rt.win && !rt.win.isDestroyed()) {
      const want = Boolean(msg.focusable);
      rt.focusOwnedNow = want;
      if (want) {
        (async () => {
          await applyTempTaskbarAutoHideIfPermitted(plugin);
          if (!rt.win || rt.win.isDestroyed()) return;
          try {
            rt.win.setFocusable(true);
            reassertCapsuleTopmost(rt);
            rt.win.focus();
          } catch (_) {}
        })();
      } else {
        try {
          rt.win.blur();
          rt.win.setFocusable(false);
          reassertCapsuleTopmost(rt);
        } catch (_) {}
        if (!rt.expanded) {
          restoreTempTaskbarAutoHide(plugin);
        }
      }
    }
    return;
  }

  if (msg.type === "set-expanded") {
    rt.expanded = Boolean(msg.expanded);
    if (!rt.expanded && rt.win && !rt.win.isDestroyed()) {
      rt.focusOwnedNow = false;
      try {
        rt.win.blur();
        rt.win.setFocusable(false);
        setHostMousePassThrough(rt, true);
        reassertCapsuleTopmost(rt);
      } catch (_) {}
      restoreTempTaskbarAutoHide(plugin);
      if (rt.mode === "anime" && rt.pausedByPlugin) {
        rt.pausedByPlugin = false;
        try {
          const companion = require("./media-companion-core.js");
          companion.resumeActiveCompanionPlayerIfPausedByPlugin(plugin).catch(() => {});
        } catch (_) {}
      }
    } else if (rt.expanded) {
      clearCompletionPromptState(plugin, rt, false);
      setHostMousePassThrough(rt, false);
      reassertCapsuleTopmost(rt);
      applyTempTaskbarAutoHideIfPermitted(plugin);
      if (rt.mode === "anime") {
        // 展开看番手札瞬间同步准备键盘焦点，支持纯键盘直接打字/截帧/切动图/按空格续播收起
        if (rt.win && !rt.win.isDestroyed()) {
          rt.focusOwnedNow = true;
          try {
            rt.win.setFocusable(true);
            reassertCapsuleTopmost(rt);
            rt.win.focus();
          } catch (_) {}
        }
        try {
          const companion = require("./media-companion-core.js");
          companion.pauseActiveCompanionPlayer(plugin).then((res) => {
            if (res && res.ok) {
              rt.pausedByPlugin = true;
              broadcastToCapsuleWindow(plugin);
            }
          }).catch(() => {});
        } catch (_) {}
      }
    }
    broadcastToCapsuleWindow(plugin, rt.expanded && rt.mode === "anime" ? { focusAnimeInput: true } : {});
    return;
  }

  if (msg.type === "anime-space-resume-collapse") {
    rt.expanded = false;
    rt.focusOwnedNow = false;
    if (rt.win && !rt.win.isDestroyed()) {
      try {
        rt.win.blur();
        rt.win.setFocusable(false);
        setHostMousePassThrough(rt, true);
        reassertCapsuleTopmost(rt);
      } catch (_) {}
    }
    restoreTempTaskbarAutoHide(plugin);
    if (rt.mode === "anime") {
      rt.pausedByPlugin = false;
      try {
        const companion = require("./media-companion-core.js");
        if (typeof companion.resumeActiveCompanionPlayer === "function") {
          companion.resumeActiveCompanionPlayer(plugin, { forceIfPaused: true }).catch(() => {});
        } else {
          companion.resumeActiveCompanionPlayerIfPausedByPlugin(plugin).catch(() => {});
        }
      } catch (_) {}
    }
    broadcastToCapsuleWindow(plugin);
    return;
  }

  if (msg.type === "completion-hover-change") {
    rt.completionPromptHovered = Boolean(msg.hovered);
    if (rt.completionPrompt) {
      if (rt.completionPromptHovered) {
        if (rt.completionPromptTimer) {
          clearTimeout(rt.completionPromptTimer);
          rt.completionPromptTimer = null;
        }
      } else {
        scheduleCompletionPromptDismiss(plugin, rt, 1400);
      }
    }
    return;
  }

  if (msg.type === "anime-open-note-from-prompt") {
    clearCompletionPromptState(plugin, rt, false);
    rt.expanded = true;
    setHostMousePassThrough(rt, false);
    reassertCapsuleTopmost(rt);
    applyTempTaskbarAutoHideIfPermitted(plugin);
    try {
      const companion = require("./media-companion-core.js");
      companion.pauseActiveCompanionPlayer(plugin).then((res) => {
        if (res && res.ok) {
          rt.pausedByPlugin = true;
          broadcastToCapsuleWindow(plugin);
        }
      }).catch(() => {});
    } catch (_) {}
    broadcastToCapsuleWindow(plugin, { focusAnimeInput: true });
    return;
  }

  if (msg.type === "anime-mark-watched") {
    const promptInfo = rt.completionPrompt;
    const act = rt.activeAnime;
    const targetItem = (promptInfo && promptInfo.item) || (act && act.item) || null;
    const targetEp = Math.max(1, parseInt((promptInfo && promptInfo.episode) || (act && act.episode) || 1, 10));
    clearCompletionPromptState(plugin, rt, false);

    (async () => {
      if (targetItem) {
        try {
          const companion = require("./media-companion-core.js");
          await companion.markCompanionEpisodeWatched(plugin, targetItem, targetEp, { showUndoNotice: false });
        } catch (_) {}
      }
      if (!msg.fromExpanded) {
        rt.completionFlashText = `✓ 已记为看完第 ${targetEp} 集`;
        if (rt.completionFlashTimer) clearTimeout(rt.completionFlashTimer);
        rt.completionFlashTimer = setTimeout(() => {
          rt.completionFlashTimer = null;
          rt.completionFlashText = "";
          broadcastToCapsuleWindow(plugin);
        }, 1900);
      } else if (Notice && targetItem) {
        new Notice(`已将《${targetItem.name}》第 ${targetEp} 集记为已看`, 2800);
      }
      broadcastToCapsuleWindow(plugin);
    })();
    return;
  }

  if (msg.type === "anime-step-ep") {
    if (!rt.activeAnime) return;
    const delta = Number(msg.delta) > 0 ? 1 : -1;
    const nextEp = Math.max(1, (parseInt(rt.activeAnime.episode, 10) || 1) + delta);
    rt.activeAnime.episode = nextEp;
    rt.animeCaptureHint = "";
    try {
      const reviewSvc = require("./review-studio-service.js");
      const m = reviewSvc.findLocalEpisodeVideoFile(rt.activeAnime.item, nextEp, plugin);
      if (m && m.found && m.videoFile) {
        rt.activeAnime.videoPath = m.videoFile;
        const companion = require("./media-companion-core.js");
        companion.getNearbySubtitlesForAnime(plugin, m.videoFile, 0).then((subs) => {
          if (rt.activeAnime && rt.activeAnime.episode === nextEp) {
            rt.activeAnime.subtitles = subs;
            broadcastToCapsuleWindow(plugin);
          }
        }).catch(() => {});
      }
    } catch (_) {}
    broadcastToCapsuleWindow(plugin);
    return;
  }

  if (msg.type === "anime-time-input") {
    const key = (rt.activeAnime && rt.activeAnime.animeKey) || "__preview_anime__";
    rt.animeTimeInputByKey[key] = String(msg.value || "");
    return;
  }

  if (msg.type === "anime-sync-time") {
    const key = (rt.activeAnime && rt.activeAnime.animeKey) || "__preview_anime__";
    rt.animeTimeInputByKey[key] = "";
    broadcastToCapsuleWindow(plugin);
    return;
  }

  if (msg.type === "anime-draft-input") {
    const key = (rt.activeAnime && rt.activeAnime.animeKey) || "__preview_anime__";
    rt.animeDraftByKey[key] = String(msg.text || "");
    return;
  }

  if (msg.type === "anime-remove-image") {
    const key = (rt.activeAnime && rt.activeAnime.animeKey) || "__preview_anime__";
    const list = Array.isArray(rt.animeStagedImagesByKey[key]) ? rt.animeStagedImagesByKey[key] : [];
    const idx = parseInt(msg.index, 10);
    if (idx >= 0 && idx < list.length) {
      list.splice(idx, 1);
      rt.animeStagedImagesByKey[key] = list;
      broadcastToCapsuleWindow(plugin);
    }
    return;
  }

  if (msg.type === "anime-capture-frame") {
    const act = rt.activeAnime;
    const key = (act && act.animeKey) || "__preview_anime__";
    if (!act || !act.item || key === "__preview_anime__") {
      rt.animeCaptureHint = "预览模式下暂不截取真实视频帧，请使用 Ctrl+V 粘贴任意截图体验";
      broadcastToCapsuleWindow(plugin);
      return;
    }
    if (rt.animeFrameBusy) return;
    rt.animeFrameBusy = true;
    rt.animeCaptureHint = "";
    broadcastToCapsuleWindow(plugin);
    const parsedSec = msg.timecode ? noteUtils.parseTimestampToSeconds(msg.timecode) : null;
    const targetSec = parsedSec !== null ? parsedSec : (Number(act.positionSec) || 0);
    (async () => {
      try {
        const companion = require("./media-companion-core.js");
        const capRes = await companion.captureCleanAnimeFrame(plugin, {
          item: act.item,
          episode: act.episode,
          videoPath: act.videoPath,
          ipcPath: act.ipcPath,
          positionSec: targetSec
        });
        if (capRes && capRes.ok) {
          rt.animeCaptureHint = "";
          if (!Array.isArray(rt.animeStagedImagesByKey[key])) rt.animeStagedImagesByKey[key] = [];
          rt.animeStagedImagesByKey[key].push({
            path: capRes.path,
            resourceUrl: capRes.resourceUrl,
            fileUrl: capRes.fileUrl,
            isAnimatedClip: false
          });
        } else {
          rt.animeCaptureHint = (capRes && capRes.hint) || "未检测到 FFmpeg 或 MPV，请直接使用 Ctrl+V 粘贴截图";
        }
      } catch (err) {
        rt.animeCaptureHint = `截帧失败（可直接使用 Ctrl+V 粘贴截图）：${err?.message || ""}`;
      } finally {
        rt.animeFrameBusy = false;
      }
      broadcastToCapsuleWindow(plugin);
    })();
    return;
  }

  if (msg.type === "anime-capture-clip") {
    const act = rt.activeAnime;
    const key = (act && act.animeKey) || "__preview_anime__";
    if (!act || !act.item || key === "__preview_anime__") {
      rt.animeCaptureHint = "预览模式下暂不执行真实视频回溯切片；实际播放本地视频时按一键即可切取过去几秒为动态 WebP / GIF / MP4";
      broadcastToCapsuleWindow(plugin);
      return;
    }
    if (rt.animeClipBusy) return;
    const parsedSec = msg.timecode ? noteUtils.parseTimestampToSeconds(msg.timecode) : null;
    const liveSec = act.precision === "exact_ms" && Number.isFinite(Number(act.positionSec)) ? Number(act.positionSec) : null;
    const targetSec = parsedSec !== null ? parsedSec : liveSec;
    rt.animeClipBusy = true;
    rt.animeCaptureHint = "正在从原片回溯切取动态片段（不截暂停帧）…";
    broadcastToCapsuleWindow(plugin);
    (async () => {
      try {
        const companion = require("./media-companion-core.js");
        const clipRes = await companion.captureRetroactiveAnimeClip(plugin, {
          item: act.item,
          episode: act.episode,
          videoPath: act.videoPath,
          positionSec: targetSec,
          videoDurationSec: act.durationSec || 0
        });
        if (clipRes && clipRes.ok) {
          const kb = Math.max(1, Math.round((Number(clipRes.bytes) || 0) / 1024));
          const fmtTag = String(clipRes.format || "webp").toUpperCase();
          rt.animeCaptureHint = `已回溯切取 ${clipRes.durationSec}s ${fmtTag} 片段（${kb} KB），可继续补充文字后直接回车记入`;
          if (!Array.isArray(rt.animeStagedImagesByKey[key])) rt.animeStagedImagesByKey[key] = [];
          rt.animeStagedImagesByKey[key].push({
            path: clipRes.path,
            resourceUrl: clipRes.resourceUrl,
            fileUrl: clipRes.fileUrl,
            isAnimatedClip: true
          });
        } else {
          rt.animeCaptureHint = (clipRes && clipRes.hint) || "动态片段截取失败，请检查 FFmpeg 与视频时间码";
        }
      } catch (err) {
        rt.animeCaptureHint = `动态片段截取失败：${err?.message || ""}`;
      } finally {
        rt.animeClipBusy = false;
      }
      broadcastToCapsuleWindow(plugin);
    })();
    return;
  }

  if (msg.type === "anime-paste-image") {
    const act = rt.activeAnime;
    const key = (act && act.animeKey) || "__preview_anime__";
    const b64 = String(msg.base64 || "");
    if (!b64) return;
    if (!act || !act.item || key === "__preview_anime__") {
      if (!Array.isArray(rt.animeStagedImagesByKey[key])) rt.animeStagedImagesByKey[key] = [];
      rt.animeStagedImagesByKey[key].push({
        path: "preview-paste.png",
        resourceUrl: `data:${msg.mime || "image/png"};base64,${b64}`,
        fileUrl: `data:${msg.mime || "image/png"};base64,${b64}`
      });
      rt.animeCaptureHint = "";
      broadcastToCapsuleWindow(plugin);
      return;
    }
    (async () => {
      try {
        const buf = Buffer.from(b64, "base64");
        const mime = String(msg.mime || "").toLowerCase();
        const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
        const scopeCode = `EP${String(act.episode || 1).padStart(2, "0")}`;
        const companion = require("./media-companion-core.js");
        const saved = await companion.saveBufferAsReviewImageToVault(plugin, act.item, buf, ext, scopeCode);
        if (!Array.isArray(rt.animeStagedImagesByKey[key])) rt.animeStagedImagesByKey[key] = [];
        rt.animeStagedImagesByKey[key].push({
          path: saved.path,
          resourceUrl: saved.resourceUrl,
          fileUrl: saved.fileUrl
        });
        rt.animeCaptureHint = "";
      } catch (err) {
        rt.animeCaptureHint = `保存粘贴截图失败：${err?.message || ""}`;
      }
      broadcastToCapsuleWindow(plugin);
    })();
    return;
  }

  if (msg.type === "anime-add-review") {
    const act = rt.activeAnime;
    const key = (act && act.animeKey) || "__preview_anime__";
    let bodyText = String(msg.text || "").trim();
    let finalTs = noteUtils.normalizeTimestampInput(msg.timecode || rt.animeTimeInputByKey[key] || "");
    if (!finalTs && act && act.precision === "exact_ms" && Number.isFinite(Number(act.positionSec))) {
      finalTs = noteUtils.formatSecondsToTimestamp(act.positionSec, false);
    }
    if (!finalTs && bodyText) {
      const ext = noteUtils.extractLeadingTimestampFromText(bodyText);
      if (ext && ext.timestamp) {
        finalTs = ext.timestamp;
        bodyText = ext.cleanText;
      }
    }
    const stagedImgs = Array.isArray(rt.animeStagedImagesByKey[key]) ? rt.animeStagedImagesByKey[key].slice() : [];
    if (!bodyText && stagedImgs.length === 0) return;

    const epNum = Math.max(1, parseInt((act && act.episode) || 1, 10));
    const scopeCode = `EP${String(epNum).padStart(2, "0")}`;
    const todayStr = new Date().toISOString().slice(0, 10);
    const entry = noteUtils.normalizeReviewEntry(
      {
        type: "quip",
        scopeCode,
        timestamp: finalTs,
        title: "",
        date: todayStr,
        text: bodyText,
        images: stagedImgs.map((im, idx) => ({ path: im.path, isCover: idx === 0, noCover: false })),
        coverImage: stagedImgs[0] ? stagedImgs[0].path : ""
      },
      act && act.item && Array.isArray(act.item.reviews) ? act.item.reviews.length : 0
    );

    rt.animeDraftByKey[key] = "";
    rt.animeStagedImagesByKey[key] = [];
    rt.animeCaptureHint = "";
    rt.animeLastSubmitSeq = (Number(rt.animeLastSubmitSeq) || 0) + 1;
    rt.animeLastSubmitSummary = finalTs ? `${scopeCode} · ${finalTs}` : scopeCode;

    (async () => {
      if (act && act.item && act.item.file) {
        try {
          const reviewSvc = require("./review-studio-service.js");
          const nextReviews = [...(Array.isArray(act.item.reviews) ? act.item.reviews : []), entry];
          await reviewSvc.saveAnimeReviewsToNote(
            plugin,
            act.item,
            nextReviews,
            `已从侧边胶囊记入《${act.item.name}》${scopeCode}手札`
          );
          if (plugin._activeReviewStudioModal && plugin._activeReviewStudioModal.item === act.item) {
            plugin._activeReviewStudioModal.render({ focusComposerText: false });
          }
        } catch (_) {}
      } else {
        // 预览模式同样实时插入展示，方便用户直接体验确认动效与空格收起节奏
        const curPreview = Array.isArray(rt.previewAnimeReviews) ? rt.previewAnimeReviews.slice() : [
          {
            id: "sample-rev-1",
            scopeCode: "EP03",
            scopeDisplay: "第03话",
            timestamp: "08:45",
            typeLabel: "吐槽",
            text: "这段推轨配弦乐太克制了，情绪刚好顶上来。",
            coverPath: "",
            coverFileUrl: ""
          }
        ];
        curPreview.unshift({
          id: `preview-${Date.now()}`,
          scopeCode,
          scopeDisplay: `第${String(epNum).padStart(2, "0")}话`,
          timestamp: finalTs,
          typeLabel: "吐槽",
          text: bodyText,
          coverPath: stagedImgs[0] ? stagedImgs[0].path : "",
          coverFileUrl: stagedImgs[0] ? (stagedImgs[0].fileUrl || stagedImgs[0].resourceUrl || "") : ""
        });
        rt.previewAnimeReviews = curPreview.slice(0, 12);
      }
      // 提交后保持暂停态以便确认记录或连写第二条；用户轻按空格、按 Esc 或收起手札时立即恢复视频播放
      broadcastToCapsuleWindow(plugin);
    })();
    return;
  }

  if (msg.type === "anime-delete-review") {
    const act = rt.activeAnime;
    if (!act || !act.item || !act.item.file || !msg.id) return;
    (async () => {
      try {
        const reviewSvc = require("./review-studio-service.js");
        const nextReviews = (Array.isArray(act.item.reviews) ? act.item.reviews : []).filter((r) => r && r.id !== msg.id);
        await reviewSvc.saveAnimeReviewsToNote(plugin, act.item, nextReviews, "");
      } catch (_) {}
      broadcastToCapsuleWindow(plugin);
    })();
    return;
  }

  if (msg.type === "anime-seek-review") {
    const act = rt.activeAnime;
    if (!act || !act.item) return;
    const epNum = Math.max(1, parseInt(msg.episode || act.episode || 1, 10));
    const ts = String(msg.timestamp || "").trim();
    const sec = noteUtils.parseTimestampToSeconds(ts);
    (async () => {
      try {
        const companion = require("./media-companion-core.js");
        if (epNum === act.episode && sec !== null && act.precision === "exact_ms") {
          const okSeek = await companion.seekActiveCompanionPlayer(plugin, sec);
          if (okSeek && okSeek.ok) return;
        }
        const reviewSvc = require("./review-studio-service.js");
        await reviewSvc.launchVideoAtEpisodeAndTimestamp(plugin, act.item, { episode: epNum, timestamp: ts });
      } catch (_) {}
    })();
    return;
  }

  if (msg.type === "set-pinned") {
    rt.pinned = Boolean(msg.pinned);
    broadcastToCapsuleWindow(plugin);
    return;
  }

  if (msg.type === "close-preview") {
    retireCapsuleWindowSmoothly(plugin);
    return;
  }

  if (msg.type === "dismiss-session") {
    const src = String(rt.activeSource || "");
    const curMode = rt.mode === "anime" ? "anime" : "game";
    if (curMode === "anime") {
      clearCompletionPromptState(plugin, rt, false);
      if (rt.pausedByPlugin) {
        rt.pausedByPlugin = false;
        try {
          const companion = require("./media-companion-core.js");
          companion.resumeActiveCompanionPlayerIfPausedByPlugin(plugin).catch(() => {});
        } catch (_) {}
      }
      if (src !== "preview" && src !== "studio") {
        rt.dismissedAnimeSession = true;
        if (Notice) {
          new Notice("已关闭本次看番侧边手札，下次播放动画时会自动恢复（可在插件设置中永久关闭）", 3800);
        }
      }
    } else if (src !== "preview") {
      if (rt.activeGameId) {
        if (!(rt.dismissedGameIds instanceof Set)) rt.dismissedGameIds = new Set();
        rt.dismissedGameIds.add(rt.activeGameId);
      }
      if (Notice) {
        new Notice("已关闭本次游戏侧边手札，不影响时长记录；下次启动游戏时会自动恢复（可在插件设置中永久关闭）", 4000);
      }
    }
    retireCapsuleWindowSmoothly(plugin);
    return;
  }

  if (msg.type === "open-capsule-settings") {
    const isAnimeMode = rt.mode === "anime";
    const src = String(rt.activeSource || "");
    if (rt.pausedByPlugin && isAnimeMode) {
      rt.pausedByPlugin = false;
      try {
        const companion = require("./media-companion-core.js");
        companion.resumeActiveCompanionPlayerIfPausedByPlugin(plugin).catch(() => {});
      } catch (_) {}
    }
    if (src === "preview" || src === "studio") {
      retireCapsuleWindowSmoothly(plugin);
    } else if (rt.win && !rt.win.isDestroyed()) {
      rt.expanded = false;
      rt.focusOwnedNow = false;
      try {
        rt.win.blur();
        rt.win.setFocusable(false);
        setHostMousePassThrough(rt, true);
      } catch (_) {}
      restoreTempTaskbarAutoHide(plugin);
      broadcastToCapsuleWindow(plugin);
    }
    if (typeof plugin.openPluginSettingsAtTarget === "function") {
      plugin.openPluginSettingsAtTarget(
        isAnimeMode ? "anime-companion" : "game-capsule",
        isAnimeMode ? "看番侧边胶囊" : "桌面侧边手札胶囊"
      );
    } else if (plugin?.app?.setting) {
      try {
        plugin.app.setting.open?.();
        plugin.app.setting.openTabById?.(plugin.manifest?.id || "bangumi-manager");
      } catch (_) {}
    }
    return;
  }

  if (msg.type === "drag-start") {
    if (!rt.win || rt.win.isDestroyed()) return;
    if (rt.snapAnimTimer) {
      clearInterval(rt.snapAnimTimer);
      rt.snapAnimTimer = null;
    }
    rt.dragging = true;
    setHostMousePassThrough(rt, false);
    rt.dragBaseCursor = remote.screen.getCursorScreenPoint();
    rt.dragBaseWinPos = rt.win.getPosition();
    return;
  }

  if (msg.type === "drag-move") {
    if (!rt.win || rt.win.isDestroyed() || !rt.dragBaseCursor || !rt.dragBaseWinPos) return;
    const cur = remote.screen.getCursorScreenPoint();
    const nx = rt.dragBaseWinPos[0] + (cur.x - rt.dragBaseCursor.x);
    const ny = rt.dragBaseWinPos[1] + (cur.y - rt.dragBaseCursor.y);
    try {
      rt.win.setPosition(Math.round(nx), Math.round(ny));
    } catch (_) {}
    return;
  }

  if (msg.type === "drag-end") {
    rt.dragging = false;
    rt.userDraggedThisSession = true;
    if (!rt.win || rt.win.isDestroyed()) return;
    const cur = remote.screen.getCursorScreenPoint();
    const disp = remote.screen.getDisplayNearestPoint(cur);
    const b = disp.bounds;
    const [, curWinY] = rt.win.getPosition();
    const winBounds = rt.win.getBounds();
    const midY = curWinY + winBounds.height / 2;

    cfg.dockDisplayId = disp.id;
    cfg.dockSide = cur.x < b.x + b.width / 2 ? "left" : "right";
    cfg.dockRatioY = clampNum((midY - b.y) / b.height, 0.08, 0.88, 0.42);
    plugin.saveSettings().catch(() => {});

    const targetRect = computeDockedWindowRect(disp, cfg);
    broadcastToCapsuleWindow(plugin);
    animateWindowToPosition(rt, targetRect.x, targetRect.y, 290, () => {
      reassertCapsuleTopmost(rt);
    });
    return;
  }

  if (msg.type === "update-capsule-cfg") {
    if (msg.idleOpacity !== undefined) {
      cfg.idleOpacity = Math.round(clampNum(msg.idleOpacity, 0, 100, cfg.idleOpacity));
    }
    if (msg.edgeMargin !== undefined) {
      cfg.edgeMargin = Math.round(clampNum(msg.edgeMargin, 0, 28, cfg.edgeMargin));
    }
    if (msg.stripWidth !== undefined) {
      cfg.stripWidth = Math.round(clampNum(msg.stripWidth, 4, 14, cfg.stripWidth));
    }
    if (msg.stripHeight !== undefined) {
      cfg.stripHeight = Math.round(clampNum(msg.stripHeight, 52, 148, cfg.stripHeight));
    }
    if (msg.taskbarPolicy === "auto_hide" || msg.taskbarPolicy === "keep_system") {
      cfg.taskbarPolicy = msg.taskbarPolicy;
      if (cfg.taskbarPolicy === "auto_hide" && (rt.expanded || rt.focusOwnedNow)) {
        applyTempTaskbarAutoHideIfPermitted(plugin);
      } else if (cfg.taskbarPolicy === "keep_system") {
        restoreTempTaskbarAutoHide(plugin);
      }
    }
    plugin.saveSettings().catch(() => {});
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, rt.activeGameId, "capsule");
    return;
  }

  if (msg.type === "open-external" && msg.url) {
    try {
      const electron = tryRequireNode("electron");
      if (electron?.shell?.openExternal) electron.shell.openExternal(msg.url);
    } catch (_) {}
    return;
  }

  // 以下为游戏数据双向镜像同步操作
  const game = findGameForCapsule(plugin, rt.activeGameId);
  if (!game) return;
  const ui = plugin.__gameJournalUi || (plugin.__gameJournalUi = { tabByGame: {}, drafts: {}, showDone: false });

  if (msg.type === "set-tab" && msg.tab) {
    ui.tabByGame[game.id] = msg.tab;
    return;
  }

  if (msg.type === "draft-input") {
    ui.drafts[game.id] = String(msg.text || "");
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "update-meta") {
    if (msg.status !== undefined) game.status = String(msg.status || "在玩");
    if (msg.currentProgress !== undefined) game.currentProgress = String(msg.currentProgress || "");
    if (msg.playHours !== undefined) game.playHours = Math.max(0, Math.round((Number(msg.playHours) || 0) * 100) / 100);
    if (msg.score !== undefined) {
      if (msg.score === "") delete game.score;
      else game.score = Math.min(10, Math.max(0, Math.round((Number(msg.score) || 0) * 10) / 10));
    }
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "add-note") {
    const text = String(msg.text || "").trim();
    if (!text) return;
    if (!Array.isArray(game.playNotes)) game.playNotes = [];
    const now = new Date();
    const hours = Math.round(Math.max(0, Number(game.playHours) || 0) * 10) / 10;
    const chapter = String(game.currentProgress || "").trim();
    game.playNotes.unshift({
      id: `gnote-${Date.now()}`,
      text,
      hours,
      hoursAtNote: hours,
      chapter,
      createdAt: now.toISOString(),
      progressTag: chapter ? `${hours}h · ${chapter}` : `${hours}h`,
      timeLabel: now.toLocaleString("zh-CN", { hour12: false })
    });
    ui.drafts[game.id] = "";
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "delete-note") {
    if (!Array.isArray(game.playNotes)) return;
    game.playNotes = game.playNotes.filter((n) => (msg.id ? n.id !== msg.id : n.text !== msg.text));
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "add-todo") {
    const text = String(msg.text || "").trim();
    if (!text) return;
    if (!Array.isArray(game.todos)) game.todos = [];
    const now = new Date();
    const hours = Math.round(Math.max(0, Number(game.playHours) || 0) * 10) / 10;
    const chapter = String(game.currentProgress || "").trim();
    game.todos.unshift({
      id: `todo-${Date.now()}`,
      text,
      done: false,
      hours,
      hoursAtNote: hours,
      chapter,
      createdAt: now.toISOString(),
      progressTag: chapter ? `${hours}h · ${chapter}` : `${hours}h`,
      timeLabel: now.toLocaleString("zh-CN", { hour12: false })
    });
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "toggle-todo") {
    if (!Array.isArray(game.todos)) return;
    const hit = game.todos.find((t) => t && t.id === msg.id);
    if (!hit) return;
    hit.done = Boolean(msg.done);
    if (hit.done) hit.doneAt = new Date().toISOString();
    else delete hit.doneAt;
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "delete-todo") {
    if (!Array.isArray(game.todos)) return;
    game.todos = game.todos.filter((t) => t && t.id !== msg.id);
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "add-guide") {
    let url = String(msg.url || "").trim();
    if (!url) return;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
    let host = url;
    try {
      host = new URL(url).hostname.replace(/^www\./i, "");
    } catch (_) {}
    if (!Array.isArray(game.strategyUrls)) game.strategyUrls = [];
    game.strategyUrls.push({
      id: `guide-${Date.now()}`,
      title: host,
      url,
      remark: ""
    });
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
    return;
  }

  if (msg.type === "delete-guide") {
    if (!Array.isArray(game.strategyUrls)) return;
    game.strategyUrls = game.strategyUrls.filter((g) => (msg.id ? g.id !== msg.id : g.url !== msg.url));
    persistCapsuleGameMutation(plugin, game);
    broadcastToCapsuleWindow(plugin);
    notifyObsidianViewsUpdated(plugin, game.id, "capsule");
  }
}

function ensureCapsuleWindowMounted(plugin, opts = {}) {
  const remote = getElectronRemote();
  if (!remote) return null;
  const rt = getRuntime(plugin);
  const cfg = ensureGameCapsuleSettings(plugin);

  if (rt.retireTimer) {
    clearTimeout(rt.retireTimer);
    rt.retireTimer = null;
  }
  rt.retiring = false;
  rt.concealed = Boolean(opts.concealed);
  if (opts.mode === "anime" || opts.mode === "game") {
    rt.mode = opts.mode;
  }
  if (rt.mode === "game") {
    clearCompletionPromptState(plugin, rt, false);
  }
  if (opts.gameId) rt.activeGameId = opts.gameId;
  if (opts.source) rt.activeSource = opts.source;
  if (typeof opts.expanded === "boolean") rt.expanded = opts.expanded;
  if (opts.greet && !opts.concealed) {
    markGreetingActive(rt, 2400);
  }

  const disp = resolveTargetDisplay(remote, cfg);
  const rect = computeDockedWindowRect(disp, cfg);

  if (rt.win && !rt.win.isDestroyed()) {
    try {
      rt.win.setPosition(rect.x, rect.y);
      reassertCapsuleTopmost(rt);
    } catch (_) {}
    startOverlayWatchers(plugin);
    broadcastToCapsuleWindow(plugin, {
      concealed: rt.concealed,
      greetOnArrive: Boolean(opts.greet && !rt.concealed),
      greetingText: opts.greetingText || ""
    });
    return rt.win;
  }

  const htmlPath = ensureCapsuleHostHtmlFile(plugin);
  if (!htmlPath) return null;

  rt.winReady = false;
  rt.hostPassThrough = true;
  rt.hoverAwake = false;
  rt.focusOwnedNow = false;

  const win = new remote.BrowserWindow({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    type: "toolbar",
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  });

  rt.win = win;
  rt.pendingSyncPayload = buildCapsuleStatePayload(plugin, {
    concealed: rt.concealed,
    greetOnArrive: Boolean(opts.greet && !rt.concealed),
    greetingText: opts.greetingText || ""
  });

  win.webContents.on("ipc-message", (_ev, channel, payload) => {
    if (channel === "bm-cap-msg") {
      handleCapsuleIpcMessage(plugin, payload);
    }
  });

  win.once("ready-to-show", () => {
    if (win.isDestroyed()) return;
    try {
      reassertCapsuleTopmost(rt);
      win.setIgnoreMouseEvents(true, { forward: true });
      win.showInactive();
      reassertCapsuleTopmost(rt);
    } catch (_) {
      try {
        win.show();
      } catch (_2) {}
    }
    startOverlayWatchers(plugin);
  });

  win.on("closed", () => {
    if (rt.win === win) {
      stopOverlayWatchers(rt);
      rt.win = null;
      rt.winReady = false;
      rt.expanded = false;
      rt.focusOwnedNow = false;
      rt.dragging = false;
      restoreTempTaskbarAutoHide(plugin);
    }
  });

  win.loadFile(htmlPath).catch(() => {});
  return win;
}

function destroyCapsuleWindow(plugin) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt) return;
  if (rt.retireTimer) {
    clearTimeout(rt.retireTimer);
    rt.retireTimer = null;
  }
  stopOverlayWatchers(rt);
  if (rt.snapAnimTimer) {
    clearInterval(rt.snapAnimTimer);
    rt.snapAnimTimer = null;
  }
  if (rt.win && !rt.win.isDestroyed()) {
    try {
      rt.win.destroy();
    } catch (_) {}
  }
  rt.win = null;
  rt.winReady = false;
  rt.concealed = false;
  rt.retiring = false;
  rt.expanded = false;
  rt.focusOwnedNow = false;
  rt.dragging = false;
  rt.hoverAwake = false;
  rt.activeSource = "";
  restoreTempTaskbarAutoHide(plugin);
}

function retireCapsuleWindowSmoothly(plugin) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt || !rt.win || rt.win.isDestroyed()) {
    destroyCapsuleWindow(plugin);
    return;
  }
  if (rt.retiring) return;
  rt.retiring = true;
  rt.focusOwnedNow = false;
  try {
    rt.win.blur();
    rt.win.setFocusable(false);
    rt.win.setIgnoreMouseEvents(true, { forward: true });
    rt.win.webContents.send("bm-host-retire");
  } catch (_) {}
  restoreTempTaskbarAutoHide(plugin);
  if (rt.retireTimer) clearTimeout(rt.retireTimer);
  rt.retireTimer = setTimeout(() => {
    rt.retireTimer = null;
    destroyCapsuleWindow(plugin);
  }, 270);
}

/* ==================== 游戏启动、壳进程交接与退出联动入口 ==================== */

function closeAnyOpenGameStatsDrawers() {
  if (typeof document === "undefined" || !document.body) return;
  try {
    const v07Core = require("./v07-core.js");
    if (v07Core && typeof v07Core.closeAllPopovers === "function") {
      v07Core.closeAllPopovers();
    }
  } catch (_) {}
  try {
    document.body.querySelectorAll(":scope > .bm7-drawer").forEach((drawer) => {
      drawer.classList.add("is-leaving");
      setTimeout(() => {
        try {
          drawer.remove();
        } catch (_) {}
      }, 220);
    });
  } catch (_) {}
}

function clearGameCapsuleDismissal(plugin, gameId = null) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt || !(rt.dismissedGameIds instanceof Set)) return;
  if (gameId) rt.dismissedGameIds.delete(gameId);
  else rt.dismissedGameIds.clear();
}

function clearAnimeCapsuleDismissal(plugin) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt) return;
  rt.dismissedAnimeSession = false;
}

function activateGameSideCapsule(plugin, game, opts = {}) {
  if (!plugin || !isDesktopCapsuleSupported()) return false;
  const cfg = ensureGameCapsuleSettings(plugin);
  const isPreview = opts.source === "preview";
  if (!cfg.enabled && !isPreview) return false;

  const rt = getRuntime(plugin);
  const gameId = game && game.id ? game.id : null;
  if (!(rt.dismissedGameIds instanceof Set)) rt.dismissedGameIds = new Set();
  if (isPreview || opts.source === "internal" || opts.force === true) {
    if (gameId) rt.dismissedGameIds.delete(gameId);
  } else if (gameId && rt.dismissedGameIds.has(gameId)) {
    return false;
  }
  if (!isPreview) {
    rt.userDraggedThisSession = false;
    closeAnyOpenGameStatsDrawers();
  }
  const openModalHook = gameId ? rt.inModalListeners.get(gameId) : null;

  // 若馆内正打开该游戏的手札弹窗：预热侧边浮窗 + 播放面板向屏幕侧边收拢凝结动效，零空窗无缝点亮胶囊
  if (openModalHook && typeof openModalHook.collapseToEdge === "function") {
    ensureCapsuleWindowMounted(plugin, {
      mode: "game",
      gameId,
      source: opts.source || "internal",
      expanded: false,
      concealed: true,
      greet: false
    });
    schedulePostLaunchWindowChecks(plugin, game);
    openModalHook.collapseToEdge(cfg.dockSide, cfg.dockRatioY, () => {
      rt.concealed = false;
      markGreetingActive(rt, 2500);
      reassertCapsuleTopmost(rt);
      broadcastToCapsuleWindow(plugin, {
        concealed: false,
        greetOnArrive: true,
        greetingText: "已收至侧边 · 点此展开"
      });
    });
    return true;
  }

  ensureCapsuleWindowMounted(plugin, {
    mode: "game",
    gameId,
    source: opts.source || "internal",
    expanded: Boolean(opts.expanded),
    concealed: false,
    greet: !opts.expanded,
    greetingText: isPreview ? "拖拽可吸附任意屏幕边缘" : "手札已在侧边就位"
  });
  schedulePostLaunchWindowChecks(plugin, game);
  return true;
}

function activateAnimeSideCapsule(plugin, animeCtx = {}, opts = {}) {
  if (!plugin || !isDesktopCapsuleSupported()) return false;
  const rt = getRuntime(plugin);
  const optObj = opts && typeof opts === "object" ? opts : {};
  const isPreview = optObj.source === "preview";
  const isStudio = optObj.source === "studio";
  let companionEnabled = true;
  try {
    const companion = require("./media-companion-core.js");
    companionEnabled = companion.ensureAnimeCompanionSettings(plugin).enabled !== false;
  } catch (_) {}
  if (!companionEnabled && !isPreview && !isStudio) return false;
  if (isPreview || isStudio || optObj.force === true) {
    rt.dismissedAnimeSession = false;
  } else if (rt.dismissedAnimeSession) {
    return false;
  }

  // 防御性兼容：允许第二个参数直接传入番剧条目对象（自动包装），并同时兼容 opts.expanded / opts.expand
  const rawCtx =
    animeCtx && typeof animeCtx === "object" && !animeCtx.item && (animeCtx.name || animeCtx.file || animeCtx.subjectId)
      ? {
          item: animeCtx,
          episode: optObj.episode || Math.max(1, (Number(animeCtx.watchedEpisodes) || 0) + 1),
          videoPath: optObj.videoPath || "",
          precision: optObj.precision || "episode_only",
          positionSec: optObj.positionSec ?? null
        }
      : animeCtx && typeof animeCtx === "object"
      ? animeCtx
      : {};

  const item = rawCtx.item || null;
  const animeKey =
    rawCtx.animeKey ||
    (item ? (item.subjectId ? `bgm:${item.subjectId}` : item.file?.path ? `note:${item.file.path}` : item.name) : "__preview_anime__");

  const parsedPos = Number(rawCtx.positionSec);
  const hasValidPos =
    rawCtx.positionSec !== null &&
    rawCtx.positionSec !== undefined &&
    rawCtx.positionSec !== "" &&
    Number.isFinite(parsedPos) &&
    parsedPos >= 0;
  const shouldExpand = Boolean(optObj.expanded || optObj.expand);

  rt.mode = "anime";
  rt.animeCaptureHint = "";
  rt.activeAnime = {
    animeKey,
    item,
    episode: Math.max(1, parseInt(rawCtx.episode, 10) || Math.max(1, Number(item?.watchedEpisodes) || 1)),
    videoPath: String(rawCtx.videoPath || ""),
    positionSec: hasValidPos ? Math.floor(parsedPos) : null,
    durationSec: rawCtx.precision === "exact_ms" ? Number(rawCtx.durationSec) || 0 : null,
    precision: rawCtx.precision === "exact_ms" ? "exact_ms" : "episode_only",
    playState: String(rawCtx.playState || "unknown"),
    playerKind: String(rawCtx.playerKind || ""),
    hwnd: Number(rawCtx.hwnd) || 0,
    ipcPath: String(rawCtx.ipcPath || ""),
    subtitles: Array.isArray(rawCtx.subtitles) ? rawCtx.subtitles.slice(0, 3) : []
  };
  rt.pausedByPlugin = Boolean(rawCtx.pausedByPlugin);

  // 若携带 videoPath 且暂未加载字幕，异步加载 3 行台词快摘（使用断点/当前位置定位）
  if (rt.activeAnime.videoPath && rt.activeAnime.subtitles.length === 0) {
    try {
      const companion = require("./media-companion-core.js");
      companion
        .getNearbySubtitlesForAnime(plugin, rt.activeAnime.videoPath, rt.activeAnime.positionSec || 0)
        .then((subs) => {
          if (rt.mode === "anime" && rt.activeAnime && rt.activeAnime.animeKey === animeKey) {
            rt.activeAnime.subtitles = subs;
            broadcastToCapsuleWindow(plugin);
          }
        })
        .catch(() => {});
    } catch (_) {}
  }

  ensureCapsuleWindowMounted(plugin, {
    mode: "anime",
    source: optObj.source || "companion",
    expanded: shouldExpand,
    concealed: false,
    greet: !shouldExpand && optObj.greet !== false,
    greetingText:
      optObj.greetingText ||
      (isPreview
        ? "看番侧边手札预览 · 点击展开"
        : `EP${String(rt.activeAnime.episode).padStart(2, "0")} · 伴随手札已就位`)
  });
  return true;
}

function updateAnimeCapsuleLiveState(plugin, patch = {}) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt || rt.mode !== "anime" || !rt.activeAnime || !rt.win || rt.win.isDestroyed() || rt.retiring) {
    return false;
  }
  if (patch.item) rt.activeAnime.item = patch.item;
  if (patch.animeKey) rt.activeAnime.animeKey = patch.animeKey;
  if (patch.episode !== undefined) rt.activeAnime.episode = Math.max(1, parseInt(patch.episode, 10) || 1);
  if (patch.videoPath !== undefined) rt.activeAnime.videoPath = String(patch.videoPath || "");
  if (patch.precision !== undefined) rt.activeAnime.precision = patch.precision === "exact_ms" ? "exact_ms" : "episode_only";
  if (patch.positionSec !== undefined) rt.activeAnime.positionSec = patch.positionSec;
  if (patch.durationSec !== undefined) rt.activeAnime.durationSec = patch.durationSec;
  if (patch.playState !== undefined) rt.activeAnime.playState = String(patch.playState || "unknown");
  if (patch.playerKind !== undefined) rt.activeAnime.playerKind = String(patch.playerKind || "");
  if (patch.hwnd !== undefined) rt.activeAnime.hwnd = Number(patch.hwnd) || 0;
  if (patch.ipcPath !== undefined) rt.activeAnime.ipcPath = String(patch.ipcPath || "");
  if (Array.isArray(patch.subtitles)) rt.activeAnime.subtitles = patch.subtitles.slice(0, 3);
  if (patch.pausedByPlugin !== undefined) rt.pausedByPlugin = Boolean(patch.pausedByPlugin);

  broadcastToCapsuleWindow(plugin);
  return true;
}

function triggerAnimeCompletionGlowPrompt(plugin, promptInfo = {}) {
  if (!plugin || !isDesktopCapsuleSupported()) return false;
  const rt = getRuntime(plugin);
  if (rt.dismissedAnimeSession && !promptInfo.force) return false;
  if (rt.mode !== "anime" || !rt.win || rt.win.isDestroyed()) {
    activateAnimeSideCapsule(
      plugin,
      {
        animeKey: promptInfo.animeKey,
        item: promptInfo.item,
        episode: promptInfo.episode,
        precision: "exact_ms"
      },
      { source: "companion", expanded: false, greet: false }
    );
  }
  const item = promptInfo.item || (rt.activeAnime && rt.activeAnime.item) || null;
  const ep = Math.max(1, parseInt(promptInfo.episode || (rt.activeAnime && rt.activeAnime.episode) || 1, 10));
  rt.completionFlashText = "";
  rt.completionPrompt = {
    animeKey: promptInfo.animeKey || (rt.activeAnime && rt.activeAnime.animeKey) || "",
    animeName: String(promptInfo.animeName || item?.name || ""),
    episode: ep,
    item,
    coverFileUrl: item ? resolveCapsuleCoverFileUrl(plugin, item.cover) : "",
    expiresAtMs: Date.now() + 4500
  };
  rt.completionPromptHovered = false;
  if (!rt.expanded) {
    reassertCapsuleTopmost(rt);
  }
  broadcastToCapsuleWindow(plugin);
  scheduleCompletionPromptDismiss(plugin, rt, Number(promptInfo.durationMs) || 4500);
  return true;
}

function deactivateAnimeSideCapsule(plugin, animeKey = null) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt) return;
  rt.dismissedAnimeSession = false;
  if (rt.mode !== "anime") return;
  if (rt.activeSource === "preview" || rt.activeSource === "studio") return;
  if (animeKey && rt.activeAnime && rt.activeAnime.animeKey !== animeKey) return;
  clearCompletionPromptState(plugin, rt, false);
  rt.activeAnime = null;
  rt.pausedByPlugin = false;
  retireCapsuleWindowSmoothly(plugin);
}

async function openAnimeCapsulePreview(plugin, opts = {}) {
  if (!isDesktopCapsuleSupported()) {
    if (Notice) new Notice("桌面侧边手札胶囊仅在桌面端 Obsidian 中可用。");
    return false;
  }
  let targetItem = opts.item || null;
  if (!targetItem && typeof plugin?.collectDashboardItems === "function") {
    try {
      const list = await plugin.collectDashboardItems();
      if (Array.isArray(list) && list.length > 0) {
        targetItem = list.find((it) => it && !it.isSamplePreviewItem && it.state === "在看") || list.find((it) => it && !it.isSamplePreviewItem) || null;
      }
    } catch (_) {}
  }
  const ep = targetItem ? Math.max(1, (Number(targetItem.watchedEpisodes) || 0) + 1) : 3;
  const sampleSubs = [
    { startSec: 858, endSec: 861, timestamp: "14:18", speaker: "", text: "明明大家都很清楚，旅程终会有告别的一天。", role: "prev" },
    { startSec: 861.5, endSec: 865, timestamp: "14:22", speaker: "", text: "可正因为短暂，这段一起走过的时光才弥足珍贵。", role: "current" },
    { startSec: 866, endSec: 869, timestamp: "14:26", speaker: "", text: "走吧，去下一个城镇看看。", role: "next" }
  ];
  activateAnimeSideCapsule(
    plugin,
    {
      animeKey: targetItem ? (targetItem.subjectId ? `bgm:${targetItem.subjectId}` : targetItem.name) : "__preview_anime__",
      item: targetItem,
      episode: ep,
      precision: "exact_ms",
      positionSec: 862,
      durationSec: 1440,
      playState: "playing",
      playerKind: "potplayer",
      subtitles: sampleSubs,
      pausedByPlugin: Boolean(opts.expanded)
    },
    { source: "preview", expanded: Boolean(opts.expanded), greet: !opts.expanded }
  );
  if (opts.showCompletionPrompt) {
    triggerAnimeCompletionGlowPrompt(plugin, {
      animeKey: targetItem ? (targetItem.subjectId ? `bgm:${targetItem.subjectId}` : targetItem.name) : "__preview_anime__",
      animeName: targetItem ? targetItem.name : "葬送的芙莉莲",
      episode: ep,
      item: targetItem,
      durationMs: opts.promptDurationMs || 12000
    });
  }
  if (Notice && !opts.silentNotice) {
    const cfg = ensureGameCapsuleSettings(plugin);
    const sideLabel = cfg.dockSide === "left" ? "左侧" : "右侧";
    new Notice(`已在屏幕${sideLabel}唤出看番侧边手札胶囊预览（移近亮显、点击展开体验台词快摘与截帧）`);
  }
  return true;
}

function getCapsuleHostHtmlPath(plugin) {
  return ensureCapsuleHostHtmlFile(plugin);
}

function deactivateGameSideCapsule(plugin, gameId = null) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt) return;
  if (rt.dismissedGameIds instanceof Set) {
    if (gameId) rt.dismissedGameIds.delete(gameId);
    else rt.dismissedGameIds.clear();
  }
  if (rt.mode !== "game") return;
  if (gameId && rt.activeGameId && rt.activeGameId !== gameId && rt.activeSource !== "preview") {
    return;
  }
  if (!gameId || (rt.adoptedSession && rt.adoptedSession.gameId === gameId)) {
    rt.adoptedSession = null;
  }
  if (!gameId || (rt.protocolWatch && rt.protocolWatch.gameId === gameId)) {
    rt.protocolWatch = null;
  }
  retireCapsuleWindowSmoothly(plugin);
}

function ensureProcessPollLoop(plugin) {
  if (!plugin || !isDesktopCapsuleSupported()) return;
  const rt = getRuntime(plugin);
  if (rt.pollTimer) return;
  rt.pollTimer = setInterval(() => {
    pollExternalGameProcessesOnce(plugin);
  }, PROCESS_POLL_MS);
}

/**
 * 防止 Steam DRM 重启（SteamAPI_RestartAppIfNecessary）或 WeGame/启动器壳进程秒退误杀侧边胶囊：
 * 当直接 spawn 的初始进程较快退出时，延迟复核同目录/映射表内的真实游戏进程是否仍在运行。
 * 若真实游戏仍在运行，则无缝接管本次会话与时长结算，直至游戏真正退出。
 */
async function handleSpawnedProcessClosed(plugin, game, sessionCtx = {}) {
  if (!plugin || !game || !game.id || !isDesktopCapsuleSupported()) {
    return { adopted: false };
  }
  const rt = getRuntime(plugin);
  const candidateExes = collectCandidateExesForGame(plugin, game, sessionCtx.spawnedExePath || "");
  if (!candidateExes || candidateExes.size === 0) {
    return { adopted: false };
  }

  const elapsedMs = Date.now() - (Number(sessionCtx.startTs) || Date.now());
  if (elapsedMs < 25000) {
    await new Promise((r) => setTimeout(r, 2800));
  }

  const runningSet = await queryRunningProcessNamesWin32();
  if (!runningSet) return { adopted: false };

  let stillRunning = false;
  for (const exeLower of candidateExes) {
    if (runningSet.has(exeLower)) {
      stillRunning = true;
      break;
    }
  }
  if (!stillRunning) {
    return { adopted: false };
  }

  rt.activeGameId = game.id;
  rt.activeSource = "internal";
  rt.adoptedSession = {
    gameId: game.id,
    startTs: Number(sessionCtx.startTs) || Date.now(),
    missingSinceMs: 0,
    candidateExes,
    finalizeSession: typeof sessionCtx.finalizeSession === "function" ? sessionCtx.finalizeSession : null
  };
  ensureProcessPollLoop(plugin);
  schedulePostLaunchWindowChecks(plugin, game);
  return { adopted: true };
}

/**
 * 当通过 steam:// / .url 桌面快捷方式启动游戏时，注册后台进程监控：
 * 游戏窗口出现后自动跟随显示器，且当游戏真正退出后自动结束计时并平滑收起侧边胶囊。
 */
function notifyProtocolOrShortcutLaunch(plugin, game) {
  if (!plugin || !game || !game.id || !isDesktopCapsuleSupported()) return;
  const rt = getRuntime(plugin);
  const candidateExes = collectCandidateExesForGame(plugin, game);
  if (candidateExes.size > 0) {
    rt.protocolWatch = {
      gameId: game.id,
      candidateExes,
      expiresAtMs: Date.now() + 60000,
      seenRunning: false
    };
    ensureProcessPollLoop(plugin);
  }
  schedulePostLaunchWindowChecks(plugin, game);
}

function openCapsulePreview(plugin, preferredGame = null) {
  if (!isDesktopCapsuleSupported()) {
    if (Notice) new Notice("桌面侧边手札胶囊仅在桌面端 Obsidian 中可用。");
    return;
  }
  const game = preferredGame || findGameForCapsule(plugin, null);
  activateGameSideCapsule(plugin, game, { source: "preview", expanded: false });
  if (Notice) {
    const cfg = ensureGameCapsuleSettings(plugin);
    const sideLabel = cfg.dockSide === "left" ? "左侧" : "右侧";
    new Notice(`已在屏幕${sideLabel}唤出侧边手札胶囊预览（移近亮显、点击展开、按住可跨显示器拖动）`);
  }
}

function isCapsuleActiveForGame(plugin, gameId) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt || !rt.win || rt.win.isDestroyed() || rt.retiring) return false;
  return !gameId || rt.activeGameId === gameId;
}

function expandActiveCapsuleForGame(plugin, game) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (!rt || !rt.win || rt.win.isDestroyed() || rt.retiring) return false;
  if (game && game.id) rt.activeGameId = game.id;
  rt.expanded = true;
  setHostMousePassThrough(rt, false);
  reassertCapsuleTopmost(rt);
  applyTempTaskbarAutoHideIfPermitted(plugin);
  broadcastToCapsuleWindow(plugin);
  return true;
}

/* ==================== 壳进程接管与协议启动守护（外部游戏时长监测已解耦至 game-playtime-tracker-service） ==================== */

async function pollExternalGameProcessesOnce(plugin) {
  const rt = getRuntime(plugin);
  if (rt.pollingBusy || !isDesktopCapsuleSupported()) return;
  const hasInternalWatch = Boolean(rt.adoptedSession || rt.protocolWatch);
  if (!hasInternalWatch) return;

  rt.pollingBusy = true;
  try {
    const runningSet = await queryRunningProcessNamesWin32();
    if (!runningSet) return;

    const now = Date.now();
    let graceMs = 15000;
    try {
      const tracker = require("./game-playtime-tracker-service.js");
      graceMs = Math.max(5, Number(tracker.ensurePlaytimeTrackerSettings(plugin).exitGraceSeconds) || 15) * 1000;
    } catch (_) {}

    // 0A. 检查接管的壳进程/Steam 重启会话是否仍在运行（带防抖宽限期，防启动器交接误切）
    if (rt.adoptedSession) {
      const { gameId, candidateExes, finalizeSession } = rt.adoptedSession;
      let alive = false;
      for (const exeLower of candidateExes) {
        if (runningSet.has(exeLower)) {
          alive = true;
          break;
        }
      }
      if (alive) {
        rt.adoptedSession.missingSinceMs = 0;
        return;
      }
      if (!rt.adoptedSession.missingSinceMs) {
        rt.adoptedSession.missingSinceMs = now;
        return;
      }
      if (now - rt.adoptedSession.missingSinceMs < graceMs) {
        return;
      }

      rt.adoptedSession = null;
      deactivateGameSideCapsule(plugin, gameId);
      if (typeof finalizeSession === "function") {
        try {
          await finalizeSession();
        } catch (_) {}
      }
      refreshGameCapsuleLifecycle(plugin);
      return;
    }

    // 0B. 检查通过 steam:// 或 .url 启动的协议游戏进程生命周期
    if (rt.protocolWatch) {
      const pw = rt.protocolWatch;
      let alive = false;
      for (const exeLower of pw.candidateExes) {
        if (runningSet.has(exeLower)) {
          alive = true;
          break;
        }
      }
      if (alive) {
        pw.missingSinceMs = 0;
        if (!pw.seenRunning) {
          pw.seenRunning = true;
          const g = findGameForCapsule(plugin, pw.gameId);
          if (g) locateGameWindowAndAssertTop(plugin, g);
        }
        return;
      }
      if (pw.seenRunning) {
        if (!pw.missingSinceMs) {
          pw.missingSinceMs = now;
          return;
        }
        if (now - pw.missingSinceMs < graceMs) {
          return;
        }
        rt.protocolWatch = null;
        const g = findGameForCapsule(plugin, pw.gameId);
        if (g) {
          try {
            const gs = require("./game-stats-and-groups-service.js");
            const mh = require("./multi-hall-archive-service.js");
            if (gs.getActiveGameTimer(plugin, g.id)) {
              await gs.stopActiveGameTimer(plugin, g, async (p, gm) => {
                if (typeof mh.syncGameMarkdownNote === "function") {
                  await mh.syncGameMarkdownNote(p, gm);
                }
              });
              notifyObsidianViewsUpdated(plugin, g.id, "capsule");
            } else {
              deactivateGameSideCapsule(plugin, g.id);
            }
          } catch (_) {
            deactivateGameSideCapsule(plugin, g.id);
          }
        }
        refreshGameCapsuleLifecycle(plugin);
        return;
      }
      if (now > pw.expiresAtMs) {
        rt.protocolWatch = null;
        refreshGameCapsuleLifecycle(plugin);
      }
    }
  } finally {
    rt.pollingBusy = false;
  }
}

function refreshGameCapsuleLifecycle(plugin) {
  if (!plugin || !isDesktopCapsuleSupported()) return;
  const rt = getRuntime(plugin);
  const cfg = ensureGameCapsuleSettings(plugin);

  // 异常退出遗留的系统任务栏自动隐藏自愈还原
  if (cfg.taskbarTempApplied && !rt.taskbarSuppressedNow) {
    restoreTempTaskbarAutoHide(plugin, true);
  }

  if (rt.pollTimer) {
    clearInterval(rt.pollTimer);
    rt.pollTimer = null;
  }

  if (!cfg.enabled) {
    rt.protocolWatch = null;
    if (rt.activeSource !== "preview" && !rt.adoptedSession) {
      retireCapsuleWindowSmoothly(plugin);
    }
    if (rt.adoptedSession) {
      ensureProcessPollLoop(plugin);
    }
    return;
  }

  if (rt.adoptedSession || rt.protocolWatch) {
    ensureProcessPollLoop(plugin);
    setTimeout(() => pollExternalGameProcessesOnce(plugin), 1200);
  }
}

function stopGameCapsuleService(plugin) {
  const rt = plugin ? plugin._bmGameCapsuleRuntime : null;
  if (rt) {
    if (rt.pollTimer) {
      clearInterval(rt.pollTimer);
      rt.pollTimer = null;
    }
    // 卸载前若仍有壳进程接管会话且无独立后台守卫运行，写入共享账本以防时长丢失
    if (rt.adoptedSession && rt.adoptedSession.gameId && rt.adoptedSession.startTs) {
      try {
        const tracker = require("./game-playtime-tracker-service.js");
        if (tracker && !tracker.isBackgroundWatcherRunning(plugin)) {
          const paths = tracker.getVaultLedgerPaths(plugin);
          const fsMod = tryRequireNode("fs");
          const pathMod = tryRequireNode("path");
          const now = Date.now();
          const durSec = Math.round((now - rt.adoptedSession.startTs) / 1000);
          if (paths && fsMod && pathMod && durSec >= 20) {
            fsMod.mkdirSync(pathMod.dirname(paths.completedPath), { recursive: true });
            const line = JSON.stringify({
              sessionId: `adopt_${rt.adoptedSession.gameId}_${Math.floor(rt.adoptedSession.startTs / 1000)}`,
              gameId: rt.adoptedSession.gameId,
              startedAtMs: rt.adoptedSession.startTs,
              endedAtMs: now,
              durationSec: durSec,
              matchedExe: "",
              source: "watcher_recovered"
            });
            fsMod.appendFileSync(paths.completedPath, `${line}\n`, "utf8");
          }
        }
      } catch (_) {}
    }
    rt.adoptedSession = null;
    rt.protocolWatch = null;
  }
  destroyCapsuleWindow(plugin);
  restoreTempTaskbarAutoHide(plugin);
}

module.exports = {
  DEFAULT_GAME_CAPSULE_SETTINGS,
  ensureGameCapsuleSettings,
  isDesktopCapsuleSupported,
  promptTaskbarPolicyIfNeeded,
  registerOpenJournalModalHook,
  registerGameStageRefreshHook,
  notifyObsidianViewsUpdated,
  broadcastToCapsuleWindow,
  activateGameSideCapsule,
  deactivateGameSideCapsule,
  clearGameCapsuleDismissal,
  activateAnimeSideCapsule,
  updateAnimeCapsuleLiveState,
  triggerAnimeCompletionGlowPrompt,
  deactivateAnimeSideCapsule,
  clearAnimeCapsuleDismissal,
  openAnimeCapsulePreview,
  resolveCapsuleCoverFileUrl,
  getCapsuleHostHtmlPath,
  handleSpawnedProcessClosed,
  notifyProtocolOrShortcutLaunch,
  openCapsulePreview,
  isCapsuleActiveForGame,
  expandActiveCapsuleForGame,
  refreshGameCapsuleLifecycle,
  stopGameCapsuleService
};
