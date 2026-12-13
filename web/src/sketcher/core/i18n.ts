import { Language, ToolType } from './types';

export interface TranslationBundle {
  // Topbar
  molNamePlaceholder: string;
  undo: string;
  redo: string;
  rotateSelectionTitle: string;
  rotateAllTitle: string;
  rotateCcwSelection: string;
  rotateCcwAll: string;
  rotateCwSelection: string;
  rotateCwAll: string;
  flipHorizontalTitle: string;
  flipVerticalTitle: string;
  clean2D: string;
  clean2DSelectionTitle: string;
  clean2DMultiTitle: string;
  clean2DSingleTitle: string;
  zoomOut: string;
  zoomIn: string;
  fitToView: string;
  cpkMode: string;
  bwMode: string;
  cpkToggleTitle: string;
  colorBtn: string;
  colorTitle: string;
  colorTitleDisabled: string;
  colorPickerHeader: string;
  colorCustomLabel: string;
  colorReset: string;
  rsToggleTitle: string;
  chiralStarToggleTitle: string;
  examples: string;
  copy: string;
  copyTitle: string;
  copyPngTitle: string;
  copyPngSub: string;
  copyMolTitle: string;
  copyMolSub: string;
  copySmilesTitle: string;
  copySmilesSub: string;
  importBtn: string;
  importTitle: string;
  shareTitle: string;
  exportBtn: string;
  applyToHost: string;
  applyToHostTitle: string;
  clearCanvasTitle: string;
  langToggleTitle: string;

  // Left toolbar sections & flyouts
  sectionEdit: string;
  sectionDraw: string;
  sectionReaction: string;
  paletteExpandTitle: string;
  paletteCollapseTitle: string;
  paletteExpandShort: string;
  paletteCollapseShort: string;
  paletteCollapseSectionTitle: string;
  flyoutEdit: string;
  flyoutEditHeader: string;
  flyoutEditTitle: string;
  editSelect: string;
  editLasso: string;
  editErase: string;
  editText: string;
  flyoutArrows: string;
  flyoutArrowsHeader: string;
  flyoutArrowsTitle: string;
  arrowStraight: string;
  arrowStraightHalf: string;
  arrowDashed: string;
  arrowDashedHalf: string;
  arrowCurved: string;
  arrowCurvedHalf: string;
  toolSelectTitle: string;
  toolLassoTitle: string;
  toolEraseTitle: string;
  toolTextTitle: string;
  toolArrowTitle: string;
  toolPlusTitle: string;
  flyoutBonds: string;
  flyoutBondsHeader: string;
  flyoutBondsTitle: string;
  flyoutSymbols: string;
  flyoutSymbolsHeader: string;
  flyoutSymbolsTitle: string;
  flyoutAtoms: string;
  flyoutAtomsHeader: string;
  flyoutAtomsTitle: string;
  flyoutGroups: string;
  flyoutGroupsHeader: string;
  flyoutGroupsTitle: string;
  flyoutRings: string;
  flyoutRingsHeader: string;
  flyoutRingsTitle: string;
  flyoutScaffolds: string;
  flyoutScaffoldsHeader: string;
  flyoutScaffoldsTitle: string;
  dragAndReleaseHint: string;
  expandAllGroups: string;
  expandAllGroupsTitle: string;

  // Individual bond / symbol item labels
  bondSingle: string;
  bondDouble: string;
  bondTriple: string;
  bondChain: string;
  bondWedge: string;
  bondDash: string;
  symPlus: string;
  symMinus: string;
  symCirclePlus: string;
  symCircleMinus: string;
  symRadical: string;
  symChiral: string;

  // Status bar & Canvas
  statusShortcutRight: string;
  rotateHandleTooltip: string;
  curveHandleTooltip: string;
  emptyHintTitle: string;
  emptyHintSub: string;
  inlineTextHint: string;
  rsShowBtn: string;
  rsShowingBtn: string;
  stereoCenterLabel: string;
  editorAtomFormulaTitle: string;
  editorArrowTitle: string;
  editorTextTitle: string;
  editorEditTextTitle: string;
  editorAtomPlaceholder: string;
  editorArrowAbovePlaceholder: string;
  editorArrowBelowPlaceholder: string;
  editorTextPlaceholder: string;
  editorFormulaError: string;
  editorAddAsNote: string;
  cancel: string;
  apply: string;
  deleteText: string;

  // Tool hints
  toolHints: Record<ToolType, string>;

  // Properties Panel
  propsTitle: string;
  propsMultiTitle: (n: number) => string;
  propsShowDetails: string;
  propsHideDetails: string;
  molCardTitle: (idx: number) => string;
  molCardSelectTitle: string;
  ro5Pass: string;
  ro5Violations: (n: number) => string;
  ro5TooltipViolations: (n: number) => string;
  ro5TooltipAllPass: string;
  ro5Exceeds: (limit: string) => string;
  ro5ClickHint: string;
  ro5DetailTitle: string;
  ro5LabelMw: string;
  ro5LabelClogp: string;
  ro5LabelHbd: string;
  ro5LabelHba: string;
  mwLabel: string;
  exactMassLabel: string;
  chiralCenterCount: (n: number) => string;
  chiralShowBtn: string;
  chiralShowingBtn: string;
  chiralToggleTooltip: string;
  statHeavy: string;
  statBonds: string;
  statRings: string;
  copyShort: string;
  copiedShort: string;
  iupacSearchCas: string;
  iupacSearching: string;
  iupacGenerating: string;
  iupacLocalTag: string;
  iupacCannotGenerate: string;
  iupacEmptyPlaceholder: string;
  casNoMatch: string;
  casResultLabel: string;
  casCopyTitle: string;
  casPubchemTitle: string;
  valenceWarningTitle: (n: number) => string;
  stereoChipTitle: string;

  // Import / Export Modals
  importModalTitle: string;
  importPreviewTitle: string;
  importConfirmPrompt: string;
  yesBtn: string;
  noBtn: string;
  importTabPubchem: string;
  importTabSmiles: string;
  importTabMol: string;
  importTabFile: string;
  importPubchemLabel: string;
  importPubchemPlaceholder: string;
  importPopular: string;
  importSearching: string;
  importSearchAndLoad: string;
  importSmilesLabel: string;
  importSmilesPlaceholder: string;
  importQuickTest: string;
  importLoadBtn: string;
  importMolLabel: string;
  importMolPlaceholder: string;
  importFileTitle: string;
  importFileDesc: string;
  exportModalTitle: string;
  exportCopyText: string;
  exportCopiedClipboard: string;
  exportDownloadExt: (ext: string) => string;
  exportSendHost: string;
  exportImageTitle: string;
  exportTransparentBg: string;
  exportSvgBtn: string;
  exportPngBtn: string;

  // Toasts
  toastLoaded: (name: string) => string;
  toastAdded: (name: string) => string;
  toastLoadedMol: string;
  toastLoadedJson: string;
  toastSentHost: string;
  toastShareCopied: string;
  toastShareFailed: string;
  toastPngCopied: string;
  toastPngFailed: string;
  toastPngUnsupported: string;
  toastMolCopied: (count: number) => string;
  toastSmilesCopied: string;
  toastPastedInternal: string;
  toastPastedCdxml: string;
  toastPastedMol: string;
  toastPastedSmiles: string;
  toastPastedCdxHint: string;
  toastCleaned: string;
  toastCleanFailed: string;
  toastExpandedGroups: string;
  toastColorApplied: string;
  toastColorReset: string;
}

export const I18N: Record<Language, TranslationBundle> = {
  ko: {
    molNamePlaceholder: '분자 이름...',
    undo: '실행 취소 (Ctrl+Z)',
    redo: '다시 실행 (Ctrl+Y)',
    rotateSelectionTitle: '선택 영역 회전/반전',
    rotateAllTitle: '전체 구조 회전/반전',
    rotateCcwSelection: '선택 영역 반시계 30° 회전',
    rotateCcwAll: '전체 반시계 30° 회전',
    rotateCwSelection: '선택 영역 시계 30° 회전',
    rotateCwAll: '전체 시계 30° 회전',
    flipHorizontalTitle: '좌우 반전 (Wedge↔Dash 입체 자동 보정)',
    flipVerticalTitle: '상하 반전 (Wedge↔Dash 입체 자동 보정)',
    clean2D: '구조 정리',
    clean2DSelectionTitle: '선택 영역의 2D 구조 정리',
    clean2DMultiTitle: '각 분자를 개별적으로 제자리에서 2D 구조 정리',
    clean2DSingleTitle: '2D 구조 정리',
    zoomOut: '축소',
    zoomIn: '확대',
    fitToView: '화면에 맞추기',
    cpkMode: 'CPK',
    bwMode: '흑백',
    cpkToggleTitle: 'CPK 원소 색상 / 흑백 논문 모드 전환',
    colorBtn: '색상',
    colorTitle: '선택한 원자·결합 색상 변경',
    colorTitleDisabled: '색상을 변경할 원자나 결합을 먼저 선택하세요',
    colorPickerHeader: '선택 영역 색상',
    colorCustomLabel: '사용자 지정',
    colorReset: '기본색 복원',
    rsToggleTitle: 'IUPAC CIP 입체 표기 (R)/(S) 및 (E)/(Z) 표시 토글',
    chiralStarToggleTitle: 'Chiral Center 별표(*) 표시 토글',
    examples: '예시 ▾',
    copy: '복사 ▾',
    copyTitle: 'PowerPoint 이미지 또는 ChemDraw MOL 형식으로 복사',
    copyPngTitle: 'PPT / 문서 이미지 복사',
    copyPngSub: '투명 배경 고해상도 PNG (PowerPoint Ctrl+V)',
    copyMolTitle: 'ChemDraw 구조 복사',
    copyMolSub: 'MDL V2000 MOL (ChemDraw · 내부 붙여넣기)',
    copySmilesTitle: 'SMILES 복사',
    copySmilesSub: '입체화학 포함 Isomeric SMILES',
    importBtn: '불러오기',
    importTitle: '이름/CAS 검색, SMILES, MOL/SDF 불러오기',
    shareTitle: '현재 구조 공유 링크 복사',
    exportBtn: '내보내기',
    applyToHost: 'DockStudio 적용',
    applyToHostTitle: '현재 구조를 DockStudio로 전달',
    clearCanvasTitle: '캔버스 비우기',
    langToggleTitle: '한국어 / English 언어 전환',

    sectionEdit: '편집',
    sectionDraw: '그리기',
    sectionReaction: '반응',
    paletteExpandTitle: '모든 도구 카테고리를 왼쪽 사이드바에 펼치기',
    paletteCollapseTitle: '모든 도구 카테고리를 플라이아웃 형식으로 접기',
    paletteExpandShort: '전체 펼치기',
    paletteCollapseShort: '전체 접기',
    paletteCollapseSectionTitle: '클릭하여 이 카테고리 접기',
    flyoutEdit: '편집',
    flyoutEditHeader: '편집 도구 (Edit)',
    flyoutEditTitle: '편집 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    editSelect: '사각 선택 (V)',
    editLasso: '자유형 선택 (Q)',
    editErase: '지우개 (E)',
    editText: '텍스트 (T)',
    flyoutArrows: '화살표',
    flyoutArrowsHeader: '화살표 (Arrows)',
    flyoutArrowsTitle: '화살표 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    arrowStraight: '직선 화살표',
    arrowStraightHalf: '직선 반화살표',
    arrowDashed: '점선 화살표',
    arrowDashedHalf: '점선 반화살표',
    arrowCurved: '곡선 화살표',
    arrowCurvedHalf: '곡선 반화살표',
    toolSelectTitle: '사각 선택 / 이동 / 회전 (V · Shift+드래그로 추가·해제)',
    toolLassoTitle: '자유형 선택 / Lasso (Q · Shift+드래그로 추가·해제)',
    toolEraseTitle: '지우개 — 클릭 또는 드래그 삭제 (E / 우클릭 토글)',
    toolTextTitle: '텍스트 / 화학식 입력·수정 (T)',
    toolArrowTitle: '화살표 — 클릭/드래그 배치, 곡선 화살표는 중간 버튼으로 곡률 조절',
    toolPlusTitle: '반응 플러스 (+)',
    flyoutBonds: '결합',
    flyoutBondsHeader: '결합 도구 (Bonds)',
    flyoutBondsTitle: '결합 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    flyoutSymbols: '부호',
    flyoutSymbolsHeader: '부호 / 전하 / 라디칼',
    flyoutSymbolsTitle: '부호 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    flyoutAtoms: '원자',
    flyoutAtomsHeader: '원자 선택 (Atoms)',
    flyoutAtomsTitle: '원자 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    flyoutGroups: '작용기',
    flyoutGroupsHeader: '작용기 (Functional Groups)',
    flyoutGroupsTitle: '작용기 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    flyoutRings: '고리',
    flyoutRingsHeader: '고리 구조 (Rings)',
    flyoutRingsTitle: '고리 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    flyoutScaffolds: '스캐폴드',
    flyoutScaffoldsHeader: '헤테로고리 스캐폴드 (MedChem)',
    flyoutScaffoldsTitle: '스캐폴드 — 커서를 올리면 플라이아웃, 클릭하면 이 항목 펼치기',
    dragAndReleaseHint: '클릭하여 선택',
    expandAllGroups: '구조 펼치기',
    expandAllGroupsTitle: '캔버스의 모든 작용기 약어를 개별 원자로 펼치기',

    bondSingle: '단일 결합 (1)',
    bondDouble: '이중 결합 (2)',
    bondTriple: '삼중 결합 (3)',
    bondChain: '탄소 사슬 (K)',
    bondWedge: 'Wedge (W)',
    bondDash: 'Dash (D)',
    symPlus: '양전하 (+)',
    symMinus: '음전하 (−)',
    symCirclePlus: '원형 양전하 (⊕)',
    symCircleMinus: '원형 음전하 (⊖)',
    symRadical: '라디칼 (•)',
    symChiral: '카이랄 표시 (*)',

    statusShortcutRight: '우클릭: 지우개↔단일결합 · Shift+드래그: 선택 추가/해제 · Ctrl+C/V',
    rotateHandleTooltip: '드래그하여 선택 영역 회전 (Shift: 15° 스냅)',
    curveHandleTooltip: '드래그하여 화살표 곡률 조절',
    emptyHintTitle: '캔버스를 클릭하거나 드래그하여 구조를 그리세요',
    emptyHintSub: '결합선·고리 클릭 후 드래그로 각도 조절 · 우클릭: 지우개↔단일결합 · 지우개 드래그 연속 삭제',
    inlineTextHint: 'Enter: 줄바꿈 · Esc / 바깥 클릭: 완료',
    rsShowBtn: 'R/S',
    rsShowingBtn: 'R/S',
    stereoCenterLabel: '입체 표기',
    editorAtomFormulaTitle: '화학식 / 작용기 입력',
    editorArrowTitle: '반응 조건 편집 (화살표 위/아래)',
    editorTextTitle: '텍스트 주석 입력',
    editorEditTextTitle: '텍스트 주석 수정',
    editorAtomPlaceholder: '예: OMe, NH2, COOH, Cl, Et, Ph',
    editorArrowAbovePlaceholder: '위쪽 조건 (예: Pd/C, H₂)',
    editorArrowBelowPlaceholder: '아래쪽 조건 (예: EtOH, rt, 2h)',
    editorTextPlaceholder: '텍스트 입력 (예: 85% yield)',
    editorFormulaError: '인식되지 않는 화학식입니다 (예: OMe, NH2, COOH, Cl, Et, Ph)',
    editorAddAsNote: '주석으로 추가',
    cancel: '취소',
    apply: '적용',
    deleteText: '삭제',

    toolHints: {
      select: '사각 선택: 영역 내부 드래그로 이동 · Shift+클릭/드래그로 선택 추가 및 기존 선택 해제 · 상단 색상 버튼으로 채색',
      lasso: '자유형 선택(Lasso): 자유롭게 그려 선택 · Shift+드래그로 추가 및 겹친 개체 해제',
      erase: '지우개: 클릭 또는 드래그하며 지나가는 원소·결합·작용기 연속 삭제 (우클릭: 단일결합 복귀)',
      'bond-single': '단일 결합: 클릭 시 120° 연장(삼중결합 끝은 180° 직선), 우클릭 시 지우개 전환',
      'bond-double': '이중 결합: 인접 결합과 끊김 없이 이어지는 이중 결합 생성/토글',
      'bond-triple': '삼중 결합: 단일결합 끝에서 180° 직선 연장, 말단 결합 클릭 시 직선 삼중결합 변환',
      'bond-wedge': '쐐기(Wedge) 입체 결합: 앞쪽 입체 결합 지정 (재클릭 시 방향 반전, R/S 자동 계산)',
      'bond-dash': '점선(Dash) 입체 결합: 뒤쪽 입체 결합 지정 (재클릭 시 방향 반전, R/S 자동 계산)',
      chain: '탄소 사슬 도구: 드래그하여 원하는 길이의 지그재그 알킬 사슬을 한 번에 그립니다',
      atom: '원자 배치: 클릭/호버+키보드로 치환 (숨겨진 탄소에 C를 한 번 더 입력하면 C/CH₃ 표기 토글)',
      group: '작용기 배치: 원자를 클릭해 작용기 치환 (결합수에 따라 NH₂→NH, OH→O 등 자동 조정)',
      ring: '고리/스캐폴드: 클릭 후 드래그하여 각도 조절(Shift: 자유각) · 결합선 위 드래그 시 축합 방향 전환',
      'charge-plus': '양전하(+): 원자를 클릭해 형식 전하 +1 증가 (암묵적 수소 자동 재계산)',
      'charge-minus': '음전하(−): 원자를 클릭해 형식 전하 −1 감소 (암묵적 수소 자동 재계산)',
      'charge-circle-plus': '원형 양전하(⊕): 원자를 클릭해 동그라미 + 전하 표기 및 형식 전하 +1 증가',
      'charge-circle-minus': '원형 음전하(⊖): 원자를 클릭해 동그라미 − 전하 표기 및 형식 전하 −1 감소',
      radical: '라디칼(•): 원자를 클릭해 홀전자 라디칼(•) 표시 토글 (암묵적 수소 자동 조정)',
      'chiral-mark': '카이랄 센터 표시(*): 원자를 클릭해 별표(*) 마크를 수동으로 추가/제거합니다',
      arrow: '반응 화살표(→): 드래그로 배치 · 곡선 화살표는 중간 조절 버튼 드래그로 곡률 조절 · 더블클릭으로 조건 입력',
      plus: '반응 플러스(+): 클릭하여 반응물·생성물 사이에 + 기호 배치',
      text: '텍스트/화학식: 기존 텍스트 클릭 시 바로 수정 · 원자 클릭 시 화학식(OMe 등) 입력 · 빈 공간 클릭 시 새 주석',
    },

    propsTitle: '분자 특성 (Properties)',
    propsMultiTitle: (n) => `분자 특성 (총 ${n}개 분자)`,
    propsShowDetails: '상세 특성 펼치기',
    propsHideDetails: '상세 특성 접기',
    molCardTitle: (idx) => `분자 #${idx}`,
    molCardSelectTitle: '클릭하여 캔버스에서 이 분자 선택',
    ro5Pass: 'Ro5: Pass',
    ro5Violations: (n) => `Ro5: ${n} 위반`,
    ro5TooltipViolations: (n) => `Lipinski Ro5 위반 항목 (${n}개)`,
    ro5TooltipAllPass: 'Lipinski Rule of 5 모두 통과',
    ro5Exceeds: (limit) => `(기준 ${limit} 초과)`,
    ro5ClickHint: '클릭하면 항목별 Pass/Fail 상세 표시',
    ro5DetailTitle: 'Lipinski Rule of 5 항목별 판정',
    ro5LabelMw: '분자량 (MW)',
    ro5LabelClogp: '지용성 (cLogP)',
    ro5LabelHbd: '수소결합 주개 (HBD)',
    ro5LabelHba: '수소결합 받개 (HBA)',
    mwLabel: '분자량 (MW)',
    exactMassLabel: '정확 질량 (Exact)',
    chiralCenterCount: (n) => `Chiral Center ${n}개`,
    chiralShowBtn: '*',
    chiralShowingBtn: '*',
    chiralToggleTooltip: '캔버스의 모든 Chiral Center 옆에 별표(*) 표시 토글',
    statHeavy: 'Heavy',
    statBonds: '결합',
    statRings: '고리',
    copyShort: '복사',
    copiedShort: '복사됨',
    iupacSearchCas: 'CAS 검색',
    iupacSearching: '조회 중...',
    iupacGenerating: 'IUPAC 이름 생성 중...',
    iupacLocalTag: '로컬 추정',
    iupacCannotGenerate: 'IUPAC 이름을 생성할 수 없습니다.',
    iupacEmptyPlaceholder: '구조를 그리면 IUPAC 이름이 자동 생성됩니다.',
    casNoMatch: '일치하는 CAS 번호를 찾지 못했습니다.',
    casResultLabel: 'CAS 번호 (PubChem)',
    casCopyTitle: 'CAS 번호 복사',
    casPubchemTitle: 'PubChem 페이지 열기',
    valenceWarningTitle: (n) => `원자가 경고 (${n}건)`,
    stereoChipTitle: 'IUPAC CIP 입체 중심 / E·Z 이중결합',

    importModalTitle: '구조 불러오기 (Import)',
    importPreviewTitle: '구조 미리보기',
    importConfirmPrompt: '해당 구조를 추가하겠습니까?',
    yesBtn: '예',
    noBtn: '아니오',
    importTabPubchem: '이름 / CAS 검색',
    importTabSmiles: 'SMILES 입력',
    importTabMol: 'MOL / SDF',
    importTabFile: '파일 업로드',
    importPubchemLabel: '화합물 영문명 또는 CAS 번호 (PubChem 실시간 조회)',
    importPubchemPlaceholder: '예: Oseltamivir, Indinavir, Penicillin G, 50-78-2',
    importPopular: '인기 검색:',
    importSearching: 'PubChem 검색 중...',
    importSearchAndLoad: '검색 후 불러오기',
    importSmilesLabel: 'SMILES 문자열 (입체화학 포함 자동 2D 좌표 배치)',
    importSmilesPlaceholder: '예: CC(=O)Oc1ccccc1C(=O)O',
    importQuickTest: '빠른 테스트:',
    importLoadBtn: '불러오기',
    importMolLabel: 'MDL MOLfile (V2000/V3000) 또는 SDF 텍스트',
    importMolPlaceholder: 'MOLfile 또는 SDF 블록을 붙여넣으세요...',
    importFileTitle: '파일 선택 (.mol, .sdf, .smi, .json)',
    importFileDesc: 'ChemDraw, RDKit, DockStudio에서 내보낸 구조 파일을 바로 불러옵니다.',
    exportModalTitle: '구조 내보내기 (Export)',
    exportCopyText: '텍스트 복사',
    exportCopiedClipboard: '클립보드 복사됨',
    exportDownloadExt: (ext) => `.${ext} 다운로드`,
    exportSendHost: 'DockStudio로 전송',
    exportImageTitle: '이미지 내보내기 (반응식·입체표기 포함)',
    exportTransparentBg: '투명 배경',
    exportSvgBtn: 'SVG 벡터',
    exportPngBtn: 'PNG 고해상도 (3x)',

    toastLoaded: (name) => `불러오기 완료 (${name})`,
    toastAdded: (name) => `구조를 추가했습니다 (${name})`,
    toastLoadedMol: 'MOL/SDF 구조 불러오기 완료',
    toastLoadedJson: 'ChemSketch JSON 불러오기 완료',
    toastSentHost: 'DockStudio / 호스트 앱으로 구조를 전송했습니다.',
    toastShareCopied: '공유 링크를 클립보드에 복사했습니다!',
    toastShareFailed: '링크 복사에 실패했습니다.',
    toastPngCopied: 'PPT / 문서용 이미지로 복사했습니다 (PowerPoint에서 Ctrl+V)',
    toastPngFailed: '이미지 복사에 실패했습니다. 브라우저 클립보드 권한을 확인해주세요.',
    toastPngUnsupported: '이 브라우저에서는 PNG 이미지 클립보드 복사를 지원하지 않습니다.',
    toastMolCopied: (count) => `${count}개 원자 복사됨 (ChemDraw · 내부 붙여넣기 / PPT 이미지는 Ctrl+Shift+C)`,
    toastSmilesCopied: 'Isomeric SMILES를 복사했습니다.',
    toastPastedInternal: '구조를 붙여넣었습니다.',
    toastPastedCdxml: 'ChemDraw(CDXML) 구조를 붙여넣었습니다.',
    toastPastedMol: '외부 구조(MOL)를 붙여넣었습니다.',
    toastPastedSmiles: '외부 구조(SMILES)를 붙여넣었습니다.',
    toastPastedCdxHint:
      'ChemDraw 기본 복사(CDX)는 브라우저에서 읽을 수 없습니다. ChemDraw에서 [Copy As → SMILES / MOL Text] 후 붙여넣어 주세요.',
    toastCleaned: '구조를 정리했습니다.',
    toastCleanFailed: '구조 정리에 실패했습니다. 구조를 확인해주세요.',
    toastExpandedGroups: '모든 작용기 약어를 개별 원자로 펼쳤습니다.',
    toastColorApplied: '선택한 영역의 색상을 변경했습니다.',
    toastColorReset: '선택한 영역을 기본 색상으로 복원했습니다.',
  },

  en: {
    molNamePlaceholder: 'Molecule name...',
    undo: 'Undo (Ctrl+Z)',
    redo: 'Redo (Ctrl+Y)',
    rotateSelectionTitle: 'Rotate / Flip Selection',
    rotateAllTitle: 'Rotate / Flip Structure',
    rotateCcwSelection: 'Rotate selection 30° CCW',
    rotateCcwAll: 'Rotate 30° CCW',
    rotateCwSelection: 'Rotate selection 30° CW',
    rotateCwAll: 'Rotate 30° CW',
    flipHorizontalTitle: 'Flip Horizontal (auto-inverts Wedge↔Dash)',
    flipVerticalTitle: 'Flip Vertical (auto-inverts Wedge↔Dash)',
    clean2D: 'Clean 2D',
    clean2DSelectionTitle: 'Clean 2D layout of selected region',
    clean2DMultiTitle: 'Clean each disconnected molecule in place',
    clean2DSingleTitle: 'Clean 2D structure layout',
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    fitToView: 'Fit to screen',
    cpkMode: 'CPK',
    bwMode: 'B&W',
    cpkToggleTitle: 'Toggle CPK element colors / Monochrome publication mode',
    colorBtn: 'Color',
    colorTitle: 'Change color of selected atoms & bonds',
    colorTitleDisabled: 'Select atoms or bonds first to change their color',
    colorPickerHeader: 'Selection Color',
    colorCustomLabel: 'Custom',
    colorReset: 'Reset Default',
    rsToggleTitle: 'Toggle IUPAC CIP (R)/(S) and (E)/(Z) stereo labels',
    chiralStarToggleTitle: 'Toggle Chiral Center asterisks (*)',
    examples: 'Examples ▾',
    copy: 'Copy ▾',
    copyTitle: 'Copy as PowerPoint PNG image or ChemDraw MOL',
    copyPngTitle: 'Copy as PPT / Document Image',
    copyPngSub: 'Transparent high-res PNG (Ctrl+V in PowerPoint)',
    copyMolTitle: 'Copy ChemDraw Structure',
    copyMolSub: 'MDL V2000 MOL (ChemDraw & internal paste)',
    copySmilesTitle: 'Copy SMILES',
    copySmilesSub: 'Isomeric SMILES with stereochemistry',
    importBtn: 'Import',
    importTitle: 'Search Name/CAS or import SMILES, MOL/SDF',
    shareTitle: 'Copy shareable structure URL',
    exportBtn: 'Export',
    applyToHost: 'Send to DockStudio',
    applyToHostTitle: 'Send current structure to DockStudio',
    clearCanvasTitle: 'Clear canvas',
    langToggleTitle: 'Switch language (Korean / English)',

    sectionEdit: 'Edit',
    sectionDraw: 'Draw',
    sectionReaction: 'React',
    paletteExpandTitle: 'Expand all tool categories inline on the sidebar',
    paletteCollapseTitle: 'Collapse all categories back to hover flyouts',
    paletteExpandShort: 'Expand All',
    paletteCollapseShort: 'Collapse All',
    paletteCollapseSectionTitle: 'Click to collapse this category',
    flyoutEdit: 'Edit',
    flyoutEditHeader: 'Edit Tools',
    flyoutEditTitle: 'Edit — hover for flyout, click to expand inline',
    editSelect: 'Box Select (V)',
    editLasso: 'Lasso (Q)',
    editErase: 'Eraser (E)',
    editText: 'Text (T)',
    flyoutArrows: 'Arrows',
    flyoutArrowsHeader: 'Reaction & Mechanism Arrows',
    flyoutArrowsTitle: 'Arrows — hover for flyout, click to expand inline',
    arrowStraight: 'Straight',
    arrowStraightHalf: 'Straight Half',
    arrowDashed: 'Dashed',
    arrowDashedHalf: 'Dashed Half',
    arrowCurved: 'Curved (2e⁻)',
    arrowCurvedHalf: 'Curved Half (1e⁻)',
    toolSelectTitle: 'Box Select / Move / Rotate (V · Shift+drag to add/toggle)',
    toolLassoTitle: 'Freehand Lasso Select (Q · Shift+drag to add/toggle)',
    toolEraseTitle: 'Eraser — click or drag to sweep-erase (E / Right-click)',
    toolTextTitle: 'Text / Formula Edit (T)',
    toolArrowTitle: 'Arrow — drag to place; drag curved midpoint handle to adjust curvature',
    toolPlusTitle: 'Reaction Plus (+)',
    flyoutBonds: 'Bonds',
    flyoutBondsHeader: 'Bond Tools',
    flyoutBondsTitle: 'Bonds — hover for flyout, click to expand inline',
    flyoutSymbols: 'Symbols',
    flyoutSymbolsHeader: 'Charges, Radicals & Marks',
    flyoutSymbolsTitle: 'Symbols — hover for flyout, click to expand inline',
    flyoutAtoms: 'Atoms',
    flyoutAtomsHeader: 'Select Atom',
    flyoutAtomsTitle: 'Atoms — hover for flyout, click to expand inline',
    flyoutGroups: 'Groups',
    flyoutGroupsHeader: 'Functional Groups',
    flyoutGroupsTitle: 'Functional Groups — hover for flyout, click to expand inline',
    flyoutRings: 'Rings',
    flyoutRingsHeader: 'Ring Templates',
    flyoutRingsTitle: 'Rings — hover for flyout, click to expand inline',
    flyoutScaffolds: 'Scaffolds',
    flyoutScaffoldsHeader: 'MedChem Scaffolds',
    flyoutScaffoldsTitle: 'Scaffolds — hover for flyout, click to expand inline',
    dragAndReleaseHint: 'Click to select',
    expandAllGroups: 'Expand All',
    expandAllGroupsTitle: 'Expand all functional group abbreviations into explicit atoms',

    bondSingle: 'Single (1)',
    bondDouble: 'Double (2)',
    bondTriple: 'Triple (3)',
    bondChain: 'Chain (K)',
    bondWedge: 'Wedge (W)',
    bondDash: 'Dash (D)',
    symPlus: 'Charge (+)',
    symMinus: 'Charge (−)',
    symCirclePlus: 'Circled (⊕)',
    symCircleMinus: 'Circled (⊖)',
    symRadical: 'Radical (•)',
    symChiral: 'Chiral (*)',

    statusShortcutRight: 'Right-click: Eraser↔Bond · Shift+Drag: Toggle select · Ctrl+C/V',
    rotateHandleTooltip: 'Drag to rotate selection (Shift: 15° snap)',
    curveHandleTooltip: 'Drag to adjust arrow curvature',
    emptyHintTitle: 'Click or drag on the canvas to draw a structure',
    emptyHintSub: 'Click-drag bonds/rings to rotate · Right-click: Eraser↔Single Bond · Drag-erase supported',
    inlineTextHint: 'Enter: new line · Esc / click outside: done',
    rsShowBtn: 'R/S',
    rsShowingBtn: 'R/S',
    stereoCenterLabel: 'Stereo',
    editorAtomFormulaTitle: 'Enter Chemical Formula / Group',
    editorArrowTitle: 'Edit Reaction Conditions (Above / Below)',
    editorTextTitle: 'Add Text Note',
    editorEditTextTitle: 'Edit Text Note',
    editorAtomPlaceholder: 'e.g. OMe, NH2, COOH, Cl, Et, Ph',
    editorArrowAbovePlaceholder: 'Above arrow (e.g. Pd/C, H₂)',
    editorArrowBelowPlaceholder: 'Below arrow (e.g. EtOH, rt, 2h)',
    editorTextPlaceholder: 'Enter text (e.g. 85% yield)',
    editorFormulaError: 'Unrecognized formula (e.g. OMe, NH2, COOH, Cl, Et, Ph)',
    editorAddAsNote: 'Add as Note',
    cancel: 'Cancel',
    apply: 'Apply',
    deleteText: 'Delete',

    toolHints: {
      select: 'Box Select: drag inside box to move · Shift+click/drag to add or deselect overlapping items · Color in topbar',
      lasso: 'Freehand Lasso: draw region to select · Shift+drag to add or toggle off overlapping items',
      erase: 'Eraser: click or drag continuously across atoms, bonds, or labels to erase (Right-click: Single Bond)',
      'bond-single': 'Single Bond: click to sprout at 120° (180° on alkynes), right-click for Eraser',
      'bond-double': 'Double Bond: creates continuous or symmetric carbonyl double bonds',
      'bond-triple': 'Triple Bond: extends linearly at 180° from single bonds, straightens terminal alkynes',
      'bond-wedge': 'Wedge Stereo Bond: front stereobond (click again to flip, auto-computes R/S)',
      'bond-dash': 'Dash Stereo Bond: back stereobond (click again to flip, auto-computes R/S)',
      chain: 'Carbon Chain: drag to draw a zig-zag alkyl chain of any length',
      atom: 'Atom Tool: click or hover+key to replace (press C again on skeletal C to toggle explicit C/CH₃)',
      group: 'Functional Group: click an atom to substitute (auto-adjusts H counts like NH₂→NH)',
      ring: 'Ring / Scaffold: click & drag to rotate around junction (Shift: free angle)',
      'charge-plus': 'Positive Charge (+): click atom to increment formal charge by +1',
      'charge-minus': 'Negative Charge (−): click atom to decrement formal charge by −1',
      'charge-circle-plus': 'Circled Charge (⊕): click atom to add/increment circled positive charge',
      'charge-circle-minus': 'Circled Charge (⊖): click atom to add/decrement circled negative charge',
      radical: 'Radical (•): click atom to toggle unpaired radical electron (auto-adjusts implicit H)',
      'chiral-mark': 'Chiral Center Mark (*): click any atom to manually toggle an asterisk (*)',
      arrow: 'Reaction Arrow (→): drag to place · drag curved midpoint handle to bend · double-click to edit conditions',
      plus: 'Reaction Plus (+): click to place a + symbol between reactants/products',
      text: 'Text / Formula: click existing text to edit · click atom to enter formula (e.g. OMe) · click empty space for note',
    },

    propsTitle: 'Properties',
    propsMultiTitle: (n) => `Properties (${n} Molecules)`,
    propsShowDetails: 'Show details',
    propsHideDetails: 'Hide details',
    molCardTitle: (idx) => `Molecule #${idx}`,
    molCardSelectTitle: 'Click to select this molecule on canvas',
    ro5Pass: 'Ro5: Pass',
    ro5Violations: (n) => `Ro5: ${n} Fail`,
    ro5TooltipViolations: (n) => `Lipinski Ro5 Violations (${n})`,
    ro5TooltipAllPass: 'Passes all Lipinski Rule of 5 criteria',
    ro5Exceeds: (limit) => `(limit ${limit})`,
    ro5ClickHint: 'Click to expand Pass/Fail breakdown',
    ro5DetailTitle: 'Lipinski Rule of 5 Breakdown',
    ro5LabelMw: 'Molecular Weight (MW)',
    ro5LabelClogp: 'Lipophilicity (cLogP)',
    ro5LabelHbd: 'H-Bond Donors (HBD)',
    ro5LabelHba: 'H-Bond Acceptors (HBA)',
    mwLabel: 'Mol. Weight (MW)',
    exactMassLabel: 'Exact Mass',
    chiralCenterCount: (n) => `${n} Chiral Center${n === 1 ? '' : 's'}`,
    chiralShowBtn: '*',
    chiralShowingBtn: '*',
    chiralToggleTooltip: 'Toggle asterisk (*) beside every chiral center on the canvas',
    statHeavy: 'Heavy',
    statBonds: 'Bonds',
    statRings: 'Rings',
    copyShort: 'Copy',
    copiedShort: 'Copied',
    iupacSearchCas: 'Find CAS',
    iupacSearching: 'Searching...',
    iupacGenerating: 'Generating IUPAC name...',
    iupacLocalTag: 'Local est.',
    iupacCannotGenerate: 'Unable to generate IUPAC name.',
    iupacEmptyPlaceholder: 'Draw a structure to auto-generate its IUPAC name.',
    casNoMatch: 'No matching CAS Registry Number found.',
    casResultLabel: 'CAS Number (PubChem)',
    casCopyTitle: 'Copy CAS Number',
    casPubchemTitle: 'Open on PubChem',
    valenceWarningTitle: (n) => `Valence Warning${n === 1 ? '' : 's'} (${n})`,
    stereoChipTitle: 'IUPAC CIP Chiral Centers / E·Z Double Bonds',

    importModalTitle: 'Import Structure',
    importPreviewTitle: 'Structure Preview',
    importConfirmPrompt: 'Add this structure to the canvas?',
    yesBtn: 'Yes',
    noBtn: 'No',
    importTabPubchem: 'Name / CAS',
    importTabSmiles: 'SMILES',
    importTabMol: 'MOL / SDF',
    importTabFile: 'Upload File',
    importPubchemLabel: 'Compound Name or CAS Number (Live PubChem Lookup)',
    importPubchemPlaceholder: 'e.g. Oseltamivir, Indinavir, Penicillin G, 50-78-2',
    importPopular: 'Popular:',
    importSearching: 'Searching PubChem...',
    importSearchAndLoad: 'Search & Load',
    importSmilesLabel: 'SMILES String (Auto 2D layout with stereochemistry)',
    importSmilesPlaceholder: 'e.g. CC(=O)Oc1ccccc1C(=O)O',
    importQuickTest: 'Quick test:',
    importLoadBtn: 'Load',
    importMolLabel: 'MDL MOLfile (V2000/V3000) or SDF Text',
    importMolPlaceholder: 'Paste MOLfile or SDF block here...',
    importFileTitle: 'Select file (.mol, .sdf, .smi, .json)',
    importFileDesc: 'Import structures exported from ChemDraw, RDKit, or DockStudio.',
    exportModalTitle: 'Export Structure',
    exportCopyText: 'Copy Text',
    exportCopiedClipboard: 'Copied!',
    exportDownloadExt: (ext) => `Download .${ext}`,
    exportSendHost: 'Send to DockStudio',
    exportImageTitle: 'Export Image (includes annotations & stereo)',
    exportTransparentBg: 'Transparent background',
    exportSvgBtn: 'SVG Vector',
    exportPngBtn: 'High-Res PNG (3x)',

    toastLoaded: (name) => `Loaded ${name}`,
    toastAdded: (name) => `Added structure (${name})`,
    toastLoadedMol: 'Imported MOL/SDF structure',
    toastLoadedJson: 'Imported ChemSketch JSON',
    toastSentHost: 'Sent structure to DockStudio / Host App.',
    toastShareCopied: 'Shareable link copied to clipboard!',
    toastShareFailed: 'Failed to copy link.',
    toastPngCopied: 'Copied transparent PNG image (Ctrl+V in PowerPoint)',
    toastPngFailed: 'Image copy failed. Check browser clipboard permissions.',
    toastPngUnsupported: 'PNG clipboard copy is not supported in this browser.',
    toastMolCopied: (count) => `Copied ${count} atoms (ChemDraw & internal paste · Ctrl+Shift+C for PPT image)`,
    toastSmilesCopied: 'Copied Isomeric SMILES.',
    toastPastedInternal: 'Pasted structure.',
    toastPastedCdxml: 'Pasted ChemDraw (CDXML) structure.',
    toastPastedMol: 'Pasted external structure (MOL).',
    toastPastedSmiles: 'Pasted external structure (SMILES).',
    toastPastedCdxHint:
      'Browser cannot read binary ChemDraw CDX directly. Use [Copy As → SMILES / MOL Text] in ChemDraw.',
    toastCleaned: 'Cleaned 2D layout.',
    toastCleanFailed: 'Clean 2D failed. Please check the structure.',
    toastExpandedGroups: 'Expanded all functional group abbreviations.',
    toastColorApplied: 'Updated color of selection.',
    toastColorReset: 'Reset selection to default colors.',
  },
};
