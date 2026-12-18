import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { registerSchema, loginSchema } from "./auth-schemas.ts";
import { verifyFirebaseIdTokenDetailed } from "./firebase-admin.server.ts";
import { enforceSharedRateLimit } from "./rate-limit.server.ts";

// JWT Config
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  const isTest =
    process.env.NODE_ENV === "test" ||
    process.env.TEST_MODE === "true" ||
    Boolean(process.env.VITEST);

  if (isTest) {
    if (secret && secret.length >= 32 && !secret.includes("your_high_entropy_jwt_secret")) {
      return secret;
    }
    return "sheield-test-isolated-jwt-secret-min-32-chars-key";
  }

  if (!secret || secret.length < 32 || secret.includes("your_high_entropy_jwt_secret")) {
    throw new Error(
      "Authentication configuration error: JWT_SECRET environment variable is missing, too short (minimum 32 characters required), or set to default template placeholder. Please configure a secure JWT_SECRET in server environment.",
    );
  }

  return secret;
}

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(getJwtSecret());
}

export const COOKIE_NAME = "sheield_session";
export const USER_COOKIE_NAME = "sheield_session";
export const ADMIN_COOKIE_NAME = "sheield_admin_session";

export function getSessionCookieOptions(maxAge: number) {
  const isProd = process.env.NODE_ENV === "production";
  const explicitSecure = process.env.COOKIE_SECURE;
  // In production HTTPS, secure is TRUE by default unless explicitly disabled for testing
  const isSecure = explicitSecure !== undefined ? explicitSecure === "true" : isProd;

  return {
    httpOnly: true,
    secure: isSecure,
    sameSite: "lax" as const,
    maxAge,
    path: "/",
  };
}

export function getAdminSessionCookieOptions(maxAge: number = 12 * 60 * 60) {
  const isProd = process.env.NODE_ENV === "production";
  const explicitSecure = process.env.COOKIE_SECURE;
  const isSecure = explicitSecure !== undefined ? explicitSecure === "true" : isProd;

  return {
    httpOnly: true,
    secure: isSecure,
    sameSite: "lax" as const,
    maxAge,
    path: "/",
  };
}

export async function signJWT(payload: { userId: string; [key: string]: any }) {
  if (!payload || !payload.userId || payload.userId === "demo-admin-id") {
    throw new Error("Cannot sign JWT for invalid or demo user.");
  }
  const jose = await import("jose");
  return new jose.SignJWT({ purpose: "user_session", ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getSecretKey());
}

export async function signAdminJWT(payload: { userId: string; email?: string; role: string }) {
  if (!payload || !payload.userId || payload.userId === "demo-admin-id") {
    throw new Error("Cannot sign JWT for invalid or demo user.");
  }
  const jose = await import("jose");
  return new jose.SignJWT({
    userId: payload.userId,
    email: payload.email,
    role: payload.role,
    purpose: "admin_session",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(getSecretKey());
}

export async function verifyJWT(token: string) {
  if (!token || typeof token !== "string") return null;
  try {
    const jose = await import("jose");
    const { payload } = await jose.jwtVerify(token, getSecretKey(), {
      algorithms: ["HS256"],
    });

    if (
      !payload ||
      typeof payload !== "object" ||
      !payload.userId ||
      typeof payload.userId !== "string"
    ) {
      return null;
    }

    // Invalidate and reject legacy/hardcoded demo administrator sessions
    if (payload.userId === "demo-admin-id") {
      return null;
    }

    // Invalidate tokens intended strictly for admin session
    if (payload.purpose === "admin_session") {
      return null;
    }

    return payload as { userId: string };
  } catch {
    return null;
  }
}

export async function verifyAdminJWT(token: string) {
  if (!token || typeof token !== "string") return null;
  try {
    const jose = await import("jose");
    const { payload } = await jose.jwtVerify(token, getSecretKey(), {
      algorithms: ["HS256"],
    });

    if (
      !payload ||
      typeof payload !== "object" ||
      !payload.userId ||
      typeof payload.userId !== "string"
    ) {
      return null;
    }

    // Invalidate and reject legacy/hardcoded demo administrator sessions
    if (payload.userId === "demo-admin-id") {
      return null;
    }

    // Enforce dedicated administrator session purpose
    if (payload.purpose !== "admin_session") {
      return null;
    }

    return payload as { userId: string; email?: string; role: string; purpose: string };
  } catch {
    return null;
  }
}

async function getBcrypt() {
  const bcryptMod = await import("bcryptjs");
  return (bcryptMod as any).default || bcryptMod;
}

export async function hashPassword(password: string): Promise<string> {
  const bcrypt = await getBcrypt();
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  if (!hash) return false;
  if (hash.startsWith("$2")) {
    const bcrypt = await getBcrypt();
    return bcrypt.compare(password, hash);
  }
  // Backward compatibility check for legacy PBKDF2 hashes
  const encoder = new TextEncoder();
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );
  const legacySalt = encoder.encode("sheield-ai-safety-salt-2026");
  const hashBuffer = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: legacySalt, iterations: 100000, hash: "SHA-256" },
    passwordKey,
    256,
  );
  const legacyHash = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return legacyHash === hash;
}

// Server Functions

// 1. Register User (Email/Password)
export const registerUser = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = registerSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid registration data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    // Enforce rate limiting: max 3 registrations per minute per email
    await enforceSharedRateLimit(data.email.toLowerCase().trim(), {
      windowMs: 60 * 1000,
      maxRequests: 3,
      keyPrefix: "register",
    });

    const { db } = await import("./db");
    const existingEmail = await db.user.findUnique({
      where: { email: data.email.toLowerCase().trim() },
    });
    if (existingEmail) {
      return { error: "An account with this email already exists." };
    }

    const existingPhone = await db.user.findUnique({
      where: { phone: data.phone.trim() },
    });
    if (existingPhone) {
      return { error: "An account with this phone number already exists." };
    }

    const password_hash = await hashPassword(data.password);
    const { encryptField } = await import("./crypto.server");

    try {
      const user = await db.user.create({
        data: {
          full_name: data.full_name.trim(),
          email: data.email.toLowerCase().trim(),
          phone: data.phone.trim(),
          password_hash,
          auth_provider: "email",
          emergency_contact_name: data.emergency_contact_name
            ? encryptField(data.emergency_contact_name)
            : null,
          emergency_contact_number: data.emergency_contact_number
            ? encryptField(data.emergency_contact_number)
            : null,
        },
      });

      return { success: true, userId: user.id };
    } catch (err: any) {
      return { error: err.message || "Failed to create account." };
    }
  });

// 2. Login User (Email/Password)
export const loginUser = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = loginSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid login data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    // Enforce rate limiting: max 5 login attempts per minute per email
    await enforceSharedRateLimit(data.email.toLowerCase().trim(), {
      windowMs: 60 * 1000,
      maxRequests: 5,
      keyPrefix: "login",
    });

    const cleanEmail = data.email.toLowerCase().trim();
    const { db } = await import("./db");
    const user = await db.user.findUnique({
      where: { email: cleanEmail },
    });

    if (!user) {
      return { error: "Invalid email or password." };
    }

    if (!user.password_hash) {
      const providerLabel = user.auth_provider === "phone" ? "Phone OTP" : "Google";
      return {
        error: `This account is linked with ${providerLabel} sign-in. Please click 'Continue with ${providerLabel}'.`,
      };
    }

    const passwordMatch = await comparePassword(data.password, user.password_hash);
    if (!passwordMatch) {
      return { error: "Invalid email or password." };
    }

    const token = await signJWT({ userId: user.id });
    const maxAge = data.rememberMe ? 60 * 60 * 24 * 7 : 60 * 60 * 24;

    setCookie(COOKIE_NAME, token, getSessionCookieOptions(maxAge));

    try {
      await db.loginHistory.create({
        data: {
          user_id: user.id,
          ip_address: "127.0.0.1",
          device: "Web Browser (Password)",
          browser: "User Agent",
          location: "Local Connection",
        },
      });
    } catch (e) {
      console.error("Failed to log history", e);
    }

    return {
      success: true,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        membership: user.membership,
      },
    };
  });

// 3. Firebase Authentication (Google & Phone OTP)
export const firebaseAuthenticate = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      idToken: z.string().optional(),
      provider: z.string().optional(),
      clientProfile: z
        .object({
          displayName: z.string().optional(),
          email: z.string().optional(),
          phoneNumber: z.string().optional(),
          photoURL: z.string().optional(),
        })
        .optional(),
    });

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid authentication request");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    let resolvedIdToken = data.idToken?.trim() || "";
    if (!resolvedIdToken) {
      const authHeader = getRequestHeader("authorization") || "";
      if (authHeader.toLowerCase().startsWith("bearer ")) {
        resolvedIdToken = authHeader.slice(7).trim();
      }
    }

    // 1. Verify token with Firebase Admin
    const verification = await verifyFirebaseIdTokenDetailed(resolvedIdToken);
    const verifiedUser = verification.user;

    if (!verifiedUser || !verifiedUser.uid) {
      console.warn(
        `[Auth Server] Failed to verify Firebase ID token (${verification.errorCode || "VERIFICATION_FAILED"}). Rejecting authentication request.`,
      );
      return {
        error:
          verification.errorMessage ||
          "Failed to verify Firebase authentication token. Please try logging in again.",
        errorCode: verification.errorCode || "VERIFICATION_FAILED",
      };
    }

    const { db } = await import("./db");

    const verifiedUid = verifiedUser.uid;
    // Security Guard: Resolve identity claims strictly from verified Firebase token claims.
    const isGoogleAuth = verifiedUser.authProvider === "google.com";
    const resolvedEmail = verifiedUser.email?.toLowerCase().trim() || null;
    const isEmailVerified = Boolean(verifiedUser.emailVerified && resolvedEmail);
    const verifiedEmail = isEmailVerified ? resolvedEmail : null;

    // Phone linking strictly requires phone claim from the verified token
    const verifiedPhone = verifiedUser.phoneNumber ? verifiedUser.phoneNumber.trim() : null;

    // Display profile attributes (cosmetic only, never used for identity resolution)
    const profileName =
      verifiedUser.name ||
      data.clientProfile?.displayName ||
      (verifiedEmail ? verifiedEmail.split("@")[0] : "Safety Member");
    const profilePicture = verifiedUser.picture || data.clientProfile?.photoURL || null;
    const providerName = data.provider || verifiedUser.authProvider || "firebase";

    try {
      let targetUser = null;

      // Check 1: Find by verified Firebase UID
      targetUser = await db.user.findUnique({
        where: { firebase_uid: verifiedUid },
      });

      // Check 2: Account Linking by Verified Email (only if not linked to UID yet)
      if (!targetUser && verifiedEmail) {
        const existingEmailUser = await db.user.findUnique({
          where: { email: verifiedEmail },
        });

        if (existingEmailUser) {
          // If the user authenticated with verified Google account matching their email,
          // update the linked firebase_uid to the latest verified UID.
          const isOwnerVerified = Boolean(
            isGoogleAuth &&
            isEmailVerified &&
            existingEmailUser.email &&
            verifiedEmail &&
            existingEmailUser.email.toLowerCase() === verifiedEmail.toLowerCase(),
          );
          if (
            !isOwnerVerified &&
            existingEmailUser.firebase_uid &&
            existingEmailUser.firebase_uid !== verifiedUid
          ) {
            return {
              error:
                "This email address is already linked to another authentication identity. Please sign in with your primary authentication method.",
            };
          }

          // Link verified Firebase UID to existing account
          targetUser = await db.user.update({
            where: { id: existingEmailUser.id },
            data: {
              firebase_uid: verifiedUid,
              auth_provider: existingEmailUser.auth_provider || providerName,
              profile_image: existingEmailUser.profile_image || profilePicture,
            },
          });
        }
      }

      // Check 3: Account Linking by Verified Phone (only if not linked to UID yet)
      if (!targetUser && verifiedPhone) {
        const existingPhoneUser = await db.user.findUnique({
          where: { phone: verifiedPhone },
        });

        if (existingPhoneUser) {
          // Conflict Protection: Do NOT silently overwrite an existing linked Firebase UID!
          if (existingPhoneUser.firebase_uid && existingPhoneUser.firebase_uid !== verifiedUid) {
            return {
              error:
                "This phone number is already linked to another authentication identity. Please sign in with your primary authentication method.",
            };
          }

          targetUser = await db.user.update({
            where: { id: existingPhoneUser.id },
            data: {
              firebase_uid: verifiedUid,
              auth_provider: existingPhoneUser.auth_provider || providerName,
              profile_image: existingPhoneUser.profile_image || profilePicture,
            },
          });
        }
      }

      // Check 4: Create new user if not found
      if (!targetUser) {
        // Build unique fallback email for phone users if no email exists
        const emailToSave =
          verifiedEmail ||
          (verifiedPhone
            ? `${verifiedPhone.replace(/[^0-9]/g, "")}@phone.sheield.ai`
            : `${verifiedUid}@firebase.sheield.ai`);

        targetUser = await db.user.create({
          data: {
            full_name: profileName,
            email: emailToSave,
            phone: verifiedPhone,
            firebase_uid: verifiedUid,
            profile_image: profilePicture,
            auth_provider: providerName,
            safety_score: 92,
          },
        });

        // Initialize user preferences
        try {
          await db.userPreference.create({
            data: {
              user_id: targetUser.id,
              risk_alerts: true,
              silent_guardian: true,
              location_sharing: true,
            },
          });
        } catch (prefErr) {
          console.warn("User preference auto-creation notice:", prefErr);
        }
      }

      // 5. Create application session JWT
      const token = await signJWT({ userId: targetUser.id });
      const maxAge = 60 * 60 * 24 * 7; // 7 days

      setCookie(COOKIE_NAME, token, getSessionCookieOptions(maxAge));

      // 6. Log history
      try {
        await db.loginHistory.create({
          data: {
            user_id: targetUser.id,
            ip_address: "127.0.0.1",
            device: `Firebase Auth (${providerName})`,
            browser: "Web Application",
            location: "Verified Identity",
          },
        });
      } catch (logErr) {
        console.warn("Failed to record login history:", logErr);
      }

      return {
        success: true,
        user: {
          id: targetUser.id,
          full_name: targetUser.full_name,
          email: targetUser.email,
          phone: targetUser.phone,
          profile_image: targetUser.profile_image,
        },
      };
    } catch (dbErr: any) {
      console.error("Firebase authenticate error:", dbErr);
      return {
        error: dbErr?.message || "Failed to complete authentication on server.",
      };
    }
  });

// 4. Logout User
export const logoutUser = createServerFn({ method: "POST" }).handler(async () => {
  setCookie(COOKIE_NAME, "", getSessionCookieOptions(0));
  return { success: true };
});

// 5. Get Current User Profile
export const getCurrentUser = createServerFn({ method: "GET" }).handler(async () => {
  const token = getCookie(COOKIE_NAME);
  if (!token) {
    return { user: null };
  }

  const payload = await verifyJWT(token);
  if (!payload || !payload.userId || payload.userId === "demo-admin-id") {
    return { user: null };
  }

  try {
    const { db } = await import("./db");
    const user = await db.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        full_name: true,
        email: true,
        phone: true,
        role: true,
        is_suspended: true,
        membership: true,
        firebase_uid: true,
        auth_provider: true,
        emergency_contact_name: true,
        emergency_contact_number: true,
        profile_image: true,
        safety_score: true,
        created_at: true,
      },
    });

    if (!user || user.is_suspended) {
      return { user: null };
    }

    const { decryptUserSensitiveFields } = await import("./crypto.server");
    return { user: decryptUserSensitiveFields(user) };
  } catch (err) {
    return { user: null };
  }
});

// 6. Request Password Reset (Cryptographically Secure, Never Leaks Tokens)
export const requestPasswordReset = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z.object({ email: z.string().email() }).safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid email address");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const email = data.email.toLowerCase().trim();

    // Enforce rate limiting: max 3 requests per 15 minutes per email
    await enforceSharedRateLimit(email, {
      windowMs: 15 * 60 * 1000,
      maxRequests: 3,
      keyPrefix: "pwd_reset",
    });

    const { db } = await import("./db");
    const user = await db.user.findUnique({
      where: { email },
    });

    if (user) {
      // Cryptographically secure token (UUID v4)
      const token = crypto.randomUUID();
      // Secure 15-minute expiration
      const expires = new Date(Date.now() + 15 * 60 * 1000);

      // Invalidate any previous unused tokens for this email
      await db.passwordReset.deleteMany({
        where: { email },
      });

      await db.passwordReset.create({
        data: {
          email,
          token,
          expires,
        },
      });

      const baseUrl = (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
      const resetUrl = `${baseUrl}/forgot-password?token=${encodeURIComponent(token)}`;
      const { sendEmail, isEmailProviderConfigured } = await import("./email.server");
      if (isEmailProviderConfigured()) {
        await sendEmail({
          to: email,
          subject: "SHEield AI — Password Reset Request",
          html: `<p>You requested a password reset for your SHEield AI account.</p><p><a href="${resetUrl}">Reset your password</a> (valid for 15 minutes).</p><p>If you did not request this, you can safely ignore this email.</p>`,
          text: `You requested a password reset for your SHEield AI account. Open this link within 15 minutes to reset your password: ${resetUrl}`,
        });
      }

      // Never log raw reset tokens to stdout/logs
      console.info(
        `[SECURITY AUDIT] Password reset link generated for ${email} (Valid for 15 mins)`,
      );
    }

    // Identical response for existing & non-existing users to prevent account enumeration
    return {
      success: true,
      message:
        "If an account with this email exists, a password reset link has been dispatched to your inbox.",
    };
  });

// 7. Reset Password (Enforces Token Expiration & Secure Bcrypt Hashing)
export const resetPassword = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        token: z.string().min(10, "Invalid or missing reset token"),
        password: z
          .string()
          .min(8, "Password must be at least 8 characters")
          .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
          .regex(/[a-z]/, "Password must contain at least one lowercase letter")
          .regex(/[0-9]/, "Password must contain at least one number")
          .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character"),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid input");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    // Enforce rate limiting: max 5 reset attempts per minute
    await enforceSharedRateLimit(data.token, {
      windowMs: 60 * 1000,
      maxRequests: 5,
      keyPrefix: "pwd_attempt",
    });

    const { db } = await import("./db");
    const resetRequest = await db.passwordReset.findUnique({
      where: { token: data.token },
    });

    if (!resetRequest || resetRequest.expires < new Date()) {
      return {
        error: "The password reset link is invalid or has expired. Please request a new one.",
      };
    }

    const password_hash = await hashPassword(data.password);

    await db.user.update({
      where: { email: resetRequest.email },
      data: {
        password_hash,
        last_password_change: new Date(),
      },
    });

    // Invalidate used token immediately
    await db.passwordReset.delete({
      where: { token: data.token },
    });

    return { success: true, message: "Password updated successfully. You can now log in." };
  });
