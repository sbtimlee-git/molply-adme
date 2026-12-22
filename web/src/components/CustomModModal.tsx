import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Crosshair, RotateCcw, X } from 'lucide-react';
import { predictADME, standardizeMolecule } from '../adme/predictor';
import { ADMEReport, TargetProfilePreset } from '../adme/types';

interface CustomModModalProps {
  baseUrl: string;
  parentReport: ADMEReport;
  seedSmiles: string;
  seedLabel?: string;
  defaultName: string;
  tpp: TargetProfilePreset;
  ph: number;
  lang?: 'ko' | 'en';
  onClose: () => void;
  onAdd: (payload: { smiles: string; name: string; rationale: string }) => void;
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim() || 'https://sbtimlee-git.github.io/molply/';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export const CustomModModal: React.FC<CustomModModalProps> = ({
  baseUrl,
  parentReport,
  seedSmiles,
  seedLabel,
  defaultName,
  tpp,
  ph,
  lang = 'ko',
  onClose,
  onAdd,
}) => {
  const isEn = lang === 'en';
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isReadyRef = useRef(false);
  const lastMolfileRef = useRef<string | undefined>(undefined);

  const [connected, setConnected] = useState(false);
  const [name, setName] = useState<string>(defaultName);
  const [rationale, setRationale] = useState<string>('');
  const [smilesDraft, setSmilesDraft] = useState<string>(seedSmiles);

  const iframeSrc = useMemo(() => {
    const u = new URL(normalizeUrl(baseUrl));
    u.searchParams.set('embed', '1');
    u.searchParams.set('smiles', seedSmiles);
    u.searchParams.set('name', defaultName);
    return u.toString();
    // Freeze initial iframe URL for the modal lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl]);

  const livePreview = useMemo(() => {
    const trimmed = smilesDraft.trim();
    if (!trimmed) return { valid: false as const, error: isEn ? 'Empty structure' : '구조가 비어 있습니다.' };
    try {
      const { canonicalSmiles } = standardizeMolecule(trimmed);
      const rep = predictADME(canonicalSmiles, name || defaultName, tpp, ph, { skipOsirisTox: true });
      const sameAsParent = canonicalSmiles === parentReport.smiles;
      return {
        valid: true as const,
        canonicalSmiles,
        report: rep,
        deltaMpo: Math.round((rep.mpoScore - parentReport.mpoScore) * 10) / 10,
        deltaLogP: Math.round((rep.physchem.clogp - parentReport.physchem.clogp) * 100) / 100,
        deltaLogS: Math.round((rep.endpoints.solubility_logs.value - parentReport.endpoints.solubility_logs.value) * 100) / 100,
        sameAsParent,
      };
    } catch {
      return { valid: false as const, error: isEn ? 'Invalid structure / SMILES' : '유효하지 않은 구조 또는 SMILES입니다.' };
    }
  }, [smilesDraft, name, defaultName, tpp, ph, parentReport, isEn]);

  const postToIframe = (msg: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !isReadyRef.current) return;
    try {
      win.postMessage(msg, '*');
    } catch {
      // ignore cross-origin error
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'molply:ready' || data.type === 'streamlit:componentReady') {
        isReadyRef.current = true;
        setConnected(true);
        return;
      }

      if (data.type === 'molply:change' && data.payload && typeof data.payload === 'object') {
        const smi = typeof data.payload.smiles === 'string' ? data.payload.smiles.trim() : '';
        if (data.payload.molfile) lastMolfileRef.current = data.payload.molfile;
        if (smi) setSmilesDraft(smi);
        return;
      }

      if (data.type === 'molply:export' && data.payload && typeof data.payload === 'object') {
        const smi = typeof data.payload.smiles === 'string' ? data.payload.smiles.trim() : '';
        if (smi) {
          setSmilesDraft(smi);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleLoadSmilesIntoCanvas = (smi: string) => {
    lastMolfileRef.current = undefined;
    setSmilesDraft(smi);
    postToIframe({ type: 'molply:load', smiles: smi, name: name || defaultName });
  };

  const handleRecenter = () => {
    if (lastMolfileRef.current) {
      postToIframe({ type: 'molply:load', molfile: lastMolfileRef.current, name: name || defaultName });
    } else if (smilesDraft.trim()) {
      postToIframe({ type: 'molply:load', smiles: smilesDraft.trim(), name: name || defaultName });
    }
  };

  const handleSubmit = () => {
    if (!livePreview.valid) return;
    onAdd({
      smiles: livePreview.canonicalSmiles,
      name: name.trim() || defaultName,
      rationale: rationale.trim(),
    });
  };

  return (
    <div
      className="mp-modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mp-modal-box" role="dialog" aria-modal="true" aria-label={isEn ? 'Draw Custom Modification' : '직접 구조 변형 그리기'}>
        {/* Modal Header */}
        <div className="mp-card-head" style={{ padding: '10px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="mp-card-title" style={{ fontSize: 13 }}>
              {isEn ? 'Draw Custom Structural Modification' : '직접 구조 변형 그려서 추가'}
            </span>
            <span className={`mp-badge ${connected ? 'mp-badge-green' : 'mp-badge-amber'}`}>
              {connected
                ? isEn
                  ? '● MolPly Ready'
                  : '● MolPly 연결됨'
                : isEn
                ? '○ Loading...'
                : '○ 불러오는 중...'}
            </span>
            {seedLabel && (
              <span className="mp-badge mp-badge-slate">
                {isEn ? `Base: ${seedLabel}` : `기반: ${seedLabel}`}
              </span>
            )}
          </div>

          <button type="button" className="mp-btn mp-btn-sm" onClick={onClose} aria-label="Close">
            <X size={13} />
          </button>
        </div>

        {/* Name, Rationale & Synced SMILES Strip */}
        <div className="mp-modal-controls">
          <div className="mp-modal-fields">
            <div>
              <label className="mp-field-lbl">{isEn ? 'Analog Name' : '후보 이름'}</label>
              <input
                className="mp-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={defaultName}
              />
            </div>
            <div>
              <label className="mp-field-lbl">{isEn ? 'Design Note (Optional)' : '변형 메모 / 근거 (선택)'}</label>
              <input
                className="mp-input"
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder={isEn ? 'e.g. Replace piperazine with morpholine' : '예: 염기성 완화 위해 피페라진 → 모르폴린 치환'}
              />
            </div>
            <div>
              <label className="mp-field-lbl">SMILES ({isEn ? 'Editable · Press Enter to load' : '직접 입력 후 Enter 반영'})</label>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  className="mp-input mono"
                  value={smilesDraft}
                  onChange={(e) => setSmilesDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleLoadSmilesIntoCanvas(smilesDraft);
                  }}
                />
                <button
                  type="button"
                  className="mp-btn mp-btn-sm"
                  onClick={() => handleLoadSmilesIntoCanvas(smilesDraft)}
                  title={isEn ? 'Load SMILES into canvas' : 'SMILES를 캔버스에 반영'}
                >
                  {isEn ? 'Load' : '반영'}
                </button>
              </div>
            </div>
          </div>

          {/* Live ADME Preview Strip */}
          <div className="mp-modal-preview">
            {livePreview.valid ? (
              <>
                <span className={`mp-badge mono ${livePreview.deltaMpo >= 0 ? 'mp-badge-green' : 'mp-badge-rose'}`}>
                  MPO {livePreview.report.mpoScore.toFixed(1)} ({livePreview.deltaMpo >= 0 ? '+' : ''}
                  {livePreview.deltaMpo.toFixed(1)})
                </span>
                <span className="mp-badge mp-badge-slate mono">
                  MW {livePreview.report.physchem.mw.toFixed(1)}
                </span>
                <span className="mp-badge mp-badge-slate mono">
                  cLogP {livePreview.report.physchem.clogp.toFixed(2)} ({livePreview.deltaLogP >= 0 ? '+' : ''}
                  {livePreview.deltaLogP.toFixed(2)})
                </span>
                <span className="mp-badge mp-badge-slate mono">
                  LogS {livePreview.report.endpoints.solubility_logs.value.toFixed(2)} ({livePreview.deltaLogS >= 0 ? '+' : ''}
                  {livePreview.deltaLogS.toFixed(2)})
                </span>
                <span className="mp-badge mp-badge-slate mono">
                  SA {livePreview.report.physchem.saScore.toFixed(2)}
                </span>
                {livePreview.sameAsParent && (
                  <span style={{ fontSize: 11, color: '#b45309', fontWeight: 600 }}>
                    {isEn
                      ? 'Same as parent — modify atoms/bonds on the canvas below.'
                      : '원 분자와 동일한 구조입니다 — 아래 캔버스에서 원하는 부위를 수정해 보세요.'}
                  </span>
                )}
              </>
            ) : (
              <span style={{ fontSize: 11.5, color: '#be123c', fontWeight: 600 }}>{livePreview.error}</span>
            )}
          </div>
        </div>

        {/* Embedded MolPly Canvas */}
        <div className="mp-modal-canvas">
          <iframe
            ref={iframeRef}
            src={iframeSrc}
            title="MolPly Custom Modification Editor"
            className="mp-modal-iframe"
            allow="clipboard-read; clipboard-write"
          />
        </div>

        {/* Modal Footer */}
        <div className="mp-modal-footer">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mp-btn mp-btn-sm"
              onClick={() => handleLoadSmilesIntoCanvas(parentReport.smiles)}
            >
              <RotateCcw size={12} /> {isEn ? 'Reset to Parent' : '원 분자로 초기화'}
            </button>
            <button type="button" className="mp-btn mp-btn-sm" onClick={handleRecenter}>
              <Crosshair size={12} /> {isEn ? 'Center' : '분자 중앙 정렬'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="mp-btn" onClick={onClose}>
              {isEn ? 'Cancel' : '취소'}
            </button>
            <button
              type="button"
              className="mp-btn primary"
              disabled={!livePreview.valid}
              onClick={handleSubmit}
            >
              <Check size={13} /> {isEn ? 'Add to Candidates & Compare' : '후보에 추가 & 레이더 비교'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
