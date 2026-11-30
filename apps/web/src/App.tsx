import { apiFetch, apiUrl } from "./network";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronRight,
  CircleCheck,
  Command,
  FlaskConical,
  Flag,
  GitPullRequest,
  Layers3,
  ListTodo,
  Map as MapIcon,
  Pause,
  Play,
  Plus,
  Radio,
  Terminal,
  X,
} from "lucide-react";
import { islands, statusLabel } from "@factory/contracts";
import type {
  FactoryEvent,
  FactoryState,
  IslandId,
  Task,
} from "@factory/contracts";
import { ExecutionDetails } from "./ExecutionDetails";
import World from "./World";
import { EventGlyph, eventText, IslandIcon, time } from "./ui";

import { GoalView } from "./GoalView";
type Page = "Overview" | "Tasks" | "Approvals" | "Goals";
type Inspector =
  | { kind: "island" | "agent"; id: IslandId }
  | { kind: "task"; id: string }
  | { kind: "new" }
  | { kind: "events" };
function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label={title}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <span>{title}</span>
          <button className="icon-btn" aria-label="Close panel" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function isOpenTask(task: Task) {
  return !["completed", "failed", "cancelled"].includes(task.status);
}
function TaskRows({
  tasks,
  open,
}: {
  tasks: Task[];
  open: (id: string) => void;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Task</th>
            <th>Island</th>
            <th>Status</th>
            <th>Progress</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id}>
              <td>
                <button className="task-link" onClick={() => open(t.id)}>
                  <span className="mono task-id">{t.id.slice(0, 12)}</span>
                  {t.title}
                </button>
              </td>
              <td>
                <span className="island-name">
                  <i className={"island-dot " + t.island} />
                  {islands.find((i) => i.id === t.island)?.name}
                </span>
              </td>
              <td>
                <span className={"status " + t.status}>
                  {statusLabel[t.status]}
                </span>
              </td>
              <td>
                <div className="progress-cell">
                  <progress value={t.progress} max="100" />
                  <span>{t.progress}%</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!tasks.length && <p className="empty">No tasks here yet.</p>}
    </div>
  );
}
function EventList({
  events,
  state,
  open,
  compact = false,
}: {
  events: FactoryEvent[];
  state: FactoryState;
  open: (id: string) => void;
  compact?: boolean;
}) {
  return (
    <div className={"event-list " + (compact ? "compact" : "")}>
      {events.map((e) => (
        <button className="event-row" key={e.id} onClick={() => open(e.taskId)}>
          <span
            className={
              "event-icon " +
              ("agentId" in e.payload ? e.payload.agentId : "planning")
            }
          >
            <EventGlyph event={e} />
          </span>
          <span>
            <strong>{eventText(e)}</strong>
            <small>
              {e.taskId} ·{" "}
              {state.tasks.find((t) => t.id === e.taskId)?.title ??
                "Archived task"}
            </small>
          </span>
          <time>{time(e.timestamp)}</time>
        </button>
      ))}
      {!events.length && <p className="empty">No recent events.</p>}
    </div>
  );
}
function TaskHistory({
  task,
  state,
  open,
}: {
  task: Task;
  state: FactoryState;
  open: (id: string) => void;
}) {
  const [saved, setSaved] = useState<FactoryEvent[]>([]),
    [more, setMore] = useState(false),
    [error, setError] = useState(false);
  const endpoint = "/api/" + state.mode + "/tasks/" + task.id + "/history";
  useEffect(() => {
    const ctl = new AbortController();
    apiFetch(endpoint, { signal: ctl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const rows: FactoryEvent[] = await r.json();
        if (!ctl.signal.aborted) {
          setSaved(rows);
          setMore(rows.length === 256);
        }
      })
      .catch(() => {
        if (!ctl.signal.aborted) setError(true);
      });
    return () => ctl.abort();
  }, [endpoint]);
  const rows = [
    ...new Map(
      [...saved, ...state.events.filter((e) => e.taskId === task.id)].map(
        (e) => [e.id, e],
      ),
    ).values(),
  ].sort((a, b) => b.sequence - a.sequence);
  async function older() {
    try {
      const response = await apiFetch(
        endpoint + "?before=" + rows.at(-1)?.sequence,
      );
      if (!response.ok) throw new Error();
      const page: FactoryEvent[] = await response.json();
      setSaved((previous) => [...previous, ...page]);
      setMore(page.length === 256);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <>
      <EventList state={state} open={open} events={rows} />
      {more && (
        <button className="btn" onClick={older}>
          Older events
        </button>
      )}
      {error && <p role="status">Stored history is temporarily unavailable.</p>}
    </>
  );
}
export default function App() {
  const [mode, setMode] = useState<"demo" | "live">("demo");
  const [createMode, setCreateMode] = useState<"demo" | "live">("demo");
  const [tokenLimit, setTokenLimit] = useState(32000);
  const [profile, setProfile] = useState("local"),
    [budgetPolicy, setBudgetPolicy] = useState("cancel"),
    [softPercent, setSoftPercent] = useState(80);
  const [instructions, setInstructions] = useState(""),
    [testFile, setTestFile] = useState("");
  const [state, setState] = useState<FactoryState | null>(null),
    [online, setOnline] = useState(false),
    [page, setPage] = useState<Page>("Overview"),
    [inspect, setInspect] = useState<Inspector | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [title, setTitle] = useState(""),
    [filter, setFilter] = useState("All tasks");
  useEffect(() => {
    setOnline(false);
    setState(null);
    const stream = new EventSource(
      apiUrl(mode === "live" ? "/api/live/events" : "/api/events"),
      { withCredentials: true },
    );
    stream.addEventListener("snapshot", (ev) => {
      setState(JSON.parse(ev.data));
      setOnline(true);
    });
    stream.onerror = () => setOnline(false);
    return () => stream.close();
  }, [mode]);
  function show(i: Inspector | null) {
    setError("");
    if (i?.kind === "new") setCreateMode(mode);
    setInspect(i);
  }
  const openTask = (id: string) => show({ kind: "task", id });
  const select = (id: IslandId, agent = false) =>
    show({ kind: agent ? "agent" : "island", id });
  async function command(path: string, body: unknown, target = mode) {
    setBusy(true);
    setError("");
    try {
      const r = await apiFetch(
        (target === "live" ? "/api/live/" : "/api/") + path,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "Command failed");
      return data;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Command failed");
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function create(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const task = await command(
      "tasks",
      createMode === "demo"
        ? { title: title.trim() }
        : {
            title: title.trim(),
            instructions: instructions.trim(),
            tokenLimit,
            profile,
            budgetPolicy,
            softPercent,
            ...(testFile.trim() ? { testFile: testFile.trim() } : {}),
          },
      createMode,
    );
    if (task) {
      setTitle("");
      setTokenLimit(32000);
      setTestFile("");
      setInstructions("");
      setMode(createMode);
      openTask(task.id);
    }
  }
  const tasks = state?.tasks.toReversed() ?? [],
    pending = tasks.filter((t) => t.status === "blocked" && !t.goal),
    events = state?.events.toReversed() ?? [];
  const task =
    inspect?.kind === "task"
      ? tasks.find((t) => t.id === inspect.id)
      : undefined;
  const island =
    inspect && (inspect.kind === "agent" || inspect.kind === "island")
      ? islands.find((i) => i.id === inspect.id)
      : undefined;
  const agent = state?.agents.find((a) => a.id === island?.id);
  const agentName =
    mode === "demo"
      ? island?.agent
      : island?.id === "development"
        ? "Codex"
        : island?.id === "quality"
          ? "Node verifier"
          : "Unassigned";
  const feed = events.filter(
    (e) =>
      !["agent.status_changed", "agent.assigned", "task.blocked"].includes(
        e.type,
      ),
  );
  const disabled = busy || !online;
  const icons = {
    Goals: ListTodo,
    Overview: MapIcon,
    Tasks: ListTodo,
    Approvals: GitPullRequest,
  };
  return (
    <>
      <header className="masthead">
        <div className="mast-inner">
          <a
            className="brand"
            href="#overview"
            onClick={() => setPage("Overview")}
          >
            <img src="/factory.svg" alt="" />
            <span>Living Factory</span>
          </a>
          <span className="nav-divider" />
          <nav>
            {(
              (mode === "live"
                ? ["Overview", "Tasks", "Approvals", "Goals"]
                : ["Overview", "Tasks", "Approvals"]) as Page[]
            ).map((p) => {
              const Icon = icons[p];
              return (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  aria-current={page === p ? "page" : undefined}
                >
                  <Icon size={16} />
                  {p}
                  {p === "Approvals" && pending.length > 0 && (
                    <span className="count">{pending.length}</span>
                  )}
                </button>
              );
            })}
          </nav>
          <button
            className="mode"
            title="Switch execution mode"
            onClick={() => {
              show(null);
              if (page === "Goals") setPage("Overview");
              setMode(mode === "demo" ? "live" : "demo");
            }}
          >
            <FlaskConical size={14} />
            {mode === "demo" ? "Demo mode" : "Live mode"}
          </button>
        </div>
      </header>
      <main>
        <div className="breadcrumb">
          <Layers3 size={13} /> Workspace <span>/</span> <b>Control room</b>
        </div>
        <section className="intro">
          <div>
            <h1>
              {page === "Overview"
                ? "Factory overview"
                : page === "Tasks"
                  ? "Task board"
                  : page === "Goals"
                    ? "Development goals"
                    : "Approvals"}
            </h1>
            <p>
              {page === "Overview"
                ? "A live view of your islands, agents, and work in motion."
                : page === "Tasks"
                  ? "Follow each task from its first brief to release."
                  : page === "Goals"
                    ? "Plan, authorize and review dependent local coding tasks."
                    : mode === "demo"
                      ? "Review the simulated releases waiting for your decision."
                      : "Review the coding scope before approving a live run."}
            </p>
          </div>
          <div className="actions">
            {mode === "demo" && (
              <button
                className="btn"
                disabled={disabled}
                onClick={() =>
                  command("simulation", { paused: !state?.paused })
                }
              >
                {state?.paused ? <Play size={15} /> : <Pause size={15} />}{" "}
                {state?.paused ? "Resume" : "Pause"}
              </button>
            )}
            <button
              className="btn primary"
              disabled={disabled}
              onClick={() => show({ kind: "new" })}
            >
              <Plus size={17} />
              New task
            </button>
          </div>
        </section>
        {!inspect && error && <p role="alert">{error}</p>}
        {!state ? (
          <div className="panel loading">
            <Radio />
            Connecting to the local factory…
          </div>
        ) : (
          <>
            {page === "Overview" && (
              <>
                <div className="overview-grid">
                  <World state={state} select={select} online={online} />
                  <aside>
                    <section className="panel directory">
                      <div className="panel-head">
                        <div className="panel-title">
                          <Boxes size={17} />
                          Island directory
                        </div>
                        <span className="panel-count">04</span>
                      </div>
                      {islands.map((i) => (
                        <button
                          className="directory-row"
                          key={i.id}
                          onClick={() => select(i.id)}
                        >
                          <IslandIcon id={i.id} />
                          <span>
                            <strong>{i.name} Island</strong>
                            <small>{i.role}</small>
                          </span>
                          <ChevronRight size={15} />
                        </button>
                      ))}
                    </section>
                    <section className="panel activity">
                      <div className="panel-head">
                        <div className="panel-title">
                          <Activity size={17} />
                          Activity feed
                        </div>
                        <button
                          aria-label="Open event history"
                          className="icon-btn"
                          onClick={() => show({ kind: "events" })}
                        >
                          <ArrowUpRight size={16} />
                        </button>
                      </div>
                      <EventList
                        events={feed.slice(0, 3)}
                        state={state}
                        open={openTask}
                        compact
                      />
                    </section>
                  </aside>
                </div>
                <section className="panel queue">
                  <div className="panel-head">
                    <div className="panel-title">
                      <ListTodo size={18} />
                      Task queue{" "}
                      <span className="panel-count">
                        {tasks.filter(isOpenTask).length}
                      </span>
                    </div>
                    <button
                      className="text-action"
                      onClick={() => setPage("Tasks")}
                    >
                      View all tasks <ChevronRight size={14} />
                    </button>
                  </div>
                  <TaskRows
                    tasks={tasks.filter(isOpenTask).slice(0, 4)}
                    open={openTask}
                  />
                </section>
              </>
            )}
            {page === "Goals" && mode === "live" && (
              <GoalView openTask={(id) => show({ kind: "task", id })} />
            )}
            {page === "Tasks" && (
              <section className="panel queue">
                <div className="panel-head">
                  <div className="panel-title">
                    <ListTodo size={18} />
                    All tasks{" "}
                    <span className="panel-count">{tasks.length}</span>
                  </div>
                  <select
                    aria-label="Filter tasks"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    {[
                      "All tasks",
                      "In progress",
                      "Awaiting approval",
                      "Completed",
                    ].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </div>
                <TaskRows
                  tasks={tasks.filter(
                    (t) =>
                      filter === "All tasks" ||
                      (filter === "Completed"
                        ? t.status === "completed"
                        : filter === "Awaiting approval"
                          ? t.status === "blocked"
                          : isOpenTask(t) && t.status !== "blocked"),
                  )}
                  open={openTask}
                />
              </section>
            )}
            {page === "Approvals" && (
              <section className="panel">
                <div className="panel-head">
                  <div className="panel-title">
                    <Flag size={17} />
                    Pending approvals{" "}
                    <span className="panel-count">{pending.length}</span>
                  </div>
                </div>
                {pending.map((t) => (
                  <div className="approval-row" key={t.id}>
                    <IslandIcon id="operations" />
                    <div>
                      <button
                        className="text-button"
                        onClick={() => openTask(t.id)}
                      >
                        {t.title}
                      </button>
                      <small>
                        {t.id} · Approve the simulated release handoff
                      </small>
                    </div>
                    <button
                      className="btn"
                      disabled={disabled}
                      onClick={() =>
                        mode === "live"
                          ? openTask(t.id)
                          : command("tasks/" + t.id + "/approve", {})
                      }
                    >
                      <Check size={15} />
                      {mode === "live" ? "Review scope" : "Approve"}
                    </button>
                  </div>
                ))}
                {!pending.length && (
                  <p className="empty">
                    <CircleCheck size={16} /> All releases are approved.
                  </p>
                )}
              </section>
            )}
          </>
        )}
        <footer>
          <span>
            <Terminal size={13} /> Local workspace
          </span>
          <span>
            Living Factory <b>/</b> v0.1.0
          </span>
        </footer>
      </main>
      {inspect && state && (
        <Dialog
          title={
            inspect.kind === "new"
              ? "New task"
              : inspect.kind === "task"
                ? "Task inspector"
                : inspect.kind === "events"
                  ? "Event history"
                  : inspect.kind === "agent"
                    ? "Agent inspector"
                    : "Island inspector"
          }
          close={() => show(null)}
        >
          {inspect.kind === "new" && (
            <form onSubmit={create}>
              <span className="detail-kicker">
                <FlaskConical size={15} />
                {createMode === "demo" ? "Demo mode" : "Live mode"}
              </span>
              <h2>Create a task</h2>
              <p>
                {createMode === "demo"
                  ? "New work starts on Planning Island and moves through the factory."
                  : "A live task waits for approval before Codex starts."}
              </p>
              <label htmlFor="execution-mode">Execution mode</label>
              <select
                id="execution-mode"
                value={createMode}
                onChange={(e) =>
                  setCreateMode(e.target.value === "live" ? "live" : "demo")
                }
              >
                <option value="demo">Demo</option>
                <option value="live">Live � Codex</option>
              </select>
              <label htmlFor="title">Task title</label>
              <input
                autoFocus
                required
                maxLength={96}
                id="title"
                placeholder="e.g. Build an activity timeline"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              {createMode === "live" && (
                <>
                  <label htmlFor="instructions">Task instructions</label>
                  <textarea
                    required
                    id="instructions"
                    maxLength={2500}
                    rows={4}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                  />
                  <label htmlFor="verify-file">Node test file (optional)</label>
                  <input
                    id="verify-file"
                    placeholder="tests/example.test.mjs"
                    value={testFile}
                    onChange={(e) => setTestFile(e.target.value)}
                  />
                  <label htmlFor="model-profile">Execution profile</label>
                  <select
                    id="model-profile"
                    value={profile}
                    onChange={(e) => setProfile(e.target.value)}
                  >
                    <option value="local">Local default · low reasoning</option>
                    <option value="small">Small task · Sol Low</option>
                    <option value="architecture">
                      Architecture · Astra High
                    </option>
                  </select>
                  <label htmlFor="budget-policy">
                    At the reported threshold
                  </label>
                  <select
                    id="budget-policy"
                    value={budgetPolicy}
                    onChange={(e) => setBudgetPolicy(e.target.value)}
                  >
                    <option value="cancel">
                      Interrupt on next report over limit
                    </option>
                    <option value="warn">Warn and continue</option>
                  </select>
                  <label htmlFor="soft-warning">
                    Soft warning (% of threshold)
                  </label>
                  <input
                    id="soft-warning"
                    type="number"
                    min="1"
                    max="100"
                    required
                    value={softPercent}
                    onChange={(e) => setSoftPercent(Number(e.target.value))}
                  />
                  <label htmlFor="token-limit">Reported token threshold</label>
                  <input
                    id="token-limit"
                    type="number"
                    min={1}
                    max={128000}
                    required
                    value={tokenLimit}
                    onChange={(e) => setTokenLimit(Number(e.target.value))}
                  />
                </>
              )}
              <div className="form-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => show(null)}
                >
                  Cancel
                </button>
                <button
                  disabled={disabled || !title.trim()}
                  className="btn primary"
                >
                  <Plus size={15} />
                  Create task
                </button>
              </div>
            </form>
          )}
          {inspect.kind === "events" && (
            <>
              <h2>Factory events</h2>
              <p>Recent {mode} events.</p>
              <EventList events={events} state={state} open={openTask} />
            </>
          )}
          {inspect.kind === "task" &&
            (task ? (
              <>
                <span className="detail-kicker">
                  <Command size={14} />
                  {task.id}
                </span>
                <h2>{task.title}</h2>
                <div className="detail-line">
                  <span className={"status " + task.status}>
                    {statusLabel[task.status]}
                  </span>
                  <button
                    className="text-action"
                    onClick={() => select(task.island)}
                  >
                    {islands.find((i) => i.id === task.island)?.name} Island{" "}
                    <ChevronRight size={14} />
                  </button>
                </div>
                <div className="progress-title">
                  Task progress <b>{task.progress}%</b>
                </div>
                <progress className="wide" value={task.progress} max={100} />
                {task.execution && (
                  <ExecutionDetails
                    task={task}
                    disabled={disabled}
                    action={(act, body) =>
                      command("tasks/" + task.id + "/" + act, body)
                    }
                  />
                )}
                {!task.execution && task.status === "blocked" && (
                  <button
                    className="btn approve"
                    disabled={disabled}
                    onClick={() => command("tasks/" + task.id + "/approve", {})}
                  >
                    <Check size={15} />
                    Approve release
                  </button>
                )}
                <h3>Task history</h3>
                <TaskHistory
                  key={task.id}
                  task={task}
                  state={state}
                  open={openTask}
                />
              </>
            ) : (
              <p>Task details are outside the retained snapshot.</p>
            ))}
          {island && agent && (
            <>
              <IslandIcon id={island.id} />
              <h2>
                {inspect.kind === "agent" ? agentName : island.name + " Island"}
              </h2>
              <p>{island.role}</p>
              {inspect.kind === "island" ? (
                <>
                  <h3>Assigned team</h3>
                  <button
                    className="inspect-row"
                    onClick={() => select(island.id, true)}
                  >
                    <Activity size={17} />
                    <strong>{agentName}</strong>
                    <span className={"status " + agent.status}>
                      {statusLabel[agent.status]}
                    </span>
                    <ChevronRight size={15} />
                  </button>
                  <h3>Island tasks</h3>
                  {tasks
                    .filter((t) => t.island === island.id && isOpenTask(t))
                    .map((t) => (
                      <button
                        className="inspect-row"
                        key={t.id}
                        onClick={() => openTask(t.id)}
                      >
                        <small>{t.id}</small>
                        <strong>{t.title}</strong>
                        <ChevronRight size={15} />
                      </button>
                    ))}
                  {!tasks.some(
                    (t) => t.island === island.id && isOpenTask(t),
                  ) && <p>No active tasks on this island.</p>}
                </>
              ) : (
                <>
                  <div className="detail-line">
                    <span className={"status " + agent.status}>
                      {statusLabel[agent.status]}
                    </span>
                    <button
                      className="text-action"
                      onClick={() => select(island.id)}
                    >
                      {island.name} Island <ChevronRight size={14} />
                    </button>
                  </div>
                  <h3>Current activity</h3>
                  {agent.taskId ? (
                    <button
                      className="inspect-row"
                      onClick={() => openTask(agent.taskId!)}
                    >
                      {tasks.find((t) => t.id === agent.taskId)?.title}
                      <ChevronRight size={15} />
                    </button>
                  ) : (
                    <p>Ready for the next assignment.</p>
                  )}
                  <h3>Recent agent events</h3>
                  <EventList
                    state={state}
                    open={openTask}
                    events={events
                      .filter(
                        (e) =>
                          "agentId" in e.payload &&
                          e.payload.agentId === agent.id,
                      )
                      .slice(0, 12)}
                  />
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </>
  );
}
