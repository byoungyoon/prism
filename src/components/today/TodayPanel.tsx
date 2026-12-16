// 사무실 오른쪽의 '오늘' 패널: 달력 한 장, 그 아래 '오늘 한 일'(끝난 카드가 세로 시간표로 자동으로 놓인다)
// 과 '오늘 해야 할 일'(진행·대기 카드 자동 + 직접 적는 할 일). 날짜를 누르면 두 칸이 그날로 바뀐다.
// 확장 메뉴의 '📊 대시보드'와는 별개다.
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../../store";
import {
  addTodo,
  barsOn,
  dayBounds,
  dayKey,
  doneDays,
  doneTodos,
  hourRange,
  layoutLanes,
  openCards,
  parseTodos,
  removeTodo,
  toggleTodo,
  TODO_KEY,
  type Bar,
  type TodoMap,
} from "./todayData";

/** 패널 너비 (사무실 옆 고정) */
export const TODAY_W = 336;
const FOLD_KEY = "prism.todayFolded";
const HOUR_PX = 34;
const HOUR_MS = 3_600_000;
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n: number) => String(n).padStart(2, "0");

/** 1분마다 새로 그린다 (지금 선·진행 중 막대가 늘어난다) */
function useNow() {
  const [now, set] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** 직접 적는 할 일: 날짜별로 localStorage에 저장 (앱을 다시 켜도 남는다) */
function useTodos() {
  const [map, set] = useState<TodoMap>(() => {
    try {
      return parseTodos(localStorage.getItem(TODO_KEY));
    } catch {
      return {};
    }
  });
  const commit = (next: TodoMap) => {
    set(next);
    try {
      localStorage.setItem(TODO_KEY, JSON.stringify(next));
    } catch {
      /* private mode: 이번 실행 동안만 남는다 */
    }
  };
  return [map, commit] as const;
}

const monthOf = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return { y, m: m - 1 };
};

const koDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일 (${WEEK[new Date(y, m - 1, d).getDay()]})`;
};

const hm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function TodayPanel({ compact = false }: { compact?: boolean }) {
  const teamsMap = useApp((s) => s.teams);
  const teams = useMemo(() => Object.values(teamsMap), [teamsMap]);
  const now = useNow();
  const today = dayKey(now);
  // null = 오늘 (자정이 지나면 자동으로 새 날이 된다)
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;
  const [cursor, setCursor] = useState(() => monthOf(today));
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(FOLD_KEY) === "folded";
    } catch {
      return false;
    }
  });
  const [todos, commit] = useTodos();
  const [text, setText] = useState("");
  // 끝난·진행 중 막대 (접힌 상태에서도 훅 순서가 같도록 여기서 계산)
  const bars = useMemo(() => barsOn(teams, day, now), [teams, day, now]);

  const fold = (v: boolean) => {
    setFolded(v);
    try {
      localStorage.setItem(FOLD_KEY, v ? "folded" : "open");
    } catch {
      /* 저장 못 해도 이번 실행은 그대로 */
    }
  };

  if (folded && !compact) {
    return (
      <aside aria-label="오늘" className="glass flex w-9 shrink-0 flex-col items-center gap-2 rounded-2xl py-3">
        <button onClick={() => fold(false)} aria-label="오늘 패널 펼치기" title="오늘 펼치기" className="rounded-lg border-0 bg-transparent px-1 py-1 text-[15px]" style={{ color: "var(--text)" }}>
          ‹
        </button>
        <span className="text-[12px] font-semibold" style={{ writingMode: "vertical-rl", color: "var(--text)" }}>
          📅 오늘
        </span>
      </aside>
    );
  }

  const dots = doneDays(teams);
  const isToday = day === today;
  const pickDay = (key: string) => {
    setPicked(key === today ? null : key);
    setCursor(monthOf(key));
  };
  const submit = () => {
    if (!text.trim()) return;
    commit(addTodo(todos, day, text, `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`));
    setText("");
  };
  const mine = todos[day] ?? [];
  const cards = isToday ? openCards(teams) : [];

  return (
    <aside
      aria-label="오늘"
      className={`glass flex min-h-0 min-w-0 flex-col gap-3 overflow-hidden rounded-2xl p-3 ${compact ? "flex-auto" : "shrink-0"}`}
      style={compact ? undefined : { width: TODAY_W }}
    >
      <header className="flex items-center gap-2">
        <div className="min-w-0 flex-auto">
          <h2 className="m-0 text-[14px] font-semibold" style={{ color: "var(--text)" }}>
            📅 오늘
          </h2>
          <p className="m-0 truncate text-[11.5px] opacity-65">{koDate(day)}</p>
        </div>
        {!isToday && (
          <button onClick={() => pickDay(today)} className="rounded-full border-0 px-2.5 py-1 text-[11.5px] font-medium" style={{ background: "var(--amber)", color: "#2B2520" }}>
            오늘
          </button>
        )}
        {!compact && (
          <button onClick={() => fold(true)} aria-label="오늘 패널 접기" title="접기" className="rounded-lg border-0 bg-transparent px-1.5 py-0.5 text-[15px]" style={{ color: "var(--text)" }}>
            ›
          </button>
        )}
      </header>

      <Calendar cursor={cursor} setCursor={setCursor} day={day} today={today} dots={dots} onPick={pickDay} />

      <div className={`grid min-h-0 flex-auto gap-3 ${compact ? "grid-cols-1" : "grid-cols-[1.3fr_1fr]"}`}>
        <section aria-label="오늘 한 일" className="flex min-h-0 min-w-0 flex-col">
          <h3 className="m-0 mb-1 text-[12.5px] font-semibold" style={{ color: "var(--text)" }}>
            오늘 한 일 <span className="font-normal opacity-60">{bars.done.length}건</span>
          </h3>
          <div className="min-h-0 flex-auto overflow-y-auto pr-1">
            <Timeline day={day} bars={bars} now={now} todos={todos} />
            {mine.some((t) => t.done) && (
              <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0 text-[12px]">
                {doneTodos(todos, day).map((t) => (
                  <li key={t.id} className="flex items-center gap-1.5">
                    <span className="opacity-60">{hm(t.doneAt ?? 0)}</span>
                    <span className="min-w-0 flex-auto truncate line-through opacity-75">{t.text}</span>
                    <button onClick={() => commit(removeTodo(todos, day, t.id))} aria-label={`${t.text} 지우기`} className="border-0 bg-transparent px-1 opacity-50 hover:opacity-100">
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section aria-label="오늘 해야 할 일" className="flex min-h-0 min-w-0 flex-col">
          <h3 className="m-0 mb-1 text-[12.5px] font-semibold" style={{ color: "var(--text)" }}>
            오늘 해야 할 일
          </h3>
          <form
            className="mb-1.5 flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="할 일 적고 Enter"
              aria-label="할 일 적기"
              className="min-w-0 flex-auto rounded-lg border px-2 py-1 text-[12px]"
              style={{ borderColor: "var(--line)", background: "transparent", color: "var(--text)" }}
            />
          </form>
          <ul className="m-0 flex min-h-0 flex-auto list-none flex-col gap-1 overflow-y-auto p-0 text-[12px]">
            {mine
              .filter((t) => !t.done)
              .map((t) => (
                <li key={t.id} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={false} onChange={() => commit(toggleTodo(todos, day, t.id, Date.now()))} aria-label={`${t.text} 완료`} />
                  <span className="min-w-0 flex-auto break-words">{t.text}</span>
                  <button onClick={() => commit(removeTodo(todos, day, t.id))} aria-label={`${t.text} 지우기`} className="border-0 bg-transparent px-1 opacity-50 hover:opacity-100">
                    ×
                  </button>
                </li>
              ))}
            {cards.map(({ task, who, label }) => (
              <li key={task.id} className="flex items-center gap-1.5 opacity-85">
                <span className="shrink-0 rounded px-1 text-[10px]" style={{ background: "var(--chip)" }}>
                  {label}
                </span>
                <span className="min-w-0 flex-auto truncate" title={task.title}>
                  {task.title}
                </span>
                <span className="shrink-0 text-[10.5px] opacity-60">{who}</span>
              </li>
            ))}
            {mine.every((t) => t.done) && cards.length === 0 && <li className="opacity-55">할 일이 없어요</li>}
          </ul>
        </section>
      </div>
    </aside>
  );
}

function Calendar({
  cursor,
  setCursor,
  day,
  today,
  dots,
  onPick,
}: {
  cursor: { y: number; m: number };
  setCursor: (c: { y: number; m: number }) => void;
  day: string;
  today: string;
  dots: Set<string>;
  onPick: (key: string) => void;
}) {
  const first = new Date(cursor.y, cursor.m, 1).getDay();
  const count = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: count }, (_, i) => dayKey(new Date(cursor.y, cursor.m, i + 1))),
  ];
  while (cells.length % 7) cells.push(null);
  const move = (d: number) => setCursor({ y: cursor.y, m: cursor.m + d });
  const navBtn = "rounded-lg border-0 bg-transparent px-2 py-0.5 text-[15px]";

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <button onClick={() => move(-1)} aria-label="이전 달" className={navBtn} style={{ color: "var(--text)" }}>
          ‹
        </button>
        <span className="text-[13px] font-semibold" style={{ color: "var(--text)" }}>
          {cursor.y}년 {cursor.m + 1}월
        </span>
        <button onClick={() => move(1)} aria-label="다음 달" className={navBtn} style={{ color: "var(--text)" }}>
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[10.5px] opacity-60">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="mt-0.5 grid grid-cols-7 gap-y-0.5 text-center">
        {cells.map((key, i) => {
          if (!key) return <span key={`b${i}`} />;
          const on = key === day;
          const isToday = key === today;
          const dd = Number(key.slice(8));
          return (
            <button
              key={key}
              onClick={() => onPick(key)}
              aria-label={key}
              aria-pressed={on}
              className="relative mx-auto flex h-7 w-7 items-center justify-center rounded-full border-0 text-[12px]"
              style={{
                background: on ? "var(--amber)" : "transparent",
                color: on ? "#2B2520" : "var(--text)",
                fontWeight: isToday ? 700 : 400,
                boxShadow: isToday && !on ? "inset 0 0 0 1.5px var(--amber)" : undefined,
              }}
            >
              {dd}
              {dots.has(key) && (
                <span aria-hidden className="absolute bottom-0 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full" style={{ background: on ? "#2B2520" : "var(--done)" }} />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 세로 시간표: 왼쪽 시각, 카드는 시작~끝 길이의 막대(팀원별 색), 겹치면 옆으로 나란히, 진행 중은 지금까지, 체크한 할 일은 점 */
function Timeline({ day, bars: parts, now, todos }: { day: string; bars: { done: Bar[]; running: Bar[] }; now: number; todos: TodoMap }) {
  const bars: Bar[] = [...parts.done, ...parts.running];
  const { from, to } = hourRange(day, bars, now);
  const dayStart = dayBounds(day).start;
  const top = (t: number) => ((t - dayStart) / HOUR_MS - from) * HOUR_PX;
  const laid = layoutLanes(bars);
  const isToday = day === dayKey(now);
  const dotTodos = doneTodos(todos, day);
  const GUT = 30;
  const DOT = 12;

  if (bars.length === 0 && dotTodos.length === 0) {
    return <p className="m-0 py-3 text-[12px] opacity-55">끝난 카드가 아직 없어요. 카드가 끝나면 여기 막대로 들어와요.</p>;
  }

  return (
    <div className="relative select-none pt-2" style={{ height: (to - from) * HOUR_PX + 8 }}>
      {Array.from({ length: to - from }, (_, i) => (
        <div key={i} className="absolute left-0 right-0 flex" style={{ top: 8 + i * HOUR_PX, height: HOUR_PX }}>
          <span className="w-[30px] -translate-y-1.5 text-[10px] opacity-55">{pad(from + i)}</span>
          <span className="flex-auto border-t" style={{ borderColor: "var(--line)", opacity: 0.6 }} />
        </div>
      ))}
      <div className="absolute" style={{ left: GUT, right: DOT + 4, top: 8, bottom: 0 }}>
        {laid.map((b) => {
          const y = top(b.start);
          const h = Math.max(18, ((b.end - b.start) / HOUR_MS) * HOUR_PX);
          return (
            <div
              key={b.id}
              title={`${b.title} · ${b.who} · ${hm(b.start)}~${b.running ? "지금" : hm(b.end)}${b.running ? " (진행 중)" : ""}`}
              className="absolute overflow-hidden rounded-md px-1.5 py-0.5 text-[10.5px] leading-tight text-white"
              style={{
                top: y,
                height: h - 2,
                left: `calc(${(b.lane / b.lanes) * 100}% + 1px)`,
                width: `calc(${100 / b.lanes}% - 3px)`,
                background: b.running ? `repeating-linear-gradient(135deg, ${b.color} 0 6px, transparent 6px 9px)` : b.color,
                border: b.running ? `1.5px solid ${b.color}` : undefined,
                color: b.running ? "var(--text)" : "#fff",
                textShadow: b.running ? undefined : "0 1px 1px rgba(0,0,0,.25)",
              }}
            >
              <div className="truncate font-semibold">{b.lanes <= 2 ? b.title : b.title.slice(0, 3)}</div>
              {h > 30 && b.lanes <= 2 && <div className="truncate opacity-85">{b.who}</div>}
            </div>
          );
        })}
      </div>
      {dotTodos.map((t) => (
        <span
          key={t.id}
          title={`${hm(t.doneAt ?? 0)} ${t.text}`}
          className="absolute rounded-full"
          style={{ right: 2, width: DOT / 2, height: DOT / 2, top: 8 + top(t.doneAt ?? dayStart) - DOT / 4, background: "var(--amber)" }}
        />
      ))}
      {isToday && top(now) >= 0 && top(now) <= (to - from) * HOUR_PX && (
        <div className="pointer-events-none absolute right-0 z-0 flex items-center" style={{ left: GUT - 4, top: top(now) + 8 }} aria-label="지금 시각">
          <span className="h-2 w-2 rounded-full" style={{ background: "var(--block)" }} />
          <span className="h-px flex-auto" style={{ background: "var(--block)" }} />
        </div>
      )}
    </div>
  );
}
