import React, { useEffect, useState } from "react";
import { BarChart3, Database, Filter, Info, ShieldCheck } from "lucide-react";
import {
  getNcrbHistoricalIntelligence,
  type NcrbSummaryPayload,
} from "@/lib/ncrb-intelligence.server";

export const NcrbHistoricalIntelligenceCard: React.FC<{
  selectedLocationName?: string;
}> = ({ selectedLocationName }) => {
  const [summary, setSummary] = useState<NcrbSummaryPayload | null>(null);
  const [district, setDistrict] = useState<string>("");
  const [unitType, setUnitType] = useState<string>("");
  const [family, setFamily] = useState<string>("");
  const [dataStatus, setDataStatus] = useState<string>("ALL");
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getNcrbHistoricalIntelligence({
      data: {
        ...(district ? { district } : {}),
        ...(unitType ? { unitType } : {}),
        ...(family ? { family } : {}),
        ...(dataStatus !== "ALL" ? { dataStatus } : {}),
      },
    })
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [district, unitType, family, dataStatus]);

  const maxDistrictCases = Math.max(
    1,
    ...(summary?.districtComparison || []).map((d) => d.totalCases),
  );

  return (
    <div className="bg-white rounded-3xl p-6 border border-[#6D2E5B]/10 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Database className="h-4 w-4 text-[#6D2E5B]" />
            <h3 className="font-serif text-base font-bold text-[#54204E]">
              Historical Crime Intelligence — NCRB 2024
            </h3>
            <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#F7E6EC] text-[#54204E]">
              District-Level Statistics
            </span>
          </div>
          <p className="text-xs text-[#6D2E5B]/75 mt-1">
            {summary?.datasetSource || "NCRB Crime in India (CII) 2024"} •{" "}
            {summary?.stateName || "West Bengal"} •{" "}
            {summary?.singleYearNote || "Loading historical dataset..."}
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Filter className="h-3.5 w-3.5 text-[#6D2E5B]/70" />
          <select
            aria-label="Filter NCRB District"
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            className="rounded-xl border border-[#6D2E5B]/15 bg-[#FFF9F6] px-2.5 py-1.5 text-xs text-[#302139]"
          >
            <option value="">All Reporting Units</option>
            {(summary?.availableDistricts || []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter NCRB Unit Type"
            value={unitType}
            onChange={(e) => setUnitType(e.target.value)}
            className="rounded-xl border border-[#6D2E5B]/15 bg-[#FFF9F6] px-2.5 py-1.5 text-xs text-[#302139]"
          >
            <option value="">All Unit Types</option>
            {(summary?.availableUnitTypes || []).map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter NCRB Dataset Family"
            value={family}
            onChange={(e) => setFamily(e.target.value)}
            className="rounded-xl border border-[#6D2E5B]/15 bg-[#FFF9F6] px-2.5 py-1.5 text-xs text-[#302139]"
          >
            <option value="">All 7 Dataset Families</option>
            {(summary?.availableFamilies || []).map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter Data Quality Status"
            value={dataStatus}
            onChange={(e) => setDataStatus(e.target.value)}
            className="rounded-xl border border-[#6D2E5B]/15 bg-[#FFF9F6] px-2.5 py-1.5 text-xs text-[#302139]"
          >
            <option value="ALL">All Quality States</option>
            <option value="VALIDATED">Validated Only</option>
            <option value="REQUIRES_REVIEW">Requires Review</option>
          </select>
        </div>
      </div>

      {loading && !summary ? (
        <div className="py-8 text-center text-xs text-[#6D2E5B]/70">
          Loading NCRB 2024 historical crime statistics...
        </div>
      ) : summary ? (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-[#FFF9F6] border border-[#6D2E5B]/10">
              <div className="text-[#817180]">NCRB Records</div>
              <div className="text-lg font-bold text-[#54204E] mt-0.5">
                {summary.totalRecords.toLocaleString()}
              </div>
              <div className="text-[10px] text-emerald-700 mt-0.5">
                {summary.validatedRecords.toLocaleString()} validated •{" "}
                {summary.requiresReviewRecords.toLocaleString()} review
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#FFF9F6] border border-[#6D2E5B]/10">
              <div className="text-[#817180]">Reported Cases (Total)</div>
              <div className="text-lg font-bold text-[#54204E] mt-0.5">
                {summary.totalReportedCases.toLocaleString()}
              </div>
              <div className="text-[10px] text-[#6D2E5B]/70 mt-0.5">Reporting Year 2024</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#FFF9F6] border border-[#6D2E5B]/10">
              <div className="text-[#817180]">Crimes Against Women</div>
              <div className="text-lg font-bold text-[#54204E] mt-0.5">
                {(
                  summary.familyTotals.find((f) => f.family === "District-wise Crime Against Women")
                    ?.totalCases || 0
                ).toLocaleString()}
              </div>
              <div className="text-[10px] text-[#6D2E5B]/70 mt-0.5">District-level cases</div>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#FFF9F6] border border-[#6D2E5B]/10">
              <div className="text-[#817180]">ML Production Gate</div>
              <div className="text-sm font-bold text-amber-800 mt-1 flex items-center gap-1">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                Awaiting Route Dataset
              </div>
              <div className="text-[10px] text-[#6D2E5B]/70 mt-0.5">
                NCRB is district-level only
              </div>
            </div>
          </div>

          {/* District Comparison & Top Categories */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#54204E]">
                <BarChart3 className="h-3.5 w-3.5" />
                Top Reporting Units by Reported Cases
              </div>
              <div className="space-y-2">
                {summary.districtComparison.slice(0, 8).map((d) => {
                  const pct = Math.max(4, Math.round((d.totalCases / maxDistrictCases) * 100));
                  return (
                    <div key={d.district} className="space-y-1 text-xs">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-semibold text-[#302139]">{d.district}</span>
                        <span className="font-mono text-[#6D2E5B]">
                          {d.totalCases.toLocaleString()} (Women: {d.womenCases.toLocaleString()})
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F7E6EC] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#54204E] to-[#C97A72]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#54204E]">Top Crime Categories (2024)</div>
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {summary.topCategories.map((c) => (
                  <div
                    key={c.category}
                    className="flex items-center justify-between text-xs p-2 rounded-xl bg-[#FFF9F6] border border-[#6D2E5B]/10"
                  >
                    <span className="truncate text-[#302139] pr-2">{c.category}</span>
                    <span className="font-mono font-bold text-[#54204E] shrink-0">
                      {c.totalCases.toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 text-[11px] text-[#6D2E5B]/80 bg-[#FFF9F6] border border-[#6D2E5B]/10 rounded-2xl p-3">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#C97A72]" />
            <span>
              {selectedLocationName ? `Selected map area: ${selectedLocationName}. ` : ""}
              Historical NCRB 2024 figures represent official district/unit-level reported case
              counts and are never converted into street-level crime pins or live alerts.
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
};
