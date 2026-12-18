import test from "node:test";
import assert from "node:assert/strict";
import {
  encryptField,
  decryptField,
  decryptFieldStrict,
  encryptEmergencyContacts,
  decryptEmergencyContacts,
  validateEncryptionConfig,
  isEncryptedField,
} from "../crypto.server.ts";

test("AES-256-GCM validates 64-char hex ENCRYPTION_SECRET and uses unique IVs", () => {
  const prevSecret = process.env.ENCRYPTION_SECRET;
  process.env.ENCRYPTION_SECRET =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try {
    const cfg = validateEncryptionConfig();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.algorithm, "aes-256-gcm");
    assert.equal(cfg.keyBits, 256);

    const plain = "Salt Lake Sector V, Kolkata";
    const c1 = encryptField(plain);
    const c2 = encryptField(plain);
    assert.ok(c1 && c2);
    assert.notEqual(c1, c2, "Each encryption must generate a unique random IV");
    assert.equal(isEncryptedField(c1), true);
    assert.equal(decryptField(c1), plain);
    assert.equal(decryptFieldStrict(c2), plain);
  } finally {
    if (prevSecret !== undefined) process.env.ENCRYPTION_SECRET = prevSecret;
    else delete process.env.ENCRYPTION_SECRET;
  }
});

test("AES-256-GCM rejects tampered ciphertext and authentication tag failures", () => {
  const prevSecret = process.env.ENCRYPTION_SECRET;
  process.env.ENCRYPTION_SECRET =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  try {
    const cipher = encryptField("Confidential emergency medical note")!;
    const [ivHex, tagHex, encHex] = cipher.split(":");
    const tamperedTag = (tagHex![0] === "a" ? "b" : "a") + tagHex!.slice(1);
    const tampered = `${ivHex}:${tamperedTag}:${encHex}`;

    assert.throws(() => decryptFieldStrict(tampered));
    assert.equal(decryptField(tampered), null);
  } finally {
    if (prevSecret !== undefined) process.env.ENCRYPTION_SECRET = prevSecret;
    else delete process.env.ENCRYPTION_SECRET;
  }
});

test("Emergency contact records encrypt and decrypt name, phone, and email cleanly", () => {
  const contacts = [
    {
      id: "c1",
      name: "Rupa Ghosh",
      relationship: "Mother",
      phone: "+91 98300 12345",
      email: "rupa@example.com",
    },
  ];
  const encrypted = encryptEmergencyContacts(contacts);
  assert.notEqual(encrypted[0]!.phone, contacts[0]!.phone);
  assert.notEqual(encrypted[0]!.email, contacts[0]!.email);
  assert.equal(isEncryptedField(encrypted[0]!.phone), true);

  const decrypted = decryptEmergencyContacts(encrypted);
  assert.deepEqual(decrypted, contacts);
  // Legacy plaintext compatibility
  assert.equal(decryptField("Legacy Plaintext Address"), "Legacy Plaintext Address");
});
