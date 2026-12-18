"""
Phase 3: Administrative Mapping Engine.

Connects NCRB reporting units, Census 2011/projected records, and future
GeoJSON boundary features to cleaned LGD administrative units using strict
priority order:
  A. Exact LGD code match (EXACT)
  B. Exact normalized administrative name match with compatible level (EXACT / AMBIGUOUS)
  C. Reviewed alias-based name match (REVIEWED)
  D. Fuzzy candidate generation ONLY (CANDIDATE, top-3, never auto-accepted)

Police jurisdictions (Commissionerate, Police District, Rural Police, GRP)
are explicitly marked EXCLUDED and never auto-mapped to civil districts.
"""

from __future__ import annotations

import re
from collections import defaultdict
from difflib import SequenceMatcher
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .preprocessing import normalize_admin_name, parse_nullable_int

POLICE_UNIT_TYPES = {
    "commissionerate",
    "police district",
    "rural police",
    "grp (railway police)",
    "grp",
    "railway police",
}

_POLICE_NAME_RE = re.compile(
    r"(\bpc\b|\bgrp\b|\bpolice\s+district\b|\brural\s+police\b|\bcommissionerate\b)",
    re.IGNORECASE,
)

# Reviewed alias map: normalized alias -> (target_level, target_normalized_name, evidence_source)
REVIEWED_ALIASES: Dict[str, Tuple[str, str, str]] = {
    "north 24 parganas": ("DISTRICT", "north twenty four parganas", "LGD_WB_DISTRICT_ALIAS_2024"),
    "24 parganas north": ("DISTRICT", "north twenty four parganas", "CENSUS_2011_ALIAS"),
    "twenty four parganas north": ("DISTRICT", "north twenty four parganas", "CENSUS_2011_ALIAS"),
    "north twenty four parganas": ("DISTRICT", "north twenty four parganas", "LGD_WB_DISTRICT_ALIAS_2024"),
    "south 24 parganas": ("DISTRICT", "south twenty four parganas", "LGD_WB_DISTRICT_ALIAS_2024"),
    "24 parganas south": ("DISTRICT", "south twenty four parganas", "CENSUS_2011_ALIAS"),
    "twenty four parganas south": ("DISTRICT", "south twenty four parganas", "CENSUS_2011_ALIAS"),
    "south twenty four parganas": ("DISTRICT", "south twenty four parganas", "LGD_WB_DISTRICT_ALIAS_2024"),
    "midnapore east": ("DISTRICT", "purba medinipur", "WB_GAZETTE_ALIAS"),
    "east midnapore": ("DISTRICT", "purba medinipur", "WB_GAZETTE_ALIAS"),
    "east medinipur": ("DISTRICT", "purba medinipur", "WB_GAZETTE_ALIAS"),
    "medinipur east": ("DISTRICT", "purba medinipur", "WB_GAZETTE_ALIAS"),
    "midnapore west": ("DISTRICT", "paschim medinipur", "WB_GAZETTE_ALIAS"),
    "west midnapore": ("DISTRICT", "paschim medinipur", "WB_GAZETTE_ALIAS"),
    "medinipur west": ("DISTRICT", "paschim medinipur", "WB_GAZETTE_ALIAS"),
    "west medinipur": ("DISTRICT", "paschim medinipur", "WB_GAZETTE_ALIAS"),
    "calcutta": ("DISTRICT", "kolkata", "HISTORICAL_NAME_ALIAS"),
    "kolkata municipal corporation": ("DISTRICT", "kolkata", "CIVIC_ALIAS"),
    "darjiling": ("DISTRICT", "darjeeling", "CENSUS_2011_SPELLING"),
    "uttar dinajpur": ("DISTRICT", "uttar dinajpur", "LGD_WB_DISTRICT_ALIAS_2024"),
    "north dinajpur": ("DISTRICT", "uttar dinajpur", "ENGLISH_TRANSLATION_ALIAS"),
    "dakshin dinajpur": ("DISTRICT", "dakshin dinajpur", "LGD_WB_DISTRICT_ALIAS_2024"),
    "south dinajpur": ("DISTRICT", "dakshin dinajpur", "ENGLISH_TRANSLATION_ALIAS"),
    "puruliya": ("DISTRICT", "purulia", "CENSUS_2011_SPELLING"),
    "english bazar": ("SUB_DISTRICT", "english bazar", "LGD_SUBDISTRICT_ALIAS"),
    "englishbazar": ("SUB_DISTRICT", "english bazar", "WB_SUBDISTRICT_SPELLING"),
    "bolpur sriniketan": ("SUB_DISTRICT", "bolpur sriniketan", "LGD_SUBDISTRICT_ALIAS"),
    "bolpur": ("SUB_DISTRICT", "bolpur sriniketan", "COMMON_SHORT_NAME"),
}

# Historical pre-bifurcation Census 2011 districts that split into multiple LGD districts
HISTORICAL_SPLITS: Dict[str, List[str]] = {
    "bardhaman": ["purba bardhaman", "paschim bardhaman"],
    "jalpaiguri 2011": ["jalpaiguri", "alipurduar"],
}


def is_police_jurisdiction(name: Optional[str], unit_type: Optional[str] = None) -> bool:
    """Return True if unit_type or name denotes a police/railway jurisdiction."""
    ut = (unit_type or "").strip().lower()
    if ut in POLICE_UNIT_TYPES:
        return True
    if name and _POLICE_NAME_RE.search(name):
        return True
    return False


def _fuzzy_score(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    seq = SequenceMatcher(None, a, b).ratio()
    ta = set(a.split())
    tb = set(b.split())
    jaccard = len(ta & tb) / len(ta | tb) if (ta or tb) else 0.0
    return round(max(seq, 0.7 * seq + 0.3 * jaccard), 4)


class AdministrativeMatcher:
    """Deterministic + candidate-generation administrative matching engine."""

    def __init__(self, lgd_records: Iterable[Dict[str, Any]]) -> None:
        self.records: List[Dict[str, Any]] = list(lgd_records)
        self.by_level_code: Dict[Tuple[str, int], Dict[str, Any]] = {}
        self.by_level_name: Dict[Tuple[str, str], List[Dict[str, Any]]] = defaultdict(list)
        self.by_level: Dict[str, List[Dict[str, Any]]] = defaultdict(list)

        for rec in self.records:
            lvl = rec["admin_level"]
            self.by_level[lvl].append(rec)
            if rec.get("lgd_code") is not None:
                self.by_level_code[(lvl, int(rec["lgd_code"]))] = rec
            norm = rec.get("admin_unit_normalized_name") or normalize_admin_name(
                rec.get("admin_unit_original_name")
            )
            self.by_level_name[(lvl, norm)].append(rec)

    def _disambiguate_by_parent(
        self,
        candidates: List[Dict[str, Any]],
        parent_district_lgd_code: Optional[int],
        parent_district_name: Optional[str],
    ) -> List[Dict[str, Any]]:
        if len(candidates) <= 1:
            return candidates
        if parent_district_lgd_code is not None:
            filtered = [c for c in candidates if c.get("district_lgd_code") == parent_district_lgd_code]
            if filtered:
                return filtered
        if parent_district_name:
            p_norm = normalize_admin_name(parent_district_name)
            filtered = [
                c for c in candidates if normalize_admin_name(c.get("district_name")) == p_norm
            ]
            if filtered:
                return filtered
        return candidates

    def match(
        self,
        source_name: str,
        target_level: str = "DISTRICT",
        source_lgd_code: Any = None,
        unit_type: Optional[str] = None,
        parent_district_lgd_code: Any = None,
        parent_district_name: Optional[str] = None,
        evidence_source: str = "LGD_2024_WEST_BENGAL",
        fuzzy_threshold: float = 0.68,
    ) -> Dict[str, Any]:
        """Match a single source record to LGD using strict A -> B -> C -> D priority."""
        level = target_level.strip().upper()
        norm_name = normalize_admin_name(source_name)
        parsed_code = parse_nullable_int(source_lgd_code)
        parent_code = parse_nullable_int(parent_district_lgd_code)

        base_result: Dict[str, Any] = {
            "source_name": source_name,
            "source_normalized_name": norm_name,
            "source_lgd_code": parsed_code,
            "target_level": level,
            "unit_type": unit_type,
            "matched_lgd_code": None,
            "matched_lgd_name": None,
            "matched_admin_level": None,
            "matching_method": None,
            "confidence_score": 0.0,
            "mapping_status": "UNMATCHED",
            "review_status": "UNRESOLVED",
            "evidence_source": evidence_source,
            "candidates": [],
        }

        # Police / railway jurisdiction guard: never auto-map to civil districts
        if is_police_jurisdiction(source_name, unit_type):
            base_result.update(
                {
                    "matching_method": "POLICE_JURISDICTION_EXCLUSION",
                    "mapping_status": "EXCLUDED",
                    "review_status": "EXCLUDED_NON_CIVIL",
                    "evidence_source": "NCRB_JURISDICTION_SEPARATION_POLICY",
                }
            )
            return base_result

        # Priority A: Exact LGD code match with compatible level
        if parsed_code is not None:
            rec = self.by_level_code.get((level, parsed_code))
            if rec is not None:
                base_result.update(
                    {
                        "matched_lgd_code": rec["lgd_code"],
                        "matched_lgd_name": rec["admin_unit_original_name"],
                        "matched_admin_level": rec["admin_level"],
                        "matching_method": "EXACT_LGD_CODE",
                        "confidence_score": 1.0,
                        "mapping_status": "EXACT",
                        "review_status": "VERIFIED_BY_CODE",
                    }
                )
                return base_result

        # Priority B: Exact normalized name match with compatible level
        exact_matches = self.by_level_name.get((level, norm_name), [])
        if exact_matches:
            resolved = self._disambiguate_by_parent(exact_matches, parent_code, parent_district_name)
            if len(resolved) == 1:
                rec = resolved[0]
                base_result.update(
                    {
                        "matched_lgd_code": rec["lgd_code"],
                        "matched_lgd_name": rec["admin_unit_original_name"],
                        "matched_admin_level": rec["admin_level"],
                        "matching_method": "EXACT_NORMALIZED_NAME",
                        "confidence_score": 1.0,
                        "mapping_status": "EXACT",
                        "review_status": "VERIFIED_BY_NAME",
                    }
                )
                return base_result
            base_result.update(
                {
                    "matching_method": "EXACT_NORMALIZED_NAME_AMBIGUOUS",
                    "confidence_score": round(1.0 / len(resolved), 4),
                    "mapping_status": "AMBIGUOUS",
                    "review_status": "REQUIRES_PARENT_DISAMBIGUATION",
                    "candidates": [
                        {
                            "lgd_code": c["lgd_code"],
                            "name": c["admin_unit_original_name"],
                            "district_name": c.get("district_name"),
                            "district_lgd_code": c.get("district_lgd_code"),
                            "score": 1.0,
                        }
                        for c in resolved[:5]
                    ],
                }
            )
            return base_result

        # Historical split check (e.g. pre-2017 Bardhaman -> Purba & Paschim Bardhaman)
        if level == "DISTRICT" and norm_name in HISTORICAL_SPLITS:
            split_targets = HISTORICAL_SPLITS[norm_name]
            split_candidates = []
            for tgt in split_targets:
                split_candidates.extend(self.by_level_name.get(("DISTRICT", tgt), []))
            base_result.update(
                {
                    "matching_method": "HISTORICAL_BIFURCATION_SPLIT",
                    "confidence_score": 0.5,
                    "mapping_status": "AMBIGUOUS",
                    "review_status": "REQUIRES_TEMPORAL_SPLIT_REVIEW",
                    "candidates": [
                        {
                            "lgd_code": c["lgd_code"],
                            "name": c["admin_unit_original_name"],
                            "score": 0.5,
                        }
                        for c in split_candidates
                    ],
                }
            )
            return base_result

        # Priority C: Reviewed alias-based match
        alias_entry = REVIEWED_ALIASES.get(norm_name)
        if alias_entry and alias_entry[0] == level:
            _, target_norm, alias_evidence = alias_entry
            alias_matches = self.by_level_name.get((level, target_norm), [])
            resolved = self._disambiguate_by_parent(alias_matches, parent_code, parent_district_name)
            if len(resolved) == 1:
                rec = resolved[0]
                base_result.update(
                    {
                        "matched_lgd_code": rec["lgd_code"],
                        "matched_lgd_name": rec["admin_unit_original_name"],
                        "matched_admin_level": rec["admin_level"],
                        "matching_method": "REVIEWED_ALIAS",
                        "confidence_score": 0.95,
                        "mapping_status": "REVIEWED",
                        "review_status": "APPROVED_ALIAS",
                        "evidence_source": alias_evidence,
                    }
                )
                return base_result

        # Priority D: Fuzzy candidate generation ONLY (never auto-accepted)
        pool = self.by_level.get(level, [])
        if level == "SUB_DISTRICT" and (parent_code is not None or parent_district_name):
            narrowed = self._disambiguate_by_parent(pool, parent_code, parent_district_name)
            if narrowed:
                pool = narrowed

        scored: List[Tuple[float, Dict[str, Any]]] = []
        for rec in pool:
            cand_norm = rec.get("admin_unit_normalized_name") or ""
            score = _fuzzy_score(norm_name, cand_norm)
            if score >= fuzzy_threshold:
                scored.append((score, rec))
        scored.sort(key=lambda x: x[0], reverse=True)
        top3 = scored[:3]

        if top3:
            best_score = top3[0][0]
            base_result.update(
                {
                    "matching_method": "FUZZY_CANDIDATE_ONLY",
                    "confidence_score": best_score,
                    "mapping_status": "CANDIDATE",
                    "review_status": "PENDING_HUMAN_REVIEW",
                    "candidates": [
                        {
                            "lgd_code": rec["lgd_code"],
                            "name": rec["admin_unit_original_name"],
                            "district_name": rec.get("district_name"),
                            "score": sc,
                        }
                        for sc, rec in top3
                    ],
                }
            )
            return base_result

        return base_result
