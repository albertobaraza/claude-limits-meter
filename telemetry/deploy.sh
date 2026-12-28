#!/usr/bin/env bash
# Creates what the telemetry endpoint (server.js) needs and deploys it to Cloud Run, in a Google Cloud project of its
# own: the project, its billing, the service, the log exclusion and a budget alert. Safe to run again: it deploys a new
# revision and leaves what is already there. It needs the `gcloud` command, signed in (`gcloud auth login`) with an
# account that may create projects. README.md says what each step is for.
#
#   telemetry/deploy.sh <project-id> [region]
#
#   BILLING_ACCOUNT=<id>   the billing account to pay with; needed only when the signed-in account has several
#   BUDGET=<amount>        the monthly budget whose alerts are mailed, in the billing account's currency (5); 0 for none
set -euo pipefail

PROJECT="${1:?usage: telemetry/deploy.sh <project-id> [region]}"
REGION="${2:-europe-west1}"
BUDGET="${BUDGET:-5}"
SERVICE="claude-limits-meter-telemetry"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! gcloud auth print-access-token >/dev/null 2>&1; then
    echo "gcloud is not signed in, or its session expired. Run: gcloud auth login" >&2
    exit 1
fi

# A project id is taken for all of Google Cloud: when this one is somebody else's, creating it fails and says so.
if gcloud projects describe "$PROJECT" >/dev/null 2>&1; then
    echo "==> The project $PROJECT is already there"
else
    echo "==> Creating the project $PROJECT"
    gcloud projects create "$PROJECT" --name "Claude Limits Meter telemetry"
fi

# Cloud Run does not deploy to a project nobody pays for, even when it stays inside the free allowances.
ACCOUNT="$(gcloud billing projects describe "$PROJECT" --format "value(billingAccountName.basename())")"
if [ "$(gcloud billing projects describe "$PROJECT" --format "value(billingEnabled)")" = "True" ]; then
    echo "==> Billing is already on, with the account $ACCOUNT"
else
    ACCOUNT="${BILLING_ACCOUNT:-}"
    if [ -z "$ACCOUNT" ]; then
        OPEN="$(gcloud billing accounts list --filter open=true --format "value(name.basename())")"
        if [ "$(printf '%s\n' "$OPEN" | grep -c .)" != 1 ]; then
            echo "Which billing account? Run again with BILLING_ACCOUNT=<id> in front. The open ones:" >&2
            gcloud billing accounts list --filter open=true >&2
            exit 1
        fi
        ACCOUNT="$OPEN"
    fi
    echo "==> Linking the project to the billing account $ACCOUNT"
    gcloud billing projects link "$PROJECT" --billing-account "$ACCOUNT"
fi

echo "==> Enabling the services Cloud Run needs to build and run from source"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com logging.googleapis.com \
    billingbudgets.googleapis.com --project "$PROJECT"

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

# The service cannot cost much (one instance at most), and this is how to hear of it if it ever costs anything: a mail
# to the billing account's administrators at half the budget and at all of it. It stops nothing, and a failure here is
# not the deploy's: the budget can be set by hand in the console.
BUDGET_NAME="$SERVICE"
if [ "$BUDGET" = 0 ]; then
    echo "==> No budget alert asked for"
elif gcloud billing budgets list --billing-account "$ACCOUNT" --billing-project "$PROJECT" --format "value(displayName)" 2>/dev/null |
    grep -qx "$BUDGET_NAME"; then
    echo "==> The budget alert is already there"
else
    echo "==> Setting a budget alert of $BUDGET a month on the project"
    gcloud billing budgets create \
        --billing-account "$ACCOUNT" \
        --billing-project "$PROJECT" \
        --display-name "$BUDGET_NAME" \
        --budget-amount "$BUDGET" \
        --filter-projects "projects/$PROJECT" \
        --threshold-rule percent=0.5 \
        --threshold-rule percent=1.0 ||
        echo "    The budget alert could not be set. Set it by hand: https://console.cloud.google.com/billing/budgets" >&2
fi

URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format "value(status.url)")"
echo
echo "Deployed. The address for TELEMETRY_URL in src/telemetry.ts is:"
echo "  $URL/v1/event"
