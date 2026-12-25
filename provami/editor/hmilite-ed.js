// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// HMI lite (H27) panel of the PLC editor: pages of the small screen of the PLC (hmi-lite-formato.md part 8).
// One panel inside the page (no windows, no iframes). Pages: { v: 1, uid, scr: { rot, color }, start, pages: [{ id, name, bg, objs }] },
// saved in the .miaplc next to the program («hmilite», app.js saveProjectFile / openFile) and in the browser per project uid.
// Screen: window.PLC_OFFLINE.hmilite (MiaConfig offline, rot in degrees) or GET /api/plc/hmilite/info (board, rot 0..3; 404 = no
// module); PLC not reachable: the panel is offered and the screen is chosen in it (ILI9341, 240 x 320).
// Variables: window.EspHost.resolve (app.js: the Dati HMI parser and the compiler's viewEntry). «Carica sul PLC»: PUT /api/plc/hmilite.
(function () {
  'use strict';
  const L = window.HmiLite, $ = id => document.getElementById(id), Z = 2;
  const LS = 'miaplc.hmilite.';
  let cfg = null, doc = null, pi = 0, sel = null, tool = 'sel', drag = null, saveT = 0;
  const uid = () => ((window.EspHost && EspHost.project().uid) || 'none');
  const newDoc = () => ({ v: 1, uid: uid(), scr: { rot: 1, color: 8 }, start: 'p1', pages: [{ id: 'p1', name: 'Pagina 1', bg: '#f4f5f7', objs: [] }] });
  const nid = p => { let n = 1; while (p.some(x => x.id === 'p' + n)) n++; return 'p' + n; };
  const page = () => doc.pages[pi];
  function screen() {
    if (cfg) return { W: cfg.w, H: cfg.h, rot: ((cfg.rot / 90) | 0) & 3, depth: cfg.color === 16 ? 16 : 8 };
    const r = doc.scr.rot & 3;
    return { W: r & 1 ? 320 : 240, H: r & 1 ? 240 : 320, rot: r, depth: doc.scr.color === 16 ? 16 : 8 };
  }
  function ensure() {
    if (doc && doc.uid === 'none' && uid() !== 'none') { doc.uid = uid(); changed(); }   // project that got its uid after the first pages
    if (doc && doc.uid === uid()) return;
    let d = null;
    try { d = JSON.parse(localStorage.getItem(LS + uid()) || 'null'); } catch (e) {}
    doc = d && Array.isArray(d.pages) && d.pages.length ? d : newDoc();
    doc.uid = uid(); pi = 0; sel = null;
  }
  function changed() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(LS + doc.uid, JSON.stringify(doc)); } catch (e) { msg('pagine troppo grandi per la copia nel browser: salva il progetto', 'bad'); } }, 400);
    draw();
  }
  function msg(t, k) { const m = $('hl-msg'); if (m) { m.textContent = t; m.className = 'small ' + (k || 'muted'); } }

  // ---------- panel ----------
  const TOOLS = [['sel', 'Seleziona'], ...L.TYPES.map(t => [t, L.NAME[t]])];
  function build() {
    const m = document.createElement('div');
    m.id = 'hl-modal'; m.className = 'modal hidden';
    m.innerHTML = `<div class="modal-box hl-box"><h3>HMI lite</h3>
      <div class="row">${TOOLS.map(([t, n]) => `<button class="hl-tool" data-t="${t}">${n}</button>`).join('')}</div>
      <div class="row"><button id="hl-dup">Duplica</button><button id="hl-fw">Porta avanti</button><button id="hl-bk">Porta indietro</button>
        <button id="hl-del" class="danger">Elimina</button><span id="hl-scr" class="muted small"></span>
        <select id="hl-rot" title="Schermo del PLC (PLC non collegato): come è montato"><option value="0">240 × 320 (0°)</option><option value="1">320 × 240 (90°)</option>
          <option value="2">240 × 320 (180°)</option><option value="3">320 × 240 (270°)</option></select>
        <select id="hl-col" title="Colori del modulo HMI lite"><option value="8">RGB2222, 8 bit</option><option value="16">Colori pieni, 16 bit</option></select></div>
      <div class="hl-main"><div class="hl-side"><div id="hl-plist"></div>
        <div class="row"><button id="hl-padd">＋ Pagina</button><button id="hl-pup" title="Sposta su">↑</button><button id="hl-pdn" title="Sposta giù">↓</button></div>
        <div class="row"><button id="hl-pstart">Pagina iniziale</button><button id="hl-pdel" class="danger">Elimina pagina</button></div>
        <div class="row"><label>Sfondo <input type="color" id="hl-pbg"></label></div></div>
        <canvas id="hl-cv" tabindex="0"></canvas><div class="hl-props" id="hl-props"></div></div>
      <div class="row right"><span id="hl-msg" class="muted small"></span><button id="hl-comp">Compila</button>
        <button id="hl-cal" title="La taratura parte da sola solo alla prima accensione; poi da qui, o tenendo premuto lo schermo 5 s all'accensione">Tara il touch</button><button id="hl-send" class="primary">Carica sul PLC</button><button id="hl-close">Chiudi</button></div></div>`;
    document.body.appendChild(m);
    m.querySelectorAll('.hl-tool').forEach(b => { b.onclick = () => { tool = b.dataset.t; sel = tool === 'sel' ? sel : null; draw(); }; });
    $('hl-close').onclick = () => m.classList.add('hidden');
    $('hl-del').onclick = del;
    $('hl-dup').onclick = () => { if (!sel) return; const o = JSON.parse(JSON.stringify(sel)); o.id = oid(); o.x += 8; o.y += 8; page().objs.push(o); sel = o; changed(); props(); };
    const z = d => { const a = page().objs, i = a.indexOf(sel), j = i + d; if (!sel || j < 0 || j >= a.length) return; a.splice(i, 1); a.splice(j, 0, sel); changed(); };
    $('hl-fw').onclick = () => z(1); $('hl-bk').onclick = () => z(-1);
    $('hl-rot').onchange = e => { doc.scr.rot = +e.target.value; size(); changed(); };
    $('hl-col').onchange = e => { doc.scr.color = +e.target.value; changed(); };
    $('hl-padd').onclick = () => { const id = nid(doc.pages); doc.pages.push({ id, name: 'Pagina ' + (doc.pages.length + 1), bg: page().bg, objs: [] }); pi = doc.pages.length - 1; sel = null; pages(); changed(); props(); };
    $('hl-pdel').onclick = () => {
      if (doc.pages.length < 2) { msg('serve almeno una pagina', 'bad'); return; }
      const [p] = doc.pages.splice(pi, 1);
      if (doc.start === p.id) doc.start = doc.pages[0].id;
      pi = Math.min(pi, doc.pages.length - 1); sel = null; pages(); changed(); props();
      msg(`pagina «${p.name}» eliminata`);
    };
    const mv = d => { const j = pi + d; if (j < 0 || j >= doc.pages.length) return; doc.pages.splice(j, 0, doc.pages.splice(pi, 1)[0]); pi = j; pages(); changed(); };
    $('hl-pup').onclick = () => mv(-1); $('hl-pdn').onclick = () => mv(1);
    $('hl-pstart').onclick = () => { doc.start = page().id; pages(); changed(); };
    $('hl-pbg').oninput = e => { page().bg = e.target.value; changed(); };
    $('hl-comp').onclick = () => compile();
    $('hl-send').onclick = send;
    $('hl-cal').onclick = calibrate;
    const cv = $('hl-cv');
    cv.onmousedown = down; window.addEventListener('mousemove', moveM); window.addEventListener('mouseup', up);
    cv.onkeydown = key;
    L.onImage = draw;
  }
  function open() {
    if (!$('hl-modal')) build();
    ensure();
    $('hl-modal').classList.remove('hidden');
    $('hl-rot').classList.toggle('hidden', !!cfg); $('hl-col').classList.toggle('hidden', !!cfg);
    $('hl-rot').value = doc.scr.rot; $('hl-col').value = doc.scr.color;
    pi = Math.min(pi, doc.pages.length - 1);
    size(); pages(); props(); msg('');
  }
  function size() {
    const s = screen(), cv = $('hl-cv');
    cv.width = s.W * Z; cv.height = s.H * Z;
    cv.style.width = s.W * Z + 'px';
    $('hl-scr').textContent = `${s.W} × ${s.H} · ${s.rot * 90}° · ${s.depth === 16 ? 'colori pieni' : 'RGB2222'}`;
    draw();
  }
  function pages() {
    const el = $('hl-plist');
    el.innerHTML = '';
    doc.pages.forEach((p, i) => {
      const r = document.createElement('div');
      r.className = 'hl-pg' + (i === pi ? ' on' : '');
      r.innerHTML = `<span>${p.id === doc.start ? '★' : ''}</span><input translate="no" maxlength="32">`;
      const inp = r.querySelector('input');
      inp.value = p.name;
      inp.onchange = () => { p.name = inp.value.trim() || p.id; changed(); };
      r.onmousedown = () => { if (pi !== i) { pi = i; sel = null; pages(); props(); draw(); } };
      el.appendChild(r);
    });
    $('hl-pbg').value = /^#[0-9a-f]{6}$/i.test(page().bg) ? page().bg : '#ffffff';
  }

  // ---------- drawing and mouse ----------
  function draw() {
    const cv = $('hl-cv');
    if (!cv || !doc) return;
    const g = cv.getContext('2d'), s = screen(), p = page();
    g.setTransform(Z, 0, 0, Z, 0, 0);
    g.fillStyle = p.bg; g.fillRect(0, 0, s.W, s.H);
    for (const o of p.objs) L.drawObj(g, o, {}, L.image);
    g.setTransform(1, 0, 0, 1, 0, 0);
    document.querySelectorAll('#hl-modal .hl-tool').forEach(b => b.classList.toggle('on', b.dataset.t === tool));
    if (!sel) return;
    const b = L.bounds(sel);
    g.strokeStyle = '#4dd2ff'; g.setLineDash([4, 3]); g.lineWidth = 1;
    g.strokeRect(b.x * Z + 0.5, b.y * Z + 0.5, b.w * Z - 1, b.h * Z - 1);
    g.setLineDash([]); g.fillStyle = '#4dd2ff';
    g.fillRect((sel.x + sel.w) * Z - 4, (sel.y + sel.h) * Z - 4, 8, 8);
  }
  const oid = () => 'o' + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  function pt(e) { const cv = $('hl-cv'), r = cv.getBoundingClientRect(), s = screen(); return { x: Math.round((e.clientX - r.left) * s.W / r.width), y: Math.round((e.clientY - r.top) * s.H / r.height), r, s }; }
  function down(e) {
    const p = pt(e);
    $('hl-cv').focus();
    if (tool !== 'sel') {
      const o = Object.assign({ id: oid(), t: tool, x: p.x, y: p.y }, JSON.parse(JSON.stringify(L.DEF[tool])));
      const dw = o.w, dh = o.h;
      o.w = 0; o.h = 0;
      page().objs.push(o); sel = o;
      drag = { k: 'size', o, dw, dh };
      tool = 'sel'; draw();
      return;
    }
    const near = (ax, ay) => Math.abs(ax - p.x) * Z <= 6 && Math.abs(ay - p.y) * Z <= 6;
    if (sel && near(sel.x + sel.w, sel.y + sel.h)) { drag = { k: 'size', o: sel }; return; }
    const hit = page().objs.slice().reverse().find(o => { const b = L.bounds(o); return p.x >= b.x && p.y >= b.y && p.x < b.x + b.w && p.y < b.y + b.h; });
    sel = hit || null;
    if (hit) drag = { k: 'move', o: hit, dx: p.x - hit.x, dy: p.y - hit.y };
    props(); draw();
  }
  function moveM(e) {
    if (!drag) return;
    const p = pt(e), o = drag.o;
    if (drag.k === 'move') { o.x = p.x - drag.dx; o.y = p.y - drag.dy; }
    else { o.w = p.x - o.x; o.h = o.t === 'line' && e.shiftKey ? 0 : p.y - o.y; drag.moved = true; }
    draw();
  }
  function up() {
    if (!drag) return;
    const o = drag.o;
    if (drag.dw !== undefined && Math.abs(o.w) < 4 && Math.abs(o.h) < 4) { o.w = drag.dw; o.h = drag.dh; }
    if (o.t !== 'line') { if (o.w < 0) { o.x += o.w; o.w = -o.w; } if (o.h < 0) { o.y += o.h; o.h = -o.h; } o.w = Math.max(1, o.w); o.h = Math.max(1, o.h); }
    drag = null; changed(); props();
  }
  function del() { if (!sel) return; const a = page().objs; a.splice(a.indexOf(sel), 1); sel = null; changed(); props(); }
  function key(e) {
    if (!sel) return;
    const d = e.shiftKey ? 8 : 1, k = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (e.keyCode === 46) del();                   // Delete
    else if (k) { sel.x += k[0]; sel.y += k[1]; changed(); props(); }
    else return;
    e.preventDefault();
  }

  // ---------- properties ----------
  const F = {
    x: ['X', 'num'], y: ['Y', 'num'], w: ['Larghezza', 'num'], h: ['Altezza', 'num'], stroke: ['Bordo', 'col'], stroke0: ['Bordo', 'col0', 'stroke'],
    sw: ['Spessore', 'num'], fill: ['Riempimento', 'col'], fill0: ['Riempimento', 'col0', 'fill'], r: ['Raggio', 'num'], text: ['Testo', 'area'],
    size: ['Dimensione', 'num'], bold: ['Grassetto', 'chk'], ha: ['Allineamento', 'sel', 0, [[0, 'Sinistra'], [1, 'Centro'], [2, 'Destra']]],
    color: ['Colore', 'col'], blink: ['Lampeggia', 'chk'], v: ['Variabile', 'var'], dec: ['Decimali', 'num'], a: ['Scala (× valore)', 'num'],
    b: ['Spostamento (+)', 'num'], unit: ['Unità', 'txt'], val: ['Valore da scrivere', 'num'], off: ['Colore senza valore', 'col'],
    act: ['Azione', 'sel', 0, [[0, 'A impulso'], [1, 'Imposta a 1'], [2, 'Azzera'], [3, 'Inverti'], [4, 'Scrivi il valore'], [5, 'Vai alla pagina']]],
    shape: ['Forma', 'sel', 0, [['circle', 'Cerchio'], ['rect', 'Quadrato']]], page: ['Pagina', 'pg'], src: ['Immagine', 'img'], states: ['', 'st'],
  };
  const P = {
    line: 'x|y|w|h|stroke|sw|blink', rect: 'x|y|w|h|fill0|stroke0|sw|r|blink', ellipse: 'x|y|w|h|fill0|stroke0|sw|blink',
    text: 'x|y|w|h|text|size|bold|ha|color|fill0|blink|v|states', image: 'x|y|w|h|src|blink',
    value: 'x|y|w|h|v|dec|a|b|unit|size|bold|ha|color|fill0|stroke0|sw', button: 'x|y|w|h|text|size|bold|color|fill|stroke0|sw|act|v|val|page',
    lamp: 'x|y|w|h|v|shape|off|stroke0|sw|blink|states',
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function props() {
    const el = $('hl-props');
    if (!el) return;
    el.innerHTML = '';
    const o = sel;
    if (!o) { el.innerHTML = '<p class="muted small">Scegli uno strumento e disegna sulla pagina, o fai clic su un oggetto per le sue proprietà.</p>'; return; }
    for (const f of P[o.t].split('|')) {
      const [lab, kind, key0, opts] = F[f], k = key0 || f;
      if (o.t === 'button' && ((f === 'v' && o.act === 5) || (f === 'page' && o.act !== 5) || (f === 'val' && o.act !== 4))) continue;
      const row = document.createElement('div');
      row.className = 'hl-f';
      if (kind === 'st') { states(row, o); el.appendChild(row); continue; }
      row.innerHTML = `<label>${lab}</label>`;
      let inp;
      const set = v => { o[k] = v; changed(); };
      if (kind === 'num') { inp = document.createElement('input'); inp.type = 'number'; inp.value = o[k]; inp.onchange = () => { const v = parseFloat(inp.value); if (isFinite(v)) set(f === 'a' || f === 'b' || f === 'val' ? v : Math.round(v)); }; }
      else if (kind === 'txt' || kind === 'var') {
        inp = document.createElement('input'); inp.value = o[k] || ''; inp.setAttribute('translate', 'no');
        if (kind === 'var') {
          const st = document.createElement('div'); st.className = 'small';
          const chk = () => { o.v = inp.value.trim(); changed(); if (!o.v) { st.textContent = ''; return; } const r = EspHost.resolve(o.v, o.t === 'button'); st.textContent = r.err || r.T; st.className = 'small ' + (r.err ? 'hl-bad' : 'muted'); };
          inp.oninput = inp.onchange = chk;
          EspHost.suggest(inp, o.t === 'button');
          row.append(inp, st); chk(); el.appendChild(row); continue;
        }
        inp.onchange = () => set(inp.value);
      } else if (kind === 'area') { inp = document.createElement('textarea'); inp.rows = 2; inp.value = o[k]; inp.setAttribute('translate', 'no'); inp.oninput = () => set(inp.value); }
      else if (kind === 'chk') { inp = document.createElement('input'); inp.type = 'checkbox'; inp.checked = !!o[k]; inp.onchange = () => set(inp.checked); }
      else if (kind === 'col' || kind === 'col0') {
        inp = document.createElement('span');
        const c = document.createElement('input'), n = document.createElement('input');
        c.type = 'color'; c.value = /^#[0-9a-f]{6}$/i.test(o[k]) ? o[k] : '#ffffff'; c.oninput = () => { n.checked = false; set(c.value); };
        inp.append(c);
        if (kind === 'col0') { n.type = 'checkbox'; n.checked = o[k] === 'none'; n.onchange = () => set(n.checked ? 'none' : c.value); const l = document.createElement('label'); l.append(n, ' nessun colore'); inp.append(l); }
      } else if (kind === 'sel' || kind === 'pg') {
        inp = document.createElement('select');
        const list = kind === 'pg' ? doc.pages.map(p => [p.id, p.name]) : opts;
        inp.innerHTML = list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
        if (kind === 'pg') inp.setAttribute('translate', 'no');
        inp.value = o[k];
        inp.onchange = () => { set(typeof opts?.[0]?.[0] === 'number' ? +inp.value : inp.value); if (f === 'act') props(); };
      } else if (kind === 'img') {
        inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
        inp.onchange = () => { const file = inp.files[0]; if (file) loadImg(file, o); };
      }
      row.appendChild(inp);
      el.appendChild(row);
    }
  }
  // values of a lamp (colour) or of a text (text and colour), blinking or not
  function states(row, o) {
    const txt = o.t === 'text';
    row.innerHTML = `<label>${txt ? 'Testi per valore' : 'Colori per valore'}</label><table class="hl-st"><tbody></tbody></table><button>＋ Valore</button>`;
    const tb = row.querySelector('tbody');
    (o.states || []).forEach((s, i) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td><input type="number" class="hl-n" title="Valore"></td>${txt ? '<td><input class="hl-t" translate="no" title="Testo"></td>' : ''}
        <td><input type="color" title="Colore"></td><td><label title="Lampeggia"><input type="checkbox"> ⚡</label></td><td><button title="Elimina">✕</button></td>`;
      const [n, ...rest] = tr.querySelectorAll('input'), t = txt ? rest.shift() : null, [c, b] = rest;
      n.value = s.v; n.onchange = () => { s.v = parseFloat(n.value) || 0; changed(); };
      if (t) { t.value = s.text; t.oninput = () => { s.text = t.value; changed(); }; }
      const ck = txt ? 'color' : 'fill';
      c.value = /^#[0-9a-f]{6}$/i.test(s[ck]) ? s[ck] : '#000000'; c.oninput = () => { s[ck] = c.value; changed(); };
      b.checked = !!s.blink; b.onchange = () => { s.blink = b.checked; changed(); };
      tr.querySelector('button').onclick = () => { o.states.splice(i, 1); changed(); props(); };
      tb.appendChild(tr);
    });
    row.lastElementChild.onclick = () => {
      const v = (o.states || []).reduce((m, s) => Math.max(m, Number(s.v) + 1), 0);
      (o.states = o.states || []).push(txt ? { v, text: 'Testo ' + v, color: o.color } : { v, fill: '#2e7d32' });
      changed(); props();
    };
  }
  // image: scaled down to the screen, kept as PNG in the pages
  function loadImg(file, o) {
    const im = new Image(), s = screen();
    im.onload = () => {
      const k = Math.min(1, s.W / im.width, s.H / im.height), w = Math.max(1, Math.round(im.width * k)), h = Math.max(1, Math.round(im.height * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(im, 0, 0, w, h);
      o.src = c.toDataURL('image/png'); o.w = w; o.h = h;
      URL.revokeObjectURL(im.src); changed(); props();
    };
    im.onerror = () => msg(file.name + ': immagine non letta', 'bad');
    im.src = URL.createObjectURL(file);
  }

  // ---------- compile and send ----------
  const hex8 = n => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
  async function compile() {
    const s = screen();
    msg('compilazione delle pagine in corso');
    const prog = await EspHost.progCrc();
    if (typeof prog !== 'number') { msg(`il programma non si compila (${prog.err}): correggilo prima, le pagine si legano al suo CRC`, 'hl-bad'); return null; }
    const t0 = performance.now();
    let r;
    try { r = await L.compile(doc, L.browserEnv(Object.assign({ prog, resolve: (t, w) => EspHost.resolve(t, w) }, s))); }
    catch (e) { msg('compilazione non riuscita: ' + e.message, 'hl-bad'); return null; }
    if (r.errors.length) {
      msg(r.errors.map(e => `${e.page}${e.obj ? ' · ' + e.obj : ''}: ${e.msg}`).join(' — '), 'hl-bad');
      const p = doc.pages.findIndex(x => x.name === r.errors[0].page);
      if (p >= 0 && p !== pi) { pi = p; sel = null; pages(); props(); draw(); }
      return null;
    }
    const plc = EspHost.plcCrc();
    msg(`hmilite.bin ${(r.size / 1024).toFixed(1)} KB · ${r.pages} pagine · ${r.parts} parti · ${((performance.now() - t0) / 1000).toFixed(1)} s · programma ${hex8(prog)}` +
        (plc !== null && plc !== prog ? ' · sul PLC c\'è un altro programma: fai il Download, altrimenti le pagine non partono' : ''), plc !== null && plc !== prog ? 'hl-warn' : 'muted');
    return r.bin;
  }
  // the touch is calibrated only when asked (Denys 21-12-2026): the PLC shows the crosses, nothing else changes
  async function calibrate() {
    try {
      const r = await fetch('/api/plc/hmilite/calibrate', { method: 'POST', headers: { 'X-Mia': '1' } });
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch (e) {} throw new Error(j.msg || j.error || 'HTTP ' + r.status); }
      msg('taratura avviata: tocca il centro delle tre croci sullo schermo del PLC', 'hl-ok');
    } catch (e) { msg('taratura non avviata: ' + e.message, 'hl-bad'); }
  }
  async function send() {
    const bin = await compile();
    if (!bin) return;
    try {
      // over USB only a FormData goes as an upload in pieces (usb.js bodyBytes); a plain Blob would arrive as a normal
      // request and the PLC would answer «nessun dato ricevuto». Network and MiaConfig offline: the bare file
      let body = new Blob([bin], { type: 'application/octet-stream' });
      if (window.EspUsb && EspUsb.on()) { const fd = new FormData(); fd.append('f', body, 'hmilite.bin'); body = fd; }
      const r = await fetch('/api/plc/hmilite', { method: 'PUT', headers: { 'X-Mia': '1' }, body });
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch (e) {} throw new Error(j.msg || j.error || 'HTTP ' + r.status); }
      let also = '';
      if (window.PLC_OFFLINE && window.EspUsb && EspUsb.on()) {   // MiaConfig configuration + USB: also hmilite.bin there
        const o = await fetch('/offline/hmilite', { method: 'PUT', body: new Blob([bin], { type: 'application/octet-stream' }) });
        also = o.ok ? ' e nella configurazione' : ' (nella configurazione no: ' + await o.text() + ')';
      }
      msg(`pagine caricate sul PLC${also} (${(bin.length / 1024).toFixed(1)} KB)`, also.startsWith(' (') ? 'hl-warn' : 'hl-ok');
    } catch (e) { msg('pagine non caricate: ' + e.message, 'hl-bad'); }
  }

  // ---------- entry in «Moduli» ----------
  function show(on) { const b = $('mod-hmilite'); if (b) b.classList.toggle('hidden', !on); }
  async function detect() {
    const O = window.PLC_OFFLINE;
    if (O) { cfg = O.hmilite || null; show(!!cfg); return; }
    try {                                          // only a firmware with the module has the route: 404 = no HMI lite
      const r = await fetch('/api/plc/hmilite/info');
      if (r.status === 404) { show(false); return; }
      if (r.ok) { const j = await r.json(); cfg = { w: j.w, h: j.h, rot: (j.rot & 3) * 90, color: j.color }; show(true); return; }
    } catch (e) {}
    show(true);                                    // PLC not reachable: offered, screen chosen in the panel
  }
  function init() { const b = $('mod-hmilite'); if (b) b.onclick = open; detect(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.EspHmiLite = {
    doc: () => { ensure(); return doc.pages.some(p => p.objs.length) || doc.pages.length > 1 ? doc : null; },
    load(d) {
      doc = d && Array.isArray(d.pages) && d.pages.length ? d : null;
      if (doc) { doc.uid = uid(); doc.scr = doc.scr || { rot: 1, color: 8 }; changed(); }
      ensure(); pi = 0; sel = null;
      if ($('hl-modal') && !$('hl-modal').classList.contains('hidden')) open();
    },
  };
})();
