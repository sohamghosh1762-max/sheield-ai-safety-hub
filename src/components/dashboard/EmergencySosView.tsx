import React, { useState, useEffect, useRef } from "react";
import {
  Siren,
  VolumeX,
  Mic,
  ShieldAlert,
  Send,
  CheckCircle2,
  AlertTriangle,
  History,
  XCircle,
  Phone,
  Radio,
} from "lucide-react";
import { toast } from "sonner";
import {
  triggerSosAlert,
  cancelSosAlert,
  resolveSosAlert,
  getActiveSosAlert,
  getSosHistory,
  getSosConfigStatus,
} from "@/lib/emergency-sos.server";
import { listFcmDevices, registerFcmDevice, unregisterFcmDevice } from "@/lib/fcm-devices.server";
import { requestFcmDeviceToken } from "@/lib/firebase";
import {
  storeContactsOffline,
  queueOfflineSosEvent,
  getPendingOfflineSosEvents,
  clearSyncedOfflineSos,
  markOfflineSosSyncAttempt,
  MAX_OFFLINE_SOS_RETRIES,
  buildEmergencySmsUri,
} from "@/lib/offline-emergency";

interface EmergencySosViewProps {
  dbUser: any;
}

export function EmergencySosView({ dbUser }: EmergencySosViewProps) {
  const [activeAlert, setActiveAlert] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [silentMode, setSilentMode] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [offlineQueue, setOfflineQueue] = useState<any[]>([]);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [fcmDevices, setFcmDevices] = useState<any[]>([]);
  const [fcmConfig, setFcmConfig] = useState<{
    configured: boolean;
    missingVariables: string[];
  } | null>(null);
  const [isRegisteringDevice, setIsRegisteringDevice] = useState(false);
  const [selectedContactPhone, setSelectedContactPhone] = useState("");

  const savedContacts: Array<{ id?: string; name: string; phone: string; relationship?: string }> =
    Array.isArray(dbUser?.emergency_contacts) && dbUser.emergency_contacts.length > 0
      ? dbUser.emergency_contacts
      : dbUser?.emergency_contact_name && dbUser?.emergency_contact_number
        ? [
            {
              id: "primary",
              name: dbUser.emergency_contact_name,
              phone: dbUser.emergency_contact_number,
              relationship: "Primary Contact",
            },
          ]
        : [];

  const refreshOfflineQueue = async () => {
    const pending = await getPendingOfflineSosEvents();
    setOfflineQueue(pending);
  };

  const syncOfflineQueue = async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    const pending = await getPendingOfflineSosEvents();
    if (!pending.length) return;
    setIsSyncingOffline(true);
    let synced = 0;
    try {
      for (const item of pending) {
        if ((item.retryCount || 0) >= MAX_OFFLINE_SOS_RETRIES || item.syncStatus === "FAILED") {
          continue;
        }
        try {
          await triggerSosAlert({
            data: {
              triggerType: (item.triggerType as any) || "STANDARD",
              latitude: item.latitude,
              longitude: item.longitude,
              locationAddress: `Offline Queued SOS (${item.timestamp})`,
              idempotencyKey: item.idempotencyKey || item.local_id,
            },
          });
          await clearSyncedOfflineSos(item.local_id);
          synced++;
        } catch (err: any) {
          await markOfflineSosSyncAttempt(item.local_id, err?.message);
        }
      }
      if (synced > 0) {
        toast.success(`Synced ${synced} offline SOS event(s) to server.`);
        loadData();
      }
    } finally {
      await refreshOfflineQueue();
      setIsSyncingOffline(false);
    }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      const [active, past, devices, cfg] = await Promise.all([
        getActiveSosAlert(),
        getSosHistory(),
        listFcmDevices().catch(() => []),
        getSosConfigStatus().catch(() => null),
      ]);
      setActiveAlert(active);
      setHistory(past || []);
      setFcmDevices(devices || []);
      setFcmConfig(cfg);
    } catch (e) {
      console.error(e);
      toast.error("Failed to load SOS status.");
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterCurrentDevice = async () => {
    setIsRegisteringDevice(true);
    try {
      const tokenRes = await requestFcmDeviceToken();
      if (!tokenRes.token) {
        toast.error(tokenRes.error || "Could not obtain FCM device token.");
        return;
      }
      const selectedContact = savedContacts.find((c) => c.phone === selectedContactPhone);
      await registerFcmDevice({
        data: {
          fcmToken: tokenRes.token,
          platform: "web",
          deviceLabel:
            typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 60) : "Web Browser",
          contactId: selectedContact?.id,
          contactPhone: selectedContact?.phone,
        },
      });
      toast.success("Device registered for Firebase Cloud Messaging emergency alerts.");
      loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to register device for FCM.");
    } finally {
      setIsRegisteringDevice(false);
    }
  };

  const handleUnregisterDevice = async (deviceId: string) => {
    try {
      await unregisterFcmDevice({ data: { deviceId } });
      toast.success("Device removed from FCM notifications.");
      loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to remove device.");
    }
  };

  const syncOfflineQueueRef = useRef(syncOfflineQueue);
  syncOfflineQueueRef.current = syncOfflineQueue;

  useEffect(() => {
    if (Array.isArray(dbUser?.emergency_contacts) && dbUser.emergency_contacts.length > 0) {
      storeContactsOffline(
        dbUser.emergency_contacts.map((c: any) => ({
          id: String(c.id || c.phone),
          name: String(c.name || ""),
          phone: String(c.phone || ""),
          relation: String(c.relationship || "Emergency Contact"),
        })),
      );
    }
  }, [dbUser?.emergency_contacts]);

  useEffect(() => {
    loadData();
    refreshOfflineQueue();

    const handleOnline = () => {
      setIsOnline(true);
      syncOfflineQueueRef.current();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const handleTrigger = async (triggerType: "STANDARD" | "SILENT" | "VOICE" = "STANDARD") => {
    setIsSubmitting(true);
    try {
      let lat: number | undefined;
      let lng: number | undefined;
      let locationAddress = "Location unavailable (GPS permission denied or timed out)";

      if (navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              timeout: 8000,
              enableHighAccuracy: true,
              maximumAge: 30000,
            });
          });
          const rawLat = pos.coords.latitude;
          const rawLng = pos.coords.longitude;
          if (
            Number.isFinite(rawLat) &&
            Number.isFinite(rawLng) &&
            rawLat >= -90 &&
            rawLat <= 90 &&
            rawLng >= -180 &&
            rawLng <= 180
          ) {
            lat = rawLat;
            lng = rawLng;
            locationAddress = `Active GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
          }
        } catch {
          // Leave coordinates undefined when GPS is unavailable
        }
      }

      const isOfflineOrNetwork = typeof navigator !== "undefined" && !navigator.onLine;
      if (isOfflineOrNetwork) {
        await queueOfflineSosEvent({
          triggerType,
          latitude: lat,
          longitude: lng,
          timestamp: new Date().toISOString(),
        });
        await refreshOfflineQueue();
        const fallbackPhone =
          dbUser?.emergency_contacts?.[0]?.phone || dbUser?.emergency_contact_number || "";
        const smsUri = fallbackPhone
          ? buildEmergencySmsUri(fallbackPhone, lat, lng, dbUser?.full_name || "User")
          : null;
        toast.warning(
          fallbackPhone
            ? "Offline Mode: SOS queued locally in IndexedDB (not delivered). Use native SMS fallback if cellular signal is available."
            : "Offline Mode: SOS queued locally in IndexedDB (not delivered). It will sync when connectivity returns.",
          {
            duration: 9000,
            action: smsUri
              ? {
                  label: "Open SMS App",
                  onClick: () => {
                    window.location.href = smsUri;
                  },
                }
              : undefined,
          },
        );
        return;
      }

      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `sos-${Date.now()}-${Math.random().toString(36).slice(2)}`;

      const res = await triggerSosAlert({
        data: {
          triggerType,
          latitude: lat,
          longitude: lng,
          locationAddress,
          idempotencyKey,
        },
      });

      setActiveAlert(res.alert);
      const status = res.deliveryStatus || res.alert?.delivery_status;
      if (status === "FCM_ACCEPTED") {
        toast.success(
          triggerType === "SILENT"
            ? "Silent SOS recorded. FCM accepted push notification for registered contact device(s)."
            : "🚨 SOS recorded. FCM accepted push notification for registered contact device(s).",
          { duration: 6000 },
        );
      } else if (status === "PARTIALLY_SENT") {
        toast.warning(
          "SOS recorded. FCM accepted push alert for some devices, but other contacts have no registered device or failed.",
          { duration: 7000 },
        );
      } else if (status === "AWAITING_CONFIGURATION") {
        toast.warning(
          "SOS alert saved to database, but emergency contacts or Firebase Admin FCM credentials are not configured.",
          { duration: 7000 },
        );
      } else {
        toast.error(
          "SOS alert saved to database, but FCM push notifications could not be sent (no registered contact devices or dispatch failed).",
          { duration: 7000 },
        );
      }
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to record SOS alert.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAlert) return;
    try {
      await cancelSosAlert({
        data: {
          alertId: activeAlert.id,
          reason: cancelReason || "User marked safe",
        },
      });
      toast.success("SOS Alert successfully cancelled and resolved.");
      setCancelModalOpen(false);
      setCancelReason("");
      setActiveAlert(null);
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to cancel alert.");
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-[#6D2E5B]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[#6D2E5B]" />
        <p className="mt-4 text-sm font-medium">Checking emergency state...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Banner */}
      <div className="bg-gradient-to-r from-rose-700 via-rose-600 to-[#6D2E5B] text-white rounded-3xl p-6 sm:p-8 shadow-md relative overflow-hidden">
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-white/20 backdrop-blur-md rounded-full text-xs font-semibold uppercase tracking-wider mb-3">
            <Siren className="h-4 w-4 animate-bounce" /> Emergency SOS Command Center
          </div>
          <h2 className="text-2xl sm:text-3xl font-display font-bold">
            Instantaneous Emergency SOS Dispatch
          </h2>
          <p className="text-white/80 text-sm mt-2 leading-relaxed">
            One-touch high-priority alerts with live GPS coordinates and Firebase Cloud Messaging
            (FCM) push notifications to registered emergency contact devices.
          </p>
        </div>
      </div>

      {/* Offline & Queued Events Status Banner */}
      {(!isOnline || offlineQueue.length > 0) && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-amber-900">
            <span className="font-bold">
              {!isOnline ? "Offline Mode Active" : "Connectivity Restored"}
            </span>
            {" — "}
            {offlineQueue.length > 0
              ? `${offlineQueue.length} queued SOS alert(s) stored locally (not yet delivered).`
              : "New SOS alerts will be queued locally in IndexedDB until network returns."}
          </div>
          {isOnline && offlineQueue.length > 0 && (
            <button
              type="button"
              onClick={syncOfflineQueue}
              disabled={isSyncingOffline}
              className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50 transition cursor-pointer"
            >
              {isSyncingOffline ? "Syncing..." : "Sync Queued SOS"}
            </button>
          )}
        </div>
      )}

      {/* Active Alert State */}
      {activeAlert && activeAlert.status === "ACTIVE" && (
        <div className="bg-rose-50 border-2 border-rose-500 rounded-3xl p-6 sm:p-8 shadow-md space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="relative flex h-5 w-5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-5 w-5 bg-rose-600"></span>
              </span>
              <div>
                <h3 className="text-xl font-bold text-rose-900">
                  EMERGENCY SOS IS CURRENTLY ACTIVE
                </h3>
                <p className="text-xs text-rose-700 font-medium">
                  Triggered at {new Date(activeAlert.created_at).toLocaleTimeString()} (
                  {activeAlert.trigger_type} mode) • Status:{" "}
                  <span className="font-bold">{activeAlert.delivery_status}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  try {
                    await resolveSosAlert({
                      data: { alertId: activeAlert.id, notes: "Resolved by user" },
                    });
                    toast.success("SOS alert marked resolved.");
                    setActiveAlert(null);
                    loadData();
                  } catch (err: any) {
                    toast.error(err?.message || "Failed to resolve SOS.");
                  }
                }}
                className="px-4 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" /> Mark Resolved
              </button>
              <button
                onClick={() => setCancelModalOpen(true)}
                className="px-5 py-2.5 bg-white border border-rose-300 text-rose-700 rounded-xl text-xs font-bold hover:bg-rose-100 transition flex items-center gap-2 shadow-xs cursor-pointer"
              >
                <XCircle className="h-4 w-4 text-rose-600" /> Cancel & Mark Safe
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div className="bg-white p-3.5 rounded-2xl border border-rose-100 text-xs">
              <span className="text-gray-500 block font-medium">Broadcast Coordinates</span>
              <span className="font-bold text-gray-800 font-mono">
                {typeof activeAlert.latitude === "number" &&
                typeof activeAlert.longitude === "number"
                  ? `${activeAlert.latitude.toFixed(4)}, ${activeAlert.longitude.toFixed(4)}`
                  : "Location unavailable"}
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-rose-100 text-xs">
              <span className="text-gray-500 block font-medium">FCM Push Dispatch</span>
              <span className="font-bold text-gray-800 flex items-center gap-1.5 mt-0.5">
                {activeAlert.delivery_status} ({activeAlert.fcm_accepted_count ?? 0} device(s)
                accepted)
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-rose-100 text-xs">
              <span className="text-gray-500 block font-medium">Escalation Tier</span>
              <span className="font-bold text-rose-700">
                Tier {activeAlert.escalation_tier} (Active Monitoring)
              </span>
            </div>
          </div>
        </div>
      )}

      {/* SOS Trigger Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Main Loud SOS Button */}
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-[#6D2E5B]/10 shadow-sm flex flex-col items-center text-center justify-between space-y-6">
          <div>
            <span className="text-xs font-bold text-rose-600 uppercase tracking-wider block">
              High Priority Panic Trigger
            </span>
            <h3 className="text-lg font-bold text-[#302139] mt-1">One-Touch Emergency SOS</h3>
            <p className="text-xs text-muted-foreground mt-2 max-w-sm">
              Pressing this button broadcasts your coordinates to all emergency contacts and records
              an audited incident.
            </p>
          </div>

          <button
            onClick={() => handleTrigger("STANDARD")}
            disabled={isSubmitting || (activeAlert && activeAlert.status === "ACTIVE")}
            className="w-44 h-44 rounded-full bg-gradient-to-br from-rose-500 via-rose-600 to-red-700 text-white font-extrabold text-2xl shadow-xl hover:scale-105 active:scale-95 transition-all duration-300 flex flex-col items-center justify-center border-8 border-rose-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Siren className="h-10 w-10 mb-1 animate-pulse" />
            <span>SOS</span>
            <span className="text-[10px] tracking-widest uppercase font-semibold text-rose-200">
              {isSubmitting ? "Sending..." : "Tap to Alert"}
            </span>
          </button>

          <p className="text-[11px] text-gray-500">
            Emergency helpline numbers <strong>112</strong> & <strong>1091</strong> are also on
            speed-dial.
          </p>
        </div>

        {/* Alternate Modes: Silent SOS & Voice SOS */}
        <div className="space-y-6">
          {/* Silent SOS Card */}
          <div className="bg-white rounded-3xl p-6 border border-[#6D2E5B]/10 shadow-sm space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-2xl bg-gray-100 flex items-center justify-center text-gray-700">
                <VolumeX className="h-5 w-5" />
              </div>
              <div>
                <h4 className="font-bold text-[#302139] text-sm">Silent SOS (Stealth Mode)</h4>
                <p className="text-xs text-muted-foreground">
                  Triggers without any sounds, vibration, or bright UI changes.
                </p>
              </div>
            </div>

            <button
              onClick={() => handleTrigger("SILENT")}
              disabled={isSubmitting || (activeAlert && activeAlert.status === "ACTIVE")}
              className="w-full py-3 bg-gray-900 text-white font-bold rounded-xl text-xs hover:bg-black transition cursor-pointer flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
            >
              <VolumeX className="h-4 w-4" /> Trigger Silent SOS
            </button>
          </div>

          {/* Voice Command SOS Card */}
          <div className="bg-white rounded-3xl p-6 border border-[#6D2E5B]/10 shadow-sm space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[#FFF9F6] border border-[#6D2E5B]/20 flex items-center justify-center text-[#6D2E5B]">
                <Mic className="h-5 w-5" />
              </div>
              <div>
                <h4 className="font-bold text-[#302139] text-sm">Voice Emergency Trigger</h4>
                <p className="text-xs text-muted-foreground">
                  Saying "Help Me SHEield" or "Bachao" immediately activates emergency dispatch.
                </p>
              </div>
            </div>

            <button
              onClick={() => handleTrigger("VOICE")}
              disabled={isSubmitting || (activeAlert && activeAlert.status === "ACTIVE")}
              className="w-full py-3 bg-gradient-to-r from-[#6D2E5B] to-[#9B3D7F] text-white font-bold rounded-xl text-xs hover:opacity-90 transition cursor-pointer flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
            >
              <Mic className="h-4 w-4" /> Test Voice Emergency Trigger
            </button>
          </div>

          {/* Emergency Contacts & FCM Device Registration */}
          <div className="bg-white rounded-3xl p-6 border border-[#6D2E5B]/10 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-700">
                Emergency Contacts ({savedContacts.length})
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  fcmConfig?.configured
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-amber-50 text-amber-700"
                }`}
              >
                {fcmConfig?.configured ? "FCM Server Ready" : "FCM Awaiting Credentials"}
              </span>
            </div>
            <div className="space-y-2">
              {savedContacts.length > 0 ? (
                savedContacts.map((c, idx) => {
                  const norm = c.phone.replace(/\D/g, "").slice(-10);
                  const hasDevice = fcmDevices.some(
                    (d) => (c.id && d.contact_id === c.id) || (norm && d.contact_phone === norm),
                  );
                  return (
                    <div
                      key={c.id || idx}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-gray-50 border border-gray-100 text-xs"
                    >
                      <div>
                        <span className="font-bold text-[#302139]">{c.name}</span>
                        <span className="text-[10px] text-muted-foreground ml-2">
                          ({c.relationship || "Contact"})
                        </span>
                        <span className="block text-[10px] text-gray-500 font-mono">{c.phone}</span>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          hasDevice ? "bg-emerald-50 text-emerald-700" : "bg-gray-200 text-gray-600"
                        }`}
                      >
                        {hasDevice ? "Push Ready" : "No Push Device"}
                      </span>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-gray-400 italic">
                  No contacts added yet. Add emergency contacts in your Profile.
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 space-y-2">
              <span className="text-[11px] font-semibold text-gray-600 block">
                Register This Browser for Push Alerts ({fcmDevices.length} active)
              </span>
              <div className="flex gap-2">
                {savedContacts.length > 0 && (
                  <select
                    value={selectedContactPhone}
                    onChange={(e) => setSelectedContactPhone(e.target.value)}
                    className="flex-1 rounded-xl border border-gray-200 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="">Link to my account</option>
                    {savedContacts.map((c, i) => (
                      <option key={c.id || i} value={c.phone}>
                        Link to {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleRegisterCurrentDevice}
                  disabled={isRegisteringDevice}
                  className="px-3 py-1.5 rounded-xl bg-[#6D2E5B] text-white text-xs font-bold hover:bg-[#582449] disabled:opacity-50 transition cursor-pointer"
                >
                  {isRegisteringDevice ? "Registering..." : "Enable Push"}
                </button>
              </div>
              {fcmDevices.length > 0 && (
                <div className="space-y-1">
                  {fcmDevices.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between text-[11px] text-gray-600 bg-gray-50 px-2.5 py-1 rounded-lg"
                    >
                      <span className="truncate">
                        {d.device_label} ({d.token_masked})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleUnregisterDevice(d.id)}
                        className="text-rose-600 font-semibold ml-2 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Past SOS History */}
      <div className="bg-white rounded-3xl p-6 border border-[#6D2E5B]/10 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-bold text-[#302139] mb-4">
          <History className="h-4 w-4 text-[#6D2E5B]" /> Emergency SOS Dispatch Log
        </div>

        {history.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFF9F6] text-[#817180] font-semibold border-b border-gray-100">
                <tr>
                  <th className="py-3 px-4">Trigger Mode</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">FCM Accepted</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Resolution Reason</th>
                  <th className="py-3 px-4">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-gray-700">
                {history.map((alert) => (
                  <tr key={alert.id} className="hover:bg-gray-50/50">
                    <td className="py-3 px-4 font-bold text-[#302139]">{alert.trigger_type}</td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {typeof alert.latitude === "number" && typeof alert.longitude === "number"
                        ? `${alert.latitude.toFixed(4)}, ${alert.longitude.toFixed(4)}`
                        : "Location unavailable"}
                    </td>
                    <td className="py-3 px-4 font-semibold text-gray-700">
                      {alert.fcm_accepted_count ?? 0} device(s) (
                      {alert.delivery_status || "PENDING"})
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          alert.status === "ACTIVE"
                            ? "bg-rose-100 text-rose-700 border border-rose-200"
                            : alert.status === "RESOLVED"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {alert.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-gray-500 italic max-w-xs truncate">
                      {alert.resolution_notes || alert.cancellation_reason || "—"}
                    </td>
                    <td className="py-3 px-4 text-gray-400">
                      {new Date(alert.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground italic py-4">No past emergency alerts.</p>
        )}
      </div>

      {/* Cancel Modal */}
      {cancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-[#302139]">Cancel Emergency Alert</h3>
            <p className="text-xs text-muted-foreground">
              Please enter a brief confirmation reason to mark this SOS incident as resolved.
            </p>

            <form onSubmit={handleCancelAlert} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">
                  Cancellation Reason
                </label>
                <textarea
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  required
                  rows={3}
                  className="w-full text-xs p-3 rounded-xl border border-gray-200 focus:outline-none focus:border-[#6D2E5B]"
                  placeholder="e.g. Accidental press, or safely reached destination."
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-gray-600 hover:text-gray-800"
                >
                  Keep Alert Active
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl hover:bg-emerald-700 shadow-sm"
                >
                  Confirm Safe & Close
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
