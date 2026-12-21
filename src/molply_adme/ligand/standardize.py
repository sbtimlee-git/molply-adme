"""Ligand standardization, Dimorphite-DL pH 7.4 ionization, MedChem descriptors, alerts, and 2D SVG renderers."""

from __future__ import annotations

import math
import os
import sys
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

from dimorphite_dl import protonate_smiles as _dimorphite_protonate
from rdkit import Chem, DataStructs, RDConfig
from rdkit.Chem import (
    Crippen,
    Descriptors,
    FilterCatalog,
    QED,
    rdDepictor,
    rdFMCS,
    rdFingerprintGenerator,
    rdMolDescriptors,
)
from rdkit.Chem.Draw import rdMolDraw2D
from rdkit.Chem.MolStandardize import rdMolStandardize

from molply_adme.core.models import MicrostateInfo, PhysChemProperties, StructuralAlert

# ---------------------------------------------------------------------------
# Ertl Synthetic Accessibility (SA) Score loader (bundled in RDKit Contrib)
# ---------------------------------------------------------------------------
_SA_SCORER = None
try:
    _sa_dir = os.path.join(RDConfig.RDContribDir, "SA_Score")
    if _sa_dir not in sys.path:
        sys.path.append(_sa_dir)
    import sascorer as _SA_SCORER  # type: ignore
except Exception:
    _SA_SCORER = None


def compute_sa_score(mol: Chem.Mol) -> float:
    """Compute Ertl Synthetic Accessibility Score (1 = very easy, 10 = very hard)."""
    if _SA_SCORER is not None:
        try:
            return round(float(_SA_SCORER.calculateScore(mol)), 2)
        except Exception:
            pass
    # Fallback heuristic if RDKit contrib SA_Score is unavailable
    ring_info = mol.GetRingInfo()
    spiro = rdMolDescriptors.CalcNumSpiroAtoms(mol)
    bridge = rdMolDescriptors.CalcNumBridgeheadAtoms(mol)
    chiral = len(Chem.FindMolChiralCenters(mol, includeUnassigned=True))
    heavy = mol.GetNumHeavyAtoms()
    est = 1.5 + 0.04 * heavy + 0.4 * chiral + 0.8 * (spiro + bridge) + 0.25 * ring_info.NumRings()
    return round(min(10.0, max(1.0, est)), 2)


# ---------------------------------------------------------------------------
# Cached PAINS + Brenk FilterCatalog and Liability SMARTS
# ---------------------------------------------------------------------------
@lru_cache(maxsize=1)
def _get_filter_catalogs() -> Tuple[FilterCatalog.FilterCatalog, FilterCatalog.FilterCatalog]:
    pains_params = FilterCatalog.FilterCatalogParams()
    pains_params.AddCatalog(FilterCatalog.FilterCatalogParams.FilterCatalogs.PAINS)
    brenk_params = FilterCatalog.FilterCatalogParams()
    brenk_params.AddCatalog(FilterCatalog.FilterCatalogParams.FilterCatalogs.BRENK)
    return FilterCatalog.FilterCatalog(pains_params), FilterCatalog.FilterCatalog(brenk_params)


# Curated medicinal chemistry SMARTS for highlighting metabolic soft spots & hERG risk centers
_METABOLIC_SOFT_SPOT_SMARTS: List[Tuple[str, str, str]] = [
    ("Benzylic C-H", "[c][CH3,CH2;!R]", "벤질 위치 C-H는 CYP450 산화 대사에 매우 취약합니다."),
    ("Aryl O-Methyl", "[c]O[CH3]", "방향족 O-Me 그룹은 CYP O-탈메틸화(O-dealkylation) 취약 부위입니다."),
    ("N-Methyl Amine", "[#7;X3;!$([N+](=O)[O-])][CH3]", "N-Me 그룹은 CYP N-탈메틸화 대사가 쉽게 일어납니다."),
    ("Para-Unsubstituted Phenyl", "c1ccc([cH1])cc1", "치환되지 않은 페닐 고리는 CYP 방향족 수산화(hydroxylation) 표적이 됩니다."),
    ("Electron-Rich Furan/Thiophene", "[o,s]1cccc1", "퓨란/티오펜 고리는 반응성 대사체(epoxide/S-oxide) 생성 위험이 있습니다."),
    ("Aniline (Primary Aromatic Amine)", "[c][NH2]", "아닐린 구조는 CYP 산화 및 AMES 변이원성/반응성 대사체 위험이 있습니다."),
    ("Aldehyde", "[CX3H1](=O)[#6]", "알데하이드는 생체 내 빠른 산화 및 비특이적 공유결합 독성 위험이 있습니다."),
]

_HERG_RISK_SMARTS: List[Tuple[str, str, str]] = [
    ("Basic Aliphatic Amine", "[NX3;H2,H1,H0;!$(NC=O);!$(NS(=O)=O);!$(N[a])]", "생리적 pH에서 양전하를 띠는 염기성 아민은 높은 LogP와 결합 시 hERG 채널 저해 위험을 높입니다."),
]

_COMPILED_SOFT_SPOTS = [
    (name, Chem.MolFromSmarts(sma), desc) for name, sma, desc in _METABOLIC_SOFT_SPOT_SMARTS
]
_COMPILED_HERG = [
    (name, Chem.MolFromSmarts(sma), desc) for name, sma, desc in _HERG_RISK_SMARTS
]

_MORGAN_GEN = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048)


def standardize_smiles(smiles: str) -> Tuple[Chem.Mol, str]:
    """Strip salts/counter-ions, sanitize, and return (RDKit Mol, Canonical Isomeric SMILES)."""
    raw = smiles.strip()
    if not raw:
        raise ValueError("SMILES 문자열이 비어 있습니다.")
    mol = Chem.MolFromSmiles(raw)
    if mol is None:
        raise ValueError(f"유효하지 않은 SMILES입니다: {smiles!r}")

    # Keep largest organic fragment (salt stripping)
    lfc = rdMolStandardize.LargestFragmentChooser()
    mol = lfc.choose(mol)
    Chem.SanitizeMol(mol)
    mol = Chem.RemoveHs(mol)
    canonical = Chem.MolToSmiles(mol, isomericSmiles=True)
    return mol, canonical


def enumerate_ph_microstates(
    smiles: str,
    ph: float = 7.4,
    max_states: int = 8,
) -> List[MicrostateInfo]:
    """Enumerate physiological ionization microstates around `ph` via Dimorphite-DL (DockStudio-compatible)."""
    _, canonical = standardize_smiles(smiles)
    raw_mol = Chem.MolFromSmiles(canonical)

    try:
        variants = _dimorphite_protonate(
            canonical,
            ph_min=float(ph),
            ph_max=float(ph),
            precision=0.5,
            max_variants=32,
            validate_output=True,
        )
    except Exception:
        variants = [canonical]

    seen: set[str] = set()
    parsed: List[Tuple[int, int, int, str]] = []
    for var_smi in variants:
        m = Chem.MolFromSmiles(var_smi)
        if m is None:
            continue
        smi_c = Chem.MolToSmiles(m, isomericSmiles=True)
        if smi_c in seen:
            continue
        seen.add(smi_c)
        charged_atoms = int(sum(abs(a.GetFormalCharge()) for a in m.GetAtoms()))
        net_q = int(Chem.GetFormalCharge(m))
        parsed.append((charged_atoms, abs(net_q), net_q, smi_c))

    if not parsed and raw_mol is not None:
        net_q = int(Chem.GetFormalCharge(raw_mol))
        charged_atoms = int(sum(abs(a.GetFormalCharge()) for a in raw_mol.GetAtoms()))
        parsed.append((charged_atoms, abs(net_q), net_q, canonical))

    if canonical not in seen and raw_mol is not None:
        net_q = int(Chem.GetFormalCharge(raw_mol))
        charged_atoms = int(sum(abs(a.GetFormalCharge()) for a in raw_mol.GetAtoms()))
        parsed.append((charged_atoms + 50, abs(net_q), net_q, canonical))

    parsed.sort(key=lambda item: (item[0], item[1], item[3]))
    results: List[MicrostateInfo] = []
    for idx, (charged_atoms, _abs_q, net_q, smi_c) in enumerate(parsed[:max_states]):
        results.append(
            MicrostateInfo(
                smiles=smi_c,
                net_charge=net_q,
                charged_atoms=charged_atoms if charged_atoms < 50 else charged_atoms - 50,
                is_default=(idx == 0),
            )
        )
    return results


def _desirability_descending(val: float, good: float, bad: float) -> float:
    if val <= good:
        return 1.0
    if val >= bad:
        return 0.0
    return (bad - val) / (bad - good)


def _compute_pfizer_cns_mpo(mw: float, clogp: float, logd: float, tpsa: float, hbd: int, net_q: int) -> float:
    """Compute Pfizer CNS MPO score (0.0 – 6.0) using standard desirability components."""
    s_clogp = _desirability_descending(clogp, 3.0, 5.0)
    s_logd = _desirability_descending(logd, 2.0, 4.0)
    s_mw = _desirability_descending(mw, 360.0, 500.0)
    # TPSA ideal 40–90; 0 at <=20 or >=120
    if 40.0 <= tpsa <= 90.0:
        s_tpsa = 1.0
    elif tpsa < 40.0:
        s_tpsa = max(0.0, (tpsa - 20.0) / 20.0)
    else:
        s_tpsa = max(0.0, (120.0 - tpsa) / 30.0)
    s_hbd = _desirability_descending(float(hbd), 0.5, 3.5)
    # Basic pKa proxy via pH 7.4 positive charge
    s_pka = 0.5 if net_q > 0 else 1.0
    return round(s_clogp + s_logd + s_mw + s_tpsa + s_hbd + s_pka, 2)


def detect_liability_atoms(mol: Chem.Mol, clogp: float = 0.0, net_charge: int = 0) -> Tuple[List[StructuralAlert], Dict[str, List[int]]]:
    """Identify PAINS, Brenk, metabolic soft spots, and hERG-related atom indices."""
    alerts: List[StructuralAlert] = []
    liability_map: Dict[str, List[int]] = {
        "pains_brenk": [],
        "metabolic_soft_spot": [],
        "herg_basic_center": [],
    }

    pains_cat, brenk_cat = _get_filter_catalogs()

    for entry in pains_cat.GetMatches(mol):
        desc = entry.GetDescription()
        atoms: List[int] = []
        for filt_match in entry.GetFilterMatches(mol):
            atoms.extend(pair[1] for pair in filt_match.atomPairs)
        atoms = sorted(set(atoms))
        liability_map["pains_brenk"].extend(atoms)
        alerts.append(
            StructuralAlert(
                catalog="PAINS",
                name=desc,
                severity="fail",
                atom_indices=atoms,
                description="PAINS(Pan-Assay Interference Compound) 구조 경고: 비특이적 어세이 간섭 위험.",
            )
        )

    for entry in brenk_cat.GetMatches(mol):
        desc = entry.GetDescription()
        atoms = []
        for filt_match in entry.GetFilterMatches(mol):
            atoms.extend(pair[1] for pair in filt_match.atomPairs)
        atoms = sorted(set(atoms))
        liability_map["pains_brenk"].extend(atoms)
        alerts.append(
            StructuralAlert(
                catalog="BRENK",
                name=desc,
                severity="warn",
                atom_indices=atoms,
                description="Brenk 구조 경고: 잠재적 반응성/독성 또는 불안정 작용기 포함.",
            )
        )

    for name, patt, desc in _COMPILED_SOFT_SPOTS:
        if patt is None:
            continue
        matches = mol.GetSubstructMatches(patt)
        if matches:
            # For para-unsubstituted phenyl, highlight the exposed CH carbons; otherwise all matched atoms
            if name == "Para-Unsubstituted Phenyl":
                atom_ids = sorted({m[3] for m in matches if len(m) > 3})
            else:
                atom_ids = sorted({idx for m in matches for idx in m})
            liability_map["metabolic_soft_spot"].extend(atom_ids)
            alerts.append(
                StructuralAlert(
                    catalog="METABOLIC_SOFT_SPOT",
                    name=name,
                    severity="info",
                    atom_indices=atom_ids,
                    description=desc,
                )
            )

    if net_charge > 0 or clogp >= 3.0:
        for name, patt, desc in _COMPILED_HERG:
            if patt is None:
                continue
            matches = mol.GetSubstructMatches(patt)
            if matches:
                atom_ids = sorted({idx for m in matches for idx in m})
                liability_map["herg_basic_center"].extend(atom_ids)
                if clogp >= 3.5 and net_charge > 0:
                    alerts.append(
                        StructuralAlert(
                            catalog="HERG_RISK",
                            name=name,
                            severity="warn",
                            atom_indices=atom_ids,
                            description=desc,
                        )
                    )

    for k in liability_map:
        liability_map[k] = sorted(set(liability_map[k]))
    return alerts, liability_map


def compute_physchem(smiles: str, ph: float = 7.4) -> PhysChemProperties:
    """Compute standardized RDKit physicochemical properties, pH 7.4 ionization, Ro5, QED, SA Score, and alerts."""
    mol, canonical = standardize_smiles(smiles)
    microstates = enumerate_ph_microstates(canonical, ph=ph)
    dominant = microstates[0] if microstates else MicrostateInfo(smiles=canonical, net_charge=int(Chem.GetFormalCharge(mol)), charged_atoms=0, is_default=True)

    mw = round(float(Descriptors.MolWt(mol)), 2)
    exact_mass = round(float(Descriptors.ExactMolWt(mol)), 4)
    formula = rdMolDescriptors.CalcMolFormula(mol)
    clogp = round(float(Crippen.MolLogP(mol)), 2)
    tpsa = round(float(rdMolDescriptors.CalcTPSA(mol)), 1)
    hbd = int(rdMolDescriptors.CalcNumHBD(mol))
    hba = int(rdMolDescriptors.CalcNumHBA(mol))
    rotb = int(rdMolDescriptors.CalcNumRotatableBonds(mol))
    heavy = int(mol.GetNumHeavyAtoms())
    rings = int(rdMolDescriptors.CalcNumRings(mol))
    arom_rings = int(rdMolDescriptors.CalcNumAromaticRings(mol))
    fsp3 = round(float(rdMolDescriptors.CalcFractionCSP3(mol)), 2)
    qed_val = round(float(QED.qed(mol)), 3)
    sa_val = compute_sa_score(mol)
    net_q = int(dominant.net_charge)

    # Approximate LogD7.4 shift from physiological ionization state
    if net_q == 0:
        logd_est = clogp
    elif abs(net_q) == 1:
        logd_est = round(clogp - 1.35, 2)
    else:
        logd_est = round(clogp - 2.30, 2)

    lipinski_details = {
        "MW <= 500": mw <= 500.0,
        "cLogP <= 5.0": clogp <= 5.0,
        "HBD <= 5": hbd <= 5,
        "HBA <= 10": hba <= 10,
    }
    lipinski_violations = sum(not passed for passed in lipinski_details.values())
    veber_pass = (rotb <= 10) and (tpsa <= 140.0)
    cns_mpo = _compute_pfizer_cns_mpo(mw, clogp, logd_est, tpsa, hbd, net_q)
    gsk_pass = (mw <= 400.0) and (clogp <= 4.0)
    pfizer_pass = not (clogp > 3.0 and tpsa < 75.0)

    alerts, _ = detect_liability_atoms(mol, clogp=clogp, net_charge=net_q)

    # Medium-sized / bRo5 descriptors (PROTAC, Cyclic Peptide, Macrocycle)
    ri = mol.GetRingInfo()
    atom_rings = ri.AtomRings()
    largest_ring_size = max((len(r) for r in atom_rings), default=0)
    is_macrocycle = largest_ring_size >= 12
    amide_patt = Chem.MolFromSmarts("[CX3](=O)[NX3;H0,H1,H2]")
    amide_matches = mol.GetSubstructMatches(amide_patt) if amide_patt is not None else ()
    seen_amides = set()
    exposed_amide_nh = 0
    n_methyl_amide_count = 0
    for m in amide_matches:
        c_idx, _o_idx, n_idx = m[0], m[1], m[2]
        if (c_idx, n_idx) in seen_amides:
            continue
        seen_amides.add((c_idx, n_idx))
        n_atom = mol.GetAtomWithIdx(n_idx)
        if n_atom.GetTotalNumHs() == 0:
            n_methyl_amide_count += 1
        else:
            exposed_amide_nh += 1
    amide_bond_count = len(seen_amides)

    abbvie_mps = round(abs(logd_est - 3.0) + arom_rings + rotb, 2)
    d_clogp_p = 1.0 if 2.0 <= clogp <= 5.0 else (max(0.0, (clogp - 0.5) / 1.5) if clogp < 2.0 else max(0.0, (7.0 - clogp) / 2.0))
    protac_mpo = round(
        _desirability_descending(mw, 850.0, 1150.0)
        + d_clogp_p
        + _desirability_descending(float(hbd), 3.0, 6.0)
        + _desirability_descending(tpsa, 180.0, 240.0)
        + _desirability_descending(float(rotb), 12.0, 22.0)
        + _desirability_descending(abbvie_mps, 12.0, 22.0),
        2,
    )
    nme_ratio = (n_methyl_amide_count / amide_bond_count) if amide_bond_count > 0 else 0.0
    d_clogp_cp = 1.0 if 1.0 <= clogp <= 5.0 else (max(0.0, (clogp + 0.5) / 1.5) if clogp < 1.0 else max(0.0, (7.0 - clogp) / 2.0))
    d_nme = min(1.0, max(0.0, (nme_ratio - 0.1) / 0.4))
    cyclic_pep_score = round(
        (1.0 if is_macrocycle else 0.25)
        + _desirability_descending(mw, 950.0, 1350.0)
        + d_clogp_cp
        + _desirability_descending(float(exposed_amide_nh), 2.0, 6.0)
        + d_nme
        + _desirability_descending(tpsa, 210.0, 300.0),
        2,
    )

    return PhysChemProperties(
        input_smiles=smiles.strip(),
        canonical_smiles=canonical,
        ionized_smiles=dominant.smiles,
        formula=formula,
        mw=mw,
        exact_mass=exact_mass,
        clogp=clogp,
        logd_74_est=logd_est,
        tpsa=tpsa,
        hbd=hbd,
        hba=hba,
        rotatable_bonds=rotb,
        heavy_atoms=heavy,
        ring_count=rings,
        aromatic_rings=arom_rings,
        fsp3=fsp3,
        qed=qed_val,
        sa_score=sa_val,
        net_charge_ph74=net_q,
        ph=ph,
        lipinski_violations=lipinski_violations,
        lipinski_pass=(lipinski_violations <= 1),
        lipinski_details=lipinski_details,
        veber_pass=veber_pass,
        cns_mpo_score=cns_mpo,
        gsk_4_400_pass=gsk_pass,
        pfizer_3_75_pass=pfizer_pass,
        largest_ring_size=largest_ring_size,
        is_macrocycle=is_macrocycle,
        amide_bond_count=amide_bond_count,
        n_methyl_amide_count=n_methyl_amide_count,
        exposed_amide_nh=exposed_amide_nh,
        abbvie_mps=abbvie_mps,
        protac_mpo_score=protac_mpo,
        cyclic_peptide_score=cyclic_pep_score,
        microstates=microstates,
        alerts=alerts,
    )


def compute_tanimoto(smiles_a: str, smiles_b: str) -> float:
    """Compute Morgan (ECFP4) Tanimoto similarity between two SMILES."""
    ma = Chem.MolFromSmiles(smiles_a)
    mb = Chem.MolFromSmiles(smiles_b)
    if ma is None or mb is None:
        return 0.0
    fp_a = _MORGAN_GEN.GetFingerprint(ma)
    fp_b = _MORGAN_GEN.GetFingerprint(mb)
    return round(float(DataStructs.TanimotoSimilarity(fp_a, fp_b)), 3)


def render_mol_svg(
    smiles: str,
    highlight_atoms: Optional[List[int]] = None,
    atom_colors: Optional[Dict[int, Tuple[float, float, float]]] = None,
    size: Tuple[int, int] = (380, 250),
    legend: str = "",
) -> str:
    """Render a clean 2D SVG with optional colored atom highlights (for liabilities or locked scaffolds)."""
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return ""
    mol = Chem.RemoveHs(mol)
    rdDepictor.Compute2DCoords(mol)

    drawer = rdMolDraw2D.MolDraw2DSVG(size[0], size[1])
    opts = drawer.drawOptions()
    opts.clearBackground = True
    opts.addStereoAnnotation = True
    opts.padding = 0.08

    hl_atoms = sorted(set(highlight_atoms or []))
    hl_colors = atom_colors or {idx: (0.95, 0.45, 0.35) for idx in hl_atoms}
    hl_bonds: List[int] = []
    hl_bond_colors: Dict[int, Tuple[float, float, float]] = {}
    if hl_atoms:
        hl_set = set(hl_atoms)
        for bond in mol.GetBonds():
            a1, a2 = bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()
            if a1 in hl_set and a2 in hl_set:
                bidx = bond.GetIdx()
                hl_bonds.append(bidx)
                hl_bond_colors[bidx] = hl_colors.get(a1, (0.95, 0.45, 0.35))

    drawer.DrawMolecule(
        mol,
        legend=legend,
        highlightAtoms=hl_atoms,
        highlightAtomColors=hl_colors,
        highlightBonds=hl_bonds,
        highlightBondColors=hl_bond_colors,
    )
    drawer.FinishDrawing()
    return drawer.GetDrawingText()


def render_diff_svg(
    parent_smiles: str,
    candidate_smiles: str,
    size: Tuple[int, int] = (320, 210),
) -> str:
    """Render candidate molecule with newly introduced / modified atoms highlighted via MCS diff."""
    p_mol = Chem.MolFromSmiles(parent_smiles)
    c_mol = Chem.MolFromSmiles(candidate_smiles)
    if c_mol is None:
        return ""
    if p_mol is None:
        return render_mol_svg(candidate_smiles, size=size)

    try:
        mcs = rdFMCS.FindMCS(
            [p_mol, c_mol],
            timeout=1,
            ringMatchesRingOnly=True,
            completeRingsOnly=True,
            atomCompare=rdFMCS.AtomCompare.CompareElements,
            bondCompare=rdFMCS.BondCompare.CompareOrderExact,
        )
        mcs_mol = Chem.MolFromSmarts(mcs.smartsString) if mcs.smartsString else None
        if mcs_mol is not None:
            match = c_mol.GetSubstructMatch(mcs_mol)
            if match:
                # Align candidate 2D coords to parent MCS orientation if possible
                rdDepictor.Compute2DCoords(p_mol)
                p_match = p_mol.GetSubstructMatch(mcs_mol)
                if p_match and len(p_match) == len(match):
                    try:
                        rdDepictor.GenerateDepictionMatching2DStructure(c_mol, p_mol, refPatt=mcs_mol)
                    except Exception:
                        rdDepictor.Compute2DCoords(c_mol)
                else:
                    rdDepictor.Compute2DCoords(c_mol)
                match_set = set(match)
                changed = [a.GetIdx() for a in c_mol.GetAtoms() if a.GetIdx() not in match_set]
                colors = {idx: (0.16, 0.76, 0.50) for idx in changed}
                hl_set = set(changed)
                hl_bonds = [
                    b.GetIdx()
                    for b in c_mol.GetBonds()
                    if b.GetBeginAtomIdx() in hl_set or b.GetEndAtomIdx() in hl_set
                ]
                hl_bond_colors = {bidx: (0.16, 0.76, 0.50) for bidx in hl_bonds}

                drawer = rdMolDraw2D.MolDraw2DSVG(size[0], size[1])
                opts = drawer.drawOptions()
                opts.clearBackground = True
                opts.addStereoAnnotation = True
                opts.padding = 0.08
                drawer.DrawMolecule(
                    c_mol,
                    highlightAtoms=changed,
                    highlightAtomColors=colors,
                    highlightBonds=hl_bonds,
                    highlightBondColors=hl_bond_colors,
                )
                drawer.FinishDrawing()
                return drawer.GetDrawingText()
    except Exception:
        pass
    return render_mol_svg(candidate_smiles, size=size)


def build_molfile_and_highlights(
    canonical_smiles: str,
    liability_atoms: Dict[str, List[int]],
    locked_atoms: Optional[List[int]] = None,
) -> Tuple[str, Dict[int, str]]:
    """
    Build a 2D V2000 MOLfile whose 0-based atom indices match `canonical_smiles` RDKit atom order,
    along with hex highlight colors for bidirectional rendering inside ChemSketch.
    """
    mol = Chem.MolFromSmiles(canonical_smiles)
    if mol is None:
        return "", {}
    mol = Chem.RemoveHs(mol)
    rdDepictor.Compute2DCoords(mol)
    molblock = Chem.MolToMolBlock(mol)

    hl: Dict[int, str] = {}
    for idx in liability_atoms.get("metabolic_soft_spot", []):
        hl[int(idx)] = "#ea580c"  # Amber/Orange: CYP metabolic soft spot
    for idx in liability_atoms.get("herg_basic_center", []):
        hl[int(idx)] = "#9333ea"  # Purple: hERG basic amine center
    for idx in liability_atoms.get("pains_brenk", []):
        hl[int(idx)] = "#dc2626"  # Red: PAINS/Brenk structural alert
    for idx in locked_atoms or []:
        hl[int(idx)] = "#2563eb"  # Blue: Locked core scaffold atom
    return molblock, hl


def map_molfile_atoms_to_canonical(
    molfile: str,
    selected_indices: List[int],
) -> Tuple[List[int], Optional[str]]:
    """
    Map 0-based atom indices selected inside ChemSketch (aligned with its exported V2000 MOLfile)
    onto canonical SMILES atom indices for exact Scaffold Lock, and extract a subfragment SMILES if connected.
    """
    if not molfile or not selected_indices:
        return [], None
    mol = Chem.MolFromMolBlock(molfile, removeHs=False)
    if mol is None:
        return [], None

    # Tag selected atoms with unique atom-map numbers so canonicalization tracks them unambiguously
    sel_set = {int(i) for i in selected_indices if 0 <= int(i) < mol.GetNumAtoms()}
    if not sel_set:
        return [], None

    tagged = Chem.Mol(mol)
    for idx in sel_set:
        tagged.GetAtomWithIdx(idx).SetAtomMapNum(900 + idx)

    lfc = rdMolStandardize.LargestFragmentChooser()
    tagged = lfc.choose(tagged)
    tagged = Chem.RemoveHs(tagged)

    # Extract mapped indices in RDKit canonical SMILES order
    tagged_smi = Chem.MolToSmiles(tagged, isomericSmiles=True)
    re_mol = Chem.MolFromSmiles(tagged_smi)
    if re_mol is None:
        return [], None

    # Now compute canonical clean molecule and align via atom-map stripping + substructure order
    # Cleanest reliable way: strip maps on `re_mol` keeping exact atom order via MolToSmiles -> MolFromSmiles
    clean_mol = Chem.Mol(re_mol)
    selected_on_re: set[int] = set()
    for a in clean_mol.GetAtoms():
        if a.GetAtomMapNum() >= 900:
            selected_on_re.add(a.GetIdx())
            a.SetAtomMapNum(0)

    # Extract subfragment SMILES for human-readable confirmation if >=2 selected atoms
    frag_smiles: Optional[str] = None
    if len(selected_on_re) >= 2:
        try:
            frag_smiles = Chem.MolFragmentToSmiles(
                clean_mol,
                atomsToUse=sorted(selected_on_re),
                canonical=True,
                isomericSmiles=False,
            )
        except Exception:
            frag_smiles = None

    canon_smi = Chem.MolToSmiles(clean_mol, isomericSmiles=True)
    canon_mol = Chem.MolFromSmiles(canon_smi)
    if canon_mol is None:
        return sorted(selected_on_re), frag_smiles

    # Map clean_mol indices -> canon_mol indices using RDKit's _smilesAtomOutputOrder
    try:
        order_str = clean_mol.GetProp("_smilesAtomOutputOrder")
        order = [int(x) for x in order_str.strip("[] ").split(",") if x.strip()]
        # order[new_idx] = old_idx
        mapped = [new_idx for new_idx, old_idx in enumerate(order) if old_idx in selected_on_re]
        if mapped:
            return sorted(mapped), frag_smiles
    except Exception:
        pass

    return sorted(selected_on_re), frag_smiles
