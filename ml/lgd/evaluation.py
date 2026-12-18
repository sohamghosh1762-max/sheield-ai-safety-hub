"""
Phase 4 & Phase 5: Controlled Mapping-Validation Experiment (80/20 Entity Split),
Evaluation Metrics, and NCRB 39-Unit Crosswalk.

Important:
- Splits by entity_group_id (not individual rows) with fixed random seed=42.
- Keeps all aliases of the same entity in the same partition to prevent leakage.
- Reports fuzzy candidate top-3 recall separately from verified match accuracy.
"""

from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .matching import AdministrativeMatcher

ALL_STATUSES = ["EXACT", "REVIEWED", "CANDIDATE", "AMBIGUOUS", "UNMATCHED", "EXCLUDED"]


def build_ground_truth_dataset() -> List[Dict[str, Any]]:
    """
    Manually reviewed ground-truth matching dataset grounded in LGD_2024_West_Bengal.csv,
    NCRB 2024 reporting units, and Census 2011 district naming.
    """
    return [
        # Exact LGD code matches
        {
            "example_id": "gt-01",
            "entity_group_id": "lgd:DISTRICT:305",
            "source_name": "Bankura",
            "target_level": "DISTRICT",
            "source_lgd_code": 305,
            "expected_status": "EXACT",
            "expected_lgd_code": 305,
            "evidence_source": "LGD_2024_CODE_VERIFIED",
        },
        {
            "example_id": "gt-02",
            "entity_group_id": "lgd:DISTRICT:309",
            "source_name": "Darjiling",
            "target_level": "DISTRICT",
            "source_lgd_code": 309,
            "expected_status": "EXACT",
            "expected_lgd_code": 309,
            "evidence_source": "LGD_2024_CODE_VERIFIED",
        },
        {
            "example_id": "gt-03",
            "entity_group_id": "lgd:SUB_DISTRICT:2325",
            "source_name": "Barasat - I",
            "target_level": "SUB_DISTRICT",
            "source_lgd_code": 2325,
            "expected_status": "EXACT",
            "expected_lgd_code": 2325,
            "evidence_source": "LGD_2024_CODE_VERIFIED",
        },
        # Exact normalized name matches (including WB spelling normalizations)
        {
            "example_id": "gt-04",
            "entity_group_id": "lgd:DISTRICT:308",
            "source_name": "Cooch Behar",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 308,
            "evidence_source": "NCRB_2024_CIVIL_DISTRICT",
        },
        {
            "example_id": "gt-05",
            "entity_group_id": "lgd:DISTRICT:308",
            "source_name": "Coochbehar",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 308,
            "evidence_source": "NCRB_2024_REPORTING_UNIT_SPELLING",
        },
        {
            "example_id": "gt-06",
            "entity_group_id": "lgd:DISTRICT:317",
            "source_name": "Purba Medinipur",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 317,
            "evidence_source": "NCRB_2024_CIVIL_DISTRICT",
        },
        {
            "example_id": "gt-07",
            "entity_group_id": "lgd:DISTRICT:317",
            "source_name": "Purab Medinipur",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 317,
            "evidence_source": "NCRB_2024_REPORTING_UNIT_SPELLING",
        },
        {
            "example_id": "gt-08",
            "entity_group_id": "lgd:DISTRICT:317",
            "source_name": "East Midnapore",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 317,
            "evidence_source": "WB_GAZETTE_ALIAS",
        },
        {
            "example_id": "gt-09",
            "entity_group_id": "lgd:DISTRICT:315",
            "source_name": "Kolkata",
            "target_level": "DISTRICT",
            "unit_type": "City",
            "expected_status": "EXACT",
            "expected_lgd_code": 315,
            "evidence_source": "NCRB_2024_CITY_UNIT",
        },
        {
            "example_id": "gt-10",
            "entity_group_id": "lgd:DISTRICT:315",
            "source_name": "Calcutta",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 315,
            "evidence_source": "HISTORICAL_NAME_ALIAS",
        },
        {
            "example_id": "gt-11",
            "entity_group_id": "lgd:DISTRICT:313",
            "source_name": "Haora",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 313,
            "evidence_source": "CENSUS_2011_SPELLING",
        },
        {
            "example_id": "gt-12",
            "entity_group_id": "lgd:DISTRICT:312",
            "source_name": "Hugli",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 312,
            "evidence_source": "CENSUS_2011_SPELLING",
        },
        {
            "example_id": "gt-13",
            "entity_group_id": "lgd:DISTRICT:303",
            "source_name": "North Twenty Four Parganas",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 303,
            "evidence_source": "CENSUS_2011_ALIAS",
        },
        {
            "example_id": "gt-14",
            "entity_group_id": "lgd:DISTRICT:303",
            "source_name": "24 Parganas North",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 303,
            "evidence_source": "CENSUS_2011_ALIAS",
        },
        {
            "example_id": "gt-15",
            "entity_group_id": "lgd:DISTRICT:304",
            "source_name": "South 24 Parganas",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 304,
            "evidence_source": "LGD_WB_DISTRICT_ALIAS_2024",
        },
        {
            "example_id": "gt-16",
            "entity_group_id": "lgd:DISTRICT:318",
            "source_name": "Midnapore West",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 318,
            "evidence_source": "WB_GAZETTE_ALIAS",
        },
        {
            "example_id": "gt-17",
            "entity_group_id": "lgd:DISTRICT:321",
            "source_name": "Puruliya",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 321,
            "evidence_source": "CENSUS_2011_SPELLING",
        },
        {
            "example_id": "gt-18",
            "entity_group_id": "lgd:DISTRICT:311",
            "source_name": "North Dinajpur",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 311,
            "evidence_source": "ENGLISH_TRANSLATION_ALIAS",
        },
        {
            "example_id": "gt-19",
            "entity_group_id": "lgd:DISTRICT:310",
            "source_name": "South Dinajpur",
            "target_level": "DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 310,
            "evidence_source": "ENGLISH_TRANSLATION_ALIAS",
        },
        {
            "example_id": "gt-20",
            "entity_group_id": "lgd:DISTRICT:664",
            "source_name": "Alipurduar",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 664,
            "evidence_source": "NCRB_2024_CIVIL_DISTRICT",
        },
        {
            "example_id": "gt-21",
            "entity_group_id": "lgd:DISTRICT:702",
            "source_name": "Kalimpong",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 702,
            "evidence_source": "NCRB_2024_CIVIL_DISTRICT",
        },
        {
            "example_id": "gt-22",
            "entity_group_id": "lgd:DISTRICT:703",
            "source_name": "Jhargram",
            "target_level": "DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 703,
            "evidence_source": "NCRB_2024_CIVIL_DISTRICT",
        },
        {
            "example_id": "gt-23",
            "entity_group_id": "lgd:SUB_DISTRICT:2218",
            "source_name": "Englishbazar",
            "target_level": "SUB_DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 2218,
            "evidence_source": "WB_SUBDISTRICT_SPELLING",
        },
        {
            "example_id": "gt-24",
            "entity_group_id": "lgd:SUB_DISTRICT:2264",
            "source_name": "Bolpur",
            "target_level": "SUB_DISTRICT",
            "expected_status": "REVIEWED",
            "expected_lgd_code": 2264,
            "evidence_source": "COMMON_SHORT_NAME",
        },
        {
            "example_id": "gt-25",
            "entity_group_id": "lgd:SUB_DISTRICT:2332",
            "source_name": "Rajarhat",
            "target_level": "SUB_DISTRICT",
            "expected_status": "EXACT",
            "expected_lgd_code": 2332,
            "evidence_source": "LGD_2024_SUBDISTRICT",
        },
        # Ambiguous cases (Sankrail duplicate sub-district; historical Bardhaman split)
        {
            "example_id": "gt-26",
            "entity_group_id": "lgd:SUB_DISTRICT:sankrail_ambiguous",
            "source_name": "Sankrail",
            "target_level": "SUB_DISTRICT",
            "expected_status": "AMBIGUOUS",
            "expected_lgd_code": None,
            "evidence_source": "LGD_2024_DUPLICATE_SUBDISTRICT_NAME",
        },
        {
            "example_id": "gt-27",
            "entity_group_id": "lgd:SUB_DISTRICT:2404",
            "source_name": "Sankrail",
            "target_level": "SUB_DISTRICT",
            "parent_district_name": "Howrah",
            "expected_status": "EXACT",
            "expected_lgd_code": 2404,
            "evidence_source": "LGD_2024_PARENT_DISAMBIGUATED",
        },
        {
            "example_id": "gt-28",
            "entity_group_id": "lgd:SUB_DISTRICT:2459",
            "source_name": "Sankrail",
            "target_level": "SUB_DISTRICT",
            "parent_district_name": "Jhargram",
            "expected_status": "EXACT",
            "expected_lgd_code": 2459,
            "evidence_source": "LGD_2024_PARENT_DISAMBIGUATED",
        },
        {
            "example_id": "gt-29",
            "entity_group_id": "census:HISTORICAL_SPLIT:bardhaman",
            "source_name": "Barddhaman",
            "target_level": "DISTRICT",
            "expected_status": "AMBIGUOUS",
            "expected_lgd_code": None,
            "evidence_source": "CENSUS_2011_PRE_2017_SPLIT",
        },
        # Fuzzy candidate generation cases (typos -> CANDIDATE, never auto-accepted)
        {
            "example_id": "gt-30",
            "entity_group_id": "fuzzy:DISTRICT:307",
            "source_name": "Birbhoom",
            "target_level": "DISTRICT",
            "expected_status": "CANDIDATE",
            "expected_lgd_code": 307,
            "evidence_source": "TYPO_CANDIDATE_ONLY",
        },
        {
            "example_id": "gt-31",
            "entity_group_id": "fuzzy:DISTRICT:319",
            "source_name": "Murshidabaad",
            "target_level": "DISTRICT",
            "expected_status": "CANDIDATE",
            "expected_lgd_code": 319,
            "evidence_source": "TYPO_CANDIDATE_ONLY",
        },
        # Police jurisdictions (MUST be EXCLUDED, never auto-mapped to civil district)
        {
            "example_id": "gt-32",
            "entity_group_id": "ncrb:POLICE:bidhannagar_pc",
            "source_name": "Bidhannagar PC",
            "target_level": "DISTRICT",
            "unit_type": "Commissionerate",
            "expected_status": "EXCLUDED",
            "expected_lgd_code": None,
            "evidence_source": "NCRB_2024_COMMISSIONERATE",
        },
        {
            "example_id": "gt-33",
            "entity_group_id": "ncrb:POLICE:barrackpore_pc",
            "source_name": "Barrackpore PC",
            "target_level": "DISTRICT",
            "unit_type": "Commissionerate",
            "expected_status": "EXCLUDED",
            "expected_lgd_code": None,
            "evidence_source": "NCRB_2024_COMMISSIONERATE",
        },
        {
            "example_id": "gt-34",
            "entity_group_id": "ncrb:POLICE:barasat_pd",
            "source_name": "Barasat",
            "target_level": "DISTRICT",
            "unit_type": "Police District",
            "expected_status": "EXCLUDED",
            "expected_lgd_code": None,
            "evidence_source": "NCRB_2024_POLICE_DISTRICT",
        },
        {
            "example_id": "gt-35",
            "entity_group_id": "ncrb:POLICE:howrah_grp",
            "source_name": "Howrah GRP",
            "target_level": "DISTRICT",
            "unit_type": "GRP (Railway Police)",
            "expected_status": "EXCLUDED",
            "expected_lgd_code": None,
            "evidence_source": "NCRB_2024_RAILWAY_POLICE",
        },
        {
            "example_id": "gt-36",
            "entity_group_id": "ncrb:POLICE:hooghly_rural",
            "source_name": "Hooghly Rural",
            "target_level": "DISTRICT",
            "unit_type": "Rural Police",
            "expected_status": "EXCLUDED",
            "expected_lgd_code": None,
            "evidence_source": "NCRB_2024_RURAL_POLICE",
        },
        # Unmatched (non-WB or non-existent units)
        {
            "example_id": "gt-37",
            "entity_group_id": "unmatched:patna",
            "source_name": "Patna",
            "target_level": "DISTRICT",
            "expected_status": "UNMATCHED",
            "expected_lgd_code": None,
            "evidence_source": "OUT_OF_STATE_DISTRICT",
        },
        {
            "example_id": "gt-38",
            "entity_group_id": "unmatched:unknown_sector",
            "source_name": "Unknown Fictional Subdivision",
            "target_level": "SUB_DISTRICT",
            "expected_status": "UNMATCHED",
            "expected_lgd_code": None,
            "evidence_source": "NON_EXISTENT_UNIT",
        },
    ]


def split_ground_truth_by_entity(
    examples: List[Dict[str, Any]],
    test_ratio: float = 0.2,
    seed: int = 42,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Split reviewed examples by entity_group_id so aliases/variants of the same
    entity never leak across training/reference and holdout testing partitions.
    """
    groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for ex in examples:
        groups[ex["entity_group_id"]].append(ex)

    entity_ids = sorted(groups.keys())
    rng = random.Random(seed)
    rng.shuffle(entity_ids)

    test_group_count = max(1, round(len(entity_ids) * test_ratio))
    test_entities = set(entity_ids[:test_group_count])
    train_entities = set(entity_ids[test_group_count:])

    overlap = train_entities & test_entities
    if overlap:
        raise RuntimeError(f"Entity leakage detected across split: {overlap}")

    train_examples = [ex for eid in sorted(train_entities) for ex in groups[eid]]
    test_examples = [ex for eid in sorted(test_entities) for ex in groups[eid]]
    return train_examples, test_examples


def evaluate_matcher(
    matcher: AdministrativeMatcher,
    examples: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Evaluate matching engine on a dataset and return full metrics & confusion matrix."""
    total = len(examples)
    exact_verified_expected = 0
    exact_verified_correct = 0

    status_correct = 0
    tp = 0
    fp = 0
    fn = 0
    tn = 0

    ambiguous_count = 0
    unmatched_count = 0
    excluded_count = 0

    fuzzy_eval_total = 0
    fuzzy_top3_hits = 0

    confusion: Dict[str, Dict[str, int]] = {
        exp: {pred: 0 for pred in ALL_STATUSES} for exp in ALL_STATUSES
    }
    errors: List[Dict[str, Any]] = []

    positive_statuses = {"EXACT", "REVIEWED"}

    for ex in examples:
        res = matcher.match(
            source_name=ex["source_name"],
            target_level=ex["target_level"],
            source_lgd_code=ex.get("source_lgd_code"),
            unit_type=ex.get("unit_type"),
            parent_district_name=ex.get("parent_district_name"),
            evidence_source=ex.get("evidence_source", "GROUND_TRUTH"),
        )
        exp_status = ex["expected_status"]
        pred_status = res["mapping_status"]
        exp_code = ex.get("expected_lgd_code")
        pred_code = res.get("matched_lgd_code")

        confusion[exp_status][pred_status] += 1

        if pred_status == exp_status:
            status_correct += 1
        if pred_status == "AMBIGUOUS":
            ambiguous_count += 1
        if pred_status == "UNMATCHED":
            unmatched_count += 1
        if pred_status == "EXCLUDED":
            excluded_count += 1

        if exp_status in positive_statuses:
            exact_verified_expected += 1
            if pred_status == exp_status and pred_code == exp_code:
                exact_verified_correct += 1

        exp_pos = exp_status in positive_statuses
        pred_pos = pred_status in positive_statuses
        if exp_pos and pred_pos and pred_code == exp_code:
            tp += 1
        elif pred_pos and (not exp_pos or pred_code != exp_code):
            fp += 1
            errors.append({"example_id": ex["example_id"], "expected": ex, "predicted": res, "type": "FALSE_POSITIVE"})
        elif exp_pos and not pred_pos:
            fn += 1
            errors.append({"example_id": ex["example_id"], "expected": ex, "predicted": res, "type": "FALSE_NEGATIVE"})
        else:
            tn += 1
            if pred_status != exp_status:
                errors.append({"example_id": ex["example_id"], "expected": ex, "predicted": res, "type": "STATUS_MISMATCH"})

        if exp_status == "CANDIDATE" and exp_code is not None:
            fuzzy_eval_total += 1
            top3_codes = [c.get("lgd_code") for c in res.get("candidates", [])[:3]]
            if exp_code in top3_codes:
                fuzzy_top3_hits += 1

    precision = round(tp / (tp + fp), 4) if (tp + fp) else 0.0
    recall = round(tp / (tp + fn), 4) if (tp + fn) else 0.0
    f1 = round((2 * precision * recall) / (precision + recall), 4) if (precision + recall) else 0.0

    return {
        "total_examples": total,
        "exact_match_accuracy": round(exact_verified_correct / exact_verified_expected, 4)
        if exact_verified_expected
        else 0.0,
        "overall_status_accuracy": round(status_correct / total, 4) if total else 0.0,
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "true_positives": tp,
        "false_positives": fp,
        "false_negatives": fn,
        "true_negatives": tn,
        "ambiguous_match_rate": round(ambiguous_count / total, 4) if total else 0.0,
        "unmatched_record_rate": round(unmatched_count / total, 4) if total else 0.0,
        "excluded_rate": round(excluded_count / total, 4) if total else 0.0,
        "fuzzy_candidate_top3_recall": round(fuzzy_top3_hits / fuzzy_eval_total, 4)
        if fuzzy_eval_total
        else None,
        "fuzzy_candidate_eval_count": fuzzy_eval_total,
        "confusion_matrix": confusion,
        "error_analysis": errors,
    }


def crosswalk_ncrb_units(
    matcher: AdministrativeMatcher,
    ncrb_units: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Crosswalk NCRB reporting units against LGD, keeping police jurisdictions EXCLUDED."""
    results: List[Dict[str, Any]] = []
    status_counts: Counter[str] = Counter()

    for unit in ncrb_units:
        res = matcher.match(
            source_name=unit["reporting_unit"],
            target_level="DISTRICT",
            source_lgd_code=unit.get("district_lgd_code"),
            unit_type=unit.get("unit_type"),
            evidence_source="NCRB_2024_WEST_BENGAL",
        )
        res["district_name_normalized"] = unit.get("district_name_normalized")
        status_counts[res["mapping_status"]] += 1
        results.append(res)

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_ncrb_units": len(ncrb_units),
        "status_counts": dict(status_counts),
        "mappings": results,
    }


def run_lgd_evaluation_pipeline(
    cleaned_lgd_path: str | Path,
    ground_truth_out: str | Path,
    eval_report_out: str | Path,
    seed: int = 42,
) -> Dict[str, Any]:
    """Run full 80/20 entity-grouped split evaluation and save JSON artifacts."""
    lgd_records = json.loads(Path(cleaned_lgd_path).read_text(encoding="utf-8"))
    matcher = AdministrativeMatcher(lgd_records)

    gt = build_ground_truth_dataset()
    train_set, test_set = split_ground_truth_by_entity(gt, test_ratio=0.2, seed=seed)

    train_entities = sorted({e["entity_group_id"] for e in train_set})
    test_entities = sorted({e["entity_group_id"] for e in test_set})

    train_eval = evaluate_matcher(matcher, train_set)
    test_eval = evaluate_matcher(matcher, test_set)

    Path(ground_truth_out).parent.mkdir(parents=True, exist_ok=True)
    Path(ground_truth_out).write_text(json.dumps(gt, indent=2), encoding="utf-8")

    report = {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "methodology": "Controlled reference-matching validation (NOT supervised crime prediction)",
        "random_seed": seed,
        "split_strategy": "80/20 grouped by entity_group_id (zero entity leakage)",
        "total_ground_truth_examples": len(gt),
        "total_entity_groups": len(train_entities) + len(test_entities),
        "train_reference_count": len(train_set),
        "train_entity_groups": len(train_entities),
        "holdout_test_count": len(test_set),
        "holdout_entity_groups": len(test_entities),
        "entity_overlap_count": len(set(train_entities) & set(test_entities)),
        "train_reference_metrics": train_eval,
        "holdout_test_metrics": test_eval,
    }
    Path(eval_report_out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report
