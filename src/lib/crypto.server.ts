import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Field-level encryption helper using AES-256-GCM.
 * Protects sensitive personal medical data and emergency contact details at rest.
 */

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // 96 bits for GCM
const AUTH_TAG_LENGTH = 16;

function getLegacyKey(raw: string): Buffer {
  const key = Buffer.alloc(32);
  Buffer.from(raw).copy(key);
  return key;
}

function deriveKeyFromSecret(raw: string): Buffer {
  // 64-char hex string represents full 256-bit (32-byte) key material
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  return createHash("sha256").update(raw, "utf8").digest();
}

function getRawSecret(): { raw: string; isTestFallback: boolean } {
  const isTest =
    process.env.NODE_ENV === "test" ||
    process.env.TEST_MODE === "true" ||
    Boolean(process.env.VITEST);

  const raw = process.env.ENCRYPTION_SECRET?.trim();
  if (!raw || raw.length < 32 || raw.includes("your_32_character_aes_gcm_encryption_key")) {
    if (isTest) {
      return { raw: "sheield-test-isolated-encryption-key-32b", isTestFallback: true };
    }
    throw new Error(
      "Security configuration error: ENCRYPTION_SECRET is missing, shorter than 32 characters, or set to a placeholder.",
    );
  }
  return { raw, isTestFallback: false };
}

function getEncryptionKey(): Buffer {
  const { raw, isTestFallback } = getRawSecret();
  if (isTestFallback) {
    return getLegacyKey(raw);
  }
  return deriveKeyFromSecret(raw);
}

/**
 * Validates ENCRYPTION_SECRET presence and strength without exposing the secret value.
 */
export function validateEncryptionConfig(): {
  configured: boolean;
  algorithm: string;
  keyBits: number;
} {
  const key = getEncryptionKey();
  return {
    configured: key.length === 32,
    algorithm: ALGORITHM,
    keyBits: key.length * 8,
  };
}

export function isEncryptedField(value: string | null | undefined): boolean {
  if (!value || !value.includes(":")) return false;
  const parts = value.split(":");
  if (parts.length !== 3) return false;
  return /^[0-9a-f]{24}$/i.test(parts[0]) && /^[0-9a-f]{32}$/i.test(parts[1]);
}

export function encryptField(plainText: string | null | undefined): string | null {
  if (!plainText) return null;
  if (isEncryptedField(plainText)) return plainText;
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  let encrypted = cipher.update(plainText, "utf8", "hex");
  encrypted += cipher.final("hex");
  const tag = cipher.getAuthTag().toString("hex");

  // Format: iv:tag:encrypted
  return `${iv.toString("hex")}:${tag}:${encrypted}`;
}

function decryptWithKey(ivHex: string, tagHex: string, encryptedHex: string, key: Buffer): string {
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(tag);
  let decrypted = decipher.update(encryptedHex, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

/**
 * Strictly decrypts an AES-256-GCM field and throws on tampered ciphertext or invalid auth tag.
 */
export function decryptFieldStrict(cipherText: string | null | undefined): string | null {
  if (!cipherText) return null;
  if (!isEncryptedField(cipherText)) return cipherText;

  const [ivHex, tagHex, encryptedHex] = cipherText.split(":");
  const primaryKey = getEncryptionKey();
  try {
    return decryptWithKey(ivHex, tagHex, encryptedHex, primaryKey);
  } catch (primaryErr) {
    // Support legacy records encrypted with truncated UTF-8 copy
    const { raw, isTestFallback } = getRawSecret();
    if (!isTestFallback) {
      try {
        return decryptWithKey(ivHex, tagHex, encryptedHex, getLegacyKey(raw));
      } catch {
        // Fall through and throw primary authentication failure
      }
    }
    throw primaryErr;
  }
}

export function decryptField(cipherText: string | null | undefined): string | null {
  if (!cipherText) return null;
  // If not in encrypted format (e.g. legacy plain text), return as is
  if (!isEncryptedField(cipherText)) return cipherText;

  try {
    return decryptFieldStrict(cipherText);
  } catch {
    // Safe fallback if key rotated or ciphertext is unreadable; never expose raw ciphertext
    return null;
  }
}

export interface EmergencyContactRecord {
  id: string;
  name: string;
  relationship: string;
  phone: string;
  email?: string;
  avatar?: string;
}

export function encryptEmergencyContacts(
  contacts: EmergencyContactRecord[],
): EmergencyContactRecord[] {
  return contacts.map((c) => ({
    ...c,
    name: encryptField(c.name) || c.name,
    phone: encryptField(c.phone) || c.phone,
    ...(c.email?.trim() ? { email: encryptField(c.email.trim()) || c.email.trim() } : {}),
  }));
}

export function decryptEmergencyContacts(contacts: unknown): EmergencyContactRecord[] {
  if (!Array.isArray(contacts)) return [];
  const result: EmergencyContactRecord[] = [];
  for (const c of contacts as any[]) {
    if (!c || typeof c !== "object") continue;
    const decryptedName = typeof c.name === "string" ? decryptField(c.name) : null;
    const decryptedPhone = typeof c.phone === "string" ? decryptField(c.phone) : null;
    const decryptedEmail =
      typeof c.email === "string" && c.email.trim() ? decryptField(c.email) : null;
    if (decryptedName && decryptedPhone) {
      result.push({
        id: String(c.id || ""),
        name: decryptedName,
        relationship: String(c.relationship || "Emergency Contact"),
        phone: decryptedPhone,
        ...(decryptedEmail ? { email: decryptedEmail } : {}),
        ...(c.avatar ? { avatar: String(c.avatar) } : {}),
      });
    }
  }
  return result;
}

export function decryptUserSensitiveFields<T extends Record<string, any> | null | undefined>(
  user: T,
): T {
  if (!user || typeof user !== "object") return user;
  const { password_hash: _omitHash, ...safeUser } = user as any;
  return {
    ...safeUser,
    emergency_contact_name: decryptField(safeUser.emergency_contact_name),
    emergency_contact_number: decryptField(safeUser.emergency_contact_number),
    emergency_contacts: decryptEmergencyContacts(safeUser.emergency_contacts),
    medical_blood_group: decryptField(safeUser.medical_blood_group),
    medical_allergies: decryptField(safeUser.medical_allergies),
    medical_conditions: decryptField(safeUser.medical_conditions),
    medical_notes: decryptField(safeUser.medical_notes),
  } as T;
}
