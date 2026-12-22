// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// HMI lite (H27) in the PLC editor: colour codes, part codec, drawing and page compiler of hmilite.bin version 2
// (format: MIAProgress/note/hmi-lite-formato.md, part 8). Codec and writer come from MiaHmi-idf/main/www/hmilite.js (v1).
// The browser does the heavy work: it draws every object in every state, quantizes, cuts the parts and compresses them;
// the board only pastes ready parts.
// Version 2: header field at byte 16 = CRC-32 of the PLC program (crc32 of the Download package, /api/plc/status); every variable is
// a 7-byte address { u8 area (0 I, 1 Q, 2 M, 3 DB; 0xFF none), u8 bit (0..7; 0xFF not a bit), u8 type (EspIR.VIEW_T),
// u32 offset in bytes (DB: in the DB area, as dbRead) }.
// Choices where the spec leaves freedom: part data last in the file; a STATE with no variable (static blinking object)
// has area 0xFF and one state; the default state of a list («no value matches») has value NaN.
(function (root) {
  'use strict';

  // ---------- 8-bit colour code: (r << 6) | (g << 4) | (b << 2) | l ----------
  const chan = (c, l) => Math.round(255 * Math.pow((c / 3) * ((l + 1) / 4), 1 / 2.2));
  const RGB = new Uint8Array(256 * 3), LUT = new Uint16Array(256);
  for (let k = 0; k < 256; k++) {
    const l = k & 3, r = chan((k >> 6) & 3, l), g = chan((k >> 4) & 3, l), b = chan((k >> 2) & 3, l);
    RGB[k * 3] = r; RGB[k * 3 + 1] = g; RGB[k * 3 + 2] = b;
    LUT[k] = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
  }
  const cache = new Map();
  function quantize(r, g, b) {                    // code with the minimum RGB distance (ties: the lowest code)
    const key = (r << 16) | (g << 8) | b;
    let c = cache.get(key);
    if (c !== undefined) return c;
    let best = 0, bd = Infinity;
    for (let k = 0; k < 256; k++) {
      const dr = RGB[k * 3] - r, dg = RGB[k * 3 + 1] - g, db = RGB[k * 3 + 2] - b, d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; best = k; }
    }
    if (cache.size > 200000) cache.clear();
    cache.set(key, best);
    return best;
  }
  function nearestIn(code, set) {                 // nearest code of a set (removes the anti-aliasing of edges and texts)
    let best = code, bd = Infinity;
    for (const k of set) {
      const dr = RGB[k * 3] - RGB[code * 3], dg = RGB[k * 3 + 1] - RGB[code * 3 + 1], db = RGB[k * 3 + 2] - RGB[code * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  function parseColor(s) {                        // #rgb, #rrggbb, rgb() -> [r, g, b] or null
    if (typeof s !== 'string') return null;
    s = s.trim().toLowerCase();
    let m = /^#([0-9a-f]{3})$/.exec(s);
    if (m) return [...m[1]].map(c => parseInt(c + c, 16));
    m = /^#([0-9a-f]{6})$/.exec(s);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
    return m ? [+m[1], +m[2], +m[3]].map(v => Math.min(255, v)) : null;
  }
  const to565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
  const codeOf = (s, depth) => { const c = parseColor(s); return !c ? null : depth === 16 ? to565(c[0], c[1], c[2]) : quantize(c[0], c[1], c[2]); };
  // RGBA (w x h) -> codes; keep: codes to snap to; free(x, y): no snapping there (images). Depth 16: RGB565, no snapping
  function quantizeRgba(data, w, h, keep, free, depth) {
    if (depth === 16) {
      const o16 = new Uint16Array(w * h);
      for (let i = 0, p = 0; i < w * h; i++, p += 4) o16[i] = to565(data[p], data[p + 1], data[p + 2]);
      return o16;
    }
    const out = new Uint8Array(w * h), snap = keep && keep.size ? new Map() : null;
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      let c = quantize(data[p], data[p + 1], data[p + 2]);
      if (snap && !keep.has(c) && !(free && free(i % w, (i / w) | 0))) {
        let s = snap.get(c);
        if (s === undefined) { s = nearestIn(c, keep); snap.set(c, s); }
        c = s;
      }
      out[i] = c;
    }
    return out;
  }

  // ---------- part codec: 8x8 tiles, quadtree 8/4/2/1, shape bits + colour bytes (u16 LE with depth 16) ----------
  function encodePart(codes, w, h, depth) {
    const shape = [], colors = [], c16 = depth === 16;
    let acc = 0, nb = 0;
    const bit = b => { acc = (acc << 1) | b; if (++nb === 8) { shape.push(acc); acc = 0; nb = 0; } };
    const put = c => (c16 ? colors.push(c & 0xFF, c >> 8) : colors.push(c));
    function node(x, y, s) {
      const c0 = codes[y * w + x];
      if (s === 1) { put(c0); return; }
      const x1 = Math.min(x + s, w), y1 = Math.min(y + s, h);
      let uni = true;
      for (let yy = y; yy < y1 && uni; yy++) for (let xx = x; xx < x1; xx++) if (codes[yy * w + xx] !== c0) { uni = false; break; }
      if (uni) { bit(0); put(c0); return; }
      bit(1);
      const t = s >> 1;
      node(x, y, t);
      if (x + t < w) node(x + t, y, t);
      if (y + t < h) node(x, y + t, t);
      if (x + t < w && y + t < h) node(x + t, y + t, t);
    }
    for (let ty = 0; ty < h; ty += 8) for (let tx = 0; tx < w; tx += 8) node(tx, ty, 8);
    if (nb) shape.push(acc << (8 - nb));
    const out = new Uint8Array(12 + shape.length + colors.length), dv = new DataView(out.buffer);
    dv.setUint16(0, w, true); dv.setUint16(2, h, true);
    dv.setUint32(4, shape.length, true); dv.setUint32(8, colors.length, true);
    out.set(shape, 12); out.set(colors, 12 + shape.length);
    return out;
  }
  function decodePart(buf, off, depth) {          // part data at off -> { w, h, codes, size }
    off = off || 0;
    const c16 = depth === 16, dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const w = dv.getUint16(off, true), h = dv.getUint16(off + 2, true), ns = dv.getUint32(off + 4, true), nc = dv.getUint32(off + 8, true);
    const s0 = off + 12, c0 = s0 + ns, codes = c16 ? new Uint16Array(w * h) : new Uint8Array(w * h);
    let bi = 0, ci = 0;
    const bit = () => { if (bi >= ns * 8) throw new Error('E_SHAPE'); const b = (buf[s0 + (bi >> 3)] >> (7 - (bi & 7))) & 1; bi++; return b; };
    const col = () => {
      if (ci + (c16 ? 2 : 1) > nc) throw new Error('E_COLOUR');
      const c = c16 ? buf[c0 + ci] | (buf[c0 + ci + 1] << 8) : buf[c0 + ci];
      ci += c16 ? 2 : 1;
      return c;
    };
    function node(x, y, s) {
      if (s === 1) { codes[y * w + x] = col(); return; }
      if (!bit()) {
        const c = col(), x1 = Math.min(x + s, w), y1 = Math.min(y + s, h);
        for (let yy = y; yy < y1; yy++) codes.fill(c, yy * w + x, yy * w + x1);
        return;
      }
      const t = s >> 1;
      node(x, y, t);
      if (x + t < w) node(x + t, y, t);
      if (y + t < h) node(x, y + t, t);
      if (x + t < w && y + t < h) node(x + t, y + t, t);
    }
    for (let ty = 0; ty < h; ty += 8) for (let tx = 0; tx < w; tx += 8) node(tx, ty, 8);
    if (ci !== nc || Math.ceil(bi / 8) !== ns) throw new Error('E_STREAMS');
    return { w, h, codes, size: 12 + ns + nc };
  }

  // ---------- CRC-32 (IEEE) and little-endian writer ----------
  const CRC_T = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; }
  function crc32(b, from, to) {
    let c = 0xFFFFFFFF;
    for (let i = from || 0, e = to === undefined ? b.length : to; i < e; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  class Out {
    constructor() { this.a = []; }
    u8(v) { this.a.push(v & 0xFF); return this; }
    u16(v) { this.a.push(v & 0xFF, (v >>> 8) & 0xFF); return this; }
    u32(v) { this.u16(v & 0xFFFF); return this.u16(v >>> 16); }
    f64(v) { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v, true); for (let i = 0; i < 8; i++) this.a.push(d.getUint8(i)); return this; }
    bytes(b) { for (const x of b) this.a.push(x); return this; }
    get length() { return this.a.length; }
    done() { return Uint8Array.from(this.a); }
  }

  // ---------- addresses and objects (type, then u16 length of the rest) ----------
  const NONE = 0xFFFF, T_STATE = 1, T_VALUE = 2, T_BUTTON = 3, VERSION = 2, HEAD = 24;
  const NOADDR = { area: 0xFF, bit: 0xFF, type: 0, off: 0 };
  // operand of the PLC compiler (compiler.js viewEntry: { type, area, bit, idx }, I/Q/M idx = bit number) -> address
  function toAddr(e) {
    if (e.area < 3) return { area: e.area, bit: e.idx & 7, type: 0, off: e.idx >> 3 };
    return { area: 3, bit: e.type === 0 ? e.bit : 0xFF, type: e.type, off: e.idx >>> 0 };
  }
  const putAddr = (b, a) => { a = a || NOADDR; return b.u8(a.area).u8(a.bit).u8(a.type).u32(a.off); };
  function objState(o) {      // { x, y, addr, def, states: [{ v, part, blink }] }
    const b = putAddr(new Out().u16(o.x).u16(o.y), o.addr).u8(o.states.length).u8(o.def);
    for (const s of o.states) b.f64(s.v).u16(s.part).u16(s.blink === undefined ? NONE : s.blink);
    return [T_STATE, b.done()];
  }
  function objValue(o, depth) {   // { x, y, w, h, addr, font, align, dec, bg, scale: [a, b] | null }
    const b = putAddr(new Out().u16(o.x).u16(o.y).u16(o.w).u16(o.h), o.addr).u8(o.font).u8(o.align).u8(o.dec);
    if (depth === 16) b.u16(o.bg); else b.u8(o.bg);
    b.u8(o.scale ? 1 : 0);
    if (o.scale) b.f64(o.scale[0]).f64(o.scale[1]);
    return [T_VALUE, b.done()];
  }
  function objButton(o) {     // { x, y, w, h, up, down, action, addr, value }
    return [T_BUTTON, putAddr(new Out().u16(o.x).u16(o.y).u16(o.w).u16(o.h).u16(o.up).u16(o.down).u8(o.action), o.addr).f64(o.value).done()];
  }

  // ---------- whole file ----------
  // f: { depth, W, H, rot (0..3), start, prog (program CRC), parts, fonts: [{ h, chars: [[code, part]] }], pages: [{ bg, code, objects }] }
  function buildFile(f) {
    if (f.pages.length > 255) throw new Error('E_PAGES');
    if (f.parts.length >= NONE) throw new Error('E_PARTS');
    const c16 = f.depth === 16;
    const pagesB = f.pages.map(p => {
      const b = new Out().u16(p.bg);
      if (p.bg === NONE) { if (c16) b.u16(p.code); else b.u8(p.code); }
      b.u16(p.objects.length);
      for (const [t, d] of p.objects) b.u8(t).u16(d.length).bytes(d);
      return b.done();
    });
    const fontsB = new Out();
    for (const ft of f.fonts) { fontsB.u8(ft.h).u8(ft.chars.length); for (const [c, p] of ft.chars) fontsB.u8(c).u16(p); }
    const offAt = HEAD + (c16 ? 0 : 512), fontAt = offAt + 4 * f.parts.length, pOffAt = fontAt + fontsB.length;
    let at = pOffAt + 4 * f.pages.length;
    const pageOff = pagesB.map(b => { const o = at; at += b.length; return o; });
    const partOff = f.parts.map(b => { const o = at; at += b.length; return o; });
    const out = new Uint8Array(at), dv = new DataView(out.buffer);
    out[0] = 0x48; out[1] = 0x4C; out[2] = VERSION; out[3] = c16 ? 1 : 0;
    dv.setUint16(4, f.W, true); dv.setUint16(6, f.H, true); out[8] = f.rot & 3; out[9] = f.pages.length;
    dv.setUint16(10, f.parts.length, true); dv.setUint16(12, f.fonts.length, true); dv.setUint16(14, f.start || 0, true);
    dv.setUint32(16, f.prog >>> 0, true);
    if (!c16) for (let k = 0; k < 256; k++) dv.setUint16(HEAD + 2 * k, LUT[k], true);
    partOff.forEach((o, i) => dv.setUint32(offAt + 4 * i, o, true));
    out.set(fontsB.done(), fontAt);
    pageOff.forEach((o, i) => dv.setUint32(pOffAt + 4 * i, o, true));
    pagesB.forEach((b, i) => out.set(b, pageOff[i]));
    f.parts.forEach((b, i) => out.set(b, partOff[i]));
    dv.setUint32(20, crc32(out, HEAD), true);
    return out;
  }
  // hmilite.bin v2 -> structure (tests and checks); throws on any inconsistency
  function parseFile(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), u16 = q => dv.getUint16(q, true);
    if (buf[0] !== 0x48 || buf[1] !== 0x4C || buf[2] !== VERSION) throw new Error('E_NOT_V2');
    const f = { flag: buf[3], W: u16(4), H: u16(6), rot: buf[8], npages: buf[9], nparts: u16(10), nfonts: u16(12), start: u16(14),
                prog: dv.getUint32(16, true), crc: dv.getUint32(20, true) };
    if (crc32(buf, HEAD) !== f.crc) throw new Error('CRC');
    f.depth = f.flag & 1 ? 16 : 8;
    const c16 = f.depth === 16;
    f.lut = c16 ? null : Array.from({ length: 256 }, (x, k) => u16(HEAD + 2 * k));
    let p = HEAD + (c16 ? 0 : 512);
    f.partOff = Array.from({ length: f.nparts }, (x, i) => dv.getUint32(p + 4 * i, true));
    p += 4 * f.nparts;
    f.fonts = [];
    for (let i = 0; i < f.nfonts; i++) {
      const h = buf[p], n = buf[p + 1], chars = [];
      p += 2;
      for (let k = 0; k < n; k++, p += 3) chars.push([buf[p], u16(p + 1)]);
      f.fonts.push({ h, chars });
    }
    const addr = q => ({ area: buf[q], bit: buf[q + 1], type: buf[q + 2], off: dv.getUint32(q + 3, true) });
    f.pages = Array.from({ length: f.npages }, (x, i) => dv.getUint32(p + 4 * i, true)).map(q => {
      const pg = { bg: u16(q), objects: [] };
      q += 2;
      if (pg.bg === NONE) { pg.code = c16 ? u16(q) : buf[q]; q += c16 ? 2 : 1; }
      const n = u16(q);
      q += 2;
      for (let i = 0; i < n; i++) {
        const t = buf[q], len = u16(q + 1), s = q + 3, o = { t, len };
        q = s + len;
        if (t === T_STATE) {
          Object.assign(o, { x: u16(s), y: u16(s + 2), addr: addr(s + 4), def: buf[s + 12], states: [] });
          for (let k = 0, r = s + 13; k < buf[s + 11]; k++, r += 12) o.states.push({ v: dv.getFloat64(r, true), part: u16(r + 8), blink: u16(r + 10) });
          if (len !== 13 + 12 * o.states.length || o.def >= o.states.length) throw new Error('E_STATE_LEN');
        } else if (t === T_VALUE) {
          const e = c16 ? 1 : 0;
          Object.assign(o, { x: u16(s), y: u16(s + 2), w: u16(s + 4), h: u16(s + 6), addr: addr(s + 8), font: buf[s + 15], align: buf[s + 16],
                             dec: buf[s + 17], bg: c16 ? u16(s + 18) : buf[s + 18], flag: buf[s + 19 + e] });
          if (o.flag & 1) o.scale = [dv.getFloat64(s + 20 + e, true), dv.getFloat64(s + 28 + e, true)];
          if (len !== (o.flag & 1 ? 36 : 20) + e) throw new Error('E_VALUE_LEN');
        } else if (t === T_BUTTON) {
          Object.assign(o, { x: u16(s), y: u16(s + 2), w: u16(s + 4), h: u16(s + 6), up: u16(s + 8), down: u16(s + 10), action: buf[s + 12],
                             addr: addr(s + 13), value: dv.getFloat64(s + 20, true) });
          if (len !== 28) throw new Error('E_BUTTON_LEN');
        }
        pg.objects.push(o);
      }
      return pg;
    });
    f.parts = f.partOff.map(o => decodePart(buf, o, f.depth));
    const refs = [];
    for (const ft of f.fonts) for (const [, r] of ft.chars) refs.push(r);
    for (const pg of f.pages) {
      if (pg.bg !== NONE) refs.push(pg.bg);
      for (const o of pg.objects) {
        if (o.t === T_STATE) for (const s of o.states) { refs.push(s.part); if (s.blink !== NONE) refs.push(s.blink); }
        if (o.t === T_VALUE && o.font >= f.nfonts) throw new Error('E_FONT');
        if (o.t === T_BUTTON) { refs.push(o.up); if (o.down !== NONE) refs.push(o.down); }
      }
    }
    for (const r of refs) if (r >= f.nparts) throw new Error('E_PART_' + r);
    return f;
  }

  // ---------- objects of the editor and their drawing (Canvas 2D) ----------
  // page: { id, name, bg, objs }; object: { id, t, x, y, w, h, ... } (line: from (x, y) to (x + w, y + h))
  const DEF = {
    line: { w: 60, h: 0, stroke: '#1d2228', sw: 2 },
    rect: { w: 80, h: 40, fill: '#e6e9ed', stroke: '#5a6470', sw: 1, r: 0 },
    ellipse: { w: 60, h: 40, fill: '#e6e9ed', stroke: '#5a6470', sw: 1 },
    text: { w: 100, h: 24, text: 'Testo', size: 16, bold: false, ha: 0, color: '#1d2228', fill: 'none', v: '', states: [] },
    image: { w: 64, h: 64, src: '' },
    value: { w: 90, h: 26, v: '', dec: 0, a: 1, b: 0, unit: '', size: 16, bold: false, ha: 2, color: '#1d2228', fill: '#ffffff', stroke: '#9aa3ad', sw: 1 },
    button: { w: 80, h: 36, text: 'START', size: 16, bold: true, color: '#ffffff', fill: '#1f4e79', stroke: '#0d2740', sw: 1, act: 0, v: '', val: 1, page: '' },
    lamp: { w: 24, h: 24, v: '', shape: 'circle', off: '#9aa3ad', stroke: '#1d2228', sw: 1, states: [{ v: 1, fill: '#2e7d32', blink: false }] },
  };
  const TYPES = Object.keys(DEF);
  const NAME = { line: 'Linea', rect: 'Rettangolo', ellipse: 'Ellisse', text: 'Testo', image: 'Immagine', value: 'Valore', button: 'Pulsante', lamp: 'Spia' };
  const none = c => !c || c === 'none';
  const font = (size, bold) => (bold ? 'bold ' : '') + (size | 0 || 16) + 'px sans-serif';
  const shade = c => { const p = parseColor(c) || [128, 128, 128]; return 'rgb(' + p.map(v => Math.round(v * 0.7)).join(',') + ')'; };
  const fmt = (v, dec) => (Number(v) || 0).toFixed(Math.max(0, Math.min(9, dec | 0)));
  const valueBox = o => { const pad = Math.min(4, o.w / 2), s = Math.ceil(o.sw || 0); return { x: o.x + s + pad, y: o.y + s, w: Math.max(1, o.w - 2 * s - 2 * pad), h: Math.max(1, o.h - 2 * s) }; };
  // one object; st: { text, color, fill, pressed, noDigits, sample } from the state; img(src) -> loaded image or null
  function drawObj(g, o, st, img) {
    st = st || {};
    const sw = Math.max(0, Number(o.sw) || 0), stroke = none(o.stroke) || !sw ? null : o.stroke;
    g.save();
    g.lineWidth = sw;
    const box = (x, y, w, h, fill, r, ell) => {
      g.beginPath();
      if (ell) g.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2 - sw / 2), Math.max(0.5, h / 2 - sw / 2), 0, 0, 2 * Math.PI);
      else if (r > 0 && g.roundRect) g.roundRect(x + sw / 2, y + sw / 2, w - sw, h - sw, r);
      else g.rect(x + sw / 2, y + sw / 2, w - sw, h - sw);
      if (!none(fill)) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.stroke(); }
    };
    const text = (t, x, y, w, h, ha, color, size, bold) => {
      g.beginPath(); g.rect(x, y, w, h); g.clip();
      g.font = font(size, bold); g.fillStyle = color; g.textBaseline = 'middle';
      g.textAlign = ['left', 'center', 'right'][ha | 0] || 'left';
      const tx = ha === 1 ? x + w / 2 : ha === 2 ? x + w - 2 : x + 2, lines = String(t).split('\n'), lh = (size | 0 || 16) * 1.2;
      lines.forEach((l, i) => g.fillText(l, tx, y + h / 2 + (i - (lines.length - 1) / 2) * lh));
    };
    const { x, y, w, h } = o;
    switch (o.t) {
      case 'line':
        if (stroke) { g.beginPath(); g.moveTo(x + 0.5, y + 0.5); g.lineTo(x + w + 0.5, y + h + 0.5); g.strokeStyle = stroke; g.stroke(); }
        break;
      case 'rect': box(x, y, w, h, o.fill, o.r); break;
      case 'ellipse': box(x, y, w, h, o.fill, 0, true); break;
      case 'lamp': box(x, y, w, h, st.fill || o.off, 0, o.shape !== 'rect'); break;
      case 'text':
        if (!none(o.fill)) { g.fillStyle = o.fill; g.fillRect(x, y, w, h); }
        text(st.text !== undefined ? st.text : o.text, x, y, w, h, o.ha, st.color || o.color, o.size, o.bold);
        break;
      case 'image': { const im = img && img(o.src); if (im) g.drawImage(im, x, y, w, h); else if (!img) { g.strokeStyle = '#888'; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); } break; }
      case 'value': {
        box(x, y, w, h, o.fill, 0);
        const b = valueBox(o), uw = o.unit ? Math.ceil(measureText(g, ' ' + o.unit, o)) : 0;
        if (o.unit) text(' ' + o.unit, b.x, b.y, b.w, b.h, 2, o.color, o.size, o.bold);
        if (!st.noDigits) { g.restore(); g.save(); text(st.sample !== undefined ? st.sample : fmt(123.456, o.dec), b.x, b.y, Math.max(1, b.w - uw), b.h, o.ha, o.color, o.size, o.bold); }
        break;
      }
      case 'button': {
        const d = st.pressed ? 1 : 0;
        box(x + d, y + d, w - d, h - d, st.pressed ? shade(o.fill) : o.fill, 4);
        text(o.text, x + d, y + d, w - d, h - d, 1, o.color, o.size, o.bold);
        break;
      }
    }
    g.restore();
  }
  function measureText(g, t, o) { g.save(); g.font = font(o.size, o.bold); const w = g.measureText(t).width; g.restore(); return w; }
  // colours written in an object (to snap the anti-aliasing to)
  function colorsOf(o) {
    const out = [];
    for (const k of ['stroke', 'fill', 'color', 'off']) if (typeof o[k] === 'string') out.push(o[k]);
    if (o.t === 'button') out.push(shade(o.fill));
    for (const s of o.states || []) { if (s.fill) out.push(s.fill); if (s.color) out.push(s.color); }
    return out;
  }
  // bounds of an object on the page (line: both ends) + half stroke + 1 for anti-aliasing
  function bounds(o) {
    const x0 = Math.min(o.x, o.x + o.w), y0 = Math.min(o.y, o.y + o.h), m = Math.ceil((Number(o.sw) || 0) / 2) + 1;
    return { x: x0 - m, y: y0 - m, w: Math.abs(o.w) + 2 * m + (o.t === 'line' ? 1 : 0), h: Math.abs(o.h) + 2 * m + (o.t === 'line' ? 1 : 0) };
  }

  // ---------- page compiler ----------
  const GLYPHS = '0123456789-.,';
  const FNV = b => { let h = 0x811C9DC5; for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193); return h >>> 0; };
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const NUM_TYPES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);    // value objects: not BOOL (0) nor DTL (16)

  // doc: { pages, start }; env: { W, H, rot (0..3), depth (8 | 16), prog (program CRC),
  //   resolve(text, write) -> { addr } | { err },  raster(items [{ o, st }], bg, W, H) -> Promise<RGBA W x H>,
  //   glyph(ch, style) -> Promise<{ w, h, data }>,  measure(text, o) -> pixels }
  // -> { bin (null with errors), size, parts, fonts, pages, errors: [{ page, obj, msg }] }
  async function compile(doc, env) {
    const W = env.W, H = env.H, depth = env.depth === 16 ? 16 : 8, cd = s => codeOf(s, depth);
    const errors = [], parts = [], byHash = new Map(), fonts = [], fontKey = new Map();
    const pageIx = new Map(doc.pages.map((p, i) => [p.id, i]));
    function addPart(codes, w, h) {
      const b = encodePart(codes, w, h, depth), k = FNV(b) + ':' + b.length, l = byHash.get(k) || [];
      for (const i of l) if (same(parts[i], b)) return i;
      parts.push(b); l.push(parts.length - 1); byHash.set(k, l);
      return parts.length - 1;
    }
    const crop = (codes, r) => { const c = new codes.constructor(r.w * r.h); for (let y = 0; y < r.h; y++) c.set(codes.subarray((r.y + y) * W + r.x, (r.y + y) * W + r.x + r.w), y * r.w); return c; };
    const clip = b => {
      const x0 = Math.max(0, Math.floor(b.x)), y0 = Math.max(0, Math.floor(b.y)), x1 = Math.min(W, Math.ceil(b.x + b.w)), y1 = Math.min(H, Math.ceil(b.y + b.h));
      return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
    };
    async function fontFor(o, fill) {
      const style = { size: o.size | 0 || 16, bold: !!o.bold, color: o.color, fill }, key = JSON.stringify(style);
      if (fontKey.has(key)) return fontKey.get(key);
      if (fonts.length >= 255) throw new Error('E_FONTS');
      const keep = new Set([cd(style.color), cd(fill)].filter(c => c !== null)), chars = [];
      let hh = 0;
      for (const ch of GLYPHS) {
        const gl = await env.glyph(ch, style);
        chars.push([ch.charCodeAt(0), addPart(quantizeRgba(gl.data, gl.w, gl.h, keep, null, depth), gl.w, gl.h)]);
        hh = Math.max(hh, gl.h);
      }
      fonts.push({ h: Math.min(255, hh), chars });
      fontKey.set(key, fonts.length - 1);
      return fonts.length - 1;
    }
    const pagesOut = [];
    for (const pg of doc.pages) {
      const err = (o, msg) => errors.push({ page: pg.name, obj: o ? NAME[o.t] + ' ' + (pg.objs.indexOf(o) + 1) : '', msg });
      const bg = pg.bg || '#ffffff', keep = new Set();
      for (const s of [bg, ...pg.objs.flatMap(colorsOf)]) { const c = cd(s); if (c !== null) keep.add(c); }
      const imgs = pg.objs.filter(o => o.t === 'image').map(bounds);
      const free = imgs.length ? (x, y) => imgs.some(b => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h) : null;
      // kind of every object: static (background), state, blink, button, value
      const kind = new Map(), addr = new Map();
      const need = (o, write) => {
        const r = env.resolve(o.v, write);
        if (!r || r.err) { err(o, (o.v || '?') + ': ' + ((r && r.err) || 'variabile non trovata')); return null; }
        if (write && r.addr.area !== 2 && r.addr.area !== 3) { err(o, o.v + ': un pulsante scrive solo M e campi dei DB'); return null; }
        return r.addr;
      };
      for (const o of pg.objs) {
        if (!TYPES.includes(o.t)) continue;
        let k = o.blink ? 'blink' : 'static';
        if (o.t === 'button') {
          k = 'button';
          if (o.act !== 5) { const a = need(o, true); if (!a) continue; if (o.act < 4 && a.type !== 0) { err(o, o.v + ': imposta, azzera, inverti e a impulso vogliono un BOOL'); continue; } addr.set(o, a); }
          else if (!pageIx.has(o.page)) { err(o, 'pagina da aprire non scelta'); continue; }
        } else if (o.t === 'value' && o.v) {
          const a = need(o); if (!a) continue;
          if (!NUM_TYPES.has(a.type)) { err(o, o.v + ': un valore mostra solo numeri (per un BOOL usa una spia o un testo con valori)'); continue; }
          addr.set(o, a); k = 'value';
        } else if ((o.t === 'lamp' && o.v) || (o.t === 'text' && o.v && (o.states || []).length)) {
          const a = need(o); if (!a) continue;
          if (a.type === 16) { err(o, o.v + ': un DTL intero non va, scegli un suo campo'); continue; }
          addr.set(o, a); k = 'state';
        }
        kind.set(o, k);
      }
      const inBack = o => kind.get(o) === 'static' || kind.get(o) === 'value';
      const backSt = o => (o.t === 'value' ? { noDigits: true } : {});
      // the page with the background objects and, in its place (z order), one object drawn in a state
      const render = async (one, st) => quantizeRgba(await env.raster(pg.objs.filter(q => q === one || inBack(q)).map(q => ({ o: q, st: q === one ? st : backSt(q) })), bg, W, H), W, H, keep, free, depth);
      const back = await render(null);
      let bgPart = NONE;
      const bgCode = back[0];
      if (back.some(c => c !== bgCode)) bgPart = addPart(back, W, H);
      const objsOut = [], values = [];
      for (const o of pg.objs) {
        const k = kind.get(o);
        if (!k || k === 'static') continue;
        const r = clip(k === 'value' ? valueBox(o) : bounds(o));
        if (!r) { err(o, 'fuori dalla pagina'); continue; }
        const part = async st => addPart(crop(await render(o, st), r), r.w, r.h), bgCrop = () => addPart(crop(back, r), r.w, r.h);
        if (k === 'value') {
          const unit = o.unit ? Math.ceil(env.measure(' ' + o.unit, o)) : 0, fill = none(o.fill) ? bg : o.fill;
          const scale = (Number(o.a) !== 1 || Number(o.b) !== 0) && isFinite(o.a) && isFinite(o.b) ? [Number(o.a), Number(o.b)] : null;
          values.push(objValue({ x: r.x, y: r.y, w: Math.max(1, r.w - unit), h: r.h, addr: addr.get(o), font: await fontFor(o, fill), dec: Math.max(0, Math.min(9, o.dec | 0)),
                                 bg: cd(fill), align: o.ha | 0, scale }, depth));
        } else if (k === 'button') {
          const up = await part({}), dn = await part({ pressed: true });
          objsOut.push(objButton({ x: r.x, y: r.y, w: r.w, h: r.h, up, down: dn === up ? NONE : dn, action: o.act | 0, addr: addr.get(o) || NOADDR,
                                   value: o.act === 5 ? pageIx.get(o.page) : o.act === 4 ? Number(o.val) || 0 : 0 }));
        } else if (k === 'blink') {
          objsOut.push(objState({ x: r.x, y: r.y, addr: NOADDR, def: 0, states: [{ v: 0, part: await part({}), blink: bgCrop() }] }));
        } else {
          // one state per value of the list, then the default (no value matches) if it differs
          const list = o.t === 'lamp' ? o.states || [] : (o.states || []).filter(s => s.text !== undefined);
          const states = [];
          for (const s of list.slice(0, 254)) {
            if (!isFinite(Number(s.v))) { err(o, 'valore dello stato non numerico: ' + s.v); continue; }
            const st = o.t === 'lamp' ? { fill: s.fill } : { text: s.text, color: s.color };
            states.push({ v: Number(s.v), part: await part(st), blink: s.blink ? bgCrop() : NONE });
          }
          const d0 = { v: NaN, part: await part({}), blink: o.blink ? bgCrop() : NONE };
          let def = states.findIndex(s => s.part === d0.part && s.blink === d0.blink);
          if (def < 0) { states.push(d0); def = states.length - 1; }
          objsOut.push(objState({ x: r.x, y: r.y, addr: addr.get(o), def, states }));
        }
      }
      pagesOut.push({ bg: bgPart, code: bgCode, objects: objsOut.concat(values) });
    }
    if (!doc.pages.length) errors.push({ page: '', obj: '', msg: 'nessuna pagina' });
    if (errors.length) return { bin: null, errors };
    const bin = buildFile({ depth, W, H, rot: env.rot, start: Math.max(0, doc.pages.findIndex(p => p.id === doc.start)), prog: env.prog,
                            parts, fonts, pages: pagesOut });
    return { bin, size: bin.length, parts: parts.length, fonts: fonts.length, pages: pagesOut.length, errors };
  }

  // ---------- browser: raster, glyphs and images with Canvas 2D ----------
  const imgs = new Map();
  function image(src) {                           // loaded image or null (starts loading; onload: HmiLite.onImage)
    if (!src) return null;
    let im = imgs.get(src);
    if (!im) { im = new Image(); im.onload = () => API.onImage && API.onImage(); im.src = src; imgs.set(src, im); }
    return im.complete && im.naturalWidth ? im : null;
  }
  function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function browserEnv(o) {                         // o: { W, H, rot, depth, prog, resolve }
    const ctx = w => w.getContext('2d', { willReadFrequently: true });
    const m = canvas(1, 1).getContext('2d');
    return Object.assign({}, o, {
      async raster(items, bg, W, H) {
        await Promise.all(items.filter(i => i.o.t === 'image' && i.o.src).map(i => { image(i.o.src); const im = imgs.get(i.o.src); return im.decode().catch(() => {}); }));
        const g = ctx(canvas(W, H));
        g.fillStyle = bg; g.fillRect(0, 0, W, H);
        for (const i of items) drawObj(g, i.o, i.st, image);
        return g.getImageData(0, 0, W, H).data;
      },
      async glyph(ch, s) {
        m.font = font(s.size, s.bold);
        const w = Math.max(1, Math.ceil(m.measureText(ch).width)), h = Math.max(1, Math.round(s.size * 1.2)), g = ctx(canvas(w, h));
        g.fillStyle = s.fill; g.fillRect(0, 0, w, h);
        g.font = font(s.size, s.bold); g.fillStyle = s.color; g.textBaseline = 'middle';
        g.fillText(ch, 0, h / 2);
        return { w, h, data: g.getImageData(0, 0, w, h).data };
      },
      measure: (t, ob) => measureText(m, t, ob),
    });
  }

  const API = { LUT, RGB, to565, quantize, codeOf, parseColor, quantizeRgba, encodePart, decodePart, crc32, buildFile, parseFile, compile,
                browserEnv, drawObj, bounds, image, toAddr, DEF, TYPES, NAME, GLYPHS, NONE, NOADDR, T_STATE, T_VALUE, T_BUTTON, VERSION, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.HmiLite = API;
})(typeof window !== 'undefined' ? window : globalThis);
