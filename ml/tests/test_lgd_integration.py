import json
import unittest
from pathlib import Path

from ml.lgd.census_crosswalk import compute_crime_rate_per_lakh, crosswalk_census_records
from ml.lgd.evaluation import (
    build_ground_truth_dataset,
    evaluate_matcher,
    split_ground_truth_by_entity,
)
from ml.lgd.geojson_validation import validate_geojson_boundaries
from ml.lgd.matching import AdministrativeMatcher
from ml.lgd.preprocessing import load_and_preprocess_lgd, normalize_admin_name, parse_nullable_int

LGD_CSV_PATH = Path("ml/datasets/LGD_2024_West_Bengal.csv")


class TestLgdIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.records, cls.audit = load_and_preprocess_lgd(LGD_CSV_PATH)
        cls.matcher = AdministrativeMatcher(cls.records)

    def test_01_csv_parsing_and_unverified_status(self) -> None:
        self.assertEqual(self.audit["total_records"], 370)
        self.assertEqual(self.audit["column_count"], 21)
        self.assertEqual(self.audit["admin_level_counts"], {"STATE": 1, "DISTRICT": 23, "SUB_DISTRICT": 346})
        self.assertEqual(self.audit["snapshot_status_counts"], {"UNVERIFIED": 370})
        self.assertTrue(all(r["snapshot_status"] == "UNVERIFIED" for r in self.records))

    def test_02_missing_value_handling(self) -> None:
        self.assertIsNone(parse_nullable_int(""))
        self.assertIsNone(parse_nullable_int("NULL"))
        self.assertEqual(parse_nullable_int("19.0"), 19)
        state_row = next(r for r in self.records if r["admin_level"] == "STATE")
        self.assertIsNone(state_row["district_lgd_code"])
        self.assertIsNone(state_row["subdistrict_lgd_code"])
        missing_2011_dists = {d["district_name"] for d in self.audit["census_code_audit"]["districts_missing_census_2011"]}
        self.assertEqual(missing_2011_dists, {"Alipurduar", "Jhargram", "Kalimpong", "Paschim Bardhaman"})

    def test_03_code_uniqueness_and_hierarchy(self) -> None:
        self.assertEqual(self.audit["duplicate_codes"], [])
        self.assertEqual(self.audit["hierarchy_validation"]["valid_records"], 370)
        self.assertEqual(self.audit["hierarchy_validation"]["accuracy"], 1.0)
        self.assertEqual(self.audit["hierarchy_validation"]["orphan_subdistricts"], [])

    def test_04_name_normalization(self) -> None:
        self.assertEqual(normalize_admin_name("Coochbehar"), "cooch behar")
        self.assertEqual(normalize_admin_name("Purab Medinipur"), "purba medinipur")
        self.assertEqual(normalize_admin_name("Haora"), "howrah")
        self.assertEqual(normalize_admin_name("Hugli"), "hooghly")
        self.assertEqual(normalize_admin_name("Barasat - I"), "barasat i")

    def test_05_exact_code_and_exact_name_matching(self) -> None:
        by_code = self.matcher.match("Darjiling", target_level="DISTRICT", source_lgd_code=309)
        self.assertEqual(by_code["mapping_status"], "EXACT")
        self.assertEqual(by_code["matched_lgd_code"], 309)

        by_name = self.matcher.match("Coochbehar", target_level="DISTRICT")
        self.assertEqual(by_name["mapping_status"], "EXACT")
        self.assertEqual(by_name["matched_lgd_code"], 308)

    def test_06_fuzzy_candidate_generation_never_auto_accepted(self) -> None:
        res = self.matcher.match("Birbhoom", target_level="DISTRICT")
        self.assertEqual(res["mapping_status"], "CANDIDATE")
        self.assertEqual(res["review_status"], "PENDING_HUMAN_REVIEW")
        self.assertIsNone(res["matched_lgd_code"])
        top_codes = [c["lgd_code"] for c in res["candidates"][:3]]
        self.assertIn(307, top_codes)

    def test_07_ambiguous_match_handling(self) -> None:
        amb = self.matcher.match("Sankrail", target_level="SUB_DISTRICT")
        self.assertEqual(amb["mapping_status"], "AMBIGUOUS")
        self.assertEqual(len(amb["candidates"]), 2)

        disamb = self.matcher.match("Sankrail", target_level="SUB_DISTRICT", parent_district_name="Howrah")
        self.assertEqual(disamb["mapping_status"], "EXACT")
        self.assertEqual(disamb["matched_lgd_code"], 2404)

        split = self.matcher.match("Barddhaman", target_level="DISTRICT")
        self.assertEqual(split["mapping_status"], "AMBIGUOUS")
        self.assertEqual({c["lgd_code"] for c in split["candidates"]}, {306, 704})

    def test_08_police_jurisdiction_exclusion(self) -> None:
        for name, ut in [
            ("Bidhannagar PC", "Commissionerate"),
            ("Barasat", "Police District"),
            ("Howrah GRP", "GRP (Railway Police)"),
            ("Hooghly Rural", "Rural Police"),
        ]:
            res = self.matcher.match(name, target_level="DISTRICT", unit_type=ut)
            self.assertEqual(res["mapping_status"], "EXCLUDED", f"Failed exclusion for {name}")
            self.assertIsNone(res["matched_lgd_code"])

    def test_09_train_test_partition_isolation_and_reproducibility(self) -> None:
        gt = build_ground_truth_dataset()
        tr1, te1 = split_ground_truth_by_entity(gt, test_ratio=0.2, seed=42)
        tr2, te2 = split_ground_truth_by_entity(gt, test_ratio=0.2, seed=42)
        self.assertEqual([e["example_id"] for e in tr1], [e["example_id"] for e in tr2])
        self.assertEqual([e["example_id"] for e in te1], [e["example_id"] for e in te2])

        tr_entities = {e["entity_group_id"] for e in tr1}
        te_entities = {e["entity_group_id"] for e in te1}
        self.assertEqual(tr_entities & te_entities, set())

        test_metrics = evaluate_matcher(self.matcher, te1)
        self.assertEqual(test_metrics["false_positives"], 0)

    def test_10_census_denominator_and_geojson_validation(self) -> None:
        census_rows = crosswalk_census_records(
            self.matcher,
            [{"admin_name": "Haora", "census_year": 2011, "population": 4850029}],
        )
        self.assertEqual(census_rows[0]["matched_lgd_code"], 313)
        self.assertEqual(census_rows[0]["population_type"], "OBSERVED_2011")

        rate_info = compute_crime_rate_per_lakh(500, 2024, 4850029, 2011, "OBSERVED_2011")
        self.assertTrue(rate_info["is_historical_denominator"])
        self.assertIn("HISTORICAL_DENOMINATOR", rate_info["denominator_warning"])

        bad_geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"lgd_code": 999999, "name": "Fake"},
                    "geometry": {"type": "Polygon", "coordinates": [[[88.0, 22.0], [88.1, 22.0], [88.1, 22.1]]]},
                }
            ],
        }
        geo_res = validate_geojson_boundaries(bad_geojson, self.records)
        self.assertFalse(geo_res["ready_for_spatial_join"])
        self.assertEqual(len(geo_res["invalid_geometries"]), 1)
        self.assertEqual(len(geo_res["unmatched_features"]), 1)


if __name__ == "__main__":
    unittest.main()
