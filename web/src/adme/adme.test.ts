import { describe, expect, it } from 'vitest';
import { predictADME, renderDiffSvg, renderLiabilitySvg } from './predictor';
import { exportCandidatesToCsv, exportCandidatesToSdf, optimizeMoleculeWeb } from './transforms';

describe('ADME Studio Client-Side Web Engine', () => {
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
});
