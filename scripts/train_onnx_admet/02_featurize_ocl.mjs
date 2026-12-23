#!/usr/bin/env node
/**
 * Step 2: Parallel bit-exact featurization of all unique TDC SMILES using
 * the EXACT shared TypeScript featurizer (web/src/adme/featurizer.ts).
 *
 * Run from repo root:
 *   node --experimental-strip-types scripts/train_onnx_admet/02_featurize_ocl.mjs <data_dir>
 *
 * Outputs into <data_dir>:
 *   - features.f32   (Float32 binary matrix, shape [N, 1572], row-major little-endian)
 *   - valid_mask.u8  (Uint8 array, length N: 1 if valid OCL parse else 0)
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { featurizeSmiles, FEATURE_DIM } from '../../web/src/adme/featurizer.ts';

const __filename = fileURLToPath(import.meta.url);

if (!isMainThread) {
  const { smilesList, startIdx } = workerData;
  const n = smilesList.length;
  const featBuf = new Float32Array(n * FEATURE_DIM);
  const validBuf = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = featurizeSmiles(smilesList[i]);
    if (f) {
      featBuf.set(f, i * FEATURE_DIM);
      validBuf[i] = 1;
    }
    if ((i + 1) % 4000 === 0) {
      parentPort.postMessage({ type: 'progress', done: i + 1, total: n });
    }
  }
  parentPort.postMessage(
    { type: 'done', startIdx, featBuf: featBuf.buffer, validBuf: validBuf.buffer },
    [featBuf.buffer, validBuf.buffer]
  );
} else {
  const dataDir = process.argv[2];
  if (!dataDir) {
    console.error('Usage: node --experimental-strip-types 02_featurize_ocl.mjs <data_dir>');
    process.exit(1);
  }
  const smilesPath = path.join(dataDir, 'unique_smiles.txt');
  const smiles = fs
    .readFileSync(smilesPath, 'utf8')
    .split(/\r?\n/)
    .filter((s) => s.length > 0);
  const N = smiles.length;
  const nWorkers = Math.max(1, Math.min(os.cpus().length, 4));
  console.log(`Featurizing ${N} unique SMILES (dim=${FEATURE_DIM}) across ${nWorkers} workers...`);

  const t0 = performance.now();
  const fullFeat = new Float32Array(N * FEATURE_DIM);
  const fullValid = new Uint8Array(N);

  const chunkSize = Math.ceil(N / nWorkers);
  const promises = [];
  for (let w = 0; w < nWorkers; w++) {
    const startIdx = w * chunkSize;
    const endIdx = Math.min(N, startIdx + chunkSize);
    if (startIdx >= endIdx) continue;
    const slice = smiles.slice(startIdx, endIdx);
    promises.push(
      new Promise((resolve, reject) => {
        const worker = new Worker(__filename, {
          workerData: { smilesList: slice, startIdx },
          execArgv: ['--experimental-strip-types'],
        });
        worker.on('message', (msg) => {
          if (msg.type === 'progress') {
            const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
            console.log(`  [worker ${w}] ${msg.done}/${msg.total} (${elapsed}s)`);
          } else if (msg.type === 'done') {
            fullFeat.set(new Float32Array(msg.featBuf), msg.startIdx * FEATURE_DIM);
            fullValid.set(new Uint8Array(msg.validBuf), msg.startIdx);
            resolve();
          }
        });
        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (code !== 0) reject(new Error(`Worker ${w} exited with code ${code}`));
        });
      })
    );
  }

  await Promise.all(promises);
  const validCount = fullValid.reduce((a, b) => a + b, 0);
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`Done in ${elapsed}s — valid=${validCount}/${N} (${((validCount / N) * 100).toFixed(2)}%)`);

  fs.writeFileSync(path.join(dataDir, 'features.f32'), Buffer.from(fullFeat.buffer));
  fs.writeFileSync(path.join(dataDir, 'valid_mask.u8'), Buffer.from(fullValid.buffer));
  console.log(`Saved features.f32 (${(fullFeat.byteLength / 1e6).toFixed(1)} MB) and valid_mask.u8`);
}
