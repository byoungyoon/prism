// When to look for a new version, and what was found. One checker is shared by the banner
// (automatic checks) and the settings button. The updater itself is passed in, so this file
// has no Tauri imports and runs under `node --test`.

/** automatic check while the app stays open */
export const CHECK_EVERY = 30 * 60 * 1000;
/** coming back to the window checks too, but not sooner than this after the last check */
export const FOCUS_GAP = 10 * 60 * 1000;

export interface FoundUpdate {
  version: string;
  close(): Promise<void>;
}

export type CheckResult = "found" | "latest" | "failed";

export interface UpdateState<U> {
  update: U | null;
  /** the version the user put off with "나중에" (a newer one is offered again) */
  dismissed: string | null;
  /** an update is being installed: what it holds must not be replaced */
  installing: boolean;
}

export function createUpdateChecker<U extends FoundUpdate>(check: () => Promise<U | null>, now: () => number = Date.now) {
  let state: UpdateState<U> = { update: null, dismissed: null, installing: false };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<UpdateState<U>>) => {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  let lastCheck = -Infinity;
  let running: Promise<CheckResult> | null = null;

  const keep = (found: U) => {
    const held = state.update;
    // the same version again (or one arriving mid-install): drop the new copy
    if (held && (state.installing || held.version === found.version)) return void found.close().catch(() => {});
    set({ update: found });
    void held?.close().catch(() => {});
  };

  const run = (): Promise<CheckResult> => {
    if (running) return running;
    lastCheck = now();
    running = (async (): Promise<CheckResult> => {
      try {
        const found = await check();
        if (!found) return "latest";
        keep(found);
        return "found";
      } catch {
        return "failed"; // offline or no release yet: try again later
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    getState: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    check: run,
    /** the window came to the front */
    checkOnFocus: () => (now() - lastCheck >= FOCUS_GAP ? run() : null),
    /** the button: check right away, and show the banner again even after "나중에" */
    checkByHand: async () => {
      const result = await run();
      if (result === "found") set({ dismissed: null });
      return result;
    },
    dismiss: () => set({ dismissed: state.update?.version ?? null }),
    setInstalling: (installing: boolean) => set({ installing }),
  };
}
