/**
 * Remplir et signer sur téléphone : barre d'outils façon Adobe (A ✗ ✓ ● ▭ — ✍),
 * actions sur l'objet sélectionné (corbeille, dupliquer, taille) et loupe pendant le déplacement.
 */
export function createFillSignBar({ t, icon, markup, getScale, tools }) {
  const bar = document.getElementById('fsBar');
  const top = document.getElementById('fsTop');
  const loupe = document.getElementById('fsLoupe');
  if (!bar || !top) return { refresh() {} };

  const BTNS = [
    ['text', 'text', 'fs.text'],
    ['cross', 'x', 'fs.cross'],
    ['check', 'check', 'fs.check'],
    ['dot', 'circle', 'fs.dot'],
    ['rect', 'square', 'fs.rect'],
    ['line', 'minus', 'fs.line'],
    ['sign', 'signature', 'fs.sign'],
  ];
  bar.innerHTML = BTNS.map(
    ([id, ic, key]) => `<button type="button" class="fs-btn" data-fs="${id}" aria-label="${t(key)}" title="${t(key)}">${icon(ic, 26)}</button>`
  ).join('');
  top.innerHTML = `<div class="fs-left"><button type="button" class="fs-done" data-fs="done">${icon('check', 18)}<span>${t('dock.done')}</span></button>
    <button type="button" class="fs-undo" data-fs="undo" aria-label="${t('common.undo')}">${icon('undo', 22)}</button></div>
    <div class="fs-obj" id="fsObj" hidden>
      <button type="button" data-fs-obj="minus" aria-label="${t('fs.smaller')}">${icon('minus', 22)}</button>
      <button type="button" data-fs-obj="plus" aria-label="${t('fs.bigger')}">${icon('plus', 22)}</button>
      <button type="button" data-fs-obj="copy" aria-label="${t('fs.duplicate')}">${icon('copy', 22)}</button>
      <button type="button" data-fs-obj="trash" class="danger" aria-label="${t('fs.delete')}">${icon('trash', 22)}</button>
    </div>`;
  const objBar = top.querySelector('#fsObj');

  const selected = () => markup.objects.find((o) => o.id === markup.selectedId) || null;

  function setActive(id) {
    bar.querySelectorAll('.fs-btn').forEach((b) => b.classList.toggle('active', b.dataset.fs === id));
  }

  function resize(f) {
    const o = selected();
    if (!o) return;
    const cx = o.bbox.x + o.bbox.w / 2;
    const cy = o.bbox.y + o.bbox.h / 2;
    const w = o.bbox.w * f;
    const h = o.bbox.h * f;
    const patch = { bbox: { x: cx - w / 2, y: cy - h / 2, w, h } };
    if (o.fontSize) patch.fontSize = o.fontSize * f;
    markup.update(o.id, patch);
  }

  function duplicate() {
    const o = selected();
    if (!o) return;
    const gap = 14 / (getScale() || 1);
    const { id, ...rest } = o;
    const copy = markup.add({ ...rest, bbox: { ...o.bbox, x: o.bbox.x + gap, y: o.bbox.y - gap } });
    markup.select?.(copy.id);
  }

  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fs]');
    if (!b) return;
    const id = b.dataset.fs;
    markup.setTool(null);
    if (id === 'text') {
      // Un seul appui : on écrit à plusieurs endroits ; un second appui arrête.
      if (tools.textActive()) {
        tools.stopText();
        setActive(null);
      } else {
        tools.text();
        setActive('text');
      }
      return;
    }
    tools.stopText();
    if (id === 'rect') {
      markup.setColor('#111827');
      markup.setTool('rect');
      setActive('rect');
      return;
    }
    setActive(null);
    tools[id]?.();
    sync();
  });
  top.addEventListener('click', (e) => {
    if (e.target.closest('.fs-done')) return tools.done();
    if (e.target.closest('.fs-undo')) return tools.undo();
    const b = e.target.closest('[data-fs-obj]');
    if (!b) return;
    const act = b.dataset.fsObj;
    if (act === 'trash') {
      const o = selected();
      if (o) markup.remove(o.id);
      markup.clearSelection();
    } else if (act === 'plus') resize(1.2);
    else if (act === 'minus') resize(1 / 1.2);
    else if (act === 'copy') duplicate();
    sync();
  });

  let last = '';
  function sync() {
    const o = selected();
    const key = o ? o.id : '';
    objBar.hidden = !o;
    setActive(tools.textActive() ? 'text' : bar.querySelector('.fs-btn.active')?.dataset.fs === 'rect' ? 'rect' : null);
    if (key !== last) last = key;
  }
  setInterval(() => {
    if (document.body.classList.contains('fillsign') || document.body.classList.contains('annotating')) sync();
  }, 250);

  /* Loupe : pendant le déplacement d'un objet, agrandit la page sous le doigt. */
  let dragging = false;
  let dragNode = null;
  const ctx = loupe?.querySelector('canvas')?.getContext('2d');
  const objLayer = loupe?.querySelector('.fs-loupe-obj');
  function draw(x, y) {
    if (!ctx || !loupe) return;
    const els = document.elementsFromPoint(x, y);
    const cv = els.find((el) => el.tagName === 'CANVAS' && !el.closest('#fsLoupe') && el.getBoundingClientRect().width > 100);
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const k = cv.width / r.width;
    const half = 36; // px écran lus de chaque côté
    const size = loupe.querySelector('canvas').width;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(cv, (x - r.left - half) * k, (y - r.top - half) * k, half * 2 * k, half * 2 * k, 0, 0, size, size);
    // La signature (ou la coche, la date…) en cours de déplacement apparaît aussi dans la loupe.
    if (objLayer && dragNode?.isConnected) {
      const or = dragNode.getBoundingClientRect();
      const zoom = size / (half * 2);
      objLayer.innerHTML = '';
      const clone = dragNode.cloneNode(true);
      clone.classList.remove('selected');
      clone.querySelectorAll('.mk-handles').forEach((n) => n.remove());
      Object.assign(clone.style, {
        position: 'absolute',
        left: `${dragNode.offsetLeft - (x - half - (or.left - dragNode.offsetLeft))}px`,
        top: `${dragNode.offsetTop - (y - half - (or.top - dragNode.offsetTop))}px`,
        pointerEvents: 'none',
        outline: 'none',
      });
      objLayer.style.transform = `scale(${zoom})`;
      objLayer.style.width = `${half * 2}px`;
      objLayer.style.height = `${half * 2}px`;
      objLayer.appendChild(clone);
    }
    const lx = Math.min(Math.max(8, x - size / 2), window.innerWidth - size - 8);
    const ly = Math.max(8, y - size - 56);
    loupe.style.transform = `translate(${lx}px, ${ly}px)`;
    loupe.hidden = false;
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!document.body.classList.contains('fillsign')) return;
      const mk = e.target.closest?.('.mk.selected');
      if (mk && !e.target.closest('[data-mk-handle]')) {
        dragging = true;
        dragNode = mk;
      }
    },
    true
  );
  document.addEventListener('pointermove', (e) => {
    if (dragging) draw(e.clientX, e.clientY);
  });
  const stop = () => {
    dragging = false;
    dragNode = null;
    if (objLayer) objLayer.innerHTML = '';
    if (loupe) loupe.hidden = true;
  };
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);

  return { refresh: sync, setActive };
}
