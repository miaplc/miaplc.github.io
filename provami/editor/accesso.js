// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// ============================================================
//  accesso.js: accesso al PLC dalla rete (progetto-sicurezza.md, 08-11-2026)
//  - login a sfida: la password non viaggia mai (V = PBKDF2 nel browser, la scheda manda sale e ns);
//  - ogni richiesta /api/ firmata: X-Sess, X-Seq, X-Sig = HMAC(K, metodo\ntarget\nseq\nhex(SHA256(corpo)))[0..16];
//  - sessione per scheda del browser (sessionStorage); da MiaConfig arriva nell'indirizzo dopo «#»;
//  - sessione scaduta: finestra di accesso sopra la pagina, la richiesta si rimanda (niente si perde);
//  - scheda nuova: password di recupero (da MiaConfig) e nuova password di amministratore.
//  In USB (usb.js, caricato dopo) niente firma: accesso fisico (Denys 08-11-2026).
//  Stesso protocollo nel firmware: MiaPlc-idf components/uplc_system/src/plc_auth*, MiaHmi-idf main/hmi_auth.cpp.
//  Stesso file nell'editor del PLC (MiaPlc/gui) e nelle pagine del pannello (MiaHmi-idf/main/www).
// ============================================================
(function () {
  'use strict';
  const C = window.MiaCrypto;
  const realFetch = window.fetch.bind(window);
  // solo la pagina servita dal PLC (o il server di prova verso un PLC vero): col simulatore e da file niente firma
  // (pannello: non l'editor fuori linea di MiaConfig né quello salvato sul PC)
  const attivo = /^https?:$/.test(location.protocol) && !window.__mockPlc && !window.HMI_OFFLINE && !window.HMI_PC;
  const LIBERI = new Set(['/api/auth/sfida', '/api/auth/login', '/api/info', '/api/fw/gui']);
  // firmate: le API e i file dei dati (pannello: microSD e chiavetta; PLC: il progetto)
  const FIRMATI = /^\/(api\/|sd\/|usbf|plc\/project\.miadev\.gz$)/;
  const SS = 'miaplc.sess';
  const GIRI = 200000;
  // giri accettati dalla sfida: chi si finge la scheda non deve far calcolare V con pochi giri (password indovinabile
  // da chi guarda) né con troppi (browser fermo). La chiave d'accesso è casuale a 256 bit: le bastano meno giri
  const giriOk = (utente, g) => Number.isInteger(g) && g <= 10000000 && g >= (utente === 'chiave' ? 1000 : 100000);
  const COMUNI = ['password', 'passw0rd', 'admin', 'administrator', 'miaplc', 'espplc', 'uplc', 'qwerty', 'azerty', 'letmein',
    'welcome', 'benvenuto', 'iloveyou', 'monkey', 'dragon', 'master', 'sunshine', 'princess', 'football', 'baseball',
    'abc123', '123456', '12345678', '123456789', '1234567890', '111111', '000000', 'changeme', 'default', 'root', 'toor',
    'test', 'prova', 'ciao', 'amore', 'juventus', 'inter', 'milan', 'napoli', 'roma', 'italia', 'plc', 'siemens', 'esp32'];

  // ── sessione ──
  let S = null;                                        // { sess, k (Uint8Array), seq, ruolo }
  function leggi() {
    try { const o = JSON.parse(sessionStorage.getItem(SS) || 'null'); if (o && o.sess && o.k) return { sess: o.sess, k: C.daHex(o.k), seq: o.seq | 0, ruolo: o.ruolo }; } catch (e) {}
    return null;
  }
  function salva() {
    try { if (S) sessionStorage.setItem(SS, JSON.stringify({ sess: S.sess, k: C.hex(S.k), seq: S.seq, ruolo: S.ruolo })); else sessionStorage.removeItem(SS); } catch (e) {}
  }
  S = leggi();
  // aperta da MiaConfig: #sess=…&k=…&seq=… (MiaConfig ha fatto il login con la chiave d'accesso)
  (function () {
    const h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    if (h.get('sess') && /^[0-9a-f]{64}$/.test(h.get('k') || '')) {
      S = { sess: h.get('sess'), k: C.daHex(h.get('k')), seq: parseInt(h.get('seq') || '0', 10) || 0, ruolo: h.get('ruolo') || 'chiave' };
      salva();
      h.delete('sess'); h.delete('k'); h.delete('seq'); h.delete('ruolo');
      const resto = h.toString();
      history.replaceState(null, '', location.pathname + location.search + (resto ? '#' + resto : ''));
    }
  })();

  // ── corpo della richiesta come byte (la firma copre quello che parte davvero) ──
  async function corpo(b, hd) {
    if (b == null) return new Uint8Array(0);
    if (typeof b === 'string') return C.bytes(b);
    if (typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) {
      if (!hd.has('Content-Type')) hd.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
      return C.bytes(b.toString());
    }
    if (typeof FormData !== 'undefined' && b instanceof FormData) {   // multipart fatto qui: il browser sceglierebbe il suo separatore
      const bd = '----MiaPlc' + C.hex(C.casuali(12));
      const parti = [];
      for (const [nome, v] of b) {
        if (v instanceof Blob) {
          parti.push(C.bytes(`--${bd}\r\nContent-Disposition: form-data; name="${nome}"; filename="${v.name || 'blob'}"\r\nContent-Type: ${v.type || 'application/octet-stream'}\r\n\r\n`));
          parti.push(new Uint8Array(await v.arrayBuffer()));
          parti.push(C.bytes('\r\n'));
        } else parti.push(C.bytes(`--${bd}\r\nContent-Disposition: form-data; name="${nome}"\r\n\r\n${v}\r\n`));
      }
      parti.push(C.bytes(`--${bd}--\r\n`));
      hd.set('Content-Type', 'multipart/form-data; boundary=' + bd);
      return C.unisci(...parti);
    }
    if (b instanceof Blob) { if (b.type && !hd.has('Content-Type')) hd.set('Content-Type', b.type); return new Uint8Array(await b.arrayBuffer()); }
    return C.bytes(b);
  }
  function firma(metodo, target, seq, hb) {
    const m = `${metodo}\n${target}\n${seq}\n${hb}`;
    return C.hex(C.hmac(S.k, m).subarray(0, 16));
  }
  // senza firma: i percorsi liberi; da /api/fw/gui solo i file dell'editor («?name=<file>»): i dati del PLC (?data=1) e il
  // progetto sono firmati (revisione 09-11)
  function libero(u) {
    if (!LIBERI.has(u.pathname)) return false;
    return u.pathname !== '/api/fw/gui' || /^\?name=(?!project\.mia|sbom\.json)[A-Za-z0-9._-]+$/.test(u.search);   // L57: lo SBOM firmato
  }
  // → null se la richiesta non va firmata (altro sito, non API, percorso libero), altrimenti { url, body, headers }
  async function prepara(metodo, url, body, headers) {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin || !FIRMATI.test(u.pathname) || libero(u)) return null;
    if (!S) await entra();
    const hd = new Headers(headers || {});
    const b = await corpo(body, hd);
    S.seq++;
    salva();
    hd.set('X-Sess', S.sess);
    hd.set('X-Seq', String(S.seq));
    const hb = C.hex(C.sha256(b));                     // X-Body: la scheda controlla la firma prima di leggere il corpo
    hd.set('X-Sig', firma(metodo, u.pathname + u.search, S.seq, hb));
    hd.set('X-Body', hb);
    return { url: u.pathname + u.search, body: b.length || metodo !== 'GET' ? b : undefined, headers: hd };
  }
  async function errDi(r) { try { return (await r.clone().json()).err || ''; } catch (e) { return ''; } }

  if (attivo) window.fetch = async function (input, init) {
    init = init || {};
    if (typeof input !== 'string' && !(input instanceof URL)) return realFetch(input, init);
    const metodo = String(init.method || 'GET').toUpperCase();
    let p = await prepara(metodo, String(input), init.body, init.headers);
    if (!p) return realFetch(input, init);
    for (let prova = 0; ; prova++) {
      const r = await realFetch(p.url, Object.assign({}, init, { body: p.body, headers: p.headers }));
      if (prova > 1 || (r.status !== 401 && r.status !== 409)) return r;
      const e = await errDi(r);
      if (r.status === 401 && e === 'sessione') { S = null; salva(); }
      else if (!(r.status === 409 && e === 'ripetuta')) return r;
      if (init.signal && init.signal.aborted) return r;
      p = await prepara(metodo, String(input), init.body, init.headers);   // dopo il login, firmata di nuovo
    }
  };

  // ── login a sfida ──
  async function postLibero(path, obj) {
    const r = await realFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    return { status: r.status, j };
  }
  async function login(utente, pw) {
    const a = await postLibero('/api/auth/sfida', { utente });
    if (a.status === 429) throw new Error(`troppi tentativi: riprova tra ${a.j.s} s`);
    if (a.status === 404) throw new Error(utente === 'recupero' ? 'la scheda non ha una password di recupero' : 'password non impostata sulla scheda');
    if (a.status === 403) throw new Error('il recupero si usa solo nei primi 3 minuti dopo l\'accensione');
    if (a.status !== 200) throw new Error('il PLC non risponde (' + a.status + ')');
    if (!giriOk(utente, a.j.giri)) throw new Error('risposta della scheda non valida: password non mandata');
    const v = C.pbkdf2(pw, C.daHex(a.j.sale), a.j.giri, 32);
    const ns = C.daHex(a.j.ns), nc = C.casuali(16);
    const prova = C.hmac(v, C.unisci('login', ns, nc));
    const b = await postLibero('/api/auth/login', { ns: a.j.ns, nc: C.hex(nc), prova: C.hex(prova) });
    if (b.status === 429) throw new Error(`troppi tentativi: riprova tra ${b.j.s} s`);
    if (b.status !== 200) throw new Error('password sbagliata');
    S = { sess: b.j.sess, k: C.hmac(v, C.unisci('sessione', ns, nc)), seq: 0, ruolo: b.j.ruolo };
    salva();
    return S;
  }
  // nuova credenziale (amministratore, chiave, recupero): sale‖giri‖V cifrati con la chiave della sessione
  // vecchia: la password di amministratore di adesso. La scheda cambia l'amministratore solo con la sua prova,
  // HMAC(V di adesso, "cambia"‖dati) (12-11-2026); non serve col recupero
  async function imposta(cosa, pw, giri, vecchia) {
    giri = Math.max(giri || GIRI, cosa === 'chiave' ? 1000 : GIRI);
    const sale = C.casuali(16), v = C.pbkdf2(pw, sale, giri, 32);
    const g = new Uint8Array([giri & 255, (giri >>> 8) & 255, (giri >>> 16) & 255, (giri >>> 24) & 255]);
    const iv = C.casuali(16), kc = C.hmac(S.k, 'cifra').subarray(0, 16);
    const dati = C.aesCtr(kc, iv, C.unisci(sale, g, v));
    const corpo = { cosa, iv: C.hex(iv), dati: C.hex(dati) };
    if (cosa === 'admin' && vecchia) {
      const a = await postLibero('/api/auth/sfida', { utente: 'admin' });
      if (a.status === 429) throw new Error(`troppi tentativi: riprova tra ${a.j.s} s`);
      if (a.status === 200 && !giriOk('admin', a.j.giri)) throw new Error('risposta della scheda non valida: password non mandata');
      if (a.status === 200) corpo.prova = C.hex(C.hmac(C.pbkdf2(vecchia, C.daHex(a.j.sale), a.j.giri, 32), C.unisci('cambia', dati)));
    }
    const r = await window.fetch('/api/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo) });
    if (r.status === 403 && cosa === 'admin' && vecchia) throw new Error('password di adesso sbagliata');
    if (r.status === 429) throw new Error('troppi tentativi: riprova tra poco');
    if (!r.ok) throw new Error('password non cambiata (' + r.status + ')');
  }
  // testo cifrato con la chiave della sessione (password WiFi, 09-11-2026): hex di iv‖dati, AES-128-CTR con
  // HMAC(K, "cifra")[0..16] come il cambio delle password; la scheda lo apre solo con la stessa sessione
  async function cifra(testo) {
    if (!S) await entra();
    const iv = C.casuali(16), kc = C.hmac(S.k, 'cifra').subarray(0, 16);
    return C.hex(iv) + C.hex(C.aesCtr(kc, iv, C.bytes(testo)));
  }
  // byte cifrati con la chiave della sessione (chiave µLink dal foglio, L2): {iv, dati} in hex, stesso AES-CTR di cifra()
  async function cifraByte(dati) {
    if (!S) await entra();
    const iv = C.casuali(16), kc = C.hmac(S.k, 'cifra').subarray(0, 16);
    return { iv: C.hex(iv), dati: C.hex(C.aesCtr(kc, iv, dati)) };
  }
  async function esci() {
    if (!S) return;
    try { await window.fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
    S = null; salva();
  }
  // regola della password (progetto, da /api/info). L10 (16-11): almeno 16 caratteri, senza obbligo di classi (una frase va
  // bene), uguale a MiaConfig e al firmware; una scheda di prima che dice ancora «Aa1!» la fa valere com'è
  function controlla(pw, regola) {
    regola = regola || { min: 16, classi: '' };
    const min = Math.max(8, regola.min || 16), cl = regola.classi != null ? regola.classi : '';
    if (pw.length < min) return `almeno ${min} caratteri`;
    if (cl.includes('A') && !/[A-Z]/.test(pw)) return 'serve una lettera maiuscola';
    if (cl.includes('a') && !/[a-z]/.test(pw)) return 'serve una lettera minuscola';
    if (cl.includes('1') && !/[0-9]/.test(pw)) return 'serve un numero';
    if (cl.includes('!') && !/[^A-Za-z0-9]/.test(pw)) return 'serve un carattere speciale';
    const s = pw.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (COMUNI.some(c => s === c || (c.length >= 5 && s.includes(c)))) return 'password troppo comune';
    if (/^(.)\1+$/.test(pw) || /0123|1234|2345|3456|4567|5678|6789|abcd|qwer/.test(s)) return 'password troppo facile';
    return '';
  }

  // ── finestra di accesso sopra la pagina (programma, tabelle e online restano) ──
  let attesa = null;
  function entra() {
    if (!attesa) attesa = finestra().finally(() => { attesa = null; });
    return attesa;
  }
  async function info() { try { const r = await realFetch('/api/info', { cache: 'no-store' }); return r.ok ? await r.json() : {}; } catch (e) { return {}; } }
  function finestra() {
    return new Promise(fatto => {
      const st = document.createElement('style');
      st.textContent = `#acc-fin{position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center}
#acc-fin .box{background:var(--panel,#1d2330);color:var(--fg,#d6dbe6);border:1px solid var(--border,#2a3145);border-radius:8px;padding:18px 20px;width:min(360px,92vw);font:14px system-ui,sans-serif}
#acc-fin h3{margin:0 0 10px;font-size:16px}#acc-fin label{display:block;margin:8px 0 3px;color:var(--muted,#8a93a6);font-size:12px}
#acc-fin input[type=password]{width:100%;box-sizing:border-box;padding:7px;background:var(--bg,#14181f);color:inherit;border:1px solid var(--border,#2a3145);border-radius:5px}
#acc-fin .riga{display:flex;gap:8px;align-items:center;margin-top:12px}#acc-fin button{padding:7px 14px;border-radius:5px;border:1px solid var(--border,#2a3145);background:var(--accent,#4dd2ff);color:#06202b;font-weight:600;cursor:pointer}
#acc-fin .occhio{display:flex;gap:6px;align-items:center;margin:8px 0 0;color:var(--muted,#8a93a6);font-size:12px}
#acc-fin .msg{min-height:18px;margin-top:8px;font-size:12px;color:var(--bad,#f87171)}#acc-fin .nota{font-size:12px;color:var(--muted,#8a93a6);margin:0 0 6px}`;
      const f = document.createElement('div');
      f.id = 'acc-fin';
      f.innerHTML = `<form class="box" autocomplete="off"><h3 id="acc-tit">Accesso</h3><p class="nota" id="acc-nota"></p>
<div id="acc-p1"><label for="acc-pw" id="acc-l1">Password</label><input type="password" id="acc-pw" autocomplete="current-password"></div>
<div id="acc-rec" style="display:none"><label><input type="checkbox" id="acc-usa-rec"> Password di recupero (primi 3 minuti dopo l'accensione)</label></div>
<div id="acc-p2" style="display:none"><label for="acc-n1">Nuova password di amministratore</label><input type="password" id="acc-n1" autocomplete="new-password">
<label for="acc-n2">Ripeti la nuova password</label><input type="password" id="acc-n2" autocomplete="new-password"></div>
<label class="occhio"><input type="checkbox" id="acc-occhio"> 👁 Mostra la password</label>
<div class="msg" id="acc-msg"></div><div class="riga"><button type="submit" id="acc-ok">Entra</button></div></form>`;
      document.head.appendChild(st);
      document.body.appendChild(f);
      const $ = id => f.querySelector('#' + id);
      let inf = {}, nuova = false;
      occhio($('acc-occhio'), f);
      const modo = () => {
        nuova = !inf.configurata || ($('acc-usa-rec').checked && inf.recupero);
        $('acc-l1').textContent = nuova ? 'Password di recupero (da MiaConfig)' : 'Password';
        $('acc-p2').style.display = nuova ? '' : 'none';
        $('acc-rec').style.display = inf.configurata && inf.recupero ? '' : 'none';
        $('acc-nota').textContent = !inf.configurata ? 'Scheda nuova: entra con la password di recupero e scegli la password di amministratore.' : '';
        $('acc-ok').textContent = nuova ? 'Imposta ed entra' : 'Entra';
      };
      info().then(i => { inf = i; $('acc-tit').textContent = i.tipo === 'pannello' ? 'Accesso al pannello' : 'Accesso al PLC'; modo(); $('acc-pw').focus(); });
      $('acc-usa-rec').onchange = modo;
      f.querySelector('form').onsubmit = async ev => {
        ev.preventDefault();
        const msg = $('acc-msg');
        msg.textContent = '';
        const pw = $('acc-pw').value;
        if (!pw) { msg.textContent = 'scrivi la password'; return; }
        let n1 = '';
        if (nuova) {
          n1 = $('acc-n1').value;
          const e = controlla(n1, inf.regola);
          if (e) { msg.textContent = 'Nuova password: ' + e; return; }
          if (n1 !== $('acc-n2').value) { msg.textContent = 'le due password nuove non sono uguali'; return; }
        }
        $('acc-ok').disabled = true;
        msg.style.color = 'var(--muted,#8a93a6)';
        msg.textContent = 'accesso…';
        try {
          if (nuova) {
            await login('recupero', pw);
            await imposta('admin', n1);
            S = null; salva();                         // la sessione di recupero serve solo a questo
            await login('admin', n1);
          } else await login('admin', pw);
          f.remove(); st.remove();
          fatto(S);
        } catch (e) {
          msg.style.color = '';
          msg.textContent = e.message;
          $('acc-ok').disabled = false;
          inf = await info(); modo();
        }
      };
    });
  }

  // XMLHttpRequest con avanzamento (Download, firmware): firma prima di aprire. → { body, headers } oppure null
  async function preparaXhr(metodo, url, body, headers) { return attivo ? prepara(metodo, url, body, headers) : null; }
  // la scheda ha detto «sessione» (scaduta, scheda riavviata): si dimentica e si riprova dopo l'accesso
  function scaduta(dopo) { S = null; salva(); return dopo ? dopo() : null; }

  // «Mostra la password» (L10): la casella fa vedere in chiaro i campi password dentro box finché è spuntata (incolla: Ctrl+V)
  function occhio(casella, box) {
    const campi = [...box.querySelectorAll('input[type=password]')];
    casella.onchange = () => campi.forEach(i => { i.type = casella.checked ? 'text' : 'password'; });
  }
  window.MiaAccesso = { occhio, aperta: () => !!attesa, prepara: preparaXhr, entra, esci, scaduta, imposta, cifra, cifraByte, controlla, login, attivo, attiva: () => !!S, ruolo: () => S && S.ruolo };
})();
