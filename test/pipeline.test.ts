// Run with: npm test   (Node >= 23 runs TypeScript directly)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import {
  buildCommand,
  buildMetadataYaml,
  parseArgumentString,
  parseFilters,
  findExecutable,
  shellQuote,
  withExtension,
  type ExportOptions,
} from "../src/pipeline.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const LUA = path.join(ROOT, "assets", "obsidian-syntax.lua");

function opts(over: Partial<ExportOptions> = {}): ExportOptions {
  return {
    pandocPath: "",
    inputFormat: "markdown+wikilinks_title_after_pipe+mark",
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
    extraArgs: "",
    ...over,
  };
}

const helpers = {
  obsidianFilter: LUA,
  latexAltFilter: "/x/alt.lua",
  latexAltHeader: "/x/alt.tex",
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

test("helpers", () => {
  assert.equal(withExtension("/a/b.pdf", "docx"), "/a/b.docx");
  assert.equal(shellQuote("/a b/it's"), `'/a b/it'\\''s'`);
  assert.equal(shellQuote("--toc"), "--toc");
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
