// The main area of the 관제탑: each work mode is a tab with its own screen. A tab once opened stays
// mounted (only hidden) while another tab shows, so each keeps its own state (chat draft, phone
// tab, loaded deck…) and nothing from one tab leaks into the other.
import { useEffect, useState } from "react";
import { modeById, MODES } from "./registry";
import { useWorkMode } from "./store";
import { SLIDES } from "../lib/variant";

export function ModeScreen() {
  const mode = useWorkMode((s) => s.mode);
  // Prism Slides shows only its PPTX screen (no other tab exists there)
  const modes = SLIDES ? MODES.filter((m) => m.id === "pptx") : MODES;
  const current = (modeById(mode) ?? modes[0]).id;
  const [opened, setOpened] = useState<string[]>([current]);
  useEffect(() => {
    setOpened((o) => (o.includes(current) ? o : [...o, current]));
  }, [current]);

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
