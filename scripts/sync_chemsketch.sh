#!/usr/bin/env bash
# Sync the latest MolPly production build from GitHub into src/molply_adme/sketcher_dist/
set -euo pipefail

REPO_URL="${MOLPLY_REPO:-https://github.com/sbtimlee-git/chemsketch.git}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="${SCRIPT_DIR}/../src/molply_adme/sketcher_dist"
TMP_DIR="$(mktemp -d)"

trap 'rm -rf "${TMP_DIR}"' EXIT

echo "[1/3] Cloning ${REPO_URL}..."
git clone --depth 1 "${REPO_URL}" "${TMP_DIR}/molply"

echo "[2/3] Building MolPly production bundle..."
(cd "${TMP_DIR}/molply" && npm ci && npm run build)

echo "[3/3] Copying dist/ -> ${TARGET_DIR}..."
rm -rf "${TARGET_DIR}"
mkdir -p "${TARGET_DIR}"
cp -r "${TMP_DIR}/molply/dist/"* "${TARGET_DIR}/"
find "${TARGET_DIR}" -name "*.map" -delete

echo "Done! MolPly bundle updated in ${TARGET_DIR}"
