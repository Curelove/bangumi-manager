/**
 * v0.8 视觉层 · 番剧首屏（单屏收敛构图 + 三场景焦点舞台 + 暗室惊喜式统计画像抽屉）
 * ---------------------------------------------------------------
 * 宽屏（容器 ≥ 1080px）：
 *   ┌──────── 焦点舞台（继续看 · 刚下载 · 当季番） ────────┐┌─ 关注直播间 ─┐
 *   │ 破框封面 · 集数刻度 · 诚实主按钮 · 随手记一句 · 胶片轨 ││              │
 *   └──────────────────────────────────────────────────────┘├─ 看番动态 ──┤
 *   ┌────────────── 洛琪希的批注（仅手记主题） ────────────┐│  (时间线，   │
 *   └──────────────────────────────────────────────────────┘│   自身滚动)  │
 *   ┌── 随机看一集 ──┐┌──────── 看番节奏（含画像入口） ────┐│              │
 *   └────────────────┘└────────────────────────────────────┘│              │
 *   ┌──────────── 个人片单与智能筛选 ──────────────────────┐│              │
 *   └──────────────────────────────────────────────────────┘└──────────────┘
 */
const {
  h,
  clear,
  icon,
  coverEl,
  segmented,
  button,
  iconButton,
  toggleRow,
  popover,
  closeAllPopovers,
  panel,
  emptyState,
  applyAmbient,
  platformInfo,
  formatRelative,
  toDate,
  WEEKDAY_CN,
  motionTier,
  motionEnabled
} = require("./v07-core.js");
const { applyTheme, setGlowBackdrop } = require("./v07-themes.js");
const { renderRoxyHandbookCard } = require("./v07-roxy-art.js");
const { mountRoxyPanelRig, unwrapRoxyPanelSlot } = require("./v08-roxy-live-rig.js");
const { isMobileEnv } = require("./platform-env.js");
const { renderFeed, normalizeEvents } = require("./v07-history.js");
const { renderRandomPicker } = require("./v07-random-pick.js");
const { renderLiveRooms } = require("./v07-live-rooms.js");
const { renderLists, menuItem } = require("./v07-lists.js");
const {
  inkPageSwap,
  paperSlipSwap,
  scrollUnrollMorph,
  createPageJumpLink,
  renderWatchLensDeck
} = require("./v08-motion-and-lens.js");
const {
  createSectionChoreographer,
  animateCountBadge,
  triggerEpisodeStamp,
  animateQuipBarReveal
} = require("./v08-section-choreography.js");

function bgmScore(it) {
  const v = it.preciseScore ?? it.publicScore ?? it.bangumiScore;
  return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
}

function myScore(it) {
  const v = it.personalScore;
  return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
}

function epInfo(item, local) {
  const total = parseInt(item.totalEpisodes, 10) || 0;
  const watched = Number(item.watchedEpisodes) || 0;
  const localMax =
    local && Number(local.maxLocalEpisode)
      ? Number(local.maxLocalEpisode)
      : local && local.nextEpisodeFile
      ? watched + Math.max(1, Number(local.newCount) || 1)
      : 0;
  const next = total && watched >= total ? null : watched + 1;
  return { total, watched, localMax, next, hasLocalNext: Boolean(local && local.nextEpisodeFile) };
}

function normalizeSeasonMonth(rawSeason) {
  const s = String(rawSeason || "").trim();
  if (!s) return "";
  if (/10|秋/.test(s)) return "10";
  if (/0?7|夏/.test(s)) return "07";
  if (/0?4|春/.test(s)) return "04";
  if (/0?1|冬/.test(s)) return "01";
  return "";
}

function seasonDisplayLabel(year, sm) {
  const map = { "01": "1 月冬季档", "04": "4 月春季档", "07": "7 月夏季档", "10": "10 月秋季档" };
  if (!year) return "近期番季";
  return `${year} 年 ${map[sm] || (sm ? `${Number(sm)} 月档` : "番季")}`;
}

/** 集数刻度：已看实心 · 下一集描边微呼吸 · 本地已下载未看带绿点 · 支持点击选集与右键/长按换源 */
function episodeStrip(info, handlers = {}) {
  const { total, watched, localMax, next } = info;
  const hasClick = typeof handlers.onEpisodeClick === "function";
  const hasAlt = typeof handlers.onEpisodeAlt === "function";
  const interactive = hasClick || hasAlt;

  const bindEpisodeCell = (el, epNum) => {
    if (!interactive) return el;
    let lpTimer = null;
    let lpTriggered = false;
    let startX = 0;
    let startY = 0;

    el.addEventListener("click", (ev) => {
      if (lpTriggered) {
        lpTriggered = false;
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (hasClick) {
        ev.preventDefault();
        ev.stopPropagation();
        handlers.onEpisodeClick(epNum, ev);
      }
    });
    if (hasAlt) {
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        handlers.onEpisodeAlt(epNum, ev);
      });
      el.addEventListener("pointerdown", (ev) => {
        if (ev.pointerType !== "touch") return;
        lpTriggered = false;
        startX = ev.clientX || 0;
        startY = ev.clientY || 0;
        lpTimer = setTimeout(() => {
          lpTimer = null;
          lpTriggered = true;
          handlers.onEpisodeAlt(epNum, ev);
        }, 480);
      });
      const cancelLp = () => {
        if (lpTimer) {
          clearTimeout(lpTimer);
          lpTimer = null;
        }
      };
      el.addEventListener("pointerup", cancelLp);
      el.addEventListener("pointercancel", cancelLp);
      el.addEventListener("pointermove", (ev) => {
        if (!lpTimer) return;
        if (Math.abs((ev.clientX || 0) - startX) > 10 || Math.abs((ev.clientY || 0) - startY) > 10) {
          cancelLp();
        }
      });
    }
    return el;
  };

  if (total > 40) {
    const wrap = h("div.bm7-ep-bar", { attr: { role: "img", "aria-label": `已看 ${watched} / ${total} 集` } }, [
      h("span.bm7-ep-bar-local", { style: { width: `${Math.min(100, (localMax / total) * 100)}%` } }),
      h("span.bm7-ep-bar-fill", { style: { width: `${Math.min(100, (watched / total) * 100)}%` } })
    ]);
    for (let i = 5; i < total; i += 5) {
      wrap.appendChild(h("span.bm7-ep-bar-tick", { style: { left: `${(i / total) * 100}%` } }));
    }
    if (!interactive) return wrap;

    const pickerBtn = h(
      "button.bm11-ep-picker-btn",
      {
        attr: { type: "button", title: "按分段网格选择任意一集直接观看" },
        on: {
          click: (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            popover(
              pickerBtn,
              (box, close) => {
                const segSize = 50;
                const ranges = [];
                for (let s = 1; s <= total; s += segSize) {
                  const e = Math.min(total, s + segSize - 1);
                  ranges.push({ value: `${s}-${e}`, label: `${s}-${e}`, start: s, end: e });
                }
                const focusEp = next || watched || 1;
                let curRange = ranges.find((r) => focusEp >= r.start && focusEp <= r.end)?.value || ranges[0].value;
                const gridHost = h("div.bm11-ep-grid");
                const paintGrid = () => {
                  clear(gridHost);
                  const r = ranges.find((x) => x.value === curRange) || ranges[0];
                  for (let epNum = r.start; epNum <= r.end; epNum++) {
                    const cls = [
                      epNum <= watched ? "is-watched" : "",
                      epNum === next ? "is-next" : ""
                    ]
                      .filter(Boolean)
                      .join(" ");
                    const cell = h("button.bm11-ep-grid-cell", {
                      cls,
                      text: String(epNum),
                      title: `点击观看第 ${epNum} 集（右键选择观看方式）`,
                      attr: { type: "button", "data-ep": String(epNum) }
                    });
                    cell.addEventListener("click", (ce) => {
                      ce.preventDefault();
                      ce.stopPropagation();
                      close();
                      hasClick && handlers.onEpisodeClick(epNum, ce);
                    });
                    if (hasAlt) {
                      cell.addEventListener("contextmenu", (ce) => {
                        ce.preventDefault();
                        ce.stopPropagation();
                        close();
                        handlers.onEpisodeAlt(epNum, ce);
                      });
                    }
                    gridHost.appendChild(cell);
                  }
                };
                const wrapPop = h("div.bm11-ep-grid-pop");
                if (ranges.length > 1) {
                  wrapPop.appendChild(
                    segmented(
                      ranges,
                      curRange,
                      (val) => {
                        curRange = val;
                        paintGrid();
                      },
                      "is-small is-scroll"
                    )
                  );
                }
                wrapPop.appendChild(gridHost);
                paintGrid();
                box.appendChild(wrapPop);
              },
              { width: 320, title: "选集点播" }
            );
          }
        }
      },
      [h("span", { text: "选集" }), icon("chevronDown", 11)]
    );
    return h("div.bm7-ep-bar-row", [wrap, pickerBtn]);
  }

  const count = total || Math.max(watched + 3, localMax, 12);
  const strip = h("div.bm7-ep-strip", {
    attr: { role: interactive ? "group" : "img", "aria-label": total ? `已看 ${watched} / ${total} 集` : `已看 ${watched} 集` }
  });
  const tagName = interactive ? "button.bm7-ep" : "span.bm7-ep";
  for (let i = 1; i <= count; i++) {
    const cls = [
      i <= watched ? "is-watched" : "",
      i === next ? "is-next" : "",
      i > watched && i <= localMax ? "is-local" : ""
    ].join(" ");
    const statusHint = i <= watched ? " · 已看" : i <= localMax ? " · 本地已下载" : "";
    const cell = h(tagName, {
      cls,
      text: String(i),
      attr: interactive ? { type: "button", "data-ep": String(i) } : { "data-ep": String(i) },
      title: interactive ? `点击观看第 ${i} 集（右键选择观看方式）${statusHint}` : `第 ${i} 集${statusHint}`
    });
    bindEpisodeCell(cell, i);
    strip.appendChild(cell);
  }
  if (!total) strip.appendChild(h("span.bm7-ep.is-more", { text: "…", title: "总集数待定" }));
  return strip;
}

/* ============================== 暗室惊喜式 · 看番统计画像抽屉 ============================== */

function collectCleanTagsForInsights(item) {
  const raw = String((item && item.tags) || "");
  if (!raw) return [];
  const blacklist = /^(?:bangumi|\d{4}(?:年(?:\d{1,2}月)?)?|\d{1,2}月(?:新番)?|TV|TVA|OVA|OAD|WEB|剧场版|动画|日本|日本动画|未分类|未确定)$/i;
  const out = [];
  for (const tok of raw.split(/[,，;；/|\s#\[\]"']+/)) {
    const clean = tok.trim();
    if (!clean || clean.length > 14 || blacklist.test(clean)) continue;
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}

function openAnimeInsightsDrawer(hostRoot, ctx, initialTab = "personal") {
  closeAllPopovers();
  const docBody = document.body;
  docBody.querySelectorAll(":scope > .bm7-drawer").forEach((x) => {
    if (typeof x._bm7Close === "function") x._bm7Close(true);
    else x.remove();
  });

  const themeAttr =
    (hostRoot && hostRoot.getAttribute && hostRoot.getAttribute("data-bm7-theme")) ||
    (ctx && ctx.appearance && ctx.appearance.theme) ||
    "follow";
  const motionAttr =
    (hostRoot && hostRoot.getAttribute && hostRoot.getAttribute("data-bm7-motion")) ||
    (ctx && ctx.appearance && ctx.appearance.motion === false ? "off" : "on");
  const motionTierAttr =
    (hostRoot && hostRoot.getAttribute && hostRoot.getAttribute("data-bm7-motion-tier")) ||
    (motionAttr === "off" ? "off" : "full");
  const celFxAttr =
    (hostRoot && hostRoot.getAttribute && hostRoot.getAttribute("data-bm8-cel-fx")) ||
    (ctx && ctx.appearance && ctx.appearance.celFx) ||
    "prism";

  const drawer = h("div.bm7-root.bm7-drawer", {
    attr: {
      role: "dialog",
      "aria-label": "看番记录详情",
      "data-bm7-theme": themeAttr,
      "data-bm7-motion": motionAttr,
      "data-bm7-motion-tier": motionTierAttr,
      "data-bm8-cel-fx": celFxAttr
    }
  });
  const sheet = h("div.bm7-drawer-sheet");
  const close = (immediate = false) => {
    document.removeEventListener("keydown", onKey, true);
    if (immediate) {
      drawer.remove();
      return;
    }
    drawer.classList.add("is-leaving");
    setTimeout(() => drawer.remove(), 200);
  };
  drawer._bm7Close = close;
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  drawer.append(h("div.bm7-drawer-scrim", { on: { click: () => close(false) } }), sheet);
  sheet.appendChild(iconButton("close", "关闭统计抽屉", () => close(false), "bm7-drawer-close"));

  const body = h("div.bm7-drawer-body");
  sheet.appendChild(body);

  const rawDrawerItems = (Array.isArray(ctx && ctx.items) ? ctx.items : []).filter(Boolean);
  const realDrawerItems = rawDrawerItems.filter((it) => !it.isSamplePreviewItem);
  const items = realDrawerItems.length > 0 ? realDrawerItems : rawDrawerItems;
  const events = normalizeEvents(
    ctx && typeof ctx.getEvents === "function" ? ctx.getEvents() : (ctx && ctx.events) || []
  );
  const actions = (ctx && ctx.actions) || {};

  const jumpToCatalog = (query, statusFilter) => {
    close();
    if (typeof actions.openCatalog === "function") {
      actions.openCatalog(query, statusFilter);
    }
  };

  const state = { tab: initialTab === "works" ? "works" : "personal", selectedStateKey: "" };
  const wrap = h("div.bm7-ins");
  const contentBox = h("div.bm7-ins-content", { style: { display: "flex", flexDirection: "column", gap: "18px" } });

  const tabBar = segmented(
    [
      { value: "personal", label: "我的总览", icon: "user" },
      { value: "works", label: "全部筛选与分布", icon: "compass" }
    ],
    state.tab,
    (nextTab) => {
      if (nextTab === state.tab) return;
      const dir = nextTab === "works" ? 1 : -1;
      state.tab = nextTab;
      paperSlipSwap(contentBox, () => paintTab(), { dir });
    }
  );

  const posterBtn = actions.openCurationPoster
    ? button("生成分享长图", {
        icon: "image",
        variant: "primary",
        cls: "bm100-ins-poster-btn",
        title: "将本季、年度或高分作品生成为 6 款风格超清 PNG 分享长图",
        onClick: () => {
          close(false);
          actions.openCurationPoster();
        }
      })
    : null;
  if (posterBtn) posterBtn.dataset.stageAction = "open-curation-poster";

  wrap.append(
    h("header.bm7-ins-head", [
      h("div.bm7-ins-title-row", [
        h("h3.bm7-ins-title", { text: "看番记录详情" }),
        posterBtn
      ]),
      h("p.bm7-ins-sub", { text: "点击状态分段条可原地展开作品预览；带 ↗ 标记的筛选项将离开当前页，前往「全部番剧」查看结果。" }),
      tabBar
    ]),
    contentBox
  );
  body.appendChild(wrap);

  const paintPersonal = () => {
    const totalCount = items.length;
    const watchingCount = items.filter((x) => x.state === "在看").length;
    const completedCount = items.filter((x) => x.state === "已看").length;
    const plannedCount = items.filter((x) => x.state === "想看").length;
    const droppedCount = items.filter((x) => x.state === "抛弃").length;

    const watchedEps = items.reduce((s, x) => s + (Number(x.watchedEpisodes) || 0), 0);
    const hours = Math.round(watchedEps * 0.4 * 10) / 10;
    const completionRate = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

    const myScored = items.filter((x) => myScore(x) !== null);
    const myAvg = myScored.length
      ? myScored.reduce((s, x) => s + myScore(x), 0) / myScored.length
      : null;

    const bothScored = myScored.filter((x) => bgmScore(x) !== null);
    const avgDelta = bothScored.length
      ? bothScored.reduce((s, x) => s + (myScore(x) - bgmScore(x)), 0) / bothScored.length
      : null;

    const totalReviews = items.reduce((s, x) => s + (Array.isArray(x.reviews) ? x.reviews.length : 0), 0);
    const reviewedWorks = items.filter((x) => Array.isArray(x.reviews) && x.reviews.length > 0).length;

    // 活跃星期与时段
    const wdCounts = [0, 0, 0, 0, 0, 0, 0];
    const slotCounts = { 深夜: 0, 上午: 0, 下午: 0, 晚间: 0 };
    let timedCount = 0;
    for (const ev of events) {
      if (!ev._d) continue;
      wdCounts[ev._d.getDay()] += 1;
      const hr = ev._d.getHours();
      const mn = ev._d.getMinutes();
      if (hr !== 0 || mn !== 0) {
        timedCount += 1;
        if (hr < 6) slotCounts.深夜 += 1;
        else if (hr < 12) slotCounts.上午 += 1;
        else if (hr < 18) slotCounts.下午 += 1;
        else slotCounts.晚间 += 1;
      }
    }
    const bestWdIdx = wdCounts.indexOf(Math.max(...wdCounts));
    const bestSlot = Object.entries(slotCounts).sort((a, b) => b[1] - a[1])[0];

    const kpis = h("div.bm7-ins-kpis", [
      h("div.bm7-stat", [
        h("span.bm7-stat-label", { text: "累计观看" }),
        h("span.bm7-stat-value", { text: `${watchedEps} 集` }),
        h("span.bm7-stat-hint", { text: `折合约 ${hours} 小时` })
      ]),
      h("div.bm7-stat", [
        h("span.bm7-stat-label", { text: "完结率" }),
        h("span.bm7-stat-value", { text: `${completionRate}%` }),
        h("span.bm7-stat-hint", { text: `看完 ${completedCount} / 共 ${totalCount} 部` })
      ]),
      h("div.bm7-stat", [
        h("span.bm7-stat-label", { text: "我的均分" }),
        h("span.bm7-stat-value", { text: myAvg !== null ? myAvg.toFixed(2) : "—" }),
        h("span.bm7-stat-hint", {
          text:
            avgDelta !== null
              ? `较 Bangumi 均分 ${avgDelta >= 0 ? `+${avgDelta.toFixed(2)}` : avgDelta.toFixed(2)}`
              : `已打分 ${myScored.length} 部`
        })
      ]),
      h("div.bm7-stat", [
        h("span.bm7-stat-label", { text: "观片手札" }),
        h("span.bm7-stat-value", { text: `${totalReviews} 条` }),
        h("span.bm7-stat-hint", { text: `覆盖 ${reviewedWorks} 部作品` })
      ])
    ]);

    const stateDefs = [
      { key: "在看", label: "在看", count: watchingCount, color: "var(--bm7-accent)" },
      { key: "已看", label: "已看", count: completedCount, color: "var(--bm7-ok)" },
      { key: "想看", label: "想看", count: plannedCount, color: "var(--bm7-gold)" },
      { key: "抛弃", label: "搁置", count: droppedCount, color: "var(--bm7-ink-3)" }
    ];

    const statePreviewSlot = h("div.bm8-ins-state-slot");
    const renderStatePreview = () => {
      clear(statePreviewSlot);
      const curDef = stateDefs.find((d) => d.key === state.selectedStateKey);
      if (!curDef) return;
      const matched = items.filter((it) => it.state === curDef.key);
      statePreviewSlot.appendChild(
        h("div.bm8-inline-FocusTray", [
          h("div.bm8-inline-tray-head", [
            h("span.bm8-inline-tray-title", { text: `${curDef.label} · 共 ${matched.length} 部` }),
            h("button.bm8-inline-tray-close", {
              attr: { type: "button", title: "收起预览" },
              on: {
                click: () => {
                  state.selectedStateKey = "";
                  syncStateSelection();
                  scrollUnrollMorph(stateSec, () => renderStatePreview());
                }
              }
            }, [icon("close", 12)])
          ]),
          matched.length
            ? h(
                "div.bm8-inline-tray-chips",
                matched.slice(0, 8).map((it) =>
                  h("button.bm8-inline-work-chip", {
                    attr: { type: "button", title: `打开《${it.name}》笔记` },
                    text: `《${it.name}》`,
                    on: {
                      click: () => {
                        close();
                        actions.openNote && actions.openNote(it);
                      }
                    }
                  })
                )
              )
            : h("div.bm8-inline-tray-empty", { text: `当前没有「${curDef.label}」状态的作品。` }),
          h("div.bm8-inline-tray-foot", [
            createPageJumpLink(
              `前往全部番剧查看全部 ${curDef.count} 部`,
              () => jumpToCatalog("", curDef.key),
              { hint: `离开当前页并关闭抽屉，前往「全部番剧」筛选「${curDef.label}」` }
            )
          ])
        ])
      );
    };

    const toggleStatePreview = (key) => {
      state.selectedStateKey = state.selectedStateKey === key ? "" : key;
      syncStateSelection();
      scrollUnrollMorph(stateSec, () => renderStatePreview());
    };

    const stateSec = h("section.bm7-ins-sec", [
      h("div.bm7-ins-sec-head", [
        h("h4.bm7-ins-sec-title", { text: "收藏状态构成" }),
        h("span.bm7-ins-sec-hint", { text: "点击分段条或胶囊原地预览作品" })
      ]),
      totalCount > 0
        ? h(
            "div.bm7-ins-state-bar",
            stateDefs
              .filter((s) => s.count > 0)
              .map((s) =>
                h("button.bm7-ins-state-seg.is-interactive", {
                  attr: { type: "button", title: `${s.label} ${s.count} 部（点击展开作品预览）` },
                  dataset: { stateKey: s.key },
                  style: { width: `${Math.max(4, (s.count / totalCount) * 100)}%`, background: s.color },
                  on: { click: () => toggleStatePreview(s.key) }
                })
              )
          )
        : null,
      h(
        "div.bm7-ins-state-pills",
        stateDefs.map((s) =>
          h(
            "button.bm7-ins-pill",
            {
              attr: { type: "button", title: `点击预览「${s.label}」作品` },
              dataset: { stateKey: s.key },
              on: { click: () => toggleStatePreview(s.key) }
            },
            [h("span", { text: s.label }), h("span.bm7-ins-pill-count", { text: `${s.count} 部` })]
          )
        )
      ),
      statePreviewSlot
    ]);

    function syncStateSelection() {
      stateSec.querySelectorAll("[data-state-key]").forEach((el) => {
        el.classList.toggle("is-selected", el.dataset.stateKey === state.selectedStateKey);
      });
    }
    syncStateSelection();
    renderStatePreview();

    const habitLine =
      events.length > 0
        ? `${WEEKDAY_CN[bestWdIdx]}记录最多${timedCount > 0 && bestSlot ? ` · 常在${bestSlot[0]}看番` : ""}`
        : "记录看番进度或手札后，会自动汇总常看时段";

    const topFavorites = [...myScored]
      .sort((a, b) => myScore(b) - myScore(a) || (bgmScore(b) || 0) - (bgmScore(a) || 0))
      .slice(0, 6);

    const favSec = h("section.bm7-ins-sec", [
      h("div.bm7-ins-sec-head", [
        h("h4.bm7-ins-sec-title", { text: "个人高分偏爱" }),
        h("span.bm7-ins-sec-hint", { text: habitLine })
      ]),
      topFavorites.length
        ? h(
            "div.bm7-ins-bars",
            topFavorites.map((it) => {
              const ms = myScore(it);
              const bs = bgmScore(it);
              const diff = bs !== null ? ms - bs : null;
              return h(
                "button.bm7-ins-row",
                {
                  attr: { type: "button", title: `打开《${it.name}》笔记` },
                  on: {
                    click: () => {
                      close();
                      actions.openNote && actions.openNote(it);
                    }
                  }
                },
                [
                  h("span.bm7-ins-row-name", { text: it.name }),
                  h("span.bm7-ins-row-track", [
                    h("span.bm7-ins-row-fill", { style: { width: `${Math.min(100, ms * 10)}%` } })
                  ]),
                  h("span.bm7-ins-row-val", {
                    text:
                      diff !== null && Math.abs(diff) >= 0.4
                        ? `${ms.toFixed(1)} (${diff > 0 ? "+" : ""}${diff.toFixed(1)})`
                        : `${ms.toFixed(1)} 分`
                  })
                ]
              );
            })
          )
        : emptyState("给看过的作品打分后，这里会列出你最偏爱的高分佳作。")
    ]);

    contentBox.append(kpis, stateSec, favSec);
  };

  const paintWorks = () => {
    // 1. 常看动画公司 Top 10
    const studioMap = new Map();
    for (const it of items) {
      const raw = String(it.studio || "").trim();
      if (!raw || raw === "未知" || raw === "未填写") continue;
      for (const part of raw.split(/[,，、/]+/)) {
        const name = part.trim();
        if (!name) continue;
        const rec = studioMap.get(name) || { name, count: 0, scoreSum: 0, scoreN: 0 };
        rec.count += 1;
        const sc = myScore(it) ?? bgmScore(it);
        if (sc !== null) {
          rec.scoreSum += sc;
          rec.scoreN += 1;
        }
        studioMap.set(name, rec);
      }
    }
    const topStudios = Array.from(studioMap.values())
      .sort((a, b) => b.count - a.count || b.scoreSum / Math.max(1, b.scoreN) - a.scoreSum / Math.max(1, a.scoreN))
      .slice(0, 8);
    const maxStudio = Math.max(1, ...(topStudios.map((s) => s.count)));

    const studioSec = h("section.bm7-ins-sec", [
      h("div.bm7-ins-sec-head", [
        h("h4.bm7-ins-sec-title", { text: "常看动画公司" }),
        h("span.bm7-ins-sec-hint", { text: "点击前往「全部番剧」按制作公司筛选 ↗" })
      ]),
      topStudios.length
        ? h(
            "div.bm7-ins-bars",
            topStudios.map((st) =>
              h(
                "button.bm7-ins-row",
                {
                  attr: { type: "button", title: `离开当前页，前往「全部番剧」筛选「${st.name}」制作的动画` },
                  on: { click: () => jumpToCatalog(st.name, "all") }
                },
                [
                  h("span.bm7-ins-row-name", { text: st.name }),
                  h("span.bm7-ins-row-track", [
                    h("span.bm7-ins-row-fill", { style: { width: `${Math.max(8, (st.count / maxStudio) * 100)}%` } })
                  ]),
                  h("span.bm7-ins-row-val", [
                    `${st.count} 部${st.scoreN ? ` · ★${(st.scoreSum / st.scoreN).toFixed(1)}` : ""} `,
                    icon("arrowUpRight", 11)
                  ])
                ]
              )
            )
          )
        : emptyState("笔记中包含动画制作公司信息后，会自动统计常看厂牌。")
    ]);

    // 2. 年份与档期分布
    const yearMap = new Map();
    const seasonCounts = { "01": 0, "04": 0, "07": 0, "10": 0 };
    for (const it of items) {
      const y = String(it.year || "").match(/\d{4}/);
      if (y) yearMap.set(y[0], (yearMap.get(y[0]) || 0) + 1);
      const sm = normalizeSeasonMonth(it.season);
      if (sm && seasonCounts[sm] !== undefined) seasonCounts[sm] += 1;
    }
    const topYears = Array.from(yearMap.entries())
      .sort((a, b) => b[1] - a[1] || Number(b[0]) - Number(a[0]))
      .slice(0, 7);
    const maxYear = Math.max(1, ...topYears.map((x) => x[1]));

    const yearSec = h("section.bm7-ins-sec", [
      h("div.bm7-ins-sec-head", [
        h("h4.bm7-ins-sec-title", { text: "开播年份与季度档期" }),
        h("span.bm7-ins-sec-hint", { text: "点击前往「全部番剧」筛选对应档期 ↗" })
      ]),
      h("div.bm7-ins-state-pills", [
        ...[
          { sm: "01", label: "1月冬季档", q: "1月" },
          { sm: "04", label: "4月春季档", q: "4月" },
          { sm: "07", label: "7月夏季档", q: "7月" },
          { sm: "10", label: "10月秋季档", q: "10月" }
        ].map((sd) =>
          h(
            "button.bm7-ins-pill",
            {
              attr: { type: "button", title: `离开当前页，前往「全部番剧」筛选「${sd.label}」` },
              on: { click: () => jumpToCatalog(sd.q, "all") }
            },
            [
              h("span", { text: sd.label }),
              h("span.bm7-ins-pill-count", { text: `${seasonCounts[sd.sm]} 部` }),
              icon("arrowUpRight", 11)
            ]
          )
        )
      ]),
      topYears.length
        ? h(
            "div.bm7-ins-bars",
            topYears.map(([yr, cnt]) =>
              h(
                "button.bm7-ins-row",
                {
                  attr: { type: "button", title: `离开当前页，前往「全部番剧」筛选 ${yr} 年开播的动画` },
                  on: { click: () => jumpToCatalog(yr, "all") }
                },
                [
                  h("span.bm7-ins-row-name", { text: `${yr} 年` }),
                  h("span.bm7-ins-row-track", [
                    h("span.bm7-ins-row-fill", { style: { width: `${Math.max(8, (cnt / maxYear) * 100)}%` } })
                  ]),
                  h("span.bm7-ins-row-val", [`${cnt} 部 `, icon("arrowUpRight", 11)])
                ]
              )
            )
          )
        : null
    ]);

    // 3. 载体与改编来源 + 高频题材标签云
    const tagMap = new Map();
    const adaptCounts = { 原创: 0, 漫改: 0, 轻改: 0, 游戏改: 0 };
    const formatCounts = new Map();
    for (const it of items) {
      const fmt = String(it.animeType || "").trim();
      if (fmt && fmt !== "未知") formatCounts.set(fmt, (formatCounts.get(fmt) || 0) + 1);
      const tlist = collectCleanTagsForInsights(it);
      const joined = tlist.join(" ");
      if (/原创/.test(joined)) adaptCounts.原创 += 1;
      if (/漫改|漫画改/.test(joined)) adaptCounts.漫改 += 1;
      if (/轻改|轻小说改|小说改/.test(joined)) adaptCounts.轻改 += 1;
      if (/游戏改|GAL改/i.test(joined)) adaptCounts.游戏改 += 1;
      for (const tg of tlist) {
        if (/^(?:原创|漫改|漫画改|轻改|轻小说改|小说改|游戏改|GAL改)$/i.test(tg)) continue;
        tagMap.set(tg, (tagMap.get(tg) || 0) + 1);
      }
    }
    const topTags = Array.from(tagMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24);

    const metaPills = [
      ...Array.from(formatCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => ({ label: k, count: v, query: k })),
      ...Object.entries(adaptCounts)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => ({ label: k, count: v, query: k }))
    ];

    const tagSec = h("section.bm7-ins-sec", [
      h("div.bm7-ins-sec-head", [
        h("h4.bm7-ins-sec-title", { text: "题材标签与改编类型" }),
        h("span.bm7-ins-sec-hint", { text: "点击任意标签前往「全部番剧」筛选 ↗" })
      ]),
      metaPills.length
        ? h(
            "div.bm7-ins-state-pills",
            metaPills.map((mp) =>
              h(
                "button.bm7-ins-pill",
                {
                  attr: { type: "button", title: `离开当前页，前往「全部番剧」筛选「${mp.label}」` },
                  on: { click: () => jumpToCatalog(mp.query, "all") }
                },
                [
                  h("span", { text: mp.label }),
                  h("span.bm7-ins-pill-count", { text: String(mp.count) }),
                  icon("arrowUpRight", 11)
                ]
              )
            )
          )
        : null,
      topTags.length
        ? h(
            "div.bm7-ins-tags",
            topTags.map(([tg, cnt]) =>
              h(
                "button.bm7-ins-pill",
                {
                  attr: { type: "button", title: `离开当前页，前往「全部番剧」筛选带有「${tg}」标签的作品` },
                  on: { click: () => jumpToCatalog(tg, "all") }
                },
                [
                  h("span", { text: tg }),
                  h("span.bm7-ins-pill-count", { text: String(cnt) }),
                  icon("arrowUpRight", 11)
                ]
              )
            )
          )
        : emptyState("同步 Bangumi 标签后，这里会生成可点击筛选的题材标签云。")
    ]);

    contentBox.append(studioSec, yearSec, tagSec);
  };

  const paintTab = () => {
    clear(contentBox);
    if (state.tab === "works") paintWorks();
    else paintPersonal();
  };
  paintTab();

  docBody.appendChild(drawer);
  document.addEventListener("keydown", onKey, true);
  return { close };
}

/* ============================== 番剧首屏主渲染 ============================== */

function renderAnimeStage(host, ctx) {
  clear(host);
  const { desktop } = platformInfo();
  let items = Array.isArray(ctx.items) ? ctx.items : [];
  let events = normalizeEvents(typeof ctx.getEvents === "function" ? ctx.getEvents() : ctx.events || []);
  const getCover = ctx.getCover || ((it) => it.cover);
  const getKey = ctx.getKey || ((it) => (it.subjectId ? String(it.subjectId) : (it.file && it.file.path) || it.name));
  const getLocal = (it) => (desktop && ctx.getLocal ? ctx.getLocal(it) : null);
  const getWatchUrl = ctx.getWatchUrl || ((it) => it.watchUrl || "");
  const getBgmUrl =
    ctx.getBgmUrl ||
    ((it) => {
      const raw = String((it && it.bgmUrl) || "").trim();
      if (/^https?:\/\//i.test(raw)) return raw;
      return it && it.subjectId ? `https://bgm.tv/subject/${it.subjectId}` : "";
    });
  const getReferenceUrl =
    ctx.getReferenceUrl ||
    ((it) => {
      const raw = String((it && it.referenceUrl) || "").trim();
      return /^https?:\/\//i.test(raw) ? raw : "";
    });
  const classifyWatch =
    ctx.classifyWatch ||
    ((it) => {
      const u = String(getWatchUrl(it) || "").trim();
      if (!u) return { kind: "none", label: "", url: "" };
      if (/bgm\.tv\/subject\/|bangumi\.tv\/subject\/|chii\.in\/subject\//i.test(u)) {
        return { kind: "bangumi_info", label: "Bangumi 详情", url: u };
      }
      if (/bilibili\.com|b23\.tv/i.test(u)) {
        return { kind: "streaming", siteLabel: "B站", label: "去B站看", url: u };
      }
      return { kind: "streaming", siteLabel: "", label: "打开播放页", url: u };
    });
  const actions = ctx.actions || {};
  if (host && host._bm7SectionChoreo && typeof host._bm7SectionChoreo.cancelAll === "function") {
    try {
      host._bm7SectionChoreo.cancelAll();
    } catch (_) {}
    host._bm7SectionChoreo = null;
  }
  const themeRoot = ctx.themeRoot || host.closest(".curator-desk-root") || host;
  applyTheme(themeRoot, ctx.appearance);
  const appearance = ctx.appearance || {};

  // 最近活动时间：事件优先，其次笔记修改时间
  const lastActive = new Map();
  const activity = (it) => lastActive.get(getKey(it)) || (it.file && it.file.stat && it.file.stat.mtime) || 0;

  let watchingPool = [];
  let downloadedPool = [];
  let seasonalPool = [];
  let targetSeasonYear = "";
  let targetSeasonMonth = "";

  const spotByScene = { watching: 0, downloaded: 0, seasonal: 0, schedule: 0 };
  const currentHeroKeyByScene = { watching: null, downloaded: null, seasonal: null, schedule: null };
  let quipOpenForKey = null;
  let pendingEpStamp = null;
  let pendingQuipExpandKey = null;
  let mutationSeq = 0;

  // v0.9.10 第 4 场景「节目单」运行态
  const initialTodayWd = (() => {
    const jsDay = new Date().getDay();
    return jsDay === 0 ? 7 : jsDay;
  })();
  let scheduleViewMode = "mine"; // "mine" | "all"
  let scheduleSelectedDay = initialTodayWd;
  const cachedCalInit =
    ctx.schedule && typeof ctx.schedule.getCachedCalendar === "function"
      ? ctx.schedule.getCachedCalendar()
      : { days: [], fetchedAtMs: 0, hasData: false };
  let scheduleCalendarDays = Array.isArray(cachedCalInit.days) ? cachedCalInit.days : [];
  const scheduleFetchState = {
    loading: false,
    fetched: Boolean(cachedCalInit.hasData && Date.now() - (Number(cachedCalInit.fetchedAtMs) || 0) < 6 * 3600 * 1000),
    stale: false,
    offline: false,
    updatedAt: Number(cachedCalInit.fetchedAtMs) || 0
  };
  let scheduleModelCache = null;

  const sceneDefs = [
    {
      value: "watching",
      label: "继续看",
      count: 0,
      pool: [],
      emptyTitle: "现在没有正在看的番",
      emptySub:
        "可以在下方「随机看一集」里从想看列表中抽一部开看，或切换到「当季番」看看最近收录的作品。"
    },
    {
      value: "downloaded",
      label: "刚下载",
      count: 0,
      pool: [],
      emptyTitle: desktop ? "本地文件夹还没有待看的新集数" : "移动端暂不扫描电脑本地目录",
      emptySub: desktop
        ? "为追更中的作品绑定本地番剧目录或开启 RSS 自动追更后，下好的新集数会自动出现在这里。"
        : "在电脑端绑定本地番剧目录后，这里会自动列出刚下载好还没看的剧集。"
    },
    {
      value: "seasonal",
      label: "当季番",
      count: 0,
      pool: [],
      seasonHint: "",
      emptyTitle: "还没有当季开播的收藏作品",
      emptySub: "在顶栏导入或搜索添加本季新番后，这里会按开播档期集中呈现。"
    },
    {
      value: "schedule",
      label: "节目单",
      count: 0,
      pool: [],
      isSchedule: true,
      emptyTitle: "本周追番排期暂空",
      emptySub: "可切换至「当季全网连载」发现新番，或为正在看的番剧核对开播星期。"
    }
  ];

  const recomputePools = (preserveHeroKey = true) => {
    lastActive.clear();
    for (const ev of events) if (ev.key && !lastActive.has(ev.key)) lastActive.set(ev.key, ev._d.getTime());

    watchingPool = items.filter((it) => it.state === "在看").sort((a, b) => activity(b) - activity(a));

    downloadedPool = items
      .filter((it) => {
        if (it.state === "已看" || it.state === "抛弃" || it.state === "已弃") return false;
        const loc = getLocal(it);
        if (!loc) return false;
        const w = Number(it.watchedEpisodes) || 0;
        return Boolean(loc.nextEpisodeFile || (Number(loc.newCount) || 0) > 0 || (Number(loc.maxLocalEpisode) || 0) > w);
      })
      .sort((a, b) => {
        const la = getLocal(a);
        const lb = getLocal(b);
        const ta = (la && (Number(la.latestUnwatchedTimeMs) || Number(la.latestFileTimeMs))) || 0;
        const tb = (lb && (Number(lb.latestUnwatchedTimeMs) || Number(lb.latestFileTimeMs))) || 0;
        if (tb !== ta) return tb - ta;
        const na = (la && Number(la.newCount)) || 0;
        const nb = (lb && Number(lb.newCount)) || 0;
        return nb - na || activity(b) - activity(a);
      });

    const curSeason = ctx.currentSeasonInfo || { year: new Date().getFullYear(), seasonMonth: "10" };
    targetSeasonYear = String(curSeason.year);
    targetSeasonMonth = String(curSeason.seasonMonth || "10").padStart(2, "0");
    seasonalPool = items.filter(
      (it) => String(it.year || "") === targetSeasonYear && normalizeSeasonMonth(it.season) === targetSeasonMonth
    );
    if (!seasonalPool.length) {
      const bucketMap = new Map();
      for (const it of items) {
        const yr = String(it.year || "").match(/^\d{4}$/);
        if (!yr) continue;
        const sm = normalizeSeasonMonth(it.season) || "00";
        const bKey = `${yr[0]}-${sm}`;
        if (!bucketMap.has(bKey)) bucketMap.set(bKey, []);
        bucketMap.get(bKey).push(it);
      }
      const latestKey = Array.from(bucketMap.keys()).sort((a, b) => b.localeCompare(a))[0];
      if (latestKey) {
        const [ly, lsm] = latestKey.split("-");
        targetSeasonYear = ly;
        targetSeasonMonth = lsm === "00" ? "" : lsm;
        seasonalPool = bucketMap.get(latestKey) || [];
      }
    }
    seasonalPool = [...seasonalPool].sort((a, b) => {
      const wa = a.state === "在看" ? 2 : a.state === "想看" ? 1 : 0;
      const wb = b.state === "在看" ? 2 : b.state === "想看" ? 1 : 0;
      return wb - wa || activity(b) - activity(a);
    });

    sceneDefs[0].count = watchingPool.length;
    sceneDefs[0].pool = watchingPool;
    sceneDefs[0].emptyTitle = items.length ? "现在没有正在看的番" : "还没有登记动画";
    sceneDefs[0].emptySub = items.length
      ? "可以在下方「随机看一集」里从想看列表中抽一部开看，或切换到「当季番」看看最近收录的作品。"
      : "添加第一部动画后，这里会展示正在追看的进度、本地剧集和随手吐槽。";

    sceneDefs[1].count = downloadedPool.length;
    sceneDefs[1].pool = downloadedPool;

    sceneDefs[2].count = seasonalPool.length;
    sceneDefs[2].pool = seasonalPool;
    sceneDefs[2].seasonHint = seasonDisplayLabel(targetSeasonYear, targetSeasonMonth);

    if (ctx.schedule && typeof ctx.schedule.buildModel === "function") {
      scheduleModelCache = ctx.schedule.buildModel(scheduleCalendarDays);
      sceneDefs[3].count = scheduleModelCache ? scheduleModelCache.mineCount : 0;
    } else {
      scheduleModelCache = null;
      sceneDefs[3].count = 0;
    }

    for (const sc of sceneDefs) {
      if (sc.isSchedule) continue;
      const p = sc.pool;
      if (!p.length) {
        spotByScene[sc.value] = 0;
        currentHeroKeyByScene[sc.value] = null;
        continue;
      }
      const pinned = preserveHeroKey ? currentHeroKeyByScene[sc.value] : null;
      if (pinned) {
        const foundIdx = p.findIndex((x) => getKey(x) === pinned);
        if (foundIdx >= 0) {
          spotByScene[sc.value] = foundIdx;
          continue;
        }
      }
      spotByScene[sc.value] = Math.max(0, Math.min(spotByScene[sc.value] || 0, p.length - 1));
    }
  };

  recomputePools(false);

  let activeScene = sceneDefs.some((s) => s.value === ctx.heroScene) ? ctx.heroScene : "watching";
  const initialDef = sceneDefs.find((s) => s.value === activeScene);
  if (initialDef && !initialDef.isSchedule && initialDef.pool.length === 0) {
    const nonEmpty = sceneDefs.find((s) => !s.isSchedule && s.pool.length > 0);
    if (nonEmpty) activeScene = nonEmpty.value;
  }

  const stage = h("div.bm7-stage");
  const grid = h("div.bm7-stage-grid");
  stage.appendChild(grid);
  host.appendChild(stage);

  const sectionVis = Object.assign(
    { live: true, pick: true, feed: true, lists: true },
    ctx.homeStageSections && typeof ctx.homeStageSections === "object" ? ctx.homeStageSections : {}
  );
  const getVisibleSectionCount = () =>
    [sectionVis.live !== false, sectionVis.pick !== false, sectionVis.feed !== false, sectionVis.lists !== false].filter(
      Boolean
    ).length;
  const syncGridSectionClasses = () => {
    const curLive = Boolean(ctx.live && sectionVis.live !== false);
    const curPick = sectionVis.pick !== false;
    const curFeed = sectionVis.feed !== false;
    const curLists = Boolean(ctx.lists && sectionVis.lists !== false);
    const curSide = curLive || curFeed;
    grid.classList.toggle("is-no-side", !curSide);
    grid.classList.toggle("is-no-pick", !curPick);
    grid.classList.toggle("is-no-lists", !curLists);
  };
  syncGridSectionClasses();

  let lastLayoutLabelText = (() => {
    const cnt = getVisibleSectionCount();
    return cnt < 4 ? `版面显示 · ${cnt}/4` : "版面显示";
  })();

  const updateLayoutButtonsText = (dir = 0) => {
    const cnt = getVisibleSectionCount();
    const labelText = cnt < 4 ? `版面显示 · ${cnt}/4` : "版面显示";
    const prevText = lastLayoutLabelText;
    lastLayoutLabelText = labelText;
    stage.querySelectorAll(".bm7-stage-layout-btn").forEach((btn) => {
      animateCountBadge(btn, prevText, labelText, dir);
    });
  };

  let toggleHomeSectionInPlace = async () => {};
  let showAllHomeSectionsInPlace = async () => {};

  const buildLayoutToggleButton = () => {
    const cnt = getVisibleSectionCount();
    const labelText = cnt < 4 ? `版面显示 · ${cnt}/4` : "版面显示";
    const btn = h(
      "button.bm7-stage-layout-btn",
      {
        attr: {
          type: "button",
          title: "自定义追番首屏下方各次级板块的显示或收起（实时重排，不留空白）",
          "data-stage-action": "layout-visibility"
        },
        on: {
          click: (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            popover(
              btn,
              (box, close) => {
                const defs = [
                  { key: "live", label: "关注直播间", hint: "右侧栏显示 B 站直播开播动态", available: Boolean(ctx.live) },
                  { key: "pick", label: "随机看一集", hint: "不知道看哪部时按范围抽一集", available: true },
                  { key: "feed", label: "看番动态", hint: "右侧栏展示最近集数与手札时间线", available: true },
                  { key: "lists", label: "个人片单与智能筛选", hint: "底部展示自定义片单与智能标签筛板", available: Boolean(ctx.lists) }
                ];
                const footHost = h("div");
                const paintShowAllFoot = () => {
                  clear(footHost);
                  if (getVisibleSectionCount() < 4) {
                    footHost.appendChild(
                      h(
                        "div",
                        {
                          style: {
                            display: "flex",
                            justifyContent: "flex-end",
                            paddingTop: "8px",
                            borderTop: "1px dashed var(--bm7-line)"
                          }
                        },
                        [
                          button("全部显示", {
                            variant: "ghost",
                            onClick: async () => {
                              await showAllHomeSectionsInPlace({ closePopover: close });
                            }
                          })
                        ]
                      )
                    );
                  }
                };
                for (const d of defs) {
                  const row = toggleRow({
                    label: d.label,
                    hint: d.hint,
                    checked: sectionVis[d.key] !== false,
                    onChange: async (val) => {
                      await toggleHomeSectionInPlace(d.key, Boolean(val), { closePopover: close });
                      paintShowAllFoot();
                    }
                  });
                  box.appendChild(row);
                }
                paintShowAllFoot();
                box.appendChild(footHost);
              },
              { width: 286, alignRight: true, title: "首屏次级板块显示" }
            );
          }
        }
      },
      [icon("layout", 13), h("span", { text: labelText }), icon("chevronDown", 11)]
    );
    return btn;
  };

  /* ---------------- 1. 焦点舞台：继续看 · 刚下载 · 当季番 ---------------- */
  const heroArea = h("section.bm7-area-hero");
  grid.appendChild(heroArea);

  let applyItemMutation = () => {};

  const openRatingPopover = (anchorBtn, item, onUpdated) => {
    const cur = myScore(item);
    popover(
      anchorBtn,
      (box, close) => {
        const valSpan = h("span.bm7-rate-val", { text: cur !== null ? `${cur.toFixed(1)} 分` : "未打分" });
        const wrap = h("div.bm7-rate-box", [
          h("div.bm7-rate-head", [
            h("span.bm7-pop-title", { style: { padding: "0" }, text: "我的评分（1–10 分）" }),
            valSpan
          ]),
          h(
            "div.bm7-rate-stars",
            [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) =>
              h("button.bm7-rate-chip", {
                cls: cur !== null && Math.round(cur) === n ? "is-active" : "",
                attr: { type: "button" },
                text: String(n),
                on: {
                  mouseenter: () => {
                    valSpan.textContent = `${n}.0 分`;
                  },
                  mouseleave: () => {
                    valSpan.textContent = cur !== null ? `${cur.toFixed(1)} 分` : "未打分";
                  },
                  click: async () => {
                    close();
                    const seqBefore = mutationSeq;
                    if (actions.setScore) await actions.setScore(item, n);
                    item.personalScore = n;
                    if (mutationSeq === seqBefore) applyItemMutation(item, { score: n });
                    else if (onUpdated) onUpdated();
                  }
                }
              })
            )
          ),
          cur !== null
            ? menuItem("close", "清除我的评分", async () => {
                close();
                const seqBefore = mutationSeq;
                if (actions.setScore) await actions.setScore(item, "");
                item.personalScore = null;
                if (mutationSeq === seqBefore) applyItemMutation(item, { score: null });
                else if (onUpdated) onUpdated();
              })
            : null
        ]);
        box.appendChild(wrap);
      },
      { width: 258, alignRight: true }
    );
  };

  const openHeroMoreMenu = (anchorBtn, item, info, local, bgmUrl, watchMeta, onUpdated, resumeInfo = null) => {
    popover(
      anchorBtn,
      (box, close) => {
        box.appendChild(h("div.bm7-pop-title", { text: `《${item.name}》操作` }));

        if (resumeInfo && info.next && info.hasLocalNext && actions.play) {
          box.appendChild(
            menuItem("play", `从头播放第 ${info.next} 集`, () => {
              close();
              actions.play(item, local, info.next, { fromStart: true, sourceRoot: themeRoot });
            })
          );
        }

        if (actions.openWatchSources) {
          const epTarget = info.next || info.watched || 1;
          box.appendChild(
            menuItem("swap", "其他观看方式…", () => {
              close();
              actions.openWatchSources(item, epTarget, { sourceRoot: themeRoot });
            })
          );
        }

        if (desktop && actions.openAnimeCapsule) {
          box.appendChild(
            menuItem("layout", "打开看番侧边胶囊", () => {
              close();
              actions.openAnimeCapsule(item, info.next || info.watched || 1);
            })
          );
        }

        if (desktop && actions.openSubtitleTimeline) {
          box.appendChild(
            menuItem("list", "浏览剧集台词单", () => {
              close();
              actions.openSubtitleTimeline(item, info.next || info.watched || 1);
            })
          );
        }

        if (desktop && info.watched > 0 && local && local.fileCount > 0 && actions.openWatchedCleanup) {
          box.appendChild(
            menuItem("trash", "清理已看剧集…", () => {
              close();
              actions.openWatchedCleanup(item, () => {
                if (onUpdated) onUpdated();
              });
            })
          );
        }

        if (info.watched > 0 && actions.stepBack) {
          box.appendChild(
            menuItem("undo", `撤回一集进度（回到第 ${info.watched - 1} 集）`, async () => {
              close();
              const seqBefore = mutationSeq;
              const before = Number(item.watchedEpisodes) || 0;
              await actions.stepBack(item);
              if ((Number(item.watchedEpisodes) || 0) === before) {
                item.watchedEpisodes = Math.max(0, before - 1);
              }
              if (mutationSeq === seqBefore) applyItemMutation(item, { watchedEpisodes: item.watchedEpisodes });
              else if (onUpdated) onUpdated();
            })
          );
        }

        if (actions.openReviews) {
          box.appendChild(
            menuItem("pen", "打开完整观片手札（支持截图与长评）", () => {
              close();
              actions.openReviews(item);
            })
          );
        }

        if (actions.openRewatch && item.file && !item.isSamplePreviewItem) {
          const rwBadge = typeof ctx.getRewatchBadge === "function" ? ctx.getRewatchBadge(item) : "";
          box.appendChild(
            menuItem("refresh", rwBadge ? `记录二刷 / 重温历程（${rwBadge}）` : "记录二刷 / 重温历程", () => {
              close();
              actions.openRewatch(item, () => {
                if (onUpdated) onUpdated();
              });
            })
          );
        }

        if (!desktop && actions.openDownload) {
          box.appendChild(
            menuItem("download", "磁力搜索与追番下载助手", () => {
              close();
              actions.openDownload(item, () => {
                if (onUpdated) onUpdated();
              });
            })
          );
        }

        if (desktop && ((item.downloadPath && item.downloadPath !== "无") || (local && local.hasAnyBinding)) && actions.openFolder) {
          box.appendChild(
            menuItem("folder", "打开本地番剧文件夹", () => {
              close();
              actions.openFolder(item);
            })
          );
        }

        if (desktop && (actions.openLocalLinker || actions.openLocalDiagnostics)) {
          const openLinkerFn = actions.openLocalLinker || actions.openLocalDiagnostics;
          const linkerLabel =
            local && local.hasMissingMedia
              ? "关联本地视频（有路径待确认）"
              : local && local.hasAttentionNeeded
              ? "关联本地视频（有重集待确认）"
              : "关联本地视频…";
          box.appendChild(
            menuItem(local && local.hasAttentionNeeded ? "alert" : "film", linkerLabel, () => {
              close();
              openLinkerFn(item, () => {
                if (onUpdated) onUpdated();
              });
            })
          );
        }

        if (item.subjectId && actions.openTrend) {
          box.appendChild(
            menuItem("trend", "查看 Bangumi 评分走势", () => {
              close();
              actions.openTrend(item);
            })
          );
        }

        if (actions.openRelations) {
          box.appendChild(
            menuItem("wand", "查看作品关联（主创、角色与音声）", () => {
              close();
              actions.openRelations(item);
            })
          );
        }

        if (bgmUrl && actions.openWeb) {
          box.appendChild(
            menuItem("link", "查看 Bangumi 条目详情", () => {
              close();
              actions.openWeb(item, bgmUrl);
            })
          );
        } else {
          const refUrl = getReferenceUrl(item);
          if (refUrl && actions.openWeb) {
            box.appendChild(
              menuItem("link", "打开外部参考链接", () => {
                close();
                actions.openWeb(item, refUrl);
              })
            );
          }
        }

        if (watchMeta && watchMeta.kind === "streaming" && watchMeta.url && actions.openWeb) {
          box.appendChild(
            menuItem("play", watchMeta.siteLabel ? `打开 ${watchMeta.siteLabel} 播放页` : "打开在线播放页", () => {
              close();
              actions.openWeb(item, watchMeta.url);
            })
          );
        }

        if (actions.editMetadata && item.file && !item.isSamplePreviewItem) {
          box.appendChild(
            menuItem("pen", "编辑动画资料…", () => {
              close();
              actions.editMetadata(item);
            })
          );
        }

        if (actions.openNote) {
          box.appendChild(
            menuItem("note", "打开 Markdown 笔记", () => {
              close();
              actions.openNote(item);
            })
          );
        }

        if (actions.setState) {
          box.appendChild(h("div.bm7-pop-title", { style: { marginTop: "6px" }, text: "切换状态" }));
          [
            { state: "在看", label: "设为在看" },
            { state: "已看", label: "标为已看" },
            { state: "想看", label: "移入想看" },
            { state: "抛弃", label: "移入搁置" }
          ]
            .filter((st) => st.state !== item.state)
            .forEach((st) => {
              box.appendChild(
                menuItem("check", st.label, async () => {
                  close();
                  const seqBefore = mutationSeq;
                  await actions.setState(item, st.state);
                  item.state = st.state;
                  if (mutationSeq === seqBefore) applyItemMutation(item, { state: st.state });
                  else if (onUpdated) onUpdated();
                })
              );
            });
        }
      },
      { width: 268, alignRight: true }
    );
  };

  const buildSceneTabs = () =>
    segmented(
      sceneDefs.map((s) => ({
        value: s.value,
        label: s.label,
        count: s.count
      })),
      activeScene,
      (nextVal) => {
        if (nextVal === activeScene) return;
        const prevIdx = sceneDefs.findIndex((s) => s.value === activeScene);
        const nextIdx = sceneDefs.findIndex((s) => s.value === nextVal);
        const dir = nextIdx >= prevIdx ? 1 : -1;
        activeScene = nextVal;
        quipOpenForKey = null;
        if (typeof ctx.onHeroSceneChange === "function") ctx.onHeroSceneChange(nextVal);
        paintHero({ animate: true, transition: "ink", dir });
      },
      "is-small bm7-hero-tabs"
    );

  const syncPlateBadges = (plateEl, pScore, pubScore, item) => {
    let myBadge = plateEl.querySelector(":scope > .bm7-hero-myscore");
    if (pScore !== null) {
      if (!myBadge) {
        myBadge = h("span.bm7-hero-myscore");
        plateEl.appendChild(myBadge);
      }
      myBadge.title = `我的评分 ${pScore.toFixed(1)}`;
      myBadge.textContent = `★ ${pScore.toFixed(1)}`;
    } else if (myBadge) {
      myBadge.remove();
    }

    const pref =
      item && typeof ctx.getPreferredRating === "function" ? ctx.getPreferredRating(item) : null;
    const hasPref = Boolean(pref && pref.rawScore !== null && pref.compactNumber);
    const hasFallbackPub = pubScore !== null;

    let pubBadge = plateEl.querySelector(":scope > .bm7-hero-score");
    if (hasPref || hasFallbackPub) {
      if (!pubBadge) {
        pubBadge = h("span.bm7-hero-score");
        if (typeof ctx.openRatingCompare === "function") {
          pubBadge.classList.add("is-clickable");
          pubBadge.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            ctx.openRatingCompare(plateEl._heroItem || item);
          });
        }
        plateEl.appendChild(pubBadge);
      }
      if (hasPref) {
        pubBadge.dataset.ratingSrc = pref.sourceId || "bangumi";
        pubBadge.textContent =
          pref.sourceId === "bangumi"
            ? Number(pref.rawScore).toFixed(1)
            : `${pref.shortLabel} ${pref.compactNumber}`;
        const tipBody = pref.tooltip || `${pref.siteLabel} ${pref.compactNumber}`;
        pubBadge.title = `${tipBody}${typeof ctx.openRatingCompare === "function" ? " · 点击查看四站评分对比" : ""}`;
      } else {
        pubBadge.dataset.ratingSrc = "bangumi";
        pubBadge.textContent = pubScore.toFixed(1);
        pubBadge.title = `Bangumi 评分 ${pubScore.toFixed(1)}${
          typeof ctx.openRatingCompare === "function" ? " · 点击查看四站评分对比" : ""
        }`;
      }
    } else if (pubBadge) {
      pubBadge.remove();
    }
  };

  const buildOrUpdateRail = (existingRail, curDef, pool, spotIdx) => {
    const rail = existingRail || h("nav.bm7-hero-rail");
    rail.setAttribute("aria-label", `${curDef.label}列表`);

    const reusableByKey = new Map();
    if (existingRail) {
      existingRail.querySelectorAll(":scope > button.bm7-rail-item[data-rail-key]").forEach((btn) => {
        reusableByKey.set(btn.dataset.railKey, btn);
      });
      existingRail.querySelectorAll(":scope > button.bm7-rail-more").forEach((btn) => btn.remove());
    }

    const visibleSlice = pool.slice(0, 10);
    const usedNodes = new Set();

    visibleSlice.forEach((it, idx) => {
      const rKey = getKey(it);
      const w = Number(it.watchedEpisodes) || 0;
      const t = parseInt(it.totalEpisodes, 10) || 0;
      const isAct = idx === spotIdx;
      let btn = reusableByKey.get(rKey);

      if (!btn) {
        btn = h(
          "button.bm7-rail-item",
          {
            attr: {
              type: "button",
              "data-rail-key": rKey
            }
          },
          [coverEl(getCover(it), it.name)]
        );
        btn.addEventListener("click", () => {
          const targetIdx = Number(btn._railIdx) || 0;
          if (targetIdx === spotByScene[activeScene]) return;
          const dir = targetIdx >= (spotByScene[activeScene] || 0) ? 1 : -1;
          spotByScene[activeScene] = targetIdx;
          if (btn._railItem) currentHeroKeyByScene[activeScene] = getKey(btn._railItem);
          quipOpenForKey = null;
          paintHero({ animate: true, transition: "ink", dir });
        });
      }

      btn._railIdx = idx;
      btn._railItem = it;
      btn.classList.toggle("is-active", isAct);
      const railLoc = activeScene === "downloaded" ? getLocal(it) : null;
      const railDlTs = railLoc && (railLoc.latestUnwatchedTimeMs || railLoc.latestFileTimeMs);
      btn.title = railDlTs
        ? `${it.name} · 最新入库 ${formatRelative(toDate(railDlTs))} · 已看 ${w} 集`
        : `${it.name} · 已看 ${w} 集`;
      btn.setAttribute("aria-current", isAct ? "true" : "false");

      let prog = btn.querySelector(":scope > .bm7-rail-prog");
      if (t > 0) {
        const pct = `${Math.min(100, (w / t) * 100)}%`;
        if (!prog) {
          prog = h("span.bm7-rail-prog", [h("span", { style: { width: pct } })]);
          btn.appendChild(prog);
        } else if (prog.firstElementChild) {
          prog.firstElementChild.style.width = pct;
        }
      } else if (prog) {
        prog.remove();
      }

      usedNodes.add(btn);
      rail.appendChild(btn);
    });

    reusableByKey.forEach((btn) => {
      if (!usedNodes.has(btn)) btn.remove();
    });

    if (pool.length > 10) {
      rail.appendChild(
        h("button.bm7-rail-more", {
          attr: { type: "button", title: "离开当前页，前往「全部番剧」查看完整列表" },
          text: `+${pool.length - 10} ↗`,
          on: {
            click: () =>
              actions.openCatalog &&
              actions.openCatalog("", activeScene === "watching" ? "在看" : "all")
          }
        })
      );
    }
    return rail;
  };

  const openScheduleWeekdayPopover = (anchorBtn, entry) => {
    if (!entry || !entry.item || !ctx.schedule || typeof ctx.schedule.setWeekdayOverride !== "function") return;
    popover(
      anchorBtn,
      (box, close) => {
        box.appendChild(h("div.bm7-pop-title", { text: `调整《${entry.name}》每周更新日` }));
        const dayNames = [
          { id: 1, label: "周一更新" },
          { id: 2, label: "周二更新" },
          { id: 3, label: "周三更新" },
          { id: 4, label: "周四更新" },
          { id: 5, label: "周五更新" },
          { id: 6, label: "周六更新" },
          { id: 7, label: "周日更新" }
        ];
        const gridBtns = h(
          "div.bm10-sched-wd-grid",
          dayNames.map((d) =>
            h("button.bm10-sched-wd-chip", {
              cls: Number(entry.weekdayId) === d.id ? "is-active" : "",
              attr: { type: "button" },
              text: d.label.slice(0, 2),
              on: {
                click: async () => {
                  close();
                  await ctx.schedule.setWeekdayOverride(entry.item, d.id);
                  scheduleSelectedDay = d.id;
                  recomputePools(true);
                  paintHero({ inPlace: false });
                }
              }
            })
          )
        );
        box.appendChild(gridBtns);
        if (entry.weekdaySource === "override") {
          box.appendChild(
            menuItem("undo", "恢复自动推导更新日", async () => {
              close();
              await ctx.schedule.setWeekdayOverride(entry.item, null);
              recomputePools(true);
              paintHero({ inPlace: false });
            })
          );
        }
      },
      { width: 248, alignRight: true }
    );
  };

  const triggerScheduleCalendarFetch = (force = false) => {
    if (!ctx.schedule || typeof ctx.schedule.fetchCalendar !== "function") return;
    if (scheduleFetchState.loading) return;
    scheduleFetchState.loading = true;
    ctx.schedule
      .fetchCalendar(force)
      .then((res) => {
        scheduleFetchState.loading = false;
        scheduleFetchState.fetched = true;
        if (res && Array.isArray(res.days) && res.days.length > 0) {
          scheduleCalendarDays = res.days;
        }
        scheduleFetchState.stale = Boolean(res && res.fromCache);
        scheduleFetchState.offline = Boolean(res && res.offlineFallback);
        scheduleFetchState.updatedAt = Number(res && (res.fetchedAtMs || res.updatedAt)) || scheduleFetchState.updatedAt;
        recomputePools(true);
        if (heroArea.isConnected && activeScene === "schedule") {
          paintHero({ inPlace: false });
        }
      })
      .catch(() => {
        scheduleFetchState.loading = false;
        scheduleFetchState.fetched = true;
        scheduleFetchState.offline = true;
        if (heroArea.isConnected && activeScene === "schedule") {
          paintHero({ inPlace: false });
        }
      });
  };

  const renderScheduleHero = () => {
    grid.classList.add("is-schedule-active");
    if (!scheduleFetchState.fetched && !scheduleFetchState.loading) {
      triggerScheduleCalendarFetch(false);
    }

    const model =
      scheduleModelCache ||
      (ctx.schedule && typeof ctx.schedule.buildModel === "function"
        ? ctx.schedule.buildModel(scheduleCalendarDays)
        : {
            todayWeekdayId: initialTodayWd,
            mineDays: [],
            allDays: [],
            mineEntries: [],
            allEntries: [],
            mineCount: 0,
            allCount: 0
          });
    scheduleModelCache = model;
    sceneDefs[3].count = model.mineCount || 0;

    const isAllMode = scheduleViewMode === "all";
    const activeDays = isAllMode ? model.allDays : model.mineDays;
    const activeEntries = isAllMode ? model.allEntries : model.mineEntries;
    const todayMeta = activeDays.find((d) => d.isToday) || activeDays[0] || { cn: "今日" };

    const viewSwitch = segmented(
      [
        { value: "mine", label: "我的追番", count: model.mineCount || 0 },
        { value: "all", label: "全网连载", count: model.allCount || 0 }
      ],
      scheduleViewMode,
      (nextMode) => {
        if (nextMode === scheduleViewMode) return;
        scheduleViewMode = nextMode;
        paintHero({ inPlace: false });
      },
      "is-small bm10-sched-view-seg"
    );

    const exportBtn = h(
      "button.bm10-sched-tool-btn",
      {
        attr: {
          type: "button",
          title: "将当前追番排期导出为标准 .ics 日历文件，可导入系统或手机日历"
        },
        on: {
          click: async () => {
            if (!ctx.schedule || typeof ctx.schedule.exportIcs !== "function") return;
            const list = model.mineEntries && model.mineEntries.length > 0 ? model.mineEntries : activeEntries;
            await ctx.schedule.exportIcs(list);
          }
        }
      },
      [icon("calendar", 13), h("span", { text: "导出 .ics" })]
    );

    const refreshBtn = h(
      "button.bm10-sched-tool-btn.is-icon-only",
      {
        attr: {
          type: "button",
          title: "刷新 Bangumi 本季每周放送表"
        },
        on: {
          click: () => {
            triggerScheduleCalendarFetch(true);
            paintHero({ inPlace: false });
          }
        }
      },
      [icon("refresh", 13)]
    );

    let statusText = `今日 · ${todayMeta.cn}`;
    if (scheduleFetchState.loading) {
      statusText += " · 正在同步 Bangumi 本季放送表…";
    } else if (scheduleFetchState.offline) {
      statusText += " · 离线模式（按本地首播日期与手动排期展示）";
    } else if (isAllMode) {
      statusText += ` · 当季连载共 ${model.allCount || 0} 部`;
    } else if (model.mineCount > 0) {
      const readyCnt = (model.mineEntries || []).filter((e) => e.badge && e.badge.state === "local_ready").length;
      statusText += readyCnt > 0 ? ` · 本周追番 ${model.mineCount} 部（${readyCnt} 部本地已有新集）` : ` · 本周追番 ${model.mineCount} 部`;
    }

    const shell = h("div.bm10-sched-shell", {
      attr: { "data-hero-scene": "schedule", "data-schedule-view": scheduleViewMode }
    });

    shell.appendChild(
      h("div.bm10-sched-head", [
        h("div.bm10-sched-head-left", [
          buildSceneTabs(),
          h("span.bm10-sched-status", { text: statusText })
        ]),
        h("div.bm10-sched-head-right", [
          viewSwitch,
          exportBtn,
          refreshBtn,
          buildLayoutToggleButton()
        ])
      ])
    );

    if (!isAllMode && (!model.mineEntries || model.mineEntries.length === 0)) {
      shell.appendChild(
        h("div.bm10-sched-empty", [
          h("h3.bm10-sched-empty-title", { text: "本周追番节目单暂空" }),
          h("p.bm10-sched-empty-sub", {
            text: "当前没有命中本季放送表或近期开播的「在看 / 想看」作品。你可以切到「全网连载」挑几部新番一键加入想看。"
          }),
          h("div.bm10-sched-empty-actions", [
            button("浏览当季全网连载", {
              icon: "compass",
              variant: "primary",
              onClick: () => {
                scheduleViewMode = "all";
                if (!scheduleFetchState.fetched) triggerScheduleCalendarFetch(false);
                paintHero({ inPlace: false });
              }
            }),
            ctx.addNew
              ? button("导入新番", {
                  icon: "plus",
                  onClick: () => ctx.addNew()
                })
              : null
          ])
        ])
      );
      clear(heroArea);
      heroArea.appendChild(shell);
      return;
    }

    const daybar = h("div.bm10-sched-daybar", { attr: { role: "tablist", "aria-label": "选择星期" } });
    const colsGrid = h("div.bm10-sched-grid");

    const syncSelectedDayDom = (nextDayId) => {
      scheduleSelectedDay = nextDayId;
      daybar.querySelectorAll(".bm10-sched-daypill").forEach((btn) => {
        const isSel = Number(btn.dataset.wd) === nextDayId;
        btn.classList.toggle("is-active", isSel);
        btn.setAttribute("aria-selected", isSel ? "true" : "false");
      });
      colsGrid.querySelectorAll(".bm10-sched-col").forEach((col) => {
        col.classList.toggle("is-day-selected", Number(col.dataset.wd) === nextDayId);
      });
    };

    for (const day of activeDays) {
      const isSelected = Number(day.weekdayId) === Number(scheduleSelectedDay);
      const pill = h(
        "button.bm10-sched-daypill",
        {
          cls: [day.isToday ? "is-today" : "", isSelected ? "is-active" : ""].filter(Boolean).join(" "),
          attr: {
            type: "button",
            role: "tab",
            "aria-selected": isSelected ? "true" : "false",
            "data-wd": String(day.weekdayId)
          },
          on: { click: () => syncSelectedDayDom(day.weekdayId) }
        },
        [
          h("span.bm10-sched-daypill-name", { text: day.cn }),
          h("span.bm10-sched-daypill-cnt", { text: String(day.entries.length) })
        ]
      );
      daybar.appendChild(pill);

      const colList = h("div.bm10-sched-col-list");
      if (!day.entries.length) {
        colList.appendChild(h("div.bm10-sched-col-empty", { text: "暂无更新" }));
      } else {
        for (const entry of day.entries) {
          const card = h("article.bm10-sched-card", {
            cls: entry.inVault ? "is-in-vault" : "is-catalog-only"
          });

          const coverWrap = h(
            "div.bm10-sched-card-cover",
            {
              on: {
                click: () => {
                  if (entry.inVault && entry.item && actions.openNote) actions.openNote(entry.item);
                  else if (entry.bgmUrl && actions.openWeb) actions.openWeb(entry.item || null, entry.bgmUrl);
                }
              }
            },
            [coverEl(entry.cover, entry.name)]
          );

          const metaBits = [];
          if (entry.inVault) {
            if (entry.watchState === "想看") {
              metaBits.push("想看");
            } else {
              metaBits.push(
                entry.totalEpisodes
                  ? `EP ${entry.watchedEpisodes}/${entry.totalEpisodes}`
                  : `已看 ${entry.watchedEpisodes} 集`
              );
            }
          }
          if (entry.rating !== null && entry.rating !== undefined && Number.isFinite(Number(entry.rating))) {
            metaBits.push(`★ ${Number(entry.rating).toFixed(1)}`);
          } else if (entry.airDate && !entry.inVault) {
            metaBits.push(String(entry.airDate).slice(5));
          }

          const titleEl = h("div.bm10-sched-card-title", {
            text: entry.name,
            title: entry.name,
            on: {
              click: () => {
                if (entry.inVault && entry.item && actions.openNote) actions.openNote(entry.item);
                else if (entry.bgmUrl && actions.openWeb) actions.openWeb(entry.item || null, entry.bgmUrl);
              }
            }
          });

          const metaEl = h("div.bm10-sched-card-meta", {
            text: metaBits.join(" · ") || (entry.inVault ? "连载追番" : "本季连载")
          });

          const footRow = h("div.bm10-sched-card-foot");

          if (entry.inVault) {
            const b = entry.badge || { state: "scheduled", label: `${day.cn}更新`, tone: "muted", action: "open" };
            const badgeBtn = h(
              "button.bm10-sched-badge",
              {
                cls: `is-${b.tone || "muted"}`,
                attr: { type: "button", title: b.label },
                on: {
                  click: (ev) => {
                    ev.stopPropagation();
                    if (b.action === "play" && actions.play && entry.item) {
                      actions.play(entry.item, entry.local, b.targetEp);
                    } else if (b.action === "download" && actions.openDownload && entry.item) {
                      actions.openDownload(entry.item, () => {
                        recomputePools(true);
                        paintHero({ inPlace: false });
                      });
                    } else if (entry.item && actions.openNote) {
                      actions.openNote(entry.item);
                    }
                  }
                }
              },
              [h("span", { text: b.label })]
            );
            const wdBtn = h(
              "button.bm10-sched-wd-btn",
              {
                attr: {
                  type: "button",
                  title: entry.weekdaySource === "override" ? "已手动指定更新日（点击调整）" : "调整每周更新日"
                },
                cls: entry.weekdaySource === "override" ? "is-overridden" : "",
                on: {
                  click: (ev) => {
                    ev.stopPropagation();
                    openScheduleWeekdayPopover(ev.currentTarget, entry);
                  }
                }
              },
              [icon("calendar", 12)]
            );
            footRow.append(badgeBtn, wdBtn);
          } else {
            const wantBtn = h(
              "button.bm10-sched-badge.is-want",
              {
                attr: { type: "button", title: "从 Bangumi 拉取详情并一键加入「想看」" },
                on: {
                  click: async (ev) => {
                    ev.stopPropagation();
                    if (!ctx.schedule || typeof ctx.schedule.quickImportWant !== "function") return;
                    wantBtn.disabled = true;
                    wantBtn.textContent = "加入中…";
                    const res = await ctx.schedule.quickImportWant(entry);
                    if (!res || !res.ok) {
                      wantBtn.disabled = false;
                      wantBtn.textContent = "+ 想看";
                    }
                  }
                }
              },
              [h("span", { text: "+ 想看" })]
            );
            const detailBtn = h(
              "button.bm10-sched-wd-btn",
              {
                attr: { type: "button", title: "打开导入窗口或查看 Bangumi 详情" },
                on: {
                  click: (ev) => {
                    ev.stopPropagation();
                    if (ctx.schedule && typeof ctx.schedule.openImportModal === "function") {
                      ctx.schedule.openImportModal(entry.name);
                    } else if (entry.bgmUrl && actions.openWeb) {
                      actions.openWeb(null, entry.bgmUrl);
                    }
                  }
                }
              },
              [icon("plus", 12)]
            );
            footRow.append(wantBtn, detailBtn);
          }

          card.append(coverWrap, h("div.bm10-sched-card-body", [titleEl, metaEl, footRow]));
          colList.appendChild(card);
        }
      }

      const col = h(
        "section.bm10-sched-col",
        {
          cls: [day.isToday ? "is-today" : "", isSelected ? "is-day-selected" : ""].filter(Boolean).join(" "),
          attr: { "data-wd": String(day.weekdayId) }
        },
        [
          h("header.bm10-sched-col-head", [
            h("span.bm10-sched-col-day", [
              day.isToday ? h("span.bm10-sched-today-tag", { text: "今日" }) : null,
              h("span", { text: day.cn })
            ]),
            h("span.bm10-sched-col-cnt", { text: String(day.entries.length) })
          ]),
          colList
        ]
      );
      colsGrid.appendChild(col);
    }

    shell.append(daybar, colsGrid);
    clear(heroArea);
    heroArea.appendChild(shell);
    if (themeRoot._bm8GlowMotion) themeRoot._bm8GlowMotion.refresh();
  };

  const paintHero = (rawOpts) => {
    const opts =
      typeof rawOpts === "boolean"
        ? rawOpts
          ? { animate: true }
          : { inPlace: true }
        : rawOpts || {};

    const renderHeroDom = (allowInPlace) => {
      if (activeScene === "schedule") {
        renderScheduleHero();
        return;
      }
      grid.classList.remove("is-schedule-active");

      const curDef = sceneDefs.find((s) => s.value === activeScene) || sceneDefs[0];
      const pool = curDef.pool || [];

      if (!pool.length) {
        clear(heroArea);
        heroArea.appendChild(
          h("div.bm7-hero.is-empty", [
            h("div.bm7-hero-empty", [
              h("div.bm7-hero-head", { style: { width: "100%" } }, [
                buildSceneTabs(),
                h("div.bm7-hero-head-right", [
                  curDef.seasonHint ? h("span.bm7-kicker-dim", { text: curDef.seasonHint }) : null,
                  buildLayoutToggleButton()
                ])
              ]),
              h("h2.bm7-hero-title", { text: curDef.emptyTitle }),
              h("p.bm7-hero-sub", {
                style: { whiteSpace: "normal", lineHeight: "1.55" },
                text: curDef.emptySub
              }),
              h("div.bm7-hero-actions", [
                items.length
                  ? button("前往全部番剧", {
                      icon: "arrowUpRight",
                      variant: "primary",
                      title: "离开当前页，前往「全部番剧」查看所有收录作品",
                      onClick: () => actions.openCatalog && actions.openCatalog("", "all")
                    })
                  : null
              ])
            ])
          ])
        );
        if (themeRoot._bm8GlowMotion) themeRoot._bm8GlowMotion.refresh();
        return;
      }

      const spotIdx = Math.min(spotByScene[activeScene] || 0, pool.length - 1);
      spotByScene[activeScene] = spotIdx;
      const item = pool[spotIdx] || pool[0];
      const key = getKey(item);
      currentHeroKeyByScene[activeScene] = key;
      const local = getLocal(item);
      const info = epInfo(item, local);
      const coverUrl = getCover(item);
      const bgmUrl = getBgmUrl(item);
      const watchMeta = classifyWatch(item);

      const curThemeAttr = themeRoot.getAttribute("data-bm7-theme");
      if ((curThemeAttr === "glow" || curThemeAttr === "follow") && themeRoot._bm8LastGlowCover !== coverUrl) {
        themeRoot._bm8LastGlowCover = coverUrl;
        setGlowBackdrop(themeRoot, coverUrl, item.name);
      }

      const primaryStudio = item.studio ? String(item.studio).split(/[,，、/／]/)[0].trim() : "";
      const primaryDirector = item.director ? String(item.director).split(/[,，、/／]/)[0].trim() : "";
      const rewatchBadge = typeof ctx.getRewatchBadge === "function" ? ctx.getRewatchBadge(item) : "";

      const metaChipEls = [];
      if (activeScene !== "watching" && item.state) {
        metaChipEls.push(h("span.bm7-chip.is-glass", { text: item.state === "抛弃" ? "搁置" : item.state }));
      }
      if (item.year) {
        metaChipEls.push(
          h("span.bm7-chip.is-glass", {
            text: `${item.year}${item.season ? ` · ${String(item.season).replace(/新番$/, "")}` : ""}`
          })
        );
      }
      if (primaryStudio && primaryStudio !== "未知") {
        if (actions.openAtlas) {
          metaChipEls.push(
            h(
              "button.bm7-chip.is-glass.is-atlas-link",
              {
                attr: { type: "button", title: `点击查看「${primaryStudio}」的关联作品` },
                on: {
                  click: (ev) => {
                    ev.stopPropagation();
                    actions.openAtlas({ type: "studio", name: primaryStudio, title: primaryStudio, studio: primaryStudio });
                  }
                }
              },
              [h("span", { text: primaryStudio })]
            )
          );
        } else {
          metaChipEls.push(h("span.bm7-chip.is-glass", { text: primaryStudio }));
        }
      }
      if (primaryDirector && primaryDirector !== "未知" && actions.openAtlas) {
        metaChipEls.push(
          h(
            "button.bm7-chip.is-glass.is-atlas-link",
            {
              attr: { type: "button", title: `点击查看监督「${primaryDirector}」的关联作品` },
              on: {
                click: (ev) => {
                  ev.stopPropagation();
                  actions.openAtlas({ type: "director", name: primaryDirector, title: primaryDirector, director: primaryDirector });
                }
              }
            },
            [h("span", { text: `监督 · ${primaryDirector}` })]
          )
        );
      }
      if (item.animeType) {
        metaChipEls.push(h("span.bm7-chip.is-glass", { text: item.animeType }));
      }
      if (rewatchBadge) {
        metaChipEls.push(
          h(
            "button.bm7-chip.is-rewatch-badge",
            {
              attr: {
                type: "button",
                title: "点击查看或记录多轮重刷历程",
                "data-rewatch-badge": rewatchBadge
              },
              on: {
                click: (ev) => {
                  ev.stopPropagation();
                  if (actions.openRewatch) {
                    actions.openRewatch(item, () => applyItemMutation(item, { rewatchesUpdated: true }));
                  }
                }
              }
            },
            [icon("refresh", 11), h("span", { text: rewatchBadge })]
          )
        );
      }

      const pubScore = bgmScore(item);
      const pScore = myScore(item);
      const reviewsList = Array.isArray(item.reviews) ? item.reviews : [];
      const lastReview = reviewsList.length ? reviewsList[reviewsList.length - 1] : null;
      const lastAt = activity(item);

      // 100% 诚实按钮标签（最多 2 个直露文字按钮，严禁将 Bangumi 条目页标为“去网页看第 X 集”）
      const buildMarkNextBtn = (isPrimary) =>
        button(`看完第 ${info.next} 集`, {
          icon: "check",
          variant: isPrimary ? "primary" : "",
          onClick: async (e) => {
            const btnEl = e.currentTarget;
            if (btnEl) btnEl.disabled = true;
            const seqBefore = mutationSeq;
            const before = Number(item.watchedEpisodes) || 0;
            const totalEps = parseInt(item.totalEpisodes, 10) || 0;
            const expectedAfter = before + 1;
            // 提前登记待播放的集数落章（因为 actions.markNext 内部往往会同步触发 applyItemMutation -> paintHero）
            pendingEpStamp = {
              key,
              watchedEpisode: expectedAfter,
              prevWatched: before,
              totalEpisodes: totalEps,
              isCompleted: Boolean(totalEps > 0 && expectedAfter >= totalEps)
            };
            try {
              if (actions.markNext) await actions.markNext(item);
              if ((Number(item.watchedEpisodes) || 0) === before) item.watchedEpisodes = expectedAfter;
            } catch (err) {
              if ((Number(item.watchedEpisodes) || 0) <= before) pendingEpStamp = null;
              throw err;
            } finally {
              const after = Number(item.watchedEpisodes) || before;
              if (after > before && pendingEpStamp && pendingEpStamp.key === key) {
                pendingEpStamp.watchedEpisode = after;
                pendingEpStamp.isCompleted = Boolean(totalEps > 0 && after >= totalEps);
              } else if (after <= before) {
                pendingEpStamp = null;
              }
              if (mutationSeq === seqBefore) {
                applyItemMutation(item, { watchedEpisodes: item.watchedEpisodes });
              }
            }
          }
        });

      const resumeInfo =
        info.next && typeof ctx.getResumeInfo === "function" ? ctx.getResumeInfo(item, info.next) : null;

      let primaryBtn = null;
      let secondaryBtn = null;
      let onlineMainBtnRef = null;
      let onlineSwitchBtnRef = null;
      const watchActionPreview =
        info.next && !info.hasLocalNext && typeof ctx.peekWatchAction === "function"
          ? ctx.peekWatchAction(item, info.next)
          : null;

      if (info.next && info.hasLocalNext && actions.play) {
        const hasResume = Boolean(resumeInfo && resumeInfo.formattedTime);
        primaryBtn = button(
          hasResume ? `继续看第 ${info.next} 集 · ${resumeInfo.formattedTime}` : `播放第 ${info.next} 集`,
          {
            icon: "play",
            variant: "primary",
            title: hasResume
              ? `从上次观看断点 ${resumeInfo.formattedTime} 继续播放（在「⋯」菜单可选择从头播放）`
              : `使用本地播放器播放第 ${info.next} 集`,
            onClick: () =>
              actions.play(item, local, info.next, hasResume ? { timestamp: resumeInfo.formattedTime, sourceRoot: themeRoot } : { sourceRoot: themeRoot })
          }
        );
        secondaryBtn = buildMarkNextBtn(false);
      } else if (info.next && actions.play) {
        const fallbackWatchLabel =
          watchMeta.kind === "streaming" && watchMeta.siteLabel
            ? `去 ${watchMeta.siteLabel} 看第 ${info.next} 集`
            : `在线看第 ${info.next} 集`;
        const mainLabel = (watchActionPreview && watchActionPreview.label) || fallbackWatchLabel;
        onlineMainBtnRef = button(mainLabel, {
          icon: "play",
          variant: "primary",
          cls: "bm11-play-main",
          title: watchActionPreview?.canDirectLaunch
            ? `点击直接观看第 ${info.next} 集（右侧「换源」可切换平台、客户端或云盘）`
            : `点击选择观看第 ${info.next} 集的方式`,
          onClick: (e) =>
            actions.play(item, local, info.next, {
              triggerBtn: e.currentTarget,
              sourceRoot: themeRoot
            })
        });
        onlineSwitchBtnRef = h(
          "button.bm11-switch-btn",
          {
            attr: {
              type: "button",
              title: "切换观看方式（B站 / 动画疯 / Animeko / Kazumi / 私有云盘）",
              "data-stage-action": "switch-watch-source"
            },
            on: {
              click: (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (actions.openWatchSources) {
                  actions.openWatchSources(item, info.next, { sourceRoot: themeRoot });
                } else {
                  actions.play(item, local, info.next, { forceDrawer: true, sourceRoot: themeRoot });
                }
              }
            }
          },
          [h("span", { text: "换源" }), icon("chevronDown", 12)]
        );
        primaryBtn = h("div.bm11-play-cluster", [onlineMainBtnRef, onlineSwitchBtnRef]);
        secondaryBtn = buildMarkNextBtn(false);
      } else if (info.next) {
        primaryBtn = buildMarkNextBtn(true);
        secondaryBtn = button("打开笔记", {
          icon: "note",
          onClick: () => actions.openNote && actions.openNote(item)
        });
      } else {
        primaryBtn = button("观片手札", {
          icon: "pen",
          variant: "primary",
          onClick: () => (actions.openReviews ? actions.openReviews(item) : actions.openNote && actions.openNote(item))
        });
        secondaryBtn = button("打开笔记", {
          icon: "note",
          onClick: () => actions.openNote && actions.openNote(item)
        });
      }

      // 4 枚单色 1.75px 线性图标工具簇（随手记一句 · 打分 · 下载与追更 · 更多）
      const closeQuipSmoothly = (afterFn) => {
        const curQuip = heroArea.querySelector(".bm7-hero-quip");
        const finish = () => {
          quipOpenForKey = null;
          pendingQuipExpandKey = null;
          if (typeof afterFn === "function") afterFn();
          else paintHero({ inPlace: true });
        };
        if (curQuip && curQuip.isConnected) {
          animateQuipBarReveal(curQuip, false, finish);
        } else {
          finish();
        }
      };

      const isQuipOpen = quipOpenForKey === key;
      const quipToggleBtn = iconButton(
        "pen",
        "随手记一句本集观感（写入观片手札）",
        () => {
          if (quipOpenForKey === key) {
            closeQuipSmoothly();
          } else {
            quipOpenForKey = key;
            pendingQuipExpandKey = key;
            paintHero({ inPlace: true });
          }
        },
        isQuipOpen ? "is-active" : ""
      );

      const rateBtn = iconButton(
        "star",
        pScore !== null ? `我的评分 ${pScore.toFixed(1)} 分（点击修改）` : "给这部作品打分",
        (e) => openRatingPopover(e.currentTarget, item, () => paintHero({ inPlace: true })),
        pScore !== null ? "is-active" : ""
      );

      const autoFollow = typeof ctx.getAutoFollow === "function" ? ctx.getAutoFollow(item) : { status: "none" };
      const isAutoFollowing = autoFollow && autoFollow.status === "active";

      const dlBtn = actions.openDownload
        ? iconButton(
            "download",
            desktop
              ? isAutoFollowing
                ? `自动追更中（${autoFollow.sourceLabel || "已绑定源"}）${
                    local && local.newCount > 0 ? ` · 本地待看 ${local.newCount} 集` : ""
                  }`
                : local && local.newCount > 0
                ? `下载与自动追更（本地待看 ${local.newCount} 集）`
                : "下载与自动追更"
              : "磁力检索助手",
            () => actions.openDownload(item, () => applyItemMutation(item, {})),
            isAutoFollowing ? "is-active" : ""
          )
        : null;

      const moreBtn = iconButton("more", "更多操作", (e) =>
        openHeroMoreMenu(
          e.currentTarget,
          item,
          info,
          local,
          bgmUrl,
          watchMeta,
          () => paintHero({ inPlace: true }),
          resumeInfo
        )
      );

      // 舞台内嵌「随手记一句」展开条
      let quipBar = null;
      if (isQuipOpen) {
        const targetEp = Math.max(1, info.watched || 1);
        const qInput = h("input.bm7-input", {
          attr: {
            type: "text",
            placeholder: `记一句第 ${targetEp} 集槽点或名场面（开头可带 14:22 时间点，回车保存）…`
          }
        });
        const submitQuip = async () => {
          const val = qInput.value.trim();
          if (!val) return;
          qInput.disabled = true;
          const seqBefore = mutationSeq;
          try {
            if (actions.addQuickQuip) await actions.addQuickQuip(item, targetEp, val);
          } finally {
            closeQuipSmoothly(() => {
              if (mutationSeq === seqBefore) applyItemMutation(item, { reviewsUpdated: true });
              else paintHero({ inPlace: true });
            });
          }
        };
        qInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            submitQuip();
          } else if (e.key === "Escape") {
            closeQuipSmoothly();
          }
        });
        quipBar = h("div.bm7-hero-quip", [
          h("span.bm7-hero-quip-ep", { text: `第 ${targetEp} 集` }),
          qInput,
          button("记入", { variant: "primary", onClick: submitQuip }),
          actions.openReviews
            ? button("图文工作台", {
                variant: "ghost",
                title: "粘贴动画截图、写短评或长评",
                onClick: () => actions.openReviews(item)
              })
            : null
        ]);
        setTimeout(() => qInput.isConnected && qInput.focus(), 20);
      }

      const headSubText =
        activeScene === "seasonal" && curDef.seasonHint
          ? `${curDef.seasonHint} · 第 ${spotIdx + 1} / ${pool.length} 部`
          : pool.length > 1
          ? `第 ${spotIdx + 1} / ${pool.length} 部`
          : "";

      const actionsRowEl = h("div.bm7-hero-actions", [
        primaryBtn,
        secondaryBtn,
        h("div.bm7-hero-tools", [quipToggleBtn, rateBtn, dlBtn, moreBtn])
      ]);

      // 云盘 / NAS 轻量只读异步探测：仅在单番显式记住云盘，或未锁定偏好且处于智能优选（smart）档时，命中后平滑升级主按钮文案为「云端播第 X 集」（保留旁附换源按钮）
      if (
        info.next &&
        !info.hasLocalNext &&
        typeof ctx.isNasEnabled === "function" &&
        ctx.isNasEnabled() &&
        typeof ctx.resolveNasEpisode === "function" &&
        actions.playNas &&
        (!watchActionPreview || watchActionPreview.actionKind === "cloud" || !watchActionPreview.lockedByPreference)
      ) {
        const probeSeq = (heroArea._bm100NasProbeSeq || 0) + 1;
        heroArea._bm100NasProbeSeq = probeSeq;
        ctx
          .resolveNasEpisode(item, info.next)
          .then((nasRes) => {
            if (!nasRes || !nasRes.found) return;
            if (!actionsRowEl.isConnected || heroArea._bm100NasProbeSeq !== probeSeq) return;
            if (currentHeroKeyByScene[activeScene] !== key) return;
            const nasPlayBtn = button(`云端播第 ${nasRes.episodeNumber} 集`, {
              icon: "play",
              variant: "primary",
              cls: "bm11-play-main",
              title: `通过 ${nasRes.serverLabel}（${nasRes.serverName || nasRes.serverLabel}）串流播放第 ${nasRes.episodeNumber} 集`,
              onClick: () => actions.playNas(item, nasRes.episodeNumber, nasRes)
            });
            nasPlayBtn.dataset.nasPlay = "true";
            if (onlineMainBtnRef && onlineMainBtnRef.parentElement) {
              onlineMainBtnRef.replaceWith(nasPlayBtn);
              onlineMainBtnRef = nasPlayBtn;
              return;
            }
            const toolsEl = actionsRowEl.querySelector(".bm7-hero-tools");
            const nextSecondary = buildMarkNextBtn(false);
            clear(actionsRowEl);
            actionsRowEl.append(
              onlineSwitchBtnRef ? h("div.bm11-play-cluster", [nasPlayBtn, onlineSwitchBtnRef]) : nasPlayBtn,
              nextSecondary,
              toolsEl || h("div.bm7-hero-tools", [quipToggleBtn, rateBtn, dlBtn, moreBtn])
            );
          })
          .catch(() => {});
      }

      const infoCol = h("div.bm7-hero-info", [
        h("div.bm7-hero-head", [
          buildSceneTabs(),
          h("div.bm7-hero-head-right", [
            headSubText ? h("span.bm7-kicker-dim", { text: headSubText }) : null,
            buildLayoutToggleButton()
          ])
        ]),
        h("h2.bm7-hero-title", { text: item.name, title: item.name }),
        item.japaneseName && item.japaneseName !== item.name
          ? h("p.bm7-hero-sub", { text: item.japaneseName })
          : null,
        metaChipEls.length ? h("div.bm7-chips", metaChipEls) : null,
        h("div.bm7-hero-progress", [
          h("div.bm7-hero-progress-text", [
            h("span.bm7-num.bm7-hero-ep", { text: String(info.watched) }),
            h("span", { text: info.total ? ` / ${info.total} 集` : " 集" }),
            info.localMax > info.watched
              ? h("span.bm7-hero-local", [icon("folder", 13), `本地已备至第 ${info.localMax} 集`])
              : null,
            desktop && isAutoFollowing && actions.openDownload
              ? h(
                  "button.bm7-hero-local-follow",
                  {
                    attr: { type: "button" },
                    title: `自动追更中（${autoFollow.sourceLabel || "已绑定源"}）· 点击管理或暂停`,
                    on: {
                      click: (ev) => {
                        ev.stopPropagation();
                        actions.openDownload(item, () => applyItemMutation(item, {}));
                      }
                    }
                  },
                  [icon("rss", 13), h("span", { text: "自动追更中" })]
                )
              : null,
            local && local.hasAttentionNeeded && (actions.openLocalLinker || actions.openLocalDiagnostics)
              ? h(
                  "button.bm7-hero-local-alert",
                  {
                    attr: { type: "button" },
                    title: "本地视频存在多版本或路径待确认，点击打开「本地视频关联」处理",
                    on: {
                      click: (ev) => {
                        ev.stopPropagation();
                        const openLinkerFn = actions.openLocalLinker || actions.openLocalDiagnostics;
                        openLinkerFn(item, () => applyItemMutation(item, {}));
                      }
                    }
                  },
                  [
                    icon("alert", 13),
                    local.hasMissingMedia
                      ? "路径待确认"
                      : local.suspectedParent
                      ? "文件夹待确认"
                      : local.duplicateCount > 0
                      ? `有重集 (${local.duplicateCount}集)`
                      : "本地视频待确认"
                  ]
                )
              : null,
            !info.next ? h("span.bm7-hero-local", [icon("flag", 13), "已看完最后一集"]) : null
          ]),
          episodeStrip(info, {
            onEpisodeClick: (ep, ev) =>
              actions.play && actions.play(item, local, ep, { triggerBtn: ev?.currentTarget || null, sourceRoot: themeRoot }),
            onEpisodeAlt: (ep) =>
              actions.openWatchSources
                ? actions.openWatchSources(item, ep, { sourceRoot: themeRoot })
                : actions.play && actions.play(item, local, ep, { forceDrawer: true, sourceRoot: themeRoot })
          })
        ]),
        actionsRowEl,
        quipBar,
        h("div.bm7-hero-foot", [
          activeScene === "downloaded" && local && (local.latestUnwatchedTimeMs || local.latestFileTimeMs)
            ? h("span", [
                icon("download", 13),
                `最新入库 ${formatRelative(toDate(local.latestUnwatchedTimeMs || local.latestFileTimeMs))}`
              ])
            : null,
          lastAt ? h("span", [icon("clock", 13), `上次更新 ${formatRelative(toDate(lastAt))}`]) : null,
          lastReview && (lastReview.text || lastReview.content)
            ? h("span.bm7-hero-quote", {
                text: `「${String(lastReview.text || lastReview.content).replace(/\s+/g, " ").trim().slice(0, 52)}」`,
                title: String(lastReview.text || lastReview.content).trim()
              })
            : null
        ])
      ]);

      // 原地零闪烁快速更新路径（同场景同番剧推进集数/撤回/打分/记一句时，不销毁封面、背景图与氛围色）
      const existingHero = heroArea.querySelector(":scope > .bm7-hero:not(.is-empty)");
      if (
        allowInPlace &&
        existingHero &&
        existingHero.dataset.heroKey === key &&
        existingHero.dataset.heroScene === activeScene
      ) {
        const existingMain = existingHero.querySelector(":scope > .bm7-hero-main");
        const existingPlate = existingMain && existingMain.querySelector(":scope > .bm7-hero-plate");
        const existingInfo = existingMain && existingMain.querySelector(":scope > .bm7-hero-info");
        if (existingMain && existingPlate && existingInfo) {
          existingPlate._heroItem = item;
          syncPlateBadges(existingPlate, pScore, pubScore, item);
          existingMain.replaceChild(infoCol, existingInfo);

          if (pendingEpStamp && pendingEpStamp.key === key) {
            const stamp = pendingEpStamp;
            pendingEpStamp = null;
            triggerEpisodeStamp(existingHero, stamp);
          }
          if (pendingQuipExpandKey === key) {
            pendingQuipExpandKey = null;
            const freshQuip = infoCol.querySelector(".bm7-hero-quip");
            if (freshQuip) animateQuipBarReveal(freshQuip, true);
          }

          const existingRail = existingHero.querySelector(":scope > nav.bm7-hero-rail");
          if (pool.length > 1) {
            const nextRail = buildOrUpdateRail(existingRail, curDef, pool, spotIdx);
            if (!existingRail) existingHero.appendChild(nextRail);
          } else if (existingRail) {
            existingRail.remove();
          }
          return;
        }
      }

      clear(heroArea);
      const enterCls = opts.animate && motionEnabled(host) && opts.transition !== "ink" ? "is-entering" : "";
      const hero = h("div.bm7-hero", {
        cls: enterCls,
        attr: { "data-hero-key": key, "data-hero-scene": activeScene }
      });
      applyAmbient(hero, coverUrl, item.name);
      hero.appendChild(h("div.bm7-hero-backdrop", coverUrl ? { style: { backgroundImage: `url("${coverUrl}")` } } : {}));
      hero.appendChild(h("div.bm7-hero-shade"));

      const plate = h("div.bm7-hero-plate.bm7-hero-cover", [coverEl(coverUrl, item.name)]);
      plate._heroItem = item;
      syncPlateBadges(plate, pScore, pubScore, item);
      plate.addEventListener("click", () => actions.openNote && actions.openNote(plate._heroItem));

      const main = h("div.bm7-hero-main", [plate, infoCol]);
      hero.appendChild(main);

      if (pool.length > 1) {
        hero.appendChild(buildOrUpdateRail(null, curDef, pool, spotIdx));
      }
      heroArea.appendChild(hero);
      if (pendingEpStamp && pendingEpStamp.key === key) {
        const stamp = pendingEpStamp;
        pendingEpStamp = null;
        triggerEpisodeStamp(hero, stamp);
      }
      if (pendingQuipExpandKey === key) {
        pendingQuipExpandKey = null;
        const freshQuip = hero.querySelector(".bm7-hero-quip");
        if (freshQuip) animateQuipBarReveal(freshQuip, true);
      }
      if (themeRoot._bm8GlowMotion && typeof themeRoot._bm8GlowMotion.refresh === "function") themeRoot._bm8GlowMotion.refresh();
    };

    if (opts.transition === "ink" && motionEnabled(host)) {
      inkPageSwap(heroArea, () => renderHeroDom(false), { dir: opts.dir || 1 });
    } else {
      renderHeroDom(Boolean(opts.inPlace));
    }
  };
  paintHero({ animate: false, inPlace: false });

  /* ---------------- 2. 洛琪希手记专属批注卡（仅手记主题渲染） ---------------- */
  const roxyArea = h("div.bm7-area-roxy");
  grid.appendChild(roxyArea);
  let roxyNoteCtrl = null;
  if (themeRoot.getAttribute("data-bm7-theme") === "roxy" && appearance.roxyArt !== false) {
    roxyNoteCtrl = renderRoxyHandbookCard(roxyArea, {
      items,
      localNewCount: downloadedPool.length,
      collapsed: Boolean(appearance.roxyNoteCollapsed),
      onCollapseChange: (collapsed) => {
        appearance.roxyNoteCollapsed = collapsed;
        if (typeof ctx.onAppearancePatch === "function") {
          ctx.onAppearancePatch({ roxyNoteCollapsed: collapsed });
        }
      }
    });
  }

  /* ---------------- 3. 次级板块按需挂载器（随机看一集 / 侧栏 / 个人片单） ---------------- */
  let pickPanelEl = null;
  const ensurePickPanelEl = () => {
    if (pickPanelEl) return pickPanelEl;
    pickPanelEl = panel("bm7-area-pick", { title: "随机看一集", sub: "在限定范围里抽一部" });
    pickPanelEl.dataset.stageSection = "pick";
    const notDropped = (it) => it.state !== "抛弃";
    renderRandomPicker(pickPanelEl._body, {
      kind: "anime",
      items,
      scope: ctx.pickScope || "queue",
      onScopeChange: ctx.onPickScopeChange,
      getCover,
      getKey,
      getTitle: (it) => it.name,
      scopes: [
        {
          id: "queue",
          label: "在看和想看",
          hint: "在看与想看，本地有片源的更容易抽中",
          filter: (list) => list.filter((it) => (it.state === "在看" || it.state === "想看") && notDropped(it)),
          weight: (it) => (getLocal(it) && getLocal(it).nextEpisodeFile ? 3 : 1) * (it.state === "在看" ? 1.4 : 1)
        },
        {
          id: "local",
          label: "本地有片源",
          hint: "本地已下载、还没看的下一集",
          filter: (list) => list.filter((it) => notDropped(it) && getLocal(it) && getLocal(it).nextEpisodeFile)
        },
        {
          id: "rewatch",
          label: "高分重温",
          hint: "看完且我的评分 8 分以上，随机重温一集",
          filter: (list) => list.filter((it) => it.state === "已看" && Number(it.personalScore) >= 8),
          weight: (it) => Math.max(1, Number(it.personalScore) - 7)
        },
        { id: "all", label: "全部", hint: "全部收藏（不含搁置）", filter: (list) => list.filter(notDropped) }
      ],
      describe: (it) => {
        const local = getLocal(it);
        const info = epInfo(it, local);
        const rewatch = it.state === "已看";
        const ep = rewatch ? Math.max(1, Math.ceil(Math.random() * (info.total || info.watched || 12))) : info.next || 1;
        it.__bm7PickEp = ep;
        const reasons = [];
        if (it.state === "在看") reasons.push(`在看 · 已看 ${info.watched}${info.total ? ` / ${info.total}` : ""} 集`);
        if (it.state === "想看") reasons.push("想看列表里的作品");
        if (rewatch) reasons.push(`我的评分 ${Number(it.personalScore).toFixed(1)} · 重温一集`);
        if (local && local.nextEpisodeFile) reasons.push(`本地已有第 ${info.next} 集`);
        return {
          headline: rewatch ? `重温第 ${ep} 集` : it.state === "想看" ? "从第 1 集开始" : `下一集是第 ${ep} 集`,
          reason: reasons.join(" · "),
          chips: [it.year, it.studio && String(it.studio).split(/[,，、/]/)[0]].filter(Boolean)
        };
      },
      actions: (it) => {
        const local = getLocal(it);
        const bgm = getBgmUrl(it);
        const targetEp = it.__bm7PickEp || 1;
        const hasLocalPlay = Boolean(local && local.nextEpisodeFile && actions.play && it.state !== "已看");
        const pickWatchAct =
          !hasLocalPlay && typeof ctx.peekWatchAction === "function" ? ctx.peekWatchAction(it, targetEp) : null;
        return [
          {
            label: hasLocalPlay ? "播放" : (pickWatchAct && pickWatchAct.label) || "在线看",
            icon: "play",
            variant: "primary",
            hidden: !actions.play,
            onClick: () => actions.play && actions.play(it, local, targetEp, { sourceRoot: themeRoot })
          },
          {
            label: "打开笔记",
            icon: "note",
            variant: actions.play ? "" : "primary",
            onClick: () => actions.openNote && actions.openNote(it)
          },
          {
            label: "Bangumi 详情",
            icon: "link",
            hidden: !bgm,
            onClick: () => actions.openWeb && actions.openWeb(it, bgm)
          }
        ];
      },
      emptyText: "这个范围里暂时没有作品。试试「全部」，或先把几部番标记为想看。"
    });
    return pickPanelEl;
  };
  if (sectionVis.pick !== false) {
    grid.appendChild(ensurePickPanelEl());
  }

  /* ---------------- 4. 看番记录（最近看番 · 在看进度 · 想看清单 · 我的口味，支持逐页/平铺切换） ---------------- */
  const focusItemInHeroOrOpen = (targetItem) => {
    if (!targetItem) return;
    const tKey = getKey(targetItem);
    const searchOrder = [activeScene, "watching", "downloaded", "seasonal"];
    const seen = new Set();
    for (const sc of searchOrder) {
      if (seen.has(sc)) continue;
      seen.add(sc);
      const def = sceneDefs.find((d) => d.value === sc);
      if (!def || !Array.isArray(def.pool)) continue;
      const idx = def.pool.findIndex((x) => getKey(x) === tKey);
      if (idx >= 0) {
        activeScene = sc;
        spotByScene[sc] = idx;
        currentHeroKeyByScene[sc] = tKey;
        quipOpenForKey = null;
        if (typeof ctx.onHeroSceneChange === "function") ctx.onHeroSceneChange(sc);
        paintHero({ animate: true, transition: "ink", dir: 1 });
        try {
          if (heroArea.getBoundingClientRect().top < -36) {
            heroArea.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        } catch (_e) {}
        return;
      }
    }
    if (actions.openNote) actions.openNote(targetItem);
  };

  const rhythmArea = h("div.bm7-area-rhythm");
  grid.appendChild(rhythmArea);
  const lensCtrl = renderWatchLensDeck(rhythmArea, {
    getItems: () => items,
    getEvents: () => events,
    getCover,
    lensMode: ctx.lensMode,
    onLensModeChange: ctx.onLensModeChange,
    lensPage: ctx.lensPage,
    onLensPageChange: ctx.onLensPageChange,
    addNew: ctx.addNew,
    openDetail: (it) => actions.openNote && actions.openNote(it),
    onFocusSelect: (it) => focusItemInHeroOrOpen(it),
    jumpToLibrary: ({ state, tag, q } = {}) => {
      if (typeof actions.openCatalog === "function") {
        actions.openCatalog(tag || q || "", state || "all");
      }
    },
    openStats: () => openAnimeInsightsDrawer(themeRoot, ctx, "works")
  });

  /* ---------------- 5. 侧栏：关注直播间 + 看番动态 + 洛琪希物理双平面扒边交互小人 ---------------- */
  let sideEl = null;
  let livePanelEl = null;
  let feedPanelEl = null;
  let feedScroll = null;
  let roxyPanelRigCtrl = null;

  const unwrapAllRoxySlotsInSide = () => {
    if (!sideEl) return;
    let guard = 0;
    while (guard < 8) {
      const slot = sideEl.querySelector(".bm8-roxy-panel-slot");
      if (!slot) break;
      unwrapRoxyPanelSlot(slot);
      guard += 1;
    }
  };

  const destroyRoxySideRig = () => {
    if (themeRoot && themeRoot._roxyRigCtrl && typeof themeRoot._roxyRigCtrl.destroy === "function") {
      try {
        themeRoot._roxyRigCtrl.destroy();
      } catch (_) {}
      themeRoot._roxyRigCtrl = null;
    }
    if (host && host._roxyRigCtrl && typeof host._roxyRigCtrl.destroy === "function") {
      try {
        host._roxyRigCtrl.destroy();
      } catch (_) {}
      host._roxyRigCtrl = null;
    }
    roxyPanelRigCtrl = null;
    unwrapAllRoxySlotsInSide();
  };
  destroyRoxySideRig();

  const paintFeedTimeline = () => {
    if (!feedScroll) return;
    renderFeed(feedScroll, events, {
      kind: "anime",
      limit: 40,
      onOpen: (ev) => {
        const it = items.find((x) => getKey(x) === ev.key);
        if (it && actions.openNote) actions.openNote(it);
      }
    });
  };

  const ensureSideEl = () => {
    if (!sideEl) sideEl = h("aside.bm7-area-side");
    if (!sideEl.isConnected) grid.appendChild(sideEl);
    return sideEl;
  };
  const ensureLivePanelEl = () => {
    if (!ctx.live) return null;
    if (!livePanelEl) {
      livePanelEl = panel("bm7-panel-live", { title: "关注直播间" });
      livePanelEl.dataset.stageSection = "live";
      renderLiveRooms(livePanelEl._body, ctx.live);
    }
    return livePanelEl;
  };
  const ensureFeedPanelEl = () => {
    if (!feedPanelEl) {
      feedPanelEl = panel("bm7-panel-feed", { title: "看番动态" });
      feedPanelEl.dataset.stageSection = "feed";
      feedScroll = h("div.bm7-feed-scroll");
      feedPanelEl._body.appendChild(feedScroll);
      paintFeedTimeline();
    }
    return feedPanelEl;
  };

  const syncRoxySideRig = () => {
    destroyRoxySideRig();
    if (!sideEl || !sideEl.isConnected) return;
    if (!isMobileEnv() && themeRoot.getAttribute("data-bm7-theme") === "roxy" && appearance.roxyArt !== false) {
      const topSidePanel = sideEl.querySelector(":scope > .bm7-panel:not(.bm7-section-leaving)");
      if (topSidePanel) {
        roxyPanelRigCtrl = mountRoxyPanelRig(topSidePanel, {
          hatOn: Boolean(appearance.roxyHat),
          gazeOn: appearance.roxyGaze !== false,
          motionOn: appearance.motion !== false && appearance.motionLevel !== "off",
          onToggleHat: (nextHat) => {
            appearance.roxyHat = Boolean(nextHat);
            if (typeof ctx.onAppearancePatch === "function") {
              ctx.onAppearancePatch({ roxyHat: Boolean(nextHat) });
            }
          }
        });
        themeRoot._roxyRigCtrl = roxyPanelRigCtrl;
        host._roxyRigCtrl = roxyPanelRigCtrl;
      }
    }
  };

  const mountLiveIntoSide = () => {
    const el = ensureLivePanelEl();
    if (!el) return null;
    const s = ensureSideEl();
    destroyRoxySideRig();
    if (feedPanelEl && feedPanelEl.parentElement === s) {
      s.insertBefore(el, feedPanelEl);
    } else if (el.parentElement !== s) {
      s.appendChild(el);
    }
    return el;
  };
  const mountFeedIntoSide = () => {
    const el = ensureFeedPanelEl();
    if (!el) return null;
    const s = ensureSideEl();
    destroyRoxySideRig();
    if (el.parentElement !== s) {
      s.appendChild(el);
    }
    return el;
  };

  if (Boolean(ctx.live && sectionVis.live !== false)) {
    mountLiveIntoSide();
  }
  if (sectionVis.feed !== false) {
    mountFeedIntoSide();
  }
  syncRoxySideRig();

  /* ---------------- 6. 个人片单与智能筛选 ---------------- */
  let listsAreaEl = null;
  const ensureListsAreaEl = () => {
    if (!ctx.lists) return null;
    if (!listsAreaEl) {
      listsAreaEl = h("div.bm7-area-lists");
      listsAreaEl.dataset.stageSection = "lists";
      renderLists(listsAreaEl, ctx.lists);
    }
    return listsAreaEl;
  };
  if (Boolean(ctx.lists && sectionVis.lists !== false)) {
    const el = ensureListsAreaEl();
    if (el) grid.appendChild(el);
  }

  /* ---------------- 7. 版面显示原地显隐 + 6 主题融合编排器 + 智能视口滚动 ---------------- */
  const getScrollViewportBounds = (el) => {
    let cur = el && el.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      try {
        const st = window.getComputedStyle(cur);
        if (/(auto|scroll|overlay)/.test(st.overflowY || "") && cur.scrollHeight > cur.clientHeight + 8) {
          const r = cur.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom };
        }
      } catch (_) {}
      cur = cur.parentElement;
    }
    return {
      top: 0,
      bottom: window.innerHeight || document.documentElement.clientHeight || 800
    };
  };

  const isSectionInViewport = (el) => {
    if (!el || !el.isConnected) return false;
    try {
      const r = el.getBoundingClientRect();
      if (r.height <= 0 || r.width <= 0) return false;
      const vp = getScrollViewportBounds(el);
      const visibleTop = Math.max(r.top, vp.top);
      const visibleBottom = Math.min(r.bottom, vp.bottom);
      const visibleH = visibleBottom - visibleTop;
      return visibleH >= Math.min(96, Math.max(40, r.height * 0.45));
    } catch (_) {
      return false;
    }
  };

  const getMountedSectionEl = (key) => {
    if (key === "pick") return pickPanelEl && pickPanelEl.isConnected ? pickPanelEl : null;
    if (key === "live") return livePanelEl && livePanelEl.isConnected ? livePanelEl : null;
    if (key === "feed") return feedPanelEl && feedPanelEl.isConnected ? feedPanelEl : null;
    if (key === "lists") return listsAreaEl && listsAreaEl.isConnected ? listsAreaEl : null;
    return null;
  };

  const mountSectionByKey = (key) => {
    let el = null;
    if (key === "pick") {
      el = ensurePickPanelEl();
      if (!el.isConnected) grid.appendChild(el);
    } else if (key === "live") {
      el = mountLiveIntoSide();
    } else if (key === "feed") {
      el = mountFeedIntoSide();
    } else if (key === "lists") {
      el = ensureListsAreaEl();
      if (el && !el.isConnected) grid.appendChild(el);
    }
    if (el) el.classList.remove("bm7-section-leaving");
    return el;
  };

  const detachSectionByKey = (key) => {
    const el = getMountedSectionEl(key);
    if (key === "live" || key === "feed") {
      destroyRoxySideRig();
    }
    if (el) {
      el.classList.remove("bm7-section-leaving", "bm7-section-entering", "bm7-section-spotlight");
      el.remove();
    }
    if ((key === "live" || key === "feed") && sideEl && sideEl.isConnected) {
      unwrapAllRoxySlotsInSide();
      if (sideEl.querySelectorAll(":scope > .bm7-panel").length === 0) {
        sideEl.remove();
      }
    }
  };

  const sectionChoreo = createSectionChoreographer({
    host,
    themeRoot,
    grid,
    getSideEl: () => sideEl,
    getSectionEl: getMountedSectionEl,
    getSectionVis: () => sectionVis,
    mountSection: mountSectionByKey,
    detachSection: detachSectionByKey,
    syncGridClasses: syncGridSectionClasses,
    syncRoxyRig: syncRoxySideRig,
    getRoxyRig: () => themeRoot._roxyRigCtrl || roxyPanelRigCtrl || null,
    refreshGlow: () => {
      if (themeRoot._bm8GlowMotion && typeof themeRoot._bm8GlowMotion.refresh === "function") {
        themeRoot._bm8GlowMotion.refresh();
      }
    },
    getLayoutBtnEl: () => stage.querySelector(".bm7-stage-layout-btn"),
    isInViewport: isSectionInViewport,
    scrollIntoView: (el, behavior) => {
      try {
        el.scrollIntoView({ behavior: behavior === "auto" ? "auto" : "smooth", block: "center" });
      } catch (_) {}
    }
  });
  if (host) host._bm7SectionChoreo = sectionChoreo;
  if (themeRoot) themeRoot._bm7SectionChoreo = sectionChoreo;

  toggleHomeSectionInPlace = async (key, nextVisible, opts = {}) => {
    const on = Boolean(nextVisible);
    sectionVis[key] = on;
    updateLayoutButtonsText(on ? 1 : -1);

    if (typeof ctx.onHomeStageSectionsChange === "function") {
      ctx.onHomeStageSectionsChange(Object.assign({}, sectionVis)).catch(() => {});
    }

    if (on) {
      sectionChoreo.show(key, opts);
    } else {
      sectionChoreo.hide(key, opts);
    }
  };

  showAllHomeSectionsInPlace = async (opts = {}) => {
    const keys = ["live", "pick", "feed", "lists"];
    const newlyShown = keys.filter((k) => sectionVis[k] === false);
    for (const k of keys) {
      sectionVis[k] = true;
    }
    updateLayoutButtonsText(1);
    if (typeof ctx.onHomeStageSectionsChange === "function") {
      ctx.onHomeStageSectionsChange(Object.assign({}, sectionVis)).catch(() => {});
    }
    sectionChoreo.showAll(newlyShown, opts);
  };

  if (themeRoot._bm8GlowMotion && typeof themeRoot._bm8GlowMotion.refresh === "function") {
    themeRoot._bm8GlowMotion.refresh();
  }

  applyItemMutation = (_mutatedItem, _updates = {}) => {
    mutationSeq += 1;
    events = normalizeEvents(typeof ctx.getEvents === "function" ? ctx.getEvents() : ctx.events || []);
    recomputePools(true);
    paintHero({ inPlace: true });
    if (roxyNoteCtrl && typeof roxyNoteCtrl.updateNotes === "function") {
      roxyNoteCtrl.updateNotes(items, downloadedPool.length);
    }
    if (lensCtrl && typeof lensCtrl.update === "function") {
      lensCtrl.update(items, events);
    }
    paintFeedTimeline();
    if (themeRoot._bm8GlowMotion && typeof themeRoot._bm8GlowMotion.refresh === "function") {
      themeRoot._bm8GlowMotion.refresh();
    }
  };

  const controller = {
    el: stage,
    applyItemMutation,
    openInsights: (tab) => openAnimeInsightsDrawer(themeRoot, ctx, tab),
    switchScene: (nextVal) => {
      if (!sceneDefs.some((s) => s.value === nextVal)) return;
      activeScene = nextVal;
      quipOpenForKey = null;
      if (typeof ctx.onHeroSceneChange === "function") ctx.onHeroSceneChange(nextVal);
      paintHero({ animate: true, transition: "ink", dir: 1 });
    },
    toggleSection: (key, val, opts) => toggleHomeSectionInPlace(key, val, opts),
    cancelAll: () => sectionChoreo.cancelAll(),
    refresh(next) {
      sectionChoreo.cancelAll();
      if (next && Array.isArray(next.items)) items = next.items;
      return renderAnimeStage(
        host,
        Object.assign(
          {},
          ctx,
          {
            heroScene: activeScene,
            homeStageSections: Object.assign({}, sectionVis)
          },
          next || {}
        )
      );
    }
  };
  host._bm7StageController = controller;
  return controller;
}

module.exports = {
  renderAnimeStage,
  openAnimeInsightsDrawer,
  epInfo,
  episodeStrip
};
