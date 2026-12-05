/**
 * Écrans de l'assistant IA : réglages (clé, modèle, profil), confirmation avant envoi,
 * validation des valeurs proposées. Branché par main.js avec son contexte.
 */
import {
  AI_MODELS,
  AI_API_URL,
  MAX_PROFILE_CHARS,
  askClaude,
  buildAiRequest,
  clearAiKey,
  getAiSettings,
  isAiReady,
  isPlausibleKey,
  maskKey,
  saveAiSettings,
  validateSuggestions,
  MAX_DOC_CHARS,
  MAX_IMAGES,
  IMAGE_MAX_SIDE,
  fitSize,
} from './aiAssistant.js';

export function createAiAssistantUi(ctx) {
  const { state, t, icon, openSheet, closeSheet, toolHeader, toast, U, ensureAllLines, getPageText, renderFormPanel, onChange } = ctx;
  const esc = U.escapeHtml;
  let controller = null;
  /** Photos jointes à la demande en cours : gardées en mémoire seulement, jamais enregistrées. */
  let photos = [];

  async function fileToPhoto(file) {
    const bmp = await createImageBitmap(file);
    const { width, height } = fitSize(bmp.width, bmp.height, IMAGE_MAX_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx2 = canvas.getContext('2d');
    ctx2.fillStyle = '#fff';
    ctx2.fillRect(0, 0, width, height);
    ctx2.drawImage(bmp, 0, 0, width, height);
    bmp.close?.();
    const url = canvas.toDataURL('image/jpeg', 0.85);
    return { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), url, name: file.name || 'photo' };
  }

  function currentFields() {
    return (state.formFields || []).map((f) => ({ ...f, value: state.formValues[f.name] ?? f.value ?? '' }));
  }

  async function collectDocText() {
    try {
      await ensureAllLines();
    } catch {
      /* texte partiel accepté */
    }
    const parts = [];
    let size = 0;
    for (let n = 1; n <= (state.numPages || 0) && size < MAX_DOC_CHARS; n++) {
      const text = (getPageText(n)?.text || '').trim();
      if (!text) continue;
      parts.push(`[Page ${n}]\n${text}`);
      size += text.length;
    }
    return parts.join('\n\n');
  }

  function errorMessage(err) {
    const code = err?.code;
    return t(`ai.err.${['key', 'rate', 'credit', 'network', 'server', 'bad', 'empty'].includes(code) ? code : 'bad'}`);
  }

  /* ───── Réglages ───── */
  function openSettings() {
    const s = getAiSettings();
    const body = openSheet({
      title: t('ai.settings.title'),
      html: `${toolHeader('sparkle', t('ai.settings.title'), t('ai.settings.hint'))}
        <label class="check compact"><input type="checkbox" id="aiEnabled" ${s.enabled && s.apiKey ? 'checked' : ''} /><span>${t('ai.enable')}</span></label>
        <label class="field"><span>${t('ai.key.label')}</span>
          <input id="aiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${s.apiKey ? esc(maskKey(s.apiKey)) : 'sk-ant-…'}" /></label>
        <p class="muted small">${t('ai.key.hint')}</p>
        <label class="field"><span>${t('ai.model.label')}</span>
          <select id="aiModel">${AI_MODELS.map((m) => `<option value="${m.id}" ${m.id === s.model ? 'selected' : ''}>${t(m.labelKey)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('ai.profile.label')}</span>
          <textarea id="aiProfile" rows="6" maxlength="${MAX_PROFILE_CHARS}" placeholder="${t('ai.profile.ph')}">${esc(s.profile)}</textarea></label>
        <p class="muted small">${t('ai.profile.hint')}</p>
        <button class="btn primary wide" id="aiSave" type="button">${icon('save', 16)}<span>${t('dt.apply')}</span></button>
        <button class="btn soft wide" id="aiForget" type="button" ${s.apiKey ? '' : 'hidden'}>${icon('trash', 16)}<span>${t('ai.key.forget')}</span></button>`,
    });
    if (!body) return;
    body.querySelector('#aiSave').addEventListener('click', () => {
      const typed = body.querySelector('#aiKey').value.trim();
      if (typed && !isPlausibleKey(typed)) {
        toast(t('ai.key.invalid'), 'warn');
        return;
      }
      const key = typed || s.apiKey;
      const enabled = body.querySelector('#aiEnabled').checked;
      if (enabled && !key) {
        toast(t('ai.key.needed'), 'warn');
        return;
      }
      const ok = saveAiSettings({
        enabled,
        ...(typed ? { apiKey: typed } : {}),
        model: body.querySelector('#aiModel').value,
        profile: body.querySelector('#aiProfile').value,
      });
      onChange?.();
      closeSheet();
      toast(ok ? t('ai.saved') : t('ai.storageFailed'), ok ? 'success' : 'error');
    });
    body.querySelector('#aiForget').addEventListener('click', () => {
      clearAiKey();
      onChange?.();
      closeSheet();
      toast(t('ai.key.forgotten'), 'success');
    });
  }

  /* ───── Assistant ───── */
  function open(prefill = '') {
    photos = [];
    if (!state.formFields?.length) {
      toast(t('form.none'), 'warn');
      return;
    }
    const s = getAiSettings();
    if (!isAiReady(s)) {
      openSettings();
      return;
    }
    stepAsk(s, prefill);
  }

  function stepAsk(s, instruction = '') {
    const body = openSheet({
      title: t('ai.title'),
      onClose: () => controller?.abort(),
      html: `${toolHeader('sparkle', t('ai.title'), t('ai.ask.hint'))}
        <label class="field"><span>${t('ai.ask.label')}</span>
          <textarea id="aiAsk" rows="4" maxlength="1000" placeholder="${t('ai.ask.ph')}">${esc(instruction)}</textarea></label>
        <input type="file" id="aiPhotoInput" accept="image/*" multiple hidden />
        <button class="btn soft wide" id="aiAddPhoto" type="button">${icon('camera', 16)}<span>${t('ai.photo.add')}</span></button>
        <div class="ai-thumbs" id="aiThumbs"></div>
        <label class="check compact"><input type="checkbox" id="aiUseProfile" ${s.profile.trim() ? 'checked' : 'disabled'} /><span>${t('ai.ask.useProfile')}</span></label>
        ${s.profile.trim() ? '' : `<p class="muted small">${t('ai.ask.noProfile')}</p>`}
        <button class="btn primary wide" id="aiNext" type="button">${icon('eye', 16)}<span>${t('ai.ask.preview')}</span></button>
        <button class="btn soft wide" id="aiOpenSettings" type="button">${icon('sliders', 16)}<span>${t('ai.settings.title')}</span></button>`,
    });
    if (!body) return;
    body.querySelector('#aiOpenSettings').addEventListener('click', openSettings);
    const thumbs = body.querySelector('#aiThumbs');
    const renderThumbs = () => {
      thumbs.innerHTML = photos
        .map((p, i) => `<span class="ai-thumb"><img alt="" src="${p.url}" /><button type="button" data-ai-rm="${i}" aria-label="${t('ai.photo.remove')}">×</button></span>`)
        .join('');
      body.querySelector('#aiAddPhoto').disabled = photos.length >= MAX_IMAGES;
    };
    renderThumbs();
    thumbs.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-ai-rm]');
      if (!rm) return;
      photos.splice(Number(rm.dataset.aiRm), 1);
      renderThumbs();
    });
    const input = body.querySelector('#aiPhotoInput');
    body.querySelector('#aiAddPhoto').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const files = [...input.files].slice(0, MAX_IMAGES - photos.length);
      input.value = '';
      for (const f of files) {
        try {
          photos.push(await fileToPhoto(f));
        } catch {
          toast(t('ai.photo.failed'), 'warn');
        }
      }
      renderThumbs();
    });
    body.querySelector('#aiNext').addEventListener('click', async () => {
      const ask = body.querySelector('#aiAsk').value;
      const includeProfile = body.querySelector('#aiUseProfile').checked;
      const docText = await collectDocText();
      const request = buildAiRequest({
        fields: currentFields(),
        docText,
        profile: s.profile,
        instruction: ask,
        includeProfile,
        model: s.model,
        images: photos,
      });
      stepConfirm(s, ask, request);
    });
  }

  function stepConfirm(s, ask, request) {
    const body = openSheet({
      title: t('ai.confirm.title'),
      onClose: () => controller?.abort(),
      html: `${toolHeader('eye', t('ai.confirm.title'), t('ai.confirm.hint'))}
        <p class="muted small">${t('ai.confirm.dest', { host: new URL(AI_API_URL).host })}</p>
        ${photos.length ? `<div class="ai-thumbs">${photos.map((p) => `<span class="ai-thumb"><img alt="" src="${p.url}" /></span>`).join('')}</div><p class="muted small">${t('ai.confirm.photos', { n: photos.length })}</p>` : ''}
        <pre class="ai-preview" id="aiPreview"></pre>
        <p class="muted small">${t(request.includesProfile ? 'ai.confirm.withProfile' : 'ai.confirm.noProfile')}</p>
        <button class="btn primary wide" id="aiSend" type="button">${icon('arrowUpRight', 16)}<span>${t('ai.confirm.send')}</span></button>
        <button class="btn soft wide" id="aiBack" type="button"><span>${t('ai.confirm.back')}</span></button>`,
    });
    if (!body) return;
    body.querySelector('#aiPreview').textContent = request.userText;
    body.querySelector('#aiBack').addEventListener('click', () => stepAsk(s, ask));
    body.querySelector('#aiSend').addEventListener('click', () => stepSend(s, ask, request));
  }

  async function stepSend(s, ask, request) {
    controller = new AbortController();
    const mine = controller;
    const body = openSheet({
      title: t('ai.title'),
      onClose: () => mine.abort(),
      html: `<p class="muted">${t('ai.sending')}</p><button class="btn soft wide" id="aiCancel" type="button"><span>${t('ai.cancel')}</span></button>`,
    });
    body?.querySelector('#aiCancel').addEventListener('click', () => {
      mine.abort();
      stepAsk(s, ask);
    });
    let answer;
    try {
      answer = await askClaude({ apiKey: s.apiKey, request, signal: mine.signal });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.warn('[ai]', err?.code || err);
      stepError(s, ask, errorMessage(err));
      return;
    }
    stepResults(s, ask, answer);
  }

  function stepError(s, ask, message) {
    const body = openSheet({
      title: t('ai.title'),
      html: `<p>${esc(message)}</p>
        <button class="btn primary wide" id="aiRetry" type="button"><span>${t('ai.confirm.back')}</span></button>`,
    });
    body?.querySelector('#aiRetry').addEventListener('click', () => stepAsk(s, ask));
  }

  function rowInput(item, index, field) {
    if (item.type === 'checkbox') {
      return `<input type="checkbox" data-ai-value="${index}" ${item.value === 'true' ? 'checked' : ''} />`;
    }
    if (item.type === 'select' || item.type === 'radio') {
      return `<select data-ai-value="${index}">${(field?.options || [])
        .map((o) => `<option value="${esc(o)}" ${o === item.value ? 'selected' : ''}>${esc(o)}</option>`)
        .join('')}</select>`;
    }
    return `<input type="text" data-ai-value="${index}" maxlength="500" value="${esc(item.value)}" />`;
  }

  function stepResults(s, ask, answer) {
    const fields = currentFields();
    const { accepted, rejected } = validateSuggestions(fields, answer.values);
    const ignored = rejected.filter((r) => r.reason !== 'same').length;
    const byName = new Map(fields.map((f) => [f.name, f]));
    const rows = accepted
      .map(
        (item, i) => `<div class="ai-row">
          <label class="check compact"><input type="checkbox" data-ai-use="${i}" checked /><span><strong>${esc(item.name)}</strong></span></label>
          ${item.previous ? `<div class="muted small">${t('ai.prev')} ${esc(item.previous)}</div>` : ''}
          ${rowInput(item, i, byName.get(item.name))}
        </div>`
      )
      .join('');
    const questions = answer.questions.length
      ? `<div class="ai-questions"><strong>${t('ai.questions')}</strong><ul>${answer.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
         <button class="btn soft wide" id="aiAnswer" type="button"><span>${t('ai.answer')}</span></button></div>`
      : '';
    const body = openSheet({
      title: t('ai.results.title'),
      html: `${toolHeader('sparkle', t('ai.results.title'), t('ai.results.hint'))}
        ${rows || `<p class="muted">${t('ai.results.none')}</p>`}
        ${ignored ? `<p class="muted small">${t('ai.results.ignored', { n: ignored })}</p>` : ''}
        ${questions}
        ${accepted.length ? `<button class="btn primary wide" id="aiApply" type="button">${icon('check', 16)}<span>${t('ai.results.apply')}</span></button>` : ''}
        <button class="btn soft wide" id="aiBackAsk" type="button"><span>${t('ai.confirm.back')}</span></button>`,
    });
    if (!body) return;
    body.querySelector('#aiBackAsk').addEventListener('click', () => stepAsk(s, ask));
    body.querySelector('#aiAnswer')?.addEventListener('click', () => {
      const asked = answer.questions.map((q, i) => `${i + 1}. ${q}`).join('\n');
      stepAsk(s, `${ask}\n${asked}\n${t('ai.answersLabel')} `.trim() + ' ');
    });
    body.querySelector('#aiApply')?.addEventListener('click', () => {
      let n = 0;
      accepted.forEach((item, i) => {
        if (!body.querySelector(`[data-ai-use="${i}"]`)?.checked) return;
        const input = body.querySelector(`[data-ai-value="${i}"]`);
        if (!input) return;
        const raw = item.type === 'checkbox' ? (input.checked ? 'true' : '') : input.value;
        // Revalidation de la valeur éventuellement modifiée à la main.
        const check = validateSuggestions(fields, [{ name: item.name, value: raw }]);
        const final = check.accepted[0]?.value ?? (item.type === 'checkbox' ? raw : null);
        if (final === null) return;
        state.formValues[item.name] = final;
        n++;
      });
      photos = [];
      renderFormPanel();
      closeSheet();
      toast(t('ai.applied', { n }), 'success');
    });
  }

  return { open, openSettings };
}
