import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { verifyJWT, hashPassword, comparePassword } from "./auth.server";
import { enforceSharedRateLimit } from "./rate-limit.server";
import { z } from "zod";
// Lazy database client loader (avoids leaking Node database internals into client bundles)
const db = new Proxy({} as any, {
  get(_target, modelName) {
    return new Proxy(
      {},
      {
        get(_mTarget, methodName) {
          return async (...args: any[]) => {
            const { db: actualDb } = await import("./db");
            const model = (actualDb as any)[modelName];
            return model[methodName](...args);
          };
        },
      },
    );
  },
});

const COOKIE_NAME = "sheield_session";

async function getAuthorizedUserId() {
  const token = getCookie(COOKIE_NAME);
  if (!token) {
    throw new Error("Unauthorized");
  }
  const payload = await verifyJWT(token);
  if (!payload || !payload.userId || payload.userId === "demo-admin-id") {
    throw new Error("Unauthorized");
  }
  const user = await db.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, is_suspended: true },
  });
  if (!user || user.is_suspended) {
    throw new Error("Unauthorized");
  }
  return payload.userId;
}

async function sanitizeProfileUser(user: any) {
  if (!user) return null;
  const { password_hash: _ph, firebase_uid: _fuid, ...safeUser } = user;
  const { decryptUserSensitiveFields } = await import("./crypto.server");
  return decryptUserSensitiveFields(safeUser);
}

// 1. Update Personal Info
export const updatePersonalDetails = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        full_name: z.string().min(2, "Name must be at least 2 characters"),
        username: z.string().nullable().optional(),
        email: z.string().email("Invalid email address"),
        phone: z.string().min(10, "Phone number must be at least 10 digits"),
        dob: z.string().nullable().optional(),
        gender: z.string().nullable().optional(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid personal details");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();

    // Check if username is taken (if provided)
    if (data.username) {
      const existingUser = await db.user.findUnique({
        where: { username: data.username },
      });
      if (existingUser && existingUser.id !== userId) {
        throw new Error("Username is already taken.");
      }
    }

    // Check if email is taken
    const existingEmail = await db.user.findUnique({
      where: { email: data.email },
    });
    if (existingEmail && existingEmail.id !== userId) {
      throw new Error("Email address is already in use.");
    }

    // Check if phone is taken
    const existingPhone = await db.user.findUnique({
      where: { phone: data.phone },
    });
    if (existingPhone && existingPhone.id !== userId) {
      throw new Error("Phone number is already in use.");
    }

    const updated = await db.user.update({
      where: { id: userId },
      data: {
        full_name: data.full_name,
        username: data.username || null,
        email: data.email,
        phone: data.phone,
        dob: data.dob || null,
        gender: data.gender || null,
      },
    });

    return { success: true, user: await sanitizeProfileUser(updated) };
  });
export const updateAddressDetails = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        address_location: z.string().nullable().optional(),
        address_city: z.string().nullable().optional(),
        address_state: z.string().nullable().optional(),
        address_country: z.string().nullable().optional(),
        address_pincode: z.string().nullable().optional(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid address details");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();

    const updated = await db.user.update({
      where: { id: userId },
      data: {
        address_location: data.address_location || null,
        address_city: data.address_city || null,
        address_state: data.address_state || null,
        address_country: data.address_country || null,
        address_pincode: data.address_pincode || null,
      },
    });

    return { success: true, user: await sanitizeProfileUser(updated) };
  });

// 3. Update Emergency Contacts (Trusted Contacts list)
export const updateEmergencyContacts = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const contactSchema = z.object({
      id: z.string(),
      name: z.string().min(1, "Name is required"),
      relationship: z.string().min(1, "Relationship is required"),
      phone: z.string().min(10, "Phone number is invalid"),
      email: z.string().email("Contact email is invalid").optional().or(z.literal("")),
      avatar: z.string().optional(),
    });
    const parsed = z
      .object({
        emergency_contacts: z
          .array(contactSchema)
          .min(1, "At least one contact is required")
          .max(5, "Maximum of 5 contacts allowed"),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid emergency contacts");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();

    const { encryptEmergencyContacts, encryptField, decryptUserSensitiveFields } =
      await import("./crypto.server");

    // Map the first contact to legacy fields for compatibility with automated SOS system
    const firstContact = data.emergency_contacts[0];
    const encryptedContacts = encryptEmergencyContacts(data.emergency_contacts);
    const updated = await db.user.update({
      where: { id: userId },
      data: {
        emergency_contacts: encryptedContacts as any,
        emergency_contact_name: firstContact ? encryptField(firstContact.name) : null,
        emergency_contact_number: firstContact ? encryptField(firstContact.phone) : null,
      },
    });

    const safeUpdated = decryptUserSensitiveFields(updated);
    return { success: true, emergency_contacts: safeUpdated.emergency_contacts };
  });

// 4. Update Medical Info
export const updateMedicalInfo = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        medical_blood_group: z.string().nullable().optional(),
        medical_allergies: z.string().nullable().optional(),
        medical_conditions: z.string().nullable().optional(),
        medical_notes: z.string().nullable().optional(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid medical info");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();
    const { encryptField, decryptUserSensitiveFields } = await import("./crypto.server");

    const updated = await db.user.update({
      where: { id: userId },
      data: {
        medical_blood_group: data.medical_blood_group
          ? encryptField(data.medical_blood_group)
          : null,
        medical_allergies: data.medical_allergies ? encryptField(data.medical_allergies) : null,
        medical_conditions: data.medical_conditions ? encryptField(data.medical_conditions) : null,
        medical_notes: data.medical_notes ? encryptField(data.medical_notes) : null,
      },
    });

    return { success: true, user: decryptUserSensitiveFields(updated) };
  });

// 5. Update Account Security (Change Password)
export const changeUserPassword = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        currentPassword: z.string().min(1, "Current password is required"),
        newPassword: z
          .string()
          .min(8, "Password must be at least 8 characters")
          .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
          .regex(/[a-z]/, "Password must contain at least one lowercase letter")
          .regex(/[0-9]/, "Password must contain at least one number")
          .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character"),
        confirmPassword: z.string().min(1, "Please confirm your password"),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid input");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();
    await enforceSharedRateLimit(userId, {
      windowMs: 60 * 1000,
      maxRequests: 5,
      keyPrefix: "pwd_change",
    });

    if (data.newPassword !== data.confirmPassword) {
      throw new Error("New password and confirmation do not match");
    }

    // Fetch user and check current password
    const user = await db.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new Error("User not found");
    }

    if (!user.password_hash) {
      throw new Error(
        "Password change is unavailable for OAuth-only accounts without an existing password",
      );
    }

    const isMatch = await comparePassword(data.currentPassword, user.password_hash);
    if (!isMatch) {
      throw new Error("Current password is incorrect");
    }

    // Hash and save new password
    const newHash = await hashPassword(data.newPassword);
    await db.user.update({
      where: { id: userId },
      data: {
        password_hash: newHash,
        last_password_change: new Date(),
      },
    });

    return { success: true };
  });

// 6. Update Notification Preferences
export const updateNotificationPreferences = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        notif_journey_alerts: z.boolean(),
        notif_emergency_notifs: z.boolean(),
        notif_community_updates: z.boolean(),
        notif_email_notifications: z.boolean(),
        notif_sms_alerts: z.boolean(),
        notif_push_notifications: z.boolean(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid notification preferences");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();

    const updated = await db.user.update({
      where: { id: userId },
      data: {
        notif_journey_alerts: data.notif_journey_alerts,
        notif_emergency_notifs: data.notif_emergency_notifs,
        notif_community_updates: data.notif_community_updates,
        notif_email_notifications: data.notif_email_notifications,
        notif_sms_alerts: data.notif_sms_alerts,
        notif_push_notifications: data.notif_push_notifications,
      },
    });

    return { success: true, user: await sanitizeProfileUser(updated) };
  });

// 7. Update Privacy Settings
export const updatePrivacySettings = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        priv_location_sharing: z.boolean(),
        priv_trusted_contacts: z.boolean(),
        priv_journey_history: z.boolean(),
        priv_anonymous_reports: z.boolean(),
        priv_profile_visibility: z.boolean(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid privacy settings");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();

    const updated = await db.user.update({
      where: { id: userId },
      data: {
        priv_location_sharing: data.priv_location_sharing,
        priv_trusted_contacts: data.priv_trusted_contacts,
        priv_journey_history: data.priv_journey_history,
        priv_anonymous_reports: data.priv_anonymous_reports,
        priv_profile_visibility: data.priv_profile_visibility,
      },
    });

    return { success: true, user: await sanitizeProfileUser(updated) };
  });

// 8. Update Profile Avatar
export const updateAvatar = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const parsed = z
      .object({
        profile_image: z
          .string()
          .max(2_800_000, "Profile image exceeds maximum allowed size")
          .refine(
            (val) =>
              /^https?:\/\//i.test(val) ||
              /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val),
            "Profile image must be a valid HTTP(S) URL or JPEG/PNG/WebP data URI",
          )
          .nullable(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid profile image format");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const userId = await getAuthorizedUserId();

    const updated = await db.user.update({
      where: { id: userId },
      data: {
        profile_image: data.profile_image,
      },
    });

    return { success: true, profile_image: updated.profile_image };
  });

// 9. Delete User Account
export const deleteUserAccount = createServerFn({ method: "POST" }).handler(async () => {
  const userId = await getAuthorizedUserId();

  // Delete user from DB
  await db.user.delete({
    where: { id: userId },
  });

  // Clear session cookie
  setCookie(COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });

  return { success: true };
});
