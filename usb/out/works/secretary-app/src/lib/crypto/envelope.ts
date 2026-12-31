/**
 * Client-side envelope encryption for the private vault, money figures, notes and documents.
 *
 * - A random 256-bit data key (DEK) encrypts everything with AES-256-GCM.
 * - The DEK is stored only in wrapped form; the wrapping key comes from the user's
 *   passphrase through PBKDF2-SHA256 (600,000 iterations), so the server never sees
 *   the passphrase, the DEK or any plaintext.
 * - Every ciphertext is bound to where it lives (additional authenticated data such as
 *   "sec_ledger:<row id>"), so a ciphertext copied into another row fails to decrypt.
 *
 * Works in browsers and in Node 20+ (globalThis.crypto.subtle).
 */

export const KDF_ITERATIONS = 600_000;
const FORMAT_VERSION = 1;
const CHECK_PLAINTEXT = "secretary-keyring-check-v1";

/** KDF parameters stored next to the wrapped key. */
export interface KdfParams {
  name: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
}

/** A sealed value: base64 nonce and ciphertext (GCM tag appended). */
export interface Sealed {
  v: 1;
  iv: string;
  ct: string;
}

/** What is stored in the database for a user's keyring. */
export interface KeyringRecord {
  kdf: KdfParams;
  salt: string;
  wrapped_key: Sealed;
  check_value: Sealed;
}

/** Raised when a passphrase is wrong or a ciphertext was altered. Carries no detail. */
export class CryptoError extends Error {
  constructor(message = "That passphrase didn't unlock your vault.") {
    super(message);
    this.name = "CryptoError";
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new CryptoError("This browser can't do secure encryption. Use a current Chrome, Edge, Safari or Firefox.");
  return s;
}

/** Standard base64 of bytes. */
export function toB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Bytes of a standard base64 string. */
export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Cryptographically random bytes. */
export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

/** URL-safe random token (used for the private calendar feed link). */
export function randomToken(bytes = 32): string {
  return toB64(randomBytes(bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Lowercase hex SHA-256 of a UTF-8 string. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await subtle().digest("SHA-256", enc.encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function deriveWrappingKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, kdf: KdfParams): Promise<CryptoKey> {
  if (kdf.name !== "PBKDF2" || kdf.hash !== "SHA-256" || kdf.iterations < 100_000) {
    throw new CryptoError("Unsupported key settings.");
  }
  const base = await subtle().importKey("raw", enc.encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: kdf.iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}

async function sealBytes(key: CryptoKey, aad: string, data: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await subtle().encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, data),
  );
  return { v: FORMAT_VERSION, iv: toB64(iv), ct: toB64(ct) };
}

async function openBytes(key: CryptoKey, aad: string, sealed: Sealed): Promise<Uint8Array<ArrayBuffer>> {
  if (!sealed || sealed.v !== FORMAT_VERSION || typeof sealed.iv !== "string" || typeof sealed.ct !== "string") {
    throw new CryptoError("This item was saved in a format this app can't read.");
  }
  try {
    return new Uint8Array(
      await subtle().decrypt(
        { name: "AES-GCM", iv: fromB64(sealed.iv), additionalData: enc.encode(aad) },
        key,
        fromB64(sealed.ct),
      ),
    );
  } catch {
    throw new CryptoError("This item couldn't be decrypted. It may have been changed or belongs elsewhere.");
  }
}

async function wrap(dek: CryptoKey, wrappingKey: CryptoKey): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await subtle().wrapKey("raw", dek, wrappingKey, { name: "AES-GCM", iv, additionalData: enc.encode("dek") }),
  );
  return { v: FORMAT_VERSION, iv: toB64(iv), ct: toB64(ct) };
}

async function unwrap(record: KeyringRecord, passphrase: string, extractable: boolean): Promise<CryptoKey> {
  const wrappingKey = await deriveWrappingKey(passphrase, fromB64(record.salt), record.kdf);
  let dek: CryptoKey;
  try {
    dek = await subtle().unwrapKey(
      "raw",
      fromB64(record.wrapped_key.ct),
      wrappingKey,
      { name: "AES-GCM", iv: fromB64(record.wrapped_key.iv), additionalData: enc.encode("dek") },
      { name: "AES-GCM", length: 256 },
      extractable,
      ["encrypt", "decrypt"],
    );
  } catch {
    throw new CryptoError();
  }
  const check = dec.decode(await openBytes(dek, "keyring-check", record.check_value).catch(() => {
    throw new CryptoError();
  }));
  if (check !== CHECK_PLAINTEXT) throw new CryptoError();
  return dek;
}

/** Make a new keyring. Returns what to store and the ready-to-use (non-extractable) key. */
export async function createKeyring(
  passphrase: string,
  iterations = KDF_ITERATIONS,
): Promise<{ record: KeyringRecord; key: CryptoKey }> {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new CryptoError(problem);
  const kdf: KdfParams = { name: "PBKDF2", hash: "SHA-256", iterations };
  const salt = randomBytes(16);
  const dek = await subtle().generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const wrappingKey = await deriveWrappingKey(passphrase, salt, kdf);
  const record: KeyringRecord = {
    kdf,
    salt: toB64(salt),
    wrapped_key: await wrap(dek, wrappingKey),
    check_value: await sealBytes(dek, "keyring-check", enc.encode(CHECK_PLAINTEXT)),
  };
  // Hand back a non-extractable copy so page scripts can use it but never read it out.
  const key = await unwrap(record, passphrase, false);
  return { record, key };
}

/** Unlock with the passphrase. Throws CryptoError (no detail) when it's wrong. */
export async function unlockKeyring(record: KeyringRecord, passphrase: string): Promise<CryptoKey> {
  return unwrap(record, passphrase, false);
}

/** Re-wrap the same data key under a new passphrase. Existing data stays readable. */
export async function changePassphrase(
  record: KeyringRecord,
  oldPassphrase: string,
  newPassphrase: string,
): Promise<KeyringRecord> {
  const problem = passphraseProblem(newPassphrase);
  if (problem) throw new CryptoError(problem);
  const dek = await unwrap(record, oldPassphrase, true);
  const salt = randomBytes(16);
  const kdf: KdfParams = { ...record.kdf, iterations: Math.max(record.kdf.iterations, KDF_ITERATIONS) };
  const wrappingKey = await deriveWrappingKey(newPassphrase, salt, kdf);
  return { kdf, salt: toB64(salt), wrapped_key: await wrap(dek, wrappingKey), check_value: record.check_value };
}

/** Encrypt any JSON value, bound to `aad` (for example "sec_ledger:<id>"). */
export async function sealJson(key: CryptoKey, aad: string, value: unknown): Promise<Sealed> {
  return sealBytes(key, aad, enc.encode(JSON.stringify(value)));
}

/** Decrypt a value sealed with {@link sealJson} under the same `aad`. */
export async function openJson<T>(key: CryptoKey, aad: string, sealed: Sealed): Promise<T> {
  return JSON.parse(dec.decode(await openBytes(key, aad, sealed))) as T;
}

/** Encrypt file bytes. Output: 12-byte nonce followed by ciphertext. */
export async function sealFile(key: CryptoKey, aad: string, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, data));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}

/** Decrypt bytes produced by {@link sealFile}. */
export async function openFile(key: CryptoKey, aad: string, blob: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (blob.length < 29) throw new CryptoError("This file is damaged.");
  try {
    return new Uint8Array(
      await subtle().decrypt(
        { name: "AES-GCM", iv: blob.slice(0, 12), additionalData: enc.encode(aad) },
        key,
        blob.slice(12),
      ),
    );
  } catch {
    throw new CryptoError("This file couldn't be decrypted. It may have been changed.");
  }
}

/** Plain-English reason a passphrase is too weak, or null when it's acceptable. */
export function passphraseProblem(passphrase: string): string | null {
  if (typeof passphrase !== "string" || passphrase.length < 12) {
    return "Use at least 12 characters. A short sentence you'll remember works well.";
  }
  if (/^(.)\1+$/.test(passphrase)) return "Avoid repeating one character.";
  const lowered = passphrase.toLowerCase();
  for (const weak of ["password", "123456", "qwerty", "letmein", "passphrase"]) {
    if (lowered.includes(weak) && passphrase.length < weak.length + 8) return "That's too easy to guess. Try a short sentence instead.";
  }
  return null;
}
