import { checkAtomValence, computeImplicitHydrogens, getAdjustedValences, getElementInfo, toSubscript } from './elements';
import { FUNCTIONAL_GROUPS, getGroupInternalBondOrder } from './functionalGroups';
import { BOND_LENGTH } from './geometry';
import { Atom, Bond, FormulaPart, MoleculeGraph, ValenceWarning } from './types';

/**
 * Expand all superatom (functional group abbreviation) nodes into explicit atoms & bonds
 * with clean 2D coordinates oriented along the incoming bond vector.
 */
export function expandSuperatoms(graph: MoleculeGraph): MoleculeGraph {
  const hasSuperatom = graph.atoms.some((a) => Boolean(a.superatom && FUNCTIONAL_GROUPS[a.superatom]));
  if (!hasSuperatom) {
    return graph;
  }

  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  const newAtoms: Atom[] = [];
  const newBonds: Bond[] = [];
  // Maps original atom ID -> attachment atom ID in expanded graph
  const idRedirect = new Map<string, string>();
  let counter = 1;

  for (const atom of graph.atoms) {
    const groupDef = atom.superatom ? FUNCTIONAL_GROUPS[atom.superatom] : undefined;
    if (!groupDef) {
      newAtoms.push({ ...atom, superatom: undefined });
      idRedirect.set(atom.id, atom.id);
      continue;
    }

    // Determine incoming bond direction to orient the expanded substituent naturally outward
    let angle = 0;
    const connected = graph.bonds.find((b) => b.from === atom.id || b.to === atom.id);
    if (connected) {
      const parentId = connected.from === atom.id ? connected.to : connected.from;
      const parent = atomMap.get(parentId);
      if (parent) {
        angle = Math.atan2(atom.y - parent.y, atom.x - parent.x);
      }
    }
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const localIds: string[] = [];
    for (let i = 0; i < groupDef.atoms.length; i++) {
      const ga = groupDef.atoms[i];
      const expId = i === 0 ? atom.id : `${atom.id}_exp_${counter++}`;
      localIds.push(expId);
      const rx = (ga.x * cosA - ga.y * sinA) * BOND_LENGTH;
      const ry = (ga.x * sinA + ga.y * cosA) * BOND_LENGTH;
      newAtoms.push({
        id: expId,
        element: ga.element,
        x: atom.x + rx,
        y: atom.y + ry,
        charge: ga.charge ?? (i === 0 ? atom.charge : 0),
      });
    }
    idRedirect.set(atom.id, localIds[0]);

    for (const gb of groupDef.bonds) {
      newBonds.push({
        id: `${atom.id}_expb_${counter++}`,
        from: localIds[gb.from],
        to: localIds[gb.to],
        order: gb.order,
        stereo: 'none',
      });
    }
  }

  for (const b of graph.bonds) {
    newBonds.push({
      ...b,
      from: idRedirect.get(b.from) ?? b.from,
      to: idRedirect.get(b.to) ?? b.to,
    });
  }

  return {
    atoms: newAtoms,
    bonds: newBonds,
    name: graph.name,
  };
}

/**
 * Count connected components via BFS so we can compute exact cyclomatic (SSSR) ring count: E - V + C.
 */
export function countConnectedComponents(graph: MoleculeGraph): number {
  if (graph.atoms.length === 0) return 0;
  const adj = new Map<string, string[]>();
  for (const a of graph.atoms) adj.set(a.id, []);
  for (const b of graph.bonds) {
    adj.get(b.from)?.push(b.to);
    adj.get(b.to)?.push(b.from);
  }
  const visited = new Set<string>();
  let components = 0;
  for (const a of graph.atoms) {
    if (visited.has(a.id)) continue;
    components++;
    const stack = [a.id];
    visited.add(a.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          stack.push(nb);
        }
      }
    }
  }
  return components;
}

/**
 * Split a MoleculeGraph into its individual disconnected molecules (connected components),
 * sorted intuitively left-to-right by centroid X (tie-breaking top-to-bottom by centroid Y).
 */
export function splitConnectedMolecules(graph: MoleculeGraph): MoleculeGraph[] {
  if (graph.atoms.length === 0) return [];
  const adj = new Map<string, string[]>();
  const atomMap = new Map<string, Atom>();
  for (const a of graph.atoms) {
    adj.set(a.id, []);
    atomMap.set(a.id, a);
  }
  for (const b of graph.bonds) {
    adj.get(b.from)?.push(b.to);
    adj.get(b.to)?.push(b.from);
  }

  const visited = new Set<string>();
  const parts: Array<{ graph: MoleculeGraph; cx: number; cy: number }> = [];

  for (const a of graph.atoms) {
    if (visited.has(a.id)) continue;
    const compAtomSet = new Set<string>();
    const stack = [a.id];
    visited.add(a.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      compAtomSet.add(cur);
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          stack.push(nb);
        }
      }
    }

    const compAtoms = graph.atoms.filter((at) => compAtomSet.has(at.id));
    const compBonds = graph.bonds.filter((bd) => compAtomSet.has(bd.from) && compAtomSet.has(bd.to));
    let cx = 0;
    let cy = 0;
    for (const at of compAtoms) {
      cx += at.x;
      cy += at.y;
    }
    cx /= compAtoms.length;
    cy /= compAtoms.length;

    parts.push({
      graph: { atoms: compAtoms, bonds: compBonds, name: graph.name },
      cx,
      cy,
    });
  }

  // Sort left-to-right (if roughly same column within 24px, sort top-to-bottom)
  parts.sort((p1, p2) => (Math.abs(p1.cx - p2.cx) > 24 ? p1.cx - p2.cx : p1.cy - p2.cy));
  return parts.map((p) => p.graph);
}

/**
 * Compute Hill-system molecular formula, IUPAC average MW, monoisotopic exact mass,
 * counts, and valence warnings synchronously without external dependencies.
 */
export function computeBasicChemistry(graph: MoleculeGraph): {
  formula: string;
  formulaParts: FormulaPart[];
  molecularWeight: number;
  exactMass: number;
  atomCount: number;
  heavyAtomCount: number;
  bondCount: number;
  ringCount: number;
  valenceWarnings: ValenceWarning[];
} {
  // Check valence warnings on the user-facing graph first (for highlighting on canvas)
  const valenceWarnings: ValenceWarning[] = [];
  for (const atom of graph.atoms) {
    let superMax: number | undefined;
    if (atom.superatom && FUNCTIONAL_GROUPS[atom.superatom]) {
      const def = FUNCTIONAL_GROUPS[atom.superatom];
      const attachAtom = def.atoms[0];
      const maxAttachVal = Math.max(...getAdjustedValences(attachAtom.element, attachAtom.charge ?? atom.charge), 0);
      superMax = Math.max(0, maxAttachVal - getGroupInternalBondOrder(atom.superatom));
    }
    const check = checkAtomValence(atom, graph.bonds, superMax);
    if (!check.valid) {
      valenceWarnings.push({
        atomId: atom.id,
        element: atom.superatom ?? atom.element,
        bondOrderSum: check.bondOrderSum,
        maxValence: check.maxValence,
        message: `${atom.superatom ?? atom.element}: 원자가 초과 (현재 결합수 ${check.bondOrderSum}, 최대 ${check.maxValence})`,
      });
    }
  }

  const expanded = expandSuperatoms(graph);
  if (expanded.atoms.length === 0) {
    return {
      formula: '—',
      formulaParts: [],
      molecularWeight: 0,
      exactMass: 0,
      atomCount: 0,
      heavyAtomCount: 0,
      bondCount: 0,
      ringCount: 0,
      valenceWarnings,
    };
  }

  const counts = new Map<string, number>();
  let totalH = 0;
  let heavyAtomCount = 0;

  for (const atom of expanded.atoms) {
    counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    if (atom.element !== 'H') {
      heavyAtomCount++;
    }
    const impH = computeImplicitHydrogens(atom, expanded.bonds);
    totalH += impH;
  }

  if (totalH > 0) {
    counts.set('H', (counts.get('H') ?? 0) + totalH);
  }

  // Hill system ordering: if C present -> C, H, then remaining elements alphabetically; else all alphabetically
  const elements = Array.from(counts.keys());
  const hasCarbon = counts.has('C');
  elements.sort((a, b) => {
    if (hasCarbon) {
      if (a === 'C') return -1;
      if (b === 'C') return 1;
      if (a === 'H') return -1;
      if (b === 'H') return 1;
    }
    return a.localeCompare(b);
  });

  const formulaParts: FormulaPart[] = [];
  let formula = '';
  let mw = 0;
  let exactMass = 0;
  let totalAtoms = 0;

  for (const el of elements) {
    const count = counts.get(el) ?? 0;
    if (count <= 0) continue;
    formulaParts.push({ element: el, count });
    formula += el + (count > 1 ? toSubscript(count) : '');
    const info = getElementInfo(el);
    mw += info.atomicWeight * count;
    exactMass += info.exactMass * count;
    totalAtoms += count;
  }

  const components = countConnectedComponents(expanded);
  const ringCount = Math.max(0, expanded.bonds.length - expanded.atoms.length + components);

  return {
    formula: formula || '—',
    formulaParts,
    molecularWeight: mw,
    exactMass,
    atomCount: totalAtoms,
    heavyAtomCount,
    bondCount: expanded.bonds.length,
    ringCount,
    valenceWarnings,
  };
}
