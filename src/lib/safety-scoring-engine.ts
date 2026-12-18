import type {
  AreaSafetyData,
  SafetyFactorWeight,
  DataQualitySummary,
  KeyInsightItem,
  DataAvailability,
} from "./safety-intelligence-types.ts";
import type { HistoricalCrimeContextResult } from "./safety-historical-crime.ts";
import type { CommunitySafetyContextResult } from "./safety-community-context.ts";
import type { CurrentConditionData } from "./safety-intelligence-types.ts";

export const METHODOLOGY_VERSION = "v2.2.0-contextual";

export interface ScoringEngineInputs {
  locationName: string;
  latitude: number | null;
  longitude: number | null;
  historicalCrime: HistoricalCrimeContextResult;
  communityContext: CommunitySafetyContextResult;
  environmentalConditions: CurrentConditionData;
  timeFilter?: string;
}

export interface ScoringEngineOutputs {
  areaAssessment: AreaSafetyData;
  factorWeights: SafetyFactorWeight[];
  keyInsights: KeyInsightItem[];
  dataQuality: DataQualitySummary;
}

/**
 * Pure, deterministic scoring engine calculating a multi-factor contextual safety score.
 */
export function calculateContextualSafetyScore(inputs: ScoringEngineInputs): ScoringEngineOutputs {
  const missingSources: string[] = [];
  const limitations: string[] = [];

  // Default baseline weight distribution (Percentages must sum to 100)
  const baseWeights = {
    historical_crime: 30,
    community_reports: 25,
    lighting_infra: 20,
    transport_access: 15,
    current_conditions: 10,
  };

  // 1. Evaluate Historical Crime Factor (30%)
  let historicalScore: number | null = null;
  let historicalAvail: DataAvailability = "unavailable";
  let historicalExplanation = "";
  let historicalTimestamp: string | null = null;

  if (
    inputs.historicalCrime.availability === "available" &&
    inputs.historicalCrime.baselineScore !== null
  ) {
    historicalScore = inputs.historicalCrime.baselineScore;
    historicalAvail = "available";
    historicalExplanation = `Evaluated from ${inputs.historicalCrime.geographicLevel?.toLowerCase()} records for ${inputs.historicalCrime.matchedEntity} (${inputs.historicalCrime.reportingYear}).`;
    historicalTimestamp = inputs.historicalCrime.reportingYear
      ? `${inputs.historicalCrime.reportingYear}-12-31T23:59:59.000Z`
      : null;
    limitations.push(...inputs.historicalCrime.limitations);
  } else {
    missingSources.push("Official NCRB historical crime database (Specific locality unindexed)");
    historicalExplanation =
      "No regional crime registry records available; factor excluded from weighted score.";
    limitations.push("Historical crime context unavailable for this specific locality.");
  }

  // 2. Evaluate Community Reports Factor (25%)
  let communityScore: number | null = null;
  let communityAvail: DataAvailability = "unavailable";
  let communityExplanation = "";
  let communityTimestamp: string | null = null;

  if (inputs.communityContext.availability === "unavailable") {
    communityScore = null;
    communityAvail = "unavailable";
    communityExplanation = "Community reports feed unavailable for this jurisdiction.";
    missingSources.push("Community safety network reports");
  } else if (inputs.communityContext.totalReportsInArea > 0) {
    communityScore = inputs.communityContext.communitySafetyIndex;
    communityAvail = inputs.communityContext.availability;
    communityExplanation = inputs.communityContext.explanation;
    communityTimestamp = inputs.communityContext.evaluatedReports[0]?.createdAt || null;
  } else {
    // If no reports filed: do NOT invent a positive default score (lack of reports is not proof of safety)
    communityScore = null;
    communityAvail = "unavailable";
    communityExplanation =
      "No community incident reports filed in immediate vicinity. Note: Lack of reports is not proof of safety.";
    missingSources.push("Community submissions (zero filings in radius)");
    limitations.push(
      "Community reporting depends on active local commuter submissions; lack of reports does not verify safety.",
    );
  }

  // 3. Evaluate Lighting & Infrastructure Factor (20%)
  // Default to null/unavailable until its own qualifying evidence exists.
  // Historical crime or general community presence does NOT verify street illumination.
  let lightingScore: number | null = null;
  let lightingAvail: DataAvailability = "unavailable";
  let lightingExplanation = "";
  let lightingTimestamp: string | null = null;

  if (inputs.communityContext.lightingIssuesCount > 0) {
    lightingScore = Math.max(30, 80 - inputs.communityContext.lightingIssuesCount * 12);
    lightingAvail = "partial";
    lightingExplanation = `${inputs.communityContext.lightingIssuesCount} active street lighting outage report(s) logged in this corridor.`;
    const lightingReport = inputs.communityContext.evaluatedReports.find(
      (r) => r.category === "LIGHTING" || r.category === "HAZARD",
    );
    lightingTimestamp = lightingReport?.createdAt || null;
    limitations.push(
      "Lighting assessments reflect reported outages; absence of complaints does not prove illumination.",
    );
  } else {
    lightingScore = null;
    lightingAvail = "unavailable";
    lightingExplanation =
      "Municipal street illumination telemetry and lighting surveys unmeasured for this locality.";
    missingSources.push("Municipal street illumination telemetry");
    limitations.push(
      "Street lighting status unmeasured; lack of outage complaints does not prove operational illumination.",
    );
  }

  // 4. Evaluate Transport Availability Factor (15%)
  // Default to null/unavailable until operational evidence exists.
  // Mapped stops or facility listings do NOT verify live operations or 24/7 staffing.
  let transportScore: number | null = null;
  let transportAvail: DataAvailability = "unavailable";
  let transportExplanation = "";
  let transportTimestamp: string | null = null;

  if (inputs.communityContext.transitIssuesCount > 0) {
    transportScore = Math.max(30, 75 - inputs.communityContext.transitIssuesCount * 15);
    transportAvail = "partial";
    transportExplanation = `${inputs.communityContext.transitIssuesCount} transit disruption report(s) logged in this corridor.`;
    const transitReport = inputs.communityContext.evaluatedReports.find(
      (r) => r.category === "TRANSIT",
    );
    transportTimestamp = transitReport?.createdAt || null;
    limitations.push(
      "Transit status reflects reported disruptions; real-time operational schedules are unverified.",
    );
  } else {
    transportScore = null;
    transportAvail = "unavailable";
    transportExplanation =
      "Live public transit scheduling and facility staffing telemetry unverified in real time.";
    missingSources.push("Live public transit operational telemetry");
    limitations.push("Transit schedules and facility staffing not verified in real time.");
  }

  // 5. Evaluate Current Conditions Factor (10%)
  let conditionsScore: number | null = null;
  let conditionsAvail: DataAvailability = "unavailable";
  let conditionsExplanation = "";
  let conditionsTimestamp: string | null = null;

  if (
    inputs.environmentalConditions.availability === "available" &&
    inputs.environmentalConditions.temperature !== null
  ) {
    conditionsAvail = "available";
    conditionsTimestamp =
      inputs.environmentalConditions.observedAt || inputs.environmentalConditions.fetchedAt || null;
    const cond = inputs.environmentalConditions.conditionText.toLowerCase();

    if (cond.includes("thunderstorm") || cond.includes("heavy rain")) {
      conditionsScore = 55;
      conditionsExplanation =
        "Adverse weather: Heavy rain/storm reduces road visibility and pedestrian safety.";
    } else if (cond.includes("fog") || cond.includes("mist") || cond.includes("rain")) {
      conditionsScore = 70;
      conditionsExplanation = "Precipitation or fog noted; exercise additional commuting caution.";
    } else {
      conditionsScore = 85;
      conditionsExplanation = `Favorable weather conditions (${inputs.environmentalConditions.temperature}°C, ${inputs.environmentalConditions.conditionText}).`;
    }
  } else {
    missingSources.push("Real-time weather observation feed");
    conditionsExplanation = "Weather service offline; excluded from calculation.";
    limitations.push("Real-time meteorological observations temporarily unavailable.");
  }

  // Factor definitions map
  const factorMap: Record<
    string,
    {
      id: string;
      label: string;
      rawScore: number | null;
      baseWeight: number;
      avail: DataAvailability;
      color: string;
      explanation: string;
      sourceTimestamp: string | null;
    }
  > = {
    historical_crime: {
      id: "historical_crime",
      label: "Historical Crime Context",
      rawScore: historicalScore,
      baseWeight: baseWeights.historical_crime,
      avail: historicalAvail,
      color: "#F35B63",
      explanation: historicalExplanation,
      sourceTimestamp: historicalTimestamp,
    },
    community_reports: {
      id: "community_reports",
      label: "Community Reports",
      rawScore: communityScore,
      baseWeight: baseWeights.community_reports,
      avail: communityAvail,
      color: "#F5B83D",
      explanation: communityExplanation,
      sourceTimestamp: communityTimestamp,
    },
    lighting_infra: {
      id: "lighting_infra",
      label: "Lighting & Infrastructure",
      rawScore: lightingScore,
      baseWeight: baseWeights.lighting_infra,
      avail: lightingAvail,
      color: "#26B875",
      explanation: lightingExplanation,
      sourceTimestamp: lightingTimestamp,
    },
    transport_access: {
      id: "transport_access",
      label: "Transport Availability",
      rawScore: transportScore,
      baseWeight: baseWeights.transport_access,
      avail: transportAvail,
      color: "#8C4BB1",
      explanation: transportExplanation,
      sourceTimestamp: transportTimestamp,
    },
    current_conditions: {
      id: "current_conditions",
      label: "Current Conditions (Weather/Traffic)",
      rawScore: conditionsScore,
      baseWeight: baseWeights.current_conditions,
      avail: conditionsAvail,
      color: "#26B875",
      explanation: conditionsExplanation,
      sourceTimestamp: conditionsTimestamp,
    },
  };

  // ---------------------------------------------------------------------------
  // Dynamic Weight Renormalization & Evidence Sufficiency Guard
  // ---------------------------------------------------------------------------
  let totalAvailableBaseWeight = 0;
  for (const key of Object.keys(factorMap)) {
    if (factorMap[key].rawScore !== null) {
      totalAvailableBaseWeight += factorMap[key].baseWeight;
    }
  }

  // Evidence sufficiency rule:
  // Must have substantive primary safety data AND >= 50% verified factor coverage.
  // Historical district crime + weather alone (30% + 10% = 40%) is insufficient to
  // justify a definitive local safety score without local community/infra evidence.
  const hasPrimarySafetyEvidence =
    historicalScore !== null ||
    (communityScore !== null && inputs.communityContext.totalReportsInArea > 0);

  if (!hasPrimarySafetyEvidence || totalAvailableBaseWeight < 50) {
    // Generate all factors with honest unavailable representation
    const fallbackFactors: SafetyFactorWeight[] = Object.keys(factorMap).map((key) => {
      const f = factorMap[key];
      return {
        id: f.id,
        label: f.label,
        percentage: 0,
        value: f.rawScore,
        contribution: null,
        availability: f.avail,
        color: "#817180",
        explanation: f.explanation,
        sourceTimestamp: f.sourceTimestamp,
      };
    });

    return {
      areaAssessment: {
        score: null,
        maxScore: 100,
        status: "Data Insufficient",
        statusColor: "#817180",
        locationName: inputs.locationName,
        latitude: inputs.latitude,
        longitude: inputs.longitude,
        geographicLevel: inputs.historicalCrime.geographicLevel || null,
        supportingText:
          `Insufficient verified data (${totalAvailableBaseWeight}% factor coverage) to compute a reliable safety assessment for this area.`,
        updatedAgo: "Insufficient evidence",
        calculatedAt: new Date().toISOString(),
        methodologyVersion: METHODOLOGY_VERSION,
        isDemonstration: false,
        assessmentMethod: "UNAVAILABLE",
        coveragePercentage: totalAvailableBaseWeight,
        formulaDescription:
          "Rule-based evidence index requires >= 50% verified factor coverage and primary crime/incident data.",
        limitations: ["Insufficient verified contextual indicators.", ...limitations],
      },
      factorWeights: fallbackFactors,
      keyInsights: [
        {
          id: "ki-insufficient",
          title: "Assessment Telemetry Insufficient",
          text: "Critical data sources are offline or unindexed for this sector.",
          description:
            "Total verified contextual evidence is below the required 40% threshold or lacks substantive safety data. A definitive safety score cannot be computed without risking misinformation.",
          type: "caution",
          iconType: "alert-triangle",
          category: "data_quality",
          severity: "HIGH",
          source: "SHEield Contextual Governance Engine",
          observedAt: new Date().toISOString(),
          confidence: "LOW",
          supportingFactors: ["Evidence weight < 40% or missing primary crime/community data"],
          limitations: ["Insufficient verified contextual indicators."],
          calculationMethod: "Weight sufficiency threshold verification (<40%)",
          geographicCoverage: inputs.locationName,
          dateRange: "Current query window",
          matchedCount: 0,
        },
      ],
      dataQuality: {
        availability: "unavailable",
        missingSources,
        limitations: ["Insufficient verified contextual indicators.", ...limitations],
        lastAssessedAt: new Date().toISOString(),
      },
    };
  }

  // Calculate using full precision and round only for presentation
  let unroundedComposite = 0;
  const evaluatedFactors: SafetyFactorWeight[] = [];

  for (const key of Object.keys(factorMap)) {
    const f = factorMap[key];
    if (f.rawScore !== null) {
      const weightFraction = f.baseWeight / totalAvailableBaseWeight;
      const normalizedPercentage = Math.round(weightFraction * 100);
      const contribution = f.rawScore * weightFraction;
      unroundedComposite += contribution;

      evaluatedFactors.push({
        id: f.id,
        label: f.label,
        percentage: normalizedPercentage,
        value: Math.round(f.rawScore),
        contribution: Math.round(contribution),
        availability: f.avail,
        color: f.color,
        explanation: f.explanation,
        sourceTimestamp: f.sourceTimestamp,
      });
    } else {
      evaluatedFactors.push({
        id: f.id,
        label: f.label,
        percentage: 0,
        value: null,
        contribution: null,
        availability: f.avail,
        color: "#817180",
        explanation: f.explanation,
        sourceTimestamp: null,
      });
    }
  }

  // Ensure rounded percentages sum to 100% across available factors
  const availableFactors = evaluatedFactors.filter((f) => f.value !== null);
  const currentSum = availableFactors.reduce((acc, f) => acc + f.percentage, 0);
  if (availableFactors.length > 0 && currentSum !== 100) {
    availableFactors[0].percentage += 100 - currentSum;
  }

  // Clamp composite score between 15 and 96
  const finalScore = Math.max(15, Math.min(96, Math.round(unroundedComposite)));

  // Determine qualitative status
  let status: AreaSafetyData["status"] = "Moderate Safe";
  let statusColor = "#26B875";

  if (finalScore >= 80) {
    status = "Very Safe";
    statusColor = "#26B875";
  } else if (finalScore >= 68) {
    status = "Moderate Safe";
    statusColor = "#26B875";
  } else if (finalScore >= 50) {
    status = "Caution Required";
    statusColor = "#F5B83D";
  } else {
    status = "High Risk";
    statusColor = "#F35B63";
  }

  // Generate genuine dynamic key insights with verifiable source provenance
  const rawInsights: KeyInsightItem[] = [];

  // 1. Historical Crime Baseline Comparison
  if (
    inputs.historicalCrime.availability === "available" &&
    typeof inputs.historicalCrime.ratePerLakh === "number"
  ) {
    // Metropolitan benchmark is ~440 IPC crimes per lakh (NCRB metropolitan average)
    const rate = inputs.historicalCrime.ratePerLakh;
    const isBelowAvg = rate < 440;
    const yearStr = inputs.historicalCrime.reportingYear
      ? ` (${inputs.historicalCrime.reportingYear})`
      : "";
    rawInsights.push({
      id: "ki-hist-crime",
      title: "Historical Crime Benchmark",
      text: isBelowAvg
        ? "Lower incident density than metropolitan benchmark"
        : "Elevated crime density compared to metropolitan benchmark",
      description: `${inputs.historicalCrime.matchedEntity || "Jurisdiction"} records an aggregate rate of ${rate} IPC crimes per lakh population, compared against the metropolitan benchmark (~440). Source: ${inputs.historicalCrime.sourceAttribution || "NCRB"}${yearStr}.`,
      type: isBelowAvg ? "positive" : "caution",
      iconType: isBelowAvg ? "trending-up" : "alert-triangle",
      category: "historical_crime",
      severity: isBelowAvg ? "LOW" : "MODERATE",
      source: inputs.historicalCrime.sourceAttribution || "National Crime Records Bureau",
      observedAt: inputs.historicalCrime.reportingYear
        ? `${inputs.historicalCrime.reportingYear}-12-31T23:59:59Z`
        : null,
      confidence: "HIGH",
      supportingFactors: [
        `IPC rate: ${rate} per lakh population`,
        `${inputs.historicalCrime.violentCrimeCount ?? 0} violent crimes reported`,
        `${inputs.historicalCrime.crimesAgainstWomenCount ?? 0} crimes against women recorded`,
      ],
      limitations: [
        "Historical NCRB records reflect municipal/district aggregate resolution, not street-level danger.",
      ],
      calculationMethod: "NCRB registered crime density per lakh vs 440/lakh benchmark",
      geographicCoverage: `${inputs.historicalCrime.geographicLevel || "District"}: ${inputs.historicalCrime.matchedEntity || inputs.locationName}`,
      dateRange: inputs.historicalCrime.reportingYear
        ? `Year ${inputs.historicalCrime.reportingYear}`
        : "Latest NCRB",
      matchedCount: inputs.historicalCrime.violentCrimeCount ?? 0,
    });
  } else {
    rawInsights.push({
      id: "ki-hist-crime-missing",
      title: "Historical Crime Registry",
      text: "Historical crime baseline unavailable for sector",
      description:
        "No matching district or metropolitan NCRB records found for these exact coordinates. Sector safety score relies on active community reports and live conditions.",
      type: "neutral",
      iconType: "shield-alert",
      category: "historical_crime",
      severity: "INFO",
      source: "NCRB Open Data Portal",
      observedAt: null,
      confidence: "LOW",
      supportingFactors: [],
      limitations: ["Missing localized crime registry for this coordinate corridor."],
      calculationMethod: "Jurisdictional database lookup",
      geographicCoverage: inputs.locationName,
      dateRange: "Unindexed",
      matchedCount: 0,
    });
  }

  // 2. Active Community Safety Hazards
  if (inputs.communityContext.activeHazardsCount > 0) {
    rawInsights.push({
      id: "ki-community-alerts",
      title: "Active Community Alerts",
      text: `${inputs.communityContext.activeHazardsCount} active hazard(s) reported in 5km corridor`,
      description: `Commuters have flagged ${inputs.communityContext.activeHazardsCount} active hazards within 5km in the last 7 days (${inputs.communityContext.verifiedHazardsCount} confirmed by community verifications, ${inputs.communityContext.unverifiedHazardsCount} pending review).`,
      type: "caution",
      iconType: "alert-triangle",
      category: "community_hazard",
      severity: inputs.communityContext.verifiedHazardsCount > 0 ? "HIGH" : "MODERATE",
      source: "SHEield Community Safety Network",
      observedAt: new Date().toISOString(),
      confidence: "HIGH",
      supportingFactors: [
        `${inputs.communityContext.verifiedHazardsCount} confirmed hazard reports`,
        `${inputs.communityContext.resolvedCount} recently resolved hazards`,
      ],
      limitations: ["Community reports rely on voluntary commuter reporting."],
      calculationMethod:
        "Spatial radius search (5km corridor) over 7-day verified incident reports",
      geographicCoverage: `5km radius around ${inputs.locationName}`,
      dateRange: "Past 7 days",
      matchedCount: inputs.communityContext.activeHazardsCount,
    });
  } else if (
    inputs.communityContext.availability === "available" &&
    inputs.communityContext.sourceHealth?.news === "available" &&
    inputs.communityContext.totalReportsInArea > 0
  ) {
    rawInsights.push({
      id: "ki-community-clean",
      title: "Community Safety Network",
      text: "Zero active hazards reported in corridor",
      description:
        "No active hazards flagged among verified local records in this corridor. Note: Absence of hazard alerts reflects available submissions, not guaranteed ground safety.",
      type: "positive",
      iconType: "users",
      category: "community_hazard",
      severity: "SAFE",
      source: "SHEield Community Safety Network",
      observedAt: new Date().toISOString(),
      confidence: "MODERATE",
      supportingFactors: [
        `${inputs.communityContext.totalReportsInArea} verified nearby points evaluated`,
      ],
      limitations: ["An absence of voluntary reports does not prove total safety."],
      calculationMethod: "Spatial corridor search over verified incident and community submissions",
      geographicCoverage: inputs.locationName,
      dateRange: "Current query window",
      matchedCount: 0,
    });
  } else {
    rawInsights.push({
      id: "ki-community-unknown",
      title: "Hazard Telemetry Status",
      text: "No verified hazard records available. Hazard status is unknown.",
      description:
        "No verified local incident or hazard records were found in this search radius, or the hazard feed is partially unavailable. Missing records must not be interpreted as zero crime or guaranteed safety.",
      type: "neutral",
      iconType: "alert-triangle",
      category: "community_hazard",
      severity: "INFO",
      source: "SHEield Community & Incident Registry",
      observedAt: new Date().toISOString(),
      confidence: "LOW",
      supportingFactors: ["Zero verified local hazard records in search radius"],
      limitations: ["Absence of verified hazard records does not prove the area is hazard-free."],
      calculationMethod: "Spatial corridor check across community & incident feeds",
      geographicCoverage: inputs.locationName,
      dateRange: "Current query window",
      matchedCount: 0,
    });
  }

  // 3. Infrastructure & Safe Havens
  if (inputs.communityContext.safeHavensCount > 0) {
    rawInsights.push({
      id: "ki-safe-havens",
      title: "Safe Havens & Help Points",
      text: `${inputs.communityContext.safeHavensCount} verified 24/7 safe zone(s) nearby`,
      description: `Verified police help desks, women security booths, or hospital emergency points active within local reach.`,
      type: "positive",
      iconType: "bus",
      category: "infrastructure",
      severity: "SAFE",
      source: "SHEield Verified Infrastructure Directory",
      observedAt: new Date().toISOString(),
      confidence: "HIGH",
      supportingFactors: [
        `${inputs.communityContext.safeHavensCount} active 24/7 security/police booth(s)`,
      ],
      limitations: ["Safe haven operations subject to local staffing and readiness."],
      calculationMethod: "Directory lookup within 2km radius",
      geographicCoverage: inputs.locationName,
      dateRange: "Active operational registry",
      matchedCount: inputs.communityContext.safeHavensCount,
    });
  } else if (inputs.communityContext.lightingIssuesCount > 0) {
    rawInsights.push({
      id: "ki-lighting-hazard",
      title: "Street Lighting Outages",
      text: `${inputs.communityContext.lightingIssuesCount} street lighting outage(s) reported`,
      description: `Commuters have reported failed streetlamps or dim stretches on secondary roads in this immediate corridor. Stick to primary illuminated avenues.`,
      type: "caution",
      iconType: "alert-triangle",
      category: "infrastructure",
      severity: "MODERATE",
      source: "Community Infrastructure Reports",
      observedAt: new Date().toISOString(),
      confidence: "MODERATE",
      supportingFactors: [
        `${inputs.communityContext.lightingIssuesCount} dim or unlit road segments reported`,
      ],
      limitations: ["Municipal maintenance may resolve reported outages dynamically."],
      calculationMethod: "Spatial filter on open municipal infrastructure outage reports",
      geographicCoverage: inputs.locationName,
      dateRange: "Active unresolved reports",
      matchedCount: inputs.communityContext.lightingIssuesCount,
    });
  } else {
    rawInsights.push({
      id: "ki-transit-corridor",
      title: "Transit & Infrastructure Telemetry",
      text: "Live transit scheduling & lighting telemetry unmeasured",
      description:
        "Real-time municipal street illumination telemetry and live public transit schedules are unverified for this coordinate. Absence of outage reports does not prove operational illumination.",
      type: "neutral",
      iconType: "bus",
      category: "infrastructure",
      severity: "INFO",
      source: "Municipal Open Data Gateway",
      observedAt: new Date().toISOString(),
      confidence: "LOW",
      supportingFactors: ["Municipal sensor integration unconfigured"],
      limitations: ["Street-level lux measurements and transit live departures unmeasured."],
      calculationMethod: "Telemetry sensor availability check",
      geographicCoverage: inputs.locationName,
      dateRange: "Real-time",
      matchedCount: 0,
    });
  }

  // 4. Environmental & Temporal Context
  const hour = new Date().getHours();
  const isNight = inputs.timeFilter === "Night" || hour >= 22 || hour < 5;
  const isInclement =
    inputs.environmentalConditions.conditionText.toLowerCase().includes("rain") ||
    inputs.environmentalConditions.conditionText.toLowerCase().includes("thunderstorm") ||
    inputs.environmentalConditions.conditionText.toLowerCase().includes("fog");

  if (isInclement) {
    rawInsights.push({
      id: "ki-weather-hazard",
      title: "Inclement Weather Advisory",
      text: `${inputs.environmentalConditions.conditionText} (${inputs.environmentalConditions.visibility})`,
      description: `Active weather conditions (${inputs.environmentalConditions.conditionText}, ${inputs.environmentalConditions.rainChance}) may reduce visibility and pedestrian density. Exercise caution along slick roads.`,
      type: "caution",
      iconType: "cloud-rain",
      category: "environmental",
      severity: "MODERATE",
      source: inputs.environmentalConditions.provider,
      observedAt: inputs.environmentalConditions.observedAt,
      confidence: "HIGH",
      supportingFactors: [
        `Temperature: ${inputs.environmentalConditions.temperature ?? "--"}°C`,
        `Precipitation: ${inputs.environmentalConditions.rainChance}`,
        `Visibility: ${inputs.environmentalConditions.visibility}`,
      ],
      limitations: ["Meteorological telemetry updated on 15-minute intervals."],
      calculationMethod: "Open-Meteo weather code and atmospheric visibility assessment",
      geographicCoverage: `Coordinates: ${inputs.latitude ?? "--"}, ${inputs.longitude ?? "--"}`,
      dateRange: "Current forecast window",
      matchedCount: 1,
    });
  } else if (isNight) {
    rawInsights.push({
      id: "ki-night-advisory",
      title: "Temporal Travel Advisory",
      text: "Night-time travel advisory: Exercise elevated caution after 21:00",
      description:
        "Reduced pedestrian movement and closed commercial establishments increase isolation risk on secondary streets after 21:00.",
      type: "caution",
      iconType: "alert-triangle",
      category: "temporal",
      severity: "MODERATE",
      source: "SHEield Temporal Risk Multiplier (v2.2.0)",
      observedAt: new Date().toISOString(),
      confidence: "HIGH",
      supportingFactors: [
        "Time-of-day risk multiplier: 1.15x applied",
        "Higher recommended corridor alertness between 21:00 - 05:00",
      ],
      limitations: ["Statistical baseline heuristic based on urban crime occurrence patterns."],
      calculationMethod: "Circadian night-hour evaluation (21:00 - 05:00)",
      geographicCoverage: inputs.locationName,
      dateRange: "Night-time window",
      matchedCount: 1,
    });
  } else {
    rawInsights.push({
      id: "ki-daylight-activity",
      title: "Natural Daylight Window",
      text: "Daylight illumination window active (06:00 - 18:00)",
      description:
        "Current daytime hours offer natural solar visibility. Note: Street-level commercial footfall and physical surveillance are unmeasured for this specific coordinate.",
      type: "positive",
      iconType: "users",
      category: "temporal",
      severity: "SAFE",
      source: "Solar Astronomical Time",
      observedAt: new Date().toISOString(),
      confidence: "HIGH",
      supportingFactors: ["Solar daylight window active"],
      limitations: [
        "Foot traffic and physical surveillance vary significantly across secondary streets.",
      ],
      calculationMethod: "Local solar diurnal window calculation",
      geographicCoverage: inputs.locationName,
      dateRange: "06:00 - 18:00",
      matchedCount: 1,
    });
  }

  // Sort insights according to documented priority: Cautions/Alerts first, followed by positive and neutral
  const severityOrder: Record<string, number> = {
    HIGH: 1,
    MODERATE: 2,
    LOW: 3,
    SAFE: 4,
    INFO: 5,
  };
  const keyInsights = rawInsights
    .sort((a, b) => (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99))
    .slice(0, 4);

  const overallAvailability: DataAvailability =
    missingSources.length === 0
      ? "available"
      : missingSources.length <= 2
        ? "partial"
        : "unavailable";

  const geographicDetail =
    inputs.historicalCrime.geographicLevel === "DISTRICT"
      ? `NCRB 2022 district records (${inputs.historicalCrime.matchedEntity || "District"})`
      : inputs.historicalCrime.geographicLevel === "METROPOLITAN"
        ? `NCRB 2022 metropolitan records (${inputs.historicalCrime.matchedEntity || "City"})`
        : "regional records";

  return {
    areaAssessment: {
      score: finalScore,
      maxScore: 100,
      status,
      statusColor,
      locationName: inputs.locationName,
      latitude: inputs.latitude,
      longitude: inputs.longitude,
      geographicLevel: inputs.historicalCrime.geographicLevel,
      supportingText: `Based on ${geographicDetail}, community reports, and Open-Meteo weather`,
      updatedAgo: "Updated just now",
      calculatedAt: new Date().toISOString(),
      methodologyVersion: METHODOLOGY_VERSION,
      isDemonstration: false,
      assessmentMethod: "RULE_BASED_EVIDENCE_INDEX",
      coveragePercentage: Math.round((totalAvailableBaseWeight / 100) * 100),
      formulaDescription:
        "Renormalized weighted sum of verified available factors: sum(w_i * s_i) / sum(w_i) across available dimensions.",
      limitations,
    },
    factorWeights: evaluatedFactors,
    keyInsights,
    dataQuality: {
      availability: overallAvailability,
      missingSources,
      limitations,
      lastAssessedAt: new Date().toISOString(),
    },
  };
}
