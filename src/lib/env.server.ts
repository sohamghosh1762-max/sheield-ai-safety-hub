import { z } from "zod";
import fs from "node:fs";
import path from "node:path";

/**
 * Centralized, fail-fast server environment configuration.
 * Loads `.env` once on server startup, trims accidental whitespace/quotes,
 * supports backward-compatible aliases (e.g. PYTHON_PATH -> PYTHON_BIN),
 * and never logs secret values.
 */

let _envLoaded = false;

export function loadDotEnvOnce(): void {
  if (_envLoaded || typeof window !== "undefined") return;
  _envLoaded = true;

  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;

    const content = fs.readFileSync(envPath, "utf-8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) continue;

      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      val = val.trim();

      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Do not crash if .env is unreadable; schema validation will report missing required vars.
  }
}

function emptyToUndefined(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const optionalTrimmedString = z.preprocess(emptyToUndefined, z.string().optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());

const booleanFlag = z.preprocess((val) => {
  if (typeof val === "boolean") return val;
  if (typeof val !== "string") return undefined;
  const norm = val.trim().toLowerCase();
  if (norm === "true" || norm === "1" || norm === "yes") return true;
  if (norm === "false" || norm === "0" || norm === "no" || norm === "") return false;
  return val;
}, z.boolean().optional());

const isTestRuntime = () =>
  process.env.NODE_ENV === "test" ||
  process.env.TEST_MODE === "true" ||
  Boolean(process.env.VITEST);

const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    TEST_MODE: booleanFlag.default(false),
    TEST_USE_REAL_DB: booleanFlag.default(false),

    // Database
    DATABASE_URL: optionalTrimmedString,

    // Auth & Field Encryption
    JWT_SECRET: optionalTrimmedString,
    ENCRYPTION_SECRET: optionalTrimmedString,
    COOKIE_SECURE: booleanFlag,

    // Python ML & Evaluation Subsystems
    PYTHON_BIN: optionalTrimmedString,
    PYTHON_PATH: optionalTrimmedString, // Legacy alias supported for backward compatibility
    FORCE_ML_FALLBACK: booleanFlag.default(false),
    ML_SUBPROCESS_TIMEOUT_MS: z.coerce.number().int().positive().max(120000).default(10000),
    ML_PLATE_DETECTOR_URL: optionalUrl,
    PLATE_OCR_SERVICE_URL: optionalUrl,
    PLATE_OCR_API_KEY: optionalTrimmedString,
    YOLO_WEIGHTS_PATH: optionalTrimmedString,
    DETECTION_CONFIDENCE_THRESHOLD: z.coerce.number().min(0.01).max(1).default(0.25),
    OCR_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.2),
    NEWS_CLASSIFIER_ABSTENTION_THRESHOLD: z.coerce.number().min(0).max(1).default(0.58),
    NEWS_CLASSIFIER_TIMEOUT_MS: z.coerce.number().int().positive().max(15000).default(3000),

    // Firebase Admin SDK
    FIREBASE_PROJECT_ID: optionalTrimmedString,
    FIREBASE_CLIENT_EMAIL: optionalTrimmedString,
    FIREBASE_PRIVATE_KEY: optionalTrimmedString,
    FIREBASE_SERVICE_ACCOUNT_KEY: optionalTrimmedString,
    FIREBASE_STORAGE_BUCKET: optionalTrimmedString,

    // External Safety & Telemetry APIs
    OPENWEATHER_API_KEY: optionalTrimmedString,
    NEWS_API_KEY: optionalTrimmedString,
    GNEWS_API_KEY: optionalTrimmedString,

    // Geocoding
    GEOCODING_PROVIDER: z
      .preprocess(
        (v) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : "nominatim"),
        z.enum(["nominatim", "locationiq", "custom"]),
      )
      .default("nominatim"),
    GEOCODING_API_KEY: optionalTrimmedString,
    GEOCODING_ENDPOINT: optionalUrl,

    // Email & Notifications
    RESEND_API_KEY: optionalTrimmedString,
    SENDGRID_API_KEY: optionalTrimmedString,
    NEWSLETTER_FROM_EMAIL: optionalTrimmedString,
    EMAIL_FROM: optionalTrimmedString,
    APP_BASE_URL: z.preprocess(
      (v) => (typeof v === "string" && v.trim() ? v.trim() : "http://localhost:3000"),
      z.string().url(),
    ),

    // Vehicle / Driver Registry (Optional)
    PARIVAHAN_API_URL: optionalUrl,
    VAHAN_API_KEY: optionalTrimmedString,
    REGISTRY_API_KEY: optionalTrimmedString,
    DRIVER_IDENTITY_API_KEY: optionalTrimmedString,
    DIGILOCKER_API_KEY: optionalTrimmedString,
  })
  .superRefine((env, ctx) => {
    const inTest = isTestRuntime() || env.NODE_ENV === "test" || env.TEST_MODE;

    if (!inTest) {
      if (!env.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATABASE_URL"],
          message: "DATABASE_URL is required in non-test environments.",
        });
      } else if (
        !env.DATABASE_URL.startsWith("postgresql://") &&
        !env.DATABASE_URL.startsWith("postgres://")
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATABASE_URL"],
          message: "DATABASE_URL must be a valid postgresql:// or postgres:// connection string.",
        });
      }

      if (
        !env.JWT_SECRET ||
        env.JWT_SECRET.length < 32 ||
        env.JWT_SECRET.includes("your_high_entropy_jwt_secret")
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_SECRET"],
          message:
            "JWT_SECRET must be at least 32 characters and not a placeholder value in non-test environments.",
        });
      }
      if (
        !env.ENCRYPTION_SECRET ||
        env.ENCRYPTION_SECRET.length < 32 ||
        env.ENCRYPTION_SECRET.includes("your_32_character_aes_gcm_encryption_key")
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ENCRYPTION_SECRET"],
          message:
            "ENCRYPTION_SECRET must be at least 32 characters and not a placeholder value in non-test environments.",
        });
      }
    }

    if (env.GEOCODING_PROVIDER === "locationiq" && !env.GEOCODING_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["GEOCODING_API_KEY"],
        message: "GEOCODING_API_KEY is required when GEOCODING_PROVIDER=locationiq.",
      });
    }

    if (env.GEOCODING_PROVIDER === "custom" && !env.GEOCODING_ENDPOINT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["GEOCODING_ENDPOINT"],
        message: "GEOCODING_ENDPOINT is required when GEOCODING_PROVIDER=custom.",
      });
    }

    if (env.RESEND_API_KEY && !env.RESEND_API_KEY.startsWith("re_")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["RESEND_API_KEY"],
        message: "RESEND_API_KEY must start with 're_'.",
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let _cachedEnv: ServerEnv | null = null;

export function getServerEnv(options?: { forceReload?: boolean }): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("env.server.ts cannot be imported or executed in browser code.");
  }

  loadDotEnvOnce();

  if (_cachedEnv && !options?.forceReload) {
    return _cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "ENV"}: ${i.message}`)
      .join("\n");
    throw new Error(
      `[SHEield AI] Server environment validation failed. Fix the following variables:\n${details}`,
    );
  }

  _cachedEnv = parsed.data;
  return _cachedEnv;
}

/**
 * Cross-platform Python interpreter resolution.
 * Checks PYTHON_BIN, legacy PYTHON_PATH alias, local .venv (Windows & POSIX), then system python.
 */
export function resolvePythonExecutable(): string {
  const env = getServerEnv();
  const root = process.cwd();

  const explicit = env.PYTHON_BIN || env.PYTHON_PATH;
  if (explicit && (fs.existsSync(explicit) || !explicit.includes(path.sep))) {
    return explicit;
  }

  const candidates = [
    path.join(root, ".venv", "Scripts", "python.exe"),
    path.join(root, ".venv", "bin", "python"),
    path.join(root, ".venv", "bin", "python3"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return process.platform === "win32" ? "python" : "python3";
}
