#!/bin/bash
# Local stack for tests: fresh data in $RUN/data, desk :20040 and kyc :20041 from source,
# the assistant image (kyc-assistant:latest) on :20042. Needs OPENROUTER_API_KEY and Node 24.
# Usage: RUN=/tmp/kyc-test tests/start-local.sh
set -e
: "${OPENROUTER_API_KEY:?}" "${RUN:?}"
S=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$RUN/logs"
for f in "$RUN/desk.pid" "$RUN/kyc.pid"; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; done
docker rm -f kyc-assistant-local >/dev/null 2>&1 || true
sleep 1; rm -rf "$RUN/data/desk" "$RUN/data/kyc"
export SAM_PASSWORD=pw RITA_PASSWORD=pw SERVICE_TOKEN=svc ASSISTANT_TOKEN=asst
cd "$S/kyc"
DATA_DIR=$RUN/data/kyc PORT=20041 DESK_URL=http://127.0.0.1:20040 DESK_PUBLIC_URL=http://127.0.0.1:20040 nohup node src/server.ts > "$RUN/logs/kyc.log" 2>&1 &
echo $! > "$RUN/kyc.pid"
cd "$S/desk"
DATA_DIR=$RUN/data/desk PORT=20040 ASSISTANT_URL=http://127.0.0.1:20042/eve/v1 DEMO_IMESSAGE=justice@icloud.example DEMO_EMAIL=justice@example.com \
  RESET_PHRASE=reset-test SYSTEMS='[{"name":"KYC","api":"http://127.0.0.1:20041/kyc","web":"http://127.0.0.1:20041/kyc"}]' \
  nohup node src/server.ts > "$RUN/logs/desk.log" 2>&1 &
echo $! > "$RUN/desk.pid"
docker run -d --name kyc-assistant-local --network host -e PORT=20042 -e ASSISTANT_TOKEN=asst -e DESK_URL=http://127.0.0.1:20040 \
  -e KYC_URL=http://127.0.0.1:20041/kyc -e OPENROUTER_API_KEY "${ASSISTANT_IMAGE:-kyc-assistant:latest}" >/dev/null
sleep 4; mkdir -p "$RUN/data/desk/files"; cp "$S"/demo-cards/*.png "$S"/tests/*.png "$RUN/data/desk/files/"
