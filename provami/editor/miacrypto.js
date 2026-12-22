// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Denys Momotenko
// ============================================================
//  miacrypto.js: SHA-256, HMAC-SHA256, PBKDF2-HMAC-SHA256, AES-128 (CTR, CMAC) in JavaScript puro
//  (progetto-sicurezza.md, 08-11-2026). Serve perché crypto.subtle non c'è su http://192.168…: solo
//  crypto.getRandomValues. Stesso file nell'editor del PLC (MiaPlc/gui) e del pannello (MiaHmi-idf/main/www):
//  se si cambia uno si copia nell'altro (le prove controllano che siano uguali).
//  Prove: vettori FIPS 180-2, RFC 4231, RFC 6070 (SHA-256), FIPS-197, SP 800-38A, RFC 4493 (tools/prova_crypto.js).
// ============================================================
(function (root) {
  'use strict';

  // ---------- SHA-256 ----------
  const K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

  // un blocco: w[0..15] già caricati (big endian), stato h (Int32Array 8) aggiornato
  function blocco(h, w) {
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let A = h[0], B = h[1], C = h[2], D = h[3], E = h[4], F = h[5], G = h[6], H = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7));
      const t1 = (H + S1 + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0;
      const S0 = ((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10));
      const t2 = (S0 + ((A & B) ^ (A & C) ^ (B & C))) | 0;
      H = G; G = F; F = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0;
    }
    h[0] = (h[0] + A) | 0; h[1] = (h[1] + B) | 0; h[2] = (h[2] + C) | 0; h[3] = (h[3] + D) | 0;
    h[4] = (h[4] + E) | 0; h[5] = (h[5] + F) | 0; h[6] = (h[6] + G) | 0; h[7] = (h[7] + H) | 0;
  }

  // SHA-256 a pezzi (corpi grandi: firmware, programma): new Sha256().update(a).update(b).digest()
  class Sha256 {
    constructor() { this.h = new Int32Array(H0); this.w = new Int32Array(64); this.buf = new Uint8Array(64); this.n = 0; this.len = 0; }
    update(d) {
      d = bytes(d);
      let i = 0;
      this.len += d.length;
      while (i < d.length) {
        const k = Math.min(64 - this.n, d.length - i);
        this.buf.set(d.subarray(i, i + k), this.n);
        this.n += k; i += k;
        if (this.n === 64) { this._carica(); this.n = 0; }
      }
      return this;
    }
    _carica() {
      const b = this.buf, w = this.w;
      for (let j = 0; j < 16; j++) w[j] = (b[4 * j] << 24) | (b[4 * j + 1] << 16) | (b[4 * j + 2] << 8) | b[4 * j + 3];
      blocco(this.h, w);
    }
    digest() {
      const bits = this.len * 8;
      const pad = new Uint8Array(((this.n < 56) ? 56 : 120) - this.n + 8);
      pad[0] = 0x80;
      const L = pad.length;
      const hi = Math.floor(bits / 0x100000000), lo = bits >>> 0;
      pad[L - 8] = hi >>> 24; pad[L - 7] = hi >>> 16; pad[L - 6] = hi >>> 8; pad[L - 5] = hi;
      pad[L - 4] = lo >>> 24; pad[L - 3] = lo >>> 16; pad[L - 2] = lo >>> 8; pad[L - 1] = lo;
      const len = this.len;
      this.update(pad);
      this.len = len;
      return parola(this.h);
    }
  }
  function parola(h) {
    const o = new Uint8Array(32);
    for (let j = 0; j < 8; j++) { o[4 * j] = h[j] >>> 24; o[4 * j + 1] = h[j] >>> 16; o[4 * j + 2] = h[j] >>> 8; o[4 * j + 3] = h[j]; }
    return o;
  }
  const sha256 = d => new Sha256().update(d).digest();

  // ---------- HMAC-SHA256 ----------
  function hmac(key, msg) {
    key = bytes(key);
    if (key.length > 64) key = sha256(key);
    const ip = new Uint8Array(64), op = new Uint8Array(64);
    for (let i = 0; i < 64; i++) { const k = key[i] || 0; ip[i] = k ^ 0x36; op[i] = k ^ 0x5c; }
    const inner = new Sha256().update(ip).update(msg).digest();
    return new Sha256().update(op).update(inner).digest();
  }

  // ---------- PBKDF2-HMAC-SHA256 ----------
  // Ogni giro sono due blocchi (interno ed esterno) partendo dagli stati già calcolati di ipad e opad:
  // 200.000 giri ≈ 0,3–0,8 s nel browser.
  function pbkdf2(pw, salt, giri, lun) {
    pw = bytes(pw); salt = bytes(salt); lun = lun || 32;
    if (pw.length > 64) pw = sha256(pw);
    const ip = new Uint8Array(64), op = new Uint8Array(64);
    for (let i = 0; i < 64; i++) { const k = pw[i] || 0; ip[i] = k ^ 0x36; op[i] = k ^ 0x5c; }
    const si = new Sha256().update(ip), so = new Sha256().update(op);
    const hi = new Int32Array(si.h), ho = new Int32Array(so.h);
    const w = new Int32Array(64), h = new Int32Array(8), u = new Int32Array(8), t = new Int32Array(8);
    const out = new Uint8Array(lun);
    for (let blk = 1, off = 0; off < lun; blk++, off += 32) {
      // U1 = HMAC(pw, salt ‖ INT(blk))
      const ib = new Uint8Array(4); ib[0] = blk >>> 24; ib[1] = blk >>> 16; ib[2] = blk >>> 8; ib[3] = blk;
      const s = new Sha256().update(ip).update(salt).update(ib).digest();
      const u1 = new Sha256().update(op).update(s).digest();
      for (let j = 0; j < 8; j++) u[j] = t[j] = (u1[4 * j] << 24) | (u1[4 * j + 1] << 16) | (u1[4 * j + 2] << 8) | u1[4 * j + 3];
      for (let c = 1; c < giri; c++) {
        // interno: blocco = U (32 byte) ‖ 0x80 ‖ zeri ‖ lunghezza (64 + 32) * 8 = 768 bit
        h.set(hi);
        for (let j = 0; j < 8; j++) w[j] = u[j];
        w[8] = 0x80000000; w[9] = w[10] = w[11] = w[12] = w[13] = w[14] = 0; w[15] = 768;
        blocco(h, w);
        for (let j = 0; j < 8; j++) w[j] = h[j];
        h.set(ho);
        w[8] = 0x80000000; w[9] = w[10] = w[11] = w[12] = w[13] = w[14] = 0; w[15] = 768;
        blocco(h, w);
        for (let j = 0; j < 8; j++) { u[j] = h[j]; t[j] ^= h[j]; }
      }
      const tb = parola(t);
      out.set(tb.subarray(0, Math.min(32, lun - off)), off);
    }
    return out;
  }

  // ---------- AES-128 (solo cifratura: basta per CTR e CMAC) ----------
  const SBOX = new Uint8Array(256);
  (function () {                                       // S-box calcolata (niente tabella da copiare a mano)
    let p = 1, q = 1;
    do {
      p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0);
      q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff; if (q & 0x80) q ^= 0x09;
      const x = q ^ ((q << 1) | (q >>> 7)) ^ ((q << 2) | (q >>> 6)) ^ ((q << 3) | (q >>> 5)) ^ ((q << 4) | (q >>> 4));
      SBOX[p] = (x ^ 0x63) & 0xff;
    } while (p !== 1);
    SBOX[0] = 0x63;
  })();
  const xt = b => ((b << 1) ^ (b & 0x80 ? 0x1b : 0)) & 0xff;

  function aesChiavi(key) {
    key = bytes(key);
    if (key.length !== 16) throw new Error('AES-128: chiave di 16 byte');
    const rk = new Uint8Array(176);
    rk.set(key);
    for (let i = 16, rc = 1; i < 176; i += 4) {
      let a = rk[i - 4], b = rk[i - 3], c = rk[i - 2], d = rk[i - 1];
      if (i % 16 === 0) { const t = a; a = SBOX[b] ^ rc; b = SBOX[c]; c = SBOX[d]; d = SBOX[t]; rc = xt(rc); }
      rk[i] = rk[i - 16] ^ a; rk[i + 1] = rk[i - 15] ^ b; rk[i + 2] = rk[i - 14] ^ c; rk[i + 3] = rk[i - 13] ^ d;
    }
    return rk;
  }
  function aesBlocco(rk, inp) {
    const s = new Uint8Array(16);
    for (let i = 0; i < 16; i++) s[i] = inp[i] ^ rk[i];
    const t = new Uint8Array(16);
    for (let r = 1; r <= 10; r++) {
      for (let i = 0; i < 16; i++) t[i] = SBOX[s[(i + 4 * (i % 4)) % 16]];   // SubBytes + ShiftRows
      if (r < 10) {
        for (let c = 0; c < 4; c++) {
          const a0 = t[4 * c], a1 = t[4 * c + 1], a2 = t[4 * c + 2], a3 = t[4 * c + 3], x = a0 ^ a1 ^ a2 ^ a3;
          s[4 * c] = a0 ^ x ^ xt(a0 ^ a1); s[4 * c + 1] = a1 ^ x ^ xt(a1 ^ a2);
          s[4 * c + 2] = a2 ^ x ^ xt(a2 ^ a3); s[4 * c + 3] = a3 ^ x ^ xt(a3 ^ a0);
        }
      } else s.set(t);
      for (let i = 0; i < 16; i++) s[i] ^= rk[16 * r + i];
    }
    return s;
  }
  const aes = (key, blk) => aesBlocco(aesChiavi(key), bytes(blk));

  // AES-128-CTR: contatore di 128 bit (big endian) che parte da iv
  function aesCtr(key, iv, data) {
    const rk = aesChiavi(key), ctr = new Uint8Array(bytes(iv)), d = bytes(data), o = new Uint8Array(d.length);
    for (let i = 0; i < d.length; i += 16) {
      const ks = aesBlocco(rk, ctr);
      for (let j = 0; j < 16 && i + j < d.length; j++) o[i + j] = d[i + j] ^ ks[j];
      for (let j = 15; j >= 0; j--) { ctr[j] = (ctr[j] + 1) & 0xff; if (ctr[j]) break; }
    }
    return o;
  }

  // AES-CMAC (RFC 4493), tag di 16 byte (µLink lo tronca a 8)
  function cmac(key, msg) {
    const rk = aesChiavi(key), m = bytes(msg);
    const sotto = b => { const o = new Uint8Array(16); for (let i = 0; i < 16; i++) o[i] = ((b[i] << 1) | (i < 15 ? b[i + 1] >>> 7 : 0)) & 0xff; if (b[0] & 0x80) o[15] ^= 0x87; return o; };
    const k1 = sotto(aesBlocco(rk, new Uint8Array(16))), k2 = sotto(k1);
    const nb = Math.max(1, Math.ceil(m.length / 16)), completo = m.length > 0 && m.length % 16 === 0;
    let x = new Uint8Array(16);
    for (let b = 0; b < nb; b++) {
      const y = new Uint8Array(16);
      if (b < nb - 1) y.set(m.subarray(16 * b, 16 * b + 16));
      else if (completo) { y.set(m.subarray(16 * b)); for (let i = 0; i < 16; i++) y[i] ^= k1[i]; }
      else { const r = m.subarray(16 * b); y.set(r); y[r.length] = 0x80; for (let i = 0; i < 16; i++) y[i] ^= k2[i]; }
      for (let i = 0; i < 16; i++) y[i] ^= x[i];
      x = aesBlocco(rk, y);
    }
    return x;
  }

  // ---------- utilità ----------
  function bytes(d) {
    if (d instanceof Uint8Array) return d;
    if (typeof d === 'string') return new TextEncoder().encode(d);
    if (d instanceof ArrayBuffer) return new Uint8Array(d);
    if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    if (Array.isArray(d)) return Uint8Array.from(d);
    if (d == null) return new Uint8Array(0);
    throw new Error('miacrypto: dati non validi');
  }
  const hex = b => Array.from(bytes(b), x => x.toString(16).padStart(2, '0')).join('');
  function daHex(s) { const o = new Uint8Array(s.length >> 1); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(2 * i, 2), 16); return o; }
  function unisci(...parti) {
    const bs = parti.map(bytes), o = new Uint8Array(bs.reduce((n, b) => n + b.length, 0));
    let k = 0; for (const b of bs) { o.set(b, k); k += b.length; }
    return o;
  }
  function casuali(n) { const o = new Uint8Array(n); (root.crypto || globalThis.crypto).getRandomValues(o); return o; }
  // confronto a tempo costante
  function uguali(a, b) { a = bytes(a); b = bytes(b); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

  const api = { Sha256, sha256, hmac, pbkdf2, aes, aesCtr, cmac, bytes, hex, daHex, unisci, casuali, uguali };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MiaCrypto = api;
})(typeof window !== 'undefined' ? window : globalThis);
