import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "./db.ts";
import { getCurrentUser } from "./auth.server.ts";
import { enforceSharedRateLimit } from "./rate-limit.server.ts";

export function normalizeContactPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function maskFcmToken(token: string): string {
  if (!token || token.length < 10) return "***";
  return `...${token.slice(-6)}`;
}

const registerDeviceSchema = z.object({
  fcmToken: z.string().min(20, "Invalid FCM registration token").max(4096),
  deviceLabel: z.string().min(1).max(100).optional(),
  platform: z.enum(["web", "android", "ios"]).default("web"),
  contactId: z.string().max(120).optional(),
  contactPhone: z.string().max(32).optional(),
});

export async function executeRegisterFcmDevice(
  userId: string,
  input: z.infer<typeof registerDeviceSchema>,
) {
  await enforceSharedRateLimit(userId, {
    maxRequests: 20,
    windowMs: 60 * 1000,
    keyPrefix: "fcm_reg",
  });

  const existing = await prisma.fcmDeviceRegistration.findUnique({
    where: { fcm_token: input.fcmToken },
  });

  if (existing && existing.user_id !== userId) {
    throw new Error("This FCM device token is already registered to another account.");
  }

  const normalizedPhone = normalizeContactPhone(input.contactPhone);
  const label = input.deviceLabel?.trim() || `${input.platform.toUpperCase()} Device`;

  const record = existing
    ? await prisma.fcmDeviceRegistration.update({
        where: { id: existing.id },
        data: {
          device_label: label,
          platform: input.platform,
          contact_id: input.contactId || existing.contact_id,
          contact_phone: normalizedPhone || existing.contact_phone,
          is_active: true,
          last_seen_at: new Date(),
        },
      })
    : await prisma.fcmDeviceRegistration.create({
        data: {
          user_id: userId,
          device_label: label,
          platform: input.platform,
          contact_id: input.contactId || null,
          contact_phone: normalizedPhone,
          fcm_token: input.fcmToken,
          is_active: true,
          last_seen_at: new Date(),
        },
      });

  return {
    id: record.id,
    device_label: record.device_label,
    platform: record.platform,
    contact_id: record.contact_id,
    contact_phone: record.contact_phone,
    is_active: record.is_active,
    token_masked: maskFcmToken(record.fcm_token),
    last_seen_at: record.last_seen_at,
  };
}

export async function executeUnregisterFcmDevice(userId: string, deviceId: string) {
  const existing = await prisma.fcmDeviceRegistration.findFirst({
    where: { id: deviceId, user_id: userId },
  });

  if (!existing) {
    throw new Error("Registered device not found or access denied.");
  }

  await prisma.fcmDeviceRegistration.delete({
    where: { id: existing.id },
  });

  return { success: true, id: existing.id };
}

export async function executeListFcmDevices(userId: string) {
  const devices = await prisma.fcmDeviceRegistration.findMany({
    where: { user_id: userId, is_active: true },
    orderBy: { last_seen_at: "desc" },
  });

  return devices.map((d) => ({
    id: d.id,
    device_label: d.device_label,
    platform: d.platform,
    contact_id: d.contact_id,
    contact_phone: d.contact_phone,
    is_active: d.is_active,
    token_masked: maskFcmToken(d.fcm_token),
    last_seen_at: d.last_seen_at,
  }));
}

export const registerFcmDevice = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return registerDeviceSchema.parse(payload);
  })
  .handler(async ({ data }) => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeRegisterFcmDevice(auth.user.id, data);
  });

export const unregisterFcmDevice = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z.object({ deviceId: z.string().min(1) }).parse(payload);
  })
  .handler(async ({ data }) => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeUnregisterFcmDevice(auth.user.id, data.deviceId);
  });

export const listFcmDevices = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await getCurrentUser();
  if (!auth.user) throw new Error("Unauthorized");
  return executeListFcmDevices(auth.user.id);
});

const TEST_INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

export async function executeSendTestFcmNotification(
  userId: string,
  options?: { messagingClient?: any },
) {
  const devices = await prisma.fcmDeviceRegistration.findMany({
    where: { user_id: userId, is_active: true },
    orderBy: { last_seen_at: "desc" },
  });

  if (devices.length === 0) {
    return {
      sentCount: 0,
      failedCount: 0,
      lastError: "No active push-enabled device registered for this account.",
    };
  }

  let messaging = options?.messagingClient || null;
  if (!messaging) {
    const { getFirebaseAdminMessaging } = await import("./firebase-admin.server.ts");
    messaging = await getFirebaseAdminMessaging();
  }
  if (!messaging) {
    return {
      sentCount: 0,
      failedCount: devices.length,
      lastError: "Firebase Admin SDK messaging credentials are not configured on the server.",
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  let lastError: string | null = null;

  for (const dev of devices) {
    try {
      await messaging.send({
        token: dev.fcm_token,
        notification: {
          title: "SHEield AI – Test Push Notification",
          body: "Push notifications are active on this device for emergency SOS alerts.",
        },
        data: {
          type: "TEST_NOTIFICATION",
          timestamp: new Date().toISOString(),
          alertUrl: "/dashboard?tab=SOS",
        },
        webpush: {
          fcmOptions: {
            link: "/dashboard?tab=SOS",
          },
        },
      });
      sentCount++;
    } catch (err: any) {
      failedCount++;
      const code = err?.code || "";
      lastError = err?.message || "Failed to dispatch test FCM notification.";
      if (TEST_INVALID_TOKEN_CODES.has(code)) {
        await prisma.fcmDeviceRegistration.update({
          where: { id: dev.id },
          data: { is_active: false },
        });
      }
    }
  }

  return { sentCount, failedCount, lastError };
}

export const sendTestFcmNotification = createServerFn({ method: "POST" }).handler(async () => {
  const auth = await getCurrentUser();
  if (!auth.user) throw new Error("Unauthorized");
  return executeSendTestFcmNotification(auth.user.id);
});
