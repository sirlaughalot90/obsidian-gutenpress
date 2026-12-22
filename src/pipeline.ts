// Pure pipeline logic without any Obsidian dependency: turns an export configuration into
// the exact pandoc argument list. Unit-tested in test/pipeline.test.ts.

import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

export const PDF_ENGINES = ["auto", "tectonic", "xelatex", "lualatex", "pdflatex"] as const;
export type PdfEngine = (typeof PDF_ENGINES)[number];

export const OUTPUT_FORMATS = ["pdf", "docx", "odt", "html", "tex", "md"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

/** Everything that determines a run. Shown in full in the export dialog and storable
 *  per note in the frontmatter key `gutenpress`. */
export interface ExportOptions {
  pandocPath: string;
  inputFormat: string;
  outputPath: string;
  pdfEngine: PdfEngine;
  obsidianSyntax: boolean;
  latexAltCompat: boolean;
  crossRefEnabled: boolean;
  crossRefPath: string;
  citeproc: boolean;
  bibliography: string;
  csl: string;
  referenceSectionTitle: string;
  filters: string;
  filtersAfterCiteproc: string;
  extraArgs: string;
  // Switches for single pandoc flags. false / "" means "pass nothing".
  toc: boolean;
  tocDepth: string;
  numberSections: boolean;
  topLevelDivision: string;
  papersize: string;
  geometry: string;
  fontsize: string;
  documentclass: string;
  linestretch: string;
  lang: string;
  colorlinks: boolean;
  latexPackages: string;
  linkCitations: boolean;
  referenceDoc: string;
  embedResources: boolean;
  css: string;
  template: string;
  defaultsFile: string;
  resourcePath: string;
  verbose: boolean;
}

/** Option → key in the note's YAML that pandoc reads by itself. */
export const YAML_KEYS = {
  toc: "toc",
  tocDepth: "toc-depth",
  numberSections: "numbersections",
  papersize: "papersize",
  geometry: "geometry",
  fontsize: "fontsize",
  documentclass: "documentclass",
  linestretch: "linestretch",
  lang: "lang",
  colorlinks: "colorlinks",
  linkCitations: "link-citations",
} as const satisfies Partial<Record<keyof ExportOptions, string>>;

/** Values the note's YAML already sets, keyed by option. */
export type YamlValues = Partial<Record<keyof typeof YAML_KEYS, string | boolean>>;

export type TargetKind = "latex" | "office" | "html" | "other";

export function targetKind(outputPath: string): TargetKind {
  switch (path.extname(outputPath.trim()).toLowerCase()) {
    case ".pdf":
    case ".tex":
      return "latex";
    case ".docx":
    case ".odt":
      return "office";
    case ".html":
    case ".htm":
      return "html";
    default:
      return "other";
  }
}

/** Options that only work for some outputs; everything not listed works for all. */
export const APPLIES_TO: Partial<Record<keyof ExportOptions, TargetKind[]>> = {
  toc: ["latex", "office", "html"],
  tocDepth: ["latex", "office", "html"],
  topLevelDivision: ["latex", "office"],
  papersize: ["latex"],
  geometry: ["latex"],
  fontsize: ["latex"],
  documentclass: ["latex"],
  linestretch: ["latex"],
  colorlinks: ["latex"],
  latexPackages: ["latex"],
  latexAltCompat: ["latex"],
  referenceDoc: ["office"],
  embedResources: ["html"],
  css: ["html"],
};

export function applies(field: keyof ExportOptions, outputPath: string): boolean {
  return APPLIES_TO[field]?.includes(targetKind(outputPath)) ?? true;
}

/** Helper files provided by the plugin (all visible in the plugin folder). */
export interface HelperFiles {
  obsidianFilter: string;
  latexAltFilter: string;
  /** Lua filter that appends LaTeX lines to the note's header-includes. */
  headerFilter: string;
  /** YAML file with reference title and resolved embeds; null = not needed. */
  metadataFile: string | null;
}

export type Problem =
  | { code: "pandoc-missing"; detail: string }
  | { code: "output-missing" }
  | { code: "output-is-note"; detail: string }
  | { code: "engine-missing"; detail: string }
  | { code: "crossref-missing" }
  | { code: "file-missing"; detail: string }
  | { code: "manual-not-pandoc"; detail: string }
  | { code: "manual-unsupported"; detail: string };

export interface BuiltCommand {
  executable: string;
  args: string[];
  /** Blocking problems shown in the dialog. Empty list = ready to run. */
  problems: Problem[];
}

const IS_WIN = process.platform === "win32";

// ------------------------------------------------------------------ executable lookup

/** Extra search directories: apps launched from the Finder/Start menu get a minimal PATH. */
export function extraSearchDirs(platform: NodeJS.Platform = process.platform): string[] {
  const home = os.homedir();
  switch (platform) {
    case "darwin":
      return ["/opt/homebrew/bin", "/usr/local/bin", "/Library/TeX/texbin", "/usr/bin", "/bin", path.join(home, ".local/bin")];
    case "win32": {
      const local = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
      const prog = process.env.ProgramFiles ?? "C:\\Program Files";
      return [
        path.join(local, "Pandoc"),
        path.join(prog, "Pandoc"),
        path.join(local, "Programs", "MiKTeX", "miktex", "bin", "x64"),
        path.join(prog, "MiKTeX", "miktex", "bin", "x64"),
        path.join(home, "AppData", "Roaming", "TinyTeX", "bin", "windows"),
      ];
    }
    default:
      return ["/usr/local/bin", "/usr/bin", "/bin", path.join(home, ".local/bin"), path.join(home, "bin"), path.join(home, ".TinyTeX/bin/x86_64-linux")];
  }
}

/** PATH for the child process: the user's PATH plus the extra directories. */
export function childPath(): string {
  return [...(process.env.PATH ?? "").split(path.delimiter), ...extraSearchDirs()].filter(Boolean).join(path.delimiter);
}

export function isExecutable(p: string): boolean {
  if (!p) return false;
  try {
    // Directories are "executable" too, so check for a file first.
    if (!statSync(p).isFile()) return false;
    accessSync(p, IS_WIN ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Programs found so far. The dialog looks them up on every change; a hit is only re-checked. */
const found = new Map<string, string>();

/** Finds a program: explicit path first, then PATH plus the extra directories. */
export function findExecutable(name: string, custom = ""): string | null {
  const c = cleanPath(custom);
  // A relative path is refused: it would depend on the folder Obsidian was started in.
  if (/[/\\]/.test(c)) return path.isAbsolute(c) && isExecutable(c) ? c : null;
  const base = c || name;
  const known = found.get(base);
  if (known && isExecutable(known)) return known;
  const exts = IS_WIN ? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase())] : [""];
  for (const dir of new Set(childPath().split(path.delimiter))) {
    if (!path.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, base + ext);
      if (isExecutable(candidate)) {
        found.set(base, candidate);
        return candidate;
      }
    }
  }
  return null;
}

export function resolvePdfEngine(engine: PdfEngine): string | null {
  const order: Exclude<PdfEngine, "auto">[] = engine === "auto" ? ["tectonic", "xelatex", "lualatex", "pdflatex"] : [engine];
  for (const e of order) {
    const hit = findExecutable(e);
    if (hit) return hit;
  }
  return null;
}

// ------------------------------------------------------------------ paths

/** Expands a leading ~ to the home folder. There is no shell that would do it. */
export function expandHome(p: string): string {
  return /^~(?=$|[/\\])/.test(p) ? os.homedir() + p.slice(1) : p;
}

/** A path as typed or pasted: trimmed, without surrounding quotes, ~ expanded. */
export function cleanPath(raw: string): string {
  const s = raw.trim();
  return expandHome(/^(["']).+\1$/.test(s) ? s.slice(1, -1) : s);
}

export function isUrl(p: string): boolean {
  return /^(https?|file|data):/i.test(p);
}

/** Same file? Also across symlinks, upper/lower case and composed/decomposed umlauts. */
export function samePath(a: string, b: string, P: path.PlatformPath = path): boolean {
  const norm = (p: string) => {
    const n = P.resolve(p).normalize("NFC");
    return process.platform === "linux" ? n : n.toLowerCase();
  };
  if (norm(a) === norm(b)) return true;
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return false; // one of them does not exist (yet)
  }
}

// ------------------------------------------------------------------ parsing helpers

export function isPdf(outputPath: string): boolean {
  return path.extname(outputPath.trim()).toLowerCase() === ".pdf";
}

/** File list: one path per line (commas may appear in paths), # starts a comment line. */
export function parseFilters(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map(cleanPath)
    .filter((s) => s.length > 0 && !s.startsWith("#"));
}

/**
 * Shell-like splitting of the free-form arguments (single/double quotes, backslash).
 * On Windows a backslash is a path separator, not an escape: C:\Users\x stays intact.
 */
export function parseArgumentString(raw: string, windows = IS_WIN): string[] {
  const result: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let escaping = false;
  let hasToken = false;

  for (const ch of raw) {
    if (escaping) {
      current += ch;
      escaping = false;
      hasToken = true;
      continue;
    }
    if (ch === "\\" && !inSingle && !windows) {
      escaping = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      hasToken = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch) && !inSingle && !inDouble) {
      if (hasToken) {
        result.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (escaping) current += "\\";
  if (hasToken) result.push(current);
  return result;
}

/**
 * Quoting for display/copy as a shell command: POSIX single quotes, on Windows double quotes
 * (PowerShell and cmd; Windows paths cannot contain a double quote, but may contain ').
 * parseArgumentString reads both forms back.
 */
export function shellQuote(value: string, windows = IS_WIN): string {
  const safe = windows ? /^[A-Za-z0-9_@%+=:,./\\-]+$/ : /^[A-Za-z0-9_@%+=:,./-]+$/;
  if (value !== "" && safe.test(value)) return value;
  if (windows && !value.includes('"')) return '"' + value + '"';
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export function toShellCommand(cmd: { executable: string; args: string[] }, cwd?: string, windows = IS_WIN): string {
  const q = (v: string) => shellQuote(v, windows);
  const line = [cmd.executable, ...cmd.args].map(q).join(" ");
  return cwd ? `cd ${q(cwd)} && ${line}` : line;
}

function containsCrossRef(filters: string[], resolved: string): boolean {
  const name = path.basename(resolved).toLowerCase().replace(/\.exe$/, "");
  return filters.some((f) => {
    const base = path.basename(f).toLowerCase().replace(/\.exe$/, "");
    return f.toLowerCase() === resolved.toLowerCase() || base === "pandoc-crossref" || base === name;
  });
}

// ------------------------------------------------------------------ command

/**
 * Builds the pandoc arguments. The order matters because pandoc applies filters and
 * citeproc in command-line order:
 *   1. defaults file (first, so that every switch below overrides it)
 *   2. Obsidian syntax filter (comments are gone before anything else sees them)
 *   3. LaTeX header lines, LaTeX alt compatibility
 *   4. pandoc-crossref
 *   5. user filters
 *   6. citeproc, then the filters that need its result
 *   7. metadata file, then free-form arguments last (they may extend everything above)
 *
 * `cwd` is the note's folder: pandoc runs there, so relative paths are checked against it.
 * `yaml` holds what the note's YAML already says; such values are not repeated, because
 * -V and -M would override the note.
 */
export function buildCommand(
  inputPath: string,
  o: ExportOptions,
  helpers: HelperFiles,
  cwd = path.dirname(inputPath),
  yaml: YamlValues = {}
): BuiltCommand {
  const problems: Problem[] = [];
  const args: string[] = [];
  /**
   * Passes a file and reports it if it is missing. `lookup`: pandoc also searches its own
   * data folder for a bare name and adds a missing extension (--template eisvogel), so only
   * complete paths are checked.
   */
  const file = (flag: string, value: string, lookup = false) => {
    args.push(flag, value);
    if (isUrl(value) || (lookup && !(/[/\\]/.test(value) && path.extname(value)))) return;
    if (!existsSync(path.resolve(cwd, value))) problems.push({ code: "file-missing", detail: value });
  };

  const pandoc = findExecutable("pandoc", o.pandocPath);
  if (!pandoc) problems.push({ code: "pandoc-missing", detail: o.pandocPath.trim() || "pandoc" });

  const output = cleanPath(o.outputPath);
  if (!output) problems.push({ code: "output-missing" });
  else if (samePath(path.resolve(cwd, output), inputPath)) problems.push({ code: "output-is-note", detail: output });
  const kind = targetKind(output);
  const on = (k: keyof ExportOptions) => applies(k, output);
  /** Trimmed value of a text option, "" if it does not apply to this output. */
  const val = (k: keyof ExportOptions) => (on(k) ? String(o[k]).trim() : "");

  args.push(inputPath);
  if (val("defaultsFile")) file("--defaults", cleanPath(o.defaultsFile), true);
  if (o.inputFormat.trim()) args.push("--from", o.inputFormat.trim());
  if (output) args.push("--output", output);

  const pdf = isPdf(output);
  if (pdf) {
    const engine = resolvePdfEngine(o.pdfEngine);
    if (engine) args.push("--pdf-engine", engine);
    else problems.push({ code: "engine-missing", detail: o.pdfEngine });
  }

  if (o.obsidianSyntax) args.push("--lua-filter", helpers.obsidianFilter);

  if (needsHeaderFilter(o)) args.push("--lua-filter", helpers.headerFilter);
  if (pdf && o.latexAltCompat) args.push("--lua-filter", helpers.latexAltFilter);

  // One file per line; the note's YAML may list several.
  for (const bib of parseFilters(o.bibliography)) file("--bibliography", bib);
  const csl = cleanPath(o.csl);
  if (csl) file("--csl", csl, true);

  const userFilters = parseFilters(o.filters);
  const lateFilters = parseFilters(o.filtersAfterCiteproc);
  if (o.crossRefEnabled) {
    const crossRef = findExecutable("pandoc-crossref", o.crossRefPath);
    if (!crossRef) problems.push({ code: "crossref-missing" });
    else if (!containsCrossRef([...userFilters, ...lateFilters], crossRef)) args.push("--filter", crossRef);
  }
  const addFilters = (list: string[]) => {
    for (const f of list) file(path.extname(f).toLowerCase() === ".lua" ? "--lua-filter" : "--filter", f, true);
  };
  addFilters(userFilters);

  if (o.citeproc) args.push("--citeproc");
  addFilters(lateFilters);

  // ---- switches
  const set = (k: keyof YamlValues, flag: "-V" | "-M") => {
    const v = val(k);
    if (v && v !== yaml[k]) args.push(flag, `${YAML_KEYS[k]}=${v}`);
  };
  /** A switch that is off must say so only if the note's YAML switches the feature on. */
  const flag = (k: keyof YamlValues, ...whenOn: string[]) => {
    if (!on(k)) return;
    if (o[k]) args.push(...whenOn);
    else if (yaml[k] === true) args.push("-M", `${YAML_KEYS[k]}=false`);
  };

  flag("toc", "--toc");
  if (o.toc && val("tocDepth")) args.push(`--toc-depth=${val("tocDepth")}`);
  flag("numberSections", "--number-sections");
  if (val("topLevelDivision")) args.push(`--top-level-division=${val("topLevelDivision")}`);
  set("lang", "-M");
  set("papersize", "-V");
  set("geometry", "-V");
  set("fontsize", "-V");
  set("documentclass", "-V");
  set("linestretch", "-V");
  if (o.colorlinks !== (yaml.colorlinks === true)) flag("colorlinks", "-V", "colorlinks=true");
  if (o.linkCitations !== (yaml.linkCitations === true)) flag("linkCitations", "-M", "link-citations=true");

  if (val("referenceDoc")) file("--reference-doc", cleanPath(o.referenceDoc));
  if (on("embedResources") && o.embedResources) args.push("--embed-resources");
  for (const sheet of on("css") ? parseFilters(o.css) : []) file("--css", sheet);
  if (val("template")) file("--template", cleanPath(o.template), true);
  if (val("resourcePath")) {
    // --resource-path replaces pandoc's default, so keep the note's folder in front.
    const dirs = val("resourcePath").split(path.delimiter).map(cleanPath).filter(Boolean);
    args.push("--resource-path", (dirs.includes(".") ? dirs : [".", ...dirs]).join(path.delimiter));
  }
  // HTML and LaTeX are fragments unless standalone, and these switches need the template.
  const needsTemplate = o.toc || o.embedResources || val("css") || val("template") || (kind === "latex" && needsHeaderFilter(o));
  const usesVariables = ["papersize", "geometry", "fontsize", "documentclass", "linestretch"].some((k) => val(k as keyof ExportOptions)) || o.colorlinks;
  if (output && !pdf && (kind === "html" || kind === "latex") && (needsTemplate || usesVariables)) args.push("--standalone");

  if (o.verbose) args.push("--verbose");
  if (helpers.metadataFile) args.push("--metadata-file", helpers.metadataFile);

  args.push(...parseArgumentString(o.extraArgs));

  return { executable: pandoc ?? (o.pandocPath.trim() || "pandoc"), args, problems };
}

/** True if LaTeX lines have to be appended to the header (own packages or alt compatibility). */
export function needsHeaderFilter(o: ExportOptions): boolean {
  if (targetKind(o.outputPath) !== "latex") return false;
  return parseLatexLines(o.latexPackages).length > 0 || (o.latexAltCompat && isPdf(o.outputPath));
}

/** One package per line: a bare name becomes \\usepackage{name}, LaTeX code is kept. */
export function parseLatexLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("%"))
    .map((l) => (l.startsWith("\\") ? l : `\\usepackage{${l}}`));
}

// ------------------------------------------------------------------ hand-edited command

export interface ManualCommand extends BuiltCommand {
  /** Folder pandoc runs in: from a leading `cd X &&`, otherwise the note's folder. */
  cwd: string;
  /** Output file from -o/--output, resolved against cwd; null = pandoc writes to stdout. */
  output: string | null;
  /** What GutenPress added to the text (resolved pandoc path, the note as input). */
  added: string[];
}

const OUTPUT_FLAG = /^(?:--output=|-o)(.+)$/;
const SHELL_OPERATOR = /^(?:&&?|\|\|?|;|<|[\d&]?>.*)$/;

const META_END = "GUTENPRESS_META";
const COPIED_METADATA = new RegExp(`^mkdir -p .*\\r?\\ncat > .* <<'${META_END}'\\r?\\n[^]*?\\n${META_END}\\r?\\n`, "m");

/** Shell lines that create the metadata file, so that a copied command runs outside Obsidian. */
export function metadataShellLines(file: string, content: string): string {
  return `mkdir -p ${shellQuote(path.dirname(file))}\ncat > ${shellQuote(file)} <<'${META_END}'\n${content}${META_END}\n`;
}

/**
 * Turns the hand-edited command field into a run. Accepts
 *   - a full command (`pandoc note.md -o x.pdf …`, also the copied `cd … && pandoc …` form,
 *     lines continued with a backslash, # comment lines),
 *   - or only options (`--toc -V lang=de -o x.pdf`): then pandoc and the note are prepended.
 * Only pandoc is run; anything else is reported as a problem.
 */
export function parseManualCommand(
  raw: string,
  inputPath: string,
  pandocPath: string,
  defaultCwd: string,
  windows = IS_WIN
): ManualCommand {
  const P = windows ? path.win32 : path.posix;
  const problems: Problem[] = [];
  const added: string[] = [];
  // Continuation lines: backslash (POSIX shells), backtick (PowerShell) or caret (cmd) before the line break.
  // What "Copy command" puts in front to create the metadata file is done by GutenPress itself.
  const text = raw
    .replace(COPIED_METADATA, "")
    .replace(windows ? /[`^]\r?\n/g : /\\\r?\n/g, " ")
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("#"))
    .join(" ");
  let tokens = parseArgumentString(text, windows).map(expandHome);

  // `cd DIR && pandoc …` → run in DIR. Any other chaining is not supported.
  let cwd = defaultCwd;
  const amp = tokens.lastIndexOf("&&");
  if (amp >= 0) {
    const head = tokens.slice(0, amp);
    if (head.length === 2 && head[0] === "cd") cwd = P.resolve(defaultCwd, head[1]);
    else problems.push({ code: "manual-unsupported", detail: head.join(" ") });
    tokens = tokens.slice(amp + 1);
  }
  const operator = tokens.find((x) => SHELL_OPERATOR.test(x));
  if (operator) problems.push({ code: "manual-unsupported", detail: operator });

  let executable: string;
  let args: string[];
  const resolvedPandoc = findExecutable("pandoc", pandocPath);
  if (tokens.length === 0 || tokens[0].startsWith("-")) {
    // Options only: GutenPress supplies pandoc and the note.
    args = tokens;
    executable = resolvedPandoc ?? (pandocPath.trim() || "pandoc");
    added.push(executable);
    if (!resolvedPandoc) problems.push({ code: "pandoc-missing", detail: pandocPath.trim() || "pandoc" });
  } else {
    const first = tokens[0];
    args = tokens.slice(1);
    if (P.basename(first).toLowerCase().replace(/\.exe$/, "") !== "pandoc") {
      problems.push({ code: "manual-not-pandoc", detail: first });
      executable = first;
    } else if (first.includes("/") || first.includes("\\")) {
      executable = P.resolve(cwd, first);
      if (!isExecutable(executable)) problems.push({ code: "pandoc-missing", detail: first });
    } else {
      // Bare `pandoc`: use the same lookup as the generated command.
      executable = resolvedPandoc ?? first;
      if (!resolvedPandoc) problems.push({ code: "pandoc-missing", detail: first });
      else if (resolvedPandoc !== first) added.push(resolvedPandoc);
    }
  }

  // Without the note as input pandoc would wait on stdin forever.
  const mentionsInput = args.some((a) => !a.startsWith("-") && samePath(P.resolve(cwd, a), inputPath, P));
  if (!mentionsInput) {
    args = [inputPath, ...args];
    added.push(inputPath);
  }

  let output: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "-o" || a === "--output") && i + 1 < args.length) output = args[i + 1];
    else {
      const m = OUTPUT_FLAG.exec(a);
      if (m) output = m[1];
    }
  }
  if (output !== null) output = output === "-" ? null : P.resolve(cwd, output);
  if (output !== null && samePath(output, inputPath, P)) problems.push({ code: "output-is-note", detail: output });

  return { executable, args, problems, cwd, output, added };
}

/** Markdown code span; a path with backticks needs a longer fence. */
function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return longest ? `${fence} ${text} ${fence}` : fence + text + fence;
}

/**
 * Content of the metadata file. Passed via --metadata-file, so the note's own YAML wins and
 * these values are mere defaults. Embed paths are written as code spans so pandoc does not
 * interpret them as Markdown (underscores, asterisks).
 */
export function buildMetadataYaml(
  referenceSectionTitle: string | null,
  embeds: Record<string, string>,
  headerBlocks: string[] = []
): string | null {
  const meta: Record<string, unknown> = {};
  // Fenced blocks, so that pandoc does not read the LaTeX as Markdown.
  if (headerBlocks.length > 0) meta["gutenpress-header"] = headerBlocks.map((b) => "~~~~~\n" + b.trimEnd() + "\n~~~~~\n");
  if (referenceSectionTitle && referenceSectionTitle.trim()) {
    meta["reference-section-title"] = referenceSectionTitle.trim();
  }
  const entries = Object.entries(embeds);
  if (entries.length > 0) {
    const map: Record<string, string> = {};
    for (const [link, abs] of entries) map[link] = codeSpan(abs);
    meta["gutenpress-embeds"] = map;
  }
  if (Object.keys(meta).length === 0) return null;
  // JSON is valid YAML and saves us from writing our own escaping.
  return JSON.stringify(meta, null, 2) + "\n";
}

/** Replaces the output file's extension, e.g. when the format is switched in the dialog. */
export function withExtension(p: string, format: OutputFormat): string {
  const trimmed = p.trim();
  if (!trimmed) return trimmed;
  // "Draft v1.2" or "Dr. Smith" have no file extension.
  const ext = /\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,8}$/i.exec(trimmed)?.[0] ?? "";
  return trimmed.slice(0, trimmed.length - ext.length) + "." + format;
}

/** Suggested file name. Markdown output next to the note would otherwise replace the note. */
export function outputName(basename: string, format: OutputFormat): string {
  return `${basename}${format === "md" ? "-export" : ""}.${format}`;
}

/** Types that are safe to open with a click; a program or script is only shown in its folder. */
export function canOpen(output: string): boolean {
  return /\.(pdf|docx|odt|html?|tex|md|epub|pptx|rtf|txt)$/i.test(output);
}

// ------------------------------------------------------------------ settings and trust

/**
 * Saved settings on top of the defaults. A value of the wrong type (hand-edited or damaged
 * data.json) falls back to its default instead of breaking the dialog.
 */
export function mergeSettings<T extends object>(defaults: T, saved: unknown): T {
  const result = structuredClone(defaults);
  if (typeof saved !== "object" || saved === null) return result;
  for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
    if (!Object.hasOwn(defaults, k)) continue;
    const d = defaults[k as keyof T];
    if (typeof v === typeof d && v !== null && Array.isArray(v) === Array.isArray(d)) Object.assign(result, { [k]: v });
  }
  return result;
}

/** Options with which a run can start a program or load code, whatever their value. */
const RUNS_CODE = ["pandocPath", "crossRefPath", "filters", "filtersAfterCiteproc", "defaultsFile"] as const;

/** Additional arguments that only change the layout. Everything else may load code. */
const HARMLESS_ARG =
  /^(?:-[sN]|--(?:standalone|toc|table-of-contents|number-sections|citeproc|verbose|(?:toc-depth|top-level-division|shift-heading-level-by|dpi|wrap|columns|number-offset|metadata|variable)=.*)|-[MV].+)$/;

function harmlessArguments(raw: string): boolean {
  const args = parseArgumentString(raw);
  for (let i = 0; i < args.length; i++) {
    if (["-M", "-V", "--metadata", "--variable"].includes(args[i])) i++;
    else if (!HARMLESS_ARG.test(args[i])) return false;
  }
  return true;
}

/**
 * The options among `keys` (those that come from the note) with which the run could start
 * other programs or load code. A note may be from someone else, so these need the user's
 * consent before the first run.
 */
export function riskyOptions(o: ExportOptions, keys: Iterable<keyof ExportOptions>): Array<keyof ExportOptions> {
  return [...keys].filter((k) => {
    const v = o[k];
    if (typeof v !== "string" || !v.trim()) return false;
    if ((RUNS_CODE as readonly string[]).includes(k)) return true;
    if (k === "extraArgs") return !harmlessArguments(v);
    // --from also takes the path of a Lua script.
    return k === "inputFormat" && !/^\w+([+-]\w+)*$/.test(v.trim());
  });
}
