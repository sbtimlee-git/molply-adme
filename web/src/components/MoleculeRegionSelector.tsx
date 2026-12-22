import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Lock, RotateCcw, Sparkles } from 'lucide-react';
import { Atom2D, extractMolecule2DGeometry } from '../adme/regionEngine';
import { ADMEReport, RegionSelectionMode, RegionTopology } from '../adme/types';

interface MoleculeRegionSelectorProps {
  report: ADMEReport;
  selectedAtoms: number[];
  selectionMode: RegionSelectionMode;
  topology: RegionTopology;
  showLiabilities: boolean;
  onChangeShowLiabilities: (v: boolean) => void;
  onChangeSelectedAtoms: (atoms: number[]) => void;
  onChangeMode: (mode: RegionSelectionMode) => void;
  lang?: 'ko' | 'en';
}

const CPK_COLORS: Record<string, string> = {
  N: '#2563eb',
  O: '#dc2626',
  S: '#b45309',
  F: '#059669',
  Cl: '#16a34a',
  Br: '#991b1b',
  I: '#7c3aed',
  P: '#ea580c',
  B: '#db2777',
  C: '#0f172a',
};

function formatAtomDisplay(atom: Atom2D): string | null {
  if (atom.symbol !== 'C') {
    const h = atom.implicitH;
    const hStr = h === 0 ? '' : h === 1 ? 'H' : `H${h}`;
    const cStr =
      atom.charge === 0
        ? ''
        : atom.charge > 0
        ? atom.charge === 1
          ? '+'
          : `${atom.charge}+`
        : atom.charge === -1
        ? '−'
        : `${Math.abs(atom.charge)}−`;
    return `${atom.symbol}${hStr}${cStr}`;
  }
  if (atom.charge !== 0) {
    return `C${atom.charge > 0 ? '+' : '−'}`;
  }
  if (atom.degree <= 1 && !atom.isAromatic) {
    return atom.implicitH === 3 ? 'CH₃' : atom.implicitH === 2 ? 'CH₂' : 'CH';
  }
  return null;
}

export const MoleculeRegionSelector: React.FC<MoleculeRegionSelectorProps> = ({
  report,
  selectedAtoms,
  selectionMode,
  topology,
  showLiabilities,
  onChangeShowLiabilities,
  onChangeSelectedAtoms,
  onChangeMode,
  lang = 'ko',
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const justDraggedRef = useRef<boolean>(false);
  const [canvasW, setCanvasW] = useState<number>(820);
  const [hoveredAtom, setHoveredAtom] = useState<number | null>(null);
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    additive: boolean;
  } | null>(null);
  const dragBoxRef = useRef(dragBox);
  dragBoxRef.current = dragBox;

  const isEn = lang === 'en';
  const geo = useMemo(() => extractMolecule2DGeometry(report.smiles), [report.smiles]);

  const H = 290;
  const PAD = 36;

  // Keep SVG viewBox width synced 1:1 with the actual rendered container width (zero letterboxing)
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(360, Math.round(el.clientWidth));
      if (next > 0) setCanvasW(next);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const W = canvasW;

  const { scale, tx, ty } = useMemo(() => {
    const spanX = Math.max(1e-3, geo.maxX - geo.minX);
    const spanY = Math.max(1e-3, geo.maxY - geo.minY);
    const sc = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY, 44);
    const cx = (geo.minX + geo.maxX) / 2;
    const cy = (geo.minY + geo.maxY) / 2;
    return {
      scale: sc,
      tx: (x: number) => W / 2 + (x - cx) * sc,
      ty: (y: number) => H / 2 + (y - cy) * sc,
    };
  }, [geo, W, H]);

  const selSet = useMemo(() => new Set(selectedAtoms), [selectedAtoms]);
  const anchorSet = useMemo(() => new Set(topology.anchorAtoms), [topology.anchorAtoms]);
  const painsSet = useMemo(() => new Set(report.liabilityAtoms.pains_brenk), [report]);
  const hergSet = useMemo(() => new Set(report.liabilityAtoms.herg_basic_center), [report]);
  const softSet = useMemo(() => new Set(report.liabilityAtoms.metabolic_soft_spot), [report]);

  const allLiabilityAtoms = useMemo(() => {
    const s = new Set<number>([
      ...report.liabilityAtoms.pains_brenk,
      ...report.liabilityAtoms.herg_basic_center,
      ...report.liabilityAtoms.metabolic_soft_spot,
    ]);
    return Array.from(s).sort((a, b) => a - b);
  }, [report]);

  // Exact browser SVG CTM coordinate transform (pixel-accurate under any aspect ratio, zoom, or DPR)
  const clientToSvg = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const local = pt.matrixTransform(ctm.inverse());
        return { x: local.x, y: local.y };
      }
      // Exact preserveAspectRatio="xMidYMid meet" fallback
      const rect = svg.getBoundingClientRect();
      const s = Math.min(rect.width / W, rect.height / H);
      const offX = (rect.width - W * s) / 2;
      const offY = (rect.height - H * s) / 2;
      return {
        x: (clientX - rect.left - offX) / Math.max(1e-6, s),
        y: (clientY - rect.top - offY) / Math.max(1e-6, s),
      };
    },
    [W, H]
  );

  // Live preview of atoms inside the active drag rectangle
  const dragPreviewSet = useMemo(() => {
    const s = new Set<number>();
    if (!dragBox) return s;
    const dx = Math.abs(dragBox.curX - dragBox.startX);
    const dy = Math.abs(dragBox.curY - dragBox.startY);
    if (dx <= 6 && dy <= 6) return s;
    const minX = Math.min(dragBox.startX, dragBox.curX);
    const maxX = Math.max(dragBox.startX, dragBox.curX);
    const minY = Math.min(dragBox.startY, dragBox.curY);
    const maxY = Math.max(dragBox.startY, dragBox.curY);
    for (const a of geo.atoms) {
      const sx = tx(a.x);
      const sy = ty(a.y);
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
        s.add(a.idx);
      }
    }
    return s;
  }, [dragBox, geo.atoms, tx, ty]);

  const finishDrag = useCallback(() => {
    const box = dragBoxRef.current;
    if (!box) return;
    const dx = Math.abs(box.curX - box.startX);
    const dy = Math.abs(box.curY - box.startY);
    if (dx > 6 || dy > 6) {
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 0);
      const minX = Math.min(box.startX, box.curX);
      const maxX = Math.max(box.startX, box.curX);
      const minY = Math.min(box.startY, box.curY);
      const maxY = Math.max(box.startY, box.curY);
      const inside: number[] = [];
      for (const a of geo.atoms) {
        const sx = tx(a.x);
        const sy = ty(a.y);
        if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
          inside.push(a.idx);
        }
      }
      if (inside.length > 0) {
        if (box.additive) {
          const merged = new Set([...selectedAtoms, ...inside]);
          onChangeSelectedAtoms(Array.from(merged).sort((a, b) => a - b));
        } else {
          onChangeSelectedAtoms(inside);
        }
      }
    }
    setDragBox(null);
  }, [geo.atoms, tx, ty, selectedAtoms, onChangeSelectedAtoms]);

  // Track pointer movement & release on window while dragging so leaving canvas borders never breaks selection
  const isDragging = dragBox !== null;
  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => {
      const pt = clientToSvg(e.clientX, e.clientY);
      setDragBox((prev) =>
        prev
          ? {
              ...prev,
              curX: Math.max(0, Math.min(W, pt.x)),
              curY: Math.max(0, Math.min(H, pt.y)),
            }
          : null
      );
    };
    const onUp = () => {
      finishDrag();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isDragging, clientToSvg, finishDrag, W, H]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    setDragBox({
      startX: pt.x,
      startY: pt.y,
      curX: pt.x,
      curY: pt.y,
      additive: e.shiftKey,
    });
  };

  const handleAtomClick = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation();
    if (justDraggedRef.current) return;
    if (selSet.has(idx)) {
      onChangeSelectedAtoms(selectedAtoms.filter((i) => i !== idx));
    } else {
      onChangeSelectedAtoms([...selectedAtoms, idx].sort((a, b) => a - b));
    }
  };

  const handleAtomDoubleClick = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation();
    const containing = geo.autoRegions
      .filter((r) => r.atoms.includes(idx))
      .sort((a, b) => a.atoms.length - b.atoms.length);
    if (containing.length > 0) {
      onChangeSelectedAtoms(containing[0].atoms);
    }
  };

  const accentColor = selectionMode === 'modify' ? '#0d9488' : '#2563eb';
  const accentSoft = selectionMode === 'modify' ? 'rgba(13, 148, 136, 0.22)' : 'rgba(37, 99, 235, 0.20)';
  const fontSize = Math.max(9.5, Math.min(13, scale * 0.42));
  const hitRadius = Math.max(9, Math.min(15, scale * 0.44));

  return (
    <div className="mp-card">
      <div className="mp-card-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="mp-card-title">
            <Crosshair size={14} color={accentColor} />
            {isEn ? 'Interactive 2D Site / Region Explorer' : '위치 · 영역 지정 구조 변형 탐색기'}
          </span>
          <span style={{ fontSize: 11, color: '#64748b' }}>
            {isEn
              ? 'Click atom · Double-click ring/linker · Drag box to select region'
              : '원자 클릭(단일 위치) · 더블클릭(고리/링커) · 드래그(박스 영역 선택)'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="region-mode-switch">
            <button
              type="button"
              className={`region-mode-btn ${selectionMode === 'modify' ? 'active-modify' : ''}`}
              onClick={() => onChangeMode('modify')}
            >
              <Crosshair size={12} /> {isEn ? 'Target Region' : '변형 영역 지정'}
            </button>
            <button
              type="button"
              className={`region-mode-btn ${selectionMode === 'lock' ? 'active-lock' : ''}`}
              onClick={() => onChangeMode('lock')}
            >
              <Lock size={12} /> {isEn ? 'Lock Scaffold' : '보호 골격 잠금'}
            </button>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: '#475569', cursor: 'pointer' }}>
            <input
              type="checkbox"
              style={{ accentColor: '#2563eb' }}
              checked={showLiabilities}
              onChange={(e) => onChangeShowLiabilities(e.target.checked)}
            />
            {isEn ? 'Show Liabilities' : '취약 부위 표시'}
          </label>
        </div>
      </div>

      {/* Subbar: Quick Smart-Select Region Chips */}
      <div className="mp-card-subbar">
        <div className="chip-row">
          <span style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginRight: 2 }}>
            {isEn ? 'Quick Regions:' : '빠른 영역 선택:'}
          </span>
          {allLiabilityAtoms.length > 0 && (
            <button
              type="button"
              className="region-chip liability"
              onClick={() => onChangeSelectedAtoms(allLiabilityAtoms)}
            >
              <Sparkles size={11} /> {isEn ? `Liabilities (${allLiabilityAtoms.length})` : `취약 부위 (${allLiabilityAtoms.length})`}
            </button>
          )}
          {geo.autoRegions.map((reg) => {
            const isSame =
              selectedAtoms.length === reg.atoms.length &&
              reg.atoms.every((a) => selSet.has(a));
            return (
              <button
                key={reg.id}
                type="button"
                className={`region-chip ${reg.kind === 'linker' ? 'linker' : ''} ${isSame ? 'active' : ''}`}
                onClick={() => onChangeSelectedAtoms(isSame ? [] : reg.atoms)}
              >
                {reg.label}
              </button>
            );
          })}
          {selectedAtoms.length > 0 && (
            <button
              type="button"
              className="region-chip"
              onClick={() => onChangeSelectedAtoms([])}
            >
              <RotateCcw size={11} /> {isEn ? 'Clear' : '선택 해제'}
            </button>
          )}
        </div>
      </div>

      <div className="mp-card-body">
        <div className="region-canvas-wrap" ref={wrapRef}>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="region-svg"
            onPointerDown={handlePointerDown}
            onPointerLeave={() => {
              setHoveredAtom(null);
            }}
          >
            <defs>
              <pattern id="molGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="0.8" fill="#e2e8f0" />
              </pattern>
            </defs>
            <rect x={0} y={0} width={W} height={H} fill="url(#molGrid)" rx={8} />

            {/* 1. Selected Internal Bonds Glow & Cut-Bond Highlight */}
            {geo.bonds.map((b) => {
              const p1 = geo.atoms[b.a1];
              const p2 = geo.atoms[b.a2];
              const x1 = tx(p1.x);
              const y1 = ty(p1.y);
              const x2 = tx(p2.x);
              const y2 = ty(p2.y);
              const in1 = selSet.has(b.a1);
              const in2 = selSet.has(b.a2);
              if (in1 && in2) {
                return (
                  <line
                    key={`glow_${b.idx}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={accentSoft}
                    strokeWidth={11}
                    strokeLinecap="round"
                  />
                );
              }
              if (in1 !== in2 && selectionMode === 'modify') {
                return (
                  <line
                    key={`cut_${b.idx}`}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="#f59e0b"
                    strokeWidth={5}
                    strokeDasharray="4,3"
                    strokeOpacity={0.75}
                    strokeLinecap="round"
                  />
                );
              }
              return null;
            })}

            {/* 2. Liability Halos + Selected Atom Halos + Live Drag Preview Halos */}
            {geo.atoms.map((a) => {
              const cx = tx(a.x);
              const cy = ty(a.y);
              const isSel = selSet.has(a.idx);
              const isDragPreview = dragPreviewSet.has(a.idx);
              const isAnchor = selectionMode === 'modify' && anchorSet.has(a.idx);
              const liabColor = painsSet.has(a.idx)
                ? '#e11d48'
                : hergSet.has(a.idx)
                ? '#7c3aed'
                : softSet.has(a.idx)
                ? '#d97706'
                : null;

              return (
                <g key={`halo_${a.idx}`}>
                  {showLiabilities && liabColor && !isSel && !isDragPreview && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={hitRadius * 0.92}
                      fill={liabColor}
                      fillOpacity={0.14}
                      stroke={liabColor}
                      strokeOpacity={0.55}
                      strokeWidth={1.2}
                      strokeDasharray="2.5,2"
                    />
                  )}
                  {isAnchor && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={hitRadius * 0.72}
                      fill="rgba(245, 158, 11, 0.18)"
                      stroke="#d97706"
                      strokeWidth={1.5}
                      strokeDasharray="3,2"
                    />
                  )}
                  {(isSel || isDragPreview) && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={hitRadius}
                      fill={accentSoft}
                      stroke={accentColor}
                      strokeWidth={isDragPreview && !isSel ? 1.8 : 2}
                      strokeDasharray={isDragPreview && !isSel ? '3,2' : undefined}
                    />
                  )}
                  {hoveredAtom === a.idx && !isSel && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={hitRadius * 0.95}
                      fill="rgba(15, 23, 42, 0.08)"
                      stroke="#64748b"
                      strokeWidth={1.3}
                    />
                  )}
                </g>
              );
            })}

            {/* 3. Chemical Bonds */}
            {geo.bonds.map((b) => {
              const p1 = geo.atoms[b.a1];
              const p2 = geo.atoms[b.a2];
              const x1 = tx(p1.x);
              const y1 = ty(p1.y);
              const x2 = tx(p2.x);
              const y2 = ty(p2.y);
              const dx = x2 - x1;
              const dy = y2 - y1;
              const len = Math.hypot(dx, dy) || 1;
              const nx = -dy / len;
              const ny = dx / len;
              const off = Math.min(3.8, scale * 0.12);
              const strokeColor = selSet.has(b.a1) && selSet.has(b.a2) ? accentColor : '#1e293b';

              if (b.order === 2) {
                if (b.ringSide !== 0) {
                  const s = b.ringSide;
                  const trim = 0.14;
                  return (
                    <g key={`b_${b.idx}`} stroke={strokeColor} strokeWidth={1.75} strokeLinecap="round">
                      <line x1={x1} y1={y1} x2={x2} y2={y2} />
                      <line
                        x1={x1 + dx * trim + nx * off * 1.35 * s}
                        y1={y1 + dy * trim + ny * off * 1.35 * s}
                        x2={x2 - dx * trim + nx * off * 1.35 * s}
                        y2={y2 - dy * trim + ny * off * 1.35 * s}
                        strokeWidth={1.55}
                      />
                    </g>
                  );
                }
                return (
                  <g key={`b_${b.idx}`} stroke={strokeColor} strokeWidth={1.65} strokeLinecap="round">
                    <line x1={x1 + nx * off * 0.75} y1={y1 + ny * off * 0.75} x2={x2 + nx * off * 0.75} y2={y2 + ny * off * 0.75} />
                    <line x1={x1 - nx * off * 0.75} y1={y1 - ny * off * 0.75} x2={x2 - nx * off * 0.75} y2={y2 - ny * off * 0.75} />
                  </g>
                );
              }

              if (b.order === 3) {
                return (
                  <g key={`b_${b.idx}`} stroke={strokeColor} strokeWidth={1.55} strokeLinecap="round">
                    <line x1={x1} y1={y1} x2={x2} y2={y2} />
                    <line x1={x1 + nx * off * 1.2} y1={y1 + ny * off * 1.2} x2={x2 + nx * off * 1.2} y2={y2 + ny * off * 1.2} />
                    <line x1={x1 - nx * off * 1.2} y1={y1 - ny * off * 1.2} x2={x2 - nx * off * 1.2} y2={y2 - ny * off * 1.2} />
                  </g>
                );
              }

              return (
                <line
                  key={`b_${b.idx}`}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={strokeColor}
                  strokeWidth={1.8}
                  strokeLinecap="round"
                />
              );
            })}

            {/* 4. Atom Labels & Interactive Hit Targets */}
            {geo.atoms.map((a) => {
              const cx = tx(a.x);
              const cy = ty(a.y);
              const label = formatAtomDisplay(a);
              const fillColor = CPK_COLORS[a.symbol] ?? '#0f172a';
              const isSel = selSet.has(a.idx);
              return (
                <g
                  key={`a_${a.idx}`}
                  style={{ cursor: 'pointer' }}
                  onClick={(e) => handleAtomClick(e, a.idx)}
                  onDoubleClick={(e) => handleAtomDoubleClick(e, a.idx)}
                  onMouseEnter={() => setHoveredAtom(a.idx)}
                  onMouseLeave={() => setHoveredAtom((cur) => (cur === a.idx ? null : cur))}
                >
                  {label && (
                    <>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={Math.max(6.5, fontSize * 0.62)}
                        fill={isSel ? '#f0fdfa' : '#ffffff'}
                        fillOpacity={0.92}
                      />
                      <text
                        x={cx}
                        y={cy + fontSize * 0.35}
                        textAnchor="middle"
                        fontSize={fontSize}
                        fontWeight={700}
                        fill={fillColor}
                        style={{ userSelect: 'none', pointerEvents: 'none' }}
                      >
                        {label}
                      </text>
                    </>
                  )}
                  <circle cx={cx} cy={cy} r={hitRadius} fill="transparent" />
                  <title>
                    {isEn
                      ? `Atom #${a.idx + 1} (${a.symbol}${a.implicitH > 0 ? `H${a.implicitH}` : ''}) — Click: select · Double-click: ring/region`
                      : `원자 #${a.idx + 1} (${a.symbol}${a.implicitH > 0 ? `H${a.implicitH}` : ''}) — 클릭: 선택/해제 · 더블클릭: 고리/영역 선택`}
                  </title>
                </g>
              );
            })}

            {/* 5. Drag Marquee Rectangle */}
            {dragBox && (Math.abs(dragBox.curX - dragBox.startX) > 4 || Math.abs(dragBox.curY - dragBox.startY) > 4) && (
              <rect
                x={Math.min(dragBox.startX, dragBox.curX)}
                y={Math.min(dragBox.startY, dragBox.curY)}
                width={Math.abs(dragBox.curX - dragBox.startX)}
                height={Math.abs(dragBox.curY - dragBox.startY)}
                fill={accentSoft}
                stroke={accentColor}
                strokeWidth={1.6}
                strokeDasharray="5,3"
                rx={4}
                style={{ pointerEvents: 'none' }}
              />
            )}
          </svg>
        </div>

        <div className={`region-status-strip ${selectionMode === 'lock' ? 'lock-mode' : 'modify-mode'}`}>
          <span>
            {selectionMode === 'lock' && selectedAtoms.length > 0
              ? isEn
                ? `🔒 Locked Scaffold: ${selectedAtoms.length} atoms protected — modifications restricted outside selection.`
                : `🔒 보호 골격 잠금: ${selectedAtoms.length}개 원자 고정됨 — 선택되지 않은 바깥 영역에서만 구조 변형을 추천합니다.`
              : topology.summaryKo}
          </span>
          {selectionMode === 'modify' && topology.cutBonds.length > 0 && (
            <span className="mp-badge mp-badge-amber">
              {isEn
                ? `${topology.cutBonds.length} attachment point(s) · dashed = cut bond`
                : `연결점 ${topology.cutBonds.length}개 · 주황 점선 = 교체 경계`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
