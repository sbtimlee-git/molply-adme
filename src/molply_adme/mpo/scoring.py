"""Multi-Parameter Optimization (MPO) desirability scoring and end-to-end Lead Optimization pipeline."""

from __future__ import annotations

import time
from typing import Dict, List, Optional, Sequence, Tuple

from molply_adme.adme.predictor import ADMEPredictor
from molply_adme.core.models import (
    ADMEEndpointResult,
    ADMEReport,
    ModificationCandidate,
    OptimizationResult,
    PhysChemProperties,
    TargetProfilePreset,
)
from molply_adme.ligand.standardize import compute_tanimoto
from molply_adme.transform.generator import generate_modifications


def _ramp_up(val: float, bad: float, good: float) -> float:
    if val >= good:
        return 1.0
    if val <= bad:
        return 0.0
    return (val - bad) / (good - bad)


def _ramp_down(val: float, good: float, bad: float) -> float:
    if val <= good:
        return 1.0
    if val >= bad:
        return 0.0
    return (bad - val) / (bad - good)


def _trapezoid(val: float, low_bad: float, low_good: float, high_good: float, high_bad: float) -> float:
    if low_good <= val <= high_good:
        return 1.0
    if val < low_good:
        return _ramp_up(val, low_bad, low_good)
    return _ramp_down(val, high_good, high_bad)


def compute_mpo_score(
    physchem: PhysChemProperties,
    endpoints: Dict[str, ADMEEndpointResult],
    tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
) -> Tuple[float, Dict[str, float]]:
    """
    Compute composite Multi-Parameter Optimization (MPO) score (0–100) and 6-axis radar breakdown (0–100):
    - 흡수성 (Absorption)
    - 분포/BBB (Distribution)
    - 대사 안정성 (Metabolism)
    - 안전성/독성 (Safety & Tox)
    - 물리화학/약물성 (PhysChem)
    - 합성 용이성 (Synthetic Ease)
    """
    logs = endpoints["solubility_logs"].value if "solubility_logs" in endpoints else -4.0
    caco2 = endpoints["caco2"].value if "caco2" in endpoints else -5.2
    hia = endpoints["hia"].value if "hia" in endpoints else 0.7
    bioav = endpoints["bioavailability"].value if "bioavailability" in endpoints else 0.6
    pgp = endpoints["pgp_substrate"].value if "pgp_substrate" in endpoints else 0.4
    bbb = endpoints["bbb"].value if "bbb" in endpoints else 0.5
    ppb = endpoints["ppb"].value if "ppb" in endpoints else 85.0
    cyp3a4 = endpoints["cyp3a4_inh"].value if "cyp3a4_inh" in endpoints else 0.35
    cyp2d6 = endpoints["cyp2d6_inh"].value if "cyp2d6_inh" in endpoints else 0.35
    cl_hep = endpoints["clearance_hep"].value if "clearance_hep" in endpoints else 30.0
    herg = endpoints["herg"].value if "herg" in endpoints else 0.3
    ames = endpoints["ames"].value if "ames" in endpoints else 0.25
    dili = endpoints["dili"].value if "dili" in endpoints else 0.35

    # 1. Absorption axis
    logs_good = -2.5 if tpp == TargetProfilePreset.HIGH_SOLUBILITY else -3.5
    logs_bad = -5.5 if tpp == TargetProfilePreset.HIGH_SOLUBILITY else -6.5
    d_logs = _ramp_up(logs, logs_bad, logs_good)
    d_caco2 = _ramp_up(caco2, -6.2, -4.9)
    d_hia = _ramp_up(hia, 0.30, 0.85)
    d_bioav = _ramp_up(bioav, 0.25, 0.75)
    d_pgp = _ramp_down(pgp, 0.30, 0.80)
    abs_score = 100.0 * (0.35 * d_logs + 0.25 * d_caco2 + 0.15 * d_hia + 0.15 * d_bioav + 0.10 * d_pgp)

    # 2. Distribution axis
    d_ppb = _ramp_down(ppb, 80.0, 99.0)
    if tpp == TargetProfilePreset.CNS:
        d_bbb = _ramp_up(bbb, 0.25, 0.80)
        d_cns = _ramp_up(physchem.cns_mpo_score, 2.5, 5.0)
        dist_score = 100.0 * (0.50 * d_bbb + 0.35 * d_cns + 0.15 * d_ppb)
    else:
        # For non-CNS oral/IV drugs, moderate PPB and avoiding extreme lipophilic tissue trapping
        d_logd = _trapezoid(physchem.logd_74_est, -2.0, 0.0, 3.0, 5.0)
        dist_score = 100.0 * (0.50 * d_ppb + 0.50 * d_logd)

    # 3. Metabolism axis
    d_3a4 = _ramp_down(cyp3a4, 0.25, 0.80)
    d_2d6 = _ramp_down(cyp2d6, 0.25, 0.80)
    d_cl = _ramp_down(cl_hep, 20.0, 85.0)
    met_score = 100.0 * (0.35 * d_3a4 + 0.25 * d_2d6 + 0.40 * d_cl)

    # 4. Safety / Toxicity axis
    d_herg = _ramp_down(herg, 0.20, 0.75)
    d_ames = _ramp_down(ames, 0.20, 0.70)
    d_dili = _ramp_down(dili, 0.25, 0.75)
    n_pains = sum(1 for a in physchem.alerts if a.catalog == "PAINS")
    n_brenk = sum(1 for a in physchem.alerts if a.catalog == "BRENK")
    alert_pen = max(0.0, 1.0 - 0.45 * n_pains - 0.15 * n_brenk)
    tox_score = 100.0 * (0.40 * d_herg + 0.25 * d_ames + 0.20 * d_dili + 0.15 * alert_pen)

    # 5. PhysChem / Drug-likeness axis (modality-calibrated)
    if tpp == TargetProfilePreset.PROTAC:
        physchem_score = 100.0 * (physchem.protac_mpo_score / 6.0)
        sa_axis = 100.0 * _ramp_down(physchem.sa_score, 3.8, 8.2)
    elif tpp == TargetProfilePreset.CYCLIC_PEPTIDE:
        physchem_score = 100.0 * (physchem.cyclic_peptide_score / 6.0)
        sa_axis = 100.0 * _ramp_down(physchem.sa_score, 4.2, 8.8)
    elif tpp == TargetProfilePreset.MACROCYCLE:
        physchem_score = 100.0 * (
            0.22 * _ramp_down(physchem.mw, 800.0, 1150.0)
            + 0.22 * _trapezoid(physchem.clogp, -1.5, 0.5, 5.5, 7.5)
            + 0.20 * _ramp_down(physchem.tpsa, 180.0, 250.0)
            + 0.18 * _ramp_down(physchem.abbvie_mps, 12.0, 22.0)
            + 0.18 * (1.0 if physchem.is_macrocycle else 0.35)
        )
        sa_axis = 100.0 * _ramp_down(physchem.sa_score, 3.6, 8.2)
    else:
        clogp_hi = 3.2 if tpp == TargetProfilePreset.CNS else (2.8 if tpp == TargetProfilePreset.HIGH_SOLUBILITY else 3.8)
        d_clogp = _trapezoid(physchem.clogp, -1.5, 0.5, clogp_hi, clogp_hi + 2.0)
        mw_good = 380.0 if tpp == TargetProfilePreset.CNS else 460.0
        d_mw = _ramp_down(physchem.mw, mw_good, 620.0)
        d_qed = _ramp_up(physchem.qed, 0.25, 0.80)
        d_fsp3 = _ramp_up(physchem.fsp3, 0.10, 0.45)
        physchem_score = 100.0 * (0.35 * d_clogp + 0.20 * d_mw + 0.30 * d_qed + 0.15 * d_fsp3)
        sa_axis = 100.0 * _ramp_down(physchem.sa_score, 2.2, 6.2)

    axis_scores = {
        "흡수성 (Absorption)": round(abs_score, 1),
        "분포 (Distribution)": round(dist_score, 1),
        "대사 안정성 (Metabolism)": round(met_score, 1),
        "안전성 (Safety/Tox)": round(tox_score, 1),
        "물리화학 (PhysChem)": round(physchem_score, 1),
        "합성 용이성 (SA)": round(sa_axis, 1),
    }

    # Weighted composite MPO score tailored to TPP
    if tpp == TargetProfilePreset.CNS:
        weights = (0.18, 0.26, 0.18, 0.20, 0.12, 0.06)
    elif tpp == TargetProfilePreset.HIGH_SOLUBILITY:
        weights = (0.30, 0.10, 0.18, 0.20, 0.14, 0.08)
    elif tpp == TargetProfilePreset.PROTAC:
        weights = (0.26, 0.08, 0.18, 0.18, 0.24, 0.06)
    elif tpp == TargetProfilePreset.CYCLIC_PEPTIDE:
        weights = (0.28, 0.08, 0.16, 0.16, 0.26, 0.06)
    elif tpp == TargetProfilePreset.MACROCYCLE:
        weights = (0.26, 0.09, 0.18, 0.18, 0.23, 0.06)
    else:  # ORAL
        weights = (0.24, 0.10, 0.22, 0.24, 0.13, 0.07)

    vals = list(axis_scores.values())
    composite = sum(w * v for w, v in zip(weights, vals))
    return round(composite, 1), axis_scores


def _summarize_deltas(parent: ADMEReport, cand: ADMEReport) -> Tuple[Dict[str, float], List[str], List[str]]:
    """Compute key delta metrics (cand - parent) and human-readable improvement / tradeoff tags."""
    deltas: Dict[str, float] = {
        "MPO": round(cand.mpo_score - parent.mpo_score, 1),
        "cLogP": round(cand.physchem.clogp - parent.physchem.clogp, 2),
        "LogS": round(
            cand.endpoints["solubility_logs"].value - parent.endpoints["solubility_logs"].value, 2
        ),
        "TPSA": round(cand.physchem.tpsa - parent.physchem.tpsa, 1),
        "CYP3A4": round(
            cand.endpoints["cyp3a4_inh"].value - parent.endpoints["cyp3a4_inh"].value, 3
        ),
        "hERG": round(cand.endpoints["herg"].value - parent.endpoints["herg"].value, 3),
        "BBB": round(cand.endpoints["bbb"].value - parent.endpoints["bbb"].value, 3),
        "SA": round(cand.physchem.sa_score - parent.physchem.sa_score, 2),
    }

    improved: List[str] = []
    tradeoffs: List[str] = []

    if deltas["LogS"] >= 0.30:
        improved.append(f"용해도 ↑ ({deltas['LogS']:+.2f})")
    elif deltas["LogS"] <= -0.35:
        tradeoffs.append(f"용해도 ↓ ({deltas['LogS']:+.2f})")

    if deltas["cLogP"] <= -0.35 and parent.physchem.clogp > 3.0:
        improved.append(f"cLogP ↓ ({deltas['cLogP']:+.2f})")
    elif deltas["cLogP"] >= 0.50 and cand.physchem.clogp > 4.0:
        tradeoffs.append(f"cLogP ↑ ({deltas['cLogP']:+.2f})")

    if deltas["CYP3A4"] <= -0.05:
        improved.append(f"CYP3A4 위험 ↓ ({deltas['CYP3A4']:+.2f})")
    elif deltas["CYP3A4"] >= 0.08:
        tradeoffs.append(f"CYP3A4 위험 ↑ ({deltas['CYP3A4']:+.2f})")

    if deltas["hERG"] <= -0.05:
        improved.append(f"hERG 위험 ↓ ({deltas['hERG']:+.2f})")
    elif deltas["hERG"] >= 0.08:
        tradeoffs.append(f"hERG 위험 ↑ ({deltas['hERG']:+.2f})")

    if deltas["BBB"] >= 0.08:
        improved.append(f"BBB ↑ ({deltas['BBB']:+.2f})")
    elif deltas["BBB"] <= -0.10 and parent.tpp == TargetProfilePreset.CNS:
        tradeoffs.append(f"BBB ↓ ({deltas['BBB']:+.2f})")

    p_alerts = sum(1 for a in parent.physchem.alerts if a.catalog in ("PAINS", "BRENK"))
    c_alerts = sum(1 for a in cand.physchem.alerts if a.catalog in ("PAINS", "BRENK"))
    if c_alerts < p_alerts:
        improved.append("구조경고 해소")

    if deltas["SA"] >= 0.6:
        tradeoffs.append(f"합성난이도 ↑ ({deltas['SA']:+.2f})")

    return deltas, improved, tradeoffs


def optimize_molecule(
    parent_smiles: str,
    parent_name: str = "Parent",
    tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
    backend: str = "auto",
    ph: float = 7.4,
    target_categories: Optional[Sequence[str]] = None,
    locked_smarts: Optional[str] = None,
    locked_atom_indices: Optional[Sequence[int]] = None,
    include_mmp: bool = True,
    max_candidates: int = 45,
    max_sa_score: float = 6.0,
    top_k: int = 15,
) -> OptimizationResult:
    """
    End-to-end ADME Lead Optimization pipeline:
    1. Predict & diagnose Parent ADME profile
    2. Auto-select bottleneck categories if not explicitly provided
    3. Generate SMARTS + Empirical MMP Bioisostere modifications respecting Scaffold Lock
    4. Batch-repredict ADME + MPO scores and rank candidates against Parent
    """
    from molply_adme.transform.mmp_engine import generate_mmp_modifications

    t0 = time.perf_counter()
    predictor = ADMEPredictor(backend=backend)
    parent_report = predictor.predict_single(smiles=parent_smiles, name=parent_name, tpp=tpp, ph=ph)

    if target_categories is None or len(target_categories) == 0:
        auto_cats = [issue.bottleneck_key for issue in parent_report.issues]
        chosen_cats = auto_cats if auto_cats else ["lipophilicity", "solubility", "metabolism"]
    else:
        chosen_cats = list(target_categories)

    mmp_budget = max(10, max_candidates // 2) if include_mmp else 0
    smarts_budget = max_candidates - (mmp_budget // 2)

    raw_mods = generate_modifications(
        parent_smiles=parent_report.smiles,
        target_categories=chosen_cats,
        locked_smarts=locked_smarts,
        locked_atom_indices=locked_atom_indices,
        max_candidates=smarts_budget,
        max_sa_score=max_sa_score,
    )

    mmp_evidence_map: Dict[str, Dict[str, object]] = {}
    if include_mmp and len(raw_mods) < max_candidates:
        existing_smis = {m.smiles for m in raw_mods}
        mmp_mods, mmp_evidence_map = generate_mmp_modifications(
            parent_smiles=parent_report.smiles,
            target_categories=chosen_cats,
            locked_smarts=locked_smarts,
            locked_atom_indices=locked_atom_indices,
            existing_smiles=existing_smis,
            max_candidates=max(8, max_candidates - len(raw_mods)),
            max_sa_score=max_sa_score,
        )
        raw_mods = raw_mods + mmp_mods

    if not raw_mods:
        return OptimizationResult(
            parent=parent_report,
            candidates=[],
            total_generated=0,
            total_filtered=0,
            target_categories=chosen_cats,
            locked_smarts=locked_smarts,
            elapsed_seconds=round(time.perf_counter() - t0, 2),
        )

    batch_inputs = [(f"Opt_{i+1}_{m.rule_id}", m.smiles) for i, m in enumerate(raw_mods)]
    cand_reports = predictor.predict_batch(batch_inputs, tpp=tpp, ph=ph)

    ranked: List[ModificationCandidate] = []
    for mod, rep in zip(raw_mods, cand_reports):
        delta_mpo = round(rep.mpo_score - parent_report.mpo_score, 1)
        deltas, improved, tradeoffs = _summarize_deltas(parent_report, rep)
        sim = compute_tanimoto(parent_report.smiles, rep.smiles)
        ev = mmp_evidence_map.get(mod.smiles)
        ranked.append(
            ModificationCandidate(
                name=mod.rule_name,
                smiles=rep.smiles,
                rule_id=mod.rule_id,
                rule_name=mod.rule_name,
                category=mod.category,
                strategy_tag=mod.strategy_tag,
                rationale=mod.rationale,
                source_engine=str(ev["source"]) if ev else "SMARTS",
                mmp_evidence=ev,
                report=rep,
                delta_mpo=delta_mpo,
                delta_metrics=deltas,
                improved_tags=improved,
                tradeoff_tags=tradeoffs,
                tanimoto_to_parent=sim,
            )
        )

    # Sort by highest MPO improvement (tie-breaking by lower SA score & higher similarity)
    ranked.sort(key=lambda c: (-c.report.mpo_score, c.report.physchem.sa_score, -c.tanimoto_to_parent))
    top_candidates = ranked[:top_k]
    for idx, cand in enumerate(top_candidates, start=1):
        cand.rank = idx

    return OptimizationResult(
        parent=parent_report,
        candidates=top_candidates,
        total_generated=len(raw_mods),
        total_filtered=len(ranked),
        target_categories=chosen_cats,
        locked_smarts=locked_smarts,
        elapsed_seconds=round(time.perf_counter() - t0, 2),
    )
