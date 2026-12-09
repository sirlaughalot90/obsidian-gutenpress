# Changelog

## 1.1.0

- The command field in the export dialog is editable. Change the command by hand, or paste a full pandoc command line or just options; *Reset to fields* returns to the generated command. *Save to note* stores a hand-edited command as `gutenpress.command`. Only pandoc is run; shell syntax and other programs are reported as problems.

## 1.0.1

- Release files come with GitHub build-provenance attestations, so their origin can be verified.
- Code cleanups from the Obsidian community review: Electron is imported instead of required, and dropdown options are filled without callbacks.

## 1.0.0

First public release.

- Export dialog that shows every pandoc parameter with its origin (plugin default, the note's pandoc YAML, or the note's `gutenpress` frontmatter), the exact command, warnings before the run, an overwrite warning, a live log and a cancel button.
- "Save to note" stores per-note settings in the frontmatter; "Copy command" reproduces any export in a terminal.
- Editable Lua filter for Obsidian syntax: comments, wikilinks, image embeds with size and caption, callouts, block IDs.
- Finds pandoc, pandoc-crossref and PDF engines on macOS, Windows and Linux.
- English and German interface.
