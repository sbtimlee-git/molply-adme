import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileUp,
  Layers,
  Lock,
  Pencil,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  detectAutoModalityPreset,
  initOclResources,
  parseMoleculeText,
  predictADME,
  renderDiffSvg,
  renderLiabilitySvg,
  standardizeMolecule,
} from './adme/predictor';
import {
  buildCustomModificationCandidate,
  exportCandidatesToCsv,
  exportCandidatesToSdf,
  optimizeMoleculeWeb,
  rankAndFilterCandidates,
} from './adme/transforms';
import {
  ADMEReport,
  BOTTLENECK_LABELS,
  BottleneckKey,
  CandidateSortMode,
  MEDIUM_MOLECULE_PRESETS,
  ModalityStandardMode,
  ModificationCandidate,
  ModificationStrategyGroup,
  OptimizationResult,
  RegionSelectionMode,
  SMALL_MOLECULE_PRESETS,
  STRATEGY_GROUP_LABELS,
  TPP_LABELS,
  TPP_SHORT_LABELS,
  TargetProfilePreset,
  isBro5Preset,
} from './adme/types';
import { CustomModModal } from './components/CustomModModal';
import {
  DEFAULT_MOLPLY_URL,
  MolPlyEmbed,
  MolPlyEmbedHandle,
  MolPlyPayload,
} from './components/MolPlyEmbed';
import { MoleculeRegionSelector } from './components/MoleculeRegionSelector';
import { ParetoChart } from './components/ParetoChart';
import { RadarChart } from './components/RadarChart';

type Lang = 'ko' | 'en';
type TabId = 'input' | 'adme' | 'opt' | 'local';
type ExampleFilter = 'all' | 'small' | 'bro5';

interface ExamplePreset {
  name: string;
  titleKo: string;
  titleEn: string;
  smiles: string;
  group: 'small' | 'bro5';
  tag1Ko: string;
  tag1En: string;
  tag2: string;
  defaultTpp: TargetProfilePreset;
  defaultLock?: string;
}

const EXAMPLE_MOLECULES: ExamplePreset[] = [
  {
    name: 'Imatinib-like Lead',
    titleKo: 'Imatinib-like Lead',
    titleEn: 'Imatinib-like Lead',
    smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1',
    group: 'small',
    tag1Ko: '저분자 Ro5',
    tag1En: 'Small Ro5',
    tag2: 'hERG · CYP2D6',
    defaultTpp: 'oral',
  },
  {
    name: 'Lipophilic Lead',
    titleKo: 'Lipophilic Lead',
    titleEn: 'Lipophilic Lead',
    smiles: 'CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1',
    group: 'small',
    tag1Ko: '저분자 Ro5',
    tag1En: 'Small Ro5',
    tag2: 't-Bu · Cl',
    defaultTpp: 'oral',
    defaultLock: 'c1ccc(NC(=O)c2ccccc2)cc1',
  },
  {
    name: 'Metabolic-Labile Lead',
    titleKo: 'Metabolic-Labile Lead',
    titleEn: 'Metabolic-Labile Lead',
    smiles: 'COc1ccc(NC(=O)c2cccs2)c(OC)c1',
    group: 'small',
    tag1Ko: '저분자 Ro5',
    tag1En: 'Small Ro5',
    tag2: 'O-Me · Thiophene',
    defaultTpp: 'oral',
  },
  {
    name: 'Alert-Containing Lead',
    titleKo: 'Alert-Containing Lead',
    titleEn: 'Alert-Containing Lead',
    smiles: 'Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1',
    group: 'small',
    tag1Ko: '저분자 Ro5',
    tag1En: 'Small Ro5',
    tag2: 'PAINS · Nitro',
    defaultTpp: 'oral',
  },
  {
    name: '(S)-Ibuprofen',
    titleKo: '(S)-Ibuprofen',
    titleEn: '(S)-Ibuprofen',
    smiles: 'CC(C)Cc1ccc([C@H](C)C(=O)O)cc1',
    group: 'small',
    tag1Ko: 'CNS 저분자',
    tag1En: 'CNS Small',
    tag2: 'COOH · pH 7.4',
    defaultTpp: 'cns',
  },
  {
    name: 'Aspirin',
    titleKo: 'Aspirin',
    titleEn: 'Aspirin',
    smiles: 'CC(=O)Oc1ccccc1C(=O)O',
    group: 'small',
    tag1Ko: '저분자 Ro5',
    tag1En: 'Small Ro5',
    tag2: 'MW 180.2',
    defaultTpp: 'oral',
  },
  {
    name: 'PROTAC-PEG3 Lead',
    titleKo: 'PROTAC-PEG3 Lead',
    titleEn: 'PROTAC-PEG3 Lead',
    smiles: 'O=C1CCC(N2C(=O)c3ccc(NCCOCCOCCOCCNC(=O)c4ccc(Oc5ccc(C#N)c(Cl)c5)cc4)cc3C2=O)C(=O)N1',
    group: 'bro5',
    tag1Ko: 'PROTAC bRo5',
    tag1En: 'PROTAC bRo5',
    tag2: 'MW 704 · RotB 17',
    defaultTpp: 'protac',
  },
  {
    name: 'Cyclic Hexapeptide Lead',
    titleKo: 'Cyclic Hexapeptide',
    titleEn: 'Cyclic Hexapeptide',
    smiles: 'CC(C)C[C@@H]1NC(=O)[C@H](C)NC(=O)[C@H](Cc2ccccc2)N(C)C(=O)[C@@H]2CCCN2C(=O)[C@H](C(C)C)NC(=O)[C@H](Cc2ccc(O)cc2)NC1=O',
    group: 'bro5',
    tag1Ko: 'Cyclic Peptide',
    tag1En: 'Cyclic Peptide',
    tag2: '18-Ring · NH 4',
    defaultTpp: 'cyclic_peptide',
  },
  {
    name: 'Macrocycle bRo5 Lead',
    titleKo: 'Macrocycle bRo5 Lead',
    titleEn: 'Macrocycle bRo5 Lead',
    smiles: 'COc1ccc2c(c1)NC(=O)c1cc(OCc3ccccc3)ccc1OCCOCc1cnc(F)c(c1)NC2=O',
    group: 'bro5',
    tag1Ko: 'Macrocycle',
    tag1En: 'Macrocycle',
    tag2: '16-Ring · MW 547',
    defaultTpp: 'macrocycle',
  },
];

const TPP_LABELS_EN: Record<TargetProfilePreset, string> = {
  oral: 'Oral Small Molecule (Ro5)',
  cns: 'CNS / BBB-Penetrant',
  high_solubility: 'High-Solubility Lead',
  protac: 'PROTAC / Degrader (bRo5)',
  cyclic_peptide: 'Cyclic Peptide (bRo5)',
  macrocycle: 'Macrocycle (bRo5)',
};

const STRATEGY_LABELS_EN: Record<ModificationStrategyGroup, string> = {
  all: 'All Strategies',
  custom: 'Custom Drawn',
  polar: 'Polarity / LogS',
  metabolic: 'Metabolic Block',
  rigid_3d: 'Rigid / 3D Linker',
  heteroatom: 'Heteroatom / N-Scan',
  permeability: 'Permeability / Masking',
  simplify: 'Simplify / Alert Removal',
};

interface CustomAnalogDraft {
  id: string;
  smiles: string;
  name: string;
  rationale: string;
}

interface HistoryEntry {
  round: number;
  name: string;
  smiles: string;
  mpo: number;
  isBro5: boolean;
}

const MOLPLY_URL_STORAGE_KEY = 'molply_adme_molply_url';
const PPTX_DOWNLOAD_URL = 'https://sbtimlee-git.github.io/molply-adme/MolPly_ADME_Presentation.pptx';

function downloadTextFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const App: React.FC = () => {
  const isDevChannel =
    (typeof __APP_CHANNEL__ !== 'undefined' && __APP_CHANNEL__ === 'dev') ||
    (typeof window !== 'undefined' && window.location.pathname.includes('/dev'));

  const [lang, setLang] = useState<Lang>('ko');
  const isEn = lang === 'en';

  const [activeTab, setActiveTab] = useState<TabId>('input');
  const [modalityMode, setModalityMode] = useState<ModalityStandardMode>('auto');
  const [smallPreset, setSmallPreset] = useState<TargetProfilePreset>('oral');
  const [mediumPreset, setMediumPreset] = useState<TargetProfilePreset>('protac');
  const [ph, setPh] = useState<number>(7.4);

  // Sidebar folder & filter states (matching MolPly-LCMS)
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [examplesOpen, setExamplesOpen] = useState<boolean>(true);
  const [exampleFilter, setExampleFilter] = useState<ExampleFilter>('all');

  // Collapsible card states (matching MolPly-LCMS accordion UX)
  const [livePreviewOpen, setLivePreviewOpen] = useState<boolean>(true);
  const [bro5PanelOpen, setBro5PanelOpen] = useState<boolean>(true);
  const [issuesPanelOpen, setIssuesPanelOpen] = useState<boolean>(true);
  const [tablePanelOpen, setTablePanelOpen] = useState<boolean>(true);
  const [regionSelectorOpen, setRegionSelectorOpen] = useState<boolean>(true);
  const [advancedOptOpen, setAdvancedOptOpen] = useState<boolean>(false);

  // Checkerboard detail drawer & custom-drawn structural modification modal
  const [detailOpen, setDetailOpen] = useState<boolean>(false);
  const [customAnalogsByParent, setCustomAnalogsByParent] = useState<Record<string, CustomAnalogDraft[]>>({});
  const [customModalSeed, setCustomModalSeed] = useState<{ smiles: string; label?: string } | null>(null);
  const tileRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  // Header dropdowns & drag-drop + toast
  const [openMenu, setOpenMenu] = useState<'import' | 'export' | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuAreaRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const [molplyUrl, setMolplyUrl] = useState<string>(() => {
    try {
      const saved =
        window.localStorage.getItem(MOLPLY_URL_STORAGE_KEY) ||
        window.localStorage.getItem('adme_studio_molply_url');
      if (!saved || saved.includes('sbtimlee-git.github.io/chemsketch')) {
        return DEFAULT_MOLPLY_URL;
      }
      return saved;
    } catch {
      return DEFAULT_MOLPLY_URL;
    }
  });
  const molplyRef = useRef<MolPlyEmbedHandle | null>(null);
  const liveDebounceRef = useRef<number | null>(null);
  const prevTabRef = useRef<TabId>('input');

  const [selectedExampleName, setSelectedExampleName] = useState<string>(EXAMPLE_MOLECULES[0].name);
  const [currentSmiles, setCurrentSmiles] = useState<string>(EXAMPLE_MOLECULES[0].smiles);
  const currentSmilesRef = useRef<string>(EXAMPLE_MOLECULES[0].smiles);
  currentSmilesRef.current = currentSmiles;

  const [smilesDraft, setSmilesDraft] = useState<string>(EXAMPLE_MOLECULES[0].smiles);
  const [currentName, setCurrentName] = useState<string>(EXAMPLE_MOLECULES[0].name);

  // Interactive 2D Site / Region Selection state
  const [selectedAtomIndices, setSelectedAtomIndices] = useState<number[]>([]);
  const [selectionMode, setSelectionMode] = useState<RegionSelectionMode>('modify');
  const [showLiabilities, setShowLiabilities] = useState<boolean>(true);
  const [strategyFilter, setStrategyFilter] = useState<ModificationStrategyGroup>('all');
  const [sortMode, setSortMode] = useState<CandidateSortMode>('diverse');

  const [lockedSmarts, setLockedSmarts] = useState<string>('');
  const [includeMmp, setIncludeMmp] = useState<boolean>(true);
  const [selectedCats, setSelectedCats] = useState<BottleneckKey[]>([]);
  const [compareRank, setCompareRank] = useState<number>(1);
  const [copiedSmi, setCopiedSmi] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [oclReady, setOclReady] = useState<boolean>(false);

  const autoDetectedTpp: TargetProfilePreset = useMemo(
    () => detectAutoModalityPreset(currentSmiles, smallPreset),
    [currentSmiles, smallPreset]
  );

  const tpp: TargetProfilePreset = useMemo(() => {
    if (modalityMode === 'small') return smallPreset;
    if (modalityMode === 'medium') return mediumPreset;
    return autoDetectedTpp;
  }, [modalityMode, smallPreset, mediumPreset, autoDetectedTpp]);

  const handleSelectExplicitTpp = useCallback((next: TargetProfilePreset) => {
    if (isBro5Preset(next)) {
      setModalityMode('medium');
      setMediumPreset(next);
    } else {
      setModalityMode('small');
      setSmallPreset(next);
    }
    setSelectedCats([]);
  }, []);

  const handleSwitchModalityMode = useCallback(
    (nextMode: ModalityStandardMode) => {
      setModalityMode(nextMode);
      if (nextMode === 'medium' && isBro5Preset(autoDetectedTpp)) {
        setMediumPreset(autoDetectedTpp);
      }
      setSelectedCats([]);
    },
    [autoDetectedTpp]
  );

  const handleMolplyUrlChange = (url: string) => {
    setMolplyUrl(url);
    try {
      window.localStorage.setItem(MOLPLY_URL_STORAGE_KEY, url);
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    let active = true;
    initOclResources().then((ok) => {
      if (active && ok) setOclReady(true);
    });
    return () => {
      active = false;
      if (liveDebounceRef.current !== null) window.clearTimeout(liveDebounceRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Close header dropdowns on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuAreaRef.current && !menuAreaRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Whenever returning to Tab 1 (Sketcher), automatically fit & center the molecule on the visible MolPly canvas!
  useEffect(() => {
    if (activeTab === 'input' && prevTabRef.current !== 'input') {
      let timer: number | null = null;
      const raf = window.requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          molplyRef.current?.recenter();
        }, 35);
      });
      prevTabRef.current = activeTab;
      return () => {
        window.cancelAnimationFrame(raf);
        if (timer !== null) window.clearTimeout(timer);
      };
    }
    prevTabRef.current = activeTab;
  }, [activeTab]);

  const report: ADMEReport | null = useMemo(() => {
    void oclReady;
    try {
      setErrorMsg(null);
      return predictADME(currentSmiles, currentName, tpp, ph);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '유효하지 않은 분자 구조입니다.');
      return null;
    }
  }, [currentSmiles, currentName, tpp, ph, oclReady]);

  const effectiveCats: BottleneckKey[] = useMemo(() => {
    if (selectedCats.length > 0) return selectedCats;
    if (report && report.issues.length > 0) return report.issues.map((i) => i.bottleneckKey);
    if (isBro5Preset(tpp)) return ['flexibility', 'hbd_masking', 'solubility'];
    return ['lipophilicity', 'solubility', 'metabolism'];
  }, [selectedCats, report, tpp]);

  const optResult: OptimizationResult | null = useMemo(() => {
    if (!report) return null;
    try {
      return optimizeMoleculeWeb({
        parentSmiles: report.smiles,
        parentName: report.name,
        tpp,
        ph,
        targetCategories: effectiveCats,
        lockedSmarts: lockedSmarts.trim() || undefined,
        selectedAtomIndices,
        selectionMode,
        includeMmp,
        sortMode,
        topK: 20,
      });
    } catch {
      return null;
    }
  }, [report, tpp, ph, effectiveCats, lockedSmarts, selectedAtomIndices, selectionMode, includeMmp, sortMode]);

  const customCandidates: ModificationCandidate[] = useMemo(() => {
    if (!report) return [];
    const drafts = customAnalogsByParent[report.smiles] ?? [];
    const list: ModificationCandidate[] = [];
    for (const d of drafts) {
      try {
        list.push(
          buildCustomModificationCandidate({
            parent: report,
            smiles: d.smiles,
            name: d.name,
            rationale: d.rationale,
            tpp,
            ph,
            customId: d.id,
          })
        );
      } catch {
        // skip invalid draft
      }
    }
    return list;
  }, [report, customAnalogsByParent, tpp, ph]);

  const mergedAllCandidates = useMemo(() => {
    const autoList = optResult?.allCandidates ?? [];
    if (customCandidates.length === 0) return autoList;
    const customSmiles = new Set(customCandidates.map((c) => c.smiles));
    return [...customCandidates, ...autoList.filter((c) => !customSmiles.has(c.smiles))];
  }, [optResult, customCandidates]);

  const displayedCandidates = useMemo(() => {
    if (!optResult) return [];
    return rankAndFilterCandidates(mergedAllCandidates, strategyFilter, sortMode, 20);
  }, [optResult, mergedAllCandidates, strategyFilter, sortMode]);

  const displayedOptResult: OptimizationResult | null = useMemo(() => {
    if (!optResult) return null;
    return {
      ...optResult,
      candidates: displayedCandidates,
      allCandidates: mergedAllCandidates,
      totalGenerated: mergedAllCandidates.length,
    };
  }, [optResult, displayedCandidates, mergedAllCandidates]);

  const strategyCounts = useMemo(() => {
    const counts: Record<ModificationStrategyGroup, number> = {
      all: mergedAllCandidates.length,
      custom: 0,
      polar: 0,
      metabolic: 0,
      rigid_3d: 0,
      heteroatom: 0,
      permeability: 0,
      simplify: 0,
    };
    for (const c of mergedAllCandidates) {
      counts[c.strategyGroup] = (counts[c.strategyGroup] ?? 0) + 1;
    }
    return counts;
  }, [mergedAllCandidates]);

  const recordHistory = useCallback((smi: string, name: string, mpo: number, isBro5Val: boolean) => {
    setHistory((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].smiles === smi) return prev;
      return [...prev.slice(-11), { round: prev.length + 1, name, smiles: smi, mpo, isBro5: isBro5Val }];
    });
  }, []);

  const resolveTppForSmiles = useCallback(
    (smi: string, exampleHintTpp?: TargetProfilePreset): TargetProfilePreset => {
      const nextSmall =
        exampleHintTpp && !isBro5Preset(exampleHintTpp)
          ? exampleHintTpp
          : exampleHintTpp
          ? 'oral'
          : smallPreset;
      const nextMedium =
        exampleHintTpp && isBro5Preset(exampleHintTpp) ? exampleHintTpp : mediumPreset;
      if (modalityMode === 'small') return nextSmall;
      if (modalityMode === 'medium') return nextMedium;
      return detectAutoModalityPreset(smi, nextSmall);
    },
    [modalityMode, smallPreset, mediumPreset]
  );

  const applyMolecule = useCallback(
    (
      smi: string,
      name: string,
      pushToMolply = true,
      nextTab?: TabId,
      exampleName = '',
      exampleDefaultTpp?: TargetProfilePreset,
      notifyMsg?: string
    ) => {
      try {
        if (exampleDefaultTpp) {
          if (isBro5Preset(exampleDefaultTpp)) {
            setMediumPreset(exampleDefaultTpp);
            setSmallPreset('oral');
          } else {
            setSmallPreset(exampleDefaultTpp);
          }
        } else if (!exampleName && modalityMode === 'auto') {
          setSmallPreset('oral');
        }
        const effectiveForMol = resolveTppForSmiles(smi, exampleDefaultTpp);
        const rep = predictADME(smi, name, effectiveForMol, ph);
        currentSmilesRef.current = rep.smiles;
        setCurrentSmiles(rep.smiles);
        setSmilesDraft(rep.smiles);
        setCurrentName(name);
        setSelectedExampleName(exampleName);
        setSelectedCats([]);
        setSelectedAtomIndices([]);
        setStrategyFilter('all');
        setCompareRank(1);
        if (pushToMolply) {
          molplyRef.current?.loadMolecule(rep.smiles, name);
        }
        recordHistory(rep.smiles, name, rep.mpoScore, isBro5Preset(effectiveForMol));
        if (nextTab) setActiveTab(nextTab);
        if (notifyMsg) showToast(notifyMsg);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '유효하지 않은 SMILES입니다.';
        setErrorMsg(msg);
        showToast(msg, true);
      }
    },
    [modalityMode, resolveTppForSmiles, ph, recordHistory, showToast]
  );

  const handleSelectExample = useCallback(
    (ex: ExamplePreset) => {
      setLockedSmarts(ex.defaultLock ?? '');
      applyMolecule(
        ex.smiles,
        ex.name,
        true,
        undefined,
        ex.name,
        ex.defaultTpp,
        isEn ? `Loaded ${ex.name}` : `${ex.name} 예시 분자를 불러왔습니다.`
      );
    },
    [applyMolecule, isEn]
  );

  const handleMolplyLiveChange = useCallback(
    (payload: MolPlyPayload) => {
      const smi = payload.smiles?.trim();
      if (!smi) return;
      try {
        const { canonicalSmiles } = standardizeMolecule(smi);
        if (canonicalSmiles === currentSmilesRef.current) {
          return;
        }
      } catch {
        return;
      }

      setSmilesDraft(smi);
      if (liveDebounceRef.current !== null) {
        window.clearTimeout(liveDebounceRef.current);
      }
      liveDebounceRef.current = window.setTimeout(() => {
        try {
          if (modalityMode === 'auto') {
            setSmallPreset('oral');
          }
          const nextTpp =
            modalityMode === 'small'
              ? smallPreset
              : modalityMode === 'medium'
              ? mediumPreset
              : detectAutoModalityPreset(smi, 'oral');
          const rep = predictADME(smi, payload.name || 'MolPly Molecule', nextTpp, ph);
          if (rep.smiles !== currentSmilesRef.current) {
            currentSmilesRef.current = rep.smiles;
            setCurrentSmiles(rep.smiles);
            setSelectedExampleName('');
            setSelectedCats([]);
            setSelectedAtomIndices([]);
            setStrategyFilter('all');
            setCompareRank(1);
          }
          if (payload.name) setCurrentName(payload.name);
        } catch {
          // Ignore transient incomplete drawing states
        }
      }, 240);
    },
    [modalityMode, smallPreset, mediumPreset, ph]
  );

  const handleMolplyExport = useCallback(
    (payload: MolPlyPayload) => {
      if (!payload.smiles?.trim()) return;
      applyMolecule(
        payload.smiles.trim(),
        payload.name || 'MolPly Molecule',
        false,
        'adme',
        '',
        undefined,
        isEn ? 'Synced structure from MolPly' : 'MolPly 구조를 반영했습니다.'
      );
    },
    [applyMolecule, isEn]
  );

  const handleRunFromDraft = useCallback(() => {
    let shouldPush = true;
    try {
      const { canonicalSmiles } = standardizeMolecule(smilesDraft);
      if (canonicalSmiles === currentSmilesRef.current) {
        shouldPush = false;
      }
    } catch {
      shouldPush = true;
    }
    applyMolecule(smilesDraft, currentName || 'Custom Molecule', shouldPush, 'adme', selectedExampleName);
  }, [smilesDraft, currentName, selectedExampleName, applyMolecule]);

  const handleApplySmilesDraft = useCallback(() => {
    const trimmed = smilesDraft.trim();
    if (!trimmed) return;
    applyMolecule(
      trimmed,
      'Custom SMILES',
      true,
      undefined,
      '',
      undefined,
      isEn ? 'Loaded SMILES into MolPly' : '입력한 SMILES를 MolPly에 반영했습니다.'
    );
  }, [smilesDraft, applyMolecule, isEn]);

  const handleAddCustomAnalog = useCallback(
    (payload: { smiles: string; name: string; rationale: string }) => {
      if (!report) return;
      const parentKey = report.smiles;
      const id = `custom_${Date.now()}`;
      setCustomAnalogsByParent((prev) => {
        const cur = prev[parentKey] ?? [];
        const deduped = cur.filter((c) => c.smiles !== payload.smiles);
        return {
          ...prev,
          [parentKey]: [{ id, smiles: payload.smiles, name: payload.name, rationale: payload.rationale }, ...deduped],
        };
      });
      setCustomModalSeed(null);
      setStrategyFilter('all');
      setCompareRank(1);
      setDetailOpen(true);
      showToast(
        isEn
          ? `Added custom analog "${payload.name}"`
          : `직접 설계 후보 "${payload.name}"을(를) 추가했습니다.`
      );
    },
    [report, showToast, isEn]
  );

  const handleDeleteCustomAnalog = useCallback(
    (customId: string) => {
      if (!report) return;
      const parentKey = report.smiles;
      setCustomAnalogsByParent((prev) => ({
        ...prev,
        [parentKey]: (prev[parentKey] ?? []).filter((c) => c.id !== customId),
      }));
      setCompareRank(1);
      showToast(isEn ? 'Removed custom analog' : '직접 설계 후보를 삭제했습니다.');
    },
    [report, showToast, isEn]
  );

  const handleFileLoad = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const text = typeof reader.result === 'string' ? reader.result : '';
          const parsed = parseMoleculeText(text, file.name);
          applyMolecule(
            parsed.smiles,
            parsed.name,
            true,
            undefined,
            '',
            undefined,
            isEn ? `Imported ${parsed.name}` : `${parsed.name} 파일을 불러왔습니다.`
          );
        } catch (err) {
          showToast(err instanceof Error ? err.message : '파일을 읽을 수 없습니다.', true);
        }
      };
      reader.readAsText(file);
    },
    [applyMolecule, showToast, isEn]
  );

  const handlePasteClipboardSmiles = useCallback(async () => {
    setOpenMenu(null);
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showToast(isEn ? 'Clipboard is empty.' : '클립보드가 비어 있습니다.', true);
        return;
      }
      const parsed = parseMoleculeText(text, 'Clipboard Molecule');
      applyMolecule(
        parsed.smiles,
        parsed.name,
        true,
        undefined,
        '',
        undefined,
        isEn ? 'Loaded structure from clipboard' : '클립보드에서 구조를 불러왔습니다.'
      );
    } catch {
      showToast(isEn ? 'Unable to read clipboard.' : '클립보드 내용을 읽을 수 없습니다.', true);
    }
  }, [applyMolecule, showToast, isEn]);

  const handleSelectRegion = useCallback((atoms: number[]) => {
    setSelectedAtomIndices(atoms);
    setStrategyFilter('all');
    setCompareRank(1);
    if (atoms.length > 0) setSortMode('diverse');
  }, []);

  const handleJumpToRegionOpt = useCallback((atoms: number[]) => {
    setSelectionMode('modify');
    setSelectedAtomIndices(atoms);
    setStrategyFilter('all');
    setSortMode('diverse');
    setCompareRank(1);
    setActiveTab('opt');
  }, []);

  const handleToggleCat = (cat: BottleneckKey) => {
    setSelectedCats((prev) => {
      const base = prev.length > 0 ? prev : effectiveCats;
      return base.includes(cat) ? base.filter((c) => c !== cat) : [...base, cat];
    });
  };

  const handleCopy = async (text: string, label?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSmi(text);
      setTimeout(() => setCopiedSmi((cur) => (cur === text ? null : cur)), 1400);
      showToast(label || (isEn ? 'Copied to clipboard' : '클립보드에 복사되었습니다.'));
    } catch {
      showToast(isEn ? 'Copy failed' : '복사에 실패했습니다.', true);
    }
  };

  const handleExportCsv = () => {
    setOpenMenu(null);
    if (!displayedOptResult) return;
    downloadTextFile(exportCandidatesToCsv(displayedOptResult), 'molply_adme_candidates.csv', 'text/csv;charset=utf-8');
    showToast(isEn ? 'Exported molply_adme_candidates.csv' : 'molply_adme_candidates.csv 내보내기 완료');
  };

  const handleExportSdf = () => {
    setOpenMenu(null);
    if (!displayedOptResult) return;
    downloadTextFile(exportCandidatesToSdf(displayedOptResult), 'molply_adme_candidates.sdf', 'chemical/x-mdl-sdfile');
    showToast(isEn ? 'Exported DockStudio-ready SDF' : 'DockStudio 호환 SDF 내보내기 완료');
  };

  const comparedCand = useMemo(() => {
    if (displayedCandidates.length === 0) return null;
    return displayedCandidates.find((c) => c.rank === compareRank) ?? displayedCandidates[0];
  }, [displayedCandidates, compareRank]);

  const bro5Mode = isBro5Preset(tpp);
  const autoIsBro5 = isBro5Preset(autoDetectedTpp);

  const filteredExamples = useMemo(() => {
    if (exampleFilter === 'all') return EXAMPLE_MOLECULES;
    return EXAMPLE_MOLECULES.filter((e) => e.group === exampleFilter);
  }, [exampleFilter]);

  const tppLabel = (k: TargetProfilePreset) => (isEn ? TPP_LABELS_EN[k] : TPP_LABELS[k]);
  const strategyLabel = (g: ModificationStrategyGroup) => (isEn ? STRATEGY_LABELS_EN[g] : STRATEGY_GROUP_LABELS[g]);
  const mpoColor = (score: number) => (score >= 75 ? '#059669' : score >= 58 ? '#d97706' : '#e11d48');

  return (
    <div
      className="mp-page"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFile) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const f = e.dataTransfer.files?.[0];
        if (f) handleFileLoad(f);
      }}
    >
      {/* Hidden File Input for MOL/SDF/SMI Import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".mol,.sdf,.smi,.smiles,.txt"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileLoad(f);
          e.target.value = '';
        }}
      />

      {/* =================================================================== */}
      {/* TOP STICKY HEADER — Exact MolPly-LCMS 3-column minimal white bar    */}
      {/* =================================================================== */}
      <header className="mp-header">
        <div className="mp-brand">
          <div className="mp-brand-icon" aria-hidden="true">
            AD
          </div>
          <h1 className="mp-brand-title">MolPly-ADME</h1>
          {isDevChannel && (
            <span className="mp-dev-badge" title="Development preview channel (/dev/)">
              DEV
            </span>
          )}
        </div>

        <nav className="mp-tabs" aria-label="Main views">
          <button
            type="button"
            className={`mp-tab-btn ${activeTab === 'input' ? 'active' : ''}`}
            onClick={() => setActiveTab('input')}
          >
            {isEn ? 'Sketcher' : '분자 입력'}
          </button>
          <button
            type="button"
            className={`mp-tab-btn ${activeTab === 'adme' ? 'active' : ''}`}
            onClick={() => setActiveTab('adme')}
          >
            {isEn ? 'ADME Analysis' : 'ADME 분석'}
            {report && <span className="mp-tab-count mono">{report.mpoScore.toFixed(0)}</span>}
          </button>
          <button
            type="button"
            className={`mp-tab-btn ${activeTab === 'opt' ? 'active' : ''}`}
            onClick={() => setActiveTab('opt')}
          >
            {isEn ? 'Modification' : '구조 변형'}
            {optResult && <span className="mp-tab-count mono">{mergedAllCandidates.length}</span>}
          </button>
          <button
            type="button"
            className={`mp-tab-btn ${activeTab === 'local' ? 'active' : ''}`}
            onClick={() => setActiveTab('local')}
          >
            {isEn ? 'Method & Info' : '메서드 · 확장'}
          </button>
        </nav>

        <div className="mp-actions" ref={menuAreaRef}>
          <div className="mp-lang-switch" role="group" aria-label="Language">
            <button
              type="button"
              className={`mp-lang-btn ${lang === 'ko' ? 'active' : ''}`}
              onClick={() => setLang('ko')}
            >
              KR
            </button>
            <button
              type="button"
              className={`mp-lang-btn ${lang === 'en' ? 'active' : ''}`}
              onClick={() => setLang('en')}
            >
              EN
            </button>
          </div>

          {/* Primary Blue Import Dropdown (matches MolPly-LCMS Upload ▾) */}
          <div className="mp-dropdown">
            <button
              type="button"
              className="mp-btn primary"
              onClick={() => setOpenMenu((m) => (m === 'import' ? null : 'import'))}
            >
              {isEn ? 'Import' : '불러오기'} <ChevronDown size={13} />
            </button>
            {openMenu === 'import' && (
              <div className="mp-dropdown-menu">
                <div className="mp-dropdown-label">{isEn ? 'Load Structure' : '구조 불러오기'}</div>
                <button
                  type="button"
                  className="mp-dropdown-item"
                  onClick={() => {
                    setOpenMenu(null);
                    fileInputRef.current?.click();
                  }}
                >
                  <FileUp size={14} /> {isEn ? 'Upload MOL / SDF / SMI…' : 'MOL / SDF / SMI 파일 열기…'}
                </button>
                <button type="button" className="mp-dropdown-item" onClick={handlePasteClipboardSmiles}>
                  <Copy size={14} /> {isEn ? 'Paste SMILES from Clipboard' : '클립보드 SMILES 붙여넣기'}
                </button>
                <div className="mp-dropdown-sep" />
                <div className="mp-dropdown-label">{isEn ? 'Quick Presets' : '빠른 예시'}</div>
                {[EXAMPLE_MOLECULES[0], EXAMPLE_MOLECULES[6], EXAMPLE_MOLECULES[7]].map((ex) => (
                  <button
                    key={ex.name}
                    type="button"
                    className="mp-dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      handleSelectExample(ex);
                    }}
                  >
                    <Sparkles size={13} /> {ex.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Secondary White Export Dropdown (matches MolPly-LCMS Export ▾) */}
          <div className="mp-dropdown">
            <button
              type="button"
              className="mp-btn"
              onClick={() => setOpenMenu((m) => (m === 'export' ? null : 'export'))}
            >
              {isEn ? 'Export' : '내보내기'} <ChevronDown size={13} />
            </button>
            {openMenu === 'export' && (
              <div className="mp-dropdown-menu">
                <div className="mp-dropdown-label">{isEn ? 'Export Results' : '결과 내보내기'}</div>
                <button type="button" className="mp-dropdown-item" onClick={handleExportCsv}>
                  <FileSpreadsheet size={14} /> {isEn ? 'Candidates CSV (.csv)' : '변형 후보 CSV 다운로드'}
                </button>
                <button type="button" className="mp-dropdown-item" onClick={handleExportSdf}>
                  <Download size={14} /> {isEn ? 'DockStudio Multi-SDF (.sdf)' : 'DockStudio 호환 SDF 다운로드'}
                </button>
                <button
                  type="button"
                  className="mp-dropdown-item"
                  onClick={() => {
                    setOpenMenu(null);
                    if (report) handleCopy(report.smiles, isEn ? 'Copied canonical SMILES' : '정규화 SMILES 복사됨');
                  }}
                >
                  <Copy size={14} /> {isEn ? 'Copy Canonical SMILES' : '현재 SMILES 복사'}
                </button>
                <button
                  type="button"
                  className="mp-dropdown-item"
                  onClick={() => {
                    setOpenMenu(null);
                    if (report) {
                      downloadTextFile(
                        JSON.stringify(report, null, 2),
                        `${(report.name || 'molecule').replace(/\s+/g, '_')}_adme.json`,
                        'application/json'
                      );
                      showToast(isEn ? 'Exported ADME JSON report' : 'ADME JSON 리포트 저장 완료');
                    }
                  }}
                >
                  <FileCode2 size={14} /> {isEn ? 'ADME Report JSON (.json)' : 'ADME 리포트 JSON 저장'}
                </button>
                <div className="mp-dropdown-sep" />
                <a className="mp-dropdown-item" href={PPTX_DOWNLOAD_URL} download onClick={() => setOpenMenu(null)}>
                  <Download size={14} /> {isEn ? 'Presentation Slides (.pptx)' : '소개 발표 자료 (.pptx)'}
                </a>
                <a
                  className="mp-dropdown-item"
                  href="https://github.com/sbtimlee-git/molply-adme"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOpenMenu(null)}
                >
                  <ExternalLink size={14} /> GitHub Repository ↗
                </a>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* =================================================================== */}
      {/* WORKSPACE LAYOUT — Fixed 270px Left Sidebar + Fluid Main Content    */}
      {/* =================================================================== */}
      <div className="mp-layout">
        {/* LEFT SIDEBAR */}
        <aside className="mp-sidebar">
          {/* 1. COMPOUNDS / MOLECULES FOLDERS */}
          <section className="mp-sec">
            <div className="mp-sec-head">
              <span className="mp-sec-title">
                {isEn ? `COMPOUNDS (${EXAMPLE_MOLECULES.length + history.length})` : `분자 목록 (${EXAMPLE_MOLECULES.length + history.length})`}
              </span>
            </div>

            {/* History / Custom Folder */}
            <div className={`run-folder ${historyOpen ? 'open' : ''}`}>
              <button
                type="button"
                className="run-folder-head"
                onClick={() => setHistoryOpen((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {historyOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  {isEn ? 'History / Custom' : '히스토리 · 내 분자'}
                </span>
                <span className="run-folder-count mono">{history.length}</span>
              </button>
              {historyOpen && (
                <div className="run-folder-list">
                  {history.length === 0 ? (
                    <div className="sidebar-hint" style={{ padding: '6px 4px', textAlign: 'center' }}>
                      {isEn ? 'No analyzed compounds yet.' : '분석한 분자 기록이 여기 쌓입니다.'}
                    </div>
                  ) : (
                    [...history].reverse().map((h) => {
                      const isActive = h.smiles === currentSmiles && selectedExampleName === '';
                      return (
                        <button
                          key={`${h.round}_${h.smiles}`}
                          type="button"
                          className={`sample-item ${isActive ? 'active' : ''}`}
                          onClick={() => applyMolecule(h.smiles, h.name, true)}
                        >
                          <div className="sample-item-top">
                            <span className="sample-item-name">
                              R{h.round} · {h.name}
                            </span>
                          </div>
                          <div className="sample-item-meta">
                            <span className={`sample-tag ${h.isBro5 ? 'sample-tag-violet' : 'sample-tag-blue'}`}>
                              {h.isBro5 ? 'bRo5' : 'Ro5'}
                            </span>
                            <span className={`sample-tag ${h.mpo >= 75 ? 'sample-tag-green' : h.mpo >= 58 ? 'sample-tag-amber' : 'sample-tag-rose'}`}>
                              MPO {h.mpo.toFixed(1)}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Examples Folder */}
            <div className={`run-folder ${examplesOpen ? 'open' : ''}`}>
              <button
                type="button"
                className="run-folder-head"
                onClick={() => setExamplesOpen((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {examplesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  {isEn ? 'Examples' : '예시 분자'}
                </span>
                <span className="run-folder-count mono">{EXAMPLE_MOLECULES.length}</span>
              </button>
              {examplesOpen && (
                <>
                  <div className="run-folder-filter">
                    {(
                      [
                        ['all', isEn ? 'All' : '전체'],
                        ['small', isEn ? 'Small' : '저분자'],
                        ['bro5', isEn ? 'bRo5' : '중분자'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        className={`run-filter-pill ${exampleFilter === k ? 'active' : ''}`}
                        onClick={() => setExampleFilter(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="run-folder-list">
                    {filteredExamples.map((ex) => {
                      const isActive = selectedExampleName === ex.name;
                      return (
                        <button
                          key={ex.name}
                          type="button"
                          className={`sample-item ${isActive ? 'active' : ''}`}
                          onClick={() => handleSelectExample(ex)}
                        >
                          <div className="sample-item-top">
                            <span className="sample-item-name">{isEn ? ex.titleEn : ex.titleKo}</span>
                          </div>
                          <div className="sample-item-meta">
                            <span className={`sample-tag ${ex.group === 'bro5' ? 'sample-tag-violet' : 'sample-tag-blue'}`}>
                              {isEn ? ex.tag1En : ex.tag1Ko}
                            </span>
                            <span className="sample-tag sample-tag-teal">{ex.tag2}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </section>

          <div className="mp-sec-divider" />

          {/* 2. MODALITY & CRITERIA (mirrors MolPly-LCMS SIGNAL & PROCESSING) */}
          <section className="mp-sec">
            <div className="mp-sec-head">
              <span className="mp-sec-title">
                {isEn ? 'MODALITY & CRITERIA' : 'ADME 해석 기준'}
              </span>
              <span className={`mp-badge ${bro5Mode ? 'mp-badge-violet' : 'mp-badge-blue'}`}>
                {bro5Mode ? 'bRo5' : 'Ro5'}
              </span>
            </div>

            <div className="side-seg" role="group" aria-label={isEn ? 'Modality Standard Mode' : '저분자 중분자 기준 선택'}>
              <button
                type="button"
                className={`side-seg-btn ${modalityMode === 'auto' ? 'active-auto' : ''}`}
                onClick={() => handleSwitchModalityMode('auto')}
                title={isEn ? 'Auto-detect Small (Ro5) vs Medium (bRo5)' : '분자량과 고리 크기로 저분자/중분자 기준을 자동 전환'}
              >
                {isEn ? 'Auto' : '자동 판별'}
              </button>
              <button
                type="button"
                className={`side-seg-btn ${modalityMode === 'small' ? 'active-small' : ''}`}
                onClick={() => handleSwitchModalityMode('small')}
                title={isEn ? 'Lock Small Molecule (Ro5) standard' : '항상 저분자(Ro5) 기준으로 해석'}
              >
                {isEn ? 'Small' : '저분자'}
              </button>
              <button
                type="button"
                className={`side-seg-btn ${modalityMode === 'medium' ? 'active-medium' : ''}`}
                onClick={() => handleSwitchModalityMode('medium')}
                title={isEn ? 'Lock Medium-Sized (bRo5) standard' : '항상 중분자(bRo5) 기준으로 해석'}
              >
                {isEn ? 'bRo5' : '중분자'}
              </button>
            </div>

            <div>
              <select
                className="mp-select"
                value={tpp}
                onChange={(e) => handleSelectExplicitTpp(e.target.value as TargetProfilePreset)}
                aria-label={isEn ? 'Target Profile Preset' : '세부 프로파일 (TPP)'}
              >
                <optgroup label={isEn ? 'Small Molecule (Ro5)' : '저분자 기준 (Ro5)'}>
                  {SMALL_MOLECULE_PRESETS.map((k) => (
                    <option key={k} value={k}>
                      {tppLabel(k)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={isEn ? 'Medium-Sized Drug (bRo5)' : '중분자 기준 (bRo5)'}>
                  {MEDIUM_MOLECULE_PRESETS.map((k) => (
                    <option key={k} value={k}>
                      {tppLabel(k)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            {/* Physiological pH Slider (matches MolPly-LCMS blue slider + readout) */}
            <div className="slider-row">
              <div className="slider-head">
                <span>{isEn ? 'Physiological pH' : '생리적 pH 이온화'}</span>
                <span className="slider-val mono">pH {ph.toFixed(1)}</span>
              </div>
              <input
                type="range"
                className="mp-range"
                min={5.0}
                max={7.8}
                step={0.1}
                value={ph}
                onChange={(e) => setPh(Number(e.target.value))}
                aria-label="Physiological pH"
              />
              <div className="ph-quick-row">
                {[5.0, 6.5, 7.4].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`ph-chip mono ${Math.abs(ph - v) < 0.05 ? 'active' : ''}`}
                    onClick={() => setPh(v)}
                  >
                    {v.toFixed(1)}
                  </button>
                ))}
              </div>
            </div>

            {/* 2-Column Checkbox Cards (matches MolPly-LCMS .chk-grid) */}
            <div className="chk-grid">
              <label className="chk-box" title={isEn ? 'Include ChEMBL Empirical MMP rules' : 'ChEMBL 실측 MMP 바이오아이소스터 포함'}>
                <input
                  type="checkbox"
                  checked={includeMmp}
                  onChange={(e) => setIncludeMmp(e.target.checked)}
                />
                <span>{isEn ? 'ChEMBL MMP' : '실측 MMP'}</span>
              </label>
              <label className="chk-box" title={isEn ? 'Highlight liability atoms in 2D selector' : '2D 탐색기에 취약 부위 하이라이트 표시'}>
                <input
                  type="checkbox"
                  checked={showLiabilities}
                  onChange={(e) => setShowLiabilities(e.target.checked)}
                />
                <span>{isEn ? 'Liabilities' : '취약 부위'}</span>
              </label>
            </div>
          </section>

          {/* 3. PINNED LOCAL PRIVACY BOX (exact MolPly-LCMS .privacy-box) */}
          <div className="privacy-box">
            <Lock size={13} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              {isEn
                ? '100% Local in Browser — Your molecular structures and ADME data never leave your computer.'
                : '100% 브라우저 로컬 처리 — 입력한 분자 구조와 ADME 데이터는 어떤 서버로도 전송되지 않습니다.'}
            </span>
          </div>
        </aside>

        {/* ================================================================= */}
        {/* MAIN WORKSPACE                                                    */}
        {/* ================================================================= */}
        <main className="mp-main">
          {/* TOP ACTIVE COMPOUND BANNER (exact MolPly-LCMS .banner style) */}
          <div className="mp-banner">
            <div className="mp-banner-info">
              <div className="mp-banner-row1">
                <span className="mp-banner-title">{currentName || 'Custom Molecule'}</span>
                {report && (
                  <>
                    <span className="mp-banner-sep">|</span>
                    <span className="mp-banner-sub mono">
                      {report.physchem.formula} · MW {report.physchem.mw.toFixed(1)}
                    </span>
                    <span className={`mp-badge ${bro5Mode ? 'mp-badge-violet' : 'mp-badge-blue'}`}>
                      {bro5Mode ? (isEn ? 'bRo5' : '중분자') : isEn ? 'Small' : '저분자'} · {TPP_SHORT_LABELS[tpp]}
                      {modalityMode === 'auto' ? (isEn ? ' (Auto)' : ' (자동)') : isEn ? ' (Locked)' : ' (고정)'}
                    </span>
                    <span
                      className={`mp-badge mono ${
                        report.mpoScore >= 75
                          ? 'mp-badge-green'
                          : report.mpoScore >= 58
                          ? 'mp-badge-amber'
                          : 'mp-badge-rose'
                      }`}
                    >
                      MPO {report.mpoScore.toFixed(1)}
                    </span>
                  </>
                )}
              </div>
              {report && (
                <div className="mp-banner-row2">
                  <span className="mp-banner-smiles mono" title={report.smiles}>
                    {report.smiles}
                  </span>
                  <button
                    type="button"
                    className="mp-btn mp-btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => handleCopy(report.smiles, isEn ? 'Copied SMILES' : 'SMILES 복사됨')}
                    title={isEn ? 'Copy SMILES' : 'SMILES 복사'}
                  >
                    {copiedSmi === report.smiles ? <Check size={11} color="#059669" /> : <Copy size={11} />}
                  </button>
                  <span>
                    pH {report.physchem.ph.toFixed(1)} · {report.physchem.modalityRuleName}:{' '}
                    <strong style={{ color: report.physchem.modalityRulePass ? '#059669' : '#e11d48' }}>
                      {report.physchem.modalityRulePass
                        ? 'Pass'
                        : isEn
                        ? `${report.physchem.modalityRuleViolations} viol.`
                        : `${report.physchem.modalityRuleViolations} 위반`}
                    </strong>
                    {bro5Mode
                      ? ` · AbbVie MPS ${report.physchem.abbvieMps.toFixed(1)}`
                      : ` · Veber ${report.physchem.veberPass ? 'Pass' : 'Fail'}`}
                  </span>
                </div>
              )}
            </div>

            {activeTab !== 'input' && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {activeTab === 'adme' ? (
                  <button type="button" className="mp-btn primary" onClick={() => setActiveTab('opt')}>
                    <Crosshair size={13} /> {isEn ? 'Explore Modifications' : '위치 지정 변형 →'}
                  </button>
                ) : (
                  <button type="button" className="mp-btn" onClick={() => setActiveTab('input')}>
                    {isEn ? 'Edit in MolPly' : 'MolPly에서 편집'}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Mismatch Notice Banner when manual Small/Medium mode disagrees with detected molecular size */}
          {report && modalityMode === 'medium' && !autoIsBro5 && (
            <div className="mp-notice">
              <div>
                <strong>
                  {isEn
                    ? `Small-molecule structure detected (MW ${report.physchem.mw.toFixed(1)} Da):`
                    : `저분자 구조 감지 (MW ${report.physchem.mw.toFixed(1)} Da):`}
                </strong>{' '}
                {isEn
                  ? `Currently locked to Medium-Sized (${TPP_SHORT_LABELS[tpp]}). Switch to Small Molecule (Ro5)?`
                  : `현재 수동으로 중분자 기준(${TPP_SHORT_LABELS[tpp]})이 선택되어 있습니다. 저분자 기준으로 전환할까요?`}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mp-btn mp-btn-sm primary"
                  onClick={() => handleSwitchModalityMode('small')}
                >
                  {isEn ? 'Switch to Small (Ro5)' : '저분자 기준 (Ro5)으로 전환'}
                </button>
                <button
                  type="button"
                  className="mp-btn mp-btn-sm"
                  onClick={() => handleSwitchModalityMode('auto')}
                >
                  {isEn ? 'Enable Auto' : '자동 판별 켜기'}
                </button>
              </div>
            </div>
          )}

          {report && modalityMode === 'small' && autoIsBro5 && (
            <div className="mp-notice">
              <div>
                <strong>
                  {isEn
                    ? `Medium-sized bRo5 structure detected (MW ${report.physchem.mw.toFixed(1)} Da):`
                    : `중분자(bRo5) 구조 감지 (MW ${report.physchem.mw.toFixed(1)} Da):`}
                </strong>{' '}
                {isEn
                  ? `Currently locked to Small Molecule (${TPP_SHORT_LABELS[tpp]}). Switch to ${TPP_SHORT_LABELS[autoDetectedTpp]}?`
                  : `현재 수동으로 저분자 기준(${TPP_SHORT_LABELS[tpp]})이 선택되어 있습니다. 중분자 기준으로 전환할까요?`}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mp-btn mp-btn-sm primary"
                  onClick={() => handleSwitchModalityMode('medium')}
                >
                  {isEn ? `Switch to ${TPP_SHORT_LABELS[autoDetectedTpp]}` : `${TPP_SHORT_LABELS[autoDetectedTpp]} 기준으로 전환`}
                </button>
                <button
                  type="button"
                  className="mp-btn mp-btn-sm"
                  onClick={() => handleSwitchModalityMode('auto')}
                >
                  {isEn ? 'Enable Auto' : '자동 판별 켜기'}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="issue-row fail" style={{ background: '#fff1f2' }}>
              <strong style={{ color: '#be123c' }}>{isEn ? 'Error:' : '오류:'}</strong> {errorMsg}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 1: LIVE MOLPLY IFRAME SKETCHER (kept full-size offscreen)   */}
          {/* =============================================================== */}
          <div
            className={activeTab === 'input' ? '' : 'tab-keepalive-hidden'}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <MolPlyEmbed
              ref={molplyRef}
              baseUrl={molplyUrl}
              onBaseUrlChange={handleMolplyUrlChange}
              initialSmiles={EXAMPLE_MOLECULES[0].smiles}
              initialName={EXAMPLE_MOLECULES[0].name}
              smilesDraft={smilesDraft}
              onSmilesDraftChange={setSmilesDraft}
              onApplySmiles={handleApplySmilesDraft}
              onRunAnalysis={handleRunFromDraft}
              onLiveChange={handleMolplyLiveChange}
              onExport={handleMolplyExport}
              onRecenterClick={() => showToast(isEn ? 'Centered molecule on canvas' : '분자를 캔버스 정중앙으로 정렬했습니다.')}
              lang={lang}
            />

            {/* Collapsible Live ADME Snapshot right under the Sketcher */}
            {report && (
              <div className="mp-card">
                <div
                  className={`mp-card-head collapsible ${livePreviewOpen ? '' : 'collapsed'}`}
                  onClick={() => setLivePreviewOpen((v) => !v)}
                >
                  <span className="mp-card-title">
                    {livePreviewOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {isEn ? 'Live ADME Snapshot' : '실시간 ADME 요약'}
                    <span className="mp-badge mp-badge-blue mono">MPO {report.mpoScore.toFixed(1)}</span>
                    <span className={`mp-badge ${report.issues.length === 0 ? 'mp-badge-green' : 'mp-badge-amber'}`}>
                      {isEn ? `${report.issues.length} bottleneck(s)` : `병목 ${report.issues.length}건`}
                    </span>
                  </span>
                  <span className="mp-collapse-hint">
                    {livePreviewOpen ? (isEn ? 'Click to collapse' : '클릭하여 접기') : isEn ? 'Click to expand' : '클릭하여 펼치기'}
                  </span>
                </div>
                {livePreviewOpen && (
                  <div className="mp-card-body">
                    <div className="kpi-strip">
                      <div className="kpi-box">
                        <div className="kpi-box-label">ADME MPO</div>
                        <div className="kpi-box-val mono" style={{ color: mpoColor(report.mpoScore) }}>
                          {report.mpoScore.toFixed(1)}
                        </div>
                        <div className="kpi-bar-bg">
                          <div
                            className="kpi-bar-fill"
                            style={{ width: `${Math.min(100, report.mpoScore)}%`, background: mpoColor(report.mpoScore) }}
                          />
                        </div>
                      </div>
                      <div className="kpi-box">
                        <div className="kpi-box-label">{report.physchem.modalityRuleName}</div>
                        <div
                          className="kpi-box-val"
                          style={{ color: report.physchem.modalityRulePass ? '#059669' : '#e11d48' }}
                        >
                          {report.physchem.modalityRulePass ? 'Pass' : `${report.physchem.modalityRuleViolations} Fail`}
                        </div>
                        <div className="kpi-box-sub mono">MW {report.physchem.mw.toFixed(1)} Da</div>
                      </div>
                      <div className="kpi-box">
                        <div className="kpi-box-label">cLogP / LogD</div>
                        <div className="kpi-box-val mono">{report.physchem.clogp.toFixed(2)}</div>
                        <div className="kpi-box-sub mono">LogD {report.physchem.logd74.toFixed(2)}</div>
                      </div>
                      <div className="kpi-box">
                        <div className="kpi-box-label">{isEn ? 'Solubility (LogS)' : '수용해도 (LogS)'}</div>
                        <div className="kpi-box-val mono">{report.endpoints.solubility_logs.value.toFixed(2)}</div>
                        <div className="kpi-box-sub mono">ESOL {report.physchem.esolLogS}</div>
                      </div>
                      <div className="kpi-box">
                        <div className="kpi-box-label">{bro5Mode ? 'AbbVie MPS' : 'QED / SA'}</div>
                        <div className="kpi-box-val mono">
                          {bro5Mode ? report.physchem.abbvieMps.toFixed(1) : report.physchem.qed.toFixed(2)}
                        </div>
                        <div className="kpi-box-sub mono">
                          {bro5Mode ? `RotB ${report.physchem.rotatableBonds}` : `SA ${report.physchem.saScore.toFixed(2)}`}
                        </div>
                      </div>
                      <div className="kpi-box">
                        <div className="kpi-box-label">{bro5Mode ? 'TPSA / HBD' : `pH ${report.physchem.ph} Charge`}</div>
                        <div className="kpi-box-val mono">
                          {bro5Mode
                            ? `${report.physchem.tpsa.toFixed(0)} Å²`
                            : report.physchem.netChargePh74 > 0
                            ? `+${report.physchem.netChargePh74}`
                            : report.physchem.netChargePh74}
                        </div>
                        <div className="kpi-box-sub mono">
                          {bro5Mode ? `HBD ${report.physchem.hbd} · NH ${report.physchem.exposedAmideNH}` : `TPSA ${report.physchem.tpsa.toFixed(0)} Å²`}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* =============================================================== */}
          {/* TAB 2: ADME(+TOX) ANALYSIS & DIAGNOSIS                          */}
          {/* =============================================================== */}
          {activeTab === 'adme' && report && (
            <>
              {/* Top 6 KPI Boxes */}
              <div className="kpi-strip">
                <div className="kpi-box">
                  <div className="kpi-box-label">
                    <span>{isEn ? 'ADME MPO' : '종합 ADME MPO'}</span>
                    <span className="mp-badge mp-badge-slate">{TPP_SHORT_LABELS[tpp]}</span>
                  </div>
                  <div className="kpi-box-val mono" style={{ color: mpoColor(report.mpoScore) }}>
                    {report.mpoScore.toFixed(1)}
                    <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b' }}> / 100</span>
                  </div>
                  <div className="kpi-bar-bg">
                    <div
                      className="kpi-bar-fill"
                      style={{ width: `${Math.min(100, report.mpoScore)}%`, background: mpoColor(report.mpoScore) }}
                    />
                  </div>
                </div>

                <div className="kpi-box">
                  <div className="kpi-box-label">{report.physchem.modalityRuleName}</div>
                  <div
                    className="kpi-box-val"
                    style={{ color: report.physchem.modalityRulePass ? '#059669' : '#e11d48' }}
                  >
                    {report.physchem.modalityRulePass
                      ? 'Pass'
                      : isEn
                      ? `${report.physchem.modalityRuleViolations} Viol.`
                      : `${report.physchem.modalityRuleViolations} 위반`}
                  </div>
                  <div className="kpi-box-sub mono">
                    MW {report.physchem.mw.toFixed(1)} ·{' '}
                    {bro5Mode
                      ? `MPS ${report.physchem.abbvieMps}`
                      : `Veber ${report.physchem.veberPass ? 'Pass' : 'Fail'}`}
                  </div>
                </div>

                <div className="kpi-box">
                  <div className="kpi-box-label">cLogP / LogD{report.physchem.ph.toFixed(1)}</div>
                  <div className="kpi-box-val mono">{report.physchem.clogp.toFixed(2)}</div>
                  <div className="kpi-box-sub mono">
                    {isEn ? 'Est. LogD' : '추정 LogD'} {report.physchem.logd74.toFixed(2)}
                  </div>
                </div>

                <div className="kpi-box">
                  <div className="kpi-box-label">{isEn ? 'Solubility (LogS)' : '수용해도 (LogS)'}</div>
                  <div className="kpi-box-val mono">{report.endpoints.solubility_logs.value.toFixed(2)}</div>
                  <div className="kpi-box-sub mono">
                    OSIRIS {report.physchem.osirisLogS} · ESOL {report.physchem.esolLogS}
                  </div>
                </div>

                <div className="kpi-box">
                  <div className="kpi-box-label">
                    {tpp === 'protac'
                      ? 'PROTAC MPO'
                      : tpp === 'cyclic_peptide'
                      ? 'Cyclic Pep Score'
                      : bro5Mode
                      ? 'AbbVie MPS'
                      : 'QED / SA Score'}
                  </div>
                  <div className="kpi-box-val mono">
                    {tpp === 'protac'
                      ? `${report.physchem.protacMpoScore.toFixed(1)} / 6`
                      : tpp === 'cyclic_peptide'
                      ? `${report.physchem.cyclicPeptideScore.toFixed(1)} / 6`
                      : bro5Mode
                      ? report.physchem.abbvieMps.toFixed(1)
                      : report.physchem.qed.toFixed(2)}
                  </div>
                  <div className="kpi-box-sub mono">
                    {bro5Mode
                      ? `RotB ${report.physchem.rotatableBonds} · SA ${report.physchem.saScore.toFixed(1)}`
                      : `SA ${report.physchem.saScore.toFixed(2)} · Fsp3 ${report.physchem.fsp3.toFixed(2)}`}
                  </div>
                </div>

                <div className="kpi-box">
                  <div className="kpi-box-label">
                    {bro5Mode
                      ? isEn
                        ? 'TPSA / Exposed NH'
                        : 'TPSA / 노출 NH'
                      : `pH ${report.physchem.ph.toFixed(1)} ${isEn ? 'Net Charge' : '순전하'}`}
                  </div>
                  <div className="kpi-box-val mono">
                    {bro5Mode
                      ? `${report.physchem.tpsa.toFixed(0)} Å²`
                      : report.physchem.netChargePh74 > 0
                      ? `+${report.physchem.netChargePh74}`
                      : report.physchem.netChargePh74}
                  </div>
                  <div className="kpi-box-sub mono">
                    {bro5Mode
                      ? `HBD ${report.physchem.hbd} · NH ${report.physchem.exposedAmideNH}`
                      : `CNS MPO ${report.physchem.cnsMpoScore.toFixed(1)} / 6.0`}
                  </div>
                </div>
              </div>

              {/* 2-Column Visual Pair: 2D Liability Map + 6-Axis Radar */}
              <div className="split-2">
                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">
                      {isEn ? '2D Structural Liability Highlight' : '2D 취약 부위 하이라이트'}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: '#64748b' }}>
                      {report.physchem.formula} · MW {report.physchem.mw.toFixed(1)}
                    </span>
                  </div>
                  <div className="mp-card-subbar">
                    <div className="pill-strip">
                      <span className="mp-badge mp-badge-rose">{isEn ? 'PAINS / Brenk' : '독성기 (PAINS/Brenk)'}</span>
                      <span className="mp-badge mp-badge-violet">{isEn ? 'hERG Basic Center' : 'hERG 염기성 중심'}</span>
                      <span className="mp-badge mp-badge-amber">{isEn ? 'CYP Soft Spot' : 'CYP 대사 취약'}</span>
                    </div>
                  </div>
                  <div className="mp-card-body">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'center',
                        background: '#ffffff',
                        border: '1px solid #f1f5f9',
                        borderRadius: 8,
                        padding: 8,
                      }}
                      dangerouslySetInnerHTML={{ __html: renderLiabilitySvg(report, 420, 230) }}
                    />

                    {/* OSIRIS Fragment Toxicity Pill Strip (mirrors MolPly-LCMS Top Ions pills) */}
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 6 }}>
                        OSIRIS Toxicity · Drug-Likeness{' '}
                        <span className="mono" style={{ color: '#0f172a' }}>
                          {report.physchem.druglikeness.toFixed(2)}
                        </span>
                      </div>
                      <div className="pill-strip">
                        {(
                          [
                            ['Mutagenic', report.physchem.osirisTox.mutagenic],
                            ['Tumorigenic', report.physchem.osirisTox.tumorigenic],
                            ['Irritant', report.physchem.osirisTox.irritant],
                            ['Reproductive', report.physchem.osirisTox.reproductive],
                          ] as const
                        ).map(([lbl, lvl]) => (
                          <span
                            key={lbl}
                            className={`mp-badge ${
                              lvl === 'high'
                                ? 'mp-badge-rose'
                                : lvl === 'low'
                                ? 'mp-badge-amber'
                                : 'mp-badge-green'
                            }`}
                          >
                            {lbl}:{' '}
                            {lvl === 'none'
                              ? isEn
                                ? 'None'
                                : '양호'
                              : lvl === 'low'
                              ? isEn
                                ? 'Low'
                                : '주의'
                              : isEn
                              ? 'High'
                              : '위험'}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">
                      {isEn ? '6-Axis ADME Profile Radar' : '6축 ADME 프로파일 레이더'}
                    </span>
                    <span className="mp-badge mp-badge-slate mono">MPO {report.mpoScore.toFixed(1)}</span>
                  </div>
                  <div className="mp-card-body">
                    <RadarChart parent={report} lang={lang} />
                  </div>
                </div>
              </div>

              {/* Collapsible Medium-Sized Drug (bRo5) Evaluation Card — shown ONLY when bro5Mode is active */}
              {bro5Mode && (
                <div className="mp-card">
                  <div
                    className={`mp-card-head collapsible ${bro5PanelOpen ? '' : 'collapsed'}`}
                    onClick={() => setBro5PanelOpen((v) => !v)}
                  >
                    <span className="mp-card-title">
                      {bro5PanelOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <Layers size={14} color="#7c3aed" />
                      {isEn
                        ? `Medium-Sized (bRo5) Modality Evaluation — ${report.physchem.modalityRuleName}`
                        : `중분자 (bRo5) 모달리티 평가 — ${report.physchem.modalityRuleName}`}
                    </span>
                    <span className="mp-collapse-hint">
                      {bro5PanelOpen ? (isEn ? 'Click to collapse' : '클릭하여 접기') : isEn ? 'Click to expand' : '클릭하여 펼치기'}
                    </span>
                  </div>
                  {bro5PanelOpen && (
                    <>
                      <div className="mp-card-subbar">
                        <div className="chip-row">
                          {(['protac', 'cyclic_peptide', 'macrocycle'] as TargetProfilePreset[]).map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              className={`filter-chip ${tpp === preset ? 'blue-active' : ''}`}
                              onClick={() => handleSelectExplicitTpp(preset)}
                            >
                              {TPP_SHORT_LABELS[preset]}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="mp-btn mp-btn-sm"
                          onClick={() => handleSwitchModalityMode('small')}
                        >
                          {isEn ? 'Switch to Small Ro5' : '저분자 Ro5로 전환'}
                        </button>
                      </div>
                      <div className="mp-card-body">
                        <div className="bro5-metrics-grid">
                          <div className="bro5-metric-box">
                            <div className="bro5-metric-label">{isEn ? 'Largest Ring' : '최대 고리 / 매크로사이클'}</div>
                            <div className="bro5-metric-val mono">
                              {report.physchem.largestRingSize}
                              {isEn ? '-ring' : '원'}
                            </div>
                            <div className="kpi-box-sub">
                              {report.physchem.isMacrocycle
                                ? isEn
                                  ? 'Macrocycle (≥12)'
                                  : '매크로사이클 (≥12원)'
                                : isEn
                                ? 'Non-macrocyclic'
                                : '비매크로사이클'}
                            </div>
                          </div>
                          <div className="bro5-metric-box">
                            <div className="bro5-metric-label">AbbVie MPS (bRo5)</div>
                            <div
                              className="bro5-metric-val mono"
                              style={{
                                color:
                                  report.physchem.abbvieMps <= 14
                                    ? '#059669'
                                    : report.physchem.abbvieMps <= 18
                                    ? '#d97706'
                                    : '#e11d48',
                              }}
                            >
                              {report.physchem.abbvieMps.toFixed(1)}
                            </div>
                            <div className="kpi-box-sub">{isEn ? 'Target ≤ 14' : '권장 ≤ 14 (|LogD-3|+Ar+RotB)'}</div>
                          </div>
                          <div className="bro5-metric-box">
                            <div className="bro5-metric-label">{isEn ? 'RotB / HBD' : '회전 결합 / HBD'}</div>
                            <div className="bro5-metric-val mono">
                              {report.physchem.rotatableBonds} / {report.physchem.hbd}
                            </div>
                            <div className="kpi-box-sub mono">
                              TPSA {report.physchem.tpsa.toFixed(1)} Å² · HBA {report.physchem.hba}
                            </div>
                          </div>
                          <div className="bro5-metric-box">
                            <div className="bro5-metric-label">{isEn ? 'Amide N-Me / NH' : '아마이드 N-Me / 노출 NH'}</div>
                            <div className="bro5-metric-val mono">
                              {report.physchem.nMethylAmideCount}/{report.physchem.amideBondCount} N-Me
                            </div>
                            <div className="kpi-box-sub">
                              {isEn ? `Exposed NH: ${report.physchem.exposedAmideNH}` : `노출 아마이드 NH: ${report.physchem.exposedAmideNH}개`}
                            </div>
                          </div>
                          <div className="bro5-metric-box">
                            <div className="bro5-metric-label">PROTAC / Cyclic</div>
                            <div className="bro5-metric-val mono">
                              {report.physchem.protacMpoScore.toFixed(1)} / {report.physchem.cyclicPeptideScore.toFixed(1)}
                            </div>
                            <div className="kpi-box-sub">{isEn ? 'Out of 6.0' : '6.0 만점 기준'}</div>
                          </div>
                        </div>

                        <div className="pill-strip" style={{ marginBottom: 8 }}>
                          {Object.entries(report.physchem.modalityRuleDetails).map(([ruleLabel, ok]) => (
                            <span key={ruleLabel} className={`mp-badge ${ok ? 'mp-badge-green' : 'mp-badge-rose'}`}>
                              {ok ? '✓' : '✕'} {ruleLabel}
                            </span>
                          ))}
                        </div>
                        <div style={{ fontSize: 12, color: '#334155' }}>
                          <strong>{isEn ? 'Chameleonicity & Flexibility:' : '카멜레온성 · 유연성 해석:'}</strong>{' '}
                          {report.physchem.chameleonicityNote}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Collapsible Automated Bottleneck Diagnosis */}
              <div className="mp-card">
                <div
                  className={`mp-card-head collapsible ${issuesPanelOpen ? '' : 'collapsed'}`}
                  onClick={() => setIssuesPanelOpen((v) => !v)}
                >
                  <span className="mp-card-title">
                    {issuesPanelOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <AlertTriangle size={14} color="#d97706" />
                    {isEn
                      ? `Automated Bottleneck Diagnosis (${TPP_SHORT_LABELS[tpp]})`
                      : `자동 병목 진단 (${TPP_SHORT_LABELS[tpp]} 기준)`}
                    <span className="mp-badge mp-badge-blue mono">{report.issues.length}</span>
                  </span>
                  <span className="mp-collapse-hint">
                    {issuesPanelOpen ? (isEn ? 'Click to collapse' : '클릭하여 접기') : isEn ? 'Click to expand' : '클릭하여 펼치기'}
                  </span>
                </div>
                {issuesPanelOpen && (
                  <div className="mp-card-body">
                    {report.issues.length === 0 ? (
                      <div style={{ color: '#059669', fontWeight: 700, fontSize: 12.5 }}>
                        {isEn
                          ? `No major ADME/Tox bottlenecks detected for ${TPP_SHORT_LABELS[tpp]}.`
                          : `선택한 목표 프로파일(${TPP_SHORT_LABELS[tpp]}) 기준에서 주요 ADME/독성 병목이 탐지되지 않았습니다.`}
                      </div>
                    ) : (
                      report.issues.map((iss, idx) => (
                        <div key={`${iss.bottleneckKey}_${idx}`} className={`issue-row ${iss.severity}`}>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: 8,
                              marginBottom: 4,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className={`mp-badge ${iss.severity === 'fail' ? 'mp-badge-rose' : 'mp-badge-amber'}`}>
                                {iss.severity === 'fail' ? (isEn ? 'Risk' : '위험') : isEn ? 'Warn' : '주의'}
                              </span>
                              <strong style={{ fontSize: 12.5 }}>{iss.title}</strong>
                              <span className="mp-badge mp-badge-slate">{BOTTLENECK_LABELS[iss.bottleneckKey]}</span>
                            </div>
                            {iss.atomIndices.length > 0 && (
                              <button
                                type="button"
                                className="mp-btn mp-btn-sm primary"
                                onClick={() => handleJumpToRegionOpt(iss.atomIndices)}
                              >
                                <Crosshair size={11} /> {isEn ? 'Target & Modify →' : '이 부위 선택 후 변형 →'}
                              </button>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: '#334155' }}>{iss.detail}</div>
                          <div style={{ fontSize: 11.5, color: '#0f766e', fontWeight: 600, marginTop: 4 }}>
                            {isEn ? 'Strategy:' : '추천 전략:'} {iss.recommendation}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Collapsible Full ADME Endpoint Table (MolPly-LCMS sticky-header .tbl-wrap) */}
              <div className="mp-card">
                <div
                  className={`mp-card-head collapsible ${tablePanelOpen ? '' : 'collapsed'}`}
                  onClick={() => setTablePanelOpen((v) => !v)}
                >
                  <span className="mp-card-title">
                    {tablePanelOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {isEn
                      ? `Full ADME(+Tox) Prediction Table (${bro5Mode ? 'bRo5-Calibrated ' : ''}OpenChemLib OSIRIS + QSAR)`
                      : `전체 ADME(+Tox) 예측 상세표 (${bro5Mode ? 'bRo5 보정 ' : ''}OpenChemLib OSIRIS + QSAR)`}
                    <span className="mp-badge mp-badge-blue mono">{Object.keys(report.endpoints).length}</span>
                  </span>
                  <span className="mp-collapse-hint">
                    {tablePanelOpen ? (isEn ? 'Click to collapse' : '클릭하여 접기') : isEn ? 'Click to expand' : '클릭하여 펼치기'}
                  </span>
                </div>
                {tablePanelOpen && (
                  <div className="tbl-wrap">
                    <table className="mp-table">
                      <thead>
                        <tr>
                          <th>{isEn ? 'Category' : '분류'}</th>
                          <th>{isEn ? 'Endpoint' : '지표'}</th>
                          <th>{isEn ? 'Value' : '예측값'}</th>
                          <th>{isEn ? 'Unit' : '단위'}</th>
                          <th>{isEn ? `Target (${TPP_SHORT_LABELS[tpp]})` : `권장 기준 (${TPP_SHORT_LABELS[tpp]})`}</th>
                          <th>{isEn ? 'Status' : '판정'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.values(report.endpoints).map((ep) => (
                          <tr key={ep.key}>
                            <td style={{ color: '#64748b' }}>{ep.category}</td>
                            <td style={{ fontWeight: 600 }}>{ep.label}</td>
                            <td className="mono" style={{ fontWeight: 700, color: '#0f172a' }}>
                              {ep.value}
                            </td>
                            <td style={{ color: '#64748b' }}>{ep.unit}</td>
                            <td style={{ color: '#64748b' }}>{ep.idealRange}</td>
                            <td>
                              <span
                                className={`mp-badge ${
                                  ep.status === 'pass'
                                    ? 'mp-badge-green'
                                    : ep.status === 'warn'
                                    ? 'mp-badge-amber'
                                    : 'mp-badge-rose'
                                }`}
                              >
                                {ep.status === 'pass'
                                  ? isEn
                                    ? 'Pass'
                                    : '양호'
                                  : ep.status === 'warn'
                                  ? isEn
                                    ? 'Warn'
                                    : '주의'
                                  : isEn
                                  ? 'Risk'
                                  : '위험'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 3: SITE / REGION-TARGETED STRUCTURAL MODIFICATIONS          */}
          {/* =============================================================== */}
          {activeTab === 'opt' && report && optResult && displayedOptResult && (
            <>
              {/* Collapsible Interactive 2D Site / Region Selector */}
              {regionSelectorOpen ? (
                <MoleculeRegionSelector
                  report={report}
                  selectedAtoms={selectedAtomIndices}
                  selectionMode={selectionMode}
                  topology={optResult.regionTopology}
                  showLiabilities={showLiabilities}
                  onChangeShowLiabilities={setShowLiabilities}
                  onChangeSelectedAtoms={handleSelectRegion}
                  onChangeMode={(mode) => {
                    setSelectionMode(mode);
                    setStrategyFilter('all');
                    setCompareRank(1);
                  }}
                  lang={lang}
                />
              ) : (
                <div className="mp-card">
                  <div
                    className="mp-card-head collapsible collapsed"
                    onClick={() => setRegionSelectorOpen(true)}
                  >
                    <span className="mp-card-title">
                      <ChevronRight size={13} />
                      <Crosshair size={13} color="#0d9488" />
                      {isEn ? 'Interactive 2D Site / Region Explorer' : '위치 · 영역 지정 구조 변형 탐색기'}
                      {selectedAtomIndices.length > 0 && (
                        <span className="mp-badge mp-badge-teal">
                          {isEn ? `${selectedAtomIndices.length} atoms selected` : `${selectedAtomIndices.length}원자 선택됨`}
                        </span>
                      )}
                    </span>
                    <span className="mp-collapse-hint">
                      {isEn ? 'Click to expand' : '클릭하여 펼치기'}
                    </span>
                  </div>
                </div>
              )}

              {/* Controls + Strategy Diversity Filter Bar */}
              <div className="mp-card">
                <div className="mp-card-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="mp-card-title">
                      {selectionMode === 'modify' && selectedAtomIndices.length > 0
                        ? isEn
                          ? 'Site / Region-Targeted Modifications'
                          : '지정 위치 · 영역 집중 변형'
                        : isEn
                        ? 'Full-Molecule SMARTS + ChEMBL MMP + bRo5'
                        : '전체 분자 SMARTS + ChEMBL MMP + bRo5'}
                    </span>
                    <span className="mp-badge mp-badge-blue mono">
                      {isEn
                        ? `${mergedAllCandidates.length} total · ${displayedCandidates.length} shown`
                        : `총 ${mergedAllCandidates.length}건 · ${displayedCandidates.length}건 표시`}
                    </span>
                    {customCandidates.length > 0 && (
                      <span className="mp-badge mp-badge-teal">
                        {isEn ? `${customCandidates.length} custom` : `직접 설계 ${customCandidates.length}건`}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="mp-btn mp-btn-sm teal"
                      onClick={() => setCustomModalSeed({ smiles: report.smiles, label: report.name })}
                      title={isEn ? 'Draw your own custom analog in MolPly and add to comparison' : 'MolPly에서 원하는 구조 변형을 직접 그려서 후보 목록과 그래프에 바로 추가'}
                    >
                      <Plus size={12} /> {isEn ? 'Draw Custom Analog' : '직접 그려서 추가'}
                    </button>
                    <button
                      type="button"
                      className={`mp-btn mp-btn-sm ${!regionSelectorOpen ? 'toggle-on' : ''}`}
                      onClick={() => setRegionSelectorOpen((v) => !v)}
                      title={isEn ? 'Toggle 2D region selector to maximize comparison space' : '비교 화면을 넓게 보기 위해 2D 영역 탐색기 접기/펼치기'}
                    >
                      {regionSelectorOpen
                        ? isEn
                          ? 'Hide Region Map'
                          : '영역 탐색기 접기'
                        : isEn
                        ? 'Show Region Map'
                        : '영역 탐색기 펼치기'}
                    </button>
                    <button
                      type="button"
                      className={`mp-btn mp-btn-sm ${advancedOptOpen ? 'toggle-on' : ''}`}
                      onClick={() => setAdvancedOptOpen((v) => !v)}
                    >
                      <SlidersHorizontal size={12} /> {isEn ? 'Constraints' : '세부 제약'}
                    </button>
                    <button type="button" className="mp-btn mp-btn-sm" onClick={handleExportCsv}>
                      <Download size={12} /> CSV
                    </button>
                    <button type="button" className="mp-btn mp-btn-sm primary" onClick={handleExportSdf}>
                      <Download size={12} /> SDF
                    </button>
                  </div>
                </div>

                {/* Subbar: Strategy Diversity Chips + Sort Select */}
                <div className="mp-card-subbar">
                  <div className="chip-row">
                    {(Object.keys(STRATEGY_GROUP_LABELS) as ModificationStrategyGroup[]).map((grp) => {
                      const cnt = strategyCounts[grp] ?? 0;
                      if (grp !== 'all' && cnt === 0) return null;
                      return (
                        <button
                          key={grp}
                          type="button"
                          className={`filter-chip ${strategyFilter === grp ? 'active' : ''}`}
                          onClick={() => {
                            setStrategyFilter(grp);
                            setCompareRank(1);
                          }}
                        >
                          {strategyLabel(grp)} ({cnt})
                        </button>
                      );
                    })}
                  </div>

                  <select
                    className="mp-select"
                    style={{ width: 'auto', padding: '4px 8px', fontSize: 11.5 }}
                    value={sortMode}
                    onChange={(e) => {
                      setSortMode(e.target.value as CandidateSortMode);
                      setCompareRank(1);
                    }}
                  >
                    <option value="diverse">
                      {isEn ? 'Sort: Balanced Diversity' : '정렬: 다양성 균형 추천'}
                    </option>
                    <option value="mpo">
                      {isEn ? 'Sort: Highest ADME MPO' : '정렬: 종합 ADME MPO 높은 순'}
                    </option>
                    <option value="solubility">
                      {isEn ? 'Sort: Best Solubility (LogS)' : '정렬: 수용해도(LogS) 개선 순'}
                    </option>
                    <option value="permeability">
                      {isEn ? 'Sort: Best Permeability (HBD↓)' : '정렬: 투과도 (HBD↓ · Caco-2↑) 순'}
                    </option>
                    <option value="rigid">
                      {isEn ? 'Sort: Linker Rigidification (MPS↓)' : '정렬: 링커 강직화 (MPS↓ · RotB↓) 순'}
                    </option>
                  </select>
                </div>

                {advancedOptOpen && (
                  <div className="mp-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {(selectionMode === 'lock' || selectedAtomIndices.length === 0) && (
                      <div>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 6 }}>
                          {isEn ? 'Target Bottlenecks' : '집중 개선 병목 선택'}
                        </div>
                        <div className="chip-row">
                          {(Object.keys(BOTTLENECK_LABELS) as BottleneckKey[]).map((k) => {
                            const active = effectiveCats.includes(k);
                            return (
                              <button
                                key={k}
                                type="button"
                                className={`filter-chip ${active ? 'blue-active' : ''}`}
                                onClick={() => handleToggleCat(k)}
                              >
                                {BOTTLENECK_LABELS[k]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div>
                      <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4 }}>
                        {isEn ? 'Additional Scaffold Lock SMARTS / SMILES (Optional)' : '추가 핵심 골격 고정 SMARTS / SMILES (선택 · Scaffold Lock)'}
                      </label>
                      <input
                        className="mp-input mono"
                        value={lockedSmarts}
                        onChange={(e) => setLockedSmarts(e.target.value)}
                        placeholder={isEn ? 'e.g. c1ccc(NC(=O)c2ccccc2)cc1' : '예: c1ccc(NC(=O)c2ccccc2)cc1 (아마이드 코어 보호)'}
                      />
                    </div>
                  </div>
                )}
              </div>

              {displayedCandidates.length === 0 ? (
                <div className="mp-card">
                  <div className="mp-card-body" style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    <div style={{ marginBottom: 10 }}>
                      {isEn
                        ? 'No automatic modifications matched the current constraints. Try relaxing filters or draw your own analog!'
                        : '현재 선택한 영역/제약 조건에서 생성된 변형 후보가 없습니다. 필터를 완화하거나 직접 변형 구조를 그려 추가해 보세요.'}
                    </div>
                    <button
                      type="button"
                      className="mp-btn teal"
                      onClick={() => setCustomModalSeed({ smiles: report.smiles, label: report.name })}
                    >
                      <Plus size={13} /> {isEn ? 'Draw Custom Analog' : '직접 그려서 후보 추가'}
                    </button>
                  </div>
                </div>
              ) : (
                /* =============================================================
                   COMPARISON WORKBENCH:
                   Top = Always-visible Pareto + Radar charts
                   Bottom = Independently scrollable Checkerboard Grid
                            + Click-to-reveal Detail Explanation Drawer
                   ============================================================= */
                <div className="opt-workbench">
                  {/* TOP: Compact Always-Visible Pareto + Radar Charts */}
                  <div className="opt-charts-sticky">
                    <div className="mp-card-head">
                      <span className="mp-card-title">
                        {isEn ? 'Pareto Trade-off & Parent vs Candidate Radar' : 'Pareto 분포 & 원 분자 vs 후보 레이더 비교'}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, color: '#64748b' }}>
                          {isEn ? 'Comparing:' : '비교 후보:'}
                        </span>
                        <select
                          className="mp-select"
                          style={{ width: 'auto', maxWidth: 270, padding: '3px 7px', fontSize: 11 }}
                          value={comparedCand?.rank ?? 1}
                          onChange={(e) => {
                            const r = Number(e.target.value);
                            setCompareRank(r);
                            setDetailOpen(true);
                            tileRefs.current[r]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                          }}
                        >
                          {displayedCandidates.map((c) => (
                            <option key={`${c.rank}_${c.ruleId}`} value={c.rank}>
                              {c.sourceEngine === 'Custom-User' ? '★' : ''}#{c.rank} {c.ruleName} ({c.deltaMpo >= 0 ? '+' : ''}
                              {c.deltaMpo.toFixed(1)})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="opt-charts-grid">
                      <ParetoChart
                        opt={displayedOptResult}
                        selectedRank={comparedCand?.rank}
                        onSelectCandidate={(c) => {
                          setCompareRank(c.rank);
                          setDetailOpen(true);
                          tileRefs.current[c.rank]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        }}
                        lang={lang}
                        compact
                      />
                      <RadarChart
                        parent={optResult.parent}
                        compare={comparedCand?.report}
                        lang={lang}
                        compact
                      />
                    </div>
                  </div>

                  {/* BOTTOM: Independently Scrollable Checkerboard Grid + Click-to-Show Detail Panel */}
                  <div className={`opt-bottom-split ${detailOpen && comparedCand ? 'has-detail' : ''}`}>
                    {/* LEFT (or FULL): Checkerboard Structure Grid Box */}
                    <div className="cand-grid-card">
                      <div className="mp-card-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <span className="mp-card-title">
                            {isEn ? 'Candidate Structures' : '구조 변형 예시'}
                            <span className="mp-badge mp-badge-blue mono">{displayedCandidates.length}</span>
                          </span>
                          <span style={{ fontSize: 11, color: '#64748b' }}>
                            {isEn
                              ? 'Click any structure for radar & details · Green = modified'
                              : '구조 클릭 시 레이더 비교 & 상세 설명 표시 · 초록 = 변경 부위'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          {detailOpen && (
                            <button
                              type="button"
                              className="mp-btn mp-btn-sm"
                              onClick={() => setDetailOpen(false)}
                            >
                              {isEn ? 'Full Grid' : '바둑판 전체 보기'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="mp-btn mp-btn-sm teal"
                            onClick={() => setCustomModalSeed({ smiles: report.smiles, label: report.name })}
                          >
                            <Plus size={11} /> {isEn ? 'Draw Custom' : '직접 추가'}
                          </button>
                        </div>
                      </div>

                      <div className="cand-grid-scroll">
                        {displayedCandidates.map((cand) => {
                          const isSelected = comparedCand?.rank === cand.rank;
                          const isCustom = cand.sourceEngine === 'Custom-User';
                          return (
                            <button
                              key={`${cand.rank}_${cand.ruleId}_${cand.smiles}`}
                              ref={(el) => {
                                tileRefs.current[cand.rank] = el;
                              }}
                              type="button"
                              className={`cand-tile ${isSelected ? 'active' : ''} ${isCustom ? 'custom' : ''}`}
                              onClick={() => {
                                setCompareRank(cand.rank);
                                setDetailOpen(true);
                              }}
                              title={`#${cand.rank} ${cand.ruleName} — MPO ${cand.report.mpoScore.toFixed(1)} (${cand.deltaMpo >= 0 ? '+' : ''}${cand.deltaMpo.toFixed(1)})`}
                            >
                              <div className="cand-tile-top">
                                <span className={`cand-tile-rank mono ${isCustom ? 'custom' : ''}`}>
                                  {isCustom ? `★ 직접 #${cand.rank}` : `#${cand.rank}`}
                                </span>
                                <span className={`cand-tile-mpo mono ${cand.deltaMpo >= 0 ? 'pos' : 'neg'}`}>
                                  {cand.report.mpoScore.toFixed(1)} ({cand.deltaMpo >= 0 ? '+' : ''}
                                  {cand.deltaMpo.toFixed(1)})
                                </span>
                              </div>
                              <div
                                className="cand-tile-svg"
                                dangerouslySetInnerHTML={{
                                  __html: renderDiffSvg(optResult.parent.smiles, cand.smiles, 190, 110),
                                }}
                              />
                              <div className="cand-tile-caption">{cand.ruleName}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* RIGHT: Click-to-Reveal Detailed Explanation Panel */}
                    {detailOpen && comparedCand && (
                      <div className="cand-detail-card">
                        <div className="mp-card-head">
                          <span className="mp-card-title" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {comparedCand.sourceEngine === 'Custom-User' ? '★ ' : ''}#{comparedCand.rank}{' '}
                            {comparedCand.ruleName}
                          </span>
                          <button
                            type="button"
                            className="mp-btn mp-btn-sm"
                            onClick={() => setDetailOpen(false)}
                            title={isEn ? 'Close details' : '설명 패널 닫기'}
                            aria-label="Close detail panel"
                          >
                            <X size={12} />
                          </button>
                        </div>

                        <div className="cand-detail-scroll">
                          {/* Badges & Score */}
                          <div className="pill-strip">
                            <span
                              className={`mp-badge mono ${
                                comparedCand.deltaMpo >= 0 ? 'mp-badge-green' : 'mp-badge-rose'
                              }`}
                            >
                              MPO {comparedCand.report.mpoScore.toFixed(1)} ({comparedCand.deltaMpo >= 0 ? '+' : ''}
                              {comparedCand.deltaMpo.toFixed(1)})
                            </span>
                            <span className="mp-badge mp-badge-slate">
                              {strategyLabel(comparedCand.strategyGroup)}
                            </span>
                            <span className="mp-badge mp-badge-blue">{comparedCand.strategyTag}</span>
                            {comparedCand.mmpEvidence && (
                              <span className="mp-badge mp-badge-violet mono">
                                MMP N={comparedCand.mmpEvidence.pairCount.toLocaleString()}
                              </span>
                            )}
                          </div>

                          {/* Larger Diff Structure Preview */}
                          <div
                            className="cand-detail-svg"
                            dangerouslySetInnerHTML={{
                              __html: renderDiffSvg(optResult.parent.smiles, comparedCand.smiles, 320, 140),
                            }}
                          />

                          {/* Detailed Medicinal Chemistry Rationale */}
                          <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.55 }}>
                            {comparedCand.rationale}
                          </div>

                          {/* Improved & Tradeoff Tags */}
                          {(comparedCand.improvedTags.length > 0 || comparedCand.tradeoffTags.length > 0) && (
                            <div className="pill-strip">
                              {comparedCand.improvedTags.map((t) => (
                                <span key={t} className="mp-badge mp-badge-green">
                                  ✓ {t}
                                </span>
                              ))}
                              {comparedCand.tradeoffTags.map((t) => (
                                <span key={t} className="mp-badge mp-badge-amber">
                                  ⚠ {t}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Key Property Delta Grid */}
                          <div className="cand-detail-metrics mono">
                            <div className="cand-metric-mini">
                              <div className="cand-metric-mini-lbl">MW</div>
                              <div className="cand-metric-mini-val">
                                {comparedCand.report.physchem.mw.toFixed(1)}
                              </div>
                            </div>
                            <div className="cand-metric-mini">
                              <div className="cand-metric-mini-lbl">cLogP</div>
                              <div className="cand-metric-mini-val">
                                {comparedCand.report.physchem.clogp.toFixed(2)} (
                                {comparedCand.deltaMetrics.cLogP >= 0 ? '+' : ''}
                                {comparedCand.deltaMetrics.cLogP.toFixed(2)})
                              </div>
                            </div>
                            <div className="cand-metric-mini">
                              <div className="cand-metric-mini-lbl">LogS</div>
                              <div className="cand-metric-mini-val">
                                {comparedCand.report.endpoints.solubility_logs.value.toFixed(2)} (
                                {comparedCand.deltaMetrics.LogS >= 0 ? '+' : ''}
                                {comparedCand.deltaMetrics.LogS.toFixed(2)})
                              </div>
                            </div>
                            {bro5Mode ? (
                              <>
                                <div className="cand-metric-mini">
                                  <div className="cand-metric-mini-lbl">AbbVie MPS</div>
                                  <div className="cand-metric-mini-val">
                                    {comparedCand.report.physchem.abbvieMps.toFixed(1)}
                                  </div>
                                </div>
                                <div className="cand-metric-mini">
                                  <div className="cand-metric-mini-lbl">RotB / HBD</div>
                                  <div className="cand-metric-mini-val">
                                    {comparedCand.report.physchem.rotatableBonds} / {comparedCand.report.physchem.hbd}
                                  </div>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="cand-metric-mini">
                                  <div className="cand-metric-mini-lbl">hERG</div>
                                  <div className="cand-metric-mini-val">
                                    {comparedCand.report.endpoints.herg.value.toFixed(2)}
                                  </div>
                                </div>
                                <div className="cand-metric-mini">
                                  <div className="cand-metric-mini-lbl">CYP2D6</div>
                                  <div className="cand-metric-mini-val">
                                    {comparedCand.report.endpoints.cyp2d6_inh.value.toFixed(2)}
                                  </div>
                                </div>
                              </>
                            )}
                            <div className="cand-metric-mini">
                              <div className="cand-metric-mini-lbl">SA / Sim</div>
                              <div className="cand-metric-mini-val">
                                {comparedCand.report.physchem.saScore.toFixed(2)} / {comparedCand.similarityToParent.toFixed(2)}
                              </div>
                            </div>
                          </div>

                          {/* SMILES Copy Row */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <code
                              className="mono"
                              style={{
                                flex: 1,
                                fontSize: 10.5,
                                background: '#f8fafc',
                                border: '1px solid #e2e8f0',
                                padding: '4px 7px',
                                borderRadius: 5,
                                wordBreak: 'break-all',
                                color: '#334155',
                              }}
                            >
                              {comparedCand.smiles}
                            </code>
                            <button
                              type="button"
                              className="mp-btn mp-btn-sm"
                              onClick={() => handleCopy(comparedCand.smiles)}
                              title={isEn ? 'Copy SMILES' : 'SMILES 복사'}
                            >
                              {copiedSmi === comparedCand.smiles ? <Check size={12} color="#059669" /> : <Copy size={12} />}
                            </button>
                          </div>

                          {/* Action Buttons */}
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 2 }}>
                            <button
                              type="button"
                              className="mp-btn primary"
                              style={{ flex: 1 }}
                              onClick={() =>
                                applyMolecule(
                                  comparedCand.smiles,
                                  `R${history.length + 1}_${comparedCand.ruleId}`,
                                  true,
                                  'input',
                                  '',
                                  undefined,
                                  isEn ? `Loaded #${comparedCand.rank} into MolPly` : `#${comparedCand.rank} 후보를 MolPly로 불러왔습니다.`
                                )
                              }
                            >
                              {isEn ? 'Apply to MolPly' : 'MolPly로 수정'}
                            </button>
                            <button
                              type="button"
                              className="mp-btn"
                              style={{ flex: 1 }}
                              onClick={() =>
                                setCustomModalSeed({
                                  smiles: comparedCand.smiles,
                                  label: `#${comparedCand.rank} ${comparedCand.ruleName}`,
                                })
                              }
                            >
                              <Pencil size={12} /> {isEn ? 'Tweak & Add' : '기반 직접 변형'}
                            </button>
                            {comparedCand.sourceEngine === 'Custom-User' && (
                              <button
                                type="button"
                                className="mp-btn rose"
                                onClick={() => handleDeleteCustomAnalog(comparedCand.ruleId)}
                                title={isEn ? 'Delete custom analog' : '직접 설계 후보 삭제'}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 4: METHOD & EXTENSIONS (Exact MolPly-LCMS Tab 3 Layout)     */}
          {/* =============================================================== */}
          {activeTab === 'local' && (
            <>
              <div className="split-3">
                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">{isEn ? 'ADME ENGINE & MODELS' : 'ADME 예측 엔진'}</span>
                  </div>
                  <div className="mp-card-body">
                    <table className="kv-table">
                      <tbody>
                        <tr>
                          <td className="kv-key">{isEn ? 'Runtime' : '실행 환경'}</td>
                          <td className="kv-val">100% Client-Side JS</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Cheminformatics' : '화학 엔진'}</td>
                          <td className="kv-val">OpenChemLib (OSIRIS)</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Small Criteria' : '저분자 기준'}</td>
                          <td className="kv-val">Lipinski Ro5 · Veber · CNS MPO</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Medium Criteria' : '중분자 기준'}</td>
                          <td className="kv-val">AbbVie MPS · PROTAC · Cyclic Pep</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">{isEn ? 'MODIFICATION ENGINE' : '구조 변형 추천 엔진'}</span>
                  </div>
                  <div className="mp-card-body">
                    <table className="kv-table">
                      <tbody>
                        <tr>
                          <td className="kv-key">{isEn ? 'Full Molecule' : '전체 변형'}</td>
                          <td className="kv-val">32+ SMARTS · ChEMBL MMP</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Site / Region' : '위치/영역'}</td>
                          <td className="kv-val">N-Scan · Exit R-Groups · Linker-Hop</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Diff Highlight' : '변경 시각화'}</td>
                          <td className="kv-val">MCS Substructure Diff SVG</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Export Formats' : '내보내기'}</td>
                          <td className="kv-val">CSV · Multi-SDF · JSON</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">{isEn ? 'MOLPLY SUITE & CHANNEL' : 'MolPly 연동 · 배포 채널'}</span>
                  </div>
                  <div className="mp-card-body">
                    <table className="kv-table">
                      <tbody>
                        <tr>
                          <td className="kv-key">{isEn ? 'Channel' : '현재 채널'}</td>
                          <td className="kv-val">{isDevChannel ? 'DEV (/dev/)' : 'Production (/)'}</td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Live Editor' : '실시간 에디터'}</td>
                          <td className="kv-val">
                            <a href={molplyUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb' }}>
                              MolPly ↗
                            </a>
                          </td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Sister App' : '자매 도구'}</td>
                          <td className="kv-val">
                            <a
                              href="https://sbtimlee-git.github.io/molply-lcms/"
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: '#2563eb' }}
                            >
                              MolPly-LCMS ↗
                            </a>
                          </td>
                        </tr>
                        <tr>
                          <td className="kv-key">{isEn ? 'Repository' : '저장소'}</td>
                          <td className="kv-val">
                            <a
                              href="https://github.com/sbtimlee-git/molply-adme"
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: '#2563eb' }}
                            >
                              sbtimlee-git/molply-adme ↗
                            </a>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="split-2">
                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">
                      {isEn ? 'Local Python Edition — ADMET-AI Deep Learning' : '로컬 Python 버전 — ADMET-AI 딥러닝 엔진'}
                    </span>
                  </div>
                  <div className="mp-card-body">
                    <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#334155', lineHeight: 1.6 }}>
                      {isEn
                        ? 'This web app runs 100% locally in your browser via OpenChemLib OSIRIS + QSAR. For Chemprop-RDKit ADMET-AI deep-learning 25+ endpoints & DrugBank percentiles, run the Python workbench locally:'
                        : '현재 웹 버전은 서버 없이 브라우저 내부(OpenChemLib OSIRIS + QSAR + SMARTS/MMP)에서 100% 실시간 실행됩니다. Chemprop-RDKit 기반 ADMET-AI 딥러닝 25+ 지표 및 DrugBank 백분위가 필요하면 로컬 Python 워크벤치를 실행할 수 있습니다.'}
                    </p>
                    <pre
                      className="mono"
                      style={{
                        background: '#0f172a',
                        color: '#5eead4',
                        padding: 12,
                        borderRadius: 8,
                        fontSize: 11.5,
                        overflowX: 'auto',
                        margin: 0,
                      }}
                    >
{`git clone https://github.com/sbtimlee-git/molply-adme.git
cd molply-adme
uv sync --extra ai
uv run streamlit run src/molply_adme/app.py`}
                    </pre>
                  </div>
                </div>

                <div className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-title">
                      {isEn ? 'DockStudio Co-Optimization & Slides' : 'DockStudio 결합력 동시 최적화 연동'}
                    </span>
                  </div>
                  <div className="mp-card-body">
                    <p style={{ margin: '0 0 8px', fontSize: 12.5, color: '#334155', lineHeight: 1.6 }}>
                      {isEn
                        ? 'Upload the exported molply_adme_candidates.sdf directly into DockStudio batch docking to verify AutoDock Vina affinity (ΔG · LE) alongside ADME.'
                        : '구조 변형 탭에서 다운로드한 molply_adme_candidates.sdf를 DockStudio 배치 도킹에 업로드하면 AutoDock Vina 결합력(ΔG · LE)을 즉시 교차 검증할 수 있습니다.'}
                    </p>
                    <ul style={{ fontSize: 12, color: '#475569', lineHeight: 1.7, paddingLeft: 18, margin: '0 0 12px' }}>
                      <li>
                        <code>uv sync --extra dockstudio</code> → <code>dockstudio_adapter.py</code>
                      </li>
                      <li>{isEn ? 'Auto Vina batch docking for top-K ADME candidates' : 'ADME 상위 Top-K 후보 자동 Vina 배치 도킹 (ΔG & LE)'}</li>
                      <li>{isEn ? 'H-bond contact auto-lock for pharmacophore preservation' : '단백질 H-bond 리간드 원자 자동 보호 (Auto-Lock)'}</li>
                    </ul>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <a className="mp-btn primary" href={PPTX_DOWNLOAD_URL} download>
                        <Download size={13} /> {isEn ? 'Download Slides (.pptx)' : '소개 발표 자료 (.pptx)'}
                      </a>
                      <a
                        className="mp-btn"
                        href="https://github.com/sbtimlee-git/dockstudio"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        DockStudio <ExternalLink size={12} />
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* Full-Screen Drag-and-Drop Overlay (Exact MolPly-LCMS UX) */}
      {isDraggingFile && (
        <div className="mp-drop-overlay">
          <div className="mp-drop-modal">
            <Upload size={34} color="#2563eb" style={{ marginBottom: 10 }} />
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a', marginBottom: 4 }}>
              {isEn ? 'Drop MOL / SDF / SMI File' : 'MOL / SDF / SMI 파일을 여기에 놓으세요'}
            </div>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              {isEn
                ? '100% local parsing in browser — structure loads directly into MolPly-ADME.'
                : '브라우저에서 100% 로컬 처리되어 MolPly-ADME로 즉시 불러옵니다.'}
            </div>
          </div>
        </div>
      )}

      {/* Custom Structural Modification Modal (Live MolPly 2D Drawing) */}
      {customModalSeed && report && (
        <CustomModModal
          baseUrl={molplyUrl}
          parentReport={report}
          seedSmiles={customModalSeed.smiles}
          seedLabel={customModalSeed.label}
          defaultName={
            isEn
              ? `Custom Analog #${customCandidates.length + 1}`
              : `직접 설계 #${customCandidates.length + 1}`
          }
          tpp={tpp}
          ph={ph}
          lang={lang}
          onClose={() => setCustomModalSeed(null)}
          onAdd={handleAddCustomAnalog}
        />
      )}

      {/* Bottom-Right Floating Toast (Exact MolPly-LCMS UX) */}
      {toast && (
        <div className={`mp-toast ${toast.error ? 'error' : ''}`} role="status">
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
};
