# Full Pipeline Lab v2 · Living Factory

Dette er et separat forsøg i n8n. LF-01 til LF-04 er uændrede. Begge modeltrin bruger qwen3:4b-instruct via Ollama. De er afgrænsede modelkald uden værktøjsadgang.

## Sådan viser du forsøget

1. Åbn Full Pipeline Lab v2 i n8n. Ved import af den vedlagte JSON skal du selv vælge en Ollama-forbindelse i de to Qwen-noder. Ingen credentials indgår i eksporten.
2. Vælg Execute Workflow. Lad workflowet være upubliceret. Se input i 00 · Testdata.
3. Åbn 02 · Qwen refinement og 02 · Validér svar og bind filscope. Én fælles opgave bruges på tværs af scenarierne. Tomt input bliver afvist lokalt. Modellen får ingen rettigheder til at vælge filer.
4. Åbn 07 · Test tre titler og sammenlign. Find Testfejl og Normal. Sammenlign reply, checks og disagreement. Testene bruger faste JavaScript-udtryk på en tom streng, tre mellemrum og Task. Vilkårlig tekst fra modellen bliver aldrig eksekveret.
5. Følg resultatet til 08 · Stop ved Stuck eller SLUT · Leveret. I det gemte evidenssæt kan du køre node verify-lab.mjs for at efterprøve de registrerede udfald uden modelkald.

## Afgrænsning

Der er 12 syntetiske scenarier med delte input. De er ikke 12 uafhængige evalueringer af modellen. GitHub, ejerbeslutninger, kodeproduktion, verificeringsmiljø, CI og merge er simuleret. Funktionskontrollen er lokal JavaScript-logik i n8n. Den tester to kendte varianter. Den bygger ikke kode fra et repository. Det rådgivende review ser kravet og kodevarianten, ikke testfacit. Systemet anvender sin egen kontrol af testresultat og simuleret SHA.

## Observationer 18. december

- Kørsel 53716 stoppede, fordi modellen skrev acception. Kravet om acceptance blev håndhævet.
- Kørsel 53720 brugte en eksplicit JSON-skabelon. Den gav 12 forventede sluttilstande. Modellen listede testinput uden at angive udfaldet tydeligt i hvert acceptkriterium. Skemavalidering kan ikke alene afgøre om en specifikation er brugbar.
- Qwen godkendte også den fejlbehæftede variant. Kontrollen af tre mellemrum stoppede Testfejl ved Stuck. Det er ét modeksempel på, at et AI-review kan overse en fejl.
