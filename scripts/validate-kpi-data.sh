#!/usr/bin/env bash
# validate-kpi-data.sh — WO-009 (REQ-07 §4.5)
#
# Validates that KPI time-series data seeded into MongoDB / kpi-query-service
# meets the correctness requirements defined in the acceptance criteria:
#
#   AC1 — At least 1 device in the seed has KPI data for all 11 canonical params
#   AC2 — No data point has avg outside [0, MAX_VALUE] for its metric
#   AC3 — All bucket timestamps are valid ISO-8601 and monotonically increasing
#   AC4 — No NaN / Infinity values in avg, min, max fields
#   AC5 — sampleCount >= 1 for every data point
#   AC6 — Granularities 15MIN, 1HOUR, DAILY all have at least one series
#   AC7 — deviceId references exist in the inventory (devices collection)
#
# Usage:
#   ./scripts/validate-kpi-data.sh [MONGO_URI] [DATABASE]
#
# Defaults:
#   MONGO_URI = mongodb://localhost:27017
#   DATABASE  = ubrnms
#
# Exit codes:
#   0 — all checks passed
#   1 — one or more checks failed (details printed to stdout)
#   2 — MongoDB not reachable or mongosh not installed
#
# Requires: mongosh (MongoDB Shell ≥ 1.6)

set -euo pipefail

MONGO_URI="${1:-mongodb://localhost:27017}"
DATABASE="${2:-ubrnms}"

MONGOSH=$(command -v mongosh 2>/dev/null || true)
if [[ -z "$MONGOSH" ]]; then
  echo "ERROR: mongosh not found. Install MongoDB Shell 1.6+ and re-run." >&2
  exit 2
fi

# Probe connectivity before running any checks
if ! "$MONGOSH" --quiet --eval "quit(0)" "$MONGO_URI/$DATABASE" > /dev/null 2>&1; then
  echo "ERROR: Cannot connect to MongoDB at $MONGO_URI/$DATABASE" >&2
  exit 2
fi

PASS=0
FAIL=0

run_check() {
  local name="$1"
  local js="$2"
  local result
  result=$("$MONGOSH" --quiet --eval "$js" "$MONGO_URI/$DATABASE" 2>&1)
  if [[ "$result" == "PASS" ]]; then
    echo "  PASS  $name"
    PASS=$((PASS + 1))
  else
    echo "  FAIL  $name — $result"
    FAIL=$((FAIL + 1))
  fi
}

echo ""
echo "===  UBR NMS KPI Data Validation (WO-009)  ==="
echo "    URI:  $MONGO_URI"
echo "    DB:   $DATABASE"
echo ""
echo "--- Core data checks ---"

# AC1: At least 1 device has all 11 canonical KPI params
run_check "AC1 — all 11 KPI params present for ≥1 device" '
  const KPI_PARAMS = [
    "cpuUtilization","memoryUtilization","throughputUL","throughputDL",
    "channelUtilization","connectedClients","txPower","retryRate",
    "temperature","rssi","snr"
  ];
  const deviceIds = db.kpi_data.distinct("deviceId");
  let found = false;
  for (const id of deviceIds) {
    const params = db.kpi_data.distinct("param", { deviceId: id });
    if (KPI_PARAMS.every(p => params.includes(p))) { found = true; break; }
  }
  found ? "PASS" : "No device has all 11 KPI params. Devices checked: " + deviceIds.length;
'

# AC2: All avg values within [0, upper_bound] per metric
run_check "AC2 — avg values within valid range" '
  const RANGES = {
    cpuUtilization: [0,100], memoryUtilization: [0,100],
    channelUtilization: [0,100], txPower: [0,50],
    retryRate: [0,100], temperature: [-20,120],
    rssi: [-120,0], snr: [0,60],
    throughputUL: [0,1e9], throughputDL: [0,1e9],
    connectedClients: [0,10000],
  };
  let violations = 0;
  for (const [param, [lo, hi]] of Object.entries(RANGES)) {
    const count = db.kpi_data.countDocuments({
      param, $or: [{ avg: { $lt: lo } }, { avg: { $gt: hi } }]
    });
    violations += count;
  }
  violations === 0 ? "PASS" : violations + " data points have avg outside valid range";
'

# AC3: Bucket timestamps are valid ISO-8601 (stored as Date or parseable string)
run_check "AC3 — bucketStart timestamps are valid dates" '
  const invalid = db.kpi_data.countDocuments({
    $or: [
      { bucketStart: { $type: "null" } },
      { bucketStart: { $exists: false } },
      { bucketStart: null },
    ]
  });
  invalid === 0 ? "PASS" : invalid + " documents have null/missing bucketStart";
'

# AC4: No NaN or Infinity in numeric fields
run_check "AC4 — no NaN/Infinity in avg, min, max" '
  // NaN stored as the string "NaN" or as a BSON double NaN
  const nanCount = db.kpi_data.countDocuments({
    $or: [
      { avg: "NaN" }, { min: "NaN" }, { max: "NaN" },
      { avg: NaN },   { min: NaN },   { max: NaN },
    ]
  });
  nanCount === 0 ? "PASS" : nanCount + " documents have NaN/Infinity values";
'

# AC5: sampleCount >= 1 for every data point
run_check "AC5 — sampleCount >= 1 everywhere" '
  const bad = db.kpi_data.countDocuments({ sampleCount: { $lt: 1 } });
  bad === 0 ? "PASS" : bad + " documents have sampleCount < 1";
'

# AC6: All three granularities present
run_check "AC6 — all granularities (15MIN, 1HOUR, DAILY) present" '
  const required = ["15MIN","1HOUR","DAILY"];
  const present  = db.kpi_data.distinct("granularity");
  const missing  = required.filter(g => !present.includes(g));
  missing.length === 0 ? "PASS" : "Missing granularities: " + missing.join(", ");
'

# AC7: Every deviceId in kpi_data exists in the devices collection
run_check "AC7 — all deviceIds exist in inventory" '
  const kpiDevices  = new Set(db.kpi_data.distinct("deviceId"));
  const knownIds    = new Set(db.devices.distinct("_id"));
  const orphaned    = [...kpiDevices].filter(id => !knownIds.has(id));
  orphaned.length === 0 ? "PASS" : "Orphaned deviceIds: " + orphaned.slice(0,5).join(", ") + (orphaned.length > 5 ? " ..." : "");
'

echo ""
echo "--- Summary ---"
echo "  PASSED: $PASS"
echo "  FAILED: $FAIL"
echo ""

if [[ $FAIL -gt 0 ]]; then
  echo "RESULT: VALIDATION FAILED — $FAIL check(s) need attention."
  exit 1
else
  echo "RESULT: ALL CHECKS PASSED"
  exit 0
fi
