"""Curated Medicinal Chemistry SMARTS Transformation Rules (Bioisosteres, Soft-Spot Blocking, pKa & LogP Tuning)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Sequence


@dataclass(frozen=True)
class TransformationRule:
    id: str
    name: str
    category: str  # lipophilicity | solubility | metabolism | herg | permeability | bbb | alerts
    strategy_tag: str
    smarts: str
    rationale: str


MEDCHEM_RULES: List[TransformationRule] = [
    # -----------------------------------------------------------------------
    # 1. Lipophilicity Reduction & Aqueous Solubility (cLogP ↓, LogS ↑, Fsp3 ↑)
    # -----------------------------------------------------------------------
    TransformationRule(
        id="ph_to_4pyr",
        name="페닐 → 4-피리딘 (N-스캔)",
        category="lipophilicity",
        strategy_tag="헤테로아릴 N-치환",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[n:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1",
        rationale="페닐 고리에 질소 원자를 도입(피리딘화)하면 분자 크기 변화 없이 cLogP를 약 0.8~1.2 낮추고 수용해도를 개선합니다.",
    ),
    TransformationRule(
        id="ph_to_3pyr",
        name="페닐 → 3-피리딘 (N-스캔)",
        category="lipophilicity",
        strategy_tag="헤테로아릴 N-치환",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[cH1:1]1[n:2][c:3][cH1:4][cH1:5][cH1:6]1",
        rationale="메타 위치 피리딘 치환으로 지용성(cLogP)을 낮추고 CYP450 비특이 결합을 완화합니다.",
    ),
    TransformationRule(
        id="ph_to_pyrimidine",
        name="페닐 → 피리미딘",
        category="solubility",
        strategy_tag="이중 질소 헤테로고리",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[cH1:1]1[n:2][c:3][n:4][cH1:5][cH1:6]1",
        rationale="피리미딘 치환은 cLogP를 크게 감소(~1.5)시키고 방향족 산화 대사 저항성과 수용해도를 동시에 높입니다.",
    ),
    TransformationRule(
        id="cl_to_cn",
        name="아릴 Cl → CN (시아노 치환)",
        category="lipophilicity",
        strategy_tag="극성 등가체 치환",
        smarts="[c:1][Cl]>>[c:1]C#N",
        rationale="지용성이 큰 염소(Cl)를 전자끌개 극성기 시아노(CN)로 교체해 전자효과를 유지하면서 cLogP를 약 0.8 낮춥니다.",
    ),
    TransformationRule(
        id="cl_to_f",
        name="아릴 Cl → F (경량화)",
        category="lipophilicity",
        strategy_tag="할로겐 경량화",
        smarts="[c:1][Cl]>>[c:1]F",
        rationale="Cl을 F로 치환하여 분자량(MW)과 cLogP를 낮추고 대사 차단 효과는 유지합니다.",
    ),
    TransformationRule(
        id="br_to_f",
        name="아릴 Br → F",
        category="lipophilicity",
        strategy_tag="할로겐 경량화",
        smarts="[c:1][Br]>>[c:1]F",
        rationale="무겁고 지용성이 높은 Br을 F로 치환하여 MW와 cLogP를 동시에 개선합니다.",
    ),
    TransformationRule(
        id="ar_me_to_ch2oh",
        name="방향족 CH3 → CH2OH (극성 도입)",
        category="solubility",
        strategy_tag="가용화기 도입",
        smarts="[c:1][CH3]>>[c:1]CO",
        rationale="벤질 메틸기를 하이드록시메틸기로 변환해 cLogP를 낮추고 수용해도를 개선합니다.",
    ),
    TransformationRule(
        id="ar_me_to_ome",
        name="방향족 CH3 → OCH3",
        category="lipophilicity",
        strategy_tag="지용성 완화",
        smarts="[c:1][CH3]>>[c:1]OC",
        rationale="지용성 메틸기를 메톡시기로 전환해 극성을 소폭 높이고 벤질 산화 부위를 제거합니다.",
    ),
    TransformationRule(
        id="ar_et_to_me",
        name="방향족 Et → Me (사슬 축소)",
        category="lipophilicity",
        strategy_tag="지용성 사슬 축소",
        smarts="[c:1][CH2][CH3]>>[c:1]C",
        rationale="불필요한 지용성 에틸 사슬을 메틸로 단축하여 cLogP와 회전결합을 줄입니다.",
    ),
    TransformationRule(
        id="ar_ipr_to_cycpr",
        name="아이소프로필 → 사이클로프로필",
        category="solubility",
        strategy_tag="고리화 / 3D성 유지",
        smarts="[*:1][CH]([CH3])[CH3]>>[*:1]C1CC1",
        rationale="아이소프로필기를 사이클로프로필로 치환해 회전결합을 줄이고 대사 안정성 및 지용성을 개선합니다.",
    ),
    TransformationRule(
        id="cyclohexyl_to_thp",
        name="사이클로헥실 → 테트라하이드로피란(THP)",
        category="solubility",
        strategy_tag="산소 헤테로고리 도입",
        smarts="[C:1]1[CH2:2][CH2:3][CH2:4][CH2:5][CH2:6]1>>[C:1]1[CH2:2][CH2:3][O:4][CH2:5][CH2:6]1",
        rationale="지용성 사이클로헥실 고리에 고리 산소를 도입(THP)해 3차원 형태(Fsp3)를 유지하면서 cLogP를 약 1.3 낮춥니다.",
    ),
    TransformationRule(
        id="piperidine_to_morpholine",
        name="피페리딘 → 모르폴린",
        category="solubility",
        strategy_tag="가용화·pKa 완화",
        smarts="[N:1]1[CH2:2][CH2:3][CH2:4][CH2:5][CH2:6]1>>[N:1]1[CH2:2][CH2:3][O:4][CH2:5][CH2:6]1",
        rationale="피페리딘을 모르폴린으로 교체하면 cLogP를 낮추고 염기성 pKa를 ~2단위 낮춰 수용해도 개선과 hERG 위험 감소를 동시에 얻습니다.",
    ),
    TransformationRule(
        id="aryl_h_to_oh",
        name="방향족 C-H → C-OH (파라 극성화)",
        category="solubility",
        strategy_tag="수용해도 개선",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[c:1](O)1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1",
        rationale="비치환 페닐 파라 위치에 극성 OH를 도입해 cLogP 감소 및 수소결합능 확보로 수용해도를 높입니다.",
    ),
    TransformationRule(
        id="aryl_h_to_cn",
        name="방향족 C-H → C-CN",
        category="lipophilicity",
        strategy_tag="전자밀도 감소/극성화",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[c:1](C#N)1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1",
        rationale="방향족 고리에 시아노기를 도입해 전자밀도를 낮추고 CYP 산화 대사 및 지용성을 완화합니다.",
    ),
    TransformationRule(
        id="tbu_to_cf3",
        name="tert-부틸 → CF3 (대사차단·경량화)",
        category="lipophilicity",
        strategy_tag="지용성/대사 동시 개선",
        smarts="[*:1]C([CH3])([CH3])[CH3]>>[*:1]C(F)(F)F",
        rationale="지용성이 높고 산화에 취약한 t-Bu를 CF3로 교체해 입체 부피는 유사하게 유지하면서 대사 안정성과 cLogP를 개선합니다.",
    ),
    # -----------------------------------------------------------------------
    # 2. Metabolic Stability & CYP Blocking (Soft-Spot Protection)
    # -----------------------------------------------------------------------
    TransformationRule(
        id="ph_para_f",
        name="페닐 파라 위치 불소 도입 (p-H → p-F)",
        category="metabolism",
        strategy_tag="대사 차단 (불소화)",
        smarts="[cH1:1]1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1>>[c:1](F)1[cH1:2][c:3][cH1:4][cH1:5][cH1:6]1",
        rationale="비치환 페닐의 파라 위치는 CYP450 수산화의 대표적 취약 부위입니다. 불소(F) 도입으로 입체 방해 없이 대사를 차단합니다.",
    ),
    TransformationRule(
        id="benzylic_me_to_cf3",
        name="벤질 CH3 → CF3 (벤질 산화 차단)",
        category="metabolism",
        strategy_tag="대사 차단 (CF3)",
        smarts="[c:1][CH3]>>[c:1]C(F)(F)F",
        rationale="CYP 산화에 취약한 벤질 메틸기를 CF3로 치환해 대사 안정성(반감기)을 크게 향상시킵니다.",
    ),
    TransformationRule(
        id="benzylic_me_to_f",
        name="벤질 CH3 → F",
        category="metabolism",
        strategy_tag="대사 취약기 제거",
        smarts="[c:1][CH3]>>[c:1]F",
        rationale="벤질 메틸기를 불소로 교체해 벤질 산화 경로를 제거하고 cLogP도 소폭 낮춥니다.",
    ),
    TransformationRule(
        id="ome_to_ocf3",
        name="방향족 OMe → OCF3 (O-탈메틸화 차단)",
        category="metabolism",
        strategy_tag="O-탈메틸화 차단",
        smarts="[c:1]O[CH3]>>[c:1]OC(F)(F)F",
        rationale="아릴 메톡시기의 빠른 CYP O-탈메틸화를 차단하기 위해 트리플루오로메톡시(OCF3) 등가체로 치환합니다.",
    ),
    TransformationRule(
        id="ome_to_ochf2",
        name="방향족 OMe → OCHF2 (디플루오로메톡시)",
        category="metabolism",
        strategy_tag="O-탈메틸화 차단",
        smarts="[c:1]O[CH3]>>[c:1]OC(F)F",
        rationale="OMe를 OCHF2로 치환하면 O-탈메틸화 대사를 억제하면서도 OCF3보다 지용성 증가를 최소화합니다.",
    ),
    TransformationRule(
        id="nme_to_nh",
        name="아민/아마이드 N-Me → N-H (탈메틸화 제거)",
        category="metabolism",
        strategy_tag="N-탈메틸화 제거",
        smarts="[N;X3;!$([N+](=O)[O-]):1][CH3]>>[NH:1]",
        rationale="대사 취약 N-Me 그룹을 제거하여 N-탈메틸화 대사체 생성을 방지하고 cLogP를 낮춥니다.",
    ),
    TransformationRule(
        id="thiophene_to_thiazole",
        name="티오펜 → 티아졸 (반응성 대사 차단)",
        category="metabolism",
        strategy_tag="고리 안정화",
        smarts="[s:1]1[cH1:2][cH1:3][c:4][cH1:5]1>>[s:1]1[cH1:2][n:3][c:4][cH1:5]1",
        rationale="전자 풍부 티오펜 고리의 에폭사이드/S-옥사이드 반응성 대사체 위험을 티아졸 치환으로 크게 줄이고 cLogP도 낮춥니다.",
    ),
    TransformationRule(
        id="furan_to_oxazole",
        name="퓨란 → 옥사졸 (반응성 대사 차단)",
        category="metabolism",
        strategy_tag="고리 안정화",
        smarts="[o:1]1[cH1:2][cH1:3][c:4][cH1:5]1>>[o:1]1[cH1:2][n:3][c:4][cH1:5]1",
        rationale="간독성(DILI) 원인이 되는 퓨란 고리를 대사적으로 안정한 옥사졸로 교체합니다.",
    ),
    TransformationRule(
        id="benzylic_ch2_to_o",
        name="벤질 링커 -CH2- → -O- (에테르 링커)",
        category="metabolism",
        strategy_tag="벤질 산화 차단",
        smarts="[c:1][CH2][#6:2]>>[c:1]O[#6:2]",
        rationale="산화가 쉬운 벤질 메틸렌(-CH2-)을 산소(-O-)로 교체해 대사 안정성과 극성을 함께 개선합니다.",
    ),
    # -----------------------------------------------------------------------
    # 3. hERG Cardiotoxicity Attenuation (Basicity pKa ↓, Lipophilicity ↓)
    # -----------------------------------------------------------------------
    TransformationRule(
        id="piperazine_nme_to_nac",
        name="N-메틸 피페라진 → N-아세틸 피페라진",
        category="herg",
        strategy_tag="염기성 중화 (hERG 완화)",
        smarts="[N:1]1[CH2:2][CH2:3][N:4]([CH3])[CH2:5][CH2:6]1>>[N:1]1[CH2:2][CH2:3][N:4](C(=O)C)[CH2:5][CH2:6]1",
        rationale="말단 염기성 N-메틸 아민을 중성 아세틸 아마이드로 전환해 pH 7.4 양전하를 제거하고 hERG·CYP2D6 저해 위험을 크게 낮춥니다.",
    ),
    TransformationRule(
        id="sec_amine_to_amide",
        name="2차 지방족 아민 → N-아세틸 아마이드",
        category="herg",
        strategy_tag="염기성 아민 중화",
        smarts="[#6;A:1][NH1;X3;!$(NC=O);!$(NS=O):2][#6;A:3]>>[#6:1][N:2](C(=O)C)[#6:3]",
        rationale="강염기성 2차 아민을 아마이드로 전환하여 pH 7.4 양이온성을 없애 hERG 결합력을 크게 약화시킵니다.",
    ),
    TransformationRule(
        id="sec_amine_to_sulfonamide",
        name="2차 지방족 아민 → 메틸설폰아마이드",
        category="herg",
        strategy_tag="설폰아마이드 중화",
        smarts="[#6;A:1][NH1;X3;!$(NC=O);!$(NS=O):2][#6;A:3]>>[#6:1][N:2](S(=O)(=O)C)[#6:3]",
        rationale="염기성 아민을 극성 중성 설폰아마이드로 전환해 hERG 위험과 cLogP를 동시에 낮춥니다.",
    ),
    TransformationRule(
        id="piperidine_to_44_difluoropiperidine",
        name="피페리딘 → 4,4-디플루오로피페리딘",
        category="herg",
        strategy_tag="불소 유도 pKa 저하",
        smarts="[N:1]1[CH2:2][CH2:3][CH2:4][CH2:5][CH2:6]1>>[N:1]1[CH2:2][CH2:3][C:4](F)(F)[CH2:5][CH2:6]1",
        rationale="고리 4번 위치 디플루오로 도입으로 질소 원자의 pKa를 약 2.5단위 낮춰 hERG 위험을 줄이면서 아민 약효단은 유지합니다.",
    ),
    TransformationRule(
        id="nme2_to_morpholine",
        name="디메틸아민(-NMe2) → 모르폴린",
        category="herg",
        strategy_tag="염기성·대사 동시 완화",
        smarts="[*:1][N;X3]([CH3])[CH3]>>[*:1]N1CCOCC1",
        rationale="강염기성 NMe2(pKa ~9.5)를 약염기성 모르폴린(pKa ~7.0)으로 치환해 hERG 위험과 N-탈메틸화 대사를 동시에 개선합니다.",
    ),
    # -----------------------------------------------------------------------
    # 4. Permeability & BBB Optimization (TPSA ↓, HBD ↓, Acid Bioisosteres)
    # -----------------------------------------------------------------------
    TransformationRule(
        id="cooh_to_tetrazole",
        name="카복실산(-COOH) → 테트라졸 (바이오아이소스터)",
        category="permeability",
        strategy_tag="산 바이오아이소스터",
        smarts="[*:1]C(=O)[OH]>>[*:1]c1nnn[nH]1",
        rationale="카복실산의 대표적 등가체인 테트라졸로 치환하여 산성 결합력은 유지하면서 막 투과도 및 글루쿠론산 포합 대사 저항성을 개선합니다.",
    ),
    TransformationRule(
        id="cooh_to_amide",
        name="카복실산(-COOH) → 1차 아마이드(-CONH2)",
        category="bbb",
        strategy_tag="음이온 전하 제거 (BBB)",
        smarts="[*:1]C(=O)[OH]>>[*:1]C(=O)N",
        rationale="pH 7.4에서 음이온으로 존재해 BBB·막 투과를 막는 카복실산을 중성 아마이드로 전환합니다.",
    ),
    TransformationRule(
        id="cooh_to_methyl_amide",
        name="카복실산(-COOH) → N-메틸 아마이드",
        category="bbb",
        strategy_tag="전하 제거·HBD 축소",
        smarts="[*:1]C(=O)[OH]>>[*:1]C(=O)NC",
        rationale="음이온성 카복실산을 HBD가 1개뿐인 N-메틸 아마이드로 바꿔 경구 흡수 및 BBB 투과도를 높입니다.",
    ),
    TransformationRule(
        id="phenol_oh_to_ome",
        name="페놀 -OH → -OCH3 (HBD 마스킹)",
        category="bbb",
        strategy_tag="HBD 감소 / 포합 차단",
        smarts="[c:1][OH]>>[c:1]OC",
        rationale="페놀성 OH는 높은 TPSA·HBD 및 빠른 Phase II(글루쿠론산/황산 포합) 대사의 원인입니다. 메틸화로 BBB와 투과도를 개선합니다.",
    ),
    TransformationRule(
        id="phenol_oh_to_f",
        name="페놀 -OH → -F (HBD 제거)",
        category="bbb",
        strategy_tag="TPSA·HBD 축소",
        smarts="[c:1][OH]>>[c:1]F",
        rationale="페놀 OH를 불소로 대체하여 TPSA(~20 Å²)와 HBD를 크게 줄여 BBB 투과도 및 대사 안정성을 개선합니다.",
    ),
    TransformationRule(
        id="amide_nh_to_nme",
        name="2차 아마이드 -CONH- → -CON(Me)- (HBD 제거)",
        category="permeability",
        strategy_tag="HBD 마스킹",
        smarts="[C:1](=[O:2])[NH1:3][#6:4]>>[C:1](=[O:2])[N:3](C)[#6:4]",
        rationale="아마이드 NH를 N-메틸화해 HBD와 TPSA를 줄여 수동 막 투과도와 BBB 진입을 개선합니다.",
    ),
    # -----------------------------------------------------------------------
    # 5. Structural Alerts / Toxicophore Removal (PAINS / Brenk / AMES)
    # -----------------------------------------------------------------------
    TransformationRule(
        id="nitro_to_cn",
        name="니트로(-NO2) → 시아노(-CN)",
        category="alerts",
        strategy_tag="독성작용기(NO2) 제거",
        smarts="[c:1][N+](=O)[O-]>>[c:1]C#N",
        rationale="AMES 변이원성·간독성의 주범인 방향족 니트로기를 유사한 전자끌개 성질의 안전한 시아노기로 대체합니다.",
    ),
    TransformationRule(
        id="nitro_to_cf3",
        name="니트로(-NO2) → CF3",
        category="alerts",
        strategy_tag="독성작용기(NO2) 제거",
        smarts="[c:1][N+](=O)[O-]>>[c:1]C(F)(F)F",
        rationale="변이원성 위험이 큰 방향족 니트로기를 대사적으로 안정한 전자끌개 CF3로 교체합니다.",
    ),
    TransformationRule(
        id="nitro_to_so2me",
        name="니트로(-NO2) → 메틸설폰(-SO2Me)",
        category="alerts",
        strategy_tag="독성작용기(NO2) 제거",
        smarts="[c:1][N+](=O)[O-]>>[c:1]S(=O)(=O)C",
        rationale="니트로기의 수소결합 받개 및 전자끌개 특성을 유지하면서 변이원성 경고를 해소하고 수용해도도 높입니다.",
    ),
    TransformationRule(
        id="aniline_to_acetanilide",
        name="아닐린(-NH2) → 아세트아마이드(-NHAc)",
        category="alerts",
        strategy_tag="아닐린 독성 완화",
        smarts="[c:1][NH2]>>[c:1]NC(=O)C",
        rationale="아닐린(1차 방향족 아민)의 AMES 변이원성·퀴논이민 반응성 대사체 위험을 아세틸화로 완화합니다.",
    ),
    TransformationRule(
        id="aldehyde_to_amide",
        name="알데하이드(-CHO) → 아마이드(-CONH2)",
        category="alerts",
        strategy_tag="반응성 알데하이드 제거",
        smarts="[*:1][CX3H1]=O>>[*:1]C(=O)N",
        rationale="비특이적 공유결합 독성(Brenk 경고)을 유발하는 알데하이드를 안정한 아마이드로 전환합니다.",
    ),
]


def get_rules_for_categories(categories: Optional[Sequence[str]] = None) -> List[TransformationRule]:
    """Return rules matching requested bottleneck categories (or all rules if None/empty)."""
    if not categories:
        return list(MEDCHEM_RULES)
    cat_set = set(categories)
    # Couple lipophilicity <-> solubility closely so users fixing either get synergistic bioisosteres
    if "solubility" in cat_set:
        cat_set.add("lipophilicity")
    if "bbb" in cat_set:
        cat_set.add("permeability")
    selected = [r for r in MEDCHEM_RULES if r.category in cat_set]
    return selected or list(MEDCHEM_RULES)
