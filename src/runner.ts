import { spawn, type ChildProcess } from "node:child_process";
import { childPath } from "./pipeline";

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

  const done = new Promise<RunResult>((resolve) => {
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) =>
      resolve({ exitCode, signal, cancelled, launchError, ms: Date.now() - started });
    try {
      child = spawn(executable, args, { cwd, env: { ...process.env, PATH: childPath() }, shell: false });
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
      launchError = e.message;
    });
    child.on("close", (code, signal) => finish(code, signal));
  });

  return {
    cancel() {
      if (child && child.exitCode === null && !child.killed) {
        cancelled = true;
        child.kill("SIGTERM");
      }
    },
    done,
  };
}
