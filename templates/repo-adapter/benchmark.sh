#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="$ROOT/.codex-autoresearch/state"
SUMMARY_FILE="$STATE_DIR/latest-summary.json"
MODE="${1:-run}"
DELEGATE_BENCHMARK="__BENCHMARK_DELEGATE__"
METRIC_NAME="__METRIC_NAME__"
METRIC_DIRECTION="__METRIC_DIRECTION__"

mkdir -p "$STATE_DIR"

write_failure_summary() {
  local message="$1"
  python3 - "$SUMMARY_FILE" "$METRIC_NAME" "$METRIC_DIRECTION" "$message" <<'PY'
import json
import sys
path, metric_name, metric_direction, message = sys.argv[1:5]
with open(path, "w", encoding="utf-8") as handle:
    json.dump({
        "status": "error",
        "metric": {
            "name": metric_name,
            "direction": metric_direction,
            "value": None,
        },
        "summary": message,
    }, handle, indent=2)
    handle.write("\n")
PY
}

if [[ "$MODE" == "preflight" ]]; then
  if [[ -n "$DELEGATE_BENCHMARK" && -f "$ROOT/$DELEGATE_BENCHMARK" ]]; then
    AUTORESEARCH_SUMMARY_FILE="$SUMMARY_FILE" \
    AUTORESEARCH_METRIC_NAME="$METRIC_NAME" \
    AUTORESEARCH_METRIC_DIRECTION="$METRIC_DIRECTION" \
      bash "$ROOT/$DELEGATE_BENCHMARK" preflight
    exit $?
  fi

  echo "benchmark.sh has not been customized for this repo yet." >&2
  echo "Use \$autoresearch repair-evaluator to wire the benchmark contract." >&2
  exit 1
fi

rm -f "$SUMMARY_FILE"

if [[ -n "$DELEGATE_BENCHMARK" && -f "$ROOT/$DELEGATE_BENCHMARK" ]]; then
  set +e
  AUTORESEARCH_SUMMARY_FILE="$SUMMARY_FILE" \
  AUTORESEARCH_METRIC_NAME="$METRIC_NAME" \
  AUTORESEARCH_METRIC_DIRECTION="$METRIC_DIRECTION" \
    bash "$ROOT/$DELEGATE_BENCHMARK" "$MODE"
  status=$?
  set -e

  if [[ ! -f "$SUMMARY_FILE" ]]; then
    write_failure_summary "Delegate benchmark completed without writing \$AUTORESEARCH_SUMMARY_FILE. Repair the evaluator wrapper."
  fi

  exit $status
fi

write_failure_summary "No benchmark delegate configured. Repair the evaluator before optimizing."
echo "No benchmark delegate configured. Use \$autoresearch repair-evaluator." >&2
exit 1
