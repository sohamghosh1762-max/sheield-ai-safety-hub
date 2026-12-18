# Environment Variables Configuration

This document outlines all environment variables utilized within the **SHEield AI** project, including database connection parameters, authentication secrets, Firebase client/server configurations, and runtime parameters.

---

## Environment File Structure

The project relies on environment variables loaded at runtime. Never commit `.env` or production credentials to source control.

| Environment File  | Purpose                                                                 | Version Controlled |
| ----------------- | ----------------------------------------------------------------------- | ------------------ |
| `.env`            | Local development variables, Firebase secrets, and database credentials | No (`.gitignore`)  |
| `.env.example`    | Template demonstrating required variables with placeholders             | Yes                |
| `.env.production` | Production deployment variables (managed via CI/CD secrets)             | No                 |

---

## Variable Reference

### 1. Database & Core Session Security

#### `DATABASE_URL`

- **Type**: String (URI)
- **Required**: Yes
- **Usage**: Configures the PostgreSQL connection string for Prisma ORM client and database queries.
- **Example**:
  ```env
  DATABASE_URL="postgresql://username:password@localhost:5432/sheield_safety_db?schema=public"
  ```

#### `JWT_SECRET`

- **Type**: String
- **Required**: Yes
- **Usage**: Used by `jose` in `src/lib/auth.server.ts` to sign and verify HS256 application session tokens in the `sheield_session` HTTP-only cookie.
- **Example**:
  ```env
  JWT_SECRET="your_high_entropy_jwt_secret_min_32_characters"
  ENCRYPTION_SECRET="your_64_hex_char_or_32_plus_char_aes_gcm_key"
  ```

- `ENCRYPTION_SECRET` is required in non-test environments for AES-256-GCM field encryption of emergency contacts, medical notes, SOS location addresses, and SHEI companion messages.

---

### 2. Firebase Client Web SDK (`VITE_FIREBASE_*`)

These variables configure client-side Firebase Authentication (Google Sign-In, Phone OTP, reCAPTCHA).

| Variable                            | Required | Default / Description                    |
| ----------------------------------- | -------- | ---------------------------------------- |
| `VITE_FIREBASE_API_KEY`             | Yes      | Web API key from Firebase Console        |
| `VITE_FIREBASE_AUTH_DOMAIN`         | Optional | `shield-ai-ddb05.firebaseapp.com`        |
| `VITE_FIREBASE_PROJECT_ID`          | Optional | `shield-ai-ddb05`                        |
| `VITE_FIREBASE_STORAGE_BUCKET`      | Optional | `shield-ai-ddb05.firebasestorage.app`    |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional | Sender ID from Firebase project settings |
| `VITE_FIREBASE_APP_ID`              | Optional | Web App ID from Firebase Console         |
| `VITE_FIREBASE_MEASUREMENT_ID`      | Optional | Optional Google Analytics Measurement ID |
| `VITE_FIREBASE_VAPID_KEY`           | Push/FCM | Web Push VAPID public key for FCM tokens |

---

### 3. Firebase Admin SDK (Server-Side Token Verification)

These variables configure server-side ID token verification in `src/lib/firebase-admin.server.ts`. Never expose these variables to the frontend.

| Variable                       | Required    | Description                                       |
| ------------------------------ | ----------- | ------------------------------------------------- |
| `FIREBASE_PROJECT_ID`          | Optional    | `shield-ai-ddb05`                                 |
| `FIREBASE_CLIENT_EMAIL`        | Production  | Service account client email                      |
| `FIREBASE_PRIVATE_KEY`         | Production  | Service account private key (with escaped `\n`)   |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Alternative | Raw JSON or Base64 string of service account file |

---

## Complete Template (`.env.example`)

```env
# ==============================================================================
# SHEield AI Environment Configuration Template
# ==============================================================================

# Relational Database Connection (PostgreSQL)
DATABASE_URL="postgresql://username:password@localhost:5432/sheield_safety_db?schema=public"

# Authentication & Session Security (Min 32 characters)
JWT_SECRET="your_high_entropy_jwt_secret_min_32_characters"

# Firebase Client Configuration (Web SDK)
VITE_FIREBASE_API_KEY=""
VITE_FIREBASE_AUTH_DOMAIN="shield-ai-ddb05.firebaseapp.com"
VITE_FIREBASE_PROJECT_ID="shield-ai-ddb05"
VITE_FIREBASE_STORAGE_BUCKET="shield-ai-ddb05.firebasestorage.app"
VITE_FIREBASE_MESSAGING_SENDER_ID=""
VITE_FIREBASE_APP_ID=""
VITE_FIREBASE_MEASUREMENT_ID=""

# Firebase Admin SDK Configuration (Server-side Token Verification)
FIREBASE_PROJECT_ID="shield-ai-ddb05"
FIREBASE_CLIENT_EMAIL=""
FIREBASE_PRIVATE_KEY=""
# Or raw JSON / Base64 string of service account key
FIREBASE_SERVICE_ACCOUNT_KEY=""

# External Integrations (Optional)
# OPENWEATHER_API_KEY="your_openweather_key"
# OPENROUTER_API_KEY=""
# OPENROUTER_MODEL="openrouter/free"
# OPENROUTER_SITE_URL="http://localhost:8080"
# OPENROUTER_SITE_NAME="SHEield AI"
# GEMINI_API_KEY=""
# OPENAI_API_KEY=""
```

---

## Cross References

- [Backend Authentication Architecture](../backend/authentication.md)
- [Authentication Security Details](../security/authentication-security.md)
- [Environment Configuration](../deployment/environment-configuration.md)
