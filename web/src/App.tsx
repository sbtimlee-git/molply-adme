import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Crosshair,
  Download,
  FlaskConical,
  Layers,
  Play,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  detectAutoModalityPreset,
  initOclResources,
  predictADME,
  renderDiffSvg,
  renderLiabilitySvg,
  standardizeMolecule,
} from './adme/predictor';
import {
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
import {
  DEFAULT_MOLPLY_URL,
  MolPlyEmbed,
  MolPlyEmbedHandle,
  MolPlyPayload,
} from './components/MolPlyEmbed';
import { MoleculeRegionSelector } from './components/MoleculeRegionSelector';
import { ParetoChart } from './components/ParetoChart';
import { RadarChart } from './components/RadarChart';

interface ExamplePreset {
  label: string;
  name: string;
  smiles: string;
  group: 'small' | 'bro5';
  defaultTpp?: TargetProfilePreset;
  defaultLock?: string;
}

const EXAMPLE_MOLECULES: ExamplePreset[] = [
  {
    label: '키나아제 리드 예시 (hERG · CYP2D6 주의)',
    name: 'Imatinib-like Lead',
    smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1',
    group: 'small',
    defaultTpp: 'oral',
  },
  {
    label: '난용성 지용성 리드 (페닐·t-Bu·Cl)',
    name: 'Lipophilic Lead',
    smiles: 'CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1',
    group: 'small',
    defaultTpp: 'oral',
    defaultLock: 'c1ccc(NC(=O)c2ccccc2)cc1',
  },
  {
    label: '대사 취약 O-Me / 티오펜 리드',
    name: 'Metabolic-Labile Lead',
    smiles: 'COc1ccc(NC(=O)c2cccs2)c(OC)c1',
    group: 'small',
    defaultTpp: 'oral',
  },
  {
    label: '독성 경고 포함 리드 (니트로·아닐린)',
    name: 'Alert-Containing Lead',
    smiles: 'Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1',
    group: 'small',
    defaultTpp: 'oral',
  },
  {
    label: 'CNS 리드 ((S)-Ibuprofen · 카복실산)',
    name: '(S)-Ibuprofen',
    smiles: 'CC(C)Cc1ccc([C@H](C)C(=O)O)cc1',
    group: 'small',
    defaultTpp: 'cns',
  },
  {
    label: '아스피린 (참고 표준)',
    name: 'Aspirin',
    smiles: 'CC(=O)Oc1ccccc1C(=O)O',
    group: 'small',
    defaultTpp: 'oral',
  },
  // ---- Medium-Sized / bRo5 Examples ----
  {
    label: '🧬 PROTAC 예시 (CRBN-PEG3 링커 · MW 704 · RotB 17)',
    name: 'PROTAC-PEG3 Lead',
    smiles: 'O=C1CCC(N2C(=O)c3ccc(NCCOCCOCCOCCNC(=O)c4ccc(Oc5ccc(C#N)c(Cl)c5)cc4)cc3C2=O)C(=O)N1',
    group: 'bro5',
    defaultTpp: 'protac',
  },
  {
    label: '💍 고리형 펩타이드 예시 (18원 매크로사이클 · 노출 NH 4개)',
    name: 'Cyclic Hexapeptide Lead',
    smiles: 'CC(C)C[C@@H]1NC(=O)[C@H](C)NC(=O)[C@H](Cc2ccccc2)N(C)C(=O)[C@@H]2CCCN2C(=O)[C@H](C(C)C)NC(=O)[C@H](Cc2ccc(O)cc2)NC1=O',
    group: 'bro5',
    defaultTpp: 'cyclic_peptide',
  },
  {
    label: '⭕ 매크로사이클 bRo5 리드 (16원 고리 · MW 547)',
    name: 'Macrocycle bRo5 Lead',
    smiles: 'COc1ccc2c(c1)NC(=O)c1cc(OCc3ccccc3)ccc1OCCOCc1cnc(F)c(c1)NC2=O',
    group: 'bro5',
    defaultTpp: 'macrocycle',
  },
];

interface HistoryEntry {
  round: number;
  name: string;
  smiles: string;
  mpo: number;
}

type TabId = 'input' | 'adme' | 'opt' | 'local';

const MOLPLY_URL_STORAGE_KEY = 'molply_adme_molply_url';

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
  const [activeTab, setActiveTab] = useState<TabId>('input');
  const [modalityMode, setModalityMode] = useState<ModalityStandardMode>('auto');
  const [smallPreset, setSmallPreset] = useState<TargetProfilePreset>('oral');
  const [mediumPreset, setMediumPreset] = useState<TargetProfilePreset>('protac');
  const [ph, setPh] = useState<number>(7.4);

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
      if (liveDebounceRef.current !== null) {
        window.clearTimeout(liveDebounceRef.current);
      }
    };
  }, []);

  // Whenever returning to Tab 1 (1. 분자 입력), automatically fit & center the molecule on the visible MolPly canvas!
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

  const displayedCandidates = useMemo(() => {
    if (!optResult) return [];
    return rankAndFilterCandidates(optResult.allCandidates, strategyFilter, sortMode, 20);
  }, [optResult, strategyFilter, sortMode]);

  const displayedOptResult: OptimizationResult | null = useMemo(() => {
    if (!optResult) return null;
    return {
      ...optResult,
      candidates: displayedCandidates,
    };
  }, [optResult, displayedCandidates]);

  const strategyCounts = useMemo(() => {
    const counts: Record<ModificationStrategyGroup, number> = {
      all: optResult?.allCandidates.length ?? 0,
      polar: 0,
      metabolic: 0,
      rigid_3d: 0,
      heteroatom: 0,
      permeability: 0,
      simplify: 0,
    };
    if (optResult) {
      for (const c of optResult.allCandidates) {
        counts[c.strategyGroup] = (counts[c.strategyGroup] ?? 0) + 1;
      }
    }
    return counts;
  }, [optResult]);

  const recordHistory = useCallback((smi: string, name: string, mpo: number) => {
    setHistory((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].smiles === smi) return prev;
      return [...prev.slice(-7), { round: prev.length + 1, name, smiles: smi, mpo }];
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
      exampleDefaultTpp?: TargetProfilePreset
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
        recordHistory(rep.smiles, name, rep.mpoScore);
        if (nextTab) setActiveTab(nextTab);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '유효하지 않은 SMILES입니다.');
      }
    },
    [modalityMode, resolveTppForSmiles, ph, recordHistory]
  );

  // Real-time sync as user draws in live MolPly iframe (debounced to keep drawing smooth)
  const handleMolplyLiveChange = useCallback(
    (payload: MolPlyPayload) => {
      const smi = payload.smiles?.trim();
      if (!smi) return;
      try {
        const { canonicalSmiles } = standardizeMolecule(smi);
        // Ignore echo events (e.g. from recenter() or initial load) when canonical structure hasn't changed
        if (canonicalSmiles === currentSmilesRef.current) {
          return;
        }
      } catch {
        // Ignore transient invalid drawing states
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

  // Explicit Apply/Export click inside MolPly iframe -> record history & jump to ADME tab
  const handleMolplyExport = useCallback(
    (payload: MolPlyPayload) => {
      if (!payload.smiles?.trim()) return;
      applyMolecule(payload.smiles.trim(), payload.name || 'MolPly Molecule', false, 'adme');
    },
    [applyMolecule]
  );

  // Clicking "ADME 분석 실행" on Tab 1: only push to MolPly if user manually typed a different SMILES in the text box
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

  const handleSelectRegion = useCallback((atoms: number[]) => {
    setSelectedAtomIndices(atoms);
    setStrategyFilter('all');
    setCompareRank(1);
    if (atoms.length > 0) {
      setSortMode('diverse');
    }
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

  const handleCopy = async (smi: string) => {
    try {
      await navigator.clipboard.writeText(smi);
      setCopiedSmi(smi);
      setTimeout(() => setCopiedSmi((cur) => (cur === smi ? null : cur)), 1400);
    } catch {
      // ignore
    }
  };

  const comparedCand = useMemo(() => {
    if (displayedCandidates.length === 0) return null;
    return displayedCandidates.find((c) => c.rank === compareRank) ?? displayedCandidates[0];
  }, [displayedCandidates, compareRank]);

  const bro5Mode = isBro5Preset(tpp);
  const autoIsBro5 = isBro5Preset(autoDetectedTpp);

  const renderModalityStandardBar = () => (
    <div className="modality-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: '#0f172a' }}>📐 ADME 해석 기준:</span>
        <div className="modality-seg-group" role="group" aria-label="저분자 중분자 기준 선택">
          <button
            type="button"
            className={`modality-seg-btn ${modalityMode === 'auto' ? 'active-auto' : ''}`}
            onClick={() => handleSwitchModalityMode('auto')}
            title="분자량(MW)과 고리 크기(매크로사이클)를 분석해 저분자/중분자 기준을 자동으로 전환합니다"
          >
            🔄 자동 판별
          </button>
          <button
            type="button"
            className={`modality-seg-btn ${modalityMode === 'small' ? 'active-small' : ''}`}
            onClick={() => handleSwitchModalityMode('small')}
            title="항상 저분자(Small Molecule · Lipinski Ro5 / CNS / 고용해도) 기준으로 해석합니다"
          >
            💊 저분자 기준 (Ro5)
          </button>
          <button
            type="button"
            className={`modality-seg-btn ${modalityMode === 'medium' ? 'active-medium' : ''}`}
            onClick={() => handleSwitchModalityMode('medium')}
            title="항상 중분자(PROTAC · 고리형 펩타이드 · 매크로사이클 bRo5) 기준으로 해석합니다"
          >
            🧬 중분자 기준 (bRo5)
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {modalityMode === 'small' && (
          <select
            className="adme-select"
            style={{ width: 'auto', padding: '5px 10px', fontSize: 12, fontWeight: 700 }}
            value={smallPreset}
            onChange={(e) => {
              setSmallPreset(e.target.value as TargetProfilePreset);
              setSelectedCats([]);
            }}
            aria-label="저분자 세부 프로파일"
          >
            {SMALL_MOLECULE_PRESETS.map((k) => (
              <option key={k} value={k}>
                세부: {TPP_LABELS[k]}
              </option>
            ))}
          </select>
        )}
        {modalityMode === 'medium' && (
          <select
            className="adme-select"
            style={{ width: 'auto', padding: '5px 10px', fontSize: 12, fontWeight: 700 }}
            value={mediumPreset}
            onChange={(e) => {
              setMediumPreset(e.target.value as TargetProfilePreset);
              setSelectedCats([]);
            }}
            aria-label="중분자 세부 프로파일"
          >
            {MEDIUM_MOLECULE_PRESETS.map((k) => (
              <option key={k} value={k}>
                세부: {TPP_LABELS[k]}
              </option>
            ))}
          </select>
        )}
        <span className={`pill ${bro5Mode ? 'pill-purple' : 'pill-blue'}`} style={{ fontSize: 12 }}>
          현재 적용: {bro5Mode ? '🧬 중분자' : '💊 저분자'} · {TPP_SHORT_LABELS[tpp]}
          {modalityMode === 'auto' ? ' (자동)' : ' (수동 고정)'}
          {report ? ` · MW ${report.physchem.mw.toFixed(1)}` : ''}
        </span>
      </div>
    </div>
  );

  return (
    <div className="adme-page">
      {/* Top Header */}
      <header className="adme-topbar">
        <div className="adme-brand">
          <h1>
            <FlaskConical size={22} color="#5eead4" />
            MolPly-ADME
          </h1>
          <p>
            MolPly 2D 실시간 연동 · 저분자(Ro5) &amp; 중분자(PROTAC·고리형 펩타이드·매크로사이클 bRo5) ADME(+Tox) · 위치/영역 지정 구조 변형 추천
          </p>
        </div>
        <div className="adme-top-actions">
          <select
            className="adme-top-select"
            value={modalityMode}
            onChange={(e) => handleSwitchModalityMode(e.target.value as ModalityStandardMode)}
            title="저분자 / 중분자 기준 모드"
          >
            <option value="auto">기준: 🔄 자동 판별 ({bro5Mode ? '중분자' : '저분자'})</option>
            <option value="small">기준: 💊 저분자 고정 (Ro5)</option>
            <option value="medium">기준: 🧬 중분자 고정 (bRo5)</option>
          </select>
          <select
            className="adme-top-select"
            value={tpp}
            onChange={(e) => handleSelectExplicitTpp(e.target.value as TargetProfilePreset)}
            title="세부 목표 모달리티 / 프로파일 (TPP)"
          >
            <optgroup label="저분자 기준 (Small Molecule · Ro5)">
              <option value="oral">TPP: {TPP_LABELS.oral}</option>
              <option value="cns">TPP: {TPP_LABELS.cns}</option>
              <option value="high_solubility">TPP: {TPP_LABELS.high_solubility}</option>
            </optgroup>
            <optgroup label="중분자 기준 (Medium-Sized · bRo5)">
              <option value="protac">TPP: {TPP_LABELS.protac}</option>
              <option value="cyclic_peptide">TPP: {TPP_LABELS.cyclic_peptide}</option>
              <option value="macrocycle">TPP: {TPP_LABELS.macrocycle}</option>
            </optgroup>
          </select>
          <select
            className="adme-top-select"
            value={ph}
            onChange={(e) => setPh(Number(e.target.value))}
            title="생리적 pH"
          >
            <option value={7.4}>생리적 pH 7.4</option>
            <option value={6.5}>장내 pH 6.5</option>
            <option value={5.0}>약산성 pH 5.0</option>
          </select>
          <a
            className="adme-top-link"
            href="https://github.com/sbtimlee-git/molply-adme"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub ↗
          </a>
        </div>
      </header>

      <main className="adme-shell">
        {/* Optimization History Bar */}
        {history.length > 0 && (
          <div className="history-bar">
            <span style={{ fontWeight: 700, color: '#475569' }}>🧬 DMTA 히스토리:</span>
            {history.map((h) => (
              <button
                key={`${h.round}_${h.smiles}`}
                type="button"
                className="cat-chip"
                onClick={() => applyMolecule(h.smiles, h.name, true)}
              >
                R{h.round} · {h.name} (MPO {h.mpo.toFixed(1)})
              </button>
            ))}
          </div>
        )}

        {/* Mismatch Notice Banner when user manually locked Small vs Medium opposite to molecule structure */}
        {report && modalityMode === 'medium' && !autoIsBro5 && (
          <div className="bro5-banner">
            <div>
              <strong>💡 저분자 구조 감지 (MW {report.physchem.mw.toFixed(1)} Da):</strong> 현재 수동으로{' '}
              <strong>중분자 기준({TPP_SHORT_LABELS[tpp]})</strong>이 선택되어 있습니다. 저분자 기준으로 전환할까요?
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="adme-btn primary"
                style={{ padding: '5px 11px', fontSize: 12 }}
                onClick={() => handleSwitchModalityMode('small')}
              >
                💊 저분자 기준 (Ro5)으로 전환
              </button>
              <button
                type="button"
                className="adme-btn"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => handleSwitchModalityMode('auto')}
              >
                🔄 자동 판별 켜기
              </button>
            </div>
          </div>
        )}

        {report && modalityMode === 'small' && autoIsBro5 && (
          <div className="bro5-banner">
            <div>
              <strong>💡 중분자(bRo5) 구조 감지 (MW {report.physchem.mw.toFixed(1)} Da):</strong> 현재 수동으로{' '}
              <strong>저분자 기준({TPP_SHORT_LABELS[tpp]})</strong>이 선택되어 있습니다. 중분자 기준으로 전환할까요?
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="adme-btn primary"
                style={{ padding: '5px 11px', fontSize: 12 }}
                onClick={() => handleSwitchModalityMode('medium')}
              >
                🧬 중분자 기준 ({TPP_SHORT_LABELS[autoDetectedTpp]})으로 전환
              </button>
              <button
                type="button"
                className="adme-btn"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => handleSwitchModalityMode('auto')}
              >
                🔄 자동 판별 켜기
              </button>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <nav className="adme-tabs">
          <button
            type="button"
            className={`adme-tab ${activeTab === 'input' ? 'active' : ''}`}
            onClick={() => setActiveTab('input')}
          >
            1. 분자 입력 (MolPly)
          </button>
          <button
            type="button"
            className={`adme-tab ${activeTab === 'adme' ? 'active' : ''}`}
            onClick={() => setActiveTab('adme')}
          >
            <Activity size={15} />
            2. ADME(+T) 예측 &amp; 진단
            {report && (
              <span className={`pill ${report.mpoScore >= 75 ? 'pill-green' : report.mpoScore >= 58 ? 'pill-amber' : 'pill-red'}`}>
                MPO {report.mpoScore.toFixed(1)}
              </span>
            )}
            <span className={`pill ${bro5Mode ? 'pill-purple' : 'pill-blue'}`}>
              {bro5Mode ? TPP_SHORT_LABELS[tpp] : '저분자 Ro5'}
            </span>
          </button>
          <button
            type="button"
            className={`adme-tab ${activeTab === 'opt' ? 'active' : ''}`}
            onClick={() => setActiveTab('opt')}
          >
            <Sparkles size={15} />
            3. 위치/영역 지정 &amp; 구조 변형 추천
            {optResult && (
              <span className="pill pill-purple">{optResult.totalGenerated}건</span>
            )}
          </button>
          <button
            type="button"
            className={`adme-tab ${activeTab === 'local' ? 'active' : ''}`}
            onClick={() => setActiveTab('local')}
          >
            <Wrench size={15} />
            4. ADMET-AI / DockStudio 확장
          </button>
        </nav>

        {errorMsg && (
          <div className="issue-card fail" style={{ marginBottom: 14 }}>
            <strong>오류:</strong> {errorMsg}
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 1: LIVE MOLPLY IFRAME INPUT (kept full-size offscreen)      */}
        {/* =============================================================== */}
        <div className={activeTab === 'input' ? '' : 'tab-keepalive-hidden'}>
          <div className="adme-card" style={{ marginBottom: 12 }}>
            {renderModalityStandardBar()}

            <div className="adme-controls-row" style={{ marginBottom: 4 }}>
              <div className="adme-field">
                <label>예시 리드 분자 불러오기 (저분자 · PROTAC · 고리형 펩타이드 · 매크로사이클)</label>
                <select
                  className="adme-select"
                  value={selectedExampleName}
                  onChange={(e) => {
                    const found = EXAMPLE_MOLECULES.find((m) => m.name === e.target.value);
                    if (found) {
                      setLockedSmarts(found.defaultLock ?? '');
                      applyMolecule(found.smiles, found.name, true, undefined, found.name, found.defaultTpp);
                    }
                  }}
                >
                  <option value="">(직접 그린 구조)</option>
                  <optgroup label="저분자 예시 (Small Molecule · Ro5)">
                    {EXAMPLE_MOLECULES.filter((ex) => ex.group === 'small').map((ex) => (
                      <option key={ex.name} value={ex.name}>
                        {ex.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="중분자 예시 (PROTAC · Cyclic Peptide · Macrocycle bRo5)">
                    {EXAMPLE_MOLECULES.filter((ex) => ex.group === 'bro5').map((ex) => (
                      <option key={ex.name} value={ex.name}>
                        {ex.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div className="adme-field">
                <label>현재 활성 SMILES (MolPly 캔버스 편집 시 실시간 동기화 · 직접 입력 가능)</label>
                <input
                  className="adme-input mono"
                  value={smilesDraft}
                  onChange={(e) => setSmilesDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRunFromDraft();
                  }}
                  placeholder="SMILES 입력 후 Enter..."
                />
              </div>

              <button
                type="button"
                className="adme-btn primary"
                onClick={handleRunFromDraft}
              >
                <Play size={15} />
                ADME 분석 실행
              </button>
            </div>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              💡 상단에서 <strong>🔄 자동 판별 / 💊 저분자 기준(Ro5) / 🧬 중분자 기준(bRo5)</strong>을 직접 선택할 수 있습니다. 자동 판별 모드에서는 중분자 예시를 본 뒤 저분자를 새로 그리면 즉시 <strong>저분자 기준(Ro5)</strong>으로 자동 전환됩니다.
            </div>
          </div>

          <MolPlyEmbed
            ref={molplyRef}
            baseUrl={molplyUrl}
            onBaseUrlChange={handleMolplyUrlChange}
            initialSmiles={EXAMPLE_MOLECULES[0].smiles}
            initialName={EXAMPLE_MOLECULES[0].name}
            onLiveChange={handleMolplyLiveChange}
            onExport={handleMolplyExport}
          />
        </div>

        {/* =============================================================== */}
        {/* TAB 2: ADME(+TOX) PREDICTION & DIAGNOSIS                        */}
        {/* =============================================================== */}
        {activeTab === 'adme' && report && (
          <div>
            {renderModalityStandardBar()}

            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">종합 ADME MPO ({TPP_SHORT_LABELS[tpp]})</div>
                <div className="kpi-val" style={{ color: report.mpoScore >= 75 ? '#059669' : report.mpoScore >= 58 ? '#d97706' : '#dc2626' }}>
                  {report.mpoScore.toFixed(1)}점
                </div>
                <div className="kpi-sub">0–100 모달리티 맞춤 지표</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">{report.physchem.modalityRuleName}</div>
                <div
                  className="kpi-val"
                  style={{ color: report.physchem.modalityRulePass ? '#059669' : '#dc2626' }}
                >
                  {report.physchem.modalityRulePass
                    ? 'Pass'
                    : `${report.physchem.modalityRuleViolations} 위반`}
                </div>
                <div className="kpi-sub">
                  MW {report.physchem.mw.toFixed(1)} ·{' '}
                  {bro5Mode
                    ? `AbbVie MPS ${report.physchem.abbvieMps}`
                    : `Veber ${report.physchem.veberPass ? 'Pass' : 'Fail'}`}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">cLogP / LogD7.4</div>
                <div className="kpi-val">{report.physchem.clogp.toFixed(2)}</div>
                <div className="kpi-sub">LogD7.4 추정 {report.physchem.logd74.toFixed(2)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">수용해도 (LogS)</div>
                <div className="kpi-val">{report.endpoints.solubility_logs.value.toFixed(2)}</div>
                <div className="kpi-sub">OSIRIS {report.physchem.osirisLogS} · ESOL {report.physchem.esolLogS}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  {tpp === 'protac'
                    ? 'PROTAC MPO / RotB'
                    : tpp === 'cyclic_peptide'
                    ? 'Cyclic Peptide 지수'
                    : bro5Mode
                    ? 'AbbVie MPS / RotB'
                    : 'QED / SA Score'}
                </div>
                <div className="kpi-val">
                  {tpp === 'protac'
                    ? `${report.physchem.protacMpoScore.toFixed(1)} / 6`
                    : tpp === 'cyclic_peptide'
                    ? `${report.physchem.cyclicPeptideScore.toFixed(1)} / 6`
                    : bro5Mode
                    ? report.physchem.abbvieMps.toFixed(1)
                    : report.physchem.qed.toFixed(2)}
                </div>
                <div className="kpi-sub">
                  {bro5Mode
                    ? `RotB ${report.physchem.rotatableBonds} · SA ${report.physchem.saScore.toFixed(1)}`
                    : `합성 난이도 SA ${report.physchem.saScore.toFixed(2)}`}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  {bro5Mode ? 'TPSA / HBD (노출 NH)' : `pH ${report.physchem.ph} 순전하`}
                </div>
                <div className="kpi-val">
                  {bro5Mode
                    ? `${report.physchem.tpsa.toFixed(0)} Å²`
                    : report.physchem.netChargePh74 > 0
                    ? `+${report.physchem.netChargePh74}`
                    : report.physchem.netChargePh74}
                </div>
                <div className="kpi-sub">
                  {bro5Mode
                    ? `HBD ${report.physchem.hbd} · 노출 NH ${report.physchem.exposedAmideNH}개`
                    : `CNS MPO ${report.physchem.cnsMpoScore.toFixed(1)} / 6.0`}
                </div>
              </div>
            </div>

            {/* Dedicated Medium-Sized Drug (bRo5 / PROTAC / Cyclic Peptide / Macrocycle) Evaluation Card — shown ONLY when Medium-Sized standard is active */}
            {bro5Mode && (
              <div className="bro5-panel">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Layers size={16} color="#4f46e5" />
                    중분자 (bRo5) 모달리티 평가 — {report.physchem.modalityRuleName}
                  </h3>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(['protac', 'cyclic_peptide', 'macrocycle'] as TargetProfilePreset[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`cat-chip ${tpp === preset ? 'selected' : ''}`}
                        style={{ padding: '4px 10px', fontSize: 11.5 }}
                        onClick={() => handleSelectExplicitTpp(preset)}
                      >
                        {TPP_SHORT_LABELS[preset]}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="cat-chip"
                      style={{ padding: '4px 10px', fontSize: 11.5 }}
                      onClick={() => handleSwitchModalityMode('small')}
                    >
                      💊 저분자 Ro5로 전환
                    </button>
                  </div>
                </div>

                <div className="bro5-metrics-grid">
                  <div className="bro5-metric-box">
                    <div className="bro5-metric-label">최대 고리 / 매크로사이클</div>
                    <div className="bro5-metric-val">
                      {report.physchem.largestRingSize}원 {report.physchem.isMacrocycle ? '⭕' : ''}
                    </div>
                    <div className="kpi-sub">
                      {report.physchem.isMacrocycle ? '매크로사이클 (≥12원)' : '비매크로사이클'}
                    </div>
                  </div>
                  <div className="bro5-metric-box">
                    <div className="bro5-metric-label">AbbVie MPS (bRo5 경구)</div>
                    <div
                      className="bro5-metric-val"
                      style={{ color: report.physchem.abbvieMps <= 14 ? '#059669' : report.physchem.abbvieMps <= 18 ? '#d97706' : '#dc2626' }}
                    >
                      {report.physchem.abbvieMps.toFixed(1)}
                    </div>
                    <div className="kpi-sub">권장 ≤ 14 (|LogD-3|+Ar+RotB)</div>
                  </div>
                  <div className="bro5-metric-box">
                    <div className="bro5-metric-label">회전 결합 / HBD</div>
                    <div className="bro5-metric-val">
                      RotB {report.physchem.rotatableBonds} · HBD {report.physchem.hbd}
                    </div>
                    <div className="kpi-sub">TPSA {report.physchem.tpsa.toFixed(1)} Å² · HBA {report.physchem.hba}</div>
                  </div>
                  <div className="bro5-metric-box">
                    <div className="bro5-metric-label">아마이드 N-Me / 노출 NH</div>
                    <div className="bro5-metric-val">
                      {report.physchem.nMethylAmideCount}/{report.physchem.amideBondCount} N-Me
                    </div>
                    <div className="kpi-sub">노출 아마이드 NH: {report.physchem.exposedAmideNH}개</div>
                  </div>
                  <div className="bro5-metric-box">
                    <div className="bro5-metric-label">PROTAC / Peptide 지수</div>
                    <div className="bro5-metric-val">
                      {report.physchem.protacMpoScore.toFixed(1)} / {report.physchem.cyclicPeptideScore.toFixed(1)}
                    </div>
                    <div className="kpi-sub">6.0 만점 (PROTAC / Cyclic)</div>
                  </div>
                </div>

                <div className="bro5-rule-pills">
                  {Object.entries(report.physchem.modalityRuleDetails).map(([ruleLabel, ok]) => (
                    <span key={ruleLabel} className={`pill ${ok ? 'pill-green' : 'pill-red'}`}>
                      {ok ? '✓' : '✕'} {ruleLabel}
                    </span>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: '#334155' }}>
                  <strong>카멜레온성 / 구조적 유연성 해석:</strong> {report.physchem.chameleonicityNote}
                </div>
              </div>
            )}

            <div className="two-col">
              <div className="adme-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 15 }}>🔬 2D 취약 부위 하이라이트</h3>
                  <span className="mono" style={{ fontSize: 11.5, color: '#64748b' }}>
                    {report.physchem.formula} · MW {report.physchem.mw.toFixed(1)}
                  </span>
                </div>
                <div
                  style={{ display: 'flex', justifyContent: 'center', background: '#fff', border: '1px solid #f1f5f9', borderRadius: 8, padding: 8 }}
                  dangerouslySetInnerHTML={{ __html: renderLiabilitySvg(report, 420, 240) }}
                />
                <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 8 }}>
                  범례: 🟥 PAINS/Brenk 독성기 · 🟪 hERG 염기성 아민 중심 · 🟧 CYP 대사 취약 부위(Soft Spot)
                </div>

                {/* OSIRIS Fragment Toxicity Strip */}
                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                    OSIRIS 프래그먼트 독성 (OpenChemLib 내장 · Drug-Likeness: {report.physchem.druglikeness.toFixed(2)})
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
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
                        className={`pill ${lvl === 'high' ? 'pill-red' : lvl === 'low' ? 'pill-amber' : 'pill-green'}`}
                      >
                        {lbl}: {lvl === 'none' ? '양호' : lvl === 'low' ? '주의' : '위험'}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="adme-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <h3 style={{ margin: 0, fontSize: 15 }}>📊 6축 ADME 프로파일 레이더</h3>
                  <button
                    type="button"
                    className="adme-btn primary"
                    style={{ padding: '6px 12px', fontSize: 12 }}
                    onClick={() => setActiveTab('opt')}
                  >
                    <Crosshair size={14} /> 위치 지정 변형 탐색 →
                  </button>
                </div>
                <RadarChart parent={report} />
              </div>
            </div>

            {/* Automated Bottleneck Diagnosis */}
            <div className="adme-card" style={{ marginBottom: 16 }}>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={17} color="#d97706" />
                자동 병목 진단 ({report.issues.length}건 · {TPP_SHORT_LABELS[tpp]} 기준)
              </h3>
              {report.issues.length === 0 ? (
                <div style={{ color: '#059669', fontWeight: 700, fontSize: 13 }}>
                  ✅ 선택한 목표 프로파일({TPP_SHORT_LABELS[tpp]}) 기준에서 주요 ADME/독성 병목이 탐지되지 않았습니다!
                </div>
              ) : (
                report.issues.map((iss, idx) => (
                  <div key={`${iss.bottleneckKey}_${idx}`} className={`issue-card ${iss.severity}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong>
                          {iss.severity === 'fail' ? '🔴' : '🟠'} {iss.title}
                        </strong>
                        <span className="pill pill-slate">{BOTTLENECK_LABELS[iss.bottleneckKey]}</span>
                      </div>
                      {iss.atomIndices.length > 0 && (
                        <button
                          type="button"
                          className="adme-btn primary"
                          style={{ padding: '4px 10px', fontSize: 11.5 }}
                          onClick={() => handleJumpToRegionOpt(iss.atomIndices)}
                        >
                          <Crosshair size={12} /> 이 부위 선택 후 변형 →
                        </button>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: '#334155' }}>{iss.detail}</div>
                    <div style={{ fontSize: 12, color: '#0f766e', fontWeight: 600, marginTop: 4 }}>
                      💡 추천 전략: {iss.recommendation}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Full Endpoint Table */}
            <div className="adme-card">
              <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>
                📋 전체 ADME(+Tox) 예측 상세표 ({bro5Mode ? 'bRo5 보정 ' : ''}OpenChemLib OSIRIS + QSAR 엔진)
              </h3>
              <div style={{ overflowX: 'auto' }}>
                <table className="adme-table">
                  <thead>
                    <tr>
                      <th>분류</th>
                      <th>지표</th>
                      <th>예측값</th>
                      <th>단위</th>
                      <th>권장 기준 ({TPP_SHORT_LABELS[tpp]})</th>
                      <th>판정</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.values(report.endpoints).map((ep) => (
                      <tr key={ep.key}>
                        <td>{ep.category}</td>
                        <td style={{ fontWeight: 600 }}>{ep.label}</td>
                        <td className="mono" style={{ fontWeight: 700 }}>{ep.value}</td>
                        <td style={{ color: '#64748b' }}>{ep.unit}</td>
                        <td style={{ color: '#64748b' }}>{ep.idealRange}</td>
                        <td>
                          <span className={`pill ${ep.status === 'pass' ? 'pill-green' : ep.status === 'warn' ? 'pill-amber' : 'pill-red'}`}>
                            {ep.status === 'pass' ? '양호' : ep.status === 'warn' ? '주의' : '위험'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 3: SITE/REGION-TARGETED STRUCTURAL MODIFICATIONS            */}
        {/* =============================================================== */}
        {activeTab === 'opt' && report && optResult && displayedOptResult && (
          <div>
            {/* Interactive 2D Site / Region Selector */}
            <MoleculeRegionSelector
              report={report}
              selectedAtoms={selectedAtomIndices}
              selectionMode={selectionMode}
              topology={optResult.regionTopology}
              onChangeSelectedAtoms={handleSelectRegion}
              onChangeMode={(mode) => {
                setSelectionMode(mode);
                setStrategyFilter('all');
                setCompareRank(1);
              }}
            />

            {/* Optimization Controls */}
            <div className="adme-card" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>
                  🧬 맞춤형 구조 변형 추천 ({selectionMode === 'modify' && selectedAtomIndices.length > 0 ? '지정 위치·영역 집중 변형' : '전체 분자 SMARTS + ChEMBL MMP + bRo5'})
                </h3>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="adme-btn"
                    onClick={() =>
                      downloadTextFile(exportCandidatesToCsv(displayedOptResult), 'molply_adme_candidates.csv', 'text/csv;charset=utf-8')
                    }
                  >
                    <Download size={14} /> CSV
                  </button>
                  <button
                    type="button"
                    className="adme-btn blue"
                    onClick={() =>
                      downloadTextFile(exportCandidatesToSdf(displayedOptResult), 'molply_adme_candidates.sdf', 'chemical/x-mdl-sdfile')
                    }
                    title="DockStudio 배치 도킹 탭에 바로 업로드 가능한 다중 레코드 SDF"
                  >
                    <Download size={14} /> SDF (DockStudio 호환)
                  </button>
                </div>
              </div>

              {(selectionMode === 'lock' || selectedAtomIndices.length === 0) && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                    집중 개선 병목 선택 (자동 진단 병목 기본 선택)
                  </div>
                  <div className="cat-chip-row">
                    {(Object.keys(BOTTLENECK_LABELS) as BottleneckKey[]).map((k) => {
                      const active = effectiveCats.includes(k);
                      return (
                        <button
                          key={k}
                          type="button"
                          className={`cat-chip ${active ? 'selected' : ''}`}
                          onClick={() => handleToggleCat(k)}
                        >
                          {BOTTLENECK_LABELS[k]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 12, alignItems: 'end' }}>
                <div className="adme-field">
                  <label>추가 핵심 골격 고정 SMARTS / SMILES (선택 · Scaffold Lock)</label>
                  <input
                    className="adme-input mono"
                    value={lockedSmarts}
                    onChange={(e) => setLockedSmarts(e.target.value)}
                    placeholder="예: c1ccc(NC(=O)c2ccccc2)cc1 (아마이드 코어 보호)"
                  />
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 600, paddingBottom: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={includeMmp} onChange={(e) => setIncludeMmp(e.target.checked)} />
                  📊 실측 MMP 바이오아이소스터 포함
                </label>
              </div>

              <div style={{ marginTop: 10, fontSize: 12.5, color: '#334155', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <span>
                  총 <strong>{optResult.totalGenerated}개</strong> 유효 변형 생성 → 현재 필터{' '}
                  <strong>{displayedCandidates.length}개</strong> 표시 ({optResult.elapsedMs}ms · Parent MPO{' '}
                  <strong>{optResult.parent.mpoScore.toFixed(1)}</strong> · {TPP_SHORT_LABELS[tpp]})
                </span>
              </div>
            </div>

            {/* Strategy Diversity Filter & Sort Bar */}
            {optResult.allCandidates.length > 0 && (
              <div className="strategy-filter-bar">
                <div className="cat-chip-row">
                  {(Object.keys(STRATEGY_GROUP_LABELS) as ModificationStrategyGroup[]).map((grp) => {
                    const cnt = strategyCounts[grp] ?? 0;
                    if (grp !== 'all' && cnt === 0) return null;
                    return (
                      <button
                        key={grp}
                        type="button"
                        className={`strategy-chip ${strategyFilter === grp ? 'active' : ''}`}
                        onClick={() => {
                          setStrategyFilter(grp);
                          setCompareRank(1);
                        }}
                      >
                        {STRATEGY_GROUP_LABELS[grp]} ({cnt})
                      </button>
                    );
                  })}
                </div>

                <select
                  className="adme-select"
                  style={{ width: 'auto', padding: '5px 10px', fontSize: 12 }}
                  value={sortMode}
                  onChange={(e) => {
                    setSortMode(e.target.value as CandidateSortMode);
                    setCompareRank(1);
                  }}
                >
                  <option value="diverse">정렬: 다양성 균형 추천 (전략별 골고루)</option>
                  <option value="mpo">정렬: 종합 ADME MPO 높은 순</option>
                  <option value="solubility">정렬: 수용해도(LogS) 개선 순</option>
                  <option value="permeability">정렬: 투과도 (HBD↓ · Caco-2↑) 순</option>
                  <option value="rigid">정렬: 링커 강직화 (MPS↓ · RotB↓) 순</option>
                </select>
              </div>
            )}

            {displayedCandidates.length === 0 ? (
              <div className="adme-card" style={{ textAlign: 'center', padding: 30, color: '#64748b' }}>
                현재 선택한 영역/제약 조건에서 생성된 변형 후보가 없습니다. 다른 원자·영역을 선택하거나 잠금/필터 조건을 완화해 보세요.
              </div>
            ) : (
              <>
                <div className="two-col">
                  <div className="adme-card">
                    <h4 style={{ margin: '0 0 6px', fontSize: 14 }}>
                      📈 Pareto 분포: ADME MPO vs 합성 난이도 (점 클릭 시 우측 레이더 비교)
                    </h4>
                    <ParetoChart
                      opt={displayedOptResult}
                      selectedRank={comparedCand?.rank}
                      onSelectCandidate={(c) => setCompareRank(c.rank)}
                    />
                  </div>
                  <div className="adme-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <h4 style={{ margin: 0, fontSize: 14 }}>📊 Parent vs 추천 후보 비교</h4>
                      <select
                        className="adme-select"
                        style={{ width: 'auto', maxWidth: 260, padding: '4px 8px', fontSize: 12 }}
                        value={comparedCand?.rank ?? 1}
                        onChange={(e) => setCompareRank(Number(e.target.value))}
                      >
                        {displayedCandidates.map((c) => (
                          <option key={c.rank} value={c.rank}>
                            #{c.rank} {c.ruleName} ({c.deltaMpo >= 0 ? '+' : ''}
                            {c.deltaMpo.toFixed(1)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <RadarChart parent={optResult.parent} compare={comparedCand?.report} />
                  </div>
                </div>

                <h3 style={{ margin: '8px 0 10px', fontSize: 15 }}>
                  🏆 추천 구조 변형 예시 ({displayedCandidates.length}건 · 초록색 하이라이트 = MCS Diff 신규 변경/도입 부위)
                </h3>

                {displayedCandidates.map((cand) => (
                  <div key={`${cand.rank}_${cand.ruleId}_${cand.smiles}`} className="cand-card">
                    <div
                      className="cand-svg-box"
                      dangerouslySetInnerHTML={{ __html: renderDiffSvg(optResult.parent.smiles, cand.smiles, 280, 170) }}
                    />

                    <div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                        <strong style={{ fontSize: 14 }}>
                          #{cand.rank} {cand.ruleName}
                        </strong>
                        <span className="pill pill-slate">{STRATEGY_GROUP_LABELS[cand.strategyGroup]}</span>
                        <span className="pill pill-blue">{cand.strategyTag}</span>
                        {cand.mmpEvidence && (
                          <span className="pill pill-purple">
                            📊 MMP N={cand.mmpEvidence.pairCount.toLocaleString()} · 중앙 ΔLogP{' '}
                            {cand.mmpEvidence.medianDeltaLogP >= 0 ? '+' : ''}
                            {cand.mmpEvidence.medianDeltaLogP.toFixed(2)} / ΔLogS{' '}
                            {cand.mmpEvidence.medianDeltaLogS >= 0 ? '+' : ''}
                            {cand.mmpEvidence.medianDeltaLogS.toFixed(2)}
                          </span>
                        )}
                        <strong style={{ color: cand.deltaMpo >= 0 ? '#059669' : '#dc2626', fontSize: 13.5 }}>
                          MPO {cand.report.mpoScore.toFixed(1)} ({cand.deltaMpo >= 0 ? '+' : ''}
                          {cand.deltaMpo.toFixed(1)})
                        </strong>
                      </div>

                      <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>{cand.rationale}</div>

                      {(cand.improvedTags.length > 0 || cand.tradeoffTags.length > 0) && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6 }}>
                          {cand.improvedTags.map((t) => (
                            <span key={t} className="pill pill-green">✓ {t}</span>
                          ))}
                          {cand.tradeoffTags.map((t) => (
                            <span key={t} className="pill pill-amber">⚠ {t}</span>
                          ))}
                        </div>
                      )}

                      <div className="mono" style={{ fontSize: 11.5, color: '#334155', marginBottom: 6 }}>
                        MW {cand.report.physchem.mw.toFixed(1)} · cLogP {cand.report.physchem.clogp.toFixed(2)} ({cand.deltaMetrics.cLogP >= 0 ? '+' : ''}{cand.deltaMetrics.cLogP.toFixed(2)}) ·{' '}
                        LogS {cand.report.endpoints.solubility_logs.value.toFixed(2)} ({cand.deltaMetrics.LogS >= 0 ? '+' : ''}{cand.deltaMetrics.LogS.toFixed(2)}) ·{' '}
                        {bro5Mode ? (
                          <>
                            TPSA {cand.report.physchem.tpsa.toFixed(0)} ({cand.deltaMetrics.TPSA >= 0 ? '+' : ''}{cand.deltaMetrics.TPSA.toFixed(0)}) ·{' '}
                            HBD {cand.report.physchem.hbd} ({cand.deltaMetrics.HBD >= 0 ? '+' : ''}{cand.deltaMetrics.HBD}) ·{' '}
                            RotB {cand.report.physchem.rotatableBonds} ({cand.deltaMetrics.RotB >= 0 ? '+' : ''}{cand.deltaMetrics.RotB}) ·{' '}
                            MPS {cand.report.physchem.abbvieMps.toFixed(1)} ·{' '}
                          </>
                        ) : (
                          <>
                            hERG {cand.report.endpoints.herg.value.toFixed(2)} ({cand.deltaMetrics.hERG >= 0 ? '+' : ''}{cand.deltaMetrics.hERG.toFixed(2)}) ·{' '}
                            CYP2D6 {cand.report.endpoints.cyp2d6_inh.value.toFixed(2)} ·{' '}
                          </>
                        )}
                        SA {cand.report.physchem.saScore.toFixed(2)} · 유사도 {cand.similarityToParent.toFixed(2)}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <code
                          className="mono"
                          style={{
                            fontSize: 11,
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            padding: '3px 7px',
                            borderRadius: 6,
                            wordBreak: 'break-all',
                          }}
                        >
                          {cand.smiles}
                        </code>
                        <button
                          type="button"
                          className="adme-btn"
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          onClick={() => handleCopy(cand.smiles)}
                        >
                          {copiedSmi === cand.smiles ? <Check size={12} color="#059669" /> : <Copy size={12} />}
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <button
                        type="button"
                        className="adme-btn primary"
                        onClick={() => {
                          applyMolecule(cand.smiles, `R${history.length + 1}_${cand.ruleId}`, true, 'input');
                        }}
                      >
                        ✏️ MolPly로 수정
                      </button>
                      <button
                        type="button"
                        className="adme-btn"
                        onClick={() => setCompareRank(cand.rank)}
                      >
                        📊 레이더 비교
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 4: LOCAL PYTHON EDITION (ADMET-AI & DOCKSTUDIO)             */}
        {/* =============================================================== */}
        {activeTab === 'local' && (
          <div className="two-col">
            <div className="adme-card">
              <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>🧠 로컬 Python 버전 — ADMET-AI 딥러닝 엔진</h3>
              <p style={{ fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
                현재 GitHub Pages 웹 버전은 별도 서버 없이 <strong>브라우저 내부(OpenChemLib OSIRIS + QSAR + 32종 SMARTS/MMP)</strong>에서
                100% 실시간으로 동작합니다.
                <br />
                Chemprop-RDKit 기반 <strong>ADMET-AI 딥러닝 25+ 지표 및 FDA 승인약(DrugBank) 백분위</strong>가 필요할 때는
                로컬 PC에서 아래 명령으로 Python 워크벤치를 실행할 수 있습니다.
              </p>
              <pre
                className="mono"
                style={{
                  background: '#0f172a',
                  color: '#5eead4',
                  padding: 14,
                  borderRadius: 10,
                  fontSize: 12,
                  overflowX: 'auto',
                }}
              >
{`git clone https://github.com/sbtimlee-git/molply-adme.git
cd molply-adme
uv sync --extra ai
uv run streamlit run src/molply_adme/app.py`}
              </pre>
            </div>

            <div className="adme-card">
              <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>🧩 DockStudio 결합력 동시 최적화 연동</h3>
              <p style={{ fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
                <strong>3. 구조 변형 추천</strong> 탭에서 다운로드한 <code>molply_adme_candidates.sdf</code>를{' '}
                <a href="https://github.com/sbtimlee-git/dockstudio" target="_blank" rel="noopener noreferrer">
                  DockStudio
                </a>{' '}
                배치 도킹 탭에 업로드하면 AutoDock Vina 결합력(ΔG · LE)을 즉시 교차 검증할 수 있습니다.
              </p>
              <ul style={{ fontSize: 13, color: '#334155', lineHeight: 1.75, paddingLeft: 18 }}>
                <li>
                  <code>uv sync --extra dockstudio</code> 설치 시 <code>dockstudio_adapter.py</code> 자동 활성화
                </li>
                <li>ADME 상위 Top-K 후보 자동 Vina 배치 도킹 (ΔG &amp; Ligand Efficiency)</li>
                <li>
                  <code>find_binding_contacts</code> 기반 단백질 H-bond 리간드 원자 자동 보호 (Auto-Lock)
                </li>
                <li>3Dmol.js 결합 포즈 비교 및 OpenMM MD 검증 패키지 내보내기</li>
              </ul>
              <div style={{ marginTop: 12 }}>
                <a className="adme-btn blue" href="./MolPly_ADME_Presentation.pptx" download>
                  <Download size={14} /> MolPly-ADME 소개 발표 자료 (.pptx) 다운로드
                </a>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
