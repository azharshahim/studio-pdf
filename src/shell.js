/* Navigation par écrans (Accueil / Fichiers / Outils / Document) et feuilles du bas. */
import { icon } from './icons.js';
import { t } from './i18n.js';

export const TOOLS = [
  { id: 'edit', icon: 'edit', color: 'indigo', title: 'tool.edit', desc: 'tool.editDesc' },
  { id: 'annotate', icon: 'highlight', color: 'amber', title: 'tool.annotate', desc: 'tool.annotateDesc' },
  { id: 'sign', icon: 'signature', color: 'teal', title: 'tool.sign', desc: 'tool.signDesc' },
  { id: 'photos', icon: 'camera', color: 'emerald', title: 'tool.photos', desc: 'tool.photosDesc' },
  { id: 'form', icon: 'checkSquare', color: 'sky', title: 'tool.form', desc: 'tool.formDesc' },
  { id: 'stamp', icon: 'stamp', color: 'rose', title: 'tool.stamp', desc: 'tool.stampDesc' },
  { id: 'combine', icon: 'layers', color: 'violet', title: 'tool.combine', desc: 'tool.combineDesc' },
  { id: 'pages', icon: 'layers', color: 'violet', title: 'tool.pages', desc: 'tool.pagesDesc' },
  { id: 'assistant', icon: 'sparkle', color: 'violet', title: 'tool.assistant', desc: 'tool.assistantDesc' },
  { id: 'ocr', icon: 'scan', color: 'sky', title: 'tool.ocr', desc: 'tool.ocrDesc' },
  { id: 'clean', icon: 'sparkle', color: 'amber', title: 'tool.clean', desc: 'tool.cleanDesc' },
  { id: 'compress', icon: 'compress', color: 'slate', title: 'tool.compress', desc: 'tool.compressDesc' },
  { id: 'convert', icon: 'convert', color: 'emerald', title: 'tool.convert', desc: 'tool.convertDesc' },
  { id: 'protect', icon: 'lock', color: 'orange', title: 'tool.protect', desc: 'tool.protectDesc' },
];

const ROUTES = ['home', 'files', 'tools', 'doc'];
let handlers = { onRoute: null, onTool: null };
let currentRoute = 'home';
let sheet = null; // { node, parent, next, onClose }

const $ = (id) => document.getElementById(id);

export function isMobile() {
  return window.matchMedia('(max-width: 900px)').matches;
}

export function routeTo(name, detail = {}) {
  if (!ROUTES.includes(name)) name = 'home';
  currentRoute = name;
  document.body.dataset.route = name;
  for (const r of ['home', 'files', 'tools']) {
    const el = $(`screen${r[0].toUpperCase()}${r.slice(1)}`);
    if (el) el.hidden = r !== name;
  }
  const doc = $('docView');
  if (doc) doc.hidden = name !== 'doc';
  document.querySelectorAll('.tabitem').forEach((b) => {
    const active = b.dataset.route === name;
    b.classList.toggle('active', active);
    b.setAttribute('aria-current', active ? 'page' : 'false');
  });
  document.body.classList.toggle('on-screen', name !== 'doc');
  handlers.onRoute?.(name, detail);
}

export function openSheet({ title, node, html, size = 'auto', onClose, className = '' } = {}) {
  closeSheet({ silent: true });
  const section = $('sheet');
  const body = $('sheetBody');
  if (!section || !body) return null;
  $('sheetTitle').textContent = title || '';
  body.innerHTML = '';
  body.className = `sheet-body ${className}`.trim();
  if (node) {
    sheet = { node, parent: node.parentNode, next: node.nextSibling, onClose };
    node.classList.add('in-sheet');
    body.appendChild(node);
  } else if (html) {
    body.innerHTML = html;
    sheet = { node: null, onClose };
  } else {
    sheet = { node: null, onClose };
  }
  section.dataset.size = size;
  $('sheetBackdrop').hidden = false;
  section.hidden = false;
  requestAnimationFrame(() => {
    section.classList.add('open');
    $('sheetBackdrop').classList.add('open');
  });
  document.body.classList.add('sheet-open');
  return body;
}

export function closeSheet({ silent = false } = {}) {
  const section = $('sheet');
  if (!section || section.hidden) return;
  if (sheet?.node && sheet.parent) {
    sheet.node.classList.remove('in-sheet');
    if (sheet.next && sheet.next.parentNode === sheet.parent) {
      sheet.parent.insertBefore(sheet.node, sheet.next);
    } else {
      sheet.parent.appendChild(sheet.node);
    }
  }
  if (!silent) sheet?.onClose?.();
  sheet = null;
  section.classList.remove('open');
  $('sheetBackdrop').classList.remove('open');
  document.body.classList.remove('sheet-open');
  const body = $('sheetBody');
  setTimeout(() => {
    if (!document.body.classList.contains('sheet-open')) {
      section.hidden = true;
      $('sheetBackdrop').hidden = true;
      if (body) body.innerHTML = '';
    }
  }, 220);
}

export function isSheetOpen() {
  const section = $('sheet');
  return !!section && !section.hidden;
}

export function getRoute() {
  return currentRoute;
}

function toolCard(tool, compact = false) {
  return `<button class="tool-card ${compact ? 'compact' : ''}" data-tool="${tool.id}" type="button">
    <span class="tool-icon ${tool.color}">${icon(tool.icon, compact ? 20 : 22)}</span>
    <span class="tool-text">
      <strong>${t(tool.title)}</strong>
      <span>${t(tool.desc)}</span>
    </span>
  </button>`;
}

export function renderTools() {
  const full = $('toolsGrid');
  if (full) full.innerHTML = TOOLS.map((tool) => toolCard(tool)).join('');
  const quick = $('homeTools');
  if (quick) quick.innerHTML = TOOLS.slice(0, 4).map((tool) => toolCard(tool, true)).join('');
}

/* ─────────────── Aide au premier lancement (3 écrans) ─────────────── */

const ONBOARD_KEY = 'pdf-studio-onboarded';

const ONBOARD_STEPS = [
  { icon: 'edit', title: 'onboard.1title', text: 'onboard.1text' },
  { icon: 'highlight', title: 'onboard.2title', text: 'onboard.2text' },
  { icon: 'save', title: 'onboard.3title', text: 'onboard.3text' },
];

export function showOnboarding() {
  try {
    if (localStorage.getItem(ONBOARD_KEY)) return;
  } catch {
    return;
  }
  const body = openSheet({
    title: t('onboard.title'),
    html: `<div class="onboard">
      ${ONBOARD_STEPS.map(
        (step, i) => `<div class="onboard-step ${i === 0 ? 'active' : ''}" data-step="${i}">
          <span class="onboard-icon">${icon(step.icon, 26)}</span>
          <h3>${t(step.title)}</h3>
          <p>${t(step.text)}</p>
        </div>`,
      ).join('')}
      <div class="onboard-dots">
        ${ONBOARD_STEPS.map((_, i) => `<span class="dot ${i === 0 ? 'active' : ''}" data-dot="${i}"></span>`).join('')}
      </div>
      <div class="onboard-actions">
        <button class="linkbtn" id="onboardSkip" type="button">${t('onboard.skip')}</button>
        <button class="btn primary" id="onboardNext" type="button">${t('onboard.next')}</button>
      </div>
    </div>`,
  });
  if (!body) return;
  let index = 0;
  const paint = () => {
    body.querySelectorAll('.onboard-step').forEach((el, i) => el.classList.toggle('active', i === index));
    body.querySelectorAll('[data-dot]').forEach((el, i) => el.classList.toggle('active', i === index));
    body.querySelector('#onboardNext').textContent = index === ONBOARD_STEPS.length - 1 ? t('onboard.done') : t('onboard.next');
  };
  const finish = () => {
    try {
      localStorage.setItem(ONBOARD_KEY, '1');
    } catch {
      /* stockage indisponible */
    }
    closeSheet();
  };
  body.querySelector('#onboardNext')?.addEventListener('click', () => {
    if (index >= ONBOARD_STEPS.length - 1) return finish();
    index++;
    paint();
  });
  body.querySelector('#onboardSkip')?.addEventListener('click', finish);
}

export function initShell(options = {}) {
  handlers = { ...handlers, ...options };
  initSheetSwipe();
  document.querySelectorAll('.tabitem').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.route;
      routeTo(currentRoute === target ? 'home' : target);
    });
  });
  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.addEventListener('click', () => routeTo(btn.dataset.goto));
  });
  document.addEventListener('click', (ev) => {
    const tool = ev.target.closest('[data-tool]');
    if (tool) handlers.onTool?.(tool.dataset.tool);
  });
  $('sheetClose')?.addEventListener('click', () => closeSheet());
  $('sheetBackdrop')?.addEventListener('click', () => closeSheet());
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && isSheetOpen()) {
      ev.preventDefault();
      closeSheet();
    }
  });
  renderTools();
  routeTo(document.body.classList.contains('no-doc') ? 'home' : 'doc');
}


/* ───── Glisser une feuille vers le bas pour la fermer (téléphone) ───── */
export function initSheetSwipe() {
  const section = $('sheet');
  if (!section || section.dataset.swipe) return;
  section.dataset.swipe = '1';
  const body = $('sheetBody');
  const head = section.querySelector('.sheet-head');
  let y0 = 0;
  let t0 = 0;
  let dy = 0;
  let dragging = false;
  let armed = false;
  const narrow = () => window.matchMedia('(max-width: 700px)').matches;
  const reset = (animate) => {
    section.style.transition = animate ? 'transform 0.2s ease' : '';
    section.style.transform = '';
    if (animate) setTimeout(() => (section.style.transition = ''), 220);
  };
  section.addEventListener(
    'touchstart',
    (e) => {
      armed = false;
      dragging = false;
      if (!narrow() || section.dataset.size === 'full' || e.touches.length !== 1) return;
      if (e.target.closest('input, textarea, select, [data-no-swipe], canvas')) return;
      const fromHead = !!e.target.closest('.sheet-head');
      if (!fromHead && body.scrollTop > 0) return;
      armed = true;
      y0 = e.touches[0].clientY;
      t0 = Date.now();
      dy = 0;
      section.dataset.fromHead = fromHead ? '1' : '';
    },
    { passive: true }
  );
  section.addEventListener(
    'touchmove',
    (e) => {
      if (!armed) return;
      dy = e.touches[0].clientY - y0;
      if (!dragging) {
        if (dy < 8) {
          if (dy < -8) armed = false;
          return;
        }
        if (!section.dataset.fromHead && body.scrollTop > 0) {
          armed = false;
          return;
        }
        dragging = true;
        section.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      section.style.transform = `translateY(${Math.max(0, dy)}px)`;
    },
    { passive: false }
  );
  const end = () => {
    if (!armed) return;
    armed = false;
    if (!dragging) return;
    dragging = false;
    const fast = dy / Math.max(1, Date.now() - t0) > 0.6;
    if (dy > 110 || (fast && dy > 40)) {
      reset(false);
      closeSheet();
    } else {
      reset(true);
    }
  };
  section.addEventListener('touchend', end);
  section.addEventListener('touchcancel', end);
}
