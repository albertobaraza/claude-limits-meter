#!/usr/bin/env bash
# Sets up and deploys the telemetry endpoint (server.js) on Cloud Run with my-gcp, the owner's own tool for it (a
# private repository, wanted as a checkout beside this one, or wherever MY_GCP_PATH says). It reads deploy.env and .env
# in this folder, and the two hooks in scripts/my-gcp.d. Safe to run again: it deploys a new revision and leaves what is
# already there. README.md says what each step is for.
#
#   telemetry/deploy.sh              the project, its billing, its budget and its accounts, then the server
#   telemetry/deploy.sh guard        once per billing account: lets the shared budget guard act on this one
#   telemetry/deploy.sh <command>    any other my-gcp command, run for this service: logs -f, help
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MY_GCP="${MY_GCP_PATH:-$HERE/../../my-gcp}/bin/my-gcp"
if [ ! -x "$MY_GCP" ]; then
    echo "my-gcp was not found at $MY_GCP: set MY_GCP_PATH to its checkout." >&2
    exit 1
fi
cd "$HERE"

if [ $# -gt 0 ]; then
    exec "$MY_GCP" "$@"
fi

# Checked here, before anything is created: my-gcp makes a budget only when it is given one, and with one open billing
# account it would link that one without being told.
(
    set -a
    # shellcheck disable=SC1091
    . ./deploy.env
    # shellcheck disable=SC1091
    if [ -f .env ]; then . ./.env; fi
    for name in PROJECT_ID BILLING_ACCOUNT_ID GUARD_PROJECT_ID BUDGET_AMOUNT; do
        if [ -z "${!name:-}" ]; then
            echo "$name is not set: it goes in telemetry/.env (deploy.env says what each of the four is)." >&2
            exit 1
        fi
    done
)

"$MY_GCP" setup
"$MY_GCP" deploy

echo "  The address for TELEMETRY_URL in src/telemetry.ts is the one above, followed by /v1/event"
