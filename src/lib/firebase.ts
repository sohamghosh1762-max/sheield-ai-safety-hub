import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  type Auth,
  type ConfirmationResult,
  type UserCredential,
  type User as FirebaseUser,
} from "firebase/auth";

// Firebase Client Configuration
// Client configuration values are supplied via environment variables
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "shield-ai-ddb05.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "shield-ai-ddb05",
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "shield-ai-ddb05.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "",
};

// Singleton App, Auth & Analytics instance
let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let analyticsInstance: Analytics | null = null;

/**
 * Safe development validator for Firebase configuration.
 * Validates that all critical client parameters are present without leaking secrets.
 */
export function validateFirebaseConfig(): {
  isValid: boolean;
  missingFields: string[];
  projectId: string;
} {
  const missing: string[] = [];
  if (!firebaseConfig.apiKey) missing.push("VITE_FIREBASE_API_KEY");
  if (!firebaseConfig.authDomain) missing.push("VITE_FIREBASE_AUTH_DOMAIN");
  if (!firebaseConfig.projectId) missing.push("VITE_FIREBASE_PROJECT_ID");
  if (!firebaseConfig.appId) missing.push("VITE_FIREBASE_APP_ID");

  const isValid = missing.length === 0;

  if (!isValid && import.meta.env.DEV) {
    console.warn(
      `[SHEield AI Firebase Warning] Incomplete configuration. Missing: ${missing.join(", ")}. Please check your .env configuration.`,
    );
  }

  return {
    isValid,
    missingFields: missing,
    projectId: firebaseConfig.projectId,
  };
}

/**
 * Retrieve non-sensitive runtime diagnostics for Firebase Authentication.
 */
export function getFirebaseDiagnostics() {
  const validation = validateFirebaseConfig();
  return {
    isInitialized: getApps().length > 0,
    projectId: firebaseConfig.projectId,
    authDomain: firebaseConfig.authDomain,
    hasApiKey: Boolean(firebaseConfig.apiKey),
    hasAppId: Boolean(firebaseConfig.appId),
    hasMeasurementId: Boolean(firebaseConfig.measurementId),
    isValidConfig: validation.isValid,
    missingFields: validation.missingFields,
    isDevelopment: Boolean(import.meta.env.DEV),
  };
}

export function getFirebaseApp(): FirebaseApp {
  if (typeof window === "undefined") {
    // Return or create app on server if needed
    if (getApps().length === 0) {
      return initializeApp(firebaseConfig);
    }
    return getApp();
  }

  if (!appInstance) {
    // Validate config in development
    if (import.meta.env.DEV) {
      validateFirebaseConfig();
    }
    appInstance = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
  }
  return appInstance;
}

export function getFirebaseAuth(): Auth {
  if (!authInstance) {
    const app = getFirebaseApp();
    authInstance = getAuth(app);
    // Use device language for auth emails / phone sms
    if (typeof window !== "undefined") {
      authInstance.useDeviceLanguage();
    }
  }
  return authInstance;
}

/**
 * Initialize Firebase Analytics safely in supported browser environments.
 */
export async function getFirebaseAnalytics(): Promise<Analytics | null> {
  if (typeof window === "undefined") return null;
  if (analyticsInstance) return analyticsInstance;

  try {
    const supported = await isSupported();
    if (supported) {
      const app = getFirebaseApp();
      analyticsInstance = getAnalytics(app);
      return analyticsInstance;
    }
  } catch (err) {
    console.warn("Firebase Analytics not initialized:", err);
  }
  return null;
}

// Google Provider Configuration
export function getGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope("profile");
  provider.addScope("email");
  provider.setCustomParameters({
    prompt: "select_account",
  });
  return provider;
}

/**
 * Sign in with Google using Firebase Authentication.
 * Handles popup flow with graceful redirect fallback for mobile environments.
 */
export async function signInWithGoogle(): Promise<{
  credential?: UserCredential;
  idToken?: string;
  isRedirect?: boolean;
}> {
  const auth = getFirebaseAuth();
  const provider = getGoogleProvider();

  try {
    const credential = await signInWithPopup(auth, provider);
    const idToken = await credential.user.getIdToken(true);
    return { credential, idToken };
  } catch (error: any) {
    // If popup was blocked or mobile browser prevents popups, fallback to redirect
    if (
      error?.code === "auth/popup-blocked" ||
      error?.code === "auth/cancelled-popup-request" ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator?.userAgent || "")
    ) {
      if (
        error?.code !== "auth/popup-closed-by-user" &&
        error?.code !== "auth/configuration-not-found"
      ) {
        await signInWithRedirect(auth, provider);
        return { isRedirect: true };
      }
    }
    throw error;
  }
}

/**
 * Check if the user returned from a redirect sign-in flow (e.g. on mobile).
 */
export async function checkRedirectResult(): Promise<{
  credential: UserCredential | null;
  idToken: string | null;
}> {
  try {
    const auth = getFirebaseAuth();
    const credential = await getRedirectResult(auth);
    if (credential && credential.user) {
      const idToken = await credential.user.getIdToken(true);
      return { credential, idToken };
    }
    return { credential: null, idToken: null };
  } catch (error) {
    return { credential: null, idToken: null };
  }
}

/**
 * Create or get a ReCaptchaVerifier for Phone Number verification.
 */
export function setupRecaptchaVerifier(
  containerId: string | HTMLElement,
  options?: {
    size?: "invisible" | "normal" | "compact";
    callback?: () => void;
    "expired-callback"?: () => void;
  },
): RecaptchaVerifier {
  const auth = getFirebaseAuth();

  // Clear existing verifier on window if previously attached
  if (typeof window !== "undefined" && (window as any).recaptchaVerifier) {
    try {
      (window as any).recaptchaVerifier.clear();
    } catch (e) {
      // ignore clear error
    }
  }

  const verifier = new RecaptchaVerifier(auth, containerId, {
    size: options?.size || "invisible",
    callback: () => {
      options?.callback?.();
    },
    "expired-callback": () => {
      options?.["expired-callback"]?.();
    },
  });

  if (typeof window !== "undefined") {
    (window as any).recaptchaVerifier = verifier;
  }

  return verifier;
}

/**
 * Send Phone Verification OTP.
 */
export async function sendPhoneOtp(
  phoneNumber: string,
  verifier: RecaptchaVerifier,
): Promise<ConfirmationResult> {
  const auth = getFirebaseAuth();
  return await signInWithPhoneNumber(auth, phoneNumber, verifier);
}

/**
 * Verify OTP confirmation code from Firebase.
 */
export async function verifyPhoneOtp(
  confirmationResult: ConfirmationResult,
  otpCode: string,
): Promise<{ user: FirebaseUser; idToken: string }> {
  const userCredential = await confirmationResult.confirm(otpCode);
  const idToken = await userCredential.user.getIdToken(true);
  return {
    user: userCredential.user,
    idToken,
  };
}

/**
 * Sign out from Firebase Auth.
 */
export async function firebaseSignOutUser(): Promise<void> {
  try {
    const auth = getFirebaseAuth();
    await firebaseSignOut(auth);
  } catch (err) {
    console.warn("Firebase sign out error:", err);
  }
}

/**
 * Map Firebase Auth error codes to helpful, user-friendly messages.
 * Preserves original technical details in developer console during development.
 */
export function mapFirebaseAuthError(error: any): string {
  if (!error) return "An unexpected error occurred during authentication.";

  const code: string = error?.code || "";
  const message: string = error?.message || "";

  // In development mode, log technical context for rapid resolution
  if (import.meta.env.DEV) {
    console.error("[SHEield Firebase Auth Error]", {
      code,
      message,
      projectId: firebaseConfig.projectId,
      authDomain: firebaseConfig.authDomain,
    });
  }

  switch (code) {
    case "auth/configuration-not-found":
      if (import.meta.env.DEV) {
        console.warn(
          `[Firebase Setup Notice] 'auth/configuration-not-found' indicates that Authentication or the requested Sign-in Provider (Google/Phone) is not yet activated in Firebase Console for project '${firebaseConfig.projectId}'.\n` +
            `To resolve:\n` +
            `1. Open Firebase Console: https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers\n` +
            `2. Click 'Get Started' (if not initialized) and enable 'Google' and 'Phone' sign-in providers.\n` +
            `3. Add 'localhost' and '${firebaseConfig.authDomain}' under 'Authorized domains'.`,
        );
      }
      return "Firebase authentication is not fully configured for this project. Please enable Google/Phone in the Firebase Console.";

    case "auth/operation-not-allowed":
      return "This authentication provider is not enabled in Firebase Console. Please enable it under Authentication > Sign-in method.";

    case "auth/popup-closed-by-user":
      return "Google sign-in was cancelled.";

    case "auth/popup-blocked":
      return "Sign-in popup was blocked by your browser. Please allow popups or try again.";

    case "auth/account-exists-with-different-credential":
      return "An account already exists with the same email address using another sign-in method.";

    case "auth/invalid-phone-number":
      return "Please enter a valid phone number including country code (e.g., +91 98765 43210).";

    case "auth/missing-phone-number":
      return "Phone number is required.";

    case "auth/invalid-verification-code":
      return "The 6-digit verification code is incorrect. Please check and try again.";

    case "auth/code-expired":
      return "The verification code has expired. Please request a new OTP.";

    case "auth/too-many-requests":
      return "Too many attempts. Please wait a few moments before trying again.";

    case "auth/network-request-failed":
      return "Network error. Please check your internet connection and try again.";

    case "auth/captcha-check-failed":
      return "reCAPTCHA verification failed. Please refresh and try again.";

    case "auth/quota-exceeded":
      return "SMS quota exceeded for this project. Please try again later or contact support.";

    case "auth/user-disabled":
      return "This account has been disabled. Please contact SHEield AI support.";

    case "auth/credential-already-in-use":
      return "This credential is already associated with another account.";

    case "auth/requires-recent-login":
      return "Please log in again to perform this sensitive action.";

    case "auth/unauthorized-domain":
      return `This domain is not authorized in Firebase Console settings. Please add '${window?.location?.hostname || "localhost"}' to Authorized Domains.`;

    default:
      if (message.includes("reCAPTCHA")) {
        return "reCAPTCHA check failed. Please refresh and try again.";
      }
      return message || "Authentication failed. Please try again.";
  }
}

/**
 * Request browser Notification permission and retrieve an FCM registration token.
 * Requires a valid VAPID public key (VITE_FIREBASE_VAPID_KEY) and Service Worker (/sw.js).
 */
async function getActiveServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  if (reg.active) return reg;
  await navigator.serviceWorker.ready;
  return reg;
}

export async function requestFcmDeviceToken(): Promise<{
  token: string | null;
  error?: string;
  permission?: NotificationPermission;
}> {
  if (typeof window === "undefined") {
    return { token: null, error: "FCM registration is only supported in the browser." };
  }
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    return { token: null, error: "Browser does not support Web Push / Notification APIs." };
  }

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY || "";
  if (!vapidKey) {
    return {
      token: null,
      error: "VITE_FIREBASE_VAPID_KEY is not configured in environment variables.",
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return {
        token: null,
        permission,
        error: "Notification permission was not granted by the user.",
      };
    }

    const { getMessaging, getToken, isSupported } = await import("firebase/messaging");
    const supported = await isSupported();
    if (!supported) {
      return {
        token: null,
        permission,
        error: "Firebase Cloud Messaging is not supported in this browser.",
      };
    }

    const swReg = await getActiveServiceWorkerRegistration();
    const messaging = getMessaging(getFirebaseApp());
    const fcmToken = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });

    if (!fcmToken) {
      return {
        token: null,
        permission,
        error: "Firebase Messaging did not return a registration token.",
      };
    }

    return { token: fcmToken, permission };
  } catch (err: any) {
    return {
      token: null,
      error: err?.message || "Failed to obtain FCM registration token.",
    };
  }
}

/**
 * Silently refreshes the FCM device token when notification permission is already granted.
 * Does not prompt the user for permission.
 */
export async function refreshFcmTokenSilently(): Promise<string | null> {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) {
    return null;
  }
  if (Notification.permission !== "granted") {
    return null;
  }

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) {
    return null;
  }

  try {
    const { getMessaging, getToken, isSupported } = await import("firebase/messaging");
    const supported = await isSupported();
    if (!supported) return null;

    const swReg = await getActiveServiceWorkerRegistration();
    const messaging = getMessaging(getFirebaseApp());
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Subscribes to foreground FCM push messages while the app tab is active.
 * Returns an unsubscribe function.
 */
export async function subscribeForegroundFcmMessages(
  onPayload: (payload: {
    title?: string;
    body?: string;
    data?: Record<string, string>;
  }) => void,
): Promise<() => void> {
  if (typeof window === "undefined") {
    return () => {};
  }

  try {
    const { getMessaging, onMessage, isSupported } = await import("firebase/messaging");
    const supported = await isSupported();
    if (!supported) return () => {};

    const messaging = getMessaging(getFirebaseApp());
    const unsubscribe = onMessage(messaging, (payload) => {
      const data = (payload.data || {}) as Record<string, string>;
      onPayload({
        title: payload.notification?.title || data.title,
        body: payload.notification?.body || data.message || data.body,
        data,
      });
    });
    return unsubscribe;
  } catch {
    return () => {};
  }
}
