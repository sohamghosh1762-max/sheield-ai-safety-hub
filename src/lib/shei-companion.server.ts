import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { verifyJWT, COOKIE_NAME } from "./auth.server.ts";
import { analyzeIncidentText } from "./incident-nlp.server.ts";
import { enforceRateLimit } from "./rate-limit.server.ts";
import { encryptField, decryptField } from "./crypto.server.ts";

export type SheiIntent =
  | "EMERGENCY"
  | "FOLLOWING"
  | "HARASSMENT"
  | "SAFE_ROUTE"
  | "PRIVACY"
  | "GENERAL";

export type SheiRiskLevel = "NORMAL" | "ELEVATED" | "EMERGENCY";

export type SheiSuggestedAction =
  | "SILENT_SOS"
  | "CALL_112"
  | "SAFE_ROUTE"
  | "EMERGENCY_CONTACTS"
  | "SAFETY_TIPS";

export interface SheiIntentDetection {
  intent: SheiIntent;
  riskLevel: SheiRiskLevel;
  isEmergency: boolean;
  suggestedActions: SheiSuggestedAction[];
  detectedSignals: string[];
  languageHint: "en" | "hi" | "bn";
}

const EMERGENCY_PHRASES = [
  "i am trapped",
  "trapped",
  "immediate help",
  "need help right now",
  "help me",
  "in danger",
  "being threatened",
  "threatened",
  "threatening me",
  "attacking",
  "attacked",
  "assault",
  "weapon",
  "knife",
  "gun",
  "sos",
  "emergency",
  "call police",
  "112",
  "bachao",
  "madad",
  "khatra",
  "sahajjo",
];

const FOLLOWING_PHRASES = [
  "following me",
  "someone is following",
  "being followed",
  "stalking",
  "stalked",
  "chasing me",
  "chased",
  "tailing me",
  "watching me",
  "picha kar",
  "peeche aa raha",
];

const HARASSMENT_PHRASES = [
  "harassing",
  "harassment",
  "harassed",
  "catcall",
  "groped",
  "molest",
  "touching me",
  "creepy",
  "verbal abuse",
  "eve teasing",
  "uncomfortable",
];

const SAFE_ROUTE_PHRASES = [
  "safe route",
  "safest route",
  "route home",
  "dark street",
  "poor lighting",
  "isolated road",
  "safe zone",
  "shelter",
  "cab",
  "commute",
  "travel",
  "walking home",
];

const PRIVACY_PHRASES = [
  "privately",
  "private",
  "confidential",
  "anonymous",
  "secret",
  "scared to tell",
];

/**
 * Pure intent & emergency-risk detector combining SHEield AI's incident NLP
 * with multilingual personal-safety triggers.
 */
export function detectSheiSafetyIntent(
  message: string,
  priorMessages: Array<{ role: string; content: string }> = [],
): SheiIntentDetection {
  const lower = message.toLowerCase().trim();
  const nlp = analyzeIncidentText(message);

  const hasEmergencyPhrase = EMERGENCY_PHRASES.some((p) => lower.includes(p));
  const hasFollowingPhrase = FOLLOWING_PHRASES.some((p) => lower.includes(p));
  const hasHarassmentPhrase = HARASSMENT_PHRASES.some((p) => lower.includes(p));
  const hasSafeRoutePhrase = SAFE_ROUTE_PHRASES.some((p) => lower.includes(p));
  const hasPrivacyPhrase = PRIVACY_PHRASES.some((p) => lower.includes(p));
  const feelsUnsafe =
    lower.includes("feel unsafe") ||
    lower.includes("not safe") ||
    lower.includes("scared") ||
    lower.includes("afraid");

  let languageHint: "en" | "hi" | "bn" = "en";
  if (/(bachao|madad|khatra|picha|peeche|surakshit)/.test(lower)) languageHint = "hi";
  else if (/(sahajjo|amake|bhoy|ekhoni)/.test(lower)) languageHint = "bn";

  const detectedSignals = Array.from(
    new Set([
      ...nlp.threatKeywordsDetected,
      ...(hasFollowingPhrase ? ["following"] : []),
      ...(hasEmergencyPhrase ? ["emergency_distress"] : []),
      ...(feelsUnsafe ? ["unsafe_feeling"] : []),
    ]),
  );

  // Check if prior turns were already elevated and user confirms danger
  const priorWasElevated = priorMessages.some((m) =>
    /(following|unsafe|threatened|trapped|emergency|harass)/i.test(m.content),
  );
  const confirmsDanger =
    priorWasElevated &&
    /^(yes|yeah|yep|still|he is|they are|alone|dark|now)\b/i.test(lower);

  if (
    nlp.requiresEmergencyEscalation ||
    nlp.suggestedSeverity === "CRITICAL" ||
    hasEmergencyPhrase ||
    hasFollowingPhrase ||
    confirmsDanger
  ) {
    const intent: SheiIntent = hasFollowingPhrase ? "FOLLOWING" : "EMERGENCY";
    return {
      intent,
      riskLevel: "EMERGENCY",
      isEmergency: true,
      suggestedActions: ["CALL_112", "SILENT_SOS", "EMERGENCY_CONTACTS", "SAFE_ROUTE"],
      detectedSignals,
      languageHint,
    };
  }

  if (feelsUnsafe || hasHarassmentPhrase || nlp.suggestedSeverity === "HIGH" || nlp.suggestedSeverity === "MODERATE") {
    return {
      intent: hasHarassmentPhrase ? "HARASSMENT" : "GENERAL",
      riskLevel: "ELEVATED",
      isEmergency: false,
      suggestedActions: ["SILENT_SOS", "EMERGENCY_CONTACTS", "SAFE_ROUTE", "CALL_112"],
      detectedSignals,
      languageHint,
    };
  }

  if (hasSafeRoutePhrase) {
    return {
      intent: "SAFE_ROUTE",
      riskLevel: "NORMAL",
      isEmergency: false,
      suggestedActions: ["SAFE_ROUTE", "SAFETY_TIPS"],
      detectedSignals,
      languageHint,
    };
  }

  if (hasPrivacyPhrase) {
    return {
      intent: "PRIVACY",
      riskLevel: "NORMAL",
      isEmergency: false,
      suggestedActions: ["SAFETY_TIPS", "EMERGENCY_CONTACTS"],
      detectedSignals,
      languageHint,
    };
  }

  return {
    intent: "GENERAL",
    riskLevel: "NORMAL",
    isEmergency: false,
    suggestedActions: ["SAFETY_TIPS", "SAFE_ROUTE"],
    detectedSignals,
    languageHint,
  };
}

/**
 * Generates a context-aware, empathetic safety response using SHEield AI's
 * safety intelligence rules and conversation history.
 */
export function buildContextualSafetyReply(params: {
  message: string;
  intentResult: SheiIntentDetection;
  history: Array<{ role: string; content: string }>;
  userName?: string;
  locationLabel?: string;
}): string {
  const { message, intentResult, history, userName, locationLabel } = params;
  const firstName = userName ? userName.trim().split(/\s+/)[0] : "";
  const greeting = firstName ? `${firstName}, ` : "";
  const priorAssistantCount = history.filter((m) => m.role === "assistant").length;
  const locNote = locationLabel ? ` near ${locationLabel}` : "";

  if (intentResult.intent === "FOLLOWING") {
    if (priorAssistantCount > 0) {
      return (
        `${greeting}stay focused on getting to a populated, well-lit place${locNote} right away—do not head straight home if you suspect someone is still behind you.\n\n` +
        `Next steps:\n` +
        `• Step into an open shop, café, metro station, or security desk and stay near staff or families.\n` +
        `• Keep your phone ready: tap **Call 112** for immediate police assistance, or use **Silent SOS** below if you want to alert your registered emergency contacts discreetly.\n\n` +
        `Are you inside a safe, well-lit building right now, or are you still walking?`
      );
    }
    return (
      `${greeting}your safety comes first right now. If someone is following you${locNote}:\n\n` +
      `1. **Move toward light and people immediately** — enter a busy shop, pharmacy, metro/bus station, or manned security gate. Avoid going straight to an empty home.\n` +
      `2. **Do not confront them alone.** Cross the street or change direction only toward a crowded area.\n` +
      `3. **Get help ready:** You can **Call 112** (India Emergency) or press **Silent SOS** below to notify your registered emergency contacts (nothing is sent until you confirm).\n\n` +
      `Are you currently in immediate danger, and is there an open store or crowd nearby?`
    );
  }

  if (intentResult.intent === "EMERGENCY") {
    const hiNote =
      intentResult.languageHint === "hi"
        ? "मैं आपके साथ हूँ — कृपया तुरंत सुरक्षित और भीड़-भाड़ वाली जगह पर जाएँ। "
        : intentResult.languageHint === "bn"
          ? "আমি আপনার সাথে আছি — অনুগ্রহ করে এখনই নিরাপদ ও আলোকিত জায়গায় যান। "
          : "";

    return (
      `${hiNote}${greeting}if you are in immediate danger${locNote}, please prioritize physical safety right now:\n\n` +
      `• **Call 112** immediately for Police / Emergency response in India.\n` +
      `• **Use Silent SOS** below if you need to discreetly alert your registered emergency contacts with your situation (you will confirm before it dispatches).\n` +
      `• **Move to safety:** Put distance between yourself and any threat, stay in a lit public space or lockable room, and keep your phone accessible.\n\n` +
      `Are you in a physically safe spot right now, or do you need immediate emergency assistance?`
    );
  }

  if (intentResult.intent === "HARASSMENT") {
    return (
      `${greeting}I'm sorry you're dealing with harassment. You deserve to feel safe and respected.\n\n` +
      `• **If this is happening right now:** Move toward bystanders, transit staff, or a well-lit shop, and keep **112** or **Silent SOS** ready if the person won't back off.\n` +
      `• **If it happened recently or online:** Save screenshots, timestamps, vehicle/location details, and witness names while they are fresh.\n` +
      `• **Support:** You can also reach the National Commission for Women helpline (**7827-170-170**) or Women Helpline (**181** / **112**) in India.\n\n` +
      `Is this happening around you right now, or would you like help documenting what happened?`
    );
  }

  if (intentResult.intent === "SAFE_ROUTE") {
    return (
      `${greeting}I can help you plan a safer commute${locNote}.\n\n` +
      `• Open **Safe Route Planner** using the button below to compare routes by lighting, safety score, and nearby verified safe zones.\n` +
      `• Prefer main arterial roads, metro/bus corridors, and active commercial streets over shortcuts.\n` +
      `• Share your live trip via **Journey Guardian** or keep your **Emergency Contacts** updated before you start.\n\n` +
      `Where are you travelling from and to, and are you walking, taking a cab, or using public transit?`
    );
  }

  if (intentResult.intent === "PRIVACY") {
    return (
      `You're in a private, authenticated space${firstName ? `, ${firstName}` : ""}. Your conversations with SHEI are scoped strictly to your account, and you can delete any conversation at any time from the sidebar.\n\n` +
      `For your privacy, please avoid sharing passwords or financial details here. Whenever you're ready, share what's on your mind—whether it's an uncomfortable situation, travel concern, or someone's behaviour—and we'll take it one step at a time.`
    );
  }

  if (intentResult.riskLevel === "ELEVATED") {
    return (
      `${greeting}thank you for telling me you feel unsafe${locNote}. Trust your instincts.\n\n` +
      `• **Pause in a safe, well-lit spot** near other people or staff rather than walking into an isolated stretch.\n` +
      `• **Let someone know:** Call a trusted contact or keep **Silent SOS** / **112** one tap away.\n\n` +
      `What is happening around you right now? Tell me if someone is nearby, if you're commuting, or if you need a safe route.`
    );
  }

  // General conversational follow-up
  const lower = message.toLowerCase();
  if (lower.includes("thank") || lower.includes("okay") || lower.includes("got it")) {
    return `I'm glad to help${firstName ? `, ${firstName}` : ""}. I'm right here if anything changes or if you want to check a route, review safety tips, or talk through another concern.`;
  }

  return (
    `${greeting}I'm listening. Tell me a bit more about what's happening—for example, whether this involves a current commute, an uncomfortable person, or something you'd like to plan ahead for.\n\n` +
    `You can also use the quick tools below anytime to open **Safe Route**, review **Emergency Contacts**, or trigger **Silent SOS** if you ever need urgent help.`
  );
}

async function callConfiguredAiProvider(params: {
  message: string;
  history: Array<{ role: string; content: string }>;
  intentResult: SheiIntentDetection;
  userName?: string;
  locationLabel?: string;
}): Promise<{ reply: string; provider: string } | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!geminiKey && !openaiKey) {
    return null;
  }

  const systemPrompt = [
    "You are SHEI, the empathetic, calm, and practical AI Safety Companion for SHEield AI (focused on women's personal safety in India).",
    "Guidelines:",
    "- Be concise, warm, actionable, and never repetitive.",
    "- If the user faces following, harassment, threats, or immediate danger, prioritize immediate physical safety steps, ask if they are in immediate danger, and mention India Emergency 112 and the in-app Silent SOS / Safe Route / Emergency Contacts tools.",
    "- NEVER claim emergency contacts were notified or SOS was triggered (the user must explicitly authorize SOS).",
    "- NEVER ask for passwords, OTPs, or financial details.",
    "- Support English, Hindi, or Bengali if the user writes in those languages.",
    params.userName ? `User first name: ${params.userName.split(/\s+/)[0]}` : "",
    params.locationLabel ? `Approximate active area: ${params.locationLabel}` : "",
    `Detected intent: ${params.intentResult.intent} (risk: ${params.intentResult.riskLevel})`,
  ]
    .filter(Boolean)
    .join("\n");

  const recentHistory = params.history.slice(-10);

  if (geminiKey) {
    try {
      const contents = [
        ...recentHistory.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
        { role: "user", parts: [{ text: params.message }] },
      ];

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: { temperature: 0.4, maxOutputTokens: 450 },
          }),
          signal: AbortSignal.timeout(9000),
        },
      );
      if (res.ok) {
        const data: any = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return { reply: text, provider: "gemini" };
      }
    } catch {
      // Fall through to OpenAI or Safety NLP
    }
  }

  if (openaiKey) {
    try {
      const messages = [
        { role: "system", content: systemPrompt },
        ...recentHistory.map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: m.content,
        })),
        { role: "user", content: params.message },
      ];

      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages,
          temperature: 0.4,
          max_tokens: 450,
        }),
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const data: any = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { reply: text, provider: "openai" };
      }
    } catch {
      // Fall back to Safety NLP
    }
  }

  return null;
}

async function requireAuthenticatedUser() {
  const token = getCookie(COOKIE_NAME);
  if (!token) throw new Error("Unauthorized: Please log in to chat with SHEI.");
  const payload = await verifyJWT(token);
  if (!payload || !payload.userId || payload.userId === "demo-admin-id") {
    throw new Error("Unauthorized: Invalid session.");
  }

  const { db } = await import("./db.ts");
  const user = await db.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, full_name: true, is_suspended: true },
  });
  if (!user || user.is_suspended) {
    throw new Error("Unauthorized: Account unavailable.");
  }
  return { db, user };
}

export const getSheiServiceStatus = createServerFn({ method: "GET" }).handler(async () => {
  await requireAuthenticatedUser();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  const externalLlmConfigured = hasGemini || hasOpenAi;
  const provider = hasGemini
    ? "Gemini AI + Safety NLP"
    : hasOpenAi
      ? "OpenAI + Safety NLP"
      : "SHEield Safety NLP";

  return {
    online: true,
    aiMode: externalLlmConfigured ? ("llm" as const) : ("safety_nlp" as const),
    externalLlmConfigured,
    provider,
  };
});

export const listSheiConversations = createServerFn({ method: "GET" }).handler(async () => {
  const { db, user } = await requireAuthenticatedUser();
  if (!(db as any).sheiConversation) {
    return [];
  }
  const rows = await db.sheiConversation.findMany({
    where: { user_id: user.id },
    orderBy: { updated_at: "desc" },
    take: 25,
    include: {
      messages: {
        orderBy: { created_at: "desc" },
        take: 1,
        select: { content: true, created_at: true },
      },
      _count: { select: { messages: true } },
    },
  });

  return rows.map((c) => {
    const rawPreview = c.messages[0]?.content || "";
    const decryptedPreview = decryptField(rawPreview) || "";
    return {
      id: c.id,
      title: c.title,
      riskLevel: c.risk_level as SheiRiskLevel,
      updatedAt: c.updated_at.toISOString(),
      createdAt: c.created_at.toISOString(),
      messageCount: c._count.messages,
      lastMessagePreview: decryptedPreview.slice(0, 90),
    };
  });
});

export const getSheiConversation = createServerFn({ method: "GET" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z.object({ conversationId: z.string().uuid() }).parse(payload);
  })
  .handler(async ({ data }) => {
    const { db, user } = await requireAuthenticatedUser();
    const conv = await db.sheiConversation.findFirst({
      where: { id: data.conversationId, user_id: user.id },
      include: {
        messages: {
          orderBy: { created_at: "asc" },
          take: 100,
        },
      },
    });
    if (!conv) {
      throw new Error("Conversation not found.");
    }
    return {
      id: conv.id,
      title: conv.title,
      riskLevel: conv.risk_level as SheiRiskLevel,
      updatedAt: conv.updated_at.toISOString(),
      messages: conv.messages.map((m) => ({
        id: m.id,
        role: m.role as "user" | "assistant",
        content: decryptField(m.content) || "",
        intent: m.intent as SheiIntent | null,
        riskLevel: m.risk_level as SheiRiskLevel,
        aiProvider: m.ai_provider,
        suggestedActions: Array.isArray(m.suggested_actions)
          ? (m.suggested_actions as SheiSuggestedAction[])
          : [],
        createdAt: m.created_at.toISOString(),
      })),
    };
  });

export const deleteSheiConversation = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z.object({ conversationId: z.string().uuid() }).parse(payload);
  })
  .handler(async ({ data }) => {
    const { db, user } = await requireAuthenticatedUser();
    const deleted = await db.sheiConversation.deleteMany({
      where: { id: data.conversationId, user_id: user.id },
    });
    if (deleted.count === 0) {
      throw new Error("Conversation not found.");
    }
    return { deleted: true, conversationId: data.conversationId };
  });

export const sendSheiMessage = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        message: z.string().trim().min(1, "Please enter a message.").max(2000),
        conversationId: z.string().uuid().optional(),
        locationLabel: z.string().trim().max(120).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { db, user } = await requireAuthenticatedUser();

    enforceRateLimit(user.id, {
      windowMs: 60_000,
      maxRequests: 25,
      keyPrefix: "shei_chat",
    });

    const conversationId = data.conversationId;
    let priorMessages: Array<{ role: string; content: string }> = [];

    if (conversationId) {
      const existing = await db.sheiConversation.findFirst({
        where: { id: conversationId, user_id: user.id },
        include: {
          messages: {
            orderBy: { created_at: "asc" },
            take: 20,
            select: { role: true, content: true },
          },
        },
      });
      if (!existing) {
        throw new Error("Conversation not found.");
      }
      priorMessages = existing.messages.map((m) => ({
        role: m.role,
        content: decryptField(m.content) || "",
      }));
    }

    const intentResult = detectSheiSafetyIntent(data.message, priorMessages);

    const llmResult = await callConfiguredAiProvider({
      message: data.message,
      history: priorMessages,
      intentResult,
      userName: user.full_name,
      locationLabel: data.locationLabel,
    });

    const replyText =
      llmResult?.reply ||
      buildContextualSafetyReply({
        message: data.message,
        intentResult,
        history: priorMessages,
        userName: user.full_name,
        locationLabel: data.locationLabel,
      });

    const aiProvider = llmResult?.provider || "sheield-safety-nlp";
    const derivedTitle =
      data.message.length > 48 ? `${data.message.slice(0, 45).trim()}...` : data.message;

    const saved = await db.$transaction(async (tx) => {
      let convId = conversationId;
      let convTitle = derivedTitle;

      if (!convId) {
        const created = await tx.sheiConversation.create({
          data: {
            user_id: user.id,
            title: derivedTitle,
            risk_level: intentResult.riskLevel,
          },
        });
        convId = created.id;
        convTitle = created.title;
      } else {
        const updated = await tx.sheiConversation.update({
          where: { id: convId },
          data: {
            risk_level: intentResult.riskLevel,
            updated_at: new Date(),
          },
        });
        convTitle = updated.title;
      }

      const userMsg = await tx.sheiMessage.create({
        data: {
          conversation_id: convId,
          role: "user",
          content: encryptField(data.message) || data.message,
          intent: intentResult.intent,
          risk_level: intentResult.riskLevel,
        },
      });

      const assistantMsg = await tx.sheiMessage.create({
        data: {
          conversation_id: convId,
          role: "assistant",
          content: encryptField(replyText) || replyText,
          intent: intentResult.intent,
          risk_level: intentResult.riskLevel,
          ai_provider: aiProvider,
          suggested_actions: intentResult.suggestedActions,
        },
      });

      return { convId, convTitle, userMsg, assistantMsg };
    });

    return {
      conversationId: saved.convId,
      title: saved.convTitle,
      riskLevel: intentResult.riskLevel,
      isEmergency: intentResult.isEmergency,
      userMessage: {
        id: saved.userMsg.id,
        role: "user" as const,
        content: data.message,
        intent: saved.userMsg.intent as SheiIntent | null,
        riskLevel: saved.userMsg.risk_level as SheiRiskLevel,
        aiProvider: null,
        suggestedActions: [] as SheiSuggestedAction[],
        createdAt: saved.userMsg.created_at.toISOString(),
      },
      assistantMessage: {
        id: saved.assistantMsg.id,
        role: "assistant" as const,
        content: replyText,
        intent: saved.assistantMsg.intent as SheiIntent | null,
        riskLevel: saved.assistantMsg.risk_level as SheiRiskLevel,
        aiProvider: saved.assistantMsg.ai_provider,
        suggestedActions: intentResult.suggestedActions,
        createdAt: saved.assistantMsg.created_at.toISOString(),
      },
    };
  });
