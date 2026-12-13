import { Atom, Bond } from './types';

export interface ElementInfo {
  symbol: string;
  name: string;
  atomicNumber: number;
  atomicWeight: number;
  exactMass: number;
  /** Valid neutral valences in ascending order */
  valences: number[];
  cpkColor: string;
  /** Whether implicit hydrogens are automatically added in skeletal drawings */
  organicSubset: boolean;
}

export const ELEMENTS: Record<string, ElementInfo> = {
  H:  { symbol: 'H',  name: 'Hydrogen',   atomicNumber: 1,  atomicWeight: 1.00794,  exactMass: 1.007825,  valences: [1],       cpkColor: '#475569', organicSubset: false },
  B:  { symbol: 'B',  name: 'Boron',      atomicNumber: 5,  atomicWeight: 10.811,   exactMass: 11.009305, valences: [3],       cpkColor: '#d97706', organicSubset: true },
  C:  { symbol: 'C',  name: 'Carbon',     atomicNumber: 6,  atomicWeight: 12.0107,  exactMass: 12.000000, valences: [4],       cpkColor: '#0f172a', organicSubset: true },
  N:  { symbol: 'N',  name: 'Nitrogen',   atomicNumber: 7,  atomicWeight: 14.0067,  exactMass: 14.003074, valences: [3],       cpkColor: '#2563eb', organicSubset: true },
  O:  { symbol: 'O',  name: 'Oxygen',     atomicNumber: 8,  atomicWeight: 15.9994,  exactMass: 15.994915, valences: [2],       cpkColor: '#dc2626', organicSubset: true },
  F:  { symbol: 'F',  name: 'Fluorine',   atomicNumber: 9,  atomicWeight: 18.9984,  exactMass: 18.998403, valences: [1],       cpkColor: '#16a34a', organicSubset: true },
  Na: { symbol: 'Na', name: 'Sodium',     atomicNumber: 11, atomicWeight: 22.98977, exactMass: 22.989769, valences: [1],       cpkColor: '#7c3aed', organicSubset: false },
  Mg: { symbol: 'Mg', name: 'Magnesium',  atomicNumber: 12, atomicWeight: 24.305,   exactMass: 23.985042, valences: [2],       cpkColor: '#059669', organicSubset: false },
  Al: { symbol: 'Al', name: 'Aluminum',   atomicNumber: 13, atomicWeight: 26.98154, exactMass: 26.981539, valences: [3],       cpkColor: '#64748b', organicSubset: false },
  Si: { symbol: 'Si', name: 'Silicon',    atomicNumber: 14, atomicWeight: 28.0855,  exactMass: 27.976927, valences: [4],       cpkColor: '#b45309', organicSubset: true },
  P:  { symbol: 'P',  name: 'Phosphorus', atomicNumber: 15, atomicWeight: 30.97376, exactMass: 30.973762, valences: [3, 5],    cpkColor: '#ea580c', organicSubset: true },
  S:  { symbol: 'S',  name: 'Sulfur',     atomicNumber: 16, atomicWeight: 32.065,   exactMass: 31.972071, valences: [2, 4, 6], cpkColor: '#ca8a04', organicSubset: true },
  Cl: { symbol: 'Cl', name: 'Chlorine',   atomicNumber: 17, atomicWeight: 35.453,   exactMass: 34.968853, valences: [1],       cpkColor: '#15803d', organicSubset: true },
  K:  { symbol: 'K',  name: 'Potassium',  atomicNumber: 19, atomicWeight: 39.0983,  exactMass: 38.963707, valences: [1],       cpkColor: '#7c3aed', organicSubset: false },
  Ca: { symbol: 'Ca', name: 'Calcium',    atomicNumber: 20, atomicWeight: 40.078,   exactMass: 39.962591, valences: [2],       cpkColor: '#059669', organicSubset: false },
  Fe: { symbol: 'Fe', name: 'Iron',       atomicNumber: 26, atomicWeight: 55.845,   exactMass: 55.934937, valences: [2, 3],    cpkColor: '#c2410c', organicSubset: false },
  Cu: { symbol: 'Cu', name: 'Copper',     atomicNumber: 29, atomicWeight: 63.546,   exactMass: 62.929597, valences: [1, 2],    cpkColor: '#b45309', organicSubset: false },
  Zn: { symbol: 'Zn', name: 'Zinc',       atomicNumber: 30, atomicWeight: 65.38,    exactMass: 63.929142, valences: [2],       cpkColor: '#4f46e5', organicSubset: false },
  As: { symbol: 'As', name: 'Arsenic',    atomicNumber: 33, atomicWeight: 74.9216,  exactMass: 74.921596, valences: [3, 5],    cpkColor: '#9333ea', organicSubset: true },
  Se: { symbol: 'Se', name: 'Selenium',   atomicNumber: 34, atomicWeight: 78.971,   exactMass: 79.916521, valences: [2, 4, 6], cpkColor: '#d97706', organicSubset: true },
  Br: { symbol: 'Br', name: 'Bromine',    atomicNumber: 35, atomicWeight: 79.904,   exactMass: 78.918337, valences: [1],       cpkColor: '#991b1b', organicSubset: true },
  I:  { symbol: 'I',  name: 'Iodine',     atomicNumber: 53, atomicWeight: 126.9045, exactMass: 126.90447, valences: [1],       cpkColor: '#6b21a8', organicSubset: true },
  Li: { symbol: 'Li', name: 'Lithium',    atomicNumber: 3,  atomicWeight: 6.941,    exactMass: 7.016004,  valences: [1],       cpkColor: '#7c3aed', organicSubset: false },
};

export const QUICK_ELEMENTS = ['C', 'N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I', 'B', 'Si', 'H'] as const;

export function getElementInfo(symbol: string): ElementInfo {
  return (
    ELEMENTS[symbol] ?? {
      symbol,
      name: symbol,
      atomicNumber: 0,
      atomicWeight: 0,
      exactMass: 0,
      valences: [4],
      cpkColor: '#334155',
      organicSubset: false,
    }
  );
}

export function getBondOrderSum(atomId: string, bonds: Bond[]): number {
  let sum = 0;
  for (const b of bonds) {
    if (b.from === atomId || b.to === atomId) {
      sum += b.order;
    }
  }
  return sum;
}

/**
 * Compute adjusted target valences taking formal charge into account.
 * Examples:
 *  - N+ -> target valence 4 (NH4+, R4N+, R-NO2)
 *  - O+ -> target valence 3 (H3O+)
 *  - O- -> target valence 1 (RO-, RCOO-)
 *  - C- / C+ -> target valence 3
 *  - B- -> target valence 4 (BH4-)
 */
export function getAdjustedValences(symbol: string, charge: number): number[] {
  const info = getElementInfo(symbol);
  if (charge === 0) return info.valences;

  if (symbol === 'C' || symbol === 'Si') {
    return [Math.max(0, 4 - Math.abs(charge))];
  }
  if (symbol === 'B') {
    if (charge < 0) return [Math.max(0, 3 - charge)]; // B- => 4
    return [Math.max(0, 3 - charge)];
  }
  if (symbol === 'N' || symbol === 'P') {
    if (charge > 0) return [3 + charge]; // N+ => 4
    return [Math.max(0, 3 + charge)]; // N- => 2
  }
  if (symbol === 'O' || symbol === 'S' || symbol === 'Se') {
    if (charge > 0) return info.valences.map((v) => v + charge); // O+ => 3
    return info.valences.map((v) => Math.max(0, v + charge)); // O- => 1
  }
  if (symbol === 'F' || symbol === 'Cl' || symbol === 'Br' || symbol === 'I') {
    if (charge < 0) return [0]; // Cl- => 0 bonds
    return [1 + charge];
  }
  return info.valences.map((v) => Math.max(0, v - Math.abs(charge)));
}

export function computeImplicitHydrogens(atom: Atom, bonds: Bond[]): number {
  if (atom.superatom) return 0; // Handled by functional group expansion
  const info = getElementInfo(atom.element);
  if (!info.organicSubset) return 0;

  const bondOrderSum = getBondOrderSum(atom.id, bonds);
  const rad = atom.radical ?? 0;
  const valences = getAdjustedValences(atom.element, atom.charge);

  // Pick the smallest valid valence >= bondOrderSum + radical electrons
  for (const v of valences) {
    if (bondOrderSum + rad <= v) {
      return v - bondOrderSum - rad;
    }
  }
  return 0;
}

export function checkAtomValence(
  atom: Atom,
  bonds: Bond[],
  superatomMaxExternalValence?: number
): { valid: boolean; bondOrderSum: number; maxValence: number } {
  const bondOrderSum = getBondOrderSum(atom.id, bonds);
  const rad = atom.radical ?? 0;
  if (atom.superatom) {
    const maxValence = superatomMaxExternalValence ?? 1;
    return { valid: bondOrderSum + rad <= maxValence, bondOrderSum, maxValence };
  }
  const valences = getAdjustedValences(atom.element, atom.charge);
  const maxValence = Math.max(...valences, 0);
  return {
    valid: bondOrderSum + rad <= maxValence,
    bondOrderSum,
    maxValence,
  };
}

export function toSubscript(n: number): string {
  const map: Record<string, string> = {
    '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
    '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  };
  return String(n)
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('');
}

export function formatCharge(charge: number): string {
  if (charge === 0) return '';
  if (charge === 1) return '+';
  if (charge === -1) return '−';
  return charge > 0 ? `${charge}+` : `${Math.abs(charge)}−`;
}
