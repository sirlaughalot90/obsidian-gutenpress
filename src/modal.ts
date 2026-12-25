import { App, Modal, Notice, Setting, TFile, debounce, getLinkpath, normalizePath } from "obsidian";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
  canOpen,
  cleanPath,
  isUrl,
  metadataShellLines,
  needsHeaderFilter,
  outputName,
  parseLatexLines,
  parseManualCommand,
  riskyOptions,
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
import { LogView } from "./log";
import { OPTION_KEYS } from "./settings";

type Origin = "default" | "yaml" | "note";
type Field = keyof ExportOptions;

export class ExportModal extends Modal {
  private opts!: ExportOptions;
  private origin: Partial<Record<Field, Origin>> = {};
  /** Values without the note's `gutenpress` key: plugin defaults and pandoc's YAML fields. */
  private base!: ExportOptions;
  /** What the note's `gutenpress` key sets, including `command`. */
  private noteValues: Record<string, unknown> = {};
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
  private consentEl!: HTMLElement;
  private logEl!: HTMLElement;
  private log!: LogView;
  private statusEl!: HTMLElement;
  private resultEl!: HTMLElement;
  private running: RunHandle | null = null;
  /** From the click on Export until the run has ended. */
  private busy = false;
  /** Existing output file the dialog currently warns about. */
  private warnedOutput: string | null = null;
  private readonly refreshSoon = debounce(() => void this.refresh(), 120, true);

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
    const s = this.plugin.settings;
    const cache = this.app.metadataCache.getFileCache(this.file);
    const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
    const note = (typeof fm.gutenpress === "object" && fm.gutenpress !== null ? fm.gutenpress : {}) as Record<string, unknown>;

    const o = { outputPath: "" } as ExportOptions;
    for (const k of OPTION_KEYS) {
      Object.assign(o, { [k]: s[k] });
      this.origin[k] = "default";
    }

    // pandoc's own YAML fields. We pass them explicitly so the command is complete
    // (a --bibliography on the command line would otherwise override the YAML).
    // bibliography may be a list; it becomes one file per line.
    for (const key of ["bibliography", "csl"] as const) {
      const raw = fm[key];
      const list = (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === "string" && v.trim() !== "");
      if (list.length === 0 || (key === "csl" && list.length > 1)) continue;
      o[key] = list.map((v) => this.yamlFile(v, key === "csl")).join("\n");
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
      else if (Array.isArray(raw)) v = raw.filter((x) => typeof x === "string" || typeof x === "number").join(",");
      else continue;
      this.yaml[k] = v;
      Object.assign(o, { [k]: v });
      this.origin[k] = "yaml";
    }
    this.base = { ...o };

    // GutenPress values stored in this note.
    for (const k of OPTION_KEYS) {
      const v = note[k];
      const text = typeof o[k] === "string" && (typeof v === "string" || typeof v === "number");
      if (!text && !(typeof o[k] === "boolean" && typeof v === "boolean")) continue;
      if (k === "pdfEngine" && !(PDF_ENGINES as readonly unknown[]).includes(v)) continue;
      this.noteValues[k] = text ? String(v) : v;
      Object.assign(o, { [k]: this.noteValues[k] });
      this.origin[k] = "note";
    }

    const output = typeof note.output === "string" ? cleanPath(note.output) : "";
    const isFormat = (f: unknown): f is OutputFormat => (OUTPUT_FORMATS as readonly unknown[]).includes(f);
    // Without a stored format, the stored file name says what it is.
    const fromName = path.extname(output).slice(1).toLowerCase();
    this.format = isFormat(note.format) ? note.format : isFormat(fromName) ? fromName : s.outputFormat;
    this.defaultOutput = this.suggestedOutput();
    o.outputPath = output ? path.resolve(this.noteDir, output) : this.defaultOutput;
    if (output) this.origin.outputPath = "note";

    if (typeof note.command === "string" && note.command.trim()) {
      this.manual = note.command;
      this.noteValues.command = note.command;
    }

    // Embeds via Obsidian's own link resolution (finds files anywhere in the vault).
    for (const e of cache?.embeds ?? []) {
      const dest = this.app.metadataCache.getFirstLinkpathDest(getLinkpath(e.link), this.file.path);
      if (dest) this.embeds[e.link] = path.join(this.vaultBase, normalizePath(dest.path));
      else if (!isUrl(e.link)) this.unresolvedEmbeds.push(e.link);
    }

    this.opts = o;
  }

  /** A file from the note's YAML, relative to the note. */
  private yamlFile(raw: string, mayBeStyleName: boolean): string {
    const p = cleanPath(raw);
    if (isUrl(p)) return p;
    const abs = path.resolve(this.noteDir, p);
    // pandoc also finds CSL styles by name in its own data folder.
    return mayBeStyleName && !/[/\\]/.test(p) && !existsSync(abs) ? p : abs;
  }

  private suggestedOutput(): string {
    const folder = path.resolve(this.noteDir, cleanPath(this.plugin.settings.outputFolder));
    return path.join(folder, outputName(this.file.basename, this.format));
  }

  /**
   * Values from the note that could start other programs and that the user has neither
   * changed in the dialog nor allowed before.
   */
  private needConsent(): Array<[option: string, value: string]> {
    const untouched = OPTION_KEYS.filter((k) => k in this.noteValues && this.opts[k] === this.noteValues[k] && this.opts[k] !== this.base[k]);
    const list: Array<[string, string]> = riskyOptions(this.opts, untouched)
      // A hand-edited command replaces all fields except the path to pandoc.
      .filter((k) => this.manual === null || k === "pandocPath")
      .map((k) => [k, String(this.opts[k])]);
    if (this.manual !== null && this.manual === this.noteValues.command) list.push(["command", this.manual]);
    return list.filter(([k, v]) => !this.plugin.isApproved(this.file, k, v));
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
    const out = cleanPath(this.opts.outputPath);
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
        const wasDefault = this.opts.outputPath.trim() === this.defaultOutput;
        this.defaultOutput = this.suggestedOutput();
        this.opts.outputPath = wasDefault ? this.defaultOutput : withExtension(this.opts.outputPath, this.format);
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
      this.refreshSoon();
    });
    this.commandInfoEl = contentEl.createDiv({ cls: "gutenpress-command-info" });
    this.consentEl = contentEl.createDiv({ cls: "gutenpress-consent" });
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
        try {
          await navigator.clipboard.writeText(this.shellCommandForCopy());
          new Notice(t("commandCopied"));
        } catch (e) {
          this.fail(e);
        }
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
    this.log = new LogView(this.logEl, t("logTrimmed"));

    this.scope.register(["Mod"], "Enter", () => {
      void this.run();
      return false;
    });

    this.refresh();
  }

  onClose() {
    this.refreshSoon.cancel();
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
      this.refreshSoon();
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
          this.refreshSoon();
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
          this.refreshSoon();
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
          this.refreshSoon();
        })
      );
  }

  private shellCommandForCopy(): string {
    if (this.manual !== null) return this.manual;
    const cmd = this.command();
    const meta = this.metadataContent();
    const command = toShellCommand(cmd, this.noteDir);
    if (!meta) return command;
    // Makes the copied command reproducible outside Obsidian. Windows shells have no
    // here-documents, so there the file itself is written.
    if (process.platform !== "win32") return metadataShellLines(this.metadataPath(), meta) + command;
    this.writeMetadata(meta);
    return command;
  }

  private writeMetadata(content: string) {
    mkdirSync(path.dirname(this.metadataPath()), { recursive: true });
    writeFileSync(this.metadataPath(), content, "utf8");
  }

  private fail(e: unknown) {
    console.error("GutenPress", e);
    this.setStatus(t("unexpected", e instanceof Error ? e.message : String(e)), true);
  }

  private setStatus(text: string, error = false) {
    this.statusEl.setText(text);
    this.statusEl.toggleClass("is-error", error);
  }

  /** Brings the dialog up to date and returns what would run now. */
  private refresh(): ManualCommand {
    this.refreshSoon.cancel();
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

    const consent = this.needConsent();
    this.consentEl.empty();
    if (consent.length > 0) {
      this.consentEl.createDiv({ text: t("consentText") });
      this.consentEl.createEl("pre", { text: consent.map(([k, v]) => `${k}: ${v}`).join("\n") });
      new Setting(this.consentEl).addButton((b) =>
        b.setButtonText(t("consentAllow")).onClick(async () => {
          await this.plugin.approve(this.file, consent);
          this.refresh();
        })
      );
    }

    const out = cmd.output;
    const exists = out !== null && existsSync(out);
    this.warnedOutput = exists ? out : null;
    this.overwriteEl.setText(exists ? t("overwriteWarning", path.basename(out)) : "");
    this.overwriteEl.toggleClass("is-active", exists);
    if (!this.busy) {
      this.runBtn.setText(exists ? t("overwriteExport") : t("export"));
      this.runBtn.toggleClass("mod-warning", exists);
      this.runBtn.toggleClass("mod-cta", !exists);
      this.runBtn.disabled = cmd.problems.length > 0 || consent.length > 0;
    }
    return cmd;
  }

  // ---------------------------------------------------------------- actions

  private async saveToNote() {
    const diff: Record<string, unknown> = {};
    for (const k of OPTION_KEYS) if (this.opts[k] !== this.base[k]) diff[k] = this.opts[k];
    if (this.format !== this.plugin.settings.outputFormat) diff.format = this.format;
    const typed = cleanPath(this.opts.outputPath);
    if (typed && path.resolve(this.noteDir, typed) !== this.defaultOutput) {
      const rel = path.relative(this.noteDir, typed);
      diff.output = !path.isAbsolute(typed) || rel.startsWith("..") || path.isAbsolute(rel) ? typed : rel;
    }
    if (this.manual !== null) diff.command = this.manual;

    const undecided = this.needConsent().length > 0;
    try {
      await this.app.fileManager.processFrontMatter(this.file, (fm: Record<string, unknown>) => {
        if (Object.keys(diff).length === 0) delete fm.gutenpress;
        else fm.gutenpress = diff;
      });
      this.noteValues = diff;
      // Values the user entered here need no further question, unless one is still open.
      if (!undecided) await this.plugin.approve(this.file, this.needConsent());
    } catch (e) {
      this.fail(e); // e.g. invalid YAML in the note
      return;
    }
    this.refresh();
    const keys = Object.keys(diff).map((k) => (k === "command" ? t("savedCommand") : k));
    new Notice(keys.length === 0 ? t("savedNone") : t("savedKeys", keys.join(", ")));
  }

  private async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.export();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
      this.running = null;
      this.cancelBtn.hide();
      this.refresh();
    }
  }

  private async export() {
    const warned = this.warnedOutput;
    const cmd = this.refresh();
    if (cmd.problems.length > 0 || this.needConsent().length > 0) return;

    const out = cmd.output;
    if (out !== null && this.warnedOutput !== null && this.warnedOutput !== warned) {
      // The file appeared after the last look: show the warning before overwriting.
      this.setStatus(t("overwriteWarning", path.basename(out)), true);
      return;
    }
    if (out !== null && !isDirectory(path.dirname(out))) {
      this.setStatus(t("outputDirMissing", path.dirname(out)), true);
      return;
    }
    if (!this.plugin.ensureHelpers()) {
      this.setStatus(t("helpersMissing"), true);
      return;
    }
    const meta = this.metadataContent();
    if (meta) this.writeMetadata(meta);

    this.runBtn.disabled = true;
    this.runBtn.setText(t("runningButton"));
    await this.plugin.saveOpenEditors(this.file);
    if (!this.contentEl.isConnected) return; // closed in the meantime

    this.log.clear();
    this.logEl.show();
    this.resultEl.empty();
    this.log.append("$ " + toShellCommand(cmd, cmd.cwd) + "\n\n", "gutenpress-log-cmd");
    this.setStatus(t("running"));
    this.cancelBtn.show();

    let gotOutput = false;
    this.running = runPandoc(cmd.executable, cmd.args, cmd.cwd, (chunk, stream) => {
      gotOutput = true;
      this.log.append(chunk, stream === "stderr" ? "gutenpress-log-err" : "");
    });
    const r = await this.running.done;

    const secs = (r.ms / 1000).toFixed(1);
    if (r.launchError) {
      this.setStatus(t("launchFailed", r.launchError), true);
    } else if (r.cancelled) {
      this.setStatus(t("cancelledAfter", secs));
    } else if (r.exitCode === 0) {
      this.setStatus(t("doneIn", secs, out ?? "stdout"));
      if (out !== null) {
        const row = new Setting(this.resultEl);
        if (canOpen(out)) row.addButton((b) => b.setButtonText(t("open")).onClick(() => this.plugin.openPath(out)));
        row.addButton((b) => b.setButtonText(t("reveal")).onClick(() => this.plugin.revealPath(out)));
      }
      if (!gotOutput) this.log.append(t("noOutput"));
    } else {
      this.setStatus(t("failedExit", String(r.exitCode ?? r.signal), secs), true);
    }
    this.log.flush();
  }
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
