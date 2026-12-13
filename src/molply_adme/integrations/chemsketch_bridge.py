"""Streamlit Custom Component bridge for sbtimlee-git/chemsketch."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional

import streamlit.components.v1 as components

_DIST_DIR = Path(__file__).resolve().parent.parent / "sketcher_dist"
_LIVE_CHEMSKETCH_URL = "https://sbtimlee-git.github.io/chemsketch/?embed=1"

_component_func = None


def has_local_chemsketch_dist() -> bool:
    """Return True if the compiled ChemSketch dist bundle is present locally."""
    return (_DIST_DIR / "index.html").is_file()


def _get_component():
    global _component_func
    if _component_func is None and has_local_chemsketch_dist():
        _component_func = components.declare_component(
            "chemsketch_embed",
            path=str(_DIST_DIR),
        )
    return _component_func


def render_chemsketch(
    smiles: Optional[str] = None,
    molfile: Optional[str] = None,
    name: Optional[str] = None,
    host_label: str = "MolPly-ADME 적용",
    atom_highlights: Optional[Dict[int, str]] = None,
    height: int = 620,
    key: str = "adme_chemsketch",
) -> Optional[Dict[str, Any]]:
    """
    Render the embedded ChemSketch 2D chemical editor with bidirectional support:
    - Host -> ChemSketch: `smiles`/`molfile`, `hostLabel`, and `atomHighlights` (color-coded ADME liabilities)
    - ChemSketch -> Host: ExportPayload dict including `smiles`, `molfile`, `sdf`, and `selectedAtomIndices` (visual Scaffold Lock)
    """
    comp = _get_component()
    if comp is not None:
        kwargs: Dict[str, Any] = {
            "height": int(height),
            "hostLabel": host_label,
            "key": key,
        }
        if molfile:
            kwargs["molfile"] = molfile
        elif smiles:
            kwargs["smiles"] = smiles
        if name:
            kwargs["name"] = name
        if atom_highlights:
            kwargs["atomHighlights"] = {str(k): str(v) for k, v in atom_highlights.items()}
        val = comp(**kwargs)
        if isinstance(val, dict) and val.get("smiles"):
            return val
        return None

    # Fallback: view-only/copy iframe to live GitHub Pages ChemSketch
    url = _LIVE_CHEMSKETCH_URL
    if smiles:
        from urllib.parse import quote

        url += f"&smiles={quote(smiles)}"
    components.iframe(url, height=height, scrolling=False)
    return None
