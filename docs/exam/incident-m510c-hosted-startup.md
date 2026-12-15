# M5.10C · Første hosted eksamensforsøg

[Actions-run 49404440311](https://github.com/Dmikko/LivingFactory/actions/runs/49404440311) brugte `factory-runner-v3` på `429c16187d415afe821fee39991625a951da03d9`. Buildtrinnet bestod. Kodningstrinnet fejlede efter cirka to sekunder. Den sidste konkrete loglinje var oprettelsen af den isolerede worktree. Uafhængig verifikation og artefaktpublicering blev sprunget over. Actions og Core registrerede forsøget som fejlet. Det faktiske model- og tokenforbrug er ukendt, fordi kørslen hverken indeholdt brugsmålinger eller publicerede en kvittering.

Worktree-loggen afgrænsede undersøgelsen til credential-fil, Docker-netværk, relæ, agentcontainer, mountrettigheder og App Server-opstart. GitHub-loggen havde én generisk fejl og kunne ikke skelne mellem disse trin. En lokal Linux/x86-64 Docker-prøve med samme agentimageopskrift og dummycredential nåede relæet via det interne DNS-navn. Relæet afviste probe-GET med `403`. Credential-mounten var `0400` for relæets UID 1001, og agenten havde skrivbar worktree, skrivebeskyttet Git-mount, privat Codex-home og ingen credential eller Docker-socket. Prøven reproducerede derefter et exit under initialiseringen af Codex CLI 0.171.0 med `invalid transport` i `mcp_servers.node_repl`.

Hosted App Server fik tilføjet et `enabled=false`-felt til en MCP-server, der slet ikke fandtes i dens friske home. Det oprettede en konfiguration uden en transport. Hosted-opstart udelader nu det felt. De eksisterende kontroller deaktiverer stadig registrerede eksterne værktøjer og afviser aktiv MCP-adgang før første turn. Runnerens fejllog angiver fase og en fast fejlkategori, eksempelvis `phase=codex-initialize, category=codex-process-exited`. Underprocessers rå output, payloads og credentials indgår ikke i fejllinjen.

## Reproducerbar offline kontrol

Linux-prøven i `scripts/probe-hosted-exam-startup.mjs` opretter et midlertidigt Git-repository og kører den rigtige runner frem til App Serverens MCP-kontrol. Den bruger en dummycredential og interne Docker-netværk til både agent og relæ, stopper før `turn/start` og kontrollerer oprydning. På en betroet lokal Docker-engine kan prøven køres sådan:

```sh
docker build --target agent -f ops/cloud/Dockerfile -t living-factory-agent:m510c-smoke .
docker build --target core -f ops/cloud/Dockerfile -t living-factory-core:m510c-smoke .
docker run --rm --network none --user 1001:1001 --group-add 0 -e HOME=/tmp \
  --mount type=bind,source=/tmp,target=/tmp \
  --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock \
  --entrypoint node living-factory-core:m510c-smoke \
  /opt/factory/scripts/probe-hosted-exam-startup.mjs living-factory-agent:m510c-smoke
```

Docker-socketen bruges af den betroede testharness. Agenten og relæet har hverken socket eller ekstern netværksadgang under prøven.

## Klargøring til næste release

`factory-runner-v3` forbliver på den eksisterende SHA. Når en ny release er særskilt godkendt, push den verificerede rettelse, beskyt det præcise `factory-runner-v4` mod opdatering og sletning og opret tagget på rettelsens gennemgåede commit. Workflowfilen er uændret og skal fortsat matche default branch byte for byte. Ændring af det tilladte environment-tag og staging-Cores betroede tag/SHA kræver særskilt godkendelse. Et nyt forsøg kræver også en ny menneskelig godkendelse. Det fejlede run forbliver den oprindelige evidens.
