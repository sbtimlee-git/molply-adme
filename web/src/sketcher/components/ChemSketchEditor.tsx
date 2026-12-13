import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FlaskConical,
  FlipHorizontal2,
  FlipVertical2,
  Maximize2,
  Paintbrush,
  Palette,
  Redo2,
  RotateCcw,
  RotateCw,
  Send,
  Share2,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { detectEmbedConfig, setupEmbedBridge } from '../bridge/embedBridge';
import {
  cleanAllMoleculesIndividually,
  cleanSelected2DLayout,
  computeFullProperties,
  computeMultiMoleculeProperties,
  EXAMPLE_MOLECULES,
  importMolOrSdf,
  smilesToGraph,
} from '../core/chemEngine';
import { expandSuperatoms } from '../core/chemistry';
import {
  applySelectionColor,
  cloneSelection,
  flipAtoms,
  rotateAtoms,
} from '../core/graphOps';
import { I18N } from '../core/i18n';
import { fromCdxml, toMolfile, toSdf } from '../core/molfile';
import { exportToPngBlob } from '../core/svgExport';
import {
  ArrowStyle,
  Atom,
  Bond,
  ExportPayload,
  Language,
  MoleculeGraph,
  RingTemplateId,
  ToolType,
} from '../core/types';
import { ExportModal, ImportModal } from './ImportExportModals';
import { BondToolId, EditToolId, LeftPaletteFlyouts } from './LeftPaletteFlyouts';
import { PropertiesPanel } from './PropertiesPanel';
import { SketchCanvas, ViewportState } from './SketchCanvas';
import { SymbolToolId } from './ToolIcons';

export interface ChemSketchEditorProps {
  initialSmiles?: string;
  initialMolfile?: string;
  embedMode?: boolean;
  hostLabel?: string;
  atomHighlights?: Record<number, string>;
  onChange?: (payload: ExportPayload) => void;
  onExport?: (payload: ExportPayload) => void;
}

const EMPTY_GRAPH: MoleculeGraph = { atoms: [], bonds: [], annotations: [], name: 'Untitled' };
const MAX_HISTORY = 80;
const AUTOSAVE_KEY = 'chemsketch_autosave_v1';
const LANG_STORAGE_KEY = 'chemsketch_lang_v1';
const PALETTE_EXPANDED_KEY = 'chemsketch_palette_expanded_v1';

const PRESET_COLORS = [
  { hex: '#0f172a', nameKo: '검정', nameEn: 'Black' },
  { hex: '#dc2626', nameKo: '빨강', nameEn: 'Red' },
  { hex: '#2563eb', nameKo: '파랑', nameEn: 'Blue' },
  { hex: '#16a34a', nameKo: '초록', nameEn: 'Green' },
  { hex: '#9333ea', nameKo: '보라', nameEn: 'Purple' },
  { hex: '#ea580c', nameKo: '주황', nameEn: 'Orange' },
  { hex: '#0d9488', nameKo: '청록', nameEn: 'Teal' },
  { hex: '#db2777', nameKo: '분홍', nameEn: 'Pink' },
  { hex: '#ca8a04', nameKo: '황금', nameEn: 'Amber' },
  { hex: '#64748b', nameKo: '회색', nameEn: 'Slate' },
];

export const ChemSketchEditor: React.FC<ChemSketchEditorProps> = ({
  initialSmiles,
  initialMolfile,
  embedMode,
  hostLabel: hostLabelProp,
  atomHighlights: atomHighlightsProp,
  onChange,
  onExport,
}) => {
  const embedCfg = useMemo(() => detectEmbedConfig(), []);
  const isEmbedded = embedMode ?? embedCfg.isEmbedded;

  const [lang, setLang] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'ko';
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'en' ? 'en' : 'ko';
  });
  const t = I18N[lang];

  const [paletteExpanded, setPaletteExpanded] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(PALETTE_EXPANDED_KEY) === 'true';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(PALETTE_EXPANDED_KEY, String(paletteExpanded));
    } catch {
      // Ignore storage errors
    }
  }, [paletteExpanded]);

  const [history, setHistory] = useState<MoleculeGraph[]>([EMPTY_GRAPH]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const graph = history[historyIdx];

  const [activeTool, setActiveTool] = useState<ToolType>('bond-single');
  const [selectedEditTool, setSelectedEditTool] = useState<EditToolId>('select');
  const [selectedBondTool, setSelectedBondTool] = useState<BondToolId>('bond-single');
  const [selectedSymbolTool, setSelectedSymbolTool] = useState<SymbolToolId>('charge-plus');
  const [selectedArrowStyle, setSelectedArrowStyle] = useState<ArrowStyle>('straight');
  const [selectedElement, setSelectedElement] = useState<string>('O');
  const [selectedGroup, setSelectedGroup] = useState<string>('COOH');
  const [selectedRing, setSelectedRing] = useState<RingTemplateId>('benzene');
  const [useCpkColors, setUseCpkColors] = useState(true);
  const [showStereoLabels, setShowStereoLabels] = useState(true);
  const [showChiralAsterisks, setShowChiralAsterisks] = useState(false);
  const [viewport, setViewport] = useState<ViewportState>({ panX: 0, panY: 0, zoom: 1 });
  const [selectedAtomIds, setSelectedAtomIds] = useState<Set<string>>(new Set());
  const [selectedBondIds, setSelectedBondIds] = useState<Set<string>>(new Set());

  const [showImport, setShowImport] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showExamples, setShowExamples] = useState(false);
  const [showCopyMenu, setShowCopyMenu] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [activeSwatchColor, setActiveSwatchColor] = useState('#dc2626');
  const [toast, setToast] = useState<string | null>(null);
  const [hostLabel, setHostLabel] = useState<string | null>(hostLabelProp ?? null);

  const canvasAreaRef = useRef<HTMLDivElement | null>(null);
  const colorMenuRef = useRef<HTMLDivElement | null>(null);
  const bridgeRef = useRef<ReturnType<typeof setupEmbedBridge> | null>(null);
  const lastBridgeSigRef = useRef<string>('');
  const clipboardRef = useRef<{
    atoms: Atom[];
    bonds: Bond[];
    pasteCount: number;
    mode: 'mol' | 'image';
    molSignature: string;
    pngByteSize?: number;
    wroteSystemClipboard: boolean;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  // Close color popover on outside click
  useEffect(() => {
    if (!showColorMenu) return;
    const onDown = (e: PointerEvent) => {
      if (colorMenuRef.current && !colorMenuRef.current.contains(e.target as Node)) {
        setShowColorMenu(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [showColorMenu]);

  const handleSetTool = useCallback((tool: ToolType) => {
    setActiveTool(tool);
    if (tool === 'select' || tool === 'lasso' || tool === 'erase' || tool === 'text') {
      setSelectedEditTool(tool);
    } else if (
      tool === 'bond-single' ||
      tool === 'bond-double' ||
      tool === 'bond-triple' ||
      tool === 'chain' ||
      tool === 'bond-wedge' ||
      tool === 'bond-dash'
    ) {
      setSelectedBondTool(tool);
    } else if (
      tool === 'charge-plus' ||
      tool === 'charge-minus' ||
      tool === 'charge-circle-plus' ||
      tool === 'charge-circle-minus' ||
      tool === 'radical' ||
      tool === 'chiral-mark'
    ) {
      setSelectedSymbolTool(tool);
    }
  }, []);

  const getCanvasCenter = useCallback(() => {
    const rect = canvasAreaRef.current?.getBoundingClientRect();
    if (!rect) return { x: 420, y: 280 };
    return {
      x: (rect.width / 2 - viewport.panX) / viewport.zoom,
      y: (rect.height / 2 - viewport.panY) / viewport.zoom,
    };
  }, [viewport]);

  const commitGraph = useCallback(
    (next: MoleculeGraph) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const updated = [...sliced, next];
        if (updated.length > MAX_HISTORY) {
          updated.shift();
        }
        setHistoryIdx(updated.length - 1);
        return updated;
      });
    },
    [historyIdx]
  );

  const fitToView = useCallback((targetGraph: MoleculeGraph) => {
    const rect = canvasAreaRef.current?.getBoundingClientRect();
    if (!rect || targetGraph.atoms.length === 0) {
      setViewport({ panX: 0, panY: 0, zoom: 1 });
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const a of targetGraph.atoms) {
      minX = Math.min(minX, a.x);
      maxX = Math.max(maxX, a.x);
      minY = Math.min(minY, a.y);
      maxY = Math.max(maxY, a.y);
    }
    const molW = Math.max(80, maxX - minX + 120);
    const molH = Math.max(80, maxY - minY + 120);
    const zoom = Math.max(0.5, Math.min(1.5, Math.min(rect.width / molW, rect.height / molH)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setViewport({
      zoom,
      panX: rect.width / 2 - cx * zoom,
      panY: rect.height / 2 - cy * zoom,
    });
  }, []);

  const addGraphCenteredSelected = useCallback(
    (incoming: MoleculeGraph, toastMsg?: string) => {
      if (incoming.atoms.length === 0) return;
      const cx = incoming.atoms.reduce((s, a) => s + a.x, 0) / incoming.atoms.length;
      const cy = incoming.atoms.reduce((s, a) => s + a.y, 0) / incoming.atoms.length;
      const center = getCanvasCenter();
      const offset = { x: center.x - cx, y: center.y - cy };

      const { graph: nextGraph, pastedAtomIds, pastedBondIds } = cloneSelection(
        graph,
        incoming.atoms,
        incoming.bonds,
        offset
      );
      commitGraph(nextGraph);
      setSelectedAtomIds(pastedAtomIds);
      setSelectedBondIds(pastedBondIds);
      setActiveTool('select');
      showToast(toastMsg ?? t.toastAdded(incoming.name || 'Molecule'));
    },
    [graph, getCanvasCenter, commitGraph, showToast, t]
  );

  const loadSmiles = useCallback(
    (smi: string, name?: string) => {
      const loaded = smilesToGraph(smi, name, { x: 420, y: 280 });
      commitGraph(loaded);
      setTimeout(() => fitToView(loaded), 10);
      showToast(t.toastLoaded(loaded.name ?? 'Molecule'));
    },
    [commitGraph, fitToView, showToast, t]
  );

  const loadMolfile = useCallback(
    (molText: string) => {
      const loaded = importMolOrSdf(molText, { x: 420, y: 280 });
      commitGraph(loaded);
      setTimeout(() => fitToView(loaded), 10);
      showToast(t.toastLoadedMol);
    },
    [commitGraph, fitToView, showToast, t]
  );

  const loadJson = useCallback(
    (jsonText: string) => {
      const parsed = JSON.parse(jsonText) as MoleculeGraph;
      if (!Array.isArray(parsed.atoms) || !Array.isArray(parsed.bonds)) {
        throw new Error(lang === 'ko' ? '유효한 ChemSketch JSON 형식이 아닙니다.' : 'Invalid ChemSketch JSON format.');
      }
      commitGraph(parsed);
      setTimeout(() => fitToView(parsed), 10);
      showToast(t.toastLoadedJson);
    },
    [commitGraph, fitToView, showToast, lang, t]
  );

  // Initial structure loading (prop -> URL ?smiles= -> localStorage autosave)
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const urlName = params?.get('name') ?? undefined;
    const startSmiles = initialSmiles ?? embedCfg.initialSmiles;

    const applyDirectHighlights = (g: MoleculeGraph): MoleculeGraph => {
      if (!atomHighlightsProp || Object.keys(atomHighlightsProp).length === 0) return g;
      const coloredAtoms = g.atoms.map((a, idx) => (atomHighlightsProp[idx] ? { ...a, color: atomHighlightsProp[idx] } : a));
      const colorById = new Map<string, string>();
      coloredAtoms.forEach((a, idx) => {
        if (atomHighlightsProp[idx]) colorById.set(a.id, atomHighlightsProp[idx]);
      });
      const coloredBonds = g.bonds.map((b) => {
        const cf = colorById.get(b.from);
        const ct = colorById.get(b.to);
        return cf && ct && cf === ct ? { ...b, color: cf } : b;
      });
      return { ...g, atoms: coloredAtoms, bonds: coloredBonds };
    };

    try {
      if (initialMolfile) {
        const g = applyDirectHighlights(importMolOrSdf(initialMolfile, { x: 420, y: 280 }));
        setHistory([g]);
        setHistoryIdx(0);
        setTimeout(() => fitToView(g), 30);
        return;
      }
      if (startSmiles) {
        const g = applyDirectHighlights(smilesToGraph(startSmiles, urlName, { x: 420, y: 280 }));
        setHistory([g]);
        setHistoryIdx(0);
        setTimeout(() => fitToView(g), 30);
        return;
      }
      if (!isEmbedded && typeof window !== 'undefined') {
        const saved = window.localStorage.getItem(AUTOSAVE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as MoleculeGraph;
          if (Array.isArray(parsed.atoms) && Array.isArray(parsed.bonds)) {
            if (parsed.atoms.length > 0 || (parsed.annotations?.length ?? 0) > 0) {
              setHistory([parsed]);
              setHistoryIdx(0);
              setTimeout(() => fitToView(parsed), 30);
            }
          }
        }
      }
    } catch {
      // Ignore malformed URL or storage state
    }
  }, [initialSmiles, initialMolfile, embedCfg.initialSmiles, isEmbedded, fitToView]);

  // Debounced localStorage auto-save for standalone sessions
  useEffect(() => {
    if (isEmbedded || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(graph));
      } catch {
        // Ignore quota errors
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [graph, isEmbedded]);

  // Setup DockStudio / ADME Studio / Streamlit / iframe bridge
  useEffect(() => {
    const applyHighlights = (g: MoleculeGraph, hl?: Record<number, string>): MoleculeGraph => {
      if (!hl || Object.keys(hl).length === 0) return g;
      const coloredAtoms = g.atoms.map((a, idx) => (hl[idx] ? { ...a, color: hl[idx] } : a));
      const colorById = new Map<string, string>();
      coloredAtoms.forEach((a, idx) => {
        if (hl[idx]) colorById.set(a.id, hl[idx]);
      });
      const coloredBonds = g.bonds.map((b) => {
        const cf = colorById.get(b.from);
        const ct = colorById.get(b.to);
        if (cf && ct && cf === ct) return { ...b, color: cf };
        return b;
      });
      return { ...g, atoms: coloredAtoms, bonds: coloredBonds };
    };

    const bridge = setupEmbedBridge((req) => {
      try {
        if (req.hostLabel) {
          setHostLabel(req.hostLabel);
        }
        const sig = JSON.stringify({
          m: req.molfile ?? '',
          s: req.smiles ?? '',
          n: req.name ?? '',
          h: req.atomHighlights ?? null,
        });
        if (sig === lastBridgeSigRef.current) return;
        lastBridgeSigRef.current = sig;

        if (req.molfile) {
          const loaded = applyHighlights(importMolOrSdf(req.molfile, { x: 420, y: 280 }), req.atomHighlights);
          commitGraph(loaded);
          setTimeout(() => fitToView(loaded), 10);
        } else if (req.smiles) {
          const loaded = applyHighlights(smilesToGraph(req.smiles, req.name, { x: 420, y: 280 }), req.atomHighlights);
          commitGraph(loaded);
          setTimeout(() => fitToView(loaded), 10);
        }
      } catch {
        // Ignore invalid host message
      }
    });
    bridgeRef.current = bridge;
    return () => bridge.cleanup();
  }, [commitGraph, fitToView]);

  const moleculeComponents = useMemo(() => computeMultiMoleculeProperties(graph), [graph]);

  const properties = useMemo(() => {
    if (moleculeComponents.length === 1) {
      return moleculeComponents[0].properties;
    }
    const base = computeFullProperties(graph);
    if (moleculeComponents.length === 0) {
      return base;
    }
    const atomStereo: Record<string, 'R' | 'S'> = {};
    const bondStereo: Record<string, 'E' | 'Z'> = {};
    const chiralAtomIdSet = new Set<string>();
    for (const comp of moleculeComponents) {
      Object.assign(atomStereo, comp.properties.stereo.atomStereo);
      Object.assign(bondStereo, comp.properties.stereo.bondStereo);
      for (const cid of comp.properties.stereo.chiralAtomIds) {
        chiralAtomIdSet.add(cid);
      }
    }
    const joinedSmiles = moleculeComponents
      .map((c) => c.properties.smiles)
      .filter(Boolean)
      .join('.');
    return {
      ...base,
      smiles: joinedSmiles || base.smiles,
      valenceWarnings: moleculeComponents.flatMap((c) => c.properties.valenceWarnings),
      stereo: { atomStereo, bondStereo, chiralAtomIds: Array.from(chiralAtomIdSet) },
    };
  }, [graph, moleculeComponents]);

  const exportPayload: ExportPayload = useMemo(() => {
    const molfile = toMolfile(graph);
    const expanded = expandSuperatoms(graph);
    const selectedAtomIndices: number[] = [];
    if (selectedAtomIds.size > 0) {
      expanded.atoms.forEach((a, idx) => {
        if (selectedAtomIds.has(a.id)) {
          selectedAtomIndices.push(idx);
        }
      });
    }
    const sdf = toSdf(graph, {
      SMILES: properties.smiles,
      Formula: properties.formula,
      MW: properties.molecularWeight.toFixed(2),
      ExactMass: properties.exactMass.toFixed(4),
    });
    return {
      smiles: properties.smiles,
      molfile,
      sdf,
      formula: properties.formula,
      molecularWeight: properties.molecularWeight,
      exactMass: properties.exactMass,
      name: graph.name || 'Untitled',
      json: JSON.stringify(graph, null, 2),
      selectedAtomIndices,
    };
  }, [graph, properties, selectedAtomIds]);

  useEffect(() => {
    onChange?.(exportPayload);
    bridgeRef.current?.emitChange(exportPayload);
  }, [exportPayload, onChange]);

  const handleSendToHost = () => {
    onExport?.(exportPayload);
    bridgeRef.current?.emitExport(exportPayload);
    showToast(t.toastSentHost);
  };

  const handleShareLink = async () => {
    if (!properties.smiles || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('smiles', properties.smiles);
    if (graph.name && graph.name !== 'Untitled') {
      url.searchParams.set('name', graph.name);
    } else {
      url.searchParams.delete('name');
    }
    try {
      await navigator.clipboard.writeText(url.toString());
      showToast(t.toastShareCopied);
    } catch {
      showToast(t.toastShareFailed);
    }
  };

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;

  const undo = useCallback(() => {
    setHistoryIdx((idx) => Math.max(0, idx - 1));
  }, []);

  const redo = useCallback(() => {
    setHistoryIdx((idx) => Math.min(history.length - 1, idx + 1));
  }, [history.length]);

  const getCopySubGraph = useCallback((): { atoms: Atom[]; bonds: Bond[]; subGraph: MoleculeGraph } | null => {
    if (graph.atoms.length === 0) return null;
    const targetAtomSet =
      selectedAtomIds.size > 0 ? selectedAtomIds : new Set(graph.atoms.map((a) => a.id));
    const copiedAtoms = graph.atoms.filter((a) => targetAtomSet.has(a.id));
    if (copiedAtoms.length === 0) return null;
    const copiedBonds = graph.bonds.filter(
      (b) => targetAtomSet.has(b.from) && targetAtomSet.has(b.to)
    );
    return {
      atoms: copiedAtoms,
      bonds: copiedBonds,
      subGraph: { atoms: copiedAtoms, bonds: copiedBonds, name: graph.name },
    };
  }, [graph, selectedAtomIds]);

  const copyStructureAsImage = useCallback(() => {
    const target = getCopySubGraph();
    if (!target) return;
    const molfile = toMolfile(target.subGraph);
    const clipEntry: {
      atoms: Atom[];
      bonds: Bond[];
      pasteCount: number;
      mode: 'mol' | 'image';
      molSignature: string;
      pngByteSize?: number;
      wroteSystemClipboard: boolean;
    } = {
      atoms: target.atoms,
      bonds: target.bonds,
      pasteCount: 0,
      mode: 'image',
      molSignature: molfile,
      wroteSystemClipboard: false,
    };
    clipboardRef.current = clipEntry;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      const pngPromise = exportToPngBlob(target.subGraph, {
        useCpkColors,
        transparent: true,
        scale: 3,
        stereoLabels: properties.stereo,
        showStereoLabels,
        showChiralAsterisks,
      }).then((blob) => {
        clipEntry.pngByteSize = blob.size;
        return blob;
      });
      navigator.clipboard
        .write([new ClipboardItem({ 'image/png': pngPromise })])
        .then(() => {
          clipEntry.wroteSystemClipboard = true;
          showToast(t.toastPngCopied);
        })
        .catch(() => {
          showToast(t.toastPngFailed);
        });
    } else {
      showToast(t.toastPngUnsupported);
    }
  }, [getCopySubGraph, useCpkColors, showStereoLabels, showChiralAsterisks, properties.stereo, showToast, t]);

  const copyStructureAsMol = useCallback(() => {
    const target = getCopySubGraph();
    if (!target) return;
    const molfile = toMolfile(target.subGraph);
    const clipEntry = {
      atoms: target.atoms,
      bonds: target.bonds,
      pasteCount: 0,
      mode: 'mol' as const,
      molSignature: molfile,
      wroteSystemClipboard: false,
    };
    clipboardRef.current = clipEntry;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(molfile)
        .then(() => {
          clipEntry.wroteSystemClipboard = true;
        })
        .catch(() => {});
    }
    showToast(t.toastMolCopied(target.atoms.length));
  }, [getCopySubGraph, showToast, t]);

  // Global shortcuts: Undo/Redo, Copy/Paste (Ctrl+C / Ctrl+Shift+C / Ctrl+V), and Tool hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (graph.atoms.length === 0) return;
        e.preventDefault();
        if (e.shiftKey) {
          copyStructureAsImage();
        } else {
          copyStructureAsMol();
        }
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case 'v':
            handleSetTool('select');
            break;
          case 'q':
            handleSetTool('lasso');
            break;
          case 'e':
            handleSetTool('erase');
            break;
          case 't':
            handleSetTool('text');
            break;
          case '1':
            handleSetTool('bond-single');
            break;
          case '2':
            handleSetTool('bond-double');
            break;
          case '3':
            handleSetTool('bond-triple');
            break;
          case 'w':
            handleSetTool('bond-wedge');
            break;
          case 'd':
            handleSetTool('bond-dash');
            break;
          case 'k':
            handleSetTool('chain');
            break;
        }
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable)
      ) {
        return;
      }

      const cd = e.clipboardData;
      const plainText = cd?.getData('text/plain') ?? '';
      const trimmed = plainText.trim();
      const xmlText =
        cd?.getData('chemical/x-cdxml') ||
        cd?.getData('text/xml') ||
        cd?.getData('application/xml') ||
        '';
      const molMime = cd?.getData('chemical/x-mdl-molfile') || '';
      const files = Array.from(cd?.files ?? []);
      const types = Array.from(cd?.types ?? []);
      const clip = clipboardRef.current;

      const matchesOwnMol =
        Boolean(clip && clip.atoms.length > 0 && clip.mode === 'mol' && trimmed && trimmed === clip.molSignature.trim());
      const matchesOwnImage =
        Boolean(
          clip &&
            clip.atoms.length > 0 &&
            clip.mode === 'image' &&
            !trimmed &&
            !xmlText.trim() &&
            files.length === 1 &&
            clip.pngByteSize !== undefined &&
            files[0].size === clip.pngByteSize
        );
      const emptyClipboardLocalFallback =
        Boolean(
          clip &&
            clip.atoms.length > 0 &&
            !clip.wroteSystemClipboard &&
            !trimmed &&
            !xmlText.trim() &&
            files.length === 0 &&
            types.length === 0
        );

      if (clip && (matchesOwnMol || matchesOwnImage || emptyClipboardLocalFallback)) {
        e.preventDefault();
        clip.pasteCount += 1;
        const offset = { x: 30 * clip.pasteCount, y: 30 * clip.pasteCount };
        const { graph: nextGraph, pastedAtomIds, pastedBondIds } = cloneSelection(
          graph,
          clip.atoms,
          clip.bonds,
          offset
        );
        commitGraph(nextGraph);
        setSelectedAtomIds(pastedAtomIds);
        setSelectedBondIds(pastedBondIds);
        setActiveTool('select');
        showToast(t.toastPastedInternal);
        return;
      }

      const cdxmlCandidate = xmlText.includes('<CDXML') || xmlText.includes('<cdxml')
        ? xmlText
        : plainText.includes('<CDXML') || plainText.includes('<cdxml')
        ? plainText
        : '';
      if (cdxmlCandidate) {
        try {
          const parsed = fromCdxml(cdxmlCandidate, getCanvasCenter());
          if (parsed.atoms.length > 0) {
            e.preventDefault();
            addGraphCenteredSelected(parsed, t.toastPastedCdxml);
            return;
          }
        } catch {
          // Ignore malformed CDXML
        }
      }

      const molCandidate = molMime || plainText;
      if (
        molCandidate.includes('V2000') ||
        molCandidate.includes('V3000') ||
        molCandidate.includes('M  END')
      ) {
        try {
          const parsed = importMolOrSdf(molCandidate, getCanvasCenter());
          if (parsed.atoms.length > 0) {
            e.preventDefault();
            addGraphCenteredSelected(parsed, t.toastPastedMol);
            return;
          }
        } catch {
          // Ignore malformed MOL
        }
      }

      if (trimmed) {
        const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? '';
        const candidateSmiles = firstLine.split(/\s+/)[0] ?? '';
        if (candidateSmiles.length >= 2 && candidateSmiles.length <= 500 && !trimmed.includes('\n')) {
          try {
            const parsed = smilesToGraph(candidateSmiles, undefined, getCanvasCenter());
            if (parsed.atoms.length > 0) {
              e.preventDefault();
              addGraphCenteredSelected(parsed, t.toastPastedSmiles);
              return;
            }
          } catch {
            // Not a valid SMILES string
          }
        }
      }

      const hasExternalImageOrBinary =
        files.length > 0 ||
        types.some((tpe) => tpe.startsWith('image/') || tpe.toLowerCase().includes('cdx'));
      if (hasExternalImageOrBinary) {
        e.preventDefault();
        showToast(t.toastPastedCdxHint);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    undo,
    redo,
    graph,
    commitGraph,
    showToast,
    copyStructureAsImage,
    copyStructureAsMol,
    addGraphCenteredSelected,
    getCanvasCenter,
    handleSetTool,
    t,
  ]);

  useEffect(() => {
    const validAtoms = new Set(graph.atoms.map((a) => a.id));
    const validBonds = new Set(graph.bonds.map((b) => b.id));
    setSelectedAtomIds((prev) => {
      if (prev.size === 0) return prev;
      const filtered = new Set([...prev].filter((id) => validAtoms.has(id)));
      return filtered.size === prev.size ? prev : filtered;
    });
    setSelectedBondIds((prev) => {
      if (prev.size === 0) return prev;
      const filtered = new Set([...prev].filter((id) => validBonds.has(id)));
      return filtered.size === prev.size ? prev : filtered;
    });
  }, [graph]);

  const handleSelectionChange = useCallback((atoms: Set<string>, bonds: Set<string>) => {
    setSelectedAtomIds(atoms);
    setSelectedBondIds(bonds);
  }, []);

  const getTransformTargetIds = () =>
    selectedAtomIds.size >= 2 ? selectedAtomIds : new Set(graph.atoms.map((a) => a.id));

  const handleRotateDegrees = (deg: number) => {
    if (graph.atoms.length < 2) return;
    commitGraph(rotateAtoms(graph, getTransformTargetIds(), (deg * Math.PI) / 180));
  };

  const handleFlip = (axis: 'horizontal' | 'vertical') => {
    if (graph.atoms.length < 2) return;
    commitGraph(flipAtoms(graph, getTransformTargetIds(), axis));
  };

  const handleApplyColor = (color: string | undefined) => {
    if (selectedAtomIds.size === 0 && selectedBondIds.size === 0) return;
    if (color) setActiveSwatchColor(color);
    commitGraph(applySelectionColor(graph, selectedAtomIds, selectedBondIds, color));
    showToast(color ? t.toastColorApplied : t.toastColorReset);
    setShowColorMenu(false);
  };

  const handleClean2D = () => {
    if (graph.atoms.length === 0) return;
    try {
      const hasPartialSelection =
        selectedAtomIds.size >= 2 && selectedAtomIds.size < graph.atoms.length;
      if (hasPartialSelection) {
        const cleaned = cleanSelected2DLayout(graph, selectedAtomIds, getCanvasCenter());
        commitGraph(cleaned);
      } else {
        const cleaned = cleanAllMoleculesIndividually(graph, getCanvasCenter());
        commitGraph(cleaned);
        if (moleculeComponents.length <= 1) {
          setTimeout(() => fitToView(cleaned), 10);
        }
      }
      showToast(t.toastCleaned);
    } catch {
      showToast(t.toastCleanFailed);
    }
  };

  const handleExpandAllGroups = () => {
    const expanded = expandSuperatoms(graph);
    commitGraph(expanded);
    showToast(t.toastExpandedGroups);
  };

  const handleClear = () => {
    if (graph.atoms.length === 0 && (graph.annotations?.length ?? 0) === 0) return;
    commitGraph({ atoms: [], bonds: [], annotations: [], name: 'Untitled' });
    setSelectedAtomIds(new Set());
    setSelectedBondIds(new Set());
    setViewport({ panX: 0, panY: 0, zoom: 1 });
  };

  const hasSuperatoms = useMemo(() => graph.atoms.some((a) => Boolean(a.superatom)), [graph.atoms]);
  const hasRotatableSelection = selectedAtomIds.size >= 2;
  const hasColorableSelection = selectedAtomIds.size > 0 || selectedBondIds.size > 0;
  const hasAnyContent = graph.atoms.length > 0 || (graph.annotations?.length ?? 0) > 0;

  return (
    <div className={`chemsketch-root ${isEmbedded ? 'is-embedded' : ''}`}>
      {/* Top Action Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <div className="brand-icon">
              <FlaskConical size={16} />
            </div>
            <span className="brand-title">ChemSketch</span>
          </div>
          <input
            type="text"
            className="mol-name-input"
            value={graph.name ?? ''}
            placeholder={t.molNamePlaceholder}
            onChange={(e) => {
              const nextName = e.target.value;
              setHistory((prev) =>
                prev.map((g, i) => (i === historyIdx ? { ...g, name: nextName } : g))
              );
            }}
          />
        </div>

        <div className="topbar-center">
          <div className="btn-group">
            <button type="button" className="tool-chip" onClick={undo} disabled={!canUndo} title={t.undo}>
              <Undo2 size={15} />
            </button>
            <button type="button" className="tool-chip" onClick={redo} disabled={!canRedo} title={t.redo}>
              <Redo2 size={15} />
            </button>
          </div>

          <div className="btn-group" title={hasRotatableSelection ? t.rotateSelectionTitle : t.rotateAllTitle}>
            <button
              type="button"
              className={`tool-chip ${hasRotatableSelection ? 'active-soft' : ''}`}
              onClick={() => handleRotateDegrees(-30)}
              disabled={graph.atoms.length < 2}
              title={hasRotatableSelection ? t.rotateCcwSelection : t.rotateCcwAll}
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className={`tool-chip ${hasRotatableSelection ? 'active-soft' : ''}`}
              onClick={() => handleRotateDegrees(30)}
              disabled={graph.atoms.length < 2}
              title={hasRotatableSelection ? t.rotateCwSelection : t.rotateCwAll}
            >
              <RotateCw size={14} />
            </button>
            <button
              type="button"
              className={`tool-chip ${hasRotatableSelection ? 'active-soft' : ''}`}
              onClick={() => handleFlip('horizontal')}
              disabled={graph.atoms.length < 2}
              title={t.flipHorizontalTitle}
            >
              <FlipHorizontal2 size={14} />
            </button>
            <button
              type="button"
              className={`tool-chip ${hasRotatableSelection ? 'active-soft' : ''}`}
              onClick={() => handleFlip('vertical')}
              disabled={graph.atoms.length < 2}
              title={t.flipVerticalTitle}
            >
              <FlipVertical2 size={14} />
            </button>
          </div>

          <button
            type="button"
            className={`tool-chip ${hasRotatableSelection ? 'active-soft' : ''}`}
            onClick={handleClean2D}
            disabled={graph.atoms.length === 0}
            title={
              hasRotatableSelection
                ? t.clean2DSelectionTitle
                : moleculeComponents.length > 1
                ? t.clean2DMultiTitle
                : t.clean2DSingleTitle
            }
          >
            <Sparkles size={14} />
            <span>{t.clean2D}</span>
          </button>

          <div className="btn-group">
            <button
              type="button"
              className="tool-chip"
              onClick={() => setViewport((v) => ({ ...v, zoom: Math.max(0.35, v.zoom / 1.15) }))}
              title={t.zoomOut}
            >
              <ZoomOut size={14} />
            </button>
            <span className="zoom-label">{Math.round(viewport.zoom * 100)}%</span>
            <button
              type="button"
              className="tool-chip"
              onClick={() => setViewport((v) => ({ ...v, zoom: Math.min(3.5, v.zoom * 1.15) }))}
              title={t.zoomIn}
            >
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className="tool-chip"
              onClick={() => fitToView(graph)}
              title={t.fitToView}
            >
              <Maximize2 size={14} />
            </button>
          </div>

          <button
            type="button"
            className={`tool-chip ${useCpkColors ? 'active-soft' : ''}`}
            onClick={() => setUseCpkColors((v) => !v)}
            title={t.cpkToggleTitle}
          >
            <Palette size={14} />
            <span>{useCpkColors ? t.cpkMode : t.bwMode}</span>
          </button>

          {/* Selection Color Picker */}
          <div className="dropdown-wrap" ref={colorMenuRef}>
            <button
              type="button"
              data-color-picker-btn
              className={`tool-chip ${hasColorableSelection ? 'active-soft' : ''}`}
              onClick={() => setShowColorMenu((v) => !v)}
              disabled={!hasColorableSelection}
              title={hasColorableSelection ? t.colorTitle : t.colorTitleDisabled}
            >
              <Paintbrush size={13} />
              <span
                className="color-swatch-dot"
                style={{ backgroundColor: activeSwatchColor }}
              />
              <span>{t.colorBtn}</span>
            </button>
            {showColorMenu && hasColorableSelection && (
              <div className="dropdown-menu color-popover">
                <div className="color-popover-title">{t.colorPickerHeader}</div>
                <div className="color-swatch-grid">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      data-color-swatch={c.hex}
                      className={`color-swatch-btn ${activeSwatchColor === c.hex ? 'selected' : ''}`}
                      style={{ backgroundColor: c.hex }}
                      onClick={() => handleApplyColor(c.hex)}
                      title={lang === 'ko' ? c.nameKo : c.nameEn}
                    />
                  ))}
                </div>
                <div className="color-popover-footer">
                  <label className="color-custom-label">
                    <input
                      type="color"
                      value={activeSwatchColor}
                      onChange={(e) => handleApplyColor(e.target.value)}
                    />
                    <span>{t.colorCustomLabel}</span>
                  </label>
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => handleApplyColor(undefined)}
                  >
                    {t.colorReset}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="topbar-right">
          {/* KR / EN Language Toggle */}
          <button
            type="button"
            data-lang-toggle
            className="lang-toggle-btn"
            onClick={() => setLang((prev) => (prev === 'ko' ? 'en' : 'ko'))}
            title={t.langToggleTitle}
          >
            <span className={lang === 'ko' ? 'lang-active' : ''}>KR</span>
            <span className="lang-sep">/</span>
            <span className={lang === 'en' ? 'lang-active' : ''}>EN</span>
          </button>

          <div className="dropdown-wrap">
            <button
              type="button"
              className="tool-chip"
              onClick={() => setShowExamples((v) => !v)}
            >
              <span>{t.examples}</span>
            </button>
            {showExamples && (
              <div className="dropdown-menu" onMouseLeave={() => setShowExamples(false)}>
                {EXAMPLE_MOLECULES.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      loadSmiles(ex.smiles, ex.name);
                      setShowExamples(false);
                    }}
                  >
                    <div>
                      <strong>{ex.name}</strong>{' '}
                      {lang === 'ko' && <span className="muted">({ex.koName})</span>}
                    </div>
                    <span className="tag">{ex.category}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="dropdown-wrap">
            <button
              type="button"
              className="tool-chip"
              onClick={() => setShowCopyMenu((v) => !v)}
              disabled={graph.atoms.length === 0}
              title={t.copyTitle}
            >
              <Copy size={14} />
              <span>{t.copy}</span>
            </button>
            {showCopyMenu && (
              <div className="dropdown-menu" onMouseLeave={() => setShowCopyMenu(false)}>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    copyStructureAsImage();
                    setShowCopyMenu(false);
                  }}
                >
                  <div>
                    <strong>{t.copyPngTitle}</strong>
                    <div className="muted">{t.copyPngSub}</div>
                  </div>
                  <span className="tag">Ctrl+Shift+C</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    copyStructureAsMol();
                    setShowCopyMenu(false);
                  }}
                >
                  <div>
                    <strong>{t.copyMolTitle}</strong>
                    <div className="muted">{t.copyMolSub}</div>
                  </div>
                  <span className="tag">Ctrl+C</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    if (properties.smiles && navigator.clipboard?.writeText) {
                      navigator.clipboard.writeText(properties.smiles).catch(() => {});
                      showToast(t.toastSmilesCopied);
                    }
                    setShowCopyMenu(false);
                  }}
                >
                  <div>
                    <strong>{t.copySmilesTitle}</strong>
                    <div className="muted">{t.copySmilesSub}</div>
                  </div>
                  <span className="tag">Text</span>
                </button>
              </div>
            )}
          </div>

          <button type="button" className="tool-chip" onClick={() => setShowImport(true)} title={t.importTitle}>
            <Upload size={14} />
            <span>{t.importBtn}</span>
          </button>

          <button
            type="button"
            className="tool-chip"
            onClick={handleShareLink}
            disabled={!properties.smiles}
            title={t.shareTitle}
          >
            <Share2 size={14} />
          </button>

          <button type="button" className="tool-chip primary-chip" onClick={() => setShowExport(true)}>
            <Download size={14} />
            <span>{t.exportBtn}</span>
          </button>

          {isEmbedded && (
            <button
              type="button"
              className="tool-chip accent-chip"
              onClick={handleSendToHost}
              disabled={graph.atoms.length === 0}
              title={hostLabel || t.applyToHostTitle}
            >
              <Send size={14} />
              <span>
                {hostLabel || t.applyToHost}
                {selectedAtomIds.size > 0 ? ` (${selectedAtomIds.size})` : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            className="tool-chip danger-chip"
            onClick={handleClear}
            disabled={!hasAnyContent}
            title={t.clearCanvasTitle}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="workspace-body">
        {/* Left Vertical Tool Palette (Flyout Mode <-> Expanded Multi-Button Mode) */}
        <LeftPaletteFlyouts
          lang={lang}
          paletteExpanded={paletteExpanded}
          onTogglePaletteExpanded={() => setPaletteExpanded((v) => !v)}
          activeTool={activeTool}
          selectedEditTool={selectedEditTool}
          selectedBondTool={selectedBondTool}
          selectedSymbolTool={selectedSymbolTool}
          selectedArrowStyle={selectedArrowStyle}
          selectedElement={selectedElement}
          selectedGroup={selectedGroup}
          selectedRing={selectedRing}
          hasSuperatoms={hasSuperatoms}
          onSelectEditTool={(editTool) => handleSetTool(editTool)}
          onSelectBondTool={(bondTool) => handleSetTool(bondTool)}
          onSelectSymbolTool={(symTool) => handleSetTool(symTool)}
          onSelectArrowStyle={(style) => {
            setSelectedArrowStyle(style);
            setActiveTool('arrow');
          }}
          onSelectPlusTool={() => handleSetTool('plus')}
          onSelectElement={(el) => {
            setSelectedElement(el);
            setActiveTool('atom');
          }}
          onSelectGroup={(grpId) => {
            setSelectedGroup(grpId);
            setActiveTool('group');
          }}
          onSelectRing={(ringId) => {
            setSelectedRing(ringId);
            setActiveTool('ring');
          }}
          onSelectScaffold={(ringId) => {
            setSelectedRing(ringId);
            setActiveTool('ring');
          }}
          onExpandAllGroups={handleExpandAllGroups}
        />

        {/* Center Interactive Drawing Canvas */}
        <main className="canvas-area" ref={canvasAreaRef}>
          <SketchCanvas
            lang={lang}
            graph={graph}
            activeTool={activeTool}
            selectedElement={selectedElement}
            selectedGroup={selectedGroup}
            selectedRing={selectedRing}
            selectedArrowStyle={selectedArrowStyle}
            useCpkColors={useCpkColors}
            showStereoLabels={showStereoLabels}
            showChiralAsterisks={showChiralAsterisks}
            stereoLabels={properties.stereo}
            valenceWarnings={properties.valenceWarnings}
            viewport={viewport}
            selectedAtomIds={selectedAtomIds}
            selectedBondIds={selectedBondIds}
            onSelectionChange={handleSelectionChange}
            onViewportChange={setViewport}
            onToolChange={handleSetTool}
            onCommitGraph={commitGraph}
          />
          <div className="status-bar">
            <span>{t.toolHints[activeTool]}</span>
            <span className="status-right">{t.statusShortcutRight}</span>
          </div>
          {toast && <div className="toast-pill">{toast}</div>}
        </main>

        {/* Right Inspector: Per-Molecule Properties */}
        <PropertiesPanel
          lang={lang}
          components={moleculeComponents}
          showStereoLabels={showStereoLabels}
          onToggleStereoLabels={() => setShowStereoLabels((v) => !v)}
          showChiralAsterisks={showChiralAsterisks}
          onToggleChiralAsterisks={() => setShowChiralAsterisks((v) => !v)}
          onSelectComponent={(atomIds, bondIds) => {
            setSelectedAtomIds(new Set(atomIds));
            setSelectedBondIds(new Set(bondIds));
            handleSetTool('select');
          }}
        />
      </div>

      {showImport && (
        <ImportModal
          lang={lang}
          hasExistingWork={hasAnyContent}
          useCpkColors={useCpkColors}
          onClose={() => setShowImport(false)}
          onImportSmiles={loadSmiles}
          onImportMolfile={loadMolfile}
          onImportJson={loadJson}
          onAddGraph={(g) => addGraphCenteredSelected(g)}
        />
      )}

      {showExport && (
        <ExportModal
          lang={lang}
          graph={graph}
          payload={exportPayload}
          useCpkColors={useCpkColors}
          stereoLabels={properties.stereo}
          showStereoLabels={showStereoLabels}
          showChiralAsterisks={showChiralAsterisks}
          isEmbedded={isEmbedded}
          onSendToHost={handleSendToHost}
          onClose={() => setShowExport(false)}
        />
      )}
    </div>
  );
};
