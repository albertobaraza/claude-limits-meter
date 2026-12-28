# shellcheck shell=bash
# The telemetry endpoint's own setup, sourced by my-gcp once the project, its billing, its budget and its APIs are
# there. Safe to run again: each step looks before it acts.

# The budget is a limit only while the guard can read it, which takes Billing Account Viewer on this project's billing
# account, granted by `deploy.sh guard`. Without it the budget would look like a limit and not be one, so nothing is
# deployed until it is there.
ACCOUNT="$(project_billing_account "$PROJECT_ID")"
GUARD_SA="${GUARD_NAME}@${GUARD_PROJECT_ID}.iam.gserviceaccount.com"
if [ -z "$(gcloud billing accounts get-iam-policy "$ACCOUNT" --flatten='bindings[].members' \
  --filter="bindings.role=roles/billing.viewer AND bindings.members='serviceAccount:${GUARD_SA}'" \
  --format='value(bindings.role)' 2>/dev/null || true)" ]; then
  fail "The budget guard cannot read the budgets of billing account ${ACCOUNT}, so the budget would stop nothing: run telemetry/deploy.sh guard once, then this again."
fi
ok "The budget guard can read the budgets of ${ACCOUNT}"

# Cloud Run logs every request with the caller's address. The events are the server's own lines; the request log is
# kept out of storage so that no address is ever stored.
EXCLUSION="telemetry-requests"
if gcloud logging sinks describe _Default --project "$PROJECT_ID" --format json | grep -q "\"name\": \"$EXCLUSION\""; then
  ok "The request log is already kept out of storage"
else
  gcloud logging sinks update _Default --project "$PROJECT_ID" \
    --add-exclusion="name=$EXCLUSION,filter=resource.type=\"cloud_run_revision\" AND log_id(\"run.googleapis.com/requests\")" >/dev/null
  ok "The request log, which holds callers' addresses, is kept out of storage"
fi
