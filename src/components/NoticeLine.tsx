import { useState } from "react";
import type { ChatMsg, Task } from "../lib/api";
import { Markdown } from "./Markdown";
import { firstLine } from "./ReportFold";

/**
 * 카드가 끝났을 때 총괄 채팅 맨 아래에 남는 알림 줄 (끝났어요 · 적용했어요 · 안 됐어요 · 고장).
 * 한 번에 여러 장이면 "N장 …" 한 줄로 묶고 펼쳐 본다. 자세히 = 보고 전문, 원래 카드로 이동 = 위 카드 열기.
 */
export function NoticeLine({ m, tasks, onOpen }: { m: ChatMsg; tasks: Task[]; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const rows = m.taskIds.map((id) => ({ id, task: tasks.find((t) => t.id === id) }));
  if (rows.length === 1) return <NoticeRow id={rows[0].id} word={m.text} task={rows[0].task} onOpen={onOpen} />;
  return (
    <div className="glass-soft flex max-w-full min-w-0 flex-col gap-1.5 self-start rounded-[14px] px-[13px] py-[9px] leading-normal select-text">
      <button type="button" className="flex items-center gap-2 text-left font-semibold" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {rows.length}장 {m.text}
        <span className="text-[11.5px] font-normal underline">{open ? "접기" : "펼치기"}</span>
      </button>
      {open &&
        rows.map(({ id, task }) => <NoticeRow key={id} id={id} word={m.text} task={task} onOpen={onOpen} />)}
    </div>
  );
}

function NoticeRow({ id, word, task, onOpen }: { id: string; word: string; task: Task | undefined; onOpen: (id: string) => void }) {
  const [more, setMore] = useState(false);
  const summary = task?.summary ?? "";
  return (
    <div className="glass-soft flex max-w-full min-w-0 flex-col gap-1 self-start rounded-[14px] px-[13px] py-[9px] leading-normal select-text">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          {id} {task?.title ?? ""} — {word}
        </span>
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
