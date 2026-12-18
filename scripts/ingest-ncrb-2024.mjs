import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const cleanedPath = path.resolve(process.cwd(), "ml/datasets/ncrb_2024_cleaned.json");
if (!fs.existsSync(cleanedPath)) {
  throw new Error(`Missing cleaned NCRB JSON at ${cleanedPath}. Run ml/scripts/ingest_ncrb.py first.`);
}

const payload = JSON.parse(fs.readFileSync(cleanedPath, "utf-8"));
const { audit, records, rejected } = payload;

const db = new PrismaClient();

async function main() {
  const existingCount = await db.ncrbCrimeStatistic.count({ where: { year: 2024 } });
  let importRow = await db.datasetImport.findFirst({
    where: { source_name: "NCRB Crime in India 2024", reporting_year: 2024 },
  });

  if (!importRow) {
    importRow = await db.datasetImport.create({
      data: {
        source_name: "NCRB Crime in India 2024",
        file_format: "CSV",
        reporting_year: 2024,
        state_name: "West Bengal",
        dataset_version: audit.dataset_version || "ncrb-2024-v1.0.0",
        total_rows: audit.total_rows,
        valid_rows: audit.accepted_rows,
        duplicate_rows: audit.duplicate_rows || 0,
        rejected_rows: (rejected || []).length,
        missing_values: audit.missing_values,
        status: "IMPORTED",
      },
    });
  }

  const BATCH_SIZE = 1000;
  let insertedTotal = 0;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const batch = records.slice(i, i + BATCH_SIZE).map((r) => ({
      ...r,
      dataset_import_id: importRow.id,
    }));
    const res = await db.ncrbCrimeStatistic.createMany({
      data: batch,
      skipDuplicates: true,
    });
    insertedTotal += res.count;
  }

  // Upsert district-level aggregates into HistoricalCrimeRecord (never inventing street-level coords)
  const districtTotals = new Map();
  for (const r of records) {
    if (r.measurement_type !== "CASES_REPORTED") continue;
    const key = `${r.state_name}|${r.district_name_normalized}|${r.year}`;
    if (!districtTotals.has(key)) {
      districtTotals.set(key, {
        state_ut: r.state_name,
        district_city: r.district_name_normalized,
        year: r.year,
        violent_crime_count: 0,
        crimes_against_women: 0,
        kidnapping_abduction: 0,
      });
    }
    const agg = districtTotals.get(key);
    if (r.dataset_family === "District-wise Crime Against Women") {
      agg.crimes_against_women += r.count_value;
    } else if (r.dataset_family === "District-wise IPC Crimes") {
      agg.violent_crime_count += r.count_value;
    }
    if (r.crime_category.toLowerCase().includes("kidnapping")) {
      agg.kidnapping_abduction += r.count_value;
    }
  }

  let upsertedDistricts = 0;
  for (const agg of districtTotals.values()) {
    await db.historicalCrimeRecord.upsert({
      where: {
        district_city_year_geographic_level: {
          district_city: agg.district_city,
          year: agg.year,
          geographic_level: "DISTRICT",
        },
      },
      create: {
        state_ut: agg.state_ut,
        district_city: agg.district_city,
        geographic_level: "DISTRICT",
        year: agg.year,
        violent_crime_count: agg.violent_crime_count,
        crimes_against_women: agg.crimes_against_women,
        kidnapping_abduction: agg.kidnapping_abduction,
        source_attribution: "NCRB Crime in India (CII) 2024",
      },
      update: {
        violent_crime_count: agg.violent_crime_count,
        crimes_against_women: agg.crimes_against_women,
        kidnapping_abduction: agg.kidnapping_abduction,
        source_attribution: "NCRB Crime in India (CII) 2024",
      },
    });
    upsertedDistricts++;
  }

  const finalCount = await db.ncrbCrimeStatistic.count({ where: { year: 2024 } });
  console.log(
    JSON.stringify({
      ok: true,
      importId: importRow.id,
      previouslyInDb: existingCount,
      newlyInserted: insertedTotal,
      totalInDb2024: finalCount,
      upsertedDistricts,
    }),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
