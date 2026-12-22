import * as OCL from 'openchemlib';
import { findSmartsMatches, parseSmartsCached, predictADME, standardizeMolecule } from './predictor';
import { analyzeRegionTopology, findBestLinkerRegion, generateRegionCandidates, RawGeneratedCandidate } from './regionEngine';
import {
  ADMEReport,
  BottleneckKey,
  CandidateSortMode,
  MMPEvidence,
  ModificationCandidate,
  ModificationStrategyGroup,
  OptimizationResult,
  RegionSelectionMode,
  TargetProfilePreset,
  isBro5Preset,
} from './types';

interface GraphRule {
  id: string;
  name: string;
  category: BottleneckKey;
  strategyTag: string;
  strategyGroup?: Exclude<ModificationStrategyGroup, 'all'>;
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
    | { kind: 'addTwoF'; anchorIdx: number }
    | { kind: 'reduceBond'; idxA: number; idxB: number }
    | {
        kind: 'maskTwoSites';
        idx1: number;
        mutate1?: number;
        frag1: string;
        idx2: number;
        mutate2?: number;
        frag2: string;
      }
    | { kind: 'cyclizeHepDirect'; oh1Idx: number; oh2Idx: number }
    | { kind: 'replaceRingAtom'; replaceIdx: number; attachFragSmiles: string; neighborIdxs: [number, number] };
}

/**
 * 52 Verified Medicinal Chemistry SMARTS + ChEMBL Empirical MMP Bioisostere Rules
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
    strategyGroup: 'permeability',
    sourceEngine: 'SMARTS',
    rationale: '아닐린의 AMES 변이원성·반응성 대사체 위험을 아세틸화로 완화합니다.',
    matchSmarts: '[c][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)C' },
  },

  // ---- bRo5 / PROTAC / Cyclic Peptide Specific Rules ----
  {
    id: 'bro5_amide_n_methyl',
    name: '[bRo5] 2차 아마이드(NH) → N-메틸 아마이드 (HBD 마스킹)',
    category: 'hbd_masking',
    strategyTag: 'N-메틸화 (투과도 ↑)',
    strategyGroup: 'permeability',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1840, medianDeltaLogP: 0.35, medianDeltaLogS: 0.15 },
    rationale: '고리형 펩타이드·PROTAC의 노출 아마이드 NH를 N-Me로 차폐해 탈수화 에너지를 줄이고 세포/경구 막 투과도를 크게 높입니다.',
    matchSmarts: '[#6](=O)[NH1][#6]',
    op: { kind: 'addGroup', anchorIdx: 2, attachFragSmiles: '[U]C' },
  },
  {
    id: 'bro5_amide_to_depsipeptide',
    name: '[bRo5] 2차 아마이드(NH) → 에스터/뎁시펩타이드 (-C(=O)O-)',
    category: 'hbd_masking',
    strategyTag: '뎁시펩타이드 (HBD 제거)',
    strategyGroup: 'heteroatom',
    sourceEngine: 'SMARTS',
    rationale: '아마이드 NH를 에스터 산소로 교체해 HBD를 1개 제거하는 고리형 펩타이드 막 투과도 향상 전략입니다.',
    matchSmarts: '[#6](=O)[NH1][#6]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 2, atomicNo: 8 }] },
  },
  {
    id: 'bro5_aliph_oh_to_ome',
    name: '[bRo5] 지방족/측쇄 -OH → -OMe (HBD 마스킹)',
    category: 'hbd_masking',
    strategyTag: '측쇄 OH 마스킹',
    strategyGroup: 'permeability',
    sourceEngine: 'SMARTS',
    rationale: '세린/트레오닌 또는 링커 알코올의 HBD를 메틸화로 마스킹해 bRo5 투과도를 높이고 P-gp 배출을 억제합니다.',
    matchSmarts: '[CX4][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C' },
  },
  {
    id: 'bro5_nh_linker_to_nme',
    name: '[bRo5] 링커 2차 아민(-NH-) → 3차 N-Me 아민',
    category: 'hbd_masking',
    strategyTag: 'PROTAC 부착부 HBD 제거',
    strategyGroup: 'permeability',
    sourceEngine: 'SMARTS',
    rationale: 'CRBN/VHL 링커 부착부의 2차 아민(-NH-)을 메틸화해 경구 PROTAC HBD 기준(≤4) 달성을 돕습니다.',
    matchSmarts: '[c][NH1][CX4]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C' },
  },
  {
    id: 'bro5_peg_ether_to_cf2',
    name: '[bRo5] 링커 메틸렌(-CH2-) → -CF2- (대사 차단)',
    category: 'metabolism',
    strategyTag: '링커 CYP 산화 차단',
    strategyGroup: 'metabolic',
    sourceEngine: 'SMARTS',
    rationale: 'PROTAC 알킬/PEG 링커의 산화 취약 메틸렌에 불소를 도입해 대사 안정성을 높입니다.',
    matchSmarts: '[O][CH2][CH2][O]',
    op: { kind: 'addTwoF', anchorIdx: 1 },
  },

  // ---- Universal Real-Drug Medicinal Chemistry Rules (Broad Scaffold Coverage) ----
  {
    id: 'mmp_aryl_f_to_cn',
    name: '[MMP] 아릴 F → CN (극성 시아노 치환)',
    category: 'solubility',
    strategyTag: 'MMP 할로겐 → 시아노',
    strategyGroup: 'polar',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1420, medianDeltaLogP: -0.72, medianDeltaLogS: 0.48 },
    rationale: '플루오로아릴의 F를 전자끌개 극성기 CN으로 치환해 cLogP를 낮추고 수소결합 받개·용해도를 개선합니다.',
    matchSmarts: '[c][F]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]C#N' },
  },
  {
    id: 'mmp_aryl_f_to_ome',
    name: '[MMP] 아릴 F → OMe (메톡시 치환)',
    category: 'solubility',
    strategyTag: 'MMP 극성 에테르 치환',
    strategyGroup: 'polar',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1180, medianDeltaLogP: -0.18, medianDeltaLogS: 0.25 },
    rationale: '아릴 불소를 메톡시기로 전환해 극성 표면적과 용매화 특성을 조절합니다.',
    matchSmarts: '[c][F]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]OC' },
  },
  {
    id: 'mmp_aryl_br_to_cn',
    name: '[MMP] 아릴 Br → CN (경량·극성화)',
    category: 'lipophilicity',
    strategyTag: 'MMP 브롬 → 시아노',
    strategyGroup: 'polar',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 940, medianDeltaLogP: -1.15, medianDeltaLogS: 0.78 },
    rationale: '무겁고 지용성이 큰 아릴 Br을 시아노기로 교체해 MW와 cLogP를 크게 낮춥니다.',
    matchSmarts: '[c][Br]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]C#N' },
  },
  {
    id: 'aryl_br_to_f',
    name: '아릴 Br → F (경량화)',
    category: 'lipophilicity',
    strategyTag: '할로겐 경량화',
    strategyGroup: 'simplify',
    sourceEngine: 'SMARTS',
    rationale: '아릴 Br을 F로 치환해 분자량(−61 Da)과 지용성을 낮추며 대사 차단 효과를 유지합니다.',
    matchSmarts: '[c][Br]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 1, atomicNo: 9 }] },
  },
  {
    id: 'mmp_prim_amine_to_nhac',
    name: '[MMP] 1차 아민(-NH2) → 아세트아마이드(-NHAc)',
    category: 'herg',
    strategyTag: 'MMP 염기성 중화 (hERG↓)',
    strategyGroup: 'permeability',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1520, medianDeltaLogP: -0.35, medianDeltaLogS: 0.28 },
    rationale: '생리적 pH에서 양전하를 띠는 1차 지방족 아민을 중성 아마이드로 전환해 hERG·CYP2D6 저해와 P-gp 배출을 완화합니다.',
    matchSmarts: '[CX4][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)C' },
  },
  {
    id: 'mmp_prim_amine_to_nhso2me',
    name: '[MMP] 1차 아민(-NH2) → 메탄설폰아마이드(-NHSO2Me)',
    category: 'herg',
    strategyTag: 'MMP 설폰아마이드 전환',
    strategyGroup: 'polar',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 870, medianDeltaLogP: -0.75, medianDeltaLogS: 0.62 },
    rationale: '강염기성 1차 아민을 극성 중성 설폰아마이드로 변환해 양전하를 제거하고 수용해도와 대사 안정성을 개선합니다.',
    matchSmarts: '[CX4][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]S(=O)(=O)C' },
  },
  {
    id: 'prim_amine_to_nhch2cf3',
    name: '1차 아민(-NH2) → 트리플루오로에틸아민 (pKa 완화)',
    category: 'herg',
    strategyTag: 'β-CF3 pKa 저하',
    strategyGroup: 'metabolic',
    sourceEngine: 'SMARTS',
    rationale: 'β-위치에 CF3를 도입해 아민의 염기성(pKa ~3~4 감소)을 낮춰 hERG 위험을 줄이면서 수소결합 주개 기능을 유지합니다.',
    matchSmarts: '[CX4][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]CC(F)(F)F' },
  },
  {
    id: 'sec_amine_to_nme',
    name: '2차 아민(-NH-) → N-메틸 3차 아민',
    category: 'hbd_masking',
    strategyTag: '아민 HBD 마스킹',
    strategyGroup: 'permeability',
    sourceEngine: 'SMARTS',
    rationale: '지방족 2차 아민의 HBD를 메틸화해 TPSA와 탈수화 에너지를 줄여 막 투과도를 높입니다.',
    matchSmarts: '[CX4][NH1][CX4]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C' },
  },
  {
    id: 'sec_amine_to_nac',
    name: '2차 아민(-NH-) → N-아세틸 아마이드',
    category: 'herg',
    strategyTag: '염기성 중화 (아세틸화)',
    strategyGroup: 'permeability',
    sourceEngine: 'SMARTS',
    rationale: '고리형/사슬형 2차 아민을 아세틸화해 pH 7.4 양전하를 제거하고 hERG·CYP2D6 저해를 완화합니다.',
    matchSmarts: '[CX4][NH1][CX4]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)C' },
  },
  {
    id: 'mmp_prim_amide_to_nme',
    name: '[MMP] 1차 아마이드(-CONH2) → N-메틸 아마이드(-CONHMe)',
    category: 'hbd_masking',
    strategyTag: 'MMP 아마이드 HBD 축소',
    strategyGroup: 'permeability',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1640, medianDeltaLogP: 0.32, medianDeltaLogS: 0.05 },
    rationale: '1차 아마이드의 NH2를 N-Me로 치환해 HBD와 TPSA를 줄이고 막 투과도 및 경구 흡수율을 높입니다.',
    matchSmarts: '[#6]C(=O)[NH2]',
    op: { kind: 'addGroup', anchorIdx: 2, attachFragSmiles: '[U]C' },
  },
  {
    id: 'mmp_prim_amide_to_cn',
    name: '[MMP] 1차 아마이드(-CONH2) → 시아노(-CN)',
    category: 'permeability',
    strategyTag: 'MMP 탈수화 HBD −2',
    strategyGroup: 'simplify',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1210, medianDeltaLogP: 0.65, medianDeltaLogS: -0.1 },
    rationale: '1차 아마이드를 니트릴로 등가 치환해 HBD 2개와 TPSA(~19 Å²)를 크게 줄여 세포·경구 투과도를 개선합니다.',
    matchSmarts: '[#6]C(=O)[NH2]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3], attachFragSmiles: '[U]C#N' },
  },
  {
    id: 'mmp_aliph_oh_to_f',
    name: '[MMP] 지방족 -OH → -F (탈산소 불소화)',
    category: 'permeability',
    strategyTag: 'MMP OH → F (HBD 제거)',
    strategyGroup: 'metabolic',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1380, medianDeltaLogP: 0.78, medianDeltaLogS: -0.22 },
    rationale: '알코올 -OH를 불소로 대체해 HBD와 TPSA(~20 Å²)를 줄이고 글루쿠론산 포합 대사·P-gp 배출을 억제합니다.',
    matchSmarts: '[CX4][OX2H1]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 1, atomicNo: 9 }] },
  },
  {
    id: 'mmp_aliph_tbu_to_oxetane',
    name: '[MMP] 지방족/아마이드 tert-부틸 → 3-메틸옥세탄-3-일',
    category: 'solubility',
    strategyTag: 'MMP 옥세탄 3D 가용화',
    strategyGroup: 'rigid_3d',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 410, medianDeltaLogP: -1.45, medianDeltaLogS: 1.05 },
    rationale: '펩티도미메틱·아마이드 말단의 지용성 tert-부틸기를 3-메틸옥세탄으로 교체해 3D 입체 부피는 유지하면서 용해도와 대사 안정성을 크게 높입니다.',
    matchSmarts: '[#7,CX4]C([CH3])([CH3])[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C1(C)COC1' },
  },
  {
    id: 'mmp_aliph_tbu_to_1mecpr',
    name: '[MMP] 지방족/아마이드 tert-부틸 → 1-메틸사이클로프로필',
    category: 'metabolism',
    strategyTag: 'MMP 대사차단 3D 고리화',
    strategyGroup: 'rigid_3d',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 520, medianDeltaLogP: -0.4, medianDeltaLogS: 0.25 },
    rationale: '산화 취약 말단 tert-부틸을 사이클로프로필로 고정해 CYP 수산화를 줄이고 경량화합니다.',
    matchSmarts: '[#7,CX4]C([CH3])([CH3])[CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C1(C)CC1' },
  },
  {
    id: 'mmp_ester_to_amide',
    name: '[MMP] 에스터/락톤(-COO-) → 아마이드/락탐(-CONH-)',
    category: 'metabolism',
    strategyTag: 'MMP 에스터라제 안정화',
    strategyGroup: 'heteroatom',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1580, medianDeltaLogP: -0.82, medianDeltaLogS: 0.55 },
    rationale: '혈장 에스터라제 가수분해에 취약한 에스터/락톤을 아마이드/락탐으로 교체해 생체 반감기와 수용해도를 개선합니다.',
    matchSmarts: '[#6]C(=O)O[CX4]',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 3, atomicNo: 7 }] },
  },
  {
    id: 'mmp_cf3_to_chf2',
    name: '[MMP] 트리플루오로메틸(-CF3) → 디플루오로메틸(-CHF2)',
    category: 'lipophilicity',
    strategyTag: 'MMP CF3 → CHF2 지용성 완화',
    strategyGroup: 'polar',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 910, medianDeltaLogP: -0.58, medianDeltaLogS: 0.42 },
    rationale: '지용성이 큰 CF3를 약한 수소결합 주개 성질의 CHF2로 교체해 cLogP와 용해도를 개선합니다.',
    matchSmarts: '[#6]C(F)(F)F',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C(F)F' },
  },
  {
    id: 'mmp_cf3_to_cn',
    name: '[MMP] 트리플루오로메틸(-CF3) → 시아노(-CN)',
    category: 'solubility',
    strategyTag: 'MMP CF3 → CN 극성화',
    strategyGroup: 'polar',
    sourceEngine: 'MMP-Empirical',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 790, medianDeltaLogP: -1.12, medianDeltaLogS: 0.8 },
    rationale: '강한 전자끌개 특성을 유지하면서 지용성과 분자량을 크게 낮춰 수용해도를 높입니다.',
    matchSmarts: '[#6]C(F)(F)F',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1, 2, 3, 4], attachFragSmiles: '[U]C#N' },
  },
  {
    id: 'benzylic_ch2_to_cf2',
    name: '벤질 메틸렌(-CH2-) → -CF2- (CYP 벤질 산화 차단)',
    category: 'metabolism',
    strategyTag: '벤질 gem-CF2 대사 차단',
    strategyGroup: 'metabolic',
    sourceEngine: 'SMARTS',
    rationale: 'CYP3A4/2D6 산화 취약 부위인 벤질 메틸렌에 불소 2개를 도입해 대사 반감기를 크게 연장합니다.',
    matchSmarts: '[c][CH2][#6,#7,#8]',
    op: { kind: 'addTwoF', anchorIdx: 1 },
  },
  {
    id: 'gen_aryl6_nscan',
    name: '6원 방향족 고리 C-H → N (범용 N-스캔)',
    category: 'lipophilicity',
    strategyTag: '범용 방향족 N-스캔',
    strategyGroup: 'heteroatom',
    sourceEngine: 'SMARTS',
    rationale: '다치환·축합 6원 방향족 고리(퀴놀린·플루오로페닐 등)에 질소를 도입해 cLogP를 낮추고 수용해도를 개선합니다.',
    matchSmarts: '[cH1]1[c,n][c,n][c,n][c,n][c,n]1',
    op: { kind: 'mutateAtoms', mutations: [{ matchIdx: 0, atomicNo: 7 }] },
  },
  {
    id: 'gen_aryl6_f_block',
    name: '6원 방향족 고리 C-H → C-F (범용 불소 대사차단)',
    category: 'metabolism',
    strategyTag: '범용 방향족 불소화',
    strategyGroup: 'metabolic',
    sourceEngine: 'SMARTS',
    rationale: '다치환·축합 방향족 고리의 열린 C-H 위치에 불소를 도입해 CYP 방향족 수산화를 차단합니다.',
    matchSmarts: '[cH1]1[c,n][c,n][c,n][c,n][c,n]1',
    op: { kind: 'addGroup', anchorIdx: 0, attachFragSmiles: '[U]F' },
  },
  {
    id: 'het_nme_to_ch2cf3',
    name: '헤테로고리 N-Me → N-CH2CF3 (N-탈메틸화 차단)',
    category: 'metabolism',
    strategyTag: 'N-탈메틸화 차단',
    strategyGroup: 'metabolic',
    sourceEngine: 'SMARTS',
    rationale: '헤테로고리 N-메틸기의 CYP N-탈메틸화를 트리플루오로에틸 치환으로 차단합니다.',
    matchSmarts: '[n][CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]CC(F)(F)F' },
  },
  {
    id: 'ketone_to_choh',
    name: '지방족 케톤(C=O) → 2차 알코올(-CHOH-)',
    category: 'solubility',
    strategyTag: '극성 알코올 환원',
    strategyGroup: 'polar',
    sourceEngine: 'SMARTS',
    rationale: '카보닐기를 2차 알코올로 환원해 극성과 Fsp3를 높이고 수용해도를 개선합니다.',
    matchSmarts: '[CX4]C(=O)[CX4]',
    op: { kind: 'reduceBond', idxA: 1, idxB: 2 },
  },
  {
    id: 'aliph_ch3_to_ch2oh',
    name: '지방족 메틸(-CH3) → 하이드록시메틸(-CH2OH)',
    category: 'solubility',
    strategyTag: '말단 극성기(-OH) 도입',
    strategyGroup: 'polar',
    sourceEngine: 'SMARTS',
    rationale: '지용성 말단 메틸기에 하이드록실기를 도입해 cLogP를 낮추고 수용해도를 높입니다.',
    matchSmarts: '[CX4][CH3]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]O' },
  },
  {
    id: 'aliph_ch3_to_cf3',
    name: '지방족 메틸(-CH3) → 트리플루오로메틸(-CF3)',
    category: 'metabolism',
    strategyTag: '말단 대사 차단 (CF3)',
    strategyGroup: 'metabolic',
    sourceEngine: 'SMARTS',
    rationale: '지방족 말단 메틸의 CYP 산화를 불소화(CF3)로 차단해 대사 안정성을 향상시킵니다.',
    matchSmarts: '[CX4][CH3]',
    op: { kind: 'replaceSub', anchorIdx: 0, removeIdxs: [1], attachFragSmiles: '[U]C(F)(F)F' },
  },
];

interface ProdrugRule extends GraphRule {
  targetGroup:
    | 'phosphoryl'
    | 'phosphodiester'
    | 'cooh'
    | 'amidine'
    | 'hydroxamate'
    | 'phenol'
    | 'alcohol'
    | 'amine'
    | 'severe_insol';
}

/**
 * 24 Functional-Group-Specific Clinical Prodrug Conversion Rules:
 * Detects ADME-liable functional groups PRESENT in the molecule (phosphoryl/phosphonate -PO3H2,
 * phosphodiester, carboxylic acid -COOH, amidine, hydroxamic acid, phenol, alcohol, basic amine)
 * and proposes their clinically validated prodrug forms!
 */
export const PRODRUG_TRANSFORM_RULES: ProdrugRule[] = [
  // ---- 1. Phosphoryl / Phosphonate / Phosphate (-P(=O)(OH)2, pH 7.4 charge -2) ----
  {
    id: 'prodrug_phos_bis_poc',
    name: '[프로드럭 · 인산기] Bis-POC (Tenofovir disoproxil · TDF형)',
    category: 'permeability',
    strategyTag: 'Bis-POC (TDF형 · 전하 −2→0)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      'Tenofovir disoproxil(TDF) 전략: 인산/포스포네이트기(-PO3H2)의 이가음이온 전하(−2)를 2개의 이소프로필옥시카보닐옥시메틸(POC) 카보네이트로 완전 중화해 경구 흡수를 극대화하며 장/혈장 에스터라제(CES2)·포스포디에스터라제로 활성 모체를 방출합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: {
      kind: 'maskTwoSites',
      idx1: 2,
      frag1: '[U]COC(=O)OC(C)C',
      idx2: 3,
      frag2: '[U]COC(=O)OC(C)C',
    },
  },
  {
    id: 'prodrug_phos_protide',
    name: '[프로드럭 · 인산기] ProTide 아릴 포스포르아미데이트 (TAF형)',
    category: 'permeability',
    strategyTag: 'ProTide (TAF형 · 세포내 전달)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      'Tenofovir alafenamide(TAF)·Sofosbuvir(McGuigan ProTide) 전략: 인산기(-PO3H2)를 중성 페닐옥시 + L-Ala 이소프로필 에스터 포스포르아미데이트로 변환해 높은 세포막 투과도를 확보하고, 표적 세포 내부에서 CES1/CatA·HINT1으로 활성 인산/포스포네이트를 선택 방출합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: {
      kind: 'maskTwoSites',
      idx1: 2,
      frag1: '[U]c1ccccc1',
      idx2: 3,
      mutate2: 7,
      frag2: '[U][C@H](C)C(=O)OC(C)C',
    },
  },
  {
    id: 'prodrug_phos_bis_pom',
    name: '[프로드럭 · 인산기] Bis-POM (Adefovir dipivoxil형)',
    category: 'permeability',
    strategyTag: 'Bis-POM (Dipivoxil형 · CES)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      'Adefovir dipivoxil 전략: 비차폐 인산/포스포네이트기를 2개의 피발로일옥시메틸(POM) 에스터로 마스킹해 중성 지용성 분자로 변환(전하 −2→0), 경구 생체이용률을 극적으로 높인 뒤 에스터라제로 모체 인산기를 방출합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: {
      kind: 'maskTwoSites',
      idx1: 2,
      frag1: '[U]COC(=O)C(C)(C)C',
      idx2: 3,
      frag2: '[U]COC(=O)C(C)(C)C',
    },
  },
  {
    id: 'prodrug_phos_bis_sate',
    name: '[프로드럭 · 인산기] Bis-SATE (S-아실-2-티오에틸 · 포름알데히드無)',
    category: 'permeability',
    strategyTag: 'Bis-SATE (세포내 에스터라제)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      'Bis-SATE 전략: POM/POC와 달리 분해 시 포름알데히드를 생성하지 않고, 세포내 에스터라제가 티오에스터를 절단하면 에피설파이드 이탈을 통해 중성 전구체로부터 활성 인산/포스포네이트를 깔끔하게 방출합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: {
      kind: 'maskTwoSites',
      idx1: 2,
      frag1: '[U]CCSC(=O)C(C)(C)C',
      idx2: 3,
      frag2: '[U]CCSC(=O)C(C)(C)C',
    },
  },
  {
    id: 'prodrug_phos_hepdirect',
    name: '[프로드럭 · 인산기] HepDirect 환형 프로드럭 (간 표적 CYP3A4)',
    category: 'permeability',
    strategyTag: 'HepDirect (간 표적 환형)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      'Pradefovir(HepDirect) 전략: 인산기 2개 OH를 6원 1-(3-클로로페닐)-1,3-프로파닐 환형 에스터로 묶어 혈장 안정성과 막 투과도를 높이고, 간세포 내 CYP3A4 산화·β-제거 반응으로 간 조직에 선택적으로 모체 인산기를 방출합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: { kind: 'cyclizeHepDirect', oh1Idx: 2, oh2Idx: 3 },
  },
  {
    id: 'prodrug_phos_diethyl',
    name: '[프로드럭 · 인산기] 디에틸 에스터 (-P(=O)(OEt)2 · 경량 중화)',
    category: 'permeability',
    strategyTag: '디에틸 에스터 (경량 마스킹)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      '인산/포스포네이트기를 최소 분자량 증가(+56 Da)로 중성화하는 디에틸 에스터 마스킹입니다. 지용성·MW 부담을 최소화하면서 수동 막 투과도를 개선합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: {
      kind: 'maskTwoSites',
      idx1: 2,
      frag1: '[U]CC',
      idx2: 3,
      frag2: '[U]CC',
    },
  },
  {
    id: 'prodrug_phos_bis_ala',
    name: '[프로드럭 · 인산기] Bis-L-Ala 아미데이트 (-P(=O)(NH-Ala-Et)2)',
    category: 'permeability',
    strategyTag: 'Bis-아미데이트 (페놀 미생성)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphoryl',
    rationale:
      '대칭형 Bis-L-알라닌 에틸 에스터 포스포노아미데이트로, ProTide의 페놀 방출 없이 중성 막 투과와 세포내 효소 활성화(카복실에스터라제·아미다제)를 달성합니다.',
    matchSmarts: '[PX4](=O)([OX2H1])[OX2H1]',
    op: {
      kind: 'maskTwoSites',
      idx1: 2,
      mutate1: 7,
      frag1: '[U][C@H](C)C(=O)OCC',
      idx2: 3,
      mutate2: 7,
      frag2: '[U][C@H](C)C(=O)OCC',
    },
  },

  // ---- 2. Phosphodiester (-P(=O)(OR)(OH), single free P-OH, charge -1) ----
  {
    id: 'prodrug_phosphodiester_pom',
    name: '[프로드럭 · 인산디에스터] 모노-POM 에스터 (전하 −1→0)',
    category: 'permeability',
    strategyTag: '모노-POM (CES 활성화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphodiester',
    rationale:
      '단일 비차폐 P-OH 음이온을 피발로일옥시메틸(POM) 에스터로 중화해 세포막 투과도를 높이고 에스터라제로 활성 디에스터를 방출합니다.',
    matchSmarts: 'P(=O)([OX2H1])O[#6]',
    op: { kind: 'addGroup', anchorIdx: 2, attachFragSmiles: '[U]COC(=O)C(C)(C)C' },
  },
  {
    id: 'prodrug_phosphodiester_et',
    name: '[프로드럭 · 인산디에스터] 모노-에틸 에스터 (전하 −1→0)',
    category: 'permeability',
    strategyTag: '모노-에틸 에스터 (중화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phosphodiester',
    rationale: '인산 디에스터의 단일 음이온을 에틸 에스터로 중화해 수동 막 투과도를 개선합니다.',
    matchSmarts: 'P(=O)([OX2H1])O[#6]',
    op: { kind: 'addGroup', anchorIdx: 2, attachFragSmiles: '[U]CC' },
  },

  // ---- 3. Carboxylic Acid (-COOH, pH 7.4 charge -1) ----
  {
    id: 'prodrug_cooh_ethyl_ester',
    name: '[프로드럭 · 카복실산] 에틸 에스터 (-COOEt · Enalapril형)',
    category: 'permeability',
    strategyTag: '에틸 에스터 (CES 활성화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'cooh',
    rationale:
      'Enalapril·Oseltamivir 전략: pH 7.4 음이온(-COO-)을 중성 에틸 에스터로 마스킹해 장·세포 수동 막 투과도를 크게 높이며 간 카복실에스터라제(CES1/2)가 활성 산으로 방출합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 3, attachFragSmiles: '[U]CC' },
  },
  {
    id: 'prodrug_cooh_isopropyl_ester',
    name: '[프로드럭 · 카복실산] 이소프로필 에스터 (-COOiPr · 장내 안정↑)',
    category: 'permeability',
    strategyTag: '이소프로필 에스터 (CES)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'cooh',
    rationale:
      '분지형 이소프로필 에스터는 장내 조기 가수분해를 억제하면서 카복실산 음전하를 마스킹해 높은 경구 흡수율과 조직 투과도를 제공합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 3, attachFragSmiles: '[U]C(C)C' },
  },
  {
    id: 'prodrug_cooh_pom_ester',
    name: '[프로드럭 · 카복실산] POM 이중 에스터 (-COOCH2OCOtBu)',
    category: 'permeability',
    strategyTag: 'POM 이중 에스터 (Pivampicillin형)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'cooh',
    rationale:
      'Pivampicillin 전략: 입체 장애가 큰 카복실산에도 말단 피발레이트가 에스터라제에 의해 절단된 뒤 자발적으로 활성 카복실산을 신속 방출합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 3, attachFragSmiles: '[U]COC(=O)C(C)(C)C' },
  },
  {
    id: 'prodrug_cooh_medoxomil',
    name: '[프로드럭 · 카복실산] 메독소밀 에스터 (Olmesartan형)',
    category: 'permeability',
    strategyTag: '메독소밀 에스터 (장내 신속 활성화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'cooh',
    rationale:
      'Olmesartan·Azilsartan medoxomil 전략: 환형 다이옥솔론(Medoxomil) 에스터로 카복실산 음전하를 중화해 경구 흡수율을 높이며 흡수 직후 파라옥소나제/에스터라제로 신속히 모체 산을 방출합니다.',
    matchSmarts: '[#6]C(=O)[OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 3, attachFragSmiles: '[U]Cc1oc(=O)oc1C' },
  },

  // ---- 4. Amidine (-C(=NH)NH2, pKa ~12 permanent cation +1) ----
  {
    id: 'prodrug_amidine_amidoxime',
    name: '[프로드럭 · 아미딘] 아미독심 (-C(=NOH)NH2 · Ximelagatran형)',
    category: 'permeability',
    strategyTag: '아미독심 (pKa 12→5 · mARC 환원)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'amidine',
    rationale:
      'Ximelagatran·Pafuramidine 전략: 강염기성 아미딘(pKa ~12, 영구 양이온)을 아미독심(pKa ~5, 중성)으로 변환해 경구 흡수를 극적으로 높이며 간 mARC/CYP 환원효소가 활성 아미딘으로 재생합니다.',
    matchSmarts: '[CX3](=[NH1])[NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]O' },
  },
  {
    id: 'prodrug_amidine_carbamate',
    name: '[프로드럭 · 아미딘] 에톡시카보닐 카바메이트 (Dabigatran형)',
    category: 'permeability',
    strategyTag: 'N-카바메이트 (CES 활성화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'amidine',
    rationale:
      'Dabigatran etexilate 전략: 아미딘의 강한 염기성을 에틸 카바메이트로 마스킹해 중성 수동 막 투과를 가능하게 하며, 흡수 후 간 에스터라제가 활성 아미딘으로 방출합니다.',
    matchSmarts: '[CX3](=[NH1])[NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)OCC' },
  },

  // ---- 5. Hydroxamic Acid (-CONHOH, rapid UGT glucuronidation) ----
  {
    id: 'prodrug_hydroxamate_isobutyryl',
    name: '[프로드럭 · 하이드록삼산] O-이소부티릴 하이드록사메이트',
    category: 'metabolism',
    strategyTag: 'O-아실 마스킹 (포합·가수분해 차단)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'hydroxamate',
    rationale:
      'HDAC/MMP 저해제의 하이드록삼산(-CONHOH)은 빠른 글루쿠론산 포합과 가수분해로 반감기가 짧습니다. O-이소부티릴 에스터로 일시 차폐해 경구 노출을 높이고 체내 에스터라제로 활성화합니다.',
    matchSmarts: 'C(=O)[NH1][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 3, attachFragSmiles: '[U]C(=O)C(C)C' },
  },

  // ---- 6. Phenol (Ar-OH, Phase II glucuronidation / sulfation masking) ----
  {
    id: 'prodrug_phenol_isobutyryl',
    name: '[프로드럭 · 페놀] 이소부티릴 에스터 (-OC(=O)iPr · 포합 차단)',
    category: 'permeability',
    strategyTag: '페놀 에스터 (CES · 포합 차단)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phenol',
    rationale:
      '페놀 -OH의 빠른 1차 통과 글루쿠론산/황산 포합 대사와 HBD를 이소부티릴 에스터로 마스킹해 경구 생체이용률과 막 투과도를 높이며 체내 에스터라제가 모체 페놀을 방출합니다.',
    matchSmarts: '[c][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)C(C)C' },
  },
  {
    id: 'prodrug_phenol_carbamate',
    name: '[프로드럭 · 페놀] 디메틸카바메이트 (-OC(=O)NMe2 · Bambuterol형)',
    category: 'metabolism',
    strategyTag: '페놀 카바메이트 (지속 방출)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'phenol',
    rationale:
      'Bambuterol 전략: 페놀 -OH를 N,N-디메틸카바메이트로 보호해 장/간 초회통과 대사를 강력히 차단하고 혈장 부티릴콜린에스터라제(BChE)로 서서히 활성형을 방출해 반감기를 연장합니다.',
    matchSmarts: '[c][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)N(C)C' },
  },

  // ---- 7. Aliphatic Alcohol (R-OH, PEPT1 active uptake & HBD masking) ----
  {
    id: 'prodrug_oh_valine_ester',
    name: '[프로드럭 · 알코올] L-발린 에스터 (PEPT1 · Valacyclovir형)',
    category: 'permeability',
    strategyTag: '발린 에스터 (PEPT1 능동수송)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'alcohol',
    rationale:
      'Valacyclovir·Valganciclovir 전략: 알코올 -OH에 L-발린 에스터를 도입해 소장 PEPT1 능동 수송체를 통한 경구 흡수와 수용해도를 동시에 개선하며 체내 에스터라제가 원 약물로 활성화합니다.',
    matchSmarts: '[CX4][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)[C@H](N)C(C)C' },
  },
  {
    id: 'prodrug_aliph_oh_isobutyryl',
    name: '[프로드럭 · 알코올] 이소부티릴 에스터 (-OC(=O)iPr · Molnupiravir형)',
    category: 'permeability',
    strategyTag: '아실 에스터 (HBD 마스킹 · CES)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'alcohol',
    rationale:
      'Molnupiravir 전략: 극성 알코올 -OH를 이소부티릴 에스터로 일시 마스킹해 HBD/TPSA를 줄이고 경구 막 투과도를 높인 뒤 에스터라제로 원 약물을 방출합니다.',
    matchSmarts: '[CX4][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)C(C)C' },
  },

  // ---- 8. Basic Primary Amine (R-NH2, basicity / first-pass masking) ----
  {
    id: 'prodrug_amine_ethyl_carbamate',
    name: '[프로드럭 · 1차 아민] 에틸 카바메이트 (-NHCOOEt · Capecitabine형)',
    category: 'herg',
    strategyTag: '카바메이트 (염기성 마스킹)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'amine',
    rationale:
      'Capecitabine·Dabigatran 전략: 강염기성 1차 아민을 중성 에틸 카바메이트로 마스킹해 hERG·초회통과 대사 부담을 줄이고 경구 투과도를 높입니다.',
    matchSmarts: '[CX4][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)OCC' },
  },
  {
    id: 'prodrug_amine_glycine_amide',
    name: '[프로드럭 · 1차 아민] 글리신 아마이드 (Midodrine형 · 아미노펩티다제)',
    category: 'permeability',
    strategyTag: '글리신 아마이드 (아미노펩티다제)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'amine',
    rationale:
      'Midodrine 전략: 1차 아민을 글리신 아마이드 프로드럭으로 전환해 장 흡수 및 초회통과 대사 안정성을 개선하고 체내 아미노펩티다제가 활성 아민을 방출합니다.',
    matchSmarts: '[CX4][NH2]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)CN' },
  },

  // ---- 9. Severe Insolubility Auxiliary (ONLY when LogS < -4.2 or High-Solubility/IV TPP & no existing phosphoryl) ----
  {
    id: 'prodrug_insol_oh_hemisuccinate',
    name: '[프로드럭 · 난용성 -OH] 헤미석시네이트 (-OC(=O)CH2CH2COOH · IV/가용화)',
    category: 'solubility',
    strategyTag: '헤미석시네이트 (난용성 가용화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'severe_insol',
    rationale:
      'Methylprednisolone succinate 전략: 극심한 난용성 알코올 약물에 pH 7.4 이온화 카복실산 스페이서를 도입해 수용성 제형화를 가능하게 하며 혈장 에스터라제로 활성형을 방출합니다.',
    matchSmarts: '[CX4][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]C(=O)CCC(=O)O' },
  },
  {
    id: 'prodrug_insol_oh_phosphate',
    name: '[프로드럭 · 난용성 -OH] 인산 모노에스터 (-OPO3H2 · Fosamprenavir형)',
    category: 'solubility',
    strategyTag: '인산 가용화 프로드럭 (ALP 활성화)',
    strategyGroup: 'prodrug',
    sourceEngine: 'SMARTS',
    targetGroup: 'severe_insol',
    rationale:
      'Fosamprenavir·Prednisolone phosphate 전략: 수용해도가 극도로 낮은(LogS < −4.2) 알코올 약물에 한해 인산 모노에스터를 도입해 용해도를 극대화하고 장/혈장 ALP 효소로 활성형을 방출합니다.',
    matchSmarts: '[CX4][OX2H1]',
    op: { kind: 'addGroup', anchorIdx: 1, attachFragSmiles: '[U]P(=O)(O)O' },
  },
];

function isProdrugRuleAdvantageous(
  rule: ProdrugRule,
  parent: ADMEReport,
  parentMol: OCL.Molecule,
  tpp: TargetProfilePreset,
  bro5: boolean
): boolean {
  const p = parent.physchem;
  const logS = parent.endpoints.solubility_logs.value;
  const caco2 = parent.endpoints.caco2.value;
  const hasIssue = (k: BottleneckKey) => parent.issues.some((i) => i.bottleneckKey === k);
  const hasDianionPhosphoryl = findSmartsMatches(parentMol, '[PX4](=O)([OX2H1])[OX2H1]').length > 0;

  // Mandatory prodrug-target functional groups: ALWAYS advantageous whenever present!
  if (rule.targetGroup === 'phosphoryl') return true;
  if (rule.targetGroup === 'phosphodiester') return !hasDianionPhosphoryl;
  if (rule.targetGroup === 'amidine') return true;
  if (rule.targetGroup === 'hydroxamate') return true;
  if (rule.targetGroup === 'cooh') {
    return p.netChargePh74 < 0 || caco2 < -5.0 || tpp === 'cns' || bro5 || hasIssue('permeability') || hasIssue('bbb');
  }
  if (rule.targetGroup === 'phenol') {
    // Recommend phenol masking when permeability, HBD, first-pass metabolism, or bRo5 is relevant
    return caco2 < -5.15 || p.hbd >= 3 || p.tpsa >= 85 || bro5 || hasIssue('permeability') || hasIssue('metabolism') || hasIssue('hbd_masking');
  }
  if (rule.targetGroup === 'alcohol') {
    // Avoid attaching alcohol esters onto a molecule whose primary bottleneck is an unmasked phosphoryl group
    if (hasDianionPhosphoryl) return false;
    return caco2 < -5.1 || p.tpsa >= 85 || p.hbd >= 3 || logS < -3.4 || bro5 || hasIssue('permeability') || hasIssue('solubility');
  }
  if (rule.targetGroup === 'amine') {
    if (hasDianionPhosphoryl) return false;
    return p.netChargePh74 > 0 || parent.endpoints.herg.value >= 0.32 || hasIssue('herg') || hasIssue('permeability');
  }
  // 'severe_insol': ONLY when genuinely very insoluble (LogS < -4.2) or High-Solubility/IV TPP, and NOT already phosphorylated
  return !hasDianionPhosphoryl && (logS < -4.2 || tpp === 'high_solubility');
}

function inferStrategyGroup(rule: GraphRule): Exclude<ModificationStrategyGroup, 'all'> {
  if (rule.strategyGroup) return rule.strategyGroup;
  if (rule.id.includes('oxetane') || rule.id.includes('1mecpr') || rule.id.includes('bcp')) return 'rigid_3d';
  if (rule.id.includes('pyr') || rule.id.includes('aminopyridine') || rule.id.includes('tetrazole')) return 'heteroatom';
  if (rule.category === 'solubility' || rule.id.includes('morpholine') || rule.id.includes('so2') || rule.id.includes('2oxopiperazine')) return 'polar';
  if (rule.category === 'metabolism' || rule.id.includes('_f') || rule.id.includes('cf3') || rule.id.includes('chf2') || rule.id.includes('cn')) return 'metabolic';
  if (rule.category === 'permeability' || rule.category === 'bbb' || rule.category === 'hbd_masking') return 'permeability';
  if (rule.category === 'flexibility') return 'rigid_3d';
  if (rule.id.includes('nme_to_nh') || rule.id.includes('cl_to_f')) return 'simplify';
  return 'polar';
}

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
  targetAtomSet: Set<number>,
  lockedQuery: OCL.Molecule | null,
  parentLockCount: number
): string[] {
  const matches = findSmartsMatches(parentMol, rule.matchSmarts);
  if (matches.length === 0) return [];

  const results: string[] = [];
  const seenLocal = new Set<string>();

  for (const match of matches) {
    const touchedAtoms: number[] = [];
    if (rule.op.kind === 'replaceSub') {
      for (const r of rule.op.removeIdxs) touchedAtoms.push(match[r]);
    } else if (rule.op.kind === 'mutateAtoms') {
      for (const mut of rule.op.mutations) touchedAtoms.push(match[mut.matchIdx]);
    } else if (rule.op.kind === 'addGroup' || rule.op.kind === 'addTwoF') {
      touchedAtoms.push(match[rule.op.anchorIdx]);
    } else if (rule.op.kind === 'reduceBond') {
      touchedAtoms.push(match[rule.op.idxA], match[rule.op.idxB]);
    } else if (rule.op.kind === 'maskTwoSites') {
      touchedAtoms.push(match[0], match[rule.op.idx1], match[rule.op.idx2]);
    } else if (rule.op.kind === 'cyclizeHepDirect') {
      touchedAtoms.push(match[0], match[rule.op.oh1Idx], match[rule.op.oh2Idx]);
    }

    // Visual Scaffold Lock: do not touch any locked atom
    if (lockedAtomSet.size > 0 && touchedAtoms.some((a) => lockedAtomSet.has(a))) {
      continue;
    }
    // Target Region Modify Mode: edited atoms must overlap the user-selected region
    if (targetAtomSet.size > 0 && !touchedAtoms.some((a) => targetAtomSet.has(a))) {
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
      } else if (rule.op.kind === 'addTwoF') {
        const anchor = match[rule.op.anchorIdx];
        if (copy.getImplicitHydrogens(anchor) < 2) continue;
        const f1 = copy.addAtom(9);
        const f2 = copy.addAtom(9);
        copy.addBond(anchor, f1);
        copy.addBond(anchor, f2);
      } else if (rule.op.kind === 'reduceBond') {
        const a = match[rule.op.idxA];
        const b = match[rule.op.idxB];
        const bIdx = copy.getBond(a, b);
        if (bIdx < 0) continue;
        copy.setBondType(bIdx, OCL.Molecule.cBondTypeSingle);
      } else if (rule.op.kind === 'maskTwoSites') {
        const a1 = match[rule.op.idx1];
        const a2 = match[rule.op.idx2];
        if (rule.op.mutate1 !== undefined) copy.setAtomicNo(a1, rule.op.mutate1);
        if (!attachFragmentToCopy(copy, a1, rule.op.frag1)) continue;
        if (rule.op.mutate2 !== undefined) copy.setAtomicNo(a2, rule.op.mutate2);
        if (!attachFragmentToCopy(copy, a2, rule.op.frag2)) continue;
      } else if (rule.op.kind === 'cyclizeHepDirect') {
        const oh1 = match[rule.op.oh1Idx];
        const oh2 = match[rule.op.oh2Idx];
        const c1 = copy.addAtom(6);
        const c2 = copy.addAtom(6);
        const c3 = copy.addAtom(6);
        copy.addBond(oh1, c1);
        copy.addBond(c1, c2);
        copy.addBond(c2, c3);
        copy.addBond(c3, oh2);
        if (!attachFragmentToCopy(copy, c1, '[U]c1cccc(Cl)c1')) continue;
      }

      copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
      if (copy.getFragments().length !== 1) continue;
      let badValence = false;
      for (let i = 0; i < copy.getAllAtoms(); i++) {
        if (copy.getAtomAbnormalValence(i) !== -1) {
          badValence = true;
          break;
        }
      }
      if (badValence) continue;

      if (lockedQuery && parentLockCount > 0) {
        const sss = new OCL.SSSearcher();
        sss.setMol(lockedQuery, copy);
        sss.findFragmentInMolecule();
        const cnt = (sss.getMatchList() ?? []).length;
        if (cnt < parentLockCount) continue;
      }

      const smi = copy.toIsomericSmiles();
      if (!smi || seenLocal.has(smi)) continue;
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

const DIVERSITY_GROUP_ORDER: Array<Exclude<ModificationStrategyGroup, 'all'>> = [
  'polar',
  'prodrug',
  'rigid_3d',
  'metabolic',
  'heteroatom',
  'permeability',
  'simplify',
];

export function buildCustomModificationCandidate(options: {
  parent: ADMEReport;
  smiles: string;
  name: string;
  rationale?: string;
  tpp: TargetProfilePreset;
  ph: number;
  customId: string;
}): ModificationCandidate {
  const { parent, smiles, name, rationale, tpp, ph, customId } = options;
  const bro5 = isBro5Preset(tpp) || parent.physchem.mw > 500;
  const rep = predictADME(smiles, name, tpp, ph, { skipOsirisTox: true });

  const deltaMpo = Math.round((rep.mpoScore - parent.mpoScore) * 10) / 10;
  const deltaMetrics: Record<string, number> = {
    MPO: deltaMpo,
    cLogP: Math.round((rep.physchem.clogp - parent.physchem.clogp) * 100) / 100,
    LogS: Math.round((rep.endpoints.solubility_logs.value - parent.endpoints.solubility_logs.value) * 100) / 100,
    TPSA: Math.round((rep.physchem.tpsa - parent.physchem.tpsa) * 10) / 10,
    HBD: rep.physchem.hbd - parent.physchem.hbd,
    RotB: rep.physchem.rotatableBonds - parent.physchem.rotatableBonds,
    MPS: Math.round((rep.physchem.abbvieMps - parent.physchem.abbvieMps) * 10) / 10,
    CYP3A4: Math.round((rep.endpoints.cyp3a4_inh.value - parent.endpoints.cyp3a4_inh.value) * 1000) / 1000,
    CYP2D6: Math.round((rep.endpoints.cyp2d6_inh.value - parent.endpoints.cyp2d6_inh.value) * 1000) / 1000,
    hERG: Math.round((rep.endpoints.herg.value - parent.endpoints.herg.value) * 1000) / 1000,
    SA: Math.round((rep.physchem.saScore - parent.physchem.saScore) * 100) / 100,
  };

  const improvedTags: string[] = [];
  const tradeoffTags: string[] = [];
  if (deltaMetrics.LogS >= 0.3) improvedTags.push(`용해도 ↑ (+${deltaMetrics.LogS.toFixed(2)})`);
  else if (deltaMetrics.LogS <= -0.45) tradeoffTags.push(`용해도 ↓ (${deltaMetrics.LogS.toFixed(2)})`);
  if (deltaMetrics.cLogP <= -0.35 && parent.physchem.clogp > (bro5 ? 4.2 : 2.8))
    improvedTags.push(`cLogP ↓ (${deltaMetrics.cLogP.toFixed(2)})`);
  if (deltaMetrics.hERG <= -0.05) improvedTags.push(`hERG ↓ (${deltaMetrics.hERG.toFixed(2)})`);
  else if (deltaMetrics.hERG >= 0.08) tradeoffTags.push(`hERG ↑ (+${deltaMetrics.hERG.toFixed(2)})`);
  if (deltaMetrics.CYP2D6 <= -0.06) improvedTags.push(`CYP2D6 ↓ (${deltaMetrics.CYP2D6.toFixed(2)})`);
  if (deltaMetrics.CYP3A4 <= -0.05) improvedTags.push(`CYP3A4 ↓ (${deltaMetrics.CYP3A4.toFixed(2)})`);
  if (deltaMetrics.RotB <= -2) improvedTags.push(`강직화 RotB ${deltaMetrics.RotB}`);
  else if (bro5 && deltaMetrics.RotB >= 3) tradeoffTags.push(`유연성 ↑ (RotB +${deltaMetrics.RotB})`);
  if (bro5 && deltaMetrics.MPS <= -1.5) improvedTags.push(`AbbVie MPS ${deltaMetrics.MPS.toFixed(1)}`);
  if (deltaMetrics.HBD <= -1) improvedTags.push(`HBD 마스킹 (${deltaMetrics.HBD})`);
  else if (bro5 && deltaMetrics.HBD >= 2) tradeoffTags.push(`HBD ↑ (+${deltaMetrics.HBD})`);
  if (deltaMetrics.TPSA <= -12 && (bro5 || tpp === 'cns'))
    improvedTags.push(`TPSA ${deltaMetrics.TPSA.toFixed(0)} Å²`);

  const pAlerts = parent.physchem.alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
  const cAlerts = rep.physchem.alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
  if (cAlerts < pAlerts) improvedTags.push('구조경고 해소');

  return {
    rank: 0,
    name,
    smiles: rep.smiles,
    ruleId: customId,
    ruleName: name,
    category: 'lipophilicity',
    strategyTag: '직접 설계',
    strategyGroup: 'custom',
    rationale: rationale?.trim() || '사용자가 MolPly 2D 에디터에서 직접 그려 추가한 맞춤형 구조 변형 후보입니다.',
    sourceEngine: 'Custom-User',
    report: rep,
    deltaMpo,
    deltaMetrics,
    improvedTags,
    tradeoffTags,
    similarityToParent: computeSimilarity(parent.smiles, rep.smiles),
  };
}

/**
 * Filter by strategy group and rank either by diversity-balanced round-robin or specific ADME objective.
 * User-drawn custom candidates are pinned cleanly at the front when visible.
 */
export function rankAndFilterCandidates(
  allCandidates: ModificationCandidate[],
  strategyFilter: ModificationStrategyGroup = 'all',
  sortMode: CandidateSortMode = 'diverse',
  topK = 18
): ModificationCandidate[] {
  const pool =
    strategyFilter === 'all'
      ? [...allCandidates]
      : allCandidates.filter((c) => c.strategyGroup === strategyFilter);

  const customPool = pool.filter((c) => c.sourceEngine === 'Custom-User');
  const autoPool = pool.filter((c) => c.sourceEngine !== 'Custom-User');

  const byMpo = (a: ModificationCandidate, b: ModificationCandidate) => {
    if (b.report.mpoScore !== a.report.mpoScore) return b.report.mpoScore - a.report.mpoScore;
    return a.report.physchem.saScore - b.report.physchem.saScore;
  };

  let orderedAuto: ModificationCandidate[];
  if (sortMode === 'solubility') {
    orderedAuto = [...autoPool].sort(
      (a, b) =>
        b.report.endpoints.solubility_logs.value - a.report.endpoints.solubility_logs.value || byMpo(a, b)
    );
  } else if (sortMode === 'permeability') {
    orderedAuto = [...autoPool].sort(
      (a, b) =>
        a.report.physchem.hbd - b.report.physchem.hbd ||
        b.report.endpoints.caco2.value - a.report.endpoints.caco2.value ||
        byMpo(a, b)
    );
  } else if (sortMode === 'rigid') {
    orderedAuto = [...autoPool].sort(
      (a, b) =>
        a.report.physchem.abbvieMps - b.report.physchem.abbvieMps ||
        a.report.physchem.rotatableBonds - b.report.physchem.rotatableBonds ||
        byMpo(a, b)
    );
  } else if (sortMode === 'diverse' && strategyFilter === 'all') {
    // Diversity-balanced round-robin across the 6 medicinal chemistry strategy families
    const buckets = new Map<Exclude<ModificationStrategyGroup, 'all'>, ModificationCandidate[]>();
    for (const g of DIVERSITY_GROUP_ORDER) buckets.set(g, []);
    for (const c of [...autoPool].sort(byMpo)) {
      buckets.get(c.strategyGroup)?.push(c);
    }
    orderedAuto = [];
    let added = true;
    let roundIdx = 0;
    while (added && orderedAuto.length < topK) {
      added = false;
      for (const g of DIVERSITY_GROUP_ORDER) {
        const list = buckets.get(g)!;
        if (roundIdx < list.length) {
          orderedAuto.push(list[roundIdx]);
          added = true;
          if (orderedAuto.length >= topK) break;
        }
      }
      roundIdx++;
    }
  } else {
    orderedAuto = [...autoPool].sort(byMpo);
  }

  const combined = [...customPool, ...orderedAuto.slice(0, topK)];
  return combined.map((c, idx) => ({ ...c, rank: idx + 1 }));
}

export function optimizeMoleculeWeb(options: {
  parentSmiles: string;
  parentName?: string;
  tpp: TargetProfilePreset;
  ph: number;
  targetCategories?: BottleneckKey[];
  lockedSmarts?: string;
  lockedAtomIndices?: number[];
  selectedAtomIndices?: number[];
  selectionMode?: RegionSelectionMode;
  includeMmp?: boolean;
  maxSaScore?: number;
  sortMode?: CandidateSortMode;
  topK?: number;
}): OptimizationResult {
  const t0 = performance.now();
  const parent = predictADME(options.parentSmiles, options.parentName ?? 'Parent', options.tpp, options.ph, { skipOsirisTox: true });
  const { mol: parentMol, canonicalSmiles: parentCanon } = standardizeMolecule(parent.smiles);

  const bro5 = isBro5Preset(options.tpp) || parent.physchem.mw > 500;
  const selectionMode: RegionSelectionMode = options.selectionMode ?? 'modify';
  const rawSelected = options.selectedAtomIndices ?? [];
  const regionTopology = analyzeRegionTopology(parentMol, rawSelected);

  const chosenCats: BottleneckKey[] =
    options.targetCategories && options.targetCategories.length > 0
      ? [...options.targetCategories]
      : parent.issues.length > 0
      ? parent.issues.map((i) => i.bottleneckKey)
      : bro5
      ? ['flexibility', 'hbd_masking', 'solubility']
      : ['lipophilicity', 'solubility', 'metabolism'];

  const catSet = new Set<BottleneckKey>(chosenCats);
  if (catSet.has('solubility')) catSet.add('lipophilicity');
  if (catSet.has('bbb')) catSet.add('permeability');
  if (catSet.has('permeability')) catSet.add('hbd_masking');

  let lockedQuery: OCL.Molecule | null = null;
  let parentLockCount = 0;
  let lockNotMatchedInParent = false;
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
      if (parentLockCount === 0) {
        // Lock motif does not exist in this parent molecule (e.g. stale lock or typo):
        // do not silently discard 100% of analogs; surface a warning flag instead.
        lockNotMatchedInParent = true;
        lockedQuery = null;
      }
    } else {
      lockNotMatchedInParent = true;
    }
  }

  const lockedAtomSet = new Set<number>(options.lockedAtomIndices ?? []);
  const targetAtomSet = new Set<number>();
  if (selectionMode === 'lock' && regionTopology.selectedAtoms.length > 0) {
    for (const a of regionTopology.selectedAtoms) lockedAtomSet.add(a);
  } else if (selectionMode === 'modify' && regionTopology.selectedAtoms.length > 0) {
    for (const a of regionTopology.selectedAtoms) targetAtomSet.add(a);
  }

  const includeMmp = options.includeMmp !== false;
  const maxMw = bro5 ? Math.max(1550, parent.physchem.mw + 320) : Math.max(780, parent.physchem.mw + 240);
  const maxSa =
    options.maxSaScore ??
    (bro5
      ? Math.min(9.8, Math.max(8.5, parent.physchem.saScore + 1.5))
      : Math.min(9.5, Math.max(7.2, parent.physchem.saScore + 1.2)));

  const seenGlobal = new Set<string>([parentCanon]);
  const allCandidates: ModificationCandidate[] = [];

  const scoreAndPush = (raw: RawGeneratedCandidate) => {
    if (seenGlobal.has(raw.smiles)) return;
    seenGlobal.add(raw.smiles);
    try {
      // Respect SMARTS Scaffold Lock if supplied and present in parent
      if (lockedQuery && parentLockCount > 0) {
        const cmol = OCL.Molecule.fromSmiles(raw.smiles);
        cmol.ensureHelperArrays(OCL.Molecule.cHelperRings);
        const sss = new OCL.SSSearcher();
        sss.setMol(lockedQuery, cmol);
        sss.findFragmentInMolecule();
        const cnt = (sss.getMatchList() ?? []).length;
        if (cnt < parentLockCount) return;
      }

      const rep = predictADME(raw.smiles, raw.ruleName, options.tpp, options.ph, { skipOsirisTox: true });
      const isProdrug = raw.strategyGroup === 'prodrug';
      const effMaxMw = isProdrug ? maxMw + 340 : maxMw;
      const effMaxSa = isProdrug ? Math.min(9.8, maxSa + 1.5) : maxSa;
      if (rep.physchem.mw > effMaxMw || rep.physchem.saScore > effMaxSa) return;

      const deltaMpo = Math.round((rep.mpoScore - parent.mpoScore) * 10) / 10;
      const deltaCaco2 = Math.round((rep.endpoints.caco2.value - parent.endpoints.caco2.value) * 100) / 100;
      const deltaHia = Math.round((rep.endpoints.hia.value - parent.endpoints.hia.value) * 100) / 100;
      const deltaMetrics: Record<string, number> = {
        MPO: deltaMpo,
        cLogP: Math.round((rep.physchem.clogp - parent.physchem.clogp) * 100) / 100,
        LogS: Math.round((rep.endpoints.solubility_logs.value - parent.endpoints.solubility_logs.value) * 100) / 100,
        TPSA: Math.round((rep.physchem.tpsa - parent.physchem.tpsa) * 10) / 10,
        HBD: rep.physchem.hbd - parent.physchem.hbd,
        RotB: rep.physchem.rotatableBonds - parent.physchem.rotatableBonds,
        MPS: Math.round((rep.physchem.abbvieMps - parent.physchem.abbvieMps) * 10) / 10,
        CYP3A4: Math.round((rep.endpoints.cyp3a4_inh.value - parent.endpoints.cyp3a4_inh.value) * 1000) / 1000,
        CYP2D6: Math.round((rep.endpoints.cyp2d6_inh.value - parent.endpoints.cyp2d6_inh.value) * 1000) / 1000,
        hERG: Math.round((rep.endpoints.herg.value - parent.endpoints.herg.value) * 1000) / 1000,
        SA: Math.round((rep.physchem.saScore - parent.physchem.saScore) * 100) / 100,
      };

      const improvedTags: string[] = [];
      const tradeoffTags: string[] = [];
      if (isProdrug) {
        improvedTags.push(`💊 ${raw.strategyTag}`);
        if (parent.physchem.netChargePh74 <= -2 && rep.physchem.netChargePh74 === 0) {
          improvedTags.push('인산 이가음이온 중화 (−2→0)');
        } else if (parent.physchem.netChargePh74 < 0 && rep.physchem.netChargePh74 === 0) {
          improvedTags.push('음이온 마스킹 (−1→0)');
        } else if (parent.physchem.netChargePh74 > 0 && rep.physchem.netChargePh74 < parent.physchem.netChargePh74) {
          improvedTags.push(`강염기 전하 완화 (+${parent.physchem.netChargePh74}→${rep.physchem.netChargePh74})`);
        } else if (rep.physchem.netChargePh74 <= -2 && parent.physchem.netChargePh74 > -2) {
          improvedTags.push('인산 이온화 (가용화)');
        }
        if (deltaCaco2 >= 0.35) improvedTags.push(`막 투과도 ↑ (Caco-2 +${deltaCaco2.toFixed(2)})`);
        if (deltaHia >= 0.12) improvedTags.push(`장 흡수 ↑ (HIA +${Math.round(deltaHia * 100)}%)`);
      }
      if (deltaMetrics.LogS >= 0.3) improvedTags.push(`용해도 ↑ (+${deltaMetrics.LogS.toFixed(2)})`);
      else if (deltaMetrics.LogS <= -0.45 && !isProdrug) tradeoffTags.push(`용해도 ↓ (${deltaMetrics.LogS.toFixed(2)})`);
      if (deltaMetrics.cLogP <= -0.35 && parent.physchem.clogp > (bro5 ? 4.2 : 2.8))
        improvedTags.push(`cLogP ↓ (${deltaMetrics.cLogP.toFixed(2)})`);
      if (deltaMetrics.hERG <= -0.05) improvedTags.push(`hERG ↓ (${deltaMetrics.hERG.toFixed(2)})`);
      else if (deltaMetrics.hERG >= 0.08) tradeoffTags.push(`hERG ↑ (+${deltaMetrics.hERG.toFixed(2)})`);
      if (deltaMetrics.CYP2D6 <= -0.06) improvedTags.push(`CYP2D6 ↓ (${deltaMetrics.CYP2D6.toFixed(2)})`);
      if (deltaMetrics.CYP3A4 <= -0.05) improvedTags.push(`CYP3A4 ↓ (${deltaMetrics.CYP3A4.toFixed(2)})`);
      if (deltaMetrics.RotB <= -2) improvedTags.push(`강직화 RotB ${deltaMetrics.RotB}`);
      else if (bro5 && deltaMetrics.RotB >= 3 && !isProdrug) tradeoffTags.push(`유연성 ↑ (RotB +${deltaMetrics.RotB})`);
      if (bro5 && deltaMetrics.MPS <= -1.5) improvedTags.push(`AbbVie MPS ${deltaMetrics.MPS.toFixed(1)}`);
      if (deltaMetrics.HBD <= -1) improvedTags.push(`HBD 마스킹 (${deltaMetrics.HBD})`);
      else if (bro5 && deltaMetrics.HBD >= 2 && !isProdrug) tradeoffTags.push(`HBD ↑ (+${deltaMetrics.HBD})`);
      if (deltaMetrics.TPSA <= -12 && (bro5 || options.tpp === 'cns'))
        improvedTags.push(`TPSA ${deltaMetrics.TPSA.toFixed(0)} Å²`);

      const pAlerts = parent.physchem.alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
      const cAlerts = rep.physchem.alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
      if (cAlerts < pAlerts) improvedTags.push('구조경고 해소');

      allCandidates.push({
        rank: 0,
        name: raw.ruleName,
        smiles: rep.smiles,
        ruleId: raw.ruleId,
        ruleName: raw.ruleName,
        category: raw.category,
        strategyTag: raw.strategyTag,
        strategyGroup: raw.strategyGroup,
        rationale: raw.rationale,
        sourceEngine: raw.sourceEngine,
        mmpEvidence: raw.mmpEvidence,
        report: rep,
        deltaMpo,
        deltaMetrics,
        improvedTags,
        tradeoffTags,
        similarityToParent: computeSimilarity(parent.smiles, rep.smiles),
      });
    } catch {
      // skip invalid
    }
  };

  // 1. If user specified a target position or region in 'modify' mode, run rich site/region/linker engine FIRST!
  if (selectionMode === 'modify' && regionTopology.kind !== 'none') {
    const regionRaw = generateRegionCandidates(parentMol, parentCanon, regionTopology);
    for (const raw of regionRaw) {
      if (!includeMmp && raw.sourceEngine === 'MMP-Empirical') continue;
      scoreAndPush(raw);
    }

    // Also run curated SMARTS/MMP + Functional-Group Prodrug rules that specifically touch the selected region
    const curatedRules = [
      ...PRODRUG_TRANSFORM_RULES.filter((r) => isProdrugRuleAdvantageous(r, parent, parentMol, options.tpp, bro5) || r.targetGroup === 'phosphoryl' || r.targetGroup === 'cooh' || r.targetGroup === 'amidine' || r.targetGroup === 'hydroxamate'),
      ...WEB_TRANSFORM_RULES.filter((r) => includeMmp || r.sourceEngine !== 'MMP-Empirical'),
    ];
    for (const rule of curatedRules) {
      const prods = applyRule(parentMol, rule, lockedAtomSet, targetAtomSet, lockedQuery, parentLockCount);
      for (const smi of prods) {
        scoreAndPush({
          smiles: smi,
          ruleId: rule.id,
          ruleName: rule.name,
          category: rule.category,
          strategyTag: rule.strategyTag,
          strategyGroup: inferStrategyGroup(rule),
          sourceEngine: rule.sourceEngine,
          mmpEvidence: rule.mmpEvidence,
          rationale: rule.rationale,
        });
      }
    }
  } else {
    // 2. Full-molecule (or visual Scaffold Lock) optimization
    const activeRules = WEB_TRANSFORM_RULES.filter(
      (r) => (includeMmp || r.sourceEngine !== 'MMP-Empirical') && catSet.has(r.category)
    );
    const fallbackRules = WEB_TRANSFORM_RULES.filter(
      (r) => (includeMmp || r.sourceEngine !== 'MMP-Empirical') && !catSet.has(r.category)
    );

    const runRules = (rules: GraphRule[]) => {
      for (const rule of rules) {
        if (allCandidates.length >= 30) break;
        const prods = applyRule(parentMol, rule, lockedAtomSet, new Set(), lockedQuery, parentLockCount);
        for (const smi of prods) {
          scoreAndPush({
            smiles: smi,
            ruleId: rule.id,
            ruleName: rule.name,
            category: rule.category,
            strategyTag: rule.strategyTag,
            strategyGroup: inferStrategyGroup(rule),
            sourceEngine: rule.sourceEngine,
            mmpEvidence: rule.mmpEvidence,
            rationale: rule.rationale,
          });
          if (allCandidates.length >= 30) break;
        }
      }
    };

    runRules(activeRules);
    if (allCandidates.length < 12) {
      runRules(fallbackRules);
    }

    // Dedicated Functional-Group Prodrug Pass: detect specific prodrug-requiring motifs
    // (-PO3H2, -P(=O)(OR)OH, -COOH, -C(=NH)NH2, -CONHOH, Ar-OH, R-OH, R-NH2) and recommend their matching prodrug masks!
    let prodrugAdded = 0;
    for (const pdRule of PRODRUG_TRANSFORM_RULES) {
      if (prodrugAdded >= 8) break;
      if (!isProdrugRuleAdvantageous(pdRule, parent, parentMol, options.tpp, bro5)) continue;
      const prods = applyRule(parentMol, pdRule, lockedAtomSet, new Set(), lockedQuery, parentLockCount);
      if (prods.length > 0) {
        const before = allCandidates.length;
        scoreAndPush({
          smiles: prods[0],
          ruleId: pdRule.id,
          ruleName: pdRule.name,
          category: pdRule.category,
          strategyTag: pdRule.strategyTag,
          strategyGroup: 'prodrug',
          sourceEngine: pdRule.sourceEngine,
          rationale: pdRule.rationale,
        });
        if (allCandidates.length > before) prodrugAdded++;
      }
    }

    // For PROTAC / flexible bRo5 molecules in full-molecule mode, also auto-propose linker rigidifications!
    if (bro5 && allCandidates.length < 30 && (catSet.has('flexibility') || options.tpp === 'protac')) {
      const autoLinkerAtoms = findBestLinkerRegion(parentMol);
      if (autoLinkerAtoms.length >= 2 && !autoLinkerAtoms.some((a) => lockedAtomSet.has(a))) {
        const linkerTopo = analyzeRegionTopology(parentMol, autoLinkerAtoms);
        if (linkerTopo.kind === 'linker_bridge') {
          const linkerRaw = generateRegionCandidates(parentMol, parentCanon, linkerTopo);
          for (const raw of linkerRaw) {
            scoreAndPush(raw);
            if (allCandidates.length >= 34) break;
          }
        }
      }
    }

    // Universal Auto-Site Fallback: if an arbitrary scaffold still yields fewer than 10 candidates,
    // automatically probe representative unlocked liability / HBD / aromatic CH / CH2 / terminal sites!
    if (allCandidates.length < 10) {
      const nAtoms = parentMol.getAllAtoms();
      const autoProbeSites: number[] = [];
      const picked = new Set<number>();
      const tryPick = (idx: number) => {
        if (idx < 0 || idx >= nAtoms || lockedAtomSet.has(idx) || picked.has(idx)) return false;
        picked.add(idx);
        autoProbeSites.push(idx);
        return true;
      };

      // Priority 1: atoms flagged by ADME bottlenecks or structural/metabolic alerts
      for (const iss of parent.issues) {
        for (const a of iss.atomIndices) {
          if (tryPick(a) && autoProbeSites.length >= 2) break;
        }
        if (autoProbeSites.length >= 2) break;
      }

      // Priority 2: chemically diverse unlocked functional sites (NH, OH, aromatic CH, CH2, terminal)
      for (let i = 0; i < nAtoms && autoProbeSites.length < 6; i++) {
        if (lockedAtomSet.has(i)) continue;
        const an = parentMol.getAtomicNo(i);
        const h = parentMol.getImplicitHydrogens(i);
        if (an === 7 && h > 0) {
          tryPick(i);
          break;
        }
      }
      for (let i = 0; i < nAtoms && autoProbeSites.length < 6; i++) {
        if (lockedAtomSet.has(i)) continue;
        const an = parentMol.getAtomicNo(i);
        const h = parentMol.getImplicitHydrogens(i);
        if (an === 8 && h > 0) {
          tryPick(i);
          break;
        }
      }
      for (let i = 0; i < nAtoms && autoProbeSites.length < 6; i++) {
        if (lockedAtomSet.has(i)) continue;
        if (parentMol.isAromaticAtom(i) && parentMol.getAtomicNo(i) === 6 && parentMol.getImplicitHydrogens(i) > 0) {
          tryPick(i);
          break;
        }
      }
      for (let i = 0; i < nAtoms && autoProbeSites.length < 6; i++) {
        if (lockedAtomSet.has(i)) continue;
        if (
          !parentMol.isAromaticAtom(i) &&
          parentMol.getAtomicNo(i) === 6 &&
          parentMol.getConnAtoms(i) === 2 &&
          parentMol.getImplicitHydrogens(i) >= 2
        ) {
          tryPick(i);
          break;
        }
      }
      for (let i = 0; i < nAtoms && autoProbeSites.length < 6; i++) {
        if (lockedAtomSet.has(i)) continue;
        if (parentMol.getConnAtoms(i) === 1 && parentMol.getAtomicNo(i) !== 8) {
          tryPick(i);
          break;
        }
      }

      for (const siteIdx of autoProbeSites) {
        if (allCandidates.length >= 16) break;
        const siteTopo = analyzeRegionTopology(parentMol, [siteIdx]);
        const siteRaw = generateRegionCandidates(parentMol, parentCanon, siteTopo);
        let addedFromSite = 0;
        for (const raw of siteRaw) {
          if (!includeMmp && raw.sourceEngine === 'MMP-Empirical') continue;
          const before = allCandidates.length;
          scoreAndPush(raw);
          if (allCandidates.length > before) {
            addedFromSite++;
            if (addedFromSite >= 5 || allCandidates.length >= 16) break;
          }
        }
      }
    }
  }

  allCandidates.sort((a, b) => {
    if (b.report.mpoScore !== a.report.mpoScore) return b.report.mpoScore - a.report.mpoScore;
    return a.report.physchem.saScore - b.report.physchem.saScore;
  });

  const defaultSort: CandidateSortMode =
    options.sortMode ?? (selectionMode === 'modify' && regionTopology.kind !== 'none' ? 'diverse' : 'mpo');
  const topK = options.topK ?? (selectionMode === 'modify' && regionTopology.kind !== 'none' ? 18 : 14);
  const sliced = rankAndFilterCandidates(allCandidates, 'all', defaultSort, topK);

  return {
    parent,
    candidates: sliced,
    allCandidates,
    totalGenerated: allCandidates.length,
    targetCategories: chosenCats,
    lockedSmarts: options.lockedSmarts,
    lockNotMatchedInParent,
    selectionMode,
    regionTopology,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

export function exportCandidatesToCsv(opt: OptimizationResult): string {
  const header =
    'Rank,Engine,StrategyGroup,Rule,Strategy,SMILES,MPO,Delta_MPO,MW,cLogP,LogS,TPSA,HBD,RotB,AbbVie_MPS,hERG,CYP3A4,CYP2D6,SA_Score,Similarity';
  const rows = opt.candidates.map((c) =>
    [
      c.rank,
      c.sourceEngine,
      c.strategyGroup,
      `"${c.ruleName.replace(/"/g, '""')}"`,
      `"${c.strategyTag}"`,
      `"${c.smiles}"`,
      c.report.mpoScore.toFixed(1),
      c.deltaMpo.toFixed(1),
      c.report.physchem.mw.toFixed(1),
      c.report.physchem.clogp.toFixed(2),
      c.report.endpoints.solubility_logs.value.toFixed(2),
      c.report.physchem.tpsa.toFixed(1),
      c.report.physchem.hbd,
      c.report.physchem.rotatableBonds,
      c.report.physchem.abbvieMps.toFixed(1),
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
        `> <TPSA>\n${e.report.physchem.tpsa.toFixed(1)}\n`,
        `> <HBD>\n${e.report.physchem.hbd}\n`,
        `> <RotB>\n${e.report.physchem.rotatableBonds}\n`,
        `> <AbbVie_MPS>\n${e.report.physchem.abbvieMps.toFixed(1)}\n`,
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
