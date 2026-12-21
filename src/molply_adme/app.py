"""MolPly-ADME — Streamlit Web Workbench (ChemSketch Input -> ADME(+Tox) Diagnosis -> Structural Modification)."""

from __future__ import annotations

import base64
from typing import Dict, List, Optional, Tuple

import pandas as pd
import plotly.graph_objects as go
import streamlit as st
from rdkit import Chem

from molply_adme.adme import ADMEPredictor, is_admet_ai_available
from molply_adme.core.models import (
    ADMEReport,
    ModificationCandidate,
    OptimizationResult,
    TargetProfilePreset,
)
from molply_adme.integrations import (
    get_dockstudio_status,
    has_local_chemsketch_dist,
    render_chemsketch,
)
from molply_adme.ligand import (
    build_molfile_and_highlights,
    map_molfile_atoms_to_canonical,
    render_diff_svg,
    render_mol_svg,
)
from molply_adme.mpo import optimize_molecule

# ---------------------------------------------------------------------------
# Example Drug / Lead Presets (showcasing real ADME optimization scenarios)
# ---------------------------------------------------------------------------
EXAMPLE_MOLECULES: Dict[str, Tuple[str, str]] = {
    "키나아제 리드 예시 (고지용성·CYP/hERG 주의)": (
        "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1",
        "Imatinib-like Lead",
    ),
    "난용성 지용성 리드 (페닐·t-Bu·Cl)": (
        "CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1",
        "Lipophilic Lead",
    ),
    "대사 취약 O-Me / 티오펜 리드": (
        "COc1ccc(NC(=O)c2cccs2)c(OC)c1",
        "Metabolic-Labile Lead",
    ),
    "독성 경고 포함 리드 (니트로·아닐린)": (
        "Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1",
        "Alert-Containing Lead",
    ),
    "CNS 리드 (카복실산 → BBB 개선용)": (
        "CC(C)Cc1ccc([C@H](C)C(=O)O)cc1",
        "(S)-Ibuprofen",
    ),
    "아스피린 (참고 표준)": (
        "CC(=O)Oc1ccccc1C(=O)O",
        "Aspirin",
    ),
}

TPP_LABELS: Dict[TargetProfilePreset, str] = {
    TargetProfilePreset.ORAL: "경구용 저분자 (Oral Small Molecule · Ro5)",
    TargetProfilePreset.CNS: "중추신경계 약물 (CNS / BBB 투과)",
    TargetProfilePreset.HIGH_SOLUBILITY: "고용해도 / 주사제 (High Solubility)",
    TargetProfilePreset.PROTAC: "PROTAC / 이기능성 분해제 (bRo5 · MPS)",
    TargetProfilePreset.CYCLIC_PEPTIDE: "고리형 펩타이드 (Cyclic Peptide · N-Me)",
    TargetProfilePreset.MACROCYCLE: "매크로사이클 / 중분자 (Doak bRo5)",
}

BOTTLENECK_LABELS: Dict[str, str] = {
    "lipophilicity": "지용성 감소 (cLogP ↓)",
    "solubility": "수용해도 개선 (LogS ↑)",
    "metabolism": "대사 안정성 / CYP 차단",
    "herg": "hERG 심장독성 완화",
    "permeability": "막 투과도 / HBD 개선",
    "bbb": "BBB 뇌 투과도 개선",
    "alerts": "구조 경고(PAINS/독성기) 제거",
    "flexibility": "유연성 / 링커 강직화 (RotB · MPS ↓)",
    "hbd_masking": "HBD 마스킹 / N-메틸화 (투과도 ↑)",
}


def _svg_to_img_html(svg_text: str, width: str = "100%", max_width: str = "380px") -> str:
    if not svg_text:
        return ""
    b64 = base64.b64encode(svg_text.encode("utf-8")).decode("ascii")
    return (
        f'<div style="display:flex;justify-content:center;align-items:center;'
        f'background:#ffffff;border-radius:10px;border:1px solid #e2e8f0;padding:6px;">'
        f'<img src="data:image/svg+xml;base64,{b64}" style="width:{width};max-width:{max_width};height:auto;" />'
        f"</div>"
    )


def _status_badge(status: str) -> str:
    palette = {
        "pass": ("#dcfce7", "#166534", "양호"),
        "warn": ("#fef9c3", "#854d0e", "주의"),
        "fail": ("#fee2e2", "#991b1b", "위험"),
    }
    bg, fg, txt = palette.get(status, ("#f1f5f9", "#334155", status))
    return (
        f'<span style="display:inline-block;padding:2px 8px;border-radius:999px;'
        f'background:{bg};color:{fg};font-weight:600;font-size:0.78rem;">{txt}</span>'
    )


def _download_link_html(data_bytes: bytes, filename: str, mime: str, label: str) -> str:
    b64 = base64.b64encode(data_bytes).decode("ascii")
    return (
        f'<a href="data:{mime};base64,{b64}" download="{filename}" '
        f'style="display:block;text-align:center;padding:0.5rem 0.75rem;margin-bottom:0.5rem;'
        f'border-radius:8px;border:1px solid #cbd5e1;background:#ffffff;color:#0f172a;'
        f'text-decoration:none;font-weight:600;font-size:0.86rem;">{label}</a>'
    )


def _format_radar_label(raw: str) -> str:
    if "(" in raw:
        parts = raw.split("(", 1)
        return f"{parts[0].strip()}<br>({parts[1]}"
    return raw


def _build_radar_chart(parent: ADMEReport, compare: Optional[ADMEReport] = None) -> go.Figure:
    axes = list(parent.axis_scores.keys())
    labels = [_format_radar_label(k) for k in axes]
    p_vals = [parent.axis_scores[k] for k in axes]
    labels_closed = labels + [labels[0]]
    p_closed = p_vals + [p_vals[0]]

    fig = go.Figure()
    fig.add_trace(
        go.Scatterpolar(
            r=p_closed,
            theta=labels_closed,
            fill="toself",
            name=f"원 분자 ({parent.mpo_score:.1f})",
            line=dict(color="#2563eb", width=2.5),
            fillcolor="rgba(37, 99, 235, 0.18)",
        )
    )
    if compare is not None:
        c_vals = [compare.axis_scores.get(k, 0.0) for k in axes]
        fig.add_trace(
            go.Scatterpolar(
                r=c_vals + [c_vals[0]],
                theta=labels_closed,
                fill="toself",
                name=f"추천 후보 ({compare.mpo_score:.1f})",
                line=dict(color="#10b981", width=2.5),
                fillcolor="rgba(16, 185, 129, 0.22)",
            )
        )
    fig.update_layout(
        polar=dict(
            radialaxis=dict(visible=True, range=[0, 100], tickfont=dict(size=10)),
            angularaxis=dict(tickfont=dict(size=11)),
        ),
        margin=dict(l=72, r=72, t=36, b=40),
        height=350,
        legend=dict(orientation="h", yanchor="bottom", y=-0.20, xanchor="center", x=0.5),
    )
    return fig


def _build_pareto_scatter(opt: OptimizationResult) -> go.Figure:
    fig = go.Figure()
    if opt.candidates:
        fig.add_trace(
            go.Scatter(
                x=[c.report.physchem.sa_score for c in opt.candidates],
                y=[c.report.mpo_score for c in opt.candidates],
                mode="markers+text",
                text=[f"#{c.rank}" for c in opt.candidates],
                textposition="top center",
                marker=dict(
                    size=12,
                    color=[c.delta_mpo for c in opt.candidates],
                    colorscale="Tealgrn",
                    showscale=True,
                    colorbar=dict(title="ΔMPO"),
                    line=dict(width=1, color="#0f172a"),
                ),
                customdata=[[c.rule_name, c.smiles, c.delta_mpo] for c in opt.candidates],
                hovertemplate=(
                    "<b>%{text} %{customdata[0]}</b><br>"
                    "MPO: %{y:.1f} (Δ%{customdata[2]:+.1f})<br>"
                    "SA Score: %{x:.2f}<br>"
                    "SMILES: %{customdata[1]}<extra></extra>"
                ),
                name="변형 후보",
            )
        )
    fig.add_trace(
        go.Scatter(
            x=[opt.parent.physchem.sa_score],
            y=[opt.parent.mpo_score],
            mode="markers+text",
            text=["Parent"],
            textposition="bottom center",
            marker=dict(size=16, symbol="star", color="#ef4444", line=dict(width=1.5, color="#7f1d1d")),
            name="원 분자 (Parent)",
        )
    )
    fig.update_layout(
        title="후보 분포: ADME MPO 점수 (높을수록 우수) vs 합성 난이도 SA Score (낮을수록 쉬움)",
        xaxis_title="합성 난이도 (SA Score, 1=쉬움 → 10=어려움)",
        yaxis_title="ADME 종합 MPO 점수 (0–100)",
        height=360,
        margin=dict(l=40, r=20, t=48, b=40),
        legend=dict(orientation="h", yanchor="bottom", y=-0.22, xanchor="center", x=0.5),
    )
    return fig


def _export_candidates_sdf(opt: OptimizationResult) -> str:
    """Serialize Parent + Top candidates as a multi-record SDF string with ADME metadata."""
    records: List[str] = []
    entries: List[Tuple[str, str, ADMEReport, str]] = [
        (f"Parent_{opt.parent.name}", opt.parent.smiles, opt.parent, "Original Parent")
    ]
    for c in opt.candidates:
        entries.append((f"Rank{c.rank}_{c.rule_id}", c.smiles, c.report, c.rule_name))

    for title, smi, rep, note in entries:
        mol = Chem.MolFromSmiles(smi)
        if mol is None:
            continue
        mol.SetProp("_Name", title)
        mol.SetProp("SMILES", smi)
        mol.SetProp("MPO_Score", f"{rep.mpo_score:.1f}")
        mol.SetProp("MW", f"{rep.physchem.mw:.2f}")
        mol.SetProp("cLogP", f"{rep.physchem.clogp:.2f}")
        mol.SetProp("LogS", f"{rep.endpoints['solubility_logs'].value:.2f}")
        mol.SetProp("hERG_prob", f"{rep.endpoints['herg'].value:.3f}")
        mol.SetProp("CYP3A4_prob", f"{rep.endpoints['cyp3a4_inh'].value:.3f}")
        mol.SetProp("SA_Score", f"{rep.physchem.sa_score:.2f}")
        mol.SetProp("Strategy", note)
        records.append(Chem.MolToMolBlock(mol) + "\n".join(f"> <{k}>\n{mol.GetProp(k)}\n" for k in mol.GetPropNames()) + "\n$$$$\n")
    return "".join(records)


def _render_liability_svg(report: ADMEReport) -> str:
    """Highlight liability atoms on 2D structure with color coding by issue type."""
    lmap = report.liability_atoms
    hl_atoms: List[int] = []
    colors: Dict[int, Tuple[float, float, float]] = {}

    # Priority order: PAINS/Brenk (red) > hERG basic center (purple) > Metabolic soft spot (amber)
    for idx in lmap.get("metabolic_soft_spot", []):
        hl_atoms.append(idx)
        colors[idx] = (0.98, 0.72, 0.25)
    for idx in lmap.get("herg_basic_center", []):
        hl_atoms.append(idx)
        colors[idx] = (0.68, 0.42, 0.96)
    for idx in lmap.get("pains_brenk", []):
        hl_atoms.append(idx)
        colors[idx] = (0.94, 0.30, 0.30)

    return render_mol_svg(report.smiles, highlight_atoms=hl_atoms, atom_colors=colors, size=(420, 260))


def _init_session_state() -> None:
    defaults = {
        "current_smiles": "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1",
        "current_name": "Imatinib-like Lead",
        "sketcher_rev": 0,
        "last_sketcher_sig": None,
        "locked_atom_indices": [],
        "locked_frag_smiles": None,
        "show_canvas_highlights": False,
        "adme_report": None,
        "opt_result": None,
        "history": [],  # List of dicts: {round, name, smiles, mpo}
    }
    for k, v in defaults.items():
        if k not in st.session_state:
            st.session_state[k] = v


def _set_active_molecule(smiles: str, name: str, strategy: str = "직접 입력", bump_sketcher: bool = True) -> None:
    st.session_state["current_smiles"] = smiles
    st.session_state["current_name"] = name
    st.session_state["locked_atom_indices"] = []
    st.session_state["locked_frag_smiles"] = None
    if bump_sketcher:
        st.session_state["sketcher_rev"] += 1
    st.session_state["adme_report"] = None
    st.session_state["opt_result"] = None


def main() -> None:
    st.set_page_config(
        page_title="MolPly-ADME — ADME 예측 & 구조 변형 추천",
        page_icon="🧪",
        layout="wide",
        initial_sidebar_state="collapsed",
    )
    _init_session_state()

    st.markdown(
        """
        <style>
        .block-container {
            padding-top: 1.5rem;
            padding-left: 1.8rem;
            padding-right: 1.8rem;
            max-width: 1500px;
        }
        .adme-hero {
            padding: 0.9rem 1.2rem;
            border-radius: 12px;
            background: linear-gradient(135deg, #0f172a 0%, #1e3a5f 100%);
            color: #f8fafc;
            margin-bottom: 1rem;
        }
        .adme-hero h2 { margin: 0 0 0.25rem 0; font-size: 1.45rem; }
        .adme-hero p { margin: 0; font-size: 0.9rem; color: #cbd5e1; }
        .tag-pill {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 999px;
            font-size: 0.76rem;
            font-weight: 600;
            margin: 2px 4px 2px 0;
        }
        .tag-good { background: #dcfce7; color: #166534; }
        .tag-warn { background: #fef3c7; color: #92400e; }
        .tag-info { background: #e0f2fe; color: #075985; }
        </style>
        """,
        unsafe_allow_html=True,
    )

    st.markdown(
        """
        <div class="adme-hero">
          <h2>🧪 MolPly-ADME — 분자 ADME(+Tox) 예측 & 구조 변형 추천 워크벤치</h2>
          <p>MolPly 2D 구조 입력 · Dimorphite-DL pH 7.4 이온화 · ADME 병목 진단 · 의약화학 구조 변형 MPO 랭킹 · Optional DockStudio 연동</p>
        </div>
        """,
        unsafe_allow_html=True,
    )

    # -----------------------------------------------------------------------
    # Sidebar Configuration & Optimization History
    # -----------------------------------------------------------------------
    with st.sidebar:
        st.header("⚙️ 분석 · 최적화 설정")

        tpp = st.selectbox(
            "목표 프로파일 (TPP)",
            options=list(TargetProfilePreset),
            format_func=lambda x: TPP_LABELS[x],
            index=0,
        )

        ai_avail = is_admet_ai_available()
        engine_options = (
            ["auto", "admet_ai", "rdkit_empirical"]
            if ai_avail
            else ["rdkit_empirical"]
        )
        backend = st.selectbox(
            "ADME 예측 엔진",
            options=engine_options,
            format_func=lambda b: {
                "auto": "자동 (ADMET-AI 우선)",
                "admet_ai": "ADMET-AI (Chemprop-RDKit 딥러닝)",
                "rdkit_empirical": "RDKit Empirical QSAR (초고속 내장)",
            }[b],
        )
        if not ai_avail:
            st.caption("💡 `uv sync --extra ai` 설치 시 41종 TDC ADMET-AI 딥러닝 모델이 자동 활성화됩니다.")

        ph = st.slider("생리적 pH (Dimorphite-DL 이온화)", min_value=5.0, max_value=8.5, value=7.4, step=0.1)

        st.divider()
        st.subheader("🔧 변형 생성 옵션")
        max_candidates = st.slider("최대 변형 후보 탐색 수", 10, 80, 40, step=5)
        top_k = st.slider("상위 표시 후보 수 (Top-K)", 5, 25, 12, step=1)
        max_sa = st.slider("합성 난이도(SA Score) 상한", 3.5, 7.5, 6.0, step=0.5)

        st.divider()
        st.subheader("🧬 최적화 히스토리 (DMTA)")
        history: List[Dict[str, object]] = st.session_state["history"]
        if not history:
            st.caption("분석 또는 변형 승격 시 라운드 기록이 여기에 쌓입니다.")
        else:
            for idx, item in enumerate(reversed(history[-8:])):
                lbl = f"R{item['round']} · {item['name']} (MPO {item['mpo']})"
                if st.button(lbl, key=f"hist_btn_{idx}", use_container_width=True):
                    _set_active_molecule(str(item["smiles"]), str(item["name"]), bump_sketcher=True)
                    st.rerun()

    # -----------------------------------------------------------------------
    # Main Workspace Tabs
    # -----------------------------------------------------------------------
    tab_input, tab_adme, tab_opt, tab_dock = st.tabs(
        [
            "1. 분자 입력 (MolPly)",
            "2. ADME(+T) 예측 & 진단",
            "3. 구조 변형 추천 (Lead Opt)",
            "4. DockStudio 연동 (선택)",
        ]
    )

    # =======================================================================
    # TAB 1: ChemSketch Input & Quick Presets
    # =======================================================================
    with tab_input:
        col_preset, col_smi, col_run = st.columns([2.2, 3.0, 1.3])
        with col_preset:
            preset_choice = st.selectbox(
                "예시 분자 불러오기",
                options=["(선택)"] + list(EXAMPLE_MOLECULES.keys()),
                index=0,
            )
            if preset_choice != "(선택)":
                ex_smi, ex_name = EXAMPLE_MOLECULES[preset_choice]
                if ex_smi != st.session_state["current_smiles"]:
                    _set_active_molecule(ex_smi, ex_name, bump_sketcher=True)
                    st.rerun()

        with col_smi:
            smi_input = st.text_input(
                "현재 활성 SMILES (직접 입력 또는 아래 MolPly에서 적용)",
                value=st.session_state["current_smiles"],
            )
            if smi_input.strip() and smi_input.strip() != st.session_state["current_smiles"]:
                st.session_state["current_smiles"] = smi_input.strip()
                st.session_state["adme_report"] = None
                st.session_state["opt_result"] = None

        with col_run:
            st.write("")
            st.write("")
            run_now = st.button("🚀 ADME 분석 실행", type="primary", use_container_width=True)

        if has_local_chemsketch_dist():
            st.caption(
                "✏️ 아래 **MolPly**에서 분자를 그린 뒤 우측 상단 **`MolPly-ADME 적용`** 버튼을 누르세요. "
                "*(팁: 선택/올가미 도구로 핵심 골격 원자를 선택한 채 `MolPly-ADME 적용`을 누르면 **시각적 Scaffold Lock**이 자동 설정됩니다!)*"
            )
        else:
            st.info(
                "로컬 `sketcher_dist/` 번들이 없어 GitHub Pages MolPly를 미리보기로 표시합니다. "
                "`scripts/sync_chemsketch.sh` 실행 시 양방향 컴포넌트가 활성화됩니다."
            )

        # Bidirectional highlight toggle + Visual Scaffold Lock badge
        hl_col1, hl_col2 = st.columns([2.2, 2.8])
        with hl_col1:
            show_hl = st.toggle(
                "🎨 MolPly 캔버스에 ADME 취약 부위 컬러 표시",
                value=bool(st.session_state["show_canvas_highlights"]),
                help="PAINS/Brenk(빨강), hERG 염기성 아민(보라), CYP 대사 취약 부위(주황), 잠긴 골격(파랑)을 에디터에 직접 표시합니다.",
            )
            st.session_state["show_canvas_highlights"] = show_hl
        with hl_col2:
            locked_atoms: List[int] = st.session_state["locked_atom_indices"]
            if locked_atoms:
                frag_note = f" (`{st.session_state['locked_frag_smiles']}`)" if st.session_state.get("locked_frag_smiles") else ""
                b_txt, b_clr = st.columns([3.5, 1.0])
                b_txt.success(f"🔒 MolPly 선택 골격 잠금 활성: **{len(locked_atoms)}개 원자**{frag_note}")
                if b_clr.button("잠금 해제", key="clear_visual_lock_t1", use_container_width=True):
                    st.session_state["locked_atom_indices"] = []
                    st.session_state["locked_frag_smiles"] = None
                    st.rerun()

        sketch_molfile: Optional[str] = None
        sketch_highlights: Optional[Dict[int, str]] = None
        cur_rep: Optional[ADMEReport] = st.session_state["adme_report"]
        if st.session_state["show_canvas_highlights"] and cur_rep is not None:
            sketch_molfile, sketch_highlights = build_molfile_and_highlights(
                cur_rep.smiles,
                cur_rep.liability_atoms,
                locked_atoms=st.session_state["locked_atom_indices"],
            )

        sketch_payload = render_chemsketch(
            smiles=None if sketch_molfile else st.session_state["current_smiles"],
            molfile=sketch_molfile,
            name=st.session_state["current_name"],
            host_label="MolPly-ADME 적용",
            atom_highlights=sketch_highlights,
            height=600,
            key="adme_chemsketch_main",
        )
        if sketch_payload and sketch_payload.get("smiles"):
            new_smi = str(sketch_payload["smiles"]).strip()
            sel_raw = sketch_payload.get("selectedAtomIndices") or []
            sig = f"{new_smi}|{sel_raw}"
            if new_smi and sig != st.session_state.get("last_sketcher_sig"):
                st.session_state["last_sketcher_sig"] = sig
                st.session_state["current_smiles"] = new_smi
                st.session_state["current_name"] = str(sketch_payload.get("name") or "MolPly Molecule")
                if sel_raw and sketch_payload.get("molfile"):
                    mapped_idx, frag_smi = map_molfile_atoms_to_canonical(
                        str(sketch_payload["molfile"]), [int(i) for i in sel_raw]
                    )
                    st.session_state["locked_atom_indices"] = mapped_idx
                    st.session_state["locked_frag_smiles"] = frag_smi
                else:
                    st.session_state["locked_atom_indices"] = []
                    st.session_state["locked_frag_smiles"] = None
                st.session_state["adme_report"] = None
                st.session_state["opt_result"] = None
                st.success(f"MolPly 구조 수신 완료: `{new_smi}`")
                run_now = True

        if run_now:
            try:
                with st.spinner("pH 7.4 이온화 및 ADME(+Tox) 프로파일 분석 중..."):
                    pred = ADMEPredictor(backend=backend)
                    report = pred.predict_single(
                        smiles=st.session_state["current_smiles"],
                        name=st.session_state["current_name"],
                        tpp=tpp,
                        ph=ph,
                    )
                    st.session_state["adme_report"] = report
                    hist = st.session_state["history"]
                    if not hist or hist[-1]["smiles"] != report.smiles:
                        hist.append(
                            {
                                "round": len(hist) + 1,
                                "name": report.name,
                                "smiles": report.smiles,
                                "mpo": report.mpo_score,
                            }
                        )
                st.success(
                    f"분석 완료 ({report.backend})! 종합 **MPO 점수: {report.mpo_score:.1f} / 100** · "
                    f"탐지된 개선 병목: **{len(report.issues)}건** → **'2. ADME(+T) 예측 & 진단'** 또는 **'3. 구조 변형 추천'** 탭을 확인하세요."
                )
            except Exception as exc:
                st.error(f"분자 분석 오류: {exc}")

    # Auto-run initial analysis once if report is None and valid SMILES exists
    expected_backend = "admet_ai" if (backend == "admet_ai" or (backend == "auto" and is_admet_ai_available())) else "rdkit_empirical"
    if st.session_state["adme_report"] is None and st.session_state["current_smiles"]:
        try:
            with st.spinner("ADME 모델 초기화 및 분석 중..."):
                st.session_state["adme_report"] = ADMEPredictor(backend=backend).predict_single(
                    smiles=st.session_state["current_smiles"],
                    name=st.session_state["current_name"],
                    tpp=tpp,
                    ph=ph,
                )
        except Exception:
            pass

    report: Optional[ADMEReport] = st.session_state["adme_report"]

    # =======================================================================
    # TAB 2: ADME(+Tox) Prediction & Bottleneck Diagnosis
    # =======================================================================
    with tab_adme:
        if report is None:
            st.warning("먼저 '1. 분자 입력' 탭에서 유효한 분자를 입력하고 분석을 실행해주세요.")
        else:
            # Re-evaluate if user changed TPP/pH/backend in sidebar
            if report.tpp != tpp or abs(report.physchem.ph - ph) > 0.05 or report.backend != expected_backend:
                with st.spinner(f"`{expected_backend}` 엔진으로 재계산 중..."):
                    report = ADMEPredictor(backend=backend).predict_single(
                        smiles=st.session_state["current_smiles"],
                        name=st.session_state["current_name"],
                        tpp=tpp,
                        ph=ph,
                    )
                    st.session_state["adme_report"] = report

            pc = report.physchem
            k1, k2, k3, k4, k5, k6 = st.columns(6)
            k1.metric("ADME MPO", f"{report.mpo_score:.1f}점", help="0–100 종합 다중최적화 점수")
            k2.metric("Lipinski Ro5", "Pass" if pc.lipinski_pass else f"{pc.lipinski_violations} 위반")
            logd_disp = (
                report.endpoints["lipophilicity_logd"].value
                if "lipophilicity_logd" in report.endpoints
                else pc.logd_74_est
            )
            k3.metric("cLogP", f"{pc.clogp:.2f}", f"LogD7.4 {logd_disp:.2f}", delta_color="off")
            k4.metric("수용해도 (LogS)", f"{report.endpoints['solubility_logs'].value:.2f}")
            k5.metric("QED (약물성)", f"{pc.qed:.2f}", f"SA {pc.sa_score:.2f}", delta_color="off")
            k6.metric(f"pH {pc.ph:.1f} 전하", f"{pc.net_charge_ph74:+d}")

            left_col, right_col = st.columns([1.05, 1.15])
            with left_col:
                st.subheader("🔬 2D 취약 부위 하이라이트")
                st.markdown(_svg_to_img_html(_render_liability_svg(report), max_width="440px"), unsafe_allow_html=True)
                st.caption(
                    "색상 범례: 🟥 PAINS/Brenk 경고 · 🟪 hERG 염기성 아민 중심 · 🟧 CYP 대사 취약 부위(Soft Spot)"
                )
                with st.expander(f"pH {pc.ph:.1f} 생리적 이온화 Microstates ({len(pc.microstates)}종 · Dimorphite-DL)", expanded=False):
                    ms_df = pd.DataFrame(
                        [
                            {
                                "기본": "★" if m.is_default else "",
                                "순전하": f"{m.net_charge:+d}",
                                "이온화 원자수": m.charged_atoms,
                                "Ionized SMILES": m.smiles,
                            }
                            for m in pc.microstates
                        ]
                    )
                    st.dataframe(ms_df, use_container_width=True, hide_index=True)

            with right_col:
                st.subheader("📊 6축 ADME 프로파일 레이더")
                st.plotly_chart(_build_radar_chart(report), use_container_width=True)

            st.subheader(f"🚨 자동 병목 진단 ({len(report.issues)}건)")
            if not report.issues:
                st.success("선택한 목표 프로파일(TPP) 기준에서 주요 ADME/독성 병목이 탐지되지 않았습니다!")
            else:
                for issue in report.issues:
                    icon = "🔴" if issue.severity == "fail" else "🟠"
                    with st.container(border=True):
                        st.markdown(f"**{icon} {issue.title}**  `{BOTTLENECK_LABELS.get(issue.bottleneck_key, issue.bottleneck_key)}`")
                        st.write(issue.detail)
                        st.caption(f"💡 의약화학 추천 전략: {issue.recommendation}")

            engine_badge = "ADMET-AI (Chemprop-RDKit 딥러닝)" if report.backend == "admet_ai" else "RDKit Empirical QSAR"
            st.subheader(f"📋 전체 ADME(+Tox) 예측 상세표 — {engine_badge}")
            has_pct = any(ep.drugbank_percentile is not None for ep in report.endpoints.values())
            ep_rows = []
            for ep in report.endpoints.values():
                row_d = {
                    "분류": ep.category,
                    "지표": ep.label,
                    "예측값": ep.value,
                    "단위": ep.unit,
                    "권장 기준": ep.ideal_range,
                    "판정": {"pass": "🟢 양호", "warn": "🟡 주의", "fail": "🔴 위험"}.get(ep.status, ep.status),
                }
                if has_pct:
                    row_d["FDA 승인약 백분위"] = (
                        f"{ep.drugbank_percentile:.1f}%" if ep.drugbank_percentile is not None else "—"
                    )
                ep_rows.append(row_d)
            st.dataframe(pd.DataFrame(ep_rows), use_container_width=True, hide_index=True)

            with st.expander("물리화학 · 약물유사성 상세 규칙 (Ro5 / Veber / CNS MPO / GSK / Pfizer)"):
                c_a, c_b = st.columns(2)
                with c_a:
                    st.write(f"- **분자식 / MW / Exact Mass**: `{pc.formula}` / `{pc.mw:.2f}` / `{pc.exact_mass:.4f}`")
                    st.write(f"- **TPSA / HBD / HBA / RotB**: `{pc.tpsa:.1f} Å²` / `{pc.hbd}` / `{pc.hba}` / `{pc.rotatable_bonds}`")
                    st.write(f"- **방향족 고리 / Fsp3**: `{pc.aromatic_rings}개` / `{pc.fsp3:.2f}`")
                with c_b:
                    st.write(f"- **Veber Rule (경구 흡수)**: {'✅ Pass' if pc.veber_pass else '❌ Fail'}")
                    st.write(f"- **Pfizer CNS MPO**: `{pc.cns_mpo_score:.2f} / 6.0`")
                    st.write(f"- **GSK 4/400**: {'✅ Pass' if pc.gsk_4_400_pass else '⚠️ Warn'} · **Pfizer 3/75**: {'✅ Pass' if pc.pfizer_3_75_pass else '⚠️ Warn'}")

    # =======================================================================
    # TAB 3: Structural Modification Recommendation (Lead Optimization)
    # =======================================================================
    with tab_opt:
        if report is None:
            st.warning("먼저 분자를 입력하고 ADME 분석을 실행해주세요.")
        else:
            st.subheader("🧬 맞춤형 구조 변형 추천 (SMARTS 의약화학 룰 + 실측 MMP 바이오아이소스터)")
            default_cats = [iss.bottleneck_key for iss in report.issues] or ["lipophilicity", "solubility", "metabolism"]

            c1, c2, c3 = st.columns([2.3, 2.0, 1.15])
            with c1:
                selected_cats = st.multiselect(
                    "집중 개선할 병목 카테고리 (미선택 시 자동 진단 병목 적용)",
                    options=list(BOTTLENECK_LABELS.keys()),
                    default=[c for c in default_cats if c in BOTTLENECK_LABELS],
                    format_func=lambda k: BOTTLENECK_LABELS[k],
                )
            with c2:
                locked_smarts = st.text_input(
                    "핵심 골격 고정 SMARTS / SMILES (선택 · Scaffold Lock)",
                    placeholder="예: c1ccc(NC(=O)c2ccccc2)cc1 (아마이드 코어 보호)",
                    help="입력한 부분구조는 변형하지 않고 유지된 후보만 추천합니다.",
                )
            with c3:
                st.write("")
                st.write("")
                run_opt_btn = st.button("✨ 변형 후보 생성", type="primary", use_container_width=True)

            opt_f1, opt_f2 = st.columns([2.3, 3.15])
            with opt_f1:
                include_mmp = st.checkbox(
                    "📊 실측 MMP 바이오아이소스터 포함 (ChEMBL 통계 20종: BCP·옥세탄·피라졸·설폰 등)",
                    value=True,
                )
            with opt_f2:
                vis_locks: List[int] = st.session_state["locked_atom_indices"]
                if vis_locks:
                    st.info(f"🔒 MolPly 시각적 골격 잠금 적용 중: **{len(vis_locks)}개 원자** 보호")

            if run_opt_btn:
                with st.spinner("SMARTS + MMP 변형 생성 → 배치 ADME 재예측 → MPO 랭킹 산출 중..."):
                    opt_res = optimize_molecule(
                        parent_smiles=report.smiles,
                        parent_name=report.name,
                        tpp=tpp,
                        backend=backend,
                        ph=ph,
                        target_categories=selected_cats,
                        locked_smarts=locked_smarts.strip() or None,
                        locked_atom_indices=vis_locks or None,
                        include_mmp=include_mmp,
                        max_candidates=max_candidates,
                        max_sa_score=max_sa,
                        top_k=top_k,
                    )
                    st.session_state["opt_result"] = opt_res

            opt: Optional[OptimizationResult] = st.session_state["opt_result"]
            if opt is not None:
                mmp_cnt = sum(1 for c in opt.candidates if c.source_engine == "MMP-Empirical")
                st.info(
                    f"총 **{opt.total_generated}개** 유효 변형 생성 → 상위 **{len(opt.candidates)}개** MPO 랭킹 완료 "
                    f"(실측 MMP **{mmp_cnt}개** 포함 · {opt.elapsed_seconds:.2f}s · 엔진 `{opt.parent.backend}` · Parent MPO `{opt.parent.mpo_score:.1f}`)"
                )

                if not opt.candidates:
                    st.warning("현재 제약 조건(Scaffold Lock / SA 상한)에서 생성된 변형 후보가 없습니다. 조건을 완화해 보세요.")
                else:
                    # Pareto Scatter + Export buttons
                    chart_col, dl_col = st.columns([2.8, 1.2])
                    with chart_col:
                        st.plotly_chart(_build_pareto_scatter(opt), use_container_width=True)
                    with dl_col:
                        st.markdown("#### 📥 결과 내보내기")
                        csv_rows = [
                            {
                                "Rank": c.rank,
                                "Engine": c.source_engine,
                                "Rule": c.rule_name,
                                "Strategy": c.strategy_tag,
                                "SMILES": c.smiles,
                                "MPO": c.report.mpo_score,
                                "Delta_MPO": c.delta_mpo,
                                "cLogP": c.report.physchem.clogp,
                                "LogS": c.report.endpoints["solubility_logs"].value,
                                "hERG": c.report.endpoints["herg"].value,
                                "CYP3A4": c.report.endpoints["cyp3a4_inh"].value,
                                "SA_Score": c.report.physchem.sa_score,
                                "Tanimoto": c.tanimoto_to_parent,
                            }
                            for c in opt.candidates
                        ]
                        csv_bytes = pd.DataFrame(csv_rows).to_csv(index=False).encode("utf-8-sig")
                        sdf_bytes = _export_candidates_sdf(opt).encode("utf-8")
                        st.markdown(
                            _download_link_html(
                                csv_bytes,
                                "molply_adme_candidates.csv",
                                "text/csv;charset=utf-8",
                                "📄 CSV 다운로드",
                            )
                            + _download_link_html(
                                sdf_bytes,
                                "molply_adme_candidates.sdf",
                                "chemical/x-mdl-sdfile",
                                "🧪 SDF 다운로드 (DockStudio 호환)",
                            ),
                            unsafe_allow_html=True,
                        )
                        st.caption("다운로드한 SDF를 `DockStudio` 배치 도킹 탭에 바로 올려 결합력을 검증할 수 있습니다.")

                    # Candidate comparison selector for radar overlay
                    comp_idx = st.selectbox(
                        "Parent vs 추천 후보 레이더 비교",
                        options=list(range(len(opt.candidates))),
                        format_func=lambda i: f"#{opt.candidates[i].rank} {opt.candidates[i].rule_name} (MPO {opt.candidates[i].report.mpo_score:.1f}, Δ{opt.candidates[i].delta_mpo:+.1f})",
                    )
                    st.plotly_chart(
                        _build_radar_chart(opt.parent, compare=opt.candidates[comp_idx].report),
                        use_container_width=True,
                    )

                    # Ranked Candidate Cards with MCS Diff 2D Highlight & Promote-to-ChemSketch button
                    st.markdown("### 🏆 추천 구조 변형 후보 (초록 하이라이트 = 변경/도입 부위)")
                    for cand in opt.candidates:
                        with st.container(border=True):
                            c_img, c_info, c_act = st.columns([1.3, 2.3, 1.15])
                            with c_img:
                                diff_svg = render_diff_svg(opt.parent.smiles, cand.smiles, size=(310, 195))
                                st.markdown(_svg_to_img_html(diff_svg, max_width="310px"), unsafe_allow_html=True)
                            with c_info:
                                delta_color = "#16a34a" if cand.delta_mpo >= 0 else "#dc2626"
                                mmp_badge = ""
                                if cand.mmp_evidence:
                                    pcnt = cand.mmp_evidence.get("pair_count", 0)
                                    d_lp = cand.mmp_evidence.get("median_delta_logp", 0.0)
                                    d_ls = cand.mmp_evidence.get("median_delta_logs", 0.0)
                                    mmp_badge = (
                                        f' <span class="tag-pill" style="background:#ede9fe;color:#5b21b6;">'
                                        f'📊 MMP N={pcnt:,} · 중앙 ΔLogP {d_lp:+.2f} / ΔLogS {d_ls:+.2f}</span>'
                                    )
                                st.markdown(
                                    f"**#{cand.rank} {cand.rule_name}** "
                                    f'<span class="tag-pill tag-info">{cand.strategy_tag}</span>'
                                    f"{mmp_badge} "
                                    f'<span style="font-weight:700;color:{delta_color};">MPO {cand.report.mpo_score:.1f} ({cand.delta_mpo:+.1f})</span>',
                                    unsafe_allow_html=True,
                                )
                                st.caption(cand.rationale)
                                tags_html = "".join(
                                    f'<span class="tag-pill tag-good">✓ {t}</span>' for t in cand.improved_tags
                                ) + "".join(
                                    f'<span class="tag-pill tag-warn">⚠ {t}</span>' for t in cand.tradeoff_tags
                                )
                                if tags_html:
                                    st.markdown(tags_html, unsafe_allow_html=True)

                                dm = cand.delta_metrics
                                st.markdown(
                                    f"`cLogP {cand.report.physchem.clogp:.2f} ({dm['cLogP']:+.2f})` · "
                                    f"`LogS {cand.report.endpoints['solubility_logs'].value:.2f} ({dm['LogS']:+.2f})` · "
                                    f"`CYP3A4 {cand.report.endpoints['cyp3a4_inh'].value:.2f} ({dm['CYP3A4']:+.2f})` · "
                                    f"`hERG {cand.report.endpoints['herg'].value:.2f} ({dm['hERG']:+.2f})` · "
                                    f"`SA {cand.report.physchem.sa_score:.2f}` · `유사도 {cand.tanimoto_to_parent:.2f}`"
                                )
                                st.code(cand.smiles, language=None)
                            with c_act:
                                st.write("")
                                if st.button(
                                    "✏️ MolPly로 수정",
                                    key=f"promote_{cand.rank}_{cand.rule_id}",
                                    use_container_width=True,
                                ):
                                    _set_active_molecule(
                                        smiles=cand.smiles,
                                        name=f"R{len(st.session_state['history'])+1}_{cand.rule_id}",
                                        bump_sketcher=True,
                                    )
                                    st.toast("후보 분자를 MolPly 및 기준 분자로 승격했습니다! '1. 분자 입력' 탭을 확인하세요.")
                                    st.rerun()

    # =======================================================================
    # TAB 4: Optional DockStudio Plugin Status & Integration Guide
    # =======================================================================
    with tab_dock:
        ds = get_dockstudio_status()
        st.subheader("🧩 DockStudio 플러그인 연동 (Optional)")
        if ds["available"]:
            st.success(f"DockStudio 플러그인이 감지되었습니다! (version: `{ds['version']}`)")
            st.write("상위 ADME 변형 후보를 타깃 단백질에 배치 도킹(`run_batch_docking`)하고 결합 원자 자동 보호(`find_binding_contacts`)를 실행할 수 있습니다.")
        else:
            st.info(
                "현재 **MolPly-ADME는 단독(Standalone) 모드**로 실행 중입니다. "
                "추후 타깃 결합력(Vina ΔG) 동시 검증 및 3D 상호작용 기반 자동 골격 보호가 필요할 때 아래 한 줄로 `DockStudio`를 플러그인 연결할 수 있습니다."
            )
            st.code(ds["install_cmd"], language="bash")
            st.markdown("#### 연결 시 자동 활성화되는 기능 (`integrations/dockstudio_adapter.py` 준비 완료)")
            for cap in ds["capabilities"]:
                st.write(f"- {cap}")
            st.markdown(
                "💡 **지금 당장 연동하는 방법**: '3. 구조 변형 추천' 탭의 **SDF 다운로드** 파일을 "
                "[`DockStudio`](https://github.com/sbtimlee-git/dockstudio)의 다중 리간드 배치 도킹 탭에 업로드하면 "
                "설치 변경 없이도 ADME 추천 후보들의 Vina 결합력을 바로 비교할 수 있습니다."
            )


if __name__ == "__main__":
    main()
