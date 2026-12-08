"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

let currentElectronMock = null;
const mockObsidian = {
  Platform: { isMobile: false, isDesktop: true, isDesktopApp: true, isIosApp: false, isAndroidApp: false },
  Notice: function MockNotice() {},
  Setting: function MockSetting() {},
  Modal: function MockModal() {},
  normalizePath: (p) => String(p || "").replace(/\\/g, "/"),
  requestUrl: async () => ({ status: 404, json: null, text: "" })
};

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "obsidian") return mockObsidian;
  if (request === "electron") {
    if (currentElectronMock instanceof Error) throw currentElectronMock;
    return currentElectronMock;
  }
  return origLoad.call(this, request, parent, isMain);
};

const platformEnv = require("../src/platform-env.js");
const syncService = require("../src/bangumi-sync-service.js");
const instantRouter = require("../src/instant-watch-router-service.js");
const roxyService = require("../src/roxy-mascot-service.js");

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
  await runTest("sanitizeBangumiTokenInput strips quotes, backticks, Bearer prefix and whitespace", () => {
    assert.strictEqual(syncService.sanitizeBangumiTokenInput(""), "");
    assert.strictEqual(syncService.sanitizeBangumiTokenInput(null), "");
    assert.strictEqual(syncService.sanitizeBangumiTokenInput('  "Bearer bgm_pat_abc-123_XYZ\r\n"  '), "bgm_pat_abc-123_XYZ");
    assert.strictEqual(syncService.sanitizeBangumiTokenInput("\t'bearer   token_9988' "), "token_9988");
    assert.strictEqual(syncService.sanitizeBangumiTokenInput("`pat_no_prefix`"), "pat_no_prefix");
    assert.strictEqual(syncService.sanitizeBangumiTokenInput("plain-token_01"), "plain-token_01");
  });

  await runTest("openExternalUrlInSystemBrowser rejects invalid and non-http(s) URLs", () => {
    const extCalls = [];
    const winCalls = [];
    currentElectronMock = { shell: { openExternal: (u) => extCalls.push(u) } };
    global.window = { open: (u, t, f) => winCalls.push({ u, t, f }) };

    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser(""), false);
    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser("not-a-url"), false);
    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser("javascript:alert(1)"), false);
    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser("file:///C:/Windows/win.ini"), false);
    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser("bgm://subject/1"), false);
    assert.strictEqual(extCalls.length, 0);
    assert.strictEqual(winCalls.length, 0);
  });

  await runTest("openExternalUrlInSystemBrowser prioritizes electron.shell.openExternal on desktop", () => {
    const extCalls = [];
    const winCalls = [];
    mockObsidian.Platform.isMobile = false;
    mockObsidian.Platform.isDesktop = true;
    currentElectronMock = {
      shell: {
        openExternal: (url) => {
          extCalls.push(url);
          return Promise.resolve();
        }
      }
    };
    global.window = {
      open: (url, target, features) => {
        winCalls.push({ url, target, features });
      }
    };

    const targetUrl = "https://next.bgm.tv/demo/access-token";
    const ok = platformEnv.openExternalUrlInSystemBrowser(`  ${targetUrl}\n`);
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(extCalls, [targetUrl]);
    assert.strictEqual(winCalls.length, 0, "must not call window.open when shell.openExternal succeeds");
  });

  await runTest("openExternalUrlInSystemBrowser falls back to window.open on mobile or when shell throws", () => {
    const winCalls = [];
    global.window = {
      open: (url, target, features) => {
        winCalls.push({ url, target, features });
      }
    };

    // Case A: shell.openExternal throws on desktop -> fallback window.open
    mockObsidian.Platform.isMobile = false;
    currentElectronMock = {
      shell: {
        openExternal: () => {
          throw new Error("boom");
        }
      }
    };
    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser("https://bgm.tv/"), true);
    assert.deepStrictEqual(winCalls[0], {
      url: "https://bgm.tv/",
      target: "_blank",
      features: "noopener,noreferrer"
    });

    // Case B: mobile environment -> bypass shell.openExternal and use window.open
    const extCallsMobile = [];
    mockObsidian.Platform.isMobile = true;
    currentElectronMock = { shell: { openExternal: (u) => extCallsMobile.push(u) } };
    assert.strictEqual(platformEnv.openExternalUrlInSystemBrowser("https://doc.oplist.org/"), true);
    assert.strictEqual(extCallsMobile.length, 0);
    assert.strictEqual(winCalls.length, 2);

    mockObsidian.Platform.isMobile = false;
  });

  await runTest("getCloudSetupBenefitsSummary returns device-specific benefits and CTA", () => {
    const pc = instantRouter.getCloudSetupBenefitsSummary(false);
    assert.strictEqual(pc.deviceKind, "desktop");
    assert.ok(pc.title.includes("OpenList") && pc.title.includes("WebDAV"));
    assert.ok(pc.benefitText.includes("占硬盘") || pc.benefitText.includes("播放器"));
    assert.strictEqual(pc.ctaLabel, "连接私有云盘");

    const mob = instantRouter.getCloudSetupBenefitsSummary(true);
    assert.strictEqual(mob.deviceKind, "mobile");
    assert.ok(mob.benefitText.includes("手机"));
    assert.strictEqual(mob.ctaLabel, "连接私有云盘");
  });

  await runTest("No stale @container bmdesk or external window.open(https) remains in src/", () => {
    const srcDir = path.resolve(__dirname, "..", "src");
    const jsFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith(".js"));
    for (const file of jsFiles) {
      const content = fs.readFileSync(path.join(srcDir, file), "utf8");
      assert.ok(!/@container\s+bmdesk\b/.test(content), `${file} must not contain @container bmdesk`);
      if (file !== "platform-env.js" && file !== "instant-watch-router-service.js") {
        assert.ok(
          !/window\.open\(\s*["'`]https?:\/\//.test(content),
          `${file} must not call bare window.open on http(s) URLs`
        );
      }
    }
  });

  await runTest("Container-query breakpoints for sidebar (340px) and half-screen (640px) exist in CSS modules", () => {
    const deskCss = fs.readFileSync(path.resolve(__dirname, "..", "src", "dashboard-2d-desk.js"), "utf8");
    for (const q of [
      "@container curator-desk (max-width: 900px)",
      "@container curator-desk (max-width: 880px)",
      "@container curator-desk (max-width: 560px)",
      "@container curator-desk (max-width: 540px)",
      "@container curator-desk (max-width: 460px)",
      "@container curator-desk (max-width: 370px)"
    ]) {
      assert.ok(deskCss.includes(q), `dashboard-2d-desk.js missing ${q}`);
    }
    const hallsCss = fs.readFileSync(path.resolve(__dirname, "..", "src", "v08-halls-aesthetic.js"), "utf8");
    assert.ok(hallsCss.includes("container-name: curator-desk;"), "v08-halls-aesthetic.js must declare curator-desk");
    assert.ok(hallsCss.includes("@container curator-desk (max-width: 640px)"), "missing 640px hall table query");

    const stageCss = fs.readFileSync(path.resolve(__dirname, "..", "src", "v07-styles-stage.js"), "utf8");
    assert.ok(stageCss.includes("@container bm7stage (max-width: 440px)"), "v07-styles-stage.js missing 440px stage");
    assert.ok(stageCss.includes("@container bm7drawer (max-width: 440px)"), "v07-styles-stage.js missing 440px drawer");

    const gameCss = fs.readFileSync(path.resolve(__dirname, "..", "src", "v07-styles-game.js"), "utf8");
    assert.ok(gameCss.includes("container-name:bm7drawer"), "v07-styles-game.js missing bm7drawer");
    assert.ok(gameCss.includes("@container bm7stage (max-width: 440px)"), "v07-styles-game.js missing 440px hero");

    const rcCss = fs.readFileSync(path.resolve(__dirname, "..", "src", "v08-rating-compare.js"), "utf8");
    assert.ok(rcCss.includes("@container bm9rc (max-width: 420px)"), "v08-rating-compare.js missing 420px query");

    const gsCss = fs.readFileSync(path.resolve(__dirname, "..", "src", "v08-gallery-sanctuary.js"), "utf8");
    assert.ok(gsCss.includes("@container bmgssanc (max-width:380px)"), "v08-gallery-sanctuary.js missing 380px query");

    assert.ok(
      deskCss.includes("body:not(.is-mobile) .curator-desk-root:not(.is-mobile-desk) .curator-filter-bar{flex-wrap:wrap !important;"),
      "dashboard-2d-desk.js must wrap .curator-filter-bar on desktop narrow panes"
    );
    assert.ok(
      deskCss.includes("body:not(.is-mobile) .curator-desk-root:not(.is-mobile-desk) .curator-catalog-tagbar{flex-wrap:wrap !important;"),
      "dashboard-2d-desk.js must wrap .curator-catalog-tagbar on desktop narrow panes"
    );
    assert.ok(hallsCss.includes("@container bmhall (max-width: 560px)"), "v08-halls-aesthetic.js missing 560px narrow query");
    assert.ok(
      hallsCss.includes("body:not(.is-mobile) .curator-desk-root:not(.is-mobile-desk) .bm8-dossier-tabs") &&
        hallsCss.includes("body:not(.is-mobile) .curator-desk-root:not(.is-mobile-desk) .bm8-voice-filter-strip") &&
        hallsCss.includes("body:not(.is-mobile) .curator-desk-root:not(.is-mobile-desk) .bm8-liner-rail"),
      "v08-halls-aesthetic.js must wrap dossier tabs and voice liner rail on desktop narrow panes"
    );
  });

  await runTest("Roxy bindRoxyLeafBoundsAnchor measures inner view/desk, auto-collapses <=480px without mutating settings, and restores on widen", () => {
    const mkCls = () => {
      const s = new Set();
      return {
        add: (...a) => a.forEach((x) => s.add(x)),
        remove: (...a) => a.forEach((x) => s.delete(x)),
        toggle: (x, force) => (force === undefined ? (s.has(x) ? (s.delete(x), false) : (s.add(x), true)) : (force ? s.add(x) : s.delete(x), Boolean(force))),
        contains: (x) => s.has(x)
      };
    };
    let effInnerW = 340;
    let effDeskW = 299;
    const observed = [];
    const origDoc = global.document;
    const origWin = global.window;
    const origRO = global.ResizeObserver;
    const origRAF = global.requestAnimationFrame;
    const origCAF = global.cancelAnimationFrame;

    try {
      const bubbleEl = { classList: mkCls() };
      const deskEl = {
        isConnected: true,
        getBoundingClientRect: () => ({ left: 60, top: 74, width: effDeskW, height: 800, right: 60 + effDeskW, bottom: 874 })
      };
      const innerEl = {
        isConnected: true,
        getBoundingClientRect: () => ({ left: 44, top: 68, width: effInnerW, height: 872, right: 44 + effInnerW, bottom: 940 })
      };
      const paneEl = {
        isConnected: true,
        getBoundingClientRect: () => ({ left: 44, top: 40, width: 1200, height: 900, right: 1244, bottom: 940 }),
        querySelector: (sel) => {
          if (sel.includes(".bangumi-score-dashboard-view")) return innerEl;
          if (sel.includes(".curator-desk-root")) return deskEl;
          return null;
        }
      };
      const hostEl = { closest: () => paneEl };
      const props = new Map();
      const targetEl = {
        isConnected: true,
        classList: mkCls(),
        dataset: {},
        parentElement: null,
        style: {
          setProperty: (k, v) => props.set(k, v),
          getPropertyValue: (k) => props.get(k) || ""
        },
        querySelector: (sel) => (sel === ".curator-roxy-bubble" ? bubbleEl : null)
      };

      global.document = { body: { classList: mkCls() }, documentElement: {} };
      global.window = {
        innerWidth: 1440,
        innerHeight: 940,
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({ contain: "none", transform: "none", filter: "none", perspective: "none", backdropFilter: "none" })
      };
      global.ResizeObserver = class MockRO {
        observe(el) { observed.push(el); }
        disconnect() {}
      };
      global.requestAnimationFrame = (fn) => { fn(); return 1; };
      global.cancelAnimationFrame = () => {};

      const cleanup = roxyService.bindRoxyLeafBoundsAnchor(targetEl, hostEl);
      assert.ok(observed.includes(paneEl) && observed.includes(innerEl) && observed.includes(deskEl), "must observe paneEl, innerEl, and deskEl");
      assert.strictEqual(targetEl.classList.contains("is-narrow-pane-collapsed"), true, "must collapse when inner effWidth <= 480");
      assert.strictEqual(targetEl.style.getPropertyValue("--roxy-pane-max-bubble-w"), `${Math.max(156, Math.min(268, Math.round(299 - 36)))}px`);
      assert.strictEqual(targetEl.style.bottom, "8px");

      // User manually expands inside narrow pane -> removes collapsed class
      targetEl.dataset.roxyNarrowUserExpanded = "1";
      targetEl._syncRoxyBoundsNow();
      assert.strictEqual(targetEl.classList.contains("is-narrow-pane-collapsed"), false, "manual narrow expand must clear collapsed class");

      // Widening back above 480px restores wide layout & clears narrow user override
      effInnerW = 640;
      effDeskW = 595;
      targetEl._syncRoxyBoundsNow();
      assert.strictEqual(targetEl.classList.contains("is-narrow-pane-collapsed"), false);
      assert.strictEqual(targetEl.classList.contains("is-compact-pane"), true);
      assert.strictEqual(targetEl.dataset.roxyNarrowUserExpanded, undefined);
      assert.strictEqual(targetEl.style.getPropertyValue("--roxy-pane-max-bubble-w"), "268px");

      // Narrowing again restarts collapsed automatically
      effInnerW = 340;
      effDeskW = 299;
      targetEl._syncRoxyBoundsNow();
      assert.strictEqual(targetEl.classList.contains("is-narrow-pane-collapsed"), true);

      const roxyCss = roxyService.getRoxy2DMascotStyles();
      assert.ok(roxyCss.includes(".curator-roxy-widget.is-narrow-pane-collapsed .curator-roxy-stage{height:0 !important;"));
      assert.ok(roxyCss.includes(".curator-roxy-widget.is-narrow-pane-collapsed .curator-roxy-bubble:not(.is-narrow-user-open){display:none !important;}"));
      assert.ok(roxyCss.includes(".curator-roxy-widget.is-narrow-pane-collapsed .curator-roxy-dock-bar{height:26px !important;"));

      cleanup();
    } finally {
      global.document = origDoc;
      global.window = origWin;
      global.ResizeObserver = origRO;
      global.requestAnimationFrame = origRAF;
      global.cancelAnimationFrame = origCAF;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
