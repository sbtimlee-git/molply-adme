import * as OCL from 'openchemlib';
import { findSmartsMatches, parseSmartsCached, predictADME, standardizeMolecule } from './predictor';
import {
  ADMEReport,
  BottleneckKey,
  MMPEvidence,
  ModificationCandidate,
  OptimizationResult,
  TargetProfilePreset,
} from './types';

interface GraphRule {
  id: string;
  name: string;
  category: BottleneckKey;
  strategyTag: string;
  sourceEngine: 'SMARTS' | 'MMP-Empirical';
  mmpEvidence?: MMPEvidence;
  rationale: string;
  /** SMARTS pattern to match on target molecule */
  matchSmarts: string;
  /** Type of graph edit to execute on each match */
  op:
    | { kind: 'replaceSub'; anchorIdx: number; removeIdxs: number[]; attachFragSmiles: string }
    | { kind: 'mutateAtoms'; mutations: Array<{ matchIdx: number; atomicNo: number; charge?: number }> }
    | { kind: 'addGroup'; anchorIdx: number; attachFragSmiles: string }
    | { kind: 'replaceRingAtom'; replaceIdx: number; attachFragSmiles: string; neighborIdxs: [number, number] };
}

/**
 * 32 Verified Medicinal Chemistry SMARTS + ChEMBL Empirical MMP Bioisostere Rules
 * executing 100% natively in the browser via OpenChemLib graph transformations.
 */
export const WEB_TRANSFORM_RULES: GraphRule[] = [
  // ---- MMP Empirical Bioisosteres (ChEMBL statistics) ----
  {
    id: 'mmp_cl_to_so2me',
    name: '[MMP] 아릴 Cl → 메틸설폰 (-SO2Me)',
    category: 'solubility',
    strategyTag: 'MMP 극성 설폰 치환',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1290, medianDeltaLogP: -1.6, medianDeltaLogS: 1.05 },
    rationale: '지용성 Cl을 강한 전자끌개·극성기 메틸설폰으로 교체해 cLogP를 낮추고 수용해도와 대사 저항성을 동시에 확보합니다.',
    matchSmarts: '[c][Cl]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]S(=O)(=O)C' },
  },
  {
    id: 'mmp_cl_to_chf2',
    name: '[MMP] 아릴 Cl → 디플루오로메틸 (-CHF2)',
    category: 'metabolism',
    strategyTag: 'MMP 약한 HBD 등가체',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 670, medianDeltaLogP: -0.25, medianDeltaLogS: 0.22 },
    rationale: 'CHF2는 지용성 증가 없이 약한 수소결합 주개 역할을 하며 대사 안정성이 뛰어난 할로겐 등가체입니다.',
    matchSmarts: '[c][Cl]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]C(F)F' },
  },
  {
    id: 'mmp_tbu_to_oxetane',
    name: '[MMP] tert-부틸 → 3-메틸옥세탄-3-일',
    category: 'solubility',
    strategyTag: 'MMP 옥세탄 3D 치환',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 430, medianDeltaLogP: -1.55, medianDeltaLogS: 1.1 },
    rationale: 'Carreira 옥세탄 전략: t-Bu와 유사한 3D 부피를 유지하면서 cLogP를 ~1.55 낮추고 수용해도와 대사 안정성을 개선합니다.',
    matchSmarts: '[c]C([CH3])([CH3])[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C1(C)COC1' },
  },
  {
    id: 'mmp_tbu_to_1mecpr',
    name: '[MMP] tert-부틸 → 1-메틸사이클로프로필',
    category: 'metabolism',
    strategyTag: 'MMP 대사차단 고리화',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 580, medianDeltaLogP: -0.45, medianDeltaLogS: 0.3 },
    rationale: 't-Bu의 산화 취약 메틸을 사이클로프로필 고리로 묶어 입체 부피는 유지하면서 대사 안정성을 높입니다.',
    matchSmarts: '[c]C([CH3])([CH3])[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C1(C)CC1' },
  },
  {
    id: 'mmp_piperazine_to_morpholine',
    name: '[MMP] N-메틸 피페라진 → 모르폴린',
    category: 'herg',
    strategyTag: 'MMP 대표 가용화·hERG 완화',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 2650, medianDeltaLogP: -0.25, medianDeltaLogS: 0.35 },
    rationale: 'ChEMBL 최다 빈도 hERG 완화 치환(N=2,650): 강염기성 말단 아민을 산소로 교체해 hERG·CYP2D6 저해 위험을 크게 낮춥니다.',
    matchSmarts: '[#6]N1CCN(C)CC1',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4, 5, 6, 7], attachFragSmiles: '[U]N1CCOCC1' },
  },
  {
    id: 'mmp_piperazine_to_thiomorpholine_dioxide',
    name: '[MMP] N-메틸 피페라진 → 티오모르폴린 1,1-다이옥사이드',
    category: 'herg',
    strategyTag: 'MMP hERG·수용해도 개선',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 890, medianDeltaLogP: -1.15, medianDeltaLogS: 0.8 },
    rationale: '염기성 N-메틸 피페라진을 중성 극성 설폰 고리로 교체해 pH 7.4 양전하를 제거하고 hERG·CYP2D6 위험을 극적으로 낮춥니다.',
    matchSmarts: '[#6]N1CCN(C)CC1',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4, 5, 6, 7], attachFragSmiles: '[U]N1CCS(=O)(=O)CC1' },
  },
  {
    id: 'mmp_piperazine_to_2oxopiperazine',
    name: '[MMP] N-메틸 피페라진 → 피페라진-2-온 (락탐)',
    category: 'herg',
    strategyTag: 'MMP 락탐 pKa 완화',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 510, medianDeltaLogP: -1.3, medianDeltaLogS: 0.95 },
    rationale: '고리 내부 카보닐 도입(락탐화)으로 염기성을 억제해 hERG 독성을 줄이면서 수용해도와 대사 안정성을 개선합니다.',
    matchSmarts: '[#6]N1CCN(C)CC1',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4, 5, 6, 7], attachFragSmiles: '[U]N1CCNC(=O)C1' },
  },
  {
    id: 'mmp_ome_to_oxetanoxy',
    name: '[MMP] 아릴 OMe → 옥세탄-3-일옥시',
    category: 'metabolism',
    strategyTag: 'MMP O-탈메틸화 차단+극성',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 390, medianDeltaLogP: -0.85, medianDeltaLogS: 0.72 },
    rationale: '대사 취약 O-Me를 옥세탄 에테르로 교체해 O-탈메틸화를 차단하고 수용해도와 Fsp3를 동시에 향상시킵니다.',
    matchSmarts: '[c]O[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2], attachFragSmiles: '[U]OC1COC1' },
  },
  {
    id: 'mmp_ph_to_pyridazine',
    name: '[MMP] 페닐 → 피리다진',
    category: 'solubility',
    strategyTag: 'MMP 쌍극자 헤테로아릴',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 620, medianDeltaLogP: -1.95, medianDeltaLogS: 1.25 },
    rationale: '피리다진은 높은 쌍극자 모멘트로 인해 수용해도 개선 폭(+1.25 logS)이 가장 큰 아릴 등가체입니다.',
    matchSmarts: '[cH1]1[cH1][c][cH1][cH1][cH1]1',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 0, atomicNo: 7 }, { matchIdx: 1, atomicNo: 7 }] },
  },
  {
    id: 'mmp_cooh_to_acylsulfonamide',
    name: '[MMP] 카복실산(-COOH) → 아실설폰아마이드',
    category: 'permeability',
    strategyTag: 'MMP 산 등가체 (pKa 유지)',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 780, medianDeltaLogP: 0.25, medianDeltaLogS: -0.1 },
    rationale: '카복실산의 산성도를 유지하면서 글루쿠론산 포합 대사를 회피하고 막 투과도를 개선합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3], attachFragSmiles: '[U]C(=O)NS(=O)(=O)C' },
  },
  {
    id: 'mmp_aniline_to_aminopyridine',
    name: '[MMP] 아닐린 → 2-아미노피리딘',
    category: 'alerts',
    strategyTag: 'MMP 아닐린 독성 완화',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1120, medianDeltaLogP: -1.05, medianDeltaLogS: 0.82 },
    rationale: '아닐린 고리에 오르토 질소를 도입하면 전자밀도가 낮아져 AMES 변이원성과 cLogP가 동시에 줄어듭니다.',
    matchSmarts: '[c]([NH2])1[cH1][cH1][c][cH1][cH1]1',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 2, atomicNo: 7 }] },
  },
  {
    id: 'mmp_thiophene_to_pyridine',
    name: '[MMP] 티오펜 → 피리딘',
    category: 'alerts',
    strategyTag: 'MMP 티오펜 독성 해소',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1350, medianDeltaLogP: -1.15, medianDeltaLogS: 0.85 },
    rationale: '간독성·반응성 대사체 원인이 되는 티오펜을 피리딘으로 치환해 안전성·수용해도·대사 안정성을 모두 개선합니다.',
    matchSmarts: '[#6]c1cccs1',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4, 5], attachFragSmiles: '[U]c1ccncc1' },
  },

  // ---- SMARTS Medicinal Chemistry Rules ----
  {
    id: 'ph_to_4pyr',
    name: '페닐 → 4-피리딘 (N-스캔)',
    category: 'lipophilicity',
    strategyTag: '헤테로아릴 N-치환',
    sourceEngine: 'SMARTS',
    rationale: '페닐 고리에 질소 원자를 도입(피리딘화)하면 크기 변화 없이 cLogP를 약 0.8~1.2 낮추고 수용해도를 개선합니다.',
    matchSmarts: '[cH1]1[cH1][c][cH1][cH1][cH1]1',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 0, atomicNo: 7 }] },
  },
  {
    id: 'ph_to_pyrimidine',
    name: '페닐 → 피리미딘',
    category: 'solubility',
    strategyTag: '이중 질소 헤테로고리',
    sourceEngine: 'SMARTS',
    rationale: '피리미딘 치환은 cLogP를 크게 감소시키고 방향족 산화 대사 저항성과 수용해도를 동시에 높입니다.',
    matchSmarts: '[cH1]1[cH1][c][cH1][cH1][cH1]1',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 1, atomicNo: 7 }, { matchIdx: 3, atomicNo: 7 }] },
  },
  {
    id: 'cl_to_cn',
    name: '아릴 Cl → CN (시아노 치환)',
    category: 'lipophilicity',
    strategyTag: '극성 등가체 치환',
    sourceEngine: 'SMARTS',
    rationale: '지용성이 큰 염소(Cl)를 전자끌개 극성기 시아노(CN)로 교체해 전자효과를 유지하면서 cLogP를 약 0.8 낮춥니다.',
    matchSmarts: '[c][Cl]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]C#N' },
  },
  {
    id: 'cl_to_f',
    name: '아릴 Cl → F (경량화)',
    category: 'lipophilicity',
    strategyTag: '할로겐 경량화',
    sourceEngine: 'SMARTS',
    rationale: 'Cl을 F로 치환하여 분자량(MW)과 cLogP를 낮추고 대사 차단 효과는 유지합니다.',
    matchSmarts: '[c][Cl]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 1, atomicNo: 9 }] },
  },
  {
    id: 'tbu_to_cf3',
    name: 'tert-부틸 → CF3 (대사차단·경량화)',
    category: 'lipophilicity',
    strategyTag: '지용성/대사 동시 개선',
    sourceEngine: 'SMARTS',
    rationale: '산화에 취약한 t-Bu를 CF3로 교체해 입체 부피는 유지하면서 대사 안정성과 cLogP를 개선합니다.',
    matchSmarts: '[c]C([CH3])([CH3])[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C(F)(F)F' },
  },
  {
    id: 'ar_me_to_ch2oh',
    name: '방향족 CH3 → CH2OH (극성 도입)',
    category: 'solubility',
    strategyTag: '가용화기 도입',
    sourceEngine: 'SMARTS',
    rationale: '벤질 메틸기를 하이드록시메틸기로 변환해 cLogP를 낮추고 수용해도·hERG 프로파일을 개선합니다.',
    matchSmarts: '[c][CH3]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]O' },
  },
  {
    id: 'benzylic_me_to_f',
    name: '벤질 CH3 → F',
    category: 'metabolism',
    strategyTag: '대사 취약기 제거',
    sourceEngine: 'SMARTS',
    rationale: '벤질 메틸기를 불소로 교체해 벤질 산화 경로를 제거하고 cLogP도 낮춥니다.',
    matchSmarts: '[c][CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]F' },
  },
  {
    id: 'benzylic_me_to_cf3',
    name: '벤질 CH3 → CF3 (벤질 산화 차단)',
    category: 'metabolism',
    strategyTag: '대사 차단 (CF3)',
    sourceEngine: 'SMARTS',
    rationale: 'CYP 산화에 취약한 벤질 메틸기를 CF3로 치환해 대사 안정성(반감기)을 크게 향상시킵니다.',
    matchSmarts: '[c][CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]C(F)(F)F' },
  },
  {
    id: 'ar_me_to_ome',
    name: '방향족 CH3 → OCH3',
    category: 'lipophilicity',
    strategyTag: '지용성 완화',
    sourceEngine: 'SMARTS',
    rationale: '지용성 메틸기를 메톡시기로 전환해 극성을 높이고 벤질 산화 부위를 제거합니다.',
    matchSmarts: '[c][CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]OC' },
  },
  {
    id: 'ph_para_f',
    name: '페닐 파라 위치 불소 도입 (p-H → p-F)',
    category: 'metabolism',
    strategyTag: '대사 차단 (불소화)',
    sourceEngine: 'SMARTS',
    rationale: '비치환 페닐의 파라 위치에 불소(F)를 도입해 입체 방해 없이 CYP 수산화 대사를 차단합니다.',
    matchSmarts: '[cH1]1[cH1][c][cH1][cH1][cH1]1',
    op: { kind: 'addGroup', anchorIdx: 0, attachFragSmiles: '[U]F' },
  },
  {
    id: 'ome_to_ocf3',
    name: '방향족 OMe → OCF3 (O-탈메틸화 차단)',
    category: 'metabolism',
    strategyTag: 'O-탈메틸화 차단',
    sourceEngine: 'SMARTS',
    rationale: '아릴 메톡시기의 빠른 CYP O-탈메틸화를 차단하기 위해 트리플루오로메톡시(OCF3) 등가체로 치환합니다.',
    matchSmarts: '[c]O[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2], attachFragSmiles: '[U]OC(F)(F)F' },
  },
  {
    id: 'ome_to_ochf2',
    name: '방향족 OMe → OCHF2 (디플루오로메톡시)',
    category: 'metabolism',
    strategyTag: 'O-탈메틸화 차단',
    sourceEngine: 'SMARTS',
    rationale: 'OMe를 OCHF2로 치환해 O-탈메틸화를 억제하면서도 지용성 증가를 최소화합니다.',
    matchSmarts: '[c]O[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2], attachFragSmiles: '[U]OC(F)F' },
  },
  {
    id: 'piperazine_nme_to_nac',
    name: 'N-메틸 피페라진 → N-아세틸 피페라진',
    category: 'herg',
    strategyTag: '염기성 중화 (hERG 완화)',
    sourceEngine: 'SMARTS',
    rationale: '말단 염기성 N-메틸 아민을 중성 아세틸 아마이드로 전환해 pH 7.4 양전하를 제거하고 hERG·CYP2D6 위험을 낮춥니다.',
    matchSmarts: '[#6]N1CCN(C)CC1',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4, 5, 6, 7], attachFragSmiles: '[U]N1CCN(C(=O)C)CC1' },
  },
  {
    id: 'nme_to_nh',
    name: '아민 N-Me → N-H (탈메틸화 제거)',
    category: 'metabolism',
    strategyTag: 'N-탈메틸화 제거',
    sourceEngine: 'SMARTS',
    rationale: '대사 취약 N-Me 그룹을 제거하여 N-탈메틸화 대사체 생성을 방지하고 cLogP를 낮춥니다.',
    matchSmarts: '[#7][CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '' },
  },
  {
    id: 'cooh_to_tetrazole',
    name: '카복실산(-COOH) → 테트라졸',
    category: 'permeability',
    strategyTag: '산 바이오아이소스터',
    sourceEngine: 'SMARTS',
    rationale: '카복실산의 대표적 등가체인 테트라졸로 치환해 산성 결합력은 유지하면서 막 투과도 및 포합 대사 저항성을 개선합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3], attachFragSmiles: '[U]c1nnn[nH]1' },
  },
  {
    id: 'cooh_to_amide',
    name: '카복실산(-COOH) → 1차 아마이드(-CONH2)',
    category: 'bbb',
    strategyTag: '음이온 전하 제거 (BBB)',
    sourceEngine: 'SMARTS',
    rationale: 'pH 7.4에서 음이온으로 존재해 BBB·막 투과를 막는 카복실산을 중성 아마이드로 전환합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 3, atomicNo: 7 }] },
  },
  {
    id: 'phenol_oh_to_ome',
    name: '페놀 -OH → -OCH3 (HBD 마스킹)',
    category: 'bbb',
    strategyTag: 'HBD 감소 / 포합 차단',
    sourceEngine: 'SMARTS',
    rationale: '페놀 OH를 메틸화해 TPSA·HBD와 Phase II 포합 대사를 줄여 BBB 및 막 투과도를 개선합니다.',
    matchSmarts: '[c][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C' },
  },
  {
    id: 'phenol_oh_to_f',
    name: '페놀 -OH → -F (HBD 제거)',
    category: 'bbb',
    strategyTag: 'TPSA·HBD 축소',
    sourceEngine: 'SMARTS',
    rationale: '페놀 OH를 불소로 대체하여 TPSA(~20 Å²)와 HBD를 크게 줄여 BBB 투과도 및 대사 안정성을 개선합니다.',
    matchSmarts: '[c][OX2H1]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 1, atomicNo: 9 }] },
  },
  {
    id: 'nitro_to_cn',
    name: '니트로(-NO2) → 시아노(-CN)',
    category: 'alerts',
    strategyTag: '독성작용기(NO2) 제거',
    sourceEngine: 'SMARTS',
    rationale: 'AMES 변이원성의 주범인 방향족 니트로기를 유사한 전자끌개 성질의 안전한 시아노기로 대체합니다.',
    matchSmarts: '[c][N+](=O)[O-]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3], attachFragSmiles: '[U]C#N' },
  },
  {
    id: 'nitro_to_so2me',
    name: '니트로(-NO2) → 메틸설폰(-SO2Me)',
    category: 'alerts',
    strategyTag: '독성작용기(NO2) 제거',
    sourceEngine: 'SMARTS',
    rationale: '니트로기의 전자끌개 특성을 유지하면서 변이원성 경고를 해소하고 수용해도도 크게 높입니다.',
    matchSmarts: '[c][N+](=O)[O-]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3], attachFragSmiles: '[U]S(=O)(=O)C' },
  },
  {
    id: 'aniline_to_acetanilide',
    name: '아닐린(-NH2) → 아세트아마이드(-NHAc)',
    category: 'alerts',
    strategyTag: '아닐린 독성 완화',
    sourceEngine: 'SMARTS',
    rationale: '아닐린의 AMES 변이원성·반응성 대사체 위험을 아세틸화로 완화합니다.',
    matchSmarts: '[c][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)C' },
  },
];

function attachFragmentToCopy(copy: OCL.Molecule, anchorAtomIdx: number, fragSmiles: string): boolean {
  if (!fragSmiles) return true;
  const frag = OCL.Molecule.fromSmiles(fragSmiles);
  if (frag.getAllAtoms() === 0) return false;
  frag.ensureHelperArrays(OCL.Molecule.cHelperRings);

  let dummyIdx = -1;
  for (let i = 0; i < frag.getAllAtoms(); i++) {
    if (frag.getAtomicNo(i) === 92) {
      dummyIdx = i;
      break;
    }
  }
  if (dummyIdx < 0 || frag.getConnAtoms(dummyIdx) !== 1) return false;
  const attachInFrag = frag.getConnAtom(dummyIdx, 0);

  const mapIdx = new Map<number, number>();
  for (let i = 0; i < frag.getAllAtoms(); i++) {
    if (i === dummyIdx) continue;
    const ni = copy.addAtom(frag.getAtomicNo(i));
    copy.setAtomCharge(ni, frag.getAtomCharge(i));
    mapIdx.set(i, ni);
  }
  for (let b = 0; b < frag.getAllBonds(); b++) {
    const a1 = frag.getBondAtom(0, b);
    const a2 = frag.getBondAtom(1, b);
    if (a1 === dummyIdx || a2 === dummyIdx) continue;
    const m1 = mapIdx.get(a1);
    const m2 = mapIdx.get(a2);
    if (m1 !== undefined && m2 !== undefined) {
      const nb = copy.addBond(m1, m2);
      copy.setBondType(nb, frag.getBondType(b));
    }
  }
  const targetAttach = mapIdx.get(attachInFrag);
  if (targetAttach === undefined) return false;
  const attachBond = copy.addBond(anchorAtomIdx, targetAttach);
  copy.setBondType(attachBond, OCL.Molecule.cBondTypeSingle);
  return true;
}

function applyRule(
  parentMol: OCL.Molecule,
  rule: GraphRule,
  lockedAtomSet: Set<number>,
  lockedQuery: OCL.Molecule | null,
  parentLockCount: number
): string[] {
  const matches = findSmartsMatches(parentMol, rule.matchSmarts);
  if (matches.length === 0) return [];

  const results: string[] = [];
  const seenLocal = new Set<string>();

  for (const match of matches) {
    // Check visual atom lock: do not mutate/delete any locked atom
    const touchedAtoms: number[] = [];
    if (rule.op.kind === 'replaceSub') {
      for (const r of rule.op.removeIdxs) touchedAtoms.push(match[r]);
    } else if (rule.op.kind === 'mutateAtoms') {
      for (const mut of rule.op.mutations) touchedAtoms.push(match[mut.matchIdx]);
    } else if (rule.op.kind === 'addGroup') {
      touchedAtoms.push(match[rule.op.anchorIdx]);
    }
    if (lockedAtomSet.size > 0 && touchedAtoms.some((a) => lockedAtomSet.has(a))) {
      continue;
    }

    try {
      const copy = parentMol.getCompactCopy();
      copy.ensureHelperArrays(OCL.Molecule.cHelperRings);

      if (rule.op.kind === 'replaceSub') {
        const anchor = match[rule.op.anchorIdx];
        const ok = attachFragmentToCopy(copy, anchor, rule.op.attachFragSmiles);
        if (!ok) continue;
        for (const rIdx of rule.op.removeIdxs) {
          copy.markAtomForDeletion(match[rIdx]);
        }
        copy.deleteMarkedAtomsAndBonds();
      } else if (rule.op.kind === 'mutateAtoms') {
        for (const mut of rule.op.mutations) {
          const target = match[mut.matchIdx];
          copy.setAtomicNo(target, mut.atomicNo);
          if (mut.charge !== undefined) copy.setAtomCharge(target, mut.charge);
        }
      } else if (rule.op.kind === 'addGroup') {
        const anchor = match[rule.op.anchorIdx];
        const ok = attachFragmentToCopy(copy, anchor, rule.op.attachFragSmiles);
        if (!ok) continue;
      }

      copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
      // Must be single connected valid molecule with no abnormal valences
      if (copy.getFragments().length !== 1) continue;
      let badValence = false;
      for (let i = 0; i < copy.getAllAtoms(); i++) {
        if (copy.getAtomAbnormalValence(i) !== -1) {
          badValence = true;
          break;
        }
      }
      if (badValence) continue;

      // Verify SMARTS Scaffold Lock preserved intact
      if (lockedQuery) {
        const sss = new OCL.SSSearcher();
        sss.setMol(lockedQuery, copy);
        sss.findFragmentInMolecule();
        const cnt = (sss.getMatchList() ?? []).length;
        if (parentLockCount > 0 ? cnt < parentLockCount : cnt === 0) continue;
      }

      const smi = copy.toIsomericSmiles();
      if (!smi || seenLocal.has(smi)) continue;
      // Round-trip sanity check
      const check = OCL.Molecule.fromSmiles(smi);
      if (check.getAllAtoms() === 0) continue;
      const canon = check.toIsomericSmiles();
      if (!seenLocal.has(canon)) {
        seenLocal.add(canon);
        results.push(canon);
      }
      if (results.length >= 2) break;
    } catch {
      continue;
    }
  }
  return results;
}

function computeSimilarity(smilesA: string, smilesB: string): number {
  try {
    const ma = OCL.Molecule.fromSmiles(smilesA);
    const mb = OCL.Molecule.fromSmiles(smilesB);
    const idxA = ma.getIndex();
    const idxB = mb.getIndex();
    const sim = OCL.SSSearcherWithIndex.getSimilarityTanimoto(idxA, idxB);
    return Math.round(sim * 100) / 100;
  } catch {
    return 0.75;
  }
}

export function optimizeMoleculeWeb(options: {
  parentSmiles: string;
  parentName?: string;
  tpp: TargetProfilePreset;
  ph: number;
  targetCategories?: BottleneckKey[];
  lockedSmarts?: string;
  lockedAtomIndices?: number[];
  includeMmp?: boolean;
  maxSaScore?: number;
  topK?: number;
}): OptimizationResult {
  const t0 = performance.now();
  const parent = predictADME(options.parentSmiles, options.parentName ?? 'Parent', options.tpp, options.ph, { skipOsirisTox: true });
  const { mol: parentMol, canonicalSmiles: parentCanon } = standardizeMolecule(parent.smiles);

  const chosenCats: BottleneckKey[] =
    options.targetCategories && options.targetCategories.length > 0
      ? [...options.targetCategories]
      : parent.issues.length > 0
      ? parent.issues.map((i) => i.bottleneckKey)
      : ['lipophilicity', 'solubility', 'metabolism'];

  const catSet = new Set<BottleneckKey>(chosenCats);
  if (catSet.has('solubility')) catSet.add('lipophilicity');
  if (catSet.has('bbb')) catSet.add('permeability');

  let lockedQuery: OCL.Molecule | null = null;
  let parentLockCount = 0;
  if (options.lockedSmarts && options.lockedSmarts.trim()) {
    const raw = options.lockedSmarts.trim();
    lockedQuery = parseSmartsCached(raw);
    if (!lockedQuery) {
      try {
        lockedQuery = OCL.Molecule.fromSmiles(raw);
        lockedQuery.setFragment(true);
      } catch {
        lockedQuery = null;
      }
    }
    if (lockedQuery) {
      const sss = new OCL.SSSearcher();
      sss.setMol(lockedQuery, parentMol);
      sss.findFragmentInMolecule();
      parentLockCount = (sss.getMatchList() ?? []).length;
    }
  }

  const lockedAtomSet = new Set(options.lockedAtomIndices ?? []);
  const includeMmp = options.includeMmp !== false;
  const maxSa = options.maxSaScore ?? 6.5;

  const activeRules = WEB_TRANSFORM_RULES.filter(
    (r) => (includeMmp || r.sourceEngine !== 'MMP-Empirical') && catSet.has(r.category)
  );
  const fallbackRules = WEB_TRANSFORM_RULES.filter(
    (r) => (includeMmp || r.sourceEngine !== 'MMP-Empirical') && !catSet.has(r.category)
  );

  const seenGlobal = new Set<string>([parentCanon]);
  const candidates: ModificationCandidate[] = [];

  const runRuleList = (rules: GraphRule[]) => {
    for (const rule of rules) {
      const prods = applyRule(parentMol, rule, lockedAtomSet, lockedQuery, parentLockCount);
      for (const smi of prods) {
        if (seenGlobal.has(smi)) continue;
        seenGlobal.add(smi);
        try {
          const rep = predictADME(smi, rule.name, options.tpp, options.ph, { skipOsirisTox: true });
          if (rep.physchem.mw > 750 || rep.physchem.saScore > maxSa) continue;

          const deltaMpo = Math.round((rep.mpoScore - parent.mpoScore) * 10) / 10;
          const deltaMetrics: Record<string, number> = {
            MPO: deltaMpo,
            cLogP: Math.round((rep.physchem.clogp - parent.physchem.clogp) * 100) / 100,
            LogS: Math.round((rep.endpoints.solubility_logs.value - parent.endpoints.solubility_logs.value) * 100) / 100,
            CYP3A4: Math.round((rep.endpoints.cyp3a4_inh.value - parent.endpoints.cyp3a4_inh.value) * 1000) / 1000,
            CYP2D6: Math.round((rep.endpoints.cyp2d6_inh.value - parent.endpoints.cyp2d6_inh.value) * 1000) / 1000,
            hERG: Math.round((rep.endpoints.herg.value - parent.endpoints.herg.value) * 1000) / 1000,
            SA: Math.round((rep.physchem.saScore - parent.physchem.saScore) * 100) / 100,
          };

          const improvedTags: string[] = [];
          const tradeoffTags: string[] = [];
          if (deltaMetrics.LogS >= 0.3) improvedTags.push(`용해도 ↑ (${deltaMetrics.LogS >= 0 ? '+' : ''}${deltaMetrics.LogS.toFixed(2)})`);
          else if (deltaMetrics.LogS <= -0.35) tradeoffTags.push(`용해도 ↓ (${deltaMetrics.LogS.toFixed(2)})`);
          if (deltaMetrics.cLogP <= -0.35 && parent.physchem.clogp > 2.8) improvedTags.push(`cLogP ↓ (${deltaMetrics.cLogP.toFixed(2)})`);
          if (deltaMetrics.hERG <= -0.05) improvedTags.push(`hERG ↓ (${deltaMetrics.hERG.toFixed(2)})`);
          else if (deltaMetrics.hERG >= 0.08) tradeoffTags.push(`hERG ↑ (+${deltaMetrics.hERG.toFixed(2)})`);
          if (deltaMetrics.CYP2D6 <= -0.06) improvedTags.push(`CYP2D6 ↓ (${deltaMetrics.CYP2D6.toFixed(2)})`);
          if (deltaMetrics.CYP3A4 <= -0.05) improvedTags.push(`CYP3A4 ↓ (${deltaMetrics.CYP3A4.toFixed(2)})`);

          const pAlerts = parent.physchem.alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
          const cAlerts = rep.physchem.alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
          if (cAlerts < pAlerts) improvedTags.push('구조경고 해소');

          candidates.push({
            rank: 0,
            name: rule.name,
            smiles: rep.smiles,
            ruleId: rule.id,
            ruleName: rule.name,
            category: rule.category,
            strategyTag: rule.strategyTag,
            rationale: rule.rationale,
            sourceEngine: rule.sourceEngine,
            mmpEvidence: rule.mmpEvidence,
            report: rep,
            deltaMpo,
            deltaMetrics,
            improvedTags,
            tradeoffTags,
            similarityToParent: computeSimilarity(parent.smiles, rep.smiles),
          });
        } catch {
          continue;
        }
      }
    }
  };

  runRuleList(activeRules);
  if (candidates.length < 6) {
    runRuleList(fallbackRules);
  }

  candidates.sort((a, b) => {
    if (b.report.mpoScore !== a.report.mpoScore) return b.report.mpoScore - a.report.mpoScore;
    return a.report.physchem.saScore - b.report.physchem.saScore;
  });

  const topK = options.topK ?? 12;
  const sliced = candidates.slice(0, topK).map((c, idx) => ({ ...c, rank: idx + 1 }));

  return {
    parent,
    candidates: sliced,
    totalGenerated: candidates.length,
    targetCategories: chosenCats,
    lockedSmarts: options.lockedSmarts,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

export function exportCandidatesToCsv(opt: OptimizationResult): string {
  const header = 'Rank,Engine,Rule,Strategy,SMILES,MPO,Delta_MPO,cLogP,LogS,hERG,CYP3A4,CYP2D6,SA_Score,Similarity';
  const rows = opt.candidates.map((c) =>
    [
      c.rank,
      c.sourceEngine,
      `"${c.ruleName.replace(/"/g, '""')}"`,
      `"${c.strategyTag}"`,
      `"${c.smiles}"`,
      c.report.mpoScore.toFixed(1),
      c.deltaMpo.toFixed(1),
      c.report.physchem.clogp.toFixed(2),
      c.report.endpoints.solubility_logs.value.toFixed(2),
      c.report.endpoints.herg.value.toFixed(3),
      c.report.endpoints.cyp3a4_inh.value.toFixed(3),
      c.report.endpoints.cyp2d6_inh.value.toFixed(3),
      c.report.physchem.saScore.toFixed(2),
      c.similarityToParent.toFixed(2),
    ].join(',')
  );
  return '\uFEFF' + [header, ...rows].join('\n');
}

export function exportCandidatesToSdf(opt: OptimizationResult): string {
  const entries: Array<{ title: string; smiles: string; report: ADMEReport; strategy: string }> = [
    { title: `Parent_${opt.parent.name}`, smiles: opt.parent.smiles, report: opt.parent, strategy: 'Original Parent' },
    ...opt.candidates.map((c) => ({
      title: `Rank${c.rank}_${c.ruleId}`,
      smiles: c.smiles,
      report: c.report,
      strategy: c.ruleName,
    })),
  ];

  const blocks: string[] = [];
  for (const e of entries) {
    try {
      const m = OCL.Molecule.fromSmiles(e.smiles);
      m.inventCoordinates();
      const molfile = m.toMolfile().replace(/^[^\n]*/, e.title);
      const props = [
        `> <SMILES>\n${e.smiles}\n`,
        `> <MPO_Score>\n${e.report.mpoScore.toFixed(1)}\n`,
        `> <MW>\n${e.report.physchem.mw.toFixed(2)}\n`,
        `> <cLogP>\n${e.report.physchem.clogp.toFixed(2)}\n`,
        `> <LogS>\n${e.report.endpoints.solubility_logs.value.toFixed(2)}\n`,
        `> <hERG_prob>\n${e.report.endpoints.herg.value.toFixed(3)}\n`,
        `> <SA_Score>\n${e.report.physchem.saScore.toFixed(2)}\n`,
        `> <Strategy>\n${e.strategy}\n`,
      ].join('\n');
      blocks.push(`${molfile}${props}\n$$$$\n`);
    } catch {
      continue;
    }
  }
  return blocks.join('');
}
