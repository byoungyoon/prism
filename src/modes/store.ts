// The chosen work mode. Kept in localStorage (this browser) and mirrored to the backend
// (`set_work_mode`); a failed mirror never blocks the screen.
import { create } from "zustand";
import { api } from "../lib/api";
import { DEFAULT_MODE, modeById } from "./registry";
import { SLIDES } from "../lib/variant";

// Prism Slides is always the PPTX mode. It never reads or writes this key, so its (fixed) mode
// does not mix with the mode remembered by the Prism app in the same browser storage.
const KEY = "prism.workMode";
const SLIDES_MODE = "pptx";

function remembered(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && modeById(v) ? v : null;
  } catch {
    return null;
  }
}

function persist(id: string) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // private mode or no storage: the choice lasts until the app closes
  }
}

interface WorkModeState {
  mode: string;
  setMode(id: string): void;
}

export const useWorkMode = create<WorkModeState>()((set) => ({
  mode: SLIDES ? SLIDES_MODE : (remembered() ?? DEFAULT_MODE),
  setMode: (id) => {
    if (SLIDES || !modeById(id)) return;
    persist(id);
    set({ mode: id });
    void api.setWorkMode(id).catch(() => {});
  },
}));

/** On start: a choice this browser remembers goes to the backend; a browser that never chose
 * takes the backend's choice (if it has one). */
export async function syncWorkMode(): Promise<void> {
  if (SLIDES) {
    await api.setWorkMode(SLIDES_MODE).catch(() => {});
    return;
  }
  const saved = remembered();
  if (saved) {
    await api.setWorkMode(saved).catch(() => {});
    return;
  }
  const fromBackend = await api.getWorkMode().catch(() => null);
  if (fromBackend && modeById(fromBackend)) {
    persist(fromBackend);
    useWorkMode.setState({ mode: fromBackend });
  }
}
