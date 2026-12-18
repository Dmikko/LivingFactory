# Living Factory · Supplerende forsøg 18. december 2026

Manuelle forsøg ved siden af LF-01 til LF-04. Ingen af forsøgene godkender kode eller ændrer GitHub.

## Procesprototype (rapportens side 2)

Importér LF-Full-Pipeline-Lab.json i n8n og brug Execute Workflow. LF-Lab-53618.json indeholder de 12 registrerede udfald. Code og Switch udfører beslutninger på syntetiske input. No Operation viser integrationspunkter. Ejersvar, model, tests, SHA-værdier og eksterne systemer er simuleret. Antallet af scenarier siger intet om produktionssikkerhed eller fuld grendækning.

## Lokalt review (rapportens side 4)

Importér LF-Qwen-Review.json, vælg egen Ollama-forbindelse og modellen qwen3:4b-instruct. Kør manuelt. LF-Qwen-53657.json viser de to oprindelige svar. Modellen får kun kravet og ét konstrueret kodeudsnit ad gangen. De forventede beslutninger anvendes til sammenligning bagefter. Modellen kan svare anderledes ved gentagelser. Ingen ændring af issue #24.

Kør node check-guards.mjs for at efterprøve JavaScript-udtrykkene uden model. check-results.jsonl indeholder de observerede resultater. Scriptet bekræfter eksplicit, at første variant fejler for tre mellemrum, mens den anden består de tre eksempler.
