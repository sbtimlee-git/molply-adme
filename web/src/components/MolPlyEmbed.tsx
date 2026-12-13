import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ExternalLink, RefreshCw, Settings2 } from 'lucide-react';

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
}

interface MolPlyEmbedProps {
  baseUrl: string;
  onBaseUrlChange: (url: string) => void;
  initialSmiles: string;
  initialName?: string;
  onLiveChange: (payload: MolPlyPayload) => void;
  onExport: (payload: MolPlyPayload) => void;
}

export const DEFAULT_MOLPLY_URL = 'https://sbtimlee-git.github.io/chemsketch/';

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_MOLPLY_URL;
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export const MolPlyEmbed = React.forwardRef<MolPlyEmbedHandle, MolPlyEmbedProps>(
  ({ baseUrl, onBaseUrlChange, initialSmiles, initialName, onLiveChange, onExport }, ref) => {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const isReadyRef = useRef(false);
    const pendingLoadRef = useRef<{ smiles: string; name?: string } | null>(null);
    const onLiveChangeRef = useRef(onLiveChange);
    const onExportRef = useRef(onExport);

    const [connected, setConnected] = useState(false);
    const [reloadKey, setReloadKey] = useState(0);
    const [showUrlConfig, setShowUrlConfig] = useState(false);
    const [urlDraft, setUrlDraft] = useState(baseUrl);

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

    const sendLoad = (smiles: string, name?: string) => {
      initialSmilesRef.current = smiles;
      initialNameRef.current = name;
      const win = iframeRef.current?.contentWindow;
      if (!win || !isReadyRef.current) {
        pendingLoadRef.current = { smiles, name };
        return;
      }
      try {
        win.postMessage({ type: 'molply:load', smiles, name }, '*');
      } catch {
        // Ignore cross-origin postMessage errors
      }
    };

    useImperativeHandle(ref, () => ({
      loadMolecule: (smiles: string, name?: string) => {
        sendLoad(smiles, name);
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
              { type: 'molply:load', smiles: pending.smiles, name: pending.name },
              '*'
            );
          }
          return;
        }

        if (data.type === 'molply:change' && data.payload && typeof data.payload === 'object') {
          const payload = data.payload as MolPlyPayload;
          if (typeof payload.smiles === 'string' && payload.smiles.trim()) {
            onLiveChangeRef.current(payload);
          }
          return;
        }

        if (data.type === 'molply:export' && data.payload && typeof data.payload === 'object') {
          const payload = data.payload as MolPlyPayload;
          if (typeof payload.smiles === 'string' && payload.smiles.trim()) {
            onExportRef.current(payload);
          }
          return;
        }
      };

      window.addEventListener('message', handleMessage);
      return () => window.removeEventListener('message', handleMessage);
    }, [baseUrl, reloadKey]);

    return (
      <div className="molply-embed-wrap">
        <div className="molply-status-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={`pill ${connected ? 'pill-green' : 'pill-amber'}`}>
              {connected ? '● MolPly 실시간 연결됨' : '○ MolPly 불러오는 중...'}
            </span>
            <span style={{ fontSize: 12, color: '#475569' }}>
              라이브 소스:{' '}
              <a
                href={normalizeBaseUrl(baseUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="mono"
                style={{ color: '#0d9488', fontWeight: 600, textDecoration: 'none' }}
              >
                {normalizeBaseUrl(baseUrl)}
                <ExternalLink size={11} style={{ marginLeft: 3, verticalAlign: 'middle' }} />
              </a>
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="adme-btn"
              style={{ padding: '4px 10px', fontSize: 11.5 }}
              onClick={() => setReloadKey((k) => k + 1)}
              title="MolPly 최신 배포 강제 새로고침"
            >
              <RefreshCw size={12} /> 새로고침
            </button>
            <button
              type="button"
              className="adme-btn"
              style={{ padding: '4px 10px', fontSize: 11.5 }}
              onClick={() => setShowUrlConfig((v) => !v)}
              title="MolPly 라이브 URL 변경 (예: 저장소 이름 변경 시)"
            >
              <Settings2 size={12} /> URL 설정
            </button>
          </div>
        </div>

        {showUrlConfig && (
          <div className="molply-url-config">
            <input
              className="adme-input mono"
              style={{ fontSize: 12, padding: '6px 9px' }}
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://sbtimlee-git.github.io/chemsketch/"
            />
            <button
              type="button"
              className="adme-btn primary"
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => {
                onBaseUrlChange(normalizeBaseUrl(urlDraft));
                setShowUrlConfig(false);
              }}
            >
              적용
            </button>
            <button
              type="button"
              className="adme-btn"
              style={{ padding: '6px 10px', fontSize: 12 }}
              onClick={() => {
                setUrlDraft(DEFAULT_MOLPLY_URL);
                onBaseUrlChange(DEFAULT_MOLPLY_URL);
                setShowUrlConfig(false);
              }}
            >
              기본값
            </button>
          </div>
        )}

        <div className="sketcher-frame">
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
