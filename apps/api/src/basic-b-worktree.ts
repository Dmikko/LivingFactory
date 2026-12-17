import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

export function basicBEnvironment(cwd: string) {
  const temp = join(cwd, ".cache", "basic-b", "tmp");
  return {
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    npm_config_cache: join(cwd, ".cache", "basic-b", "npm"),
    npm_config_offline: "true",
    PATH: [join(cwd, "node_modules", ".bin"),
      ...(process.env.PATH ?? "").split(delimiter).filter(path => !/node_modules[/\\]\.bin[/\\]?$/i.test(path)),
    ].join(delimiter),
  };
}

// Read the operator's prewarmed npm cache from the trusted runner before
// Codex starts. npm materializes the locked dependencies in this checkout.
export async function prepareBasicBWorktree(cwd: string, signal: AbortSignal) {
  const env = basicBEnvironment(cwd);
  await mkdir(env.TEMP, { recursive: true });
  await mkdir(env.npm_config_cache, { recursive: true });
  const npm = process.env.npm_execpath ??
    (process.platform === "win32" ? join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js") : undefined);
  const args = ["ci", "--offline", "--ignore-scripts", "--include=dev", "--no-audit", "--no-fund"];
  await exec(npm ? process.execPath : "npm", npm ? [npm, ...args] : args, {
    cwd, signal, timeout: 120000, windowsHide: true, maxBuffer: 128 * 1024,
    env: { ...process.env, TEMP: env.TEMP, TMP: env.TMP, TMPDIR: env.TMPDIR },
  });
}
