"""Core unit & integration tests for MolPly-ADME (RDKit, Dimorphite-DL, ADMET-AI, SMARTS, Empirical MMP, ChemSketch bridge)."""

from __future__ import annotations

from rdkit import Chem
from rdkit.Chem import AllChem

from molply_adme.adme import ADMEPredictor, is_admet_ai_available
from molply_adme.core.models import TargetProfilePreset
from molply_adme.integrations import get_dockstudio_status, has_local_chemsketch_dist
from molply_adme.ligand import (
    build_molfile_and_highlights,
    compute_physchem,
    map_molfile_atoms_to_canonical,
    render_diff_svg,
    render_mol_svg,
    standardize_smiles,
)
from molply_adme.mpo import optimize_molecule
from molply_adme.transform import EMPIRICAL_MMP_RULES, MEDCHEM_RULES, generate_mmp_modifications, generate_modifications


def test_all_smarts_and_mmp_rules_compile():
    bad_smarts = [r.id for r in MEDCHEM_RULES if AllChem.ReactionFromSmarts(r.smarts) is None]
    bad_mmp = [r.id for r in EMPIRICAL_MMP_RULES if AllChem.ReactionFromSmarts(r.smarts) is None]
    assert bad_smarts == []
    assert bad_mmp == []
    assert len(MEDCHEM_RULES) >= 35
    assert len(EMPIRICAL_MMP_RULES) >= 18


def test_standardize_and_physchem_with_salt_stripping():
    _, canon = standardize_smiles("CC(=O)Oc1ccccc1C(=O)[O-].[Na+]")
    assert "[Na+]" not in canon
    pc = compute_physchem("CC(=O)Oc1ccccc1C(=O)O", ph=7.4)
    assert pc.formula == "C9H8O4"
    assert 179.0 < pc.mw < 181.0
    assert pc.lipinski_pass is True
    assert 1.0 <= pc.sa_score <= 10.0
    assert len(pc.microstates) >= 1
    assert pc.net_charge_ph74 == -1


def test_adme_prediction_and_bottleneck_diagnosis():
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


def test_admet_ai_deep_learning_backend_with_drugbank_percentiles():
    assert is_admet_ai_available() is True
    smi = "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1"
    report = ADMEPredictor(backend="admet_ai").predict_single(
        smiles=smi,
        name="ImatinibLike",
        tpp=TargetProfilePreset.ORAL,
    )
    assert report.backend == "admet_ai"
    assert report.endpoints["herg"].source == "admet_ai"
    assert report.endpoints["herg"].value > 0.5  # Known high hERG liability caught by ADMET-AI
    assert report.endpoints["herg"].drugbank_percentile is not None
    assert "lipophilicity_logd" in report.endpoints
    assert "clintox" in report.endpoints
    assert report.endpoints["half_life"].value >= 0.1


def test_nitro_aniline_alerts_and_removal_rules():
    smi = "Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1"
    report = ADMEPredictor(backend="rdkit_empirical").predict_single(smi)
    assert any(i.bottleneck_key == "alerts" for i in report.issues)

    mods = generate_modifications(smi, target_categories=["alerts"])
    assert len(mods) >= 3
    rule_ids = {m.rule_id for m in mods}
    assert "nitro_to_cn" in rule_ids or "aniline_to_acetanilide" in rule_ids


def test_scaffold_lock_preserves_protected_substructure():
    smi = "CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1"
    locked = "c1ccc(NC(=O)c2ccccc2)cc1"
    mods = generate_modifications(smi, target_categories=["lipophilicity", "metabolism"], locked_smarts=locked)
    assert len(mods) >= 1
    patt = Chem.MolFromSmarts(locked)
    for m in mods:
        mol = Chem.MolFromSmiles(m.smiles)
        assert mol is not None
        assert mol.HasSubstructMatch(patt)


def test_empirical_mmp_bioisostere_generation_and_evidence():
    smi = "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1"
    mmp_mods, evidence = generate_mmp_modifications(smi, target_categories=["herg", "solubility", "lipophilicity"])
    assert len(mmp_mods) >= 3
    first_smi = mmp_mods[0].smiles
    assert first_smi in evidence
    assert evidence[first_smi]["source"] == "MMP-Empirical"
    assert int(evidence[first_smi]["pair_count"]) > 100


def test_bidirectional_chemsketch_molfile_highlights_and_visual_lock():
    smi = "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1"
    report = ADMEPredictor(backend="rdkit_empirical").predict_single(smi)
    molblock, hl = build_molfile_and_highlights(report.smiles, report.liability_atoms, locked_atoms=[0, 1, 2])
    assert "V2000" in molblock
    assert hl[0] == "#2563eb"

    mapped, frag = map_molfile_atoms_to_canonical(molblock, [0, 1, 2, 3])
    assert len(mapped) == 4
    assert frag is not None and len(frag) >= 2


def test_end_to_end_optimization_with_mmp_and_svg_diff():
    smi = "CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1"
    opt = optimize_molecule(
        parent_smiles=smi,
        tpp=TargetProfilePreset.ORAL,
        backend="rdkit_empirical",
        include_mmp=True,
        top_k=12,
    )
    assert opt.total_generated >= 6
    assert len(opt.candidates) >= 5
    assert any(c.source_engine == "MMP-Empirical" for c in opt.candidates)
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


def test_bro5_protac_and_cyclic_peptide_evaluation():
    pred = ADMEPredictor(backend="rdkit_empirical")

    protac_smi = "O=C1CCC(N2C(=O)c3ccc(NCCOCCOCCOCCNC(=O)c4ccc(Oc5ccc(C#N)c(Cl)c5)cc4)cc3C2=O)C(=O)N1"
    rep_p = pred.predict_single(protac_smi, tpp=TargetProfilePreset.PROTAC)
    assert rep_p.physchem.mw > 650
    assert rep_p.physchem.abbvie_mps > 14.0
    assert any(i.bottleneck_key == "flexibility" for i in rep_p.issues)

    cyc_pep = (
        "CC(C)C[C@@H]1NC(=O)[C@H](C)NC(=O)[C@H](Cc2ccccc2)N(C)C(=O)"
        "[C@@H]2CCCN2C(=O)[C@H](C(C)C)NC(=O)[C@H](Cc2ccc(O)cc2)NC1=O"
    )
    rep_cp = pred.predict_single(cyc_pep, tpp=TargetProfilePreset.CYCLIC_PEPTIDE)
    assert rep_cp.physchem.is_macrocycle is True
    assert rep_cp.physchem.largest_ring_size == 18
    assert rep_cp.physchem.amide_bond_count == 6
    assert rep_cp.physchem.exposed_amide_nh >= 3
    assert any(i.bottleneck_key == "hbd_masking" for i in rep_cp.issues)
