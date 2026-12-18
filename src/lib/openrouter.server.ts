/**
 * Optional OpenRouter Natural-Language Explanation Layer for Safety Intelligence.
 * Strictly server-side: never exposes OPENROUTER_API_KEY to the client.
 * Never invents crime records, scores, or route geometries; falls back deterministically.
 */

export interface RouteExplainContext {
  origin: string;
  destination: string;
  modelAvailable: boolean;
  modelVersion: string | null;
  routes: Array<{
    name: string;
    distanceKm: number;
    durationMinutes: number;
    matchedIncidentCount: number;
    riskStatus: string;
    dataCoverage: string;
  }>;
  recommendation?: string;
}

export function buildDeterministicRouteExplanation(ctx: RouteExplainContext): string {
  const routeLines = ctx.routes
    .map(
      (r) =>
        `• ${r.name}: ${r.distanceKm.toFixed(1)} km (${Math.round(r.durationMinutes)} min) — ${r.matchedIncidentCount} nearby verified incident(s), status: ${r.riskStatus} (${r.dataCoverage}).`,
    )
    .join("\n");

  const modelNote = ctx.modelAvailable
    ? `XGBoost route-risk model (${ctx.modelVersion}) evaluated segment features across these routes.`
    : "Machine-learning predictions are currently unavailable. Route information is based on available incident records and contextual indicators.";

  return [
    `Route Safety Summary (${ctx.origin} → ${ctx.destination}):`,
    routeLines,
    ctx.recommendation ? `\nRecommendation: ${ctx.recommendation}` : "",
    `\nModel Status: ${modelNote}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function generateRouteExplanation(
  ctx: RouteExplainContext,
  question?: string,
): Promise<{ explanation: string; provider: "openrouter" | "deterministic"; model?: string }> {
  const fallback = buildDeterministicRouteExplanation(ctx);
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    return { explanation: fallback, provider: "deterministic" };
  }

  const model = (process.env.OPENROUTER_MODEL || "openrouter/free").trim();
  const siteUrl = (process.env.OPENROUTER_SITE_URL || "http://localhost:8080").trim();
  const siteName = (process.env.OPENROUTER_SITE_NAME || "SHEield AI").trim();

  const systemPrompt = [
    "You are SHEield AI's Safety Intelligence explanation assistant.",
    "You MUST ONLY explain the structured route analysis JSON provided to you.",
    "Strict rules:",
    "- Do NOT invent crime records, incidents, coordinates, or risk scores.",
    "- Do NOT override XGBoost or backend risk statuses.",
    "- Do NOT describe any route as completely safe or predict that a crime will happen.",
    "- Keep the explanation calm, clear, and under 180 words.",
  ].join("\n");

  const userPrompt = JSON.stringify({
    question: question || "Explain the route safety comparison and differences clearly.",
    analysis: ctx,
  });

  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": siteUrl,
        "X-Title": siteName,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.3,
        max_tokens: 320,
      }),
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      return { explanation: fallback, provider: "deterministic" };
    }

    const data: any = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return { explanation: fallback, provider: "deterministic" };
    }
    return { explanation: content, provider: "openrouter", model };
  } catch {
    return { explanation: fallback, provider: "deterministic" };
  }
}
