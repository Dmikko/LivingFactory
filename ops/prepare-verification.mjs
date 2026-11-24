import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
const head = process.argv[2],
  root = "/work/tree";
if (!/^[a-f0-9]{40,64}$/.test(head))
  throw Error("Invalid verification commit.");
mkdirSync("/tmp/home", { recursive: true });
execFileSync("git", [
  "clone",
  "--quiet",
  "--no-checkout",
  "/source.bundle",
  root,
]);
execFileSync(
  "git",
  ["-c", "core.hooksPath=/dev/null", "checkout", "--quiet", "--detach", head],
  { cwd: root },
);
if (
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim() !== head
)
  throw Error("Checkout identity mismatch.");
for (const file of [
  "package.json",
  "package-lock.json",
  "apps/api/package.json",
  "apps/web/package.json",
  "packages/contracts/package.json",
]) {
  const dest = join(root, file);
  if (
    realpathSync(dest) !== dest ||
    readFileSync(dest, "utf8").replaceAll("\r\n", "\n") !==
      readFileSync(join("/opt/factory", file), "utf8").replaceAll("\r\n", "\n")
  )
    throw Error("Rebuild the verifier image for this dependency lock.");
}
mkdirSync(join(root, "node_modules"));
cpSync("/opt/factory/node_modules", join(root, "node_modules"), {
  recursive: true,
  verbatimSymlinks: true,
});
