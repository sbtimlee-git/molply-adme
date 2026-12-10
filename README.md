# ADME Studio

웹 기반 **분자 ADME(+Tox) 예측 및 의약화학 구조 변형(Lead Optimization) 추천 워크벤치**입니다.  
[`ChemSketch`](https://github.com/sbtimlee-git/chemsketch) 2D 구조 에디터를 내장해 바로 그려서 분석할 수 있으며, 단독(Standalone)으로 가볍게 실행한 뒤 필요 시 [`DockStudio`](https://github.com/sbtimlee-git/dockstudio)를 플러그인으로 연결해 타깃 결합력(Vina ΔG) 동시 최적화까지 확장할 수 있도록 설계되었습니다.

## 주요 기능

- **ChemSketch 2D 임베드 입력**: `sbtimlee-git/chemsketch`의 Streamlit Custom Component 브릿지를 통해 그린 구조(`SMILES`, `MOLfile`, `SDF`)를 즉시 수신하고, 추천 변형 후보를 클릭 한 번으로 다시 ChemSketch 캔버스에 불러와 2차·3차 수정 가능
- **생리적 pH 7.4 이온화 & RDKit 물리화학 프로파일**: Dimorphite-DL 기반 Microstates, MW, cLogP, LogD7.4 추정, TPSA, HBD/HBA, QED, Ertl SA Score, Fsp3, Lipinski Ro5, Veber, Pfizer CNS MPO, PAINS/Brenk 구조 경고
- **듀얼 ADME(+Tox) 예측 엔진**:
  - **RDKit Empirical QSAR (기본 내장)**: 설치 즉시 동작하는 초고속 베이스라인 (Delaney ESOL LogS, BOILED-Egg HIA/BBB, CYP3A4/2D6/2C9, hERG, AMES, DILI, 대사 취약 부위 탐지)
  - **ADMET-AI (옵션 `--extra ai`)**: Chemprop-RDKit 기반 41+ TDC ADMET 딥러닝 모델 자동 연동
- **자동 병목 진단 & 2D 취약 부위 하이라이트**: 목표 프로파일(Oral / CNS / High Solubility) 대비 문제 지표를 자동 플래깅하고 PAINS·hERG·대사 취약 원자를 2D 구조 위에 색상 표시
- **의약화학 구조 변형 추천 & MPO 랭킹**:
  - 40종 의약화학 SMARTS 변환 룰 (헤테로아릴 N-스캔, 대사 차단 불소화/CF3, 염기성 아민 pKa 완화, 카복실산 바이오아이소스터, 독성작용기 제거 등)
  - 핵심 골격 고정(**Scaffold Lock**) 지원
  - 변형 후보 배치 재예측 → 종합 MPO 점수(0–100) 랭킹 + MCS 기반 **2D 구조 Diff 하이라이트** + `DockStudio` 호환 SDF 내보내기
- **Optional `DockStudio` 플러그인 어댑터**: 추후 `uv sync --extra dockstudio` 한 줄로 AutoDock Vina 배치 도킹 및 `find_binding_contacts` 기반 결합 원자 자동 보호(Auto-Lock) 활성화 가능

## 빠른 시작 (`uv`)

```bash
# 1. 기본 단독 설치 (빠른 실행)
uv sync --extra dev

# 2. (선택) ADMET-AI 딥러닝 엔진 추가 설치
uv sync --extra ai

# 3. (선택) 추후 DockStudio 결합력 동시 최적화 플러그인 연결
uv sync --extra dockstudio

# 4. 웹 앱 실행
uv run streamlit run src/adme_studio/app.py
```

## 테스트 및 ChemSketch 최신화

```bash
# 단위 테스트 실행
uv run pytest

# GitHub의 최신 chemsketch 빌드 동기화
./scripts/sync_chemsketch.sh
```
