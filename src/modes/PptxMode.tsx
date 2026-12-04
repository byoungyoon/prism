// The PPTX work mode: one AI and no team (Prism Slides: a 총괄 with workers, see SLIDES). The 총괄 chat of the current project on the left (team
// parts hidden: no report cards, card chips, team controls), the deck preview on the right. On a
// phone the two sit in tabs (총괄 · 미리보기).
import { useState, type ReactNode } from "react";
import { useApp } from "../store";
import { SLIDES } from "../lib/variant";
import { LeadChat } from "../components/LeadChat";
import { DeckPreview, type SaveState } from "./DeckPreview";
import { useNarrow } from "./useNarrow";

const TABS = [
  { id: "chat", label: "총괄" },
  { id: "preview", label: "미리보기" },
] as const;

/** Prism Slides: `deckFile` picks the deck shown (its tab); `sideView` replaces the preview (a file tab) */
export function PptxMode({ deckFile, onDeckState, sideView }: { deckFile?: string; onDeckState?: (state: SaveState) => void; sideView?: ReactNode } = {}) {
  const left = useApp((s) => s.left);
  const narrow = useNarrow();
  // 미리보기가 먼저: 발표 자료가 없으면 거기에 시작 도우미가 뜬다
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("preview");

  if (!narrow) {
    return (
      <div className="relative flex min-h-0 flex-auto gap-3 p-3">
        {left && <LeadChat pptx={!SLIDES} />}
        {sideView ?? <DeckPreview key={deckFile ?? "main"} file={deckFile} onSaveState={onDeckState} />}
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
        <LeadChat pptx={!SLIDES} />
      </div>
      {sideView ? (
        <div className={`${tab === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-auto flex-col`}>{sideView}</div>
      ) : (
        <DeckPreview key={deckFile ?? "main"} file={deckFile} onSaveState={onDeckState} hidden={tab !== "preview"} />
      )}
    </div>
  );
}
