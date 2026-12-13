# ADME Studio

- **라이브 웹 앱 (GitHub Pages — 설치 없이 브라우저에서 즉시 실행)**: https://sbtimlee-git.github.io/adme-studio/
- **발표 자료 (PowerPoint 다운로드)**: [docs/ADME_Studio_Presentation.pptx](docs/ADME_Studio_Presentation.pptx)

웹 기반 **분자 ADME(+Tox) 예측 및 의약화학 구조 변형(Lead Optimization) 추천 워크벤치**입니다.  
GitHub Pages 웹 버전은 최신 [`MolPly`](https://sbtimlee-git.github.io/chemsketch/) 라이브 배포를 `iframe` (`postMessage` 브릿지)으로 **실시간 연동**하고 OpenChemLib OSIRIS 독성/약물유사성 예측기를 브라우저에서 직접 실행합니다. 로컬 Python 버전에서는 `ADMET-AI`(Chemprop-RDKit + DrugBank 백분위) 및 선택적 [`DockStudio`](https://github.com/sbtimlee-git/dockstudio) 플러그인(AutoDock Vina 결합력 동시 최적화)까지 확장할 수 있습니다.

## 주요 기능

- **양방향 `ChemSketch` 2D 임베드 (`ADME Studio 적용`)**:
  - `ChemSketch`에서 분자를 그려 바로 전송하고, 추천 변형 후보를 클릭 한 번으로 다시 캔버스에 불러와 2차·3차 최적화
  - **시각적 Scaffold Lock**: 캔버스에서 선택/올가미 도구로 핵심 골격 원자를 선택한 채 `ADME Studio 적용`을 누르면 해당 원자들이 변형 금지로 자동 잠금
  - **취약 부위 캔버스 하이라이트**: PAINS/Brenk(빨강), hERG 염기성 아민(보라), CYP 대사 취약 부위(주황)를 ChemSketch 캔버스 위에 직접 표시 (`scripts/chemsketch_adme_bridge.patch` 포함)
- **생리적 pH 7.4 이온화 & RDKit 물리화학 프로파일**: Dimorphite-DL Microstates, MW, cLogP, LogD7.4, TPSA, HBD/HBA, QED, Ertl SA Score, Fsp3, Lipinski Ro5, Veber, Pfizer CNS MPO, PAINS/Brenk 경고
- **듀얼 ADME(+Tox) 예측 엔진**:
  - **ADMET-AI (`--extra ai`)**: Chemprop-RDKit 딥러닝 앙상블 기반 25+ 핵심 ADMET 엔드포인트 + **FDA 승인약(DrugBank) 백분위(%)** 자동 표시
  - **RDKit Empirical QSAR (초고속 내장)**: 별도 모델 로딩 없이 즉시 실행되는 베이스라인
- **SMARTS + 실측 MMP 바이오아이소스터 하이브리드 구조 변형**:
  - 40종 의약화학 SMARTS 변환 룰 + **20종 ChEMBL 실측 통계 기반 MMP 바이오아이소스터**(BCP, 옥세탄, 피라졸, 피리다진, 티오모르폴린 설폰, 1,2,4-옥사다이아졸 등 — 쌍 수 $N$, 중앙 $\Delta\text{LogP}$/$\Delta\text{LogS}$ 근거 배지 제공)
  - 커스텀 `mmpdb` SQLite 파일 쿼리 훅(`query_external_mmpdb`) 내장
  - 배치 ADME 재예측 → 종합 MPO(0–100) 랭킹 + MCS 2D Diff 하이라이트 + `DockStudio` 호환 SDF 다운로드
- **Optional `DockStudio` 플러그인 어댑터**: 추후 `uv sync --extra dockstudio` 한 줄로 AutoDock Vina 배치 도킹 및 `find_binding_contacts` 기반 결합 원자 자동 보호 활성화

## 빠른 시작 (`uv`)

```bash
# 1. 기본 단독 설치 (RDKit Empirical 초고속 엔진)
uv sync --extra dev

# 2. ADMET-AI 딥러닝 엔진 포함 설치 (권장)
uv sync --extra dev --extra ai

# 3. (선택) 추후 DockStudio 결합력 동시 최적화 플러그인 연결
uv sync --extra dockstudio

# 4. 웹 앱 실행
uv run streamlit run src/adme_studio/app.py
```

## 테스트

```bash
uv run pytest -v
```
