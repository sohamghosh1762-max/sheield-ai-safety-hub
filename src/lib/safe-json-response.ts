/**
 * Safe JSON Response & Client/Provider Response Adapter
 *
 * Prevents uncaught "expected content-type header to be set" or JSON SyntaxErrors
 * when backend endpoints or external providers return HTML, plain-text, empty,
 * rate-limited, or malformed responses.
 */

export interface SafeParseSuccess<T> {
  ok: true;
  status: number;
  contentType: string;
  data: T;
}

export interface SafeParseFailure {
  ok: false;
  status: number;
  contentType: string | null;
  errorCode:
    | "HTTP_ERROR"
    | "MISSING_CONTENT_TYPE"
    | "UNEXPECTED_CONTENT_TYPE"
    | "EMPTY_RESPONSE_BODY"
    | "MALFORMED_JSON"
    | "NETWORK_OR_TIMEOUT";
  message: string;
  providerStatus?: number;
}

export type SafeParseResult<T> = SafeParseSuccess<T> | SafeParseFailure;

/**
 * Creates a standard JSON Response with explicit Content-Type: application/json; charset=utf-8.
 */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Safely validates HTTP status, Content-Type header, non-empty body, and JSON syntax
 * before returning parsed data. Never throws on HTML/text/empty/malformed responses.
 */
export async function parseSafeJsonResponse<T>(
  response: Response,
  contextLabel = "API",
): Promise<SafeParseResult<T>> {
  const status = response.status;
  const contentType = response.headers.get("content-type");

  if (!response.ok) {
    let snippet = "";
    try {
      const raw = await response.text();
      snippet = raw.slice(0, 120).replace(/\s+/g, " ").trim();
    } catch {
      // ignore body read failure
    }
    const isRateLimit = status === 429;
    return {
      ok: false,
      status,
      contentType,
      errorCode: "HTTP_ERROR",
      providerStatus: status,
      message: isRateLimit
        ? `${contextLabel} rate limited (HTTP 429).`
        : `${contextLabel} returned HTTP ${status}${snippet && !snippet.startsWith("<") ? `: ${snippet}` : "."}`,
    };
  }

  if (!contentType || contentType.trim() === "") {
    return {
      ok: false,
      status,
      contentType: null,
      errorCode: "MISSING_CONTENT_TYPE",
      message: `${contextLabel} response is missing the Content-Type header.`,
    };
  }

  const lowerCt = contentType.toLowerCase();
  if (!lowerCt.includes("application/json") && !lowerCt.includes("+json")) {
    return {
      ok: false,
      status,
      contentType,
      errorCode: "UNEXPECTED_CONTENT_TYPE",
      message: `${contextLabel} returned unexpected Content-Type "${contentType}" instead of JSON.`,
    };
  }

  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    return {
      ok: false,
      status,
      contentType,
      errorCode: "NETWORK_OR_TIMEOUT",
      message: `Failed to read ${contextLabel} response body.`,
    };
  }

  if (!rawText || rawText.trim() === "") {
    return {
      ok: false,
      status,
      contentType,
      errorCode: "EMPTY_RESPONSE_BODY",
      message: `${contextLabel} returned an empty JSON response body.`,
    };
  }

  try {
    const parsed = JSON.parse(rawText) as T;
    return {
      ok: true,
      status,
      contentType,
      data: parsed,
    };
  } catch {
    return {
      ok: false,
      status,
      contentType,
      errorCode: "MALFORMED_JSON",
      message: `${contextLabel} returned malformed JSON.`,
    };
  }
}

export function buildNearbyInsightsErrorResponse(params: {
  code?: string;
  message: string;
  unavailableSources?: string[];
  status?: number;
}): Response {
  return jsonResponse(
    {
      success: false,
      error: {
        code: params.code || "NEARBY_INTELLIGENCE_UNAVAILABLE",
        message: params.message,
      },
      results: [],
      dataCoverage: {
        available: false,
        sources: [],
        unavailableSources: params.unavailableSources || ["nearby_intelligence"],
      },
    },
    params.status ?? 503,
  );
}
