export type TargetProfilePreset = 'oral' | 'cns' | 'high_solubility';

export type BottleneckKey =
  | 'lipophilicity'
  | 'solubility'
  | 'metabolism'
  | 'herg'
  | 'permeability'
  | 'bbb'
  | 'alerts';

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
  rationale: string;
  sourceEngine: 'SMARTS' | 'MMP-Empirical';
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
  totalGenerated: number;
  targetCategories: BottleneckKey[];
  lockedSmarts?: string;
  elapsedMs: number;
}

export const TPP_LABELS: Record<TargetProfilePreset, string> = {
  oral: '경구용 저분자 (Oral)',
  cns: '중추신경계 약물 (CNS / BBB)',
  high_solubility: '고용해도 / 주사제 (High LogS)',
};

export const BOTTLENECK_LABELS: Record<BottleneckKey, string> = {
  lipophilicity: '지용성 감소 (cLogP ↓)',
  solubility: '수용해도 개선 (LogS ↑)',
  metabolism: '대사 안정성 / CYP 차단',
  herg: 'hERG 심장독성 완화',
  permeability: '막 투과도 / HBD 개선',
  bbb: 'BBB 뇌 투과도 개선',
  alerts: '구조 경고(PAINS/독성기) 제거',
};
