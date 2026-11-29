#!/usr/bin/env bash
# Lists which Gemini models this project can call on Vertex AI (global endpoint).
# Usage (Cloud Shell): bash deploy/check-models.sh
set -uo pipefail
PROJECT="${PROJECT:-$(gcloud config get-value project 2>/dev/null)}"
TOKEN="$(gcloud auth print-access-token)"
for M in ${MODELS:-gemini-3-flash gemini-3-flash-preview gemini-2.5-flash gemini-2.5-flash-lite gemini-2.0-flash-001}; do
  CODE=$(curl -s -o /tmp/gemini-check.json -w '%{http_code}' -X POST \
    -H "Authorization: Bearer ${TOKEN}" -H 'content-type: application/json' \
    "https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/global/publishers/google/models/${M}:generateContent" \
    -d '{"contents":[{"role":"user","parts":[{"text":"Reply with the single word ok"}]}]}')
  echo "MODEL ${M} -> HTTP ${CODE} $(head -c 80 /tmp/gemini-check.json | tr -d '\n')"
done
