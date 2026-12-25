# GutenPress

Export Obsidian notes with [pandoc](https://pandoc.org): PDF, Word, ODT, HTML, LaTeX or Markdown.
GutenPress is built for people who do not want a black box between their manuscript and the
final file. Before every run, a dialog shows **every parameter, where it comes from, and the
exact pandoc command** that will be executed.

## Features

- **Transparent export dialog.** Every option is visible and editable for this run, labelled
  with its origin: *Default* (plugin settings), *YAML* (pandoc's own fields in the note, such
  as `bibliography:`), or *Note* (GutenPress values stored in the note).
- **Live command preview.** The pandoc command updates as you change options. *Copy command*
  puts it on the clipboard, including `cd` into the note's folder, so any export can be
  reproduced in a terminal or a script.
- **Editable command.** The command field is a text box. Edit it by hand, or paste a whole
  pandoc command line (also the copied `cd … && pandoc …` form) or just options such as
  `--toc -V lang=de -o out.pdf`; pandoc and the note are then added and shown. Once edited,
  the fields above no longer apply until *Reset to fields*. Only pandoc is run: pipes,
  redirects and other programs are refused. *Save to note* stores the edited line as
  `gutenpress.command`.
- **Checks before the run.** Missing bibliography or CSL file, no PDF engine, unresolved
  embeds, missing pandoc-crossref: all reported in the dialog instead of as a pandoc error.
- **Overwrite warning.** If the output file exists, the button says *Overwrite and export*.
- **Live log and cancel.** pandoc's output streams into the dialog while it runs. Cancelling
  also stops the PDF engine.
- **Consent for foreign notes.** If a note's `gutenpress` key sets something that can start
  programs or load code (filters, path to pandoc, a stored command …), the dialog lists it and
  exports only after you allow it, once per value and folder.
- **Per-note settings.** *Save to note* stores the differences from your defaults in the
  frontmatter key `gutenpress`, so a manuscript exports the same way every time:

  ```yaml
  gutenpress:
    format: docx
    output: ../exports/paper.docx
    csl: /path/to/journal-style.csl
    extraArgs: --number-sections
  ```

- **Citations.** `--citeproc` with your bibliography (one or several files) and CSL style. The reference section
  title in the settings is only a default: `reference-section-title` in the note's YAML wins.
- **Switches for common options**: contents, numbering, language, page and type settings,
  LaTeX packages, Word style template, single-file HTML, template and defaults file. Only
  options that fit the output format are shown, and nothing is passed unless you set it.
  Values from the note's YAML are not overridden unless you change them.
- **pandoc-crossref** for `@fig:`, `@tbl:` and `@sec:` references.

## Obsidian syntax

pandoc understands only part of Obsidian's Markdown. GutenPress translates the rest with a
Lua filter that is written to the plugin folder as a readable file, `obsidian-syntax.lua`
(command *Open Obsidian syntax filter (Lua)*). You can read it, change it, or switch single
rules off; GutenPress never overwrites your edits. A copy you have not edited is updated
automatically with new versions; to get the current filter after editing, delete the file and
reload the plugin. Each run reports in the log what the filter
changed.

| Obsidian | becomes |
|---|---|
| `%%comment%%`, also across paragraphs, in formatted text and footnotes | removed **before** citeproc runs, so citations inside comments do not end up in the bibliography |
| `[[Note\|Alias]]` | the display text |
| `![[image.png\|300]]`, `![[image.png\|Caption]]` | an image with width or caption; the path is resolved with Obsidian's own link resolution, wherever the image lives in the vault |
| `![](image.png)` | the path is resolved the same way |
| `![[Other note]]`, embedded PDFs | **not** transcluded; replaced by a visible placeholder |
| `> [!note] Title` callouts | a block quote with a bold title |
| `^block-id` | removed |
| highlights | pandoc's `mark` extension |

Switch the filter off in the dialog to export plain pandoc Markdown.

## Requirements

- Obsidian desktop (macOS, Windows, Linux). The plugin does not work on mobile.
- [pandoc](https://pandoc.org/installing.html) 3.1.7 or later (tested with 3.1.7, 3.6.4 and 3.11).
- For PDF: a PDF engine such as [tectonic](https://tectonic-typesetting.github.io), TeX Live,
  MacTeX or MiKTeX.
- Optional: [pandoc-crossref](https://github.com/lierdakil/pandoc-crossref).

GutenPress looks for these programs in your `PATH` and in the usual install locations
(Homebrew, `/Library/TeX/texbin`, `~/.local/bin`, `%LOCALAPPDATA%\Pandoc`, MiKTeX, TinyTeX).
You can also set explicit paths in the settings.

## Usage

1. Open a note and run **GutenPress: Export current note…** from the command palette, or
   right-click a note and choose **Export with GutenPress…**.
2. Check the values and the command, then click **Export** (or press `Cmd/Ctrl+Enter`).

## Disclosures

- **Runs external programs.** GutenPress starts pandoc and, through pandoc, the PDF engine,
  pandoc-crossref and any filters you configure. It ships no binaries. Programs are started
  directly, without a shell.
- **Files outside the vault.** It reads the bibliography, CSL and filter files you configure
  and writes the exported file to the output path you choose, which may be outside the vault.
- **Files inside the vault.** It writes helper files to its own plugin folder
  (`obsidian-syntax.lua`, `latex-header.lua`, `latex-alt-compat.*`, `run/metadata.yaml`, `.gitignore`). It changes a
  note only when you click *Save to note*, and then only the `gutenpress` frontmatter key.
- **Network.** The plugin itself makes no network requests and collects no telemetry.
  External tools may: tectonic downloads LaTeX packages on first use, and pandoc fetches
  remote images or CSL styles if your document references URLs.

## Development

```bash
npm install
npm run lint        # eslint with eslint-plugin-obsidianmd
npm test            # unit tests plus end-to-end runs with real pandoc (Node 23+)
npm run build       # type check and bundle to dist/main.js
./scripts/install.sh [vault]   # build and copy into <vault>/.obsidian/plugins/gutenpress
```

Release: `npm version <x.y.z>` updates `manifest.json` and `versions.json`; push the tag
(no `v` prefix) and the GitHub workflow builds, tests and drafts a release with `main.js`,
`manifest.json` and `styles.css`.

| File | Purpose |
|---|---|
| `src/pipeline.ts` | Pure logic that builds the pandoc arguments; no Obsidian dependency |
| `src/modal.ts` | Export dialog |
| `src/fields.ts` | The option switches shared by dialog and settings |
| `src/runner.ts` | Starts pandoc without a shell, streams its output, cancels it |
| `src/log.ts` | Draws the live log |
| `src/settings.ts` | Settings tab |
| `src/i18n.ts` | English and German strings |
| `assets/obsidian-syntax.lua` | Lua filter for Obsidian syntax |

Processing order (pandoc applies filters in command-line order): defaults file → Obsidian
syntax filter → LaTeX header lines and alt compatibility → pandoc-crossref → your filters →
citeproc → filters after citeproc → switches → metadata file → additional arguments.

## License

[MIT](LICENSE)
