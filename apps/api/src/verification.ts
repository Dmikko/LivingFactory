import { exampleCommand, examplePassed } from "./criteria.ts";
import { execFile } from "node:child_process";
import {
  chmod,
  mkdtemp,
  stat,
  writeFile,
  unlink,
  rmdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Execution, ReviewHistory } from "@factory/contracts";
import { plumbing } from "./revision.ts";

const exec = promisify(execFile);
export type Check = ReviewHistory["records"][number]["checks"][number];
const image = "living-factory-verifier:m3";
const localEngine =
  process.platform === "win32"
    ? "npipe:////./pipe/docker_engine"
    : "unix:///var/run/docker.sock";
const docker = (args: string[], timeout = 30000) =>
  exec("docker", ["--host", localEngine, ...args], {
    timeout,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    encoding: "utf8",
  });

export async function verifyIntegration(
  cwd: string,
  run: Execution,
  record: (check: Check) => void,
  head: string,
  sourceRef = "HEAD",
  previousTests: string[] = [],
) {
  const receipt = await mkdtemp(join(tmpdir(), "living-factory-verification-"));
  const bundle = join(receipt, "source.bundle");
  let container = "",
    name = "Prepare isolated verifier",
    completed = false;
  try {
    await plumbing(cwd, ["bundle", "create", bundle, sourceRef]);
    if ((await stat(bundle)).size > 128 * 1024 * 1024)
      throw Error("Git bundle exceeds the verification limit.");
    await chmod(bundle, 0o644);
    const cpuInfo = await docker(["info", "--format", "{{.NCPU}}"]);
    const cpuLimit = Math.min(6, Number(cpuInfo.stdout.trim()));
    if (!Number.isInteger(cpuLimit) || cpuLimit < 1)
      throw Error("Cannot determine local container resources.");
    // The only host mount is a read-only bundle. There is no host port, socket or credential mount.
    const result = await docker([
      "create",
      "--pull=never",
      "--rm",
      "--init",
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--user",
      "1000:1000",
      "--pids-limit",
      "1024",
      "--memory",
      "4g",
      "--cpus",
      String(cpuLimit),
      "--tmpfs",
      "/work:rw,exec,size=1500m,mode=1777",
      "--tmpfs",
      "/tmp:rw,exec,size=768m,mode=1777",
      "--shm-size",
      "256m",
      "--mount",
      "type=bind,source=" + bundle + ",target=/source.bundle,readonly",
      image,
      "sleep",
      "1100",
    ]);
    container = result.stdout.trim();
    if (!/^[a-f0-9]{64}$/.test(container))
      throw Error("Invalid container identity.");
    await docker(["start", container]);
    await docker(
      [
        "exec",
        container,
        "node",
        "/opt/factory/prepare-verification.mjs",
        head,
      ],
      90000,
    );
    record({
      name,
      exit: 0,
      detail: "Exact Git commit and locked dependencies",
    });
    const steps: [string, string[]][] = [];
    if (run.verification)
      steps.push(["Agent test", ["node", "--test", "--test-reporter=tap", run.verification.file]]);
    for (const test of new Set(previousTests))
      if (test !== run.verification?.file)
        steps.push(["Predecessor test " + test, ["node", "--test", test]]);
    for (const [i, c] of (run.followUp?.criteria ?? []).entries())
      if (c.kind === "example")
        steps.push([
          "Acceptance example " + (i + 1),
          ["node", ...exampleCommand(c)],
        ]);
    for (const check of ["typecheck", "lint", "test", "build", "test:e2e"])
      steps.push([check, ["npm", "run", check]]);
    for (const [label, args] of steps) {
      name = label;
      const receipt = await docker(
        ["exec", "--workdir", "/work/tree", container, ...args],
        180000,
      );
      if (label === "Agent test" && run.local) {
        const count = (field: string) => {
          const values = receipt.stdout.split(/\r?\n/).filter(line => line.startsWith("# " + field + " "));
          return values.length === 1 ? Number(values[0].split(" ")[2]) : NaN;
        };
        if (count("tests") !== run.verification?.tests || count("pass") !== run.verification?.passed ||
            count("fail") !== 0 || count("pass") < 1)
          throw Error("Independent test counts do not match the submission.");
      }
      if (
        label.startsWith("Acceptance example ") &&
        !examplePassed(receipt.stdout)
      )
        throw Error("Acceptance assertion did not finish.");
      record({ name, exit: 0, detail: "Passed" });
    }
    name = "Verify checkout";
    const status = await docker([
      "exec",
      "--workdir",
      "/work/tree",
      container,
      "git",
      "status",
      "--porcelain",
      "--untracked-files=normal",
    ]);
    const finalHead = await docker([
      "exec",
      "--workdir",
      "/work/tree",
      container,
      "git",
      "rev-parse",
      "HEAD",
    ]);
    if (status.stdout.trim() || finalHead.stdout.trim() !== head)
      throw Error("Checks changed the integration checkout.");
    record({ name, exit: 0, detail: "Clean at " + head.slice(0, 12) });
    completed = true;
    return true;
  } catch (error) {
    const e = error as {
      message?: string;
      code?: number;
      stderr?: string;
      stdout?: string;
      killed?: boolean;
    };
    let output = (e.stderr ?? "") + "\n" + (e.stdout ?? "");
    if (name === "test:e2e" && /^[a-f0-9]{64}$/.test(container)) {
      const inspect =
        "const fs=require('node:fs');const root='/work/tree/test-results/';for(const dir of fs.readdirSync(root).slice(0,12)){const path=root+dir+'/error-context.md';if(fs.existsSync(path)&&fs.statSync(path).size<65536)console.log(fs.readFileSync(path,'utf8'))}";
      const contexts = await docker([
        "exec",
        container,
        "node",
        "-e",
        inspect,
      ]).catch(() => undefined);
      if (contexts) output += "\n" + contexts.stdout;
    }
    await writeFile(join(receipt, "failed-check.log"), output.slice(-96000), {
      mode: 0o600,
    });
    const detail = output.includes("No such image")
      ? "Build the local verification image first."
      : e.killed
        ? "Check timed out."
        : "Check failed.";
    record({
      name,
      exit: typeof e.code === "number" ? e.code : null,
      detail: detail + " Local receipt: " + receipt,
    });
    return false;
  } finally {
    // The container also expires if the server exits while verification is in progress.
    if (/^[a-f0-9]{64}$/.test(container))
      await docker(["rm", "--force", container]).catch(() => {});
    await unlink(bundle).catch(() => {});
    if (completed) await rmdir(receipt).catch(() => {});
  }
}
