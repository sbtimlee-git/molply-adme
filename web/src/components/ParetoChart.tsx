import React, { useState } from 'react';
import { ModificationCandidate, OptimizationResult } from '../adme/types';

interface ParetoChartProps {
  opt: OptimizationResult;
  selectedRank?: number;
  onSelectCandidate?: (cand: ModificationCandidate) => void;
  lang?: 'ko' | 'en';
  compact?: boolean;
}

export const ParetoChart: React.FC<ParetoChartProps> = ({
  opt,
  selectedRank,
  onSelectCandidate,
  lang = 'ko',
  compact = false,
}) => {
  const isEn = lang === 'en';
  const [hovered, setHovered] = useState<ModificationCandidate | null>(null);

  const w = 560;
  const h = compact ? 215 : 275;
  const padL = 48;
  const padR = 20;
  const padT = 16;
  const padB = 38;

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
  const hasCustom = opt.candidates.some((c) => c.sourceEngine === 'Custom-User');

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', display: 'block', maxHeight: compact ? 215 : undefined }}>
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
              <text x={x} y={h - padB + 14} textAnchor="middle" fontSize={10} fill="#64748b">
                {v.toFixed(1)}
              </text>
            </g>
          );
        })}

        <text x={(padL + w - padR) / 2} y={h - 5} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#334155">
          {isEn ? 'Synthetic Accessibility (SA Score · lower is easier)' : '합성 난이도 (SA Score · 낮을수록 쉬움)'}
        </text>
        <text
          x={13}
          y={(padT + h - padB) / 2}
          textAnchor="middle"
          fontSize={10.5}
          fontWeight={700}
          fill="#334155"
          transform={`rotate(-90 13 ${(padT + h - padB) / 2})`}
        >
          {isEn ? 'ADME MPO' : 'ADME MPO 점수'}
        </text>

        {/* Candidates */}
        {opt.candidates.map((c) => {
          const cx = xScale(c.report.physchem.saScore);
          const cy = yScale(c.report.mpoScore);
          const isSel = selectedRank === c.rank;
          const isCustom = c.sourceEngine === 'Custom-User';
          const fill = isCustom
            ? '#2563eb'
            : c.sourceEngine === 'MMP-Empirical'
            ? '#7c3aed'
            : c.deltaMpo >= 0
            ? '#059669'
            : '#64748b';
          const d = isSel ? 9 : 7;
          return (
            <g
              key={c.ruleId + '_' + c.rank}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHovered(c)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectCandidate?.(c)}
            >
              {isCustom ? (
                <polygon
                  points={`${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}`}
                  fill={fill}
                  stroke={isSel ? '#0f172a' : '#ffffff'}
                  strokeWidth={isSel ? 2.4 : 1.6}
                />
              ) : (
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSel ? 8.2 : 6.2}
                  fill={fill}
                  stroke={isSel ? '#0f172a' : '#ffffff'}
                  strokeWidth={isSel ? 2.4 : 1.5}
                />
              )}
              {(isSel || isCustom || c.rank <= 5) && (
                <text
                  x={cx + 8}
                  y={cy - 4}
                  fontSize={9.5}
                  fontWeight={700}
                  fill={isCustom ? '#1d4ed8' : '#0f172a'}
                >
                  {isCustom ? `★#${c.rank}` : `#${c.rank}`}
                </text>
              )}
            </g>
          );
        })}

        {/* Parent Star */}
        <g>
          <polygon
            points={`${px},${py - 8.5} ${px + 2.6},${py - 2.6} ${px + 8.5},${py - 2.6} ${px + 3.8},${py + 1.6} ${px + 5.6},${py + 8} ${px},${py + 4.2} ${px - 5.6},${py + 8} ${px - 3.8},${py + 1.6} ${px - 8.5},${py - 2.6} ${px - 2.6},${py - 2.6}`}
            fill="#e11d48"
            stroke="#9f1239"
            strokeWidth={1.2}
          />
          <text x={px + 9} y={py + 4} fontSize={9.5} fontWeight={800} fill="#be123c">
            Parent ({opt.parent.mpoScore.toFixed(1)})
          </text>
        </g>
      </svg>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, color: '#64748b', marginTop: 2, flexWrap: 'wrap', gap: 6 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <span>★ {isEn ? 'Parent' : '원 분자'}</span>
          <span style={{ color: '#059669', fontWeight: 600 }}>● {isEn ? 'SMARTS/Site' : 'SMARTS·부위'}</span>
          <span style={{ color: '#7c3aed', fontWeight: 600 }}>● {isEn ? 'ChEMBL MMP' : '실측 MMP'}</span>
          {hasCustom && (
            <span style={{ color: '#2563eb', fontWeight: 700 }}>◆ {isEn ? 'Custom Drawn' : '직접 설계'}</span>
          )}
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
