// 팀 탭의 '한 일': 끝난 일을 날짜별로 묶은 흐름도. 카드마다 한 줄이고, 누를 때만 자세한 내용이 펼쳐진다.
import { useState, type ReactNode } from "react";
import type { Task } from "../lib/api";
import { clock } from "../data/types";
import { timeline } from "../lib/timeline";
import { ChevronDown } from "./icons";

const LINE = "absolute w-px bg-[var(--text2)] opacity-35";
const turned = (open: boolean) => ({ transform: open ? undefined : "rotate(-90deg)", transition: "transform 160ms" });
const tag = "shrink-0 rounded px-1.5 text-[10.5px] font-medium";

export function DoneTimeline({ pid, tasks, detail }: { pid: string; tasks: Task[]; detail: (task: Task) => ReactNode }) {
  // 사용자가 직접 접거나 펼친 것만 기억한다: 날짜는 최근 것이, 한 줄은 모두 접힌 것이 기본
  const [days, setDays] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});

  const row = (t: Task, follows: boolean) => {
    const open = !!opened[t.id];
    return (
      <>
        <button
          type="button"
          data-critter-anchor={`task:${pid}:${t.id} report:${pid}:${t.id}`}
          aria-expanded={open}
          onClick={() => setOpened((o) => ({ ...o, [t.id]: !open }))}
          className="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[12.5px] hover:bg-[var(--chip)]"
        >
          <span className="shrink-0 font-mono text-[11px] font-semibold text-ink-2">{t.id}</span>
          <span className="min-w-0 flex-auto truncate">{t.title}</span>
          {/* 선으로 이어지지 않는 이어서 한 일은 어느 카드에서 이어졌는지 적는다 */}
          {follows && t.followOf && (
            <span className={`${tag} text-ink-2`} style={{ background: "var(--chip)" }}>
              {t.followOf}에서 이어서
            </span>
          )}
          {t.undone && (
            <span className={`${tag} text-ink-2`} style={{ background: "var(--chip)" }}>
              되돌림
            </span>
          )}
          {t.check === "failed" && (
            <span className={tag} style={{ background: "var(--block-bg)", color: "var(--block-ink)" }}>
              검사 실패
            </span>
          )}
          <span className="shrink-0 font-mono text-[11px] text-ink-2">{clock(t.updatedAt)}</span>
          <ChevronDown size={13} className="shrink-0 text-ink-2" style={turned(open)} />
        </button>
        {open && (
          <div className="mx-2 mt-0.5 mb-1.5 flex flex-col gap-2 rounded-xl px-3 py-2.5" style={{ background: "var(--glass2)" }}>
            {detail(t)}
          </div>
        )}
      </>
    );
  };

  if (!tasks.length) return null;
  return (
    <div className="glass flex shrink-0 flex-col gap-1 rounded-2xl px-3 py-3">
      <h3 className="m-0 px-1 pb-1 text-[13px] font-semibold">
        끝난 일 <span className="font-normal text-ink-2">{tasks.length}</span>
      </h3>
      {timeline(tasks).map((day) => {
        const open = days[day.key] ?? day.recent;
        return (
          <section key={day.key} aria-label={`${day.label}에 한 일`} className="flex min-w-0 flex-col">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setDays((d) => ({ ...d, [day.key]: !open }))}
              className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg border-0 bg-transparent px-1 py-1 text-left hover:bg-[var(--chip)]"
            >
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: "var(--amber)" }} />
              <span className="shrink-0 text-[13px] font-semibold">{day.label}</span>
              <span className="min-w-0 flex-auto truncate text-[12px] text-ink-2">{day.summary}</span>
              <ChevronDown size={14} className="shrink-0 text-ink-2" style={turned(open)} />
            </button>
            {open && (
              <ol className="m-0 flex list-none flex-col p-0 pb-1">
                {day.chains.map(({ head, rest }, i) => (
                  <li key={head.id} className="relative min-w-0 pl-5">
                    {/* 날짜의 점에서 내려오는 줄과, 일마다의 점. 마지막 일에서 줄이 끝난다 */}
                    <span aria-hidden className={`${LINE} top-0 left-[8.5px]`} style={{ height: i === day.chains.length - 1 ? 16 : "100%" }} />
                    <span aria-hidden className="absolute top-[13px] left-[6px] size-1.5 rounded-full bg-[var(--text2)]" />
                    {row(head, true)}
                    {rest.length > 0 && (
                      <ol aria-label={`${head.id}에 이어서 한 일`} className="m-0 ml-3.5 flex list-none flex-col p-0">
                        {rest.map((t, j) => (
                          <li key={t.id} className="relative min-w-0 pl-2.5">
                            <span aria-hidden className={`${LINE} top-0 left-0`} style={{ height: j === rest.length - 1 ? 16 : "100%" }} />
                            <span aria-hidden className="absolute top-4 left-0 h-px w-2.5 bg-[var(--text2)] opacity-35" />
                            {row(t, false)}
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
