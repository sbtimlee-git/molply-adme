"""Core Pydantic data models shared across ADME prediction, modification, MPO, and DockStudio adapter."""

from __future__ import annotations

from enum import Enum
from typing import Dict, List, Optional, Tuple

from pydantic import BaseModel, Field


class TargetProfilePreset(str, Enum):
    ORAL = "oral"
    CNS = "cns"
    HIGH_SOLUBILITY = "high_solubility"
    PROTAC = "protac"
    CYCLIC_PEPTIDE = "cyclic_peptide"
    MACROCYCLE = "macrocycle"

    @property
    def is_bro5(self) -> bool:
        return self in (
            TargetProfilePreset.PROTAC,
            TargetProfilePreset.CYCLIC_PEPTIDE,
            TargetProfilePreset.MACROCYCLE,
        )


class MicrostateInfo(BaseModel):
    smiles: str
    net_charge: int
    charged_atoms: int
    is_default: bool = False


class StructuralAlert(BaseModel):
    catalog: str  # "PAINS", "BRENK", "METABOLIC_SOFT_SPOT", "HERG_RISK"
    name: str
    severity: str  # "fail" | "warn" | "info"
    atom_indices: List[int] = Field(default_factory=list)
    description: str = ""


class PhysChemProperties(BaseModel):
    input_smiles: str
    canonical_smiles: str
    ionized_smiles: str
    formula: str
    mw: float
    exact_mass: float
    clogp: float
    logd_74_est: float
    tpsa: float
    hbd: int
    hba: int
    rotatable_bonds: int
    heavy_atoms: int
    ring_count: int
    aromatic_rings: int
    fsp3: float
    qed: float
    sa_score: float
    net_charge_ph74: int
    ph: float = 7.4
    lipinski_violations: int
    lipinski_pass: bool
    lipinski_details: Dict[str, bool] = Field(default_factory=dict)
    veber_pass: bool
    cns_mpo_score: float
    gsk_4_400_pass: bool
    pfizer_3_75_pass: bool
    # Medium-sized / bRo5 descriptors
    largest_ring_size: int = 0
    is_macrocycle: bool = False
    amide_bond_count: int = 0
    n_methyl_amide_count: int = 0
    exposed_amide_nh: int = 0
    abbvie_mps: float = 0.0
    protac_mpo_score: float = 0.0
    cyclic_peptide_score: float = 0.0
    microstates: List[MicrostateInfo] = Field(default_factory=list)
    alerts: List[StructuralAlert] = Field(default_factory=list)


class ADMEEndpointResult(BaseModel):
    key: str
    category: str  # "Absorption", "Distribution", "Metabolism", "Excretion", "Toxicity"
    label: str
    value: float
    unit: str = ""
    is_probability: bool = False
    direction: str = "higher_better"  # "higher_better" | "lower_better" | "range"
    status: str = "pass"  # "pass" | "warn" | "fail"
    ideal_range: str = ""
    source: str = "rdkit_empirical"
    drugbank_percentile: Optional[float] = None


class DiagnosticIssue(BaseModel):
    bottleneck_key: str  # matches transform rule categories
    severity: str  # "fail" | "warn"
    title: str
    detail: str
    recommendation: str
    atom_indices: List[int] = Field(default_factory=list)


class ADMEReport(BaseModel):
    name: str = "Molecule"
    smiles: str
    backend: str
    tpp: TargetProfilePreset = TargetProfilePreset.ORAL
    physchem: PhysChemProperties
    endpoints: Dict[str, ADMEEndpointResult] = Field(default_factory=dict)
    issues: List[DiagnosticIssue] = Field(default_factory=list)
    mpo_score: float = 0.0
    axis_scores: Dict[str, float] = Field(default_factory=dict)
    liability_atoms: Dict[str, List[int]] = Field(default_factory=dict)


class DockingEvaluation(BaseModel):
    """Optional docking score attached when DockStudio plugin is enabled."""

    affinity_kcal_mol: Optional[float] = None
    ligand_efficiency: Optional[float] = None
    docked_sdf_path: Optional[str] = None
    key_contact_atoms: List[int] = Field(default_factory=list)
    contact_summary: List[str] = Field(default_factory=list)


class ModificationCandidate(BaseModel):
    rank: int = 0
    name: str
    smiles: str
    rule_id: str
    rule_name: str
    category: str
    strategy_tag: str
    rationale: str
    source_engine: str = "SMARTS"  # "SMARTS" | "MMP-Empirical" | "mmpdb"
    mmp_evidence: Optional[Dict[str, object]] = None
    report: ADMEReport
    delta_mpo: float = 0.0
    delta_metrics: Dict[str, float] = Field(default_factory=dict)
    improved_tags: List[str] = Field(default_factory=list)
    tradeoff_tags: List[str] = Field(default_factory=list)
    tanimoto_to_parent: float = 0.0
    docking: Optional[DockingEvaluation] = None


class OptimizationResult(BaseModel):
    parent: ADMEReport
    candidates: List[ModificationCandidate] = Field(default_factory=list)
    total_generated: int = 0
    total_filtered: int = 0
    target_categories: List[str] = Field(default_factory=list)
    locked_smarts: Optional[str] = None
    elapsed_seconds: float = 0.0
