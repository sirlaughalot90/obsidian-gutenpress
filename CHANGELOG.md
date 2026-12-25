# Changelog

## Unreleased

Safety

- Values in a note's `gutenpress` key that can start other programs or load code (path to pandoc, filters, defaults file, a stored command, most additional arguments) must be allowed once per note and value before the first export. Values you enter in the dialog and save yourself are allowed automatically. Existing notes with such values ask once.
- Markdown output no longer suggests the note itself as output file (now `Note-export.md`), and an output path that points to the note is refused.
- If the output file appears after the dialog last checked, the first click only shows the overwrite warning.
- *Copy command* quotes the metadata path for the shell. *Open* is only offered for document types, not for scripts.

Fixed

- Comments inside bold or italic text, quotation marks, links and footnotes ended up in the export.
- A `%%comment%%` that contained a list removed the rest of the document.
- With pandoc 3.1.7 to 3.6.2, wikilinks stayed links and image embeds were not resolved.
- Block IDs in tight lists, callouts like `[!info|wide]` and sized images in tables (`\|300`) are translated; `![](image.png)` is found anywhere in the vault.
- The copied command can be pasted back into the command field.
- Template, defaults file and CSL style may be names from pandoc's data folder (`--template eisvogel`) or URLs. `~` and quoted paths are understood.
- *Save to note* dropped changes to a bibliography or CSL file that the note's YAML sets.
- Cancelling also stops the PDF engine. Unsaved changes in the editor are written before the export.
- Changing the format of a name such as `Draft v1.2` no longer cuts off part of the name.
- Damaged settings fall back to the defaults; errors while saving or copying are shown in the dialog.

Leaner

- The dialog updates after you stop typing instead of on every key, remembers where programs are, and limits very long logs. Settings are written once after typing.
- Options and defaults are defined in one place.

## 1.2.0

- Switches for the most common pandoc options, in the dialog and as defaults in the settings: table of contents and depth, section numbers, top-level division, language, paper size, margins, font size, document class, line spacing, coloured links, extra LaTeX packages, linked citations, Word/ODT style template, single-file HTML and style sheets, resource folders, template, defaults file and verbose log. Switches that do not fit the output format are hidden.
- Values the note's YAML already sets are shown as *YAML* and not repeated on the command line.
- New field *Filters after citeproc* for filters that work on the finished bibliography.
- HTML and LaTeX output get `--standalone` when a chosen switch needs the template.
- Fixed: *LaTeX alt compatibility* replaced the `header-includes` of the note's YAML. LaTeX lines are now appended by the new helper filter `latex-header.lua`.
- Fixed: a note without frontmatter that started with a `%%comment%%` line got that line as its document title. The default input format now ends in `-pandoc_title_block`; settings that still have the old default are updated.
- Fixed: a `bibliography:` list in the note's YAML was ignored and replaced by the default bibliography. The bibliography field now takes one file per line, and a YAML list fills it.
- Fixed: on Windows, backslashes in the edited command and in *Additional arguments* were read as escape characters, which broke every path. The copied command now quotes with double quotes on Windows, and PowerShell/cmd continuation lines are understood.
- Fixed: a `%%comment%%` across several paragraphs inside a list item or a quote left its text in the export and removed the text after it.
- Helper files you have not edited are now updated automatically with new plugin versions; edited files are still left alone.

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
