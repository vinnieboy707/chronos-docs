import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import {
  CryptoError,
  changePassphrase,
  createKeyring,
  fromB64,
  openFile,
  openJson,
  passphraseProblem,
  randomToken,
  sealFile,
  sealJson,
  sha256Hex,
  toB64,
  unlockKeyring,
} from "@/lib/crypto/envelope";

const PASS = "correct horse battery staple";
const FAST = 100_000; // keep tests quick; production uses 600,000

function hasPythonCryptography(): boolean {
  try {
    execFileSync("python3", ["-I", "-c", "import cryptography"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("keyring", () => {
  it("unlocks with the right passphrase and rejects a wrong one", async () => {
    const { record, key } = await createKeyring(PASS, FAST);
    expect(key.extractable).toBe(false);
    const again = await unlockKeyring(record, PASS);
    const sealed = await sealJson(key, "sec_vault:u1", { ssn: "000-00-0000" });
    expect(await openJson(again, "sec_vault:u1", sealed)).toEqual({ ssn: "000-00-0000" });
    await expect(unlockKeyring(record, "correct horse battery stapl")).rejects.toBeInstanceOf(CryptoError);
  });

  it("refuses weak passphrases", async () => {
    expect(passphraseProblem("short")).toMatch(/12 characters/);
    expect(passphraseProblem("aaaaaaaaaaaaaaa")).toMatch(/repeating/);
    expect(passphraseProblem("password1234")).toMatch(/too easy/);
    expect(passphraseProblem(PASS)).toBeNull();
    await expect(createKeyring("short", FAST)).rejects.toBeInstanceOf(CryptoError);
  });

  it("changing the passphrase keeps old data readable and retires the old passphrase", async () => {
    const { record, key } = await createKeyring(PASS, FAST);
    const sealed = await sealJson(key, "sec_ledger:1", { amountCents: 12345 });
    const next = await changePassphrase(record, PASS, "a brand new sentence here");
    const k2 = await unlockKeyring(next, "a brand new sentence here");
    expect(await openJson(k2, "sec_ledger:1", sealed)).toEqual({ amountCents: 12345 });
    await expect(unlockKeyring(next, PASS)).rejects.toBeInstanceOf(CryptoError);
    expect(next.kdf.iterations).toBe(600_000);
  });
});

describe("sealing", () => {
  it("binds ciphertext to its location and detects tampering", async () => {
    const { key } = await createKeyring(PASS, FAST);
    const sealed = await sealJson(key, "sec_ledger:row-a", { memo: "Test Person rent" });
    await expect(openJson(key, "sec_ledger:row-b", sealed)).rejects.toBeInstanceOf(CryptoError);
    const ct = fromB64(sealed.ct);
    ct[0] ^= 1;
    await expect(openJson(key, "sec_ledger:row-a", { ...sealed, ct: toB64(ct) })).rejects.toBeInstanceOf(CryptoError);
    expect(JSON.stringify(sealed)).not.toContain("Test Person");
  });

  it("uses a fresh nonce for every seal", async () => {
    const { key } = await createKeyring(PASS, FAST);
    const a = await sealJson(key, "x", 1);
    const b = await sealJson(key, "x", 1);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it("round-trips files and rejects a file moved to another path", async () => {
    const { key } = await createKeyring(PASS, FAST);
    const data = new Uint8Array([37, 80, 68, 70, 0, 1, 2, 255]);
    const blob = await sealFile(key, "u1/doc-1", data);
    expect(Array.from(await openFile(key, "u1/doc-1", blob))).toEqual(Array.from(data));
    await expect(openFile(key, "u1/doc-2", blob)).rejects.toBeInstanceOf(CryptoError);
  });

  it("makes URL-safe tokens and correct SHA-256", async () => {
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("second route: Python cryptography reads the same format", () => {
  it.skipIf(!hasPythonCryptography())("derives the key and decrypts a sealed value independently", async () => {
    const { record, key } = await createKeyring(PASS, FAST);
    const sealed = await sealJson(key, "sec_vault:u9", { full_name: "Test Person" });
    const script = `
import sys, json, base64
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
rec = json.loads(sys.argv[1]); sealed = json.loads(sys.argv[2]); pw = sys.argv[3]
b = base64.b64decode
kek = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=b(rec["salt"]), iterations=rec["kdf"]["iterations"]).derive(pw.encode())
dek = AESGCM(kek).decrypt(b(rec["wrapped_key"]["iv"]), b(rec["wrapped_key"]["ct"]), b"dek")
check = AESGCM(dek).decrypt(b(rec["check_value"]["iv"]), b(rec["check_value"]["ct"]), b"keyring-check")
val = AESGCM(dek).decrypt(b(sealed["iv"]), b(sealed["ct"]), b"sec_vault:u9")
print(json.dumps({"check": check.decode(), "value": json.loads(val)}))
`;
    const out = execFileSync("python3", ["-I", "-c", script, JSON.stringify(record), JSON.stringify(sealed), PASS]).toString();
    expect(JSON.parse(out)).toEqual({ check: "secretary-keyring-check-v1", value: { full_name: "Test Person" } });
    // and the wrong passphrase fails there too
    expect(() =>
      execFileSync("python3", ["-I", "-c", script, JSON.stringify(record), JSON.stringify(sealed), "wrong passphrase!!"], { stdio: "pipe" }),
    ).toThrow();
  });
});
