import { describe, expect, it } from 'vitest';
import { detectAutoModalityPreset, predictADME, renderDiffSvg, renderLiabilitySvg } from './predictor';
import { extractMolecule2DGeometry } from './regionEngine';
import {
  buildCustomModificationCandidate,
  exportCandidatesToCsv,
  exportCandidatesToSdf,
  optimizeMoleculeWeb,
  rankAndFilterCandidates,
} from './transforms';

describe('MolPly-ADME Client-Side Web Engine', () => {
  it('predicts ADME, pH 7.4 charge, OSIRIS toxicity, and bottlenecks for Imatinib-like Lead', () => {
    const rep = predictADME('Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1', 'Imatinib-like', 'oral', 7.4);
    expect(rep.physchem.mw).toBeGreaterThan(320);
    expect(rep.mpoScore).toBeGreaterThan(0);
    expect(rep.mpoScore).toBeLessThanOrEqual(100);
    expect(rep.endpoints.herg.value).toBeGreaterThan(0.35);
    expect(rep.issues.some((i) => i.bottleneckKey === 'herg' || i.bottleneckKey === 'metabolism')).toBe(true);
    expect(renderLiabilitySvg(rep)).toContain('<svg');
  });

  it('detects PAINS/Brenk and OSIRIS mutagenicity on Nitro-Aniline lead', () => {
    const rep = predictADME('Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1', 'AlertLead', 'oral', 7.4);
    expect(rep.issues.some((i) => i.bottleneckKey === 'alerts')).toBe(true);
    expect(rep.endpoints.ames.value).toBeGreaterThan(0.45);
  });

  it('generates SMARTS + ChEMBL Empirical MMP modifications while respecting Scaffold Lock', () => {
    const smi = 'CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1';
    const lock = 'c1ccc(NC(=O)c2ccccc2)cc1';
    const opt = optimizeMoleculeWeb({
      parentSmiles: smi,
      parentName: 'LipophilicLead',
      tpp: 'oral',
      ph: 7.4,
      lockedSmarts: lock,
      includeMmp: true,
      topK: 10,
    });
    expect(opt.candidates.length).toBeGreaterThanOrEqual(4);
    expect(opt.candidates.some((c) => c.sourceEngine === 'MMP-Empirical')).toBe(true);
    expect(opt.candidates[0].deltaMpo).toBeGreaterThan(0);
    expect(renderDiffSvg(opt.parent.smiles, opt.candidates[0].smiles)).toContain('<svg');

    const csv = exportCandidatesToCsv(opt);
    const sdf = exportCandidatesToSdf(opt);
    expect(csv).toContain('MPO,Delta_MPO');
    expect(csv).toContain('AbbVie_MPS');
    expect(sdf).toContain('M  END');
    expect(sdf).toContain('$$$$');
  });

  it('generates piperazine hERG MMP bioisosteres (morpholine / thiomorpholine dioxide)', () => {
    const smi = 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1';
    const opt = optimizeMoleculeWeb({
      parentSmiles: smi,
      tpp: 'oral',
      ph: 7.4,
      targetCategories: ['herg'],
      includeMmp: true,
      topK: 12,
    });
    const ids = new Set(opt.candidates.map((c) => c.ruleId));
    expect(ids.has('mmp_piperazine_to_morpholine') || ids.has('mmp_piperazine_to_thiomorpholine_dioxide')).toBe(true);
  });

  it('generates diverse site-targeted examples when a single atom position or terminal region is selected', () => {
    const smi = 'CC(C)(C)c1ccc(NC(=O)c2ccc(Cl)cc2)cc1';
    const geo = extractMolecule2DGeometry(smi);
    expect(geo.atoms.length).toBeGreaterThan(15);

    // 1. Single aromatic C-H position selection -> N-scan + diverse exit-vector R-groups
    const aromCH = geo.atoms.find((a) => a.isAromatic && a.symbol === 'C' && a.implicitH > 0)!;
    expect(aromCH).toBeDefined();
    const singleOpt = optimizeMoleculeWeb({
      parentSmiles: smi,
      tpp: 'oral',
      ph: 7.4,
      selectedAtomIndices: [aromCH.idx],
      selectionMode: 'modify',
      sortMode: 'diverse',
      topK: 18,
    });
    expect(singleOpt.regionTopology.kind).toBe('single_atom');
    expect(singleOpt.totalGenerated).toBeGreaterThanOrEqual(12);
    const singleGroups = new Set(singleOpt.candidates.map((c) => c.strategyGroup));
    expect(singleGroups.size).toBeGreaterThanOrEqual(4);

    // 2. Terminal substituent region selection (t-Bu) -> 20+ diverse bioisostere replacements
    const tbuReg = geo.autoRegions.find((r) => r.label.includes('tert-부틸'));
    expect(tbuReg).toBeDefined();
    const regOpt = optimizeMoleculeWeb({
      parentSmiles: smi,
      tpp: 'oral',
      ph: 7.4,
      selectedAtomIndices: tbuReg!.atoms,
      selectionMode: 'modify',
      sortMode: 'diverse',
      topK: 18,
    });
    expect(regOpt.regionTopology.kind).toBe('terminal_group');
    expect(regOpt.totalGenerated).toBeGreaterThanOrEqual(20);
    const regGroups = new Set(regOpt.candidates.map((c) => c.strategyGroup));
    expect(regGroups.size).toBeGreaterThanOrEqual(5);

    // Instant strategy filtering
    const polarOnly = rankAndFilterCandidates(regOpt.allCandidates, 'polar', 'mpo', 10);
    expect(polarOnly.length).toBeGreaterThan(0);
    expect(polarOnly.every((c) => c.strategyGroup === 'polar')).toBe(true);
  });

  it('evaluates PROTAC bRo5 criteria (AbbVie MPS, RotB, PROTAC MPO) and rigidifies a selected PEG3 linker', () => {
    const protacSmi = 'O=C1CCC(N2C(=O)c3ccc(NCCOCCOCCOCCNC(=O)c4ccc(Oc5ccc(C#N)c(Cl)c5)cc4)cc3C2=O)C(=O)N1';
    const rep = predictADME(protacSmi, 'PROTAC-PEG3', 'protac', 7.4, { skipOsirisTox: true });

    expect(rep.physchem.mw).toBeGreaterThan(650);
    expect(rep.physchem.modalityRuleName).toBe('PROTAC Oral (bRo5)');
    expect(rep.physchem.rotatableBonds).toBeGreaterThan(14);
    expect(rep.physchem.abbvieMps).toBeGreaterThan(14);
    expect(rep.issues.some((i) => i.bottleneckKey === 'flexibility')).toBe(true);

    // Auto-detect linker region and generate rigidified 2-point PROTAC linkers!
    const geo = extractMolecule2DGeometry(protacSmi);
    const linker = geo.autoRegions.find((r) => r.kind === 'linker');
    expect(linker).toBeDefined();
    expect(linker!.atoms.length).toBeGreaterThanOrEqual(8);

    const opt = optimizeMoleculeWeb({
      parentSmiles: protacSmi,
      parentName: 'PROTAC-PEG3',
      tpp: 'protac',
      ph: 7.4,
      selectedAtomIndices: linker!.atoms,
      selectionMode: 'modify',
      sortMode: 'rigid',
      topK: 18,
    });
    expect(opt.regionTopology.kind).toBe('linker_bridge');
    expect(opt.totalGenerated).toBeGreaterThanOrEqual(15);
    expect(opt.candidates.some((c) => c.sourceEngine === 'Linker-Hop')).toBe(true);
    // Rigidified PROTAC linkers must slash RotB and AbbVie MPS dramatically!
    expect(opt.candidates[0].deltaMetrics.RotB).toBeLessThanOrEqual(-6);
    expect(opt.candidates[0].deltaMetrics.MPS).toBeLessThanOrEqual(-6);
  }, 15000);

  it('evaluates Cyclic Peptide macrocycle topology (18-ring), exposed amide NHs, and HBD masking modifications', () => {
    const cycPep =
      'CC(C)C[C@@H]1NC(=O)[C@H](C)NC(=O)[C@H](Cc2ccccc2)N(C)C(=O)[C@@H]2CCCN2C(=O)[C@H](C(C)C)NC(=O)[C@H](Cc2ccc(O)cc2)NC1=O';
    const rep = predictADME(cycPep, 'CyclicHexapeptide', 'cyclic_peptide', 7.4, { skipOsirisTox: true });

    expect(rep.physchem.isMacrocycle).toBe(true);
    expect(rep.physchem.largestRingSize).toBe(18);
    expect(rep.physchem.amideBondCount).toBe(6);
    expect(rep.physchem.exposedAmideNH).toBeGreaterThanOrEqual(3);
    expect(rep.physchem.modalityRuleName).toBe('Cyclic Peptide (bRo5)');
    expect(rep.issues.some((i) => i.bottleneckKey === 'hbd_masking')).toBe(true);

    // Full-molecule optimization proposes amide N-methylation / depsipeptide / OH masking reducing HBD!
    const opt = optimizeMoleculeWeb({
      parentSmiles: cycPep,
      parentName: 'CyclicHexapeptide',
      tpp: 'cyclic_peptide',
      ph: 7.4,
      topK: 12,
    });
    expect(opt.totalGenerated).toBeGreaterThanOrEqual(3);
    expect(opt.allCandidates.some((c) => c.deltaMetrics.HBD <= -1)).toBe(true);

    // Selecting an exposed amide N atom generates targeted N-Me / depsipeptide / N-alkyl examples!
    const hbdIssue = rep.issues.find((i) => i.bottleneckKey === 'hbd_masking')!;
    expect(hbdIssue.atomIndices.length).toBeGreaterThan(0);
    const siteOpt = optimizeMoleculeWeb({
      parentSmiles: cycPep,
      tpp: 'cyclic_peptide',
      ph: 7.4,
      selectedAtomIndices: [hbdIssue.atomIndices[0]],
      selectionMode: 'modify',
      topK: 12,
    });
    expect(siteOpt.totalGenerated).toBeGreaterThanOrEqual(8);
    expect(siteOpt.allCandidates.some((c) => c.ruleId === 'site_nh_me')).toBe(true);
  });

  it('auto-detects small molecule vs all 5 bRo5 modalities (General bRo5 / Linear Peptide / PROTAC / Cyclic Peptide / Macrocycle) and reverts on small structures', () => {
    const protacSmi = 'O=C1CCC(N2C(=O)c3ccc(NCCOCCOCCOCCNC(=O)c4ccc(Oc5ccc(C#N)c(Cl)c5)cc4)cc3C2=O)C(=O)N1';
    const cycPep =
      'CC(C)C[C@@H]1NC(=O)[C@H](C)NC(=O)[C@H](Cc2ccccc2)N(C)C(=O)[C@@H]2CCCN2C(=O)[C@H](C(C)C)NC(=O)[C@H](Cc2ccc(O)cc2)NC1=O';
    const macroSmi = 'COc1ccc2c(c1)NC(=O)c1cc(OCc3ccccc3)ccc1OCCOCc1cnc(F)c(c1)NC2=O';
    const linearPepSmi = 'CC(C)C[C@H](NC(=O)C)C(=O)N[C@@H](Cc1ccccc1)C(=O)N[C@@H](C(C)C)C(=O)N[C@@H](Cc2ccc(O)cc2)C(=O)N';
    const generalBro5Smi = 'CCC(C)n1ncn(-c2ccc(N3CCN(c4ccc(OC[C@H]5CO[C@@](Cn6cncn6)(c6ccc(Cl)cc6Cl)O5)cc4)CC3)cc2)c1=O';

    expect(detectAutoModalityPreset(protacSmi)).toBe('protac');
    expect(detectAutoModalityPreset(cycPep)).toBe('cyclic_peptide');
    expect(detectAutoModalityPreset(macroSmi)).toBe('macrocycle');
    expect(detectAutoModalityPreset(linearPepSmi)).toBe('linear_peptide');
    expect(detectAutoModalityPreset(generalBro5Smi)).toBe('bro5_general');

    const linRep = predictADME(linearPepSmi, 'LinearTetrapeptide', 'linear_peptide', 7.4, { skipOsirisTox: true });
    expect(linRep.physchem.modalityRuleName).toContain('선형 펩타이드');
    expect(linRep.physchem.activeModalityScoreName).toBe('선형 펩타이드 투과 지수');
    expect(linRep.physchem.exposedAmideNH).toBeGreaterThanOrEqual(4);
    expect(linRep.issues.some((i) => i.bottleneckKey === 'hbd_masking')).toBe(true);

    const genRep = predictADME(generalBro5Smi, 'Itraconazole', 'bro5_general', 7.4, { skipOsirisTox: true });
    expect(genRep.physchem.modalityRuleName).toContain('일반 중분자');
    expect(genRep.physchem.activeModalityScoreName).toBe('일반 bRo5 적합 지수');
    expect(genRep.physchem.mw).toBeGreaterThan(680);

    // Drawing or entering a small molecule after a medium-sized molecule reverts cleanly to small-molecule Ro5
    expect(detectAutoModalityPreset('CC(=O)Oc1ccccc1C(=O)O')).toBe('oral');
    expect(detectAutoModalityPreset('c1ccccc1')).toBe('oral');
    expect(detectAutoModalityPreset('CC(C)Cc1ccc([C@H](C)C(=O)O)cc1', 'cns')).toBe('cns');
  });

  it('builds and pins user-drawn custom modification candidates for Pareto/Radar comparison', () => {
    const parent = predictADME('Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1', 'Imatinib-like', 'oral', 7.4);
    const custom = buildCustomModificationCandidate({
      parent,
      smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCOCC3)cc2)cc1',
      name: '직접 설계 #1',
      rationale: '모르폴린 치환 직접 테스트',
      tpp: 'oral',
      ph: 7.4,
      customId: 'custom_1',
    });

    expect(custom.sourceEngine).toBe('Custom-User');
    expect(custom.strategyGroup).toBe('custom');
    expect(custom.deltaMetrics.hERG).toBeLessThan(0);

    const opt = optimizeMoleculeWeb({
      parentSmiles: parent.smiles,
      tpp: 'oral',
      ph: 7.4,
      topK: 10,
    });
    const ranked = rankAndFilterCandidates([custom, ...opt.allCandidates], 'all', 'diverse', 10);
    expect(ranked[0].sourceEngine).toBe('Custom-User');
    expect(ranked[0].rank).toBe(1);
    const customOnly = rankAndFilterCandidates([custom, ...opt.allCandidates], 'custom', 'mpo', 10);
    expect(customOnly.length).toBe(1);
    expect(customOnly[0].ruleName).toBe('직접 설계 #1');
  });

  it('generates rich modifications for diverse real-world drugs (Saquinavir, Sitagliptin, Artemisinin, Testosterone) and safely bypasses stale non-matching Scaffold Locks', () => {
    const saquinavir =
      'CC(C)(C)NC(=O)[C@@H]1C[C@@H]2CCCC[C@@H]2CN1C[C@@H](O)[C@H](Cc1ccccc1)NC(=O)[C@H](CC(N)=O)NC(=O)c1ccc2ccccc2n1';
    const sitagliptin = 'N[C@@H](CC(=O)N1CCn2c(nnc2C(F)(F)F)C1)Cc1cc(F)c(F)cc1F';
    const artemisinin = 'C[C@@H]1CC[C@H]2[C@@H](C)C(=O)O[C@@H]3O[C@@]4(C)CC[C@@H]1[C@]23OO4';
    const testosterone = 'C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@@]43C)[C@@H]1CC[C@@H]2O';
    const remdesivir = 'CCC(CC)COC(=O)[C@H](C)N[P@](=O)(OC[C@H]1O[C@](C#N)(c2ccc3c(N)ncnn23)[C@H](O)[C@@H]1O)Oc1ccccc1';
    const apixaban = 'COc1ccc(-n2nc(C(N)=O)c3c2C(=O)N(c2ccc(N4CCCCC4=O)cc2)CC3)cc1';

    // Accurate auto-classification
    expect(detectAutoModalityPreset(saquinavir)).toBe('linear_peptide');
    expect(detectAutoModalityPreset(remdesivir)).toBe('bro5_general');
    expect(detectAutoModalityPreset(apixaban)).toBe('oral');

    // Saquinavir must generate rich modifications even if a stale non-matching Scaffold Lock was left over
    const saqOpt = optimizeMoleculeWeb({
      parentSmiles: saquinavir,
      parentName: 'Saquinavir',
      tpp: 'linear_peptide',
      ph: 7.4,
      lockedSmarts: 'c1ccc(NC(=O)c2ccccc2)cc1',
      sortMode: 'diverse',
      topK: 20,
    });
    expect(saqOpt.lockNotMatchedInParent).toBe(true);
    expect(saqOpt.totalGenerated).toBeGreaterThanOrEqual(12);
    expect(saqOpt.candidates.length).toBeGreaterThanOrEqual(12);

    // Previously 0-candidate drugs (Sitagliptin, Artemisinin, Testosterone) now produce abundant diverse analogs
    for (const [name, smi] of [
      ['Sitagliptin', sitagliptin],
      ['Artemisinin', artemisinin],
      ['Testosterone', testosterone],
    ] as const) {
      const opt = optimizeMoleculeWeb({
        parentSmiles: smi,
        parentName: name,
        tpp: 'oral',
        ph: 7.4,
        sortMode: 'diverse',
        topK: 20,
      });
      expect(opt.totalGenerated).toBeGreaterThanOrEqual(8);
    }
  }, 20000);

  it('protects linear peptide backbones from destructive linker replacement while offering safe amide NH editing', () => {
    const linPep =
      'CC(C)C[C@H](NC(=O)C)C(=O)N[C@@H](Cc1ccccc1)C(=O)N[C@@H](C(C)C)C(=O)N[C@@H](Cc2ccc(O)cc2)C(=O)N';
    const geo = extractMolecule2DGeometry(linPep);

    // Must NOT misclassify the 29-atom tetrapeptide backbone as a destructive '링커/브릿지'
    expect(geo.autoRegions.some((r) => r.kind === 'linker')).toBe(false);
    const amideChip = geo.autoRegions.find((r) => r.id === 'peptide_amide_nh');
    expect(amideChip).toBeDefined();
    expect(amideChip!.atoms.length).toBeGreaterThanOrEqual(4);

    // Even if user manually drags across all non-ring backbone atoms, topology must protect the backbone via multi_region!
    const nonRingAtoms = geo.atoms.filter((a) => !a.isRing).map((a) => a.idx);
    const dragOpt = optimizeMoleculeWeb({
      parentSmiles: linPep,
      tpp: 'linear_peptide',
      ph: 7.4,
      selectedAtomIndices: nonRingAtoms,
      selectionMode: 'modify',
      sortMode: 'diverse',
      topK: 20,
    });
    expect(dragOpt.regionTopology.kind).toBe('multi_region');
    expect(dragOpt.totalGenerated).toBeGreaterThanOrEqual(8);
    // Every generated analog must keep the tetrapeptide backbone intact (no backbone deletion!)
    for (const c of dragOpt.allCandidates) {
      expect(c.report.physchem.mw).toBeGreaterThan(520);
      expect(c.report.physchem.amideBondCount).toBeGreaterThanOrEqual(3);
    }
  }, 15000);

  it('recommends functional-group-specific prodrugs for phosphoryl (-PO3H2), amidine, hydroxamate, COOH, phenol, and alcohol handles', () => {
    // 1. Phosphonate drug (Tenofovir, -PO3H2, pH 7.4 charge -2) -> Bis-POC (TDF), ProTide (TAF), Bis-POM, Bis-SATE, HepDirect, Diethyl
    const tenofovir = 'Nc1ncnc2c1ncn2C[C@H](C)OCP(=O)(O)O';
    const tenoGeo = extractMolecule2DGeometry(tenofovir);
    const phosChip = tenoGeo.autoRegions.find((r) => r.id === 'prodrug_phosphoryl');
    expect(phosChip).toBeDefined();

    const tenoOpt = optimizeMoleculeWeb({
      parentSmiles: tenofovir,
      parentName: 'Tenofovir',
      tpp: 'oral',
      ph: 7.4,
      sortMode: 'diverse',
      topK: 20,
    });
    expect(tenoOpt.parent.physchem.netChargePh74).toBe(-2);
    expect(tenoOpt.parent.issues.some((i) => i.title.includes('인산/포스포네이트기'))).toBe(true);
    const tenoProdrugs = rankAndFilterCandidates(tenoOpt.allCandidates, 'prodrug', 'mpo', 10);
    const tenoIds = new Set(tenoProdrugs.map((c) => c.ruleId));
    expect(tenoIds.has('prodrug_phos_bis_poc')).toBe(true);
    expect(tenoIds.has('prodrug_phos_protide')).toBe(true);
    expect(tenoIds.has('prodrug_phos_bis_pom')).toBe(true);
    expect(tenoIds.has('prodrug_phos_bis_sate')).toBe(true);
    expect(tenoIds.has('prodrug_phos_hepdirect')).toBe(true);
    const taf = tenoProdrugs.find((c) => c.ruleId === 'prodrug_phos_protide')!;
    expect(taf.report.physchem.netChargePh74).toBe(0);
    expect(taf.report.endpoints.caco2.value).toBeGreaterThan(tenoOpt.parent.endpoints.caco2.value + 0.5);

    // Selecting the -PO3H2 quick-region chip yields clean phosphoryl prodrugs without deleting -PO3H2
    const phosRegOpt = optimizeMoleculeWeb({
      parentSmiles: tenofovir,
      tpp: 'oral',
      ph: 7.4,
      selectedAtomIndices: phosChip!.atoms,
      selectionMode: 'modify',
      sortMode: 'diverse',
      topK: 12,
    });
    expect(phosRegOpt.allCandidates.length).toBeGreaterThanOrEqual(6);
    expect(phosRegOpt.allCandidates.every((c) => c.strategyGroup === 'prodrug')).toBe(true);

    // 2. Nucleoside monophosphate (AMP, -OPO3H2) -> Bis-POC / ProTide / HepDirect with charge -2 -> 0
    const amp = 'Nc1ncnc2c1ncn2[C@@H]1O[C@H](COP(=O)(O)O)[C@@H](O)[C@H]1O';
    const ampOpt = optimizeMoleculeWeb({ parentSmiles: amp, tpp: 'oral', ph: 7.4, sortMode: 'diverse', topK: 20 });
    const ampProdrugs = rankAndFilterCandidates(ampOpt.allCandidates, 'prodrug', 'mpo', 10);
    expect(ampProdrugs.some((c) => c.ruleId === 'prodrug_phos_protide')).toBe(true);
    expect(ampProdrugs.some((c) => c.ruleId === 'prodrug_phos_bis_poc')).toBe(true);

    // 3. Strongly basic amidine (-C(=NH)NH2, +1) -> Amidoxime & Ethyl Carbamate (neutralized to 0)
    const benzamidine = 'NC(=N)c1ccccc1';
    const amiOpt = optimizeMoleculeWeb({ parentSmiles: benzamidine, tpp: 'oral', ph: 7.4, sortMode: 'diverse', topK: 20 });
    expect(amiOpt.parent.physchem.netChargePh74).toBe(1);
    const amiProdrugs = rankAndFilterCandidates(amiOpt.allCandidates, 'prodrug', 'mpo', 10);
    expect(amiProdrugs.some((c) => c.ruleId === 'prodrug_amidine_amidoxime')).toBe(true);
    expect(amiProdrugs.some((c) => c.ruleId === 'prodrug_amidine_carbamate')).toBe(true);
    expect(amiProdrugs.find((c) => c.ruleId === 'prodrug_amidine_amidoxime')!.report.physchem.netChargePh74).toBe(0);

    // 4. Hydroxamic acid (Vorinostat, -CONHOH) -> O-Isobutyryl hydroxamate
    const vorinostat = 'O=C(CCCCCCC(=O)Nc1ccccc1)NO';
    const vorOpt = optimizeMoleculeWeb({ parentSmiles: vorinostat, tpp: 'oral', ph: 7.4, sortMode: 'diverse', topK: 20 });
    expect(rankAndFilterCandidates(vorOpt.allCandidates, 'prodrug', 'mpo', 10).some((c) => c.ruleId === 'prodrug_hydroxamate_isobutyryl')).toBe(true);

    // 5. Anionic carboxylic acid ((S)-Ibuprofen) -> Ethyl / Isopropyl / POM / Medoxomil esters (charge -1 -> 0)
    const ibuprofen = 'CC(C)Cc1ccc([C@H](C)C(=O)O)cc1';
    const ibuOpt = optimizeMoleculeWeb({ parentSmiles: ibuprofen, tpp: 'cns', ph: 7.4, sortMode: 'diverse', topK: 20 });
    const ibuProdrugs = rankAndFilterCandidates(ibuOpt.allCandidates, 'prodrug', 'mpo', 10);
    expect(ibuProdrugs.some((c) => c.ruleId === 'prodrug_cooh_ethyl_ester')).toBe(true);
    expect(ibuProdrugs.some((c) => c.ruleId === 'prodrug_cooh_medoxomil')).toBe(true);
    expect(ibuProdrugs.find((c) => c.ruleId === 'prodrug_cooh_ethyl_ester')!.report.physchem.netChargePh74).toBe(0);

    // 6. Polar nucleoside alcohol (Acyclovir) -> Valacyclovir (L-Valine PEPT1) & Isobutyryl ester
    const acyclovir = 'Nc1nc2c(ncn2COCCO)c(=O)[nH]1';
    const acyOpt = optimizeMoleculeWeb({ parentSmiles: acyclovir, tpp: 'oral', ph: 7.4, sortMode: 'diverse', topK: 20 });
    const acyProdrugs = rankAndFilterCandidates(acyOpt.allCandidates, 'prodrug', 'mpo', 10);
    expect(acyProdrugs.some((c) => c.ruleId === 'prodrug_oh_valine_ester')).toBe(true);
    expect(acyProdrugs.some((c) => c.ruleId === 'prodrug_aliph_oh_isobutyryl')).toBe(true);
  }, 25000);

  it('produces bit-exact atom-order-invariant 1572-dim features in featurizer.ts', async () => {
    const { FEATURE_DIM, featurizeSmiles } = await import('./featurizer');
    const f1 = featurizeSmiles('CC(=O)Oc1ccccc1C(=O)O');
    const f2 = featurizeSmiles('O=C(O)c1ccccc1OC(C)=O');
    expect(f1).not.toBeNull();
    expect(f2).not.toBeNull();
    expect(f1!.length).toBe(FEATURE_DIM);
    expect(FEATURE_DIM).toBe(1572);
    for (let i = 0; i < FEATURE_DIM; i++) {
      expect(Number.isFinite(f1![i])).toBe(true);
      expect(f1![i]).toBe(f2![i]);
    }
  });

  it('runs real onnxruntime-web WASM inference on TDC 3-fold ensemble and overlays all 18 endpoints in predictADME', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const ort = await import('onnxruntime-web/wasm');
    const { FEATURE_DIM, featurizeSmiles } = await import('./featurizer');
    const {
      clearMlPredictionCache,
      setCachedMlPredictionForTest,
      setMlEngineEnabled,
    } = await import('./onnxMlEngine');
    const { standardizeMolecule } = await import('./predictor');

    const rootDir = path.resolve(process.cwd());
    const meta = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/models/admet_model_meta.json'), 'utf8'));
    const modelBytes = new Uint8Array(fs.readFileSync(path.join(rootDir, 'public/models/admet_ensemble.onnx')));
    ort.env.wasm.wasmPaths = `${pathToFileURL(path.join(rootDir, 'node_modules/onnxruntime-web/dist')).href}/`;
    ort.env.wasm.numThreads = 1;
    const sess = await ort.InferenceSession.create(modelBytes, { executionProviders: ['wasm'] });

    const testCases = [
      { name: 'Caffeine', smi: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C' },
      { name: 'Nitro-Aniline', smi: 'Nc1ccc(Cc2ccc([N+](=O)[O-])cc2)cc1' },
      { name: 'Tenofovir', smi: 'C[C@H](Cn1cnc2c(N)ncnc21)OCP(=O)(O)O' },
      { name: 'TDF', smi: 'C[C@H](Cn1cnc2c(N)ncnc21)OCP(=O)(OCOC(=O)OC(C)C)OCOC(=O)OC(C)C' },
    ];

    const canonSmis = testCases.map((tc) => standardizeMolecule(tc.smi).canonicalSmiles);
    const flat = new Float32Array(canonSmis.length * FEATURE_DIM);
    canonSmis.forEach((s, i) => flat.set(featurizeSmiles(s)!, i * FEATURE_DIM));

    const out = await sess.run({ features: new ort.Tensor('float32', flat, [canonSmis.length, FEATURE_DIM]) });
    const mean = out.mean_preds.data as Float32Array;
    const std = out.std_preds.data as Float32Array;
    const nTasks = meta.tasks.length;

    try {
      setMlEngineEnabled(true);
      for (let i = 0; i < canonSmis.length; i++) {
        const epMap: Record<string, { value: number; std: number; confidence: 'high' | 'medium' | 'low' }> = {};
        for (let ti = 0; ti < nTasks; ti++) {
          epMap[meta.tasks[ti].uiKey] = {
            value: Number(mean[i * nTasks + ti]),
            std: Number(std[i * nTasks + ti]),
            confidence: 'high',
          };
        }
        setCachedMlPredictionForTest(canonSmis[i], { smiles: canonSmis[i], endpoints: epMap, inferenceMs: 2.5 }, meta);
      }

      const cafRep = predictADME(testCases[0].smi, 'Caffeine', 'cns', 7.4);
      const nitRep = predictADME(testCases[1].smi, 'Nitro-Aniline', 'oral', 7.4);
      const tenRep = predictADME(testCases[2].smi, 'Tenofovir', 'oral', 7.4);
      const tdfRep = predictADME(testCases[3].smi, 'TDF', 'oral', 7.4);

      expect(cafRep.engineMode).toBe('onnx-ml');
      expect(Object.keys(cafRep.endpoints).length).toBe(18);
      expect(cafRep.endpoints.cyp1a2_inh.isMl).toBe(true);
      expect(cafRep.endpoints.cyp2c19_inh.isMl).toBe(true);
      expect(cafRep.endpoints.clintox.isMl).toBe(true);
      expect(cafRep.endpoints.bbb.value).toBeGreaterThan(0.8);
      expect(nitRep.endpoints.ames.value).toBeGreaterThan(0.7);
      expect(tdfRep.endpoints.caco2.value).toBeGreaterThan(tenRep.endpoints.caco2.value + 0.5);
      expect(tdfRep.endpoints.hia.value).toBeGreaterThan(tenRep.endpoints.hia.value + 0.25);

      // Toggle off -> cleanly returns QSAR mode
      setMlEngineEnabled(false);
      const qsarRep = predictADME(testCases[0].smi, 'Caffeine', 'cns', 7.4);
      expect(qsarRep.engineMode).toBe('qsar');
      expect(qsarRep.endpoints.bbb.isMl).toBe(false);
    } finally {
      clearMlPredictionCache();
      setMlEngineEnabled(true);
    }
  }, 20000);
});



