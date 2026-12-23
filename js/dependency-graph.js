import { CONFIG } from './load-config.js';
import { COLOURS, ICON_HEX, TIER_ICONS } from './constants.js';
import { showPerkPopup, hideNoteLinkPopup } from './note-link-popup.js';

// ── DEPENDENCY GRAPH MODAL ──
// Left-to-right DAG of perk dependencies (requiredPerks):
//   C-tier column → B-tier → A-tier → S-tier
// Rectangular nodes mirror the tree cards (chapter colour square, tier icon,
// name), edges are grey curves. The viewport supports wheel zoom, background
// pan, and dragging nodes with an under-damped spring snapping them home.

const NODE_W = 272;
const NODE_H = 38;
const ROW_GAP = 14;
const COL_GAP = 170;
const PAD_X = 70;
const PAD_Y = 60;
const TIER_ORDER = ['c-tier', 'b-tier', 'a-tier', 's-tier'];
const COLOR_MAP = {
  orange: 'o',
  red: 'r',
  blue: 'b',
  green: 'g',
  purple: 'p',
  yellow: 'y',
  black: 'k',
  o: 'o',
  r: 'r',
  b: 'b',
  g: 'g',
  p: 'p',
  y: 'y',
  k: 'k',
};
const MIN_SCALE = 0.12;
const MAX_SCALE = 2.6;
const SPRING_K = 190;
const SPRING_DAMP = 11;

// ── DATA ──
const nodes = [];
const nodeById = new Map();
const edges = [];
let chapterIndex = 0;

for (const ch of CONFIG.skills || []) {
  const letter = ch.color
    ? COLOR_MAP[String(ch.color).toLowerCase()] || String(ch.color)[0]
    : COLOURS[chapterIndex % COLOURS.length];
  chapterIndex++;
  const hex = ICON_HEX[letter] || '#888';
  for (const p of ch.perks || []) {
    const tier = TIER_ORDER.includes(String(p.tier).toLowerCase())
      ? String(p.tier).toLowerCase()
      : 'c-tier';
    const node = {
      id: p.id,
      name: p.name || p.id,
      tier,
      hex,
      rawDeps: p.requiredPerks || [],
      parents: [],
      children: [],
      edges: [],
      x: 0,
      y: 0,
      restX: 0,
      restY: 0,
      vx: 0,
      vy: 0,
      state: 'rest',
      el: null,
      sqEl: null,
      sqHover: false,
      sqActive: false,
    };
    nodes.push(node);
    nodeById.set(node.id, node);
  }
}

for (const node of nodes) {
  for (const raw of node.rawDeps) {
    const pid = String(raw).split(':')[0];
    const parent = nodeById.get(pid);
    if (!parent) continue;
    const edge = { parent, child: node, path: null };
    node.parents.push(parent);
    parent.children.push(node);
    parent.edges.push(edge);
    node.edges.push(edge);
    edges.push(edge);
  }
}

// ── LAYOUT: barycentric ordering inside each tier column ──
function computeLayout() {
  const tierNodes = { 'c-tier': [], 'b-tier': [], 'a-tier': [], 's-tier': [] };
  for (const n of nodes) tierNodes[n.tier].push(n);

  const pos = new Map();
  const refreshPos = () => {
    for (const tier of TIER_ORDER) {
      const arr = tierNodes[tier];
      arr.forEach((n, i) =>
        pos.set(n.id, arr.length > 1 ? i / (arr.length - 1) : 0.5),
      );
    }
  };

  for (let pass = 0; pass < 10; pass++) {
    refreshPos();
    const forward = pass % 2 === 0;
    const order = forward ? TIER_ORDER : [...TIER_ORDER].reverse();
    for (const tier of order) {
      const arr = tierNodes[tier];
      const prev = new Map(arr.map((n, i) => [n.id, i]));
      const bary = (n) => {
        const neigh = forward ? n.parents : n.children;
        if (!neigh.length) return pos.get(n.id) ?? 0.5;
        let sum = 0;
        for (const m of neigh) sum += pos.get(m.id) ?? 0.5;
        return sum / neigh.length;
      };
      arr.sort((a, b) => {
        const d = bary(a) - bary(b);
        if (Math.abs(d) > 1e-6) return d;
        return prev.get(a.id) - prev.get(b.id);
      });
    }
  }

  const maxCount = Math.max(...TIER_ORDER.map((t) => tierNodes[t].length));
  const maxColHeight = maxCount * NODE_H + (maxCount - 1) * ROW_GAP;
  const worldW = PAD_X * 2 + TIER_ORDER.length * NODE_W + (TIER_ORDER.length - 1) * COL_GAP;
  const worldH = PAD_Y * 2 + maxColHeight;

  TIER_ORDER.forEach((tier, tierIdx) => {
    const arr = tierNodes[tier];
    const colHeight =
      arr.length * NODE_H + Math.max(0, arr.length - 1) * ROW_GAP;
    const startY = PAD_Y + (maxColHeight - colHeight) / 2;
    arr.forEach((n, i) => {
      n.restX = PAD_X + tierIdx * (NODE_W + COL_GAP);
      n.restY = startY + i * (NODE_H + ROW_GAP);
      n.x = n.restX;
      n.y = n.restY;
    });
  });

  return { worldW, worldH };
}

const layout = computeLayout();

// ── STATE ──
let overlay = null;
let viewport = null;
let world = null;
let edgesSvg = null;
let metaEl = null;
let focusedId = null;
let isOpen = false;
let built = false;
let prevBodyOverflow = '';
let cam = { x: 0, y: 0, scale: 1 };
let interaction = null;
let springRaf = null;
let springLast = 0;

// ── DOM BUILD ──
function build() {
  if (built) return;
  built = true;

  overlay = document.createElement('div');
  overlay.id = 'dep-graph-overlay';
  overlay.innerHTML = `<div id="dep-graph-modal" role="dialog" aria-modal="true" aria-label="Граф зависимостей">
    <div class="dep-graph-header">
      <div class="dep-graph-title"><span aria-hidden="true">🕸</span> Граф зависимостей</div>
      <div class="dep-graph-meta" id="dep-graph-meta"></div>
      <div class="dep-graph-actions">
        <button class="dep-graph-btn" data-action="focus" title="Центрировать выбранный перк">К выбранному</button>
        <button class="dep-graph-btn" data-action="fit" title="Показать весь граф">Весь граф</button>
        <button class="dep-graph-close" data-action="close" title="Закрыть">✕</button>
      </div>
    </div>
    <div class="dep-graph-viewport" id="dep-graph-viewport">
      <div class="dep-graph-world" id="dep-graph-world"></div>
      <div class="dep-graph-hint">Колесо — масштаб · Тянуть фон — камера · Тянуть перк — сместить</div>
    </div>
  </div>`;
  document.body.appendChild(overlay);

  viewport = overlay.querySelector('#dep-graph-viewport');
  world = overlay.querySelector('#dep-graph-world');
  metaEl = overlay.querySelector('#dep-graph-meta');

  const plural = (n, one, few, many) => {
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  };
  metaEl.textContent = `${nodes.length} ${plural(nodes.length, 'перк', 'перка', 'перков')} · ${edges.length} ${plural(edges.length, 'связь', 'связи', 'связей')}`;

  world.style.width = `${layout.worldW}px`;
  world.style.height = `${layout.worldH}px`;

  edgesSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  edgesSvg.setAttribute('class', 'dep-graph-edges');
  edgesSvg.setAttribute('width', String(layout.worldW));
  edgesSvg.setAttribute('height', String(layout.worldH));
  edgesSvg.setAttribute('viewBox', `0 0 ${layout.worldW} ${layout.worldH}`);
  edgesSvg.setAttribute('aria-hidden', 'true');
  world.appendChild(edgesSvg);

  for (const edge of edges) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'dep-graph-edge');
    path.setAttribute('d', edgePath(edge.parent, edge.child));
    edgesSvg.appendChild(path);
    edge.path = path;
  }

  for (const node of nodes) {
    const el = document.createElement('div');
    el.className = 'dep-graph-node';
    el.dataset.perkId = node.id;
    el.dataset.tier = node.tier;
    el.title = `${node.name} · ${node.tier.replace('-tier', '').toUpperCase()}`;

    const sq = document.createElement('span');
    sq.className = 'dep-node-sq note-link-trigger';
    sq.style.background = node.hex;
    sq.title = 'Информация о перке';
    node.sqEl = sq;
    el.appendChild(sq);

    sq.addEventListener('pointerenter', () => {
      node.sqHover = true;
      updateSquareGlow(node);
    });
    sq.addEventListener('pointerleave', () => {
      node.sqHover = false;
      updateSquareGlow(node);
    });
    sq.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    sq.addEventListener('click', (e) => {
      e.stopPropagation();
      showPerkPopup(sq, node.id, node.hex);
    });
    sq.addEventListener('dblclick', (e) => {
      e.stopPropagation();
    });

    const tierSrc = TIER_ICONS[node.tier];
    if (tierSrc) {
      const icon = document.createElement('img');
      icon.className = 'dep-node-tier';
      icon.src = tierSrc;
      icon.alt = '';
      icon.width = 16;
      icon.height = 16;
      el.appendChild(icon);
    }

    const nameEl = document.createElement('span');
    nameEl.className = 'dep-node-name';
    nameEl.textContent = node.name;
    el.appendChild(nameEl);

    node.el = el;
    world.appendChild(el);
    applyNodePos(node);

    el.addEventListener('pointerdown', (e) => startNodeDrag(e, node));
    el.addEventListener('pointerenter', () => setNodeHover(node, true));
    el.addEventListener('pointerleave', () => setNodeHover(node, false));
    el.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      setFocused(node.id);
      centerOnNode(node.id);
    });
  }

  // Events
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) hideDependencyGraph();
  });
  overlay.querySelector('[data-action="close"]').addEventListener('click', (e) => {
    e.stopPropagation();
    hideDependencyGraph();
  });
  overlay.querySelector('[data-action="focus"]').addEventListener('click', (e) => {
    e.stopPropagation();
    if (focusedId) centerOnNode(focusedId);
  });
  overlay.querySelector('[data-action="fit"]').addEventListener('click', (e) => {
    e.stopPropagation();
    fitAll();
  });

  document.addEventListener('note-link-popup-change', (e) => {
    const triggerEl = e.detail?.triggerEl || null;
    for (const node of nodes) {
      const active = !!triggerEl && triggerEl === node.sqEl;
      if (node.sqActive !== active) {
        node.sqActive = active;
        updateSquareGlow(node);
      }
    }
  });

  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.dep-graph-node')) return;
    e.preventDefault();
    hideNoteLinkPopup();
    interaction = {
      type: 'pan',
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    viewport.classList.add('panning');
    try {
      viewport.setPointerCapture(e.pointerId);
    } catch (_) {}
  });

  viewport.addEventListener(
    'wheel',
    (e) => {
      if (!isOpen) return;
      e.preventDefault();
      hideNoteLinkPopup();
      const rect = viewport.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0016);
      const nextScale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, cam.scale * factor),
      );
      const wx = (mx - cam.x) / cam.scale;
      const wy = (my - cam.y) / cam.scale;
      cam.scale = nextScale;
      cam.x = mx - wx * nextScale;
      cam.y = my - wy * nextScale;
      applyCamera();
    },
    { passive: false },
  );

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}

// ── GEOMETRY / RENDER ──
function edgePath(parent, child) {
  const py = parent.y + NODE_H / 2;
  const cy = child.y + NODE_H / 2;
  const px = parent.x + NODE_W;
  const cx = child.x;
  if (cx >= px + 8) {
    const k = Math.max(36, Math.min(140, (cx - px) * 0.45));
    return `M ${px.toFixed(1)} ${py.toFixed(1)} C ${(px + k).toFixed(1)} ${py.toFixed(1)}, ${(cx - k).toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`;
  }
  // Same-tier edge: connect the two right edges with a curve bulging into
  // the inter-column gap so it never cuts through node labels.
  const sx = parent.x + NODE_W;
  const ex = child.x + NODE_W;
  const bulge = Math.min(64, Math.max(22, Math.abs(cy - py) * 0.25));
  return `M ${sx.toFixed(1)} ${py.toFixed(1)} C ${(sx + bulge).toFixed(1)} ${py.toFixed(1)}, ${(ex + bulge).toFixed(1)} ${cy.toFixed(1)}, ${ex.toFixed(1)} ${cy.toFixed(1)}`;
}

function applyNodePos(node) {
  // 2D translate keeps node text crisp under the camera zoom (see applyCamera).
  node.el.style.transform = `translate(${node.x}px, ${node.y}px)`;
}

function updateNodeEdges(node) {
  for (const edge of node.edges) {
    edge.path.setAttribute('d', edgePath(edge.parent, edge.child));
  }
}

function applyCamera() {
  // Plain 2D transforms only (no translate3d / will-change on the world or
  // nodes): promoting the graph to a fixed 1x GPU layer makes text and edges
  // blurry when the camera scale grows above 1. Without it Chromium
  // re-rasterizes the nodes at the current zoom and keeps them crisp.
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})`;
  // Dot grid follows the camera so panning/zooming feels grounded.
  const step = 24 * cam.scale;
  viewport.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
  viewport.style.backgroundSize = `${step}px ${step}px`;
}

function centerOnNode(id) {
  const node = nodeById.get(id);
  if (!node || !viewport) return;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  cam.scale = 1;
  cam.x = vw / 2 - (node.restX + NODE_W / 2);
  cam.y = vh / 2 - (node.restY + NODE_H / 2);
  applyCamera();
}

function fitAll() {
  if (!viewport) return;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  const pad = 36;
  const scale = Math.max(
    MIN_SCALE,
    Math.min(
      MAX_SCALE,
      Math.min(
        (vw - pad * 2) / layout.worldW,
        (vh - pad * 2) / layout.worldH,
        1.2,
      ),
    ),
  );
  cam.scale = scale;
  cam.x = (vw - layout.worldW * scale) / 2;
  cam.y = (vh - layout.worldH * scale) / 2;
  applyCamera();
}

function setFocused(id) {
  focusedId = id;
  for (const node of nodes) {
    node.el.classList.toggle('focused', node.id === id);
  }
}

function setNodeHover(node, on) {
  for (const edge of node.edges) {
    edge.path.classList.toggle('is-lit', on);
  }
}

function updateSquareGlow(node) {
  if (!node.sqEl) return;
  node.sqEl.style.boxShadow =
    node.sqHover || node.sqActive
      ? `0 0 6px 3px ${node.hex}aa, 0 0 14px 5px ${node.hex}44`
      : '';
}

// ── NODE DRAGGING + SPRING ──
function startNodeDrag(e, node) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  hideNoteLinkPopup();
  node.state = 'drag';
  node.vx = 0;
  node.vy = 0;
  node.el.classList.add('dragging');
  node.el.style.zIndex = '10';
  const rect = viewport.getBoundingClientRect();
  const wx = (e.clientX - rect.left - cam.x) / cam.scale;
  const wy = (e.clientY - rect.top - cam.y) / cam.scale;
  interaction = {
    type: 'node',
    node,
    pointerId: e.pointerId,
    offsetX: wx - node.x,
    offsetY: wy - node.y,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
  };
  try {
    node.el.setPointerCapture(e.pointerId);
  } catch (_) {}
}

function onPointerMove(e) {
  if (!interaction || e.pointerId !== interaction.pointerId) return;
  if (interaction.type === 'pan') {
    const dx = e.clientX - interaction.lastX;
    const dy = e.clientY - interaction.lastY;
    interaction.lastX = e.clientX;
    interaction.lastY = e.clientY;
    cam.x += dx;
    cam.y += dy;
    applyCamera();
    return;
  }
  const node = interaction.node;
  const rect = viewport.getBoundingClientRect();
  const wx = (e.clientX - rect.left - cam.x) / cam.scale;
  const wy = (e.clientY - rect.top - cam.y) / cam.scale;
  node.x = wx - interaction.offsetX;
  node.y = wy - interaction.offsetY;
  if (
    !interaction.moved &&
    Math.hypot(e.clientX - interaction.startX, e.clientY - interaction.startY) >
      3
  ) {
    interaction.moved = true;
  }
  applyNodePos(node);
  updateNodeEdges(node);
}

function onPointerUp(e) {
  if (!interaction || e.pointerId !== interaction.pointerId) return;
  const current = interaction;
  interaction = null;
  if (current.type === 'pan') {
    viewport.classList.remove('panning');
    return;
  }
  const node = current.node;
  node.el.classList.remove('dragging');
  node.el.style.zIndex = '';
  if (current.moved) {
    node.state = 'spring';
    startSpring();
  } else {
    node.state = 'rest';
    setFocused(node.id);
  }
}

function startSpring() {
  if (springRaf) return;
  springLast = performance.now();
  const tick = (now) => {
    const dt = Math.min(0.032, Math.max(0.001, (now - springLast) / 1000));
    springLast = now;
    const substeps = Math.max(1, Math.ceil(dt / 0.016));
    const h = dt / substeps;
    let any = false;
    for (const node of nodes) {
      if (node.state !== 'spring') continue;
      any = true;
      for (let s = 0; s < substeps; s++) {
        const ax = -SPRING_K * (node.x - node.restX) - SPRING_DAMP * node.vx;
        const ay = -SPRING_K * (node.y - node.restY) - SPRING_DAMP * node.vy;
        node.vx += ax * h;
        node.vy += ay * h;
        node.x += node.vx * h;
        node.y += node.vy * h;
      }
      const dx = node.x - node.restX;
      const dy = node.y - node.restY;
      if (
        Math.abs(dx) < 0.08 &&
        Math.abs(dy) < 0.08 &&
        Math.abs(node.vx) < 0.25 &&
        Math.abs(node.vy) < 0.25
      ) {
        node.x = node.restX;
        node.y = node.restY;
        node.vx = 0;
        node.vy = 0;
        node.state = 'rest';
      }
      applyNodePos(node);
      updateNodeEdges(node);
    }
    springRaf = any ? requestAnimationFrame(tick) : null;
  };
  springRaf = requestAnimationFrame(tick);
}

function resetNodes() {
  if (!built) return;
  for (const node of nodes) {
    node.x = node.restX;
    node.y = node.restY;
    node.vx = 0;
    node.vy = 0;
    node.state = 'rest';
    node.el.classList.remove('dragging');
    node.el.style.zIndex = '';
    applyNodePos(node);
    updateNodeEdges(node);
  }
}

// ── OPEN / CLOSE ──
export function openDependencyGraph(perkId) {
  build();
  hideNoteLinkPopup();
  if (!isOpen) {
    prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    overlay.classList.add('open');
    isOpen = true;
  }
  if (springRaf) {
    cancelAnimationFrame(springRaf);
    springRaf = null;
  }
  interaction = null;
  viewport.classList.remove('panning');
  resetNodes();
  const target =
    (perkId && nodeById.get(perkId) && perkId) ||
    (focusedId && nodeById.get(focusedId) && focusedId) ||
    nodes[0]?.id;
  if (!target) return;
  setFocused(target);
  centerOnNode(target);
}

export function hideDependencyGraph() {
  if (!built || !isOpen) return;
  hideNoteLinkPopup();
  isOpen = false;
  overlay.classList.remove('open');
  if (springRaf) {
    cancelAnimationFrame(springRaf);
    springRaf = null;
  }
  interaction = null;
  viewport.classList.remove('panning');
  resetNodes();
  document.body.style.overflow = prevBodyOverflow;
}
