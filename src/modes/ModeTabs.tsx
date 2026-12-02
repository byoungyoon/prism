// The work modes as tabs side by side in the top bar, like browser tabs: the current one stands
// out (filled, an amber line on top), a click switches. The list comes from MODES (registry.ts).
import { useApp } from "../store";
import { MODES } from "./registry";
import { useWorkMode } from "./store";

export function ModeTabs() {
  const mode = useWorkMode((s) => s.mode);
  const setMode = useWorkMode((s) => s.setMode);

  const pick = (id: string) => {
    setMode(id);
    // from another screen (설정·작업자 화면) a tab click brings the work area back
    const s = useApp.getState();
    // PPTX 탭엔 츄르 상점이 없다: 열려 있던 상점은 닫아 둔다
    if (id === "pptx" && s.shopOpen) s.openShop(false);
    if (s.view.name !== "main" && s.view.name !== "home" && s.projectId && s.teams[s.projectId]) s.go({ name: "main" });
  };

  return (
    <div role="tablist" aria-label="작업 모드" className="flex items-end gap-1 self-stretch min-[821px]:-mb-[7px]">
      {MODES.map((m) => {
        const on = m.id === mode;
        return (
          <button
            key={m.id}
            role="tab"
            aria-selected={on}
            title={m.desc}
            onClick={() => pick(m.id)}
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
