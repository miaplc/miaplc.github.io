// MIAplc — Gallery: scegli un programma e sfoglia le schermate nella lingua della pagina.
// I dati (lingue e file di ogni pacchetto) arrivano da gallery-dati.js, scritto da build.py.
(function () {
  "use strict";
  var el = document.getElementById("gal"), D = window.MIA_GALLERY;
  if (!el || !D || !D.pacchetti) return;
  var root = el.getAttribute("data-root") || "";
  var lang = (document.documentElement.lang || "it").toLowerCase();
  if (D.lingue.indexOf(lang) < 0) lang = D.lingue.indexOf("en") >= 0 ? "en" : D.lingue[0];
  var img = el.querySelector(".gal-img img"), link = el.querySelector(".gal-img"), st = el.querySelector(".gal-st");
  var th = el.querySelector(".gal-th"), tit = el.querySelector(".gal-t"), num = el.querySelector(".gal-n");
  var bott = [].slice.call(el.querySelectorAll(".gal-p")), pk = null, i = 0;
  function trova(id) { for (var k = 0; k < D.pacchetti.length; k++) if (D.pacchetti[k].id === id) return D.pacchetti[k]; return null; }
  function url(p, f) { return root + "gallery/" + lang + "/" + p.id + "/" + f; }
  function mostra(n, daUtente) {
    if (!pk) return;
    var tot = pk.file.length; i = (n % tot + tot) % tot;
    var u = url(pk, pk.file[i]);
    st.classList.add("carica");
    img.onload = function () { st.classList.remove("carica"); };
    img.src = u; link.href = u;
    num.textContent = (i + 1) + " / " + tot;
    [].forEach.call(th.children, function (b, k) { b.classList.toggle("on", k === i); });
    var a = th.children[i];
    if (a && th.scrollTo) th.scrollTo({ left: a.offsetLeft - (th.clientWidth - a.offsetWidth) / 2, behavior: "smooth" });
    new Image().src = url(pk, pk.file[(i + 1) % tot]);            // la prossima è già pronta
    if (daUtente) try { history.replaceState(null, "", "#" + pk.id + "-" + (i + 1)); } catch (e) {}
  }
  function scegli(id, n, daUtente) {
    var p = trova(id); if (!p) return;
    pk = p;
    bott.forEach(function (b) { var on = b.getAttribute("data-p") === id; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); if (on) tit.textContent = b.querySelector("b").textContent; });
    el.classList.toggle("stretta", id === "modules");
    th.innerHTML = "";
    p.file.forEach(function (f, k) {
      var b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-label", (k + 1) + " / " + p.file.length);
      var m = document.createElement("img"); m.loading = "lazy"; m.decoding = "async"; m.alt = ""; m.src = url(p, f);
      b.appendChild(m); b.addEventListener("click", function () { mostra(k, true); }); th.appendChild(b);
    });
    mostra(n || 0, daUtente);
  }
  bott.forEach(function (b) {
    if (!trova(b.getAttribute("data-p"))) { b.hidden = true; return; }
    b.addEventListener("click", function () { scegli(b.getAttribute("data-p"), 0, true); });
  });
  el.querySelector(".gal-prev").addEventListener("click", function () { mostra(i - 1, true); });
  el.querySelector(".gal-next").addEventListener("click", function () { mostra(i + 1, true); });
  document.addEventListener("keydown", function (e) {
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    if (e.key === "ArrowLeft") mostra(i - 1, true); else if (e.key === "ArrowRight") mostra(i + 1, true);
  });
  var x0 = null, y0 = 0;
  st.addEventListener("touchstart", function (e) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  st.addEventListener("touchend", function (e) {
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) mostra(i + (dx < 0 ? 1 : -1), true);
  }, { passive: true });
  var h = /^#([a-z-]+?)(?:-(\d+))?$/.exec(location.hash || ""), primo = null;
  for (var k = 0; k < bott.length && !primo; k++) if (!bott[k].hidden) primo = bott[k].getAttribute("data-p");
  if (h && trova(h[1])) scegli(h[1], h[2] ? +h[2] - 1 : 0, false); else if (primo) scegli(primo, 0, false);
})();
