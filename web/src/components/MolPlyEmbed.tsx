import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Crosshair, ExternalLink, Play, RefreshCw, Settings2 } from 'lucide-react';

export interface MolPlyPayload {
  smiles: string;
  molfile?: string;
  sdf?: string;
  formula?: string;
  molecularWeight?: number;
  exactMass?: number;
  name?: string;
  json?: string;
}

export interface MolPlyEmbedHandle {
  loadMolecule: (smiles: string, name?: string) => void;
  recenter: () => void;
}

interface MolPlyEmbedProps {
  baseUrl: string;
  onBaseUrlChange: (url: string) => void;
  initialSmiles: string;
  initialName?: string;
  smilesDraft: string;
  onSmilesDraftChange: (smiles: string) => void;
  onApplySmiles: () => void;
  onRunAnalysis: () => void;
  onLiveChange: (payload: MolPlyPayload) => void;
  onExport: (payload: MolPlyPayload) => void;
  onRecenterClick?: () => void;
  lang?: 'ko' | 'en';
}

export const DEFAULT_MOLPLY_URL = 'https://sbtimlee-git.github.io/molply/';

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_MOLPLY_URL;
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export const MolPlyEmbed = React.forwardRef<MolPlyEmbedHandle, MolPlyEmbedProps>(
  (
    {
      baseUrl,
      onBaseUrlChange,
      initialSmiles,
      initialName,
      smilesDraft,
      onSmilesDraftChange,
      onApplySmiles,
      onRunAnalysis,
      onLiveChange,
      onExport,
      onRecenterClick,
      lang = 'ko',
    },
    ref
  ) => {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const isReadyRef = useRef(false);
    const pendingLoadRef = useRef<{ smiles?: string; molfile?: string; name?: string } | null>(null);
    const lastKnownRef = useRef<{ smiles: string; molfile?: string; name?: string }>({
      smiles: initialSmiles,
      name: initialName,
    });
    const onLiveChangeRef = useRef(onLiveChange);
    const onExportRef = useRef(onExport);

    const [connected, setConnected] = useState(false);
    const [reloadKey, setReloadKey] = useState(0);
    const [showUrlConfig, setShowUrlConfig] = useState(false);
    const [urlDraft, setUrlDraft] = useState(baseUrl);

    const isEn = lang === 'en';

    useEffect(() => {
      onLiveChangeRef.current = onLiveChange;
    }, [onLiveChange]);

    useEffect(() => {
      onExportRef.current = onExport;
    }, [onExport]);

    useEffect(() => {
      setUrlDraft(baseUrl);
    }, [baseUrl]);

    // Freeze initial URL per baseUrl / manual reload so subsequent molecule switches use postMessage
    const initialSmilesRef = useRef(initialSmiles);
    const initialNameRef = useRef(initialName);

    const iframeSrc = useMemo(() => {
      const cleanBase = normalizeBaseUrl(baseUrl);
      const url = new URL(cleanBase);
      url.searchParams.set('embed', '1');
      if (initialSmilesRef.current) {
        url.searchParams.set('smiles', initialSmilesRef.current);
      }
      if (initialNameRef.current) {
        url.searchParams.set('name', initialNameRef.current);
      }
      return url.toString();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [baseUrl, reloadKey]);

    const postLoadMessage = (msg: { smiles?: string; molfile?: string; name?: string }) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || !isReadyRef.current) {
        pendingLoadRef.current = msg;
        return;
      }
      try {
        win.postMessage({ type: 'molply:load', ...msg }, '*');
      } catch {
        // Ignore cross-origin postMessage errors
      }
    };

    const sendLoad = (smiles: string, name?: string) => {
      initialSmilesRef.current = smiles;
      initialNameRef.current = name;
      lastKnownRef.current = { smiles, molfile: undefined, name };
      postLoadMessage({ smiles, name });
    };

    const recenterCanvas = () => {
      const cur = lastKnownRef.current;
      if (!cur.smiles && !cur.molfile) return;
      if (cur.molfile) {
        postLoadMessage({ molfile: cur.molfile, name: cur.name });
      } else if (cur.smiles) {
        postLoadMessage({ smiles: cur.smiles, name: cur.name });
      }
    };

    useImperativeHandle(ref, () => ({
      loadMolecule: (smiles: string, name?: string) => {
        sendLoad(smiles, name);
      },
      recenter: () => {
        recenterCanvas();
      },
    }));

    useEffect(() => {
      isReadyRef.current = false;
      setConnected(false);

      const handleMessage = (event: MessageEvent) => {
        if (iframeRef.current && event.source !== iframeRef.current.contentWindow) {
          return;
        }
        const data = event.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'molply:ready' || data.type === 'streamlit:componentReady') {
          isReadyRef.current = true;
          setConnected(true);
          if (pendingLoadRef.current) {
            const pending = pendingLoadRef.current;
            pendingLoadRef.current = null;
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'molply:load', ...pending },
              '*'
            );
          }
          return;
        }

        if (data.type === 'molply:change' && data.payload && typeof data.payload === 'object') {
          const payload = data.payload as MolPlyPayload;
          const smi = typeof payload.smiles === 'string' ? payload.smiles.trim() : '';
          lastKnownRef.current = {
            smiles: smi,
            molfile: smi && payload.molfile ? payload.molfile : undefined,
            name: payload.name || lastKnownRef.current.name,
          };
          if (smi) {
            onLiveChangeRef.current(payload);
          }
          return;
        }

        if (data.type === 'molply:export' && data.payload && typeof data.payload === 'object') {
          const payload = data.payload as MolPlyPayload;
          const smi = typeof payload.smiles === 'string' ? payload.smiles.trim() : '';
          if (smi) {
            lastKnownRef.current = {
              smiles: smi,
              molfile: payload.molfile || lastKnownRef.current.molfile,
              name: payload.name || lastKnownRef.current.name,
            };
            onExportRef.current(payload);
          }
          return;
        }
      };

      window.addEventListener('message', handleMessage);
      return () => window.removeEventListener('message', handleMessage);
    }, [baseUrl, reloadKey]);

    return (
      <div className="mp-card">
        {/* Card Header — MolPly-LCMS style */}
        <div className="mp-card-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="mp-card-title">
              {isEn ? 'MolPly 2D Structure Editor' : 'MolPly 2D 분자 구조 에디터'}
            </span>
            <span className={`mp-badge ${connected ? 'mp-badge-green' : 'mp-badge-amber'}`}>
              {connected
                ? isEn
                  ? '● MolPly Connected'
                  : '● MolPly 실시간 연결됨'
                : isEn
                ? '○ Loading MolPly...'
                : '○ MolPly 불러오는 중...'}
            </span>
            <a
              href={normalizeBaseUrl(baseUrl)}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                color: '#2563eb',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
              }}
            >
              MolPly <ExternalLink size={11} />
            </a>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mp-btn mp-btn-sm"
              onClick={() => {
                recenterCanvas();
                onRecenterClick?.();
              }}
              title={isEn ? 'Fit and center molecule on canvas' : '캔버스 정중앙으로 분자 맞춤 정렬'}
            >
              <Crosshair size={12} /> {isEn ? 'Center' : '분자 중앙 정렬'}
            </button>
            <button
              type="button"
              className="mp-btn mp-btn-sm"
              onClick={() => setReloadKey((k) => k + 1)}
              title={isEn ? 'Reload live MolPly embed' : 'MolPly 라이브 에디터 새로고침'}
            >
              <RefreshCw size={12} /> {isEn ? 'Reload' : '새로고침'}
            </button>
            <button
              type="button"
              className={`mp-btn mp-btn-sm ${showUrlConfig ? 'toggle-on' : ''}`}
              onClick={() => setShowUrlConfig((v) => !v)}
              title={isEn ? 'Configure MolPly source URL' : 'MolPly 라이브 URL 설정'}
            >
              <Settings2 size={12} /> {isEn ? 'URL' : 'URL 설정'}
            </button>
            <button
              type="button"
              className="mp-btn mp-btn-sm primary"
              onClick={onRunAnalysis}
            >
              <Play size={11} /> {isEn ? 'Run ADME Analysis' : 'ADME 분석 실행'}
            </button>
          </div>
        </div>

        {/* Subbar: Single Active SMILES Sync & Direct Input */}
        <div className="mp-card-subbar">
          <span style={{ fontWeight: 700, color: '#334155', whiteSpace: 'nowrap' }}>SMILES:</span>
          <input
            className="mp-input mono"
            style={{ flex: '1 1 300px', minWidth: 180, padding: '4px 8px', fontSize: 11.5 }}
            value={smilesDraft}
            onChange={(e) => onSmilesDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onApplySmiles();
            }}
            placeholder={isEn ? 'Type or paste SMILES and press Enter...' : 'SMILES 직접 입력 후 Enter 또는 캔버스에서 그리기...'}
            aria-label={isEn ? 'Active SMILES input' : '현재 활성 SMILES'}
          />
          <button
            type="button"
            className="mp-btn mp-btn-sm"
            onClick={onApplySmiles}
            title={isEn ? 'Load typed SMILES into canvas' : '입력한 SMILES를 캔버스에 반영'}
          >
            {isEn ? 'Load' : '반영'}
          </button>
          <span style={{ fontSize: 11, color: '#64748b' }}>
            {isEn
              ? 'Tip: Drawings sync live · Auto-centers on tab return'
              : '팁: 캔버스 편집 시 실시간 동기화 · 탭 복귀 시 자동 중앙 정렬'}
          </span>
        </div>

        {showUrlConfig && (
          <div className="molply-url-bar">
            <span style={{ fontSize: 11, fontWeight: 700, color: '#475569', whiteSpace: 'nowrap' }}>
              {isEn ? 'Source URL:' : '라이브 소스:'}
            </span>
            <input
              className="mp-input mono"
              style={{ flex: 1, padding: '4px 8px', fontSize: 11.5 }}
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://sbtimlee-git.github.io/molply/"
            />
            <button
              type="button"
              className="mp-btn mp-btn-sm primary"
              onClick={() => {
                onBaseUrlChange(normalizeBaseUrl(urlDraft));
                setShowUrlConfig(false);
              }}
            >
              {isEn ? 'Apply' : '적용'}
            </button>
            <button
              type="button"
              className="mp-btn mp-btn-sm"
              onClick={() => {
                setUrlDraft(DEFAULT_MOLPLY_URL);
                onBaseUrlChange(DEFAULT_MOLPLY_URL);
                setShowUrlConfig(false);
              }}
            >
              {isEn ? 'Default' : '기본값'}
            </button>
          </div>
        )}

        <div className="molply-iframe-wrap">
          <iframe
            key={`${baseUrl}_${reloadKey}`}
            ref={iframeRef}
            src={iframeSrc}
            title="MolPly 2D Chemical Structure Editor (Live)"
            className="molply-iframe"
            allow="clipboard-read; clipboard-write"
          />
        </div>
      </div>
    );
  }
);

MolPlyEmbed.displayName = 'MolPlyEmbed';
