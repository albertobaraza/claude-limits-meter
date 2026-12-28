# shellcheck shell=bash
# The telemetry endpoint's own deploy flags, sourced by my-gcp before `gcloud run deploy`.

# An event is read and logged in milliseconds: a request that takes ten seconds is not one.
DEPLOY_FLAGS+=(--timeout 10)
