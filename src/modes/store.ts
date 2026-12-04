// The work mode. Each app has one fixed mode (appMode.ts): Prism Slides is always PPTX, the Prism app
// is always the default mode (PPTX moved to Prism Slides; the old mode tabs are gone). A mode
// remembered by older versions (localStorage "prism.workMode" or the backend) is no longer read.
import { create } from "zustand";
import { api } from "../lib/api";
import { SLIDES } from "../lib/variant";
import { fixedMode } from "./appMode";

const MODE = fixedMode(SLIDES);

interface WorkModeState {
  mode: string;
  /** kept for older callers; the mode is fixed per app, so this changes nothing */
  setMode(id: string): void;
}

export const useWorkMode = create<WorkModeState>()(() => ({
  mode: MODE,
  setMode: () => {},
}));

/** On start: tell the backend this app's fixed mode (a failed call never blocks the screen). */
export async function syncWorkMode(): Promise<void> {
  await api.setWorkMode(MODE).catch(() => {});
}
