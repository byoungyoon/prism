// Prism Slides: who works on which slide, from the team's running cards. A card that names slides
// ("3~4장", see the backend's slides_of) gives those slides to the card's member, by its shown name.
// Slide indexes are 0-based here (the deck's order); a card's numbers are 1-based.
import type { Agent, Task } from "../../lib/api";

export function assignedOwners(agents: Agent[] | undefined, tasks: Task[] | undefined): Record<number, string> {
  const out: Record<number, string> = {};
  if (!agents || !tasks) return out;
  for (const a of agents) {
    if (!a.taskId || a.role === "lead") continue;
    const t = tasks.find((x) => x.id === a.taskId);
    if (!t || t.stage !== "running") continue;
    for (const n of t.slides ?? []) out[n - 1] = a.name;
  }
  return out;
}
