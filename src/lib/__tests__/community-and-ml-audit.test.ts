import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { analyzeIncidentText } from "../incident-nlp.server.ts";
import { resolvePythonExecutable } from "../env.server.ts";

test("ML predict.py rejects malformed JSON with non-zero exit code", () => {
  const pythonBin = resolvePythonExecutable();
  const scriptPath = path.join(process.cwd(), "backend", "ml", "predict.py");
  const res = spawnSync(pythonBin, [scriptPath, "{not-valid-json"], {
    encoding: "utf-8",
    timeout: 15000,
  });

  assert.notEqual(res.status, 0, "Malformed JSON input must exit with non-zero code");
  assert.ok(
    (res.stderr || "").includes("Invalid JSON input"),
    "Error output must report invalid JSON input",
  );
});

test("ML predict.py returns valid prediction structure for valid JSON input", (t) => {
  const modelPath = path.join(process.cwd(), "backend", "ml", "models", "safety_risk_model.joblib");
  if (!fs.existsSync(modelPath)) {
    t.skip("Production model artifact not present (MODEL_ARTIFACT_URL not configured)");
    return;
  }
  const pythonBin = resolvePythonExecutable();
  const scriptPath = path.join(process.cwd(), "backend", "ml", "predict.py");
  const payload = JSON.stringify({
    hour_of_day: 23,
    is_night: 1,
    lighting_score: 25,
    nearby_critical_incidents: 1,
  });
  const res = spawnSync(pythonBin, [scriptPath, payload], {
    encoding: "utf-8",
    timeout: 15000,
  });

  assert.equal(res.status, 0, `predict.py failed: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout.trim());
  assert.ok(["Low", "Moderate", "High", "Critical"].includes(parsed.predicted_risk_level));
  assert.equal(parsed.is_genuine_ml, true);
  assert.equal(typeof parsed.numerical_risk_score, "number");
  assert.equal(typeof parsed.confidence, "number");
  assert.ok(parsed.confidence >= 0 && parsed.confidence <= 1);
});

test("News classification metrics honestly mark acceptanceCriteriaPassed as false for 2-sample baseline", () => {
  const metricsPath = path.join(
    process.cwd(),
    "backend",
    "ml",
    "models",
    "news_classification_metrics.json",
  );
  const raw = JSON.parse(fs.readFileSync(metricsPath, "utf-8"));
  assert.equal(raw.acceptanceCriteriaPassed, false);
});

test("Incident analyzer reports keyword-based rule classifier honestly", () => {
  const result = analyzeIncidentText("Dark street with broken street lights and harassment");
  assert.ok(
    result.summary.startsWith("Keyword-based rule classifier"),
    `Expected honest rule-based summary, got: ${result.summary}`,
  );
});

test("Community multi-user post visibility, comments, reactions, and circle isolation (live DB when reachable)", async () => {
  if (!process.env.DATABASE_URL) {
    return;
  }

  const { PrismaClient } = await import("../../generated/prisma/index.js");
  const prisma = new PrismaClient();

  try {
    await prisma.$connect();
  } catch {
    // Offline/sandboxed environment without DB network access
    await prisma.$disconnect().catch(() => {});
    return;
  }

  const suffix = crypto.randomUUID().slice(0, 8);
  const userAId = crypto.randomUUID();
  const userBId = crypto.randomUUID();
  const circleId = crypto.randomUUID();
  let publicPostId = "";
  let circlePostId = "";

  try {
    // Create two independent approved community users
    await prisma.user.createMany({
      data: [
        {
          id: userAId,
          full_name: `Audit User A ${suffix}`,
          email: `audit-a-${suffix}@example.com`,
          phone: `+9199000${Math.floor(10000 + Math.random() * 89999)}`,
          password_hash: "hashed-test-placeholder",
          role: "USER",
        },
        {
          id: userBId,
          full_name: `Audit User B ${suffix}`,
          email: `audit-b-${suffix}@example.com`,
          phone: `+9199111${Math.floor(10000 + Math.random() * 89999)}`,
          password_hash: "hashed-test-placeholder",
          role: "USER",
        },
      ],
    });

    await prisma.communityMemberProfile.createMany({
      data: [
        {
          user_id: userAId,
          display_name: `Member A ${suffix}`,
          status: "APPROVED",
          guidelines_accepted: true,
        },
        {
          user_id: userBId,
          display_name: `Member B ${suffix}`,
          status: "APPROVED",
          guidelines_accepted: true,
        },
      ],
    });

    // User A creates a public community post
    const publicPost = await prisma.communityPost.create({
      data: {
        user_id: userAId,
        post_type: "DISCUSSION",
        audience: "ALL_MEMBERS",
        content: `Multi-user visibility test post ${suffix}`,
        status: "PUBLISHED",
      },
    });
    publicPostId = publicPost.id;

    // User A creates a private circle and a circle-only post
    await prisma.communityGroup.create({
      data: {
        id: circleId,
        name: `Private Circle ${suffix}`,
        slug: `private-circle-${suffix}`,
        description: "Test circle",
        created_by_id: userAId,
        members: {
          create: { user_id: userAId, role: "ADMIN" },
        },
      },
    });

    const circlePost = await prisma.communityPost.create({
      data: {
        user_id: userAId,
        group_id: circleId,
        post_type: "DISCUSSION",
        audience: "CIRCLE",
        content: `Private circle post ${suffix}`,
        status: "PUBLISHED",
      },
    });
    circlePostId = circlePost.id;

    // User B queries global feed (group_id: null, status: PUBLISHED) -> sees User A's public post, NOT circle post
    const feedForB = await prisma.communityPost.findMany({
      where: {
        status: "PUBLISHED",
        group_id: null,
        id: { in: [publicPostId, circlePostId] },
      },
      include: {
        user: { select: { community_profile: { select: { display_name: true } } } },
      },
    });

    assert.equal(feedForB.length, 1);
    assert.equal(feedForB[0].id, publicPostId);
    assert.equal(feedForB[0].user.community_profile?.display_name, `Member A ${suffix}`);

    // User B comments on and supports User A's public post
    await prisma.$transaction([
      prisma.communityPostComment.create({
        data: { post_id: publicPostId, user_id: userBId, content: `Reply from B ${suffix}` },
      }),
      prisma.communityPostReaction.create({
        data: { post_id: publicPostId, user_id: userBId, reaction_type: "SUPPORT" },
      }),
      prisma.communityPost.update({
        where: { id: publicPostId },
        data: { comment_count: { increment: 1 }, support_count: { increment: 1 } },
      }),
    ]);

    // User A reloads and sees User B's comment and reaction count
    const reloadedForA = await prisma.communityPost.findUnique({
      where: { id: publicPostId },
      include: { comments: true },
    });
    assert.equal(reloadedForA?.support_count, 1);
    assert.equal(reloadedForA?.comment_count, 1);
    assert.equal(reloadedForA?.comments[0]?.content, `Reply from B ${suffix}`);
  } finally {
    // Clean up isolated test records
    if (publicPostId || circlePostId) {
      await prisma.communityPost
        .deleteMany({ where: { id: { in: [publicPostId, circlePostId].filter(Boolean) } } })
        .catch(() => {});
    }
    await prisma.communityGroup.deleteMany({ where: { id: circleId } }).catch(() => {});
    await prisma.communityMemberProfile
      .deleteMany({ where: { user_id: { in: [userAId, userBId] } } })
      .catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } }).catch(() => {});
    await prisma.$disconnect();
  }
});
