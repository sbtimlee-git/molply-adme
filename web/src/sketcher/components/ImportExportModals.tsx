import React, { useRef, useState } from 'react';
import { Check, Copy, Download, FileUp, Image, Loader2, Search, Send, X } from 'lucide-react';
import {
  computeFullProperties,
  fetchPubChemByName,
  importMolOrSdf,
  smilesToGraph,
} from '../core/chemEngine';
import { I18N } from '../core/i18n';
import { fromCdxml } from '../core/molfile';
import { exportToPngBlob, exportToSvgString } from '../core/svgExport';
import { ExportPayload, Language, MoleculeGraph, StereoLabels } from '../core/types';

interface ImportModalProps {
  lang: Language;
  hasExistingWork: boolean;
  useCpkColors: boolean;
  onClose: () => void;
  onImportSmiles: (smiles: string, name?: string) => void;
  onImportMolfile: (molText: string) => void;
  onImportJson: (jsonText: string) => void;
  onAddGraph: (graph: MoleculeGraph) => void;
}

interface PendingImportPreview {
  graph: MoleculeGraph;
  svg: string;
  formula: string;
  mw: number;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  lang,
  hasExistingWork,
  useCpkColors,
  onClose,
  onImportSmiles,
  onImportMolfile,
  onImportJson,
  onAddGraph,
}) => {
  const t = I18N[lang];
  const [tab, setTab] = useState<'pubchem' | 'smiles' | 'mol' | 'file'>('pubchem');
  const [nameQuery, setNameQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [smilesInput, setSmilesInput] = useState('');
  const [molInput, setMolInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<PendingImportPreview | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openPreviewConfirmation = (graph: MoleculeGraph) => {
    const props = computeFullProperties(graph);
    const svg = exportToSvgString(graph, {
      useCpkColors,
      transparent: false,
      padding: 24,
      stereoLabels: props.stereo,
    });
    setPendingPreview({
      graph,
      svg,
      formula: props.formula,
      mw: props.molecularWeight,
    });
  };

  const handlePubChemSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSearching(true);
    try {
      const res = await fetchPubChemByName(nameQuery);
      if (hasExistingWork) {
        const parsed = smilesToGraph(res.smiles, res.name);
        openPreviewConfirmation(parsed);
      } else {
        onImportSmiles(res.smiles, res.name);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'ko' ? 'PubChem 검색에 실패했습니다.' : 'PubChem search failed.'));
    } finally {
      setSearching(false);
    }
  };

  const handleSmilesSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (hasExistingWork) {
        const parsed = smilesToGraph(smilesInput);
        openPreviewConfirmation(parsed);
      } else {
        onImportSmiles(smilesInput);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'ko' ? 'SMILES를 불러오지 못했습니다.' : 'Failed to parse SMILES.'));
    }
  };

  const handleMolSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const isCdxml = molInput.includes('<CDXML') || molInput.includes('<cdxml');
      if (hasExistingWork) {
        const parsed = isCdxml ? fromCdxml(molInput) : importMolOrSdf(molInput);
        openPreviewConfirmation(parsed);
      } else if (isCdxml) {
        onAddGraph(fromCdxml(molInput));
        onClose();
      } else {
        onImportMolfile(molInput);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'ko' ? 'MOL/SDF 데이터를 불러오지 못했습니다.' : 'Failed to parse MOL/SDF data.'));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      if (hasExistingWork) {
        let parsed: MoleculeGraph;
        if (lower.endsWith('.json')) {
          parsed = JSON.parse(text) as MoleculeGraph;
          if (!Array.isArray(parsed.atoms) || !Array.isArray(parsed.bonds)) {
            throw new Error(lang === 'ko' ? '유효한 ChemSketch JSON 형식이 아닙니다.' : 'Invalid ChemSketch JSON format.');
          }
        } else if (lower.endsWith('.cdxml') || text.includes('<CDXML')) {
          parsed = fromCdxml(text);
        } else if (lower.endsWith('.smi') || lower.endsWith('.smiles')) {
          const firstLine = text.trim().split(/\r?\n/)[0] ?? '';
          const [smi, ...rest] = firstLine.split(/\s+/);
          parsed = smilesToGraph(smi, rest.join(' ') || file.name.replace(/\.[^.]+$/, ''));
        } else {
          parsed = importMolOrSdf(text);
        }
        openPreviewConfirmation(parsed);
        return;
      }

      if (lower.endsWith('.json')) {
        onImportJson(text);
      } else if (lower.endsWith('.cdxml') || text.includes('<CDXML')) {
        onAddGraph(fromCdxml(text));
      } else if (lower.endsWith('.smi') || lower.endsWith('.smiles')) {
        const firstLine = text.trim().split(/\r?\n/)[0] ?? '';
        const [smi, ...rest] = firstLine.split(/\s+/);
        onImportSmiles(smi, rest.join(' ') || file.name.replace(/\.[^.]+$/, ''));
      } else {
        onImportMolfile(text);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'ko' ? '파일을 읽지 못했습니다.' : 'Failed to read file.'));
    }
  };

  if (pendingPreview) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <h3>{t.importPreviewTitle}</h3>
            <button type="button" className="icon-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>

          <div className="modal-body">
            <div className="import-preview-meta">
              <strong className="import-preview-name">
                {pendingPreview.graph.name || 'Molecule'}
              </strong>
              <span className="import-preview-stats">
                {pendingPreview.formula}
                {pendingPreview.mw > 0 ? ` · ${pendingPreview.mw.toFixed(2)} g/mol` : ''}
              </span>
            </div>

            <div
              className="import-preview-stage"
              dangerouslySetInnerHTML={{ __html: pendingPreview.svg }}
            />

            <p className="import-confirm-prompt">{t.importConfirmPrompt}</p>

            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={onClose}>
                {t.noBtn}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  onAddGraph(pendingPreview.graph);
                  onClose();
                }}
              >
                {t.yesBtn}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{t.importModalTitle}</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-tabs">
          <button type="button" className={tab === 'pubchem' ? 'active' : ''} onClick={() => { setTab('pubchem'); setError(null); }}>
            {t.importTabPubchem}
          </button>
          <button type="button" className={tab === 'smiles' ? 'active' : ''} onClick={() => { setTab('smiles'); setError(null); }}>
            {t.importTabSmiles}
          </button>
          <button type="button" className={tab === 'mol' ? 'active' : ''} onClick={() => { setTab('mol'); setError(null); }}>
            {t.importTabMol}
          </button>
          <button type="button" className={tab === 'file' ? 'active' : ''} onClick={() => { setTab('file'); setError(null); }}>
            {t.importTabFile}
          </button>
        </div>

        {error && <div className="modal-error">{error}</div>}

        {tab === 'pubchem' && (
          <form onSubmit={handlePubChemSubmit} className="modal-body">
            <label className="field-label">{t.importPubchemLabel}</label>
            <input
              type="text"
              className="text-input"
              placeholder={t.importPubchemPlaceholder}
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
              disabled={searching}
              autoFocus
            />
            <div className="quick-chips">
              <span>{t.importPopular}</span>
              <button type="button" onClick={() => setNameQuery('Oseltamivir')}>
                Oseltamivir
              </button>
              <button type="button" onClick={() => setNameQuery('Indinavir')}>
                Indinavir
              </button>
              <button type="button" onClick={() => setNameQuery('Penicillin G')}>
                Penicillin G
              </button>
              <button type="button" onClick={() => setNameQuery('50-78-2')}>
                50-78-2 (Aspirin)
              </button>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={onClose}>
                {t.cancel}
              </button>
              <button type="submit" className="btn-primary" disabled={searching || !nameQuery.trim()}>
                {searching ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
                {searching ? t.importSearching : t.importSearchAndLoad}
              </button>
            </div>
          </form>
        )}

        {tab === 'smiles' && (
          <form onSubmit={handleSmilesSubmit} className="modal-body">
            <label className="field-label">{t.importSmilesLabel}</label>
            <input
              type="text"
              className="text-input mono"
              placeholder={t.importSmilesPlaceholder}
              value={smilesInput}
              onChange={(e) => setSmilesInput(e.target.value)}
              autoFocus
            />
            <div className="quick-chips">
              <span>{t.importQuickTest}</span>
              <button type="button" onClick={() => setSmilesInput('CC(=O)Oc1ccccc1C(=O)O')}>
                Aspirin
              </button>
              <button type="button" onClick={() => setSmilesInput('CC(C)Cc1ccc([C@H](C)C(=O)O)cc1')}>
                (S)-Ibuprofen
              </button>
              <button type="button" onClick={() => setSmilesInput('Oc1ccc(/C=C/c2cc(O)cc(O)c2)cc1')}>
                (E)-Resveratrol
              </button>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={onClose}>
                {t.cancel}
              </button>
              <button type="submit" className="btn-primary">
                {t.importLoadBtn}
              </button>
            </div>
          </form>
        )}

        {tab === 'mol' && (
          <form onSubmit={handleMolSubmit} className="modal-body">
            <label className="field-label">{t.importMolLabel}</label>
            <textarea
              className="textarea-input mono"
              rows={9}
              placeholder={t.importMolPlaceholder}
              value={molInput}
              onChange={(e) => setMolInput(e.target.value)}
              autoFocus
            />
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={onClose}>
                {t.cancel}
              </button>
              <button type="submit" className="btn-primary">
                {t.importLoadBtn}
              </button>
            </div>
          </form>
        )}

        {tab === 'file' && (
          <div className="modal-body">
            <div
              className="upload-dropzone"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={28} />
              <div>
                <strong>{t.importFileTitle}</strong>
                <p>{t.importFileDesc}</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".mol,.sdf,.smi,.smiles,.json,.txt"
                style={{ display: 'none' }}
                onChange={handleFileChange}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface ExportModalProps {
  lang: Language;
  graph: MoleculeGraph;
  payload: ExportPayload;
  useCpkColors: boolean;
  stereoLabels?: StereoLabels;
  showStereoLabels?: boolean;
  showChiralAsterisks?: boolean;
  isEmbedded: boolean;
  onSendToHost?: () => void;
  onClose: () => void;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const ExportModal: React.FC<ExportModalProps> = ({
  lang,
  graph,
  payload,
  useCpkColors,
  stereoLabels,
  showStereoLabels = true,
  showChiralAsterisks = false,
  isEmbedded,
  onSendToHost,
  onClose,
}) => {
  const t = I18N[lang];
  const [format, setFormat] = useState<'smiles' | 'mol' | 'sdf' | 'json'>('smiles');
  const [copied, setCopied] = useState(false);
  const [transparentPng, setTransparentPng] = useState(false);

  const safeBaseName = (payload.name || 'molecule').replace(/[^a-zA-Z0-9_-]/g, '_');

  const currentText =
    format === 'smiles'
      ? payload.smiles
      : format === 'mol'
      ? payload.molfile
      : format === 'sdf'
      ? payload.sdf
      : payload.json;

  const currentExt = format === 'smiles' ? 'smi' : format;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore
    }
  };

  const handleDownloadText = () => {
    const blob = new Blob([currentText], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, `${safeBaseName}.${currentExt}`);
  };

  const handleDownloadSvg = () => {
    const svg = exportToSvgString(graph, {
      useCpkColors,
      transparent: transparentPng,
      stereoLabels,
      showStereoLabels,
      showChiralAsterisks,
    });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    downloadBlob(blob, `${safeBaseName}.svg`);
  };

  const handleDownloadPng = async () => {
    const blob = await exportToPngBlob(graph, {
      useCpkColors,
      transparent: transparentPng,
      scale: 3,
      stereoLabels,
      showStereoLabels,
      showChiralAsterisks,
    });
    downloadBlob(blob, `${safeBaseName}.png`);
  };

  const hasContent = graph.atoms.length > 0 || (graph.annotations?.length ?? 0) > 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{t.exportModalTitle}</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="modal-tabs">
            <button type="button" className={format === 'smiles' ? 'active' : ''} onClick={() => setFormat('smiles')}>
              SMILES (.smi)
            </button>
            <button type="button" className={format === 'mol' ? 'active' : ''} onClick={() => setFormat('mol')}>
              MOLfile V2000 (.mol)
            </button>
            <button type="button" className={format === 'sdf' ? 'active' : ''} onClick={() => setFormat('sdf')}>
              SDF (.sdf)
            </button>
            <button type="button" className={format === 'json' ? 'active' : ''} onClick={() => setFormat('json')}>
              ChemSketch JSON
            </button>
          </div>

          <textarea className="textarea-input mono" rows={8} value={currentText} readOnly />

          <div className="export-actions-row">
            <button type="button" className="btn-secondary" onClick={handleCopy} disabled={!currentText}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t.exportCopiedClipboard : t.exportCopyText}
            </button>
            <button type="button" className="btn-primary" onClick={handleDownloadText} disabled={!currentText}>
              <Download size={14} />
              {t.exportDownloadExt(currentExt)}
            </button>
            {isEmbedded && onSendToHost && (
              <button
                type="button"
                className="btn-accent"
                onClick={() => {
                  onSendToHost();
                  onClose();
                }}
              >
                <Send size={14} />
                {t.exportSendHost}
              </button>
            )}
          </div>

          <div className="divider" />

          <div className="image-export-bar">
            <div className="image-export-left">
              <Image size={16} />
              <div>
                <strong>{t.exportImageTitle}</strong>
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={transparentPng}
                    onChange={(e) => setTransparentPng(e.target.checked)}
                  />
                  {t.exportTransparentBg}
                </label>
              </div>
            </div>
            <div className="image-export-btns">
              <button type="button" className="btn-secondary" onClick={handleDownloadSvg} disabled={!hasContent}>
                {t.exportSvgBtn}
              </button>
              <button type="button" className="btn-secondary" onClick={handleDownloadPng} disabled={!hasContent}>
                {t.exportPngBtn}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
