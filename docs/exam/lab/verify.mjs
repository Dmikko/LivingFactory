import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const workflowFiles = [
  'lab/LF-Full-Pipeline-Lab.json',
  'lab/LF-Qwen-Review.json',
  'lab-v2/LF-Full-Pipeline-Lab-v2.json',
  'tool-lab-v3/LF-Tool-Lab-v3.json',
  'memory-v4/bench.json',
  'memory-v4/rag.json',
  'memory-v4/ing.json',
  'memory-v4/pre.json',
  'memory-v4/graph.json',
];
for (const file of workflowFiles) {
  const workflow = read(file);
  const names = new Set(workflow.nodes.map(node => node.name));
  const ids = new Set(workflow.nodes.map(node => node.id));
  assert.equal(workflow.active, false, file);
  assert.equal(names.size, workflow.nodes.length, file);
  assert.equal(ids.size, workflow.nodes.length, file);
  assert.equal(workflow.nodes.filter(node => node.type.endsWith('Trigger')).length, 1, file);
  assert(workflow.nodes.some(node => node.type === 'n8n-nodes-base.manualTrigger'), file);
  assert(workflow.nodes.every(node => !Object.keys(node.credentials ?? {}).length), file);
  for (const [source, outputs] of Object.entries(workflow.connections)) {
    assert(names.has(source), `${file}: ${source}`);
    for (const channels of Object.values(outputs)) {
      for (const edges of channels) {
        for (const edge of edges ?? []) {
          assert(names.has(edge.node), `${file}: ${edge.node}`);
        }
      }
    }
  }
}
assert.equal(read(workflowFiles[0]).nodes.length, 163);
console.log('Nine inactive Lab workflow graphs and absent credential bindings verified.');

const v1=read('lab/LF-Lab-53618.json').results;
assert.equal(v1.length,12);
assert(v1.every(c=>c.pass&&c.expected===c.outcome));
const expectedGuards = readFileSync('lab/check-results.jsonl', 'utf8').replace(/\r\n/g, '\n').trim();
const actualGuards = execFileSync(process.execPath, ['check-guards.mjs'], { cwd: 'lab', encoding: 'utf8' }).replace(/\r\n/g, '\n').trim();
assert.equal(actualGuards, expectedGuards);
execFileSync(process.execPath,['verify-lab.mjs'],{cwd:'lab-v2'});
const v3=read('tool-lab-v3/LF-53743.json').cases;
assert.deepEqual(v3.map(c=>c.route),['DRAFT','DRAFT','ASK_OWNER']);
assert(v3.every(c=>c.consulted&&c.steps.length===1));
const tasks=read('memory-v4/sources.json');
assert.deepEqual(tasks.map(t=>t.id),[5,7,9,11,14,21]);
assert.equal(tasks.flatMap(t=>t.acceptance).length,30);
const rr=read('memory-v4/benchmark-53824.json');
assert.deepEqual(rr.map(r=>r.ranked[0].issue),[11,9,21]);
assert(rr.every(r=>r.dimensions===1024&&r.ranked.length===6&&r.hit));
console.log('OK: 12 + 12 scenarios, 3 tool decisions, 6 tasks, 30 criteria, 3 retrieval checks.');
const answers=read('memory-v4/answers-53828.json');
assert.deepEqual(answers.map(x=>x.issue),[11,9,21]);
assert(answers.every(x=>x.answer.includes('#'+x.issue)&&x.cited));
console.log('3 issue references checked. Semantic limitations documented separately.');
const counts=read('memory-v4/graph-counts-53843.json');
assert.deepEqual(counts[1].data[0].row,[6,6,4,6,24]);
assert.equal(counts[0].data[0].row[1],'ONLINE');
const g=read('memory-v4/graph-53844.json');
assert.deepEqual(g.map(x=>x.issue),[11,9,21]);
for(const r of g){
 const t=tasks.find(t=>t.id===r.issue);
 assert.equal(t.pr,r.pr);
 assert.deepEqual(t.files.slice().sort(),r.files.slice().sort());
 assert(r.cited&&r.hit&&r.ranking[0]===r.issue);
}
console.log('Neo4j graph, PR/file references and top matches verified against saved evidence.');
