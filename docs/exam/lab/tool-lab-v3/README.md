# Living Factory · Tool Lab v3

Manuel n8n-prøve med en lokal Qwen3 4B Instruct. Modellen får tre opgaver og vælger mellem tre læseværktøjer. Instruktionen kræver opslag, men angiver ikke hvilket værktøj en given opgave skal bruge. n8n registrerer modelvalg og værktøjernes svar. Opgaverne ændrer hverken GitHub eller den kørende fabrik.

## Efterprøv forsøget

Importér LF-Tool-Lab-v3.json i n8n. Vælg en lokal Ollama-forbindelse i Local Qwen med qwen3:4b-instruct. Brug Execute Workflow og åbn Verify tool evidence. Sammenhold output og steps for hver opgave. Ved ændring af opgaverne skal du også tilpasse kontrollens forventninger, som følger rækkefølgen. Genkørsler kan give andre resultater.

## Hvad måles?

1. Valg af filopslag og korrekt sti til Queue Boards Node-test.
2. Valg af kravhistorik og omtale af både kapaciteten fem og afvisning. Læs separat, om svaret også kræver uændret kø.
3. Valg af ejeropslag og spørgsmål om udløbstid uden et selvvalgt minuttal.

DRAFT er et udkast. ASK_OWNER er et formuleret spørgsmål, der ikke sendes. HOLD betyder at en simpel kontrol ikke er opfyldt. Kontrollen er en afgrænset teksttest og kan overse semantiske fejl.

## Datagrundlag

De to første værktøjer returnerer faste uddrag baseret på https://github.com/Dmikko/LivingFactory/blob/471ce36/examples/queue-board/queue-fifo.test.mjs. Det tredje returnerer en konstrueret situation uden ejerbeslutning. Hvert værktøj har ét fast svar uanset søgeteksten. Forsøget måler værktøjsvalg og brug af kontekst. Det afprøver hverken live GitHub-søgning, generel søgekvalitet eller produktionsflowets Waiting for you.
