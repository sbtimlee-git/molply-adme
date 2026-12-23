import React from 'react';
import { Cpu, Lock, X } from 'lucide-react';
import type { OnnxModelMeta } from '../adme/onnxMlEngine';

interface MlModelModalProps {
  meta: OnnxModelMeta;
  loadLatencyMs: number;
  lastBatchInferenceMs: number;
  lang: 'ko' | 'en';
  onClose: () => void;
}

const UI_KEY_LABELS: Record<string, { ko: string; en: string; cat: string }> = {
  solubility_logs: { ko: '수용해도 (LogS)', en: 'Solubility (LogS)', cat: 'Absorption' },
  caco2: { ko: 'Caco-2 막 투과도', en: 'Caco-2 Permeability', cat: 'Absorption' },
  hia: { ko: '장 흡수 확률 (HIA)', en: 'Human Intestinal Absorption', cat: 'Absorption' },
  bioavailability: { ko: '경구 생체이용률 (F20%)', en: 'Oral Bioavailability (F20%)', cat: 'Absorption' },
  pgp_substrate: { ko: 'P-gp 배출 기질', en: 'P-gp Substrate', cat: 'Absorption' },
  bbb: { ko: 'BBB 뇌 투과도', en: 'Blood-Brain Barrier (BBB)', cat: 'Distribution' },
  ppb: { ko: '혈장단백결합률 (PPB)', en: 'Plasma Protein Binding (%)', cat: 'Distribution' },
  cyp3a4_inh: { ko: 'CYP3A4 저해', en: 'CYP3A4 Inhibition', cat: 'Metabolism' },
  cyp2d6_inh: { ko: 'CYP2D6 저해', en: 'CYP2D6 Inhibition', cat: 'Metabolism' },
  cyp2c9_inh: { ko: 'CYP2C9 저해', en: 'CYP2C9 Inhibition', cat: 'Metabolism' },
  cyp2c19_inh: { ko: 'CYP2C19 저해', en: 'CYP2C19 Inhibition', cat: 'Metabolism' },
  cyp1a2_inh: { ko: 'CYP1A2 저해', en: 'CYP1A2 Inhibition', cat: 'Metabolism' },
  clearance_hep: { ko: '간세포 청소율 (CL_hep)', en: 'Hepatocyte Clearance', cat: 'Excretion' },
  half_life: { ko: '반감기 (t1/2)', en: 'Half-Life (t1/2)', cat: 'Excretion' },
  herg: { ko: 'hERG 심장독성', en: 'hERG Cardiotoxicity', cat: 'Toxicity' },
  ames: { ko: 'AMES 변이원성', en: 'AMES Mutagenicity', cat: 'Toxicity' },
  dili: { ko: 'DILI 간독성', en: 'Drug-Induced Liver Injury', cat: 'Toxicity' },
  clintox: { ko: 'ClinTox 임상 독성', en: 'Clinical Trial Toxicity', cat: 'Toxicity' },
};

export const MlModelModal: React.FC<MlModelModalProps> = ({
  meta,
  loadLatencyMs,
  lastBatchInferenceMs,
  lang,
  onClose,
}) => {
  const isEn = lang === 'en';
  const primaryTasks = meta.tasks.filter((t) => t.primary);

  return (
    <div
      className="mp-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mp-modal-box" style={{ width: 'min(840px, 95vw)' }}>
        <div className="mp-card-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Cpu size={15} color="#059669" />
            <span className="mp-card-title">
              {isEn
                ? 'Browser-Local ONNX ML Engine — TDC Validation Report'
                : '브라우저 로컬 ONNX ML 엔진 · TDC 공식 테스트 검증 성적표'}
            </span>
            <span className="mp-badge mp-badge-green mono">v{meta.modelVersion}</span>
          </div>
          <button type="button" className="mp-btn mp-btn-sm" onClick={onClose} aria-label="Close">
            <X size={13} /> {isEn ? 'Close' : '닫기'}
          </button>
        </div>

        <div className="mp-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
          <div className="ml-meta-grid">
            <div className="ml-meta-card">
              <div className="ml-meta-k">{isEn ? 'Architecture' : '모델 아키텍처'}</div>
              <div className="ml-meta-v">{meta.architecture}</div>
            </div>
            <div className="ml-meta-card">
              <div className="ml-meta-k">{isEn ? 'Model Size & Runtime' : '용량 · 실행 속도'}</div>
              <div className="ml-meta-v mono">
                {meta.modelSizeMB} MB · WASM ({loadLatencyMs}ms load
                {lastBatchInferenceMs > 0 ? ` · ${lastBatchInferenceMs}ms infer` : ''})
              </div>
            </div>
            <div className="ml-meta-card">
              <div className="ml-meta-k">{isEn ? 'Molecular Representation' : '분자 특징 벡터'}</div>
              <div className="ml-meta-v mono" style={{ fontSize: 11 }}>
                {meta.featurizer}
              </div>
            </div>
            <div className="ml-meta-card">
              <div className="ml-meta-k">{isEn ? 'TDC Test Macro Score' : 'TDC 테스트 평균 점수'}</div>
              <div className="ml-meta-v mono" style={{ color: '#059669' }}>
                {meta.testMacroPrimaryScore.toFixed(4)} (18 primary + 6 aux tasks)
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 8,
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              fontSize: 11.5,
              color: '#065f46',
              lineHeight: 1.5,
            }}
          >
            <Lock size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              {isEn
                ? '100% Local Client-Side Inference: The 3.1 MB INT8 ONNX ensemble runs entirely inside your browser via WebAssembly (onnxruntime-web). All 3 ensemble members produce a calibrated mean prediction and epistemic uncertainty (±σ). Note: bRo5 molecules (MW > 720 Da) lie outside the primary TDC small-molecule training distribution and are automatically flagged.'
                : '100% 브라우저 로컬 추론: 3.1 MB 경량 INT8 ONNX 3-모델 앙상블이 외부 서버 전송 없이 WebAssembly(onnxruntime-web)로 직접 실행됩니다. 3개 폴드 모델의 평균 예측값과 불확실성(±σ)을 함께 계산하며, 모든 성능 지표는 학습에 전혀 사용되지 않은 공식 TDC 스캐폴드 테스트셋 기준입니다. (단, MW > 720 Da 중분자 bRo5 구간은 외삽 주의가 자동 표기됩니다.)'}
            </div>
          </div>

          <div className="tbl-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table className="mp-table">
              <thead>
                <tr>
                  <th>{isEn ? 'Category' : '분류'}</th>
                  <th>{isEn ? 'Endpoint' : '예측 지표'}</th>
                  <th>TDC Dataset</th>
                  <th>{isEn ? 'Train+Val / Test' : '학습 / 테스트'}</th>
                  <th>{isEn ? 'Official TDC Test Metric' : '공식 TDC 테스트 성능'}</th>
                </tr>
              </thead>
              <tbody>
                {primaryTasks.map((t) => {
                  const lbl = UI_KEY_LABELS[t.uiKey];
                  const m = t.metrics;
                  const metricStr =
                    t.type === 'cls'
                      ? `AUROC ${m.auroc?.toFixed(3) ?? '-'} (Brier ${m.brier?.toFixed(3) ?? '-'})`
                      : `Spearman ρ ${m.spearman?.toFixed(3) ?? '-'} · MAE ${m.mae?.toFixed(2) ?? '-'}`;
                  const good =
                    (t.type === 'cls' && (m.auroc ?? 0) >= 0.85) ||
                    (t.type === 'reg' && (m.spearman ?? 0) >= 0.7);
                  return (
                    <tr key={t.uiKey}>
                      <td style={{ color: '#64748b' }}>{lbl?.cat ?? '-'}</td>
                      <td style={{ fontWeight: 600 }}>{isEn ? lbl?.en ?? t.uiKey : lbl?.ko ?? t.uiKey}</td>
                      <td className="mono" style={{ fontSize: 11, color: '#475569' }}>
                        {t.tdcTask}
                      </td>
                      <td className="mono" style={{ fontSize: 11, color: '#64748b' }}>
                        {t.nTrainVal.toLocaleString()} / {t.nTest.toLocaleString()}
                      </td>
                      <td>
                        <span className={`mp-badge mono ${good ? 'mp-badge-green' : 'mp-badge-blue'}`}>
                          {metricStr}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
