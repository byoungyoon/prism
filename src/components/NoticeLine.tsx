import { useState } from "react";
import type { ChatMsg, Task } from "../lib/api";
import { Markdown } from "./Markdown";
import { firstLine } from "./ReportFold";

/**
 * 카드가 끝났을 때 총괄 채팅 맨 아래에 남는 알림 줄 (끝났어요 · 적용했어요 · 안 됐어요 · 고장).
 * 카드마다 한 줄이고 상태는 작은 배지로 보인다. 한 번에 여러 장이면 "N장" 한 줄로 묶고 펼쳐 본다.
 * 자세히 = 보고 전문, 원래 카드로 이동 = 위 카드 열기.
 */
export function NoticeLine({ m, tasks, onOpen }: { m: ChatMsg; tasks: Task[]; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const marks = m.marks ?? m.taskIds.map((task) => ({ task, word: m.text }));
  if (marks.length === 1) return <NoticeRow id={marks[0].task} word={marks[0].word} task={tasks.find((t) => t.id === marks[0].task)} onOpen={onOpen} />;
  const counts = new Map<string, number>();
  for (const k of marks) counts.set(k.word, (counts.get(k.word) ?? 0) + 1);
  return (
    <div className="glass-soft flex max-w-full min-w-0 flex-col gap-1.5 self-start rounded-[14px] px-[13px] py-[9px] leading-normal select-text">
      <button type="button" className="flex flex-wrap items-center gap-2 text-left font-semibold" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {marks.length}장
        {[...counts].map(([word, n]) => (
          <Badge key={word} word={word} count={n} />
        ))}
        <span className="text-[11.5px] font-normal underline">{open ? "접기" : "펼치기"}</span>
      </button>
      {open &&
        marks.map(({ task, word }) => <NoticeRow key={task} id={task} word={word} task={tasks.find((t) => t.id === task)} onOpen={onOpen} />)}
    </div>
  );
}

/** the card's state as a small badge: 끝났어요 gray · 적용했어요 green · 안 됐어요 / 고장 red */
function Badge({ word, count }: { word: string; count?: number }) {
  const color = word === "적용했어요" ? "var(--work-ink)" : word === "끝났어요" ? "var(--done)" : "var(--block-ink)";
  return (
    <span
      className="rounded-full px-2 py-[1px] text-[11.5px] font-semibold whitespace-nowrap"
      style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}
    >
      {word}
      {count && count > 1 ? ` ${count}` : ""}
    </span>
  );
}

function NoticeRow({ id, word, task, onOpen }: { id: string; word: string; task: Task | undefined; onOpen: (id: string) => void }) {
  const [more, setMore] = useState(false);
  const summary = task?.summary ?? "";
  return (
    <div className="glass-soft flex max-w-full min-w-0 flex-col gap-1 self-start rounded-[14px] px-[13px] py-[9px] leading-normal select-text">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{id} {task?.title ?? ""}</span>
        <Badge word={word} />
        {summary && (
          <button type="button" className="text-[11.5px] underline" onClick={() => setMore((v) => !v)}>
            {more ? "접기" : "자세히"}
          </button>
        )}
        <button type="button" className="text-[11.5px] underline" onClick={() => onOpen(id)}>
          원래 카드로 이동
        </button>
      </div>
      {summary && (more ? <Markdown text={summary} /> : <span className="text-[12.5px] text-ink-2">{firstLine(summary)}</span>)}
    </div>
  );
}
