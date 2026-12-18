# Living Factory · Supplerende n8n-forsøg

Forsøgene er manuelle og adskilt fra [LF-01–LF-04](../../../workflows/exam) og de [operationelle Basic A/B-leverancer](../../cloud-exam.md#evidence-matrix). Lab-forsøgene udfører ingen kodegodkendelser, GitHub-PR-publicering eller merges.

## Se forløbene uden at installere n8n

De to oversigter er tegnet ud fra eksporternes noder og forbindelser. De 12 noter vises som afsnitsoverskrifter. Hvert workflow har 151 øvrige noder. Grå No Operation-noder markerer trin i simuleringen. Importér JSON-filerne i et isoleret n8n-miljø for at se de præcise indstillinger og forbindelser.

| Forløb | Oversigt | n8n-eksport |
| --- | --- | --- |
| v1 · Manuel simulation | [Zoom ind på v1](pipeline-v1.png) | [JSON](lab/LF-Full-Pipeline-Lab.json) |
| v2 · Simulation med to Ollama-noder | [Zoom ind på v2](pipeline-v2.png) | [JSON](lab-v2/LF-Full-Pipeline-Lab-v2.json) |
| Lokalt review | Qwen | [JSON](lab/LF-Qwen-Review.json) |
| v3 · Værktøjsvalg | Tre værktøjer | [JSON](tool-lab-v3/LF-Tool-Lab-v3.json) |
| v4 · Hukommelse | Fem separate workflows | [Indeks](memory-v4/pre.json) · [Import](memory-v4/ing.json) · [Benchmark](memory-v4/bench.json) · [RAG](memory-v4/rag.json) · [Graf](memory-v4/graph.json) |

Vælg en JSON-fil på GitHub, hent råfilen med **Download raw file**, og brug **Import from File** i n8n. Du kan inspicere grafen uden at aktivere eller starte den. Se vejledningen herunder før eventuel kørsel.

## Resultater og afgrænsning

| Version og vejledning | Gemt evidens | Afgrænsning |
| --- | --- | --- |
| [Lab v1 · Procesprototype og review](lab/README.md) | [53618](lab/LF-Lab-53618.json) dokumenterer 12 simulerede scenarier i en prototype med 163 noder. [53657](lab/LF-Qwen-53657.json) dokumenterer et særskilt lokalt reviewforsøg. | Procesintegrationen og scenarierne er simulerede. Review ser to konstruerede kodeeksempler. Qwen overså fejlen i varianten uden trim. |
| [Lab v2 · Qwen i procesprototypen](lab-v2/LF-v2.md) | [53716 og 53720](lab-v2/LF-Qwen-v2-evidence.json) dokumenterer afvist modeloutput og derefter 12/12 forventede scenarieudfald. | Refinement og review er reelle lokale Qwen-kald. Øvrige eksterne integrationer er simulerede. AI-review godkendte også den fejlbehæftede variant. Den deterministiske test stoppede den. |
| [Lab v3 · Værktøjsvalg](tool-lab-v3/README.md) | [53743](tool-lab-v3/LF-53743.json) dokumenterer 3/3 korrekte værktøjsvalg fra den lokale Qwen-agent. | De tre værktøjer bruger faste referenceoplysninger. Et korrekt valg beviser kun det afgrænsede værktøjsvalg. |
| [Lab v4 · Vedvarende Neo4j-hukommelse og RAG](memory-v4/README.md) | [53843](memory-v4/graph-counts-53843.json) tæller seks historiske opgaver, seks PR’er, fire filer og 30 relationer. [53844](memory-v4/graph-53844.json) gav 3/3 korrekte førstepladser med BGE-M3-vektorer på 1024 dimensioner og Qwen-baseret RAG. [Kildeudtrækket](memory-v4/sources.json) indeholder 30 acceptkriterier. | Afgrænset GitHub-udtræk uden automatisk LF-01–LF-04-synkronisering. Rangering og svar vurderes særskilt. #11 omfortolkede returværdien, og #21 gjorde en historisk testfejl til et nyt krav. |

## Importér i et isoleret Lab-miljø

| Lab | Importér kun disse workflowfiler |
| --- | --- |
| V1 | [LF-Full-Pipeline-Lab.json](lab/LF-Full-Pipeline-Lab.json), [LF-Qwen-Review.json](lab/LF-Qwen-Review.json) |
| V2 | [LF-Full-Pipeline-Lab-v2.json](lab-v2/LF-Full-Pipeline-Lab-v2.json) |
| V3 | [LF-Tool-Lab-v3.json](tool-lab-v3/LF-Tool-Lab-v3.json) |
| V4 | [bench.json](memory-v4/bench.json), [rag.json](memory-v4/rag.json), [ing.json](memory-v4/ing.json), [pre.json](memory-v4/pre.json), [graph.json](memory-v4/graph.json) |

Alle ni eksporter er inaktive og blev importeret og eksporteret igen i en separat n8n-container uden netværk, driftsdatabase eller credentials. Ingen workflow blev aktiveret eller kørt under importkontrollen. Resultat-JSON og `sources.json` er evidensfiler.

Bind egne testforbindelser i det isolerede miljø. Modellernes navne er `qwen3:4b-instruct` og `bge-m3:latest`. Tilpas de interne Ollama- og Neo4j-eksempeladresser til testnetværket. Brug kun en særskilt testdatabase til flows, der skriver grafdata eller opretter indeks. Bind læseadgang til opslag og afgræns skriveadgangen til importen. Gem credentialværdier, rå private input og sessioner uden for Git.

## Kontrollér de gemte udfald

Kør `node verify.mjs` fra `docs/exam/lab/`. Testen kontrollerer de gemte udfald, værktøjsvalg, graf- og retrievalreferencer samt eksportstruktur uden modelkald eller databaseforbindelse. Modelsvarets faglige begrænsninger er dokumenteret i de enkelte vejledninger. Bevar filnavne, mappestruktur og oprindelige kørselshenvisninger, når evidensen suppleres.
