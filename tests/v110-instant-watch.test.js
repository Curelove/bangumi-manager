"use strict";

const assert = require("assert");
const Module = require("module");

// 先验证两个纯 JS 内核在零 Obsidian 环境下即可独立加载与执行
const watchCatalog = require("../src/watch-source-catalog-core.js");
const cloudCore = require("../src/cloud-storage-bridge-core.js");

// 再为宿主适配层提供最小 Obsidian 运行时替身，测试统一路由、偏好锁定与 3 分钟判定逻辑
const origLoad = Module._load;
const mockObsidian = {
  Platform: { isMobile: false, isDesktop: true, isDesktopApp: true, isIosApp: false, isAndroidApp: false },
  Notice: function MockNotice() {},
  normalizePath: (p) => String(p || "").replace(/\\/g, "/"),
  requestUrl: async () => ({ status: 404, json: null, text: "" })
};
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "obsidian") {
    return mockObsidian;
  }
  return origLoad.call(this, request, parent, isMain);
};
const nasBridgeSvc = require("../src/nas-media-bridge-service.js");
const instantRouter = require("../src/instant-watch-router-service.js");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`[FAIL] ${name}`);
    console.error(err && err.stack ? err.stack : String(err));
  }
}

async function main() {
  // 1. bangumi-data extraction & dual-mirror fallback
  await runTest("extractCompactOnairMap keeps only onair sites and respects size budget", () => {
    const raw = {
      siteMeta: {
        bilibili: { title: "哔哩哔哩", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/", type: "onair" },
        bilibilihk: { title: "哔哩哔哩（港澳台）", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/", type: "onair" },
        mikan: { title: "Mikan", urlTemplate: "https://mikanani.me/Home/Bangumi/{{id}}", type: "resource" },
        bgm: { title: "Bangumi", urlTemplate: "https://bgm.tv/subject/{{id}}", type: "info" }
      },
      items: [
        {
          title: "孤独摇滚！",
          sites: [
            { site: "bangumi", id: "328609" },
            { site: "bilibili", id: "28339735" },
            { site: "mikan", id: "2775" }
          ]
        },
        {
          title: "无正版源作品",
          sites: [{ site: "bangumi", id: "999999" }, { site: "mikan", id: "1234" }]
        }
      ]
    };
    const compact = watchCatalog.extractCompactOnairMap(raw, 1700000000000);
    assert.strictEqual(compact.v, 1);
    assert.strictEqual(compact.updatedAtMs, 1700000000000);
    assert.ok(compact.bySubject["328609"], "Expected subject 328609 in compact map");
    assert.strictEqual(compact.bySubject["328609"].length, 1);
    assert.deepStrictEqual(compact.bySubject["328609"][0], ["bilibili", "28339735"]);
    assert.strictEqual(compact.bySubject["999999"], undefined, "Resource/info-only items must not pollute onair map");
  });

  await runTest("loadOrUpdateOnairMap falls back cleanly from 1st mirror to 2nd mirror", async () => {
    const cacheMem = new Map();
    const calls = [];
    const adapter = {
      nowMs: () => 2000000000000,
      async readCacheJson(k) {
        return cacheMem.get(k) || null;
      },
      async writeCacheJson(k, val) {
        cacheMem.set(k, val);
        return true;
      },
      async fetchJson(url) {
        calls.push(url);
        if (calls.length === 1) {
          return { ok: false, status: 502, data: null };
        }
        return {
          ok: true,
          status: 200,
          data: {
            siteMeta: {
              bahamut: { title: "巴哈姆特動畫瘋", urlTemplate: "https://ani.gamer.com.tw/animeRef.php?sn={{id}}", type: "onair" }
            },
            items: [{ sites: [{ site: "bangumi", id: "424883" }, { site: "bahamut", id: "36142" }] }]
          }
        };
      }
    };
    const res = await watchCatalog.loadOrUpdateOnairMap(adapter, { force: true });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(res.map.subjectCount, 1);
    const saved = cacheMem.get(watchCatalog.ONAIR_CACHE_KEY);
    assert.ok(saved && saved.bySubject["424883"]);
    const hits = watchCatalog.getSubjectOnairSites(saved, "424883");
    assert.strictEqual(hits.length, 1);
    assert.strictEqual(hits[0].url, "https://ani.gamer.com.tw/animeRef.php?sn=36142");
  });

  // 2. Bilibili md -> ss -> ep resolution + region-limited fallback
  await runTest("resolveBilibiliEpisode resolves md -> ss -> ep with ?t= seconds and skips previews", async () => {
    const cacheMem = new Map();
    const adapter = {
      nowMs: () => 1700000000000,
      async readCacheJson(k) { return cacheMem.get(k) || null; },
      async writeCacheJson(k, v) { cacheMem.set(k, v); return true; },
      async fetchJson(url) {
        if (url.includes("media_id=28235120")) {
          return { ok: true, status: 200, data: { code: 0, result: { media: { season_id: 39462 } } } };
        }
        if (url.includes("season_id=39462")) {
          return {
            ok: true,
            status: 200,
            data: {
              code: 0,
              result: {
                episodes: [
                  { id: 400001, title: "PV1", badge: "预告", long_title: "先导" },
                  { id: 451234, title: "1", long_title: "启程" },
                  { id: 451235, title: "2", long_title: "相遇" },
                  { id: 451238, title: "5", long_title: "秘密" }
                ]
              }
            }
          };
        }
        return { ok: false, status: 404 };
      }
    };
    const res = await watchCatalog.resolveBilibiliEpisode(
      { siteKey: "bilibili", mediaId: "28235120", episode: 5, seconds: 123.8, isTablet: true, isIos: false },
      adapter
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.regionLimited, false);
    assert.strictEqual(res.seasonId, "39462");
    assert.strictEqual(res.epId, "451238");
    assert.strictEqual(res.webUrl, "https://www.bilibili.com/bangumi/play/ep451238?t=123");
    assert.strictEqual(res.timestampAppliedToUrl, true);
    assert.ok(res.schemes.includes("bilibilihd://bangumi/season/39462"));
    assert.ok(res.schemes.includes("bilibili://bangumi/play/451238"));

    // Cache hit verifies no duplicate fetch
    let netCalls = 0;
    const cachedAdapter = {
      nowMs: () => 1700000001000,
      async readCacheJson(k) { return cacheMem.get(k) || null; },
      async fetchJson() { netCalls += 1; return { ok: false }; }
    };
    const resCached = await watchCatalog.resolveBilibiliEpisode(
      { siteKey: "bilibili", mediaId: "28235120", episode: 2, seconds: 0 },
      cachedAdapter
    );
    assert.strictEqual(netCalls, 0, "Expected cached mediaId + episodes to hit cache with 0 network calls");
    assert.strictEqual(resCached.epId, "451235");
  });

  await runTest("resolveBilibiliEpisode gracefully falls back to ss page on -404 region limit", async () => {
    const cacheMem = new Map();
    const adapter = {
      nowMs: () => 1700000000000,
      async readCacheJson(k) { return cacheMem.get(k) || null; },
      async writeCacheJson(k, v) { cacheMem.set(k, v); return true; },
      async fetchJson(url) {
        if (url.includes("media_id=28999999")) {
          return { ok: true, status: 200, data: { code: 0, result: { media: { season_id: 41000 } } } };
        }
        return { ok: true, status: 200, data: { code: -404, message: "抱歉您所在地区不可观看！" } };
      }
    };
    const res = await watchCatalog.resolveBilibiliEpisode(
      { siteKey: "bilibilihk", mediaId: "28999999", episode: 3, seconds: 80 },
      adapter
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.regionLimited, true);
    assert.strictEqual(res.webUrl, "https://www.bilibili.com/bangumi/play/ss41000");
    assert.strictEqual(res.timestampAppliedToUrl, false);
    assert.strictEqual(res.mode, "season_region_limited");
  });

  // 3. Deep links & custom template guards
  await runTest("Animeko, Kazumi deep links and custom template placeholders + XSS guard", () => {
    assert.strictEqual(watchCatalog.buildAnimekoDeepLink("12345", 4).url, "ani://subjects/12345?ep=4");
    assert.strictEqual(watchCatalog.buildAnimekoDeepLink("12345", null).url, "ani://subjects/12345");
    assert.strictEqual(watchCatalog.buildKazumiDeepLink("12345", "葬送的芙莉莲").url, "kazumi://bangumi/12345");
    assert.strictEqual(
      watchCatalog.buildKazumiDeepLink("", "葬送的芙莉莲").url,
      "kazumi://search?query=%E8%91%AC%E9%80%81%E7%9A%84%E8%8A%99%E8%8E%89%E8%8E%B2"
    );

    const rendered = watchCatalog.renderCustomWatchTemplate(
      "https://anime.example.com/bgm/{{bgmId}}/play?q={{titleEncoded}}&jp={{jpTitleEncoded}}&e={{epPadded}}&raw={{ep}}",
      { subjectId: "400602", name: "葬送的芙莉莲", japaneseName: "葬送のフリーレン" },
      7
    );
    assert.ok(rendered.includes("/bgm/400602/play?q="));
    assert.ok(rendered.includes("&e=07&raw=7"));

    assert.strictEqual(watchCatalog.isSafeExternalLaunchUrl("javascript:alert(1)"), false);
    assert.strictEqual(watchCatalog.isSafeExternalLaunchUrl("data:text/html,<script>1</script>"), false);
    assert.strictEqual(
      watchCatalog.renderCustomWatchTemplate("javascript:alert({{ep}})", { name: "x" }, 1),
      ""
    );
    assert.strictEqual(watchCatalog.isSafeExternalLaunchUrl("ani://subjects/123?ep=1"), true);
    assert.strictEqual(watchCatalog.isSafeExternalLaunchUrl("https://www.bilibili.com/"), true);
  });

  // 4. OpenList + 401 refresh + bounded season bucket + WebDAV PROPFIND + mobile schemes
  await runTest("OpenList obtains token via password, handles 401 refresh, expands 1 season bucket, returns signed raw_url", async () => {
    cloudCore.clearCloudBridgeCaches();
    let loginCount = 0;
    let firstGet = true;
    const adapter = {
      async request(opts) {
        if (opts.url.endsWith("/api/auth/login")) {
          loginCount += 1;
          return {
            ok: true,
            status: 200,
            json: { code: 200, data: { token: `tok-${loginCount}` } }
          };
        }
        if (opts.url.endsWith("/api/fs/list")) {
          const auth = opts.headers && opts.headers.Authorization;
          const body = JSON.parse(opts.body);
          if (auth !== "tok-1" && auth !== "tok-2") {
            return { ok: false, status: 401, json: { code: 401 } };
          }
          if (body.path === "/Anime") {
            return {
              ok: true,
              status: 200,
              json: {
                code: 200,
                data: {
                  content: [
                    { name: "2023年10月新番", is_dir: true },
                    { name: "杂项文档", is_dir: false }
                  ]
                }
              }
            };
          }
          if (body.path === "/Anime/2023年10月新番") {
            return {
              ok: true,
              status: 200,
              json: {
                code: 200,
                data: {
                  content: [{ name: "葬送的芙莉莲 [1080p]", is_dir: true }]
                }
              }
            };
          }
          if (body.path === "/Anime/2023年10月新番/葬送的芙莉莲 [1080p]") {
            return {
              ok: true,
              status: 200,
              json: {
                code: 200,
                data: {
                  content: [
                    { name: "OP01.mkv", is_dir: false, sign: "s0" },
                    { name: "[DMG] Sousou no Frieren - 01.mkv", is_dir: false, sign: "s1" },
                    { name: "[DMG] Sousou no Frieren - 03.mkv", is_dir: false, sign: "s3" }
                  ]
                }
              }
            };
          }
        }
        if (opts.url.endsWith("/api/fs/get")) {
          if (firstGet) {
            firstGet = false;
            return { ok: false, status: 401, json: { code: 401 } };
          }
          assert.strictEqual(opts.headers.Authorization, "tok-2", "Expected refreshed token after 401");
          return {
            ok: true,
            status: 200,
            json: {
              code: 200,
              data: {
                raw_url: "https://cdn.example.com/file.mkv?sign=fresh999"
              }
            }
          };
        }
        return { ok: false, status: 404 };
      }
    };

    const cfg = {
      serverType: "openlist",
      serverUrl: "https://alist.example.com",
      rootPath: "/Anime",
      authMode: "password",
      username: "reader",
      password: "secret"
    };
    const item = { name: "葬送的芙莉莲", japaneseName: "葬送のフリーレン", subjectId: "400602", airDate: "2023-09-29" };
    const resolved = await cloudCore.resolveOpenListEpisode(cfg, item, 3, { adapter });
    assert.strictEqual(resolved.found, true);
    assert.strictEqual(resolved.episodeNumber, 3);
    assert.strictEqual(resolved.directStreamUrl, "https://cdn.example.com/file.mkv?sign=fresh999");
    assert.strictEqual(loginCount, 2, "Expected initial login + 401 token refresh login");
    assert.strictEqual(
      cloudCore.buildCloudOfflineDownloadUrl(resolved, cfg),
      "https://cdn.example.com/file.mkv?sign=fresh999"
    );
    const cachedHint = cloudCore.peekCachedCloudMatch(cfg, item);
    assert.ok(cachedHint && cachedHint.found === true);
  });

  await runTest("WebDAV PROPFIND parses XML entities and matches episode excluding OP/ED/SP", async () => {
    cloudCore.clearCloudBridgeCaches();
    const xmlRoot = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/Anime/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/Anime/%E5%AD%A4%E7%8B%AC%E6%91%87%E6%BB%9A%EF%BC%81/</D:href>
    <D:propstat><D:prop><D:displayname>孤独摇滚 &amp; 音乐！</D:displayname><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
  </D:response>
</D:multistatus>`;
    const parsedRoot = cloudCore.parseWebDavPropfindXml(xmlRoot, "https://dav.example.com/dav/Anime/");
    assert.strictEqual(parsedRoot.length, 1);
    assert.strictEqual(parsedRoot[0].isDir, true);
    assert.strictEqual(parsedRoot[0].name, "孤独摇滚 & 音乐！");

    const xmlEps = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response><D:href>/dav/Anime/%E5%AD%A4%E7%8B%AC%E6%91%87%E6%BB%9A%EF%BC%81/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
  <D:response><D:href>/dav/Anime/%E5%AD%A4%E7%8B%AC%E6%91%87%E6%BB%9A%EF%BC%81/NCED%2002.mp4</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response>
  <D:response><D:href>/dav/Anime/%E5%AD%A4%E7%8B%AC%E6%91%87%E6%BB%9A%EF%BC%81/EP02.mp4</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response>
</D:multistatus>`;

    const seenAuth = [];
    const adapter = {
      async request(opts) {
        seenAuth.push(opts.headers && opts.headers.Authorization);
        if (opts.url.endsWith("/dav/Anime")) {
          return { ok: true, status: 207, text: xmlRoot };
        }
        return { ok: true, status: 207, text: xmlEps };
      }
    };
    const cfg = {
      serverType: "webdav",
      serverUrl: "https://dav.example.com/dav/Anime",
      username: "user",
      password: "密码123"
    };
    const resolved = await cloudCore.resolveWebDavEpisode(
      cfg,
      { name: "孤独摇滚！", subjectId: "328609" },
      2,
      { adapter }
    );
    assert.strictEqual(resolved.found, true);
    assert.strictEqual(resolved.episodeNumber, 2);
    assert.ok(resolved.directStreamUrl.endsWith("/EP02.mp4"));
    assert.ok(seenAuth[0] && seenAuth[0].startsWith("Basic "), "Expected UTF-8 Basic Auth header");
    assert.strictEqual(resolved.needsAuthHeaders, true);
    assert.ok(typeof resolved.authBasicToken === "string" && resolved.authBasicToken.length > 0);
  });

  await runTest("Mobile stream schemes build expected VLC / Infuse / nPlayer / MPV URLs", () => {
    const url = "https://cdn.example.com/a b.mkv?sign=1";
    const vlcAndroid = cloudCore.buildMobilePlayerStreamSchemes("vlc", url, { isIos: false });
    assert.strictEqual(vlcAndroid[0], "vlc://cdn.example.com/a b.mkv?sign=1");
    assert.ok(vlcAndroid[1].startsWith("vlc-x-callback://x-callback-url/stream?url="));
    const vlcIos = cloudCore.buildMobilePlayerStreamSchemes("vlc", url, { isIos: true });
    assert.strictEqual(vlcIos.length, 1);
    assert.ok(vlcIos[0].startsWith("vlc-x-callback://"));
    assert.ok(cloudCore.buildMobilePlayerStreamSchemes("infuse", url, { isIos: true })[0].startsWith("infuse://x-callback-url/play?url="));
    assert.strictEqual(cloudCore.buildMobilePlayerStreamSchemes("nplayer", url)[0], `nplayer-${url}`);
    assert.ok(cloudCore.buildMobilePlayerStreamSchemes("mpv", url)[0].startsWith("mpv://"));
  });

  // 5. Instant watch router: 3-minute threshold + peekBestWatchAction
  await runTest("shouldTriggerWatchReturnPrompt honors 3-minute boundary and anti-repeat guards", () => {
    const t0 = 1700000000000;
    const session = { animeName: "芙莉莲", episode: 4, launchedAtMs: t0, prompted: false };
    const item = { watchedEpisodes: 3 };

    assert.strictEqual(instantRouter.shouldTriggerWatchReturnPrompt(session, item, t0 + 179999, true), false);
    assert.strictEqual(instantRouter.shouldTriggerWatchReturnPrompt(session, item, t0 + 180000, true), true);
    assert.strictEqual(instantRouter.shouldTriggerWatchReturnPrompt(session, item, t0 + 300000, false), false);
    assert.strictEqual(instantRouter.shouldTriggerWatchReturnPrompt(session, { watchedEpisodes: 4 }, t0 + 300000, true), false);
    assert.strictEqual(
      instantRouter.shouldTriggerWatchReturnPrompt({ ...session, prompted: true }, item, t0 + 300000, true),
      false
    );
  });

  await runTest("peekBestWatchAction picks saved watchUrl > official onair > drawer/animeko without mutating data.json", () => {
    const fakePlugin = {
      _bm11OnairMap: {
        v: 1,
        updatedAtMs: Date.now(),
        subjectCount: 1,
        sites: {
          bilibili: { title: "哔哩哔哩", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/" }
        },
        bySubject: { "400602": [["bilibili", "21087073"]] }
      },
      settings: {
        nasBridge: { enabled: false },
        instantWatch: { defaultActionMode: "smart", checkInPromptEnabled: true, perAnimeOverrides: {}, customTemplates: [] }
      }
    };

    const withSaved = instantRouter.peekBestWatchAction(
      fakePlugin,
      { name: "葬送的芙莉莲", subjectId: "400602", watchUrl: "https://www.bilibili.com/bangumi/play/ss46281" },
      3
    );
    assert.strictEqual(withSaved.actionKind, "watch_url");
    assert.strictEqual(withSaved.canDirectLaunch, true);
    assert.ok(withSaved.label.includes("B站"));

    const withOnair = instantRouter.peekBestWatchAction(
      fakePlugin,
      { name: "葬送的芙莉莲", subjectId: "400602", watchUrl: "" },
      3
    );
    assert.strictEqual(withOnair.actionKind, "official");
    assert.strictEqual(withOnair.label, "去 B站 看第 3 集");

    const smartEmptyFallback = instantRouter.peekBestWatchAction(
      fakePlugin,
      { name: "无正版番", subjectId: "123456", watchUrl: "" },
      2
    );
    assert.strictEqual(smartEmptyFallback.actionKind, "drawer");
    assert.strictEqual(smartEmptyFallback.label, "在线看第 2 集");

    fakePlugin.settings.instantWatch.defaultActionMode = "animeko";
    const animekoPreferred = instantRouter.peekBestWatchAction(
      fakePlugin,
      { name: "无正版番", subjectId: "123456", watchUrl: "" },
      2
    );
    assert.strictEqual(animekoPreferred.actionKind, "animeko");
    assert.strictEqual(animekoPreferred.label, "在 Animeko 看第 2 集");
    assert.strictEqual(fakePlugin.settings.onairMap, undefined, "Onair dictionary must never be stored in plugin.settings");
    assert.strictEqual(fakePlugin.settings.instantWatch.onairMap, undefined, "Onair dictionary must never enter settings");
  });

  await runTest("[Major-1] Explicit global modes (ask/animeko/official) and perAnimeOverrides are never hijacked by enabled/cached cloud", async () => {
    const origResolve = nasBridgeSvc.resolveNasEpisodeForAnime;
    const origPeek = nasBridgeSvc.peekCachedNasEpisode;
    const origLaunchNas = nasBridgeSvc.launchNasEpisodeStream;
    const origWin = global.window;

    let cloudProbeCount = 0;
    let cloudLaunchCount = 0;
    const openedUrls = [];
    const winListeners = {};
    global.window = {
      open: (u) => { openedUrls.push(u); return {}; },
      addEventListener: (ev, fn) => { winListeners[ev] = winListeners[ev] || []; winListeners[ev].push(fn); },
      removeEventListener: () => {}
    };

    nasBridgeSvc.peekCachedNasEpisode = () => ({
      found: true,
      serverType: "openlist",
      serverLabel: "OpenList",
      seriesName: "葬送的芙莉莲"
    });
    nasBridgeSvc.resolveNasEpisodeForAnime = async () => {
      cloudProbeCount += 1;
      return { found: true, serverType: "openlist", serverLabel: "OpenList", episodeNumber: 3, directStreamUrl: "https://cdn.example.com/3.mkv" };
    };
    nasBridgeSvc.launchNasEpisodeStream = async () => {
      cloudLaunchCount += 1;
      return { ok: true, mode: "external_player" };
    };

    try {
      const item = { name: "葬送的芙莉莲", subjectId: "400602", watchUrl: "", watchedEpisodes: 2 };
      const plugin = {
        _bm11OnairMap: {
          v: 1,
          updatedAtMs: Date.now(),
          sites: { bilibili: { title: "哔哩哔哩", urlTemplate: "https://www.bilibili.com/bangumi/media/md{{id}}/" } },
          bySubject: { "400602": [["bilibili", "21087073"]] }
        },
        settings: {
          nasBridge: { enabled: true, serverType: "openlist", serverUrl: "https://alist.example.com", authMode: "none" },
          instantWatch: { defaultActionMode: "ask", checkInPromptEnabled: true, perAnimeOverrides: {}, customTemplates: [] }
        }
      };

      // Case 1: defaultActionMode === "ask" -> NEVER hijacked by cloud preview or launch
      const askPreview = instantRouter.peekBestWatchAction(plugin, item, 3);
      assert.strictEqual(askPreview.actionKind, "drawer");
      assert.strictEqual(askPreview.canDirectLaunch, false);
      assert.strictEqual(askPreview.lockedByPreference, true);
      await instantRouter.launchOnlineOrCloudWatch(plugin, item, { episode: 3 });
      assert.strictEqual(cloudProbeCount, 0, "defaultActionMode='ask' must NOT probe cloud");
      assert.strictEqual(cloudLaunchCount, 0, "defaultActionMode='ask' must NOT launch cloud");

      // Case 2: defaultActionMode === "animeko" -> ALWAYS launches Animeko, never cloud
      plugin.settings.instantWatch.defaultActionMode = "animeko";
      const animekoPreview = instantRouter.peekBestWatchAction(plugin, item, 3);
      assert.strictEqual(animekoPreview.actionKind, "animeko");
      assert.strictEqual(animekoPreview.canDirectLaunch, true);
      assert.strictEqual(animekoPreview.lockedByPreference, true);
      const animekoLaunchRes = await instantRouter.launchOnlineOrCloudWatch(plugin, item, { episode: 3 });
      assert.strictEqual(animekoLaunchRes.ok, true);
      assert.strictEqual(animekoLaunchRes.mode, "animeko");
      assert.strictEqual(openedUrls[openedUrls.length - 1], "ani://subjects/400602?ep=3");
      assert.strictEqual(cloudProbeCount, 0, "defaultActionMode='animeko' must NOT probe cloud");

      // Case 3: defaultActionMode === "smart" + perAnimeOverrides animeko -> still locked to animeko
      plugin.settings.instantWatch.defaultActionMode = "smart";
      plugin.settings.instantWatch.perAnimeOverrides["bgm:400602"] = { kind: "animeko" };
      const overridePreview = instantRouter.peekBestWatchAction(plugin, item, 3);
      assert.strictEqual(overridePreview.actionKind, "animeko");
      assert.strictEqual(overridePreview.lockedByPreference, true);
      const overrideLaunchRes = await instantRouter.launchOnlineOrCloudWatch(plugin, item, { episode: 3 });
      assert.strictEqual(overrideLaunchRes.mode, "animeko");
      assert.strictEqual(cloudProbeCount, 0, "perAnimeOverrides='animeko' must NOT probe cloud");

      // Case 4: smart without override or watch_url -> cloud IS prioritized properly
      delete plugin.settings.instantWatch.perAnimeOverrides["bgm:400602"];
      const smartPreview = instantRouter.peekBestWatchAction(plugin, item, 3);
      assert.strictEqual(smartPreview.actionKind, "cloud");
      assert.strictEqual(smartPreview.lockedByPreference, false);
      const smartLaunchRes = await instantRouter.launchOnlineOrCloudWatch(plugin, item, { episode: 3 });
      assert.strictEqual(smartLaunchRes.ok, true);
      assert.strictEqual(cloudProbeCount, 1, "smart mode without override should probe cloud");
      assert.strictEqual(cloudLaunchCount, 1);
    } finally {
      nasBridgeSvc.resolveNasEpisodeForAnime = origResolve;
      nasBridgeSvc.peekCachedNasEpisode = origPeek;
      nasBridgeSvc.launchNasEpisodeStream = origLaunchNas;
      global.window = origWin;
    }
  });

  await runTest("[Major-2 & Minor-1] Mobile watch_url Bilibili scheme priority and cloud session registration", async () => {
    const origWin = global.window;
    const origReqUrl = mockObsidian.requestUrl;
    const origForceMobile = globalThis.__BANGUMI_FORCE_MOBILE_ENV__;
    const origPlatMobile = mockObsidian.Platform.isMobile;
    const origNasLaunch = nasBridgeSvc.launchNasEpisodeStream;
    const openedUrls = [];
    const winListeners = {};

    globalThis.__BANGUMI_FORCE_MOBILE_ENV__ = true;
    mockObsidian.Platform.isMobile = true;
    global.window = {
      __BANGUMI_FORCE_MOBILE_ENV__: true,
      open: (u) => { openedUrls.push(u); return {}; },
      addEventListener: (ev, fn) => { winListeners[ev] = winListeners[ev] || []; winListeners[ev].push(fn); },
      removeEventListener: () => {}
    };
    mockObsidian.requestUrl = async ({ url }) => {
      if (url.includes("season_id=39462")) {
        return {
          status: 200,
          json: { code: 0, result: { episodes: [{ id: 451234, title: "1" }, { id: 451235, title: "2" }] } }
        };
      }
      return { status: 404, json: null };
    };

    try {
      const item = { name: "测试番剧", subjectId: "328609", watchedEpisodes: 1 };
      const plugin = { settings: { nasBridge: { enabled: false }, instantWatch: { defaultActionMode: "smart" } } };

      const wRes = await instantRouter.executeWatchTarget(
        plugin,
        item,
        { kind: "watch_url", url: "https://www.bilibili.com/bangumi/play/ss39462" },
        { episode: 2 }
      );
      assert.strictEqual(wRes.ok, true);
      assert.strictEqual(wRes.mode, "bilibili_watch_url");
      assert.strictEqual(openedUrls[0], "bilibili://bangumi/play/451235", "Mobile Bilibili watch_url should launch client scheme first");
      assert.ok(plugin._bm11PendingWatchSession && plugin._bm11PendingWatchSession.episode === 2);

      // Clear fallback watch timers via pagehide simulation
      if (Array.isArray(winListeners.pagehide)) {
        winListeners.pagehide.forEach((fn) => { try { fn(); } catch {} });
      }

      // [Major-2] Cloud execution registers 3-minute return prompt session for non-desktop/web playback
      nasBridgeSvc.launchNasEpisodeStream = async () => ({ ok: true, mode: "mobile_scheme", serverLabel: "OpenList" });
      plugin._bm11PendingWatchSession = null;
      const cRes = await instantRouter.executeWatchTarget(
        plugin,
        item,
        { kind: "cloud", resolved: { found: true, serverType: "openlist", serverLabel: "OpenList", episodeNumber: 2 } },
        { episode: 2 }
      );
      assert.strictEqual(cRes.ok, true);
      assert.ok(plugin._bm11PendingWatchSession && plugin._bm11PendingWatchSession.sourceLabel === "OpenList", "Cloud mobile/web launch should register return prompt session");
    } finally {
      global.window = origWin;
      mockObsidian.requestUrl = origReqUrl;
      mockObsidian.Platform.isMobile = origPlatMobile;
      globalThis.__BANGUMI_FORCE_MOBILE_ENV__ = origForceMobile;
      nasBridgeSvc.launchNasEpisodeStream = origNasLaunch;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
