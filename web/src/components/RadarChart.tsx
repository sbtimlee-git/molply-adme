import React from 'react';
import { ADMEReport } from '../adme/types';

interface RadarChartProps {
  parent: ADMEReport;
  compare?: ADMEReport | null;
  lang?: 'ko' | 'en';
  compact?: boolean;
}

const SHORT_LABELS_KO: Record<string, [string, string]> = {
  '흡수성 (Absorption)': ['흡수성', '(Absorption)'],
  '분포 (Distribution)': ['분포', '(Distribution)'],
  '대사 안정성 (Metabolism)': ['대사 안정성', '(Metabolism)'],
  '안전성 (Safety/Tox)': ['안전성', '(Safety/Tox)'],
  '물리화학 (PhysChem)': ['물리화학', '(PhysChem)'],
  '합성 용이성 (SA)': ['합성 용이성', '(SA)'],
};

const SHORT_LABELS_EN: Record<string, [string, string]> = {
  '흡수성 (Absorption)': ['Absorption', ''],
  '분포 (Distribution)': ['Distribution', ''],
  '대사 안정성 (Metabolism)': ['Metabolism', ''],
  '안전성 (Safety/Tox)': ['Safety / Tox', ''],
  '물리화학 (PhysChem)': ['PhysChem', ''],
  '합성 용이성 (SA)': ['Synth. Ease', '(SA)'],
};

export const RadarChart: React.FC<RadarChartProps> = ({ parent, compare, lang = 'ko', compact = false }) => {
  const isEn = lang === 'en';
  const SHORT_LABELS = isEn ? SHORT_LABELS_EN : SHORT_LABELS_KO;
  const keys = Object.keys(parent.axisScores);
  const cx = 230;
  const cy = compact ? 132 : 160;
  const radius = compact ? 74 : 88;
  const vbH = compact ? 268 : 326;
  const n = keys.length;

  const pt = (idx: number, val: number): [number, number] => {
    const angle = (Math.PI * 2 * idx) / n - Math.PI / 2;
    const r = (Math.max(0, Math.min(100, val)) / 100) * radius;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  };

  const polygonPoints = (scores: Record<string, number>) =>
    keys.map((k, i) => pt(i, scores[k] ?? 0).map((v) => v.toFixed(1)).join(',')).join(' ');

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <svg
        viewBox={`0 0 460 ${vbH}`}
        style={{ width: '100%', maxWidth: compact ? '365px' : '450px', maxHeight: compact ? '215px' : undefined, height: 'auto' }}
      >
        {[25, 50, 75, 100].map((lvl) => (
          <polygon
            key={lvl}
            points={keys.map((_, i) => pt(i, lvl).map((v) => v.toFixed(1)).join(',')).join(' ')}
            fill={lvl === 100 ? '#f8fafc' : 'none'}
            stroke="#cbd5e1"
            strokeDasharray={lvl === 100 ? undefined : '3,3'}
            strokeWidth={1}
          />
        ))}
        {keys.map((k, i) => {
          const [ex, ey] = pt(i, 100);
          const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          const lx = cx + (radius + 20) * cosA;
          const ly = cy + (radius + 22) * sinA;
          const anchor: 'start' | 'middle' | 'end' =
            cosA > 0.2 ? 'start' : cosA < -0.2 ? 'end' : 'middle';
          const yOffset = sinA < -0.5 ? -8 : sinA > 0.5 ? 10 : 0;
          const [l1, l2] = SHORT_LABELS[k] ?? [k, ''];
          return (
            <g key={k}>
              <line x1={cx} y1={cy} x2={ex} y2={ey} stroke="#e2e8f0" strokeWidth={1} />
              <text
                x={lx}
                y={ly + yOffset - 3}
                textAnchor={anchor}
                fontSize={10.5}
                fontWeight={700}
                fill="#1e293b"
              >
                {l1}
              </text>
              {l2 && (
                <text x={lx} y={ly + yOffset + 10} textAnchor={anchor} fontSize={9.5} fill="#64748b">
                  {l2}
                </text>
              )}
            </g>
          );
        })}

        {/* Parent Polygon */}
        <polygon
          points={polygonPoints(parent.axisScores)}
          fill="rgba(37, 99, 235, 0.18)"
          stroke="#2563eb"
          strokeWidth={2.2}
        />
        {keys.map((k, i) => {
          const [px, py] = pt(i, parent.axisScores[k] ?? 0);
          return <circle key={`p_${k}`} cx={px} cy={py} r={3.5} fill="#2563eb" />;
        })}

        {/* Compare Polygon */}
        {compare && (
          <>
            <polygon
              points={polygonPoints(compare.axisScores)}
              fill="rgba(16, 185, 129, 0.22)"
              stroke="#059669"
              strokeWidth={2.4}
            />
            {keys.map((k, i) => {
              const [px, py] = pt(i, compare.axisScores[k] ?? 0);
              return <circle key={`c_${k}`} cx={px} cy={py} r={3.8} fill="#059669" />;
            })}
          </>
        )}
      </svg>

      <div style={{ display: 'flex', gap: 16, fontSize: 11.5, fontWeight: 600, color: '#334155', marginTop: 2 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 3, background: '#2563eb', display: 'inline-block', borderRadius: 2 }} />
          {isEn ? `Parent (MPO ${parent.mpoScore.toFixed(1)})` : `원 분자 (MPO ${parent.mpoScore.toFixed(1)})`}
        </span>
        {compare && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 12, height: 3, background: '#059669', display: 'inline-block', borderRadius: 2 }} />
            {isEn ? `Candidate (MPO ${compare.mpoScore.toFixed(1)})` : `추천 후보 (MPO ${compare.mpoScore.toFixed(1)})`}
          </span>
        )}
      </div>
    </div>
  );
};
