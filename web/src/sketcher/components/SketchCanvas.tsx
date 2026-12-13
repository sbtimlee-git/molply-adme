import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ATOM_HIT_RADIUS,
  BOND_HIT_DISTANCE,
  BOND_LENGTH,
  computeChainPoints,
  computeOptimalSproutAngle,
  computeRingDragPreview,
  computeRingPlacement,
  createRingDragAnchor,
  dist,
  estimateMultilineTextBounds,
  findBondRingCentroids,
  findNearestAnnotation,
  findNearestAtom,
  findNearestBond,
  getLinearExtensionAngle,
  isPointInPolygon,
  normalizeAngle,
  RingDragAnchor,
  RingPreview,
  SNAP_MERGE_RADIUS,
  snapAngle,
} from '../core/geometry';
import {
  addAnnotation,
  addIsolatedAtom,
  addOrUpdateBond,
  adjustAtomCharge,
  applyAtomFormula,
  applyChainPoints,
  applyRingPreview,
  cycleOrSetBond,
  deleteAnnotation,
  deleteAtomsAndBonds,
  deriveSelectedBonds,
  eraseAlongSegment,
  eraseAtomSmart,
  expandSingleSuperatom,
  getSelectionCentroid,
  mergeSelectionToggle,
  nextId,
  rotateAtoms,
  setAtomElement,
  setAtomSuperatom,
  toggleAtomChiralMark,
  toggleAtomRadical,
  translateAnnotation,
  translateAtoms,
  updateAnnotation,
} from '../core/graphOps';
import { FUNCTIONAL_GROUPS } from '../core/functionalGroups';
import { I18N } from '../core/i18n';
import {
  computeArrowRenderData,
  computeAtomSymbolDecorations,
  computeBondPrimitives,
  getAtomRenderLabel,
  RenderAtomLabel,
} from '../core/svgExport';
import {
  ArrowStyle,
  BondOrder,
  BondStereo,
  CanvasAnnotation,
  Language,
  MoleculeGraph,
  Point,
  ReactionArrowAnnotation,
  RingTemplateId,
  StereoLabels,
  ToolType,
  ValenceWarning,
} from '../core/types';

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

interface SketchCanvasProps {
  lang: Language;
  graph: MoleculeGraph;
  activeTool: ToolType;
  selectedElement: string;
  selectedGroup: string;
  selectedRing: RingTemplateId;
  selectedArrowStyle: ArrowStyle;
  useCpkColors: boolean;
  showStereoLabels: boolean;
  showChiralAsterisks: boolean;
  stereoLabels: StereoLabels;
  valenceWarnings: ValenceWarning[];
  viewport: ViewportState;
  selectedAtomIds: Set<string>;
  selectedBondIds: Set<string>;
  onSelectionChange: (atoms: Set<string>, bonds: Set<string>) => void;
  onViewportChange: (vp: ViewportState) => void;
  onToolChange: (tool: ToolType) => void;
  onCommitGraph: (next: MoleculeGraph) => void;
}

interface BondDragState {
  originAtomId?: string;
  originPoint: Point;
  clickedBondId?: string;
  currentTarget: Point;
  snapTargetAtomId?: string;
  hasDragged: boolean;
}

interface RingDragState {
  anchor: RingDragAnchor;
  currentPreview: RingPreview;
  hasDragged: boolean;
  angleDeg: number;
}

interface EraseDragState {
  startWorld: Point;
  lastWorld: Point;
  workingGraph: MoleculeGraph;
  strippedProtectedIds: Set<string>;
  changed: boolean;
  hasDragged: boolean;
  trail: Point[];
}

interface ChainDragState {
  startAtomId?: string;
  startPoint: Point;
  points: Point[];
}

interface ArrowDragState {
  start: Point;
  end: Point;
  hasDragged: boolean;
}

interface CurveDragState {
  annId: string;
  baseGraph: MoleculeGraph;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  moved: boolean;
}

interface MoveDragState {
  startWorld: Point;
  baseGraph: MoleculeGraph;
  movingAtomIds: Set<string>;
  moved: boolean;
}

interface MoveAnnState {
  annId: string;
  startWorld: Point;
  baseGraph: MoleculeGraph;
  moved: boolean;
}

interface RotateDragState {
  baseGraph: MoleculeGraph;
  rotatingAtomIds: Set<string>;
  pivot: Point;
  startPointerAngle: number;
  currentDeltaRad: number;
  moved: boolean;
}

interface MarqueeState {
  start: Point;
  current: Point;
  shiftToggle: boolean;
}

interface LassoState {
  points: Point[];
  shiftToggle: boolean;
}

interface PanDragState {
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
}

interface AnnotationEditorState {
  mode: 'new-text' | 'edit-text' | 'edit-arrow' | 'atom-formula';
  annId?: string;
  atomId?: string;
  worldPos: Point;
  text: string;
  textBelow: string;
  error?: string;
}

const KEY_TO_ELEMENT: Record<string, string> = {
  c: 'C',
  n: 'N',
  o: 'O',
  s: 'S',
  p: 'P',
  f: 'F',
  b: 'B',
  i: 'I',
  h: 'H',
  l: 'Cl',
  r: 'Br',
};

const SOFT_SNAP_DEGREES = [0, 30, 45, 60, 90, 120, 135, 150, 180, -30, -45, -60, -90, -120, -135, -150, -180];

function isBondTool(tool: ToolType): boolean {
  return (
    tool === 'bond-single' ||
    tool === 'bond-double' ||
    tool === 'bond-triple' ||
    tool === 'bond-wedge' ||
    tool === 'bond-dash'
  );
}

function getBondParams(tool: ToolType): { order: BondOrder; stereo: BondStereo } {
  switch (tool) {
    case 'bond-double':
      return { order: 2, stereo: 'none' };
    case 'bond-triple':
      return { order: 3, stereo: 'none' };
    case 'bond-wedge':
      return { order: 1, stereo: 'wedge' };
    case 'bond-dash':
      return { order: 1, stereo: 'dash' };
    default:
      return { order: 1, stereo: 'none' };
  }
}

export const SketchCanvas: React.FC<SketchCanvasProps> = ({
  lang,
  graph,
  activeTool,
  selectedElement,
  selectedGroup,
  selectedRing,
  selectedArrowStyle,
  useCpkColors,
  showStereoLabels,
  showChiralAsterisks,
  stereoLabels,
  valenceWarnings,
  viewport,
  selectedAtomIds,
  selectedBondIds,
  onSelectionChange,
  onViewportChange,
  onToolChange,
  onCommitGraph,
}) => {
  const t = I18N[lang];
  const svgRef = useRef<SVGSVGElement | null>(null);
  const eraseDragRef = useRef<EraseDragState | null>(null);
  const directTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textEditorOpenedAtRef = useRef<number>(0);
  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [hoveredAtomId, setHoveredAtomId] = useState<string | null>(null);
  const [hoveredBondId, setHoveredBondId] = useState<string | null>(null);
  const [hoveredAnnId, setHoveredAnnId] = useState<string | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  const [bondDrag, setBondDrag] = useState<BondDragState | null>(null);
  const [ringDrag, setRingDrag] = useState<RingDragState | null>(null);
  const [eraseTrail, setEraseTrail] = useState<Point[] | null>(null);
  const [chainDrag, setChainDrag] = useState<ChainDragState | null>(null);
  const [arrowDrag, setArrowDrag] = useState<ArrowDragState | null>(null);
  const [curveDrag, setCurveDrag] = useState<CurveDragState | null>(null);
  const [moveDrag, setMoveDrag] = useState<MoveDragState | null>(null);
  const [moveAnn, setMoveAnn] = useState<MoveAnnState | null>(null);
  const [rotateDrag, setRotateDrag] = useState<RotateDragState | null>(null);
  const [liveGraphOverride, setLiveGraphOverride] = useState<MoleculeGraph | null>(null);
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const [lasso, setLasso] = useState<LassoState | null>(null);
  const [panDrag, setPanDrag] = useState<PanDragState | null>(null);
  const [annEditor, setAnnEditor] = useState<AnnotationEditorState | null>(null);

  const displayGraph = liveGraphOverride ?? graph;
  const annotations = displayGraph.annotations ?? [];

  const warningAtomSet = useMemo(
    () => new Set(valenceWarnings.map((w) => w.atomId)),
    [valenceWarnings]
  );

  const atomMap = useMemo(
    () => new Map(displayGraph.atoms.map((a) => [a.id, a])),
    [displayGraph.atoms]
  );

  const atomLabels = useMemo(() => {
    const map = new Map<string, RenderAtomLabel>();
    for (const a of displayGraph.atoms) {
      map.set(a.id, getAtomRenderLabel(a, displayGraph, useCpkColors));
    }
    return map;
  }, [displayGraph, useCpkColors]);

  const ringCentroids = useMemo(() => findBondRingCentroids(displayGraph), [displayGraph]);

  const selectionBox = useMemo(() => {
    if (selectedAtomIds.size < 2) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let count = 0;
    for (const a of displayGraph.atoms) {
      if (!selectedAtomIds.has(a.id)) continue;
      minX = Math.min(minX, a.x);
      maxX = Math.max(maxX, a.x);
      minY = Math.min(minY, a.y);
      maxY = Math.max(maxY, a.y);
      count++;
    }
    if (count < 2) return null;
    const pad = 18;
    const x = minX - pad;
    const y = minY - pad;
    const width = maxX - minX + pad * 2;
    const height = maxY - minY + pad * 2;
    const handleX = x + width / 2;
    const handleY = y - 24;
    return { x, y, width, height, handleX, handleY };
  }, [displayGraph.atoms, selectedAtomIds]);

  const isCursorInSelectionBox = useMemo(() => {
    if (!selectionBox || !cursorWorld) return false;
    return (
      cursorWorld.x >= selectionBox.x &&
      cursorWorld.x <= selectionBox.x + selectionBox.width &&
      cursorWorld.y >= selectionBox.y &&
      cursorWorld.y <= selectionBox.y + selectionBox.height
    );
  }, [selectionBox, cursorWorld]);

  // Show active ringDrag preview while dragging, otherwise hover preview
  const activeRingPreview: RingPreview | null = useMemo(() => {
    if (ringDrag) return ringDrag.currentPreview;
    if (activeTool !== 'ring' || !cursorWorld || panDrag) return null;
    return computeRingPlacement(selectedRing, cursorWorld, displayGraph);
  }, [ringDrag, activeTool, selectedRing, cursorWorld, displayGraph, panDrag]);

  const clientToWorld = (clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - viewport.panX) / viewport.zoom,
      y: (clientY - rect.top - viewport.panY) / viewport.zoom,
    };
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        if (graph.atoms.length > 0) {
          e.preventDefault();
          onSelectionChange(
            new Set(graph.atoms.map((a) => a.id)),
            new Set(graph.bonds.map((b) => b.id))
          );
          onToolChange('select');
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedAtomIds.size === 1 && selectedBondIds.size === 0) {
          e.preventDefault();
          const [onlyId] = [...selectedAtomIds];
          onCommitGraph(eraseAtomSmart(graph, onlyId));
          onSelectionChange(new Set(), new Set());
        } else if (selectedAtomIds.size > 0 || selectedBondIds.size > 0) {
          e.preventDefault();
          onCommitGraph(deleteAtomsAndBonds(graph, selectedAtomIds, selectedBondIds));
          onSelectionChange(new Set(), new Set());
        } else if (hoveredAtomId) {
          e.preventDefault();
          onCommitGraph(eraseAtomSmart(graph, hoveredAtomId));
        } else if (hoveredBondId) {
          e.preventDefault();
          onCommitGraph(deleteAtomsAndBonds(graph, new Set(), new Set([hoveredBondId])));
          setHoveredBondId(null);
        } else if (hoveredAnnId) {
          e.preventDefault();
          onCommitGraph(deleteAnnotation(graph, hoveredAnnId));
          setHoveredAnnId(null);
        }
        return;
      }

      if (e.key === 'Escape') {
        onSelectionChange(new Set(), new Set());
        setBondDrag(null);
        setRingDrag(null);
        eraseDragRef.current = null;
        setEraseTrail(null);
        setChainDrag(null);
        setArrowDrag(null);
        setCurveDrag(null);
        setMarquee(null);
        setLasso(null);
        setRotateDrag(null);
        setMoveAnn(null);
        setAnnEditor(null);
        setLiveGraphOverride(null);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && hoveredAtomId) {
        const mappedEl = KEY_TO_ELEMENT[e.key.toLowerCase()];
        if (mappedEl) {
          e.preventDefault();
          onCommitGraph(setAtomElement(graph, hoveredAtomId, mappedEl));
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    graph,
    hoveredAtomId,
    hoveredBondId,
    hoveredAnnId,
    selectedAtomIds,
    selectedBondIds,
    onCommitGraph,
    onSelectionChange,
    onToolChange,
  ]);

  const updateHoverTargets = (worldPt: Point) => {
    const atom = findNearestAtom(worldPt, displayGraph.atoms, ATOM_HIT_RADIUS);
    if (atom) {
      setHoveredAtomId(atom.id);
      setHoveredBondId(null);
      setHoveredAnnId(null);
      return;
    }
    setHoveredAtomId(null);
    const bond = findNearestBond(worldPt, displayGraph, BOND_HIT_DISTANCE);
    if (bond) {
      setHoveredBondId(bond.id);
      setHoveredAnnId(null);
      return;
    }
    setHoveredBondId(null);
    const ann = findNearestAnnotation(worldPt, displayGraph.annotations);
    setHoveredAnnId(ann?.id ?? null);
  };

  const handleContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    setBondDrag(null);
    setRingDrag(null);
    eraseDragRef.current = null;
    setEraseTrail(null);
    setChainDrag(null);
    setArrowDrag(null);
    setCurveDrag(null);
    setMarquee(null);
    setLasso(null);
    setRotateDrag(null);
    setMoveAnn(null);
    setLiveGraphOverride(null);
    onToolChange(activeTool === 'erase' ? 'bond-single' : 'erase');
  };

  const handleCurveHandlePointerDown = (
    ann: ReactionArrowAnnotation,
    e: React.PointerEvent<SVGGElement>
  ) => {
    if (e.button !== 0 || activeTool === 'erase') return;
    e.stopPropagation();
    e.preventDefault();
    svgRef.current?.setPointerCapture(e.pointerId);
    setCurveDrag({
      annId: ann.id,
      baseGraph: displayGraph,
      x1: ann.x1,
      y1: ann.y1,
      x2: ann.x2,
      y2: ann.y2,
      moved: false,
    });
  };

  const handleRotateHandlePointerDown = (e: React.PointerEvent<SVGGElement>) => {
    if (e.button !== 0 || selectedAtomIds.size < 2) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    const pivot = getSelectionCentroid(displayGraph, selectedAtomIds);
    if (!pivot) return;
    const worldPt = clientToWorld(e.clientX, e.clientY);
    const startAngle = Math.atan2(worldPt.y - pivot.y, worldPt.x - pivot.x);
    setRotateDrag({
      baseGraph: displayGraph,
      rotatingAtomIds: new Set(selectedAtomIds),
      pivot,
      startPointerAngle: startAngle,
      currentDeltaRad: 0,
      moved: false,
    });
  };

  const commitDirectTextEditor = (editor: AnnotationEditorState) => {
    const cleaned = editor.text
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/^\n+|\n+$/g, '');
    if (editor.mode === 'new-text') {
      if (cleaned.trim()) {
        onCommitGraph(
          addAnnotation(displayGraph, {
            id: nextId('n'),
            type: 'text',
            x: editor.worldPos.x,
            y: editor.worldPos.y,
            text: cleaned,
          })
        );
      }
    } else if (editor.mode === 'edit-text' && editor.annId) {
      if (!cleaned.trim()) {
        onCommitGraph(deleteAnnotation(displayGraph, editor.annId));
      } else {
        onCommitGraph(
          updateAnnotation(displayGraph, editor.annId, (a) =>
            a.type === 'text' ? { ...a, text: cleaned } : a
          )
        );
      }
    }
    setAnnEditor(null);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return;
    if (annEditor) {
      if (annEditor.mode === 'new-text' || annEditor.mode === 'edit-text') {
        commitDirectTextEditor(annEditor);
      }
      return;
    }

    if (e.button === 1 || (e.button === 0 && spacePressed)) {
      (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
      setPanDrag({
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: viewport.panX,
        startPanY: viewport.panY,
      });
      return;
    }

    if (e.button !== 0) return;

    const worldPt = clientToWorld(e.clientX, e.clientY);
    const hitAtom = findNearestAtom(worldPt, displayGraph.atoms, ATOM_HIT_RADIUS);
    const hitBond = hitAtom ? null : findNearestBond(worldPt, displayGraph, BOND_HIT_DISTANCE);
    const hitAnn = hitAtom || hitBond ? null : findNearestAnnotation(worldPt, displayGraph.annotations);

    if (activeTool === 'text') {
      // Prevent browser default SVG focus-steal so the newly mounted on-canvas textarea retains focus
      e.preventDefault();
      textEditorOpenedAtRef.current = performance.now();
      const clickedAnn = findNearestAnnotation(worldPt, displayGraph.annotations);
      if (clickedAnn?.type === 'text') {
        setAnnEditor({
          mode: 'edit-text',
          annId: clickedAnn.id,
          worldPos: { x: clickedAnn.x, y: clickedAnn.y },
          text: clickedAnn.text,
          textBelow: '',
        });
        return;
      }
      if (clickedAnn?.type === 'arrow') {
        setAnnEditor({
          mode: 'edit-arrow',
          annId: clickedAnn.id,
          worldPos: {
            x: (clickedAnn.x1 + clickedAnn.x2) / 2,
            y: (clickedAnn.y1 + clickedAnn.y2) / 2,
          },
          text: clickedAnn.labelAbove ?? '',
          textBelow: clickedAnn.labelBelow ?? '',
        });
        return;
      }
      const nearAtom = hitAtom ?? findNearestAtom(worldPt, displayGraph.atoms, ATOM_HIT_RADIUS + 4);
      if (nearAtom) {
        const prefill = nearAtom.superatom
          ? FUNCTIONAL_GROUPS[nearAtom.superatom]?.id ?? nearAtom.superatom
          : nearAtom.element !== 'C' || nearAtom.showLabel
          ? nearAtom.element
          : '';
        setAnnEditor({
          mode: 'atom-formula',
          atomId: nearAtom.id,
          worldPos: { x: nearAtom.x, y: nearAtom.y },
          text: prefill,
          textBelow: '',
        });
      } else {
        setAnnEditor({
          mode: 'new-text',
          worldPos: worldPt,
          text: '',
          textBelow: '',
        });
      }
      return;
    }

    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);

    // Reaction & Annotation tools
    if (activeTool === 'arrow') {
      setArrowDrag({ start: worldPt, end: worldPt, hasDragged: false });
      return;
    }

    if (activeTool === 'plus') {
      onCommitGraph(
        addAnnotation(displayGraph, {
          id: nextId('n'),
          type: 'plus',
          x: worldPt.x,
          y: worldPt.y,
        })
      );
      return;
    }

    // Ring / Scaffold tool: capture anchor on pointerDown, adjust angle on drag, commit on pointerUp!
    if (activeTool === 'ring') {
      const anchor = createRingDragAnchor(selectedRing, worldPt, displayGraph);
      setRingDrag({
        anchor,
        currentPreview: anchor.basePreview,
        hasDragged: false,
        angleDeg: 0,
      });
      return;
    }

    // Atom tool
    if (activeTool === 'atom') {
      if (hitAtom) {
        onCommitGraph(setAtomElement(displayGraph, hitAtom.id, selectedElement));
      } else {
        onCommitGraph(addIsolatedAtom(displayGraph, worldPt, selectedElement));
      }
      return;
    }

    // Functional group tool
    if (activeTool === 'group') {
      if (hitAtom) {
        onCommitGraph(setAtomSuperatom(displayGraph, hitAtom.id, selectedGroup));
      } else {
        onCommitGraph(addIsolatedAtom(displayGraph, worldPt, 'C', selectedGroup));
      }
      return;
    }

    // Symbol tools: Charges (+, −, ⊕, ⊖), Radical (•), Manual Chiral Center (*)
    if (
      activeTool === 'charge-plus' ||
      activeTool === 'charge-minus' ||
      activeTool === 'charge-circle-plus' ||
      activeTool === 'charge-circle-minus'
    ) {
      if (hitAtom) {
        const delta: 1 | -1 =
          activeTool === 'charge-plus' || activeTool === 'charge-circle-plus' ? 1 : -1;
        const style =
          activeTool === 'charge-circle-plus' || activeTool === 'charge-circle-minus'
            ? 'circled'
            : 'plain';
        onCommitGraph(adjustAtomCharge(displayGraph, hitAtom.id, delta, style));
      }
      return;
    }

    if (activeTool === 'radical') {
      if (hitAtom) {
        onCommitGraph(toggleAtomRadical(displayGraph, hitAtom.id));
      }
      return;
    }

    if (activeTool === 'chiral-mark') {
      if (hitAtom) {
        onCommitGraph(toggleAtomChiralMark(displayGraph, hitAtom.id));
      }
      return;
    }

    // Eraser tool: single-click smart erase + ref-backed continuous sweep erase
    if (activeTool === 'erase') {
      let working = displayGraph;
      let changed = false;
      const strippedProtectedIds = new Set<string>();

      const eraseAtomHit = findNearestAtom(worldPt, working.atoms, ATOM_HIT_RADIUS + 2);
      const eraseBondHit = eraseAtomHit
        ? null
        : findNearestBond(worldPt, working, BOND_HIT_DISTANCE + 2);
      const eraseAnnHit =
        eraseAtomHit || eraseBondHit ? null : findNearestAnnotation(worldPt, working.annotations);

      if (eraseAtomHit) {
        working = eraseAtomSmart(working, eraseAtomHit.id);
        changed = true;
        // If smart-erase stripped heteroatom/group -> skeletal C (keeping the atom),
        // protect it briefly from micro-jitter until the cursor leaves its radius.
        if (working.atoms.some((a) => a.id === eraseAtomHit.id)) {
          strippedProtectedIds.add(eraseAtomHit.id);
        }
      } else if (eraseBondHit) {
        working = deleteAtomsAndBonds(working, new Set(), new Set([eraseBondHit.id]));
        changed = true;
      } else if (eraseAnnHit) {
        working = deleteAnnotation(working, eraseAnnHit.id);
        changed = true;
      }

      if (changed) {
        setLiveGraphOverride(working);
      }
      eraseDragRef.current = {
        startWorld: worldPt,
        lastWorld: worldPt,
        workingGraph: working,
        strippedProtectedIds,
        changed,
        hasDragged: false,
        trail: [worldPt],
      };
      setEraseTrail([worldPt]);
      return;
    }

    // Bond tools
    if (isBondTool(activeTool)) {
      if (hitAtom) {
        setBondDrag({
          originAtomId: hitAtom.id,
          originPoint: { x: hitAtom.x, y: hitAtom.y },
          currentTarget: { x: hitAtom.x, y: hitAtom.y },
          hasDragged: false,
        });
      } else if (hitBond) {
        setBondDrag({
          originPoint: worldPt,
          clickedBondId: hitBond.id,
          currentTarget: worldPt,
          hasDragged: false,
        });
      } else {
        setBondDrag({
          originPoint: worldPt,
          currentTarget: worldPt,
          hasDragged: false,
        });
      }
      return;
    }

    // Chain tool
    if (activeTool === 'chain') {
      const startPt = hitAtom ? { x: hitAtom.x, y: hitAtom.y } : worldPt;
      setChainDrag({
        startAtomId: hitAtom?.id,
        startPoint: startPt,
        points: [startPt],
      });
      return;
    }

    // Select (Box) or Lasso (Freehand) tool
    if (activeTool === 'select' || activeTool === 'lasso') {
      const insideSelectionBox =
        selectionBox &&
        worldPt.x >= selectionBox.x &&
        worldPt.x <= selectionBox.x + selectionBox.width &&
        worldPt.y >= selectionBox.y &&
        worldPt.y <= selectionBox.y + selectionBox.height;

      // Clicking anywhere inside the selected bounding box drags the ENTIRE selected region!
      if (insideSelectionBox && !e.shiftKey) {
        setMoveDrag({
          startWorld: worldPt,
          baseGraph: displayGraph,
          movingAtomIds: new Set(selectedAtomIds),
          moved: false,
        });
        return;
      }

      if (hitAtom) {
        if (e.shiftKey) {
          const nextSel = new Set(selectedAtomIds);
          if (nextSel.has(hitAtom.id)) nextSel.delete(hitAtom.id);
          else nextSel.add(hitAtom.id);
          onSelectionChange(nextSel, deriveSelectedBonds(displayGraph, nextSel));
        } else {
          let nextSel = new Set(selectedAtomIds);
          if (!nextSel.has(hitAtom.id)) {
            nextSel = new Set([hitAtom.id]);
            onSelectionChange(nextSel, new Set());
          }
          setMoveDrag({
            startWorld: worldPt,
            baseGraph: displayGraph,
            movingAtomIds: nextSel,
            moved: false,
          });
        }
      } else if (hitBond) {
        if (e.shiftKey) {
          const nextAtoms = new Set(selectedAtomIds);
          const alreadySelected = selectedBondIds.has(hitBond.id);
          if (alreadySelected) {
            const remainingBonds = new Set(selectedBondIds);
            remainingBonds.delete(hitBond.id);
            for (const endId of [hitBond.from, hitBond.to]) {
              const hasOtherSelectedBond = displayGraph.bonds.some(
                (b) => remainingBonds.has(b.id) && (b.from === endId || b.to === endId)
              );
              if (!hasOtherSelectedBond) {
                nextAtoms.delete(endId);
              }
            }
            onSelectionChange(nextAtoms, deriveSelectedBonds(displayGraph, nextAtoms));
          } else {
            nextAtoms.add(hitBond.from);
            nextAtoms.add(hitBond.to);
            onSelectionChange(nextAtoms, deriveSelectedBonds(displayGraph, nextAtoms));
          }
        } else {
          const nextAtoms = selectedBondIds.has(hitBond.id)
            ? new Set(selectedAtomIds)
            : new Set([hitBond.from, hitBond.to]);
          if (!selectedBondIds.has(hitBond.id)) {
            onSelectionChange(nextAtoms, deriveSelectedBonds(displayGraph, nextAtoms));
          }
          setMoveDrag({
            startWorld: worldPt,
            baseGraph: displayGraph,
            movingAtomIds: nextAtoms,
            moved: false,
          });
        }
      } else if (hitAnn) {
        onSelectionChange(new Set(), new Set());
        setMoveAnn({
          annId: hitAnn.id,
          startWorld: worldPt,
          baseGraph: displayGraph,
          moved: false,
        });
      } else {
        if (!e.shiftKey) {
          onSelectionChange(new Set(), new Set());
        }
        if (activeTool === 'lasso') {
          setLasso({ points: [worldPt], shiftToggle: e.shiftKey });
        } else {
          setMarquee({ start: worldPt, current: worldPt, shiftToggle: e.shiftKey });
        }
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panDrag) {
      onViewportChange({
        ...viewport,
        panX: panDrag.startPanX + (e.clientX - panDrag.startClientX),
        panY: panDrag.startPanY + (e.clientY - panDrag.startClientY),
      });
      return;
    }

    const worldPt = clientToWorld(e.clientX, e.clientY);
    setCursorWorld(worldPt);

    // Continuous drag-to-erase brush (synchronous ref prevents stale React state resurrection!)
    const activeErase = eraseDragRef.current;
    if (activeErase) {
      if (!activeErase.hasDragged && dist(activeErase.startWorld, worldPt) >= 8) {
        activeErase.hasDragged = true;
      }

      if (activeErase.hasDragged) {
        const res = eraseAlongSegment(
          activeErase.workingGraph,
          activeErase.lastWorld,
          worldPt,
          activeErase.strippedProtectedIds
        );
        if (res.didErase) {
          activeErase.workingGraph = res.nextGraph;
          activeErase.changed = true;
          setLiveGraphOverride(activeErase.workingGraph);
        }
      }

      activeErase.lastWorld = worldPt;
      const lastTrailPt = activeErase.trail[activeErase.trail.length - 1];
      if (!lastTrailPt || dist(lastTrailPt, worldPt) >= 3) {
        activeErase.trail = [...activeErase.trail.slice(-28), worldPt];
        setEraseTrail(activeErase.trail);
      }
      return;
    }

    // Ring/Scaffold click-and-drag angle adjustment
    if (ringDrag) {
      const d = dist(ringDrag.anchor.point, worldPt);
      if (d >= 8 || ringDrag.hasDragged) {
        const { preview, angleDeg } = computeRingDragPreview(
          selectedRing,
          ringDrag.anchor,
          worldPt,
          displayGraph,
          e.shiftKey
        );
        setRingDrag({
          ...ringDrag,
          currentPreview: preview,
          hasDragged: true,
          angleDeg,
        });
      }
      return;
    }

    if (curveDrag) {
      const dx = curveDrag.x2 - curveDrag.x1;
      const dy = curveDrag.y2 - curveDrag.y1;
      const len = Math.hypot(dx, dy) || 1;
      const midX = (curveDrag.x1 + curveDrag.x2) / 2;
      const midY = (curveDrag.y1 + curveDrag.y2) / 2;
      const nx = dy / len;
      const ny = -dx / len;
      const apexOffset = (worldPt.x - midX) * nx + (worldPt.y - midY) * ny;
      let nextCurveOffset = Math.max(-260, Math.min(260, apexOffset * 2));
      if (!e.shiftKey && Math.abs(nextCurveOffset) < 6) {
        nextCurveOffset = 0;
      }
      setLiveGraphOverride(
        updateAnnotation(curveDrag.baseGraph, curveDrag.annId, (a) =>
          a.type === 'arrow' ? { ...a, curveOffset: nextCurveOffset } : a
        )
      );
      if (!curveDrag.moved) setCurveDrag({ ...curveDrag, moved: true });
      return;
    }

    if (arrowDrag) {
      const d = dist(arrowDrag.start, worldPt);
      if (d >= 12) {
        const rawAng = Math.atan2(worldPt.y - arrowDrag.start.y, worldPt.x - arrowDrag.start.x);
        const ang = e.shiftKey ? rawAng : snapAngle(rawAng, 15);
        setArrowDrag({
          ...arrowDrag,
          hasDragged: true,
          end: {
            x: arrowDrag.start.x + Math.cos(ang) * d,
            y: arrowDrag.start.y + Math.sin(ang) * d,
          },
        });
      }
      return;
    }

    if (moveAnn) {
      const dx = worldPt.x - moveAnn.startWorld.x;
      const dy = worldPt.y - moveAnn.startWorld.y;
      if (Math.hypot(dx, dy) > 2 || moveAnn.moved) {
        setLiveGraphOverride(translateAnnotation(moveAnn.baseGraph, moveAnn.annId, dx, dy));
        if (!moveAnn.moved) setMoveAnn({ ...moveAnn, moved: true });
      }
      return;
    }

    if (rotateDrag) {
      const curAngle = Math.atan2(
        worldPt.y - rotateDrag.pivot.y,
        worldPt.x - rotateDrag.pivot.x
      );
      let deltaRad = curAngle - rotateDrag.startPointerAngle;
      while (deltaRad > Math.PI) deltaRad -= Math.PI * 2;
      while (deltaRad < -Math.PI) deltaRad += Math.PI * 2;

      if (e.shiftKey) {
        deltaRad = snapAngle(deltaRad, 15);
      } else {
        const deg = (deltaRad * 180) / Math.PI;
        for (const targetDeg of SOFT_SNAP_DEGREES) {
          if (Math.abs(deg - targetDeg) <= 2.5) {
            deltaRad = (targetDeg * Math.PI) / 180;
            break;
          }
        }
      }

      setLiveGraphOverride(
        rotateAtoms(rotateDrag.baseGraph, rotateDrag.rotatingAtomIds, deltaRad, rotateDrag.pivot)
      );
      setRotateDrag({ ...rotateDrag, currentDeltaRad: deltaRad, moved: true });
      return;
    }

    if (bondDrag) {
      const dragDist = dist(bondDrag.originPoint, worldPt);
      if (dragDist >= 10) {
        const exclude = bondDrag.originAtomId ? new Set([bondDrag.originAtomId]) : undefined;
        const snapAtom = findNearestAtom(worldPt, displayGraph.atoms, SNAP_MERGE_RADIUS + 4, exclude);
        if (snapAtom) {
          setBondDrag({
            ...bondDrag,
            hasDragged: true,
            currentTarget: { x: snapAtom.x, y: snapAtom.y },
            snapTargetAtomId: snapAtom.id,
          });
        } else {
          const { order } = getBondParams(activeTool);
          const rawAngle = Math.atan2(
            worldPt.y - bondDrag.originPoint.y,
            worldPt.x - bondDrag.originPoint.x
          );
          let angle = e.shiftKey ? rawAngle : snapAngle(rawAngle, 15);

          if (!e.shiftKey && bondDrag.originAtomId) {
            const linAngle = getLinearExtensionAngle(bondDrag.originAtomId, displayGraph, order);
            if (linAngle !== null) {
              const normRaw = normalizeAngle(rawAngle);
              let diff = Math.abs(normRaw - linAngle);
              if (diff > Math.PI) diff = Math.PI * 2 - diff;
              if (diff <= (18 * Math.PI) / 180) {
                angle = linAngle;
              }
            }
          }

          const len = e.altKey ? dragDist : BOND_LENGTH;
          setBondDrag({
            ...bondDrag,
            hasDragged: true,
            currentTarget: {
              x: bondDrag.originPoint.x + Math.cos(angle) * len,
              y: bondDrag.originPoint.y + Math.sin(angle) * len,
            },
            snapTargetAtomId: undefined,
          });
        }
      }
      return;
    }

    if (chainDrag) {
      const pts = computeChainPoints(chainDrag.startPoint, worldPt);
      setChainDrag({ ...chainDrag, points: pts });
      return;
    }

    if (moveDrag) {
      const dx = worldPt.x - moveDrag.startWorld.x;
      const dy = worldPt.y - moveDrag.startWorld.y;
      if (Math.hypot(dx, dy) > 2 || moveDrag.moved) {
        setLiveGraphOverride(translateAtoms(moveDrag.baseGraph, moveDrag.movingAtomIds, dx, dy));
        if (!moveDrag.moved) {
          setMoveDrag({ ...moveDrag, moved: true });
        }
      }
      return;
    }

    if (marquee) {
      setMarquee({ ...marquee, current: worldPt });
      return;
    }

    if (lasso) {
      const last = lasso.points[lasso.points.length - 1];
      if (!last || dist(last, worldPt) >= 4) {
        setLasso({ ...lasso, points: [...lasso.points, worldPt] });
      }
      return;
    }

    updateHoverTargets(worldPt);
  };

  const handlePointerUp = () => {
    if (panDrag) {
      setPanDrag(null);
      return;
    }

    const activeErase = eraseDragRef.current;
    if (activeErase) {
      eraseDragRef.current = null;
      setEraseTrail(null);
      setLiveGraphOverride(null);
      if (activeErase.changed) {
        onCommitGraph(activeErase.workingGraph);
      }
      return;
    }

    if (ringDrag) {
      onCommitGraph(applyRingPreview(displayGraph, ringDrag.currentPreview));
      setRingDrag(null);
      return;
    }

    if (curveDrag) {
      if (curveDrag.moved && liveGraphOverride) {
        onCommitGraph(liveGraphOverride);
      }
      setLiveGraphOverride(null);
      setCurveDrag(null);
      return;
    }

    if (arrowDrag) {
      const end = arrowDrag.hasDragged
        ? arrowDrag.end
        : { x: arrowDrag.start.x + 76, y: arrowDrag.start.y };
      onCommitGraph(
        addAnnotation(displayGraph, {
          id: nextId('n'),
          type: 'arrow',
          x1: arrowDrag.start.x,
          y1: arrowDrag.start.y,
          x2: end.x,
          y2: end.y,
          style: selectedArrowStyle,
        })
      );
      setArrowDrag(null);
      return;
    }

    if (moveAnn) {
      if (moveAnn.moved && liveGraphOverride) {
        onCommitGraph(liveGraphOverride);
      }
      setLiveGraphOverride(null);
      setMoveAnn(null);
      return;
    }

    if (rotateDrag) {
      if (rotateDrag.moved && liveGraphOverride) {
        onCommitGraph(liveGraphOverride);
      }
      setLiveGraphOverride(null);
      setRotateDrag(null);
      return;
    }

    if (bondDrag) {
      const { order, stereo } = getBondParams(activeTool);
      if (bondDrag.hasDragged) {
        const next = addOrUpdateBond(
          displayGraph,
          { atomId: bondDrag.originAtomId, point: bondDrag.originPoint },
          { atomId: bondDrag.snapTargetAtomId, point: bondDrag.currentTarget },
          order,
          stereo
        );
        onCommitGraph(next);
      } else if (bondDrag.clickedBondId) {
        const mode =
          activeTool === 'bond-single'
            ? 'cycle'
            : activeTool === 'bond-double'
            ? 'double'
            : activeTool === 'bond-triple'
            ? 'triple'
            : activeTool === 'bond-wedge'
            ? 'wedge'
            : 'dash';
        onCommitGraph(cycleOrSetBond(displayGraph, bondDrag.clickedBondId, mode));
      } else if (bondDrag.originAtomId) {
        const ang = computeOptimalSproutAngle(bondDrag.originAtomId, displayGraph, order);
        const target = {
          x: bondDrag.originPoint.x + Math.cos(ang) * BOND_LENGTH,
          y: bondDrag.originPoint.y + Math.sin(ang) * BOND_LENGTH,
        };
        const snap = findNearestAtom(
          target,
          displayGraph.atoms,
          SNAP_MERGE_RADIUS,
          new Set([bondDrag.originAtomId])
        );
        onCommitGraph(
          addOrUpdateBond(
            displayGraph,
            { atomId: bondDrag.originAtomId, point: bondDrag.originPoint },
            { atomId: snap?.id, point: snap ? { x: snap.x, y: snap.y } : target },
            order,
            stereo
          )
        );
      } else {
        const ang = -Math.PI / 6;
        const target = {
          x: bondDrag.originPoint.x + Math.cos(ang) * BOND_LENGTH,
          y: bondDrag.originPoint.y + Math.sin(ang) * BOND_LENGTH,
        };
        onCommitGraph(
          addOrUpdateBond(
            displayGraph,
            { point: bondDrag.originPoint },
            { point: target },
            order,
            stereo
          )
        );
      }
      setBondDrag(null);
      return;
    }

    if (chainDrag) {
      if (chainDrag.points.length >= 2) {
        onCommitGraph(applyChainPoints(displayGraph, chainDrag.points, chainDrag.startAtomId));
      }
      setChainDrag(null);
      return;
    }

    if (moveDrag) {
      if (moveDrag.moved && liveGraphOverride) {
        onCommitGraph(liveGraphOverride);
      }
      setLiveGraphOverride(null);
      setMoveDrag(null);
      return;
    }

    if (marquee) {
      const minX = Math.min(marquee.start.x, marquee.current.x);
      const maxX = Math.max(marquee.start.x, marquee.current.x);
      const minY = Math.min(marquee.start.y, marquee.current.y);
      const maxY = Math.max(marquee.start.y, marquee.current.y);
      if (maxX - minX > 4 || maxY - minY > 4) {
        const draggedAtoms = new Set<string>();
        for (const a of displayGraph.atoms) {
          if (a.x >= minX && a.x <= maxX && a.y >= minY && a.y <= maxY) {
            draggedAtoms.add(a.id);
          }
        }
        const { atoms, bonds } = mergeSelectionToggle(
          selectedAtomIds,
          draggedAtoms,
          marquee.shiftToggle,
          displayGraph
        );
        onSelectionChange(atoms, bonds);
      }
      setMarquee(null);
      return;
    }

    if (lasso) {
      if (lasso.points.length >= 3) {
        const draggedAtoms = new Set<string>();
        for (const a of displayGraph.atoms) {
          if (isPointInPolygon(a, lasso.points)) {
            draggedAtoms.add(a.id);
          }
        }
        const { atoms, bonds } = mergeSelectionToggle(
          selectedAtomIds,
          draggedAtoms,
          lasso.shiftToggle,
          displayGraph
        );
        onSelectionChange(atoms, bonds);
      }
      setLasso(null);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const worldPt = clientToWorld(e.clientX, e.clientY);
    const hitAtom = findNearestAtom(worldPt, displayGraph.atoms, ATOM_HIT_RADIUS);
    if (hitAtom) {
      if (hitAtom.superatom && activeTool !== 'text') {
        onCommitGraph(expandSingleSuperatom(displayGraph, hitAtom.id));
        return;
      }
      const prefill = hitAtom.superatom
        ? FUNCTIONAL_GROUPS[hitAtom.superatom]?.id ?? hitAtom.superatom
        : hitAtom.element !== 'C' || hitAtom.showLabel
        ? hitAtom.element
        : '';
      setAnnEditor({
        mode: 'atom-formula',
        atomId: hitAtom.id,
        worldPos: { x: hitAtom.x, y: hitAtom.y },
        text: prefill,
        textBelow: '',
      });
      return;
    }
    const hitAnn = findNearestAnnotation(worldPt, displayGraph.annotations);
    if (hitAnn?.type === 'text') {
      setAnnEditor({
        mode: 'edit-text',
        annId: hitAnn.id,
        worldPos: { x: hitAnn.x, y: hitAnn.y },
        text: hitAnn.text,
        textBelow: '',
      });
    } else if (hitAnn?.type === 'arrow') {
      setAnnEditor({
        mode: 'edit-arrow',
        annId: hitAnn.id,
        worldPos: { x: (hitAnn.x1 + hitAnn.x2) / 2, y: (hitAnn.y1 + hitAnn.y2) / 2 },
        text: hitAnn.labelAbove ?? '',
        textBelow: hitAnn.labelBelow ?? '',
      });
    }
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    const nextZoom = Math.max(0.35, Math.min(3.5, viewport.zoom * factor));
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const worldX = (mx - viewport.panX) / viewport.zoom;
    const worldY = (my - viewport.panY) / viewport.zoom;
    onViewportChange({
      zoom: nextZoom,
      panX: mx - worldX * nextZoom,
      panY: my - worldY * nextZoom,
    });
  };

  const handleAnnEditorSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!annEditor) return;
    if (annEditor.mode === 'atom-formula' && annEditor.atomId) {
      const trimmed = annEditor.text.trim();
      if (!trimmed) {
        // Clearing text reverts atom back to skeletal Carbon
        onCommitGraph({
          ...displayGraph,
          atoms: displayGraph.atoms.map((a) =>
            a.id === annEditor.atomId
              ? { ...a, element: 'C', superatom: undefined, charge: 0, showLabel: false }
              : a
          ),
        });
        setAnnEditor(null);
        return;
      }
      const { graph: nextGraph, recognized } = applyAtomFormula(
        displayGraph,
        annEditor.atomId,
        trimmed
      );
      if (recognized) {
        onCommitGraph(nextGraph);
        setAnnEditor(null);
      } else {
        setAnnEditor({
          ...annEditor,
          error: t.editorFormulaError,
        });
      }
      return;
    }
    if (annEditor.mode === 'new-text') {
      const trimmed = annEditor.text.trim();
      if (trimmed) {
        onCommitGraph(
          addAnnotation(displayGraph, {
            id: nextId('n'),
            type: 'text',
            x: annEditor.worldPos.x,
            y: annEditor.worldPos.y,
            text: trimmed,
          })
        );
      }
    } else if (annEditor.mode === 'edit-text' && annEditor.annId) {
      const trimmed = annEditor.text.trim();
      if (!trimmed) {
        onCommitGraph(deleteAnnotation(displayGraph, annEditor.annId));
      } else {
        onCommitGraph(
          updateAnnotation(displayGraph, annEditor.annId, (a) =>
            a.type === 'text' ? { ...a, text: trimmed } : a
          )
        );
      }
    } else if (annEditor.mode === 'edit-arrow' && annEditor.annId) {
      onCommitGraph(
        updateAnnotation(displayGraph, annEditor.annId, (a) =>
          a.type === 'arrow'
            ? {
                ...a,
                labelAbove: annEditor.text.trim() || undefined,
                labelBelow: annEditor.textBelow.trim() || undefined,
              }
            : a
        )
      );
    }
    setAnnEditor(null);
  };

  const cursorClass =
    panDrag || spacePressed || rotateDrag || curveDrag
      ? 'cursor-grab'
      : moveDrag || ((activeTool === 'select' || activeTool === 'lasso') && isCursorInSelectionBox)
      ? 'cursor-move'
      : activeTool === 'erase'
      ? 'cursor-eraser'
      : activeTool === 'select'
      ? 'cursor-default'
      : activeTool === 'text'
      ? 'cursor-text'
      : 'cursor-crosshair';

  const rotateAngleDeg = rotateDrag ? Math.round((rotateDrag.currentDeltaRad * 180) / Math.PI) : 0;

  const asteriskAtomIds = useMemo(() => {
    const ids = new Set<string>();
    if (showChiralAsterisks) {
      for (const aid of stereoLabels.chiralAtomIds) ids.add(aid);
    }
    for (const a of displayGraph.atoms) {
      if (a.chiralMark) ids.add(a.id);
    }
    return ids;
  }, [showChiralAsterisks, stereoLabels.chiralAtomIds, displayGraph.atoms]);

  const renderAnnotation = (ann: CanvasAnnotation) => {
    const isHov = hoveredAnnId === ann.id;
    const hColor = activeTool === 'erase' ? '#ef4444' : '#2563eb';
    if (ann.type === 'plus') {
      const c = ann.color ?? '#0f172a';
      return (
        <g key={ann.id}>
          {isHov && <circle cx={ann.x} cy={ann.y} r={14} fill={hColor} opacity={0.16} />}
          <line x1={ann.x - 8} y1={ann.y} x2={ann.x + 8} y2={ann.y} stroke={c} strokeWidth={2.2} strokeLinecap="round" />
          <line x1={ann.x} y1={ann.y - 8} x2={ann.x} y2={ann.y + 8} stroke={c} strokeWidth={2.2} strokeLinecap="round" />
        </g>
      );
    }
    if (ann.type === 'text') {
      // Hide SVG text while the user is directly editing it in-place on the canvas
      if (annEditor?.mode === 'edit-text' && annEditor.annId === ann.id) {
        return null;
      }
      const { width: estW, height: estH, lines, lineHeight } = estimateMultilineTextBounds(ann.text);
      return (
        <g key={ann.id} data-text-ann={ann.id}>
          {isHov && (
            <rect
              x={ann.x - estW / 2 - 4}
              y={ann.y - 13}
              width={estW + 8}
              height={estH + 4}
              rx={6}
              fill={hColor}
              fillOpacity={0.14}
              stroke={hColor}
              strokeWidth={1}
            />
          )}
          <text
            x={ann.x}
            y={ann.y + 5}
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            fontSize="13.5"
            fontWeight="600"
            fill={ann.color ?? '#1e293b'}
            style={{ userSelect: 'none' }}
          >
            {lines.map((ln, idx) => (
              <tspan key={idx} x={ann.x} dy={idx === 0 ? 0 : lineHeight}>
                {ln || ' '}
              </tspan>
            ))}
          </text>
        </g>
      );
    }
    const c = ann.color ?? '#0f172a';
    const arrowStyle = ann.style ?? 'straight';
    const isCurved = arrowStyle === 'curved' || arrowStyle === 'curved-half';
    const isDraggingThisCurve = curveDrag?.annId === ann.id;
    const arrowData = computeArrowRenderData(
      ann.x1,
      ann.y1,
      ann.x2,
      ann.y2,
      arrowStyle,
      ann.curveOffset
    );
    const chordMidX = (ann.x1 + ann.x2) / 2;
    const chordMidY = (ann.y1 + ann.y2) / 2;
    return (
      <g key={ann.id} data-arrow-style={arrowStyle}>
        {(isHov || isDraggingThisCurve) && (
          <path
            d={arrowData.haloPath}
            fill="none"
            stroke={hColor}
            strokeWidth={12}
            strokeLinecap="round"
            opacity={0.16}
          />
        )}
        {isCurved && isDraggingThisCurve && (
          <line
            x1={chordMidX}
            y1={chordMidY}
            x2={arrowData.labelX}
            y2={arrowData.labelY}
            stroke="#2563eb"
            strokeWidth={1.2}
            strokeDasharray="3 3"
            opacity={0.7}
            style={{ pointerEvents: 'none' }}
          />
        )}
        <path
          d={arrowData.shaftPath}
          fill="none"
          stroke={c}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray={arrowData.dashArray}
        />
        <polygon points={arrowData.headPolygon} fill={c} />
        {isCurved && activeTool !== 'erase' && (
          <g
            className={`curve-bend-handle ${isDraggingThisCurve ? 'is-active' : ''}`}
            data-curve-handle={ann.id}
            transform={`translate(${arrowData.labelX}, ${arrowData.labelY})`}
            onPointerDown={(e) => handleCurveHandlePointerDown(ann, e)}
            style={{ cursor: isDraggingThisCurve ? 'grabbing' : 'grab' }}
          >
            <title>{t.curveHandleTooltip}</title>
            <circle cx={0} cy={0} r={11} fill="transparent" />
            <circle
              className="curve-handle-outer"
              cx={0}
              cy={0}
              r={isDraggingThisCurve ? 7 : 6}
              fill={isDraggingThisCurve ? '#2563eb' : '#ffffff'}
              stroke="#2563eb"
              strokeWidth={1.8}
            />
            <circle
              className="curve-handle-dot"
              cx={0}
              cy={0}
              r={2.1}
              fill={isDraggingThisCurve ? '#ffffff' : '#2563eb'}
              style={{ pointerEvents: 'none' }}
            />
          </g>
        )}
        {ann.labelAbove && (
          <text
            x={arrowData.labelX}
            y={arrowData.labelY - (isCurved ? 13 : 8)}
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            fontSize="11.5"
            fontWeight="600"
            fill="#334155"
            style={{ userSelect: 'none' }}
          >
            {ann.labelAbove}
          </text>
        )}
        {ann.labelBelow && (
          <text
            x={arrowData.labelX}
            y={arrowData.labelY + (isCurved ? 20 : 17)}
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            fontSize="11.5"
            fontWeight="600"
            fill="#334155"
            style={{ userSelect: 'none' }}
          >
            {ann.labelBelow}
          </text>
        )}
      </g>
    );
  };

  return (
    <div className="canvas-wrapper">
      <svg
        ref={svgRef}
        className={`sketch-svg ${cursorClass}`}
        onContextMenu={handleContextMenu}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          setCursorWorld(null);
          setHoveredAtomId(null);
          setHoveredBondId(null);
          setHoveredAnnId(null);
        }}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
      >
        <defs>
          <pattern
            id="chem-dot-grid"
            width={24 * viewport.zoom}
            height={24 * viewport.zoom}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${viewport.panX % (24 * viewport.zoom)}, ${viewport.panY % (24 * viewport.zoom)})`}
          >
            <circle cx={1} cy={1} r={1} fill="#cbd5e1" opacity={0.55} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#chem-dot-grid)" />

        <g transform={`translate(${viewport.panX}, ${viewport.panY}) scale(${viewport.zoom})`}>
          {/* 1. Render Bonds */}
          {displayGraph.bonds.map((bond) => {
            const a1 = atomMap.get(bond.from);
            const a2 = atomMap.get(bond.to);
            if (!a1 || !a2) return null;
            const l1 = atomLabels.get(a1.id)!;
            const l2 = atomLabels.get(a2.id)!;
            const prim = computeBondPrimitives(bond, a1, a2, l1, l2, ringCentroids, displayGraph);
            const isHovered = hoveredBondId === bond.id;
            const isSelected = selectedBondIds.has(bond.id);
            const highlightColor = activeTool === 'erase' ? '#ef4444' : '#3b82f6';
            const bondStroke = bond.color ?? '#0f172a';

            return (
              <g key={bond.id}>
                {(isHovered || isSelected) && (
                  <line
                    x1={a1.x}
                    y1={a1.y}
                    x2={a2.x}
                    y2={a2.y}
                    stroke={highlightColor}
                    strokeWidth={11}
                    strokeLinecap="round"
                    opacity={isSelected ? 0.24 : 0.16}
                  />
                )}
                {prim.wedgePolygon && (
                  <polygon points={prim.wedgePolygon} fill={bondStroke} />
                )}
                {prim.lines.map((ln, idx) => (
                  <line
                    key={idx}
                    x1={ln.x1}
                    y1={ln.y1}
                    x2={ln.x2}
                    y2={ln.y2}
                    stroke={bondStroke}
                    strokeWidth={ln.strokeWidth ?? 2}
                    strokeLinecap="round"
                  />
                ))}
              </g>
            );
          })}

          {/* 2. Render Atoms */}
          {displayGraph.atoms.map((atom) => {
            const lbl = atomLabels.get(atom.id)!;
            const deco = computeAtomSymbolDecorations(atom, lbl, displayGraph, useCpkColors);
            const isHovered = hoveredAtomId === atom.id;
            const isSelected = selectedAtomIds.has(atom.id);
            const hasWarning = warningAtomSet.has(atom.id);
            const haloColor = activeTool === 'erase' ? '#ef4444' : '#2563eb';
            const pillW = lbl.width + 6;
            const pillH = lbl.height + 4;
            const boxCx = atom.x + lbl.boxCenterOffsetX;

            return (
              <g key={atom.id}>
                {lbl.visible && (
                  <rect
                    x={boxCx - lbl.width / 2}
                    y={atom.y - lbl.height / 2}
                    width={lbl.width}
                    height={lbl.height}
                    rx={6}
                    fill="#ffffff"
                  />
                )}

                {hasWarning &&
                  (lbl.visible ? (
                    <rect
                      x={boxCx - pillW / 2}
                      y={atom.y - pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill="#fef2f2"
                      stroke="#ef4444"
                      strokeWidth={1.5}
                      strokeDasharray="3 2"
                    />
                  ) : (
                    <circle
                      cx={atom.x}
                      cy={atom.y}
                      r={11}
                      fill="#fef2f2"
                      stroke="#ef4444"
                      strokeWidth={1.5}
                      strokeDasharray="3 2"
                    />
                  ))}

                {(isHovered || isSelected) &&
                  (lbl.visible ? (
                    <rect
                      x={boxCx - pillW / 2}
                      y={atom.y - pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill={haloColor}
                      fillOpacity={isSelected ? 0.18 : 0.14}
                      stroke={haloColor}
                      strokeWidth={isSelected ? 1.4 : 0}
                    />
                  ) : (
                    <circle
                      cx={atom.x}
                      cy={atom.y}
                      r={isSelected ? 11 : 9.5}
                      fill={haloColor}
                      fillOpacity={isSelected ? 0.2 : 0.16}
                      stroke={haloColor}
                      strokeWidth={isSelected ? 1.4 : 0}
                    />
                  ))}

                {lbl.visible && (
                  <text
                    x={atom.x + lbl.textOffsetX}
                    y={atom.y + 5}
                    textAnchor={lbl.textAnchor}
                    fontFamily="Inter, system-ui, -apple-system, sans-serif"
                    fontSize="14.5"
                    fontWeight="650"
                    fill={lbl.color}
                    style={{ userSelect: 'none', pointerEvents: 'none' }}
                  >
                    {lbl.text}
                    {lbl.chargeText && (
                      <tspan dy="-6" fontSize="10" fontWeight="700">
                        {lbl.chargeText}
                      </tspan>
                    )}
                  </text>
                )}

                {deco.circledCharge && (
                  <g
                    data-circled-charge={atom.id}
                    style={{ userSelect: 'none', pointerEvents: 'none' }}
                  >
                    <circle
                      cx={deco.circledCharge.x}
                      cy={deco.circledCharge.y}
                      r={deco.circledCharge.r}
                      fill="#ffffff"
                      stroke={deco.circledCharge.color}
                      strokeWidth={1.25}
                    />
                    <text
                      x={deco.circledCharge.x}
                      y={deco.circledCharge.y + 3.3}
                      textAnchor="middle"
                      fontFamily="Inter, system-ui, sans-serif"
                      fontSize={deco.circledCharge.text.length > 1 ? '8.2' : '9.8'}
                      fontWeight="750"
                      fill={deco.circledCharge.color}
                    >
                      {deco.circledCharge.text}
                    </text>
                  </g>
                )}

                {deco.radicalDots.map((dot, idx) => (
                  <circle
                    key={`rad_${idx}`}
                    data-radical-dot={atom.id}
                    cx={dot.x}
                    cy={dot.y}
                    r={2.4}
                    fill={dot.color}
                    stroke="#ffffff"
                    strokeWidth={1}
                    style={{ pointerEvents: 'none' }}
                  />
                ))}
              </g>
            );
          })}

          {/* 3. Render IUPAC CIP Stereo Badges: (R)/(S), (E)/(Z), and Chiral Center Asterisks (*) */}
          {showStereoLabels && (
            <g style={{ pointerEvents: 'none', userSelect: 'none' }}>
              {Object.entries(stereoLabels.atomStereo).map(([aid, tag]) => {
                const a = atomMap.get(aid);
                if (!a) return null;
                const openAng = computeOptimalSproutAngle(aid, displayGraph);
                const hasAsterisk = asteriskAtomIds.has(aid);
                const distR = hasAsterisk ? 25 : 16;
                const sx = a.x + Math.cos(openAng) * distR;
                const sy = a.y + Math.sin(openAng) * distR + 3.5;
                return (
                  <text
                    key={`rs_${aid}`}
                    x={sx}
                    y={sy}
                    textAnchor="middle"
                    fontFamily="Inter, system-ui, sans-serif"
                    fontSize="10.5"
                    fontStyle="italic"
                    fontWeight="700"
                    fill="#4f46e5"
                    stroke="#ffffff"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    ({tag})
                  </text>
                );
              })}
              {Object.entries(stereoLabels.bondStereo).map(([bid, tag]) => {
                const b = displayGraph.bonds.find((x) => x.id === bid);
                if (!b) return null;
                const a1 = atomMap.get(b.from);
                const a2 = atomMap.get(b.to);
                if (!a1 || !a2) return null;
                return (
                  <text
                    key={`ez_${bid}`}
                    x={(a1.x + a2.x) / 2}
                    y={(a1.y + a2.y) / 2 - 9}
                    textAnchor="middle"
                    fontFamily="Inter, system-ui, sans-serif"
                    fontSize="10.5"
                    fontStyle="italic"
                    fontWeight="700"
                    fill="#0d9488"
                    stroke="#ffffff"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    ({tag})
                  </text>
                );
              })}
            </g>
          )}

          {asteriskAtomIds.size > 0 && (
            <g style={{ pointerEvents: 'none', userSelect: 'none' }}>
              {[...asteriskAtomIds].map((aid) => {
                const a = atomMap.get(aid);
                if (!a) return null;
                const openAng = computeOptimalSproutAngle(aid, displayGraph);
                const sx = a.x + Math.cos(openAng) * 12.5;
                const sy = a.y + Math.sin(openAng) * 12.5 + 5.5;
                return (
                  <text
                    key={`chiral_star_${aid}`}
                    data-chiral-asterisk={aid}
                    x={sx}
                    y={sy}
                    textAnchor="middle"
                    fontFamily="Inter, system-ui, sans-serif"
                    fontSize="16"
                    fontWeight="800"
                    fill={a.color ?? '#e11d48'}
                    stroke="#ffffff"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    *
                  </text>
                );
              })}
            </g>
          )}

          {/* 4. Render Reaction Arrows, Plus Signs, and Text Notes */}
          {annotations.map(renderAnnotation)}

          {/* Eraser Sweep Brush Trail */}
          {eraseTrail && eraseTrail.length >= 2 && (
            <polyline
              points={eraseTrail.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="#ef4444"
              strokeWidth={10}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.22}
              style={{ pointerEvents: 'none' }}
            />
          )}

          {/* Ghost Preview: Reaction / Mechanism Arrow Drag (all 6 styles) */}
          {arrowDrag && arrowDrag.hasDragged && (() => {
            const ghost = computeArrowRenderData(
              arrowDrag.start.x,
              arrowDrag.start.y,
              arrowDrag.end.x,
              arrowDrag.end.y,
              selectedArrowStyle
            );
            return (
              <g opacity={0.8} style={{ pointerEvents: 'none' }}>
                <path
                  d={ghost.shaftPath}
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeDasharray={ghost.dashArray ?? '5 3'}
                />
                <polygon points={ghost.headPolygon} fill="#2563eb" />
              </g>
            );
          })()}

          {/* 5. Selection Bounding Box (entire region draggable!) & Direct Rotate Handle */}
          {selectionBox && !marquee && !lasso && (
            <g>
              <rect
                className="selection-box-rect"
                x={selectionBox.x}
                y={selectionBox.y}
                width={selectionBox.width}
                height={selectionBox.height}
                rx={6}
                fill="rgba(37, 99, 235, 0.045)"
                stroke="#2563eb"
                strokeWidth={1.2}
                strokeDasharray="4 3"
                opacity={0.85}
                style={{ pointerEvents: 'none' }}
              />
              <line
                x1={selectionBox.handleX}
                y1={selectionBox.y}
                x2={selectionBox.handleX}
                y2={selectionBox.handleY + 9}
                stroke="#2563eb"
                strokeWidth={1.4}
                opacity={0.75}
                style={{ pointerEvents: 'none' }}
              />
              <g
                className="rotate-handle"
                transform={`translate(${selectionBox.handleX}, ${selectionBox.handleY})`}
                onPointerDown={handleRotateHandlePointerDown}
                style={{ cursor: 'grab' }}
              >
                <title>{t.rotateHandleTooltip}</title>
                <circle cx={0} cy={0} r={10} fill="#2563eb" stroke="#ffffff" strokeWidth={2} />
                <path
                  d="M -3.5 -1 A 4 4 0 1 1 2.2 3.4 M 2.5 -3.6 L 3.8 -0.8 L 0.9 -0.6"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ pointerEvents: 'none' }}
                />
              </g>
              {rotateDrag && (
                <g style={{ pointerEvents: 'none' }}>
                  <circle
                    cx={rotateDrag.pivot.x}
                    cy={rotateDrag.pivot.y}
                    r={3.5}
                    fill="#2563eb"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  <g transform={`translate(${selectionBox.handleX + 26}, ${selectionBox.handleY})`}>
                    <rect x={-18} y={-10} width={38} height={20} rx={10} fill="#0f172a" />
                    <text
                      x={1}
                      y={3.5}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="700"
                      fill="#ffffff"
                    >
                      {rotateAngleDeg > 0 ? `+${rotateAngleDeg}°` : `${rotateAngleDeg}°`}
                    </text>
                  </g>
                </g>
              )}
            </g>
          )}

          {/* 6. Ghost Preview: Bond Drag */}
          {bondDrag && bondDrag.hasDragged && (
            <g opacity={0.8} style={{ pointerEvents: 'none' }}>
              <line
                x1={bondDrag.originPoint.x}
                y1={bondDrag.originPoint.y}
                x2={bondDrag.currentTarget.x}
                y2={bondDrag.currentTarget.y}
                stroke="#2563eb"
                strokeWidth={2.2}
                strokeDasharray="5 3"
                strokeLinecap="round"
              />
              <circle
                cx={bondDrag.currentTarget.x}
                cy={bondDrag.currentTarget.y}
                r={bondDrag.snapTargetAtomId ? 10 : 4}
                fill={bondDrag.snapTargetAtomId ? 'rgba(37,99,235,0.22)' : '#2563eb'}
                stroke="#2563eb"
                strokeWidth={1.6}
              />
            </g>
          )}

          {/* 7. Ghost Preview: Zig-zag Carbon Chain */}
          {chainDrag && chainDrag.points.length >= 2 && (
            <g opacity={0.85} style={{ pointerEvents: 'none' }}>
              <polyline
                points={chainDrag.points.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke="#2563eb"
                strokeWidth={2.2}
                strokeDasharray="5 3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {(() => {
                const tip = chainDrag.points[chainDrag.points.length - 1];
                return (
                  <g transform={`translate(${tip.x + 12}, ${tip.y - 12})`}>
                    <rect x={-14} y={-10} width={28} height={18} rx={9} fill="#2563eb" />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="700"
                      fill="#ffffff"
                    >
                      C{chainDrag.points.length}
                    </text>
                  </g>
                );
              })()}
            </g>
          )}

          {/* 8. Ghost Preview: Cyclic Ring / Scaffold Template (hover OR active click-drag rotate!) */}
          {activeRingPreview && (
            <g opacity={ringDrag ? 0.88 : 0.6} style={{ pointerEvents: 'none' }}>
              {activeRingPreview.edges.map((e, idx) => {
                const p1 = activeRingPreview.vertices[e.from];
                const p2 = activeRingPreview.vertices[e.to];
                const dx = p2.x - p1.x;
                const dy = p2.y - p1.y;
                const len = Math.hypot(dx, dy) || 1;
                const nx = -dy / len;
                const ny = dx / len;
                return (
                  <g key={idx}>
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke="#2563eb"
                      strokeWidth={ringDrag ? 2.2 : 2}
                      strokeDasharray={ringDrag ? undefined : '4 3'}
                    />
                    {e.order === 2 && (
                      <line
                        x1={p1.x + nx * 4.5}
                        y1={p1.y + ny * 4.5}
                        x2={p2.x + nx * 4.5}
                        y2={p2.y + ny * 4.5}
                        stroke="#2563eb"
                        strokeWidth={1.6}
                        strokeDasharray={ringDrag ? undefined : '4 3'}
                      />
                    )}
                  </g>
                );
              })}
              {activeRingPreview.vertices.map((v, idx) =>
                v.mergedAtomId ? (
                  <circle
                    key={idx}
                    cx={v.x}
                    cy={v.y}
                    r={8}
                    fill="rgba(37,99,235,0.22)"
                    stroke="#2563eb"
                    strokeWidth={1.5}
                  />
                ) : v.element !== 'C' ? (
                  <text
                    key={idx}
                    x={v.x}
                    y={v.y + 4}
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="700"
                    fill="#2563eb"
                  >
                    {v.element}
                  </text>
                ) : null
              )}
              {ringDrag && ringDrag.hasDragged && (
                <g>
                  <circle
                    cx={ringDrag.anchor.point.x}
                    cy={ringDrag.anchor.point.y}
                    r={3.5}
                    fill="#2563eb"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  {ringDrag.anchor.mode !== 'bond' && (
                    <g transform={`translate(${ringDrag.anchor.point.x + 28}, ${ringDrag.anchor.point.y - 24})`}>
                      <rect x={-18} y={-10} width={38} height={20} rx={10} fill="#0f172a" />
                      <text
                        x={1}
                        y={3.5}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="700"
                        fill="#ffffff"
                      >
                        {ringDrag.angleDeg > 0 ? `+${ringDrag.angleDeg}°` : `${ringDrag.angleDeg}°`}
                      </text>
                    </g>
                  )}
                </g>
              )}
            </g>
          )}

          {/* 9. Rectangular Marquee Selection Box */}
          {marquee && (
            <rect
              x={Math.min(marquee.start.x, marquee.current.x)}
              y={Math.min(marquee.start.y, marquee.current.y)}
              width={Math.abs(marquee.current.x - marquee.start.x)}
              height={Math.abs(marquee.current.y - marquee.start.y)}
              fill="rgba(37, 99, 235, 0.08)"
              stroke="#2563eb"
              strokeWidth={1.2}
              strokeDasharray="4 3"
            />
          )}

          {/* 10. Freehand Lasso Selection Polygon */}
          {lasso && lasso.points.length >= 2 && (
            <polygon
              points={lasso.points.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="rgba(37, 99, 235, 0.09)"
              stroke="#2563eb"
              strokeWidth={1.4}
              strokeDasharray="4 3"
              strokeLinejoin="round"
            />
          )}
        </g>
      </svg>

      {/* Direct On-Canvas Multiline Text Editor (Enter = new line, Blur / Esc / Ctrl+Enter = commit) */}
      {annEditor && (annEditor.mode === 'new-text' || annEditor.mode === 'edit-text') && (() => {
        const bounds = estimateMultilineTextBounds(annEditor.text || ' ');
        const screenX = annEditor.worldPos.x * viewport.zoom + viewport.panX;
        const screenY = (annEditor.worldPos.y - 12) * viewport.zoom + viewport.panY;
        const boxW = Math.max(96, bounds.width * viewport.zoom + 28);
        const lineH = 19 * viewport.zoom;
        const boxH = Math.max(lineH + 8, bounds.lines.length * lineH + 10);
        return (
          <div
            className="canvas-direct-text-wrap"
            style={{
              left: `${screenX}px`,
              top: `${screenY}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <textarea
              ref={directTextareaRef}
              data-canvas-text-editor
              className="canvas-direct-textarea"
              style={{
                width: `${boxW}px`,
                height: `${boxH}px`,
                fontSize: `${13.5 * viewport.zoom}px`,
                lineHeight: `${lineH}px`,
              }}
              value={annEditor.text}
              placeholder={t.editorTextPlaceholder}
              rows={Math.max(1, bounds.lines.length)}
              autoFocus
              onChange={(e) =>
                setAnnEditor({ ...annEditor, text: e.target.value, error: undefined })
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
                  e.preventDefault();
                  commitDirectTextEditor(annEditor);
                }
              }}
              onBlur={() => {
                if (performance.now() - textEditorOpenedAtRef.current < 160) {
                  requestAnimationFrame(() => directTextareaRef.current?.focus());
                  return;
                }
                commitDirectTextEditor(annEditor);
              }}
            />
            <div className="canvas-direct-text-hint">{t.inlineTextHint}</div>
          </div>
        );
      })()}

      {/* Inline Popover Editor for Atom Formulas & Reaction Arrow Conditions */}
      {annEditor && (annEditor.mode === 'atom-formula' || annEditor.mode === 'edit-arrow') && (
        <form
          className="inline-ann-editor"
          style={{
            left: Math.max(16, Math.min(window.innerWidth - 320, annEditor.worldPos.x * viewport.zoom + viewport.panX)),
            top: Math.max(16, annEditor.worldPos.y * viewport.zoom + viewport.panY - 14),
          }}
          onSubmit={handleAnnEditorSubmit}
        >
          <div className="inline-ann-title">
            {annEditor.mode === 'atom-formula'
              ? t.editorAtomFormulaTitle
              : t.editorArrowTitle}
          </div>
          <input
            type="text"
            className="text-input"
            placeholder={
              annEditor.mode === 'atom-formula'
                ? t.editorAtomPlaceholder
                : t.editorArrowAbovePlaceholder
            }
            value={annEditor.text}
            onChange={(e) => setAnnEditor({ ...annEditor, text: e.target.value, error: undefined })}
            autoFocus
          />
          {annEditor.error && (
            <div style={{ fontSize: 10.5, color: '#dc2626', lineHeight: 1.35 }}>{annEditor.error}</div>
          )}
          {annEditor.mode === 'edit-arrow' && (
            <input
              type="text"
              className="text-input"
              placeholder={t.editorArrowBelowPlaceholder}
              value={annEditor.textBelow}
              onChange={(e) => setAnnEditor({ ...annEditor, textBelow: e.target.value })}
            />
          )}
          <div className="inline-ann-actions">
            {annEditor.mode === 'atom-formula' && annEditor.error && annEditor.text.trim() && (
              <button
                type="button"
                className="mini-btn"
                onClick={() => {
                  onCommitGraph(
                    addAnnotation(displayGraph, {
                      id: nextId('n'),
                      type: 'text',
                      x: annEditor.worldPos.x,
                      y: annEditor.worldPos.y - 18,
                      text: annEditor.text.trim(),
                    })
                  );
                  setAnnEditor(null);
                }}
              >
                {t.editorAddAsNote}
              </button>
            )}
            <button type="button" className="mini-btn" onClick={() => setAnnEditor(null)}>
              {t.cancel}
            </button>
            <button type="submit" className="mini-btn primary-mini">
              {t.apply}
            </button>
          </div>
        </form>
      )}

      {/* Empty canvas onboarding overlay */}
      {displayGraph.atoms.length === 0 && annotations.length === 0 && (
        <div className="empty-hint" style={{ pointerEvents: 'none' }}>
          <div className="empty-hint-title">{t.emptyHintTitle}</div>
          <div className="empty-hint-sub">{t.emptyHintSub}</div>
        </div>
      )}
    </div>
  );
};
