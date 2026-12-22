// Run with: npm test   (Node >= 23 runs TypeScript directly)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import * as path from "node:path";
import {
  buildCommand,
  buildMetadataYaml,
  canOpen,
  mergeSettings,
  metadataShellLines,
  outputName,
  riskyOptions,
  parseArgumentString,
  parseFilters,
  parseLatexLines,
  parseManualCommand,
  findExecutable,
  shellQuote,
  toShellCommand,
  withExtension,
  type ExportOptions,
} from "../src/pipeline.ts";
import { runPandoc } from "../src/runner.ts";

// The runner uses Obsidian's window timers.
Object.assign(globalThis, { window: globalThis });

const ROOT = path.resolve(import.meta.dirname, "..");
const LUA = path.join(ROOT, "assets", "obsidian-syntax.lua");

function opts(over: Partial<ExportOptions> = {}): ExportOptions {
  return {
    pandocPath: "",
    inputFormat: "markdown+wikilinks_title_after_pipe+mark-pandoc_title_block",
    outputPath: "/tmp/out.html",
    pdfEngine: "auto",
    obsidianSyntax: true,
    latexAltCompat: false,
    crossRefEnabled: false,
    crossRefPath: "",
    citeproc: true,
    bibliography: "",
    csl: "",
    referenceSectionTitle: "Literaturverzeichnis",
    filters: "",
    filtersAfterCiteproc: "",
    extraArgs: "",
    toc: false, tocDepth: "", numberSections: false, topLevelDivision: "",
    papersize: "", geometry: "", fontsize: "", documentclass: "", linestretch: "", lang: "",
    colorlinks: false, latexPackages: "", linkCitations: false,
    referenceDoc: "", embedResources: false, css: "",
    template: "", defaultsFile: "", resourcePath: "", verbose: false,
    ...over,
  };
}

const helpers = {
  obsidianFilter: LUA,
  latexAltFilter: "/x/alt.lua",
  headerFilter: path.join(ROOT, "assets", "latex-header.lua"),
  metadataFile: "/x/meta.yaml",
};

test("free-form arguments: quotes and escapes", () => {
  assert.deepEqual(parseArgumentString(`-M papersize=a4 -V "mainfont=Source Serif" --toc`), [
    "-M", "papersize=a4", "-V", "mainfont=Source Serif", "--toc",
  ]);
  assert.deepEqual(parseArgumentString(`-M title='' a\\ b`), ["-M", "title=", "a b"]);
  assert.deepEqual(parseArgumentString(`-M x=""`), ["-M", "x="]);
});

test("filters: one per line, comment lines, .lua detected", () => {
  assert.deepEqual(parseFilters("/a/up,filter.lua\n\n# aus\npandoc-citeproc-x\n"), ["/a/up,filter.lua", "pandoc-citeproc-x"]);
  const cmd = buildCommand("/n.md", opts({ filters: "/a/up,filter.lua\n/usr/bin/true" }), helpers);
  const s = cmd.args.join(" ");
  assert.match(s, /--lua-filter \/a\/up,filter\.lua/);
  assert.match(s, /--filter \/usr\/bin\/true/);
});

test("order: Obsidian filter first, citeproc after filters, free-form args last", () => {
  const cmd = buildCommand("/n.md", opts({ filters: "/usr/bin/true", extraArgs: "--toc" }), helpers);
  const i = (x: string) => cmd.args.indexOf(x);
  assert.ok(i(LUA) < i("/usr/bin/true"));
  assert.ok(i("/usr/bin/true") < i("--citeproc"));
  assert.ok(i("--citeproc") < i("--metadata-file"));
  assert.equal(cmd.args.at(-1), "--toc");
  assert.ok(!cmd.args.includes("-M"), "reference title no longer via -M");
});

test("problems are reported instead of silently ignored", () => {
  const cmd = buildCommand("/n.md", opts({ outputPath: "", bibliography: "/gibt/es/nicht.bib" }), helpers);
  assert.ok(cmd.problems.some((p) => p.code === "output-missing"));
  assert.ok(cmd.problems.some((p) => p.code === "file-missing" && p.detail.includes("nicht.bib")));
});

test("metadata: JSON-as-YAML, paths as code spans", () => {
  const y = buildMetadataYaml("Literatur", { "a.png": "/v/a_b_c.png" })!;
  const parsed = JSON.parse(y);
  assert.equal(parsed["reference-section-title"], "Literatur");
  assert.equal(parsed["gutenpress-embeds"]["a.png"], "`/v/a_b_c.png`");
  assert.equal(buildMetadataYaml("  ", {}), null);
});

test("relative paths are checked against the note folder", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  writeFileSync(path.join(dir, "refs.bib"), "");
  const cmd = buildCommand(path.join(dir, "n.md"), opts({ bibliography: "refs.bib" }), helpers, dir);
  assert.ok(!cmd.problems.some((p) => p.code === "file-missing"));
});

test("hand-edited command: copied form, continuation lines, comments", () => {
  const raw = "# my config\ncd /notes && pandoc /notes/a.md \\\n  --toc -o out.pdf";
  const m = parseManualCommand(raw, "/notes/a.md", "", "/elsewhere");
  assert.equal(m.cwd, "/notes");
  assert.deepEqual(m.args, ["/notes/a.md", "--toc", "-o", "out.pdf"]);
  assert.equal(m.output, "/notes/out.pdf");
  assert.ok(!m.added.includes("/notes/a.md"));
});

test("hand-edited command: options only get pandoc and the note prepended", () => {
  const m = parseManualCommand("--toc --output=x.docx -V lang=de", "/notes/a.md", "", "/notes");
  assert.deepEqual(m.args, ["/notes/a.md", "--toc", "--output=x.docx", "-V", "lang=de"]);
  assert.equal(m.output, "/notes/x.docx");
  assert.ok(m.added.includes("/notes/a.md"));
  assert.equal(parseManualCommand("-oy.html", "/n/a.md", "", "/n").output, "/n/y.html");
  assert.equal(parseManualCommand("--toc", "/n/a.md", "", "/n").output, null);
});

test("hand-edited command: relative input counts as the note", () => {
  const m = parseManualCommand("pandoc a.md -o b.pdf", "/notes/a.md", "", "/notes");
  assert.deepEqual(m.args, ["a.md", "-o", "b.pdf"]);
  assert.deepEqual(m.added.filter((x) => x.endsWith("a.md")), []);
});

test("hand-edited command: only pandoc, no shell tricks", () => {
  const codes = (raw: string) => parseManualCommand(raw, "/n/a.md", "", "/n").problems.map((p) => p.code);
  assert.ok(codes("rm -rf x").includes("manual-not-pandoc"));
  assert.ok(codes("pandoc a.md | tee x").includes("manual-unsupported"));
  assert.ok(codes("echo hi && pandoc a.md").includes("manual-unsupported"));
});

test("helpers", () => {
  assert.equal(withExtension("/a/b.pdf", "docx"), "/a/b.docx");
  assert.equal(shellQuote("/a b/it's"), `'/a b/it'\\''s'`);
  assert.equal(shellQuote("--toc"), "--toc");
});

const joined = (over: Partial<ExportOptions>, yaml = {}) => buildCommand("/n.md", opts(over), helpers, "/", yaml).args.join(" ");

test("switches: nothing set, nothing passed", () => {
  const s = joined({ outputPath: "/tmp/a.pdf" });
  assert.doesNotMatch(s, /-V|-M |--toc|--number|--standalone|--include-in-header/);
});

test("switches: only those that fit the output format", () => {
  const all: Partial<ExportOptions> = { papersize: "a4", referenceDoc: "/x.docx", embedResources: true, lang: "en-US" };
  const pdf = joined({ ...all, outputPath: "/tmp/a.pdf" });
  assert.match(pdf, /-V papersize=a4/);
  assert.doesNotMatch(pdf, /reference-doc|embed-resources/);
  const docx = joined({ ...all, outputPath: "/tmp/a.docx" });
  assert.match(docx, /--reference-doc/);
  assert.match(docx, /-M lang=en-US/);
  assert.doesNotMatch(docx, /papersize|embed-resources|--standalone/);
  assert.match(joined({ ...all, outputPath: "/tmp/a.html" }), /--embed-resources.*--standalone/);
});

test("switches: the note's YAML is not overridden by equal values, but can be switched off", () => {
  const yaml = { papersize: "a4", numberSections: true, colorlinks: true };
  const same = joined({ outputPath: "/tmp/a.pdf", papersize: "a4", numberSections: true, colorlinks: true }, yaml);
  assert.doesNotMatch(same, /papersize|colorlinks/);
  const off = joined({ outputPath: "/tmp/a.pdf", papersize: "a5" }, yaml);
  assert.match(off, /-M numbersections=false/);
  assert.match(off, /-M colorlinks=false/);
  assert.match(off, /-V papersize=a5/);
});

test("filters after citeproc run after it", () => {
  const a = buildCommand("/n.md", opts({ filters: "/early.lua", filtersAfterCiteproc: "/late.lua" }), helpers).args;
  assert.ok(a.indexOf("/early.lua") < a.indexOf("--citeproc"));
  assert.ok(a.indexOf("--citeproc") < a.indexOf("/late.lua"));
});

test("e2e: LaTeX packages are added to the note's header-includes", { skip: !findExecutable("pandoc") && "pandoc missing" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  for (const yaml of ["header-includes:\n  - \\usepackage{fromyaml}\n", "header-includes: \\usepackage{fromyaml}\n", ""]) {
    writeFileSync(path.join(dir, "n.md"), `---\n${yaml}---\n\nText.\n`);
    const out = path.join(dir, "n.tex");
    const meta = path.join(dir, "meta.yaml");
    const o = opts({ outputPath: out, citeproc: false, latexPackages: "pdflscape\n\\def\\a_b{*x*}" });
    writeFileSync(meta, buildMetadataYaml(null, {}, [parseLatexLines(o.latexPackages).join("\n")])!);
    const cmd = buildCommand(path.join(dir, "n.md"), o, { ...helpers, metadataFile: meta });
    execFileSync(cmd.executable, cmd.args, { cwd: dir, stdio: "pipe" });
    const tex = readFileSync(out, "utf8");
    assert.ok(tex.includes("\\usepackage{pdflscape}\n\\def\\a_b{*x*}"), tex);
    assert.equal(tex.includes("\\usepackage{fromyaml}"), yaml !== "");
  }
});

// ------------------------------------------------------------------ end-to-end with real pandoc

const pandoc = findExecutable("pandoc");

test("e2e: note with Obsidian syntax and citations", { skip: !pandoc && "pandoc missing" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  writeFileSync(path.join(dir, "lit.bib"), "@book{a, author={Muster, Max}, title={Buch}, year={2020}}\n@book{b, author={Geheim, Gerd}, title={Nicht zitiert}, year={2021}}\n");
  writeFileSync(
    path.join(dir, "note.md"),
    [
      "---",
      "reference-section-title: Quellen",
      "---",
      "",
      "Text mit [[Andere Notiz|Alias]] [@a].",
      "",
      "%%",
      "Interner Kommentar mit Zitat [@b]",
      "%%",
      "",
      "> [!warning] Achtung",
      "> Inhalt",
      "",
    ].join("\n")
  );
  const out = path.join(dir, "note.html");
  const meta = path.join(dir, "meta.yaml");
  writeFileSync(meta, buildMetadataYaml("Literaturverzeichnis", {})!);
  const cmd = buildCommand(
    path.join(dir, "note.md"),
    opts({ outputPath: out, bibliography: path.join(dir, "lit.bib") }),
    { ...helpers, metadataFile: meta }
  );
  assert.deepEqual(cmd.problems, []);
  const log = execFileSync(cmd.executable, cmd.args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  void log;
  const html = readFileSync(out, "utf8");
  assert.match(html, /Alias/);
  assert.doesNotMatch(html, /Andere Notiz/, "wikilink target must not appear");
  assert.match(html, /Muster/);
  assert.doesNotMatch(html, /Geheim|Interner Kommentar/, "comment and its citation must be gone before citeproc");
  assert.match(html, /Quellen/, "YAML title takes precedence over the plugin default");
  assert.match(html, /<strong>Achtung<\/strong>/);
});

test("bibliography: one file per line, each checked", () => {
  const cmd = buildCommand("/n.md", opts({ bibliography: "/a/one.bib\n\n/b/two.json\n" }), helpers);
  const i = cmd.args.indexOf("--bibliography");
  assert.deepEqual(cmd.args.slice(i, i + 4), ["--bibliography", "/a/one.bib", "--bibliography", "/b/two.json"]);
  assert.equal(cmd.problems.filter((p) => p.code === "file-missing").length, 2);
});

test("Windows: backslashes are path separators, quoting round-trips", () => {
  const win = String.raw`C:\Users\jan\note.md --css C:\x\a.css`;
  assert.deepEqual(parseArgumentString(win, true), [String.raw`C:\Users\jan\note.md`, "--css", String.raw`C:\x\a.css`]);
  const odd = String.raw`C:\Jan's Notes\a b.md`;
  const quoted = shellQuote(odd, true);
  assert.equal(quoted, `"${odd}"`);
  assert.deepEqual(parseArgumentString(quoted, true), [odd]);
  const cmd = toShellCommand({ executable: String.raw`C:\Pandoc\pandoc.exe`, args: [odd, "-o", String.raw`C:\out\x.pdf`] }, String.raw`C:\Jan's Notes`, true);
  const m = parseManualCommand(cmd + " `\n  --toc", odd, "", "C:", true);
  assert.deepEqual(m.args, [odd, "-o", String.raw`C:\out\x.pdf`, "--toc"]);
  assert.equal(parseManualCommand(cmd, odd, "", "C:", true).problems.filter((p) => p.code === "manual-unsupported").length, 0);
});

test("e2e: comments in the first line, in lists and quotes", { skip: !pandoc && "pandoc missing" }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  writeFileSync(
    path.join(dir, "note.md"),
    [
      "%%Entwurf, nicht zitieren%%",
      "",
      "Text.",
      "",
      "- Punkt",
      "",
      "  %%Kommentar",
      "",
      "  geheim%% Rest",
      "",
      "> Zitat %%a",
      ">",
      "> geheim2%% Ende",
      "",
    ].join("\n")
  );
  const out = path.join(dir, "note.html");
  const cmd = buildCommand(path.join(dir, "note.md"), opts({ outputPath: out, citeproc: false }), { ...helpers, metadataFile: null });
  execFileSync(cmd.executable, [...cmd.args, "--standalone"], { cwd: dir, stdio: "ignore" });
  const html = readFileSync(out, "utf8");
  assert.doesNotMatch(html, /Entwurf/, "a comment in the first line must not become the title");
  assert.doesNotMatch(html, /geheim/);
  assert.match(html, /Rest/);
  assert.match(html, /Ende/);
});

test("e2e: PDF via the configured engine", { skip: !pandoc && "pandoc missing", timeout: 240_000 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  writeFileSync(path.join(dir, "note.md"), "# Titel\n\nText mit ==Markierung== und Umlauten äöü. %%weg%%\n");
  const out = path.join(dir, "note.pdf");
  const cmd = buildCommand(path.join(dir, "note.md"), opts({ outputPath: out, citeproc: false, extraArgs: "-M papersize=a4" }), {
    ...helpers,
    metadataFile: null,
  });
  if (cmd.problems.length) return; // no engine installed
  execFileSync(cmd.executable, cmd.args, { cwd: dir, stdio: "pipe" });
  assert.ok(existsSync(out));
  assert.equal(readFileSync(out).subarray(0, 4).toString(), "%PDF");
});

// ------------------------------------------------------------------ edge cases and safety

const codesOf = (over: Partial<ExportOptions>, input = "/n.md", cwd?: string) =>
  buildCommand(input, opts(over), helpers, cwd).problems.map((p) => p.code);

test("the note is never its own output", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  const note = path.join(dir, "Übung.md");
  writeFileSync(note, "x");
  assert.ok(codesOf({ outputPath: note }, note).includes("output-is-note"));
  assert.ok(codesOf({ outputPath: "Übung.md" }, note, dir).includes("output-is-note"));
  assert.ok(codesOf({ outputPath: note.normalize("NFD") }, note).includes("output-is-note"));
  assert.ok(!codesOf({ outputPath: path.join(dir, outputName("Übung", "md")) }, note).includes("output-is-note"));
  const manual = parseManualCommand("pandoc Übung.md -o ./Übung.md", note, "", dir);
  assert.ok(manual.problems.some((p) => p.code === "output-is-note"));
  assert.equal(outputName("a", "pdf"), "a.pdf");
});

test("file extension: dots in names are kept", () => {
  assert.equal(withExtension("/a/Entwurf v1.2", "docx"), "/a/Entwurf v1.2.docx");
  assert.equal(withExtension("/a/Kapitel 1.2.pdf", "docx"), "/a/Kapitel 1.2.docx");
  assert.equal(withExtension("/a.b/Notiz", "pdf"), "/a.b/Notiz.pdf");
});

test("paths: ~ and pasted quotes", () => {
  const args = buildCommand("/n.md", opts({ outputPath: "~/x.html", template: '"/a b/t.html"', bibliography: "~/l.bib" }), helpers).args;
  assert.ok(args.includes(path.join(homedir(), "x.html")));
  assert.ok(args.includes("/a b/t.html"));
  assert.ok(args.includes(path.join(homedir(), "l.bib")));
  assert.equal(parseManualCommand("--toc -o ~/x.pdf", "/n/a.md", "", "/n").output, path.join(homedir(), "x.pdf"));
});

test("names that pandoc looks up itself are not reported as missing", () => {
  assert.ok(!codesOf({ template: "eisvogel", defaultsFile: "diss", csl: "apa" }).includes("file-missing"));
  assert.ok(!codesOf({ csl: "https://www.zotero.org/styles/apa" }).includes("file-missing"));
  assert.ok(codesOf({ filters: "/gibt/es/nicht.lua" }).includes("file-missing"));
});

test("executables: a folder or a relative path is not a program", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  mkdirSync(path.join(dir, "pandoc"));
  assert.equal(findExecutable("pandoc", path.join(dir, "pandoc")), null);
  assert.equal(findExecutable("pandoc", "./pandoc"), null);
});

test("copied command: can be pasted back, and no shell expansion in paths", () => {
  const file = "/v/$(touch x)/run/metadata.yaml";
  const head = metadataShellLines(file, buildMetadataYaml("Literatur && mehr", {})!);
  assert.ok(head.includes("cat > '/v/$(touch x)/run/metadata.yaml'"));
  const m = parseManualCommand(head + "cd /notes && pandoc /notes/a.md --toc -o b.pdf", "/notes/a.md", "", "/x");
  assert.deepEqual(m.problems.filter((p) => p.code !== "pandoc-missing"), []);
  assert.deepEqual(m.args, ["/notes/a.md", "--toc", "-o", "b.pdf"]);
  assert.equal(m.cwd, "/notes");
});

test("hand-edited command: redirects without spaces", () => {
  for (const raw of ["pandoc a.md >x", "pandoc a.md 2>&1", "pandoc a.md >> x", "pandoc a.md &"]) {
    assert.ok(parseManualCommand(raw, "/n/a.md", "", "/n").problems.some((p) => p.code === "manual-unsupported"), raw);
  }
});

test("note values that can load code are recognised", () => {
  const risky = (over: Partial<ExportOptions>) => riskyOptions(opts(over), Object.keys(over) as Array<keyof ExportOptions>);
  assert.deepEqual(risky({ pandocPath: "/x/evil", filters: "f.py", csl: "a.csl", toc: true }), ["pandocPath", "filters"]);
  assert.deepEqual(risky({ extraArgs: "--number-sections -M papersize=a4 -V 'mainfont=X Y' --toc-depth=2" }), []);
  for (const extraArgs of ["--filter=x", "--lua x.lua", "-F x", "-Lx.lua", "--pdf-engine=x", "--toc -d x", "-M --filter x"]) {
    // "-M --filter x": the flag is swallowed as a value, but the rest is unknown.
    assert.deepEqual(risky({ extraArgs }), ["extraArgs"], extraArgs);
  }
  assert.deepEqual(risky({ inputFormat: "markdown+mark-smart" }), []);
  assert.deepEqual(risky({ inputFormat: "reader.lua" }), ["inputFormat"]);
  assert.ok(canOpen("/a/b.PDF"));
  assert.ok(!canOpen("/a/b.command"));
});

test("settings: damaged values fall back to the defaults", () => {
  const d = { a: "x", b: true, list: [] as string[] };
  assert.deepEqual(mergeSettings(d, { a: null, b: "yes", list: {}, other: 1 }), d);
  assert.deepEqual(mergeSettings(d, { a: "y", list: ["1"] }), { a: "y", b: true, list: ["1"] });
  assert.deepEqual(mergeSettings(d, null), d);
  assert.notEqual(mergeSettings(d, null).list, d.list);
});

test("helper files: main.ts does not list the current version as an old one", () => {
  const main = readFileSync(path.join(ROOT, "src", "main.ts"), "utf8");
  assert.ok(!main.includes(createHash("sha256").update(readFileSync(LUA)).digest("hex")));
});

const posix = process.platform !== "win32";

test("runner: cancelling also stops what pandoc started", { skip: !posix && "POSIX only", timeout: 10_000 }, async () => {
  let out = "";
  const h = runPandoc("/bin/sh", ["-c", "sleep 60 & echo $!; wait"], "/", (c) => {
    out += c;
    h.cancel();
  });
  const r = await h.done;
  assert.ok(r.cancelled);
  await new Promise((ok) => setTimeout(ok, 200));
  const state = (() => {
    try {
      return execFileSync("ps", ["-o", "stat=", "-p", out.trim()], { encoding: "utf8" }).trim();
    } catch {
      return "";
    }
  })();
  assert.ok(state === "" || state.startsWith("Z"), `child still running: ${state}`);
});

test("runner: missing program and closed stdin", { timeout: 10_000 }, async () => {
  const r = await runPandoc("/gibt/es/nicht", [], "/", () => {}).done;
  assert.ok(r.launchError);
  if (posix) assert.equal((await runPandoc("/bin/cat", [], "/", () => {}).done).exitCode, 0);
});

function filterToHtml(lines: string[], embeds: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), "gutenpress-"));
  const note = path.join(dir, "note.md");
  const out = path.join(dir, "note.html");
  const meta = path.join(dir, "meta.yaml");
  writeFileSync(note, lines.join("\n") + "\n");
  writeFileSync(meta, buildMetadataYaml("x", embeds)!);
  const cmd = buildCommand(note, opts({ outputPath: out, citeproc: false }), { ...helpers, metadataFile: meta });
  execFileSync(cmd.executable, cmd.args, { cwd: dir, stdio: "pipe" });
  return readFileSync(out, "utf8");
}

test("e2e: comments inside formatting, quotation marks and footnotes", { skip: !pandoc && "pandoc missing" }, () => {
  const html = filterToHtml(['**fett %%geheim1%% bleibt1** "Zitat %%geheim2" geheim3%% bleibt2[^1]', "", "[^1]: Fuß %%geheim4%% bleibt3"]);
  assert.doesNotMatch(html, /geheim/);
  for (const x of ["bleibt1", "bleibt2", "bleibt3"]) assert.ok(html.includes(x), x);
});

test("e2e: a comment that contains a list ends where it ends", { skip: !pandoc && "pandoc missing" }, () => {
  const html = filterToHtml(["Vorher.", "", "%%", "", "- geheim1", "- geheim2", "%%", "", "Nachher.", "", "- Punkt"]);
  assert.doesNotMatch(html, /geheim/);
  assert.match(html, /Nachher/);
  assert.match(html, /Punkt/);
});

test("e2e: block IDs in lists, callout variants, images found by Obsidian", { skip: !pandoc && "pandoc missing" }, () => {
  const html = filterToHtml(["- Punkt ^abc123", "- zwei", "", "> [!info|breit]- Titel", "> Inhalt", "", "![x](Bild%201.png)"], {
    "Bild 1.png": "/v/a`b/Bild 1.png",
  });
  assert.doesNotMatch(html, /abc123|\[!info/);
  assert.match(html, /<strong>Titel<\/strong>/);
  assert.match(html, /src="\/v\/a(`|%60)b\/Bild(%20| )1\.png"/);
});
