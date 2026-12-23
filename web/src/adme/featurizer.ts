import * as OCL from 'openchemlib';

/**
 * Shared 100%-deterministic, atom-order-invariant Molecular Featurizer
 * for the MolPly-ADME browser-local ONNX ML Engine.
 *
 * Used IDENTICALLY during offline TDC model training (via Node.js) and live
 * client-side browser inference (via onnxruntime-web), guaranteeing bit-exact
 * feature parity with zero server calls.
 *
 * Feature Layout (total = 1572 float32):
 *   [0 .. 1023]    1024-dim Circular ECFP4-style Count Fingerprint (radius 0..2, log1p)
 *   [1024 .. 1535]  512-dim Circular FCFP4 Pharmacophore Count Fingerprint (radius 0..2, log1p)
 *   [1536 .. 1571]   36-dim Continuous PhysChem & Medicinal-Chemistry Graph Descriptors
 */

export const ECFP_DIM = 1024;
export const FCFP_DIM = 512;
export const DESC_DIM = 36;
export const FEATURE_DIM = ECFP_DIM + FCFP_DIM + DESC_DIM; // 1572

export const DESC_NAMES = [
  'mw',
  'clogp',
  'osirisLogS',
  'esolLogS',
  'tpsa',
  'hbd',
  'hba',
  'rotb',
  'heavyAtoms',
  'ringCount',
  'aromaticRings',
  'aliphaticRings',
  'fsp3',
  'aromAtomFrac',
  'heteroAtomCount',
  'heteroFrac',
  'nCount',
  'oCount',
  'sCount',
  'pCount',
  'fCount',
  'clCount',
  'brICount',
  'stereoCenters',
  'largestRingSize',
  'basicNitrogenCount',
  'acidicGroupCount',
  'amideCount',
  'aliphaticAmineNH',
  'aromaticNHOrOH',
  'nitroCount',
  'halogenCount',
  'netChargeApprox',
  'tpsaPerHeavy',
  'clogpPerMw100',
  'qedPhysChem',
] as const;

/** Clean 32-bit integer avalanche hash (Murmur3 fmix32). */
function mix32(h: number): number {
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}

/** Combine two 32-bit unsigned integers cleanly. */
function combineHash(acc: number, v: number): number {
  let h = (acc ^ Math.imul(v >>> 0, 0x9e3779b1)) >>> 0;
  h = ((h << 13) | (h >>> 19)) >>> 0;
  return (Math.imul(h, 5) + 0xe6546b64) >>> 0;
}

function ads(x: number, a: number, b: number, c: number, d: number, e: number, f: number, dmax: number): number {
  const t1 = 1 / (1 + Math.exp(-(x - c + d / 2) / e));
  const t2 = 1 - 1 / (1 + Math.exp(-(x - c - d / 2) / f));
  return Math.max(1e-6, Math.min(1, (a + b * t1 * t2) / dmax));
}

function computeQedPhysChem(
  mw: number,
  alogp: number,
  hba: number,
  hbd: number,
  psa: number,
  rotb: number,
  arom: number
): number {
  const dMw = ads(mw, 2.817065973, 392.5754953, 290.7489764, 2.419764353, 49.22325677, 65.37051707, 104.9805561);
  const dLogp = ads(alogp, 3.172690585, 137.8624751, 2.534937431, 4.581497897, 0.822739154, 0.576295591, 131.3186604);
  const dHba = ads(hba, 2.948620388, 160.4605972, 3.615294657, 4.435986202, 0.290141953, 1.300669958, 148.7763046);
  const dHbd = ads(hbd, 1.618662227, 1010.051101, 0.985094388, 0.000000000001, 0.713820843, 0.920922555, 258.1632616);
  const dPsa = ads(psa, 1.876861559, 125.2232657, 62.90773554, 87.83366614, 12.01999824, 28.51324732, 104.5686167);
  const dRotb = ads(rotb, 0.01, 272.4121427, 2.55837997, 1.565547684, 1.271567166, 2.758063707, 105.4420403);
  const dArom = ads(arom, 3.21778897, 957.7374108, 2.274627939, 0.000000000001, 1.317690384, 0.375760881, 312.337261);
  const wSum = 0.66 + 0.46 + 0.05 + 0.61 + 0.06 + 0.65 + 0.48;
  const logSum =
    0.66 * Math.log(dMw) +
    0.46 * Math.log(dLogp) +
    0.05 * Math.log(dHba) +
    0.61 * Math.log(dHbd) +
    0.06 * Math.log(dPsa) +
    0.65 * Math.log(dRotb) +
    0.48 * Math.log(dArom);
  return Math.exp(logSum / wSum);
}

function safeFloat(v: number, min = -1e4, max = 1e4): number {
  if (!Number.isFinite(v)) return 0;
  return v < min ? min : v > max ? max : v;
}

/**
 * Parse and keep largest organic fragment (fast salt-stripping).
 * Since featurizeOclMolecule is mathematically atom-order invariant, no extra
 * IDCode roundtrip is required for feature extraction.
 */
export function parseLargestFragmentFast(smiles: string): OCL.Molecule | null {
  const cleaned = smiles.trim();
  if (!cleaned) return null;
  try {
    const parsed = OCL.Molecule.fromSmiles(cleaned);
    if (parsed.getAllAtoms() === 0) return null;
    let best = parsed;
    if (cleaned.includes('.')) {
      const frags = parsed.getFragments();
      if (frags.length > 1) {
        best = frags.reduce(
          (a: OCL.Molecule, b: OCL.Molecule) => (b.getAllAtoms() > a.getAllAtoms() ? b : a),
          frags[0]
        );
      }
    }
    best.ensureHelperArrays(OCL.Molecule.cHelperRings);
    return best;
  } catch {
    return null;
  }
}

/**
 * Extract the 1572-dim Float32Array molecular feature vector from an OpenChemLib Molecule.
 * Mathematically invariant to input atom ordering.
 */
export function featurizeOclMolecule(mol: OCL.Molecule): Float32Array {
  mol.ensureHelperArrays(OCL.Molecule.cHelperRings);
  const out = new Float32Array(FEATURE_DIM);
  const nAll = mol.getAllAtoms();

  // Map heavy atoms (skip explicit H atoms if any)
  const heavyIndices: number[] = [];
  const atomToHeavy = new Int32Array(nAll).fill(-1);
  for (let i = 0; i < nAll; i++) {
    if (mol.getAtomicNo(i) > 1) {
      atomToHeavy[i] = heavyIndices.length;
      heavyIndices.push(i);
    }
  }
  const nHeavy = heavyIndices.length;
  if (nHeavy === 0) return out;

  // Build heavy-atom adjacency list with bond type codes
  const nbrIdx: number[][] = new Array(nHeavy);
  const nbrBondCode: number[][] = new Array(nHeavy);
  for (let hi = 0; hi < nHeavy; hi++) {
    const a = heavyIndices[hi];
    const deg = mol.getConnAtoms(a);
    const idxs: number[] = [];
    const codes: number[] = [];
    for (let k = 0; k < deg; k++) {
      const nb = mol.getConnAtom(a, k);
      const nbHi = atomToHeavy[nb];
      if (nbHi < 0) continue;
      const b = mol.getConnBond(a, k);
      const orderCode = mol.isAromaticBond(b) ? 4 : Math.min(3, Math.max(1, mol.getBondOrder(b)));
      const ringFlag = mol.isRingBond(b) ? 8 : 0;
      idxs.push(nbHi);
      codes.push(orderCode | ringFlag);
    }
    nbrIdx[hi] = idxs;
    nbrBondCode[hi] = codes;
  }

  // -------------------------------------------------------------------------
  // Atom-level medicinal-chemistry roles (shared by FCFP4 & PhysChem block)
  // -------------------------------------------------------------------------
  const pharmMask = new Uint8Array(nHeavy);
  // Bit 0: HBD, Bit 1: HBA, Bit 2: Aromatic, Bit 3: PosIonizable,
  // Bit 4: NegIonizable, Bit 5: Halogen, Bit 6: Hydrophobic

  let totalC = 0;
  let sp3C = 0;
  let aromAtoms = 0;
  let heteroAtoms = 0;
  let nCount = 0;
  let oCount = 0;
  let sCount = 0;
  let pCount = 0;
  let fCount = 0;
  let clCount = 0;
  let brICount = 0;
  let basicNitrogenCount = 0;
  let acidicGroupCount = 0;
  let amideCount = 0;
  let aliphaticAmineNH = 0;
  let aromaticNHOrOH = 0;
  let nitroCount = 0;

  for (let hi = 0; hi < nHeavy; hi++) {
    const a = heavyIndices[hi];
    const z = mol.getAtomicNo(a);
    const isArom = mol.isAromaticAtom(a);
    const allH = mol.getAllHydrogens(a);
    const chg = mol.getAtomCharge(a);
    const deg = mol.getConnAtoms(a);

    let pm = isArom ? 4 : 0; // Bit 2: Aromatic
    if (isArom) aromAtoms++;
    if (chg > 0) pm |= 8;
    if (chg < 0) pm |= 16;

    if (z === 6) {
      totalC++;
      const pi = mol.getAtomPi(a);
      if (!isArom && pi === 0) sp3C++;

      let bondedToPolarHetero = false;
      let hasDoubleO = false;
      let hasOH = false;
      let hasN = false;
      for (let k = 0; k < deg; k++) {
        const nb = mol.getConnAtom(a, k);
        const b = mol.getConnBond(a, k);
        const nbZ = mol.getAtomicNo(nb);
        if (nbZ === 7 || nbZ === 8 || nbZ === 9 || nbZ === 15) bondedToPolarHetero = true;
        if (!isArom && pi === 1) {
          if (nbZ === 8) {
            if (mol.getBondOrder(b) === 2) hasDoubleO = true;
            else if (mol.getBondOrder(b) === 1 && (mol.getAllHydrogens(nb) >= 1 || mol.getAtomCharge(nb) < 0)) {
              hasOH = true;
            }
          } else if (nbZ === 7 && mol.getBondOrder(b) === 1) {
            hasN = true;
          }
        }
      }
      if (!bondedToPolarHetero) pm |= 64; // Hydrophobic carbon
      if (hasDoubleO && hasOH) {
        acidicGroupCount++;
        pm |= 16; // Negative ionizable carboxylate center
      }
      if (hasDoubleO && hasN) amideCount++;
    } else {
      heteroAtoms++;
      if (z === 7) {
        nCount++;
        if (allH > 0) pm |= 1; // HBD
        const pi = mol.getAtomPi(a);

        let oNbrs = 0;
        let adjToCarbonylOrSulfonyl = false;
        let adjToAromC = false;
        let hasNonAromDoubleC = false;
        for (let k = 0; k < deg; k++) {
          const nb = mol.getConnAtom(a, k);
          const b = mol.getConnBond(a, k);
          const nbZ = mol.getAtomicNo(nb);
          if (nbZ === 8) oNbrs++;
          if (nbZ === 6 && mol.isAromaticAtom(nb)) adjToAromC = true;
          if (!isArom && mol.getBondOrder(b) === 2 && nbZ === 6) hasNonAromDoubleC = true;
          if (nbZ === 6 || nbZ === 16) {
            const nbDeg = mol.getConnAtoms(nb);
            for (let m = 0; m < nbDeg; m++) {
              const nb2 = mol.getConnAtom(nb, m);
              const b2 = mol.getConnBond(nb, m);
              if (nb2 !== a && mol.getAtomicNo(nb2) === 8 && mol.getBondOrder(b2) === 2) {
                adjToCarbonylOrSulfonyl = true;
              }
            }
          }
        }
        if (oNbrs >= 2) {
          nitroCount++;
        } else {
          if (chg <= 0 && !adjToCarbonylOrSulfonyl) pm |= 2; // HBA (non-amide, non-quaternary N)
          if (isArom && allH > 0) {
            aromaticNHOrOH++;
          } else if (!isArom) {
            if (adjToAromC && allH > 0) aromaticNHOrOH++;
            if (pi === 0 && chg >= 0 && !adjToCarbonylOrSulfonyl && !adjToAromC && oNbrs === 0) {
              basicNitrogenCount++;
              pm |= 8; // Positive ionizable
              if (allH > 0) aliphaticAmineNH++;
            } else if (hasNonAromDoubleC && !adjToCarbonylOrSulfonyl) {
              basicNitrogenCount++;
              pm |= 8; // Amidine / guanidine
            }
          }
        }
      } else if (z === 8) {
        oCount++;
        if (allH > 0) pm |= 1; // HBD
        pm |= 2; // HBA
        if (allH > 0) {
          for (let k = 0; k < deg; k++) {
            const nb = mol.getConnAtom(a, k);
            if (mol.getAtomicNo(nb) === 6 && mol.isAromaticAtom(nb)) {
              aromaticNHOrOH++;
              break;
            }
          }
        }
      } else if (z === 16) {
        sCount++;
        let dblO = 0;
        let hasOH = false;
        for (let k = 0; k < deg; k++) {
          const nb = mol.getConnAtom(a, k);
          const b = mol.getConnBond(a, k);
          if (mol.getAtomicNo(nb) === 8) {
            if (mol.getBondOrder(b) === 2) dblO++;
            else if (mol.getAllHydrogens(nb) > 0 || mol.getAtomCharge(nb) < 0) hasOH = true;
          }
        }
        if (dblO >= 2 && hasOH) {
          acidicGroupCount++;
          pm |= 16;
        } else if (dblO === 0) {
          pm |= 64; // Thioether / thiophene hydrophobic S
        }
      } else if (z === 15) {
        pCount++;
        let dblO = 0;
        let ohCnt = 0;
        for (let k = 0; k < deg; k++) {
          const nb = mol.getConnAtom(a, k);
          const b = mol.getConnBond(a, k);
          if (mol.getAtomicNo(nb) === 8) {
            if (mol.getBondOrder(b) === 2) dblO++;
            else if (mol.getAllHydrogens(nb) > 0 || mol.getAtomCharge(nb) < 0) ohCnt++;
          }
        }
        if (dblO >= 1 && ohCnt >= 1) {
          acidicGroupCount += ohCnt;
          pm |= 16;
        }
      } else if (z === 9) {
        fCount++;
        pm |= 32 | 2; // Halogen + weak HBA
      } else if (z === 17) {
        clCount++;
        pm |= 32 | 64; // Halogen + hydrophobic
      } else if (z === 35 || z === 53) {
        brICount++;
        pm |= 32 | 64; // Halogen + hydrophobic
      }
    }
    pharmMask[hi] = pm;
  }

  // -------------------------------------------------------------------------
  // Block 1: [0 .. 1023] Circular ECFP4-style Count Fingerprint (radius 0..2)
  // -------------------------------------------------------------------------
  const ecfpCounts = new Uint16Array(ECFP_DIM);
  let curHash = new Uint32Array(nHeavy);
  let nextHash = new Uint32Array(nHeavy);

  for (let hi = 0; hi < nHeavy; hi++) {
    const a = heavyIndices[hi];
    const z = mol.getAtomicNo(a);
    const heavyDeg = nbrIdx[hi].length;
    const totalH = Math.min(4, Math.max(0, mol.getAllHydrogens(a)));
    const charge = Math.max(-3, Math.min(3, mol.getAtomCharge(a))) + 4;
    const isArom = mol.isAromaticAtom(a) ? 1 : 0;
    const isRing = mol.isRingAtom(a) ? 1 : 0;
    const ringSz = Math.min(8, Math.max(0, mol.getAtomRingSize(a)));
    const pi = Math.min(2, Math.max(0, mol.getAtomPi(a)));

    let h = 0x811c9dc5;
    h = combineHash(h, z);
    h = combineHash(h, heavyDeg);
    h = combineHash(h, totalH);
    h = combineHash(h, charge);
    h = combineHash(h, (isArom << 4) | (isRing << 3) | (pi << 1));
    h = combineHash(h, ringSz);
    const h0 = mix32(h);
    curHash[hi] = h0;

    const bin0 = mix32(h0 ^ 0x13579bdf) & (ECFP_DIM - 1);
    ecfpCounts[bin0]++;
  }

  const pairBuf: number[] = [];
  for (let radius = 1; radius <= 2; radius++) {
    const radSalt = radius === 1 ? 0x2468ace1 : 0x5a5a5a5a;
    for (let hi = 0; hi < nHeavy; hi++) {
      const idxs = nbrIdx[hi];
      const codes = nbrBondCode[hi];
      pairBuf.length = 0;
      for (let k = 0; k < idxs.length; k++) {
        pairBuf.push(mix32(combineHash(codes[k] + 17, curHash[idxs[k]])));
      }
      if (pairBuf.length > 1) pairBuf.sort((a, b) => a - b);
      let h = combineHash(radSalt, curHash[hi]);
      for (let k = 0; k < pairBuf.length; k++) h = combineHash(h, pairBuf[k]);
      const nh = mix32(h);
      nextHash[hi] = nh;
      const bin = mix32(nh ^ (radius * 0x9e3779b9)) & (ECFP_DIM - 1);
      ecfpCounts[bin]++;
    }
    const tmp = curHash;
    curHash = nextHash;
    nextHash = tmp;
  }

  for (let i = 0; i < ECFP_DIM; i++) {
    if (ecfpCounts[i] > 0) out[i] = Math.log1p(ecfpCounts[i]);
  }

  // -------------------------------------------------------------------------
  // Block 2: [1024 .. 1535] Circular FCFP4 Pharmacophore Count FP (radius 0..2)
  // -------------------------------------------------------------------------
  const fcfpCounts = new Uint16Array(FCFP_DIM);
  for (let hi = 0; hi < nHeavy; hi++) {
    const a = heavyIndices[hi];
    const isRing = mol.isRingAtom(a) ? 1 : 0;
    const h0 = mix32(combineHash(0x31415926, (pharmMask[hi] << 1) | isRing));
    curHash[hi] = h0;
    fcfpCounts[mix32(h0 ^ 0x7f4a7c15) & (FCFP_DIM - 1)]++;
  }

  for (let radius = 1; radius <= 2; radius++) {
    const radSalt = radius === 1 ? 0x27182818 : 0x16180339;
    for (let hi = 0; hi < nHeavy; hi++) {
      const idxs = nbrIdx[hi];
      const codes = nbrBondCode[hi];
      pairBuf.length = 0;
      for (let k = 0; k < idxs.length; k++) {
        pairBuf.push(mix32(combineHash((codes[k] & 7) + 31, curHash[idxs[k]])));
      }
      if (pairBuf.length > 1) pairBuf.sort((a, b) => a - b);
      let h = combineHash(radSalt, curHash[hi]);
      for (let k = 0; k < pairBuf.length; k++) h = combineHash(h, pairBuf[k]);
      const nh = mix32(h);
      nextHash[hi] = nh;
      fcfpCounts[mix32(nh ^ (radius * 0x517cc1b7)) & (FCFP_DIM - 1)]++;
    }
    const tmp = curHash;
    curHash = nextHash;
    nextHash = tmp;
  }

  for (let i = 0; i < FCFP_DIM; i++) {
    if (fcfpCounts[i] > 0) out[ECFP_DIM + i] = Math.log1p(fcfpCounts[i]);
  }

  // -------------------------------------------------------------------------
  // Block 3: [1536 .. 1571] 36 Continuous PhysChem & Graph Descriptors
  // -------------------------------------------------------------------------
  const props = new OCL.MoleculeProperties(mol);
  const mw = safeFloat(mol.getMolecularFormula().relativeWeight, 1, 5000);
  const clogp = safeFloat(props.logP, -15, 20);
  const osirisLogS = safeFloat(props.logS, -18, 5);
  const tpsa = safeFloat(props.polarSurfaceArea, 0, 1200);
  const hbd = safeFloat(props.donorCount, 0, 50);
  const hba = safeFloat(props.acceptorCount, 0, 60);
  const rotb = safeFloat(props.rotatableBondCount, 0, 80);
  const stereoCenters = safeFloat(props.stereoCenterCount, 0, 40);

  const ringSet = mol.getRingSet();
  const ringCount = ringSet.getSize();
  let aromaticRings = 0;
  let largestRingSize = 0;
  for (let r = 0; r < ringCount; r++) {
    if (ringSet.isAromatic(r)) aromaticRings++;
    const sz = ringSet.getRingSize(r);
    if (sz > largestRingSize) largestRingSize = sz;
  }
  const aliphaticRings = Math.max(0, ringCount - aromaticRings);

  const fsp3 = totalC > 0 ? sp3C / totalC : 0;
  const aromAtomFrac = aromAtoms / nHeavy;
  const heteroFrac = heteroAtoms / nHeavy;
  const esolLogS = safeFloat(0.16 - 0.63 * clogp - 0.0062 * mw + 0.066 * rotb - 0.74 * aromAtomFrac, -18, 5);
  const halogenCount = fCount + clCount + brICount;
  const netChargeApprox = Math.max(-3, Math.min(3, basicNitrogenCount - acidicGroupCount));
  const tpsaPerHeavy = tpsa / nHeavy;
  const clogpPerMw100 = (clogp / Math.max(50, mw)) * 100;
  const qedPhysChem = safeFloat(computeQedPhysChem(mw, clogp, hba, hbd, tpsa, rotb, aromaticRings), 0, 1);

  const dBase = ECFP_DIM + FCFP_DIM;
  const descs = [
    mw,
    clogp,
    osirisLogS,
    esolLogS,
    tpsa,
    hbd,
    hba,
    rotb,
    nHeavy,
    ringCount,
    aromaticRings,
    aliphaticRings,
    fsp3,
    aromAtomFrac,
    heteroAtoms,
    heteroFrac,
    nCount,
    oCount,
    sCount,
    pCount,
    fCount,
    clCount,
    brICount,
    stereoCenters,
    Math.min(30, largestRingSize),
    basicNitrogenCount,
    acidicGroupCount,
    amideCount,
    aliphaticAmineNH,
    aromaticNHOrOH,
    nitroCount,
    halogenCount,
    netChargeApprox,
    tpsaPerHeavy,
    clogpPerMw100,
    qedPhysChem,
  ];

  for (let i = 0; i < DESC_DIM; i++) {
    out[dBase + i] = safeFloat(descs[i]);
  }

  return out;
}

/**
 * Convenience helper: parse, strip salts, and featurize a SMILES string.
 */
export function featurizeSmiles(smiles: string): Float32Array | null {
  const mol = parseLargestFragmentFast(smiles);
  if (!mol) return null;
  return featurizeOclMolecule(mol);
}
