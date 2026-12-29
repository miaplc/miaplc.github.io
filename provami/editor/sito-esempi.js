// ============================================================
//  MIAplc — sito-esempi.js  (SOLO per la copia dell'editor sul sito, provami/editor/)
//  «📂 Apri» mostra un menu: gli esempi del sito si aprono direttamente nell'editor,
//  «Dal computer…» apre il file come sempre.
//  ?esempio=<nome> nell'indirizzo apre subito quell'esempio (link dalla pagina Esempi).
//  ?esempio=<nome>&avvia fa anche Download, Run, accende l'ingresso I0 e va Online (pulsante «Provami» del sito):
//  solo se il PLC simulato è vuoto o ha già quell'esempio, così il programma di chi è già stato qui resta com'è.
//  Il progetto passa dall'input #file-open dell'editor: stesso caricamento di un file scelto a mano.
// ============================================================
(function () {
  "use strict";
  const BASE = "../../esempi/";
  const EX = {
    it: [["marcia-arresto", "Marcia e arresto motore"], ["semaforo", "Semaforo"], ["canzoncina", "La canzoncina dei relè"], ["carol-of-the-bells-it", "Carol of the Bells (buzzer e LED)"]],
    en: [["motor-start-stop", "Motor start / stop"], ["traffic-light", "Traffic light"], ["canzoncina", "The relay song (Italian comments)"], ["carol-of-the-bells", "Carol of the Bells (buzzer and LED)"]],
  };
  const T = {
    it: { title: "Esempi del sito", pc: "📁 Dal computer…", err: "Esempio non trovato: ",
          file: "Pagina aperta da file: il browser non lascia leggere gli esempi. Aprila da un server web (http)." },
    en: { title: "Website examples", pc: "📁 From your computer…", err: "Example not found: ",
          file: "Page opened from a file: the browser does not let it read the examples. Open it from a web server (http)." },
  };
  const lang = () => { try { return localStorage.getItem("espplc.lang") === "en" ? "en" : "it"; } catch (e) { return "it"; } };

  // a file can hold the project inside «project» (mia-program) or be the project itself (mia-ir, as «canzoncina»)
  const projectOf = txt => { const d = JSON.parse(txt); return d.project || d; };
  async function openExample(name) {
    const input = document.getElementById("file-open");
    if (!input) return;
    try {
      const r = await fetch(BASE + encodeURIComponent(name) + ".miaplc", { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      const blob = await r.blob();
      // the simulated PLC takes the board of the example (its points, buzzer and LED), or its test board again
      if (window.__mockPlc && window.__mockPlc.setBoard) window.__mockPlc.setBoard((projectOf(await blob.text()).modules || []).find(m => m.type === "io") || null);
      const file = new File([blob], name + ".miaplc", { type: "application/json" });
      // Straight to the editor (21-12-2026): putting a made-up file in the <input type=file> is hooked by the security
      // extensions of some company PCs («Processing…» that never ends). The input stays only for older editors.
      if (window.EspOpenFile) await window.EspOpenFile(file);
      else {
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      try { const p = projectOf(await blob.text()); return { uid: p.uid, name: p.name }; } catch (e) { return null; }
    } catch (e) { alertBox(location.protocol === "file:" ? T[lang()].file : T[lang()].err + name + " (" + (e && e.message || e) + ")"); return null; }
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function until(fn, ms) {
    const t = Date.now();
    while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(150); }
    return false;
  }
  const el = id => document.getElementById(id);
  const shown = id => !!el(id) && !el(id).classList.contains("hidden");
  const click = id => { const e = el(id); if (e && !e.disabled) { e.click(); return true; } return false; };
  const api = async url => (await fetch(url)).json();
  async function autoStart(ex) {
    if (!ex || !ex.uid) return;
    // l'esempio è nell'editor? Se compare una domanda (progetto non salvato) decide la persona: qui ci si ferma
    const loaded = await until(() => shown("confirm-modal") || (el("proj-name") && el("proj-name").textContent.trim() === ex.name), 6000);
    if (!loaded || shown("confirm-modal")) return;
    // PLC simulato non vuoto: si va avanti solo se dentro c'è questo esempio (il programma di chi è già stato qui non si tocca).
    // Si riconosce dall'ID del progetto (/api/plc/ident) o, col simulatore che non lo dà, dal CRC ricordato all'ultimo avvio da qui.
    const KEY = "miaplc.sito.avvia";
    let st; try { st = await api("/api/plc/status"); } catch (e) { return; }
    if (st.state !== "no_program") {
      let same = false;
      try { const id = await api("/api/plc/ident"); if (id.known) same = id.uid === ex.uid; else throw 0; }
      catch (e) { try { same = st.crc32 !== undefined && localStorage.getItem(KEY) === ex.uid + ":" + st.crc32; } catch (e2) {} }
      // another example started from here and not changed since: it can be replaced too
      if (!same) try { same = st.crc32 !== undefined && String(localStorage.getItem(KEY)).endsWith(":" + st.crc32); } catch (e) {}
      if (!same) return;
    }
    if (!click("btn-download")) return;
    // Le finestre del Download si confermano da sole: la scelta «Download», l'avanzamento («Chiudi») e alla fine «RUN»
    const running = async () => (await api("/api/plc/status")).state === "running";
    const t0 = Date.now(); let quiet = 0;
    while (Date.now() - t0 < 30000) {
      if (shown("confirm-modal")) { click("confirm-ok"); quiet = 0; }
      else if (shown("dl-modal")) { if (!el("dl-close").disabled) click("dl-close"); quiet = 0; }
      else if (++quiet > 8) { try { if (await running()) break; } catch (e) {} if (quiet > 20) break; }
      await sleep(200);
    }
    try { if (!(await running())) { click("btn-run"); await until(running, 5000); } } catch (e) {}
    try { const s2 = await api("/api/plc/status"); if (s2.crc32 !== undefined) localStorage.setItem(KEY, ex.uid + ":" + s2.crc32); } catch (e) {}
    if (window.__mockPlc) window.__mockPlc.setInput(0, true);
    // Online: l'editor lo concede quando ha letto dal PLC il programma nuovo; si riprova per qualche secondo
    await until(async () => { if (el("btn-online").classList.contains("online-active")) return true; click("btn-online"); await sleep(700); return false; }, 10000);
  }

  function alertBox(txt) {
    const d = document.createElement("div");
    d.textContent = txt;
    d.style.cssText = "position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:99999;background:#3b1220;color:#fecaca;" +
      "border:1px solid #f87171;border-radius:8px;padding:10px 16px;font:14px system-ui,sans-serif";
    document.body.appendChild(d); setTimeout(() => d.remove(), 4000);
  }

  let menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function showMenu(anchor) {
    closeMenu();
    const L = lang(), r = anchor.getBoundingClientRect();
    menu = document.createElement("div");
    menu.className = "sito-esempi-menu";
    menu.style.cssText = `position:fixed;left:${r.left}px;top:${r.bottom + 6}px;z-index:99999;min-width:260px;background:#13203a;` +
      "border:1px solid #2b4470;border-radius:10px;box-shadow:0 14px 40px rgba(0,0,0,.55);padding:6px;font:14px system-ui,sans-serif;color:#dbe7ff";
    const head = document.createElement("div");
    head.textContent = T[L].title;
    head.style.cssText = "padding:6px 10px 4px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8ea3c8";
    menu.appendChild(head);
    const item = (label, fn, sep) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label;
      b.style.cssText = "display:block;width:100%;text-align:left;background:none;border:0;color:inherit;padding:8px 10px;border-radius:6px;cursor:pointer;font:inherit" +
        (sep ? ";border-top:1px solid #2b4470;border-radius:0 0 6px 6px;margin-top:4px" : "");
      b.onmouseenter = () => b.style.background = "#1d3566"; b.onmouseleave = () => b.style.background = "none";
      b.onclick = e => { e.stopPropagation(); closeMenu(); fn(); };
      menu.appendChild(b);
    };
    EX[L].forEach(([n, t]) => item("🧪 " + t, () => openExample(n)));
    item(T[L].pc, () => document.getElementById("file-open").click(), true);
    document.body.appendChild(menu);
  }

  function hook() {
    const label = document.querySelector('label[for="file-open"]');
    if (!label) return;
    label.addEventListener("click", e => {
      if (e.target && e.target.id === "file-open") return;      // click dato da «Dal computer…»
      e.preventDefault(); e.stopPropagation();
      menu ? closeMenu() : showMenu(label);
    }, true);
    document.addEventListener("click", e => { if (menu && !menu.contains(e.target)) closeMenu(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
    const par = new URLSearchParams(location.search), q = par.get("esempio");
    if (q && /^[a-z0-9-]+$/.test(q)) setTimeout(async () => { const ex = await openExample(q); if (par.has("avvia")) autoStart(ex); }, 1200);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hook); else hook();
})();

// ── Tablet e schermi stretti (solo sito) ─────────────────────────────
//  - la barra in alto va a capo: senza, la pagina diventa più larga dello schermo e il riquadro
//    MOCK PLC (position:fixed) finisce fuori vista;
//  - su schermi touch ingressi, uscite e pulsanti del MOCK PLC più grandi, da toccare col dito;
//  - il riquadro sta sempre sopra la barra in basso (Compile … Run/Stop), anche quando va su più righe.
(function () {
  "use strict";
  const css = document.createElement("style");
  css.textContent =
    "header .badges{flex-wrap:wrap}" +
    ".sito-touch .mockp{width:300px;font-size:14px}" +
    ".sito-touch .mockp-hd{padding:10px 12px}" +
    ".sito-touch .mockp-bit{min-width:42px;padding:9px 6px;font-size:14px;touch-action:manipulation}" +
    ".sito-touch .mockp-row{gap:6px}.sito-touch .mockp-row>span.l{width:60px;font-size:13px}" +
    ".sito-touch .mockp-btns button{font-size:14px;padding:8px 11px;touch-action:manipulation}" +
    ".sito-touch .mockp select{font-size:14px;padding:6px}" +
    ".sito-touch .mockp-log{display:none}";
  document.head.appendChild(css);
  const touch = (navigator.maxTouchPoints || 0) > 0 || matchMedia("(pointer:coarse)").matches;
  if (touch) document.documentElement.classList.add("sito-touch");
  function place() {
    const p = document.querySelector(".mockp"), f = document.querySelector("footer");
    if (p && f) p.style.bottom = (Math.round(f.getBoundingClientRect().height) + 8) + "px";
  }
  window.addEventListener("resize", place);
  new MutationObserver(place).observe(document.body, { childList: true });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(place);
    const watch = () => { const f = document.querySelector("footer"); if (f) ro.observe(f); else setTimeout(watch, 300); };
    watch();
  }
  setTimeout(place, 500);
})();
