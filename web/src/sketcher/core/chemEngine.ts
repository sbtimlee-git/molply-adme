import * as OCL from 'openchemlib';
import { computeBasicChemistry, expandSuperatoms, splitConnectedMolecules } from './chemistry';
import { fromMolfile, toMolfile } from './molfile';
import { MoleculeGraph, MoleculeProperties, StereoLabels } from './types';

export interface ExampleMolecule {
  id: string;
  name: string;
  koName: string;
  smiles: string;
  category: string;
}

export const EXAMPLE_MOLECULES: ExampleMolecule[] = [
  { id: 'aspirin', name: 'Aspirin', koName: '아스피린', smiles: 'CC(=O)Oc1ccccc1C(=O)O', category: 'NSAID' },
  { id: 's_ibuprofen', name: '(S)-Ibuprofen', koName: '(S)-이부프로펜', smiles: 'CC(C)Cc1ccc([C@H](C)C(=O)O)cc1', category: 'Chiral' },
  { id: 'caffeine', name: 'Caffeine', koName: '카페인', smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', category: 'Alkaloid' },
  { id: 'resveratrol', name: '(E)-Resveratrol', koName: '(E)-레스베라트롤', smiles: 'Oc1ccc(/C=C/c2cc(O)cc(O)c2)cc1', category: 'E/Z Alkene' },
  { id: 'acetaminophen', name: 'Acetaminophen', koName: '아세트아미노펜', smiles: 'CC(=O)Nc1ccc(O)cc1', category: 'Analgesic' },
  { id: 'dopamine', name: 'Dopamine', koName: '도파민', smiles: 'NCCc1ccc(O)c(O)c1', category: 'Neurotransmitter' },
  { id: 'imatinib_core', name: 'Benzimidazole-Amide', koName: '약물 스캐폴드 예시', smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1', category: 'MedChem' },
];

export interface PubChemResult {
  name: string;
  smiles: string;
  formula?: string;
  cid?: number;
}

/**
 * Look up a compound by name or CAS number via PubChem's public CORS-enabled REST API.
 */
export async function fetchPubChemByName(query: string): Promise<PubChemResult> {
  const cleaned = query.trim();
  if (!cleaned) {
    throw new Error('화합물 이름 또는 CAS 번호를 입력해주세요.');
  }
  const encoded = encodeURIComponent(cleaned);
  const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encoded}/property/IsomericSMILES,CanonicalSMILES,ConnectivitySMILES,MolecularFormula,Title/JSON`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('PubChem 서버에 연결할 수 없습니다. 네트워크 상태를 확인해주세요.');
  }

  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(`PubChem에서 "${cleaned}" 화합물을 찾을 수 없습니다. 영문명(예: Aspirin, Oseltamivir)이나 CAS 번호로 시도해보세요.`);
    }
    throw new Error(`PubChem 검색 오류 (HTTP ${res.status})`);
  }

  const data = (await res.json()) as {
    PropertyTable?: {
      Properties?: Array<{
        CID?: number;
        IsomericSMILES?: string;
        CanonicalSMILES?: string;
        ConnectivitySMILES?: string;
        SMILES?: string;
        MolecularFormula?: string;
        Title?: string;
      }>;
    };
  };

  const prop = data.PropertyTable?.Properties?.[0];
  const smiles =
    prop?.IsomericSMILES ||
    prop?.SMILES ||
    prop?.CanonicalSMILES ||
    prop?.ConnectivitySMILES;

  if (!smiles) {
    throw new Error(`"${cleaned}"의 SMILES 구조를 가져올 수 없습니다.`);
  }

  return {
    name: prop?.Title || cleaned,
    smiles,
    formula: prop?.MolecularFormula,
    cid: prop?.CID,
  };
}

export interface IupacLookupResult {
  iupacName: string;
  title?: string;
  cid?: number;
  source: 'PubChem' | 'NCI CACTUS';
}

export interface CasLookupResult {
  casNumbers: string[];
  cid?: number;
  pubchemUrl?: string;
}

/**
 * Validate official CAS Registry Number format (XX-XX-X up to XXXXXXX-XX-X) and check digit.
 */
export function isValidCasNumber(value: string): boolean {
  const s = value.trim();
  if (!/^\d{2,7}-\d{2}-\d$/.test(s)) return false;
  const digits = s.replace(/-/g, '');
  const check = Number(digits[digits.length - 1]);
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i++) {
    sum += Number(digits[digits.length - 2 - i]) * (i + 1);
  }
  return sum % 10 === check;
}

/**
 * Generate IUPAC name for a drawn molecule's isomeric SMILES.
 * Uses PubChem first (exact chiral match + CID), falling back to NCI CACTUS algorithmic naming for novel structures.
 */
export async function fetchIupacNameForSmiles(smiles: string): Promise<IupacLookupResult> {
  const cleaned = smiles.trim();
  if (!cleaned) {
    throw new Error('구조가 비어 있습니다.');
  }

  // 1. PubChem POST SMILES -> IUPACName, Title, CID
  try {
    const res = await fetch(
      'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/property/IUPACName,Title/JSON',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `smiles=${encodeURIComponent(cleaned)}`,
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        PropertyTable?: {
          Properties?: Array<{ CID?: number; IUPACName?: string; Title?: string }>;
        };
      };
      const prop = data.PropertyTable?.Properties?.[0];
      if (prop?.IUPACName) {
        return {
          iupacName: prop.IUPACName,
          title: prop.Title,
          cid: prop.CID,
          source: 'PubChem',
        };
      }
    }
  } catch {
    // Fall through to NCI CACTUS
  }

  // 2. Fallback: NCI CACTUS algorithmic IUPAC name generator (works for novel compounds)
  try {
    const cactusRes = await fetch(
      `https://cactus.nci.nih.gov/chemical/structure/${encodeURIComponent(cleaned)}/iupac_name`
    );
    if (cactusRes.ok) {
      const text = (await cactusRes.text()).trim();
      const firstLine = text.split(/\r?\n/)[0]?.trim();
      if (firstLine && !firstLine.toLowerCase().includes('<html')) {
        return {
          iupacName: firstLine,
          source: 'NCI CACTUS',
        };
      }
    }
  } catch {
    // Ignore network fallback error
  }

  throw new Error('IUPAC 이름을 생성할 수 없습니다.');
}

/**
 * Search verified CAS Registry Number(s) using an IUPAC name (and optional PubChem CID).
 */
export async function fetchCasByIupacName(iupacName: string, cid?: number): Promise<CasLookupResult> {
  const cleaned = iupacName.trim();
  if (!cleaned) {
    throw new Error('IUPAC 이름이 필요합니다.');
  }

  const found = new Set<string>();
  let resolvedCid = cid;

  const extractCasFromPubChem = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) return;
    const data = (await res.json()) as {
      InformationList?: {
        Information?: Array<{ CID?: number; Synonym?: string[] }>;
      };
    };
    const info = data.InformationList?.Information?.[0];
    if (info?.CID && !resolvedCid) resolvedCid = info.CID;
    for (const syn of info?.Synonym ?? []) {
      const trimmed = syn.trim();
      if (isValidCasNumber(trimmed)) {
        found.add(trimmed);
      }
    }
  };

  try {
    await extractCasFromPubChem(
      `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(cleaned)}/synonyms/JSON`
    );
  } catch {
    // Try CID / CACTUS fallback
  }

  if (found.size === 0 && resolvedCid) {
    try {
      await extractCasFromPubChem(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${resolvedCid}/synonyms/JSON`
      );
    } catch {
      // Ignore
    }
  }

  if (found.size === 0) {
    try {
      const cRes = await fetch(
        `https://cactus.nci.nih.gov/chemical/structure/${encodeURIComponent(cleaned)}/cas`
      );
      if (cRes.ok) {
        const text = await cRes.text();
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (isValidCasNumber(trimmed)) found.add(trimmed);
        }
      }
    } catch {
      // Ignore
    }
  }

  const casNumbers = Array.from(found).slice(0, 5);
  return {
    casNumbers,
    cid: resolvedCid,
    pubchemUrl: resolvedCid ? `https://pubchem.ncbi.nlm.nih.gov/compound/${resolvedCid}` : undefined,
  };
}

/**
 * Build an OpenChemLib Molecule from a MoleculeGraph and normalize wedge/dash bond direction:
 * OpenChemLib/MOLfile V2000 requires the narrow tip (`bondAtom(0)`) to sit on the stereocenter.
 * If a user drew a wedge or dash bond *into* a chiral center (narrow tip on an achiral substituent,
 * wide end on the chiral center) — or between two chiral centers where `a0` already has another
 * outgoing stereobond while `a1` has none — flip the bond's internal atom order so CIP (R)/(S)
 * parity and Isomeric SMILES are always computed reliably regardless of draw direction.
 */
function parseGraphToOclMol(graph: MoleculeGraph): OCL.Molecule {
  const molfile = toMolfile(graph);
  const oclMol = OCL.Molecule.fromMolfile(molfile);
  oclMol.ensureHelperArrays(OCL.Molecule.cHelperCIP);

  const bondCount = oclMol.getAllBonds();
  const outgoingStereoCount = new Map<number, number>();
  for (let b = 0; b < bondCount; b++) {
    const bt = oclMol.getBondType(b);
    if (bt === OCL.Molecule.cBondTypeUp || bt === OCL.Molecule.cBondTypeDown) {
      const a0 = oclMol.getBondAtom(0, b);
      outgoingStereoCount.set(a0, (outgoingStereoCount.get(a0) ?? 0) + 1);
    }
  }

  let flipped = false;
  for (let b = 0; b < bondCount; b++) {
    const bt = oclMol.getBondType(b);
    if (bt !== OCL.Molecule.cBondTypeUp && bt !== OCL.Molecule.cBondTypeDown) continue;
    const a0 = oclMol.getBondAtom(0, b);
    const a1 = oclMol.getBondAtom(1, b);
    const s0 = oclMol.isAtomStereoCenter(a0);
    const s1 = oclMol.isAtomStereoCenter(a1);

    const shouldFlip =
      (!s0 && s1) ||
      (s0 && s1 && (outgoingStereoCount.get(a0) ?? 0) > 1 && (outgoingStereoCount.get(a1) ?? 0) === 0);

    if (shouldFlip) {
      oclMol.setBondAtom(0, b, a1);
      oclMol.setBondAtom(1, b, a0);
      outgoingStereoCount.set(a0, Math.max(0, (outgoingStereoCount.get(a0) ?? 1) - 1));
      outgoingStereoCount.set(a1, (outgoingStereoCount.get(a1) ?? 0) + 1);
      flipped = true;
    }
  }

  if (flipped) {
    oclMol.setParitiesValid(0);
    oclMol.ensureHelperArrays(OCL.Molecule.cHelperCIP);
  }
  return oclMol;
}

/**
 * Convert a MoleculeGraph to Isomeric Canonical SMILES (preserving @/@@ chirality and E/Z double bonds).
 */
export function graphToSmiles(graph: MoleculeGraph): string {
  if (graph.atoms.length === 0) return '';
  try {
    const oclMol = parseGraphToOclMol(graph);
    return oclMol.toIsomericSmiles();
  } catch {
    return '';
  }
}

/**
 * Parse a SMILES string and generate clean 2D coordinates onto a MoleculeGraph.
 */
export function smilesToGraph(
  smiles: string,
  name?: string,
  centerOn: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  const cleaned = smiles.trim();
  if (!cleaned) {
    throw new Error('SMILES 문자열을 입력해주세요.');
  }
  const oclMol = OCL.Molecule.fromSmiles(cleaned);
  if (oclMol.getAllAtoms() === 0) {
    throw new Error('올바른 SMILES 구조가 아닙니다.');
  }
  oclMol.inventCoordinates();
  const molfile = oclMol.toMolfile();
  const graph = fromMolfile(molfile, centerOn);
  return {
    ...graph,
    name: name ?? graph.name ?? cleaned.slice(0, 32),
  };
}

/**
 * Parse MOLfile / SDF via OpenChemLib (handles V2000, V3000, aromatic bond kekulization).
 */
export function importMolOrSdf(
  text: string,
  centerOn: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('빈 MOL/SDF 데이터입니다.');

  try {
    const firstRecord = text.split('$$$$')[0];
    const titleLine = firstRecord.replace(/\r\n/g, '\n').split('\n')[0]?.trim();
    const oclMol = OCL.Molecule.fromMolfile(firstRecord);
    if (oclMol.getAllAtoms() > 0) {
      let hasCoords = false;
      for (let i = 0; i < oclMol.getAllAtoms(); i++) {
        if (Math.abs(oclMol.getAtomX(i)) > 1e-4 || Math.abs(oclMol.getAtomY(i)) > 1e-4) {
          hasCoords = true;
          break;
        }
      }
      if (!hasCoords) {
        oclMol.inventCoordinates();
      }
      const normalizedV2000 = oclMol.toMolfile();
      const parsed = fromMolfile(normalizedV2000, centerOn);
      return { ...parsed, name: titleLine || parsed.name };
    }
  } catch {
    // Fallback to direct V2000 parser
  }
  return fromMolfile(text, centerOn);
}

/**
 * Re-layout the current MoleculeGraph into clean publication-quality 2D coordinates
 * while strictly preserving wedge/dash chirality and E/Z stereochemistry.
 */
export function clean2DLayout(
  graph: MoleculeGraph,
  centerOn: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  if (graph.atoms.length === 0) return graph;
  const oclMol = parseGraphToOclMol(graph);
  // Ensure atom/bond stereochemical parities are computed before inventing fresh 2D coordinates
  oclMol.ensureHelperArrays(OCL.Molecule.cHelperParities);
  oclMol.inventCoordinates();
  const cleanedMol = oclMol.toMolfile();
  const laidOut = fromMolfile(cleanedMol, centerOn);
  return { ...laidOut, annotations: graph.annotations, name: graph.name };
}

/**
 * Clean 2D coordinates for ONLY the selected subset of atoms while keeping all unselected
 * atoms/bonds fixed in place. If the selection is connected to unselected atoms via boundary
 * bonds, aligns the cleaned fragment back onto its attachment anchor using 2D Procrustes rotation.
 */
export function cleanSelected2DLayout(
  graph: MoleculeGraph,
  selectedAtomIds: Set<string>,
  fallbackCenter: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  if (selectedAtomIds.size < 2 || selectedAtomIds.size >= graph.atoms.length) {
    return clean2DLayout(graph, fallbackCenter);
  }

  const subAtoms = graph.atoms.filter((a) => selectedAtomIds.has(a.id));
  if (subAtoms.length < 2) return graph;
  const subBonds = graph.bonds.filter(
    (b) => selectedAtomIds.has(b.from) && selectedAtomIds.has(b.to)
  );
  if (subBonds.length === 0) return graph;

  const subGraph: MoleculeGraph = { atoms: subAtoms, bonds: subBonds };
  const expandedSub = expandSuperatoms(subGraph);

  const oldCx = subAtoms.reduce((s, a) => s + a.x, 0) / subAtoms.length;
  const oldCy = subAtoms.reduce((s, a) => s + a.y, 0) / subAtoms.length;

  const oclMol = parseGraphToOclMol(subGraph);
  oclMol.ensureHelperArrays(OCL.Molecule.cHelperParities);
  oclMol.inventCoordinates();
  const cleanedMol = oclMol.toMolfile();
  const laidOut = fromMolfile(cleanedMol, { x: oldCx, y: oldCy });

  if (laidOut.atoms.length < expandedSub.atoms.length) {
    return graph;
  }

  // Map original selected atom IDs to their freshly cleaned coordinates
  const rawPosById = new Map<string, { x: number; y: number }>();
  const laidOutIdxToOrigId = new Map<string, string>();
  for (let i = 0; i < expandedSub.atoms.length; i++) {
    const origId = expandedSub.atoms[i].id;
    laidOutIdxToOrigId.set(laidOut.atoms[i].id, origId);
    if (selectedAtomIds.has(origId)) {
      rawPosById.set(origId, { x: laidOut.atoms[i].x, y: laidOut.atoms[i].y });
    }
  }

  // Determine alignment anchor: attachment atoms if connected to unselected structure, else centroid
  const attachIds = new Set<string>();
  for (const b of graph.bonds) {
    const fIn = selectedAtomIds.has(b.from);
    const tIn = selectedAtomIds.has(b.to);
    if (fIn && !tIn) attachIds.add(b.from);
    else if (tIn && !fIn) attachIds.add(b.to);
  }

  let anchorOldX = oldCx;
  let anchorOldY = oldCy;
  let anchorNewX = 0;
  let anchorNewY = 0;
  let rotCos = 1;
  let rotSin = 0;

  if (attachIds.size > 0) {
    const attachAtoms = subAtoms.filter((a) => attachIds.has(a.id));
    anchorOldX = attachAtoms.reduce((s, a) => s + a.x, 0) / attachAtoms.length;
    anchorOldY = attachAtoms.reduce((s, a) => s + a.y, 0) / attachAtoms.length;
    anchorNewX =
      attachAtoms.reduce((s, a) => s + (rawPosById.get(a.id)?.x ?? a.x), 0) / attachAtoms.length;
    anchorNewY =
      attachAtoms.reduce((s, a) => s + (rawPosById.get(a.id)?.y ?? a.y), 0) / attachAtoms.length;

    // 2D Procrustes optimal rotation around the attachment anchor to preserve natural orientation
    let num = 0;
    let den = 0;
    for (const a of subAtoms) {
      const np = rawPosById.get(a.id);
      if (!np) continue;
      const nx = np.x - anchorNewX;
      const ny = np.y - anchorNewY;
      const ox = a.x - anchorOldX;
      const oy = a.y - anchorOldY;
      num += nx * oy - ny * ox;
      den += nx * ox + ny * oy;
    }
    if (Math.hypot(num, den) > 1e-4) {
      const theta = Math.atan2(num, den);
      rotCos = Math.cos(theta);
      rotSin = Math.sin(theta);
    }
  } else {
    anchorNewX =
      subAtoms.reduce((s, a) => s + (rawPosById.get(a.id)?.x ?? a.x), 0) / subAtoms.length;
    anchorNewY =
      subAtoms.reduce((s, a) => s + (rawPosById.get(a.id)?.y ?? a.y), 0) / subAtoms.length;
  }

  const finalPosById = new Map<string, { x: number; y: number }>();
  for (const a of subAtoms) {
    const np = rawPosById.get(a.id);
    if (!np) continue;
    const rx = np.x - anchorNewX;
    const ry = np.y - anchorNewY;
    finalPosById.set(a.id, {
      x: anchorOldX + rx * rotCos - ry * rotSin,
      y: anchorOldY + rx * rotSin + ry * rotCos,
    });
  }

  // Preserve updated wedge/dash orientation from OCL inside the cleaned selection
  const stereoByPair = new Map<string, { from: string; to: string; stereo: 'none' | 'wedge' | 'dash' }>();
  for (const lb of laidOut.bonds) {
    const fOrig = laidOutIdxToOrigId.get(lb.from);
    const tOrig = laidOutIdxToOrigId.get(lb.to);
    if (fOrig && tOrig && selectedAtomIds.has(fOrig) && selectedAtomIds.has(tOrig)) {
      const key = fOrig < tOrig ? `${fOrig}|${tOrig}` : `${tOrig}|${fOrig}`;
      stereoByPair.set(key, { from: fOrig, to: tOrig, stereo: lb.stereo });
    }
  }

  const nextAtoms = graph.atoms.map((a) => {
    const p = finalPosById.get(a.id);
    return p ? { ...a, x: p.x, y: p.y } : a;
  });

  const nextBonds = graph.bonds.map((b) => {
    if (!selectedAtomIds.has(b.from) || !selectedAtomIds.has(b.to)) return b;
    const key = b.from < b.to ? `${b.from}|${b.to}` : `${b.to}|${b.from}`;
    const updated = stereoByPair.get(key);
    if (!updated) return b;
    return {
      ...b,
      from: updated.from,
      to: updated.to,
      stereo: updated.stereo,
    };
  });

  return {
    ...graph,
    atoms: nextAtoms,
    bonds: nextBonds,
  };
}

/**
 * Clean every disconnected molecule on the canvas independently in place around its own centroid,
 * rather than repacking all molecules together as a single combined layout.
 */
export function cleanAllMoleculesIndividually(
  graph: MoleculeGraph,
  fallbackCenter: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  if (graph.atoms.length === 0) return graph;
  const components = splitConnectedMolecules(graph);
  if (components.length <= 1) {
    const cx = graph.atoms.reduce((s, a) => s + a.x, 0) / graph.atoms.length;
    const cy = graph.atoms.reduce((s, a) => s + a.y, 0) / graph.atoms.length;
    return clean2DLayout(graph, Number.isFinite(cx) ? { x: cx, y: cy } : fallbackCenter);
  }
  let current = graph;
  for (const comp of components) {
    if (comp.atoms.length < 2 || comp.bonds.length === 0) continue;
    const compAtomIds = new Set(comp.atoms.map((a) => a.id));
    current = cleanSelected2DLayout(current, compAtomIds, fallbackCenter);
  }
  return current;
}

/**
 * Compute IUPAC Cahn-Ingold-Prelog (CIP) stereochemical labels and all chiral centers:
 * - Chiral centers (including flat/unassigned): chiralAtomIds
 * - Assigned chiral configurations: (R) / (S)
 * - Stereogenic double bonds: (E) / (Z)
 */
export function computeStereoLabels(graph: MoleculeGraph, prebuiltOclMol?: OCL.Molecule): StereoLabels {
  const atomStereo: Record<string, 'R' | 'S'> = {};
  const bondStereo: Record<string, 'E' | 'Z'> = {};
  const chiralAtomIds: string[] = [];
  if (graph.atoms.length === 0) return { atomStereo, bondStereo, chiralAtomIds };

  try {
    const expanded = expandSuperatoms(graph);
    const oclMol = prebuiltOclMol ?? parseGraphToOclMol(graph);
    oclMol.ensureHelperArrays(OCL.Molecule.cHelperCIP);

    const originalAtomIds = new Set(graph.atoms.map((a) => a.id));
    const originalBondIds = new Set(graph.bonds.map((b) => b.id));

    const atomCount = Math.min(expanded.atoms.length, oclMol.getAllAtoms());
    for (let i = 0; i < atomCount; i++) {
      const aid = expanded.atoms[i].id;
      if (!originalAtomIds.has(aid)) continue;
      const parity = oclMol.getAtomCIPParity(i);
      if (parity === OCL.Molecule.cAtomCIPParityRorM) {
        atomStereo[aid] = 'R';
      } else if (parity === OCL.Molecule.cAtomCIPParitySorP) {
        atomStereo[aid] = 'S';
      }
      if (oclMol.isAtomStereoCenter(i) || atomStereo[aid]) {
        chiralAtomIds.push(aid);
      }
    }

    const bondCount = Math.min(expanded.bonds.length, oclMol.getAllBonds());
    for (let i = 0; i < bondCount; i++) {
      const bond = expanded.bonds[i];
      if (!originalBondIds.has(bond.id) || bond.order !== 2) continue;
      const parity = oclMol.getBondCIPParity(i);
      if (parity === OCL.Molecule.cBondCIPParityEorP) {
        bondStereo[bond.id] = 'E';
      } else if (parity === OCL.Molecule.cBondCIPParityZorM) {
        bondStereo[bond.id] = 'Z';
      }
    }
  } catch {
    // Gracefully skip stereo labels on incomplete/invalid fragments
  }

  return { atomStereo, bondStereo, chiralAtomIds };
}

export interface LipinskiRuleItem {
  key: 'mw' | 'clogp' | 'hbd' | 'hba';
  label: string;
  shortLabel: string;
  valueText: string;
  limitText: string;
  passed: boolean;
}

/**
 * Evaluate the 4 Lipinski Rule of 5 criteria individually (MW ≤ 500, cLogP ≤ 5, HBD ≤ 5, HBA ≤ 10).
 */
export function evaluateLipinskiRules(props: {
  molecularWeight: number;
  cLogP?: number;
  hbd?: number;
  hba?: number;
}): LipinskiRuleItem[] {
  const items: LipinskiRuleItem[] = [
    {
      key: 'mw',
      label: '분자량 (MW)',
      shortLabel: 'MW',
      valueText: `${props.molecularWeight.toFixed(2)}`,
      limitText: '≤ 500',
      passed: props.molecularWeight <= 500,
    },
  ];
  if (props.cLogP !== undefined) {
    items.push({
      key: 'clogp',
      label: '지용성 (cLogP)',
      shortLabel: 'cLogP',
      valueText: props.cLogP.toFixed(2),
      limitText: '≤ 5.0',
      passed: props.cLogP <= 5,
    });
  }
  if (props.hbd !== undefined) {
    items.push({
      key: 'hbd',
      label: '수소결합 주개 (HBD)',
      shortLabel: 'HBD',
      valueText: `${props.hbd}`,
      limitText: '≤ 5',
      passed: props.hbd <= 5,
    });
  }
  if (props.hba !== undefined) {
    items.push({
      key: 'hba',
      label: '수소결합 받개 (HBA)',
      shortLabel: 'HBA',
      valueText: `${props.hba}`,
      limitText: '≤ 10',
      passed: props.hba <= 10,
    });
  }
  return items;
}

/**
 * Compute full real-time properties: stoichiometry + canonical SMILES + MedChem descriptors + CIP stereo.
 */
export function computeFullProperties(graph: MoleculeGraph): MoleculeProperties {
  const basic = computeBasicChemistry(graph);
  if (graph.atoms.length === 0) {
    return {
      ...basic,
      smiles: '',
      stereo: { atomStereo: {}, bondStereo: {}, chiralAtomIds: [] },
    };
  }

  let smiles = '';
  let cLogP: number | undefined;
  let tpsa: number | undefined;
  let hbd: number | undefined;
  let hba: number | undefined;
  let rotatableBonds: number | undefined;
  let lipinskiViolations: number | undefined;
  let stereo: StereoLabels = { atomStereo: {}, bondStereo: {}, chiralAtomIds: [] };

  try {
    const oclMol = parseGraphToOclMol(graph);
    smiles = oclMol.toIsomericSmiles();
    const props = new OCL.MoleculeProperties(oclMol);
    cLogP = props.logP;
    tpsa = props.polarSurfaceArea;
    hbd = props.donorCount;
    hba = props.acceptorCount;
    rotatableBonds = props.rotatableBondCount;

    const rules = evaluateLipinskiRules({
      molecularWeight: basic.molecularWeight,
      cLogP,
      hbd,
      hba,
    });
    lipinskiViolations = rules.filter((r) => !r.passed).length;

    stereo = computeStereoLabels(graph, oclMol);
  } catch {
    // Graceful fallback if structure is partially invalid while editing
  }

  return {
    ...basic,
    smiles,
    cLogP,
    tpsa,
    hbd,
    hba,
    rotatableBonds,
    lipinskiViolations,
    stereo,
  };
}

export interface MoleculeComponentEntry {
  index: number;
  atomIds: string[];
  bondIds: string[];
  graph: MoleculeGraph;
  properties: MoleculeProperties;
}

/**
 * Compute properties separately for every disconnected molecule on the canvas (sorted left-to-right).
 */
export function computeMultiMoleculeProperties(graph: MoleculeGraph): MoleculeComponentEntry[] {
  const components = splitConnectedMolecules(graph);
  return components.map((compGraph, idx) => ({
    index: idx + 1,
    atomIds: compGraph.atoms.map((a) => a.id),
    bondIds: compGraph.bonds.map((b) => b.id),
    graph: compGraph,
    properties: computeFullProperties(compGraph),
  }));
}
