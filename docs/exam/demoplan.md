# Mundtlig demonstration · 10 minutter

Kør [den lokale demo](../../README.md#start-locally) uden credentials. Brug de gemte GitHub- og Lab-resultater til den operationelle gennemgang. Åbn fanerne på forhånd, og hold login, udviklerværktøjer og credential-paneler ude af skærmdelingen.

| Tid | Vis | Fortæl |
| --- | --- | --- |
| 0:00–1:00 | [Rapport](rapport.pdf) og [arkitekturdiagram](../../ARCHITECTURE.md#protected-staging) | Følg GitHub, n8n, Core, runner og Oracle-verifier. Peg på godkendelse før dispatch og menneskelig QA før merge. |
| 1:00–2:30 | [Hub-demo](../../README.md#explore-the-factory) og [Queue Board](../../README.md#run-the-queue-board-example) | Hubben viser den fælles projektion i 3D og listevisning. Queue Board er det lille projekt, som leverancerne ændrede. |
| 2:30–4:30 | [Issue #24](https://github.com/Dmikko/LivingFactory/issues/24) og [LF-01](../../workflows/exam/LF-01.json) | Minuttriggeren raffinerede en idé til `Ready for approval` uden coding-run. Vis specifikation og afgrænsning. |
| 4:30–7:30 | [Issue #26](https://github.com/Dmikko/LivingFactory/issues/26), [PR #27](https://github.com/Dmikko/LivingFactory/pull/27) og [Basic B-evidens](../cloud-exam.md#live-basic-b-clarification) | Vis agentens spørgsmål, ejerens svar og nye godkendelse, uafhængig verifikation, automatisk PR og ejers merge. LF-04 satte `Done` efter 44 sekunder. |
| 7:30–9:15 | [Lab-oversigter](lab/README.md#se-forløbene-uden-at-installere-n8n) og [Lab-resultater](lab/README.md#resultater-og-afgrænsning) | Vis Qwen-forsøg og Neo4j-retrieval. Skeln mellem fund af den forventede kilde og kvaliteten af det genererede svar. |
| 9:15–10:00 | [Evidensmatrix](../cloud-exam.md#evidence-matrix) og [metrics](metrics/README.md) | Vis de registrerede fejlforløb, de manuelle indgreb og hvad målingerne dækker. |

Den gemte [offline Actions-rehearsal](https://github.com/Dmikko/LivingFactory/actions/runs/48124603264) og de [historiske staging-noter](../protected-staging.md) kan bruges til spørgsmål om tidligere forsøg. Vis driftsforløbene fra de gemte resultater, så gennemgangen ikke kræver ny modelbrug eller ændringer i n8n.
