# Emergency Data Protection

This document outlines safeguards protecting emergency contacts, medical records, and SOS dispatch payloads.

---

## Sensitive Emergency Fields

The `User` entity contains critical emergency data that requires specialized isolation:

- `emergency_contacts`: JSON array of trusted contacts (Names, Phone Numbers, Optional Emails, Relationships).
- `medical_blood_group`, `medical_allergies`, `medical_conditions`, `medical_notes`: Critical health records for first responders.
- `SosAlert.location_address`: Emergency location address stored on SOS incident records.
- `SheiMessage.content`: User and assistant messages in SHEI Safety Companion conversations.

---

## Application-Level Encryption (`ENCRYPTION_SECRET`)

- **Algorithm**: Authenticated `AES-256-GCM` (`src/lib/crypto.server.ts`) with a unique random 96-bit IV per encryption operation and 128-bit authentication tag (`iv:tag:ciphertext`).
- **Key Derivation & Validation**: 64-character hex `ENCRYPTION_SECRET` values are decoded directly into a full 256-bit (32-byte) key (`Buffer.from(raw, "hex")`); non-hex secrets (`>= 32` characters) are hashed via SHA-256. `src/lib/env.server.ts` enforces presence and strength at startup in non-test environments, and `validateEncryptionConfig()` checks configuration without logging secrets.
- **Tamper Detection**: `decryptFieldStrict()` rejects modified ciphertext or invalid authentication tags, while `decryptField()` fails closed (`null`) for corrupted payloads and preserves compatibility with legacy plaintext records.
- **FCM Tokens**: `FcmDeviceRegistration.fcm_token` is stored securely on the server and masked (`token_masked`) in API responses rather than encrypted in a way that would block Firebase HTTP v1 dispatch.

---

## Access Control Rules

1. **Owner Exclusivity**: Under normal operation, medical and contact data can only be read or edited by the authenticated user owning the record.
2. **Emergency Escalation**: When an SOS event is active, emergency contact numbers are retrieved solely by the dispatch worker to transmit the emergency broadcast.
3. **Transmission Encryption**: All emergency payloads transmitted to SMS gateways or emergency services are encrypted using TLS 1.3 in transit.

---

## Cross References

- [Silent SOS Feature](../features/silent-sos.md)
- [Data Privacy Guide](data-privacy.md)
- [Prisma Schema Reference](../backend/prisma-schema.md)
