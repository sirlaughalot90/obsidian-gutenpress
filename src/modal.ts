import { App, Modal, Notice, Setting, TFile, getLinkpath, normalizePath } from "obsidian";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import type GutenPressPlugin from "./main";
import { problemText, t } from "./i18n";
import {
  OUTPUT_FORMATS,
  PDF_ENGINES,
  YAML_KEYS,
  applies,
  buildCommand,
  buildMetadataYaml,
  needsHeaderFilter,
  parseLatexLines,
  parseManualCommand,
  toShellCommand,
  withExtension,
  type BuiltCommand,
  type ExportOptions,
  type ManualCommand,
  type OutputFormat,
  type PdfEngine,
  type YamlValues,
} from "./pipeline";
import { ADVANCED, CITATION, FORMAT, LATE_FILTERS, PAGE, PROCESSING, STRUCTURE, addControl, fieldDesc, fieldName, type Field as SwitchField } from "./fields";
import { runPandoc, type RunHandle } from "./runner";
import type { GutenPressSettings } from "./settings";

type Origin = "default" | "yaml" | "note";
type Field = keyof ExportOptions;

/** Fields that may be stored in the note's frontmatter under `gutenpress`. */
const NOTE_KEYS: Field[] = [
  "inputFormat", "pdfEngine", "obsidianSyntax", "latexAltCompat", "crossRefEnabled", "crossRefPath",
  "citeproc", "bibliography", "csl", "referenceSectionTitle", "filters", "extraArgs", "pandocPath",
  ...[...STRUCTURE, ...PAGE, ...CITATION, ...FORMAT, ...PROCESSING, LATE_FILTERS, ...ADVANCED].map((f) => f.key),
];

export class ExportModal extends Modal {
  private opts!: ExportOptions;
  private origin: Partial<Record<Field, Origin>> = {};
  private format!: OutputFormat;
  private defaultOutput!: string;
  private readonly vaultBase: string;
  private readonly inputAbs: string;
  private readonly noteDir: string;
  private embeds: Record<string, string> = {};
  private unresolvedEmbeds: string[] = [];
  private yamlRefTitle: string | null = null;
  /** Hand-edited command line; null = the command follows the fields. */
  private manual: string | null = null;
  /** What the note's YAML sets itself; not repeated on the command line. */
  private yaml: YamlValues = {};
  /** Rows of options that only work for some output formats. */
  private rows: Array<[Field, Setting]> = [];
  private sections: Array<[HTMLElement, Field[]]> = [];

  private commandEl!: HTMLTextAreaElement;
  private commandInfoEl!: HTMLElement;
  private resetBtn!: HTMLButtonElement;
  private problemsEl!: HTMLElement;
  private overwriteEl!: HTMLElement;
  private runBtn!: HTMLButtonElement;
  private cancelBtn!: HTMLButtonElement;
  private logEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private resultEl!: HTMLElement;
  private running: RunHandle | null = null;

  constructor(
    app: App,
    private plugin: GutenPressPlugin,
    private file: TFile
  ) {
    super(app);
    this.vaultBase = plugin.vaultBasePath();
    this.inputAbs = path.join(this.vaultBase, file.path);
    this.noteDir = path.dirname(this.inputAbs);
  }

  // ---------------------------------------------------------------- values

  private resolveOptions() {
    const s: GutenPressSettings = this.plugin.settings;
    const cache = this.app.metadataCache.getFileCache(this.file);
    const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
    const note = (typeof fm.gutenpress === "object" && fm.gutenpress !== null ? fm.gutenpress : {}) as Record<string, unknown>;

    const o: ExportOptions = {
      pandocPath: s.pandocPath,
      inputFormat: s.inputFormat,
      outputPath: "",
      pdfEngine: s.pdfEngine,
      obsidianSyntax: s.obsidianSyntax,
      latexAltCompat: s.latexAltCompat,
      crossRefEnabled: s.crossRefEnabled,
      crossRefPath: s.crossRefPath,
      citeproc: s.citeproc,
      bibliography: s.bibliography,
      csl: s.csl,
      referenceSectionTitle: s.referenceSectionTitle,
      filters: s.filters,
      filtersAfterCiteproc: s.filtersAfterCiteproc,
      extraArgs: s.extraArgs,
      toc: s.toc,
      tocDepth: s.tocDepth,
      numberSections: s.numberSections,
      topLevelDivision: s.topLevelDivision,
      papersize: s.papersize,
      geometry: s.geometry,
      fontsize: s.fontsize,
      documentclass: s.documentclass,
      linestretch: s.linestretch,
      lang: s.lang,
      colorlinks: s.colorlinks,
      latexPackages: s.latexPackages,
      linkCitations: s.linkCitations,
      referenceDoc: s.referenceDoc,
      embedResources: s.embedResources,
      css: s.css,
      template: s.template,
      defaultsFile: s.defaultsFile,
      resourcePath: s.resourcePath,
      verbose: s.verbose,
    };
    for (const k of Object.keys(o) as Field[]) this.origin[k] = "default";

    // pandoc's own YAML fields. We pass them explicitly so the command is complete
    // (a --bibliography on the command line would otherwise override the YAML).
    // bibliography may be a list; it becomes one file per line.
    for (const key of ["bibliography", "csl"] as const) {
      const raw = fm[key];
      const list = (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === "string" && v.trim() !== "");
      if (list.length === 0 || (key === "csl" && list.length > 1)) continue;
      o[key] = list.map((v) => (path.isAbsolute(v) ? v : path.join(this.noteDir, v))).join("\n");
      this.origin[key] = "yaml";
    }
    if (typeof fm["reference-section-title"] === "string") this.yamlRefTitle = fm["reference-section-title"];

    this.yaml = {};
    for (const [k, key] of Object.entries(YAML_KEYS) as Array<[keyof YamlValues, string]>) {
      const raw = fm[key];
      let v: string | boolean;
      if (typeof o[k] === "boolean") {
        if (typeof raw !== "boolean") continue;
        v = raw;
      } else if (typeof raw === "string" || typeof raw === "number") v = String(raw);
      else if (Array.isArray(raw)) v = raw.join(",");
      else continue;
      this.yaml[k] = v;
      Object.assign(o, { [k]: v });
      this.origin[k] = "yaml";
    }

    // GutenPress values stored in this note.
    for (const k of NOTE_KEYS) {
      if (!(k in note)) continue;
      const v = note[k];
      const cur = o[k];
      if (typeof cur === "boolean" && typeof v === "boolean") (o[k] as boolean) = v;
      else if (typeof cur === "string" && (typeof v === "string" || typeof v === "number")) (o[k] as string) = String(v);
      else continue;
      this.origin[k] = "note";
    }
    if (!PDF_ENGINES.includes(o.pdfEngine)) o.pdfEngine = "auto";

    this.format = s.outputFormat;
    if (typeof note.format === "string" && (OUTPUT_FORMATS as readonly string[]).includes(note.format)) {
      this.format = note.format as OutputFormat;
    }
    const folder = s.outputFolder.trim() || this.noteDir;
    this.defaultOutput = path.join(folder, this.file.basename + "." + this.format);
    if (typeof note.output === "string" && note.output.trim()) {
      o.outputPath = path.isAbsolute(note.output) ? note.output : path.join(this.noteDir, note.output);
      this.origin.outputPath = "note";
    } else {
      o.outputPath = this.defaultOutput;
    }

    if (typeof note.command === "string" && note.command.trim()) this.manual = note.command;

    // Embeds via Obsidian's own link resolution (finds files anywhere in the vault).
    for (const e of cache?.embeds ?? []) {
      const dest = this.app.metadataCache.getFirstLinkpathDest(getLinkpath(e.link), this.file.path);
      if (dest) this.embeds[e.link] = path.join(this.vaultBase, normalizePath(dest.path));
      else this.unresolvedEmbeds.push(e.link);
    }

    this.opts = o;
  }

  private metadataPath(): string {
    return path.join(this.plugin.pluginDir(), "run", "metadata.yaml");
  }

  private metadataContent(): string | null {
    const title = this.opts.citeproc ? this.opts.referenceSectionTitle : null;
    const embeds = this.opts.obsidianSyntax ? this.embeds : {};
    return buildMetadataYaml(title, embeds, this.headerBlocks());
  }

  private headerBlocks(): string[] {
    if (!needsHeaderFilter(this.opts)) return [];
    const blocks = parseLatexLines(this.opts.latexPackages);
    if (this.opts.latexAltCompat && applies("latexAltCompat", this.opts.outputPath)) {
      const file = this.plugin.helperPaths().latexAltHeader;
      if (existsSync(file)) blocks.push(readFileSync(file, "utf8"));
    }
    return blocks.length ? [blocks.join("\n")] : [];
  }

  private command(): BuiltCommand {
    return buildCommand(
      this.inputAbs,
      this.opts,
      { ...this.plugin.helperPaths(), metadataFile: this.metadataContent() ? this.metadataPath() : null },
      this.noteDir,
      this.yaml
    );
  }

  /** What actually runs: the hand-edited line if there is one, else the generated command. */
  private effective(): ManualCommand {
    if (this.manual !== null) {
      return parseManualCommand(this.manual, this.inputAbs, this.opts.pandocPath, this.noteDir);
    }
    const cmd = this.command();
    const out = this.opts.outputPath.trim();
    return { ...cmd, cwd: this.noteDir, output: out ? path.resolve(this.noteDir, out) : null, added: [] };
  }

  // ---------------------------------------------------------------- UI

  onOpen() {
    this.resolveOptions();
    const { contentEl, modalEl } = this;
    modalEl.addClass("gutenpress-modal");
    contentEl.empty();
    this.rows = [];
    this.sections = [];
    this.setTitle(`GutenPress · ${this.file.basename}`);

    contentEl.createEl("p", { cls: "gutenpress-hint", text: t("dialogHint") });

    // output
    this.section(t("hOutput"));
    let outputInput: HTMLInputElement | null = null;
    new Setting(contentEl).setName(t("formatName")).addDropdown((d) => {
      for (const f of OUTPUT_FORMATS) d.addOption(f, f);
      d.setValue(this.format).onChange((v) => {
        this.format = v as OutputFormat;
        this.opts.outputPath = withExtension(this.opts.outputPath, this.format);
        this.defaultOutput = withExtension(this.defaultOutput, this.format);
        if (outputInput) outputInput.value = this.opts.outputPath;
        this.refresh();
      });
    });
    this.textField(t("outputFileName"), "outputPath", (el) => (outputInput = el));
    this.overwriteEl = contentEl.createDiv({ cls: "gutenpress-overwrite" });
    new Setting(contentEl)
      .setName(t("engineName"))
      .setDesc(this.badge("pdfEngine"))
      .addDropdown((d) => {
        for (const e of PDF_ENGINES) d.addOption(e, e);
        d.setValue(this.opts.pdfEngine).onChange((v) => ((this.opts.pdfEngine = v as PdfEngine), this.refresh()));
      });

    this.switchSection(t("hStructure"), STRUCTURE);
    this.switchSection(t("hPage"), PAGE);
    this.switchSection(t("hFormat"), FORMAT);

    // citations
    this.section(t("hCitations"));
    this.toggleField(t("citeprocName"), "citeproc");
    this.areaField(t("bibName"), "bibliography", t("bibInline"));
    this.textField(t("cslName"), "csl");
    this.textField(
      t("refTitleName"),
      "referenceSectionTitle",
      undefined,
      this.yamlRefTitle !== null ? t("refTitleYamlWins", this.yamlRefTitle) : undefined
    );

    CITATION.forEach((f) => this.switchField(f));

    // processing
    this.section(t("hProcessing"));
    const resolved = Object.keys(this.embeds).length;
    const embedInfo =
      resolved + this.unresolvedEmbeds.length > 0
        ? t("embedsInfo", resolved) + (this.unresolvedEmbeds.length ? t("embedsMissing", this.unresolvedEmbeds.join(", ")) : "")
        : "";
    this.toggleField(t("syntaxToggle"), "obsidianSyntax", embedInfo).addExtraButton((b) =>
      b
        .setIcon("file-code")
        .setTooltip(t("openFilterTooltip"))
        .onClick(() => this.plugin.openPath(this.plugin.helperPaths().obsidianFilter))
    );
    this.toggleField(t("crossrefName"), "crossRefEnabled");
    this.rows.push(["latexAltCompat", this.toggleField(t("altToggle"), "latexAltCompat")]);
    this.textField(t("inputFormatToggle"), "inputFormat");
    PROCESSING.forEach((f) => this.switchField(f));

    // advanced
    this.section(t("hAdvanced"));
    this.areaField(t("filtersName"), "filters", t("filtersInline"));
    this.switchField(LATE_FILTERS);
    ADVANCED.forEach((f) => this.switchField(f));
    this.textField(t("extraArgsName"), "extraArgs");
    this.textField(t("pandocName"), "pandocPath");

    // command
    this.section(t("hCommand"));
    contentEl.createDiv({ cls: "gutenpress-hint", text: t("commandEditHint") });
    this.commandEl = contentEl.createEl("textarea", { cls: "gutenpress-command" });
    this.commandEl.rows = 6;
    this.commandEl.spellcheck = false;
    this.commandEl.addEventListener("input", () => {
      this.manual = this.commandEl.value;
      this.refresh();
    });
    this.commandInfoEl = contentEl.createDiv({ cls: "gutenpress-command-info" });
    this.problemsEl = contentEl.createDiv({ cls: "gutenpress-problems" });

    const buttons = new Setting(contentEl);
    buttons.addButton((b) => {
      this.resetBtn = b.buttonEl;
      b.setButtonText(t("commandReset")).onClick(() => {
        this.manual = null;
        this.refresh();
      });
    });
    buttons.addButton((b) =>
      b.setButtonText(t("copyCommand")).onClick(async () => {
        await navigator.clipboard.writeText(this.shellCommandForCopy());
        new Notice(t("commandCopied"));
      })
    );
    buttons.addButton((b) => b.setButtonText(t("saveToNote")).onClick(() => void this.saveToNote()));
    buttons.addButton((b) => {
      this.cancelBtn = b.buttonEl;
      b.setButtonText(t("cancelRun")).onClick(() => this.running?.cancel());
      b.buttonEl.hide();
    });
    buttons.addButton((b) => {
      this.runBtn = b.buttonEl;
      b.setCta()
        .setButtonText(t("export"))
        .onClick(() => void this.run());
    });

    // log
    this.statusEl = contentEl.createDiv({ cls: "gutenpress-status" });
    this.resultEl = contentEl.createDiv();
    this.logEl = contentEl.createEl("pre", { cls: "gutenpress-log" });
    this.logEl.hide();

    this.scope.register(["Mod"], "Enter", () => {
      void this.run();
      return false;
    });

    this.refresh();
  }

  onClose() {
    this.running?.cancel();
    this.contentEl.empty();
  }

  private section(title: string) {
    new Setting(this.contentEl).setHeading().setName(title);
  }

  private switchSection(title: string, fields: SwitchField[]) {
    const heading = new Setting(this.contentEl).setHeading().setName(title);
    this.sections.push([heading.settingEl, fields.map((f) => f.key)]);
    fields.forEach((f) => this.switchField(f));
  }

  private switchField(f: SwitchField) {
    const row = new Setting(this.contentEl).setName(fieldName(f.key)).setDesc(this.badge(f.key) + " · " + fieldDesc(f.key));
    addControl(row, f, this.opts[f.key], (v) => {
      Object.assign(this.opts, { [f.key]: v });
      this.refresh();
    });
    this.rows.push([f.key, row]);
  }

  private badge(field: Field): string {
    const o = this.origin[field] ?? "default";
    return o === "yaml" ? t("originYaml") : o === "note" ? t("originNote") : t("originDefault");
  }

  private textField(name: string, field: Field, capture?: (el: HTMLInputElement) => void, extraDesc?: string) {
    return new Setting(this.contentEl)
      .setName(name)
      .setDesc(this.badge(field) + (extraDesc ? " · " + extraDesc : ""))
      .addText((tc) => {
        tc.setValue(String(this.opts[field])).onChange((v) => {
          (this.opts[field] as string) = v;
          this.refresh();
        });
        tc.inputEl.addClass("gutenpress-wide");
        capture?.(tc.inputEl);
      });
  }

  private areaField(name: string, field: Field, extraDesc: string) {
    return new Setting(this.contentEl)
      .setName(name)
      .setDesc(this.badge(field) + extraDesc)
      .addTextArea((ta) => {
        ta.setValue(String(this.opts[field])).onChange((v) => {
          (this.opts[field] as string) = v;
          this.refresh();
        });
        ta.inputEl.rows = 2;
        ta.inputEl.addClass("gutenpress-mono");
      });
  }

  private toggleField(name: string, field: Field, extraDesc = "") {
    return new Setting(this.contentEl)
      .setName(name)
      .setDesc(this.badge(field) + extraDesc)
      .addToggle((tg) =>
        tg.setValue(Boolean(this.opts[field])).onChange((v) => {
          (this.opts[field] as boolean) = v;
          this.refresh();
        })
      );
  }

  private shellCommandForCopy(): string {
    if (this.manual !== null) return this.manual;
    const cmd = this.command();
    const meta = this.metadataContent();
    const lines: string[] = [];
    if (meta) {
      // Makes the copied command reproducible outside Obsidian.
      lines.push(`mkdir -p ${JSON.stringify(path.dirname(this.metadataPath()))}`);
      lines.push(`cat > ${JSON.stringify(this.metadataPath())} <<'GUTENPRESS_META'\n${meta}GUTENPRESS_META`);
    }
    lines.push(toShellCommand(cmd, this.noteDir));
    return lines.join("\n");
  }

  private refresh() {
    const target = this.opts.outputPath;
    for (const [field, row] of this.rows) row.settingEl.toggle(applies(field, target));
    for (const [heading, fields] of this.sections) heading.toggle(fields.some((f) => applies(f, target)));
    const cmd = this.effective();
    // Never overwrite what the user is typing; follow the fields only while not hand-edited.
    if (this.manual === null) this.commandEl.value = toShellCommand(cmd, this.noteDir);
    this.commandEl.toggleClass("is-manual", this.manual !== null);
    this.resetBtn.toggle(this.manual !== null);
    this.commandInfoEl.empty();
    if (this.manual !== null) {
      this.commandInfoEl.createDiv({ text: t("commandManual") });
      if (cmd.added.length) this.commandInfoEl.createDiv({ text: t("commandAdded", cmd.added.join(", ")) });
    }

    this.problemsEl.empty();
    for (const p of cmd.problems) this.problemsEl.createDiv({ text: "⚠ " + problemText(p) });

    const out = cmd.output;
    const exists = out !== null && existsSync(out);
    this.overwriteEl.setText(exists ? t("overwriteWarning", path.basename(out)) : "");
    this.overwriteEl.toggleClass("is-active", exists);
    if (!this.running) {
      this.runBtn.setText(exists ? t("overwriteExport") : t("export"));
      this.runBtn.toggleClass("mod-warning", exists);
      this.runBtn.toggleClass("mod-cta", !exists);
      this.runBtn.disabled = cmd.problems.length > 0;
    }
  }

  // ---------------------------------------------------------------- actions

  private async saveToNote() {
    const s = this.plugin.settings as unknown as Record<string, unknown>;
    const diff: Record<string, unknown> = {};
    for (const k of NOTE_KEYS) {
      const fromYaml = this.yaml[k as keyof YamlValues];
      if (fromYaml !== undefined) {
        if (this.opts[k] !== fromYaml) diff[k] = this.opts[k];
        continue;
      }
      if (this.origin[k] === "yaml") continue; // stays in the note's pandoc field
      if (this.opts[k] !== s[k]) diff[k] = this.opts[k];
    }
    if (this.format !== this.plugin.settings.outputFormat) diff.format = this.format;
    if (this.opts.outputPath.trim() !== this.defaultOutput) {
      const rel = path.relative(this.noteDir, this.opts.outputPath.trim());
      diff.output = rel.startsWith("..") || path.isAbsolute(rel) ? this.opts.outputPath.trim() : rel;
    }
    if (this.manual !== null) diff.command = this.manual;
    await this.app.fileManager.processFrontMatter(this.file, (fm: Record<string, unknown>) => {
      if (Object.keys(diff).length === 0) delete fm.gutenpress;
      else fm.gutenpress = diff;
    });
    const keys = Object.keys(diff).map((k) => (k === "command" ? t("savedCommand") : k));
    new Notice(keys.length === 0 ? t("savedNone") : t("savedKeys", keys.join(", ")));
  }

  private async run() {
    if (this.running) return;
    const cmd = this.effective();
    if (cmd.problems.length > 0) return;

    const out = cmd.output;
    this.statusEl.removeClass("is-error");
    if (out !== null && !existsSync(path.dirname(out))) {
      this.statusEl.setText(t("outputDirMissing", path.dirname(out)));
      this.statusEl.addClass("is-error");
      return;
    }
    if (!this.plugin.ensureHelpers()) {
      this.statusEl.setText(t("helpersMissing"));
      this.statusEl.addClass("is-error");
      return;
    }
    const meta = this.metadataContent();
    if (meta) {
      mkdirSync(path.dirname(this.metadataPath()), { recursive: true });
      writeFileSync(this.metadataPath(), meta, "utf8");
    }

    this.logEl.empty();
    this.logEl.show();
    this.resultEl.empty();
    this.logEl.createSpan({ cls: "gutenpress-log-cmd", text: "$ " + toShellCommand(cmd, cmd.cwd) + "\n\n" });
    this.statusEl.setText(t("running"));
    this.runBtn.disabled = true;
    this.runBtn.setText(t("runningButton"));
    this.cancelBtn.show();

    let gotOutput = false;
    this.running = runPandoc(cmd.executable, cmd.args, cmd.cwd, (chunk, stream) => {
      gotOutput = true;
      this.logEl.createSpan({ text: chunk, cls: stream === "stderr" ? "gutenpress-log-err" : "" });
      this.logEl.scrollTop = this.logEl.scrollHeight;
    });
    const r = await this.running.done;
    this.running = null;
    this.cancelBtn.hide();

    const secs = (r.ms / 1000).toFixed(1);
    const failed = !r.cancelled && (r.launchError !== null || r.exitCode !== 0);
    if (r.launchError) {
      this.statusEl.setText(t("launchFailed", r.launchError));
    } else if (r.cancelled) {
      this.statusEl.setText(t("cancelledAfter", secs));
    } else if (r.exitCode === 0) {
      this.statusEl.setText(t("doneIn", secs, out ?? "stdout"));
      if (out !== null) {
        new Setting(this.resultEl)
          .addButton((b) => b.setButtonText(t("open")).onClick(() => this.plugin.openPath(out)))
          .addButton((b) => b.setButtonText(t("reveal")).onClick(() => this.plugin.revealPath(out)));
      }
      if (!gotOutput) this.logEl.createSpan({ text: t("noOutput") });
    } else {
      this.statusEl.setText(t("failedExit", String(r.exitCode ?? r.signal), secs));
    }
    this.statusEl.toggleClass("is-error", failed);
    this.refresh();
  }
}
