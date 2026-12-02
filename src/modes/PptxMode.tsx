// The PPTX work mode: the 총괄 chat on the left, the deck preview on the right. On a phone the two
// sit in tabs (총괄 · 미리보기).
import { useState } from "react";
import { useApp } from "../store";
import { LeadColumn } from "./DefaultMode";
import { DeckPreview } from "./DeckPreview";
import { useNarrow } from "./useNarrow";

const TABS = [
  { id: "chat", label: "총괄" },
  { id: "preview", label: "미리보기" },
] as const;

export function PptxMode() {
  const left = useApp((s) => s.left);
  const narrow = useNarrow();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("chat");

  if (!narrow) {
    return (
      <div className="relative flex min-h-0 flex-auto gap-3 p-3">
        {left && <LeadColumn />}
        <DeckPreview />
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-auto flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div role="tablist" aria-label="화면" className="glass flex max-w-full gap-0.5 self-center rounded-full p-1">
        {TABS.map((t) => {
          const on = tab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className="relative flex min-h-10 items-center rounded-full border-0 bg-transparent px-5 text-[13.5px] font-medium"
              style={{ color: on ? "#2B2520" : "var(--text)", background: on ? "var(--amber)" : undefined }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {/* both stay mounted: the chat's draft and the preview's loaded deck survive a tab switch */}
      <div className={`${tab === "chat" ? "flex" : "hidden"} min-h-0 min-w-0 flex-auto flex-col [&>section]:max-w-none [&>section]:min-w-0 [&>section]:flex-auto`}>
        <LeadColumn />
      </div>
      <DeckPreview hidden={tab !== "preview"} />
    </div>
  );
}
