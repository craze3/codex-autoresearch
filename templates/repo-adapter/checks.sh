#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-run}"
DELEGATE_CHECKS="__CHECKS_DELEGATE__"

if [[ "$MODE" == "preflight" ]]; then
  if [[ -n "$DELEGATE_CHECKS" && -f "$ROOT/$DELEGATE_CHECKS" ]]; then
    bash "$ROOT/$DELEGATE_CHECKS" preflight
    exit $?
  fi

  echo "checks.sh has not been customized for this repo yet." >&2
  echo "Use \$autoresearch repair-evaluator to define quick regression checks." >&2
  exit 1
fi

if [[ -n "$DELEGATE_CHECKS" && -f "$ROOT/$DELEGATE_CHECKS" ]]; then
  exec bash "$ROOT/$DELEGATE_CHECKS" "$MODE"
fi

echo "No check delegate configured. Use \$autoresearch repair-evaluator." >&2
exit 1
