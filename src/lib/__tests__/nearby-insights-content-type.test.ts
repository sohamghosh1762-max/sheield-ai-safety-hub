import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNearbyInsightsErrorResponse,
  jsonResponse,
  parseSafeJsonResponse,
} from "../safe-json-response.ts";
import { fetchOverpassCorridorInsights } from "../overpass-corridor.server.ts";

test("jsonResponse and buildNearbyInsightsErrorResponse always emit application/json; charset=utf-8", async () => {
  const okRes = jsonResponse({ success: true, results: [] }, 200);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("content-type"), "application/json; charset=utf-8");

  const errRes = buildNearbyInsightsErrorResponse({
    message: "Provider offline",
    unavailableSources: ["overpass"],
    status: 503,
  });
  assert.equal(errRes.status, 503);
  assert.equal(errRes.headers.get("content-type"), "application/json; charset=utf-8");
  const body = (await errRes.clone().json()) as { success: boolean; error: { code: string } };
  assert.equal(body.success, false);
  assert.equal(body.error.code, "NEARBY_INTELLIGENCE_UNAVAILABLE");
  const parsed = await parseSafeJsonResponse(errRes, "NearbyInsights");
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.errorCode, "HTTP_ERROR");
    assert.equal(parsed.status, 503);
  }
});

test("parseSafeJsonResponse handles valid, empty, missing Content-Type, HTML, text, and malformed JSON", async () => {
  // 1. Valid JSON
  const valid = await parseSafeJsonResponse<{ ok: boolean }>(
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
  );
  assert.equal(valid.ok, true);

  // 2. Empty body
  const emptyBody = await parseSafeJsonResponse(
    new Response("", { status: 200, headers: { "Content-Type": "application/json" } }),
  );
  assert.equal(emptyBody.ok, false);
  if (!emptyBody.ok) assert.equal(emptyBody.errorCode, "EMPTY_RESPONSE_BODY");

  // 3. Missing Content-Type header (reproduces TanStack invariant scenario safely)
  const missingCt = await parseSafeJsonResponse(new Response('{"ok":true}', { status: 200 }));
  assert.equal(missingCt.ok, false);
  if (!missingCt.ok) {
    assert.ok(
      missingCt.errorCode === "MISSING_CONTENT_TYPE" ||
        missingCt.errorCode === "UNEXPECTED_CONTENT_TYPE",
    );
  }

  // 4. HTML error response with 200 OK (proxy/fallback page)
  const html200 = await parseSafeJsonResponse(
    new Response("<!doctype html><html><body>Error</body></html>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }),
  );
  assert.equal(html200.ok, false);
  if (!html200.ok) assert.equal(html200.errorCode, "UNEXPECTED_CONTENT_TYPE");

  // 5. Plain-text 200 response
  const text200 = await parseSafeJsonResponse(
    new Response("OK", { status: 200, headers: { "Content-Type": "text/plain" } }),
  );
  assert.equal(text200.ok, false);
  if (!text200.ok) assert.equal(text200.errorCode, "UNEXPECTED_CONTENT_TYPE");

  // 6. Malformed JSON
  const malformed = await parseSafeJsonResponse(
    new Response("{bad json", { status: 200, headers: { "Content-Type": "application/json" } }),
  );
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.errorCode, "MALFORMED_JSON");
});

test("parseSafeJsonResponse handles HTTP 400, 401, 403, 429, and 500 cleanly", async () => {
  for (const status of [400, 401, 403, 429, 500]) {
    const res = await parseSafeJsonResponse(
      new Response("<html>Error</html>", {
        status,
        headers: { "Content-Type": "text/html" },
      }),
      "TestProvider",
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errorCode, "HTTP_ERROR");
      assert.equal(res.status, status);
    }
  }
});

test("fetchOverpassCorridorInsights handles HTML, 429 rate-limit, and timeout without throwing", async () => {
  const htmlFetch: typeof fetch = async () =>
    new Response("<html><body>Overpass Busy</body></html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
  const resHtml = await fetchOverpassCorridorInsights({
    centerLat: 22.6584,
    centerLng: 88.3845,
    radiusKm: 3,
    routeGeometry: [[88.3845, 22.6584], [88.481, 22.722]],
    routeId: "belgharia-barasat-html",
    customFetcher: htmlFetch,
  });
  assert.equal(resHtml.status, "unavailable");

  const rateLimitFetch: typeof fetch = async () =>
    new Response("Too Many Requests", { status: 429, headers: { "Content-Type": "text/plain" } });
  const res429 = await fetchOverpassCorridorInsights({
    centerLat: 22.6584,
    centerLng: 88.3845,
    radiusKm: 3,
    routeGeometry: [[88.3845, 22.6584], [88.481, 22.722]],
    routeId: "belgharia-barasat-429",
    customFetcher: rateLimitFetch,
  });
  assert.equal(res429.status, "unavailable");

  const timeoutFetch: typeof fetch = async () => {
    throw new DOMException("The operation was aborted", "AbortError");
  };
  const resTimeout = await fetchOverpassCorridorInsights({
    centerLat: 22.6584,
    centerLng: 88.3845,
    radiusKm: 3,
    routeGeometry: [[88.3845, 22.6584], [88.481, 22.722]],
    routeId: "belgharia-barasat-timeout",
    customFetcher: timeoutFetch,
  });
  assert.equal(resTimeout.status, "unavailable");
});
