import { FEATURE_DIM, featurizeSmiles } from './featurizer';

export type OnnxEngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface OnnxTaskMeta {
  index: number;
  uiKey: string;
  tdcTask: string;
  type: 'cls' | 'reg';
  primary: boolean;
  nTrainVal: number;
  nTest: number;
  metrics: {
    tdc_task?: string;
    type?: string;
    n_eval?: number;
    auroc?: number;
    brier?: number;
    spearman?: number;
    r2?: number;
    mae?: number;
  };
  stdThresholds?: {
    p50_std?: number;
    p85_std?: number;
  };
}

export interface OnnxModelMeta {
  modelVersion: string;
  architecture: string;
  featureDim: number;
  featurizer: string;
  dataset: string;
  modelSizeMB: number;
  nEnsembleMembers: number;
  testMacroPrimaryScore: number;
  tasks: OnnxTaskMeta[];
}

export interface OnnxEndpointPred {
  value: number;
  std: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface OnnxAdmetPrediction {
  smiles: string;
  endpoints: Record<string, OnnxEndpointPred>;
  inferenceMs: number;
}

type OrtModule = typeof import('onnxruntime-web/wasm');
type OrtSession = import('onnxruntime-web/wasm').InferenceSession;

let engineStatus: OnnxEngineStatus = 'idle';
let engineError: string | null = null;
let mlEnabled = true;
let ortRef: OrtModule | null = null;
let sessionRef: OrtSession | null = null;
let modelMetaRef: OnnxModelMeta | null = null;
let loadLatencyMs = 0;
let lastBatchInferenceMs = 0;
let initPromise: Promise<boolean> | null = null;

// Serialized execution queue to avoid overlapping single-threaded WASM session.run() calls
let runQueue: Promise<unknown> = Promise.resolve();

const MAX_CACHE_SIZE = 2000;
const mlPredCache = new Map<string, OnnxAdmetPrediction>();
const statusListeners = new Set<() => void>();

function notifyListeners(): void {
  for (const fn of statusListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeOnnxEngine(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function getOnnxEngineState(): {
  status: OnnxEngineStatus;
  enabled: boolean;
  error: string | null;
  meta: OnnxModelMeta | null;
  loadLatencyMs: number;
  lastBatchInferenceMs: number;
  cachedCount: number;
} {
  return {
    status: engineStatus,
    enabled: mlEnabled,
    error: engineError,
    meta: modelMetaRef,
    loadLatencyMs,
    lastBatchInferenceMs,
    cachedCount: mlPredCache.size,
  };
}

export function getOnnxModelMeta(): OnnxModelMeta | null {
  return modelMetaRef;
}

export function getOnnxTaskMeta(uiKey: string): OnnxTaskMeta | undefined {
  return modelMetaRef?.tasks.find((t) => t.uiKey === uiKey);
}

export function isMlEngineEnabled(): boolean {
  return mlEnabled;
}

export function setMlEngineEnabled(enabled: boolean): void {
  if (mlEnabled !== enabled) {
    mlEnabled = enabled;
    notifyListeners();
  }
}

export function getCachedMlPrediction(canonicalSmiles: string): OnnxAdmetPrediction | null {
  if (!mlEnabled) return null;
  return mlPredCache.get(canonicalSmiles) ?? null;
}

export function setCachedMlPredictionForTest(
  smiles: string,
  pred: OnnxAdmetPrediction,
  meta?: OnnxModelMeta
): void {
  mlPredCache.set(smiles, pred);
  if (meta) modelMetaRef = meta;
}

export function clearMlPredictionCache(): void {
  mlPredCache.clear();
}

function classifyConfidence(std: number, task: OnnxTaskMeta): 'high' | 'medium' | 'low' {
  const p50 = task.stdThresholds?.p50_std;
  const p85 = task.stdThresholds?.p85_std;
  if (typeof p50 === 'number' && typeof p85 === 'number' && p85 > 0) {
    if (std <= Math.max(p50 * 1.15, 0.015)) return 'high';
    if (std <= Math.max(p85 * 1.25, 0.04)) return 'medium';
    return 'low';
  }
  if (task.type === 'cls') {
    return std <= 0.06 ? 'high' : std <= 0.14 ? 'medium' : 'low';
  }
  return 'medium';
}

/**
 * Lazy-load self-hosted onnxruntime-web WASM + compact TDC Multi-Task ONNX ensemble.
 * 100% same-origin (./ort/ and ./models/); zero external network or server calls.
 */
export async function initOnnxMlEngine(baseUrl = '.'): Promise<boolean> {
  if (engineStatus === 'ready' && sessionRef && modelMetaRef) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const t0 = performance.now();
    engineStatus = 'loading';
    engineError = null;
    notifyListeners();

    try {
      const cleanBase = baseUrl.replace(/\/+$/, '');
      const resolveAssetUrl = (relPath: string): string => {
        if (typeof window !== 'undefined' && window.location?.href) {
          // Ensure directory base ends with '/' so './ort/' resolves under /molply-adme/dev/ort/
          const pageUrl = window.location.href.split(/[?#]/)[0];
          const dirBase = pageUrl.endsWith('/') || pageUrl.endsWith('.html')
            ? pageUrl
            : `${pageUrl}/`;
          return new URL(`${cleanBase}/${relPath}`.replace(/^\.\//, ''), dirBase).href;
        }
        return `${cleanBase}/${relPath}`;
      };

      const metaRes = await fetch(resolveAssetUrl('models/admet_model_meta.json'));
      if (!metaRes.ok) {
        throw new Error(`Failed to fetch model metadata (${metaRes.status})`);
      }
      const meta: OnnxModelMeta = await metaRes.json();

      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;

      const modelRes = await fetch(resolveAssetUrl('models/admet_ensemble.onnx'));
      if (!modelRes.ok) {
        throw new Error(`Failed to fetch ONNX model (${modelRes.status})`);
      }
      const modelBuf = new Uint8Array(await modelRes.arrayBuffer());

      const session = await ort.InferenceSession.create(modelBuf, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });

      ortRef = ort;
      sessionRef = session;
      modelMetaRef = meta;
      loadLatencyMs = Math.round(performance.now() - t0);
      engineStatus = 'ready';
      notifyListeners();
      return true;
    } catch (err) {
      engineStatus = 'error';
      engineError = err instanceof Error ? err.message : 'Failed to initialize ONNX ML engine';
      initPromise = null;
      notifyListeners();
      return false;
    }
  })();

  return initPromise;
}

/**
 * Run batched local ONNX inference on any uncached canonical SMILES and store results in memory.
 * Returns the count of newly predicted molecules.
 */
export async function predictMlBatch(smilesList: string[]): Promise<number> {
  if (!mlEnabled || engineStatus !== 'ready' || !sessionRef || !ortRef || !modelMetaRef) {
    return 0;
  }

  const uncached: string[] = [];
  const seen = new Set<string>();
  for (const raw of smilesList) {
    const smi = raw?.trim();
    if (!smi || seen.has(smi) || mlPredCache.has(smi)) continue;
    seen.add(smi);
    uncached.push(smi);
  }
  if (uncached.length === 0) return 0;

  // Featurize using the exact shared TypeScript featurizer (1572 dims per molecule)
  const validSmiles: string[] = [];
  const featRows: Float32Array[] = [];
  for (const smi of uncached) {
    const f = featurizeSmiles(smi);
    if (f) {
      validSmiles.push(smi);
      featRows.push(f);
    }
  }
  if (validSmiles.length === 0) return 0;

  const batchSize = validSmiles.length;
  const flat = new Float32Array(batchSize * FEATURE_DIM);
  for (let i = 0; i < batchSize; i++) {
    flat.set(featRows[i], i * FEATURE_DIM);
  }

  const session = sessionRef;
  const ort = ortRef;
  const meta = modelMetaRef;

  const runTask = async (): Promise<number> => {
    const t0 = performance.now();
    const inputTensor = new ort.Tensor('float32', flat, [batchSize, FEATURE_DIM]);
    const outputs = await session.run({ features: inputTensor });
    const meanData = outputs.mean_preds.data as Float32Array;
    const stdData = outputs.std_preds.data as Float32Array;
    const nTasks = meta.tasks.length;
    const elapsed = Math.round((performance.now() - t0) * 10) / 10;
    lastBatchInferenceMs = elapsed;

    // Evict oldest entries if cache grows large
    if (mlPredCache.size + batchSize > MAX_CACHE_SIZE) {
      const toDrop = Math.max(batchSize, 200);
      let dropped = 0;
      for (const k of mlPredCache.keys()) {
        mlPredCache.delete(k);
        if (++dropped >= toDrop) break;
      }
    }

    for (let i = 0; i < batchSize; i++) {
      const smi = validSmiles[i];
      const epMap: Record<string, OnnxEndpointPred> = {};
      const rowOff = i * nTasks;
      for (let ti = 0; ti < nTasks; ti++) {
        const task = meta.tasks[ti];
        const v = Number(meanData[rowOff + ti]);
        const s = Number(stdData[rowOff + ti]);
        epMap[task.uiKey] = {
          value: Number.isFinite(v) ? v : 0,
          std: Number.isFinite(s) ? s : 0,
          confidence: classifyConfidence(s, task),
        };
      }
      mlPredCache.set(smi, {
        smiles: smi,
        endpoints: epMap,
        inferenceMs: elapsed,
      });
    }
    return batchSize;
  };

  const next = runQueue.then(runTask, runTask);
  runQueue = next.catch(() => 0);
  return next;
}
