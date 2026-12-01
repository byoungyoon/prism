// The app's one update checker, on top of the Tauri updater.
import { useSyncExternalStore } from "react";
import { check } from "@tauri-apps/plugin-updater";
import { createUpdateChecker } from "./updateCheck";

export const updates = createUpdateChecker(() => check());

export const useUpdates = () => useSyncExternalStore(updates.subscribe, updates.getState);
