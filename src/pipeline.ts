// Pure pipeline logic without any Obsidian dependency: turns an export configuration into
// the exact pandoc argument list. Unit-tested in test/pipeline.test.ts.

import { existsSync, accessSync, constants } from "node:fs";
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
  extraArgs: string;
}

/** Helper files provided by the plugin (all visible in the plugin folder). */
export interface HelperFiles {
  obsidianFilter: string;
  latexAltFilter: string;
  latexAltHeader: string;
  /** YAML file with reference title and resolved embeds; null = not needed. */
  metadataFile: string | null;
}

export type Problem =
  | { code: "pandoc-missing"; detail: string }
  | { code: "output-missing" }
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

// ------------------------------------------------------------------ executable lookup

const IS_WIN = process.platform === "win32";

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
    accessSync(p, IS_WIN ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Finds a program: explicit path first, then PATH plus the extra directories. */
export function findExecutable(name: string, custom = ""): string | null {
  const c = custom.trim();
  if (c && (path.isAbsolute(c) || c.includes(path.sep))) return isExecutable(c) ? c : null;
  const base = c || name;
  const exts = IS_WIN ? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase())] : [""];
  for (const dir of childPath().split(path.delimiter)) {
    for (const ext of exts) {
      const candidate = path.join(dir, base + ext);
      if (isExecutable(candidate)) return candidate;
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

// ------------------------------------------------------------------ parsing helpers

export function isPdf(outputPath: string): boolean {
  return path.extname(outputPath.trim()).toLowerCase() === ".pdf";
}

/** Filter list: one filter per line (commas may appear in paths), # starts a comment line. */
export function parseFilters(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith("#"));
}

/** Shell-like splitting of the free-form arguments (single/double quotes, backslash). */
export function parseArgumentString(raw: string): string[] {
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
    if (ch === "\\" && !inSingle) {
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

/** Quoting for display/copy as a shell command (POSIX single quotes; PowerShell-compatible enough). */
export function shellQuote(value: string): string {
  const safe = IS_WIN ? /^[A-Za-z0-9_@%+=:,./\\-]+$/ : /^[A-Za-z0-9_@%+=:,./-]+$/;
  if (value !== "" && safe.test(value)) return value;
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export function toShellCommand(cmd: { executable: string; args: string[] }, cwd?: string): string {
  const line = [cmd.executable, ...cmd.args].map(shellQuote).join(" ");
  return cwd ? `cd ${shellQuote(cwd)} && ${line}` : line;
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
 *   1. Obsidian syntax filter (comments are gone before anything else sees them)
 *   2. LaTeX alt compatibility
 *   3. pandoc-crossref
 *   4. user filters
 *   5. citeproc
 *   6. metadata file, then free-form arguments last (they may extend everything above)
 *
 * `cwd` is the note's folder: pandoc runs there, so relative paths are checked against it.
 */
export function buildCommand(inputPath: string, o: ExportOptions, helpers: HelperFiles, cwd = path.dirname(inputPath)): BuiltCommand {
  const problems: Problem[] = [];
  const args: string[] = [];
  const exists = (p: string) => existsSync(path.resolve(cwd, p));

  const pandoc = findExecutable("pandoc", o.pandocPath);
  if (!pandoc) problems.push({ code: "pandoc-missing", detail: o.pandocPath.trim() || "pandoc" });

  const output = o.outputPath.trim();
  if (!output) problems.push({ code: "output-missing" });

  args.push(inputPath);
  if (o.inputFormat.trim()) args.push("--from", o.inputFormat.trim());
  if (output) args.push("--output", output);

  const pdf = isPdf(output);
  if (pdf) {
    const engine = resolvePdfEngine(o.pdfEngine);
    if (engine) args.push("--pdf-engine", engine);
    else problems.push({ code: "engine-missing", detail: o.pdfEngine });
  }

  if (o.obsidianSyntax) args.push("--lua-filter", helpers.obsidianFilter);

  if (pdf && o.latexAltCompat) {
    args.push("--include-in-header", helpers.latexAltHeader);
    args.push("--lua-filter", helpers.latexAltFilter);
  }

  const bib = o.bibliography.trim();
  if (bib) {
    args.push("--bibliography", bib);
    if (!exists(bib)) problems.push({ code: "file-missing", detail: bib });
  }
  const csl = o.csl.trim();
  if (csl) {
    args.push("--csl", csl);
    // pandoc also accepts CSL style names/URLs from its own data dir; only check obvious paths.
    if ((csl.includes("/") || csl.includes("\\")) && !exists(csl)) problems.push({ code: "file-missing", detail: csl });
  }

  const userFilters = parseFilters(o.filters);
  if (o.crossRefEnabled) {
    const crossRef = findExecutable("pandoc-crossref", o.crossRefPath);
    if (!crossRef) problems.push({ code: "crossref-missing" });
    else if (!containsCrossRef(userFilters, crossRef)) args.push("--filter", crossRef);
  }
  for (const f of userFilters) {
    args.push(path.extname(f).toLowerCase() === ".lua" ? "--lua-filter" : "--filter", f);
  }

  if (o.citeproc) args.push("--citeproc");
  if (helpers.metadataFile) args.push("--metadata-file", helpers.metadataFile);

  args.push(...parseArgumentString(o.extraArgs));

  return { executable: pandoc ?? (o.pandocPath.trim() || "pandoc"), args, problems };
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

/**
 * Turns the hand-edited command field into a run. Accepts
 *   - a full command (`pandoc note.md -o x.pdf …`, also the copied `cd … && pandoc …` form,
 *     lines continued with a backslash, # comment lines),
 *   - or only options (`--toc -V lang=de -o x.pdf`): then pandoc and the note are prepended.
 * Only pandoc is run; anything else is reported as a problem.
 */
export function parseManualCommand(raw: string, inputPath: string, pandocPath: string, defaultCwd: string): ManualCommand {
  const problems: Problem[] = [];
  const added: string[] = [];
  const text = raw
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("#"))
    .join(" ");
  let tokens = parseArgumentString(text);

  // `cd DIR && pandoc …` → run in DIR. Any other chaining is not supported.
  let cwd = defaultCwd;
  const amp = tokens.lastIndexOf("&&");
  if (amp >= 0) {
    const head = tokens.slice(0, amp);
    if (head.length === 2 && head[0] === "cd") cwd = path.resolve(defaultCwd, head[1]);
    else problems.push({ code: "manual-unsupported", detail: head.join(" ") });
    tokens = tokens.slice(amp + 1);
  }
  if (tokens.some((x) => ["&&", "||", "|", ";", ">", "<"].includes(x))) {
    problems.push({ code: "manual-unsupported", detail: tokens.find((x) => ["&&", "||", "|", ";", ">", "<"].includes(x)) ?? "" });
  }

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
    if (path.basename(first).toLowerCase().replace(/\.exe$/, "") !== "pandoc") {
      problems.push({ code: "manual-not-pandoc", detail: first });
      executable = first;
    } else if (first.includes("/") || first.includes("\\")) {
      executable = path.resolve(cwd, first);
      if (!isExecutable(executable)) problems.push({ code: "pandoc-missing", detail: first });
    } else {
      // Bare `pandoc`: use the same lookup as the generated command.
      executable = resolvedPandoc ?? first;
      if (!resolvedPandoc) problems.push({ code: "pandoc-missing", detail: first });
      else if (resolvedPandoc !== first) added.push(resolvedPandoc);
    }
  }

  // Without the note as input pandoc would wait on stdin forever.
  const mentionsInput = args.some((a) => !a.startsWith("-") && path.resolve(cwd, a) === path.resolve(inputPath));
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
  if (output !== null) output = output === "-" ? null : path.resolve(cwd, output);

  return { executable, args, problems, cwd, output, added };
}

/**
 * Content of the metadata file. Passed via --metadata-file, so the note's own YAML wins and
 * these values are mere defaults. Embed paths are written as code spans so pandoc does not
 * interpret them as Markdown (underscores, asterisks).
 */
export function buildMetadataYaml(referenceSectionTitle: string | null, embeds: Record<string, string>): string | null {
  const meta: Record<string, unknown> = {};
  if (referenceSectionTitle && referenceSectionTitle.trim()) {
    meta["reference-section-title"] = referenceSectionTitle.trim();
  }
  const entries = Object.entries(embeds);
  if (entries.length > 0) {
    const map: Record<string, string> = {};
    for (const [link, abs] of entries) map[link] = "`" + abs.replace(/`/g, "") + "`";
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
  const ext = path.extname(trimmed);
  return (ext ? trimmed.slice(0, -ext.length) : trimmed) + "." + format;
}
