import { App, PluginSettingTab, Setting } from "obsidian";
import type GutenPressPlugin from "./main";
import { t } from "./i18n";
import { ADVANCED, CITATION, FORMAT, LATE_FILTERS, PAGE, PROCESSING, STRUCTURE, addControl, fieldDesc, fieldName, type Field } from "./fields";
import { OUTPUT_FORMATS, PDF_ENGINES, findExecutable, type OutputFormat, type PdfEngine } from "./pipeline";

/** Default input format. -pandoc_title_block: a note that starts with a %%comment%% line
 *  would otherwise get that line as its document title. */
export const INPUT_FORMAT = "markdown+wikilinks_title_after_pipe+mark-pandoc_title_block";
/** Earlier defaults, replaced by INPUT_FORMAT when found unchanged in the saved settings. */
export const OLD_INPUT_FORMATS = ["markdown+wikilinks_title_after_pipe+mark"];

/** Global defaults. Notes can override them in the frontmatter key `gutenpress`. */
export interface GutenPressSettings {
  /** Empty = auto-detect. */
  pandocPath: string;
  inputFormat: string;
  outputFormat: OutputFormat;
  /** Empty = the note's folder. Otherwise an absolute path. */
  outputFolder: string;
  pdfEngine: PdfEngine;
  obsidianSyntax: boolean;
  latexAltCompat: boolean;
  crossRefEnabled: boolean;
  /** Empty = auto-detect. */
  crossRefPath: string;
  citeproc: boolean;
  bibliography: string;
  csl: string;
  referenceSectionTitle: string;
  filters: string;
  filtersAfterCiteproc: string;
  extraArgs: string;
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

export const DEFAULT_SETTINGS: GutenPressSettings = {
  pandocPath: "",
  inputFormat: INPUT_FORMAT,
  outputFormat: "pdf",
  outputFolder: "",
  pdfEngine: "auto",
  obsidianSyntax: true,
  latexAltCompat: false,
  crossRefEnabled: false,
  crossRefPath: "",
  citeproc: true,
  bibliography: "",
  csl: "",
  referenceSectionTitle: "References",
  filters: "",
  filtersAfterCiteproc: "",
  extraArgs: "",
  toc: false,
  tocDepth: "",
  numberSections: false,
  topLevelDivision: "",
  papersize: "",
  geometry: "",
  fontsize: "",
  documentclass: "",
  linestretch: "",
  lang: "",
  colorlinks: false,
  latexPackages: "",
  linkCitations: false,
  referenceDoc: "",
  embedResources: false,
  css: "",
  template: "",
  defaultsFile: "",
  resourcePath: "",
  verbose: false,
};

export class GutenPressSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: GutenPressPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = () => void this.plugin.saveSettings();

    containerEl.createEl("p", { text: t("settingsIntro"), cls: "setting-item-description" });

    new Setting(containerEl).setHeading().setName(t("hPrograms"));
    this.text(t("pandocName"), detected(t("pandocDesc"), "pandoc", s.pandocPath), s.pandocPath, (v) => ((s.pandocPath = v), save()));
    this.text(t("inputFormatName"), t("inputFormatDesc"), s.inputFormat, (v) => ((s.inputFormat = v), save()));

    new Setting(containerEl).setHeading().setName(t("hOutput"));
    new Setting(containerEl)
      .setName(t("formatName"))
      .setDesc(t("formatDesc"))
      .addDropdown((d) => {
        for (const f of OUTPUT_FORMATS) d.addOption(f, f);
        d.setValue(s.outputFormat).onChange((v) => ((s.outputFormat = v as OutputFormat), save()));
      });
    this.text(t("outputFolderName"), t("outputFolderDesc"), s.outputFolder, (v) => ((s.outputFolder = v), save()));
    new Setting(containerEl)
      .setName(t("engineName"))
      .setDesc(t("engineDesc"))
      .addDropdown((d) => {
        for (const e of PDF_ENGINES) d.addOption(e, e);
        d.setValue(s.pdfEngine).onChange((v) => ((s.pdfEngine = v as PdfEngine), save()));
      });

    new Setting(containerEl).setHeading().setName(t("hStructure"));
    this.fields(STRUCTURE);
    new Setting(containerEl).setHeading().setName(t("hPage"));
    this.fields(PAGE);
    new Setting(containerEl).setHeading().setName(t("hFormat"));
    this.fields(FORMAT);

    new Setting(containerEl).setHeading().setName(t("hProcessing"));
    this.fields(PROCESSING);
    this.toggle(t("syntaxName"), t("syntaxDesc"), s.obsidianSyntax, (v) => ((s.obsidianSyntax = v), save()));
    this.toggle(t("altName"), t("altDesc"), s.latexAltCompat, (v) => ((s.latexAltCompat = v), save()));
    this.toggle(t("crossrefName"), t("crossrefDesc"), s.crossRefEnabled, (v) => ((s.crossRefEnabled = v), save()));
    this.text(
      t("crossrefPathName"),
      detected(t("crossrefPathDesc"), "pandoc-crossref", s.crossRefPath),
      s.crossRefPath,
      (v) => ((s.crossRefPath = v), save())
    );

    new Setting(containerEl).setHeading().setName(t("hCitations"));
    this.toggle(t("citeprocName"), "", s.citeproc, (v) => ((s.citeproc = v), save()));
    new Setting(containerEl)
      .setName(t("bibName"))
      .setDesc(t("bibDesc"))
      .addTextArea((ta) => {
        ta.setValue(s.bibliography).onChange((v) => ((s.bibliography = v), save()));
        ta.inputEl.rows = 2;
        ta.inputEl.addClass("gutenpress-mono");
      });
    this.text(t("cslName"), t("cslDesc"), s.csl, (v) => ((s.csl = v), save()));
    this.text(t("refTitleName"), t("refTitleDesc"), s.referenceSectionTitle, (v) => ((s.referenceSectionTitle = v), save()));
    this.fields(CITATION);

    new Setting(containerEl).setHeading().setName(t("hAdvanced"));
    new Setting(containerEl)
      .setName(t("filtersName"))
      .setDesc(t("filtersDesc"))
      .addTextArea((ta) => {
        ta.setValue(s.filters).onChange((v) => ((s.filters = v), save()));
        ta.inputEl.rows = 4;
        ta.inputEl.addClass("gutenpress-mono");
      });
    this.fields([LATE_FILTERS, ...ADVANCED]);
    this.text(t("extraArgsName"), t("extraArgsDesc"), s.extraArgs, (v) => ((s.extraArgs = v), save()));
  }

  private fields(list: Field[]) {
    const s = this.plugin.settings;
    for (const f of list) {
      const row = new Setting(this.containerEl).setName(fieldName(f.key)).setDesc(fieldDesc(f.key));
      addControl(row, f, s[f.key], (v) => {
        Object.assign(s, { [f.key]: v });
        void this.plugin.saveSettings();
      });
    }
  }

  private text(name: string, desc: string, value: string, onChange: (v: string) => void) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(desc)
      .addText((tc) => {
        tc.setValue(value).onChange(onChange);
        tc.inputEl.addClass("gutenpress-wide");
      });
  }

  private toggle(name: string, desc: string, value: boolean, onChange: (v: boolean) => void) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(desc)
      .addToggle((tg) => tg.setValue(value).onChange(onChange));
  }
}

function detected(desc: string, program: string, custom: string): string {
  const hit = findExecutable(program, custom);
  return `${desc} ${hit ? t("autoDetected", hit) : t("notFound")}`;
}
