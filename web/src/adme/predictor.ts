import * as OCL from 'openchemlib';
import {
  ADMEEndpointResult,
  ADMEReport,
  DiagnosticIssue,
  PhysChemProperties,
  StructuralAlert,
  TargetProfilePreset,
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
  best.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const canonicalSmiles = best.toIsomericSmiles();
  const canonMol = OCL.Molecule.fromSmiles(canonicalSmiles);
  canonMol.ensureHelperArrays(OCL.Molecule.cHelperRings);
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

  // Acidic groups deprotonated at pH >= 5.5: carboxylic acids, tetrazoles, acylsulfonamides, sulfonic/phosphonic
  if (ph >= 5.5) {
    const cooh = findSmartsMatches(mol, '[CX3](=O)[OX2H1]');
    const tetrazole = findSmartsMatches(mol, 'c1nnn[nH]1');
    const sulfAcid = findSmartsMatches(mol, 'S(=O)(=O)[OX2H1]');
    net -= cooh.length + tetrazole.length + sulfAcid.length;
  }

  // Basic aliphatic amines protonated at pH <= 8.2 (exclude amides, sulfonamides, anilines, nitro, aromatic N)
  const basicAtoms: number[] = [];
  for (let i = 0; i < nAtoms; i++) {
    if (mol.getAtomicNo(i) !== 7) continue;
    if (mol.getAtomCharge(i) !== 0) continue;
    if (mol.isAromaticAtom(i)) continue;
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
      if (nbNo === 6 || nbNo === 16) {
        // Check if attached to C=O, C=N, S=O, C#N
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

export function predictADME(
  smiles: string,
  name = 'Molecule',
  tpp: TargetProfilePreset = 'oral',
  ph = 7.4,
  options?: { skipOsirisTox?: boolean }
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

  // Delaney ESOL + OSIRIS consensus aqueous solubility
  const ap = heavy > 0 ? aromAtoms / heavy : 0;
  const esolLogS = round(0.16 - 0.63 * clogp - 0.0062 * mw + 0.066 * rotb - 0.74 * ap + (netCharge !== 0 ? 0.45 : 0), 2);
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
    osirisTox,
    alerts,
  };

  // ADME(+Tox) Endpoints
  const caco2 = round(Math.max(-7.0, Math.min(-4.1, -4.55 - 0.011 * Math.max(0, tpsa - 30) - 0.14 * hbd - 0.08 * Math.abs(logd74 - 2.0) - 0.25 * Math.abs(netCharge))), 2);
  const hia = round(sigmoid(3.2 - 0.025 * Math.max(0, tpsa - 95) - 0.45 * Math.max(0, clogp - 5.2) - 0.35 * Math.max(0, hbd - 4)), 3);
  const bioav = round(sigmoid(2.0 - 0.018 * Math.max(0, tpsa - 110) - 0.3 * Math.max(0, rotb - 8) - 0.5 * Math.max(0, -consensusLogS - 4.5) - 0.4 * Math.max(0, clogp - 4.5)), 3);
  const pgp = round(sigmoid(-2.2 + 0.35 * (noCount - 5) + 0.008 * (mw - 380) + 0.35 * hbd), 3);
  const bbb = round(sigmoid(2.6 - 0.055 * Math.max(0, tpsa - 60) - 0.55 * Math.max(0, hbd - 1) - 0.007 * Math.max(0, mw - 380) - 0.7 * Math.max(0, -logd74) - 0.4 * pgp), 3);
  const ppb = round(100 * sigmoid(0.2 + 0.85 * (clogp - 1.5) + 0.35 * aromaticRings + (netCharge < 0 ? 0.9 : 0)), 1);

  const nSoft = alerts.filter((a) => a.catalog === 'METABOLIC_SOFT_SPOT').length;
  const cyp3a4 = round(sigmoid(-2.4 + 0.55 * (clogp - 2.2) + 0.004 * (mw - 320) + 0.3 * aromaticRings), 3);
  const cyp2d6 = round(sigmoid(-2.5 + 0.5 * (clogp - 2.0) + (hasBasicAmine ? 1.55 : 0) + 0.2 * aromaticRings), 3);
  const cyp2c9 = round(sigmoid(-2.4 + 0.5 * (clogp - 2.2) + (netCharge < 0 ? 0.9 : 0) + 0.25 * aromaticRings), 3);

  const clHep = round(Math.max(3, Math.min(140, 12 + 7.5 * Math.max(0, clogp - 1.5) + 8.5 * nSoft + 3.5 * Math.max(0, aromaticRings - 1))), 1);
  const halfLife = round(Math.max(0.5, Math.min(24, 14 / (1 + clHep / 28))), 1);

  const herg = round(sigmoid(-3.0 + 0.72 * (clogp - 2.3) + (hasBasicAmine ? 1.85 : 0) - 0.015 * Math.max(0, tpsa - 50) + 0.32 * Math.max(0, aromaticRings - 1)), 3);
  const osirisMutBoost = osirisTox.mutagenic === 'high' ? 2.2 : osirisTox.mutagenic === 'low' ? 1.0 : 0;
  const hasAnilineOrNitro = alerts.some(
    (a) => a.name.includes('Aniline') || a.name.includes('Nitro')
  );
  const hasPains = alerts.some((a) => a.catalog === 'PAINS');
  const hasBrenk = alerts.some((a) => a.catalog === 'BRENK');
  const ames = round(
    sigmoid(-2.6 + (hasAnilineOrNitro ? 2.1 : 0) + osirisMutBoost + (hasPains ? 1.0 : 0) + (hasBrenk ? 0.6 : 0)),
    3
  );
  const dili = round(sigmoid(-1.8 + 0.4 * Math.max(0, clogp - 2.5) + 0.003 * Math.max(0, mw - 350) + (hasBrenk ? 0.9 : 0) + (osirisTox.tumorigenic === 'high' ? 0.8 : 0)), 3);

  const src = 'OCL-OSIRIS + QSAR';
  const endpoints: Record<string, ADMEEndpointResult> = {
    solubility_logs: {
      key: 'solubility_logs', category: 'Absorption', label: '수용해도 (LogS, OSIRIS+ESOL)', value: consensusLogS, unit: 'log mol/L',
      isProbability: false, direction: 'higher_better', status: statusHigherBetter(consensusLogS, -4.0, -5.5), idealRange: '> -4.0', source: src,
    },
    caco2: {
      key: 'caco2', category: 'Absorption', label: 'Caco-2 막 투과도 (log Papp)', value: caco2, unit: 'log cm/s',
      isProbability: false, direction: 'higher_better', status: statusHigherBetter(caco2, -5.15, -5.6), idealRange: '> -5.15', source: src,
    },
    hia: {
      key: 'hia', category: 'Absorption', label: '장 흡수 확률 (HIA)', value: hia, unit: 'prob',
      isProbability: true, direction: 'higher_better', status: statusHigherBetter(hia, 0.7, 0.45), idealRange: '≥ 0.70', source: src,
    },
    bioavailability: {
      key: 'bioavailability', category: 'Absorption', label: '경구 생체이용률 (F20%)', value: bioav, unit: 'prob',
      isProbability: true, direction: 'higher_better', status: statusHigherBetter(bioav, 0.6, 0.4), idealRange: '≥ 0.60', source: src,
    },
    pgp_substrate: {
      key: 'pgp_substrate', category: 'Absorption', label: 'P-gp 배출 기질 위험', value: pgp, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(pgp, 0.4, 0.65), idealRange: '≤ 0.40', source: src,
    },
    bbb: {
      key: 'bbb', category: 'Distribution', label: '뇌혈관장벽 투과도 (BBB)', value: bbb, unit: 'prob',
      isProbability: true, direction: 'higher_better', status: statusHigherBetter(bbb, 0.6, 0.35), idealRange: 'CNS: ≥ 0.60', source: src,
    },
    ppb: {
      key: 'ppb', category: 'Distribution', label: '혈장단백결합률 (PPB)', value: ppb, unit: '%',
      isProbability: false, direction: 'lower_better', status: statusLowerBetter(ppb, 85, 95), idealRange: '< 90%', source: src,
    },
    cyp3a4_inh: {
      key: 'cyp3a4_inh', category: 'Metabolism', label: 'CYP3A4 저해 위험', value: cyp3a4, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp3a4, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
    },
    cyp2d6_inh: {
      key: 'cyp2d6_inh', category: 'Metabolism', label: 'CYP2D6 저해 위험', value: cyp2d6, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp2d6, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
    },
    cyp2c9_inh: {
      key: 'cyp2c9_inh', category: 'Metabolism', label: 'CYP2C9 저해 위험', value: cyp2c9, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(cyp2c9, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
    },
    clearance_hep: {
      key: 'clearance_hep', category: 'Excretion', label: '간세포 청소율 추정 (CL_hep)', value: clHep, unit: 'mL/min/kg',
      isProbability: false, direction: 'lower_better', status: statusLowerBetter(clHep, 30, 60), idealRange: '≤ 30', source: src,
    },
    half_life: {
      key: 'half_life', category: 'Excretion', label: '반감기 추정 (t1/2)', value: halfLife, unit: 'hr',
      isProbability: false, direction: 'higher_better', status: statusHigherBetter(halfLife, 4.0, 2.0), idealRange: '≥ 4.0 hr', source: src,
    },
    herg: {
      key: 'herg', category: 'Toxicity', label: 'hERG 심장독성 위험', value: herg, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(herg, 0.3, 0.55), idealRange: '≤ 0.30', source: src,
    },
    ames: {
      key: 'ames', category: 'Toxicity', label: 'AMES / OSIRIS 변이원성 위험', value: ames, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(ames, 0.3, 0.55), idealRange: '≤ 0.30', source: 'OSIRIS ToxicityPredictor',
    },
    dili: {
      key: 'dili', category: 'Toxicity', label: 'DILI 간독성 위험', value: dili, unit: 'prob',
      isProbability: true, direction: 'lower_better', status: statusLowerBetter(dili, 0.35, 0.6), idealRange: '≤ 0.35', source: src,
    },
  };

  // Bottleneck Diagnostics
  const issues: DiagnosticIssue[] = [];
  const clogpLim = tpp === 'cns' ? 3.5 : tpp === 'high_solubility' ? 3.0 : 4.2;
  if (clogp > clogpLim) {
    issues.push({
      bottleneckKey: 'lipophilicity',
      severity: clogp > clogpLim + 0.8 ? 'fail' : 'warn',
      title: `지용성 과다 (cLogP = ${clogp.toFixed(2)})`,
      detail: `목표 프로파일(${tpp}) 권장 기준(≤ ${clogpLim})을 초과해 난용성·CYP 저해·비특이 결합 위험이 큽니다.`,
      recommendation: '페닐→피리딘/피리미딘 질소 치환, Cl→SO2Me/CN 또는 t-Bu→옥세탄 치환을 권장합니다.',
      atomIndices: [],
    });
  }

  const logsLim = tpp === 'high_solubility' ? -3.0 : -4.0;
  if (consensusLogS < logsLim) {
    issues.push({
      bottleneckKey: 'solubility',
      severity: consensusLogS < logsLim - 1.2 ? 'fail' : 'warn',
      title: `수용해도 부족 (LogS = ${consensusLogS.toFixed(2)})`,
      detail: `예측 수용해도가 기준(${logsLim}) 미만이며 방향족 고리(${aromaticRings}개)·낮은 Fsp3(${fsp3})가 용해도를 저하시킵니다.`,
      recommendation: '메틸설폰(-SO2Me), 옥세탄, 모르폴린, 피리다진 등 가용화 바이오아이소스터를 도입하세요.',
      atomIndices: [],
    });
  }

  const tpsaLim = tpp === 'cns' ? 90 : 130;
  if (tpsa > tpsaLim || caco2 < -5.3) {
    issues.push({
      bottleneckKey: 'permeability',
      severity: tpsa > tpsaLim + 20 || caco2 < -5.7 ? 'fail' : 'warn',
      title: `막 투과도 저하 위험 (TPSA = ${tpsa.toFixed(1)} Å², HBD = ${hbd})`,
      detail: '높은 극성 표면적(TPSA) 또는 과도한 HBD로 수동 막 투과도가 감소할 수 있습니다.',
      recommendation: '카복실산→테트라졸/아마이드 치환, OH→OMe/F 또는 NH→N-Me 마스킹을 권장합니다.',
      atomIndices: [],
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

  if (cyp3a4 >= 0.45 || cyp2d6 >= 0.45 || clHep >= 40 || softSpotAtoms.size >= 2) {
    issues.push({
      bottleneckKey: 'metabolism',
      severity: Math.max(cyp3a4, cyp2d6) >= 0.65 || clHep >= 65 ? 'fail' : 'warn',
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

  // Composite MPO (0-100) + 6-Axis Radar
  const logsGood = tpp === 'high_solubility' ? -2.5 : -3.5;
  const logsBad = tpp === 'high_solubility' ? -5.5 : -6.5;
  const absScore = 100 * (0.35 * rampUp(consensusLogS, logsBad, logsGood) + 0.25 * rampUp(caco2, -6.2, -4.9) + 0.15 * rampUp(hia, 0.3, 0.85) + 0.15 * rampUp(bioav, 0.25, 0.75) + 0.1 * rampDown(pgp, 0.3, 0.8));
  const distScore =
    tpp === 'cns'
      ? 100 * (0.5 * rampUp(bbb, 0.25, 0.8) + 0.35 * rampUp(cnsMpoScore, 2.5, 5.0) + 0.15 * rampDown(ppb, 80, 99))
      : 100 * (0.5 * rampDown(ppb, 80, 99) + 0.5 * trapezoid(logd74, -2.0, 0.0, 3.0, 5.0));
  const metScore = 100 * (0.35 * rampDown(cyp3a4, 0.25, 0.8) + 0.25 * rampDown(cyp2d6, 0.25, 0.8) + 0.4 * rampDown(clHep, 20, 85));
  const alertPen = Math.max(0, 1 - 0.4 * (hasPains ? 1 : 0) - 0.15 * (hasBrenk ? 1 : 0));
  const toxScore = 100 * (0.4 * rampDown(herg, 0.2, 0.75) + 0.25 * rampDown(ames, 0.2, 0.7) + 0.2 * rampDown(dili, 0.25, 0.75) + 0.15 * alertPen);
  const clogpHi = tpp === 'cns' ? 3.2 : tpp === 'high_solubility' ? 2.8 : 3.8;
  const physchemScore = 100 * (0.35 * trapezoid(clogp, -1.5, 0.5, clogpHi, clogpHi + 2.0) + 0.2 * rampDown(mw, tpp === 'cns' ? 380 : 460, 620) + 0.3 * rampUp(qed, 0.25, 0.8) + 0.15 * rampUp(fsp3, 0.1, 0.45));
  const saAxis = 100 * rampDown(saScore, 2.2, 6.2);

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
      : [0.24, 0.1, 0.22, 0.24, 0.13, 0.07];
  const mpoScore = round(Object.values(axisScores).reduce((s, v, i) => s + v * weights[i], 0), 1);

  return {
    name,
    smiles: canonicalSmiles,
    tpp,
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
    const mol = OCL.Molecule.fromSmiles(report.smiles);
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
