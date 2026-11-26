import type { Criterion } from "@factory/contracts";

// The operator supplies scalar test data. Only this fixed assertion program is executed.
export function exampleCommand(
  example: Extract<Criterion, { kind: "example" }>,
) {
  const driver = [
    "import assert from 'node:assert/strict';",
    "import {realpath} from 'node:fs/promises';",
    "import {resolve,sep} from 'node:path';",
    "import {pathToFileURL} from 'node:url';",
    "const e=JSON.parse(process.argv[1]);",
    "const root=await realpath('.'), file=await realpath(resolve(root,e.module));",
    "assert.ok(file.startsWith(root+sep));",
    "const mod=await import(pathToFileURL(file).href);",
    "assert.deepStrictEqual(await mod[e.name](e.input),e.expected);",
    "console.log('FACTORY_EXAMPLE_PASSED');",
  ].join("\n");
  return ["--input-type=module", "-e", driver, "--", JSON.stringify(example)];
}
export function examplePassed(stdout: string) {
  return stdout.trim().split(/\r?\n/).at(-1) === "FACTORY_EXAMPLE_PASSED";
}
