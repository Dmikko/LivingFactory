import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { digest } from "../../apps/api/src/local-result.ts";
import { plumbing } from "../../apps/api/src/revision.ts";
import { verifyViaOracle } from "../../apps/api/src/oracle-verification.ts";
import { required } from "../../apps/api/src/cloud-config.ts";

const repo = resolve(required("FACTORY_FIXTURE_REPO"));
const socket = required("FACTORY_VERIFIER_SOCKET");
const base = (await plumbing(repo, ["rev-parse", "HEAD"])).trim();
const testFile = "examples/queue-board/oracle-fixture.test.mjs";

for (const passing of [false, true]) {
  const id = randomUUID();
  await writeFile(resolve(repo, testFile),
    'import {test} from "node:test"; import assert from "node:assert/strict";\n' +
    'test("Oracle verifier fixture", () => assert.equal(' + (passing ? '2' : '3') + ', 2));\n');
  await plumbing(repo, ["add", "--", testFile]);
  const tree = (await plumbing(repo, ["write-tree"])).trim();
  const head = (await plumbing(repo, ["-c", "user.name=Verifier fixture", "-c",
    "user.email=fixture@localhost", "commit-tree", tree, "-p", base, "-m", "Verifier fixture"])).trim();
  const ref = "refs/heads/factory/exam-candidate-" + id;
  await plumbing(repo, ["update-ref", ref, head]);
  const checks = [];
  const ok = await verifyViaOracle(socket, repo, {
    id, base, revisionId: digest([id, base, base, tree]),
    local: { approval: "a".repeat(64), specHash: "b".repeat(64) },
    verification: { file: testFile, tests: 1, passed: 1, exitCode: 0 },
  }, check => { checks.push(check); console.log(check); }, head, ref, [testFile]);
  assert.equal(ok, passing);
  assert.ok(checks.some(check => check.name === "Isolation" && check.exit === 0));
  assert.ok(checks.some(check => check.name === "Agent test" && (check.exit === 0) === passing));
  console.log(passing ? "Passing fixture accepted" : "Failing fixture rejected", head);
}
