import { expandSuperatoms } from './chemistry';
import { BOND_LENGTH } from './geometry';
import { Atom, Bond, BondOrder, BondStereo, MoleculeGraph } from './types';

const MOL_BOND_ANGSTROM = 1.5;

function padLeft(value: string | number, width: number): string {
  const str = String(value);
  return str.length >= width ? str.slice(0, width) : ' '.repeat(width - str.length) + str;
}

function padRight(value: string, width: number): string {
  return value.length >= width ? value.slice(0, width) : value + ' '.repeat(width - value.length);
}

/**
 * Serialize a MoleculeGraph to standard MDL V2000 MOLfile text.
 * Superatoms are expanded so RDKit, DockStudio, and OpenChemLib read valid chemistry.
 */
export function toMolfile(graph: MoleculeGraph, title?: string): string {
  const expanded = expandSuperatoms(graph);
  const molName = (title ?? graph.name ?? 'ChemSketch_Molecule').replace(/\r?\n/g, ' ').slice(0, 80);

  if (expanded.atoms.length === 0) {
    return [
      molName,
      '  ChemSketch  2D',
      '',
      '  0  0  0  0  0  0  0  0  0  0999 V2000',
      'M  END',
      '',
    ].join('\n');
  }

  // Center coordinates around origin and convert px -> Angstrom (flipping Y from SVG Y-down to MOL Y-up)
  let cx = 0;
  let cy = 0;
  for (const a of expanded.atoms) {
    cx += a.x;
    cy += a.y;
  }
  cx /= expanded.atoms.length;
  cy /= expanded.atoms.length;

  const scale = MOL_BOND_ANGSTROM / BOND_LENGTH;
  const atomIndex = new Map<string, number>();

  const hasStereoBonds = expanded.bonds.some((b) => b.stereo !== 'none');
  const chiralFlag = hasStereoBonds ? 1 : 0;

  const lines: string[] = [
    molName,
    '  ChemSketch  2D',
    '',
    `${padLeft(expanded.atoms.length, 3)}${padLeft(expanded.bonds.length, 3)}  0  0${padLeft(chiralFlag, 3)}  0  0  0  0  0999 V2000`,
  ];

  const charges: Array<{ idx: number; charge: number }> = [];

  expanded.atoms.forEach((atom, i) => {
    const idx = i + 1;
    atomIndex.set(atom.id, idx);
    const x = ((atom.x - cx) * scale).toFixed(4);
    const y = (-(atom.y - cy) * scale).toFixed(4);
    const z = (0).toFixed(4);
    if (atom.charge !== 0) {
      charges.push({ idx, charge: atom.charge });
    }
    lines.push(
      `${padLeft(x, 10)}${padLeft(y, 10)}${padLeft(z, 10)} ${padRight(atom.element, 3)} 0  0  0  0  0  0  0  0  0  0  0  0`
    );
  });

  for (const bond of expanded.bonds) {
    const i1 = atomIndex.get(bond.from);
    const i2 = atomIndex.get(bond.to);
    if (!i1 || !i2) continue;
    const stereoCode = bond.stereo === 'wedge' ? 1 : bond.stereo === 'dash' ? 6 : 0;
    lines.push(`${padLeft(i1, 3)}${padLeft(i2, 3)}${padLeft(bond.order, 3)}${padLeft(stereoCode, 3)}  0  0  0`);
  }

  // Emit M  CHG blocks (up to 8 entries per line per V2000 spec)
  for (let i = 0; i < charges.length; i += 8) {
    const chunk = charges.slice(i, i + 8);
    const entries = chunk.map((c) => `${padLeft(c.idx, 4)}${padLeft(c.charge, 4)}`).join('');
    lines.push(`M  CHG${padLeft(chunk.length, 3)}${entries}`);
  }

  lines.push('M  END');
  lines.push('');
  return lines.join('\n');
}

/**
 * Wrap MOLfile as an SDF record with molecular properties (directly compatible with DockStudio).
 */
export function toSdf(
  graph: MoleculeGraph,
  properties?: Record<string, string | number>
): string {
  const mol = toMolfile(graph);
  const propLines: string[] = [];
  if (properties) {
    for (const [key, val] of Object.entries(properties)) {
      propLines.push(`> <${key}>`, String(val), '');
    }
  }
  return `${mol}${propLines.join('\n')}\n$$$$\n`;
}

/**
 * Parse MDL V2000 MOLfile (or first record of an SDF file) into a centered canvas MoleculeGraph.
 */
export function fromMolfile(
  molText: string,
  centerOn: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  const firstRecord = molText.split('$$$$')[0];
  const rawLines = firstRecord.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (rawLines.length < 4) {
    throw new Error('유효한 MOL/SDF 파일 형식이 아닙니다.');
  }

  const name = rawLines[0].trim() || undefined;
  const countsLine = rawLines[3];
  const atomCount = parseInt(countsLine.slice(0, 3).trim(), 10);
  const bondCount = parseInt(countsLine.slice(3, 6).trim(), 10);

  if (Number.isNaN(atomCount) || Number.isNaN(bondCount) || atomCount < 0 || bondCount < 0) {
    throw new Error('MOLfile 헤더(원자/결합 수)를 읽을 수 없습니다.');
  }

  const rawAtoms: Array<{ x: number; y: number; element: string; charge: number }> = [];
  const legacyChargeMap: Record<number, number> = {
    1: 3, 2: 2, 3: 1, 5: -1, 6: -2, 7: -3,
  };

  for (let i = 0; i < atomCount; i++) {
    const line = rawLines[4 + i];
    if (!line) throw new Error(`MOLfile 원자 라인 ${i + 1}이 누락되었습니다.`);
    const x = parseFloat(line.slice(0, 10).trim());
    const y = parseFloat(line.slice(10, 20).trim());
    const element = line.slice(31, 34).trim() || 'C';
    const chgCode = parseInt(line.slice(36, 39).trim(), 10);
    const charge = !Number.isNaN(chgCode) && legacyChargeMap[chgCode] ? legacyChargeMap[chgCode] : 0;
    rawAtoms.push({
      x: Number.isNaN(x) ? 0 : x,
      y: Number.isNaN(y) ? 0 : y,
      element,
      charge,
    });
  }

  const rawBonds: Array<{ fromIdx: number; toIdx: number; order: BondOrder; stereo: BondStereo }> = [];
  for (let i = 0; i < bondCount; i++) {
    const line = rawLines[4 + atomCount + i];
    if (!line) continue;
    const fromIdx = parseInt(line.slice(0, 3).trim(), 10) - 1;
    const toIdx = parseInt(line.slice(3, 6).trim(), 10) - 1;
    const rawOrder = parseInt(line.slice(6, 9).trim(), 10);
    const rawStereo = parseInt(line.slice(9, 12).trim(), 10);
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= atomCount || toIdx >= atomCount) continue;

    // Map aromatic code 4 -> 1 fallback (OpenChemLib kekulizes before writing V2000)
    const order: BondOrder = rawOrder === 2 ? 2 : rawOrder === 3 ? 3 : 1;
    const stereo: BondStereo = rawStereo === 1 ? 'wedge' : rawStereo === 6 ? 'dash' : 'none';
    rawBonds.push({ fromIdx, toIdx, order, stereo });
  }

  // Parse M  CHG lines (overrides legacy atom block charges per V2000 spec)
  let sawMChg = false;
  for (let i = 4 + atomCount + bondCount; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (line.startsWith('M  END')) break;
    if (line.startsWith('M  CHG')) {
      if (!sawMChg) {
        sawMChg = true;
        rawAtoms.forEach((a) => (a.charge = 0));
      }
      const count = parseInt(line.slice(6, 9).trim(), 10);
      for (let k = 0; k < count; k++) {
        const offset = 9 + k * 8;
        const aIdx = parseInt(line.slice(offset, offset + 4).trim(), 10) - 1;
        const chg = parseInt(line.slice(offset + 4, offset + 8).trim(), 10);
        if (aIdx >= 0 && aIdx < rawAtoms.length && !Number.isNaN(chg)) {
          rawAtoms[aIdx].charge = chg;
        }
      }
    }
  }

  // Estimate average bond length in file to scale cleanly to canvas BOND_LENGTH
  let sumLen = 0;
  let lenCount = 0;
  for (const b of rawBonds) {
    const a1 = rawAtoms[b.fromIdx];
    const a2 = rawAtoms[b.toIdx];
    const d = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    if (d > 1e-3) {
      sumLen += d;
      lenCount++;
    }
  }
  const avgFileBond = lenCount > 0 ? sumLen / lenCount : MOL_BOND_ANGSTROM;
  const scale = BOND_LENGTH / avgFileBond;

  // Compute centroid
  let cx = 0;
  let cy = 0;
  for (const a of rawAtoms) {
    cx += a.x;
    cy += a.y;
  }
  if (rawAtoms.length > 0) {
    cx /= rawAtoms.length;
    cy /= rawAtoms.length;
  }

  const ts = Date.now().toString(36);
  const atoms: Atom[] = rawAtoms.map((a, idx) => ({
    id: `a_${ts}_${idx}`,
    element: a.element,
    x: centerOn.x + (a.x - cx) * scale,
    // Flip Y from MOLfile (Y-up) to SVG (Y-down)
    y: centerOn.y - (a.y - cy) * scale,
    charge: a.charge,
  }));

  const bonds: Bond[] = rawBonds.map((b, idx) => ({
    id: `b_${ts}_${idx}`,
    from: atoms[b.fromIdx].id,
    to: atoms[b.toIdx].id,
    order: b.order,
    stereo: b.stereo,
  }));

  return { atoms, bonds, name };
}

const ATOMIC_NUM_TO_SYMBOL: Record<number, string> = {
  1: 'H',
  3: 'Li',
  5: 'B',
  6: 'C',
  7: 'N',
  8: 'O',
  9: 'F',
  11: 'Na',
  12: 'Mg',
  14: 'Si',
  15: 'P',
  16: 'S',
  17: 'Cl',
  19: 'K',
  20: 'Ca',
  26: 'Fe',
  29: 'Cu',
  30: 'Zn',
  34: 'Se',
  35: 'Br',
  46: 'Pd',
  53: 'I',
};

function readXmlAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i');
  const m = tag.match(re);
  return m ? m[1] : null;
}

/**
 * Parse ChemDraw CDXML (<CDXML>...</CDXML>) XML text into a MoleculeGraph,
 * supporting atomic numbers, formal charges, bond orders, and wedge/dash stereo.
 */
export function fromCdxml(
  xmlText: string,
  centerOn: { x: number; y: number } = { x: 420, y: 280 }
): MoleculeGraph {
  const rawNodes: Array<{ cdxId: string; element: string; x: number; y: number; charge: number }> = [];
  const nodeByCdxId = new Map<string, number>();

  const nodeTagRe = /<n\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = nodeTagRe.exec(xmlText)) !== null) {
    const tag = match[0];
    const id = readXmlAttr(tag, 'id');
    const posStr = readXmlAttr(tag, 'p');
    if (!id || !posStr) continue;
    const parts = posStr.trim().split(/\s+/).map(Number);
    if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) continue;

    const elNumStr = readXmlAttr(tag, 'Element');
    const elNum = elNumStr ? parseInt(elNumStr, 10) : 6;
    const element = ATOMIC_NUM_TO_SYMBOL[elNum] ?? 'C';
    const chgStr = readXmlAttr(tag, 'Charge');
    const charge = chgStr ? parseInt(chgStr, 10) || 0 : 0;

    nodeByCdxId.set(id, rawNodes.length);
    rawNodes.push({ cdxId: id, element, x: parts[0], y: parts[1], charge });
  }

  if (rawNodes.length === 0) {
    throw new Error('유효한 CDXML 원자 데이터가 없습니다.');
  }

  const rawBonds: Array<{ fromIdx: number; toIdx: number; order: BondOrder; stereo: BondStereo }> = [];
  const bondTagRe = /<b\b[^>]*>/gi;
  while ((match = bondTagRe.exec(xmlText)) !== null) {
    const tag = match[0];
    const bId = readXmlAttr(tag, 'B');
    const eId = readXmlAttr(tag, 'E');
    if (!bId || !eId) continue;
    let fromIdx = nodeByCdxId.get(bId);
    let toIdx = nodeByCdxId.get(eId);
    if (fromIdx === undefined || toIdx === undefined) continue;

    const orderStr = readXmlAttr(tag, 'Order') ?? '1';
    const order: BondOrder = orderStr === '2' ? 2 : orderStr === '3' ? 3 : 1;
    const display = (readXmlAttr(tag, 'Display') ?? '').toLowerCase();
    let stereo: BondStereo = 'none';
    if (display === 'wedgebegin') {
      stereo = 'wedge';
    } else if (display === 'wedgeend') {
      stereo = 'wedge';
      [fromIdx, toIdx] = [toIdx, fromIdx];
    } else if (display === 'wedgedhashbegin' || display === 'hash') {
      stereo = 'dash';
    } else if (display === 'wedgedhashend') {
      stereo = 'dash';
      [fromIdx, toIdx] = [toIdx, fromIdx];
    }

    rawBonds.push({ fromIdx, toIdx, order, stereo });
  }

  let sumLen = 0;
  let lenCount = 0;
  for (const b of rawBonds) {
    const a1 = rawNodes[b.fromIdx];
    const a2 = rawNodes[b.toIdx];
    const d = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    if (d > 1e-3) {
      sumLen += d;
      lenCount++;
    }
  }
  const avgBond = lenCount > 0 ? sumLen / lenCount : 14.4;
  const scale = BOND_LENGTH / avgBond;

  let cx = 0;
  let cy = 0;
  for (const n of rawNodes) {
    cx += n.x;
    cy += n.y;
  }
  cx /= rawNodes.length;
  cy /= rawNodes.length;

  const ts = Date.now().toString(36);
  const atoms: Atom[] = rawNodes.map((n, idx) => ({
    id: `a_${ts}_${idx}`,
    element: n.element,
    x: centerOn.x + (n.x - cx) * scale,
    y: centerOn.y + (n.y - cy) * scale,
    charge: n.charge,
  }));

  const bonds: Bond[] = rawBonds.map((b, idx) => ({
    id: `b_${ts}_${idx}`,
    from: atoms[b.fromIdx].id,
    to: atoms[b.toIdx].id,
    order: b.order,
    stereo: b.stereo,
  }));

  return { atoms, bonds, name: 'ChemDraw Structure' };
}

