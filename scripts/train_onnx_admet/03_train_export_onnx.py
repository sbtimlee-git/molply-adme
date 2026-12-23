#!/usr/bin/env python3
"""
Step 3: Train 3-fold Multi-Task Two-Branch Residual MLP Ensemble on 24 TDC ADMET tasks,
evaluate strictly on untouched official TDC test splits, calibrate probabilities,
and export a compact self-contained ONNX model + metadata JSON for browser inference.

Run:
  .venv/bin/python scripts/train_onnx_admet/03_train_export_onnx.py \
      --data-dir <scratch_tdc_data> \
      --out-model web/public/models/admet_ensemble.onnx \
      --out-meta  web/public/models/admet_model_meta.json
"""

import argparse
import copy
import json
import math
import time
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.stats import spearmanr
from sklearn.metrics import mean_absolute_error, r2_score, roc_auc_score

ECFP_FCFP_DIM = 1536
DESC_DIM = 36
FEATURE_DIM = ECFP_FCFP_DIM + DESC_DIM  # 1572


def transform_target_np(y: np.ndarray, kind: str) -> np.ndarray:
    if kind == "identity":
        return y.astype(np.float32)
    if kind == "log1p":
        return np.log1p(np.clip(y, 0.0, None)).astype(np.float32)
    if kind == "ppb_logit":
        p = np.clip(y / 100.0, 0.01, 0.999)
        return np.log((p + 0.005) / (1.005 - p)).astype(np.float32)
    return y.astype(np.float32)


def invert_target_np(z: np.ndarray, kind: str, clip_lo: float, clip_hi: float) -> np.ndarray:
    if kind == "sigmoid":
        out = 1.0 / (1.0 + np.exp(-np.clip(z, -20.0, 20.0)))
    elif kind == "identity":
        out = z
    elif kind == "log1p":
        out = np.expm1(np.clip(z, -4.0, 7.0))
    elif kind == "ppb_logit":
        sig = 1.0 / (1.0 + np.exp(-np.clip(z, -20.0, 20.0)))
        out = 100.0 * (1.005 * sig - 0.005)
    else:
        out = z
    return np.clip(out, clip_lo, clip_hi).astype(np.float32)


class TwoBranchResADMETNet(nn.Module):
    """
    Two-Branch Residual Multi-Task ADMET Network:
      - Sparse fingerprint branch (1536 ECFP4+FCFP4 count) -> 384
      - Dense standardized PhysChem branch (36 descriptors) -> 64
      - Fused residual trunk (448 -> 320 -> ResBlock(320) -> 192)
      - Direct PhysChem skip into 24-task head (192 + 64 -> 24)
    Uses only universal ONNX ops (MatMul/Gemm, Add, Sub, Div, Clip, LayerNorm, Sigmoid/Mul, Concat).
    """

    def __init__(self, n_tasks: int, desc_mean: np.ndarray, desc_std: np.ndarray):
        super().__init__()
        self.register_buffer("desc_mean", torch.tensor(desc_mean, dtype=torch.float32))
        self.register_buffer("desc_std", torch.tensor(desc_std, dtype=torch.float32))

        self.fp_proj = nn.Linear(ECFP_FCFP_DIM, 384)
        self.fp_norm = nn.LayerNorm(384)
        self.fp_drop = nn.Dropout(0.30)

        self.desc_proj = nn.Linear(DESC_DIM, 64)
        self.desc_norm = nn.LayerNorm(64)
        self.desc_drop = nn.Dropout(0.10)

        self.fuse_fc = nn.Linear(384 + 64, 320)
        self.fuse_norm = nn.LayerNorm(320)
        self.fuse_drop = nn.Dropout(0.25)

        self.res_fc1 = nn.Linear(320, 320)
        self.res_norm1 = nn.LayerNorm(320)
        self.res_drop1 = nn.Dropout(0.25)
        self.res_fc2 = nn.Linear(320, 320)
        self.res_norm2 = nn.LayerNorm(320)

        self.neck_fc = nn.Linear(320, 192)
        self.neck_norm = nn.LayerNorm(192)
        self.neck_drop = nn.Dropout(0.15)

        self.head = nn.Linear(192 + 64, n_tasks)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        fp = x[:, :ECFP_FCFP_DIM]
        desc_raw = x[:, ECFP_FCFP_DIM:]
        desc = torch.clamp((desc_raw - self.desc_mean) / self.desc_std, -6.0, 6.0)

        h_fp = self.fp_drop(F.silu(self.fp_norm(self.fp_proj(fp))))
        h_desc = self.desc_drop(F.silu(self.desc_norm(self.desc_proj(desc))))

        h = self.fuse_drop(F.silu(self.fuse_norm(self.fuse_fc(torch.cat([h_fp, h_desc], dim=-1)))))
        r = self.res_drop1(F.silu(self.res_norm1(self.res_fc1(h))))
        r = self.res_norm2(self.res_fc2(r))
        h = F.silu(h + r)

        z = self.neck_drop(F.silu(self.neck_norm(self.neck_fc(h))))
        return self.head(torch.cat([z, h_desc], dim=-1))


class ADMETEnsembleExport(nn.Module):
    """
    Wraps K trained multi-task members + per-task calibration/unscaling into ONE ONNX graph.
    Input:  features   [B, 1572] float32
    Output: mean_preds [B, T]    float32 (calibrated probabilities / physical units)
            std_preds  [B, T]    float32 (epistemic ensemble std across K members)
    """

    def __init__(
        self,
        models: list[TwoBranchResADMETNet],
        task_specs: list[dict],
        y_mean: np.ndarray,
        y_std: np.ndarray,
        cls_temps: np.ndarray,
    ):
        super().__init__()
        self.models = nn.ModuleList(models)
        self.n_tasks = len(task_specs)
        self.transforms = [t["transform"] for t in task_specs]
        self.register_buffer("y_mean", torch.tensor(y_mean, dtype=torch.float32))
        self.register_buffer("y_std", torch.tensor(y_std, dtype=torch.float32))
        self.register_buffer("cls_temps", torch.tensor(cls_temps, dtype=torch.float32))
        self.register_buffer("clip_lo", torch.tensor([t["clip"][0] for t in task_specs], dtype=torch.float32))
        self.register_buffer("clip_hi", torch.tensor([t["clip"][1] for t in task_specs], dtype=torch.float32))

        # Build masks for branchless ONNX post-processing
        is_sig = np.array([1.0 if t["transform"] == "sigmoid" else 0.0 for t in task_specs], dtype=np.float32)
        is_id = np.array([1.0 if t["transform"] == "identity" else 0.0 for t in task_specs], dtype=np.float32)
        is_log = np.array([1.0 if t["transform"] == "log1p" else 0.0 for t in task_specs], dtype=np.float32)
        is_ppb = np.array([1.0 if t["transform"] == "ppb_logit" else 0.0 for t in task_specs], dtype=np.float32)
        self.register_buffer("is_sig", torch.tensor(is_sig))
        self.register_buffer("is_id", torch.tensor(is_id))
        self.register_buffer("is_log", torch.tensor(is_log))
        self.register_buffer("is_ppb", torch.tensor(is_ppb))

    def _postprocess(self, raw: torch.Tensor) -> torch.Tensor:
        sig_out = torch.sigmoid(raw / self.cls_temps)
        unscaled = raw * self.y_std + self.y_mean
        id_out = unscaled
        log_out = torch.exp(torch.clamp(unscaled, -4.0, 7.0)) - 1.0
        ppb_out = 100.0 * (1.005 * torch.sigmoid(unscaled) - 0.005)
        combined = (
            self.is_sig * sig_out
            + self.is_id * id_out
            + self.is_log * log_out
            + self.is_ppb * ppb_out
        )
        return torch.clamp(combined, self.clip_lo, self.clip_hi)

    def forward(self, features: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        preds = [self._postprocess(m(features)) for m in self.models]
        stacked = torch.stack(preds, dim=0)  # [K, B, T]
        mean_preds = stacked.mean(dim=0)
        var_preds = ((stacked - mean_preds.unsqueeze(0)) ** 2).mean(dim=0)
        std_preds = torch.sqrt(var_preds + 1e-8)
        return mean_preds, std_preds


def evaluate_predictions(
    preds_phys: np.ndarray,
    y_raw: np.ndarray,
    mask: np.ndarray,
    task_specs: list[dict],
) -> tuple[dict, float]:
    """Compute per-task metrics (AUROC for cls; Spearman, R2, MAE for reg) and macro score."""
    metrics = {}
    primary_scores = []
    for ti, spec in enumerate(task_specs):
        idx = mask[:, ti]
        if idx.sum() < 10:
            continue
        yt = y_raw[idx, ti]
        yp = preds_phys[idx, ti]
        if spec["type"] == "cls":
            if len(np.unique(yt)) < 2:
                continue
            auc = float(roc_auc_score(yt, yp))
            brier = float(np.mean((yp - yt) ** 2))
            metrics[spec["ui_key"]] = {
                "tdc_task": spec["tdc_task"],
                "type": "cls",
                "n_eval": int(idx.sum()),
                "auroc": round(auc, 4),
                "brier": round(brier, 4),
            }
            if spec["primary"]:
                primary_scores.append(auc)
        else:
            rho = float(spearmanr(yt, yp).statistic)
            if not math.isfinite(rho):
                rho = 0.0
            mae = float(mean_absolute_error(yt, yp))
            r2 = float(r2_score(yt, yp))
            metrics[spec["ui_key"]] = {
                "tdc_task": spec["tdc_task"],
                "type": "reg",
                "n_eval": int(idx.sum()),
                "spearman": round(rho, 4),
                "r2": round(r2, 4),
                "mae": round(mae, 4),
            }
            if spec["primary"]:
                # Map spearman in [0, 1] onto comparable scale to AUROC for model selection
                primary_scores.append(max(0.0, rho))
    macro = float(np.mean(primary_scores)) if primary_scores else 0.0
    return metrics, macro


def fit_temperature_scaling(
    oof_logits: np.ndarray,
    y_raw: np.ndarray,
    oof_mask: np.ndarray,
    task_specs: list[dict],
) -> np.ndarray:
    """Fit 1D scalar temperature T_k per binary classification task on out-of-fold validation predictions."""
    temps = np.ones(len(task_specs), dtype=np.float32)
    grid = np.linspace(0.55, 2.4, 38)
    for ti, spec in enumerate(task_specs):
        if spec["type"] != "cls":
            continue
        idx = oof_mask[:, ti]
        if idx.sum() < 30:
            continue
        logits = oof_logits[idx, ti].astype(np.float64)
        yt = y_raw[idx, ti].astype(np.float64)
        best_t = 1.0
        best_nll = float("inf")
        for t in grid:
            p = 1.0 / (1.0 + np.exp(-np.clip(logits / t, -20.0, 20.0)))
            p = np.clip(p, 1e-6, 1.0 - 1e-6)
            nll = -np.mean(yt * np.log(p) + (1.0 - yt) * np.log(1.0 - p))
            if nll < best_nll:
                best_nll = nll
                best_t = float(t)
        temps[ti] = best_t
    return temps


def train_single_fold(
    fold_id: int,
    seed: int,
    X: np.ndarray,
    y_scaled: np.ndarray,
    y_raw: np.ndarray,
    train_mask: np.ndarray,
    val_mask: np.ndarray,
    task_specs: list[dict],
    desc_mean: np.ndarray,
    desc_std: np.ndarray,
    y_mean: np.ndarray,
    y_std: np.ndarray,
    epochs: int,
    batch_size: int,
) -> tuple[TwoBranchResADMETNet, np.ndarray]:
    torch.manual_seed(seed)
    np.random.seed(seed)

    n_tasks = len(task_specs)
    is_cls = torch.tensor([1.0 if t["type"] == "cls" else 0.0 for t in task_specs], dtype=torch.float32)
    is_reg = 1.0 - is_cls

    # Inverse-sqrt task weights so small clinical tasks (DILI, HIA, Bioav, Caco2) aren't drowned out by 12k CYP tasks
    task_weights = np.zeros(n_tasks, dtype=np.float32)
    for ti, spec in enumerate(task_specs):
        cnt = max(200.0, float(train_mask[:, ti].sum()))
        w = float(np.clip(math.sqrt(2000.0 / cnt), 0.70, 2.50))
        if spec["primary"]:
            w *= 1.15
        else:
            w *= 0.75
        task_weights[ti] = w
    task_w_t = torch.tensor(task_weights, dtype=torch.float32)

    train_mol_idx = np.where(train_mask.any(axis=1))[0]
    val_mol_idx = np.where(val_mask.any(axis=1))[0]

    model = TwoBranchResADMETNet(n_tasks, desc_mean, desc_std)
    optimizer = torch.optim.AdamW(model.parameters(), lr=1.6e-3, weight_decay=2.5e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=8e-5)

    best_score = -1.0
    best_state = None
    best_val_raw = None

    X_val_t = torch.from_numpy(X[val_mol_idx])

    for ep in range(1, epochs + 1):
        model.train()
        perm = np.random.permutation(train_mol_idx)
        total_loss = 0.0
        n_batches = 0

        for start in range(0, len(perm), batch_size):
            b_idx = perm[start : start + batch_size]
            xb = torch.from_numpy(X[b_idx])
            yb = torch.from_numpy(y_scaled[b_idx])
            mb = torch.from_numpy(train_mask[b_idx].astype(np.float32))

            optimizer.zero_grad(set_to_none=True)
            out = model(xb)

            # Mild label smoothing (0.02) on binary classification for sharp calibration
            yb_smooth = yb * 0.96 + 0.02
            cls_loss = F.binary_cross_entropy_with_logits(out, yb_smooth, reduction="none")
            reg_loss = F.smooth_l1_loss(out, yb, beta=0.5, reduction="none")
            per_elem = (is_cls * cls_loss + is_reg * reg_loss) * mb

            # Average per task across present samples in batch, then weight by task_w
            task_counts = mb.sum(dim=0)
            present = task_counts > 0
            per_task = torch.where(present, per_elem.sum(dim=0) / torch.clamp(task_counts, min=1.0), torch.zeros_like(task_counts))
            loss = (per_task * task_w_t * present.float()).sum() / torch.clamp((task_w_t * present.float()).sum(), min=1.0)

            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()
            total_loss += float(loss.item())
            n_batches += 1

        scheduler.step()

        # Evaluate on validation fold every 2 epochs (and final 5 epochs)
        if ep % 2 == 0 or ep >= epochs - 4:
            model.eval()
            with torch.no_grad():
                val_raw_chunks = []
                for s in range(0, len(val_mol_idx), 1024):
                    val_raw_chunks.append(model(X_val_t[s : s + 1024]).numpy())
                val_raw = np.concatenate(val_raw_chunks, axis=0)

            val_phys = np.zeros_like(val_raw)
            for ti, spec in enumerate(task_specs):
                z = val_raw[:, ti] if spec["type"] == "cls" else val_raw[:, ti] * y_std[ti] + y_mean[ti]
                val_phys[:, ti] = invert_target_np(z, spec["transform"], spec["clip"][0], spec["clip"][1])

            _, macro = evaluate_predictions(val_phys, y_raw[val_mol_idx], val_mask[val_mol_idx], task_specs)
            if macro > best_score:
                best_score = macro
                best_state = copy.deepcopy(model.state_dict())
                best_val_raw = val_raw.copy()
            if ep % 6 == 0 or ep == epochs:
                print(f"    [fold {fold_id}] ep {ep:2d}/{epochs}  loss={total_loss/max(1,n_batches):.4f}  val_macro={macro:.4f} (best={best_score:.4f})")

    model.load_state_dict(best_state)
    model.eval()
    return model, best_val_raw


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--out-model", required=True)
    ap.add_argument("--out-meta", required=True)
    ap.add_argument("--epochs", type=int, default=26)
    ap.add_argument("--batch-size", type=int, default=256)
    ap.add_argument("--folds", type=int, default=3)
    args = ap.parse_args()

    torch.set_num_threads(2)
    t_start = time.time()

    data_dir = Path(args.data_dir)
    task_specs = json.loads((data_dir / "task_specs.json").read_text(encoding="utf-8"))
    n_tasks = len(task_specs)
    npz = np.load(data_dir / "multitask_targets.npz")
    y_raw = npz["y_raw"].astype(np.float32)
    split_mat = npz["split_mat"].astype(np.int8)

    valid_mask = np.fromfile(data_dir / "valid_mask.u8", dtype=np.uint8)
    n_mols = len(valid_mask)
    X = np.fromfile(data_dir / "features.f32", dtype=np.float32).reshape(n_mols, FEATURE_DIM)
    # Replace any non-finite values defensively
    X = np.nan_to_num(X, nan=0.0, posinf=0.0, neginf=0.0)

    # Zero out molecules that failed OCL parsing
    bad = valid_mask == 0
    if bad.any():
        print(f"Skipping {int(bad.sum())} unparseable SMILES out of {n_mols}")
        split_mat[bad, :] = 0

    # Strict official masks:
    #   train_val_mask = split in (1, 2)
    #   test_mask      = split == 3  (100% UNTOUCHED during training, scaling, and calibration!)
    train_only_mask = split_mat == 1
    valid_only_mask = split_mat == 2
    train_val_mask = (split_mat == 1) | (split_mat == 2)
    test_mask = split_mat == 3

    # Compute PhysChem descriptor normalization strictly on train_val molecules (no test leakage!)
    tv_mol_idx = np.where(train_val_mask.any(axis=1))[0]
    desc_tv = X[tv_mol_idx, ECFP_FCFP_DIM:]
    desc_mean = desc_tv.mean(axis=0).astype(np.float32)
    desc_std = np.maximum(desc_tv.std(axis=0), 1e-3).astype(np.float32)

    # Transform & z-score regression targets strictly on train_val labels
    y_scaled = np.zeros_like(y_raw, dtype=np.float32)
    y_mean = np.zeros(n_tasks, dtype=np.float32)
    y_std = np.ones(n_tasks, dtype=np.float32)

    for ti, spec in enumerate(task_specs):
        present = train_val_mask[:, ti]
        if spec["type"] == "cls":
            y_scaled[:, ti] = np.nan_to_num(y_raw[:, ti], nan=0.0)
        else:
            yt_all = transform_target_np(np.nan_to_num(y_raw[:, ti], nan=0.0), spec["transform"])
            m = float(yt_all[present].mean())
            s = max(1e-3, float(yt_all[present].std()))
            y_mean[ti] = m
            y_std[ti] = s
            y_scaled[:, ti] = (yt_all - m) / s

    # Build 3 folds over train+valid (never touching split==3 test!)
    # Fold 0: official train (split==1) / official valid (split==2)
    # Fold 1..K-1: deterministic molecule-level 88%/12% splits of train_val
    models: list[TwoBranchResADMETNet] = []
    oof_raw = np.zeros((n_mols, n_tasks), dtype=np.float32)
    oof_counts = np.zeros((n_mols, n_tasks), dtype=np.float32)

    for f in range(args.folds):
        print(f"\n=== Training Fold {f+1}/{args.folds} ===")
        if f == 0:
            tr_m = train_only_mask
            va_m = valid_only_mask
        else:
            rng = np.random.default_rng(1000 + f * 97)
            is_val_mol = rng.random(n_mols) < 0.125
            va_m = train_val_mask & is_val_mol[:, None]
            tr_m = train_val_mask & (~is_val_mol[:, None])

        model, val_raw = train_single_fold(
            fold_id=f,
            seed=42 + f * 101,
            X=X,
            y_scaled=y_scaled,
            y_raw=y_raw,
            train_mask=tr_m,
            val_mask=va_m,
            task_specs=task_specs,
            desc_mean=desc_mean,
            desc_std=desc_std,
            y_mean=y_mean,
            y_std=y_std,
            epochs=args.epochs,
            batch_size=args.batch_size,
        )
        models.append(model)
        val_mol_idx = np.where(va_m.any(axis=1))[0]
        oof_raw[val_mol_idx] += val_raw
        oof_counts[val_mol_idx] += va_m[val_mol_idx].astype(np.float32)

    # Fit per-task temperature scaling on out-of-fold validation logits
    oof_mask = oof_counts > 0
    oof_avg = np.where(oof_mask, oof_raw / np.maximum(oof_counts, 1.0), 0.0)
    cls_temps = fit_temperature_scaling(oof_avg, y_raw, oof_mask, task_specs)
    print("\nCalibrated classification temperatures:")
    for ti, spec in enumerate(task_specs):
        if spec["type"] == "cls":
            print(f"  {spec['ui_key']:18s}: T={cls_temps[ti]:.2f}")

    # Build unified Ensemble ONNX module
    ensemble = ADMETEnsembleExport(models, task_specs, y_mean, y_std, cls_temps)
    ensemble.eval()

    # Evaluate PyTorch ensemble strictly on official untouched TDC test set
    test_mol_idx = np.where(test_mask.any(axis=1))[0]
    with torch.no_grad():
        mean_chunks, std_chunks = [], []
        for s in range(0, len(test_mol_idx), 1024):
            mp, sp = ensemble(torch.from_numpy(X[test_mol_idx[s : s + 1024]]))
            mean_chunks.append(mp.numpy())
            std_chunks.append(sp.numpy())
        test_mean = np.concatenate(mean_chunks, axis=0)
        test_std = np.concatenate(std_chunks, axis=0)

    test_metrics, test_macro = evaluate_predictions(test_mean, y_raw[test_mol_idx], test_mask[test_mol_idx], task_specs)
    print(f"\n=== OFFICIAL TDC TEST SET RESULTS (Macro Primary = {test_macro:.4f}) ===")
    for k, m in test_metrics.items():
        if m["type"] == "cls":
            print(f"  {k:18s} ({m['tdc_task']:24s}) n={m['n_eval']:4d}  AUROC={m['auroc']:.4f}  Brier={m['brier']:.4f}")
        else:
            print(f"  {k:18s} ({m['tdc_task']:24s}) n={m['n_eval']:4d}  Spearman={m['spearman']:.4f}  R2={m['r2']:.4f}  MAE={m['mae']:.4f}")

    # Export ONNX model (single self-contained file, dynamic batch axis)
    out_model = Path(args.out_model)
    out_model.parent.mkdir(parents=True, exist_ok=True)
    fp32_path = out_model.with_suffix(".fp32.onnx")

    dummy = torch.randn(2, FEATURE_DIM, dtype=torch.float32)
    torch.onnx.export(
        ensemble,
        (dummy,),
        str(fp32_path),
        input_names=["features"],
        output_names=["mean_preds", "std_preds"],
        dynamic_axes={
            "features": {0: "batch"},
            "mean_preds": {0: "batch"},
            "std_preds": {0: "batch"},
        },
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    onnx.checker.check_model(str(fp32_path))

    # Quantize linear weights to dynamic INT8 (QUInt8) for 4x smaller GitHub Pages download (~2.8 MB!)
    from onnxruntime.quantization import QuantType, quantize_dynamic

    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(out_model),
        weight_type=QuantType.QUInt8,
        op_types_to_quantize=["MatMul", "Gemm"],
    )

    # Verify INT8 ONNX parity vs PyTorch FP32 on the full official TDC test set!
    sess = ort.InferenceSession(str(out_model), providers=["CPUExecutionProvider"])
    ort_chunks, ort_std_chunks = [], []
    for s in range(0, len(test_mol_idx), 1024):
        mp, sp = sess.run(None, {"features": X[test_mol_idx[s : s + 1024]]})
        ort_chunks.append(mp)
        ort_std_chunks.append(sp)
    ort_mean = np.concatenate(ort_chunks, axis=0)
    ort_std = np.concatenate(ort_std_chunks, axis=0)

    ort_metrics, ort_macro = evaluate_predictions(ort_mean, y_raw[test_mol_idx], test_mask[test_mol_idx], task_specs)
    cls_idx = [i for i, t in enumerate(task_specs) if t["type"] == "cls"]
    max_cls_diff = float(np.max(np.abs(ort_mean[:, cls_idx] - test_mean[:, cls_idx])))
    mean_cls_diff = float(np.mean(np.abs(ort_mean[:, cls_idx] - test_mean[:, cls_idx])))

    fp32_mb = fp32_path.stat().st_size / 1e6
    int8_mb = out_model.stat().st_size / 1e6
    print(f"\nONNX Size: FP32={fp32_mb:.2f} MB -> INT8={int8_mb:.2f} MB")
    print(f"INT8 vs FP32 parity: test_macro {test_macro:.4f} -> {ort_macro:.4f} | cls mean_diff={mean_cls_diff:.5f}, max_diff={max_cls_diff:.5f}")

    # Clean up temporary fp32 artifact so only final compact INT8 model is stored in web/public/models
    fp32_path.unlink(missing_ok=True)

    # Compute typical ensemble std per task (50th & 90th percentile on test set) for UI confidence badges!
    confidence_thresholds = {}
    for ti, spec in enumerate(task_specs):
        idx = test_mask[:, ti]
        if idx.sum() < 10:
            continue
        # Map test_mol_idx subset
        sub_mask = test_mask[test_mol_idx, ti]
        stds = ort_std[sub_mask, ti]
        confidence_thresholds[spec["ui_key"]] = {
            "p50_std": round(float(np.percentile(stds, 50)), 4),
            "p85_std": round(float(np.percentile(stds, 85)), 4),
        }

    meta = {
        "modelVersion": "1.0.0",
        "architecture": f"{args.folds}-Fold Two-Branch Residual Multi-Task MLP Ensemble (INT8 ONNX)",
        "featureDim": FEATURE_DIM,
        "featurizer": "ECFP4-count(1024) + FCFP4-pharmacophore-count(512) + OCL-PhysChem(36)",
        "dataset": "Therapeutics Data Commons (TDC) ADME + Tox (24 endpoints, ~119k measurements)",
        "modelSizeMB": round(int8_mb, 2),
        "nEnsembleMembers": args.folds,
        "testMacroPrimaryScore": round(ort_macro, 4),
        "tasks": [
            {
                "index": ti,
                "uiKey": spec["ui_key"],
                "tdcTask": spec["tdc_task"],
                "type": spec["type"],
                "primary": spec["primary"],
                "nTrainVal": spec["n_train"] + spec["n_valid"],
                "nTest": spec["n_test"],
                "metrics": ort_metrics.get(spec["ui_key"], {}),
                "stdThresholds": confidence_thresholds.get(spec["ui_key"], {}),
            }
            for ti, spec in enumerate(task_specs)
        ],
    }

    out_meta = Path(args.out_meta)
    out_meta.parent.mkdir(parents=True, exist_ok=True)
    out_meta.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"\nSaved ONNX model to {out_model} ({int8_mb:.2f} MB) and metadata to {out_meta}")
    print(f"Total training + export wall time: {time.time() - t_start:.1f}s")


if __name__ == "__main__":
    main()
