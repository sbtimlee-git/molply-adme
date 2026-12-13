import { Atom, Bond, BondOrder, CanvasAnnotation, MedChemScaffoldId, MoleculeGraph, Point, RingTemplateId } from './types';

export const BOND_LENGTH = 46; // World SVG units per standard bond
export const ATOM_HIT_RADIUS = 14;
export const BOND_HIT_DISTANCE = 9;
export const SNAP_MERGE_RADIUS = 15;

export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a;
}

export function snapAngle(angleRad: number, stepDeg = 15): number {
  const stepRad = (stepDeg * Math.PI) / 180;
  return Math.round(angleRad / stepRad) * stepRad;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

function cross2(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegmentBounds(p: Point, a: Point, b: Point): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - 1e-6 &&
    p.x <= Math.max(a.x, b.x) + 1e-6 &&
    p.y >= Math.min(a.y, b.y) - 1e-6 &&
    p.y <= Math.max(a.y, b.y) + 1e-6
  );
}

function segmentsIntersect(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d1 = cross2(q1, q2, p1);
  const d2 = cross2(q1, q2, p2);
  const d3 = cross2(p1, p2, q1);
  const d4 = cross2(p1, p2, q2);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (Math.abs(d1) < 1e-6 && onSegmentBounds(p1, q1, q2)) return true;
  if (Math.abs(d2) < 1e-6 && onSegmentBounds(p2, q1, q2)) return true;
  if (Math.abs(d3) < 1e-6 && onSegmentBounds(q1, p1, p2)) return true;
  if (Math.abs(d4) < 1e-6 && onSegmentBounds(q2, p1, p2)) return true;
  return false;
}

export function segmentToSegmentDistance(p1: Point, p2: Point, q1: Point, q2: Point): number {
  if (segmentsIntersect(p1, p2, q1, q2)) return 0;
  return Math.min(
    distanceToSegment(p1, q1, q2),
    distanceToSegment(p2, q1, q2),
    distanceToSegment(q1, p1, p2),
    distanceToSegment(q2, p1, p2)
  );
}

export function findNearestAtom(
  p: Point,
  atoms: Atom[],
  maxRadius = ATOM_HIT_RADIUS,
  excludeIds?: Set<string>
): Atom | null {
  let best: Atom | null = null;
  let bestD = maxRadius;
  for (const a of atoms) {
    if (excludeIds?.has(a.id)) continue;
    const d = dist(p, a);
    if (d <= bestD) {
      bestD = d;
      best = a;
    }
  }
  return best;
}

export function findNearestBond(
  p: Point,
  graph: MoleculeGraph,
  maxDistance = BOND_HIT_DISTANCE
): Bond | null {
  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  let best: Bond | null = null;
  let bestD = maxDistance;
  for (const b of graph.bonds) {
    const a1 = atomMap.get(b.from);
    const a2 = atomMap.get(b.to);
    if (!a1 || !a2) continue;
    const d = distanceToSegment(p, a1, a2);
    if (d <= bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

export function estimateAnnotationTextWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    // Wide CJK / Hangul characters render ~13.5px at 13.5px font size
    if (ch.charCodeAt(0) > 0x2e7f) w += 13.5;
    else if (ch >= 'A' && ch <= 'Z') w += 9.2;
    else w += 8.0;
  }
  return Math.max(32, w + 14);
}

export function estimateMultilineTextBounds(text: string): { width: number; height: number; lines: string[]; lineHeight: number } {
  const lines = text.split('\n');
  const lineHeight = 19;
  let maxW = 32;
  for (const ln of lines) {
    maxW = Math.max(maxW, estimateAnnotationTextWidth(ln));
  }
  return {
    width: maxW,
    height: Math.max(22, lines.length * lineHeight + 6),
    lines,
    lineHeight,
  };
}

export function computeCurvedArrowControlPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curveOffset?: number
): Point {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  // Normal pointing "upward" (left-hand normal of left->right vector in SVG Y-down coords)
  const nx = dy / len;
  const ny = -dx / len;
  const bow =
    typeof curveOffset === 'number' && Number.isFinite(curveOffset)
      ? curveOffset
      : Math.min(54, Math.max(20, len * 0.32));
  return {
    x: (x1 + x2) / 2 + nx * bow,
    y: (y1 + y2) / 2 + ny * bow,
  };
}

export function findNearestAnnotation(
  p: Point,
  annotations: CanvasAnnotation[] | undefined
): CanvasAnnotation | null {
  if (!annotations || annotations.length === 0) return null;
  for (let i = annotations.length - 1; i >= 0; i--) {
    const ann = annotations[i];
    if (ann.type === 'plus') {
      if (dist(p, { x: ann.x, y: ann.y }) <= 16) return ann;
    } else if (ann.type === 'text') {
      const { width, height } = estimateMultilineTextBounds(ann.text);
      const topY = ann.y - 14;
      const bottomY = topY + height + 6;
      if (Math.abs(p.x - ann.x) <= width / 2 + 10 && p.y >= topY - 4 && p.y <= bottomY) {
        return ann;
      }
    } else if (ann.type === 'arrow') {
      const isCurved = ann.style === 'curved' || ann.style === 'curved-half';
      if (isCurved) {
        const ctrl = computeCurvedArrowControlPoint(ann.x1, ann.y1, ann.x2, ann.y2, ann.curveOffset);
        let minD = Infinity;
        let prev: Point = { x: ann.x1, y: ann.y1 };
        const steps = 14;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const omt = 1 - t;
          const pt: Point = {
            x: omt * omt * ann.x1 + 2 * omt * t * ctrl.x + t * t * ann.x2,
            y: omt * omt * ann.y1 + 2 * omt * t * ctrl.y + t * t * ann.y2,
          };
          minD = Math.min(minD, distanceToSegment(p, prev, pt));
          prev = pt;
        }
        if (minD <= 14) return ann;
        const apex: Point = {
          x: 0.25 * ann.x1 + 0.5 * ctrl.x + 0.25 * ann.x2,
          y: 0.25 * ann.y1 + 0.5 * ctrl.y + 0.25 * ann.y2,
        };
        if ((ann.labelAbove || ann.labelBelow) && Math.abs(p.x - apex.x) <= 46 && Math.abs(p.y - apex.y) <= 28) {
          return ann;
        }
      } else {
        const d = distanceToSegment(p, { x: ann.x1, y: ann.y1 }, { x: ann.x2, y: ann.y2 });
        if (d <= 14) return ann;
        const mid = { x: (ann.x1 + ann.x2) / 2, y: (ann.y1 + ann.y2) / 2 };
        if ((ann.labelAbove || ann.labelBelow) && Math.abs(p.x - mid.x) <= 44 && Math.abs(p.y - mid.y) <= 26) {
          return ann;
        }
      }
    }
  }
  return null;
}

/**
 * Return exact 180° straight-line continuation angle when extending a single bond with a triple bond
 * or extending a triple bond with a single bond (sp linear geometry).
 */
export function getLinearExtensionAngle(
  atomId: string,
  graph: MoleculeGraph,
  newBondOrder: BondOrder = 1
): number | null {
  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  const origin = atomMap.get(atomId);
  if (!origin) return null;

  const connected = graph.bonds.filter((b) => b.from === atomId || b.to === atomId);
  if (connected.length !== 1) return null;

  const existing = connected[0];
  if (newBondOrder !== 3 && existing.order !== 3) return null;

  const other = atomMap.get(existing.from === atomId ? existing.to : existing.from);
  if (!other) return null;
  const incomingAngle = Math.atan2(other.y - origin.y, other.x - origin.x);
  return normalizeAngle(incomingAngle + Math.PI);
}

/**
 * ChemDraw-style optimal sprout angle when clicking an existing atom with a bond tool.
 * Automatically uses 180° linear geometry for sp triple bonds.
 */
export function computeOptimalSproutAngle(
  atomId: string,
  graph: MoleculeGraph,
  newBondOrder: BondOrder = 1
): number {
  const linearAngle = getLinearExtensionAngle(atomId, graph, newBondOrder);
  if (linearAngle !== null) {
    return linearAngle;
  }

  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  const origin = atomMap.get(atomId);
  if (!origin) return -Math.PI / 6;

  const neighborAngles: number[] = [];
  for (const b of graph.bonds) {
    if (b.from === atomId || b.to === atomId) {
      const other = atomMap.get(b.from === atomId ? b.to : b.from);
      if (other) {
        neighborAngles.push(normalizeAngle(Math.atan2(other.y - origin.y, other.x - origin.x)));
      }
    }
  }

  if (neighborAngles.length === 0) {
    return -Math.PI / 6;
  }

  if (neighborAngles.length === 1) {
    const a = neighborAngles[0];
    const cand1 = normalizeAngle(a + (2 * Math.PI) / 3);
    const cand2 = normalizeAngle(a - (2 * Math.PI) / 3);
    const p1 = { x: origin.x + Math.cos(cand1) * BOND_LENGTH, y: origin.y + Math.sin(cand1) * BOND_LENGTH };
    const p2 = { x: origin.x + Math.cos(cand2) * BOND_LENGTH, y: origin.y + Math.sin(cand2) * BOND_LENGTH };

    let minD1 = Infinity;
    let minD2 = Infinity;
    for (const other of graph.atoms) {
      if (other.id === atomId) continue;
      minD1 = Math.min(minD1, dist(p1, other));
      minD2 = Math.min(minD2, dist(p2, other));
    }
    if (Math.abs(minD1 - minD2) > 4) {
      return minD1 > minD2 ? cand1 : cand2;
    }
    return Math.abs(Math.cos(cand1)) >= Math.abs(Math.cos(cand2)) ? cand1 : cand2;
  }

  neighborAngles.sort((a, b) => a - b);
  let maxGap = -1;
  let bestMid = 0;
  for (let i = 0; i < neighborAngles.length; i++) {
    const a1 = neighborAngles[i];
    const a2 = i + 1 < neighborAngles.length ? neighborAngles[i + 1] : neighborAngles[0] + Math.PI * 2;
    const gap = a2 - a1;
    if (gap > maxGap) {
      maxGap = gap;
      bestMid = normalizeAngle(a1 + gap / 2);
    }
  }
  return bestMid;
}

export interface RingPreview {
  vertices: Array<{ x: number; y: number; element: string; mergedAtomId?: string }>;
  edges: Array<{ from: number; to: number; order: BondOrder }>;
}

interface RingSpec {
  sides: number;
  aromatic?: boolean;
  heteroMap?: Record<number, string>;
  doubleEdges?: number[];
  bicyclic?: 'naphthalene' | 'quinoline' | 'indole';
}

export const RING_TEMPLATES: Record<
  RingTemplateId,
  { id: RingTemplateId; label: string; shortLabel: string; spec: RingSpec }
> = {
  cyclopropane: { id: 'cyclopropane', label: 'Cyclopropane (3)', shortLabel: '3', spec: { sides: 3 } },
  cyclobutane:  { id: 'cyclobutane',  label: 'Cyclobutane (4)',  shortLabel: '4', spec: { sides: 4 } },
  cyclopentane: { id: 'cyclopentane', label: 'Cyclopentane (5)', shortLabel: '5', spec: { sides: 5 } },
  cyclohexane:  { id: 'cyclohexane',  label: 'Cyclohexane (6)',  shortLabel: '6', spec: { sides: 6 } },
  benzene:      { id: 'benzene',      label: 'Benzene',          shortLabel: 'Ph', spec: { sides: 6, aromatic: true } },
  pyridine:     { id: 'pyridine',     label: 'Pyridine',         shortLabel: 'Py', spec: { sides: 6, aromatic: true, heteroMap: { 3: 'N' } } },
  cycloheptane: { id: 'cycloheptane', label: 'Cycloheptane (7)', shortLabel: '7', spec: { sides: 7 } },
  cyclooctane:  { id: 'cyclooctane',  label: 'Cyclooctane (8)',  shortLabel: '8', spec: { sides: 8 } },
  naphthalene:  { id: 'naphthalene',  label: 'Naphthalene',      shortLabel: 'Naph', spec: { sides: 6, aromatic: true, bicyclic: 'naphthalene' } },

  // MedChem Heterocycle & Bicyclic Scaffolds (vertex 0 is always C so attaching to existing C preserves all heteroatoms)
  piperidine:   { id: 'piperidine',   label: 'Piperidine',       shortLabel: 'Pip',  spec: { sides: 6, heteroMap: { 3: 'N' } } },
  piperazine:   { id: 'piperazine',   label: 'Piperazine',       shortLabel: 'Pipz', spec: { sides: 6, heteroMap: { 1: 'N', 4: 'N' } } },
  morpholine:   { id: 'morpholine',   label: 'Morpholine',       shortLabel: 'Mor',  spec: { sides: 6, heteroMap: { 1: 'N', 4: 'O' } } },
  pyrrolidine:  { id: 'pyrrolidine',  label: 'Pyrrolidine',      shortLabel: 'Pyrr', spec: { sides: 5, heteroMap: { 2: 'N' } } },
  thf:          { id: 'thf',          label: 'THF (Oxolane)',    shortLabel: 'THF',  spec: { sides: 5, heteroMap: { 2: 'O' } } },
  imidazole:    { id: 'imidazole',    label: 'Imidazole',        shortLabel: 'Imid', spec: { sides: 5, heteroMap: { 1: 'N', 3: 'N' }, doubleEdges: [2, 4] } },
  pyrazole:     { id: 'pyrazole',     label: 'Pyrazole',         shortLabel: 'Pyz',  spec: { sides: 5, heteroMap: { 1: 'N', 2: 'N' }, doubleEdges: [2, 4] } },
  thiazole:     { id: 'thiazole',     label: 'Thiazole',         shortLabel: 'Thz',  spec: { sides: 5, heteroMap: { 1: 'S', 3: 'N' }, doubleEdges: [2, 4] } },
  indole:       { id: 'indole',       label: 'Indole',           shortLabel: 'Ind',  spec: { sides: 6, aromatic: true, bicyclic: 'indole' } },
  quinoline:    { id: 'quinoline',    label: 'Quinoline',        shortLabel: 'Quin', spec: { sides: 6, aromatic: true, bicyclic: 'quinoline' } },
};

export const MEDCHEM_SCAFFOLD_LIST: MedChemScaffoldId[] = [
  'piperidine',
  'piperazine',
  'morpholine',
  'pyrrolidine',
  'thf',
  'imidazole',
  'pyrazole',
  'thiazole',
  'indole',
  'quinoline',
];

/** Tighter snap radius for secondary ring vertices so rings stay fixed-length unless intentionally landing on an existing atom */
const RING_SECONDARY_SNAP_RADIUS = 11;

function buildPolygonOnEdge(
  p0: Point,
  p1: Point,
  sides: number,
  sideSign: 1 | -1
): Point[] {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const edgeLen = Math.hypot(dx, dy) || BOND_LENGTH;
  const ux = dx / edgeLen;
  const uy = dy / edgeLen;
  const nx = -uy * sideSign;
  const ny = ux * sideSign;

  const apothem = edgeLen / (2 * Math.tan(Math.PI / sides));
  const midX = (p0.x + p1.x) / 2;
  const midY = (p0.y + p1.y) / 2;
  const cx = midX + nx * apothem;
  const cy = midY + ny * apothem;

  const startAngle = Math.atan2(p0.y - cy, p0.x - cx);
  const nextAngle = Math.atan2(p1.y - cy, p1.x - cx);
  let delta = nextAngle - startAngle;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  const step = ((2 * Math.PI) / sides) * (delta >= 0 ? 1 : -1);

  const radius = Math.hypot(p0.x - cx, p0.y - cy);
  const pts: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngle + i * step;
    pts.push({
      x: cx + Math.cos(a) * radius,
      y: cy + Math.sin(a) * radius,
    });
  }
  return pts;
}

/**
 * Build a regular polygon of EXACT fixed `bondLength` where vertex 0 is pinned at `anchorPoint`
 * and the ring extends outward along `outwardAngleRad`.
 */
function buildPolygonFromVertex0(
  anchorPoint: Point,
  sides: number,
  outwardAngleRad: number,
  bondLength = BOND_LENGTH
): Point[] {
  const radius = bondLength / (2 * Math.sin(Math.PI / sides));
  const cx = anchorPoint.x + Math.cos(outwardAngleRad) * radius;
  const cy = anchorPoint.y + Math.sin(outwardAngleRad) * radius;
  const startAngle = outwardAngleRad + Math.PI; // Vertex 0 sits EXACTLY at anchorPoint!
  const pts: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngle + (i * 2 * Math.PI) / sides;
    pts.push({
      x: cx + Math.cos(a) * radius,
      y: cy + Math.sin(a) * radius,
    });
  }
  return pts;
}

function buildRawBicyclic(
  kind: 'naphthalene' | 'quinoline' | 'indole',
  bondLength = BOND_LENGTH
): {
  rawVerts: Array<{ x: number; y: number; el: string }>;
  edges: Array<{ from: number; to: number; order: BondOrder }>;
  attachRingAxis: number;
} {
  const r = bondLength;
  const dx = Math.cos(Math.PI / 6) * r;
  const dy = Math.sin(Math.PI / 6) * r;

  // Upright standard bicyclic with vertical left/shared edges and v0 at (0,0)
  const v0 = { x: 0, y: 0, el: 'C' };
  const v1 = { x: dx, y: -dy, el: 'C' };
  const v2 = { x: 2 * dx, y: 0, el: 'C' };
  const v3 = { x: 2 * dx, y: r, el: 'C' };
  const v4 = { x: dx, y: r + dy, el: 'C' };
  const v5 = { x: 0, y: r, el: 'C' };

  let rawVerts: Array<{ x: number; y: number; el: string }>;
  let edges: Array<{ from: number; to: number; order: BondOrder }>;

  if (kind === 'indole') {
    const pent = buildPolygonOnEdge(v2, v3, 5, -1);
    rawVerts = [
      v0, v1, v2, v3, v4, v5,
      { x: pent[2].x, y: pent[2].y, el: 'N' },
      { x: pent[3].x, y: pent[3].y, el: 'C' },
      { x: pent[4].x, y: pent[4].y, el: 'C' },
    ];
    edges = [
      { from: 0, to: 1, order: 2 },
      { from: 1, to: 2, order: 1 },
      { from: 2, to: 3, order: 2 },
      { from: 3, to: 4, order: 1 },
      { from: 4, to: 5, order: 2 },
      { from: 5, to: 0, order: 1 },
      { from: 3, to: 6, order: 1 },
      { from: 6, to: 7, order: 1 },
      { from: 7, to: 8, order: 2 },
      { from: 8, to: 2, order: 1 },
    ];
  } else {
    const hex2 = buildPolygonOnEdge(v2, v3, 6, -1);
    rawVerts = [
      v0, v1, v2, v3, v4, v5,
      { x: hex2[2].x, y: hex2[2].y, el: kind === 'quinoline' ? 'N' : 'C' },
      { x: hex2[3].x, y: hex2[3].y, el: 'C' },
      { x: hex2[4].x, y: hex2[4].y, el: 'C' },
      { x: hex2[5].x, y: hex2[5].y, el: 'C' },
    ];
    edges = [
      { from: 0, to: 1, order: 2 },
      { from: 1, to: 2, order: 1 },
      { from: 2, to: 3, order: 2 },
      { from: 3, to: 4, order: 1 },
      { from: 4, to: 5, order: 2 },
      { from: 5, to: 0, order: 1 },
      { from: 3, to: 6, order: 1 },
      { from: 6, to: 7, order: 2 },
      { from: 7, to: 8, order: 1 },
      { from: 8, to: 9, order: 2 },
      { from: 9, to: 2, order: 1 },
    ];
  }

  // Compute axis from v0 to the centroid of the DIRECTLY ATTACHED ring (v0..v5),
  // so attaching a bicyclic scaffold aligns its attached ring's centroid onto the bond/sprout ray!
  let r1cx = 0;
  let r1cy = 0;
  for (let i = 0; i < 6; i++) {
    r1cx += rawVerts[i].x;
    r1cy += rawVerts[i].y;
  }
  r1cx /= 6;
  r1cy /= 6;
  const attachRingAxis = Math.atan2(r1cy, r1cx);

  return { rawVerts, edges, attachRingAxis };
}

/**
 * Default outward angle from vertex 0 so every ring and bicyclic scaffold
 * spawns completely upright (zero tilt) when placed freely on the canvas:
 * - 4-ring (cyclobutane): flat horizontal top/bottom, vertical left/right
 * - 8-ring (cyclooctane): flat horizontal top/bottom, vertical left/right
 * - 3, 5, 6, 7-rings: symmetric point-up / vertical-sides standard ChemDraw orientation
 * - bicyclics (naphthalene, quinoline, indole): horizontal axis with vertical shared bond
 */
function getDefaultFreeOutwardAngle(templateId: RingTemplateId): number {
  const spec = RING_TEMPLATES[templateId].spec;
  if (spec.bicyclic) {
    return buildRawBicyclic(spec.bicyclic, BOND_LENGTH).attachRingAxis;
  }
  if (spec.sides === 4) {
    return Math.PI / 4; // v0 at -135° (top-left) -> flat horizontal/vertical square!
  }
  if (spec.sides === 8) {
    return Math.PI / 2 - Math.PI / 8; // v0 at -112.5° -> flat horizontal top/bottom octagon!
  }
  return Math.PI / 2; // point-up symmetric orientation (3, 5, 6, 7-rings)
}

/**
 * Compute the default outward direction from `atomId` to the centroid of the directly attached ring:
 * - Degree 0 (isolated atom): upright default orientation for `templateId`
 * - Degree 1 (single bond tip): straight continuation along the incoming bond ray
 * - Degree >= 2 (chain vertex): exact direction a new single bond would sprout from this vertex
 */
export function computeRingAttachmentOutwardAngle(
  atomId: string,
  templateId: RingTemplateId,
  graph: MoleculeGraph
): number {
  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  const origin = atomMap.get(atomId);
  if (!origin) return getDefaultFreeOutwardAngle(templateId);

  const neighbors: Atom[] = [];
  for (const b of graph.bonds) {
    if (b.from === atomId || b.to === atomId) {
      const other = atomMap.get(b.from === atomId ? b.to : b.from);
      if (other) neighbors.push(other);
    }
  }

  if (neighbors.length === 0) {
    return getDefaultFreeOutwardAngle(templateId);
  }

  if (neighbors.length === 1) {
    // Straight continuation ray extending the single bond: neighbor -> origin -> ring centroid
    return normalizeAngle(Math.atan2(origin.y - neighbors[0].y, origin.x - neighbors[0].x));
  }

  // Degree >= 2 (middle of a chain / junction): direction of a virtual single bond sprouted here
  return computeOptimalSproutAngle(atomId, graph, 1);
}

/**
 * Build a bicyclic scaffold (naphthalene / quinoline / indole) of EXACT fixed `bondLength`
 * with vertex 0 pinned at `anchorPoint`, aligning the directly attached ring's centroid along `outwardAngleRad`.
 */
function buildBicyclicFromVertex0(
  kind: 'naphthalene' | 'quinoline' | 'indole',
  anchorPoint: Point,
  outwardAngleRad: number,
  graph: MoleculeGraph,
  pinnedAtomId?: string,
  bondLength = BOND_LENGTH
): RingPreview {
  const { rawVerts, edges, attachRingAxis } = buildRawBicyclic(kind, bondLength);
  const rot = outwardAngleRad - attachRingAxis;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  const vertices = rawVerts.map((pt, idx) => {
    if (idx === 0) {
      const pinned = pinnedAtomId ? graph.atoms.find((a) => a.id === pinnedAtomId) : undefined;
      return {
        x: anchorPoint.x,
        y: anchorPoint.y,
        element: pinned ? pinned.element : pt.el,
        mergedAtomId: pinnedAtomId,
      };
    }
    const rx = anchorPoint.x + pt.x * cosR - pt.y * sinR;
    const ry = anchorPoint.y + pt.x * sinR + pt.y * cosR;
    const snap = findNearestAtom({ x: rx, y: ry }, graph.atoms, RING_SECONDARY_SNAP_RADIUS);
    return {
      x: snap ? snap.x : rx,
      y: snap ? snap.y : ry,
      element: snap ? snap.element : pt.el,
      mergedAtomId: snap?.id,
    };
  });

  return { vertices, edges };
}

function buildRingVerticesAndEdges(
  templateId: RingTemplateId,
  pts: Point[],
  graph: MoleculeGraph,
  options: {
    pinnedVertex0AtomId?: string;
    fusedBondOrder?: BondOrder;
    allowSecondarySnap?: boolean;
  } = {}
): RingPreview {
  const spec = RING_TEMPLATES[templateId].spec;
  const { pinnedVertex0AtomId, fusedBondOrder, allowSecondarySnap = true } = options;

  const vertices = pts.map((pt, idx) => {
    const defaultEl = spec.heteroMap?.[idx] ?? 'C';
    if (idx === 0 && pinnedVertex0AtomId) {
      const pinned = graph.atoms.find((a) => a.id === pinnedVertex0AtomId);
      return {
        x: pinned ? pinned.x : pt.x,
        y: pinned ? pinned.y : pt.y,
        element: pinned ? pinned.element : defaultEl,
        mergedAtomId: pinnedVertex0AtomId,
      };
    }
    const snap = allowSecondarySnap
      ? findNearestAtom(pt, graph.atoms, RING_SECONDARY_SNAP_RADIUS)
      : null;
    return {
      x: snap ? snap.x : pt.x,
      y: snap ? snap.y : pt.y,
      element: snap ? snap.element : defaultEl,
      mergedAtomId: snap?.id,
    };
  });

  let doubleOffset = 0;
  if (spec.aromatic && fusedBondOrder === 2) {
    doubleOffset = 0;
  } else if (spec.aromatic && fusedBondOrder === 1) {
    doubleOffset = 1;
  }

  const explicitDoubles = spec.doubleEdges ? new Set(spec.doubleEdges) : null;
  const edges: Array<{ from: number; to: number; order: BondOrder }> = [];
  for (let i = 0; i < spec.sides; i++) {
    const next = (i + 1) % spec.sides;
    let order: BondOrder = 1;
    if (explicitDoubles) {
      order = explicitDoubles.has(i) ? 2 : 1;
    } else if (spec.aromatic && i % 2 === doubleOffset) {
      order = 2;
    }
    edges.push({ from: i, to: next, order });
  }

  return { vertices, edges };
}

/**
 * Compute live preview & placement geometry for any cyclic ring or MedChem scaffold template.
 * - Default bond length is STRICTLY FIXED at `BOND_LENGTH` (46px).
 * - Bond length adapts ONLY when fusing onto an existing bond (2+ existing atoms) or when
 *   a secondary vertex intentionally coincides with a surrounding atom.
 * - Vertex 0 always sits directly on the hovered atom / click junction point!
 */
export function computeRingPlacement(
  templateId: RingTemplateId,
  cursor: Point,
  graph: MoleculeGraph
): RingPreview {
  const spec = RING_TEMPLATES[templateId].spec;
  const hoveredAtom = findNearestAtom(cursor, graph.atoms, ATOM_HIT_RADIUS + 4);
  const hoveredBond = hoveredAtom ? null : findNearestBond(cursor, graph, BOND_HIT_DISTANCE + 3);
  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  const defaultOutward = getDefaultFreeOutwardAngle(templateId);

  if (spec.bicyclic) {
    if (hoveredAtom) {
      const attachOutward = computeRingAttachmentOutwardAngle(hoveredAtom.id, templateId, graph);
      return buildBicyclicFromVertex0(
        spec.bicyclic,
        { x: hoveredAtom.x, y: hoveredAtom.y },
        attachOutward,
        graph,
        hoveredAtom.id,
        BOND_LENGTH
      );
    }
    return buildBicyclicFromVertex0(
      spec.bicyclic,
      cursor,
      defaultOutward,
      graph,
      undefined,
      BOND_LENGTH
    );
  }

  if (hoveredBond) {
    const a1 = atomMap.get(hoveredBond.from)!;
    const a2 = atomMap.get(hoveredBond.to)!;

    const candPlus = buildPolygonOnEdge(a1, a2, spec.sides, 1);
    const candMinus = buildPolygonOnEdge(a1, a2, spec.sides, -1);

    const scoreCandidate = (cand: Point[]): number => {
      let sum = 0;
      for (let i = 2; i < cand.length; i++) {
        let minD = Infinity;
        for (const a of graph.atoms) {
          if (a.id === a1.id || a.id === a2.id) continue;
          minD = Math.min(minD, dist(cand[i], a));
        }
        sum += minD === Infinity ? 1000 : minD;
      }
      return sum;
    };

    const sPlus = scoreCandidate(candPlus);
    const sMinus = scoreCandidate(candMinus);
    let pts: Point[];
    if (Math.abs(sPlus - sMinus) > 5) {
      pts = sPlus >= sMinus ? candPlus : candMinus;
    } else {
      const midX = (a1.x + a2.x) / 2;
      const midY = (a1.y + a2.y) / 2;
      const cross = (a2.x - a1.x) * (cursor.y - midY) - (a2.y - a1.y) * (cursor.x - midX);
      pts = cross >= 0 ? candPlus : candMinus;
    }
    return buildRingVerticesAndEdges(templateId, pts, graph, {
      fusedBondOrder: hoveredBond.order,
      allowSecondarySnap: true,
    });
  }

  if (hoveredAtom) {
    const attachOutward = computeRingAttachmentOutwardAngle(hoveredAtom.id, templateId, graph);
    const pts = buildPolygonFromVertex0(
      { x: hoveredAtom.x, y: hoveredAtom.y },
      spec.sides,
      attachOutward,
      BOND_LENGTH
    );
    return buildRingVerticesAndEdges(templateId, pts, graph, {
      pinnedVertex0AtomId: hoveredAtom.id,
      allowSecondarySnap: true,
    });
  }

  // Pure free placement: vertex 0 pinned at cursor, strictly upright (zero tilt!)
  const pts = buildPolygonFromVertex0(cursor, spec.sides, defaultOutward, BOND_LENGTH);
  return buildRingVerticesAndEdges(templateId, pts, graph, {
    allowSecondarySnap: true,
  });
}

export interface RingDragAnchor {
  mode: 'free' | 'atom' | 'bond';
  /** Fixed attachment junction point (atom vertex, clicked junction point, or fused bond midpoint) */
  point: Point;
  atomId?: string;
  bondId?: string;
  baseOutwardAngle: number;
  basePreview: RingPreview;
}

/**
 * Capture the fixed attachment junction when pressing down with a Ring/Scaffold tool.
 * Rotating during drag ALWAYS pivots strictly around this fixed junction point with fixed BOND_LENGTH!
 */
export function createRingDragAnchor(
  templateId: RingTemplateId,
  cursor: Point,
  graph: MoleculeGraph
): RingDragAnchor {
  const spec = RING_TEMPLATES[templateId].spec;
  const hoveredAtom = findNearestAtom(cursor, graph.atoms, ATOM_HIT_RADIUS + 4);
  const hoveredBond = hoveredAtom ? null : findNearestBond(cursor, graph, BOND_HIT_DISTANCE + 3);
  const basePreview = computeRingPlacement(templateId, cursor, graph);

  if (hoveredAtom) {
    const attachOutward = computeRingAttachmentOutwardAngle(hoveredAtom.id, templateId, graph);
    return {
      mode: 'atom',
      point: { x: hoveredAtom.x, y: hoveredAtom.y },
      atomId: hoveredAtom.id,
      baseOutwardAngle: attachOutward,
      basePreview,
    };
  }

  if (hoveredBond && !spec.bicyclic) {
    const a1 = graph.atoms.find((a) => a.id === hoveredBond.from);
    const a2 = graph.atoms.find((a) => a.id === hoveredBond.to);
    const mid = a1 && a2 ? { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 } : cursor;
    return {
      mode: 'bond',
      point: mid,
      bondId: hoveredBond.id,
      baseOutwardAngle: 0,
      basePreview,
    };
  }

  // If a vertex of the free preview snapped onto an existing atom, lock THAT atom as the fixed junction!
  const snappedVert = basePreview.vertices.find((v) => v.mergedAtomId);
  if (snappedVert?.mergedAtomId) {
    const attachOutward = computeRingAttachmentOutwardAngle(snappedVert.mergedAtomId, templateId, graph);
    return {
      mode: 'atom',
      point: { x: snappedVert.x, y: snappedVert.y },
      atomId: snappedVert.mergedAtomId,
      baseOutwardAngle: attachOutward,
      basePreview: computeRingPlacement(templateId, { x: snappedVert.x, y: snappedVert.y }, graph),
    };
  }

  // Free placement: keep the initial clicked junction point (vertex 0) fixed and swing from upright pose!
  return {
    mode: 'free',
    point: cursor,
    baseOutwardAngle: getDefaultFreeOutwardAngle(templateId),
    basePreview,
  };
}

/**
 * Interactively orient a Ring/Scaffold while dragging around its FIXED junction point.
 * Always reconstructs from exact fixed `BOND_LENGTH` (46px) so bond lengths never drift or distort,
 * adapting only when fusing onto an existing bond or merging onto surrounding atoms.
 */
export function computeRingDragPreview(
  templateId: RingTemplateId,
  anchor: RingDragAnchor,
  cursor: Point,
  graph: MoleculeGraph,
  freeAngle = false
): { preview: RingPreview; angleDeg: number } {
  const spec = RING_TEMPLATES[templateId].spec;

  // Bond fusion mode: keep both fused junction atoms fixed and flip to the side the cursor is dragged toward
  if (anchor.mode === 'bond' && anchor.bondId && !spec.bicyclic) {
    const bond = graph.bonds.find((b) => b.id === anchor.bondId);
    const a1 = bond ? graph.atoms.find((a) => a.id === bond.from) : undefined;
    const a2 = bond ? graph.atoms.find((a) => a.id === bond.to) : undefined;
    if (bond && a1 && a2) {
      const cross = (a2.x - a1.x) * (cursor.y - anchor.point.y) - (a2.y - a1.y) * (cursor.x - anchor.point.x);
      const sideSign: 1 | -1 = cross >= 0 ? 1 : -1;
      const pts = buildPolygonOnEdge(a1, a2, spec.sides, sideSign);
      return {
        preview: buildRingVerticesAndEdges(templateId, pts, graph, {
          fusedBondOrder: bond.order,
          allowSecondarySnap: true,
        }),
        angleDeg: sideSign > 0 ? 0 : 180,
      };
    }
  }

  // Atom-attached OR Free junction mode: keep anchor.point (vertex 0) strictly FIXED and snap relative to upright base!
  const rawPointerAngle = Math.atan2(cursor.y - anchor.point.y, cursor.x - anchor.point.x);
  let rawDelta = rawPointerAngle - anchor.baseOutwardAngle;
  while (rawDelta > Math.PI) rawDelta -= Math.PI * 2;
  while (rawDelta < -Math.PI) rawDelta += Math.PI * 2;

  const snappedDelta = freeAngle ? rawDelta : snapAngle(rawDelta, 15);
  const targetOutward = anchor.baseOutwardAngle + snappedDelta;
  const deg = Math.round((snappedDelta * 180) / Math.PI);

  if (spec.bicyclic) {
    return {
      preview: buildBicyclicFromVertex0(
        spec.bicyclic,
        anchor.point,
        targetOutward,
        graph,
        anchor.atomId,
        BOND_LENGTH
      ),
      angleDeg: deg,
    };
  }

  const pts = buildPolygonFromVertex0(anchor.point, spec.sides, targetOutward, BOND_LENGTH);
  return {
    preview: buildRingVerticesAndEdges(templateId, pts, graph, {
      pinnedVertex0AtomId: anchor.atomId,
      allowSecondarySnap: true,
    }),
    angleDeg: deg,
  };
}

/**
 * Ray-casting point-in-polygon check for freehand Lasso selection.
 */
export function isPointInPolygon(p: Point, polygon: Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Compute zig-zag carbon chain points from start to cursor.
 */
export function computeChainPoints(start: Point, cursor: Point): Point[] {
  const dx = cursor.x - start.x;
  const dy = cursor.y - start.y;
  const totalDist = Math.hypot(dx, dy);
  if (totalDist < BOND_LENGTH * 0.45) return [start];

  const baseAngle = snapAngle(Math.atan2(dy, dx), 30);
  const stepAdvance = BOND_LENGTH * Math.cos(Math.PI / 6);
  const numBonds = Math.max(1, Math.min(24, Math.round(totalDist / stepAdvance)));

  const pts: Point[] = [{ x: start.x, y: start.y }];
  let curX = start.x;
  let curY = start.y;
  for (let i = 0; i < numBonds; i++) {
    const offset = i % 2 === 0 ? -Math.PI / 6 : Math.PI / 6;
    const ang = baseAngle + offset;
    curX += Math.cos(ang) * BOND_LENGTH;
    curY += Math.sin(ang) * BOND_LENGTH;
    pts.push({ x: curX, y: curY });
  }
  return pts;
}

/**
 * Find small rings (length 3..8) so double bonds can offset their inner line toward the ring centroid.
 */
export function findBondRingCentroids(graph: MoleculeGraph): Map<string, Point> {
  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  const adj = new Map<string, Array<{ neighbor: string; bondId: string }>>();
  for (const a of graph.atoms) adj.set(a.id, []);
  for (const b of graph.bonds) {
    adj.get(b.from)?.push({ neighbor: b.to, bondId: b.id });
    adj.get(b.to)?.push({ neighbor: b.from, bondId: b.id });
  }

  const result = new Map<string, Point>();

  for (const b of graph.bonds) {
    if (b.order !== 2) continue;

    const queue: Array<{ node: string; path: string[] }> = [{ node: b.from, path: [b.from] }];
    const visited = new Set<string>([b.from]);
    let foundCycle: string[] | null = null;

    while (queue.length > 0 && !foundCycle) {
      const current = queue.shift()!;
      if (current.path.length >= 8) continue;

      const neighbors = adj.get(current.node) ?? [];
      for (const edge of neighbors) {
        if (edge.bondId === b.id) continue;
        if (edge.neighbor === b.to) {
          foundCycle = [...current.path, b.to];
          break;
        }
        if (!visited.has(edge.neighbor)) {
          visited.add(edge.neighbor);
          queue.push({ node: edge.neighbor, path: [...current.path, edge.neighbor] });
        }
      }
    }

    if (foundCycle && foundCycle.length >= 3) {
      let cx = 0;
      let cy = 0;
      for (const aid of foundCycle) {
        const atom = atomMap.get(aid);
        if (atom) {
          cx += atom.x;
          cy += atom.y;
        }
      }
      result.set(b.id, { x: cx / foundCycle.length, y: cy / foundCycle.length });
    }
  }

  return result;
}

/**
 * Determine whether an atom label should display hydrogens on the LEFT (e.g. HO-, H2N-)
 * or on the RIGHT (e.g. -OH, -NH2), based on the average incoming bond direction.
 */
export function shouldPutHydrogensOnLeft(atom: Atom, graph: MoleculeGraph): boolean {
  const atomMap = new Map(graph.atoms.map((a) => [a.id, a]));
  let sumDx = 0;
  let count = 0;
  for (const b of graph.bonds) {
    if (b.from === atom.id || b.to === atom.id) {
      const other = atomMap.get(b.from === atom.id ? b.to : b.from);
      if (other) {
        sumDx += other.x - atom.x;
        count++;
      }
    }
  }
  if (count === 0) return false;
  return sumDx > 4;
}
