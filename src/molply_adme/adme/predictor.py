"""Unified ADME(+Tox) Prediction Engine supporting ADMET-AI (Chemprop-RDKit) and Fast RDKit Empirical QSAR."""

from __future__ import annotations

import importlib.util
import math
from typing import Dict, List, Optional, Tuple

from rdkit import Chem
from rdkit.Chem import Descriptors, rdMolDescriptors

from molply_adme.core.models import (
    ADMEEndpointResult,
    ADMEReport,
    PhysChemProperties,
    TargetProfilePreset,
)
from molply_adme.ligand.standardize import compute_physchem, detect_liability_atoms

# Cached singleton for ADMET-AI model (avoids reloading neural ensemble on every Streamlit rerun)
_ADMET_AI_MODEL = None


def is_admet_ai_available() -> bool:
    """Return True if the optional `admet_ai` package is installed."""
    return importlib.util.find_spec("admet_ai") is not None


def _get_admet_ai_model():
    global _ADMET_AI_MODEL
    if _ADMET_AI_MODEL is None:
        from admet_ai import ADMETModel  # type: ignore

        _ADMET_AI_MODEL = ADMETModel()
    return _ADMET_AI_MODEL


def _sigmoid(x: float) -> float:
    x = max(-20.0, min(20.0, x))
    return 1.0 / (1.0 + math.exp(-x))


def _status_for_range(val: float, good_lo: float, good_hi: float, warn_lo: float, warn_hi: float) -> str:
    if good_lo <= val <= good_hi:
        return "pass"
    if warn_lo <= val <= warn_hi:
        return "warn"
    return "fail"


def _status_higher_better(val: float, good: float, warn: float) -> str:
    if val >= good:
        return "pass"
    if val >= warn:
        return "warn"
    return "fail"


def _status_lower_better(val: float, good: float, warn: float) -> str:
    if val <= good:
        return "pass"
    if val <= warn:
        return "warn"
    return "fail"


def _predict_rdkit_empirical_single(
    mol: Chem.Mol,
    physchem: PhysChemProperties,
) -> Dict[str, ADMEEndpointResult]:
    """
    Fast, zero-weight empirical QSAR/MedChem ADME(+Tox) baseline.
    Uses Delaney ESOL (LogS), BOILED-Egg (HIA/BBB), Henderson-Hasselbalch LogD7.4,
    Rule-of-4 P-gp, and medicinal chemistry pharmacophore/SMARTS risk models.
    """
    mw = physchem.mw
    clogp = physchem.clogp
    logd = physchem.logd_74_est
    tpsa = physchem.tpsa
    hbd = physchem.hbd
    hba = physchem.hba
    rotb = physchem.rotatable_bonds
    arom_rings = physchem.aromatic_rings
    net_q = physchem.net_charge_ph74

    # 1. Aqueous Solubility — Delaney ESOL (J. Chem. Inf. Comput. Sci. 2004, 44, 1000)
    heavy = max(1, mol.GetNumHeavyAtoms())
    arom_atoms = sum(1 for a in mol.GetAtoms() if a.GetIsAromatic())
    ap = arom_atoms / heavy
    esol_logs = round(0.16 - 0.63 * clogp - 0.0062 * mw + 0.066 * rotb - 0.74 * ap, 2)
    # Slight solubility bonus for ionized microstates at pH 7.4
    if net_q != 0:
        esol_logs = round(esol_logs + 0.45, 2)

    # 2. Caco-2 Permeability (log Papp, 10^-6 cm/s; typical range -6.5 to -4.2)
    caco2 = round(-4.55 - 0.011 * max(0.0, tpsa - 30.0) - 0.14 * hbd - 0.08 * abs(logd - 2.0) - 0.25 * abs(net_q), 2)
    caco2 = max(-7.0, min(-4.1, caco2))

    # 3. HIA (Human Intestinal Absorption probability — BOILED-Egg ellipse approximation)
    hia_logit = 3.2 - 0.025 * max(0.0, tpsa - 95.0) - 0.45 * max(0.0, clogp - 5.2) - 0.35 * max(0.0, hbd - 4)
    hia_prob = round(_sigmoid(hia_logit), 3)

    # 4. Oral Bioavailability (F20% proxy)
    bioav_logit = 2.0 - 0.018 * max(0.0, tpsa - 110.0) - 0.3 * max(0.0, rotb - 8) - 0.5 * max(0.0, -esol_logs - 4.5) - 0.4 * max(0.0, clogp - 4.5)
    bioav_prob = round(_sigmoid(bioav_logit), 3)

    # 5. P-gp Substrate / Efflux risk (Didziapetris Rule of 4: N+O >= 8, MW > 400)
    no_count = sum(1 for a in mol.GetAtoms() if a.GetAtomicNum() in (7, 8))
    pgp_logit = -2.2 + 0.35 * (no_count - 5) + 0.008 * (mw - 380.0) + 0.35 * hbd
    pgp_prob = round(_sigmoid(pgp_logit), 3)

    # 6. BBB Penetration probability (BOILED-Egg yolk: TPSA < 79, WLogP 0.4–5.0, low HBD)
    bbb_logit = 2.6 - 0.055 * max(0.0, tpsa - 60.0) - 0.55 * max(0.0, hbd - 1) - 0.007 * max(0.0, mw - 380.0) - 0.7 * max(0.0, -logd) - 0.4 * pgp_prob
    bbb_prob = round(_sigmoid(bbb_logit), 3)

    # 7. PPB (Plasma Protein Binding %)
    ppb_logit = 0.2 + 0.85 * (clogp - 1.5) + 0.35 * arom_rings + (0.9 if net_q < 0 else 0.0)
    ppb_pct = round(100.0 * _sigmoid(ppb_logit), 1)

    # 8. Metabolic Soft-Spot Count & CYP Inhibition Risks
    soft_spots = [a for a in physchem.alerts if a.catalog == "METABOLIC_SOFT_SPOT"]
    n_soft = len(soft_spots)
    has_basic_amine = any(a.catalog == "HERG_RISK" for a in physchem.alerts) or (net_q > 0)

    cyp3a4_prob = round(_sigmoid(-2.4 + 0.55 * (clogp - 2.2) + 0.004 * (mw - 320.0) + 0.3 * arom_rings), 3)
    cyp2d6_prob = round(_sigmoid(-2.5 + 0.5 * (clogp - 2.0) + (1.4 if has_basic_amine else 0.0) + 0.2 * arom_rings), 3)
    cyp2c9_prob = round(_sigmoid(-2.4 + 0.5 * (clogp - 2.2) + (0.9 if net_q < 0 else 0.0) + 0.25 * arom_rings), 3)

    # Microsomal Intrinsic Clearance (mL/min/kg proxy; lower is better)
    cl_hep = round(max(3.0, min(140.0, 12.0 + 7.5 * max(0.0, clogp - 1.5) + 8.5 * n_soft + 3.5 * max(0, arom_rings - 1))), 1)
    # Half-life proxy (hours)
    half_life = round(max(0.5, min(24.0, 14.0 / (1.0 + cl_hep / 28.0))), 1)

    # 9. Toxicity Risks (hERG, AMES, DILI)
    herg_logit = -3.1 + 0.7 * (clogp - 2.5) + (1.65 if has_basic_amine else 0.0) - 0.015 * max(0.0, tpsa - 50.0) + 0.3 * max(0, arom_rings - 1)
    herg_prob = round(_sigmoid(herg_logit), 3)

    has_pains = any(a.catalog == "PAINS" for a in physchem.alerts)
    has_brenk = any(a.catalog == "BRENK" for a in physchem.alerts)
    has_aniline_or_nitro = bool(
        mol.HasSubstructMatch(Chem.MolFromSmarts("[c][NH2]"))
        or mol.HasSubstructMatch(Chem.MolFromSmarts("[N+](=O)[O-]"))
    )
    ames_prob = round(_sigmoid(-2.6 + (2.0 if has_aniline_or_nitro else 0.0) + (1.0 if has_pains else 0.0) + (0.6 if has_brenk else 0.0)), 3)
    dili_prob = round(_sigmoid(-1.8 + 0.4 * max(0.0, clogp - 2.5) + 0.003 * max(0.0, mw - 350.0) + (0.9 if has_brenk else 0.0)), 3)

    src = "rdkit_empirical"
    return {
        "solubility_logs": ADMEEndpointResult(
            key="solubility_logs", category="Absorption", label="수용해도 (LogS, ESOL)",
            value=esol_logs, unit="log mol/L", direction="higher_better",
            status=_status_higher_better(esol_logs, -4.0, -5.5), ideal_range="> -4.0", source=src,
        ),
        "caco2": ADMEEndpointResult(
            key="caco2", category="Absorption", label="Caco-2 막 투과도 (log Papp)",
            value=caco2, unit="log cm/s", direction="higher_better",
            status=_status_higher_better(caco2, -5.15, -5.6), ideal_range="> -5.15", source=src,
        ),
        "hia": ADMEEndpointResult(
            key="hia", category="Absorption", label="장 흡수 확률 (HIA)",
            value=hia_prob, unit="prob", is_probability=True, direction="higher_better",
            status=_status_higher_better(hia_prob, 0.70, 0.45), ideal_range="≥ 0.70", source=src,
        ),
        "bioavailability": ADMEEndpointResult(
            key="bioavailability", category="Absorption", label="경구 생체이용률 (F20%)",
            value=bioav_prob, unit="prob", is_probability=True, direction="higher_better",
            status=_status_higher_better(bioav_prob, 0.60, 0.40), ideal_range="≥ 0.60", source=src,
        ),
        "pgp_substrate": ADMEEndpointResult(
            key="pgp_substrate", category="Absorption", label="P-gp 배출 기질 위험",
            value=pgp_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(pgp_prob, 0.40, 0.65), ideal_range="≤ 0.40", source=src,
        ),
        "bbb": ADMEEndpointResult(
            key="bbb", category="Distribution", label="뇌혈관장벽 투과도 (BBB)",
            value=bbb_prob, unit="prob", is_probability=True, direction="higher_better",
            status=_status_higher_better(bbb_prob, 0.60, 0.35), ideal_range="CNS: ≥ 0.60", source=src,
        ),
        "ppb": ADMEEndpointResult(
            key="ppb", category="Distribution", label="혈장단백결합률 (PPB)",
            value=ppb_pct, unit="%", direction="lower_better",
            status=_status_lower_better(ppb_pct, 85.0, 95.0), ideal_range="< 90%", source=src,
        ),
        "cyp3a4_inh": ADMEEndpointResult(
            key="cyp3a4_inh", category="Metabolism", label="CYP3A4 저해 위험",
            value=cyp3a4_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(cyp3a4_prob, 0.35, 0.60), ideal_range="≤ 0.35", source=src,
        ),
        "cyp2d6_inh": ADMEEndpointResult(
            key="cyp2d6_inh", category="Metabolism", label="CYP2D6 저해 위험",
            value=cyp2d6_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(cyp2d6_prob, 0.35, 0.60), ideal_range="≤ 0.35", source=src,
        ),
        "cyp2c9_inh": ADMEEndpointResult(
            key="cyp2c9_inh", category="Metabolism", label="CYP2C9 저해 위험",
            value=cyp2c9_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(cyp2c9_prob, 0.35, 0.60), ideal_range="≤ 0.35", source=src,
        ),
        "clearance_hep": ADMEEndpointResult(
            key="clearance_hep", category="Excretion", label="간 청소율 추정 (CL_hep)",
            value=cl_hep, unit="mL/min/kg", direction="lower_better",
            status=_status_lower_better(cl_hep, 30.0, 60.0), ideal_range="≤ 30", source=src,
        ),
        "half_life": ADMEEndpointResult(
            key="half_life", category="Excretion", label="반감기 추정 (t1/2)",
            value=half_life, unit="hr", direction="higher_better",
            status=_status_higher_better(half_life, 4.0, 2.0), ideal_range="≥ 4.0 hr", source=src,
        ),
        "herg": ADMEEndpointResult(
            key="herg", category="Toxicity", label="hERG 심장독성 위험",
            value=herg_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(herg_prob, 0.30, 0.55), ideal_range="≤ 0.30", source=src,
        ),
        "ames": ADMEEndpointResult(
            key="ames", category="Toxicity", label="AMES 변이원성 위험",
            value=ames_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(ames_prob, 0.30, 0.55), ideal_range="≤ 0.30", source=src,
        ),
        "dili": ADMEEndpointResult(
            key="dili", category="Toxicity", label="DILI 간독성 위험",
            value=dili_prob, unit="prob", is_probability=True, direction="lower_better",
            status=_status_lower_better(dili_prob, 0.35, 0.60), ideal_range="≤ 0.35", source=src,
        ),
    }


def _map_admet_ai_row(row: Dict[str, float], fallback: Dict[str, ADMEEndpointResult]) -> Dict[str, ADMEEndpointResult]:
    """Map ADMET-AI 2.x output columns + DrugBank approved percentiles onto unified ADMEEndpointResult dict."""
    out = dict(fallback)
    src = "admet_ai"

    def _put(
        key: str,
        col: str,
        category: str,
        label: str,
        unit: str,
        is_prob: bool,
        direction: str,
        status_fn,
        ideal: str,
        clamp_min: Optional[float] = None,
        clamp_max: Optional[float] = None,
    ):
        if col in row and row[col] is not None and not math.isnan(float(row[col])):
            raw_v = float(row[col])
            if clamp_min is not None:
                raw_v = max(clamp_min, raw_v)
            if clamp_max is not None:
                raw_v = min(clamp_max, raw_v)
            val = round(raw_v, 3 if is_prob else 2)
            pct_col = f"{col}_drugbank_approved_percentile"
            pct_val = None
            if pct_col in row and row[pct_col] is not None and not math.isnan(float(row[pct_col])):
                pct_val = round(float(row[pct_col]), 1)
            out[key] = ADMEEndpointResult(
                key=key,
                category=category,
                label=label,
                value=val,
                unit=unit,
                is_probability=is_prob,
                direction=direction,
                status=status_fn(val),
                ideal_range=ideal,
                source=src,
                drugbank_percentile=pct_val,
            )

    _put("solubility_logs", "Solubility_AqSolDB", "Absorption", "수용해도 (LogS, AqSolDB)", "log mol/L", False, "higher_better", lambda v: _status_higher_better(v, -4.0, -5.5), "> -4.0")
    _put("lipophilicity_logd", "Lipophilicity_AstraZeneca", "Absorption", "지용성 (LogD7.4, AZ)", "logD", False, "range", lambda v: _status_for_range(v, 0.5, 3.5, -0.5, 4.5), "0.5 ~ 3.5")
    _put("caco2", "Caco2_Wang", "Absorption", "Caco-2 막 투과도 (log Papp)", "log cm/s", False, "higher_better", lambda v: _status_higher_better(v, -5.15, -5.6), "> -5.15")
    _put("pampa", "PAMPA_NCATS", "Absorption", "PAMPA 수동 투과도", "prob", True, "higher_better", lambda v: _status_higher_better(v, 0.60, 0.35), "≥ 0.60")
    _put("hia", "HIA_Hou", "Absorption", "장 흡수 확률 (HIA)", "prob", True, "higher_better", lambda v: _status_higher_better(v, 0.70, 0.45), "≥ 0.70")
    _put("bioavailability", "Bioavailability_Ma", "Absorption", "경구 생체이용률 (F20%)", "prob", True, "higher_better", lambda v: _status_higher_better(v, 0.60, 0.40), "≥ 0.60")
    _put("pgp_substrate", "Pgp_Broccatelli", "Absorption", "P-gp 저해/배출 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.40, 0.65), "≤ 0.40")

    _put("bbb", "BBB_Martins", "Distribution", "뇌혈관장벽 투과도 (BBB)", "prob", True, "higher_better", lambda v: _status_higher_better(v, 0.60, 0.35), "CNS: ≥ 0.60")
    _put("ppb", "PPBR_AZ", "Distribution", "혈장단백결합률 (PPB)", "%", False, "lower_better", lambda v: _status_lower_better(v, 85.0, 95.0), "< 90%", clamp_min=0.0, clamp_max=100.0)
    _put("vdss", "VDss_Lombardo", "Distribution", "분포용적 (VDss)", "L/kg", False, "range", lambda v: _status_for_range(v, 0.2, 10.0, 0.05, 20.0), "0.2 ~ 10 L/kg", clamp_min=0.04)

    _put("cyp3a4_inh", "CYP3A4_Veith", "Metabolism", "CYP3A4 저해 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.35, 0.60), "≤ 0.35")
    _put("cyp2d6_inh", "CYP2D6_Veith", "Metabolism", "CYP2D6 저해 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.35, 0.60), "≤ 0.35")
    _put("cyp2c9_inh", "CYP2C9_Veith", "Metabolism", "CYP2C9 저해 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.35, 0.60), "≤ 0.35")
    _put("cyp2c19_inh", "CYP2C19_Veith", "Metabolism", "CYP2C19 저해 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.35, 0.60), "≤ 0.35")
    _put("cyp1a2_inh", "CYP1A2_Veith", "Metabolism", "CYP1A2 저해 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.35, 0.60), "≤ 0.35")
    _put("cyp3a4_sub", "CYP3A4_Substrate_CarbonMangels", "Metabolism", "CYP3A4 기질 확률", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.45, 0.70), "≤ 0.45")
    _put("cyp2d6_sub", "CYP2D6_Substrate_CarbonMangels", "Metabolism", "CYP2D6 기질 확률", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.45, 0.70), "≤ 0.45")

    _put("clearance_hep", "Clearance_Hepatocyte_AZ", "Excretion", "간세포 청소율 (CL_hep)", "uL/min/1e6", False, "lower_better", lambda v: _status_lower_better(v, 30.0, 60.0), "≤ 30", clamp_min=0.1)
    _put("clearance_mic", "Clearance_Microsome_AZ", "Excretion", "미세소체 청소율 (CL_mic)", "mL/min/g", False, "lower_better", lambda v: _status_lower_better(v, 25.0, 55.0), "≤ 25", clamp_min=0.1)
    _put("half_life", "Half_Life_Obach", "Excretion", "반감기 (t1/2)", "hr", False, "higher_better", lambda v: _status_higher_better(v, 4.0, 2.0), "≥ 4.0 hr", clamp_min=0.1)

    _put("herg", "hERG", "Toxicity", "hERG 심장독성 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.30, 0.55), "≤ 0.30")
    _put("ames", "AMES", "Toxicity", "AMES 변이원성 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.30, 0.55), "≤ 0.30")
    _put("dili", "DILI", "Toxicity", "DILI 간독성 위험", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.35, 0.60), "≤ 0.35")
    _put("clintox", "ClinTox", "Toxicity", "임상 독성 위험 (ClinTox)", "prob", True, "lower_better", lambda v: _status_lower_better(v, 0.30, 0.55), "≤ 0.30")
    _put("ld50", "LD50_Zhu", "Toxicity", "급성 독성 (LD50)", "log mol/kg", False, "higher_better", lambda v: _status_higher_better(v, 2.5, 2.0), "≥ 2.5")
    return out


class ADMEPredictor:
    """High-level ADME(+Tox) predictor supporting single & batch inference."""

    def __init__(self, backend: str = "auto") -> None:
        if backend == "auto":
            self.backend = "admet_ai" if is_admet_ai_available() else "rdkit_empirical"
        elif backend == "admet_ai":
            if not is_admet_ai_available():
                raise RuntimeError("`admet-ai` 패키지가 설치되어 있지 않습니다. `uv sync --extra ai`로 설치하거나 RDKit Fast 엔진을 사용하세요.")
            self.backend = "admet_ai"
        else:
            self.backend = "rdkit_empirical"

    def predict_batch(
        self,
        items: List[Tuple[str, str]],
        tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
        ph: float = 7.4,
    ) -> List[ADMEReport]:
        """Predict ADME reports for a batch of (name, smiles) pairs."""
        from molply_adme.adme.diagnose import diagnose_adme
        from molply_adme.mpo.scoring import compute_mpo_score

        physchems: List[PhysChemProperties] = []
        mols: List[Chem.Mol] = []
        names: List[str] = []
        liability_maps: List[Dict[str, List[int]]] = []
        fallback_endpoints: List[Dict[str, ADMEEndpointResult]] = []

        for name, smi in items:
            pc = compute_physchem(smi, ph=ph)
            mol = Chem.MolFromSmiles(pc.canonical_smiles)
            assert mol is not None
            _, lmap = detect_liability_atoms(mol, clogp=pc.clogp, net_charge=pc.net_charge_ph74)
            physchems.append(pc)
            mols.append(mol)
            names.append(name)
            liability_maps.append(lmap)
            fallback_endpoints.append(_predict_rdkit_empirical_single(mol, pc))

        endpoints_list = fallback_endpoints
        active_backend = "rdkit_empirical"

        if self.backend == "admet_ai" and physchems:
            try:
                model = _get_admet_ai_model()
                smi_list = [pc.canonical_smiles for pc in physchems]
                preds_df = model.predict(smiles=smi_list)
                endpoints_list = []
                for idx in range(len(physchems)):
                    row_dict = preds_df.iloc[idx].to_dict() if hasattr(preds_df, "iloc") else dict(preds_df)
                    endpoints_list.append(_map_admet_ai_row(row_dict, fallback_endpoints[idx]))
                active_backend = "admet_ai"
            except Exception:
                # Graceful fallback to RDKit empirical if ADMET-AI runtime fails
                endpoints_list = fallback_endpoints
                active_backend = "rdkit_empirical"

        reports: List[ADMEReport] = []
        for name, pc, eps, lmap in zip(names, physchems, endpoints_list, liability_maps):
            issues = diagnose_adme(pc, eps, liability_map=lmap, tpp=tpp)
            mpo_score, axis_scores = compute_mpo_score(pc, eps, tpp=tpp)
            reports.append(
                ADMEReport(
                    name=name,
                    smiles=pc.canonical_smiles,
                    backend=active_backend,
                    tpp=tpp,
                    physchem=pc,
                    endpoints=eps,
                    issues=issues,
                    mpo_score=mpo_score,
                    axis_scores=axis_scores,
                    liability_atoms=lmap,
                )
            )
        return reports

    def predict_single(
        self,
        smiles: str,
        name: str = "Parent",
        tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
        ph: float = 7.4,
    ) -> ADMEReport:
        return self.predict_batch([(name, smiles)], tpp=tpp, ph=ph)[0]


def predict_adme_single(
    smiles: str,
    name: str = "Parent",
    tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
    backend: str = "auto",
    ph: float = 7.4,
) -> ADMEReport:
    return ADMEPredictor(backend=backend).predict_single(smiles=smiles, name=name, tpp=tpp, ph=ph)


def predict_adme_batch(
    items: List[Tuple[str, str]],
    tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
    backend: str = "auto",
    ph: float = 7.4,
) -> List[ADMEReport]:
    return ADMEPredictor(backend=backend).predict_batch(items=items, tpp=tpp, ph=ph)
