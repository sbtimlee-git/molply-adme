import { expandSuperatoms } from './chemistry';
import { getBondOrderSum } from './elements';
import { NATIVE_ELEMENT_GROUPS, parseAtomFormulaInput } from './functionalGroups';
import {
  ATOM_HIT_RADIUS,
  BOND_HIT_DISTANCE,
  dist,
  distanceToSegment,
  findNearestAtom,
  RingPreview,
  segmentToSegmentDistance,
  SNAP_MERGE_RADIUS,
} from './geometry';
import { Atom, Bond, BondOrder, BondStereo, CanvasAnnotation, MoleculeGraph, Point } from './types';

let idSeq = 1;
export function nextId(prefix: 'a' | 'b' | 'n'): string {
  return `${prefix}_${Date.now().toString(36)}_${idSeq++}`;
}

/**
 * Keep superatoms valence-consistent after any bond, ring, or group edit:
 * - Single-heavy-atom groups (OH -> O, NH2 -> N) become native elements so H counts
 *   recalculate automatically (e.g. -NH2 in middle of carbon chain becomes -NH-).
 * - Terminal 'Me' becomes normal skeletal carbon once connected to >= 2 bonds.
 */
export function normalizeSuperatomsForValence(graph: MoleculeGraph): MoleculeGraph {
  let changed = false;
  const atoms = graph.atoms.map((a) => {
    if (!a.superatom) return a;
    const nativeEl = NATIVE_ELEMENT_GROUPS[a.superatom];
    if (nativeEl) {
      changed = true;
      return { ...a, element: nativeEl, superatom: undefined };
    }
    if (a.superatom === 'Me' && getBondOrderSum(a.id, graph.bonds) >= 2) {
      changed = true;
      return { ...a, element: 'C', superatom: undefined };
    }
    return a;
  });
  return changed ? { ...graph, atoms } : graph;
}

export function findBondBetween(graph: MoleculeGraph, a1: string, a2: string): Bond | undefined {
  return graph.bonds.find(
    (b) => (b.from === a1 && b.to === a2) || (b.from === a2 && b.to === a1)
  );
}

export function addOrUpdateBond(
  graph: MoleculeGraph,
  fromPosOrId: { atomId?: string; point: Point },
  toPosOrId: { atomId?: string; point: Point },
  order: BondOrder = 1,
  stereo: BondStereo = 'none'
): MoleculeGraph {
  const atoms = [...graph.atoms];
  const bonds = [...graph.bonds];

  let fromId = fromPosOrId.atomId;
  if (!fromId) {
    const existing = findNearestAtom(fromPosOrId.point, atoms, SNAP_MERGE_RADIUS);
    if (existing) {
      fromId = existing.id;
    } else {
      fromId = nextId('a');
      atoms.push({ id: fromId, element: 'C', x: fromPosOrId.point.x, y: fromPosOrId.point.y, charge: 0 });
    }
  }

  let toId = toPosOrId.atomId;
  if (!toId) {
    const existing = findNearestAtom(toPosOrId.point, atoms, SNAP_MERGE_RADIUS, new Set([fromId]));
    if (existing) {
      toId = existing.id;
    } else {
      toId = nextId('a');
      atoms.push({ id: toId, element: 'C', x: toPosOrId.point.x, y: toPosOrId.point.y, charge: 0 });
    }
  }

  if (fromId === toId) return graph;

  const existingBondIdx = bonds.findIndex(
    (b) => (b.from === fromId && b.to === toId) || (b.from === toId && b.to === fromId)
  );
  if (existingBondIdx >= 0) {
    const prev = bonds[existingBondIdx];
    bonds[existingBondIdx] = { ...prev, order, stereo };
  } else {
    bonds.push({ id: nextId('b'), from: fromId, to: toId, order, stereo });
  }

  return normalizeSuperatomsForValence({ ...graph, atoms, bonds });
}

/**
 * If a bond just became a triple bond and one endpoint is terminal (degree 1)
 * while the other endpoint has degree 2 (connected to one single neighbor bond),
 * straighten the terminal atom to 180° linear sp geometry.
 */
function straightenTerminalTripleBond(graph: MoleculeGraph, bondId: string): MoleculeGraph {
  const bond = graph.bonds.find((b) => b.id === bondId);
  if (!bond || bond.order !== 3) return graph;

  const degFrom = graph.bonds.filter((b) => b.from === bond.from || b.to === bond.from);
  const degTo = graph.bonds.filter((b) => b.from === bond.to || b.to === bond.to);

  let anchorId: string | null = null;
  let terminalId: string | null = null;
  let prevBond: Bond | null = null;

  if (degFrom.length === 2 && degTo.length === 1) {
    anchorId = bond.from;
    terminalId = bond.to;
    prevBond = degFrom.find((b) => b.id !== bond.id) ?? null;
  } else if (degTo.length === 2 && degFrom.length === 1) {
    anchorId = bond.to;
    terminalId = bond.from;
    prevBond = degTo.find((b) => b.id !== bond.id) ?? null;
  }

  if (!anchorId || !terminalId || !prevBond) return graph;
  const prevAtomId = prevBond.from === anchorId ? prevBond.to : prevBond.from;
  const prevAtom = graph.atoms.find((a) => a.id === prevAtomId);
  const anchorAtom = graph.atoms.find((a) => a.id === anchorId);
  const termAtom = graph.atoms.find((a) => a.id === terminalId);
  if (!prevAtom || !anchorAtom || !termAtom) return graph;

  const dx = anchorAtom.x - prevAtom.x;
  const dy = anchorAtom.y - prevAtom.y;
  const prevLen = Math.hypot(dx, dy);
  const bondLen = Math.hypot(termAtom.x - anchorAtom.x, termAtom.y - anchorAtom.y);
  if (prevLen < 1e-4 || bondLen < 1e-4) return graph;

  const ux = dx / prevLen;
  const uy = dy / prevLen;
  const nx = anchorAtom.x + ux * bondLen;
  const ny = anchorAtom.y + uy * bondLen;

  return {
    ...graph,
    atoms: graph.atoms.map((a) => (a.id === terminalId ? { ...a, x: nx, y: ny } : a)),
  };
}

export function cycleOrSetBond(
  graph: MoleculeGraph,
  bondId: string,
  toolMode: 'cycle' | 'double' | 'triple' | 'wedge' | 'dash'
): MoleculeGraph {
  let becameTriple = false;
  const bonds = graph.bonds.map((b) => {
    if (b.id !== bondId) return b;
    if (toolMode === 'cycle') {
      const nextOrder: BondOrder = b.order === 1 ? 2 : b.order === 2 ? 3 : 1;
      if (nextOrder === 3) becameTriple = true;
      return { ...b, order: nextOrder, stereo: 'none' as BondStereo };
    }
    if (toolMode === 'double') {
      return { ...b, order: (b.order === 2 ? 1 : 2) as BondOrder, stereo: 'none' as BondStereo };
    }
    if (toolMode === 'triple') {
      const nextOrder: BondOrder = b.order === 3 ? 1 : 3;
      if (nextOrder === 3) becameTriple = true;
      return { ...b, order: nextOrder, stereo: 'none' as BondStereo };
    }
    if (toolMode === 'wedge' || toolMode === 'dash') {
      if (b.stereo === toolMode) {
        // Flip wedge/dash visual direction on second click
        return { ...b, from: b.to, to: b.from, order: 1 as BondOrder, stereo: toolMode };
      }
      // On first conversion from plain/other bond, orient narrow tip (`from`) at the higher-degree atom
      // (typically the chiral center) rather than a terminal substituent.
      const degFrom = graph.bonds.reduce(
        (acc, x) => acc + (x.from === b.from || x.to === b.from ? 1 : 0),
        0
      );
      const degTo = graph.bonds.reduce(
        (acc, x) => acc + (x.from === b.to || x.to === b.to ? 1 : 0),
        0
      );
      if (degTo > degFrom) {
        return { ...b, from: b.to, to: b.from, order: 1 as BondOrder, stereo: toolMode };
      }
      return { ...b, order: 1 as BondOrder, stereo: toolMode };
    }
    return b;
  });
  let next = normalizeSuperatomsForValence({ ...graph, bonds });
  if (becameTriple) {
    next = straightenTerminalTripleBond(next, bondId);
  }
  return next;
}

export function applyRingPreview(graph: MoleculeGraph, preview: RingPreview): MoleculeGraph {
  const atoms = [...graph.atoms];
  const bonds = [...graph.bonds];
  const vertexAtomIds: string[] = [];

  for (const v of preview.vertices) {
    if (v.mergedAtomId) {
      vertexAtomIds.push(v.mergedAtomId);
    } else {
      const id = nextId('a');
      atoms.push({ id, element: v.element, x: v.x, y: v.y, charge: 0 });
      vertexAtomIds.push(id);
    }
  }

  for (const edge of preview.edges) {
    const a1 = vertexAtomIds[edge.from];
    const a2 = vertexAtomIds[edge.to];
    if (!a1 || !a2 || a1 === a2) continue;
    const exists = bonds.some(
      (b) => (b.from === a1 && b.to === a2) || (b.from === a2 && b.to === a1)
    );
    if (!exists) {
      bonds.push({ id: nextId('b'), from: a1, to: a2, order: edge.order, stereo: 'none' });
    }
  }

  return normalizeSuperatomsForValence({ ...graph, atoms, bonds });
}

export function applyChainPoints(
  graph: MoleculeGraph,
  points: Point[],
  startAtomId?: string
): MoleculeGraph {
  if (points.length < 2) return graph;
  let current = graph;
  let prevAtomId = startAtomId;

  for (let i = 1; i < points.length; i++) {
    const fromArg = i === 1 && prevAtomId ? { atomId: prevAtomId, point: points[0] } : { atomId: prevAtomId, point: points[i - 1] };
    const snapTarget = findNearestAtom(points[i], current.atoms, SNAP_MERGE_RADIUS, prevAtomId ? new Set([prevAtomId]) : undefined);
    const toArg = snapTarget ? { atomId: snapTarget.id, point: points[i] } : { point: points[i] };

    const nextGraph = addOrUpdateBond(current, fromArg, toArg, 1, 'none');
    // Find the atom id at points[i]
    const addedTarget =
      snapTarget ??
      nextGraph.atoms[nextGraph.atoms.length - 1];
    prevAtomId = addedTarget?.id;
    current = nextGraph;
  }

  return current;
}

export function setAtomElement(graph: MoleculeGraph, atomId: string, element: string): MoleculeGraph {
  return {
    ...graph,
    atoms: graph.atoms.map((a) => {
      if (a.id !== atomId) return a;
      if (element === 'C') {
        // If already a plain Carbon, toggle explicit C display on/off;
        // if converting from heteroatom/superatom, revert to skeletal C first.
        if (a.element === 'C' && !a.superatom) {
          return { ...a, showLabel: !a.showLabel };
        }
        return { ...a, element: 'C', superatom: undefined, showLabel: false };
      }
      return { ...a, element, superatom: undefined, showLabel: undefined };
    }),
  };
}

export function setAtomSuperatom(graph: MoleculeGraph, atomId: string, groupId: string): MoleculeGraph {
  const nativeEl = NATIVE_ELEMENT_GROUPS[groupId];
  const updated: MoleculeGraph = {
    ...graph,
    atoms: graph.atoms.map((a) => {
      if (a.id !== atomId) return a;
      if (nativeEl) {
        return { ...a, element: nativeEl, superatom: undefined, charge: 0, showLabel: undefined };
      }
      return { ...a, element: 'C', superatom: groupId, charge: 0, showLabel: undefined };
    }),
  };
  return normalizeSuperatomsForValence(updated);
}

/**
 * Parse a user-typed chemical text (e.g. "OMe", "MeO", "NH2", "COOH", "Cl", "O-", "Et")
 * and apply it directly to an atom in the molecule graph.
 */
export function applyAtomFormula(
  graph: MoleculeGraph,
  atomId: string,
  rawFormula: string
): { graph: MoleculeGraph; recognized: boolean } {
  const parsed = parseAtomFormulaInput(rawFormula);
  if (!parsed) {
    return { graph, recognized: false };
  }
  if (parsed.kind === 'group') {
    return { graph: setAtomSuperatom(graph, atomId, parsed.groupId), recognized: true };
  }
  const updated: MoleculeGraph = {
    ...graph,
    atoms: graph.atoms.map((a) =>
      a.id === atomId
        ? {
            ...a,
            element: parsed.element,
            charge: parsed.charge,
            superatom: undefined,
            showLabel: parsed.showLabel,
          }
        : a
    ),
  };
  return { graph: normalizeSuperatomsForValence(updated), recognized: true };
}

export function addIsolatedAtom(
  graph: MoleculeGraph,
  point: Point,
  element: string,
  superatom?: string
): MoleculeGraph {
  const nativeEl = superatom ? NATIVE_ELEMENT_GROUPS[superatom] : undefined;
  const atom: Atom = {
    id: nextId('a'),
    element: nativeEl ?? element,
    x: point.x,
    y: point.y,
    charge: 0,
    superatom: nativeEl ? undefined : superatom,
  };
  return { ...graph, atoms: [...graph.atoms, atom] };
}

export function adjustAtomCharge(
  graph: MoleculeGraph,
  atomId: string,
  delta: 1 | -1,
  style: 'plain' | 'circled' = 'plain'
): MoleculeGraph {
  return {
    ...graph,
    atoms: graph.atoms.map((a) => {
      if (a.id !== atomId) return a;
      const nextCharge = Math.max(-3, Math.min(3, a.charge + delta));
      return {
        ...a,
        charge: nextCharge,
        chargeStyle: nextCharge === 0 ? undefined : style,
      };
    }),
  };
}

export function toggleAtomRadical(graph: MoleculeGraph, atomId: string): MoleculeGraph {
  return {
    ...graph,
    atoms: graph.atoms.map((a) => {
      if (a.id !== atomId) return a;
      const nextRadical: 0 | 1 = a.radical ? 0 : 1;
      return { ...a, radical: nextRadical };
    }),
  };
}

export function toggleAtomChiralMark(graph: MoleculeGraph, atomId: string): MoleculeGraph {
  return {
    ...graph,
    atoms: graph.atoms.map((a) =>
      a.id === atomId ? { ...a, chiralMark: !a.chiralMark } : a
    ),
  };
}

export function applySelectionColor(
  graph: MoleculeGraph,
  atomIds: Set<string>,
  bondIds: Set<string>,
  color: string | undefined
): MoleculeGraph {
  if (atomIds.size === 0 && bondIds.size === 0) return graph;
  return {
    ...graph,
    atoms: graph.atoms.map((a) => (atomIds.has(a.id) ? { ...a, color } : a)),
    bonds: graph.bonds.map((b) => (bondIds.has(b.id) ? { ...b, color } : b)),
  };
}

/**
 * Derive the exact set of selected bonds from a set of selected atoms so bond highlights
 * never drift out of sync during Shift+click / Shift+drag selection toggling.
 */
export function deriveSelectedBonds(graph: MoleculeGraph, atomIds: Set<string>): Set<string> {
  const bonds = new Set<string>();
  for (const b of graph.bonds) {
    if (atomIds.has(b.from) && atomIds.has(b.to)) {
      bonds.add(b.id);
    }
  }
  return bonds;
}

/**
 * Merge a marquee/lasso selection with the existing selection:
 * - When shiftToggle is true: symmetric difference (XOR) — newly enclosed unselected atoms
 *   are added to the selection, while already-selected atoms inside the dragged region are deselected.
 * - When shiftToggle is false: replaces the selection with draggedAtoms.
 * Always recomputes selected bonds cleanly from the resulting selected atoms.
 */
export function mergeSelectionToggle(
  currentAtoms: Set<string>,
  draggedAtoms: Set<string>,
  shiftToggle: boolean,
  graph: MoleculeGraph
): { atoms: Set<string>; bonds: Set<string> } {
  const nextAtoms = shiftToggle ? new Set(currentAtoms) : new Set<string>();
  if (shiftToggle) {
    for (const aid of draggedAtoms) {
      if (nextAtoms.has(aid)) nextAtoms.delete(aid);
      else nextAtoms.add(aid);
    }
  } else {
    for (const aid of draggedAtoms) {
      nextAtoms.add(aid);
    }
  }
  return {
    atoms: nextAtoms,
    bonds: deriveSelectedBonds(graph, nextAtoms),
  };
}

/**
 * Smart erase for a single atom:
 * - If the atom is attached to the structure (degree >= 1) AND displays a heteroatom,
 *   functional group, formal charge, radical, manual chiral mark, or explicit Carbon label,
 *   strip those back to a skeletal Carbon so the underlying carbon chain remains intact.
 * - Otherwise (plain skeletal Carbon or isolated atom), delete the atom and its bonds.
 */
export function eraseAtomSmart(graph: MoleculeGraph, atomId: string): MoleculeGraph {
  const target = graph.atoms.find((a) => a.id === atomId);
  if (!target) return graph;

  const degree = graph.bonds.reduce(
    (acc, b) => acc + (b.from === atomId || b.to === atomId ? 1 : 0),
    0
  );
  const isLabeled =
    Boolean(target.superatom) ||
    target.element !== 'C' ||
    target.charge !== 0 ||
    Boolean(target.radical) ||
    Boolean(target.chiralMark) ||
    Boolean(target.showLabel);

  if (degree >= 1 && isLabeled) {
    return {
      ...graph,
      atoms: graph.atoms.map((a) =>
        a.id === atomId
          ? {
              ...a,
              element: 'C',
              superatom: undefined,
              charge: 0,
              chargeStyle: undefined,
              radical: 0,
              chiralMark: false,
              showLabel: false,
            }
          : a
      ),
    };
  }

  return deleteAtomsAndBonds(graph, new Set([atomId]), new Set());
}

export function deleteAtomsAndBonds(
  graph: MoleculeGraph,
  atomIds: Set<string>,
  bondIds: Set<string>
): MoleculeGraph {
  // Track atoms that were bonded before deletion so we can prune unlabeled skeletal carbons
  // that drop from degree >= 1 to degree 0 (preventing stray ghost CH₄ atoms).
  const previouslyBonded = new Set<string>();
  for (const b of graph.bonds) {
    previouslyBonded.add(b.from);
    previouslyBonded.add(b.to);
  }

  let remainingAtoms = graph.atoms.filter((a) => !atomIds.has(a.id));
  const remainingAtomSet = new Set(remainingAtoms.map((a) => a.id));
  const remainingBonds = graph.bonds.filter(
    (b) => !bondIds.has(b.id) && remainingAtomSet.has(b.from) && remainingAtomSet.has(b.to)
  );

  const stillBonded = new Set<string>();
  for (const b of remainingBonds) {
    stillBonded.add(b.from);
    stillBonded.add(b.to);
  }

  remainingAtoms = remainingAtoms.filter((a) => {
    const isPlainSkeletalCarbon =
      a.element === 'C' && !a.superatom && a.charge === 0 && !a.showLabel;
    if (isPlainSkeletalCarbon && previouslyBonded.has(a.id) && !stillBonded.has(a.id)) {
      return false;
    }
    return true;
  });

  return {
    ...graph,
    atoms: remainingAtoms,
    bonds: remainingBonds,
  };
}

/**
 * Continuous eraser sweep along segment [segStart, segEnd].
 * Uses exact capsule/segment hit tests so fast drags never skip over atoms or bonds,
 * strips heteroatom/group labels before bond deletion (so sweeping across a terminal -OH/=O
 * and its bond removes it cleanly with zero leftover CH₄), and releases strip protection
 * once the pointer moves away or the atom becomes isolated.
 */
export function eraseAlongSegment(
  graph: MoleculeGraph,
  segStart: Point,
  segEnd: Point,
  strippedProtectedIds: Set<string>,
  atomRadius = ATOM_HIT_RADIUS + 2,
  bondRadius = BOND_HIT_DISTANCE + 2
): { nextGraph: MoleculeGraph; didErase: boolean } {
  const degMap = new Map<string, number>();
  for (const b of graph.bonds) {
    degMap.set(b.from, (degMap.get(b.from) ?? 0) + 1);
    degMap.set(b.to, (degMap.get(b.to) ?? 0) + 1);
  }

  // Release protection for any previously stripped atom once cursor leaves its vicinity or degree hits 0
  for (const id of [...strippedProtectedIds]) {
    const atom = graph.atoms.find((a) => a.id === id);
    if (!atom || (degMap.get(id) ?? 0) === 0 || dist(atom, segEnd) > atomRadius + 8) {
      strippedProtectedIds.delete(id);
    }
  }

  let working = graph;
  let didErase = false;

  const atomsToStrip = new Set<string>();
  const atomsToDelete = new Set<string>();
  const bondsToDelete = new Set<string>();

  for (const a of working.atoms) {
    if (strippedProtectedIds.has(a.id)) continue;
    const hitR = a.superatom ? atomRadius + 4 : atomRadius;
    if (distanceToSegment(a, segStart, segEnd) <= hitR) {
      const deg = degMap.get(a.id) ?? 0;
      const isLabeled =
        Boolean(a.superatom) || a.element !== 'C' || a.charge !== 0 || Boolean(a.showLabel);
      if (deg >= 1 && isLabeled) {
        atomsToStrip.add(a.id);
        strippedProtectedIds.add(a.id);
      } else {
        atomsToDelete.add(a.id);
      }
    }
  }

  const atomMap = new Map(working.atoms.map((a) => [a.id, a]));
  for (const b of working.bonds) {
    const a1 = atomMap.get(b.from);
    const a2 = atomMap.get(b.to);
    if (!a1 || !a2) continue;
    if (segmentToSegmentDistance(segStart, segEnd, a1, a2) <= bondRadius) {
      bondsToDelete.add(b.id);
    }
  }

  if (atomsToStrip.size > 0) {
    working = {
      ...working,
      atoms: working.atoms.map((a) =>
        atomsToStrip.has(a.id)
          ? { ...a, element: 'C', superatom: undefined, charge: 0, showLabel: false }
          : a
      ),
    };
    didErase = true;
  }

  if (atomsToDelete.size > 0 || bondsToDelete.size > 0) {
    working = deleteAtomsAndBonds(working, atomsToDelete, bondsToDelete);
    didErase = true;
  }

  if (working.annotations && working.annotations.length > 0) {
    const annsToDelete = new Set<string>();
    for (const ann of working.annotations) {
      if (ann.type === 'plus') {
        if (distanceToSegment({ x: ann.x, y: ann.y }, segStart, segEnd) <= 16) {
          annsToDelete.add(ann.id);
        }
      } else if (ann.type === 'text') {
        const estHalfW = Math.max(18, ann.text.length * 4.5 + 8);
        if (distanceToSegment({ x: ann.x, y: ann.y }, segStart, segEnd) <= Math.min(36, estHalfW)) {
          annsToDelete.add(ann.id);
        }
      } else if (ann.type === 'arrow') {
        if (
          segmentToSegmentDistance(
            segStart,
            segEnd,
            { x: ann.x1, y: ann.y1 },
            { x: ann.x2, y: ann.y2 }
          ) <= 14
        ) {
          annsToDelete.add(ann.id);
        }
      }
    }
    if (annsToDelete.size > 0) {
      working = {
        ...working,
        annotations: working.annotations.filter((n) => !annsToDelete.has(n.id)),
      };
      didErase = true;
    }
  }

  return { nextGraph: working, didErase };
}

export function translateAtoms(
  graph: MoleculeGraph,
  atomIds: Set<string>,
  dx: number,
  dy: number
): MoleculeGraph {
  if (atomIds.size === 0 || (dx === 0 && dy === 0)) return graph;
  return {
    ...graph,
    atoms: graph.atoms.map((a) =>
      atomIds.has(a.id) ? { ...a, x: a.x + dx, y: a.y + dy } : a
    ),
  };
}

export function getSelectionCentroid(graph: MoleculeGraph, atomIds: Set<string>): Point | null {
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (const a of graph.atoms) {
    if (atomIds.has(a.id)) {
      sx += a.x;
      sy += a.y;
      count++;
    }
  }
  if (count === 0) return null;
  return { x: sx / count, y: sy / count };
}

/**
 * Rotate a subset of atoms (selected region) by `angleRad` around `pivot` (defaults to selection centroid).
 */
export function rotateAtoms(
  graph: MoleculeGraph,
  atomIds: Set<string>,
  angleRad: number,
  pivot?: Point
): MoleculeGraph {
  if (atomIds.size === 0 || Math.abs(angleRad) < 1e-9) return graph;
  const center = pivot ?? getSelectionCentroid(graph, atomIds);
  if (!center) return graph;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  return {
    ...graph,
    atoms: graph.atoms.map((a) => {
      if (!atomIds.has(a.id)) return a;
      const dx = a.x - center.x;
      const dy = a.y - center.y;
      return {
        ...a,
        x: center.x + dx * cosA - dy * sinA,
        y: center.y + dx * sinA + dy * cosA,
      };
    }),
  };
}

export function expandSingleSuperatom(graph: MoleculeGraph, atomId: string): MoleculeGraph {
  const target = graph.atoms.find((a) => a.id === atomId);
  if (!target?.superatom) return graph;
  // Temporarily hide other superatoms so only target expands
  const saved = new Map<string, string>();
  const masked: MoleculeGraph = {
    ...graph,
    atoms: graph.atoms.map((a) => {
      if (a.id !== atomId && a.superatom) {
        saved.set(a.id, a.superatom);
        return { ...a, superatom: undefined };
      }
      return a;
    }),
  };
  const expanded = expandSuperatoms(masked);
  return {
    ...expanded,
    atoms: expanded.atoms.map((a) => (saved.has(a.id) ? { ...a, superatom: saved.get(a.id) } : a)),
  };
}

/**
 * Flip selected atoms horizontally or vertically around their centroid.
 * Automatically swaps wedge <-> dash stereobonds within the flipped region so 3D stereochemistry is preserved!
 */
export function flipAtoms(
  graph: MoleculeGraph,
  atomIds: Set<string>,
  axis: 'horizontal' | 'vertical'
): MoleculeGraph {
  if (atomIds.size < 2) return graph;
  const center = getSelectionCentroid(graph, atomIds);
  if (!center) return graph;

  const atoms = graph.atoms.map((a) => {
    if (!atomIds.has(a.id)) return a;
    if (axis === 'horizontal') {
      return { ...a, x: center.x - (a.x - center.x) };
    }
    return { ...a, y: center.y - (a.y - center.y) };
  });

  const bonds = graph.bonds.map((b) => {
    if (!atomIds.has(b.from) || !atomIds.has(b.to)) return b;
    if (b.stereo === 'wedge') return { ...b, stereo: 'dash' as BondStereo };
    if (b.stereo === 'dash') return { ...b, stereo: 'wedge' as BondStereo };
    return b;
  });

  return { ...graph, atoms, bonds };
}

/**
 * Clone a subset of atoms and their internal bonds (for Ctrl+C / Ctrl+V copy-paste),
 * shifted by `offset` so the pasted copy is clearly visible and ready to drag.
 */
export function cloneSelection(
  graph: MoleculeGraph,
  sourceAtoms: Atom[],
  sourceBonds: Bond[],
  offset: Point = { x: 32, y: 32 }
): { graph: MoleculeGraph; pastedAtomIds: Set<string>; pastedBondIds: Set<string> } {
  if (sourceAtoms.length === 0) {
    return { graph, pastedAtomIds: new Set(), pastedBondIds: new Set() };
  }
  const idMap = new Map<string, string>();
  const newAtoms: Atom[] = [];
  const pastedAtomIds = new Set<string>();

  for (const a of sourceAtoms) {
    const nid = nextId('a');
    idMap.set(a.id, nid);
    pastedAtomIds.add(nid);
    newAtoms.push({
      ...a,
      id: nid,
      x: a.x + offset.x,
      y: a.y + offset.y,
    });
  }

  const newBonds: Bond[] = [];
  const pastedBondIds = new Set<string>();
  for (const b of sourceBonds) {
    const nf = idMap.get(b.from);
    const nt = idMap.get(b.to);
    if (!nf || !nt) continue;
    const bid = nextId('b');
    pastedBondIds.add(bid);
    newBonds.push({ ...b, id: bid, from: nf, to: nt });
  }

  return {
    graph: {
      ...graph,
      atoms: [...graph.atoms, ...newAtoms],
      bonds: [...graph.bonds, ...newBonds],
    },
    pastedAtomIds,
    pastedBondIds,
  };
}

export function addAnnotation(graph: MoleculeGraph, ann: CanvasAnnotation): MoleculeGraph {
  return {
    ...graph,
    annotations: [...(graph.annotations ?? []), ann],
  };
}

export function updateAnnotation(
  graph: MoleculeGraph,
  annId: string,
  updater: (ann: CanvasAnnotation) => CanvasAnnotation
): MoleculeGraph {
  const list = graph.annotations ?? [];
  return {
    ...graph,
    annotations: list.map((a) => (a.id === annId ? updater(a) : a)),
  };
}

export function deleteAnnotation(graph: MoleculeGraph, annId: string): MoleculeGraph {
  const list = graph.annotations ?? [];
  return {
    ...graph,
    annotations: list.filter((a) => a.id !== annId),
  };
}

export function translateAnnotation(
  graph: MoleculeGraph,
  annId: string,
  dx: number,
  dy: number
): MoleculeGraph {
  return updateAnnotation(graph, annId, (ann) => {
    if (ann.type === 'arrow') {
      return { ...ann, x1: ann.x1 + dx, y1: ann.y1 + dy, x2: ann.x2 + dx, y2: ann.y2 + dy };
    }
    return { ...ann, x: ann.x + dx, y: ann.y + dy };
  });
}
