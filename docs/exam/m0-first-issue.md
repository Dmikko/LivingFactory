# Første Basic A-leverance

Dette er den historiske kladde til den første Basic A-opgave. Se [Issue #5](https://github.com/Dmikko/LivingFactory/issues/5) og [PR #6](https://github.com/Dmikko/LivingFactory/pull/6) for den udførte leverance.

## Issue-kladde til ejeren

**Titel** · Queue-board skal vise og afslutte navngivne opgaver i FIFO-rækkefølge

**Labels ved oprettelse** · `Ideas` og `Manual`

Queue-board tæller i dag ventende opgaver uden at vise, hvad der venter. Tilføj et titelfelt, og vis køen som en ordnet liste. Lad brugeren afslutte den ældste ventende opgave med **Finish next task**.

### Acceptkriterier

1. Brugeren kan tilføje en opgave med **Add task** eller Enter i titelfeltet. Titler trimmes, og tomme titler afvises uden at ændre køen.
2. Listen viser opgaverne i indsættelsesrækkefølge. Ens titler er tilladt og vises som separate opgaver. Titler vises som almindelig tekst.
3. **Finish next task** fjerner præcis den første opgave. Knappen er deaktiveret i en tom kø. Statusfeltet viser det aktuelle antal ved hjælp af den eksisterende `queueText`-funktion.
4. En Node-test dækker indsættelse, rækkefølge ved gentagne afslutninger, ens titler og tom kø. En Playwright-test åbner den rigtige queue-board-side og dækker tilføjelse, blank input, liste, antal og afslutning gennem brugerfladen.

Scope er `examples/queue-board/index.html`, `examples/queue-board/queue.mjs`, en ny `examples/queue-board/queue-fifo.test.mjs` og en ny `tests/e2e/queue-board.spec.ts`. Hold køen i hukommelsen, og byg videre på den eksisterende side. Brug de eksisterende afhængigheder og scripts.

**Verifikation i leverance-PR'en**

```sh
node --test examples/queue-board/queue.test.mjs examples/queue-board/queue-fifo.test.mjs
npm run test:e2e -- tests/e2e/queue-board.spec.ts
```

## Gennemfør forløbet efter review

1. Åbn integrations-PR'en fra `codex/m0-canonical-exam-base` mod `milestone/review-integration`. Bekræft, at publiceringen kan ske uden et hosting-release. Vent på **Quality** på PR'en. Brug **Create a merge commit**, så både default- og staginghistorikken bliver forfædre til den kanoniske base.
2. Opret ovenstående Issue som repositoryets ejer. Autorisér særskilt brug af den afgrænsede Basic A-konfiguration på den private Core. Sæt dér `EXAM_BASE_BRANCH=milestone/review-integration`, `FACTORY_REFINEMENT_MODE=manual`, `FACTORY_REFINEMENT_ISSUE=<Issue-nummer>` og `FACTORY_EXAM_ACTIONS_ENABLED=0`. Core skal køre den gennemgåede Basic A-rettelse. GitHub App-installationen skal kunne skrive Issues og læse Pull requests. Behold eksisterende runner-tags.
3. Kør LF-01 manuelt, når refinements metode og eventuelt modelforbrug er autoriseret. Gennemgå den publicerede specifikation med filscope og test. Afklar åbne spørgsmål i Issuet og gentag refinement. Ejeren sætter selv **Approved** på den aktuelle specifikation og kører LF-02 manuelt. Kontrollér **Building** før implementeringen.
4. Start den manuelle Codex-session på `issue-N` fra den aktuelle `origin/milestone/review-integration`. Gennemfør de aftalte ændringer og tests, og åbn en PR fra samme repository med `issue-N` som head og `milestone/review-integration` som base. Tilføj `Closes #N` og de observerede testresultater til PR'en.
5. Kør LF-04 manuelt og bekræft **Your QA**. Efter ejerens review og merge kører LF-04 igen og registrerer **Done**. Gem Issue-, PR- og CI-links som leverancebevis.
