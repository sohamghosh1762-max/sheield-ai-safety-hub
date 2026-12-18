import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "./db.ts";

export interface NcrbSummaryPayload {
  datasetSource: string;
  stateName: string;
  reportingYears: number[];
  totalRecords: number;
  validatedRecords: number;
  requiresReviewRecords: number;
  totalReportedCases: number;
  familyTotals: Array<{ family: string; totalCases: number; recordCount: number }>;
  districtComparison: Array<{
    district: string;
    womenCases: number;
    ipcCases: number;
    childrenCases: number;
    sllCases: number;
    missingPersons: number;
    totalCases: number;
  }>;
  topCategories: Array<{ category: string; totalCases: number }>;
  availableDistricts: string[];
  availableUnitTypes: string[];
  availableFamilies: string[];
  singleYearNote: string;
}

export function resolveNcrbUnitForLocation(locationName?: string): string | undefined {
  if (!locationName) return undefined;
  const lower = locationName.toLowerCase();
  if (lower.includes("salt lake") || lower.includes("bidhannagar") || lower.includes("new town")) {
    return "Bidhannagar PC";
  }
  if (lower.includes("barasat") || lower.includes("north 24")) return "North 24 Parganas";
  if (lower.includes("belgharia") || lower.includes("barrackpore")) return "Barrackpore PC";
  if (lower.includes("howrah")) return "Howrah";
  if (lower.includes("kolkata")) return "Kolkata";
  return undefined;
}

export function summarizeNcrbRows(
  rows: Array<{
    year: number;
    district_name_normalized: string;
    dataset_family: string;
    crime_category: string;
    measurement_type: string;
    count_value: number;
    data_status: string;
  }>,
): NcrbSummaryPayload {
  const yearsSet = new Set<number>();
  const districtsSet = new Set<string>();
  const familiesSet = new Set<string>();

  let validatedRecords = 0;
  let requiresReviewRecords = 0;
  let totalReportedCases = 0;

  const familyMap = new Map<string, { totalCases: number; recordCount: number }>();
  const districtMap = new Map<
    string,
    {
      district: string;
      womenCases: number;
      ipcCases: number;
      childrenCases: number;
      sllCases: number;
      missingPersons: number;
      totalCases: number;
    }
  >();
  const categoryMap = new Map<string, number>();

  for (const r of rows) {
    yearsSet.add(r.year);
    districtsSet.add(r.district_name_normalized);
    familiesSet.add(r.dataset_family);

    if (r.data_status === "VALIDATED") validatedRecords++;
    else if (r.data_status === "REQUIRES_REVIEW") requiresReviewRecords++;

    const fam = familyMap.get(r.dataset_family) || { totalCases: 0, recordCount: 0 };
    fam.recordCount++;

    const isCasesReported = r.measurement_type === "CASES_REPORTED" || r.dataset_family === "District-wise Missing Persons";
    if (isCasesReported) {
      totalReportedCases += r.count_value;
      fam.totalCases += r.count_value;

      const dist = districtMap.get(r.district_name_normalized) || {
        district: r.district_name_normalized,
        womenCases: 0,
        ipcCases: 0,
        childrenCases: 0,
        sllCases: 0,
        missingPersons: 0,
        totalCases: 0,
      };
      dist.totalCases += r.count_value;
      if (r.dataset_family === "District-wise Crime Against Women") dist.womenCases += r.count_value;
      else if (r.dataset_family === "District-wise IPC Crimes") dist.ipcCases += r.count_value;
      else if (r.dataset_family === "District-wise Crime Against Children") dist.childrenCases += r.count_value;
      else if (r.dataset_family === "District-wise SLL Crimes") dist.sllCases += r.count_value;
      else if (r.dataset_family === "District-wise Missing Persons") dist.missingPersons += r.count_value;
      districtMap.set(r.district_name_normalized, dist);

      categoryMap.set(r.crime_category, (categoryMap.get(r.crime_category) || 0) + r.count_value);
    }

    familyMap.set(r.dataset_family, fam);
  }

  const reportingYears = Array.from(yearsSet).sort((a, b) => a - b);
  return {
    datasetSource: "NCRB Crime in India (CII) 2024",
    stateName: "West Bengal",
    reportingYears,
    totalRecords: rows.length,
    validatedRecords,
    requiresReviewRecords,
    totalReportedCases,
    familyTotals: Array.from(familyMap.entries())
      .map(([family, v]) => ({ family, ...v }))
      .sort((a, b) => b.totalCases - a.totalCases),
    districtComparison: Array.from(districtMap.values())
      .sort((a, b) => b.totalCases - a.totalCases)
      .slice(0, 15),
    topCategories: Array.from(categoryMap.entries())
      .map(([category, totalCases]) => ({ category, totalCases }))
      .sort((a, b) => b.totalCases - a.totalCases)
      .slice(0, 10),
    availableDistricts: Array.from(districtsSet).sort(),
    availableUnitTypes: [],
    availableFamilies: Array.from(familiesSet).sort(),
    singleYearNote:
      reportingYears.length <= 1
        ? `Only reporting year ${reportingYears[0] || 2024} is loaded; multi-year YoY trend lines require additional NCRB years.`
        : `Historical data spans ${reportingYears[0]}–${reportingYears[reportingYears.length - 1]}.`,
  };
}

export async function executeGetNcrbHistoricalIntelligence(filters?: {
  district?: string;
  unitType?: string;
  family?: string;
  year?: number;
  dataStatus?: string;
}): Promise<NcrbSummaryPayload> {
  const where: any = {};
  if (filters?.district) where.district_name_normalized = filters.district;
  if (filters?.unitType) where.unit_type = filters.unitType;
  if (filters?.family) where.dataset_family = filters.family;
  if (filters?.year) where.year = filters.year;
  if (filters?.dataStatus && filters.dataStatus !== "ALL") where.data_status = filters.dataStatus;

  const [rows, allMeta] = await Promise.all([
    prisma.ncrbCrimeStatistic.findMany({
      where,
      select: {
        year: true,
        district_name_normalized: true,
        unit_type: true,
        dataset_family: true,
        crime_category: true,
        measurement_type: true,
        count_value: true,
        data_status: true,
      },
    }),
    prisma.ncrbCrimeStatistic.findMany({
      distinct: ["district_name_normalized", "unit_type", "dataset_family"],
      select: {
        district_name_normalized: true,
        unit_type: true,
        dataset_family: true,
      },
    }),
  ]);

  const summary = summarizeNcrbRows(rows);
  if (allMeta.length > 0) {
    summary.availableDistricts = Array.from(
      new Set(allMeta.map((m) => m.district_name_normalized)),
    ).sort();
    summary.availableUnitTypes = Array.from(new Set(allMeta.map((m) => m.unit_type))).sort();
    summary.availableFamilies = Array.from(new Set(allMeta.map((m) => m.dataset_family))).sort();
  }
  return summary;
}

export const getNcrbHistoricalIntelligence = createServerFn({ method: "GET" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        district: z.string().optional(),
        unitType: z.string().optional(),
        family: z.string().optional(),
        year: z.number().int().optional(),
        dataStatus: z.string().optional(),
      })
      .optional()
      .parse(payload || {});
  })
  .handler(async ({ data }) => {
    return executeGetNcrbHistoricalIntelligence(data);
  });
