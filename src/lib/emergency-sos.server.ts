import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "./db.ts";
import { getCurrentUser } from "./auth.server.ts";
import { enforceSharedRateLimit } from "./rate-limit.server.ts";
import { normalizeContactPhone } from "./fcm-devices.server.ts";

export type SosTriggerType = "STANDARD" | "SILENT" | "VOICE" | "GESTURE" | "CHECKIN_ESCALATION";

export type SosDeliveryStatus =
  | "PENDING"
  | "DISPATCHING"
  | "FCM_ACCEPTED"
  | "PARTIALLY_SENT"
  | "FAILED"
  | "AWAITING_CONFIGURATION"
  | "RESOLVED"
  | "CANCELLED";

export type SosNotificationStatus =
  | "SOS_CREATED"
  | "NOTIFICATION_PENDING"
  | "NOTIFICATION_ACCEPTED"
  | "NOTIFICATION_FAILED"
  | "PARTIALLY_ACCEPTED"
  | "NO_REGISTERED_RECIPIENT_DEVICES";

export type AttemptStatus =
  | "PENDING"
  | "DISPATCHING"
  | "FCM_ACCEPTED"
  | "FAILED"
  | "AWAITING_CONFIGURATION"
  | "NO_REGISTERED_DEVICE"
  | "ACKNOWLEDGED";

export interface ContactNotificationResult {
  contactId?: string;
  name: string;
  phone: string;
  relation: string;
  channel: "FCM";
  status: AttemptStatus;
  hasRegisteredAccount?: boolean;
  registeredDeviceCount?: number;
  deviceId?: string | null;
  fcmMessageId?: string | null;
  errorCode?: string | null;
  error?: string | null;
  dispatchedAt: string;
}

const INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

const TRANSIENT_FCM_CODES = new Set([
  "messaging/internal-error",
  "messaging/server-unavailable",
  "messaging/too-many-requests",
]);

function validateCoordinates(
  lat?: number,
  lng?: number,
): { lat: number | null; lng: number | null } {
  if (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  ) {
    return { lat, lng };
  }
  return { lat: null, lng: null };
}

async function recordSosAudit(
  sosAlertId: string,
  actorUserId: string | null,
  action: string,
  details?: Record<string, unknown>,
) {
  try {
    await prisma.sosAuditLog.create({
      data: {
        sos_alert_id: sosAlertId,
        actor_user_id: actorUserId,
        action,
        details_json: (details || {}) as any,
      },
    });
  } catch (err) {
    console.warn(`[SOS Audit] Failed to write audit log (${action}):`, err);
  }
}

export async function executeTriggerSos(
  userId: string,
  input: {
    triggerType?: SosTriggerType;
    latitude?: number;
    longitude?: number;
    locationAddress?: string;
    idempotencyKey?: string;
  },
  options?: { messagingClient?: any },
) {
  // 1. Idempotency check BEFORE rate-limiting duplicate clicks
  if (input.idempotencyKey) {
    const existing = await prisma.sosAlert.findFirst({
      where: { user_id: userId, idempotency_key: input.idempotencyKey },
    });
    if (existing) {
      return {
        alert: existing,
        contactsNotified:
          (existing.contacts_notified as unknown as ContactNotificationResult[]) || [],
        deliveryStatus: existing.delivery_status as SosDeliveryStatus,
        messageDispatched: `SOS already recorded (${existing.id})`,
        deduplicated: true,
      };
    }
  }

  // 2. Rate limit: Max 5 triggers per 10 minutes per user (shared PostgreSQL in production)
  await enforceSharedRateLimit(userId, {
    maxRequests: 5,
    windowMs: 10 * 60 * 1000,
    keyPrefix: "sos",
  });

  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
  });
  if (!dbUser) {
    throw new Error("Authenticated user account not found for SOS dispatch.");
  }

  const { decryptUserSensitiveFields, decryptField, encryptField } = await import("./crypto.server.ts");
  const user = decryptUserSensitiveFields(dbUser);

  const triggerType = input.triggerType || "STANDARD";
  const { lat, lng } = validateCoordinates(input.latitude, input.longitude);
  const hasCoords = lat !== null && lng !== null;
  const timestampIso = new Date().toISOString();
  const mapsUrl = hasCoords ? `https://maps.google.com/?q=${lat},${lng}` : null;
  const address =
    input.locationAddress?.trim() ||
    (hasCoords
      ? `GPS Coordinates (${lat!.toFixed(5)}, ${lng!.toFixed(5)})`
      : "Location unavailable (GPS permission denied or not provided)");

  // 3. Collect user-configured emergency contacts (never fabricate fallback contacts)
  const configuredContacts: Array<{
    id?: string;
    name: string;
    phone: string;
    email: string | null;
    normalizedPhone: string | null;
    relation: string;
  }> = [];

  if (Array.isArray(user.emergency_contacts) && user.emergency_contacts.length > 0) {
    for (const rawContact of user.emergency_contacts as any[]) {
      const c = rawContact as {
        id?: string;
        name?: string;
        phone?: string;
        email?: string;
        relationship?: string;
      };
      if (c?.name && c?.phone) {
        configuredContacts.push({
          id: c.id,
          name: c.name,
          phone: c.phone,
          email: c.email ? String(c.email).toLowerCase().trim() : null,
          normalizedPhone: normalizeContactPhone(c.phone),
          relation: c.relationship || "Emergency Contact",
        });
      }
    }
  } else if (user.emergency_contact_name && user.emergency_contact_number) {
    configuredContacts.push({
      name: user.emergency_contact_name,
      phone: user.emergency_contact_number,
      email: null,
      normalizedPhone: normalizeContactPhone(user.emergency_contact_number),
      relation: "Primary Emergency Contact",
    });
  }

  // 4. Create persistent SOS event with initial PENDING status
  const createdAlert = await prisma.sosAlert.create({
    data: {
      user_id: user.id,
      status: "ACTIVE",
      trigger_type: triggerType,
      latitude: lat,
      longitude: lng,
      location_address: encryptField(address) || address,
      idempotency_key: input.idempotencyKey || null,
      sms_dispatched_count: 0,
      fcm_accepted_count: 0,
      contacts_notified: [],
      delivery_status: "PENDING",
      response_status: "CREATED",
    },
  });

  await recordSosAudit(createdAlert.id, user.id, "CREATED", {
    triggerType,
    hasCoords,
    contactCount: configuredContacts.length,
  });

  const senderName = user.full_name || "SHEield User";
  const locationText = hasCoords
    ? `Location: ${lat!.toFixed(5)}, ${lng!.toFixed(5)} (${address})`
    : `Location: ${address}`;
  const emergencyMessage = `EMERGENCY SOS (${triggerType}): ${senderName} triggered an emergency alert at ${timestampIso}. ${locationText}`;

  // 5. Find registered FCM devices associated with saved contacts (user's contact bindings or linked accounts)
  const contactPhones = configuredContacts
    .map((c) => c.normalizedPhone)
    .filter((p): p is string => Boolean(p));

  const candidateDevices =
    configuredContacts.length > 0
      ? await prisma.fcmDeviceRegistration.findMany({
          where: { is_active: true },
        })
      : [];

  // Also check if any contact phone or email belongs to another registered SHEield user with active devices.
  // Decrypt each user's phone before normalizing so encrypted phone records match accurately.
  const linkedUsers =
    configuredContacts.length > 0
      ? await prisma.user.findMany({
          select: { id: true, phone: true, email: true },
        })
      : [];
  const phoneToLinkedUserIds = new Map<string, string[]>();
  const emailToLinkedUserIds = new Map<string, string[]>();
  for (const lu of linkedUsers) {
    if (lu.id === userId) continue;
    if (lu.phone) {
      const norm = normalizeContactPhone(decryptField(lu.phone) || lu.phone);
      if (norm) {
        const list = phoneToLinkedUserIds.get(norm) || [];
        list.push(lu.id);
        phoneToLinkedUserIds.set(norm, list);
      }
    }
    if (lu.email) {
      const normEmail = String(lu.email).toLowerCase().trim();
      if (normEmail) {
        const list = emailToLinkedUserIds.get(normEmail) || [];
        list.push(lu.id);
        emailToLinkedUserIds.set(normEmail, list);
      }
    }
  }

  // Resolve Firebase Admin Messaging
  let messaging = options?.messagingClient || null;
  if (!messaging) {
    const { getFirebaseAdminMessaging } = await import("./firebase-admin.server.ts");
    messaging = await getFirebaseAdminMessaging();
  }

  await prisma.sosAlert.update({
    where: { id: createdAlert.id },
    data: { delivery_status: "DISPATCHING" },
  });
  await recordSosAudit(createdAlert.id, user.id, "DISPATCH_STARTED", {
    fcmConfigured: Boolean(messaging),
  });

  const contactsNotified: ContactNotificationResult[] = [];
  let acceptedCount = 0;
  let failedCount = 0;
  let noDeviceCount = 0;
  let awaitingConfigCount = 0;

  const seenTokens = new Set<string>();
  for (const contact of configuredContacts) {
    const phoneMatchedIds = contact.normalizedPhone
      ? phoneToLinkedUserIds.get(contact.normalizedPhone) || []
      : [];
    const emailMatchedIds = contact.email
      ? emailToLinkedUserIds.get(contact.email) || []
      : [];
    const linkedIds = Array.from(new Set([...phoneMatchedIds, ...emailMatchedIds]));
    const hasRegisteredAccount = linkedIds.length > 0;

    const matchingDevices = candidateDevices.filter((d) => {
      if (!d.is_active || !d.fcm_token || seenTokens.has(d.fcm_token)) return false;
      // Match devices owned by the resolved emergency contact's SHEield AI account
      if (linkedIds.includes(d.user_id)) return true;
      // Also support explicit contact-bound registrations (legacy/test bindings), never unbound sender devices
      if (d.user_id === user.id) {
        if (contact.id && d.contact_id === contact.id) return true;
        if (contact.normalizedPhone && d.contact_phone === contact.normalizedPhone) return true;
      }
      return false;
    });
    for (const d of matchingDevices) {
      seenTokens.add(d.fcm_token);
    }

    if (matchingDevices.length === 0) {
      noDeviceCount++;
      const reason = hasRegisteredAccount
        ? "Emergency contact has a SHEield AI account, but push notifications are not enabled on their device."
        : "Emergency contact does not have a registered SHEield AI account and FCM device yet.";
      await prisma.sosNotificationAttempt.create({
        data: {
          sos_alert_id: createdAlert.id,
          recipient_name: contact.name,
          recipient_phone: contact.phone,
          channel: "FCM",
          status: "NO_REGISTERED_DEVICE",
          error_message: reason,
        },
      });
      contactsNotified.push({
        contactId: contact.id,
        name: contact.name,
        phone: contact.phone,
        relation: contact.relation,
        channel: "FCM",
        status: "NO_REGISTERED_DEVICE",
        hasRegisteredAccount,
        registeredDeviceCount: 0,
        error: reason,
        dispatchedAt: new Date().toISOString(),
      });
      continue;
    }

    if (!messaging) {
      awaitingConfigCount++;
      const reason =
        "Firebase Admin credentials (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) are not configured on the server.";
      for (const dev of matchingDevices) {
        await prisma.sosNotificationAttempt.create({
          data: {
            sos_alert_id: createdAlert.id,
            device_id: dev.id,
            recipient_name: contact.name,
            recipient_phone: contact.phone,
            channel: "FCM",
            status: "AWAITING_CONFIGURATION",
            error_message: reason,
          },
        });
      }
      contactsNotified.push({
        contactId: contact.id,
        name: contact.name,
        phone: contact.phone,
        relation: contact.relation,
        channel: "FCM",
        status: "AWAITING_CONFIGURATION",
        hasRegisteredAccount,
        registeredDeviceCount: matchingDevices.length,
        error: reason,
        dispatchedAt: new Date().toISOString(),
      });
      continue;
    }

    // Dispatch via Firebase Admin SDK (multicast when supported, per-token fallback otherwise)
    const baseNotification = {
      title: "EMERGENCY SOS ALERT",
      body: "An emergency alert has been triggered by your registered contact. Open SHEield AI to view the incident.",
    };
    const baseData = {
      type: "SOS_ALERT",
      incidentId: createdAlert.id,
      senderId: user.id,
      action: "OPEN_SOS_DETAILS",
      sosAlertId: createdAlert.id,
      senderName,
      triggerType,
      message: emergencyMessage,
      timestamp: timestampIso,
      latitude: hasCoords ? String(lat) : "",
      longitude: hasCoords ? String(lng) : "",
      mapsUrl: mapsUrl || "",
      alertUrl: "/dashboard?tab=SOS",
    };
    const baseWebpush = {
      fcmOptions: {
        link: "/dashboard?tab=SOS",
      },
    };

    const dispatchResults = new Map<
      string,
      { status: AttemptStatus; messageId: string | null; errCode: string | null; errMsg: string | null; attempts: number }
    >();

    if (typeof messaging.sendEachForMulticast === "function" && matchingDevices.length > 1) {
      try {
        const multicastRes = await messaging.sendEachForMulticast({
          tokens: matchingDevices.map((d) => d.fcm_token),
          notification: baseNotification,
          data: baseData,
          webpush: baseWebpush,
        });
        const responses = Array.isArray(multicastRes?.responses) ? multicastRes.responses : [];
        for (let idx = 0; idx < matchingDevices.length; idx++) {
          const dev = matchingDevices[idx]!;
          const r = responses[idx];
          if (r?.success) {
            dispatchResults.set(dev.id, {
              status: "FCM_ACCEPTED",
              messageId: r.messageId || null,
              errCode: null,
              errMsg: null,
              attempts: 1,
            });
          } else {
            const errCode = r?.error?.code || "messaging/unknown-error";
            const errMsg = r?.error?.message || "FCM multicast dispatch failed";
            dispatchResults.set(dev.id, {
              status: "FAILED",
              messageId: null,
              errCode,
              errMsg,
              attempts: 1,
            });
          }
        }
      } catch (err: any) {
        for (const dev of matchingDevices) {
          dispatchResults.set(dev.id, {
            status: "FAILED",
            messageId: null,
            errCode: err?.code || "messaging/multicast-error",
            errMsg: err?.message || "FCM multicast dispatch failed",
            attempts: 1,
          });
        }
      }
    }

    for (const dev of matchingDevices) {
      let result = dispatchResults.get(dev.id);
      if (!result || (result.status === "FAILED" && result.errCode && TRANSIENT_FCM_CODES.has(result.errCode))) {
        const fcmPayload = {
          token: dev.fcm_token,
          notification: baseNotification,
          data: baseData,
          webpush: baseWebpush,
        };

        let fcmStatus: AttemptStatus = "FAILED";
        let messageId: string | null = null;
        let errCode: string | null = null;
        let errMsg: string | null = null;
        let attempts = 0;

        for (let attempt = 1; attempt <= 2; attempt++) {
          attempts = attempt;
          try {
            messageId = await messaging.send(fcmPayload);
            fcmStatus = "FCM_ACCEPTED";
            errCode = null;
            errMsg = null;
            break;
          } catch (err: any) {
            errCode = err?.code || "messaging/unknown-error";
            errMsg = err?.message || "FCM dispatch failed";
            if (errCode && INVALID_TOKEN_CODES.has(errCode)) {
              break;
            }
            if (errCode && TRANSIENT_FCM_CODES.has(errCode) && attempt < 2) {
              await new Promise((r) => setTimeout(r, 300));
              continue;
            }
            break;
          }
        }
        result = { status: fcmStatus, messageId, errCode, errMsg, attempts };
      }

      if (result.status === "FAILED" && result.errCode && INVALID_TOKEN_CODES.has(result.errCode)) {
        await prisma.fcmDeviceRegistration.update({
          where: { id: dev.id },
          data: { is_active: false },
        });
        await recordSosAudit(createdAlert.id, user.id, "TOKEN_CLEANUP", {
          deviceId: dev.id,
          reason: result.errCode,
        });
      }

      if (result.status === "FCM_ACCEPTED") acceptedCount++;
      else failedCount++;

      await prisma.sosNotificationAttempt.create({
        data: {
          sos_alert_id: createdAlert.id,
          device_id: dev.id,
          recipient_name: contact.name,
          recipient_phone: contact.phone,
          channel: "FCM",
          status: result.status,
          fcm_message_id: result.messageId,
          error_code: result.errCode,
          error_message: result.errMsg,
          attempt_count: result.attempts,
          dispatched_at: new Date(),
        },
      });

      contactsNotified.push({
        contactId: contact.id,
        name: contact.name,
        phone: contact.phone,
        relation: contact.relation,
        channel: "FCM",
        status: result.status,
        hasRegisteredAccount,
        registeredDeviceCount: matchingDevices.length,
        deviceId: dev.id,
        fcmMessageId: result.messageId,
        errorCode: result.errCode,
        error: result.errMsg,
        dispatchedAt: new Date().toISOString(),
      });
    }
  }

  // 6. Compute truthful final delivery status (never label FCM acceptance as DELIVERED)
  let finalDeliveryStatus: SosDeliveryStatus = "AWAITING_CONFIGURATION";
  if (configuredContacts.length === 0) {
    finalDeliveryStatus = "AWAITING_CONFIGURATION";
  } else if (awaitingConfigCount > 0 && acceptedCount === 0 && failedCount === 0) {
    finalDeliveryStatus = "AWAITING_CONFIGURATION";
  } else if (acceptedCount > 0 && failedCount === 0 && noDeviceCount === 0) {
    finalDeliveryStatus = "FCM_ACCEPTED";
  } else if (acceptedCount > 0) {
    finalDeliveryStatus = "PARTIALLY_SENT";
  } else if (failedCount > 0 || noDeviceCount > 0) {
    finalDeliveryStatus = "FAILED";
  }

  const alert = await prisma.sosAlert.update({
    where: { id: createdAlert.id },
    data: {
      fcm_accepted_count: acceptedCount,
      contacts_notified: contactsNotified as any,
      delivery_status: finalDeliveryStatus,
      response_status: acceptedCount > 0 ? "DISPATCHED" : "CREATED",
    },
  });

  await recordSosAudit(createdAlert.id, user.id, finalDeliveryStatus, {
    acceptedCount,
    failedCount,
    noDeviceCount,
    awaitingConfigCount,
  });

  const notifDetail =
    finalDeliveryStatus === "FCM_ACCEPTED"
      ? `FCM accepted push alert for ${acceptedCount} registered contact device(s).`
      : finalDeliveryStatus === "PARTIALLY_SENT"
        ? `FCM accepted alert for ${acceptedCount} device(s), while ${failedCount + noDeviceCount} contact(s) could not be reached.`
        : finalDeliveryStatus === "AWAITING_CONFIGURATION"
          ? configuredContacts.length === 0
            ? "SOS recorded. No emergency contacts configured on your profile."
            : "SOS recorded. Firebase Admin credentials for FCM are not configured on the server."
          : `SOS recorded, but push dispatch did not reach any device (${noDeviceCount} without registered devices, ${failedCount} failed).`;

  await prisma.notification.create({
    data: {
      user_id: user.id,
      title: `🚨 ${triggerType} SOS (${finalDeliveryStatus})`,
      message: `${notifDetail} ${locationText}`,
    },
  });

  await prisma.report.create({
    data: {
      user_id: user.id,
      title: `Emergency SOS (${triggerType})`,
      location: address,
      time_ago: "Just now",
      distance_away: "0 km",
      risk_level: "High Risk",
    },
  });

  const notificationStatus: SosNotificationStatus =
    finalDeliveryStatus === "FCM_ACCEPTED"
      ? "NOTIFICATION_ACCEPTED"
      : finalDeliveryStatus === "PARTIALLY_SENT"
        ? "PARTIALLY_ACCEPTED"
        : configuredContacts.length > 0 && acceptedCount === 0 && failedCount === 0 && noDeviceCount > 0
          ? "NO_REGISTERED_RECIPIENT_DEVICES"
          : finalDeliveryStatus === "AWAITING_CONFIGURATION"
            ? "NOTIFICATION_PENDING"
            : "NOTIFICATION_FAILED";

  return {
    alert,
    contactsNotified,
    deliveryStatus: finalDeliveryStatus,
    notificationStatus,
    messageDispatched: emergencyMessage,
    deduplicated: false,
  };
}

export async function executeCancelSos(
  userId: string,
  input: {
    alertId: string;
    reason: string;
  },
) {
  const alert = await prisma.sosAlert.findFirst({
    where: { id: input.alertId, user_id: userId, status: "ACTIVE" },
  });

  if (!alert) {
    throw new Error("Active SOS alert not found.");
  }

  const updated = await prisma.sosAlert.update({
    where: { id: alert.id },
    data: {
      status: "CANCELLED",
      delivery_status: "CANCELLED",
      cancellation_reason: input.reason || "User reported safe / accidental trigger",
      resolved_at: new Date(),
    },
  });

  await recordSosAudit(alert.id, userId, "CANCELLED", {
    reason: input.reason || "User reported safe",
  });

  await prisma.notification.create({
    data: {
      user_id: userId,
      title: "SOS Alert Cancelled",
      message: `Emergency SOS marked cancelled. Reason: ${input.reason}`,
    },
  });

  return updated;
}

export async function executeResolveSos(
  userId: string,
  input: { alertId: string; notes?: string },
) {
  const alert = await prisma.sosAlert.findFirst({
    where: { id: input.alertId, user_id: userId, status: "ACTIVE" },
  });

  if (!alert) {
    throw new Error("Active SOS alert not found.");
  }

  const updated = await prisma.sosAlert.update({
    where: { id: alert.id },
    data: {
      status: "RESOLVED",
      delivery_status: "RESOLVED",
      response_status: "RESOLVED",
      resolution_notes: input.notes || "Resolved by user",
      resolved_at: new Date(),
    },
  });

  await recordSosAudit(alert.id, userId, "RESOLVED", {
    notes: input.notes || "Resolved by user",
  });

  return updated;
}

export async function executeAcknowledgeSosAttempt(userId: string, attemptId: string) {
  const attempt = await prisma.sosNotificationAttempt.findUnique({
    where: { id: attemptId },
  });

  if (!attempt) {
    throw new Error("Notification attempt not found.");
  }

  const [alert, device] = await Promise.all([
    prisma.sosAlert.findUnique({ where: { id: attempt.sos_alert_id } }),
    attempt.device_id
      ? prisma.fcmDeviceRegistration.findUnique({ where: { id: attempt.device_id } })
      : Promise.resolve(null),
  ]);

  const isOwner = alert?.user_id === userId;
  const isRecipientDeviceOwner = device?.user_id === userId;
  if (!isOwner && !isRecipientDeviceOwner) {
    throw new Error("Forbidden: You are not authorized to acknowledge this notification.");
  }

  const updated = await prisma.sosNotificationAttempt.update({
    where: { id: attempt.id },
    data: {
      status: "ACKNOWLEDGED",
      acknowledged_at: new Date(),
    },
  });

  await recordSosAudit(attempt.sos_alert_id, userId, "ACKNOWLEDGED", {
    attemptId: attempt.id,
  });

  return updated;
}

// TanStack Start Server Functions
export const triggerSosAlert = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const payload = d && typeof d === "object" && "data" in d ? (d as any).data : d;
    return z
      .object({
        triggerType: z
          .enum(["STANDARD", "SILENT", "VOICE", "GESTURE", "CHECKIN_ESCALATION"])
          .optional(),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        locationAddress: z.string().trim().max(250).optional(),
        idempotencyKey: z.string().trim().max(120).optional(),
      })
      .optional()
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeTriggerSos(auth.user.id, data || {});
  });

export const cancelSosAlert = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const payload = d && typeof d === "object" && "data" in d ? (d as any).data : d;
    return z
      .object({
        alertId: z.string().min(1),
        reason: z.string().trim().min(1).max(300),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeCancelSos(auth.user.id, data);
  });

export const resolveSosAlert = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const payload = d && typeof d === "object" && "data" in d ? (d as any).data : d;
    return z
      .object({
        alertId: z.string().min(1),
        notes: z.string().trim().max(500).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeResolveSos(auth.user.id, data);
  });

export const acknowledgeSosAttempt = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    const payload = d && typeof d === "object" && "data" in d ? (d as any).data : d;
    return z.object({ attemptId: z.string().min(1) }).parse(payload);
  })
  .handler(async ({ data }) => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeAcknowledgeSosAttempt(auth.user.id, data.attemptId);
  });

export const getActiveSosAlert = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await getCurrentUser();
  if (!auth.user) throw new Error("Unauthorized");
  const alert = await prisma.sosAlert.findFirst({
    where: { user_id: auth.user.id, status: "ACTIVE" },
    orderBy: { created_at: "desc" },
  });
  if (!alert) return null;
  const { decryptField } = await import("./crypto.server.ts");
  return { ...alert, location_address: decryptField(alert.location_address) };
});

export const getSosHistory = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await getCurrentUser();
  if (!auth.user) throw new Error("Unauthorized");
  const alerts = await prisma.sosAlert.findMany({
    where: { user_id: auth.user.id },
    orderBy: { created_at: "desc" },
    take: 20,
  });
  const { decryptField } = await import("./crypto.server.ts");
  return alerts.map((a) => ({ ...a, location_address: decryptField(a.location_address) }));
});

export const getSosConfigStatus = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await getCurrentUser();
  if (!auth.user) throw new Error("Unauthorized");
  const { getFirebaseMessagingStatus } = await import("./firebase-admin.server.ts");
  return getFirebaseMessagingStatus();
});

export async function executeGetSosDiagnostics(userId: string) {
  const dbUser = await prisma.user.findUnique({ where: { id: userId } });
  if (!dbUser) throw new Error("User not found");

  const { decryptUserSensitiveFields, decryptField, encryptField } = await import("./crypto.server.ts");
  const user = decryptUserSensitiveFields(dbUser);

  const configuredContacts: Array<{
    id?: string;
    name: string;
    phone: string;
    email: string | null;
    relationship: string;
    normalizedPhone: string | null;
  }> = [];
  if (Array.isArray(user.emergency_contacts) && user.emergency_contacts.length > 0) {
    for (const raw of user.emergency_contacts as any[]) {
      if (raw?.name && raw?.phone) {
        configuredContacts.push({
          id: raw.id,
          name: raw.name,
          phone: raw.phone,
          email: raw.email ? String(raw.email).toLowerCase().trim() : null,
          relationship: raw.relationship || "Emergency Contact",
          normalizedPhone: normalizeContactPhone(raw.phone),
        });
      }
    }
  } else if (user.emergency_contact_name && user.emergency_contact_number) {
    configuredContacts.push({
      id: "primary",
      name: user.emergency_contact_name,
      phone: user.emergency_contact_number,
      email: null,
      relationship: "Primary Emergency Contact",
      normalizedPhone: normalizeContactPhone(user.emergency_contact_number),
    });
  }

  const otherUsers = await prisma.user.findMany({
    select: { id: true, phone: true, email: true },
  });
  const phoneToUserIds = new Map<string, string[]>();
  const emailToUserIds = new Map<string, string[]>();
  for (const u of otherUsers) {
    if (u.id === userId) continue;
    if (u.phone) {
      const norm = normalizeContactPhone(decryptField(u.phone) || u.phone);
      if (norm) {
        const arr = phoneToUserIds.get(norm) || [];
        arr.push(u.id);
        phoneToUserIds.set(norm, arr);
      }
    }
    if (u.email) {
      const normEmail = String(u.email).toLowerCase().trim();
      if (normEmail) {
        const arr = emailToUserIds.get(normEmail) || [];
        arr.push(u.id);
        emailToUserIds.set(normEmail, arr);
      }
    }
  }

  const allDevices = await prisma.fcmDeviceRegistration.findMany({
    select: { id: true, user_id: true, is_active: true },
  });
  const activeDevicesByUser = new Map<string, number>();
  for (const d of allDevices) {
    if (d.is_active) {
      activeDevicesByUser.set(d.user_id, (activeDevicesByUser.get(d.user_id) || 0) + 1);
    }
  }

  let contactsWithRegisteredAccounts = 0;
  let contactsWithRegisteredDevices = 0;
  for (const c of configuredContacts) {
    const pIds = c.normalizedPhone ? phoneToUserIds.get(c.normalizedPhone) || [] : [];
    const eIds = c.email ? emailToUserIds.get(c.email) || [] : [];
    const matchedIds = Array.from(new Set([...pIds, ...eIds]));
    if (matchedIds.length > 0) {
      contactsWithRegisteredAccounts++;
      const hasDev = matchedIds.some((id) => (activeDevicesByUser.get(id) || 0) > 0);
      if (hasDev) contactsWithRegisteredDevices++;
    }
  }

  const [lastAlert, recentAttempts] = await Promise.all([
    prisma.sosAlert.findFirst({
      where: { user_id: userId },
      orderBy: { created_at: "desc" },
      select: { id: true, delivery_status: true, created_at: true },
    }),
    prisma.sosNotificationAttempt.findMany({
      where: { sos_alert: { user_id: userId } },
      orderBy: { created_at: "desc" },
      take: 30,
      select: { status: true, error_message: true, error_code: true },
    }),
  ]);

  const successfulDispatchAttempts = recentAttempts.filter((a) => a.status === "FCM_ACCEPTED" || a.status === "ACKNOWLEDGED").length;
  const failedDispatchAttempts = recentAttempts.filter((a) => a.status === "FAILED" || a.status === "NO_REGISTERED_DEVICE").length;
  const lastErrAttempt = recentAttempts.find((a) => a.error_message);

  return {
    totalEmergencyContacts: configuredContacts.length,
    contactsWithRegisteredAccounts,
    contactsWithRegisteredDevices,
    activeFcmTokens: allDevices.filter((d) => d.is_active).length,
    invalidOrInactiveTokens: allDevices.filter((d) => !d.is_active).length,
    successfulDispatchAttempts,
    failedDispatchAttempts,
    lastDispatchError: lastErrAttempt?.error_message || null,
    lastSosIncidentId: lastAlert?.id || null,
    lastDeliveryStatus: lastAlert?.delivery_status || null,
  };
}

export const getSosNotificationDiagnostics = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await getCurrentUser();
  if (!auth.user) throw new Error("Unauthorized");
  return executeGetSosDiagnostics(auth.user.id);
});

export async function executeGetEmergencyContactsPushStatus(userId: string) {
  const dbUser = await prisma.user.findUnique({ where: { id: userId } });
  if (!dbUser) throw new Error("User not found");

  const { decryptUserSensitiveFields, decryptField, encryptField } = await import("./crypto.server.ts");
  const user = decryptUserSensitiveFields(dbUser);

  const configuredContacts: Array<{
    id?: string;
    name: string;
    phone: string;
    email: string | null;
    relationship: string;
    normalizedPhone: string | null;
  }> = [];

  if (Array.isArray(user.emergency_contacts) && user.emergency_contacts.length > 0) {
    for (const raw of user.emergency_contacts as any[]) {
      if (raw?.name && raw?.phone) {
        configuredContacts.push({
          id: raw.id,
          name: raw.name,
          phone: raw.phone,
          email: raw.email ? String(raw.email).toLowerCase().trim() : null,
          relationship: raw.relationship || "Emergency Contact",
          normalizedPhone: normalizeContactPhone(raw.phone),
        });
      }
    }
  } else if (user.emergency_contact_name && user.emergency_contact_number) {
    configuredContacts.push({
      id: "primary",
      name: user.emergency_contact_name,
      phone: user.emergency_contact_number,
      email: null,
      relationship: "Primary Emergency Contact",
      normalizedPhone: normalizeContactPhone(user.emergency_contact_number),
    });
  }

  const otherUsers = await prisma.user.findMany({
    select: { id: true, phone: true, email: true },
  });
  const phoneToUserIds = new Map<string, string[]>();
  const emailToUserIds = new Map<string, string[]>();
  for (const u of otherUsers) {
    if (u.id === userId) continue;
    if (u.phone) {
      const norm = normalizeContactPhone(decryptField(u.phone) || u.phone);
      if (norm) {
        const arr = phoneToUserIds.get(norm) || [];
        arr.push(u.id);
        phoneToUserIds.set(norm, arr);
      }
    }
    if (u.email) {
      const normEmail = String(u.email).toLowerCase().trim();
      if (normEmail) {
        const arr = emailToUserIds.get(normEmail) || [];
        arr.push(u.id);
        emailToUserIds.set(normEmail, arr);
      }
    }
  }

  const activeDevices = await prisma.fcmDeviceRegistration.findMany({
    where: { is_active: true },
    select: { user_id: true },
  });
  const deviceCountByUser = new Map<string, number>();
  for (const d of activeDevices) {
    deviceCountByUser.set(d.user_id, (deviceCountByUser.get(d.user_id) || 0) + 1);
  }

  return configuredContacts.map((c) => {
    const pIds = c.normalizedPhone ? phoneToUserIds.get(c.normalizedPhone) || [] : [];
    const eIds = c.email ? emailToUserIds.get(c.email) || [] : [];
    const matchedIds = Array.from(new Set([...pIds, ...eIds]));
    const activeDeviceCount = matchedIds.reduce(
      (sum, id) => sum + (deviceCountByUser.get(id) || 0),
      0,
    );
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      relationship: c.relationship,
      hasRegisteredAccount: matchedIds.length > 0,
      hasPushDevice: activeDeviceCount > 0,
      activeDeviceCount,
    };
  });
}

export const getEmergencyContactsPushStatus = createServerFn({ method: "GET" }).handler(
  async () => {
    const auth = await getCurrentUser();
    if (!auth.user) throw new Error("Unauthorized");
    return executeGetEmergencyContactsPushStatus(auth.user.id);
  },
);
