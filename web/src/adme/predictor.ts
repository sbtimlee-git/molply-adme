import * as OCL from 'openchemlib';
import { getCachedMlPrediction, getOnnxTaskMeta } from './onnxMlEngine';
import {
  ADMEEndpointResult,
  ADMEReport,
  DiagnosticIssue,
  PhysChemProperties,
  StructuralAlert,
  TargetProfilePreset,
  isBro5Preset,
} from './types';

let resourcesRegistered = false;
let resourcesPromise: Promise<boolean> | null = null;
let toxPredictor: OCL.ToxicityPredictor | null = null;
let drugPredictor: OCL.DruglikenessPredictor | null = null;

export function ensureOclResourcesSync(): void {
  if (resourcesRegistered) return;
  try {
    if (typeof window === 'undefined' && typeof OCL.Resources.registerFromNodejs === 'function') {
      OCL.Resources.registerFromNodejs();
      resourcesRegistered = true;
    }
  } catch {
    // Will load asynchronously in browser
  }
}

export async function initOclResources(): Promise<boolean> {
  if (resourcesRegistered) return true;
  if (resourcesPromise) return resourcesPromise;
  resourcesPromise = (async () => {
    try {
      if (typeof window === 'undefined' && typeof OCL.Resources.registerFromNodejs === 'function') {
        OCL.Resources.registerFromNodejs();
      } else {
        await OCL.Resources.registerFromUrl();
      }
      resourcesRegistered = true;
      toxPredictor = null;
      drugPredictor = null;
      return true;
    } catch {
      return false;
    }
  })();
  return resourcesPromise;
}

function getToxPredictor(): OCL.ToxicityPredictor | null {
  ensureOclResourcesSync();
  if (!resourcesRegistered) return null;
  try {
    if (!toxPredictor) toxPredictor = new OCL.ToxicityPredictor();
    return toxPredictor;
  } catch {
    return null;
  }
}

function getDrugPredictor(): OCL.DruglikenessPredictor | null {
  ensureOclResourcesSync();
  if (!resourcesRegistered) return null;
  try {
    if (!drugPredictor) drugPredictor = new OCL.DruglikenessPredictor();
    return drugPredictor;
  } catch {
    return null;
  }
}

const smartsParser = new OCL.SmilesParser({ smartsMode: 'smarts' });
const smartsCache = new Map<string, OCL.Molecule | null>();

export function parseSmartsCached(smarts: string): OCL.Molecule | null {
  if (smartsCache.has(smarts)) return smartsCache.get(smarts) ?? null;
  try {
    const q = smartsParser.parseMolecule(smarts);
    q.setFragment(true);
    smartsCache.set(smarts, q);
    return q;
  } catch {
    smartsCache.set(smarts, null);
    return null;
  }
}

export function findSmartsMatches(mol: OCL.Molecule, smarts: string): number[][] {
  const q = parseSmartsCached(smarts);
  if (!q) return [];
  try {
    const sss = new OCL.SSSearcher();
    sss.setMol(q, mol);
    sss.findFragmentInMolecule();
    return sss.getMatchList() ?? [];
  } catch {
    return [];
  }
}

/**
 * Strip salts/counter-ions by keeping the largest fragment and return canonical isomeric SMILES.
 */
export function standardizeMolecule(smiles: string): { mol: OCL.Molecule; canonicalSmiles: string } {
  const cleaned = smiles.trim();
  if (!cleaned) {
    throw new Error('SMILES 문자열을 입력해주세요.');
  }
  const parsed = OCL.Molecule.fromSmiles(cleaned);
  if (parsed.getAllAtoms() === 0) {
    throw new Error(`유효하지 않은 SMILES입니다: ${smiles}`);
  }
  const frags = parsed.getFragments();
  let best = parsed;
  if (frags.length > 1) {
    best = frags.reduce((a, b) => (b.getAllAtoms() > a.getAllAtoms() ? b : a), frags[0]);
  }
  // Use OpenChemLib's strictly canonical IDCode to guarantee 100% idempotent atom numbering
  // across predictADME, MoleculeRegionSelector, liability highlights, and region modifications!
  const idCode = best.getIDCode();
  const canonMol = OCL.Molecule.fromIDCode(idCode);
  canonMol.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const canonicalSmiles = canonMol.toIsomericSmiles();
  return { mol: canonMol, canonicalSmiles };
}

function sigmoid(x: number): number {
  const clamped = Math.max(-20, Math.min(20, x));
  return 1 / (1 + Math.exp(-clamped));
}

function round(v: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function statusHigherBetter(v: number, good: number, warn: number): 'pass' | 'warn' | 'fail' {
  return v >= good ? 'pass' : v >= warn ? 'warn' : 'fail';
}

function statusLowerBetter(v: number, good: number, warn: number): 'pass' | 'warn' | 'fail' {
  return v <= good ? 'pass' : v <= warn ? 'warn' : 'fail';
}

function rampUp(val: number, bad: number, good: number): number {
  if (val >= good) return 1;
  if (val <= bad) return 0;
  return (val - bad) / (good - bad);
}

function rampDown(val: number, good: number, bad: number): number {
  if (val <= good) return 1;
  if (val >= bad) return 0;
  return (bad - val) / (bad - good);
}

function trapezoid(val: number, lBad: number, lGood: number, hGood: number, hBad: number): number {
  if (val >= lGood && val <= hGood) return 1;
  return val < lGood ? rampUp(val, lBad, lGood) : rampDown(val, hGood, hBad);
}

/**
 * Estimate dominant physiological net charge at given pH using ionizable medicinal chemistry motifs.
 */
function estimatePhysiologicalCharge(mol: OCL.Molecule, ph: number): { netCharge: number; hasBasicAmine: boolean; basicAmineAtoms: number[] } {
  const nAtoms = mol.getAllAtoms();
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);

  let net = 0;
  for (let i = 0; i < nAtoms; i++) {
    net += mol.getAtomCharge(i);
  }

  // Acidic groups deprotonated at pH >= 5.5: carboxylic acids, tetrazoles, acylsulfonamides, sulfonic/phosphonic/phosphate
  if (ph >= 5.5) {
    const cooh = findSmartsMatches(mol, '[CX3](=O)[OX2H1]');
    const tetrazole = findSmartsMatches(mol, 'c1nnn[nH]1');
    const sulfAcid = findSmartsMatches(mol, 'S(=O)(=O)[OX2H1]');
    net -= cooh.length + tetrazole.length + sulfAcid.length;
  }

  // Phosphate / phosphonate groups (pKa1 ~ 1.5, pKa2 ~ 6.3)
  if (ph >= 2.5) {
    for (let i = 0; i < nAtoms; i++) {
      if (mol.getAtomicNo(i) !== 15) continue;
      let hasDoubleO = false;
      let ohCount = 0;
      for (let j = 0; j < mol.getConnAtoms(i); j++) {
        const nb = mol.getConnAtom(i, j);
        const b = mol.getConnBond(i, j);
        if (mol.getAtomicNo(nb) === 8) {
          if (mol.getBondOrder(b) === 2) hasDoubleO = true;
          else if (mol.getConnAtoms(nb) === 1 && mol.getAtomCharge(nb) === 0) ohCount++;
        }
      }
      if (hasDoubleO && ohCount >= 1) {
        net -= 1;
        if (ohCount >= 2 && ph >= 6.5) {
          net -= 1;
        }
      }
    }
  }

  // Basic aliphatic amines protonated at pH <= 8.2 (exclude amides, sulfonamides, anilines, nitro, aromatic N)
  const basicAtoms: number[] = [];
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 7) continue;
    if (mol.getAtomCharge(i) !== 0) continue;
    if (mol.isAromaticAtom(i)) continue;
    if (mol.getAtomPi(i) > 0) continue; // exclude sp2 imine/oxime/nitrile; amidines handled explicitly below
    const deg = mol.getConnAtoms(i);
    if (deg === 0 || deg > 3) continue;

    let isDeactivated = false;
    let isMorpholineLike = false;
    for (let j = 0; j < deg; j++) {
      const nb = mol.getConnAtom(i, j);
      const nbNo = mol.getAtomicNo(nb);
      if (mol.isAromaticAtom(nb)) {
        isDeactivated = true; // aniline / arylamine
        break;
      }
      if (nbNo === 6 || nbNo === 15 || nbNo === 16) {
        // Check if attached to C=O, C=N, P=O (phosphoramidate), S=O, C#N
        const nbDeg = mol.getConnAtoms(nb);
        for (let k = 0; k < nbDeg; k++) {
          const b = mol.getConnBond(nb, k);
          const other = mol.getConnAtom(nb, k);
          if (other === i) continue;
          const bo = mol.getBondOrder(b);
          const otherNo = mol.getAtomicNo(other);
          if (bo >= 2 && (otherNo === 8 || otherNo === 7 || otherNo === 16)) {
            isDeactivated = true;
            break;
          }
          // Beta-O or beta-F lowers pKa (e.g. morpholine pKa ~7.0, difluoropiperidine ~6.5)
          if (otherNo === 8 || otherNo === 9) {
            isMorpholineLike = true;
          }
        }
      }
      if (isDeactivated) break;
    }
    if (!isDeactivated) {
      basicAtoms.push(i);
      if (ph <= 7.8 && !isMorpholineLike) {
        net += 1;
      }
    }
  }

  // Strongly basic amidines (pKa ~ 11-12) and guanidines (pKa ~ 13), protonated at physiological pH
  if (ph <= 9.5) {
    const amidines = findSmartsMatches(mol, '[CX3](=[NH1])[NH2]');
    const seenAmidineC = new Set<number>();
    for (const m of amidines) {
      if (m.length >= 2 && !seenAmidineC.has(m[0])) {
        seenAmidineC.add(m[0]);
        net += 1;
        basicAtoms.push(m[1]);
      }
    }
  }

  return { netCharge: net, hasBasicAmine: basicAtoms.length > 0, basicAmineAtoms: basicAtoms };
}

function computeQED(mw: number, logp: number, hba: number, hbd: number, tpsa: number, rotb: number, arom: number, alerts: number): number {
  // Bickerton et al. Nature Chem. 2012 exact ADS desirability parameters
  const ads = (x: number, a: number, b: number, c: number, d: number, e: number, f: number, dmax: number) => {
    const val = a + (b / (1 + Math.exp(-(x - c + d / 2) / e))) * (1 - 1 / (1 + Math.exp(-(x - c - d / 2) / f)));
    return Math.max(0.001, Math.min(1, val / dmax));
  };
  const dMw = ads(mw, 2.817, 392.575, 290.749, 2.42, 49.223, 65.371, 104.981);
  const dLogp = ads(logp, 3.173, 137.862, 2.535, 4.581, 0.823, 0.576, 131.319);
  const dHba = ads(hba, 2.949, 160.461, 3.615, 4.436, 0.29, 1.301, 148.776);
  const dHbd = ads(hbd, 1.619, 1010.051, 0.985, 0.0, 0.714, 0.921, 258.163);
  const dPsa = ads(tpsa, 1.877, 1252.233, 62.908, 87.834, 12.02, 28.513, 1045.687);
  const dRotb = ads(rotb, 0.01, 272.412, 2.558, 1.566, 1.272, 2.758, 105.442);
  const dArom = ads(arom, 3.218, 957.737, 2.275, 0.0, 1.318, 0.376, 312.337);
  const dAlert = ads(alerts, 0.01, 1199.094, -0.09, 0.0, 0.186, 0.875, 417.725);

  const w = [0.66, 0.46, 0.05, 0.61, 0.06, 0.65, 0.48, 0.95];
  const ds = [dMw, dLogp, dHba, dHbd, dPsa, dRotb, dArom, dAlert];
  const wSum = w.reduce((s, v) => s + v, 0);
  const logSum = ds.reduce((s, d, i) => s + w[i] * Math.log(d), 0);
  return round(Math.exp(logSum / wSum), 3);
}

function estimateSAScore(mol: OCL.Molecule): number {
  mol.ensureHelperArrays(OCL.Molecule.cHelperCIP);
  const heavy = mol.getAllAtoms();
  const rc = mol.getRingSet();
  const nRings = rc.getSize();
  let chiral = 0;
  let bridgeOrSpiro = 0;
  for (let i = 0; i < heavy; i++) {
    if (mol.isAtomStereoCenter(i)) chiral++;
    if (mol.getAtomRingCount(i, 8) >= 2 && !mol.isAromaticAtom(i)) bridgeOrSpiro++;
  }
  const est = 1.35 + 0.032 * heavy + 0.35 * chiral + 0.38 * bridgeOrSpiro + 0.16 * nRings;
  return round(Math.min(9.5, Math.max(1.1, est)), 2);
}

const SOFT_SPOT_PATTERNS: Array<{ name: string; smarts: string; desc: string; atomPick?: number }> = [
  { name: 'Benzylic C-H', smarts: '[c][CH3]', desc: '벤질 메틸기는 CYP450 산화 대사에 매우 취약합니다.' },
  { name: 'Benzylic -CH2-', smarts: '[c][CH2][#6]', desc: '벤질 메틸렌(-CH2-)은 CYP 산화 취약 부위입니다.', atomPick: 1 },
  { name: 'Aryl O-Methyl', smarts: '[c]O[CH3]', desc: '방향족 O-Me는 CYP O-탈메틸화 대사 표적입니다.' },
  { name: 'N-Methyl Amine', smarts: '[#7][CH3]', desc: 'N-Me 그룹은 CYP N-탈메틸화 대사가 쉽게 일어납니다.' },
  { name: 'Electron-Rich Thiophene', smarts: 's1cccc1', desc: '티오펜 고리는 반응성 대사체(S-oxide/epoxide) 생성 위험이 있습니다.' },
  { name: 'Electron-Rich Furan', smarts: 'o1cccc1', desc: '퓨란 고리는 간독성(DILI) 유발 반응성 대사체 위험이 있습니다.' },
];

const ALERT_PATTERNS: Array<{ catalog: 'PAINS' | 'BRENK'; name: string; smarts: string; severity: 'fail' | 'warn'; desc: string }> = [
  { catalog: 'PAINS', name: 'Aniline (Primary Aromatic Amine)', smarts: '[c][NH2]', severity: 'fail', desc: '아닐린 구조는 AMES 변이원성·퀴논이민 독성 및 PAINS 위험이 있습니다.' },
  { catalog: 'BRENK', name: 'Aromatic Nitro (-NO2)', smarts: '[c][N+](=O)[O-]', severity: 'fail', desc: '방향족 니트로기는 변이원성(AMES) 및 간독성 위험이 높습니다.' },
  { catalog: 'BRENK', name: 'Aldehyde (-CHO)', smarts: '[CX3H1]=O', severity: 'warn', desc: '알데하이드는 빠른 산화 및 비특이적 공유결합 독성 위험이 있습니다.' },
  { catalog: 'BRENK', name: 'Michael Acceptor (Enone)', smarts: '[CX3]=[CX3][CX3]=O', severity: 'warn', desc: '비특이적 친핵성 공유결합 반응 위험(PAINS/Brenk 경고).' },
  { catalog: 'BRENK', name: 'Hydrazine / Hydrazone', smarts: '[#7][#7]', severity: 'warn', desc: '히드라진/히드라존 계열은 반응성 대사체 및 독성 경고 대상입니다.' },
];

function riskLevelToStr(risk: number): 'none' | 'low' | 'high' {
  if (risk === OCL.ToxicityPredictor.RISK_HIGH) return 'high';
  if (risk === OCL.ToxicityPredictor.RISK_LOW) return 'low';
  return 'none';
}

const osirisToxCache = new Map<string, PhysChemProperties['osirisTox']>();
const druglikenessCache = new Map<string, number>();

/**
 * Find the largest fundamental cycle size via BFS shortest cycle containing each bond.
 * OpenChemLib's cHelperRings only enumerates small rings (<=7), so this accurately detects
 * 12+ membered macrocycles and cyclic peptide backbones.
 */
export function findLargestFundamentalRing(mol: OCL.Molecule): {
  largestRingSize: number;
  macrocycleAtoms: number[];
} {
  const n = mol.getAllAtoms();
  const m = mol.getAllBonds();
  if (n < 3 || m < 3) return { largestRingSize: 0, macrocycleAtoms: [] };

  const adj: Array<Array<{ to: number; b: number }>> = Array.from({ length: n }, () => []);
  for (let b = 0; b < m; b++) {
    const u = mol.getBondAtom(0, b);
    const v = mol.getBondAtom(1, b);
    adj[u].push({ to: v, b });
    adj[v].push({ to: u, b });
  }

  let maxCycle = 0;
  let bestAtoms: number[] = [];

  for (let b = 0; b < m; b++) {
    const start = mol.getBondAtom(0, b);
    const target = mol.getBondAtom(1, b);
    // Quick skip for degree-1 pendant bonds
    if (adj[start].length < 2 || adj[target].length < 2) continue;

    const dist = new Int32Array(n).fill(-1);
    const parent = new Int32Array(n).fill(-1);
    const q: number[] = [start];
    dist[start] = 0;
    let head = 0;
    let found = false;

    while (head < q.length) {
      const u = q[head++];
      if (u === target) {
        found = true;
        break;
      }
      for (const e of adj[u]) {
        if (e.b === b) continue;
        if (dist[e.to] === -1) {
          dist[e.to] = dist[u] + 1;
          parent[e.to] = u;
          q.push(e.to);
        }
      }
    }

    if (found) {
      const cycleLen = dist[target] + 1;
      if (cycleLen > maxCycle) {
        maxCycle = cycleLen;
        if (cycleLen >= 12) {
          const path: number[] = [];
          let cur = target;
          while (cur !== -1) {
            path.push(cur);
            cur = parent[cur];
          }
          bestAtoms = path;
        }
      }
    }
  }

  return { largestRingSize: maxCycle, macrocycleAtoms: bestAtoms };
}

function analyzeAmideBonds(mol: OCL.Molecule): {
  amideBondCount: number;
  nMethylAmideCount: number;
  exposedAmideNH: number;
  exposedAmideNAtoms: number[];
} {
  const n = mol.getAllAtoms();
  const seenAmideBonds = new Set<string>();
  const exposedN = new Set<number>();
  let tertiaryCount = 0;

  for (let c = 0; c < n; c++) {
    if (mol.getAtomicNo(c) !== 6) continue;
    let hasCarbonylO = false;
    const degC = mol.getConnAtoms(c);
    for (let k = 0; k < degC; k++) {
      const nb = mol.getConnAtom(c, k);
      const bnd = mol.getConnBond(c, k);
      if (mol.getAtomicNo(nb) === 8 && mol.getBondOrder(bnd) === 2) {
        hasCarbonylO = true;
        break;
      }
    }
    if (!hasCarbonylO) continue;

    for (let k = 0; k < degC; k++) {
      const nb = mol.getConnAtom(c, k);
      const bnd = mol.getConnBond(c, k);
      if (mol.getAtomicNo(nb) === 7 && mol.getBondOrder(bnd) === 1 && !mol.isAromaticAtom(nb)) {
        const key = `${c}-${nb}`;
        if (seenAmideBonds.has(key)) continue;
        seenAmideBonds.add(key);
        const impH = mol.getImplicitHydrogens(nb);
        if (impH === 0) {
          tertiaryCount++;
        } else {
          exposedN.add(nb);
        }
      }
    }
  }

  return {
    amideBondCount: seenAmideBonds.size,
    nMethylAmideCount: tertiaryCount,
    exposedAmideNH: exposedN.size,
    exposedAmideNAtoms: Array.from(exposedN).sort((a, b) => a - b),
  };
}

function hasProtacSignature(mol: OCL.Molecule): boolean {
  // Detect CRBN glutarimide warhead, VHL hydroxyproline warhead, or acyclic PEG2+ flexible linker
  const crbnMatches = findSmartsMatches(mol, 'O=C1CCC(N)C(=O)N1');
  if (crbnMatches.length > 0) return true;
  const vhlMatches = findSmartsMatches(mol, 'OC1CC(C(=O)N)N(C1)C=O');
  if (vhlMatches.length > 0) return true;
  const props = new OCL.MoleculeProperties(mol);
  const pegMatches = findSmartsMatches(mol, 'O[CH2][CH2]O[CH2][CH2]O');
  const hasAcyclicPeg = pegMatches.some((match) => match.every((idx) => !mol.isRingAtom(idx)));
  if (hasAcyclicPeg && props.rotatableBondCount >= 11) return true;
  return false;
}

function countPeptideBackboneMotifs(mol: OCL.Molecule): number {
  const matches = findSmartsMatches(mol, '[#7][CX4]C(=O)[#7]');
  const uniqueCarbonyls = new Set<number>();
  for (const m of matches) {
    if (m.length >= 3) uniqueCarbonyls.add(m[2]);
  }
  return uniqueCarbonyls.size;
}

/**
 * Automatically classify a molecule into Small Molecule vs Medium-Sized
 * (General bRo5 / Linear Peptide / PROTAC / Cyclic Peptide / Macrocycle)
 * based on molecular weight, macrocycle ring size (>=12), peptide amide count, and PROTAC motifs.
 */
export function detectAutoModalityPreset(
  smiles: string,
  preferredSmallPreset: TargetProfilePreset = 'oral'
): TargetProfilePreset {
  try {
    const { mol } = standardizeMolecule(smiles);
    const mw = mol.getMolecularFormula().relativeWeight;
    const { largestRingSize } = findLargestFundamentalRing(mol);
    const isMacrocycle = largestRingSize >= 12;
    const { amideBondCount } = analyzeAmideBonds(mol);
    const peptideBackboneCount = countPeptideBackboneMotifs(mol);

    if (isMacrocycle && amideBondCount >= 3) {
      return 'cyclic_peptide';
    }
    if (isMacrocycle && mw >= 450) {
      return 'macrocycle';
    }
    if (mw >= 550 && hasProtacSignature(mol)) {
      return 'protac';
    }
    if ((amideBondCount >= 3 && mw > 500) || (amideBondCount >= 3 && mw >= 450 && peptideBackboneCount >= 2)) {
      return 'linear_peptide';
    }
    if (mw > 500) {
      return 'bro5_general';
    }
    return isBro5Preset(preferredSmallPreset) ? 'oral' : preferredSmallPreset;
  } catch {
    return isBro5Preset(preferredSmallPreset) ? 'oral' : preferredSmallPreset;
  }
}

export function predictADME(
  smiles: string,
  name = 'Molecule',
  tpp: TargetProfilePreset = 'oral',
  ph = 7.4,
  options?: { skipOsirisTox?: boolean; useMl?: boolean }
): ADMEReport {
  const { mol, canonicalSmiles } = standardizeMolecule(smiles);
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);

  const props = new OCL.MoleculeProperties(mol);
  const formulaObj = mol.getMolecularFormula();
  const mw = round(formulaObj.relativeWeight, 2);
  const exactMass = round(formulaObj.absoluteWeight, 4);
  const formula = formulaObj.formula;

  const clogp = round(props.logP, 2);
  const osirisLogS = round(props.logS, 2);
  const tpsa = round(props.polarSurfaceArea, 1);
  const hbd = props.donorCount;
  const hba = props.acceptorCount;
  const rotb = props.rotatableBondCount;
  const heavy = mol.getAllAtoms();

  const ringSet = mol.getRingSet();
  const ringCount = ringSet.getSize();
  let aromaticRings = 0;
  for (let r = 0; r < ringSet.getSize(); r++) {
    if (ringSet.isAromatic(r)) aromaticRings++;
  }

  const { largestRingSize } = findLargestFundamentalRing(mol);
  const isMacrocycle = largestRingSize >= 12;
  const { amideBondCount, nMethylAmideCount, exposedAmideNH, exposedAmideNAtoms } = analyzeAmideBonds(mol);

  let sp3C = 0;
  let totalC = 0;
  let aromAtoms = 0;
  let noCount = 0;
  for (let i = 0; i < heavy; i++) {
    const an = mol.getAtomicNo(i);
    if (mol.isAromaticAtom(i)) aromAtoms++;
    if (an === 7 || an === 8) noCount++;
    if (an === 6) {
      totalC++;
      if (!mol.isAromaticAtom(i) && mol.getAtomPi(i) === 0) sp3C++;
    }
  }
  const fsp3 = totalC > 0 ? round(sp3C / totalC, 2) : 0;

  const { netCharge, hasBasicAmine, basicAmineAtoms } = estimatePhysiologicalCharge(mol, ph);
  const logd74 = netCharge === 0 ? clogp : round(clogp - (Math.abs(netCharge) === 1 ? 1.35 : 2.3), 2);

  // AbbVie Multi-Parametric Score (MPS) for bRo5 / PROTAC oral absorption (DeGoey et al., JMC 2018)
  const abbvieMps = round(Math.abs(logd74 - 3.0) + aromaticRings + rotb, 2);

  // Delaney ESOL + OSIRIS consensus aqueous solubility
  const ap = heavy > 0 ? aromAtoms / heavy : 0;
  const ionSolBoost = Math.abs(netCharge) >= 2 ? 1.25 : netCharge !== 0 ? 0.45 : 0;
  const esolLogS = round(0.16 - 0.63 * clogp - 0.0062 * mw + 0.066 * rotb - 0.74 * ap + ionSolBoost, 2);
  const consensusLogS = round(0.55 * esolLogS + 0.45 * osirisLogS, 2);

  // Cached OSIRIS Druglikeness & Toxicity (skipped during fast batch screening to keep <50ms UI)
  let druglikeness = druglikenessCache.get(canonicalSmiles) ?? 0;
  let osirisTox: PhysChemProperties['osirisTox'] = osirisToxCache.get(canonicalSmiles) ?? {
    mutagenic: 'none',
    tumorigenic: 'none',
    irritant: 'none',
    reproductive: 'none',
  };

  if (!options?.skipOsirisTox) {
    if (!druglikenessCache.has(canonicalSmiles)) {
      const dp = getDrugPredictor();
      if (dp) {
        druglikeness = round(dp.assessDruglikeness(mol), 2);
        druglikenessCache.set(canonicalSmiles, druglikeness);
      }
    }
    if (!osirisToxCache.has(canonicalSmiles)) {
      const tp = getToxPredictor();
      if (tp) {
        osirisTox = {
          mutagenic: riskLevelToStr(tp.assessRisk(mol, OCL.ToxicityPredictor.TYPE_MUTAGENIC)),
          tumorigenic: riskLevelToStr(tp.assessRisk(mol, OCL.ToxicityPredictor.TYPE_TUMORIGENIC)),
          irritant: riskLevelToStr(tp.assessRisk(mol, OCL.ToxicityPredictor.TYPE_IRRITANT)),
          reproductive: riskLevelToStr(tp.assessRisk(mol, OCL.ToxicityPredictor.TYPE_REPRODUCTIVE_EFFECTIVE)),
        };
        osirisToxCache.set(canonicalSmiles, osirisTox);
      }
    }
  }

  // Structural alerts & liability atom indices
  const alerts: StructuralAlert[] = [];
  const painsBrenkAtoms = new Set<number>();
  const softSpotAtoms = new Set<number>();
  const hergAtoms = new Set<number>();

  for (const pat of ALERT_PATTERNS) {
    const matches = findSmartsMatches(mol, pat.smarts);
    if (matches.length > 0) {
      const ids = Array.from(new Set(matches.flat())).sort((a, b) => a - b);
      ids.forEach((id) => painsBrenkAtoms.add(id));
      alerts.push({
        catalog: pat.catalog,
        name: pat.name,
        severity: pat.severity,
        atomIndices: ids,
        description: pat.desc,
      });
    }
  }

  for (const sp of SOFT_SPOT_PATTERNS) {
    const matches = findSmartsMatches(mol, sp.smarts);
    if (matches.length > 0) {
      const ids = Array.from(
        new Set(sp.atomPick !== undefined ? matches.map((m) => m[sp.atomPick!]).filter((v) => v !== undefined) : matches.flat())
      ).sort((a, b) => a - b);
      ids.forEach((id) => softSpotAtoms.add(id));
      alerts.push({
        catalog: 'METABOLIC_SOFT_SPOT',
        name: sp.name,
        severity: 'info',
        atomIndices: ids,
        description: sp.desc,
      });
    }
  }

  if (hasBasicAmine) {
    basicAmineAtoms.forEach((id) => hergAtoms.add(id));
    if (clogp >= 2.8 || netCharge > 0) {
      alerts.push({
        catalog: 'HERG_RISK',
        name: 'Basic Aliphatic Amine',
        severity: 'warn',
        atomIndices: basicAmineAtoms,
        description: '생리적 pH에서 양이온성을 띠는 염기성 아민은 hERG 채널 및 CYP2D6 저해 위험을 높입니다.',
      });
    }
  }

  if (osirisTox.mutagenic !== 'none' || osirisTox.tumorigenic !== 'none') {
    alerts.push({
      catalog: 'OSIRIS_TOX',
      name: `OSIRIS 독성 경고 (${osirisTox.mutagenic !== 'none' ? 'Mutagenic' : 'Tumorigenic'})`,
      severity: osirisTox.mutagenic === 'high' || osirisTox.tumorigenic === 'high' ? 'fail' : 'warn',
      atomIndices: [],
      description: 'OpenChemLib OSIRIS 프래그먼트 기반 독성 예측에서 변이원성/발암성 리스크가 탐지되었습니다.',
    });
  }

  const nStructuralAlerts = alerts.filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK').length;
  const qed = computeQED(mw, clogp, hba, hbd, tpsa, rotb, aromaticRings, nStructuralAlerts);
  const saScore = estimateSAScore(mol);

  const lipinskiDetails: Record<string, boolean> = {
    'MW ≤ 500': mw <= 500,
    'cLogP ≤ 5.0': clogp <= 5.0,
    'HBD ≤ 5': hbd <= 5,
    'HBA ≤ 10': hba <= 10,
  };
  const lipinskiViolations = Object.values(lipinskiDetails).filter((v) => !v).length;
  const veberPass = rotb <= 10 && tpsa <= 140;
  const gsk4400Pass = mw <= 400 && clogp <= 4.0;
  const pfizer375Pass = !(clogp > 3.0 && tpsa < 75);

  const cnsMpoScore = round(
    rampDown(clogp, 3.0, 5.0) +
      rampDown(logd74, 2.0, 4.0) +
      rampDown(mw, 360, 500) +
      trapezoid(tpsa, 20, 40, 90, 120) +
      rampDown(hbd, 0.5, 3.5) +
      (netCharge > 0 ? 0.5 : 1.0),
    2
  );

  // 1. General Medium-Sized bRo5 Suitability Score (0-6, Kihlberg / Doak / DeGoey bRo5 criteria)
  const generalBro5Score = round(
    rampDown(mw, 800, 1150) +
      trapezoid(clogp, -1.5, 0.5, 5.5, 7.5) +
      rampDown(hbd, 4, 8) +
      rampDown(tpsa, 160, 240) +
      rampDown(rotb, 14, 24) +
      rampDown(abbvieMps, 12, 22),
    2
  );

  // 2. Linear Peptide / Peptidomimetic Permeability & Stability Score (0-6, Kihlberg / Matsson / Lokey peptide criteria)
  const nMeRatio = amideBondCount > 0 ? nMethylAmideCount / amideBondCount : 0;
  const linearPeptideScore = round(
    rampDown(mw, 800, 1250) +
      trapezoid(clogp, -1.5, 0.5, 4.5, 6.5) +
      rampDown(exposedAmideNH, 2, 7) +
      rampUp(nMeRatio, 0.1, 0.5) +
      rampDown(tpsa, 180, 280) +
      rampDown(rotb, 14, 24),
    2
  );

  // 3. PROTAC Oral MPO (0-6, Edmondson / Hornberger / AbbVie MPS criteria)
  const protacMpoScore = round(
    rampDown(mw, 850, 1150) +
      trapezoid(clogp, 0.5, 2.0, 5.0, 7.0) +
      rampDown(hbd, 3, 6) +
      rampDown(tpsa, 180, 240) +
      rampDown(rotb, 12, 22) +
      rampDown(abbvieMps, 12, 22),
    2
  );

  // 4. Cyclic Peptide Permeability Score (0-6, Naylor / Lokey / Whitty criteria)
  const cyclicPeptideScore = round(
    (isMacrocycle ? 1.0 : 0.25) +
      rampDown(mw, 950, 1350) +
      trapezoid(clogp, -0.5, 1.0, 5.0, 7.0) +
      rampDown(exposedAmideNH, 2, 6) +
      rampUp(nMeRatio, 0.1, 0.5) +
      rampDown(tpsa, 210, 300),
    2
  );

  // 5. Macrocycle Oral bRo5 Score (0-6, Doak non-peptidic macrocycle criteria)
  const macrocycleScore = round(
    (isMacrocycle ? 1.0 : 0.3) +
      rampDown(mw, 800, 1150) +
      trapezoid(clogp, -1.5, 0.5, 5.5, 7.5) +
      rampDown(hbd, 4, 8) +
      rampDown(tpsa, 180, 250) +
      rampDown(abbvieMps, 12, 22),
    2
  );

  let chameleonicityNote = '일반 저분자 영역 (Ro5 적용 대상)';
  if (isMacrocycle && amideBondCount >= 3) {
    if (exposedAmideNH <= 2 || nMeRatio >= 0.45) {
      chameleonicityNote = `${largestRingSize}원 매크로사이클 + 높은 N-Me 차폐(${Math.round(nMeRatio * 100)}%) → 분자내 수소결합(IMHB) 기반 카멜레온 투과 유리`;
    } else {
      chameleonicityNote = `${largestRingSize}원 매크로사이클이나 노출 아마이드 NH(${exposedAmideNH}개)가 많음 → N-메틸화·IMHB 차폐 권장`;
    }
  } else if (isMacrocycle) {
    chameleonicityNote = `${largestRingSize}원 매크로사이클 (고리 고정으로 자유도 감소 · bRo5 수동 투과 유리)`;
  } else if (amideBondCount >= 3 && mw >= 420) {
    chameleonicityNote =
      exposedAmideNH <= 3 && rotb <= 16
        ? `비고리 선형 펩타이드/펩티도미메틱 (아마이드 ${amideBondCount}개 · N-Me ${Math.round(nMeRatio * 100)}%) → 노출 NH와 유연성이 비교적 잘 억제되어 경구/세포 투과 잠재력 보유`
        : `비고리 선형 펩타이드/펩티도미메틱 (노출 NH ${exposedAmideNH}개 · RotB ${rotb}) → 단백분해효소 분해 및 높은 탈수화 에너지로 막 투과도가 제한됨; 아마이드 N-메틸화·백본 강직화(프롤린/턴 모방체)·고리화 권장`;
  } else if (mw > 500) {
    chameleonicityNote =
      rotb <= 15 && hbd <= 5 && abbvieMps <= 14
        ? `균형 잡힌 일반 bRo5 구조 (RotB ${rotb}, HBD ${hbd}, AbbVie MPS ${abbvieMps}) → 경구 흡수 잠재력 양호`
        : `고분자량 일반 bRo5 구조 (MW ${mw.toFixed(0)}, RotB ${rotb}, MPS ${abbvieMps}) → 회전결합·방향족 고리·HBD 절감 시 수용해도와 경구 투과도 개선`;
  }

  // Modality-specific Drug-Likeness Rule Card & Active 6.0-point Suitability Index
  let modalityRuleName = 'Lipinski Ro5';
  let modalityRuleDetails: Record<string, boolean> = lipinskiDetails;
  let modalityAllowedViolations = 1;
  let activeModalityScore = cnsMpoScore;
  let activeModalityScoreName = 'CNS MPO';
  let activeModalityScoreDesc = 'MW·cLogP·LogD·TPSA·HBD·pKa 6항목 종합 (6.0 만점)';

  if (tpp === 'bro5_general') {
    modalityRuleName = '일반 중분자 (Kihlberg/Doak bRo5)';
    modalityRuleDetails = {
      'MW ≤ 1000 Da': mw <= 1000,
      'cLogP -2.0–7.5': clogp >= -2.0 && clogp <= 7.5,
      'HBD ≤ 6': hbd <= 6,
      'HBA ≤ 15': hba <= 15,
      'TPSA ≤ 200 Å²': tpsa <= 200,
      'RotB ≤ 20': rotb <= 20,
    };
    modalityAllowedViolations = 1;
    activeModalityScore = generalBro5Score;
    activeModalityScoreName = '일반 bRo5 적합 지수';
    activeModalityScoreDesc = 'Kihlberg/Doak 기준 6항목(MW·cLogP·HBD·TPSA·RotB·AbbVie MPS) 각 1점 합산 (6.0 만점)';
  } else if (tpp === 'linear_peptide') {
    modalityRuleName = '선형 펩타이드 (Linear Peptide bRo5)';
    modalityRuleDetails = {
      'MW ≤ 1000 Da': mw <= 1000,
      'cLogP -1.0–5.5': clogp >= -1.0 && clogp <= 5.5,
      'HBD ≤ 6': hbd <= 6,
      '노출 아마이드 NH ≤ 4': exposedAmideNH <= 4,
      'TPSA ≤ 240 Å²': tpsa <= 240,
      'RotB ≤ 18': rotb <= 18,
    };
    modalityAllowedViolations = 1;
    activeModalityScore = linearPeptideScore;
    activeModalityScoreName = '선형 펩타이드 투과 지수';
    activeModalityScoreDesc = '펩타이드 6항목(MW·cLogP·노출NH·N-Me 보호율·TPSA·RotB) 각 1점 합산 (6.0 만점)';
  } else if (tpp === 'protac') {
    modalityRuleName = 'PROTAC Oral (bRo5)';
    modalityRuleDetails = {
      'MW ≤ 1000 Da': mw <= 1000,
      'cLogP 1.0–5.5': clogp >= 1.0 && clogp <= 5.5,
      'HBD ≤ 5': hbd <= 5,
      'TPSA ≤ 200 Å²': tpsa <= 200,
      'RotB ≤ 14': rotb <= 14,
      'AbbVie MPS ≤ 14': abbvieMps <= 14,
    };
    modalityAllowedViolations = 1;
    activeModalityScore = protacMpoScore;
    activeModalityScoreName = 'PROTAC Oral MPO';
    activeModalityScoreDesc = 'Edmondson/Hornberger 기준 6항목(MW·cLogP·HBD·TPSA·RotB·AbbVie MPS) 각 1점 합산 (6.0 만점)';
  } else if (tpp === 'cyclic_peptide') {
    modalityRuleName = 'Cyclic Peptide (bRo5)';
    modalityRuleDetails = {
      '매크로사이클 (≥12원)': isMacrocycle,
      'MW ≤ 1200 Da': mw <= 1200,
      'cLogP 0.5–6.0': clogp >= 0.5 && clogp <= 6.0,
      '노출 아마이드 NH ≤ 3': exposedAmideNH <= 3,
      'HBD ≤ 5': hbd <= 5,
      'TPSA ≤ 250 Å²': tpsa <= 250,
    };
    modalityAllowedViolations = 1;
    activeModalityScore = cyclicPeptideScore;
    activeModalityScoreName = '고리형 펩타이드 투과 지수';
    activeModalityScoreDesc = 'Naylor/Lokey/Whitty 기준 6항목(고리화·MW·cLogP·노출NH·N-Me비율·TPSA) 각 1점 합산 (6.0 만점)';
  } else if (tpp === 'macrocycle') {
    modalityRuleName = 'Macrocycle (Doak bRo5)';
    modalityRuleDetails = {
      'MW ≤ 1000 Da': mw <= 1000,
      'cLogP -2.0–7.5': clogp >= -2.0 && clogp <= 7.5,
      'HBD ≤ 6': hbd <= 6,
      'TPSA ≤ 200 Å²': tpsa <= 200,
      'RotB ≤ 18': rotb <= 18,
      'AbbVie MPS ≤ 15': abbvieMps <= 15,
    };
    modalityAllowedViolations = 1;
    activeModalityScore = macrocycleScore;
    activeModalityScoreName = '매크로사이클 bRo5 지수';
    activeModalityScoreDesc = 'Doak 매크로사이클 6항목(고리화·MW·cLogP·HBD·TPSA·AbbVie MPS) 각 1점 합산 (6.0 만점)';
  }

  const modalityRuleViolations = Object.values(modalityRuleDetails).filter((v) => !v).length;
  const modalityRulePass = modalityRuleViolations <= modalityAllowedViolations;

  // Auto-detect suggested medium-sized modality if user is on a small-molecule preset
  const peptideBackboneCount = countPeptideBackboneMotifs(mol);
  let suggestedPreset: TargetProfilePreset | undefined;
  if (isMacrocycle && amideBondCount >= 3) {
    suggestedPreset = 'cyclic_peptide';
  } else if (isMacrocycle && mw >= 450) {
    suggestedPreset = 'macrocycle';
  } else if (mw >= 550 && hasProtacSignature(mol)) {
    suggestedPreset = 'protac';
  } else if ((amideBondCount >= 3 && mw > 500) || (amideBondCount >= 3 && mw >= 450 && peptideBackboneCount >= 2)) {
    suggestedPreset = 'linear_peptide';
  } else if (mw > 500) {
    suggestedPreset = 'bro5_general';
  }

  const physchem: PhysChemProperties = {
    inputSmiles: smiles.trim(),
    canonicalSmiles,
    formula,
    mw,
    exactMass,
    clogp,
    logd74,
    osirisLogS,
    esolLogS,
    tpsa,
    hbd,
    hba,
    rotatableBonds: rotb,
    heavyAtoms: heavy,
    ringCount,
    aromaticRings,
    fsp3,
    qed,
    saScore,
    druglikeness,
    netChargePh74: netCharge,
    ph,
    lipinskiViolations,
    lipinskiPass: lipinskiViolations <= 1,
    lipinskiDetails,
    veberPass,
    cnsMpoScore,
    gsk4400Pass,
    pfizer375Pass,
    largestRingSize,
    isMacrocycle,
    amideBondCount,
    nMethylAmideCount,
    exposedAmideNH,
    abbvieMps,
    generalBro5Score,
    linearPeptideScore,
    protacMpoScore,
    cyclicPeptideScore,
    macrocycleScore,
    activeModalityScore,
    activeModalityScoreName,
    activeModalityScoreDesc,
    chameleonicityNote,
    modalityRuleName,
    modalityRulePass,
    modalityRuleViolations,
    modalityRuleDetails,
    suggestedPreset,
    osirisTox,
    alerts,
  };

  // ADME(+Tox) Endpoints — use real browser-local ONNX ML (TDC 3-fold ensemble) when cached,
  // with transparent OCL-OSIRIS + QSAR fallback before model load or when QSAR mode is selected.
  const bro5Mode = isBro5Preset(tpp);
  const mlPred = options?.useMl !== false ? getCachedMlPrediction(canonicalSmiles) : null;
  const isMl = mlPred !== null;
  const isOodBro5 = mw > 720;

  const chameleonCredit = isMacrocycle ? 0.35 + 0.3 * nMeRatio : 0;
  const tpsaBaseCaco2 = tpp === 'cyclic_peptide' ? 85 : bro5Mode ? 65 : 30;
  const tpsaSlopeCaco2 = tpp === 'cyclic_peptide' ? 0.006 : bro5Mode ? 0.0075 : 0.011;
  const dianionCaco2Pen = Math.abs(netCharge) >= 2 ? 0.55 : 0;
  const chargeHiaPen = Math.abs(netCharge) >= 2 ? 2.2 : Math.abs(netCharge) === 1 ? 0.35 : 0;
  const chargeBioavPen = Math.abs(netCharge) >= 2 ? 1.85 : Math.abs(netCharge) === 1 ? 0.25 : 0;

  const qsarCaco2 = round(
    Math.max(
      -7.0,
      Math.min(
        -4.1,
        -4.55 +
          chameleonCredit -
          tpsaSlopeCaco2 * Math.max(0, tpsa - tpsaBaseCaco2) -
          (bro5Mode ? 0.18 : 0.14) * hbd -
          0.03 * Math.max(0, rotb - (bro5Mode ? 12 : 10)) -
          0.08 * Math.abs(logd74 - (bro5Mode ? 3.0 : 2.0)) -
          0.32 * Math.abs(netCharge) -
          dianionCaco2Pen
      )
    ),
    2
  );
  const qsarHia = round(
    sigmoid(
      3.2 +
        (isMacrocycle ? 0.5 : 0) -
        (bro5Mode ? 0.015 : 0.025) * Math.max(0, tpsa - (bro5Mode ? 155 : 95)) -
        0.45 * Math.max(0, clogp - (bro5Mode ? 6.0 : 5.2)) -
        0.35 * Math.max(0, hbd - (bro5Mode ? 5 : 4)) -
        chargeHiaPen
    ),
    3
  );
  const qsarBioav = round(
    sigmoid(
      2.0 +
        (isMacrocycle ? 0.35 : 0) -
        (bro5Mode ? 0.012 : 0.018) * Math.max(0, tpsa - (bro5Mode ? 165 : 110)) -
        (bro5Mode ? 0.16 : 0.3) * Math.max(0, rotb - (bro5Mode ? 12 : 8)) -
        0.42 * Math.max(0, -consensusLogS - (bro5Mode ? 5.2 : 4.5)) -
        0.38 * Math.max(0, clogp - (bro5Mode ? 5.5 : 4.5)) -
        (bro5Mode ? 0.28 * Math.max(0, hbd - 4) : 0) -
        chargeBioavPen
    ),
    3
  );
  const qsarPgp = round(
    sigmoid(-2.2 + 0.28 * (noCount - (bro5Mode ? 8 : 5)) + 0.005 * (mw - (bro5Mode ? 620 : 380)) + 0.35 * hbd - (isMacrocycle ? 0.35 * nMeRatio : 0)),
    3
  );
  const qsarBbb = round(sigmoid(2.6 - 0.055 * Math.max(0, tpsa - 60) - 0.55 * Math.max(0, hbd - 1) - 0.007 * Math.max(0, mw - 380) - 0.7 * Math.max(0, -logd74) - 0.4 * qsarPgp), 3);
  const qsarPpb = round(100 * sigmoid(0.2 + 0.85 * (clogp - 1.5) + 0.35 * aromaticRings + (netCharge < 0 ? 0.9 : 0)), 1);

  const nSoft = alerts.filter((a) => a.catalog === 'METABOLIC_SOFT_SPOT').length;
  const qsarCyp3a4 = round(sigmoid(-2.4 + 0.55 * (clogp - 2.2) + 0.003 * Math.max(0, mw - 320) + 0.28 * aromaticRings), 3);
  const qsarCyp2d6 = round(sigmoid(-2.5 + 0.5 * (clogp - 2.0) + (hasBasicAmine ? 1.55 : 0) + 0.2 * aromaticRings), 3);
  const qsarCyp2c9 = round(sigmoid(-2.4 + 0.5 * (clogp - 2.2) + (netCharge < 0 ? 0.9 : 0) + 0.25 * aromaticRings), 3);
  const qsarCyp2c19 = round(sigmoid(-2.3 + 0.52 * (clogp - 2.1) + 0.28 * aromaticRings - 0.012 * Math.max(0, tpsa - 60)), 3);
  const qsarCyp1a2 = round(sigmoid(-2.2 + 0.45 * (clogp - 1.8) + 0.48 * Math.max(0, aromaticRings - 1) - 1.2 * fsp3 - 0.004 * Math.max(0, mw - 320)), 3);

  const qsarClHep = round(Math.max(3, Math.min(140, 12 + 7.5 * Math.max(0, clogp - 1.5) + 8.5 * nSoft + 3.5 * Math.max(0, aromaticRings - 1))), 1);
  const qsarHalfLife = round(Math.max(0.5, Math.min(24, 14 / (1 + qsarClHep / 28))), 1);

  const qsarHerg = round(sigmoid(-3.0 + 0.72 * (clogp - 2.3) + (hasBasicAmine ? 1.85 : 0) - 0.015 * Math.max(0, tpsa - 50) + 0.32 * Math.max(0, aromaticRings - 1)), 3);
  const osirisMutBoost = osirisTox.mutagenic === 'high' ? 2.2 : osirisTox.mutagenic === 'low' ? 1.0 : 0;
  const hasAnilineOrNitro = alerts.some((a) => a.name.includes('Aniline') || a.name.includes('Nitro'));
  const hasPains = alerts.some((a) => a.catalog === 'PAINS');
  const hasBrenk = alerts.some((a) => a.catalog === 'BRENK');
  const qsarAmes = round(
    sigmoid(-2.6 + (hasAnilineOrNitro ? 2.1 : 0) + osirisMutBoost + (hasPains ? 1.0 : 0) + (hasBrenk ? 0.6 : 0)),
    3
  );
  const qsarDili = round(sigmoid(-1.8 + 0.4 * Math.max(0, clogp - 2.5) + 0.0025 * Math.max(0, mw - 350) + (hasBrenk ? 0.9 : 0) + (osirisTox.tumorigenic === 'high' ? 0.8 : 0)), 3);
  const qsarClintox = round(sigmoid(-2.8 + (hasPains ? 0.9 : 0) + (hasBrenk ? 0.75 : 0) + (osirisTox.tumorigenic === 'high' ? 1.1 : 0) + (osirisTox.reproductive === 'high' ? 0.7 : 0)), 3);

  const pickVal = (key: string, fallback: number, digits: number): number => {
    const p = mlPred?.endpoints[key];
    return p ? round(p.value, digits) : fallback;
  };
  const mlMetaFields = (key: string, digits: number): Partial<ADMEEndpointResult> => {
    const p = mlPred?.endpoints[key];
    if (!p) return { isMl: false };
    const tMeta = getOnnxTaskMeta(key);
    let testMetricLabel: string | undefined;
    if (tMeta?.metrics) {
      if (typeof tMeta.metrics.auroc === 'number') {
        testMetricLabel = `TDC Test AUROC ${tMeta.metrics.auroc.toFixed(3)}`;
      } else if (typeof tMeta.metrics.spearman === 'number') {
        testMetricLabel = `TDC Test ρ ${tMeta.metrics.spearman.toFixed(3)}`;
      }
    }
    const conf: 'high' | 'medium' | 'low' =
      isOodBro5 && p.confidence === 'high' ? 'medium' : p.confidence;
    return {
      isMl: true,
      uncertainty: round(p.std, digits),
      confidence: conf,
      oodNote: isOodBro5 ? 'bRo5 외삽 구간 (MW > 720 Da)' : undefined,
      tdcTask: tMeta?.tdcTask,
      testMetricLabel,
    };
  };

  const effectiveLogS = pickVal('solubility_logs', consensusLogS, 2);
  const caco2 = pickVal('caco2', qsarCaco2, 2);
  const hia = pickVal('hia', qsarHia, 3);
  const bioav = pickVal('bioavailability', qsarBioav, 3);
  const pgp = pickVal('pgp_substrate', qsarPgp, 3);
  const bbb = pickVal('bbb', qsarBbb, 3);
  const ppb = pickVal('ppb', qsarPpb, 1);
  const cyp3a4 = pickVal('cyp3a4_inh', qsarCyp3a4, 3);
  const cyp2d6 = pickVal('cyp2d6_inh', qsarCyp2d6, 3);
  const cyp2c9 = pickVal('cyp2c9_inh', qsarCyp2c9, 3);
  const cyp2c19 = pickVal('cyp2c19_inh', qsarCyp2c19, 3);
  const cyp1a2 = pickVal('cyp1a2_inh', qsarCyp1a2, 3);
  const clHep = pickVal('clearance_hep', qsarClHep, 1);
  const halfLife = pickVal('half_life', qsarHalfLife, 1);
  const herg = pickVal('herg', qsarHerg, 3);
  const ames = pickVal('ames', qsarAmes, 3);
  const dili = pickVal('dili', qsarDili, 3);
  const clintox = pickVal('clintox', qsarClintox, 3);

  const src = isMl ? 'ONNX ML (TDC)' : bro5Mode ? 'OCL-OSIRIS + bRo5 QSAR' : 'OCL-OSIRIS + QSAR';
  const logsIdealPass = tpp === 'high_solubility' ? -3.0 : bro5Mode ? -4.8 : -4.0;
  const logsIdealWarn = tpp === 'high_solubility' ? -4.5 : bro5Mode ? -6.2 : -5.5;
  const caco2Pass = bro5Mode ? -5.5 : -5.15;
  const caco2Warn = bro5Mode ? -6.0 : -5.6;

  const endpoints: Record<string, ADMEEndpointResult> = {
    solubility_logs: {
      key: 'solubility_logs', category: 'Absorption', label: isMl ? '수용해도 (LogS · AqSolDB ML)' : '수용해도 (LogS, OSIRIS+ESOL)', value: effectiveLogS, unit: 'log mol/L',
      isProbability: false, direction: 'higher_better', status: statusHigherBetter(effectiveLogS, logsIdealPass, logsIdealWarn), idealRange: `> ${logsIdealPass.toFixed(1)}`, source: src,
      ...mlMetaFields('solubility_logs', 2),
    },
    caco2: {
      key: 'caco2', category: 'Absorption', label: isMl ? 'Caco-2 막 투과도 (log Papp)' : bro5Mode ? '수동 막 투과도 (bRo5 Caco-2 추정)' : 'Caco-2 막 투과도 (log Papp)', value: caco2, unit: 'log cm/s',
      isProbability: false, direction: 'higher_better', status: statusHigherBetter(caco2, caco2Pass, caco2Warn), idealRange: `> ${caco2Pass.toFixed(2)}`, source: src,
      ...mlMetaFields('caco2', 2),
    },
    hia: {
      key: 'hia', category: 'Absorption', label: '장 흡수 확률 (HIA)', value: hia, unit: 'prob',
      isProbability: true, direction: 'higher_better', status: statusHigherBetter(hia, bro5Mode ? 0.55 : 0.7, bro5Mode ? 0.35 : 0.45), idealRange: bro5Mode ? '≥ 0.55' : '≥ 0.70', source: src,
      ...mlMetaFields('hia', 2),
    },
    bioavailability: {
      key: 'bioavailability', category: 'Absorption', label: '경구 생체이용률 (F20%)', value: bioav, unit: 'prob',
      isProbability: true, direction: 'higher_better', status: statusHigherBetter(bioav, bro5Mode ? 0.45 : 0.6, bro5Mode ? 0.28 : 0.4), idealRange: bro5Mode ? '≥ 0.45 (bRo5)' : '≥ 0.60', source: src,
      ...mlMetaFields('bioavailability', 2),
    },
    pgp_substrate: {
      key: 'pgp_substrate', category: 'Absorption', label: 'P-gp 배출 기질 위험', value: pgp, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(pgp, bro5Mode ? 0.55 : 0.4, bro5Mode ? 0.78 : 0.65), idealRange: bro5Mode ? '≤ 0.55' : '≤ 0.40', source: src,
      ...mlMetaFields('pgp_substrate', 2),
    },
    bbb: {
      key: 'bbb', category: 'Distribution', label: '뇌혈관장벽 투과도 (BBB)', value: bbb, unit: 'prob',
      isProbability: true, direction: 'higher_better', status: bro5Mode ? 'pass' : statusHigherBetter(bbb, 0.6, 0.35), idealRange: tpp === 'cns' ? 'CNS: ≥ 0.60' : '참고용', source: src,
      ...mlMetaFields('bbb', 2),
    },
    ppb: {
      key: 'ppb', category: 'Distribution', label: '혈장단백결합률 (PPB)', value: ppb, unit: '%',
      isProbability: false, direction: 'lower_better', status: statusLowerBetter(ppb, bro5Mode ? 94 : 85, bro5Mode ? 98.5 : 95), idealRange: bro5Mode ? '< 95%' : '< 90%', source: src,
      ...mlMetaFields('ppb', 1),
    },
    cyp3a4_inh: {
      key: 'cyp3a4_inh', category: 'Metabolism', label: 'CYP3A4 저해 위험', value: cyp3a4, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp3a4, bro5Mode ? 0.45 : 0.35, bro5Mode ? 0.7 : 0.6), idealRange: bro5Mode ? '≤ 0.45' : '≤ 0.35', source: src,
      ...mlMetaFields('cyp3a4_inh', 2),
    },
    cyp2d6_inh: {
      key: 'cyp2d6_inh', category: 'Metabolism', label: 'CYP2D6 저해 위험', value: cyp2d6, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp2d6, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
      ...mlMetaFields('cyp2d6_inh', 2),
    },
    cyp2c9_inh: {
      key: 'cyp2c9_inh', category: 'Metabolism', label: 'CYP2C9 저해 위험', value: cyp2c9, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp2c9, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
      ...mlMetaFields('cyp2c9_inh', 2),
    },
    cyp2c19_inh: {
      key: 'cyp2c19_inh', category: 'Metabolism', label: 'CYP2C19 저해 위험', value: cyp2c19, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp2c19, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
      ...mlMetaFields('cyp2c19_inh', 2),
    },
    cyp1a2_inh: {
      key: 'cyp1a2_inh', category: 'Metabolism', label: 'CYP1A2 저해 위험', value: cyp1a2, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp1a2, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
      ...mlMetaFields('cyp1a2_inh', 2),
    },
    clearance_hep: {
      key: 'clearance_hep', category: 'Excretion', label: '간세포 청소율 (CL_hep)', value: clHep, unit: isMl ? 'µL/min/10⁶' : 'mL/min/kg',
      isProbability: false, direction: 'lower_better', status: statusLowerBetter(clHep, bro5Mode ? 40 : 30, bro5Mode ? 70 : 60), idealRange: bro5Mode ? '≤ 40' : '≤ 30', source: src,
      ...mlMetaFields('clearance_hep', 1),
    },
    half_life: {
      key: 'half_life', category: 'Excretion', label: '반감기 예측 (t1/2)', value: halfLife, unit: 'hr',
      isProbability: false, direction: 'higher_better', status: statusHigherBetter(halfLife, 4.0, 2.0), idealRange: '≥ 4.0 hr', source: src,
      ...mlMetaFields('half_life', 1),
    },
    herg: {
      key: 'herg', category: 'Toxicity', label: 'hERG 심장독성 위험', value: herg, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(herg, 0.3, 0.55), idealRange: '≤ 0.30', source: src,
      ...mlMetaFields('herg', 2),
    },
    ames: {
      key: 'ames', category: 'Toxicity', label: isMl ? 'AMES 변이원성 위험 (TDC ML)' : 'AMES / OSIRIS 변이원성 위험', value: ames, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(ames, 0.3, 0.55), idealRange: '≤ 0.30', source: isMl ? src : 'OSIRIS ToxicityPredictor',
      ...mlMetaFields('ames', 2),
    },
    dili: {
      key: 'dili', category: 'Toxicity', label: 'DILI 간독성 위험', value: dili, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(dili, bro5Mode ? 0.45 : 0.35, bro5Mode ? 0.7 : 0.6), idealRange: bro5Mode ? '≤ 0.45' : '≤ 0.35', source: src,
      ...mlMetaFields('dili', 2),
    },
    clintox: {
      key: 'clintox', category: 'Toxicity', label: 'ClinTox 임상 독성 위험', value: clintox, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(clintox, 0.25, 0.5), idealRange: '≤ 0.25', source: src,
      ...mlMetaFields('clintox', 2),
    },
  };

  // Bottleneck Diagnostics (Modality-Aware!)
  const issues: DiagnosticIssue[] = [];
  const clogpLim =
    tpp === 'cns'
      ? 3.5
      : tpp === 'high_solubility'
      ? 3.0
      : tpp === 'protac' || tpp === 'linear_peptide'
      ? 5.5
      : tpp === 'bro5_general' || tpp === 'cyclic_peptide'
      ? 6.0
      : tpp === 'macrocycle'
      ? 6.5
      : 4.2;

  if (clogp > clogpLim) {
    issues.push({
      bottleneckKey: 'lipophilicity',
      severity: clogp > clogpLim + 0.9 ? 'fail' : 'warn',
      title: `지용성 과다 (cLogP = ${clogp.toFixed(2)}, 기준 ≤ ${clogpLim})`,
      detail: `선택한 모달리티(${modalityRuleName}) 권장 지용성 상한을 초과해 난용성·CYP3A4 저해·비특이 결합 위험이 큽니다.`,
      recommendation: '페닐→피리딘/피리다진 N-스캔, Cl→SO2Me/CN 또는 링커/측쇄에 모르폴린·옥세탄·피페라진 극성기 도입을 권장합니다.',
      atomIndices: [],
    });
  }

  const hasOhHandle =
    findSmartsMatches(mol, '[CX4][OX2H1]').length > 0 || findSmartsMatches(mol, '[c][OX2H1]').length > 0;
  const hasCoohHandle = findSmartsMatches(mol, '[CX3](=O)[OX2H1]').length > 0;
  const phosphorylMatches = findSmartsMatches(mol, '[PX4](=O)([OX2H1])[OX2H1]');
  const hasPhosphorylHandle = phosphorylMatches.length > 0;
  const phosphorylAtoms = Array.from(new Set(phosphorylMatches.flat())).sort((a, b) => a - b);
  const amidineMatches = findSmartsMatches(mol, '[CX3](=[NH1])[NH2]');
  const hasAmidineHandle = amidineMatches.length > 0;
  const amidineAtoms = Array.from(new Set(amidineMatches.flat())).sort((a, b) => a - b);
  const hydroxamateMatches = findSmartsMatches(mol, 'C(=O)[NH1][OX2H1]');
  const hasHydroxamateHandle = hydroxamateMatches.length > 0;

  const logsLim = tpp === 'high_solubility' ? -3.0 : bro5Mode ? -5.0 : -4.0;
  if (effectiveLogS < logsLim) {
    const prodrugSolHint =
      !hasPhosphorylHandle && effectiveLogS < -4.2 && hasOhHandle
        ? ' 또는 극심한 난용성 해소용으로 -OH 부위의 헤미석시네이트·인산 에스터(-OPO3H2) 프로드럭 전환을 검토하세요.'
        : '';
    issues.push({
      bottleneckKey: 'solubility',
      severity: effectiveLogS < logsLim - 1.2 ? 'fail' : 'warn',
      title: `수용해도 부족 (LogS = ${effectiveLogS.toFixed(2)}, 기준 ≥ ${logsLim})`,
      detail: `예측 수용해도가 기준(${logsLim}) 미만이며 방향족 고리(${aromaticRings}개)·낮은 Fsp3(${fsp3})가 용해도를 저하시킵니다.`,
      recommendation: `메틸설폰(-SO2Me), 옥세탄, 모르폴린, 피페라진/스피로 등 3D 가용화 바이오아이소스터를 도입하세요.${prodrugSolHint}`,
      atomIndices: [],
    });
  }

  // bRo5-specific Flexibility / Linker / Backbone Rigidification bottleneck
  if (tpp === 'protac' && (rotb > 13 || abbvieMps > 14)) {
    issues.push({
      bottleneckKey: 'flexibility',
      severity: rotb > 16 || abbvieMps > 18 ? 'fail' : 'warn',
      title: `PROTAC 링커 과유연성 (RotB = ${rotb}, AbbVie MPS = ${abbvieMps})`,
      detail: `경구 PROTAC 권장 기준(RotB ≤ 14, AbbVie MPS ≤ 14)을 초과합니다. 유연한 PEG/알킬 사슬은 엔트로피 손실로 세포·경구 투과도를 급격히 떨어뜨립니다.`,
      recommendation: '유연한 PEG/알킬 링커 영역을 선택해 피페라진·피페리딘·2,6-디아자스피로[3.3]헵탄·알카인(-C≡C-) 강직 링커로 치환하세요.',
      atomIndices: [],
    });
  } else if (tpp === 'bro5_general' && (rotb > 18 || abbvieMps > 15)) {
    issues.push({
      bottleneckKey: 'flexibility',
      severity: rotb > 22 || abbvieMps > 19 ? 'fail' : 'warn',
      title: `일반 중분자 유연성·복잡도 과다 (RotB = ${rotb}, AbbVie MPS = ${abbvieMps})`,
      detail: `Kihlberg/Doak 일반 bRo5 경구 권장 기준(RotB ≤ 18, AbbVie MPS ≤ 15)을 초과해 장 흡수 및 생체이용률 저하 위험이 높습니다.`,
      recommendation: '유연한 사슬·스페이서를 고리형 링커(피페리딘·피페라진·아제티딘)로 강직화하거나 방향족 고리 수를 줄여 Fsp3를 높이세요.',
      atomIndices: [],
    });
  } else if (tpp === 'linear_peptide' && rotb > 16) {
    issues.push({
      bottleneckKey: 'flexibility',
      severity: rotb > 20 ? 'fail' : 'warn',
      title: `선형 펩타이드 백본 유연성 과다 (RotB = ${rotb}, 권장 ≤ 16~18)`,
      detail: '회전 결합이 많은 비고리 선형 펩타이드는 큰 엔트로피 손실과 단백분해효소(Peptidase) 인식 증가로 경구 흡수·반감기가 급격히 떨어집니다.',
      recommendation: '프롤린/피페콜산/아제티딘 등 고리형 잔기 도입, α-메틸 아미노산 치환, 또는 말단/측쇄 고리화(Cyclization)를 검토하세요.',
      atomIndices: [],
    });
  } else if (tpp === 'macrocycle' && (rotb > 16 || abbvieMps > 15)) {
    issues.push({
      bottleneckKey: 'flexibility',
      severity: rotb > 20 || abbvieMps > 19 ? 'fail' : 'warn',
      title: `매크로사이클 유연성 과다 (RotB = ${rotb}, AbbVie MPS = ${abbvieMps})`,
      detail: `Doak bRo5 기준(RotB ≤ 18, AbbVie MPS ≤ 15)을 초과해 막 투과도·경구 생체이용률 저하 위험이 높습니다.`,
      recommendation: '측쇄/링커를 강직화하거나 방향족 고리 수·회전 결합 수를 줄이세요.',
      atomIndices: [],
    });
  } else if (tpp === 'cyclic_peptide' && !isMacrocycle) {
    issues.push({
      bottleneckKey: 'flexibility',
      severity: 'fail',
      title: `비고리형 구조 (매크로사이클 고리 미탐지, 최대 고리 ${largestRingSize}원)`,
      detail: '고리형 펩타이드 기준(≥12원 매크로사이클)을 충족하지 않아 수동 막 투과도와 단백질 분해효소 안정성이 매우 낮습니다.',
      recommendation: '말단 간 헤드-투-테일(Head-to-Tail) 또는 측쇄 고리화(Macrocyclization)를 검토하거나 선형 펩타이드 기준으로 평가하세요.',
      atomIndices: [],
    });
  }

  // bRo5-specific HBD Masking / Amide N-Methylation bottleneck
  if (tpp === 'cyclic_peptide' && (exposedAmideNH >= 3 || hbd > 5)) {
    issues.push({
      bottleneckKey: 'hbd_masking',
      severity: exposedAmideNH >= 4 || hbd > 6 ? 'fail' : 'warn',
      title: `노출 아마이드 NH / HBD 과다 (노출 NH = ${exposedAmideNH}개, HBD = ${hbd}, N-Me 비율 ${Math.round(nMeRatio * 100)}%)`,
      detail: '고리형 펩타이드의 수동 세포 투과를 가로막는 가장 큰 원인은 용매에 노출된 아마이드 NH 탈수화 에너지입니다.',
      recommendation: '노출 아마이드 NH를 N-메틸화(NH→N-Me)하거나 뎁시펩타이드(에스터) 치환, 페놀/세린 OH→OMe 마스킹을 적용하세요.',
      atomIndices: exposedAmideNAtoms,
    });
  } else if (tpp === 'linear_peptide' && (exposedAmideNH >= 4 || hbd > 6)) {
    issues.push({
      bottleneckKey: 'hbd_masking',
      severity: exposedAmideNH >= 5 || hbd > 7 ? 'fail' : 'warn',
      title: `선형 펩타이드 노출 NH / 단백분해 취약 (노출 NH = ${exposedAmideNH}개, HBD = ${hbd}, N-Me ${Math.round(nMeRatio * 100)}%)`,
      detail: '비보호 백본 아마이드 NH가 많으면 소화관·혈장 내 펩티다아제 분해 및 높은 탈수화 장벽으로 세포/경구 투과도가 크게 낮아집니다.',
      recommendation: '핵심 아마이드 부위 N-메틸화(NH→N-Me), 펩토이드 치환, 에스터(뎁시펩타이드) 전환 또는 페놀/알코올 OH 마스킹을 적용하세요.',
      atomIndices: exposedAmideNAtoms,
    });
  } else if (tpp === 'protac' && hbd > 4) {
    issues.push({
      bottleneckKey: 'hbd_masking',
      severity: hbd > 5 ? 'fail' : 'warn',
      title: `PROTAC HBD 과다 (HBD = ${hbd}, 경구 권장 ≤ 4~5)`,
      detail: '경구 PROTAC에서 HBD > 4~5는 P-gp 배출과 장 투과도 급감의 핵심 원인입니다.',
      recommendation: '링커 부착부 NH → N-Me / 피페라진 3차 아민 / 에테르(-O-) 전환 또는 아마이드 N-메틸화로 HBD를 1~2개 줄이세요.',
      atomIndices: exposedAmideNAtoms,
    });
  } else if (tpp === 'bro5_general' && hbd > 5) {
    issues.push({
      bottleneckKey: 'hbd_masking',
      severity: hbd > 6 ? 'fail' : 'warn',
      title: `중분자 HBD 과다 (HBD = ${hbd}, bRo5 경구 권장 ≤ 5~6)`,
      detail: 'bRo5 중분자에서는 HBD가 6개를 넘으면 막 투과도와 P-gp 배출 저항성이 급격히 악화됩니다.',
      recommendation: '아마이드 NH→N-Me, 페놀/알코올 OH→OMe/F 마스킹 또는 분자내 수소결합(IMHB) 형성을 유도하세요.',
      atomIndices: exposedAmideNAtoms,
    });
  }

  const tpsaLim =
    tpp === 'cns'
      ? 90
      : tpp === 'protac' || tpp === 'bro5_general' || tpp === 'macrocycle'
      ? 200
      : tpp === 'linear_peptide'
      ? 240
      : tpp === 'cyclic_peptide'
      ? 250
      : 130;

  if (hasPhosphorylHandle) {
    issues.push({
      bottleneckKey: 'permeability',
      severity: 'fail',
      title: `인산/포스포네이트기(-PO3H2) 이가음이온 전하 (pH ${ph} 순전하 ${netCharge}) → 프로드럭 전환 권장`,
      detail:
        '비차폐 인산/포스포네이트기(-P(=O)(OH)2)는 생리적 pH에서 이가음이온(−2)으로 존재해 수동 세포막·장 투과도와 경구 생체이용률이 극도로 낮습니다.',
      recommendation:
        '인산기를 Bis-POC(TDF형), ProTide 아릴 포스포르아미데이트(TAF형), Bis-POM(Adefovir dipivoxil형), Bis-SATE 또는 간 표적 HepDirect 환형 프로드럭으로 마스킹하세요.',
      atomIndices: phosphorylAtoms,
    });
  } else if (hasAmidineHandle) {
    issues.push({
      bottleneckKey: 'permeability',
      severity: 'fail',
      title: `강염기성 아미딘(-C(=NH)NH2) 영구 양이온 (pKa ~12) → 프로드럭 마스킹 권장`,
      detail:
        '아미딘은 장내 pH에서 완전히 양이온화(+1)되어 수동 경구 흡수가 극도로 제한됩니다.',
      recommendation:
        '아미딘을 아미독심(-C(=NOH)NH2 · Ximelagatran형, pKa 12→5) 또는 에톡시카보닐 카바메이트(Dabigatran형) 프로드럭으로 전환하세요.',
      atomIndices: amidineAtoms,
    });
  } else if (tpsa > tpsaLim || caco2 < (bro5Mode ? -5.8 : -5.3) || hasHydroxamateHandle) {
    const prodrugPermHint = hasHydroxamateHandle
      ? ' 하이드록삼산(-CONHOH)을 O-아실 하이드록사메이트 프로드럭으로 마스킹해 Phase II 포합과 가수분해를 억제하세요.'
      : hasCoohHandle
      ? ' 카복실산(-COOH)을 에틸/이소프로필/POM/메독소밀 에스터 프로드럭으로 마스킹하면 장 흡수율을 크게 높일 수 있습니다.'
      : hasOhHandle
      ? ' -OH 부위를 L-발린(PEPT1)·이소부티릴 에스터 프로드럭으로 마스킹하는 전략도 유리합니다.'
      : '';
    issues.push({
      bottleneckKey: 'permeability',
      severity: tpsa > tpsaLim + 25 || caco2 < (bro5Mode ? -6.2 : -5.7) ? 'fail' : 'warn',
      title: `막 투과도 저하 위험 (TPSA = ${tpsa.toFixed(1)} Å², 기준 ≤ ${tpsaLim}, HBD = ${hbd})`,
      detail: bro5Mode
        ? `${modalityRuleName} 권장 TPSA(${tpsaLim} Å²) 초과 또는 과다한 HBD로 수동 막 투과도가 제한됩니다.`
        : '높은 극성 표면적(TPSA) 또는 과도한 HBD로 수동 막 투과도가 감소할 수 있습니다.',
      recommendation: `${
        bro5Mode
          ? '아마이드 N-메틸화(NH→N-Me), 불필요한 카보닐/에테르 산소 축소, OH→OMe/F 마스킹을 권장합니다.'
          : '카복실산→테트라졸/아마이드 치환, OH→OMe/F 또는 NH→N-Me 마스킹을 권장합니다.'
      }${prodrugPermHint}`,
      atomIndices: exposedAmideNAtoms,
    });
  }

  if (tpp === 'cns' && bbb < 0.65) {
    issues.push({
      bottleneckKey: 'bbb',
      severity: bbb < 0.45 ? 'fail' : 'warn',
      title: `BBB 뇌 투과도 부족 (확률 ${bbb.toFixed(2)}, CNS MPO ${cnsMpoScore.toFixed(1)}/6)`,
      detail: 'CNS 약물 기준(TPSA < 75~90, HBD ≤ 2, 낮은 P-gp 배출)에 미달합니다.',
      recommendation: '카복실산 중화, HBD 제거(OH→F/OMe), 분자량 경량화를 권장합니다.',
      atomIndices: [],
    });
  }

  if (cyp3a4 >= (bro5Mode ? 0.55 : 0.45) || cyp2d6 >= 0.45 || clHep >= (bro5Mode ? 50 : 40) || softSpotAtoms.size >= 2) {
    issues.push({
      bottleneckKey: 'metabolism',
      severity: Math.max(cyp3a4, cyp2d6) >= (bro5Mode ? 0.72 : 0.65) || clHep >= 65 ? 'fail' : 'warn',
      title: `대사 불안정 / CYP 저해 위험 (CYP3A4=${cyp3a4.toFixed(2)}, CYP2D6=${cyp2d6.toFixed(2)})`,
      detail: 'CYP 산화 취약 부위(벤질/O-Me/N-Me/티오펜) 또는 높은 지용성으로 대사 청소율이 높을 수 있습니다.',
      recommendation: '취약 부위 불소화(F/CF3), O-Me→OCHF2/옥세탄옥시, 벤질 CH2→CF2/O 치환을 권장합니다.',
      atomIndices: Array.from(softSpotAtoms),
    });
  }

  if (herg >= 0.38) {
    issues.push({
      bottleneckKey: 'herg',
      severity: herg >= 0.58 ? 'fail' : 'warn',
      title: `hERG 심장독성 위험 (확률 ${herg.toFixed(2)})`,
      detail: `생리적 pH ${ph} 순전하(${netCharge >= 0 ? '+' : ''}${netCharge}) 및 염기성 아민·지용성 조합이 hERG 결합 위험을 높입니다.`,
      recommendation: 'N-Me 피페라진→모르폴린/티오모르폴린 설폰/락탐/아마이드 치환으로 pKa를 낮추세요.',
      atomIndices: Array.from(hergAtoms),
    });
  }

  if (nStructuralAlerts > 0 || ames >= 0.45 || osirisTox.mutagenic !== 'none') {
    const names = alerts
      .filter((a) => a.catalog === 'PAINS' || a.catalog === 'BRENK' || a.catalog === 'OSIRIS_TOX')
      .map((a) => a.name)
      .slice(0, 3)
      .join(', ');
    issues.push({
      bottleneckKey: 'alerts',
      severity: hasPains || ames >= 0.6 || osirisTox.mutagenic === 'high' ? 'fail' : 'warn',
      title: `구조 경고 / 독성 리스크 (${names || 'AMES 주의'})`,
      detail: 'PAINS/Brenk 반응성 작용기 또는 OSIRIS 변이원성/발암성 프래그먼트가 탐지되었습니다.',
      recommendation: '니트로→시아노/CF3/설폰, 아닐린→아세트아마이드/2-아미노피리딘으로 치환하세요.',
      atomIndices: Array.from(painsBrenkAtoms),
    });
  }

  issues.sort((a, b) => (a.severity === 'fail' ? 0 : 1) - (b.severity === 'fail' ? 0 : 1));

  // Composite MPO (0-100) + 6-Axis Radar (Modality-Calibrated!)
  let absScore: number;
  let distScore: number;
  let metScore: number;
  let toxScore: number;
  let physchemScore: number;
  let saAxis: number;

  const alertPen = Math.max(0, 1 - 0.4 * (hasPains ? 1 : 0) - 0.15 * (hasBrenk ? 1 : 0));
  const auxCypMax = Math.max(cyp2c9, cyp2c19, cyp1a2);
  metScore =
    100 *
    (0.32 * rampDown(cyp3a4, bro5Mode ? 0.35 : 0.25, 0.85) +
      0.22 * rampDown(cyp2d6, 0.25, 0.8) +
      0.11 * rampDown(auxCypMax, 0.35, 0.85) +
      0.35 * rampDown(clHep, bro5Mode ? 28 : 20, 90));
  toxScore =
    100 *
    (0.36 * rampDown(herg, 0.2, 0.75) +
      0.22 * rampDown(ames, 0.2, 0.7) +
      0.18 * rampDown(dili, bro5Mode ? 0.3 : 0.25, 0.8) +
      0.1 * rampDown(clintox, 0.15, 0.65) +
      0.14 * alertPen);

  if (tpp === 'bro5_general') {
    absScore =
      100 *
      (0.28 * rampUp(effectiveLogS, -6.8, -3.8) +
        0.27 * rampUp(caco2, -6.3, -5.0) +
        0.15 * rampUp(bioav, 0.2, 0.7) +
        0.15 * rampDown(pgp, 0.35, 0.85) +
        0.15 * rampDown(hbd, 3, 7));
    distScore = 100 * (0.45 * rampDown(ppb, 85, 99.5) + 0.55 * trapezoid(logd74, -1.0, 1.0, 4.8, 6.8));
    physchemScore = 100 * (generalBro5Score / 6.0);
    saAxis = 100 * rampDown(saScore, 3.4, 8.0);
  } else if (tpp === 'linear_peptide') {
    absScore =
      100 *
      (0.22 * rampUp(effectiveLogS, -6.0, -3.0) +
        0.28 * rampUp(caco2, -6.6, -5.2) +
        0.22 * rampDown(exposedAmideNH, 2, 7) +
        0.14 * rampDown(pgp, 0.35, 0.88) +
        0.14 * rampUp(nMeRatio, 0.1, 0.5));
    distScore = 100 * (0.45 * rampDown(ppb, 82, 99.0) + 0.55 * trapezoid(logd74, -1.5, 0.5, 4.2, 6.2));
    physchemScore = 100 * (linearPeptideScore / 6.0);
    saAxis = 100 * rampDown(saScore, 3.6, 8.2);
  } else if (tpp === 'protac') {
    absScore =
      100 *
      (0.28 * rampUp(effectiveLogS, -7.2, -4.2) +
        0.25 * rampUp(caco2, -6.4, -5.2) +
        0.15 * rampUp(bioav, 0.15, 0.65) +
        0.17 * rampDown(pgp, 0.35, 0.88) +
        0.15 * rampDown(hbd, 3, 6));
    distScore = 100 * (0.45 * rampDown(ppb, 88, 99.5) + 0.55 * trapezoid(logd74, 0.0, 2.0, 4.8, 6.8));
    physchemScore = 100 * (protacMpoScore / 6.0);
    saAxis = 100 * rampDown(saScore, 3.8, 8.2);
  } else if (tpp === 'cyclic_peptide') {
    absScore =
      100 *
      (0.22 * rampUp(effectiveLogS, -6.5, -3.5) +
        0.3 * rampUp(caco2, -6.4, -5.1) +
        0.18 * rampDown(exposedAmideNH, 2, 6) +
        0.15 * rampDown(pgp, 0.35, 0.88) +
        0.15 * rampUp(nMeRatio, 0.1, 0.55));
    distScore = 100 * (0.45 * rampDown(ppb, 85, 99.5) + 0.55 * trapezoid(logd74, -1.0, 1.0, 4.8, 6.8));
    physchemScore = 100 * (cyclicPeptideScore / 6.0);
    saAxis = 100 * rampDown(saScore, 4.2, 8.8);
  } else if (tpp === 'macrocycle') {
    absScore =
      100 *
      (0.28 * rampUp(effectiveLogS, -6.8, -4.0) +
        0.27 * rampUp(caco2, -6.3, -5.1) +
        0.15 * rampUp(bioav, 0.2, 0.7) +
        0.15 * rampDown(pgp, 0.35, 0.85) +
        0.15 * rampDown(hbd, 3, 7));
    distScore = 100 * (0.45 * rampDown(ppb, 85, 99.5) + 0.55 * trapezoid(logd74, -1.0, 1.0, 4.8, 7.0));
    physchemScore = 100 * (macrocycleScore / 6.0);
    saAxis = 100 * rampDown(saScore, 3.6, 8.2);
  } else {
    const logsGood = tpp === 'high_solubility' ? -2.5 : -3.5;
    const logsBad = tpp === 'high_solubility' ? -5.5 : -6.5;
    absScore = 100 * (0.35 * rampUp(effectiveLogS, logsBad, logsGood) + 0.25 * rampUp(caco2, -6.2, -4.9) + 0.15 * rampUp(hia, 0.3, 0.85) + 0.15 * rampUp(bioav, 0.25, 0.75) + 0.1 * rampDown(pgp, 0.3, 0.8));
    distScore =
      tpp === 'cns'
        ? 100 * (0.5 * rampUp(bbb, 0.25, 0.8) + 0.35 * rampUp(cnsMpoScore, 2.5, 5.0) + 0.15 * rampDown(ppb, 80, 99))
        : 100 * (0.5 * rampDown(ppb, 80, 99) + 0.5 * trapezoid(logd74, -2.0, 0.0, 3.0, 5.0));
    const clogpHi = tpp === 'cns' ? 3.2 : tpp === 'high_solubility' ? 2.8 : 3.8;
    physchemScore = 100 * (0.35 * trapezoid(clogp, -1.5, 0.5, clogpHi, clogpHi + 2.0) + 0.2 * rampDown(mw, tpp === 'cns' ? 380 : 460, 620) + 0.3 * rampUp(qed, 0.25, 0.8) + 0.15 * rampUp(fsp3, 0.1, 0.45));
    saAxis = 100 * rampDown(saScore, 2.2, 6.2);
  }

  const axisScores: Record<string, number> = {
    '흡수성 (Absorption)': round(absScore, 1),
    '분포 (Distribution)': round(distScore, 1),
    '대사 안정성 (Metabolism)': round(metScore, 1),
    '안전성 (Safety/Tox)': round(toxScore, 1),
    '물리화학 (PhysChem)': round(physchemScore, 1),
    '합성 용이성 (SA)': round(saAxis, 1),
  };

  const weights =
    tpp === 'cns'
      ? [0.18, 0.26, 0.18, 0.2, 0.12, 0.06]
      : tpp === 'high_solubility'
      ? [0.3, 0.1, 0.18, 0.2, 0.14, 0.08]
      : tpp === 'bro5_general'
      ? [0.26, 0.1, 0.18, 0.18, 0.22, 0.06]
      : tpp === 'linear_peptide'
      ? [0.28, 0.08, 0.16, 0.16, 0.26, 0.06]
      : tpp === 'protac'
      ? [0.26, 0.08, 0.18, 0.18, 0.24, 0.06]
      : tpp === 'cyclic_peptide'
      ? [0.28, 0.08, 0.16, 0.16, 0.26, 0.06]
      : tpp === 'macrocycle'
      ? [0.26, 0.09, 0.18, 0.18, 0.23, 0.06]
      : [0.24, 0.1, 0.22, 0.24, 0.13, 0.07];
  const mpoScore = round(Object.values(axisScores).reduce((s, v, i) => s + v * weights[i], 0), 1);

  return {
    name,
    smiles: canonicalSmiles,
    tpp,
    engineMode: isMl ? 'onnx-ml' : 'qsar',
    mlInferenceMs: mlPred?.inferenceMs,
    physchem,
    endpoints,
    issues,
    mpoScore,
    axisScores,
    liabilityAtoms: {
      pains_brenk: Array.from(painsBrenkAtoms).sort((a, b) => a - b),
      metabolic_soft_spot: Array.from(softSpotAtoms).sort((a, b) => a - b),
      herg_basic_center: Array.from(hergAtoms).sort((a, b) => a - b),
    },
  };
}

/**
 * Build a 2D V2000 MOLfile & atom highlight hex map for rendering ADME liabilities directly inside ChemSketch.
 */
export function buildHighlightedMolfile(
  report: ADMEReport,
  lockedAtoms: number[] = []
): { molfile: string; highlights: Record<number, string> } {
  const mol = OCL.Molecule.fromSmiles(report.smiles);
  mol.inventCoordinates();
  const molfile = mol.toMolfile();
  const hl: Record<number, string> = {};
  for (const idx of report.liabilityAtoms.metabolic_soft_spot) hl[idx] = '#ea580c';
  for (const idx of report.liabilityAtoms.herg_basic_center) hl[idx] = '#9333ea';
  for (const idx of report.liabilityAtoms.pains_brenk) hl[idx] = '#dc2626';
  for (const idx of lockedAtoms) hl[idx] = '#2563eb';
  return { molfile, highlights: hl };
}

/**
 * Render clean 2D SVG via OpenChemLib with optional colored atom highlights (for liabilities or MCS diff).
 */
export function renderMoleculeSvg(
  smiles: string,
  highlightAtoms: number[] = [],
  highlightColor = '#10b981',
  width = 320,
  height = 200
): string {
  try {
    const mol = OCL.Molecule.fromSmiles(smiles);
    if (mol.getAllAtoms() === 0) return '';
    mol.inventCoordinates();
    const hlSet = new Set(highlightAtoms);
    for (const idx of hlSet) {
      if (idx >= 0 && idx < mol.getAllAtoms()) {
        // Use OCL atom color codes: green/red/orange/magenta
        if (highlightColor === '#dc2626') mol.setAtomColor(idx, OCL.Molecule.cAtomColorRed);
        else if (highlightColor === '#9333ea') mol.setAtomColor(idx, OCL.Molecule.cAtomColorMagenta);
        else if (highlightColor === '#ea580c') mol.setAtomColor(idx, OCL.Molecule.cAtomColorOrange);
        else mol.setAtomColor(idx, OCL.Molecule.cAtomColorDarkGreen);
      }
    }
    return mol.toSVG(width, height, undefined, {
      autoCrop: true,
      autoCropMargin: 14,
      suppressChiralText: false,
      noStereoProblem: true,
    });
  } catch {
    return '';
  }
}

/**
 * Render 2D SVG with multi-color liability highlights (PAINS Red, hERG Magenta, CYP Soft Spot Orange).
 */
export function renderLiabilitySvg(report: ADMEReport, width = 420, height = 250): string {
  try {
    const { mol } = standardizeMolecule(report.smiles);
    if (mol.getAllAtoms() === 0) return '';
    mol.inventCoordinates();
    for (const idx of report.liabilityAtoms.metabolic_soft_spot) {
      if (idx < mol.getAllAtoms()) mol.setAtomColor(idx, OCL.Molecule.cAtomColorOrange);
    }
    for (const idx of report.liabilityAtoms.herg_basic_center) {
      if (idx < mol.getAllAtoms()) mol.setAtomColor(idx, OCL.Molecule.cAtomColorMagenta);
    }
    for (const idx of report.liabilityAtoms.pains_brenk) {
      if (idx < mol.getAllAtoms()) mol.setAtomColor(idx, OCL.Molecule.cAtomColorRed);
    }
    return mol.toSVG(width, height, undefined, {
      autoCrop: true,
      autoCropMargin: 16,
      noStereoProblem: true,
    });
  } catch {
    return '';
  }
}

const diffSvgCache = new Map<string, string>();

/**
 * Render Candidate 2D SVG with newly introduced / modified atoms highlighted in emerald green using OCL.MCS.
 */
export function renderDiffSvg(parentSmiles: string, candidateSmiles: string, width = 300, height = 185): string {
  const cacheKey = `${parentSmiles}|${candidateSmiles}|${width}x${height}`;
  const cached = diffSvgCache.get(cacheKey);
  if (cached !== undefined) return cached;

  try {
    const pMol = OCL.Molecule.fromSmiles(parentSmiles);
    const cMol = OCL.Molecule.fromSmiles(candidateSmiles);
    if (cMol.getAllAtoms() === 0) return '';
    cMol.inventCoordinates();

    try {
      const mcs = new OCL.MCS();
      mcs.set(cMol, pMol);
      const common = mcs.getMCS();
      if (common && common.getAllAtoms() > 0) {
        common.setFragment(true);
        const sss = new OCL.SSSearcher();
        sss.setMol(common, cMol);
        sss.findFragmentInMolecule();
        const match = sss.getMatchList()?.[0];
        if (match) {
          const matchedSet = new Set(match);
          for (let i = 0; i < cMol.getAllAtoms(); i++) {
            if (!matchedSet.has(i)) {
              cMol.setAtomColor(i, OCL.Molecule.cAtomColorDarkGreen);
            }
          }
        }
      }
    } catch {
      // Fallback to plain clean SVG
    }

    const svg = cMol.toSVG(width, height, undefined, {
      autoCrop: true,
      autoCropMargin: 14,
      noStereoProblem: true,
    });
    if (diffSvgCache.size > 200) diffSvgCache.clear();
    diffSvgCache.set(cacheKey, svg);
    return svg;
  } catch {
    return '';
  }
}

/**
 * Parse uploaded MOL / SDF / SMILES text into canonical SMILES and molecule name.
 */
export function parseMoleculeText(text: string, fallbackName = 'Uploaded Molecule'): { smiles: string; name: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('파일 내용이 비어 있습니다.');
  }

  // Detect MOL/SDF block
  if (trimmed.includes('V2000') || trimmed.includes('V3000') || trimmed.includes('M  END')) {
    const firstBlock = trimmed.split('$$$$')[0];
    const firstLine = firstBlock.split(/\r?\n/)[0]?.trim();
    const mol = OCL.Molecule.fromMolfile(firstBlock);
    if (mol.getAllAtoms() === 0) {
      throw new Error('MOL/SDF 구조를 파싱하지 못했습니다.');
    }
    const { canonicalSmiles } = standardizeMolecule(mol.toIsomericSmiles());
    const cleanName = firstLine && !firstLine.includes('V2000') ? firstLine : fallbackName.replace(/\.(mol|sdf|smi|txt)$/i, '');
    return { smiles: canonicalSmiles, name: cleanName || 'Uploaded Molecule' };
  }

  // Otherwise treat first non-empty, non-comment line as SMILES (+ optional whitespace-separated name)
  const line = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'));
  if (!line) {
    throw new Error('유효한 SMILES 문자열을 찾을 수 없습니다.');
  }
  const parts = line.split(/[\s,\t]+/).filter(Boolean);
  const { canonicalSmiles } = standardizeMolecule(parts[0]);
  const name = parts.slice(1).join(' ') || fallbackName.replace(/\.(mol|sdf|smi|txt)$/i, '') || 'Uploaded Molecule';
  return { smiles: canonicalSmiles, name };
}

