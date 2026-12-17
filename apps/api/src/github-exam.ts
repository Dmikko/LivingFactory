import { createSign } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
export type Issue = {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: string;
  user: { id: number; type: string };
  labels: { name: string }[];
  pull_request?: unknown;
};
export type Comment = {
  id: number;
  body: string;
  user: { id: number; type?: string };
  created_at: string;
  updated_at: string;
};
export type IssueEvent = {
  id: number;
  event: string;
  label?: { name: string };
  actor: { id: number; type: string } | null;
  created_at: string;
};
export class GitHubExam {
  private cached?: { value: string; until: number };
  private publicationToken?: { value: string; until: number };
  readonly repo: string;
  readonly operator: number;
  readonly bot: number;
  readonly base: string;
  private appId: string;
  private installation: string;
  private pem: string;
  private repoId: number;
  private readonly intakeOnly: boolean;
  private readonly stagingDispatch: boolean;
  private readonly stagingManual: boolean;
  constructor(config: {
    repo: string;
    repoId: number;
    operator: number;
    bot: number;
    appId: string;
    installation: string;
    pem: string;
    base: string;
    intakeOnly?: boolean;
    stagingDispatch?: boolean;
    stagingManual?: boolean;
  }) {
    if (
      !/^[\w.-]+\/[\w.-]+$/.test(config.repo) ||
      !/^\d+$/.test(config.installation) ||
      !/^\d+$/.test(config.appId) ||
      !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(config.base) ||
      ![config.repoId, config.operator, config.bot].every(
        (n) => Number.isSafeInteger(n) && n > 0,
      )
    )
      throw Error("Invalid repository or installation binding.");
    this.repo = config.repo;
    this.repoId = config.repoId;
    this.operator = config.operator;
    this.bot = config.bot;
    this.appId = config.appId;
    this.installation = config.installation;
    this.pem = config.pem;
    this.base = config.base;
    this.intakeOnly = config.intakeOnly ?? false;
    this.stagingDispatch = config.stagingDispatch ?? false;
    this.stagingManual = config.stagingManual ?? false;
  }
  private async token(publication = false) {
    const scoped = this.stagingDispatch && publication;
    const cached = scoped ? this.publicationToken : this.cached;
    if (cached && cached.until > Date.now()) return cached.value;
    const t = Math.floor(Date.now() / 1000),
      b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url"),
      unsigned =
        b64({ alg: "RS256", typ: "JWT" }) +
        "." +
        b64({ iat: t - 60, exp: t + 540, iss: this.appId }),
      sig = createSign("RSA-SHA256")
        .update(unsigned)
        .sign(this.pem, "base64url");
    const r = await fetch(
      "https://api.github.com/app/installations/" +
        this.installation +
        "/access_tokens",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + unsigned + "." + sig,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          repository_ids: [this.repoId],
          permissions: scoped
            ? { contents: "write", pull_requests: "write" }
            : this.stagingDispatch
            ? { issues: "write", contents: "read" }
            : this.stagingManual
            ? { issues: "write", pull_requests: "read" }
            : this.intakeOnly
            ? { issues: "write" }
            : { contents: "write", issues: "write", pull_requests: "write" },
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!r.ok)
      throw Error("GitHub installation authentication failed: " + r.status);
    const data = await r.json();
    const minted = {
      value: data.token,
      until: Date.parse(data.expires_at) - 120000,
    };
    if (scoped) this.publicationToken = minted;
    else this.cached = minted;
    return minted.value;
  }
  async request<T>(
    path: string, method = "GET", body?: unknown, labelTarget?: "pullRequest",
  ): Promise<T> {
    const route = path.split("?")[0];
    const prLabel = labelTarget === "pullRequest" &&
      method === "POST" && /^\/issues\/\d+\/labels$/.test(path);
    if (labelTarget && !prLabel) throw Error("Unsupported pull request label operation.");
    const publication = route.startsWith("/pulls") || prLabel;
    const allowed =
      method === "GET"
        ? /^\/(?:issues(?:\/\d+(?:\/(?:comments|events))?)?|pulls(?:\/\d+(?:\/reviews)?)?)$/.test(
            route,
          )
        : method === "POST"
          ? /^\/(?:issues\/\d+\/(?:comments|labels)|pulls)$/.test(route)
          : method === "DELETE"
            ? /^\/issues\/\d+\/labels\/[\w% -]+$/.test(route)
            : method === "PATCH" &&
              /^\/pulls\/\d+$/.test(route) &&
              Object.keys(body ?? {}).join(",") === "body";
    if (!allowed) throw Error("Unsupported exam operation.");
    if (this.stagingManual && publication && method !== "GET")
      throw Error("Manual staging only reads pull requests.");
    if (!path.startsWith("/") || path.includes("..") || path.includes("\\"))
      throw Error("Invalid GitHub route.");
    const r = await fetch("https://api.github.com/repos/" + this.repo + path, {
      method,
      headers: {
        Authorization: "Bearer " + (await this.token(publication)),
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw Error("GitHub " + method + " failed: " + r.status);
    return r.status === 204 ? (undefined as T) : await r.json();
  }
  async pages<T>(path: string) {
    const all: T[] = [];
    for (let p = 1; p <= 100; p++) {
      const batch = await this.request<T[]>(
        path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + p,
      );
      all.push(...batch);
      if (batch.length < 100) return all;
    }
    throw Error("GitHub page limit reached.");
  }
  issue(n: number) {
    return this.request<Issue>("/issues/" + n);
  }
  comments(n: number) {
    return this.pages<Comment>("/issues/" + n + "/comments");
  }
  events(n: number) {
    return this.pages<IssueEvent>("/issues/" + n + "/events");
  }
  async comment(n: number, marker: string, body: string) {
    const tag = "<!-- lf:" + marker + " -->";
    if (
      !(await this.comments(n)).some(
        (c) => c.user.id === this.bot && c.body.startsWith(tag),
      )
    )
      await this.request("/issues/" + n + "/comments", "POST", {
        body: tag + "\n" + body,
      });
  }
  async git(cwd: string, args: string[]) {
    const fetching =
      args.length === 4 &&
      args[0] === "fetch" &&
      args[1] === "--no-tags" &&
      args[2] === this.remote &&
      (args[3] === "refs/heads/" + this.base ||
        /^refs\/heads\/issue-[1-9]\d*$/.test(args[3]));
    const publishing =
      args.length === 3 &&
      args[0] === "push" &&
      args[1] === this.remote &&
      /^[0-9a-f]{40,64}:refs\/heads\/issue-[1-9]\d*$/.test(args[2]) &&
      !args[2].endsWith(":refs/heads/" + this.base);
    if (!fetching && !publishing)
      throw Error("Unsupported exam Git operation.");
    const token = await this.token(publishing),
      auth = Buffer.from("x-access-token:" + token).toString("base64");
    try {
      return (
        await exec(
          "git",
          [
            "-c",
            "core.hooksPath=" +
              (process.platform === "win32" ? "NUL" : "/dev/null"),
            "-c",
            "credential.helper=",
            "-c",
            "push.followTags=false",
            "-c",
            "fetch.recurseSubmodules=false",
            ...args,
          ],
          {
            cwd,
            timeout: 60000,
            windowsHide: true,
            env: {
              ...process.env,
              GIT_TERMINAL_PROMPT: "0",
              GIT_CONFIG_COUNT: "1",
              GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
              GIT_CONFIG_VALUE_0: "Authorization: Basic " + auth,
            },
          },
        )
      ).stdout.trim();
    } catch {
      throw Error(
        "Repository synchronization failed. Inspect branch identity and App permissions.",
      );
    }
  }
  get remote() {
    return "https://github.com/" + this.repo + ".git";
  }
}
