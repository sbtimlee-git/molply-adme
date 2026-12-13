import { ExportPayload } from '../core/types';

export interface EmbedLoadRequest {
  smiles?: string;
  molfile?: string;
  name?: string;
  height?: number;
  hostLabel?: string;
  atomHighlights?: Record<number, string>;
}

export interface EmbedConfig {
  isEmbedded: boolean;
  isStreamlit: boolean;
  initialSmiles?: string;
}

/**
 * Detect whether ChemSketch is running inside an iframe (e.g. DockStudio Streamlit component)
 * or opened with `?embed=1`.
 */
export function detectEmbedConfig(): EmbedConfig {
  if (typeof window === 'undefined') {
    return { isEmbedded: false, isStreamlit: false };
  }
  const params = new URLSearchParams(window.location.search);
  const isIframe = window.parent !== window;
  const embedParam = params.get('embed') === '1' || params.get('embed') === 'true';
  const streamlitParam = params.get('streamlit') === '1' || params.has('streamlitUrl');
  const initialSmiles = params.get('smiles') ?? undefined;

  return {
    isEmbedded: isIframe || embedParam || streamlitParam,
    isStreamlit: streamlitParam || isIframe,
    initialSmiles,
  };
}

/**
 * Initialize bidirectional bridge supporting:
 * 1. Streamlit Custom Component v1 protocol (`streamlit:componentReady`, `streamlit:render`, `streamlit:setComponentValue`)
 * 2. Standard iframe `postMessage` protocol (`chemsketch:ready`, `chemsketch:load`, `chemsketch:change`, `chemsketch:export`)
 */
export function setupEmbedBridge(onLoadRequest: (req: EmbedLoadRequest) => void): {
  emitChange: (payload: ExportPayload) => void;
  emitExport: (payload: ExportPayload) => void;
  setFrameHeight: (height: number) => void;
  cleanup: () => void;
} {
  if (typeof window === 'undefined' || window.parent === window) {
    return {
      emitChange: () => {},
      emitExport: () => {},
      setFrameHeight: () => {},
      cleanup: () => {},
    };
  }

  const postToParent = (msg: Record<string, unknown>) => {
    try {
      window.parent.postMessage(msg, '*');
    } catch {
      // Ignore cross-origin errors
    }
  };

  // Announce readiness to both Streamlit and generic host apps
  postToParent({ isStreamlitMessage: true, type: 'streamlit:componentReady', apiVersion: 1 });
  postToParent({ type: 'chemsketch:ready', version: '1.1.0' });

  const parseHighlights = (raw: unknown): Record<number, string> | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && idx >= 0 && typeof v === 'string' && v.trim()) {
        out[idx] = v.trim();
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const handleMessage = (event: MessageEvent) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    // Streamlit render event
    if (data.type === 'streamlit:render' && data.args) {
      const args = data.args as Record<string, unknown>;
      if (
        typeof args.smiles === 'string' ||
        typeof args.molfile === 'string' ||
        typeof args.hostLabel === 'string' ||
        args.atomHighlights
      ) {
        onLoadRequest({
          smiles: typeof args.smiles === 'string' ? args.smiles : undefined,
          molfile: typeof args.molfile === 'string' ? args.molfile : undefined,
          name: typeof args.name === 'string' ? args.name : undefined,
          height: typeof args.height === 'number' ? args.height : undefined,
          hostLabel: typeof args.hostLabel === 'string' ? args.hostLabel : undefined,
          atomHighlights: parseHighlights(args.atomHighlights),
        });
      }
      if (typeof args.height === 'number') {
        postToParent({ isStreamlitMessage: true, type: 'streamlit:setFrameHeight', height: args.height });
      }
      return;
    }

    // Generic iframe load event
    if (data.type === 'chemsketch:load') {
      onLoadRequest({
        smiles: typeof data.smiles === 'string' ? data.smiles : undefined,
        molfile: typeof data.molfile === 'string' ? data.molfile : undefined,
        name: typeof data.name === 'string' ? data.name : undefined,
        hostLabel: typeof data.hostLabel === 'string' ? data.hostLabel : undefined,
        atomHighlights: parseHighlights(data.atomHighlights),
      });
    }
  };

  window.addEventListener('message', handleMessage);

  return {
    emitChange: (payload) => {
      postToParent({ type: 'chemsketch:change', payload });
    },
    emitExport: (payload) => {
      postToParent({ type: 'chemsketch:export', payload });
      postToParent({
        isStreamlitMessage: true,
        type: 'streamlit:setComponentValue',
        value: payload,
      });
    },
    setFrameHeight: (height) => {
      postToParent({ isStreamlitMessage: true, type: 'streamlit:setFrameHeight', height });
    },
    cleanup: () => {
      window.removeEventListener('message', handleMessage);
    },
  };
}
