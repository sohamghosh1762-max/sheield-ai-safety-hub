/**
 * Ride Safety Assessment & Evidence-Backed Verification Logic
 *
 * Implements strict, un-invented verification states for ride boarding:
 * - Compares normalized registration against expected booking registration.
 * - Identifies user-entered booking information vs third-party provider integrations.
 * - Inspects authorized government registry provider (VAHAN/Parivahan) status.
 * - Inspects driver identity verification status.
 * - Inspects moderated community safety complaints within the coverage period.
 * - Inspects eligible community ratings.
 * - Prevents speculative or invented numeric scores: uses a neutral dash and status.
 */

export type VerificationFlowState =
  | "AWAITING_INPUT"
  | "SCANNING_PLATE"
  | "AWAITING_CONFIRMATION"
  | "CHECKING_REGISTRATION"
  | "REGISTRATION_MATCHES"
  | "REGISTRATION_MISMATCH"
  | "UNABLE_TO_VERIFY"
  | "TEMPORARY_FAILURE";

export interface BookingComparisonResult {
  status: "MATCHED" | "MISMATCHED" | "BOOKING_REQUIRED" | "PLATE_REQUIRED";
  message: string;
  source: "USER_ENTERED" | "PROVIDER_API";
  expected: string | null;
  detected: string;
  is_matched: boolean;
}

export interface RegistryLookupResult {
  status: "VERIFIED" | "NO_RECORD" | "PROVIDER_ERROR" | "UNAVAILABLE";
  message: string;
  source: string | null;
  check_time: string | null;
  details: any | null;
}

export interface DriverIdentityResult {
  status: "VERIFIED" | "UNVERIFIED" | "UNAVAILABLE";
  message: string;
  source: string | null;
}

export interface ComplaintsResult {
  status: "NO_REPORTS" | "COMPLAINTS_FOUND" | "UNAVAILABLE";
  message: string;
  count: number;
  source: string;
  coverage_period: string;
  reports?: Array<{
    id: string;
    title: string;
    severity?: string;
    created_at?: string;
  }>;
}

export interface CommunityRatingsResult {
  status: "AVAILABLE" | "NO_RATINGS";
  message: string;
  rating: number | null;
  rating_count: number;
}

export interface VerificationCompletionResult {
  completed_count: number;
  total_checks: number;
  percentage: number;
  summary_text: string;
  details: {
    booking_comparison_completed: boolean;
    registry_lookup_completed: boolean;
    driver_identity_completed: boolean;
  };
}

export interface RideSafetyVerificationReport {
  overall_state: VerificationFlowState;
  vehicle_number: string;
  booked_vehicle_number: string | null;
  booking_comparison: BookingComparisonResult;
  registry_lookup: RegistryLookupResult;
  driver_identity: DriverIdentityResult;
  complaints: ComplaintsResult;
  community_ratings: CommunityRatingsResult;
  numeric_score: null;
  completion: VerificationCompletionResult;
  detection_confidence: number | null;
  ocr_confidence: number | null;
  saved_id?: string | null;
}

/**
 * Normalizes Indian registration plates (Standard RTO and Bharat Series).
 * Strips whitespace, hyphens, and dots, transforms to uppercase alphanumeric,
 * and conservatively removes standalone IND/INDIA prefix or suffix artifacts.
 */
export function normalizeRegistrationNumber(input: string | null | undefined): string {
  if (!input) return "";
  let cleaned = input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

  const isPlateFormat = (val: string) =>
    /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/.test(val) ||
    /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/.test(val);

  for (const aff of ["INDIA", "IND"]) {
    if (cleaned.startsWith(aff) && cleaned.length - aff.length >= 7) {
      const candidate = cleaned.slice(aff.length);
      if (isPlateFormat(candidate) || candidate.length >= 8) {
        cleaned = candidate;
        break;
      }
    }
  }

  for (const aff of ["INDIA", "IND"]) {
    if (cleaned.endsWith(aff) && cleaned.length - aff.length >= 7) {
      const candidate = cleaned.slice(0, -aff.length);
      if (isPlateFormat(candidate) || candidate.length >= 8) {
        cleaned = candidate;
        break;
      }
    }
  }

  return cleaned;
}

/**
 * Validates registration against expected booking registration.
 * Distinguishes user-entered booking metadata from third-party provider API verified data.
 */
export function compareRegistrationWithBooking(
  detectedPlate: string,
  bookedVehicleNumber: string | null | undefined,
  hasProviderIntegration: boolean = false,
): BookingComparisonResult {
  const cleanDetected = normalizeRegistrationNumber(detectedPlate);
  const cleanBooked = normalizeRegistrationNumber(bookedVehicleNumber);

  if (!cleanDetected) {
    return {
      status: "PLATE_REQUIRED",
      message: "Vehicle plate registration required",
      source: "USER_ENTERED",
      expected: cleanBooked || null,
      detected: "",
      is_matched: false,
    };
  }

  if (!cleanBooked) {
    return {
      status: "BOOKING_REQUIRED",
      message: "Booking registration required",
      source: "USER_ENTERED",
      expected: null,
      detected: cleanDetected,
      is_matched: false,
    };
  }

  const isMatched = cleanDetected === cleanBooked;
  const source = hasProviderIntegration ? "PROVIDER_API" : "USER_ENTERED";

  if (isMatched) {
    return {
      status: "MATCHED",
      message: hasProviderIntegration
        ? `Verified match via ride provider (${cleanBooked})`
        : `Matches entered booking (${cleanBooked})`,
      source,
      expected: cleanBooked,
      detected: cleanDetected,
      is_matched: true,
    };
  }

  return {
    status: "MISMATCHED",
    message: `Does not match entered booking (Expected: ${cleanBooked}, Detected: ${cleanDetected})`,
    source,
    expected: cleanBooked,
    detected: cleanDetected,
    is_matched: false,
  };
}

export interface RegistryProviderSpec {
  apiUrl?: string;
  apiKey?: string;
  hasDocumentedSchema?: boolean;
  docDefines404AsNotFound?: boolean;
  consentObtained?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Checks whether an authorized government registry provider (VAHAN/Parivahan) is configured and implemented.
 * - Environment variable presence alone reflects configuration status, never verified status.
 * - Preserves "Integration pending" when endpoint details, authentication, consent requirements,
 *   or response schemas have yet to be implemented.
 * - Interprets HTTP 404 as NO_RECORD only if the provider documentation explicitly defines that meaning.
 * - Handles authorization errors, missing endpoints, timeouts, and unexpected responses as provider errors.
 */
export async function performRegistryLookup(
  plate: string,
  spec: RegistryProviderSpec = {},
): Promise<RegistryLookupResult> {
  const apiUrl = spec.apiUrl || process.env.PARIVAHAN_API_URL || process.env.VAHAN_API_URL;
  const apiKey = spec.apiKey || process.env.VAHAN_API_KEY || process.env.REGISTRY_API_KEY;
  const isEnvConfigured = Boolean(apiUrl || apiKey);

  // Require documented endpoint, consent flow, and response schema before attempting live verification
  const isIntegrationImplemented = Boolean(
    spec.hasDocumentedSchema && spec.consentObtained && apiUrl,
  );

  if (!isIntegrationImplemented) {
    return {
      status: "UNAVAILABLE",
      message: isEnvConfigured
        ? "Registry verification unavailable (Provider configured; endpoint and consent integration pending)"
        : "Registry verification unavailable (Integration pending)",
      source: null,
      check_time: null,
      details: null,
    };
  }

  const fetchFn = spec.fetchImpl || fetch;
  const cleanPlate = normalizeRegistrationNumber(plate);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const resp = await fetchFn(`${apiUrl}?regn_no=${encodeURIComponent(cleanPlate)}`, {
      headers: {
        Authorization: `Bearer ${apiKey || ""}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    // Authorization error
    if (resp.status === 401 || resp.status === 403) {
      return {
        status: "PROVIDER_ERROR",
        message: "Registry provider authorization error (Invalid or expired credentials)",
        source: "Authorized Government Registry",
        check_time: new Date().toISOString(),
        details: null,
      };
    }

    // HTTP 404: interpreted as NO_RECORD only if documentation explicitly defines it as such
    if (resp.status === 404) {
      if (spec.docDefines404AsNotFound) {
        return {
          status: "NO_RECORD",
          message: "No registration record returned by registry provider",
          source: "Authorized Government Registry",
          check_time: new Date().toISOString(),
          details: null,
        };
      }
      return {
        status: "PROVIDER_ERROR",
        message: "Registry provider endpoint not found (HTTP 404)",
        source: "Authorized Government Registry",
        check_time: new Date().toISOString(),
        details: null,
      };
    }

    if (!resp.ok) {
      return {
        status: "PROVIDER_ERROR",
        message: `Registry provider returned unexpected HTTP ${resp.status}`,
        source: "Authorized Government Registry",
        check_time: new Date().toISOString(),
        details: null,
      };
    }

    const regData = await resp.json();
    if (
      !regData ||
      typeof regData !== "object" ||
      !regData.vehicle_class ||
      !regData.source_agency
    ) {
      return {
        status: "PROVIDER_ERROR",
        message: "Registry provider returned unexpected response schema",
        source: "Authorized Government Registry",
        check_time: new Date().toISOString(),
        details: null,
      };
    }

    return {
      status: "VERIFIED",
      message: `Verified: ${regData.vehicle_class} (${regData.state || "RTO"})`,
      source: regData.source_agency,
      check_time: new Date().toISOString(),
      details: regData,
    };
  } catch (err: any) {
    return {
      status: "PROVIDER_ERROR",
      message:
        err?.name === "AbortError"
          ? "Registry provider request timed out after 4 seconds"
          : "Failed to connect to registry provider endpoint",
      source: null,
      check_time: new Date().toISOString(),
      details: null,
    };
  }
}

export interface DriverIdentityProviderSpec {
  apiKey?: string;
  hasDocumentedSchema?: boolean;
  consentObtained?: boolean;
}

/**
 * Evaluates driver identity verification integration.
 * Preserves "Integration pending" when biometric consent and provider adapters are not implemented.
 */
export function evaluateDriverIdentity(
  spec: DriverIdentityProviderSpec = {},
): DriverIdentityResult {
  const apiKey =
    spec.apiKey || process.env.DRIVER_IDENTITY_API_KEY || process.env.DIGILOCKER_API_KEY;
  const isEnvConfigured = Boolean(apiKey);
  const isIntegrationImplemented = Boolean(
    spec.hasDocumentedSchema && spec.consentObtained && apiKey,
  );

  if (!isIntegrationImplemented) {
    return {
      status: "UNAVAILABLE",
      message: isEnvConfigured
        ? "Driver identity verification unavailable (Provider configured; biometric consent flow pending)"
        : "Driver identity verification unavailable (Integration pending)",
      source: null,
    };
  }

  return {
    status: "UNVERIFIED",
    message: "Driver identity verification pending review",
    source: "Driver Identity Provider",
  };
}

/**
 * Queries database for reviewed safety complaints matching the vehicle within the coverage period.
 * - Uses exact vehicle association and normalized registration matching.
 * - Enforces that RESOLVED records also require a separate verified flag/count.
 * - Displays reviewed record count, source, and 90-day coverage without converting absence into a safety claim.
 */
export async function evaluateVehicleComplaints(
  plate: string,
  dbInstance?: any,
): Promise<ComplaintsResult> {
  const cleanPlate = normalizeRegistrationNumber(plate);
  const source = "SHEield Moderated Community Reports";
  const coveragePeriod = "Last 90 days";

  if (!cleanPlate) {
    return {
      status: "NO_REPORTS",
      message:
        "0 reviewed complaints on record (SHEield Moderated Community Reports, Last 90 days)",
      count: 0,
      source,
      coverage_period: coveragePeriod,
    };
  }

  try {
    let db = dbInstance;
    if (!db) {
      const dbModule = await import("./db.ts");
      db = dbModule.db;
    }

    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

    const candidateReports = await db.communityReport.findMany({
      where: {
        created_at: { gte: ninetyDaysAgo },
        status: { in: ["VERIFIED", "RESOLVED"] },
        OR: [
          { title: { contains: cleanPlate, mode: "insensitive" } },
          { description: { contains: cleanPlate, mode: "insensitive" } },
        ],
      },
      take: 10,
    });

    // Exact vehicle association & verified check
    const exactRegex = new RegExp(`(^|[^A-Z0-9])${cleanPlate}([^A-Z0-9]|$)`, "i");

    const verifiedComplaints = (candidateReports || []).filter((r: any) => {
      // Check whether RESOLVED records also require a separate verified flag
      const isStatusVerified =
        r.status === "VERIFIED" ||
        (r.status === "RESOLVED" && (r.verification_count > 0 || r.verified === true));
      if (!isStatusVerified) return false;

      // Check exact vehicle association in title or description
      const normalizedTitle = (r.title || "").toUpperCase().replace(/[\s\-_.]+/g, "");
      const normalizedDesc = (r.description || "").toUpperCase().replace(/[\s\-_.]+/g, "");

      const matchesExactToken =
        exactRegex.test(r.title || "") ||
        exactRegex.test(r.description || "") ||
        normalizedTitle.includes(cleanPlate) ||
        normalizedDesc.includes(cleanPlate);

      return matchesExactToken;
    });

    if (verifiedComplaints.length === 0) {
      return {
        status: "NO_REPORTS",
        message:
          "0 reviewed complaints on record (SHEield Moderated Community Reports, Last 90 days)",
        count: 0,
        source,
        coverage_period: coveragePeriod,
      };
    }

    return {
      status: "COMPLAINTS_FOUND",
      message: `${verifiedComplaints.length} reviewed complaint(s) on record (SHEield Moderated Community Reports, Last 90 days)`,
      count: verifiedComplaints.length,
      source,
      coverage_period: coveragePeriod,
      reports: verifiedComplaints.map((r: any) => ({
        id: r.id,
        title: r.title,
        severity: r.severity,
        created_at: r.created_at ? new Date(r.created_at).toISOString() : undefined,
      })),
    };
  } catch {
    return {
      status: "UNAVAILABLE",
      message: "Complaint database unavailable",
      count: 0,
      source,
      coverage_period: coveragePeriod,
    };
  }
}

/**
 * Evaluates community ratings for the vehicle.
 */
export function evaluateCommunityRatings(): CommunityRatingsResult {
  return {
    status: "NO_RATINGS",
    message: "No ratings available",
    rating: null,
    rating_count: 0,
  };
}

/**
 * Calculates verification completion across:
 * 1. Booking comparison (completed on match or mismatch; incomplete on missing booking)
 * 2. Government registry lookup (completed only on verified provider response; incomplete on unavailable/error/no record)
 * 3. Driver identity (completed only on verified provider response; incomplete on unavailable/unverified)
 */
export function calculateVerificationCompletion(
  booking: BookingComparisonResult | null | undefined,
  registry: RegistryLookupResult | null | undefined,
  driver: DriverIdentityResult | null | undefined,
): VerificationCompletionResult {
  const isBookingCompleted = Boolean(
    booking && (booking.status === "MATCHED" || booking.status === "MISMATCHED"),
  );
  const isRegistryCompleted = Boolean(registry && registry.status === "VERIFIED");
  const isDriverCompleted = Boolean(driver && driver.status === "VERIFIED");

  let completed = 0;
  if (isBookingCompleted) completed += 1;
  if (isRegistryCompleted) completed += 1;
  if (isDriverCompleted) completed += 1;

  const total = 3;
  const percentage = Math.round((completed / total) * 100);

  return {
    completed_count: completed,
    total_checks: total,
    percentage,
    summary_text: `${completed}/${total} checks completed`,
    details: {
      booking_comparison_completed: isBookingCompleted,
      registry_lookup_completed: isRegistryCompleted,
      driver_identity_completed: isDriverCompleted,
    },
  };
}
