// Prism Slides: the file the person is looking at right now (the active tab). Read by api.sendToLead,
// so the 총괄 knows which file "this" refers to. Nothing here is saved.

export interface ViewedFile {
  projectId: string;
  /** name relative to the work folder (the folder's top level) */
  path: string;
}

let current: ViewedFile | null = null;

export function setViewedFile(v: ViewedFile | null): void {
  current = v;
}

/** The file shown for this project, or null. */
export function viewedFileFor(projectId: string): string | null {
  return current && current.projectId === projectId ? current.path : null;
}

// A file the first screen asked to open when the work area appears (set just before the team starts).
let requested: string | null = null;

export function requestOpenFile(name: string): void {
  requested = name;
}

/** The requested file, once: the work area reads it on mount. */
export function takeRequestedFile(): string | null {
  const r = requested;
  requested = null;
  return r;
}
