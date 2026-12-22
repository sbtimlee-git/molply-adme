import * as OCL from 'openchemlib';
import { findLargestFundamentalRing, findSmartsMatches, standardizeMolecule } from './predictor';
import { BottleneckKey, MMPEvidence, ModificationStrategyGroup, RegionTopology } from './types';

export interface Atom2D {
  idx: number;
  x: number;
  y: number;
  symbol: string;
  atomicNo: number;
  charge: number;
  implicitH: number;
  isAromatic: boolean;
  isRing: boolean;
  degree: number;
}

export interface Bond2D {
  idx: number;
  a1: number;
  a2: number;
  order: number;
  isAromatic: boolean;
  ringSide: -1 | 0 | 1;
}

export interface AutoRegionPreset {
  id: string;
  label: string;
  kind: 'ring' | 'linker' | 'substituent' | 'macrocycle';
  atoms: number[];
}

export interface Molecule2DGeometry {
  smiles: string;
  atoms: Atom2D[];
  bonds: Bond2D[];
  autoRegions: AutoRegionPreset[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface RawGeneratedCandidate {
  smiles: string;
  ruleId: string;
  ruleName: string;
  category: BottleneckKey;
  strategyTag: string;
  strategyGroup: Exclude<ModificationStrategyGroup, 'all'>;
  sourceEngine: 'SMARTS' | 'MMP-Empirical' | 'Site-RGroup' | 'Region-Replace' | 'Linker-Hop';
  rationale: string;
  mmpEvidence?: MMPEvidence;
}

function classifySmallRingName(mol: OCL.Molecule, ringAtoms: number[], isAromatic: boolean): string {
  const size = ringAtoms.length;
  let nCount = 0;
  let oCount = 0;
  let sCount = 0;
  let carbonylCount = 0;
  for (const idx of ringAtoms) {
    const an = mol.getAtomicNo(idx);
    if (an === 7) nCount++;
    else if (an === 8) oCount++;
    else if (an === 16) sCount++;
    else if (an === 6) {
      for (let k = 0; k < mol.getConnAtoms(idx); k++) {
        const nb = mol.getConnAtom(idx, k);
        const bnd = mol.getConnBond(idx, k);
        if (mol.getAtomicNo(nb) === 8 && mol.getBondOrder(bnd) === 2) carbonylCount++;
      }
    }
  }
  if (isAromatic) {
    if (size === 6 && nCount === 0) return '페닐 고리';
    if (size === 6 && nCount === 1) return '피리딘 고리';
    if (size === 6 && nCount === 2) return '디아진 고리';
    if (size === 5 && sCount === 1) return '티오펜 고리';
    if (size === 5 && oCount === 1 && nCount === 0) return '퓨란 고리';
    if (size === 5 && nCount >= 2) return '아졸 고리';
    return `방향족 ${size}원 고리`;
  }
  if (size === 6 && nCount === 2 && carbonylCount === 0) return '피페라진 고리';
  if (size === 6 && nCount === 1 && oCount === 1) return '모르폴린 고리';
  if (size === 6 && nCount === 1 && carbonylCount >= 2) return '글루타르이미드(CRBN)';
  if (size === 6 && nCount === 1 && carbonylCount === 0) return '피페리딘 고리';
  if (size === 5 && nCount === 1 && carbonylCount >= 2) return '프탈이미드 고리';
  if (size === 5 && nCount === 1) return '피롤리딘 고리';
  if (size === 4 && oCount === 1) return '옥세탄 고리';
  return `${size}원 지방족 고리`;
}

/**
 * Guard against misclassifying a major molecular scaffold or linear peptide backbone
 * (e.g. a tetrapeptide connecting Phe and Tyr aromatic side chains) as a disposable 2-point linker.
 */
function isBackboneRatherThanLinker(
  mol: OCL.Molecule,
  regionAtoms: number[],
  anchorAtoms: number[]
): boolean {
  const totalAtoms = mol.getAllAtoms();
  if (regionAtoms.length === 0) return false;
  // Never treat >48% of the entire molecule (or >22 heavy atoms) as a replaceable bridge
  if (regionAtoms.length > Math.floor(totalAtoms * 0.48) || regionAtoms.length > 22) {
    return true;
  }

  const regionSet = new Set(regionAtoms);
  // Count alpha-amino-acid / peptidomimetic backbone amide motifs (N-C(sp3)-C(=O)-N) inside the region
  const pepMatches = findSmartsMatches(mol, '[#7][CX4]C(=O)[#7]');
  const pepCarbonylsInRegion = new Set<number>();
  for (const m of pepMatches) {
    if (m.length >= 4 && regionSet.has(m[1]) && regionSet.has(m[2])) {
      pepCarbonylsInRegion.add(m[2]);
    }
  }
  if (pepCarbonylsInRegion.size >= 2) {
    return true;
  }

  // Check bridge linearity: a true linker connects its 2 external anchors predominantly along a direct chain,
  // whereas a multi-residue branched backbone has long pendant side chains/caps hanging off the path.
  if (anchorAtoms.length === 2) {
    const startNodes: number[] = [];
    const endSet = new Set<number>();
    for (const u of regionAtoms) {
      for (let k = 0; k < mol.getConnAtoms(u); k++) {
        const nb = mol.getConnAtom(u, k);
        if (nb === anchorAtoms[0]) startNodes.push(u);
        if (nb === anchorAtoms[1]) endSet.add(u);
      }
    }
    if (startNodes.length > 0 && endSet.size > 0) {
      const dist = new Map<number, number>();
      const q: number[] = [];
      for (const s of startNodes) {
        dist.set(s, 1);
        q.push(s);
      }
      let shortestPathAtoms = regionAtoms.length;
      let head = 0;
      while (head < q.length) {
        const cur = q[head++];
        const d = dist.get(cur)!;
        if (endSet.has(cur)) {
          shortestPathAtoms = d;
          break;
        }
        for (let k = 0; k < mol.getConnAtoms(cur); k++) {
          const nb = mol.getConnAtom(cur, k);
          if (regionSet.has(nb) && !dist.has(nb)) {
            dist.set(nb, d + 1);
            q.push(nb);
          }
        }
      }

      // Exclude pendant carbonyl =O atoms when computing chain linearity
      let nonCarbonylCount = 0;
      for (const u of regionAtoms) {
        if (mol.getAtomicNo(u) === 8 && mol.getConnAtoms(u) === 1 && mol.getBondOrder(mol.getConnBond(u, 0)) === 2) {
          continue;
        }
        nonCarbonylCount++;
      }
      if (nonCarbonylCount >= 6 && shortestPathAtoms / nonCarbonylCount < 0.58) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Find the longest acyclic 2-attachment chain (linker/bridge) connecting two ring systems.
 * Especially helpful for PROTAC linkers and bis-aryl drug scaffolds, while strictly excluding
 * linear peptide backbones and branched core scaffolds.
 */
export function findBestLinkerRegion(mol: OCL.Molecule): number[] {
  const n = mol.getAllAtoms();
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const { macrocycleAtoms } = findLargestFundamentalRing(mol);
  const macroSet = new Set(macrocycleAtoms);

  const isRingLike = (i: number) => mol.isRingAtom(i) || macroSet.has(i);
  const visited = new Set<number>();
  let bestChain: number[] = [];

  for (let i = 0; i < n; i++) {
    if (isRingLike(i) || visited.has(i)) continue;
    // BFS over contiguous non-ring atoms
    const comp: number[] = [];
    const q = [i];
    visited.add(i);
    let head = 0;
    while (head < q.length) {
      const u = q[head++];
      comp.push(u);
      for (let k = 0; k < mol.getConnAtoms(u); k++) {
        const nb = mol.getConnAtom(u, k);
        if (!isRingLike(nb) && !visited.has(nb)) {
          visited.add(nb);
          q.push(nb);
        }
      }
    }

    // Check how many external ring attachments this component touches
    const compSet = new Set(comp);
    const ringAnchors = new Set<number>();
    for (const u of comp) {
      for (let k = 0; k < mol.getConnAtoms(u); k++) {
        const nb = mol.getConnAtom(u, k);
        if (!compSet.has(nb) && isRingLike(nb)) {
          ringAnchors.add(nb);
        }
      }
    }

    if (ringAnchors.size === 2 && comp.length > bestChain.length) {
      const anchors = Array.from(ringAnchors).sort((a, b) => a - b);
      if (!isBackboneRatherThanLinker(mol, comp, anchors)) {
        bestChain = comp;
      }
    }
  }

  return bestChain.sort((a, b) => a - b);
}

/**
 * Extract deterministic 2D coordinates, bond rendering hints, and smart clickable regions
 * with 1:1 atom index correspondence to predictADME() / optimizeMoleculeWeb().
 */
export function extractMolecule2DGeometry(smiles: string): Molecule2DGeometry {
  const { mol, canonicalSmiles } = standardizeMolecule(smiles);
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);
  mol.inventCoordinates();

  const n = mol.getAllAtoms();
  const m = mol.getAllBonds();

  const atoms: Atom2D[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i++) {
    const x = mol.getAtomX(i);
    const y = mol.getAtomY(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    atoms.push({
      idx: i,
      x,
      y,
      symbol: mol.getAtomLabel(i),
      atomicNo: mol.getAtomicNo(i),
      charge: mol.getAtomCharge(i),
      implicitH: mol.getImplicitHydrogens(i),
      isAromatic: mol.isAromaticAtom(i),
      isRing: mol.isRingAtom(i),
      degree: mol.getConnAtoms(i),
    });
  }

  // Compute ring centroids for clean double-bond inward placement
  const ringSet = mol.getRingSet();
  const ringCentroids: Array<{ atoms: Set<number>; cx: number; cy: number }> = [];
  const autoRegions: AutoRegionPreset[] = [];
  const usedRegionKeys = new Set<string>();

  for (let r = 0; r < ringSet.getSize(); r++) {
    const rAtoms = Array.from(ringSet.getRingAtoms(r));
    let cx = 0;
    let cy = 0;
    for (const a of rAtoms) {
      cx += atoms[a].x;
      cy += atoms[a].y;
    }
    cx /= rAtoms.length;
    cy /= rAtoms.length;
    ringCentroids.push({ atoms: new Set(rAtoms), cx, cy });

    const key = [...rAtoms].sort((a, b) => a - b).join(',');
    if (!usedRegionKeys.has(key)) {
      usedRegionKeys.add(key);
      // Include pendant N-methyl on terminal piperazine if present
      const extended = [...rAtoms];
      if (rAtoms.length === 6) {
        const rSet = new Set(rAtoms);
        for (const a of rAtoms) {
          if (mol.getAtomicNo(a) === 7) {
            for (let k = 0; k < mol.getConnAtoms(a); k++) {
              const nb = mol.getConnAtom(a, k);
              if (!rSet.has(nb) && mol.getAtomicNo(nb) === 6 && mol.getConnAtoms(nb) === 1) {
                extended.push(nb);
              }
            }
          }
        }
      }
      autoRegions.push({
        id: `ring_${r}`,
        label: `${classifySmallRingName(mol, rAtoms, ringSet.isAromatic(r))} (${extended.length})`,
        kind: 'ring',
        atoms: extended.sort((a, b) => a - b),
      });
    }
  }

  // Detect macrocycle backbone if present
  const { largestRingSize, macrocycleAtoms } = findLargestFundamentalRing(mol);
  if (largestRingSize >= 12 && macrocycleAtoms.length >= 12) {
    autoRegions.unshift({
      id: 'macrocycle_core',
      label: `매크로사이클 골격 (${largestRingSize}원)`,
      kind: 'macrocycle',
      atoms: [...macrocycleAtoms].sort((a, b) => a - b),
    });
  }

  // Detect prodrug-requiring charged/labile functional groups (phosphoryl -PO3H2, amidine, hydroxamic acid)
  const phosMatches = findSmartsMatches(mol, '[PX4](=O)([OX2H1])[OX2H1]');
  if (phosMatches.length > 0) {
    const pAtoms = Array.from(new Set(phosMatches[0])).sort((a, b) => a - b);
    autoRegions.unshift({
      id: 'prodrug_phosphoryl',
      label: `💊 인산/포스포네이트 (-PO3H2)`,
      kind: 'substituent',
      atoms: pAtoms,
    });
  }
  const amidineMatches = findSmartsMatches(mol, '[CX3](=[NH1])[NH2]');
  if (amidineMatches.length > 0) {
    const aAtoms = Array.from(new Set(amidineMatches[0])).sort((a, b) => a - b);
    autoRegions.unshift({
      id: 'prodrug_amidine',
      label: `💊 아미딘 (-C(=NH)NH2)`,
      kind: 'substituent',
      atoms: aAtoms,
    });
  }
  const hydroxamateMatches = findSmartsMatches(mol, 'C(=O)[NH1][OX2H1]');
  if (hydroxamateMatches.length > 0) {
    const hAtoms = Array.from(new Set(hydroxamateMatches[0])).sort((a, b) => a - b);
    autoRegions.unshift({
      id: 'prodrug_hydroxamate',
      label: `💊 하이드록삼산 (-CONHOH)`,
      kind: 'substituent',
      atoms: hAtoms,
    });
  }

  // Detect best central linker (e.g. PROTAC PEG/alkyl linker or amide bridge)
  const bestLinker = findBestLinkerRegion(mol);
  if (bestLinker.length >= 1) {
    autoRegions.unshift({
      id: 'auto_linker',
      label: `🔗 링커/브릿지 (${bestLinker.length}원자)`,
      kind: 'linker',
      atoms: bestLinker,
    });
  } else if (largestRingSize < 12) {
    // For linear peptides / peptidomimetics without a disposable linker, offer safe backbone-preserving amide NH editing
    const amideNHMatches = findSmartsMatches(mol, '[#6](=O)[NH1][#6]');
    const exposedAmideNs = Array.from(new Set(amideNHMatches.map((m) => m[2]).filter((idx) => idx !== undefined))).sort(
      (a, b) => a - b
    );
    if (exposedAmideNs.length >= 2) {
      autoRegions.unshift({
        id: 'peptide_amide_nh',
        label: `🧬 펩타이드 아마이드 NH (${exposedAmideNs.length})`,
        kind: 'substituent',
        atoms: exposedAmideNs,
      });
    }
  }

  // Detect notable terminal substituents (degree-1 groups like t-Bu, OMe, NO2, COOH)
  const seenSub = new Set<string>();
  for (let i = 0; i < n; i++) {
    if (!mol.isRingAtom(i)) continue;
    for (let k = 0; k < mol.getConnAtoms(i); k++) {
      const nb = mol.getConnAtom(i, k);
      if (mol.isRingAtom(nb)) continue;
      // Walk outward from nb without crossing back to i; if it's a small terminal tree (2..5 atoms) with no ring atoms, add as substituent!
      const branch: number[] = [];
      const visited = new Set<number>([i, nb]);
      const q = [nb];
      let touchesOtherRing = false;
      while (q.length > 0) {
        const cur = q.shift()!;
        branch.push(cur);
        for (let j = 0; j < mol.getConnAtoms(cur); j++) {
          const nxt = mol.getConnAtom(cur, j);
          if (nxt === i) continue;
          if (mol.isRingAtom(nxt)) {
            touchesOtherRing = true;
            break;
          }
          if (!visited.has(nxt)) {
            visited.add(nxt);
            q.push(nxt);
          }
        }
        if (touchesOtherRing || branch.length > 6) break;
      }
      if (!touchesOtherRing && branch.length >= 2 && branch.length <= 5) {
        const sorted = branch.sort((a, b) => a - b);
        const sk = sorted.join(',');
        if (!seenSub.has(sk)) {
          seenSub.add(sk);
          const syms = sorted.map((idx) => mol.getAtomLabel(idx)).join('');
          let subName = `치환기 (${sorted.length}원자)`;
          if (syms === 'CCCC' && sorted.length === 4) subName = 'tert-부틸 (-tBu)';
          else if (syms === 'CO' || syms === 'OC') subName = '메톡시 (-OMe)';
          else if (syms === 'NOO' || syms === 'ONO' || syms === 'OON') subName = '니트로 (-NO2)';
          else if (syms === 'COO' || syms === 'OCO' || syms === 'OOC') subName = '카복실산 (-COOH)';
          else if (syms === 'CN' || syms === 'NC') subName = '시아노 (-CN)';
          autoRegions.push({
            id: `sub_${sk}`,
            label: subName,
            kind: 'substituent',
            atoms: sorted,
          });
        }
      }
    }
  }

  const bonds: Bond2D[] = [];
  for (let b = 0; b < m; b++) {
    const a1 = mol.getBondAtom(0, b);
    const a2 = mol.getBondAtom(1, b);
    const order = mol.getBondOrder(b);
    const isAromatic = mol.isAromaticBond(b);
    let ringSide: -1 | 0 | 1 = 0;
    if (order === 2) {
      const ring = ringCentroids.find((rc) => rc.atoms.has(a1) && rc.atoms.has(a2));
      if (ring) {
        const dx = atoms[a2].x - atoms[a1].x;
        const dy = atoms[a2].y - atoms[a1].y;
        const mx = (atoms[a1].x + atoms[a2].x) / 2;
        const my = (atoms[a1].y + atoms[a2].y) / 2;
        const cross = dx * (ring.cy - my) - dy * (ring.cx - mx);
        ringSide = cross >= 0 ? 1 : -1;
      }
    }
    bonds.push({ idx: b, a1, a2, order, isAromatic, ringSide });
  }

  return {
    smiles: canonicalSmiles,
    atoms,
    bonds,
    autoRegions: autoRegions.slice(0, 10),
    minX: Number.isFinite(minX) ? minX : 0,
    maxX: Number.isFinite(maxX) ? maxX : 10,
    minY: Number.isFinite(minY) ? minY : 0,
    maxY: Number.isFinite(maxY) ? maxY : 10,
  };
}

/**
 * Analyze the exact cut-bond topology of the user-selected atoms.
 */
export function analyzeRegionTopology(mol: OCL.Molecule, selectedAtoms: number[]): RegionTopology {
  const n = mol.getAllAtoms();
  const clean = Array.from(new Set(selectedAtoms.filter((i) => i >= 0 && i < n))).sort((a, b) => a - b);
  if (clean.length === 0) {
    return {
      kind: 'none',
      selectedAtoms: [],
      anchorAtoms: [],
      cutBonds: [],
      summaryKo: '전체 분자 자동 최적화 모드 (아래 구조에서 원자 클릭 또는 영역 드래그 시 맞춤형 부위 변형 활성화)',
    };
  }

  const selSet = new Set(clean);
  const cutBonds: Array<{ extAtom: number; inAtom: number; bondOrder: number }> = [];
  for (let b = 0; b < mol.getAllBonds(); b++) {
    const a1 = mol.getBondAtom(0, b);
    const a2 = mol.getBondAtom(1, b);
    const in1 = selSet.has(a1);
    const in2 = selSet.has(a2);
    if (in1 !== in2) {
      cutBonds.push({
        extAtom: in1 ? a2 : a1,
        inAtom: in1 ? a1 : a2,
        bondOrder: mol.getBondOrder(b),
      });
    }
  }
  const anchorAtoms = Array.from(new Set(cutBonds.map((c) => c.extAtom))).sort((a, b) => a - b);

  if (clean.length === 1) {
    const idx = clean[0];
    const sym = mol.getAtomLabel(idx);
    const deg = mol.getConnAtoms(idx);
    const impH = mol.getImplicitHydrogens(idx);
    const arom = mol.isAromaticAtom(idx);
    let roleDesc = `${sym} (#${idx + 1})`;
    if (deg === 1 && cutBonds.length === 1 && cutBonds[0].bondOrder === 2 && sym === 'O') {
      roleDesc = `카보닐 산소 (=O, #${idx + 1}) → 등가체(=S/=NH/=CF2/환원) 변형`;
    } else if (deg === 1) {
      roleDesc = `말단 치환기 ${sym}${impH > 0 ? `H${impH > 1 ? impH : ''}` : ''} (#${idx + 1}) → 25+종 극성·불소화·3D·헤테로고리 치환기 교체`;
    } else if (arom && sym === 'C' && impH > 0) {
      roleDesc = `방향족 C-H (#${idx + 1}) → N-스캔(피리딘화) · Exit-Vector R-기 도입(F/CF3/CN/SO2Me/옥세탄/모르폴린 등)`;
    } else if (sym === 'N' && impH > 0) {
      roleDesc = `노출 N-H (#${idx + 1}) → N-메틸화(HBD 마스킹) · N-알킬/아실화 · 에스터/에테르 등가체`;
    } else if (sym === 'C' && !arom && impH > 0) {
      roleDesc = `지방족 CH${impH > 1 ? impH : ''} (#${idx + 1}) → O/NH/N-Me/CF2/스피로-옥세탄 원자치환 및 메틸·극성기 분지 도입`;
    } else {
      roleDesc = `원자 ${sym} (#${idx + 1}) → 헤테로원자 치환 및 주변 결합 변형 추천`;
    }
    return {
      kind: 'single_atom',
      selectedAtoms: clean,
      anchorAtoms,
      cutBonds,
      summaryKo: `🎯 단일 위치 지정: ${roleDesc}`,
    };
  }

  if (cutBonds.length === 1) {
    const isDouble = cutBonds[0].bondOrder === 2;
    return {
      kind: 'terminal_group',
      selectedAtoms: clean,
      anchorAtoms,
      cutBonds,
      summaryKo: isDouble
        ? `🎯 이중결합 치환 영역 (${clean.length}원자) → 카보닐/이중결합 등가체 교체 추천`
        : `🎯 말단/치환기 영역 지정 (${clean.length}원자 · 부착점 1개) → 극성·대사차단·3D옥세탄/BCP·헤테로고리 등 25+종 다양한 교체 예시 추천`,
    };
  }

  if (cutBonds.length === 2 && anchorAtoms.length === 2 && cutBonds[0].bondOrder === 1 && cutBonds[1].bondOrder === 1) {
    if (isBackboneRatherThanLinker(mol, clean, anchorAtoms)) {
      return {
        kind: 'multi_region',
        selectedAtoms: clean,
        anchorAtoms,
        cutBonds,
        summaryKo: `🧬 주요 골격 보존 편집 영역 (${clean.length}원자 · 펩타이드/코어 골격 보호) → 골격을 삭제하지 않고 내부 아마이드 N-Me · HBD 마스킹 · 불소화 · 프로드럭 변형 추천`,
      };
    }
    return {
      kind: 'linker_bridge',
      selectedAtoms: clean,
      anchorAtoms,
      cutBonds,
      summaryKo: `🎯 링커/브릿지/코어 영역 지정 (${clean.length}원자 · 양단 연결점 2개) → 강직화 링커(피페라진·스피로·알카인·BCP)·N-Me 아마이드·PEG·코어 호핑 추천`,
    };
  }

  return {
    kind: 'multi_region',
    selectedAtoms: clean,
    anchorAtoms,
    cutBonds,
    summaryKo: `🎯 복합 영역 지정 (${clean.length}원자 · 외부 연결점 ${cutBonds.length}개) → 영역 내 다중 위치 N-스캔·불소화·HBD 마스킹·SMARTS/MMP 변형 조합 추천`,
  };
}

// =========================================================================
// GRAPH EDITING PRIMITIVES (1-point & 2-point OpenChemLib Fragment Graft)
// =========================================================================

function validateAndCanonicalize(copy: OCL.Molecule): string | null {
  try {
    copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
    if (copy.getFragments().length !== 1) return null;
    for (let i = 0; i < copy.getAllAtoms(); i++) {
      if (copy.getAtomAbnormalValence(i) !== -1) return null;
    }
    const smi = copy.toIsomericSmiles();
    if (!smi) return null;
    const roundTrip = OCL.Molecule.fromSmiles(smi);
    if (roundTrip.getAllAtoms() === 0) return null;
    roundTrip.ensureHelperArrays(OCL.Molecule.cHelperRings);
    for (let i = 0; i < roundTrip.getAllAtoms(); i++) {
      if (roundTrip.getAtomAbnormalValence(i) !== -1) return null;
    }
    return roundTrip.toIsomericSmiles();
  } catch {
    return null;
  }
}

function attachSinglePointFragment(
  copy: OCL.Molecule,
  anchorAtomIdx: number,
  fragSmiles: string,
  bondType: number = OCL.Molecule.cBondTypeSingle
): boolean {
  if (!fragSmiles) return true; // Empty string = replace with H (truncate)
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
  copy.setBondType(attachBond, bondType);
  return true;
}

/**
 * Replace a 2-attachment region (deleted atoms) between anchorA and anchorB
 * using a template SMILES with [U] (atomicNo=92) and [Th] (atomicNo=90) attachment dummies.
 * Special template '[U][Th]' contracts the linker into a direct single bond between anchorA and anchorB.
 */
function replaceTwoPointRegion(
  parentMol: OCL.Molecule,
  removeAtoms: number[],
  anchorA: number,
  anchorB: number,
  linkerSmiles: string
): string | null {
  try {
    const copy = parentMol.getCompactCopy();
    copy.ensureHelperArrays(OCL.Molecule.cHelperRings);

    if (linkerSmiles === '[U][Th]') {
      // Avoid creating duplicate bond if anchorA and anchorB are already bonded
      for (let k = 0; k < copy.getConnAtoms(anchorA); k++) {
        if (copy.getConnAtom(anchorA, k) === anchorB) return null;
      }
      const nb = copy.addBond(anchorA, anchorB);
      copy.setBondType(nb, OCL.Molecule.cBondTypeSingle);
      for (const rIdx of removeAtoms) copy.markAtomForDeletion(rIdx);
      copy.deleteMarkedAtomsAndBonds();
      return validateAndCanonicalize(copy);
    }

    const frag = OCL.Molecule.fromSmiles(linkerSmiles);
    if (frag.getAllAtoms() === 0) return null;
    frag.ensureHelperArrays(OCL.Molecule.cHelperRings);

    let uIdx = -1;
    let thIdx = -1;
    for (let i = 0; i < frag.getAllAtoms(); i++) {
      if (frag.getAtomicNo(i) === 92) uIdx = i;
      else if (frag.getAtomicNo(i) === 90) thIdx = i;
    }
    if (uIdx < 0 || thIdx < 0) return null;
    if (frag.getConnAtoms(uIdx) !== 1 || frag.getConnAtoms(thIdx) !== 1) return null;

    const attachU = frag.getConnAtom(uIdx, 0);
    const attachTh = frag.getConnAtom(thIdx, 0);

    const mapIdx = new Map<number, number>();
    for (let i = 0; i < frag.getAllAtoms(); i++) {
      if (i === uIdx || i === thIdx) continue;
      const ni = copy.addAtom(frag.getAtomicNo(i));
      copy.setAtomCharge(ni, frag.getAtomCharge(i));
      mapIdx.set(i, ni);
    }
    for (let b = 0; b < frag.getAllBonds(); b++) {
      const a1 = frag.getBondAtom(0, b);
      const a2 = frag.getBondAtom(1, b);
      if (a1 === uIdx || a2 === uIdx || a1 === thIdx || a2 === thIdx) continue;
      const m1 = mapIdx.get(a1);
      const m2 = mapIdx.get(a2);
      if (m1 !== undefined && m2 !== undefined) {
        const nb = copy.addBond(m1, m2);
        copy.setBondType(nb, frag.getBondType(b));
      }
    }

    const targetU = mapIdx.get(attachU);
    const targetTh = mapIdx.get(attachTh);
    if (targetU === undefined || targetTh === undefined) return null;

    const b1 = copy.addBond(anchorA, targetU);
    copy.setBondType(b1, OCL.Molecule.cBondTypeSingle);
    const b2 = copy.addBond(anchorB, targetTh);
    copy.setBondType(b2, OCL.Molecule.cBondTypeSingle);

    for (const rIdx of removeAtoms) copy.markAtomForDeletion(rIdx);
    copy.deleteMarkedAtomsAndBonds();
    return validateAndCanonicalize(copy);
  } catch {
    return null;
  }
}

// =========================================================================
// CURATED DIVERSE LIBRARIES FOR SITE / REGION / LINKER MODIFICATION
// =========================================================================

interface SinglePointTemplate {
  id: string;
  label: string;
  fragSmiles: string;
  category: BottleneckKey;
  strategyTag: string;
  strategyGroup: Exclude<ModificationStrategyGroup, 'all'>;
  rationale: string;
  mmpEvidence?: MMPEvidence;
}

const TERMINAL_REPLACE_LIBRARY: SinglePointTemplate[] = [
  // 💧 Polar / Solubilizing
  {
    id: 'reg_so2me',
    label: '메틸설폰 (-SO2Me)',
    fragSmiles: '[U]S(=O)(=O)C',
    category: 'solubility',
    strategyTag: '극성 설폰 치환',
    strategyGroup: 'polar',
    rationale: '선택 부위를 강한 극성·전자끌개 메틸설폰으로 교체해 cLogP를 낮추고 수용해도와 대사 저항성을 높입니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 1290, medianDeltaLogP: -1.6, medianDeltaLogS: 1.05 },
  },
  {
    id: 'reg_morpholine',
    label: '모르폴린 (Morpholine)',
    fragSmiles: '[U]N1CCOCC1',
    category: 'solubility',
    strategyTag: '가용화·hERG 완화',
    strategyGroup: 'polar',
    rationale: '약염기성(pKa ~7) 산소 함유 고리로 치환해 수용해도를 개선하면서 hERG·CYP2D6 독성 위험을 줄입니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 2650, medianDeltaLogP: -0.25, medianDeltaLogS: 0.35 },
  },
  {
    id: 'reg_thiomorph_so2',
    label: '티오모르폴린 1,1-다이옥사이드',
    fragSmiles: '[U]N1CCS(=O)(=O)CC1',
    category: 'herg',
    strategyTag: '중성 설폰 고리 (hERG↓)',
    strategyGroup: 'polar',
    rationale: '염기성 전하를 완전히 없앤 극성 설폰 고리로 교체해 hERG 심장독성과 수용해도를 동시에 개선합니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 890, medianDeltaLogP: -1.15, medianDeltaLogS: 0.8 },
  },
  {
    id: 'reg_piperazinone',
    label: '피페라진-2-온 (락탐)',
    fragSmiles: '[U]N1CCNC(=O)C1',
    category: 'herg',
    strategyTag: '락탐 pKa 완화',
    strategyGroup: 'polar',
    rationale: '고리 내 락탐 카보닐로 염기성을 억제하면서 수용해도와 Fsp3를 함께 높입니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 510, medianDeltaLogP: -1.3, medianDeltaLogS: 0.95 },
  },
  {
    id: 'reg_conh2',
    label: '1차 아마이드 (-CONH2)',
    fragSmiles: '[U]C(=O)N',
    category: 'solubility',
    strategyTag: '극성 수소결합기',
    strategyGroup: 'polar',
    rationale: '컴팩트한 극성 아마이드로 cLogP를 낮추고 추가 수소결합 상호작용 가능성을 부여합니다.',
  },
  {
    id: 'reg_ch2oh',
    label: '하이드록시메틸 (-CH2OH)',
    fragSmiles: '[U]CO',
    category: 'solubility',
    strategyTag: '경량 가용화기',
    strategyGroup: 'polar',
    rationale: '작은 크기의 극성 하이드록시메틸기로 교체해 분자량 부담 없이 수용해도를 끌어올립니다.',
  },
  {
    id: 'reg_thp',
    label: '테트라하이드로피란 (4-THP)',
    fragSmiles: '[U]C1CCOCC1',
    category: 'solubility',
    strategyTag: '중성 3D 에테르 고리',
    strategyGroup: 'polar',
    rationale: '방향족 평면 고리를 3D 포화 THP 고리로 대체해 Fsp3와 수용해도를 높이고 결정격자 에너지를 낮춥니다.',
  },
  {
    id: 'reg_oh_azetidine',
    label: '3-하이드록시아제티딘',
    fragSmiles: '[U]N1CC(O)C1',
    category: 'solubility',
    strategyTag: '컴팩트 극성 4원고리',
    strategyGroup: 'polar',
    rationale: '콤팩트한 4원 아제티딘에 극성 OH를 결합해 입체 부피는 줄이면서 수용해도와 Fsp3를 개선합니다.',
  },

  // 🛡️ Metabolic Block / Fluorination
  {
    id: 'reg_f',
    label: '불소 (-F)',
    fragSmiles: '[U]F',
    category: 'metabolism',
    strategyTag: '대사 차단 (불소화)',
    strategyGroup: 'metabolic',
    rationale: 'CYP450 산화 대사를 효과적으로 차단하면서 분자량과 지용성 부담을 최소화합니다.',
  },
  {
    id: 'reg_cf3',
    label: '트리플루오로메틸 (-CF3)',
    fragSmiles: '[U]C(F)(F)F',
    category: 'metabolism',
    strategyTag: '강력 대사 차단',
    strategyGroup: 'metabolic',
    rationale: '산화에 취약한 알킬기를 대사 저항성이 탁월한 전자끌개 CF3로 교체합니다.',
  },
  {
    id: 'reg_chf2',
    label: '디플루오로메틸 (-CHF2)',
    fragSmiles: '[U]C(F)F',
    category: 'metabolism',
    strategyTag: '약한 HBD 등가체',
    strategyGroup: 'metabolic',
    rationale: '지용성 상승을 억제하면서 약한 HBD 특성(OH/SH 바이오아이소스터)과 대사 안정성을 확보합니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 670, medianDeltaLogP: -0.25, medianDeltaLogS: 0.22 },
  },
  {
    id: 'reg_cn',
    label: '시아노 (-CN)',
    fragSmiles: '[U]C#N',
    category: 'lipophilicity',
    strategyTag: '선형 극성 전자끌개',
    strategyGroup: 'metabolic',
    rationale: '입체 방해가 극히 작은 선형 전자끌개 시아노기로 cLogP를 낮추고 산화 대사를 억제합니다.',
  },
  {
    id: 'reg_ocf3',
    label: '트리플루오로메톡시 (-OCF3)',
    fragSmiles: '[U]OC(F)(F)F',
    category: 'metabolism',
    strategyTag: 'O-탈메틸화 차단',
    strategyGroup: 'metabolic',
    rationale: '메톡시기의 O-탈메틸화 대사를 차단하고 특유의 직교(orthogonal) 3D 배향으로 선택성을 조절합니다.',
  },
  {
    id: 'reg_ochf2',
    label: '디플루오로메톡시 (-OCHF2)',
    fragSmiles: '[U]OC(F)F',
    category: 'metabolism',
    strategyTag: '저지용성 대사차단',
    strategyGroup: 'metabolic',
    rationale: 'OCF3 대비 cLogP 상승이 적으면서 메톡시 산화 대사를 효과적으로 억제합니다.',
  },
  {
    id: 'reg_1mecpr',
    label: '1-메틸사이클로프로필',
    fragSmiles: '[U]C1(C)CC1',
    category: 'metabolism',
    strategyTag: '3D 대사차단 알킬',
    strategyGroup: 'metabolic',
    rationale: 'tert-부틸/이소프로필의 부피를 모사하면서 C-H 결합 강도를 높여 CYP 산화를 줄입니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 580, medianDeltaLogP: -0.45, medianDeltaLogS: 0.3 },
  },

  // 🧬 3D / Spiro / Sp3 Escape-from-Flatland
  {
    id: 'reg_oxetane',
    label: '옥세탄-3-일 (Oxetane)',
    fragSmiles: '[U]C1COC1',
    category: 'solubility',
    strategyTag: 'Carreira 3D 옥세탄',
    strategyGroup: 'rigid_3d',
    rationale: 'gem-디메틸/카보닐 등가체인 옥세탄을 도입해 cLogP를 낮추고 Fsp3와 수용해도를 크게 끌어올립니다.',
  },
  {
    id: 'reg_3me_oxetane',
    label: '3-메틸옥세탄-3-일',
    fragSmiles: '[U]C1(C)COC1',
    category: 'solubility',
    strategyTag: 'MMP t-Bu 등가체',
    strategyGroup: 'rigid_3d',
    rationale: 't-Bu의 3D 입체 공간을 유지하면서 cLogP를 ~1.5 낮추는 대표적 의약화학 바이오아이소스터입니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 430, medianDeltaLogP: -1.55, medianDeltaLogS: 1.1 },
  },
  {
    id: 'reg_bcp',
    label: '바이사이클로[1.1.1]펜탄 (BCP)',
    fragSmiles: '[U]C12CC(C1)C2',
    category: 'solubility',
    strategyTag: '3D 페닐 바이오아이소스터',
    strategyGroup: 'rigid_3d',
    rationale: '평면 페닐 고리의 대표적 3D 포화 바이오아이소스터(BCP)로 Fsp3·수용해도·막 투과도를 동시 개선합니다.',
  },
  {
    id: 'reg_oxazaspiro',
    label: '2-옥사-6-아자스피로[3.3]헵탄',
    fragSmiles: '[U]N1CC2(C1)COC2',
    category: 'herg',
    strategyTag: '스피로 모르폴린 등가체',
    strategyGroup: 'rigid_3d',
    rationale: '모르폴린의 강직한 스피로 바이오아이소스터로 대사 안정성과 3D 공간 벡터 다양성을 제공합니다.',
  },
  {
    id: 'reg_cpr',
    label: '사이클로프로필 (-cPr)',
    fragSmiles: '[U]C1CC1',
    category: 'metabolism',
    strategyTag: '컴팩트 3D 고리',
    strategyGroup: 'rigid_3d',
    rationale: '유연한 알킬 사슬 대비 회전 결합을 줄이고 대사 저항성이 높은 콤팩트 소수성 고리입니다.',
  },

  // ⚡ Heteroaryl / Bioisosteres
  {
    id: 'reg_4pyr',
    label: '4-피리딜 (4-Pyridine)',
    fragSmiles: '[U]c1ccncc1',
    category: 'lipophilicity',
    strategyTag: '헤테로아릴 치환',
    strategyGroup: 'heteroatom',
    rationale: '페닐 고리를 4-피리딘으로 교체해 cLogP를 약 1.0 낮추고 수소결합 수용체(HBA)를 부여합니다.',
  },
  {
    id: 'reg_pyrimidine',
    label: '5-피리미디닐 (Pyrimidine)',
    fragSmiles: '[U]c1cncnc1',
    category: 'solubility',
    strategyTag: '이중질소 헤테로아릴',
    strategyGroup: 'heteroatom',
    rationale: '전자결핍 피리미딘 고리로 방향족 산화 대사를 차단하고 cLogP와 수용해도를 대폭 개선합니다.',
  },
  {
    id: 'reg_pyridazine',
    label: '4-피리다지닐 (Pyridazine)',
    fragSmiles: '[U]c1ccnnc1',
    category: 'solubility',
    strategyTag: 'MMP 고쌍극자 헤테로고리',
    strategyGroup: 'heteroatom',
    rationale: '높은 쌍극자 모멘트로 인해 수용해도 개선 폭(+1.25 LogS)이 가장 뛰어난 아릴 바이오아이소스터입니다.',
    mmpEvidence: { source: 'MMP-Empirical', pairCount: 620, medianDeltaLogP: -1.95, medianDeltaLogS: 1.25 },
  },
  {
    id: 'reg_pyrazole',
    label: '1-메틸피라졸-4-일',
    fragSmiles: '[U]c1cnn(C)c1',
    category: 'solubility',
    strategyTag: 'HBD 없는 5원 헤테로고리',
    strategyGroup: 'heteroatom',
    rationale: 'HBD를 늘리지 않으면서 cLogP를 낮추고 경구·세포 투과도를 유지하는 5원 헤테로고리입니다.',
  },
  {
    id: 'reg_tetrazole',
    label: '1H-테트라졸 (산 등가체)',
    fragSmiles: '[U]c1nnn[nH]1',
    category: 'permeability',
    strategyTag: '카복실산 바이오아이소스터',
    strategyGroup: 'heteroatom',
    rationale: '카복실산의 산성도를 유지하면서 글루쿠론산 포합 대사를 회피하고 막 투과도를 높입니다.',
  },

  // 🎯 Permeability / HBD Masking / Basicity Control
  {
    id: 'reg_ome',
    label: '메톡시 (-OMe)',
    fragSmiles: '[U]OC',
    category: 'permeability',
    strategyTag: 'HBD 마스킹 / 중성 극성',
    strategyGroup: 'permeability',
    rationale: '수소결합 주개(HBD) 없이 극성과 전자공여 성질을 유지해 막/BBB 투과도에 유리합니다.',
  },
  {
    id: 'reg_nac_pip',
    label: 'N-아세틸 피페라진',
    fragSmiles: '[U]N1CCN(C(=O)C)CC1',
    category: 'herg',
    strategyTag: '염기성 중화 (hERG↓)',
    strategyGroup: 'permeability',
    rationale: '강염기성 아민의 양전하를 제거해 hERG·CYP2D6 위험을 낮추고 중성 극성을 부여합니다.',
  },
  {
    id: 'reg_dmac',
    label: 'N,N-디메틸아마이드 (-CONMe2)',
    fragSmiles: '[U]C(=O)N(C)C',
    category: 'hbd_masking',
    strategyTag: 'HBD 0 극성 아마이드',
    strategyGroup: 'permeability',
    rationale: 'HBD가 0인 3차 아마이드로 수용해도를 개선하면서도 PROTAC/고리형 펩타이드 막 투과도를 보호합니다.',
  },

  // ✂️ Simplify / Truncate / Magic Methyl
  {
    id: 'reg_me',
    label: '메틸 (-CH3 · 경량화/Magic Me)',
    fragSmiles: '[U]C',
    category: 'permeability',
    strategyTag: '경량화 / 매직 메틸',
    strategyGroup: 'simplify',
    rationale: '분자량과 회전결합을 줄이거나 입체 배향을 고정(Magic Methyl 효과)하는 최소 치환기입니다.',
  },
  {
    id: 'reg_truncate_h',
    label: '수소 치환 (-H · 치환기 제거/단순화)',
    fragSmiles: '',
    category: 'lipophilicity',
    strategyTag: '치환기 제거 (경량화)',
    strategyGroup: 'simplify',
    rationale: '선택한 치환기를 완전히 제거해 분자량(MW)·cLogP·회전결합을 줄인 단순화(Deconstruction) 대조군입니다.',
  },
];

interface TwoPointLinkerTemplate {
  id: string;
  label: string;
  linkerSmiles: string;
  symmetric: boolean;
  category: BottleneckKey;
  strategyTag: string;
  strategyGroup: Exclude<ModificationStrategyGroup, 'all'>;
  rationale: string;
}

const TWO_POINT_LINKER_LIBRARY: TwoPointLinkerTemplate[] = [
  // 🧬 Rigid 3D / PROTAC Linker Rigidification
  {
    id: 'lnk_piperazine',
    label: '1,4-피페라진 강직 링커',
    linkerSmiles: '[U]N1CCN([Th])CC1',
    symmetric: true,
    category: 'flexibility',
    strategyTag: 'PROTAC 강직화 (RotB↓)',
    strategyGroup: 'rigid_3d',
    rationale: '유연한 사슬을 1,4-피페라진으로 강직화해 회전결합(RotB)과 AbbVie MPS를 대폭 줄이고 수용해도도 개선합니다.',
  },
  {
    id: 'lnk_piperidine',
    label: '1,4-피페리딘 강직 링커',
    linkerSmiles: '[U]C1CCN([Th])CC1',
    symmetric: false,
    category: 'flexibility',
    strategyTag: 'PROTAC 강직화 (RotB↓)',
    strategyGroup: 'rigid_3d',
    rationale: '임상 경구 PROTAC(ARV-110 등)에서 가장 선호되는 피페리딘 강직 링커로 세포·경구 투과도를 끌어올립니다.',
  },
  {
    id: 'lnk_spiro33',
    label: '2,6-디아자스피로[3.3]헵탄 (스피로 링커)',
    linkerSmiles: '[U]N1CC2(C1)CN([Th])C2',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '스피로 3D 초강직 링커',
    strategyGroup: 'rigid_3d',
    rationale: '직선형 3D 스피로 링커로 회전결합을 최소화하면서 수용해도(Fsp3)와 삼차원 배향 정밀도를 높입니다.',
  },
  {
    id: 'lnk_spiro55',
    label: '3,9-디아자스피로[5.5]운데칸 (장축 스피로)',
    linkerSmiles: '[U]N1CCC2(CC1)CCN([Th])CC2',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '장축 PROTAC 스피로',
    strategyGroup: 'rigid_3d',
    rationale: '긴 PEG 사슬의 길이를 유지하면서도 회전 자유도를 제거한 장축 PROTAC 전용 스피로 링커입니다.',
  },
  {
    id: 'lnk_pip_co',
    label: '피페라진-카보닐 강직 링커',
    linkerSmiles: '[U]N1CCN(C(=O)[Th])CC1',
    symmetric: false,
    category: 'flexibility',
    strategyTag: '중성 강직 아마이드 링커',
    strategyGroup: 'rigid_3d',
    rationale: '피페라진 한쪽을 아마이드로 중화해 hERG 염기성 위험을 줄이면서 PROTAC 링커를 강직화합니다.',
  },
  {
    id: 'lnk_pip_ch2',
    label: '1,4-피페리딘-메틸렌 링커',
    linkerSmiles: '[U]C1CCN(C[Th])CC1',
    symmetric: false,
    category: 'flexibility',
    strategyTag: '반강직 PROTAC 링커',
    strategyGroup: 'rigid_3d',
    rationale: '피페리딘 고리에 메틸렌 힌지를 결합해 삼원복합체(Ternary Complex) 형성에 필요한 미세 유연성을 유지합니다.',
  },
  {
    id: 'lnk_alkyne',
    label: '알카인 선형 강직 링커 (-C≡C-)',
    linkerSmiles: '[U]C#C[Th]',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '선형 알카인 강직화',
    strategyGroup: 'rigid_3d',
    rationale: '회전결합 0개·HBD 0개·낮은 TPSA의 선형 강직 링커로 경구 PROTAC 및 매크로사이클 투과도에 매우 유리합니다.',
  },
  {
    id: 'lnk_bcp',
    label: '1,3-바이사이클로[1.1.1]펜탄 (1,3-BCP)',
    linkerSmiles: '[U]C12CC(C1)(C2)[Th]',
    symmetric: true,
    category: 'solubility',
    strategyTag: '3D p-페닐 등가체 (BCP)',
    strategyGroup: 'rigid_3d',
    rationale: '1,4-페닐렌 또는 링커 코어를 3D 포화 BCP로 교체해 평면성을 깨고 수용해도·대사 안정성을 향상시킵니다.',
  },
  {
    id: 'lnk_cyclohexane',
    label: '1,4-사이클로헥실 강직 스페이서',
    linkerSmiles: '[U]C1CCC([Th])CC1',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '3D 포화 스페이서',
    strategyGroup: 'rigid_3d',
    rationale: '방향족 고리 수를 줄이고 Fsp3를 높여 AbbVie MPS와 수용해도 균형을 개선합니다.',
  },
  {
    id: 'lnk_oxetane33',
    label: '3,3-옥세탄 스페이서',
    linkerSmiles: '[U]C1(COC1)[Th]',
    symmetric: true,
    category: 'solubility',
    strategyTag: '극성 3D 힌지',
    strategyGroup: 'rigid_3d',
    rationale: 'gem-디메틸/메틸렌 브릿지를 옥세탄으로 대체해 대사 안정성과 수용해도를 동시에 확보합니다.',
  },
  {
    id: 'lnk_cpr11',
    label: '1,1-사이클로프로필 힌지',
    linkerSmiles: '[U]C1(CC1)[Th]',
    symmetric: true,
    category: 'metabolism',
    strategyTag: '대사차단 메틸렌 등가체',
    strategyGroup: 'rigid_3d',
    rationale: '벤질/알킬 CH2 브릿지의 산화 대사를 차단하고 각도를 고정합니다.',
  },

  // 🎯 Permeability / HBD Masking (Cyclic Peptide & PROTAC Backbone!)
  {
    id: 'lnk_nme_amide',
    label: 'N-메틸 아마이드 (-C(=O)N(Me)-)',
    linkerSmiles: '[U]C(=O)N(C)[Th]',
    symmetric: false,
    category: 'hbd_masking',
    strategyTag: '아마이드 N-메틸화 (HBD↓)',
    strategyGroup: 'permeability',
    rationale: '고리형 펩타이드·PROTAC의 노출 아마이드 NH를 N-Me로 차폐해 탈수화 에너지를 낮추고 세포 투과도를 극대화합니다.',
  },
  {
    id: 'lnk_ester',
    label: '에스터 / 뎁시펩타이드 (-C(=O)O-)',
    linkerSmiles: '[U]C(=O)O[Th]',
    symmetric: false,
    category: 'hbd_masking',
    strategyTag: '뎁시펩타이드 (HBD 제거)',
    strategyGroup: 'permeability',
    rationale: '아마이드 NH를 에스터 산소(-O-)로 교체해 HBD를 제거하는 고리형 펩타이드 투과도 향상 전략입니다.',
  },
  {
    id: 'lnk_nme_amine',
    label: 'N-메틸 아민 브릿지 (-N(Me)-)',
    linkerSmiles: '[U]N(C)[Th]',
    symmetric: true,
    category: 'hbd_masking',
    strategyTag: 'NH 마스킹',
    strategyGroup: 'permeability',
    rationale: '2차 아민(-NH-)의 HBD를 제거해 막 투과도와 P-gp 배출 회피에 도움을 줍니다.',
  },
  {
    id: 'lnk_phenylene',
    label: '1,4-페닐렌 강직 코어',
    linkerSmiles: '[U]c1ccc([Th])cc1',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '강직 아릴 스페이서',
    strategyGroup: 'permeability',
    rationale: '유연한 사슬을 강직한 파라-페닐렌으로 대체해 회전결합을 줄이고 엔트로피 손실을 방지합니다.',
  },

  // 💧 Polar / Heteroaryl Core Hopping
  {
    id: 'lnk_25pyr',
    label: '2,5-피리딘 코어',
    linkerSmiles: '[U]c1ccc([Th])nc1',
    symmetric: false,
    category: 'solubility',
    strategyTag: '헤테로아릴 코어 호핑',
    strategyGroup: 'heteroatom',
    rationale: '중앙 코어에 피리딘 질소를 도입해 강직성을 유지하면서 cLogP를 낮추고 수용해도를 높입니다.',
  },
  {
    id: 'lnk_25pyrim',
    label: '2,5-피리미딘 코어',
    linkerSmiles: '[U]c1cnc([Th])nc1',
    symmetric: false,
    category: 'solubility',
    strategyTag: '이중질소 코어 호핑',
    strategyGroup: 'heteroatom',
    rationale: '높은 극성과 대사 저항성을 가진 피리미딘 스페이서로 지용성을 크게 낮춥니다.',
  },
  {
    id: 'lnk_so2',
    label: '설폰 브릿지 (-SO2-)',
    linkerSmiles: '[U]S(=O)(=O)[Th]',
    symmetric: true,
    category: 'solubility',
    strategyTag: '극성 설폰 링커',
    strategyGroup: 'polar',
    rationale: 'HBD를 추가하지 않으면서 cLogP를 낮추고 꺾인 3D 기하 구조를 제공하는 설폰 브릿지입니다.',
  },
  {
    id: 'lnk_ether',
    label: '에테르 브릿지 (-O-)',
    linkerSmiles: '[U]O[Th]',
    symmetric: true,
    category: 'permeability',
    strategyTag: '경량 중성 에테르',
    strategyGroup: 'polar',
    rationale: '아민/아마이드 링커를 중성 에테르로 교체해 HBD를 없애고 분자량을 경량화합니다.',
  },
  {
    id: 'lnk_peg1',
    label: '단축 PEG1 링커 (-CH2CH2OCH2CH2-)',
    linkerSmiles: '[U]CCOCC[Th]',
    symmetric: true,
    category: 'solubility',
    strategyTag: '극성 PEG 단축',
    strategyGroup: 'polar',
    rationale: '긴 PEG 사슬을 PEG1으로 단축해 수용해도는 유지하면서 회전결합(RotB)과 TPSA를 절감합니다.',
  },

  // 🛡️ Metabolic Blocking Linker
  {
    id: 'lnk_cf2',
    label: '디플루오로메틸렌 (-CF2-)',
    linkerSmiles: '[U]C(F)(F)[Th]',
    symmetric: true,
    category: 'metabolism',
    strategyTag: '브릿지 대사 차단',
    strategyGroup: 'metabolic',
    rationale: '벤질/알킬 메틸렌 브릿지를 -CF2-로 교체해 CYP 산화를 완벽히 차단하고 인접 아민 pKa를 낮춥니다.',
  },
  {
    id: 'lnk_f_phenylene',
    label: '2-플루오로-1,4-페닐렌',
    linkerSmiles: '[U]c1cc(F)c([Th])cc1',
    symmetric: false,
    category: 'metabolism',
    strategyTag: '불소화 아릴 코어',
    strategyGroup: 'metabolic',
    rationale: '강직 아릴 스페이서에 불소를 도입해 산화 대사를 억제하고 이면각(dihedral angle)을 미세 조절합니다.',
  },

  // ✂️ Contraction / Shortening
  {
    id: 'lnk_direct',
    label: '직접 결합 (링커 제거 / 수축)',
    linkerSmiles: '[U][Th]',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '링커 수축 (MW·RotB↓)',
    strategyGroup: 'simplify',
    rationale: '선택한 링커/스페이서를 제거해 양쪽 단위를 직접 연결함으로써 MW와 회전결합을 극소화합니다.',
  },
  {
    id: 'lnk_ch2',
    label: '메틸렌 단축 브릿지 (-CH2-)',
    linkerSmiles: '[U]C[Th]',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '1원자 단축 링커',
    strategyGroup: 'simplify',
    rationale: '긴 링커를 최소 1탄소 힌지로 단축해 분자량과 TPSA·RotB를 대폭 줄입니다.',
  },
  {
    id: 'lnk_eth',
    label: '에틸렌 단축 브릿지 (-CH2CH2-)',
    linkerSmiles: '[U]CC[Th]',
    symmetric: true,
    category: 'flexibility',
    strategyTag: '2원자 단축 링커',
    strategyGroup: 'simplify',
    rationale: '장축 PEG/알킬 링커를 2탄소 에틸렌으로 단축해 회전 자유도를 크게 낮춥니다.',
  },
];

const EXIT_VECTOR_RGROUPS: SinglePointTemplate[] = [
  { id: 'ev_f', label: '-F (불소 도입)', fragSmiles: '[U]F', category: 'metabolism', strategyTag: '대사 차단 (불소화)', strategyGroup: 'metabolic', rationale: '선택 위치에 불소를 도입해 입체 방해 없이 CYP 산화 대사를 차단하고 전자밀도를 조절합니다.' },
  { id: 'ev_cl', label: '-Cl (클로로 도입)', fragSmiles: '[U]Cl', category: 'metabolism', strategyTag: '할로겐 치환', strategyGroup: 'metabolic', rationale: '소수성 포켓 충전 및 할로겐 결합(Halogen bond) 가능성을 탐색합니다.' },
  { id: 'ev_cf3', label: '-CF3 (트리플루오로메틸)', fragSmiles: '[U]C(F)(F)F', category: 'metabolism', strategyTag: '강력 대사 차단', strategyGroup: 'metabolic', rationale: '대사 저항성과 소수성 상호작용을 높이는 불소화 치환기를 도입합니다.' },
  { id: 'ev_chf2', label: '-CHF2 (디플루오로메틸)', fragSmiles: '[U]C(F)F', category: 'metabolism', strategyTag: '약한 HBD 등가체', strategyGroup: 'metabolic', rationale: 'cLogP 상승을 최소화하며 약한 수소결합 주개 역할을 부여합니다.' },
  { id: 'ev_cn', label: '-CN (시아노 도입)', fragSmiles: '[U]C#N', category: 'lipophilicity', strategyTag: '선형 극성기 도입', strategyGroup: 'metabolic', rationale: '최소 입체 부피로 cLogP를 낮추고 전자밀도를 낮춰 대사 안정성을 개선합니다.' },
  { id: 'ev_me', label: '-CH3 (매직 메틸)', fragSmiles: '[U]C', category: 'permeability', strategyTag: 'Magic Methyl 탐색', strategyGroup: 'simplify', rationale: '선택 위치에 메틸기를 도입해 이면각 고정(Magic Methyl) 또는 HBD 마스킹 효과를 탐색합니다.' },
  { id: 'ev_ome', label: '-OCH3 (메톡시 도입)', fragSmiles: '[U]OC', category: 'permeability', strategyTag: '중성 극성기 도입', strategyGroup: 'permeability', rationale: 'HBD를 늘리지 않고 극성 상호작용과 전자공여 효과를 부여합니다.' },
  { id: 'ev_oh', label: '-OH (하이드록실 도입)', fragSmiles: '[U]O', category: 'solubility', strategyTag: '극성 OH 도입', strategyGroup: 'polar', rationale: '수용해도 개선 및 표적 단백질과의 추가 수소결합 형성 가능성을 탐색합니다.' },
  { id: 'ev_ch2oh', label: '-CH2OH (하이드록시메틸)', fragSmiles: '[U]CO', category: 'solubility', strategyTag: '가용화기 도입', strategyGroup: 'polar', rationale: '수용해도(LogS)를 개선하고 지용성(cLogP)을 낮추는 경량 극성 벡터입니다.' },
  { id: 'ev_so2me', label: '-SO2Me (메틸설폰)', fragSmiles: '[U]S(=O)(=O)C', category: 'solubility', strategyTag: '극성 설폰 도입', strategyGroup: 'polar', rationale: 'HBD 없이 강한 극성·수용해도 개선과 대사 차단 효과를 동시에 얻습니다.' },
  { id: 'ev_conh2', label: '-CONH2 (아마이드)', fragSmiles: '[U]C(=O)N', category: 'solubility', strategyTag: '극성 아마이드 벡터', strategyGroup: 'polar', rationale: '수소결합 네트워크 확장과 수용해도 개선을 위한 극성 성장 벡터입니다.' },
  { id: 'ev_morph', label: '모르폴린 도입', fragSmiles: '[U]N1CCOCC1', category: 'solubility', strategyTag: '용매노출 가용화 꼬리', strategyGroup: 'polar', rationale: '용매 노출 부위에 모르폴린을 부착해 hERG 부담 없이 수용해도를 끌어올립니다.' },
  { id: 'ev_thiomorph', label: '티오모르폴린 1,1-다이옥사이드', fragSmiles: '[U]N1CCS(=O)(=O)CC1', category: 'solubility', strategyTag: '중성 설폰 가용화', strategyGroup: 'polar', rationale: '양전하 없는 설폰 고리를 부착해 hERG 리스크 없이 수용해도를 크게 높입니다.' },
  { id: 'ev_oxetane', label: '옥세탄-3-일 (3D 성장)', fragSmiles: '[U]C1COC1', category: 'solubility', strategyTag: '3D 옥세탄 도입', strategyGroup: 'rigid_3d', rationale: 'Fsp3와 수용해도를 높이는 콤팩트 3D 옥세탄 치환기를 도입합니다.' },
  { id: 'ev_cpr', label: '사이클로프로필 (-cPr)', fragSmiles: '[U]C1CC1', category: 'metabolism', strategyTag: '3D 콤팩트 고리', strategyGroup: 'rigid_3d', rationale: '유연한 알킬기 대비 대사 안정적인 소형 3D 소수성 벡터를 도입합니다.' },
  { id: 'ev_pyrazole', label: '1-Me-피라졸 (헤테로아릴)', fragSmiles: '[U]c1cnn(C)c1', category: 'solubility', strategyTag: '5원 헤테로아릴 성장', strategyGroup: 'heteroatom', rationale: 'HBD를 늘리지 않고 방향족 상호작용과 극성을 확장하는 5원 헤테로고리 벡터입니다.' },
  { id: 'ev_4pyr', label: '4-피리딘 (헤테로아릴)', fragSmiles: '[U]c1ccncc1', category: 'lipophilicity', strategyTag: '6원 헤테로아릴 성장', strategyGroup: 'heteroatom', rationale: '수용해도 저하를 억제하면서 방향족 결합 면적을 확장합니다.' },
];

const NH_DECORATION_LIBRARY: SinglePointTemplate[] = [
  { id: 'nh_me', label: 'N-메틸화 (NH → N-Me)', fragSmiles: '[U]C', category: 'hbd_masking', strategyTag: 'HBD 마스킹 (N-Me)', strategyGroup: 'permeability', rationale: '노출된 N-H의 수소결합 주개(HBD)를 제거해 고리형 펩타이드·PROTAC·CNS 막 투과도를 극적으로 향상시킵니다.' },
  { id: 'nh_et', label: 'N-에틸화 (NH → N-Et)', fragSmiles: '[U]CC', category: 'hbd_masking', strategyTag: 'HBD 마스킹 (N-Et)', strategyGroup: 'permeability', rationale: 'N-H를 에틸기로 차폐하면서 주변 소수성 포켓 상호작용을 탐색합니다.' },
  { id: 'nh_ch2cf3', label: 'N-트리플루오로에틸 (-CH2CF3)', fragSmiles: '[U]CC(F)(F)F', category: 'herg', strategyTag: 'pKa 완화 + HBD 제거', strategyGroup: 'metabolic', rationale: '강한 전자끌개 β-불소화로 아민 염기성(pKa)과 hERG 위험을 낮추고 HBD도 동시에 제거합니다.' },
  { id: 'nh_ch2chf2', label: 'N-디플루오로에틸 (-CH2CHF2)', fragSmiles: '[U]CC(F)F', category: 'herg', strategyTag: '완만한 pKa 조절', strategyGroup: 'metabolic', rationale: '지용성 상승을 줄이면서 염기성 완화 및 대사 안정성을 확보합니다.' },
  { id: 'nh_ac', label: 'N-아세틸화 (-C(=O)Me)', fragSmiles: '[U]C(=O)C', category: 'herg', strategyTag: '염기성 중화 / 독성 완화', strategyGroup: 'permeability', rationale: '염기성/아닐린성 N-H를 중성 아마이드로 전환해 hERG·변이원성 리스크를 낮춥니다.' },
  { id: 'nh_so2me', label: 'N-메실화 (-SO2Me)', fragSmiles: '[U]S(=O)(=O)C', category: 'solubility', strategyTag: '설폰아마이드 전환', strategyGroup: 'polar', rationale: '중성 극성 설폰아마이드로 전환해 수용해도와 대사 안정성을 개선합니다.' },
  { id: 'nh_oxetane', label: 'N-옥세탄-3-일', fragSmiles: '[U]C1COC1', category: 'herg', strategyTag: '3D 옥세탄 pKa 완화', strategyGroup: 'rigid_3d', rationale: '옥세탄의 유도효과로 질소 pKa를 낮추고 Fsp3와 수용해도를 높입니다.' },
  { id: 'nh_cpr', label: 'N-사이클로프로필', fragSmiles: '[U]C1CC1', category: 'hbd_masking', strategyTag: '3D HBD 차폐', strategyGroup: 'rigid_3d', rationale: '콤팩트하고 대사에 강한 3D 고리로 N-H를 차폐합니다.' },
  { id: 'nh_ch2ch2oh', label: 'N-하이드록시에틸 (-CH2CH2OH)', fragSmiles: '[U]CCO', category: 'solubility', strategyTag: '가용화 측쇄 도입', strategyGroup: 'polar', rationale: '용매 노출 부위 N에 극성 하이드록시에틸 꼬리를 도입해 수용해도를 높입니다.' },
  { id: 'nh_ch2ch2ome', label: 'N-메톡시에틸 (-CH2CH2OMe)', fragSmiles: '[U]CCOC', category: 'permeability', strategyTag: 'HBD 없는 극성 측쇄', strategyGroup: 'permeability', rationale: 'HBD를 없애면서 수용해도와 투과도 균형을 맞추는 에테르 측쇄입니다.' },
  { id: 'nh_carbamate', label: '[프로드럭] N-에톡시카보닐 카바메이트 (-COOEt)', fragSmiles: '[U]C(=O)OCC', category: 'permeability', strategyTag: '프로드럭 · 에스터라제 활성화', strategyGroup: 'prodrug', rationale: 'Capecitabine/Dabigatran 전략: 염기성 아민/NH를 카바메이트 프로드럭으로 마스킹해 hERG·초회통과 대사를 완화하고 장 흡수율을 개선합니다.' },
];

function addUnique(
  out: RawGeneratedCandidate[],
  seen: Set<string>,
  parentCanon: string,
  cand: Omit<RawGeneratedCandidate, 'smiles'> & { smiles: string | null }
) {
  if (!cand.smiles || cand.smiles === parentCanon || seen.has(cand.smiles)) return;
  seen.add(cand.smiles);
  out.push({ ...cand, smiles: cand.smiles });
}

function mutateSingleAtom(
  parentMol: OCL.Molecule,
  atomIdx: number,
  newAtomicNo: number,
  charge = 0
): string | null {
  try {
    const copy = parentMol.getCompactCopy();
    copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
    copy.setAtomicNo(atomIdx, newAtomicNo);
    copy.setAtomCharge(atomIdx, charge);
    return validateAndCanonicalize(copy);
  } catch {
    return null;
  }
}

function decorateAtom(parentMol: OCL.Molecule, atomIdx: number, fragSmiles: string): string | null {
  try {
    const copy = parentMol.getCompactCopy();
    copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
    const ok = attachSinglePointFragment(copy, atomIdx, fragSmiles, OCL.Molecule.cBondTypeSingle);
    if (!ok) return null;
    return validateAndCanonicalize(copy);
  } catch {
    return null;
  }
}

function replaceSinglePoint(
  parentMol: OCL.Molecule,
  removeAtoms: number[],
  anchorIdx: number,
  fragSmiles: string,
  bondType: number = OCL.Molecule.cBondTypeSingle
): string | null {
  try {
    const copy = parentMol.getCompactCopy();
    copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
    const ok = attachSinglePointFragment(copy, anchorIdx, fragSmiles, bondType);
    if (!ok) return null;
    for (const rIdx of removeAtoms) copy.markAtomForDeletion(rIdx);
    copy.deleteMarkedAtomsAndBonds();
    return validateAndCanonicalize(copy);
  } catch {
    return null;
  }
}

/**
 * Generate a rich, diverse set of structural modification candidates targeted specifically
 * to the user-selected position (atom) or region (substituent, ring, linker, macrocycle segment).
 */
export function generateRegionCandidates(
  parentMol: OCL.Molecule,
  parentCanon: string,
  topology: RegionTopology
): RawGeneratedCandidate[] {
  const out: RawGeneratedCandidate[] = [];
  const seen = new Set<string>([parentCanon]);

  if (topology.kind === 'none') return out;

  // ---- CASE 1: SINGLE ATOM POSITION ----
  if (topology.kind === 'single_atom') {
    const idx = topology.selectedAtoms[0];
    const an = parentMol.getAtomicNo(idx);
    const deg = parentMol.getConnAtoms(idx);
    const impH = parentMol.getImplicitHydrogens(idx);
    const isArom = parentMol.isAromaticAtom(idx);

    // 1A. Terminal atom (degree 1): treat as substituent replacement OR double-bond carbonyl bioisostere
    if (deg === 1 && topology.cutBonds.length === 1) {
      const cut = topology.cutBonds[0];
      if (cut.bondOrder === 2) {
        // Double-bonded terminal atom (e.g. carbonyl =O)
        const dblOps: Array<{
          id: string;
          name: string;
          fn: () => string | null;
          cat: BottleneckKey;
          tag: string;
          group: Exclude<ModificationStrategyGroup, 'all'>;
          rat: string;
        }> = [
          {
            id: 'dbl_to_s',
            name: '카보닐(=O) → 티오카보닐(=S)',
            fn: () => mutateSingleAtom(parentMol, idx, 16),
            cat: 'permeability',
            tag: '티오아마이드 등가체',
            group: 'heteroatom',
            rat: '카보닐 산소를 황으로 치환해 수소결합 수용 강도와 TPSA를 낮추고 투과도를 탐색합니다.',
          },
          {
            id: 'dbl_to_nh',
            name: '카보닐(=O) → 이민(=NH)',
            fn: () => mutateSingleAtom(parentMol, idx, 7),
            cat: 'solubility',
            tag: '이민 전환',
            group: 'polar',
            rat: '수소결합 패턴을 전환해 수용해도와 표적 상호작용 변화를 탐색합니다.',
          },
          {
            id: 'dbl_to_cf2',
            name: '카보닐(=O) → 디플루오로메틸렌(-CF2-)',
            fn: () => {
              // Replace =O with two F atoms on anchor carbon
              try {
                const copy = parentMol.getCompactCopy();
                copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
                const f1 = copy.addAtom(9);
                const f2 = copy.addAtom(9);
                copy.addBond(cut.extAtom, f1);
                copy.addBond(cut.extAtom, f2);
                copy.markAtomForDeletion(idx);
                copy.deleteMarkedAtomsAndBonds();
                return validateAndCanonicalize(copy);
              } catch {
                return null;
              }
            },
            cat: 'metabolism',
            tag: 'CF2 카보닐 등가체',
            group: 'metabolic',
            rat: '카보닐을 대사 안정적이고 TPSA가 낮은 -CF2- 등가체로 치환합니다.',
          },
          {
            id: 'dbl_to_ch2',
            name: '카보닐(=O) → 환원 (-CH2-)',
            fn: () => replaceSinglePoint(parentMol, [idx], cut.extAtom, ''),
            cat: 'permeability',
            tag: '카보닐 환원 (TPSA↓)',
            group: 'simplify',
            rat: '카보닐 산소를 제거(환원)해 TPSA를 ~17 Å² 낮추고 막/BBB 투과도를 높입니다.',
          },
          {
            id: 'dbl_to_oh',
            name: '카보닐(=O) → 알코올 (-CH(OH)-)',
            fn: () => replaceSinglePoint(parentMol, [idx], cut.extAtom, '[U]O'),
            cat: 'solubility',
            tag: '3D 카보닐 환원',
            group: 'rigid_3d',
            rat: 'sp2 카보닐을 3D sp3 알코올로 환원해 Fsp3와 수용해도를 높입니다.',
          },
          {
            id: 'dbl_to_oxetane',
            name: '카보닐(=O) → 스피로-옥세탄 등가체',
            fn: () => {
              try {
                const copy = parentMol.getCompactCopy();
                copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
                const c1 = copy.addAtom(6);
                const o1 = copy.addAtom(8);
                const c2 = copy.addAtom(6);
                copy.addBond(cut.extAtom, c1);
                copy.addBond(c1, o1);
                copy.addBond(o1, c2);
                copy.addBond(c2, cut.extAtom);
                copy.markAtomForDeletion(idx);
                copy.deleteMarkedAtomsAndBonds();
                return validateAndCanonicalize(copy);
              } catch {
                return null;
              }
            },
            cat: 'solubility',
            tag: 'Carreira 옥세탄 카보닐 등가체',
            group: 'rigid_3d',
            rat: '카보닐의 쌍극자·수소결합 수용성을 모사하면서 대사·가수분해에 안정적인 3D 스피로 옥세탄으로 치환합니다.',
          },
        ];
        for (const op of dblOps) {
          addUnique(out, seen, parentCanon, {
            smiles: op.fn(),
            ruleId: `site_${op.id}`,
            ruleName: `[위치 #${idx + 1}] ${op.name}`,
            category: op.cat,
            strategyTag: op.tag,
            strategyGroup: op.group,
            sourceEngine: 'Region-Replace',
            rationale: op.rat,
          });
        }
        return out;
      }

      // Single-bonded terminal atom (e.g. -Cl, -CH3, -OH, -NH2, -F):
      // First offer H-decoration if it's -OH or -NH2 (e.g. OH -> OMe, NH2 -> NHAc)
      if (an === 8 && impH > 0) {
        // If this -OH is directly attached to phosphorus (P-OH of phosphoryl/phosphonate/phosphate),
        // return early so curated phosphoryl prodrug rules (Bis-POC/TDF, ProTide/TAF, Bis-POM, Bis-SATE, HepDirect) handle it cleanly!
        if (parentMol.getAtomicNo(cut.extAtom) === 15) {
          return out;
        }
        // Detect whether this -OH belongs to a carboxylic acid (-C(=O)OH)
        let isCarboxylicOh = false;
        if (parentMol.getAtomicNo(cut.extAtom) === 6) {
          for (let k = 0; k < parentMol.getConnAtoms(cut.extAtom); k++) {
            const nb = parentMol.getConnAtom(cut.extAtom, k);
            const b = parentMol.getConnBond(cut.extAtom, k);
            if (nb !== idx && parentMol.getAtomicNo(nb) === 8 && parentMol.getBondOrder(b) === 2) {
              isCarboxylicOh = true;
              break;
            }
          }
        }
        const isPhenolOh = parentMol.isAromaticAtom(cut.extAtom);
        const ohDecorations: Array<{
          id: string;
          label: string;
          frag: string;
          cat: BottleneckKey;
          tag: string;
          grp: Exclude<ModificationStrategyGroup, 'all'>;
          rat: string;
        }> = isCarboxylicOh
          ? [
              { id: 'cooh_et_pd', label: '[프로드럭 · 카복실산] 에틸 에스터 (-COOEt)', frag: '[U]CC', cat: 'permeability', tag: '프로드럭 · CES 활성화', grp: 'prodrug', rat: 'Enalapril/Oseltamivir 전략: pH 7.4 카복실산 음전하를 에틸 에스터로 마스킹해 경구/막 투과도를 크게 높이며, 간 에스터라제(CES)가 활성 모체로 방출합니다.' },
              { id: 'cooh_ipr_pd', label: '[프로드럭 · 카복실산] 이소프로필 에스터 (-COOiPr)', frag: '[U]C(C)C', cat: 'permeability', tag: '프로드럭 · CES 활성화', grp: 'prodrug', rat: '장내 조기 가수분해를 줄이면서 지용성 막 투과도를 높이는 분지형 에스터 프로드럭입니다.' },
              { id: 'cooh_pom_pd', label: '[프로드럭 · 카복실산] POM 이중 에스터 (-COOCH2OCOtBu)', frag: '[U]COC(=O)C(C)(C)C', cat: 'permeability', tag: '프로드럭 · 이중 에스터', grp: 'prodrug', rat: 'Pivampicillin 전략: 입체 장애가 큰 카복실산도 에스터라제로 신속히 모체 산을 방출하는 고투과 POM 프로드럭입니다.' },
              { id: 'cooh_medox_pd', label: '[프로드럭 · 카복실산] 메독소밀 에스터 (Olmesartan형)', frag: '[U]Cc1oc(=O)oc1C', cat: 'permeability', tag: '프로드럭 · 메독소밀', grp: 'prodrug', rat: 'Olmesartan medoxomil 전략: 환형 다이옥솔론 에스터로 경구 흡수율을 높이고 흡수 직후 활성 산으로 신속 전환합니다.' },
              { id: 'oh_ome', label: '메틸 에스터 (-COOMe)', frag: '[U]C', cat: 'permeability', tag: '음이온 중화', grp: 'permeability', rat: '카복실산 음이온을 중화해 막/BBB 투과도를 높입니다.' },
            ]
          : isPhenolOh
          ? [
              { id: 'oh_isobut_pd', label: '[프로드럭 · 페놀] 이소부티릴 에스터 (-OC(=O)iPr)', frag: '[U]C(=O)C(C)C', cat: 'permeability', tag: '프로드럭 · 포합/HBD 차단', grp: 'prodrug', rat: '페놀 -OH의 빠른 1차 통과 글루쿠론산/황산 포합과 HBD를 에스터로 마스킹해 경구 투과도를 개선하고 에스터라제로 모체 페놀을 방출합니다.' },
              { id: 'oh_carbam_pd', label: '[프로드럭 · 페놀] 디메틸카바메이트 (-OC(=O)NMe2)', frag: '[U]C(=O)N(C)C', cat: 'metabolism', tag: '프로드럭 · 지속 방출', grp: 'prodrug', rat: 'Bambuterol 전략: 페놀 -OH의 초회통과 대사를 차단하고 혈장 BChE로 서서히 활성형을 방출합니다.' },
              { id: 'oh_ome', label: 'O-메틸화 (-OH → -OMe)', frag: '[U]C', cat: 'permeability', tag: 'HBD 마스킹', grp: 'permeability', rat: '페놀 HBD를 메틸화해 막/BBB 투과도를 높이고 포합 대사를 차단합니다.' },
              { id: 'oh_ochf2', label: 'O-디플루오로메틸 (-OCHF2)', frag: '[U]C(F)F', cat: 'metabolism', tag: 'HBD 제거+대사차단', grp: 'metabolic', rat: 'OH를 OCHF2로 차폐해 글루쿠론산 포합과 O-탈메틸화를 동시에 방지합니다.' },
              { id: 'oh_oxet', label: 'O-옥세탄 에테르', frag: '[U]C1COC1', cat: 'solubility', tag: '3D 에테르 전환', grp: 'rigid_3d', rat: 'OH를 극성 3D 옥세탄 에테르로 전환해 수용해도와 투과도를 개선합니다.' },
            ]
          : [
              { id: 'oh_valine_pd', label: '[프로드럭 · 알코올] L-발린 에스터 (PEPT1 수송체)', frag: '[U]C(=O)[C@H](N)C(C)C', cat: 'permeability', tag: '프로드럭 · PEPT1 능동수송', grp: 'prodrug', rat: 'Valacyclovir 전략: 장내 PEPT1 펩타이드 수송체를 활용해 경구 생체이용률과 수용해도를 동시에 향상시키며 에스터라제로 원 약물을 방출합니다.' },
              { id: 'oh_isobut_pd', label: '[프로드럭 · 알코올] 이소부티릴 에스터 (-OC(=O)iPr)', frag: '[U]C(=O)C(C)C', cat: 'permeability', tag: '프로드럭 · HBD/포합 마스킹', grp: 'prodrug', rat: 'Molnupiravir 전략: -OH의 HBD와 Phase II 포합 대사를 일시 마스킹해 경구 막 투과도를 높인 뒤 에스터라제로 활성형을 방출합니다.' },
              { id: 'oh_succ_pd', label: '[프로드럭 · 알코올] 헤미석시네이트 (IV/가용화)', frag: '[U]C(=O)CCC(=O)O', cat: 'solubility', tag: '프로드럭 · 에스터라제 활성화', grp: 'prodrug', rat: 'Methylprednisolone succinate 전략: 난용성 알코올의 수용성 제형화·경구/주사 용해도를 개선합니다.' },
              { id: 'oh_ome', label: 'O-메틸화 (-OH → -OMe)', frag: '[U]C', cat: 'permeability', tag: 'HBD 마스킹', grp: 'permeability', rat: '하이드록실 HBD를 메틸화해 막/BBB 투과도를 높이고 포합 대사를 차단합니다.' },
              { id: 'oh_ochf2', label: 'O-디플루오로메틸 (-OCHF2)', frag: '[U]C(F)F', cat: 'metabolism', tag: 'HBD 제거+대사차단', grp: 'metabolic', rat: 'OH를 OCHF2로 차폐해 글루쿠론산 포합과 O-탈메틸화를 동시에 방지합니다.' },
              { id: 'oh_oxet', label: 'O-옥세탄 에테르', frag: '[U]C1COC1', cat: 'solubility', tag: '3D 에테르 전환', grp: 'rigid_3d', rat: 'OH를 극성 3D 옥세탄 에테르로 전환해 수용해도와 투과도를 개선합니다.' },
            ];
        for (const t of ohDecorations) {
          addUnique(out, seen, parentCanon, {
            smiles: decorateAtom(parentMol, idx, t.frag),
            ruleId: `site_${t.id}`,
            ruleName: `[위치 #${idx + 1}] ${t.label}`,
            category: t.cat,
            strategyTag: t.tag,
            strategyGroup: t.grp,
            sourceEngine: 'Site-RGroup',
            rationale: t.rat,
          });
        }
      } else if (an === 7 && impH > 0) {
        for (const t of NH_DECORATION_LIBRARY) {
          addUnique(out, seen, parentCanon, {
            smiles: decorateAtom(parentMol, idx, t.fragSmiles),
            ruleId: `site_${t.id}`,
            ruleName: `[위치 #${idx + 1}] ${t.label}`,
            category: t.category,
            strategyTag: t.strategyTag,
            strategyGroup: t.strategyGroup,
            sourceEngine: 'Site-RGroup',
            rationale: t.rationale,
          });
        }
      }

      // Full diverse replacement of the terminal atom at its anchor
      for (const t of TERMINAL_REPLACE_LIBRARY) {
        addUnique(out, seen, parentCanon, {
          smiles: replaceSinglePoint(parentMol, [idx], cut.extAtom, t.fragSmiles),
          ruleId: `site_${t.id}`,
          ruleName: `[위치 #${idx + 1}] → ${t.label}`,
          category: t.category,
          strategyTag: t.strategyTag,
          strategyGroup: t.strategyGroup,
          sourceEngine: 'Region-Replace',
          rationale: t.rationale,
          mmpEvidence: t.mmpEvidence,
        });
      }
      return out;
    }

    // 1B. Interior Aromatic C-H: N-Scan + full Exit-Vector R-group growth
    if (isArom && an === 6 && impH > 0) {
      addUnique(out, seen, parentCanon, {
        smiles: mutateSingleAtom(parentMol, idx, 7),
        ruleId: 'site_n_scan',
        ruleName: `[위치 #${idx + 1}] 방향족 C-H → N (피리딘/헤테로아릴 N-스캔)`,
        category: 'lipophilicity',
        strategyTag: 'N-스캔 (cLogP ↓)',
        strategyGroup: 'heteroatom',
        sourceEngine: 'Site-RGroup',
        rationale: '선택한 방향족 탄소를 질소(N)로 치환(N-스캔)해 크기 변화 없이 cLogP를 낮추고 수용해도와 대사 안정성을 높입니다.',
      });
      for (const ev of EXIT_VECTOR_RGROUPS) {
        addUnique(out, seen, parentCanon, {
          smiles: decorateAtom(parentMol, idx, ev.fragSmiles),
          ruleId: `site_${ev.id}`,
          ruleName: `[위치 #${idx + 1}] Exit Vector: ${ev.label}`,
          category: ev.category,
          strategyTag: ev.strategyTag,
          strategyGroup: ev.strategyGroup,
          sourceEngine: 'Site-RGroup',
          rationale: ev.rationale,
        });
      }
      return out;
    }

    // 1C. Interior Aromatic N: De-aza scan (N -> CH, C-F, C-CN, C-OMe)
    if (isArom && an === 7 && deg === 2 && impH === 0) {
      const chSmi = mutateSingleAtom(parentMol, idx, 6);
      addUnique(out, seen, parentCanon, {
        smiles: chSmi,
        ruleId: 'site_deaza_ch',
        ruleName: `[위치 #${idx + 1}] 방향족 N → CH (탈질소/지용성 보정)`,
        category: 'permeability',
        strategyTag: 'C-H 역치환 (TPSA↓)',
        strategyGroup: 'permeability',
        sourceEngine: 'Site-RGroup',
        rationale: '헤테로아릴 질소를 탄소로 되돌려 TPSA를 낮추고 막/BBB 투과도를 조절합니다.',
      });
      for (const ev of EXIT_VECTOR_RGROUPS.slice(0, 8)) {
        try {
          const copy = parentMol.getCompactCopy();
          copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
          copy.setAtomicNo(idx, 6);
          if (attachSinglePointFragment(copy, idx, ev.fragSmiles)) {
            addUnique(out, seen, parentCanon, {
              smiles: validateAndCanonicalize(copy),
              ruleId: `site_deaza_${ev.id}`,
              ruleName: `[위치 #${idx + 1}] N → C(${ev.label})`,
              category: ev.category,
              strategyTag: ev.strategyTag,
              strategyGroup: ev.strategyGroup,
              sourceEngine: 'Site-RGroup',
              rationale: ev.rationale,
            });
          }
        } catch {
          // skip
        }
      }
      return out;
    }

    // 1D. Interior N-H (Amide NH, Secondary Amine, Peptide Backbone NH!)
    if (an === 7 && impH > 0) {
      for (const nh of NH_DECORATION_LIBRARY) {
        addUnique(out, seen, parentCanon, {
          smiles: decorateAtom(parentMol, idx, nh.fragSmiles),
          ruleId: `site_${nh.id}`,
          ruleName: `[위치 #${idx + 1}] ${nh.label}`,
          category: nh.category,
          strategyTag: nh.strategyTag,
          strategyGroup: nh.strategyGroup,
          sourceEngine: 'Site-RGroup',
          rationale: nh.rationale,
        });
      }
      // Also offer NH -> O (depsipeptide / ether!) and NH -> CH2 (carbon swap)
      addUnique(out, seen, parentCanon, {
        smiles: mutateSingleAtom(parentMol, idx, 8),
        ruleId: 'site_nh_to_o',
        ruleName: `[위치 #${idx + 1}] -NH- → -O- (에스터/에테르 · HBD 제거)`,
        category: 'hbd_masking',
        strategyTag: '뎁시펩타이드/에테르 (HBD↓)',
        strategyGroup: 'heteroatom',
        sourceEngine: 'Site-RGroup',
        rationale: 'NH를 산소(-O-)로 치환해 HBD를 없애고(뎁시펩타이드/에테르화) 막 투과도와 hERG 안전성을 개선합니다.',
      });
      addUnique(out, seen, parentCanon, {
        smiles: mutateSingleAtom(parentMol, idx, 6),
        ruleId: 'site_nh_to_ch2',
        ruleName: `[위치 #${idx + 1}] -NH- → -CH2- (탄소 치환)`,
        category: 'permeability',
        strategyTag: 'TPSA·HBD 축소',
        strategyGroup: 'simplify',
        sourceEngine: 'Site-RGroup',
        rationale: '질소를 탄소로 치환해 TPSA와 HBD를 동시에 줄입니다.',
      });
      return out;
    }

    // 1E. Interior Tertiary N or Ether O (e.g. Piperazine N, PEG Oxygen!)
    if ((an === 7 || an === 8) && !isArom && impH === 0) {
      const swaps: Array<{ id: string; name: string; fn: () => string | null; cat: BottleneckKey; tag: string; grp: Exclude<ModificationStrategyGroup, 'all'>; rat: string }> = [
        {
          id: 'het_to_ch',
          name: `${an === 7 ? '3차 아민 N' : '에테르 O'} → 탄소 (CH/CH2)`,
          fn: () => mutateSingleAtom(parentMol, idx, 6),
          cat: 'herg',
          tag: an === 7 ? '염기성 제거 (hERG↓)' : 'TPSA 축소',
          grp: 'simplify',
          rat: an === 7 ? '염기성 질소를 탄소로 교체해 양전하와 hERG/CYP2D6 위험을 제거합니다.' : '에테르 산소를 메틸렌으로 치환해 TPSA를 낮춥니다.',
        },
        {
          id: 'het_to_o',
          name: '헤테로원자 → 산소 (-O-)',
          fn: () => (deg === 2 ? mutateSingleAtom(parentMol, idx, 8) : null),
          cat: 'herg',
          tag: '에테르/모르폴린화',
          grp: 'heteroatom',
          rat: '산소 치환으로 중성 극성 및 hERG 완화 효과를 얻습니다.',
        },
        {
          id: 'het_to_nh',
          name: '헤테로원자 → 아민 (-NH-)',
          fn: () => (deg === 2 ? mutateSingleAtom(parentMol, idx, 7) : null),
          cat: 'solubility',
          tag: '극성 아민 도입',
          grp: 'polar',
          rat: '아민 치환으로 극성과 수소결합 상호작용을 부여합니다.',
        },
        {
          id: 'het_to_nme',
          name: '에테르(-O-) → N-메틸아민(-N(Me)-)',
          fn: () => {
            if (deg !== 2) return null;
            try {
              const copy = parentMol.getCompactCopy();
              copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
              copy.setAtomicNo(idx, 7);
              attachSinglePointFragment(copy, idx, '[U]C');
              return validateAndCanonicalize(copy);
            } catch {
              return null;
            }
          },
          cat: 'solubility',
          tag: 'HBD 없는 3차 아민',
          grp: 'heteroatom',
          rat: 'HBD를 늘리지 않으면서 수용해도를 조절합니다.',
        },
        {
          id: 'het_to_cf2',
          name: '2가 원자 → 디플루오로메틸렌 (-CF2-)',
          fn: () => {
            if (deg !== 2) return null;
            try {
              const copy = parentMol.getCompactCopy();
              copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
              copy.setAtomicNo(idx, 6);
              const f1 = copy.addAtom(9);
              const f2 = copy.addAtom(9);
              copy.addBond(idx, f1);
              copy.addBond(idx, f2);
              return validateAndCanonicalize(copy);
            } catch {
              return null;
            }
          },
          cat: 'metabolism',
          tag: '대사 차단 (-CF2-)',
          grp: 'metabolic',
          rat: '대사 저항성이 높고 약한 극성을 띠는 -CF2-로 교체합니다.',
        },
        {
          id: 'het_to_so2',
          name: '2가 원자 → 설폰 (-SO2-)',
          fn: () => {
            if (deg !== 2) return null;
            try {
              const copy = parentMol.getCompactCopy();
              copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
              copy.setAtomicNo(idx, 16);
              const o1 = copy.addAtom(8);
              const o2 = copy.addAtom(8);
              const b1 = copy.addBond(idx, o1);
              const b2 = copy.addBond(idx, o2);
              copy.setBondType(b1, OCL.Molecule.cBondTypeDouble);
              copy.setBondType(b2, OCL.Molecule.cBondTypeDouble);
              return validateAndCanonicalize(copy);
            } catch {
              return null;
            }
          },
          cat: 'herg',
          tag: '중성 설폰 (hERG↓·LogS↑)',
          grp: 'polar',
          rat: '중성 고극성 설폰(-SO2-)으로 교체해 hERG 위험을 없애고 수용해도를 높입니다.',
        },
        {
          id: 'het_to_c_f',
          name: '3가 질소(N) → C-F (비염기성 불소화 탄소)',
          fn: () => {
            if (deg !== 3) return null;
            try {
              const copy = parentMol.getCompactCopy();
              copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
              copy.setAtomicNo(idx, 6);
              const f = copy.addAtom(9);
              copy.addBond(idx, f);
              return validateAndCanonicalize(copy);
            } catch {
              return null;
            }
          },
          cat: 'herg',
          tag: 'N → C-F (hERG 해소)',
          grp: 'metabolic',
          rat: '염기성 3차 질소를 비염기성 불소화 탄소(C-F)로 교체해 hERG·CYP2D6 저해를 해소합니다.',
        },
        {
          id: 'het_to_c_oh',
          name: '3가 질소(N) → C-OH (비염기성 극성 탄소)',
          fn: () => {
            if (deg !== 3) return null;
            try {
              const copy = parentMol.getCompactCopy();
              copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
              copy.setAtomicNo(idx, 6);
              const o = copy.addAtom(8);
              copy.addBond(idx, o);
              return validateAndCanonicalize(copy);
            } catch {
              return null;
            }
          },
          cat: 'herg',
          tag: 'N → C-OH (중성 극성)',
          grp: 'polar',
          rat: '양전하를 없애면서도 극성과 수용해도를 유지하는 중성 알코올 탄소로 교체합니다.',
        },
      ];
      for (const s of swaps) {
        addUnique(out, seen, parentCanon, {
          smiles: s.fn(),
          ruleId: `site_${s.id}`,
          ruleName: `[위치 #${idx + 1}] ${s.name}`,
          category: s.cat,
          strategyTag: s.tag,
          strategyGroup: s.grp,
          sourceEngine: 'Site-RGroup',
          rationale: s.rat,
        });
      }
      return out;
    }

    // 1F. Interior Aliphatic CH2 / CH (Linker methylene, ring CH2, chiral alpha-carbon!)
    if (an === 6 && !isArom && impH > 0) {
      if (deg === 2 && impH >= 2) {
        // Atom swaps on -CH2-
        const ch2Swaps: Array<{ id: string; name: string; fn: () => string | null; cat: BottleneckKey; tag: string; grp: Exclude<ModificationStrategyGroup, 'all'>; rat: string }> = [
          { id: 'ch2_to_o', name: '-CH2- → -O- (에테르 치환)', fn: () => mutateSingleAtom(parentMol, idx, 8), cat: 'solubility', tag: '극성 에테르 (cLogP↓)', grp: 'heteroatom', rat: '메틸렌을 산소로 치환해 cLogP를 ~1.2 낮추고 수용해도를 개선합니다.' },
          { id: 'ch2_to_nh', name: '-CH2- → -NH- (아민 치환)', fn: () => mutateSingleAtom(parentMol, idx, 7), cat: 'solubility', tag: '극성 아민 치환', grp: 'polar', rat: '메틸렌을 아민으로 교체해 수용해도와 수소결합 잠재력을 높입니다.' },
          {
            id: 'ch2_to_cf2',
            name: '-CH2- → -CF2- (gem-디플루오로 대사차단)',
            fn: () => {
              try {
                const copy = parentMol.getCompactCopy();
                copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
                copy.addBond(idx, copy.addAtom(9));
                copy.addBond(idx, copy.addAtom(9));
                return validateAndCanonicalize(copy);
              } catch {
                return null;
              }
            },
            cat: 'metabolism',
            tag: 'gem-CF2 대사 차단',
            grp: 'metabolic',
            rat: '산화 취약 메틸렌을 gem-디플루오로(-CF2-)로 교체해 CYP 산화를 차단하고 인접 아민 pKa를 낮춥니다.',
          },
          {
            id: 'ch2_to_co',
            name: '-CH2- → -C(=O)- (카보닐/락탐화)',
            fn: () => {
              try {
                const copy = parentMol.getCompactCopy();
                copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
                const o = copy.addAtom(8);
                const b = copy.addBond(idx, o);
                copy.setBondType(b, OCL.Molecule.cBondTypeDouble);
                return validateAndCanonicalize(copy);
              } catch {
                return null;
              }
            },
            cat: 'herg',
            tag: '카보닐/락탐 도입 (pKa↓)',
            grp: 'polar',
            rat: '인접 아민 옆에 카보닐을 도입(락탐/아마이드화)해 염기성과 hERG 독성을 크게 낮춥니다.',
          },
          {
            id: 'ch2_to_spiro_oxetane',
            name: '-CH2- → 스피로-옥세탄 (3D 강직·극성)',
            fn: () => {
              try {
                const copy = parentMol.getCompactCopy();
                copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
                const c1 = copy.addAtom(6);
                const o1 = copy.addAtom(8);
                const c2 = copy.addAtom(6);
                copy.addBond(idx, c1);
                copy.addBond(c1, o1);
                copy.addBond(o1, c2);
                copy.addBond(c2, idx);
                return validateAndCanonicalize(copy);
              } catch {
                return null;
              }
            },
            cat: 'solubility',
            tag: '스피로-옥세탄 3D 도입',
            grp: 'rigid_3d',
            rat: '메틸렌 자리에 3D 스피로 옥세탄을 도입해 CYP 산화를 차단하고 수용해도·Fsp3를 개선합니다.',
          },
          {
            id: 'ch2_to_spiro_cpr',
            name: '-CH2- → 스피로-사이클로프로필 (3D 대사차단)',
            fn: () => {
              try {
                const copy = parentMol.getCompactCopy();
                copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
                const c1 = copy.addAtom(6);
                const c2 = copy.addAtom(6);
                copy.addBond(idx, c1);
                copy.addBond(c1, c2);
                copy.addBond(c2, idx);
                return validateAndCanonicalize(copy);
              } catch {
                return null;
              }
            },
            cat: 'metabolism',
            tag: '스피로-cPr 강직·대사차단',
            grp: 'rigid_3d',
            rat: '벤질/링커 메틸렌에 스피로 사이클로프로필을 도입해 산화를 막고 배향을 고정합니다.',
          },
        ];
        for (const s of ch2Swaps) {
          addUnique(out, seen, parentCanon, {
            smiles: s.fn(),
            ruleId: `site_${s.id}`,
            ruleName: `[위치 #${idx + 1}] ${s.name}`,
            category: s.cat,
            strategyTag: s.tag,
            strategyGroup: s.grp,
            sourceEngine: 'Site-RGroup',
            rationale: s.rat,
          });
        }
      }

      // Branching R-groups on CH2/CH
      for (const ev of EXIT_VECTOR_RGROUPS.slice(0, 12)) {
        addUnique(out, seen, parentCanon, {
          smiles: decorateAtom(parentMol, idx, ev.fragSmiles),
          ruleId: `site_br_${ev.id}`,
          ruleName: `[위치 #${idx + 1}] 분지 도입: ${ev.label}`,
          category: ev.category,
          strategyTag: ev.strategyTag,
          strategyGroup: ev.strategyGroup,
          sourceEngine: 'Site-RGroup',
          rationale: ev.rationale,
        });
      }
    }
    return out;
  }

  // ---- CASE 2: 1-ATTACHMENT TERMINAL GROUP / RING / SUBSTITUENT REGION ----
  if (topology.kind === 'terminal_group' && topology.cutBonds.length === 1) {
    // If user selected a phosphoryl/phosphonate (-PO3H2) group, defer cleanly to the curated phosphoryl prodrug suite
    // (Bis-POC/TDF, ProTide/TAF, Bis-POM, Bis-SATE, HepDirect, Diethyl, Bis-Ala) instead of deleting the pharmacophore!
    if (
      topology.selectedAtoms.length <= 5 &&
      topology.selectedAtoms.some((i) => parentMol.getAtomicNo(i) === 15)
    ) {
      return out;
    }
    const cut = topology.cutBonds[0];
    if (cut.bondOrder === 1) {
      // 2A. Full diverse replacement library at external anchor
      for (const t of TERMINAL_REPLACE_LIBRARY) {
        addUnique(out, seen, parentCanon, {
          smiles: replaceSinglePoint(parentMol, topology.selectedAtoms, cut.extAtom, t.fragSmiles),
          ruleId: `reg_${t.id}`,
          ruleName: `[영역 교체] → ${t.label}`,
          category: t.category,
          strategyTag: t.strategyTag,
          strategyGroup: t.strategyGroup,
          sourceEngine: t.mmpEvidence ? 'MMP-Empirical' : 'Region-Replace',
          rationale: t.rationale,
          mmpEvidence: t.mmpEvidence,
        });
      }

      // 2B. Also offer subtle in-place edits inside the selected terminal ring (e.g. N-scan & para-F/CN/SO2Me!)
      const aromCHs = topology.selectedAtoms.filter(
        (i) => parentMol.isAromaticAtom(i) && parentMol.getAtomicNo(i) === 6 && parentMol.getImplicitHydrogens(i) > 0
      );
      if (aromCHs.length > 0) {
        for (const aIdx of aromCHs.slice(0, 3)) {
          addUnique(out, seen, parentCanon, {
            smiles: mutateSingleAtom(parentMol, aIdx, 7),
            ruleId: `reg_in_nscan_${aIdx}`,
            ruleName: `[영역 내 N-스캔 #${aIdx + 1}] 방향족 C-H → N (피리딘화)`,
            category: 'lipophilicity',
            strategyTag: '영역 내 N-스캔',
            strategyGroup: 'heteroatom',
            sourceEngine: 'Site-RGroup',
            rationale: '선택한 방향족 고리 골격을 유지한 채 특정 위치에 질소를 도입해 cLogP와 수용해도를 개선합니다.',
          });
        }
        // Subtle F / CN / SO2Me decoration on first open aromatic position in region
        const repAtom = aromCHs[Math.floor(aromCHs.length / 2)];
        for (const evId of ['ev_f', 'ev_cn', 'ev_so2me']) {
          const ev = EXIT_VECTOR_RGROUPS.find((e) => e.id === evId);
          if (ev) {
            addUnique(out, seen, parentCanon, {
              smiles: decorateAtom(parentMol, repAtom, ev.fragSmiles),
              ruleId: `reg_in_${ev.id}`,
              ruleName: `[영역 내 치환 #${repAtom + 1}] ${ev.label}`,
              category: ev.category,
              strategyTag: ev.strategyTag,
              strategyGroup: ev.strategyGroup,
              sourceEngine: 'Site-RGroup',
              rationale: ev.rationale,
            });
          }
        }
      }
    }
    return out;
  }

  // ---- CASE 3: 2-ATTACHMENT LINKER / BRIDGE / CENTRAL CORE / MACROCYCLE SEGMENT ----
  if (topology.kind === 'linker_bridge' && topology.anchorAtoms.length === 2) {
    const [anchorA, anchorB] = topology.anchorAtoms;
    for (const lnk of TWO_POINT_LINKER_LIBRARY) {
      const smi1 = replaceTwoPointRegion(parentMol, topology.selectedAtoms, anchorA, anchorB, lnk.linkerSmiles);
      addUnique(out, seen, parentCanon, {
        smiles: smi1,
        ruleId: `lnk_${lnk.id}`,
        ruleName: `[링커/코어 교체] → ${lnk.label}`,
        category: lnk.category,
        strategyTag: lnk.strategyTag,
        strategyGroup: lnk.strategyGroup,
        sourceEngine: 'Linker-Hop',
        rationale: lnk.rationale,
      });
      if (!lnk.symmetric) {
        const smi2 = replaceTwoPointRegion(parentMol, topology.selectedAtoms, anchorB, anchorA, lnk.linkerSmiles);
        addUnique(out, seen, parentCanon, {
          smiles: smi2,
          ruleId: `lnk_${lnk.id}_rev`,
          ruleName: `[링커/코어 교체 · 역배향] → ${lnk.label}`,
          category: lnk.category,
          strategyTag: `${lnk.strategyTag} (역배향)`,
          strategyGroup: lnk.strategyGroup,
          sourceEngine: 'Linker-Hop',
          rationale: `${lnk.rationale} (반대 방향 연결 이성질체)`,
        });
      }
    }
    return out;
  }

  // ---- CASE 4: GENERAL MULTI-ATTACHMENT REGION ----
  // Apply targeted N-scan, fluorination, N-methylation, and heteroatom swaps across atoms inside the selected region
  const aromCH = topology.selectedAtoms.filter(
    (i) => parentMol.isAromaticAtom(i) && parentMol.getAtomicNo(i) === 6 && parentMol.getImplicitHydrogens(i) > 0
  );
  const nhAtoms = topology.selectedAtoms.filter((i) => parentMol.getAtomicNo(i) === 7 && parentMol.getImplicitHydrogens(i) > 0);
  const ohAtoms = topology.selectedAtoms.filter((i) => parentMol.getAtomicNo(i) === 8 && parentMol.getImplicitHydrogens(i) > 0);
  const ch2Atoms = topology.selectedAtoms.filter(
    (i) => !parentMol.isAromaticAtom(i) && parentMol.getAtomicNo(i) === 6 && parentMol.getConnAtoms(i) === 2 && parentMol.getImplicitHydrogens(i) >= 2
  );

  for (const aIdx of nhAtoms.slice(0, 4)) {
    for (const nhId of ['nh_me', 'nh_ch2cf3', 'nh_ac', 'nh_oxetane']) {
      const nh = NH_DECORATION_LIBRARY.find((t) => t.id === nhId);
      if (nh) {
        addUnique(out, seen, parentCanon, {
          smiles: decorateAtom(parentMol, aIdx, nh.fragSmiles),
          ruleId: `mreg_${nh.id}_${aIdx}`,
          ruleName: `[영역 내 #${aIdx + 1}] ${nh.label}`,
          category: nh.category,
          strategyTag: nh.strategyTag,
          strategyGroup: nh.strategyGroup,
          sourceEngine: 'Site-RGroup',
          rationale: nh.rationale,
        });
      }
    }
    addUnique(out, seen, parentCanon, {
      smiles: mutateSingleAtom(parentMol, aIdx, 8),
      ruleId: `mreg_nh_o_${aIdx}`,
      ruleName: `[영역 내 #${aIdx + 1}] -NH- → -O- (HBD 제거)`,
      category: 'hbd_masking',
      strategyTag: '뎁시펩타이드/에테르',
      strategyGroup: 'heteroatom',
      sourceEngine: 'Site-RGroup',
      rationale: '선택 영역의 노출 NH를 산소로 치환해 HBD를 줄이고 막 투과도를 높입니다.',
    });
  }

  for (const aIdx of ohAtoms.slice(0, 3)) {
    // Skip phosphorus-bound OH here (handled by dedicated Bis-POC/ProTide/Bis-POM phosphoryl prodrug rules!)
    if (parentMol.getConnAtoms(aIdx) === 1 && parentMol.getAtomicNo(parentMol.getConnAtom(aIdx, 0)) === 15) {
      continue;
    }
    addUnique(out, seen, parentCanon, {
      smiles: decorateAtom(parentMol, aIdx, '[U]C(=O)C(C)C'),
      ruleId: `mreg_oh_isobut_${aIdx}`,
      ruleName: `[영역 내 #${aIdx + 1}] [프로드럭] -OH → 이소부티릴 에스터 (HBD/포합 마스킹)`,
      category: 'permeability',
      strategyTag: '프로드럭 · CES 활성화',
      strategyGroup: 'prodrug',
      sourceEngine: 'Site-RGroup',
      rationale: '선택 영역의 -OH를 이소부티릴 에스터 프로드럭으로 마스킹해 HBD와 1차 통과 포합 대사를 줄입니다.',
    });
    addUnique(out, seen, parentCanon, {
      smiles: decorateAtom(parentMol, aIdx, '[U]C'),
      ruleId: `mreg_oh_ome_${aIdx}`,
      ruleName: `[영역 내 #${aIdx + 1}] -OH → -OMe (HBD 마스킹)`,
      category: 'hbd_masking',
      strategyTag: 'OH 마스킹',
      strategyGroup: 'permeability',
      sourceEngine: 'Site-RGroup',
      rationale: '선택 영역의 OH를 메틸화해 HBD를 줄이고 투과도·대사 안정성을 개선합니다.',
    });
    addUnique(out, seen, parentCanon, {
      smiles: mutateSingleAtom(parentMol, aIdx, 9),
      ruleId: `mreg_oh_f_${aIdx}`,
      ruleName: `[영역 내 #${aIdx + 1}] -OH → -F (HBD·TPSA 축소)`,
      category: 'permeability',
      strategyTag: 'OH → F 치환',
      strategyGroup: 'metabolic',
      sourceEngine: 'Site-RGroup',
      rationale: '선택 영역의 OH를 불소로 대체해 TPSA와 HBD를 크게 줄입니다.',
    });
  }

  for (const aIdx of aromCH.slice(0, 4)) {
    addUnique(out, seen, parentCanon, {
      smiles: mutateSingleAtom(parentMol, aIdx, 7),
      ruleId: `mreg_nscan_${aIdx}`,
      ruleName: `[영역 내 #${aIdx + 1}] 방향족 C-H → N (N-스캔)`,
      category: 'lipophilicity',
      strategyTag: 'N-스캔 (cLogP ↓)',
      strategyGroup: 'heteroatom',
      sourceEngine: 'Site-RGroup',
      rationale: '선택 영역의 방향족 고리에 질소를 도입해 지용성을 낮추고 수용해도를 높입니다.',
    });
    for (const evId of ['ev_f', 'ev_cn', 'ev_so2me', 'ev_oxetane', 'ev_me']) {
      const ev = EXIT_VECTOR_RGROUPS.find((e) => e.id === evId);
      if (ev) {
        addUnique(out, seen, parentCanon, {
          smiles: decorateAtom(parentMol, aIdx, ev.fragSmiles),
          ruleId: `mreg_${ev.id}_${aIdx}`,
          ruleName: `[영역 내 #${aIdx + 1}] ${ev.label}`,
          category: ev.category,
          strategyTag: ev.strategyTag,
          strategyGroup: ev.strategyGroup,
          sourceEngine: 'Site-RGroup',
          rationale: ev.rationale,
        });
      }
    }
  }

  for (const aIdx of ch2Atoms.slice(0, 3)) {
    addUnique(out, seen, parentCanon, {
      smiles: mutateSingleAtom(parentMol, aIdx, 8),
      ruleId: `mreg_ch2_o_${aIdx}`,
      ruleName: `[영역 내 #${aIdx + 1}] -CH2- → -O- (에테르)`,
      category: 'solubility',
      strategyTag: '극성 에테르 치환',
      strategyGroup: 'polar',
      sourceEngine: 'Site-RGroup',
      rationale: '선택 영역의 메틸렌을 산소로 교체해 지용성을 낮춥니다.',
    });
    try {
      const copy = parentMol.getCompactCopy();
      copy.ensureHelperArrays(OCL.Molecule.cHelperRings);
      copy.addBond(aIdx, copy.addAtom(9));
      copy.addBond(aIdx, copy.addAtom(9));
      addUnique(out, seen, parentCanon, {
        smiles: validateAndCanonicalize(copy),
        ruleId: `mreg_ch2_cf2_${aIdx}`,
        ruleName: `[영역 내 #${aIdx + 1}] -CH2- → -CF2- (대사차단)`,
        category: 'metabolism',
        strategyTag: 'gem-CF2 차단',
        strategyGroup: 'metabolic',
        sourceEngine: 'Site-RGroup',
        rationale: '선택 영역의 메틸렌에 불소 2개를 도입해 CYP 산화를 차단합니다.',
      });
    } catch {
      // ignore
    }
  }

  return out;
}
