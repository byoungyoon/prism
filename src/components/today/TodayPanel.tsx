// '오늘' 탭(사무실 탭 옆)의 대시보드: 위 왼편 달력 한 장(옆에는 숫자 요약), 아래 두 칸 — '오늘 한 일'(팀별로 묶은
// 가로 시간표: 팀원마다 한 줄, 가로가 시간)과 '오늘 해야 할 일'(진행·검토 대기·대기 카드를 팀별로 + 직접 적는 할 일).
// 날짜를 누르면 그날로 바뀐다. 휴대폰에서는 '오늘' 탭에서 한 칸씩 위에서 아래로 놓인다.
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../../store";
import {
  addTodo,
  barsOn,
  dayKey,
  doneDays,
  doneTodos,
  ganttRange,
  ganttTeams,
  openByTeam,
  parseTodos,
  removeTodo,
  toggleTodo,
  TODO_KEY,
  type Bar,
  type OpenTeam,
  type TodoMap,
} from "./todayData";

const HOUR_MS = 3_600_000;
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const GUT = 96; // 시간표 왼쪽 팀원 이름 칸(px)
const ROW = 22; // 팀원 줄 한 줄(px)
const LABEL_MIN_PX = 84; // 막대가 이보다 넓으면 제목을 막대 안에, 좁으면 막대 오른쪽에
const BUSY_OPEN = 25; // 한 일 막대가 이보다 많으면 팀별 묶음은 접어서 연다
const TODO_OPEN = 12; // 해야 할 일 카드가 이보다 많으면 팀별 묶음은 접어서 연다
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

/** 요소의 가로 너비 (창을 줄이면 막대 라벨 위치가 다시 정해진다) */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, set] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => set(e.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, w] as const;
}

/** 묶음(팀)을 펼침·접힘: 기본은 defaultOpen, 누르면 바뀐다 */
function useFold(defaultOpen: boolean) {
  const [over, setOver] = useState<Record<string, boolean>>({});
  return {
    open: (id: string) => over[id] ?? defaultOpen,
    toggle: (id: string) => setOver((o) => ({ ...o, [id]: !(o[id] ?? defaultOpen) })),
  };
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

/** 시간표 정시 눈금 (범위에 따라 1·2·3시간 간격) */
function hourTicks(from: number, to: number): number[] {
  const step = (to - from) / HOUR_MS <= 10 ? 1 : (to - from) / HOUR_MS <= 18 ? 2 : 3;
  const first = new Date(from);
  first.setMinutes(0, 0, 0);
  let t = first.getTime() < from ? first.getTime() + HOUR_MS : first.getTime();
  const out: number[] = [];
  for (; t <= to; t += step * HOUR_MS) out.push(t);
  return out;
}

export function TodayPanel({ compact = false, onOpenTeam }: { compact?: boolean; onOpenTeam?: (teamId: string) => void }) {
  const teamsMap = useApp((s) => s.teams);
  const teams = useMemo(() => Object.values(teamsMap), [teamsMap]);
  const now = useNow();
  const today = dayKey(now);
  // null = 오늘 (자정이 지나면 자동으로 새 날이 된다)
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;
  const [cursor, setCursor] = useState(() => monthOf(today));
  const [todos, commit] = useTodos();
  const [text, setText] = useState("");
  const isToday = day === today;
  const bars = useMemo(() => barsOn(teams, day, now), [teams, day, now]);
  const dots = useMemo(() => doneDays(teams), [teams]);
  const cards = useMemo(() => (isToday ? openByTeam(teams) : []), [teams, isToday]);
  const mine = todos[day] ?? [];
  const pickDay = (key: string) => {
    setPicked(key === today ? null : key);
    setCursor(monthOf(key));
  };
  const submit = () => {
    if (!text.trim()) return;
    commit(addTodo(todos, day, text, `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`));
    setText("");
  };

  return (
    <section aria-label="오늘" className="glass flex min-h-0 min-w-0 flex-auto flex-col gap-3 overflow-y-auto rounded-2xl p-4">
      <header className="flex items-center gap-2">
        <div className="min-w-0 flex-auto">
          <h2 className="m-0 text-[15px] font-semibold" style={{ color: "var(--text)" }}>
            📅 오늘
          </h2>
          <p className="m-0 truncate text-[12px] opacity-65">{koDate(day)}</p>
        </div>
        {!isToday && (
          <button onClick={() => pickDay(today)} className="rounded-full border-0 px-3 py-1 text-[12px] font-medium" style={{ background: "var(--amber)", color: "#2B2520" }}>
            오늘로
          </button>
        )}
      </header>

      {/* 위: 달력(왼편) · 그날 숫자 요약(오른편) */}
      <div className={`grid gap-3 ${compact ? "grid-cols-1" : "grid-cols-[300px_minmax(0,1fr)]"}`}>
        <Calendar cursor={cursor} setCursor={setCursor} day={day} today={today} dots={dots} onPick={pickDay} />
        <Summary
          doneCount={bars.done.length}
          runningCount={bars.running.length}
          todoDone={mine.filter((t) => t.done).length}
          todoAll={mine.length}
          openCount={cards.reduce((n, g) => n + g.items.length, 0)}
          isToday={isToday}
        />
      </div>

      {/* 아래: 오늘 한 일 | 오늘 해야 할 일 (좁은 화면에서는 위아래) */}
      <div className={`grid min-h-0 gap-3 ${compact ? "grid-cols-1" : "grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"}`}>
        <section aria-label="오늘 한 일" className="flex min-w-0 flex-col">
          <h3 className="m-0 mb-1.5 text-[13px] font-semibold" style={{ color: "var(--text)" }}>
            오늘 한 일 <span className="font-normal opacity-60">{bars.done.length}건</span>
          </h3>
          <Gantt day={day} bars={bars} now={now} todos={todos} />
          <DoneTodos todos={todos} day={day} commit={commit} />
        </section>

        <section aria-label="오늘 해야 할 일" className="flex min-w-0 flex-col">
          <h3 className="m-0 mb-1.5 text-[13px] font-semibold" style={{ color: "var(--text)" }}>
            오늘 해야 할 일
          </h3>
          <form
            className="mb-2 flex gap-1"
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
              className="min-w-0 flex-auto rounded-lg border px-2 py-1 text-[12.5px]"
              style={{ borderColor: "var(--line)", background: "transparent", color: "var(--text)" }}
            />
          </form>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[12.5px]">
            {mine
              .filter((t) => !t.done)
              .map((t) => (
                <li key={t.id} className="flex items-start gap-1.5">
                  <input type="checkbox" className="mt-0.5" checked={false} onChange={() => commit(toggleTodo(todos, day, t.id, Date.now()))} aria-label={`${t.text} 완료`} />
                  <span className="min-w-0 flex-auto break-words">{t.text}</span>
                  <button onClick={() => commit(removeTodo(todos, day, t.id))} aria-label={`${t.text} 지우기`} className="border-0 bg-transparent px-1 opacity-50 hover:opacity-100">
                    ×
                  </button>
                </li>
              ))}
          </ul>
          <CardGroups groups={cards} onOpenTeam={onOpenTeam} />
          {mine.every((t) => t.done) && cards.length === 0 && <p className="m-0 text-[12.5px] opacity-55">할 일이 없어요</p>}
        </section>
      </div>
    </section>
  );
}

function Summary({ doneCount, runningCount, todoDone, todoAll, openCount, isToday }: { doneCount: number; runningCount: number; todoDone: number; todoAll: number; openCount: number; isToday: boolean }) {
  const tiles: { label: string; value: string }[] = [
    { label: "끝낸 카드", value: `${doneCount}건` },
    { label: "지금 하는 중", value: isToday ? `${runningCount}건` : "—" },
    { label: "직접 적은 할 일", value: todoAll ? `${todoDone}/${todoAll} 끝` : "없음" },
    { label: "지금 맡은 카드", value: isToday ? `${openCount}건` : "—" },
  ];
  return (
    <div className="grid min-w-0 grid-cols-2 content-start gap-2">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
          <p className="m-0 text-[11.5px] opacity-65">{t.label}</p>
          <p className="m-0 mt-1 text-[20px] font-semibold" style={{ color: "var(--text)" }}>
            {t.value}
          </p>
        </div>
      ))}
    </div>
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
  const navBtn = "rounded-lg border-0 bg-transparent px-2 py-0.5 text-[16px]";

  return (
    <div className="rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
      <div className="mb-1.5 flex items-center justify-between">
        <button onClick={() => move(-1)} aria-label="이전 달" className={navBtn} style={{ color: "var(--text)" }}>
          ‹
        </button>
        <span className="text-[14px] font-semibold" style={{ color: "var(--text)" }}>
          {cursor.y}년 {cursor.m + 1}월
        </span>
        <button onClick={() => move(1)} aria-label="다음 달" className={navBtn} style={{ color: "var(--text)" }}>
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] opacity-60">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-y-1 text-center">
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
              className="relative mx-auto flex h-8 w-8 items-center justify-center rounded-full border-0 text-[12.5px]"
              style={{
                background: on ? "var(--amber)" : "transparent",
                color: on ? "#2B2520" : "var(--text)",
                fontWeight: isToday ? 700 : 400,
                boxShadow: isToday && !on ? "inset 0 0 0 1.5px var(--amber)" : undefined,
              }}
            >
              {dd}
              {dots.has(key) && (
                <span aria-hidden className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full" style={{ background: on ? "#2B2520" : "var(--done)" }} />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 가로 시간표(간트): 위에 시각 눈금, 팀마다 접는 묶음, 팀원마다 한 줄. 막대는 시작~끝 길이(진행 중은 지금까지, 빗금).
 * 전날부터 이어진 막대는 왼쪽 끝에서 '◀'로 시작한다. 체크한 할 일은 맨 위 줄에 점으로 찍힌다.
 */
function Gantt({ day, bars, now, todos }: { day: string; bars: { done: Bar[]; running: Bar[] }; now: number; todos: TodoMap }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const all = useMemo(() => [...bars.done, ...bars.running], [bars]);
  const teams = useMemo(() => ganttTeams(all), [all]);
  const fold = useFold(all.length <= BUSY_OPEN);
  const range = ganttRange(all, day, now);
  const isToday = day === dayKey(now);
  const dotTodos = doneTodos(todos, day);
  const axisW = Math.max(0, width - GUT);

  if (!range) {
    return (
      <div ref={ref} className="min-h-0">
        <p className="m-0 py-3 text-[12.5px] opacity-55">끝난 카드가 아직 없어요. 카드가 끝나면 여기 막대로 들어와요.</p>
      </div>
    );
  }

  const { from, to } = range;
  const span = to - from;
  const at = (t: number) => (t - from) / span;
  const ticks = hourTicks(from, to);

  return (
    <div ref={ref} className="relative min-w-0 select-none text-[11.5px]">
      {/* 시각 눈금 */}
      <div className="flex" style={{ height: 18 }}>
        <span style={{ width: GUT }} />
        <div className="relative min-w-0 flex-auto">
          {ticks.map((t) => (
            <span key={t} className="absolute top-0 -translate-x-1/2 text-[10.5px] opacity-60" style={{ left: `${at(t) * 100}%` }}>
              {pad(new Date(t).getHours())}시
            </span>
          ))}
        </div>
      </div>
      {dotTodos.length > 0 && (
        <div className="flex" style={{ height: 18 }}>
          <span className="truncate pr-2 text-[11px] opacity-70" style={{ width: GUT }}>
            체크한 할 일
          </span>
          <div className="relative min-w-0 flex-auto">
            {dotTodos.map((t) => (
              <span
                key={t.id}
                title={`${hm(t.doneAt ?? 0)} ${t.text}`}
                className="absolute top-1 h-2 w-2 -translate-x-1/2 rounded-full"
                style={{ left: `${at(t.doneAt ?? from) * 100}%`, background: "var(--amber)" }}
              />
            ))}
          </div>
        </div>
      )}
      <div className="relative">
        {/* 눈금 세로선과 지금 선 (막대 뒤) */}
        <div aria-hidden className="pointer-events-none absolute bottom-0 top-0" style={{ left: GUT, right: 0 }}>
          {ticks.map((t) => (
            <span key={t} className="absolute bottom-0 top-0 border-l" style={{ left: `${at(t) * 100}%`, borderColor: "var(--line)", opacity: 0.55 }} />
          ))}
          {isToday && at(now) >= 0 && at(now) <= 1 && <span className="absolute bottom-0 top-0 w-[2px]" style={{ left: `${at(now) * 100}%`, background: "var(--block)" }} />}
        </div>

        {teams.map((team) => {
          const open = fold.open(team.teamId);
          return (
            <div key={team.teamId} className="mb-1">
              <button
                onClick={() => fold.toggle(team.teamId)}
                aria-expanded={open}
                className="flex w-full items-center gap-1.5 border-0 bg-transparent px-0 py-1 text-left text-[12.5px] font-semibold"
                style={{ color: "var(--text)" }}
              >
                <span className="w-3 opacity-60">{open ? "▾" : "▸"}</span>
                <span className="min-w-0 truncate">{team.teamName}</span>
                <span className="shrink-0 font-normal opacity-60">{team.count}건</span>
              </button>
              {open &&
                team.members.map((m) => (
                  <div key={m.who} className="flex" style={{ height: m.lanes * ROW + 2 }}>
                    <span className="flex min-w-0 items-start pr-2 pt-0.5" style={{ width: GUT }} title={m.who}>
                      <span className="mr-1.5 mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} />
                      <span className="truncate">{m.who}</span>
                    </span>
                    <div className="relative min-w-0 flex-auto">
                      {m.bars.map((b) => {
                        const p = at(Math.max(b.start, from));
                        const q = at(Math.min(b.end, to)) - p;
                        const inside = q * axisW >= LABEL_MIN_PX;
                        const top = 1 + b.lane * ROW;
                        const tip = `${b.title}\n${b.who} · ${hm(b.start)} ~ ${b.running ? "지금 (진행 중)" : hm(b.end)}${b.fromPrev ? "\n(전날부터 이어짐)" : ""}`;
                        const label = `${b.fromPrev ? "◀ " : ""}${b.title}`;
                        return (
                          <div key={b.id}>
                            <div
                              title={tip}
                              className="absolute flex items-center overflow-hidden rounded px-1.5"
                              style={{
                                top,
                                height: ROW - 4,
                                left: `${p * 100}%`,
                                width: `max(${q * 100}%, 4px)`,
                                background: b.running ? `repeating-linear-gradient(135deg, ${b.color} 0 6px, transparent 6px 9px)` : b.color,
                                border: b.running ? `1.5px solid ${b.color}` : undefined,
                                color: b.running ? "var(--text)" : "#fff",
                                textShadow: b.running ? undefined : "0 1px 1px rgba(0,0,0,.25)",
                              }}
                            >
                              {inside && <span className="truncate leading-none">{label}</span>}
                            </div>
                            {!inside && (
                              <span
                                className="absolute whitespace-nowrap leading-none"
                                title={tip}
                                style={{ top: top + 2, left: `calc(${(p + q) * 100}% + 4px)`, color: "var(--text)" }}
                              >
                                {label}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          );
        })}
      </div>
      {!isToday && <p className="m-0 mt-1 text-[11px] opacity-55">막대에 마우스를 올리면 제목·시각·팀원이 보여요</p>}
    </div>
  );
}

/** 그날 체크한 할 일 목록 (시간표의 점과 짝) */
function DoneTodos({ todos, day, commit }: { todos: TodoMap; day: string; commit: (next: TodoMap) => void }) {
  const list = doneTodos(todos, day);
  if (list.length === 0) return null;
  return (
    <ul className="m-0 mt-2 flex list-none flex-col gap-1 border-t p-0 pt-2 text-[12.5px]" style={{ borderColor: "var(--line)" }}>
      {list.map((t) => (
        <li key={t.id} className="flex items-center gap-1.5">
          <span className="shrink-0 opacity-60">{hm(t.doneAt ?? 0)}</span>
          <span className="min-w-0 flex-auto break-words line-through opacity-75">{t.text}</span>
          <button onClick={() => commit(removeTodo(todos, day, t.id))} aria-label={`${t.text} 지우기`} className="border-0 bg-transparent px-1 opacity-50 hover:opacity-100">
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 지금 맡은 카드, 팀별 묶음 (접을 수 있음). 누르면 그 팀 탭으로 간다 (onOpenTeam이 있을 때). */
function CardGroups({ groups, onOpenTeam }: { groups: OpenTeam[]; onOpenTeam?: (teamId: string) => void }) {
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const fold = useFold(total <= TODO_OPEN);
  if (groups.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1 border-t pt-2" style={{ borderColor: "var(--line)" }}>
      {groups.map((g) => {
        const open = fold.open(g.teamId);
        return (
          <div key={g.teamId}>
            <button
              onClick={() => fold.toggle(g.teamId)}
              aria-expanded={open}
              className="flex w-full items-center gap-1.5 border-0 bg-transparent px-0 py-1 text-left text-[12.5px] font-semibold"
              style={{ color: "var(--text)" }}
            >
              <span className="w-3 opacity-60">{open ? "▾" : "▸"}</span>
              <span className="min-w-0 truncate">{g.teamName}</span>
              <span className="shrink-0 font-normal opacity-60">{g.items.length}건</span>
            </button>
            {open && (
              <ul className="m-0 flex list-none flex-col gap-1 p-0 pl-4 text-[12.5px]">
                {g.items.map((c) => {
                  const body = (
                    <>
                      <span className="shrink-0 rounded px-1 text-[10.5px]" style={{ background: "var(--chip)" }}>
                        {c.label}
                      </span>
                      <span className="min-w-0 flex-auto break-words">{c.task.title}</span>
                      <span className="shrink-0 text-[11px] opacity-60">{c.who}</span>
                    </>
                  );
                  return (
                    <li key={c.task.id}>
                      {onOpenTeam ? (
                        <button
                          onClick={() => onOpenTeam(c.teamId)}
                          title={`${c.task.title} · ${c.who} · ${c.teamName} 탭 열기`}
                          className="flex w-full items-start gap-1.5 border-0 bg-transparent p-0 text-left opacity-90 hover:opacity-100"
                          style={{ color: "var(--text)" }}
                        >
                          {body}
                        </button>
                      ) : (
                        <div className="flex items-start gap-1.5 opacity-90" title={`${c.task.title} · ${c.who}`}>
                          {body}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
