// The main area of the 관제탑: each work mode is a tab with its own screen. A tab once opened stays
// mounted (only hidden) while another tab shows, so each keeps its own state (chat draft, phone
// tab, loaded deck…) and nothing from one tab leaks into the other.
import { lazy, useEffect, useState } from "react";
import { modeById, MODES } from "./registry";
import { useWorkMode } from "./store";
import { SLIDES } from "../lib/variant";
import { useApp } from "../store";

// Prism Slides only: Prism's build leaves it (and the PPTX editor under it) out
const SlidesWorkArea = __PRISM_SLIDES__ ? lazy(() => import("../slides/SlidesWorkArea").then((m) => ({ default: m.SlidesWorkArea }))) : () => null;

export function ModeScreen() {
  const mode = useWorkMode((s) => s.mode);
  const projectId = useApp((s) => s.projectId);
  // each app lists only its own mode (registry.ts)
  const modes = MODES;
  const current = (modeById(mode) ?? modes[0]).id;
  const [opened, setOpened] = useState<string[]>([current]);
  useEffect(() => {
    setOpened((o) => (o.includes(current) ? o : [...o, current]));
  }, [current]);

  // Prism Slides: the work folder's file tabs (발표 파일 · 자료), keyed by project so each folder keeps its own tabs
  if (SLIDES) return <SlidesWorkArea key={projectId ?? "none"} />;

  return (
    <>
      {modes.filter((m) => m.id === current || opened.includes(m.id)).map(({ id, name, Screen }) => (
        <div
          key={id}
          role="tabpanel"
          aria-label={`${name} 탭`}
          hidden={id !== current}
          className="relative flex min-h-0 min-w-0 flex-auto flex-col"
        >
          <Screen />
        </div>
      ))}
    </>
  );
}
