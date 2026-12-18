import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "../src/generated/prisma/index.js";

const prisma = new PrismaClient();

async function main() {
  const cleanedPath = path.resolve("ml/datasets/lgd_2024_west_bengal_cleaned.json");
  if (!fs.existsSync(cleanedPath)) {
    throw new Error(`Missing cleaned LGD JSON at ${cleanedPath}`);
  }

  const lgdRecords = JSON.parse(fs.readFileSync(cleanedPath, "utf8"));
  console.log(`Loaded ${lgdRecords.length} cleaned LGD records.`);

  const unitIdByLevelCode = new Map();
  let upsertedUnits = 0;

  for (const rec of lgdRecords) {
    const row = await prisma.administrativeUnit.upsert({
      where: {
        admin_level_lgd_code_snapshot_date: {
          admin_level: rec.admin_level,
          lgd_code: rec.lgd_code,
          snapshot_date: rec.snapshot_date,
        },
      },
      update: {
        state_lgd_code: rec.state_lgd_code,
        state_name: rec.state_name,
        district_lgd_code: rec.district_lgd_code,
        district_name: rec.district_name,
        subdistrict_lgd_code: rec.subdistrict_lgd_code,
        subdistrict_name: rec.subdistrict_name,
        admin_unit_original_name: rec.admin_unit_original_name,
        admin_unit_normalized_name: rec.admin_unit_normalized_name,
        admin_unit_type: rec.admin_unit_type,
        census_2001_code: rec.census_2001_code,
        census_2011_code: rec.census_2011_code,
        verification_status: rec.snapshot_status,
        record_status: rec.record_status,
        effective_from: rec.effective_from,
        effective_to: rec.effective_to,
        source_filename: rec.source_filename,
        source_sheet: rec.source_sheet,
        source_row: rec.source_row,
        source_modified_date: rec.source_modified_date,
        hierarchy_valid: rec.hierarchy_valid,
      },
      create: {
        lgd_code: rec.lgd_code,
        state_lgd_code: rec.state_lgd_code,
        state_name: rec.state_name,
        district_lgd_code: rec.district_lgd_code,
        district_name: rec.district_name,
        subdistrict_lgd_code: rec.subdistrict_lgd_code,
        subdistrict_name: rec.subdistrict_name,
        admin_unit_original_name: rec.admin_unit_original_name,
        admin_unit_normalized_name: rec.admin_unit_normalized_name,
        admin_level: rec.admin_level,
        admin_unit_type: rec.admin_unit_type,
        census_2001_code: rec.census_2001_code,
        census_2011_code: rec.census_2011_code,
        snapshot_date: rec.snapshot_date,
        verification_status: rec.snapshot_status,
        record_status: rec.record_status,
        effective_from: rec.effective_from,
        effective_to: rec.effective_to,
        source_filename: rec.source_filename,
        source_sheet: rec.source_sheet,
        source_row: rec.source_row,
        source_modified_date: rec.source_modified_date,
        hierarchy_valid: rec.hierarchy_valid,
      },
    });
    unitIdByLevelCode.set(`${rec.admin_level}:${rec.lgd_code}`, row.id);
    upsertedUnits += 1;
  }

  console.log(`Upserted ${upsertedUnits} AdministrativeUnit rows in Neon PostgreSQL.`);

  // Query distinct NCRB reporting units and crosswalk via Python matcher
  const ncrbUnits = await prisma.ncrbCrimeStatistic.findMany({
    distinct: ["district_name_normalized", "reporting_unit", "unit_type"],
    select: {
      district_name_normalized: true,
      reporting_unit: true,
      unit_type: true,
      district_lgd_code: true,
    },
  });

  const pyScript = `
import json, sys
from ml.lgd.matching import AdministrativeMatcher
from ml.lgd.evaluation import crosswalk_ncrb_units
lgd = json.load(open('ml/datasets/lgd_2024_west_bengal_cleaned.json'))
units = json.loads(sys.stdin.read())
matcher = AdministrativeMatcher(lgd)
report = crosswalk_ncrb_units(matcher, units)
open('ml/datasets/lgd_ncrb_crosswalk_report.json', 'w').write(json.dumps(report, indent=2))
print(json.dumps(report))
`;

  const pyRes = spawnSync(".venv/bin/python", ["-c", pyScript], {
    input: JSON.stringify(ncrbUnits),
    encoding: "utf8",
  });
  if (pyRes.status !== 0) {
    throw new Error(`Python crosswalk failed: ${pyRes.stderr}`);
  }

  const crosswalkReport = JSON.parse(pyRes.stdout);
  console.log("NCRB 39-unit crosswalk status_counts:", crosswalkReport.status_counts);

  let upsertedMappings = 0;
  let updatedNcrbRows = 0;

  for (const m of crosswalkReport.mappings) {
    const unitId = m.matched_lgd_code
      ? unitIdByLevelCode.get(`${m.matched_admin_level || "DISTRICT"}:${m.matched_lgd_code}`) || null
      : null;

    await prisma.administrativeMapping.upsert({
      where: {
        source_system_source_record_key_target_level: {
          source_system: "NCRB_2024",
          source_record_key: `${m.source_name}|${m.unit_type || ""}`,
          target_level: m.target_level,
        },
      },
      update: {
        source_name: m.source_name,
        source_normalized_name: m.source_normalized_name,
        source_unit_type: m.unit_type,
        administrative_unit_id: unitId,
        matched_lgd_code: m.matched_lgd_code,
        matching_method: m.matching_method,
        confidence_score: m.confidence_score,
        mapping_status: m.mapping_status,
        review_status: m.review_status,
        evidence_source: m.evidence_source,
        candidates_json: m.candidates?.length ? JSON.stringify(m.candidates) : null,
      },
      create: {
        source_system: "NCRB_2024",
        source_record_key: `${m.source_name}|${m.unit_type || ""}`,
        source_name: m.source_name,
        source_normalized_name: m.source_normalized_name,
        source_unit_type: m.unit_type,
        target_level: m.target_level,
        administrative_unit_id: unitId,
        matched_lgd_code: m.matched_lgd_code,
        matching_method: m.matching_method,
        confidence_score: m.confidence_score,
        mapping_status: m.mapping_status,
        review_status: m.review_status,
        evidence_source: m.evidence_source,
        candidates_json: m.candidates?.length ? JSON.stringify(m.candidates) : null,
      },
    });
    upsertedMappings += 1;

    // Only populate district_lgd_code for verified civil EXACT/REVIEWED matches
    if ((m.mapping_status === "EXACT" || m.mapping_status === "REVIEWED") && m.matched_lgd_code) {
      const upd = await prisma.ncrbCrimeStatistic.updateMany({
        where: {
          reporting_unit: m.source_name,
          unit_type: m.unit_type,
        },
        data: {
          district_lgd_code: String(m.matched_lgd_code),
        },
      });
      updatedNcrbRows += upd.count;
    }
  }

  console.log(`Upserted ${upsertedMappings} AdministrativeMapping rows.`);
  console.log(`Linked ${updatedNcrbRows} civil NcrbCrimeStatistic rows to district_lgd_code (police jurisdictions left NULL).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
