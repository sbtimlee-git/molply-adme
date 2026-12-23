export type TargetProfilePreset =
  | 'oral'
  | 'cns'
  | 'high_solubility'
  | 'bro5_general'
  | 'linear_peptide'
  | 'protac'
  | 'cyclic_peptide'
  | 'macrocycle';

export type ModalityStandardMode = 'auto' | 'small' | 'medium';

export const SMALL_MOLECULE_PRESETS: TargetProfilePreset[] = ['oral', 'cns', 'high_solubility'];
export const MEDIUM_MOLECULE_PRESETS: TargetProfilePreset[] = [
  'bro5_general',
  'linear_peptide',
  'protac',
  'cyclic_peptide',
  'macrocycle',
];

export function isBro5Preset(tpp: TargetProfilePreset): boolean {
  return (
    tpp === 'bro5_general' ||
    tpp === 'linear_peptide' ||
    tpp === 'protac' ||
    tpp === 'cyclic_peptide' ||
    tpp === 'macrocycle'
  );
}

export type BottleneckKey =
  | 'lipophilicity'
  | 'solubility'
  | 'metabolism'
  | 'herg'
  | 'permeability'
  | 'bbb'
  | 'alerts'
  | 'flexibility'
  | 'hbd_masking';

export type RegionSelectionMode = 'modify' | 'lock';

export type ModificationStrategyGroup =
  | 'all'
  | 'custom'
  | 'prodrug'
  | 'polar'
  | 'metabolic'
  | 'rigid_3d'
  | 'heteroatom'
  | 'permeability'
  | 'simplify';

export type CandidateSortMode = 'diverse' | 'mpo' | 'solubility' | 'permeability' | 'rigid';

export interface RegionTopology {
  kind: 'none' | 'single_atom' | 'terminal_group' | 'linker_bridge' | 'multi_region';
  selectedAtoms: number[];
  anchorAtoms: number[];
  cutBonds: Array<{ extAtom: number; inAtom: number; bondOrder: number }>;
  summaryKo: string;
}

export interface StructuralAlert {
  catalog: 'PAINS' | 'BRENK' | 'METABOLIC_SOFT_SPOT' | 'HERG_RISK' | 'OSIRIS_TOX';
  name: string;
  severity: 'fail' | 'warn' | 'info';
  atomIndices: number[];
  description: string;
}

export interface PhysChemProperties {
  inputSmiles: string;
  canonicalSmiles: string;
  formula: string;
  mw: number;
  exactMass: number;
  clogp: number;
  logd74: number;
  osirisLogS: number;
  esolLogS: number;
  tpsa: number;
  hbd: number;
  hba: number;
  rotatableBonds: number;
  heavyAtoms: number;
  ringCount: number;
  aromaticRings: number;
  fsp3: number;
  qed: number;
  saScore: number;
  druglikeness: number;
  netChargePh74: number;
  ph: number;
  lipinskiViolations: number;
  lipinskiPass: boolean;
  lipinskiDetails: Record<string, boolean>;
  veberPass: boolean;
  cnsMpoScore: number;
  gsk4400Pass: boolean;
  pfizer375Pass: boolean;
  // Medium-sized / bRo5 (PROTAC, Cyclic Peptide, Macrocycle) descriptors
  largestRingSize: number;
  isMacrocycle: boolean;
  amideBondCount: number;
  nMethylAmideCount: number;
  exposedAmideNH: number;
  abbvieMps: number;
  generalBro5Score: number;
  linearPeptideScore: number;
  protacMpoScore: number;
  cyclicPeptideScore: number;
  macrocycleScore: number;
  activeModalityScore: number;
  activeModalityScoreName: string;
  activeModalityScoreDesc: string;
  chameleonicityNote: string;
  modalityRuleName: string;
  modalityRulePass: boolean;
  modalityRuleViolations: number;
  modalityRuleDetails: Record<string, boolean>;
  suggestedPreset?: TargetProfilePreset;
  osirisTox: {
    mutagenic: 'none' | 'low' | 'high';
    tumorigenic: 'none' | 'low' | 'high';
    irritant: 'none' | 'low' | 'high';
    reproductive: 'none' | 'low' | 'high';
  };
  alerts: StructuralAlert[];
}

export interface ADMEEndpointResult {
  key: string;
  category: 'Absorption' | 'Distribution' | 'Metabolism' | 'Excretion' | 'Toxicity';
  label: string;
  value: number;
  unit: string;
  isProbability: boolean;
  direction: 'higher_better' | 'lower_better' | 'range';
  status: 'pass' | 'warn' | 'fail';
  idealRange: string;
  source: string;
  isMl?: boolean;
  uncertainty?: number;
  confidence?: 'high' | 'medium' | 'low';
  oodNote?: string;
  tdcTask?: string;
  testMetricLabel?: string;
}

export interface DiagnosticIssue {
  bottleneckKey: BottleneckKey;
  severity: 'fail' | 'warn';
  title: string;
  detail: string;
  recommendation: string;
  atomIndices: number[];
}

export interface ADMEReport {
  name: string;
  smiles: string;
  tpp: TargetProfilePreset;
  engineMode: 'onnx-ml' | 'qsar';
  mlInferenceMs?: number;
  physchem: PhysChemProperties;
  endpoints: Record<string, ADMEEndpointResult>;
  issues: DiagnosticIssue[];
  mpoScore: number;
  axisScores: Record<string, number>;
  liabilityAtoms: {
    pains_brenk: number[];
    metabolic_soft_spot: number[];
    herg_basic_center: number[];
  };
}

export interface MMPEvidence {
  source: 'MMP-Empirical';
  pairCount: number;
  medianDeltaLogP: number;
  medianDeltaLogS: number;
}

export interface ModificationCandidate {
  rank: number;
  name: string;
  smiles: string;
  ruleId: string;
  ruleName: string;
  category: BottleneckKey;
  strategyTag: string;
  strategyGroup: Exclude<ModificationStrategyGroup, 'all'>;
  rationale: string;
  sourceEngine: 'SMARTS' | 'MMP-Empirical' | 'Site-RGroup' | 'Region-Replace' | 'Linker-Hop' | 'Custom-User';
  mmpEvidence?: MMPEvidence;
  report: ADMEReport;
  deltaMpo: number;
  deltaMetrics: Record<string, number>;
  improvedTags: string[];
  tradeoffTags: string[];
  similarityToParent: number;
}

export interface OptimizationResult {
  parent: ADMEReport;
  candidates: ModificationCandidate[];
  allCandidates: ModificationCandidate[];
  totalGenerated: number;
  targetCategories: BottleneckKey[];
  lockedSmarts?: string;
  lockNotMatchedInParent?: boolean;
  selectionMode: RegionSelectionMode;
  regionTopology: RegionTopology;
  elapsedMs: number;
}

export const TPP_LABELS: Record<TargetProfilePreset, string> = {
  oral: '경구 저분자 (Small Molecule Oral · Ro5)',
  cns: '중추신경계 저분자 (CNS / BBB)',
  high_solubility: '고용해도 / 주사제 (High LogS)',
  bro5_general: '일반 중분자 (General bRo5 · Kihlberg/Doak)',
  linear_peptide: '선형 펩타이드 / 펩티도미메틱 (Linear Peptide)',
  protac: 'PROTAC / 이기능성 분해제 (bRo5 · MPS)',
  cyclic_peptide: '고리형 펩타이드 (Cyclic Peptide · N-Me)',
  macrocycle: '매크로사이클 (Macrocycle · Doak bRo5)',
};

export const TPP_SHORT_LABELS: Record<TargetProfilePreset, string> = {
  oral: '경구 저분자',
  cns: 'CNS 저분자',
  high_solubility: '고용해도/IV',
  bro5_general: '일반 중분자 (bRo5)',
  linear_peptide: '선형 펩타이드',
  protac: 'PROTAC (bRo5)',
  cyclic_peptide: '고리형 펩타이드',
  macrocycle: '매크로사이클 (bRo5)',
};

export const BOTTLENECK_LABELS: Record<BottleneckKey, string> = {
  lipophilicity: '지용성 감소 (cLogP ↓)',
  solubility: '수용해도 개선 (LogS ↑)',
  metabolism: '대사 안정성 / CYP 차단',
  herg: 'hERG 심장독성 완화',
  permeability: '막 투과도 / TPSA 개선',
  bbb: 'BBB 뇌 투과도 개선',
  alerts: '구조 경고(PAINS/독성기) 제거',
  flexibility: '유연성 / 링커 강직화 (RotB · MPS ↓)',
  hbd_masking: 'HBD 마스킹 / N-메틸화 (투과도 ↑)',
};

export const STRATEGY_GROUP_LABELS: Record<ModificationStrategyGroup, string> = {
  all: '전체 (다양성 균형)',
  custom: '✏️ 직접 설계',
  prodrug: '💊 프로드럭 (Prodrug)',
  polar: '💧 극성 / 수용해도',
  metabolic: '🛡️ 대사 차단 / 불소화',
  rigid_3d: '🧬 3D / 스피로 / 강직화',
  heteroatom: '⚡ 헤테로원자 / N-스캔',
  permeability: '🎯 투과도 / HBD 마스킹',
  simplify: '✂️ 경량화 / 단순화',
};
