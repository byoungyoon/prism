// The work modes as tabs side by side in the top bar, like browser tabs: the current one stands
// out (filled, an amber line on top), a click switches. The list comes from MODES (registry.ts).
// ⌘1·⌘2… (Windows·Linux: Ctrl+1·2…) switch to the Nth tab from anywhere, even while typing.
import { useEffect } from "react";
import { useApp } from "../store";
import { MODES } from "./registry";
import { useWorkMode } from "./store";

const IS_MAC = navigator.userAgent.includes("Mac");

/** the shortcut label for the Nth tab, shown in its tooltip: "⌘1" on Mac, "Ctrl+1" elsewhere */
function shortcutLabel(n: number): string {
  return IS_MAC ? `⌘${n}` : `Ctrl+${n}`;
}

/** Switch to a mode. The same from a tab click and from the shortcut. */
function pickMode(id: string) {
  useWorkMode.getState().setMode(id);
  // from another screen (설정·작업자 화면) a tab click brings the work area back
  const s = useApp.getState();
  // PPTX 탭엔 츄르 상점이 없다: 열려 있던 상점은 닫아 둔다
  if (id === "pptx" && s.shopOpen) s.openShop(false);
  if (s.view.name !== "main" && s.view.name !== "home" && s.projectId && s.teams[s.projectId]) s.go({ name: "main" });
}

export function ModeTabs() {
  const mode = useWorkMode((s) => s.mode);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // only the bare ⌘ (or Ctrl) + digit: other combinations keep their own meaning
      const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.isComposing) return;
      // e.code is the physical key, so a Korean or other keyboard layout still matches the digit key
      const hit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      const m = hit && MODES[Number(hit[1]) - 1];
      if (!m) return;
      e.preventDefault();
      pickMode(m.id);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return (
    <div role="tablist" aria-label="작업 모드" className="flex items-end gap-1 self-stretch min-[821px]:-mb-[7px]">
      {MODES.map((m, i) => {
        const on = m.id === mode;
        return (
          <button
            key={m.id}
            role="tab"
            aria-selected={on}
            title={`${m.desc} (${shortcutLabel(i + 1)})`}
            onClick={() => pickMode(m.id)}
            className={`relative flex min-h-9 items-center gap-1.5 rounded-t-xl border-0 px-3.5 text-[12.5px] max-[480px]:px-2.5 ${on ? "font-semibold" : "font-medium text-ink-2 hover:bg-[var(--chip)]"}`}
            style={
              on
                ? {
                    background: "var(--bg2)",
                    color: "var(--text)",
                    border: "1px solid var(--line)",
                    borderBottomColor: "transparent",
                    boxShadow: "inset 0 2px 0 var(--amber)",
                  }
                : { border: "1px solid transparent" }
            }
          >
            <span aria-hidden="true">{m.emoji}</span>
            <span>{m.name}</span>
          </button>
        );
      })}
    </div>
  );
}
