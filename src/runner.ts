import { spawn, type ChildProcess } from "node:child_process";
import { childPath } from "./pipeline.ts";

export interface RunResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  cancelled: boolean;
  /** Set when the process could not be started at all. */
  launchError: string | null;
  ms: number;
}

export interface RunHandle {
  cancel(): void;
  done: Promise<RunResult>;
}

const IS_WIN = process.platform === "win32";
/** Time to stop properly before the processes are killed. */
const KILL_AFTER_MS = 3000;

/** Stops pandoc and what it started: a PDF engine would otherwise keep running. */
function killTree(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.pid === undefined) return;
  try {
    if (IS_WIN) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
    else process.kill(-child.pid, signal);
  } catch {
    child.kill(signal); // the process group is already gone
  }
}

/**
 * Starts pandoc without a shell (no injection through paths or arguments) and streams
 * stdout/stderr into the log while the run is in progress.
 */
export function runPandoc(
  executable: string,
  args: string[],
  cwd: string,
  onOutput: (chunk: string, stream: "stdout" | "stderr") => void
): RunHandle {
  const started = Date.now();
  let cancelled = false;
  let launchError: string | null = null;
  let child: ChildProcess | null = null;
  let running = true;
  let killTimer: number | undefined;

  const done = new Promise<RunResult>((resolve) => {
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      running = false;
      window.clearTimeout(killTimer);
      resolve({ exitCode, signal, cancelled, launchError, ms: Date.now() - started });
    };
    try {
      child = spawn(executable, args, {
        cwd,
        env: { ...process.env, PATH: childPath() },
        shell: false,
        // No stdin: a command that reads from it would wait forever.
        stdio: ["ignore", "pipe", "pipe"],
        // Own process group, so that cancelling reaches the PDF engine too.
        detached: !IS_WIN,
        windowsHide: true,
      });
    } catch (e) {
      launchError = (e as Error).message;
      finish(null, null);
      return;
    }
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => onOutput(d, "stdout"));
    child.stderr?.on("data", (d: string) => onOutput(d, "stderr"));
    child.on("error", (e) => {
      if (child?.pid !== undefined) return; // it runs; the error came from a signal
      launchError = e.message;
      finish(null, null);
    });
    child.on("close", (code, signal) => finish(code, signal));
  });

  return {
    cancel() {
      if (!child || !running || cancelled) return;
      const c = child;
      cancelled = true;
      killTree(c, "SIGTERM");
      killTimer = window.setTimeout(() => killTree(c, "SIGKILL"), KILL_AFTER_MS);
    },
    done,
  };
}
