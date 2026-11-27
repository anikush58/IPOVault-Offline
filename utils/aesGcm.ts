/**
 * Authenticated AES-256-GCM Encryption & Recovery Key Utilities
 *
 * Uses native WebCrypto / Node crypto when available, with a self-contained
 * NIST SP 800-38D compliant pure-TypeScript AES-256-GCM fallback for Hermes.
 *
 * Envelope format (.ipovaultbak):
 *   [8 bytes magic: "IPOVBAK1"] [12 bytes IV] [16 bytes GCM Tag] [N bytes Ciphertext]
 */

export const ENCRYPTED_BACKUP_MAGIC = new Uint8Array([0x49, 0x50, 0x4f, 0x56, 0x42, 0x41, 0x4b, 0x31]); // "IPOVBAK1"
export const AES_256_KEY_BYTES = 32;
export const GCM_IV_BYTES = 12;
export const GCM_TAG_BYTES = 16;

// ── Byte & Encoding Helpers ──────────────────────────────────────────────────

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string length.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[\r\n\s]/g, '');
  if (clean.length === 0) return new Uint8Array(0);
  const padLen = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = (clean.length * 3) / 4 - padLen;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (p < outLen) out[p++] = (triplet >> 16) & 0xff;
    if (p < outLen) out[p++] = (triplet >> 8) & 0xff;
    if (p < outLen) out[p++] = triplet & 0xff;
  }
  return out;
}

export function formatRecoveryKey(keyBytes: Uint8Array): string {
  const hex = bytesToHex(keyBytes).toUpperCase();
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += 8) {
    groups.push(hex.slice(i, i + 8));
  }
  return `IPOV-${groups.join('-')}`;
}

export function parseRecoveryKey(input: string): Uint8Array {
  const stripped = input.trim().replace(/^IPOV-/i, '').replace(/[-\s]/g, '');
  if (!/^[0-9a-fA-F]{64}$/.test(stripped)) {
    throw new Error('Invalid recovery key. Expected 64 hex characters (or IPOV-... format).');
  }
  return hexToBytes(stripped);
}

// ── Pure-TypeScript AES-256 Block Cipher + GHASH (GCM) ───────────────────────

// prettier-ignore
const SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
]);

const RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

function expandAes256Key(key: Uint8Array): Uint8Array {
  if (key.length !== 32) throw new Error('AES-256 requires a 32-byte key.');
  const w = new Uint8Array(240); // 60 words * 4 bytes
  w.set(key, 0);
  let bytesGenerated = 32;
  let rconIdx = 0;
  const temp = new Uint8Array(4);

  while (bytesGenerated < 240) {
    for (let i = 0; i < 4; i++) temp[i] = w[bytesGenerated - 4 + i];
    if (bytesGenerated % 32 === 0) {
      const t = temp[0];
      temp[0] = SBOX[temp[1]] ^ RCON[rconIdx++];
      temp[1] = SBOX[temp[2]];
      temp[2] = SBOX[temp[3]];
      temp[3] = SBOX[t];
    } else if (bytesGenerated % 32 === 16) {
      temp[0] = SBOX[temp[0]];
      temp[1] = SBOX[temp[1]];
      temp[2] = SBOX[temp[2]];
      temp[3] = SBOX[temp[3]];
    }
    for (let i = 0; i < 4; i++) {
      w[bytesGenerated] = w[bytesGenerated - 32] ^ temp[i];
      bytesGenerated++;
    }
  }
  return w;
}

function aesEncryptBlock(input: Uint8Array, roundKeys: Uint8Array, out: Uint8Array): void {
  const s = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = input[i] ^ roundKeys[i];

  for (let round = 1; round <= 14; round++) {
    // SubBytes
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];

    // ShiftRows
    let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;

    // MixColumns (skip on final round)
    if (round < 14) {
      for (let c = 0; c < 4; c++) {
        const idx = c * 4;
        const a0 = s[idx], a1 = s[idx + 1], a2 = s[idx + 2], a3 = s[idx + 3];
        const tmp = a0 ^ a1 ^ a2 ^ a3;
        s[idx]     = a0 ^ tmp ^ xtime(a0 ^ a1);
        s[idx + 1] = a1 ^ tmp ^ xtime(a1 ^ a2);
        s[idx + 2] = a2 ^ tmp ^ xtime(a2 ^ a3);
        s[idx + 3] = a3 ^ tmp ^ xtime(a3 ^ a0);
      }
    }

    // AddRoundKey
    const rkOffset = round * 16;
    for (let i = 0; i < 16; i++) s[i] ^= roundKeys[rkOffset + i];
  }
  out.set(s);
}

function gfMul128(x: Uint8Array, y: Uint8Array): Uint8Array {
  const z = new Uint8Array(16);
  const v = new Uint8Array(y);
  for (let i = 0; i < 16; i++) {
    for (let bit = 7; bit >= 0; bit--) {
      if ((x[i] >> bit) & 1) {
        for (let k = 0; k < 16; k++) z[k] ^= v[k];
      }
      const lsb = v[15] & 1;
      for (let k = 15; k > 0; k--) {
        v[k] = (v[k] >> 1) | ((v[k - 1] & 1) << 7);
      }
      v[0] >>= 1;
      if (lsb) v[0] ^= 0xe1;
    }
  }
  return z;
}

function ghash(h: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  let y: Uint8Array = new Uint8Array(16);
  const block = new Uint8Array(16);

  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    block.fill(0);
    const len = Math.min(16, ciphertext.length - offset);
    for (let i = 0; i < len; i++) block[i] = ciphertext[offset + i];
    for (let i = 0; i < 16; i++) y[i] ^= block[i];
    y = gfMul128(y, h);
  }

  // Final length block: 64-bit AAD bitlen (0) || 64-bit ciphertext bitlen
  block.fill(0);
  const bitLen = ciphertext.length * 8;
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  block[8] = (hi >>> 24) & 0xff;
  block[9] = (hi >>> 16) & 0xff;
  block[10] = (hi >>> 8) & 0xff;
  block[11] = hi & 0xff;
  block[12] = (lo >>> 24) & 0xff;
  block[13] = (lo >>> 16) & 0xff;
  block[14] = (lo >>> 8) & 0xff;
  block[15] = lo & 0xff;

  for (let i = 0; i < 16; i++) y[i] ^= block[i];
  return gfMul128(y, h);
}

function incrementCounter(counter: Uint8Array): void {
  for (let i = 15; i >= 12; i--) {
    counter[i] = (counter[i] + 1) & 0xff;
    if (counter[i] !== 0) break;
  }
}

export function encryptAes256GcmPure(
  plaintext: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array
): { ciphertext: Uint8Array; tag: Uint8Array } {
  if (iv.length !== GCM_IV_BYTES) throw new Error('AES-GCM requires a 12-byte IV.');
  const roundKeys = expandAes256Key(key);

  const h = new Uint8Array(16);
  aesEncryptBlock(new Uint8Array(16), roundKeys, h);

  const j0 = new Uint8Array(16);
  j0.set(iv, 0);
  j0[15] = 1;

  const s = new Uint8Array(16);
  aesEncryptBlock(j0, roundKeys, s);

  const ctr = new Uint8Array(j0);
  const keystream = new Uint8Array(16);
  const ciphertext = new Uint8Array(plaintext.length);

  for (let offset = 0; offset < plaintext.length; offset += 16) {
    incrementCounter(ctr);
    aesEncryptBlock(ctr, roundKeys, keystream);
    const len = Math.min(16, plaintext.length - offset);
    for (let i = 0; i < len; i++) {
      ciphertext[offset + i] = plaintext[offset + i] ^ keystream[i];
    }
  }

  const g = ghash(h, ciphertext);
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) tag[i] = s[i] ^ g[i];

  return { ciphertext, tag };
}

export function decryptAes256GcmPure(
  ciphertext: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array,
  tag: Uint8Array
): Uint8Array {
  if (iv.length !== GCM_IV_BYTES) throw new Error('AES-GCM requires a 12-byte IV.');
  if (tag.length !== GCM_TAG_BYTES) throw new Error('AES-GCM requires a 16-byte auth tag.');

  const roundKeys = expandAes256Key(key);

  const h = new Uint8Array(16);
  aesEncryptBlock(new Uint8Array(16), roundKeys, h);

  const j0 = new Uint8Array(16);
  j0.set(iv, 0);
  j0[15] = 1;

  const s = new Uint8Array(16);
  aesEncryptBlock(j0, roundKeys, s);

  const g = ghash(h, ciphertext);
  let tagDiff = 0;
  for (let i = 0; i < 16; i++) {
    tagDiff |= (s[i] ^ g[i]) ^ tag[i];
  }
  if (tagDiff !== 0) {
    throw new Error('Authentication failed: invalid key or corrupted backup file.');
  }

  const ctr = new Uint8Array(j0);
  const keystream = new Uint8Array(16);
  const plaintext = new Uint8Array(ciphertext.length);

  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    incrementCounter(ctr);
    aesEncryptBlock(ctr, roundKeys, keystream);
    const len = Math.min(16, ciphertext.length - offset);
    for (let i = 0; i < len; i++) {
      plaintext[offset + i] = ciphertext[offset + i] ^ keystream[i];
    }
  }

  return plaintext;
}

// ── High-Level Envelope Seal / Open ──────────────────────────────────────────

export function isEncryptedBackupEnvelope(bytes: Uint8Array): boolean {
  if (bytes.length < ENCRYPTED_BACKUP_MAGIC.length + GCM_IV_BYTES + GCM_TAG_BYTES) {
    return false;
  }
  for (let i = 0; i < ENCRYPTED_BACKUP_MAGIC.length; i++) {
    if (bytes[i] !== ENCRYPTED_BACKUP_MAGIC[i]) return false;
  }
  return true;
}

export function sealBackupBytes(plaintext: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const { ciphertext, tag } = encryptAes256GcmPure(plaintext, key, iv);
  const envelope = new Uint8Array(
    ENCRYPTED_BACKUP_MAGIC.length + GCM_IV_BYTES + GCM_TAG_BYTES + ciphertext.length
  );
  let offset = 0;
  envelope.set(ENCRYPTED_BACKUP_MAGIC, offset);
  offset += ENCRYPTED_BACKUP_MAGIC.length;
  envelope.set(iv, offset);
  offset += GCM_IV_BYTES;
  envelope.set(tag, offset);
  offset += GCM_TAG_BYTES;
  envelope.set(ciphertext, offset);
  return envelope;
}

export function openBackupBytes(envelope: Uint8Array, key: Uint8Array): Uint8Array {
  if (!isEncryptedBackupEnvelope(envelope)) {
    throw new Error('Invalid encrypted backup header (expected IPOVBAK1).');
  }
  let offset = ENCRYPTED_BACKUP_MAGIC.length;
  const iv = envelope.slice(offset, offset + GCM_IV_BYTES);
  offset += GCM_IV_BYTES;
  const tag = envelope.slice(offset, offset + GCM_TAG_BYTES);
  offset += GCM_TAG_BYTES;
  const ciphertext = envelope.slice(offset);
  return decryptAes256GcmPure(ciphertext, key, iv, tag);
}
