// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// ============================================================
//  EspPlc — ir.js
//  Formato del programma dell'editor (IR v2) e conversione dal v1.
//
//  PROGETTO (v3)
//  project = { format: "mia-ir", version: 3,
//              uid: "a1b2c3d4e5f60718",            // identità del progetto: nasce con "Nuovo progetto"
//              name: "Nastro linea 2",             // e non cambia più (serve a riconoscerlo sul PLC)
//              blocks: [ Block, ... ] }            // blocks[0] = Main, poi le funzioni
//  Block   = { id: "main"|"startup"|"fc<n>", type: "main"|"startup"|"fc", number: 0|0|n, name,
//              (StartUp, facoltativo, uno solo: gira una volta a ogni passaggio
//               in RUN prima del primo ciclo del Main; può chiamare le FC, non si chiama)
//              segments: [ { id, order, language: "LD", title?, comment?, rungs: [Rung] } ] }   // segment = network
//  (i file v1/v2 senza blocchi diventano il Main)
//  folders = [ { id: "f1", name: "Nastri", parent: null | "f2" } ]   // cartelle dell'albero dei blocchi (solo editor)
//  place   = { "fc3": "f1", "db2": "f1", … }                            // blocco o DB → cartella (assente = sotto «Programma»)
//
//  Rung    = { series: Series, outputs: [Output, ...] }
//            `series` è la parte comune a sinistra. Con una sola uscita tutti
//            i contatti stanno qui. Con più uscite, dal punto di diramazione
//            parte un ramo per ogni uscita (diramazione a T).
//  Output  = { series: Series, coil: { kind: "coil"|"set"|"reset", op: {ns, idx} } }   // foglia
//          | { series: Series, outputs: [Output, ...] }    // l'uscita si dirama ancora (annidata)
//  Series  = { type: "Series", items: [Item, ...] }          // AND in serie; vuota = filo
//  Item    = Contact | Parallel | Timer | Call
//  Call    = { type: "Call", fc: n }                   // chiamata funzione FCn: EN = corrente, ENO = EN
//  (a fine rung, al posto della bobina: coil = { kind: "CALL", fc: n })
//  Contact = { type: "Contact", negated: bool, op: {ns, idx} }
//            ns: I, Q, M (0..1023), T, SM (bit di sistema 0..5), oppure MB/MW/MI/MD/MDI con op.bit (MW3.5)
//  Not     = { type: "Not" }                           // v4.6: inverte la corrente
//  Box     = { type: "Box", box, a, b?, c?, d?, e?, out }   // ingressi secondo il box (LIMIT: a=MN b=IN c=MX;
//            SCALE: a=IN b=IN_MIN c=IN_MAX d=OUT_MIN e=OUT_MAX)
//  bobina: kind "coil" | "ncoil" (negata) | "set" | "reset" | "RET" (senza op: fine condizionata;
//          ret: "eno" = ENO della chiamata uguale alla corrente, "enon" = ENO negato)
//  Parallel= { type: "Parallel", branches: [Series, Series, ...] }   // OR, si richiude
//  Open    = { type: "Open", branch: Series }           // ramo parallelo aperto (solo nell'editor): parte da qui
//            e scende sotto gli elementi dopo; chiuso diventa un Parallel, con una bobina in fondo un'uscita. Compile lo rifiuta
//
//  v4.8 — DB e interfaccia delle FC:
//  dbs     = [ { number, name, retain: bool, fields: [ { name, type, init, comment } ] } ]   // DB globali (8 KB in tutto)
//  Block.iface (solo FC) = { in: [Var], out: [Var], inout: [Var], temp: [Var] },  Var = { name, type, def?, comment? }
//            type: BOOL | BYTE | WORD | INT | DINT | UDINT | REAL.  IN non collegato alla chiamata = def (o 0).
//  operandi: { ns: "DB", db: n, f: "campo" } (campo di un DB), { ns: "L", v: "nome" } (variabile dell'interfaccia)
//  Call    = { type: "Call", fc: n, args?: { nome: operando | { k: costante } } }
//  modules = [ { number: 1, type: "data", tx: [Dato], rx: [Dato], stamp?: ISO della conferma, editing?: true, prev?: {tx, rx} } ]
//            v4.8 esposizione dati, Dato = { name, op, comment? }. In modifica (editing) il Compile si rifiuta.
//            off: true = accesso disattivato (tabella nel programma, il PLC risponde 403), anche per i Dati HMI
//            { number: 2, type: "hmi", rows: [Riga], period?: ms 250..1000 (500), stamp?, editing?, prev?: {rows} }  Dati HMI,
//            Riga = { name, op, w?: scrivibile (solo M e DB), unit?, min?, max?, dec? }; l'indice è la posizione
//            { number: 7, type: "wlink", name: board, pub: [{ db, speed: 1 fast | 2 normal | 3 slow }],
//              sub: [{ from: board, name: DB, db: number of the copy, keep?: [BOOLs that go on by themselves] }], off? }
//            exchange between PLCs (standard-wlink.md, 28-12-2026): the variables are the fields of the DBs themselves
//  texts   = { en: { id: testo } }  testi dell'utente nelle altre lingue (foglio «user» delle lingue); in italiano
//            valgono quelli scritti nel progetto. id: net:<blocco>:<network>:t|c, fc:<n>, sym:<chiave>, db:<n>:<campo>,
//            if:<fc>:<variabile>, exp:<tx|rx>:<nome>, hmi:<indice>:n|u
//  I campi che iniziano con "_" sono solo dell'editor e non vengono salvati.
// ============================================================
(function () {
  "use strict";

  const series   = (items) => ({ type: "Series", items: items || [] });
  const contact  = (ns, idx, negated) => ({ type: "Contact", negated: !!negated, op: { ns, idx } });
  const parallel = (branches) => ({ type: "Parallel", branches });
  const coil     = (kind, ns, idx) => ({ kind, op: { ns, idx } });
  const rung     = (s, outputs) => ({ series: s || series(), outputs: outputs || [] });

  const emptySegments = () => [{ id: 1, order: 0, language: "LD", rungs: [] }];
  const mainBlock = segs => ({ id: "main", type: "main", number: 0, name: "Main", segments: segs || emptySegments() });
  const startupBlock = segs => ({ id: "startup", type: "startup", number: 0, name: "StartUp", segments: segs || emptySegments() });
  const fcBlock = (n, name, segs, iface) => Object.assign({ id: "fc" + n, type: "fc", number: n, name: name || ("FC" + n), segments: segs || emptySegments() },
                                                        iface ? { iface } : {});
  // ── v4.8: tipi, interfaccia delle FC, DB ──
  // v5.2 (P01, Denys 03-11-2026): SINT, USINT, UINT, TIME. Nella VM USINT = BYTE, UINT = WORD, TIME = DINT (ms); SINT ha il suo codice
  // v5.3 (Denys 12-11-2026): DATE = giorni dal 1990-01-01 (UINT), TOD = TIME_OF_DAY, ms da mezzanotte (UDINT), come Siemens
  // v5.3: LINT, ULINT (64 bit; nell'editor esatti fino a ±2^53) e LREAL (double)
  const TYPES = ["BOOL", "SINT", "USINT", "BYTE", "INT", "UINT", "WORD", "DINT", "UDINT", "LINT", "ULINT", "TIME", "DATE", "TOD", "REAL", "LREAL"];
  const TYPE_W = { BOOL: 0, SINT: 1, USINT: 1, BYTE: 1, WORD: 2, UINT: 2, INT: 2, DINT: 4, UDINT: 4, TIME: 4, DATE: 2, TOD: 4, REAL: 4, LINT: 8, ULINT: 8, LREAL: 8 };
  const TYPE_T = { INT: 1, WORD: 2, UINT: 2, DATE: 2, DINT: 3, TIME: 3, UDINT: 4, TOD: 4, REAL: 5, BYTE: 6, USINT: 6, SINT: 7, LINT: 8, ULINT: 9, LREAL: 10 };   // codice del tipo nel bytecode (BOOL: bit)
  const BASE_T = { USINT: "BYTE", UINT: "WORD", TIME: "DINT", DATE: "WORD", TOD: "UDINT" };
  // Codici dei tipi per il pannello e l'esposizione dati (specifica-tipi-sistema.md, punto 1, 12-11-2026): fino al 10 come la VM,
  // dall'11 i tipi che la VM tiene come un altro tipo base; DTL intero = 16. Un tipo nuovo prende il codice libero successivo.
  const VIEW_T = { BOOL: 0, INT: 1, WORD: 2, DINT: 3, UDINT: 4, REAL: 5, BYTE: 6, SINT: 7, LINT: 8, ULINT: 9, LREAL: 10,
                   UINT: 11, USINT: 12, TIME: 13, DATE: 14, TOD: 15, DTL: 16 };
  const VIEW_NAME = Object.fromEntries(Object.entries(VIEW_T).map(([k, v]) => [v, k]));
  // OBZ (Denys 22-12-2026): output of a buzzer. A REAL for the firmware and for who reads it (Hz), but a type of its own: only the
  // system box BUZZER writes it. Made by the editor from the board, so it is not in TYPES (not to be chosen for a variable)
  const OBZ = "OBZ";
  TYPE_W[OBZ] = TYPE_W.REAL; TYPE_T[OBZ] = TYPE_T.REAL; BASE_T[OBZ] = "REAL"; VIEW_T[OBZ] = VIEW_T.REAL;
  const VIEW_W = [1, 2, 2, 4, 4, 4, 1, 1, 8, 8, 8, 2, 1, 4, 2, 4, 12];   // byte del valore per codice (BOOL: 1 nel valore)
  const baseType = t => BASE_T[t] || t;                 // tipo della VM: per i controlli fra tipi (USINT e BYTE vanno insieme)
  // Strutture (v5.2): project.structs = [{ id: "S1", name?, fields }]; il tipo di una variabile è l'id (il nome si mostra).
  // TIMER: struttura fissa del timer con lo stato in una variabile (OP_TMR, 16 byte come PLC_TMRV_* del firmware); _campi nascosti
  const STRUCT_RE = /^S\d{1,4}$/;
  const TIMER_FIELDS = [{ name: "PT", type: "TIME", comment: "tempo impostato" }, { name: "ET", type: "TIME", comment: "tempo trascorso" },
    { name: "_start", type: "UDINT" }, { name: "IN", type: "BOOL", comment: "ingresso" }, { name: "_run", type: "BOOL" },
    { name: "Q", type: "BOOL", comment: "uscita" }, { name: "_kind", type: "BYTE" }];
  // DTL (v5.3): data e ora, 12 byte come il DTL Siemens e PLC_DTL_SIZE del firmware; la scrive RD_LOC_T / RD_SYS_T (OP_RDT)
  const DTL_FIELDS = [{ name: "YEAR", type: "UINT", comment: "anno" }, { name: "MONTH", type: "USINT", comment: "mese 1-12" },
    { name: "DAY", type: "USINT", comment: "giorno 1-31" }, { name: "WEEKDAY", type: "USINT", comment: "giorno della settimana: 1 domenica, 2 lunedì … 7 sabato" },
    { name: "HOUR", type: "USINT", comment: "ora 0-23" }, { name: "MINUTE", type: "USINT", comment: "minuti" },
    { name: "SECOND", type: "USINT", comment: "secondi" }, { name: "NANOSECOND", type: "UDINT", comment: "nanosecondi" }];
  // Interrupt su pin e Counter (Denys 20-11-2026): una struttura nella DB del dispositivo (HWDB o SDB del modulo), scritta dal
  // firmware a ogni giro (io_hw.cpp obj_in, stesse posizioni). IRQ: evento 1 per una scansione, conteggio, reset dal programma.
  // CNT / LCNT: conteggio a 32 o 64 bit; reset, preset con carica, confronto con raggiunto (conteggio ≥ confronto)
  const IRQ_FIELDS = [{ name: "conteggio", type: "UDINT", comment: "fronti contati" },
    { name: "evento", type: "BOOL", comment: "1 per una scansione quando sono arrivati fronti (torna a 0 a fine Main)" },
    { name: "reset", type: "BOOL", comment: "dal programma: conteggio a 0 finché è 1 (l'evento arriva lo stesso)" }];
  const cntFields = L => [{ name: "conteggio", type: L ? "LINT" : "DINT", comment: "posizione" }].concat(
    L ? [] : [{ name: "velocita", type: "REAL", comment: "velocità nell'unità di MiaConfig" }],
    [{ name: "preset", type: L ? "LINT" : "DINT", comment: "valore che prende il conteggio con «carica»" },
     { name: "confronto", type: L ? "LINT" : "DINT", comment: "valore di confronto" }],
    L ? [{ name: "velocita", type: "REAL", comment: "velocità nell'unità di MiaConfig" }] : [],
    [{ name: "reset", type: "BOOL", comment: "dal programma: conteggio a 0 finché è 1" },
     { name: "carica", type: "BOOL", comment: "dal programma: sul fronte di salita il conteggio prende il preset" },
     { name: "direzione", type: "BOOL", comment: "1 = conta all'indietro" },
     { name: "raggiunto", type: "BOOL", comment: "1 = conteggio ≥ confronto" }]);
  const CNT_FIELDS = cntFields(false), LCNT_FIELDS = cntFields(true);
  // L58 (22-11-2026): oggetti di comunicazione e di memoria (uplc_com del firmware, com.cpp: stesse posizioni). I bit
  // «ricevuto», «inviato», «fatto» valgono 1 per una scansione; «invia», «scrivi», «leggi» partono sul fronte di salita.
  // Gli array (tx_dati, rx_dati, dati) si usano con l'indice nelle FC in testo (ST o C)
  const BYTES = (name, n, comment) => ({ name, type: "BYTE", lo: 0, hi: n - 1, comment });
  const SER_FIELDS = [BYTES("tx_dati", 64, "byte da mandare"), BYTES("rx_dati", 64, "ultimo frame ricevuto"),
    { name: "tx_len", type: "INT", comment: "quanti byte mandare (1-64)" }, { name: "rx_len", type: "INT", comment: "byte dell'ultimo frame ricevuto" },
    { name: "rx_conta", type: "UDINT", comment: "frame ricevuti" }, { name: "tx_conta", type: "UDINT", comment: "frame mandati" },
    { name: "invia", type: "BOOL", comment: "fronte di salita: manda tx_len byte" },
    { name: "ricevuto", type: "BOOL", comment: "1 per una scansione: frame nuovo in rx_dati" },
    { name: "inviato", type: "BOOL", comment: "1 per una scansione: invio finito" },
    { name: "errore", type: "BOOL", comment: "invio rifiutato o non riuscito, o frame perso (il programma non aveva preso il precedente)" },
    // 22-12-2026: porta impostata dal programma (box SER_<nome>), firmware 0.3.173
    { name: "configura", type: "BOOL", comment: "1: la porta usa baud, parita, bit_dati e bit_stop di qui; 0: i valori di MiaConfig" },
    { name: "configurata", type: "BOOL", comment: "la porta lavora con questi valori" },
    { name: "conf_errata", type: "BOOL", comment: "valori non validi: la porta resta com'era" },
    { name: "baud", type: "UDINT", comment: "velocità, 300-1000000" }, { name: "parita", type: "INT", comment: "0 nessuna, 1 dispari, 2 pari" },
    { name: "bit_dati", type: "INT", comment: "7 o 8" }, { name: "bit_stop", type: "INT", comment: "1 o 2" }];
  const CANM_FIELDS = [{ name: "tx_id", type: "UDINT", comment: "identificatore da mandare" }, { name: "rx_id", type: "UDINT", comment: "identificatore ricevuto" },
    BYTES("tx_dati", 8, "dati da mandare"), BYTES("rx_dati", 8, "dati ricevuti"),
    { name: "tx_len", type: "INT", comment: "byte da mandare (0-8)" }, { name: "rx_len", type: "INT", comment: "byte ricevuti" },
    { name: "rx_conta", type: "UDINT", comment: "frame ricevuti" },
    { name: "invia", type: "BOOL", comment: "fronte di salita: manda il frame" }, { name: "ricevuto", type: "BOOL", comment: "1 per una scansione: frame nuovo" },
    { name: "inviato", type: "BOOL", comment: "1 per una scansione: frame mandato" }, { name: "errore", type: "BOOL", comment: "invio non riuscito o frame perso" },
    { name: "esteso", type: "BOOL", comment: "invio con identificatore a 29 bit" }, { name: "rx_esteso", type: "BOOL", comment: "frame ricevuto con identificatore a 29 bit" }];
  const IR_FIELDS = [{ name: "tx_codice", type: "UDINT", comment: "codice NEC da mandare (indirizzo, ~indirizzo, comando, ~comando)" },
    { name: "rx_codice", type: "UDINT", comment: "ultimo codice NEC ricevuto" }, { name: "rx_conta", type: "UDINT", comment: "codici ricevuti" },
    { name: "invia", type: "BOOL", comment: "fronte di salita: manda tx_codice" }, { name: "ricevuto", type: "BOOL", comment: "1 per una scansione: codice nuovo" },
    { name: "inviato", type: "BOOL", comment: "1 per una scansione: invio finito" }, { name: "ripetuto", type: "BOOL", comment: "l'ultimo era il codice di ripetizione (tasto tenuto)" }];
  const SDLOG_FIELDS = [BYTES("dati", 128, "riga da scrivere (senza a capo)"), { name: "len", type: "INT", comment: "byte della riga (0-128)" },
    { name: "file", type: "INT", comment: "numero del file: /sd/LOGnnnn.TXT" }, { name: "kb_liberi", type: "UDINT", comment: "spazio libero sulla scheda, kB" },
    { name: "righe", type: "UDINT", comment: "righe scritte dall'avvio" }, { name: "scrivi", type: "BOOL", comment: "fronte di salita: aggiunge la riga in fondo al file" },
    { name: "fatto", type: "BOOL", comment: "1 per una scansione: riga scritta" }, { name: "errore", type: "BOOL", comment: "riga non scritta (scheda assente, piena, lunghezza sbagliata)" },
    { name: "montata", type: "BOOL", comment: "scheda presente e leggibile (FAT)" }];
  const FRAM_FIELDS = [BYTES("dati", 64, "byte letti o da scrivere"), { name: "indirizzo", type: "UDINT", comment: "primo indirizzo nella FRAM" },
    { name: "len", type: "INT", comment: "quanti byte (1-64)" }, { name: "leggi", type: "BOOL", comment: "fronte di salita: legge len byte in dati" },
    { name: "scrivi", type: "BOOL", comment: "fronte di salita: scrive len byte di dati" }, { name: "fatto", type: "BOOL", comment: "1 per una scansione: finito" },
    { name: "errore", type: "BOOL", comment: "non riuscito (chip assente, fuori dalla memoria, lunghezza sbagliata)" }];
  // I2C EEPROM 24Cxx (24-11-2026): same structure as the FRAM; the firmware writes by pages and waits for the chip (~5 ms a page)
  const EEPROM_FIELDS = FRAM_FIELDS.map(f => f.name === "indirizzo" ? { ...f, comment: "primo indirizzo nella EEPROM" }
    : f.name === "scrivi" ? { ...f, comment: "fronte di salita: scrive len byte di dati (circa 5 ms per pagina; circa un milione di scritture per cella)" } : f);
  const OBJ_T = { irq: "IRQ", cnt: "CNT", lcnt: "LCNT", ser: "SER", can: "CANM", ir: "IR", sd: "SDLOG", fram: "FRAM", eep: "EEPROM" };   // oggetto del catalogo → tipo della struttura
  // State of a wLink link, written by the firmware (WlinkLinks::putStatus): one byte after the other, no alignment
  const WLINK_FIELDS = [{ name: "Ok", type: "BOOL", comment: "dati buoni: scheda sentita, in RUN, con la stessa struttura" }, { name: "Run", type: "BOOL", comment: "la scheda che pubblica è in RUN" },
    { name: "Twin", type: "BOOL", comment: "due schede con lo stesso nome" },
    { name: "Error", type: "USINT", comment: "motivo: 0 Ok, 1 mai sentita, 2 persa, 3 in STOP, 4 struttura diversa, 5 nome doppio, 6 chiave diversa, 7 versione diversa, 8 canale o radio spenti" },
    { name: "Count", type: "UINT", comment: "frame ricevuti o mandati" }, { name: "Lost", type: "UINT", comment: "letti: frame persi. Pubblicati: quante schede leggono" },
    { name: "Age", type: "UDINT", comment: "ms dall'ultimo frame" }];
  const FIXED_STRUCTS = { WLINK: 10, TIMER: 16, DTL: 12, IRQ: 8, CNT: 20, LCNT: 32, SER: 156, CANM: 36, IR: 16, SDLOG: 144, FRAM: 72, EEPROM: 72 };   // strutture fisse del firmware: dimensione in byte
  const OBJ_FIELDS = { IRQ: IRQ_FIELDS, CNT: CNT_FIELDS, LCNT: LCNT_FIELDS, SER: SER_FIELDS, CANM: CANM_FIELDS, IR: IR_FIELDS, SDLOG: SDLOG_FIELDS, FRAM: FRAM_FIELDS, EEPROM: EEPROM_FIELDS, WLINK: WLINK_FIELDS };
  const OBJ_STRUCT = t => !!OBJ_FIELDS[t];
  // code of the kind in module 6 (io_hw.cpp parse_objects: 1-3; com.cpp: 4-8; the EEPROM is object 8 like the FRAM) and name for messages
  const OBJ_KIND = { irq: 1, cnt: 2, lcnt: 3, ser: 4, can: 5, ir: 6, sd: 7, fram: 8, eep: 8 };
  const OBJ_LABEL = { irq: "interrupt", cnt: "Counter", lcnt: "Counter", ser: "seriale", can: "CAN", ir: "IR", sd: "scheda SD", fram: "FRAM", eep: "EEPROM" };
  const isStruct = t => t === "TIMER" || t === "DTL" || OBJ_STRUCT(t) || STRUCT_RE.test(t || "");
  let STRUCTS = new Map();                              // id → struttura del progetto in uso (useStructs, layoutDbs)
  function useStructs(project) { STRUCTS = new Map(((project && project.structs) || []).map(s => [s.id, s])); }
  const structFields = t => t === "TIMER" ? TIMER_FIELDS : t === "DTL" ? DTL_FIELDS : OBJ_FIELDS[t] || ((STRUCTS.get(t) || {}).fields || null);
  // local: struttura fatta sul momento per una sola variabile di un DB (Denys 04-11-2026), non nella palette
  const structLabel = t => t === "TIMER" || t === "DTL" || OBJ_STRUCT(t) ? t : (s => s && s.name ? s.name : s && s.local ? "Struttura" : t)(STRUCTS.get(t));
  // variabile di una lista, anche un campo di una struttura ("mot.vel", "t_pompa.Q") → la sua definizione, o null
  function memberOf(list, path) {
    const parts = String(path || "").split(".");
    let v = (list || []).find(x => x.name === parts[0]);
    for (let i = 1; v && i < parts.length; i++) { const fs = isStruct(v.type) ? structFields(v.type) : null; v = fs && fs.find(x => x.name === parts[i]); }
    return v || null;
  }
  // STATIC (Denys 02-11-2026): con almeno una variabile STATIC la FC è una FB. Nel blocco sono come IN_OUT; a ogni
  // chiamata il compilatore le collega da solo ai campi del suo DB d'istanza (fbSync): la VM non cambia
  const DIRS = ["in", "out", "inout", "static", "temp"];
  const TEXT_LANGS = ["ST", "C"];                     // v5.1: FC scritte in testo (block.language, block.text) invece dei network
  const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,23}$/;
  const DB_SIZE = 8192, LS_SIZE = 4096, FRAME_MAX = 1024;     // come il firmware: DB, stack L, dati locali di una FC
  const typeRange = { BYTE: [0, 255], WORD: [0, 65535], INT: [-32768, 32767], DINT: [-2147483648, 2147483647], UDINT: [0, 4294967295],
                      SINT: [-128, 127], USINT: [0, 255], UINT: [0, 65535], TIME: [-2147483648, 2147483647],
                      // v5.3: DATE in giorni, TOD in ms da mezzanotte; LINT e ULINT esatti nell'editor fino a ±2^53 (come le costanti)
                      DATE: [0, 65535], TOD: [0, 86399999], LINT: [-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], ULINT: [0, Number.MAX_SAFE_INTEGER] };
  function cleanVal(type, v) {
    if (type === "BOOL") return v === true || v === 1 || v === "1" || v === "TRUE" || v === "true";
    const x = Number(v);
    if (!isFinite(x)) return 0;
    if (type === "REAL") return Math.fround(x);
    if (type === "LREAL") return x;
    const r = typeRange[type];
    if (!r) return 0;                                   // struttura: niente valore
    return Math.min(r[1], Math.max(r[0], Math.trunc(x)));
  }
  // variabili con nome valido, tipo noto, senza doppioni (nel gruppo `seen`)
  // inStruct: campi di una struttura (dentro, solo i tipi semplici e TIMER)
  function cleanVars(list, seen, withDef, inStruct) {
    const out = [];
    for (const v of Array.isArray(list) ? list : []) {
      if (!v || typeof v.name !== "string" || !NAME_RE.test(v.name) || seen.has(v.name.toLowerCase())) continue;
      if (!TYPES.includes(v.type) && v.type !== OBZ && !(isStruct(v.type) && !(inStruct && !FIXED_STRUCTS[v.type]))) continue;
      seen.add(v.name.toLowerCase());
      const o = { name: v.name, type: v.type }, st = isStruct(v.type);
      if (!st && withDef && v[withDef] !== undefined && v[withDef] !== null && v[withDef] !== "") o[withDef] = cleanVal(v.type, v[withDef]);
      if (typeof v.comment === "string" && v.comment.trim()) o.comment = v.comment.trim().slice(0, 120);
      if (v.retain === true) o.retain = true;            // 20-11-2026: campo ritentivo (STATIC di una FB, campo di un DB)
      // v5.1: array [lo..hi] (indici liberi), non di BOOL né di strutture
      if (!st && v.type !== "BOOL" && Number.isInteger(v.lo) && Number.isInteger(v.hi) && v.hi >= v.lo && v.hi - v.lo < 4096) { o.lo = v.lo; o.hi = v.hi; }
      out.push(o);
    }
    return out;
  }
  function cleanIface(f) {
    if (!f || typeof f !== "object") return null;
    const seen = new Set(), o = {};
    for (const d of DIRS) { const l = cleanVars(f[d], seen, d === "in" || d === "static" ? "def" : null); if (l.length) o[d] = l; }
    return Object.keys(o).length ? o : null;
  }
  function cleanStructs(list) {
    const out = [], ids = new Set(), names = new Set();
    for (const s of Array.isArray(list) ? list : []) {
      if (!s || !STRUCT_RE.test(s.id) || ids.has(s.id)) continue;
      ids.add(s.id);
      const nm = typeof s.name === "string" ? s.name.trim() : "", name = NAME_RE.test(nm) && !names.has(nm.toLowerCase()) && !FIXED_STRUCTS[nm] ? nm : "";
      if (name) names.add(name.toLowerCase());
      out.push(Object.assign({ id: s.id }, name ? { name } : {}, s.local ? { local: true } : {}, { fields: cleanVars(s.fields, new Set(), "init", true) }));
    }
    return out;
  }
  function cleanDbs(list) {
    const out = [], nums = new Set();
    for (const d of Array.isArray(list) ? list : []) {
      if (!d || !Number.isInteger(d.number) || d.number < 1 || d.number > 65535 || nums.has(d.number)) continue;
      nums.add(d.number);
      const name = typeof d.name === "string" ? d.name.trim().slice(0, 40) : "";
      out.push(Object.assign({ number: d.number, name: name || ("DB" + d.number), retain: !!d.retain, fields: cleanVars(d.fields, new Set(), "init") },
                             d.hw ? { hw: true } : {}, d.sys ? { sys: true } : {}, Number.isInteger(d.inst) ? { inst: d.inst } : {},
                             Number.isInteger(d.inst) && d.nameSet ? { nameSet: true } : {}));   // nameSet: nome del DB d'istanza scelto dall'utente   // HWDB: generata dalle tabelle I/O; sys: SDB «Sistema»; inst: DB d'istanza di una FB
    }
    return out.sort((a, b) => a.number - b.number);
  }
  // v4.8: moduli. Esposizione dati: nome nel JSON (lettere, cifre, _ . -), operando, commento
  const DATA_NAME_RE = /^[A-Za-z0-9_.\-]{1,32}$/;
  function cleanModules(list) {
    const out = [];
    for (const m of Array.isArray(list) ? list : []) {
      if (m && m.type === "hmi" && !out.some(x => x.number === 2)) { out.push(cleanHmi(m)); continue; }
      if (m && m.type === "io" && !out.some(x => x.number === 3)) { out.push(cleanIo(m)); continue; }
      if (m && m.type === "pplc" && !out.some(x => x.number === 4)) {   // picoPlc del modulo I/O: parametri del passaggio
        const ms = (v, lo, hi, d) => Number.isInteger(v) ? Math.max(lo, Math.min(hi, v)) : d;
        out.push({ number: 4, type: "pplc", lost: ms(m.lost, 100, 60000, 1000), keep: m.keep !== false, back: ms(m.back, 0, 60000, 1000) });
        continue;
      }
      if (m && m.type === "modbus" && !out.some(x => x.number === 5)) {   // Modbus: reti, richieste, mappe (controlli nel compilatore)
        // revisione 12-11: i campi numerici restano numeri (un testo al loro posto finiva nella pagina come HTML): un testo
        // che è un numero diventa quel numero, il resto si toglie (vale il valore di serie); numeri e null come sono
        const MB_NUM = ["port", "id", "timeout", "baud", "fc", "addr", "qty", "period", "table", "start"];
        const mbNum = r => {
          for (const k of MB_NUM) {
            const v = r[k];
            if (v == null || typeof v === "number") continue;
            const n = typeof v === "string" || typeof v === "boolean" ? Number(v) : NaN;
            if (isFinite(n)) r[k] = n; else delete r[k];
          }
          return r;
        };
        const arr = l => (Array.isArray(l) ? l : []).filter(r => r && typeof r === "object").slice(0, 64).map(r => mbNum(Object.assign({}, r)));
        const o = { number: 5, type: "modbus", nets: arr(m.nets), reqs: arr(m.reqs), maps: arr(m.maps) };
        // dispositivi con i loro registri e parti del progetto MiaConfig (4.9.12): restano nel file
        if (Array.isArray(m.devs)) o.devs = arr(m.devs).map(d => Object.assign(d, { regs: arr(d.regs) }));
        if (m.caps && typeof m.caps === "object") o.caps = { master: !!m.caps.master, slave: !!m.caps.slave, port: +m.caps.port || 502, id: +m.caps.id || 1,
          ...(m.caps.rtu ? { rtu: true, rtu_master: !!m.caps.rtu_master } : {}) };
        if (m.off) o.off = true;
        if (typeof m.stamp === "string" && !isNaN(Date.parse(m.stamp))) o.stamp = m.stamp;
        if (m.editing) o.editing = true;
        out.push(o);
        continue;
      }
      if (m && m.type === "wlink" && !out.some(x => x.number === 7)) { out.push(cleanWlink(m)); continue; }
      if (!m || m.type !== "data" || out.some(x => x.number === 1)) continue;
      const rows = l => (Array.isArray(l) ? l : []).filter(r => r && typeof r.name === "string" && r.op && typeof r.op === "object")
        .slice(0, 256).map(r => Object.assign({ name: r.name.slice(0, 32), op: r.op }, typeof r.comment === "string" && r.comment.trim() ? { comment: r.comment.trim().slice(0, 120) } : {}));
      const o = { number: 1, type: "data", tx: rows(m.tx), rx: rows(m.rx) };
      if (m.off) o.off = true;
      if (typeof m.stamp === "string" && !isNaN(Date.parse(m.stamp))) o.stamp = m.stamp;
      if (m.editing) { o.editing = true; if (m.prev && typeof m.prev === "object") o.prev = { tx: rows(m.prev.tx), rx: rows(m.prev.rx) }; }
      out.push(o);
    }
    return out;
  }
  // Testi dell'utente nelle altre lingue: { en: { "net:main:1:t": "…", … }, … } (id: vedi userTexts in app.js)
  function cleanTexts(t) {
    if (!t || typeof t !== "object") return null;
    const out = {};
    for (const [l, m] of Object.entries(t)) {
      if (!/^[a-z]{2}$/.test(l) || l === "it" || !m || typeof m !== "object") continue;
      const o = {};
      for (const [k, v] of Object.entries(m)) if (typeof k === "string" && k.length <= 80 && typeof v === "string" && v.trim()) o[k] = v.slice(0, 500);
      if (Object.keys(o).length) out[l] = o;
    }
    return Object.keys(out).length ? out : null;
  }
  // Dati HMI (modulo 2): tabella unica, Riga = { name, op, w?: scrivibile, unit?, min?, max?, dec? }
  // v5: tabelle I/O (modulo 3): bit e real, ingressi e uscite; ogni riga = un campo della HWDB e un punto del catalogo
  const IO_LISTS = ["bi", "bo", "ri", "ro"], IO_MODES = ["0-10V", "0-20mA", "4-20mA"], HWDB_NUMBER = 1000;
  // Valori con tipo dei moduli uLink (specifica-tipi-sistema.md, parte 2): 32 byte per verso nel frame, divisi come dice il
  // catalogo. Punto di prima: REAL 0,0–1,0 a 4 × indice (i / o). Punto con tipo: c = codice (1–15), b = posizione in byte,
  // allineata alla dimensione; il campo della DB ha quel tipo e il valore va così com'è
  // IO_VAL_BYTES: byte di valori per verso che il PLC abbina per modulo (µLink 0.4.5, frame µLink variabili; prima 32)
  const IO_VAL_BYTES = 128, IO_VAL_W = { 1: 2, 2: 2, 3: 4, 4: 4, 5: 4, 6: 1, 7: 1, 8: 8, 9: 8, 10: 8, 11: 2, 12: 1, 13: 4, 14: 2, 15: 4 };
  const ioTyped = p => !!(p && p.t === "real" && IO_VAL_W[p.c] && Number.isInteger(p.b));
  const ioThr = r => typeof r.thr === "number" && isFinite(r.thr);          // P57: ingresso real con la soglia
  const ioThrName = r => r.name + "_sopra";                               // il suo bit nella DB del dispositivo
  const isBuzId = id => /(^|\.)buz\.\d+$/.test(id || "");
  const ioValType = p => p && isBuzId(p.id) && (!ioTyped(p) || p.c === VIEW_T.REAL) ? OBZ : ioTyped(p) ? VIEW_NAME[p.c] : "REAL";       // tipo del campo della DB
  // byte del punto nei valori del suo verso (fino a IO_VAL_BYTES): [inizio, dimensione], null = senza posizione
  const ioValSpan = (p, out) => ioTyped(p) ? [p.b, IO_VAL_W[p.c]] : Number.isInteger(out ? p.o : p.i) ? [4 * (out ? p.o : p.i), 4] : null;
  // valore con tipo dai byte dei valori (Diagnostica): testo come nei DB
  function ioValText(bytes, pos, code) {
    if (!bytes || !IO_VAL_W[code] || pos + IO_VAL_W[code] > bytes.length) return "";
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    switch (code) {
      case 1: return String(dv.getInt16(pos, true)); case 2: case 11: case 14: return String(dv.getUint16(pos, true));
      case 3: case 13: return String(dv.getInt32(pos, true)); case 4: case 15: return String(dv.getUint32(pos, true));
      case 5: return String(+dv.getFloat32(pos, true).toPrecision(7)); case 6: case 12: return String(dv.getUint8(pos));
      case 7: return String(dv.getInt8(pos)); case 8: return String(dv.getBigInt64(pos, true)); case 9: return String(dv.getBigUint64(pos, true));
      default: return String(dv.getFloat64(pos, true));
    }
  }
  function cleanIo(m) {
    const num = v => typeof v === "number" && isFinite(v) ? v : undefined;
    const rows = (l, real) => (Array.isArray(l) ? l : []).filter(r => r && typeof r.name === "string").slice(0, 128).map(r => {
      const o = { name: r.name.slice(0, 24), res: typeof r.res === "string" ? r.res.slice(0, 31) : "" };
      if (!real && r.inv) o.inv = true;
      if (!real && Number.isInteger(r.filt) && r.filt > 0 && r.filt <= 60000) o.filt = r.filt;
      if (real && IO_MODES.includes(r.mode)) o.mode = r.mode;
      if (real && Array.isArray(r.raw) && r.raw.length === 2 && r.raw.every(x => num(x) !== undefined)) o.raw = r.raw.slice();
      if (real && Array.isArray(r.eng) && r.eng.length === 2 && r.eng.every(x => num(x) !== undefined)) o.eng = r.eng.slice();
      if (real && typeof r.unit === "string" && r.unit.trim()) o.unit = r.unit.trim().slice(0, 12);
      if (real && Number.isInteger(r.avg) && r.avg > 1 && r.avg <= 100) o.avg = r.avg;
      // P57 (19-11-2026): soglia con isteresi su un ingresso real (bit «<nome>_sopra»); uscita in STOP: on/val (con sv)/last
      if (real && num(r.thr) !== undefined) { o.thr = r.thr; if (num(r.hys) !== undefined && r.hys > 0) o.hys = r.hys; }
      if (["on", "val", "last"].includes(r.safe)) { o.safe = r.safe; if (r.safe === "val" && num(r.sv) !== undefined) o.sv = r.sv; }
      if (r.fail === "hold" || r.fail === "sf") o.fail = r.fail;
      if (typeof r.comment === "string" && r.comment.trim()) o.comment = r.comment.trim().slice(0, 120);
      if (typeof r.dev === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,15}$/.test(r.dev)) o.dev = r.dev;   // modulo I/O (nome = nome della sua DB)
      return o;
    });
    const pack = x => ({ bi: rows(x.bi, false), bo: rows(x.bo, false), ri: rows(x.ri, true), ro: rows(x.ro, true) });
    const o = Object.assign({ number: 3, type: "io" }, pack(m));
    if (m.off) o.off = true;
    if (typeof m.stamp === "string" && !isNaN(Date.parse(m.stamp))) o.stamp = m.stamp;
    if (m.editing) { o.editing = true; if (m.prev && typeof m.prev === "object") o.prev = pack(m.prev); }
    if (Array.isArray(m.catalog)) o.catalog = m.catalog.filter(p => p && typeof p.id === "string").slice(0, 512)
      .map(p => Object.assign({ id: p.id.slice(0, 40), t: p.t === "real" ? "real" : "bit", dir: ["in", "out", "io"].includes(p.dir) ? p.dir : "in" }, p.modes ? { modes: true } : {},
                              Number.isInteger(p.i) && p.i >= 0 && p.i < 256 ? { i: p.i } : {}, Number.isInteger(p.o) && p.o >= 0 && p.o < 256 ? { o: p.o } : {},
                              // valore con tipo di un modulo uLink (12-11-2026): codice del tipo e posizione in byte nei valori del frame
                              p.t === "real" && IO_VAL_W[p.c] && Number.isInteger(p.b) && p.b >= 0 && p.b < IO_VAL_BYTES ? { c: p.c, b: p.b } : {},
                              typeof p.dev === "string" ? { dev: p.dev.slice(0, 16) } : {}, typeof p.name === "string" && p.name ? { name: p.name.slice(0, 16) } : {}));
    if (typeof m.board === "string") o.board = m.board.slice(0, 60);
    // 20-11-2026: interrupt e Counter della scheda e dei moduli (strutture nelle DB), dal catalogo del PLC o da MiaConfig
    if (Array.isArray(m.objects)) o.objects = m.objects.filter(x => x && typeof x.id === "string" && OBJ_T[x.k]).slice(0, 64)
      .map(x => Object.assign({ id: x.id.slice(0, 47), k: x.k, name: String(x.name || x.id).slice(0, 24) }, typeof x.dev === "string" && x.dev ? { dev: x.dev.slice(0, 16) } : {}));
    if (m.obj) o.obj = true;                             // il firmware conosce le strutture (modulo 6)
    if (m.wdb && typeof m.wdb === "object") {            // wLink between PLCs: numbers of the DB sent and of the DB received (firmware 0.3.181)
      o.wdb = {};
      for (const k of ["tx", "rx"]) if (Number.isInteger(m.wdb[k]) && m.wdb[k] > 0) o.wdb[k] = m.wdb[k];
    }
    if (Number.isInteger(m.tabmax)) o.tabmax = m.tabmax;   // P57: versione delle tabelle che il PLC sa leggere
    // impronta hardware (Denys 04-11-2026): hw = scheda per cui sono fatte le tabelle, cathw = quella dei punti letti
    for (const k of ["hw", "cathw"]) if (typeof m[k] === "string" && /^[0-9A-F]{1,10}$/.test(m[k])) o[k] = m[k];
    if (m.devdb && typeof m.devdb === "object") {        // DB di ogni modulo: numero
      o.devdb = {};
      for (const [k, v] of Object.entries(m.devdb)) if (/^[A-Za-z_][A-Za-z0-9_]{0,15}$/.test(k) && Number.isInteger(v) && v > HWDB_NUMBER && v <= 65535) o.devdb[k] = v;
    }
    return o;
  }
  function cleanHmi(m) {
    const num = v => typeof v === "number" && isFinite(v) ? v : undefined;
    const rows = l => (Array.isArray(l) ? l : []).filter(r => r && typeof r.name === "string" && r.op && typeof r.op === "object").slice(0, 256).map(r => {
      const o = { name: r.name.slice(0, 32), op: r.op };
      if (r.w) o.w = true;
      if (typeof r.unit === "string" && r.unit.trim()) o.unit = r.unit.trim().slice(0, 12);
      if (num(r.min) !== undefined) o.min = r.min;
      if (num(r.max) !== undefined) o.max = r.max;
      if (Number.isInteger(r.dec) && r.dec >= 0 && r.dec <= 6) o.dec = r.dec;
      return o;
    });
    const o = { number: 2, type: "hmi", rows: rows(m.rows) };
    if (m.off) o.off = true;
    if (Number.isInteger(m.period) && m.period >= 250 && m.period <= 1000) o.period = m.period;
    if (typeof m.stamp === "string" && !isNaN(Date.parse(m.stamp))) o.stamp = m.stamp;
    if (m.editing) { o.editing = true; if (m.prev && typeof m.prev === "object") o.prev = { rows: rows(m.prev.rows) }; }
    return o;
  }
  // ── wLink between PLCs (module 7, standard-wlink.md; Denys 28-12-2026) ──
  // A published DB and its copies are normal DBs of the program; the module says only which ones and with whom
  const WLINK_DB = 2001, WLINK_MAX = { pub: 4, sub: 8, bytes: 200, name: 24 };
  const utf8Len = s => new TextEncoder().encode(s).length;
  const wlinkNameOk = s => typeof s === "string" && !!s && utf8Len(s) <= WLINK_MAX.name && !/[\x00-\x1f\x7f"\\.]/.test(s);   // as good() of wlink_links.h
  function cleanWlink(m) {
    const nm = s => typeof s === "string" ? s.trim().slice(0, 40) : "", num = v => Number.isInteger(v) && v > 0 && v <= 65535 ? v : 0;
    const arr = l => (Array.isArray(l) ? l : []).filter(r => r && typeof r === "object").slice(0, 32);
    const o = { number: 7, type: "wlink", name: nm(m.name),
      pub: arr(m.pub).map(r => ({ db: num(r.db), speed: [1, 2, 3].includes(r.speed) ? r.speed : 2 })),
      sub: arr(m.sub).map(r => {
        const keep = (Array.isArray(r.keep) ? r.keep : []).filter(k => typeof k === "string" && k.length <= 60).slice(0, 256);
        return Object.assign({ from: nm(r.from), name: nm(r.name), db: num(r.db) }, keep.length ? { keep } : {});
      }) };
    if (m.off) o.off = true;
    return o;
  }
  const wlinkOf = project => ((project && project.modules) || []).find(m => m.type === "wlink") || null;
  // Structure of a DB as text, the same on both boards: names, order, types, indexes; the structures opened, because their
  // name is only of one program. Comments and initial values do not count
  function wlinkText(fields) {
    return (fields || []).map(f => f.name + ":" + (isStruct(f.type) ? "{" + wlinkText(structFields(f.type)) + "}" : f.type)
      + (Number.isInteger(f.lo) && Number.isInteger(f.hi) && !isStruct(f.type) ? `[${f.lo}..${f.hi}]` : "")).join(";");
  }
  function fnv1a(text) { let h = 2166136261; for (const c of new TextEncoder().encode(text)) h = Math.imul(h ^ c, 16777619) >>> 0; return h || 1; }   // WlinkShare::hash
  // links of the program with the name of their state in the SDB «wLink»: [{ kind, r, db, id: «board.DB», st }]
  function wlinkRows(project) {
    const m = wlinkOf(project), out = [], used = new Set();
    if (!m || m.off) return out;
    const dbOf = n => ((project && project.dbs) || []).find(d => d.number === n) || null;
    const put = (kind, r, id, want) => {
      let b = want.normalize("NFD").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "link", st;
      if (/^[0-9]/.test(b)) b = "_" + b;
      for (let k = 1; ; k++) { const t = k > 1 ? "_" + k : ""; st = b.slice(0, 24 - t.length) + t; if (!used.has(st.toLowerCase())) break; }
      used.add(st.toLowerCase()); out.push({ kind, r, db: dbOf(r.db), id, st });
    };
    for (const r of m.pub) { const d = dbOf(r.db); put("pub", r, m.name + "." + (d ? d.name : ""), d ? d.name : "DB" + r.db); }
    for (const r of m.sub) put("sub", r, r.from + "." + r.name, r.from + "_" + r.name);
    return out;
  }
  // SDB2001 «wLink»: one state for each link, made again from the module; no links, no SDB
  function wlinkSync(project) {
    const rows = wlinkRows(project), dbs = (project.dbs || []).filter(d => d.number !== WLINK_DB || !d.hw);
    if (rows.length && !dbs.some(d => d.number === WLINK_DB)) dbs.push({ number: WLINK_DB, name: "wLink", retain: false, hw: true, sys: true,
      fields: rows.map(x => ({ name: x.st, type: "WLINK", comment: (x.kind === "pub" ? "pubblicato: " : "letto: ") + x.id })) });
    project.dbs = dbs.sort((a, b) => a.number - b.number);
  }
  // what is wrong in the table: [text], the same ones for the editor, the compiler and MiaConfig. lays = layoutDbs(project).dbs
  function wlinkCheck(project, lays) {
    const m = wlinkOf(project), out = [], ids = new Set(), dbs = new Map();
    if (!m || m.off) return out;
    const L = lays || layoutDbs(project).dbs, rows = wlinkRows(project);
    if (m.pub.length > WLINK_MAX.pub) out.push(`wLink: ${m.pub.length} DB pubblicati, al massimo ${WLINK_MAX.pub}`);
    if (m.sub.length > WLINK_MAX.sub) out.push(`wLink: ${m.sub.length} DB letti, al massimo ${WLINK_MAX.sub}`);
    if (m.pub.length && !wlinkNameOk(m.name)) out.push(`wLink: nome della scheda «${m.name}» non valido (1-${WLINK_MAX.name} byte, senza punto, virgolette e barra)`);
    if (rows.length && (project.dbs || []).some(d => d.number === WLINK_DB && !d.hw)) out.push(`wLink: il DB${WLINK_DB} serve per lo stato dei collegamenti, cambia il numero del tuo`);
    for (const x of rows) {
      const l = L.get(x.r.db), t = `wLink «${x.id}»: `;
      if (!x.db || !l) { out.push(t + `manca il DB${x.r.db}`); continue; }
      if (x.db.hw || x.db.number === MODBUS_DB || Number.isInteger(x.db.inst)) out.push(t + `il DB${x.r.db} è del sistema, scegline uno dell'utente`);
      if (!l.size) out.push(t + `il DB${x.r.db} è vuoto`);
      if (l.size > WLINK_MAX.bytes) out.push(t + `il DB${x.r.db} occupa ${l.size} byte, al massimo ${WLINK_MAX.bytes}`);
      if (x.kind === "pub" ? !wlinkNameOk(x.db.name) : !wlinkNameOk(x.r.from) || !wlinkNameOk(x.r.name)) out.push(t + `nome non valido (1-${WLINK_MAX.name} byte, senza punto, virgolette e barra)`);
      if (x.kind === "sub" && x.r.from === m.name) out.push(t + "una scheda non legge se stessa");
      if (ids.has(x.kind + x.id)) out.push(t + "scritto due volte");
      ids.add(x.kind + x.id);
      const was = dbs.get(x.r.db);
      if (was && (was === "sub" || x.kind === "sub")) out.push(t + `il DB${x.r.db} è già usato da un altro collegamento`);
      dbs.set(x.r.db, x.kind);
    }
    return out;
  }
  // Module 7 for the firmware (wlink_links.h), null without links. lays: layoutDbs(project).dbs, with the SDB of the state
  function wlinkBin(project, lays) {
    const m = wlinkOf(project), rows = wlinkRows(project), enc = new TextEncoder(), out = [];
    if (!rows.length) return null;
    const u16 = v => out.push(v & 0xFF, (v >> 8) & 0xFF), u32 = v => { u16(v & 0xFFFF); u16(v >>> 16); }, board = m.pub.length ? enc.encode(m.name) : [];
    out.push(1, 0, m.pub.length, m.sub.length, board.length, 0, ...board);
    const state = lays.get(WLINK_DB);
    for (const x of rows) {
      const l = lays.get(x.r.db), text = wlinkText(x.db.fields), lay = fnv1a(text), pub = x.kind === "pub", name = enc.encode(pub ? x.db.name : x.id), st = state && state.vars.get(x.st);
      const mask = new Uint8Array(pub ? 0 : l.size), keep = new Set(x.r.keep || []);
      if (!pub) for (const v of l.vars.values()) if (v.type === "BOOL" && !keep.has(v.name)) mask[v.off] |= 1 << v.bit;
      const has = mask.some(b => b);
      if (pub) out.push(x.r.speed, l.size, name.length, 0); else out.push(l.size, has ? 1 : 0, name.length, 0);
      u32(fnv1a(x.id)); u32(lay); u16(x.r.db); u16(0); u16(st ? WLINK_DB : 0); u16(st ? st.off : 0);
      const t = pub ? enc.encode(text) : [];
      if (pub) { u16(t.length); u16(0); } else u32(0);
      out.push(...name, ...t, ...(has ? mask : []));
    }
    return new Uint8Array(out);
  }
  // SDB2000 «Sistema»: variabili di sistema scritte dal PLC a ogni scansione (firmware sys_db.cpp: stessi campi, stesse
  // posizioni), in ogni programma, di sola lettura. Campi fissi: si rimettono così se il progetto li ha cambiati.
  const SYS_DB_NUMBER = 2000;
  const SYS_FIELDS = [
    ["tick_us", "UDINT", "µs dall'accensione (ricomincia dopo circa 71 minuti)"], ["tick_ms", "UDINT", "ms dall'accensione"],
    ["uptime_s", "UDINT", "secondi dall'accensione"], ["unix", "UDINT", "ora: secondi dal 1970 (0 = non nota)"],
    ["scan_us", "UDINT", "esecuzione della scansione prima (µs)"], ["scan_max_us", "UDINT", "esecuzione: massimo degli ultimi 6 s (µs)"],
    ["cycle_us", "UDINT", "ciclo: da una scrittura delle uscite alla successiva (µs)"], ["scan_count", "UDINT", "scansioni dall'avvio"],
    ["heap_free", "UDINT", "RAM libera (byte)"], ["heap_min", "UDINT", "RAM libera: minimo dall'accensione (byte)"],
    ["cpu0", "REAL", "carico della CPU 0: rete e USB (%)"], ["cpu1", "REAL", "carico della CPU 1: PLC (%)"],
    ["rssi", "INT", "segnale WiFi verso il router (dBm, 0 = non collegato)"],
    ["editors", "BYTE", "editor collegati (ultimi 10 s)"], ["load", "BYTE", "tempo del programma nell'ultimo secondo (%)"],
    ["ulink_ok", "BYTE", "moduli uLink in RUN: bit n = modulo con id n"], ["ulink_n", "BYTE", "moduli uLink impostati"],
    ["eth", "BOOL", "Ethernet collegata"], ["wifi", "BOOL", "WiFi verso il router collegato"], ["ap", "BOOL", "access point del PLC aperto"],
    ["hmi", "BOOL", "pannello HMI collegato"], ["sf", "BOOL", "errore di sistema (SF) acceso"],
    ["first_scan", "BOOL", "primo giro dopo l'avvio o un programma nuovo"],
    ["ulink_warn", "BOOL", "uLink: possibili frame falsi con il MAC di un modulo (ultimi 10 s)"],
    ["reqMalloc", "UDINT", "prova della RAM (solo firmware experimental_malloc): byte da tenere occupati, scritto dal programma, solo in RUN"],
    ["actMalloc", "UDINT", "prova della RAM: byte presi davvero (0 negli altri firmware)"],
    // 20-11-2026 (Denys): scritto dal programma, sul fronte di salita il PLC salva subito la memoria ritentiva (firmware 0.3.160)
    ["salva_ritentiva", "BOOL", "dal programma: sul fronte di salita il PLC salva subito la memoria ritentiva (DB e campi ritentivi)"]];
  // The SDB of a program made by an older editor (fields added later are missing, the others at the same offsets) stays as it
  // is (Denys 28-12-2026): it was replaced at every Upload and opening, so «Sistema ≠» came back for ever on a program that
  // nobody had touched. The new fields come in at the next Compile or Download of a changed project (sysDbUpdate).
  const sysFieldsNow = () => SYS_FIELDS.map(([name, type, comment]) => ({ name, type, comment }));
  function sysFieldsOf(d) {
    const by = new Map(SYS_FIELDS.map(f => [f[0], f])), had = (d && d.fields) || [];
    if (!had.length || had.some(f => !by.has(f.name) || by.get(f.name)[1] !== f.type)) return null;
    const list = had.map(f => ({ name: f.name, type: f.type, comment: by.get(f.name)[2] }));
    const a = layoutVars(list, "db", true).vars, b = layoutVars(sysFieldsNow(), "db", true).vars;
    for (const [k, x] of a) if (x.off !== b.get(k).off || x.bit !== b.get(k).bit) return null;   // the firmware writes at fixed offsets
    return list;
  }
  function sysDbUpdate(p) {                             // true = new fields added
    const d = p && (p.dbs || []).find(x => x.number === SYS_DB_NUMBER);
    if (!d || d.fields.length === SYS_FIELDS.length) return false;
    d.fields = sysFieldsNow();
    return true;
  }
  function withSysDb(dbs) {
    const fields = sysFieldsOf((dbs || []).find(d => d.number === SYS_DB_NUMBER)) || sysFieldsNow();
    const out = (dbs || []).filter(d => d.number !== SYS_DB_NUMBER);
    out.push({ number: SYS_DB_NUMBER, name: "Sistema", retain: false, hw: true, sys: true, fields });
    return out.sort((a, b) => a.number - b.number);
  }
  // Posizione delle variabili: BOOL a bit (8 per byte, di seguito), gli altri a byte, uno dopo l'altro (Denys 04-11-2026:
  // niente buchi; il firmware legge a qualunque byte). align = allineati alla loro larghezza, come prima: solo i DB fissi
  // (Sistema, Modbus, hardware), che il firmware scrive a offset suoi. TIMER: 16 byte fissi (PLC_TMRV_SIZE).
  // inner = campi di una struttura: dimensione esatta (il DB intero e i dati della FC si arrotondano a 4)
  function layoutVars(list, dir, align, inner) {
    let off = 0, bitOff = 0, bit = 8;
    const vars = new Map();
    for (const v of list) {
      if (isStruct(v.type)) {                           // struttura: allineata a 4, i suoi campi come «nome.campo»
        bit = 8; if (align) off = Math.ceil(off / 4) * 4;
        const fx = FIXED_STRUCTS[v.type];
        const fs = structFields(v.type), sub = fs ? layoutVars(fs, undefined, v.type !== "WLINK" && (align || !!fx), true) : { size: 0, vars: new Map() };
        if (fx) sub.size = fx;                          // come PLC_TMRV_SIZE e PLC_DTL_SIZE del firmware
        vars.set(v.name, { name: v.name, type: v.type, struct: true, off, size: sub.size, dir: v._dir || dir, v });
        for (const [k, x] of sub.vars) vars.set(v.name + "." + k, Object.assign({}, x, { name: v.name + "." + k, off: off + x.off, member: true, dir: v._dir || dir }));
        off += sub.size;
        continue;
      }
      if (v.type === "BOOL") {
        if (bit >= 8) { bitOff = off; off += 1; bit = 0; }
        vars.set(v.name, { name: v.name, type: "BOOL", off: bitOff, bit: bit++, dir: v._dir || dir, v });
        continue;
      }
      bit = 8;
      const w = TYPE_W[v.type];
      if (align) off = Math.ceil(off / w) * w;
      const arr = Number.isInteger(v.lo) && Number.isInteger(v.hi) && v.hi >= v.lo ? { lo: v.lo, hi: v.hi, n: v.hi - v.lo + 1 } : null;
      vars.set(v.name, Object.assign({ name: v.name, type: v.type, T: TYPE_T[v.type], off, dir: v._dir || dir, v }, arr ? { arr } : {}));
      off += w * (arr ? arr.n : 1);
    }
    return { size: inner && !align ? off : Math.ceil(off / 4) * 4, vars };
  }
  // Interfaccia di una FC → { size, vars: Map(nome → { off, bit?, type, T?, dir }), params: [in, out, inout in ordine] }
  function layoutIface(block) {
    const f = (block && block.iface) || {}, list = [];
    for (const d of DIRS) for (const v of f[d] || []) list.push(Object.assign({ _dir: d }, v));
    const lay = layoutVars(list);
    lay.params = [...lay.vars.values()].filter(x => x.dir !== "temp" && !x.member);
    return lay;
  }
  // DB di un dispositivo (tabelle I/O): immagine a blocchi come il frame uLink, ogni punto al suo posto fisso
  // (indice del punto nel catalogo: i = ingresso, o = uscita). Blocchi: bit in, bit out, real in, real out:
  //   bi a 0, bo dopo (byte interi), ri allineati a 4, ro dopo. Il firmware copia i blocchi (io_hw.cpp), senza righe.
  // → { size, vars, blk: { nbi, nbo, nri, nro, obi, obo, ori, oro } }, oppure null (catalogo senza indici)
  function hwLayout(project, d) {
    const m = ((project && project.modules) || []).find(x => x.type === "io");
    if (!m || !Array.isArray(m.catalog)) return null;
    const dev = d.number === HWDB_NUMBER ? "" : (Object.entries(m.devdb || {}).find(([, n]) => n === d.number) || [""])[0];
    if (d.number !== HWDB_NUMBER && !dev) return null;
    const cat = m.catalog.filter(p => (p.dev || "") === dev), byId = new Map(cat.map(p => [p.id, p]));
    const n = { bi: 0, bo: 0, ri: 0, ro: 0 }, lr = { i: 0, o: 0 };
    let typed = false;
    for (const p of cat) {
      if (ioTyped(p)) { typed = true; const k = p.dir === "out" ? "o" : "i"; lr[k] = Math.max(lr[k], p.b + IO_VAL_W[p.c]); continue; }
      const r = p.t === "real" ? "r" : "b";
      if (Number.isInteger(p.i)) n[r + "i"] = Math.max(n[r + "i"], p.i + 1);
      if (Number.isInteger(p.o)) n[r + "o"] = Math.max(n[r + "o"], p.o + 1);
    }
    // P57: un bit per ogni ingresso real con la soglia, dopo i bit del catalogo (nell'ordine delle righe)
    const thrRows = (m.ri || []).filter(r => (r.dev || "") === dev && ioThr(r));
    const thrAt = n.bi;
    n.bi += thrRows.length;
    const blk = { nbi: n.bi, nbo: n.bo, nri: n.ri, nro: n.ro, obi: 0, obo: Math.ceil(n.bi / 8) };
    blk.ori = Math.ceil((blk.obo + Math.ceil(n.bo / 8)) / 4) * 4; blk.oro = blk.ori + 4 * n.ri;
    // valori con tipo: i blocchi dei real sono i byte del frame (lri, lro: quanti), ognuno al suo posto
    if (typed) {
      blk.typed = true; blk.lri = Math.max(lr.i, 4 * n.ri); blk.lro = Math.max(lr.o, 4 * n.ro);
      blk.oro = blk.ori + Math.ceil(blk.lri / 4) * 4;
    }
    const vars = new Map();
    for (const k of IO_LISTS) for (const r of m[k] || []) {
      if ((r.dev || "") !== dev) continue;
      const p = byId.get(r.res), idx = ioTyped(p) ? p.b : p && (k[1] === "i" ? p.i : p.o), f = d.fields.find(x => x.name === r.name);
      if (!f || !Number.isInteger(idx)) return null;
      if (k[0] === "b") vars.set(f.name, { name: f.name, type: "BOOL", off: (k === "bi" ? blk.obi : blk.obo) + (idx >> 3), bit: idx & 7, dir: "db", v: f });
      else if (ioTyped(p)) {
        const type = ioValType(p);
        vars.set(f.name, { name: f.name, type, T: TYPE_T[type], off: (k === "ri" ? blk.ori : blk.oro) + p.b, dir: "db", v: f });
      }
      else vars.set(f.name, { name: f.name, type: ioValType(p), T: TYPE_T.REAL, off: (k === "ri" ? blk.ori : blk.oro) + 4 * idx, dir: "db", v: f });
    }
    thrRows.forEach((r, j) => {
      const f = d.fields.find(x => x.name === ioThrName(r));
      if (f) vars.set(f.name, { name: f.name, type: "BOOL", off: blk.obi + ((thrAt + j) >> 3), bit: (thrAt + j) & 7, dir: "db", v: f, thr: thrAt + j });
    });
    // 20-11-2026: strutture degli interrupt e dei Counter dopo i blocchi, allineate a 8, nell'ordine del catalogo
    let size = blk.oro + (blk.typed ? Math.ceil(blk.lro / 4) * 4 : 4 * n.ro);
    for (const o of objsOf(m, dev)) {
      const T = OBJ_T[o.k], f = d.fields.find(x => x.name === objName(o) && x.type === T);
      if (!f) continue;
      size = Math.ceil(size / 8) * 8;
      const sub = layoutVars(structFields(T), undefined, true, true);
      vars.set(f.name, { name: f.name, type: T, struct: true, off: size, size: FIXED_STRUCTS[T], dir: "db", v: f });
      for (const [k, x] of sub.vars) vars.set(f.name + "." + k, Object.assign({}, x, { name: f.name + "." + k, off: size + x.off, member: true, dir: "db" }));
      size += FIXED_STRUCTS[T];
    }
    return { size, vars, blk };
  }
  // oggetti (interrupt, Counter) di un dispositivo ("" = scheda del PLC) e nome della loro struttura nella DB
  const objsOf = (m, dev) => ((m && m.objects) || []).filter(o => (o.dev || "") === dev && OBJ_T[o.k]);
  function objName(o) {
    const n = String(o.name || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);
    return NAME_RE.test(n) ? n : String(o.id).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 24);
  }
  // Tutti i DB nell'area da 8 KB, in ordine di numero → { size, dbs: Map(numero → { base, size, vars, db }) }
  // DB in fila nell'area dei DB. Oltre i 64 KB (P4, area fino a 2 MB): prima i DB del sistema (I/O, Modbus, Sistema),
  // che il firmware raggiunge con indirizzi a 16 bit; sotto i 64 KB l'ordine di sempre (programmi uguali di prima)
  function layoutDbs(project) {
    useStructs(project);
    const dbs = new Map(), list = (project && project.dbs) || [];
    const lays = list.map(d => (d.hw && hwLayout(project, d)) || layoutVars(d.fields, "db", !!d.hw || d.number === MODBUS_DB || d.number === SYS_DB_NUMBER));
    let order = list;
    if (lays.reduce((a, l) => a + l.size, 0) > 0x10000) {
      const sys = d => !!d.hw || d.number === HWDB_NUMBER || d.number === MODBUS_DB || d.number === SYS_DB_NUMBER;
      order = [...list.filter(sys), ...list.filter(d => !sys(d))];
    }
    let base = 0;
    for (const d of order) {
      const l = lays[list.indexOf(d)];
      dbs.set(d.number, Object.assign({ base, size: l.size, vars: l.vars, db: d }, l.blk ? { blk: l.blk } : {}));
      base += l.size;
    }
    return { size: base, dbs };
  }
  // Identità del progetto: 16 cifre esadecimali casuali
  function newUid() {
    const a = new Uint8Array(8);
    const c = (typeof crypto !== "undefined" && crypto) || (typeof window !== "undefined" && window.crypto);
    if (c && c.getRandomValues) c.getRandomValues(a);
    else for (let i = 0; i < 8; i++) a[i] = Math.floor(Math.random() * 256);
    return [...a].map(x => x.toString(16).padStart(2, "0")).join("");
  }
  const TITLE_MAX = 80, COMMENT_MAX = 500;
  function emptyProgram(name) {
    return { format: "mia-ir", version: 3, uid: newUid(), name: name || "Progetto", blocks: [mainBlock()] };
  }

  // ── Conversione IR v1 (espressioni And/Or/Contact/True) → v2 ──
  function v1ExprToSeries(e) {
    const s = series();
    (function walk(x) {
      if (!x || x.type === "True") return;
      if (x.type === "Contact") { s.items.push(contact(x.op.ns, x.op.idx, x.negated)); return; }
      if (x.type === "And") { walk(x.left); walk(x.right); return; }
      if (x.type === "Or") {
        const br = [];
        (function flat(y) { if (y && y.type === "Or") { flat(y.left); flat(y.right); } else br.push(v1ExprToSeries(y)); })(x);
        s.items.push(parallel(br));
      }
    })(e);
    return s;
  }
  function v1StmtToRung(st) {
    const t = st.target || { ns: "Q", idx: 0 };
    const kind = st.type === "Latch" ? (st.mode === "S" ? "set" : "reset") : "coil";
    return rung(v1ExprToSeries(st.expr), [{ series: series(), coil: coil(kind, t.ns, t.idx) }]);
  }

  // Timer / FC / box: forma "in linea" (nella serie) ↔ forma "elemento finale" (al posto della bobina).
  // Il bytecode è lo stesso; nell'editor solo la BOBINA sta in fondo, il resto va da sinistra a destra.
  const EFFECT_COIL = k => k === "CALL" || k === "BOX" || k === "TON" || k === "TOF" || k === "TP";
  function effectToInline(c) {
    if (c.kind === "CALL") return Object.assign({ type: "Call", fc: c.fc }, c.args ? { args: c.args } : {}, Number.isInteger(c.inst) ? { inst: c.inst } : {});
    if (c.kind === "BOX") { const { kind, ...r } = c; return Object.assign({ type: "Box" }, r); }
    return Object.assign({ type: "Timer", kind: c.kind, op: c.op, pt: c.pt }, c.ptOp ? { ptOp: c.ptOp } : {});   // ptOp: PT da una variabile (timer in un DB)
  }
  function inlineToCoil(it) {
    if (it.type === "Call") return Object.assign({ kind: "CALL", fc: it.fc }, it.args ? { args: it.args } : {}, Number.isInteger(it.inst) ? { inst: it.inst } : {});
    if (it.type === "Box") { const { type, ...r } = it; return Object.assign({ kind: "BOX" }, r); }
    return Object.assign({ kind: it.kind, op: it.op, pt: it.pt }, it.ptOp ? { ptOp: it.ptOp } : {});
  }
  // Rung con una sola uscita che finisce con timer / FC / box → in linea, network aperto (si può continuare)
  function openTrailingEffect(r) {
    const o = r.outputs && r.outputs.length === 1 ? r.outputs[0] : null;
    if (!o || !o.coil || !EFFECT_COIL(o.coil.kind)) return r;
    r.series.items.push(...o.series.items, effectToInline(o.coil));
    r.outputs = [];
    return r;
  }

  // Un network = un rung: un segmento con più rung viene
  // diviso in più network consecutivi, nello stesso ordine di esecuzione.
  function migrateSegments(segs) {
    const out = [];
    const push = (rungs, seg) => {
      const s = { id: out.length + 1, order: out.length, language: "LD", rungs };
      const t = seg && typeof seg.title === "string" ? seg.title.trim().slice(0, TITLE_MAX) : "";
      const c = seg && typeof seg.comment === "string" ? seg.comment.trim().slice(0, COMMENT_MAX) : "";
      if (t) s.title = t;
      if (c) s.comment = c;
      out.push(s);
    };
    (segs || []).forEach(seg => {
      const rungs = (Array.isArray(seg.rungs) ? seg.rungs : (seg.statements || []).map(v1StmtToRung)).map(tidyRung).map(openTrailingEffect);
      if (!rungs.length) push([], seg);
      else rungs.forEach((r, i) => push([r], i === 0 ? seg : null));
    });
    if (!out.length) push([]);
    return out;
  }
  // Cartelle dell'albero dei blocchi: nomi corti, padre esistente, niente giri; posti solo di blocchi che ci sono
  const FOLDER_NAME_MAX = 40;
  function migrateTree(p, out) {
    const src = Array.isArray(p.folders) ? p.folders : [];
    const fs = [], ids = new Set();
    for (const f of src) {
      if (!f || typeof f.id !== "string" || !/^f\d{1,6}$/.test(f.id) || ids.has(f.id)) continue;
      const name = typeof f.name === "string" ? f.name.trim().slice(0, FOLDER_NAME_MAX) : "";
      fs.push({ id: f.id, name: name || "Cartella", parent: typeof f.parent === "string" ? f.parent : null });
      ids.add(f.id);
    }
    const byId = new Map(fs.map(f => [f.id, f]));
    for (const f of fs) {
      if (f.parent && !byId.has(f.parent)) f.parent = null;
      for (let x = f.parent, n = 0; x; x = byId.get(x) && byId.get(x).parent, n++)       // giro → alla radice
        if (x === f.id || n > fs.length) { f.parent = null; break; }
    }
    const place = {}, blk = new Set(out.blocks.map(b => b.id).concat((out.dbs || []).map(d => "db" + d.number)));   // DB: "db<n>"
    if (p.place && typeof p.place === "object")
      for (const [k, v] of Object.entries(p.place)) if (blk.has(k) && byId.has(v)) place[k] = v;
    if (fs.length) out.folders = fs;
    if (Object.keys(place).length) out.place = place;
    // blocchi di sistema già messi una volta nella loro cartella «Sys_…» (app.js sysFolders): lì non si rimettono
    const sp = Array.isArray(p.sysPlaced) ? p.sysPlaced.filter(k => typeof k === "string" && blk.has(k)) : [];
    if (sp.length) out.sysPlaced = sp;
  }
  // Accetta un programma v1, v2 o v3 e restituisce un progetto v3 pulito.
  // uscite: Q (O nei progetti di prima)
  const outsToQ = x => Array.isArray(x) ? x.map(outsToQ) : x && typeof x === "object"
    ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "ns" && v === "O" ? "Q" : outsToQ(v)])) : x;
  function migrate(p) {
    if (!p) return emptyProgram();
    p = outsToQ(p);
    const id = { uid: typeof p.uid === "string" && /^[0-9a-f]{8,32}$/.test(p.uid) ? p.uid : null,
                 name: typeof p.name === "string" ? p.name.trim().slice(0, 60) : "" };
    if (Array.isArray(p.blocks)) {
      const main = p.blocks.find(b => b.type === "main") || mainBlock();
      const su = p.blocks.find(b => b.type === "startup");
      const fcs = p.blocks.filter(b => b.type === "fc" && Number.isInteger(b.number) && b.number > 0)
                          .sort((a, b) => a.number - b.number)
                          .filter((b, i, arr) => i === 0 || arr[i - 1].number !== b.number);
      const out = { format: "mia-ir", version: 3, uid: id.uid, name: id.name,
               blocks: [mainBlock(migrateSegments(main.segments)),
                        ...(su ? [startupBlock(migrateSegments(su.segments))] : []),
                        // revisione 12-11: nome della FC sempre un testo, lungo al più come gli altri nomi dell'albero (finiva nella pagina com'era)
                        ...fcs.map(b => Object.assign(fcBlock(b.number, typeof b.name === "string" ? b.name.slice(0, FOLDER_NAME_MAX) : "", migrateSegments(b.segments), cleanIface(b.iface)),
                                                      TEXT_LANGS.includes(b.language) ? { language: b.language, text: String(b.text || "") } : {},
                                                      cleanIrq(b)))] };
      const st = cleanStructs(p.structs);
      if (st.length) out.structs = st;
      useStructs(out);
      out.dbs = withSysDb(cleanDbs(p.dbs));
      const mods = cleanModules(p.modules);
      if (mods.length) out.modules = mods;
      buzTypes(out);
      wlinkSync(out);
      const tx = cleanTexts(p.texts);
      if (tx) out.texts = tx;
      if (p.settings && p.settings.fcMode === "name") out.settings = { fcMode: "name" };   // impostazioni del programma
      migrateTree(p, out);
      return out;
    }
    if (!Array.isArray(p.segments)) return emptyProgram();
    return { format: "mia-ir", version: 3, uid: id.uid, name: id.name, blocks: [mainBlock(migrateSegments(p.segments))] };
  }

  // ── Pulizia della struttura dopo una modifica ─────────
  // - un parallelo con un solo ramo si "srotola" nella serie che lo contiene
  // - i rami vuoti vengono tolti
  // - un parallelo dentro un ramo che contiene solo quel parallelo si appiattisce
  function tidySeries(s) {
    const items = [];
    for (const it of s.items) {
      if (it.type === "Parallel") {
        const br = [];
        for (const b of it.branches) {
          tidySeries(b);
          if (!b.items.length) continue;
          // ramo che contiene solo un parallelo → i suoi rami salgono di livello
          if (b.items.length === 1 && b.items[0].type === "Parallel") br.push(...b.items[0].branches);
          else br.push(b);
        }
        if (br.length === 0) continue;
        if (br.length === 1) { items.push(...br[0].items); continue; }
        it.branches = br;
        items.push(it);
      } else if (it.type === "Open") {                    // ramo parallelo aperto (editor): vuoto sparisce
        tidySeries(it.branch);
        if (it.branch.items.length) items.push(it);
      } else items.push(it);
    }
    s.items = items;
    return s;
  }
  // Nodo di uscita (anche il rung stesso ha la forma di un nodo senza bobina):
  // - sotto-uscite senza bobina e senza figli vengono tolte
  // - un nodo con un solo figlio si fonde con il figlio (niente diramazioni inutili)
  function tidyNode(n) {
    n.series = tidySeries(n.series || series());
    if (n.outputs) {
      n.outputs = n.outputs.map(tidyNode).filter(c => c.coil || (c.outputs && c.outputs.length));
      // diramazione senza elementi davanti dentro un'altra: le sue uscite vanno allo stesso punto (stesso circuito; Denys
      // 21-11-2026, niente più «ragno» di diramazioni una dentro l'altra)
      n.outputs = n.outputs.flatMap(c => !c.coil && c.outputs && !c.series.items.length ? c.outputs : [c]);
      if (n.outputs.length === 1) {
        const c = n.outputs[0];
        n.series.items.push(...c.series.items);
        tidySeries(n.series);
        delete n.outputs;
        if (c.coil) n.coil = c.coil; else n.outputs = c.outputs;
      } else if (!n.outputs.length) delete n.outputs;
    }
    return n;
  }
  function tidyRung(r) {
    const root = tidyNode({ series: r.series || series(), outputs: r.outputs || [] });
    r.series = root.series;
    // il rung ha sempre una lista di uscite; con una sola uscita i contatti stanno nella parte comune
    r.outputs = root.coil ? [{ series: series(), coil: root.coil }] : (root.outputs || []);
    return r;
  }

  // Apre una diramazione nel nodo `n` alla posizione `index` della sua serie,
  // con una nuova uscita `leaf` in fondo. Quello che c'era dopo quel punto
  // (contatti + bobina o diramazioni) diventa il primo ramo, senza copie.
  function splitAt(n, index, leaf) {
    const tail = n.series.items.splice(index);
    if (!tail.length && n.outputs && n.outputs.length > 1) { n.outputs.push(leaf); return; }
    const first = { series: series(tail) };
    if (n.coil) { first.coil = n.coil; delete n.coil; }
    else first.outputs = n.outputs || [];
    n.outputs = [first, leaf];
  }

  // Visita tutte le bobine (foglie) sotto un nodo: fn(leaf, parent)
  function eachLeaf(n, fn, parent) {
    if (n.coil) fn(n, parent);
    (n.outputs || []).forEach(c => eachLeaf(c, fn, n));
  }

  // JSON senza i campi temporanei dell'editor ("_fresh" ecc.)
  const toJSON = p => JSON.stringify(p, (k, v) => k.startsWith("_") ? undefined : v);

  // Visita tutti i contatti di una serie (anche dentro i paralleli)
  function eachContact(s, fn) {
    for (const it of s.items) {
      if (it.type === "Contact") fn(it);
      else if (it.type === "Parallel") it.branches.forEach(b => eachContact(b, fn));
    }
  }

  // v3.1: visita ogni elemento del progetto (in ordine di programma): elementi delle serie
  // (anche nei paralleli) e bobine/box finali. fn(elemento, { block, coil: bool })
  function eachElement(project, fn) {
    const ser = (s, b) => (s.items || []).forEach(it => {
      if (it.type === "Parallel") it.branches.forEach(x => ser(x, b));
      else fn(it, { block: b, coil: false });
    });
    const node = (n, b) => { ser(n.series, b); if (n.coil) fn(n.coil, { block: b, coil: true }); (n.outputs || []).forEach(x => node(x, b)); };
    const rank = b => b.type === "main" ? -2 : b.type === "startup" ? -1 : b.number;
    const blocks = [...project.blocks].sort((a, b) => rank(a) - rank(b));
    blocks.forEach(b => b.segments.forEach(sg => sg.rungs.forEach(r => node(r, b))));
  }

  // v4.8: aree numeriche (MB, MW, MI, MD, MDI, MR) → campi di un DB «Merker» (ritentivo). MW3.5 → Merker.MW3.5.
  // info(chiave) → { name, comment } dalla tabella dei simboli (facoltativo): il nome diventa il nome del campo.
  // → { db, name, count } oppure null se il progetto non usa le aree numeriche.
  const AREA_T = { MB: "BYTE", MW: "WORD", MI: "INT", MD: "UDINT", MDI: "DINT", MR: "REAL" };
  const OP_KEYS = ["op", "a", "b", "c", "d", "e", "out"];
  const isArea = o => !!o && typeof o === "object" && !!AREA_T[o.ns] && Number.isInteger(o.idx);
  function convertAreas(p, info) {
    const used = new Map();
    const visit = it => {
      for (const k of OP_KEYS) if (isArea(it[k])) used.set(it[k].ns + it[k].idx, it[k]);
      if (it.args) for (const a of Object.values(it.args)) if (isArea(a)) used.set(a.ns + a.idx, a);
    };
    eachElement(p, visit);
    for (const m of p.modules || []) for (const r of [...(m.tx || []), ...(m.rx || [])]) if (isArea(r.op)) used.set(r.op.ns + r.op.idx, r.op);
    if (!used.size) return null;
    const ORDER = Object.keys(AREA_T);
    const list = [...used.values()].sort((x, y) => ORDER.indexOf(x.ns) - ORDER.indexOf(y.ns) || x.idx - y.idx);
    const dbs = p.dbs || (p.dbs = []);
    let n = 1; while (dbs.some(d => d.number === n)) n++;
    let name = "Merker", k = 2; while (dbs.some(d => d.name.toLowerCase() === name.toLowerCase())) name = "Merker" + k++;
    const fields = [], fname = new Map(), seen = new Set();
    for (const u of list) {
      const key = u.ns + u.idx, s = (info && info(key)) || {};
      let nm = s.name && NAME_RE.test(s.name) && !seen.has(s.name.toLowerCase()) && !(used.has(s.name.toUpperCase()) && s.name.toUpperCase() !== key) ? s.name : key;
      for (let j = 2; seen.has(nm.toLowerCase()); j++) nm = key + "_" + j;
      seen.add(nm.toLowerCase()); fname.set(key, nm);
      const f = { name: nm, type: AREA_T[u.ns] }, com = s.comment || (s.name && s.name !== nm ? s.name : "");
      if (com) f.comment = String(com).slice(0, 120);
      fields.push(f);
    }
    dbs.push({ number: n, name, retain: true, fields });
    dbs.sort((x, y) => x.number - y.number);
    const conv = o => { if (!isArea(o)) return o; const r = { ns: "DB", db: n, f: fname.get(o.ns + o.idx) }; if (o.bit != null) r.bit = o.bit; return r; };
    eachElement(p, it => {
      for (const kk of OP_KEYS) if (it[kk]) it[kk] = conv(it[kk]);
      if (it.args) for (const a of Object.keys(it.args)) it.args[a] = conv(it.args[a]);
    });
    for (const m of p.modules || []) for (const r of [...(m.tx || []), ...(m.rx || [])]) r.op = conv(r.op);
    return { db: n, name, count: fields.length };
  }

  const isCall = t => !!t && (t.type === "Call" || t.kind === "CALL");
  // impostazioni del programma (project.settings.fcMode): FC per numero («FC12 Carico12») o per nome («Carico12»)
  let fcMode = "num";
  const setFcMode = m => { fcMode = m === "name" ? "name" : "num"; };
  const blockLabel = b => b.type === "main" ? "Main" : b.type === "startup" ? "StartUp"
    : (k => b.name && b.name !== "FC" + b.number ? (fcMode === "name" ? b.name : `${k}${b.number} ${b.name}`) : `${k}${b.number}`)(isFB(b) ? "FB" : "FC");

  // ── Modbus (modulo 5, 01-11-2026; il 4 è il picoPlc): reti, richieste del master, mappe dello slave → DB «Modbus» (numero 1100) generata:
  //    richiesta «Inv1_stato» con 4 registri → Inv1_stato_0 … Inv1_stato_3 (WORD; coil e ingressi: BYTE, 8 per byte);
  //    mappa dello slave «Esposti» → Esposti_0 …; in fondo lo stato di ogni richiesta: <nome>_esito, <nome>_ok (WORD)
  const MODBUS_DB = 1100, MB_FC = [1, 2, 3, 4, 5, 6, 15, 16];
  const mbBits = fc => fc === 1 || fc === 2 || fc === 5 || fc === 15;
  function modbusFields(m) {
    const f = [], words = (bits, q) => bits ? Math.ceil(q / 8) : q;
    for (const r of (m && m.reqs) || []) {
      const bits = mbBits(r.fc), n = words(bits, r.fc === 5 || r.fc === 6 ? 1 : r.qty || 1);
      for (let k = 0; k < n; k++) f.push({ name: `${r.name}_${k}`.slice(0, 24), type: bits ? "BYTE" : "WORD", comment: `${r.ip || ""} id ${r.id} FC${r.fc} ${(r.addr || 0) + (bits ? k * 8 : k)}` });
    }
    for (const x of (m && m.maps) || []) {
      const bits = x.table === 0 || x.table === 1, n = words(bits, x.qty || 1);
      for (let k = 0; k < n; k++) f.push({ name: `${x.name}_${k}`.slice(0, 24), type: bits ? "BYTE" : "WORD", comment: `slave ${["coil", "ingressi", "holding", "input"][x.table]} ${(x.start || 0) + (bits ? k * 8 : k)}` });
    }
    for (const r of (m && m.reqs) || []) {
      f.push({ name: `${r.name}_esito`.slice(0, 24), type: "WORD", comment: "0 ok, 1..11 eccezione, 256 tempo scaduto, 257 collegamento, 258 risposta non valida, 259 WiFi non permesso" });
      f.push({ name: `${r.name}_ok`.slice(0, 24), type: "WORD", comment: "risposte buone" });
    }
    // comando dal programma (box MB_MASTER o contatti e bobine): indirizzo e quantità cambiabili, REQ, BUSY, DONE, ERR
    for (const r of (m && m.reqs) || []) {
      f.push({ name: `${r.name}_addr`, type: "WORD", init: r.addr || 0, comment: "primo indirizzo (dal programma)" },
             { name: `${r.name}_qty`, type: "WORD", init: r.qty || 1, comment: "quantità (dal programma, al massimo quella della tabella)" },
             { name: `${r.name}_req`, type: "BOOL", comment: "fronte di salita: richiesta (con «Ogni ms» = 0 solo così)" },
             { name: `${r.name}_busy`, type: "BOOL", comment: "richiesta in corso" },
             { name: `${r.name}_done`, type: "BOOL", comment: "ultima richiesta riuscita" },
             { name: `${r.name}_err`, type: "BOOL", comment: "ultima richiesta non riuscita (codice in _esito)" });
    }
    for (const x of (m && m.maps) || []) f.push({ name: `${x.name}_dr`.slice(0, 24), type: "BOOL", comment: "un master ha scritto (il programma lo rimette a 0)" });
    for (const n of (m && m.nets) || []) f.push({ name: `${n.name}_on`.slice(0, 24), type: "BOOL", init: true, comment: "rete accesa (box MB_CONFIG)" });
    return f;
  }
  // Istruzioni Modbus del programma (Denys 01-11-2026, «box macro» senza toccare la VM): FC generate da 900 in su, una per
  // richiesta (MB_<nome>: REQ → DONE, BUSY, ERR, STATUS), per registri dello slave (MBS_<nome>: ACK → DR) e per rete
  // (MBC_<nome>: ON). Leggono e scrivono i campi della DB Modbus; si trascinano da «Funzioni di sistema» e si chiamano
  // con una rung senza contatti (sempre). Rigenerate a ogni conferma della tabella Modbus.
  // ── L44: FC 800-899 degli interrupt dei progetti di prima (fino al 19-11-2026): dal 20-11 gli interrupt sono strutture
  // nella DB del dispositivo (IRQ_FIELDS), le FC si tolgono all'apertura (irqSync)
  const IRQ_FC_FIRST = 800, IRQ_FC_LAST = 899;
  const isIrqFc = b => !!(b && b.type === "fc" && b.irq && Number.isInteger(b.irq.slot));
  function cleanIrq(b) {
    const q = b && b.irq;
    if (!q || !Number.isInteger(q.slot) || q.slot < 0 || q.slot > IRQ_FC_LAST - IRQ_FC_FIRST) return {};
    const o = { slot: q.slot };
    if (["rise", "fall", "both"].includes(q.edge)) o.edge = q.edge;
    if (Number.isFinite(q.hz)) o.hz = q.hz;
    if (typeof q.pin === "string") o.pin = q.pin.slice(0, 32);
    if (q.gone) o.gone = true;
    return { irq: o };
  }
  // catalogo letto dal PLC → FC degli interrupt create o aggiornate. true = progetto cambiato
  // 20-11-2026 (Denys): niente più FC degli interrupt: una struttura nella DB del dispositivo. Le FC 800+ di prima si tolgono
  function irqSync(project) {
    if (!project || !Array.isArray(project.blocks)) return false;
    const n = project.blocks.length;
    project.blocks = project.blocks.filter(b => !isIrqFc(b));
    return project.blocks.length !== n;
  }
  // Seriale / RS485 impostata dal programma (Denys 22-12-2026): per ogni seriale della scheda un box SER_<nome> in «Funzioni di
  // sistema», con velocità e formato come parametri. FC generate 800-899 (il numero resta quello della prima volta); non per LoRa
  const isSerFc = b => !!b && b.type === "fc" && b.number >= IRQ_FC_FIRST && b.number <= IRQ_FC_LAST && !b.irq && /^SER_/.test(b.name || "");
  function serFc(n, port) {
    const db = f => ({ ns: "DB", db: HWDB_NUMBER, f: `${port}.${f}` }), L = v => ({ ns: "L", v });
    const out = coil => ({ series: { type: "Series", items: [] }, coil });
    const move = (from, to) => ({ series: { type: "Series", items: [] }, outputs: [out({ kind: "BOX", box: "MOVE", a: L(from), out: db(to) })] });
    const bit = (from, to) => ({ series: { type: "Series", items: [{ type: "Contact", negated: false, op: from }] }, outputs: [out({ kind: "coil", op: to })] });
    return fcBlock(n, `SER_${port}`.slice(0, 24), [{ id: 1, order: 0, language: "LD", rungs: [move("BAUD", "baud"), move("PARITY", "parita"), move("DATA", "bit_dati"),
      move("STOP", "bit_stop"), bit(L("ON"), db("configura")), bit(db("configurata"), L("DONE")), bit(db("conf_errata"), L("ERR"))] }],
      { in: [{ name: "ON", type: "BOOL", def: true, comment: "1: la porta usa questi parametri, 0: quelli di MiaConfig" }, { name: "BAUD", type: "UDINT", def: 9600, comment: "velocità, 300-1000000" },
             { name: "PARITY", type: "INT", def: 0, comment: "0 nessuna, 1 dispari, 2 pari" }, { name: "DATA", type: "INT", def: 8, comment: "bit di dati: 7 o 8 (Modbus RTU: 8)" },
             { name: "STOP", type: "INT", def: 1, comment: "bit di stop: 1 o 2" }],
        out: [{ name: "DONE", type: "BOOL", comment: "la porta lavora con questi parametri" }, { name: "ERR", type: "BOOL", comment: "parametri non validi: la porta resta com'era" }] });
  }
  // Buzzer (Denys 22-12-2026): one system FC for all the buzzers: ENABLE, FREQ (Hz) → OUT, a reference to a buzzer output of
  // the board or of a module, not any number. EN = 0: not executed, the output keeps its last value, like every block; with
  // two boxes on the same buzzer the last one executed wins
  const BUZ_FC = 899, BUZ_NAME = "BUZZER";
  const isBuzFc = b => !!b && b.type === "fc" && b.number >= IRQ_FC_FIRST && b.number <= IRQ_FC_LAST && b.name === BUZ_NAME;
  const buzRows = m => ((m && m.ro) || []).filter(r => isBuzId(r.res));
  // buzzer outputs of the project as operands: { ns: "DB", db, f }
  function buzzers(project) {
    const m = ((project && project.modules) || []).find(x => x.type === "io");
    return buzRows(m).map(r => ({ ns: "DB", db: r.dev ? (m.devdb || {})[r.dev] : HWDB_NUMBER, f: r.name })).filter(o => Number.isInteger(o.db));
  }
  const isBuzzer = (project, o) => !!o && o.ns === "DB" && o.bit == null && buzzers(project).some(b => b.db === o.db && b.f === o.f);
  function buzFc(n) {
    const L = v => ({ ns: "L", v });
    const move = (negated, from) => ({ series: { type: "Series", items: [{ type: "Contact", negated, op: L("ENABLE") }] },
      outputs: [{ series: { type: "Series", items: [] }, coil: { kind: "BOX", box: "MOVE", a: from, out: L("OUT") } }] });
    return fcBlock(n, BUZ_NAME, [{ id: 1, order: 0, language: "LD", rungs: [move(false, L("FREQ")), move(true, { k: 0 })] }],
      { in: [{ name: "ENABLE", type: "BOOL", def: true, comment: "1 = suona, 0 = tace" }, { name: "FREQ", type: "REAL", def: 2000, comment: "nota in Hz, 100-20000" }],
        out: [{ name: "OUT", type: OBZ, comment: "uscita buzzer della scheda o di un modulo" }] });
  }
  // projects made before the type OBZ: the fields of the buzzers and OUT of the FC were REAL. true = project changed
  function buzTypes(project) {
    let typed = false;
    for (const o of buzzers(project)) {
      const f = (((project.dbs || []).find(d => d.number === o.db) || {}).fields || []).find(x => x.name === o.f);
      if (f && f.type === "REAL") { f.type = OBZ; typed = true; }
    }
    for (const b of project.blocks.filter(isBuzFc)) for (const v of (b.iface && b.iface.out) || []) if (v.type === "REAL") { v.type = OBZ; typed = true; }
    return typed;
  }
  function buzSync(project) {
    const typed = buzTypes(project), old = project.blocks.filter(isBuzFc), want = buzzers(project).length > 0;
    if (old.length === (want ? 1 : 0)) return typed;
    project.blocks = project.blocks.filter(b => !isBuzFc(b));
    if (want) {
      let n = BUZ_FC; const used = new Set(project.blocks.map(b => b.number));
      while (used.has(n) && n > IRQ_FC_FIRST) n--;
      project.blocks.push(buzFc(n));
    }
    return true;
  }
  // system FCs made from the hardware of the board (serial ports, buzzers). true = project changed
  function hwFcSync(project) {
    if (!project || !Array.isArray(project.blocks)) return false;
    const s = serSync(project), b = buzSync(project);
    return s || b;
  }
  const isHwFc = b => isSerFc(b) || isBuzFc(b);
  // true = progetto cambiato
  function serSync(project) {
    if (!project || !Array.isArray(project.blocks)) return false;
    const m = (project.modules || []).find(x => x.type === "io"), hw = (project.dbs || []).find(d => d.number === HWDB_NUMBER);
    const ports = objsOf(m, "").filter(o => o.k === "ser" && !/^lora/.test(o.id)).map(objName)
      .filter(n => hw && (hw.fields || []).some(f => f.name === n && f.type === "SER"));
    const old = project.blocks.filter(isSerFc), used = new Set(project.blocks.filter(b => !isSerFc(b)).map(b => b.number)), made = [];
    const prev = p => old.find(b => b.name === `SER_${p}`.slice(0, 24));
    for (const p of ports) if (prev(p)) used.add(prev(p).number);
    let n = IRQ_FC_FIRST;
    for (const p of ports) {
      let k = prev(p) && prev(p).number;
      if (!k) { while (used.has(n)) n++; k = n; used.add(k); }
      if (k <= IRQ_FC_LAST) made.push(Object.assign(serFc(k, p), prev(p) ? { id: prev(p).id } : {}));
    }
    const names = l => JSON.stringify(l.map(b => [b.number, b.name]));
    if (names(old) === names(made)) return false;
    project.blocks = project.blocks.filter(b => !isSerFc(b)).concat(made);
    return true;
  }
  const MB_FC_FIRST = 900, MB_FC_LAST = 999;
  const isMbFc = b => b && b.type === "fc" && b.number >= MB_FC_FIRST && b.number <= MB_FC_LAST && /^MB[SC]?_/.test(b.name || "");
  function mbFcs(m) {
    const db = f => ({ ns: "DB", db: MODBUS_DB, f: f.slice(0, 24) }), L = v => ({ ns: "L", v });
    const r1 = (from, to, kind) => ({ series: { type: "Series", items: [{ type: "Contact", negated: false, op: from }] },
                                      outputs: [{ series: { type: "Series", items: [] }, coil: { kind: kind || "coil", op: to } }] });
    const move = (from, to) => ({ series: { type: "Series", items: [] }, outputs: [{ series: { type: "Series", items: [] }, coil: { kind: "BOX", box: "MOVE", a: from, out: to } }] });
    const seg = rungs => [{ id: 1, order: 0, language: "LD", rungs }];
    const out = []; let n = MB_FC_FIRST;
    const STATUS_T = "0 ok, 1-11 eccezione, 256 tempo, 257 non collegato, 258 risposta non valida, 259 WiFi non permesso";
    // dispositivi (Denys 02-11-2026): una FC per dispositivo, MB_<dispositivo>. REQ fa partire tutti i suoi registri;
    // DONE = tutti riusciti, BUSY / ERR = almeno uno, STATUS = esito del primo registro con errore (0 = tutto bene).
    // Un registro da solo: i suoi campi della DB Modbus (<dispositivo>_<registro>_req, _done…)
    const ct = op => ({ type: "Contact", negated: false, op });
    const coil = (items, to) => ({ series: { type: "Series", items }, outputs: [{ series: { type: "Series", items: [] }, coil: { kind: "coil", op: to } }] });
    const any = names => names.length === 1 ? [ct(db(names[0]))] : [{ type: "Parallel", branches: names.map(f => ({ type: "Series", items: [ct(db(f))] })) }];
    if (m && m.devs) {
      for (const d of m.devs) {
        const regs = (d.regs || []).map(g => `${d.name}_${g.name}`);
        if (!regs.length) continue;
        const rungs = [...regs.map(r => r1(L("REQ"), db(`${r}_req`))),
          coil(regs.map(r => ct(db(`${r}_done`))), L("DONE")), coil(any(regs.map(r => `${r}_busy`)), L("BUSY")), coil(any(regs.map(r => `${r}_err`)), L("ERR")),
          move({ k: 0 }, L("STATUS")),
          ...regs.slice().reverse().map(r => ({ series: { type: "Series", items: [ct(db(`${r}_err`))] },        // il primo con errore vince
                                                outputs: [{ series: { type: "Series", items: [] }, coil: { kind: "BOX", box: "MOVE", a: db(`${r}_esito`), out: L("STATUS") } }] }))];
        out.push(fcBlock(n++, `MB_${d.name}`.slice(0, 24), seg(rungs),
          { in: [{ name: "REQ", type: "BOOL", comment: "fronte di salita: partono tutti i registri del dispositivo" }],
            out: [{ name: "DONE", type: "BOOL", comment: "tutti i registri riusciti" }, { name: "BUSY", type: "BOOL", comment: "almeno un registro in corso" },
                  { name: "ERR", type: "BOOL", comment: "almeno un registro con errore" }, { name: "STATUS", type: "WORD", comment: "esito del primo registro con errore: " + STATUS_T }] }));
      }
    } else for (const r of (m && m.reqs) || []) out.push(fcBlock(n++, `MB_${r.name}`.slice(0, 24), seg([
      r1(L("REQ"), db(`${r.name}_req`)), r1(db(`${r.name}_done`), L("DONE")), r1(db(`${r.name}_busy`), L("BUSY")),
      r1(db(`${r.name}_err`), L("ERR")), move(db(`${r.name}_esito`), L("STATUS"))]),
      { in: [{ name: "REQ", type: "BOOL", comment: "fronte di salita: parte la richiesta" }],
        out: [{ name: "DONE", type: "BOOL" }, { name: "BUSY", type: "BOOL" }, { name: "ERR", type: "BOOL" }, { name: "STATUS", type: "WORD", comment: "0 ok, 1-11 eccezione, 256 tempo, 257 non collegato, 258 risposta non valida, 259 WiFi non permesso" }] }));
    for (const x of (m && m.maps) || []) out.push(fcBlock(n++, `MBS_${x.name}`.slice(0, 24), seg([
      r1(db(`${x.name}_dr`), L("DR")), r1(L("ACK"), db(`${x.name}_dr`), "reset")]),
      { in: [{ name: "ACK", type: "BOOL", comment: "1: DR torna a 0" }], out: [{ name: "DR", type: "BOOL", comment: "un master ha scritto" }] }));
    for (const x of (m && m.nets) || []) out.push(fcBlock(n++, `MBC_${x.name}`.slice(0, 24), seg([r1(L("ON"), db(`${x.name}_on`))]),
      { in: [{ name: "ON", type: "BOOL", comment: "rete accesa" }] }));
    return out.filter(b => b.number <= MB_FC_LAST);
  }
  // Registri con l'indirizzo vero (Denys 02-11-2026): 1-9999 / 000001 coil, 10001 / 100001 ingressi, 30001 / 300001 input,
  // 40001 / 400001 holding (5 cifre fino a 9999, 6 cifre fino a 65536). Tabelle: 0 coil, 1 ingressi discreti, 2 holding, 3 input
  const MB_BASE = [0, 1, 4, 3];
  function mbParseReg(t) {
    const s = String(t ?? "").trim();
    if (!/^\d{1,6}$/.test(s)) return { err: "registro: un numero come 40001, 400001, 30001, 10001 o 1" };
    const six = s.length === 6, v = +s, base = six ? Math.floor(v / 100000) : s.length === 5 ? Math.floor(v / 10000) : 0;
    const n = six ? v % 100000 : s.length === 5 ? v % 10000 : v, table = MB_BASE.indexOf(base);
    if (table < 0) return { err: `registro ${s}: deve cominciare con 0, 1, 3 o 4 (coil, ingressi, input, holding)` };
    if (n < 1 || n > (six ? 65536 : 9999)) return { err: `registro ${s}: fuori dai limiti` };
    return { table, addr: n - 1 };
  }
  const mbRegText = (table, addr) => {
    const b = MB_BASE[table] || 0, n = (+addr || 0) + 1;   // revisione 12-11: sempre cifre, anche con un indirizzo che non è un numero
    return n <= 9999 ? (b ? String(b * 10000 + n) : String(n).padStart(5, "0")) : String(b * 100000 + n).padStart(6, "0");
  };
  // funzione Modbus da tabella e verso: ingressi discreti e input si leggono soltanto
  const mbFcOf = (table, w, qty) => w ? (table === 0 ? (qty > 1 ? 15 : 5) : table === 2 ? (qty > 1 ? 16 : 6) : 0)
                                         : [1, 2, 3, 4][table];
  const mbTableOfFc = fc => ({ 1: 0, 5: 0, 15: 0, 2: 1, 3: 2, 6: 2, 16: 2, 4: 3 })[fc] ?? 2;
  // progetti di prima (reti e richieste): richieste raggruppate per dispositivo (IP, id, rete) → m.devs
  function modbusDevs(m) {
    if (!m || m.devs) return;
    const devs = [];
    for (const r of m.reqs || []) {
      const n = (m.nets || []).find(x => x.name === r.net) || {};
      const key = `${r.ip}|${r.id}|${n.port || 502}|${n.timeout || 500}`;
      let d = devs.find(x => x.key === key);
      const us = (r.name || "").indexOf("_"), dn = us > 0 ? r.name.slice(0, us) : "";
      if (!d) { d = { key, name: dn || `Disp${devs.length + 1}`, ip: r.ip, id: r.id, port: n.port || 502, timeout: n.timeout || 500, regs: [] }; devs.push(d); }
      d.regs.push({ name: (us > 0 && dn === d.name ? r.name.slice(us + 1) : r.name) || `Reg${d.regs.length + 1}`, reg: mbRegText(mbTableOfFc(r.fc), r.addr),
                    w: [5, 6, 15, 16].includes(r.fc), qty: r.qty || 1, period: r.period ?? 500, ...(r.keep ? { keep: true } : {}), ...(r.comment ? { comment: r.comment } : {}) });
    }
    devs.forEach(d => delete d.key);
    m.devs = devs;
  }
  // dispositivi e registri → reti e richieste del firmware (formato di sempre): una rete master per ogni porta / tempo
  // massimo diversi (al più 4 reti in tutto), lo slave con porta e id del progetto MiaConfig (m.caps, dal PLC)
  function modbusExpand(m) {
    if (!m || !m.devs) return;
    const caps = m.caps || {}, nets = [], reqs = [];
    for (const d of m.devs) {
      let n = nets.find(x => x.port === (d.port || 502) && x.timeout === (d.timeout || 500));
      if (!n) { n = { name: nets.length ? `Master${nets.length + 1}` : "Master", type: caps.rtu_master ? "rtu" : "tcp", role: "master", port: d.port || 502, id: 1, timeout: d.timeout || 500 }; nets.push(n); }
      for (const g of d.regs || []) {
        const p = mbParseReg(g.reg), t = p.err ? 2 : p.table;
        reqs.push({ name: `${d.name}_${g.name}`, net: n.name, ip: d.ip, id: d.id, fc: mbFcOf(t, !!g.w, g.qty || 1) || 3, addr: p.err ? 0 : p.addr,
                    qty: g.qty || 1, period: g.period ?? 500, ...(g.w && g.keep ? { keep: true } : {}), ...(g.comment ? { comment: g.comment } : {}) });
      }
    }
    if ((m.maps || []).length) {
      nets.push({ name: "Slave", type: caps.rtu && !caps.rtu_master ? "rtu" : "tcp", role: "slave", port: caps.port || 502, id: caps.id || 1, timeout: 500 });
      for (const x of m.maps) x.net = "Slave";
    }
    m.nets = nets; m.reqs = reqs;
  }
  // FB: DB d'istanza 3000…3999, uno per chiamata (il numero resta sulla chiamata: i valori seguono la chiamata anche
  // se si spostano i network). Campi = le STATIC della FB, valore iniziale = il loro default
  const FB_DB_FIRST = 3000, FB_DB_LAST = 3999;
  const isFB = b => !!b && b.type === "fc" && !!(b.iface && (b.iface.static || []).length);
  function fbSync(project) {
    const fbs = new Map((project.blocks || []).filter(isFB).map(b => [b.number, b]));
    const used = new Set(), calls = [];
    eachElement(project, it => { if (isCall(it) && fbs.has(it.fc)) calls.push(it); else if (isCall(it)) delete it.inst; });
    for (const c of calls) {                              // numeri già dati e non ripetuti (una rung copiata ne prende uno nuovo)
      if (Number.isInteger(c.inst) && c.inst >= FB_DB_FIRST && c.inst <= FB_DB_LAST && !used.has(c.inst)) used.add(c.inst);
      else c.inst = null;
    }
    let nx = FB_DB_FIRST;
    for (const c of calls) if (c.inst == null) { while (used.has(nx)) nx++; c.inst = nx; used.add(nx); }
    const old = new Map((project.dbs || []).filter(d => Number.isInteger(d.inst)).map(d => [d.number, d]));
    const dbs = (project.dbs || []).filter(d => !Number.isInteger(d.inst));
    const k = new Map();
    for (const c of calls.sort((a, b) => a.inst - b.inst)) {
      const fb = fbs.get(c.fc), n = (k.get(c.fc) || 0) + 1;
      k.set(c.fc, n);
      const base = (fb.name && fb.name !== "FC" + fb.number ? fb.name : "FB" + fb.number).slice(0, 18);
      // DB d'istanza (Denys 20-11-2026): IN, OUT e STATIC della FB (IN_OUT no: sono di chi chiama)
      const fields = ["in", "out", "static"].flatMap(dir => (fb.iface[dir] || []).map(v => Object.assign({ name: v.name, type: v.type },
        Number.isInteger(v.lo) ? { lo: v.lo, hi: v.hi } : {}, v.def !== undefined && dir !== "out" ? { init: v.def } : {}, v.comment ? { comment: v.comment } : {},
        dir === "static" && v.retain ? { retain: true } : {})));   // STATIC ritentiva: il suo campo del DB d'istanza
      const o = old.get(c.inst);
      // nome scelto dall'utente (Denys 20-11-2026): resta; altrimenti «<nome della FB>_<n>»
      const keep = o && o.nameSet && o.inst === fb.number;
      dbs.push(Object.assign({ number: c.inst, name: keep ? o.name : `${base}_${n}`, retain: !!(o && o.retain), inst: fb.number, fields }, keep ? { nameSet: true } : {}));
    }
    project.dbs = dbs.sort((a, b) => a.number - b.number);
  }
  function modbusSync(project) {
    const m = (project.modules || []).find(x => x.type === "modbus");
    if (m) { modbusDevs(m); modbusExpand(m); }
    project.dbs = (project.dbs || []).filter(d => d.number !== MODBUS_DB);
    project.blocks = (project.blocks || []).filter(b => !isMbFc(b));
    if (m && ((m.reqs || []).length || (m.maps || []).length)) {
      project.dbs.push({ number: MODBUS_DB, name: "Modbus", retain: false, fields: modbusFields(m) });
      project.dbs.sort((a, b) => a.number - b.number);
      project.blocks.push(...mbFcs(m));
    }
  }

  // ── L36 (17-11-2026): verifica web/PLC di un blocco (note/specifica-verifica-web-plc.md) ──
  // Firma logica di un network: elementi, operandi, collegamenti, parametri delle chiamate. Senza posizione, id interni,
  // titoli, commenti, memoria dei fronti (mem) e DB d'istanza (inst): li dà l'editor, non sono la logica.
  const SIG_SKIP = new Set(["id", "order", "title", "comment", "mem", "inst"]);
  function sigClean(x) {
    if (Array.isArray(x)) return x.map(sigClean);
    if (!x || typeof x !== "object") return x;
    const o = {};
    for (const k of Object.keys(x).sort()) if (!SIG_SKIP.has(k) && k[0] !== "_") o[k] = sigClean(x[k]);
    return o;
  }
  const netSig = seg => JSON.stringify(sigClean({ language: (seg && seg.language) || "LD", rungs: (seg && seg.rungs) || [] }));
  const ifaceSig = b => JSON.stringify(sigClean(cleanIface(b && b.iface) || {}));
  // elementi di un network (contatti, box, bobine, chiamate…; dei paralleli solo i rami) con la loro firma
  function netElements(seg) {
    const out = [];
    const ser = s => ((s && s.items) || []).forEach(it => {
      if (it.type === "Parallel") (it.branches || []).forEach(ser); else out.push({ obj: it, sig: JSON.stringify(sigClean(it)) });
    });
    const node = n => { ser(n.series); if (n.coil) out.push({ obj: n.coil, sig: JSON.stringify(sigClean(n.coil)) }); (n.outputs || []).forEach(node); };
    ((seg && seg.rungs) || []).forEach(node);
    return out;
  }
  // elementi diversi fra due network: quelli di un lato che l'altro non ha (stesso elemento contato una volta per volta)
  function netElementDiff(a, b) {
    const ea = netElements(a), eb = netElements(b), cnt = new Map();
    for (const e of eb) cnt.set(e.sig, (cnt.get(e.sig) || 0) + 1);
    const onlyA = [];
    for (const e of ea) { const c = cnt.get(e.sig) || 0; if (c) cnt.set(e.sig, c - 1); else onlyA.push(e.obj); }
    const left = new Map();
    for (const e of ea) left.set(e.sig, (left.get(e.sig) || 0) + 1);
    const onlyB = [];
    for (const e of eb) { const c = left.get(e.sig) || 0; if (c) left.set(e.sig, c - 1); else onlyB.push(e.obj); }
    return { a: onlyA, b: onlyB };
  }
  // web e PLC: network uguali (allineati con la sottosequenza comune più lunga: un network inserito o tolto non rende
  // diversi quelli dopo), spostati (uguali ma in un altro posto) e gruppi diversi { web: [i], plc: [j], after: i prima }
  function verifyPlan(webSegs, plcSegs) {
    const a = (webSegs || []).map(netSig), b = (plcSegs || []).map(netSig), n = a.length, m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const same = [], groups = [];
    let g = null, last = -1;
    for (let i = 0, j = 0; i < n || j < m; ) {
      if (i < n && j < m && a[i] === b[j]) { same.push([i, j]); g = null; last = i; i++; j++; continue; }
      if (!g) { g = { web: [], plc: [], after: last }; groups.push(g); }
      if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { g.plc.push(j); j++; }
      else { g.web.push(i); last = i; i++; }
    }
    const moved = [];
    for (const gw of groups) for (const wi of [...gw.web]) {
      for (const gp of groups) {
        const k = gp.plc.findIndex(pj => b[pj] === a[wi]);
        if (k < 0) continue;
        moved.push({ web: wi, plc: gp.plc[k] });
        gp.plc.splice(k, 1); gw.web.splice(gw.web.indexOf(wi), 1);
        break;
      }
    }
    return { same, moved, groups: groups.filter(x => x.web.length || x.plc.length),
             key: x => x.web.map(i => a[i]).join("\n") + "\n|\n" + x.plc.map(j => b[j]).join("\n") };
  }

  // Impostazioni del bus µLink in binario (/bus.bin, bus_master.cpp apply_cfg; Denys 13-11-2026): le fa l'editor, il PLC le
  // tiene e le usa come sono. Little-endian. Intestazione 16 B: "MIAB", versione 1, flag 0, periodo, tenuta (u16 ms), cicli
  // buoni, moduli (u8), gap_us (u16), 0. Per modulo 32 B: stazione, flag (bit0 dispositivo abbinato, bit1 «auto», bit2 «Accetta
  // senza chiave», L3), MAC[6],
  // nome[16], CRC del catalogo (u32), byte del catalogo (u16), 0; poi il catalogo come nel frame CATALOG. In fondo CRC-32.
  const BUS_BIN_VER = 1;
  let crcTab = null;
  function busCrc(u8) {
    if (!crcTab) { crcTab = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTab[n] = c >>> 0; } }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = crcTab[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  const busTxt = (s, max) => { const b = new TextEncoder().encode(String(s || "")); return b.length > max ? b.slice(0, max) : b; };
  // un punto del catalogo { id, name, t, dir, i | c, b } → byte del frame CATALOG
  function busCatPoint(p) {
    const real = p.t === "real", typed = real && Number.isInteger(p.c) && p.c > 0;
    const id = busTxt(p.id, 23), nm = busTxt(p.name, 16);
    return [(real ? 1 : 0) | (p.dir === "out" ? 2 : 0) | (typed ? 4 : 0), (typed ? p.b : p.i) & 0xFF, ...(typed ? [p.c & 0xFF] : []),
            id.length, ...id, nm.length, ...nm];
  }
  // { period, hold, good, gap_us, modules: [{ station, name, mac, auto, crc, cat }] } → Uint8Array (/bus.bin)
  function busBin(cfg) {
    const out = [], u16 = v => [v & 0xFF, (v >> 8) & 0xFF], u32 = v => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24];
    const mods = cfg.modules || [];
    out.push(0x4D, 0x49, 0x41, 0x42, BUS_BIN_VER, 0, ...u16(+cfg.period || 15), ...u16(+cfg.hold || 300), (+cfg.good || 3) & 0xFF,
             mods.length & 0xFF, ...u16(+cfg.gap_us || 0), 0, 0);
    for (const m of mods) {
      const cat = (m.cat || []).flatMap(busCatPoint);
      const mac = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(m.mac || "") ? m.mac.split(":").map(x => parseInt(x, 16)) : [0, 0, 0, 0, 0, 0];
      const nm = busTxt(m.name, 16);
      out.push(m.station & 0xFF, (mac.some(x => x) ? 1 : 0) | (m.auto ? 2 : 0) | (m.nokey ? 4 : 0), ...mac, ...nm, ...new Array(16 - nm.length).fill(0),
               ...u32(parseInt(m.crc || "0", 16) >>> 0), ...u16(cat.length), 0, 0, ...cat);
    }
    const b = new Uint8Array(out.length + 4);
    b.set(out);
    new DataView(b.buffer).setUint32(out.length, busCrc(b.subarray(0, out.length)), true);
    return b;
  }
  // Uint8Array (/bus.bin) → lo stesso oggetto di busBin; errore se il file non è intero
  function busParse(b) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), dec = new TextDecoder();
    const bad = m => { throw new Error("impostazioni del bus: " + m); };
    if (b.length < 20 || dec.decode(b.subarray(0, 4)) !== "MIAB") bad("non valide");
    if (b[4] !== BUS_BIN_VER) bad("versione " + b[4]);
    if (dv.getUint32(b.length - 4, true) !== busCrc(b.subarray(0, b.length - 4))) bad("rovinate (CRC)");
    const cfg = { period: dv.getUint16(6, true), hold: dv.getUint16(8, true), good: b[10], gap_us: dv.getUint16(12, true), modules: [] };
    let p = 16;
    for (let k = 0; k < b[11]; k++) {
      if (p + 32 > b.length - 4) bad("tagliate");
      const cl = dv.getUint16(p + 28, true), end = p + 32 + cl;
      if (end > b.length - 4) bad("tagliate");
      const nm = b.subarray(p + 8, p + 24), z = nm.indexOf(0);
      const m = { station: b[p], name: dec.decode(z < 0 ? nm : nm.subarray(0, z)), auto: !!(b[p + 1] & 2), nokey: !!(b[p + 1] & 4),
                  mac: b[p + 1] & 1 ? [...b.subarray(p + 2, p + 8)].map(x => x.toString(16).padStart(2, "0")).join(":") : "",
                  crc: dv.getUint32(p + 24, true).toString(16).padStart(8, "0"), cat: [] };
      for (let q = p + 32; q < end; ) {
        const ty = b[q], typed = !!(ty & 4), h = typed ? 3 : 2;
        if (q + h + 2 > end) bad("catalogo tagliato");
        const il = b[q + h], nl = b[q + h + 1 + il];
        if (q + h + 2 + il + nl > end) bad("catalogo tagliato");
        const pt = { id: dec.decode(b.subarray(q + h + 1, q + h + 1 + il)), name: dec.decode(b.subarray(q + h + 2 + il, q + h + 2 + il + nl)),
                     t: ty & 1 ? "real" : "bit", dir: ty & 2 ? "out" : "in" };
        if (typed) { pt.c = b[q + 2]; pt.b = b[q + 1]; } else pt.i = b[q + 1];
        m.cat.push(pt);
        q += h + 2 + il + nl;
      }
      cfg.modules.push(m);
      p = end;
    }
    if (p !== b.length - 4) bad("tagliate");
    return cfg;
  }
  const b64enc = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const b64dec = s => Uint8Array.from(atob(String(s || "").trim()), c => c.charCodeAt(0));
  window.EspIR = { sysDbUpdate, IRQ_FC_FIRST, IRQ_FC_LAST, isIrqFc, irqSync, isSerFc, serSync, isBuzFc, OBZ, isHwFc, isBuzzer, buzzers, hwFcSync, OBJ_T, OBJ_KIND, OBJ_LABEL, objName, objsOf, IRQ_FIELDS, CNT_FIELDS, LCNT_FIELDS, SER_FIELDS, CANM_FIELDS, IR_FIELDS, SDLOG_FIELDS, FRAM_FIELDS, EEPROM_FIELDS, netSig, ifaceSig, netElements, netElementDiff, verifyPlan, busBin, busParse, b64enc, b64dec, baseType, STRUCT_RE, TIMER_FIELDS, DTL_FIELDS, FIXED_STRUCTS, isStruct, useStructs, structFields, structLabel, memberOf, cleanStructs, TEXT_LANGS, hwLayout, WLINK_DB, WLINK_MAX, WLINK_FIELDS, wlinkOf, wlinkText, wlinkRows, wlinkSync, wlinkCheck, wlinkBin, wlinkNameOk, MODBUS_DB, MB_FC, isFB, fbSync, FB_DB_FIRST, modbusSync, modbusFields, modbusDevs, modbusExpand, mbParseReg, mbRegText, mbFcOf, isMbFc, SYS_DB_NUMBER, withSysDb, cleanModules, DATA_NAME_RE, IO_LISTS, IO_MODES, HWDB_NUMBER, IO_VAL_BYTES, IO_VAL_W, ioTyped, ioValType, ioThr, ioThrName, ioValSpan, ioValText, convertAreas, AREA_T, TYPES, TYPE_W, TYPE_T, VIEW_T, VIEW_NAME, VIEW_W, typeRange, DIRS, NAME_RE, DB_SIZE, LS_SIZE, FRAME_MAX, cleanVal, cleanIface, cleanDbs, layoutVars, layoutIface, layoutDbs,
                   newUid, FOLDER_NAME_MAX, TITLE_MAX, COMMENT_MAX, series, contact, parallel, coil, rung, emptyProgram, migrate, mainBlock, startupBlock, fcBlock, effectToInline, inlineToCoil, EFFECT_COIL, isCall, blockLabel,
                   tidySeries, tidyNode, tidyRung, splitAt, eachLeaf, toJSON, eachContact, eachElement, setFcMode };
})();
