# Fire Basic B-forløb i Living Factory

GitHub-udtræk 2026-12-18T02:59:20.902Z · Tider vises som timer:minutter:sekunder.

| Issue | Labels | Specifikationer | /refine | Ejersvar efter specifikation | Resultatkommentarer i rækkefølge | Leverance |
|---|---|---:|---:|---:|---|---|
| [#13](https://github.com/Dmikko/LivingFactory/issues/13) | Stuck | 3 | 2 | 2 | [Streamfejl](https://github.com/Dmikko/LivingFactory/issues/13#issuecomment-7751233567) → [Forbrugsgrænse](https://github.com/Dmikko/LivingFactory/issues/13#issuecomment-7751723130) → [Afbrudt stream og 429](https://github.com/Dmikko/LivingFactory/issues/13#issuecomment-7753161996) | — |
| [#17](https://github.com/Dmikko/LivingFactory/issues/17) | Stuck | 2 | 1 | 2 | [Spørgsmål](https://github.com/Dmikko/LivingFactory/issues/17#issuecomment-7785587878) → [Afbrudt](https://github.com/Dmikko/LivingFactory/issues/17#issuecomment-7786347438) → [Tokenloft](https://github.com/Dmikko/LivingFactory/issues/17#issuecomment-7787194578) | [PR #19](https://github.com/Dmikko/LivingFactory/pull/19) (manuel) |
| [#21](https://github.com/Dmikko/LivingFactory/issues/21) | Done, Flagged | 2 | 1 | 1 | [E2E afvist](https://github.com/Dmikko/LivingFactory/issues/21#issuecomment-7792800962) | [PR #22](https://github.com/Dmikko/LivingFactory/pull/22) (merged) |
| [#26](https://github.com/Dmikko/LivingFactory/issues/26) | Done | 1 | 0 | 1 | [Spørgsmål](https://github.com/Dmikko/LivingFactory/issues/26#issuecomment-7828306226) | [PR #27](https://github.com/Dmikko/LivingFactory/pull/27) (merged) |

**0 af 4** nåede en leverance i første forsøg. To første forsøg stoppede med spørgsmål (#17 og #26), ét med en streamfejl (#13) og ét i uafhængig test (#21). #26 blev designet til at spørge. Tallene beskriver disse fire udvalgte opgaver og kan ikke bruges til at forudsige en generel succesrate.

Der er 8 specifikationskommentarer, 4 eksplicitte /refine-kommentarer og 6 øvrige ejerkommentarer. Optællingen omfatter hverken labels, review, QA eller driftsrettelser. En GitHub-resultatkommentar er ikke et run-ID. En vellykket publicering kan stå alene i en PR.

## Observerede tidsrum

| Hændelser | Tid |
|---|---:|
| #17 · spørgsmål → [ejersvar](https://github.com/Dmikko/LivingFactory/issues/17#issuecomment-7786299038) | 00:27:05 |
| #17 · PR oprettet → merge (manuel redning) | 00:28:06 |
| #21 · PR oprettet → merge | 00:35:09 |
| #21 · afvisning → ny feedback | 15:27:48 |
| #21 · ny feedback → PR | 00:08:17 |
| #26 · spørgsmål → [ejersvar](https://github.com/Dmikko/LivingFactory/issues/26#issuecomment-7828335530) | 00:01:43 |
| #26 · PR oprettet → merge | 00:05:14 |
| #26 · merge → [automatisk Done](https://github.com/Dmikko/LivingFactory/issues/26#event-39800708456) | 00:00:44 |

Tiderne er forskelle mellem GitHubs tidsstempler for kommentarer, PR’er og labels. De omfatter menneskelig ventetid. Det er ikke målinger af aktiv modeltid.

## Hvad fik arbejdet videre?

- **#13** · De tre [v5](https://github.com/Dmikko/LivingFactory/actions/runs/49635583251), [v6](https://github.com/Dmikko/LivingFactory/actions/runs/49661093739) og [v6-genforsøg](https://github.com/Dmikko/LivingFactory/actions/runs/49672308223) sluttede med failure. Det sidste 429-svar fastslår ikke alene, hvor begrænsningen opstod.
- **#17** · Agenten spurgte efter en afkortet tekst. Senere ramte den budgettet. [PR #19](https://github.com/Dmikko/LivingFactory/pull/19) reddede koden manuelt og tæller ikke som en automatisk levering.
- **#21** · Første kandidat blev afvist. Ny feedback førte til [PR #22](https://github.com/Dmikko/LivingFactory/pull/22) med 9/9 Node-tests og ni godkendte verifikationstrin. [LF-04-rettelsen](https://github.com/Dmikko/LivingFactory/pull/23) gjorde det muligt at fortsætte med samme commit. Det var en driftsrettelse og tæller ikke som et tredje kodeforsøg.
- **#26** · Ejeren lod reglen om store og små bogstaver stå åben. Ifølge [Core-tidslinjen](../../cloud-exam.md#live-basic-b-clarification) indgik svaret ordret i det nye job. Første forsøg gav ingen filer. Andet forsøg gav to filer, 3/3 tests og ni beståede Oracle-trin. n8n-kørsels-ID’er er ikke bevaret.

## #26 fra første godkendelse til Done

| Fase | Fra reservation til resultat | Fra godkendelse til status | Rå tokens | Vægtede enheder |
|---|---:|---:|---:|---:|
| Afklaring | 21,360 s | 91 s | 14.537 | 294.100 |
| Implementering | 44,325 s | 308 s | 81.076 | 481.690 |

Første Approved 02:38:56 UTC til Your QA 02:47:32 UTC gav 8 min. 36 sek. Heraf var 65,685 sekunder mellem reservation og resultat fordelt på to forsøg. De øvrige sekunder omfatter blandt andet ventetid, ejerhandlinger, verifikation og publicering. Begge forsøg brugte tilsammen 95.613 rå tokens og 775.790 vægtede enheder. Hvert forsøg har eget budget.

PR #27 blev merget 2026-12-18T02:52:44Z ([mergecommit](https://github.com/Dmikko/LivingFactory/commit/54d0032fd09baf96805b0df0b33fcc4fde4f27d7)). Factory-botten satte [Done](https://github.com/Dmikko/LivingFactory/issues/26#event-39800708456) 2026-12-18T02:53:28Z, 44 sekunder efter merge. Fra første Approved til Done gik 00:14:32.

Kør `node check26.mjs` fra docs/exam/metrics på en checkout med PR #27. Den supplerende kontrol sammenligner 9.331 inputlister med en reference for seks titler og længder fra nul til fem. Den er adskilt fra fabrikkens egne tre tests.

## Forbrug og tekniske tider

- #17, tredje forsøg. 322.122 rå tokens mod 300.000, svarende til 7,37 % over grænsen. [PR #20](https://github.com/Dmikko/LivingFactory/pull/20) angiver 289.445 cachede inputtokens. Den nye vægtning giver retrospektivt 1.228.185 enheder.
- #21, accepteret forsøg. Ifølge den lokale driftsnote tog reservation til resultat 138 sekunder og Oracle-verifikation 150 sekunder. Merge til Done tog 48 sekunder. Rapporteret input 174.550, heraf 151.015 cachede. Output 2.616. I alt 177.166 tokens. (174.550 − 151.015) × 20 + 151.015 + 2.616 × 100 = 883.315 enheder, 49,1 % af 1.800.000.
- Kilden til de lokale tider og forbrug på #21 er LivingFactory-Basic-AB-Engineering-Lessons.md, 17. december 2026, kontrolforløbet trin 2–5. PR #22 bekræfter run og tests. Den offentlige PR-tekst alene dokumenterer ikke forbrugstallene. Enhederne er ikke en faktura. De to opgaver har forskellig kompleksitet og forskellige stopvilkår. Ingen effekt af budgetændringen kan isoleres.

## Reproduktion

Kør `node measure.mjs` fra mappen. Kontrollen læser snapshot.json og skriver kun Markdown til standardoutput. Med GitHub CLI kan `node measure.mjs --refresh` læse aktuelle kommentarer og labels. PR #27’s merge og #26’s automatiske Done-hændelse genindlæses som standard. Tilføj `--save` for at gemme et opdateret snapshot. Kontrollér nye resultater manuelt før publicering. Faste hændelsesfortolkninger og lokale målinger er historiske. Der hentes ingen logindhold eller secrets.
