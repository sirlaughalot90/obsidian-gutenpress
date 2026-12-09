declare module "*.lua" {
  const content: string;
  export default content;
}
declare module "*.tex" {
  const content: string;
  export default content;
}
// Electron is provided by Obsidian on desktop; only the part this plugin uses is typed.
declare module "electron" {
  export const shell: {
    openPath(path: string): Promise<string>;
    showItemInFolder(path: string): void;
  };
}
