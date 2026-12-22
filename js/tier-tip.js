import { CONFIG } from './load-config.js';
import { TIER_META } from './constants.js';

// Counts are derived from the config so adding/moving a perk updates the
// "(10)" in the tooltip heading automatically.
const tierCounts = {};
for (const ch of CONFIG.skills || []) {
  for (const p of ch.perks || []) {
    const tier = String(p.tier || '').toLowerCase();
    if (tier) tierCounts[tier] = (tierCounts[tier] || 0) + 1;
  }
}

let tipEl = null;

function ensureTip() {
  if (tipEl) return tipEl;
  tipEl = document.createElement('div');
  tipEl.className = 'tier-tip';
  tipEl.setAttribute('role', 'tooltip');
  document.body.appendChild(tipEl);
  return tipEl;
}

function showTierTip(icon) {
  const tier = icon.dataset.tier;
  const meta = TIER_META[tier];
  if (!meta) return;
  const tip = ensureTip();
  const count = tierCounts[tier] || 0;
  const heading = `${meta.label} — ${meta.title}${count ? ` (${count})` : ''}`;
  tip.innerHTML = `<strong>${heading}</strong><span class="tier-tip-desc">${meta.desc}</span>`;
  tip.style.display = 'block';

  const r = icon.getBoundingClientRect();
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = r.left + r.width / 2 - tw / 2;
  left = Math.max(8, Math.min(left, vw - tw - 8));
  let top = r.bottom + 8;
  if (top + th > vh - 8) top = r.top - th - 8;
  top = Math.max(8, top);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideTierTip() {
  if (tipEl) tipEl.style.display = 'none';
}

document.addEventListener('mouseover', (e) => {
  const icon = e.target.closest?.('.perk-tier-icon');
  if (icon) showTierTip(icon);
});

document.addEventListener('mouseout', (e) => {
  const icon = e.target.closest?.('.perk-tier-icon');
  if (!icon) return;
  if (icon.contains(e.relatedTarget)) return;
  hideTierTip();
});

document.addEventListener('mouseleave', hideTierTip);
window.addEventListener('resize', hideTierTip);
window.addEventListener('scroll', hideTierTip, true);
window.addEventListener('ui-zoom-changed', hideTierTip);
