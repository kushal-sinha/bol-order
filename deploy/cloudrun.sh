#!/usr/bin/env bash
# Deploys Bol Order to Cloud Run from source (Cloud Build builds the Dockerfile).
# Usage (Cloud Shell, inside the repo):  MODEL=gemini-2.5-flash bash deploy/cloudrun.sh
set -euo pipefail
PROJECT="${PROJECT:-$(gcloud config get-value project 2>/dev/null)}"
REGION="${REGION:-asia-south1}"          # Mumbai
SERVICE="${SERVICE:-bol-order}"
MODEL="${MODEL:-gemini-3-flash-preview}"
NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
SA="${NUMBER}-compute@developer.gserviceaccount.com"
set -x

# The service account Cloud Run uses: allowed to call Gemini on Vertex AI, and to build from source.
for ROLE in roles/aiplatform.user roles/run.builder roles/artifactregistry.writer roles/logging.logWriter roles/storage.objectViewer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${SA}" --role="$ROLE" --condition=None --quiet >/dev/null
done

# A random secret for the test payment gateway's webhook signatures (kept on the service only).
SECRET="$(openssl rand -hex 24)"

gcloud run deploy "$SERVICE" --source . --region "$REGION" --allow-unauthenticated \
  --max-instances 1 --min-instances 0 --memory 512Mi --cpu 1 --timeout 120 \
  --set-env-vars "GEMINI_MODEL=${MODEL},GEMINI_LOCATION=global,GEMINI_VERTEX=true,DATA_DIR=/tmp/bol-data,SANDBOX_WEBHOOK_SECRET=${SECRET}" \
  --quiet

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
# Payment links need the public URL.
gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars "BASE_URL=${URL}" --quiet
set +x
echo
echo "DEPLOYED: ${URL}"
curl -s "${URL}/api/health"; echo
