import { describe, expect, it } from "vitest";
import {
  decryptAesGcm,
  encryptAesGcm,
  randomTokenHex,
  sha256Hex,
  timingSafeEqualHex,
} from "./crypto";

function makeBase64Key(seedByte = 7): string {
  const bytes = new Uint8Array(32);
  bytes.fill(seedByte);
  return btoa(String.fromCharCode(...bytes));
}

describe("worker/crypto", () => {
  it("computes standard SHA-256 hex digest", async () => {
    expect(await sha256Hex("hello")).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    );
  });

  it("generates distinct 256-bit random hex tokens", () => {
    const a = randomTokenHex();
    const b = randomTokenHex();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("compares hex strings in constant time", () => {
    const h = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    expect(timingSafeEqualHex(h, h)).toBe(true);
    expect(timingSafeEqualHex(h, `${h.slice(0, -1)}5`)).toBe(false);
    expect(timingSafeEqualHex(h, h.slice(0, 10))).toBe(false);
  });

  it("encrypts and decrypts a Google refresh token with AES-256-GCM and random IV", async () => {
    const key = makeBase64Key(42);
    const secret = "1//0g-fake-google-refresh-token-value";
    const c1 = await encryptAesGcm(secret, key);
    const c2 = await encryptAesGcm(secret, key);

    expect(c1).not.toBe(secret);
    expect(c1).not.toBe(c2); // random 12-byte IV per encryption
    expect(await decryptAesGcm(c1, key)).toBe(secret);
    expect(await decryptAesGcm(c2, key)).toBe(secret);
  });

  it("fails decryption with wrong key or tampered ciphertext", async () => {
    const key1 = makeBase64Key(1);
    const key2 = makeBase64Key(2);
    const encrypted = await encryptAesGcm("refresh-token", key1);

    await expect(decryptAesGcm(encrypted, key2)).rejects.toThrow();
    const tampered = `${encrypted.slice(0, -2)}AA`;
    await expect(decryptAesGcm(tampered, key1)).rejects.toThrow();
  });
});
