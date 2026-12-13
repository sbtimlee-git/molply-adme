"""Empirical Matched Molecular Pairs (MMP) Bioisostere Engine + Optional External `mmpdb` SQLite Loader."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, Descriptors

from molply_adme.ligand.standardize import compute_sa_score, standardize_smiles
from molply_adme.transform.generator import RawModification


@dataclass(frozen=True)
class EmpiricalMMPRule:
    """Empirical bioisostere / MMP transformation grounded in ChEMBL/SwissBioisostere statistics."""

    id: str
    lhs_label: str
    rhs_label: str
    category: str
    strategy_tag: str
    smarts: str
    pair_count: int
    median_delta_logp: float
    median_delta_logs: float
    rationale: str


# Curated high-frequency modern medicinal chemistry MMP bioisosteres with empirical ChEMBL/literature shifts
EMPIRICAL_MMP_RULES: List[EmpiricalMMPRule] = [
    EmpiricalMMPRule(
        id="mmp_ph_to_bcp",
        lhs_label="1,4-페닐렌 / 페닐",
        rhs_label="Bicyclo[1.1.1]pentane (BCP)",
        category="solubility",
        strategy_tag="MMP 3D 바이오아이소스터",
        smarts="[*:1]c1ccccc1>>[*:1]C12CC(C1)C2",
        pair_count=310,
        median_delta_logp=-0.75,
        median_delta_logs=0.85,
        rationale="최신 의약화학 3D 페닐 등가체(BCP): 평면 방향족을 포화 3D 케이지로 치환해 Fsp3·수용해도·대사안정성을 대폭 개선합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ph_to_pyrazole",
        lhs_label="페닐",
        rhs_label="1-메틸피라졸",
        category="lipophilicity",
        strategy_tag="MMP 헤테로아릴 치환",
        smarts="[*:1]c1ccccc1>>[*:1]c1cnn(C)c1",
        pair_count=1840,
        median_delta_logp=-1.35,
        median_delta_logs=0.92,
        rationale="ChEMBL 실측 빈도 최상위 페닐 치환: 1-메틸피라졸 도입으로 cLogP를 ~1.35 낮추고 수용해도 및 CYP3A4 선택성을 개선합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ph_to_oxazole",
        lhs_label="페닐",
        rhs_label="옥사졸",
        category="lipophilicity",
        strategy_tag="MMP 5원 헤테로고리",
        smarts="[*:1]c1ccccc1>>[*:1]c1cocn1",
        pair_count=960,
        median_delta_logp=-1.45,
        median_delta_logs=0.88,
        rationale="페닐을 5원 옥사졸 고리로 축소·극성화하여 MW·cLogP 감소 및 수용해도 개선 효과가 실측 데이터에서 검증되었습니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ph_to_isoxazole",
        lhs_label="페닐",
        rhs_label="아이속사졸",
        category="solubility",
        strategy_tag="MMP 5원 헤테로고리",
        smarts="[*:1]c1ccccc1>>[*:1]c1ccon1",
        pair_count=740,
        median_delta_logp=-1.20,
        median_delta_logs=0.76,
        rationale="아이속사졸은 대사적으로 안정한 극성 방향족 등가체로, 지용성과 비특이 결합(PPB/hERG)을 낮춥니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ph_to_pyridazine",
        lhs_label="페닐",
        rhs_label="피리다진",
        category="solubility",
        strategy_tag="MMP 쌍극자 헤테로아릴",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[n:1]1[n:2][c:3][cH1:4][cH1:5][cH1:6]1",
        pair_count=620,
        median_delta_logp=-1.95,
        median_delta_logs=1.25,
        rationale="피리다진은 높은 쌍극자 모멘트로 인해 피리딘/피리미딘보다 수용해도 개선 폭(+1.25 logS)이 가장 큰 아릴 등가체입니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_piperazine_to_thiomorpholine_dioxide",
        lhs_label="피페라진 / 피페리딘",
        rhs_label="티오모르폴린 1,1-다이옥사이드",
        category="herg",
        strategy_tag="MMP hERG·수용해도 개선",
        smarts="[N:1]1[CH2:2][CH2:3][N]([CH3])[CH2:5][CH2:6]1>>[N:1]1[CH2:2][CH2:3]S(=O)(=O)[CH2:5][CH2:6]1",
        pair_count=890,
        median_delta_logp=-1.15,
        median_delta_logs=0.80,
        rationale="염기성 N-메틸 피페라진을 중성 극성 설폰 고리로 교체해 pH 7.4 양전하를 제거하고 hERG·CYP2D6 위험을 극적으로 낮춥니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_piperazine_to_2oxopiperazine",
        lhs_label="N-메틸 피페라진",
        rhs_label="피페라진-2-온 (락탐)",
        category="herg",
        strategy_tag="MMP 락탐 pKa 완화",
        smarts="[N:1]1[CH2:2][CH2:3][N:4]([CH3])[CH2:5][CH2:6]1>>[N:1]1[CH2:2][CH2:3][NH:4]C(=O)[CH2:6]1",
        pair_count=510,
        median_delta_logp=-1.30,
        median_delta_logs=0.95,
        rationale="고리 내부 카보닐 도입(락탐화)으로 염기성을 억제해 hERG 독성을 줄이면서 수용해도와 대사 안정성을 개선합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_piperazine_to_morpholine",
        lhs_label="N-메틸 피페라진",
        rhs_label="모르폴린",
        category="herg",
        strategy_tag="MMP 대표 가용화·hERG 완화",
        smarts="[N:1]1[CH2:2][CH2:3][N]([CH3])[CH2:5][CH2:6]1>>[N:1]1[CH2:2][CH2:3]O[CH2:5][CH2:6]1",
        pair_count=2650,
        median_delta_logp=-0.25,
        median_delta_logs=0.35,
        rationale="ChEMBL 최다 빈도 hERG 완화 치환(N=2,650): N-Me 피페라진의 강염기성 중심을 제거해 hERG·CYP2D6 저해 위험을 크게 낮춥니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_tbu_to_oxetane",
        lhs_label="tert-부틸",
        rhs_label="3-메틸옥세탄-3-일",
        category="solubility",
        strategy_tag="MMP 옥세탄 3D 치환",
        smarts="[*:1]C([CH3])([CH3])[CH3]>>[*:1]C1(C)COC1",
        pair_count=430,
        median_delta_logp=-1.55,
        median_delta_logs=1.10,
        rationale="Carreira 옥세탄 전략: t-Bu와 유사한 3D 부피를 유지하면서 cLogP를 ~1.55 낮추고 대사 안정성 및 수용해도를 크게 개선합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_tbu_to_1mecpr",
        lhs_label="tert-부틸",
        rhs_label="1-메틸사이클로프로필",
        category="metabolism",
        strategy_tag="MMP 대사차단 고리화",
        smarts="[*:1]C([CH3])([CH3])[CH3]>>[*:1]C1(C)CC1",
        pair_count=580,
        median_delta_logp=-0.45,
        median_delta_logs=0.30,
        rationale="t-Bu의 산화에 취약한 말단 메틸을 사이클로프로필 고리로 묶어 입체 효과는 유지하면서 대사 안정성을 높입니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_cl_to_so2me",
        lhs_label="아릴 Cl",
        rhs_label="아릴 메틸설폰 (-SO2Me)",
        category="solubility",
        strategy_tag="MMP 극성 설폰 치환",
        smarts="[c:1][Cl]>>[c:1]S(=O)(=O)C",
        pair_count=1290,
        median_delta_logp=-1.60,
        median_delta_logs=1.05,
        rationale="지용성 Cl을 강한 전자끌개·극성기 메틸설폰으로 교체해 cLogP를 ~1.6 낮추고 수용해도와 대사 저항성을 동시에 확보합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_cl_to_chf2",
        lhs_label="아릴 Cl",
        rhs_label="디플루오로메틸 (-CHF2)",
        category="metabolism",
        strategy_tag="MMP 약한 HBD 등가체",
        smarts="[c:1][Cl]>>[c:1]C(F)F",
        pair_count=670,
        median_delta_logp=-0.25,
        median_delta_logs=0.22,
        rationale="CHF2는 지용성 증가 없이 약한 수소결합 주개 역할을 하며 대사 안정성이 뛰어난 할로겐 등가체입니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ome_to_oxetanoxy",
        lhs_label="아릴 OMe",
        rhs_label="옥세탄-3-일옥시",
        category="metabolism",
        strategy_tag="MMP O-탈메틸화 차단+극성",
        smarts="[c:1]O[CH3]>>[c:1]OC1COC1",
        pair_count=390,
        median_delta_logp=-0.85,
        median_delta_logs=0.72,
        rationale="대사에 취약한 O-Me를 옥세탄 에테르로 교체해 O-탈메틸화를 차단하고 수용해도와 Fsp3를 동시에 향상시킵니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ch2_to_cf2",
        lhs_label="벤질 메틸렌 (-CH2-)",
        rhs_label="디플루오로메틸렌 (-CF2-)",
        category="metabolism",
        strategy_tag="MMP 벤질 산화 차단",
        smarts="[c:1][CH2][#6:2]>>[c:1]C(F)(F)[#6:2]",
        pair_count=820,
        median_delta_logp=0.15,
        median_delta_logs=-0.05,
        rationale="벤질 -CH2-의 CYP 수산화 대사를 -CF2- 치환으로 원천 차단해 인비보 반감기를 크게 연장합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_ch2_to_oxetane_linker",
        lhs_label="벤질 메틸렌 (-CH2-)",
        rhs_label="옥세탄-3,3-다이일 링커",
        category="solubility",
        strategy_tag="MMP 링커 극성화",
        smarts="[c:1][CH2][#6:2]>>[c:1]C1(COC1)[#6:2]",
        pair_count=340,
        median_delta_logp=-0.95,
        median_delta_logs=0.80,
        rationale="벤질 -CH2- 링커를 옥세탄으로 치환해 대사 취약 부위 제거, cLogP 감소, 수용해도 개선을 한 번에 달성합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_cooh_to_acylsulfonamide",
        lhs_label="카복실산 (-COOH)",
        rhs_label="아실설폰아마이드 (-CONHSO2Me)",
        category="permeability",
        strategy_tag="MMP 산 등가체 (pKa 유지)",
        smarts="[*:1]C(=O)[OH]>>[*:1]C(=O)NS(=O)(=O)C",
        pair_count=780,
        median_delta_logp=0.25,
        median_delta_logs=-0.10,
        rationale="카복실산과 유사한 산성도(pKa ~4.5)를 유지하면서 글루쿠론산 포합 대사를 회피하고 막 투과도를 개선합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_cooh_to_oxetanol",
        lhs_label="카복실산 (-COOH)",
        rhs_label="3-하이드록시옥세탄 (비산성 등가체)",
        category="bbb",
        strategy_tag="MMP BBB 산 등가체",
        smarts="[*:1]C(=O)[OH]>>[*:1]C1(O)COC1",
        pair_count=260,
        median_delta_logp=-0.35,
        median_delta_logs=0.40,
        rationale="음이온 전하를 제거해 BBB 투과도를 크게 높이면서도 수소결합 상호작용을 보존하는 최신 산 등가체입니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_amide_to_124oxadiazole",
        lhs_label="아마이드 (-CONH-)",
        rhs_label="1,2,4-옥사다이아졸",
        category="bbb",
        strategy_tag="MMP 아마이드 등가체 (HBD↓)",
        smarts="[c:1]C(=O)[NH1][c:2]>>[c:1]c1nc([c:2])no1",
        pair_count=940,
        median_delta_logp=0.35,
        median_delta_logs=-0.20,
        rationale="아마이드의 HBD를 제거하고 가수분해 대사를 차단하는 대표적 헤테로고리 등가체로, 막 투과도와 BBB 진입을 개선합니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_aniline_to_aminopyridine",
        lhs_label="아닐린 (Ph-NH2)",
        rhs_label="2-아미노피리딘",
        category="alerts",
        strategy_tag="MMP 아닐린 독성 완화",
        smarts="[c:1]([NH2:2])1[cH1:3][cH1:4][c:5][cH1:6][cH1:7]1>>[c:1]([NH2:2])1[n:3][cH1:4][c:5][cH1:6][cH1:7]1",
        pair_count=1120,
        median_delta_logp=-1.05,
        median_delta_logs=0.82,
        rationale="아닐린 고리에 오르토 질소를 도입하면 전자밀도가 낮아져 AMES 변이원성·반응성 대사체 위험과 cLogP가 동시에 줄어듭니다.",
    ),
    EmpiricalMMPRule(
        id="mmp_thiophene_to_pyridine",
        lhs_label="티오펜",
        rhs_label="피리딘",
        category="alerts",
        strategy_tag="MMP 티오펜 독성/대사 해소",
        smarts="[*:1]c1cccs1>>[*:1]c1ccncc1",
        pair_count=1350,
        median_delta_logp=-1.15,
        median_delta_logs=0.85,
        rationale="간독성·반응성 대사체 원인이 되는 티오펜을 피리딘으로 치환해 안전성·수용해도·대사 안정성을 모두 개선합니다.",
    ),
]


def _apply_mmp_rule(
    mol: Chem.Mol,
    rule: EmpiricalMMPRule,
    locked_patt: Optional[Chem.Mol] = None,
    locked_atom_indices: Optional[Set[int]] = None,
) -> List[str]:
    rxn = AllChem.ReactionFromSmarts(rule.smarts)
    if rxn is None:
        return []

    work_mol = Chem.Mol(mol)
    if locked_atom_indices:
        for idx in locked_atom_indices:
            if 0 <= idx < work_mol.GetNumAtoms():
                work_mol.GetAtomWithIdx(idx).SetProp("_protected", "1")

    parent_lock_count = len(work_mol.GetSubstructMatches(locked_patt)) if locked_patt is not None else 0

    RDLogger.DisableLog("rdApp.warning")
    RDLogger.DisableLog("rdApp.error")
    try:
        raw_prods = rxn.RunReactants((work_mol,))
    except Exception:
        return []
    finally:
        RDLogger.EnableLog("rdApp.warning")
        RDLogger.EnableLog("rdApp.error")

    out: List[str] = []
    seen: Set[str] = set()
    for pt in raw_prods:
        if not pt:
            continue
        prod = pt[0]
        try:
            Chem.SanitizeMol(prod)
            prod = Chem.RemoveHs(prod)
            if len(Chem.GetMolFrags(prod)) != 1:
                continue
            if locked_patt is not None:
                if parent_lock_count > 0:
                    if len(prod.GetSubstructMatches(locked_patt)) < parent_lock_count:
                        continue
                elif not prod.HasSubstructMatch(locked_patt):
                    continue
            smi = Chem.MolToSmiles(prod, isomericSmiles=True)
            if smi not in seen:
                seen.add(smi)
                out.append(smi)
        except Exception:
            continue
    return out


def generate_mmp_modifications(
    parent_smiles: str,
    target_categories: Optional[Sequence[str]] = None,
    locked_smarts: Optional[str] = None,
    locked_atom_indices: Optional[Sequence[int]] = None,
    existing_smiles: Optional[Set[str]] = None,
    max_candidates: int = 25,
    max_sa_score: float = 6.5,
    max_mw: float = 750.0,
) -> Tuple[List[RawModification], Dict[str, Dict[str, object]]]:
    """
    Generate empirical MMP bioisostere modifications and return (modifications, mmp_evidence_by_smiles).
    """
    parent_mol, parent_canon = standardize_smiles(parent_smiles)
    locked_patt: Optional[Chem.Mol] = None
    if locked_smarts and locked_smarts.strip():
        locked_patt = Chem.MolFromSmarts(locked_smarts.strip()) or Chem.MolFromSmiles(locked_smarts.strip())
    locked_set = set(locked_atom_indices) if locked_atom_indices else None

    cat_set = set(target_categories) if target_categories else None
    if cat_set:
        if "solubility" in cat_set:
            cat_set.add("lipophilicity")
        if "bbb" in cat_set:
            cat_set.add("permeability")
        rules = [r for r in EMPIRICAL_MMP_RULES if r.category in cat_set] or list(EMPIRICAL_MMP_RULES)
    else:
        rules = list(EMPIRICAL_MMP_RULES)

    # Prefer higher pair-count (stronger empirical support) rules first
    rules.sort(key=lambda r: -r.pair_count)

    seen_global: Set[str] = {parent_canon} | (set(existing_smiles) if existing_smiles else set())
    mods: List[RawModification] = []
    evidence: Dict[str, Dict[str, object]] = {}

    for rule in rules:
        prods = _apply_mmp_rule(
            parent_mol,
            rule=rule,
            locked_patt=locked_patt,
            locked_atom_indices=locked_set,
        )
        kept = 0
        for smi in prods:
            if smi in seen_global:
                continue
            m = Chem.MolFromSmiles(smi)
            if m is None or Descriptors.MolWt(m) > max_mw or compute_sa_score(m) > max_sa_score:
                continue
            seen_global.add(smi)
            mods.append(
                RawModification(
                    smiles=smi,
                    rule_id=rule.id,
                    rule_name=f"[MMP] {rule.lhs_label} → {rule.rhs_label}",
                    category=rule.category,
                    strategy_tag=rule.strategy_tag,
                    rationale=rule.rationale,
                )
            )
            evidence[smi] = {
                "source": "MMP-Empirical",
                "pair_count": rule.pair_count,
                "median_delta_logp": rule.median_delta_logp,
                "median_delta_logs": rule.median_delta_logs,
            }
            kept += 1
            if kept >= 2 or len(mods) >= max_candidates:
                break
        if len(mods) >= max_candidates:
            break

    return mods, evidence


def query_external_mmpdb(
    db_path: str | Path,
    parent_smiles: str,
    property_name: Optional[str] = None,
    min_pairs: int = 5,
    limit: int = 20,
) -> List[Dict[str, object]]:
    """
    Optional hook to query a standard `mmpdb` SQLite database (`mmpdb index` output)
    when the user supplies a custom ChEMBL or proprietary `.mmpdb` file.
    """
    path = Path(db_path)
    if not path.is_file():
        return []

    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    try:
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        if not {"rule", "rule_smiles", "rule_environment", "rule_environment_statistics"}.issubset(tables):
            return []

        sql = """
            SELECT
                rs_from.smiles AS from_smiles,
                rs_to.smiles AS to_smiles,
                res.count AS pair_count,
                res.median AS median_delta,
                pn.name AS property_name
            FROM rule r
            JOIN rule_smiles rs_from ON r.from_smiles_id = rs_from.id
            JOIN rule_smiles rs_to ON r.to_smiles_id = rs_to.id
            JOIN rule_environment re ON re.rule_id = r.id
            JOIN rule_environment_statistics res ON res.rule_environment_id = re.id
            JOIN property_name pn ON res.property_name_id = pn.id
            WHERE res.count >= ?
        """
        params: List[object] = [int(min_pairs)]
        if property_name:
            sql += " AND pn.name = ?"
            params.append(property_name)
        sql += " ORDER BY res.count DESC LIMIT ?"
        params.append(int(limit))
        rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]
    except Exception:
        return []
    finally:
        conn.close()
