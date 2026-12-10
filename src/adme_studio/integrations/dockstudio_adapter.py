"""
Optional DockStudio Plugin Adapter.

ADME Studio runs 100% standalone without DockStudio installed.
When `dockstudio` is added later (`uv add git+https://github.com/sbtimlee-git/dockstudio.git`),
this adapter automatically unlocks:
  1. Batch AutoDock Vina affinity & Ligand Efficiency (LE) re-scoring for Top-K ADME candidates
  2. Automatic Scaffold Lock via 3D protein-ligand H-bond / contact analysis (`find_binding_contacts`)
"""

from __future__ import annotations

import importlib.util
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from adme_studio.core.models import DockingEvaluation, ModificationCandidate


def is_dockstudio_available() -> bool:
    """Return True if the optional `dockstudio` package is importable."""
    return importlib.util.find_spec("dockstudio") is not None


def get_dockstudio_status() -> Dict[str, Any]:
    """Return structured status metadata for the UI plugin panel."""
    available = is_dockstudio_available()
    version = None
    if available:
        try:
            import importlib.metadata

            version = importlib.metadata.version("dockstudio")
        except Exception:
            version = "installed"
    return {
        "available": available,
        "version": version,
        "install_cmd": "uv sync --extra dockstudio",
        "repo_url": "https://github.com/sbtimlee-git/dockstudio",
        "capabilities": [
            "RCSB PDB 검색 & OpenMM/PDBFixer pH 7.4 수용체 전처리",
            "ADME 상위 Top-K 변형 후보 AutoDock Vina 배치 도킹 (ΔG & Ligand Efficiency)",
            "find_binding_contacts 기반 핵심 수소결합 리간드 원자 자동 보호 (Auto-Lock)",
            "3Dmol.js 기반 원 분자 vs 변형 후보 3D 결합 포즈 비교 & OpenMM MD 내보내기",
        ],
    }


def extract_contact_locked_atoms(
    receptor_pdb_path: str | Path,
    ligand_sdf_block: str,
    cutoff_a: float = 3.5,
    polar_only: bool = True,
) -> List[int]:
    """
    Use `dockstudio.analysis.contacts.find_binding_contacts` to identify 0-based ligand atom indices
    participating in key receptor interactions (e.g., H-bonds) so structure optimization protects them.
    """
    if not is_dockstudio_available():
        raise RuntimeError("DockStudio 플러그인이 설치되어 있지 않습니다 (`uv sync --extra dockstudio`).")

    from dockstudio.analysis import find_binding_contacts  # type: ignore

    contacts = find_binding_contacts(
        receptor_pdb_path=receptor_pdb_path,
        ligand_sdf_block=ligand_sdf_block,
        cutoff_a=cutoff_a,
    )
    locked: set[int] = set()
    for c in contacts:
        if polar_only and "Polar" not in c.contact_type:
            continue
        # `closest_ligand_atom` is formatted like "N12" (1-based heavy atom index in RDKit Mol)
        m = re.search(r"(\d+)$", c.closest_ligand_atom)
        if m:
            idx = int(m.group(1)) - 1
            if idx >= 0:
                locked.add(idx)
    return sorted(locked)


def dock_optimization_candidates(
    candidates: List[ModificationCandidate],
    receptor: Any,
    box: Any,
    output_dir: str | Path,
    ph: float = 7.4,
    exhaustiveness: int = 4,
    n_poses: int = 3,
    progress_callback: Optional[Any] = None,
) -> List[ModificationCandidate]:
    """
    Run DockStudio `run_batch_docking` on ADME-optimized candidates and attach `DockingEvaluation`.
    """
    if not is_dockstudio_available():
        raise RuntimeError("DockStudio 플러그인이 설치되어 있지 않습니다 (`uv sync --extra dockstudio`).")

    from dockstudio.docking.batch import BatchCandidateInput, run_batch_docking  # type: ignore

    batch_inputs = [
        BatchCandidateInput(name=f"Rank{c.rank}_{c.rule_id}", smiles=c.smiles)
        for c in candidates
    ]
    summary = run_batch_docking(
        receptor=receptor,
        candidates=batch_inputs,
        box=box,
        output_dir=output_dir,
        ph=ph,
        apply_ph_protonation=True,
        exhaustiveness=exhaustiveness,
        n_poses=n_poses,
        progress_callback=progress_callback,
    )

    by_name = {item.name: item for item in summary.items}
    for cand in candidates:
        key = f"Rank{cand.rank}_{cand.rule_id}"
        item = by_name.get(key)
        if item and item.status == "ok":
            cand.docking = DockingEvaluation(
                affinity_kcal_mol=item.top1_affinity_kcal_mol,
                ligand_efficiency=item.ligand_efficiency,
                docked_sdf_path=(
                    item.docking_result.docked_sdf_path if item.docking_result else None
                ),
            )
    return candidates
