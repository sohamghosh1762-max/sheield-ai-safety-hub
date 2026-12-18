import test from "node:test";
import assert from "node:assert/strict";
import { summarizeNcrbRows } from "../ncrb-intelligence.server.ts";

test("NCRB summary aggregates district cases accurately and notes single-year limitation", () => {
  const rows = [
    {
      year: 2024,
      district_name_normalized: "North 24 Parganas",
      dataset_family: "District-wise Crime Against Women",
      crime_category: "Cruelty by Husband",
      measurement_type: "CASES_REPORTED",
      count_value: 120,
      data_status: "VALIDATED",
    },
    {
      year: 2024,
      district_name_normalized: "North 24 Parganas",
      dataset_family: "District-wise IPC Crimes",
      crime_category: "Theft",
      measurement_type: "CASES_REPORTED",
      count_value: 80,
      data_status: "REQUIRES_REVIEW",
    },
    {
      year: 2024,
      district_name_normalized: "Kolkata",
      dataset_family: "District-wise Crime Against Women",
      crime_category: "Assault",
      measurement_type: "CASES_REPORTED",
      count_value: 0,
      data_status: "VALIDATED",
    },
  ];

  const summary = summarizeNcrbRows(rows);
  assert.equal(summary.totalRecords, 3);
  assert.equal(summary.validatedRecords, 2);
  assert.equal(summary.requiresReviewRecords, 1);
  assert.equal(summary.totalReportedCases, 200);
  assert.equal(summary.districtComparison[0]!.district, "North 24 Parganas");
  assert.equal(summary.districtComparison[0]!.womenCases, 120);
  assert.ok(summary.singleYearNote.includes("2024"));
});
