import { moment } from "obsidian";
import type { Problem } from "./pipeline";

/** English is the default; German is used when Obsidian runs in German. */
const en = {
  // commands & menu
  cmdExport: "Export current note…",
  cmdOpenFilter: "Open Obsidian syntax filter (Lua)",
  menuExport: "Export with GutenPress…",
  helpersFailed: "GutenPress: could not create helper files (see developer console).",
  needsLocalVault: "GutenPress needs a local vault (desktop).",

  // settings
  settingsIntro:
    "Defaults for every export. Before each run, the export dialog shows all values again, including the exact pandoc command. Notes can store their own values in the frontmatter key gutenpress, which take precedence over these defaults.",
  hPrograms: "Programs",
  hOutput: "Output",
  hProcessing: "Processing",
  hCitations: "Citations",
  hAdvanced: "Advanced",
  pandocName: "Pandoc",
  pandocDesc: "Path to the pandoc executable. Leave empty to search PATH and the usual install locations.",
  inputFormatName: "Input format",
  inputFormatDesc:
    "Passed as --from. The extensions wikilinks_title_after_pipe and mark make Obsidian links and highlights readable for pandoc.",
  formatName: "Format",
  formatDesc: "Default output format; can be switched in the dialog.",
  outputFolderName: "Output folder",
  outputFolderDesc: "Absolute path. Leave empty to write next to the note.",
  engineName: "PDF engine",
  engineDesc: "Auto tries tectonic, xelatex, lualatex and pdflatex in that order.",
  syntaxName: "Translate Obsidian syntax",
  syntaxDesc:
    "Lua filter obsidian-syntax.lua in the plugin folder: removes %% comments %%, turns wikilinks into text, resolves embeds, converts callouts. The file is readable and editable.",
  altName: "LaTeX alt compatibility",
  altDesc:
    "Only for old TeX distributions (\"Package keyval Error: alt undefined\"). Removes image alt texts. TeX Live 2025 and later do not need this.",
  crossrefName: "Pandoc-crossref",
  crossrefDesc: "For @fig:, @tbl: and @sec: references.",
  crossrefPathName: "Pandoc-crossref path",
  crossrefPathDesc: "Leave empty to search PATH.",
  citeprocName: "Process citations (--citeproc)",
  bibName: "Bibliography",
  bibDesc: "Path to a .bib/.json/.yaml file, e.g. a Better BibTeX export. A bibliography field in the note's YAML takes precedence.",
  cslName: "Citation style (CSL)",
  cslDesc: "Path to a .csl file. A csl field in the note's YAML takes precedence.",
  refTitleName: "Reference section title",
  refTitleDesc: "Default only. reference-section-title in the note's YAML takes precedence.",
  filtersName: "Filters",
  filtersDesc: "One filter per line. .lua files run as --lua-filter, everything else as --filter. Lines starting with # are ignored.",
  extraArgsName: "Additional arguments",
  extraArgsDesc: "Parsed like a shell command line, e.g. -M papersize=a4 --toc --number-sections",
  autoDetected: "Detected: {0}",
  notFound: "Not found",

  // dialog
  dialogHint:
    "Changes apply to this run only unless you store them with \"Save to note\". Origin labels: Default = plugin settings, YAML = pandoc field in the note's frontmatter, Note = gutenpress key in the frontmatter.",
  originDefault: "Default",
  originYaml: "YAML",
  originNote: "Note",
  hCommand: "Command",
  outputFileName: "Output file",
  refTitleYamlWins: "The note sets \"{0}\" in its YAML, which takes precedence.",
  embedsInfo: " Embeds: {0} resolved",
  embedsMissing: ", NOT found: {0}",
  syntaxToggle: "Translate Obsidian syntax (Lua filter)",
  openFilterTooltip: "Open filter in default editor",
  altToggle: "LaTeX alt compatibility (old TeX distributions only)",
  inputFormatToggle: "Input format (--from)",
  filtersInline: " · one filter per line, .lua → --lua-filter",
  commandEditHint: "Editable: change the command by hand or paste a whole pandoc command line or just options (e.g. --toc -V lang=de -o out.pdf).",
  commandManual: "Edited by hand – the fields above no longer apply until you reset.",
  commandAdded: "Added for the run: {0}",
  commandReset: "Reset to fields",
  savedCommand: "command (hand-edited)",
  copyCommand: "Copy command",
  commandCopied: "Pandoc command copied (including cd into the note's folder).",
  saveToNote: "Save to note",
  cancelRun: "Cancel run",
  export: "Export",
  overwriteExport: "Overwrite and export",
  overwriteWarning: "Warning: {0} already exists and will be overwritten.",
  savedNone: "No differences from the defaults – removed gutenpress from the frontmatter.",
  savedKeys: "Saved to note: {0}",
  outputDirMissing: "Error: output folder does not exist: {0}",
  helpersMissing: "Error: could not create helper files in the plugin folder.",
  running: "Pandoc is running…",
  runningButton: "Running…",
  cancelledAfter: "Cancelled after {0} s.",
  doneIn: "Done in {0} s: {1}",
  failedExit: "Error: pandoc exited with code {0} after {1} s. See log for details.",
  launchFailed: "Error: could not start pandoc: {0}",
  open: "Open",
  reveal: "Show in system explorer",
  noOutput: "(no output from pandoc)",

  // problems
  "problem:pandoc-missing": "Pandoc not found ({0}). See https://pandoc.org/installing.html",
  "problem:output-missing": "No output file set.",
  "problem:engine-missing": "No PDF engine found ({0}). Install e.g. tectonic, TeX Live or MiKTeX.",
  "problem:crossref-missing": "Pandoc-crossref not found.",
  "problem:file-missing": "File not found: {0}",
  "problem:manual-not-pandoc": "Only pandoc can be run, not {0}.",
  "problem:manual-unsupported": "Shell syntax not supported: {0}. Only an optional cd DIR && before pandoc is allowed.",
};

type Key = keyof typeof en;

const de: Record<Key, string> = {
  cmdExport: "Aktuelle Notiz exportieren …",
  cmdOpenFilter: "Obsidian-Syntax-Filter (Lua) öffnen",
  menuExport: "Mit GutenPress exportieren …",
  helpersFailed: "GutenPress: Hilfsdateien konnten nicht angelegt werden (siehe Entwicklerkonsole).",
  needsLocalVault: "GutenPress braucht einen lokalen Vault (Desktop).",

  settingsIntro:
    "Standardwerte für jeden Export. Vor jedem Lauf zeigt der Export-Dialog alle Werte noch einmal an, inklusive des exakten pandoc-Befehls. Notizen können eigene Werte im Frontmatter-Schlüssel gutenpress ablegen; diese haben Vorrang vor den Standards.",
  hPrograms: "Programme",
  hOutput: "Ausgabe",
  hProcessing: "Verarbeitung",
  hCitations: "Zitieren",
  hAdvanced: "Erweitert",
  pandocName: "Pandoc",
  pandocDesc: "Pfad zur pandoc-Binary. Leer lassen, um PATH und die üblichen Installationsorte zu durchsuchen.",
  inputFormatName: "Eingabeformat",
  inputFormatDesc:
    "Wird als --from übergeben. Die Erweiterungen wikilinks_title_after_pipe und mark machen Obsidian-Links und Hervorhebungen für pandoc lesbar.",
  formatName: "Format",
  formatDesc: "Standard-Zielformat; im Dialog umschaltbar.",
  outputFolderName: "Ausgabeordner",
  outputFolderDesc: "Absoluter Pfad. Leer = neben der Notiz.",
  engineName: "PDF-Engine",
  engineDesc: "Auto probiert tectonic, xelatex, lualatex und pdflatex in dieser Reihenfolge.",
  syntaxName: "Obsidian-Syntax übersetzen",
  syntaxDesc:
    "Lua-Filter obsidian-syntax.lua im Plugin-Ordner: entfernt %% Kommentare %%, macht Wikilinks zu Text, löst Einbettungen auf, wandelt Callouts um. Die Datei ist lesbar und editierbar.",
  altName: "LaTeX-Alt-Kompatibilität",
  altDesc:
    "Nur für alte TeX-Distributionen (\"Package keyval Error: alt undefined\"). Entfernt Bild-Alt-Texte. TeX Live ab 2025 braucht das nicht.",
  crossrefName: "Pandoc-crossref",
  crossrefDesc: "Für @fig:-, @tbl:- und @sec:-Verweise.",
  crossrefPathName: "Pfad zu pandoc-crossref",
  crossrefPathDesc: "Leer lassen, um PATH zu durchsuchen.",
  citeprocName: "Zitate verarbeiten (--citeproc)",
  bibName: "Bibliographie",
  bibDesc: "Pfad zu einer .bib/.json/.yaml-Datei, z. B. einem Better-BibTeX-Export. Ein bibliography-Feld im YAML der Notiz hat Vorrang.",
  cslName: "Zitierstil (CSL)",
  cslDesc: "Pfad zu einer .csl-Datei. Ein csl-Feld im YAML der Notiz hat Vorrang.",
  refTitleName: "Titel des Literaturverzeichnisses",
  refTitleDesc: "Nur Standardwert. reference-section-title im YAML der Notiz hat Vorrang.",
  filtersName: "Filter",
  filtersDesc: "Ein Filter pro Zeile. .lua-Dateien laufen als --lua-filter, alles andere als --filter. Zeilen mit # werden ignoriert.",
  extraArgsName: "Weitere Argumente",
  extraArgsDesc: "Werden wie eine Shell-Kommandozeile zerlegt, z. B. -M papersize=a4 --toc --number-sections",
  autoDetected: "Gefunden: {0}",
  notFound: "Nicht gefunden",

  dialogHint:
    "Änderungen gelten nur für diesen Lauf, solange du sie nicht mit „In Notiz speichern“ festhältst. Herkunft: Standard = Plugin-Einstellung, YAML = pandoc-Feld im Frontmatter der Notiz, Notiz = Schlüssel gutenpress im Frontmatter.",
  originDefault: "Standard",
  originYaml: "YAML",
  originNote: "Notiz",
  hCommand: "Befehl",
  outputFileName: "Ausgabedatei",
  refTitleYamlWins: "Die Notiz setzt im YAML „{0}“ – das hat Vorrang.",
  embedsInfo: " Einbettungen: {0} aufgelöst",
  embedsMissing: ", NICHT gefunden: {0}",
  syntaxToggle: "Obsidian-Syntax übersetzen (Lua-Filter)",
  openFilterTooltip: "Filter im Standard-Editor öffnen",
  altToggle: "LaTeX-Alt-Kompatibilität (nur alte TeX-Distributionen)",
  inputFormatToggle: "Eingabeformat (--from)",
  filtersInline: " · ein Filter pro Zeile, .lua → --lua-filter",
  commandEditHint: "Editierbar: Befehl von Hand ändern oder eine ganze pandoc-Kommandozeile bzw. nur Optionen hineinkopieren (z. B. --toc -V lang=de -o out.pdf).",
  commandManual: "Von Hand bearbeitet – die Felder oben wirken erst wieder nach dem Zurücksetzen.",
  commandAdded: "Für den Lauf ergänzt: {0}",
  commandReset: "Auf Felder zurücksetzen",
  savedCommand: "command (von Hand bearbeitet)",
  copyCommand: "Befehl kopieren",
  commandCopied: "Pandoc-Befehl kopiert (inkl. cd in den Notizordner).",
  saveToNote: "In Notiz speichern",
  cancelRun: "Lauf abbrechen",
  export: "Exportieren",
  overwriteExport: "Überschreiben und exportieren",
  overwriteWarning: "Achtung: {0} existiert bereits und wird überschrieben.",
  savedNone: "Keine Abweichungen von den Standards – gutenpress aus dem Frontmatter entfernt.",
  savedKeys: "In Notiz gespeichert: {0}",
  outputDirMissing: "Fehler: Ausgabeordner existiert nicht: {0}",
  helpersMissing: "Fehler: Hilfsdateien im Plugin-Ordner konnten nicht angelegt werden.",
  running: "Pandoc läuft …",
  runningButton: "Läuft …",
  cancelledAfter: "Abgebrochen nach {0} s.",
  doneIn: "Fertig in {0} s: {1}",
  failedExit: "Fehler: pandoc endete mit Exit-Code {0} nach {1} s. Details im Log.",
  launchFailed: "Fehler: pandoc konnte nicht gestartet werden: {0}",
  open: "Öffnen",
  reveal: "Im Dateimanager zeigen",
  noOutput: "(keine Ausgabe von pandoc)",

  "problem:pandoc-missing": "Pandoc nicht gefunden ({0}). Siehe https://pandoc.org/installing.html",
  "problem:output-missing": "Keine Ausgabedatei gesetzt.",
  "problem:engine-missing": "Keine PDF-Engine gefunden ({0}). Z. B. tectonic, TeX Live oder MiKTeX installieren.",
  "problem:crossref-missing": "Pandoc-crossref nicht gefunden.",
  "problem:file-missing": "Datei nicht gefunden: {0}",
  "problem:manual-not-pandoc": "Ausgeführt wird nur pandoc, nicht {0}.",
  "problem:manual-unsupported": "Shell-Syntax wird nicht unterstützt: {0}. Erlaubt ist nur ein vorangestelltes cd ORDNER &&.",
};

function dict(): Record<Key, string> {
  return moment.locale().toLowerCase().startsWith("de") ? de : en;
}

export function t(key: Key, ...args: (string | number)[]): string {
  return dict()[key].replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? ""));
}

export function problemText(p: Problem): string {
  return t(`problem:${p.code}` as Key, "detail" in p ? p.detail : "");
}
