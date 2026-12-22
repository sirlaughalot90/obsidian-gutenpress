import { FileSystemAdapter, MarkdownView, Notice, Plugin, TFile, debounce } from "obsidian";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { t } from "./i18n";
import { ExportModal } from "./modal";
import { DEFAULT_SETTINGS, GutenPressSettingTab, INPUT_FORMAT, OLD_INPUT_FORMATS, type GutenPressSettings } from "./settings";
import { OUTPUT_FORMATS, PDF_ENGINES, mergeSettings } from "./pipeline";
import obsidianSyntaxLua from "../assets/obsidian-syntax.lua";
import latexAltLua from "../assets/latex-alt-compat.lua";
import latexAltTex from "../assets/latex-alt-compat.tex";
import headerLua from "../assets/latex-header.lua";
import { shell } from "electron";

const HELPERS = {
  obsidianFilter: { file: "obsidian-syntax.lua", content: obsidianSyntaxLua },
  latexAltFilter: { file: "latex-alt-compat.lua", content: latexAltLua },
  latexAltHeader: { file: "latex-alt-compat.tex", content: latexAltTex },
  headerFilter: { file: "latex-header.lua", content: headerLua },
  // run/metadata.yaml is rewritten on every run: keep it out of vault git repositories.
  gitignore: { file: ".gitignore", content: "run/\n" },
} as const;

/**
 * SHA-256 of helper files as earlier versions shipped them. A file that still has one of
 * these contents was never edited, so it is replaced by the current version; edited files
 * are left alone. Add the old hash here whenever a helper file changes.
 */
const SHIPPED_BEFORE: Partial<Record<keyof typeof HELPERS, string[]>> = {
  obsidianFilter: [
    "d6f00e1680147a6b2c3456cae9be642eed1b0f9fdb4d8bb3f9047c6b97b92d27", // 1.0.0 – 1.1.0
    "cf63d5337c741c845edf9a2e399124638489abbf26e1429c2fdc9aee5105885a", // 1.2.0
  ],
};

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export default class GutenPressPlugin extends Plugin {
  declare settings: GutenPressSettings;
  /** For text fields: one write after typing instead of one per key. */
  readonly saveSoon = debounce(() => void this.saveSettings(), 500, true);

  async onload() {
    await this.loadSettings();
    this.ensureHelpers();

    this.addCommand({
      id: "export-current-note",
      name: t("cmdExport"),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) new ExportModal(this.app, this, file).open();
        return true;
      },
    });

    this.addCommand({
      id: "open-obsidian-syntax-filter",
      name: t("cmdOpenFilter"),
      callback: () => {
        if (this.ensureHelpers()) this.openPath(this.helperPaths().obsidianFilter);
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        menu.addItem((item) =>
          item
            .setTitle(t("menuExport"))
            .setIcon("printer")
            .onClick(() => new ExportModal(this.app, this, file).open())
        );
      })
    );

    this.addSettingTab(new GutenPressSettingTab(this.app, this));
  }

  onunload() {
    this.saveSoon.run();
  }

  async loadSettings() {
    this.settings = mergeSettings(DEFAULT_SETTINGS, await this.loadData());
    if (!OUTPUT_FORMATS.includes(this.settings.outputFormat)) this.settings.outputFormat = DEFAULT_SETTINGS.outputFormat;
    if (!PDF_ENGINES.includes(this.settings.pdfEngine)) this.settings.pdfEngine = DEFAULT_SETTINGS.pdfEngine;
    // An unchanged old default follows the new default; a value the user typed stays.
    if (OLD_INPUT_FORMATS.includes(this.settings.inputFormat)) {
      this.settings.inputFormat = INPUT_FORMAT;
      await this.saveSettings();
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /** Fingerprint of a note value; the folder counts because relative paths depend on it. */
  private approvalKey(file: TFile, option: string, value: string): string {
    return sha256(JSON.stringify([file.parent?.path ?? "", option, value]));
  }

  isApproved(file: TFile, option: string, value: string): boolean {
    return this.settings.approved.includes(this.approvalKey(file, option, value));
  }

  async approve(file: TFile, values: Array<[option: string, value: string]>) {
    if (values.length === 0) return;
    const keys = values.map(([option, value]) => this.approvalKey(file, option, value));
    this.settings.approved = [...new Set([...this.settings.approved, ...keys])];
    await this.saveSettings();
  }

  /** Obsidian saves with a delay; pandoc reads the file, so write open changes first. */
  async saveOpenEditors(file: TFile) {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView && leaf.view.file === file) await leaf.view.save();
    }
  }

  vaultBasePath(): string {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) throw new Error(t("needsLocalVault"));
    return adapter.getBasePath();
  }

  pluginDir(): string {
    const rel = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    return path.join(this.vaultBasePath(), rel);
  }

  helperPaths() {
    const dir = this.pluginDir();
    return {
      obsidianFilter: path.join(dir, HELPERS.obsidianFilter.file),
      latexAltFilter: path.join(dir, HELPERS.latexAltFilter.file),
      latexAltHeader: path.join(dir, HELPERS.latexAltHeader.file),
      headerFilter: path.join(dir, HELPERS.headerFilter.file),
    };
  }

  /**
   * Creates the helper files in the plugin folder if they are missing, and updates files that
   * are still exactly as an earlier version shipped them. Edited files are never overwritten,
   * so your own changes to the Lua filter survive updates.
   */
  ensureHelpers(): boolean {
    try {
      const dir = this.pluginDir();
      mkdirSync(dir, { recursive: true });
      for (const [key, h] of Object.entries(HELPERS) as Array<[keyof typeof HELPERS, (typeof HELPERS)[keyof typeof HELPERS]]>) {
        const p = path.join(dir, h.file);
        if (!existsSync(p)) {
          writeFileSync(p, h.content, "utf8");
          continue;
        }
        const old = SHIPPED_BEFORE[key];
        if (old?.includes(sha256(readFileSync(p, "utf8")))) writeFileSync(p, h.content, "utf8");
      }
      return true;
    } catch (e) {
      console.error("GutenPress: helper files", e);
      new Notice(t("helpersFailed"));
      return false;
    }
  }

  openPath(p: string) {
    void shell.openPath(p).then((error) => {
      if (error) new Notice(error);
    });
  }

  revealPath(p: string) {
    shell.showItemInFolder(p);
  }
}
