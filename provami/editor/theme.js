// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// ============================================================
//  EspPlc — theme.js
//  Tema chiaro / scuro e colori scelti in Grafica → Colori. Si carica in <head> (editor e Diagnostica),
//  prima che la pagina si disegni. Un cambio in una finestra vale subito anche nelle altre.
// ============================================================
// revisione 12-11: qui anche i due script che stavano dentro index.html e diag.html (in un file .js la pagina funziona
// con «Content-Security-Policy: script-src 'self'», che non fa partire gli script scritti nella pagina). Stesso momento:
// questo file è il primo script di <head> nelle due pagine.
(function () {
  // diag.html (<html data-page="diag">): la Diagnostica è dentro l'editor, questo indirizzo apre l'editor con la Diagnostica aperta
  if (document.documentElement.getAttribute("data-page") === "diag") {
    location.replace("index.html" + (location.search ? location.search + "&diag" : "?diag") + location.hash);
    return;
  }
  // L'editor non si apre mai dentro la finestra della Diagnostica (un link rimasto in una pagina vecchia
  // ne apriva uno, poi un altro dentro quello): chiede all'editor di sopra di chiudere la finestra e si ferma.
  var p = window.parent; if (p === window) return; var ed = false;
  try { ed = !!p.document.getElementById("btn-diag"); } catch (e) { ed = true; }
  if (!ed) return; try { window.stop(); } catch (e) {}
  p.postMessage({ espplc: "close" }, "*");
})();
(function () {
  "use strict";
  var KEY = "espplc.view.current";
  var COLORS = { liveOn: "--live-on", wire: "--wire", editing: "--editing", ladSym: "--lad-sym", ladAddr: "--lad-addr", ladOp: "--lad-op", ladCom: "--lad-com", symDb: "--sym-db", symDot: "--sym-dot" };
  function apply(p) {
    var r = document.documentElement;
    p = p || {};
    r.setAttribute("data-theme", p.theme === "light" ? "light" : "dark");
    for (var k in COLORS) {
      if (/^#[0-9a-f]{6}$/i.test(p[k] || "")) r.style.setProperty(COLORS[k], p[k]);
      else r.style.removeProperty(COLORS[k]);
    }
  }
  var cur = {};
  try { cur = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { cur = {}; }
  apply(cur);
  window.addEventListener("storage", function (e) {
    if (e.key !== KEY) return;
    try { apply(JSON.parse(e.newValue || "{}")); } catch (x) { /* valore non valido: resta il tema di prima */ }
  });
  window.EspTheme = { apply: apply };
})();
