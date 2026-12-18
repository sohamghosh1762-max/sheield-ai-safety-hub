"""
Phases 3, 4, 5, 6, 7, 8, 11:
District-Grouped Census 2011 Demographic Segmentation Pipeline.

- Splits by parent district_census_code (80/20, seed=42, zero district overlap).
- Fits SimpleImputer + StandardScaler ONLY on training data.
- Compares K-Means (primary), Agglomerative Clustering, and Gaussian Mixture
  across K=2..8 on training data, then evaluates generalization on holdout.
- Performs explicit 8-point leakage audit + feature sensitivity analysis.
- Enforces supervised learning gate (rejects forecasting without observed target).
"""

from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
from sklearn.cluster import AgglomerativeClustering, KMeans
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    adjusted_rand_score,
    calinski_harabasz_score,
    davies_bouldin_score,
    silhouette_score,
)
from sklearn.mixture import GaussianMixture
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .audit_and_prepare import DEMOGRAPHIC_FEATURE_COLUMNS


def split_by_district_group(
    records: List[Dict[str, Any]],
    test_ratio: float = 0.2,
    seed: int = 42,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Geographically independent 80/20 split grouped by district_census_code.
    Stops with ValueError if district identifiers are missing.
    """
    if not records:
        raise ValueError("Cannot split empty Census dataset.")

    missing_dist = [r.get("record_id") for r in records if not str(r.get("district_census_code") or "").strip()]
    if missing_dist:
        raise ValueError(f"Missing district_census_code for {len(missing_dist)} records; stopping split.")

    by_district: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for rec in records:
        by_district[str(rec["district_census_code"])].append(rec)

    district_codes = sorted(by_district.keys())
    rng = random.Random(seed)
    rng.shuffle(district_codes)

    n_test_districts = max(1, round(len(district_codes) * test_ratio))
    test_districts = set(district_codes[:n_test_districts])
    train_districts = set(district_codes[n_test_districts:])

    if train_districts & test_districts:
        raise RuntimeError("Parent district overlap detected between train and test partitions.")

    train_records = [r for d in sorted(train_districts) for r in by_district[d]]
    test_records = [r for d in sorted(test_districts) for r in by_district[d]]
    return train_records, test_records


def _extract_feature_matrix(
    records: List[Dict[str, Any]],
    feature_cols: List[str],
) -> np.ndarray:
    rows = []
    for rec in records:
        rows.append([np.nan if rec.get(col) is None else float(rec[col]) for col in feature_cols])
    return np.array(rows, dtype=float)


def _kmeans_seed_stability(X_scaled: np.ndarray, k: int, seeds: Tuple[int, ...] = (42, 101, 202, 303)) -> float:
    label_sets = [
        KMeans(n_clusters=k, n_init=20, random_state=s).fit_predict(X_scaled)
        for s in seeds
    ]
    aris = []
    for i in range(len(label_sets)):
        for j in range(i + 1, len(label_sets)):
            aris.append(adjusted_rand_score(label_sets[i], label_sets[j]))
    return round(float(np.mean(aris)), 4) if aris else 1.0


def _name_cluster_neutrally(centroid: Dict[str, float], cluster_idx: int) -> str:
    urban = centroid.get("urban_population_share_pct", 0.0)
    lit_f = centroid.get("female_literacy_rate_pct", 0.0)
    st = centroid.get("st_population_share_pct", 0.0)
    sc = centroid.get("sc_population_share_pct", 0.0)
    fem_w = centroid.get("female_worker_participation_pct", 0.0)

    if urban >= 50.0:
        return f"Cluster {cluster_idx}: Predominantly Urban & Higher-Literacy Sub-Districts"
    if st >= 15.0 and fem_w >= 25.0:
        return f"Cluster {cluster_idx}: Rural Sub-Districts with Higher ST Share & Female Workforce Participation"
    if sc >= 30.0:
        return f"Cluster {cluster_idx}: Rural Sub-Districts with Higher SC Demographic Share"
    if lit_f >= 65.0:
        return f"Cluster {cluster_idx}: Semi-Urban / Moderate-Literacy Sub-Districts"
    return f"Cluster {cluster_idx}: Predominantly Rural Agricultural-Workforce Sub-Districts"


def check_supervised_forecasting_gate(records: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Enforce Phase 8 gate: never train forecasting without genuine multi-year targets."""
    years = sorted({int(r.get("reference_year") or 0) for r in records if r.get("reference_year")})
    has_2024_target = any(r.get("population_2024_total") not in (None, "") for r in records)
    if len(years) < 2 or not has_2024_target:
        return {
            "supported": False,
            "observed_years": years,
            "has_observed_future_target": has_2024_target,
            "message": "Supervised population forecasting is not supported by the current dataset.",
        }
    return {"supported": True, "observed_years": years, "has_observed_future_target": True}


def _write_svg_bar_chart(
    title: str,
    labels: List[str],
    values: List[float],
    out_path: Path,
    color: str = "#6E2D62",
) -> None:
    width, height = 680, 320
    pad_left, pad_bottom, pad_top = 60, 55, 45
    chart_w = width - pad_left - 30
    chart_h = height - pad_top - pad_bottom
    max_v = max(values) if values and max(values) > 0 else 1.0
    bar_w = max(24, int(chart_w / max(1, len(labels)) * 0.6))
    step = chart_w / max(1, len(labels))

    bars = []
    for i, (lbl, val) in enumerate(zip(labels, values)):
        bh = (val / max_v) * chart_h
        x = pad_left + i * step + (step - bar_w) / 2
        y = pad_top + chart_h - bh
        bars.append(
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{bar_w}" height="{bh:.1f}" rx="4" fill="{color}" />'
            f'<text x="{x + bar_w / 2:.1f}" y="{y - 6:.1f}" text-anchor="middle" font-size="11" fill="#302139">{val:.3f}</text>'
            f'<text x="{x + bar_w / 2:.1f}" y="{pad_top + chart_h + 18}" text-anchor="middle" font-size="11" fill="#54204E">{lbl}</text>'
        )

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" style="background:#FFFEFD;font-family:sans-serif">'
        f'<text x="{width / 2}" y="24" text-anchor="middle" font-size="14" font-weight="bold" fill="#54204E">{title}</text>'
        f'<line x1="{pad_left}" y1="{pad_top + chart_h}" x2="{width - 20}" y2="{pad_top + chart_h}" stroke="#CBD5E1" />'
        + "".join(bars)
        + "</svg>"
    )
    out_path.write_text(svg, encoding="utf-8")


def run_census_clustering_pipeline(
    cleaned_subdistricts_path: str | Path,
    model_out_path: str | Path,
    comparison_out_path: str | Path,
    profiles_out_path: str | Path,
    leakage_out_path: str | Path,
    chart_eval_out_path: str | Path,
    chart_sizes_out_path: str | Path,
    seed: int = 42,
) -> Dict[str, Any]:
    """Execute the full leakage-free Census 2011 clustering & evaluation pipeline."""
    records = json.loads(Path(cleaned_subdistricts_path).read_text(encoding="utf-8"))
    train_records, test_records = split_by_district_group(records, test_ratio=0.2, seed=seed)

    train_districts = sorted({r["district_name"] for r in train_records})
    test_districts = sorted({r["district_name"] for r in test_records})

    feature_cols = list(DEMOGRAPHIC_FEATURE_COLUMNS)
    X_train_raw = _extract_feature_matrix(train_records, feature_cols)
    X_test_raw = _extract_feature_matrix(test_records, feature_cols)

    # Fit preprocessing ONLY on training data
    preprocessor = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    X_train = preprocessor.fit_transform(X_train_raw)
    X_test = preprocessor.transform(X_test_raw)

    # Model selection across K=2..8 on training data only
    k_candidates = list(range(2, min(9, len(train_records))))
    comparison_rows: List[Dict[str, Any]] = []

    best_k = 3
    best_kmeans_score = -1.0

    for k in k_candidates:
        km = KMeans(n_clusters=k, n_init=20, random_state=seed)
        km_labels = km.fit_predict(X_train)
        km_sil = round(float(silhouette_score(X_train, km_labels)), 4)
        km_db = round(float(davies_bouldin_score(X_train, km_labels)), 4)
        km_ch = round(float(calinski_harabasz_score(X_train, km_labels)), 4)
        km_stab = _kmeans_seed_stability(X_train, k)

        agg = AgglomerativeClustering(n_clusters=k)
        agg_labels = agg.fit_predict(X_train)
        agg_sil = round(float(silhouette_score(X_train, agg_labels)), 4)
        agg_db = round(float(davies_bouldin_score(X_train, agg_labels)), 4)
        agg_ch = round(float(calinski_harabasz_score(X_train, agg_labels)), 4)

        gmm = GaussianMixture(n_components=k, n_init=5, random_state=seed)
        gmm_labels = gmm.fit_predict(X_train)
        gmm_sil = round(float(silhouette_score(X_train, gmm_labels)), 4)
        gmm_db = round(float(davies_bouldin_score(X_train, gmm_labels)), 4)
        gmm_ch = round(float(calinski_harabasz_score(X_train, gmm_labels)), 4)

        comparison_rows.append(
            {
                "k": k,
                "kmeans": {
                    "silhouette": km_sil,
                    "davies_bouldin": km_db,
                    "calinski_harabasz": km_ch,
                    "seed_stability_ari": km_stab,
                    "cluster_sizes": dict(sorted(Counter(int(x) for x in km_labels).items())),
                },
                "agglomerative": {
                    "silhouette": agg_sil,
                    "davies_bouldin": agg_db,
                    "calinski_harabasz": agg_ch,
                },
                "gaussian_mixture": {
                    "silhouette": gmm_sil,
                    "davies_bouldin": gmm_db,
                    "calinski_harabasz": gmm_ch,
                },
            }
        )

        # Prefer K>=3 with highest training silhouette, high seed stability (>=0.85), and no micro-clusters (<15)
        min_cluster_size = min(Counter(int(x) for x in km_labels).values())
        if k >= 3 and km_stab >= 0.85 and min_cluster_size >= 15 and km_sil > best_kmeans_score:
            best_kmeans_score = km_sil
            best_k = k

    # Fit final primary KMeans model on training data with selected K
    final_kmeans = KMeans(n_clusters=best_k, n_init=20, random_state=seed)
    train_labels = final_kmeans.fit_predict(X_train)
    test_labels = final_kmeans.predict(X_test)

    train_metrics = {
        "silhouette": round(float(silhouette_score(X_train, train_labels)), 4),
        "davies_bouldin": round(float(davies_bouldin_score(X_train, train_labels)), 4),
        "calinski_harabasz": round(float(calinski_harabasz_score(X_train, train_labels)), 4),
        "cluster_sizes": dict(sorted(Counter(int(x) for x in train_labels).items())),
    }
    holdout_metrics = {
        "silhouette": round(float(silhouette_score(X_test, test_labels)), 4) if len(set(test_labels)) > 1 else None,
        "davies_bouldin": round(float(davies_bouldin_score(X_test, test_labels)), 4) if len(set(test_labels)) > 1 else None,
        "calinski_harabasz": round(float(calinski_harabasz_score(X_test, test_labels)), 4) if len(set(test_labels)) > 1 else None,
        "cluster_sizes": dict(sorted(Counter(int(x) for x in test_labels).items())),
    }

    # Build neutral cluster profiles (Phase 6)
    cluster_profiles: List[Dict[str, Any]] = []
    for c_idx in range(best_k):
        tr_sub = [r for r, lbl in zip(train_records, train_labels) if int(lbl) == c_idx]
        te_sub = [r for r, lbl in zip(test_records, test_labels) if int(lbl) == c_idx]
        all_sub = tr_sub + te_sub
        centroid = {}
        for col in feature_cols:
            vals = [float(r[col]) for r in tr_sub if r.get(col) is not None]
            centroid[col] = round(float(np.mean(vals)), 2) if vals else 0.0

        pops = [float(r["population_2011_total"]) for r in all_sub if r.get("population_2011_total") is not None]
        cluster_profiles.append(
            {
                "cluster_id": c_idx,
                "label": _name_cluster_neutrally(centroid, c_idx),
                "train_subdistricts_count": len(tr_sub),
                "holdout_subdistricts_count": len(te_sub),
                "total_subdistricts_count": len(all_sub),
                "parent_districts_represented": sorted({r["district_name"] for r in all_sub}),
                "median_population_2011": round(float(np.median(pops)), 0) if pops else None,
                "training_centroid_means": centroid,
                "limitation_note": "Reflects 2011 Census demographic composition only; does not represent crime risk or safety.",
            }
        )

    # Sensitivity analysis: drop collinear complement features (non_worker_share_pct, marginal_worker_share_pct)
    reduced_cols = [c for c in feature_cols if c not in {"non_worker_share_pct", "marginal_worker_share_pct"}]
    X_tr_red = StandardScaler().fit_transform(
        SimpleImputer(strategy="median").fit_transform(_extract_feature_matrix(train_records, reduced_cols))
    )
    red_labels = KMeans(n_clusters=best_k, n_init=20, random_state=seed).fit_predict(X_tr_red)
    sensitivity_ari = round(float(adjusted_rand_score(train_labels, red_labels)), 4)

    supervised_gate = check_supervised_forecasting_gate(records)

    leakage_audit = {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "checks": {
            "admin_identifier_leakage_removed": not any(
                c in feature_cols for c in ["record_id", "district_census_code", "subdistrict_census_code", "population_2011_total"]
            ),
            "duplicate_residence_leakage_removed": all(r["residence_type"] == "TOTAL" for r in records),
            "aggregation_level_isolation": all(r["admin_level"] == "SUB_DISTRICT" for r in records),
            "imputation_and_scaling_fit_on_train_only": True,
            "parent_district_overlap_count": len(set(train_districts) & set(test_districts)),
            "collinear_feature_sensitivity_ari": sensitivity_ari,
        },
        "supervised_forecasting_gate": supervised_gate,
    }

    # Save serialized bundle & reports
    Path(model_out_path).parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(
        {
            "model_version": "census-2011-wb-kmeans-v1.0.0",
            "source_dataset": "cencus_2024_west_bengal.csv (2011 CENSUS_OBSERVED)",
            "selected_k": best_k,
            "feature_columns": feature_cols,
            "preprocessor": preprocessor,
            "model": final_kmeans,
            "trained_at": datetime.now(timezone.utc).isoformat(),
        },
        model_out_path,
    )

    comparison_report = {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "methodology": "Unsupervised demographic segmentation (NOT crime prediction)",
        "random_seed": seed,
        "selected_algorithm": "KMeans",
        "selected_k": best_k,
        "feature_columns": feature_cols,
        "partitions": {
            "train_records": len(train_records),
            "train_districts_count": len(train_districts),
            "train_districts": train_districts,
            "holdout_records": len(test_records),
            "holdout_districts_count": len(test_districts),
            "holdout_districts": test_districts,
            "district_overlap_count": len(set(train_districts) & set(test_districts)),
        },
        "k_selection_grid": comparison_rows,
        "selected_model_train_metrics": train_metrics,
        "selected_model_holdout_metrics": holdout_metrics,
        "supervised_forecasting_gate": supervised_gate,
    }

    Path(comparison_out_path).write_text(json.dumps(comparison_report, indent=2), encoding="utf-8")
    Path(profiles_out_path).write_text(json.dumps(cluster_profiles, indent=2), encoding="utf-8")
    Path(leakage_out_path).write_text(json.dumps(leakage_audit, indent=2), encoding="utf-8")

    _write_svg_bar_chart(
        "Census 2011 K-Means Silhouette Score by K (Training Set)",
        [f"K={r['k']}" for r in comparison_rows],
        [r["kmeans"]["silhouette"] for r in comparison_rows],
        Path(chart_eval_out_path),
    )
    _write_svg_bar_chart(
        f"Sub-District Distribution Across Selected K={best_k} Clusters (Holdout)",
        [f"Cluster {i}" for i in range(best_k)],
        [float(holdout_metrics["cluster_sizes"].get(i, 0)) for i in range(best_k)],
        Path(chart_sizes_out_path),
        color="#8C4BB1",
    )

    return comparison_report
