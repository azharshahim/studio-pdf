/**
 * Assistant de document, façon discussion : résumer, infos clés, rechercher, poser une question.
 *
 * Sans clé API : tout est calculé sur l'appareil (docInsights.js), rien n'est envoyé.
 * Avec une clé : résumé rédigé et questions, après confirmation explicite
 * (l'utilisateur voit le texte exact qui sera envoyé).
 */
import { AiError, askClaudeText, buildChatRequest, getAiSettings, isAiReady, MAX_DOC_CHARS } from './aiAssistant.js';
import { classifyDoc, extractKeyInfo, searchLines, summarizeExtractive } from './docInsights.js';

export function createAssistantChat(ctx) {
  const { state, t, icon, openSheet, closeSheet, toast, U, ensureAllLines, getPageText, goToPage, openAiSettings, openOcr, openForm } = ctx;
  const esc = U.escapeHtml;
  /** Documents pour lesquels l'envoi à l'IA a été accepté pendant cette session (mémoire seulement). */
  const accepted = new Set();
  let controller = null;
  let mode = 'ask';

  async function readDoc() {
    try {
      await ensureAllLines();
    } catch {
      /* texte partiel accepté */
    }
    const pages = [];
    for (let n = 1; n <= (state.numPages || 0); n++) {
      const text = (getPageText(n)?.text || '').trim();
      if (text) pages.push({ n, text });
    }
    return { pages, text: pages.map((p) => p.text).join('\n') };
  }

  function errorMessage(err) {
    const code = err?.code;
    return t(`ai.err.${['key', 'rate', 'credit', 'network', 'server', 'bad', 'empty'].includes(code) ? code : 'bad'}`);
  }

  function open(task = '') {
    if (!state.engine) {
      toast(t('tool.needDoc'), 'warn');
      return;
    }
    const ready = isAiReady(getAiSettings());
    mode = 'ask';
    const chips = [
      ['summary', 'as.summary'],
      ['keys', 'as.keys'],
      ['search', 'as.search'],
      ...(ready ? [['ask', 'as.ask']] : []),
      ...(state.formFields?.length ? [['form', 'as.form']] : []),
    ];
    const body = openSheet({
      title: t('as.title'),
      size: 'tall',
      className: 'assistant-sheet',
      onClose: () => controller?.abort(),
      html: `<div class="as">
        <div class="as-log" id="asLog">
          <h3 class="as-hello">${t('as.hello')}</h3>
          <div class="as-chips">${chips.map(([id, key]) => `<button class="as-chip" type="button" data-as="${id}">${t(key)}</button>`).join('')}</div>
          <p class="muted xsmall">${ready ? t('as.hintKey') : t('as.hintLocal')}</p>
        </div>
        <form class="as-composer" id="asForm" autocomplete="off">
          <input id="asInput" type="text" enterkeyhint="send" placeholder="${t(ready ? 'as.placeholderAsk' : 'as.placeholderSearch')}" />
          <button class="as-send" type="submit" aria-label="${t('as.send')}">${icon('arrowUp', 20)}</button>
        </form>
      </div>`,
    });
    if (!body) return;
    const log = body.querySelector('#asLog');
    const input = body.querySelector('#asInput');

    const scroll = () => {
      log.scrollTop = log.scrollHeight;
    };
    const bubble = (html, who = 'bot') => {
      const el = document.createElement('div');
      el.className = `as-msg as-${who}`;
      el.innerHTML = html;
      log.appendChild(el);
      scroll();
      return el;
    };

    const noText = () =>
      bubble(
        `<p>${t('as.noText')}</p><button class="btn soft" type="button" data-as-ocr>${icon('scan', 16)}<span>${t('as.runOcr')}</span></button>`
      );

    /** Envoi à l'IA : confirmation avec le texte exact, puis appel. */
    const askAi = async (task, question, doc) => {
      const settings = getAiSettings();
      const request = buildChatRequest({ task, question, docText: doc.text, model: settings.model });
      const run = async () => {
        const wait = bubble(`<p class="muted">${t('as.thinking')}</p>`);
        controller = new AbortController();
        try {
          const answer = await askClaudeText({ apiKey: settings.apiKey, request, signal: controller.signal });
          wait.innerHTML = `<p class="as-text">${esc(answer).replace(/\n/g, '<br>')}</p>`;
        } catch (err) {
          if (err?.name === 'AbortError') return;
          wait.innerHTML = `<p>${esc(err instanceof AiError ? errorMessage(err) : t('ai.err.bad'))}</p>`;
        }
        scroll();
      };
      if (accepted.has(state.hash)) return run();
      const sent = Math.min(doc.text.length, MAX_DOC_CHARS);
      const el = bubble(`<p>${t('as.confirm', { n: sent })}</p>
        <details><summary>${t('as.seeSent')}</summary><pre class="as-pre">${esc(request.userText)}</pre></details>
        <div class="as-actions"><button class="btn primary" type="button" data-as-send>${t('as.sendBtn')}</button>
        <button class="btn" type="button" data-as-cancel>${t('common.cancel')}</button></div>`);
      el.querySelector('[data-as-send]').addEventListener('click', () => {
        accepted.add(state.hash);
        el.querySelector('.as-actions').remove();
        run();
      });
      el.querySelector('[data-as-cancel]').addEventListener('click', () => el.remove());
    };

    const showSearch = (query, doc) => {
      const hits = searchLines(query, doc.pages);
      if (!hits.length) {
        bubble(`<p>${t('as.noHit', { q: esc(query) })}</p>`);
        return;
      }
      bubble(
        `<p>${t('as.hits', { n: hits.length })}</p>` +
          hits
            .map((h) => `<button class="as-hit" type="button" data-page="${h.page}"><b>${t('as.page', { n: h.page })}</b><span>${esc(h.line)}</span></button>`)
            .join('')
      );
    };

    const showKeys = (doc) => {
      const k = extractKeyInfo(doc.text);
      const type = classifyDoc(doc.text);
      const groups = [
        ['as.k.dates', k.dates],
        ['as.k.amounts', k.amounts],
        ['as.k.ibans', k.ibans],
        ['as.k.emails', k.emails],
        ['as.k.phones', k.phones],
        ['as.k.refs', k.refs],
        ['as.k.urls', k.urls],
      ].filter(([, v]) => v.length);
      const typeLine = `<p><b>${t('as.type')}</b> ${t(`as.t.${type}`)}</p>`;
      if (!groups.length) {
        bubble(typeLine + `<p>${t('as.noKeys')}</p>`);
        return;
      }
      bubble(
        typeLine +
          groups
            .map(
              ([label, values]) =>
                `<div class="as-group"><span class="as-glabel">${t(label)}</span><div class="as-vals">${values
                  .slice(0, 12)
                  .map((v) => `<button class="as-val" type="button" data-copy="${esc(v)}">${esc(v)}</button>`)
                  .join('')}</div></div>`
            )
            .join('') +
          `<p class="muted xsmall">${t('as.verify')}</p>`
      );
    };

    const showSummary = async (doc) => {
      if (isAiReady(getAiSettings())) return askAi('summary', '', doc);
      const lines = summarizeExtractive(doc.text, 5);
      bubble(
        (lines.length ? `<ul class="as-list">${lines.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : `<p>${t('as.noSummary')}</p>`) +
          `<p class="muted xsmall">${t('as.extractNote')}</p><button class="btn soft" type="button" data-as-key>${icon('sparkle', 16)}<span>${t('as.addKey')}</span></button>`
      );
    };

    const run = async (task, typed = '') => {
      if (task === 'form') {
        closeSheet();
        setTimeout(() => openForm?.(), 260);
        return;
      }
      if (task === 'search' && !typed) {
        mode = 'search';
        input.placeholder = t('as.placeholderSearch');
        bubble(`<p>${t('as.searchWhat')}</p>`);
        input.focus();
        return;
      }
      if (task === 'ask' && !typed) {
        mode = 'ask';
        input.placeholder = t('as.placeholderAsk');
        bubble(`<p>${t('as.askWhat')}</p>`);
        input.focus();
        return;
      }
      const label = { summary: 'as.summary', keys: 'as.keys' }[task];
      if (label) bubble(esc(t(label)), 'me');
      else bubble(esc(typed), 'me');
      const doc = await readDoc();
      if (!doc.text) return noText();
      if (task === 'summary') return showSummary(doc);
      if (task === 'keys') return showKeys(doc);
      if (task === 'search') return showSearch(typed, doc);
      if (isAiReady(getAiSettings())) return askAi('ask', typed, doc);
      return showSearch(typed, doc);
    };

    body.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-as]');
      if (chip) return run(chip.dataset.as);
      const hit = e.target.closest('.as-hit');
      if (hit) {
        const n = Number(hit.dataset.page);
        closeSheet();
        setTimeout(() => goToPage?.(n), 260);
        return;
      }
      const copy = e.target.closest('[data-copy]');
      if (copy) {
        navigator.clipboard?.writeText(copy.dataset.copy).then(
          () => toast(t('as.copied'), 'success', { duration: 1500 }),
          () => toast(t('as.copyFail'), 'warn')
        );
        return;
      }
      if (e.target.closest('[data-as-key]')) {
        closeSheet();
        setTimeout(() => openAiSettings?.(), 260);
        return;
      }
      if (e.target.closest('[data-as-ocr]')) {
        closeSheet();
        setTimeout(() => openOcr?.(), 260);
      }
    });
    body.querySelector('#asForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      input.value = '';
      run(mode === 'search' ? 'search' : 'ask', q);
    });
    if (task) run(task);
  }

  return { open };
}
