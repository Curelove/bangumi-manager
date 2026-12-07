/**
 * 宽屏「本地视频关联」整理工作台（双栏拖拽 + 持久化暂存区 + 智能预扫描 + 单集胶片槽）
 * ----------------------------------------------------------------------------
 * - 完整继承 6 大档案馆外观与亮/暗模式（--bm7-* 令牌），零宿主灰框按钮污染；
 * - 支持左侧电脑目录浏览器 -> 暂存区 -> 右侧动画卡片/单集槽位 双向拖拽与点击关联；
 * - 捕获阶段接管外部 Windows 资源管理器拖放，避免被 Obsidian 主窗口导入行为截胡；
 * - 保留 Windows 原生文件/文件夹选择窗口，不强制任何一种操作路径。
 */
const {
  isDesktopNodeAvailable,
  isMobileEnv,
  normalizeUnicodeNfc,
  getNativeFilePathCrossPlatform,
  pickNativeFolderOnDesktop,
  pickNativeFilesOnDesktop,
  listAvailableDrivesOnDesktop,
  tryRequireNode
} = require("./platform-env.js");
const noteUtils = require("./note-utils.js");
const v07Core = require("./v07-core.js");
const { normalizeAppearance } = require("./v07-themes.js");
const indexSvc = require("./local-media-index-service.js");
const bangumiApi = require("./bangumi-api.js");
const noteManager = require("./note-manager.js");
const { setSamplePreviewActive } = require("./onboarding-sample-service.js");
const { THEATER_CSS, LocalMediaLinkerTheater } = require("./local-media-linker-theater.js");

let obsidianMod = null;
try {
  obsidianMod = require("obsidian");
} catch (_) {}

const LOCAL_MEDIA_LINKER_CSS = String.raw`
.modal.bm-linker-modal-container{
  width:min(1240px, 95vw) !important;
  max-width:1240px !important;
  height:min(840px, 90vh) !important;
  max-height:92vh !important;
  padding:0 !important;
  border-radius:16px !important;
  overflow:hidden !important;
  border:1px solid var(--bm7-line, var(--background-modifier-border)) !important;
  background:var(--bm7-bg, var(--background-primary)) !important;
  box-shadow:0 26px 70px -18px rgb(0 0 0 / .48) !important;
}
.modal.bm-linker-modal-container[data-bm7-theme="follow"],
.bm-linker-shell[data-bm7-theme="follow"]{
  background:var(--background-primary) !important;
}
.modal.bm-linker-modal-container .modal-close-button{
  top:12px !important;
  right:12px !important;
  z-index:20 !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
  background:transparent !important;
}
.modal.bm-linker-modal-container .modal-close-button:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}
.bm-linker-modal-content{
  padding:0 !important;
  margin:0 !important;
  height:100% !important;
  max-height:100% !important;
  display:flex !important;
  flex-direction:column !important;
  overflow:hidden !important;
  min-width:0 !important;
}
.bm-linker-shell{
  position:relative;
  display:flex;
  flex-direction:column;
  width:100%;
  height:100%;
  min-width:0;
  min-height:0;
  overflow:hidden;
  color:var(--bm7-ink, var(--text-normal));
  background:var(--bm7-bg, var(--background-primary));
  font-size:13px;
}
.bm-linker-shell *,
.bm-linker-shell *::before,
.bm-linker-shell *::after{
  box-sizing:border-box;
}

/* 强制清零 Obsidian 原生 button 灰框污染 */
.bm-linker-shell button{
  appearance:none;
  -webkit-appearance:none;
  margin:0;
  font:inherit;
  box-shadow:none !important;
  background-image:none !important;
}
.bm-linker-shell .bm-lk-btn{
  display:inline-flex !important;
  align-items:center !important;
  justify-content:center !important;
  gap:6px;
  height:30px !important;
  min-height:30px !important;
  padding:0 11px !important;
  border-radius:8px !important;
  border:1px solid var(--bm7-line, var(--background-modifier-border)) !important;
  background:var(--bm7-surface, var(--background-primary)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
  font-size:12.5px !important;
  font-weight:600 !important;
  line-height:1 !important;
  white-space:nowrap !important;
  cursor:pointer;
  flex-shrink:0;
  transition:background .15s ease, border-color .15s ease, transform .14s ease, color .15s ease;
}
.bm-linker-shell .bm-lk-btn:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover)) !important;
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 45%, var(--bm7-line, var(--background-modifier-border))) !important;
}
.bm-linker-shell .bm-lk-btn:active{
  transform:translateY(1px);
}
.bm-linker-shell .bm-lk-btn:disabled{
  opacity:.52;
  cursor:default;
}
.bm-linker-shell .bm-lk-btn.is-sm{
  height:26px !important;
  min-height:26px !important;
  padding:0 9px !important;
  font-size:12px !important;
  border-radius:7px !important;
}
.bm-linker-shell .bm-lk-btn.is-primary{
  background:var(--bm7-accent, var(--interactive-accent)) !important;
  border-color:transparent !important;
  color:var(--bm7-accent-ink, #fff) !important;
}
.bm-linker-shell .bm-lk-btn.is-primary:hover{
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 86%, #000) !important;
}
.bm-linker-shell .bm-lk-btn.is-ghost{
  background:transparent !important;
  border-color:transparent !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
}
.bm-linker-shell .bm-lk-btn.is-ghost:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}
.bm-linker-shell .bm-lk-btn.is-danger-soft{
  color:var(--bm7-live, #e5484d) !important;
  border-color:color-mix(in srgb, var(--bm7-live, #e5484d) 32%, transparent) !important;
}
.bm-linker-shell .bm-lk-btn.is-danger-soft:hover{
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 10%, transparent) !important;
}
.bm-linker-shell .bm-lk-icon-btn{
  display:inline-flex !important;
  align-items:center !important;
  justify-content:center !important;
  width:28px !important;
  height:28px !important;
  min-height:28px !important;
  padding:0 !important;
  border-radius:7px !important;
  border:1px solid transparent !important;
  background:transparent !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
  cursor:pointer;
  flex-shrink:0;
  transition:background .15s ease, color .15s ease;
}
.bm-linker-shell .bm-lk-icon-btn:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}
.bm-linker-shell .bm-lk-icon-btn.is-active{
  color:var(--bm7-accent, var(--interactive-accent)) !important;
  background:var(--bm7-accent-soft, rgba(100,120,240,.12)) !important;
}

.bm-linker-shell .bm-lk-input,
.bm-linker-shell .bm-lk-select{
  height:30px;
  min-height:30px;
  padding:0 10px;
  border-radius:8px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
  color:var(--bm7-ink, var(--text-normal));
  font-size:12.5px;
  min-width:0;
}
.bm-linker-shell .bm-lk-select{
  appearance:none;
  -webkit-appearance:none;
  width:auto;
  padding:0 26px 0 10px;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat:no-repeat;
  background-position:right 8px center;
  background-size:12px 12px;
  cursor:pointer;
}
.bm-linker-shell .bm-lk-pop-trigger{
  display:inline-flex !important;
  align-items:center;
  justify-content:center;
  gap:5px;
  height:30px !important;
  min-height:30px !important;
  width:auto !important;
  min-width:0 !important;
  flex:0 0 auto;
  padding:0 9px 0 11px !important;
  border-radius:8px !important;
  border:1px solid var(--bm7-line, var(--background-modifier-border)) !important;
  background:var(--bm7-surface, var(--background-primary)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
  font-size:12.5px !important;
  font-weight:550;
  line-height:1 !important;
  white-space:nowrap !important;
  cursor:pointer;
  box-shadow:none !important;
  transition:border-color .15s ease, background .15s ease, color .15s ease;
}
.bm-linker-shell .bm-lk-pop-trigger:hover{
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 45%, var(--bm7-line)) !important;
  background:var(--bm7-surface-2, var(--background-secondary)) !important;
}
.bm-linker-shell .bm-lk-pop-trigger.is-active{
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 52%, var(--bm7-line)) !important;
  color:var(--bm7-accent, var(--interactive-accent)) !important;
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 7%, var(--bm7-surface, var(--background-primary))) !important;
}
.bm-linker-shell .bm-lk-pop-trigger .bm-lk-pop-chev{
  opacity:.72;
  flex:0 0 auto;
}
.bm-linker-shell .bm-lk-pop-trigger.is-sm{
  height:28px !important;
  min-height:28px !important;
  font-size:12px !important;
  padding:0 8px 0 10px !important;
}
.bm-lk-pop-menu-item{
  width:100% !important;
  display:flex !important;
  align-items:center !important;
  justify-content:space-between !important;
  text-align:left !important;
  gap:10px !important;
}
.bm-lk-pop-menu-item > span{
  text-align:left;
}
.bm-linker-shell .bm-lk-input:focus,
.bm-linker-shell .bm-lk-select:focus{
  outline:none;
  border-color:var(--bm7-accent, var(--interactive-accent));
  box-shadow:0 0 0 2.5px var(--bm7-accent-soft, rgba(100,120,240,.14));
}

/* 顶栏 */
.bm-lk-header{
  flex:0 0 auto;
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  justify-content:space-between;
  gap:10px 14px;
  padding:13px 52px 12px 18px;
  border-bottom:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-panel-bg, var(--bm7-surface, var(--background-primary)));
  min-width:0;
}
.bm-lk-title-group{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:8px 12px;
  min-width:0;
}
.bm-lk-title{
  display:inline-flex;
  align-items:center;
  gap:8px;
  margin:0;
  font-size:16px;
  font-weight:750;
  color:var(--bm7-ink, var(--text-normal));
}
.bm-lk-stat-pill{
  display:inline-flex;
  align-items:center;
  gap:5px;
  padding:3px 10px;
  border-radius:999px;
  font-size:12px;
  font-weight:600;
  color:var(--bm7-ink-2, var(--text-muted));
  background:color-mix(in srgb, var(--bm7-ink, #333) 6%, transparent);
}
.bm-lk-stat-pill.is-warn{
  color:var(--bm7-gold, #c6922a);
  background:color-mix(in srgb, var(--bm7-gold, #c6922a) 13%, transparent);
}
.bm-lk-header-right{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:8px;
  min-width:0;
}

/* 盘符自动迁移提示条 */
.bm-lk-drive-banner{
  flex:0 0 auto;
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  justify-content:space-between;
  gap:8px 12px;
  padding:9px 18px;
  background:color-mix(in srgb, var(--bm7-gold, #c6922a) 12%, var(--bm7-surface, var(--background-secondary)));
  border-bottom:1px solid color-mix(in srgb, var(--bm7-gold, #c6922a) 32%, transparent);
  font-size:12.5px;
}
.bm-lk-drive-banner-msg{
  display:flex;
  align-items:center;
  gap:8px;
  color:var(--bm7-ink, var(--text-normal));
  min-width:0;
  flex:1 1 280px;
}
.bm-lk-drive-banner-acts{
  display:flex;
  flex-wrap:wrap;
  gap:6px;
  align-items:center;
}
.bm-lk-remap-bar{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:8px;
  padding:8px 18px;
  border-bottom:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface-2, var(--background-secondary));
  font-size:12px;
}

/* 移动端视图切换 */
.bm-lk-mobile-switch{
  display:none;
  padding:8px 12px 0;
  flex:0 0 auto;
}

/* 主工作区 */
.bm-lk-body{
  flex:1 1 auto;
  min-height:0;
  overflow:hidden;
  display:flex;
  flex-direction:column;
}
.bm-lk-workbench{
  flex:1 1 auto;
  min-height:0;
  display:grid;
  grid-template-columns:minmax(330px, 43%) minmax(0, 1fr);
  gap:12px;
  padding:12px 16px 14px;
  overflow:hidden;
}
.bm-lk-col-left{
  display:flex;
  flex-direction:column;
  gap:10px;
  min-width:0;
  min-height:0;
  overflow:hidden;
}
.bm-lk-col-right{
  display:flex;
  flex-direction:column;
  gap:10px;
  min-width:0;
  min-height:0;
  overflow:hidden;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  border-radius:12px;
  background:var(--bm7-surface, var(--background-primary));
  padding:10px 12px;
}

.bm-lk-pane-card{
  display:flex;
  flex-direction:column;
  min-width:0;
  min-height:0;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  border-radius:12px;
  background:var(--bm7-surface, var(--background-primary));
  overflow:hidden;
}
.bm-lk-browser-card{
  flex:1.15 1 0;
  min-height:200px;
}
.bm-lk-staging-card{
  flex:0.95 1 0;
  min-height:190px;
  transition:border-color .16s ease, box-shadow .16s ease, background .16s ease;
}
.bm-lk-staging-card.is-drop-over{
  border-color:var(--bm7-accent, var(--interactive-accent));
  box-shadow:0 0 0 3px var(--bm7-accent-soft, rgba(100,120,240,.16));
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 4%, var(--bm7-surface, var(--background-primary)));
}

.bm-lk-pane-head{
  flex:0 0 auto;
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  justify-content:space-between;
  gap:6px 8px;
  padding:8px 11px;
  border-bottom:1px solid var(--bm7-line, var(--background-modifier-border));
  background:color-mix(in srgb, var(--bm7-surface-2, var(--background-secondary)) 65%, transparent);
}
.bm-lk-pane-title{
  display:inline-flex;
  align-items:center;
  gap:6px;
  font-size:13px;
  font-weight:700;
  color:var(--bm7-ink, var(--text-normal));
  min-width:0;
}
.bm-lk-saved-badge{
  display:inline-flex;
  align-items:center;
  gap:3px;
  padding:1px 7px;
  border-radius:999px;
  font-size:12px;
  font-weight:600;
  color:var(--bm7-ok, #2f9e6e);
  background:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 12%, transparent);
}
.bm-lk-pane-tools{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:5px;
}

/* 盘符与收藏快捷条 */
.bm-lk-quick-strip{
  flex:0 0 auto;
  display:flex;
  align-items:center;
  gap:5px;
  padding:6px 10px 5px;
  overflow-x:auto;
  scrollbar-width:thin;
  border-bottom:1px solid color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 65%, transparent);
}
.bm-lk-quick-strip::-webkit-scrollbar{
  height:4px;
}
.bm-lk-quick-strip::-webkit-scrollbar-track{
  background:transparent;
}
.bm-lk-quick-strip::-webkit-scrollbar-thumb{
  border-radius:999px;
  background:color-mix(in srgb, var(--bm7-ink-3, #888) 38%, transparent);
}
.bm-lk-chip-btn{
  display:inline-flex !important;
  align-items:center !important;
  gap:4px;
  height:25px !important;
  min-height:25px !important;
  padding:0 9px !important;
  border-radius:999px !important;
  border:1px solid var(--bm7-line, var(--background-modifier-border)) !important;
  background:var(--bm7-surface-2, var(--background-secondary)) !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
  font-size:12px !important;
  font-weight:600 !important;
  white-space:nowrap !important;
  flex-shrink:0;
  cursor:pointer;
}
.bm-linker-shell .bm-lk-chip-btn:hover,
.bm-linker-shell .bm-lk-chip-btn.is-active{
  color:var(--bm7-accent, var(--interactive-accent)) !important;
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 45%, transparent) !important;
  background:var(--bm7-accent-soft, rgba(100,120,240,.12)) !important;
}

/* 路径面包屑与目录筛选 */
.bm-lk-nav-bar{
  flex:0 0 auto;
  display:flex;
  align-items:center;
  gap:8px;
  padding:6px 10px;
  border-bottom:1px solid color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 65%, transparent);
  min-width:0;
}
.bm-lk-crumbs{
  flex:1 1 auto;
  min-width:0;
  display:flex;
  align-items:center;
  gap:2px;
  overflow-x:auto;
  scrollbar-width:none;
  padding:2px 6px;
  border-radius:7px;
  background:var(--bm7-surface-2, var(--background-secondary));
}
.bm-lk-crumb-ellipsis{
  color:var(--bm7-ink-3, var(--text-faint));
  font-size:12px;
  padding:0 4px;
  user-select:none;
  flex-shrink:0;
}
.bm-lk-crumbs::-webkit-scrollbar{display:none;}
.bm-lk-crumb{
  height:22px !important;
  min-height:22px !important;
  padding:0 6px !important;
  border:none !important;
  border-radius:5px !important;
  background:transparent !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
  font-size:12px !important;
  white-space:nowrap !important;
  cursor:pointer;
  flex-shrink:0;
}
.bm-lk-crumb:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}
.bm-lk-crumb-sep{
  color:var(--bm7-ink-3, var(--text-faint));
  font-size:12px;
  user-select:none;
}

.bm-lk-filter-row{
  flex:0 0 auto;
  display:flex;
  align-items:center;
  gap:6px;
  padding:6px 10px;
  border-bottom:1px solid color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 55%, transparent);
}
.bm-lk-filter-row .bm-lk-input{
  flex:1 1 auto;
  height:27px;
  min-height:27px;
  font-size:12px;
}
.bm-lk-check-pill{
  display:inline-flex;
  align-items:center;
  gap:5px;
  font-size:12px;
  color:var(--bm7-ink-2, var(--text-muted));
  cursor:pointer;
  white-space:nowrap;
  user-select:none;
}

/* 文件/目录列表 */
.bm-lk-scroll-list{
  flex:1 1 auto;
  min-height:0;
  overflow-y:auto;
  overflow-x:hidden;
  padding:6px 8px;
  display:flex;
  flex-direction:column;
  gap:3px;
}
.bm-lk-file-row{
  display:flex;
  align-items:center;
  gap:8px;
  padding:6px 8px;
  border-radius:8px;
  border:1px solid transparent;
  background:transparent;
  cursor:grab;
  min-width:0;
  user-select:none;
  transition:background .13s ease, border-color .13s ease;
}
.bm-lk-file-row:hover{
  background:var(--bm7-surface-2, var(--background-secondary));
}
.bm-lk-file-row.is-selected{
  background:var(--bm7-accent-soft, rgba(100,120,240,.13));
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 36%, transparent);
}
.bm-lk-file-row.is-dragging{
  opacity:.55;
}
.bm-lk-file-ico{
  flex-shrink:0;
  color:var(--bm7-ink-2, var(--text-muted));
  display:inline-flex;
}
.bm-lk-file-row[data-kind="folder"] .bm-lk-file-ico{
  color:var(--bm7-gold, #c6922a);
}
.bm-lk-file-main{
  flex:1 1 auto;
  min-width:0;
  display:flex;
  flex-direction:column;
  gap:1px;
}
.bm-lk-file-name{
  font-size:12.5px;
  font-weight:550;
  color:var(--bm7-ink, var(--text-normal));
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}
.bm-lk-file-sub{
  font-size:12px;
  color:var(--bm7-ink-3, var(--text-faint));
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}
.bm-lk-ep-tag{
  flex-shrink:0;
  padding:1px 6px;
  border-radius:6px;
  font-size:12px;
  font-weight:650;
  font-variant-numeric:tabular-nums;
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 14%, transparent);
  color:var(--bm7-accent, var(--interactive-accent));
}
.bm-lk-row-add{
  opacity:.72;
}
.bm-lk-file-row:hover .bm-lk-row-add{
  opacity:1;
}

/* 暂存区条目与折叠分组 */
.bm-lk-selection-bar{
  flex:0 0 auto;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  padding:7px 10px;
  border-top:1px solid var(--bm7-line, var(--background-modifier-border));
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 9%, var(--bm7-surface, var(--background-primary)));
  font-size:12px;
}
.bm-lk-stg-stack{
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  border-radius:9px;
  background:var(--bm7-surface-2, var(--background-secondary));
  overflow:hidden;
}
.bm-lk-stg-stack-head{
  display:flex;
  align-items:center;
  gap:7px;
  padding:6px 8px;
  cursor:grab;
  min-width:0;
}
.bm-lk-stg-stack-head:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover));
}
.bm-lk-stg-stack-children{
  padding:4px 6px 6px 18px;
  display:flex;
  flex-direction:column;
  gap:3px;
  border-top:1px solid color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 65%, transparent);
  background:var(--bm7-surface, var(--background-primary));
}
.bm-lk-status-dot{
  width:7px;
  height:7px;
  border-radius:50%;
  flex-shrink:0;
  background:var(--bm7-ink-3, var(--text-faint));
}
.bm-lk-status-dot.is-ok{background:var(--bm7-ok, #2f9e6e);}
.bm-lk-status-dot.is-offline{background:var(--bm7-gold, #c6922a);}
.bm-lk-status-dot.is-missing{background:var(--bm7-live, #e5484d);}

.bm-lk-empty-drop{
  flex:1 1 auto;
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:18px;
  text-align:center;
  color:var(--bm7-ink-3, var(--text-faint));
  font-size:12.5px;
  line-height:1.55;
  border:1.5px dashed color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 90%, transparent);
  border-radius:10px;
  margin:4px;
}

/* 右侧动画筛选与列表 */
.bm-lk-anime-toolbar{
  flex:0 0 auto;
  display:flex;
  flex-direction:column;
  gap:7px;
  min-width:0;
}
.bm-lk-anime-search-row{
  display:flex;
  align-items:center;
  gap:8px;
  min-width:0;
}
.bm-lk-anime-search-row .bm-lk-input{
  flex:1 1 auto;
  min-width:0;
}
.bm-lk-anime-search-row .bm-lk-select{
  flex:0 0 auto;
  width:auto;
  min-width:0;
  white-space:nowrap;
}
.bm-lk-anime-filter-row{
  display:flex;
  align-items:center;
  justify-content:space-between;
  flex-wrap:wrap;
  gap:6px 8px;
  min-width:0;
}
.bm-lk-drop-helper{
  font-size:12px;
  color:var(--bm7-ink-2, var(--text-muted));
  padding:6px 10px;
  border-radius:8px;
  border:1px dashed color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 36%, var(--bm7-line, var(--background-modifier-border)));
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 4%, var(--bm7-surface-2, var(--background-secondary)));
}
.bm-lk-file-sub.is-warn-txt{
  color:var(--bm7-live, #e5484d);
  font-weight:550;
}
.bm-lk-anime-list{
  flex:1 1 auto;
  min-height:0;
  overflow-y:auto;
  overflow-x:hidden;
  display:flex;
  flex-direction:column;
  gap:10px;
  padding-right:2px;
}
.bm-lk-anime-card{
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  border-radius:12px;
  background:var(--bm7-surface, var(--background-primary));
  padding:10px 12px;
  display:flex;
  flex-direction:column;
  gap:8px;
  min-width:0;
  transition:border-color .16s ease, box-shadow .16s ease, background .16s ease, transform .16s ease;
}
.bm-lk-anime-card.is-focused{
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 52%, var(--bm7-line, var(--background-modifier-border)));
}
.bm-lk-anime-card.is-drop-over{
  border-color:var(--bm7-accent, var(--interactive-accent));
  box-shadow:0 0 0 3px var(--bm7-accent-soft, rgba(100,120,240,.16));
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 3.5%, var(--bm7-surface, var(--background-primary)));
}
.bm-lk-anime-top{
  display:flex;
  align-items:flex-start;
  gap:10px;
  min-width:0;
}
.bm-lk-anime-cover{
  width:44px;
  height:62px;
  border-radius:7px;
  flex-shrink:0;
}
.bm-lk-anime-meta{
  flex:1 1 auto;
  min-width:0;
  display:flex;
  flex-direction:column;
  gap:3px;
}
.bm-lk-anime-title-row{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:6px;
  min-width:0;
}
.bm-lk-anime-name{
  font-size:14px;
  font-weight:720;
  color:var(--bm7-ink, var(--text-normal));
  overflow-wrap:anywhere;
}
.bm-lk-anime-sub{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:6px 10px;
  font-size:12px;
  color:var(--bm7-ink-2, var(--text-muted));
}
.bm-lk-anime-acts{
  display:flex;
  align-items:center;
  gap:5px;
  flex-shrink:0;
}

/* 已关联路径芯片 */
.bm-lk-sources-wrap{
  display:flex;
  flex-wrap:wrap;
  gap:5px;
  min-width:0;
}
.bm-lk-source-chip{
  display:inline-flex;
  align-items:center;
  gap:5px;
  max-width:100%;
  padding:3px 8px;
  border-radius:8px;
  font-size:12px;
  background:var(--bm7-surface-2, var(--background-secondary));
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  color:var(--bm7-ink, var(--text-normal));
  min-width:0;
}
.bm-lk-source-chip.is-missing{
  border-color:color-mix(in srgb, var(--bm7-live, #e5484d) 45%, transparent);
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 8%, transparent);
}
.bm-lk-source-chip.is-offline{
  border-color:color-mix(in srgb, var(--bm7-gold, #c6922a) 45%, transparent);
  background:color-mix(in srgb, var(--bm7-gold, #c6922a) 8%, transparent);
}
.bm-lk-source-path{
  max-width:260px;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}
.bm-lk-source-tag{
  font-size:12px;
  color:var(--bm7-accent, var(--interactive-accent));
  font-weight:650;
  flex-shrink:0;
}
.bm-lk-chip-mini-btn{
  display:inline-flex !important;
  align-items:center !important;
  justify-content:center !important;
  width:20px !important;
  height:20px !important;
  min-height:20px !important;
  padding:0 !important;
  border:none !important;
  border-radius:5px !important;
  background:transparent !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
  cursor:pointer;
}
.bm-lk-chip-mini-btn:hover{
  background:var(--bm7-surface-3, var(--background-modifier-hover)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}

.bm-lk-warn-box{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  padding:8px 10px;
  border-radius:9px;
  background:color-mix(in srgb, var(--bm7-gold, #c6922a) 11%, transparent);
  border:1px solid color-mix(in srgb, var(--bm7-gold, #c6922a) 32%, transparent);
  font-size:12px;
  line-height:1.5;
}

/* 剧集胶片格 */
.bm-lk-ep-section{
  display:flex;
  flex-direction:column;
  gap:8px;
  padding-top:6px;
  border-top:1px dashed color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 85%, transparent);
}
.bm-lk-ep-grid{
  display:grid;
  grid-template-columns:repeat(auto-fill, minmax(58px, 1fr));
  gap:6px;
  min-width:0;
}
.bm-linker-shell .bm-lk-ep-slot{
  position:relative;
  display:flex !important;
  flex-direction:column !important;
  align-items:center !important;
  justify-content:center !important;
  gap:1px;
  height:42px !important;
  min-height:42px !important;
  padding:3px 4px !important;
  border-radius:8px !important;
  border:1px dashed color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 95%, transparent) !important;
  background:var(--bm7-surface-2, var(--background-secondary)) !important;
  color:var(--bm7-ink-3, var(--text-faint)) !important;
  font-variant-numeric:tabular-nums;
  cursor:pointer;
  transition:transform .16s ease, border-color .16s ease, background .16s ease, box-shadow .16s ease;
}
.bm-linker-shell .bm-lk-ep-slot:hover{
  transform:translateY(-1px);
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 55%, transparent) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}
.bm-linker-shell .bm-lk-ep-slot.is-ready{
  border-style:solid !important;
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 45%, var(--bm7-line, var(--background-modifier-border))) !important;
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 10%, var(--bm7-surface, var(--background-primary))) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
}
.bm-linker-shell .bm-lk-ep-slot.is-watched{
  border-style:solid !important;
  border-color:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 35%, var(--bm7-line, var(--background-modifier-border))) !important;
  background:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 9%, var(--bm7-surface, var(--background-primary))) !important;
  color:var(--bm7-ink-2, var(--text-muted)) !important;
}
.bm-linker-shell .bm-lk-ep-slot.is-missing{
  border-style:solid !important;
  border-color:color-mix(in srgb, var(--bm7-live, #e5484d) 55%, transparent) !important;
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 9%, transparent) !important;
  color:var(--bm7-live, #e5484d) !important;
}
.bm-linker-shell .bm-lk-ep-slot.is-active{
  box-shadow:0 0 0 2.5px var(--bm7-accent, var(--interactive-accent)) !important;
}
.bm-linker-shell .bm-lk-ep-slot.is-drag-target-hint{
  border-style:solid !important;
  border-color:var(--bm7-accent, var(--interactive-accent)) !important;
  box-shadow:0 0 0 3px var(--bm7-accent-soft, rgba(100,120,240,.24)) !important;
  transform:scale(1.05);
}
.bm-linker-shell .bm-lk-ep-slot.is-drop-confirmed{
  animation:bm-lk-pulse .42s cubic-bezier(.22,.85,.32,1);
}
@keyframes bm-lk-pulse{
  0%{transform:scale(.94)}
  50%{transform:scale(1.07)}
  100%{transform:scale(1)}
}
.bm-lk-ep-num{
  font-size:12.5px;
  font-weight:700;
  line-height:1.15;
}
.bm-lk-ep-sub{
  font-size:12px;
  line-height:1;
  opacity:.85;
}
.bm-lk-ep-pin{
  position:absolute;
  top:2px;
  right:3px;
  color:var(--bm7-accent, var(--interactive-accent));
  display:inline-flex;
}

.bm-lk-ep-detail{
  padding:9px 11px;
  border-radius:9px;
  background:var(--bm7-surface-2, var(--background-secondary));
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  display:flex;
  flex-direction:column;
  gap:7px;
  font-size:12px;
}
.bm-lk-ep-detail-path{
  color:var(--bm7-ink-2, var(--text-muted));
  overflow-wrap:anywhere;
  line-height:1.45;
}

.bm-lk-extras-zone{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:6px;
  padding:7px 9px;
  border-radius:9px;
  background:color-mix(in srgb, var(--bm7-surface-2, var(--background-secondary)) 70%, transparent);
  border:1px dashed var(--bm7-line, var(--background-modifier-border));
  font-size:12px;
}
.bm-lk-extras-zone.is-drop-over{
  border-color:var(--bm7-accent, var(--interactive-accent));
  background:var(--bm7-accent-soft, rgba(100,120,240,.12));
}

/* 模式二：智能扫描匹配 */
.bm-lk-scan-view{
  flex:1 1 auto;
  min-height:0;
  display:flex;
  flex-direction:column;
  overflow:hidden;
}
.bm-lk-scan-top{
  flex:0 0 auto;
  display:flex;
  flex-direction:column;
  gap:10px;
  padding:12px 18px;
  border-bottom:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
}
.bm-lk-scan-dirs{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:6px;
}
.bm-lk-scan-results{
  flex:1 1 auto;
  min-height:0;
  overflow-y:auto;
  padding:14px 18px;
  display:flex;
  flex-direction:column;
  gap:14px;
}
.bm-lk-scan-group{
  display:flex;
  flex-direction:column;
  gap:8px;
}
.bm-lk-scan-group-head{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  font-size:13px;
  font-weight:720;
}
.bm-lk-scan-row{
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  justify-content:space-between;
  gap:8px 12px;
  padding:8px 11px;
  border-radius:10px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
  min-width:0;
}
.bm-lk-scan-left{
  display:flex;
  align-items:center;
  gap:8px;
  flex:1 1 260px;
  min-width:0;
}
.bm-lk-scan-right{
  display:flex;
  align-items:center;
  gap:8px;
  flex:1 1 260px;
  min-width:0;
  justify-content:flex-end;
}
.bm-lk-scan-footer{
  flex:0 0 auto;
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  justify-content:space-between;
  gap:10px;
  padding:10px 18px;
  border-top:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-panel-bg, var(--bm7-surface, var(--background-primary)));
}

/* 顶栏功能演示按钮与可点击红色待确认按钮 */
.bm-linker-shell .bm-lk-demo-btn{
  display:inline-flex !important;
  align-items:center !important;
  justify-content:center !important;
  gap:5px;
  height:26px !important;
  min-height:26px !important;
  padding:0 10px !important;
  border-radius:999px !important;
  border:1px solid color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 36%, transparent) !important;
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 11%, transparent) !important;
  color:var(--bm7-accent, var(--interactive-accent)) !important;
  font-size:12px !important;
  font-weight:650 !important;
  line-height:1 !important;
  white-space:nowrap !important;
  cursor:pointer;
  flex-shrink:0;
  transition:background .15s ease, border-color .15s ease, transform .14s ease;
}
.bm-linker-shell .bm-lk-demo-btn:hover{
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 19%, transparent) !important;
  border-color:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 60%, transparent) !important;
}
.bm-linker-shell .bm-lk-demo-btn:active{
  transform:scale(.97);
}

.bm-linker-shell .bm-lk-stat-pill.is-warn.is-clickable{
  display:inline-flex !important;
  align-items:center !important;
  gap:5px;
  height:26px !important;
  min-height:26px !important;
  padding:0 10px !important;
  border-radius:999px !important;
  border:1px solid color-mix(in srgb, var(--bm7-live, #e5484d) 40%, transparent) !important;
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 12%, transparent) !important;
  color:var(--bm7-live, #e5484d) !important;
  font-size:12px !important;
  font-weight:680 !important;
  line-height:1 !important;
  white-space:nowrap !important;
  cursor:pointer;
  flex-shrink:0;
  transition:background .15s ease, border-color .15s ease, transform .14s ease, box-shadow .15s ease;
}
.bm-linker-shell .bm-lk-stat-pill.is-warn.is-clickable:hover{
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 20%, transparent) !important;
  border-color:color-mix(in srgb, var(--bm7-live, #e5484d) 65%, transparent) !important;
}
.bm-linker-shell .bm-lk-stat-pill.is-warn.is-clickable.is-active{
  background:var(--bm7-live, #e5484d) !important;
  border-color:var(--bm7-live, #e5484d) !important;
  color:#ffffff !important;
  box-shadow:0 0 0 2.5px color-mix(in srgb, var(--bm7-live, #e5484d) 26%, transparent) !important;
}
.bm-linker-shell .bm-lk-stat-pill.is-warn.is-clickable.is-hidden{
  display:none !important;
}

/* 右侧面板顺滑切换与专属待确认面板 */
.bm-lk-pane-enter{
  animation:bm-lk-pane-slide-in .26s cubic-bezier(.22,1,.36,1);
}
@keyframes bm-lk-pane-slide-in{
  from{
    opacity:0;
    transform:translateX(14px);
  }
  to{
    opacity:1;
    transform:translateX(0);
  }
}
.bm-lk-attn-header{
  flex:0 0 auto;
  display:flex;
  align-items:center;
  justify-content:space-between;
  flex-wrap:wrap;
  gap:8px 10px;
  padding:10px 12px;
  border-radius:12px;
  border:1px solid color-mix(in srgb, var(--bm7-live, #e5484d) 32%, var(--bm7-line, var(--background-modifier-border)));
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 8%, var(--bm7-panel-bg, var(--bm7-surface, var(--background-primary))));
}
.bm-lk-attn-header.is-ok{
  border-color:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 36%, var(--bm7-line, var(--background-modifier-border)));
  background:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 8%, var(--bm7-panel-bg, var(--bm7-surface, var(--background-primary))));
}
.bm-lk-attn-title-wrap{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:7px 9px;
  min-width:0;
}
.bm-lk-attn-title{
  display:inline-flex;
  align-items:center;
  gap:6px;
  font-size:14.5px;
  font-weight:750;
  color:var(--bm7-ink, var(--text-normal));
}
.bm-lk-attn-title svg{
  color:var(--bm7-live, #e5484d);
}
.bm-lk-attn-header.is-ok .bm-lk-attn-title svg{
  color:var(--bm7-ok, #2f9e6e);
}
.bm-lk-attn-count{
  display:inline-flex;
  align-items:center;
  padding:2px 9px;
  border-radius:999px;
  font-size:12px;
  font-weight:650;
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 14%, transparent);
  color:var(--bm7-live, #e5484d);
}
.bm-lk-attn-count.is-ok{
  background:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 15%, transparent);
  color:var(--bm7-ok, #2f9e6e);
}
.bm-lk-attn-body{
  flex:1 1 auto;
  min-height:0;
  overflow-y:auto;
  display:flex;
  flex-direction:column;
  gap:12px;
  padding-right:2px;
}
.bm-lk-attn-sec{
  display:flex;
  flex-direction:column;
  gap:8px;
}
.bm-lk-attn-sec-head{
  display:flex;
  align-items:center;
  justify-content:space-between;
  flex-wrap:wrap;
  gap:8px;
  font-size:12.5px;
  font-weight:720;
  color:var(--bm7-ink-2, var(--text-muted));
  padding:2px 2px 0;
}
.bm-lk-attn-card{
  display:flex;
  flex-direction:column;
  gap:8px;
  padding:11px 12px;
  border-radius:12px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-panel-bg, var(--bm7-surface, var(--background-primary)));
}
.bm-lk-attn-card.is-missing-card{
  border-color:color-mix(in srgb, var(--bm7-live, #e5484d) 28%, var(--bm7-line, var(--background-modifier-border)));
}
.bm-lk-attn-card-head{
  display:flex;
  align-items:center;
  justify-content:space-between;
  flex-wrap:wrap;
  gap:8px;
  min-width:0;
}
.bm-lk-attn-card-info{
  display:flex;
  align-items:center;
  gap:9px;
  min-width:0;
  flex:1 1 200px;
}
.bm-lk-attn-mini-cover{
  width:34px;
  height:48px;
  border-radius:6px;
  flex-shrink:0;
}
.bm-lk-attn-item{
  display:flex;
  align-items:center;
  justify-content:space-between;
  flex-wrap:wrap;
  gap:8px 10px;
  padding:8px 10px;
  border-radius:9px;
  background:var(--bm7-surface-2, var(--background-secondary));
  border:1px solid color-mix(in srgb, var(--bm7-line, var(--background-modifier-border)) 82%, transparent);
  min-width:0;
}
.bm-lk-attn-item-main{
  flex:1 1 240px;
  min-width:0;
  display:flex;
  flex-direction:column;
  gap:3px;
}
.bm-lk-attn-item-top{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:6px;
  font-size:12.5px;
  font-weight:650;
  color:var(--bm7-ink, var(--text-normal));
}
.bm-lk-attn-slot-tag{
  display:inline-flex;
  align-items:center;
  padding:1px 7px;
  border-radius:6px;
  font-size:12px;
  font-weight:650;
  background:color-mix(in srgb, var(--bm7-ink, #333) 8%, transparent);
  color:var(--bm7-ink, var(--text-normal));
}
.bm-lk-attn-status{
  display:inline-flex;
  align-items:center;
  padding:1px 7px;
  border-radius:6px;
  font-size:12px;
  font-weight:650;
  background:color-mix(in srgb, var(--bm7-live, #e5484d) 13%, transparent);
  color:var(--bm7-live, #e5484d);
}
.bm-lk-attn-status.is-offline{
  background:color-mix(in srgb, var(--bm7-gold, #c6922a) 15%, transparent);
  color:var(--bm7-gold, #c6922a);
}
.bm-lk-attn-path{
  font-size:12px;
  color:var(--bm7-ink-2, var(--text-muted));
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
  min-width:0;
}
.bm-lk-attn-acts{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:6px;
  flex-shrink:0;
}
.bm-lk-attn-ok-card{
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  text-align:center;
  gap:10px;
  padding:34px 20px;
  border-radius:14px;
  border:1px solid color-mix(in srgb, var(--bm7-ok, #2f9e6e) 35%, var(--bm7-line, var(--background-modifier-border)));
  background:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 7%, var(--bm7-surface, var(--background-primary)));
}
.bm-lk-attn-ok-icon{
  display:inline-flex;
  align-items:center;
  justify-content:center;
  width:42px;
  height:42px;
  border-radius:50%;
  background:color-mix(in srgb, var(--bm7-ok, #2f9e6e) 15%, transparent);
  color:var(--bm7-ok, #2f9e6e);
}

/* v0.9.9 未建档目录「批量识别并新建动画笔记」三态入藏队列面板 */
.bm-lk-batch-panel{
  display:flex;
  flex-direction:column;
  gap:12px;
  min-height:0;
  flex:1 1 auto;
}
.bm-lk-batch-head{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:10px;
  flex-wrap:wrap;
  padding:12px 14px;
  border-radius:12px;
  border:1px solid color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 30%, var(--bm7-line, var(--background-modifier-border)));
  background:color-mix(in srgb, var(--bm7-accent, var(--interactive-accent)) 6%, var(--bm7-surface, var(--background-primary)));
}
.bm-lk-batch-title-wrap{
  display:flex;
  flex-direction:column;
  gap:3px;
  min-width:0;
  flex:1 1 260px;
}
.bm-lk-batch-title{
  font-size:14.5px;
  font-weight:750;
  color:var(--bm7-ink, var(--text-normal));
  display:flex;
  align-items:center;
  gap:7px;
}
.bm-lk-batch-sub{
  font-size:12px;
  color:var(--bm7-ink-2, var(--text-muted));
  line-height:1.45;
}
.bm-lk-batch-controls{
  display:flex;
  align-items:center;
  gap:8px;
  flex-wrap:wrap;
}
.bm-lk-batch-select{
  appearance:none;
  -webkit-appearance:none;
  height:30px;
  width:auto;
  min-width:0;
  padding:0 24px 0 10px;
  border-radius:8px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat:no-repeat;
  background-position:right 7px center;
  background-size:11px 11px;
  color:var(--bm7-ink, var(--text-normal));
  font-size:12px;
  cursor:pointer;
}
.bm-lk-batch-progress-box{
  display:flex;
  flex-direction:column;
  gap:10px;
  padding:22px 18px;
  border-radius:12px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
}
.bm-lk-batch-bar{
  width:100%;
  height:7px;
  border-radius:999px;
  background:color-mix(in srgb, var(--bm7-ink, var(--text-normal)) 10%, transparent);
  overflow:hidden;
}
.bm-lk-batch-bar-fill{
  height:100%;
  border-radius:inherit;
  background:var(--bm7-accent, var(--interactive-accent));
  transition:width .24s ease;
}
.bm-lk-batch-list{
  display:flex;
  flex-direction:column;
  gap:9px;
  overflow-y:auto;
  min-height:0;
  flex:1 1 auto;
  padding-right:3px;
}
.bm-lk-batch-row{
  display:grid;
  grid-template-columns:minmax(220px, 0.95fr) auto minmax(280px, 1.4fr);
  align-items:start;
  gap:10px;
  padding:10px 12px;
  border-radius:11px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
  min-width:0;
}
.bm-lk-batch-row.is-unchecked{
  opacity:0.56;
}
.bm-lk-batch-src{
  display:flex;
  align-items:flex-start;
  gap:8px;
  min-width:0;
}
.bm-lk-batch-arrow{
  padding-top:8px;
  color:var(--bm7-ink-3, var(--text-faint));
}
.bm-lk-batch-cand{
  display:flex;
  flex-direction:column;
  gap:7px;
  min-width:0;
}
.bm-lk-batch-cand-main{
  display:flex;
  align-items:flex-start;
  gap:9px;
  min-width:0;
}
.bm-lk-batch-cover{
  width:42px;
  height:58px;
  border-radius:6px;
  overflow:hidden;
  flex-shrink:0;
  background:var(--bm7-surface-2, var(--background-secondary));
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  display:flex;
  align-items:center;
  justify-content:center;
  color:var(--bm7-ink-3, var(--text-faint));
}
.bm-lk-batch-cover img{
  width:100%;
  height:100%;
  object-fit:cover;
  display:block;
}
.bm-lk-batch-cand-meta{
  display:flex;
  flex-direction:column;
  gap:3px;
  min-width:0;
  flex:1 1 auto;
}
.bm-lk-batch-cand-title{
  font-size:13px;
  font-weight:700;
  color:var(--bm7-ink, var(--text-normal));
  line-height:1.35;
  word-break:break-word;
}
.bm-lk-batch-cand-desc{
  font-size:12px;
  color:var(--bm7-ink-2, var(--text-muted));
  line-height:1.4;
  word-break:break-word;
}
.bm-lk-batch-tools{
  display:flex;
  align-items:center;
  gap:6px;
  flex-wrap:wrap;
  min-width:0;
}
.bm-lk-batch-search-inp{
  flex:1 1 150px;
  min-width:0;
  height:30px;
  padding:0 10px;
  border-radius:7px;
  border:1px solid var(--bm7-line, var(--background-modifier-border)) !important;
  background:var(--bm7-surface, var(--background-primary)) !important;
  color:var(--bm7-ink, var(--text-normal)) !important;
  font-size:12px;
  box-shadow:none !important;
}
.bm-lk-batch-search-inp::placeholder{
  color:var(--bm7-ink-3, var(--text-faint)) !important;
}
.bm-lk-batch-search-inp:focus{
  border-color:var(--bm7-accent, var(--interactive-accent)) !important;
  outline:none !important;
}
.bm-lk-batch-inline-label{
  font-size:11.5px;
  font-weight:650;
  color:var(--bm7-ink-2, var(--text-muted));
  flex-shrink:0;
}
.bm-lk-batch-foot-note{
  margin-top:4px;
  padding:10px 14px 12px;
  border-top:1px dashed var(--bm7-line, var(--background-modifier-border));
  font-size:12px;
  color:var(--bm7-ink-3, var(--text-faint));
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  flex-wrap:wrap;
  flex-shrink:0;
}
.bm-lk-batch-custom-badge{
  display:inline-flex;
  align-items:center;
  gap:4px;
  padding:2px 8px;
  border-radius:999px;
  font-size:11.5px;
  font-weight:650;
  background:color-mix(in srgb, var(--bm7-gold, #c6922a) 16%, transparent);
  color:var(--bm7-gold, #c6922a);
}
.bm-lk-batch-done-list{
  display:flex;
  flex-direction:column;
  gap:6px;
}
.bm-lk-batch-done-item{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:10px;
  flex-wrap:wrap;
  padding:8px 11px;
  border-radius:9px;
  border:1px solid var(--bm7-line, var(--background-modifier-border));
  background:var(--bm7-surface, var(--background-primary));
}
@media (max-width: 820px){
  .bm-lk-batch-row{
    grid-template-columns:minmax(0, 1fr);
    gap:8px;
  }
  .bm-lk-batch-arrow{
    display:none;
  }
}

/* 飞入暂存区的幽灵动效 */
.bm-lk-fly-ghost{
  position:fixed;
  z-index:10099;
  pointer-events:none;
  padding:4px 10px;
  border-radius:999px;
  background:var(--bm7-accent, var(--interactive-accent));
  color:var(--bm7-accent-ink, #fff);
  font-size:12px;
  font-weight:650;
  box-shadow:0 8px 20px -6px rgb(0 0 0 / .35);
  transition:transform .34s cubic-bezier(.22,.85,.32,1), opacity .34s ease;
}

.bm-linker-shell[data-bm7-motion="off"] *,
.bm-linker-shell[data-bm7-motion-tier="off"] *{
  animation:none !important;
  transition:none !important;
}
@media (prefers-reduced-motion: reduce){
  .bm-linker-shell *{
    animation:none !important;
    transition:none !important;
  }
}

/* 窄屏与移动端响应式 */
@media (max-width: 1040px){
  .bm-lk-workbench{
    grid-template-columns:minmax(290px, 41%) minmax(0, 1fr);
    gap:10px;
    padding:10px 12px;
  }
}
@media (max-width: 768px){
  .modal.bm-linker-modal-container{
    width:100vw !important;
    max-width:100vw !important;
    height:100dvh !important;
    max-height:100dvh !important;
    border-radius:0 !important;
  }
  .bm-lk-header{
    padding:12px 46px 10px 14px;
  }
  .bm-lk-mobile-switch{
    display:block;
  }
  .bm-lk-workbench{
    grid-template-columns:minmax(0, 1fr);
    padding:10px 12px 14px;
  }
  .bm-lk-col-left[data-mobile-hidden="1"],
  .bm-lk-col-right[data-mobile-hidden="1"]{
    display:none !important;
  }
  .bm-lk-source-path{
    max-width:170px;
  }
  .bm-lk-anime-top{
    flex-wrap:wrap;
  }
  .bm-lk-anime-acts{
    width:100%;
    justify-content:flex-end;
  }
}
${THEATER_CSS}
`;

function formatBytesText(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${Math.max(1, Math.round(n / (1024 * 1024)))} MB`;
}

function splitBreadcrumbSegments(rawDir) {
  const clean = indexSvc.normFsPath(rawDir);
  if (!clean) return [];
  const pathMod = tryRequireNode("path");
  if (!pathMod) return [{ label: clean, path: clean }];
  const parsed = pathMod.parse(clean);
  const segs = [];
  if (parsed.root) {
    segs.push({ label: parsed.root.replace(/[\\/]+$/, "") || "/", path: parsed.root });
  }
  const tail = clean.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean);
  let acc = parsed.root || "";
  for (const part of tail) {
    acc = acc ? pathMod.join(acc, part) : part;
    segs.push({ label: part, path: acc });
  }
  return segs;
}

const LINKER_WATCH_FILTER_OPTIONS = [
  { v: "all", t: "全部进度" },
  { v: "在看", t: "在看" },
  { v: "想看", t: "想看" },
  { v: "已看", t: "已看" },
  { v: "搁置", t: "搁置" },
  { v: "抛弃", t: "抛弃" }
];

const LINKER_SORT_OPTIONS = [
  { v: "default", t: "默认顺序", short: "默认" },
  { v: "season_desc", t: "放送时间（新 → 旧）", short: "新番优先" },
  { v: "season_asc", t: "放送时间（旧 → 新）", short: "老番优先" },
  { v: "name_asc", t: "标题名称（A → Z）", short: "名称 A-Z" },
  { v: "name_desc", t: "标题名称（Z → A）", short: "名称 Z-A" },
  { v: "local_unwatched_desc", t: "本地待看集数（多 → 少）", short: "待看最多" },
  { v: "local_count_desc", t: "本地视频集数（多 → 少）", short: "集数最多" },
  { v: "watched_desc", t: "观看进度（高 → 低）", short: "进度最高" },
  { v: "score_desc", t: "个人评分（高 → 低）", short: "评分最高" }
];

function parseSeasonSortRank(item) {
  const yearMatch = String(item?.year || "").match(/(\d{4})/);
  const yearNum = yearMatch ? Number(yearMatch[1]) : 0;
  if (!Number.isFinite(yearNum) || yearNum <= 0) return 0;
  const s = String(item?.season || "");
  let monthNum = 0;
  const mNum = s.match(/(1[0-2]|0?[1-9])\s*月/);
  if (mNum) monthNum = Number(mNum[1]);
  else if (/秋/.test(s)) monthNum = 10;
  else if (/夏/.test(s)) monthNum = 7;
  else if (/春/.test(s)) monthNum = 4;
  else if (/冬/.test(s)) monthNum = 1;
  return yearNum * 100 + monthNum;
}

function getNumericPersonalScore(item) {
  const raw = item?.personalScore ?? item?.score;
  if (raw === null || raw === undefined || raw === "" || raw === "未评分") return -1;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : -1;
}

function getWatchedProgressRank(item) {
  const watched = Math.max(0, Number(item?.watchedEpisodes) || 0);
  const total = Math.max(0, Number(item?.totalEpisodes) || 0);
  const ratio = total > 0 ? Math.min(1, watched / total) : watched > 0 ? 0.5 : 0;
  return { ratio, watched };
}

function isResolvedLinkedValid(res) {
  return Boolean(
    res?.hasAnyBinding &&
      (res.fileCount > 0 || res.extraFiles?.length > 0 || res.folders?.some((f) => f.status === "ok"))
  );
}

/**
 * 纯函数：按进度、搜索词、关联分组与排序模式无冲突组合筛选与排序（所有组合严格确定性、不篡改入参数组）
 */
function filterAndSortLinkerAnimeItems(allItems, resolveMap, opts = {}) {
  const list = Array.isArray(allItems) ? allItems : [];
  const map = resolveMap instanceof Map ? resolveMap : new Map();
  const linkFilter = String(opts.linkFilter || "all");
  const watchFilter = String(opts.watchFilter || "all");
  const sortMode = String(opts.sortMode || "default");
  const focusKey = String(opts.focusKey || "");
  const q = normalizeUnicodeNfc(String(opts.search || "").trim()).toLowerCase();

  const matchesWatchAndQuery = (it) => {
    if (!it) return false;
    if (watchFilter !== "all") {
      const st = String(it.state || "").trim();
      if (watchFilter === "抛弃") {
        if (st !== "抛弃" && st !== "已弃") return false;
      } else if (st !== watchFilter) {
        return false;
      }
    }
    if (q) {
      const hay = normalizeUnicodeNfc(`${it.name || ""} ${it.japaneseName || ""} ${it.year || ""} ${it.season || ""}`).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const counts = { all: 0, unlinked: 0, linked: 0, attention: 0 };
  const decorated = [];
  for (let idx = 0; idx < list.length; idx++) {
    const it = list[idx];
    if (!matchesWatchAndQuery(it)) continue;
    const key = indexSvc.getAnimeBindingKey(it);
    const res = map.get(key) || null;
    const hasValid = isResolvedLinkedValid(res);
    counts.all += 1;
    if (hasValid) counts.linked += 1;
    else counts.unlinked += 1;
    if (res?.hasAttentionNeeded) counts.attention += 1;

    if (linkFilter === "linked" && !hasValid) continue;
    if (linkFilter === "unlinked" && hasValid) continue;
    if (linkFilter === "attention" && !res?.hasAttentionNeeded) continue;
    decorated.push({ item: it, key, res, origIdx: idx });
  }

  const cmpNameAsc = (a, b) => {
    const an = String(a.item?.name || "");
    const bn = String(b.item?.name || "");
    const d = an.localeCompare(bn, "zh-CN", { numeric: true, sensitivity: "base" });
    if (d !== 0) return d;
    return a.key.localeCompare(b.key);
  };

  decorated.sort((a, b) => {
    if (sortMode === "default") {
      if (focusKey) {
        const af = a.key === focusKey ? 1 : 0;
        const bf = b.key === focusKey ? 1 : 0;
        if (af !== bf) return bf - af;
      }
      return a.origIdx - b.origIdx;
    }
    if (sortMode === "season_desc") {
      const ar = parseSeasonSortRank(a.item);
      const br = parseSeasonSortRank(b.item);
      if (ar !== br) return br - ar;
      return cmpNameAsc(a, b);
    }
    if (sortMode === "season_asc") {
      const ar = parseSeasonSortRank(a.item);
      const br = parseSeasonSortRank(b.item);
      if (ar === 0 && br > 0) return 1;
      if (br === 0 && ar > 0) return -1;
      if (ar !== br) return ar - br;
      return cmpNameAsc(a, b);
    }
    if (sortMode === "name_asc") {
      return cmpNameAsc(a, b);
    }
    if (sortMode === "name_desc") {
      return cmpNameAsc(b, a);
    }
    if (sortMode === "local_unwatched_desc") {
      const an = Number(a.res?.newCount) || 0;
      const bn = Number(b.res?.newCount) || 0;
      if (an !== bn) return bn - an;
      const af = Number(a.res?.fileCount) || 0;
      const bf = Number(b.res?.fileCount) || 0;
      if (af !== bf) return bf - af;
      return cmpNameAsc(a, b);
    }
    if (sortMode === "local_count_desc") {
      const af = Number(a.res?.fileCount) || 0;
      const bf = Number(b.res?.fileCount) || 0;
      if (af !== bf) return bf - af;
      const al = isResolvedLinkedValid(a.res) ? 1 : 0;
      const bl = isResolvedLinkedValid(b.res) ? 1 : 0;
      if (al !== bl) return bl - al;
      return cmpNameAsc(a, b);
    }
    if (sortMode === "watched_desc") {
      const ap = getWatchedProgressRank(a.item);
      const bp = getWatchedProgressRank(b.item);
      if (Math.abs(ap.ratio - bp.ratio) > 1e-6) return bp.ratio - ap.ratio;
      if (ap.watched !== bp.watched) return bp.watched - ap.watched;
      return cmpNameAsc(a, b);
    }
    if (sortMode === "score_desc") {
      const as = getNumericPersonalScore(a.item);
      const bs = getNumericPersonalScore(b.item);
      if (as !== bs) return bs - as;
      return cmpNameAsc(a, b);
    }
    return a.origIdx - b.origIdx;
  });

  return {
    items: decorated.map((d) => d.item),
    counts
  };
}

function createLinkerModalClass() {
  const ModalClass = globalThis.__BangumiManagerModal || obsidianMod?.Modal;
  const NoticeClass = globalThis.__BangumiManagerNotice || obsidianMod?.Notice;
  if (!ModalClass) return null;

  return class LocalMediaLinkerModal extends ModalClass {
    constructor(app, plugin, items, options = {}) {
      super(app);
      this.plugin = plugin;
      this.allItems = (Array.isArray(items) ? items : []).filter((it) => it && !it.isSamplePreviewItem);
      this.options = options || {};
      this.onUpdated = typeof options.onUpdated === "function" ? options.onUpdated : null;

      const focusIt = options.focusItem || null;
      this.focusKey = focusIt ? indexSvc.getAnimeBindingKey(focusIt) : "";
      this.expandedAnimeKeys = new Set(this.focusKey ? [this.focusKey] : []);
      this.expandedEpisodeByAnime = new Map();
      if (this.focusKey && options.focusEpisode) {
        this.expandedEpisodeByAnime.set(this.focusKey, Number(options.focusEpisode));
      }
      this.longEpExpandedKeys = new Set();

      this.activeTab = options.initialTab === "scan" ? "scan" : "workbench";
      this.mobilePane = this.focusKey ? "anime" : "files";

      this.drives = isDesktopNodeAvailable() ? listAvailableDrivesOnDesktop() : [];
      indexSvc.ensureLocalMediaSettingsShape(this.plugin);
      const bState = this.plugin.settings.localMediaBrowserState;

      const preferredInitDir =
        (focusIt && focusIt.downloadPath && focusIt.downloadPath !== "无" && indexSvc.checkPathStatus(focusIt.downloadPath) === "ok"
          ? focusIt.downloadPath
          : "") ||
        (bState.lastDir && indexSvc.checkPathStatus(bState.lastDir) === "ok" ? bState.lastDir : "") ||
        (this.plugin.settings.localAnimeRoot && indexSvc.checkPathStatus(this.plugin.settings.localAnimeRoot) === "ok"
          ? this.plugin.settings.localAnimeRoot
          : "") ||
        (this.drives[0]?.path || "");

      this.currentDir = preferredInitDir;
      this.browserEntries = [];
      this.browserError = "";
      this.browserLoading = false;
      this.browserQuery = "";
      this.browserVideosOnly = true;
      this.browserSelectedPaths = new Set();
      this.browserLastClickedIdx = -1;

      this.stagingGroupByFolder = true;
      this.stagingExpandedGroups = new Set();
      this.stagingSelectedIds = new Set();
      this.stagingSavedTick = false;
      this.stagingClearPending = false;

      this.animeSearch = "";
      this.animeLinkFilter = "all"; // all | unlinked | linked | attention
      this.animeWatchFilter = "all";
      this.animeSortMode = "default";
      this.animeChunkLimit = 28;
      this.animeSegHost = null;
      this.rightPaneMode = "list"; // list | attention
      this.theater = null;
      this.headerDemoBtnEl = null;
      this.mobileSegEl = null;

      this.showManualRemap = false;
      this.dragPayload = null;
      this.hoverExpandTimer = null;
      this.windowCaptureListeners = [];

      // 智能扫描状态
      this.scanDirs = Array.isArray(bState.lastScannedDirs) ? bState.lastScannedDirs.filter((d) => indexSvc.checkPathStatus(d) === "ok") : [];
      if (this.scanDirs.length === 0 && this.currentDir) {
        this.scanDirs = [this.currentDir];
      }
      this.scanRunning = false;
      this.scanAbort = null;
      this.scanProgressText = "";
      this.scanResults = null;
      this.scanCheckedIds = new Set();
      this.scanCustomTargetById = new Map();
      this.unmatchedCheckedIds = new Set();
      this.batchArchiveState = null;
    }

    onOpen() {
      indexSvc.invalidateLocalMediaCache(this.plugin);

      const ownerDoc = this.modalEl?.ownerDocument || document;
      if (ownerDoc && ownerDoc.head) {
        if (!ownerDoc.getElementById("bangumi-score-dashboard-style") && !ownerDoc.getElementById("bm7-base-tokens-modal")) {
          try {
            const baseCss = require("./v07-styles-base.js");
            if (typeof baseCss === "string" && baseCss) {
              const bSt = ownerDoc.createElement("style");
              bSt.id = "bm7-base-tokens-modal";
              bSt.textContent = baseCss;
              ownerDoc.head.appendChild(bSt);
            }
          } catch (_) {}
        }
        if (ownerDoc !== document) {
          const injectStyleId = "bm-linker-popout-style";
          if (!ownerDoc.getElementById(injectStyleId)) {
            const st = ownerDoc.createElement("style");
            st.id = injectStyleId;
            const mainStyle = document.getElementById("bangumi-score-dashboard-style");
            st.textContent = [mainStyle ? mainStyle.textContent : "", LOCAL_MEDIA_LINKER_CSS].filter(Boolean).join("\n");
            ownerDoc.head.appendChild(st);
          }
        }
      }

      const appearance = normalizeAppearance(this.plugin?.settings?.archiveAppearance);
      const domRoot = ownerDoc.querySelector(".bm7-root") || document.querySelector(".bm7-root");
      const activeTheme = appearance.theme || (domRoot && domRoot.getAttribute("data-bm7-theme")) || "follow";
      const activeMotion = (appearance.motion ? "on" : "off") || (domRoot && domRoot.getAttribute("data-bm7-motion")) || "off";
      const activeTier = appearance.motionLevel || (domRoot && domRoot.getAttribute("data-bm7-motion-tier")) || (activeMotion === "off" ? "off" : "full");

      this.modalEl.classList.add("bm-linker-modal-container", "bm7-root");
      this.modalEl.setAttribute("data-bm7-theme", activeTheme);
      this.modalEl.setAttribute("data-bm7-motion", activeMotion);
      this.modalEl.setAttribute("data-bm7-motion-tier", activeTier);
      this.contentEl.classList.add("bm-linker-modal-content");

      this.shell = this.contentEl.createDiv("bm-linker-shell bm7-root");
      this.shell.setAttribute("data-bm7-theme", activeTheme);
      this.shell.setAttribute("data-bm7-motion", activeMotion);
      this.shell.setAttribute("data-bm7-motion-tier", activeTier);

      this.installGlobalDragDropInterceptor();
      this.renderAll();

      if (isDesktopNodeAvailable() && this.currentDir) {
        this.loadDirectory(this.currentDir);
      }
    }

    onClose() {
      if (this.theater) {
        this.theater.destroy();
        this.theater = null;
      }
      if (this.hoverExpandTimer) {
        clearTimeout(this.hoverExpandTimer);
        this.hoverExpandTimer = null;
      }
      if (this.scanAbort) {
        this.scanAbort.aborted = true;
      }
      const targetWin = this.modalEl?.ownerDocument?.defaultView || window;
      for (const [evt, fn] of this.windowCaptureListeners) {
        targetWin.removeEventListener(evt, fn, true);
      }
      this.windowCaptureListeners = [];
      if (this.plugin?._activeLocalMediaLinkerModal === this) {
        this.plugin._activeLocalMediaLinkerModal = null;
      }
      this.contentEl.empty();
    }

    installGlobalDragDropInterceptor() {
      if (!isDesktopNodeAvailable()) return;
      const targetWin = this.modalEl?.ownerDocument?.defaultView || window;
      const onWinDragOver = (ev) => {
        if (!this.modalEl || !this.modalEl.isConnected) return;
        const types = ev.dataTransfer ? Array.from(ev.dataTransfer.types || []) : [];
        const hasNativeFiles = types.includes("Files");
        const hasInternal = types.includes("application/x-bangumi-media") || Boolean(this.dragPayload);
        if (!hasNativeFiles && !hasInternal) return;
        // 弹窗打开时阻止 Obsidian 主编辑器误将拖入的视频当附件导入 Markdown
        ev.preventDefault();
        if (ev.dataTransfer) {
          ev.dataTransfer.dropEffect = hasNativeFiles ? "link" : "copy";
        }
      };
      const onWinDrop = (ev) => {
        if (!this.modalEl || !this.modalEl.isConnected) return;
        const target = ev.target;
        const insideModal = target && this.shell && this.shell.contains(target);
        if (!insideModal) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      };
      targetWin.addEventListener("dragover", onWinDragOver, true);
      targetWin.addEventListener("drop", onWinDrop, true);
      this.windowCaptureListeners.push(["dragover", onWinDragOver], ["drop", onWinDrop]);
    }

    isDragEventSupported(ev, options = {}) {
      const rejectSource = options.rejectSource || "";
      const requireFiles = Boolean(options.requireFiles);
      if (this.dragPayload && Array.isArray(this.dragPayload.items) && this.dragPayload.items.length > 0) {
        if (rejectSource && this.dragPayload.source === rejectSource) return false;
        if (requireFiles && !this.dragPayload.items.some((x) => x.kind === "file")) return false;
        return true;
      }
      if (ev.dataTransfer) {
        const types = Array.from(ev.dataTransfer.types || []);
        if (types.includes("application/x-bangumi-media")) return true;
        if (types.includes("Files")) return true;
      }
      return false;
    }

    extractDropPayload(ev) {
      if (this.dragPayload && Array.isArray(this.dragPayload.items) && this.dragPayload.items.length > 0) {
        return this.dragPayload;
      }
      if (ev.dataTransfer) {
        try {
          const raw = ev.dataTransfer.getData("application/x-bangumi-media");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.items)) return parsed;
          }
        } catch (_) {}
        const files = ev.dataTransfer.files;
        if (files && files.length > 0) {
          const fsMod = tryRequireNode("fs");
          const pathMod = tryRequireNode("path");
          const out = [];
          for (let i = 0; i < files.length; i++) {
            const fp = getNativeFilePathCrossPlatform(files[i]);
            if (!fp) continue;
            let kind = "file";
            if (fsMod) {
              try {
                if (fsMod.statSync(fp).isDirectory()) kind = "folder";
              } catch (_) {}
            }
            const name = pathMod ? pathMod.basename(fp) : fp.split(/[\\/]/).pop() || fp;
            if (kind === "file") {
              const ext = (name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
              if (!indexSvc.VIDEO_EXT_SET.has(ext)) continue;
            }
            const meta = kind === "file" ? noteUtils.parseVideoEpisodeMeta(name) : null;
            out.push({
              path: fp,
              kind,
              name,
              detectedEp: meta && !meta.isExtra ? meta.episode : null
            });
          }
          if (out.length > 0) return { source: "external", items: out };
        }
      }
      return null;
    }

    async notifyVaultChanged() {
      indexSvc.invalidateLocalMediaCache(this.plugin);
      this.updateHeaderStats();
      if (typeof this.onUpdated === "function") {
        await Promise.resolve(this.onUpdated()).catch(() => {});
      }
      if (typeof this.plugin?.refreshOpenDashboardViews === "function") {
        await this.plugin.refreshOpenDashboardViews().catch(() => {});
      }
    }

    openTheaterDemo(anchorEl = null) {
      if (!this.shell) return;
      if (this.theater && this.theater.isOpen) return;
      this.theater?.destroy();
      this.theater = new LocalMediaLinkerTheater(this.shell, {
        modalEl: this.modalEl,
        onTrySmartScan: () => {
          this.activeTab = "scan";
          this.rightPaneMode = "list";
          this.renderAll();
        },
        onReturnWorkbench: () => {}
      });
      this.theater.open(anchorEl || this.headerDemoBtnEl);
    }

    syncWarnPillActiveState() {
      if (!this.headerWarnPillEl) return;
      const warnActive = this.rightPaneMode === "attention" && this.activeTab === "workbench";
      this.headerWarnPillEl.classList.toggle("is-active", warnActive);
      this.headerWarnPillEl.setAttribute("aria-pressed", warnActive ? "true" : "false");
    }

    handleWarnPillClick() {
      if (this.activeTab !== "workbench") {
        this.activeTab = "workbench";
        this.rightPaneMode = "attention";
        this.mobilePane = "anime";
        this.renderAll();
        if (this.rightColEl) {
          this.rightColEl.classList.remove("bm-lk-pane-enter");
          void this.rightColEl.offsetWidth;
          this.rightColEl.classList.add("bm-lk-pane-enter");
        }
        return;
      }
      this.rightPaneMode = this.rightPaneMode === "attention" ? "list" : "attention";
      if (this.rightPaneMode === "attention") {
        this.mobilePane = "anime";
        this.syncMobilePaneVisibility();
      }
      this.syncWarnPillActiveState();
      this.renderRightColumn({ animate: true });
    }

    updateHeaderStats(cachedSummary = null) {
      if (!this.headerLinkedPillEl) return;
      const desktop = isDesktopNodeAvailable();
      const summary = cachedSummary || this.computeSummaryStats();
      const stagingHealth = desktop ? indexSvc.inspectStagingPoolHealth(this.plugin) : [];
      const stagingMissingCount = stagingHealth.filter((s) => s.status !== "ok").length;

      this.headerLinkedPillEl.textContent = `已关联 ${summary.linkedCount} / ${summary.totalCount} 部`;
      if (this.headerStagingPillEl) {
        this.headerStagingPillEl.textContent = `暂存区 ${stagingHealth.length} 项`;
      }
      if (this.headerWarnPillEl) {
        const warnTotal = summary.missingAnimeCount + stagingMissingCount;
        this.headerWarnPillEl.classList.toggle("is-hidden", warnTotal <= 0);
        const lbl = this.headerWarnPillEl.querySelector(".bm-lk-warn-label");
        if (lbl) {
          lbl.textContent = `有 ${warnTotal} 处路径待确认`;
        } else {
          this.headerWarnPillEl.textContent = `有 ${warnTotal} 处路径待确认`;
        }
        this.syncWarnPillActiveState();
      }
    }

    showSavedFlash() {
      this.stagingSavedTick = true;
      if (this.savedBadgeEl) {
        this.savedBadgeEl.style.display = "inline-flex";
      }
      setTimeout(() => {
        this.stagingSavedTick = false;
      }, 2200);
    }

    animateFlyToStaging(sourceEl, labelText = "+1") {
      if (!sourceEl || !this.stagingCardEl) return;
      const tier = this.shell?.getAttribute("data-bm7-motion-tier") || "full";
      if (tier === "off") return;
      try {
        const r1 = sourceEl.getBoundingClientRect();
        const r2 = this.stagingCardEl.getBoundingClientRect();
        const ownerDoc = this.modalEl?.ownerDocument || document;
        const ghost = ownerDoc.createElement("div");
        ghost.className = "bm-lk-fly-ghost";
        ghost.textContent = labelText;
        ghost.style.left = `${r1.left}px`;
        ghost.style.top = `${r1.top}px`;
        ownerDoc.body.appendChild(ghost);
        const dx = r2.left + 40 - r1.left;
        const dy = r2.top + 16 - r1.top;
        requestAnimationFrame(() => {
          ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(.85)`;
          ghost.style.opacity = "0";
        });
        setTimeout(() => ghost.remove(), 380);
      } catch (_) {}
    }

    async loadDirectory(dirPath) {
      const clean = indexSvc.normFsPath(dirPath);
      if (!clean) return;
      this.currentDir = clean;
      this.browserLoading = true;
      this.browserSelectedPaths.clear();
      this.browserLastClickedIdx = -1;
      this.renderBrowserPane();

      const res = await indexSvc.readDirectoryEntriesAsync(clean, {
        videosOnly: this.browserVideosOnly,
        query: ""
      });
      this.browserLoading = false;
      if (res.ok) {
        this.browserEntries = res.entries;
        this.browserError = "";
        this.currentDir = res.dirPath;
        this.plugin.settings.localMediaBrowserState.lastDir = res.dirPath;
        this.plugin.saveSettings?.().catch(() => {});
      } else {
        this.browserEntries = [];
        this.browserError = res.error || "无法读取该文件夹";
      }
      this.renderBrowserPane();
    }

    computeSummaryStats() {
      let linkedCount = 0;
      let missingAnimeCount = 0;
      const cache = new Map();
      for (const it of this.allItems) {
        const res = indexSvc.resolveAnimeLocalMedia(this.plugin, it);
        const key = indexSvc.getAnimeBindingKey(it);
        cache.set(key, res);
        if (res.hasAnyBinding && (res.fileCount > 0 || res.extraFiles?.length > 0 || res.folders?.some((f) => f.status === "ok"))) {
          linkedCount += 1;
        }
        if (res.hasMissingMedia) {
          missingAnimeCount += 1;
        }
      }
      return { linkedCount, totalCount: this.allItems.length, missingAnimeCount, resolveMap: cache };
    }

    renderAll() {
      if (!this.shell) return;
      v07Core.clear(this.shell);
      const desktop = isDesktopNodeAvailable();
      const summary = this.computeSummaryStats();
      const stagingHealth = desktop ? indexSvc.inspectStagingPoolHealth(this.plugin) : [];
      const stagingMissingCount = stagingHealth.filter((s) => s.status !== "ok").length;

      // 1. 顶栏
      const header = this.shell.createDiv("bm-lk-header");
      const titleGroup = header.createDiv("bm-lk-title-group");
      const titleEl = titleGroup.createEl("h2", { cls: "bm-lk-title" });
      titleEl.appendChild(v07Core.icon("film", 18));
      titleEl.createSpan({ text: "本地视频关联" });

      this.headerDemoBtnEl = titleGroup.createEl("button", {
        cls: "bm-lk-demo-btn",
        attr: { type: "button", title: "播放面板功能介绍动画" }
      });
      this.headerDemoBtnEl.appendChild(v07Core.icon("play", 11));
      this.headerDemoBtnEl.createSpan({ text: "功能演示" });
      this.headerDemoBtnEl.onclick = () => this.openTheaterDemo(this.headerDemoBtnEl);

      this.headerLinkedPillEl = titleGroup.createSpan({
        cls: "bm-lk-stat-pill",
        text: `已关联 ${summary.linkedCount} / ${summary.totalCount} 部`
      });
      if (desktop) {
        this.headerStagingPillEl = titleGroup.createSpan({
          cls: "bm-lk-stat-pill",
          text: `暂存区 ${stagingHealth.length} 项`
        });
      }
      const warnTotal = summary.missingAnimeCount + stagingMissingCount;
      const warnActive = this.rightPaneMode === "attention" && this.activeTab === "workbench";
      this.headerWarnPillEl = titleGroup.createEl("button", {
        cls: `bm-lk-stat-pill is-warn is-clickable ${warnActive ? "is-active" : ""} ${warnTotal <= 0 ? "is-hidden" : ""}`,
        attr: {
          type: "button",
          title: "点击直接在右侧打开路径待确认面板",
          "aria-pressed": warnActive ? "true" : "false"
        }
      });
      this.headerWarnPillEl.appendChild(v07Core.icon("alert", 13));
      this.headerWarnPillEl.createSpan({
        cls: "bm-lk-warn-label",
        text: `有 ${warnTotal} 处路径待确认`
      });
      this.headerWarnPillEl.appendChild(v07Core.icon("chevronRight", 12));
      this.headerWarnPillEl.onclick = () => this.handleWarnPillClick();

      const headerRight = header.createDiv("bm-lk-header-right");
      if (desktop) {
        const cleanBtn = headerRight.createEl("button", {
          cls: "bm-lk-btn is-sm",
          attr: { type: "button", title: "预览并清理已看剧集或同集多版本冗余旧版（内置护宝锁，仅移入系统回收站）" }
        });
        cleanBtn.appendChild(v07Core.icon("trash", 13));
        cleanBtn.createSpan({ text: "清理已看剧集…" });
        cleanBtn.onclick = () => {
          openSafeMediaCleanupPreviewModal(this.plugin, this.allItems, {
            initialTab: "watched",
            onCleaned: async () => {
              await this.notifyVaultChanged();
              this.renderAll();
            }
          });
        };

        const modeSeg = v07Core.segmented(
          [
            { value: "workbench", label: "整理工作台" },
            { value: "scan", label: "智能扫描匹配" }
          ],
          this.activeTab,
          (nextMode) => {
            this.activeTab = nextMode;
            this.syncWarnPillActiveState();
            this.renderBody();
          }
        );
        headerRight.appendChild(modeSeg);
      }

      // 2. 移动硬盘换盘符探测提示条
      if (desktop) {
        const relinks = indexSvc.detectDriveRelinkCandidates(this.plugin, this.allItems);
        if (relinks.length > 0) {
          const topSug = relinks[0];
          const banner = this.shell.createDiv("bm-lk-drive-banner");
          const msg = banner.createDiv("bm-lk-drive-banner-msg");
          msg.appendChild(v07Core.icon("alert", 15));
          msg.createSpan({
            text: `检测到 ${topSug.fromDrive} 盘未接入，但在 ${topSug.toDrive} 盘找到了 ${topSug.matchedCount} 处同名动画路径。`
          });
          const acts = banner.createDiv("bm-lk-drive-banner-acts");
          const autoFixBtn = acts.createEl("button", {
            cls: "bm-lk-btn is-sm is-primary",
            text: `一键修正为 ${topSug.toDrive} 盘`
          });
          autoFixBtn.onclick = async () => {
            autoFixBtn.disabled = true;
            const r = await indexSvc.applyPathPrefixRemap(
              this.plugin,
              topSug.fromDrive,
              topSug.toDrive,
              this.allItems
            );
            if (NoticeClass) {
              new NoticeClass(`已更新 ${r.updatedCount} 条本地路径至 ${topSug.toDrive} 盘`, 3600);
            }
            await this.notifyVaultChanged();
            this.renderAll();
          };
          const manualToggleBtn = acts.createEl("button", {
            cls: "bm-lk-btn is-sm",
            text: this.showManualRemap ? "收起手动替换" : "手动替换前缀"
          });
          manualToggleBtn.onclick = () => {
            this.showManualRemap = !this.showManualRemap;
            this.renderAll();
          };
        }

        if (this.showManualRemap) {
          const remapBar = this.shell.createDiv("bm-lk-remap-bar");
          remapBar.createSpan({ text: "把旧路径前缀" });
          const fromInp = remapBar.createEl("input", {
            type: "text",
            cls: "bm-lk-input",
            placeholder: "例如 E:\\Anime"
          });
          remapBar.createSpan({ text: "替换为" });
          const toInp = remapBar.createEl("input", {
            type: "text",
            cls: "bm-lk-input",
            placeholder: "例如 F:\\Anime"
          });
          const applyRemapBtn = remapBar.createEl("button", {
            cls: "bm-lk-btn is-sm is-primary",
            text: "执行替换"
          });
          applyRemapBtn.onclick = async () => {
            const fVal = fromInp.value.trim();
            const tVal = toInp.value.trim();
            if (!fVal || !tVal) return;
            applyRemapBtn.disabled = true;
            const r = await indexSvc.applyPathPrefixRemap(this.plugin, fVal, tVal, this.allItems);
            if (NoticeClass) new NoticeClass(`已更新 ${r.updatedCount} 条本地路径`, 3600);
            this.showManualRemap = false;
            await this.notifyVaultChanged();
            this.renderAll();
          };
        }
      }

      // 移动端提示或窄屏子面板切换
      if (!desktop) {
        this.mobileSegEl = null;
        const mobBanner = this.shell.createDiv("bm-lk-drive-banner");
        mobBanner.createDiv({
          cls: "bm-lk-drive-banner-msg",
          text: "当前为移动端，暂不浏览电脑磁盘；下方仅展示已保存的关联记录，电脑端原路径不会被改动。"
        });
      } else {
        const mobSwitch = this.shell.createDiv("bm-lk-mobile-switch");
        this.mobileSegEl = v07Core.segmented(
          [
            { value: "files", label: "电脑目录与暂存区" },
            { value: "anime", label: "动画与剧集" }
          ],
          this.mobilePane,
          (nextPane) => {
            this.mobilePane = nextPane;
            this.syncMobilePaneVisibility();
          }
        );
        mobSwitch.appendChild(this.mobileSegEl);
      }

      this.bodyEl = this.shell.createDiv("bm-lk-body");
      this.renderBody(summary);
    }

    syncMobilePaneVisibility() {
      if (this.mobileSegEl && typeof this.mobileSegEl.setValue === "function") {
        this.mobileSegEl.setValue(this.mobilePane);
      }
      if (!this.leftColEl || !this.rightColEl) return;
      this.leftColEl.dataset.mobileHidden = this.mobilePane === "files" ? "0" : "1";
      this.rightColEl.dataset.mobileHidden = this.mobilePane === "anime" ? "0" : "1";
    }

    renderBody(cachedSummary = null) {
      if (!this.bodyEl) return;
      v07Core.clear(this.bodyEl);
      const desktop = isDesktopNodeAvailable();

      if (!desktop) {
        const singleWrap = this.bodyEl.createDiv("bm-lk-workbench");
        singleWrap.style.gridTemplateColumns = "minmax(0, 1fr)";
        this.rightColEl = singleWrap.createDiv("bm-lk-col-right");
        this.renderRightColumn({ cachedSummary });
        return;
      }

      if (this.activeTab === "scan") {
        this.renderScanView();
        return;
      }

      const workbench = this.bodyEl.createDiv("bm-lk-workbench");
      this.leftColEl = workbench.createDiv("bm-lk-col-left");
      this.rightColEl = workbench.createDiv("bm-lk-col-right");

      this.browserCardEl = this.leftColEl.createDiv("bm-lk-pane-card bm-lk-browser-card");
      this.stagingCardEl = this.leftColEl.createDiv("bm-lk-pane-card bm-lk-staging-card");

      this.setupStagingDropzone(this.stagingCardEl);
      this.syncMobilePaneVisibility();

      this.renderBrowserPane();
      this.renderStagingPane({ skipRightSync: true, skipHeaderSync: true });
      this.renderRightColumn({ cachedSummary });
    }

    renderRightColumn({ cachedSummary = null, animate = false } = {}) {
      if (!this.rightColEl) return;
      if (this.rightPaneMode === "attention") {
        this.renderRightAttentionPane(cachedSummary, animate);
      } else {
        this.renderRightAnimePane(cachedSummary, animate);
      }
    }

    /* ============================== 左上：电脑目录浏览器 ============================== */

    renderBrowserPane() {
      if (!this.browserCardEl) return;
      v07Core.clear(this.browserCardEl);

      const head = this.browserCardEl.createDiv("bm-lk-pane-head");
      const title = head.createDiv("bm-lk-pane-title");
      title.appendChild(v07Core.icon("folder", 15));
      title.createSpan({ text: "电脑文件夹" });

      const tools = head.createDiv("bm-lk-pane-tools");
      const bState = this.plugin.settings.localMediaBrowserState;
      const isPinned = Boolean(
        this.currentDir &&
          bState.pinnedDirs.some((d) => indexSvc.normPathCompareKey(d) === indexSvc.normPathCompareKey(this.currentDir))
      );

      if (this.currentDir) {
        const pinBtn = tools.createEl("button", {
          cls: `bm-lk-icon-btn ${isPinned ? "is-active" : ""}`,
          title: isPinned ? "从常用目录移除当前文件夹" : "固定当前文件夹到常用目录"
        });
        pinBtn.appendChild(v07Core.icon("bookmark", 14));
        pinBtn.onclick = async () => {
          const normKey = indexSvc.normPathCompareKey(this.currentDir);
          if (isPinned) {
            bState.pinnedDirs = bState.pinnedDirs.filter((d) => indexSvc.normPathCompareKey(d) !== normKey);
          } else {
            bState.pinnedDirs.push(this.currentDir);
          }
          await this.plugin.saveSettings?.();
          this.renderBrowserPane();
        };
      }

      const pickFolderBtn = tools.createEl("button", {
        cls: "bm-lk-btn is-sm",
        title: "用系统窗口打开任意本地文件夹"
      });
      pickFolderBtn.appendChild(v07Core.icon("folder", 13));
      pickFolderBtn.createSpan({ text: "选择文件夹…" });
      pickFolderBtn.onclick = async () => {
        const picked = await pickNativeFolderOnDesktop({
          title: "浏览本地动画文件夹",
          initialDir: this.currentDir
        });
        if (picked) {
          await this.loadDirectory(picked);
        }
      };

      // 常用盘符与收藏目录
      const strip = this.browserCardEl.createDiv("bm-lk-quick-strip");
      const pinnedList = (bState.pinnedDirs || []).filter((d) => indexSvc.checkPathStatus(d) === "ok");
      const quickEntries = [...this.drives];
      const defRoot = String(this.plugin.settings?.localAnimeRoot || "").trim();
      if (defRoot && indexSvc.checkPathStatus(defRoot) === "ok") {
        quickEntries.unshift({ path: defRoot, label: "默认下载目录", kind: "quick" });
      }
      for (const pd of pinnedList) {
        const label = pd.split(/[\\/]/).filter(Boolean).pop() || pd;
        quickEntries.unshift({ path: pd, label: `★ ${label}`, kind: "pin" });
      }

      const seenChip = new Set();
      for (const qe of quickEntries) {
        const k = indexSvc.normPathCompareKey(qe.path);
        if (!k || seenChip.has(k)) continue;
        seenChip.add(k);
        const active = indexSvc.normPathCompareKey(this.currentDir) === k;
        const chip = strip.createEl("button", {
          cls: `bm-lk-chip-btn ${active ? "is-active" : ""}`,
          text: qe.label,
          title: qe.path
        });
        chip.onclick = () => this.loadDirectory(qe.path);
      }

      // 面包屑导航
      const nav = this.browserCardEl.createDiv("bm-lk-nav-bar");
      const pathMod = tryRequireNode("path");
      const parentDir = this.currentDir && pathMod ? pathMod.dirname(this.currentDir) : "";
      const canGoUp = Boolean(parentDir && parentDir !== this.currentDir);

      const upBtn = nav.createEl("button", {
        cls: "bm-lk-icon-btn",
        title: "返回上一级文件夹"
      });
      upBtn.appendChild(v07Core.icon("chevronLeft", 15));
      upBtn.disabled = !canGoUp;
      upBtn.onclick = () => canGoUp && this.loadDirectory(parentDir);

      const crumbs = nav.createDiv("bm-lk-crumbs");
      const segs = splitBreadcrumbSegments(this.currentDir);
      const displaySegs =
        segs.length > 4
          ? [segs[0], { label: "…", ellipsis: true, path: segs.slice(0, segs.length - 3).map((s) => s.path).pop() }, ...segs.slice(-3)]
          : segs;
      displaySegs.forEach((seg, idx) => {
        if (idx > 0) crumbs.createSpan({ cls: "bm-lk-crumb-sep", text: "/" });
        if (seg.ellipsis) {
          crumbs.createSpan({
            cls: "bm-lk-crumb-ellipsis",
            text: "…",
            title: this.currentDir
          });
          return;
        }
        const cb = crumbs.createEl("button", {
          cls: "bm-lk-crumb",
          text: seg.label,
          title: seg.path
        });
        cb.onclick = () => this.loadDirectory(seg.path);
      });

      // 目录内筛选
      const filterRow = this.browserCardEl.createDiv("bm-lk-filter-row");
      const qInput = filterRow.createEl("input", {
        type: "text",
        cls: "bm-lk-input",
        placeholder: "在当前文件夹筛选…",
        value: this.browserQuery
      });
      qInput.oninput = () => {
        this.browserQuery = qInput.value;
        this.renderBrowserListOnly();
      };

      const vidOnlyLabel = filterRow.createEl("label", { cls: "bm-lk-check-pill" });
      const vidOnlyCb = vidOnlyLabel.createEl("input", { type: "checkbox" });
      vidOnlyCb.checked = this.browserVideosOnly;
      vidOnlyLabel.createSpan({ text: "只看视频" });
      vidOnlyCb.onchange = () => {
        this.browserVideosOnly = vidOnlyCb.checked;
        this.loadDirectory(this.currentDir);
      };

      this.browserListHost = this.browserCardEl.createDiv("bm-lk-scroll-list");
      this.browserSelBarEl = this.browserCardEl.createDiv("bm-lk-selection-bar");
      this.renderBrowserListOnly();
    }

    renderBrowserListOnly() {
      if (!this.browserListHost) return;
      v07Core.clear(this.browserListHost);

      if (this.browserLoading) {
        this.browserListHost.createDiv({
          cls: "bm-lk-empty-drop",
          text: "正在读取文件夹内容…"
        });
        this.updateBrowserSelBar();
        return;
      }
      if (this.browserError) {
        this.browserListHost.createDiv({
          cls: "bm-lk-empty-drop",
          text: `${this.browserError}。可点击上方盘符或「选择文件夹…」切换位置。`
        });
        this.updateBrowserSelBar();
        return;
      }

      const q = normalizeUnicodeNfc(String(this.browserQuery || "").trim()).toLowerCase();
      const visible = q
        ? this.browserEntries.filter((e) => normalizeUnicodeNfc(e.name).toLowerCase().includes(q))
        : this.browserEntries;

      if (visible.length === 0) {
        this.browserListHost.createDiv({
          cls: "bm-lk-empty-drop",
          text: q ? "当前文件夹下没有符合筛选的文件。" : "当前文件夹里暂无子文件夹或视频文件。"
        });
        this.updateBrowserSelBar();
        return;
      }

      visible.forEach((ent, idx) => {
        const isSel = this.browserSelectedPaths.has(ent.path);
        const row = this.browserListHost.createDiv(`bm-lk-file-row ${isSel ? "is-selected" : ""}`);
        row.dataset.kind = ent.kind;
        row.draggable = true;
        row.title = ent.kind === "folder" ? `双击进入「${ent.name}」，或直接拖到暂存区 / 右侧动画` : ent.path;

        const icoWrap = row.createSpan({ cls: "bm-lk-file-ico" });
        icoWrap.appendChild(v07Core.icon(ent.kind === "folder" ? "folder" : ent.isVideo ? "film" : "file", 15));

        const main = row.createDiv("bm-lk-file-main");
        main.createDiv({ cls: "bm-lk-file-name", text: ent.name });
        if (ent.kind === "file") {
          const metaParts = [];
          if (ent.size > 0) metaParts.push(formatBytesText(ent.size));
          if (ent.isExtra && ent.extraKind) metaParts.push(ent.extraKind);
          if (metaParts.length > 0) {
            main.createDiv({ cls: "bm-lk-file-sub", text: metaParts.join(" · ") });
          }
        }

        if (ent.detectedEp !== null && ent.detectedEp !== undefined) {
          row.createSpan({
            cls: "bm-lk-ep-tag",
            text: `第${String(ent.detectedEp).padStart(2, "0")}集`
          });
        }

        if (ent.kind === "folder" || ent.isVideo) {
          const addBtn = row.createEl("button", {
            cls: "bm-lk-btn is-sm bm-lk-row-add",
            text: "+ 暂存",
            title: "放入左下角暂存区以便稍后整理"
          });
          addBtn.onclick = async (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const targets =
              this.browserSelectedPaths.has(ent.path) && this.browserSelectedPaths.size > 1
                ? Array.from(this.browserSelectedPaths)
                : [ent.path];
            this.animateFlyToStaging(addBtn, `+${targets.length}`);
            await indexSvc.addItemsToStagingPool(this.plugin, targets);
            this.showSavedFlash();
            this.renderStagingPane();
          };
        }

        row.onclick = (ev) => {
          if (ev.shiftKey && this.browserLastClickedIdx >= 0) {
            const start = Math.min(this.browserLastClickedIdx, idx);
            const end = Math.max(this.browserLastClickedIdx, idx);
            if (!ev.ctrlKey && !ev.metaKey) this.browserSelectedPaths.clear();
            for (let i = start; i <= end; i++) {
              this.browserSelectedPaths.add(visible[i].path);
            }
          } else if (ev.ctrlKey || ev.metaKey) {
            if (this.browserSelectedPaths.has(ent.path)) this.browserSelectedPaths.delete(ent.path);
            else this.browserSelectedPaths.add(ent.path);
            this.browserLastClickedIdx = idx;
          } else {
            this.browserSelectedPaths.clear();
            this.browserSelectedPaths.add(ent.path);
            this.browserLastClickedIdx = idx;
          }
          this.renderBrowserListOnly();
        };

        if (ent.kind === "folder") {
          row.ondblclick = (ev) => {
            ev.preventDefault();
            this.loadDirectory(ent.path);
          };
        }

        row.addEventListener("dragstart", (ev) => {
          const draggedPaths =
            this.browserSelectedPaths.has(ent.path) && this.browserSelectedPaths.size > 1
              ? Array.from(this.browserSelectedPaths)
              : [ent.path];
          const draggedItems = visible
            .filter((v) => draggedPaths.includes(v.path) && (v.kind === "folder" || v.isVideo))
            .map((v) => ({
              path: v.path,
              kind: v.kind,
              name: v.name,
              detectedEp: v.detectedEp
            }));
          if (draggedItems.length === 0) {
            ev.preventDefault();
            return;
          }
          row.classList.add("is-dragging");
          this.dragPayload = { source: "browser", items: draggedItems };
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "copy";
            try {
              ev.dataTransfer.setData("application/x-bangumi-media", JSON.stringify(this.dragPayload));
              ev.dataTransfer.setData("text/plain", draggedItems.map((i) => i.path).join("\n"));
            } catch (_) {}
          }
        });
        row.addEventListener("dragend", () => {
          row.classList.remove("is-dragging");
          this.dragPayload = null;
          this.clearAllDragHints();
        });
      });

      this.updateBrowserSelBar();
    }

    updateBrowserSelBar() {
      if (!this.browserSelBarEl) return;
      v07Core.clear(this.browserSelBarEl);
      const count = this.browserSelectedPaths.size;
      if (count <= 1) {
        this.browserSelBarEl.style.display = "none";
        return;
      }
      this.browserSelBarEl.style.display = "flex";
      this.browserSelBarEl.createSpan({ text: `已选中 ${count} 项` });
      const acts = this.browserSelBarEl.createDiv("bm-lk-pane-tools");
      const batchStageBtn = acts.createEl("button", {
        cls: "bm-lk-btn is-sm is-primary",
        text: "全部放入暂存区"
      });
      batchStageBtn.onclick = async () => {
        const list = Array.from(this.browserSelectedPaths);
        this.animateFlyToStaging(batchStageBtn, `+${list.length}`);
        await indexSvc.addItemsToStagingPool(this.plugin, list);
        this.showSavedFlash();
        this.renderStagingPane();
      };
      const clrBtn = acts.createEl("button", {
        cls: "bm-lk-btn is-sm is-ghost",
        text: "取消"
      });
      clrBtn.onclick = () => {
        this.browserSelectedPaths.clear();
        this.renderBrowserListOnly();
      };
    }

    /* ============================== 左下：持久化暂存区 ============================== */

    setupStagingDropzone(zoneEl) {
      zoneEl.addEventListener("dragover", (ev) => {
        if (!this.isDragEventSupported(ev, { rejectSource: "staging" })) return;
        ev.preventDefault();
        ev.stopPropagation();
        zoneEl.classList.add("is-drop-over");
      });
      zoneEl.addEventListener("dragleave", (ev) => {
        if (!zoneEl.contains(ev.relatedTarget)) {
          zoneEl.classList.remove("is-drop-over");
        }
      });
      zoneEl.addEventListener("drop", async (ev) => {
        zoneEl.classList.remove("is-drop-over");
        const payload = this.extractDropPayload(ev);
        this.dragPayload = null;
        if (!payload || payload.source === "staging") return;
        ev.preventDefault();
        ev.stopPropagation();
        const paths = payload.items.map((i) => i.path);
        const res = await indexSvc.addItemsToStagingPool(this.plugin, paths);
        if (res.added > 0) {
          this.showSavedFlash();
          this.renderStagingPane();
        } else if (NoticeClass && res.skipped > 0) {
          new NoticeClass("所选项目已在暂存区中，或不是视频与文件夹。", 3000);
        }
      });
    }

    renderStagingPane(opts = {}) {
      if (!this.stagingCardEl) return;
      v07Core.clear(this.stagingCardEl);

      const bState = this.plugin.settings.localMediaBrowserState;
      const healthList = indexSvc.inspectStagingPoolHealth(this.plugin);
      const visibleList = bState.hideLinkedInPool
        ? healthList.filter((e) => !Array.isArray(e.linkedAnimeKeys) || e.linkedAnimeKeys.length === 0)
        : healthList;
      if (this.headerStagingPillEl) {
        this.headerStagingPillEl.textContent = `暂存区 ${healthList.length} 项`;
      }
      if (!opts.skipHeaderSync) {
        this.updateHeaderStats();
      }
      if (!opts.skipRightSync && this.rightPaneMode === "attention") {
        this.renderRightColumn();
      }

      const head = this.stagingCardEl.createDiv("bm-lk-pane-head");
      const title = head.createDiv("bm-lk-pane-title");
      title.appendChild(v07Core.icon("package", 15));
      title.createSpan({ text: `暂存区 (${healthList.length})` });

      this.savedBadgeEl = title.createSpan({
        cls: "bm-lk-saved-badge",
        text: "已保存"
      });
      this.savedBadgeEl.style.display = this.stagingSavedTick ? "inline-flex" : "none";

      const tools = head.createDiv("bm-lk-pane-tools");

      const groupLabel = tools.createEl("label", { cls: "bm-lk-check-pill", title: "把同文件夹里的零散视频折叠成一叠，可整叠一次拖给动画" });
      const groupCb = groupLabel.createEl("input", { type: "checkbox" });
      groupCb.checked = this.stagingGroupByFolder;
      groupLabel.createSpan({ text: "按文件夹叠放" });
      groupCb.onchange = () => {
        this.stagingGroupByFolder = groupCb.checked;
        this.renderStagingPane({ skipHeaderSync: true, skipRightSync: true });
      };

      const hideLinkedLabel = tools.createEl("label", { cls: "bm-lk-check-pill" });
      const hideLinkedCb = hideLinkedLabel.createEl("input", { type: "checkbox" });
      hideLinkedCb.checked = Boolean(bState.hideLinkedInPool);
      hideLinkedLabel.createSpan({ text: "隐藏已关联" });
      hideLinkedCb.onchange = async () => {
        bState.hideLinkedInPool = hideLinkedCb.checked;
        await this.plugin.saveSettings?.();
        this.renderStagingPane({ skipHeaderSync: true, skipRightSync: true });
      };

      const addNativeBtn = tools.createEl("button", {
        cls: "bm-lk-btn is-sm",
        title: "通过 Windows 文件窗口挑选任意位置视频加入暂存区"
      });
      addNativeBtn.appendChild(v07Core.icon("plus", 13));
      addNativeBtn.createSpan({ text: "添加文件…" });
      addNativeBtn.onclick = async () => {
        const picked = await pickNativeFilesOnDesktop({
          title: "选择视频文件放入暂存区",
          initialDir: this.currentDir,
          multi: true
        });
        if (picked && picked.length > 0) {
          await indexSvc.addItemsToStagingPool(this.plugin, picked);
          this.showSavedFlash();
          this.renderStagingPane();
        }
      };

      if (healthList.some((e) => Array.isArray(e.linkedAnimeKeys) && e.linkedAnimeKeys.length > 0)) {
        const pruneBtn = tools.createEl("button", {
          cls: "bm-lk-btn is-sm is-ghost",
          text: "清理已关联"
        });
        pruneBtn.onclick = async () => {
          await indexSvc.clearStagingPool(this.plugin, { linkedOnly: true });
          this.stagingSelectedIds.clear();
          this.renderStagingPane();
        };
      }

      if (healthList.length > 0) {
        const clearBtn = tools.createEl("button", {
          cls: `bm-lk-btn is-sm ${this.stagingClearPending ? "is-danger-soft" : "is-ghost"}`,
          text: this.stagingClearPending ? "确认清空" : "清空"
        });
        clearBtn.onclick = async () => {
          if (!this.stagingClearPending) {
            this.stagingClearPending = true;
            this.renderStagingPane();
            setTimeout(() => {
              if (this.stagingClearPending) {
                this.stagingClearPending = false;
                this.renderStagingPane();
              }
            }, 3500);
            return;
          }
          this.stagingClearPending = false;
          this.stagingSelectedIds.clear();
          await indexSvc.clearStagingPool(this.plugin, { linkedOnly: false });
          this.renderStagingPane();
        };
      }

      const listEl = this.stagingCardEl.createDiv("bm-lk-scroll-list");

      if (visibleList.length === 0) {
        const emptyBox = listEl.createDiv("bm-lk-empty-drop");
        emptyBox.appendChild(v07Core.icon("film", 22));
        emptyBox.createDiv({
          text:
            healthList.length > 0
              ? "所有暂存文件都已关联到右侧动画，可取消勾选「隐藏已关联」查看。"
              : "把左边找到的文件或文件夹拖到这里暂存，也可以直接从电脑文件夹窗口拖进来。整理状态随时自动保存。"
        });
      } else {
        const renderSingleEntry = (hostEl, entry) => {
          const isSel = this.stagingSelectedIds.has(entry.id);
          const isLinked = Array.isArray(entry.linkedAnimeKeys) && entry.linkedAnimeKeys.length > 0;
          const row = hostEl.createDiv(`bm-lk-file-row ${isSel ? "is-selected" : ""}`);
          row.dataset.kind = entry.kind;
          row.draggable = entry.status === "ok";
          row.title = entry.path;

          const dotCls =
            entry.status === "ok" ? "is-ok" : entry.status === "drive_offline" ? "is-offline" : "is-missing";
          row.createSpan({
            cls: `bm-lk-status-dot ${dotCls}`,
            title:
              entry.status === "ok"
                ? "本地文件正常"
                : entry.status === "drive_offline"
                ? "所在磁盘尚未接入"
                : "原文件已移动或找不到"
          });

          const ico = row.createSpan({ cls: "bm-lk-file-ico" });
          ico.appendChild(v07Core.icon(entry.kind === "folder" ? "folder" : "film", 14));

          const main = row.createDiv("bm-lk-file-main");
          main.createDiv({ cls: "bm-lk-file-name", text: entry.name });
          const subBits = [];
          if (entry.kind === "folder") {
            subBits.push(`${entry.videoCount || 0} 个视频`);
          } else if (entry.size > 0) {
            subBits.push(formatBytesText(entry.size));
          }
          if (entry.status === "drive_offline") subBits.push("磁盘未接入");
          else if (entry.status === "missing") subBits.push("文件已丢失");
          if (isLinked) subBits.push("已关联");
          if (subBits.length > 0) {
            main.createDiv({ cls: "bm-lk-file-sub", text: subBits.join(" · ") });
          }

          if (entry.detectedEp !== null && entry.detectedEp !== undefined) {
            row.createSpan({
              cls: "bm-lk-ep-tag",
              text: `第${String(entry.detectedEp).padStart(2, "0")}集`
            });
          }

          if (entry.status === "missing") {
            const fixBtn = row.createEl("button", {
              cls: "bm-lk-btn is-sm",
              text: "重新选择"
            });
            fixBtn.onclick = async (ev) => {
              ev.stopPropagation();
              if (entry.kind === "folder") {
                const p = await pickNativeFolderOnDesktop({ title: `重新定位「${entry.name}」` });
                if (p) await indexSvc.replaceStagingPoolItemPath(this.plugin, entry.id, p);
              } else {
                const ps = await pickNativeFilesOnDesktop({ title: `重新定位「${entry.name}」`, multi: false });
                if (ps[0]) await indexSvc.replaceStagingPoolItemPath(this.plugin, entry.id, ps[0]);
              }
              this.renderStagingPane();
            };
          }

          const rmBtn = row.createEl("button", {
            cls: "bm-lk-icon-btn",
            title: "从暂存区移除（不会删除硬盘文件）"
          });
          rmBtn.appendChild(v07Core.icon("close", 13));
          rmBtn.onclick = async (ev) => {
            ev.stopPropagation();
            this.stagingSelectedIds.delete(entry.id);
            await indexSvc.removeFromStagingPool(this.plugin, entry.id);
            this.renderStagingPane();
          };

          row.onclick = (ev) => {
            if (ev.ctrlKey || ev.metaKey) {
              if (this.stagingSelectedIds.has(entry.id)) this.stagingSelectedIds.delete(entry.id);
              else this.stagingSelectedIds.add(entry.id);
            } else {
              const wasOnly = this.stagingSelectedIds.has(entry.id) && this.stagingSelectedIds.size === 1;
              this.stagingSelectedIds.clear();
              if (!wasOnly) this.stagingSelectedIds.add(entry.id);
            }
            this.renderStagingPane({ skipHeaderSync: true, skipRightSync: true });
            if (this.rightPaneMode === "list") {
              this.renderRightAnimePane();
            }
          };

          if (entry.status === "ok") {
            row.addEventListener("dragstart", (ev) => {
              const selectedPool = this.stagingSelectedIds.has(entry.id) && this.stagingSelectedIds.size > 1
                ? visibleList.filter((v) => this.stagingSelectedIds.has(v.id) && v.status === "ok")
                : [entry];
              this.dragPayload = {
                source: "staging",
                items: selectedPool.map((x) => ({
                  id: x.id,
                  path: x.path,
                  kind: x.kind,
                  name: x.name,
                  detectedEp: x.detectedEp
                }))
              };
              row.classList.add("is-dragging");
              if (ev.dataTransfer) {
                ev.dataTransfer.effectAllowed = "copy";
                try {
                  ev.dataTransfer.setData("application/x-bangumi-media", JSON.stringify(this.dragPayload));
                  ev.dataTransfer.setData("text/plain", selectedPool.map((i) => i.path).join("\n"));
                } catch (_) {}
              }
            });
            row.addEventListener("dragend", () => {
              row.classList.remove("is-dragging");
              this.dragPayload = null;
              this.clearAllDragHints();
            });
          }
        };

        if (this.stagingGroupByFolder) {
          // 按 parentPath 归组超过 1 个单文件的条目，文件夹或独个文件直接展示
          const groups = new Map();
          const singles = [];
          for (const entry of visibleList) {
            if (entry.kind === "file" && entry.parentPath) {
              const pk = indexSvc.normPathCompareKey(entry.parentPath);
              if (!groups.has(pk)) groups.set(pk, { parentPath: entry.parentPath, parentName: entry.parentName, items: [] });
              groups.get(pk).items.push(entry);
            } else {
              singles.push(entry);
            }
          }

          for (const entry of singles) {
            renderSingleEntry(listEl, entry);
          }

          for (const [pk, grp] of groups.entries()) {
            if (grp.items.length === 1) {
              renderSingleEntry(listEl, grp.items[0]);
              continue;
            }
            const isExpanded = this.stagingExpandedGroups.has(pk);
            const stack = listEl.createDiv("bm-lk-stg-stack");
            const sHead = stack.createDiv("bm-lk-stg-stack-head");
            sHead.draggable = true;
            sHead.title = `按住整叠拖给右侧动画，或点击展开逐个绑定集数\n${grp.parentPath}`;

            const chevron = sHead.createSpan({ cls: "bm-lk-file-ico" });
            chevron.appendChild(v07Core.icon(isExpanded ? "chevronDown" : "chevronRight", 14));
            const grpMissingCount = grp.items.filter((x) => x.status !== "ok").length;
            if (grpMissingCount > 0) {
              const hasOff = grp.items.some((x) => x.status === "drive_offline");
              sHead.createSpan({
                cls: `bm-lk-status-dot ${hasOff ? "is-offline" : "is-missing"}`,
                title: `其中 ${grpMissingCount} 个文件路径待确认`
              });
            }
            const fIco = sHead.createSpan({ cls: "bm-lk-file-ico" });
            fIco.appendChild(v07Core.icon("folder", 14));
            const sMain = sHead.createDiv("bm-lk-file-main");
            sMain.createDiv({ cls: "bm-lk-file-name", text: `${grp.parentName || grp.parentPath}` });
            sMain.createDiv({
              cls: `bm-lk-file-sub ${grpMissingCount > 0 ? "is-warn-txt" : ""}`,
              text:
                grpMissingCount > 0
                  ? `含 ${grp.items.length} 个视频 · ${grpMissingCount} 个文件丢失（展开可重定位）`
                  : `包含 ${grp.items.length} 个视频文件（可整叠拖放）`
            });

            const selAllBtn = sHead.createEl("button", {
              cls: "bm-lk-btn is-sm is-ghost",
              text: "全选"
            });
            selAllBtn.onclick = (ev) => {
              ev.stopPropagation();
              for (const sub of grp.items) {
                if (sub.status === "ok") this.stagingSelectedIds.add(sub.id);
              }
              this.renderStagingPane({ skipHeaderSync: true, skipRightSync: true });
              if (this.rightPaneMode === "list") {
                this.renderRightAnimePane();
              }
            };

            sHead.onclick = () => {
              if (this.stagingExpandedGroups.has(pk)) this.stagingExpandedGroups.delete(pk);
              else this.stagingExpandedGroups.add(pk);
              this.renderStagingPane({ skipHeaderSync: true, skipRightSync: true });
            };

            sHead.addEventListener("dragstart", (ev) => {
              const okItems = grp.items.filter((x) => x.status === "ok");
              if (okItems.length === 0) {
                ev.preventDefault();
                return;
              }
              this.dragPayload = {
                source: "staging",
                items: okItems.map((x) => ({
                  id: x.id,
                  path: x.path,
                  kind: x.kind,
                  name: x.name,
                  detectedEp: x.detectedEp
                }))
              };
              if (ev.dataTransfer) {
                ev.dataTransfer.effectAllowed = "copy";
                try {
                  ev.dataTransfer.setData("application/x-bangumi-media", JSON.stringify(this.dragPayload));
                } catch (_) {}
              }
            });
            sHead.addEventListener("dragend", () => {
              this.dragPayload = null;
              this.clearAllDragHints();
            });

            if (isExpanded) {
              const childBox = stack.createDiv("bm-lk-stg-stack-children");
              for (const sub of grp.items) {
                renderSingleEntry(childBox, sub);
              }
            }
          }
        } else {
          for (const entry of visibleList) {
            renderSingleEntry(listEl, entry);
          }
        }
      }

      if (this.stagingSelectedIds.size > 0) {
        const selBar = this.stagingCardEl.createDiv("bm-lk-selection-bar");
        selBar.createSpan({
          text: `已选 ${this.stagingSelectedIds.size} 项：直接拖到右侧动画，或点击「关联到这部」`
        });
        const clr = selBar.createEl("button", {
          cls: "bm-lk-btn is-sm is-ghost",
          text: "取消选择"
        });
        clr.onclick = () => {
          this.stagingSelectedIds.clear();
          this.renderStagingPane({ skipHeaderSync: true, skipRightSync: true });
          if (this.rightPaneMode === "list") {
            this.renderRightAnimePane();
          }
        };
      }
    }

    /* ============================== 右侧：动画笔记与集数胶片槽 ============================== */

    clearAllDragHints() {
      if (!this.shell) return;
      this.shell.querySelectorAll(".is-drop-over, .is-drag-target-hint").forEach((el) => {
        el.classList.remove("is-drop-over", "is-drag-target-hint");
      });
    }

    getSelectedStagingItems() {
      if (this.stagingSelectedIds.size === 0) return [];
      const healthList = indexSvc.inspectStagingPoolHealth(this.plugin);
      return healthList.filter((e) => this.stagingSelectedIds.has(e.id) && e.status === "ok");
    }

    async associateItemsWithAnime(animeItem, rawMediaItems, targetEpSlot = null, targetExtra = false) {
      if (!animeItem || !Array.isArray(rawMediaItems) || rawMediaItems.length === 0) return;

      if (targetExtra) {
        for (const m of rawMediaItems) {
          if (m.kind === "file") {
            await indexSvc.bindExtraClipToAnime(this.plugin, animeItem, m.path, "特典");
          }
        }
      } else if (targetEpSlot !== null && targetEpSlot !== undefined) {
        const firstFile = rawMediaItems.find((m) => m.kind === "file");
        if (firstFile) {
          await indexSvc.bindEpisodeFileToAnime(this.plugin, animeItem, targetEpSlot, firstFile.path);
        } else if (rawMediaItems[0]?.kind === "folder") {
          await indexSvc.bindFolderToAnime(this.plugin, animeItem, rawMediaItems[0].path);
        }
      } else {
        const folders = rawMediaItems.filter((m) => m.kind === "folder").map((m) => m.path);
        const files = rawMediaItems.filter((m) => m.kind === "file").map((m) => m.path);
        for (const f of folders) {
          await indexSvc.bindFolderToAnime(this.plugin, animeItem, f);
        }
        if (files.length > 0) {
          await indexSvc.bindLooseFilesToAnime(this.plugin, animeItem, files);
        }
      }

      this.stagingSelectedIds.clear();
      const key = indexSvc.getAnimeBindingKey(animeItem);
      this.expandedAnimeKeys.add(key);
      if (targetEpSlot !== null && targetEpSlot !== undefined) {
        this.expandedEpisodeByAnime.set(key, Number(targetEpSlot));
      }

      await this.notifyVaultChanged();
      this.renderStagingPane({ skipRightSync: true });
      this.renderRightColumn();
      if (NoticeClass) {
        new NoticeClass(
          targetEpSlot !== null && targetEpSlot !== undefined
            ? `已将视频关联至《${animeItem.name}》第 ${String(targetEpSlot).padStart(2, "0")} 集`
            : `已将 ${rawMediaItems.length} 项关联至《${animeItem.name}》（原文件位置不变）`,
          3200
        );
      }
    }

    triggerRightPaneEnterAnimation() {
      if (!this.rightColEl) return;
      const tier = this.shell?.getAttribute("data-bm7-motion-tier") || "full";
      if (tier === "off") return;
      this.rightColEl.classList.remove("bm-lk-pane-enter");
      void this.rightColEl.offsetWidth;
      this.rightColEl.classList.add("bm-lk-pane-enter");
    }

    renderRightAttentionPane(cachedSummary = null, animate = false) {
      if (!this.rightColEl) return;
      v07Core.clear(this.rightColEl);
      if (animate) this.triggerRightPaneEnterAnimation();

      const desktop = isDesktopNodeAvailable();
      const summary = cachedSummary || this.computeSummaryStats();
      const resolveMap = summary.resolveMap;
      const stagingHealth = desktop ? indexSvc.inspectStagingPoolHealth(this.plugin) : [];
      const stagingIssues = stagingHealth.filter((s) => s.status !== "ok");

      const animeMissingList = [];
      const otherAttentionList = [];
      for (const it of this.allItems) {
        const key = indexSvc.getAnimeBindingKey(it);
        const res = resolveMap.get(key);
        if (res?.hasMissingMedia) {
          animeMissingList.push({ item: it, key, res });
        } else if (res?.hasAttentionNeeded) {
          otherAttentionList.push({ item: it, key, res });
        }
      }

      const warnTotal = stagingIssues.length + animeMissingList.length;

      // 顶部栏
      const head = this.rightColEl.createDiv(`bm-lk-attn-header ${warnTotal === 0 ? "is-ok" : ""}`);
      const titleWrap = head.createDiv("bm-lk-attn-title-wrap");
      const titleEl = titleWrap.createDiv("bm-lk-attn-title");
      titleEl.appendChild(v07Core.icon(warnTotal > 0 ? "alert" : "check", 16));
      titleEl.createSpan({ text: "路径待确认" });

      titleWrap.createSpan({
        cls: `bm-lk-attn-count ${warnTotal === 0 ? "is-ok" : ""}`,
        text: warnTotal > 0 ? `共 ${warnTotal} 处异常` : "全部已恢复正常"
      });

      const backBtn = head.createEl("button", {
        cls: "bm-lk-btn is-sm",
        attr: { type: "button" }
      });
      backBtn.appendChild(v07Core.icon("chevronLeft", 13));
      backBtn.createSpan({ text: "返回动画列表" });
      backBtn.onclick = () => {
        this.rightPaneMode = "list";
        this.syncWarnPillActiveState();
        this.renderRightColumn({ animate: true });
      };

      const body = this.rightColEl.createDiv("bm-lk-attn-body");

      // 1. 盘符迁移快捷卡
      if (desktop) {
        const relinks = indexSvc.detectDriveRelinkCandidates(this.plugin, this.allItems);
        if (relinks.length > 0) {
          const topSug = relinks[0];
          const drvCard = body.createDiv("bm-lk-attn-card");
          const dHead = drvCard.createDiv("bm-lk-attn-card-head");
          dHead.createSpan({
            attr: { style: "font-size:13px;font-weight:700;" },
            text: `检测到 ${topSug.fromDrive} 盘未接入，但在 ${topSug.toDrive} 盘找到 ${topSug.matchedCount} 处同名动画路径`
          });
          const dActs = dHead.createDiv("bm-lk-attn-acts");
          const fixDrvBtn = dActs.createEl("button", {
            cls: "bm-lk-btn is-sm is-primary",
            attr: { type: "button" },
            text: `一键修正为 ${topSug.toDrive} 盘`
          });
          fixDrvBtn.onclick = async () => {
            fixDrvBtn.disabled = true;
            const r = await indexSvc.applyPathPrefixRemap(this.plugin, topSug.fromDrive, topSug.toDrive, this.allItems);
            if (NoticeClass) new NoticeClass(`已更新 ${r.updatedCount} 条本地路径至 ${topSug.toDrive} 盘`, 3600);
            await this.notifyVaultChanged();
            this.renderAll();
          };
        }
      }

      // 2. 暂存区丢失 / 磁盘未接入项
      if (desktop && stagingIssues.length > 0) {
        const sec = body.createDiv("bm-lk-attn-sec");
        const sHead = sec.createDiv("bm-lk-attn-sec-head");
        sHead.createSpan({ text: `暂存区丢失或磁盘未接入（${stagingIssues.length} 项）` });
        if (stagingIssues.length >= 2) {
          const cleanAllBtn = sHead.createEl("button", {
            cls: "bm-lk-btn is-sm is-danger-soft",
            attr: { type: "button" },
            text: "一键清理失效项"
          });
          cleanAllBtn.onclick = async () => {
            const rmIds = stagingIssues.map((s) => s.id);
            for (const rid of rmIds) this.stagingSelectedIds.delete(rid);
            await indexSvc.removeFromStagingPool(this.plugin, rmIds);
            this.renderStagingPane({ skipRightSync: true });
            this.renderRightColumn();
          };
        }

        const card = sec.createDiv("bm-lk-attn-card is-missing-card");
        for (const entry of stagingIssues) {
          const itemRow = card.createDiv("bm-lk-attn-item");
          const mainCol = itemRow.createDiv("bm-lk-attn-item-main");
          const topLine = mainCol.createDiv("bm-lk-attn-item-top");
          topLine.appendChild(v07Core.icon(entry.kind === "folder" ? "folder" : "film", 13));
          topLine.createSpan({ text: entry.name || "未命名项目" });
          topLine.createSpan({
            cls: `bm-lk-attn-status ${entry.status === "drive_offline" ? "is-offline" : ""}`,
            text: entry.status === "drive_offline" ? "磁盘未接入" : "原文件已丢失"
          });
          const pathDiv = mainCol.createDiv({
            cls: "bm-lk-attn-path",
            text: entry.path || "",
            title: entry.path || ""
          });
          void pathDiv;

          const acts = itemRow.createDiv("bm-lk-attn-acts");
          const repickBtn = acts.createEl("button", {
            cls: "bm-lk-btn is-sm",
            attr: { type: "button" },
            text: "重新选择"
          });
          repickBtn.onclick = async () => {
            if (entry.kind === "folder") {
              const p = await pickNativeFolderOnDesktop({ title: `重新定位「${entry.name}」` });
              if (p) await indexSvc.replaceStagingPoolItemPath(this.plugin, entry.id, p);
            } else {
              const ps = await pickNativeFilesOnDesktop({ title: `重新定位「${entry.name}」`, multi: false });
              if (ps[0]) await indexSvc.replaceStagingPoolItemPath(this.plugin, entry.id, ps[0]);
            }
            this.renderStagingPane({ skipRightSync: true });
            this.renderRightColumn();
          };

          const rmBtn = acts.createEl("button", {
            cls: "bm-lk-btn is-sm is-ghost",
            attr: { type: "button" },
            text: "移出"
          });
          rmBtn.onclick = async () => {
            this.stagingSelectedIds.delete(entry.id);
            await indexSvc.removeFromStagingPool(this.plugin, entry.id);
            this.renderStagingPane({ skipRightSync: true });
            this.renderRightColumn();
          };
        }
      }

      // 3. 动画关联路径失效
      if (animeMissingList.length > 0) {
        const sec = body.createDiv("bm-lk-attn-sec");
        const sHead = sec.createDiv("bm-lk-attn-sec-head");
        sHead.createSpan({ text: `动画笔记关联路径失效（${animeMissingList.length} 部）` });

        for (const { item, key, res } of animeMissingList) {
          const card = sec.createDiv("bm-lk-attn-card is-missing-card");
          const cHead = card.createDiv("bm-lk-attn-card-head");
          const cInfo = cHead.createDiv("bm-lk-attn-card-info");
          let coverUrl = "";
          try {
            coverUrl = item.cover ? this.plugin.getCoverResourceUrl(item.cover, item.file?.path || "") : "";
          } catch (_) {}
          cInfo.appendChild(v07Core.coverEl(coverUrl, item.name, "bm-lk-attn-mini-cover"));

          const nameBlock = cInfo.createDiv({ attr: { style: "min-width:0;display:flex;flex-direction:column;gap:2px;" } });
          nameBlock.createDiv({
            attr: { style: "font-size:13.5px;font-weight:720;color:var(--bm7-ink);overflow-wrap:anywhere;" },
            text: item.name || "未命名动画"
          });
          nameBlock.createDiv({
            attr: { style: "font-size:12px;color:var(--bm7-live);" },
            text: `${res.missingItems.length} 处路径异常`
          });

          const jumpBtn = cHead.createEl("button", {
            cls: "bm-lk-btn is-sm is-ghost",
            attr: { type: "button" },
            text: "在列表中展开"
          });
          jumpBtn.onclick = () => {
            this.rightPaneMode = "list";
            this.animeLinkFilter = "all";
            this.animeWatchFilter = "all";
            this.focusKey = key;
            this.expandedAnimeKeys.add(key);
            this.syncWarnPillActiveState();
            this.renderRightColumn({ animate: true });
          };

          for (const m of res.missingItems || []) {
            const slotLabel =
              m.kind === "folder"
                ? m.isPrimary
                  ? "主文件夹"
                  : "额外文件夹"
                : m.kind === "episode"
                ? `第 ${String(m.episode).padStart(2, "0")} 集`
                : m.kind === "extra_clip"
                ? "特典 / OVA"
                : "散落视频";

            const row = card.createDiv("bm-lk-attn-item");
            const mainCol = row.createDiv("bm-lk-attn-item-main");
            const topLine = mainCol.createDiv("bm-lk-attn-item-top");
            topLine.createSpan({ cls: "bm-lk-attn-slot-tag", text: slotLabel });
            topLine.createSpan({
              cls: `bm-lk-attn-status ${m.status === "drive_offline" ? "is-offline" : ""}`,
              text: m.status === "drive_offline" ? "磁盘未接入" : "文件或目录丢失"
            });
            mainCol.createDiv({
              cls: "bm-lk-attn-path",
              text: m.path || m.name || "",
              title: m.path || ""
            });

            if (desktop) {
              const acts = row.createDiv("bm-lk-attn-acts");
              const repickBtn = acts.createEl("button", {
                cls: "bm-lk-btn is-sm",
                attr: { type: "button" },
                text: "重新选择"
              });
              repickBtn.onclick = async () => {
                if (m.kind === "folder") {
                  const nextDir = await pickNativeFolderOnDesktop({
                    title: `重新定位《${item.name}》文件夹`,
                    initialDir: this.currentDir
                  });
                  if (nextDir) {
                    await indexSvc.unbindFolderFromAnime(this.plugin, item, m.path);
                    await indexSvc.bindFolderToAnime(this.plugin, item, nextDir, { replacePrimary: Boolean(m.isPrimary) });
                  }
                } else if (m.kind === "episode") {
                  const picked = await pickNativeFilesOnDesktop({
                    title: `重新定位《${item.name}》第 ${String(m.episode).padStart(2, "0")} 集`,
                    initialDir: this.currentDir,
                    multi: false
                  });
                  if (picked[0]) {
                    await indexSvc.bindEpisodeFileToAnime(this.plugin, item, m.episode, picked[0]);
                  }
                } else if (m.kind === "extra_clip") {
                  const picked = await pickNativeFilesOnDesktop({
                    title: `重新定位《${item.name}》特典视频`,
                    initialDir: this.currentDir,
                    multi: false
                  });
                  if (picked[0]) {
                    await indexSvc.unbindExtraClipFromAnime(this.plugin, item, m.path);
                    await indexSvc.bindExtraClipToAnime(this.plugin, item, picked[0], "特典");
                  }
                } else {
                  const picked = await pickNativeFilesOnDesktop({
                    title: `重新定位《${item.name}》视频文件`,
                    initialDir: this.currentDir,
                    multi: false
                  });
                  if (picked[0]) {
                    await indexSvc.unbindLooseFileFromAnime(this.plugin, item, m.path);
                    await indexSvc.bindLooseFilesToAnime(this.plugin, item, [picked[0]]);
                  }
                }
                await this.notifyVaultChanged();
                this.renderStagingPane({ skipRightSync: true, skipHeaderSync: true });
                this.renderRightColumn();
              };

              const unbindBtn = acts.createEl("button", {
                cls: "bm-lk-btn is-sm is-ghost",
                attr: { type: "button", title: "仅解除失效关联，不会删除硬盘上的任何文件" },
                text: "解除失效关联"
              });
              unbindBtn.onclick = async () => {
                if (m.kind === "folder") {
                  await indexSvc.unbindFolderFromAnime(this.plugin, item, m.path);
                } else if (m.kind === "episode") {
                  await indexSvc.unbindEpisodeFileFromAnime(this.plugin, item, m.episode);
                } else if (m.kind === "extra_clip") {
                  await indexSvc.unbindExtraClipFromAnime(this.plugin, item, m.path);
                } else {
                  await indexSvc.unbindLooseFileFromAnime(this.plugin, item, m.path);
                }
                await this.notifyVaultChanged();
                this.renderStagingPane({ skipRightSync: true, skipHeaderSync: true });
                this.renderRightColumn();
              };
            }
          }
        }
      }

      // 4. 全部路径正常时的柔和确认卡
      if (warnTotal === 0) {
        const okCard = body.createDiv("bm-lk-attn-ok-card");
        const okIco = okCard.createDiv("bm-lk-attn-ok-icon");
        okIco.appendChild(v07Core.icon("check", 22));
        okCard.createDiv({
          attr: { style: "font-size:15px;font-weight:750;color:var(--bm7-ink);" },
          text: "所有路径都已恢复正常"
        });
        okCard.createDiv({
          attr: { style: "font-size:12.5px;color:var(--bm7-ink-2);max-width:340px;line-height:1.55;" },
          text: "暂存区和动画笔记已关联的本地视频、文件夹目前都可正常访问。"
        });
        const goBackBtn = okCard.createEl("button", {
          cls: "bm-lk-btn is-primary",
          attr: { type: "button" },
          text: "返回动画列表"
        });
        goBackBtn.onclick = () => {
          this.rightPaneMode = "list";
          this.syncWarnPillActiveState();
          this.renderRightColumn({ animate: true });
        };
      }

      // 5. 其他整理建议（如误绑总目录 / 多版本 / 未标集数，仅作辅助分组）
      if (otherAttentionList.length > 0) {
        const sec = body.createDiv("bm-lk-attn-sec");
        const sHead = sec.createDiv("bm-lk-attn-sec-head");
        sHead.createSpan({ text: `其他整理提醒（${otherAttentionList.length} 部）` });

        for (const { item, key, res } of otherAttentionList.slice(0, 20)) {
          const card = sec.createDiv("bm-lk-attn-card");
          const cHead = card.createDiv("bm-lk-attn-card-head");
          cHead.createSpan({
            attr: { style: "font-size:13px;font-weight:700;" },
            text: item.name || "未命名动画"
          });
          const goBtn = cHead.createEl("button", {
            cls: "bm-lk-btn is-sm is-ghost",
            attr: { type: "button" },
            text: "在列表中处理"
          });
          goBtn.onclick = () => {
            this.rightPaneMode = "list";
            this.animeLinkFilter = "all";
            this.animeWatchFilter = "all";
            this.animeSortMode = "default";
            this.focusKey = key;
            this.expandedAnimeKeys.add(key);
            this.syncWarnPillActiveState();
            this.renderRightColumn({ animate: true });
          };

          const anom = res?.anomalies || {};
          if (anom.suspectedParentContainer?.detected) {
            const hint = card.createDiv({
              attr: { style: "font-size:12px;color:var(--bm7-ink-2);" },
              text: `「${anom.suspectedParentContainer.folderName}」内含多部动画，可直接选中对应的作品子文件夹：`
            });
            void hint;
            if (desktop) {
              const btnWrap = card.createDiv("bm-lk-pane-tools");
              const pathMod = tryRequireNode("path");
              for (const childName of (anom.suspectedParentContainer.childDirNames || []).slice(0, 6)) {
                const cBtn = btnWrap.createEl("button", {
                  cls: "bm-lk-btn is-sm",
                  attr: { type: "button" },
                  text: childName
                });
                cBtn.onclick = async () => {
                  const base = anom.suspectedParentContainer.sourceFolder || item.downloadPath;
                  const nextDir = pathMod ? pathMod.join(base, childName) : `${base}/${childName}`;
                  await indexSvc.bindFolderToAnime(this.plugin, item, nextDir, { replacePrimary: true });
                  await this.notifyVaultChanged();
                  this.renderRightColumn();
                };
              }
            }
          } else {
            const notes = [];
            if (anom.duplicateEpisodes?.length > 0) {
              notes.push(`${anom.duplicateEpisodes.length} 集存在多个视频版本可挑选默认播放`);
            }
            if (anom.unnumberedMultipleVideos?.length > 0) {
              notes.push(`发现 ${anom.unnumberedMultipleVideos.length} 个未标集数视频`);
            }
            if (notes.length > 0) {
              card.createDiv({
                attr: { style: "font-size:12px;color:var(--bm7-ink-2);" },
                text: notes.join("；")
              });
            }
          }
        }
      }
    }

    renderRightAnimePane(cachedSummary = null, animate = false) {
      if (!this.rightColEl) return;
      v07Core.clear(this.rightColEl);
      if (animate) this.triggerRightPaneEnterAnimation();

      const desktop = isDesktopNodeAvailable();
      const summary = cachedSummary || this.computeSummaryStats();
      const resolveMap = summary.resolveMap;

      // 顶部搜索与筛选栏（内容贴合气泡按钮 + 分段筛选与多维排序同排，零多余留白）
      const toolbar = this.rightColEl.createDiv("bm-lk-anime-toolbar");
      const searchRow = toolbar.createDiv("bm-lk-anime-search-row");
      const searchInput = searchRow.createEl("input", {
        type: "text",
        cls: "bm-lk-input",
        placeholder: "搜索动画名称、日文名或年份…",
        value: this.animeSearch
      });
      searchInput.oninput = () => {
        this.animeSearch = searchInput.value;
        this.animeChunkLimit = 28;
        this.renderAnimeListOnly(resolveMap);
      };

      const activeWatchObj =
        LINKER_WATCH_FILTER_OPTIONS.find((o) => o.v === this.animeWatchFilter) || LINKER_WATCH_FILTER_OPTIONS[0];
      const statePopBtn = searchRow.createEl("button", {
        cls: `bm-lk-pop-trigger ${this.animeWatchFilter !== "all" ? "is-active" : ""}`.trim(),
        attr: { type: "button", title: "按观看进度筛选动画列表" }
      });
      statePopBtn.dataset.linkerControl = "watch-filter";
      const statePopLabel = statePopBtn.createSpan({ text: activeWatchObj.t });
      statePopBtn.appendChild(v07Core.icon("chevronDown", 12, "bm-lk-pop-chev"));
      statePopBtn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        v07Core.popover(
          statePopBtn,
          (box, close) => {
            for (const stOpt of LINKER_WATCH_FILTER_OPTIONS) {
              const itemBtn = box.createEl("button", {
                cls: `bm7-menu-item bm-lk-pop-menu-item ${this.animeWatchFilter === stOpt.v ? "is-active" : ""}`.trim(),
                attr: { type: "button" }
              });
              itemBtn.createSpan({ text: stOpt.t });
              if (this.animeWatchFilter === stOpt.v) {
                itemBtn.appendChild(v07Core.icon("check", 13));
              }
              itemBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                close();
                if (this.animeWatchFilter === stOpt.v) return;
                this.animeWatchFilter = stOpt.v;
                this.animeChunkLimit = 28;
                statePopLabel.textContent = stOpt.t;
                statePopBtn.classList.toggle("is-active", stOpt.v !== "all");
                this.renderAnimeListOnly(resolveMap);
              };
            }
          },
          { width: 146, alignRight: true, title: "按进度筛选" }
        );
      };

      const initialComputed = filterAndSortLinkerAnimeItems(this.allItems, resolveMap, {
        linkFilter: this.animeLinkFilter,
        watchFilter: this.animeWatchFilter,
        sortMode: this.animeSortMode,
        search: this.animeSearch,
        focusKey: this.focusKey
      });

      const filterBar = toolbar.createDiv("bm-lk-anime-filter-row");
      this.animeSegOptions = [
        { value: "all", label: "全部", count: initialComputed.counts.all },
        { value: "unlinked", label: "未关联", count: initialComputed.counts.unlinked },
        { value: "linked", label: "已关联", count: initialComputed.counts.linked },
        { value: "attention", label: "待确认", count: initialComputed.counts.attention }
      ];
      const segFilter = v07Core.segmented(
        this.animeSegOptions,
        this.animeLinkFilter,
        (val) => {
          this.animeLinkFilter = val;
          this.animeChunkLimit = 28;
          this.renderAnimeListOnly(resolveMap);
          if (this.animeListHost) this.animeListHost.scrollTop = 0;
        },
        "is-small"
      );
      this.animeSegHost = segFilter;
      filterBar.appendChild(segFilter);

      const activeSortObj =
        LINKER_SORT_OPTIONS.find((o) => o.v === this.animeSortMode) || LINKER_SORT_OPTIONS[0];
      const sortPopBtn = filterBar.createEl("button", {
        cls: `bm-lk-pop-trigger is-sm ${this.animeSortMode !== "default" ? "is-active" : ""}`.trim(),
        attr: { type: "button", title: "对当前筛选出的动画列表进行排序" }
      });
      sortPopBtn.dataset.linkerControl = "sort-mode";
      sortPopBtn.appendChild(v07Core.icon("sliders", 12));
      const sortPopLabel = sortPopBtn.createSpan({
        text: this.animeSortMode === "default" ? "排序：默认" : `排序：${activeSortObj.short}`
      });
      sortPopBtn.appendChild(v07Core.icon("chevronDown", 12, "bm-lk-pop-chev"));
      sortPopBtn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        v07Core.popover(
          sortPopBtn,
          (box, close) => {
            for (const sOpt of LINKER_SORT_OPTIONS) {
              const itemBtn = box.createEl("button", {
                cls: `bm7-menu-item bm-lk-pop-menu-item ${this.animeSortMode === sOpt.v ? "is-active" : ""}`.trim(),
                attr: { type: "button" }
              });
              itemBtn.createSpan({ text: sOpt.t });
              if (this.animeSortMode === sOpt.v) {
                itemBtn.appendChild(v07Core.icon("check", 13));
              }
              itemBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                close();
                if (this.animeSortMode === sOpt.v) return;
                this.animeSortMode = sOpt.v;
                this.animeChunkLimit = 28;
                sortPopLabel.textContent = sOpt.v === "default" ? "排序：默认" : `排序：${sOpt.short}`;
                sortPopBtn.classList.toggle("is-active", sOpt.v !== "default");
                this.renderAnimeListOnly(resolveMap);
                if (this.animeListHost) this.animeListHost.scrollTop = 0;
              };
            }
          },
          { width: 214, alignRight: true, title: "列表排序方式" }
        );
      };

      this.animeListHost = this.rightColEl.createDiv("bm-lk-anime-list");
      this.renderAnimeListOnly(resolveMap, desktop);
    }

    syncAnimeFilterSegmentCounts(counts) {
      if (!this.animeSegHost || !counts || !Array.isArray(this.animeSegOptions)) return;
      const btns = this.animeSegHost.querySelectorAll("button.bm7-seg-btn");
      for (let i = 0; i < this.animeSegOptions.length; i++) {
        const opt = this.animeSegOptions[i];
        if (!opt || !Object.prototype.hasOwnProperty.call(counts, opt.value)) continue;
        opt.count = counts[opt.value];
        const btn = btns[i];
        const cntEl = btn ? btn.querySelector(".bm7-seg-count") : null;
        if (cntEl) cntEl.textContent = String(counts[opt.value]);
      }
    }

    renderAnimeListOnly(resolveMap = null, desktop = isDesktopNodeAvailable()) {
      if (!this.animeListHost) return;
      v07Core.clear(this.animeListHost);
      const map = resolveMap || this.computeSummaryStats().resolveMap;

      const { items: filtered, counts } = filterAndSortLinkerAnimeItems(this.allItems, map, {
        linkFilter: this.animeLinkFilter,
        watchFilter: this.animeWatchFilter,
        sortMode: this.animeSortMode,
        search: this.animeSearch,
        focusKey: this.focusKey
      });
      this.syncAnimeFilterSegmentCounts(counts);

      if (filtered.length === 0) {
        this.animeListHost.createDiv({
          cls: "bm-lk-empty-drop",
          text: "没有符合当前筛选条件的动画笔记。"
        });
        return;
      }

      const selectedStaging = desktop ? this.getSelectedStagingItems() : [];
      const limit = Math.min(filtered.length, this.animeChunkLimit);

      for (let i = 0; i < limit; i++) {
        const item = filtered[i];
        this.renderOneAnimeCard(this.animeListHost, item, map.get(indexSvc.getAnimeBindingKey(item)), selectedStaging, desktop);
      }

      if (limit < filtered.length) {
        const moreWrap = this.animeListHost.createDiv();
        moreWrap.style.cssText = "display:flex;justify-content:center;padding:8px 0;";
        const moreBtn = moreWrap.createEl("button", {
          cls: "bm-lk-btn",
          text: `继续加载剩余 ${filtered.length - limit} 部动画`
        });
        moreBtn.onclick = () => {
          this.animeChunkLimit += 40;
          this.renderAnimeListOnly(map, desktop);
        };
      }
    }

    renderOneAnimeCard(host, item, resolved, selectedStaging, desktop) {
      const key = indexSvc.getAnimeBindingKey(item);
      const isExpanded = this.expandedAnimeKeys.has(key);
      const isFocused = this.focusKey === key;

      const card = host.createDiv(`bm-lk-anime-card ${isFocused ? "is-focused" : ""}`);
      card.dataset.animeKey = key;

      const topRow = card.createDiv("bm-lk-anime-top");
      let coverUrl = "";
      try {
        coverUrl = item.cover ? this.plugin.getCoverResourceUrl(item.cover, item.file?.path || "") : "";
      } catch (_) {}
      topRow.appendChild(v07Core.coverEl(coverUrl, item.name, "bm-lk-anime-cover"));

      const metaCol = topRow.createDiv("bm-lk-anime-meta");
      const titleRow = metaCol.createDiv("bm-lk-anime-title-row");
      const dotCls = resolved?.hasMissingMedia
        ? "is-missing"
        : resolved?.fileCount > 0 || resolved?.folders?.some((f) => f.status === "ok")
        ? "is-ok"
        : "";
      titleRow.createSpan({ cls: `bm-lk-status-dot ${dotCls}` });
      titleRow.createSpan({ cls: "bm-lk-anime-name", text: item.name || "未命名动画" });

      const subRow = metaCol.createDiv("bm-lk-anime-sub");
      const totalEpNum = Number(item.totalEpisodes) || 0;
      const watchedNum = Number(item.watchedEpisodes) || 0;
      subRow.createSpan({
        text: totalEpNum > 0 ? `已看 ${watchedNum} / ${totalEpNum} 集` : `已看 ${watchedNum} 集`
      });
      if (item.year) {
        subRow.createSpan({ text: `${item.year}${item.season ? ` · ${item.season}` : ""}` });
      }
      if (resolved?.fileCount > 0) {
        subRow.createSpan({
          text: `本地共 ${resolved.fileCount} 集${resolved.newCount > 0 ? `（待看 ${resolved.newCount} 集）` : ""}`
        });
      } else if (resolved?.hasAnyBinding) {
        subRow.createSpan({ text: resolved.error || "已关联（当前目录为空或未接入）" });
      } else {
        subRow.createSpan({ text: "尚未关联本地视频" });
      }

      const actsCol = topRow.createDiv("bm-lk-anime-acts");
      if (desktop && selectedStaging.length > 0) {
        const quickLinkBtn = actsCol.createEl("button", {
          cls: "bm-lk-btn is-sm is-primary",
          text: `关联选中 (${selectedStaging.length})`
        });
        quickLinkBtn.onclick = async (ev) => {
          ev.stopPropagation();
          await this.associateItemsWithAnime(item, selectedStaging, null, false);
        };
      }

      if (desktop) {
        const sysBtn = actsCol.createEl("button", {
          cls: "bm-lk-btn is-sm",
          title: "用 Windows 文件选择框关联文件夹或散落视频"
        });
        sysBtn.appendChild(v07Core.icon("folder", 13));
        sysBtn.createSpan({ text: "选择…" });
        sysBtn.onclick = (ev) => {
          ev.stopPropagation();
          v07Core.popover(
            sysBtn,
            (popBox, close) => {
              const addItem = (iconName, label, fn) => {
                const b = popBox.createEl("button", { cls: "bm7-menu-item", attr: { type: "button" } });
                b.appendChild(v07Core.icon(iconName, 14));
                b.createSpan({ text: label });
                b.onclick = async () => {
                  close();
                  await fn();
                };
              };
              addItem("folder", "选择整季文件夹关联…", async () => {
                const dir = await pickNativeFolderOnDesktop({
                  title: `为《${item.name}》选择本地动画文件夹`,
                  initialDir: item.downloadPath && item.downloadPath !== "无" ? item.downloadPath : this.currentDir
                });
                if (dir) {
                  await indexSvc.bindFolderToAnime(this.plugin, item, dir);
                  this.expandedAnimeKeys.add(key);
                  await this.notifyVaultChanged();
                  this.renderRightAnimePane();
                }
              });
              addItem("film", "选择一个或多个视频文件…", async () => {
                const files = await pickNativeFilesOnDesktop({
                  title: `为《${item.name}》选择本地视频文件`,
                  initialDir: this.currentDir,
                  multi: true
                });
                if (files.length > 0) {
                  await indexSvc.bindLooseFilesToAnime(this.plugin, item, files);
                  this.expandedAnimeKeys.add(key);
                  await this.notifyVaultChanged();
                  this.renderRightAnimePane();
                }
              });
              addItem("sparkles", "关联到特典 / OVA…", async () => {
                const files = await pickNativeFilesOnDesktop({
                  title: `为《${item.name}》选择特典或 OVA 视频`,
                  initialDir: this.currentDir,
                  multi: true
                });
                if (files.length > 0) {
                  for (const fp of files) {
                    await indexSvc.bindExtraClipToAnime(this.plugin, item, fp, "特典");
                  }
                  this.expandedAnimeKeys.add(key);
                  await this.notifyVaultChanged();
                  this.renderRightAnimePane();
                }
              });
            },
            { width: 220, alignRight: true, title: `关联《${item.name}》` }
          );
        };
      }

      const expandBtn = actsCol.createEl("button", {
        cls: "bm-lk-btn is-sm is-ghost"
      });
      expandBtn.appendChild(v07Core.icon(isExpanded ? "chevronDown" : "chevronRight", 14));
      expandBtn.createSpan({ text: isExpanded ? "收起" : "剧集" });
      expandBtn.onclick = () => {
        if (this.expandedAnimeKeys.has(key)) this.expandedAnimeKeys.delete(key);
        else this.expandedAnimeKeys.add(key);
        this.renderAnimeListOnly();
      };

      // 已关联路径条（主目录、额外目录、散落文件、缺失提醒）
      if (resolved?.folders?.length > 0 || resolved?.looseFiles?.length > 0) {
        const srcWrap = card.createDiv("bm-lk-sources-wrap");
        for (const fEntry of resolved.folders || []) {
          const stCls =
            fEntry.status === "missing" ? "is-missing" : fEntry.status === "drive_offline" ? "is-offline" : "";
          const chip = srcWrap.createDiv(`bm-lk-source-chip ${stCls}`);
          chip.appendChild(v07Core.icon("folder", 12));
          if (fEntry.isPrimary) chip.createSpan({ cls: "bm-lk-source-tag", text: "主" });
          const pSpan = chip.createSpan({ cls: "bm-lk-source-path", text: fEntry.path, title: fEntry.path });
          pSpan.onclick = () => desktop && fEntry.status === "ok" && noteUtils.openLocalPathSafely(fEntry.path);

          if (desktop && !fEntry.isPrimary && fEntry.status === "ok") {
            const setMainBtn = chip.createEl("button", {
              cls: "bm-lk-chip-mini-btn",
              title: "设为笔记里的主文件夹"
            });
            setMainBtn.appendChild(v07Core.icon("star", 11));
            setMainBtn.onclick = async (ev) => {
              ev.stopPropagation();
              await indexSvc.bindFolderToAnime(this.plugin, item, fEntry.path, { replacePrimary: true });
              await this.notifyVaultChanged();
              this.renderRightAnimePane();
            };
          }
          if (desktop && fEntry.status === "missing") {
            const fixFBtn = chip.createEl("button", {
              cls: "bm-lk-chip-mini-btn",
              title: "重新选择文件夹"
            });
            fixFBtn.appendChild(v07Core.icon("search", 11));
            fixFBtn.onclick = async (ev) => {
              ev.stopPropagation();
              const nextDir = await pickNativeFolderOnDesktop({ title: `重新定位《${item.name}》文件夹` });
              if (nextDir) {
                await indexSvc.unbindFolderFromAnime(this.plugin, item, fEntry.path);
                await indexSvc.bindFolderToAnime(this.plugin, item, nextDir, { replacePrimary: fEntry.isPrimary });
                await this.notifyVaultChanged();
                this.renderRightAnimePane();
              }
            };
          }
          if (desktop) {
            const unbindBtn = chip.createEl("button", {
              cls: "bm-lk-chip-mini-btn",
              title: "解除此文件夹关联（不删除硬盘文件夹）"
            });
            unbindBtn.appendChild(v07Core.icon("close", 11));
            unbindBtn.onclick = async (ev) => {
              ev.stopPropagation();
              await indexSvc.unbindFolderFromAnime(this.plugin, item, fEntry.path);
              await this.notifyVaultChanged();
              this.renderRightAnimePane();
            };
          }
        }

        for (const lf of resolved.looseFiles || []) {
          const stCls = lf.status === "missing" ? "is-missing" : lf.status === "drive_offline" ? "is-offline" : "";
          const chip = srcWrap.createDiv(`bm-lk-source-chip ${stCls}`);
          chip.appendChild(v07Core.icon("film", 12));
          chip.createSpan({ cls: "bm-lk-source-path", text: lf.name, title: lf.path });
          if (desktop) {
            const unbindBtn = chip.createEl("button", {
              cls: "bm-lk-chip-mini-btn",
              title: "解除该文件关联（不删除原文件）"
            });
            unbindBtn.appendChild(v07Core.icon("close", 11));
            unbindBtn.onclick = async (ev) => {
              ev.stopPropagation();
              await indexSvc.unbindLooseFileFromAnime(this.plugin, item, lf.path);
              await this.notifyVaultChanged();
              this.renderRightAnimePane();
            };
          }
        }
      }

      // 异常与多子目录智能引导提醒
      const anom = resolved?.anomalies || {};
      if (anom.suspectedParentContainer?.detected) {
        const wBox = card.createDiv("bm-lk-warn-box");
        wBox.createDiv({
          text: `「${anom.suspectedParentContainer.folderName}」内同时包含多部不同动画，请选择下面对应的作品文件夹：`
        });
        const btnWrap = wBox.createDiv("bm-lk-pane-tools");
        const pathMod = tryRequireNode("path");
        for (const childName of (anom.suspectedParentContainer.childDirNames || []).slice(0, 8)) {
          const cBtn = btnWrap.createEl("button", {
            cls: "bm-lk-btn is-sm",
            text: childName
          });
          cBtn.onclick = async () => {
            const base = anom.suspectedParentContainer.sourceFolder || item.downloadPath;
            const nextDir = pathMod ? pathMod.join(base, childName) : `${base}/${childName}`;
            await indexSvc.bindFolderToAnime(this.plugin, item, nextDir, { replacePrimary: true });
            await this.notifyVaultChanged();
            this.renderRightAnimePane();
          };
        }
      } else if (Array.isArray(anom.duplicateEpisodes) && anom.duplicateEpisodes.length > 0 && desktop) {
        const dupBanner = card.createDiv("bm-lk-warn-box");
        dupBanner.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;";
        dupBanner.createSpan({
          text: `发现 ${anom.duplicateEpisodes.length} 集存在同集多版本（如 v2 修正版或不同画质），可一键保留优选版本并将冗余旧版安全移入回收站。`
        });
        const cleanDupBtn = dupBanner.createEl("button", {
          cls: "bm-lk-btn is-sm is-primary",
          attr: { type: "button" },
          text: "整理同集多版本（保留优选 v2 / 高规格）"
        });
        cleanDupBtn.onclick = (ev) => {
          ev.stopPropagation();
          openSafeMediaCleanupPreviewModal(this.plugin, [item], {
            initialTab: "duplicates",
            onCleaned: async () => {
              await this.notifyVaultChanged();
              this.renderRightAnimePane();
            }
          });
        };
      } else if (Array.isArray(anom.unnumberedMultipleVideos) && anom.unnumberedMultipleVideos.length > 0) {
        const wBox = card.createDiv("bm-lk-warn-box");
        wBox.createDiv({
          text: `发现 ${anom.unnumberedMultipleVideos.length} 个未标集数的视频文件（${anom.unnumberedMultipleVideos.slice(0, 2).join("、")}），可展开集数后点击或拖到对应格子指定集数。`
        });
      }

      // 卡片级拖放接管（含悬停自动展开剧集 + 匹配集数脉冲预览）
      if (desktop) {
        card.addEventListener("dragover", (ev) => {
          if (!this.isDragEventSupported(ev)) return;
          ev.preventDefault();
          ev.stopPropagation();
          card.classList.add("is-drop-over");

          if (!this.expandedAnimeKeys.has(key) && !this.hoverExpandTimer) {
            this.hoverExpandTimer = setTimeout(() => {
              this.hoverExpandTimer = null;
              this.expandedAnimeKeys.add(key);
              this.renderAnimeListOnly();
            }, 340);
          }

          // 若正在拖动单集且集数可识别，给对应集数格亮起柔和引导高亮
          const epHints = new Set(
            (this.dragPayload?.items || []).map((x) => x.detectedEp).filter((e) => e !== null && e !== undefined)
          );
          if (epHints.size > 0) {
            card.querySelectorAll(".bm-lk-ep-slot").forEach((slotEl) => {
              const epVal = Number(slotEl.dataset.epSlot);
              slotEl.classList.toggle("is-drag-target-hint", epHints.has(epVal));
            });
          }
        });

        card.addEventListener("dragleave", (ev) => {
          if (!card.contains(ev.relatedTarget)) {
            card.classList.remove("is-drop-over");
            card.querySelectorAll(".is-drag-target-hint").forEach((el) => el.classList.remove("is-drag-target-hint"));
            if (this.hoverExpandTimer) {
              clearTimeout(this.hoverExpandTimer);
              this.hoverExpandTimer = null;
            }
          }
        });

        card.addEventListener("drop", async (ev) => {
          card.classList.remove("is-drop-over");
          if (this.hoverExpandTimer) {
            clearTimeout(this.hoverExpandTimer);
            this.hoverExpandTimer = null;
          }
          // 若落在了具体的集数格或特典区，由它们处理
          if (ev.target && ev.target.closest && ev.target.closest("[data-ep-slot], [data-extras-drop]")) {
            return;
          }
          const payload = this.extractDropPayload(ev);
          this.dragPayload = null;
          if (!payload) return;
          ev.preventDefault();
          ev.stopPropagation();
          await this.associateItemsWithAnime(item, payload.items, null, false);
        });
      }

      if (isExpanded) {
        this.renderEpisodeFilmstrip(card, item, resolved, selectedStaging, desktop);
      }
    }

    renderEpisodeFilmstrip(card, item, resolved, selectedStaging, desktop) {
      const key = indexSvc.getAnimeBindingKey(item);
      const sec = card.createDiv("bm-lk-ep-section");

      const totalEp = Number(item.totalEpisodes) || 0;
      const maxLocalEp = Number(resolved?.maxEpisodeNumber) || 0;
      const watchedNum = Number(item.watchedEpisodes) || 0;
      const naturalCount = Math.max(totalEp, maxLocalEp, 12);
      const isLongShowAll = this.longEpExpandedKeys.has(key);
      const displayCount = !isLongShowAll && naturalCount > 48
        ? Math.min(naturalCount, Math.max(24, watchedNum + 12, maxLocalEp + 6))
        : naturalCount;

      const byEp = new Map();
      for (const vf of resolved?.videoFiles || []) {
        byEp.set(Number(vf.episode), vf);
      }
      const missingByEp = new Map();
      for (const m of resolved?.missingItems || []) {
        if (m.kind === "episode" && Number.isFinite(Number(m.episode))) {
          missingByEp.set(Number(m.episode), m);
        }
      }

      const activeEp = this.expandedEpisodeByAnime.get(key) ?? null;

      if (desktop && !resolved?.hasAnyBinding) {
        sec.createDiv({
          cls: "bm-lk-drop-helper",
          text: "可以把左侧文件夹或视频拖到这张卡片上整部关联，或拖到下方对应的第 N 集格子里"
        });
      }

      const grid = sec.createDiv("bm-lk-ep-grid");
      for (let ep = 1; ep <= displayCount; ep++) {
        const vf = byEp.get(ep) || null;
        const miss = missingByEp.get(ep) || null;
        const isWatched = ep <= watchedNum;
        const dupCount = vf && Array.isArray(vf.duplicates) ? vf.duplicates.length + 1 : 1;
        const isExplicit = Boolean(vf?.isExplicitBind || resolved?.episodeMap?.[String(ep)]);

        const clsParts = ["bm-lk-ep-slot"];
        if (miss && !vf) clsParts.push("is-missing");
        else if (vf) clsParts.push(isWatched ? "is-watched" : "is-ready");
        if (activeEp === ep) clsParts.push("is-active");

        const slot = grid.createEl("button", {
          cls: clsParts.join(" "),
          attr: { type: "button", "data-ep-slot": String(ep) },
          title: vf
            ? `第 ${String(ep).padStart(2, "0")} 集 · ${vf.name}${dupCount > 1 ? `（共 ${dupCount} 份版本）` : ""}`
            : miss
            ? `第 ${String(ep).padStart(2, "0")} 集 · 原文件丢失，点击重新选择`
            : `第 ${String(ep).padStart(2, "0")} 集 · 点击或拖入视频文件绑定这一集`
        });

        if (isExplicit) {
          const pin = slot.createSpan({ cls: "bm-lk-ep-pin", title: "已手动指定该集视频" });
          pin.appendChild(v07Core.icon("link", 10));
        }

        slot.createSpan({ cls: "bm-lk-ep-num", text: String(ep).padStart(2, "0") });
        if (dupCount > 1) {
          slot.createSpan({ cls: "bm-lk-ep-sub", text: `×${dupCount}` });
        } else if (miss && !vf) {
          slot.createSpan({ cls: "bm-lk-ep-sub", text: "丢失" });
        } else if (vf) {
          slot.createSpan({ cls: "bm-lk-ep-sub", text: isWatched ? "已看" : "可播" });
        } else {
          slot.createSpan({ cls: "bm-lk-ep-sub", text: "空" });
        }

        slot.onclick = async (ev) => {
          ev.stopPropagation();
          if (!desktop) {
            if (vf || miss) {
              this.expandedEpisodeByAnime.set(key, activeEp === ep ? null : ep);
              this.renderAnimeListOnly();
            }
            return;
          }
          if (!vf && !miss) {
            const singleSelectedFile = selectedStaging.length === 1 && selectedStaging[0].kind === "file" ? selectedStaging[0] : null;
            if (singleSelectedFile) {
              await this.associateItemsWithAnime(item, [singleSelectedFile], ep, false);
              return;
            }
            const picked = await pickNativeFilesOnDesktop({
              title: `为《${item.name}》第 ${String(ep).padStart(2, "0")} 集选择视频文件`,
              initialDir: item.downloadPath && item.downloadPath !== "无" ? item.downloadPath : this.currentDir,
              multi: false
            });
            if (picked[0]) {
              await indexSvc.bindEpisodeFileToAnime(this.plugin, item, ep, picked[0]);
              this.expandedEpisodeByAnime.set(key, ep);
              await this.notifyVaultChanged();
              this.renderRightAnimePane();
            }
            return;
          }
          this.expandedEpisodeByAnime.set(key, activeEp === ep ? null : ep);
          this.renderAnimeListOnly();
        };

        if (desktop) {
          slot.addEventListener("dragover", (ev) => {
            if (!this.isDragEventSupported(ev, { requireFiles: true })) return;
            ev.preventDefault();
            ev.stopPropagation();
            slot.classList.add("is-drag-target-hint");
          });
          slot.addEventListener("dragleave", () => {
            slot.classList.remove("is-drag-target-hint");
          });
          slot.addEventListener("drop", async (ev) => {
            slot.classList.remove("is-drag-target-hint");
            const payload = this.extractDropPayload(ev);
            this.dragPayload = null;
            if (!payload) return;
            ev.preventDefault();
            ev.stopPropagation();
            slot.classList.add("is-drop-confirmed");
            await this.associateItemsWithAnime(item, payload.items, ep, false);
          });
        }
      }

      if (displayCount < naturalCount) {
        const moreBtn = sec.createEl("button", {
          cls: "bm-lk-btn is-sm is-ghost",
          text: `展开全部 ${naturalCount} 集`
        });
        moreBtn.onclick = () => {
          this.longEpExpandedKeys.add(key);
          this.renderAnimeListOnly();
        };
      }

      // 选中剧集详情条（含播放、打开目录、更换文件、多版本抉择与解除指定）
      if (activeEp !== null) {
        const activeVf = byEp.get(activeEp) || null;
        const activeMiss = missingByEp.get(activeEp) || null;
        if (activeVf || activeMiss) {
          const detail = sec.createDiv("bm-lk-ep-detail");
          const dHead = detail.createDiv({
            attr: { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;" }
          });
          dHead.createSpan({
            attr: { style: "font-weight:700;" },
            text: `第 ${String(activeEp).padStart(2, "0")} 集 · ${activeVf ? activeVf.name : activeMiss.name}`
          });
          const dActs = dHead.createDiv("bm-lk-pane-tools");
          if (desktop && activeVf) {
            const playBtn = dActs.createEl("button", { cls: "bm-lk-btn is-sm is-primary", text: "播放" });
            playBtn.onclick = () => noteUtils.openLocalPathSafely(activeVf.path);
            const subBtn = dActs.createEl("button", {
              cls: "bm-lk-btn is-sm",
              attr: { type: "button", title: "打开该集交互式台词单（支持搜台词、空降、摘入手札与存音声）" },
              text: "剧集台词单"
            });
            subBtn.onclick = () => {
              try {
                const subSvc = require("./subtitle-timeline-service.js");
                if (subSvc && typeof subSvc.openEpisodeSubtitleTimelineModal === "function") {
                  subSvc.openEpisodeSubtitleTimelineModal(this.plugin, item, {
                    initialEpisode: activeEp,
                    initialVideoPath: activeVf.path,
                    vaultAnimeItems: this.allItems
                  });
                }
              } catch (_) {}
            };
            const openFolderBtn = dActs.createEl("button", { cls: "bm-lk-btn is-sm", text: "打开所在文件夹" });
            openFolderBtn.onclick = () => {
              const p = tryRequireNode("path");
              noteUtils.openLocalPathSafely(p ? p.dirname(activeVf.path) : activeVf.path);
            };
          }
          if (desktop) {
            const repickBtn = dActs.createEl("button", { cls: "bm-lk-btn is-sm", text: "换选文件…" });
            repickBtn.onclick = async () => {
              const picked = await pickNativeFilesOnDesktop({
                title: `为第 ${String(activeEp).padStart(2, "0")} 集更换视频文件`,
                initialDir: this.currentDir,
                multi: false
              });
              if (picked[0]) {
                await indexSvc.bindEpisodeFileToAnime(this.plugin, item, activeEp, picked[0]);
                await this.notifyVaultChanged();
                this.renderRightAnimePane();
              }
            };
            if (activeVf?.isExplicitBind || activeMiss) {
              const unbindEpBtn = dActs.createEl("button", { cls: "bm-lk-btn is-sm is-ghost", text: "解除指定" });
              unbindEpBtn.onclick = async () => {
                await indexSvc.unbindEpisodeFileFromAnime(this.plugin, item, activeEp);
                await this.notifyVaultChanged();
                this.renderRightAnimePane();
              };
            }
          }

          const pathLine = detail.createDiv({
            cls: "bm-lk-ep-detail-path",
            text: [
              activeVf ? activeVf.path : activeMiss.path,
              activeVf?.size > 0 ? formatBytesText(activeVf.size) : "",
              activeMiss && !activeVf ? (activeMiss.status === "drive_offline" ? "所在磁盘未接入" : "原文件已丢失") : ""
            ]
              .filter(Boolean)
              .join(" · ")
          });
          pathLine.title = activeVf ? activeVf.path : activeMiss.path;

          // 同集多版本切换（吸收原「重复剧集」处理）
          if (activeVf && Array.isArray(activeVf.duplicates) && activeVf.duplicates.length > 0) {
            const dupBox = detail.createDiv();
            dupBox.style.cssText = "display:flex;flex-direction:column;gap:5px;padding-top:6px;border-top:1px dashed var(--bm7-line);";
            const dupHeadRow = dupBox.createDiv();
            dupHeadRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;";
            dupHeadRow.createDiv({
              attr: { style: "font-weight:650;" },
              text: `这一集找到了 ${activeVf.duplicates.length + 1} 份文件，点击切换默认播放版本：`
            });
            if (desktop) {
              const dupOrgBtn = dupHeadRow.createEl("button", {
                cls: "bm-lk-btn is-sm",
                attr: { type: "button" },
                text: "整理冗余旧版…"
              });
              dupOrgBtn.onclick = () => {
                openSafeMediaCleanupPreviewModal(this.plugin, [item], {
                  initialTab: "duplicates",
                  onCleaned: async () => {
                    await this.notifyVaultChanged();
                    this.renderRightAnimePane();
                  }
                });
              };
            }
            for (const cand of [activeVf, ...activeVf.duplicates]) {
              const isCur = indexSvc.normPathCompareKey(cand.path) === indexSvc.normPathCompareKey(activeVf.path);
              const dRow = dupBox.createDiv();
              dRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;";
              dRow.createSpan({
                attr: { style: "overflow-wrap:anywhere;flex:1 1 200px;" },
                text: `${isCur ? "● [当前默认] " : ""}${cand.name}${cand.size > 0 ? ` (${formatBytesText(cand.size)})` : ""}`
              });
              if (desktop && !isCur) {
                const useBtn = dRow.createEl("button", {
                  cls: "bm-lk-btn is-sm is-primary",
                  text: "设为默认"
                });
                useBtn.onclick = async () => {
                  await indexSvc.bindEpisodeFileToAnime(this.plugin, item, activeEp, cand.path);
                  await this.notifyVaultChanged();
                  this.renderRightAnimePane();
                };
              }
            }
          }
        }
      }

      // 特典 / OVA / OP·ED 区
      const extras = resolved?.extraFiles || [];
      if (extras.length > 0 || desktop) {
        const extZone = sec.createDiv("bm-lk-extras-zone");
        extZone.dataset.extrasDrop = "1";
        extZone.createSpan({
          attr: { style: "font-weight:650;color:var(--bm7-ink-2);" },
          text: extras.length > 0 ? `特典 / OVA (${extras.length})：` : "特典 / OVA：可将文件拖到这里绑定"
        });
        for (const ex of extras) {
          const exChip = extZone.createDiv("bm-lk-source-chip");
          exChip.createSpan({ cls: "bm-lk-source-tag", text: ex.extraKind || "特典" });
          const exTitle = exChip.createSpan({ cls: "bm-lk-source-path", text: ex.name, title: ex.path });
          exTitle.onclick = () => desktop && noteUtils.openLocalPathSafely(ex.path);
          if (desktop && ex.sourceKind === "extra_bind") {
            const delEx = exChip.createEl("button", {
              cls: "bm-lk-chip-mini-btn",
              title: "解除特典关联"
            });
            delEx.appendChild(v07Core.icon("close", 11));
            delEx.onclick = async (ev) => {
              ev.stopPropagation();
              await indexSvc.unbindExtraClipFromAnime(this.plugin, item, ex.path);
              await this.notifyVaultChanged();
              this.renderRightAnimePane();
            };
          }
        }
        if (desktop) {
          extZone.addEventListener("dragover", (ev) => {
            if (!this.isDragEventSupported(ev, { requireFiles: true })) return;
            ev.preventDefault();
            ev.stopPropagation();
            extZone.classList.add("is-drop-over");
          });
          extZone.addEventListener("dragleave", () => extZone.classList.remove("is-drop-over"));
          extZone.addEventListener("drop", async (ev) => {
            extZone.classList.remove("is-drop-over");
            const payload = this.extractDropPayload(ev);
            this.dragPayload = null;
            if (!payload) return;
            ev.preventDefault();
            ev.stopPropagation();
            await this.associateItemsWithAnime(item, payload.items, null, true);
          });
        }
      }
    }

    /* ============================== 模式二：智能扫描匹配 ============================== */

    renderScanView() {
      if (!this.bodyEl) return;
      v07Core.clear(this.bodyEl);
      const scanView = this.bodyEl.createDiv("bm-lk-scan-view");

      if (this.batchArchiveState) {
        this.renderBatchArchiveQueue(scanView);
        return;
      }

      const top = scanView.createDiv("bm-lk-scan-top");

      const dirsRow = top.createDiv("bm-lk-scan-dirs");
      dirsRow.createSpan({
        attr: { style: "font-weight:700;font-size:13px;margin-right:4px;" },
        text: "要扫描的本地目录："
      });
      for (const dir of this.scanDirs) {
        const chip = dirsRow.createDiv("bm-lk-source-chip");
        chip.appendChild(v07Core.icon("folder", 12));
        chip.createSpan({ cls: "bm-lk-source-path", text: dir, title: dir });
        const rm = chip.createEl("button", { cls: "bm-lk-chip-mini-btn", title: "移除" });
        rm.appendChild(v07Core.icon("close", 11));
        rm.onclick = () => {
          this.scanDirs = this.scanDirs.filter((d) => d !== dir);
          this.renderScanView();
        };
      }

      const addDirBtn = dirsRow.createEl("button", {
        cls: "bm-lk-btn is-sm",
        text: "+ 添加文件夹…"
      });
      addDirBtn.onclick = async () => {
        const picked = await pickNativeFolderOnDesktop({
          title: "添加要自动匹配的本地动画总目录",
          initialDir: this.currentDir
        });
        if (picked && !this.scanDirs.some((d) => indexSvc.normPathCompareKey(d) === indexSvc.normPathCompareKey(picked))) {
          this.scanDirs.push(picked);
          this.plugin.settings.localMediaBrowserState.lastScannedDirs = this.scanDirs.slice();
          await this.plugin.saveSettings?.();
          this.renderScanView();
        }
      };

      const actRow = top.createDiv("bm-lk-pane-tools");
      const startBtn = actRow.createEl("button", {
        cls: "bm-lk-btn is-primary",
        text: this.scanRunning ? "正在扫描…" : "开始扫描匹配"
      });
      startBtn.disabled = this.scanRunning || this.scanDirs.length === 0;
      startBtn.onclick = async () => {
        this.scanRunning = true;
        this.scanAbort = { aborted: false };
        this.scanProgressText = "正在读取本地文件夹结构…";
        this.renderScanView();

        this.plugin.settings.localMediaBrowserState.lastScannedDirs = this.scanDirs.slice();
        await this.plugin.saveSettings?.();

        const res = await indexSvc.scanLocalDirectoriesForSuggestions(
          this.plugin,
          this.scanDirs,
          this.allItems,
          {
            signal: this.scanAbort,
            onProgress: (p) => {
              this.scanProgressText = `已检查 ${p.scannedDirs} 个文件夹，发现 ${p.candidatesFound} 个动画候选项…`;
              if (this.scanStatusEl) this.scanStatusEl.textContent = this.scanProgressText;
            }
          }
        );

        this.scanRunning = false;
        this.scanResults = res;
        this.scanCheckedIds = new Set(
          (res.high || []).filter((r) => !r.alreadyLinked).map((r) => r.id)
        );
        this.unmatchedCheckedIds = new Set((res.unmatched || []).map((u) => u.id));
        this.scanProgressText = `扫描完成（共检查 ${res.scannedDirs} 个文件夹）`;
        this.renderScanView();
      };

      if (this.scanRunning) {
        const cancelBtn = actRow.createEl("button", {
          cls: "bm-lk-btn",
          text: "停止扫描"
        });
        cancelBtn.onclick = () => {
          if (this.scanAbort) this.scanAbort.aborted = true;
        };
      }

      this.scanStatusEl = actRow.createSpan({
        attr: { style: "font-size:12px;color:var(--bm7-ink-2);margin-left:6px;" },
        text: this.scanProgressText || "提示：不会移动或重命名你的任何本地文件，只会记住对应路径。"
      });

      const resultsEl = scanView.createDiv("bm-lk-scan-results");
      if (!this.scanResults) {
        resultsEl.createDiv({
          cls: "bm-lk-empty-drop",
          text: "在上方添加存放本地番剧的文件夹后，点击「开始扫描匹配」，插件会先把能识别的番剧和剧场版自动对齐好，认不准的再送入暂存区手动整理。"
        });
        return;
      }

      const { high = [], medium = [], unmatched = [] } = this.scanResults;

      const renderMatchGroup = (titleText, rows, isMedium) => {
        if (rows.length === 0) return;
        const grp = resultsEl.createDiv("bm-lk-scan-group");
        const gHead = grp.createDiv("bm-lk-scan-group-head");
        gHead.createSpan({ text: `${titleText} (${rows.length})` });

        const grpActs = gHead.createDiv("bm-lk-pane-tools");
        const selAllBtn = grpActs.createEl("button", {
          cls: "bm-lk-btn is-sm is-ghost",
          text: "全选本组"
        });
        selAllBtn.onclick = () => {
          for (const r of rows) {
            if (!r.alreadyLinked) this.scanCheckedIds.add(r.id);
          }
          this.renderScanView();
        };

        for (const r of rows) {
          const targetItem = this.scanCustomTargetById.get(r.id) || r.matchedItem;
          const rowEl = grp.createDiv("bm-lk-scan-row");
          const left = rowEl.createDiv("bm-lk-scan-left");
          const cb = left.createEl("input", { type: "checkbox" });
          cb.checked = this.scanCheckedIds.has(r.id);
          cb.disabled = r.alreadyLinked;
          cb.onchange = () => {
            if (cb.checked) this.scanCheckedIds.add(r.id);
            else this.scanCheckedIds.delete(r.id);
            this.updateScanFooterCount();
          };
          left.appendChild(v07Core.icon(r.kind === "folder" ? "folder" : "film", 15));
          const lText = left.createDiv("bm-lk-file-main");
          lText.createDiv({ cls: "bm-lk-file-name", text: r.name, title: r.path });
          lText.createDiv({
            cls: "bm-lk-file-sub",
            text: r.kind === "folder" ? `${r.videoCount} 个视频 · ${r.path}` : `${formatBytesText(r.size)} · ${r.path}`
          });

          const right = rowEl.createDiv("bm-lk-scan-right");
          right.appendChild(v07Core.icon("chevronRight", 14));
          right.createSpan({
            attr: { style: "font-weight:650;" },
            text: `《${targetItem?.name || "未指定"}》`
          });
          if (r.alreadyLinked) {
            right.createSpan({ cls: "bm-lk-stat-pill", text: "已关联" });
          } else {
            right.createSpan({
              cls: "bm-lk-ep-tag",
              text: isMedium ? `待确认 ${r.score}%` : `匹配 ${r.score}%`
            });
          }
          const changeBtn = right.createEl("button", {
            cls: "bm-lk-btn is-sm",
            text: "换一部"
          });
          changeBtn.onclick = () => {
            v07Core.popover(
              changeBtn,
              (popBox, close) => {
                const qInp = popBox.createEl("input", {
                  type: "text",
                  cls: "bm-lk-input",
                  placeholder: "搜索动画笔记…"
                });
                qInp.style.marginBottom = "6px";
                const list = popBox.createDiv();
                list.style.cssText = "max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;";
                const fill = () => {
                  v07Core.clear(list);
                  const kw = normalizeUnicodeNfc(qInp.value.trim()).toLowerCase();
                  const cands = kw
                    ? this.allItems.filter((it) => normalizeUnicodeNfc(`${it.name} ${it.japaneseName || ""}`).toLowerCase().includes(kw)).slice(0, 20)
                    : (r.alternatives && r.alternatives.length > 0 ? r.alternatives : this.allItems.slice(0, 12));
                  for (const cand of cands) {
                    const b = list.createEl("button", { cls: "bm7-menu-item", text: cand.name });
                    b.onclick = () => {
                      this.scanCustomTargetById.set(r.id, cand);
                      this.scanCheckedIds.add(r.id);
                      close();
                      this.renderScanView();
                    };
                  }
                };
                qInp.oninput = fill;
                fill();
              },
              { width: 260, alignRight: true, title: "选择目标动画" }
            );
          };
        }
      };

      renderMatchGroup("已精准匹配", high, false);
      renderMatchGroup("可能匹配 · 请确认", medium, true);

      if (unmatched.length > 0) {
        const unGrp = resultsEl.createDiv("bm-lk-scan-group");
        unGrp.dataset.lkGroup = "unmatched";
        const uHead = unGrp.createDiv("bm-lk-scan-group-head");
        const checkedUnmatchedCount = unmatched.filter((u) => this.unmatchedCheckedIds.has(u.id)).length;
        uHead.createSpan({ text: `未建档 / 未能自动识别 (${unmatched.length})` });

        const uActs = uHead.createDiv("bm-lk-pane-tools");
        const toggleAllUnBtn = uActs.createEl("button", {
          cls: "bm-lk-btn is-sm is-ghost",
          text: checkedUnmatchedCount === unmatched.length ? "取消全选" : "全选本组"
        });
        toggleAllUnBtn.onclick = () => {
          if (checkedUnmatchedCount === unmatched.length) {
            this.unmatchedCheckedIds.clear();
          } else {
            for (const u of unmatched) this.unmatchedCheckedIds.add(u.id);
          }
          this.renderScanView();
        };

        const batchArchiveBtn = uActs.createEl("button", {
          cls: "bm-lk-btn is-sm is-primary",
          text: `批量识别并新建动画笔记 (${checkedUnmatchedCount})`
        });
        batchArchiveBtn.dataset.lkAction = "batch-archive-start";
        batchArchiveBtn.disabled = checkedUnmatchedCount === 0;
        batchArchiveBtn.title = "清洗目录名并联网匹配 Bangumi 条目，核对预览后一键批量建档并原地绑定（绝不移动原视频）";
        batchArchiveBtn.onclick = () => {
          const picked = unmatched.filter((u) => this.unmatchedCheckedIds.has(u.id));
          if (picked.length > 0) {
            this.startBatchArchiveRecognition(picked);
          }
        };

        const sendAllBtn = uActs.createEl("button", {
          cls: "bm-lk-btn is-sm",
          text: "全部放入暂存区"
        });
        sendAllBtn.onclick = async () => {
          await indexSvc.addItemsToStagingPool(this.plugin, unmatched.map((u) => u.path));
          this.showSavedFlash();
          this.activeTab = "workbench";
          this.renderAll();
        };

        for (const u of unmatched.slice(0, 40)) {
          const rEl = unGrp.createDiv("bm-lk-scan-row");
          const left = rEl.createDiv("bm-lk-scan-left");
          const cb = left.createEl("input", { type: "checkbox" });
          cb.checked = this.unmatchedCheckedIds.has(u.id);
          cb.onchange = () => {
            if (cb.checked) this.unmatchedCheckedIds.add(u.id);
            else this.unmatchedCheckedIds.delete(u.id);
            const curCnt = unmatched.filter((x) => this.unmatchedCheckedIds.has(x.id)).length;
            batchArchiveBtn.disabled = curCnt === 0;
            batchArchiveBtn.textContent = `批量识别并新建动画笔记 (${curCnt})`;
          };
          left.appendChild(v07Core.icon(u.kind === "folder" ? "folder" : "film", 14));
          const lMain = left.createDiv("bm-lk-file-main");
          lMain.createDiv({ cls: "bm-lk-file-name", text: u.name, title: u.path });
          lMain.createDiv({
            cls: "bm-lk-file-sub",
            text: u.kind === "folder" ? `${u.videoCount || 1} 个视频 · ${u.path}` : `${formatBytesText(u.size)} · ${u.path}`
          });
          const addOneBtn = rEl.createEl("button", {
            cls: "bm-lk-btn is-sm",
            text: "+ 放入暂存区"
          });
          addOneBtn.onclick = async () => {
            await indexSvc.addItemsToStagingPool(this.plugin, [u.path]);
            addOneBtn.disabled = true;
            addOneBtn.textContent = "已放入";
          };
        }
        if (unmatched.length > 40) {
          unGrp.createDiv({
            attr: { style: "font-size:12px;color:var(--bm7-ink-3);" },
            text: `列表展示前 40 项，勾选全选将包含全部 ${unmatched.length} 项参与批量识别建档。`
          });
        }
      }

      if (high.length === 0 && medium.length === 0 && unmatched.length === 0) {
        resultsEl.createDiv({
          cls: "bm-lk-empty-drop",
          text: "所选文件夹下没有找到视频文件。"
        });
      }

      const footer = scanView.createDiv("bm-lk-scan-footer");
      this.scanFooterTextEl = footer.createSpan({
        attr: { style: "font-size:12.5px;color:var(--bm7-ink-2);" }
      });
      const applyBtn = footer.createEl("button", {
        cls: "bm-lk-btn is-primary",
        text: "关联已勾选项（不移动原文件）"
      });
      this.scanApplyBtnEl = applyBtn;
      this.updateScanFooterCount();

      applyBtn.onclick = async () => {
        const allRows = [...high, ...medium];
        const chosen = allRows.filter((r) => this.scanCheckedIds.has(r.id));
        if (chosen.length === 0) return;
        applyBtn.disabled = true;
        applyBtn.textContent = "正在写入关联…";
        for (const r of chosen) {
          const targetItem = this.scanCustomTargetById.get(r.id) || r.matchedItem;
          if (!targetItem) continue;
          if (r.kind === "folder") {
            await indexSvc.bindFolderToAnime(this.plugin, targetItem, r.path);
          } else {
            await indexSvc.bindLooseFilesToAnime(this.plugin, targetItem, [r.path]);
          }
          r.alreadyLinked = true;
          this.scanCheckedIds.delete(r.id);
        }
        await this.notifyVaultChanged();
        if (NoticeClass) {
          new NoticeClass(`已成功关联 ${chosen.length} 个本地视频/文件夹（原文件位置未做任何改动）`, 4200);
        }
        this.renderScanView();
      };
    }

    updateScanFooterCount() {
      const n = this.scanCheckedIds.size;
      if (this.scanFooterTextEl) {
        this.scanFooterTextEl.textContent = `已勾选 ${n} 项待关联`;
      }
      if (this.scanApplyBtnEl) {
        this.scanApplyBtnEl.disabled = n === 0;
        this.scanApplyBtnEl.textContent = `关联已选中的 ${n} 项（不移动原文件）`;
      }
    }

    /* ============================== 未建档目录 · 三态批量识别建档队列 ============================== */

    async startBatchArchiveRecognition(selectedRows) {
      const rows = (Array.isArray(selectedRows) ? selectedRows : []).filter(Boolean);
      if (rows.length === 0) return;

      const entries = rows.map((u) => {
        const cleaned = indexSvc.extractCleanAnimeQueryFromFolderName(u.name);
        return {
          id: u.id,
          source: u,
          cleaned,
          queryText: cleaned.query || u.name,
          checked: true,
          mode: "bangumi", // bangumi | custom
          candidates: [],
          selectedIndex: 0,
          customTitle: cleaned.query || u.name,
          customEpisodes: Math.max(0, Number(u.videoCount) || 0),
          watchState: "", // "" 表示跟随批量默认
          lookupError: "",
          reSearching: false
        };
      });

      const state = {
        phase: "recognizing", // recognizing | preview | creating | done
        entries,
        defaultWatchState: "想看",
        progressDone: 0,
        progressTotal: entries.length,
        currentLabel: entries[0]?.queryText || "",
        abortFlag: { aborted: false },
        createdSummary: []
      };
      this.batchArchiveState = state;
      this.renderScanView();

      let cursor = 0;
      const concurrency = 2;
      const runOne = async (entry) => {
        const queries = [entry.cleaned.query, entry.cleaned.baseTitle, ...(entry.cleaned.altQueries || [])]
          .map((q) => String(q || "").trim())
          .filter((q, idx, arr) => q && arr.indexOf(q) === idx);
        let hits = [];
        for (const q of queries.slice(0, 3)) {
          if (state.abortFlag.aborted) break;
          try {
            const res = await bangumiApi.searchBangumi(q);
            if (Array.isArray(res) && res.length > 0) {
              hits = res.slice(0, 6);
              break;
            }
          } catch (err) {
            entry.lookupError = err?.message || "联网查询失败";
          }
        }
        entry.candidates = hits;
        entry.selectedIndex = 0;
        if (hits.length === 0) {
          entry.mode = "custom";
        }
      };

      const worker = async () => {
        while (cursor < entries.length && !state.abortFlag.aborted) {
          const entry = entries[cursor++];
          state.currentLabel = entry.queryText || entry.source.name;
          if (this.batchProgTextEl) {
            this.batchProgTextEl.textContent = `正在识别 (${state.progressDone}/${state.progressTotal})：${state.currentLabel}`;
          }
          await runOne(entry);
          state.progressDone++;
          if (this.batchProgFillEl) {
            const pct = Math.min(100, Math.round((state.progressDone / Math.max(1, state.progressTotal)) * 100));
            this.batchProgFillEl.style.width = `${pct}%`;
          }
          if (this.batchProgTextEl) {
            this.batchProgTextEl.textContent = `已识别 ${state.progressDone} / ${state.progressTotal} 项…`;
          }
          if (!state.abortFlag.aborted && cursor < entries.length) {
            await new Promise((r) => setTimeout(r, 140));
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()));
      if (!this.modalEl || !this.modalEl.isConnected || this.batchArchiveState !== state) return;
      state.phase = "preview";
      this.renderScanView();
    }

    async reSearchBatchEntry(entry, rawInput) {
      const q = String(rawInput || "").trim();
      if (!q || !entry) return;
      entry.reSearching = true;
      entry.lookupError = "";
      entry.queryText = q;
      this.renderScanView();

      try {
        const directIdMatch = q.match(/^(?:https?:\/\/(?:bgm\.tv|bangumi\.tv|chii\.in)\/subject\/)?(\d{1,8})\/?$/i);
        if (directIdMatch && directIdMatch[1]) {
          const subjectUrl = `https://bgm.tv/subject/${directIdMatch[1]}`;
          const detail = await bangumiApi.getAnimeDetail(subjectUrl);
          if (detail && (detail.CN || detail.JP)) {
            entry.candidates = [
              {
                title: detail.CN || detail.JP || `Subject ${directIdMatch[1]}`,
                description: [detail.JP && detail.JP !== detail.CN ? detail.JP : "", detail.date ? `${detail.date} 开播` : "", detail.rating ? `BGM ${detail.rating}` : ""]
                  .filter(Boolean)
                  .join(" / "),
                url: subjectUrl,
                _prefetchedDetail: detail
              }
            ];
            entry.selectedIndex = 0;
            entry.mode = "bangumi";
          } else {
            entry.lookupError = `未找到编号为 ${directIdMatch[1]} 的 Bangumi 动画条目`;
          }
        } else {
          const hits = await bangumiApi.searchBangumi(q);
          if (Array.isArray(hits) && hits.length > 0) {
            entry.candidates = hits.slice(0, 6);
            entry.selectedIndex = 0;
            entry.mode = "bangumi";
          } else {
            entry.lookupError = `未搜到「${q}」，可换词或切换为自定义建档`;
          }
        }
      } catch (err) {
        entry.lookupError = err?.message || "查询失败，请重试";
      } finally {
        entry.reSearching = false;
        if (this.modalEl && this.modalEl.isConnected) this.renderScanView();
      }
    }

    async commitBatchArchiveCreation() {
      const state = this.batchArchiveState;
      if (!state || state.phase !== "preview") return;
      const targets = state.entries.filter((e) => e.checked);
      if (targets.length === 0) return;

      state.phase = "creating";
      state.progressDone = 0;
      state.progressTotal = targets.length;
      state.createdSummary = [];
      state.currentLabel = "";
      this.renderScanView();

      const app = this.plugin.app;
      const settings = this.plugin.settings;
      const scoreOptions =
        typeof this.plugin.getScoreDisplayOptions === "function" ? this.plugin.getScoreDisplayOptions() : {};
      const todayStr = (() => {
        const d = new Date();
        return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
      })();

      for (const entry of targets) {
        const watchState = entry.watchState || state.defaultWatchState || "想看";
        const src = entry.source;
        const label =
          entry.mode === "bangumi" && entry.candidates[entry.selectedIndex]
            ? entry.candidates[entry.selectedIndex].title
            : entry.customTitle || src.name;
        state.currentLabel = label;
        if (this.batchProgTextEl) {
          this.batchProgTextEl.textContent = `正在建档并原地绑定 (${state.progressDone + 1}/${state.progressTotal})：《${label}》…`;
        }

        try {
          let noteInfo = null;
          let subjectId = "";

          if (entry.mode === "bangumi" && entry.candidates[entry.selectedIndex]) {
            const cand = entry.candidates[entry.selectedIndex];
            subjectId = bangumiApi.getSubjectId(cand.url) || "";
            const detail = cand._prefetchedDetail || (await bangumiApi.getAnimeDetail(cand.url));
            let localCover = "";
            if (subjectId && (detail?.cover || detail?.image)) {
              try {
                localCover = await noteManager.saveCoverLocally(
                  app,
                  settings.coverFolder,
                  subjectId,
                  detail.cover || detail.image || "",
                  detail.image || ""
                );
              } catch (_) {
                localCover = detail.cover || detail.image || "";
              }
            }
            const seasonInfo = noteManager.getSeasonInfo(detail?.date || "");
            noteInfo = Object.assign({}, detail, {
              CN: detail?.CN || cand.title || entry.customTitle || src.name,
              JP: detail?.JP || "",
              url: cand.url,
              netaba: bangumiApi.getNetabaUrl(cand.url),
              cover: localCover || detail?.cover || "",
              year: detail?.year || seasonInfo.year || "",
              season: detail?.season || seasonInfo.season || "未知季度",
              state: watchState,
              recordDate: todayStr,
              downloadPath: src.kind === "folder" ? src.path : ""
            });
          } else {
            const cleanTitle = String(entry.customTitle || entry.cleaned?.query || src.name).trim() || src.name;
            noteInfo = {
              isCustom: true,
              CN: cleanTitle,
              JP: "",
              date: "",
              year: "",
              season: "未知季度",
              catego: "其它",
              mediaType: entry.cleaned?.isMovie ? "剧场版" : "TV",
              episode: Math.max(0, Number(entry.customEpisodes) || Number(src.videoCount) || 0),
              AnimeMake: "未知",
              director: "未知",
              music: "未知",
              state: watchState,
              recordDate: todayStr,
              url: "",
              netaba: "",
              cover: "",
              downloadPath: src.kind === "folder" ? src.path : ""
            };
          }

          const initialWatchedEpisodes = computeInitialWatchedEpisodesForBatchArchive(
            watchState,
            noteInfo.episode,
            src.videoCount
          );

          const createRes = await noteManager.createAnimeNote(app, settings, noteInfo, {
            ...scoreOptions,
            watchedEpisodes: initialWatchedEpisodes,
            netabaEmbedEnabled: settings.netabaEmbedEnabled !== false,
            animeInfoCollapsedByDefault: Boolean(settings.animeInfoCollapsedByDefault)
          });

          const noteFile = createRes.file || app.vault.getAbstractFileByPath(createRes.filePath);
          const createdItem = {
            name: noteInfo.CN,
            japaneseName: noteInfo.JP || "",
            subjectId,
            file: noteFile,
            path: noteFile?.path || createRes.filePath,
            downloadPath: src.kind === "folder" ? src.path : "",
            state: watchState,
            watchedEpisodes: initialWatchedEpisodes,
            totalEpisodes: Number(noteInfo.episode) || 0
          };

          // 原地绑定：绝不移动或重命名磁盘上的任何视频文件
          if (src.kind === "folder") {
            await indexSvc.bindFolderToAnime(this.plugin, createdItem, src.path, { replacePrimary: true });
          } else {
            await indexSvc.bindLooseFilesToAnime(this.plugin, createdItem, [src.path]);
          }

          state.createdSummary.push({
            ok: true,
            created: Boolean(createRes.created),
            title: noteInfo.CN,
            filePath: createdItem.path,
            file: noteFile,
            sourcePath: src.path,
            mode: entry.mode
          });
        } catch (err) {
          state.createdSummary.push({
            ok: false,
            title: label,
            sourcePath: src.path,
            error: err?.message || "建档失败"
          });
        }

        state.progressDone++;
        if (this.batchProgFillEl) {
          const pct = Math.min(100, Math.round((state.progressDone / Math.max(1, state.progressTotal)) * 100));
          this.batchProgFillEl.style.width = `${pct}%`;
        }
      }

      const okCount = state.createdSummary.filter((s) => s.ok).length;
      if (okCount > 0) {
        setSamplePreviewActive(this.plugin, false);
        // 从扫描结果的 unmatched 中移除已建档项
        const doneSrcPaths = new Set(state.createdSummary.filter((s) => s.ok).map((s) => indexSvc.normPathCompareKey(s.sourcePath)));
        if (this.scanResults && Array.isArray(this.scanResults.unmatched)) {
          this.scanResults.unmatched = this.scanResults.unmatched.filter(
            (u) => !doneSrcPaths.has(indexSvc.normPathCompareKey(u.path))
          );
          this.unmatchedCheckedIds = new Set(this.scanResults.unmatched.map((u) => u.id));
        }
        if (typeof this.plugin.collectDashboardItems === "function") {
          const freshItems = await this.plugin.collectDashboardItems().catch(() => null);
          if (Array.isArray(freshItems)) {
            this.allItems = freshItems.filter((it) => it && !it.isSamplePreviewItem);
          }
        }
        await this.notifyVaultChanged();
      }

      state.phase = "done";
      if (this.modalEl && this.modalEl.isConnected) {
        this.renderScanView();
      }
    }

    renderBatchArchiveQueue(scanView) {
      const state = this.batchArchiveState;
      if (!state) return;

      const panel = scanView.createDiv("bm-lk-batch-panel");
      panel.dataset.lkBatchPhase = state.phase;

      // 阶段一：识别中
      if (state.phase === "recognizing") {
        const box = panel.createDiv("bm-lk-batch-progress-box");
        const titleEl = box.createDiv("bm-lk-batch-title");
        titleEl.appendChild(v07Core.icon("search", 16));
        titleEl.createSpan({ text: "正在为未建档目录匹配 Bangumi 条目…" });
        this.batchProgTextEl = box.createDiv({
          cls: "bm-lk-batch-sub",
          text: `正在识别 (${state.progressDone}/${state.progressTotal})：${state.currentLabel}`
        });
        const bar = box.createDiv("bm-lk-batch-bar");
        this.batchProgFillEl = bar.createDiv("bm-lk-batch-bar-fill");
        const pct = Math.min(100, Math.round((state.progressDone / Math.max(1, state.progressTotal)) * 100));
        this.batchProgFillEl.style.width = `${pct}%`;

        const actRow = box.createDiv("bm-lk-pane-tools");
        const stopBtn = actRow.createEl("button", {
          cls: "bm-lk-btn",
          text: "停止识别，直接核对已识别项"
        });
        stopBtn.onclick = () => {
          state.abortFlag.aborted = true;
        };
        return;
      }

      // 阶段二：待核对预览
      if (state.phase === "preview") {
        const checkedEntries = state.entries.filter((e) => e.checked);
        const bgmHits = checkedEntries.filter((e) => e.mode === "bangumi" && e.candidates.length > 0).length;
        const customCnt = checkedEntries.length - bgmHits;

        const head = panel.createDiv("bm-lk-batch-head");
        const titleWrap = head.createDiv("bm-lk-batch-title-wrap");
        const tLine = titleWrap.createDiv("bm-lk-batch-title");
        tLine.appendChild(v07Core.icon("sparkles", 15));
        tLine.createSpan({ text: `待核对入藏队列（已选 ${checkedEntries.length} / ${state.entries.length} 项）` });
        titleWrap.createDiv({
          cls: "bm-lk-batch-sub",
          text: `Bangumi 匹配 ${bgmHits} 项 · 自定义建档 ${customCnt} 项。建档后仅生成 Markdown 笔记并原地绑定路径，绝不移动或重命名任何本地视频。`
        });

        const ctrls = head.createDiv("bm-lk-batch-controls");
        ctrls.createSpan({
          attr: { style: "font-size:12px;color:var(--bm7-ink-2);" },
          text: "批量状态："
        });
        const batchStateSel = ctrls.createEl("select", { cls: "bm-lk-batch-select" });
        for (const st of ["想看", "在看", "已看"]) {
          const opt = batchStateSel.createEl("option", { value: st, text: st });
          if (st === state.defaultWatchState) opt.selected = true;
        }
        batchStateSel.onchange = () => {
          state.defaultWatchState = batchStateSel.value;
        };

        const backBtn = ctrls.createEl("button", {
          cls: "bm-lk-btn is-sm",
          text: "返回扫描结果"
        });
        backBtn.onclick = () => {
          this.batchArchiveState = null;
          this.renderScanView();
        };

        const commitBtn = ctrls.createEl("button", {
          cls: "bm-lk-btn is-sm is-primary",
          text: `一键建档并原地绑定 (${checkedEntries.length})`
        });
        commitBtn.dataset.lkAction = "batch-archive-commit";
        commitBtn.disabled = checkedEntries.length === 0;
        commitBtn.onclick = () => this.commitBatchArchiveCreation();

        const listEl = panel.createDiv("bm-lk-batch-list");
        for (const entry of state.entries) {
          const row = listEl.createDiv(`bm-lk-batch-row ${entry.checked ? "" : "is-unchecked"}`);

          // 左：本地文件夹/视频源信息
          const srcCol = row.createDiv("bm-lk-batch-src");
          const cb = srcCol.createEl("input", { type: "checkbox" });
          cb.checked = entry.checked;
          cb.onchange = () => {
            entry.checked = cb.checked;
            this.renderScanView();
          };
          srcCol.appendChild(v07Core.icon(entry.source.kind === "folder" ? "folder" : "film", 15));
          const srcMeta = srcCol.createDiv("bm-lk-file-main");
          srcMeta.createDiv({ cls: "bm-lk-file-name", text: entry.source.name, title: entry.source.path });
          srcMeta.createDiv({
            cls: "bm-lk-file-sub",
            text: `${entry.source.videoCount || 1} 个视频 · 识别词「${entry.cleaned.query || entry.source.name}」`
          });

          const arrowCol = row.createDiv("bm-lk-batch-arrow");
          arrowCol.appendChild(v07Core.icon("chevronRight", 15));

          // 右：Bangumi 候选预览 / 自定义建档
          const candCol = row.createDiv("bm-lk-batch-cand");
          const selectedCand =
            entry.mode === "bangumi" && entry.candidates.length > 0
              ? entry.candidates[entry.selectedIndex] || entry.candidates[0]
              : null;

          if (selectedCand) {
            const sid = bangumiApi.getSubjectId(selectedCand.url);
            const mainLine = candCol.createDiv("bm-lk-batch-cand-main");
            const covBox = mainLine.createDiv("bm-lk-batch-cover");
            if (sid) {
              const img = covBox.createEl("img", {
                attr: {
                  src: `https://api.bgm.tv/v0/subjects/${encodeURIComponent(sid)}/image?type=common`,
                  alt: selectedCand.title,
                  loading: "lazy"
                }
              });
              img.onerror = () => {
                covBox.empty();
                covBox.appendChild(v07Core.icon("film", 16));
              };
            } else {
              covBox.appendChild(v07Core.icon("film", 16));
            }
            const metaBox = mainLine.createDiv("bm-lk-batch-cand-meta");
            metaBox.createDiv({
              cls: "bm-lk-batch-cand-title",
              text: selectedCand.title
            });
            metaBox.createDiv({
              cls: "bm-lk-batch-cand-desc",
              text: [selectedCand.description || "", sid ? `BGM #${sid}` : ""].filter(Boolean).join(" · ")
            });
          } else {
            const customHead = candCol.createDiv("bm-lk-batch-tools");
            customHead.createSpan({ cls: "bm-lk-batch-custom-badge", text: "自定义动画建档" });
            customHead.createSpan({ cls: "bm-lk-batch-inline-label", text: "片名" });
            const titleInp = customHead.createEl("input", {
              type: "text",
              cls: "bm-lk-batch-search-inp",
              placeholder: "输入要写入笔记的动画名称…"
            });
            titleInp.value = entry.customTitle;
            titleInp.oninput = () => {
              entry.customTitle = titleInp.value.trim();
            };
          }

          if (entry.lookupError) {
            candCol.createDiv({
              attr: { style: "font-size:11.5px;color:var(--bm7-live);" },
              text: entry.lookupError
            });
          }

          // 行内纠偏工具：换候选 / 关键词或 ID 重搜 / 切自定义 / 单行观看状态
          const tools = candCol.createDiv("bm-lk-batch-tools");
          if (entry.mode === "bangumi" && entry.candidates.length > 1) {
            const pickCandBtn = tools.createEl("button", {
              cls: "bm-lk-btn is-sm",
              text: `更换候选 (${entry.candidates.length})`
            });
            pickCandBtn.onclick = () => {
              v07Core.popover(
                pickCandBtn,
                (popBox, close) => {
                  entry.candidates.forEach((c, idx) => {
                    const itemBtn = popBox.createEl("button", {
                      cls: "bm7-menu-item",
                      attr: { type: "button" }
                    });
                    if (idx === entry.selectedIndex) itemBtn.appendChild(v07Core.icon("check", 13));
                    const sp = itemBtn.createSpan({
                      text: `${c.title}${c.description ? `（${c.description.slice(0, 32)}）` : ""}`
                    });
                    void sp;
                    itemBtn.onclick = () => {
                      entry.selectedIndex = idx;
                      entry.mode = "bangumi";
                      close();
                      this.renderScanView();
                    };
                  });
                },
                { width: 320, alignRight: true, title: "选择对应的 Bangumi 条目" }
              );
            };
          }

          if (entry.mode === "custom") {
            tools.createSpan({ cls: "bm-lk-batch-inline-label", text: "搜词" });
          }
          const reInp = tools.createEl("input", {
            type: "text",
            cls: "bm-lk-batch-search-inp",
            placeholder: "改关键词或填 Bangumi ID 重搜…"
          });
          reInp.value = entry.queryText;
          reInp.onkeydown = (ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              this.reSearchBatchEntry(entry, reInp.value);
            }
          };

          const reBtn = tools.createEl("button", {
            cls: "bm-lk-btn is-sm",
            text: entry.reSearching ? "搜索中…" : "重搜"
          });
          reBtn.disabled = entry.reSearching;
          reBtn.onclick = () => this.reSearchBatchEntry(entry, reInp.value);

          const toggleCustomBtn = tools.createEl("button", {
            cls: "bm-lk-btn is-sm is-ghost",
            text: entry.mode === "custom" ? "用 Bangumi 匹配" : "改用自定义建档"
          });
          toggleCustomBtn.onclick = () => {
            if (entry.mode === "custom") {
              if (entry.candidates.length > 0) {
                entry.mode = "bangumi";
                this.renderScanView();
              } else {
                this.reSearchBatchEntry(entry, reInp.value || entry.customTitle);
              }
            } else {
              entry.mode = "custom";
              this.renderScanView();
            }
          };

          const rowStateSel = tools.createEl("select", { cls: "bm-lk-batch-select" });
          for (const optDef of [
            { v: "", l: `状态：${state.defaultWatchState}` },
            { v: "想看", l: "想看" },
            { v: "在看", l: "在看" },
            { v: "已看", l: "已看" }
          ]) {
            const opt = rowStateSel.createEl("option", { value: optDef.v, text: optDef.l });
            if (entry.watchState === optDef.v) opt.selected = true;
          }
          rowStateSel.onchange = () => {
            entry.watchState = rowStateSel.value;
          };
        }
        const footNote = panel.createDiv("bm-lk-batch-foot-note");
        footNote.createSpan({ text: `共 ${state.entries.length} 项待核对 · 支持逐条改词重搜、切自定义建档或调整观看状态` });
        footNote.createSpan({ text: "安全承诺：仅新建笔记并原地绑定，绝不移动或重命名磁盘原视频" });
        return;
      }

      // 阶段三 A：建档写入中
      if (state.phase === "creating") {
        const box = panel.createDiv("bm-lk-batch-progress-box");
        const titleEl = box.createDiv("bm-lk-batch-title");
        titleEl.appendChild(v07Core.icon("sparkles", 16));
        titleEl.createSpan({ text: "正在批量生成动画笔记并原地绑定本地路径…" });
        this.batchProgTextEl = box.createDiv({
          cls: "bm-lk-batch-sub",
          text: `正在处理 (${state.progressDone}/${state.progressTotal})：《${state.currentLabel}》`
        });
        const bar = box.createDiv("bm-lk-batch-bar");
        this.batchProgFillEl = bar.createDiv("bm-lk-batch-bar-fill");
        const pct = Math.min(100, Math.round((state.progressDone / Math.max(1, state.progressTotal)) * 100));
        this.batchProgFillEl.style.width = `${pct}%`;
        return;
      }

      // 阶段三 B：建档入馆完成
      const okRows = state.createdSummary.filter((s) => s.ok);
      const failRows = state.createdSummary.filter((s) => !s.ok);
      const head = panel.createDiv("bm-lk-batch-head");
      const titleWrap = head.createDiv("bm-lk-batch-title-wrap");
      const tLine = titleWrap.createDiv("bm-lk-batch-title");
      tLine.appendChild(v07Core.icon("check", 16));
      tLine.createSpan({ text: `建档入馆完成：成功 ${okRows.length} 部${failRows.length > 0 ? `，未完成 ${failRows.length} 部` : ""}` });
      titleWrap.createDiv({
        cls: "bm-lk-batch-sub",
        text: "已自动保存封面、生成笔记并原地绑定目录路径，你的硬盘原视频文件未发生任何移动或重命名。"
      });
      const doneCtrls = head.createDiv("bm-lk-batch-controls");
      const backBtn = doneCtrls.createEl("button", { cls: "bm-lk-btn is-sm", text: "返回扫描结果" });
      backBtn.onclick = () => {
        this.batchArchiveState = null;
        this.renderScanView();
      };
      const finishBtn = doneCtrls.createEl("button", { cls: "bm-lk-btn is-sm is-primary", text: "完成并关闭" });
      finishBtn.onclick = () => this.close();

      const doneList = panel.createDiv("bm-lk-batch-done-list");
      for (const s of state.createdSummary) {
        const itemRow = doneList.createDiv("bm-lk-batch-done-item");
        const left = itemRow.createDiv("bm-lk-file-main");
        left.createDiv({
          cls: "bm-lk-file-name",
          text: s.ok ? `《${s.title}》${s.created ? "" : "（已存在，已补绑本地目录）"}` : `《${s.title}》建档未完成：${s.error}`
        });
        left.createDiv({ cls: "bm-lk-file-sub", text: s.sourcePath });
        if (s.ok && s.file) {
          const openBtn = itemRow.createEl("button", { cls: "bm-lk-btn is-sm", text: "打开笔记" });
          openBtn.onclick = async () => {
            const leaf = this.plugin.app.workspace.getLeaf(false);
            await leaf.openFile(s.file);
            this.close();
          };
        }
      }
    }
  };
}

function computeInitialWatchedEpisodesForBatchArchive(watchState, totalEpisodes, videoCount) {
  if (String(watchState || "").trim() !== "已看") return 0;
  const total = Number(totalEpisodes);
  if (Number.isFinite(total) && total > 0) return Math.floor(total);
  const cnt = Number(videoCount);
  if (Number.isFinite(cnt) && cnt > 0) return Math.floor(cnt);
  return 0;
}

function openLocalMediaLinkerModal(plugin, items, options = {}) {
  const Cls = createLinkerModalClass();
  if (!Cls || !plugin?.app) return null;
  if (plugin._activeLocalMediaLinkerModal && typeof plugin._activeLocalMediaLinkerModal.close === "function") {
    try {
      plugin._activeLocalMediaLinkerModal.close();
    } catch (_) {}
  }
  const modal = new Cls(plugin.app, plugin, items, options);
  plugin._activeLocalMediaLinkerModal = modal;
  modal.open();
  return modal;
}

/* ============================== v0.9.11 护宝锁与安全回收站清理预览弹窗 ============================== */

const SAFE_CLEANUP_STYLE_ID = "bm11-safe-cleanup-modal-style";
const SHIELD_ICON_SVG =
  '<svg class="bm7-ico" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 5 6.3v5.4c0 4.5 3 8.1 7 9.3 4-1.2 7-4.8 7-9.3V6.3z"/><path d="m9.2 12.2 2 2 3.8-4"/></svg>';

const SAFE_CLEANUP_MODAL_CSS = String.raw`
.modal.bm11-clean-modal{
  width: min(920px, 95vw) !important;
  max-width: 95vw !important;
  height: min(84vh, 800px) !important;
  max-height: 88vh !important;
  padding: 0 !important;
  background: var(--bm7-surface) !important;
  color: var(--bm7-ink) !important;
  border: 1px solid var(--bm7-line) !important;
  border-radius: 18px !important;
  box-shadow: var(--bm7-shadow-lift) !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  --checkbox-color: var(--bm7-accent);
  --checkbox-color-hover: var(--bm7-accent);
  --checkbox-border-color: var(--bm7-line);
  accent-color: var(--bm7-accent);
}
.modal.bm11-clean-modal .modal-close-button{
  top: 14px !important;
  right: 14px !important;
  color: var(--bm7-ink-2) !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}
.modal.bm11-clean-modal .modal-content{
  padding: 0 !important;
  margin: 0 !important;
  flex: 1 1 auto !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
.bm11-clean-shell{
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bm7-bg, var(--bm7-surface));
  color: var(--bm7-ink);
  font-size: 13px;
}
.bm11-clean-head{
  padding: 16px 46px 13px 20px;
  border-bottom: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 0 0 auto;
}
.bm11-clean-head-row{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.bm11-clean-title{
  margin: 0;
  font-size: 16.5px;
  font-weight: 760;
  color: var(--bm7-ink);
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.bm11-clean-seg{
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bm7-seg-bg);
  border: 1px solid var(--bm7-line);
}
.modal.bm11-clean-modal button.bm11-clean-seg-btn{
  appearance: none !important;
  height: auto !important;
  min-height: 28px !important;
  padding: 4px 11px !important;
  border-radius: 7px !important;
  border: 1px solid transparent !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--bm7-ink-2) !important;
  font-size: 12.5px !important;
  font-weight: 600 !important;
  cursor: pointer !important;
  white-space: nowrap !important;
}
.modal.bm11-clean-modal button.bm11-clean-seg-btn.is-active{
  background: var(--bm7-seg-active-bg) !important;
  color: var(--bm7-seg-active-ink) !important;
  box-shadow: var(--bm7-seg-active-shadow) !important;
}
.bm11-clean-notice-bar{
  margin: 12px 20px 0;
  padding: 10px 13px;
  border-radius: 11px;
  border: 1px solid color-mix(in srgb, var(--bm7-gold) 44%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-gold) 10%, var(--bm7-surface));
  color: var(--bm7-ink);
  font-size: 12.5px;
  line-height: 1.5;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 0 0 auto;
}
.bm11-clean-notice-ico{
  color: var(--bm7-gold);
  flex: 0 0 auto;
  margin-top: 2px;
}
.bm11-clean-stats{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 20px 4px;
  font-size: 12.5px;
  color: var(--bm7-ink-2);
  flex: 0 0 auto;
}
.bm11-clean-stats-pills{
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.bm11-clean-pill{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 640;
  background: var(--bm7-surface-2);
  border: 1px solid var(--bm7-line);
  color: var(--bm7-ink-2);
  font-variant-numeric: tabular-nums;
}
.bm11-clean-pill.is-gold{
  background: color-mix(in srgb, var(--bm7-gold) 16%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-gold) 48%, var(--bm7-line));
  color: var(--bm7-gold);
}
.bm11-clean-pill.is-ok{
  background: color-mix(in srgb, var(--bm7-ok) 14%, var(--bm7-surface));
  border-color: color-mix(in srgb, var(--bm7-ok) 40%, var(--bm7-line));
  color: var(--bm7-ok);
}
.bm11-clean-body{
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 20px 16px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.bm11-clean-row{
  border-radius: 12px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  padding: 11px 13px;
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.bm11-clean-row.is-protected{
  border-color: color-mix(in srgb, var(--bm7-gold) 52%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-gold) 7%, var(--bm7-surface));
}
.bm11-clean-row-main{
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.bm11-clean-row-top{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-clean-row-name{
  font-size: 13.5px;
  font-weight: 700;
  color: var(--bm7-ink);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.bm11-clean-ep-tag{
  font-family: var(--font-monospace, monospace);
  font-size: 12px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 6px;
  background: var(--bm7-accent-soft);
  color: var(--bm7-accent);
}
.bm11-clean-size{
  font-family: var(--font-monospace, monospace);
  font-size: 12.5px;
  font-weight: 680;
  color: var(--bm7-ink-2);
  font-variant-numeric: tabular-nums;
}
.bm11-clean-path{
  font-size: 12px;
  color: var(--bm7-ink-2);
  overflow-wrap: anywhere;
}
.bm11-clean-shield-row{
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.bm11-shield-badge{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: color-mix(in srgb, var(--bm7-gold) 19%, var(--bm7-surface));
  border: 1px solid color-mix(in srgb, var(--bm7-gold) 55%, var(--bm7-line));
  color: var(--bm7-gold);
}
.bm11-clean-reason{
  font-size: 12px;
  color: var(--bm7-ink-2);
  line-height: 1.45;
}
.bm11-clean-dup-group{
  border-radius: 12px;
  border: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.bm11-clean-keep-box{
  padding: 8px 11px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--bm7-ok) 45%, var(--bm7-line));
  background: color-mix(in srgb, var(--bm7-ok) 10%, var(--bm7-surface));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.bm11-clean-footer{
  padding: 12px 20px;
  border-top: 1px solid var(--bm7-line);
  background: var(--bm7-surface);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex: 0 0 auto;
}
.modal.bm11-clean-modal button.bm11-cbtn{
  appearance: none !important;
  height: auto !important;
  min-height: 32px !important;
  padding: 5px 13px !important;
  border-radius: 9px !important;
  border: 1px solid var(--bm7-line) !important;
  background: var(--bm7-surface-2) !important;
  color: var(--bm7-ink) !important;
  box-shadow: none !important;
  font-size: 12.5px !important;
  font-weight: 650 !important;
  cursor: pointer !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 6px !important;
  white-space: nowrap !important;
}
.modal.bm11-clean-modal button.bm11-cbtn:hover:not(:disabled){
  background: var(--bm7-surface-3) !important;
}
.modal.bm11-clean-modal button.bm11-cbtn.is-primary{
  background: var(--bm7-accent) !important;
  border-color: var(--bm7-accent) !important;
  color: var(--bm7-accent-ink) !important;
}
.modal.bm11-clean-modal button.bm11-cbtn:disabled{
  opacity: .45 !important;
  cursor: not-allowed !important;
}
.bm11-clean-empty{
  margin: auto;
  padding: 36px 22px;
  text-align: center;
  color: var(--bm7-ink-2);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
`;

function injectSafeCleanupModalChrome(modalEl, plugin) {
  const ownerDoc = modalEl?.ownerDocument || (typeof document !== "undefined" ? document : null);
  if (ownerDoc && ownerDoc.head) {
    if (!ownerDoc.getElementById("bangumi-score-dashboard-style") && !ownerDoc.getElementById("bm7-base-tokens-modal")) {
      try {
        const baseCss = require("./v07-styles-base.js");
        if (typeof baseCss === "string" && baseCss) {
          const bSt = ownerDoc.createElement("style");
          bSt.id = "bm7-base-tokens-modal";
          bSt.textContent = baseCss;
          ownerDoc.head.appendChild(bSt);
        }
      } catch (_) {}
    }
    let st = ownerDoc.getElementById(SAFE_CLEANUP_STYLE_ID);
    if (!st) {
      st = ownerDoc.createElement("style");
      st.id = SAFE_CLEANUP_STYLE_ID;
      ownerDoc.head.appendChild(st);
    }
    if (st.textContent !== SAFE_CLEANUP_MODAL_CSS) {
      st.textContent = SAFE_CLEANUP_MODAL_CSS;
    }
  }
  const appearance = normalizeAppearance(plugin?.settings?.archiveAppearance);
  if (modalEl) {
    modalEl.classList.add("bm7-root", "bm11-clean-modal");
    modalEl.setAttribute("data-bm7-theme", appearance.theme || "follow");
    modalEl.setAttribute("data-bm7-motion", appearance.motion ? "on" : "off");
    modalEl.setAttribute("data-bm7-motion-tier", appearance.motionLevel || "off");
  }
}

function openSafeMediaCleanupPreviewModal(plugin, itemsInput, opts = {}) {
  const ModalClass = globalThis.__BangumiManagerModal || obsidianMod?.Modal;
  const NoticeClass = globalThis.__BangumiManagerNotice || obsidianMod?.Notice;
  if (!ModalClass || !plugin) return null;

  class SafeMediaCleanupPreviewModal extends ModalClass {
    constructor(app) {
      super(app);
      this.plugin = plugin;
      this.items = Array.isArray(itemsInput) ? itemsInput : itemsInput ? [itemsInput] : [];
      this.opts = opts;
      this.activeTab = opts.initialTab === "duplicates" ? "duplicates" : "watched";
      this.watchedPlan = null;
      this.duplicateGroups = [];
      this.selectedWatchedIds = new Set();
      this.selectedDupPaths = new Set();
      this.executing = false;
    }

    onOpen() {
      injectSafeCleanupModalChrome(this.modalEl, this.plugin);
      this.contentEl.empty();
      this.shell = this.contentEl.createDiv("bm11-clean-shell");
      this.computePlans();
      this.render();
    }

    onClose() {
      this.contentEl.empty();
    }

    computePlans() {
      this.watchedPlan =
        this.opts.mockWatchedPlan ||
        indexSvc.buildWatchedEpisodesCleanupPlan(this.plugin, this.items);

      this.selectedWatchedIds.clear();
      for (const ent of this.watchedPlan.entries || []) {
        if (ent.defaultSelected) {
          this.selectedWatchedIds.add(ent.id);
        }
      }

      if (this.opts.mockDuplicatePlan) {
        this.duplicateGroups = this.opts.mockDuplicatePlan.groups || [];
      } else {
        this.duplicateGroups = [];
        for (const it of this.items) {
          const dp = indexSvc.buildDuplicateVersionCleanupPlan(this.plugin, it);
          if (dp && Array.isArray(dp.groups) && dp.groups.length > 0) {
            this.duplicateGroups.push(...dp.groups);
          }
        }
      }
      this.selectedDupPaths.clear();
      for (const grp of this.duplicateGroups) {
        for (const rf of grp.redundantFiles || []) {
          this.selectedDupPaths.add(rf.filePath);
        }
      }
    }

    getSelectedBytes() {
      if (this.activeTab === "watched") {
        let sum = 0;
        let cnt = 0;
        for (const ent of this.watchedPlan?.entries || []) {
          if (this.selectedWatchedIds.has(ent.id)) {
            sum += Number(ent.size) || 0;
            cnt += 1;
          }
        }
        return { bytes: sum, count: cnt };
      }
      let sum = 0;
      let cnt = 0;
      for (const grp of this.duplicateGroups) {
        for (const rf of grp.redundantFiles || []) {
          if (this.selectedDupPaths.has(rf.filePath)) {
            sum += Number(rf.size) || 0;
            cnt += 1;
          }
        }
      }
      return { bytes: sum, count: cnt };
    }

    async executeCleanup() {
      if (this.executing) return;
      const tasks = [];
      if (this.activeTab === "watched") {
        for (const ent of this.watchedPlan?.entries || []) {
          if (!this.selectedWatchedIds.has(ent.id)) continue;
          tasks.push({
            item: ent.item,
            episode: ent.episode,
            filePath: ent.filePath,
            size: ent.size
          });
        }
      } else {
        for (const grp of this.duplicateGroups) {
          for (const rf of grp.redundantFiles || []) {
            if (!this.selectedDupPaths.has(rf.filePath)) continue;
            tasks.push({
              item: grp.item,
              episode: grp.episode,
              filePath: rf.filePath,
              size: rf.size,
              replaceWithPath: grp.keepFile?.filePath || ""
            });
          }
        }
      }
      if (tasks.length === 0) return;

      this.executing = true;
      this.render();
      try {
        const res = await indexSvc.executeSafeMediaTrashPlan(this.plugin, tasks, {
          trashItemFn: this.opts.trashItemFn
        });
        if (NoticeClass) {
          const msgParts = [];
          if (res.trashed.length > 0) {
            msgParts.push(`已将 ${res.trashed.length} 个视频移入系统回收站（释放 ${formatBytesText(res.reclaimedBytes)}）`);
          }
          if (res.voiceMigratedCount > 0) {
            msgParts.push(`自动迁移 ${res.voiceMigratedCount} 条音声卡片原片引用至保留新版`);
          }
          if (res.blocked.length > 0) {
            msgParts.push(`已安全拦截 ${res.blocked.length} 项：${res.blocked[0].error}`);
          }
          new NoticeClass(msgParts.join("；") || "未执行任何文件移出", 5500);
        }
        if (typeof this.opts.onCleaned === "function") {
          await this.opts.onCleaned(res);
        }
        if (res.trashed.length > 0 && res.blocked.length === 0) {
          this.close();
        } else {
          this.computePlans();
          this.render();
        }
      } finally {
        this.executing = false;
        if (this.shell && this.shell.isConnected) this.render();
      }
    }

    render() {
      if (!this.shell) return;
      v07Core.clear(this.shell);
      const sel = this.getSelectedBytes();
      const dupTotal = this.duplicateGroups.reduce((s, g) => s + (g.redundantFiles?.length || 0), 0);

      // 顶栏
      const head = this.shell.createDiv("bm11-clean-head");
      const hRow = head.createDiv("bm11-clean-head-row");
      const title = hRow.createEl("h2", { cls: "bm11-clean-title" });
      title.appendChild(v07Core.svgEl(SHIELD_ICON_SVG));
      title.createSpan({ text: "护宝锁 · 本地视频空间安全整理" });

      const seg = hRow.createDiv("bm11-clean-seg");
      const wTab = seg.createEl("button", {
        cls: `bm11-clean-seg-btn ${this.activeTab === "watched" ? "is-active" : ""}`,
        attr: { type: "button" },
        text: `清理已看剧集 (${this.watchedPlan?.entries?.length || 0})`
      });
      wTab.onclick = () => {
        this.activeTab = "watched";
        this.render();
      };
      const dTab = seg.createEl("button", {
        cls: `bm11-clean-seg-btn ${this.activeTab === "duplicates" ? "is-active" : ""}`,
        attr: { type: "button" },
        text: `整理同集多版本 v2 (${dupTotal})`
      });
      dTab.onclick = () => {
        this.activeTab = "duplicates";
        this.render();
      };

      // 安全承诺提示条
      const noticeBar = this.shell.createDiv("bm11-clean-notice-bar");
      const nIco = noticeBar.createSpan({ cls: "bm11-clean-notice-ico" });
      nIco.appendChild(v07Core.svgEl(SHIELD_ICON_SVG));
      noticeBar.createSpan({
        text:
          this.activeTab === "watched"
            ? "所有清理仅移入系统回收站（支持随时还原，绝不永久静默删除）。带有时间码手札锚点、音声源片引用或未看完断点的剧集已由「护宝锁」默认取消勾选保护。"
            : "每集自动优选 v2 修正版与更高规格文件保留；移出冗余旧版至回收站前，会自动把「音声典藏」中引用旧版的源片路径无缝迁移至新版。"
      });

      // 汇总统计条
      const statsBar = this.shell.createDiv("bm11-clean-stats");
      const pills = statsBar.createDiv("bm11-clean-stats-pills");
      if (this.activeTab === "watched") {
        pills.createSpan({
          cls: "bm11-clean-pill",
          text: `已看剧集共 ${this.watchedPlan?.entries?.length || 0} 个`
        });
        const pLock = pills.createSpan({ cls: "bm11-clean-pill is-gold" });
        pLock.appendChild(v07Core.svgEl(SHIELD_ICON_SVG));
        pLock.createSpan({ text: `护宝锁保护 ${this.watchedPlan?.protectedCount || 0} 集` });
        pills.createSpan({
          cls: "bm11-clean-pill is-ok",
          text: `已选 ${sel.count} 集 · 预计释放 ${formatBytesText(sel.bytes)}`
        });

        const quickActs = statsBar.createDiv({ attr: { style: "display:flex;gap:6px;" } });
        const selSafeBtn = quickActs.createEl("button", {
          cls: "bm11-cbtn",
          attr: { type: "button" },
          text: "仅勾选非保护项"
        });
        selSafeBtn.onclick = () => {
          this.selectedWatchedIds.clear();
          for (const e of this.watchedPlan?.entries || []) {
            if (!e.safety.protected) this.selectedWatchedIds.add(e.id);
          }
          this.render();
        };
        const clearSelBtn = quickActs.createEl("button", {
          cls: "bm11-cbtn",
          attr: { type: "button" },
          text: "取消全选"
        });
        clearSelBtn.onclick = () => {
          this.selectedWatchedIds.clear();
          this.render();
        };
      } else {
        pills.createSpan({
          cls: "bm11-clean-pill",
          text: `同集多版本共 ${this.duplicateGroups.length} 集`
        });
        pills.createSpan({
          cls: "bm11-clean-pill is-ok",
          text: `待移出旧版 ${sel.count} 个 · 预计释放 ${formatBytesText(sel.bytes)}`
        });
      }

      // 主体清单
      const body = this.shell.createDiv("bm11-clean-body");
      if (this.activeTab === "watched") {
        const list = this.watchedPlan?.entries || [];
        if (list.length === 0) {
          const empty = body.createDiv("bm11-clean-empty");
          empty.appendChild(v07Core.icon("check", 24));
          empty.createDiv({ attr: { style: "font-weight:700;color:var(--bm7-ink);" }, text: "当前没有已看完的本地剧集需要清理" });
          empty.createDiv({ text: "当已看集数对应的本地正片仍在硬盘上时，会在此按护宝锁规则分类列出。" });
        } else {
          for (const ent of list) {
            const isChecked = this.selectedWatchedIds.has(ent.id);
            const isProt = Boolean(ent.safety?.protected);
            const row = body.createDiv(`bm11-clean-row ${isProt ? "is-protected" : ""}`);
            const chk = row.createEl("input", { type: "checkbox" });
            chk.checked = isChecked;
            chk.style.marginTop = "3px";
            chk.onchange = () => {
              if (chk.checked) this.selectedWatchedIds.add(ent.id);
              else this.selectedWatchedIds.delete(ent.id);
              this.render();
            };

            const main = row.createDiv("bm11-clean-row-main");
            const top = main.createDiv("bm11-clean-row-top");
            const nameWrap = top.createDiv("bm11-clean-row-name");
            nameWrap.createSpan({ text: `《${ent.animeName}》` });
            nameWrap.createSpan({ cls: "bm11-clean-ep-tag", text: `EP${String(ent.episode).padStart(2, "0")}` });
            if (ent.version > 1) {
              nameWrap.createSpan({ cls: "bm11-clean-pill", text: `v${ent.version}` });
            }
            top.createSpan({ cls: "bm11-clean-size", text: formatBytesText(ent.size) });

            main.createDiv({ cls: "bm11-clean-path", text: ent.fileName, title: ent.filePath });

            if (isProt) {
              const sRow = main.createDiv("bm11-clean-shield-row");
              for (const bText of ent.safety.lockBadges || []) {
                const badge = sRow.createSpan({ cls: "bm11-shield-badge" });
                badge.appendChild(v07Core.svgEl(SHIELD_ICON_SVG));
                badge.createSpan({ text: bText });
              }
              if (isChecked) {
                sRow.createSpan({
                  cls: "bm11-clean-pill",
                  attr: { style: "color:var(--bm7-live);border-color:var(--bm7-live);" },
                  text: "已手动解锁（将移入回收站）"
                });
              }
              if (ent.safety.reasons?.length > 0) {
                main.createDiv({ cls: "bm11-clean-reason", text: ent.safety.reasons.join("；") });
              }
            }
          }
        }
      } else {
        if (this.duplicateGroups.length === 0) {
          const empty = body.createDiv("bm11-clean-empty");
          empty.appendChild(v07Core.icon("check", 24));
          empty.createDiv({ attr: { style: "font-weight:700;color:var(--bm7-ink);" }, text: "当前没有同集多版本冗余文件" });
          empty.createDiv({ text: "当同一集同时存在 v1 与 v2 修正版或不同分辨率版本时，将在此对比展示优选保留方案。" });
        } else {
          for (const grp of this.duplicateGroups) {
            const box = body.createDiv("bm11-clean-dup-group");
            const gTitle = box.createDiv({ attr: { style: "display:flex;align-items:center;gap:8px;font-weight:720;" } });
            gTitle.createSpan({ text: `《${grp.item?.name || "动画"}》` });
            gTitle.createSpan({ cls: "bm11-clean-ep-tag", text: `EP${String(grp.episode).padStart(2, "0")}` });

            const keepBox = box.createDiv("bm11-clean-keep-box");
            const kLeft = keepBox.createDiv({ attr: { style: "min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;" } });
            kLeft.createSpan({ cls: "bm11-clean-pill is-ok", text: `保留优选主文件${grp.keepFile.version > 1 ? ` · v${grp.keepFile.version}` : ""}` });
            kLeft.createSpan({ attr: { style: "font-weight:650;overflow-wrap:anywhere;" }, text: grp.keepFile.fileName });
            keepBox.createSpan({ cls: "bm11-clean-size", text: formatBytesText(grp.keepFile.size) });

            for (const rf of grp.redundantFiles || []) {
              const rRow = box.createDiv("bm11-clean-row");
              const chk = rRow.createEl("input", { type: "checkbox" });
              chk.checked = this.selectedDupPaths.has(rf.filePath);
              chk.style.marginTop = "3px";
              chk.onchange = () => {
                if (chk.checked) this.selectedDupPaths.add(rf.filePath);
                else this.selectedDupPaths.delete(rf.filePath);
                this.render();
              };
              const rMain = rRow.createDiv("bm11-clean-row-main");
              const rTop = rMain.createDiv("bm11-clean-row-top");
              rTop.createSpan({ attr: { style: "font-weight:650;overflow-wrap:anywhere;" }, text: `待移入回收站旧版：${rf.fileName}` });
              rTop.createSpan({ cls: "bm11-clean-size", text: formatBytesText(rf.size) });
              if (rf.voiceRefCount > 0) {
                rMain.createDiv({
                  cls: "bm11-clean-reason",
                  attr: { style: "color:var(--bm7-accent);" },
                  text: `移出前将自动把「音声典藏」中 ${rf.voiceRefCount} 条语音卡片的源片路径无缝迁移至上方保留的新版文件。`
                });
              }
            }
          }
        }
      }

      // 底栏
      const footer = this.shell.createDiv("bm11-clean-footer");
      footer.createSpan({
        attr: { style: "font-size:12px;color:var(--bm7-ink-2);" },
        text: "若目标位于不支持回收站的网络盘，插件会自动拦截并提示，绝不静默永久删除。"
      });
      const fActs = footer.createDiv({ attr: { style: "display:flex;gap:8px;align-items:center;" } });
      const cancelBtn = fActs.createEl("button", { cls: "bm11-cbtn", attr: { type: "button" }, text: "取消" });
      cancelBtn.onclick = () => this.close();

      const goBtn = fActs.createEl("button", {
        cls: "bm11-cbtn is-primary",
        attr: { type: "button" }
      });
      goBtn.appendChild(v07Core.icon("trash", 14));
      goBtn.createSpan({
        text: this.executing
          ? "正在安全移入回收站…"
          : `移入系统回收站（释放 ${formatBytesText(sel.bytes)}）`
      });
      goBtn.disabled = this.executing || sel.count === 0;
      goBtn.onclick = () => this.executeCleanup();
    }
  }

  const modal = new SafeMediaCleanupPreviewModal(plugin.app);
  modal.open();
  return modal;
}

module.exports = {
  LOCAL_MEDIA_LINKER_CSS,
  LINKER_WATCH_FILTER_OPTIONS,
  LINKER_SORT_OPTIONS,
  parseSeasonSortRank,
  filterAndSortLinkerAnimeItems,
  computeInitialWatchedEpisodesForBatchArchive,
  openLocalMediaLinkerModal,
  openSafeMediaCleanupPreviewModal
};
