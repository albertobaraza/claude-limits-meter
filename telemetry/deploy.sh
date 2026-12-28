#!/usr/bin/env bash
# Sets up and deploys the telemetry endpoint (server.js) on Cloud Run, all of it, with my-gcp, the owner's own tool for
# it (a private repository, wanted as a checkout beside this one, or wherever MY_GCP_PATH says). It reads deploy.env and
# .env in this folder, and the two hooks in scripts/my-gcp.d. Safe to run again: it deploys a new revision and leaves
# what is already there. README.md says what each step is for.
#
#   telemetry/deploy.sh <billing-account-id>   the first time: keeps the id in .env, then does everything below
#   telemetry/deploy.sh                        the project, its billing, its budget and its guard, its accounts, the server
#   telemetry/deploy.sh <command>              any other my-gcp command, run for this service: logs -f, help
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MY_GCP="${MY_GCP_PATH:-$HERE/../../my-gcp}/bin/my-gcp"
if [ ! -x "$MY_GCP" ]; then
    echo "my-gcp was not found at $MY_GCP: set MY_GCP_PATH to its checkout." >&2
    exit 1
fi
cd "$HERE"

# The one thing nothing here can make is the billing account, so its id is what the first run is given.
if [[ "${1:-}" =~ ^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$ ]]; then
    { grep -v '^BILLING_ACCOUNT_ID=' .env 2>/dev/null || true; echo "BILLING_ACCOUNT_ID=$1"; } >.env.new
    mv .env.new .env
    shift
fi

if [ $# -gt 0 ]; then
    exec "$MY_GCP" "$@"
fi

# Read as my-gcp reads them, and checked before anything is created: with one open billing account my-gcp would link
# that one without being told, and the budget is a limit only with the guard behind it.
set -a
# shellcheck disable=SC1091
. ./deploy.env
# shellcheck disable=SC1091
if [ -f .env ]; then . ./.env; fi
set +a
if [ -z "${BILLING_ACCOUNT_ID:-}" ]; then
    cat >&2 <<'MESSAGE'
This project needs a billing account of its own, and only the console makes one:
  https://console.cloud.google.com/billing/create
Then run this again with its id (gcloud billing accounts list shows it):
  telemetry/deploy.sh XXXXXX-XXXXXX-XXXXXX
MESSAGE
    exit 1
fi
if [ -z "${GUARD_PROJECT_ID:-}" ]; then
    echo "GUARD_PROJECT_ID is not set: the project of the budget guard goes in telemetry/.env." >&2
    exit 1
fi

"$MY_GCP" setup
"$MY_GCP" deploy

URL="$(gcloud run services describe "$SERVICE_NAME" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)')"
# Deployed is not reachable: where the service could not be made public, Cloud Run itself answers 403 to everyone.
# The server answers 400 to an event that is not one, and stores nothing of it.
STATUS="$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 20 \
    --request POST --header 'content-type: application/json' --data '{}' "$URL/v1/event" || true)"
if [ "$STATUS" != 400 ]; then
    echo "  [!!]  $URL/v1/event answered $STATUS to a test request, not the server's 400: it is not reachable yet." >&2
    echo "        403 means the service is not public: see PROJECT_FOLDER_ID in deploy.env, then run this again." >&2
    exit 1
fi
echo "  [ok]  The endpoint answers"
echo "  The address for TELEMETRY_URL in src/telemetry.ts:"
echo "    $URL/v1/event"
