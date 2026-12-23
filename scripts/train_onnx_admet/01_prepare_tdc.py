#!/usr/bin/env python3
"""
Step 1: Prepare unified 24-task TDC ADMET dataset from sanitized parquet mirrors.

Outputs into --out-dir:
  - unique_smiles.txt          (one SMILES per line, index 0..N-1)
  - multitask_targets.npz      (y_raw [N, T], split_code [N, T]: 0=missing, 1=train, 2=valid, 3=test)
  - task_specs.json            (task names, UI key mapping, types, transforms, sample counts)
"""

import argparse
import json
from pathlib import Path
import numpy as np
import pandas as pd

TASK_SPECS = [
    # 18 Primary UI Endpoints (15 core + CYP2C19 + CYP1A2 + ClinTox)
    {"tdc_task": "solubility_aqsoldb",      "ui_key": "solubility_logs", "source": "adme", "type": "reg", "transform": "identity", "clip": [-12.0, 2.0],  "primary": True},
    {"tdc_task": "caco2_wang",              "ui_key": "caco2",           "source": "adme", "type": "reg", "transform": "identity", "clip": [-7.5, -3.5],  "primary": True},
    {"tdc_task": "hia_hou",                 "ui_key": "hia",             "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "bioavailability_ma",      "ui_key": "bioavailability", "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "pgp_broccatelli",         "ui_key": "pgp_substrate",   "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "bbb_martins",             "ui_key": "bbb",             "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "ppbr_az",                 "ui_key": "ppb",             "source": "adme", "type": "reg", "transform": "ppb_logit","clip": [5.0, 99.9],   "primary": True},
    {"tdc_task": "cyp3a4_veith",            "ui_key": "cyp3a4_inh",      "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "cyp2d6_veith",            "ui_key": "cyp2d6_inh",      "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "cyp2c9_veith",            "ui_key": "cyp2c9_inh",      "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "cyp2c19_veith",           "ui_key": "cyp2c19_inh",     "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "cyp1a2_veith",            "ui_key": "cyp1a2_inh",      "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "clearance_hepatocyte_az", "ui_key": "clearance_hep",   "source": "adme", "type": "reg", "transform": "log1p",    "clip": [3.0, 150.0],  "primary": True},
    {"tdc_task": "half_life_obach",         "ui_key": "half_life",       "source": "adme", "type": "reg", "transform": "log1p",    "clip": [0.1, 200.0],  "primary": True},
    {"tdc_task": "herg_karim",              "ui_key": "herg",            "source": "tox",  "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "ames",                    "ui_key": "ames",            "source": "tox",  "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "dili",                    "ui_key": "dili",            "source": "tox",  "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    {"tdc_task": "clintox",                 "ui_key": "clintox",         "source": "tox",  "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": True},
    # 6 Auxiliary Multi-Task Representation-Boosting Tasks
    {"tdc_task": "herg",                    "ui_key": "aux_herg_tdc",    "source": "tox",  "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": False},
    {"tdc_task": "lipophilicity_astrazeneca","ui_key": "aux_logd74",     "source": "adme", "type": "reg", "transform": "identity", "clip": [-2.0, 5.5],   "primary": False},
    {"tdc_task": "clearance_microsome_az",  "ui_key": "aux_cl_mic",      "source": "adme", "type": "reg", "transform": "log1p",    "clip": [3.0, 150.0],  "primary": False},
    {"tdc_task": "vdss_lombardo",           "ui_key": "aux_vdss",        "source": "adme", "type": "reg", "transform": "log1p",    "clip": [0.02, 200.0], "primary": False},
    {"tdc_task": "pampa_ncats",             "ui_key": "aux_pampa",       "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": False},
    {"tdc_task": "hlm",                     "ui_key": "aux_hlm",         "source": "adme", "type": "cls", "transform": "sigmoid",  "clip": [0.0, 1.0],    "primary": False},
]

SPLIT_MAP = {"train": 1, "valid": 2, "test": 3}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", required=True, help="Directory with adme.parquet and tox.parquet")
    ap.add_argument("--out-dir", required=True, help="Output directory for prepared tables")
    args = ap.parse_args()

    data_dir = Path(args.data_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    adme_needed = {t["tdc_task"] for t in TASK_SPECS if t["source"] == "adme"}
    tox_needed = {t["tdc_task"] for t in TASK_SPECS if t["source"] == "tox"}

    adme = pd.read_parquet(data_dir / "adme.parquet")
    adme = adme[adme["Task"].isin(adme_needed)].copy()

    tox = pd.read_parquet(data_dir / "tox.parquet")
    tox = tox[tox["Task"].isin(tox_needed)].copy()

    df = pd.concat([adme, tox], ignore_index=True)
    df = df.dropna(subset=["SMILES", "Y", "split"])
    df["SMILES"] = df["SMILES"].astype(str).str.strip()
    df = df[df["SMILES"].str.len() > 0]

    # Deduplicate (Task, SMILES) keeping highest-priority split (test > valid > train) to avoid leakage
    df["split_code"] = df["split"].map(SPLIT_MAP).astype(np.int8)
    df = df.sort_values("split_code", ascending=False).groupby(["Task", "SMILES"], as_index=False).agg(
        Y=("Y", "mean"),
        split_code=("split_code", "first"),
    )

    unique_smiles = sorted(df["SMILES"].unique().tolist())
    smi_to_idx = {s: i for i, s in enumerate(unique_smiles)}
    n_mols = len(unique_smiles)
    n_tasks = len(TASK_SPECS)

    y_raw = np.full((n_mols, n_tasks), np.nan, dtype=np.float32)
    split_mat = np.zeros((n_mols, n_tasks), dtype=np.int8)

    task_stats = []
    for ti, spec in enumerate(TASK_SPECS):
        sub = df[df["Task"] == spec["tdc_task"]]
        idxs = np.array([smi_to_idx[s] for s in sub["SMILES"]], dtype=np.int32)
        vals = sub["Y"].to_numpy(dtype=np.float32)
        if spec["type"] == "cls":
            vals = (vals >= 0.5).astype(np.float32)
        y_raw[idxs, ti] = vals
        split_mat[idxs, ti] = sub["split_code"].to_numpy(dtype=np.int8)

        n_tr = int((split_mat[:, ti] == 1).sum())
        n_va = int((split_mat[:, ti] == 2).sum())
        n_te = int((split_mat[:, ti] == 3).sum())
        entry = dict(spec)
        entry.update({"index": ti, "n_train": n_tr, "n_valid": n_va, "n_test": n_te, "n_total": n_tr + n_va + n_te})
        task_stats.append(entry)
        print(f"  [{ti:2d}] {spec['ui_key']:18s} ({spec['tdc_task']:26s}) train={n_tr:5d} valid={n_va:4d} test={n_te:4d}")

    (out_dir / "unique_smiles.txt").write_text("\n".join(unique_smiles) + "\n", encoding="utf-8")
    np.savez_compressed(out_dir / "multitask_targets.npz", y_raw=y_raw, split_mat=split_mat)
    (out_dir / "task_specs.json").write_text(json.dumps(task_stats, indent=2), encoding="utf-8")
    print(f"\nPrepared {n_mols} unique SMILES across {n_tasks} TDC ADMET tasks in {out_dir}")


if __name__ == "__main__":
    main()
