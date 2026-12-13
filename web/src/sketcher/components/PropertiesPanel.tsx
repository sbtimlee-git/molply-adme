import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, ExternalLink, Loader2, Search } from 'lucide-react';
import {
  CasLookupResult,
  evaluateLipinskiRules,
  fetchCasByIupacName,
  fetchIupacNameForSmiles,
  IupacLookupResult,
  MoleculeComponentEntry,
} from '../core/chemEngine';
import { I18N } from '../core/i18n';
import { Language, MoleculeProperties } from '../core/types';

interface PropertiesPanelProps {
  lang: Language;
  components: MoleculeComponentEntry[];
  showStereoLabels: boolean;
  onToggleStereoLabels: () => void;
  showChiralAsterisks: boolean;
  onToggleChiralAsterisks: () => void;
  onSelectComponent?: (atomIds: string[], bondIds: string[]) => void;
}

const iupacCache = new Map<string, IupacLookupResult>();
const casCache = new Map<string, CasLookupResult>();

const EMPTY_PROPS: MoleculeProperties = {
  formula: '—',
  formulaParts: [],
  molecularWeight: 0,
  exactMass: 0,
  atomCount: 0,
  heavyAtomCount: 0,
  bondCount: 0,
  ringCount: 0,
  smiles: '',
  valenceWarnings: [],
  stereo: { atomStereo: {}, bondStereo: {}, chiralAtomIds: [] },
};

interface MoleculePropertyCardProps {
  lang: Language;
  title: string;
  properties: MoleculeProperties;
  isMulti: boolean;
  showStereoLabels: boolean;
  onToggleStereoLabels: () => void;
  showChiralAsterisks: boolean;
  onToggleChiralAsterisks: () => void;
  onFocusClick?: () => void;
}

const MoleculePropertyCard: React.FC<MoleculePropertyCardProps> = ({
  lang,
  title,
  properties,
  isMulti,
  showStereoLabels,
  onToggleStereoLabels,
  showChiralAsterisks,
  onToggleChiralAsterisks,
  onFocusClick,
}) => {
  const t = I18N[lang];
  const [copiedSmiles, setCopiedSmiles] = useState(false);
  const [copiedIupac, setCopiedIupac] = useState(false);
  const [copiedCas, setCopiedCas] = useState<string | null>(null);

  const [ro5Expanded, setRo5Expanded] = useState(false);
  const [ro5HoverPos, setRo5HoverPos] = useState<{ x: number; y: number } | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const [iupacResult, setIupacResult] = useState<IupacLookupResult | null>(null);
  const [iupacLoading, setIupacLoading] = useState(false);
  const [iupacError, setIupacError] = useState<string | null>(null);

  const [casResult, setCasResult] = useState<CasLookupResult | null>(null);
  const [casLoading, setCasLoading] = useState(false);
  const [casSearched, setCasSearched] = useState(false);
  const [casError, setCasError] = useState<string | null>(null);

  const activeSmilesRef = useRef<string>('');

  const ro5Rules = useMemo(
    () =>
      properties.lipinskiViolations !== undefined && properties.heavyAtomCount > 0
        ? evaluateLipinskiRules(properties)
        : [],
    [properties]
  );
  const violatedRules = useMemo(() => ro5Rules.filter((r) => !r.passed), [ro5Rules]);

  const ro5RuleLabel = (key: 'mw' | 'clogp' | 'hbd' | 'hba'): string => {
    if (key === 'mw') return t.ro5LabelMw;
    if (key === 'clogp') return t.ro5LabelClogp;
    if (key === 'hbd') return t.ro5LabelHbd;
    return t.ro5LabelHba;
  };

  useEffect(() => {
    const smi = properties.smiles.trim();
    activeSmilesRef.current = smi;
    setCasResult(null);
    setCasSearched(false);
    setCasError(null);

    if (!smi) {
      setIupacResult(null);
      setIupacLoading(false);
      setIupacError(null);
      return;
    }

    const cached = iupacCache.get(smi);
    if (cached) {
      setIupacResult(cached);
      setIupacLoading(false);
      setIupacError(null);
      const cachedCas = casCache.get(cached.iupacName);
      if (cachedCas) {
        setCasResult(cachedCas);
        setCasSearched(true);
      }
      return;
    }

    setIupacLoading(true);
    setIupacError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchIupacNameForSmiles(smi);
        if (activeSmilesRef.current !== smi) return;
        iupacCache.set(smi, res);
        setIupacResult(res);
        setIupacError(null);
      } catch (err) {
        if (activeSmilesRef.current !== smi) return;
        setIupacResult(null);
        setIupacError(err instanceof Error ? err.message : t.iupacCannotGenerate);
      } finally {
        if (activeSmilesRef.current === smi) {
          setIupacLoading(false);
        }
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [properties.smiles, t.iupacCannotGenerate]);

  const handleCopySmiles = async () => {
    if (!properties.smiles) return;
    try {
      await navigator.clipboard.writeText(properties.smiles);
      setCopiedSmiles(true);
      setTimeout(() => setCopiedSmiles(false), 1600);
    } catch {
      // Ignore
    }
  };

  const handleCopyIupac = async () => {
    if (!iupacResult?.iupacName) return;
    try {
      await navigator.clipboard.writeText(iupacResult.iupacName);
      setCopiedIupac(true);
      setTimeout(() => setCopiedIupac(false), 1600);
    } catch {
      // Ignore
    }
  };

  const handleCopyCas = async (cas: string) => {
    try {
      await navigator.clipboard.writeText(cas);
      setCopiedCas(cas);
      setTimeout(() => setCopiedCas((cur) => (cur === cas ? null : cur)), 1600);
    } catch {
      // Ignore
    }
  };

  const handleSearchCas = async () => {
    if (!iupacResult?.iupacName) return;
    const name = iupacResult.iupacName;
    const cached = casCache.get(name);
    if (cached) {
      setCasResult(cached);
      setCasSearched(true);
      setCasError(null);
      return;
    }

    setCasLoading(true);
    setCasError(null);
    try {
      const res = await fetchCasByIupacName(name, iupacResult.cid);
      casCache.set(name, res);
      setCasResult(res);
      setCasSearched(true);
    } catch (err) {
      setCasError(err instanceof Error ? err.message : t.casNoMatch);
    } finally {
      setCasLoading(false);
    }
  };

  const chiralCount = Object.keys(properties.stereo.atomStereo).length;
  const chiralCenterCount = properties.stereo.chiralAtomIds.length;
  const ezCount = Object.keys(properties.stereo.bondStereo).length;
  const hasAnyStereo = chiralCenterCount > 0 || ezCount > 0;

  const updateRo5CursorPos = (e: React.MouseEvent<HTMLButtonElement>) => {
    const tipWidth = 236;
    const tipHeight = violatedRules.length > 0 ? 74 + violatedRules.length * 22 : 78;
    const left = Math.max(12, Math.min(window.innerWidth - tipWidth - 12, e.clientX - tipWidth - 10));
    const top = Math.max(12, Math.min(window.innerHeight - tipHeight - 12, e.clientY + 14));
    setRo5HoverPos({ x: left, y: top });
  };

  return (
    <section className={`panel-card ${detailsExpanded ? 'is-details-open' : ''}`} data-mol-card>
      <div className="panel-card-header">
        {isMulti && onFocusClick ? (
          <button
            type="button"
            className="mol-card-title-btn"
            onClick={onFocusClick}
            title={t.molCardSelectTitle}
          >
            {title}
          </button>
        ) : (
          <span>{title}</span>
        )}
        {properties.lipinskiViolations !== undefined && properties.heavyAtomCount > 0 && (
          <button
            type="button"
            className={`badge badge-btn ${properties.lipinskiViolations === 0 ? 'badge-ok' : 'badge-warn'} ${ro5Expanded ? 'is-expanded' : ''}`}
            onMouseEnter={updateRo5CursorPos}
            onMouseMove={updateRo5CursorPos}
            onMouseLeave={() => setRo5HoverPos(null)}
            onClick={() => {
              setRo5Expanded((v) => !v);
              setRo5HoverPos(null);
            }}
            aria-expanded={ro5Expanded}
          >
            <span>
              {properties.lipinskiViolations === 0
                ? t.ro5Pass
                : t.ro5Violations(properties.lipinskiViolations)}
            </span>
            {ro5Expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          </button>
        )}
      </div>

      {/* Cursor-anchored Hover Popup explaining violated Ro5 items */}
      {ro5HoverPos && !ro5Expanded && ro5Rules.length > 0 && (
        <div
          className="ro5-hover-tooltip"
          style={{ left: `${ro5HoverPos.x}px`, top: `${ro5HoverPos.y}px` }}
          role="tooltip"
        >
          <div className="ro5-tooltip-title">
            {violatedRules.length > 0
              ? t.ro5TooltipViolations(violatedRules.length)
              : t.ro5TooltipAllPass}
          </div>
          {violatedRules.length > 0 ? (
            <ul className="ro5-tooltip-list">
              {violatedRules.map((r) => (
                <li key={r.key}>
                  <strong>{ro5RuleLabel(r.key)}</strong>: {r.valueText}{' '}
                  <span className="ro5-limit">{t.ro5Exceeds(r.limitText)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="ro5-tooltip-ok">
              MW ≤ 500 · cLogP ≤ 5.0 · HBD ≤ 5 · HBA ≤ 10
            </div>
          )}
          <div className="ro5-tooltip-hint">{t.ro5ClickHint}</div>
        </div>
      )}

      {/* Click-expanded Per-Criterion Pass/Fail Breakdown */}
      {ro5Expanded && ro5Rules.length > 0 && (
        <div className="ro5-detail-box">
          <div className="ro5-detail-header">
            <span>{t.ro5DetailTitle}</span>
            <span className="ro5-detail-summary">
              {ro5Rules.filter((r) => r.passed).length}/{ro5Rules.length} Pass
            </span>
          </div>
          <div className="ro5-detail-list">
            {ro5Rules.map((r) => (
              <div key={r.key} className={`ro5-row ${r.passed ? 'is-pass' : 'is-fail'}`}>
                <span className="ro5-row-label">{ro5RuleLabel(r.key)}</span>
                <span className="ro5-row-val mono">
                  {r.valueText} <span className="ro5-row-limit">({r.limitText})</span>
                </span>
                <span className={`ro5-pill ${r.passed ? 'ro5-pill-pass' : 'ro5-pill-fail'}`}>
                  {r.passed ? 'Pass' : 'Fail'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact Summary Hero (Formula & MW) — click to expand/collapse detailed properties below */}
      <button
        type="button"
        data-mol-expand-toggle
        className={`formula-hero formula-hero-toggle ${detailsExpanded ? 'is-open' : ''}`}
        onClick={() => setDetailsExpanded((v) => !v)}
        aria-expanded={detailsExpanded}
        title={detailsExpanded ? t.propsHideDetails : t.propsShowDetails}
      >
        <div className="formula-top">
          <div className="formula-value">{properties.formula}</div>
          {(chiralCount > 0 || ezCount > 0) && (
            <span className="stereo-chip" title={t.stereoChipTitle}>
              {chiralCount > 0 ? `R/S: ${chiralCount}` : ''}
              {chiralCount > 0 && ezCount > 0 ? ' · ' : ''}
              {ezCount > 0 ? `E/Z: ${ezCount}` : ''}
            </span>
          )}
        </div>
        <div className="mw-row">
          <div>
            <div className="metric-label">{t.mwLabel}</div>
            <div className="metric-value">
              {properties.molecularWeight > 0 ? `${properties.molecularWeight.toFixed(2)}` : '—'}
              {properties.molecularWeight > 0 && <span className="metric-unit"> g/mol</span>}
            </div>
          </div>
          <div>
            <div className="metric-label">{t.exactMassLabel}</div>
            <div className="metric-value mono">
              {properties.exactMass > 0 ? properties.exactMass.toFixed(4) : '—'}
            </div>
          </div>
        </div>
        <div className="formula-expand-bar">
          <span className="formula-expand-label">
            {detailsExpanded ? t.propsHideDetails : t.propsShowDetails}
          </span>
          {detailsExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </div>
      </button>

      {/* Expandable Detailed Section (Chiral/Stereo Controls, Stats Grid, Warnings, SMILES, IUPAC/CAS) */}
      {detailsExpanded && (
        <div className="mol-details-collapse" data-mol-details>
          {/* Consolidated Stereo & Chiral Center Controls (R/S + large * toggle) */}
          {hasAnyStereo && (
            <div className="chiral-center-bar">
              <div className="chiral-center-info">
                <span className="chiral-star-dot">*</span>
                <span>
                  <strong>
                    {chiralCenterCount > 0
                      ? t.chiralCenterCount(chiralCenterCount)
                      : `${t.stereoCenterLabel} (E/Z: ${ezCount})`}
                  </strong>
                </span>
              </div>
              <div className="stereo-toggle-group">
                <button
                  type="button"
                  data-rs-toggle
                  className={`rs-toggle-btn ${showStereoLabels ? 'active' : ''}`}
                  onClick={onToggleStereoLabels}
                  aria-pressed={showStereoLabels}
                  title={t.rsToggleTitle}
                >
                  {showStereoLabels ? t.rsShowingBtn : t.rsShowBtn}
                </button>
                {chiralCenterCount > 0 && (
                  <button
                    type="button"
                    data-chiral-toggle
                    className={`chiral-toggle-btn ${showChiralAsterisks ? 'active' : ''}`}
                    onClick={onToggleChiralAsterisks}
                    aria-pressed={showChiralAsterisks}
                    title={t.chiralToggleTooltip}
                  >
                    <span className="chiral-star-glyph">
                      {showChiralAsterisks ? t.chiralShowingBtn : t.chiralShowBtn}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="stats-grid">
            <div className="stat-cell">
              <span className="stat-k">{t.statHeavy}</span>
              <span className="stat-v">{properties.heavyAtomCount}</span>
            </div>
            <div className="stat-cell">
              <span className="stat-k">{t.statBonds}</span>
              <span className="stat-v">{properties.bondCount}</span>
            </div>
            <div className="stat-cell">
              <span className="stat-k">{t.statRings}</span>
              <span className="stat-v">{properties.ringCount}</span>
            </div>
            <div className="stat-cell">
              <span className="stat-k">cLogP</span>
              <span className="stat-v">
                {properties.cLogP !== undefined ? properties.cLogP.toFixed(2) : '—'}
              </span>
            </div>
            <div className="stat-cell">
              <span className="stat-k">TPSA</span>
              <span className="stat-v">
                {properties.tpsa !== undefined ? properties.tpsa.toFixed(1) : '—'}
              </span>
            </div>
            <div className="stat-cell">
              <span className="stat-k">HBD/A</span>
              <span className="stat-v">
                {properties.hbd !== undefined && properties.hba !== undefined
                  ? `${properties.hbd}/${properties.hba}`
                  : '—'}
              </span>
            </div>
          </div>

          {properties.valenceWarnings.length > 0 && (
            <div className="warning-box">
              <AlertTriangle size={14} />
              <div>
                <strong>{t.valenceWarningTitle(properties.valenceWarnings.length)}</strong>
                <div className="warning-detail">{properties.valenceWarnings[0].message}</div>
              </div>
            </div>
          )}

      {/* Isomeric SMILES (rounded pill with left copy icon) */}
      <div className="smiles-box">
        <div className="smiles-header">
          <span>Isomeric SMILES</span>
        </div>
        {properties.smiles ? (
          <button
            type="button"
            data-smiles-pill
            className="copy-pill-btn mono"
            onClick={handleCopySmiles}
            title={copiedSmiles ? t.copiedShort : t.copyShort}
          >
            <span className="copy-pill-icon">
              {copiedSmiles ? <Check size={12} /> : <Copy size={12} />}
            </span>
            <span className="copy-pill-text">{properties.smiles}</span>
          </button>
        ) : (
          <div className="iupac-muted">
            {lang === 'ko'
              ? '구조를 그리면 입체 SMILES가 자동 생성됩니다.'
              : 'Draw a structure to auto-generate Isomeric SMILES.'}
          </div>
        )}
      </div>

      {/* IUPAC Name (rounded pill with left copy icon) & CAS Number Search button below */}
      <div className="iupac-box">
        <div className="smiles-header">
          <span>
            IUPAC Name
            {iupacResult?.source && <span className="source-tag">{iupacResult.source}</span>}
          </span>
        </div>

        <div className="iupac-text">
          {iupacLoading ? (
            <span className="iupac-muted">
              <Loader2 size={12} className="spin" /> {t.iupacGenerating}
            </span>
          ) : iupacResult ? (
            <button
              type="button"
              data-iupac-pill
              className="copy-pill-btn"
              onClick={handleCopyIupac}
              title={copiedIupac ? t.copiedShort : t.copyShort}
            >
              <span className="copy-pill-icon">
                {copiedIupac ? <Check size={12} /> : <Copy size={12} />}
              </span>
              <span className="copy-pill-text">{iupacResult.iupacName}</span>
            </button>
          ) : iupacError ? (
            <span className="iupac-muted">{t.iupacCannotGenerate}</span>
          ) : (
            <span className="iupac-muted">{t.iupacEmptyPlaceholder}</span>
          )}
        </div>

        {/* CAS Search button relocated cleanly below IUPAC Name result */}
        <div className="iupac-cas-footer">
          <button
            type="button"
            data-cas-search-btn
            className="mini-btn primary-mini cas-search-full-btn"
            onClick={handleSearchCas}
            disabled={!iupacResult?.iupacName || casLoading}
          >
            {casLoading ? <Loader2 size={11} className="spin" /> : <Search size={11} />}
            {casLoading ? t.iupacSearching : t.iupacSearchCas}
          </button>
        </div>

        {casError && <div className="cas-note">{casError}</div>}

        {casSearched && casResult && (
          <div className="cas-results">
            <div className="cas-label">CAS No.</div>
            {casResult.casNumbers.length > 0 ? (
              <div className="cas-chips">
                {casResult.casNumbers.map((cas) => (
                  <div key={cas} className="cas-chip-group">
                    <button
                      type="button"
                      className="cas-chip mono"
                      onClick={() => handleCopyCas(cas)}
                      title={t.casCopyTitle}
                    >
                      {copiedCas === cas ? <Check size={10} /> : <Copy size={10} />}
                      {cas}
                    </button>
                    <a
                      href={`https://commonchemistry.cas.org/detail?cas_rn=${encodeURIComponent(cas)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cas-ext-link"
                      title={t.casPubchemTitle}
                    >
                      <ExternalLink size={10} />
                    </a>
                  </div>
                ))}
              </div>
            ) : (
              <div className="cas-note">
                {t.casNoMatch}
                {casResult.pubchemUrl && (
                  <>
                    {' '}
                    <a href={casResult.pubchemUrl} target="_blank" rel="noopener noreferrer">
                      PubChem
                    </a>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
        </div>
      )}
    </section>
  );
};

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  lang,
  components,
  showStereoLabels,
  onToggleStereoLabels,
  showChiralAsterisks,
  onToggleChiralAsterisks,
  onSelectComponent,
}) => {
  const t = I18N[lang];
  const isMulti = components.length > 1;

  return (
    <aside className="right-panel">
      {isMulti && (
        <div className="multi-mol-header">
          <span>{t.propsTitle}</span>
          <span className="multi-mol-count">
            {lang === 'ko' ? `총 ${components.length}개 분자` : `${components.length} Molecules`}
          </span>
        </div>
      )}

      {components.length === 0 ? (
        <MoleculePropertyCard
          lang={lang}
          title={t.propsTitle}
          properties={EMPTY_PROPS}
          isMulti={false}
          showStereoLabels={showStereoLabels}
          onToggleStereoLabels={onToggleStereoLabels}
          showChiralAsterisks={showChiralAsterisks}
          onToggleChiralAsterisks={onToggleChiralAsterisks}
        />
      ) : (
        components.map((entry) => (
          <MoleculePropertyCard
            lang={lang}
            key={`mol_${entry.index}_${entry.atomIds[0] ?? 'empty'}`}
            title={isMulti ? t.molCardTitle(entry.index) : t.propsTitle}
            properties={entry.properties}
            isMulti={isMulti}
            showStereoLabels={showStereoLabels}
            onToggleStereoLabels={onToggleStereoLabels}
            showChiralAsterisks={showChiralAsterisks}
            onToggleChiralAsterisks={onToggleChiralAsterisks}
            onFocusClick={
              onSelectComponent
                ? () => onSelectComponent(entry.atomIds, entry.bondIds)
                : undefined
            }
          />
        ))
      )}
    </aside>
  );
};
