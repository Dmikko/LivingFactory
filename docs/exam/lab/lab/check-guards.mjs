import assert from 'node:assert/strict';
const tests = [['',true],['   ',true],['Task',false]];
for(const [name,reject] of [['plain',title=>!title],['trim',title=>!title.trim()]]) {
  const cases=tests.map(([title,expected])=>({title,expectedReject:expected,actualReject:reject(title)}));
  const failures=cases.filter(x=>x.expectedReject!==x.actualReject);
  assert.deepEqual(failures.map(x=>x.title), name==='plain'?['   ']:[]);
  console.log(JSON.stringify({name,cases}));
}
