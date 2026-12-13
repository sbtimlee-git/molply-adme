import { BondOrder } from './types';

export interface LocalGroupAtom {
  element: string;
  /** Local coordinates in units of bond length (1.0 = 1 bond), where attachment atom is at (0,0) and incoming bond comes from (-1, 0) */
  x: number;
  y: number;
  charge?: number;
}

export interface LocalGroupBond {
  from: number;
  to: number;
  order: BondOrder;
}

export interface FunctionalGroupDef {
  id: string;
  /** Right-facing label (bond comes from left: —COOH) */
  label: string;
  /** Left-facing label (bond comes from right: HOOC—) */
  leftLabel: string;
  description: string;
  /** Element used for coloring the group label */
  colorElement: string;
  /** Atom index 0 is ALWAYS the attachment atom */
  atoms: LocalGroupAtom[];
  bonds: LocalGroupBond[];
}

const S30 = 0.5;
const C30 = Math.sqrt(3) / 2; // ~0.866

export const FUNCTIONAL_GROUPS: Record<string, FunctionalGroupDef> = {
  OH: {
    id: 'OH',
    label: 'OH',
    leftLabel: 'HO',
    description: 'Hydroxyl (-OH)',
    colorElement: 'O',
    atoms: [{ element: 'O', x: 0, y: 0 }],
    bonds: [],
  },
  NH2: {
    id: 'NH2',
    label: 'NH₂',
    leftLabel: 'H₂N',
    description: 'Primary Amine (-NH₂)',
    colorElement: 'N',
    atoms: [{ element: 'N', x: 0, y: 0 }],
    bonds: [],
  },
  COOH: {
    id: 'COOH',
    label: 'COOH',
    leftLabel: 'HOOC',
    description: 'Carboxylic Acid (-COOH)',
    colorElement: 'O',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'O', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  CHO: {
    id: 'CHO',
    label: 'CHO',
    leftLabel: 'OHC',
    description: 'Aldehyde (-CHO)',
    colorElement: 'O',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
    ],
    bonds: [{ from: 0, to: 1, order: 2 }],
  },
  CN: {
    id: 'CN',
    label: 'CN',
    leftLabel: 'NC',
    description: 'Nitrile / Cyano (-C≡N)',
    colorElement: 'N',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'N', x: 1, y: 0 },
    ],
    bonds: [{ from: 0, to: 1, order: 3 }],
  },
  NO2: {
    id: 'NO2',
    label: 'NO₂',
    leftLabel: 'O₂N',
    description: 'Nitro (-NO₂)',
    colorElement: 'N',
    atoms: [
      { element: 'N', x: 0, y: 0, charge: 1 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'O', x: S30, y: C30, charge: -1 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  OMe: {
    id: 'OMe',
    label: 'OMe',
    leftLabel: 'MeO',
    description: 'Methoxy (-OCH₃)',
    colorElement: 'O',
    atoms: [
      { element: 'O', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
    ],
    bonds: [{ from: 0, to: 1, order: 1 }],
  },
  OEt: {
    id: 'OEt',
    label: 'OEt',
    leftLabel: 'EtO',
    description: 'Ethoxy (-OCH₂CH₃)',
    colorElement: 'O',
    atoms: [
      { element: 'O', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: 1.5, y: -C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
    ],
  },
  CF3: {
    id: 'CF3',
    label: 'CF₃',
    leftLabel: 'F₃C',
    description: 'Trifluoromethyl (-CF₃)',
    colorElement: 'F',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'F', x: S30, y: -C30 },
      { element: 'F', x: 1, y: 0 },
      { element: 'F', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  SO3H: {
    id: 'SO3H',
    label: 'SO₃H',
    leftLabel: 'HO₃S',
    description: 'Sulfonic Acid (-SO₃H)',
    colorElement: 'S',
    atoms: [
      { element: 'S', x: 0, y: 0 },
      { element: 'O', x: 0, y: -1 },
      { element: 'O', x: 0, y: 1 },
      { element: 'O', x: 1, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 2 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  CONH2: {
    id: 'CONH2',
    label: 'CONH₂',
    leftLabel: 'H₂NOC',
    description: 'Carboxamide (-CONH₂)',
    colorElement: 'N',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'N', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  Ac: {
    id: 'Ac',
    label: 'Ac',
    leftLabel: 'Ac',
    description: 'Acetyl (-C(=O)CH₃)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'C', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  NHAc: {
    id: 'NHAc',
    label: 'NHAc',
    leftLabel: 'AcHN',
    description: 'Acetamido (-NHC(=O)CH₃)',
    colorElement: 'N',
    atoms: [
      { element: 'N', x: 0, y: 0 },
      { element: 'C', x: C30, y: S30 },
      { element: 'O', x: C30, y: S30 + 1 },
      { element: 'C', x: 2 * C30, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 2 },
      { from: 1, to: 3, order: 1 },
    ],
  },
  Ph: {
    id: 'Ph',
    label: 'Ph',
    leftLabel: 'Ph',
    description: 'Phenyl (-C₆H₅)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: 1.5, y: -C30 },
      { element: 'C', x: 2.0, y: 0 },
      { element: 'C', x: 1.5, y: C30 },
      { element: 'C', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 1, to: 2, order: 1 },
      { from: 2, to: 3, order: 2 },
      { from: 3, to: 4, order: 1 },
      { from: 4, to: 5, order: 2 },
      { from: 5, to: 0, order: 1 },
    ],
  },
  Boc: {
    id: 'Boc',
    label: 'Boc',
    leftLabel: 'Boc',
    description: 'tert-Butoxycarbonyl (-CO₂tBu)',
    colorElement: 'O',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'O', x: S30, y: C30 },
      { element: 'C', x: 1.5, y: C30 },
      { element: 'C', x: 2.5, y: C30 },
      { element: 'C', x: 1.5, y: C30 - 1 },
      { element: 'C', x: 1.5, y: C30 + 1 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
      { from: 2, to: 3, order: 1 },
      { from: 3, to: 4, order: 1 },
      { from: 3, to: 5, order: 1 },
      { from: 3, to: 6, order: 1 },
    ],
  },
  tBu: {
    id: 'tBu',
    label: 't-Bu',
    leftLabel: 't-Bu',
    description: 'tert-Butyl (-C(CH₃)₃)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: 1, y: 0 },
      { element: 'C', x: 0, y: -1 },
      { element: 'C', x: 0, y: 1 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  Me: {
    id: 'Me',
    label: 'Me',
    leftLabel: 'Me',
    description: 'Methyl (-CH₃)',
    colorElement: 'C',
    atoms: [{ element: 'C', x: 0, y: 0 }],
    bonds: [],
  },
  PO3H2: {
    id: 'PO3H2',
    label: 'PO₃H₂',
    leftLabel: 'H₂O₃P',
    description: 'Phosphonic Acid (-PO₃H₂)',
    colorElement: 'P',
    atoms: [
      { element: 'P', x: 0, y: 0 },
      { element: 'O', x: 0, y: -1 },
      { element: 'O', x: 1, y: 0 },
      { element: 'O', x: 0, y: 1 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  // Extended organic groups recognized via Text Formula Input
  Et: {
    id: 'Et',
    label: 'Et',
    leftLabel: 'Et',
    description: 'Ethyl (-CH₂CH₃)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
    ],
    bonds: [{ from: 0, to: 1, order: 1 }],
  },
  iPr: {
    id: 'iPr',
    label: 'i-Pr',
    leftLabel: 'i-Pr',
    description: 'Isopropyl (-CH(CH₃)₂)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  nPr: {
    id: 'nPr',
    label: 'n-Pr',
    leftLabel: 'n-Pr',
    description: 'Propyl (-CH₂CH₂CH₃)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: 1.5, y: -C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
    ],
  },
  nBu: {
    id: 'nBu',
    label: 'n-Bu',
    leftLabel: 'n-Bu',
    description: 'Butyl (-CH₂CH₂CH₂CH₃)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: 1.5, y: -C30 },
      { element: 'C', x: 2.0, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
      { from: 2, to: 3, order: 1 },
    ],
  },
  Bn: {
    id: 'Bn',
    label: 'Bn',
    leftLabel: 'Bn',
    description: 'Benzyl (-CH₂Ph)',
    colorElement: 'C',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'C', x: 1, y: 0 },
      { element: 'C', x: 1 + S30, y: -C30 },
      { element: 'C', x: 2.5, y: -C30 },
      { element: 'C', x: 3.0, y: 0 },
      { element: 'C', x: 2.5, y: C30 },
      { element: 'C', x: 1 + S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 2 },
      { from: 2, to: 3, order: 1 },
      { from: 3, to: 4, order: 2 },
      { from: 4, to: 5, order: 1 },
      { from: 5, to: 6, order: 2 },
      { from: 6, to: 1, order: 1 },
    ],
  },
  OBn: {
    id: 'OBn',
    label: 'OBn',
    leftLabel: 'BnO',
    description: 'Benzyloxy (-OCH₂Ph)',
    colorElement: 'O',
    atoms: [
      { element: 'O', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: 1.5, y: -C30 },
      { element: 'C', x: 2.0, y: -2 * C30 },
      { element: 'C', x: 3.0, y: -2 * C30 },
      { element: 'C', x: 3.5, y: -C30 },
      { element: 'C', x: 3.0, y: 0 },
      { element: 'C', x: 2.0, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
      { from: 2, to: 3, order: 2 },
      { from: 3, to: 4, order: 1 },
      { from: 4, to: 5, order: 2 },
      { from: 5, to: 6, order: 1 },
      { from: 6, to: 7, order: 2 },
      { from: 7, to: 2, order: 1 },
    ],
  },
  COOMe: {
    id: 'COOMe',
    label: 'COOMe',
    leftLabel: 'MeOOC',
    description: 'Methyl Ester (-CO₂CH₃)',
    colorElement: 'O',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'O', x: S30, y: C30 },
      { element: 'C', x: 1.5, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
      { from: 2, to: 3, order: 1 },
    ],
  },
  COOEt: {
    id: 'COOEt',
    label: 'COOEt',
    leftLabel: 'EtOOC',
    description: 'Ethyl Ester (-CO₂CH₂CH₃)',
    colorElement: 'O',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
      { element: 'O', x: S30, y: C30 },
      { element: 'C', x: 1.5, y: C30 },
      { element: 'C', x: 2.0, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
      { from: 2, to: 3, order: 1 },
      { from: 3, to: 4, order: 1 },
    ],
  },
  NMe2: {
    id: 'NMe2',
    label: 'NMe₂',
    leftLabel: 'Me₂N',
    description: 'Dimethylamino (-N(CH₃)₂)',
    colorElement: 'N',
    atoms: [
      { element: 'N', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
      { element: 'C', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  NHMe: {
    id: 'NHMe',
    label: 'NHMe',
    leftLabel: 'MeHN',
    description: 'Methylamino (-NHCH₃)',
    colorElement: 'N',
    atoms: [
      { element: 'N', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
    ],
    bonds: [{ from: 0, to: 1, order: 1 }],
  },
  OCF3: {
    id: 'OCF3',
    label: 'OCF₃',
    leftLabel: 'F₃CO',
    description: 'Trifluoromethoxy (-OCF₃)',
    colorElement: 'O',
    atoms: [
      { element: 'O', x: 0, y: 0 },
      { element: 'C', x: 1, y: 0 },
      { element: 'F', x: 1 + S30, y: -C30 },
      { element: 'F', x: 2, y: 0 },
      { element: 'F', x: 1 + S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
      { from: 1, to: 3, order: 1 },
      { from: 1, to: 4, order: 1 },
    ],
  },
  SO2Me: {
    id: 'SO2Me',
    label: 'SO₂Me',
    leftLabel: 'MeO₂S',
    description: 'Mesyl / Methylsulfonyl (-SO₂CH₃)',
    colorElement: 'S',
    atoms: [
      { element: 'S', x: 0, y: 0 },
      { element: 'O', x: 0, y: -1 },
      { element: 'O', x: 0, y: 1 },
      { element: 'C', x: 1, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 2 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  CH2OH: {
    id: 'CH2OH',
    label: 'CH₂OH',
    leftLabel: 'HOCH₂',
    description: 'Hydroxymethyl (-CH₂OH)',
    colorElement: 'O',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'O', x: S30, y: -C30 },
    ],
    bonds: [{ from: 0, to: 1, order: 1 }],
  },
  NHBoc: {
    id: 'NHBoc',
    label: 'NHBoc',
    leftLabel: 'BocHN',
    description: 'Boc-amino (-NHCO₂tBu)',
    colorElement: 'N',
    atoms: [
      { element: 'N', x: 0, y: 0 },
      { element: 'C', x: 1, y: 0 },
      { element: 'O', x: 1 + S30, y: -C30 },
      { element: 'O', x: 1 + S30, y: C30 },
      { element: 'C', x: 2.5, y: C30 },
      { element: 'C', x: 3.5, y: C30 },
      { element: 'C', x: 2.5, y: C30 - 1 },
      { element: 'C', x: 2.5, y: C30 + 1 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 2 },
      { from: 1, to: 3, order: 1 },
      { from: 3, to: 4, order: 1 },
      { from: 4, to: 5, order: 1 },
      { from: 4, to: 6, order: 1 },
      { from: 4, to: 7, order: 1 },
    ],
  },
  SMe: {
    id: 'SMe',
    label: 'SMe',
    leftLabel: 'MeS',
    description: 'Methylthio (-SCH₃)',
    colorElement: 'S',
    atoms: [
      { element: 'S', x: 0, y: 0 },
      { element: 'C', x: S30, y: -C30 },
    ],
    bonds: [{ from: 0, to: 1, order: 1 }],
  },
  TMS: {
    id: 'TMS',
    label: 'TMS',
    leftLabel: 'TMS',
    description: 'Trimethylsilyl (-Si(CH₃)₃)',
    colorElement: 'Si',
    atoms: [
      { element: 'Si', x: 0, y: 0 },
      { element: 'C', x: 1, y: 0 },
      { element: 'C', x: 0, y: -1 },
      { element: 'C', x: 0, y: 1 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  CCl3: {
    id: 'CCl3',
    label: 'CCl₃',
    leftLabel: 'Cl₃C',
    description: 'Trichloromethyl (-CCl₃)',
    colorElement: 'Cl',
    atoms: [
      { element: 'C', x: 0, y: 0 },
      { element: 'Cl', x: S30, y: -C30 },
      { element: 'Cl', x: 1, y: 0 },
      { element: 'Cl', x: S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  OTf: {
    id: 'OTf',
    label: 'OTf',
    leftLabel: 'TfO',
    description: 'Triflate (-OSO₂CF₃)',
    colorElement: 'O',
    atoms: [
      { element: 'O', x: 0, y: 0 },
      { element: 'S', x: 1, y: 0 },
      { element: 'O', x: 1, y: -1 },
      { element: 'O', x: 1, y: 1 },
      { element: 'C', x: 2, y: 0 },
      { element: 'F', x: 2 + S30, y: -C30 },
      { element: 'F', x: 3, y: 0 },
      { element: 'F', x: 2 + S30, y: C30 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 2 },
      { from: 1, to: 3, order: 2 },
      { from: 1, to: 4, order: 1 },
      { from: 4, to: 5, order: 1 },
      { from: 4, to: 6, order: 1 },
      { from: 4, to: 7, order: 1 },
    ],
  },
  OTs: {
    id: 'OTs',
    label: 'OTs',
    leftLabel: 'TsO',
    description: 'Tosylate (-OSO₂C₆H₄CH₃)',
    colorElement: 'O',
    atoms: [
      { element: 'O', x: 0, y: 0 },
      { element: 'S', x: 1, y: 0 },
      { element: 'O', x: 1, y: -1 },
      { element: 'O', x: 1, y: 1 },
      { element: 'C', x: 2, y: 0 },
      { element: 'C', x: 2 + S30, y: -C30 },
      { element: 'C', x: 3.5, y: -C30 },
      { element: 'C', x: 4, y: 0 },
      { element: 'C', x: 3.5, y: C30 },
      { element: 'C', x: 2 + S30, y: C30 },
      { element: 'C', x: 5, y: 0 },
    ],
    bonds: [
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 2 },
      { from: 1, to: 3, order: 2 },
      { from: 1, to: 4, order: 1 },
      { from: 4, to: 5, order: 2 },
      { from: 5, to: 6, order: 1 },
      { from: 6, to: 7, order: 2 },
      { from: 7, to: 8, order: 1 },
      { from: 8, to: 9, order: 2 },
      { from: 9, to: 4, order: 1 },
      { from: 7, to: 10, order: 1 },
    ],
  },
};

const PALETTE_GROUP_IDS = [
  'OH',
  'NH2',
  'COOH',
  'CHO',
  'CN',
  'NO2',
  'OMe',
  'OEt',
  'CF3',
  'SO3H',
  'CONH2',
  'Ac',
  'NHAc',
  'Ph',
  'Boc',
  'tBu',
  'Me',
  'PO3H2',
] as const;

export const FUNCTIONAL_GROUP_LIST: FunctionalGroupDef[] = PALETTE_GROUP_IDS.map(
  (id) => FUNCTIONAL_GROUPS[id]
);

/**
 * Single-heavy-atom functional groups that map directly to a native element
 * so implicit hydrogens adjust automatically on every bond/ring/charge edit
 * (e.g., OH -> H2O / OH / O, NH2 -> NH3 / NH2 / NH / N).
 */
export const NATIVE_ELEMENT_GROUPS: Record<string, string> = {
  OH: 'O',
  NH2: 'N',
};

/**
 * Compute internal bond-order sum on the attachment atom (index 0) inside a functional group.
 */
export function getGroupInternalBondOrder(groupId: string): number {
  const def = FUNCTIONAL_GROUPS[groupId];
  if (!def) return 0;
  let sum = 0;
  for (const b of def.bonds) {
    if (b.from === 0 || b.to === 0) {
      sum += b.order;
    }
  }
  return sum;
}

/**
 * Compute dynamic display label for a superatom based on its external bond-order sum
 * so hydrogens automatically update when placed in the middle of a chain or branched.
 */
export function getDynamicSuperatomLabel(
  groupId: string,
  externalBondOrderSum: number,
  left: boolean
): { text: string; visible: boolean } {
  const def = FUNCTIONAL_GROUPS[groupId];
  if (!def) return { text: groupId, visible: true };

  if (groupId === 'OH') {
    if (externalBondOrderSum <= 0) return { text: 'H₂O', visible: true };
    if (externalBondOrderSum === 1) return { text: left ? 'HO' : 'OH', visible: true };
    return { text: 'O', visible: true };
  }

  if (groupId === 'NH2') {
    if (externalBondOrderSum <= 0) return { text: 'NH₃', visible: true };
    if (externalBondOrderSum === 1) return { text: left ? 'H₂N' : 'NH₂', visible: true };
    if (externalBondOrderSum === 2) return { text: left ? 'HN' : 'NH', visible: true };
    return { text: 'N', visible: true };
  }

  if (groupId === 'CHO') {
    if (externalBondOrderSum <= 0) return { text: 'HCHO', visible: true };
    if (externalBondOrderSum === 1) return { text: left ? 'OHC' : 'CHO', visible: true };
    return { text: 'CO', visible: true };
  }

  if (groupId === 'NHAc') {
    if (externalBondOrderSum <= 0) return { text: 'H₂NAc', visible: true };
    if (externalBondOrderSum === 1) return { text: left ? 'AcHN' : 'NHAc', visible: true };
    return { text: left ? 'AcN' : 'NAc', visible: true };
  }

  if (groupId === 'NHMe') {
    if (externalBondOrderSum <= 0) return { text: 'MeNH₂', visible: true };
    if (externalBondOrderSum === 1) return { text: left ? 'MeHN' : 'NHMe', visible: true };
    return { text: left ? 'MeN' : 'NMe', visible: true };
  }

  if (groupId === 'NHBoc') {
    if (externalBondOrderSum <= 0) return { text: 'BocNH₂', visible: true };
    if (externalBondOrderSum === 1) return { text: left ? 'BocHN' : 'NHBoc', visible: true };
    return { text: left ? 'BocN' : 'NBoc', visible: true };
  }

  if (groupId === 'Me') {
    if (externalBondOrderSum <= 0) return { text: 'CH₄', visible: true };
    if (externalBondOrderSum === 1) return { text: 'Me', visible: true };
    return { text: '', visible: false };
  }

  return { text: left ? def.leftLabel : def.label, visible: true };
}

export type ParsedAtomFormula =
  | { kind: 'group'; groupId: string }
  | { kind: 'element'; element: string; charge: number; showLabel?: boolean };

const SUB_TO_ASCII: Record<string, string> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
  '⁺': '+',
  '⁻': '-',
  '−': '-',
};

function normalizeFormulaInput(raw: string): string {
  let out = '';
  for (const ch of raw.trim()) {
    out += SUB_TO_ASCII[ch] ?? ch;
  }
  return out.replace(/\s+/g, '');
}

const GROUP_ALIAS_TABLE: Record<string, string> = {
  // Hydroxyl / Amine (mapped to native elements via NATIVE_ELEMENT_GROUPS)
  oh: 'OH',
  ho: 'OH',
  nh2: 'NH2',
  h2n: 'NH2',
  nh: 'NH2',
  hn: 'NH2',
  // Carboxylic / Carbonyl / Nitrile / Nitro
  cooh: 'COOH',
  hooc: 'COOH',
  co2h: 'COOH',
  ho2c: 'COOH',
  cho: 'CHO',
  ohc: 'CHO',
  cn: 'CN',
  nc: 'CN',
  no2: 'NO2',
  o2n: 'NO2',
  // Alkoxy / Alkyl / Aryl
  ome: 'OMe',
  meo: 'OMe',
  och3: 'OMe',
  ch3o: 'OMe',
  h3co: 'OMe',
  oet: 'OEt',
  eto: 'OEt',
  och2ch3: 'OEt',
  oc2h5: 'OEt',
  c2h5o: 'OEt',
  obn: 'OBn',
  bno: 'OBn',
  och2ph: 'OBn',
  ocf3: 'OCF3',
  f3co: 'OCF3',
  cf3: 'CF3',
  f3c: 'CF3',
  ccl3: 'CCl3',
  cl3c: 'CCl3',
  so3h: 'SO3H',
  ho3s: 'SO3H',
  so2me: 'SO2Me',
  meo2s: 'SO2Me',
  so2ch3: 'SO2Me',
  ms: 'SO2Me',
  conh2: 'CONH2',
  h2noc: 'CONH2',
  'c(o)nh2': 'CONH2',
  ac: 'Ac',
  come: 'Ac',
  coch3: 'Ac',
  meco: 'Ac',
  ch3co: 'Ac',
  nhac: 'NHAc',
  achn: 'NHAc',
  acnh: 'NHAc',
  nhcome: 'NHAc',
  nhcoch3: 'NHAc',
  ph: 'Ph',
  c6h5: 'Ph',
  boc: 'Boc',
  co2tbu: 'Boc',
  nhboc: 'NHBoc',
  bochn: 'NHBoc',
  bocnh: 'NHBoc',
  't-bu': 'tBu',
  tbu: 'tBu',
  'c(ch3)3': 'tBu',
  cme3: 'tBu',
  'i-pr': 'iPr',
  ipr: 'iPr',
  'ch(ch3)2': 'iPr',
  chme2: 'iPr',
  'n-pr': 'nPr',
  npr: 'nPr',
  pr: 'nPr',
  'n-bu': 'nBu',
  nbu: 'nBu',
  bu: 'nBu',
  me: 'Me',
  et: 'Et',
  ch2ch3: 'Et',
  c2h5: 'Et',
  bn: 'Bn',
  ch2ph: 'Bn',
  coome: 'COOMe',
  co2me: 'COOMe',
  meooc: 'COOMe',
  meo2c: 'COOMe',
  cooet: 'COOEt',
  co2et: 'COOEt',
  etooc: 'COOEt',
  eto2c: 'COOEt',
  nme2: 'NMe2',
  me2n: 'NMe2',
  'n(ch3)2': 'NMe2',
  'n(me)2': 'NMe2',
  nhme: 'NHMe',
  mehn: 'NHMe',
  nhch3: 'NHMe',
  ch3hn: 'NHMe',
  ch2oh: 'CH2OH',
  hoch2: 'CH2OH',
  sme: 'SMe',
  mes: 'SMe',
  sch3: 'SMe',
  ch3s: 'SMe',
  tms: 'TMS',
  sime3: 'TMS',
  'si(ch3)3': 'TMS',
  otf: 'OTf',
  tfo: 'OTf',
  ots: 'OTs',
  tso: 'OTs',
  po3h2: 'PO3H2',
  h2o3p: 'PO3H2',
};

const RECOGNIZED_ELEMENTS: Record<string, string> = {
  c: 'C',
  h: 'H',
  n: 'N',
  o: 'O',
  s: 'S',
  p: 'P',
  f: 'F',
  cl: 'Cl',
  br: 'Br',
  i: 'I',
  b: 'B',
  si: 'Si',
  se: 'Se',
  na: 'Na',
  k: 'K',
  li: 'Li',
  mg: 'Mg',
  ca: 'Ca',
  zn: 'Zn',
  fe: 'Fe',
  cu: 'Cu',
  pd: 'Pd',
};

/**
 * Parse a user-typed chemical text (e.g. "OMe", "MeO", "NH2", "H2N", "COOH", "Cl", "O-", "NH3+", "CH3", "Et")
 * into a structured element or functional group superatom assignment.
 * Returns null if the text does not represent a recognized chemical formula.
 */
export function parseAtomFormulaInput(raw: string): ParsedAtomFormula | null {
  const norm = normalizeFormulaInput(raw);
  if (!norm) return null;

  const lower = norm.toLowerCase();

  // 1. Check exact functional group aliases (right-facing, left-facing, and expanded forms)
  const groupId = GROUP_ALIAS_TABLE[lower];
  if (groupId) {
    const nativeEl = NATIVE_ELEMENT_GROUPS[groupId];
    if (nativeEl) {
      return { kind: 'element', element: nativeEl, charge: 0 };
    }
    return { kind: 'group', groupId };
  }

  // 2. Parse trailing formal charge: e.g. "O-", "N+", "NH3+", "H3N+", "Mg2+", "S2-"
  let body = norm;
  let charge = 0;
  const chargeMatch = body.match(/^(.*?)([1-3])?([+-])$/);
  if (chargeMatch && chargeMatch[1]) {
    const prefix = chargeMatch[1];
    const digit = chargeMatch[2];
    const sign = chargeMatch[3] === '+' ? 1 : -1;
    // If digit immediately follows 'H' (e.g. NH3+, NH2-, CH3+), it is a hydrogen count, not charge magnitude!
    if (digit && !/H$/i.test(prefix)) {
      body = prefix;
      charge = parseInt(digit, 10) * sign;
    } else {
      body = prefix + (digit ?? '');
      charge = sign;
    }
  }

  // 3. Direct single element: e.g. "C", "O", "N", "Cl", "Br", "Si", "Na"
  const directEl = RECOGNIZED_ELEMENTS[body.toLowerCase()];
  if (directEl) {
    return {
      kind: 'element',
      element: directEl,
      charge,
      showLabel: directEl === 'C' ? true : undefined,
    };
  }

  // 4. Element + hydrogens in either order: e.g. "CH3", "H3C", "NH3", "H3N", "SH", "HS", "PH2", "SiH3"
  const elFirst = body.match(/^([A-Za-z]{1,2})H([1-4])?$/);
  if (elFirst) {
    const el = RECOGNIZED_ELEMENTS[elFirst[1].toLowerCase()];
    if (el) {
      return {
        kind: 'element',
        element: el,
        charge,
        showLabel: el === 'C' ? true : undefined,
      };
    }
  }

  const hFirst = body.match(/^H([1-4])?([A-Za-z]{1,2})$/);
  if (hFirst) {
    const el = RECOGNIZED_ELEMENTS[hFirst[2].toLowerCase()];
    if (el) {
      return {
        kind: 'element',
        element: el,
        charge,
        showLabel: el === 'C' ? true : undefined,
      };
    }
  }

  return null;
}


