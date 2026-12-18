import {findDuplicateTitles} from '../../../examples/queue-board/find-duplicate-titles.mjs';
import assert from 'node:assert/strict';
const alphabet=['rapport','Rapport','RAPPORT','Æble','æble','Zebra'];
let total=0;
function check(titles){
 const input=Object.freeze([...titles]);
 const lower=input.map(t=>t.toLowerCase());
 const expected=input.filter((_,i)=>lower.indexOf(lower[i])===i&&lower.lastIndexOf(lower[i])>i);
 assert.deepEqual(findDuplicateTitles(input),expected);
 total++;
 if(input.length<5)for(const t of alphabet) check([...input,t]);
}
check([]);
assert.equal(total,9331);
console.log(total,'cases passed');
