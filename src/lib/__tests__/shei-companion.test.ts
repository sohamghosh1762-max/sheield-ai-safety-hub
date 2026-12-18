import test from "node:test";
import assert from "node:assert/strict";
import {
  detectSheiSafetyIntent,
  buildContextualSafetyReply,
} from "../shei-companion.server.ts";

test("SHEI detects emergency and following intents accurately", () => {
  const following = detectSheiSafetyIntent("Someone is following me near the metro station.");
  assert.equal(following.intent, "FOLLOWING");
  assert.equal(following.riskLevel, "EMERGENCY");
  assert.equal(following.isEmergency, true);
  assert.ok(following.suggestedActions.includes("CALL_112"));
  assert.ok(following.suggestedActions.includes("SILENT_SOS"));

  const trapped = detectSheiSafetyIntent("I am trapped and need immediate help!");
  assert.equal(trapped.intent, "EMERGENCY");
  assert.equal(trapped.riskLevel, "EMERGENCY");
  assert.equal(trapped.isEmergency, true);
});

test("SHEI detects multilingual Hindi/Bengali distress triggers", () => {
  const hi = detectSheiSafetyIntent("Bachao koi peeche aa raha hai");
  assert.equal(hi.riskLevel, "EMERGENCY");
  assert.equal(hi.languageHint, "hi");

  const bn = detectSheiSafetyIntent("Amake sahajjo koro please");
  assert.equal(bn.riskLevel, "EMERGENCY");
  assert.equal(bn.languageHint, "bn");
});

test("SHEI detects harassment, safe route, and privacy intents", () => {
  const harassment = detectSheiSafetyIntent("I am experiencing harassment at the bus stop.");
  assert.equal(harassment.intent, "HARASSMENT");
  assert.equal(harassment.riskLevel, "ELEVATED");

  const route = detectSheiSafetyIntent("I need help finding a safe route home.");
  assert.equal(route.intent, "SAFE_ROUTE");
  assert.ok(route.suggestedActions.includes("SAFE_ROUTE"));

  const privacy = detectSheiSafetyIntent("I want to discuss something privately.");
  assert.equal(privacy.intent, "PRIVACY");
});

test("SHEI contextual replies avoid repetition and never claim unconfirmed SOS dispatch", () => {
  const firstIntent = detectSheiSafetyIntent("Someone is following me.");
  const firstReply = buildContextualSafetyReply({
    message: "Someone is following me.",
    intentResult: firstIntent,
    history: [],
    userName: "Soham Ghosh",
  });
  assert.ok(firstReply.includes("112"));
  assert.ok(!firstReply.toLowerCase().includes("contacts have been notified"));

  const followUpReply = buildContextualSafetyReply({
    message: "Yes I am still walking outside",
    intentResult: firstIntent,
    history: [
      { role: "user", content: "Someone is following me." },
      { role: "assistant", content: firstReply },
    ],
    userName: "Soham Ghosh",
  });
  assert.notEqual(followUpReply, firstReply);
});
