import { FileSystemAdapter, Notice, Plugin, TFile } from "obsidian";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { t } from "./i18n";
import { ExportModal } from "./modal";
import { DEFAULT_SETTINGS, GutenPressSettingTab, type GutenPressSettings } from "./settings";
import obsidianSyntaxLua from "../assets/obsidian-syntax.lua";
import latexAltLua from "../assets/latex-alt-compat.lua";
import latexAltTex from "../assets/latex-alt-compat.tex";

const HELPERS = {
  obsidianFilter: { file: "obsidian-syntax.lua", content: obsidianSyntaxLua },
  latexAltFilter: { file: "latex-alt-compat.lua", content: latexAltLua },
  latexAltHeader: { file: "latex-alt-compat.tex", content: latexAltTex },
  // run/metadata.yaml is rewritten on every run: keep it out of vault git repositories.
  gitignore: { file: ".gitignore", content: "run/\n" },
} as const;

interface ElectronShell {
  shell: { openPath(p: string): Promise<string>; showItemInFolder(p: string): void };
}
function electron(): ElectronShell {
  // Electron is available to desktop-only plugins.
  return require("electron") as ElectronShell;
}

export default class GutenPressPlugin extends Plugin {
  declare settings: GutenPressSettings;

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

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<GutenPressSettings> | null);
  }

  async saveSettings() {
    await this.saveData(this.settings);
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
    };
  }

  /**
   * Creates the helper files in the plugin folder if they are missing. Existing files are
   * never overwritten, so your own edits to the Lua filter survive updates.
   */
  ensureHelpers(): boolean {
    try {
      const dir = this.pluginDir();
      mkdirSync(dir, { recursive: true });
      for (const h of Object.values(HELPERS)) {
        const p = path.join(dir, h.file);
        if (!existsSync(p)) writeFileSync(p, h.content, "utf8");
      }
      return true;
    } catch (e) {
      console.error("GutenPress: helper files", e);
      new Notice(t("helpersFailed"));
      return false;
    }
  }

  openPath(p: string) {
    void electron().shell.openPath(p);
  }

  revealPath(p: string) {
    electron().shell.showItemInFolder(p);
  }
}
