/**
 * The small piece of HPKE (RFC 9180, base mode) that Privy's key export uses: DHKEM(P-256, HKDF-SHA256), HKDF-SHA256,
 * ChaCha20-Poly1305. A one-time key pair is made on the device, its public half goes to Privy, and Privy returns the wallet's
 * private key encrypted to it, so only this device can read it.
 */
import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { p256 } from '@noble/curves/p256';
import { expand, extract } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';

const te = new TextEncoder();
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
};
const u16 = (n: number): Uint8Array => new Uint8Array([n >> 8, n & 255]);
const KEM_ID = cat(te.encode('KEM'), u16(0x0010));
const HPKE_ID = cat(te.encode('HPKE'), u16(0x0010), u16(0x0001), u16(0x0003));
const V1 = te.encode('HPKE-v1');
const EMPTY = new Uint8Array(0);

const labeledExtract = (suite: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array): Uint8Array =>
  extract(sha256, cat(V1, suite, te.encode(label), ikm), salt);
const labeledExpand = (suite: Uint8Array, prk: Uint8Array, label: string, info: Uint8Array, len: number): Uint8Array =>
  expand(sha256, prk, cat(u16(len), V1, suite, te.encode(label), info), len);

/** DER prefix of a P-256 SubjectPublicKeyInfo holding an uncompressed point. */
const SPKI_PREFIX = Uint8Array.from([48, 89, 48, 19, 6, 7, 42, 134, 72, 206, 61, 2, 1, 6, 8, 42, 134, 72, 206, 61, 3, 1, 7, 3, 66, 0]);

export const b64 = (u: Uint8Array): string => btoa(String.fromCharCode(...u));
export const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface Recipient {
  secret: Uint8Array;
  /** Base64 DER SPKI, as Privy wants it. */
  publicKey: string;
}

export function newRecipient(): Recipient {
  const secret = p256.utils.randomPrivateKey();
  return { secret, publicKey: b64(cat(SPKI_PREFIX, p256.getPublicKey(secret, false))) };
}

function schedule(shared: Uint8Array): { key: Uint8Array; nonce: Uint8Array } {
  const ctx = cat(new Uint8Array([0]), labeledExtract(HPKE_ID, EMPTY, 'psk_id_hash', EMPTY), labeledExtract(HPKE_ID, EMPTY, 'info_hash', EMPTY));
  const secret = labeledExtract(HPKE_ID, shared, 'secret', EMPTY);
  return { key: labeledExpand(HPKE_ID, secret, 'key', ctx, 32), nonce: labeledExpand(HPKE_ID, secret, 'base_nonce', ctx, 12) };
}

function sharedSecret(dh: Uint8Array, enc: Uint8Array, pkR: Uint8Array): Uint8Array {
  const prk = labeledExtract(KEM_ID, EMPTY, 'eae_prk', dh);
  return labeledExpand(KEM_ID, prk, 'shared_secret', cat(enc, pkR), 32);
}

/** Opens what Privy sealed to `r` (both values base64). */
export function open(r: Recipient, encB64: string, ciphertextB64: string): string {
  const enc = unb64(encB64);
  const dh = p256.getSharedSecret(r.secret, enc, false).slice(1, 33);
  const { key, nonce } = schedule(sharedSecret(dh, enc, p256.getPublicKey(r.secret, false)));
  return new TextDecoder().decode(chacha20poly1305(key, nonce).decrypt(unb64(ciphertextB64)));
}

/** The sender's side, only for tests. */
export function sealForTest(publicKeyB64: string, text: string): { enc: string; ciphertext: string } {
  const pkR = unb64(publicKeyB64).slice(SPKI_PREFIX.length);
  const e = p256.utils.randomPrivateKey();
  const enc = p256.getPublicKey(e, false);
  const dh = p256.getSharedSecret(e, pkR, false).slice(1, 33);
  const { key, nonce } = schedule(sharedSecret(dh, enc, pkR));
  return { enc: b64(enc), ciphertext: b64(chacha20poly1305(key, nonce).encrypt(te.encode(text))) };
}
