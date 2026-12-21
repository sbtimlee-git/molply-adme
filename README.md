# MolPly-ADME

- **라이브 웹 앱 (GitHub Pages — 설치 없이 브라우저에서 즉시 실행)**: https://sbtimlee-git.github.io/molply-adme/
- **GitHub 저장소**: https://github.com/sbtimlee-git/molply-adme
- **발표 자료 (PowerPoint 다운로드)**: [docs/MolPly_ADME_Presentation.pptx](docs/MolPly_ADME_Presentation.pptx)

웹 기반 **분자 ADME(+Tox) 예측 및 의약화학 구조 변형(Lead Optimization) 추천 워크벤치 — MolPly-ADME**입니다.  
GitHub Pages 웹 버전은 최신 [`MolPly`](https://sbtimlee-git.github.io/molply/) 라이브 배포를 `iframe` (`postMessage` 브릿지)으로 **실시간 연동**하고 OpenChemLib OSIRIS 독성/약물유사성 예측기를 브라우저에서 직접 실행합니다. 로컬 Python 버전에서는 `ADMET-AI`(Chemprop-RDKit + DrugBank 백분위) 및 선택적 [`DockStudio`](https://github.com/sbtimlee-git/dockstudio) 플러그인(AutoDock Vina 결합력 동시 최적화)까지 확장할 수 있습니다.

## 주요 기능

- **실시간 `MolPly` 2D 에디터 양방향 연동**:
  - `MolPly` 라이브 웹 앱(`https://sbtimlee-git.github.io/molply/?embed=1`)을 실시간 임베드하여 분자 드로잉 변경 시 즉시 ADME MPO 점수가 갱신되며, 추천 변형 후보를 클릭 한 번(`✏️ MolPly로 수정`)으로 다시 캔버스에 불러와 2차·3차 최적화
  - 로컬 Python 버전에서는 `scripts/chemsketch_adme_bridge.patch` 기반 시각적 Scaffold Lock 및 캔버스 취약 부위 하이라이트도 지원
- **생리적 pH 7.4 이온화 & 물리화학 프로파일**: Dimorphite-DL Microstates(로컬) / pH 7.4 이온화 추정(웹), MW, cLogP, LogD7.4, TPSA, HBD/HBA, QED, SA Score, Fsp3, Lipinski Ro5, Veber, Pfizer CNS MPO, PAINS/Brenk 경고
- **듀얼 ADME(+Tox) 예측 엔진**:
  - **브라우저 웹 엔진 (GitHub Pages)**: OpenChemLib OSIRIS 독성(Mutagenic/Tumorigenic/Irritant/Reproductive) · Drug-Likeness · LogS + QSAR 15종 엔드포인트
  - **로컬 Python `ADMET-AI` (`--extra ai`)**: Chemprop-RDKit 딥러닝 앙상블 기반 25+ 핵심 ADMET 엔드포인트 + **FDA 승인약(DrugBank) 백분위(%)** 자동 표시
- **소분자(Ro5) & 중분자(bRo5 · PROTAC · 고리형 펩타이드 · 매크로사이클) 모달리티 분석**:
  - 소분자 기준(`Oral Ro5`, `CNS MPO`, `High LogS`)뿐 아니라 **중분자(bRo5) 전용 기준** 제공:
    - **PROTAC (bRo5)**: MW ≤ 1000, cLogP 1.0–5.5, HBD ≤ 5, TPSA ≤ 200, RotB ≤ 14, **AbbVie MPS (`|LogD7.4 - 3| + nAr + RotB ≤ 14`)**, PROTAC MPO(0–6) 및 링커 과유연성/HBD 병목 진단
    - **고리형 펩타이드 (Cyclic Peptide)**: 12원 이상 **매크로사이클 고리 크기 자동 탐지**, 노출 아마이드 NH 개수·N-메틸화 비율, 카멜레온성(IMHB) 평가, N-메틸화·뎁시펩타이드 추천
    - **매크로사이클 (Doak bRo5)**: Doak bRo5 규칙 및 모달리티 자동 감지 전환 배너
- **위치/영역 지정 맞춤형 구조 변형 탐색기 (`MoleculeRegionSelector`)**:
  - 2D 분자 구조에서 **원자 클릭**(단일 위치/Exit Vector), **더블클릭**(고리·치환기 선택), **마우스 드래그**(박스 영역 지정), **빠른 영역 버튼**(취약 부위 · 링커 자동 선택 · 고리별 선택)으로 원하는 부위를 직접 지정
  - 선택한 영역의 연결점 토폴로지(단일 원자 / 말단 치환기 1-연결점 / PROTAC·코어 링커 2-연결점 / 복합 영역)를 자동 판별해 **6대 전략군(극성·대사차단·3D/스피로/강직화·헤테로원자/N-스캔·투과도/N-Me·경량화)** 으로 **다양성 균형 추천** 및 즉시 필터링
  - `🎯 변형 영역 지정` ↔ `🔒 보호 골격 잠금` 모드 원클릭 전환
- **SMARTS + 실측 MMP 바이오아이소스터 하이브리드 구조 변형**:
  - 의약화학 SMARTS 변환 룰 + **ChEMBL 실측 통계 기반 MMP 바이오아이소스터**(BCP, 옥세탄, 피라졸, 피리다진, 티오모르폴린 설폰, 1,2,4-옥사다이아졸 등 — 쌍 수 $N$, 중앙 $\Delta\text{LogP}$/$\Delta\text{LogS}$ 근거 배지 제공)
  - 커스텀 `mmpdb` SQLite 파일 쿼리 훅(`query_external_mmpdb`) 내장
  - 배치 ADME 재예측 → 종합 MPO(0–100) 랭킹 + MCS 2D Diff 하이라이트 + `DockStudio` 호환 SDF 다운로드
- **Optional `DockStudio` 플러그인 어댑터**: 추후 `uv sync --extra dockstudio` 한 줄로 AutoDock Vina 배치 도킹 및 `find_binding_contacts` 기반 결합 원자 자동 보호 활성화

## 빠른 시작 (`uv`, 로컬 Python 버전)

```bash
# 1. 기본 단독 설치 (RDKit Empirical 초고속 엔진)
uv sync --extra dev

# 2. ADMET-AI 딥러닝 엔진 포함 설치 (권장)
uv sync --extra dev --extra ai

# 3. (선택) 추후 DockStudio 결합력 동시 최적화 플러그인 연결
uv sync --extra dockstudio

# 4. 로컬 웹 앱 실행
uv run streamlit run src/molply_adme/app.py
```

## 테스트

```bash
# Python 백엔드 테스트
uv run pytest -v

# GitHub Pages 웹 앱 테스트 & 빌드
cd web && npm test && npm run build
```
