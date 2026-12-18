import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { prisma } from "./db.ts";
import { ADMIN_COOKIE_NAME, COOKIE_NAME, verifyAdminJWT, verifyJWT } from "./auth.server.ts";
import { resolvePythonExecutable, getServerEnv } from "./env.server.ts";
import { generateRouteExplanation, type RouteExplainContext } from "./openrouter.server.ts";
import { routeQueryInputSchema } from "./safety-intelligence-types.ts";

export interface XgboostModelStatus {
  model_available: boolean;
  status: string;
  model_version: string | null;
  last_trained_at: string | null;
  supported_feature_schema: string;
  feature_columns: string[];
  metrics: Record<string, any> | null;
  message: string;
}

async function runPythonCliWithStdin(
  scriptRelPath: string,
  args: string[],
  stdinJson?: unknown,
): Promise<any> {
  const path = await import("node:path");
  const { spawn } = await import("node:child_process");
  const rootDir = process.cwd();
  const scriptPath = path.join(rootDir, scriptRelPath);
  const pythonBin = resolvePythonExecutable();
  const timeoutMs = getServerEnv().ML_SUBPROCESS_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [scriptPath, ...args], {
      cwd: rootDir,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Python ML subprocess timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf-8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const trimmed = stdout.trim();
      if (!trimmed) {
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Python ML process exited with code ${code}`));
          return;
        }
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(trimmed));
      } catch {
        reject(new Error(stderr.trim() || `Invalid JSON from Python ML CLI: ${trimmed.slice(0, 200)}`));
      }
    });

    if (stdinJson !== undefined) {
      child.stdin.write(JSON.stringify(stdinJson));
    }
    child.stdin.end();
  });
}

async function requireAdminSession(): Promise<{ adminId: string }> {
  const adminToken = getCookie(ADMIN_COOKIE_NAME);
  if (!adminToken) {
    throw new Error("Forbidden: Administrator session required.");
  }
  const payload = await verifyAdminJWT(adminToken);
  if (!payload || !payload.userId) {
    throw new Error("Forbidden: Invalid administrator session.");
  }
  return { adminId: payload.userId };
}

async function getOptionalUserId(): Promise<string | null> {
  const token = getCookie(COOKIE_NAME);
  if (!token) return null;
  const payload = await verifyJWT(token);
  return payload?.userId && payload.userId !== "demo-admin-id" ? payload.userId : null;
}

export async function executeGetXgboostModelStatus(): Promise<XgboostModelStatus> {
  try {
    return (await runPythonCliWithStdin("ml/scripts/predict_route.py", ["--status"])) as XgboostModelStatus;
  } catch {
    return {
      model_available: false,
      status: "AWAITING_DATASET",
      model_version: null,
      last_trained_at: null,
      supported_feature_schema: "v1.0.0",
      feature_columns: [],
      metrics: null,
      message:
        "Machine-learning predictions are currently unavailable. Route information is based on available incident records and contextual indicators.",
    };
  }
}

export const getXgboostModelStatus = createServerFn({ method: "GET" }).handler(async () => {
  return executeGetXgboostModelStatus();
});

export const getEligibleSafetyIncidents = createServerFn({ method: "GET" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        category: z.string().optional(),
        minLat: z.number().min(-90).max(90).optional(),
        maxLat: z.number().min(-90).max(90).optional(),
        minLng: z.number().min(-180).max(180).optional(),
        maxLng: z.number().min(-180).max(180).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .optional()
      .parse(payload || {});
  })
  .handler(async ({ data }) => {
    const filters = data || {};
    const where: any = {
      verification_status: "VERIFIED",
      latitude: { not: null },
      longitude: { not: null },
    };
    if (filters.category) where.crime_category = filters.category.toUpperCase();
    if (filters.minLat !== undefined && filters.maxLat !== undefined) {
      where.latitude = { gte: filters.minLat, lte: filters.maxLat };
    }
    if (filters.minLng !== undefined && filters.maxLng !== undefined) {
      where.longitude = { gte: filters.minLng, lte: filters.maxLng };
    }

    const rows = await prisma.safetyIncident.findMany({
      where,
      orderBy: { incident_date: "desc" },
      take: filters.limit || 100,
      select: {
        id: true,
        crime_category: true,
        crime_subcategory: true,
        severity: true,
        latitude: true,
        longitude: true,
        locality: true,
        city: true,
        district: true,
        state: true,
        location_precision: true,
        verification_status: true,
        source_name: true,
        incident_date: true,
      },
    });
    return rows;
  });

export const analyzeRouteSafetyWithXgboost = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return routeQueryInputSchema
      .extend({
        corridorMeters: z.number().min(100).max(3000).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { planSaferRouteWithContext } = await import("./safety-routing.ts");
    const routeRes = await planSaferRouteWithContext({
      from: data.from,
      to: data.to,
      travelMode: data.travelMode,
      fromCoords: data.fromCoords,
      toCoords: data.toCoords,
    });

    const modelStatus = await executeGetXgboostModelStatus();
    const corridorMeters = data.corridorMeters || 500;

    // Fetch verified SafetyIncident records for XGBoost route-segment analysis
    let dbIncidents: any[] = [];
    try {
      dbIncidents = await prisma.safetyIncident.findMany({
        where: {
          verification_status: "VERIFIED",
          latitude: { not: null },
          longitude: { not: null },
        },
        orderBy: { incident_date: "desc" },
        take: 300,
        select: {
          id: true,
          crime_category: true,
          severity: true,
          latitude: true,
          longitude: true,
          location_precision: true,
          verification_status: true,
          source_name: true,
          incident_date: true,
          locality: true,
        },
      });
    } catch {
      dbIncidents = [];
    }

    const pythonIncidents = dbIncidents.map((inc) => ({
      id: inc.id,
      crime_category: inc.crime_category,
      severity: inc.severity,
      latitude: inc.latitude,
      longitude: inc.longitude,
      location_precision: inc.location_precision,
      verification_status: inc.verification_status,
      incident_date: inc.incident_date.toISOString(),
    }));

    const enrichedRoutes = await Promise.all(
      (routeRes.routes || []).map(async (route: any) => {
        const coords = Array.isArray(route.geometry) ? route.geometry : [];
        let xgbAnalysis: any = null;
        if (coords.length >= 2) {
          try {
            xgbAnalysis = await runPythonCliWithStdin("ml/scripts/predict_route.py", [], {
              coords,
              incidents: pythonIncidents,
              corridor_meters: corridorMeters,
              weather_severity: 0.0,
              traffic_congestion: 0.0,
              support_facilities_count: 0,
            });
          } catch {
            xgbAnalysis = null;
          }
        }
        return {
          ...route,
          xgboostAnalysis: xgbAnalysis,
        };
      }),
    );

    // Transparent alternative recommendation (only when evidence supports it)
    const primary = enrichedRoutes[0];
    let recommendation: string | undefined;
    if (enrichedRoutes.length > 1 && primary) {
      const primaryIncidents =
        (primary.matchedIncidents?.length || 0) + (primary.xgboostAnalysis?.matched_incident_count || 0);
      const betterAlt = enrichedRoutes.slice(1).find((alt: any) => {
        const altIncidents =
          (alt.matchedIncidents?.length || 0) + (alt.xgboostAnalysis?.matched_incident_count || 0);
        return altIncidents < primaryIncidents;
      });
      if (betterAlt) {
        recommendation =
          "Based on currently available verified records and route conditions, this alternative has fewer observed risk indicators.";
      }
    }

    const notifications: Array<{
      title: string;
      message: string;
      sourceInfo?: string;
      incidentDate?: string;
    }> = [];

    if (primary && Array.isArray(primary.matchedIncidents) && primary.matchedIncidents.length > 0) {
      const firstInc = primary.matchedIncidents[0];
      notifications.push({
        title: "Safety Notice",
        message:
          "Safety Notice: A reported incident has been recorded near your selected route. Review the incident details and available alternative routes.",
        sourceInfo: firstInc.sourceName || "Verified Safety Record",
        incidentDate: firstInc.incidentDateLabel || undefined,
      });
    }
    if (recommendation) {
      notifications.push({
        title: "Alternative Route Available",
        message:
          "Alternative Route Available: Another available route has fewer observed incident indicators. Review its travel time and route details.",
      });
    }

    const userId = await getOptionalUserId();
    try {
      await prisma.routeAnalysis.create({
        data: {
          user_id: userId,
          origin_label: data.from,
          destination_label: data.to,
          route_count: enrichedRoutes.length,
          model_version: modelStatus.model_version,
          data_coverage:
            pythonIncidents.length > 0 ? "VERIFIED_INCIDENTS_AVAILABLE" : "INSUFFICIENT_INCIDENT_DATA",
          summary_json: { recommendation, routeCount: enrichedRoutes.length } as any,
        },
      });
    } catch {
      // Non-blocking audit log
    }

    return {
      ...routeRes,
      routes: enrichedRoutes,
      modelStatus,
      recommendation,
      notifications,
    };
  });

export const explainRouteAnalysis = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        origin: z.string().min(1),
        destination: z.string().min(1),
        modelAvailable: z.boolean(),
        modelVersion: z.string().nullable(),
        recommendation: z.string().optional(),
        question: z.string().max(400).optional(),
        routes: z.array(
          z.object({
            name: z.string(),
            distanceKm: z.number(),
            durationMinutes: z.number(),
            matchedIncidentCount: z.number(),
            riskStatus: z.string(),
            dataCoverage: z.string(),
          }),
        ),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const ctx: RouteExplainContext = {
      origin: data.origin,
      destination: data.destination,
      modelAvailable: data.modelAvailable,
      modelVersion: data.modelVersion,
      recommendation: data.recommendation,
      routes: data.routes,
    };
    return generateRouteExplanation(ctx, data.question);
  });

export const trainXgboostModelAdmin = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        datasetPath: z.string().optional(),
        sourceName: z.string().optional(),
        promote: z.boolean().optional(),
      })
      .optional()
      .parse(payload || {});
  })
  .handler(async ({ data }) => {
    await requireAdminSession();
    const args: string[] = [];
    if (data?.datasetPath) args.push("--dataset", data.datasetPath);
    if (data?.sourceName) args.push("--source", data.sourceName);
    if (data?.promote) args.push("--promote");
    return runPythonCliWithStdin("ml/scripts/train_model.py", args);
  });

export const previewAndImportSafetyDataset = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        sourceName: z.string().min(2),
        fileFormat: z.enum(["CSV", "JSON"]),
        records: z.array(z.record(z.any())).min(1).max(5000),
        approveImport: z.boolean().default(false),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { adminId } = await requireAdminSession();

    const seen = new Set<string>();
    let duplicateRows = 0;
    let rejectedRows = 0;
    const validRows: Array<{
      original_record_id: string | null;
      crime_category: string;
      crime_subcategory: string | null;
      severity: string;
      latitude: number | null;
      longitude: number | null;
      district: string | null;
      city: string | null;
      state: string | null;
      locality: string | null;
      location_precision: string;
      verification_status: string;
      incident_date: Date;
    }> = [];

    for (const r of data.records) {
      const cat = String(r.crime_category || r.category || "").trim().toUpperCase();
      const dateStr = String(r.incident_date || r.date || "").trim();
      const parsedDate = new Date(dateStr);
      if (!cat || !dateStr || Number.isNaN(parsedDate.getTime())) {
        rejectedRows++;
        continue;
      }

      const lat = r.latitude !== undefined && r.latitude !== "" ? Number(r.latitude) : null;
      const lng = r.longitude !== undefined && r.longitude !== "" ? Number(r.longitude) : null;
      if (
        (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
        (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))
      ) {
        rejectedRows++;
        continue;
      }

      const dedupKey = String(r.original_record_id || `${cat}|${dateStr}|${lat}|${lng}`);
      if (seen.has(dedupKey)) {
        duplicateRows++;
        continue;
      }
      seen.add(dedupKey);

      validRows.push({
        original_record_id: r.original_record_id ? String(r.original_record_id) : null,
        crime_category: cat,
        crime_subcategory: r.crime_subcategory ? String(r.crime_subcategory) : null,
        severity: String(r.severity || "MODERATE").toUpperCase(),
        latitude: lat,
        longitude: lng,
        district: r.district ? String(r.district) : null,
        city: r.city ? String(r.city) : null,
        state: r.state ? String(r.state) : null,
        locality: r.locality ? String(r.locality) : null,
        location_precision: String(r.location_precision || "UNKNOWN").toUpperCase(),
        verification_status: String(r.verification_status || "UNVERIFIED").toUpperCase(),
        incident_date: parsedDate,
      });
    }

    const importRecord = await prisma.datasetImport.create({
      data: {
        source_name: data.sourceName,
        file_format: data.fileFormat,
        total_rows: data.records.length,
        valid_rows: validRows.length,
        duplicate_rows: duplicateRows,
        rejected_rows: rejectedRows,
        status: data.approveImport ? "IMPORTED" : "PENDING_REVIEW",
        approved_by_id: data.approveImport ? adminId : null,
        approved_at: data.approveImport ? new Date() : null,
      },
    });

    if (data.approveImport && validRows.length > 0) {
      await prisma.safetyIncident.createMany({
        data: validRows.map((v) => ({
          ...v,
          dataset_import_id: importRecord.id,
          source_name: data.sourceName,
        })),
      });
    }

    return {
      importId: importRecord.id,
      status: importRecord.status,
      totalRows: data.records.length,
      validRows: validRows.length,
      duplicateRows,
      rejectedRows,
      preview: validRows.slice(0, 10),
    };
  });
