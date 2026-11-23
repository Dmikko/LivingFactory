import {
  Activity as ActivityIcon,
  Compass,
  Factory as FactoryIcon,
  Telescope,
  RadioTower,
  Check,
  GitBranch,
  Flag,
  CircleDot,
  FlaskConical,
  UserRound,
  ShieldCheck,
  ListPlus,
  Pause,
  Play,
  CircleAlert,
} from "lucide-react";
import type { FactoryEvent, IslandId } from "@factory/contracts";
export const symbols = {
  planning: Compass,
  development: FactoryIcon,
  quality: Telescope,
  operations: RadioTower,
};
export function IslandIcon({
  id,
  small = false,
}: {
  id: IslandId;
  small?: boolean;
}) {
  const Icon = symbols[id];
  return (
    <span className={"tile " + id + (small ? " small" : "")}>
      <Icon size={small ? 15 : 23} strokeWidth={1.65} />
    </span>
  );
}
export const eventIcon = {
  "run.activity": ActivityIcon,
  "task.created": ListPlus,
  "task.started": Play,
  "task.completed": Check,
  "agent.assigned": UserRound,
  "agent.status_changed": CircleDot,
  "test.started": FlaskConical,
  "test.passed": ShieldCheck,
  "test.failed": CircleAlert,
  "approval.required": Flag,
  "task.blocked": Pause,
};
export function eventText(e: FactoryEvent) {
  switch (e.type) {
    case "run.activity":
      return e.payload.detail;
    case "task.created":
      return "Task created";
    case "task.started":
      return e.payload.agentId === "planning"
        ? "Planning started"
        : "Execution started";
    case "agent.assigned":
      return "Agent assigned";
    case "agent.status_changed":
      return "Agent " + e.payload.status;
    case "test.started":
      return "Test suite started";
    case "test.failed":
      return "Test fixture failed";
    case "test.passed":
      return "Tests passed";
    case "approval.required":
      return "Approval requested";
    case "task.completed":
      return "Task completed";
    case "task.blocked":
      return "Waiting for approval";
  }
}
export function EventGlyph({ event }: { event: FactoryEvent }) {
  const Icon = eventIcon[event.type] ?? GitBranch;
  return <Icon size={14} />;
}
export function time(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
