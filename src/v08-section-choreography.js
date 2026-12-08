/**
 * v0.9.9 · 首页「版面显示」四大板块开合编排器 + 每日高频 P0 微动效
 * ---------------------------------------------------------------------------------------------
 * 统一语法：动作 = ① 容器动词（整张卡怎么离开/到来） + ② 元素小戏（头像/牌/行/封面各自反应）
 *                 + ③ 邻居补位手感（FLIP） + ④ 尾韵（pointer-events:none，≤ 1.2s）
 *
 *   roxy   洛琪希手记：羊皮卷自下而上卷起 → 水滴封蜡 → 化作水纹；头像水珠坠落、水系活字偏旁逸出；探头小人同槽位换乘
 *   paper  暖色纸本  ：沿上边缘 3D 对折 + 暖棕背影 + 压痕线 + 窗边树影掠过；纯实体纸感零发光
 *   glow   封面柔光  ：熄灯收光，封面主色光珠沿弧线飞回「版面显示」按钮；展开时从按钮弹出光珠落地显影
 *   cinema 夜间影院  ：上下遮幅向中线合拢 → 琥珀中缝光线闪两下熄灭 → 光束微尘
 *   cel    晴空画集  ：赛璐璐片揭离背景再侧向抽出 + 网点缩放；prism / veil / ripple 三态光学联动
 *   follow 跟随 Obsidian：原生折叠块（标题不动正文平收、行错峰淡出、零尾韵）
 *
 * 刚性机制：WAAPI 驱动（可取消/零定时器类名）· 离场托管（真实节点就地 absolute，不克隆）· FLIP 邻居补位
 *           （宽度变化 > 6% 用 clip-path 顺展，不拉伸文字）· 离屏展开先滚屏、进入视口再点火
 *           · 每板块独立运行实例 + 中途掉头（commit 视觉快照）· 精灵预算 10 / 窄窗 5 · 三档严格分治
 */
"use strict";

const { h, motionTier } = require("./v07-core.js");
const { isMobileEnv } = require("./platform-env.js");

const lensMod = () => {
  try {
    return require("./v08-motion-and-lens.js");
  } catch (_) {
    return {};
  }
};
const roxyArtMod = () => {
  try {
    return require("./v07-roxy-art.js");
  } catch (_) {
    return {};
  }
};

const SECTION_ORDER = ["live", "pick", "feed", "lists"];
const SIDE_KEYS = new Set(["live", "feed"]);
const THEME_IDS = new Set(["follow", "paper", "glow", "cinema", "roxy", "cel"]);
const ANIM_ID = "bm8sc";
const FULL_INSET = "inset(-24px -24px -24px -24px)";

const SEL = {
  liveRows: ".bm7-live-room",
  liveAvatar: ".bm7-live-avatar",
  liveBadge: ".bm7-live-badge.is-live",
  liveThumb: ".bm7-live-thumb img",
  livePulse: ".bm7-live-pulse",
  pickDeck: ".bm7-pick-deck",
  pickCards: ".bm7-pick-card",
  pickHalo: ".bm7-pick-halo",
  pickFront: ".bm7-pick-card.is-front",
  feedRows: ".bm7-feed-item",
  feedDots: ".bm7-feed-dot",
  feedList: ".bm7-feed-list",
  listCards: ".bm7-pl-card, .bm7-fl-card"
};

const NEIGHBOR_TIMING = {
  roxy: { dur: 420, ease: "cubic-bezier(.3,.7,.2,1)", overshoot: 2 },
  paper: { dur: 400, ease: "cubic-bezier(.45,0,.2,1)" },
  glow: { dur: 460, ease: "cubic-bezier(.4,0,.2,1)" },
  cinema: { dur: 420, ease: "cubic-bezier(.7,0,.3,1)" },
  cel: { dur: 420, ease: "cubic-bezier(.2,.9,.25,1)", lift: 1 },
  follow: { dur: 380, ease: "cubic-bezier(.2,0,0,1)" },
  lite: { dur: 180, ease: "cubic-bezier(.2,0,0,1)" }
};

const RADICALS = {
  live: ["氵", "播", "录", "·"],
  feed: ["氵", "记", "·", "〜"],
  pick: ["氵", "抽", "·"],
  lists: ["氵", "单", "·"]
};

const STAR_SVG =
  '<svg viewBox="0 0 16 16" width="100%" height="100%"><path d="M8 1 L9.6 6.4 L15 8 L9.6 9.6 L8 15 L6.4 9.6 L1 8 L6.4 6.4 Z"/></svg>';
const FEATHER_SVG =
  '<svg viewBox="0 0 40 16" width="100%" height="100%"><path d="M2 12 C12 2 26 1 38 4 C27 7 16 10 2 12 Z" fill="rgba(255,255,255,.92)"/><path d="M4 11.5 C15 7 25 5 36 4.4" stroke="rgba(170,205,235,.9)" stroke-width=".8" fill="none"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 14 14" width="100%" height="100%"><path d="M2.5 7.6 L5.6 10.4 L11.6 3.4" pathLength="1"/></svg>';

/* ============================== 通用小工具 ============================== */

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (_) {
    return false;
  }
}

function tierOf(el) {
  if (prefersReducedMotion()) return "off";
  try {
    const t = motionTier(el);
    return t === "lite" || t === "off" ? t : "full";
  } catch (_) {
    return "full";
  }
}

function rootOf(el) {
  return (el && el.closest && el.closest(".bm7-root")) || null;
}

function themeOf(root) {
  const t = root && root.getAttribute ? root.getAttribute("data-bm7-theme") : "";
  return THEME_IDS.has(t) ? t : "follow";
}

function celFxOf(root) {
  const raw = root && root.getAttribute ? root.getAttribute("data-bm8-cel-fx") : "";
  if (raw === "veil" || raw === "sheen") return "veil";
  if (raw === "ripple" || raw === "louvers") return "ripple";
  return "prism";
}

function baseT(el) {
  try {
    const t = getComputedStyle(el).transform;
    return t && t !== "none" ? t : "";
  } catch (_) {
    return "";
  }
}

/** 局部坐标追加：`${base} extra` */
function post(b, extra) {
  return `${b} ${extra}`.trim();
}

function vh() {
  return window.innerHeight || document.documentElement.clientHeight || 800;
}

function rectInView(r, margin = 0) {
  return r && r.width > 0 && r.height > 0 && r.bottom > -margin && r.top < vh() + margin;
}

function nodeInView(node, margin = 0) {
  try {
    return rectInView(node.getBoundingClientRect(), margin);
  } catch (_) {
    return false;
  }
}

function q(root, sel, max = 6, visibleOnly = true) {
  if (!root || !root.querySelectorAll) return [];
  const out = [];
  for (const n of Array.from(root.querySelectorAll(sel))) {
    if (out.length >= max) break;
    if (visibleOnly && !nodeInView(n, 40)) continue;
    out.push(n);
  }
  return out;
}

function readVisual(el) {
  try {
    const cs = getComputedStyle(el);
    return {
      opacity: Number(cs.opacity),
      transform: cs.transform && cs.transform !== "none" ? cs.transform : "",
      clip: cs.clipPath && cs.clipPath !== "none" ? cs.clipPath : ""
    };
  } catch (_) {
    return { opacity: 1, transform: "", clip: "" };
  }
}

function fullShapeFor(clip) {
  if (!clip) return "";
  if (/^inset\(/.test(clip)) return FULL_INSET;
  if (/^circle\(/.test(clip)) return "circle(150% at 50% 50%)";
  return "";
}

function rawAnimate(el, frames, timing) {
  if (!el || typeof el.animate !== "function") return null;
  try {
    const a = el.animate(frames, Object.assign({ fill: "both" }, timing));
    a.id = ANIM_ID;
    return a;
  } catch (_) {
    return null;
  }
}

function safeCancel(a) {
  try {
    if (a) a.cancel();
  } catch (_) {}
}

/* ============================== 板块开合编排器 ============================== */

function createSectionChoreographer(opts = {}) {
  const o = opts || {};
  const host = o.host || null;
  const grid = o.grid || null;
  const themeRoot = o.themeRoot || rootOf(host) || rootOf(grid) || host;

  const call = (fn, ...args) => {
    if (typeof fn !== "function") return undefined;
    try {
      return fn(...args);
    } catch (e) {
      try {
        console.warn("[bm8-choreo]", e);
      } catch (_) {}
      return undefined;
    }
  };
  const getSideEl = () => call(o.getSideEl) || null;
  const getSectionEl = (k) => call(o.getSectionEl, k) || null;
  const getVis = () => call(o.getSectionVis) || {};
  const liveRig = () => {
    const r = call(o.getRoxyRig);
    return r && r.el && r.el.isConnected ? r : null;
  };
  const stageEl = () => (grid && grid.closest && grid.closest(".bm7-stage")) || (grid && grid.parentElement) || host;
  const tierNow = () => tierOf(themeRoot || host || grid);
  const themeNow = () => themeOf(themeRoot);
  const celFxNow = () => celFxOf(themeRoot);
  const isInView = (el) => {
    if (typeof o.isInViewport === "function") {
      try {
        return Boolean(o.isInViewport(el));
      } catch (_) {}
    }
    return nodeInView(el);
  };
  const doScroll = (el, behavior) => {
    if (typeof o.scrollIntoView === "function") {
      call(o.scrollIntoView, el, behavior);
      return;
    }
    try {
      el.scrollIntoView({ behavior, block: "center" });
    } catch (_) {}
  };

  const runs = new Map();
  const flipAnims = new Set();
  const allSprites = new Set();
  const groups = new Set();
  let layer = null;
  let layerOrigin = { x: 0, y: 0 };
  let runSeq = 0;
  let settleTid = 0;

  const isNarrow = () => {
    try {
      if (isMobileEnv()) return true;
    } catch (_) {}
    const s = stageEl();
    return Boolean(s && s.clientWidth && s.clientWidth < 720);
  };
  const runBudget = () => (isNarrow() ? 5 : 10);
  const globalBudget = () => (isNarrow() ? 10 : 20);

  /* ---------- 运行实例 ---------- */
  function newRun(key, kind, tier) {
    const run = {
      id: ++runSeq,
      key,
      kind,
      tier,
      el: null,
      ghost: null,
      anims: new Set(),
      fxAnims: new Set(),
      verbDone: false,
      timers: new Set(),
      sprites: new Set(),
      spriteCount: 0,
      styles: new Map(),
      committed: false,
      cancelled: false,
      done: false,
      finalized: false,
      hold: null,
      io: null
    };
    runs.set(key, run);
    return run;
  }

  function A(run, el, frames, timing) {
    if (!el || (run && run.cancelled)) return null;
    const a = rawAnimate(el, frames, timing);
    if (a && run) {
      // 精灵与按钮余光属于“尾韵”，不随板块收尾一起被取消，只在打断时清理
      const isFx = el.classList && (el.classList.contains("bm8-sc-sprite") || el.classList.contains("bm7-stage-layout-btn"));
      (isFx ? run.fxAnims : run.anims).add(a);
    }
    return a;
  }

  function whenAnimsDone(run, cb, maxMs) {
    let called = false;
    const go = () => {
      if (called || run.cancelled) return;
      called = true;
      cb();
    };
    const list = Array.from(run.anims).map((a) => (a && a.finished ? a.finished.then(() => {}, () => {}) : Promise.resolve()));
    Promise.all(list).then(go, go);
    T(run, go, maxMs);
  }

  function markVerbDone(run) {
    run.verbDone = true;
    queueSettle();
  }

  function T(run, fn, ms) {
    if (!run) return 0;
    const t = setTimeout(() => {
      run.timers.delete(t);
      if (!run.cancelled) fn();
    }, Math.max(0, ms || 0));
    run.timers.add(t);
    return t;
  }

  function setS(run, el, obj) {
    if (!el || !el.style) return;
    let saved = run.styles.get(el);
    if (!saved) {
      saved = {};
      run.styles.set(el, saved);
    }
    for (const [prop, val] of Object.entries(obj)) {
      if (!(prop in saved)) {
        saved[prop] = [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)];
      }
      el.style.setProperty(prop, val);
    }
  }

  function restoreStyles(run) {
    for (const [el, saved] of run.styles) {
      for (const [prop, [val, prio]] of Object.entries(saved)) {
        if (val) el.style.setProperty(prop, val, prio || "");
        else el.style.removeProperty(prop);
      }
    }
    run.styles.clear();
  }

  /* ---------- 精灵层（覆盖 .bm7-stage，overflow 裁切 → 0px 横向溢出） ---------- */
  function ensureLayer() {
    const s = stageEl();
    if (!s) return null;
    if (!layer || layer.parentNode !== s) {
      if (layer && layer.parentNode) layer.remove();
      layer = h("div.bm8-sc-layer", { attr: { "aria-hidden": "true" } });
      s.appendChild(layer);
    }
    // 经验校准：不猜包含块规则（container-type / position），直接按实测偏移对齐舞台
    layer.style.left = "0px";
    layer.style.top = "0px";
    const sr = s.getBoundingClientRect();
    const lr = layer.getBoundingClientRect();
    layer.style.left = `${(sr.left - lr.left).toFixed(1)}px`;
    layer.style.top = `${(sr.top - lr.top).toFixed(1)}px`;
    layer.style.width = `${Math.max(0, sr.width).toFixed(1)}px`;
    layer.style.height = `${Math.max(0, sr.height).toFixed(1)}px`;
    layerOrigin = { x: sr.left, y: sr.top };
    return layer;
  }

  function toLayer(r) {
    return { left: r.left - layerOrigin.x, top: r.top - layerOrigin.y, width: r.width, height: r.height };
  }

  function dropSprite(run, sp) {
    if (run && run.sprites.delete(sp)) {
      run.spriteCount = Math.max(0, run.spriteCount - 1);
    }
    allSprites.delete(sp);
    if (sp && sp.parentNode) sp.remove();
  }

  /** box 为舞台层坐标 { left, top, width, height } */
  function spawn(run, cls, box, so = {}) {
    if (!run || run.cancelled) return null;
    if (run.spriteCount >= runBudget() || allSprites.size >= globalBudget()) return null;
    if (!layer || !layer.isConnected) ensureLayer();
    if (!layer) return null;
    const sp = h("div.bm8-sc-sprite", { cls, attr: { "aria-hidden": "true" } });
    if (so.html) sp.innerHTML = so.html;
    if (so.text) sp.textContent = so.text;
    sp.style.left = `${(box.left || 0).toFixed(1)}px`;
    sp.style.top = `${(box.top || 0).toFixed(1)}px`;
    if (box.width != null) sp.style.width = `${Math.max(0, box.width).toFixed(1)}px`;
    if (box.height != null) sp.style.height = `${Math.max(0, box.height).toFixed(1)}px`;
    if (so.style) Object.assign(sp.style, so.style);
    layer.appendChild(sp);
    run.sprites.add(sp);
    run.spriteCount += 1;
    allSprites.add(sp);
    const life = Math.min(1400, Math.max(120, so.life || 900));
    setTimeout(() => dropSprite(run, sp), life);
    return sp;
  }

  /* ---------- FLIP 邻居补位 ---------- */
  function neighborTargets(sideMode, exclude) {
    const list = [];
    const side = getSideEl();
    const skip = (n) =>
      !n ||
      exclude.has(n) ||
      !n.classList ||
      n.classList.contains("bm8-sc-ghost") ||
      n.classList.contains("bm7-section-leaving") ||
      n.classList.contains("bm8-sc-layer") ||
      n.__bm8scEntering;
    if (grid) {
      for (const ch of Array.from(grid.children)) {
        if (skip(ch)) continue;
        if (sideMode && ch === side) continue;
        list.push(ch);
      }
    }
    if (sideMode && side) {
      for (const ch of Array.from(side.children)) {
        if (!ch.classList) continue;
        const panel = ch.classList.contains("bm8-roxy-panel-slot") ? ch.querySelector(":scope > .bm7-panel") : ch;
        if (!panel || skip(panel) || skip(ch)) continue;
        if (!panel.classList.contains("bm7-panel")) continue;
        list.push(panel);
      }
    }
    return list;
  }

  function captureFirst(targets) {
    const out = [];
    for (const el of targets) {
      try {
        if (!el.isConnected || !el.getClientRects().length) continue;
        out.push({ el, r: el.getBoundingClientRect() });
      } catch (_) {}
    }
    return out;
  }

  function cancelFlips() {
    flipAnims.forEach(safeCancel);
    flipAnims.clear();
  }

  function playFlips(firsts, tm) {
    if (!tm) return;
    const H = vh();
    let n = 0;
    for (const f of firsts) {
      if (n >= 8) break;
      const el = f.el;
      if (!el.isConnected) continue;
      let l;
      try {
        l = el.getBoundingClientRect();
      } catch (_) {
        continue;
      }
      const off = (r) => r.bottom < -200 || r.top > H + 200;
      if (off(f.r) && off(l)) continue;
      const dx = f.r.left - l.left;
      const dy = f.r.top - l.top;
      const dw = l.width - f.r.width;
      const dh = l.height - f.r.height;
      const gw = dw > 2 && dw / Math.max(1, f.r.width) > 0.06 ? dw : 0;
      const gh = dh > 2 ? dh : 0;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && !gw && !gh) continue;
      const b = baseT(el);
      const f0 = { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) ${b}`.trim() };
      const fEnd = { transform: `translate(0px, 0px) ${b}`.trim() };
      if (gw || gh) {
        f0.clipPath = `inset(-240px ${gw.toFixed(1)}px ${gh.toFixed(1)}px -240px)`;
        fEnd.clipPath = "inset(-240px 0px 0px -240px)";
      }
      const frames = [f0];
      if (tm.overshoot && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
        const ox = -Math.sign(dx) * Math.min(tm.overshoot, Math.abs(dx) * 0.05);
        const oy = -Math.sign(dy) * Math.min(tm.overshoot, Math.abs(dy) * 0.05);
        const mid = { offset: 0.8, transform: `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) ${b}`.trim() };
        if (fEnd.clipPath) mid.clipPath = fEnd.clipPath;
        frames.push(mid);
      } else if (tm.lift && Math.abs(dy) > 6) {
        const mid = { offset: 0.82, transform: `translate(0px, -${tm.lift}px) ${b}`.trim() };
        if (fEnd.clipPath) mid.clipPath = fEnd.clipPath;
        frames.push(mid);
      }
      frames.push(fEnd);
      const a = rawAnimate(el, frames, { duration: tm.dur, easing: tm.ease, fill: "none" });
      if (a) {
        a.id = `${ANIM_ID}-flip`;
        flipAnims.add(a);
        a.onfinish = () => flipAnims.delete(a);
        a.oncancel = () => flipAnims.delete(a);
      }
      n += 1;
    }
  }

  const neighborTiming = (theme, tier) => (tier === "lite" ? NEIGHBOR_TIMING.lite : NEIGHBOR_TIMING[theme] || NEIGHBOR_TIMING.follow);

  /* ---------- 视口锚定（页底收起时不让滚动条上弹） ---------- */
  function scrollSave() {
    const lens = lensMod();
    const s = stageEl();
    if (!s || typeof lens.captureScrollAncestors !== "function") return null;
    try {
      if (typeof lens.clearViewportScrollCushion === "function") lens.clearViewportScrollCushion(s);
      return lens.captureScrollAncestors(s);
    } catch (_) {
      return null;
    }
  }
  function scrollRestore(saved) {
    if (!saved) return;
    const lens = lensMod();
    const s = stageEl();
    try {
      if (s && typeof lens.applyViewportScrollCushion === "function") lens.applyViewportScrollCushion(s, saved, s.offsetHeight);
      if (typeof lens.restoreScrollAncestors === "function") lens.restoreScrollAncestors(saved);
    } catch (_) {}
  }

  /* ---------- 离场托管：真实节点就地 absolute ---------- */
  function ghostify(run, el, rect) {
    setS(run, el, {
      position: "absolute",
      left: "0px",
      top: "0px",
      margin: "0px",
      width: `${rect.width.toFixed(2)}px`,
      height: `${rect.height.toFixed(2)}px`,
      "max-width": "none",
      "min-height": "0px",
      "box-sizing": "border-box",
      "z-index": "6",
      "pointer-events": "none",
      "grid-area": "auto",
      flex: "none"
    });
    let r0;
    try {
      r0 = el.getBoundingClientRect();
    } catch (_) {
      r0 = rect;
    }
    el.style.setProperty("left", `${(rect.left - r0.left).toFixed(2)}px`);
    el.style.setProperty("top", `${(rect.top - r0.top).toFixed(2)}px`);
    el.classList.add("bm7-section-leaving", "bm8-sc-ghost");
    run.ghost = el;
  }

  function findOtherSidePanel(side, el) {
    if (!side) return null;
    const cands = Array.from(side.querySelectorAll(":scope > .bm7-panel, :scope > .bm8-roxy-panel-slot > .bm7-panel"));
    return cands.find((p) => p !== el && !p.classList.contains("bm7-section-leaving") && !p.classList.contains("bm8-sc-ghost")) || null;
  }

  function sideHasPanels() {
    const side = getSideEl();
    if (!side || !side.isConnected) return false;
    return Boolean(findOtherSidePanel(side, null));
  }

  /* ---------- 洛琪希：所有运行结束后兜底升回，永不卡在沉底 ---------- */
  function queueSettle() {
    if (settleTid) clearTimeout(settleTid);
    settleTid = setTimeout(() => {
      settleTid = 0;
      for (const r of runs.values()) {
        if (!r.verbDone) return;
      }
      const r = liveRig();
      if (!r || typeof r.getPose !== "function" || !r.getPose()) return;
      if (tierNow() !== "off" && typeof r.playReaction === "function") r.playReaction("peek-settle");
      else if (typeof r.resetPose === "function") r.resetPose();
    }, 30);
  }

  function endRun(run) {
    run.done = true;
    run.verbDone = true;
    if (runs.get(run.key) === run) runs.delete(run.key);
    queueSettle();
  }

  /* ---------- 收尾 ---------- */
  function finalizeHide(run) {
    if (run.finalized) return;
    run.finalized = true;
    run.anims.forEach(safeCancel);
    run.anims.clear();
    const target = run.removeTarget || run.ghost || run.el;
    [run.el, run.ghost].forEach((n) => n && n.classList && n.classList.remove("bm7-section-leaving", "bm8-sc-ghost"));
    restoreStyles(run);
    const saved = scrollSave();
    if (run.manualRemove && target) {
      if (target.parentNode) target.remove();
      if (SIDE_KEYS.has(run.key) && !sideHasPanels()) call(o.detachSection, run.key);
    } else {
      call(o.detachSection, run.key);
    }
    call(o.syncGridClasses);
    if (run.resync) call(o.syncRoxyRig);
    call(o.refreshGlow);
    scrollRestore(saved);
  }

  function finishHide(run) {
    if (run.cancelled || run.finalized) return;
    finalizeHide(run);
    endRun(run);
  }

  function finishShow(run) {
    if (run.cancelled || run.done) return;
    if (run.hold) safeCancel(run.hold);
    run.hold = null;
    run.anims.forEach(safeCancel);
    run.anims.clear();
    if (run.el) run.el.__bm8scEntering = false;
    restoreStyles(run);
    endRun(run);
  }

  function hardHide(key) {
    call(o.detachSection, key);
    call(o.syncGridClasses);
    call(o.syncRoxyRig);
    call(o.refreshGlow);
  }

  function hardShow(key, sopts) {
    call(o.syncGridClasses);
    const el = call(o.mountSection, key);
    call(o.syncRoxyRig);
    call(o.refreshGlow);
    if (el && !isInView(el)) {
      call(sopts && sopts.closePopover);
      doScroll(el, "auto");
    }
    return el;
  }

  /** mode: "reverse"（同板块反向请求，返回视觉快照供中途掉头）| "finish"（直接跳到意图终态） */
  function killRun(run, mode) {
    if (!run || run.done) return null;
    let snap = null;
    const target = run.ghost || run.el;
    if (mode === "reverse" && target && target.isConnected && run.committed) snap = readVisual(target);
    run.cancelled = true;
    run.done = true;
    if (runs.get(run.key) === run) runs.delete(run.key);
    run.timers.forEach((t) => clearTimeout(t));
    run.timers.clear();
    if (run.io) {
      try {
        run.io.disconnect();
      } catch (_) {}
      run.io = null;
    }
    if (run.hold) safeCancel(run.hold);
    run.hold = null;
    run.anims.forEach(safeCancel);
    run.anims.clear();
    run.fxAnims.forEach(safeCancel);
    run.fxAnims.clear();
    Array.from(run.sprites).forEach((sp) => dropSprite(run, sp));
    if (run.kind === "hide") {
      if (run.committed) {
        if (mode === "reverse") {
          [run.el, run.ghost].forEach((n) => n && n.classList && n.classList.remove("bm7-section-leaving", "bm8-sc-ghost"));
          restoreStyles(run);
        } else {
          run.cancelled = false;
          finalizeHide(run);
          run.cancelled = true;
        }
      } else if (mode === "finish") {
        restoreStyles(run);
        hardHide(run.key);
      } else {
        restoreStyles(run);
      }
    } else {
      if (run.el) run.el.__bm8scEntering = false;
      restoreStyles(run);
      if (!run.committed && mode === "finish" && getVis()[run.key] !== false) hardShow(run.key, null);
    }
    queueSettle();
    return snap;
  }

  /* =========================== 容器动词：收起 =========================== */
  function ctxFor(run, el, key, theme, celFx, rect) {
    ensureLayer();
    return {
      run,
      el,
      key,
      theme,
      celFx,
      rect,
      L: toLayer(rect),
      b: baseT(el),
      dir: SIDE_KEYS.has(key) ? 1 : -1,
      narrow: isNarrow()
    };
  }

  function headHeight(el) {
    const head = el && el.querySelector ? el.querySelector(":scope > .bm7-panel-head") : null;
    return head ? head.offsetHeight || 0 : 0;
  }

  function persp(rect) {
    return Math.max(1000, Math.round(rect.height * 2.4));
  }

  const CLOSE = {
    roxy(c) {
      const d = 360;
      const ease = "cubic-bezier(.45,.05,.3,1)";
      const H = c.rect.height;
      A(c.run, c.el, [
        { clipPath: FULL_INSET, opacity: 1 },
        { offset: 0.86, clipPath: "inset(-24px -24px calc(100% - 18px) -24px)", opacity: 1 },
        { clipPath: "inset(-24px -24px 100% -24px)", opacity: 0 }
      ], { duration: d, easing: ease });
      const cyl = spawn(c.run, "is-rx-scroll", { left: c.L.left + 6, top: c.L.top + H - 8, width: c.rect.width - 12, height: 16 }, { life: d + 120 });
      A(c.run, cyl, [
        { transform: "translateY(0px) scaleX(1)", opacity: 0 },
        { offset: 0.08, transform: `translateY(${(-H * 0.08).toFixed(1)}px) scaleX(1)`, opacity: 1 },
        { offset: 0.86, transform: `translateY(${-(H - 18)}px) scaleX(1)`, opacity: 1 },
        { transform: `translateY(${-(H - 8)}px) scaleX(.94)`, opacity: 0 }
      ], { duration: d, easing: ease });
      T(c.run, () => roxySealBurst(c, c.L.left + c.rect.width / 2, c.L.top + 10, true), d * 0.8);
      return d;
    },
    paper(c) {
      const d = 360;
      const p = persp(c.rect);
      const kf = (deg) => `perspective(${p}px) rotateX(${deg}deg) ${c.b}`.trim();
      A(c.run, c.el, [
        { transform: kf(0), transformOrigin: "50% 0%", opacity: 1 },
        { offset: 0.78, opacity: 1 },
        { transform: kf(-84), transformOrigin: "50% 0%", opacity: 0 }
      ], { duration: d, easing: "cubic-bezier(.5,0,.75,0)" });
      const shade = spawn(c.run, "is-pp-shade", c.L, { life: d + 60 });
      A(c.run, shade, [
        { transform: `perspective(${p}px) rotateX(0deg)`, opacity: 0 },
        { offset: 0.7, opacity: 0.85 },
        { transform: `perspective(${p}px) rotateX(-84deg)`, opacity: 0 }
      ], { duration: d, easing: "cubic-bezier(.5,0,.75,0)" });
      return d;
    },
    glow(c) {
      const d = 380;
      A(c.run, c.el, [
        { opacity: 1, transform: post(c.b, "scale(1)"), clipPath: "circle(150% at 88% 8%)" },
        { offset: 0.35, opacity: 0.85 },
        { opacity: 0, transform: post(c.b, "scale(.985)"), clipPath: "circle(0% at 88% 8%)" }
      ], { duration: d, easing: "cubic-bezier(.4,0,.2,1)" });
      const start = { x: c.L.left + c.rect.width * 0.88, y: c.L.top + c.rect.height * 0.08 };
      T(c.run, () => glowOrbFlight(c, start, null, 420), 80);
      return d;
    },
    cinema(c) {
      const d = 320;
      A(c.run, c.el, [
        { clipPath: "inset(0% 0% 0% 0%)", opacity: 1 },
        { offset: 0.82, clipPath: "inset(calc(50% - 1px) 0% calc(50% - 1px) 0%)", opacity: 1 },
        { clipPath: "inset(50% 0% 50% 0%)", opacity: 0 }
      ], { duration: d, easing: "cubic-bezier(.7,0,.3,1)" });
      const half = c.rect.height / 2;
      const e1 = spawn(c.run, "is-cn-edge", { left: c.L.left, top: c.L.top, width: c.rect.width, height: 1 }, { life: d + 40 });
      const e2 = spawn(c.run, "is-cn-edge", { left: c.L.left, top: c.L.top + c.rect.height - 1, width: c.rect.width, height: 1 }, { life: d + 40 });
      A(c.run, e1, [{ transform: "translateY(0px)", opacity: 0.2 }, { offset: 0.3, opacity: 1 }, { transform: `translateY(${half.toFixed(1)}px)`, opacity: 1 }], { duration: d * 0.82, easing: "cubic-bezier(.7,0,.3,1)" });
      A(c.run, e2, [{ transform: "translateY(0px)", opacity: 0.2 }, { offset: 0.3, opacity: 1 }, { transform: `translateY(${-half.toFixed(1)}px)`, opacity: 1 }], { duration: d * 0.82, easing: "cubic-bezier(.7,0,.3,1)" });
      T(c.run, () => cinemaSlitFlicker(c, false), d * 0.78);
      return d + 120;
    },
    cel(c) {
      const d = 380;
      const dx = c.dir * Math.min(72, c.rect.width * 0.18);
      A(c.run, c.el, [
        { transform: post(c.b, "translate(0px, 0px)"), opacity: 1, boxShadow: "0 0 0 0 rgba(0,0,0,0)" },
        { offset: 0.3, transform: post(c.b, "translate(0px, -5px)"), opacity: 1, boxShadow: "0 16px 32px -14px color-mix(in srgb, var(--bm7-accent) 40%, transparent)" },
        { transform: post(c.b, `translate(${dx.toFixed(1)}px, -5px)`), opacity: 0, boxShadow: "0 18px 36px -16px color-mix(in srgb, var(--bm7-accent) 0%, transparent)" }
      ], { duration: d, easing: "cubic-bezier(.3,0,.2,1)" });
      const tone = spawn(c.run, "is-cel-tone", c.L, { life: 420 });
      A(c.run, tone, [{ opacity: 0.55, transform: "scale(1)" }, { opacity: 0, transform: "scale(.94)" }], { duration: 320, delay: 40, easing: "ease-out" });
      T(c.run, () => celSweep(c, c.L, c.dir), 110);
      return d;
    },
    follow(c) {
      const d = 300;
      const hh = headHeight(c.el);
      A(c.run, c.el, [
        { clipPath: "inset(0px 0px 0px 0px)", opacity: 1 },
        { offset: 0.72, clipPath: `inset(0px 0px calc(100% - ${hh}px) 0px)`, opacity: 1 },
        { clipPath: `inset(0px 0px calc(100% - ${hh}px) 0px)`, opacity: 0 }
      ], { duration: d, easing: "cubic-bezier(.2,0,0,1)" });
      const body = c.el.querySelector ? c.el.querySelector(":scope > .bm7-panel-body") : null;
      if (body) A(c.run, body, [{ transform: post(baseT(body), "translateY(0px)") }, { transform: post(baseT(body), "translateY(-8px)") }], { duration: 220, easing: "cubic-bezier(.2,0,0,1)" });
      return d;
    }
  };

  /* =========================== 容器动词：展开 =========================== */
  const OPEN = {
    roxy(c) {
      const d = 400;
      const ease = "cubic-bezier(.3,.7,.2,1)";
      const H = c.rect.height;
      roxySealBurst(c, c.L.left + c.rect.width / 2, c.L.top + 6, false);
      A(c.run, c.el, [
        { clipPath: "inset(-24px -24px 100% -24px)", opacity: 0 },
        { offset: 0.06, opacity: 1 },
        { clipPath: FULL_INSET, opacity: 1 }
      ], { duration: d, delay: 60, easing: ease });
      const cyl = spawn(c.run, "is-rx-scroll", { left: c.L.left + 6, top: c.L.top - 8, width: c.rect.width - 12, height: 16 }, { life: d + 200 });
      A(c.run, cyl, [
        { transform: "translateY(0px)", opacity: 0 },
        { offset: 0.08, opacity: 1 },
        { offset: 0.92, transform: `translateY(${(H - 4).toFixed(1)}px)`, opacity: 1 },
        { transform: `translateY(${H.toFixed(1)}px)`, opacity: 0 }
      ], { duration: d, delay: 60, easing: ease });
      return d + 60;
    },
    paper(c) {
      const d = 420;
      const p = persp(c.rect);
      const kf = (deg) => `perspective(${p}px) rotateX(${deg}deg) ${c.b}`.trim();
      A(c.run, c.el, [
        { transform: kf(-84), transformOrigin: "50% 0%", opacity: 0 },
        { offset: 0.28, opacity: 1 },
        { offset: 0.86, transform: kf(1.2), transformOrigin: "50% 0%" },
        { transform: kf(0), transformOrigin: "50% 0%", opacity: 1 }
      ], { duration: d, easing: "cubic-bezier(.3,.6,.3,1)" });
      const shade = spawn(c.run, "is-pp-shade", c.L, { life: d });
      A(c.run, shade, [
        { transform: `perspective(${p}px) rotateX(-84deg)`, opacity: 0.85 },
        { offset: 0.86, transform: `perspective(${p}px) rotateX(1.2deg)`, opacity: 0.1 },
        { transform: `perspective(${p}px) rotateX(0deg)`, opacity: 0 }
      ], { duration: d, easing: "cubic-bezier(.3,.6,.3,1)" });
      const crease = spawn(c.run, "is-pp-crease", { left: c.L.left + 8, top: c.L.top - 1, width: c.rect.width - 16, height: 2 }, { life: 420 });
      A(c.run, crease, [{ opacity: 0 }, { offset: 0.25, opacity: 0.9 }, { opacity: 0 }], { duration: 380 });
      return d;
    },
    glow(c) {
      const land = { x: c.L.left + c.rect.width * 0.5, y: c.L.top + c.rect.height * 0.24 };
      const flight = glowOrbFlight(c, null, land, 260);
      const t = flight ? 260 : 0;
      A(c.run, c.el, [
        { opacity: 0, transform: post(c.b, "scale(.985)"), clipPath: "circle(0% at 50% 24%)" },
        { offset: 0.2, opacity: 1 },
        { opacity: 1, transform: post(c.b, "scale(1)"), clipPath: "circle(150% at 50% 24%)" }
      ], { duration: 320, delay: t, easing: "cubic-bezier(.3,.7,.2,1)" });
      const R = Math.max(c.rect.width, 160);
      const bloom = spawn(c.run, "is-gl-bloom", { left: land.x - R / 2, top: land.y - R / 2, width: R, height: R }, { life: t + 560 });
      A(c.run, bloom, [{ transform: "scale(.3)", opacity: 0 }, { offset: 0.2, opacity: 0.75 }, { transform: "scale(1.6)", opacity: 0 }], { duration: 520, delay: t, easing: "ease-out" });
      return t + 320;
    },
    cinema(c) {
      cinemaSlitFlicker(c, true);
      const d = 360;
      A(c.run, c.el, [
        { clipPath: "inset(50% 0% 50% 0%)", transform: post(c.b, "translateY(0px)"), opacity: 1 },
        { offset: 0.78, clipPath: "inset(0% 0% 0% 0%)", transform: post(c.b, "translateY(0px)") },
        { offset: 0.86, transform: post(c.b, "translateY(1px)") },
        { offset: 0.93, transform: post(c.b, "translateY(-1px)") },
        { clipPath: "inset(0% 0% 0% 0%)", transform: post(c.b, "translateY(0px)"), opacity: 1 }
      ], { duration: d, delay: 200, easing: "cubic-bezier(.7,0,.3,1)" });
      const half = c.rect.height / 2;
      const mid = c.L.top + half;
      const e1 = spawn(c.run, "is-cn-edge", { left: c.L.left, top: mid, width: c.rect.width, height: 1 }, { life: 200 + d });
      const e2 = spawn(c.run, "is-cn-edge", { left: c.L.left, top: mid, width: c.rect.width, height: 1 }, { life: 200 + d });
      A(c.run, e1, [{ transform: "translateY(0px)", opacity: 1 }, { offset: 0.85, opacity: 1 }, { transform: `translateY(${-half.toFixed(1)}px)`, opacity: 0 }], { duration: d * 0.8, delay: 200, easing: "cubic-bezier(.7,0,.3,1)" });
      A(c.run, e2, [{ transform: "translateY(0px)", opacity: 1 }, { offset: 0.85, opacity: 1 }, { transform: `translateY(${half.toFixed(1)}px)`, opacity: 0 }], { duration: d * 0.8, delay: 200, easing: "cubic-bezier(.7,0,.3,1)" });
      return 200 + d;
    },
    cel(c) {
      const d = 420;
      const dx = c.dir * Math.min(72, c.rect.width * 0.18);
      A(c.run, c.el, [
        { transform: post(c.b, `translate(${dx.toFixed(1)}px, -5px)`), opacity: 0, boxShadow: "0 18px 36px -16px color-mix(in srgb, var(--bm7-accent) 0%, transparent)" },
        { offset: 0.68, transform: post(c.b, "translate(0px, -5px)"), opacity: 1, boxShadow: "0 16px 32px -14px color-mix(in srgb, var(--bm7-accent) 40%, transparent)" },
        { transform: post(c.b, "translate(0px, 0px)"), opacity: 1, boxShadow: "0 0 0 0 rgba(0,0,0,0)" }
      ], { duration: d, easing: "cubic-bezier(.2,.9,.25,1)" });
      const tone = spawn(c.run, "is-cel-tone", c.L, { life: d + 80 });
      A(c.run, tone, [{ opacity: 0, transform: "scale(.94)" }, { offset: 0.6, opacity: 0.5, transform: "scale(1)" }, { opacity: 0, transform: "scale(1)" }], { duration: d, easing: "ease-out" });
      T(c.run, () => celSweep(c, c.L, -c.dir), d * 0.62);
      return d;
    },
    follow(c) {
      const d = 320;
      const hh = headHeight(c.el);
      A(c.run, c.el, [
        { clipPath: `inset(0px 0px calc(100% - ${hh}px) 0px)`, opacity: 0 },
        { offset: 0.25, clipPath: `inset(0px 0px calc(100% - ${hh}px) 0px)`, opacity: 1 },
        { clipPath: "inset(0px 0px 0px 0px)", opacity: 1 }
      ], { duration: d, easing: "cubic-bezier(.2,0,0,1)" });
      const body = c.el.querySelector ? c.el.querySelector(":scope > .bm7-panel-body") : null;
      if (body) A(c.run, body, [{ transform: post(baseT(body), "translateY(-8px)") }, { transform: post(baseT(body), "translateY(0px)") }], { duration: 260, delay: 60, easing: "cubic-bezier(.2,0,0,1)" });
      return d;
    }
  };

  function liteClose(run, el) {
    const b = baseT(el);
    A(run, el, [{ opacity: 1, transform: post(b, "translateY(0px)") }, { opacity: 0, transform: post(b, "translateY(-4px)") }], { duration: 140, easing: "cubic-bezier(.4,0,1,1)" });
    return 140;
  }
  function liteOpen(run, el) {
    const b = baseT(el);
    A(run, el, [{ opacity: 0, transform: post(b, "translateY(6px)") }, { opacity: 1, transform: post(b, "translateY(0px)") }], { duration: 160, delay: 20, easing: "cubic-bezier(.2,0,0,1)" });
    return 180;
  }
  function reverseClose(run, el, snap) {
    const f0 = { opacity: snap.opacity, transform: snap.transform || "none" };
    const f1 = { opacity: 0, transform: "translateY(-4px)" };
    if (fullShapeFor(snap.clip)) {
      f0.clipPath = snap.clip;
      f1.clipPath = snap.clip;
    }
    A(run, el, [f0, f1], { duration: 200, easing: "cubic-bezier(.4,0,1,1)" });
    return 200;
  }
  function reverseOpen(run, el, snap) {
    const f0 = { opacity: snap.opacity, transform: snap.transform || "none" };
    const f1 = { opacity: 1, transform: "none" };
    const full = fullShapeFor(snap.clip);
    if (full) {
      f0.clipPath = snap.clip;
      f1.clipPath = full;
    }
    A(run, el, [f0, f1], { duration: 260, easing: "cubic-bezier(.2,0,0,1)" });
    return 260;
  }

  /* =========================== 共用精灵小戏 =========================== */
  function roxySealBurst(c, x, y, closing) {
    const seal = spawn(c.run, "is-rx-seal", { left: x - 8, top: y - 8, width: 16, height: 16 }, { life: 700 });
    if (closing) {
      A(c.run, seal, [
        { transform: "translateY(-14px) scale(1.4)", opacity: 0 },
        { offset: 0.35, transform: "translateY(0px) scale(.9)", opacity: 1 },
        { offset: 0.55, transform: "translateY(0px) scale(1.05)", opacity: 1 },
        { transform: "translateY(0px) scale(1.6, .3)", opacity: 0 }
      ], { duration: 300, easing: "cubic-bezier(.3,.7,.2,1)" });
      T(c.run, () => roxyWaterLines(c, x, y), 170);
      T(c.run, () => roxyGlyphs(c, closing), 200);
    } else {
      A(c.run, seal, [
        { transform: "translateY(-18px) scale(.8)", opacity: 0 },
        { offset: 0.5, transform: "translateY(0px) scale(1)", opacity: 1 },
        { transform: "translateY(0px) scale(2.2, .3)", opacity: 0 }
      ], { duration: 240, easing: "cubic-bezier(.5,0,.75,0)" });
      const ring = spawn(c.run, "is-rx-ring", { left: x - 10, top: y - 10, width: 20, height: 20 }, { life: 640 });
      A(c.run, ring, [{ transform: "scale(.3)", opacity: 0.9 }, { transform: "scale(3.2)", opacity: 0 }], { duration: 520, delay: 120, easing: "ease-out" });
    }
  }

  function roxyWaterLines(c, x, y) {
    const w = Math.min(260, c.rect.width * 0.8);
    const svg =
      `<svg viewBox="0 0 ${w.toFixed(0)} 24" width="100%" height="100%" preserveAspectRatio="none">` +
      `<path pathLength="1" d="M${(w / 2).toFixed(0)},12 C${(w * 0.36).toFixed(0)},2 ${(w * 0.2).toFixed(0)},20 4,10"/>` +
      `<path pathLength="1" d="M${(w / 2).toFixed(0)},12 C${(w * 0.64).toFixed(0)},22 ${(w * 0.8).toFixed(0)},4 ${(w - 4).toFixed(0)},14"/></svg>`;
    spawn(c.run, "is-rx-water", { left: x - w / 2, top: y - 12, width: w, height: 24 }, { html: svg, life: 640 });
  }

  function roxyGlyphs(c, closing) {
    const pool = RADICALS[c.key] || (roxyArtMod().ROXY_RADICAL_POOL || ["氵", "·"]);
    const n = Math.min(4, pool.length);
    const y = c.L.top + 8;
    for (let i = 0; i < n; i++) {
      const left = i % 2 === 0 ? c.L.left + 2 : c.L.left + c.rect.width - 18;
      const g = spawn(c.run, "is-rx-glyph", { left, top: y, width: 16, height: 16 }, { text: pool[i], life: 760 });
      const dx = (i % 2 === 0 ? -1 : 1) * (10 + i * 5);
      A(c.run, g, [
        { transform: "translate(0px, 0px) scale(.6)", opacity: 0 },
        { offset: 0.25, opacity: 0.95 },
        { transform: `translate(${dx}px, ${-(18 + i * 7)}px) scale(1)`, opacity: 0 }
      ], { duration: 620, delay: i * 40, easing: "cubic-bezier(.2,.6,.3,1)" });
    }
    void closing;
  }

  function glowOrbFlight(c, from, to, dur) {
    const btn = call(o.getLayoutBtnEl);
    let btnPt = null;
    if (btn && btn.isConnected) {
      const br = btn.getBoundingClientRect();
      if (rectInView(br)) {
        btnPt = { x: br.left + br.width / 2 - layerOrigin.x, y: br.top + br.height / 2 - layerOrigin.y };
      }
    }
    const topPt = (pt) => ({ x: pt.x, y: Math.max(0, -layerOrigin.y) + 4 });
    const a = from || btnPt || (to ? topPt(to) : null);
    const z = to || btnPt || (from ? topPt(from) : null);
    if (!a || !z) return false;
    const orb = spawn(c.run, "is-gl-orb", { left: a.x - 7, top: a.y - 7, width: 14, height: 14 }, { life: dur + 80 });
    if (!orb) return false;
    const dx = z.x - a.x;
    const dy = z.y - a.y;
    const lift = Math.min(90, Math.abs(dx) * 0.35 + 30);
    const pts = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const x = dx * t;
      const y = dy * t - lift * 4 * t * (1 - t);
      return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(1 - 0.25 * t).toFixed(2)})`, offset: t };
    });
    pts[0].opacity = 0;
    pts[1].opacity = 1;
    pts[3].opacity = 1;
    pts[4].opacity = from && !to && !btnPt ? 0 : 0.2;
    A(c.run, orb, pts, { duration: dur, easing: "cubic-bezier(.5,0,.3,1)" });
    const flashBtn = (delay, d) => {
      if (!btn || !btnPt) return;
      A(c.run, btn, [
        { boxShadow: "0 0 0 0 transparent" },
        { offset: 0.35, boxShadow: "0 0 0 3px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 45%, transparent), 0 0 18px 2px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 40%, transparent)" },
        { boxShadow: "0 0 0 0 transparent" }
      ], { duration: d, delay, easing: "ease-out", fill: "none" });
    };
    if (from && !to) flashBtn(dur - 40, 520);
    else if (!from && to) flashBtn(0, 300);
    return true;
  }

  function cinemaSlitFlicker(c, opening) {
    const y = c.L.top + c.rect.height / 2 - 1;
    const line = spawn(c.run, "is-cn-line", { left: c.L.left, top: y, width: c.rect.width, height: 2 }, { life: 360 });
    A(c.run, line, [
      { opacity: 0, transform: "scaleX(1)" },
      { offset: 0.12, opacity: 1 },
      { offset: 0.3, opacity: 0.15 },
      { offset: 0.42, opacity: 1 },
      { offset: 0.62, opacity: opening ? 1 : 0.08 },
      { opacity: 0, transform: opening ? "scaleX(1)" : "scaleX(.6)" }
    ], { duration: opening ? 240 : 300, easing: "linear" });
  }

  function celSweep(c, box, dir) {
    const lens = lensMod();
    if (typeof lens.spawnCelOpticalSweep !== "function") return;
    const holder = spawn(c.run, "is-cel-box", box, { life: 760 });
    if (!holder) return;
    try {
      lens.spawnCelOpticalSweep(holder, dir, { variant: c.celFx });
    } catch (_) {}
  }

  /* =========================== 尾韵（≤ 1.2s） =========================== */
  function tailOut(c, at) {
    const run = c.run;
    const L = c.L;
    const R = c.rect;
    switch (c.theme) {
      case "roxy": {
        T(run, () => {
          const m = spawn(run, "is-rx-mark", { left: L.left + R.width / 2 - 16, top: L.top + 4, width: 32, height: 32 }, { text: "氵", life: 700 });
          A(run, m, [{ transform: "scale(.85)", opacity: 0 }, { offset: 0.3, opacity: 0.55 }, { transform: "scale(1.3)", opacity: 0 }], { duration: 640, easing: "ease-out" });
        }, at);
        break;
      }
      case "paper": {
        T(run, () => {
          const cr = spawn(run, "is-pp-crease", { left: L.left + 8, top: L.top - 1, width: R.width - 16, height: 2 }, { life: 560 });
          A(run, cr, [{ opacity: 0 }, { offset: 0.2, opacity: 0.85 }, { opacity: 0 }], { duration: 520 });
          const S = Math.min(220, Math.max(120, R.width * 0.5));
          const leaf = spawn(run, "is-pp-leaf", { left: L.left - S * 0.3, top: L.top + Math.min(40, R.height * 0.2), width: S, height: S * 0.7 }, { life: 720 });
          A(run, leaf, [
            { transform: "translate(0px, 0px) rotate(-6deg)", opacity: 0 },
            { offset: 0.35, opacity: 0.9 },
            { transform: `translate(${(R.width * 0.9).toFixed(0)}px, 16px) rotate(4deg)`, opacity: 0 }
          ], { duration: 680, easing: "cubic-bezier(.3,0,.4,1)" });
        }, at - 40);
        break;
      }
      case "glow": {
        T(run, () => {
          const halo = spawn(run, "is-gl-halo", L, { life: 640 });
          A(run, halo, [{ transform: "scale(.97)", opacity: 0.55 }, { transform: "scale(1.03)", opacity: 0 }], { duration: 600, easing: "ease-out" });
        }, at - 60);
        break;
      }
      case "cinema": {
        T(run, () => {
          for (let i = 0; i < 3; i++) {
            const x = L.left + R.width * (0.2 + i * 0.28);
            const y = L.top + Math.min(R.height, 240) * (0.3 + (i % 2) * 0.3);
            const d = spawn(run, "is-cn-dust", { left: x, top: y, width: 3, height: 3 }, { life: 760 });
            A(run, d, [
              { transform: "translate(0px, 0px)", opacity: 0 },
              { offset: 0.3, opacity: 0.9 },
              { transform: `translate(${(14 + i * 8).toFixed(0)}px, ${-(18 + i * 6)}px)`, opacity: 0 }
            ], { duration: 680, delay: i * 70, easing: "ease-out" });
          }
        }, at - 40);
        break;
      }
      case "cel": {
        T(run, () => celTail(c), at - 80);
        break;
      }
      default:
        break;
    }
  }

  function celTail(c) {
    const run = c.run;
    const L = c.L;
    const R = c.rect;
    const cx = L.left + R.width / 2;
    const cy = L.top + Math.min(R.height / 2, 120);
    if (c.celFx === "veil") {
      const f = spawn(run, "is-cel-feather", { left: cx - 20, top: cy - 30, width: 40, height: 16 }, { html: FEATHER_SVG, life: 820 });
      A(run, f, [
        { transform: "translate(0px, 0px) rotate(-8deg)", opacity: 0 },
        { offset: 0.2, opacity: 1 },
        { offset: 0.55, transform: "translate(10px, 22px) rotate(6deg)" },
        { transform: "translate(-6px, 44px) rotate(-4deg)", opacity: 0 }
      ], { duration: 760, easing: "ease-in-out" });
    } else if (c.celFx === "ripple") {
      const ring = spawn(run, "is-cel-ring", { left: cx - 20, top: cy - 20, width: 40, height: 40 }, { life: 720 });
      A(run, ring, [{ transform: "scale(.2)", opacity: 0.8 }, { transform: "scale(2.6)", opacity: 0 }], { duration: 680, easing: "ease-out" });
    } else {
      for (let i = 0; i < 2; i++) {
        const s = spawn(run, "is-cel-star", { left: cx - 40 + i * 60, top: cy - 16 + i * 14, width: 14, height: 14 }, { html: STAR_SVG, life: 620 });
        A(run, s, [{ transform: "scale(.2) rotate(0deg)", opacity: 0 }, { offset: 0.45, transform: "scale(1.1) rotate(25deg)", opacity: 1 }, { transform: "scale(0) rotate(45deg)", opacity: 0 }], { duration: 560, delay: i * 90, easing: "ease-out" });
      }
    }
  }

  /* =========================== 元素小戏 =========================== */
  function stag(run, nodes, mk, timing) {
    nodes.forEach((n, i) => {
      const b = baseT(n);
      const frames = mk(i, n, b);
      if (!frames) return;
      A(run, n, frames, {
        duration: timing.dur,
        delay: (timing.delay || 0) + i * (timing.step || 0),
        easing: timing.easing || "cubic-bezier(.3,.7,.2,1)"
      });
    });
  }

  function rowSelector(key) {
    if (key === "live") return SEL.liveRows;
    if (key === "feed") return SEL.feedRows;
    if (key === "lists") return SEL.listCards;
    return `${SEL.pickCards}, .bm7-pick-info`;
  }

  function badgeBox(el) {
    const n = q(el, SEL.liveBadge, 1)[0] || q(el, SEL.livePulse, 1)[0];
    return n ? toLayer(n.getBoundingClientRect()) : null;
  }

  function pencilCircle(c, at) {
    const bx = badgeBox(c.el);
    if (!bx) return;
    T(c.run, () => {
      spawn(c.run, "is-pp-circle", { left: bx.left - 7, top: bx.top - 5, width: bx.width + 14, height: bx.height + 10 }, {
        html: '<svg viewBox="0 0 100 40" width="100%" height="100%" preserveAspectRatio="none"><path pathLength="1" d="M8 22 C6 8 40 2 70 5 C96 8 98 30 74 36 C46 42 6 38 10 18"/></svg>',
        life: 560
      });
    }, at);
  }

  function beatsOut(c) {
    const { run, el, key, theme } = c;
    const n = c.narrow ? 3 : 6;
    if (theme === "roxy") {
      if (key === "live") {
        const pulse = q(el, SEL.livePulse, 1)[0];
        if (pulse) {
          A(run, pulse, [{ opacity: 1 }, { opacity: 0 }], { duration: 90 });
          const pr = toLayer(pulse.getBoundingClientRect());
          const drop = spawn(run, "is-rx-seal", { left: pr.left + pr.width / 2 - 4, top: pr.top + pr.height / 2 - 4, width: 8, height: 8 }, { life: 420 });
          A(run, drop, [{ transform: "translateY(0px) scale(1)", opacity: 1 }, { offset: 0.6, transform: "translateY(12px) scale(.9, 1.2)", opacity: 1 }, { transform: "translateY(12px) scale(2.4, .3)", opacity: 0 }], { duration: 360, easing: "cubic-bezier(.5,0,.75,0)" });
        }
        stag(run, q(el, SEL.liveAvatar, 3), (i, nd, b) => [
          { transform: post(b, "translate(0px, 0px) scale(1) rotate(0deg)"), opacity: 1, filter: "blur(0px) saturate(1) drop-shadow(0 0 0px rgba(80,160,230,0))" },
          { offset: 0.28, transform: post(b, "translate(0px, -5px) scale(1.06) rotate(-3deg)"), opacity: 1, filter: "blur(0px) saturate(1) drop-shadow(0 0 2px rgba(80,160,230,.5))" },
          { transform: post(b, `translate(${6 + i * 3}px, 26px) scale(.72) rotate(9deg)`), opacity: 0, filter: "blur(2px) saturate(.4) drop-shadow(0 0 8px rgba(80,160,230,.85))" }
        ], { dur: 340, delay: 40, step: 50, easing: "cubic-bezier(.45,0,.75,.4)" });
        stag(run, q(el, SEL.liveThumb, 4), () => [{ filter: "sepia(0) saturate(1)", opacity: 1 }, { filter: "sepia(.6) saturate(.3)", opacity: 0.6 }], { dur: 220 });
      } else if (key === "feed") {
        const rows = q(el, SEL.feedRows, 8);
        const top = c.rect.top;
        const H = Math.max(1, Math.min(c.rect.height, vh()));
        const wash = spawn(run, "is-rx-wash", { left: c.L.left + 4, top: c.L.top, width: c.rect.width - 8, height: 46 }, { life: 360 });
        A(run, wash, [{ transform: "translateY(-20px)", opacity: 0 }, { offset: 0.15, opacity: 1 }, { transform: `translateY(${(H - 26).toFixed(0)}px)`, opacity: 0 }], { duration: 320, easing: "cubic-bezier(.4,0,.6,1)" });
        rows.forEach((r) => {
          const d = Math.max(0, Math.min(300, ((r.getBoundingClientRect().top - top) / H) * 300));
          A(run, r, [{ opacity: 1, transform: post(baseT(r), "translateX(0px)") }, { opacity: 0, transform: post(baseT(r), "translateX(4px)") }], { duration: 160, delay: d, easing: "ease-in" });
        });
        stag(run, q(el, SEL.feedDots, 8), (i, nd, b) => [{ transform: post(b, "scale(1)"), opacity: 1 }, { transform: post(b, "scale(1.7)"), opacity: 0 }], { dur: 180, step: 32 });
      } else if (key === "pick") {
        roxyPickFold(c, true);
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => [
          { transform: post(b, "perspective(700px) rotateX(0deg)"), transformOrigin: "50% 100%", opacity: 1 },
          { transform: post(b, "perspective(700px) rotateX(72deg)"), transformOrigin: "50% 100%", opacity: 0.15 }
        ], { dur: 260, step: 38, easing: "cubic-bezier(.5,0,.75,0)" });
        const rb = spawn(run, "is-rx-ribbon", { left: c.L.left + c.rect.width - 30, top: c.L.top - 2, width: 7, height: 34 }, { life: 460 });
        A(run, rb, [{ transform: "translateY(0px)", opacity: 1 }, { transform: "translateY(-40px)", opacity: 0 }], { duration: 260, delay: 160, easing: "cubic-bezier(.5,0,.75,0)" });
      }
      return;
    }
    if (theme === "paper") {
      if (key === "live") {
        stag(run, q(el, SEL.liveAvatar, n), (i, nd, b) => [{ transform: post(b, "rotate(0deg) translateY(0px)") }, { transform: post(b, "rotate(-3deg) translateY(1px)") }], { dur: 160, step: 30 });
        pencilCircle(c, 0);
      } else if (key === "pick") {
        const deck = q(el, SEL.pickDeck, 1)[0];
        if (deck) {
          const b = baseT(deck);
          A(run, deck, [
            { transform: post(b, "translateY(0px)") },
            { offset: 0.25, transform: post(b, "translateY(2px)") },
            { offset: 0.5, transform: post(b, "translateY(0px)") },
            { offset: 0.75, transform: post(b, "translateY(2px)") },
            { transform: post(b, "translateY(0px)") }
          ], { duration: 180, easing: "linear" });
        }
        const front = q(el, SEL.pickFront, 1, false)[0];
        const fb = front ? baseT(front) : "";
        stag(run, q(el, SEL.pickCards, 3, false), (i, nd, b) => [
          { transform: b || "none", opacity: 1 },
          { offset: 0.4, transform: fb || "none", opacity: 1 },
          { transform: post(fb, "translateY(22px)"), opacity: 0 }
        ], { dur: 300, delay: 170, easing: "cubic-bezier(.5,0,.75,0)" });
      } else if (key === "feed") {
        const rows = q(el, SEL.feedRows, 8).reverse();
        stag(run, rows, (i, nd, b) => [
          { transform: post(b, "scaleY(1)"), transformOrigin: "50% 0%", opacity: 1 },
          { transform: post(b, "scaleY(.15)"), transformOrigin: "50% 0%", opacity: 0 }
        ], { dur: 200, step: 24, easing: "cubic-bezier(.5,0,.75,0)" });
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => [{ transform: post(b, "translateX(0px)"), opacity: 1 }, { transform: post(b, "translateX(-36px)"), opacity: 0 }], { dur: 220, step: 32, easing: "cubic-bezier(.45,0,.2,1)" });
      }
      return;
    }
    if (theme === "glow") {
      if (key === "live") {
        const live = q(el, `.bm7-live-room.is-live ${SEL.liveAvatar}`, n);
        const rest = q(el, SEL.liveAvatar, n).filter((x) => !live.includes(x));
        stag(run, live.concat(rest).slice(0, n), () => [{ opacity: 1, filter: "brightness(1)" }, { opacity: 0.25, filter: "brightness(.6)" }], { dur: 200, step: 45, easing: "ease-in" });
        stag(run, live.slice(0, 3), () => [
          { boxShadow: "0 0 0 3px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 55%, transparent)" },
          { boxShadow: "0 0 0 0 transparent" }
        ], { dur: 260, delay: 120 });
      } else if (key === "pick") {
        const halo = q(el, SEL.pickHalo, 1, false)[0];
        if (halo) {
          const b = baseT(halo);
          A(run, halo, [{ transform: post(b, "scale(1)"), opacity: 1 }, { offset: 0.45, transform: post(b, "scale(1.35)"), opacity: 1 }, { transform: post(b, "scale(.2)"), opacity: 0 }], { duration: 360, easing: "cubic-bezier(.4,0,.2,1)" });
        }
        stag(run, q(el, SEL.pickCards, 3, false), (i, nd, b) => [{ opacity: 1, transform: post(b, "scale(1)") }, { opacity: 0, transform: post(b, "scale(.94)") }], { dur: 240, delay: 60 });
      } else if (key === "feed") {
        stag(run, q(el, SEL.feedRows, 8), () => [{ opacity: 1 }, { opacity: 0 }], { dur: 180, step: 30, easing: "ease-in" });
      } else if (key === "lists") {
        const cx = c.rect.left + c.rect.width / 2;
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => {
          const r = nd.getBoundingClientRect();
          const dx = (cx - (r.left + r.width / 2)) * 0.25;
          return [{ opacity: 1, transform: post(b, "translateX(0px) scale(1)") }, { opacity: 0, transform: post(b, `translateX(${dx.toFixed(1)}px) scale(.97)`) }];
        }, { dur: 260, step: 25, easing: "cubic-bezier(.4,0,.2,1)" });
      }
      return;
    }
    if (theme === "cinema") {
      if (key === "live") {
        stag(run, q(el, SEL.liveBadge, 4), () => [
          { opacity: 1 },
          { offset: 0.3, opacity: 0.15 },
          { offset: 0.42, opacity: 1 },
          { offset: 0.6, opacity: 0.1 },
          { opacity: 0.1 }
        ], { dur: 260, step: 50, easing: "linear" });
        stag(run, q(el, SEL.liveThumb, 4), () => [{ filter: "grayscale(0)" }, { filter: "grayscale(1)" }], { dur: 220 });
      } else if (key === "pick") {
        stag(run, q(el, SEL.pickCards, 3, false), (i, nd, b) => [{ transform: post(b, "translateX(0px)"), opacity: 1 }, { transform: post(b, "translateX(-54px)"), opacity: 0 }], { dur: 240, easing: "steps(3, end)" });
        const deck = q(el, SEL.pickDeck, 1)[0];
        if (deck) {
          const dr = toLayer(deck.getBoundingClientRect());
          const sp = spawn(run, "is-cn-sprocket", { left: dr.left - 10, top: dr.top - 6, width: dr.width + 20, height: 10 }, { life: 320 });
          A(run, sp, [{ transform: "translateX(0px)", opacity: 0 }, { offset: 0.2, opacity: 0.8 }, { transform: "translateX(-36px)", opacity: 0 }], { duration: 280, easing: "steps(4, end)" });
        }
      } else if (key === "feed") {
        const list = q(el, SEL.feedList, 1, false)[0];
        if (list) {
          const b = baseT(list);
          A(run, list, [{ transform: post(b, "translateY(0%)"), opacity: 1 }, { offset: 0.7, opacity: 0.6 }, { transform: post(b, "translateY(-38%)"), opacity: 0 }], { duration: 300, easing: "cubic-bezier(.6,0,.9,.4)" });
        }
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n).reverse(), () => [{ opacity: 1 }, { offset: 0.3, opacity: 0.2 }, { offset: 0.5, opacity: 0.7 }, { opacity: 0.15 }], { dur: 220, step: 45, easing: "linear" });
      }
      return;
    }
    if (theme === "cel") {
      if (key === "live") {
        stag(run, q(el, SEL.liveAvatar, n), (i, nd, b) => [
          { transform: post(b, "rotate(0deg) translate(0px, 0px)"), transformOrigin: "100% 0%", opacity: 1 },
          { transform: post(b, "rotate(10deg) translate(-3px, -8px)"), transformOrigin: "100% 0%", opacity: 0 }
        ], { dur: 240, step: 35, easing: "cubic-bezier(.3,0,.2,1)" });
        const bx = badgeBox(el);
        if (bx) {
          const bang = spawn(run, "is-cel-bang", { left: bx.left + bx.width - 4, top: bx.top - 14, width: 14, height: 18 }, { text: "!", life: 420 });
          A(run, bang, [{ transform: "scale(.4) rotate(-12deg)", opacity: 0 }, { offset: 0.4, transform: "scale(1.25) rotate(6deg)", opacity: 1 }, { transform: "scale(.9) rotate(0deg)", opacity: 0 }], { duration: 360, easing: "ease-out" });
        }
      } else if (key === "pick") {
        const cards = q(el, SEL.pickCards, 3, false);
        const shift = { "is-back2": -64, "is-back1": -46, "is-front": -30 };
        cards.forEach((cd) => {
          const b = baseT(cd);
          const k = Object.keys(shift).find((x) => cd.classList.contains(x));
          const dx = k ? shift[k] : -40;
          A(run, cd, [{ transform: post(b, "translateX(0px)"), opacity: 1 }, { transform: post(b, `translateX(${dx}px)`), opacity: 0 }], { duration: 300, easing: "cubic-bezier(.3,0,.2,1)" });
        });
      } else if (key === "feed") {
        stag(run, q(el, SEL.feedRows, 8), (i, nd, b) => [{ transform: post(b, "translateY(0px)"), opacity: 1 }, { transform: post(b, `translateY(${-(6 + i * 2)}px)`), opacity: 0 }], { dur: 220, step: 22, easing: "cubic-bezier(.3,0,.2,1)" });
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => [{ transform: post(b, "translateX(0px)"), opacity: 1 }, { transform: post(b, `translateX(${-(26 + i * 6)}px)`), opacity: 0 }], { dur: 240, step: 25, easing: "cubic-bezier(.3,0,.2,1)" });
      }
      return;
    }
    // follow
    stag(run, q(el, rowSelector(key), n), () => [{ opacity: 1 }, { opacity: 0 }], { dur: 160, step: 20, easing: "ease-in" });
  }

  function beatsIn(c, base) {
    const { run, el, key, theme } = c;
    const n = c.narrow ? 3 : 6;
    if (theme === "roxy") {
      if (key === "live") {
        const avs = q(el, SEL.liveAvatar, n);
        stag(run, avs.slice(0, 3), (i, nd, b) => [
          { transform: post(b, "translate(0px, 10px) scale(1.25, .55)"), opacity: 0 },
          { offset: 0.55, transform: post(b, "translate(0px, -3px) scale(.92, 1.1)"), opacity: 1 },
          { transform: post(b, "translate(0px, 0px) scale(1, 1)"), opacity: 1 }
        ], { dur: 380, delay: base, step: 60 });
        stag(run, avs.slice(3), () => [{ opacity: 0 }, { opacity: 1 }], { dur: 220, delay: base + 160, step: 30 });
        stag(run, q(el, SEL.liveThumb, 4), () => [{ filter: "sepia(.6) saturate(.3)", opacity: 0.6 }, { filter: "sepia(0) saturate(1)", opacity: 1 }], { dur: 360, delay: base });
        const pulse = q(el, SEL.livePulse, 1)[0];
        if (pulse) {
          T(run, () => {
            const pr = toLayer(pulse.getBoundingClientRect());
            const ring = spawn(run, "is-rx-ring", { left: pr.left + pr.width / 2 - 6, top: pr.top + pr.height / 2 - 6, width: 12, height: 12 }, { life: 560 });
            A(run, ring, [{ transform: "scale(.4)", opacity: 0.9 }, { transform: "scale(2.8)", opacity: 0 }], { duration: 500, easing: "ease-out" });
          }, base + 360);
        }
      } else if (key === "feed") {
        stag(run, q(el, SEL.feedRows, 8), () => [{ clipPath: "inset(0% 100% 0% 0%)", opacity: 0.4 }, { clipPath: "inset(0% 0% 0% 0%)", opacity: 1 }], { dur: 260, delay: base, step: 35, easing: "cubic-bezier(.3,.6,.3,1)" });
        stag(run, q(el, SEL.feedDots, 8), (i, nd, b) => [{ transform: post(b, "scale(0)") }, { offset: 0.6, transform: post(b, "scale(1.35)") }, { transform: post(b, "scale(1)") }], { dur: 240, delay: base + 60, step: 35 });
      } else if (key === "pick") {
        roxyPickFold(c, false, base);
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => [
          { transform: post(b, "perspective(700px) rotateX(72deg)"), transformOrigin: "50% 100%", opacity: 0.1 },
          { transform: post(b, "perspective(700px) rotateX(0deg)"), transformOrigin: "50% 100%", opacity: 1 }
        ], { dur: 320, delay: base, step: 45, easing: "cubic-bezier(.3,.7,.2,1)" });
        T(run, () => {
          const rb = spawn(run, "is-rx-ribbon", { left: c.L.left + c.rect.width - 30, top: c.L.top - 2, width: 7, height: 34 }, { life: 640 });
          A(run, rb, [
            { transform: "translateY(-36px) rotate(0deg)", transformOrigin: "50% 0%", opacity: 0 },
            { offset: 0.4, transform: "translateY(0px) rotate(6deg)", transformOrigin: "50% 0%", opacity: 1 },
            { offset: 0.7, transform: "translateY(0px) rotate(-4deg)", transformOrigin: "50% 0%", opacity: 1 },
            { transform: "translateY(0px) rotate(0deg)", transformOrigin: "50% 0%", opacity: 0 }
          ], { duration: 600, easing: "ease-out" });
        }, base);
      }
      return;
    }
    if (theme === "paper") {
      if (key === "live") {
        stag(run, q(el, SEL.liveAvatar, n), (i, nd, b) => [{ transform: post(b, "rotate(-3deg) translateY(-2px)"), opacity: 0.6 }, { transform: post(b, "rotate(0deg) translateY(0px)"), opacity: 1 }], { dur: 220, delay: base, step: 40, easing: "cubic-bezier(.45,0,.2,1)" });
        pencilCircle(c, base + 120);
      } else if (key === "pick") {
        stag(run, q(el, SEL.pickCards, 3, false), (i, nd, b) => [{ transform: post(b, "translateY(24px)"), opacity: 0 }, { transform: post(b, "translateY(0px)"), opacity: 1 }], { dur: 260, delay: base, step: 50, easing: "cubic-bezier(.45,0,.2,1)" });
      } else if (key === "feed") {
        stag(run, q(el, SEL.feedRows, 8), (i, nd, b) => [
          { transform: post(b, "scaleY(.15)"), transformOrigin: "50% 0%", opacity: 0 },
          { transform: post(b, "scaleY(1)"), transformOrigin: "50% 0%", opacity: 1 }
        ], { dur: 220, delay: base, step: 28, easing: "cubic-bezier(.45,0,.2,1)" });
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => [{ transform: post(b, "translateX(-36px)"), opacity: 0 }, { transform: post(b, "translateX(0px)"), opacity: 1 }], { dur: 260, delay: base, step: 35, easing: "cubic-bezier(.45,0,.2,1)" });
      }
      return;
    }
    if (theme === "glow") {
      if (key === "live") {
        stag(run, q(el, SEL.liveAvatar, n), () => [{ opacity: 0.2, filter: "brightness(.6)" }, { opacity: 1, filter: "brightness(1)" }], { dur: 260, delay: base, step: 45, easing: "ease-out" });
        stag(run, q(el, `.bm7-live-room.is-live ${SEL.liveAvatar}`, 3), () => [
          { boxShadow: "0 0 0 0 transparent" },
          { offset: 0.4, boxShadow: "0 0 0 4px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 50%, transparent)" },
          { boxShadow: "0 0 0 0 transparent" }
        ], { dur: 520, delay: base + 200, step: 60 });
      } else if (key === "pick") {
        const halo = q(el, SEL.pickHalo, 1, false)[0];
        if (halo) {
          const b = baseT(halo);
          A(run, halo, [{ transform: post(b, "scale(.5)"), opacity: 0 }, { offset: 0.55, transform: post(b, "scale(1.25)"), opacity: 1 }, { transform: post(b, "scale(1)"), opacity: 1 }], { duration: 460, delay: base, easing: "ease-out" });
        }
        stag(run, q(el, SEL.pickCards, 3, false), (i, nd, b) => [{ opacity: 0, transform: post(b, "scale(.96)") }, { opacity: 1, transform: post(b, "scale(1)") }], { dur: 320, delay: base + 80, step: 60 });
      } else if (key === "feed") {
        stag(run, q(el, SEL.feedRows, 8), () => [{ opacity: 0 }, { opacity: 1 }], { dur: 240, delay: base, step: 32, easing: "ease-out" });
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), () => [{ opacity: 0 }, { opacity: 1 }], { dur: 280, delay: base, step: 35, easing: "ease-out" });
      }
      return;
    }
    if (theme === "cinema") {
      if (key === "live") {
        stag(run, q(el, SEL.liveBadge, 4), () => [{ opacity: 0 }, { offset: 0.15, opacity: 1 }, { offset: 0.3, opacity: 0.2 }, { offset: 0.45, opacity: 1 }, { opacity: 1 }], { dur: 280, delay: base, step: 50, easing: "linear" });
        stag(run, q(el, SEL.liveThumb, 4), () => [{ filter: "grayscale(1)" }, { filter: "grayscale(0)" }], { dur: 420, delay: base });
      } else if (key === "pick") {
        stag(run, q(el, SEL.pickCards, 3, false), (i, nd, b) => [{ transform: post(b, "translateX(54px)"), opacity: 0 }, { transform: post(b, "translateX(0px)"), opacity: 1 }], { dur: 260, delay: base, step: 40, easing: "steps(3, end)" });
      } else if (key === "feed") {
        const list = q(el, SEL.feedList, 1, false)[0];
        if (list) {
          const b = baseT(list);
          A(run, list, [{ transform: post(b, "translateY(40%)"), opacity: 0 }, { transform: post(b, "translateY(0%)"), opacity: 1 }], { duration: 420, delay: base, easing: "cubic-bezier(.1,.7,.2,1)" });
        }
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), () => [{ opacity: 0.15 }, { offset: 0.2, opacity: 1 }, { offset: 0.32, opacity: 0.4 }, { opacity: 1 }], { dur: 300, delay: base, step: 45, easing: "linear" });
      }
      return;
    }
    if (theme === "cel") {
      if (key === "live") {
        stag(run, q(el, SEL.liveAvatar, n), (i, nd, b) => [{ transform: post(b, "scale(1.12)"), opacity: 0 }, { offset: 0.6, transform: post(b, "scale(.97)"), opacity: 1 }, { transform: post(b, "scale(1)"), opacity: 1 }], { dur: 280, delay: base, step: 35 });
        const bx = badgeBox(el);
        if (bx) {
          T(run, () => {
            const s = spawn(run, "is-cel-star", { left: bx.left + bx.width - 2, top: bx.top - 10, width: 12, height: 12 }, { html: STAR_SVG, life: 520 });
            A(run, s, [{ transform: "scale(.2) rotate(0deg)", opacity: 0 }, { offset: 0.45, transform: "scale(1.15) rotate(30deg)", opacity: 1 }, { transform: "scale(0) rotate(50deg)", opacity: 0 }], { duration: 480, easing: "ease-out" });
          }, base + 200);
        }
      } else if (key === "pick") {
        const cards = q(el, SEL.pickCards, 3, false);
        const order = ["is-back2", "is-back1", "is-front"];
        cards.sort((a, b2) => order.findIndex((x) => a.classList.contains(x)) - order.findIndex((x) => b2.classList.contains(x)));
        stag(run, cards, (i, nd, b) => [{ transform: post(b, "translateX(-40px)"), opacity: 0 }, { transform: post(b, "translateX(0px)"), opacity: 1 }], { dur: 300, delay: base, step: 70, easing: "cubic-bezier(.2,.9,.25,1)" });
        const deck = q(el, SEL.pickDeck, 1)[0];
        if (deck) T(run, () => celSweep(c, toLayer(deck.getBoundingClientRect()), 1), base + 260);
      } else if (key === "feed") {
        stag(run, q(el, SEL.feedRows, 8), (i, nd, b) => [{ transform: post(b, "translateY(-8px)"), opacity: 0 }, { transform: post(b, "translateY(0px)"), opacity: 1 }], { dur: 260, delay: base, step: 22, easing: "cubic-bezier(.2,.9,.25,1)" });
      } else if (key === "lists") {
        stag(run, q(el, SEL.listCards, n), (i, nd, b) => [{ transform: post(b, "translateX(-30px)"), opacity: 0 }, { transform: post(b, "translateX(0px)"), opacity: 1 }], { dur: 280, delay: base, step: 25, easing: "cubic-bezier(.2,.9,.25,1)" });
      }
      return;
    }
    stag(run, q(el, rowSelector(key), n), (i, nd, b) => [{ opacity: 0, transform: post(b, "translateY(-4px)") }, { opacity: 1, transform: post(b, "translateY(0px)") }], { dur: 200, delay: base, step: 20, easing: "cubic-bezier(.2,0,0,1)" });
  }

  /** 洛琪希「随机看一集」：合扇 + 羊皮纸书页从右往左盖住（收起）/ 书页掀开 + 开扇 + 顶牌轻弹（展开） */
  function roxyPickFold(c, closing, base = 0) {
    const { run, el } = c;
    const cards = q(el, SEL.pickCards, 3, false);
    const front = q(el, SEL.pickFront, 1, false)[0];
    const fb = front ? baseT(front) : "";
    const deck = q(el, SEL.pickDeck, 1)[0];
    const dr = deck ? toLayer(deck.getBoundingClientRect()) : null;
    if (closing) {
      cards.forEach((cd) => {
        if (cd === front) return;
        A(run, cd, [{ transform: baseT(cd) || "none" }, { transform: fb || "none" }], { duration: 200, easing: "cubic-bezier(.4,0,.2,1)" });
      });
      if (dr) {
        const flap = spawn(run, "is-rx-flap", { left: dr.left - 6, top: dr.top - 6, width: dr.width + 12, height: dr.height + 12 }, { life: 520 });
        A(run, flap, [{ transform: "perspective(600px) rotateY(-90deg)", opacity: 0 }, { offset: 0.2, opacity: 1 }, { transform: "perspective(600px) rotateY(0deg)", opacity: 1 }], { duration: 240, delay: 150, easing: "cubic-bezier(.3,.6,.3,1)" });
      }
    } else {
      if (dr) {
        const flap = spawn(run, "is-rx-flap", { left: dr.left - 6, top: dr.top - 6, width: dr.width + 12, height: dr.height + 12 }, { life: base + 420 });
        A(run, flap, [{ transform: "perspective(600px) rotateY(0deg)", transformOrigin: "0% 50%", opacity: 1 }, { offset: 0.8, opacity: 1 }, { transform: "perspective(600px) rotateY(-90deg)", transformOrigin: "0% 50%", opacity: 0 }], { duration: 260, delay: base, easing: "cubic-bezier(.4,0,.6,1)" });
      }
      let i = 0;
      cards.forEach((cd) => {
        if (cd === front) return;
        A(run, cd, [{ transform: fb || "none" }, { transform: baseT(cd) || "none" }], { duration: 300, delay: base + 200 + i * 60, easing: "cubic-bezier(.3,.7,.2,1)" });
        i += 1;
      });
      if (front) {
        A(run, front, [{ transform: post(fb, "translateY(0px)") }, { offset: 0.5, transform: post(fb, "translateY(-6px)") }, { transform: post(fb, "translateY(0px)") }], { duration: 320, delay: base + 340, easing: "cubic-bezier(.3,.7,.2,1)" });
      }
    }
  }

  /* =========================== 收起 =========================== */
  function hide(key, hopts = {}) {
    const tier = tierNow();
    const prev = runs.get(key);
    let snap = null;
    if (prev) {
      if (prev.kind === "hide") return;
      snap = killRun(prev, "reverse");
    }
    groups.forEach((g) => g.keys.delete(key));
    const el = getSectionEl(key);
    if (!el) {
      call(o.syncGridClasses);
      queueSettle();
      return;
    }
    if (tier === "off") {
      hardHide(key);
      return;
    }
    const run = newRun(key, "hide", tier);
    run.el = el;
    const theme = themeNow();
    const celFx = celFxNow();
    const sideKey = SIDE_KEYS.has(key);
    const side = getSideEl();
    const rig = liveRig();
    const rigOnThis = Boolean(rig && sideKey && rig.panelEl === el);
    const otherPanel = sideKey ? findOtherSidePanel(side, el) : null;
    const peekShow = Boolean(rig && tier === "full" && typeof rig.isPeekVisible === "function" && rig.isPeekVisible());
    run.mode = rigOnThis ? (otherPanel ? "swap" : "retreat") : "plain";
    run.manualRemove = Boolean(sideKey && rig && otherPanel && (run.mode === "swap" || !rigOnThis));
    run.resync = !rig;

    if (peekShow) {
      if (run.mode === "swap") rig.playReaction("duck");
      else if (run.mode === "retreat") rig.playReaction("retreat");
      else if (typeof rig.glanceAt === "function") {
        try {
          rig.glanceAt(el.getBoundingClientRect(), 620);
        } catch (_) {}
      }
    }

    const full = tier === "full" && !snap;
    const preRect = el.getBoundingClientRect();
    if (full) {
      try {
        beatsOut(ctxFor(run, el, key, theme, celFx, preRect));
      } catch (e) {
        call(() => console.warn("[bm8-choreo] beatsOut", e));
      }
    }

    const commit = () => {
      if (run.cancelled) return;
      const rect = el.getBoundingClientRect();
      const slot = el.parentElement && el.parentElement.classList.contains("bm8-roxy-panel-slot") ? el.parentElement : null;
      const ghostTarget = run.mode === "retreat" && slot ? slot : el;
      const gRect = ghostTarget === el ? rect : ghostTarget.getBoundingClientRect();
      const firsts = captureFirst(neighborTargets(sideKey, new Set([el, ghostTarget])));
      cancelFlips();
      const saved = scrollSave();
      if (run.mode === "swap" && slot && slot.parentNode) slot.parentNode.insertBefore(el, slot);
      ghostify(run, ghostTarget, gRect);
      run.removeTarget = ghostTarget;
      if (run.mode === "swap" && rig && typeof rig.swapPanelInSlot === "function") {
        try {
          rig.swapPanelInSlot(otherPanel);
        } catch (_) {}
      }
      call(o.syncGridClasses);
      run.committed = true;
      scrollRestore(saved);
      playFlips(firsts, neighborTiming(theme, tier));
      let end;
      try {
        if (snap) end = reverseClose(run, el, snap);
        else if (tier === "lite") end = liteClose(run, el);
        else {
          const c = ctxFor(run, el, key, theme, celFx, rect);
          end = (CLOSE[theme] || CLOSE.follow)(c);
          tailOut(c, end);
        }
      } catch (e) {
        call(() => console.warn("[bm8-choreo] close verb", e));
        end = 0;
      }
      T(run, () => markVerbDone(run), end);
      whenAnimsDone(run, () => finishHide(run), end + 220);
    };
    if (full) T(run, commit, 120);
    else commit();
  }

  /* =========================== 展开 =========================== */
  function primeRig(tier, reversing) {
    const side = getSideEl();
    if (!side) return null;
    const hint = tier === "full" && !reversing ? "sunk" : "faded";
    side.dataset.bm8RxEnter = hint;
    return side;
  }

  function fireShow(run, theme, tier, snap) {
    if (run.cancelled || !run.el) return;
    const el = run.el;
    if (run.hold) safeCancel(run.hold);
    run.hold = null;
    let end;
    try {
      if (snap) end = reverseOpen(run, el, snap);
      else if (tier === "lite") end = liteOpen(run, el);
      else {
        const c = ctxFor(run, el, run.key, theme, celFxNow(), el.getBoundingClientRect());
        end = (OPEN[theme] || OPEN.follow)(c);
        beatsIn(c, Math.min(220, Math.round(end * 0.45)));
      }
    } catch (e) {
      call(() => console.warn("[bm8-choreo] open verb", e));
      end = 0;
    }
    T(run, () => markVerbDone(run), end);
    whenAnimsDone(run, () => finishShow(run), 1100);
  }

  function waitVisible(run, el, ms, fn) {
    let fired = false;
    const go = () => {
      if (fired || run.cancelled) return;
      fired = true;
      if (run.io) {
        try {
          run.io.disconnect();
        } catch (_) {}
        run.io = null;
      }
      fn();
    };
    if (typeof IntersectionObserver === "function") {
      try {
        run.io = new IntersectionObserver((entries) => {
          if (entries.some((en) => en.isIntersecting && en.intersectionRatio >= 0.2)) go();
        }, { threshold: [0.2, 0.4] });
        run.io.observe(el);
      } catch (_) {}
    }
    T(run, go, ms);
  }

  function show(key, sopts = {}) {
    const tier = tierNow();
    const prev = runs.get(key);
    let snap = null;
    if (prev) {
      if (prev.kind === "show") return;
      snap = killRun(prev, "reverse");
    }
    if (tier === "off") {
      hardShow(key, sopts);
      return;
    }
    const run = newRun(key, "show", tier);
    const theme = themeNow();
    const sideKey = SIDE_KEYS.has(key);
    const rig = sideKey ? liveRig() : null;
    const peekShow = Boolean(rig && tier === "full" && typeof rig.isPeekVisible === "function" && rig.isPeekVisible() && !rig.getPose());
    let duck = 0;
    if (rig && peekShow && !snap) {
      rig.playReaction("duck");
      duck = 170;
    }
    const commit = () => {
      if (run.cancelled) return;
      const firsts = captureFirst(neighborTargets(sideKey, new Set()));
      cancelFlips();
      call(o.syncGridClasses);
      const el = call(o.mountSection, key);
      if (!el) {
        if (sideKey) call(o.syncRoxyRig);
        endRun(run);
        return;
      }
      run.el = el;
      el.__bm8scEntering = true;
      run.committed = true;
      if (!snap) run.hold = A(run, el, [{ opacity: 0 }, { opacity: 0 }], { duration: 6000 });
      if (sideKey) {
        const side = primeRig(tier, Boolean(snap));
        call(o.syncRoxyRig);
        if (side) delete side.dataset.bm8RxEnter;
      }
      call(o.refreshGlow);
      playFlips(firsts, neighborTiming(theme, tier));
      const fire = () => fireShow(run, theme, tier, snap);
      if (snap || isInView(el)) {
        T(run, fire, snap ? 0 : tier === "full" ? 80 : 20);
      } else {
        call(sopts.closePopover);
        doScroll(el, "smooth");
        waitVisible(run, el, 550, fire);
      }
    };
    if (duck) T(run, commit, duck);
    else commit();
  }

  /* =========================== 全部显示 =========================== */
  function showAll(newKeys, sopts = {}) {
    const keys = SECTION_ORDER.filter((k) => Array.isArray(newKeys) && newKeys.includes(k));
    const tier = tierNow();
    keys.forEach((k) => {
      const p = runs.get(k);
      if (p) killRun(p, p.kind === "hide" ? "reverse" : "finish");
    });
    call(sopts.closePopover);
    if (!keys.length) {
      call(o.syncGridClasses);
      return;
    }
    if (tier === "off") {
      call(o.syncGridClasses);
      const els = keys.map((k) => call(o.mountSection, k)).filter(Boolean);
      call(o.syncRoxyRig);
      call(o.refreshGlow);
      const off = els.find((x) => !isInView(x));
      if (off) doScroll(off, "auto");
      return;
    }
    const theme = themeNow();
    const g = { keys: new Set(keys), runs: new Map(), io: null, tid: 0 };
    groups.add(g);
    keys.forEach((k) => g.runs.set(k, newRun(k, "show", tier)));
    const sideInvolved = keys.some((k) => SIDE_KEYS.has(k));
    const rig = sideInvolved ? liveRig() : null;
    let duck = 0;
    if (rig && tier === "full" && typeof rig.isPeekVisible === "function" && rig.isPeekVisible() && !rig.getPose()) {
      rig.playReaction("duck");
      duck = 170;
    }
    const alive = (k) => {
      const r = g.runs.get(k);
      return r && !r.cancelled && runs.get(k) === r && g.keys.has(k) && getVis()[k] !== false;
    };
    const cleanupGroup = () => {
      if (g.io) {
        try {
          g.io.disconnect();
        } catch (_) {}
        g.io = null;
      }
      if (g.tid) clearTimeout(g.tid);
      g.tid = 0;
      groups.delete(g);
    };
    const commit = () => {
      g.tid = 0;
      const active = keys.filter(alive);
      if (!active.length) {
        cleanupGroup();
        return;
      }
      const firsts = captureFirst(neighborTargets(sideInvolved, new Set()));
      cancelFlips();
      call(o.syncGridClasses);
      const mounted = [];
      for (const k of active) {
        const r = g.runs.get(k);
        const el = call(o.mountSection, k);
        if (!el) {
          endRun(r);
          continue;
        }
        r.el = el;
        r.committed = true;
        el.__bm8scEntering = true;
        r.hold = A(r, el, [{ opacity: 0 }, { opacity: 0 }], { duration: 6000 });
        mounted.push(r);
      }
      if (sideInvolved) {
        const side = primeRig(tier, false);
        call(o.syncRoxyRig);
        if (side) delete side.dataset.bm8RxEnter;
      }
      call(o.refreshGlow);
      playFlips(firsts, neighborTiming(theme, tier));
      mounted.sort((a, b) => {
        const ra = a.el.getBoundingClientRect();
        const rb = b.el.getBoundingClientRect();
        return Math.round(ra.top - rb.top) || Math.round(ra.left - rb.left);
      });
      const start = () => {
        cleanupGroup();
        mounted.forEach((r, i) => T(r, () => fireShow(r, theme, tier, null), (tier === "full" ? 80 : 20) + i * (tier === "full" ? 90 : 30)));
      };
      const firstOff = mounted.find((r) => !isInView(r.el));
      if (!firstOff) {
        start();
        return;
      }
      doScroll(firstOff.el, "smooth");
      let fired = false;
      const go = () => {
        if (fired) return;
        fired = true;
        start();
      };
      if (typeof IntersectionObserver === "function") {
        try {
          g.io = new IntersectionObserver((entries) => {
            if (entries.some((en) => en.isIntersecting && en.intersectionRatio >= 0.2)) go();
          }, { threshold: [0.2, 0.4] });
          g.io.observe(firstOff.el);
        } catch (_) {}
      }
      g.tid = setTimeout(go, 550);
    };
    if (duck) g.tid = setTimeout(commit, duck);
    else commit();
  }

  /* =========================== 全量打断 =========================== */
  function cancelAll() {
    groups.forEach((g) => {
      if (g.io) {
        try {
          g.io.disconnect();
        } catch (_) {}
      }
      if (g.tid) clearTimeout(g.tid);
    });
    groups.clear();
    Array.from(runs.values()).forEach((r) => killRun(r, "finish"));
    runs.clear();
    cancelFlips();
    allSprites.forEach((sp) => sp.parentNode && sp.remove());
    allSprites.clear();
    if (settleTid) clearTimeout(settleTid);
    settleTid = 0;
    const r = liveRig();
    if (r && typeof r.getPose === "function" && r.getPose() && typeof r.resetPose === "function") r.resetPose();
    if (layer && layer.parentNode) layer.remove();
    layer = null;
  }

  return {
    hide,
    show,
    showAll,
    cancelAll,
    /** 调试：当前进行中的板块运行数 */
    get activeCount() {
      return runs.size;
    }
  };
}

/* ============================== P0 · 版面计数滚轮 ============================== */

function splitDiff(a, b) {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s += 1;
  return { prefix: a.slice(0, p), suffix: s ? a.slice(a.length - s) : "", oldMid: a.slice(p, a.length - s), newMid: b.slice(p, b.length - s) };
}

function animateCountBadge(btnEl, prevText, nextText, dir) {
  if (!btnEl) return;
  const span = btnEl.matches && btnEl.matches("span") ? btnEl : btnEl.querySelector ? btnEl.querySelector(":scope > span") : null;
  if (!span) return;
  const next = String(nextText == null ? "" : nextText);
  const prev = String(prevText == null ? span.textContent || "" : prevText);
  if (span._bm8RollTid) {
    clearTimeout(span._bm8RollTid);
    span._bm8RollTid = 0;
  }
  (span._bm8RollAnims || []).forEach(safeCancel);
  span._bm8RollAnims = [];
  const tier = tierOf(span);
  if (tier === "off" || prev === next) {
    span.textContent = next;
    return;
  }
  if (tier === "lite") {
    span.textContent = next;
    const a = rawAnimate(span, [{ opacity: 0.25 }, { opacity: 1 }], { duration: 160, easing: "ease-out", fill: "none" });
    if (a) span._bm8RollAnims.push(a);
    return;
  }
  let d = Number(dir);
  if (!d) {
    const pn = Number((prev.match(/(\d+)\s*\/\s*\d+/) || [])[1] || 4);
    const nn = Number((next.match(/(\d+)\s*\/\s*\d+/) || [])[1] || 4);
    d = nn >= pn ? 1 : -1;
  }
  const sd = splitDiff(prev, next);
  const roll = h("span.bm8-sc-roll", [h("span.bm8-sc-roll-old", { text: sd.oldMid || "\u200b" }), h("span.bm8-sc-roll-new", { text: sd.newMid || "\u200b" })]);
  span.textContent = "";
  if (sd.prefix) span.appendChild(document.createTextNode(sd.prefix));
  span.appendChild(roll);
  if (sd.suffix) span.appendChild(document.createTextNode(sd.suffix));
  const up = d > 0 ? -1 : 1;
  const a1 = rawAnimate(roll.firstChild, [{ transform: "translateY(0%)", opacity: 1 }, { transform: `translateY(${up * 100}%)`, opacity: 0 }], { duration: 240, easing: "cubic-bezier(.4,0,.2,1)" });
  const a2 = rawAnimate(roll.lastChild, [{ transform: `translateY(${-up * 100}%)`, opacity: 0 }, { transform: "translateY(0%)", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  span._bm8RollAnims = [a1, a2].filter(Boolean);
  span._bm8RollTid = setTimeout(() => {
    span._bm8RollTid = 0;
    span._bm8RollAnims = [];
    if (roll.isConnected) span.textContent = next;
  }, 280);
}

/* ============================== P0-A · 看完第 X 集落章 ============================== */

function fxChild(parent, cls, html, life = 900) {
  if (!parent) return null;
  const n = h("span.bm8-sc-ep-fx", { cls, attr: { "aria-hidden": "true" } });
  if (html) n.innerHTML = html;
  parent.appendChild(n);
  setTimeout(() => n.parentNode && n.remove(), Math.min(1400, life));
  return n;
}

function triggerEpisodeStamp(heroEl, opts = {}) {
  if (!heroEl) return;
  const tier = tierOf(heroEl);
  if (tier === "off") return;
  const watched = Number(opts.watchedEpisode) || 0;
  const prevW = Number(opts.prevWatched);
  const total = Number(opts.totalEpisodes) || 0;
  const root = rootOf(heroEl) || heroEl;
  const theme = themeOf(root);
  const celFx = celFxOf(root);
  if (heroEl._bm8EpFx) {
    heroEl._bm8EpFx.forEach(safeCancel);
  }
  const anims = [];
  heroEl._bm8EpFx = anims;
  const push = (a) => a && anims.push(a);

  const num = heroEl.querySelector(".bm7-hero-ep");
  if (num) push(rawAnimate(num, [{ transform: "translateY(6px)", opacity: 0.3 }, { transform: "translateY(0px)", opacity: 1 }], { duration: tier === "lite" ? 160 : 260, easing: "cubic-bezier(.2,.8,.2,1)", fill: "none" }));

  const bar = heroEl.querySelector(".bm7-ep-bar .bm7-ep-bar-fill");
  if (bar && total > 0) {
    const from = Math.max(0, Math.min(100, ((Number.isFinite(prevW) ? prevW : watched - 1) / total) * 100));
    const to = Math.max(0, Math.min(100, (watched / total) * 100));
    push(rawAnimate(bar, [{ width: `${from}%` }, { width: `${to}%` }], { duration: tier === "lite" ? 160 : 420, easing: "cubic-bezier(.3,.7,.2,1)", fill: "none" }));
    return;
  }
  const strip = heroEl.querySelector(".bm7-ep-strip");
  if (!strip || watched <= 0) return;
  const cells = Array.from(strip.querySelectorAll(".bm7-ep:not(.is-more)"));
  const cell = cells[watched - 1];
  if (!cell) return;
  if (tier === "lite") {
    push(rawAnimate(cell, [{ opacity: 0.35 }, { opacity: 1 }], { duration: 160, easing: "ease-out", fill: "none" }));
    return;
  }
  cell.classList.add("bm8-sc-ep-host");
  setTimeout(() => cell.classList.remove("bm8-sc-ep-host"), 1000);
  const b = baseT(cell);
  const nextCell = cells[watched];
  const spacing = nextCell ? nextCell.getBoundingClientRect().left - cell.getBoundingClientRect().left : 0;
  if (theme === "roxy") {
    const ink = fxChild(cell, "is-ink", "", 760);
    push(rawAnimate(ink, [{ transform: "scale(0)", opacity: 0.95 }, { offset: 0.5, transform: "scale(1.15)", opacity: 0.85 }, { transform: "scale(1.5)", opacity: 0 }], { duration: 620, easing: "cubic-bezier(.2,.7,.3,1)" }));
    fxChild(cell, "is-check", CHECK_SVG, 820);
    push(rawAnimate(cell, [{ transform: post(b, "scale(1)") }, { offset: 0.4, transform: post(b, "scale(1.12)") }, { transform: post(b, "scale(1)") }], { duration: 360, easing: "cubic-bezier(.3,.7,.2,1)", fill: "none" }));
  } else if (theme === "paper") {
    push(rawAnimate(cell, [{ transform: post(b, "scale(1.28) rotate(-4deg)"), opacity: 0.4 }, { offset: 0.45, transform: post(b, "scale(.94) rotate(0deg)"), opacity: 1 }, { transform: post(b, "scale(1) rotate(0deg)"), opacity: 1 }], { duration: 300, easing: "cubic-bezier(.5,0,.75,0)", fill: "none" }));
    const ring = fxChild(cell, "is-stamp", "", 640);
    push(rawAnimate(ring, [{ opacity: 0, transform: "scale(1.3)" }, { offset: 0.35, opacity: 0.8, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.06)" }], { duration: 600, easing: "ease-out" }));
  } else if (theme === "glow") {
    push(rawAnimate(cell, [{ boxShadow: "0 0 0 0 transparent" }, { offset: 0.35, boxShadow: "0 0 0 3px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 50%, transparent), 0 0 14px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 45%, transparent)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 620, easing: "ease-out", fill: "none" }));
    if (spacing) {
      const orb = fxChild(cell, "is-orb", "", 720);
      push(rawAnimate(orb, [{ transform: "translateX(0px) scale(.6)", opacity: 0 }, { offset: 0.25, opacity: 1 }, { transform: `translateX(${spacing.toFixed(1)}px) scale(1)`, opacity: 0 }], { duration: 560, delay: 160, easing: "cubic-bezier(.4,0,.2,1)" }));
    }
  } else if (theme === "cinema") {
    const flash = fxChild(cell, "is-flash", "", 420);
    push(rawAnimate(flash, [{ opacity: 0 }, { offset: 0.15, opacity: 0.95 }, { offset: 0.35, opacity: 0.1 }, { offset: 0.5, opacity: 0.6 }, { opacity: 0 }], { duration: 360, easing: "linear" }));
    if (nextCell) {
      const nb = baseT(nextCell);
      push(rawAnimate(nextCell, [{ transform: post(nb, "translateX(0px)") }, { offset: 0.5, transform: post(nb, "translateX(1.5px)") }, { transform: post(nb, "translateX(0px)") }], { duration: 160, delay: 300, easing: "steps(2, end)", fill: "none" }));
    }
  } else if (theme === "cel") {
    const tone = fxChild(cell, "is-tone", "", 640);
    push(rawAnimate(tone, [{ clipPath: "inset(0% 100% 0% 0%)", opacity: 1 }, { offset: 0.6, clipPath: "inset(0% 0% 0% 0%)", opacity: 1 }, { clipPath: "inset(0% 0% 0% 0%)", opacity: 0 }], { duration: 560, easing: "cubic-bezier(.2,.9,.25,1)" }));
    if (celFx === "ripple") {
      const r = fxChild(cell, "is-ring", "", 640);
      push(rawAnimate(r, [{ transform: "scale(.4)", opacity: 0.8 }, { transform: "scale(2.2)", opacity: 0 }], { duration: 560, delay: 200, easing: "ease-out" }));
    } else {
      const s = fxChild(cell, celFx === "veil" ? "is-star is-veil" : "is-star", STAR_SVG, 640);
      push(rawAnimate(s, [{ transform: "scale(.2) rotate(0deg)", opacity: 0 }, { offset: 0.5, transform: "scale(1.1) rotate(30deg)", opacity: 1 }, { transform: "scale(0) rotate(50deg)", opacity: 0 }], { duration: 520, delay: 220, easing: "ease-out" }));
    }
  } else {
    const fill = fxChild(cell, "is-fill", "", 520);
    push(rawAnimate(fill, [{ clipPath: "inset(0% 100% 0% 0%)", opacity: 0.9 }, { offset: 0.7, clipPath: "inset(0% 0% 0% 0%)", opacity: 0.9 }, { clipPath: "inset(0% 0% 0% 0%)", opacity: 0 }], { duration: 420, easing: "cubic-bezier(.2,0,0,1)" }));
  }
  if (nextCell && theme !== "cinema") {
    push(rawAnimate(nextCell, [{ opacity: 0.4 }, { opacity: 1 }], { duration: 360, delay: 260, easing: "ease-out", fill: "none" }));
  }
  if (opts.isCompleted) {
    strip.classList.add("bm8-sc-ep-host");
    setTimeout(() => strip.classList.remove("bm8-sc-ep-host"), 1100);
    const sweep = fxChild(strip, "is-complete", "", 1000);
    push(rawAnimate(sweep, [{ transform: "translateX(-60%)", opacity: 0 }, { offset: 0.3, opacity: 0.85 }, { transform: "translateX(160%)", opacity: 0 }], { duration: 900, delay: 240, easing: "cubic-bezier(.4,0,.2,1)" }));
  }
}

/* ============================== P0-A · 随手记一句展开条 ============================== */

function animateQuipBarReveal(quipBarEl, expanding, onDone) {
  const done = () => {
    if (typeof onDone === "function") {
      try {
        onDone();
      } catch (_) {}
    }
  };
  if (!quipBarEl || !quipBarEl.isConnected) {
    done();
    return;
  }
  const tier = tierOf(quipBarEl);
  if (quipBarEl._bm8QuipAnims) quipBarEl._bm8QuipAnims.forEach(safeCancel);
  if (quipBarEl._bm8QuipTid) clearTimeout(quipBarEl._bm8QuipTid);
  quipBarEl._bm8QuipAnims = [];
  if (tier === "off") {
    done();
    return;
  }
  const theme = themeOf(rootOf(quipBarEl));
  const H = Math.max(1, quipBarEl.scrollHeight || quipBarEl.offsetHeight || 40);
  const dur = tier === "lite" ? 180 : 300;
  const prevOverflow = quipBarEl.style.overflow;
  quipBarEl.style.overflow = "hidden";
  const hFrames = expanding
    ? [{ height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginTop: "0px" }, { height: `${H}px`, opacity: 1 }]
    : [{ height: `${H}px`, opacity: 1 }, { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginTop: "0px" }];
  const list = [rawAnimate(quipBarEl, hFrames, { duration: dur, easing: "cubic-bezier(.3,.7,.2,1)", fill: expanding ? "none" : "forwards" })];
  if (tier === "full") {
    const b = baseT(quipBarEl);
    let mat = null;
    if (theme === "roxy") mat = [{ clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)" }];
    else if (theme === "paper") mat = [{ transform: post(b, "perspective(600px) rotateX(-60deg)"), transformOrigin: "50% 0%" }, { transform: post(b, "perspective(600px) rotateX(0deg)"), transformOrigin: "50% 0%" }];
    else if (theme === "glow") mat = [{ boxShadow: "0 0 0 0 transparent" }, { offset: 0.6, boxShadow: "0 0 18px 2px color-mix(in srgb, var(--bm7-ambient, var(--bm7-accent)) 35%, transparent)" }, { boxShadow: "0 0 0 0 transparent" }];
    else if (theme === "cinema") mat = [{ clipPath: "inset(50% 0% 50% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)" }];
    else if (theme === "cel") mat = [{ transform: post(b, "translateY(-6px)") }, { transform: post(b, "translateY(0px)") }];
    if (mat) {
      const frames = expanding || theme === "glow" ? mat : mat.slice().reverse();
      list.push(rawAnimate(quipBarEl, frames, { duration: dur, easing: "cubic-bezier(.3,.7,.2,1)", fill: expanding ? "none" : "forwards" }));
    }
  }
  quipBarEl._bm8QuipAnims = list.filter(Boolean);
  quipBarEl._bm8QuipTid = setTimeout(() => {
    quipBarEl._bm8QuipTid = 0;
    if (expanding) {
      quipBarEl._bm8QuipAnims.forEach(safeCancel);
      quipBarEl._bm8QuipAnims = [];
      quipBarEl.style.overflow = prevOverflow;
      done();
    } else {
      // 收起：先交给调用方移除/重绘，再解除 forwards 填充，杜绝最后一帧闪回
      quipBarEl.style.overflow = prevOverflow;
      done();
      quipBarEl._bm8QuipAnims.forEach(safeCancel);
      quipBarEl._bm8QuipAnims = [];
    }
  }, dur + 16);
}

/* ============================== P0-C · 随机抽牌落地仪式 ============================== */

function playRandomPickLanding(ctx = {}) {
  const front = ctx.front;
  const root = ctx.root || (front && front.closest ? front.closest(".bm7-pick") : null);
  if (!front) return;
  const tier = ctx.tier || tierOf(root || front);
  if (tier === "off") return;
  const themeRoot = ctx.themeRoot || rootOf(root || front);
  const theme = themeOf(themeRoot);
  const celFx = ctx.celFx || celFxOf(themeRoot);
  if (front._bm8LandAnims) front._bm8LandAnims.forEach(safeCancel);
  const anims = [];
  front._bm8LandAnims = anims;
  const push = (a) => a && anims.push(a);
  const b = baseT(front);
  const deck = ctx.deck || (front.parentElement || null);
  const fxIn = (cls, html, life) => {
    if (!deck) return null;
    const n = h("span.bm8-sc-pick-fx", { cls, attr: { "aria-hidden": "true" } });
    if (html) n.innerHTML = html;
    deck.appendChild(n);
    setTimeout(() => n.parentNode && n.remove(), Math.min(1300, life || 900));
    return n;
  };
  if (tier === "lite") {
    push(rawAnimate(front, [{ transform: post(b, "translateY(-6px)"), opacity: 0.7 }, { transform: post(b, "translateY(0px)"), opacity: 1 }], { duration: 160, easing: "ease-out", fill: "none" }));
    return;
  }
  const info = ctx.info;
  const title = info && info.querySelector ? info.querySelector(".bm7-pick-title") : null;
  if (theme === "roxy") {
    push(rawAnimate(front, [{ transform: post(b, "translateY(-8px) scale(1.03)") }, { offset: 0.6, transform: post(b, "translateY(1px) scale(.99)") }, { transform: post(b, "translateY(0px) scale(1)") }], { duration: 360, easing: "cubic-bezier(.3,.7,.2,1)", fill: "none" }));
    const ring = fxIn("is-rx-ring", "", 760);
    push(rawAnimate(ring, [{ transform: "translate(-50%, 0) scale(.3)", opacity: 0.9 }, { transform: "translate(-50%, 0) scale(2.2)", opacity: 0 }], { duration: 640, delay: 120, easing: "ease-out" }));
    if (title) push(rawAnimate(title, [{ clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)" }], { duration: 460, delay: 80, easing: "cubic-bezier(.3,.6,.3,1)", fill: "none" }));
  } else if (theme === "paper") {
    push(rawAnimate(front, [{ transform: post(b, "translateY(-12px) scale(1.04)") }, { offset: 0.7, transform: post(b, "translateY(0px) scale(.985)") }, { transform: post(b, "translateY(0px) scale(1)") }], { duration: 220, easing: "cubic-bezier(.5,0,.75,0)", fill: "none" }));
    const sh = fxIn("is-pp-shadow", "", 700);
    push(rawAnimate(sh, [{ transform: "translateX(-50%) scaleX(.6)", opacity: 0.15 }, { offset: 0.35, transform: "translateX(-50%) scaleX(1.05)", opacity: 0.5 }, { transform: "translateX(-50%) scaleX(1)", opacity: 0 }], { duration: 640, easing: "ease-out" }));
  } else if (theme === "glow") {
    const halo = ctx.halo;
    if (halo) {
      const hb = baseT(halo);
      push(rawAnimate(halo, [{ transform: post(hb, "scale(.7)"), opacity: 1 }, { offset: 0.5, transform: post(hb, "scale(1.35)"), opacity: 0.85 }, { transform: post(hb, "scale(1)"), opacity: 1 }], { duration: 560, easing: "cubic-bezier(.3,.7,.2,1)", fill: "none" }));
    }
    const bloom = fxIn("is-gl-bloom", "", 760);
    push(rawAnimate(bloom, [{ transform: "translate(-50%, -50%) scale(.3)", opacity: 0 }, { offset: 0.25, opacity: 0.8 }, { transform: "translate(-50%, -50%) scale(1.8)", opacity: 0 }], { duration: 680, easing: "ease-out" }));
  } else if (theme === "cinema") {
    const spot = fxIn("is-cn-spot", "", 1150);
    push(rawAnimate(spot, [{ opacity: 0 }, { offset: 0.08, opacity: 0.9 }, { offset: 0.14, opacity: 0.3 }, { offset: 0.2, opacity: 0.85 }, { offset: 0.75, opacity: 0.6 }, { opacity: 0 }], { duration: 1100, easing: "linear" }));
    push(rawAnimate(front, [{ filter: "brightness(.7)" }, { offset: 0.3, filter: "brightness(1.12)" }, { filter: "brightness(1)" }], { duration: 520, easing: "ease-out", fill: "none" }));
  } else if (theme === "cel") {
    push(rawAnimate(front, [{ transform: post(b, "translateY(-8px)"), boxShadow: "0 16px 28px -14px color-mix(in srgb, var(--bm7-accent) 45%, transparent)" }, { offset: 0.7, transform: post(b, "translateY(1px)") }, { transform: post(b, "translateY(0px)"), boxShadow: "0 0 0 0 rgba(0,0,0,0)" }], { duration: 380, easing: "cubic-bezier(.2,.9,.25,1)", fill: "none" }));
    const lens = lensMod();
    if (deck && typeof lens.spawnCelOpticalSweep === "function") {
      try {
        lens.spawnCelOpticalSweep(deck, 1, { variant: celFx });
      } catch (_) {}
    }
  } else {
    push(rawAnimate(front, [{ transform: post(b, "scale(.96)") }, { offset: 0.6, transform: post(b, "scale(1.03)") }, { transform: post(b, "scale(1)") }], { duration: 320, easing: "cubic-bezier(.3,.7,.2,1)", fill: "none" }));
  }
}

/* ============================== 样式 ============================== */

const SECTION_CHOREO_CSS = String.raw`
/* ===== v0.9.9 板块开合编排器 ===== */
.bm8-sc-layer{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none !important;overflow:hidden;z-index:30;contain:layout style;}
.bm8-sc-sprite{position:absolute;pointer-events:none !important;box-sizing:border-box;will-change:transform,opacity;}
.bm7-root .bm8-sc-ghost,.bm7-root .bm8-sc-ghost.bm7-section-leaving{animation:none !important;transition:none !important;pointer-events:none !important;}
.bm7-root .bm8-sc-ghost *{transition:none !important;}

/* 洛琪希手记 */
.bm8-sc-sprite.is-rx-scroll{border-radius:8px;background:linear-gradient(180deg,#f7efdc 0%,#e6d3ab 36%,#c7aa76 52%,#ead9b5 70%,#f4ead2 100%);box-shadow:0 3px 8px -2px rgb(70 48 20 / .35),inset 0 0 0 1px rgb(120 90 50 / .28);}
.bm8-sc-sprite.is-rx-scroll::before,.bm8-sc-sprite.is-rx-scroll::after{content:"";position:absolute;top:-2px;bottom:-2px;width:7px;border-radius:4px;background:linear-gradient(180deg,#a5824f,#6f5230);}
.bm8-sc-sprite.is-rx-scroll::before{left:-3px;}
.bm8-sc-sprite.is-rx-scroll::after{right:-3px;}
.theme-dark .bm8-sc-sprite.is-rx-scroll{filter:brightness(.78) saturate(.9);}
.bm8-sc-sprite.is-rx-seal{border-radius:50% 50% 50% 50% / 58% 58% 42% 42%;background:radial-gradient(circle at 35% 30%,#a8dcff,#4d7fd0 55%,#3f56b0 80%);box-shadow:0 2px 5px rgb(30 50 120 / .38);}
.bm8-sc-sprite.is-rx-ring{border-radius:50%;border:1.5px solid rgb(90 160 230 / .75);box-shadow:0 0 6px rgb(120 190 255 / .35);}
.bm8-sc-sprite.is-rx-water svg{overflow:visible;}
.bm8-sc-sprite.is-rx-water path{fill:none;stroke:rgb(90 168 236 / .85);stroke-width:1.6;stroke-linecap:round;stroke-dasharray:1;stroke-dashoffset:1;animation:bm8-sc-draw .52s cubic-bezier(.3,.6,.3,1) forwards,bm8-sc-fade .62s ease-in forwards;}
.bm8-sc-sprite.is-rx-water path + path{stroke:rgb(226 180 92 / .8);stroke-width:1.2;}
.bm8-sc-sprite.is-rx-glyph{font-family:var(--font-text,serif);font-size:14px;line-height:16px;text-align:center;color:#3f6fc0;text-shadow:0 0 6px rgb(120 190 255 / .65);}
.theme-dark .bm8-sc-sprite.is-rx-glyph{color:#9ccdff;}
.bm8-sc-sprite.is-rx-mark{font-size:28px;line-height:32px;text-align:center;color:rgb(63 100 190 / .7);text-shadow:0 0 10px rgb(120 190 255 / .45);}
.bm8-sc-sprite.is-rx-wash{border-radius:14px;background:linear-gradient(180deg,transparent,rgb(111 192 255 / .30) 45%,rgb(63 86 176 / .16) 62%,transparent);}
.bm8-sc-sprite.is-rx-flap{border-radius:8px;transform-origin:100% 50%;background:linear-gradient(90deg,#e8d8b4,#f8f1df 55%,#e2cfa6);box-shadow:0 2px 10px rgb(70 48 20 / .25),inset 0 0 0 1px rgb(140 105 60 / .25);}
.theme-dark .bm8-sc-sprite.is-rx-flap{filter:brightness(.72);}
.bm8-sc-sprite.is-rx-ribbon{border-radius:0 0 3px 3px;background:linear-gradient(180deg,#6b8fe0,#3f56b0);box-shadow:0 1px 3px rgb(30 50 120 / .3);}

/* 暖色纸本（零发光） */
.bm8-sc-sprite.is-pp-shade{border-radius:var(--bm7-radius,14px);transform-origin:50% 0%;background:linear-gradient(180deg,rgb(120 80 40 / 0) 0%,rgb(110 72 36 / .34) 100%);}
.bm8-sc-sprite.is-pp-crease{background:linear-gradient(90deg,transparent,rgb(140 100 60 / .55) 12%,rgb(140 100 60 / .55) 88%,transparent);}
.theme-dark .bm8-sc-sprite.is-pp-crease{background:linear-gradient(90deg,transparent,rgb(240 220 190 / .32) 12%,rgb(240 220 190 / .32) 88%,transparent);}
.bm8-sc-sprite.is-pp-leaf{border-radius:50%;background:radial-gradient(closest-side at 40% 50%,rgb(90 70 40 / .16),transparent 72%),radial-gradient(closest-side at 72% 38%,rgb(90 70 40 / .12),transparent 70%);}
.theme-dark .bm8-sc-sprite.is-pp-leaf{background:radial-gradient(closest-side at 40% 50%,rgb(0 0 0 / .28),transparent 72%),radial-gradient(closest-side at 72% 38%,rgb(0 0 0 / .2),transparent 70%);}
.bm8-sc-sprite.is-pp-circle svg{overflow:visible;}
.bm8-sc-sprite.is-pp-circle path{fill:none;stroke:#8a6a3a;stroke-width:1.5;stroke-linecap:round;stroke-dasharray:1;stroke-dashoffset:1;animation:bm8-sc-draw .2s ease-out forwards,bm8-sc-fade .55s ease-in .2s forwards;}
.theme-dark .bm8-sc-sprite.is-pp-circle path{stroke:#d6b98a;}

/* 封面柔光 */
.bm8-sc-sprite.is-gl-orb{border-radius:50%;background:radial-gradient(circle,#fff 0%,color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 80%,#fff) 35%,transparent 72%);box-shadow:0 0 18px 6px color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 45%,transparent);}
.bm8-sc-sprite.is-gl-bloom{border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 42%,transparent),transparent 75%);}
.bm8-sc-sprite.is-gl-halo{border-radius:var(--bm7-radius,14px);box-shadow:0 0 0 1px color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 30%,transparent),0 0 26px 2px color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 24%,transparent);}

/* 夜间影院 */
.bm8-sc-sprite.is-cn-line{background:linear-gradient(90deg,transparent,#f2b866 15%,#ffd89a 50%,#f2b866 85%,transparent);box-shadow:0 0 10px 2px rgb(240 170 80 / .55);transform-origin:50% 50%;}
.bm8-sc-sprite.is-cn-edge{background:linear-gradient(90deg,transparent,rgb(240 170 80 / .75),transparent);}
.bm8-sc-sprite.is-cn-dust{border-radius:50%;background:rgb(255 220 160 / .9);box-shadow:0 0 4px rgb(255 200 120 / .8);}
.bm8-sc-sprite.is-cn-sprocket{border-radius:2px;background:repeating-linear-gradient(90deg,rgb(255 226 180 / .55) 0 5px,transparent 5px 11px) center / 100% 4px no-repeat,rgb(24 19 14 / .82);}

/* 晴空画集 */
.bm8-sc-sprite.is-cel-tone{border-radius:var(--bm7-radius,14px);background-image:radial-gradient(color-mix(in srgb,var(--bm7-accent) 38%,transparent) 1.1px,transparent 1.5px);background-size:7px 7px;}
.bm8-sc-sprite.is-cel-box{overflow:hidden;border-radius:var(--bm7-radius,14px);}
.bm8-sc-sprite.is-cel-star svg{fill:#9fd6ff;filter:drop-shadow(0 0 3px rgb(160 215 255 / .9));}
.bm8-sc-sprite.is-cel-ring{border-radius:50%;border:1.5px solid rgb(255 255 255 / .9);box-shadow:0 0 0 1px rgb(150 205 255 / .5),inset 0 0 6px rgb(190 225 255 / .6);}
.bm8-sc-sprite.is-cel-bang{font-weight:900;font-size:16px;line-height:18px;text-align:center;color:#ff5d6c;text-shadow:0 1px 0 #fff,0 0 4px rgb(255 255 255 / .9);}

/* 版面计数滚轮 */
.bm8-sc-roll{display:inline-grid;overflow:hidden;vertical-align:bottom;line-height:inherit;}
.bm8-sc-roll > span{grid-area:1 / 1;white-space:pre;}

/* 集数落章 */
.bm7-root .bm8-sc-ep-host{position:relative;overflow:visible !important;}
.bm8-sc-ep-fx{position:absolute;pointer-events:none;inset:0;border-radius:inherit;}
.bm8-sc-ep-fx.is-ink{inset:-3px;border-radius:50%;background:radial-gradient(circle,rgb(63 86 176 / .85),rgb(111 192 255 / .35) 60%,transparent 72%);}
.bm8-sc-ep-fx.is-check{inset:auto -7px auto auto;top:-8px;width:12px;height:12px;}
.bm8-sc-ep-fx.is-check svg{overflow:visible;}
.bm8-sc-ep-fx.is-check path{fill:none;stroke:#3f56b0;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;stroke-dashoffset:1;animation:bm8-sc-draw .26s ease-out .16s forwards,bm8-sc-fade .4s ease-in .5s forwards;}
.theme-dark .bm8-sc-ep-fx.is-check path{stroke:#9ccdff;}
.bm8-sc-ep-fx.is-stamp{inset:-4px;border-radius:40% 55% 45% 60%;border:2px solid rgb(150 60 40 / .55);}
.bm8-sc-ep-fx.is-orb{inset:auto;left:50%;top:50%;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;background:radial-gradient(circle,#fff,color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 80%,#fff) 45%,transparent 75%);box-shadow:0 0 10px 3px color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 45%,transparent);}
.bm8-sc-ep-fx.is-flash{background:rgb(255 236 200 / .95);}
.bm8-sc-ep-fx.is-tone{background-image:radial-gradient(color-mix(in srgb,var(--bm7-accent) 70%,transparent) 1px,transparent 1.4px);background-size:4px 4px;}
.bm8-sc-ep-fx.is-ring{inset:-2px;border-radius:50%;border:1.5px solid rgb(255 255 255 / .9);box-shadow:0 0 0 1px rgb(150 205 255 / .5);}
.bm8-sc-ep-fx.is-star{inset:auto -6px auto auto;top:-7px;width:10px;height:10px;}
.bm8-sc-ep-fx.is-star svg{fill:#9fd6ff;}
.bm8-sc-ep-fx.is-star.is-veil svg{fill:#fff;filter:drop-shadow(0 0 2px rgb(150 200 240 / .9));}
.bm8-sc-ep-fx.is-fill{background:var(--bm7-accent);mix-blend-mode:normal;}
.bm8-sc-ep-fx.is-complete{inset:-2px auto -2px 0;width:40%;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--bm7-accent) 35%,transparent),transparent);}

/* 随机抽牌落地 */
.bm8-sc-pick-fx{position:absolute;pointer-events:none;z-index:5;}
.bm8-sc-pick-fx.is-rx-ring{left:50%;bottom:-6px;width:60px;height:16px;border-radius:50%;border:1.5px solid rgb(90 160 230 / .75);}
.bm8-sc-pick-fx.is-pp-shadow{left:50%;bottom:-8px;width:90px;height:12px;border-radius:50%;background:radial-gradient(closest-side,rgb(60 40 20 / .5),transparent);}
.bm8-sc-pick-fx.is-gl-bloom{left:50%;top:50%;width:180px;height:180px;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--bm7-ambient,var(--bm7-accent)) 45%,transparent),transparent 75%);}
.bm8-sc-pick-fx.is-cn-spot{left:-30%;right:-30%;top:-60%;bottom:-10%;background:linear-gradient(180deg,rgb(255 210 140 / 0),rgb(255 205 130 / .3) 40%,rgb(255 200 120 / .12) 80%,transparent);clip-path:polygon(40% 0,60% 0,100% 100%,0 100%);}

@keyframes bm8-sc-draw{to{stroke-dashoffset:0;}}
@keyframes bm8-sc-fade{0%,60%{opacity:1;}100%{opacity:0;}}

.bm7-root[data-bm7-motion-tier="off"] .bm8-sc-sprite,
.bm7-root[data-bm7-motion-tier="off"] .bm8-sc-ep-fx,
.bm7-root[data-bm7-motion-tier="off"] .bm8-sc-pick-fx{display:none !important;}
@media (prefers-reduced-motion: reduce){
  .bm8-sc-sprite,.bm8-sc-ep-fx,.bm8-sc-pick-fx{display:none !important;}
}
`;

module.exports = {
  createSectionChoreographer,
  animateCountBadge,
  triggerEpisodeStamp,
  animateQuipBarReveal,
  playRandomPickLanding,
  SECTION_CHOREO_CSS
};
