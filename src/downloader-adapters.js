/**
 * 多下载器三档诚实适配底座 + 100% 动态资源规格聚合与推荐排序引擎（v0.9.9）
 * ------------------------------------------------------------------------
 * 跨平台铁律：
 *   - 本插件 isDesktopOnly: false，严禁在顶层写裸 require("http"|"https"|"child_process"|"fs"|"path"|"os")；
 *   - 全部 Node 能力统一经 ./platform-env.js 的 tryRequireNode(...) 按需懒加载；
 *   - 对 127.0.0.1 / localhost / [::1] 回环地址在桌面端走 Node 原生直连，彻底绕开系统代理与 Clash Fake-IP 干扰。
 */
"use strict";

let obsidian = null;
try {
  obsidian = require("obsidian");
} catch (_) {}

const {
  tryRequireNode,
  isDesktopNodeAvailable,
  isMobileEnv,
  crossPlatformPath: path,
  crossPlatformFs: fs
} = require("./platform-env.js");
const preferenceCascade = require("./preference-cascade-service.js");

const OFFICIAL_QBITTORRENT_URL = "https://www.qbittorrent.org/download";

const ARIA2_PRESETS = Object.freeze({
  motrix: {
    id: "motrix",
    label: "Motrix（默认 16800）",
    url: "http://127.0.0.1:16800/jsonrpc"
  },
  aria2: {
    id: "aria2",
    label: "Aria2（默认 6800）",
    url: "http://127.0.0.1:6800/jsonrpc"
  },
  custom: {
    id: "custom",
    label: "自定义 JSON-RPC",
    url: ""
  }
});

const DOWNLOADER_CATALOG = Object.freeze([
  {
    id: "qb_cli",
    name: "qBittorrent",
    shortName: "qBittorrent",
    tier: 1,
    tierBadge: "直连落盘",
    canAutoSaveToFolder: true,
    canAutoFollow: true,
    copiesSavePath: false,
    desktopOnly: true,
    desc: "自动建目录并直接写入番剧文件夹，支持后台自动追更"
  },
  {
    id: "qb_webui",
    name: "qBittorrent WebUI",
    shortName: "qB WebUI",
    tier: 1,
    tierBadge: "直连落盘",
    canAutoSaveToFolder: true,
    canAutoFollow: true,
    copiesSavePath: false,
    desktopOnly: false,
    desc: "经 HTTP API 投递至本机或局域网 qBittorrent，自动指定番剧目录并支持自动追更"
  },
  {
    id: "aria2_rpc",
    name: "Motrix / Aria2",
    shortName: "Motrix / Aria2",
    tier: 1,
    tierBadge: "RPC 直连",
    canAutoSaveToFolder: true,
    canAutoFollow: true,
    copiesSavePath: false,
    desktopOnly: false,
    desc: "经 JSON-RPC 直连指定 dir 落盘至番剧目录，支持 Motrix (16800) 与 Aria2 (6800) 自动追更"
  },
  {
    id: "bitcomet",
    name: "比特彗星 (BitComet)",
    shortName: "比特彗星",
    tier: 2,
    tierBadge: "唤起+复制路径",
    canAutoSaveToFolder: false,
    canAutoFollow: false,
    copiesSavePath: true,
    desktopOnly: true,
    desc: "建好番剧文件夹并自动复制保存路径，唤起比特彗星后粘贴即可"
  },
  {
    id: "thunder",
    name: "迅雷",
    shortName: "迅雷",
    tier: 2,
    tierBadge: "唤起+复制路径",
    canAutoSaveToFolder: false,
    canAutoFollow: false,
    copiesSavePath: true,
    desktopOnly: true,
    desc: "建好番剧文件夹并自动复制保存路径，唤起迅雷下载框后粘贴即可"
  },
  {
    id: "fdm",
    name: "FDM",
    shortName: "FDM",
    tier: 2,
    tierBadge: "唤起+复制路径",
    canAutoSaveToFolder: false,
    canAutoFollow: false,
    copiesSavePath: true,
    desktopOnly: true,
    desc: "建好番剧文件夹并自动复制保存路径，唤起 Free Download Manager 后粘贴即可"
  },
  {
    id: "system_bt",
    name: "系统默认 BT 工具",
    shortName: "默认 BT 工具",
    tier: 2,
    tierBadge: "唤起+复制路径",
    canAutoSaveToFolder: false,
    canAutoFollow: false,
    copiesSavePath: true,
    desktopOnly: true,
    desc: "建好番剧文件夹并复制路径，调用系统关联的种子/磁力程序打开"
  },
  {
    id: "magnet_copy",
    name: "网盘离线 / 磁力复制",
    shortName: "磁力复制",
    tier: 3,
    tierBadge: "复制磁力",
    canAutoSaveToFolder: false,
    canAutoFollow: false,
    copiesSavePath: false,
    desktopOnly: false,
    desc: "复制净化磁力（夸克 / 115 / PikPak 网盘离线与手机端通用），支持多集按行批量复制"
  }
]);

const CATALOG_BY_ID = new Map(DOWNLOADER_CATALOG.map((d) => [d.id, d]));

function getDownloaderMeta(adapterId) {
  return CATALOG_BY_ID.get(adapterId) || CATALOG_BY_ID.get("magnet_copy");
}

function canDownloaderAutoFollow(adapterId) {
  const meta = getDownloaderMeta(adapterId);
  return Boolean(meta && meta.tier === 1 && meta.canAutoFollow);
}

function getSafeEnv() {
  return (typeof process !== "undefined" && process && process.env) || {};
}

function isWinPlatform() {
  return isDesktopNodeAvailable() && typeof process !== "undefined" && process.platform === "win32";
}

function getSafeHomeDir() {
  const osMod = tryRequireNode("os");
  return osMod && typeof osMod.homedir === "function" ? osMod.homedir() : "";
}

function execSyncSafe(...args) {
  const cp = tryRequireNode("child_process");
  if (!cp || typeof cp.execSync !== "function") return "";
  return cp.execSync(...args);
}

function execAsyncSafe(cmd, options = {}) {
  const cp = tryRequireNode("child_process");
  if (!cp || typeof cp.exec !== "function") return Promise.resolve("");
  return new Promise((resolve) => {
    try {
      cp.exec(
        cmd,
        Object.assign(
          {
            encoding: "utf8",
            timeout: 1400,
            windowsHide: true,
            maxBuffer: 256 * 1024
          },
          options || {}
        ),
        (err, stdout) => {
          if (err && !stdout) resolve("");
          else resolve(String(stdout || ""));
        }
      );
    } catch (_) {
      resolve("");
    }
  });
}

const _qbCliStatusCache = { key: "", ts: 0, value: null };
const _desktopExeCache = new Map();
const _allDownloadersCache = { key: "", ts: 0, value: null };
let _downloaderPreloadInFlight = null;
const QB_CLI_CACHE_TTL_MS = 20000;
const DESKTOP_EXE_CACHE_TTL_MS = 120000;
const ALL_DOWNLOADERS_CACHE_TTL_MS = 25000;

function spawnSafe(...args) {
  const cp = tryRequireNode("child_process");
  if (!cp || typeof cp.spawn !== "function") {
    throw new Error("当前环境不支持启动本地下载客户端进程");
  }
  return cp.spawn(...args);
}

async function copyTextSafe(text) {
  const value = String(text || "");
  if (!value) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (_) {}
  try {
    if (typeof document !== "undefined" && document.body) {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "readonly");
      ta.style.cssText = "position:fixed;opacity:0;left:-9999px;";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(ok);
    }
  } catch (_) {}
  return false;
}

function openExternalUriSafe(uri) {
  const clean = String(uri || "").trim();
  if (!clean) return false;
  if (isDesktopNodeAvailable()) {
    try {
      const electron = tryRequireNode("electron");
      if (electron?.shell && typeof electron.shell.openExternal === "function") {
        electron.shell.openExternal(clean);
        return true;
      }
    } catch (_) {}
  }
  try {
    if (typeof document !== "undefined" && document.body) {
      const a = document.createElement("a");
      a.href = clean;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          a.remove();
        } catch (_) {}
      }, 300);
      return true;
    }
  } catch (_) {}
  try {
    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open(clean);
      return true;
    }
  } catch (_) {}
  return false;
}

function openLocalFileWithShell(filePath) {
  const clean = String(filePath || "").trim();
  if (!clean || !isDesktopNodeAvailable()) return false;
  try {
    const electron = tryRequireNode("electron");
    if (electron?.shell && typeof electron.shell.openPath === "function") {
      electron.shell.openPath(clean);
      return true;
    }
  } catch (_) {}
  return false;
}

/* ============================== 回环直连与跨平台 HTTP 请求 ============================== */

function isLoopbackUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    const h = String(u.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h.startsWith("127.");
  } catch (_) {
    return false;
  }
}

function normalizeBaseUrl(rawUrl, fallback = "") {
  const s = String(rawUrl || fallback || "").trim();
  if (!s) return "";
  return s.replace(/\/+$/, "");
}

function getEffectiveAria2RpcUrl(plugin, overrideCfg = null) {
  const s = (plugin && plugin.settings) || {};
  const preset = String(overrideCfg?.preset ?? s.aria2RpcPreset ?? "motrix").trim().toLowerCase();
  const customUrl = String(overrideCfg?.url ?? s.aria2RpcUrl ?? "").trim();
  if (customUrl) return customUrl;
  if (preset === "aria2") return ARIA2_PRESETS.aria2.url;
  return ARIA2_PRESETS.motrix.url;
}

function getEffectiveQbWebUiUrl(plugin, overrideCfg = null) {
  const s = (plugin && plugin.settings) || {};
  return normalizeBaseUrl(overrideCfg?.url ?? s.qbWebUiUrl, "http://127.0.0.1:8080");
}

/**
 * HTTP 请求器：桌面端对回环地址（127.0.0.1 / localhost）强制走 Node 原生 http/https 直连，
 * 绕过系统代理与 Clash Fake-IP；其余环境兼容 obsidian.requestUrl。
 */
async function sendDownloaderHttpRequest({
  url,
  method = "GET",
  headers = {},
  body = "",
  timeoutMs = 4500
}) {
  const target = String(url || "").trim();
  if (!target) throw new Error("接口地址不能为空");

  const useDirectNode = isDesktopNodeAvailable() && isLoopbackUrl(target);
  if (useDirectNode) {
    const parsed = new URL(target);
    const isHttps = parsed.protocol === "https:";
    const netMod = tryRequireNode(isHttps ? "https" : "http");
    if (netMod && typeof netMod.request === "function") {
      return await new Promise((resolve, reject) => {
        const isUint8 = body instanceof Uint8Array || (typeof Buffer !== "undefined" && Buffer.isBuffer(body));
        const bodyBuf =
          body === undefined || body === null || body === ""
            ? null
            : isUint8
            ? body
            : typeof Buffer !== "undefined"
            ? Buffer.from(String(body), "utf8")
            : new TextEncoder().encode(String(body));

        const reqHeaders = Object.assign({}, headers);
        if (bodyBuf && !reqHeaders["Content-Length"] && !reqHeaders["content-length"]) {
          reqHeaders["Content-Length"] = String(bodyBuf.length);
        }

        let settled = false;
        const req = netMod.request(
          {
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port || (isHttps ? 443 : 80),
            path: `${parsed.pathname}${parsed.search}`,
            method,
            headers: reqHeaders,
            timeout: timeoutMs,
            rejectUnauthorized: false
          },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
              if (settled) return;
              settled = true;
              const rawBuf = typeof Buffer !== "undefined" ? Buffer.concat(chunks) : new Uint8Array(0);
              const text = typeof Buffer !== "undefined" ? rawBuf.toString("utf8") : "";
              resolve({
                status: Number(res.statusCode) || 0,
                headers: res.headers || {},
                text
              });
            });
          }
        );
        req.on("timeout", () => {
          if (settled) return;
          settled = true;
          req.destroy();
          reject(new Error(`连接超时（${timeoutMs}ms）`));
        });
        req.on("error", (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });
        if (bodyBuf) req.write(bodyBuf);
        req.end();
      });
    }
  }

  if (obsidian && typeof obsidian.requestUrl === "function") {
    let timer = null;
    try {
      const reqOpts = {
        url: target,
        method,
        headers,
        throw: false
      };
      if (body !== undefined && body !== null && body !== "") {
        if (body instanceof Uint8Array) {
          reqOpts.body = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
        } else {
          reqOpts.body = body;
        }
      }
      const p = obsidian.requestUrl(reqOpts);
      p.catch(() => {});
      const resp = await Promise.race([
        p,
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error(`连接超时（${timeoutMs}ms）`)), timeoutMs);
        })
      ]);
      return {
        status: Number(resp?.status) || 0,
        headers: resp?.headers || {},
        text: String(resp?.text || "")
      };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  if (typeof fetch === "function") {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const tid = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const r = await fetch(target, {
        method,
        headers,
        body: body || undefined,
        signal: controller ? controller.signal : undefined
      });
      const hdrs = {};
      r.headers.forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
      return {
        status: r.status,
        headers: hdrs,
        text: await r.text()
      };
    } finally {
      if (tid !== null) clearTimeout(tid);
    }
  }

  throw new Error("当前环境缺少可用网络请求接口");
}

/* ============================== Aria2 / Motrix JSON-RPC 纯构造器 ============================== */

function buildAria2GetVersionPayload(secret = "", id = "bm-ver") {
  const cleanSecret = String(secret || "").trim();
  const params = cleanSecret ? [`token:${cleanSecret}`] : [];
  return {
    jsonrpc: "2.0",
    id: String(id || "bm-ver"),
    method: "aria2.getVersion",
    params
  };
}

function buildAria2AddTorrentPayload(torrentBase64, savePath = "", secret = "", id = "bm-tor") {
  const cleanSecret = String(secret || "").trim();
  const opts = {};
  const cleanDir = String(savePath || "").trim();
  if (cleanDir) opts.dir = cleanDir;
  const params = [];
  if (cleanSecret) params.push(`token:${cleanSecret}`);
  params.push(String(torrentBase64 || ""), [], opts);
  return {
    jsonrpc: "2.0",
    id: String(id || "bm-tor"),
    method: "aria2.addTorrent",
    params
  };
}

function buildAria2AddUriPayload(uri, savePath = "", secret = "", id = "bm-uri") {
  const cleanSecret = String(secret || "").trim();
  const opts = {};
  const cleanDir = String(savePath || "").trim();
  if (cleanDir) opts.dir = cleanDir;
  const uris = Array.isArray(uri) ? uri.filter(Boolean) : [String(uri || "").trim()].filter(Boolean);
  const params = [];
  if (cleanSecret) params.push(`token:${cleanSecret}`);
  params.push(uris, opts);
  return {
    jsonrpc: "2.0",
    id: String(id || "bm-uri"),
    method: "aria2.addUri",
    params
  };
}

/* ============================== qBittorrent WebUI 纯构造器 ============================== */

/**
 * 构造 qBittorrent WebUI `/api/v2/torrents/add` 请求体（支持纯磁力表单与 .torrent 二进制 multipart）
 */
function buildQbWebUiAddRequest(targets, savePath = "", options = {}) {
  const list = Array.isArray(targets) ? targets : [targets];
  const boundary = `----BangumiManagerBoundary${String(options.boundarySeed || Date.now().toString(36))}`;
  const cleanSavePath = String(savePath || "").trim();
  const paused = Boolean(options.addStopped);
  const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const toBytes = (str) =>
    typeof Buffer !== "undefined"
      ? Buffer.from(str, "utf8")
      : encoder
      ? encoder.encode(str)
      : new Uint8Array(0);

  const chunks = [];
  const pushField = (name, value) => {
    chunks.push(
      toBytes(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`
      )
    );
  };

  const urlLines = [];
  let torrentFileCount = 0;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t) continue;
    if (typeof t === "object" && t.torrentBytes && t.torrentBytes.length > 0) {
      const fname = String(t.fileName || `episode_${i + 1}.torrent`).replace(/["\r\n]/g, "_");
      chunks.push(
        toBytes(
          `--${boundary}\r\nContent-Disposition: form-data; name="torrents"; filename="${fname}"\r\nContent-Type: application/x-bittorrent\r\n\r\n`
        )
      );
      chunks.push(t.torrentBytes instanceof Uint8Array ? t.torrentBytes : new Uint8Array(t.torrentBytes));
      chunks.push(toBytes("\r\n"));
      torrentFileCount++;
    } else {
      const u = typeof t === "string" ? t : t.uri || t.magnetUrl || t.torrentUrl || "";
      if (u) urlLines.push(String(u).trim());
    }
  }

  if (urlLines.length > 0) {
    pushField("urls", urlLines.join("\n"));
  }
  if (cleanSavePath) {
    pushField("savepath", cleanSavePath);
  }
  if (paused) {
    pushField("paused", "true");
    pushField("stopped", "true");
  }
  if (options.category) {
    pushField("category", String(options.category));
  }
  chunks.push(toBytes(`--${boundary}--\r\n`));

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = typeof Buffer !== "undefined" ? Buffer.concat(chunks, totalLen) : new Uint8Array(totalLen);
  if (typeof Buffer === "undefined") {
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
  }

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    boundary,
    body: merged,
    urlCount: urlLines.length,
    torrentFileCount,
    totalCount: urlLines.length + torrentFileCount,
    savePath: cleanSavePath
  };
}

function extractSidCookie(headers) {
  if (!headers || typeof headers !== "object") return "";
  const raw = headers["set-cookie"] || headers["Set-Cookie"] || "";
  const list = Array.isArray(raw) ? raw : [String(raw)];
  for (const item of list) {
    const m = String(item || "").match(/(SID=[^;\s]+)/i);
    if (m && m[1]) return m[1];
  }
  return "";
}

async function loginQbWebUi(baseUrl, username = "", password = "", timeoutMs = 4000) {
  const cleanUser = String(username || "").trim();
  const cleanPass = String(password || "");
  if (!cleanUser && !cleanPass) return { ok: true, cookie: "" };
  const body = `username=${encodeURIComponent(cleanUser)}&password=${encodeURIComponent(cleanPass)}`;
  const resp = await sendDownloaderHttpRequest({
    url: `${baseUrl}/api/v2/auth/login`,
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: baseUrl
    },
    body,
    timeoutMs
  });
  const txt = String(resp.text || "").trim();
  const cookie = extractSidCookie(resp.headers);
  if (resp.status >= 200 && resp.status < 300 && /^ok\.?$/i.test(txt)) {
    return { ok: true, cookie };
  }
  return {
    ok: false,
    cookie: "",
    error: txt === "Fails." ? "WebUI 用户名或密码不正确" : `WebUI 登录失败（HTTP ${resp.status}）`
  };
}

/* ============================== 本机下载客户端探测 ============================== */

function probeFirstExistingPath(candidates) {
  if (!isDesktopNodeAvailable()) return "";
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (fs.existsSync(c)) {
        return path.normalize(c);
      }
    } catch (_) {}
  }
  return "";
}

function probeWindowsUninstallRegistry(regKeys, exeRegex) {
  if (!isWinPlatform()) return "";
  for (const rk of regKeys) {
    for (const valName of ["DisplayIcon", "InstallLocation"]) {
      try {
        const regOut = execSyncSafe(`reg query "${rk}" /v ${valName}`, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 1000
        });
        const m = String(regOut || "").match(exeRegex);
        if (m && m[1] && fs.existsSync(m[1])) {
          return path.normalize(m[1]);
        }
      } catch (_) {}
    }
  }
  return "";
}

async function probeWindowsUninstallRegistryAsync(regKeys, exeRegex) {
  if (!isWinPlatform()) return "";
  const queries = [];
  for (const rk of regKeys) {
    for (const valName of ["DisplayIcon", "InstallLocation"]) {
      queries.push({ rk, valName });
    }
  }
  const results = await Promise.all(
    queries.map(({ rk, valName }) =>
      execAsyncSafe(`reg query "${rk}" /v ${valName}`, { timeout: 1000 })
    )
  );
  for (const regOut of results) {
    const m = String(regOut || "").match(exeRegex);
    if (m && m[1]) {
      try {
        if (fs.existsSync(m[1])) return path.normalize(m[1]);
      } catch (_) {}
    }
  }
  return "";
}

function getQbCliCandidatePaths(plugin) {
  const plat = typeof process !== "undefined" ? process.platform : "";
  const candidates = [];
  const customPath = String(plugin?.settings?.qbittorrentExecutablePath || "").trim();
  if (customPath) candidates.push(customPath);

  if (plat === "win32") {
    for (const drive of ["C:", "D:", "E:", "F:", "G:"]) {
      try {
        if (!fs.existsSync(`${drive}/`)) continue;
      } catch (_) {
        continue;
      }
      candidates.push(
        `${drive}/Program Files/qBittorrent/qbittorrent.exe`,
        `${drive}/Program Files (x86)/qBittorrent/qbittorrent.exe`,
        `${drive}/qBittorrent/qbittorrent.exe`
      );
    }
    const env = getSafeEnv();
    if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Programs/qBittorrent/qbittorrent.exe"));
    if (env.USERPROFILE) candidates.push(path.join(env.USERPROFILE, "scoop/apps/qbittorrent/current/qbittorrent.exe"));
  } else if (plat === "darwin") {
    const home = getSafeHomeDir();
    candidates.push("/Applications/qbittorrent.app/Contents/MacOS/qbittorrent");
    if (home) candidates.push(path.join(home, "Applications/qbittorrent.app/Contents/MacOS/qbittorrent"));
  } else {
    candidates.push("/usr/bin/qbittorrent", "/usr/local/bin/qbittorrent", "/snap/bin/qbittorrent");
  }
  return candidates;
}

function getQbCliCacheKey(plugin) {
  const enabled = plugin?.settings?.enableQbittorrentIntegration !== false;
  const customPath = String(plugin?.settings?.qbittorrentExecutablePath || "").trim();
  return `${enabled ? 1 : 0}|${customPath}`;
}

/**
 * 零子进程阻塞的即时 qB 状态读取：优先复用异步探测缓存，无缓存时仅做本地路径存在性快查（<1ms），绝不阻塞渲染线程
 */
function getCachedQbittorrentCliStatus(plugin) {
  const enabled = plugin?.settings?.enableQbittorrentIntegration !== false;
  if (!enabled || !isDesktopNodeAvailable()) {
    return {
      enabled: enabled && isDesktopNodeAvailable(),
      installed: false,
      running: false,
      pid: null,
      exePath: "",
      officialDownloadUrl: OFFICIAL_QBITTORRENT_URL,
      mobileEnv: !isDesktopNodeAvailable(),
      fromCache: true
    };
  }
  const cacheKey = getQbCliCacheKey(plugin);
  if (_qbCliStatusCache.value && _qbCliStatusCache.key === cacheKey) {
    return Object.assign({}, _qbCliStatusCache.value, { fromCache: true });
  }
  const exePath = probeFirstExistingPath(getQbCliCandidatePaths(plugin));
  return {
    enabled: true,
    installed: Boolean(exePath),
    running: false,
    pid: null,
    exePath,
    officialDownloadUrl: OFFICIAL_QBITTORRENT_URL,
    fromCache: false,
    probing: true
  };
}

async function detectQbittorrentCliStatusAsync(plugin, { forceRefresh = false } = {}) {
  const enabled = plugin?.settings?.enableQbittorrentIntegration !== false;
  if (!enabled || !isDesktopNodeAvailable()) {
    return {
      enabled: enabled && isDesktopNodeAvailable(),
      installed: false,
      running: false,
      pid: null,
      exePath: "",
      officialDownloadUrl: OFFICIAL_QBITTORRENT_URL,
      mobileEnv: !isDesktopNodeAvailable()
    };
  }
  const cacheKey = getQbCliCacheKey(plugin);
  if (
    !forceRefresh &&
    _qbCliStatusCache.value &&
    _qbCliStatusCache.key === cacheKey &&
    Date.now() - _qbCliStatusCache.ts < QB_CLI_CACHE_TTL_MS
  ) {
    return Object.assign({}, _qbCliStatusCache.value);
  }

  const plat = typeof process !== "undefined" ? process.platform : "";
  let exePath = probeFirstExistingPath(getQbCliCandidatePaths(plugin));
  if (!exePath && isWinPlatform()) {
    exePath = await probeWindowsUninstallRegistryAsync(
      [
        "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\qBittorrent",
        "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\qBittorrent",
        "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\qBittorrent"
      ],
      /([A-Za-z]:\\[^"\r\n,]+qbittorrent\.exe)/i
    );
  } else if (!exePath && plat && plat !== "win32") {
    const whichOut = String(await execAsyncSafe("which qbittorrent", { timeout: 1000 })).trim();
    if (whichOut) {
      try {
        if (fs.existsSync(whichOut)) exePath = path.normalize(whichOut);
      } catch (_) {}
    }
  }

  let running = false;
  let pid = null;
  if (exePath && isWinPlatform()) {
    const taskOut = await execAsyncSafe('tasklist /FI "IMAGENAME eq qbittorrent.exe" /FO CSV /NH', { timeout: 1500 });
    const m = String(taskOut || "").match(/"qbittorrent\.exe","(\d+)"/i);
    if (m && m[1]) {
      running = true;
      pid = Number(m[1]);
    }
  } else if (exePath && plat && plat !== "win32") {
    const pgrepOut = String(await execAsyncSafe("pgrep -ix qbittorrent", { timeout: 1200 })).trim();
    const firstPid = Number(pgrepOut.split(/\s+/)[0]);
    if (Number.isFinite(firstPid) && firstPid > 0) {
      running = true;
      pid = firstPid;
    }
  }

  const result = {
    enabled: true,
    installed: Boolean(exePath),
    running,
    pid,
    exePath,
    officialDownloadUrl: OFFICIAL_QBITTORRENT_URL
  };
  _qbCliStatusCache.key = cacheKey;
  _qbCliStatusCache.ts = Date.now();
  _qbCliStatusCache.value = result;
  return Object.assign({}, result);
}

function detectQbittorrentCliStatus(plugin, { forceRefresh = false } = {}) {
  const enabled = plugin?.settings?.enableQbittorrentIntegration !== false;
  if (!enabled || !isDesktopNodeAvailable()) {
    return {
      enabled: enabled && isDesktopNodeAvailable(),
      installed: false,
      running: false,
      pid: null,
      exePath: "",
      officialDownloadUrl: OFFICIAL_QBITTORRENT_URL,
      mobileEnv: !isDesktopNodeAvailable()
    };
  }
  const cacheKey = getQbCliCacheKey(plugin);
  if (
    !forceRefresh &&
    _qbCliStatusCache.value &&
    _qbCliStatusCache.key === cacheKey &&
    Date.now() - _qbCliStatusCache.ts < QB_CLI_CACHE_TTL_MS
  ) {
    return Object.assign({}, _qbCliStatusCache.value);
  }

  const plat = typeof process !== "undefined" ? process.platform : "";
  let exePath = probeFirstExistingPath(getQbCliCandidatePaths(plugin));
  if (!exePath && isWinPlatform()) {
    exePath = probeWindowsUninstallRegistry(
      [
        "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\qBittorrent",
        "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\qBittorrent",
        "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\qBittorrent"
      ],
      /([A-Za-z]:\\[^"\r\n,]+qbittorrent\.exe)/i
    );
  } else if (!exePath && plat && plat !== "win32") {
    try {
      const whichOut = String(
        execSyncSafe("which qbittorrent", {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 1000
        }) || ""
      ).trim();
      if (whichOut && fs.existsSync(whichOut)) exePath = path.normalize(whichOut);
    } catch (_) {}
  }

  let running = false;
  let pid = null;
  if (exePath && isWinPlatform()) {
    try {
      const taskOut = execSyncSafe('tasklist /FI "IMAGENAME eq qbittorrent.exe" /FO CSV /NH', {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 1400
      });
      const m = String(taskOut || "").match(/"qbittorrent\.exe","(\d+)"/i);
      if (m && m[1]) {
        running = true;
        pid = Number(m[1]);
      }
    } catch (_) {}
  } else if (exePath && plat && plat !== "win32") {
    try {
      const pgrepOut = String(
        execSyncSafe("pgrep -ix qbittorrent", {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 1200
        }) || ""
      ).trim();
      const firstPid = Number(pgrepOut.split(/\s+/)[0]);
      if (Number.isFinite(firstPid) && firstPid > 0) {
        running = true;
        pid = firstPid;
      }
    } catch (_) {}
  }

  const result = {
    enabled: true,
    installed: Boolean(exePath),
    running,
    pid,
    exePath,
    officialDownloadUrl: OFFICIAL_QBITTORRENT_URL
  };
  _qbCliStatusCache.key = cacheKey;
  _qbCliStatusCache.ts = Date.now();
  _qbCliStatusCache.value = result;
  return result;
}

function detectDesktopClientExecutable(adapterId) {
  if (!isDesktopNodeAvailable()) return "";
  const plat = typeof process !== "undefined" ? process.platform : "";
  const env = getSafeEnv();
  const drives = ["C:", "D:", "E:", "F:"];
  const candidates = [];

  if (adapterId === "bitcomet") {
    if (plat === "win32") {
      for (const d of drives) {
        try {
          if (!fs.existsSync(`${d}/`)) continue;
        } catch (_) {
          continue;
        }
        candidates.push(
          `${d}/Program Files/BitComet/BitComet.exe`,
          `${d}/Program Files (x86)/BitComet/BitComet.exe`,
          `${d}/BitComet/BitComet.exe`
        );
      }
      if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Programs/BitComet/BitComet.exe"));
    } else if (plat === "darwin") {
      candidates.push("/Applications/BitComet.app");
    }
    return (
      probeFirstExistingPath(candidates) ||
      probeWindowsUninstallRegistry(
        [
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BitComet_x64",
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BitComet",
          "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BitComet"
        ],
        /([A-Za-z]:\\[^"\r\n,]+BitComet\.exe)/i
      )
    );
  }

  if (adapterId === "thunder") {
    if (plat === "win32") {
      for (const d of drives) {
        try {
          if (!fs.existsSync(`${d}/`)) continue;
        } catch (_) {
          continue;
        }
        candidates.push(
          `${d}/Program Files (x86)/Thunder Network/Thunder/Program/ThunderStart.exe`,
          `${d}/Program Files (x86)/Thunder Network/Thunder/Program/Thunder.exe`,
          `${d}/Program Files/Thunder Network/Thunder/Program/ThunderStart.exe`,
          `${d}/Thunder/Program/ThunderStart.exe`,
          `${d}/Thunder/Program/Thunder.exe`
        );
      }
    } else if (plat === "darwin") {
      candidates.push("/Applications/Thunder.app");
    }
    return (
      probeFirstExistingPath(candidates) ||
      probeWindowsUninstallRegistry(
        [
          "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\thunder_is1",
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Thunder"
        ],
        /([A-Za-z]:\\[^"\r\n,]+Thunder(?:Start)?\.exe)/i
      )
    );
  }

  if (adapterId === "fdm") {
    if (plat === "win32") {
      for (const d of drives) {
        try {
          if (!fs.existsSync(`${d}/`)) continue;
        } catch (_) {
          continue;
        }
        candidates.push(
          `${d}/Program Files/Softdeluxe/Free Download Manager/fdm.exe`,
          `${d}/Program Files (x86)/Softdeluxe/Free Download Manager/fdm.exe`,
          `${d}/Free Download Manager/fdm.exe`
        );
      }
      if (env.LOCALAPPDATA) {
        candidates.push(path.join(env.LOCALAPPDATA, "Softdeluxe/Free Download Manager/fdm.exe"));
      }
    } else if (plat === "darwin") {
      candidates.push("/Applications/Free Download Manager.app");
    }
    return probeFirstExistingPath(candidates);
  }

  if (adapterId === "motrix_app") {
    if (plat === "win32") {
      for (const d of drives) {
        try {
          if (!fs.existsSync(`${d}/`)) continue;
        } catch (_) {
          continue;
        }
        candidates.push(
          `${d}/Program Files/Motrix/Motrix.exe`,
          `${d}/Program Files (x86)/Motrix/Motrix.exe`,
          `${d}/Motrix/Motrix.exe`
        );
      }
      if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Programs/Motrix/Motrix.exe"));
    } else if (plat === "darwin") {
      candidates.push("/Applications/Motrix.app");
    }
    return probeFirstExistingPath(candidates);
  }

  return "";
}

async function detectDesktopClientExecutableAsync(adapterId, { forceRefresh = false } = {}) {
  if (!isDesktopNodeAvailable()) return "";
  const id = String(adapterId || "").trim();
  const cached = _desktopExeCache.get(id);
  if (!forceRefresh && cached && Date.now() - cached.ts < DESKTOP_EXE_CACHE_TTL_MS) {
    return cached.value;
  }

  const plat = typeof process !== "undefined" ? process.platform : "";
  const env = getSafeEnv();
  const drives = ["C:", "D:", "E:", "F:"];
  const candidates = [];
  let found = "";

  if (id === "bitcomet") {
    if (plat === "win32") {
      for (const d of drives) {
        try { if (!fs.existsSync(`${d}/`)) continue; } catch (_) { continue; }
        candidates.push(
          `${d}/Program Files/BitComet/BitComet.exe`,
          `${d}/Program Files (x86)/BitComet/BitComet.exe`,
          `${d}/BitComet/BitComet.exe`
        );
      }
      if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Programs/BitComet/BitComet.exe"));
    } else if (plat === "darwin") {
      candidates.push("/Applications/BitComet.app");
    }
    found =
      probeFirstExistingPath(candidates) ||
      (await probeWindowsUninstallRegistryAsync(
        [
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BitComet_x64",
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BitComet",
          "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BitComet"
        ],
        /([A-Za-z]:\\[^"\r\n,]+BitComet\.exe)/i
      ));
  } else if (id === "thunder") {
    if (plat === "win32") {
      for (const d of drives) {
        try { if (!fs.existsSync(`${d}/`)) continue; } catch (_) { continue; }
        candidates.push(
          `${d}/Program Files (x86)/Thunder Network/Thunder/Program/ThunderStart.exe`,
          `${d}/Program Files (x86)/Thunder Network/Thunder/Program/Thunder.exe`,
          `${d}/Program Files/Thunder Network/Thunder/Program/ThunderStart.exe`,
          `${d}/Thunder/Program/ThunderStart.exe`,
          `${d}/Thunder/Program/Thunder.exe`
        );
      }
    } else if (plat === "darwin") {
      candidates.push("/Applications/Thunder.app");
    }
    found =
      probeFirstExistingPath(candidates) ||
      (await probeWindowsUninstallRegistryAsync(
        [
          "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\thunder_is1",
          "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Thunder"
        ],
        /([A-Za-z]:\\[^"\r\n,]+Thunder(?:Start)?\.exe)/i
      ));
  } else if (id === "fdm") {
    if (plat === "win32") {
      for (const d of drives) {
        try { if (!fs.existsSync(`${d}/`)) continue; } catch (_) { continue; }
        candidates.push(
          `${d}/Program Files/Softdeluxe/Free Download Manager/fdm.exe`,
          `${d}/Program Files (x86)/Softdeluxe/Free Download Manager/fdm.exe`,
          `${d}/Free Download Manager/fdm.exe`
        );
      }
      if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Softdeluxe/Free Download Manager/fdm.exe"));
    } else if (plat === "darwin") {
      candidates.push("/Applications/Free Download Manager.app");
    }
    found = probeFirstExistingPath(candidates);
  } else if (id === "motrix_app") {
    if (plat === "win32") {
      for (const d of drives) {
        try { if (!fs.existsSync(`${d}/`)) continue; } catch (_) { continue; }
        candidates.push(
          `${d}/Program Files/Motrix/Motrix.exe`,
          `${d}/Program Files (x86)/Motrix/Motrix.exe`,
          `${d}/Motrix/Motrix.exe`
        );
      }
      if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Programs/Motrix/Motrix.exe"));
    } else if (plat === "darwin") {
      candidates.push("/Applications/Motrix.app");
    }
    found = probeFirstExistingPath(candidates);
  }

  _desktopExeCache.set(id, { ts: Date.now(), value: found });
  return found;
}

/**
 * 测试 RPC / WebUI / 本机下载器连接状态
 */
async function testDownloaderConnection(plugin, adapterId, cfg = {}) {
  const started = Date.now();
  const id = String(adapterId || "").trim();

  if (id === "qb_cli") {
    const st = await detectQbittorrentCliStatusAsync(plugin, { forceRefresh: Boolean(cfg.forceRefresh) });
    if (!st.installed) {
      return {
        ok: false,
        adapterId: id,
        latencyMs: Date.now() - started,
        message: "未在本机探测到 qBittorrent，可在设置中指定程序路径或改用其他下载方式。"
      };
    }
    return {
      ok: true,
      adapterId: id,
      running: st.running,
      exePath: st.exePath,
      latencyMs: Date.now() - started,
      message: st.running
        ? `已检测到 qBittorrent 正在运行（${st.exePath}）`
        : `已检测到本机 qBittorrent（点击下载时自动唤起）`
    };
  }

  if (id === "qb_webui") {
    const baseUrl = getEffectiveQbWebUiUrl(plugin, cfg);
    const username = cfg.username !== undefined ? cfg.username : plugin?.settings?.qbWebUiUsername || "";
    const password = cfg.password !== undefined ? cfg.password : plugin?.settings?.qbWebUiPassword || "";
    if (!/^https?:\/\//i.test(baseUrl)) {
      return { ok: false, adapterId: id, message: "请输入以 http:// 或 https:// 开头的 qBittorrent WebUI 地址" };
    }
    try {
      let cookie = "";
      let verResp = await sendDownloaderHttpRequest({
        url: `${baseUrl}/api/v2/app/version`,
        method: "GET",
        timeoutMs: Number(cfg.timeoutMs) || 3500
      });
      if (verResp.status === 403 || verResp.status === 401) {
        if (!username && !password) {
          return {
            ok: false,
            adapterId: id,
            latencyMs: Date.now() - started,
            message: "qBittorrent WebUI 需要登录验证，请填写用户名与密码（或在 qB 设置中勾选“对本地主机跳过验证”）。"
          };
        }
        const loginRes = await loginQbWebUi(baseUrl, username, password, Number(cfg.timeoutMs) || 3500);
        if (!loginRes.ok) {
          return { ok: false, adapterId: id, latencyMs: Date.now() - started, message: loginRes.error };
        }
        cookie = loginRes.cookie;
        verResp = await sendDownloaderHttpRequest({
          url: `${baseUrl}/api/v2/app/version`,
          method: "GET",
          headers: cookie ? { Cookie: cookie } : {},
          timeoutMs: Number(cfg.timeoutMs) || 3500
        });
      }
      if (verResp.status >= 200 && verResp.status < 300 && verResp.text) {
        const version = verResp.text.trim();
        return {
          ok: true,
          adapterId: id,
          version,
          latencyMs: Date.now() - started,
          message: `连接成功 · qBittorrent WebUI ${version}（${Date.now() - started}ms）`
        };
      }
      return {
        ok: false,
        adapterId: id,
        latencyMs: Date.now() - started,
        message: `WebUI 返回异常状态（HTTP ${verResp.status}），请确认已在 qBittorrent 设置中启用 WebUI。`
      };
    } catch (err) {
      return {
        ok: false,
        adapterId: id,
        latencyMs: Date.now() - started,
        message: `无法连接 ${baseUrl}（${err?.message || "服务未启动或端口不同"}）`
      };
    }
  }

  if (id === "aria2_rpc") {
    const rpcUrl = getEffectiveAria2RpcUrl(plugin, cfg);
    const secret = cfg.secret !== undefined ? cfg.secret : plugin?.settings?.aria2RpcSecret || "";
    if (!/^https?:\/\//i.test(rpcUrl)) {
      return { ok: false, adapterId: id, message: "请输入有效的 JSON-RPC 地址（如 http://127.0.0.1:16800/jsonrpc）" };
    }
    try {
      const payload = buildAria2GetVersionPayload(secret, `bm-test-${Date.now()}`);
      const resp = await sendDownloaderHttpRequest({
        url: rpcUrl,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: Number(cfg.timeoutMs) || 3500
      });
      let json = null;
      try {
        json = JSON.parse(resp.text || "{}");
      } catch (_) {}
      if (resp.status >= 200 && resp.status < 300 && json && json.result && json.result.version) {
        const isMotrixPort = /:16800\b/.test(rpcUrl);
        return {
          ok: true,
          adapterId: id,
          version: String(json.result.version),
          latencyMs: Date.now() - started,
          message: `连接成功 · ${isMotrixPort ? "Motrix / " : ""}Aria2 ${json.result.version}（${Date.now() - started}ms）`
        };
      }
      const rpcErr = json?.error?.message || `HTTP ${resp.status}`;
      return {
        ok: false,
        adapterId: id,
        latencyMs: Date.now() - started,
        message: /Unauthorized/i.test(rpcErr)
          ? "RPC 密钥验证失败，请核对 Aria2 / Motrix 密钥。"
          : `RPC 接口响应异常：${rpcErr}`
      };
    } catch (err) {
      return {
        ok: false,
        adapterId: id,
        latencyMs: Date.now() - started,
        message: `无法连接 ${rpcUrl}（请先启动 Motrix 或 Aria2，${err?.message || "连接被拒绝"}）`
      };
    }
  }

  if (id === "bitcomet" || id === "thunder" || id === "fdm") {
    const exePath = await detectDesktopClientExecutableAsync(id, { forceRefresh: Boolean(cfg.forceRefresh) });
    const meta = getDownloaderMeta(id);
    return {
      ok: Boolean(exePath),
      adapterId: id,
      exePath,
      latencyMs: Date.now() - started,
      message: exePath
        ? `已探测到 ${meta.name}（${exePath}）`
        : `未在常见安装目录找到 ${meta.name}，下载时将通过系统协议尝试唤起并复制保存路径`
    };
  }

  return {
    ok: true,
    adapterId: id,
    latencyMs: Date.now() - started,
    message: `${getDownloaderMeta(id).name} 已就绪`
  };
}

function getAllDownloadersCacheKey(plugin, probeRpc) {
  return [
    getQbCliCacheKey(plugin),
    getEffectiveQbWebUiUrl(plugin),
    getEffectiveAria2RpcUrl(plugin),
    probeRpc ? 1 : 0
  ].join("|");
}

function getCachedAllDownloaders(plugin) {
  if (isMobileEnv() || !isDesktopNodeAvailable()) return null;
  if (_allDownloadersCache.value && Array.isArray(_allDownloadersCache.value)) {
    return _allDownloadersCache.value.slice();
  }
  return null;
}

/**
 * 并发探测本机所有可用下载工具（100% 异步零阻塞 + TTL 缓存，绝不卡主线程）
 */
async function detectAllDownloaders(plugin, options = {}) {
  const mobile = isMobileEnv() || !isDesktopNodeAvailable();
  if (mobile) {
    return DOWNLOADER_CATALOG.map((meta) => ({
      ...meta,
      available: meta.id === "magnet_copy" || (!meta.desktopOnly && meta.id !== "qb_cli"),
      installed: meta.id === "magnet_copy",
      running: meta.id === "magnet_copy",
      recommended: meta.id === "magnet_copy",
      exePath: "",
      statusLabel: meta.id === "magnet_copy" ? "移动端推荐" : "远程直连（需填局域网地址）"
    }));
  }

  const probeRpc = options.probeNetwork !== false;
  const forceRefresh = Boolean(options.forceRefresh);
  const cacheKey = getAllDownloadersCacheKey(plugin, probeRpc);
  if (
    !forceRefresh &&
    _allDownloadersCache.value &&
    _allDownloadersCache.key === cacheKey &&
    Date.now() - _allDownloadersCache.ts < ALL_DOWNLOADERS_CACHE_TTL_MS
  ) {
    return _allDownloadersCache.value.slice();
  }

  const [qbCli, motrixExe, bitcometExe, thunderExe, fdmExe, aria2Probe, qbWebUiProbe] = await Promise.all([
    detectQbittorrentCliStatusAsync(plugin, { forceRefresh }).catch(() => getCachedQbittorrentCliStatus(plugin)),
    detectDesktopClientExecutableAsync("motrix_app", { forceRefresh }).catch(() => ""),
    detectDesktopClientExecutableAsync("bitcomet", { forceRefresh }).catch(() => ""),
    detectDesktopClientExecutableAsync("thunder", { forceRefresh }).catch(() => ""),
    detectDesktopClientExecutableAsync("fdm", { forceRefresh }).catch(() => ""),
    probeRpc
      ? testDownloaderConnection(plugin, "aria2_rpc", { timeoutMs: 900 }).catch(() => ({ ok: false }))
      : Promise.resolve({ ok: false, version: "" }),
    probeRpc
      ? testDownloaderConnection(plugin, "qb_webui", { timeoutMs: 900 }).catch(() => ({ ok: false }))
      : Promise.resolve({ ok: false, version: "" })
  ]);

  const results = DOWNLOADER_CATALOG.map((meta) => {
    if (meta.id === "qb_cli") {
      return {
        ...meta,
        installed: qbCli.installed,
        running: qbCli.running,
        available: qbCli.installed,
        recommended: qbCli.installed,
        exePath: qbCli.exePath,
        statusLabel: qbCli.running ? "运行中 · 推荐" : qbCli.installed ? "已安装 · 推荐" : "未检测到"
      };
    }
    if (meta.id === "qb_webui") {
      return {
        ...meta,
        installed: Boolean(qbWebUiProbe.ok),
        running: Boolean(qbWebUiProbe.ok),
        available: true,
        recommended: Boolean(qbWebUiProbe.ok && !qbCli.installed),
        exePath: "",
        version: qbWebUiProbe.version || "",
        statusLabel: qbWebUiProbe.ok ? `已连通 ${qbWebUiProbe.version || ""}`.trim() : "需开启 WebUI"
      };
    }
    if (meta.id === "aria2_rpc") {
      const installed = Boolean(aria2Probe.ok || motrixExe);
      return {
        ...meta,
        installed,
        running: Boolean(aria2Probe.ok),
        available: true,
        recommended: Boolean(aria2Probe.ok || (!qbCli.installed && motrixExe)),
        exePath: motrixExe,
        version: aria2Probe.version || "",
        statusLabel: aria2Probe.ok
          ? `RPC 已连通 ${aria2Probe.version || ""}`.trim()
          : motrixExe
          ? "已装 Motrix（启动后直连）"
          : "需启动 Motrix / Aria2"
      };
    }
    if (meta.id === "bitcomet") {
      return {
        ...meta,
        installed: Boolean(bitcometExe),
        running: false,
        available: true,
        recommended: Boolean(bitcometExe && !qbCli.installed && !aria2Probe.ok),
        exePath: bitcometExe,
        statusLabel: bitcometExe ? "已安装" : "未检测到"
      };
    }
    if (meta.id === "thunder") {
      return {
        ...meta,
        installed: Boolean(thunderExe),
        running: false,
        available: true,
        recommended: Boolean(thunderExe && !qbCli.installed && !aria2Probe.ok && !bitcometExe),
        exePath: thunderExe,
        statusLabel: thunderExe ? "已安装" : "未检测到"
      };
    }
    if (meta.id === "fdm") {
      return {
        ...meta,
        installed: Boolean(fdmExe),
        running: false,
        available: true,
        recommended: Boolean(fdmExe && !qbCli.installed && !aria2Probe.ok),
        exePath: fdmExe,
        statusLabel: fdmExe ? "已安装" : "未检测到"
      };
    }
    if (meta.id === "system_bt") {
      return {
        ...meta,
        installed: true,
        running: false,
        available: true,
        recommended: false,
        exePath: "",
        statusLabel: "系统通用"
      };
    }
    return {
      ...meta,
      installed: true,
      running: true,
      available: true,
      recommended: !qbCli.installed && !aria2Probe.ok && !qbWebUiProbe.ok && !bitcometExe && !thunderExe && !fdmExe,
      exePath: "",
      statusLabel: "网盘通用"
    };
  });

  _allDownloadersCache.key = cacheKey;
  _allDownloadersCache.ts = Date.now();
  _allDownloadersCache.value = results.slice();
  return results;
}

/**
 * 静默预热本机下载器与 WebUI 探测缓存（仅在空闲时调用，避免首次点击下载弹窗卡顿）
 */
function preloadDownloaderCache(plugin) {
  if (isMobileEnv() || !isDesktopNodeAvailable()) return Promise.resolve(null);
  if (_allDownloadersCache.value && Date.now() - _allDownloadersCache.ts < ALL_DOWNLOADERS_CACHE_TTL_MS) {
    return Promise.resolve(_allDownloadersCache.value.slice());
  }
  if (_downloaderPreloadInFlight) return _downloaderPreloadInFlight;
  _downloaderPreloadInFlight = detectAllDownloaders(plugin, { probeNetwork: true })
    .catch(() => null)
    .finally(() => {
      _downloaderPreloadInFlight = null;
    });
  return _downloaderPreloadInFlight;
}

/**
 * 解析当前作品实际生效的下载器 ID（遵循全局默认 + 单番覆写 + 跨端兜底）
 */
function resolveActiveDownloaderId(plugin, item, detectedList = null) {
  const mobile = isMobileEnv() || !isDesktopNodeAvailable();
  const resolved = preferenceCascade.resolveAnimePreferences(plugin, item);
  const chosen = resolved.effective.downloaderId || "auto";

  if (mobile) {
    if (chosen === "qb_webui" || chosen === "aria2_rpc") return chosen;
    return "magnet_copy";
  }

  if (chosen !== "auto" && CATALOG_BY_ID.has(chosen)) {
    return chosen;
  }

  // auto 智能挑选
  if (Array.isArray(detectedList) && detectedList.length > 0) {
    const byId = new Map(detectedList.map((d) => [d.id, d]));
    if (byId.get("qb_cli")?.installed && plugin?.settings?.enableQbittorrentIntegration !== false) return "qb_cli";
    if (byId.get("aria2_rpc")?.running) return "aria2_rpc";
    if (byId.get("qb_webui")?.running) return "qb_webui";
    if (byId.get("aria2_rpc")?.installed) return "aria2_rpc";
    if (byId.get("bitcomet")?.installed) return "bitcomet";
    if (byId.get("fdm")?.installed) return "fdm";
    if (byId.get("thunder")?.installed) return "thunder";
    return "magnet_copy";
  }

  const qbSt = detectQbittorrentCliStatus(plugin);
  if (qbSt.enabled && qbSt.installed) return "qb_cli";
  return "magnet_copy";
}

/**
 * 获取各档位 100% 诚实的按钮主文案与说明（绝不虚报自动存目录或自动追更能力）
 */
function getDownloaderActionCopy(adapterId, opts = {}) {
  const meta = getDownloaderMeta(adapterId);
  const count = Math.max(0, Number(opts.count) || 0);
  const isPack = Boolean(opts.isPack);
  const packSizeText = String(opts.packSizeText || "").trim();
  const epRangeText = String(opts.epRangeText || "").trim();

  if (meta.tier === 1) {
    return {
      tier: 1,
      batchLabel: isPack
        ? `下载季度全集包${packSizeText ? ` (${packSizeText})` : ""}`
        : `下载未看的 ${count} 集${epRangeText ? `（${epRangeText}）` : ""}`,
      singleLabel: isPack ? "直连下载合集" : "直连下载",
      hint: `由 ${meta.shortName} 自动建目录并保存至番剧文件夹`,
      canAutoFollow: true
    };
  }
  if (meta.tier === 2) {
    return {
      tier: 2,
      batchLabel: isPack
        ? "唤起下载全集包（自动复制路径）"
        : `唤起下载未看 ${count} 集（自动复制路径）`,
      singleLabel: isPack ? "唤起下载（复制路径）" : "唤起下载",
      hint: "会自动建好番剧文件夹并复制路径到剪贴板，在下载框直接粘贴保存位置即可",
      canAutoFollow: false
    };
  }
  return {
    tier: 3,
    batchLabel: isPack ? "复制全集包磁力" : `复制未看 ${count} 集磁力`,
    singleLabel: "复制磁力",
    hint: "复制净化磁力链接（多集按行分隔），可直接粘贴到夸克 / 115 / PikPak 网盘或手机下载器离线",
    canAutoFollow: false
  };
}

/* ============================== 统一三档下载投递 ============================== */

async function dispatchDownloadTargets(plugin, item, rawTargets, options = {}) {
  const targets = (Array.isArray(rawTargets) ? rawTargets : [rawTargets]).filter(Boolean);
  if (targets.length === 0) {
    return { ok: false, reason: "没有可处理的下载资源" };
  }

  const adapterId = options.adapterId || resolveActiveDownloaderId(plugin, item, options.detectedList);
  const meta = getDownloaderMeta(adapterId);

  const ensureFolderFn = typeof options.ensureFolderFn === "function" ? options.ensureFolderFn : null;
  const tryCacheTorrentFn = typeof options.tryCacheTorrentFn === "function" ? options.tryCacheTorrentFn : null;
  const enrichMagnetFn =
    typeof options.enrichMagnetFn === "function" ? options.enrichMagnetFn : (m) => String(m || "").trim();
  const compactMagnetFn =
    typeof options.compactMagnetFn === "function"
      ? options.compactMagnetFn
      : (ep) => String(ep?.magnetUrl || "").trim();

  // 先处理第三档：纯净磁力复制（无需建本地文件夹）
  if (adapterId === "magnet_copy") {
    const magnets = targets
      .map((t) => (typeof t === "string" ? t.trim() : compactMagnetFn(t)))
      .filter(Boolean);
    if (magnets.length === 0) {
      return { ok: false, adapterId, tier: 3, reason: "当前条目缺少可用磁力链接" };
    }
    const text = magnets.join("\n");
    const copied = await copyTextSafe(text);
    return {
      ok: copied,
      adapterId,
      tier: 3,
      dispatchedCount: magnets.length,
      copiedCount: magnets.length,
      copiedText: text,
      reason: copied ? "" : "未能写入剪贴板，请重试",
      userNotice: copied
        ? magnets.length > 1
          ? `已复制 ${magnets.length} 条净化磁力（每行一条），可直接粘贴至网盘离线或手机下载器`
          : "已复制净化磁力链接，可粘贴至夸克 / 115 / PikPak 网盘离线下载"
        : "复制磁力失败，请重试"
    };
  }

  // 解析并确保番剧保存目录（第一档与第二档桌面端）
  let savePath = "";
  const resolvedPrefs = preferenceCascade.resolveAnimePreferences(plugin, item);
  const customTargetPath = String(options.savePath || resolvedPrefs.effective.saveFolder || "").trim();
  const shouldCreateDir = isDesktopNodeAvailable() && plugin?.settings?.qbittorrentAutoCreateFolder !== false;

  if (ensureFolderFn && isDesktopNodeAvailable()) {
    const folderRes = await ensureFolderFn(plugin, item, shouldCreateDir, customTargetPath);
    if (shouldCreateDir && !folderRes.ok) {
      return {
        ok: false,
        adapterId,
        tier: meta.tier,
        reason: folderRes.error || "无法创建本地动画保存目录，请先确认「新下载默认保存目录」"
      };
    }
    savePath = folderRes.targetPath || customTargetPath;
  } else {
    savePath = customTargetPath;
  }
  const nativeSavePath = savePath && isDesktopNodeAvailable() ? path.normalize(savePath) : savePath;

  // 第一档 A：qBittorrent 本地 CLI
  if (adapterId === "qb_cli") {
    const qbStatus = detectQbittorrentCliStatus(plugin);
    if (!qbStatus.enabled || !qbStatus.installed || !qbStatus.exePath) {
      return { ok: false, adapterId, tier: 1, reason: "qb_unavailable", qbStatus };
    }

    let torrentFileHitCount = 0;
    const resolvedArgs = await Promise.all(
      targets.map(async (t) => {
        if (typeof t === "string") return t.startsWith("magnet:?") ? enrichMagnetFn(t) : t;
        if (tryCacheTorrentFn) {
          const cached = await tryCacheTorrentFn(t, 2800).catch(() => "");
          if (cached && fs.existsSync(cached)) {
            torrentFileHitCount++;
            return path.normalize(cached);
          }
        }
        if (t.magnetUrl) return enrichMagnetFn(t.magnetUrl);
        return t.torrentUrl || "";
      })
    );
    const urls = resolvedArgs.filter(Boolean);
    if (urls.length === 0) {
      return { ok: false, adapterId, tier: 1, reason: "没有可投递的磁力或种子链接" };
    }

    const skipDialog =
      options.skipDialog !== undefined
        ? Boolean(options.skipDialog)
        : plugin?.settings?.qbittorrentSkipDialog !== false;
    const cliArgs = [];
    if (nativeSavePath) cliArgs.push(`--save-path=${nativeSavePath}`);
    cliArgs.push(`--skip-dialog=${skipDialog ? "true" : "false"}`);
    if (options.addStopped) cliArgs.push("--add-stopped=true");
    cliArgs.push(...urls);

    try {
      const child = spawnSafe(qbStatus.exePath, cliArgs, {
        detached: true,
        stdio: "ignore",
        windowsHide: false
      });
      child.unref();
      return {
        ok: true,
        adapterId,
        tier: 1,
        dispatchedCount: urls.length,
        torrentFileHitCount,
        savePath,
        wasRunning: qbStatus.running,
        userNotice: `已发送 ${urls.length} 项任务至 qBittorrent，保存至番剧目录`
      };
    } catch (err) {
      return { ok: false, adapterId, tier: 1, reason: err?.message || "启动 qBittorrent 失败", qbStatus };
    }
  }

  // 第一档 B：qBittorrent WebUI HTTP API
  if (adapterId === "qb_webui") {
    const baseUrl = getEffectiveQbWebUiUrl(plugin, options);
    const username = options.username !== undefined ? options.username : plugin?.settings?.qbWebUiUsername || "";
    const password = options.password !== undefined ? options.password : plugin?.settings?.qbWebUiPassword || "";
    if (!/^https?:\/\//i.test(baseUrl)) {
      return { ok: false, adapterId, tier: 1, reason: "请先配置有效的 qBittorrent WebUI 地址" };
    }

    const payloadTargets = [];
    let torrentFileHitCount = 0;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (typeof t === "string") {
        payloadTargets.push(t.startsWith("magnet:?") ? enrichMagnetFn(t) : t);
        continue;
      }
      let addedBinary = false;
      if (tryCacheTorrentFn && isDesktopNodeAvailable()) {
        const cached = await tryCacheTorrentFn(t, 2600).catch(() => "");
        if (cached && fs.existsSync(cached)) {
          try {
            const bytes = fs.readFileSync(cached);
            if (bytes && bytes.length > 120) {
              payloadTargets.push({
                torrentBytes: bytes,
                fileName: `${t.infoHash || `ep_${i + 1}`}.torrent`
              });
              torrentFileHitCount++;
              addedBinary = true;
            }
          } catch (_) {}
        }
      }
      if (!addedBinary) {
        const uri = t.magnetUrl ? enrichMagnetFn(t.magnetUrl) : t.torrentUrl || "";
        if (uri) payloadTargets.push(uri);
      }
    }

    const reqPack = buildQbWebUiAddRequest(payloadTargets, nativeSavePath, {
      addStopped: Boolean(options.addStopped)
    });
    if (reqPack.totalCount === 0) {
      return { ok: false, adapterId, tier: 1, reason: "没有可发送至 qB WebUI 的磁力或种子" };
    }

    try {
      let cookie = "";
      if (username || password) {
        const loginRes = await loginQbWebUi(baseUrl, username, password, 4500);
        if (!loginRes.ok) {
          return { ok: false, adapterId, tier: 1, reason: loginRes.error };
        }
        cookie = loginRes.cookie;
      }
      const headers = {
        "Content-Type": reqPack.contentType,
        Referer: baseUrl
      };
      if (cookie) headers.Cookie = cookie;

      const resp = await sendDownloaderHttpRequest({
        url: `${baseUrl}/api/v2/torrents/add`,
        method: "POST",
        headers,
        body: reqPack.body,
        timeoutMs: 6500
      });
      if (resp.status === 403 || resp.status === 401) {
        return {
          ok: false,
          adapterId,
          tier: 1,
          reason: "qBittorrent WebUI 拒绝访问，请检查用户名密码或本地跳过验证设置"
        };
      }
      if (resp.status >= 200 && resp.status < 300) {
        return {
          ok: true,
          adapterId,
          tier: 1,
          dispatchedCount: reqPack.totalCount,
          torrentFileHitCount,
          savePath,
          userNotice: `已通过 qBittorrent WebUI 投递 ${reqPack.totalCount} 项任务至番剧目录`
        };
      }
      return {
        ok: false,
        adapterId,
        tier: 1,
        reason: `qBittorrent WebUI 投递失败（HTTP ${resp.status}：${resp.text || "未知错误"}）`
      };
    } catch (err) {
      return {
        ok: false,
        adapterId,
        tier: 1,
        reason: `无法连接 qBittorrent WebUI（${err?.message || "连接失败"}）`
      };
    }
  }

  // 第一档 C：Aria2 / Motrix JSON-RPC
  if (adapterId === "aria2_rpc") {
    const rpcUrl = getEffectiveAria2RpcUrl(plugin, options);
    const secret = options.secret !== undefined ? options.secret : plugin?.settings?.aria2RpcSecret || "";
    if (!/^https?:\/\//i.test(rpcUrl)) {
      return { ok: false, adapterId, tier: 1, reason: "请先配置有效的 Motrix / Aria2 JSON-RPC 地址" };
    }

    let okCount = 0;
    let torrentFileHitCount = 0;
    let lastError = "";

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      let rpcPayload = null;
      if (typeof t === "object" && tryCacheTorrentFn && isDesktopNodeAvailable()) {
        const cached = await tryCacheTorrentFn(t, 2600).catch(() => "");
        if (cached && fs.existsSync(cached)) {
          try {
            const bytes = fs.readFileSync(cached);
            if (bytes && bytes.length > 120) {
              const b64 = typeof Buffer !== "undefined" ? Buffer.from(bytes).toString("base64") : "";
              if (b64) {
                rpcPayload = buildAria2AddTorrentPayload(b64, nativeSavePath, secret, `bm-tor-${Date.now()}-${i}`);
                torrentFileHitCount++;
              }
            }
          } catch (_) {}
        }
      }
      if (!rpcPayload) {
        const rawUri = typeof t === "string" ? t : t.magnetUrl ? enrichMagnetFn(t.magnetUrl) : t.torrentUrl || "";
        if (!rawUri) continue;
        rpcPayload = buildAria2AddUriPayload(rawUri, nativeSavePath, secret, `bm-uri-${Date.now()}-${i}`);
      }

      try {
        const resp = await sendDownloaderHttpRequest({
          url: rpcUrl,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(rpcPayload),
          timeoutMs: 5500
        });
        let json = null;
        try {
          json = JSON.parse(resp.text || "{}");
        } catch (_) {}
        if (resp.status >= 200 && resp.status < 300 && json && json.result) {
          okCount++;
        } else {
          lastError = json?.error?.message || `HTTP ${resp.status}`;
        }
      } catch (err) {
        lastError = err?.message || "无法连接 JSON-RPC";
      }
    }

    if (okCount > 0) {
      const isMotrix = /:16800\b/.test(rpcUrl);
      return {
        ok: true,
        adapterId,
        tier: 1,
        dispatchedCount: okCount,
        torrentFileHitCount,
        savePath,
        userNotice: `已通过 ${isMotrix ? "Motrix" : "Aria2"} RPC 直投 ${okCount} 项任务至番剧目录`
      };
    }
    return {
      ok: false,
      adapterId,
      tier: 1,
      reason: `Motrix / Aria2 投递失败：${lastError || "请确认客户端已启动且 RPC 端口正确"}`
    };
  }

  // 第二档：比特彗星 / 迅雷 / FDM / 系统默认 BT（建好番剧文件夹 + 自动复制路径 + 唤起客户端）
  if (meta.tier === 2) {
    const copiedPath = nativeSavePath ? await copyTextSafe(nativeSavePath) : false;
    const exePath = adapterId !== "system_bt" ? detectDesktopClientExecutable(adapterId) : "";
    let launched = 0;

    for (const t of targets) {
      let launchArg = "";
      if (typeof t === "object" && tryCacheTorrentFn && isDesktopNodeAvailable()) {
        const cached = await tryCacheTorrentFn(t, 2400).catch(() => "");
        if (cached && fs.existsSync(cached)) launchArg = path.normalize(cached);
      }
      if (!launchArg) {
        launchArg = typeof t === "string" ? t : t.magnetUrl ? enrichMagnetFn(t.magnetUrl) : t.torrentUrl || "";
      }
      if (!launchArg) continue;

      let opened = false;
      if (exePath && isDesktopNodeAvailable()) {
        try {
          const child = spawnSafe(exePath, [launchArg], {
            detached: true,
            stdio: "ignore",
            windowsHide: false
          });
          child.unref();
          opened = true;
        } catch (_) {}
      }
      if (!opened) {
        if (/^magnet:/i.test(launchArg) || /^https?:/i.test(launchArg)) {
          opened = openExternalUriSafe(launchArg);
        } else {
          opened = openLocalFileWithShell(launchArg) || openExternalUriSafe(launchArg);
        }
      }
      if (opened) launched++;
    }

    if (launched === 0) {
      return { ok: false, adapterId, tier: 2, reason: "未能唤起本地下载工具，请检查磁力/种子链接或改用磁力复制" };
    }

    return {
      ok: true,
      adapterId,
      tier: 2,
      dispatchedCount: launched,
      copiedSavePath: copiedPath ? nativeSavePath : "",
      savePath,
      userNotice: copiedPath
        ? `已唤起 ${meta.shortName}（${launched} 项），并已自动复制保存路径，请在下载框粘贴：\n${nativeSavePath}`
        : `已唤起 ${meta.shortName}（${launched} 项）`
    };
  }

  return { ok: false, adapterId, reason: "未知的下载器类型" };
}

/* ============================== 实时下载进度与卡种/异常状态遥测引擎 ============================== */

const _qbSidCache = new Map(); // baseUrl -> { cookie, ts }
const _qbWebUiOfflineCache = new Map(); // baseUrl -> ts
const QB_SID_TTL_MS = 8 * 60 * 1000;
const QB_OFFLINE_BACKOFF_MS = 45 * 1000;

function resetQbWebUiProbeCache(baseUrl = "") {
  if (baseUrl) {
    _qbWebUiOfflineCache.delete(baseUrl);
    _qbSidCache.delete(baseUrl);
  } else {
    _qbWebUiOfflineCache.clear();
    _qbSidCache.clear();
  }
}

function formatTransferSpeed(bytesPerSec) {
  const n = Number(bytesPerSec) || 0;
  if (n <= 0) return "0 B/s";
  if (n < 1024) return `${Math.round(n)} B/s`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 100 * 1024 ? 1 : 0)} KB/s`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

function formatTransferEta(etaSeconds) {
  const s = Number(etaSeconds);
  if (!Number.isFinite(s) || s <= 0 || s >= 8640000) return "";
  if (s < 60) return `约 ${Math.round(s)} 秒`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rem = Math.round(s % 60);
    return rem > 0 && m < 10 ? `约 ${m} 分 ${rem} 秒` : `约 ${m} 分钟`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h >= 24) return `约 ${Math.round(h / 24)} 天`;
  return m > 0 ? `约 ${h} 小时 ${m} 分` : `约 ${h} 小时`;
}

function classifyQbTorrentState(rawState, torrentObj = {}) {
  const st = String(rawState || "").trim();
  const progress = Math.max(0, Math.min(1, Number(torrentObj.progress) || 0));
  const pct = Math.round(progress * 100);
  const dlSpeed = Math.max(0, Number(torrentObj.dlspeed) || 0);
  const upSpeed = Math.max(0, Number(torrentObj.upspeed) || 0);
  const rawEta = Number(torrentObj.eta);
  const etaSec = Number.isFinite(rawEta) && rawEta > 0 && rawEta < 8640000 ? rawEta : null;
  const seeds = Math.max(0, Number(torrentObj.num_seeds) || 0);
  const totalSeeds = Math.max(seeds, Number(torrentObj.num_complete) || 0);
  const peers = Math.max(0, Number(torrentObj.num_leechs) || 0);
  const sizeBytes = Math.max(0, Number(torrentObj.total_size ?? torrentObj.size) || 0);
  const downloadedBytes = Math.max(0, Number(torrentObj.completed ?? torrentObj.downloaded) || Math.round(sizeBytes * progress));

  let status = "unknown";
  let label = "处理中";
  let tone = "info";
  let detail = "";
  let canPause = false;
  let canResume = false;
  let canReannounce = false;

  if (
    st === "uploading" ||
    st === "stalledUP" ||
    st === "pausedUP" ||
    st === "stoppedUP" ||
    st === "forcedUP" ||
    st === "queuedUP" ||
    st === "checkingUP" ||
    progress >= 0.9999
  ) {
    status = "completed";
    label = "已完成";
    tone = "ok";
    detail = upSpeed > 0 ? `已下完 · 做种中 (${formatTransferSpeed(upSpeed)})` : "已完成下载，等待目录刷新";
  } else if (st === "error" || st === "missingFiles") {
    status = "error";
    label = st === "missingFiles" ? "文件缺失" : "下载出错";
    tone = "err";
    detail = st === "missingFiles" ? "目标文件被移动或删除，请在 qBittorrent 核查路径" : "客户端报告任务异常，请检查磁盘空间或权限";
    canResume = true;
  } else if (st === "metaDL" || st === "forcedMetaDL") {
    status = "metadata";
    label = "拉取元数据";
    tone = "info";
    detail = "正在从磁力网络拉取种子信息，如长期卡住可尝试重连节点或换其他字幕组";
    canPause = true;
    canReannounce = true;
  } else if (st === "pausedDL" || st === "stoppedDL") {
    status = "paused";
    label = pct > 0 ? `已暂停 ${pct}%` : "已暂停";
    tone = "warn";
    detail = pct > 0 ? `任务已在 qBittorrent 暂停（已完成 ${pct}%）` : "任务已暂停，点击继续即可恢复下载";
    canResume = true;
  } else if (st === "stalledDL" || ((st === "downloading" || st === "forcedDL") && dlSpeed === 0 && seeds === 0)) {
    status = "stalled";
    label = pct > 0 ? `无速度 ${pct}%` : "无速度 · 卡种";
    tone = "warn";
    detail =
      totalSeeds === 0
        ? "当前 0 做种 · 0 B/s，可能已断种，建议重连节点或切换其他字幕组"
        : `当前 0 B/s（连入 ${seeds}/${totalSeeds} 做种 · ${peers} 节点），可能正在排队等待连接`;
    canPause = true;
    canReannounce = true;
  } else if (st === "downloading" || st === "forcedDL") {
    status = "downloading";
    label = `下载中 ${pct}%`;
    tone = "active";
    const etaTxt = formatTransferEta(etaSec);
    detail = [formatTransferSpeed(dlSpeed), etaTxt, seeds > 0 ? `${seeds} 做种` : ""].filter(Boolean).join(" · ");
    canPause = true;
  } else if (st === "queuedDL" || st === "allocating" || st === "checkingDL" || st === "checkingResumeData" || st === "moving") {
    status = "queued";
    label = st === "checkingDL" || st === "checkingResumeData" ? `校验中 ${pct}%` : st === "moving" ? "移动文件中" : "队列等待";
    tone = "info";
    detail = st === "queuedDL" ? "在 qBittorrent 队列中等待槽位" : "正在准备或校验本地文件";
    canPause = true;
  } else {
    status = "downloading";
    label = pct > 0 ? `下载中 ${pct}%` : "下载中";
    tone = "active";
    detail = dlSpeed > 0 ? formatTransferSpeed(dlSpeed) : st || "客户端处理中";
    canPause = true;
  }

  return {
    channel: "qb_webui",
    id: String(torrentObj.hash || "").trim().toLowerCase(),
    hash: String(torrentObj.hash || "").trim().toLowerCase(),
    name: String(torrentObj.name || "").trim(),
    savePath: String(torrentObj.save_path || torrentObj.content_path || "").trim(),
    rawState: st,
    status,
    label,
    tone,
    detail,
    progress,
    pct,
    dlSpeed,
    upSpeed,
    etaSec,
    seeds,
    totalSeeds,
    peers,
    sizeBytes,
    downloadedBytes,
    canPause,
    canResume,
    canReannounce
  };
}

function classifyAria2TaskState(taskObj = {}) {
  const st = String(taskObj.status || "").trim().toLowerCase();
  const totalBytes = Math.max(0, Number(taskObj.totalLength) || 0);
  const doneBytes = Math.max(0, Number(taskObj.completedLength) || 0);
  const progress = totalBytes > 0 ? Math.max(0, Math.min(1, doneBytes / totalBytes)) : st === "complete" ? 1 : 0;
  const pct = Math.round(progress * 100);
  const dlSpeed = Math.max(0, Number(taskObj.downloadSpeed) || 0);
  const seeds = Math.max(0, Number(taskObj.numSeeders) || 0);
  const peers = Math.max(0, Number(taskObj.connections) || 0);
  const etaSec = dlSpeed > 0 && totalBytes > doneBytes ? Math.round((totalBytes - doneBytes) / dlSpeed) : null;
  const firstFile = Array.isArray(taskObj.files) && taskObj.files[0] ? String(taskObj.files[0].path || "") : "";
  const btName = String(taskObj.bittorrent?.info?.name || "").trim();
  const baseFileName = firstFile ? firstFile.split(/[\\/]/).pop() || "" : "";
  const name = btName || baseFileName || String(taskObj.gid || "");
  const isMetadata = Boolean(taskObj.infoHash && totalBytes === 0 && st === "active");

  let status = "unknown";
  let label = "处理中";
  let tone = "info";
  let detail = "";
  let canPause = false;
  let canResume = false;

  if (st === "complete" || (totalBytes > 0 && progress >= 0.9999)) {
    status = "completed";
    label = "已完成";
    tone = "ok";
    detail = "已完成下载，等待目录刷新";
  } else if (st === "error") {
    status = "error";
    label = "下载出错";
    tone = "err";
    detail = String(taskObj.errorMessage || "Aria2 / Motrix 报告下载出错");
  } else if (st === "paused") {
    status = "paused";
    label = pct > 0 ? `已暂停 ${pct}%` : "已暂停";
    tone = "warn";
    detail = pct > 0 ? `任务已暂停（已完成 ${pct}%）` : "任务已暂停，点击继续即可恢复";
    canResume = true;
  } else if (st === "waiting") {
    status = "queued";
    label = "队列等待";
    tone = "info";
    detail = "在 Motrix / Aria2 队列中等待开始";
    canPause = true;
  } else if (isMetadata) {
    status = "metadata";
    label = "拉取元数据";
    tone = "info";
    detail = "正在从磁力网络拉取种子信息";
    canPause = true;
  } else if (st === "active" && dlSpeed === 0 && seeds === 0) {
    status = "stalled";
    label = pct > 0 ? `无速度 ${pct}%` : "无速度 · 卡种";
    tone = "warn";
    detail = "当前 0 B/s · 0 做种，可能暂时无节点响应";
    canPause = true;
  } else if (st === "active") {
    status = "downloading";
    label = `下载中 ${pct}%`;
    tone = "active";
    const etaTxt = formatTransferEta(etaSec);
    detail = [formatTransferSpeed(dlSpeed), etaTxt, seeds > 0 ? `${seeds} 做种` : ""].filter(Boolean).join(" · ");
    canPause = true;
  } else {
    status = "unknown";
    label = st || "已移除";
    tone = "info";
    detail = "";
  }

  return {
    channel: "aria2_rpc",
    id: String(taskObj.gid || ""),
    hash: String(taskObj.infoHash || "").trim().toLowerCase(),
    name,
    savePath: String(taskObj.dir || "").trim(),
    rawState: st,
    status,
    label,
    tone,
    detail,
    progress,
    pct,
    dlSpeed,
    upSpeed: Math.max(0, Number(taskObj.uploadSpeed) || 0),
    etaSec,
    seeds,
    totalSeeds: seeds,
    peers,
    sizeBytes: totalBytes,
    downloadedBytes: doneBytes,
    canPause,
    canResume,
    canReannounce: false
  };
}

async function ensureQbWebUiSessionCookie(plugin, baseUrl, options = {}) {
  const cached = _qbSidCache.get(baseUrl);
  if (cached && Date.now() - cached.ts < QB_SID_TTL_MS && !options.forceRelogin) {
    return { ok: true, cookie: cached.cookie };
  }
  const username = options.username !== undefined ? options.username : plugin?.settings?.qbWebUiUsername || "";
  const password = options.password !== undefined ? options.password : plugin?.settings?.qbWebUiPassword || "";
  if (!username && !password) {
    return { ok: true, cookie: "" };
  }
  const loginRes = await loginQbWebUi(baseUrl, username, password, Number(options.timeoutMs) || 3000);
  if (loginRes.ok) {
    _qbSidCache.set(baseUrl, { cookie: loginRes.cookie, ts: Date.now() });
    return { ok: true, cookie: loginRes.cookie };
  }
  return loginRes;
}

async function queryQbWebUiTorrents(plugin, options = {}) {
  const baseUrl = getEffectiveQbWebUiUrl(plugin, options);
  if (!/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, channel: "qb_webui", webuiReachable: false, error: "WebUI 地址无效", tasks: [] };
  }
  const timeoutMs = Number(options.timeoutMs) || 2600;
  try {
    let authRes = await ensureQbWebUiSessionCookie(plugin, baseUrl, { timeoutMs });
    if (!authRes.ok) {
      return { ok: false, channel: "qb_webui", webuiReachable: true, needsAuth: true, error: authRes.error, tasks: [] };
    }
    let cookie = authRes.cookie || "";
    const reqUrl = `${baseUrl}/api/v2/torrents/info`;
    let resp = await sendDownloaderHttpRequest({
      url: reqUrl,
      method: "GET",
      headers: cookie ? { Cookie: cookie, Referer: baseUrl } : { Referer: baseUrl },
      timeoutMs
    });
    if (resp.status === 403 || resp.status === 401) {
      _qbSidCache.delete(baseUrl);
      const username = options.username !== undefined ? options.username : plugin?.settings?.qbWebUiUsername || "";
      const password = options.password !== undefined ? options.password : plugin?.settings?.qbWebUiPassword || "";
      if (!username && !password) {
        return {
          ok: false,
          channel: "qb_webui",
          webuiReachable: true,
          needsAuth: true,
          error: "qBittorrent WebUI 需要登录验证（请填写账号密码，或在 qB 设置勾选“对本地主机跳过验证”）",
          tasks: []
        };
      }
      authRes = await ensureQbWebUiSessionCookie(plugin, baseUrl, { timeoutMs, forceRelogin: true });
      if (!authRes.ok) {
        return { ok: false, channel: "qb_webui", webuiReachable: true, needsAuth: true, error: authRes.error, tasks: [] };
      }
      cookie = authRes.cookie || "";
      resp = await sendDownloaderHttpRequest({
        url: reqUrl,
        method: "GET",
        headers: cookie ? { Cookie: cookie, Referer: baseUrl } : { Referer: baseUrl },
        timeoutMs
      });
    }
    if (resp.status >= 200 && resp.status < 300) {
      _qbWebUiOfflineCache.delete(baseUrl);
      let list = [];
      try {
        const parsed = JSON.parse(resp.text || "[]");
        if (Array.isArray(parsed)) list = parsed;
      } catch (_) {}
      const tasks = list.map((t) => classifyQbTorrentState(t?.state, t));
      return {
        ok: true,
        channel: options.opportunistic ? "qb_webui_auto" : "qb_webui",
        webuiReachable: true,
        tasks
      };
    }
    return {
      ok: false,
      channel: "qb_webui",
      webuiReachable: true,
      error: `qB WebUI 返回异常状态（HTTP ${resp.status}）`,
      tasks: []
    };
  } catch (err) {
    _qbWebUiOfflineCache.set(baseUrl, Date.now());
    return {
      ok: false,
      channel: "qb_webui",
      webuiReachable: false,
      error: err?.message || "无法连接 qBittorrent WebUI",
      tasks: []
    };
  }
}

async function queryAria2RpcTasks(plugin, options = {}) {
  const rpcUrl = getEffectiveAria2RpcUrl(plugin, options);
  const secret = options.secret !== undefined ? options.secret : plugin?.settings?.aria2RpcSecret || "";
  if (!/^https?:\/\//i.test(rpcUrl)) {
    return { ok: false, channel: "aria2_rpc", error: "RPC 地址无效", tasks: [] };
  }
  const cleanSecret = String(secret || "").trim();
  const keys = [
    "gid",
    "status",
    "totalLength",
    "completedLength",
    "downloadSpeed",
    "uploadSpeed",
    "infoHash",
    "numSeeders",
    "connections",
    "dir",
    "files",
    "bittorrent",
    "errorCode",
    "errorMessage"
  ];
  const makeCall = (id, method, extraParams) => ({
    jsonrpc: "2.0",
    id,
    method,
    params: cleanSecret ? [`token:${cleanSecret}`, ...extraParams] : extraParams
  });
  const batch = [
    makeCall("a", "aria2.tellActive", [keys]),
    makeCall("w", "aria2.tellWaiting", [0, 80, keys]),
    makeCall("s", "aria2.tellStopped", [0, 50, keys])
  ];
  try {
    const resp = await sendDownloaderHttpRequest({
      url: rpcUrl,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      timeoutMs: Number(options.timeoutMs) || 2600
    });
    if (resp.status < 200 || resp.status >= 300) {
      return { ok: false, channel: "aria2_rpc", error: `RPC HTTP ${resp.status}`, tasks: [] };
    }
    const parsed = JSON.parse(resp.text || "[]");
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const tasks = [];
    let rpcErr = "";
    for (const item of arr) {
      if (item && item.error) {
        rpcErr = item.error.message || "RPC 错误";
        continue;
      }
      if (item && Array.isArray(item.result)) {
        for (const rawTask of item.result) {
          if (rawTask) tasks.push(classifyAria2TaskState(rawTask));
        }
      }
    }
    if (tasks.length === 0 && rpcErr) {
      return { ok: false, channel: "aria2_rpc", error: rpcErr, tasks: [] };
    }
    return { ok: true, channel: "aria2_rpc", tasks };
  } catch (err) {
    return { ok: false, channel: "aria2_rpc", error: err?.message || "无法连接 Motrix / Aria2 RPC", tasks: [] };
  }
}

async function queryLiveDownloadTasks(plugin, options = {}) {
  const adapterId = String(options.adapterId || resolveActiveDownloaderId(plugin, options.item, options.detectedList) || "");
  if (adapterId === "aria2_rpc") {
    return await queryAria2RpcTasks(plugin, options);
  }
  if (adapterId === "qb_webui") {
    return await queryQbWebUiTorrents(plugin, options);
  }
  if (adapterId === "qb_cli" && options.allowOpportunisticQbWebUi !== false && isDesktopNodeAvailable()) {
    const baseUrl = getEffectiveQbWebUiUrl(plugin, options);
    const offlineAt = _qbWebUiOfflineCache.get(baseUrl) || 0;
    if (!options.forceProbe && offlineAt > 0 && Date.now() - offlineAt < QB_OFFLINE_BACKOFF_MS) {
      return {
        ok: false,
        channel: "qb_cli_no_webui",
        webuiReachable: false,
        cachedOffline: true,
        tasks: []
      };
    }
    const probeRes = await queryQbWebUiTorrents(plugin, {
      ...options,
      opportunistic: true,
      timeoutMs: Number(options.timeoutMs) || 1200
    });
    if (probeRes.ok) return probeRes;
    return {
      ok: false,
      channel: probeRes.needsAuth ? "qb_webui_auth" : "qb_cli_no_webui",
      webuiReachable: Boolean(probeRes.webuiReachable),
      needsAuth: Boolean(probeRes.needsAuth),
      error: probeRes.error || "",
      tasks: []
    };
  }
  return { ok: false, channel: "unsupported", webuiReachable: false, tasks: [] };
}

async function controlLiveDownloadTask(plugin, channel, taskIdOrHash, action, options = {}) {
  const ch = String(channel || "");
  const id = String(taskIdOrHash || "").trim();
  const act = String(action || "").trim().toLowerCase();
  if (!id || !act) return { ok: false, error: "参数不完整" };

  if (ch === "qb_webui" || ch === "qb_webui_auto") {
    const baseUrl = getEffectiveQbWebUiUrl(plugin, options);
    const authRes = await ensureQbWebUiSessionCookie(plugin, baseUrl, { timeoutMs: 3000 });
    if (!authRes.ok) return { ok: false, error: authRes.error };
    const headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: baseUrl,
      ...(authRes.cookie ? { Cookie: authRes.cookie } : {})
    };
    const body = `hashes=${encodeURIComponent(id)}`;
    const endpoints =
      act === "pause"
        ? ["/api/v2/torrents/stop", "/api/v2/torrents/pause"]
        : act === "resume"
        ? ["/api/v2/torrents/start", "/api/v2/torrents/resume"]
        : act === "reannounce"
        ? ["/api/v2/torrents/reannounce"]
        : [];
    if (endpoints.length === 0) return { ok: false, error: "不支持的操作" };
    let lastStatus = 0;
    for (const ep of endpoints) {
      try {
        const resp = await sendDownloaderHttpRequest({
          url: `${baseUrl}${ep}`,
          method: "POST",
          headers,
          body,
          timeoutMs: 3500
        });
        lastStatus = resp.status;
        if (resp.status >= 200 && resp.status < 300) {
          return { ok: true };
        }
        if (resp.status !== 404) break;
      } catch (err) {
        return { ok: false, error: err?.message || "操作请求失败" };
      }
    }
    return { ok: false, error: `qBittorrent 拒绝操作（HTTP ${lastStatus || 0}）` };
  }

  if (ch === "aria2_rpc") {
    const rpcUrl = getEffectiveAria2RpcUrl(plugin, options);
    const secret = String(options.secret !== undefined ? options.secret : plugin?.settings?.aria2RpcSecret || "").trim();
    const method = act === "pause" ? "aria2.pause" : act === "resume" ? "aria2.unpause" : "";
    if (!method) return { ok: false, error: "不支持的操作" };
    const payload = {
      jsonrpc: "2.0",
      id: `bm-ctl-${Date.now()}`,
      method,
      params: secret ? [`token:${secret}`, id] : [id]
    };
    try {
      const resp = await sendDownloaderHttpRequest({
        url: rpcUrl,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: 3500
      });
      const json = JSON.parse(resp.text || "{}");
      if (resp.status >= 200 && resp.status < 300 && json && json.result) {
        return { ok: true };
      }
      return { ok: false, error: json?.error?.message || `HTTP ${resp.status}` };
    } catch (err) {
      return { ok: false, error: err?.message || "RPC 请求失败" };
    }
  }

  return { ok: false, error: "当前下载模式不支持远程控制任务" };
}

/* ============================== 100% 动态实证规格快筛与智能推荐排序 ============================== */

const FACET_LABELS = Object.freeze({
  lang: {
    multi: "简繁内封",
    chs: "简日",
    cht: "繁日",
    raw: "生肉"
  },
  resolution: {
    "1080p": "1080p",
    "2160p": "4K",
    "720p": "720p"
  },
  container: {
    mkv: "MKV 软字幕",
    mp4: "MP4"
  }
});

function detectLangBucket(obj) {
  if (!obj) return "";
  const rawBucket = String(obj.langBucket || "").trim().toLowerCase();
  if (rawBucket === "multi" || rawBucket === "chs" || rawBucket === "cht" || rawBucket === "raw") {
    return rawBucket;
  }
  const text = `${obj.lang || ""} ${obj.title || ""} ${(Array.isArray(obj.rawItems) ? obj.rawItems[0]?.title : "") || ""}`;
  if (/简繁|繁简|双语内封|内封|CHS[&/+_-]?CHT|CHT[&/+_-]?CHS|JPSC[&/+_-]?JPTC|BIG5[&/+_-]?GB|GB[&/+_-]?BIG5/i.test(text)) {
    return "multi";
  }
  if (/简体|简日|简中|\bCHS\b|\bGB\b|\bSC\b|\bJPSC\b/i.test(text)) return "chs";
  if (/繁体|繁日|繁中|\bCHT\b|\bBIG5\b|\bTC\b|\bJPTC\b/i.test(text)) return "cht";
  if (/生肉|无字幕|\bRAW\b/i.test(text)) return "raw";
  return "";
}

function detectResolutionBucket(obj) {
  if (!obj) return "";
  const text = `${obj.resolution || ""} ${obj.title || ""} ${(Array.isArray(obj.rawItems) ? obj.rawItems[0]?.title : "") || ""}`;
  if (/2160[pi]?|\b4K\b|\bUHD\b/i.test(text)) return "2160p";
  if (/1080[pi]?|\bFHD\b/i.test(text)) return "1080p";
  if (/720[pi]?/i.test(text)) return "720p";
  return "";
}

function detectContainerBucket(obj) {
  if (!obj) return "";
  const text = `${obj.format || ""} ${obj.title || ""} ${(Array.isArray(obj.rawItems) ? obj.rawItems[0]?.title : "") || ""}`;
  if (/\bMKV\b/i.test(text)) return "mkv";
  if (/\bMP4\b/i.test(text)) return "mp4";
  return "";
}

/**
 * 100% 由当次真实检索结果动态聚合统计非零快筛维度（计数为 0 的选项绝不生成）
 */
function buildDynamicResourceFacets(streams = [], items = []) {
  const sourceList = Array.isArray(streams) && streams.length > 0 ? streams : Array.isArray(items) ? items : [];
  const counts = {
    lang: { multi: 0, chs: 0, cht: 0, raw: 0 },
    resolution: { "1080p": 0, "2160p": 0, "720p": 0 },
    container: { mkv: 0, mp4: 0 }
  };

  for (const entry of sourceList) {
    if (!entry || entry.isNonVideoNoise) continue;
    const lb = detectLangBucket(entry);
    if (lb && Object.prototype.hasOwnProperty.call(counts.lang, lb)) counts.lang[lb]++;
    const rb = detectResolutionBucket(entry);
    if (rb && Object.prototype.hasOwnProperty.call(counts.resolution, rb)) counts.resolution[rb]++;
    const cb = detectContainerBucket(entry);
    if (cb && Object.prototype.hasOwnProperty.call(counts.container, cb)) counts.container[cb]++;
  }

  const buildDim = (dimKey, order) =>
    order
      .filter((val) => counts[dimKey][val] > 0)
      .map((val) => ({
        dim: dimKey,
        value: val,
        label: FACET_LABELS[dimKey][val],
        count: counts[dimKey][val]
      }));

  const lang = buildDim("lang", ["multi", "chs", "cht", "raw"]);
  const resolution = buildDim("resolution", ["1080p", "2160p", "720p"]);
  const container = buildDim("container", ["mkv", "mp4"]);

  return {
    lang,
    resolution,
    container,
    all: [...lang, ...resolution, ...container],
    totalPoolSize: sourceList.length
  };
}

function filterStreamsByFacets(streams = [], activeFacets = {}) {
  const list = Array.isArray(streams) ? streams : [];
  const lang = String(activeFacets?.lang || "").trim().toLowerCase();
  const resolution = String(activeFacets?.resolution || "").trim().toLowerCase();
  const container = String(activeFacets?.container || "").trim().toLowerCase();
  if (!lang && !resolution && !container) return list.slice();

  return list.filter((st) => {
    if (lang && detectLangBucket(st) !== lang) return false;
    if (resolution && detectResolutionBucket(st) !== resolution) return false;
    if (container && detectContainerBucket(st) !== container) return false;
    return true;
  });
}

/**
 * 综合排序：已绑追更源 > 覆盖待看下一集且集数齐全 > 完结番智能凸显全集包 > 命中语言/画质/封装偏好 > 活跃字幕组
 */
function rankStreamsByPreference(streams = [], prefs = {}, item = null, options = {}) {
  const list = Array.isArray(streams) ? streams : [];
  if (list.length === 0) return [];

  const watchedEp = Math.max(0, Number(item?.watchedEpisodes) || 0);
  const totalEp = Math.max(0, Number(item?.totalEpisodes) || 0);
  const nextEp = watchedEp + 1;
  const boundStreamId = String(options.boundStreamId || item?.downloadStreamId || "").trim();
  const boundKeyword = String(options.boundKeyword || item?.downloadSourceKeyword || "").trim().toLowerCase();

  const prefLang = String(prefs?.preferredLangBucket || "auto").trim().toLowerCase();
  const prefRes = String(prefs?.preferredResolution || "auto").trim().toLowerCase();
  const prefContainer = String(prefs?.preferredContainer || "auto").trim().toLowerCase();

  const curYear = new Date().getFullYear();
  const itemYear = Number(item?.year) || 0;
  const isCompletedAnime =
    item?.state === "已看" ||
    (totalEp > 0 && watchedEp >= totalEp) ||
    (itemYear > 0 && itemYear <= curYear - 1 && totalEp > 0);
  const hasAnySingleEpisodes = list.some((s) => (Number(s.episodeCount) || 0) > 0);

  const scored = list.map((st, idx) => {
    let score = Number(st._qualityScore) || 0;
    const reasons = [];

    const isBound =
      (boundStreamId && st.streamId === boundStreamId) ||
      (boundKeyword && st.recommendedKeyword && st.recommendedKeyword.toLowerCase() === boundKeyword);
    if (isBound) {
      score += 10000;
      reasons.push("已绑追更源");
    }

    const epCount = Number(st.episodeCount) || 0;
    const rawPackCount = Number(st.packCount) || 0;
    const ownPackCount = Array.isArray(st.dedup?.packs)
      ? st.dedup.packs.filter(
          (p) => !st.group || !p?.group || String(p.group).trim() === String(st.group).trim()
        ).length
      : rawPackCount;
    const minEp = Number.isFinite(Number(st.minEp)) ? Number(st.minEp) : null;
    const maxEp = Number.isFinite(Number(st.maxEp)) ? Number(st.maxEp) : null;

    if (epCount > 0 && minEp !== null && maxEp !== null && minEp <= nextEp && maxEp >= nextEp) {
      score += 850;
      reasons.push(`含第 ${nextEp} 集`);
    }
    if (totalEp > 1 && epCount >= totalEp) {
      score += 520;
      reasons.push("全集齐全");
    } else if (epCount > 0) {
      score += Math.min(epCount, 30) * 28;
    }

    // 完结番无散集或本组有季度全集包时智能提权凸显「季度全集包」（绝不为跨组合集误加权）
    let highlightPack = false;
    if (ownPackCount > 0 && (isCompletedAnime || !hasAnySingleEpisodes || epCount === 0)) {
      score += !hasAnySingleEpisodes || epCount === 0 ? 1100 : 760;
      highlightPack = true;
      reasons.push("季度全集包");
    }

    const lb = detectLangBucket(st);
    const rb = detectResolutionBucket(st);
    const cb = detectContainerBucket(st);

    if (prefLang !== "auto" && lb === prefLang) {
      score += 460;
      reasons.push(FACET_LABELS.lang[lb] || lb);
    }
    if (prefRes !== "auto" && rb === prefRes) {
      score += 380;
      reasons.push(FACET_LABELS.resolution[rb] || rb);
    }
    if (prefContainer !== "auto" && cb === prefContainer) {
      score += 320;
      reasons.push(FACET_LABELS.container[cb] || cb);
    }

    if (st.group && st.group !== "其他发布源") {
      score += 160;
    } else {
      score -= 320;
    }

    return {
      stream: st,
      idx,
      score,
      reasons,
      highlightPack,
      isBound
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const pubDiff = (Number(b.stream.latestPubMs) || 0) - (Number(a.stream.latestPubMs) || 0);
    if (pubDiff !== 0) return pubDiff;
    return a.idx - b.idx;
  });

  return scored.map((entry) =>
    Object.assign({}, entry.stream, {
      _rankScore: entry.score,
      _rankReasons: entry.reasons,
      _highlightPack: entry.highlightPack,
      _isBoundSource: entry.isBound
    })
  );
}

module.exports = {
  OFFICIAL_QBITTORRENT_URL,
  ARIA2_PRESETS,
  DOWNLOADER_CATALOG,
  FACET_LABELS,
  getDownloaderMeta,
  canDownloaderAutoFollow,
  isLoopbackUrl,
  getEffectiveAria2RpcUrl,
  getEffectiveQbWebUiUrl,
  buildAria2GetVersionPayload,
  buildAria2AddTorrentPayload,
  buildAria2AddUriPayload,
  buildQbWebUiAddRequest,
  detectQbittorrentCliStatus,
  detectQbittorrentCliStatusAsync,
  getCachedQbittorrentCliStatus,
  getCachedAllDownloaders,
  preloadDownloaderCache,
  detectAllDownloaders,
  testDownloaderConnection,
  resolveActiveDownloaderId,
  getDownloaderActionCopy,
  dispatchDownloadTargets,
  formatTransferSpeed,
  formatTransferEta,
  classifyQbTorrentState,
  classifyAria2TaskState,
  queryLiveDownloadTasks,
  controlLiveDownloadTask,
  resetQbWebUiProbeCache,
  detectLangBucket,
  detectResolutionBucket,
  detectContainerBucket,
  buildDynamicResourceFacets,
  filterStreamsByFacets,
  rankStreamsByPreference,
  copyTextSafe
};
