"""SMARTS-based medicinal chemistry structural modification generator with Scaffold Lock protection."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Set

from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, Descriptors

from molply_adme.ligand.standardize import compute_sa_score, standardize_smiles
from molply_adme.transform.rules import TransformationRule, get_rules_for_categories


@dataclass
class RawModification:
    smiles: str
    rule_id: str
    rule_name: str
    category: str
    strategy_tag: str
    rationale: str


def _apply_rule_safe(
    mol: Chem.Mol,
    rule: TransformationRule,
    locked_patt: Optional[Chem.Mol] = None,
    locked_atom_indices: Optional[Set[int]] = None,
) -> List[str]:
    """Run a single SMARTS reaction and return valid, sanitized canonical product SMILES respecting locks."""
    rxn = AllChem.ReactionFromSmarts(rule.smarts)
    if rxn is None:
        return []

    work_mol = Chem.Mol(mol)
    if locked_atom_indices:
        for idx in locked_atom_indices:
            if 0 <= idx < work_mol.GetNumAtoms():
                work_mol.GetAtomWithIdx(idx).SetProp("_protected", "1")

    parent_lock_count = len(work_mol.GetSubstructMatches(locked_patt)) if locked_patt is not None else 0

    RDLogger.DisableLog("rdApp.warning")
    RDLogger.DisableLog("rdApp.error")
    try:
        raw_products = rxn.RunReactants((work_mol,))
    except Exception:
        return []
    finally:
        RDLogger.EnableLog("rdApp.warning")
        RDLogger.EnableLog("rdApp.error")

    valid_smiles: List[str] = []
    seen_local: Set[str] = set()
    for prod_tuple in raw_products:
        if not prod_tuple:
            continue
        prod = prod_tuple[0]
        try:
            Chem.SanitizeMol(prod)
            prod = Chem.RemoveHs(prod)
            # Ensure single connected component
            if len(Chem.GetMolFrags(prod)) != 1:
                continue
            # Strictly verify the locked core SMARTS remains completely intact in the product
            if locked_patt is not None:
                if parent_lock_count > 0:
                    if len(prod.GetSubstructMatches(locked_patt)) < parent_lock_count:
                        continue
                elif not prod.HasSubstructMatch(locked_patt):
                    continue
            smi = Chem.MolToSmiles(prod, isomericSmiles=True)
            if smi not in seen_local:
                seen_local.add(smi)
                valid_smiles.append(smi)
        except Exception:
            continue
    return valid_smiles


def generate_modifications(
    parent_smiles: str,
    target_categories: Optional[Sequence[str]] = None,
    locked_smarts: Optional[str] = None,
    locked_atom_indices: Optional[Sequence[int]] = None,
    max_candidates: int = 60,
    max_sa_score: float = 6.5,
    max_mw: float = 750.0,
) -> List[RawModification]:
    """
    Generate deduplicated, synthetically reasonable structural analogues targeting ADME bottlenecks.
    Respects optional core scaffold SMARTS lock and/or explicit atom index lock (e.g. from ChemSketch or DockStudio contacts).
    """
    parent_mol, parent_canon = standardize_smiles(parent_smiles)
    locked_patt: Optional[Chem.Mol] = None
    if locked_smarts and locked_smarts.strip():
        locked_patt = Chem.MolFromSmarts(locked_smarts.strip())
        if locked_patt is None:
            # Allow user to pass a plain SMILES fragment as locked core too
            locked_patt = Chem.MolFromSmiles(locked_smarts.strip())

    locked_set = set(locked_atom_indices) if locked_atom_indices else None
    rules = get_rules_for_categories(target_categories)

    seen_global: Set[str] = {parent_canon}
    candidates: List[RawModification] = []

    for rule in rules:
        prods = _apply_rule_safe(
            parent_mol,
            rule=rule,
            locked_patt=locked_patt,
            locked_atom_indices=locked_set,
        )
        # Keep up to 3 distinct positional isomers per rule to maximize diversity across strategies
        kept_for_rule = 0
        for smi in prods:
            if smi in seen_global:
                continue
            m = Chem.MolFromSmiles(smi)
            if m is None:
                continue
            if Descriptors.MolWt(m) > max_mw:
                continue
            if compute_sa_score(m) > max_sa_score:
                continue
            seen_global.add(smi)
            candidates.append(
                RawModification(
                    smiles=smi,
                    rule_id=rule.id,
                    rule_name=rule.name,
                    category=rule.category,
                    strategy_tag=rule.strategy_tag,
                    rationale=rule.rationale,
                )
            )
            kept_for_rule += 1
            if kept_for_rule >= 3 or len(candidates) >= max_candidates:
                break
        if len(candidates) >= max_candidates:
            break

    # If targeted categories yielded very few matches, broaden to all MedChem rules as fallback
    if len(candidates) < 6 and target_categories:
        fallback_rules = [r for r in get_rules_for_categories(None) if r.id not in {c.rule_id for c in candidates}]
        for rule in fallback_rules:
            prods = _apply_rule_safe(
                parent_mol,
                rule=rule,
                locked_patt=locked_patt,
                locked_atom_indices=locked_set,
            )
            for smi in prods[:2]:
                if smi in seen_global:
                    continue
                m = Chem.MolFromSmiles(smi)
                if m is None or Descriptors.MolWt(m) > max_mw or compute_sa_score(m) > max_sa_score:
                    continue
                seen_global.add(smi)
                candidates.append(
                    RawModification(
                        smiles=smi,
                        rule_id=rule.id,
                        rule_name=rule.name,
                        category=rule.category,
                        strategy_tag=rule.strategy_tag,
                        rationale=rule.rationale,
                    )
                )
                if len(candidates) >= max_candidates:
                    break
            if len(candidates) >= max_candidates:
                break

    return candidates
