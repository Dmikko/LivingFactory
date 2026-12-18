# Semantisk opslag og kravforslag · 18. december 2026

Importér bench.json for at måle rangeringen eller rag.json for at køre samme opslag med Qwen. Angiv lokal Ollama-forbindelse til Qwen og tilpas URL for Embed batch. Triggeren er manuel. De to workflows har en indlejret kopi af de seks leverancer, som kan læses i sources.json. Ingen live-synkronisering eller adgang til GitHub kræves. Eksporterne indeholder ingen credentials.

## Reproduktion

Brug bge-m3:latest via Ollama /api/embed. Input for hver leverance er what og første acceptkriterium fra seneste specifikation. Alle 30 kriterier er arkiveret. De fire ændrede filstier pr. PR er ens i dette udsnit. Questions er spørgsmål fra den afsluttende specifikation, ikke en optælling af afklaringer. Fejlen på #21 er sammenfattet fra ejerens feedback. Null betyder ingen registreret fejl i dette udtræk. Det er ikke bevis for fejlfri drift.

Kørsel 53824 sammenligner tre faste forespørgsler med seks vektorer ved hjælp af cosinuslighed i n8n. Den forventede sag bruges kun ved evaluering. Resultatet var 3 af 3 korrekte førstepladser i denne lille prøve. Kørsel 53828 gentog opslaget, gav det bedst matchende uddrag til Qwen og gemte det faktiske input og svar. Valg af kilde sker i workflowet. Modellen har ikke selv valgt søgeværktøj her.

| Sag | Manuel læsning af svar |
| --- | --- |
| #11 | Korrekt kapacitet og uændret kø. Fravær af fejloplysninger skal læses som ukendt. |
| #9 | Korrekt formel og regneeksempel for position 3. |
| #21 | Rigtig årsag til de to fejl, men "2 out of 2" er ikke dokumenteret. Svaret mangler også et selvstændigt acceptkriterium. |

Feltet cited kontrollerer kun henvisningen. Det validerer ikke indholdet. Resultaterne kan ikke generaliseres til andre opgaver.

## Vedvarende hukommelse i Neo4j

Brug en dedikeret Neo4j-database ved reproduktion. Forsøget blev kørt med en delt database, særskilte LF-labels og eget indeks. Det giver logisk afgrænsning, ikke adskilte brugerrettigheder. Eksporterne bruger eksempelværten neo4j. Vælg egne HTTP Basic Auth-forbindelser i database-noderne. Tilpas Ollama-adressen og vælg Ollama-forbindelse til Qwen. Importen kræver skriverettigheder og ret til at oprette indeks. Læseflowet behøver kun opslag. Gem aldrig adgangsoplysninger i eksporter.

1. Importér ing.json og kør manuelt. n8n indlejrer seks opgaver, danner vektorer med bge-m3 og gemmer dem sammen med specifikationer og relationer i Neo4j. Ved nye GitHub-leverancer skal kildeudtrækket opdateres. Importen afspejler ikke automatisk sletninger.
2. Kør pre.json og kontrollér ONLINE samt antal. Kørsel 53838 gemte rækkerne og stoppede før indeksoprettelse på grund af en ugyldig n8n-expression. 53842 gentog importen med MERGE og rettet indeksanmodning. 53843 målte seks opgaver, seks PR'er, fire filer, seks LF_DELIVERED_BY-relationer og 24 LF_CHANGED-relationer.
3. Kør graph.json. Redigér q i Questions for at afprøve et nyt spørgsmål. expect bruges kun til kontrol. Vektorsøgningen finder tre kandidater. Grafen knytter dem til PR'er og filer. Kun den bedst rangerede sags krav, første kriterium og eventuelle fejl sendes med spørgsmålet til Qwen. Se Record answers. Der er ingen tærskel for irrelevante spørgsmål. Brug kun forsøget med relevante opgaver og gennemgå svarene.
4. neo4j.cypher viser de anvendte forespørgsler til manuel inspektion. Brug workflowet til at levere parametrene.

## Kørsel 53844 · gennem Neo4j

Tre af tre valgte spørgsmål ramte det ønskede issue på førstepladsen. Qwen angav alle tre kilder. I #9 var regneeksemplet korrekt. I #11 foreslog modellen en returværdi eller exception uden belæg i det udleverede kriterium. I #21 blev en tidligere fejl i testens tekstudtræk fejlagtigt til et nyt krav om placering af knappen i et bestemt span. Et menneske bør afvise det krav. Resultaterne måler opslag og adskiller det fra faglig vurdering af forslagene. Dette er efterprøvning af kendte emner, ikke en blind evaluering.
