// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// L18 (17-11-2026): i nostri formati di file. Il tipo di un file si legge dal campo «format» (o dalla testata del
// pacchetto), mai dall'estensione. I nomi di prima (espplc-…, esphmi-…, pacchetti ESPPLCPK/ESPHMIPK) non si aprono
// più: non c'è ancora una release (Denys 16-11-2026). Stessa tabella in MiaConfig (miaconfig/formati.py) e
// nell'editor del pannello (MiaHmi-idf/main/www/editor.html).
(function () {
  "use strict";
  const PACK = "MIA-PACK", OLD_PACK = ["ESPPLCPK", "ESPHMIPK"];
  const COSA = {
    "mia-plant": "una configurazione di impianto", "mia-dev": "l'hardware di un dispositivo",
    "mia-program": "un programma del PLC", "mia-hmi": "un progetto del pannello HMI",
    "mia-fw-plc": "il firmware di un PLC", "mia-fw-io": "il firmware di un modulo I/O", "mia-fw-hmi": "il firmware di un pannello HMI",
    "mia-backup-plc": "il backup di un PLC", "mia-backup-io": "il backup di un modulo I/O",
    "mia-board": "una scheda pronta", "mia-board-io": "il file della scheda per il PLC", "mia-settings": "le impostazioni di un PLC",
    "mia-symbols": "una tabella dei simboli", "mia-keys": "un file chiavi dei moduli", "mia-ir": "un programma del PLC",
    "mia-block": "una FC o FB",
  };
  const VECCHIO = "file di un progetto vecchio: non si apre più, va rifatto con questa versione";
  const vecchio = f => typeof f === "string" && /^esp(plc|hmi)/.test(f);
  // null se fmt è fra quelli che servono (nome o elenco), altrimenti il messaggio per l'utente
  function perche(fmt, serve) {
    const s = [].concat(serve);
    if (s.includes(fmt)) return null;
    if (vecchio(fmt)) return VECCHIO;
    if (COSA[fmt]) return "questo è " + COSA[fmt] + ", non " + COSA[s[0]];
    return "non è " + COSA[s[0]] + (typeof fmt === "string" && fmt ? " (formato «" + fmt + "»)" : "");
  }
  // testata di un pacchetto o di un backup (Uint8Array) → { head, base }; errore col messaggio giusto
  function pacchetto(u8, serve) {
    const mg = u8.length >= 12 ? new TextDecoder().decode(u8.subarray(0, 8)) : "";
    if (OLD_PACK.includes(mg)) throw new Error(VECCHIO);
    if (mg !== PACK) throw new Error("non è " + COSA[[].concat(serve)[0]]);
    const hl = u8[8] | (u8[9] << 8) | (u8[10] << 16) | (u8[11] << 24);
    const head = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + hl)));
    const why = perche(head.format, serve);
    if (why) throw new Error(why);
    return { head, base: 12 + hl };
  }
  const nomeVecchio = n => /\.(hwplc|espplc|espplc\.json|bkesplc|esphmi|miahw|miaplc\.fw|miahmi\.fw|miaplc\.bkp|miaulink\.bkp)$/i.test(n || "");
  window.MiaFormati = { PACK, COSA, VECCHIO, vecchio, perche, pacchetto, nomeVecchio };
})();
