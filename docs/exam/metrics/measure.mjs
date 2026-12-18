import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {URL} from 'node:url';
const repo='Dmikko/LivingFactory',base='https://github.com/'+repo;
const file=new URL('./snapshot.json',import.meta.url);
const data=JSON.parse(fs.readFileSync(file,'utf8'));
const gh=(path, options=[])=>JSON.parse(execFileSync('gh',['api',...options,'repos/'+repo+'/'+path],{encoding:'utf8'}));
const cases=new Map([[7751233567,'Streamfejl'],[7751723130,'Forbrugsgrænse'],[7753161996,'Afbrudt stream og 429'],[7785587878,'Spørgsmål'],[7786347438,'Afbrudt'],[7787194578,'Tokenloft'],[7792800962,'E2E afvist'],[7828306226,'Spørgsmål']]);
if(process.argv.includes('--refresh')){
 for(const i of data.issues){
 const x=gh('issues/'+i.number);
 const c=gh('issues/'+i.number+'/comments?per_page=100');
 assert.equal(c.length,x.comments,'Incomplete comments');
 i.labels=x.labels.map(l=>l.name);
 i.events=c.map(a=>({id:a.id,at:a.created_at,kind:a.user.login==='Dmikko'?(a.body.startsWith('/refine')?'refine':'feedback'):a.user.login==='living-factory-staging-dmikko[bot]'?(a.body.startsWith('<!-- lf:spec-')?'spec':a.body.startsWith('<!-- lf:result-')?'result':'other'):'other'}));
 }
 const n=process.argv.find(x=>x.startsWith('--pr26='))?.split('=')[1]??'27';
 if(n){
  assert(/^\d+$/.test(n));
  const p=gh('pulls/'+n);
  assert(/Issue #26\b/i.test(p.body)&&/Factory task/.test(p.body));
  const issue=data.issues.find(i=>i.number===26);
  const events=gh('issues/26/events?per_page=100',['--paginate','--slurp']).flat();
  const lastDone=events.filter(e=>e.label?.name==='Done').at(-1);
  const done=issue.labels.includes('Done')&&p.merged_at&&
    lastDone?.event==='labeled'&&lastDone.actor?.login==='living-factory-staging-dmikko[bot]'&&
    Date.parse(lastDone.created_at)>=Date.parse(p.merged_at)
    ?{at:lastDone.created_at,event:lastDone.id}:null;
  data.prs=data.prs.filter(x=>x.issue!==26);
  data.prs.push({number:+n,issue:26,created:p.created_at,merged:p.merged_at,head:p.head.sha,mergeCommit:p.merge_commit_sha,done});
 }
 data.asOf=new Date().toISOString();
}
const seconds=(a,b)=>(Date.parse(b)-Date.parse(a))/1000;
const fmt=t=>[Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(n=>String(n).padStart(2,'0')).join(':');
const rows=[],times=[];let specs=0,refines=0,feedback=0,questions=0;
for(const i of data.issues){
 const n=i.number,events=i.events,results=events.filter(e=>e.kind==='result');
 assert(results.length&&cases.has(results[0].id));
 const pr=data.prs.find(p=>p.number===({17:19,21:22})[n]||p.issue===n);
 const num=k=>events.filter(e=>e.kind===k).length;
 specs+=num('spec');refines+=num('refine');feedback+=num('feedback');
 const link=e=>'['+(cases.get(e.id)||'Nyt resultat')+']('+base+'/issues/'+n+'#issuecomment-'+e.id+')';
 const dest=pr?'[PR #'+pr.number+']('+base+'/pull/'+pr.number+')'+(n===17?' (manuel)':pr.merged?' (merged)':' (åben)'):'—';
 rows.push('| [#'+n+']('+base+'/issues/'+n+') | '+i.labels.join(', ')+' | '+num('spec')+' | '+num('refine')+' | '+num('feedback')+' | '+results.map(link).join(' → ')+' | '+dest+' |');
 for(const e of results){
 if(cases.get(e.id)!=='Spørgsmål')continue;
 questions++;const reply=events.find(a=>a.kind==='feedback'&&a.at>e.at);
 if(reply)times.push('| #'+n+' · spørgsmål → [ejersvar]('+base+'/issues/'+n+'#issuecomment-'+reply.id+') | '+fmt(seconds(e.at,reply.at))+' |');
 }
 if(pr&&pr.merged) times.push('| #'+n+' · PR oprettet → merge'+(n===17?' (manuel redning)':'')+' | '+fmt(seconds(pr.created,pr.merged))+' |');
 if(n===26&&pr?.done)times.push('| #26 · merge → [automatisk Done]('+base+'/issues/26#event-'+pr.done.event+') | '+fmt(seconds(pr.merged,pr.done.at))+' |');
 if(n===21){const t=events.find(e=>e.id===7815330223);times.push('| #21 · afvisning → ny feedback | '+fmt(seconds(results[0].at,t.at))+' |','| #21 · ny feedback → PR | '+fmt(seconds(t.at,pr.created))+' |');}
}
assert.equal(20*(174550-151015)+151015+100*2616,883315);
assert.equal(174550+2616,177166);
assert.equal(questions,2);
const first=14495+42, second=80302+774;
assert.equal(first+second,95613);
assert.equal(14495*20+42*100+(80302-63250)*20+63250+774*100,775790);
assert.equal(seconds('2026-12-18T02:38:56Z','2026-12-18T02:47:32Z'),516);
const delivery26=data.prs.find(p=>p.issue===26);
const md=[
'# Fire Basic B-forløb i Living Factory','',
'GitHub-udtræk '+data.asOf+' · Tider vises som timer:minutter:sekunder.','',
'| Issue | Labels | Specifikationer | /refine | Ejersvar efter specifikation | Resultatkommentarer i rækkefølge | Leverance |',
'|---|---|---:|---:|---:|---|---|',...rows,'',
'**0 af 4** nåede en leverance i første forsøg. To første forsøg stoppede med spørgsmål (#17 og #26), ét med en streamfejl (#13) og ét i uafhængig test (#21). #26 blev designet til at spørge. Tallene beskriver disse fire udvalgte opgaver og kan ikke bruges til at forudsige en generel succesrate.','',
'Der er '+specs+' specifikationskommentarer, '+refines+' eksplicitte /refine-kommentarer og '+feedback+' øvrige ejerkommentarer. Optællingen omfatter hverken labels, review, QA eller driftsrettelser. En GitHub-resultatkommentar er ikke et run-ID. En vellykket publicering kan stå alene i en PR.','',
'## Observerede tidsrum','',
'| Hændelser | Tid |','|---|---:|',...times,'',
'Tiderne er forskelle mellem GitHubs tidsstempler for kommentarer, PR’er og labels. De omfatter menneskelig ventetid. Det er ikke målinger af aktiv modeltid.','',
'## Hvad fik arbejdet videre?','',
'- **#13** · De tre [v5]('+base+'/actions/runs/49635583251), [v6]('+base+'/actions/runs/49661093739) og [v6-genforsøg]('+base+'/actions/runs/49672308223) sluttede med failure. Det sidste 429-svar fastslår ikke alene, hvor begrænsningen opstod.',
'- **#17** · Agenten spurgte efter en afkortet tekst. Senere ramte den budgettet. [PR #19]('+base+'/pull/19) reddede koden manuelt og tæller ikke som en automatisk levering.',
'- **#21** · Første kandidat blev afvist. Ny feedback førte til [PR #22]('+base+'/pull/22) med 9/9 Node-tests og ni godkendte verifikationstrin. [LF-04-rettelsen]('+base+'/pull/23) gjorde det muligt at fortsætte med samme commit. Det var en driftsrettelse og tæller ikke som et tredje kodeforsøg.',
'- **#26** · Ejeren lod reglen om store og små bogstaver stå åben. Ifølge [Core-tidslinjen](../../cloud-exam.md#live-basic-b-clarification) indgik svaret ordret i det nye job. Første forsøg gav ingen filer. Andet forsøg gav to filer, 3/3 tests og ni beståede Oracle-trin. n8n-kørsels-ID’er er ikke bevaret.','',
'## #26 fra første godkendelse til Done','',
'| Fase | Fra reservation til resultat | Fra godkendelse til status | Rå tokens | Vægtede enheder |',
'|---|---:|---:|---:|---:|',
'| Afklaring | 21,360 s | 91 s | 14.537 | 294.100 |',
'| Implementering | 44,325 s | 308 s | 81.076 | 481.690 |','',
'Første Approved 02:38:56 UTC til Your QA 02:47:32 UTC gav 8 min. 36 sek. Heraf var 65,685 sekunder mellem reservation og resultat fordelt på to forsøg. De øvrige sekunder omfatter blandt andet ventetid, ejerhandlinger, verifikation og publicering. Begge forsøg brugte tilsammen 95.613 rå tokens og 775.790 vægtede enheder. Hvert forsøg har eget budget.','',
delivery26?.done?'PR #'+delivery26.number+' blev merget '+delivery26.merged+' ([mergecommit]('+base+'/commit/'+delivery26.mergeCommit+')). Factory-botten satte [Done]('+base+'/issues/26#event-'+delivery26.done.event+') '+delivery26.done.at+', '+seconds(delivery26.merged,delivery26.done.at)+' sekunder efter merge. Fra første Approved til Done gik '+fmt(seconds('2026-12-18T02:38:56Z',delivery26.done.at))+'.':'Afventer dokumenteret merge og automatisk Done.','',
'Kør `node check26.mjs` fra docs/exam/metrics på en checkout med PR #27. Den supplerende kontrol sammenligner 9.331 inputlister med en reference for seks titler og længder fra nul til fem. Den er adskilt fra fabrikkens egne tre tests.','',
'## Forbrug og tekniske tider','',
'- #17, tredje forsøg. 322.122 rå tokens mod 300.000, svarende til 7,37 % over grænsen. [PR #20]('+base+'/pull/20) angiver 289.445 cachede inputtokens. Den nye vægtning giver retrospektivt 1.228.185 enheder.',
'- #21, accepteret forsøg. Ifølge den lokale driftsnote tog reservation til resultat 138 sekunder og Oracle-verifikation 150 sekunder. Merge til Done tog 48 sekunder. Rapporteret input 174.550, heraf 151.015 cachede. Output 2.616. I alt 177.166 tokens. (174.550 − 151.015) × 20 + 151.015 + 2.616 × 100 = 883.315 enheder, 49,1 % af 1.800.000.',
'- Kilden til de lokale tider og forbrug på #21 er LivingFactory-Basic-AB-Engineering-Lessons.md, 17. december 2026, kontrolforløbet trin 2–5. PR #22 bekræfter run og tests. Den offentlige PR-tekst alene dokumenterer ikke forbrugstallene. Enhederne er ikke en faktura. De to opgaver har forskellig kompleksitet og forskellige stopvilkår. Ingen effekt af budgetændringen kan isoleres.','',
'## Reproduktion','',
'Kør `node measure.mjs` fra mappen. Kontrollen læser snapshot.json og skriver kun Markdown til standardoutput. Med GitHub CLI kan `node measure.mjs --refresh` læse aktuelle kommentarer og labels. PR #27’s merge og #26’s automatiske Done-hændelse genindlæses som standard. Tilføj `--save` for at gemme et opdateret snapshot. Kontrollér nye resultater manuelt før publicering. Faste hændelsesfortolkninger og lokale målinger er historiske. Der hentes ingen logindhold eller secrets.',''
].join('\n');
if(process.argv.includes('--refresh')&&process.argv.includes('--save'))fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
process.stdout.write(md);
