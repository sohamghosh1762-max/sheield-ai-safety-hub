# Server Functions Reference

This document catalogs every server function implemented in the **SHEield AI** codebase across `src/lib/auth.server.ts`, `src/lib/dashboard.server.ts`, and `src/lib/profile.server.ts`.

---

## 1. Authentication Server Functions (`src/lib/auth.server.ts`)

### `registerUser`

- **Method**: `POST`
- **Auth Required**: No
- **Input**: `{ full_name, email, phone, password, emergency_contact_name?, emergency_contact_number? }`
- **Validation**: `registerSchema` (Zod)
- **Database Effect**: Creates a `User` record with hashed password, issues JWT session cookie.
- **Output**: `{ success: true, user: { id, email, full_name, ... } }`

### `loginUser`

- **Method**: `POST`
- **Auth Required**: No
- **Input**: `{ email, password }`
- **Validation**: `loginSchema` (Zod)
- **Database Effect**: Verifies password against PBKDF2 hash, records `LoginHistory`, issues JWT session cookie.
- **Output**: `{ success: true, user: { id, email, full_name } }`

### `logoutUser`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: None
- **Database Effect**: Clears the `sheield_session` HTTP-only cookie.
- **Output**: `{ success: true }`

### `getCurrentUser`

- **Method**: `GET`
- **Auth Required**: Yes (Returns `null` if unauthenticated)
- **Output**: `{ user: User | null }`

### `requestPasswordReset`

- **Method**: `POST`
- **Input**: `{ email }`
- **Database Effect**: Creates a temporary token entry in `PasswordReset` with 30-minute expiry.
- **Output**: `{ success: true, message: string, token: string }`

### `resetPasswordWithToken`

- **Method**: `POST`
- **Input**: `{ token, newPassword }`
- **Database Effect**: Verifies token validity, updates `User.password_hash`, deletes used token.
- **Output**: `{ success: true, message: string }`

---

## 2. Dashboard Server Functions (`src/lib/dashboard.server.ts`)

### `getDashboardData`

- **Method**: `GET`
- **Auth Required**: Yes
- **Input**: None
- **Database Effect**: Retrieves user profile with relations (`preferences`, `journeys`, `reports`, `notifications`). Auto-seeds baseline data if empty.
- **Output**: `{ user, preferences, journeys, reports, notifications }`

### `updateUserPreferences`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ risk_alerts: boolean, silent_guardian: boolean, location_sharing: boolean }`
- **Database Effect**: Updates `UserPreference` record.
- **Output**: `{ success: true, preferences: UserPreference }`

### `triggerSosAlert`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: None
- **Database Effect**: Inserts high-risk `Report` and unread `Notification` entry for active user.
- **Output**: `{ success: true, report: Report }`

### `saveRideVerification`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ vehicle_number, driver_name, ride_provider, verification_status, safety_score, pickup_location?, destination? }`
- **Database Effect**: Inserts new record in `RideVerification`.
- **Output**: `{ success: true, verification: RideVerification }`

### `getRideVerifications`

- **Method**: `GET`
- **Auth Required**: Yes
- **Input**: None
- **Database Effect**: Retrieves ordered verification history for active user. Auto-seeds sample verifications if none exist.
- **Output**: `{ verifications: RideVerification[] }`

---

## 3. Profile Server Functions (`src/lib/profile.server.ts`)

### `updatePersonalDetails`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ full_name, username?, email, phone, dob?, gender? }`
- **Database Effect**: Updates core personal details with uniqueness checks.

### `updateAddressDetails`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ address_location?, address_city?, address_state?, address_country?, address_pincode? }`
- **Database Effect**: Updates address columns on `User`.

### `updateEmergencyContacts`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ emergency_contacts: Array<{ id, name, relationship, phone, email?, avatar? }> }`
- **Validation**: Requires 1 to 5 contacts.
- **Database Effect**: Persists JSON array and syncs primary contact.

### `updateMedicalInfo`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ medical_blood_group?, medical_allergies?, medical_conditions?, medical_notes? }`
- **Database Effect**: Updates medical attributes on `User`.

### `changeUserPassword`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: `{ currentPassword, newPassword, confirmPassword }`
- **Database Effect**: Validates current password, hashes new password via PBKDF2, updates `last_password_change`.

### `updateNotificationPreferences` & `updatePrivacySettings`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: Respective boolean preference flags.
- **Database Effect**: Updates notification and privacy columns on `User`.

### `deleteUserAccount`

- **Method**: `POST`
- **Auth Required**: Yes
- **Input**: None
- **Database Effect**: Deletes user with cascade and clears session cookie.

---

## FCM Device Registration & SOS Diagnostics (`fcm-devices.server.ts`, `emergency-sos.server.ts`)

- `registerFcmDevice`, `unregisterFcmDevice`, `listFcmDevices`: Manage authenticated user Web Push FCM device tokens (`token_masked` returned; raw tokens never exposed in list APIs).
- `sendTestFcmNotification`: Dispatches a live FCM HTTP v1 test push to the user's registered device(s) and deactivates permanently invalid tokens.
- `getEmergencyContactsPushStatus`: Resolves emergency contacts against registered SHEield AI accounts via decrypted phone or email and reports push readiness.
- `getSosNotificationDiagnostics`: Returns contact account/device coverage, active/invalid token counts, and recent dispatch attempt statistics.

---

## SHEI – AI Safety Companion (`shei-companion.server.ts`)

- `getSheiServiceStatus`, `listSheiConversations`, `getSheiConversation`, `deleteSheiConversation`, `sendSheiMessage`: Authenticated, ownership-scoped, rate-limited conversational safety assistant with AES-256-GCM encrypted message storage, multilingual emergency-intent detection, and optional `GEMINI_API_KEY` / `OPENAI_API_KEY` integration with Safety NLP fallback.

---

## XGBoost Route Safety & OpenRouter (`safety-intelligence-xgboost.server.ts`)

- `getXgboostModelStatus`: Returns Python XGBoost model availability (`AWAITING_DATASET` until trained on a verified dataset).
- `analyzeRouteSafetyWithXgboost`: Runs OSRM route planning, segment feature extraction, incident matching, and XGBoost inference when available.
- `getEligibleSafetyIncidents`: Geographic and category-filtered verified incidents without PII.
- `explainRouteAnalysis`: Optional OpenRouter route comparison explanation (`OPENROUTER_API_KEY`) with deterministic backend fallback.
- `trainXgboostModelAdmin` & `previewAndImportSafetyDataset`: Admin-session-only (`verifyAdminJWT`) dataset preview/import and XGBoost training endpoints.

---

## Cross References

- [Authentication Flow](authentication.md)
- [Prisma Schema Reference](prisma-schema.md)
- [API Overview](../api/overview.md)
