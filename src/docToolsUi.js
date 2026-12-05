/**
 * Écrans des outils de document : numéros de page / en-têtes, signets, comparaison,
 * export Word et protection par mot de passe. Branchés par main.js avec son contexte.
 */
import { pageToTable, tablesToCsv, tablesToXlsx } from './tableExtract.js';
import { addHeaderFooter, setBookmarks, readBookmarks, buildDocx, diffLines, normalizeLine } from './docTools.js';

export function createDocToolsUi(ctx) {
  const { state, t, icon, openSheet, closeSheet, toolHeader, pushLoading, popLoading, toast, U, currentDocumentSource, routeTo, ensureAllLines, getPageText, goToPage, openPdfBytes } = ctx;
  const esc = U.escapeHtml;

  function needDoc() {
    routeTo('doc');
    if (state.engine) return false;
    toast(t('tool.needDoc'), 'warn');
    ctx.pickFile();
    return true;
  }

  /** Télécharge le résultat et propose de l'ouvrir pour enchaîner d'autres outils. */
  function deliver(bytes, suffix) {
    const name = `${U.baseName(state.fileName || 'document')}${suffix}.pdf`;
    U.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    toast(t('dt.done', { name }), 'success', {
      duration: 8000,
      action: t('dt.open'),
      onAction: () => openPdfBytes(new Uint8Array(bytes), name),
    });
  }

  async function run(label, fn) {
    pushLoading(label);
    try {
      await fn();
    } catch (err) {
      console.error(err);
      toast(t('msg.opFailed', { msg: err?.message || err }), 'error');
    } finally {
      popLoading();
    }
  }

  /* ───── Numéros de page, en-têtes, pieds de page ───── */
  function openHeaderFooterTool() {
    if (needDoc()) return;
    const body = openSheet({
      title: t('dt.hf.title'),
      html: `${toolHeader('fileText', t('dt.hf.title'), t('dt.hf.hint'))}
        <label class="field"><span>${t('dt.hf.header')}</span><input id="hfHeader" placeholder="${t('dt.hf.headerPh')}" /></label>
        <label class="field"><span>${t('dt.hf.footer')}</span><input id="hfFooter" placeholder="${t('dt.hf.footerPh')}" /></label>
        <label class="field"><span>${t('dt.hf.numbering')}</span>
          <select id="hfNum">
            <option value="bottom-center">${t('dt.hf.bc')}</option>
            <option value="bottom-right">${t('dt.hf.br')}</option>
            <option value="bottom-left">${t('dt.hf.bl')}</option>
            <option value="top-right">${t('dt.hf.tr')}</option>
            <option value="none">${t('dt.hf.none')}</option>
          </select></label>
        <label class="field"><span>${t('dt.hf.format')}</span>
          <select id="hfFmt"><option value="{n} / {total}">1 / ${state.numPages}</option><option value="{n}">1</option><option value="Page {n}">Page 1</option><option value="Page {n} sur {total}">Page 1 sur ${state.numPages}</option></select></label>
        <label class="field"><span>${t('dt.hf.start')}</span><input id="hfStart" type="number" min="0" value="1" /></label>
        <label class="check compact"><input type="checkbox" id="hfSkip" /><span>${t('dt.hf.skipFirst')}</span></label>
        <p class="muted small">${t('dt.hf.vars')}</p>
        <button class="btn primary wide" id="hfApply" type="button">${icon('save', 16)}<span>${t('dt.apply')}</span></button>`,
    });
    if (!body) return;
    body.querySelector('#hfApply').addEventListener('click', () => {
      const o = {
        header: body.querySelector('#hfHeader').value,
        footer: body.querySelector('#hfFooter').value,
        numbering: body.querySelector('#hfNum').value,
        numberFormat: body.querySelector('#hfFmt').value,
        start: Number(body.querySelector('#hfStart').value || 1),
        skipFirst: body.querySelector('#hfSkip').checked,
        title: U.baseName(state.fileName || ''),
      };
      closeSheet();
      run(t('dt.working'), async () => {
        const src = await currentDocumentSource();
        try {
          deliver(await addHeaderFooter(src.bytes, o), '-numerote');
        } finally {
          src.dispose();
        }
      });
    });
  }

  /* ───── Signets ───── */
  async function openBookmarksTool() {
    if (needDoc()) return;
    let list = [];
    try {
      list = await readBookmarks(state.engine.doc);
    } catch {
      list = [];
    }
    const render = () => {
      const rows = list
        .map(
          (b, i) => `<div class="bm-row" style="padding-inline-start:${b.level * 16}px">
            <button type="button" class="bm-go" data-go="${i}"><strong>${esc(b.title)}</strong><span>p. ${b.page}</span></button>
            <button type="button" class="icon-btn" data-ind="${i}" aria-label="${t('dt.bm.indent')}" title="${t('dt.bm.indent')}">→</button>
            <button type="button" class="icon-btn" data-out="${i}" aria-label="${t('dt.bm.outdent')}" title="${t('dt.bm.outdent')}">←</button>
            <button type="button" class="icon-btn" data-del="${i}" aria-label="${t('files.delete')}">${icon('trash', 16)}</button>
          </div>`
        )
        .join('');
      host.querySelector('#bmList').innerHTML = rows || `<p class="muted small">${t('dt.bm.empty')}</p>`;
      host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { closeSheet(); goToPage(list[+b.dataset.go].page); }));
      host.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { list.splice(+b.dataset.del, 1); render(); }));
      host.querySelectorAll('[data-ind]').forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.ind; list[i].level = Math.min((list[i - 1]?.level ?? -1) + 1, list[i].level + 1); render(); }));
      host.querySelectorAll('[data-out]').forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.out; list[i].level = Math.max(0, list[i].level - 1); render(); }));
    };
    const host = openSheet({
      title: t('dt.bm.title'),
      html: `${toolHeader('note', t('dt.bm.title'), t('dt.bm.hint'))}
        <div class="field-row" style="display:flex;gap:8px">
          <input id="bmTitle" placeholder="${t('dt.bm.titlePh')}" style="flex:1" />
          <button class="btn" id="bmAdd" type="button">${t('dt.bm.add', { n: state.pageIndex + 1 })}</button>
        </div>
        <div id="bmList" class="bm-list"></div>
        <button class="btn primary wide" id="bmSave" type="button">${icon('save', 16)}<span>${t('dt.apply')}</span></button>`,
    });
    if (!host) return;
    render();
    host.querySelector('#bmAdd').addEventListener('click', () => {
      const input = host.querySelector('#bmTitle');
      const title = input.value.trim() || t('dt.bm.defaultTitle', { n: state.pageIndex + 1 });
      list.push({ title, page: state.pageIndex + 1, level: 0 });
      list.sort((a, b) => a.page - b.page); // tri stable : l'ordre d'ajout est conservé sur une même page
      input.value = '';
      render();
    });
    host.querySelector('#bmSave').addEventListener('click', () => {
      const entries = list.map((b) => ({ ...b }));
      closeSheet();
      run(t('dt.working'), async () => {
        const src = await currentDocumentSource();
        try {
          deliver(await setBookmarks(src.bytes, entries), '-signets');
        } finally {
          src.dispose();
        }
      });
    });
  }

  /* ───── Export Word ───── */
  async function exportWord() {
    if (!state.engine) return;
    await run(t('msg.preparingText'), async () => {
      await ensureAllLines();
      const pages = [];
      for (let n = 1; n <= state.numPages; n++) pages.push({ text: getPageText(n).text || '' });
      if (!pages.some((p) => p.text.trim())) {
        toast(t('msg.noText'), 'warn');
        return;
      }
      const bytes = buildDocx(pages, { title: U.baseName(state.fileName || 'Document') });
      const name = `${U.baseName(state.fileName || 'document')}.docx`;
      U.downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name);
      toast(t('dt.word.done', { name }), 'success', { duration: 6000 });
    });
  }

  /* ───── Tableaux : Excel et CSV ───── */
  async function exportTable(kind) {
    if (!state.engine) return;
    await run(t('dt.working'), async () => {
      const pages = [];
      for (let n = 1; n <= state.numPages; n++) pages.push(pageToTable(await ctx.itemsForPage(n)));
      if (!pages.some((rows) => rows.length)) {
        toast(t('dt.tbl.none'), 'warn', { duration: 7000 });
        return;
      }
      const base = U.baseName(state.fileName || 'document');
      if (kind === 'csv') {
        U.downloadBlob(new Blob([tablesToCsv(pages)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`);
      } else {
        U.downloadBlob(new Blob([tablesToXlsx(pages)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${base}.xlsx`);
      }
      toast(t('dt.tbl.done', { name: `${base}.${kind === 'csv' ? 'csv' : 'xlsx'}` }), 'success', { duration: 8000 });
    });
  }

  /* ───── Comparaison de deux PDF ───── */
  async function linesOfDoc(getText, n) {
    const out = [];
    for (let i = 1; i <= n; i++) {
      for (const l of String(getText(i)).split('\n')) {
        const s = normalizeLine(l);
        if (s) out.push(s);
      }
    }
    return out;
  }

  function openCompareTool() {
    if (needDoc()) return;
    const body = openSheet({
      title: t('dt.cmp.title'),
      html: `${toolHeader('searchDoc', t('dt.cmp.title'), t('dt.cmp.hint'))}
        <p class="muted small">${t('dt.cmp.current', { name: esc(state.fileName || '') })}</p>
        <button class="btn primary wide" id="cmpPick" type="button">${icon('file', 16)}<span>${t('dt.cmp.pick')}</span></button>
        <input id="cmpFile" type="file" accept="application/pdf,.pdf" hidden />
        <div id="cmpOut"></div>`,
    });
    if (!body) return;
    const input = body.querySelector('#cmpFile');
    body.querySelector('#cmpPick').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const out = body.querySelector('#cmpOut');
      out.innerHTML = `<p class="muted small">${t('dt.working')}</p>`;
      try {
        const src = await currentDocumentSource();
        let mine;
        try {
          mine = await ctx.extractTextOfFile(src.bytes);
        } finally {
          src.dispose();
        }
        const a = await linesOfDoc((n) => mine.texts[n - 1] || '', mine.count);
        const { texts, count } = await ctx.extractTextOfFile(new Uint8Array(await file.arrayBuffer()));
        const b = await linesOfDoc((n) => texts[n - 1] || '', count);
        const diff = diffLines(a, b);
        const dels = diff.filter((d) => d.type === 'del').length;
        const adds = diff.filter((d) => d.type === 'add').length;
        const shown = diff.filter((d) => d.type !== 'same').slice(0, 400);
        out.innerHTML = !dels && !adds
          ? `<div class="callout small"><p>${t('dt.cmp.same')}</p></div>`
          : `<p><strong>${t('dt.cmp.summary', { del: dels, add: adds })}</strong></p>
             <div class="cmp-list" style="max-height:46vh;overflow:auto;font-size:13px">${shown
               .map((d) => `<div style="padding:3px 6px;margin:2px 0;border-radius:6px;background:${d.type === 'del' ? 'rgba(220,60,60,.14)' : 'rgba(40,160,90,.16)'}">${d.type === 'del' ? '− ' : '+ '}${esc(d.text)}</div>`)
               .join('')}${diff.length && shown.length >= 400 ? `<p class="muted small">${t('dt.cmp.more')}</p>` : ''}</div>`;
      } catch (err) {
        console.error(err);
        out.innerHTML = `<div class="callout warn small"><p>${esc(err?.message || err)}</p></div>`;
      }
    });
  }

  /* ───── Mot de passe (AES-256) ───── */
  function passwordSectionHtml() {
    return `<div class="tool-section" id="pwSection">
      <strong>${t('dt.pw.title')}</strong>
      <p class="muted small">${t('dt.pw.hint')}</p>
      <label class="field"><span>${t('dt.pw.open')}</span><input id="pwOpen" type="password" autocomplete="new-password" /></label>
      <label class="field"><span>${t('dt.pw.confirm')}</span><input id="pwConfirm" type="password" autocomplete="new-password" /></label>
      <label class="check compact"><input type="checkbox" id="pwPrint" checked /><span>${t('dt.pw.print')}</span></label>
      <label class="check compact"><input type="checkbox" id="pwCopy" checked /><span>${t('dt.pw.copy')}</span></label>
      <label class="check compact"><input type="checkbox" id="pwModify" checked /><span>${t('dt.pw.modify')}</span></label>
      <button class="btn primary wide" id="pwApply" type="button">${icon('lock', 16)}<span>${t('dt.pw.apply')}</span></button>
      <p class="muted small">${t('dt.pw.warn')}</p>
    </div>`;
  }

  function bindPasswordSection(body) {
    body.querySelector('#pwApply')?.addEventListener('click', () => {
      const pw = body.querySelector('#pwOpen').value;
      if (pw.length < 4) return toast(t('dt.pw.short'), 'warn');
      if (pw !== body.querySelector('#pwConfirm').value) return toast(t('dt.pw.mismatch'), 'warn');
      const o = {
        userPassword: pw,
        allowPrint: body.querySelector('#pwPrint').checked,
        allowCopy: body.querySelector('#pwCopy').checked,
        allowModify: body.querySelector('#pwModify').checked,
      };
      closeSheet();
      run(t('dt.pw.working'), async () => {
        const [{ encryptPdf }, src] = await Promise.all([import('./qpdfTools.js'), currentDocumentSource()]);
        try {
          const out = await encryptPdf(src.bytes, o);
          const name = `${U.baseName(state.fileName || 'document')}-protege.pdf`;
          U.downloadBlob(new Blob([out], { type: 'application/pdf' }), name);
          toast(t('dt.pw.done', { name }), 'success', { duration: 8000 });
        } finally {
          src.dispose();
        }
      });
    });
  }

  return { openHeaderFooterTool, openBookmarksTool, openCompareTool, exportWord, exportTable, passwordSectionHtml, bindPasswordSection };
}
