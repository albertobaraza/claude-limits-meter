#!/usr/bin/env bash
# Deploys the telemetry endpoint (server.js) to Cloud Run, in a Google Cloud project of its own. Safe to run again: it
# deploys a new revision and leaves what is already set. It needs the `gcloud` command, signed in with an account that
# may manage the project. README.md says what each step is for.
#
#   telemetry/deploy.sh <project-id> [region]
set -euo pipefail

PROJECT="${1:?usage: telemetry/deploy.sh <project-id> [region]}"
REGION="${2:-europe-west1}"
SERVICE="claude-limits-meter-telemetry"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> Enabling the services Cloud Run needs to build and run from source"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com logging.googleapis.com \
    --project "$PROJECT"

# One instance at most, so that nobody who floods the address can run up a bill; no instance while nobody calls.
echo "==> Deploying $SERVICE to $REGION"
gcloud run deploy "$SERVICE" \
    --project "$PROJECT" \
    --region "$REGION" \
    --source "$HERE" \
    --allow-unauthenticated \
    --min-instances 0 \
    --max-instances 1 \
    --concurrency 80 \
    --cpu 1 \
    --memory 128Mi \
    --timeout 10

# Cloud Run logs every request with the caller's address. The events are the server's own lines; the request log is
# kept out of storage so that no address is ever stored.
EXCLUSION="telemetry-requests"
if gcloud logging sinks describe _Default --project "$PROJECT" --format json | grep -q "\"name\": \"$EXCLUSION\""; then
    echo "==> The request log is already kept out of storage"
else
    echo "==> Keeping the request log, which holds callers' addresses, out of storage"
    gcloud logging sinks update _Default \
        --project "$PROJECT" \
        --add-exclusion="name=$EXCLUSION,filter=resource.type=\"cloud_run_revision\" AND log_id(\"run.googleapis.com/requests\")"
fi

URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format "value(status.url)")"
echo
echo "Deployed. The address for TELEMETRY_URL in src/telemetry.ts is:"
echo "  $URL/v1/event"
