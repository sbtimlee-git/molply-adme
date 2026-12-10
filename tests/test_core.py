"""Core unit tests for ADME Studio (standardization, pH ionization, ADME prediction, SMARTS optimization, scaffold lock)."""

from __future__ import annotations

from adme_studio.adme import ADMEPredictor
from adme_studio.core.models import TargetProfilePreset
from adme_studio.integrations import get_dockstudio_status, has_local_chemsketch_dist
from adme_studio.ligand import compute_physchem, render_diff_svg, render_mol_svg, standardize_smiles
from adme_studio.mpo import optimize_molecule
from adme_studio.transform import generate_modifications


def test_standardize_and_physchem_with_salt_stripping():
    # Aspirin sodium salt -> strips Na+ and keeps aspirin core
    _, canon = standardize_smiles("CC(=O)Oc1ccccc1C(=O)[O-].[Na+]")
    assert "[Na+]" not in canon
    pc = compute_physchem("CC(=O)Oc1ccccc1C(=O)O", ph=7.4)
    assert pc.formula == "C9H8O4"
    assert 179.0 < pc.mw < 181.0
    assert pc.lipinski_pass is True
    assert 1.0 <= pc.sa_score <= 10.0
    assert len(pc.microstates) >= 1
    # Aspirin carboxylic acid should be deprotonated (-1) at pH 7.4
    assert pc.net_charge_ph74 == -1


def test_adme_prediction_and_bottleneck_diagnosis():
    # Lipophilic basic amine lead -> should trigger lipophilicity / solubility / hERG or metabolism issues
    smi = "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1"
    report = ADMEPredictor(backend="rdkit_empirical").predict_single(
        smiles=smi,
        name="KinaseLead",
        tpp=TargetProfilePreset.ORAL,
    )
    assert 0.0 <= report.mpo_score <= 100.0
    assert len(report.axis_scores) == 6
    assert "solubility_logs" in report.endpoints
    assert "herg" in report.endpoints
    assert "cyp3a4_inh" in report.endpoints
    assert len(report.issues) >= 1


def test_nitro_aniline_alerts_and_removal_rules():
    smi = "Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1"
    report = ADMEPredictor(backend="rdkit_empirical").predict_single(smi)
    assert any(i.bottleneck_key == "alerts" for i in report.issues)

    mods = generate_modifications(smi, target_categories=["alerts"])
    assert len(mods) >= 3
    rule_ids = {m.rule_id for m in mods}
    assert "nitro_to_cn" in rule_ids or "aniline_to_acetanilide" in rule_ids


def test_scaffold_lock_preserves_protected_substructure():
    # Amide core must remain untouched when locked
    smi = "CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1"
    locked = "c1ccc(NC(=O)c2ccccc2)cc1"
    mods = generate_modifications(smi, target_categories=["lipophilicity", "metabolism"], locked_smarts=locked)
    assert len(mods) >= 1
    from rdkit import Chem

    patt = Chem.MolFromSmarts(locked)
    for m in mods:
        mol = Chem.MolFromSmiles(m.smiles)
        assert mol is not None
        assert mol.HasSubstructMatch(patt)


def test_end_to_end_optimization_and_svg_diff():
    smi = "CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1"
    opt = optimize_molecule(
        parent_smiles=smi,
        tpp=TargetProfilePreset.ORAL,
        backend="rdkit_empirical",
        top_k=10,
    )
    assert opt.total_generated >= 3
    assert len(opt.candidates) >= 3
    # Top ranked candidate should improve MPO over this very lipophilic parent
    assert opt.candidates[0].delta_mpo > 0
    assert opt.candidates[0].rank == 1

    svg_plain = render_mol_svg(opt.parent.smiles)
    svg_diff = render_diff_svg(opt.parent.smiles, opt.candidates[0].smiles)
    assert "<svg" in svg_plain
    assert "<svg" in svg_diff


def test_integrations_status():
    assert has_local_chemsketch_dist() is True
    ds = get_dockstudio_status()
    assert "available" in ds
    assert "install_cmd" in ds
