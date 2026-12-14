#!/usr/bin/env bash
# Download one PostHog session recording (read-only) into $OUT/<session>/.
# Usage: tools/ux-audit/fetch_recording.sh <session_id> [project_id]
#
# Auth: in a Claude Code cloud session the network proxy injects the saved
# read-only PostHog key for us.posthog.com, so POSTHOG_PERSONAL_API_KEY may be
# unset (the placeholder below is overwritten by the proxy). Locally, export a
# READ-ONLY personal key (session_recording:read, query:read, project:read).
# Never commit a key. Output is customer data: it goes to a gitignored folder.
set -euo pipefail
SID="${1:?session id}"
PROJECT="${2:-${POSTHOG_PROJECT_ID:-381070}}"
HOST="${POSTHOG_API_HOST:-https://us.posthog.com}"
KEY="${POSTHOG_PERSONAL_API_KEY:-proxy-injected}"
OUT="${UX_AUDIT_OUT:-.ux-audit}/$SID"
mkdir -p "$OUT"
api() { curl -sf -H "Authorization: Bearer $KEY" "$HOST/api/projects/$PROJECT/$1"; }

api "session_recordings/$SID" > "$OUT/recording.json"
api "session_recordings/$SID/snapshots" > "$OUT/sources.json"
N=$(python3 -c "import json,sys;print(len(json.load(open(sys.argv[1]))['sources']))" "$OUT/sources.json")
: > "$OUT/snapshots.jsonl"
# The API returns at most 20 blobs per request.
for ((s = 0; s < N; s += 20)); do
  e=$(( s + 19 < N - 1 ? s + 19 : N - 1 ))
  api "session_recordings/$SID/snapshots?source=blob_v2&start_blob_key=$s&end_blob_key=$e" >> "$OUT/snapshots.jsonl"
  echo >> "$OUT/snapshots.jsonl"
done

# Product events for the same session (HogQL, read-only).
python3 - "$SID" > "$OUT/events_query.json" <<'PY'
import json, sys
sid = sys.argv[1].replace("'", "")
print(json.dumps({"query": {"kind": "HogQLQuery", "query":
  f"SELECT timestamp, event, properties.$current_url, properties.$viewport_width, properties.$browser, properties.$os "
  f"FROM events WHERE $session_id = '{sid}' ORDER BY timestamp LIMIT 2000"}}))
PY
curl -sf -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d @"$OUT/events_query.json" "$HOST/api/projects/$PROJECT/query/" > "$OUT/events.json"
rm -f "$OUT/events_query.json"

BYTES=$(wc -c < "$OUT/snapshots.jsonl")
EXPECTED=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get('storage','?'))" "$OUT/recording.json" 2>/dev/null || echo "?")
echo "saved $OUT (blobs=$N, snapshot bytes=$BYTES, storage=$EXPECTED)"
