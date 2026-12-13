// The switches for single pandoc flags, shared by the settings tab and the export dialog.
import type { Setting } from "obsidian";
import { t, type Key } from "./i18n";

export type SwitchKey =
  | "toc" | "tocDepth" | "numberSections" | "topLevelDivision"
  | "papersize" | "geometry" | "fontsize" | "documentclass" | "linestretch" | "lang" | "colorlinks" | "latexPackages"
  | "linkCitations"
  | "referenceDoc" | "embedResources" | "css"
  | "filtersAfterCiteproc" | "resourcePath"
  | "template" | "defaultsFile" | "verbose";

export interface Field {
  key: SwitchKey;
  type: "toggle" | "select" | "text" | "area";
  /** Choices of a select; "" is shown as "not set". Suggestions of a text field. */
  options?: string[];
  placeholder?: string;
}

export const STRUCTURE: Field[] = [
  { key: "toc", type: "toggle" },
  { key: "tocDepth", type: "select", options: ["", "1", "2", "3", "4", "5", "6"] },
  { key: "numberSections", type: "toggle" },
  { key: "topLevelDivision", type: "select", options: ["", "section", "chapter", "part"] },
];
export const PAGE: Field[] = [
  { key: "lang", type: "text", placeholder: "de-DE", options: ["de-DE", "en-US", "en-GB", "es-ES", "it-IT"] },
  { key: "papersize", type: "select", options: ["", "a4", "a5", "letter"] },
  { key: "geometry", type: "text", placeholder: "margin=2.5cm" },
  { key: "fontsize", type: "select", options: ["", "10pt", "11pt", "12pt"] },
  { key: "documentclass", type: "text", options: ["article", "report", "book", "scrartcl", "scrreprt", "scrbook", "memoir"] },
  { key: "linestretch", type: "text", placeholder: "1.5" },
  { key: "colorlinks", type: "toggle" },
  { key: "latexPackages", type: "area", placeholder: "pdflscape" },
];
export const CITATION: Field[] = [{ key: "linkCitations", type: "toggle" }];
export const FORMAT: Field[] = [
  { key: "referenceDoc", type: "text" },
  { key: "embedResources", type: "toggle" },
  { key: "css", type: "area" },
];
export const PROCESSING: Field[] = [{ key: "resourcePath", type: "text" }];
export const LATE_FILTERS: Field = { key: "filtersAfterCiteproc", type: "area" };
export const ADVANCED: Field[] = [
  { key: "template", type: "text" },
  { key: "defaultsFile", type: "text" },
  { key: "verbose", type: "toggle" },
];

export const fieldName = (k: SwitchKey) => t(`f_${k}` as Key);
export const fieldDesc = (k: SwitchKey) => t(`d_${k}` as Key);

/** Adds the input control for a field to a settings row. */
export function addControl(row: Setting, field: Field, value: string | boolean, onChange: (v: string | boolean) => void): Setting {
  const { type, options = [], placeholder = "" } = field;
  if (type === "toggle") return row.addToggle((c) => c.setValue(Boolean(value)).onChange(onChange));
  if (type === "select") {
    return row.addDropdown((c) => {
      for (const o of options) c.addOption(o, o || t("notSet"));
      // A value from the note that is not in the list must stay visible.
      if (value && !options.includes(String(value))) c.addOption(String(value), String(value));
      c.setValue(String(value)).onChange(onChange);
    });
  }
  if (type === "area") {
    return row.addTextArea((c) => {
      c.setValue(String(value)).setPlaceholder(placeholder).onChange(onChange);
      c.inputEl.rows = 3;
      c.inputEl.addClass("gutenpress-mono");
    });
  }
  return row.addText((c) => {
    c.setValue(String(value)).setPlaceholder(placeholder).onChange(onChange);
    c.inputEl.addClass("gutenpress-wide");
    if (options.length) {
      const list = row.settingEl.createEl("datalist", { attr: { id: `gutenpress-${field.key}` } });
      for (const o of options) list.createEl("option", { value: o });
      c.inputEl.setAttribute("list", list.id);
    }
  });
}
