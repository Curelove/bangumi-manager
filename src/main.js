const {
  Plugin,
  PluginSettingTab,
  Setting,
  Notice,
  Modal,
  ItemView,
  Menu,
  addIcon
} = require("obsidian");

const BANGUMI_TV_MANAGER_ICON_ID = "bangumi-tv-manager";
const BANGUMI_ARCHIVE_HALL_ICON_ID = "bangumi-archive-hall";

function registerBangumiCustomIcons() {
  if (typeof addIcon !== "function") return;
  // 简约复古小电视 + 播放徽记（专属“Bangumi 追番管理器”侧边栏图标）
  addIcon(
    BANGUMI_TV_MANAGER_ICON_ID,
    [
      '<path d="M31 10 L47 25" fill="none" stroke="currentColor" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M69 10 L53 25" fill="none" stroke="currentColor" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/>',
      '<rect x="12" y="25" width="76" height="56" rx="14" fill="none" stroke="currentColor" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M40 42 L61 53 L40 64 Z" fill="currentColor" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"/>',
      '<path d="M30 90 L70 90" fill="none" stroke="currentColor" stroke-width="6.8" stroke-linecap="round"/>'
    ].join("")
  );

  // 简约双翼透视档案册 + 馆藏星芒（专属“打开番剧档案馆”侧边栏与标签页图标，融合 2D 编目台与 3D 档案室意象）
  addIcon(
    BANGUMI_ARCHIVE_HALL_ICON_ID,
    [
      '<path d="M12 23 L48 15 L48 81 L12 88 Z" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M48 15 L88 23 L88 88 L48 81 Z" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M22 40 L38 37" fill="none" stroke="currentColor" stroke-width="6.2" stroke-linecap="round"/>',
      '<path d="M22 56 L38 53" fill="none" stroke="currentColor" stroke-width="6.2" stroke-linecap="round"/>',
      '<path d="M68 37 L71.8 47.2 L81 51 L71.8 54.8 L68 65 L64.2 54.8 L55 51 L64.2 47.2 Z" fill="currentColor"/>'
    ].join("")
  );
}


globalThis.__BangumiManagerModal = Modal;
globalThis.__BangumiManagerNotice = Notice;


let openSingleAnimeImport;
let openBatchAnimeImport;
let BangumiManagerSettingTab;
let NetabaNoteManagerModal;
let NetabaPageSelectModal;
let NetabaCompareSelectModal;
const noteUtils = require("./note-utils.js");
let {
  cleanValue,
  parseFrontmatter,
  extractWatchedEpisodes,
  inspectLocalFolder,
  getLocalStatusText,
  updateFrontmatterField,
  updateScoreFields,
  synchronizeBangumiScoreFields,
  updateFolderLine,
  updateNetabaIframeUrl,
  getNetabaPageName,
  updateNetabaSection,
  extractBaseViewNames,
  removeBaseViews,
  hasBaseView,
  appendSeasonView,
  updateWatchedEpisodes,
  updateCalloutTableRow,
  addNoteTag,
  removeNoteTag,
  syncNoteCalloutFromFrontmatter,
  openLocalPathSafely,
  inspectAndUpgradeAnimeNoteContent
} = noteUtils;

const netabaTrendService = require("./netaba-trend-service.js");
const NetabaTrendModal = netabaTrendService.createNetabaTrendModalClass({ Modal, Notice });
let _cachedDashboard3DSpaceClass = null;
function getDashboard3DSpaceClass() {
  if (!_cachedDashboard3DSpaceClass) {
    _cachedDashboard3DSpaceClass = require("./dashboard-3d-view.js").Dashboard3DSpace;
  }
  return _cachedDashboard3DSpaceClass;
}
const curatorDesk = require("./dashboard-2d-desk.js");
const roxyMascotService = require("./roxy-mascot-service.js");
const seasonalRadarService = require("./seasonal-radar-service.js");
const characterArchiveService = require("./character-archive-service.js");
const multiHallArchiveService = require("./multi-hall-archive-service.js");
const {
  tryRequireNode,
  isDesktopNodeAvailable,
  isMobileEnv,
  openExternalUrlInSystemBrowser,
  canSafelyAutoReconcileVaultFolder
} = require("./platform-env.js");
const {
  isSamplePreviewActive,
  setSamplePreviewActive,
  buildSamplePreviewItems
} = require("./onboarding-sample-service.js");

const bangumiApi = require("./bangumi-api.js");
const noteManager = require("./note-manager.js");
const bilibiliLiveService = require("./bilibili-live-service.js");
let _cachedGameCapsuleService = null;
function getGameCapsuleService() {
  if (isMobileEnv()) return null;
  if (!_cachedGameCapsuleService) {
    _cachedGameCapsuleService = require("./game-floating-capsule-service.js");
  }
  return _cachedGameCapsuleService;
}
let _cachedMediaCompanionCore = null;
function getMediaCompanionCore() {
  if (!_cachedMediaCompanionCore) {
    _cachedMediaCompanionCore = require("./media-companion-core.js");
  }
  return _cachedMediaCompanionCore;
}
let _cachedBangumiSyncService = null;
function getBangumiSyncService() {
  if (!_cachedBangumiSyncService) {
    _cachedBangumiSyncService = require("./bangumi-sync-service.js");
  }
  return _cachedBangumiSyncService;
}
let _cachedSubtitleTimelineService = null;
function getSubtitleTimelineService() {
  if (!_cachedSubtitleTimelineService) {
    _cachedSubtitleTimelineService = require("./subtitle-timeline-service.js");
  }
  return _cachedSubtitleTimelineService;
}
let _cachedCurationPosterStudio = null;
function getCurationPosterStudio() {
  if (!_cachedCurationPosterStudio) {
    _cachedCurationPosterStudio = require("./curation-poster-studio.js");
  }
  return _cachedCurationPosterStudio;
}
let _cachedCrossHallAtlasDrawer = null;
function getCrossHallAtlasDrawer() {
  if (!_cachedCrossHallAtlasDrawer) {
    _cachedCrossHallAtlasDrawer = require("./cross-hall-atlas-drawer.js");
  }
  return _cachedCrossHallAtlasDrawer;
}
let _cachedRewatchHistoryService = null;
function getRewatchHistoryService() {
  if (!_cachedRewatchHistoryService) {
    _cachedRewatchHistoryService = require("./rewatch-history-service.js");
  }
  return _cachedRewatchHistoryService;
}
let _cachedNasMediaBridgeService = null;
function getNasMediaBridgeService() {
  if (!_cachedNasMediaBridgeService) {
    _cachedNasMediaBridgeService = require("./nas-media-bridge-service.js");
  }
  return _cachedNasMediaBridgeService;
}
let _cachedInstantWatchRouterService = null;
function getInstantWatchRouterService() {
  if (!_cachedInstantWatchRouterService) {
    _cachedInstantWatchRouterService = require("./instant-watch-router-service.js");
  }
  return _cachedInstantWatchRouterService;
}
let _cachedGamePlaytimeTrackerService = null;
function getGamePlaytimeTrackerService() {
  if (isMobileEnv()) return null;
  if (!_cachedGamePlaytimeTrackerService) {
    _cachedGamePlaytimeTrackerService = require("./game-playtime-tracker-service.js");
  }
  return _cachedGamePlaytimeTrackerService;
}
const DEFAULT_GAME_CAPSULE_SETTINGS_INLINE = {
  enabled: true,
  autoEnabledV2: true,
  autoDetectExternalProcess: true,
  idleOpacity: 42,
  edgeMargin: 6,
  stripWidth: 6,
  stripHeight: 84,
  dockSide: "right",
  dockRatioY: 0.42,
  dockDisplayId: null,
  taskbarPolicy: "ask",
  taskbarTempApplied: false
};
const DEFAULT_GAME_PLAYTIME_TRACKER_INLINE = {
  autoTrackExternalGames: true,
  backgroundWatcherEnabled: false,
  autoStartWithWindows: false,
  minSessionSeconds: 60,
  exitGraceSeconds: 15,
  pollIntervalMs: 4000,
  syncOnWindowFocus: true
};
const animeActivityService = require("./anime-activity-and-random-service.js");
const importManager = require("./import-manager.js");
const batchImportManager = require("./batch-import-manager.js");
const createSettingsTabClass = require("./settings-tab.js");
const { RatingSyncManager } = require("./rating-sync-manager.js");
const createNetabaModals = require("./netaba-modals.js");
const animeDownloadService = require("./anime-download-service.js");
const localMediaIndexService = require("./local-media-index-service.js");
const localMediaLinkerModal = require("./local-media-linker-modal.js");
const reviewStudioService = require("./review-studio-service.js");
const customAnimeModal = require("./custom-anime-modal.js");
const v07Core = require("./v07-core.js");

var DEFAULT_SETTINGS = {
  mode: "lazy",
  dashboard3dPerfMode: "medium",
  atelier3DModelStyle: "standard",
  noteRootFolder: "动画笔记",
  coverFolder: "附件/动画封面",
  baseFilePath: "动画笔记/追番广场/动画库.base",
  baseFolderPath: "动画笔记/追番广场",
  baseFolderPathManuallySet: false,
  enableBaseFileGeneration: false,
  localAnimeRoot: "",
  preferredEpisodeFiles: {},
  localMediaBindings: {},
  localMediaStagingPool: [],
  localMediaBrowserState: {
    lastDir: "",
    pinnedDirs: [],
    lastScannedDirs: [],
    hideLinkedInPool: false
  },
  checkIntervalSeconds: 60,
  checkOnStartup: true,
  checkOnSave: true,
  seasonViewMode: "none",
  showManagerRibbon: true,
  managerRibbonIcon: BANGUMI_TV_MANAGER_ICON_ID,
  dashboardRibbonIcon: BANGUMI_ARCHIVE_HALL_ICON_ID,
  bangumiUserId: "",
  bangumiSync: {
    accessToken: "",
    verifiedUser: null,
    autoPushOnEdit: false,
    shortCommentPushMode: "manual",
    protectLocalDecimalScore: true,
    pendingQueue: [],
    lastSyncAtMs: 0
  },
  subtitleLearning: {
    enabled: false,
    ankiConnectUrl: "http://127.0.0.1:8765",
    ankiDeckName: "Bangumi::动漫台词",
    ankiModelName: "Basic",
    markdownFlashcardFolder: "附件/台词闪卡",
    includeAudioClip: true,
    includeFrameScreenshot: true
  },
  nasBridge: {
    enabled: false,
    serverType: "jellyfin",
    serverUrl: "",
    apiKey: "",
    userId: "",
    serverName: "",
    serverId: "",
    rootPath: "/",
    authMode: "token",
    username: "",
    password: "",
    mobilePlayer: "vlc",
    lastTestedAtMs: 0
  },
  instantWatch: {
    defaultActionMode: "smart",
    checkInPromptEnabled: true,
    perAnimeOverrides: {},
    customTemplates: []
  },
  batchLastUserId: "",
  batchCreateDownloadFolder: false,
  showBangumiUserScore: true,
  showPersonalScore: true,
  monitorBangumiUserScore: true,
  bangumiRatingCache: {},
  bangumiPublicRatingCache: {},
  bangumiPreciseRatingCache: {},

  personalRatingCache: {},
  ratingCacheTtlSeconds: 86400,
  ratingDetailRequestConcurrency: 3,
  ratingDetailRequestIntervalMs: 300,
  ratingRequestTimeoutMs: 15000,
  ratingRequestRetryCount: 2,
  ratingUserListPageIntervalMs: 400,
  bangumiRatingCacheMeta: {},
  bangumiPublicRatingCacheMeta: {},
  bangumiPreciseRatingCacheMeta: {},
  netabaUserId: "",
  netabaUserIdManuallySet: false,
  netabaCompareUrl: "",
  netabaCompareTitle: "",
  netabaDefaultPage: "subject",
  netabaEmbedEnabled: true,
  netabaCollapsedByDefault: true,
  animeInfoCollapsedByDefault: false,
  dashboardPath: "",
  dashboardPathManuallySet: false,
  dashboardPersonalRankLimit: 10,
  dashboardBangumiRankLimit: 10,
  dashboardShowDistribution: true,
  dashboardShowWatchState: true,
  dashboardAutoRefresh: true,
  showDashboardRibbon: true,
  markdownDashboardEnabled: true,
  ratingMonitorEnabled: true,
  ratingRefreshPromptDisabled: false,
  ratingRefreshPromptMode: "ask",
  ratingMonitorSeconds: 900,
  lastRatingMonitorAt: 0,
  monitorBangumiPublicScore: true,

  dashboardShowPreciseRank: false,

  showBangumiPreciseScore: false,





  bangumiPreciseScoreDisplayDigits: 4,
  preferredRatingSource: "bangumi",
  multiSiteRatingsCache: {},
  multiSiteWeightConfig: null,
  dashboardSectionOrder: [],
  dashboardSectionCollapsed: {},
  dashboardSectionHidden: {},
  dashboardShowProgressStats: true,
  dashboardShowYearStats: true,
  dashboardShowScoreDelta: true,
  dashboardShowStudioStats: true,
  customQuerySections: [],
  customCollectionSections: [],
  enableRoxy2DMascotMaster: true,
  enableRoxy2DMascot: true,
  roxy2DMinimized: false,
  roxyForceLightweight2D: false,
  roxyQuietMode: false,
  roxyPullToTopHintDismissed: false,
  roxySmartGestureHints: true,
  roxyGestureMemory: {},
  dashboardScoreRankTab: "personal",
  dashboardScoreRankLimit: 10,
  enableRoxy3DMascot: true,
  roxy3DMinimized: false,
  deskLayoutMode: "scroll",
  deskDisplayLimit: 0,
  deskPinnedSeasons: [],
  deskPinnedSeasonsCustomized: false,
  enableDownloadAssistant: true,
  enableComicatIntegration: true,
  comicatBaseUrl: "https://www.comicat.org",
  customDownloadSearchUrlTemplate: "https://mikanani.me/Home/Search?searchstr={keyword}",
  enableQbittorrentIntegration: true,
  qbittorrentExecutablePath: "",
  qbittorrentSkipDialog: true,
  qbittorrentAutoCreateFolder: true,
  downloadQuickSetupCompleted: false,
  defaultDownloaderId: "auto",
  downloadUiMode: "quick",
  preferredLangBucket: "auto",
  preferredContainer: "auto",
  preferredResolution: "auto",
  qbWebUiUrl: "http://127.0.0.1:8080",
  qbWebUiUsername: "",
  qbWebUiPassword: "",
  aria2RpcPreset: "motrix",
  aria2RpcUrl: "http://127.0.0.1:16800/jsonrpc",
  aria2RpcSecret: "",
  animePreferenceOverrides: {},
  lastSeenWhatsNewVersion: "",
  homeStageSections: {
    live: true,
    pick: true,
    feed: true,
    lists: true
  },
  workspaceDefaultMode: "auto",
  workspaceModeCustomized: false,
  workspaceTabOrder: ["desk", "catalog", "ratings", "character", "gallery", "voice", "game"],
  characterImageFolder: "附件/角色立绘",
  reviewImageFolder: "附件/观片手札图片",
  reviewEnterToSubmit: true,
  reviewCopyWithHeader: false,
  roxyGrimoireDismissed: false,
  seasonalTotalCountCache: {},
  seasonalRadarCache: {},
  characterCollection: [],
  characterNoteFolder: "角色典藏",
  characterNoteFolderManuallySet: false,
  characterLineupAutoRemoveBg: true,
  localVideoPlayerMode: "auto",
  localVideoPlayerCustomPath: "",
  roxyDockExpandOnClickOnly: true,
  customMascotName: "",
  customMascotPortraits: {},
  customMascotDialogues: {},
  illustrationGalleryFolder: "附件/画册典藏",
  gameImageFolder: "附件/游戏封面",
  imageFoldersCustomized: false,
  imageFoldersSplitV2Migrated: false,
  illustExcludeAI: true,
  illustAgeMode: "safe",
  illustDownloadSizeMode: "regular",
  illustSearchMode: "fuzzy",
  illustRowHeight: 240,
  illustCaptionMode: "hover",
  illustrationCollection: [],
  voiceArchiveFolder: "附件/音声典藏",
  voiceArchivePadBeforeSec: 0.25,
  voiceArchivePadAfterSec: 0.35,
  voiceCollection: [],
  gameLibraryRootFolder: "",
  gameNoteFolder: "游戏笔记",
  gameCollection: [],
  gameCustomGroups: [],
  gameGroups: [],
  gameUi: {
    defaultAspect: "2:3",
    sort: "recent",
    groupMode: "none",
    status: "all"
  },
  gameCapsule: Object.assign({}, DEFAULT_GAME_CAPSULE_SETTINGS_INLINE),
  gamePlaytimeTracker: Object.assign({}, DEFAULT_GAME_PLAYTIME_TRACKER_INLINE),
  activeGameTimers: {},
  archiveAppearance: {
    theme: "follow",
    motion: true,
    roxyArt: true
  },
  v07PickScope: "queue",
  archiveVisualTheme: "obsidian",
  archiveDynamicThemeMotion: true,
  bilibiliLiveInitialized: false,
  bilibiliLiveRooms: [],
  bilibiliLiveMonitorEnabled: true,
  bilibiliLiveSystemNotifyEnabled: true,
  bilibiliLiveMobileOpenMode: "auto",
  bilibiliLivePollIntervalSec: 120,
  bilibiliLiveNotifiedSessions: {},
  settingsBriefDescMobile: true,
  settingsBriefDescDesktop: false,
  animeActivityLog: [],
  ffmpegCustomPath: "",
  animeCompanion: {
    enabled: true,
    autoDetectExternalPlayer: true,
    completionPolicy: "glow_confirm",
    completionThresholdPct: 85,
    pauseOnCapsuleExpand: true,
    resumePositions: {}
  },
  bgmCalendarCache: {
    updatedAt: 0,
    days: []
  },
  broadcastWeekdayOverrides: {}
};

var DEFAULT_PRESET_QUERY_SECTION = {
  id: "preset_currently_watching",
  title: "正在追番",
  tag: "",
  watchStatus: "在看",
  minMyScore: 0,
  minBgmScore: 0,
  year: "",
  season: "",
  displayMode: "grid",
  sortBy: "year_desc",
  limit: 0
};
DEFAULT_SETTINGS.customQuerySections = [DEFAULT_PRESET_QUERY_SECTION];

var WATCH_STATES = [
  "\u5DF2\u770B",
  "\u5728\u770B",
  "\u60F3\u770B",
  "\u629B\u5F03"
];

var BANGUMI_SCORE_DASHBOARD_VIEW_TYPE =
  "bangumi-score-dashboard-view";

var BangumiScoreDashboardView = class extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() {
    return BANGUMI_SCORE_DASHBOARD_VIEW_TYPE;
  }

  getDisplayText() {
    return "番剧档案馆";
  }

  getIcon() {
    return BANGUMI_ARCHIVE_HALL_ICON_ID;
  }

  async onOpen() {
    if (this.plugin && typeof this.plugin.ensureScoreDashboardStyles === "function") {
      this.plugin.ensureScoreDashboardStyles();
    }
    this.contentEl.empty();
    this.contentEl.addClass(
      "bangumi-score-dashboard-view"
    );

    const dashboard = this.contentEl.createDiv(
      "bangumi-score-dashboard"
    );
    this.dashboardEl = dashboard;

    this.toggle3DBtn = {
      click: () => {
        if (this.space3DInstance) {
          this.exit3D();
        } else {
          this.enter3D();
        }
      }
    };

    await this.refresh();
  }

  async enter3D() {
    if (this.space3DInstance) return;
    this.saved2DScrollTop = this.contentEl ? this.contentEl.scrollTop : 0;
    if (this.dashboardEl) {
      this.dashboardEl.style.display = "none";
    }
    const roxyScope =
      (this.contentEl && typeof this.contentEl.closest === "function" && this.contentEl.closest(".workspace-leaf-content")) ||
      this.contentEl;
    const roxyEl = roxyScope ? roxyScope.querySelector(".curator-roxy-widget") : null;
    if (roxyEl) {
      roxyEl.style.display = "none";
    }
    const items = await this.plugin.collectDashboardItems();
    const mobileFullscreen = isMobileEnv();
    this._isMobile3DFullscreen = mobileFullscreen;
    if (mobileFullscreen && typeof document !== "undefined" && document.body) {
      document.body.classList.add("bangumi-3d-mobile-active");
      const wrapper = document.createElement("div");
      wrapper.className = "bangumi-3d-wrapper is-mobile-3d-fullscreen";
      document.body.appendChild(wrapper);
      this.space3DContainer = wrapper;
    } else {
      this.space3DContainer = this.contentEl.createDiv("bangumi-3d-wrapper");
    }
    const Dashboard3DSpaceClass = getDashboard3DSpaceClass();
    this.space3DInstance = new Dashboard3DSpaceClass(this.space3DContainer, this.plugin, {
      items,
      filterMode: "watching"
    });
    if (this.space3DInstance && this.space3DInstance.exitButton) {
      this.space3DInstance.exitButton.textContent = "← 返回档案馆";
      this.space3DInstance.exitButton.title = "返回番剧档案馆";
    }
    this.space3DInstance.onExit3D = () => {
      this.exit3D();
    };
    roxyMascotService.mountRoxy3DMascot(this.plugin, this.space3DInstance);
  }

  async exit3D() {
    if (!this.space3DInstance) return;
    const restoreScroll = this.saved2DScrollTop || 0;
    this.destroy3D();
    if (this.dashboardEl) {
      this.dashboardEl.style.display = "";
    }
    await this.refresh();
    if (this.contentEl && restoreScroll > 0) {
      this.contentEl.scrollTop = restoreScroll;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (this.contentEl) this.contentEl.scrollTop = restoreScroll;
        });
      }
    }
  }

  destroy3D() {
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.remove("bangumi-3d-mobile-active");
    }
    this._isMobile3DFullscreen = false;
    if (this.space3DInstance) {
      this.space3DInstance.destroy();
      this.space3DInstance = null;
    }
    if (this.space3DContainer) {
      this.space3DContainer.remove();
      this.space3DContainer = null;
    }
  }

  async refresh() {
    if (this.space3DInstance) {
      roxyMascotService.mountRoxy3DMascot(this.plugin, this.space3DInstance);
      return;
    }
    if (this.dashboardEl && !this.space3DInstance) {
      await this.plugin.renderScoreDashboard(this.dashboardEl, {
        isMarkdown: false,
        onEnter3D: () => this.enter3D(),
        bindToggle3DBtn: (btnEl) => {
          this.topBar3DBtn = btnEl;
        }
      });
    }
  }

  onResize() {
    if (this.space3DInstance && typeof this.space3DInstance.handleResize === "function") {
      try {
        this.space3DInstance.handleResize();
      } catch (_) {}
    }
    if (this.dashboardEl) {
      const triggerAvesGrids = () => {
        if (!this.dashboardEl || !this.dashboardEl.isConnected) return;
        const grids = this.dashboardEl.querySelectorAll(".is-aves-justified");
        grids.forEach((g) => {
          if (typeof g._avesTriggerRelayout === "function") {
            g._avesTriggerRelayout();
          }
        });
      };
      triggerAvesGrids();
      if (this._resizeSettleTimer) clearTimeout(this._resizeSettleTimer);
      this._resizeSettleTimer = setTimeout(() => {
        this._resizeSettleTimer = null;
        triggerAvesGrids();
      }, 250);
    }
  }

  async onClose() {
    if (this._resizeSettleTimer) {
      clearTimeout(this._resizeSettleTimer);
      this._resizeSettleTimer = null;
    }
    if (this.contentEl) {
      const leafScope =
        (typeof this.contentEl.closest === "function" && this.contentEl.closest(".workspace-leaf-content")) ||
        this.contentEl;
      leafScope.querySelectorAll(".curator-roxy-widget, .curator-roxy-wakeup-pill").forEach((el) => {
        if (typeof el._cleanupRoxy === "function") {
          try { el._cleanupRoxy(); } catch (_) {}
        }
        if (typeof el._cleanupAnchor === "function") {
          try { el._cleanupAnchor(); } catch (_) {}
        }
        el.remove();
      });
      this.contentEl.querySelectorAll(".bm7-root, .curator-desk-root").forEach((el) => {
        if (el._bm7SectionChoreo && typeof el._bm7SectionChoreo.cancelAll === "function") {
          try { el._bm7SectionChoreo.cancelAll(); } catch (_) {}
          el._bm7SectionChoreo = null;
        }
        if (el._roxyRigCtrl && typeof el._roxyRigCtrl.destroy === "function") {
          try { el._roxyRigCtrl.destroy(); } catch (_) {}
          el._roxyRigCtrl = null;
        }
      });
      this.contentEl.querySelectorAll("[data-has-catalog-ro]").forEach((el) => {
        if (el._catalogResizeObserver && typeof el._catalogResizeObserver.disconnect === "function") {
          try { el._catalogResizeObserver.disconnect(); } catch (_) {}
          el._catalogResizeObserver = null;
        }
      });
    }
    if (this.plugin && this.plugin._illustWatcherMap instanceof Map && this.contentEl) {
      for (const [hostEl, cleanup] of Array.from(this.plugin._illustWatcherMap.entries())) {
        if (!hostEl || !hostEl.isConnected || this.contentEl.contains(hostEl)) {
          try { cleanup(); } catch (_) {}
          this.plugin._illustWatcherMap.delete(hostEl);
        }
      }
    }
    if (this.plugin && typeof this.plugin._activeIllustWatcherCleanup === "function") {
      try {
        this.plugin._activeIllustWatcherCleanup();
      } catch (_) {}
      this.plugin._activeIllustWatcherCleanup = null;
    }
    this.destroy3D();
    this.dashboardEl = null;
    this.contentEl.empty();
  }
};

var BangumiManagerPlugin = class extends Plugin {
  getWatchStateClass(state) {
    return state || "未设置";
  }

  async onload() {
    registerBangumiCustomIcons();
    const savedSettings =
      await this.loadData();
    const savedSettingsSnapshot = savedSettings ? JSON.stringify(savedSettings) : "";

    this.settings = Object.assign(
      {},
      DEFAULT_SETTINGS,
      savedSettings || {}
    );

    // 老用户无感迁移：已有自动追更订阅或已配置有效下载根目录与非默认下载器时，不再重复弹出「首次使用 · 3 秒选定」大卡片
    if (this.settings.downloadQuickSetupCompleted !== true) {
      const existingSubs =
        this.settings.pluginRssSubscriptions &&
        typeof this.settings.pluginRssSubscriptions === "object"
          ? Object.values(this.settings.pluginRssSubscriptions).filter(
              (s) => s && typeof s === "object" && s.rssUrl
            )
          : [];
      const hasConfiguredDownloadEnv =
        existingSubs.length > 0 ||
        Boolean(
          String(this.settings.localAnimeRoot || "").trim() &&
            this.settings.defaultDownloaderId &&
            this.settings.defaultDownloaderId !== "auto"
        );
      if (hasConfiguredDownloadEnv) {
        this.settings.downloadQuickSetupCompleted = true;
      }
    }

    const validRatingRefreshPromptModes = [
      "ask",
      "later",
      "update"
    ];

    if (
      !validRatingRefreshPromptModes.includes(
        savedSettings &&
        savedSettings.ratingRefreshPromptMode
      )
    ) {
      this.settings.ratingRefreshPromptMode =
        savedSettings &&
        savedSettings.ratingRefreshPromptDisabled ===
        true
          ? "later"
          : "ask";
    }

    this.settings.ratingRefreshPromptDisabled =
      this.settings.ratingRefreshPromptMode !==
      "ask";

    if (
      typeof this.settings.netabaUserIdManuallySet !==
      "boolean"
    ) {
      this.settings.netabaUserIdManuallySet =
        Boolean(
          savedSettings &&
          savedSettings.netabaUserId &&
          savedSettings.netabaUserId !==
            savedSettings.bangumiUserId
        );
    }

    if (
      this.settings.netabaUserIdManuallySet !==
      true
    ) {
      this.settings.netabaUserId = String(
        this.settings.bangumiUserId || ""
      ).trim();
    }

    if (
      typeof this.settings.baseFolderPathManuallySet !==
      "boolean"
    ) {
      this.settings.baseFolderPathManuallySet = false;
    }

    if (
      typeof this.settings.dashboardPathManuallySet !==
      "boolean"
    ) {
      this.settings.dashboardPathManuallySet = false;
    }

    if (
      this.settings.baseFolderPathManuallySet ===
      true
    ) {
      this.settings.baseFolderPath =
        this.normalizeDashboardPath(
          this.settings.baseFolderPath
        ) || this.getDefaultManagerFolderPath();
    } else {
      this.settings.baseFolderPath =
        this.getDefaultManagerFolderPath();
    }

    if (
      this.settings.dashboardPathManuallySet ===
      true
    ) {
      this.settings.dashboardPath =
        this.normalizeDashboardPath(
          this.settings.dashboardPath
        ) || this.getDefaultDashboardPath();
    } else {
      this.settings.dashboardPath =
        this.getDefaultDashboardPath();
    }

    if (typeof this.settings.characterNoteFolderManuallySet !== "boolean") {
      const savedCharFolder = this.normalizeDashboardPath(
        savedSettings && savedSettings.characterNoteFolder
      );
      const normRoot = this.normalizeDashboardPath(this.settings.noteRootFolder);
      const legacyInsideRoot = normRoot ? `${normRoot}/角色典藏` : "动画笔记/角色典藏";
      this.settings.characterNoteFolderManuallySet = Boolean(
        savedCharFolder &&
          savedCharFolder !== "动画笔记/角色典藏" &&
          savedCharFolder !== legacyInsideRoot &&
          savedCharFolder !== this.getDefaultCharacterNoteFolder()
      );
    }

    if (this.settings.characterNoteFolderManuallySet === true) {
      this.settings.characterNoteFolder =
        this.normalizeDashboardPath(this.settings.characterNoteFolder) ||
        this.getDefaultCharacterNoteFolder();
    } else {
      this.settings.characterNoteFolder = this.getDefaultCharacterNoteFolder();
    }

    this.settings.baseFilePath =
      this.settings.baseFolderPath +
      "/动画库.base";

    // 归一化二维馆藏记录员前置开关与子开关
    if (typeof this.settings.enableRoxy2DMascotMaster !== "boolean") {
      this.settings.enableRoxy2DMascotMaster =
        this.settings.enableRoxy2DMascot !== false ||
        Boolean(this.settings.roxyForceLightweight2D);
    }

    // 归一化分类图片路径：按语义划分为独立默认目录（附件/动画封面、附件/角色立绘、附件/画册典藏、附件/观片手札图片、附件/游戏封面）
    const CATEGORY_IMAGE_DEFAULTS = {
      coverFolder: "附件/动画封面",
      characterImageFolder: "附件/角色立绘",
      reviewImageFolder: "附件/观片手札图片",
      illustrationGalleryFolder: "附件/画册典藏",
      gameImageFolder: "附件/游戏封面"
    };
    const LEGACY_SHARED_IMAGE_FOLDER = "附件/Bangumi Images";
    for (const [k, defDir] of Object.entries(CATEGORY_IMAGE_DEFAULTS)) {
      const normVal = this.normalizeDashboardPath(this.settings[k]);
      if (!normVal || (!this.settings.imageFoldersSplitV2Migrated && normVal === LEGACY_SHARED_IMAGE_FOLDER)) {
        this.settings[k] = defDir;
      } else {
        this.settings[k] = normVal;
      }
    }
    if (typeof this.settings.roxySmartGestureHints !== "boolean") {
      this.settings.roxySmartGestureHints = true;
    }
    roxyMascotService.ensureGestureMemory(this);
    this.settings.voiceArchiveFolder =
      this.normalizeDashboardPath(
        multiHallArchiveService.resolveDefaultVoiceArchiveFolder(this)
      ) || "附件/音声典藏";
    if (typeof this.settings.illustExcludeAI !== "boolean") {
      this.settings.illustExcludeAI = true;
    }
    if (!["safe", "safe_strict", "all", "r18"].includes(this.settings.illustAgeMode)) {
      this.settings.illustAgeMode = "safe";
    }
    if (!["small", "regular", "original"].includes(this.settings.illustDownloadSizeMode)) {
      this.settings.illustDownloadSizeMode = "regular";
    }
    if (!["fuzzy", "tag", "broad"].includes(this.settings.illustSearchMode)) {
      this.settings.illustSearchMode = "fuzzy";
    }
    if (![185, 240, 310].includes(Number(this.settings.illustRowHeight))) {
      this.settings.illustRowHeight = 240;
    }
    if (!["hover", "always"].includes(this.settings.illustCaptionMode)) {
      this.settings.illustCaptionMode = "hover";
    }
    if (!["standard", "hd_cel_folio", "hd_collector_box"].includes(this.settings.atelier3DModelStyle)) {
      this.settings.atelier3DModelStyle = "standard";
    }
    if (!this.settings.ribbonDefaultsV060Migrated) {
      this.settings.showDashboardRibbon = true;
      this.settings.showManagerRibbon = true;
      this.settings.ribbonDefaultsV060Migrated = true;
    }
    if (typeof this.settings.dashboardRibbonIcon !== "string" || !this.settings.dashboardRibbonIcon.trim()) {
      this.settings.dashboardRibbonIcon = BANGUMI_ARCHIVE_HALL_ICON_ID;
    }
    if (typeof this.settings.managerRibbonIcon !== "string" || !this.settings.managerRibbonIcon.trim()) {
      this.settings.managerRibbonIcon = BANGUMI_TV_MANAGER_ICON_ID;
    }
    this.defaultDashboardRibbonIcon = BANGUMI_ARCHIVE_HALL_ICON_ID;
    this.defaultManagerRibbonIcon = BANGUMI_TV_MANAGER_ICON_ID;

    // 归一化顶部六个工作台页签顺序
    const defaultTabOrder = ["desk", "catalog", "character", "gallery", "voice", "game"];
    if (!Array.isArray(this.settings.workspaceTabOrder)) {
      this.settings.workspaceTabOrder = [...defaultTabOrder];
    } else {
      const validSet = new Set(defaultTabOrder);
      const cleaned = [];
      for (const k of this.settings.workspaceTabOrder) {
        if (validSet.has(k) && !cleaned.includes(k)) cleaned.push(k);
      }
      for (const k of defaultTabOrder) {
        if (!cleaned.includes(k)) cleaned.push(k);
      }
      this.settings.workspaceTabOrder = cleaned;
    }

    if (!Array.isArray(this.settings.customQuerySections)) {
      this.settings.customQuerySections = [];
    }
    if (this.settings.customQuerySections.length === 0) {
      this.settings.customQuerySections = [Object.assign({}, DEFAULT_PRESET_QUERY_SECTION)];
    }
    if (!Array.isArray(this.settings.customCollectionSections)) {
      this.settings.customCollectionSections = [];
    }

    this.isPluginWritingNote = new Set();
    this.calloutSyncTimers = new Map();
    this.characterNoteSyncTimers = new Map();
    this.pathMigrationListeners = new Set();
    this.pathMigrationState = {
      status: "idle",
      categoryKey: "",
      categoryLabel: "",
      oldPath: "",
      newPath: "",
      total: 0,
      processed: 0,
      movedFiles: 0,
      updatedNotes: 0,
      failed: 0,
      currentItem: "",
      startedAt: 0,
      finishedAt: 0,
      lastError: "",
      logs: []
    };

    globalThis.__BangumiPreferredEpisodeFiles =
      this.settings.preferredEpisodeFiles && typeof this.settings.preferredEpisodeFiles === "object"
        ? this.settings.preferredEpisodeFiles
        : {};
    localMediaIndexService.ensureLocalMediaSettingsShape(this);
    // 仅在首次初始化或迁移归一化确实改动配置时才写盘，避免每次移动端冷启动无谓重写数百 KB 的 data.json
    let settingsChangedOnLoad = !savedSettings;
    if (!settingsChangedOnLoad) {
      try {
        settingsChangedOnLoad = JSON.stringify(this.settings) !== savedSettingsSnapshot;
      } catch (_) {
        settingsChangedOnLoad = true;
      }
    }
    if (settingsChangedOnLoad) {
      await this.saveData(this.settings);
    }
    this.ratingSync = new RatingSyncManager(this);

    const netabaModals =
      createNetabaModals({
        Modal,
        Notice,
        bangumiApi
      });

    NetabaNoteManagerModal =
      netabaModals.NetabaNoteManagerModal;

    NetabaPageSelectModal =
      netabaModals.NetabaPageSelectModal;

    NetabaCompareSelectModal =
      netabaModals.NetabaCompareSelectModal;

    openSingleAnimeImport =
      importManager.openSingleAnimeImport;

    openBatchAnimeImport =
      batchImportManager.openBatchAnimeImport;

    BangumiManagerSettingTab =
      createSettingsTabClass({
        PluginSettingTab,
        Setting,
        Notice,
        Modal,
        openSingleAnimeImport,
        openBatchAnimeImport,
        NetabaCompareSelectModal
      });

    cleanValue = noteUtils.cleanValue;
    parseFrontmatter = noteUtils.parseFrontmatter;
    extractWatchedEpisodes =
      noteUtils.extractWatchedEpisodes;
    inspectLocalFolder =
      noteUtils.inspectLocalFolder;
    getLocalStatusText =
      noteUtils.getLocalStatusText;
    updateFrontmatterField =
      noteUtils.updateFrontmatterField;
    updateScoreFields =
      noteUtils.updateScoreFields;

    synchronizeBangumiScoreFields =
      noteUtils.synchronizeBangumiScoreFields;
    updateFolderLine =
      noteUtils.updateFolderLine;
    updateNetabaIframeUrl =
      noteUtils.updateNetabaIframeUrl;
    getNetabaPageName =
      noteUtils.getNetabaPageName;
    updateNetabaSection =
      noteUtils.updateNetabaSection;
    extractBaseViewNames =
      noteUtils.extractBaseViewNames;
    removeBaseViews =
      noteUtils.removeBaseViews;
    hasBaseView =
      noteUtils.hasBaseView;
    appendSeasonView =
      noteUtils.appendSeasonView;
    updateWatchedEpisodes =
      noteUtils.updateWatchedEpisodes;
    updateCalloutTableRow =
      noteUtils.updateCalloutTableRow;
    addNoteTag =
      noteUtils.addNoteTag;
    removeNoteTag =
      noteUtils.removeNoteTag;
    openLocalPathSafely =
      noteUtils.openLocalPathSafely;

    this._settingTab = new BangumiManagerSettingTab(
      this.app,
      this
    );
    this.addSettingTab(this._settingTab);

    this.registerView(
      BANGUMI_SCORE_DASHBOARD_VIEW_TYPE,
      (leaf) => {
        return new BangumiScoreDashboardView(
          leaf,
          this
        );
      }
    );
    this.addCommand({
      id: "open-score-dashboard",
      name: "打开番剧档案馆",
      callback: async () => {
        await this.openScoreDashboardView();
      }
    });

    this.addCommand({
      id: "open-local-media-linker",
      name: "打开本地视频关联面板",
      callback: async () => {
        await this.openLocalMediaLinkerModal(null);
      }
    });

    this.addCommand({
      id: "open-curation-poster-studio",
      name: "打开番剧分享长图生成",
      callback: async () => {
        await this.openCurationPosterStudioModal();
      }
    });

    this.addCommand({
      id: "open-cross-hall-atlas-drawer",
      name: "打开主创与角色作品关联",
      callback: async () => {
        await this.openCrossHallAtlasDrawer();
      }
    });

    this.addCommand({
      id: "open-bangumi-sync-reconcile",
      name: "打开 Bangumi 账号双向同步",
      callback: async () => {
        await this.openBangumiSyncReconcileModal();
      }
    });

    this.addCommand({
      id: "open-rewatch-history-modal",
      name: "管理番剧多轮重刷历程",
      callback: async () => {
        await this.openRewatchHistoryModal();
      }
    });

    this.addCommand({
      id: "backfill-bangumi-subject-tags",
      name: "一键从 Bangumi 补全已有番剧题材标签",
      callback: async () => {
        await this.backfillExistingAnimeTagsFromBangumi({ onlyMissing: true });
      }
    });

    this.addCommand({
      id: "pick-random-anime-episode",
      name: "随机看一集动画（推荐范围）",
      callback: async () => {
        const items = await this.collectDashboardItems();
        const picked = animeActivityService.pickRandomAnimeEpisode(this, items, { scopeId: "default_active" });
        if (!picked) {
          new Notice("当前还没有可随机抽取的番剧，请先导入动画笔记。");
          return;
        }
        await animeActivityService.launchPickedAnimeEpisode(this, picked);
      }
    });

    this.addCommand({
      id: "refresh-bilibili-live-rooms",
      name: "立即刷新关注的 B 站直播间状态",
      callback: async () => {
        const list = await bilibiliLiveService.refreshBilibiliLiveRooms(this, { allowNotify: true });
        const liveNames = list.filter((r) => r.liveStatus === 1).map((r) => r.name);
        new Notice(
          liveNames.length > 0
            ? `直播状态已刷新：${liveNames.join("、")} 正在直播中`
            : `已刷新 ${list.length} 个关注直播间，当前均未开播`
        );
      }
    });

    this.addCommand({
      id: "open-bangumi-3d-space",
      name: "打开番剧档案馆（3D 原画展厅）",
      callback: async () => {
        await this.openScoreDashboardView();
        const leaves = this.app.workspace.getLeavesOfType(BANGUMI_SCORE_DASHBOARD_VIEW_TYPE);
        if (leaves.length > 0 && leaves[0].view) {
          const view = leaves[0].view;
          if (view.toggle3DBtn && !view.space3DInstance) {
            view.toggle3DBtn.click();
          }
        }
      }
    });

    this.addCommand({
      id: "initialize-missing-files",
      name: "\u521D\u59CB\u5316\u7F3A\u5931\u6587\u4EF6",
      callback: async () => {
        await this.initializeMissingFiles();
      }
    });
    this.addCommand({
      id: "check-all-local-status",
      name: "\u7ACB\u5373\u68C0\u67E5\u5168\u90E8\u672C\u5730\u72B6\u6001",
      callback: async () => {
        await this.checkAllLocalStatus(true);
      }
    });
    this.addCommand({
      id: "generate-season-views",
      name: "\u8865\u9F50\u5B63\u5EA6\u89C6\u56FE",
      callback: async () => {
        await this.generateSeasonViews(true);
      }
    });
    this.addCommand({
      id: "import-single-anime",
      name: "\u5BFC\u5165\u5355\u4E2A\u52A8\u753B",
      callback: async () => {
        await openSingleAnimeImport(
          this.app,
          this
        );
      }
    });
    this.addCommand({
      id: "create-custom-anime",
      name: "新建自定义动画（不依赖 Bangumi）",
      callback: () => {
        this.openCustomAnimeModal();
      }
    });
    this.addCommand({
      id: "import-batch-anime",
      name: "\u6279\u91CF\u5BFC\u5165\u52A8\u753B",
      callback: async () => {
        await openBatchAnimeImport(
          this.app,
          this
        );
      }
    });
    this.addCommand({
      id: "select-season-views-to-remove",
      name: "\u9009\u62E9\u5B63\u5EA6\u89C6\u56FE\u6E05\u7406",
      callback: async () => {
        await this.openSeasonViewCleanup();
      }
    });
    this.addCommand({
      id: "clean-completed-season-views",
      name: "\u6E05\u7406\u5DF2\u5B8C\u6210\u5B63\u5EA6\u89C6\u56FE",
      callback: async () => {
        await this.cleanCompletedSeasonViews(true);
      }
    });
    this.addCommand({
      id: "batch-change-watch-status",
      name: "\u6279\u91CF\u4FEE\u6539\u89C2\u770B\u72B6\u6001",
      callback: async () => {
        await this.openBatchStatusManager();
      }
    });
    this.addCommand({
      id: "inspect-and-upgrade-legacy-notes",
      name: "检查并兼容升级旧版动画笔记",
      callback: async () => {
        await this.inspectAndUpgradeLegacyNotes({ dryRun: false, showNotice: true });
      }
    });
    this.registerEvent(
      this.app.vault.on(
        "modify",
        (file) => {
          if (file && file.extension === "md" && characterArchiveService.isCharacterNotePath(this, file)) {
            if (this.isPluginWritingNote && this.isPluginWritingNote.has(file.path)) {
              return;
            }
            if (!this.characterNoteSyncTimers) {
              this.characterNoteSyncTimers = new Map();
            }
            if (this.characterNoteSyncTimers.has(file.path)) {
              clearTimeout(this.characterNoteSyncTimers.get(file.path));
            }
            const timer = setTimeout(async () => {
              if (this.characterNoteSyncTimers) {
                this.characterNoteSyncTimers.delete(file.path);
              }
              const didSync = await characterArchiveService.syncCharacterNoteToCollection(this, file);
              if (didSync) {
                await this.refreshOpenDashboardViews();
              }
            }, 450);
            this.characterNoteSyncTimers.set(file.path, timer);
            return;
          }

          if (!this.settings.checkOnSave || !this.isTargetNote(file)) {
            return;
          }

          if (this.isSelfWritingNote(file.path)) {
            return;
          }

          clearTimeout(
            this.saveCheckTimer
          );
          this.saveCheckTimer = setTimeout(
            async () => {
              try {
                if (this.isSelfWritingNote(file.path)) {
                  return;
                }
                await this.checkOneLocalStatus(
                  file
                );
              } catch (error) {
                console.error(
                  "\u4FDD\u5B58\u540E\u68C0\u67E5\u672C\u5730\u72B6\u6001\u5931\u8D25:",
                  error
                );
              }
            },
            1200
          );
        }
      )
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (file && file.extension === "md" && characterArchiveService.isCharacterNotePath(this, file)) {
          if (this.isSelfWritingNote(file.path)) {
            return;
          }
          if (!this.characterNoteSyncTimers) {
            this.characterNoteSyncTimers = new Map();
          }
          if (this.characterNoteSyncTimers.has(file.path)) {
            clearTimeout(this.characterNoteSyncTimers.get(file.path));
          }
          const timer = setTimeout(async () => {
            if (this.characterNoteSyncTimers) {
              this.characterNoteSyncTimers.delete(file.path);
            }
            const didSync = await characterArchiveService.syncCharacterNoteToCollection(this, file);
            if (didSync) {
              await this.refreshOpenDashboardViews();
            }
          }, 450);
          this.characterNoteSyncTimers.set(file.path, timer);
          return;
        }

        if (!this.isTargetNote(file)) {
          return;
        }
        if (this.isSelfWritingNote(file.path)) {
          return;
        }

        // Auto-sync callout from frontmatter (debounced 1200ms)
        if (!this.calloutSyncTimers) {
          this.calloutSyncTimers = new Map();
        }
        if (this.calloutSyncTimers.has(file.path)) {
          clearTimeout(this.calloutSyncTimers.get(file.path));
        }
        const calloutTimer = setTimeout(async () => {
          if (this.calloutSyncTimers) {
            this.calloutSyncTimers.delete(file.path);
          }
          await this.autoSyncNoteCallout(file);
        }, 1200);
        this.calloutSyncTimers.set(file.path, calloutTimer);

        clearTimeout(this.dashboardAutoRefreshTimer);
        this.dashboardAutoRefreshTimer = setTimeout(async () => {
          if (
            this._activeReviewStudioModal &&
            this._activeReviewStudioModal.item?.file?.path === file.path
          ) {
            try {
              await this._activeReviewStudioModal.reloadReviewsFromNote();
              this._activeReviewStudioModal.render({ focusComposerText: false });
            } catch (err) {
              console.warn("刷新观片手札弹窗失败:", err);
            }
          }
          await this.refreshOpenDashboardViews();
        }, 800);
      })
    );

    const isGalleryMediaVaultPath = (rawPath) => {
      const clean = String(rawPath || "")
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+/, "");
      if (!clean || !/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(clean)) return false;
      const cleanLower = clean.toLowerCase();
      const galleryFolderNorm = String(this.settings.illustrationGalleryFolder || "附件/画册典藏")
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+|\/+$/g, "")
        .toLowerCase();
      if (galleryFolderNorm && cleanLower.startsWith(galleryFolderNorm + "/")) {
        return true;
      }
      const coll = Array.isArray(this.settings.illustrationCollection)
        ? this.settings.illustrationCollection
        : [];
      return coll.some((it) => {
        const lp = String(it?.localPath || "")
          .trim()
          .replace(/\\/g, "/")
          .replace(/^\/+/, "")
          .toLowerCase();
        return lp === cleanLower;
      });
    };

    const scheduleGalleryVaultSync = (delayMs = 180) => {
      if (this._galleryVaultSyncTimer) clearTimeout(this._galleryVaultSyncTimer);
      this._galleryVaultSyncTimer = setTimeout(async () => {
        this._galleryVaultSyncTimer = null;
        try {
          const hasSavedIllusts =
            Array.isArray(this.settings.illustrationCollection) &&
            this.settings.illustrationCollection.length > 0;
          const canReconcile = await canSafelyAutoReconcileVaultFolder(
            this.app,
            this.settings.illustrationGalleryFolder || "附件/画册典藏",
            hasSavedIllusts
          );
          if (canReconcile) {
            await multiHallArchiveService.reconcileIllustrationCollectionWithDisk(this);
          }
        } catch (_) {}
        if (typeof this._activeGalleryRefresh === "function") {
          this._activeGalleryRefresh();
        }
        if (typeof document !== "undefined") {
          try {
            const latestCount = multiHallArchiveService.collectAllGalleryIllustrations(this).length;
            document
              .querySelectorAll('[data-stat-role="workspace-gallery-badge"]')
              .forEach((el) => {
                el.textContent = `${latestCount}`;
              });
          } catch (_) {}
        }
      }, delayMs);
    };

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.pathMigrationState?.status === "running") return;
        if (file && isGalleryMediaVaultPath(file.path)) {
          scheduleGalleryVaultSync(160);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", async (file, oldPath) => {
        if (this.pathMigrationState?.status === "running") return;
        if (isGalleryMediaVaultPath(oldPath) || (file && isGalleryMediaVaultPath(file.path))) {
          try {
            await multiHallArchiveService.handleVaultGalleryFileRename(this, oldPath, file?.path || "");
          } catch (_) {}
          scheduleGalleryVaultSync(180);
        }
        if (file && file.extension === "md" && oldPath && file.path && oldPath !== file.path) {
          const noteRoot = String(this.settings.noteRootFolder || "动画笔记").replace(/[\\/]+$/, "") + "/";
          if (oldPath.startsWith(noteRoot) || file.path.startsWith(noteRoot)) {
            let settingsDirty = false;
            try {
              if (
                this.settings.personalRatingCache &&
                Object.prototype.hasOwnProperty.call(this.settings.personalRatingCache, oldPath)
              ) {
                this.settings.personalRatingCache[file.path] = this.settings.personalRatingCache[oldPath];
                delete this.settings.personalRatingCache[oldPath];
                settingsDirty = true;
              }
              if (Array.isArray(this.settings.customCollectionSections)) {
                for (const col of this.settings.customCollectionSections) {
                  if (!col || !Array.isArray(col.items)) continue;
                  for (const entry of col.items) {
                    if (entry && typeof entry === "object" && entry.path === oldPath) {
                      entry.path = file.path;
                      settingsDirty = true;
                    }
                  }
                }
              }
              if (typeof localMediaIndexService.migrateAnimeBindingKey === "function") {
                await localMediaIndexService.migrateAnimeBindingKey(
                  this,
                  `note:${oldPath}`,
                  `note:${file.path}`,
                  file.path
                );
              }
              if (settingsDirty) {
                await this.saveSettings().catch(() => {});
              }
            } catch (renameErr) {
              console.warn("[Bangumi Manager] 同步重命名动画笔记关联键失败:", renameErr);
            }
          }
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (!this._layoutReadyDone || this.pathMigrationState?.status === "running") return;
        if (file && isGalleryMediaVaultPath(file.path)) {
          scheduleGalleryVaultSync(260);
        }
      })
    );

    if (this.app.workspace && typeof this.app.workspace.onLayoutReady === "function") {
      this.app.workspace.onLayoutReady(() => {
        this._layoutReadyDone = true;
        const isMobile = isMobileEnv();
        const runStartupReconcilePipeline = async () => {
          if (this.unloaded) return;
          if (!this.settings.imageFoldersSplitV2Migrated) {
            try {
              const legacySharedDir = "附件/Bangumi Images";
              const legacyFolderObj = this.app.vault.getAbstractFileByPath(legacySharedDir);
              if (legacyFolderObj && Array.isArray(legacyFolderObj.children) && legacyFolderObj.children.length > 0) {
                const splitOrder = [
                  { key: "characterImageFolder", targetDir: this.settings.characterImageFolder || "附件/角色立绘" },
                  { key: "reviewImageFolder", targetDir: this.settings.reviewImageFolder || "附件/观片手札图片" },
                  { key: "gameImageFolder", targetDir: this.settings.gameImageFolder || "附件/游戏封面" },
                  { key: "illustrationGalleryFolder", targetDir: this.settings.illustrationGalleryFolder || "附件/画册典藏" },
                  { key: "coverFolder", targetDir: this.settings.coverFolder || "附件/动画封面" }
                ];
                for (const item of splitOrder) {
                  if (item.targetDir && item.targetDir !== legacySharedDir) {
                    await this.migrateVaultFolderPath(item.key, legacySharedDir, item.targetDir, {
                      showNotice: false,
                      strictCategoryFilter: true
                    });
                  }
                }
              }
              try {
                const configuredDirs = [
                  this.settings.coverFolder,
                  this.settings.characterImageFolder,
                  this.settings.reviewImageFolder,
                  this.settings.illustrationGalleryFolder,
                  this.settings.gameImageFolder
                ].map((d) => String(d || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""));
                if (!configuredDirs.includes(legacySharedDir)) {
                  const postFolderObj = this.app.vault.getAbstractFileByPath(legacySharedDir);
                  if (postFolderObj && Array.isArray(postFolderObj.children) && postFolderObj.children.length === 0) {
                    await this.app.vault.delete(postFolderObj);
                  }
                  const fs = tryRequireNode("fs");
                  const path = tryRequireNode("path");
                  const vaultBase =
                    isDesktopNodeAvailable() &&
                    fs &&
                    path &&
                    this.app?.vault?.adapter &&
                    typeof this.app.vault.adapter.getBasePath === "function"
                      ? this.app.vault.adapter.getBasePath()
                      : "";
                  if (vaultBase) {
                    const absLegacy = path.join(vaultBase, ...legacySharedDir.split("/"));
                    if (fs.existsSync(absLegacy) && fs.statSync(absLegacy).isDirectory()) {
                      const leftFiles = fs.readdirSync(absLegacy);
                      if (leftFiles.length === 0) {
                        fs.rmdirSync(absLegacy);
                      }
                    }
                  }
                }
              } catch (_) {}
              this.settings.imageFoldersSplitV2Migrated = true;
              await this.saveSettings();
            } catch (legacyErr) {
              console.warn("[Bangumi Manager] 旧版共享图片目录自动分类迁移失败:", legacyErr);
            }
          }
          if (this.unloaded) return;
          try {
            await this.autoDetectVaultFoldersIfNeeded({ force: false, silent: true });
          } catch (e) {
            console.warn("[Bangumi Manager] 自动探测仓库目录失败:", e);
          }
          if (this.unloaded) return;
          const yieldTick = () => new Promise((r) => window.setTimeout(r, isMobile ? 45 : 0));
          try {
            await characterArchiveService.reconcileCharacterCollectionWithNotes(this);
          } catch (e) {
            console.warn("[Bangumi Manager] 角色典藏笔记启动同步失败:", e);
          }
          if (this.unloaded) return;
          await yieldTick();
          try {
            await multiHallArchiveService.reconcileGameCollectionWithNotes(this);
          } catch (e) {
            console.warn("[Bangumi Manager] 游戏典藏笔记启动同步失败:", e);
          }
          if (this.unloaded) return;
          if (!isMobile) {
            try {
              const trackerSvc = getGamePlaytimeTrackerService();
              if (trackerSvc && typeof trackerSvc.startPlaytimeTrackerService === "function") {
                await trackerSvc.startPlaytimeTrackerService(this);
              }
            } catch (e) {
              console.warn("[Bangumi Manager] 游戏时长追踪与离线同步启动失败:", e);
            }
          }
          if (this.unloaded) return;
          await yieldTick();
          try {
            await multiHallArchiveService.reconcileVoiceCollectionWithVault(this);
          } catch (e) {
            console.warn("[Bangumi Manager] 音声典藏仓库启动同步失败:", e);
          }
          if (this.unloaded) return;
          await yieldTick();
          try {
            const hasSavedIllusts =
              Array.isArray(this.settings.illustrationCollection) &&
              this.settings.illustrationCollection.length > 0;
            const canReconcile = await canSafelyAutoReconcileVaultFolder(
              this.app,
              this.settings.illustrationGalleryFolder || "附件/画册典藏",
              hasSavedIllusts
            );
            if (canReconcile) {
              await multiHallArchiveService.reconcileIllustrationCollectionWithDisk(this);
            }
          } catch (e) {
            console.warn("[Bangumi Manager] 画册典藏磁盘对账启动同步失败:", e);
          }
          if (this.unloaded) return;
          try {
            const resolvedVoiceDir = multiHallArchiveService.resolveDefaultVoiceArchiveFolder(this);
            if (resolvedVoiceDir && this.settings.voiceArchiveFolder !== resolvedVoiceDir) {
              this.settings.voiceArchiveFolder = resolvedVoiceDir;
              await this.saveData(this.settings);
            }
          } catch (_) {}
          try {
            const openLeaves = this.app?.workspace?.getLeavesOfType?.(BANGUMI_SCORE_DASHBOARD_VIEW_TYPE) || [];
            if (openLeaves.length > 0) {
              await this.refreshOpenDashboardViews();
            }
          } catch (e) {
            console.warn("[Bangumi Manager] 启动时刷新已打开档案馆视图失败:", e);
          }
        };

        // 移动端让出首帧交互与工作区渲染，空闲后再错峰执行仓库核对与直播监测
        if (isMobile) {
          this._startupReconcileTimer = window.setTimeout(() => {
            this._startupReconcileTimer = null;
            runStartupReconcilePipeline().catch(() => {});
          }, 2000);
          this._startupLiveTimer = window.setTimeout(() => {
            this._startupLiveTimer = null;
            if (!this.unloaded) bilibiliLiveService.startBilibiliLiveMonitor(this);
          }, 1600);
        } else {
          runStartupReconcilePipeline().catch(() => {});
        }

        if (!isMobile) {
          const RSS_POLL_INTERVAL_MS = 25 * 60 * 1000;
          const hasAnyActivePluginRssSubs = () => {
            const subMap = this.settings?.pluginRssSubscriptions;
            if (subMap && typeof subMap === "object" && !Array.isArray(subMap)) {
              for (const sub of Object.values(subMap)) {
                if (sub && typeof sub === "object" && sub.enabled !== false && sub.rssUrl) {
                  return true;
                }
              }
            }
            return false;
          };
          this._rssSchedulerState = {
            intervalMs: RSS_POLL_INTERVAL_MS,
            startedAt: Date.now(),
            lastRunAt: 0,
            nextRunAt: Date.now() + 6200,
            running: false,
            lastSummary: null
          };
          const runScheduledRssPoll = async (isStartup = false) => {
            if (this.unloaded) return;
            const now = Date.now();
            if (!hasAnyActivePluginRssSubs()) {
              this._rssSchedulerState.nextRunAt = now + RSS_POLL_INTERVAL_MS;
              return;
            }
            this._rssSchedulerState.running = true;
            try {
              if (isStartup) {
                await animeDownloadService.sanitizeDeadQbittorrentComicatRules(this).catch(() => {});
              }
              const summary = await animeDownloadService.pollPluginRssSubscriptions(this);
              this._rssSchedulerState.lastRunAt = Date.now();
              this._rssSchedulerState.lastSummary = summary || null;
              if (summary && summary.dispatched > 0 && typeof this.refreshOpenDashboardViews === "function") {
                this.refreshOpenDashboardViews().catch(() => {});
              }
            } catch (e) {
              console.warn("[Bangumi Manager] qBittorrent 规则清理与磁力追更轮询异常:", e);
            } finally {
              this._rssSchedulerState.running = false;
              this._rssSchedulerState.nextRunAt = Date.now() + RSS_POLL_INTERVAL_MS;
            }
          };

          this._startupRssTimer = window.setTimeout(() => {
            this._startupRssTimer = null;
            runScheduledRssPoll(true).catch(() => {});
          }, 6200);
          this.registerInterval(
            window.setInterval(() => {
              runScheduledRssPoll(false).catch(() => {});
            }, RSS_POLL_INTERVAL_MS)
          );
        }
      });
    }
    if (this.settings.checkOnStartup) {
      this.startupTimer = window.setTimeout(
        async () => {
          if (this.unloaded) return;
          if (isDesktopNodeAvailable()) {
            await this.checkAllLocalStatus(false);
          }

          try {
            await this.refreshBangumiRatingsSilently();
          } catch (error) {
            console.error(
              "启动后评分监测失败:",
              error
            );
          }
        },
        isMobileEnv() ? 8000 : 5e3
      );
    }
    this.registerNetabaMarkdownProcessor();
    this.registerScoreDashboardProcessor();
    // 桌面端启动即注入，移动端按需在首次打开番剧档案馆/设置页/弹窗时注入 ~200KB 样式以显著缩短冷启动首屏卡顿
    if (!isMobileEnv()) {
      this.ensureScoreDashboardStyles();
    }
    this.refreshManagerRibbon();
    this.refreshDashboardRibbon();
    if (!isMobileEnv()) {
      this.startStatusTimer();
      this._biliLiveUnloaded = false;
      bilibiliLiveService.startBilibiliLiveMonitor(this);
      const capSvc = getGameCapsuleService();
      if (capSvc) {
        capSvc.refreshGameCapsuleLifecycle(this);
        if (this.app && this.app.workspace && typeof this.app.workspace.on === "function") {
          this.registerEvent(
            this.app.workspace.on("css-change", () => {
              capSvc.broadcastToCapsuleWindow(this);
            })
          );
        }
      }
      const companionSvc = getMediaCompanionCore();
      if (companionSvc && typeof companionSvc.refreshAnimeCompanionLifecycle === "function") {
        companionSvc.refreshAnimeCompanionLifecycle(this);
      }
    } else {
      this._biliLiveUnloaded = false;
    }
    try {
      const watchSvc = getInstantWatchRouterService();
      if (watchSvc) {
        if (typeof watchSvc.installWatchReturnPromptListeners === "function") {
          watchSvc.installWatchReturnPromptListeners(this);
        }
        if (typeof watchSvc.warmupOnairMapInBackground === "function") {
          clearTimeout(this._instantWatchWarmupTimer);
          this._instantWatchWarmupTimer = setTimeout(() => {
            if (this.unloaded) return;
            watchSvc.warmupOnairMapInBackground(this).catch(() => {});
          }, 1800);
        }
      }
    } catch (_) {}
  }
  onunload() {
    this.unloaded = true;
    clearTimeout(this._instantWatchWarmupTimer);
    this._biliLiveUnloaded = true;
    bilibiliLiveService.stopBilibiliLiveMonitor(this);
    if (_cachedInstantWatchRouterService && typeof _cachedInstantWatchRouterService.uninstallWatchReturnPromptListeners === "function") {
      _cachedInstantWatchRouterService.uninstallWatchReturnPromptListeners(this);
    }
    if (_cachedMediaCompanionCore) {
      _cachedMediaCompanionCore.stopAnimeCompanionService(this);
    }
    if (_cachedBangumiSyncService) {
      _cachedBangumiSyncService.stopBangumiSyncService(this);
    }
    if (_cachedNasMediaBridgeService && typeof _cachedNasMediaBridgeService.clearNasBridgeCache === "function") {
      _cachedNasMediaBridgeService.clearNasBridgeCache();
    }
    if (_cachedGamePlaytimeTrackerService) {
      _cachedGamePlaytimeTrackerService.stopPlaytimeTrackerService(this);
    }
    if (_cachedGameCapsuleService) {
      _cachedGameCapsuleService.stopGameCapsuleService(this);
    }

    this.stopStatusTimer();
    clearTimeout(this.saveCheckTimer);
    clearTimeout(this.startupTimer);
    clearTimeout(this._startupRssTimer);
    clearTimeout(this._startupReconcileTimer);
    clearTimeout(this._startupLiveTimer);
    clearTimeout(this.dashboardAutoRefreshTimer);
    clearTimeout(this._galleryVaultSyncTimer);
    if (this._illustWatcherMap instanceof Map) {
      for (const cleanup of this._illustWatcherMap.values()) {
        try { cleanup(); } catch (_) {}
      }
      this._illustWatcherMap.clear();
    }
    if (typeof this._activeIllustWatcherCleanup === "function") {
      try {
        this._activeIllustWatcherCleanup();
      } catch (_) {}
      this._activeIllustWatcherCleanup = null;
    }
    if (typeof document !== "undefined") {
      for (const styleId of [
        "bangumi-score-dashboard-style",
        "bm9-rating-compare-styles",
        "bm-custom-anime-modal-styles",
        "atelier-cel-style",
        "bangumi-roxy-3d-style",
        "bangumi-settings-spotlight-styles",
        "bm11-bangumi-sync-modal-style",
        "bm11-subtitle-timeline-modal-style",
        "bm11-safe-cleanup-modal-style",
        "bm100-curation-poster-style",
        "bm100-cross-hall-atlas-style",
        "bm100-rewatch-modal-style",
        "bm7-portal-host"
      ]) {
        const node = document.getElementById(styleId);
        if (node) node.remove();
      }
      if (document.body) {
        document.body
          .querySelectorAll(":scope > .bm7-drawer, :scope > .bm7-portal-host, :scope > .bangumi-3d-wrapper, :scope > .bm100-atl-layer, :scope > .bm11-watch-drawer, :scope > .bm11-floating-bar")
          .forEach((el) => el.remove());
        document.body.classList.remove("bangumi-3d-mobile-active");
      }
    }
    if (this.calloutSyncTimers) {
      for (const t of this.calloutSyncTimers.values()) {
        clearTimeout(t);
      }
      this.calloutSyncTimers.clear();
    }
    if (this.characterNoteSyncTimers) {
      for (const t of this.characterNoteSyncTimers.values()) {
        clearTimeout(t);
      }
      this.characterNoteSyncTimers.clear();
    }

    if (this.managerRibbon) {
      this.managerRibbon.remove();
      this.managerRibbon = null;
    }

    if (this.dashboardRibbon) {
      this.dashboardRibbon.remove();
      this.dashboardRibbon = null;
    }
  }

  openPluginSettingsAtTarget(anchorId = "", spotlightQuery = "") {
    try {
      if (isDesktopNodeAvailable()) {
        const electron = tryRequireNode("electron");
        const remote =
          (electron && electron.remote) ||
          tryRequireNode("@electron/remote");
        const mainWin =
          remote && typeof remote.getCurrentWindow === "function"
            ? remote.getCurrentWindow()
            : null;
        if (mainWin && !mainWin.isDestroyed()) {
          if (mainWin.isMinimized()) {
            mainWin.restore();
          } else if (!mainWin.isVisible()) {
            mainWin.show();
          }
          if (typeof mainWin.moveTop === "function") mainWin.moveTop();
          mainWin.focus();
        }
      }
    } catch (_) {}

    const cleanAnchor = String(anchorId || "").trim();
    if (this._settingTab) {
      if (cleanAnchor === "nas-bridge" || cleanAnchor === "cloud-guide" || spotlightQuery === "cloud-guide") {
        this._settingTab._savedFocusTargetAnchor = "nas-bridge";
        this._settingTab._savedSpotlightQuery = "";
        this._settingTab._savedFocusSectionKey = "all";
        this._settingTab._savedFocusIntentKey = "all";
        this._settingTab._savedFocusOnlyMode = false;
      } else if (cleanAnchor === "bangumi-sync") {
        this._settingTab._savedFocusTargetAnchor = "bangumi-sync";
        this._settingTab._savedSpotlightQuery = "";
        this._settingTab._savedFocusSectionKey = "all";
        this._settingTab._savedFocusIntentKey = "all";
        this._settingTab._savedFocusOnlyMode = false;
      } else if (spotlightQuery) {
        this._settingTab._savedFocusTargetAnchor = "";
        this._settingTab._savedSpotlightQuery = String(spotlightQuery);
        this._settingTab._savedFocusSectionKey = "all";
        this._settingTab._savedFocusIntentKey = "all";
      } else {
        this._settingTab._savedFocusTargetAnchor = cleanAnchor;
      }
    }
    this._pendingCloudGuideTarget = Boolean(spotlightQuery === "cloud-guide" || cleanAnchor === "cloud-guide");
    this._pendingSettingAnchorId = cleanAnchor === "cloud-guide" ? "nas-bridge" : cleanAnchor;

    const pluginId = this.manifest?.id || "bangumi-manager";
    const openTabNow = () => {
      try {
        if (this.app && this.app.setting) {
          if (typeof this.app.setting.open === "function") {
            this.app.setting.open();
          }
          if (typeof this.app.setting.openTabById === "function") {
            this.app.setting.openTabById(pluginId);
          }
          if (
            this._settingTab &&
            this._settingTab.containerEl &&
            this._settingTab.containerEl.isConnected &&
            typeof this._settingTab.display === "function"
          ) {
            this._settingTab.display();
          }
        }
      } catch (_) {}
    };
    openTabNow();

    if (this._pendingSettingAnchorId) {
      const targetAnchor = this._pendingSettingAnchorId;
      const attemptScroll = (attempt) => {
        try {
          const targetDoc =
            this._settingTab?.containerEl?.ownerDocument ||
            this.app?.setting?.modalEl?.ownerDocument ||
            this.app?.setting?.containerEl?.ownerDocument ||
            (typeof document !== "undefined" ? document : null);
          let el = targetDoc
            ? (this._pendingCloudGuideTarget
                ? targetDoc.querySelector('[data-bgm-setting-anchor="cloud-guide"]')
                : null) || targetDoc.querySelector(`[data-bgm-setting-anchor="${targetAnchor}"]`)
            : null;
          if (!el && attempt < 4) {
            if (attempt === 1) {
              try {
                if (typeof this.app?.setting?.openTabById === "function") {
                  this.app.setting.openTabById(pluginId);
                }
              } catch (_) {}
            }
            window.setTimeout(() => attemptScroll(attempt + 1), attempt === 0 ? 220 : 320);
            return;
          }
          if (el) {
            this._pendingSettingAnchorId = "";
            this._pendingCloudGuideTarget = false;
            if (targetDoc?.defaultView && typeof targetDoc.defaultView.focus === "function") {
              try { targetDoc.defaultView.focus(); } catch (_) {}
            }
            el.scrollIntoView({ behavior: "smooth", block: "start" });
            el.classList.remove("bgm-section-pulse-highlight");
            void el.offsetWidth;
            el.classList.add("bgm-section-pulse-highlight");
          }
        } catch (_) {}
      };
      window.setTimeout(() => attemptScroll(0), 160);
    }
  }

  async saveSettings() {
    if (this.unloaded) {
      return;
    }

    globalThis.__BangumiPreferredEpisodeFiles =
      this.settings.preferredEpisodeFiles && typeof this.settings.preferredEpisodeFiles === "object"
        ? this.settings.preferredEpisodeFiles
        : {};
    localMediaIndexService.ensureLocalMediaSettingsShape(this);

    const runWrite = async () => {
      if (this.unloaded) return;
      await this.saveData(this.settings);
      const nextSeconds = Math.max(10, Number(this.settings.checkIntervalSeconds) || 60);
      if (!this.statusTimer || this._activeStatusIntervalSec !== nextSeconds) {
        this.startStatusTimer();
      }
    };

    const prev = this._saveSettingsChain || Promise.resolve();
    const next = prev.catch(() => {}).then(runWrite);
    this._saveSettingsChain = next;
    await next;
  }
  startStatusTimer() {
    if (this.unloaded) {
      return;
    }

    this.stopStatusTimer();
    const seconds = Math.max(
      10,
      Number(
        this.settings.checkIntervalSeconds
      ) || 60
    );
    this._activeStatusIntervalSec = seconds;
    this.statusTimer = window.setInterval(
      async () => {
        await this.checkAllLocalStatus(false);

        const ratingMonitorSeconds = Math.max(
          60,
          Number(
            this.settings.ratingMonitorSeconds
          ) || 900
        );

        const ratingMonitorDue =
          !this.settings.lastRatingMonitorAt ||
          Date.now() -
            this.settings.lastRatingMonitorAt >=
            ratingMonitorSeconds * 1000;

        if (ratingMonitorDue) {
          try {
            await this.refreshBangumiRatingsSilently();
          } catch (error) {
            console.error(
              "后台评分监测失败:",
              error
            );
          }
        }
      },
      seconds * 1e3
    );
  }
  stopStatusTimer() {
    if (this.statusTimer) {
      window.clearInterval(
        this.statusTimer
      );
      this.statusTimer = null;
    }
  }
  refreshManagerRibbon() {
    if (this.managerRibbon) {
      this.managerRibbon.remove();
      this.managerRibbon = null;
    }
    if (!this.settings.showManagerRibbon) {
      return;
    }
    const iconId =
      String(this.settings.managerRibbonIcon || "").trim() ||
      BANGUMI_TV_MANAGER_ICON_ID;
    this.managerRibbon = this.addRibbonIcon(
      iconId,
      "Bangumi 追番管理器",
      () => {
        new ManagerRibbonModal(
          this.app,
          this
        ).open();
      }
    );
  }
  refreshDashboardRibbon() {
    if (this.dashboardRibbon) {
      this.dashboardRibbon.remove();
      this.dashboardRibbon = null;
    }

    if (
      this.settings.showDashboardRibbon === false
    ) {
      return;
    }

    const iconId =
      String(this.settings.dashboardRibbonIcon || "").trim() ||
      BANGUMI_ARCHIVE_HALL_ICON_ID;
    this.dashboardRibbon = this.addRibbonIcon(
      iconId,
      "打开番剧档案馆",
      async () => {
        await this.openScoreDashboardView();
      }
    );
  }

  /**
   * 跨平台自动探测仓库内已有的动画/角色/游戏笔记目录与附件目录：
   * - 专为「只用微力同步/Syncthing/Git 同步仓库文件、不同步插件 data.json」的手机端与新设备设计
   * - 默认仅在当前配置目录下查不到任何对应文件时才自动修正，绝不破坏用户已生效的自定义配置
   */
  async autoDetectVaultFoldersIfNeeded(options = {}) {
    const force = Boolean(options.force);
    const silent = options.silent !== false;
    const vault = this.app?.vault;
    if (!vault || typeof vault.getMarkdownFiles !== "function") {
      return { changed: false, updatedKeys: [], summary: [] };
    }

    const normDir = (p) =>
      String(p || "")
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+|\/+$/g, "");
    const parentDirOf = (filePath) => {
      const clean = normDir(filePath);
      const idx = clean.lastIndexOf("/");
      return idx > 0 ? clean.slice(0, idx) : "";
    };
    const pickTopDir = (counterMap) => {
      let bestDir = "";
      let bestCount = 0;
      for (const [dir, count] of counterMap.entries()) {
        if (!dir) continue;
        if (count > bestCount || (count === bestCount && dir.length < bestDir.length)) {
          bestDir = dir;
          bestCount = count;
        }
      }
      return { dir: bestDir, count: bestCount };
    };
    const bump = (map, dir) => {
      if (!dir) return;
      map.set(dir, (map.get(dir) || 0) + 1);
    };

    const allMd = vault.getMarkdownFiles();
    const curAnimeDir = normDir(this.settings.noteRootFolder || "动画笔记");
    const curCharDir = normDir(
      this.settings.characterNoteFolder ||
        (typeof this.getDefaultCharacterNoteFolder === "function"
          ? this.getDefaultCharacterNoteFolder()
          : "角色典藏")
    );
    const curGameDir = normDir(this.settings.gameNoteFolder || "游戏笔记");

    const hasMdInDir = (dir) => {
      if (!dir) return false;
      const prefix = `${dir.toLowerCase()}/`;
      return allMd.some((f) => String(f?.path || "").replace(/\\/g, "/").toLowerCase().startsWith(prefix));
    };

    const needAnime = force || !hasMdInDir(curAnimeDir);
    const needChar = force || !hasMdInDir(curCharDir);
    const needGame = force || !hasMdInDir(curGameDir);

    const animeDirCounts = new Map();
    const charDirCounts = new Map();
    const gameDirCounts = new Map();

    if (needAnime || needChar || needGame) {
      let directReadBudget = 120;
      for (const f of allMd) {
        const p = String(f?.path || "").replace(/\\/g, "/");
        if (p.startsWith(".obsidian/") || p.startsWith(".trash/")) continue;
        const dir = parentDirOf(p);
        if (!dir) continue;

        let fm = this.app?.metadataCache?.getFileCache?.(f)?.frontmatter || null;
        if (!fm && directReadBudget > 0 && typeof vault.cachedRead === "function") {
          directReadBudget -= 1;
          try {
            // eslint-disable-next-line no-await-in-loop
            const headText = (await vault.cachedRead(f)).slice(0, 1200);
            if (headText.startsWith("---")) {
              const parsed = parseFrontmatter(headText);
              if (parsed && parsed.fields) fm = parsed.fields;
            }
          } catch (_) {}
        }
        if (!fm || typeof fm !== "object") continue;

        const tagsRaw = fm.tags ?? fm["标签"] ?? "";
        const tagText = Array.isArray(tagsRaw) ? tagsRaw.join(",") : String(tagsRaw || "");

        const isCharNote =
          Boolean(fm.character_id || fm["角色编号"] || fm["角色名"] || fm["声优"]) ||
          tagText.includes("角色典藏");
        const isGameNote =
          tagText.includes("游戏典藏") ||
          (Object.prototype.hasOwnProperty.call(fm, "play_hours") &&
            Object.prototype.hasOwnProperty.call(fm, "launch_mode"));
        const isAnimeNote =
          !isCharNote &&
          !isGameNote &&
          Boolean(
            fm["BGM链接"] ||
              fm["Bangumi链接"] ||
              fm.bgm_id ||
              fm.bangumi_id ||
              fm.subject_id ||
              (fm["观看状态"] && (fm["已看集数"] !== undefined || fm["总集数"] !== undefined))
          );

        if (isAnimeNote) bump(animeDirCounts, dir);
        else if (isCharNote) bump(charDirCounts, dir);
        else if (isGameNote) bump(gameDirCounts, dir);
      }
    }

    const updatedKeys = [];
    const summary = [];

    if (needAnime) {
      const top = pickTopDir(animeDirCounts);
      if (top.dir && top.count > 0 && top.dir !== curAnimeDir) {
        this.settings.noteRootFolder = top.dir;
        updatedKeys.push("noteRootFolder");
        summary.push(`动画笔记目录 → ${top.dir}（${top.count} 篇）`);
      }
    }
    if (needChar) {
      const top = pickTopDir(charDirCounts);
      if (top.dir && top.count > 0 && top.dir !== curCharDir) {
        this.settings.characterNoteFolder = top.dir;
        const autoDefault =
          typeof this.getDefaultCharacterNoteFolder === "function"
            ? normDir(this.getDefaultCharacterNoteFolder())
            : "角色典藏";
        this.settings.characterNoteFolderManuallySet = top.dir !== autoDefault;
        updatedKeys.push("characterNoteFolder");
        summary.push(`角色典藏目录 → ${top.dir}（${top.count} 篇）`);
      }
    }
    if (needGame) {
      const top = pickTopDir(gameDirCounts);
      if (top.dir && top.count > 0 && top.dir !== curGameDir) {
        this.settings.gameNoteFolder = top.dir;
        updatedKeys.push("gameNoteFolder");
        summary.push(`游戏典藏目录 → ${top.dir}（${top.count} 篇）`);
      }
    }

    // 自动探测附件目录群（封面、立绘、画册、音声、游戏封面、手札图片）
    if (typeof vault.getFiles === "function") {
      const allFiles = vault.getFiles();
      const hasAnyFileInDir = (dir) => {
        const clean = normDir(dir);
        if (!clean) return false;
        const prefix = `${clean.toLowerCase()}/`;
        return allFiles.some((vf) => String(vf?.path || "").replace(/\\/g, "/").toLowerCase().startsWith(prefix));
      };

      const coverMap = new Map();
      const charImgMap = new Map();
      const illustMap = new Map();
      const voiceMap = new Map();
      const gameImgMap = new Map();
      const reviewImgMap = new Map();

      for (const vf of allFiles) {
        const p = String(vf?.path || "").replace(/\\/g, "/");
        if (p.startsWith(".obsidian/") || p.startsWith(".trash/")) continue;
        const dir = parentDirOf(p);
        if (!dir) continue;
        const name = String(vf.name || "");
        const lower = name.toLowerCase();
        if (/\.(png|jpe?g|webp|gif|avif)$/i.test(lower)) {
          if (/^bangumi-cover-char-/i.test(lower) || /^char-/i.test(lower) || dir.includes("角色立绘")) {
            bump(charImgMap, dir);
          } else if (/^bangumi-cover-/i.test(lower) || dir.includes("动画封面")) {
            bump(coverMap, dir);
          } else if (/^game-cover-/i.test(lower) || dir.includes("游戏封面")) {
            bump(gameImgMap, dir);
          } else if (/^review-/i.test(lower) || dir.includes("观片手札图片")) {
            bump(reviewImgMap, dir);
          } else if (/^(keyvisual_|illust_)/i.test(lower) || dir.includes("画册典藏")) {
            bump(illustMap, dir);
          }
        } else if (/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(lower)) {
          if (dir.includes("音声") || dir.includes("台词")) {
            bump(voiceMap, dir);
          }
        }
      }

      const tryApplyAssetDir = (settingKey, label, countsMap, fallbackDefault) => {
        const cur = normDir(this.settings[settingKey] || fallbackDefault);
        if (!force && hasAnyFileInDir(cur)) return;
        const top = pickTopDir(countsMap);
        if (top.dir && top.count > 0 && top.dir !== cur) {
          this.settings[settingKey] = top.dir;
          updatedKeys.push(settingKey);
          summary.push(`${label} → ${top.dir}`);
        }
      };

      tryApplyAssetDir("coverFolder", "动画封面目录", coverMap, "附件/动画封面");
      tryApplyAssetDir("characterImageFolder", "角色立绘目录", charImgMap, "附件/角色立绘");
      tryApplyAssetDir("illustrationGalleryFolder", "画册典藏目录", illustMap, "附件/画册典藏");
      tryApplyAssetDir("voiceArchiveFolder", "音声典藏目录", voiceMap, "附件/音声典藏");
      tryApplyAssetDir("gameImageFolder", "游戏封面目录", gameImgMap, "附件/游戏封面");
      tryApplyAssetDir("reviewImageFolder", "手札图片目录", reviewImgMap, "附件/观片手札图片");
    }

    if (updatedKeys.length > 0) {
      await this.saveData(this.settings).catch(() => {});
      if (!silent && Notice) {
        new Notice(`已自动识别仓库目录：\n${summary.join("\n")}`, 6500);
      }
    } else if (!silent && Notice) {
      new Notice("当前所有仓库目录均已准确匹配，无需调整。", 3600);
    }

    return { changed: updatedKeys.length > 0, updatedKeys, summary };
  }

  getAnimeMarkdownFiles() {
    if (!this.app?.vault || typeof this.app.vault.getMarkdownFiles !== "function") {
      return [];
    }
    return this.app.vault.getMarkdownFiles().filter((f) => this.isTargetNote(f));
  }

  async openSearchModal(initialQuery = "") {
    return await this.openSingleAnimeImportModal(initialQuery);
  }

  openCustomAnimeModal(options = {}) {
    return customAnimeModal.openCustomAnimeModal(this.app, this, options);
  }

  openEditAnimeMetadataModal(item, options = {}) {
    if (!item || item.isSamplePreviewItem || !item.file) {
      new Notice("当前条目不支持编辑资料。", 3200);
      return null;
    }
    return customAnimeModal.openCustomAnimeModal(this.app, this, Object.assign({}, options, { editItem: item }));
  }

  isTargetNote(file) {
    if (!file || file.extension !== "md") {
      return false;
    }
    if (characterArchiveService.isCharacterNotePath(this, file)) {
      return false;
    }
    return Boolean(
      file.path.startsWith(
        this.settings.noteRootFolder + "/"
      )
    );
  }
getCurrentSeasonName() {
  const now = /* @__PURE__ */ new Date();
  const month = now.getMonth() + 1;
  let year = now.getFullYear();

  if (month === 12) {
    year += 1;
    return year + "\u5E7401\u6708\u65B0\u756A";
  }

  if (month === 1 || month === 2) {
    return year + "\u5E7401\u6708\u65B0\u756A";
  }

  if (month === 3 || month === 4 || month === 5) {
    return year + "\u5E7404\u6708\u65B0\u756A";
  }

  if (month === 6 || month === 7 || month === 8) {
    return year + "\u5E7407\u6708\u65B0\u756A";
  }

  return year + "\u5E7410\u6708\u65B0\u756A";
}
  async runTemporarySeasonMode(mode) {
  const oldMode = this.settings.seasonViewMode;
  this.settings.seasonViewMode = mode;

  try {
    await this.generateSeasonViews(true);
  } finally {
    this.settings.seasonViewMode = oldMode;
  }
}
  async initializeMissingFiles() {
    await this.ensureVaultFolder(
      this.settings.noteRootFolder
    );
    await this.ensureVaultFolder(
      this.settings.characterNoteFolder || this.getDefaultCharacterNoteFolder()
    );
    await this.ensureVaultFolder(
      this.settings.gameNoteFolder || "游戏笔记"
    );
    await this.ensureVaultFolder(
      this.settings.coverFolder || "附件/动画封面"
    );
    await this.ensureVaultFolder(
      this.settings.characterImageFolder || "附件/角色立绘"
    );
    await this.ensureVaultFolder(
      this.settings.reviewImageFolder || "附件/观片手札图片"
    );
    await this.ensureVaultFolder(
      this.settings.illustrationGalleryFolder || "附件/画册典藏"
    );
    await this.ensureVaultFolder(
      this.settings.gameImageFolder || "附件/游戏封面"
    );
    await this.ensureVaultFolder(
      this.settings.voiceArchiveFolder ||
        multiHallArchiveService.resolveDefaultVoiceArchiveFolder(this)
    );
    if (this.settings.enableBaseFileGeneration === true) {
      await this.createBaseFileIfMissing(false);
    }

    if (
      this.settings.markdownDashboardEnabled !==
      false
    ) {
      await this.ensureScoreDashboard(false);
    }

    new Notice(
      "已按当前路径设置完成初始化检查（已跳过默认不生成的 动画库.base）。已有文件不会覆盖。",
      6e3
    );
  }
  async ensureVaultFolder(folderPath) {
    if (!folderPath) {
      return;
    }
    const cleanPath = String(folderPath)
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    if (!cleanPath) return;
    if (this.app.vault.getAbstractFileByPath(cleanPath)) {
      return;
    }
    const segments = cleanPath.split("/").filter(Boolean);
    let cur = "";
    for (const seg of segments) {
      cur = cur ? `${cur}/${seg}` : seg;
      if (!this.app.vault.getAbstractFileByPath(cur)) {
        try {
          await this.app.vault.createFolder(cur);
        } catch (error) {
          if (!this.app.vault.getAbstractFileByPath(cur)) {
            throw error;
          }
        }
      }
    }
  }

  getPathMigrationSnapshot() {
    if (!this.pathMigrationState) {
      this.pathMigrationState = {
        status: "idle",
        categoryKey: "",
        categoryLabel: "",
        oldPath: "",
        newPath: "",
        total: 0,
        processed: 0,
        movedFiles: 0,
        updatedNotes: 0,
        failed: 0,
        currentItem: "",
        startedAt: 0,
        finishedAt: 0,
        lastError: "",
        logs: []
      };
    }
    return Object.assign({}, this.pathMigrationState, {
      logs: Array.isArray(this.pathMigrationState.logs)
        ? [...this.pathMigrationState.logs]
        : []
    });
  }

  onPathMigrationChange(listener) {
    if (typeof listener !== "function") return () => {};
    if (!this.pathMigrationListeners) {
      this.pathMigrationListeners = new Set();
    }
    this.pathMigrationListeners.add(listener);
    return () => {
      this.pathMigrationListeners.delete(listener);
    };
  }

  emitPathMigrationState() {
    if (!this.pathMigrationListeners) return;
    const snap = this.getPathMigrationSnapshot();
    for (const fn of this.pathMigrationListeners) {
      try {
        fn(snap);
      } catch (e) {
        console.warn("[Bangumi Manager] pathMigration listener error:", e);
      }
    }
  }

  appendPathMigrationLog(text, level = "info") {
    if (!this.pathMigrationState) this.getPathMigrationSnapshot();
    const logs = Array.isArray(this.pathMigrationState.logs)
      ? this.pathMigrationState.logs
      : [];
    logs.unshift({
      ts: Date.now(),
      text: String(text || ""),
      level
    });
    if (logs.length > 60) logs.length = 60;
    this.pathMigrationState.logs = logs;
  }

  /**
   * 自动化路径迁移引擎：支持所有图片分类目录、音声典藏目录、动画笔记目录、角色典藏笔记目录、游戏笔记目录、追番看板路径等变更时的自动迁移与引用同步
   */
  async migrateVaultFolderPath(categoryKeyOrObj, oldRawPath, newRawPath, options = {}) {
    let categoryKey = categoryKeyOrObj;
    if (categoryKeyOrObj && typeof categoryKeyOrObj === "object") {
      categoryKey = categoryKeyOrObj.categoryKey || "illustrationGalleryFolder";
      oldRawPath = categoryKeyOrObj.oldPath ?? categoryKeyOrObj.oldRawPath;
      newRawPath = categoryKeyOrObj.newPath ?? categoryKeyOrObj.newRawPath;
      options = Object.assign({}, categoryKeyOrObj, options);
    }
    const cleanPath = (p) =>
      String(p || "")
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+|\/+$/g, "");
    const oldPath = cleanPath(oldRawPath);
    const newPath = cleanPath(newRawPath);

    if (!oldPath || !newPath || oldPath === newPath) {
      return { skipped: true, reason: "路径未发生变化" };
    }

    const CATEGORY_LABELS = {
      noteRootFolder: "动画笔记根目录",
      characterNoteFolder: "角色典藏笔记目录",
      gameNoteFolder: "游戏典藏笔记目录",
      baseFolderPath: "传统动画库与看板目录",
      dashboardPath: "Markdown 追番看板文件",
      coverFolder: "动画封面图片目录",
      characterImageFolder: "角色典藏立绘目录",
      reviewImageFolder: "观片手札图片目录",
      illustrationGalleryFolder: "画册典藏图片目录",
      gameImageFolder: "游戏典藏封面目录",
      voiceArchiveFolder: "音声典藏保存目录",
      unifiedImageFolder: "全部图片附件目录"
    };
    const categoryLabel = options.categoryLabel || CATEGORY_LABELS[categoryKey] || categoryKey;

    this.getPathMigrationSnapshot();
    this.pathMigrationState = Object.assign(this.pathMigrationState, {
      status: "running",
      categoryKey,
      categoryLabel,
      oldPath,
      newPath,
      total: 0,
      processed: 0,
      movedFiles: 0,
      updatedNotes: 0,
      failed: 0,
      currentItem: "正在扫描待迁移文件与引用...",
      startedAt: Date.now(),
      finishedAt: 0,
      lastError: ""
    });
    this.appendPathMigrationLog(`开始迁移「${categoryLabel}」：${oldPath} → ${newPath}`, "info");
    this.emitPathMigrationState();

    if (options.showNotice !== false) {
      new Notice(`正在自动迁移「${categoryLabel}」(${oldPath} → ${newPath})...`, 4000);
    }

    try {
      // 1. 如果是单个文件迁移（如 dashboardPath）
      if (categoryKey === "dashboardPath") {
        const lastSlash = newPath.lastIndexOf("/");
        if (lastSlash > 0) {
          await this.ensureVaultFolder(newPath.slice(0, lastSlash));
        }
        const existingOld = this.app.vault.getAbstractFileByPath(oldPath);
        this.pathMigrationState.total = existingOld ? 1 : 0;
        this.emitPathMigrationState();
        if (existingOld && existingOld.path) {
          this.pathMigrationState.currentItem = existingOld.path;
          this.emitPathMigrationState();
          if (this.app.fileManager && typeof this.app.fileManager.renameFile === "function") {
            await this.app.fileManager.renameFile(existingOld, newPath);
          } else {
            await this.app.vault.rename(existingOld, newPath);
          }
          this.pathMigrationState.movedFiles = 1;
          this.pathMigrationState.processed = 1;
        }
        this.pathMigrationState.status = "completed";
        this.pathMigrationState.currentItem = "";
        this.pathMigrationState.finishedAt = Date.now();
        this.appendPathMigrationLog(
          `完成迁移「${categoryLabel}」：移动 ${this.pathMigrationState.movedFiles} 个文件`,
          "success"
        );
        this.emitPathMigrationState();
        return { success: true, movedFiles: this.pathMigrationState.movedFiles, updatedNotes: 0 };
      }

      await this.ensureVaultFolder(newPath);

      const allFiles = this.app.vault.getFiles ? this.app.vault.getFiles() : [];
      const prefix = oldPath + "/";
      const filesInOldFolder = allFiles.filter((f) => f && f.path && f.path.startsWith(prefix));

      // 检查是否有其他图片分类仍在使用 oldPath（用于在共享目录拆分时精准筛选归属文件）
      const imageKeys = [
        "coverFolder",
        "characterImageFolder",
        "reviewImageFolder",
        "illustrationGalleryFolder",
        "gameImageFolder"
      ];
      const isImageCategory = imageKeys.includes(categoryKey) || categoryKey === "unifiedImageFolder";
      const otherImageCategoriesStillUsingOld =
        isImageCategory && categoryKey !== "unifiedImageFolder"
          ? imageKeys.some((k) => k !== categoryKey && cleanPath(this.settings[k]) === oldPath)
          : false;

      // 收集集合引用集合以便精准识别文件归属
      const charImageSet = new Set();
      if (Array.isArray(this.settings.characterCollection)) {
        for (const c of this.settings.characterCollection) {
          if (!c) continue;
          [c.localAvatar, c.localImagePath, c.avatar, c.imageUrl].forEach((p) => {
            if (p && !/^https?:\/\//i.test(String(p))) {
              const cp = cleanPath(p);
              if (cp) charImageSet.add(cp);
            }
          });
          if (Array.isArray(c.customPortraits)) {
            c.customPortraits.forEach((p) => {
              if (p && !/^https?:\/\//i.test(String(p))) {
                const cp = cleanPath(p);
                if (cp) charImageSet.add(cp);
              }
            });
          }
        }
      }
      const illustImageSet = new Set(
        (Array.isArray(this.settings.illustrationCollection) ? this.settings.illustrationCollection : [])
          .map((it) => cleanPath(it && it.localPath))
          .filter(Boolean)
      );
      const gameImageSet = new Set();
      if (Array.isArray(this.settings.gameCollection)) {
        for (const g of this.settings.gameCollection) {
          if (!g) continue;
          [g.coverUrl, g.coverLocalPath].forEach((p) => {
            if (p && !/^https?:\/\//i.test(String(p))) {
              const cp = cleanPath(p);
              if (cp) gameImageSet.add(cp);
            }
          });
        }
      }
      const voiceFileSet = new Set(
        (Array.isArray(this.settings.voiceCollection) ? this.settings.voiceCollection : [])
          .map((v) => cleanPath(v && v.audioPath))
          .filter(Boolean)
      );

      const shouldMoveFile = (file) => {
        const name = String(file.name || "").toLowerCase();
        const ext = String(file.extension || "").toLowerCase();
        const rel = file.path.slice(prefix.length);
        if (!rel) return false;
        // 防止当新目录是旧目录的子目录时递归迁移新目录自身
        if (newPath.startsWith(prefix) && file.path.startsWith(newPath + "/")) {
          return false;
        }

        if (categoryKey === "unifiedImageFolder") {
          return /^(png|jpg|jpeg|webp|gif|avif|svg|bmp)$/i.test(ext);
        }
        if (isImageCategory) {
          if (!/^(png|jpg|jpeg|webp|gif|avif|svg|bmp)$/i.test(ext)) return false;
          if (
            !otherImageCategoriesStillUsingOld &&
            !options.strictCategoryFilter &&
            oldPath !== "附件/Bangumi Images"
          ) {
            return true;
          }
          if (options.moveAllFilesInFolder && !options.strictCategoryFilter) {
            return true;
          }
          if (categoryKey === "coverFolder") {
            return name.startsWith("bangumi-cover-") && !name.startsWith("bangumi-cover-char-");
          }
          if (categoryKey === "characterImageFolder") {
            return (
              charImageSet.has(file.path) ||
              name.startsWith("bangumi-cover-char-") ||
              name.startsWith("character-") ||
              name.startsWith("bgm-char-") ||
              name.startsWith("char-")
            );
          }
          if (categoryKey === "reviewImageFolder") {
            return name.startsWith("review-") || /^bgm\d+_ep/i.test(name);
          }
          if (categoryKey === "gameImageFolder") {
            return gameImageSet.has(file.path) || name.startsWith("game-cover-");
          }
          if (categoryKey === "illustrationGalleryFolder") {
            if (illustImageSet.has(file.path) || name.startsWith("illust-") || name.startsWith("illust_")) {
              return true;
            }
            if (
              name.startsWith("bangumi-cover-") ||
              name.startsWith("character-") ||
              name.startsWith("bgm-char-") ||
              name.startsWith("char-") ||
              name.startsWith("review-") ||
              /^bgm\d+_ep/i.test(name) ||
              name.startsWith("game-cover-") ||
              charImageSet.has(file.path) ||
              gameImageSet.has(file.path)
            ) {
              return false;
            }
            return true;
          }
        }
        if (categoryKey === "voiceArchiveFolder") {
          return (
            voiceFileSet.has(file.path) ||
            /^(mp3|wav|ogg|m4a|flac|aac|webm)$/i.test(ext)
          );
        }
        if (categoryKey === "baseFolderPath") {
          return name === "动画库.base" || ext === "base";
        }
        if (categoryKey === "characterNoteFolder" || categoryKey === "gameNoteFolder") {
          return ext === "md";
        }
        if (categoryKey === "noteRootFolder") {
          const charFolder = cleanPath(this.settings.characterNoteFolder);
          const gameFolder = cleanPath(this.settings.gameNoteFolder);
          if (charFolder && charFolder !== oldPath && file.path.startsWith(charFolder + "/")) {
            return false;
          }
          if (gameFolder && gameFolder !== oldPath && file.path.startsWith(gameFolder + "/")) {
            return false;
          }
          return true;
        }
        return true;
      };

      const targetFiles = filesInOldFolder.filter(shouldMoveFile);
      const renamedMap = new Map(); // oldFilePath -> newFilePath

      this.pathMigrationState.total = targetFiles.length;
      this.emitPathMigrationState();

      for (const file of targetFiles) {
        const oldFilePath = file.path;
        const relPath = oldFilePath.slice(prefix.length);
        const destFilePath = `${newPath}/${relPath}`;
        this.pathMigrationState.currentItem = oldFilePath;
        this.emitPathMigrationState();

        try {
          const slashIdx = destFilePath.lastIndexOf("/");
          if (slashIdx > 0) {
            await this.ensureVaultFolder(destFilePath.slice(0, slashIdx));
          }
          const existingDest = this.app.vault.getAbstractFileByPath(destFilePath);
          if (!existingDest) {
            if (this.app.fileManager && typeof this.app.fileManager.renameFile === "function") {
              await this.app.fileManager.renameFile(file, destFilePath);
            } else {
              await this.app.vault.rename(file, destFilePath);
            }
          }
          renamedMap.set(oldFilePath, destFilePath);
          this.pathMigrationState.movedFiles += 1;
        } catch (moveErr) {
          this.pathMigrationState.failed += 1;
          this.appendPathMigrationLog(`移动文件失败 ${oldFilePath}: ${moveErr?.message || moveErr}`, "error");
        }
        this.pathMigrationState.processed += 1;
        this.emitPathMigrationState();
      }

      // 2. 同步更新插件配置集合中的路径引用
      const remapPathValue = (val) => {
        const raw = String(val || "").trim();
        if (!raw) return raw;
        const norm = cleanPath(raw);
        if (renamedMap.has(norm)) return renamedMap.get(norm);
        if (norm.startsWith(prefix)) {
          const candidate = `${newPath}/${norm.slice(prefix.length)}`;
          if (this.app.vault.getAbstractFileByPath(candidate)) {
            return candidate;
          }
        }
        return raw;
      };

      let collectionsModified = false;

      if (Array.isArray(this.settings.characterCollection)) {
        for (const ch of this.settings.characterCollection) {
          if (!ch) continue;
          if (ch.localAvatar) {
            const nextAv = remapPathValue(ch.localAvatar);
            if (nextAv !== ch.localAvatar) {
              ch.localAvatar = nextAv;
              collectionsModified = true;
            }
          }
          if (ch.avatar && !/^https?:\/\//i.test(ch.avatar)) {
            const nextAv2 = remapPathValue(ch.avatar);
            if (nextAv2 !== ch.avatar) {
              ch.avatar = nextAv2;
              collectionsModified = true;
            }
          }
          if (ch.localImagePath) {
            const nextP = remapPathValue(ch.localImagePath);
            if (nextP !== ch.localImagePath) {
              ch.localImagePath = nextP;
              collectionsModified = true;
            }
          }
          if (ch.imageUrl && !/^https?:\/\//i.test(ch.imageUrl)) {
            const nextU = remapPathValue(ch.imageUrl);
            if (nextU !== ch.imageUrl) {
              ch.imageUrl = nextU;
              collectionsModified = true;
            }
          }
          if (Array.isArray(ch.customPortraits)) {
            ch.customPortraits = ch.customPortraits.map((p) => {
              if (p && !/^https?:\/\//i.test(String(p))) {
                const nextCp = remapPathValue(p);
                if (nextCp !== p) collectionsModified = true;
                return nextCp;
              }
              return p;
            });
          }
          if (ch.notePath) {
            const nextN = remapPathValue(ch.notePath);
            if (nextN !== ch.notePath) {
              ch.notePath = nextN;
              collectionsModified = true;
            }
          }
          if (ch.animePath) {
            const nextA = remapPathValue(ch.animePath);
            if (nextA !== ch.animePath) {
              ch.animePath = nextA;
              collectionsModified = true;
            }
          }
        }
      }

      if (Array.isArray(this.settings.illustrationCollection)) {
        for (const ill of this.settings.illustrationCollection) {
          if (!ill) continue;
          if (ill.localPath) {
            const nextP = remapPathValue(ill.localPath);
            if (nextP !== ill.localPath) {
              ill.localPath = nextP;
              collectionsModified = true;
            }
          }
          if (ill.sourceNotePath) {
            const nextS = remapPathValue(ill.sourceNotePath);
            if (nextS !== ill.sourceNotePath) {
              ill.sourceNotePath = nextS;
              collectionsModified = true;
            }
          }
        }
      }

      if (Array.isArray(this.settings.voiceCollection)) {
        for (const vc of this.settings.voiceCollection) {
          if (!vc) continue;
          if (vc.audioPath) {
            const nextA = remapPathValue(vc.audioPath);
            if (nextA !== vc.audioPath) {
              vc.audioPath = nextA;
              collectionsModified = true;
            }
          }
          if (vc.sourceNotePath) {
            const nextS = remapPathValue(vc.sourceNotePath);
            if (nextS !== vc.sourceNotePath) {
              vc.sourceNotePath = nextS;
              collectionsModified = true;
            }
          }
        }
      }

      if (Array.isArray(this.settings.gameCollection)) {
        for (const gm of this.settings.gameCollection) {
          if (!gm) continue;
          if (gm.coverUrl && !/^https?:\/\//i.test(gm.coverUrl)) {
            const nextCu = remapPathValue(gm.coverUrl);
            if (nextCu !== gm.coverUrl) {
              gm.coverUrl = nextCu;
              collectionsModified = true;
            }
          }
          if (gm.coverLocalPath) {
            const nextC = remapPathValue(gm.coverLocalPath);
            if (nextC !== gm.coverLocalPath) {
              gm.coverLocalPath = nextC;
              collectionsModified = true;
            }
          }
          if (gm.notePath) {
            const nextN = remapPathValue(gm.notePath);
            if (nextN !== gm.notePath) {
              gm.notePath = nextN;
              collectionsModified = true;
            }
          }
        }
      }

      if (this.settings.personalRatingCache && typeof this.settings.personalRatingCache === "object") {
        const nextCache = {};
        for (const [k, v] of Object.entries(this.settings.personalRatingCache)) {
          const nextK = remapPathValue(k);
          nextCache[nextK] = v;
          if (nextK !== k) collectionsModified = true;
        }
        this.settings.personalRatingCache = nextCache;
      }

      if (Array.isArray(this.settings.customCollectionSections)) {
        for (const sec of this.settings.customCollectionSections) {
          if (!sec || !Array.isArray(sec.items)) continue;
          for (const item of sec.items) {
            if (item && item.path) {
              const nextP = remapPathValue(item.path);
              if (nextP !== item.path) {
                item.path = nextP;
                collectionsModified = true;
              }
            }
          }
        }
      }

      // 3. 扫描并更新笔记 Frontmatter 与正文中显式包含 oldPath/ 的路径引用
      if (renamedMap.size > 0) {
        const mdFiles = this.app.vault.getMarkdownFiles ? this.app.vault.getMarkdownFiles() : [];
        for (const mdFile of mdFiles) {
          try {
            const content = await this.app.vault.read(mdFile);
            if (!content || !content.includes(oldPath)) continue;
            let updatedContent = content;
            for (const [fromP, toP] of renamedMap.entries()) {
              if (updatedContent.includes(fromP)) {
                updatedContent = updatedContent.split(fromP).join(toP);
              }
            }
            if (updatedContent !== content) {
              if (this.isPluginWritingNote) this.isPluginWritingNote.add(mdFile.path);
              try {
                await this.app.vault.modify(mdFile, updatedContent);
                this.pathMigrationState.updatedNotes += 1;
              } finally {
                if (this.isPluginWritingNote) {
                  setTimeout(() => this.isPluginWritingNote.delete(mdFile.path), 1500);
                }
              }
            }
          } catch (_) {}
        }
      }

      // 4. 若旧目录已彻底排空，尝试清理空的旧目录
      try {
        const oldFolderAbstract = this.app.vault.getAbstractFileByPath(oldPath);
        if (
          oldFolderAbstract &&
          Array.isArray(oldFolderAbstract.children) &&
          oldFolderAbstract.children.length === 0
        ) {
          await this.app.vault.delete(oldFolderAbstract);
        }
        const fs = tryRequireNode("fs");
        const path = tryRequireNode("path");
        const vaultBase =
          isDesktopNodeAvailable() &&
          this.app?.vault?.adapter &&
          typeof this.app.vault.adapter.getBasePath === "function"
            ? this.app.vault.adapter.getBasePath()
            : "";
        if (vaultBase && fs && path) {
          const absOld = path.join(vaultBase, ...oldPath.split("/"));
          if (fs.existsSync(absOld) && fs.statSync(absOld).isDirectory()) {
            const left = fs.readdirSync(absOld);
            if (left.length === 0) {
              fs.rmdirSync(absOld);
            }
          }
        }
      } catch (_) {}

      if (collectionsModified) {
        await this.saveSettings();
      }

      this.pathMigrationState.status = "completed";
      this.pathMigrationState.currentItem = "";
      this.pathMigrationState.finishedAt = Date.now();
      this.appendPathMigrationLog(
        `完成迁移「${categoryLabel}」：共移动 ${this.pathMigrationState.movedFiles} 个文件，更新 ${this.pathMigrationState.updatedNotes} 篇笔记引用`,
        "success"
      );
      this.emitPathMigrationState();

      await this.refreshOpenDashboardViews();

      if (options.showNotice !== false) {
        new Notice(
          `「${categoryLabel}」自动迁移完成：已迁移 ${this.pathMigrationState.movedFiles} 个文件，同步更新 ${this.pathMigrationState.updatedNotes} 篇笔记引用。`,
          5500
        );
      }

      return {
        success: true,
        movedFiles: this.pathMigrationState.movedFiles,
        updatedNotes: this.pathMigrationState.updatedNotes,
        failed: this.pathMigrationState.failed
      };
    } catch (error) {
      const msg = error?.message || String(error);
      this.pathMigrationState.status = "failed";
      this.pathMigrationState.lastError = msg;
      this.pathMigrationState.currentItem = "";
      this.pathMigrationState.finishedAt = Date.now();
      this.appendPathMigrationLog(`迁移「${categoryLabel}」失败：${msg}`, "error");
      this.emitPathMigrationState();

      if (options.showNotice !== false) {
        new Notice(`「${categoryLabel}」路径迁移失败：${msg}`, 7000);
      }
      return { success: false, error: msg };
    }
  }
  async createBaseFileIfMissing(showNotice = false) {
    const baseFolderPath = String(
      this.settings.baseFolderPath || ""
    )
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/[\\/]+$/, "");

    const filePath = baseFolderPath
      ? baseFolderPath + "/动画库.base"
      : "动画库.base";

    if (!filePath) {
      new Notice(
        "动画库 Base 文件路径为空，请先设置动画笔记目录或动画库文件路径。",
        6000
      );
      return;
    }

    if (this.app.vault.getAbstractFileByPath(
      filePath
    )) {
      if (showNotice) {
        new Notice(`动画库文件已存在：${filePath}`, 4500);
      }
      return;
    }
    const lastSlash =
      filePath.lastIndexOf("/");

    const folderPath =
      lastSlash >= 0
        ? filePath.slice(0, lastSlash)
        : "";

    if (folderPath) {
      await this.ensureVaultFolder(folderPath);
    }
    const content = `filters:
  and:
    - file.tags.contains("bangumi")
views:
  - type: cards
    name: \u5168\u90E8\u52A8\u753B
    order:
      - file.name
      - \u89C2\u770B\u72B6\u6001
      - BGM\u8BC4\u5206
    cardSize: 180
    image: note.cover
    imageAspectRatio: 1
`;
    try {
      await this.app.vault.create(
        filePath,
        content
      );
      if (showNotice) {
        new Notice(`已生成传统动画库文件：${filePath}`, 5000);
      }
    } catch (error) {
      console.error(
        "创建动画库 Base 文件失败:",
        filePath,
        error
      );

      new Notice(
        "创建动画库 Base 文件失败：" +
        filePath +
        "。请检查路径是否位于当前仓库内，以及父目录是否可写。",
        8000
      );
    }
  }

  async countBangumiNotesForScoreRefresh() {
    let count = 0;

    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.isTargetNote(file)) {
        continue;
      }

      const content = await this.app.vault.read(file);
      const parsed = parseFrontmatter(content);

      if (
        !parsed ||
        !String(parsed.fields.tags || "").includes("bangumi")
      ) {
        continue;
      }

      const subjectId = bangumiApi.getSubjectId(
        cleanValue(parsed.fields.BGM链接)
      );

      if (subjectId) {
        count += 1;
      }
    }

    return count;
  }
    async refreshBangumiRatingsSilently() {
    if (this.settings.ratingMonitorEnabled === false) {
      return {
        skipped: true,
        reason: "自动更新已关闭"
      };
    }

    return await this.ratingSync.start({
      forceRefresh: false,
      mode: "standard"
    });
  }
  getScoreDisplayOptions() {
    return {
      useBangumiPreciseScore:
        this.settings.showBangumiPreciseScore ===
        true,
      bangumiPreciseScoreDisplayDigits:
        this.settings.bangumiPreciseScoreDisplayDigits
    };
  }

  getDisplayedBangumiScore(
    subjectId,
    fields
  ) {
    const publicCache = Object.assign(
      {},
      this.settings.bangumiPublicRatingCache || {}
    );

    const preciseCache = Object.assign(
      {},
      this.settings.bangumiPreciseRatingCache || {}
    );

    if (
      this.settings.showBangumiPreciseScore ===
      true
    ) {
      return cleanValue(
        preciseCache[subjectId]
      ) || cleanValue(fields.BGM评分);
    }

    return cleanValue(
      publicCache[subjectId]
    ) || cleanValue(fields.BGM评分);
  }

  async refreshScoreDisplayFields() {
    const displayOptions =
      this.getScoreDisplayOptions();

    const publicCache = Object.assign(
      {},
      this.settings.bangumiPublicRatingCache || {}
    );

    const preciseCache = Object.assign(
      {},
      this.settings.bangumiPreciseRatingCache || {}
    );

    const bangumiRatingCache = Object.assign(
      {},
      this.settings.bangumiRatingCache || {}
    );

    const personalRatingCache = Object.assign(
      {},
      this.settings.personalRatingCache || {}
    );

    let scanned = 0;
    let updated = 0;
    let failed = 0;

    for (
      const file of this.app.vault.getMarkdownFiles()
    ) {
      if (!this.isTargetNote(file)) {
        continue;
      }

      try {
        const content = await this.app.vault.read(file);
        const parsed = parseFrontmatter(content);

        if (
          !parsed ||
          !String(parsed.fields.tags || "").includes("bangumi")
        ) {
          continue;
        }

        const subjectId = bangumiApi.getSubjectId(
          cleanValue(parsed.fields.BGM链接)
        );

        if (!subjectId) {
          continue;
        }

        const legacyPreciseScore = cleanValue(
          parsed.fields.BGM精确评分
        );

        if (legacyPreciseScore && !preciseCache[subjectId]) {
          preciseCache[subjectId] = legacyPreciseScore;
        }

        if (
          parsed.fields.BGM评分 &&
          !publicCache[subjectId]
        ) {
          publicCache[subjectId] =
            cleanValue(parsed.fields.BGM评分);
        }

        scanned += 1;

        const displayedScore =
          this.getDisplayedBangumiScore(
            subjectId,
            parsed.fields
          );

        const oldBangumiScore = cleanValue(
          parsed.fields["你在 BGM 上的评分"] ||
          parsed.fields["你在BGM上的评分"] ||
          parsed.fields.BGM用户评分 ||
          parsed.fields["BGM 用户评分"] ||
          parsed.fields.Bangumi用户评分
        );

        const oldPersonalScore = cleanValue(
          parsed.fields.我的评分
        );

        if (
          oldBangumiScore &&
          oldBangumiScore !== "未评分" &&
          oldBangumiScore !== "未知"
        ) {
          bangumiRatingCache[subjectId] =
            oldBangumiScore;
        }

        if (
          oldPersonalScore &&
          oldPersonalScore !== "未评分" &&
          oldPersonalScore !== "未知"
        ) {
          personalRatingCache[file.path] =
            oldPersonalScore;
        }

        let newContent =
          synchronizeBangumiScoreFields(
            content,
            displayOptions,
            {
              bangumiScore: displayedScore
            }
          );

        newContent = updateScoreFields(
          newContent,
          this.settings.showBangumiUserScore !== false
            ? (
                bangumiRatingCache[subjectId] ||
                oldBangumiScore ||
                "未评分"
              )
            : null,
          this.settings.showPersonalScore !== false
            ? (
                oldPersonalScore ||
                personalRatingCache[file.path] ||
                "未评分"
              )
            : null
        );

        if (newContent !== content) {
          await this.app.vault.modify(file, newContent);
          updated += 1;
        }
      } catch (error) {
        failed += 1;
        console.warn(
          "刷新评分显示失败:",
          file.path,
          error
        );
      }
    }

    this.settings.bangumiPublicRatingCache =
      publicCache;

    this.settings.bangumiPreciseRatingCache =
      preciseCache;

    this.settings.bangumiRatingCache =
      bangumiRatingCache;

    this.settings.personalRatingCache =
      personalRatingCache;

    await this.saveSettings();
    await this.refreshScoreDashboard(false);

    return {
      scanned,
      updated,
      failed
    };
  }
  async refreshPreciseRatingsSilently(
    manual = false
  ) {
    const preciseEnabled =
      this.settings.showBangumiPreciseScore === true ||
      this.settings.dashboardShowPreciseRank === true;

    const skippedSummary = {
      scanned: 0,
      requested: 0,
      preciseUpdated: 0,
      notesUpdated: 0,
      noData: 0,
      failed: 0,
      skipped: true
    };

    if (!preciseEnabled) {
      return skippedSummary;
    }

    if (
      !manual &&
      this.settings.ratingMonitorEnabled === false
    ) {
      return skippedSummary;
    }

    const task = await this.ratingSync.start({
      forceRefresh: false,
      mode: "preciseOnly"
    });

    return {
      scanned: task.scanned,
      requested: task.requested,
      preciseUpdated: task.preciseRatingsUpdated,
      notesUpdated: task.notesUpdated,
      noData: task.noData,
      failed: task.failed,
      skipped: false,
      wasStopped: task.wasStopped === true
    };
  }
  async refreshScoreFields() {
    const files = this.app.vault.getMarkdownFiles();

    const bangumiRatingCache = Object.assign(
      {},
      this.settings.bangumiRatingCache || {}
    );

    const personalRatingCache = Object.assign(
      {},
      this.settings.personalRatingCache || {}
    );

    let updated = 0;

    for (const file of files) {
      if (!this.isTargetNote(file)) {
        continue;
      }

      try {
        const content = await this.app.vault.read(
          file
        );
        const parsed = parseFrontmatter(
          content
        );

        if (!parsed) {
          continue;
        }

        const tags = String(
          parsed.fields.tags || ""
        );

        if (!tags.includes("bangumi")) {
          continue;
        }

        const subjectId =
          bangumiApi.getSubjectId(
            cleanValue(
              parsed.fields.BGM链接
            )
          );

        if (!subjectId) {
          continue;
        }

        const oldBangumiScore =
          cleanValue(
            parsed.fields["你在 BGM 上的评分"] ||
            parsed.fields["你在BGM上的评分"] ||
            parsed.fields.BGM用户评分 ||
            parsed.fields["BGM 用户评分"] ||
            parsed.fields.Bangumi用户评分
          );

        const oldPersonalScore =
          cleanValue(
            parsed.fields.我的评分
          );

        if (
          oldBangumiScore &&
          oldBangumiScore !== "\u672A\u8BC4\u5206" &&
          oldBangumiScore !== "\u672A\u77E5" &&
          oldBangumiScore !== "\u6B63\u5728\u8BFB\u53D6"
        ) {
          bangumiRatingCache[subjectId] =
            oldBangumiScore;
        }

        if (
          oldPersonalScore &&
          oldPersonalScore !== "\u672A\u8BC4\u5206" &&
          oldPersonalScore !== "\u672A\u77E5"
        ) {
          personalRatingCache[file.path] =
            oldPersonalScore;
        }

        const bgmScore =
          bangumiRatingCache[subjectId] ||
          oldBangumiScore ||
          "\u672A\u8BC4\u5206";

        const personalScore =
          oldPersonalScore ||
          personalRatingCache[file.path] ||
          "\u672A\u8BC4\u5206";

        const newContent =
          updateScoreFields(
            content,
            this.settings.showBangumiUserScore !== false
              ? bgmScore
              : null,
            this.settings.showPersonalScore !== false
              ? personalScore
              : null
          );

        if (newContent !== content) {
          await this.app.vault.modify(
            file,
            newContent
          );
          updated += 1;
        }
      } catch (error) {
        console.error(
          "刷新评分字段失败:",
          file.path,
          error
        );
      }
    }

    this.settings.bangumiRatingCache =
      bangumiRatingCache;

    this.settings.personalRatingCache =
      personalRatingCache;

    await this.saveSettings();
    await this.refreshScoreDashboard(false);

    if (updated > 0) {
      new Notice(
        "\u5DF2\u66F4\u65B0 " +
        updated +
        " \u7BC7\u52A8\u753B\u7B14\u8BB0的评分显示。",
        5000
      );
    }
  }

  async checkAllLocalStatus(showNotice) {
    if (!isDesktopNodeAvailable()) {
      if (showNotice) {
        new Notice(
          "当前为移动端环境，本地桌面视频目录检测已自动跳过（笔记中原有的电脑端路径已安全保留）。",
          4500
        );
      }
      return;
    }
    if (showNotice && this._v07LocalFolderCache && typeof this._v07LocalFolderCache.clear === "function") {
      this._v07LocalFolderCache.clear();
    }
    const files = this.app.vault.getMarkdownFiles();
    let checked = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const attentionNames = [];
    for (const file of files) {
      if (!this.isTargetNote(file)) {
        continue;
      }
      checked += 1;
      try {
        const metaOut = {};
        const result = await this.checkOneLocalStatus(
          file,
          metaOut
        );
        if (metaOut.hasAttentionNeeded) {
          attentionNames.push(file.basename);
        }
        if (result === "updated") {
          updated += 1;
        } else {
          skipped += 1;
        }
      } catch (error) {
        failed += 1;
        console.error(
          "\u672C\u5730\u72B6\u6001\u68C0\u67E5\u5931\u8D25:",
          file.path,
          error
        );
      }
    }
    if (showNotice) {
      const attnSuffix =
        attentionNames.length > 0
          ? `\n提示：《${attentionNames.slice(0, 3).join("》《")}》${
              attentionNames.length > 3 ? ` 等 ${attentionNames.length} 部` : ""
            }存在同集多份文件或目录结构需确认，可在对应作品卡片点击提示标签处理。`
          : "";
      new Notice(
        "\u672C\u5730\u72B6\u6001\u68C0\u67E5\u5B8C\u6210\uFF1A\u68C0\u67E5 " + checked + " \u7BC7\uFF0C\u66F4\u65B0 " + updated + " \u7BC7\uFF0C\u8DF3\u8FC7 " + skipped + " \u7BC7\uFF0C\u5931\u8D25 " + failed + " \u7BC7" + attnSuffix,
        8e3
      );
    }
  }
  async checkOneLocalStatus(file, metaOut = null) {
    if (!isDesktopNodeAvailable()) {
      return "skipped";
    }
    // 优先通过内存 metadataCache 快速短路，避免对无任何本地绑定的笔记每 60s 重复读盘
    const cachedMeta = this.app?.metadataCache?.getFileCache?.(file)?.frontmatter;
    if (cachedMeta) {
      const rawTags = cachedMeta.tags;
      const tagStr = Array.isArray(rawTags) ? rawTags.join(",") : String(rawTags || "");
      if (!tagStr.includes("bangumi")) {
        return "skipped";
      }
      const cachedDl = cleanValue(cachedMeta["\u4E0B\u8F7D\u8DEF\u5F84"]);
      const cachedStatus = cleanValue(cachedMeta["\u672C\u5730\u66F4\u65B0\u72B6\u6001"]);
      const cachedSidMatch = String(cachedMeta["BGM\u94FE\u63A5"] || "").match(/\/subject\/(\d+)/i);
      const hasExtraBinding = localMediaIndexService.hasNonEmptyBindingRecord(
        localMediaIndexService.getAnimeBindingRecord(this, {
          file,
          subjectId: cachedSidMatch ? cachedSidMatch[1] : ""
        })
      );
      if (!hasExtraBinding && (!cachedDl || cachedDl === "\u65E0") && cachedStatus === "\u672A\u8BBE\u7F6E\u4E0B\u8F7D\u8DEF\u5F84") {
        return "skipped";
      }
    }
    const content = await this.app.vault.read(file);
    const frontmatter = parseFrontmatter(content);
    if (!frontmatter) {
      return "skipped";
    }
    const tags = String(
      frontmatter.fields.tags || ""
    );
    if (!tags.includes("bangumi")) {
      return "skipped";
    }
    const downloadPath = cleanValue(
      frontmatter.fields.\u4E0B\u8F7D\u8DEF\u5F84
    );
    const sidMatch = String(frontmatter.fields["BGM\u94FE\u63A5"] || "").match(/\/subject\/(\d+)/i);
    const watchedEpisodes = extractWatchedEpisodes(content);
    const result = localMediaIndexService.resolveAnimeLocalMedia(this, {
      file,
      subjectId: sidMatch ? sidMatch[1] : "",
      downloadPath,
      watchedEpisodes
    });
    if (metaOut && typeof metaOut === "object") {
      metaOut.hasAttentionNeeded = Boolean(result?.hasAttentionNeeded);
    }
    const folderLineArg =
      downloadPath && downloadPath !== "\u65E0"
        ? { downloadPath, error: result?.folders?.[0]?.status && result.folders[0].status !== "ok" ? result.error : null }
        : { downloadPath: "", error: null };
    const newContent = updateFolderLine(
      updateFrontmatterField(
        content,
        "\u672C\u5730\u66F4\u65B0\u72B6\u6001",
        getLocalStatusText(result)
      ),
      folderLineArg
    );
    if (newContent === content) {
      return "skipped";
    }
    await this.modifyNoteSafely(file, newContent, 2600);
    return "updated";
  }
  async generateSeasonViews(showNotice) {
    const baseFile = this.app.vault.getAbstractFileByPath(
      this.settings.baseFilePath
    );
    if (!baseFile) {
      await this.createBaseFileIfMissing();
    }
    const actualBaseFile = this.app.vault.getAbstractFileByPath(
      this.settings.baseFilePath
    );
    if (!actualBaseFile) {
      return;
    }
const seasons = await this.collectSeasonNames();
let seasonList = [...seasons];

if (this.settings.seasonViewMode === "current") {
  const currentSeason = this.getCurrentSeasonName();
  seasonList = [currentSeason];
}
    let baseContent = await this.app.vault.read(
      actualBaseFile
    );
    let addedCount = 0;
    for (const seasonName of seasonList) {
      if (hasBaseView(
        baseContent,
        seasonName
      )) {
        continue;
      }
      baseContent = appendSeasonView(
        baseContent,
        seasonName
      );
      addedCount += 1;
    }
    if (addedCount > 0) {
      await this.app.vault.modify(
        actualBaseFile,
        baseContent
      );
    }
    if (showNotice) {
      new Notice(
        addedCount > 0 ? "\u5DF2\u65B0\u589E " + addedCount + " \u4E2A\u5B63\u5EA6\u89C6\u56FE\u3002" : "\u6CA1\u6709\u9700\u8981\u65B0\u589E\u7684\u5B63\u5EA6\u89C6\u56FE\u3002",
        6e3
      );
    }
  }
  async collectSeasonNames() {
    const seasons = /* @__PURE__ */ new Set();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.isTargetNote(file)) {
        continue;
      }
      const content = await this.app.vault.read(file);
      const frontmatter = parseFrontmatter(content);
      if (!frontmatter) {
        continue;
      }
      const tags = String(
        frontmatter.fields.tags || ""
      );
      if (!tags.includes("bangumi")) {
        continue;
      }
      const year = cleanValue(
        frontmatter.fields.\u5F00\u64AD\u5E74\u4EFD
      );
      const season = cleanValue(
        frontmatter.fields.\u5F00\u64AD\u5B63\u5EA6
      );
      if (/^\d{4}$/.test(year) && /^\d{2}月新番$/.test(season)) {
        seasons.add(
          year + "\u5E74" + season
        );
      }
    }
    return seasons;
  }
  async readBaseViewNames() {
    const baseFile = this.app.vault.getAbstractFileByPath(
      this.settings.baseFilePath
    );
    if (!baseFile) {
      return [];
    }
    const content = await this.app.vault.read(baseFile);
    return extractBaseViewNames(content);
  }
  async openSeasonViewCleanup() {
    const viewNames = await this.readBaseViewNames();
    const removable = viewNames.filter(
      (name) => name !== "\u5168\u90E8\u52A8\u753B"
    );
    if (removable.length === 0) {
      new Notice(
        "\u52A8\u753B\u5E93\u4E2D\u6CA1\u6709\u53EF\u6E05\u7406\u7684\u5B63\u5EA6\u89C6\u56FE\u3002",
        5e3
      );
      return;
    }
    new SeasonViewSelectModal(
      this.app,
      removable,
      async (selected) => {
        await this.removeSeasonViews(
          selected,
          true
        );
      }
    ).open();
  }
  async removeSeasonViews(selectedNames, showNotice) {
    const baseFile = this.app.vault.getAbstractFileByPath(
      this.settings.baseFilePath
    );
    if (!baseFile) {
      new Notice(
        "\u52A8\u753B\u5E93\u6587\u4EF6\u4E0D\u5B58\u5728\uFF0C\u8BF7\u5148\u6267\u884C\u521D\u59CB\u5316\u7F3A\u5931\u6587\u4EF6\u3002",
        6e3
      );
      return;
    }
    const content = await this.app.vault.read(baseFile);
    const result = removeBaseViews(
      content,
      (name) => {
        return selectedNames.includes(
          name
        );
      }
    );
    if (result.removedCount === 0) {
      new Notice(
        "\u6CA1\u6709\u5220\u9664\u4EFB\u4F55\u89C6\u56FE\u3002",
        5e3
      );
      return;
    }
    await this.app.vault.modify(
      baseFile,
      result.content
    );
    if (showNotice) {
      new Notice(
        "\u5DF2\u5220\u9664 " + result.removedCount + " \u4E2A\u5B63\u5EA6\u89C6\u56FE\u3002\u201C\u5168\u90E8\u52A8\u753B\u201D\u672A\u53D7\u5F71\u54CD\u3002",
        6e3
      );
    }
  }
  async cleanCompletedSeasonViews(showNotice) {
    const baseFile = this.app.vault.getAbstractFileByPath(
      this.settings.baseFilePath
    );
    if (!baseFile) {
      new Notice(
        "\u52A8\u753B\u5E93\u6587\u4EF6\u4E0D\u5B58\u5728\uFF0C\u8BF7\u5148\u6267\u884C\u521D\u59CB\u5316\u7F3A\u5931\u6587\u4EF6\u3002",
        6e3
      );
      return;
    }
    const completionMap = await this.getSeasonCompletionMap();
    const existingViewNames = await this.readBaseViewNames();
    const names = [...completionMap.entries()].filter(([name, complete]) => {
      return complete && existingViewNames.includes(
        name
      );
    }).map(([name]) => name);
    if (names.length === 0) {
      new Notice(
        "\u6CA1\u6709\u7B26\u5408\u5B89\u5168\u6E05\u7406\u6761\u4EF6\u7684\u5B63\u5EA6\u89C6\u56FE\u3002",
        6e3
      );
      return;
    }
    new SeasonViewConfirmModal(
      this.app,
      names,
      async () => {
        await this.removeSeasonViews(
          names,
          showNotice
        );
      }
    ).open();
  }
  async getSeasonCompletionMap() {
    const result = /* @__PURE__ */ new Map();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.isTargetNote(file)) {
        continue;
      }
      const content = await this.app.vault.read(file);
      const frontmatter = parseFrontmatter(content);
      if (!frontmatter) {
        continue;
      }
      const tags = String(
        frontmatter.fields.tags || ""
      );
      if (!tags.includes("bangumi")) {
        continue;
      }
      const year = cleanValue(
        frontmatter.fields.\u5F00\u64AD\u5E74\u4EFD
      );
      const season = cleanValue(
        frontmatter.fields.\u5F00\u64AD\u5B63\u5EA6
      );
      const seasonName = year + "\u5E74" + season;
      if (!/^\d{4}年\d{2}月新番$/.test(
        seasonName
      )) {
        continue;
      }
      const watchState = cleanValue(
        frontmatter.fields.\u89C2\u770B\u72B6\u6001
      );
      let complete = false;
      if (watchState === "\u5DF2\u770B") {
        complete = true;
      } else {
        const totalEpisodes = Number(
          cleanValue(
            frontmatter.fields.\u603B\u96C6\u6570
          )
        );
        const watchedEpisodes = extractWatchedEpisodes(
          content
        );
        const localInfo = inspectLocalFolder(
          cleanValue(
            frontmatter.fields.\u4E0B\u8F7D\u8DEF\u5F84
          ),
          watchedEpisodes
        );
        complete = totalEpisodes > 0 && watchedEpisodes >= totalEpisodes && !localInfo.error && localInfo.fileCount >= totalEpisodes;
      }
      if (!result.has(seasonName)) {
        result.set(
          seasonName,
          complete
        );
      } else if (!complete) {
        result.set(
          seasonName,
          false
        );
      }
    }
    return result;
  }
  async openSingleAnimeImportModal(initialQuery = "") {
    if (typeof openSingleAnimeImport === "function") {
      await openSingleAnimeImport(this.app, this, { initialQuery });
    }
  }

  async openBatchAnimeImportModal() {
    if (typeof openBatchAnimeImport === "function") {
      await openBatchAnimeImport(this.app, this);
    }
  }

  async openScoreDashboardView() {
    const leaves =
      this.app.workspace.getLeavesOfType(
        BANGUMI_SCORE_DASHBOARD_VIEW_TYPE
      );

    let leaf = leaves[0];

    if (!leaf) {
      leaf = this.app.workspace.getLeaf(
        "tab"
      );

      await leaf.setViewState({
        type: BANGUMI_SCORE_DASHBOARD_VIEW_TYPE,
        active: true
      });
    }

    await this.app.workspace.revealLeaf(leaf);
  }

  normalizeDashboardPath(value) {
    return String(value || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/[\\/]+$/, "");
  }

  getDefaultManagerFolderPath() {
    const noteRoot = this.normalizeDashboardPath(
      this.settings.noteRootFolder
    );

    return noteRoot
      ? noteRoot + "/追番广场"
      : "追番广场";
  }

  getDefaultCharacterNoteFolder() {
    const noteRoot = this.normalizeDashboardPath(
      this.settings.noteRootFolder
    );
    if (!noteRoot || !noteRoot.includes("/")) {
      return "角色典藏";
    }
    const parentDir = noteRoot.slice(0, noteRoot.lastIndexOf("/"));
    return parentDir + "/角色典藏";
  }

  getDefaultDashboardPath() {
    const base = this.getDefaultManagerFolderPath();
    const oldPath = base + "/动画评分仪表盘.md";
    if (this.app && this.app.vault) {
      const oldFile = this.app.vault.getAbstractFileByPath(oldPath);
      if (oldFile) {
        return oldPath;
      }
    }
    return base + "/动画仪表盘.md";
  }
  getDashboardPath() {
    const configuredPath =
      this.normalizeDashboardPath(
        this.settings.dashboardPath
      );

    if (!configuredPath) {
      return this.getDefaultDashboardPath();
    }

    return configuredPath.endsWith(".md")
      ? configuredPath
      : configuredPath + ".md";
  }

  getDashboardContent() {
    return [
      "---",
      "cssclasses:",
      "  - bangumi-dashboard",
      "---",
      "",
      "# 番剧档案馆",
      "",
      "<div class=\"bangumi-score-dashboard\" data-bangumi-dashboard=\"true\"></div>",
      ""
    ].join("\n");
  }

  async ensureScoreDashboard(forceOverwrite) {
    if (
      this.settings.markdownDashboardEnabled ===
      false
    ) {
      return null;
    }

    const dashboardPath = this.getDashboardPath();
    const lastSlash = dashboardPath.lastIndexOf("/");
    const folderPath = lastSlash >= 0
      ? dashboardPath.slice(0, lastSlash)
      : "";

    if (folderPath) {
      await this.ensureVaultFolder(folderPath);
    }

    const existing =
      this.app.vault.getAbstractFileByPath(
        dashboardPath
      );

    const content = this.getDashboardContent();

    if (existing) {
      if (forceOverwrite) {
        await this.app.vault.modify(
          existing,
          content
        );
      }

      return existing;
    }

    return await this.app.vault.create(
      dashboardPath,
      content
    );
  }

  async openScoreDashboard() {
    if (
      this.settings.markdownDashboardEnabled ===
      false
    ) {
      new Notice(
        "Markdown 番剧档案馆当前已关闭，请在插件设置中重新启用。",
        5000
      );
      return;
    }

    const file = await this.ensureScoreDashboard(false);

    if (!file) {
      return;
    }

    const leaf = this.app.workspace.getLeaf(true);

    await leaf.openFile(file);
  }

  parseDashboardScore(value) {
    const score = Number(
      cleanValue(value)
    );

    return Number.isFinite(score) &&
      score >= 0 &&
      score <= 10
      ? score
      : null;
  }

  getSubjectTagsCacheFilePath() {
    if (!isDesktopNodeAvailable()) return "";
    const fs = tryRequireNode("fs");
    const path = tryRequireNode("path");
    if (!fs || !path) return "";
    const vaultBase =
      this.app?.vault?.adapter && typeof this.app.vault.adapter.getBasePath === "function"
        ? this.app.vault.adapter.getBasePath()
        : "";
    if (!vaultBase) return "";
    const configDir = String(this.app?.vault?.configDir || ".obsidian");
    return path.join(vaultBase, configDir, "plugins", "bangumi-manager", ".cache", "subject-tags.json");
  }

  loadSubjectTagsCache() {
    if (this._subjectTagsCacheObj && typeof this._subjectTagsCacheObj === "object") {
      return this._subjectTagsCacheObj;
    }
    this._subjectTagsCacheObj = {};
    const cacheFile = this.getSubjectTagsCacheFilePath();
    if (cacheFile) {
      const fs = tryRequireNode("fs");
      try {
        if (fs && fs.existsSync(cacheFile)) {
          const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
          if (parsed && typeof parsed === "object") {
            this._subjectTagsCacheObj = parsed;
          }
        }
      } catch (e) {
        console.warn("[Bangumi Manager] 读取题材标签本地缓存失败:", e);
      }
    }
    return this._subjectTagsCacheObj;
  }

  saveSubjectTagsCache() {
    const cacheFile = this.getSubjectTagsCacheFilePath();
    if (!cacheFile || !this._subjectTagsCacheObj) return;
    const fs = tryRequireNode("fs");
    const path = tryRequireNode("path");
    if (!fs || !path) return;
    try {
      const dir = path.dirname(cacheFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(this._subjectTagsCacheObj, null, 2), "utf8");
    } catch (e) {
      console.warn("[Bangumi Manager] 保存题材标签本地缓存失败:", e);
    }
  }

  async ensureSubjectTagsCacheHydrated(items) {
    if (this._isHydratingSubjectTagsCache || !Array.isArray(items) || items.length === 0) return;
    const cacheObj = this.loadSubjectTagsCache();
    const missingIds = [];
    const seen = new Set();
    for (const it of items) {
      const sid = String(it?.subjectId || "").trim();
      if (!sid || !/^\d+$/.test(sid) || seen.has(sid)) continue;
      seen.add(sid);
      if (!cacheObj[sid] || !Array.isArray(cacheObj[sid].tags)) {
        missingIds.push(sid);
      }
    }
    if (missingIds.length === 0) return;

    this._isHydratingSubjectTagsCache = true;
    try {
      const fetchedMap = await bangumiApi.getSubjectTagsBatch(missingIds, {
        concurrency: 5,
        delayMs: 90
      });
      let addedCount = 0;
      for (const sid of missingIds) {
        const entry = fetchedMap.get(sid);
        if (entry && (Array.isArray(entry.tags) || entry.date)) {
          cacheObj[sid] = {
            tags: Array.isArray(entry.tags) ? entry.tags : [],
            date: String(entry.date || ""),
            updatedAt: Date.now()
          };
          addedCount++;
        }
      }
      if (addedCount > 0) {
        this.saveSubjectTagsCache();
        await this.refreshOpenDashboardViews().catch(() => {});
      }
    } catch (err) {
      console.warn("[Bangumi Manager] 自动预热番剧题材标签缓存异常:", err);
    } finally {
      this._isHydratingSubjectTagsCache = false;
    }
  }

  async collectDashboardItems() {
    const result = [];
    const subjectTagsCache = this.loadSubjectTagsCache();
    let hasUncachedSubjectTags = false;

    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.isTargetNote(file)) {
        continue;
      }

      const content = await this.app.vault.read(file);
      const parsed = parseFrontmatter(content);

      if (!parsed) {
        continue;
      }

      const bgmLink = cleanValue(parsed.fields.BGM链接);
      const subjectId = bangumiApi.getSubjectId(bgmLink);

      const tagBucket = [];
      const pushRawTagString = (str) => {
        if (!str) return;
        String(str)
          .split(/[,，;；#\[\]"']+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .forEach((t) => tagBucket.push(t));
      };

      pushRawTagString(cleanValue(parsed.fields.tags || ""));
      pushRawTagString(cleanValue(parsed.fields.标签 || ""));
      pushRawTagString(cleanValue(parsed.fields.题材 || ""));

      if (this.app.metadataCache) {
        const cache = this.app.metadataCache.getFileCache(file);
        if (cache && cache.frontmatter && cache.frontmatter.tags) {
          const cacheTags = cache.frontmatter.tags;
          if (Array.isArray(cacheTags)) {
            cacheTags.forEach((t) => pushRawTagString(t));
          } else if (typeof cacheTags === "string" && cacheTags) {
            pushRawTagString(cacheTags);
          }
        }
        if (cache && Array.isArray(cache.tags) && cache.tags.length > 0) {
          cache.tags.forEach((t) => pushRawTagString(String((t && t.tag) || "").replace(/^#/, "")));
        }
      }

      const hasBangumiMarker =
        tagBucket.some((t) => t.toLowerCase().includes("bangumi")) || Boolean(subjectId);
      if (!hasBangumiMarker) {
        continue;
      }

      const cachedMeta = subjectId ? subjectTagsCache[String(subjectId)] : null;
      if (subjectId) {
        if (cachedMeta && Array.isArray(cachedMeta.tags)) {
          cachedMeta.tags.forEach((t) => pushRawTagString(t));
        } else {
          hasUncachedSubjectTags = true;
        }
      }

      const dedupTags = [];
      const seenLower = new Set();
      for (const tk of tagBucket) {
        const lw = tk.toLowerCase();
        if (seenLower.has(lw)) continue;
        seenLower.add(lw);
        dedupTags.push(tk);
      }
      if (!seenLower.has("bangumi")) {
        dedupTags.unshift("bangumi");
      }
      const rawTags = dedupTags.join(", ");

      const cleanMeta = (val) => {
        const s = cleanValue(val);
        return !s || s === "未知" || s === "未知季度" || s === "无" || s === "未设置" ? "" : s;
      };
      const airDateMatch = String(content || "").match(/^\|\s*开播日期\s*\|\s*([^|\r\n]+?)\s*\|/m);
      const airDateText =
        cleanMeta(parsed.fields.开播日期) ||
        (airDateMatch ? cleanMeta(airDateMatch[1]) : "") ||
        cleanMeta(cachedMeta?.date || "");
      const rawSeasonField = parsed.fields.开播季度;
      const rawSeasonCleaned = cleanValue(rawSeasonField);
      const explicitNoSeason =
        rawSeasonField !== undefined &&
        (rawSeasonCleaned === "" || rawSeasonCleaned === "不分季");
      let resolvedYear = cleanMeta(parsed.fields.开播年份);
      let resolvedSeason = explicitNoSeason ? "" : cleanMeta(rawSeasonField);
      if ((!resolvedYear || (!resolvedSeason && !explicitNoSeason)) && airDateText) {
        const inferred = noteManager.getSeasonInfo(airDateText);
        if (!resolvedYear && inferred.year) resolvedYear = inferred.year;
        if (!resolvedSeason && !explicitNoSeason && inferred.season && inferred.season !== "未知季度") {
          resolvedSeason = inferred.season;
        }
      }
      const cleanBgmLink = /^https?:\/\//i.test(bgmLink) ? bgmLink : "";
      const rawSource = cleanValue(parsed.fields.数据来源);
      const isCustom = rawSource === "自定义" || !subjectId;
      const cleanRefUrlRaw = cleanMeta(parsed.fields.参考链接);
      const cleanRefUrl = /^https?:\/\//i.test(cleanRefUrlRaw) ? cleanRefUrlRaw : "";
      const cleanNetabaRaw = cleanMeta(parsed.fields.Netaba链接);
      const cleanNetabaUrl = /^https?:\/\//i.test(cleanNetabaRaw) ? cleanNetabaRaw : "";
      const cleanCover = cleanMeta(parsed.fields.cover);

      result.push({
        file,
        name: cleanValue(
          parsed.fields.中文名
        ) || file.basename,
        japaneseName: cleanMeta(parsed.fields.日文名),
        cover: cleanCover,
        state: cleanValue(
          parsed.fields.观看状态
        ) || "未设置",
        personalScore: this.parseDashboardScore(
          parsed.fields.我的评分
        ),
        bangumiScore: this.parseDashboardScore(
          parsed.fields["你在 BGM 上的评分"] ||
          parsed.fields["你在BGM上的评分"] ||
          parsed.fields.BGM用户评分 ||
          parsed.fields["BGM 用户评分"] ||
          parsed.fields.Bangumi用户评分 ||
          (subjectId ? (this.settings.bangumiRatingCache || {})[subjectId] : "")
        ),
        publicScore: this.parseDashboardScore(
          (subjectId ? (this.settings.bangumiPublicRatingCache || {})[subjectId] : "") ||
          parsed.fields.BGM评分 ||
          parsed.fields["BGM 评分"]
        ),
        preciseScore: this.parseDashboardScore(
          (subjectId ? (this.settings.bangumiPreciseRatingCache || {})[subjectId] : "") ||
          parsed.fields.BGM精确评分 ||
          (subjectId ? (this.settings.bangumiPublicRatingCache || {})[subjectId] : "") ||
          parsed.fields.BGM评分 ||
          parsed.fields["BGM 评分"]
        ),
        referenceScore: this.parseDashboardScore(parsed.fields.参考评分),
        referenceScoreSource: cleanMeta(parsed.fields.参考评分来源),
        referenceUrl: cleanRefUrl,
        isCustom,
        mediaFormat: cleanMeta(parsed.fields.载体类型),
        music: cleanMeta(parsed.fields.音乐),
        year: resolvedYear,
        season: resolvedSeason,
        airDate: airDateText,
        recordDate: cleanMeta(parsed.fields.记录日期),
        watchUrl: noteUtils.extractWatchUrlFromContent(content, parsed.fields),
        tags: rawTags,
        totalEpisodes: cleanMeta(parsed.fields.总集数),
        watchedEpisodes: extractWatchedEpisodes(content),
        bgmUrl: cleanBgmLink,
        subjectId: subjectId,
        animeType: cleanMeta(parsed.fields.改编类型),
        studio: cleanMeta(parsed.fields.制作公司),
        director: cleanMeta(parsed.fields.监督),
        downloadPath: cleanValue(parsed.fields.下载路径),
        localUpdateStatus: cleanValue(parsed.fields.本地更新状态),
        downloadSourceKeyword: cleanValue(parsed.fields.下载源关键词),
        rssUrl: cleanValue(parsed.fields.RSS订阅),
        downloadStreamId: cleanValue(parsed.fields.发布源标识),
        netabaUrl: cleanNetabaUrl,
        reviews: noteUtils.parseNoteReviewsSection(content),
        rewatches: getRewatchHistoryService().parseNoteRewatchesSection(content)
      });
    }

    if (result.length > 0) {
      if (isSamplePreviewActive(this)) {
        setSamplePreviewActive(this, false);
      }
      this._samplePreviewItemsCache = null;
      if (hasUncachedSubjectTags) {
        this.ensureSubjectTagsCacheHydrated(result).catch(() => {});
      }
      return result;
    }

    if (isSamplePreviewActive(this)) {
      if (!Array.isArray(this._samplePreviewItemsCache) || this._samplePreviewItemsCache.length === 0) {
        this._samplePreviewItemsCache = buildSamplePreviewItems();
      }
      return this._samplePreviewItemsCache;
    }

    this._samplePreviewItemsCache = null;
    return result;
  }

  async openDeskSeasonManagerFromSettings() {
    const items = await this.collectDashboardItems();
    curatorDesk.openDeskSeasonManagerModal(this, items, async () => {
      await this.refreshOpenDashboardViews();
    });
  }

  async openLocalMediaLinkerModal(focusItem = null, options = {}) {
    try {
      const mainWin = this.app?.workspace?.rootSplit?.containerEl?.ownerDocument?.defaultView || window;
      if (mainWin && typeof mainWin.focus === "function" && globalThis.activeWindow !== mainWin) {
        mainWin.focus();
      }
    } catch (_) {}
    const items = await this.collectDashboardItems();
    return localMediaLinkerModal.openLocalMediaLinkerModal(this, items, {
      focusItem,
      ...options,
      onUpdated: async () => {
        if (typeof options?.onUpdated === "function") {
          await options.onUpdated();
        }
        await this.refreshOpenDashboardViews();
      }
    });
  }

  async openBangumiSyncReconcileModal(options = {}) {
    const syncSvc = getBangumiSyncService();
    return syncSvc.openBangumiSyncReconcileModal(this, options);
  }

  async openEpisodeSubtitleTimelineModal(focusItem = null, options = {}) {
    const subSvc = getSubtitleTimelineService();
    const items = Array.isArray(options?.vaultAnimeItems)
      ? options.vaultAnimeItems
      : (await this.collectDashboardItems()).filter((x) => x && !x.isSamplePreviewItem);
    return subSvc.openEpisodeSubtitleTimelineModal(this, focusItem, Object.assign({}, options, { vaultAnimeItems: items }));
  }

  async openSafeMediaCleanupPreviewModal(focusItem = null, options = {}) {
    const items = focusItem
      ? [focusItem]
      : (await this.collectDashboardItems()).filter((x) => x && !x.isSamplePreviewItem);
    return localMediaLinkerModal.openSafeMediaCleanupPreviewModal(
      this,
      items,
      Object.assign({}, options, {
        onCleaned: async (res) => {
          if (typeof options?.onCleaned === "function") {
            await options.onCleaned(res);
          }
          await this.refreshOpenDashboardViews();
        }
      })
    );
  }

  async openCurationPosterStudioModal(options = {}) {
    try {
      const mainWin = this.app?.workspace?.rootSplit?.containerEl?.ownerDocument?.defaultView || window;
      if (mainWin && typeof mainWin.focus === "function" && globalThis.activeWindow !== mainWin) {
        mainWin.focus();
      }
    } catch (_) {}
    const studio = getCurationPosterStudio();
    const items = Array.isArray(options?.vaultAnimeItems)
      ? options.vaultAnimeItems
      : (await this.collectDashboardItems()).filter((x) => x && !x.isSamplePreviewItem);
    return studio.openCurationPosterStudioModal(this, items, options || {});
  }

  async openCrossHallAtlasDrawer(seed = null, options = {}) {
    const atlas = getCrossHallAtlasDrawer();
    const items = Array.isArray(options?.vaultAnimeItems)
      ? options.vaultAnimeItems
      : (await this.collectDashboardItems()).filter((x) => x && !x.isSamplePreviewItem);

    let resolvedSeed = seed;
    if (!resolvedSeed) {
      const activeFile = this.app?.workspace?.getActiveFile?.();
      const matchedActive = activeFile
        ? items.find((it) => it && it.file && it.file.path === activeFile.path)
        : null;
      const pick =
        matchedActive ||
        items.find((it) => it.state === "在看" && (it.studio || it.director)) ||
        items.find((it) => it.personalScore !== null && it.personalScore !== undefined) ||
        items[0] ||
        null;
      if (pick) {
        resolvedSeed = {
          type: "anime",
          name: pick.name,
          title: pick.name,
          subjectId: pick.subjectId || "",
          studio: pick.studio || "",
          director: pick.director || "",
          item: pick
        };
      } else {
        const firstChar = Array.isArray(this.settings?.characterCollection)
          ? this.settings.characterCollection[0]
          : null;
        if (firstChar) {
          resolvedSeed = {
            type: "character",
            name: firstChar.name,
            title: firstChar.name,
            cv: firstChar.cv || "",
            item: firstChar
          };
        } else {
          new Notice("请先收录至少一部番剧或角色后再查看作品关联。");
          return null;
        }
      }
    }

    const baseCallbacks = Object.assign(
      {
        onJumpTimestamp: async (animeItem, ep, ts) => {
          if (reviewStudioService && typeof reviewStudioService.launchVideoAtEpisodeAndTimestamp === "function") {
            await reviewStudioService.launchVideoAtEpisodeAndTimestamp(this, animeItem, {
              episode: ep,
              timestamp: ts
            });
          }
        }
      },
      options?.callbacks || options || {}
    );
    return atlas.openCrossHallAtlasDrawer(this, resolvedSeed, items, baseCallbacks);
  }

  async openRewatchHistoryModal(focusItem = null, options = {}) {
    try {
      const mainWin = this.app?.workspace?.rootSplit?.containerEl?.ownerDocument?.defaultView || window;
      if (mainWin && typeof mainWin.focus === "function" && globalThis.activeWindow !== mainWin) {
        mainWin.focus();
      }
    } catch (_) {}
    const rwSvc = getRewatchHistoryService();
    let targetItem = focusItem;
    if (!targetItem) {
      const items = (await this.collectDashboardItems()).filter((x) => x && !x.isSamplePreviewItem);
      const activeFile = this.app?.workspace?.getActiveFile?.();
      targetItem =
        (activeFile ? items.find((it) => it && it.file && it.file.path === activeFile.path) : null) ||
        items.find((it) => Array.isArray(it.rewatches) && it.rewatches.length > 0) ||
        items.find((it) => it.state === "已看") ||
        items[0] ||
        null;
    }
    if (!targetItem) {
      new Notice("暂无可记录重刷历程的番剧条目，请先导入动画笔记。");
      return null;
    }
    return rwSvc.openRewatchHistoryModal(
      this,
      targetItem,
      Object.assign({}, options, {
        onChanged: async (it, nextRewatches, summary) => {
          if (typeof options?.onChanged === "function") {
            await options.onChanged(it, nextRewatches, summary);
          }
          await this.refreshOpenDashboardViews();
        }
      })
    );
  }

  createDashboardCard(container, label, value) {
    const card = container.createDiv(
      "bangumi-dashboard-card"
    );

    card.createDiv({
      text: label,
      cls: "bangumi-dashboard-card-label"
    });

    card.createDiv({
      text: String(value),
      cls: "bangumi-dashboard-card-value"
    });
  }

  renderRankListRows(
    listContainer,
    items,
    scoreKey,
    secondaryKey,
    limit
  ) {
    const maxScore = 10;

    items.slice(0, limit).forEach(
      (item, index) => {
        const row = listContainer.createDiv(
          "bangumi-dashboard-rank-row"
        );

        row.createDiv({
          text: String(index + 1),
          cls: "bangumi-dashboard-rank-index"
        });

        const content = row.createDiv(
          "bangumi-dashboard-rank-content"
        );

        const titleRow = content.createDiv(
          "bangumi-dashboard-rank-title-row"
        );

        const title = titleRow.createEl("a", {
          text: item.name,
          cls: "internal-link"
        });

        const itemPath = item.file?.path || item.filePath || "";
        title.dataset.href = itemPath;
        title.setAttribute(
          "data-type",
          "file"
        );

        title.onclick = async (event) => {
          event.preventDefault();
          event.stopPropagation();

          if (item.file) {
            const leaf =
              this.app.workspace.getLeaf(true);

            await leaf.openFile(item.file);
          } else if (item.isSamplePreviewItem) {
            new Notice("当前为示例样片预览，收录真实动画后点击标题即可直达本地笔记。", 2800);
          }
        };

        const scoreValue = item[scoreKey];

        const scoreEl = titleRow.createDiv({
          text: scoreValue.toFixed(1),
          cls: "bangumi-dashboard-score"
        });

        if (scoreKey === "personalScore") {
          scoreEl.addClass("is-interactive");
          scoreEl.title = "点击修改个人评分";
          scoreEl.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.openScoreMenu(e, item);
          };
        }

        const track = content.createDiv(
          "bangumi-dashboard-bar-track"
        );

        const bar = track.createDiv(
          "bangumi-dashboard-bar"
        );

        bar.style.width =
          scoreValue / maxScore * 100 + "%";

        const secondaryScore =
          item[secondaryKey];

        content.createDiv({
          text: secondaryScore === null
            ? "另一项评分：未评分"
            : "另一项评分：" +
              secondaryScore.toFixed(1),
          cls: "bangumi-dashboard-rank-meta"
        });
      }
    );
  }

  createDashboardRankList(
    container,
    title,
    items,
    scoreKey,
    secondaryKey,
    limit
  ) {
    const section = container.createDiv(
      "bangumi-dashboard-section"
    );

    section.createEl("h2", {
      text: title
    });

    if (!items.length) {
      section.createEl("p", {
        text: "暂无可显示的评分记录。",
        cls: "bangumi-dashboard-empty"
      });
      return;
    }

    const list = section.createDiv(
      "bangumi-dashboard-rank-list"
    );

    this.renderRankListRows(list, items, scoreKey, secondaryKey, limit);
  }

  renderPreciseRankListRows(
    listContainer,
    items,
    limit
  ) {
    const digits = Math.max(
      1,
      Math.min(
        4,
        Number(
          this.settings.bangumiPreciseScoreDisplayDigits
        ) || 1
      )
    );

    items.slice(0, limit).forEach(
      (item, index) => {
        const row = listContainer.createDiv(
          "bangumi-dashboard-rank-row"
        );

        row.createDiv({
          text: String(index + 1),
          cls: "bangumi-dashboard-rank-index"
        });

        const content = row.createDiv(
          "bangumi-dashboard-rank-content"
        );

        const titleRow = content.createDiv(
          "bangumi-dashboard-rank-title-row"
        );

        const link = titleRow.createEl("a", {
          text: item.name,
          cls: "internal-link"
        });

        link.dataset.href = item.file.path;
        link.setAttribute("data-type", "file");

        link.onclick = async (event) => {
          event.preventDefault();
          event.stopPropagation();
          const leaf = this.app.workspace.getLeaf(true);
          await leaf.openFile(item.file);
        };

        titleRow.createDiv({
          text: item.preciseScore.toFixed(digits),
          cls: "bangumi-dashboard-score"
        });

        const track = content.createDiv(
          "bangumi-dashboard-bar-track"
        );

        const bar = track.createDiv(
          "bangumi-dashboard-bar"
        );

        bar.style.width =
          item.preciseScore / 10 * 100 + "%";
      }
    );
  }

  createDashboardPreciseRankList(
    container,
    title,
    items,
    limit
  ) {
    const section = container.createDiv(
      "bangumi-dashboard-section"
    );

    section.createEl("h2", {
      text: title
    });

    if (!items.length) {
      section.createEl("p", {
        text: "暂无可显示的精确评分记录。",
        cls: "bangumi-dashboard-empty"
      });
      return;
    }

    const list = section.createDiv(
      "bangumi-dashboard-rank-list"
    );

    this.renderPreciseRankListRows(list, items, limit);
  }

  renderDistributionBars(
    chartContainer,
    items
  ) {
    const ranges = [
      { label: "0–2", min: 0, max: 2.99 },
      { label: "3–4", min: 3, max: 4.99 },
      { label: "5–6", min: 5, max: 6.99 },
      { label: "7–8", min: 7, max: 8.99 },
      { label: "9–10", min: 9, max: 10 }
    ];

    const scoredItems = items.filter(
      (item) => item.personalScore !== null
    );

    if (!items.length) {
      chartContainer.createEl("p", {
        text: "填写“我的评分”后会显示评分分布。",
        cls: "bangumi-dashboard-empty"
      });
      return;
    }

    if (!scoredItems.length) {
      chartContainer.createDiv({
        text: `已收录 ${items.length} 部作品，暂未登记「我的评分」· 在卡片点击 ★ 打分后自动点亮区间分布`,
        cls: "curator-almanac-submeta",
        attr: { style: "margin-bottom:8px;" }
      });
    }

    const chart = chartContainer.createDiv(
      "bangumi-dashboard-distribution"
    );

    ranges.forEach((range) => {
      const count = scoredItems.filter(
        (item) => {
          return item.personalScore >= range.min &&
            item.personalScore <= range.max;
        }
      ).length;

      const row = chart.createDiv(
        "bangumi-dashboard-distribution-row"
      );

      row.createDiv({
        text: range.label,
        cls: "bangumi-dashboard-distribution-label"
      });

      const track = row.createDiv(
        "bangumi-dashboard-distribution-track"
      );

      const bar = track.createDiv(
        "bangumi-dashboard-distribution-bar"
      );

      bar.style.width =
        scoredItems.length > 0 ? count / scoredItems.length * 100 + "%" : "0%";

      row.createDiv({
        text: String(count),
        cls: "bangumi-dashboard-distribution-count"
      });
    });
  }

  createDashboardDistribution(container, items) {
    const section = container.createDiv(
      "bangumi-dashboard-section"
    );

    section.createEl("h2", {
      text: "我的评分分布"
    });

    this.renderDistributionBars(section, items);
  }

  renderWatchStateCards(
    gridContainer,
    items
  ) {
    const states = [
      "已看",
      "在看",
      "想看",
      "抛弃"
    ];

    const counts = {
      "已看": 0,
      "在看": 0,
      "想看": 0,
      "抛弃": 0
    };

    let watchingWatchedEp = 0;
    let watchingTotalEp = 0;
    let planTotalEp = 0;
    let totalEpSum = 0;
    let totalEpCount = 0;

    items.forEach((item) => {
      if (Object.prototype.hasOwnProperty.call(counts, item.state)) {
        counts[item.state] += 1;
      }
      const w = Number(item.watchedEpisodes) || 0;
      const t = Number(item.totalEpisodes) || 0;
      if (t > 0) {
        totalEpSum += t;
        totalEpCount += 1;
      }
      if (item.state === "在看") {
        watchingWatchedEp += w;
        watchingTotalEp += t > 0 ? t : Math.max(w, 12);
      } else if (item.state === "想看") {
        planTotalEp += t > 0 ? t : 12;
      }
    });

    const totalItems = Math.max(1, items.length);

    const grid = gridContainer.createDiv(
      "bangumi-dashboard-state-grid"
    );

    states.forEach((state) => {
      const count = counts[state] || 0;
      const pct = items.length > 0 ? Math.round((count / totalItems) * 100) : 0;

      const card = grid.createDiv(
        `bangumi-dashboard-state-card is-state-${state}`
      );

      const topRow = card.createDiv("bangumi-dashboard-state-head");
      topRow.createSpan({
        text: state,
        cls: "bangumi-dashboard-state-label"
      });
      topRow.createSpan({
        text: `${pct}%`,
        cls: "bangumi-dashboard-state-pct curator-mono"
      });

      card.createDiv({
        text: String(count),
        cls: "bangumi-dashboard-state-value curator-mono"
      });
    });

    // 状态构成光谱条与馆藏推进遥测摘要（使「观看状态概览」信息密度与相邻的「我的评分分布」自然齐平）
    const extraWrap = gridContainer.createDiv("curator-watchstate-extra");
    const spectrumHead = extraWrap.createDiv("curator-watchstate-spectrum-head");
    spectrumHead.createSpan({
      cls: "curator-watchstate-spectrum-title",
      text: "馆藏状态构成光谱"
    });
    const activeRatio = items.length > 0 ? Math.round(((counts["已看"] + counts["在看"]) / totalItems) * 100) : 0;
    spectrumHead.createSpan({
      cls: "curator-watchstate-spectrum-meta curator-mono",
      text: `完结与在看占比 ${activeRatio}%`
    });

    const spectrumBar = extraWrap.createDiv("curator-watchstate-spectrum-bar");
    const segDefs = [
      { key: "已看", cls: "is-completed", label: "已看" },
      { key: "在看", cls: "is-watching", label: "在看" },
      { key: "想看", cls: "is-plan", label: "想看" },
      { key: "抛弃", cls: "is-dropped", label: "抛弃" }
    ];
    segDefs.forEach((seg) => {
      const c = counts[seg.key] || 0;
      if (c <= 0) return;
      const widthPct = ((c / totalItems) * 100).toFixed(2);
      const segEl = spectrumBar.createDiv(`curator-watchstate-seg ${seg.cls}`);
      segEl.style.width = `${widthPct}%`;
      segEl.title = `${seg.label}：${c} 部 (${Math.round((c / totalItems) * 100)}%)`;
    });

    const telemetryGrid = extraWrap.createDiv("curator-watchstate-telemetry-grid");
    const watchingProgressPct =
      watchingTotalEp > 0 ? Math.min(100, Math.round((watchingWatchedEp / watchingTotalEp) * 100)) : 0;
    const planHours = ((planTotalEp * 24) / 60).toFixed(1);
    const avgEp = totalEpCount > 0 ? (totalEpSum / totalEpCount).toFixed(1) : "12.0";

    const teleItems = [
      {
        label: "在看剧集推进度",
        val: counts["在看"] > 0 ? `${watchingProgressPct}% (${watchingWatchedEp}/${watchingTotalEp}话)` : "暂无在看"
      },
      {
        label: "想看储备池预估",
        val: counts["想看"] > 0 ? `${counts["想看"]} 部 · 约 ${planHours}h` : "0 部待看"
      },
      {
        label: "馆藏单部均长",
        val: `${avgEp} 话 / 部`
      }
    ];

    teleItems.forEach((tItem) => {
      const cell = telemetryGrid.createDiv("curator-watchstate-telemetry-cell");
      cell.createDiv({ cls: "curator-watchstate-tele-label", text: tItem.label });
      cell.createDiv({ cls: "curator-watchstate-tele-val curator-mono", text: tItem.val });
    });
  }

  createDashboardWatchState(container, items) {
    const section = container.createDiv(
      "bangumi-dashboard-section"
    );

    section.createEl("h2", {
      text: "观看状态"
    });

    this.renderWatchStateCards(section, items);
  }

  renderProgressStats(container, items) {
    if (!items || items.length === 0) {
      container.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无动画记录。"
      });
      return;
    }

    const stateCounts = {
      "已看": 0,
      "在看": 0,
      "想看": 0,
      "抛弃": 0,
      "未设置": 0
    };
    const stateWatchedEp = {
      "已看": 0,
      "在看": 0,
      "想看": 0,
      "抛弃": 0,
      "未设置": 0
    };
    const statePlannedEp = {
      "已看": 0,
      "在看": 0,
      "想看": 0,
      "抛弃": 0,
      "未设置": 0
    };
    const stateEpSum = {
      "已看": 0,
      "在看": 0,
      "想看": 0,
      "抛弃": 0,
      "未设置": 0
    };
    const stateEpCount = {
      "已看": 0,
      "在看": 0,
      "想看": 0,
      "抛弃": 0,
      "未设置": 0
    };

    let totalWatchedEpisodes = 0;
    let totalPlannedEpisodes = 0;
    let allEpSum = 0;
    let allEpCount = 0;

    for (const item of items) {
      const state = item.state && stateCounts.hasOwnProperty(item.state) ? item.state : "未设置";
      stateCounts[state] = (stateCounts[state] || 0) + 1;

      const watched = Number(item.watchedEpisodes) || 0;
      const total = Number(item.totalEpisodes) || 0;
      totalWatchedEpisodes += watched;
      stateWatchedEp[state] = (stateWatchedEp[state] || 0) + watched;

      const effectiveTotal = total > 0 ? total : (state === "在看" ? Math.max(watched, 12) : 12);
      statePlannedEp[state] = (statePlannedEp[state] || 0) + effectiveTotal;

      if (total > 0) {
        totalPlannedEpisodes += total;
        allEpSum += total;
        allEpCount += 1;
        stateEpSum[state] = (stateEpSum[state] || 0) + total;
        stateEpCount[state] = (stateEpCount[state] || 0) + 1;
      }
    }

    const totalMinutes = totalWatchedEpisodes * 24;
    const hours = (totalMinutes / 60).toFixed(1);
    const days = (totalMinutes / (60 * 24)).toFixed(1);

    const completionRate = items.length > 0
      ? Math.round((stateCounts["已看"] / items.length) * 100)
      : 0;
    const activeRatio = items.length > 0
      ? Math.round(((stateCounts["已看"] + stateCounts["在看"]) / items.length) * 100)
      : 0;
    const allAvgEp = allEpCount > 0 ? (allEpSum / allEpCount).toFixed(1) : "12.0";

    // 1. KPI 概览卡片
    const statGrid = container.createDiv("bangumi-analytics-stat-grid");

    const epCard = statGrid.createDiv("bangumi-analytics-stat-card");
    epCard.createDiv({ cls: "bangumi-analytics-stat-label", text: "累计观看话数" });
    epCard.createDiv({ cls: "bangumi-analytics-stat-value", text: `${totalWatchedEpisodes} 话` });
    if (totalPlannedEpisodes > 0) {
      epCard.createDiv({ cls: "bangumi-analytics-stat-sub", text: `总规划 ${totalPlannedEpisodes} 话` });
    }

    const timeCard = statGrid.createDiv("bangumi-analytics-stat-card");
    timeCard.createDiv({ cls: "bangumi-analytics-stat-label", text: "投入追番时长" });
    timeCard.createDiv({ cls: "bangumi-analytics-stat-value", text: `${hours} 小时` });
    timeCard.createDiv({ cls: "bangumi-analytics-stat-sub", text: `约 ${days} 天 (按24分/话估算)` });

    const stateCard = statGrid.createDiv("bangumi-analytics-stat-card");
    stateCard.createDiv({ cls: "bangumi-analytics-stat-label", text: "观看状态概览" });
    stateCard.createDiv({
      cls: "bangumi-analytics-stat-value",
      text: `${stateCounts["在看"]} 在看 / ${stateCounts["已看"]} 已看`
    });
    stateCard.createDiv({
      cls: "bangumi-analytics-stat-sub",
      text: `${stateCounts["想看"]} 想看 · ${stateCounts["抛弃"]} 抛弃`
    });

    const rateCard = statGrid.createDiv("bangumi-analytics-stat-card");
    rateCard.createDiv({ cls: "bangumi-analytics-stat-label", text: "动画完结率" });
    rateCard.createDiv({ cls: "bangumi-analytics-stat-value", text: `${completionRate}%` });
    rateCard.createDiv({ cls: "bangumi-analytics-stat-sub", text: `已看 ${stateCounts["已看"]} / 所有收藏 ${items.length} 部` });

    // 2. 追番状态分布带（融合观看状态概览可点击色段与联动详情展板）
    const barWrap = container.createDiv("bangumi-stacked-bar-wrap");
    const barHead = barWrap.createDiv("bangumi-stacked-bar-head");
    barHead.createDiv({
      cls: "bangumi-stacked-bar-title",
      text: "追番状态分布带（点击色段或图例切换状态详情）"
    });
    barHead.createDiv({
      cls: "bangumi-stacked-bar-meta curator-mono",
      text: `完结与在看占比 ${activeRatio}% · 所有收藏单部均长 ${allAvgEp} 话/部`
    });

    const stackedBar = barWrap.createDiv("bangumi-stacked-bar is-interactive");
    const legendWrap = barWrap.createDiv("bangumi-stacked-legend is-interactive");
    const linkedStage = barWrap.createDiv("curator-watchstate-linked-stage");

    const statesConfig = [
      { key: "已看", stateCls: "is-state-已看", label: "已看" },
      { key: "在看", stateCls: "is-state-在看", label: "在看" },
      { key: "想看", stateCls: "is-state-想看", label: "想看" },
      { key: "抛弃", stateCls: "is-state-抛弃", label: "抛弃" },
      { key: "未设置", stateCls: "is-state-未设置", label: "未设置" }
    ];

    // 默认选中「已看」，若「已看」为0则选当前占比最高的状态
    if (!this._selectedWatchState || !stateCounts.hasOwnProperty(this._selectedWatchState)) {
      if (stateCounts["已看"] > 0) {
        this._selectedWatchState = "已看";
      } else {
        const sortedStates = Object.keys(stateCounts).sort((a, b) => (stateCounts[b] || 0) - (stateCounts[a] || 0));
        this._selectedWatchState = sortedStates[0] || "已看";
      }
    }

    const segmentEls = new Map();
    const legendEls = new Map();

    const getAvgEpForState = (st) => {
      if ((stateEpCount[st] || 0) > 0) {
        return (stateEpSum[st] / stateEpCount[st]).toFixed(1);
      }
      return (stateCounts[st] || 0) > 0 ? allAvgEp : "0.0";
    };

    const renderLinkedDetail = (stKey, animate = false) => {
      const prevRect = animate ? linkedStage.getBoundingClientRect() : null;
      linkedStage.empty();

      const count = stateCounts[stKey] || 0;
      const pct = items.length > 0 ? ((count / items.length) * 100).toFixed(1) : "0.0";

      const board = linkedStage.createDiv(
        `curator-watchstate-linked-board ${animate ? "is-animating-in" : ""}`
      );

      // 左侧大字状态卡（原「观看状态概览」视觉风格）
      const leftCard = board.createDiv(`bangumi-dashboard-state-card is-state-${stKey} is-linked-hero`);
      const topRow = leftCard.createDiv("bangumi-dashboard-state-head");
      topRow.createSpan({
        text: stKey,
        cls: "bangumi-dashboard-state-label"
      });
      topRow.createSpan({
        text: `占比 ${pct}% · ${count} 部`,
        cls: "bangumi-dashboard-state-pct curator-mono"
      });
      leftCard.createDiv({
        text: `${count} 部`,
        cls: "bangumi-dashboard-state-value curator-mono"
      });

      // 右侧联动双指标展板
      const teleGrid = board.createDiv("curator-watchstate-telemetry-grid is-linked-detail");
      let metrics = [];

      if (stKey === "已看") {
        const wEp = stateWatchedEp["已看"] || 0;
        const wHours = ((wEp * 24) / 60).toFixed(1);
        const avgEp = getAvgEpForState("已看");
        metrics = [
          {
            label: "已看累计总话数",
            val: `${wEp} 话 · 约 ${wHours} 小时`
          },
          {
            label: "已看作品单部均长",
            val: `${avgEp} 话/部`
          }
        ];
      } else if (stKey === "在看") {
        const wEp = stateWatchedEp["在看"] || 0;
        const tEp = statePlannedEp["在看"] || 0;
        const pPct = tEp > 0 ? Math.min(100, Math.round((wEp / tEp) * 100)) : 0;
        const remEp = Math.max(0, tEp - wEp);
        const remHours = ((remEp * 24) / 60).toFixed(1);
        metrics = [
          {
            label: "在看剧集推进度",
            val: `${pPct}% · ${wEp}/${tEp} 话`
          },
          {
            label: "待追完剩余话数",
            val: `${remEp} 话 · 约 ${remHours} 小时`
          }
        ];
      } else if (stKey === "想看") {
        const pEp = statePlannedEp["想看"] || 0;
        const pHours = ((pEp * 24) / 60).toFixed(1);
        const avgEp = getAvgEpForState("想看");
        metrics = [
          {
            label: "想看储备池预估",
            val: `${count} 部 · 约 ${pHours} 小时`
          },
          {
            label: "想看作品单部均长",
            val: `${avgEp} 话/部`
          }
        ];
      } else {
        const wEp = stateWatchedEp[stKey] || 0;
        const wHours = ((wEp * 24) / 60).toFixed(1);
        metrics = [
          {
            label: `${stKey}已记录观看总话数`,
            val: `${wEp} 话 · 约 ${wHours} 小时`
          },
          {
            label: "占所有收藏比例",
            val: `${pct}%（${count} / ${items.length} 部）`
          }
        ];
      }

      metrics.forEach((m) => {
        const cell = teleGrid.createDiv("curator-watchstate-telemetry-cell");
        cell.createDiv({ cls: "curator-watchstate-tele-label", text: m.label });
        cell.createDiv({ cls: "curator-watchstate-tele-val curator-mono", text: m.val });
      });

      if (animate && prevRect && prevRect.height > 0) {
        const nextRect = linkedStage.getBoundingClientRect();
        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dy) > 1 && typeof board.animate === "function") {
          board.animate(
            [
              { transform: `translateY(${dy}px) scale(0.985)`, opacity: 0.35 },
              { transform: "translateY(0) scale(1)", opacity: 1 }
            ],
            { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
          );
        }
      }
    };

    const selectWatchState = (stKey, animate = true) => {
      this._selectedWatchState = stKey;
      segmentEls.forEach((el, k) => {
        el.toggleClass("is-selected", k === stKey);
      });
      legendEls.forEach((el, k) => {
        el.toggleClass("is-selected", k === stKey);
      });
      renderLinkedDetail(stKey, animate);
    };

    statesConfig.forEach((cfg) => {
      const count = stateCounts[cfg.key] || 0;
      const pct = ((count / items.length) * 100).toFixed(1);

      if (count > 0) {
        const seg = stackedBar.createDiv(`bangumi-stacked-segment is-interactive ${cfg.stateCls}`);
        seg.dataset.stateKey = cfg.key;
        seg.style.width = `${pct}%`;
        seg.title = `点击查看「${cfg.label}」状态详情：${count} 部 (${pct}%)`;
        seg.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          selectWatchState(cfg.key, true);
        };
        segmentEls.set(cfg.key, seg);
      }

      // 4个核心状态常驻图例，未设置仅在有数据时显示
      if (count > 0 || cfg.key !== "未设置") {
        const itemEl = legendWrap.createDiv("bangumi-stacked-legend-item is-interactive");
        itemEl.dataset.stateKey = cfg.key;
        itemEl.createSpan(`bangumi-legend-dot ${cfg.stateCls}`);
        itemEl.createSpan({ text: `${cfg.label} ${count} 部 (${pct}%)` });
        itemEl.title = `点击查看「${cfg.label}」联动详情`;
        itemEl.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          selectWatchState(cfg.key, true);
        };
        legendEls.set(cfg.key, itemEl);
      }
    });

    selectWatchState(this._selectedWatchState, false);
  }

  renderYearStats(container, items) {
    return seasonalRadarService.renderYearSeasonAlmanacModule(this, container, items);
  }

  renderScoreDelta(container, items) {
    if (!items || items.length === 0) {
      container.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无动画记录。"
      });
      return;
    }

    const compared = [];
    for (const item of items) {
      if (item.personalScore !== null) {
        const bgm = item.preciseScore !== null
          ? item.preciseScore
          : (item.publicScore !== null && item.publicScore !== undefined ? item.publicScore : item.bangumiScore);
        if (bgm !== null) {
          const delta = Number((item.personalScore - bgm).toFixed(2));
          compared.push({
            item,
            personal: item.personalScore,
            bgm,
            delta
          });
        }
      }
    }

    if (compared.length === 0) {
      container.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无可对比的动画记录（需同时填写“我的评分”并同步“BGM 评分”）。"
      });
      return;
    }

    const totalPersonal = compared.reduce((acc, c) => acc + c.personal, 0);
    const totalBgm = compared.reduce((acc, c) => acc + c.bgm, 0);
    const avgPersonal = Number((totalPersonal / compared.length).toFixed(2));
    const avgBgm = Number((totalBgm / compared.length).toFixed(2));
    const avgDelta = Number((avgPersonal - avgBgm).toFixed(2));

    let deltaDesc = "";
    let deltaBadgeClass = "is-balanced";
    if (avgDelta >= 0.5) {
      deltaDesc = "宽容偏爱型：对作品包容度高，显著高于大众评分基准。";
      deltaBadgeClass = "is-generous";
    } else if (avgDelta > 0.1) {
      deltaDesc = "略高于大众：整体评价普遍略高于 Bangumi 大众基准。";
      deltaBadgeClass = "is-generous";
    } else if (avgDelta >= -0.1) {
      deltaDesc = "口碑严密契合：个人审美偏好与 Bangumi 大众评分基准高度一致。";
      deltaBadgeClass = "is-balanced";
    } else if (avgDelta > -0.5) {
      deltaDesc = "略严于大众：评分较为克制审慎，略低于大众均分。";
      deltaBadgeClass = "is-strict";
    } else {
      deltaDesc = "严格理性型：标准严苛，去滤镜直击核心，明显低于大众评分。";
      deltaBadgeClass = "is-strict";
    }

    // 1. KPI 概览卡片
    const summaryCard = container.createDiv("bangumi-score-delta-summary");
    const summaryTop = summaryCard.createDiv("bangumi-delta-summary-top");

    const statBox1 = summaryTop.createDiv("bangumi-delta-stat-box");
    statBox1.createDiv({ cls: "bangumi-delta-stat-label", text: "已对比动画数" });
    statBox1.createDiv({ cls: "bangumi-delta-stat-val", text: `${compared.length} 部` });

    const statBox2 = summaryTop.createDiv("bangumi-delta-stat-box");
    statBox2.createDiv({ cls: "bangumi-delta-stat-label", text: "个人对比均分" });
    statBox2.createDiv({ cls: "bangumi-delta-stat-val", text: avgPersonal.toFixed(1) });

    const statBox3 = summaryTop.createDiv("bangumi-delta-stat-box");
    statBox3.createDiv({ cls: "bangumi-delta-stat-label", text: "BGM 对比均分" });
    statBox3.createDiv({ cls: "bangumi-delta-stat-val", text: avgBgm.toFixed(1) });

    const statBox4 = summaryTop.createDiv("bangumi-delta-stat-box");
    statBox4.createDiv({ cls: "bangumi-delta-stat-label", text: "平均评分差值 (Δ)" });
    const deltaStr = avgDelta > 0 ? `+${avgDelta.toFixed(2)}` : avgDelta.toFixed(2);
    statBox4.createDiv({ cls: "bangumi-delta-stat-val mod-accent", text: deltaStr });

    const summaryBottom = summaryCard.createDiv("bangumi-delta-summary-bottom");
    summaryBottom.createDiv({
      cls: `bangumi-delta-trait-badge ${deltaBadgeClass}`,
      text: deltaDesc
    });

    // 2. 偏爱榜 TOP 5 & 严苛榜 TOP 5
    const listsWrap = container.createDiv("bangumi-delta-lists-wrap");

    const favored = compared
      .filter((c) => c.delta > 0)
      .sort((a, b) => b.delta - a.delta || b.personal - a.personal)
      .slice(0, 5);

    const critical = compared
      .filter((c) => c.delta < 0)
      .sort((a, b) => a.delta - b.delta || a.personal - b.personal)
      .slice(0, 5);

    const renderDeltaList = (targetContainer, title, listItems, isFavored) => {
      const panel = targetContainer.createDiv("bangumi-delta-panel");
      panel.createDiv({
        cls: "bangumi-delta-panel-title",
        text: title
      });

      if (listItems.length === 0) {
        panel.createDiv({
          cls: "bangumi-dashboard-empty",
          text: isFavored ? "暂无个人评分显著高于大众的作品。" : "暂无个人评分显著低于大众的作品。"
        });
        return;
      }

      const listEl = panel.createDiv("bangumi-delta-list");
      listItems.forEach((c, idx) => {
        const row = listEl.createDiv("bangumi-delta-row");
        this.bindAnimeItemQuickInteractions(row, c.item);

        row.createDiv({
          cls: "bangumi-delta-index",
          text: String(idx + 1)
        });

        const nameCol = row.createDiv("bangumi-delta-name-col");
        const link = nameCol.createEl("a", {
          cls: "internal-link",
          text: c.item.name
        });
        link.title = c.item.name;
        link.onclick = async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (c.item.file) {
            const leaf = this.app.workspace.getLeaf(true);
            await leaf.openFile(c.item.file);
          }
        };

        const scoreCol = row.createDiv("bangumi-delta-score-col");
        scoreCol.createSpan({
          cls: "bangumi-delta-personal-score",
          text: `我: ${c.personal.toFixed(1)}`
        });
        scoreCol.createSpan({
          cls: "bangumi-delta-bgm-score",
          text: `BGM: ${c.bgm.toFixed(1)}`
        });

        const badgeClass = isFavored ? "is-plus" : "is-minus";
        const deltaText = c.delta > 0 ? `+${c.delta.toFixed(1)}` : `${c.delta.toFixed(1)}`;
        row.createDiv({
          cls: `bangumi-delta-pill ${badgeClass}`,
          text: `Δ ${deltaText}`
        });
      });
    };

    renderDeltaList(listsWrap, "个人最偏爱作品 (我评高于大众 TOP 5)", favored, true);
    renderDeltaList(listsWrap, "个人最严苛作品 (我评低于大众 TOP 5)", critical, false);
  }

  renderStudioStats(container, items) {
    container.empty();
    if (!items || items.length === 0) {
      container.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无动画记录。"
      });
      return;
    }

    if (!this.__studioTypeExpandState) {
      this.__studioTypeExpandState = {
        expandedStudios: new Set(),
        expandedTypes: new Set()
      };
    }
    const expandState = this.__studioTypeExpandState;

    const studioMap = new Map();
    const typeItemsMap = {
      "原创": [],
      "漫画改": [],
      "轻小说改": [],
      "游戏改": [],
      "其他": []
    };

    for (const item of items) {
      // 制作公司
      if (item.studio) {
        const rawStudios = String(item.studio)
          .split(/[,;\/、&]+/)
          .map((s) => s.trim())
          .filter((s) => s && !/^(未知|无|暂无|-)$/i.test(s));

        for (const st of rawStudios) {
          if (!studioMap.has(st)) {
            studioMap.set(st, { count: 0, personalScores: [], bgmScores: [], items: [] });
          }
          const data = studioMap.get(st);
          data.count++;
          data.items.push(item);
          if (item.personalScore !== null) {
            data.personalScores.push(item.personalScore);
          }
          if (item.bangumiScore !== null) {
            data.bgmScores.push(item.bangumiScore);
          } else if (item.preciseScore !== null) {
            data.bgmScores.push(item.preciseScore);
          }
        }
      }

      // 改编类型
      const t = String(item.animeType || "").trim();
      if (/原创/i.test(t)) {
        typeItemsMap["原创"].push(item);
      } else if (/漫/i.test(t)) {
        typeItemsMap["漫画改"].push(item);
      } else if (/小|轻/i.test(t)) {
        typeItemsMap["轻小说改"].push(item);
      } else if (/游/i.test(t)) {
        typeItemsMap["游戏改"].push(item);
      } else if (t) {
        typeItemsMap["其他"].push(item);
      }
    }

    // 渲染按年份从早到晚（较前年份 -> 较后年份）排列的作品时间树抽屉
    const renderChronologyTreeDrawer = (hostEl, labelTitle, groupItems) => {
      const drawer = hostEl.createDiv("curator-chronology-tree-drawer");
      const yearBuckets = new Map();

      groupItems.forEach((it) => {
        const ym = String(it.year || "").match(/\b(19\d\d|20\d\d)\b/);
        const yKey = ym ? ym[1] : "未知年份";
        if (!yearBuckets.has(yKey)) {
          yearBuckets.set(yKey, []);
        }
        yearBuckets.get(yKey).push(it);
      });

      const sortedYearKeys = Array.from(yearBuckets.keys()).sort((a, b) => {
        const na = /^\d{4}$/.test(a) ? Number(a) : 9999;
        const nb = /^\d{4}$/.test(b) ? Number(b) : 9999;
        return na - nb; // 较前年份 -> 较后年份
      });

      const head = drawer.createDiv("curator-chrono-header");
      head.createSpan({
        text: `「${labelTitle}」收录作品时间线（共 ${groupItems.length} 部 · 按早到晚排列）`
      });
      head.createSpan({
        cls: "curator-mono",
        text: "点击作品直达笔记"
      });

      const timeline = drawer.createDiv("curator-chrono-timeline");
      sortedYearKeys.forEach((yKey) => {
        const works = yearBuckets.get(yKey) || [];
        works.sort((a, b) => {
          const sa = String(a.season || "");
          const sb = String(b.season || "");
          if (sa !== sb) return sa.localeCompare(sb, "zh-CN");
          return String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
        });

        const yRow = timeline.createDiv("curator-chrono-year-group");
        yRow.createDiv({
          cls: "curator-chrono-year-node curator-mono",
          text: /^\d{4}$/.test(yKey) ? `${yKey}年` : yKey
        });

        const worksWrap = yRow.createDiv("curator-chrono-works-list");
        works.forEach((w) => {
          const chip = worksWrap.createEl("a", {
            cls: "curator-chrono-work-chip",
            href: "#"
          });
          chip.createSpan({
            cls: "curator-chrono-work-title",
            text: `《${w.name || "未命名"}》`
          });
          const sc = w.personalScore ?? w.preciseScore ?? w.publicScore ?? w.bangumiScore;
          if (sc !== null && sc !== undefined && Number.isFinite(Number(sc))) {
            chip.createSpan({
              cls: "curator-chrono-work-score curator-mono",
              text: w.personalScore !== null ? `★${Number(w.personalScore).toFixed(1)}` : `BGM ${Number(sc).toFixed(1)}`
            });
          }
          chip.title = `${w.name}\n年份季度：${w.year || "未知"} ${w.season || ""}\n状态：${w.state || "未设置"}\n点击打开本地动画笔记`;
          chip.onclick = async (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (w.file) {
              const leaf = this.app.workspace.getLeaf(true);
              await leaf.openFile(w.file);
            }
          };
        });
      });
    };

    const wrap = container.createDiv("bangumi-studio-type-wrap");

    // 1. 制作公司榜单
    const studioSection = wrap.createDiv("bangumi-studio-section");
    studioSection.createDiv({
      cls: "bangumi-analytics-sub-title",
      text: "动画制作公司收录排行 (TOP 8 · 点击部数展开时间树)"
    });

    const sortedStudios = Array.from(studioMap.entries())
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "zh-CN"))
      .slice(0, 8);

    if (sortedStudios.length > 0) {
      const studioList = studioSection.createDiv("bangumi-studio-list");
      sortedStudios.forEach(([studioName, data], idx) => {
        const isExpanded = expandState.expandedStudios.has(studioName);
        const itemWrap = studioList.createDiv("curator-studio-item-wrap");
        const row = itemWrap.createDiv("bangumi-studio-row");

        row.createDiv({
          cls: "bangumi-studio-rank",
          text: String(idx + 1)
        });

        const nameSpan = row.createDiv({
          cls: "bangumi-studio-name",
          text: studioName
        });
        nameSpan.title = studioName;

        const countBtn = row.createEl("button", {
          cls: `curator-studio-count-btn curator-mono ${isExpanded ? "is-expanded" : ""}`,
          text: `${data.count} 部 ${isExpanded ? "▴" : "▾"}`
        });
        countBtn.title = `点击${isExpanded ? "收起" : "展开"}「${studioName}」收录的 ${data.count} 部作品年份时间树`;
        countBtn.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (expandState.expandedStudios.has(studioName)) {
            expandState.expandedStudios.delete(studioName);
          } else {
            expandState.expandedStudios.add(studioName);
          }
          this.renderStudioStats(container, items);
        };

        if (data.personalScores.length > 0) {
          const avg = (data.personalScores.reduce((a, b) => a + b, 0) / data.personalScores.length).toFixed(1);
          row.createDiv({
            cls: "bangumi-studio-score-badge",
            text: `均分 ${avg}`
          });
        }

        if (isExpanded && data.items.length > 0) {
          renderChronologyTreeDrawer(itemWrap, studioName, data.items);
        }
      });
    } else {
      studioSection.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无制作公司信息（笔记中未填写“制作公司”）。"
      });
    }

    // 2. 改编类型分布
    const typeSection = wrap.createDiv("bangumi-type-section");
    typeSection.createDiv({
      cls: "bangumi-analytics-sub-title",
      text: "原作改编类型分布 (点击部数展开时间树)"
    });

    const totalTyped = Object.values(typeItemsMap).reduce((acc, arr) => acc + arr.length, 0);

    if (totalTyped > 0) {
      const typeList = typeSection.createDiv("bangumi-type-list");
      const typeKeys = ["原创", "漫画改", "轻小说改", "游戏改", "其他"];
      const typeClsMap = {
        "原创": "is-type-original",
        "漫画改": "is-type-manga",
        "轻小说改": "is-type-novel",
        "游戏改": "is-type-game",
        "其他": "is-type-other"
      };

      typeKeys.forEach((key) => {
        const groupItems = typeItemsMap[key] || [];
        const count = groupItems.length;
        const pct = Math.round((count / totalTyped) * 100);
        const isExpanded = expandState.expandedTypes.has(key);

        const itemWrap = typeList.createDiv("curator-type-item-wrap");
        const row = itemWrap.createDiv("bangumi-type-row");
        row.createDiv({
          cls: "bangumi-type-label",
          text: key
        });

        const track = row.createDiv("bangumi-type-track");
        const bar = track.createDiv(`bangumi-type-bar ${typeClsMap[key] || "is-type-other"}`);
        bar.style.width = `${pct}%`;

        const countBtn = row.createEl("button", {
          cls: `curator-studio-count-btn curator-mono ${isExpanded ? "is-expanded" : ""}`,
          text: `${count} 部 (${pct}%) ${count > 0 ? (isExpanded ? "▴" : "▾") : ""}`
        });
        countBtn.disabled = count === 0;
        if (count > 0) {
          countBtn.title = `点击${isExpanded ? "收起" : "展开"}「${key}」收录的 ${count} 部作品年份时间树`;
          countBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (expandState.expandedTypes.has(key)) {
              expandState.expandedTypes.delete(key);
            } else {
              expandState.expandedTypes.add(key);
            }
            this.renderStudioStats(container, items);
          };
        }

        if (isExpanded && count > 0) {
          renderChronologyTreeDrawer(itemWrap, key, groupItems);
        }
      });
    } else {
      typeSection.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无改编类型信息（笔记中未填写“改编类型”）。"
      });
    }
  }

  getCoverResourceUrl(coverPath, sourcePath = "") {
    if (!coverPath) {
      return "";
    }

    let cleanPath = String(coverPath)
      .trim()
      .replace(/^!\[\[|\]\]$/g, "")
      .replace(/^\[\[|\]\]$/g, "");

    if (!cleanPath || cleanPath === "未知" || cleanPath === "无" || cleanPath === "未设置") {
      return "";
    }

    if (/^(?:https?:|data:|blob:|app:)/i.test(cleanPath)) {
      return cleanPath;
    }

    cleanPath = cleanPath.replace(/^\/+/, "");

    let tFile = null;
    if (this.app && this.app.vault && typeof this.app.vault.getAbstractFileByPath === "function") {
      tFile = this.app.vault.getAbstractFileByPath(cleanPath);
    }
    if (!tFile && this.app && this.app.metadataCache && typeof this.app.metadataCache.getFirstLinkpathDest === "function") {
      tFile = this.app.metadataCache.getFirstLinkpathDest(cleanPath, sourcePath || "");
    }

    if (tFile && this.app && this.app.vault && typeof this.app.vault.getResourcePath === "function") {
      return this.app.vault.getResourcePath(tFile);
    }

    if (
      this.app &&
      this.app.vault &&
      this.app.vault.adapter &&
      typeof this.app.vault.adapter.getResourcePath === "function"
    ) {
      try {
        return this.app.vault.adapter.getResourcePath(cleanPath);
      } catch (e) {
        // ignore
      }
    }

    return cleanPath;
  }

  filterCustomQueryItems(items, config) {
    if (!Array.isArray(items) || !config) {
      return [];
    }

    const rawTagQuery = String(config.tag || "").trim();
    const requiredTags = rawTagQuery
      ? rawTagQuery
          .split(/[,，;；\s]+/)
          .map((t) => t.replace(/^#/, "").trim().toLowerCase())
          .filter(Boolean)
      : [];
    const targetStatus = String(config.watchStatus || "").trim();
    const minMyScore = Number(config.minMyScore) || 0;
    const minBgmScore = Number(config.minBgmScore) || 0;
    const targetYear = String(config.year || "").trim();
    const targetSeason = String(config.season || "").trim();
    const normalizeSeasonKey = (val) =>
      String(val || "")
        .trim()
        .replace(/^0(\d月)/, "$1");

    return items.filter((item) => {
      if (requiredTags.length > 0) {
        const matchedAll = requiredTags.every((req) => noteUtils.matchesTagOrMetaQuery(item, req));
        if (!matchedAll) {
          return false;
        }
      }

      if (targetStatus && targetStatus !== "all" && targetStatus !== "全部") {
        if (item.state !== targetStatus) {
          return false;
        }
      }

      if (minMyScore > 0) {
        if (item.personalScore === null || item.personalScore < minMyScore) {
          return false;
        }
      }

      if (minBgmScore > 0) {
        const score = item.preciseScore !== null
          ? item.preciseScore
          : (item.publicScore !== null && item.publicScore !== undefined ? item.publicScore : item.bangumiScore);
        if (score === null || score < minBgmScore) {
          return false;
        }
      }

      if (targetYear) {
        if (!item.year || !String(item.year).includes(targetYear)) {
          return false;
        }
      }

      if (targetSeason) {
        const normItemSeason = normalizeSeasonKey(item.season);
        const normTargetSeason = normalizeSeasonKey(targetSeason);
        if (!normItemSeason || !normItemSeason.includes(normTargetSeason)) {
          return false;
        }
      }

      return true;
    });
  }

  collectVaultGenreTagCloud(items, maxTags = 28) {
    const counts = new Map();
    const displayMap = new Map();
    for (const it of Array.isArray(items) ? items : []) {
      if (!it) continue;
      const raw = String(it.tags || "");
      const tokens = raw.split(/[,;\s#\[\]"']+/).map((t) => t.trim()).filter(Boolean);
      const seenInNote = new Set();
      for (const tk of tokens) {
        const lower = tk.toLowerCase();
        if (lower === "bangumi") continue;
        if (seenInNote.has(lower)) continue;
        seenInNote.add(lower);
        counts.set(lower, (counts.get(lower) || 0) + 1);
        if (!displayMap.has(lower)) displayMap.set(lower, tk);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
      .slice(0, maxTags)
      .map(([lower, count]) => ({ tag: displayMap.get(lower) || lower, count }));
  }

  async backfillExistingAnimeTagsFromBangumi(options = {}) {
    if (this._isBackfillingBangumiTags) {
      new Notice("正在从 Bangumi 补全番剧标签，请稍候...");
      return { updated: 0, skipped: 0, total: 0 };
    }
    this._isBackfillingBangumiTags = true;
    const onlyMissing = options.onlyMissing !== false;
    const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

    try {
      const files = this.app.vault.getMarkdownFiles().filter((f) => this.isTargetNote(f));
      const targets = [];

      for (const file of files) {
        const content = await this.app.vault.read(file);
        const parsed = parseFrontmatter(content);
        if (!parsed || !parsed.fields) continue;
        const rawTags = cleanValue(parsed.fields.tags || "");
        if (!rawTags.toLowerCase().includes("bangumi") && !parsed.fields["BGM链接"]) continue;
        const bgmLink = cleanValue(parsed.fields["BGM链接"] || "");
        const subjectId = bangumiApi.getSubjectId(bgmLink);
        if (!subjectId) continue;

        const existingTokens = rawTags
          .split(/[,;\s#\[\]"']+/)
          .map((t) => t.trim())
          .filter((t) => t && t.toLowerCase() !== "bangumi");

        if (onlyMissing && existingTokens.length >= 2) {
          continue;
        }
        targets.push({ file, subjectId, existingTokens });
      }

      if (targets.length === 0) {
        new Notice("所有番剧卡片均已包含题材标签，无需重复补全。");
        return { updated: 0, skipped: files.length, total: files.length, targetsCount: 0 };
      }

      new Notice(`开始为 ${targets.length} 篇番剧卡片从 Bangumi 补全题材标签（不会改动您的评分与手札）...`, 5000);
      const uniqueIds = Array.from(new Set(targets.map((t) => t.subjectId)));
      const tagResults = await bangumiApi.getSubjectTagsBatch(uniqueIds, {
        concurrency: 4,
        delayMs: 130,
        onProgress: (prog) => {
          if (onProgress) {
            onProgress(prog);
          }
        }
      });

      let updated = 0;
      const cacheObj = this.loadSubjectTagsCache();
      for (const entry of targets) {
        const fetched = tagResults.get(entry.subjectId);
        if (!fetched || (!fetched.tags.length && !fetched.date)) continue;
        cacheObj[String(entry.subjectId)] = {
          tags: Array.from(new Set(fetched.tags || [])),
          date: String(fetched.date || ""),
          updatedAt: Date.now()
        };
        try {
          const latestContent = await this.app.vault.read(entry.file);
          let nextContent = latestContent;
          if (fetched.tags && fetched.tags.length > 0) {
            const merged = Array.from(new Set(["bangumi", ...entry.existingTokens, ...fetched.tags]));
            nextContent = updateFrontmatterField(nextContent, "tags", merged);
          }
          const parsedNow = parseFrontmatter(nextContent);
          if (parsedNow && parsedNow.fields && fetched.date) {
            const curYear = cleanValue(parsedNow.fields["开播年份"] || "");
            const curSeason = cleanValue(parsedNow.fields["开播季度"] || "");
            if (!curYear || !curSeason || curSeason === "未知季度") {
              const info = noteManager.getSeasonInfo(fetched.date);
              if (!curYear && info.year) {
                nextContent = updateFrontmatterField(nextContent, "开播年份", info.year);
              }
              if ((!curSeason || curSeason === "未知季度") && info.season && info.season !== "未知季度") {
                nextContent = updateFrontmatterField(nextContent, "开播季度", info.season);
              }
            }
          }
          if (nextContent !== latestContent) {
            await this.modifyNoteSafely(entry.file, nextContent);
            updated += 1;
          }
        } catch (err) {
          console.error("[Bangumi Manager] 补全标签写入失败:", entry.file?.path, err);
        }
      }
      this.saveSubjectTagsCache();

      if (updated > 0) {
        await this.refreshOpenDashboardViews().catch(() => {});
        await this.refreshScoreDashboard(false).catch(() => {});
      }
      new Notice(`标签补全完成：已为 ${updated} 篇番剧笔记写入题材标签（如百合、原创、日常等）。`, 6500);
      return { updated, total: targets.length, targetsCount: targets.length };
    } finally {
      this._isBackfillingBangumiTags = false;
    }
  }

  sortCustomQueryItems(items, sortBy = "myScore_desc") {
    const list = [...items];

    switch (sortBy) {
      case "bgmScore_desc":
        list.sort((a, b) => {
          const scoreA = a.preciseScore !== null ? a.preciseScore : (a.bangumiScore !== null ? a.bangumiScore : -1);
          const scoreB = b.preciseScore !== null ? b.preciseScore : (b.bangumiScore !== null ? b.bangumiScore : -1);
          if (scoreB !== scoreA) {
            return scoreB - scoreA;
          }
          return a.name.localeCompare(b.name, "zh-CN");
        });
        break;

      case "year_desc":
        list.sort((a, b) => {
          const yearA = parseInt(a.year, 10) || 0;
          const yearB = parseInt(b.year, 10) || 0;
          if (yearB !== yearA) {
            return yearB - yearA;
          }
          const seasonA = String(a.season || "");
          const seasonB = String(b.season || "");
          if (seasonB !== seasonA) {
            return seasonB.localeCompare(seasonA, "zh-CN");
          }
          return a.name.localeCompare(b.name, "zh-CN");
        });
        break;

      case "title_asc":
        list.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
        break;

      case "myScore_desc":
      default:
        list.sort((a, b) => {
          const scoreA = a.personalScore !== null ? a.personalScore : -1;
          const scoreB = b.personalScore !== null ? b.personalScore : -1;
          if (scoreB !== scoreA) {
            return scoreB - scoreA;
          }
          return a.name.localeCompare(b.name, "zh-CN");
        });
        break;
    }

    return list;
  }

  bindAnimeItemQuickInteractions(targetEl, item) {
    if (!targetEl || !item) return;
    const openRelations = async () => {
      const allItems = await this.collectDashboardItems().catch(() => []);
      multiHallArchiveService.openMagicWandRelationModal(
        this,
        {
          type: "anime",
          name: item.name,
          title: item.name,
          jpName: item.japaneseName || item.jpName || "",
          subjectId: item.subjectId || "",
          studio: item.studio || "",
          file: item.file || null
        },
        allItems
      );
    };
    if (multiHallArchiveService && typeof multiHallArchiveService.bindMagicWandLongPress === "function") {
      multiHallArchiveService.bindMagicWandLongPress(targetEl, openRelations);
    }
    targetEl.addEventListener("contextmenu", (e) => {
      if (e.target && e.target.closest && e.target.closest("input, textarea, select")) return;
      e.preventDefault();
      e.stopPropagation();
      const menu = new Menu();
      menu.addItem((mi) =>
        mi.setTitle("查看关联收藏").setIcon("sparkles").onClick(() => {
          openRelations();
        })
      );
      menu.addItem((mi) =>
        mi.setTitle("打开观片手札").setIcon("message-square").onClick(() => {
          reviewStudioService.openAnimeReviewStudioModal(this, item);
        })
      );
      if (item.file && !item.isSamplePreviewItem) {
        menu.addItem((mi) =>
          mi.setTitle("编辑动画资料…").setIcon("pencil").onClick(() => {
            this.openEditAnimeMetadataModal(item);
          })
        );
      }
      if (item.file) {
        menu.addItem((mi) =>
          mi.setTitle("打开动画笔记").setIcon("file-text").onClick(async () => {
            const leaf = this.app.workspace.getLeaf(true);
            await leaf.openFile(item.file);
          })
        );
      }
      menu.showAtMouseEvent(e);
    });
  }

  renderCustomGrid(container, items, config) {
    if (!items.length) {
      container.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无符合筛选条件的动画记录。"
      });
      return;
    }

    const grid = container.createDiv("bangumi-dashboard-custom-grid");

    for (const item of items) {
      const card = grid.createDiv("bangumi-grid-card");
      card.dataset.filePath = item.file?.path || item.filePath || "";
      this.bindAnimeItemQuickInteractions(card, item);

      card.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (item.file) {
          const leaf = this.app.workspace.getLeaf(true);
          await leaf.openFile(item.file);
        } else if (item.isSamplePreviewItem) {
          new Notice("当前为示例样片预览，收录真实动画后点击卡片即可直达本地笔记。", 2800);
        }
      };

      const posterWrap = card.createDiv("bangumi-grid-poster-wrap");

      // 1. 观看状态徽章（点击弹出菜单直接切换状态）
      const currentState = item.state || "未设置";
      const stateBadge = posterWrap.createDiv({
        cls: `bangumi-grid-state-badge is-${currentState} is-interactive`,
        text: currentState
      });
      stateBadge.title = "点击快速切换观看状态";
      stateBadge.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openStateMenu(e, item);
      };

      // 2. 评分徽章（点击弹出打分菜单）
      let scoreBadgeText = "";
      if (item.personalScore !== null) {
        scoreBadgeText = `★ ${item.personalScore.toFixed(1)}`;
      } else if (item.bangumiScore !== null) {
        scoreBadgeText = `BGM ${item.bangumiScore.toFixed(1)}`;
      } else if (item.preciseScore !== null) {
        scoreBadgeText = `BGM ${item.preciseScore.toFixed(1)}`;
      } else {
        scoreBadgeText = "★ 评分";
      }

      const scoreBadge = posterWrap.createDiv({
        cls: "bangumi-grid-score-badge is-interactive",
        text: scoreBadgeText
      });
      scoreBadge.title = "点击快速打分 / 修改个人评分";
      scoreBadge.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openScoreMenu(e, item);
      };

      // 封面海报
      const coverUrl = this.getCoverResourceUrl(item.cover, item.file?.path || "");
      if (coverUrl) {
        const img = posterWrap.createEl("img", {
          cls: "bangumi-grid-poster"
        });
        img.alt = item.name;
        img.loading = "lazy";
        img.src = coverUrl;

        img.onerror = () => {
          img.remove();
          this.renderPosterPlaceholder(posterWrap, item);
        };
      } else {
        this.renderPosterPlaceholder(posterWrap, item);
      }

      // 3. 追番轻量微操作条（方案 A：微操作条常驻海报底部，[-1]、话数点击、[+1]）
      const epBar = posterWrap.createDiv("bangumi-grid-ep-bar");

      const btnDec = epBar.createEl("button", {
        cls: "bangumi-grid-ep-btn is-dec",
        text: "−"
      });
      btnDec.title = "已看集数 -1";
      btnDec.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        if (current > 0) {
          const next = current - 1;
          await this.quickUpdateAnimeNote(item, { watchedEpisodes: next });
          new Notice(`《${item.name}》已看集数调整为：${next} 话`);
        }
      };

      const watched = item.watchedEpisodes !== null && item.watchedEpisodes !== undefined ? Number(item.watchedEpisodes) : 0;
      const totalNum = Number(item.totalEpisodes);
      const epLabelText = totalNum > 0 ? `${watched}/${totalNum}话` : `${watched}话`;

      const epLabel = epBar.createDiv({
        cls: "bangumi-grid-ep-label",
        text: epLabelText
      });
      epLabel.title = "点击直接输入观看集数";
      epLabel.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        new SetEpisodesModal(this.app, this, item).open();
      };

      const btnInc = epBar.createEl("button", {
        cls: "bangumi-grid-ep-btn is-inc",
        text: "+"
      });
      btnInc.title = "已看集数 +1";
      btnInc.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        const next = current + 1;
        const updates = { watchedEpisodes: next };
        let msg = `《${item.name}》已看集数递增至：${next} 话`;
        await this.quickUpdateAnimeNote(item, updates);
        new Notice(msg);
      };

      const btnTrend = epBar.createEl("button", {
        cls: "bangumi-grid-ep-btn is-trend"
      });
      btnTrend.appendChild(v07Core.icon("trend", 13));
      btnTrend.title = "查看 Netaba 播出期间评分趋势与个人评分对比";
      btnTrend.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!item.subjectId) {
          new Notice("该动画未关联有效的 Bangumi 编号，无法获取 Netaba 趋势。");
          return;
        }
        new NetabaTrendModal(this.app, this, item).open();
      };

      // 4. 信息区
      const info = card.createDiv("bangumi-grid-info");
      const title = info.createDiv({
        cls: "bangumi-grid-title",
        text: item.name
      });
      title.title = item.name;

      const metaParts = [];
      if (item.year) metaParts.push(item.year);
      if (item.season) metaParts.push(item.season);

      info.createDiv({
        cls: "bangumi-grid-meta",
        text: metaParts.join(" · ") || " "
      });

      // 本地视频追番深度联动
      if (isDesktopNodeAvailable()) {
        const localResult = localMediaIndexService.resolveAnimeLocalMedia(this, item);
        if (localResult && !localResult.error && localResult.fileCount > 0) {
          const localBar = info.createDiv("bangumi-grid-local-bar");
          const capsule = localBar.createSpan({
            cls: `bangumi-local-capsule ${localResult.newCount > 0 ? "has-new" : "is-synced"}`,
            text: localResult.newCount > 0
              ? `本地 +${localResult.newCount}话`
              : `本地 ${localResult.fileCount}话`
          });
          const openTargetDir = (item.downloadPath && item.downloadPath !== "\u65E0")
            ? item.downloadPath
            : (localResult.folders?.[0]?.path || "");
          capsule.title = `本地视频共 ${localResult.fileCount} 话${openTargetDir ? `（路径：${openTargetDir}）` : ""}。点击管理或打开文件夹。`;
          capsule.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (openTargetDir) await openLocalPathSafely(openTargetDir);
            else await this.openLocalMediaLinkerModal(item);
          };

          if (localResult.nextEpisodeFile) {
            const nextEpNum = localResult.nextEpisodeNumber || (Number(item.watchedEpisodes || 0) + 1);
            const playBtn = localBar.createEl("button", {
              cls: "bangumi-local-action-btn is-play",
              text: `播放第${nextEpNum}话`
            });
            playBtn.title = `调用系统默认播放器打开第 ${nextEpNum} 话`;
            playBtn.onclick = async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const ok = await openLocalPathSafely(localResult.nextEpisodeFile);
              if (ok) {
                const noticeEl = document.createElement("div");
                noticeEl.innerHTML = `<div>已调用播放器打开<strong>第 ${nextEpNum} 话</strong>。</div><div style="margin-top:6px;display:flex;gap:6px;"><button class="mod-cta" id="bgm-quick-advance-ep">标记已看至第 ${nextEpNum} 话</button></div>`;
                const n = new Notice(noticeEl, 12000);
                const advBtn = noticeEl.querySelector("#bgm-quick-advance-ep");
                if (advBtn) {
                  advBtn.onclick = async () => {
                    n.hide();
                    await this.quickUpdateAnimeNote(item, { watchedEpisodes: nextEpNum });
                    new Notice(`《${item.name}》已更新为观看至第 ${nextEpNum} 话`);
                  };
                }
              }
            };
          }

          if (openTargetDir) {
            const folderBtn = localBar.createEl("button", {
              cls: "bangumi-local-action-btn is-folder"
            });
            folderBtn.appendChild(v07Core.icon("folder", 13));
            folderBtn.title = `打开本地视频所在文件夹\n${openTargetDir}`;
            folderBtn.onclick = async (e) => {
              e.preventDefault();
              e.stopPropagation();
              await openLocalPathSafely(openTargetDir);
            };
          }
        }
      }

      // 5. 标签栏（支持点击删除、快速打标）
      const tagsRow = info.createDiv("bangumi-grid-tags-row");
      const tagTokens = String(item.tags || "")
        .split(/[,;\s#\[\]"']+/)
        .map((t) => t.trim())
        .filter((t) => t && t.toLowerCase() !== "bangumi");

      tagTokens.forEach((tag) => {
        const chip = tagsRow.createDiv("bangumi-grid-tag-chip");
        chip.createSpan({ text: `#${tag}` });
        const delBtn = chip.createSpan({
          cls: "bangumi-grid-tag-del",
          text: "×"
        });
        delBtn.title = `移除标签 #${tag}`;
        delBtn.onclick = async (e) => {
          e.preventDefault();
          e.stopPropagation();
          await this.quickUpdateAnimeNote(item, { removeTag: tag });
          new Notice(`已从《${item.name}》移除标签 #${tag}`);
        };
      });

      const addTagBtn = tagsRow.createEl("button", {
        cls: "bangumi-grid-add-tag-btn",
        text: "+"
      });
      addTagBtn.title = "添加标签";
      addTagBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        new QuickAddTagModal(this.app, this, item).open();
      };
    }
  }

  renderPosterPlaceholder(container, item) {
    const ph = container.createDiv("bangumi-grid-poster-placeholder");
    const iconBox = ph.createDiv("bangumi-grid-poster-icon");
    iconBox.appendChild(v07Core.icon("tv", 22));
    ph.createDiv({
      cls: "bangumi-grid-poster-text",
      text: item.name
    });
  }

  renderCustomList(container, items, config) {
    if (!items.length) {
      container.createDiv({
        cls: "bangumi-dashboard-empty",
        text: "暂无符合筛选条件的动画记录。"
      });
      return;
    }

    const list = container.createDiv("bangumi-dashboard-rank-list");
    const isBgmSort = config && config.sortBy === "bgmScore_desc";
    const primaryKey = isBgmSort ? "bangumiScore" : "personalScore";
    const secondaryKey = isBgmSort ? "personalScore" : "bangumiScore";

    items.forEach((item, index) => {
      const row = list.createDiv("bangumi-dashboard-rank-row");
      const itemPath = item.file?.path || item.filePath || "";
      row.dataset.filePath = itemPath;
      this.bindAnimeItemQuickInteractions(row, item);

      row.createDiv({
        text: String(index + 1),
        cls: "bangumi-dashboard-rank-index"
      });

      const content = row.createDiv("bangumi-dashboard-rank-content");
      const titleRow = content.createDiv("bangumi-dashboard-rank-title-row");

      const title = titleRow.createEl("a", {
        text: item.name,
        cls: "internal-link"
      });
      title.dataset.href = itemPath;
      title.setAttribute("data-type", "file");
      title.onclick = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (item.file) {
          const leaf = this.app.workspace.getLeaf(true);
          await leaf.openFile(item.file);
        } else if (item.isSamplePreviewItem) {
          new Notice("当前为示例样片预览，收录真实动画后点击标题即可直达本地笔记。", 2800);
        }
      };

      const primaryScore = item[primaryKey] !== null
        ? item[primaryKey]
        : (isBgmSort && item.preciseScore !== null ? item.preciseScore : null);

      const scoreEl = titleRow.createDiv({
        text: primaryScore !== null ? primaryScore.toFixed(1) : "未评分",
        cls: `bangumi-dashboard-score ${primaryScore === null ? "bangumi-dashboard-score-none" : ""}`
      });

      if (!isBgmSort) {
        scoreEl.addClass("is-interactive");
        scoreEl.title = "点击快速打分 / 修改个人评分";
        scoreEl.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.openScoreMenu(e, item);
        };
      }

      if (primaryScore !== null) {
        const track = content.createDiv("bangumi-dashboard-bar-track");
        const bar = track.createDiv("bangumi-dashboard-bar");
        bar.style.width = Math.min(100, Math.max(0, (primaryScore / 10) * 100)) + "%";
      }

      const metaRow = content.createDiv("bangumi-dashboard-rank-meta");

      // 交互式状态微标
      const statePill = metaRow.createSpan({
        cls: `bangumi-list-state-pill is-${item.state || "未设置"}`,
        text: item.state || "未设置"
      });
      statePill.title = "点击快速切换观看状态";
      statePill.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openStateMenu(e, item);
      };

      // 集数微控组件
      const epControl = metaRow.createSpan("bangumi-list-ep-control");
      const btnListDec = epControl.createEl("button", {
        cls: "bangumi-list-ep-btn is-dec",
        text: "−"
      });
      btnListDec.title = "已看集数 -1";
      btnListDec.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        if (current > 0) {
          const next = current - 1;
          await this.quickUpdateAnimeNote(item, { watchedEpisodes: next });
          new Notice(`《${item.name}》已看集数调整为：${next} 话`);
        }
      };

      const watched = item.watchedEpisodes !== null && item.watchedEpisodes !== undefined ? Number(item.watchedEpisodes) : 0;
      const totalNum = Number(item.totalEpisodes);
      const epLabel = epControl.createSpan({
        cls: "bangumi-list-ep-label",
        text: totalNum > 0 ? ` ${watched}/${totalNum}话 ` : ` ${watched}话 `
      });
      epLabel.title = "点击直接输入观看集数";
      epLabel.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        new SetEpisodesModal(this.app, this, item).open();
      };

      const btnListInc = epControl.createEl("button", {
        cls: "bangumi-list-ep-btn is-inc",
        text: "+"
      });
      btnListInc.title = "已看集数 +1";
      btnListInc.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        const next = current + 1;
        const updates = { watchedEpisodes: next };
        let msg = `《${item.name}》已看集数递增至：${next} 话`;
        await this.quickUpdateAnimeNote(item, updates);
        new Notice(msg);
      };

      const secondaryScore = item[secondaryKey] !== null
        ? item[secondaryKey]
        : (!isBgmSort && item.preciseScore !== null ? item.preciseScore : null);

      const metaParts = [];
      if (secondaryScore !== null) {
        metaParts.push((isBgmSort ? "我的评分：" : "BGM 评分：") + secondaryScore.toFixed(1));
      } else {
        metaParts.push((isBgmSort ? "我的评分：" : "BGM 评分：") + "未评分");
      }
      if (item.year || item.season) {
        metaParts.push([item.year, item.season].filter(Boolean).join(" "));
      }

      if (metaParts.length > 0) {
        metaRow.createSpan({
          text: " · " + metaParts.join(" · ")
        });
      }
    });
  }

  renderCollectionGrid(container, items, collectionConfig, dashboardContainer, dashboardOptions) {
    if (!items || items.length === 0) {
      const emptyDiv = container.createDiv({
        cls: "bangumi-dashboard-empty bangumi-collection-empty",
        text: "片单内暂无动画。"
      });
      const addBtn = emptyDiv.createEl("button", {
        cls: "bangumi-collection-empty-add-btn",
        text: "+ 从动画库添加作品"
      });
      addBtn.onclick = () => {
        this.openCollectionItemsManagerModal(collectionConfig, async () => {
          if (dashboardContainer) {
            await this.renderScoreDashboard(dashboardContainer, dashboardOptions);
          }
        });
      };
      return;
    }

    const grid = container.createDiv("bangumi-dashboard-custom-grid bangumi-collection-grid");

    items.forEach((item, index) => {
      const card = grid.createDiv("bangumi-grid-card bangumi-collection-card");
      card.dataset.filePath = item.file ? item.file.path : "";
      card.dataset.collectionIndex = String(index);
      card.setAttribute("draggable", "true");
      this.bindAnimeItemQuickInteractions(card, item);

      card.ondragstart = (e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/collection-idx", String(index));
        card.addClass("is-dragging");
      };

      card.ondragend = () => {
        card.removeClass("is-dragging");
        grid.querySelectorAll(".bangumi-collection-card").forEach((el) => {
          el.removeClass("drag-over-indicator");
        });
      };

      card.ondragover = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        card.addClass("drag-over-indicator");
      };

      card.ondragleave = (e) => {
        e.stopPropagation();
        card.removeClass("drag-over-indicator");
      };

      card.ondrop = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        card.removeClass("drag-over-indicator");
        const sourceIdxStr = e.dataTransfer.getData("text/collection-idx");
        if (sourceIdxStr !== "" && sourceIdxStr !== undefined) {
          const sourceIdx = Number(sourceIdxStr);
          const targetIdx = index;
          if (!isNaN(sourceIdx) && sourceIdx !== targetIdx && Array.isArray(collectionConfig.items)) {
            const [moved] = collectionConfig.items.splice(sourceIdx, 1);
            collectionConfig.items.splice(targetIdx, 0, moved);
            await this.saveSettings();
            if (dashboardContainer) {
              await this.renderScoreDashboard(dashboardContainer, dashboardOptions);
            }
            new Notice(`已调整《${item.name}》在片单中的顺序。`);
          }
        }
      };

      card.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (item.file) {
          const leaf = this.app.workspace.getLeaf(true);
          await leaf.openFile(item.file);
        }
      };

      const posterWrap = card.createDiv("bangumi-grid-poster-wrap");

      // 1. 观看状态徽章
      const currentState = item.state || "未设置";
      const stateBadge = posterWrap.createDiv({
        cls: `bangumi-grid-state-badge is-${currentState} is-interactive`,
        text: currentState
      });
      stateBadge.title = "点击快速切换观看状态";
      stateBadge.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openStateMenu(e, item);
      };

      // 2. 评分徽章
      let scoreBadgeText = "";
      if (item.personalScore !== null) {
        scoreBadgeText = `★ ${item.personalScore.toFixed(1)}`;
      } else if (item.bangumiScore !== null) {
        scoreBadgeText = `BGM ${item.bangumiScore.toFixed(1)}`;
      } else if (item.preciseScore !== null) {
        scoreBadgeText = `BGM ${item.preciseScore.toFixed(1)}`;
      } else {
        scoreBadgeText = "★ 评分";
      }

      const scoreBadge = posterWrap.createDiv({
        cls: "bangumi-grid-score-badge is-interactive",
        text: scoreBadgeText
      });
      scoreBadge.title = "点击快速打分 / 修改个人评分";
      scoreBadge.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openScoreMenu(e, item);
      };

      // 封面海报
      const coverUrl = item.file ? this.getCoverResourceUrl(item.cover, item.file.path) : null;
      if (coverUrl) {
        const img = posterWrap.createEl("img", { cls: "bangumi-grid-poster" });
        img.alt = item.name;
        img.loading = "lazy";
        img.src = coverUrl;
        img.onerror = () => {
          img.remove();
          this.renderPosterPlaceholder(posterWrap, item);
        };
      } else {
        this.renderPosterPlaceholder(posterWrap, item);
      }

      // 3. 追番轻量微操作条
      const epBar = posterWrap.createDiv("bangumi-grid-ep-bar");
      const btnDec = epBar.createEl("button", {
        cls: "bangumi-grid-ep-btn is-dec",
        text: "−"
      });
      btnDec.title = "已看集数 -1";
      btnDec.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        if (current > 0) {
          const next = current - 1;
          await this.quickUpdateAnimeNote(item, { watchedEpisodes: next });
          new Notice(`《${item.name}》已看集数调整为：${next} 话`);
        }
      };

      const watched = item.watchedEpisodes !== null && item.watchedEpisodes !== undefined ? Number(item.watchedEpisodes) : 0;
      const totalNum = Number(item.totalEpisodes);
      const epLabelText = totalNum > 0 ? `${watched}/${totalNum}话` : `${watched}话`;

      const epLabel = epBar.createDiv({
        cls: "bangumi-grid-ep-label",
        text: epLabelText
      });
      epLabel.title = "点击直接输入观看集数";
      epLabel.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        new SetEpisodesModal(this.app, this, item).open();
      };

      const btnInc = epBar.createEl("button", {
        cls: "bangumi-grid-ep-btn is-inc",
        text: "+"
      });
      btnInc.title = "已看集数 +1";
      btnInc.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        const next = current + 1;
        await this.quickUpdateAnimeNote(item, { watchedEpisodes: next });
        new Notice(`《${item.name}》已看集数递增至：${next} 话`);
      };

      const btnTrend = epBar.createEl("button", {
        cls: "bangumi-grid-ep-btn is-trend"
      });
      btnTrend.appendChild(v07Core.icon("trend", 13));
      btnTrend.title = "查看 Netaba 播出期间评分趋势与个人评分对比";
      btnTrend.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!item.subjectId) {
          new Notice("该动画未关联有效的 Bangumi 编号，无法获取 Netaba 趋势。");
          return;
        }
        new NetabaTrendModal(this.app, this, item).open();
      };

      // 4. 信息区
      const info = card.createDiv("bangumi-grid-info");
      const title = info.createDiv({
        cls: "bangumi-grid-title",
        text: item.name
      });
      title.title = item.name;

      const metaParts = [];
      if (item.year) metaParts.push(item.year);
      if (item.season) metaParts.push(item.season);

      info.createDiv({
        cls: "bangumi-grid-meta",
        text: metaParts.join(" · ") || " "
      });

      // 本地视频追番深度联动
      if (isDesktopNodeAvailable()) {
        const localResult = localMediaIndexService.resolveAnimeLocalMedia(this, item);
        if (localResult && !localResult.error && localResult.fileCount > 0) {
          const localBar = info.createDiv("bangumi-grid-local-bar");
          const capsule = localBar.createSpan({
            cls: `bangumi-local-capsule ${localResult.newCount > 0 ? "has-new" : "is-synced"}`,
            text: localResult.newCount > 0
              ? `本地 +${localResult.newCount}话`
              : `本地 ${localResult.fileCount}话`
          });
          const openTargetDir = (item.downloadPath && item.downloadPath !== "\u65E0")
            ? item.downloadPath
            : (localResult.folders?.[0]?.path || "");
          capsule.title = `本地视频共 ${localResult.fileCount} 话${openTargetDir ? `（路径：${openTargetDir}）` : ""}。点击管理或打开文件夹。`;
          capsule.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (openTargetDir) await openLocalPathSafely(openTargetDir);
            else await this.openLocalMediaLinkerModal(item);
          };

          if (localResult.nextEpisodeFile) {
            const nextEpNum = localResult.nextEpisodeNumber || (Number(item.watchedEpisodes || 0) + 1);
            const playBtn = localBar.createEl("button", {
              cls: "bangumi-local-action-btn is-play",
              text: `播放第${nextEpNum}话`
            });
            playBtn.title = `调用系统默认播放器打开第 ${nextEpNum} 话`;
            playBtn.onclick = async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const ok = await openLocalPathSafely(localResult.nextEpisodeFile);
              if (ok) {
                const noticeEl = document.createElement("div");
                noticeEl.innerHTML = `<div>已调用播放器打开<strong>第 ${nextEpNum} 话</strong>。</div><div style="margin-top:6px;display:flex;gap:6px;"><button class="mod-cta" id="bgm-quick-advance-ep-compact">标记已看至第 ${nextEpNum} 话</button></div>`;
                const n = new Notice(noticeEl, 12000);
                const advBtn = noticeEl.querySelector("#bgm-quick-advance-ep-compact");
                if (advBtn) {
                  advBtn.onclick = async () => {
                    n.hide();
                    await this.quickUpdateAnimeNote(item, { watchedEpisodes: nextEpNum });
                    new Notice(`《${item.name}》已更新为观看至第 ${nextEpNum} 话`);
                  };
                }
              }
            };
          }

          if (openTargetDir) {
            const folderBtn = localBar.createEl("button", {
              cls: "bangumi-local-action-btn is-folder"
            });
            folderBtn.appendChild(v07Core.icon("folder", 13));
            folderBtn.title = `打开本地视频所在文件夹\n${openTargetDir}`;
            folderBtn.onclick = async (e) => {
              e.preventDefault();
              e.stopPropagation();
              await openLocalPathSafely(openTargetDir);
            };
          }
        }
      }

      // 5. 标签栏
      const tagsRow = info.createDiv("bangumi-grid-tags-row");
      const tagTokens = String(item.tags || "")
        .split(/[,;\s#\[\]"']+/)
        .map((t) => t.trim())
        .filter((t) => t && t.toLowerCase() !== "bangumi");

      tagTokens.forEach((tag) => {
        const chip = tagsRow.createDiv("bangumi-grid-tag-chip");
        chip.createSpan({ text: `#${tag}` });
        const delBtn = chip.createSpan({
          cls: "bangumi-grid-tag-del",
          text: "×"
        });
        delBtn.title = `移除标签 #${tag}`;
        delBtn.onclick = async (e) => {
          e.preventDefault();
          e.stopPropagation();
          await this.quickUpdateAnimeNote(item, { removeTag: tag });
          new Notice(`已从《${item.name}》移除标签 #${tag}`);
        };
      });

      const addTagBtn = tagsRow.createEl("button", {
        cls: "bangumi-grid-add-tag-btn",
        text: "+"
      });
      addTagBtn.title = "添加标签";
      addTagBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        new QuickAddTagModal(this.app, this, item).open();
      };

      // 6. 移出片单按钮
      const shelfActionRow = info.createDiv("bangumi-grid-shelf-action-row");
      const removeBtn = shelfActionRow.createEl("button", {
        cls: "bangumi-grid-shelf-del-btn",
        text: "移出片单"
      });
      removeBtn.title = `从片单“${collectionConfig.title}”中移出《${item.name}》`;
      removeBtn.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (Array.isArray(collectionConfig.items)) {
          collectionConfig.items = collectionConfig.items.filter((entry) => {
            const entryPath = typeof entry === "string" ? entry : entry.path;
            const entrySubject = typeof entry === "object" ? entry.subjectId : null;
            if (item.file && entryPath === item.file.path) return false;
            if (item.subjectId && entrySubject && String(entrySubject) === String(item.subjectId)) return false;
            return true;
          });
          await this.saveSettings();
          if (dashboardContainer) {
            await this.renderScoreDashboard(dashboardContainer, dashboardOptions);
          }
          new Notice(`已将《${item.name}》移出片单“${collectionConfig.title}”。`);
        }
      };
    });
  }

  renderCollectionList(container, items, collectionConfig, dashboardContainer, dashboardOptions) {
    if (!items || items.length === 0) {
      const emptyDiv = container.createDiv({
        cls: "bangumi-dashboard-empty bangumi-collection-empty",
        text: "片单内暂无动画。"
      });
      const addBtn = emptyDiv.createEl("button", {
        cls: "bangumi-collection-empty-add-btn",
        text: "+ 从动画库添加作品"
      });
      addBtn.onclick = () => {
        this.openCollectionItemsManagerModal(collectionConfig, async () => {
          if (dashboardContainer) {
            await this.renderScoreDashboard(dashboardContainer, dashboardOptions);
          }
        });
      };
      return;
    }

    const list = container.createDiv("bangumi-dashboard-rank-list");

    items.forEach((item, index) => {
      const row = list.createDiv("bangumi-dashboard-rank-row bangumi-collection-list-row");
      row.dataset.filePath = item.file ? item.file.path : "";
      row.dataset.collectionIndex = String(index);
      row.setAttribute("draggable", "true");
      this.bindAnimeItemQuickInteractions(row, item);

      row.ondragstart = (e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/collection-idx", String(index));
        row.addClass("is-dragging");
      };

      row.ondragend = () => {
        row.removeClass("is-dragging");
        list.querySelectorAll(".bangumi-collection-list-row").forEach((el) => {
          el.removeClass("drag-over-indicator");
        });
      };

      row.ondragover = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        row.addClass("drag-over-indicator");
      };

      row.ondragleave = (e) => {
        e.stopPropagation();
        row.removeClass("drag-over-indicator");
      };

      row.ondrop = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        row.removeClass("drag-over-indicator");
        const sourceIdxStr = e.dataTransfer.getData("text/collection-idx");
        if (sourceIdxStr !== "" && sourceIdxStr !== undefined) {
          const sourceIdx = Number(sourceIdxStr);
          const targetIdx = index;
          if (!isNaN(sourceIdx) && sourceIdx !== targetIdx && Array.isArray(collectionConfig.items)) {
            const [moved] = collectionConfig.items.splice(sourceIdx, 1);
            collectionConfig.items.splice(targetIdx, 0, moved);
            await this.saveSettings();
            if (dashboardContainer) {
              await this.renderScoreDashboard(dashboardContainer, dashboardOptions);
            }
            new Notice(`已调整《${item.name}》在片单中的顺序。`);
          }
        }
      };

      const rankIndex = row.createDiv({
        cls: "bangumi-dashboard-rank-index",
        text: String(index + 1)
      });
      rankIndex.title = "拖拽可重新排序";
      rankIndex.style.cursor = "grab";

      const content = row.createDiv("bangumi-dashboard-rank-content");
      const titleRow = content.createDiv("bangumi-dashboard-rank-title-row");

      const titleLink = titleRow.createEl("a", {
        text: item.name,
        href: "#"
      });
      titleLink.onclick = async (e) => {
        e.preventDefault();
        if (item.file) {
          const leaf = this.app.workspace.getLeaf(true);
          await leaf.openFile(item.file);
        }
      };

      const scoreWrap = titleRow.createDiv({
        cls: "bangumi-dashboard-score is-interactive"
      });
      if (item.personalScore !== null) {
        scoreWrap.setText(`★ ${item.personalScore.toFixed(1)}`);
      } else if (item.bangumiScore !== null) {
        scoreWrap.setText(`BGM ${item.bangumiScore.toFixed(1)}`);
      } else {
        scoreWrap.setText("未评分");
        scoreWrap.addClass("bangumi-dashboard-score-none");
      }
      scoreWrap.title = "点击打分 / 修改评分";
      scoreWrap.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openScoreMenu(e, item);
      };

      const metaRow = content.createDiv("bangumi-dashboard-rank-meta");

      const statePill = metaRow.createSpan({
        cls: `bangumi-list-state-pill is-${item.state || "未设置"}`,
        text: item.state || "未设置"
      });
      statePill.title = "点击切换观看状态";
      statePill.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openStateMenu(e, item);
      };

      const epControl = metaRow.createSpan("bangumi-list-ep-control");
      const listDec = epControl.createEl("button", {
        cls: "bangumi-list-ep-btn",
        text: "−"
      });
      listDec.title = "已看集数 -1";
      listDec.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        if (current > 0) {
          const next = current - 1;
          await this.quickUpdateAnimeNote(item, { watchedEpisodes: next });
          new Notice(`《${item.name}》已看集数调整为：${next} 话`);
        }
      };

      const watched = item.watchedEpisodes !== null && item.watchedEpisodes !== undefined ? Number(item.watchedEpisodes) : 0;
      const totalNum = Number(item.totalEpisodes);
      const epLabelText = totalNum > 0 ? `${watched}/${totalNum}话` : `${watched}话`;

      const listEpLabel = epControl.createSpan({
        cls: "bangumi-list-ep-label",
        text: epLabelText
      });
      listEpLabel.title = "点击直接输入观看集数";
      listEpLabel.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        new SetEpisodesModal(this.app, this, item).open();
      };

      const listInc = epControl.createEl("button", {
        cls: "bangumi-list-ep-btn",
        text: "+"
      });
      listInc.title = "已看集数 +1";
      listInc.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = Number(item.watchedEpisodes) || 0;
        const next = current + 1;
        await this.quickUpdateAnimeNote(item, { watchedEpisodes: next });
        new Notice(`《${item.name}》已看集数递增至：${next} 话`);
      };

      const metaParts = [];
      if (item.year || item.season) {
        metaParts.push([item.year, item.season].filter(Boolean).join(" "));
      }
      if (metaParts.length > 0) {
        metaRow.createSpan({
          text: " · " + metaParts.join(" · ")
        });
      }

      const removeBtn = metaRow.createEl("button", {
        cls: "bangumi-list-remove-btn",
        text: "移出片单"
      });
      removeBtn.title = `从片单“${collectionConfig.title}”中移出`;
      removeBtn.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (Array.isArray(collectionConfig.items)) {
          collectionConfig.items = collectionConfig.items.filter((entry) => {
            const entryPath = typeof entry === "string" ? entry : entry.path;
            const entrySubject = typeof entry === "object" ? entry.subjectId : null;
            if (item.file && entryPath === item.file.path) return false;
            if (item.subjectId && entrySubject && String(entrySubject) === String(item.subjectId)) return false;
            return true;
          });
          await this.saveSettings();
          if (dashboardContainer) {
            await this.renderScoreDashboard(dashboardContainer, dashboardOptions);
          }
          new Notice(`已将《${item.name}》移出片单。`);
        }
      };
    });
  }

  openCustomQuerySectionModal(existingConfig, onSave) {
    new CustomQuerySectionModal(this.app, this, existingConfig, onSave).open();
  }

  confirmDeleteCustomQuerySection(section, onDeleted) {
    roxyMascotService.emitRoxyEvent(this, {
      type: "action:delete_confirm",
      state: "warn2",
      category: "删除确认",
      priority: roxyMascotService.PRIORITY.HIGH,
      message: `请稍微确认一下，真的要移除智能筛选“${section.title}”吗？不过请放心，这不会删掉您的动画笔记本身。`
    });
    new ConfirmDeleteSectionModal(this.app, section.title, async () => {
      this.settings.customQuerySections = (this.settings.customQuerySections || []).filter(
        (s) => s.id !== section.id
      );

      if (Array.isArray(this.settings.dashboardSectionOrder)) {
        this.settings.dashboardSectionOrder = this.settings.dashboardSectionOrder.filter(
          (id) => id !== section.id
        );
      }
      if (this.settings.dashboardSectionCollapsed) {
        delete this.settings.dashboardSectionCollapsed[section.id];
      }
      if (this.settings.dashboardSectionHidden) {
        delete this.settings.dashboardSectionHidden[section.id];
      }

      await this.saveSettings();
      if (typeof onDeleted === "function") {
        await onDeleted();
      }
      new Notice(`已删除智能筛选“${section.title}”。`);
    }).open();
  }

  openCustomCollectionModal(existingConfig, onSave) {
    new CustomCollectionModal(this.app, this, existingConfig, onSave).open();
  }

  openCollectionItemsManagerModal(collectionConfig, onSave) {
    new CollectionItemsManagerModal(this.app, this, collectionConfig, onSave).open();
  }

  confirmDeleteCustomCollection(collectionConfig, onDeleted) {
    roxyMascotService.emitRoxyEvent(this, {
      type: "action:delete_confirm",
      state: "warn2",
      category: "删除确认",
      priority: roxyMascotService.PRIORITY.HIGH,
      message: `请确认一下，要移除精选片单“${collectionConfig.title}”吗？片单里的动画笔记文件都会安全保留下来的。`
    });
    new ConfirmDeleteSectionModal(
      this.app,
      collectionConfig.title,
      async () => {
        this.settings.customCollectionSections = (this.settings.customCollectionSections || []).filter(
          (s) => s.id !== collectionConfig.id
        );

        const sectionId = `collection_${collectionConfig.id}`;
        if (Array.isArray(this.settings.dashboardSectionOrder)) {
          this.settings.dashboardSectionOrder = this.settings.dashboardSectionOrder.filter(
            (id) => id !== sectionId
          );
        }
        if (this.settings.dashboardSectionCollapsed) {
          delete this.settings.dashboardSectionCollapsed[sectionId];
        }
        if (this.settings.dashboardSectionHidden) {
          delete this.settings.dashboardSectionHidden[sectionId];
        }

        await this.saveSettings();
        if (typeof onDeleted === "function") {
          await onDeleted();
        }
        new Notice(`已删除精选片单“${collectionConfig.title}”。`);
      },
      `确定要删除精选片单“${collectionConfig.title}”吗？片单内的笔记不会受到任何影响，仅移除片单展示。`
    ).open();
  }

  resolveCollectionItems(colConfig, allItems) {
    if (!colConfig || !Array.isArray(colConfig.items)) return [];
    const resolved = [];
    let settingsNeedSave = false;

    const pathMap = new Map();
    const subjectMap = new Map();
    const nameMap = new Map();

    for (const it of allItems) {
      if (it.file && it.file.path) {
        pathMap.set(it.file.path, it);
      }
      if (it.subjectId) {
        subjectMap.set(String(it.subjectId), it);
      }
      if (it.name) {
        nameMap.set(it.name, it);
      }
    }

    for (const entry of colConfig.items) {
      let entryObj = typeof entry === "string" ? { path: entry } : entry;
      let matched = null;

      if (entryObj.path && pathMap.has(entryObj.path)) {
        matched = pathMap.get(entryObj.path);
      }

      if (!matched && entryObj.subjectId && subjectMap.has(String(entryObj.subjectId))) {
        matched = subjectMap.get(String(entryObj.subjectId));
        if (matched.file && matched.file.path && entryObj.path !== matched.file.path) {
          entryObj.path = matched.file.path;
          settingsNeedSave = true;
        }
      }

      if (!matched && entryObj.name && nameMap.has(entryObj.name)) {
        matched = nameMap.get(entryObj.name);
        if (matched.file && matched.file.path && entryObj.path !== matched.file.path) {
          entryObj.path = matched.file.path;
          settingsNeedSave = true;
        }
      }

      if (matched) {
        if (!entryObj.subjectId && matched.subjectId) {
          entryObj.subjectId = matched.subjectId;
          settingsNeedSave = true;
        }
        if (!entryObj.name && matched.name) {
          entryObj.name = matched.name;
          settingsNeedSave = true;
        }
        resolved.push(matched);
      }
    }

    if (settingsNeedSave) {
      this.saveSettings().catch((e) => console.error("保存片单自愈路径失败:", e));
    }

    return resolved;
  }

  markNoteSelfWrite(filePath, durationMs = 2800) {
    if (!filePath || typeof filePath !== "string") return;
    if (!this.isPluginWritingNote) {
      this.isPluginWritingNote = new Set();
    }
    if (!this._selfWriteGuardTimers) {
      this._selfWriteGuardTimers = new Map();
    }
    this.isPluginWritingNote.add(filePath);
    if (this._selfWriteGuardTimers.has(filePath)) {
      clearTimeout(this._selfWriteGuardTimers.get(filePath));
    }
    const timer = setTimeout(() => {
      if (this._selfWriteGuardTimers) {
        this._selfWriteGuardTimers.delete(filePath);
      }
      if (this.isPluginWritingNote) {
        this.isPluginWritingNote.delete(filePath);
      }
    }, Math.max(1200, Number(durationMs) || 2800));
    this._selfWriteGuardTimers.set(filePath, timer);
  }

  isSelfWritingNote(filePath) {
    if (!filePath || typeof filePath !== "string") return false;
    if (this.isPluginWritingNote && this.isPluginWritingNote.has(filePath)) return true;
    if (this.ratingSync && typeof this.ratingSync.isSelfWrite === "function" && this.ratingSync.isSelfWrite(filePath)) {
      return true;
    }
    return false;
  }

  async autoSyncNoteCallout(file) {
    if (!file || !this.isTargetNote(file)) return;
    if (this.isSelfWritingNote(file.path)) return;
    try {
      const content = await this.app.vault.read(file);
      const parsed = parseFrontmatter(content);
      if (parsed && parsed.fields && "我的评分" in parsed.fields) {
        const myScore = cleanValue(parsed.fields.我的评分);
        if (!this.settings.personalRatingCache) {
          this.settings.personalRatingCache = {};
        }
        if (myScore && myScore !== "未评分" && myScore !== "未知") {
          if (this.settings.personalRatingCache[file.path] !== myScore) {
            this.settings.personalRatingCache[file.path] = myScore;
            await this.saveData(this.settings);
          }
        } else if (file.path in this.settings.personalRatingCache) {
          delete this.settings.personalRatingCache[file.path];
          await this.saveData(this.settings);
        }
      }
      const synced = syncNoteCalloutFromFrontmatter(content);
      if (synced && synced !== content) {
        await this.modifyNoteSafely(file, synced, 2800);
      }
    } catch (err) {
      console.error("自动同步动画信息卡失败:", err);
    }
  }

  async modifyNoteSafely(fileOrPath, newContent, guardMs = 2600) {
    const targetFile =
      typeof fileOrPath === "string"
        ? this.app.vault.getAbstractFileByPath(fileOrPath)
        : fileOrPath && typeof fileOrPath.path === "string"
          ? this.app.vault.getAbstractFileByPath(fileOrPath.path) || fileOrPath
          : null;
    if (!targetFile || typeof targetFile.path !== "string") {
      throw new Error("未找到对应的动画笔记文件，可能该笔记已被移动、重命名或处于示例预览状态。");
    }
    this.markNoteSelfWrite(targetFile.path, guardMs);
    try {
      await this.app.vault.modify(targetFile, String(newContent ?? ""));
      this.markNoteSelfWrite(targetFile.path, guardMs);
      return true;
    } catch (err) {
      throw err;
    }
  }

  async inspectAndUpgradeLegacyNotes(options = {}) {
    const dryRun = Boolean(options.dryRun);
    const showNotice = options.showNotice !== false;
    const scoreOpts = this.getScoreDisplayOptions();
    const personalCache = this.settings.personalRatingCache || {};
    const files = this.app.vault.getMarkdownFiles();

    let scanned = 0;
    let needsUpgradeCount = 0;
    let upgradedCount = 0;
    let failedCount = 0;
    const details = [];

    for (const file of files) {
      if (!this.isTargetNote(file)) continue;
      try {
        const content = await this.app.vault.read(file);
        const res = inspectAndUpgradeAnimeNoteContent(content, {
          ...scoreOpts,
          cachedPersonalScore: personalCache[file.path] || ""
        });
        if (!res.isTargetAnimeNote) continue;
        scanned += 1;
        if (res.needsUpgrade) {
          needsUpgradeCount += 1;
          details.push({
            path: file.path,
            name: file.basename || file.name,
            reasons: res.reasons
          });
          if (!dryRun) {
            await this.modifyNoteSafely(file, res.upgradedContent);
            upgradedCount += 1;
          }
        }
      } catch (err) {
        failedCount += 1;
        console.error("[Bangumi Manager] 升级旧版笔记失败:", file?.path, err);
      }
    }

    if (!dryRun && upgradedCount > 0) {
      await this.refreshOpenDashboardViews().catch(() => {});
      await this.refreshScoreDashboard(false).catch(() => {});
    }

    if (showNotice) {
      if (dryRun) {
        new Notice(
          needsUpgradeCount > 0
            ? `扫描完成：共检查 ${scanned} 篇动画笔记，发现 ${needsUpgradeCount} 篇旧版结构笔记可无损补齐升级。`
            : `扫描完成：共检查 ${scanned} 篇动画笔记，全部已是最新兼容结构，无需升级。`,
          6000
        );
      } else if (upgradedCount > 0) {
        new Notice(
          `旧版笔记兼容升级完成：共检查 ${scanned} 篇，已无损补齐 ${upgradedCount} 篇笔记结构（原有评分、路径与手记全部保留）${failedCount > 0 ? `，失败 ${failedCount} 篇` : ""}。`,
          7000
        );
      } else if (failedCount > 0) {
        new Notice(
          `检查了 ${scanned} 篇动画笔记，其中 ${failedCount} 篇处理失败，请检查文件读写权限。`,
          6500
        );
      } else {
        new Notice(
          `检查完毕：共扫描 ${scanned} 篇动画笔记，全部已是最新结构，无需手动维护。`,
          5000
        );
      }
    }

    return {
      scanned,
      needsUpgradeCount,
      upgradedCount,
      failedCount,
      details
    };
  }

  async quickUpdateAnimeNote(item, updates) {
    if (!item) return false;
    if (item.isSamplePreviewItem) {
      if (updates.watchedEpisodes !== undefined) {
        item.watchedEpisodes = updates.watchedEpisodes;
        item.WatchedEpisodes = updates.watchedEpisodes;
      }
      if (updates.state !== undefined) {
        item.state = updates.state;
      }
      if (updates.score !== undefined) {
        const rawScoreStr = String(updates.score ?? "").trim();
        const isCleared =
          updates.score === null ||
          rawScoreStr === "" ||
          rawScoreStr === "未评分" ||
          !Number.isFinite(Number(rawScoreStr));
        item.personalScore = isCleared ? null : Number(rawScoreStr);
      }
      if (updates.addTag) {
        const tagArr = Array.isArray(item.tags)
          ? [...item.tags]
          : String(item.tags || "").split(/[,;\s#\[\]"']+/).filter(Boolean);
        if (!tagArr.includes(updates.addTag)) tagArr.push(updates.addTag);
        item.tags = tagArr;
      }
      if (updates.removeTag) {
        const tagArr = Array.isArray(item.tags)
          ? [...item.tags]
          : String(item.tags || "").split(/[,;\s#\[\]"']+/).filter(Boolean);
        item.tags = tagArr.filter((t) => t !== updates.removeTag);
      }
      await this.applyQuickUpdateToOpenDashboards(item, updates);
      new Notice("示例样片体验：已临时更新预览状态（不会写入笔记库）", 2800);
      return true;
    }
    if (!item.file) return false;
    try {
      const file = item.file;
      const content = await this.app.vault.read(file);
      let newContent = content;

      if (updates.watchedEpisodes !== undefined) {
        newContent = updateWatchedEpisodes(newContent, updates.watchedEpisodes);
        const parsed = parseFrontmatter(newContent);
        if (parsed && parsed.fields && "已观看集数" in parsed.fields) {
          newContent = updateFrontmatterField(newContent, "已观看集数", String(updates.watchedEpisodes));
        }
      }

      if (updates.state !== undefined) {
        newContent = updateFrontmatterField(newContent, "观看状态", updates.state);
        newContent = updateCalloutTableRow(newContent, "观看状态", updates.state);
      }

      if (updates.score !== undefined) {
        const rawScoreStr = String(updates.score ?? "").trim();
        const isCleared =
          updates.score === null ||
          rawScoreStr === "" ||
          rawScoreStr === "未评分" ||
          !Number.isFinite(Number(rawScoreStr));
        const scoreStr = isCleared ? "未评分" : String(Number(rawScoreStr));
        newContent = updateFrontmatterField(newContent, "我的评分", scoreStr);
        newContent = updateCalloutTableRow(newContent, "我的评分", scoreStr);
      }

      if (updates.addTag) {
        newContent = addNoteTag(newContent, updates.addTag);
      }

      if (updates.removeTag) {
        newContent = removeNoteTag(newContent, updates.removeTag);
      }

      if (updates.downloadPath !== undefined) {
        const dlStr = String(updates.downloadPath || "无").trim() || "无";
        newContent = updateFrontmatterField(newContent, "下载路径", dlStr);
        newContent = updateFolderLine(newContent, {
          downloadPath: dlStr !== "无" ? dlStr : "",
          error: null
        });
      }

      if (updates.watchUrl !== undefined) {
        const cleanW = String(updates.watchUrl || "").trim();
        const watchLineRx = /^(\*\*观看网址\s*[：:]?\s*\*\*\s*[：:]?).*$/m;
        if (watchLineRx.test(newContent)) {
          newContent = newContent.replace(watchLineRx, () => `**观看网址**： ${cleanW}`);
        } else if (cleanW) {
          const folderRx = /^(\*\*本地文件夹[^\r\n]*)$/m;
          if (folderRx.test(newContent)) {
            newContent = newContent.replace(folderRx, (_, fl) => `${fl}\n**观看网址**： ${cleanW}`);
          } else {
            newContent = updateFrontmatterField(newContent, "观看网址", cleanW);
          }
        }
      }

      // 若在桌面端调整了已看集数或下载目录，单次落盘内同步更新「本地更新状态」与信息卡表格，避免延后二次写盘引起页面跳变
      if ((updates.watchedEpisodes !== undefined || updates.downloadPath !== undefined) && isDesktopNodeAvailable()) {
        const parsedMid = parseFrontmatter(newContent);
        const curDlPath = cleanValue(
          (parsedMid && parsedMid.fields && parsedMid.fields["下载路径"]) || item.downloadPath || ""
        );
        const nextWatched =
          updates.watchedEpisodes !== undefined
            ? Number(updates.watchedEpisodes) || 0
            : Number(item.watchedEpisodes) || 0;
        localMediaIndexService.invalidateLocalMediaCache(this, item);
        const localRes = localMediaIndexService.resolveAnimeLocalMedia(
          this,
          Object.assign({}, item, { downloadPath: curDlPath, watchedEpisodes: nextWatched }),
          { force: true }
        );
        if (localRes && localRes.hasAnyBinding) {
          const localText = getLocalStatusText(localRes);
          newContent = updateFrontmatterField(newContent, "本地更新状态", localText);
          if (curDlPath && curDlPath !== "无") {
            newContent = updateFolderLine(newContent, {
              downloadPath: curDlPath,
              error: localRes?.folders?.[0]?.status && localRes.folders[0].status !== "ok" ? localRes.error : null
            });
          }
          item.localStatus = localText;
          if (
            updates.downloadPath !== undefined &&
            this._v07LocalFolderCache &&
            typeof this._v07LocalFolderCache.delete === "function"
          ) {
            if (item.downloadPath) this._v07LocalFolderCache.delete(String(item.downloadPath).trim());
            this._v07LocalFolderCache.delete(curDlPath);
          }
        }
      }

      const syncedCallout = syncNoteCalloutFromFrontmatter(newContent);
      if (syncedCallout) {
        newContent = syncedCallout;
      }

      if (newContent !== content) {
        await this.modifyNoteSafely(file, newContent, 3000);
      }

      const prevWatchedEpisodesBeforeEdit = Number(item.watchedEpisodes) || 0;
      if (updates.watchedEpisodes !== undefined) {
        item.watchedEpisodes = updates.watchedEpisodes;
        try {
          const companionSvc = getMediaCompanionCore();
          if (companionSvc && typeof companionSvc.clearCompletedResumePositions === "function") {
            companionSvc.clearCompletedResumePositions(this, item, Number(updates.watchedEpisodes) || 0);
          }
        } catch (_) {}
        animeActivityService.recordAnimeActivity(this, {
          type: "episode",
          animeName: item.name,
          filePath: file.path,
          cover: item.cover || "",
          episode: Number(updates.watchedEpisodes) || 0,
          status: item.state || "",
          detail: `看到第 ${updates.watchedEpisodes} 集`
        }).catch(() => {});
      }
      if (updates.state !== undefined) {
        item.state = updates.state;
        animeActivityService.recordAnimeActivity(this, {
          type: "status",
          animeName: item.name,
          filePath: file.path,
          cover: item.cover || "",
          status: updates.state,
          detail: `观看状态更新为「${updates.state}」`
        }).catch(() => {});
      }
      if (updates.score !== undefined) {
        const rawScoreStr = String(updates.score ?? "").trim();
        const isCleared =
          updates.score === null ||
          rawScoreStr === "" ||
          rawScoreStr === "未评分" ||
          !Number.isFinite(Number(rawScoreStr));
        item.personalScore = isCleared ? null : Number(rawScoreStr);
        if (item.personalScore !== null && Number.isFinite(item.personalScore)) {
          animeActivityService.recordAnimeActivity(this, {
            type: "score",
            animeName: item.name,
            filePath: file.path,
            cover: item.cover || "",
            score: item.personalScore,
            status: item.state || "",
            detail: `个人评分更新为 ${item.personalScore} 分`
          }).catch(() => {});
        }
        if (!this.settings.personalRatingCache) {
          this.settings.personalRatingCache = {};
        }
        if (item.personalScore !== null && Number.isFinite(item.personalScore)) {
          this.settings.personalRatingCache[file.path] = String(item.personalScore);
        } else {
          delete this.settings.personalRatingCache[file.path];
        }
        await this.saveData(this.settings);
      }
      if (updates.downloadPath !== undefined) {
        item.downloadPath = updates.downloadPath;
      }
      if (updates.watchUrl !== undefined) {
        item.watchUrl = String(updates.watchUrl || "").trim();
      }
      if (updates.addTag || updates.removeTag) {
        const parsedAfter = parseFrontmatter(newContent);
        if (parsedAfter) {
          item.tags = cleanValue(parsedAfter.fields.tags);
        }
      }

      // v0.9.11 可选 Bangumi PAT 防抖自动推送队列（默认关闭，仅用户显式开启 autoPushOnEdit 且非云端拉回时入队）
      if (
        !updates._skipAutoPush &&
        (updates.watchedEpisodes !== undefined || updates.state !== undefined || updates.score !== undefined)
      ) {
        try {
          const syncSvc = getBangumiSyncService();
          if (syncSvc && typeof syncSvc.enqueueBangumiAutoPush === "function") {
            const pushPatch = {};
            if (updates.state !== undefined) pushPatch.state = updates.state;
            if (updates.watchedEpisodes !== undefined) {
              pushPatch.watchedEpisodes = updates.watchedEpisodes;
              pushPatch.previousWatchedEpisodes = prevWatchedEpisodesBeforeEdit;
            }
            if (updates.score !== undefined) pushPatch.score = item.personalScore;
            syncSvc.enqueueBangumiAutoPush(this, item, pushPatch);
          }
        } catch (_) {}
      }

      if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
        try {
          const escapedPath = (CSS && typeof CSS.escape === "function")
            ? CSS.escape(file.path)
            : file.path.replace(/["\\]/g, "\\$&");
          const domNodes = document.querySelectorAll(`[data-file-path="${escapedPath}"]`);
          for (const node of domNodes) {
            if (updates.watchedEpisodes !== undefined) {
              const epLabel = node.querySelector(".bangumi-grid-ep-label, .bangumi-list-ep-label");
              if (epLabel) {
                const totalNum = Number(item.totalEpisodes);
                epLabel.textContent = totalNum > 0 ? `${updates.watchedEpisodes}/${totalNum}话` : `${updates.watchedEpisodes}话`;
              }
            }
            if (updates.state !== undefined) {
              const badge = node.querySelector(".bangumi-grid-state-badge, .bangumi-list-state-pill");
              if (badge) {
                badge.textContent = updates.state;
                badge.className = badge.className.replace(/is-\S+/g, "").trim() + ` is-${updates.state}`;
              }
            }
          }
        } catch (domErr) {
          // ignore
        }
      }

      await this.applyQuickUpdateToOpenDashboards(item, updates);
      return true;
    } catch (err) {
      console.error("[Bangumi Manager] 快捷修改动画笔记失败:", err);
      roxyMascotService.emitRoxyEvent(this, {
        type: "error:note_write",
        state: "panic",
        category: "写入异常",
        priority: roxyMascotService.PRIORITY.CRITICAL,
        force: true,
        message: `哇啊……非常抱歉，在往动画笔记里写入记录时好像出了一点差错：${err.message}`
      });
      new Notice(`修改笔记失败: ${err.message}`);
      return false;
    }
  }

  async applyQuickUpdateToOpenDashboards(item, updates) {
    const leaves = this.app.workspace.getLeavesOfType(BANGUMI_SCORE_DASHBOARD_VIEW_TYPE);
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view && view.dashboardEl && !view.space3DInstance) {
        const applied = curatorDesk.applyIncrementalDashboardUpdate(this, view.dashboardEl, item, updates);
        if (!applied) {
          await view.refresh();
        }
      }
    }
    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
      const domDashboards = document.querySelectorAll(
        ".bangumi-score-dashboard[data-markdown-dashboard='true'], [data-bangumi-dashboard='true']"
      );
      for (const el of domDashboards) {
        if (el) {
          const applied = curatorDesk.applyIncrementalDashboardUpdate(this, el, item, updates);
          if (!applied) {
            await this.renderScoreDashboard(el, el._dashboardOptions || { isMarkdown: true });
          }
        }
      }
    }
  }

  async refreshOpenDashboardViews() {
    const leaves = this.app.workspace.getLeavesOfType(BANGUMI_SCORE_DASHBOARD_VIEW_TYPE);
    for (const leaf of leaves) {
      if (leaf.view && typeof leaf.view.refresh === "function") {
        await leaf.view.refresh();
      }
    }
    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
      const domDashboards = document.querySelectorAll(
        ".bangumi-score-dashboard[data-markdown-dashboard='true'], [data-bangumi-dashboard='true']"
      );
      for (const el of domDashboards) {
        if (el) {
          await this.renderScoreDashboard(el, el._dashboardOptions || { isMarkdown: true });
        }
      }
    }
  }

  openStateMenu(event, item) {
    if (!item) return;
    const menu = new Menu();

    const states = [
      { id: "想看", icon: "bookmark" },
      { id: "在看", icon: "play" },
      { id: "已看", icon: "check-circle" },
      { id: "抛弃", icon: "x-circle" },
      { id: "未设置", icon: "minus" }
    ];

    states.forEach(({ id, icon }) => {
      menu.addItem((menuItem) => {
        menuItem
          .setTitle(id)
          .setIcon(icon)
          .setChecked(item.state === id)
          .onClick(async () => {
            if (item.state !== id) {
              await this.quickUpdateAnimeNote(item, { state: id });
              new Notice(`已将《${item.name}》状态切换为：${id}`);
            }
          });
      });
    });

    if (event && event.nativeEvent instanceof MouseEvent) {
      menu.showAtMouseEvent(event.nativeEvent);
    } else if (event instanceof MouseEvent) {
      menu.showAtMouseEvent(event);
    } else if (event && typeof event.clientX === "number") {
      menu.showAtPosition({ x: event.clientX, y: event.clientY });
    }
  }

  openScoreMenu(event, item) {
    if (!item) return;
    const menu = new Menu();

    const scores = [
      { score: 10, label: "10 分 (★★★★★ 极佳)" },
      { score: 9, label: "9 分 (★★★★☆ 优秀)" },
      { score: 8, label: "8 分 (★★★★ 推荐)" },
      { score: 7, label: "7 分 (★★★☆ 良好)" },
      { score: 6, label: "6 分 (★★★ 尚可)" },
      { score: 5, label: "5 分 (★★☆ 勉强)" },
      { score: 4, label: "4 分 (★★ 较差)" },
      { score: 3, label: "3 分 (★☆ 差)" },
      { score: 2, label: "2 分 (★ 很差)" },
      { score: 1, label: "1 分 (☆ 不忍直视)" }
    ];

    scores.forEach(({ score, label }) => {
      menu.addItem((menuItem) => {
        menuItem
          .setTitle(label)
          .setChecked(item.personalScore === score)
          .onClick(async () => {
            await this.quickUpdateAnimeNote(item, { score });
            new Notice(`已更新《${item.name}》个人评分为：${score} 分`);
          });
      });
    });

    menu.addSeparator();

    menu.addItem((menuItem) => {
      menuItem
        .setTitle("清除评分 (设为未评分)")
        .setIcon("trash-2")
        .setChecked(item.personalScore === null)
        .onClick(async () => {
          await this.quickUpdateAnimeNote(item, { score: "未评分" });
          new Notice(`已清除《${item.name}》个人评分`);
        });
    });

    if (event && event.nativeEvent instanceof MouseEvent) {
      menu.showAtMouseEvent(event.nativeEvent);
    } else if (event instanceof MouseEvent) {
      menu.showAtMouseEvent(event);
    } else if (event && typeof event.clientX === "number") {
      menu.showAtPosition({ x: event.clientX, y: event.clientY });
    }
  }

  createDashboardSection(parentContainer, {
    def,
    isCollapsed,
    onToggleCollapse,
    onHide,
    onReorder,
    onManage,
    onEdit,
    onDelete
  }) {
    const hasData = def.hasData;
    const sectionEl = parentContainer.createDiv({
      cls:
        "bangumi-dashboard-section" +
        (hasData ? "" : " is-empty") +
        (isCollapsed ? " is-collapsed" : "") +
        (def.spanFull ? " span-full" : "")
    });

    sectionEl.dataset.sectionId = def.id;
    sectionEl.setAttribute("draggable", "true");

    sectionEl.ondragstart = (e) => {
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", def.id);
      }
      sectionEl.addClass("is-dragging");
    };

    sectionEl.ondragend = () => {
      sectionEl.removeClass("is-dragging");
      document.querySelectorAll(".bangumi-dashboard-section").forEach((el) => {
        el.removeClass("drag-over-indicator");
      });
    };

    sectionEl.ondragover = (e) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "move";
      }
      sectionEl.addClass("drag-over-indicator");
    };

    sectionEl.ondragleave = () => {
      sectionEl.removeClass("drag-over-indicator");
    };

    sectionEl.ondrop = async (e) => {
      e.preventDefault();
      sectionEl.removeClass("drag-over-indicator");
      const sourceId = e.dataTransfer ? e.dataTransfer.getData("text/plain") : "";
      if (sourceId && sourceId !== def.id && typeof onReorder === "function") {
        await onReorder(sourceId, def.id);
      }
    };

    const headerEl = sectionEl.createDiv("bangumi-dashboard-section-header");
    const leftEl = headerEl.createDiv("bangumi-dashboard-section-header-left");

    const dragHandle = leftEl.createSpan({
      cls: "bangumi-dashboard-drag-handle",
      text: "⋮⋮"
    });
    dragHandle.title = "按住拖拽可与其他模块交换/调整位置";

    let suppressHeaderClick = false;
    headerEl.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest("button") || e.target.closest(".bangumi-dashboard-collapse-btn")) {
        return;
      }
      // 在拖拽手柄或标题栏按下均可发起平滑指针拖拽重排
      if (e.target === dragHandle || e.target.closest(".bangumi-dashboard-drag-handle")) {
        e.preventDefault();
      }
      e.stopPropagation();

      let isDragging = false;
      const startX = e.clientX;
      const startY = e.clientY;
      let currentTargetEl = null;

      const clearIndicators = () => {
        parentContainer.querySelectorAll(".bangumi-dashboard-section").forEach((el) => {
          el.classList.remove("drag-over-indicator");
        });
      };

      const onPointerMove = (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const dy = moveEvt.clientY - startY;
        if (!isDragging && Math.hypot(dx, dy) > 5) {
          isDragging = true;
          suppressHeaderClick = true;
          sectionEl.classList.add("is-dragging");
        }
        if (!isDragging) return;

        clearIndicators();
        let cand = null;
        const hitEl = document.elementFromPoint(moveEvt.clientX, moveEvt.clientY);
        if (hitEl) {
          const closestSec = hitEl.closest(".bangumi-dashboard-section");
          if (
            closestSec &&
            closestSec !== sectionEl &&
            closestSec.parentElement === parentContainer &&
            closestSec.dataset.sectionId
          ) {
            cand = closestSec;
          }
        }
        if (!cand) {
          const siblings = parentContainer.querySelectorAll(".bangumi-dashboard-section[data-section-id]");
          for (const sib of siblings) {
            if (sib === sectionEl || sib.parentElement !== parentContainer) continue;
            const r = sib.getBoundingClientRect();
            if (
              moveEvt.clientX >= r.left &&
              moveEvt.clientX <= r.right &&
              moveEvt.clientY >= r.top &&
              moveEvt.clientY <= r.bottom
            ) {
              cand = sib;
              break;
            }
          }
        }
        if (cand) {
          currentTargetEl = cand;
          cand.classList.add("drag-over-indicator");
        } else {
          currentTargetEl = null;
        }
      };

      const onPointerUp = async () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        sectionEl.classList.remove("is-dragging");
        clearIndicators();

        if (
          isDragging &&
          currentTargetEl &&
          currentTargetEl.dataset.sectionId &&
          currentTargetEl.dataset.sectionId !== def.id
        ) {
          if (typeof onReorder === "function") {
            await onReorder(def.id, currentTargetEl.dataset.sectionId);
          }
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
    });

    if (hasData) {
      const collapseBtn = leftEl.createSpan({
        cls: "bangumi-dashboard-collapse-btn",
        text: isCollapsed ? "▶" : "▼"
      });
      collapseBtn.title = isCollapsed ? "展开分区" : "折叠分区";
      collapseBtn.onclick = (e) => {
        e.stopPropagation();
        onToggleCollapse();
      };
    }

    leftEl.createEl("h2", {
      text: def.title
    });

    if (hasData && def.badgeText) {
      leftEl.createSpan({
        cls: "bangumi-dashboard-badge",
        text: def.badgeText
      });
    }

    if (!hasData) {
      leftEl.createSpan({
        cls: "bangumi-dashboard-empty-inline",
        text: def.emptyText
      });
    }

    const rightEl = headerEl.createDiv("bangumi-dashboard-section-header-right");

    if (def.isCollection) {
      const manageBtn = rightEl.createEl("button", {
        cls: "bangumi-dashboard-action-btn",
        text: "管理"
      });
      manageBtn.title = "管理片单中的动画条目";
      manageBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof onManage === "function") {
          onManage();
        }
      };

      const editBtn = rightEl.createEl("button", {
        cls: "bangumi-dashboard-action-btn",
        text: "编辑"
      });
      editBtn.title = "编辑片单名称与显示模式";
      editBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof onEdit === "function") {
          onEdit();
        }
      };

      const deleteBtn = rightEl.createEl("button", {
        cls: "bangumi-dashboard-action-btn",
        text: "删除"
      });
      deleteBtn.title = "删除此个人片单";
      deleteBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof onDelete === "function") {
          onDelete();
        }
      };
    } else if (def.isCustom) {
      const editBtn = rightEl.createEl("button", {
        cls: "bangumi-dashboard-action-btn",
        text: "编辑"
      });
      editBtn.title = "编辑此自定义查询分区";
      editBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof onEdit === "function") {
          onEdit();
        }
      };

      const deleteBtn = rightEl.createEl("button", {
        cls: "bangumi-dashboard-action-btn",
        text: "删除"
      });
      deleteBtn.title = "删除此自定义查询分区";
      deleteBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof onDelete === "function") {
          onDelete();
        }
      };
    }

    const hideBtn = rightEl.createEl("button", {
      cls: "bangumi-dashboard-action-btn",
      text: "隐藏"
    });
    hideBtn.title = "隐藏此分区（可在底部或设置中恢复）";
    hideBtn.onclick = (e) => {
      e.stopPropagation();
      onHide();
    };

    headerEl.onclick = (e) => {
      if (suppressHeaderClick) {
        suppressHeaderClick = false;
        return;
      }
      if (e.target.closest("button") || e.target === dragHandle) {
        return;
      }
      if (hasData) {
        onToggleCollapse();
      }
    };

    if (hasData && !isCollapsed) {
      const bodyEl = sectionEl.createDiv("bangumi-dashboard-section-body");
      def.renderBody(bodyEl);
    }

    return sectionEl;
  }

  async resetScoreDashboardLayout(container, options = {}) {
    this.settings.dashboardSectionOrder = [];
    this.settings.dashboardSectionCollapsed = {};
    this.settings.dashboardSectionHidden = {};
    this.settings.homeStageSections = {
      live: true,
      pick: true,
      feed: true,
      lists: true
    };
    if (!Array.isArray(this.settings.customQuerySections) || this.settings.customQuerySections.length === 0) {
      this.settings.customQuerySections = [Object.assign({}, DEFAULT_PRESET_QUERY_SECTION)];
    }
    await this.saveSettings();
    if (container) {
      await this.renderScoreDashboard(container, options);
    }
    new Notice("已恢复番剧档案馆默认布局。");
  }

  getDashboardScrollParent(el) {
    if (!el) return null;
    let curr = el.parentElement;
    while (curr) {
      if (
        curr.classList &&
        (curr.classList.contains("bangumi-score-dashboard-view") ||
          curr.classList.contains("view-content") ||
          curr.classList.contains("markdown-preview-view") ||
          curr.classList.contains("cm-scroller"))
      ) {
        return curr;
      }
      try {
        if (typeof window !== "undefined" && window.getComputedStyle) {
          const style = window.getComputedStyle(curr);
          const overflowY = style.overflowY;
          if (
            (overflowY === "auto" || overflowY === "scroll") &&
            curr.scrollHeight > curr.clientHeight
          ) {
            return curr;
          }
        }
      } catch (e) {
        // ignore
      }
      curr = curr.parentElement;
    }
    return el.ownerDocument ? (el.ownerDocument.scrollingElement || el.ownerDocument.documentElement) : null;
  }

  async renderScoreDashboard(container, options = {}) {
    this.ensureScoreDashboardStyles();
    return await curatorDesk.renderCuratorDesk(this, container, options, {
      openSetEpisodesModal: (item) => new SetEpisodesModal(this.app, this, item).open(),
      openQuickAddTagModal: (item) => new QuickAddTagModal(this.app, this, item).open(),
      openTrendModal: (item) => {
        if (!item?.subjectId) {
          new Notice("该动画未关联有效的 Bangumi 编号，无法获取 Netaba 趋势。");
          return;
        }
        new NetabaTrendModal(this.app, this, item).open();
      }
    });
  }

  async refreshScoreDashboard(force) {
    if (
      !force &&
      this.settings.dashboardAutoRefresh === false
    ) {
      return;
    }

    const file = await this.ensureScoreDashboard(
      false
    );

    if (!file) {
      return;
    }

    const content = await this.app.vault.read(
      file
    );

    const marker =
      "<!-- bangumi-dashboard-refresh:" +
      Date.now() +
      " -->";

    const updated = content.includes(
      "<!-- bangumi-dashboard-refresh:"
    )
      ? content.replace(
          /<!-- bangumi-dashboard-refresh:[\s\S]*?-->/,
          marker
        )
      : content.trimEnd() +
        "\n\n" +
        marker +
        "\n";

    if (updated !== content) {
      await this.app.vault.modify(
        file,
        updated
      );
    }
  }

  ensureScoreDashboardStyles() {
    if (typeof document === "undefined") return;
    if (document.getElementById("bangumi-score-dashboard-style")) return;
    this.registerScoreDashboardStyles();
  }

  registerScoreDashboardStyles() {
    if (typeof document === "undefined") {
      return;
    }
    const styleId =
      "bangumi-score-dashboard-style";

    const oldStyle =
      document.getElementById(styleId);

    if (oldStyle) {
      oldStyle.remove();
    }

    const style = document.createElement("style");

    style.id = styleId;

    style.textContent = [
      ".bangumi-score-dashboard{max-width:1180px;margin:0 auto;padding:8px 0 28px;}",
      ".bangumi-dashboard-header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:8px 0 18px;padding:20px 22px;border:1px solid var(--background-modifier-border);border-radius:16px;background:linear-gradient(135deg,var(--background-secondary),var(--background-primary));}",
      ".bangumi-dashboard-header-main{flex:1;min-width:240px;}",
      ".bangumi-dashboard-header h1{margin:0 0 6px;font-size:1.65em;}",
      ".bangumi-dashboard-subtitle{color:var(--text-muted);font-size:.9em;}",
      ".bangumi-dashboard-header-actions{display:flex;align-items:center;gap:8px;flex-shrink:0;}",
      ".bangumi-dashboard-header-btn{cursor:pointer;padding:6px 14px;font-size:.88em;font-weight:600;border-radius:8px;border:1px solid var(--interactive-accent);background:var(--interactive-accent);color:var(--text-on-accent);transition:opacity .15s ease;}",
      ".bangumi-dashboard-header-btn:hover{opacity:.9;}",
      ".bangumi-dashboard-compat-banner{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 14px;margin:0 0 16px;border-radius:10px;border:1px solid color-mix(in srgb,var(--interactive-accent) 25%,var(--background-modifier-border));background:color-mix(in srgb,var(--interactive-accent) 6%,var(--background-secondary));font-size:.84em;color:var(--text-normal);}",
      ".bangumi-dashboard-compat-text{flex:1;min-width:0;}",
      ".bangumi-dashboard-compat-actions{display:flex;gap:8px;flex-shrink:0;}",
      ".bangumi-dashboard-compat-btn{cursor:pointer;padding:3px 10px;font-size:.85em;border-radius:6px;border:1px solid var(--interactive-accent);background:var(--interactive-accent);color:var(--text-on-accent);}",
      ".bangumi-dashboard-compat-reset-btn{cursor:pointer;padding:3px 10px;font-size:.85em;border-radius:6px;border:1px solid var(--background-modifier-border);background:transparent;color:var(--text-muted);}",
      ".bangumi-dashboard-compat-reset-btn:hover{background:var(--background-modifier-hover);color:var(--text-normal);}",
      ".bangumi-dashboard-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 18px;}",
      ".bangumi-dashboard-card{padding:16px;border:1px solid var(--background-modifier-border);border-radius:14px;background:var(--background-secondary);}",
      ".bangumi-dashboard-card-label{color:var(--text-muted);font-size:.82em;margin-bottom:7px;}",
      ".bangumi-dashboard-card-value{font-size:1.65em;font-weight:700;font-variant-numeric:tabular-nums;}",
      ".bangumi-dashboard-sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start;}",
      ".bangumi-dashboard-rank-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start;}",
      ".bangumi-dashboard-section{margin:0 0 16px;padding:16px;border:1px solid var(--background-modifier-border);border-radius:14px;background:var(--background-primary);transition:border-color .15s ease,box-shadow .15s ease,opacity .15s ease;}",
      ".bangumi-dashboard-section.span-full{grid-column:1 / -1;}",
      ".bangumi-dashboard-section.is-empty{grid-column:1 / -1;padding:9px 14px;margin-bottom:8px;border-style:dashed;border-color:var(--background-modifier-border);background:var(--background-secondary-alt);opacity:.75;}",
      ".bangumi-dashboard-section.is-empty:hover{opacity:.95;}",
      ".bangumi-dashboard-section.is-empty .bangumi-dashboard-section-header{margin-bottom:0;}",
      ".bangumi-dashboard-section.is-empty h2{font-size:.92em;font-weight:500;color:var(--text-muted);}",
      ".bangumi-dashboard-empty-inline{font-size:.82em;color:var(--text-faint);margin-left:8px;}",
      ".bangumi-dashboard-section-header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;user-select:none;}",
      ".bangumi-dashboard-section.is-collapsed .bangumi-dashboard-section-header{margin-bottom:0;}",
      ".bangumi-dashboard-section-header-left{display:flex;align-items:center;gap:7px;min-width:0;flex:1;}",
      ".bangumi-dashboard-section-header-left h2{margin:0;font-size:1.08em;cursor:pointer;}",
      ".bangumi-dashboard-drag-handle{cursor:grab;color:var(--text-faint);display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:4px;font-size:12px;line-height:1;}",
      ".bangumi-dashboard-drag-handle:hover{color:var(--text-normal);background:var(--background-modifier-hover);}",
      ".bangumi-dashboard-drag-handle:active{cursor:grabbing;}",
      ".bangumi-dashboard-collapse-btn{cursor:pointer;color:var(--text-muted);font-size:10px;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;border-radius:4px;transition:transform .15s ease;}",
      ".bangumi-dashboard-collapse-btn:hover{color:var(--text-normal);background:var(--background-modifier-hover);}",
      ".bangumi-dashboard-badge{font-size:.72em;padding:1px 7px;border-radius:999px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);color:var(--text-muted);font-weight:500;white-space:nowrap;}",
      ".bangumi-dashboard-section-header-right{display:flex;align-items:center;gap:6px;flex-shrink:0;}",
      ".bangumi-dashboard-action-btn{cursor:pointer;font-size:.75em;padding:2px 7px;border:1px solid var(--background-modifier-border);border-radius:6px;background:transparent;color:var(--text-muted);transition:all .15s ease;}",
      ".bangumi-dashboard-action-btn:hover{color:var(--text-normal);background:var(--background-modifier-hover);}",
      ".bangumi-dashboard-section.is-dragging{opacity:.35;}",
      ".bangumi-dashboard-section.drag-over-indicator{border-color:var(--interactive-accent);box-shadow:0 0 0 2px var(--interactive-accent);}",
      ".bangumi-dashboard-restore-bar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 14px;margin:8px 0 18px;border-radius:10px;border:1px dashed var(--background-modifier-border);background:var(--background-secondary);font-size:.83em;color:var(--text-muted);}",
      ".bangumi-dashboard-restore-chip{cursor:pointer;padding:2px 9px;border-radius:999px;border:1px solid var(--background-modifier-border);background:var(--background-primary);color:var(--text-normal);font-size:.9em;}",
      ".bangumi-dashboard-restore-chip:hover{border-color:var(--interactive-accent);color:var(--interactive-accent);}",
      ".bangumi-dashboard-restore-all{margin-left:auto;}",
      ".bangumi-dashboard-empty{margin:0;color:var(--text-muted);}",
      ".bangumi-dashboard-rank-list{display:flex;flex-direction:column;gap:10px;}",
      ".bangumi-dashboard-rank-row{display:flex;gap:10px;padding:10px;border-radius:10px;background:var(--background-secondary);transition:background-color .15s ease;}",
      ".bangumi-dashboard-rank-row:hover{background:var(--background-modifier-hover);}",
      ".bangumi-dashboard-rank-index{display:flex;align-items:center;justify-content:center;flex:0 0 28px;height:28px;border-radius:50%;background:var(--interactive-accent);color:var(--text-on-accent);font-size:.85em;font-weight:700;}",
      ".bangumi-dashboard-rank-content{min-width:0;flex:1;}",
      ".bangumi-dashboard-rank-title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;}",
      ".bangumi-dashboard-rank-title-row a{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}",
      ".bangumi-dashboard-score{flex:0 0 auto;color:var(--interactive-accent);font-weight:700;font-variant-numeric:tabular-nums;}",
      ".bangumi-dashboard-score-none{color:var(--text-muted);font-weight:normal;}",
      ".bangumi-dashboard-bar-track{height:7px;overflow:hidden;margin:8px 0 6px;border-radius:999px;background:var(--background-modifier-border);}",
      ".bangumi-dashboard-bar{height:100%;min-width:2px;border-radius:inherit;background:linear-gradient(90deg,var(--interactive-accent),var(--color-accent-2));}",
      ".bangumi-dashboard-rank-meta{color:var(--text-muted);font-size:.8em;}",
      ".bangumi-dashboard-distribution{display:flex;flex-direction:column;gap:10px;}",
      ".bangumi-dashboard-distribution-row{display:grid;grid-template-columns:42px minmax(0,1fr) 30px;gap:10px;align-items:center;}",
      ".bangumi-dashboard-distribution-label,.bangumi-dashboard-distribution-count{font-size:.85em;font-variant-numeric:tabular-nums;color:var(--text-muted);}",
      ".bangumi-dashboard-distribution-count{text-align:right;}",
      ".bangumi-dashboard-distribution-track{height:11px;overflow:hidden;border-radius:999px;background:var(--background-secondary);}",
      ".bangumi-dashboard-distribution-bar{height:100%;min-width:2px;border-radius:inherit;background:linear-gradient(90deg,var(--color-blue),var(--interactive-accent));}",
      ".bangumi-dashboard-state-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;}",
      ".bangumi-dashboard-state-card{padding:13px;border-radius:10px;background:var(--background-secondary);}",
      ".bangumi-dashboard-state-label{color:var(--text-muted);font-size:.84em;margin-bottom:5px;}",
      ".bangumi-dashboard-state-value{font-size:1.35em;font-weight:700;font-variant-numeric:tabular-nums;}",
      ".bangumi-dashboard-custom-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:14px;padding:4px 0;}",
      ".bangumi-grid-card{position:relative;display:flex;flex-direction:column;border-radius:10px;overflow:hidden;background:var(--background-secondary);border:1px solid var(--background-modifier-border);cursor:pointer;transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease;}",
      ".bangumi-grid-card:hover{transform:translateY(-3px);box-shadow:0 6px 16px rgba(0,0,0,.15);border-color:var(--interactive-accent);}",
      ".bangumi-grid-poster-wrap{position:relative;width:100%;aspect-ratio:2/3;background:var(--background-secondary-alt);overflow:hidden;display:flex;align-items:center;justify-content:center;}",
      ".bangumi-grid-poster{width:100%;height:100%;object-fit:cover;display:block;}",
      ".bangumi-grid-poster-placeholder{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px 8px;text-align:center;background:var(--background-secondary-alt);color:var(--text-faint);user-select:none;}",
      ".bangumi-grid-poster-icon{font-size:24px;margin-bottom:4px;opacity:.7;}",
      ".bangumi-grid-poster-text{font-size:.76em;line-height:1.25;max-height:3em;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}",
      ".bangumi-grid-state-badge{position:absolute;top:6px;left:6px;padding:2px 6px;font-size:.72em;font-weight:600;border-radius:4px;background:rgba(0,0,0,.68);color:#fff;backdrop-filter:blur(4px);z-index:2;pointer-events:none;}",
      ".bangumi-grid-state-badge.is-interactive{pointer-events:auto;cursor:pointer;transition:transform .12s ease,filter .12s ease;}",
      ".bangumi-grid-state-badge.is-interactive:hover{transform:scale(1.06);filter:brightness(1.15);}",
      ".bangumi-grid-state-badge.is-已看{background:rgba(56,120,96,.88);}",
      ".bangumi-grid-state-badge.is-在看{background:rgba(50,94,140,.88);}",
      ".bangumi-grid-state-badge.is-想看{background:rgba(156,109,54,.88);}",
      ".bangumi-grid-state-badge.is-抛弃{background:rgba(154,75,67,.86);}",
      ".bangumi-grid-state-badge.is-未设置{background:rgba(118,112,106,.82);}",
      ".bangumi-grid-score-badge{position:absolute;top:6px;right:6px;padding:2px 6px;font-size:.75em;font-weight:700;border-radius:4px;background:var(--interactive-accent);color:var(--text-on-accent);box-shadow:0 2px 4px rgba(0,0,0,.2);z-index:2;pointer-events:none;font-variant-numeric:tabular-nums;}",
      ".bangumi-grid-score-badge.is-interactive{pointer-events:auto;cursor:pointer;transition:transform .12s ease,filter .12s ease;}",
      ".bangumi-grid-score-badge.is-interactive:hover{transform:scale(1.06);filter:brightness(1.15);}",
      ".bangumi-grid-ep-bar{position:absolute;bottom:0;left:0;right:0;height:26px;display:flex;align-items:center;justify-content:space-between;padding:0 5px;background:linear-gradient(180deg,rgba(0,0,0,0.3) 0%,rgba(0,0,0,0.85) 100%);backdrop-filter:blur(3px);color:#fff;font-size:11px;z-index:3;}",
      ".bangumi-grid-ep-btn{cursor:pointer;width:20px;height:20px;padding:0;border:1px solid rgba(255,255,255,0.28);border-radius:3px;background:rgba(255,255,255,0.18);color:#fff;font-size:13px;font-weight:bold;line-height:1;display:inline-flex;align-items:center;justify-content:center;transition:background-color .12s ease,border-color .12s ease;}",
      ".bangumi-grid-ep-btn:hover{background:var(--interactive-accent);border-color:var(--interactive-accent);}",
      ".bangumi-grid-ep-label{cursor:pointer;font-family:var(--font-monospace);white-space:nowrap;padding:0 3px;text-shadow:0 1px 2px rgba(0,0,0,0.85);font-weight:500;transition:color .12s ease;}",
      ".bangumi-grid-ep-label:hover{color:var(--text-accent);text-decoration:underline;}",
      ".bangumi-grid-info{padding:8px 10px 10px;display:flex;flex-direction:column;min-width:0;}",
      ".bangumi-grid-title{font-size:.88em;font-weight:600;color:var(--text-normal);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;word-break:break-word;line-height:1.34;min-height:2.68em;}",
      ".bangumi-grid-meta{font-size:.76em;color:var(--text-muted);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
      ".bangumi-grid-tags-row{display:flex;flex-wrap:wrap;gap:3px;margin-top:5px;align-items:center;}",
      ".bangumi-grid-tag-chip{font-size:10px;padding:1px 5px;border-radius:3px;background:var(--background-secondary-alt);color:var(--text-muted);border:1px solid var(--background-modifier-border);display:inline-flex;align-items:center;gap:2px;line-height:1.2;}",
      ".bangumi-grid-tag-del{cursor:pointer;color:var(--text-muted);margin-left:2px;transition:color .12s ease;}",
      ".bangumi-grid-tag-del:hover{color:var(--text-error);font-weight:bold;}",
      ".bangumi-grid-add-tag-btn{font-size:11px;padding:0 5px;height:18px;border-radius:3px;border:1px dashed var(--background-modifier-border);background:transparent;color:var(--text-muted);cursor:pointer;line-height:1;display:inline-flex;align-items:center;justify-content:center;transition:all .12s ease;}",
      ".bangumi-grid-add-tag-btn:hover{border-color:var(--interactive-accent);color:var(--interactive-accent);}",
      ".bangumi-list-state-pill{display:inline-block;padding:1px 6px;border-radius:3px;font-size:11px;cursor:pointer;background:var(--background-secondary-alt);border:1px solid var(--background-modifier-border);color:var(--text-muted);margin-right:4px;transition:opacity .12s ease;}",
      ".bangumi-list-state-pill:hover{opacity:.85;border-color:var(--interactive-accent);color:var(--interactive-accent);}",
      ".bangumi-list-ep-control{display:inline-flex;align-items:center;gap:3px;margin:0 4px;font-size:11px;vertical-align:middle;}",
      ".bangumi-list-ep-btn{width:18px;height:18px;padding:0;border:1px solid var(--background-modifier-border);border-radius:3px;background:var(--background-secondary);color:var(--text-muted);font-size:12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;line-height:1;transition:all .12s ease;}",
      ".bangumi-list-ep-btn:hover{background:var(--interactive-accent);border-color:var(--interactive-accent);color:var(--text-on-accent);}",
      ".bangumi-list-ep-label{cursor:pointer;font-family:var(--font-monospace);padding:0 2px;}",
      ".bangumi-list-ep-label:hover{color:var(--text-accent);text-decoration:underline;}",
      ".bangumi-dashboard-score.is-interactive{cursor:pointer;transition:transform .12s ease,opacity .12s ease;}",
      ".bangumi-dashboard-score.is-interactive:hover{opacity:.85;transform:scale(1.05);}",
      ".bangumi-modal-subtitle{color:var(--text-muted);font-size:.9em;margin:-8px 0 16px;}",
      ".bangumi-ep-shortcuts button{cursor:pointer;font-size:.85em;padding:4px 10px;border-radius:6px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);color:var(--text-normal);transition:all .12s ease;}",
      ".bangumi-ep-shortcuts button:hover{background:var(--background-modifier-hover);border-color:var(--interactive-accent);color:var(--interactive-accent);}",
      ".bangumi-custom-query-modal .setting-item{padding:10px 0;}",
      ".bangumi-custom-collection-modal .setting-item{padding:10px 0;}",
      ".bangumi-collection-empty{padding:24px 12px;text-align:center;color:var(--text-muted);display:flex;flex-direction:column;align-items:center;gap:10px;}",
      ".bangumi-collection-empty-add-btn{cursor:pointer;padding:4px 14px;font-size:12px;font-weight:600;border-radius:6px;border:1px solid var(--interactive-accent);background:var(--interactive-accent);color:var(--text-on-accent);transition:opacity .15s ease;}",
      ".bangumi-collection-empty-add-btn:hover{opacity:.9;}",
      ".bangumi-grid-shelf-action-row{display:flex;justify-content:flex-end;margin-top:6px;}",
      ".bangumi-grid-shelf-del-btn{cursor:pointer;font-size:10px;padding:2px 6px;border-radius:4px;border:1px solid var(--background-modifier-border);background:var(--background-secondary-alt);color:var(--text-muted);transition:all .12s ease;}",
      ".bangumi-grid-shelf-del-btn:hover{color:var(--text-error);border-color:var(--text-error);}",
      ".bangumi-list-remove-btn{cursor:pointer;font-size:11px;padding:1px 6px;border-radius:3px;border:1px solid var(--background-modifier-border);background:transparent;color:var(--text-muted);margin-left:auto;transition:all .12s ease;}",
      ".bangumi-list-remove-btn:hover{color:var(--text-error);border-color:var(--text-error);}",
      ".bangumi-collection-manager-row{transition:background-color .12s ease;}",
      ".bangumi-collection-manager-row:hover{background:var(--background-modifier-hover);}",
      ".bangumi-manager-mini-btn{cursor:pointer;padding:1px 6px;font-size:11px;border-radius:4px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);color:var(--text-normal);line-height:1.2;transition:all .12s ease;}",
      ".bangumi-manager-mini-btn:hover{border-color:var(--interactive-accent);color:var(--interactive-accent);}",
      ".bangumi-manager-mini-btn.mod-cta{background:var(--interactive-accent);color:var(--text-on-accent);border-color:var(--interactive-accent);}",
      ".bangumi-manager-mini-btn.mod-cta:hover{opacity:.9;}",
      ".bangumi-manager-mini-btn.mod-warning:hover{color:var(--text-error);border-color:var(--text-error);}",
      ".bangumi-collection-panel{border:1px solid var(--background-modifier-border);border-radius:8px;padding:12px;background:var(--background-primary);display:flex;flex-direction:column;}",
      ".bangumi-collection-panel-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid var(--background-modifier-border);font-size:.9em;}",
      ".bangumi-collection-panel-empty{color:var(--text-muted);font-size:.85em;padding:24px 10px;text-align:center;}",
      ".bangumi-collection-more-hint{font-size:11px;color:var(--text-faint);text-align:center;padding:6px;}",
      ".bangumi-score-dashboard-view{padding:0 18px 24px;overflow:auto;container-type:inline-size;container-name:curator-desk-outer;}",
      ".bangumi-dashboard-view-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 0 10px;}",
      ".bangumi-dashboard-view-toolbar h2{margin:0;font-size:1.15em;}",
      ".bangumi-dashboard-view-controls{display:flex;gap:8px;flex-wrap:wrap;}",
      ".bangumi-analytics-stat-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 16px;}",
      ".bangumi-analytics-stat-card{padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-analytics-stat-label{color:var(--text-muted);font-size:.82em;margin-bottom:6px;}",
      ".bangumi-analytics-stat-value{font-size:1.35em;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text-normal);}",
      ".bangumi-analytics-stat-sub{color:var(--text-faint);font-size:.76em;margin-top:4px;}",
      ".bangumi-stacked-bar-wrap{margin-top:14px;padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-stacked-bar-title{font-size:.88em;font-weight:600;margin-bottom:10px;color:var(--text-normal);}",
      ".bangumi-stacked-bar{display:flex;height:14px;border-radius:999px;overflow:hidden;background:var(--background-modifier-border);}",
      ".bangumi-stacked-segment{height:100%;transition:width .2s ease;min-width:2px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.22);}",
      ".bangumi-stacked-segment.is-state-已看,.curator-watchstate-seg.is-completed{background:linear-gradient(90deg,#387860,#5ca489);}",
      ".bangumi-stacked-segment.is-state-在看,.curator-watchstate-seg.is-watching{background:linear-gradient(90deg,#325e8c,#568bc2);}",
      ".bangumi-stacked-segment.is-state-想看,.curator-watchstate-seg.is-plan{background:linear-gradient(90deg,#9c6d36,#c89652);}",
      ".bangumi-stacked-segment.is-state-抛弃,.curator-watchstate-seg.is-dropped{background:linear-gradient(90deg,#9a4b43,#bf6b61);}",
      ".bangumi-stacked-segment.is-state-未设置{background:linear-gradient(90deg,#76706a,#969088);}",
      ".bangumi-stacked-legend{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px;font-size:.8em;color:var(--text-muted);}",
      ".bangumi-stacked-legend-item{display:inline-flex;align-items:center;gap:6px;}",
      ".bangumi-legend-dot{width:14px;height:8px;border-radius:999px;display:inline-block;flex-shrink:0;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.22),0 1px 2px rgba(24,18,12,0.14);}",
      ".bangumi-legend-dot.is-state-已看{background:linear-gradient(90deg,#387860,#5ca489);}",
      ".bangumi-legend-dot.is-state-在看{background:linear-gradient(90deg,#325e8c,#568bc2);}",
      ".bangumi-legend-dot.is-state-想看{background:linear-gradient(90deg,#9c6d36,#c89652);}",
      ".bangumi-legend-dot.is-state-抛弃{background:linear-gradient(90deg,#9a4b43,#bf6b61);}",
      ".bangumi-legend-dot.is-state-未设置{background:linear-gradient(90deg,#76706a,#969088);}",
      ".bangumi-year-chart-wrap{margin-bottom:16px;padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-year-chart-title{font-size:.88em;font-weight:600;margin-bottom:12px;color:var(--text-normal);}",
      ".bangumi-year-chart{display:flex;align-items:flex-end;gap:10px;height:120px;padding:10px 6px 0;overflow-x:auto;}",
      ".bangumi-year-col{flex:1;min-width:32px;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;}",
      ".bangumi-year-count{font-size:.75em;color:var(--text-muted);margin-bottom:4px;font-variant-numeric:tabular-nums;}",
      ".bangumi-year-bar-track{width:100%;max-width:28px;height:80px;display:flex;align-items:flex-end;border-radius:4px 4px 0 0;background:rgba(128,128,128,0.1);}",
      ".bangumi-year-bar{width:100%;border-radius:4px 4px 0 0;background:linear-gradient(180deg,var(--interactive-accent),var(--color-accent-2, var(--interactive-accent)));transition:height .25s ease;}",
      ".bangumi-year-label{font-size:.76em;color:var(--text-muted);margin-top:6px;white-space:nowrap;font-family:var(--font-monospace);}",
      ".bangumi-season-wrap{padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-season-title{font-size:.88em;font-weight:600;margin-bottom:10px;color:var(--text-normal);}",
      ".bangumi-season-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;}",
      ".bangumi-season-card{padding:10px 12px;border-radius:8px;background:var(--background-primary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-season-label{font-size:.8em;color:var(--text-muted);margin-bottom:4px;}",
      ".bangumi-season-value{font-size:1.2em;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text-normal);}",
      ".bangumi-score-delta-summary{padding:16px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);margin-bottom:16px;}",
      ".bangumi-delta-summary-top{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:12px;}",
      ".bangumi-delta-stat-box{display:flex;flex-direction:column;}",
      ".bangumi-delta-stat-label{font-size:.8em;color:var(--text-muted);margin-bottom:4px;}",
      ".bangumi-delta-stat-val{font-size:1.35em;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text-normal);}",
      ".bangumi-delta-stat-val.mod-accent{color:#8f683d;}",
      ".bangumi-delta-summary-bottom{padding-top:10px;border-top:1px dashed var(--background-modifier-border);}",
      ".bangumi-delta-trait-badge{display:inline-block;padding:4px 12px;border-radius:6px;font-size:.85em;font-weight:500;line-height:1.4;}",
      ".bangumi-delta-trait-badge.is-generous{background:rgba(56,120,96,0.14);color:#387860;border:1px solid rgba(56,120,96,0.32);}",
      ".bangumi-delta-trait-badge.is-balanced{background:rgba(50,94,140,0.14);color:#325e8c;border:1px solid rgba(50,94,140,0.32);}",
      ".bangumi-delta-trait-badge.is-strict{background:rgba(156,109,54,0.14);color:#9c6d36;border:1px solid rgba(156,109,54,0.32);}",
      ".bangumi-delta-lists-wrap{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;}",
      ".bangumi-delta-panel{padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-delta-panel-title{font-size:.9em;font-weight:600;margin-bottom:12px;color:var(--text-normal);}",
      ".bangumi-delta-list{display:flex;flex-direction:column;gap:8px;}",
      ".bangumi-delta-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;background:var(--background-primary);border:1px solid var(--background-modifier-border);font-size:.85em;}",
      ".bangumi-delta-index{flex:0 0 20px;height:20px;display:flex;align-items:center;justify-content:center;border-radius:50%;background:var(--background-secondary-alt);color:var(--text-muted);font-size:.78em;font-weight:bold;}",
      ".bangumi-delta-name-col{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
      ".bangumi-delta-name-col a{font-weight:500;color:var(--text-normal);}",
      ".bangumi-delta-score-col{display:flex;gap:8px;font-size:.8em;color:var(--text-muted);flex-shrink:0;font-variant-numeric:tabular-nums;}",
      ".bangumi-delta-personal-score{color:#8f683d;font-weight:700;}",
      ".bangumi-delta-bgm-score{color:var(--text-muted);}",
      ".bangumi-delta-pill{padding:2px 8px;border-radius:999px;font-size:.78em;font-weight:700;font-variant-numeric:tabular-nums;flex-shrink:0;}",
      ".bangumi-delta-pill.is-plus{background:rgba(56,120,96,0.14);color:#387860;border:1px solid rgba(56,120,96,0.32);}",
      ".bangumi-delta-pill.is-minus{background:rgba(154,75,67,0.14);color:#9a4b43;border:1px solid rgba(154,75,67,0.32);}",
      ".bangumi-studio-type-wrap{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;}",
      ".bangumi-studio-section,.bangumi-type-section{padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);}",
      ".bangumi-analytics-sub-title{font-size:.9em;font-weight:600;margin-bottom:12px;color:var(--text-normal);}",
      ".bangumi-studio-list{display:flex;flex-direction:column;gap:7px;}",
      ".bangumi-studio-row{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:7px;background:var(--background-primary);border:1px solid var(--background-modifier-border);font-size:.85em;}",
      ".bangumi-studio-rank{flex:0 0 18px;font-size:.8em;font-weight:bold;color:var(--text-muted);text-align:center;}",
      ".bangumi-studio-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;}",
      ".bangumi-studio-count-badge{font-size:.78em;padding:1px 7px;border-radius:999px;background:var(--background-secondary-alt);border:1px solid var(--background-modifier-border);color:var(--text-muted);}",
      ".bangumi-studio-score-badge{font-size:.78em;padding:1px 7px;border-radius:999px;background:rgba(143,104,61,0.14);color:#8f683d;font-weight:600;}",
      ".bangumi-type-list{display:flex;flex-direction:column;gap:10px;}",
      ".bangumi-type-row{display:grid;grid-template-columns:60px minmax(0,1fr) 72px;gap:10px;align-items:center;font-size:.85em;}",
      ".bangumi-type-label{color:var(--text-muted);white-space:nowrap;}",
      ".bangumi-type-track{height:10px;border-radius:999px;background:color-mix(in srgb,#8f683d 12%,var(--background-primary));overflow:hidden;}",
      ".bangumi-type-bar{height:100%;border-radius:inherit;background:linear-gradient(90deg,#8f683d,#c89b62);transition:width .24s ease;}",
      ".bangumi-type-bar.is-type-original{background:linear-gradient(90deg,#9c6b2e,#d4a350);}",
      ".bangumi-type-bar.is-type-manga{background:linear-gradient(90deg,#355f8a,#5d91c4);}",
      ".bangumi-type-bar.is-type-novel{background:linear-gradient(90deg,#387860,#5da489);}",
      ".bangumi-type-bar.is-type-game{background:linear-gradient(90deg,#7d5678,#a6789f);}",
      ".bangumi-type-bar.is-type-other{background:linear-gradient(90deg,#787066,#9b9286);}",
      ".bangumi-type-count{font-size:.8em;color:var(--text-muted);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}",
      "@container (max-width:800px){.bangumi-dashboard-cards{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-dashboard-sections{grid-template-columns:1fr;}.bangumi-dashboard-rank-grid{grid-template-columns:1fr;}.bangumi-dashboard-state-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-dashboard-compat-banner{flex-direction:column;align-items:flex-start;}.bangumi-dashboard-custom-grid{grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:10px;}.bangumi-collection-manager-panels{grid-template-columns:1fr !important;}.bangumi-analytics-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-season-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-delta-summary-top{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-delta-lists-wrap{grid-template-columns:1fr;}.bangumi-studio-type-wrap{grid-template-columns:1fr;}}",
      "@container (max-width:480px){.bangumi-dashboard-cards{grid-template-columns:1fr;}.bangumi-dashboard-state-grid{grid-template-columns:1fr;}.bangumi-dashboard-custom-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}.bangumi-analytics-stat-grid{grid-template-columns:1fr;}.bangumi-season-grid{grid-template-columns:1fr;}.bangumi-delta-summary-top{grid-template-columns:1fr;}}",
      "@media (max-width:800px){.bangumi-dashboard-cards{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-dashboard-sections{grid-template-columns:1fr;}.bangumi-dashboard-rank-grid{grid-template-columns:1fr;}.bangumi-dashboard-state-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-dashboard-compat-banner{flex-direction:column;align-items:flex-start;}.bangumi-dashboard-custom-grid{grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px;}.bangumi-collection-manager-panels{grid-template-columns:1fr !important;}.bangumi-analytics-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-season-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-delta-summary-top{grid-template-columns:repeat(2,minmax(0,1fr));}.bangumi-delta-lists-wrap{grid-template-columns:1fr;}.bangumi-studio-type-wrap{grid-template-columns:1fr;}}",
      "@media (max-width:460px){.bangumi-dashboard-cards{grid-template-columns:1fr;}.bangumi-dashboard-state-grid{grid-template-columns:1fr;}.bangumi-dashboard-custom-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;}.bangumi-analytics-stat-grid{grid-template-columns:1fr;}.bangumi-season-grid{grid-template-columns:1fr;}.bangumi-delta-summary-top{grid-template-columns:1fr;}}",
      ".bangumi-trend-component{padding:14px;border-radius:10px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);margin:12px 0;}",
      ".bangumi-trend-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px;}",
      ".bangumi-trend-header-left{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}",
      ".bangumi-trend-score-badge{font-size:.82em;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(0,123,255,0.12);color:var(--interactive-accent);border:1px solid rgba(0,123,255,0.25);}",
      ".bangumi-trend-personal-badge{font-size:.82em;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(255,153,0,0.12);color:var(--text-accent, #e5a00d);border:1px solid rgba(255,153,0,0.25);}",
      ".bangumi-trend-toggle-group{display:flex;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:6px;overflow:hidden;padding:2px;}",
      ".bangumi-trend-btn{background:transparent;border:0;padding:3px 10px;font-size:.78em;cursor:pointer;border-radius:4px;color:var(--text-muted);transition:all .15s ease;}",
      ".bangumi-trend-btn.is-active{background:var(--interactive-accent);color:#fff;font-weight:600;}",
      ".bangumi-trend-tooltip{background:var(--background-primary);border:1px solid var(--background-modifier-border);box-shadow:0 6px 18px rgba(0,0,0,0.18);border-radius:8px;padding:8px 12px;font-size:12px;min-width:130px;line-height:1.45;}",
      ".trend-tip-date{font-weight:600;color:var(--text-normal);margin-bottom:2px;}",
      ".trend-tip-score{font-size:14px;font-weight:700;color:var(--interactive-accent);}",
      ".trend-tip-score .score-label{font-size:11px;font-weight:normal;color:var(--text-muted);}",
      ".trend-tip-meta{color:var(--text-muted);font-size:11px;}",
      ".trend-tip-ep{color:var(--color-green, #28a745);font-size:11px;font-weight:600;margin-top:2px;}",
      ".bangumi-grid-local-bar{display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap;}",
      ".bangumi-local-capsule{font-size:.75em;padding:2px 7px;border-radius:4px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:3px;transition:all .15s ease;}",
      ".bangumi-local-capsule.is-synced{background:rgba(40,167,69,0.12);color:var(--color-green, #28a745);border:1px solid rgba(40,167,69,0.25);}",
      ".bangumi-local-capsule.has-new{background:rgba(0,123,255,0.15);color:var(--interactive-accent);border:1px solid rgba(0,123,255,0.3);}",
      ".bangumi-local-capsule.is-missing{background:rgba(235,87,87,0.12);color:var(--text-error);border:1px solid rgba(235,87,87,0.25);}",
      ".bangumi-local-capsule:hover{filter:brightness(1.15);transform:translateY(-1px);}",
      ".bangumi-local-action-btn{font-size:.72em;padding:2px 7px;border-radius:4px;cursor:pointer;background:var(--background-secondary-alt);border:1px solid var(--background-modifier-border);color:var(--text-normal);line-height:1.4;transition:all .15s ease;}",
      ".bangumi-local-action-btn.is-play{background:var(--interactive-accent);color:#fff;border-color:var(--interactive-accent);font-weight:600;}",
      ".bangumi-local-action-btn.is-play:hover{filter:brightness(1.1);}",
      ".bangumi-local-action-btn.is-folder:hover{background:var(--background-modifier-hover);}",
      ".bangumi-grid-ep-btn.is-trend{margin-left:auto;background:rgba(0,123,255,0.12);color:var(--interactive-accent);border:1px solid rgba(0,123,255,0.25);font-size:.78em;padding:2px 6px;}",
      ".bangumi-3d-wrapper{width:100%;height:100%;min-height:640px;position:relative;}",
      ".bangumi-3d-wrapper.is-mobile-3d-fullscreen{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;height:100dvh!important;min-height:0!important;z-index:9999!important;overflow:hidden!important;background:#eae5e1!important;}",
      "body.bangumi-3d-mobile-active .mobile-navbar,body.bangumi-3d-mobile-active .mobile-toolbar{pointer-events:none!important;}",
      curatorDesk.getCuratorDeskStyles()
    ].join("\n");

    document.head.appendChild(style);

    this.register(() => {
      style.remove();
    });
  }

  registerScoreDashboardProcessor() {
    this.registerMarkdownPostProcessor(
      async (element, context) => {
        const dashboards =
          element.querySelectorAll(
            "[data-bangumi-dashboard=true]"
          );

        for (const dashboard of dashboards) {
          await this.renderScoreDashboard(
            dashboard,
            { isMarkdown: true, sourcePath: context && context.sourcePath }
          );
        }
      }
    );
  }

  registerNetabaMarkdownProcessor() {
    this.registerMarkdownPostProcessor(
      async (element, context) => {
        const controls = element.querySelectorAll(
          ".bangumi-netaba-controls"
        );

        if (!controls.length) {
          return;
        }

        const file = this.app.vault.getAbstractFileByPath(
          context.sourcePath
        );

        if (!file) {
          return;
        }

        const content = await this.app.vault.read(file);
        const iframe = element.querySelector(
          'iframe[src*="netaba.re"]'
        );

        for (const control of controls) {
          control.empty();
          control.style.display = "flex";
          control.style.flexWrap = "wrap";
          control.style.gap = "6px";
          control.style.margin = "10px 0 14px";

          const pages = [
            {
              key: "nativeTrend",
              name: "原生趋势图"
            },
            {
              key: "subject",
              name: "当前动画页面"
            },
            {
              key: "season",
              name: "当季动画"
            },
            {
              key: "trending",
              name: "评分趋势"
            },
            {
              key: "history",
              name: "历史分布"
            },
            {
              key: "user",
              name: "个人评分"
            },
            {
              key: "compare",
              name: "动画对比"
            },
            {
              key: "browser",
              name: "在浏览器打开当前页面"
            }
          ];

          for (const page of pages) {
            const button = document.createElement(
              "button"
            );

            button.type = "button";
            button.textContent = page.name;
            button.style.cursor = "pointer";

            button.addEventListener(
              "click",
              async (event) => {
                event.preventDefault();
                event.stopPropagation();

                if (page.key === "nativeTrend") {
                  const parsed = parseFrontmatter(content);
                  const sid = bangumiApi.getSubjectId(cleanValue(parsed?.fields?.BGM链接 || parsed?.fields?.Netaba链接));
                  if (!sid) {
                    new Notice("未找到该动画的有效 Bangumi 编号。");
                    return;
                  }
                  let nativeBox = element.querySelector(".bangumi-native-trend-container");
                  if (!nativeBox) {
                    nativeBox = document.createElement("div");
                    nativeBox.className = "bangumi-native-trend-container";
                    if (iframe && iframe.parentElement) {
                      iframe.parentElement.before(nativeBox);
                    } else {
                      element.appendChild(nativeBox);
                    }
                  }
                  if (iframe && iframe.parentElement) {
                    iframe.parentElement.style.display = "none";
                  }
                  nativeBox.style.display = "block";
                  nativeBox.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-muted);">正在加载原生趋势图……</div>';
                  try {
                    const rawData = await netabaTrendService.fetchSubjectTrendData(this.app, sid);
                    const pScore = this.parseDashboardScore(parsed?.fields?.我的评分);
                    const normData = netabaTrendService.normalizeTrendData(rawData, pScore);
                    netabaTrendService.renderNativeTrendSvg(nativeBox, normData);
                    new Notice("已渲染原生轻量评分趋势图");
                  } catch (e) {
                    nativeBox.innerHTML = `<div style="padding:16px;color:var(--text-error);">加载原生趋势图失败: ${e.message}</div>`;
                  }
                  return;
                }

                // 切回其他 iframe 页面时隐藏原生趋势图并恢复 iframe
                const nativeBox = element.querySelector(".bangumi-native-trend-container");
                if (nativeBox) {
                  nativeBox.style.display = "none";
                }
                if (iframe && iframe.parentElement) {
                  iframe.parentElement.style.display = "";
                }

                if (page.key === "browser") {
                  const currentUrl =
                    iframe?.getAttribute("src") || "";

                  if (currentUrl) {
                    openExternalUrlInSystemBrowser(currentUrl);
                  }

                  return;
                }

                const url =
                  this.getNetabaPageUrlForNote(
                    content,
                    page.key
                  );

                if (!url) {
                  new Notice(
                    "当前设置不足以生成这个 Netaba 页面，请检查用户编号或对比动画设置。",
                    6000
                  );
                  return;
                }

                const newContent =
                  updateNetabaIframeUrl(
                    content,
                    url
                  );

                if (newContent === content) {
                  new Notice(
                    "当前笔记中没有找到可更新的 Netaba 页面。",
                    5000
                  );
                  return;
                }

                await this.app.vault.modify(
                  file,
                  newContent
                );

                if (iframe) {
                  iframe.setAttribute(
                    "src",
                    url
                  );
                }

                new Notice(
                  "已切换为：" +
                  getNetabaPageName(page.key),
                  4000
                );
              }
            );

            control.appendChild(button);
          }

          const tip = document.createElement(
            "div"
          );

          tip.textContent =
            "请使用上方由本插件生成的按钮控制页面。Netaba 网页内部的按钮不受本插件控制，因此点击网页内部的“个人评分”或“实验功能”时，可能会看到与当前动画笔记无关的公共内容。";

          tip.style.width = "100%";
          tip.style.order = "2";
          tip.style.marginTop = "4px";
          tip.style.color = "var(--text-muted)";
          tip.style.fontSize = "0.9em";
          tip.style.lineHeight = "1.5";

          control.appendChild(tip);
        }
      }
    );
  }

  getNetabaPageUrlForNote(content, page) {
    const parsed = parseFrontmatter(content);

    if (!parsed) {
      return "";
    }

    const bgmUrl = cleanValue(
      parsed.fields.BGM链接
    );

    const subjectMatch = bgmUrl.match(
      /\/subject\/(\d+)/i
    );

    const subjectId = subjectMatch
      ? subjectMatch[1]
      : "";

    if (page === "season") {
      return "https://netaba.re/season";
    }

    if (page === "trending") {
      return "https://netaba.re/trending";
    }

    if (page === "history") {
      return "https://netaba.re/history";
    }

    if (page === "user") {
      const userId = String(
        this.settings.netabaUserId || ""
      ).trim();

      return /^\d+$/.test(userId)
        ? "https://netaba.re/user/" + userId
        : "";
    }

    if (page === "compare") {
      const compareMatch = String(
        this.settings.netabaCompareUrl || ""
      ).match(
        /\/subject\/(\d+)/i
      );

      const compareSubjectId = compareMatch
        ? compareMatch[1]
        : "";

      if (!subjectId || !compareSubjectId) {
        return "";
      }

      return (
        "https://netaba.re/" +
        subjectId +
        "/vs/" +
        compareSubjectId
      );
    }

    return subjectId
      ? "https://netaba.re/subject/" + subjectId
      : "";
  }

  async applyNetabaPageToActiveNote(page) {
    const file = this.app.workspace.getActiveFile();

    if (!file || !this.isTargetNote(file)) {
      new Notice(
        "请先打开一篇动画数据笔记。",
        5000
      );
      return;
    }

    const content = await this.app.vault.read(file);
    const url = this.getNetabaPageUrlForNote(
      content,
      page
    );

    if (!url) {
      const parsedCur = parseFrontmatter(content);
      const curSid = bangumiApi.getSubjectId(cleanValue(parsedCur?.fields?.BGM链接));
      if (!curSid && (page === "subject" || page === "compare")) {
        new Notice(
          "当前笔记为自定义动画，未绑定 Bangumi 条目，无法生成该 Netaba 页面。",
          6000
        );
        return;
      }
      new Notice(
        "当前设置不足以生成这个 Netaba 页面，请检查用户编号或对比动画设置。",
        6000
      );
      return;
    }

    const newContent = updateNetabaIframeUrl(
      content,
      url
    );

    if (newContent === content) {
      new Notice(
        "当前笔记中没有找到 Netaba 评分图。",
        5000
      );
      return;
    }

    await this.app.vault.modify(
      file,
      newContent
    );

    new Notice(
      "已切换为：" +
      getNetabaPageName(page),
      4000
    );
  }

  async openNetabaPageInBrowser(page) {
    const file = this.app.workspace.getActiveFile();

    if (!file || !this.isTargetNote(file)) {
      new Notice(
        "请先打开一篇动画数据笔记。",
        5000
      );
      return;
    }

    const content = await this.app.vault.read(file);
    const url = this.getNetabaPageUrlForNote(
      content,
      page
    );

    if (!url) {
      const parsedCur = parseFrontmatter(content);
      const curSid = bangumiApi.getSubjectId(cleanValue(parsedCur?.fields?.BGM链接));
      if (!curSid && (page === "subject" || page === "compare")) {
        new Notice(
          "当前笔记为自定义动画，未绑定 Bangumi 条目，无法生成该 Netaba 页面。",
          6000
        );
        return;
      }
      new Notice(
        "当前设置不足以生成这个 Netaba 页面，请检查用户编号或对比动画设置。",
        6000
      );
      return;
    }

    openExternalUrlInSystemBrowser(url);
  }

  async openNetabaNoteManager() {
    const allItems = await this.collectAnimeItems();
    const items = allItems.filter((it) => Boolean(it.subjectId));

    if (items.length === 0) {
      new Notice(
        allItems.length > 0
          ? "当前动画笔记均为未绑定 Bangumi 条目的自定义动画，暂不支持 Netaba 评分图。"
          : "\u6CA1\u6709\u627E\u5230\u5E26\u6709 bangumi \u6807\u7B7E\u7684\u52A8\u753B\u7B14\u8BB0\u3002",
        6e3
      );
      return;
    }

    new NetabaNoteManagerModal(
      this.app,
      items,
      async (action, files) => {
        await this.batchUpdateNetabaSections(
          action,
          files
        );
      }
    ).open();
  }

  async batchUpdateNetabaSections(action, files) {
    let updated = 0;
    let skipped = 0;
    let failed = 0;

    for (const file of files) {
      try {
        const content = await this.app.vault.read(file);
        const newContent = updateNetabaSection(
          content,
          action
        );

        if (newContent === content) {
          skipped += 1;
          continue;
        }

        await this.app.vault.modify(
          file,
          newContent
        );
        updated += 1;
      } catch (error) {
        failed += 1;
        console.error(
          "批量处理 Netaba 评分图失败:",
          file.path,
          error
        );
      }
    }

    const actionText = action === "add"
      ? "创建"
      : "删除";

    new Notice(
      "Netaba 评分图" +
      actionText +
      "完成：更新 " +
      updated +
      " 篇，跳过 " +
      skipped +
      " 篇，失败 " +
      failed +
      " 篇。",
      8e3
    );
  }

  async openBatchStatusManager() {
    const items = await this.collectAnimeItems();
    if (items.length === 0) {
      new Notice(
        "\u6CA1\u6709\u627E\u5230\u5E26\u6709 bangumi \u6807\u7B7E\u7684\u52A8\u753B\u7B14\u8BB0\u3002",
        6e3
      );
      return;
    }
    new BatchStatusModal(
      this.app,
      items,
      async (status, files) => {
        await this.batchChangeWatchStatus(
          status,
          files,
          true
        );
      }
    ).open();
  }

  async openBatchTagManager() {
    const items = await this.collectDashboardItems();
    if (!items || items.length === 0) {
      new Notice("没有找到带有 bangumi 标签的动画笔记。", 6000);
      return;
    }
    new BatchTagManagerModal(this.app, this, items).open();
  }
  async collectAnimeItems() {
    const result = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.isTargetNote(file)) {
        continue;
      }
      const content = await this.app.vault.read(file);
      const frontmatter = parseFrontmatter(content);
      if (!frontmatter) {
        continue;
      }
      const tags = String(
        frontmatter.fields.tags || ""
      );
      if (!tags.includes("bangumi")) {
        continue;
      }
      const rawYear = cleanValue(frontmatter.fields.\u5F00\u64AD\u5E74\u4EFD);
      const rawSeason = cleanValue(frontmatter.fields.\u5F00\u64AD\u5B63\u5EA6);
      const validYear = /^\d{4}$/.test(rawYear) ? rawYear : "";
      const validSeason =
        rawSeason && rawSeason !== "未知季度" && rawSeason !== "未知" && rawSeason !== "无"
          ? rawSeason
          : "";
      const bgmLink = cleanValue(frontmatter.fields.BGM链接);
      const subjectId = bangumiApi.getSubjectId(bgmLink);
      result.push({
        file,
        name: cleanValue(
          frontmatter.fields.\u4E2D\u6587\u540D
        ) || file.basename,
        state: cleanValue(
          frontmatter.fields.\u89C2\u770B\u72B6\u6001
        ) || "\u672A\u8BBE\u7F6E",
        season: validYear && validSeason
          ? validYear + "\u5E74" + validSeason
          : validYear
          ? validYear + "\u5E74"
          : "未分季",
        subjectId,
        isCustom: cleanValue(frontmatter.fields.数据来源) === "自定义" || !subjectId
      });
    }
    return result.sort(
      (a, b) => {
        return a.name.localeCompare(
          b.name,
          "zh-CN"
        );
      }
    );
  }
  async batchChangeWatchStatus(status, files, showNotice) {
    let updated = 0;
    let skipped = 0;
    for (const file of files) {
      const content = await this.app.vault.read(file);
      let newContent = updateFrontmatterField(
        content,
        "\u89C2\u770B\u72B6\u6001",
        status
      );
      newContent = syncNoteCalloutFromFrontmatter(newContent);
      if (newContent === content) {
        skipped += 1;
        continue;
      }
      await this.modifyNoteSafely(
        file,
        newContent,
        2400
      );
      updated += 1;
    }
    if (updated > 0) {
      await this.refreshOpenDashboardViews().catch(() => {});
    }
    if (showNotice) {
      new Notice(
        "\u89C2\u770B\u72B6\u6001\u4FEE\u6539\u5B8C\u6210\uFF1A\u66F4\u65B0 " + updated + " \u7BC7\uFF0C\u8DF3\u8FC7 " + skipped + " \u7BC7\u3002",
        7e3
      );
    }
  }
};
var SeasonViewSelectModal = class extends Modal {
  constructor(app, names, onSubmit) {
    super(app);
    this.names = names;
    this.onSubmit = onSubmit;
    this.selected = /* @__PURE__ */ new Set();
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl(
      "h2",
      {
        text: "\u9009\u62E9\u8981\u6E05\u7406\u7684\u5B63\u5EA6\u89C6\u56FE"
      }
    );
    contentEl.createEl(
      "p",
      {
        text: "\u52FE\u9009\u540E\u4E00\u6B21\u5220\u9664\u3002\u8FD9\u91CC\u53EA\u5220\u9664\u52A8\u753B\u5E93 Base \u4E2D\u7684\u5B63\u5EA6\u89C6\u56FE\uFF0C\u4E0D\u5220\u9664\u52A8\u753B\u7B14\u8BB0\u3001\u672C\u5730\u89C6\u9891\u6216\u672C\u5730\u6587\u4EF6\u5939\uFF1B\u201C\u5168\u90E8\u52A8\u753B\u201D\u4E0D\u4F1A\u88AB\u5220\u9664\u3002"
      }
    );
    const controls = contentEl.createDiv();
    const selectAll = controls.createEl(
      "button",
      {
        text: "\u5168\u9009"
      }
    );
    const clearAll = controls.createEl(
      "button",
      {
        text: "\u6E05\u7A7A"
      }
    );
    selectAll.style.marginRight = "8px";
    const list = contentEl.createDiv();
    list.style.maxHeight = "360px";
    list.style.overflowY = "auto";
    list.style.marginTop = "12px";
    for (const name of this.names) {
      const row = list.createDiv();
      row.style.margin = "6px 0";
      const checkbox = row.createEl(
        "input"
      );
      checkbox.type = "checkbox";
      checkbox.dataset.name = name;
      checkbox.onchange = () => {
        if (checkbox.checked) {
          this.selected.add(name);
        } else {
          this.selected.delete(name);
        }
      };
      row.createEl(
        "span",
        {
          text: " " + name
        }
      );
    }
    selectAll.onclick = () => {
      list.querySelectorAll(
        "input[type=checkbox]"
      ).forEach((checkbox) => {
        checkbox.checked = true;
        this.selected.add(
          checkbox.dataset.name
        );
      });
    };
    clearAll.onclick = () => {
      list.querySelectorAll(
        "input[type=checkbox]"
      ).forEach((checkbox) => {
        checkbox.checked = false;
      });
      this.selected.clear();
    };
    const submit = contentEl.createEl(
      "button",
      {
        text: "\u5220\u9664\u5DF2\u9009\u89C6\u56FE"
      }
    );
    submit.style.marginTop = "14px";
    submit.onclick = async () => {
      if (this.selected.size === 0) {
        new Notice(
          "\u8BF7\u5148\u52FE\u9009\u8981\u6E05\u7406\u7684\u5B63\u5EA6\u89C6\u56FE\u3002",
          5e3
        );
        return;
      }
      const selected = [...this.selected];
      this.close();
      await this.onSubmit(selected);
    };
  }
  onClose() {
    this.contentEl.empty();
  }
};
var SeasonViewConfirmModal = class extends Modal {
  constructor(app, names, onConfirm) {
    super(app);
    this.names = names;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl(
      "h2",
      {
        text: "\u786E\u8BA4\u6E05\u7406\u5DF2\u5B8C\u6210\u5B63\u5EA6"
      }
    );
    contentEl.createEl(
      "p",
      {
        text: "\u4EE5\u4E0B\u5B63\u5EA6\u5C06\u53EA\u5220\u9664\u52A8\u753B\u5E93 Base \u4E2D\u7684\u5B63\u5EA6\u89C6\u56FE\uFF0C\u4E0D\u4F1A\u5220\u9664\u52A8\u753B\u7B14\u8BB0\u3001\u672C\u5730\u89C6\u9891\u6216\u672C\u5730\u6587\u4EF6\u5939\uFF1A"
      }
    );
    const list = contentEl.createEl("ul");
    for (const name of this.names) {
      list.createEl(
        "li",
        {
          text: name
        }
      );
    }
    contentEl.createEl(
      "p",
      {
        text: "\u72B6\u6001\u4E3A\u201C\u5DF2\u770B\u201D\u7684\u52A8\u753B\u4F1A\u89C6\u4E3A\u5DF2\u5B8C\u6210\uFF1B\u603B\u96C6\u6570\u672A\u77E5\u3001\u8DEF\u5F84\u4E0D\u5B58\u5728\u6216\u4ECD\u6709\u672A\u5B8C\u6210\u52A8\u753B\u7684\u5176\u4ED6\u52A8\u753B\u4E0D\u4F1A\u4F5C\u4E3A\u5B8C\u6210\u4F9D\u636E\u3002"
      }
    );
    const button = contentEl.createEl(
      "button",
      {
        text: "\u786E\u8BA4\u6E05\u7406"
      }
    );
    button.onclick = async () => {
      this.close();
      await this.onConfirm();
    };
  }
  onClose() {
    this.contentEl.empty();
  }
};
var BatchStatusModal = class extends Modal {
  constructor(app, items, onSubmit) {
    super(app);
    this.items = items;
    this.onSubmit = onSubmit;
    this.selected = /* @__PURE__ */ new Set();
    this.filteredItems = items;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl(
      "h2",
      {
        text: "\u6279\u91CF\u4FEE\u6539\u89C2\u770B\u72B6\u6001"
      }
    );
    contentEl.createEl(
      "p",
      {
        text: "\u5148\u9009\u62E9\u201C\u5C06\u89C2\u770B\u72B6\u6001\u6539\u4E3A\u201D\u7684\u76EE\u6807\u72B6\u6001\uFF0C\u518D\u52FE\u9009\u591A\u90E8\u52A8\u753B\u3002\u6267\u884C\u540E\u53EA\u4FEE\u6539\u89C2\u770B\u72B6\u6001\uFF0C\u4E0D\u91CD\u5EFA\u7B14\u8BB0\u3002"
      }
    );
    const statusLabel = contentEl.createEl(
      "p",
      {
        text: "\u5C06\u89C2\u770B\u72B6\u6001\u6539\u4E3A\uFF1A"
      }
    );
    statusLabel.style.marginBottom = "4px";
    const status = contentEl.createEl("select");
    for (const value of WATCH_STATES) {
      status.createEl(
        "option",
        {
          text: value,
          value
        }
      );
    }
    const filterLabel = contentEl.createEl(
      "p",
      {
        text: "\u4E0B\u9762\u7684\u7B5B\u9009\u53EA\u5F71\u54CD\u5217\u8868\u663E\u793A\uFF0C\u4E0D\u4F1A\u7ACB\u5373\u4FEE\u6539\u52A8\u753B\u3002"
      }
    );
    filterLabel.style.marginTop = "12px";
    filterLabel.style.marginBottom = "4px";
    const filterRow = contentEl.createDiv();
    filterRow.style.marginTop = "10px";
    const stateFilter = filterRow.createEl("select");
    [
      "\u5168\u90E8\u89C2\u770B\u72B6\u6001",
      ...WATCH_STATES
    ].forEach((value) => {
      stateFilter.createEl(
        "option",
        {
          text: value,
          value
        }
      );
    });
    const seasonFilter = filterRow.createEl("select");
    const seasons = [
      "\u5168\u90E8\u5B63\u5EA6",
      ...new Set(
        this.items.map((item) => item.season).filter(
          (season) => {
            return season && season !== "\u5E74";
          }
        )
      )
    ];
    seasons.forEach((value) => {
      seasonFilter.createEl(
        "option",
        {
          text: value,
          value
        }
      );
    });
    const controls = contentEl.createDiv();
    controls.style.marginTop = "10px";
    const selectAll = controls.createEl(
      "button",
      {
        text: "\u5168\u9009\u5F53\u524D\u7ED3\u679C"
      }
    );
    const clearAll = controls.createEl(
      "button",
      {
        text: "\u6E05\u7A7A\u9009\u62E9"
      }
    );
    selectAll.style.marginRight = "8px";
    const list = contentEl.createDiv();
    list.style.maxHeight = "380px";
    list.style.overflowY = "auto";
    list.style.marginTop = "10px";
    const render = () => {
      list.empty();
      this.filteredItems = this.items.filter(
        (item) => {
          const stateOk = stateFilter.value === "\u5168\u90E8\u89C2\u770B\u72B6\u6001" || item.state === stateFilter.value;
          const seasonOk = seasonFilter.value === "\u5168\u90E8\u5B63\u5EA6" || item.season === seasonFilter.value;
          return stateOk && seasonOk;
        }
      );
      for (const item of this.filteredItems) {
        const row = list.createDiv();
        row.style.margin = "5px 0";
        const checkbox = row.createEl("input");
        checkbox.type = "checkbox";
        checkbox.checked = this.selected.has(
          item.file.path
        );
        checkbox.onchange = () => {
          if (checkbox.checked) {
            this.selected.add(
              item.file.path
            );
          } else {
            this.selected.delete(
              item.file.path
            );
          }
        };
        row.createEl(
          "span",
          {
            text: " " + item.name + " [" + item.state + "] " + item.season
          }
        );
      }
    };
    stateFilter.onchange = render;
    seasonFilter.onchange = render;
    selectAll.onclick = () => {
      for (const item of this.filteredItems) {
        this.selected.add(
          item.file.path
        );
      }
      render();
    };
    clearAll.onclick = () => {
      this.selected.clear();
      render();
    };
    render();
    const submit = contentEl.createEl(
      "button",
      {
        text: "\u6267\u884C\u4FEE\u6539"
      }
    );
    submit.style.marginTop = "14px";
    submit.onclick = async () => {
      if (this.selected.size === 0) {
        new Notice(
          "\u8BF7\u5148\u9009\u62E9\u52A8\u753B\u3002",
          5e3
        );
        return;
      }
      const selectedFiles = this.items.filter((item) => {
        return this.selected.has(
          item.file.path
        );
      }).map((item) => item.file);
      this.close();
      await this.onSubmit(
        status.value,
        selectedFiles
      );
    };
  }
  onClose() {
    this.contentEl.empty();
  }
};
var ManagerRibbonModal = class extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }
  onOpen() {
    const {
      contentEl
    } = this;
    contentEl.empty();
    contentEl.createEl(
      "h2",
      {
        text: "Bangumi \u8FFD\u756A\u7BA1\u7406\u5668"
      }
    );
    contentEl.createEl(
      "p",
      {
        text: "\u8BF7\u9009\u62E9\u8981\u6267\u884C\u7684\u64CD\u4F5C\u3002"
      }
    );
    this.addButton(
      contentEl,
      "打开番剧档案馆（含 3D 原画展厅）",
      async () => {
        this.close();
        await this.plugin.openScoreDashboardView();
      }
    );
    this.addButton(
      contentEl,
      "本地视频关联",
      async () => {
        this.close();
        await this.plugin.openLocalMediaLinkerModal(null);
      }
    );
    this.addButton(
      contentEl,
      "\u5BFC\u5165\u5355\u4E2A\u52A8\u753B",
      async () => {
        if (typeof openSingleAnimeImport !== "function") {
          new Notice(
            "\u5355\u4E2A\u52A8\u753B\u5BFC\u5165\u6A21\u5757\u5C1A\u672A\u6B63\u786E\u52A0\u8F7D\u3002",
            8e3
          );
          return;
        }
        this.close();
        await openSingleAnimeImport(
          this.app,
          this.plugin
        );
      }
    );
    this.addButton(
      contentEl,
      "新建自定义动画（不依赖 Bangumi）",
      async () => {
        this.close();
        this.plugin.openCustomAnimeModal();
      }
    );
    this.addButton(
      contentEl,
      "\u6279\u91CF\u5BFC\u5165\u52A8\u753B",
      async () => {
        this.close();
        await openBatchAnimeImport(
          this.app,
          this.plugin
        );
      }
    );
    this.addButton(
      contentEl,
      "\u6253\u5F00\u6211\u7684 Bangumi \u8BC4\u5206\u6392\u884C",
      async () => {
        const userId = String(
          this.plugin.settings.bangumiUserId || ""
        ).trim();

        if (!/^\d+$/.test(userId)) {
          new Notice(
            "\u8BF7\u5148\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u586B\u5199\u6B63\u786E\u7684 Bangumi \u7528\u6237 ID\u3002",
            6000
          );
          return;
        }

        openExternalUrlInSystemBrowser(
          "https://bangumi.tv/anime/list/" +
          userId +
          "/collect?orderby=rate"
        );
      }
    );
    this.addButton(
      contentEl,
      "切换 Netaba 页面",
      async () => {
        new NetabaPageSelectModal(
          this.app,
          this.plugin
        ).open();
      }
    );
    this.addButton(
      contentEl,
      "\u7ACB\u5373\u68C0\u67E5\u672C\u5730\u72B6\u6001",
      async () => {
        this.close();
        await this.plugin.checkAllLocalStatus(
          true
        );
      }
    );
    this.addButton(
      contentEl,
      "\u751F\u6210\u5F53\u524D\u5B63\u5EA6\u89C6\u56FE",
      async () => {
        this.close();
        await this.plugin.runTemporarySeasonMode(
          "current"
        );
      }
    );
    this.addButton(
      contentEl,
      "\u9009\u62E9\u5B63\u5EA6\u89C6\u56FE\u6E05\u7406",
      async () => {
        this.close();
        await this.plugin.openSeasonViewCleanup();
      }
    );
    this.addButton(
      contentEl,
      "\u5B89\u5168\u6E05\u7406\u5DF2\u5B8C\u6210\u5B63\u5EA6\u89C6\u56FE",
      async () => {
        this.close();
        await this.plugin.cleanCompletedSeasonViews(
          true
        );
      }
    );
    this.addButton(
      contentEl,
      "\u6279\u91CF\u4FEE\u6539\u89C2\u770B\u72B6\u6001",
      async () => {
        this.close();
        await this.plugin.openBatchStatusManager();
      }
    );
  }
  addButton(container, text, callback) {
    const button = container.createEl(
      "button",
      {
        text
      }
    );
    button.style.display = "block";
    button.style.width = "100%";
    button.style.margin = "8px 0";
    button.onclick = callback;
  }
  onClose() {
    this.contentEl.empty();
  }
};

var ConfirmDeleteSectionModal = class extends Modal {
  constructor(app, sectionTitle, onConfirm, customDesc) {
    super(app);
    this.sectionTitle = sectionTitle;
    this.onConfirm = onConfirm;
    this.customDesc = customDesc;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "确认删除" });
    contentEl.createEl("p", {
      text: this.customDesc || `确定要删除自定义分区“${this.sectionTitle}”吗？此操作仅移除分区配置，不会修改任何动画笔记或数据。`
    });

    const actions = contentEl.createDiv("bangumi-modal-actions");
    actions.style.display = "flex";
    actions.style.justifyContent = "flex-end";
    actions.style.gap = "8px";
    actions.style.marginTop = "16px";

    const cancelBtn = actions.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const confirmBtn = actions.createEl("button", {
      text: "删除",
      cls: "mod-warning"
    });
    confirmBtn.onclick = async () => {
      this.close();
      if (typeof this.onConfirm === "function") {
        await this.onConfirm();
      }
    };
  }

  onClose() {
    this.contentEl.empty();
  }
};

var CustomQuerySectionModal = class extends Modal {
  constructor(app, plugin, existingConfig, onSave) {
    super(app);
    this.plugin = plugin;
    this.existingConfig = existingConfig;
    this.onSave = onSave;
  }

  async onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bangumi-custom-query-modal");
    this.modalEl.style.width = "min(640px, 94vw)";

    const isEdit = Boolean(this.existingConfig);
    contentEl.createEl("h2", {
      text: isEdit ? "编辑智能筛选" : "新建智能筛选"
    });
    contentEl.createEl("p", {
      cls: "bangumi-modal-subtitle",
      text: "按题材标签、观看状态、评分门槛或开播季度自动聚合番剧，后续新增符合条件的作品会自动归入。"
    });

    const formData = Object.assign(
      {
        id: "custom_" + Date.now(),
        title: "",
        tag: "",
        watchStatus: "all",
        minMyScore: 0,
        minBgmScore: 0,
        year: "",
        season: "",
        displayMode: "grid",
        sortBy: "myScore_desc",
        limit: 12
      },
      this.existingConfig || {}
    );

    const previewBanner = contentEl.createDiv("bangumi-smart-filter-preview");
    previewBanner.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;margin:8px 0 14px;border-radius:8px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);font-size:12.5px;flex-wrap:wrap;";
    const previewCountText = previewBanner.createSpan({ text: "正在统计匹配番剧..." });
    const backfillBtn = previewBanner.createEl("button", {
      text: "补全已有番剧 Bangumi 标签",
      cls: "clickable-icon"
    });
    backfillBtn.style.cssText =
      "padding:4px 10px;border-radius:6px;border:1px solid var(--background-modifier-border);background:var(--background-primary);font-size:12px;cursor:pointer;";

    let vaultItems = [];
    let tagInputEl = null;
    const tagCloudBox = contentEl.createDiv("bangumi-smart-filter-tag-cloud");
    tagCloudBox.style.cssText = "display:none;gap:6px;flex-wrap:wrap;margin:-4px 0 12px;padding:8px 10px;border-radius:8px;background:var(--background-secondary-alt, var(--background-secondary));";

    const updateLivePreview = () => {
      if (!vaultItems.length) {
        previewCountText.textContent = "当前仓库暂无动画笔记";
        return;
      }
      const matched = this.plugin.filterCustomQueryItems(vaultItems, formData);
      const sampleNames = matched.slice(0, 3).map((m) => `《${m.name}》`).join("、");
      previewCountText.textContent =
        matched.length > 0
          ? `实时预览：当前可匹配 ${matched.length} 部番剧${sampleNames ? `（含 ${sampleNames}${matched.length > 3 ? " 等" : ""}）` : ""}`
          : "实时预览：当前匹配 0 部（若旧笔记尚未写入题材标签，可点击右侧按钮一键从 Bangumi 补全）";
    };

    const rebuildTagChips = () => {
      tagCloudBox.empty();
      const cloud = this.plugin.collectVaultGenreTagCloud(vaultItems, 20);
      if (!cloud.length) {
        tagCloudBox.style.display = "none";
        return;
      }
      tagCloudBox.style.display = "flex";
      tagCloudBox.createSpan({
        text: "常用标签点选：",
        attr: { style: "font-size:12px;color:var(--text-muted);line-height:24px;" }
      });
      for (const entry of cloud) {
        const chip = tagCloudBox.createEl("button", {
          text: `${entry.tag} (${entry.count})`
        });
        chip.style.cssText =
          "padding:2px 9px;height:24px;font-size:12px;border-radius:999px;border:1px solid var(--background-modifier-border);background:var(--background-primary);cursor:pointer;";
        chip.onclick = (ev) => {
          ev.preventDefault();
          formData.tag = entry.tag;
          if (tagInputEl) tagInputEl.value = entry.tag;
          if (!formData.title.trim()) {
            formData.title = `${entry.tag}番剧`;
          }
          updateLivePreview();
        };
      }
    };

    backfillBtn.onclick = async (ev) => {
      ev.preventDefault();
      backfillBtn.disabled = true;
      backfillBtn.textContent = "正在从 Bangumi 补全...";
      try {
        await this.plugin.backfillExistingAnimeTagsFromBangumi({
          onlyMissing: true,
          onProgress: (p) => {
            backfillBtn.textContent = `补全中 (${p.completed}/${p.total})...`;
          }
        });
        vaultItems = await this.plugin.collectDashboardItems();
        rebuildTagChips();
        updateLivePreview();
      } finally {
        backfillBtn.disabled = false;
        backfillBtn.textContent = "补全已有番剧 Bangumi 标签";
      }
    };

    new Setting(contentEl)
      .setName("筛选名称")
      .setDesc("为这组智能筛选起一个直观的名字")
      .addText((text) => {
        text
          .setPlaceholder("如：百合佳作、原创动画、2025在看")
          .setValue(formData.title)
          .onChange((val) => {
            formData.title = val;
          });
      });

    new Setting(contentEl)
      .setName("题材标签 / 制作公司筛选")
      .setDesc("支持输入题材标签（如“百合”“原创”“轻百”）或制作公司，多个词用空格分隔")
      .addText((text) => {
        tagInputEl = text.inputEl;
        text
          .setPlaceholder("如：百合（留空不限）")
          .setValue(formData.tag || "")
          .onChange((val) => {
            formData.tag = val;
            updateLivePreview();
          });
      });

    contentEl.appendChild(tagCloudBox);

    new Setting(contentEl)
      .setName("观看状态")
      .setDesc("按动画观看状态进行筛选")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("all", "全部")
          .addOption("想看", "想看")
          .addOption("在看", "在看")
          .addOption("已看", "已看")
          .addOption("抛弃", "抛弃")
          .setValue(formData.watchStatus || "all")
          .onChange((val) => {
            formData.watchStatus = val;
            updateLivePreview();
          });
      });

    new Setting(contentEl)
      .setName("个人评分下限")
      .setDesc("筛选“我的评分”达到指定分数的作品")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("0", "无限制")
          .addOption("6", "6 分以上")
          .addOption("7", "7 分以上")
          .addOption("8", "8 分以上")
          .addOption("9", "9 分以上")
          .setValue(String(formData.minMyScore || 0))
          .onChange((val) => {
            formData.minMyScore = Number(val) || 0;
            updateLivePreview();
          });
      });

    new Setting(contentEl)
      .setName("BGM 评分下限")
      .setDesc("筛选 Bangumi 评分达到指定分数的作品")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("0", "无限制")
          .addOption("6", "6 分以上")
          .addOption("7", "7 分以上")
          .addOption("7.5", "7.5 分以上")
          .addOption("8", "8 分以上")
          .setValue(String(formData.minBgmScore || 0))
          .onChange((val) => {
            formData.minBgmScore = Number(val) || 0;
            updateLivePreview();
          });
      });

    new Setting(contentEl)
      .setName("开播年份")
      .setDesc("指定四位年份（如 2025，留空表示不限年份）")
      .addText((text) => {
        text
          .setPlaceholder("如：2025（留空不限）")
          .setValue(formData.year || "")
          .onChange((val) => {
            formData.year = val;
            updateLivePreview();
          });
      });

    new Setting(contentEl)
      .setName("开播季度")
      .setDesc("指定开播季度（留空表示不限季度）")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("", "全部季度（留空不限）")
          .addOption("01月新番", "01月新番 (冬季)")
          .addOption("04月新番", "04月新番 (春季)")
          .addOption("07月新番", "07月新番 (夏季)")
          .addOption("10月新番", "10月新番 (秋季)")
          .setValue(formData.season || "")
          .onChange((val) => {
            formData.season = val;
            updateLivePreview();
          });
      });

    new Setting(contentEl)
      .setName("展示形态")
      .setDesc("选择分区在仪表盘上的展现方式")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("grid", "响应式封面海报网格 (Cover Grid)")
          .addOption("list", "紧凑榜单列表 (Compact List)")
          .setValue(formData.displayMode || "grid")
          .onChange((val) => {
            formData.displayMode = val;
          });
      });

    new Setting(contentEl)
      .setName("排序依据")
      .setDesc("选择分区内部作品的排序规则")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("myScore_desc", "按个人评分降序")
          .addOption("bgmScore_desc", "按 BGM 评分降序")
          .addOption("year_desc", "按开播年份降序")
          .addOption("title_asc", "按作品名称升序")
          .setValue(formData.sortBy || "myScore_desc")
          .onChange((val) => {
            formData.sortBy = val;
          });
      });

    new Setting(contentEl)
      .setName("显示数量上限")
      .setDesc("控制该分区最多显示的作品数量")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("6", "6 部")
          .addOption("12", "12 部")
          .addOption("18", "18 部")
          .addOption("24", "24 部")
          .addOption("0", "全部显示")
          .setValue(String(formData.limit !== undefined ? formData.limit : 12))
          .onChange((val) => {
            formData.limit = Number(val);
          });
      });

    const footer = contentEl.createDiv("bangumi-modal-footer");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.gap = "8px";
    footer.style.marginTop = "20px";

    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const saveBtn = footer.createEl("button", {
      text: isEdit ? "保存筛选" : "创建智能筛选",
      cls: "mod-cta"
    });

    this.plugin.collectDashboardItems().then((items) => {
      vaultItems = items || [];
      rebuildTagChips();
      updateLivePreview();
    }).catch(() => {});

    saveBtn.onclick = async () => {
      const cleanTitle = String(formData.title || "").trim();
      if (!cleanTitle) {
        new Notice("请输入智能筛选名称！");
        return;
      }
      formData.title = cleanTitle;
      formData.tag = String(formData.tag || "").trim();
      formData.year = String(formData.year || "").trim();
      formData.season = String(formData.season || "").trim();

      const customSections = Array.isArray(this.plugin.settings.customQuerySections)
        ? [...this.plugin.settings.customQuerySections]
        : [];

      if (isEdit) {
        const idx = customSections.findIndex((s) => s.id === formData.id);
        if (idx >= 0) {
          customSections[idx] = formData;
        } else {
          customSections.push(formData);
        }
      } else {
        customSections.push(formData);
      }

      this.plugin.settings.customQuerySections = customSections;
      await this.plugin.saveSettings();
      this.close();

      if (typeof this.onSave === "function") {
        await this.onSave(formData);
      }

      new Notice(isEdit ? `已更新智能筛选“${formData.title}”。` : `已创建智能筛选“${formData.title}”。`);
    };
  }

  onClose() {
    this.contentEl.empty();
  }
};

var CustomCollectionModal = class extends Modal {
  constructor(app, plugin, existingConfig, onSave) {
    super(app);
    this.plugin = plugin;
    this.existingConfig = existingConfig;
    this.onSave = onSave;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bangumi-custom-collection-modal");

    const isEdit = Boolean(this.existingConfig);
    contentEl.createEl("h2", {
      text: isEdit ? "编辑精选片单" : "新建精选片单"
    });
    contentEl.createEl("p", {
      cls: "bangumi-modal-subtitle",
      text: "手动挑选心爱作品组成个人片单，支持自由调整作品先后顺序与展示方式。"
    });

    const formData = Object.assign(
      {
        id: "col_" + Date.now(),
        title: "",
        displayMode: "grid",
        items: []
      },
      this.existingConfig || {}
    );

    new Setting(contentEl)
      .setName("片单名称")
      .setDesc("为您的精选片单起一个清晰的名字")
      .addText((text) => {
        text
          .setPlaceholder("如：年度十佳、周末重温片单、入坑推荐...")
          .setValue(formData.title)
          .onChange((val) => {
            formData.title = val;
          });
        setTimeout(() => text.inputEl.focus(), 50);
      });

    new Setting(contentEl)
      .setName("展示形态")
      .setDesc("选择片单在页面上的展示方式")
      .addDropdown((dropdown) => {
        dropdown
          .addOption("grid", "封面海报网格")
          .addOption("list", "紧凑列表")
          .setValue(formData.displayMode || "grid")
          .onChange((val) => {
            formData.displayMode = val;
          });
      });

    const footer = contentEl.createDiv("bangumi-modal-footer");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.gap = "8px";
    footer.style.marginTop = "20px";

    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const saveBtn = footer.createEl("button", {
      text: isEdit ? "保存修改" : "创建片单并挑选动画",
      cls: "mod-cta"
    });

    saveBtn.onclick = async () => {
      const cleanTitle = String(formData.title || "").trim();
      if (!cleanTitle) {
        new Notice("请输入片单名称！");
        return;
      }
      formData.title = cleanTitle;

      const collections = Array.isArray(this.plugin.settings.customCollectionSections)
        ? [...this.plugin.settings.customCollectionSections]
        : [];

      if (isEdit) {
        const idx = collections.findIndex((s) => s.id === formData.id);
        if (idx >= 0) {
          collections[idx] = formData;
        } else {
          collections.push(formData);
        }
      } else {
        collections.push(formData);
      }

      this.plugin.settings.customCollectionSections = collections;
      await this.plugin.saveSettings();
      this.close();

      if (typeof this.onSave === "function") {
        await this.onSave(formData);
      }

      new Notice(isEdit ? `已更新片单“${formData.title}”。` : `已创建片单“${formData.title}”。`);

      if (!isEdit) {
        this.plugin.openCollectionItemsManagerModal(formData, this.onSave);
      }
    };
  }

  onClose() {
    this.contentEl.empty();
  }
};

var CollectionItemsManagerModal = class extends Modal {
  constructor(app, plugin, collectionConfig, onSave) {
    super(app);
    this.plugin = plugin;
    this.collectionConfig = collectionConfig;
    this.onSave = onSave;
    this.searchQuery = "";
    this.statusFilter = "all";
    this.allItems = [];
    this.currentItems = Array.isArray(collectionConfig.items)
      ? [...collectionConfig.items]
      : [];
  }

  async onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.style.width = "min(860px, 94vw)";
    this.modalEl.style.maxWidth = "94vw";
    this.modalEl.style.maxHeight = "90vh";
    this.modalEl.style.overflowY = "auto";

    contentEl.createEl("h2", {
      text: `管理精选片单 · 《${this.collectionConfig.title}》`
    });
    contentEl.createEl("p", {
      cls: "bangumi-modal-subtitle",
      text: "从番剧库中挑选作品加入片单，使用“↑ / ↓”微调排列顺序，或一键移出片单。"
    });

    this.allItems = await this.plugin.collectDashboardItems();

    const itemByPath = new Map();
    const itemBySubject = new Map();
    for (const it of this.allItems) {
      if (it.file && it.file.path) itemByPath.set(it.file.path, it);
      if (it.subjectId) itemBySubject.set(String(it.subjectId), it);
    }

    const controlsRow = contentEl.createDiv("bangumi-collection-manager-controls");
    controlsRow.style.display = "flex";
    controlsRow.style.gap = "10px";
    controlsRow.style.marginBottom = "14px";
    controlsRow.style.flexWrap = "wrap";

    const searchInput = controlsRow.createEl("input", {
      type: "text",
      placeholder: "搜索动画库（标题、日文名、标签）..."
    });
    searchInput.style.flex = "1";
    searchInput.style.minWidth = "200px";

    const statusSelect = controlsRow.createEl("select");
    [
      { val: "all", text: "全部状态" },
      { val: "在看", text: "在看" },
      { val: "已看", text: "已看" },
      { val: "想看", text: "想看" },
      { val: "抛弃", text: "抛弃" }
    ].forEach((opt) => {
      const o = statusSelect.createEl("option", { value: opt.val, text: opt.text });
      if (opt.val === this.statusFilter) o.selected = true;
    });

    const panelsWrap = contentEl.createDiv("bangumi-collection-manager-panels");
    panelsWrap.style.display = "grid";
    panelsWrap.style.gridTemplateColumns = "1fr 1fr";
    panelsWrap.style.gap = "14px";
    panelsWrap.style.minHeight = "360px";

    const leftCol = panelsWrap.createDiv("bangumi-collection-panel");
    const rightCol = panelsWrap.createDiv("bangumi-collection-panel");

    const leftHeader = leftCol.createDiv("bangumi-collection-panel-header");
    const rightHeader = rightCol.createDiv("bangumi-collection-panel-header");

    const leftList = leftCol.createDiv("bangumi-collection-panel-list");
    leftList.style.maxHeight = "360px";
    leftList.style.overflowY = "auto";
    leftList.style.display = "flex";
    leftList.style.flexDirection = "column";
    leftList.style.gap = "6px";

    const rightList = rightCol.createDiv("bangumi-collection-panel-list");
    rightList.style.maxHeight = "360px";
    rightList.style.overflowY = "auto";
    rightList.style.display = "flex";
    rightList.style.flexDirection = "column";
    rightList.style.gap = "6px";

    const isItemInShelf = (it) => {
      return this.currentItems.some((entry) => {
        const p = typeof entry === "string" ? entry : entry.path;
        const sub = typeof entry === "object" ? entry.subjectId : null;
        if (it.file && p === it.file.path) return true;
        if (it.subjectId && sub && String(sub) === String(it.subjectId)) return true;
        return false;
      });
    };

    const renderPanels = () => {
      leftHeader.empty();
      leftHeader.createEl("strong", {
        text: `已加入片单 (${this.currentItems.length} 部)`
      });
      leftList.empty();

      if (this.currentItems.length === 0) {
        leftList.createDiv({
          cls: "bangumi-collection-panel-empty",
          text: "片单为空，请从右侧点击“+ 添加”加入作品。"
        });
      } else {
        this.currentItems.forEach((entry, idx) => {
          const entryPath = typeof entry === "string" ? entry : entry.path;
          const entrySubject = typeof entry === "object" ? entry.subjectId : null;
          const resolved = (entryPath && itemByPath.get(entryPath)) ||
            (entrySubject && itemBySubject.get(String(entrySubject))) ||
            null;

          const title = resolved ? resolved.name : (entry.name || entryPath || "未知动画");
          const state = resolved ? resolved.state : "";

          const row = leftList.createDiv("bangumi-collection-manager-row");
          row.style.display = "flex";
          row.style.alignItems = "center";
          row.style.justifyContent = "space-between";
          row.style.padding = "6px 8px";
          row.style.borderRadius = "6px";
          row.style.background = "var(--background-secondary)";
          row.style.fontSize = "13px";

          const leftInfo = row.createDiv();
          leftInfo.style.display = "flex";
          leftInfo.style.alignItems = "center";
          leftInfo.style.gap = "6px";
          leftInfo.style.minWidth = "0";
          leftInfo.style.flex = "1";

          leftInfo.createSpan({
            text: `${idx + 1}.`,
            cls: "bangumi-collection-idx"
          }).style.color = "var(--text-faint)";

          const titleEl = leftInfo.createSpan({
            text: title,
            cls: "bangumi-collection-title"
          });
          titleEl.style.overflow = "hidden";
          titleEl.style.textOverflow = "ellipsis";
          titleEl.style.whiteSpace = "nowrap";

          if (state) {
            const pill = leftInfo.createSpan({
              text: state,
              cls: `bangumi-list-state-pill is-${state}`
            });
            pill.style.fontSize = "12px";
            pill.style.padding = "1px 6px";
          }

          const ops = row.createDiv();
          ops.style.display = "flex";
          ops.style.gap = "4px";
          ops.style.flexShrink = "0";

          if (idx > 0) {
            const btnUp = ops.createEl("button", { text: "↑", cls: "bangumi-manager-mini-btn" });
            btnUp.title = "上移";
            btnUp.onclick = () => {
              const temp = this.currentItems[idx - 1];
              this.currentItems[idx - 1] = this.currentItems[idx];
              this.currentItems[idx] = temp;
              renderPanels();
            };
          }

          if (idx < this.currentItems.length - 1) {
            const btnDown = ops.createEl("button", { text: "↓", cls: "bangumi-manager-mini-btn" });
            btnDown.title = "下移";
            btnDown.onclick = () => {
              const temp = this.currentItems[idx + 1];
              this.currentItems[idx + 1] = this.currentItems[idx];
              this.currentItems[idx] = temp;
              renderPanels();
            };
          }

          const btnDel = ops.createEl("button", { text: "×", cls: "bangumi-manager-mini-btn mod-warning" });
          btnDel.title = "从片单移出";
          btnDel.onclick = () => {
            this.currentItems.splice(idx, 1);
            renderPanels();
          };
        });
      }

      rightHeader.empty();
      const q = String(this.searchQuery || "").toLowerCase().trim();
      const st = this.statusFilter;

      const candidates = this.allItems.filter((it) => {
        if (isItemInShelf(it)) return false;
        if (st !== "all" && it.state !== st) return false;
        if (q) {
          if (!noteUtils.matchesTagOrMetaQuery(it, q)) return false;
        }
        return true;
      });

      rightHeader.createEl("strong", {
        text: `动画库候选 (${candidates.length} 部)`
      });
      rightList.empty();

      if (candidates.length === 0) {
        rightList.createDiv({
          cls: "bangumi-collection-panel-empty",
          text: q ? "未搜索到匹配的动画。" : "所有符合条件的动画均已加入。"
        });
      } else {
        candidates.slice(0, 50).forEach((it) => {
          const row = rightList.createDiv("bangumi-collection-manager-row");
          row.style.display = "flex";
          row.style.alignItems = "center";
          row.style.justifyContent = "space-between";
          row.style.padding = "6px 8px";
          row.style.borderRadius = "6px";
          row.style.background = "var(--background-secondary)";
          row.style.fontSize = "13px";

          const leftInfo = row.createDiv();
          leftInfo.style.display = "flex";
          leftInfo.style.alignItems = "center";
          leftInfo.style.gap = "6px";
          leftInfo.style.minWidth = "0";
          leftInfo.style.flex = "1";

          const titleEl = leftInfo.createSpan({ text: it.name });
          titleEl.style.overflow = "hidden";
          titleEl.style.textOverflow = "ellipsis";
          titleEl.style.whiteSpace = "nowrap";

          if (it.state) {
            const pill = leftInfo.createSpan({
              text: it.state,
              cls: `bangumi-list-state-pill is-${it.state}`
            });
            pill.style.fontSize = "12px";
            pill.style.padding = "1px 6px";
          }

          if (it.year) {
            leftInfo.createSpan({
              text: it.year,
              cls: "bangumi-meta-year"
            }).style.color = "var(--text-faint)";
          }

          const addBtn = row.createEl("button", {
            text: "+ 添加",
            cls: "bangumi-manager-mini-btn mod-cta"
          });
          addBtn.onclick = () => {
            this.currentItems.push({
              path: it.file.path,
              subjectId: it.subjectId || "",
              name: it.name
            });
            renderPanels();
          };
        });

        if (candidates.length > 50) {
          rightList.createDiv({
            cls: "bangumi-collection-more-hint",
            text: "已显示前 50 部，更多作品请使用上方搜索框过滤。"
          });
        }
      }
    };

    searchInput.oninput = () => {
      this.searchQuery = searchInput.value;
      renderPanels();
    };

    statusSelect.onchange = () => {
      this.statusFilter = statusSelect.value;
      renderPanels();
    };

    renderPanels();

    const footer = contentEl.createDiv("bangumi-modal-footer");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.gap = "8px";
    footer.style.marginTop = "20px";

    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const saveBtn = footer.createEl("button", {
      text: "保存片单顺序",
      cls: "mod-cta"
    });

    saveBtn.onclick = async () => {
      this.collectionConfig.items = this.currentItems;

      const collections = Array.isArray(this.plugin.settings.customCollectionSections)
        ? [...this.plugin.settings.customCollectionSections]
        : [];
      const idx = collections.findIndex((c) => c.id === this.collectionConfig.id);
      if (idx >= 0) {
        collections[idx] = this.collectionConfig;
      } else {
        collections.push(this.collectionConfig);
      }
      this.plugin.settings.customCollectionSections = collections;
      await this.plugin.saveSettings();

      this.close();
      if (typeof this.onSave === "function") {
        await this.onSave();
      }
      new Notice(`已保存片单“${this.collectionConfig.title}”（共 ${this.currentItems.length} 部）。`);
    };
  }

  onClose() {
    this.contentEl.empty();
  }
};

var SetEpisodesModal = class extends Modal {
  constructor(app, plugin, item, onSave) {
    super(app);
    this.plugin = plugin;
    this.item = item;
    this.onSave = onSave;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bangumi-set-episodes-modal");

    contentEl.createEl("h2", { text: "设置观看集数" });
    contentEl.createDiv({
      cls: "bangumi-modal-subtitle",
      text: `《${this.item.name}》`
    });

    const currentWatched = Number(this.item.watchedEpisodes) || 0;
    const total = Number(this.item.totalEpisodes) || 0;

    let targetCount = currentWatched;

    new Setting(contentEl)
      .setName("已观看集数")
      .setDesc(total > 0 ? `当前进度：${currentWatched} / ${total} 话` : `当前进度：${currentWatched} 话`)
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        if (total > 0) text.inputEl.max = String(total * 2);
        text.setValue(String(targetCount));
        text.onChange((val) => {
          const num = parseInt(val, 10);
          if (!isNaN(num) && num >= 0) {
            targetCount = num;
          }
        });
        this.inputComponent = text;
        setTimeout(() => text.inputEl.focus(), 50);
      });

    const shortcuts = contentEl.createDiv("bangumi-ep-shortcuts");
    shortcuts.style.display = "flex";
    shortcuts.style.gap = "8px";
    shortcuts.style.marginTop = "12px";
    shortcuts.style.flexWrap = "wrap";

    const updateInputValue = (val) => {
      targetCount = Math.max(0, val);
      if (this.inputComponent) {
        this.inputComponent.setValue(String(targetCount));
      }
    };

    const btnPlus1 = shortcuts.createEl("button", { text: "+1 话" });
    btnPlus1.onclick = () => updateInputValue(targetCount + 1);

    const btnPlus2 = shortcuts.createEl("button", { text: "+2 话" });
    btnPlus2.onclick = () => updateInputValue(targetCount + 2);

    if (total > 0) {
      const btnAll = shortcuts.createEl("button", { text: `全看完 (${total}话)` });
      btnAll.onclick = () => updateInputValue(total);
    }

    const btnZero = shortcuts.createEl("button", { text: "重置为 0" });
    btnZero.onclick = () => updateInputValue(0);

    const footer = contentEl.createDiv("bangumi-modal-footer");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.gap = "8px";
    footer.style.marginTop = "24px";

    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const saveBtn = footer.createEl("button", {
      text: "保存进度",
      cls: "mod-cta"
    });

    saveBtn.onclick = async () => {
      const count = Math.max(0, parseInt(targetCount, 10) || 0);
      const updates = { watchedEpisodes: count };
      let noticeMsg = `《${this.item.name}》已看集数已更新为：${count} 话`;

      await this.plugin.quickUpdateAnimeNote(this.item, updates);
      this.close();
      if (typeof this.onSave === "function") {
        await this.onSave(count);
      }
      new Notice(noticeMsg);
    };
  }

  onClose() {
    this.contentEl.empty();
  }
};

var QuickAddTagModal = class extends Modal {
  constructor(app, plugin, item, onSave) {
    super(app);
    this.plugin = plugin;
    this.item = item;
    this.onSave = onSave;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("bangumi-quick-add-tag-modal");

    contentEl.createEl("h2", { text: "添加标签" });
    contentEl.createDiv({
      cls: "bangumi-modal-subtitle",
      text: `《${this.item.name}》`
    });

    let newTag = "";

    new Setting(contentEl)
      .setName("新标签名称")
      .setDesc("输入要添加的标签（支持以空格或逗号添加多个，如：百合 原创）")
      .addText((text) => {
        text.setPlaceholder("如：百合、萌系、硬核推理...");
        text.onChange((val) => {
          newTag = val;
        });
        text.inputEl.addEventListener("keydown", async (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            await doSave();
          }
        });
        setTimeout(() => text.inputEl.focus(), 50);
      });

    const footer = contentEl.createDiv("bangumi-modal-footer");
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.gap = "8px";
    footer.style.marginTop = "20px";

    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const saveBtn = footer.createEl("button", {
      text: "添加标签",
      cls: "mod-cta"
    });

    const doSave = async () => {
      const clean = String(newTag || "").trim();
      if (!clean) {
        new Notice("请输入标签名称！");
        return;
      }
      const tags = clean.split(/[,;\s#]+/).filter(Boolean);
      for (const t of tags) {
        await this.plugin.quickUpdateAnimeNote(this.item, { addTag: t });
      }
      this.close();
      if (typeof this.onSave === "function") {
        await this.onSave(tags);
      }
      new Notice(`已为《${this.item.name}》添加标签：#${tags.join(" #")}`);
    };

    saveBtn.onclick = async () => {
      await doSave();
    };
  }

  onClose() {
    this.contentEl.empty();
  }
};

var BatchTagManagerModal = class extends Modal {
  constructor(app, plugin, items) {
    super(app);
    this.plugin = plugin;
    this.allItems = items || [];
    this.selected = new Set();
    this.actionType = "add";
    this.searchQuery = "";
    this.statusFilter = "all";
    this.tagFilter = "all";
    this.targetTag = "";
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.style.width = "min(820px, 92vw)";
    this.modalEl.style.maxWidth = "92vw";
    this.modalEl.style.maxHeight = "90vh";
    this.modalEl.style.overflowY = "auto";

    contentEl.createEl("h2", { text: "批量管理已有笔记中的标签" });
    contentEl.createEl("p", {
      cls: "bangumi-modal-desc",
      text: "批量为选中的动画笔记添加新标签，或从笔记中批量移除已有标签。根标签 #bangumi 受到严格保护，绝不会被意外移除。"
    });

    // 1. 操作类型设置
    new Setting(contentEl)
      .setName("操作类型")
      .setDesc("选择是为选中的动画笔记批量添加标签，还是批量移除已有标签")
      .addDropdown((dropdown) => {
        dropdown.addOption("add", "批量添加标签");
        dropdown.addOption("remove", "批量移除已有标签");
        dropdown.setValue(this.actionType);
        dropdown.onChange((val) => {
          this.actionType = val;
          updateActionDesc();
          updateSubmitBtn();
        });
      });

    // 2. 目标标签输入
    const tagSetting = new Setting(contentEl)
      .setName("目标标签")
      .setDesc("输入要批量添加的标签（支持以空格或逗号输入多个，如：热血 奇幻）")
      .addText((text) => {
        text.setPlaceholder("如：热血、奇幻、冷门佳作...");
        text.setValue(this.targetTag);
        text.onChange((val) => {
          this.targetTag = val;
        });
      });

    const updateActionDesc = () => {
      if (this.actionType === "add") {
        tagSetting.setDesc("输入要批量添加的标签（支持以空格或逗号输入多个，如：热血 奇幻）");
      } else {
        tagSetting.setDesc("输入要批量移除的标签（如：厕纸。保护根标签 bangumi）");
      }
    };

    // 3. 筛选栏
    const filterSection = contentEl.createDiv({ cls: "bangumi-batch-filter-bar" });
    filterSection.style.display = "flex";
    filterSection.style.flexWrap = "wrap";
    filterSection.style.gap = "10px";
    filterSection.style.alignItems = "center";
    filterSection.style.margin = "12px 0";
    filterSection.style.padding = "8px 12px";
    filterSection.style.backgroundColor = "var(--background-secondary)";
    filterSection.style.borderRadius = "6px";

    const searchInput = filterSection.createEl("input", {
      type: "text",
      placeholder: "搜索动画名称..."
    });
    searchInput.style.flex = "1";
    searchInput.style.minWidth = "160px";
    searchInput.oninput = (e) => {
      this.searchQuery = e.target.value.toLowerCase().trim();
      renderList();
    };

    const statusSelect = filterSection.createEl("select");
    statusSelect.createEl("option", { text: "全部状态", value: "all" });
    for (const st of ["在看", "想看", "已看", "抛弃", "未设置"]) {
      statusSelect.createEl("option", { text: st, value: st });
    }
    statusSelect.onchange = (e) => {
      this.statusFilter = e.target.value;
      renderList();
    };

    const tagSelect = filterSection.createEl("select");
    tagSelect.createEl("option", { text: "全部现有标签", value: "all" });
    const allTags = new Set();
    for (const it of this.allItems) {
      const tokens = String(it.tags || "").split(/[,;\s#\[\]"']+/).filter(Boolean);
      for (const t of tokens) allTags.add(t);
    }
    for (const t of Array.from(allTags).sort()) {
      tagSelect.createEl("option", { text: `#${t}`, value: t });
    }
    tagSelect.onchange = (e) => {
      this.tagFilter = e.target.value;
      renderList();
    };

    // 4. 选择控制栏
    const controlBar = contentEl.createDiv();
    controlBar.style.display = "flex";
    controlBar.style.justifyContent = "space-between";
    controlBar.style.alignItems = "center";
    controlBar.style.margin = "8px 0";

    const btnGroup = controlBar.createDiv();
    const btnSelectAll = btnGroup.createEl("button", { text: "全选当前筛选结果" });
    btnSelectAll.style.marginRight = "8px";
    const btnDeselectAll = btnGroup.createEl("button", { text: "取消选择" });

    const countInfo = controlBar.createSpan({ cls: "bangumi-batch-counter" });
    countInfo.style.color = "var(--text-muted)";
    countInfo.style.fontSize = "13px";

    // 5. 笔记列表
    const listEl = contentEl.createDiv("bangumi-batch-note-list");
    listEl.style.maxHeight = "360px";
    listEl.style.overflowY = "auto";
    listEl.style.border = "1px solid var(--background-modifier-border)";
    listEl.style.borderRadius = "6px";
    listEl.style.padding = "6px";
    listEl.style.margin = "8px 0 16px 0";

    const getFiltered = () => {
      return this.allItems.filter((it) => {
        if (this.searchQuery) {
          const matchName = String(it.name || "").toLowerCase().includes(this.searchQuery);
          const matchJap = String(it.japaneseName || "").toLowerCase().includes(this.searchQuery);
          if (!matchName && !matchJap) return false;
        }
        if (this.statusFilter !== "all" && it.state !== this.statusFilter) {
          return false;
        }
        if (this.tagFilter !== "all") {
          const tokens = String(it.tags || "").split(/[,;\s#\[\]"']+/).filter(Boolean);
          if (!tokens.includes(this.tagFilter)) return false;
        }
        return true;
      });
    };

    const updateCounts = () => {
      const filtered = getFiltered();
      countInfo.textContent = `已选 ${this.selected.size} / 筛选出 ${filtered.length} 部（共 ${this.allItems.length} 部）`;
      updateSubmitBtn();
    };

    btnSelectAll.onclick = () => {
      const filtered = getFiltered();
      for (const it of filtered) {
        this.selected.add(it.file.path);
      }
      renderList();
    };

    btnDeselectAll.onclick = () => {
      this.selected.clear();
      renderList();
    };

    const renderList = () => {
      listEl.empty();
      const filtered = getFiltered();
      if (filtered.length === 0) {
        const empty = listEl.createDiv({ text: "未找到匹配的动画笔记" });
        empty.style.padding = "20px";
        empty.style.textAlign = "center";
        empty.style.color = "var(--text-muted)";
        updateCounts();
        return;
      }

      for (const it of filtered) {
        const row = listEl.createDiv({ cls: "bangumi-batch-row" });
        row.style.display = "flex";
        row.style.alignItems = "center";
        row.style.padding = "6px 10px";
        row.style.borderBottom = "1px solid var(--background-modifier-border-focus)";
        row.style.gap = "10px";
        row.style.cursor = "pointer";

        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = this.selected.has(it.file.path);
        cb.onchange = (e) => {
          e.stopPropagation();
          if (cb.checked) {
            this.selected.add(it.file.path);
          } else {
            this.selected.delete(it.file.path);
          }
          updateCounts();
        };

        row.onclick = () => {
          cb.checked = !cb.checked;
          if (cb.checked) {
            this.selected.add(it.file.path);
          } else {
            this.selected.delete(it.file.path);
          }
          updateCounts();
        };

        const titleEl = row.createDiv();
        titleEl.style.flex = "1";
        titleEl.style.fontWeight = "500";
        titleEl.textContent = it.name;

        const stateClass = (this.plugin && typeof this.plugin.getWatchStateClass === "function")
          ? this.plugin.getWatchStateClass(it.state)
          : (it.state || "未设置");
        const stateBadge = row.createSpan({
          cls: `bangumi-grid-state-badge is-${stateClass}`,
          text: it.state || "未设置"
        });
        stateBadge.style.fontSize = "11px";
        stateBadge.style.padding = "2px 6px";

        const tagsContainer = row.createDiv();
        tagsContainer.style.display = "flex";
        tagsContainer.style.gap = "4px";
        tagsContainer.style.flexWrap = "wrap";
        const tokens = String(it.tags || "").split(/[,;\s#\[\]"']+/).filter(Boolean);
        for (const t of tokens) {
          const tChip = tagsContainer.createSpan({ text: `#${t}` });
          tChip.style.fontSize = "11px";
          tChip.style.padding = "1px 5px";
          tChip.style.borderRadius = "3px";
          tChip.style.backgroundColor = "var(--background-modifier-form-field)";
          tChip.style.color = t === "bangumi" ? "var(--text-muted)" : "var(--text-accent)";
        }
      }

      updateCounts();
    };

    // 6. 底部操作栏
    const footer = contentEl.createDiv();
    footer.style.display = "flex";
    footer.style.justifyContent = "flex-end";
    footer.style.gap = "10px";
    footer.style.marginTop = "12px";

    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.onclick = () => this.close();

    const submitBtn = footer.createEl("button", { cls: "mod-cta" });

    const updateSubmitBtn = () => {
      const count = this.selected.size;
      if (this.actionType === "add") {
        submitBtn.textContent = `批量添加标签（已选 ${count} 部）`;
      } else {
        submitBtn.textContent = `批量移除标签（已选 ${count} 部）`;
      }
    };

    submitBtn.onclick = async () => {
      const cleanTarget = String(this.targetTag || "").trim();
      if (!cleanTarget) {
        new Notice("请输入要操作的标签名称！");
        return;
      }
      if (this.selected.size === 0) {
        new Notice("请至少选择一部动画笔记！");
        return;
      }

      const tags = cleanTarget.split(/[,;\s#]+/).filter(Boolean);
      if (this.actionType === "remove") {
        const hasBangumi = tags.some((t) => t.toLowerCase() === "bangumi");
        if (hasBangumi) {
          new Notice("根标签 #bangumi 受到系统保护，不可移除！");
          return;
        }
      }

      submitBtn.disabled = true;
      submitBtn.textContent = "正在处理中...";

      try {
        let successCount = 0;
        for (const filePath of this.selected) {
          const item = this.allItems.find((it) => it.file.path === filePath);
          if (!item || !item.file) continue;

          for (const t of tags) {
            if (this.actionType === "add") {
              await this.plugin.quickUpdateAnimeNote(item, { addTag: t });
            } else {
              await this.plugin.quickUpdateAnimeNote(item, { removeTag: t });
            }
          }
          successCount += 1;
        }

        this.close();
        const actionWord = this.actionType === "add" ? "添加" : "移除";
        new Notice(`已成功为 ${successCount} 部动画笔记${actionWord}标签：#${tags.join(" #")}`);
        await this.plugin.refreshOpenDashboardViews();
      } catch (err) {
        console.error("[Bangumi Manager] 批量管理标签失败:", err);
        new Notice(`批量处理失败: ${err.message}`);
      }
    };

    renderList();
    updateSubmitBtn();
  }

  onClose() {
    this.contentEl.empty();
  }
};

Object.defineProperty(BangumiManagerPlugin, "Dashboard3DSpace", {
  configurable: true,
  enumerable: true,
  get: getDashboard3DSpaceClass
});
module.exports = BangumiManagerPlugin;
Object.defineProperty(module.exports, "Dashboard3DSpace", {
  configurable: true,
  enumerable: true,
  get: getDashboard3DSpaceClass
});

