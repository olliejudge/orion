import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// orion prints its URL on stdout; this is the first line that matches. Its
// stdout here is a pipe, so it leaves the token out (see tokenFile).
const URL_PATTERN = /http:\/\/127\.0\.0\.1:\d+\//;

export interface Orion {
  /** The URL orion printed, with the token from its token file. */
  url: string;
  /** Orion's origin and root, http://127.0.0.1:PORT/, without the token. */
  base: string;
  /** Main worktree of the synthetic demo repo orion is serving. */
  demoDir: string;
  /** Stops orion and deletes the demo repo (and its sibling `.wt` dir). */
  stop: () => Promise<void>;
}

/** Where orion saves its token under the given HOME (and XDG_CONFIG_HOME). */
function tokenFile(home: string): string {
  const config = process.platform === "darwin" ? path.join(home, "Library", "Application Support") : home;
  return path.join(config, "orion", "token");
}

/** Asks the OS for a free TCP port on 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr === null || typeof addr === "string") {
        reject(new Error("could not determine a free port"));
        return;
      }
      srv.close(() => resolve(addr.port));
    });
  });
}

/** Resolves with the first URL orion prints, rejecting if it fails to start, exits or stays silent. */
function waitForUrl(proc: ChildProcess, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let seen = "";
    let found = false;
    const timer = setTimeout(() => {
      reject(new Error(`orion printed no URL within ${timeoutMs} ms. Output so far:\n${seen}`));
    }, timeoutMs);
    // Keep draining stdout after the match so orion never blocks on a full pipe.
    proc.stdout?.on("data", (chunk: Buffer) => {
      if (found) return;
      seen += chunk.toString();
      const m = URL_PATTERN.exec(seen);
      if (m) {
        found = true;
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    proc.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      if (!found) reject(new Error(`orion exited (code ${code}) before printing its URL:\n${seen}`));
    });
  });
}

function stopProcess(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null || proc.pid === undefined) {
      resolve();
      return;
    }
    const kill = setTimeout(() => proc.kill("SIGKILL"), 5_000);
    proc.once("exit", () => {
      clearTimeout(kill);
      resolve();
    });
    proc.kill("SIGINT");
  });
}

/**
 * Builds a fresh synthetic demo repo (`scripts/demo --once`) in a temp dir and
 * starts `bin/orion` on it. Whatever fails, nothing is left running or on disk.
 */
export async function startOrion(opts: { names?: string[]; args?: string[] } = {}): Promise<Orion> {
  // Several names serve several demo repos (seeds 1, 2, …) as one project.
  const names = opts.names ?? ["nebula"];
  return serve((work) => {
    // The demo also creates a sibling `<name>.wt`, so removing `work` cleans up both.
    const dirs = names.map((n) => path.join(work, n));
    dirs.forEach((dir, i) => {
      execFileSync("go", ["run", "./scripts/demo", "--once", "--dir", dir, "--seed", String(i + 1)], {
        cwd: repoRoot,
        stdio: ["ignore", "ignore", "inherit"],
        timeout: 120_000,
      });
    });
    return dirs;
  }, opts.args);
}

/**
 * Builds a big synthetic project, `repos` repos holding `files` files in all
 * (four folder levels deep), with `worktrees` worktrees spread over them,
 * each with an uncommitted new file and every third with an edit, and starts
 * `bin/orion` on all of it. Linked worktrees are sparse (they check out only
 * the README), so a hundred of them cost little disk or time.
 */
export async function startBigOrion(opts: { repos: number; files: number; worktrees: number }): Promise<Orion> {
  return serve((work) => {
    const git = (cwd: string, ...args: string[]): void => {
      execFileSync("git", ["-c", "user.name=Orion E2E", "-c", "user.email=e2e@example.invalid", "-c", "commit.gpgsign=false", ...args], {
        cwd,
        stdio: ["ignore", "ignore", "inherit"],
        timeout: 120_000,
      });
    };
    const dirs: string[] = [];
    for (let r = 0; r < opts.repos; r++) {
      const dir = path.join(work, `service-${String(r).padStart(2, "0")}`);
      dirs.push(dir);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "README.md"), `# service ${r}\n`);
      for (let i = r; i < opts.files - 1; i += opts.repos) {
        const sub = path.join(dir, `pkg${i % 7}`, `mod${i % 11}`, `part${i % 5}`);
        mkdirSync(sub, { recursive: true });
        writeFileSync(path.join(sub, `file_${i}.ts`), `export const v${i} = ${i};\n`.repeat(1 + (i % 40)));
      }
      git(dir, "init", "-q", "-b", "main");
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", "init");
    }
    for (let w = 0; w < opts.worktrees - opts.repos; w++) {
      const repo = dirs[w % opts.repos]!;
      const wt = path.join(work, "wt", `agent-${w}`);
      git(repo, "worktree", "add", "-q", "--no-checkout", "-b", `agent/task-${w}`, wt);
      git(wt, "sparse-checkout", "set", "--no-cone", "/README.md");
      git(wt, "read-tree", "-mu", "HEAD");
      writeFileSync(path.join(wt, `notes-${w}.md`), `task ${w}\n`);
      if (w % 3 === 0) writeFileSync(path.join(wt, "README.md"), `# edited by ${w}\n`);
    }
    return dirs;
  });
}

/**
 * Runs `build` in a fresh temp dir (it returns the repo dirs to serve) and
 * starts `bin/orion` on them. Whatever fails, nothing is left running or on disk.
 */
async function serve(build: (work: string) => string[], args: string[] = []): Promise<Orion> {
  const bin = path.join(repoRoot, "bin", "orion");
  if (!existsSync(bin)) {
    throw new Error(`${bin} does not exist. Run \`make build\` in ${repoRoot} first.`);
  }
  const work = mkdtempSync(path.join(tmpdir(), "orion-e2e-"));
  let proc: ChildProcess | undefined;
  const stop = async (): Promise<void> => {
    if (proc) await stopProcess(proc);
    rmSync(work, { recursive: true, force: true });
  };
  try {
    const dirs = build(work);
    const demoDir = dirs[0]!;
    const port = await freePort();
    // Orion persists its auth token under the OS config dir (see
    // cmd/orion/main.go's tokenPath, derived from os.UserConfigDir()), which
    // reads $HOME on macOS and $XDG_CONFIG_HOME (falling back to $HOME) on
    // Linux. Point both at a directory inside this run's temp work dir so
    // the e2e suite never creates or reads the developer's real
    // ~/Library/Application Support/orion/token (or $XDG_CONFIG_HOME
    // equivalent).
    const fakeHome = path.join(work, "home");
    mkdirSync(fakeHome, { recursive: true });
    proc = spawn(bin, [...dirs, "--no-open", "--port", String(port), ...args], {
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, HOME: fakeHome, XDG_CONFIG_HOME: fakeHome },
    });
    const served = await waitForUrl(proc, 20_000);
    const token = readFileSync(tokenFile(fakeHome), "utf8").trim();
    // The star map: the page these tests were written for (the city is at /).
    return { url: `${served}stars?t=${token}`, base: served, demoDir, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}
