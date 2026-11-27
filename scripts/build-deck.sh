#!/usr/bin/env bash
# Builds docs/Bol_Order_Pitch_Deck.pdf from docs/pitch-deck.html with headless Chrome.
# Usage: scripts/build-deck.sh "github.com/you/bol-order" "youtu.be/your-demo"
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="${1:-github.com/kushal-sinha/bol-order}"
VIDEO="${2:-link in the submission form}"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
sed "s#{{REPO}}#${REPO}#; s#{{VIDEO}}#${VIDEO}#" docs/pitch-deck.html > "$TMP/deck.html"
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="$PWD/docs/Bol_Order_Pitch_Deck.pdf" "file://$TMP/deck.html" 2>/dev/null
rm -rf "$TMP"
echo "Wrote docs/Bol_Order_Pitch_Deck.pdf"
