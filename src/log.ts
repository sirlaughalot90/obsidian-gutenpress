// The live log. pandoc --verbose writes a lot in small pieces: collect them, draw a few times
// per second, and keep only the end of a very long log.

const DRAW_EVERY_MS = 80;
const MAX_CHARS = 400_000;

export class LogView {
  private waiting: Array<{ text: string; cls: string }> = [];
  private timer: number | null = null;
  private length = 0;

  constructor(
    private el: HTMLElement,
    private trimmedNote: string
  ) {}

  clear() {
    this.waiting = [];
    this.length = 0;
    this.el.empty();
  }

  append(text: string, cls = "") {
    const last = this.waiting.at(-1);
    if (last?.cls === cls) last.text += text;
    else this.waiting.push({ text, cls });
    this.timer ??= window.setTimeout(() => this.flush(), DRAW_EVERY_MS);
  }

  flush() {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    for (const { text, cls } of this.waiting) {
      const kept = text.slice(-MAX_CHARS);
      this.length += kept.length;
      this.el.createSpan({ text: kept, cls });
    }
    this.waiting = [];
    if (this.length > MAX_CHARS) {
      while (this.length > MAX_CHARS && this.el.childNodes.length > 1) {
        const first = this.el.firstChild as ChildNode;
        this.length -= first.textContent?.length ?? 0;
        first.remove();
      }
      const note = this.trimmedNote + "\n";
      this.el.createSpan({ text: note, prepend: true });
      this.length += note.length;
    }
    this.el.scrollTop = this.el.scrollHeight;
  }
}
