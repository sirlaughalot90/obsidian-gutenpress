#!/usr/bin/env bash
# Builds the plugin and copies it into a vault. Existing data.json (settings) and existing
# helper files (e.g. a customised obsidian-syntax.lua) are left untouched.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VAULT="${1:?Usage: scripts/install.sh <path-to-vault>}"
DEST="$VAULT/.obsidian/plugins/gutenpress"

npm --prefix "$ROOT" run build
mkdir -p "$DEST"
cp "$ROOT/dist/main.js" "$ROOT/manifest.json" "$ROOT/styles.css" "$DEST/"
for f in obsidian-syntax.lua latex-alt-compat.lua latex-alt-compat.tex latex-header.lua; do
  [[ -e "$DEST/$f" ]] || cp "$ROOT/assets/$f" "$DEST/$f"
done
[[ -e "$DEST/.gitignore" ]] || printf 'run/\n' > "$DEST/.gitignore"
echo "Installed to: $DEST"
echo "In Obsidian: Settings > Community plugins > enable GutenPress (or reload the plugin)."
