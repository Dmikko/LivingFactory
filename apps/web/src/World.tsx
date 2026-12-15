import { useEffect, useRef, useState } from "react";
import {
  Box,
  List,
  Maximize,
  Minus,
  Plus,
  MousePointer2,
  Navigation,
  Orbit,
} from "lucide-react";
import { islands, statusLabel } from "@factory/contracts";
import type { FactoryState, IslandId } from "@factory/contracts";
import { IslandIcon } from "./ui";
import type { renderWorld } from "./world/render";

type Props = {
  state: FactoryState;
  select: (id: IslandId, agent?: boolean) => void;
  online: boolean;
};
export default function World({ state, select, online }: Props) {
  const host = useRef<HTMLDivElement>(null),
    api = useRef<ReturnType<typeof renderWorld> | null>(null);
  const latest = useRef({ state, select, online });
  latest.current = { state, select, online };
  const [list, setList] = useState(false),
    [fallback, setFallback] = useState(false),
    [ready, setReady] = useState(false);
  const map = !list && !fallback;
  useEffect(() => {
    if (!map || !host.current) return;
    const el = host.current;
    let alive = true;
    import("./world/render")
      .then(({ renderWorld }) => {
        if (!alive) return;
        api.current = renderWorld(
          el,
          [...el.querySelectorAll<HTMLButtonElement>(".map-label")],
          () => ({
            paused: latest.current.state.paused || !latest.current.online,
            statuses: latest.current.state.agents.map((a) => a.status),
            visible: latest.current.state.agents.map(
              (a) => latest.current.state.mode === "demo" || Boolean(a.taskId),
            ),
          }),
          (i, agent) => latest.current.select(islands[i].id, agent),
          () => setFallback(true),
        );
        setReady(true);
      })
      .catch(() => {
        if (alive) setFallback(true);
      });
    return () => {
      alive = false;
      api.current?.dispose();
      api.current = null;
      setReady(false);
    };
  }, [map]);
  return (
    <section className="panel world">
      <div className="panel-head">
        <div className="panel-title">
          <Orbit size={19} />
          Factory map
        </div>
        <div className="view-switch" aria-label="Map view">
          <button
            disabled={fallback}
            aria-pressed={map}
            onClick={() => setList(false)}
          >
            <Box size={14} />
            3D
          </button>
          <button aria-pressed={!map} onClick={() => setList(true)}>
            <List size={14} />
            List
          </button>
        </div>
      </div>
      {map ? (
        <div className="map-surface">
          <div ref={host} className="canvas-host" data-ready={ready}>
            {islands.map((i) => (
              <button
                key={i.id}
                className="map-label"
                onClick={() => select(i.id)}
              >
                <i className={"island-dot " + i.id} />
                {i.name} Island
              </button>
            ))}
          </div>
          <div className="map-compass" aria-hidden="true">
            N<Navigation size={19} />
          </div>
          {!ready && <span className="loading-map">Loading world…</span>}
          <div className="map-hint">
            <MousePointer2 size={12} />
            Drag to orbit
          </div>
          <div className="map-tools">
            <button
              aria-label="Zoom out"
              onClick={() => api.current?.zoom(0.87)}
            >
              <Minus size={15} />
            </button>
            <button
              aria-label="Zoom in"
              onClick={() => api.current?.zoom(1.15)}
            >
              <Plus size={15} />
            </button>
            <button
              aria-label="Reset camera"
              onClick={() => api.current?.reset()}
            >
              <Maximize size={14} />
            </button>
          </div>
        </div>
      ) : (
        <div className="map-list">
          {fallback && <p>WebGL is unavailable. Explore each island below.</p>}
          {islands.map((i, index) => (
            <div className="list-island" key={i.id}>
              <IslandIcon id={i.id} />
              <div>
                <button className="text-button" onClick={() => select(i.id)}>
                  {i.name} Island
                </button>
                <small>{i.role}</small>
              </div>
              <button
                className="agent-short"
                onClick={() => select(i.id, true)}
              >
                {i.agent} · {statusLabel[state.agents[index].status]}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="world-foot">
        <span>
          <i className={"led " + (!online || state.paused ? "amber" : "")} />
          {!online
            ? "Reconnecting"
            : state.mode === "live"
              ? state.agents.some(
                  (a) => a.status === "working" || a.status === "reviewing",
                )
                ? "Codex active"
                : "Live workspace"
              : state.paused
                ? "Simulation paused"
                : "Simulation running"}
        </span>
        <span>
          4 islands <b>·</b>{" "}
          {state.mode === "live"
            ? ({
                unavailable: "Runner unavailable",
                ready: "Runner ready",
                running: "Runner running",
                blocked: "Last run failed",
              } as const)[state.runnerStatus ?? "unavailable"]
            : "4 agents"}
        </span>
      </div>
    </section>
  );
}
