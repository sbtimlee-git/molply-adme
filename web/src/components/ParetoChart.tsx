import React, { useState } from 'react';
import { ModificationCandidate, OptimizationResult } from '../adme/types';

interface ParetoChartProps {
  opt: OptimizationResult;
  selectedRank?: number;
  onSelectCandidate?: (cand: ModificationCandidate) => void;
  lang?: 'ko' | 'en';
}

export const ParetoChart: React.FC<ParetoChartProps> = ({ opt, selectedRank, onSelectCandidate, lang = 'ko' }) => {
  const isEn = lang === 'en';
  const [hovered, setHovered] = useState<ModificationCandidate | null>(null);

  const w = 580;
  const h = 285;
  const padL = 52;
  const padR = 22;
  const padT = 20;
  const padB = 42;

  const allSa = [opt.parent.physchem.saScore, ...opt.candidates.map((c) => c.report.physchem.saScore)];
  const allMpo = [opt.parent.mpoScore, ...opt.candidates.map((c) => c.report.mpoScore)];

  const minSa = Math.max(1, Math.floor((Math.min(...allSa) - 0.3) * 10) / 10);
  const maxSa = Math.ceil((Math.max(...allSa) + 0.3) * 10) / 10;
  const minMpo = Math.max(0, Math.floor((Math.min(...allMpo) - 6) / 5) * 5);
  const maxMpo = Math.min(100, Math.ceil((Math.max(...allMpo) + 6) / 5) * 5);

  const xScale = (sa: number) => padL + ((sa - minSa) / Math.max(0.2, maxSa - minSa)) * (w - padL - padR);
  const yScale = (mpo: number) => h - padB - ((mpo - minMpo) / Math.max(5, maxMpo - minMpo)) * (h - padT - padB);

  const px = xScale(opt.parent.physchem.saScore);
  const py = yScale(opt.parent.mpoScore);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minMpo + t * (maxMpo - minMpo));
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minSa + t * (maxSa - minSa));

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        <rect x={padL} y={padT} width={w - padL - padR} height={h - padT - padB} fill="#f8fafc" rx={6} />
        {yTicks.map((v, i) => {
          const y = yScale(v);
          return (
            <g key={`yt_${i}`}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#e2e8f0" strokeDasharray="3,3" />
              <text x={padL - 8} y={y + 3} textAnchor="end" fontSize={10} fill="#64748b">
                {v.toFixed(0)}
              </text>
            </g>
          );
        })}
        {xTicks.map((v, i) => {
          const x = xScale(v);
          return (
            <g key={`xt_${i}`}>
              <line x1={x} y1={padT} x2={x} y2={h - padB} stroke="#e2e8f0" strokeDasharray="3,3" />
              <text x={x} y={h - padB + 15} textAnchor="middle" fontSize={10} fill="#64748b">
                {v.toFixed(1)}
              </text>
            </g>
          );
        })}

        <text x={(padL + w - padR) / 2} y={h - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill="#334155">
          {isEn ? 'Synthetic Accessibility (SA Score · lower is easier)' : '합성 난이도 (SA Score · 낮을수록 쉬움)'}
        </text>
        <text
          x={14}
          y={(padT + h - padB) / 2}
          textAnchor="middle"
          fontSize={11}
          fontWeight={700}
          fill="#334155"
          transform={`rotate(-90 14 ${(padT + h - padB) / 2})`}
        >
          {isEn ? 'ADME MPO Score' : 'ADME MPO 점수'}
        </text>

        {/* Candidates */}
        {opt.candidates.map((c) => {
          const cx = xScale(c.report.physchem.saScore);
          const cy = yScale(c.report.mpoScore);
          const isSel = selectedRank === c.rank;
          const fill = c.sourceEngine === 'MMP-Empirical' ? '#7c3aed' : c.deltaMpo >= 0 ? '#059669' : '#64748b';
          return (
            <g
              key={c.ruleId + c.rank}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHovered(c)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectCandidate?.(c)}
            >
              <circle
                cx={cx}
                cy={cy}
                r={isSel ? 8.5 : 6.5}
                fill={fill}
                stroke={isSel ? '#0f172a' : '#ffffff'}
                strokeWidth={isSel ? 2.4 : 1.6}
              />
              {c.rank <= 6 && (
                <text x={cx + 8} y={cy - 4} fontSize={9.5} fontWeight={700} fill="#0f172a">
                  #{c.rank}
                </text>
              )}
            </g>
          );
        })}

        {/* Parent Star */}
        <g>
          <polygon
            points={`${px},${py - 9} ${px + 2.8},${py - 2.8} ${px + 9},${py - 2.8} ${px + 4},${py + 1.8} ${px + 6},${py + 8.5} ${px},${py + 4.4} ${px - 6},${py + 8.5} ${px - 4},${py + 1.8} ${px - 9},${py - 2.8} ${px - 2.8},${py - 2.8}`}
            fill="#e11d48"
            stroke="#9f1239"
            strokeWidth={1.2}
          />
          <text x={px + 10} y={py + 4} fontSize={10} fontWeight={800} fill="#be123c">
            Parent ({opt.parent.mpoScore.toFixed(1)})
          </text>
        </g>
      </svg>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#64748b', marginTop: 4, flexWrap: 'wrap', gap: 6 }}>
        <div style={{ display: 'flex', gap: 12 }}>
          <span>★ {isEn ? 'Parent' : '원 분자 (Parent)'}</span>
          <span style={{ color: '#059669', fontWeight: 600 }}>● {isEn ? 'SMARTS / Site' : 'SMARTS · 부위 개선'}</span>
          <span style={{ color: '#7c3aed', fontWeight: 600 }}>● {isEn ? 'ChEMBL MMP' : '실측 MMP 바이오아이소스터'}</span>
        </div>
        {hovered && (
          <div style={{ fontWeight: 700, color: '#0f172a' }}>
            #{hovered.rank} {hovered.ruleName} · MPO {hovered.report.mpoScore.toFixed(1)} ({hovered.deltaMpo >= 0 ? '+' : ''}
            {hovered.deltaMpo.toFixed(1)})
          </div>
        )}
      </div>
    </div>
  );
};
