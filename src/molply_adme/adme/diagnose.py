"""Automated ADME bottleneck diagnosis and medicinal chemistry recommendation generator."""

from __future__ import annotations

from typing import Dict, List, Optional

from molply_adme.core.models import (
    ADMEEndpointResult,
    DiagnosticIssue,
    PhysChemProperties,
    TargetProfilePreset,
)


def diagnose_adme(
    physchem: PhysChemProperties,
    endpoints: Dict[str, ADMEEndpointResult],
    liability_map: Optional[Dict[str, List[int]]] = None,
    tpp: TargetProfilePreset = TargetProfilePreset.ORAL,
) -> List[DiagnosticIssue]:
    """Identify ADME(+Tox) bottlenecks relative to the selected Target Product Profile (TPP)."""
    issues: List[DiagnosticIssue] = []
    lmap = liability_map or {}

    # 1. Lipophilicity (cLogP / LogD)
    clogp_limit = (
        3.5 if tpp == TargetProfilePreset.CNS
        else 3.0 if tpp == TargetProfilePreset.HIGH_SOLUBILITY
        else 5.5 if tpp == TargetProfilePreset.PROTAC
        else 6.0 if tpp == TargetProfilePreset.CYCLIC_PEPTIDE
        else 6.5 if tpp == TargetProfilePreset.MACROCYCLE
        else 4.2
    )
    if physchem.clogp > clogp_limit:
        sev = "fail" if physchem.clogp > clogp_limit + 0.8 else "warn"
        issues.append(
            DiagnosticIssue(
                bottleneck_key="lipophilicity",
                severity=sev,
                title=f"지용성 과다 (cLogP = {physchem.clogp:.2f})",
                detail=f"목표 프로파일({tpp.value}) 권장 기준(≤ {clogp_limit})을 초과하여 난용성·CYP 저해·비특이 결합 위험이 커집니다.",
                recommendation="페닐→피리딘/피리미딘 질소 치환, 지용성 알킬기 축소 또는 모르폴린·극성 치환기 도입을 권장합니다.",
            )
        )

    # 2. Aqueous Solubility (LogS)
    logs_ep = endpoints.get("solubility_logs")
    logs_limit = -3.0 if tpp == TargetProfilePreset.HIGH_SOLUBILITY else (-5.0 if tpp.is_bro5 else -4.0)
    if logs_ep and logs_ep.value < logs_limit:
        sev = "fail" if logs_ep.value < logs_limit - 1.2 else "warn"
        issues.append(
            DiagnosticIssue(
                bottleneck_key="solubility",
                severity=sev,
                title=f"수용해도 부족 (LogS = {logs_ep.value:.2f})",
                detail=f"예측 수용해도가 기준({logs_limit} log mol/L) 미만이며, 방향족 고리({physchem.aromatic_rings}개)·낮은 Fsp3({physchem.fsp3:.2f})가 용해도를 저하시킵니다.",
                recommendation="방향족 고리 포화화(Fsp3 증가), 헤테로고리 치환(Pyridine/Morpholine), 또는 가용화 작용기 도입을 권장합니다.",
            )
        )

    # 2b. bRo5 Flexibility / Linker Rigidification & HBD Masking
    if tpp == TargetProfilePreset.PROTAC and (physchem.rotatable_bonds > 13 or physchem.abbvie_mps > 14.0):
        issues.append(
            DiagnosticIssue(
                bottleneck_key="flexibility",
                severity="fail" if (physchem.rotatable_bonds > 16 or physchem.abbvie_mps > 18.0) else "warn",
                title=f"PROTAC 링커 과유연성 (RotB = {physchem.rotatable_bonds}, AbbVie MPS = {physchem.abbvie_mps:.1f})",
                detail="경구 PROTAC 권장 기준(RotB ≤ 14, AbbVie MPS ≤ 14)을 초과하여 세포·경구 투과도가 저하될 수 있습니다.",
                recommendation="유연한 PEG/알킬 링커를 피페라진·피페리딘·스피로·알카인 강직 링커로 치환하세요.",
            )
        )
    elif tpp == TargetProfilePreset.CYCLIC_PEPTIDE and not physchem.is_macrocycle:
        issues.append(
            DiagnosticIssue(
                bottleneck_key="flexibility",
                severity="fail",
                title=f"비고리형 구조 (매크로사이클 미탐지, 최대 고리 {physchem.largest_ring_size}원)",
                detail="고리형 펩타이드 기준(≥12원 매크로사이클)에 미달합니다.",
                recommendation="말단 간 고리화(Macrocyclization)를 검토하세요.",
            )
        )

    if tpp == TargetProfilePreset.CYCLIC_PEPTIDE and (physchem.exposed_amide_nh >= 3 or physchem.hbd > 5):
        issues.append(
            DiagnosticIssue(
                bottleneck_key="hbd_masking",
                severity="fail" if (physchem.exposed_amide_nh >= 4 or physchem.hbd > 6) else "warn",
                title=f"노출 아마이드 NH / HBD 과다 (노출 NH = {physchem.exposed_amide_nh}개, HBD = {physchem.hbd})",
                detail="용매에 노출된 아마이드 NH 탈수화 에너지가 고리형 펩타이드 수동 막 투과도를 저해합니다.",
                recommendation="아마이드 N-메틸화(NH→N-Me) 또는 뎁시펩타이드 치환으로 HBD를 차폐하세요.",
            )
        )
    elif tpp == TargetProfilePreset.PROTAC and physchem.hbd > 4:
        issues.append(
            DiagnosticIssue(
                bottleneck_key="hbd_masking",
                severity="fail" if physchem.hbd > 5 else "warn",
                title=f"PROTAC HBD 과다 (HBD = {physchem.hbd}, 권장 ≤ 4~5)",
                detail="경구 PROTAC에서 과도한 HBD는 P-gp 배출과 장 투과도 급감을 유발합니다.",
                recommendation="링커 부착부 NH→N-Me 또는 아마이드 N-메틸화로 HBD를 절감하세요.",
            )
        )

    # 3. Membrane Permeability / TPSA / HBD
    caco2_ep = endpoints.get("caco2")
    tpsa_limit = (
        90.0 if tpp == TargetProfilePreset.CNS
        else 200.0 if tpp in (TargetProfilePreset.PROTAC, TargetProfilePreset.MACROCYCLE)
        else 250.0 if tpp == TargetProfilePreset.CYCLIC_PEPTIDE
        else 130.0
    )
    if physchem.tpsa > tpsa_limit or (caco2_ep and caco2_ep.value < (-5.8 if tpp.is_bro5 else -5.3)):
        sev = "fail" if (physchem.tpsa > tpsa_limit + 20 or (caco2_ep and caco2_ep.value < (-6.2 if tpp.is_bro5 else -5.7))) else "warn"
        issues.append(
            DiagnosticIssue(
                bottleneck_key="permeability",
                severity=sev,
                title=f"막 투과도 저하 위험 (TPSA = {physchem.tpsa:.1f} Å², HBD = {physchem.hbd})",
                detail="높은 극성 표면적(TPSA) 또는 과도한 수소결합 주개(HBD)로 수동 확산 투과도가 떨어질 수 있습니다.",
                recommendation="카복실산→테트라졸 등 바이오아이소스터 치환, OH→OMe/F 또는 NH→N-Me 마스킹으로 HBD를 줄이세요.",
            )
        )

    # 4. BBB Penetration (CNS profile)
    bbb_ep = endpoints.get("bbb")
    if tpp == TargetProfilePreset.CNS and bbb_ep and bbb_ep.value < 0.65:
        issues.append(
            DiagnosticIssue(
                bottleneck_key="bbb",
                severity="fail" if bbb_ep.value < 0.45 else "warn",
                title=f"BBB 뇌 투과도 부족 (확률 {bbb_ep.value:.2f}, CNS MPO = {physchem.cns_mpo_score:.1f}/6)",
                detail="중추신경계(CNS) 약물 기준(TPSA < 75~90, HBD ≤ 2, P-gp 기질 회피)에 미달합니다.",
                recommendation="HBD 제거(OH→F/OMe), 극성 작용기 축소, 분자량 경량화(< 400 Da)를 권장합니다.",
            )
        )

    # 5. Metabolism & CYP450 Inhibition / Soft Spots
    cyp3a4 = endpoints.get("cyp3a4_inh")
    cyp2d6 = endpoints.get("cyp2d6_inh")
    cl_ep = endpoints.get("clearance_hep")
    soft_atoms = lmap.get("metabolic_soft_spot", [])
    if (
        (cyp3a4 and cyp3a4.value >= 0.45)
        or (cyp2d6 and cyp2d6.value >= 0.45)
        or (cl_ep and cl_ep.value >= 40.0)
        or len(soft_atoms) >= 2
    ):
        max_cyp = max(cyp3a4.value if cyp3a4 else 0.0, cyp2d6.value if cyp2d6 else 0.0)
        sev = "fail" if (max_cyp >= 0.65 or (cl_ep and cl_ep.value >= 65.0)) else "warn"
        issues.append(
            DiagnosticIssue(
                bottleneck_key="metabolism",
                severity=sev,
                title=f"대사 불안정 / CYP 저해 위험 (CYP3A4={cyp3a4.value if cyp3a4 else 0:.2f}, CYP2D6={cyp2d6.value if cyp2d6 else 0:.2f})",
                detail=f"CYP 산화 취약 부위(벤질/O-Me/N-Me/비치환 페닐 등) 또는 높은 지용성으로 대사 청소율이 높을 위험이 있습니다.",
                recommendation="대사 취약 부위에 F/CF3 도입(대사 차단), O-Me→O-CHF2/O-CF3, 방향족 고리 전자밀도 감소를 권장합니다.",
                atom_indices=soft_atoms,
            )
        )

    # 6. hERG Cardiotoxicity
    herg_ep = endpoints.get("herg")
    herg_atoms = lmap.get("herg_basic_center", [])
    if herg_ep and herg_ep.value >= 0.38:
        sev = "fail" if herg_ep.value >= 0.58 else "warn"
        issues.append(
            DiagnosticIssue(
                bottleneck_key="herg",
                severity=sev,
                title=f"hERG 심장독성 위험 (확률 {herg_ep.value:.2f})",
                detail=f"pH 7.4 순전하({physchem.net_charge_ph74:+d}) 및 지용성(cLogP {physchem.clogp:.2f}) 조합이 hERG 채널 결합 위험을 높입니다.",
                recommendation="염기성 아민의 pKa 완화(아마이드/모르폴린/β-불소화) 또는 지용성 감소·극성기 도입을 권장합니다.",
                atom_indices=herg_atoms,
            )
        )

    # 7. PAINS / Brenk / AMES / DILI Structural Alerts
    pains_brenk = [a for a in physchem.alerts if a.catalog in ("PAINS", "BRENK")]
    ames_ep = endpoints.get("ames")
    if pains_brenk or (ames_ep and ames_ep.value >= 0.45):
        names = ", ".join(sorted({a.name for a in pains_brenk})[:3])
        sev = "fail" if any(a.catalog == "PAINS" for a in pains_brenk) or (ames_ep and ames_ep.value >= 0.6) else "warn"
        issues.append(
            DiagnosticIssue(
                bottleneck_key="alerts",
                severity=sev,
                title=f"구조 경고 / 변이원성 위험 ({names or 'AMES 주의'})",
                detail="PAINS/Brenk 반응성 작용기(아닐린, 니트로, 알데하이드 등)가 포함되어 독성·비특이 결합 위험이 있습니다.",
                recommendation="니트로→시아노/CF3, 아닐린→아마이드/아미노피리딘 등 안전한 등가체로 치환하세요.",
                atom_indices=lmap.get("pains_brenk", []),
            )
        )

    # Sort: fail first, then warn
    issues.sort(key=lambda x: (0 if x.severity == "fail" else 1, x.bottleneck_key))
    return issues
