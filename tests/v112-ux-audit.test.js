"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const mockObsidian = {
  Platform: { isMobile: false, isDesktop: true, isDesktopApp: true, isIosApp: false, isAndroidApp: false },
  Notice: function MockNotice() {},
  Menu: function MockMenu() {},
  Setting: function MockSetting() {},
  Modal: function MockModal() {},
  normalizePath: (p) => String(p || "").replace(/\\/g, "/"),
  requestUrl: async () => ({ status: 404, json: null, text: "" })
};

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "obsidian") return mockObsidian;
  return origLoad.call(this, request, parent, isMain);
};

const deskMod = require("../src/dashboard-2d-desk.js");
const instantRouter = require("../src/instant-watch-router-service.js");
const syncSvc = require("../src/bangumi-sync-service.js");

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
  /* ---- 1. 顶栏与「更多」菜单动态互斥去重 ---- */
  await runTest("buildDashboardMoreMenuPlan excludes all visible topbar/ribbon items on 1440px wide desktop", () => {
    const planWithPat = deskMod.buildDashboardMoreMenuPlan({
      hasPoster: true,
      hasCrossHall: true,
      hasCloudConfig: true,
      cloudConnected: true,
      cloudConnectedLabel: "已连 OpenList",
      hasBangumiSync: true,
      hasBgmPat: true,
      hasLocalMediaLinker: true,
      isMarkdown: false,
      isReordering: false,
      visibleOutside: {
        bangumiSync: true,
        localMediaLinker: true,
        reorderTabs: true,
        viewSwitch: true,
        resetLayout: true
      }
    });
    assert.deepStrictEqual(
      planWithPat.primary.map((x) => x.key),
      ["poster", "crossHall", "cloudConfig"]
    );
    assert.strictEqual(planWithPat.overflow.length, 0, "1440px wide desktop must have zero duplicate overflow items");

    const planNoPat = deskMod.buildDashboardMoreMenuPlan({
      hasPoster: true,
      hasCrossHall: true,
      hasCloudConfig: true,
      cloudConnected: false,
      cloudConnectedLabel: "未连接",
      hasBangumiSync: true,
      hasBgmPat: false,
      hasLocalMediaLinker: true,
      isMarkdown: false,
      isReordering: false,
      visibleOutside: {
        bangumiSync: false,
        localMediaLinker: true,
        reorderTabs: true,
        viewSwitch: true,
        resetLayout: true
      }
    });
    assert.deepStrictEqual(
      planNoPat.primary.map((x) => x.key),
      ["poster", "crossHall", "cloudConfig", "bangumiSync"]
    );
    assert.strictEqual(planNoPat.overflow.length, 0, "1440px without PAT still hides already-visible buttons");
  });

  await runTest("buildDashboardMoreMenuPlan dynamically absorbs hidden items at 640px half-screen and 340px sidebar", () => {
    // 640px (<=900px): viewSwitch & resetLayout hidden; linker, reorderTabs, sync still visible
    const plan640 = deskMod.buildDashboardMoreMenuPlan({
      hasPoster: true,
      hasCrossHall: true,
      hasCloudConfig: true,
      hasBangumiSync: true,
      hasBgmPat: true,
      hasLocalMediaLinker: true,
      isMarkdown: false,
      isReordering: false,
      visibleOutside: {
        bangumiSync: true,
        localMediaLinker: true,
        reorderTabs: true,
        viewSwitch: false,
        resetLayout: false
      }
    });
    assert.deepStrictEqual(
      plan640.overflow.map((x) => x.key),
      ["viewSwitch", "resetLayout"]
    );

    // 340px (<=540px): all 5 collapsed -> all taken over in overflow!
    const plan340 = deskMod.buildDashboardMoreMenuPlan({
      hasPoster: true,
      hasCrossHall: true,
      hasCloudConfig: true,
      hasBangumiSync: true,
      hasBgmPat: true,
      hasLocalMediaLinker: true,
      isMarkdown: true,
      isReordering: true,
      visibleOutside: {
        bangumiSync: false,
        localMediaLinker: false,
        reorderTabs: false,
        viewSwitch: false,
        resetLayout: false
      }
    });
    assert.deepStrictEqual(
      plan340.overflow.map((x) => x.key),
      ["bangumiSync", "localMediaLinker", "reorderTabs", "viewSwitch", "resetLayout"]
    );
    assert.strictEqual(plan340.overflow.find((x) => x.key === "reorderTabs").label, "完成展区标签排序");
    assert.strictEqual(plan340.overflow.find((x) => x.key === "viewSwitch").label, "打开番剧档案馆视图");
  });

  await runTest("isExposedActionVisible detects hidden, detached, zero-rect, and visible elements accurately", () => {
    assert.strictEqual(deskMod.isExposedActionVisible(null), false);
    assert.strictEqual(deskMod.isExposedActionVisible({ isConnected: false }), false);
    const makeEl = (display, w, h) => ({
      isConnected: true,
      ownerDocument: { defaultView: { getComputedStyle: () => ({ display, visibility: "visible", opacity: "1" }) } },
      getBoundingClientRect: () => ({ width: w, height: h })
    });
    assert.strictEqual(deskMod.isExposedActionVisible(makeEl("none", 80, 32)), false);
    assert.strictEqual(deskMod.isExposedActionVisible(makeEl("inline-flex", 0, 0)), false);
    assert.strictEqual(deskMod.isExposedActionVisible(makeEl("inline-flex", 84, 32)), true);
    assert.strictEqual(
      deskMod.isExposedActionVisible(Object.assign(makeEl("inline-flex", 84, 32), { dataset: { topOverflowHidden: "1" } })),
      false
    );
  });

  await runTest("Priority+ topbar engine guarantees zero-wrap fit across 1440px->300px->1440px sweep (PAT on & off) with hysteresis", () => {
    const metricsWithPat = {
      padXNormal: 32,
      padXCompact6: 20,
      padXCompact7: 16,
      brandFullWidth: 152,
      brandCompact6Width: 102,
      brandCompact7Width: 84,
      appearanceFull: 102,
      appearanceShort: 64,
      appearanceShort6: 60,
      appearanceIcon: 30,
      refreshFull: 68,
      refreshCompact: 32,
      refreshCompact7: 30,
      reset: 104,
      viewSwitch: 128,
      linker: 92,
      sync: 118,
      enter3DFull: 86,
      enter3DCompact6: 82,
      enter3DCompact7: 74,
      moreFull: 68,
      moreCompact: 32,
      moreCompact7: 30,
      rowGapNormal: 14,
      rowGapCompact6: 8,
      rowGapCompact7: 6,
      btnGapNormal: 6,
      btnGap6: 5,
      btnGap7: 4,
      safetyBuffer: 8
    };
    const metricsNoPat = Object.assign({}, metricsWithPat, { sync: 0 });

    for (const [label, m, hasPat] of [
      ["PAT-enabled (8 buttons)", metricsWithPat, true],
      ["PAT-disabled (7 buttons)", metricsNoPat, false]
    ]) {
      // Shrinking sweep: monotonic non-decreasing level & guaranteed single-row fit when level <= 7
      let prevLv = null;
      for (let w = 1440; w >= 300; w -= 10) {
        const lv = deskMod.computeTopbarPriorityLevel(w, m, { prevLevel: prevLv, hysteresisPx: 6 });
        if (prevLv !== null) {
          assert.ok(lv >= prevLv, `${label}: level must not decrease while shrinking at w=${w} (${prevLv}->${lv})`);
        }
        if (lv <= 7) {
          const req = deskMod.calcTopbarRequiredWidth(lv, m);
          assert.ok(req <= w, `${label}: level ${lv} required ${req}px > avail ${w}px`);
        }
        // Mutual exclusion partition check between topbar & 更多 menu at every width
        const hid = deskMod.getTopbarOverflowHiddenMap(lv);
        const plan = deskMod.buildDashboardMoreMenuPlan({
          hasPoster: true,
          hasCrossHall: true,
          hasCloudConfig: true,
          hasBangumiSync: true,
          hasBgmPat: hasPat,
          hasLocalMediaLinker: true,
          isMarkdown: false,
          isReordering: false,
          visibleOutside: {
            bangumiSync: hasPat ? !hid.bangumiSync : false,
            localMediaLinker: !hid.localMediaLinker,
            reorderTabs: w > 540,
            viewSwitch: !hid.viewSwitch,
            resetLayout: !hid.resetLayout
          }
        });
        const ovKeys = new Set(plan.overflow.map((x) => x.key));
        assert.strictEqual(ovKeys.has("resetLayout"), hid.resetLayout, `${label}@${w}: resetLayout partition`);
        assert.strictEqual(ovKeys.has("viewSwitch"), hid.viewSwitch, `${label}@${w}: viewSwitch partition`);
        assert.strictEqual(ovKeys.has("localMediaLinker"), hid.localMediaLinker, `${label}@${w}: linker partition`);
        if (hasPat) {
          assert.strictEqual(ovKeys.has("bangumiSync"), hid.bangumiSync, `${label}@${w}: bangumiSync partition`);
        }
        prevLv = lv;
      }

      // 340px sidebar (~318px topbar box) must stay single-row (level <= 7)
      const lv340 = deskMod.computeTopbarPriorityLevel(318, m, { prevLevel: null });
      assert.ok(lv340 <= 7, `${label}: 340px sidebar (318px box) must stay single-row, got level ${lv340}`);

      // Widening sweep: monotonic non-increasing back to level 0
      for (let w = 300; w <= 1440; w += 10) {
        const lv = deskMod.computeTopbarPriorityLevel(w, m, { prevLevel: prevLv, hysteresisPx: 6 });
        assert.ok(lv <= prevLv, `${label}: level must not increase while widening at w=${w} (${prevLv}->${lv})`);
        prevLv = lv;
      }
      assert.strictEqual(prevLv, 0, `${label}: must restore cleanly to level 0 at 1440px`);
    }

    // Hysteresis anti-jitter around Level 0 <-> Level 1 boundary
    const req0 = deskMod.calcTopbarRequiredWidth(0, metricsWithPat);
    const shrinkLv = deskMod.computeTopbarPriorityLevel(req0 - 1, metricsWithPat, { prevLevel: 0, hysteresisPx: 6 });
    assert.strictEqual(shrinkLv, 1, "must immediately step up to level 1 when 1px below level 0 width");
    const jiggleLv = deskMod.computeTopbarPriorityLevel(req0 + 3, metricsWithPat, { prevLevel: 1, hysteresisPx: 6 });
    assert.strictEqual(jiggleLv, 1, "must hold level 1 inside +6px hysteresis band to prevent oscillation");
    const restoreLv = deskMod.computeTopbarPriorityLevel(req0 + 6, metricsWithPat, { prevLevel: 1, hysteresisPx: 6 });
    assert.strictEqual(restoreLv, 0, "must restore to level 0 once beyond hysteresis band");

    // Mobile mode stays compact single-row at 390px and 320px
    assert.strictEqual(deskMod.computeTopbarPriorityLevel(366, metricsNoPat, { isMobile: true }), 6);
    assert.strictEqual(deskMod.computeTopbarPriorityLevel(306, metricsNoPat, { isMobile: true }), 7);
  });

  /* ---- 2. 馆内云盘连接指引与抽屉导出 ---- */
  await runTest("getCloudProtocolGuideSpec provides complete 3-step specs for OpenList, Jellyfin/Emby, WebDAV", () => {
    assert.strictEqual(typeof instantRouter.openCloudSourceConfigDrawer, "function");
    for (const proto of ["openlist", "jellyfin", "emby", "webdav"]) {
      const spec = instantRouter.getCloudProtocolGuideSpec(proto);
      assert.strictEqual(spec.steps.length, 3, `${proto} must have 3 steps`);
      assert.ok(spec.urlPlaceholder.startsWith("http"), `${proto} placeholder must be valid http(s) URL`);
    }
    const ol = instantRouter.getCloudProtocolGuideSpec("openlist");
    assert.ok(ol.docUrl.includes("OpenList"));
    assert.strictEqual(ol.exampleUrl, "http://127.0.0.1:5233");
  });

  /* ---- 3. Bangumi 个人令牌最小 3 项权限与 401/403 诊断 ---- */
  await runTest("BGM_TOKEN_REQUIRED_SCOPES specifies exact minimal 3 scopes without write:topic/wiki/user", () => {
    const scopes = syncSvc.BGM_TOKEN_REQUIRED_SCOPES.map((s) => s.scope);
    assert.deepStrictEqual(scopes, ["read:collection", "write:collection", "read:user"]);
    const msg401 = syncSvc.formatBangumiAuthError(401, "write");
    assert.ok(msg401.includes("401") && msg401.includes("过期"));
    const msg403Write = syncSvc.formatBangumiAuthError(403, "write");
    assert.ok(msg403Write.includes("403") && msg403Write.includes("write:collection"));
    const msg403Verify = syncSvc.formatBangumiAuthError(403, "verify");
    assert.ok(msg403Verify.includes("read:user") && msg403Verify.includes("write:collection"));
    const msg403Read = syncSvc.formatBangumiAuthError(403, "read_collections");
    assert.ok(msg403Read.includes("read:collection"));
  });

  await runTest("Bangumi API 403 returns authFailure and friendly scope error across verify/push/queue", async () => {
    const fakePlugin = {
      settings: {
        bangumiSync: {
          accessToken: "pat_scope_missing_123",
          autoPushOnEdit: true,
          pendingQueue: [
            { subjectId: "1001", animeName: "番A", patch: { state: "在看" } },
            { subjectId: "1002", animeName: "番B", patch: { state: "已看" } }
          ]
        }
      },
      saveSettings: async () => {}
    };

    let callCount = 0;
    const mock403 = async () => {
      callCount += 1;
      return { status: 403, json: { title: "Forbidden", description: "insufficient scope" }, text: "" };
    };

    const verRes = await syncSvc.verifyBangumiAccessToken(fakePlugin, "pat_scope_missing_123", { requestFn: mock403 });
    assert.strictEqual(verRes.ok, false);
    assert.strictEqual(verRes.authFailure, true);
    assert.ok(verRes.error.includes("read:user"));

    const pushRes = await syncSvc.pushSubjectCollectionToBangumi(fakePlugin, { subjectId: "1001", state: "在看" }, { state: "在看" }, { requestFn: mock403 });
    assert.strictEqual(pushRes.ok, false);
    assert.strictEqual(pushRes.authFailure, true);
    assert.ok(pushRes.error.includes("write:collection"));

    callCount = 0;
    const qRes = await syncSvc.flushBangumiPendingQueue(fakePlugin, { requestFn: mock403, silentNotice: true });
    assert.strictEqual(callCount, 1, "403 must circuit-break pendingQueue immediately instead of spamming all items");
    assert.strictEqual(qRes.remaining, 2);
  });

  /* ---- 4. Bangumi 双向同步原位变更预演与底栏汇总 ---- */
  await runTest("computeSyncActionPreview accurately models push deltas, decimal rounding, retraction warning, and comment preservation", () => {
    const entry = {
      subjectId: "425998",
      title: "葬送的芙莉莲",
      presence: "both",
      localItem: { state: "在看", watchedEpisodes: 5, totalEpisodes: 28, personalScore: 8.6 },
      remoteItem: { remoteState: "在看", epStatus: 8, totalEpisodes: 28, rate: 7, comment: "云端旧评" },
      localReviewCount: 4,
      localShortComment: "氛围神作，越看越上头"
    };

    // Push without comment opt-in: state unchanged, ep retracts 8->5 (warn!), score 7->9 (8.6 rounded), cloud comment preserved!
    const pNoCmt = syncSvc.computeSyncActionPreview(entry, "push", { includeComment: false });
    assert.strictEqual(pNoCmt.direction, "push");
    assert.strictEqual(pNoCmt.isNoOp, false);
    assert.ok(pNoCmt.unchangedLabels.includes("状态"));
    const epCh = pNoCmt.changes.find((c) => c.field === "ep");
    assert.ok(epCh && epCh.tone === "warn" && epCh.fromText === "第 8 话" && epCh.toText === "第 5 话" && epCh.noteBadge.includes("撤回 3 话"));
    const scCh = pNoCmt.changes.find((c) => c.field === "score");
    assert.ok(scCh && scCh.fromText === "7 分" && scCh.toText === "9 分" && scCh.noteBadge.includes("8.6"));
    assert.ok(pNoCmt.protections.some((p) => p.label.includes("云端原有短评不受影响")));
    assert.strictEqual(pNoCmt.warnings.length, 1);

    // Push WITH comment opt-in: warns about overwriting cloud comment!
    const pWithCmt = syncSvc.computeSyncActionPreview(entry, "push", { includeComment: true });
    const cmtCh = pWithCmt.changes.find((c) => c.field === "comment");
    assert.ok(cmtCh && cmtCh.tone === "warn" && cmtCh.noteBadge.includes("替换"));
    assert.strictEqual(pWithCmt.warnings.length, 2);

    // Push when local is unscored: preserves remote score!
    const entryNoLocalScore = Object.assign({}, entry, {
      localItem: { state: "已看", watchedEpisodes: 28, totalEpisodes: 28, personalScore: null }
    });
    const pNoScore = syncSvc.computeSyncActionPreview(entryNoLocalScore, "push");
    assert.ok(pNoScore.protections.some((p) => p.label.includes("云端原评分 7 分保留不变")));
  });

  await runTest("computeSyncActionPreview accurately models pull decimal lock protection, no-op detection, and remote_only creation", () => {
    const lockedEntry = {
      subjectId: "30001",
      title: "孤独摇滚",
      presence: "both",
      localItem: { state: "已看", watchedEpisodes: 12, personalScore: 9.5 },
      remoteItem: { remoteState: "已看", epStatus: 12, rate: 10, comment: "太强了" },
      localReviewCount: 3,
      localShortComment: ""
    };
    const pullLocked = syncSvc.computeSyncActionPreview(lockedEntry, "pull", { protectLocalDecimalScore: true });
    assert.strictEqual(pullLocked.isNoOp, true, "decimal-locked aligned item must honestly report no-op on pull");
    assert.ok(pullLocked.protections.some((p) => p.tone === "gold" && p.label.includes("9.5") && p.label.includes("10")));
    assert.ok(pullLocked.protections.some((p) => p.label.includes("3 条手札完全保留")));

    const remoteOnly = {
      subjectId: "30002",
      title: "败犬女主太多了",
      presence: "remote_only",
      localItem: null,
      remoteItem: { remoteState: "已看", epStatus: 12, rate: 8, comment: "演出很舒服" },
      localReviewCount: 0,
      localShortComment: ""
    };
    const pullCreate = syncSvc.computeSyncActionPreview(remoteOnly, "pull");
    assert.strictEqual(pullCreate.createsTarget, true);
    assert.strictEqual(pullCreate.isNoOp, false);
    assert.ok(pullCreate.modeLabel.includes("新建动画笔记"));
    assert.strictEqual(pullCreate.changes.length, 4);
  });

  await runTest("summarizeSelectedSyncPlan computes live footer counts and risk warnings", () => {
    const entries = [
      {
        subjectId: "1",
        title: "A",
        presence: "local_only",
        localItem: { state: "在看", watchedEpisodes: 6, personalScore: 8.5 },
        remoteItem: null,
        localShortComment: "好看"
      },
      {
        subjectId: "2",
        title: "B",
        presence: "remote_only",
        localItem: null,
        remoteItem: { remoteState: "想看", epStatus: 0, rate: 0, comment: "" }
      },
      {
        subjectId: "3",
        title: "C",
        presence: "both",
        localItem: { state: "在看", watchedEpisodes: 2, personalScore: 8 },
        remoteItem: { remoteState: "在看", epStatus: 5, rate: 8, comment: "" }
      }
    ];
    const decisions = new Map([
      ["1", "push"],
      ["2", "pull"],
      ["3", "push"]
    ]);
    const cmtOpt = new Map([["1", true]]);
    const plan = syncSvc.summarizeSelectedSyncPlan(entries, decisions, cmtOpt);
    assert.strictEqual(plan.total, 3);
    assert.strictEqual(plan.pushCount, 2);
    assert.strictEqual(plan.pullCount, 1);
    assert.strictEqual(plan.createRemoteCount, 1);
    assert.strictEqual(plan.createLocalCount, 1);
    assert.strictEqual(plan.commentPushCount, 1);
    assert.strictEqual(plan.warningCount, 1, "entry 3 episode retraction should count as 1 warning");
    assert.ok(plan.summaryText.includes("本次将执行 3 部") && plan.summaryText.includes("推上云 2 部") && plan.summaryText.includes("拉回本地 1 部"));
  });

  /* ---- 5. 静态源码架构守卫 ---- */
  await runTest("Static source guards: scope guidance accuracy, settings focus mode, zero-scroll-jump sync modal", () => {
    const syncSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "bangumi-sync-service.js"), "utf8");
    assert.ok(syncSrc.includes("页面默认全部未勾，只需勾选以下 3 项即可"), "sync modal must accurately note scopes default unchecked");
    assert.ok(syncSrc.includes("renderSingleRowContent(") && syncSrc.includes("renderFooterOnly("), "sync modal must support partial in-place row refresh");

    const settingsSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "settings-tab.js"), "utf8");
    assert.ok(settingsSrc.includes("SETTINGS_DEEP_FOCUS_META"), "settings-tab must define SETTINGS_DEEP_FOCUS_META");
    assert.ok(settingsSrc.includes("applyLazyModeFocusAnchor"), "settings-tab must support focus mode in quick-start mode too");
    assert.ok(settingsSrc.includes("页面默认全部未勾，只需勾选这 3 项"), "settings-tab must accurately note scopes default unchecked");

    const deskSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "dashboard-2d-desk.js"), "utf8");
    assert.ok(deskSrc.includes("data-modebar-compact"), "mode-bar must support compact single-row density");
    assert.ok(deskSrc.includes("background:transparent !important;border:none !important"), "mode-bar must stay borderless without redundant outer card box");

    const hallsSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "v08-halls-aesthetic.js"), "utf8");
    assert.ok(hallsSrc.includes("桌面端曲目单默认自然折行"), "desktop voice liner rail must wrap cleanly at all widths");

    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "manifest.json"), "utf8"));
    assert.strictEqual(manifest.version, "1.1.2");
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
