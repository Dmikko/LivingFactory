import { execFileSync } from "node:child_process";
const git = (args, options = {}) =>
  execFileSync("git", args, {
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
    ...options,
  });
const entries = git(["rev-list", "--objects", "--all"], { encoding: "utf8" })
  .trim()
  .split("\n")
  .map((line) => line.split(/ (.*)/s));
const paths = new Map(entries);
const batch = git(["cat-file", "--batch"], {
  input: entries.map(([id]) => id).join("\n") + "\n",
});
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{45,}\b/,
  /\bsk-(?:proj-)?[\w-]{32,}\b/,
  /\bAKIA[A-Z0-9]{16}\b/,
];
const findings = [],
  binary = [];
let offset = 0,
  objects = 0;
while (offset < batch.length) {
  const end = batch.indexOf(10, offset);
  const [id, type, size] = batch.toString("ascii", offset, end).split(" ");
  const bytes = batch.subarray(end + 1, end + 1 + Number(size));
  offset = end + 2 + Number(size);
  if (type === "tree") continue;
  objects++;
  const path = paths.get(id) ?? type;
  if (/(?:^|\/)(?:\.env|id_ed25519|id_rsa|[^/]+\.(?:pem|p12|key))$/.test(path))
    findings.push({ id, path, reason: "credential filename" });
  if (bytes.includes(0)) {
    binary.push(path);
    continue;
  }
  if (patterns.some((p) => p.test(bytes.toString("utf8"))))
    findings.push({ id, path, reason: "credential signature" });
}
console.log(
  JSON.stringify(
    { objectsScanned: objects, binaryObjects: binary.length, findings },
    null,
    2,
  ),
);
if (findings.length) process.exitCode = 1;
