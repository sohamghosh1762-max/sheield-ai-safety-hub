import { z } from "zod";

export interface RawNCRBRecord {
  state_ut: string;
  district_city: string;
  geographic_level: "METROPOLITAN" | "DISTRICT" | "STATE";
  year: number;
  violent_crime_count: number;
  crimes_against_women: number;
  kidnapping_abduction: number;
  population_benchmark: number;
  rate_per_lakh: number;
  safety_index_baseline: number;
  source_attribution: string;
}

export const rawNCRBMetropolitanBenchmark: RawNCRBRecord[] = [
  {
    state_ut: "West Bengal",
    district_city: "Kolkata",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 2142,
    crimes_against_women: 1783,
    kidnapping_abduction: 612,
    population_benchmark: 44.97,
    rate_per_lakh: 86.5,
    safety_index_baseline: 78.4,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Table 1.1 & Table 3A.1 - Ministry of Home Affairs",
  },
  {
    state_ut: "West Bengal",
    district_city: "North 24 Parganas",
    geographic_level: "DISTRICT",
    year: 2022,
    violent_crime_count: 4820,
    crimes_against_women: 3610,
    kidnapping_abduction: 1280,
    population_benchmark: 100.09,
    rate_per_lakh: 97.2,
    safety_index_baseline: 74.2,
    source_attribution:
      "NCRB Crime in India (CII) 2022 District Profiles - Ministry of Home Affairs",
  },
  {
    state_ut: "West Bengal",
    district_city: "West Bengal",
    geographic_level: "STATE",
    year: 2022,
    violent_crime_count: 34120,
    crimes_against_women: 34738,
    kidnapping_abduction: 7850,
    population_benchmark: 912.76,
    rate_per_lakh: 204.3,
    safety_index_baseline: 72.8,
    source_attribution:
      "NCRB Crime in India (CII) 2022 State Compendium - Ministry of Home Affairs",
  },
  {
    state_ut: "Delhi",
    district_city: "Delhi",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 11016,
    crimes_against_women: 14247,
    kidnapping_abduction: 5585,
    population_benchmark: 163.15,
    rate_per_lakh: 1444.7,
    safety_index_baseline: 56.5,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Metropolitan Chapters - Ministry of Home Affairs",
  },
  {
    state_ut: "Maharashtra",
    district_city: "Mumbai",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 6825,
    crimes_against_women: 6176,
    kidnapping_abduction: 2740,
    population_benchmark: 183.94,
    rate_per_lakh: 376.3,
    safety_index_baseline: 72.1,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Metropolitan Chapters - Ministry of Home Affairs",
  },
  {
    state_ut: "Karnataka",
    district_city: "Bengaluru",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 4210,
    crimes_against_women: 3924,
    kidnapping_abduction: 1050,
    population_benchmark: 84.43,
    rate_per_lakh: 412.5,
    safety_index_baseline: 75.6,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Metropolitan Chapters - Ministry of Home Affairs",
  },
  {
    state_ut: "Tamil Nadu",
    district_city: "Chennai",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 2840,
    crimes_against_women: 782,
    kidnapping_abduction: 210,
    population_benchmark: 86.53,
    rate_per_lakh: 498.2,
    safety_index_baseline: 81.3,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Metropolitan Chapters - Ministry of Home Affairs",
  },
  {
    state_ut: "Telangana",
    district_city: "Hyderabad",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 2980,
    crimes_against_women: 2978,
    kidnapping_abduction: 820,
    population_benchmark: 68.09,
    rate_per_lakh: 420.1,
    safety_index_baseline: 76.9,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Metropolitan Chapters - Ministry of Home Affairs",
  },
  {
    state_ut: "Maharashtra",
    district_city: "Pune",
    geographic_level: "METROPOLITAN",
    year: 2022,
    violent_crime_count: 2410,
    crimes_against_women: 1820,
    kidnapping_abduction: 640,
    population_benchmark: 50.49,
    rate_per_lakh: 345.8,
    safety_index_baseline: 77.2,
    source_attribution:
      "NCRB Crime in India (CII) 2022 Metropolitan Chapters - Ministry of Home Affairs",
  },
];

// Validation schema for raw historical crime data
const historicalRecordSchema = z.object({
  state_ut: z.string().min(1),
  district_city: z.string().min(1),
  geographic_level: z.enum(["METROPOLITAN", "DISTRICT", "STATE"]),
  year: z.number().int().min(2010).max(2030),
  violent_crime_count: z.number().int().nonnegative().default(0),
  crimes_against_women: z.number().int().nonnegative().default(0),
  kidnapping_abduction: z.number().int().nonnegative().default(0),
  population_benchmark: z.number().positive().nullable().optional(),
  rate_per_lakh: z.number().nonnegative().nullable().optional(),
  safety_index_baseline: z.number().min(0).max(100).default(75.0),
  source_attribution: z.string().min(5),
});

export type ValidatedHistoricalCrimeRecord = z.infer<typeof historicalRecordSchema>;

export interface HistoricalCrimeContextResult {
  availability: "available" | "unavailable";
  geographicLevel: "METROPOLITAN" | "DISTRICT" | "STATE" | null;
  matchedEntity: string | null;
  stateUt: string | null;
  reportingYear: number | null;
  baselineScore: number | null; // 0-100
  violentCrimeCount: number | null;
  crimesAgainstWomenCount: number | null;
  ratePerLakh: number | null;
  sourceAttribution: string | null;
  explanation: string;
  limitations: string[];
}

export interface IngestionStatistics {
  totalRawRecords: number;
  validRecords: number;
  invalidRecords: number;
  uniqueJurisdictions: number;
  yearRange: [number, number];
  ingestedTimestamp: string;
}

/**
 * Validates and normalizes raw historical crime source records.
 */
export function preprocessHistoricalCrimeData(rawRecords: unknown[]): {
  valid: ValidatedHistoricalCrimeRecord[];
  invalid: Array<{ index: number; error: string }>;
  stats: IngestionStatistics;
} {
  const valid: ValidatedHistoricalCrimeRecord[] = [];
  const invalid: Array<{ index: number; error: string }> = [];
  const jurisdictions = new Set<string>();
  let minYear = 9999;
  let maxYear = 0;

  for (let i = 0; i < rawRecords.length; i++) {
    const item = rawRecords[i];
    const parsed = historicalRecordSchema.safeParse(item);
    if (parsed.success) {
      const rec = parsed.data;
      valid.push(rec);
      jurisdictions.add(`${rec.district_city}::${rec.geographic_level}`);
      if (rec.year < minYear) minYear = rec.year;
      if (rec.year > maxYear) maxYear = rec.year;
    } else {
      invalid.push({ index: i, error: parsed.error.message });
    }
  }

  const stats: IngestionStatistics = {
    totalRawRecords: rawRecords.length,
    validRecords: valid.length,
    invalidRecords: invalid.length,
    uniqueJurisdictions: jurisdictions.size,
    yearRange: [minYear === 9999 ? 2022 : minYear, maxYear === 0 ? 2022 : maxYear],
    ingestedTimestamp: new Date().toISOString(),
  };

  return { valid, invalid, stats };
}

/**
 * Ensures historical records are ingested into PostgreSQL database.
 */
export async function seedHistoricalCrimeRecords(): Promise<IngestionStatistics> {
  const { db } = await import("./db.ts");
  const { valid, stats } = preprocessHistoricalCrimeData(rawNCRBMetropolitanBenchmark);

  for (const record of valid) {
    await db.historicalCrimeRecord.upsert({
      where: {
        district_city_year_geographic_level: {
          district_city: record.district_city,
          year: record.year,
          geographic_level: record.geographic_level,
        },
      },
      update: {
        state_ut: record.state_ut,
        violent_crime_count: record.violent_crime_count,
        crimes_against_women: record.crimes_against_women,
        kidnapping_abduction: record.kidnapping_abduction,
        population_benchmark: record.population_benchmark ?? null,
        rate_per_lakh: record.rate_per_lakh ?? null,
        safety_index_baseline: record.safety_index_baseline,
        source_attribution: record.source_attribution,
      },
      create: {
        state_ut: record.state_ut,
        district_city: record.district_city,
        geographic_level: record.geographic_level,
        year: record.year,
        violent_crime_count: record.violent_crime_count,
        crimes_against_women: record.crimes_against_women,
        kidnapping_abduction: record.kidnapping_abduction,
        population_benchmark: record.population_benchmark ?? null,
        rate_per_lakh: record.rate_per_lakh ?? null,
        safety_index_baseline: record.safety_index_baseline,
        source_attribution: record.source_attribution,
      },
    });
  }

  return stats;
}

export interface HistoricalCrimeQueryParams {
  locationName?: string;
  lat?: number | null;
  lng?: number | null;
  district?: string | null;
  city?: string | null;
  subdivision?: string | null;
  locality?: string | null;
  state?: string | null;
}

/**
 * Match a location name or coordinates to a historical crime database record.
 */
export async function getHistoricalCrimeContext(
  params: HistoricalCrimeQueryParams,
): Promise<HistoricalCrimeContextResult> {
  const { db } = await import("./db.ts");

  // Ensure database has historical records seeded with error resilience
  try {
    const recordCount = await db.historicalCrimeRecord.count();
    if (recordCount === 0) {
      try {
        await seedHistoricalCrimeRecords();
      } catch (seedErr) {
        console.warn("Notice: Auto-seeding historical records encountered error:", seedErr);
      }
    }
  } catch (countErr) {
    console.warn("Notice: Historical crime record count check fallback:", countErr);
  }

  const queryText = (params.locationName || "").toLowerCase();
  const inputDistrict = (params.district || "").toLowerCase().trim();
  const inputCity = (params.city || "").toLowerCase().trim();
  const inputLocality = (params.locality || "").toLowerCase().trim();
  const inputSubdivision = (params.subdivision || "").toLowerCase().trim();
  const inputState = (params.state || "").toLowerCase().trim();

  let targetEntity: string | null = null;
  let targetLevel: "METROPOLITAN" | "DISTRICT" | "STATE" = "METROPOLITAN";
  let matchingBasis = "";

  // 1. Structured Administrative District Check (Highest Priority)
  if (
    inputDistrict.includes("north 24 parganas") ||
    inputDistrict.includes("north twenty four parganas")
  ) {
    targetEntity = "North 24 Parganas";
    targetLevel = "DISTRICT";
    matchingBasis = "Administrative District Metadata (North 24 Parganas)";
  } else if (inputDistrict === "kolkata" || inputCity === "kolkata municipal corporation") {
    targetEntity = "Kolkata";
    targetLevel = "METROPOLITAN";
    matchingBasis = "Administrative District Metadata (Kolkata Metropolitan)";
  } else if (
    inputDistrict.includes("south 24 parganas") ||
    inputDistrict === "howrah" ||
    inputDistrict === "hooghly" ||
    inputDistrict === "darjeeling" ||
    inputDistrict === "nadia" ||
    inputDistrict.includes("bardhaman") ||
    inputDistrict.includes("medinipur") ||
    inputDistrict.includes("dinajpur") ||
    inputDistrict === "malda" ||
    inputDistrict === "murshidabad" ||
    inputDistrict === "birbhum" ||
    inputDistrict === "bankura" ||
    inputDistrict === "purulia" ||
    inputDistrict === "jalpaiguri" ||
    inputDistrict === "alipurduar" ||
    inputDistrict === "cooch behar" ||
    inputDistrict === "kalimpong" ||
    inputDistrict === "jhargram"
  ) {
    targetEntity = "West Bengal";
    targetLevel = "STATE";
    matchingBasis = `Broader Regional Context: West Bengal state aggregate (District "${params.district}" unindexed in local NCRB tables)`;
  }

  // 2. Verified Locality & Municipality Matching (Prioritize Specific over Generic Postal Suffix)
  if (!targetEntity) {
    const NORTH_24_PARGANAS_LOCALITIES = [
      "belgharia",
      "barasat",
      "kamarhati",
      "barrackpore",
      "bidhannagar",
      "salt lake",
      "sector v",
      "new town",
      "madhyamgram",
      "habra",
      "naihati",
      "titagarh",
      "panihati",
      "khardaha",
      "dum dum",
      "rajarhat",
      "basirhat",
      "bongaon",
      "kankinara",
      "bhatpara",
      "sodepur",
      "agarpara",
      "ghola",
      "birati",
    ];

    const isNorth24ParganasLocality = NORTH_24_PARGANAS_LOCALITIES.some(
      (loc) =>
        queryText.includes(loc) ||
        inputLocality.includes(loc) ||
        inputSubdivision.includes(loc) ||
        inputCity.includes(loc),
    );

    if (isNorth24ParganasLocality) {
      targetEntity = "North 24 Parganas";
      targetLevel = "DISTRICT";
      matchingBasis = "Verified locality administrative mapping to North 24 Parganas district";
    }
  }

  // 3. Kolkata Municipal Core Locality Matching
  if (!targetEntity) {
    const KOLKATA_CORE_LOCALITIES = [
      "park street",
      "alipore",
      "ballygunge",
      "esplanade",
      "shyambazar",
      "bhowanipore",
      "bhowanipur",
      "jadavpur",
      "behala",
      "tollygunge",
      "gariahat",
      "kalighat",
      "dhakuria",
      "sealdah",
      "howrah bridge",
      "college street",
      "maidan",
      "dalhousie",
      "bowbazar",
      "entally",
      "burrabazar",
      "babu ghat",
      "princep ghat",
      "new market",
    ];

    const isKolkataCore = KOLKATA_CORE_LOCALITIES.some(
      (loc) => queryText.includes(loc) || inputLocality.includes(loc),
    );

    if (isKolkataCore) {
      targetEntity = "Kolkata";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Verified core locality mapping to Kolkata Municipal Corporation";
    }
  }

  // 4. Other National Metropolitan Cities
  if (!targetEntity) {
    if (
      queryText.includes("delhi") ||
      queryText.includes("connaught") ||
      queryText.includes("ncr")
    ) {
      targetEntity = "Delhi";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Metropolitan Area Match (Delhi)";
    } else if (
      queryText.includes("mumbai") ||
      queryText.includes("bandra") ||
      queryText.includes("andheri")
    ) {
      targetEntity = "Mumbai";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Metropolitan Area Match (Mumbai)";
    } else if (
      queryText.includes("bengaluru") ||
      queryText.includes("bangalore") ||
      queryText.includes("koramangala")
    ) {
      targetEntity = "Bengaluru";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Metropolitan Area Match (Bengaluru)";
    } else if (queryText.includes("chennai")) {
      targetEntity = "Chennai";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Metropolitan Area Match (Chennai)";
    } else if (queryText.includes("hyderabad")) {
      targetEntity = "Hyderabad";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Metropolitan Area Match (Hyderabad)";
    } else if (queryText.includes("pune")) {
      targetEntity = "Pune";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Metropolitan Area Match (Pune)";
    }
  }

  // 5. Strict Direct "Kolkata" City Query (Only if not a known suburban area)
  if (!targetEntity) {
    if (queryText === "kolkata" || queryText.startsWith("kolkata,")) {
      targetEntity = "Kolkata";
      targetLevel = "METROPOLITAN";
      matchingBasis = "Direct Kolkata metropolitan query";
    }
  }

  // 5b. Precise Geographic Coordinate Bounding for District / Municipal Demarcation
  if (!targetEntity && typeof params.lat === "number" && typeof params.lng === "number") {
    const lat = params.lat;
    const lng = params.lng;
    // North 24 Parganas corridor (Belgharia, Kamarhati, Barasat, Barrackpore, Bidhannagar/New Town northern belt)
    if (lat >= 22.62 && lat <= 23.25 && lng >= 88.35 && lng <= 89.1) {
      targetEntity = "North 24 Parganas";
      targetLevel = "DISTRICT";
      matchingBasis =
        "Geographic coordinate bounding to North 24 Parganas district (NCRB District Resolution)";
    } else if (lat >= 22.45 && lat < 22.62 && lng >= 88.28 && lng <= 88.43) {
      targetEntity = "Kolkata";
      targetLevel = "METROPOLITAN";
      matchingBasis =
        "Geographic coordinate bounding to Kolkata Municipal Corporation (NCRB Metropolitan Resolution)";
    }
  }

  // 6. Broader State Fallback for Unindexed West Bengal Locations
  if (!targetEntity) {
    const isWbLocation =
      inputState.includes("west bengal") ||
      queryText.includes("west bengal") ||
      (typeof params.lat === "number" &&
        params.lat >= 21.5 &&
        params.lat <= 27.5 &&
        typeof params.lng === "number" &&
        params.lng >= 85.8 &&
        params.lng <= 89.9);

    if (isWbLocation) {
      targetEntity = "West Bengal";
      targetLevel = "STATE";
      matchingBasis =
        "Broader Regional Context: West Bengal state aggregate (Locality lacks specific municipal/district crime tables)";
    }
  }

  // 7. If still no jurisdiction found, return explicit "unavailable"
  if (!targetEntity) {
    return {
      availability: "unavailable",
      geographicLevel: null,
      matchedEntity: null,
      stateUt: null,
      reportingYear: null,
      baselineScore: null,
      violentCrimeCount: null,
      crimesAgainstWomenCount: null,
      ratePerLakh: null,
      sourceAttribution: null,
      explanation:
        "No official NCRB historical crime benchmark available for this specific jurisdiction.",
      limitations: [
        "Historical records available only for indexed Indian Metropolitan cities, select districts, and state aggregates.",
        "Area-level crime counts are not assumed to represent hyper-local street-level danger.",
      ],
    };
  }

  // 5b. Prefer NCRB 2024 (West Bengal) from NcrbCrimeStatistic before falling back to 2022
  try {
    let ncrb2024Unit: string | null = null;
    if (queryText.includes("kamarhati") || queryText.includes("belgharia") || queryText.includes("barrackpore")) {
      ncrb2024Unit = "Barrackpore PC";
    } else if (queryText.includes("salt lake") || queryText.includes("bidhannagar") || queryText.includes("new town")) {
      ncrb2024Unit = "Bidhannagar PC";
    } else if (queryText.includes("howrah")) {
      ncrb2024Unit = "Howrah PC";
    } else if (queryText.includes("siliguri")) {
      ncrb2024Unit = "Siliguri PC";
    } else if (queryText.includes("durgapur") || queryText.includes("asansol")) {
      ncrb2024Unit = "Asansol-Durgapur PC";
    } else if (queryText.includes("barasat")) {
      ncrb2024Unit = "Barasat";
    } else if (queryText === "kolkata" || queryText.startsWith("kolkata,") || queryText.includes("park street")) {
      ncrb2024Unit = "Kolkata";
    } else if (targetEntity && targetEntity !== "West Bengal") {
      ncrb2024Unit = targetEntity;
    }

    if (ncrb2024Unit) {
      const ncrbRows = await db.ncrbCrimeStatistic.findMany({
        where: {
          year: 2024,
          district_name_normalized: { equals: ncrb2024Unit, mode: "insensitive" },
          measurement_type: "CASES_REPORTED",
        },
        select: {
          district_name_normalized: true,
          reporting_unit: true,
          unit_type: true,
          district_lgd_code: true,
          dataset_family: true,
          count_value: true,
        },
      });

      if (ncrbRows.length > 0) {
        const sample = ncrbRows[0]!;
        const womenCases = ncrbRows
          .filter((r) => r.dataset_family === "District-wise Crime Against Women")
          .reduce((acc, r) => acc + r.count_value, 0);
        const ipcCases = ncrbRows
          .filter((r) => r.dataset_family === "District-wise IPC Crimes")
          .reduce((acc, r) => acc + r.count_value, 0);
        // Conservative bounded index from 2024 IPC & Women cases (never uses 2011 pop for 2024 rate)
        const computedBaseline = Math.max(45, Math.min(88, 82 - womenCases / 250 - ipcCases / 1500));

        return {
          availability: "available",
          geographicLevel: sample.unit_type === "City" ? "METROPOLITAN" : "DISTRICT",
          matchedEntity: `${sample.district_name_normalized} (${sample.unit_type})`,
          stateUt: "West Bengal",
          reportingYear: 2024,
          baselineScore: Number(computedBaseline.toFixed(1)),
          violentCrimeCount: ipcCases,
          crimesAgainstWomenCount: womenCases,
          ratePerLakh: null,
          sourceAttribution: `NCRB 2024 (West Bengal) • ${sample.unit_type}: ${sample.reporting_unit}`,
          explanation: `NCRB 2024 ${sample.unit_type} records for ${sample.reporting_unit} (${womenCases} crimes against women, ${ipcCases} IPC cases). Rate per lakh omitted because 2024 population denominator is unavailable.`,
          limitations: [
            `NCRB 2024 reporting unit: ${sample.reporting_unit} (${sample.unit_type}). Police jurisdictions are kept separate from civil districts.`,
            "2024 population-normalized rate is withheld because only 2011 Census population is observed.",
            "NCRB statistics reflect annual aggregate reporting, not real-time or street-level hazard.",
          ],
        };
      }
    }
  } catch {
    // Fallback to HistoricalCrimeRecord if NcrbCrimeStatistic query is unavailable
  }

  // Fetch record from DB with in-memory benchmark fallback
  let matchedRecord: ValidatedHistoricalCrimeRecord | null = null;
  try {
    const dbRecord = await db.historicalCrimeRecord.findFirst({
      where: {
        district_city: { equals: targetEntity, mode: "insensitive" },
      },
      orderBy: { year: "desc" },
    });

    if (dbRecord) {
      matchedRecord = {
        state_ut: dbRecord.state_ut,
        district_city: dbRecord.district_city,
        geographic_level: dbRecord.geographic_level as "METROPOLITAN" | "DISTRICT" | "STATE",
        year: dbRecord.year,
        violent_crime_count: dbRecord.violent_crime_count,
        crimes_against_women: dbRecord.crimes_against_women,
        kidnapping_abduction: dbRecord.kidnapping_abduction,
        population_benchmark: dbRecord.population_benchmark ?? null,
        rate_per_lakh: dbRecord.rate_per_lakh ?? null,
        safety_index_baseline: dbRecord.safety_index_baseline,
        source_attribution: dbRecord.source_attribution,
      };
    }
  } catch {
    // DB offline or unavailable
  }

  if (!matchedRecord) {
    matchedRecord =
      rawNCRBMetropolitanBenchmark.find(
        (r) => r.district_city.toLowerCase() === targetEntity!.toLowerCase(),
      ) || null;
  }

  if (!matchedRecord) {
    return {
      availability: "unavailable",
      geographicLevel: null,
      matchedEntity: targetEntity,
      stateUt: null,
      reportingYear: null,
      baselineScore: null,
      violentCrimeCount: null,
      crimesAgainstWomenCount: null,
      ratePerLakh: null,
      sourceAttribution: null,
      explanation: `Historical crime records query for ${targetEntity} returned no matching record.`,
      limitations: ["Database record missing for target entity."],
    };
  }

  const isStateFallback = matchedRecord.geographic_level === "STATE";
  const explanation = isStateFallback
    ? `Broader Regional Context: Derived from West Bengal state aggregate records (${matchedRecord.year}). Specific municipal/district crime records are unindexed for this locality (${matchingBasis}). Baseline score: ${matchedRecord.safety_index_baseline.toFixed(1)}/100.`
    : `Historical baseline derived from ${matchedRecord.geographic_level.toLowerCase()} records for ${matchedRecord.district_city} (${matchedRecord.year}). Matching basis: ${matchingBasis}. Baseline score: ${matchedRecord.safety_index_baseline.toFixed(1)}/100.`;

  const limitations = isStateFallback
    ? [
        `Geographic resolution: STATE level (${matchedRecord.state_ut}). NCRB state compendium; not a localized city or street measurement.`,
        "NCRB statistics reflect annual aggregate reporting, not real-time or street-level hazard.",
      ]
    : [
        `Geographic resolution: ${matchedRecord.geographic_level} level (${matchedRecord.district_city}, ${matchedRecord.state_ut}).`,
        "NCRB statistics reflect annual aggregate reporting, not real-time or street-level hazard.",
      ];

  return {
    availability: "available",
    geographicLevel: matchedRecord.geographic_level,
    matchedEntity: matchedRecord.district_city,
    stateUt: matchedRecord.state_ut,
    reportingYear: matchedRecord.year,
    baselineScore: matchedRecord.safety_index_baseline,
    violentCrimeCount: matchedRecord.violent_crime_count,
    crimesAgainstWomenCount: matchedRecord.crimes_against_women,
    ratePerLakh: matchedRecord.rate_per_lakh ?? null,
    sourceAttribution: matchedRecord.source_attribution,
    explanation,
    limitations,
  };
}
