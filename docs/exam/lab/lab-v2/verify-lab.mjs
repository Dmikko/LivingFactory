import fs from 'node:fs';
import assert from 'node:assert/strict';
const {cases}=JSON.parse(fs.readFileSync('LF-Qwen-v2-evidence.json','utf8'));
const expected={Normal:'Done','Spørgsmål':'Done',Testfejl:'Stuck',Scope:'Stuck','Forældet':'Stale',Budget:'Stuck','Forkert SHA':'Stuck',Dublet:'Duplicate','Forkert ejer':'Denied','Tom opgave':'Invalid','QA afvist':'Rejected','Testændring':'Done'};
assert.equal(cases.length,12);
assert.deepEqual(Object.fromEntries(cases.map(x=>[x.label,x.outcome])),expected);
const at=label=>cases.find(x=>x.label===label);
assert.equal(at('Testfejl').tests,false);
assert.equal(at('Forkert SHA').tests,true);
assert.equal(at('Forkert SHA').verified,false);
assert.equal(at('Testændring').flagged,true);
assert.equal(at('Spørgsmål').attempt,2);
assert(at('Spørgsmål').history.includes('Waiting for you'));
for(const x of cases){
 if(x.outcome==='Done')assert(x.tests && x.verified && x.authorized && x.qaHead===x.head);
 if(x.checks)for(const c of x.checks)assert.equal(c.actual,x.variant==='plain'?!c.title:!c.title.trim());
 console.log(x.label,x.outcome,x.verdict||'-');
}
