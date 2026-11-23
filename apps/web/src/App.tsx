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
  Map,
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
import World from "./World";
import { EventGlyph, eventText, IslandIcon, time } from "./ui";

type Page = "Overview" | "Tasks" | "Approvals";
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
                  <span className="mono task-id">{t.id}</span>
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
export default function App() {
  const [state, setState] = useState<FactoryState | null>(null),
    [online, setOnline] = useState(false),
    [page, setPage] = useState<Page>("Overview"),
    [inspect, setInspect] = useState<Inspector | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [title, setTitle] = useState(""),
    [filter, setFilter] = useState("All tasks");
  useEffect(() => {
    const stream = new EventSource("/api/events");
    stream.addEventListener("snapshot", (ev) => {
      setState(JSON.parse(ev.data));
      setOnline(true);
    });
    stream.onerror = () => setOnline(false);
    return () => stream.close();
  }, []);
  function show(i: Inspector | null) {
    setError("");
    setInspect(i);
  }
  const openTask = (id: string) => show({ kind: "task", id });
  const select = (id: IslandId, agent = false) =>
    show({ kind: agent ? "agent" : "island", id });
  async function command(path: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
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
    const task = await command("tasks", { title: title.trim() });
    if (task) {
      setTitle("");
      openTask(task.id);
    }
  }
  const tasks = state?.tasks.toReversed() ?? [],
    pending = tasks.filter((t) => t.status === "blocked"),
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
  const feed = events.filter(
    (e) =>
      !["agent.status_changed", "agent.assigned", "task.blocked"].includes(
        e.type,
      ),
  );
  const disabled = busy || !online;
  const icons = { Overview: Map, Tasks: ListTodo, Approvals: GitPullRequest };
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
            {(["Overview", "Tasks", "Approvals"] as const).map((p) => {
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
          <div className="mode">
            <FlaskConical size={14} />
            Demo mode
          </div>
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
                  : "Approvals"}
            </h1>
            <p>
              {page === "Overview"
                ? "A live view of your islands, agents, and work in motion."
                : page === "Tasks"
                  ? "Follow each task from its first brief to release."
                  : "Review the simulated releases waiting for your decision."}
            </p>
          </div>
          <div className="actions">
            <button
              className="btn"
              disabled={disabled}
              onClick={() => command("simulation", { paused: !state?.paused })}
            >
              {state?.paused ? <Play size={15} /> : <Pause size={15} />}{" "}
              {state?.paused ? "Resume" : "Pause"}
            </button>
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
                        {tasks.filter((t) => t.status !== "completed").length}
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
                    tasks={tasks
                      .filter((t) => t.status !== "completed")
                      .slice(0, 4)}
                    open={openTask}
                  />
                </section>
              </>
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
                          : !["completed", "blocked"].includes(t.status)),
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
                      onClick={() => command("tasks/" + t.id + "/approve", {})}
                    >
                      <Check size={15} />
                      Approve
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
              ? "New demonstration task"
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
                Demo mode
              </span>
              <h2>Create a task</h2>
              <p>
                New work starts on Planning Island and moves through the
                factory.
              </p>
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
              <p>Recent events from the demo run.</p>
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
                {task.status === "blocked" && (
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
                <EventList
                  events={events.filter((e) => e.taskId === task.id)}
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
                {inspect.kind === "agent"
                  ? island.agent
                  : island.name + " Island"}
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
                    <strong>{island.agent}</strong>
                    <span className={"status " + agent.status}>
                      {statusLabel[agent.status]}
                    </span>
                    <ChevronRight size={15} />
                  </button>
                  <h3>Island tasks</h3>
                  {tasks
                    .filter(
                      (t) => t.island === island.id && t.status !== "completed",
                    )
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
                    (t) => t.island === island.id && t.status !== "completed",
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
