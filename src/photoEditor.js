/**
 * Photos → PDF, parcours « scanner » : import direct, cadre à quatre coins détecté
 * automatiquement (ajustable au doigt) avec redressement, filtres en direct, pages,
 * puis création du PDF. Branché par main.js avec son contexte.
 */
import { applyFilter, buildPdfFromJpegs, canvasToJpeg, fileToCanvas, rotateCanvas } from './photoPdf.js';
import { coverPoint, deskewAngle, detectQuad, quadsStable, fullQuad, isFullQuad, orderQuad, quadIsUsable, rotateSmall, warpCanvas } from './docScan.js';
import { getOcrEngine, recognizeCanvas } from './ocrEngine.js';

const FILTERS = [
  ['magic', 'pe.fMagic'],
  ['color', 'photos.filterColor'],
  ['shadow', 'pe.fShadow'],
  ['vivid', 'pe.fVivid'],
  ['ink', 'pe.fInk'],
  ['document', 'photos.filterDoc'],
  ['bw', 'photos.filterBw'],
];
const SIZES = [
  ['a4', 'photos.sizeA4'],
  ['letter', 'photos.sizeLetter'],
  ['fit', 'photos.sizeFit'],
];

export function createPhotoEditor(ctx) {
  const { t, icon, openSheet, closeSheet, toast, pushLoading, popLoading, U, openPdfBytes, routeTo } = ctx;
  const esc = U.escapeHtml;

  const job = { pages: [], index: 0, size: 'a4', name: '', mode: 'frame', applyAll: true, token: 0 };
  /** Petit cache de canevas d'aperçu décodés (évite de garder toutes les pages en mémoire). */
  const viewCache = new Map();

  function reset() {
    job.pages = [];
    job.index = 0;
    job.size = 'a4';
    job.name = '';
    job.mode = 'frame';
    job.applyAll = true;
    viewCache.clear();
  }

  async function getView(page) {
    if (viewCache.has(page.id)) return viewCache.get(page.id);
    const canvas = await fileToCanvas(new Blob([page.viewJpeg], { type: 'image/jpeg' }), 1100);
    viewCache.set(page.id, canvas);
    while (viewCache.size > 3) viewCache.delete(viewCache.keys().next().value);
    return canvas;
  }

  /** Redresse l'inclinaison du texte si elle a été détectée et que l'option est active. */
  function straighten(canvas, page) {
    return page.straighten && page.skew ? rotateSmall(canvas, page.skew) : canvas;
  }

  async function refreshSkew(page) {
    try {
      const view = rotateCanvas(await getView(page), page.rot);
      page.skew = deskewAngle(warpCanvas(view, page.quad, 480));
    } catch {
      page.skew = 0;
    }
  }

  /** Tourne le cadre d'un quart de tour avec l'image (sens horaire). */
  function rotateQuad(quad) {
    return orderQuad(quad.map((p) => ({ x: 1 - p.y, y: p.x })));
  }

  async function addFiles(files) {
    let bad = 0;
    const firstNew = job.pages.length;
    for (const file of files) {
      try {
        const full = await fileToCanvas(file, 2200);
        const jpeg = await canvasToJpeg(full, 0.9);
        const k = Math.min(1, 1100 / Math.max(full.width, full.height));
        const view = document.createElement('canvas');
        view.width = Math.max(1, Math.round(full.width * k));
        view.height = Math.max(1, Math.round(full.height * k));
        view.getContext('2d').drawImage(full, 0, 0, view.width, view.height);
        const viewJpeg = await canvasToJpeg(view, 0.85);
        const quad = detectQuad(view);
        const id = U.uid('ph');
        const page = { id, jpeg, viewJpeg, rot: 0, quad: quad || fullQuad(), detected: !!quad, filter: 'magic', skew: 0, straighten: true };
        viewCache.set(id, view);
        await refreshSkew(page);
        job.pages.push(page);
        full.width = full.height = 1; // libère la mémoire du grand canevas
      } catch {
        bad++;
      }
    }
    if (bad) toast(t('photos.badImage'), 'warn');
    if (job.pages.length > firstNew) job.index = firstNew;
    return job.pages.length > firstNew;
  }

  function pick(capture, done) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (capture) input.capture = 'environment';
    else input.multiple = true;
    input.addEventListener('change', async () => {
      const files = [...(input.files || [])];
      if (!files.length) return;
      pushLoading(t('photos.adding'));
      let ok = false;
      try {
        ok = await addFiles(files);
      } finally {
        popLoading();
      }
      done(ok);
    });
    input.click();
  }

  /* ───── 1. Choix de la source ───── */
  function showSource() {
    stopCam();
    const body = openSheet({
      title: t('photos.title'),
      html: `<p class="muted pe-hint">${t('pe.sourceHint')}</p>
        <div class="photo-add">
          <button class="btn primary" id="photoGallery" type="button">${icon('image', 17)}<span>${t('photos.gallery')}</span></button>
          <button class="btn soft" id="photoCamera" type="button">${icon('camera', 17)}<span>${t('photos.camera')}</span></button>
        </div>`,
    });
    if (!body) return;
    const go = (ok) => ok && showEditor();
    body.querySelector('#photoGallery').addEventListener('click', () => pick(false, go));
    body.querySelector('#photoCamera').addEventListener('click', () => (canCamera() ? showCamera() : pick(true, go)));
  }

  /* ───── 2. Édition page par page ───── */
  async function renderPreview(page, mode) {
    const view = await getView(page);
    const rotated = rotateCanvas(view, page.rot);
    if (mode === 'frame') return rotated;
    const warped = straighten(warpCanvas(rotated, page.quad, 900), page);
    return applyFilter(warped, page.filter);
  }

  function showEditor() {
    stopCam();
    if (!job.pages.length) return showSource();
    job.index = Math.min(Math.max(0, job.index), job.pages.length - 1);
    const page = job.pages[job.index];
    const n = job.pages.length;
    const token = ++job.token;
    const body = openSheet({
      title: t('pe.pageOf', { n: String(job.index + 1), total: String(n) }),
      size: 'full',
      className: 'pe-body',
      html: `<div class="pe">
        <div class="pe-stage" id="peStage"><canvas id="peCanvas"></canvas><div class="pe-over" id="peOver" hidden>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon id="pePoly" points="" /></svg>
          ${[0, 1, 2, 3].map((i) => `<button type="button" class="pe-h" data-pe-handle="${i}" aria-label="${t('pe.corner')} ${i + 1}"></button>`).join('')}
        </div><div class="pe-loupe" id="peLoupe" hidden><canvas width="240" height="240"></canvas><i></i></div>
          <button class="pe-compare" id="peCompare" type="button" ${job.mode === 'look' ? '' : 'hidden'}>${icon('eye', 16)}<span>${t('pe.compare')}</span></button>
          <button class="pe-arrow pe-arrow-l" id="pePrev" type="button" aria-label="${t('pe.prev')}" ${job.index === 0 ? 'hidden' : ''}>${icon('chevronLeft', 22)}</button>
          <button class="pe-arrow pe-arrow-r" id="peNext" type="button" aria-label="${t('pe.next')}" ${job.index === n - 1 ? 'hidden' : ''}>${icon('chevronRight', 22)}</button>
        </div>
        <div class="pe-tools" id="peTools"></div>
        <div class="pe-bar">
          <button class="pe-act ${job.mode === 'frame' ? 'on' : ''}" id="peTabFrame" type="button">${icon('crop', 22)}<span>${t('pe.frame')}</span></button>
          <button class="pe-act ${job.mode === 'look' ? 'on' : ''}" id="peTabLook" type="button">${icon('image', 22)}<span>${t('pe.look')}</span></button>
          <button class="pe-act" id="peRotate" type="button">${icon('rotate', 22)}<span>${t('photos.rotate')}</span></button>
          <button class="pe-act" id="peAdd" type="button">${icon('plus', 22)}<span>${t('pe.add')}</span></button>
          <button class="pe-act" id="peDelete" type="button">${icon('trash', 22)}<span>${t('photos.remove')}</span></button>
          <button class="pe-done" id="peFinish" type="button" aria-label="${t('pe.finish', { n: String(n) })}">${icon('check', 24)}</button>
        </div>
      </div>`,
    });
    if (!body) return;
    const q = (s) => body.querySelector(s);
    const stage = q('#peStage');
    const canvasEl = q('#peCanvas');
    const over = q('#peOver');
    const poly = q('#pePoly');
    const handles = [...body.querySelectorAll('[data-pe-handle]')];
    const tools = q('#peTools');

    const paintFrame = () => {
      page.quad.forEach((p, i) => {
        handles[i].style.left = `${p.x * 100}%`;
        handles[i].style.top = `${p.y * 100}%`;
      });
      poly.setAttribute('points', page.quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' '));
    };

    const paintTools = () => {
      if (job.mode === 'frame') {
        tools.innerHTML = `<div class="pe-chips">
            <button class="pe-chip" id="peAuto" type="button">${t('photos.cropAutoBtn')}</button>
            <button class="pe-chip" id="peFull" type="button">${t('pe.full')}</button>
          </div>`;
        tools.querySelector('#peAuto').addEventListener('click', async () => {
          const view = rotateCanvas(await getView(page), page.rot);
          const found = detectQuad(view);
          page.detected = !!found;
          page.quad = found || fullQuad();
          if (!found) toast(t('pe.notDetected'), 'info');
          showEditor();
        });
        tools.querySelector('#peFull').addEventListener('click', () => {
          page.quad = fullQuad();
          page.detected = false;
          showEditor();
        });
      } else {
        tools.innerHTML = `<div class="pe-chips pe-chips-look">
            <button class="pe-chip ${page.straighten && page.skew ? 'on' : ''}" id="peStraight" type="button" ${page.skew ? '' : 'disabled'}>${page.skew ? t('pe.straighten', { a: String(page.skew) }) : t('pe.straight')}</button>
            <button class="pe-chip" id="peTest" type="button">${t('pe.test')}</button>
          </div>
          <p class="pe-test muted" id="peTestOut" hidden></p>
          <div class="pe-filters">${FILTERS.map(([v, k]) => `<button class="pe-filter ${page.filter === v ? 'on' : ''}" data-pe-filter="${v}" type="button"><img alt="" /><span>${t(k)}</span></button>`).join('')}
          <label class="pe-all"><input type="checkbox" id="peAll" ${job.applyAll ? 'checked' : ''} /><span>${t('pe.all')}</span></label></div>`;
        // Vignettes en direct : l'aperçu de chaque filtre sur la page courante.
        (async () => {
          const view = rotateCanvas(await getView(page), page.rot);
          const small = straighten(warpCanvas(view, page.quad, 150), page);
          tools.querySelectorAll('.pe-filter').forEach((b) => {
            const img = b.querySelector('img');
            if (img) img.src = applyFilter(small, b.dataset.peFilter).toDataURL('image/jpeg', 0.6);
          });
        })().catch(() => {});
        tools.querySelector('#peStraight').addEventListener('click', () => {
          page.straighten = !page.straighten;
          showEditor();
        });
        tools.querySelector('#peTest').addEventListener('click', () => testReading(page, tools.querySelector('#peTestOut')));
        tools.querySelectorAll('[data-pe-filter]').forEach((b) =>
          b.addEventListener('click', () => {
            const value = b.dataset.peFilter;
            if (job.applyAll) job.pages.forEach((p) => (p.filter = value));
            else page.filter = value;
            showEditor();
          })
        );
        tools.querySelector('#peAll').addEventListener('change', (ev) => {
          job.applyAll = ev.target.checked;
          if (job.applyAll) job.pages.forEach((p) => (p.filter = page.filter));
        });
      }
    };

    const fit = (srcCanvas) => {
      const maxW = (stage.clientWidth || 340) - 8;
      const maxH = Math.max(180, (stage.clientHeight || Math.round(window.innerHeight * 0.55)) - 8);
      const k = Math.min(maxW / srcCanvas.width, maxH / srcCanvas.height);
      const w = Math.max(40, Math.round(srcCanvas.width * k));
      const h = Math.max(40, Math.round(srcCanvas.height * k));
      canvasEl.width = srcCanvas.width;
      canvasEl.height = srcCanvas.height;
      canvasEl.getContext('2d').drawImage(srcCanvas, 0, 0);
      canvasEl.style.width = `${w}px`;
      canvasEl.style.height = `${h}px`;
      over.style.width = `${w}px`;
      over.style.height = `${h}px`;
    };

    renderPreview(page, job.mode)
      .then((c) => {
        if (token !== job.token) return;
        filtered = c;
        fit(c);
        over.hidden = job.mode !== 'frame';
        if (job.mode === 'frame') paintFrame();
      })
      .catch(() => toast(t('photos.badImage'), 'warn'));
    paintTools();

    // « Comparer » : tant que le doigt reste appuyé, on voit la page sans filtre.
    const cmp = q('#peCompare');
    let filtered = null;
    const showCompare = async (on) => {
      const view = rotateCanvas(await getView(page), page.rot);
      const src = on ? straighten(warpCanvas(view, page.quad, 900), page) : filtered;
      if (src) fit(src);
    };
    cmp.addEventListener('pointerdown', async (ev) => {
      ev.preventDefault();
      cmp.setPointerCapture(ev.pointerId);
      await showCompare(true);
    });
    const cmpEnd = () => showCompare(false);
    cmp.addEventListener('pointerup', cmpEnd);
    cmp.addEventListener('pointercancel', cmpEnd);

    // Loupe : cercle agrandi au-dessus du doigt pendant le glissement d'un coin.
    const loupe = q('#peLoupe');
    const loupeCtx = loupe.querySelector('canvas').getContext('2d');
    const showLoupe = (p) => {
      const r = over.getBoundingClientRect();
      const s = stage.getBoundingClientRect();
      const L = 240;
      const zoom = 3;
      const sw = (L / zoom) * (canvasEl.width / r.width);
      const sh = (L / zoom) * (canvasEl.height / r.height);
      loupeCtx.fillStyle = '#fff';
      loupeCtx.fillRect(0, 0, L, L);
      loupeCtx.drawImage(canvasEl, p.x * canvasEl.width - sw / 2, p.y * canvasEl.height - sh / 2, sw, sh, 0, 0, L, L);
      // Placée du côté opposé au coin pour ne pas être cachée par le doigt.
      const cx = r.left - s.left + p.x * r.width;
      const cy = r.top - s.top + p.y * r.height;
      const size = 110;
      let x = cx - size / 2;
      let y = cy - size - 56;
      if (y < -size / 2) y = cy + 56;
      x = Math.min(Math.max(0, x), s.width - size);
      loupe.style.left = `${x}px`;
      loupe.style.top = `${y}px`;
      loupe.hidden = false;
    };

    // Glissement des poignées (souris, doigt, stylet).
    handles.forEach((h, i) => {
      h.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        h.setPointerCapture(ev.pointerId);
        h.classList.add('drag');
        showLoupe(page.quad[i]);
      });
      h.addEventListener('pointermove', (ev) => {
        if (!h.hasPointerCapture(ev.pointerId)) return;
        const r = over.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
        const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
        const next = page.quad.map((p, k) => (k === i ? { x, y } : { ...p }));
        if (!quadIsUsable(next)) return;
        page.quad = next;
        page.detected = true;
        paintFrame();
        showLoupe(next[i]);
      });
      const end = (ev) => {
        h.classList.remove('drag');
        loupe.hidden = true;
        if (h.hasPointerCapture(ev.pointerId)) h.releasePointerCapture(ev.pointerId);
      };
      h.addEventListener('pointerup', end);
      h.addEventListener('pointercancel', end);
    });

    q('#peTabFrame').addEventListener('click', () => {
      job.mode = 'frame';
      showEditor();
    });
    q('#peTabLook').addEventListener('click', async () => {
      job.mode = 'look';
      await refreshSkew(page);
      showEditor();
    });
    q('#peRotate').addEventListener('click', () => {
      page.rot = (page.rot + 1) % 4;
      page.quad = isFullQuad(page.quad) ? fullQuad() : rotateQuad(page.quad);
      showEditor();
    });
    q('#peDelete').addEventListener('click', () => {
      job.pages.splice(job.index, 1);
      viewCache.delete(page.id);
      if (!job.pages.length) return showSource();
      job.index = Math.min(job.index, job.pages.length - 1);
      showEditor();
    });
    q('#pePrev').addEventListener('click', () => {
      job.index--;
      showEditor();
    });
    q('#peNext').addEventListener('click', () => {
      job.index++;
      showEditor();
    });
    q('#peAdd').addEventListener('click', () => pick(false, (ok) => (ok ? showEditor() : null)));
    q('#peFinish').addEventListener('click', showFinish);
  }

  /** Compare la lecture (OCR) de la page sans filtre puis avec le filtre choisi. */
  async function testReading(page, out) {
    if (!out) return;
    out.hidden = false;
    out.textContent = t('pe.testing');
    try {
      const view = rotateCanvas(await getView(page), page.rot);
      const base = straighten(warpCanvas(view, page.quad, 1000), page);
      const langs = ['fra', 'eng'];
      const a = await recognizeCanvas(base, langs);
      const same = page.filter === 'color';
      const b = same ? a : await recognizeCanvas(applyFilter(base, page.filter), langs);
      const fmt = (r) => `${Math.round(r.confidence || 0)} % · ${r.words.length} ${t('pe.words')}`;
      out.textContent = same
        ? t('pe.testSame', { a: fmt(a) })
        : t('pe.testResult', { a: fmt(a), b: fmt(b), f: t(FILTERS.find(([v]) => v === page.filter)?.[1] || 'pe.look') });
    } catch (err) {
      console.warn('[photos] test lecture', err);
      out.textContent = t('pe.testFail');
    }
  }

  /* ───── Caméra intégrée : vidéo en direct, torche, rafale ───── */
  const cam = { stream: null, timer: null, burst: false, busy: false, count: 0, live: null };

  function stopCam() {
    clearTimeout(cam.live);
    cam.live = null;
    clearInterval(cam.timer);
    cam.timer = null;
    cam.burst = false;
    cam.stream?.getTracks().forEach((tr) => tr.stop());
    cam.stream = null;
  }

  const canCamera = () => !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia);

  async function showCamera() {
    stopCam();
    cam.count = 0;
    const body = openSheet({
      title: t('pe.camTitle'),
      size: 'full',
      className: 'pe-body',
      onClose: stopCam,
      html: `<div class="pc">
        <div class="pc-stage"><video id="pcVideo" playsinline autoplay muted></video><div class="pc-frame"><i></i><i></i><i></i><i></i></div><svg class="pc-live" id="pcLive"><polygon id="pcPoly" points="" /></svg>
          <div class="pc-top"><span class="pc-pill" id="pcCount">0</span>
            <button class="pc-btn" id="pcTorch" type="button" hidden aria-label="${t('pe.torch')}">${icon('sun', 22)}</button></div>
          <div class="pc-hint" id="pcHint">${t('pe.camHint')}</div><div class="pc-flash" id="pcFlash"></div></div>
        <div class="pc-bar">
          <button class="pe-act" id="pcGallery" type="button">${icon('image', 22)}<span>${t('photos.gallery')}</span></button>
          <button class="pc-shutter" id="pcShoot" type="button" aria-label="${t('pe.shoot')}"><i></i></button>
          <button class="pe-act" id="pcBurst" type="button" aria-pressed="false">${icon('layers', 22)}<span>${t('pe.burst')}</span></button>
          <button class="pe-done" id="pcDone" type="button" aria-label="${t('pe.camDone')}">${icon('check', 24)}</button>
        </div>
      </div>`,
    });
    if (!body) return;
    const q = (sel) => body.querySelector(sel);
    const video = q('#pcVideo');
    try {
      cam.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
      });
      video.srcObject = cam.stream;
      await video.play().catch(() => {});
    } catch (err) {
      console.warn('[photos] caméra', err);
      stopCam();
      toast(t('pe.camFail'), 'warn', { duration: 5000 });
      return showSource();
    }
    const track = cam.stream.getVideoTracks()[0];
    const caps = track?.getCapabilities ? track.getCapabilities() : {};
    const torchBtn = q('#pcTorch');
    torchBtn.hidden = !caps.torch;
    let torchOn = false;
    torchBtn.addEventListener('click', async () => {
      torchOn = !torchOn;
      try {
        await track.applyConstraints({ advanced: [{ torch: torchOn }] });
        torchBtn.classList.toggle('on', torchOn);
      } catch {
        torchOn = false;
      }
    });

    // Détection en direct du document : contour sur la vidéo, vert quand il ne bouge plus.
    const stageEl = q('.pc-stage');
    const live = q('#pcLive');
    const poly = q('#pcPoly');
    const hint = q('#pcHint');
    const probe = document.createElement('canvas');
    let last = null;
    let still = 0;
    const setHint = () => {
      hint.textContent = cam.burst ? t('pe.burstHint') : still >= 2 ? t('pe.camStill') : last ? t('pe.camFound') : t('pe.camHint');
    };
    const detect = () => {
      if (!cam.stream) return;
      cam.live = setTimeout(detect, 350);
      if (cam.busy || !video.videoWidth) return;
      const k = 320 / Math.max(video.videoWidth, video.videoHeight);
      probe.width = Math.max(8, Math.round(video.videoWidth * k));
      probe.height = Math.max(8, Math.round(video.videoHeight * k));
      probe.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, probe.width, probe.height);
      let quad = null;
      try {
        quad = detectQuad(probe, 320);
      } catch {
        quad = null;
      }
      if (quad && isFullQuad(quad)) quad = null;
      still = quadsStable(quad, last) ? still + 1 : 0;
      last = quad;
      const bw = stageEl.clientWidth;
      const bh = stageEl.clientHeight;
      live.setAttribute('viewBox', `0 0 ${bw} ${bh}`);
      poly.setAttribute('points', quad ? quad.map((p) => { const c = coverPoint(p, video.videoWidth, video.videoHeight, bw, bh); return `${Math.round(c.x)},${Math.round(c.y)}`; }).join(' ') : '');
      stageEl.classList.toggle('has-quad', !!quad);
      live.classList.toggle('ok', still >= 2);
      setHint();
    };
    cam.live = setTimeout(detect, 400);

    const count = () => {
      q('#pcCount').textContent = String(cam.count);
    };
    const shoot = async () => {
      if (cam.busy || !video.videoWidth) return;
      cam.busy = true;
      try {
        const c = document.createElement('canvas');
        c.width = video.videoWidth;
        c.height = video.videoHeight;
        c.getContext('2d').drawImage(video, 0, 0);
        const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
        const flash = q('#pcFlash');
        if (flash) {
          flash.classList.add('on');
          setTimeout(() => flash.classList.remove('on'), 120);
        }
        if (blob && (await addFiles([new File([blob], 'photo.jpg', { type: 'image/jpeg' })]))) {
          cam.count++;
          count();
        }
      } finally {
        cam.busy = false;
      }
    };
    const finish = () => {
      stopCam();
      if (job.pages.length) showEditor();
      else showSource();
    };
    const burstBtn = q('#pcBurst');
    burstBtn.addEventListener('click', () => {
      cam.burst = !cam.burst;
      burstBtn.classList.toggle('on', cam.burst);
      burstBtn.setAttribute('aria-pressed', String(cam.burst));
      clearInterval(cam.timer);
      cam.timer = null;
      setHint();
      if (cam.burst) {
        cam.timer = setInterval(async () => {
          await shoot();
          if (cam.count >= 20) finish();
        }, 2200);
      }
    });
    q('#pcShoot').addEventListener('click', shoot);
    q('#pcDone').addEventListener('click', finish);
    q('#pcGallery').addEventListener('click', () => {
      stopCam();
      pick(false, (ok) => (ok ? showEditor() : showSource()));
    });
  }

  /* ───── 3. Nom, format, création ───── */
  async function thumbs() {
    const out = [];
    for (const p of job.pages.slice(0, 12)) {
      const c = await renderPreview(p, 'look');
      const k = Math.min(1, 90 / Math.max(c.width, c.height));
      const s = document.createElement('canvas');
      s.width = Math.max(1, Math.round(c.width * k));
      s.height = Math.max(1, Math.round(c.height * k));
      s.getContext('2d').drawImage(c, 0, 0, s.width, s.height);
      out.push(s.toDataURL('image/jpeg', 0.6));
    }
    return out;
  }

  function showFinish() {
    const n = job.pages.length;
    const body = openSheet({
      title: t('pe.finishTitle'),
      html: `<div class="pe-thumbs" id="peThumbs"></div>
        <h4 class="photo-h">${t('photos.name')}</h4>
        <input id="photoName" class="photo-name" value="${esc(job.name)}" placeholder="${t('photos.defaultName')}" maxlength="80" />
        <h4 class="photo-h">${t('photos.size')}</h4>
        <div class="photo-segs">${SIZES.map(([v, k]) => `<button class="seg ${job.size === v ? 'on' : ''}" data-ph-size="${v}" type="button">${t(k)}</button>`).join('')}</div>
        <button class="btn primary photo-create" id="photoCreate" type="button">${icon('fileText', 17)}<span>${n === 1 ? t('photos.createOne') : t('photos.create', { n: String(n) })}</span></button>
        <button class="btn soft wide" id="peBack" type="button"><span>${t('pe.back')}</span></button>`,
    });
    if (!body) return;
    const q = (s) => body.querySelector(s);
    thumbs()
      .then((urls) => {
        const host = q('#peThumbs');
        if (host) host.innerHTML = urls.map((u) => `<img alt="" src="${u}" />`).join('');
      })
      .catch(() => {});
    body.querySelectorAll('[data-ph-size]').forEach((b) =>
      b.addEventListener('click', () => {
        job.size = b.dataset.phSize;
        body.querySelectorAll('[data-ph-size]').forEach((x) => x.classList.toggle('on', x === b));
      })
    );
    q('#peBack').addEventListener('click', () => {
      job.name = q('#photoName').value;
      showEditor();
    });
    q('#photoCreate').addEventListener('click', async () => {
      job.name = q('#photoName').value;
      const count = job.pages.length;
      const base = (job.name || '').trim() || `${t('photos.defaultName')} ${new Date().toISOString().slice(0, 10)}`;
      const name = /\.pdf$/i.test(base) ? base : `${base}.pdf`;
      closeSheet();
      pushLoading(t('photos.working'));
      let bytes;
      try {
        bytes = await buildPdf();
      } catch (err) {
        console.warn('[photos]', err);
        toast(t('photos.badImage'), 'error');
        return;
      } finally {
        popLoading();
      }
      reset();
      // Ouvert en modification : l'OCR des pages démarre tout de suite, le texte devient modifiable.
      await openPdfBytes(new Uint8Array(bytes), name, '', { readOnly: false, ocrEngine: 'paddle' });
      routeTo('doc');
      toast(t('photos.done', { n: String(count) }), 'success', { duration: 5000 });
    });
  }

  async function buildPdf() {
    const pages = [];
    for (const p of job.pages) {
      const full = await fileToCanvas(new Blob([p.jpeg], { type: 'image/jpeg' }), 2200);
      const rotated = rotateCanvas(full, p.rot);
      const warped = straighten(warpCanvas(rotated, p.quad, 2200), p);
      const filtered = applyFilter(warped, p.filter);
      pages.push({ jpeg: await canvasToJpeg(filtered, 0.85), width: filtered.width, height: filtered.height });
      full.width = full.height = 1;
    }
    return buildPdfFromJpegs(pages, { size: job.size });
  }

  function open(fresh = true) {
    if (fresh) reset();
    if (job.pages.length) showEditor();
    else showSource();
  }

  return { open, job, addFiles, buildPdf, rotateQuad };
}
