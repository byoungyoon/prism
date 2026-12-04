// 폴더의 문서·메모를 여러 개 체크해서 '문서로 발표 초안'을 만든다. 장수·분위기는 골라도 되고 안 골라도 된다.
// '초안 만들기'를 누르면 만든 요청 글을 onMake로 넘긴다 (총괄에게 보내는 일은 호출하는 쪽이 한다).
import { useState } from "react";
import type { FolderDoc } from "../lib/api";
import { DEFAULT_DRAFT_NAME, MOODS, SLIDE_COUNTS, docDraftPrompt, isTextDoc, type Mood } from "./docToDeck.ts";

const pill = (on: boolean) =>
  ({
    background: on ? "var(--navy)" : "var(--chip)",
    color: on ? "var(--me-fg)" : "var(--text)",
    border: "1px solid var(--line)",
  }) as const;

export function DocToDeck({ docs, busy, onMake }: { docs: FolderDoc[]; busy: boolean; onMake: (text: string) => void }) {
  const texts = docs.filter((d) => d.kind === "material" && isTextDoc(d.name));
  const [picked, setPicked] = useState<string[]>([]);
  const [slides, setSlides] = useState<number>(0);
  const [mood, setMood] = useState<Mood>("자동");
  const [fileName, setFileName] = useState("");

  const toggle = (path: string) => setPicked((p) => (p.includes(path) ? p.filter((x) => x !== path) : [...p, path]));
  const canMake = !busy && picked.length > 0;

  if (texts.length === 0) return null;

  return (
    <form
      aria-label="문서로 발표 초안"
      className="flex flex-col gap-3 rounded-2xl p-4"
      style={{ background: "var(--glass2)", border: "1px solid var(--line)" }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!canMake) return;
        const chosen = texts.filter((d) => picked.includes(d.path)).map((d) => d.path);
        onMake(docDraftPrompt({ docs: chosen, slides, mood, fileName: fileName || DEFAULT_DRAFT_NAME }));
      }}
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-semibold">문서로 발표 초안 만들기</span>
        <span className="text-[12px] text-ink-2">문서·메모를 골라 두면 AI가 목차를 짜고 장별로 나눠 초안을 만들어요</span>
      </div>

      <ul className="m-0 flex max-h-[200px] list-none flex-col gap-1 overflow-y-auto p-0" aria-label="문서 고르기">
        {texts.map((d) => (
          <li key={d.path}>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-[var(--chip)]">
              <input type="checkbox" checked={picked.includes(d.path)} onChange={() => toggle(d.path)} disabled={busy} className="size-4 shrink-0" />
              <span className="min-w-0 flex-auto truncate">{d.name}</span>
            </label>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="장수 (선택)">
        <span className="w-12 shrink-0 text-[12px] font-semibold text-ink-2">장수</span>
        {SLIDE_COUNTS.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={slides === n} disabled={busy} onClick={() => setSlides(n)} className="min-h-8 rounded-full px-3 text-[12px] font-medium" style={pill(slides === n)}>
            {n ? `${n}장` : "알아서"}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="분위기 (선택)">
        <span className="w-12 shrink-0 text-[12px] font-semibold text-ink-2">분위기</span>
        {MOODS.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mood === m} disabled={busy} onClick={() => setMood(m)} className="min-h-8 rounded-full px-3 text-[12px] font-medium" style={pill(mood === m)}>
            {m === "자동" ? "알아서" : m}
          </button>
        ))}
      </div>

      <label className="flex items-center gap-2 text-[12.5px]">
        <span className="w-12 shrink-0 text-[12px] font-semibold text-ink-2">파일 이름</span>
        <input
          value={fileName}
          onChange={(e) => setFileName(e.target.value)}
          placeholder={DEFAULT_DRAFT_NAME}
          disabled={busy}
          className="min-h-9 min-w-0 flex-auto rounded-lg border-0 px-3 text-[13px] outline-none"
          style={{ background: "var(--bg2)", color: "var(--text)", border: "1px solid var(--line)" }}
        />
      </label>

      <button type="submit" disabled={!canMake} className="min-h-11 rounded-full border-0 text-[14px] font-bold disabled:opacity-45" style={{ background: "var(--amber)", color: "#2B2520" }}>
        {busy ? "보내는 중…" : picked.length ? `초안 만들기 (${picked.length}개 문서)` : "문서를 먼저 골라 주세요"}
      </button>
    </form>
  );
}
