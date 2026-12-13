import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  Eraser,
  Expand,
  LayoutGrid,
  MousePointer2,
  PanelLeftClose,
  Type,
} from 'lucide-react';
import { getElementInfo, QUICK_ELEMENTS } from '../core/elements';
import { FUNCTIONAL_GROUP_LIST, FUNCTIONAL_GROUPS } from '../core/functionalGroups';
import { MEDCHEM_SCAFFOLD_LIST, RING_TEMPLATES } from '../core/geometry';
import { I18N } from '../core/i18n';
import {
  ArrowStyle,
  CoreRingTemplateId,
  Language,
  MedChemScaffoldId,
  RingTemplateId,
  ToolType,
} from '../core/types';
import {
  ArrowStyleIcon,
  BondDashIcon,
  BondDoubleIcon,
  BondSingleIcon,
  BondTripleIcon,
  BondWedgeIcon,
  ChainIcon,
  LassoIcon,
  RingIcon,
  SymbolIcon,
  SymbolToolId,
} from './ToolIcons';

type FlyoutKind = 'edit' | 'bonds' | 'symbols' | 'atoms' | 'groups' | 'rings' | 'scaffolds' | 'arrows';

const ALL_FLYOUT_KINDS: FlyoutKind[] = [
  'edit',
  'bonds',
  'symbols',
  'atoms',
  'groups',
  'rings',
  'scaffolds',
  'arrows',
];

export type EditToolId = 'select' | 'lasso' | 'erase' | 'text';

export type BondToolId =
  | 'bond-single'
  | 'bond-double'
  | 'bond-triple'
  | 'chain'
  | 'bond-wedge'
  | 'bond-dash';

const EDIT_TOOLS: EditToolId[] = ['select', 'lasso', 'erase', 'text'];

const BOND_TOOLS: BondToolId[] = [
  'bond-single',
  'bond-double',
  'bond-triple',
  'chain',
  'bond-wedge',
  'bond-dash',
];

const SYMBOL_TOOLS: SymbolToolId[] = [
  'charge-plus',
  'charge-minus',
  'charge-circle-plus',
  'charge-circle-minus',
  'radical',
  'chiral-mark',
];

const ARROW_STYLES: ArrowStyle[] = [
  'straight',
  'straight-half',
  'dashed',
  'dashed-half',
  'curved',
  'curved-half',
];

const CORE_RING_LIST: CoreRingTemplateId[] = [
  'cyclopropane',
  'cyclobutane',
  'cyclopentane',
  'cyclohexane',
  'benzene',
  'pyridine',
  'cycloheptane',
  'cyclooctane',
  'naphthalene',
];

interface LeftPaletteFlyoutsProps {
  lang: Language;
  paletteExpanded: boolean;
  onTogglePaletteExpanded: () => void;
  activeTool: ToolType;
  selectedEditTool: EditToolId;
  selectedBondTool: BondToolId;
  selectedSymbolTool: SymbolToolId;
  selectedArrowStyle: ArrowStyle;
  selectedElement: string;
  selectedGroup: string;
  selectedRing: RingTemplateId;
  hasSuperatoms: boolean;
  onSelectEditTool: (tool: EditToolId) => void;
  onSelectBondTool: (tool: BondToolId) => void;
  onSelectSymbolTool: (tool: SymbolToolId) => void;
  onSelectArrowStyle: (style: ArrowStyle) => void;
  onSelectPlusTool: () => void;
  onSelectElement: (el: string) => void;
  onSelectGroup: (groupId: string) => void;
  onSelectRing: (ringId: RingTemplateId) => void;
  onSelectScaffold: (ringId: RingTemplateId) => void;
  onExpandAllGroups: () => void;
}

function renderEditIcon(id: EditToolId) {
  switch (id) {
    case 'select':
      return <MousePointer2 size={16} />;
    case 'lasso':
      return <LassoIcon />;
    case 'erase':
      return <Eraser size={16} />;
    case 'text':
      return <Type size={15} />;
  }
}

function renderBondIcon(id: BondToolId) {
  switch (id) {
    case 'bond-single':
      return <BondSingleIcon />;
    case 'bond-double':
      return <BondDoubleIcon />;
    case 'bond-triple':
      return <BondTripleIcon />;
    case 'chain':
      return <ChainIcon />;
    case 'bond-wedge':
      return <BondWedgeIcon />;
    case 'bond-dash':
      return <BondDashIcon />;
  }
}

export const LeftPaletteFlyouts: React.FC<LeftPaletteFlyoutsProps> = ({
  lang,
  paletteExpanded,
  onTogglePaletteExpanded,
  activeTool,
  selectedEditTool,
  selectedBondTool,
  selectedSymbolTool,
  selectedArrowStyle,
  selectedElement,
  selectedGroup,
  selectedRing,
  hasSuperatoms,
  onSelectEditTool,
  onSelectBondTool,
  onSelectSymbolTool,
  onSelectArrowStyle,
  onSelectPlusTool,
  onSelectElement,
  onSelectGroup,
  onSelectRing,
  onSelectScaffold,
  onExpandAllGroups,
}) => {
  const t = I18N[lang];
  const [expandedKinds, setExpandedKinds] = useState<Set<FlyoutKind>>(() =>
    paletteExpanded ? new Set(ALL_FLYOUT_KINDS) : new Set()
  );
  const [openKind, setOpenKind] = useState<FlyoutKind | null>(null);
  const [flyoutPos, setFlyoutPos] = useState<{ top: number; left: number }>({ top: 120, left: 90 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const allExpanded = expandedKinds.size === ALL_FLYOUT_KINDS.length;
  const hasAnyExpanded = expandedKinds.size > 0;

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleCloseFlyout = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenKind(null);
      closeTimerRef.current = null;
    }, 170);
  };

  useEffect(() => {
    return () => clearCloseTimer();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openKind) {
        clearCloseTimer();
        setOpenKind(null);
      }
    };
    const handleWindowPointerDown = (e: PointerEvent) => {
      if (!openKind) return;
      const target = e.target as Node | null;
      if (
        target &&
        !containerRef.current?.contains(target) &&
        !flyoutRef.current?.contains(target)
      ) {
        clearCloseTimer();
        setOpenKind(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handleWindowPointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handleWindowPointerDown);
    };
  }, [openKind]);

  const lastCoreRing: CoreRingTemplateId = (CORE_RING_LIST as string[]).includes(selectedRing)
    ? (selectedRing as CoreRingTemplateId)
    : 'benzene';

  const lastScaffold: MedChemScaffoldId = (MEDCHEM_SCAFFOLD_LIST as string[]).includes(selectedRing)
    ? (selectedRing as MedChemScaffoldId)
    : 'indole';

  const editLabel = (id: EditToolId): string => {
    switch (id) {
      case 'select':
        return t.editSelect;
      case 'lasso':
        return t.editLasso;
      case 'erase':
        return t.editErase;
      case 'text':
        return t.editText;
    }
  };

  const bondLabel = (id: BondToolId): string => {
    switch (id) {
      case 'bond-single':
        return t.bondSingle;
      case 'bond-double':
        return t.bondDouble;
      case 'bond-triple':
        return t.bondTriple;
      case 'chain':
        return t.bondChain;
      case 'bond-wedge':
        return t.bondWedge;
      case 'bond-dash':
        return t.bondDash;
    }
  };

  const symbolLabel = (id: SymbolToolId): string => {
    switch (id) {
      case 'charge-plus':
        return t.symPlus;
      case 'charge-minus':
        return t.symMinus;
      case 'charge-circle-plus':
        return t.symCirclePlus;
      case 'charge-circle-minus':
        return t.symCircleMinus;
      case 'radical':
        return t.symRadical;
      case 'chiral-mark':
        return t.symChiral;
    }
  };

  const arrowLabel = (id: ArrowStyle): string => {
    switch (id) {
      case 'straight':
        return t.arrowStraight;
      case 'straight-half':
        return t.arrowStraightHalf;
      case 'dashed':
        return t.arrowDashed;
      case 'dashed-half':
        return t.arrowDashedHalf;
      case 'curved':
        return t.arrowCurved;
      case 'curved-half':
        return t.arrowCurvedHalf;
    }
  };

  const commitSelection = (kind: FlyoutKind, value: string) => {
    if (kind === 'edit') onSelectEditTool(value as EditToolId);
    else if (kind === 'bonds') onSelectBondTool(value as BondToolId);
    else if (kind === 'symbols') onSelectSymbolTool(value as SymbolToolId);
    else if (kind === 'atoms') onSelectElement(value);
    else if (kind === 'groups') onSelectGroup(value);
    else if (kind === 'rings') onSelectRing(value as RingTemplateId);
    else if (kind === 'scaffolds') onSelectScaffold(value as RingTemplateId);
    else if (kind === 'arrows') onSelectArrowStyle(value as ArrowStyle);

    clearCloseTimer();
    setOpenKind(null);
  };

  const handleToggleAllExpanded = () => {
    clearCloseTimer();
    setOpenKind(null);
    if (allExpanded) {
      setExpandedKinds(new Set());
      if (paletteExpanded) onTogglePaletteExpanded();
    } else {
      setExpandedKinds(new Set(ALL_FLYOUT_KINDS));
      if (!paletteExpanded) onTogglePaletteExpanded();
    }
  };

  const toggleSingleCategory = (kind: FlyoutKind) => {
    clearCloseTimer();
    setOpenKind(null);
    setExpandedKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      const nextAll = next.size === ALL_FLYOUT_KINDS.length;
      if (nextAll !== paletteExpanded) {
        onTogglePaletteExpanded();
      }
      return next;
    });
  };

  const handleTriggerMouseEnter = (
    kind: FlyoutKind,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    clearCloseTimer();
    const rect = e.currentTarget.getBoundingClientRect();
    const sidebarRight = containerRef.current?.getBoundingClientRect().right ?? rect.right;
    const estimatedHeight =
      kind === 'groups'
        ? 270
        : kind === 'scaffolds'
        ? 250
        : kind === 'rings'
        ? 210
        : 170;
    const clampedTop = Math.max(54, Math.min(window.innerHeight - estimatedHeight - 16, rect.top - 6));
    setFlyoutPos({ top: clampedTop, left: Math.round(sidebarRight) });
    setOpenKind(kind);
  };

  const isEditActive = (EDIT_TOOLS as ToolType[]).includes(activeTool);
  const isBondActive = (BOND_TOOLS as ToolType[]).includes(activeTool);
  const isSymbolActive = (SYMBOL_TOOLS as ToolType[]).includes(activeTool);
  const isCoreRingActive =
    activeTool === 'ring' && (CORE_RING_LIST as string[]).includes(selectedRing);
  const isScaffoldActive =
    activeTool === 'ring' && (MEDCHEM_SCAFFOLD_LIST as string[]).includes(selectedRing);
  const currentElInfo = getElementInfo(selectedElement);
  const currentGroupDef = FUNCTIONAL_GROUPS[selectedGroup];

  const renderInlineHeader = (kind: FlyoutKind, label: string, extra?: React.ReactNode) => (
    <div className="inline-cat-header-row">
      <button
        type="button"
        data-collapse-category={kind}
        className="inline-cat-collapse-btn"
        onClick={() => toggleSingleCategory(kind)}
        title={t.paletteCollapseSectionTitle}
      >
        <span>{label}</span>
        <ChevronUp size={11} />
      </button>
      {extra}
    </div>
  );

  return (
    <aside className={`left-toolbar ${hasAnyExpanded ? 'is-expanded' : ''}`} ref={containerRef}>
      <button
        type="button"
        data-palette-mode-toggle
        className="palette-mode-btn"
        onClick={handleToggleAllExpanded}
        title={allExpanded ? t.paletteCollapseTitle : t.paletteExpandTitle}
      >
        {allExpanded ? <PanelLeftClose size={12} /> : <LayoutGrid size={12} />}
        <span>{allExpanded ? t.paletteCollapseShort : t.paletteExpandShort}</span>
      </button>

      {/* 1. Edit Category */}
      <div className="tool-section">
        {expandedKinds.has('edit') ? (
          <div className="inline-cat-card" data-expanded-category="edit">
            {renderInlineHeader('edit', t.sectionEdit)}
            <div className="tool-grid-4">
              {EDIT_TOOLS.map((eid) => (
                <button
                  key={eid}
                  type="button"
                  data-tool-btn={eid}
                  className={`pal-btn ${activeTool === eid ? 'active' : ''}`}
                  onClick={() => onSelectEditTool(eid)}
                  title={editLabel(eid)}
                >
                  {renderEditIcon(eid)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="tool-section-label">{t.sectionEdit}</div>
            <div className="flyout-triggers">
              <button
                type="button"
                data-flyout-trigger="edit"
                className={`flyout-trigger-btn ${isEditActive ? 'active' : ''} ${openKind === 'edit' ? 'is-open' : ''}`}
                onMouseEnter={(e) => handleTriggerMouseEnter('edit', e)}
                onMouseLeave={scheduleCloseFlyout}
                onClick={() => toggleSingleCategory('edit')}
                title={t.flyoutEditTitle}
              >
                <span className="flyout-main-glyph">{renderEditIcon(selectedEditTool)}</span>
                <span className="flyout-sub-label">{t.flyoutEdit}</span>
                <span className="flyout-corner" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* 2. Draw Categories (Bonds, Symbols, Atoms, Groups, Rings, Scaffolds) */}
      <div className="tool-section">
        <div className="tool-section-label">{t.sectionDraw}</div>
        <div className="flyout-triggers">
          {/* Bonds */}
          {expandedKinds.has('bonds') ? (
            <div className="inline-cat-card" data-expanded-category="bonds">
              {renderInlineHeader('bonds', t.flyoutBonds)}
              <div className="tool-grid-3">
                {BOND_TOOLS.map((bid) => (
                  <button
                    key={bid}
                    type="button"
                    className={`pal-btn ${activeTool === bid ? 'active' : ''}`}
                    onClick={() => onSelectBondTool(bid)}
                    title={bondLabel(bid)}
                  >
                    {renderBondIcon(bid)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="bonds"
              className={`flyout-trigger-btn ${isBondActive ? 'active' : ''} ${openKind === 'bonds' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('bonds', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('bonds')}
              title={t.flyoutBondsTitle}
            >
              <span className="flyout-main-glyph">{renderBondIcon(selectedBondTool)}</span>
              <span className="flyout-sub-label">{t.flyoutBonds}</span>
              <span className="flyout-corner" />
            </button>
          )}

          {/* Symbols */}
          {expandedKinds.has('symbols') ? (
            <div className="inline-cat-card" data-expanded-category="symbols">
              {renderInlineHeader('symbols', t.flyoutSymbols)}
              <div className="tool-grid-3">
                {SYMBOL_TOOLS.map((sid) => (
                  <button
                    key={sid}
                    type="button"
                    className={`pal-btn ${activeTool === sid ? 'active' : ''}`}
                    onClick={() => onSelectSymbolTool(sid)}
                    title={symbolLabel(sid)}
                  >
                    <SymbolIcon id={sid} />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="symbols"
              className={`flyout-trigger-btn ${isSymbolActive ? 'active' : ''} ${openKind === 'symbols' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('symbols', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('symbols')}
              title={t.flyoutSymbolsTitle}
            >
              <span className="flyout-main-glyph">
                <SymbolIcon id={selectedSymbolTool} />
              </span>
              <span className="flyout-sub-label">{t.flyoutSymbols}</span>
              <span className="flyout-corner" />
            </button>
          )}

          {/* Atoms */}
          {expandedKinds.has('atoms') ? (
            <div className="inline-cat-card" data-expanded-category="atoms">
              {renderInlineHeader('atoms', t.flyoutAtoms)}
              <div className="expanded-atom-grid">
                {QUICK_ELEMENTS.map((el) => {
                  const info = getElementInfo(el);
                  const active = activeTool === 'atom' && selectedElement === el;
                  return (
                    <button
                      key={el}
                      type="button"
                      className={`atom-btn atom-btn-sm ${active ? 'active' : ''}`}
                      style={{ '--atom-color': info.cpkColor } as React.CSSProperties}
                      onClick={() => onSelectElement(el)}
                      title={`${info.name} (${el})`}
                    >
                      <span className="atom-symbol">{el}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="atoms"
              className={`flyout-trigger-btn ${activeTool === 'atom' ? 'active' : ''} ${openKind === 'atoms' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('atoms', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('atoms')}
              title={t.flyoutAtomsTitle}
            >
              <span
                className="flyout-main-glyph"
                style={{ color: activeTool === 'atom' ? '#ffffff' : currentElInfo.cpkColor }}
              >
                {selectedElement}
              </span>
              <span className="flyout-sub-label">{t.flyoutAtoms}</span>
              <span className="flyout-corner" />
            </button>
          )}

          {/* Functional Groups */}
          {expandedKinds.has('groups') ? (
            <div className="inline-cat-card" data-expanded-category="groups">
              {renderInlineHeader(
                'groups',
                t.flyoutGroups,
                hasSuperatoms ? (
                  <button
                    type="button"
                    className="mini-icon-link"
                    onClick={onExpandAllGroups}
                    title={t.expandAllGroupsTitle}
                  >
                    <Expand size={10} />
                  </button>
                ) : undefined
              )}
              <div className="expanded-group-grid">
                {FUNCTIONAL_GROUP_LIST.map((grp) => {
                  const active = activeTool === 'group' && selectedGroup === grp.id;
                  return (
                    <button
                      key={grp.id}
                      type="button"
                      className={`group-btn group-btn-sm ${active ? 'active' : ''}`}
                      onClick={() => onSelectGroup(grp.id)}
                      title={grp.description}
                    >
                      {grp.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="groups"
              className={`flyout-trigger-btn ${activeTool === 'group' ? 'active' : ''} ${openKind === 'groups' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('groups', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('groups')}
              title={t.flyoutGroupsTitle}
            >
              <span className="flyout-main-glyph flyout-group-glyph">
                {currentGroupDef?.label ?? selectedGroup}
              </span>
              <span className="flyout-sub-label">{t.flyoutGroups}</span>
              <span className="flyout-corner" />
            </button>
          )}

          {/* Core Rings */}
          {expandedKinds.has('rings') ? (
            <div className="inline-cat-card" data-expanded-category="rings">
              {renderInlineHeader('rings', t.flyoutRings)}
              <div className="tool-grid-3">
                {CORE_RING_LIST.map((rid) => {
                  const info = RING_TEMPLATES[rid];
                  const active = activeTool === 'ring' && selectedRing === rid;
                  return (
                    <button
                      key={rid}
                      type="button"
                      className={`pal-btn ${active ? 'active' : ''}`}
                      onClick={() => onSelectRing(rid)}
                      title={info.label}
                    >
                      <RingIcon id={rid} />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="rings"
              className={`flyout-trigger-btn ${isCoreRingActive ? 'active' : ''} ${openKind === 'rings' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('rings', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('rings')}
              title={t.flyoutRingsTitle}
            >
              <span className="flyout-main-glyph">
                <RingIcon id={lastCoreRing} />
              </span>
              <span className="flyout-sub-label">{t.flyoutRings}</span>
              <span className="flyout-corner" />
            </button>
          )}

          {/* MedChem Scaffolds */}
          {expandedKinds.has('scaffolds') ? (
            <div className="inline-cat-card" data-expanded-category="scaffolds">
              {renderInlineHeader('scaffolds', t.flyoutScaffolds)}
              <div className="tool-grid-3">
                {MEDCHEM_SCAFFOLD_LIST.map((sid) => {
                  const info = RING_TEMPLATES[sid];
                  const active = activeTool === 'ring' && selectedRing === sid;
                  return (
                    <button
                      key={sid}
                      type="button"
                      className={`pal-btn ${active ? 'active' : ''}`}
                      onClick={() => onSelectScaffold(sid)}
                      title={info.label}
                    >
                      <RingIcon id={sid} />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="scaffolds"
              className={`flyout-trigger-btn ${isScaffoldActive ? 'active' : ''} ${openKind === 'scaffolds' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('scaffolds', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('scaffolds')}
              title={t.flyoutScaffoldsTitle}
            >
              <span className="flyout-main-glyph">
                <RingIcon id={lastScaffold} />
              </span>
              <span className="flyout-sub-label">{t.flyoutScaffolds}</span>
              <span className="flyout-corner" />
            </button>
          )}
        </div>
      </div>

      {/* 3. Reaction Section: Arrows (hover flyout / click inline expand) + Plus */}
      <div className="tool-section">
        <div className="tool-section-label">{t.sectionReaction}</div>
        <div className="flyout-triggers">
          {expandedKinds.has('arrows') ? (
            <div className="inline-cat-card" data-expanded-category="arrows">
              {renderInlineHeader('arrows', t.flyoutArrows)}
              <div className="tool-grid-3">
                {ARROW_STYLES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    data-arrow-style-btn={st}
                    className={`pal-btn ${activeTool === 'arrow' && selectedArrowStyle === st ? 'active' : ''}`}
                    onClick={() => onSelectArrowStyle(st)}
                    title={arrowLabel(st)}
                  >
                    <ArrowStyleIcon styleId={st} />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-flyout-trigger="arrows"
              className={`flyout-trigger-btn ${activeTool === 'arrow' ? 'active' : ''} ${openKind === 'arrows' ? 'is-open' : ''}`}
              onMouseEnter={(e) => handleTriggerMouseEnter('arrows', e)}
              onMouseLeave={scheduleCloseFlyout}
              onClick={() => toggleSingleCategory('arrows')}
              title={t.flyoutArrowsTitle}
            >
              <span className="flyout-main-glyph">
                <ArrowStyleIcon styleId={selectedArrowStyle} />
              </span>
              <span className="flyout-sub-label">{t.flyoutArrows}</span>
              <span className="flyout-corner" />
            </button>
          )}
          <button
            type="button"
            className={`pal-btn pal-btn-full ${activeTool === 'plus' ? 'active' : ''}`}
            onClick={onSelectPlusTool}
            title={t.toolPlusTitle}
          >
            <span style={{ fontWeight: 700, fontSize: 16 }}>+</span>
          </button>
        </div>
      </div>

      {/* Hover-Activated Floating Flyout Popover (with seamless cursor bridge) */}
      {openKind && !expandedKinds.has(openKind) && (
        <div
          ref={flyoutRef}
          className="left-flyout-bridge"
          style={{ top: `${flyoutPos.top}px`, left: `${flyoutPos.left}px` }}
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleCloseFlyout}
        >
          <div className="left-flyout-popover" data-flyout-popover={openKind}>
            {openKind === 'edit' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutEditHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="scaffold-grid">
                  {EDIT_TOOLS.map((eid) => (
                    <button
                      key={eid}
                      type="button"
                      data-flyout-val={eid}
                      data-tool-btn={eid}
                      className={`scaffold-btn ${activeTool === eid ? 'active' : ''}`}
                      onClick={() => commitSelection('edit', eid)}
                      title={editLabel(eid)}
                    >
                      {renderEditIcon(eid)}
                      <span>{editLabel(eid)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {openKind === 'bonds' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutBondsHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="scaffold-grid">
                  {BOND_TOOLS.map((bid) => (
                    <button
                      key={bid}
                      type="button"
                      data-flyout-val={bid}
                      className={`scaffold-btn ${activeTool === bid ? 'active' : ''}`}
                      onClick={() => commitSelection('bonds', bid)}
                      title={bondLabel(bid)}
                    >
                      {renderBondIcon(bid)}
                      <span>{bondLabel(bid)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {openKind === 'symbols' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutSymbolsHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="scaffold-grid">
                  {SYMBOL_TOOLS.map((sid) => (
                    <button
                      key={sid}
                      type="button"
                      data-flyout-val={sid}
                      className={`scaffold-btn ${activeTool === sid ? 'active' : ''}`}
                      onClick={() => commitSelection('symbols', sid)}
                      title={symbolLabel(sid)}
                    >
                      <SymbolIcon id={sid} />
                      <span>{symbolLabel(sid)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {openKind === 'atoms' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutAtomsHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="atom-grid">
                  {QUICK_ELEMENTS.map((el) => {
                    const info = getElementInfo(el);
                    const active = activeTool === 'atom' && selectedElement === el;
                    return (
                      <button
                        key={el}
                        type="button"
                        data-flyout-val={el}
                        className={`atom-btn ${active ? 'active' : ''}`}
                        style={{ '--atom-color': info.cpkColor } as React.CSSProperties}
                        onClick={() => commitSelection('atoms', el)}
                        title={`${info.name} (${el})`}
                      >
                        <span className="atom-symbol">{el}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {openKind === 'groups' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutGroupsHeader}</span>
                  {hasSuperatoms ? (
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => {
                        onExpandAllGroups();
                        setOpenKind(null);
                      }}
                      title={t.expandAllGroupsTitle}
                    >
                      <Expand size={11} />
                      {t.expandAllGroups}
                    </button>
                  ) : (
                    <span className="hint-chip">{t.dragAndReleaseHint}</span>
                  )}
                </div>
                <div className="group-grid">
                  {FUNCTIONAL_GROUP_LIST.map((grp) => (
                    <button
                      key={grp.id}
                      type="button"
                      data-flyout-val={grp.id}
                      className={`group-btn ${activeTool === 'group' && selectedGroup === grp.id ? 'active' : ''}`}
                      onClick={() => commitSelection('groups', grp.id)}
                      title={grp.description}
                    >
                      {grp.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {openKind === 'rings' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutRingsHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="scaffold-grid">
                  {CORE_RING_LIST.map((rid) => {
                    const info = RING_TEMPLATES[rid];
                    return (
                      <button
                        key={rid}
                        type="button"
                        data-flyout-val={rid}
                        className={`scaffold-btn ${activeTool === 'ring' && selectedRing === rid ? 'active' : ''}`}
                        onClick={() => commitSelection('rings', rid)}
                        title={info.label}
                      >
                        <RingIcon id={rid} />
                        <span>{info.label.split(' ')[0]}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {openKind === 'scaffolds' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutScaffoldsHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="scaffold-grid">
                  {MEDCHEM_SCAFFOLD_LIST.map((sid) => {
                    const info = RING_TEMPLATES[sid];
                    return (
                      <button
                        key={sid}
                        type="button"
                        data-flyout-val={sid}
                        className={`scaffold-btn ${activeTool === 'ring' && selectedRing === sid ? 'active' : ''}`}
                        onClick={() => commitSelection('scaffolds', sid)}
                        title={info.label}
                      >
                        <RingIcon id={sid} />
                        <span>{info.label.split(' ')[0]}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {openKind === 'arrows' && (
              <>
                <div className="flyout-header">
                  <span>{t.flyoutArrowsHeader}</span>
                  <span className="hint-chip">{t.dragAndReleaseHint}</span>
                </div>
                <div className="scaffold-grid">
                  {ARROW_STYLES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      data-flyout-val={st}
                      data-arrow-style-btn={st}
                      className={`scaffold-btn ${activeTool === 'arrow' && selectedArrowStyle === st ? 'active' : ''}`}
                      onClick={() => commitSelection('arrows', st)}
                      title={arrowLabel(st)}
                    >
                      <ArrowStyleIcon styleId={st} />
                      <span>{arrowLabel(st)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
