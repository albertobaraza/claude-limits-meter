# shellcheck shell=bash
# The telemetry endpoint's own setup, sourced by my-gcp once the project, its billing, its budget and its APIs are
# there. Safe to run again: each step looks before it acts.

# The budget is a limit only while the guard can read it, which takes Billing Account Viewer on this project's billing
# account. `my-gcp guard` grants it, once for each account, so it is run here the first time; a budget that still
# cannot be read would look like a limit and not be one, so nothing is deployed then.
ACCOUNT="$(project_billing_account "$PROJECT_ID")"
GUARD_SA="${GUARD_NAME}@${GUARD_PROJECT_ID}.iam.gserviceaccount.com"
guard_reads_account() {
  [ -n "$(gcloud billing accounts get-iam-policy "$ACCOUNT" --flatten='bindings[].members' \
    --filter="bindings.role=roles/billing.viewer AND bindings.members='serviceAccount:${GUARD_SA}'" \
    --format='value(bindings.role)' 2>/dev/null || true)" ]
}
if ! guard_reads_account; then
  info "The budget guard cannot read the budgets of billing account ${ACCOUNT} yet: letting it (my-gcp guard, a few minutes)..."
  "${MY_GCP_HOME}/bin/my-gcp" guard
  guard_reads_account \
    || fail "The budget guard still cannot read the budgets of billing account ${ACCOUNT}, so the budget would stop nothing."
fi
ok "The budget guard can read the budgets of ${ACCOUNT}"

# An organisation may allow no grant to anyone outside it, and a service anyone can call is a grant to allUsers: the
# folder its public services live in is what lifts that one rule. my-gcp makes a project at the organisation's root,
# where the deploy would end with "Setting IAM policy failed" and the endpoint would answer 403 to everyone.
if [ -n "${PROJECT_FOLDER_ID:-}" ]; then
  if [ "$(gcloud projects describe "$PROJECT_ID" --format='value(parent.id)')" = "$PROJECT_FOLDER_ID" ]; then
    ok "The project is in folder ${PROJECT_FOLDER_ID}"
  else
    gcloud beta projects move "$PROJECT_ID" --folder "$PROJECT_FOLDER_ID" --quiet >/dev/null
    ok "The project moved to folder ${PROJECT_FOLDER_ID}"
  fi
fi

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
