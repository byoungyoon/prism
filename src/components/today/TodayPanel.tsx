// '오늘' 탭(사무실 탭 옆)의 대시보드. 위: 날짜 한 줄(◀ ▶ · 달력 팝오버) + 요약 알약(누르면 아래가 걸러진다).
// 아래 왼편 '오늘 한 일'은 시간표(가로 스크롤, 1시간 최소 160px)나 목록(시간순 한 줄씩)으로 보고,
// 오른편 '오늘 해야 할 일'은 상태별 묶음(진행 중 → 나를 기다려요 → 검토 대기 → 대기)과 직접 적는 할 일.
// 휴대폰 폭(compact)에서는 목록이 기본이고 칸이 위에서 아래로 놓인다.
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../../store";
import type { Agent } from "../../lib/api";
import { catName } from "../critters/pixel/coats";
import {
  addTodo,
  barsOn,
  cardTitle,
  dayBounds,
  dayKey,
  doneDays,
  doneTodos,
  firstLine,
  ganttRange,
  ganttTeams,
  openByTeam,
  parseTodos,
  removeTodo,
  toggleTodo,
  TODO_KEY,
  waitingByTeam,
  type Bar,
  type OpenCard,
  type OpenTeam,
  type TodoMap,
  type WaitingAsk,
} from "./todayData";

const HOUR_MS = 3_600_000;
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const GUT = 120; // 시간표 왼쪽 팀원 이름 칸(px)
const ROW = 22; // 팀원 줄 한 줄(px)
const MIN_HOUR_PX = 160; // 1시간의 최소 폭 (넘치면 가로로 스크롤)
const ZOOM = [0, 240, 320, 440]; // 0 = 화면에 맞춤(그래도 MIN_HOUR_PX 이상), 나머지는 1시간 폭(px)
const LABEL_MIN_PX = 84; // 막대가 이보다 넓으면 제목을 막대 안에, 좁으면 막대 오른쪽에
const SHOW_MAX = 5; // 해야 할 일 묶음마다 먼저 보이는 줄 수
const pad = (n: number) => String(n).padStart(2, "0");

type Filter = "all" | "done" | "running" | "review" | "todo";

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

/** 묶음(팀)을 펼침·접힘: 기본값은 호출하는 쪽이 정하고(open), 누르면 그 반대로 바뀐다(toggle) */
function useFold() {
  const [over, setOver] = useState<Record<string, boolean>>({});
  return {
    open: (id: string, def: boolean) => over[id] ?? def,
    toggle: (id: string, cur: boolean) => setOver((o) => ({ ...o, [id]: !cur })),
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

const shiftDay = (key: string, d: number) => {
  const [y, m, dd] = key.split("-").map(Number);
  return dayKey(new Date(y, m - 1, dd + d));
};

const koDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일 (${WEEK[new Date(y, m - 1, d).getDay()]})`;
};

const hm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const durText = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간 ${pad(min % 60)}분`;
};

/** 시간표 정시 눈금 (범위에 따라 1·2·3시간 간격) */
function hourTicks(from: number, to: number, hours: number): number[] {
  const step = hours <= 10 ? 1 : hours <= 18 ? 2 : 3;
  const first = new Date(from);
  first.setMinutes(0, 0, 0);
  let t = first.getTime() < from ? first.getTime() + HOUR_MS : first.getTime();
  const out: number[] = [];
  for (; t <= to; t += step * HOUR_MS) out.push(t);
  return out;
}

type Row = { key: string; teamId: string; title: string; who: string; code: string };

export function TodayPanel({ compact = false, onOpenTeam }: { compact?: boolean; onOpenTeam?: (teamId: string) => void }) {
  const teamsMap = useApp((s) => s.teams);
  const teams = useMemo(() => Object.values(teamsMap), [teamsMap]);
  const now = useNow();
  const today = dayKey(now);
  // null = 오늘 (자정이 지나면 자동으로 새 날이 된다)
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;
  const [cursor, setCursor] = useState(() => monthOf(today));
  const [calOpen, setCalOpen] = useState(false);
  const [todos, commit] = useTodos();
  const [text, setText] = useState("");
  const [rootRef, rootW] = useWidth<HTMLElement>();
  // 패널이 1100px 이상이면 해야 할 일을 옆에(340px 고정), 좁으면 시간표 아래로 내려 시간표가 폭을 다 쓰게 한다
  const wide = !compact && rootW >= 1100;
  const [filter, setFilter] = useState<Filter>("all");
  const [viewPick, setViewPick] = useState<"gantt" | "list">(compact ? "list" : "gantt");
  const [zoom, setZoom] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const isToday = day === today;
  const bars = useMemo(() => barsOn(teams, day, now), [teams, day, now]);
  const dots = useMemo(() => doneDays(teams), [teams]);
  const cards = useMemo(() => (isToday ? openByTeam(teams) : []), [teams, isToday]);
  const asks = useMemo(() => (isToday ? waitingByTeam(teams) : []), [teams, isToday]);
  const mine = todos[day] ?? [];
  const showList = viewPick === "list" || filter === "done";

  // 팀원 id → 고양이 이름·역할 (줄 이름과 오른쪽 목록에 쓴다)
  const agentOf = useMemo(() => {
    const m = new Map<string, Agent>();
    for (const t of teams) for (const a of t.agents ?? []) m.set(a.id, a);
    return m;
  }, [teams]);
  const nameOf = (id: string | null | undefined, fallback: string) => {
    const a = id ? agentOf.get(id) : undefined;
    return a ? catName(a) : fallback;
  };

  const pickDay = (key: string) => {
    setPicked(key === today ? null : key);
    setCursor(monthOf(key));
    setCalOpen(false);
    setDetail(null);
  };
  const submit = () => {
    if (!text.trim()) return;
    commit(addTodo(todos, day, text, `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`));
    setText("");
  };
  const toggleFilter = (f: Filter) => setFilter((cur) => (cur === f ? "all" : f));

  const doneCount = bars.done.length;
  const runningCount = bars.running.length;
  const reviewCount = cards.reduce((n, g) => n + g.items.filter((c) => c.stage === "review").length, 0);
  const pills: { f: Filter; label: string; value: string }[] = [
    { f: "done", label: "끝낸", value: `${doneCount}` },
    { f: "running", label: "하는 중", value: isToday ? `${runningCount}` : "—" },
    { f: "review", label: "검토 대기", value: isToday ? `${reviewCount}` : "—" },
    { f: "todo", label: "직접 적은 할 일", value: `${mine.filter((t) => !t.done).length}` },
  ];

  return (
    <section ref={rootRef} aria-label="오늘" className="glass flex min-h-0 min-w-0 flex-auto flex-col gap-3 overflow-y-auto rounded-2xl p-4">
      {/* 맨 위: 날짜 한 줄 (◀ ▶ · 달력) */}
      <header className="flex flex-wrap items-center gap-1.5">
        <div className="min-w-0 flex-auto">
          <h2 className="m-0 text-[15px] font-semibold" style={{ color: "var(--text)" }}>
            📅 오늘 <span className="ml-1 text-[12.5px] font-normal opacity-65">{koDate(day)}</span>
          </h2>
        </div>
        <button aria-label="전날" onClick={() => pickDay(shiftDay(day, -1))} className={navBtn} style={{ color: "var(--text)" }}>
          ◀
        </button>
        <button aria-label="다음날" onClick={() => pickDay(shiftDay(day, 1))} className={navBtn} style={{ color: "var(--text)" }}>
          ▶
        </button>
        {!isToday && (
          <button onClick={() => pickDay(today)} className="rounded-full border-0 px-3 py-1 text-[12px] font-medium" style={{ background: "var(--amber)", color: "#2B2520" }}>
            오늘로
          </button>
        )}
        <div className="relative">
          <button
            onClick={() => setCalOpen((o) => !o)}
            aria-expanded={calOpen}
            className="rounded-full border px-3 py-0.5 text-[12px]"
            style={{ borderColor: "var(--line)", background: "transparent", color: "var(--text)" }}
          >
            달력
          </button>
          {calOpen && (
            <div className="glass absolute right-0 top-full z-20 mt-1.5 w-[296px] rounded-xl p-2 shadow-lg">
              <Calendar cursor={cursor} setCursor={setCursor} day={day} today={today} dots={dots} onPick={pickDay} />
            </div>
          )}
        </div>
      </header>

      {/* 요약 알약: 누르면 아래 목록이 그 상태로 걸러진다 (다시 누르면 전부) */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="요약 (누르면 걸러 보기)">
        {pills.map((p) => {
          const on = filter === p.f;
          return (
            <button
              key={p.f}
              onClick={() => toggleFilter(p.f)}
              aria-pressed={on}
              className="rounded-full border px-3 py-0.5 text-[12px]"
              style={{ borderColor: on ? "var(--amber)" : "var(--line)", background: on ? "var(--amber)" : "transparent", color: on ? "#2B2520" : "var(--text)" }}
            >
              {p.label} <b className="font-semibold">{p.value}</b>
            </button>
          );
        })}
      </div>

      {/* 아래: 오늘 한 일 | 오늘 해야 할 일 (좁은 화면에서는 위아래) */}
      <div className={`grid min-h-0 gap-4 ${wide ? "grid-cols-[minmax(0,1fr)_340px]" : "grid-cols-1"}`}>
        <section aria-label="오늘 한 일" className="flex min-w-0 flex-col">
          <div className="mb-1.5 flex flex-nowrap items-center gap-2">
            <h3 className="m-0 shrink-0 text-[13px] font-semibold" style={{ color: "var(--text)" }}>
              오늘 한 일 <span className="font-normal opacity-60">{doneCount}건</span>
            </h3>
            <div className="min-w-0 flex-auto" />
            {filter !== "done" && (
              <div className="flex overflow-hidden rounded-full border text-[12px]" style={{ borderColor: "var(--line)" }} role="group" aria-label="보기 방식">
                {(["gantt", "list"] as const).map((v) => (
                  <button
                    key={v}
                    onClick={() => setViewPick(v)}
                    aria-pressed={viewPick === v}
                    className="border-0 px-2.5 py-0.5"
                    style={{ background: viewPick === v ? "var(--amber)" : "transparent", color: viewPick === v ? "#2B2520" : "var(--text)" }}
                  >
                    {v === "gantt" ? "시간표" : "목록"}
                  </button>
                ))}
              </div>
            )}
            {!showList && (
              <div className="flex shrink-0 items-center gap-1 text-[12px]" role="group" aria-label="확대·축소">
                <button aria-label="축소" disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))} className={navBtn} style={{ color: "var(--text)" }}>
                  −
                </button>
                <span className="w-10 text-center opacity-60">{zoom === 0 ? "맞춤" : `${ZOOM[zoom]}px`}</span>
                <button aria-label="확대" disabled={zoom === ZOOM.length - 1} onClick={() => setZoom((z) => Math.min(ZOOM.length - 1, z + 1))} className={navBtn} style={{ color: "var(--text)" }}>
                  +
                </button>
              </div>
            )}
          </div>

          {showList ? (
            <TodayList bars={bars} nameOf={nameOf} picked={detail} onPick={(id) => setDetail((d) => (d === id ? null : id))} />
          ) : (
            <Gantt day={day} bars={bars} now={now} todos={todos} zoom={zoom} nameOf={nameOf} picked={detail} onPick={(id) => setDetail((d) => (d === id ? null : id))} />
          )}
          <BarDetail bars={[...bars.done, ...bars.running]} id={detail} nameOf={nameOf} onOpenTeam={onOpenTeam} onClose={() => setDetail(null)} />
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
          {(filter === "all" || filter === "todo") && (
            <ul className="m-0 mb-2 flex list-none flex-col gap-1.5 p-0 text-[12.5px]">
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
          )}
          {(filter === "all" || filter === "running" || filter === "review") && (
            <Groups cards={cards} asks={asks} filter={filter} nameOf={nameOf} onOpenTeam={onOpenTeam} />
          )}
          {mine.every((t) => t.done) && cards.length === 0 && asks.length === 0 && <p className="m-0 text-[12.5px] opacity-55">할 일이 없어요</p>}
        </section>
      </div>
    </section>
  );
}

const navBtn = "rounded-lg border-0 bg-transparent px-2 py-0.5 text-[14px] disabled:opacity-30";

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
      <div className="grid grid-cols-7 text-center text-[11px] opacity-60">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-y-0.5 text-center">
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

/**
 * 가로 시간표(간트): 위에 시각 눈금, 팀마다 한 줄. 접힌 팀 줄에는 그 팀의 막대를 한 줄로 합쳐 그려서(겹치면 진하게)
 * 접어도 시간표가 보인다. 펼치면 팀원마다 한 줄씩 나뉘고 제목이 보인다. 기본은 지금 일하는 팀이거나 팀이 3개 이하면 펼침.
 * 1시간은 최소 MIN_HOUR_PX. 넘치면 가로로 스크롤하고, 처음에는 지금 시각이 보이게 맞춘다. 진행 중(빗금) 막대에는 글자를 쓰지 않는다.
 */
function Gantt({
  day,
  bars,
  now,
  todos,
  zoom,
  nameOf,
  picked,
  onPick,
}: {
  day: string;
  bars: { done: Bar[]; running: Bar[] };
  now: number;
  todos: TodoMap;
  zoom: number;
  nameOf: (id: string | null | undefined, fallback: string) => string;
  picked: string | null;
  onPick: (id: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const didScroll = useRef("");
  const all = useMemo(() => [...bars.done, ...bars.running], [bars]);
  const teams = useMemo(() => ganttTeams(all), [all]);
  const fold = useFold();
  const isToday = day === dayKey(now);
  const base = ganttRange(all, day, now);
  // 오늘이면 지금 뒤로 1시간 여백을 둔다 (지금 선이 오른쪽 끝에 붙지 않게)
  const range = base && isToday ? { from: base.from, to: Math.min(dayBounds(day).end, Math.max(base.to, now) + HOUR_MS) } : base;
  const dotTodos = doneTodos(todos, day);

  const avail = Math.max(0, width - GUT);
  const hours = range ? (range.to - range.from) / HOUR_MS : 1;
  const hourPx = zoom === 0 ? Math.max(MIN_HOUR_PX, avail / hours) : Math.max(MIN_HOUR_PX, ZOOM[zoom]);
  const axisW = Math.max(avail, hours * hourPx);
  const from = range?.from ?? 0;
  const span = range ? range.to - range.from : 1;
  const X = (t: number) => ((t - from) / span) * axisW;

  // 처음 보일 때(날·확대 바뀔 때) 오늘이면 지금 시각이 가운데 오게 스크롤한다
  useEffect(() => {
    const el = scrollRef.current;
    const key = `${day}|${zoom}|${range ? 1 : 0}`;
    if (!el || !range || didScroll.current === key) return;
    didScroll.current = key;
    // 지금 시각이 보이는 폭의 55% 자리(가운데에서 약간 오른쪽)에 오게
    el.scrollLeft = isToday ? Math.max(0, X(now) - el.clientWidth * 0.55) : 0;
  });

  if (!range) {
    return (
      <div ref={ref} className="min-h-0">
        <p className="m-0 py-3 text-[12.5px] opacity-55">끝난 카드가 아직 없어요. 카드가 끝나면 여기 막대로 들어와요.</p>
      </div>
    );
  }

  const { to } = range;
  const ticks = hourTicks(from, to, hours);

  /**
   * 막대 한 개(누르면 아래 상세가 뜬다). top은 줄 안 위치. room은 막대 오른쪽에 글자를 쓸 자리(px): 막대가 좁아 안에 글자를 못 넣을 때,
   * 글자가 옆 막대와 겹치지 않을 만큼 자리가 있으면 오른쪽에 쓰고, 없으면 마우스 올림 설명만 남긴다.
   */
  const bar = (b: Bar, top: number, room?: number) => {
    const p = X(Math.max(b.start, from));
    const w = X(Math.min(b.end, to)) - p;
    const name = nameOf(b.assignee, b.who);
    const tip = `${b.title}\n${name} · ${hm(b.start)} ~ ${b.running ? "지금 (진행 중)" : hm(b.end)}${b.fromPrev ? "\n(전날부터 이어짐)" : ""}${
      b.running ? "" : `\n결과: ${firstLine(b.summary) || "보고 없음"}`
    }`;
    const inside = !b.running && w >= LABEL_MIN_PX;
    const outsideText = `${b.fromPrev ? "◀ " : ""}${b.title}`;
    const outsideFits = !b.running && room !== undefined && !inside && outsideText.length * 11 + 8 <= room;
    const isPicked = picked === b.id;
    return (
      <div key={b.id}>
        <button
          type="button"
          title={tip}
          onClick={() => onPick(b.id)}
          aria-pressed={isPicked}
          aria-label={`${b.title} · ${name}`}
          className="absolute flex cursor-pointer items-center overflow-hidden rounded border-0 px-1.5 text-left"
          style={{
            top,
            height: ROW - 4,
            left: p,
            width: `max(${w}px, 4px)`,
            paddingLeft: b.fromPrev ? 14 : undefined,
            background: b.running ? `repeating-linear-gradient(135deg, ${b.color} 0 6px, transparent 6px 9px)` : b.color,
            border: b.running ? `1.5px solid ${b.color}` : undefined,
            outline: isPicked ? "2px solid var(--text)" : undefined,
            opacity: room === undefined ? 0.85 : undefined,
            color: b.running ? "var(--text)" : "#fff",
            textShadow: b.running ? undefined : "0 1px 1px rgba(0,0,0,.25)",
          }}
        >
          {b.fromPrev && <span className="absolute left-[3px] text-[9px] leading-none">◀</span>}
          {inside && <span className="truncate leading-none">{b.title}</span>}
        </button>
        {outsideFits && (
          <span className="pointer-events-none absolute whitespace-nowrap leading-none" style={{ top: top + 2, left: p + w + 4, color: "var(--text)" }}>
            {outsideText}
          </span>
        )}
      </div>
    );
  };

  return (
    <div ref={ref} className="min-h-0 min-w-0">
      <div ref={scrollRef} className="relative min-w-0 select-none overflow-auto text-[11.5px]" style={{ maxHeight: 440 }}>
        <div style={{ width: GUT + axisW }}>
          {/* 시각 눈금: 세로로 스크롤해도 맨 위에 붙어 있는다 */}
          <div className="sticky top-0 z-[4] flex" style={{ height: 18, background: "var(--bg2)" }}>
            <span className="sticky left-0 z-[2] shrink-0" style={{ width: GUT, background: "var(--bg2)" }} />
            <div className="relative shrink-0" style={{ width: axisW }}>
              {ticks.map((t) => (
                <span key={t} className="absolute top-0 -translate-x-1/2 text-[10.5px] opacity-60" style={{ left: X(t) }}>
                  {pad(new Date(t).getHours())}시
                </span>
              ))}
            </div>
          </div>
          {dotTodos.length > 0 && (
            <div className="flex" style={{ height: 18 }}>
              <span className="sticky left-0 z-[2] truncate pr-2 text-[11px] opacity-70" style={{ width: GUT, background: "var(--bg2)" }}>
                체크한 할 일
              </span>
              <div className="relative shrink-0" style={{ width: axisW }}>
                {dotTodos.map((t) => (
                  <span
                    key={t.id}
                    title={`${hm(t.doneAt ?? 0)} ${t.text}`}
                    className="absolute top-1 h-2 w-2 -translate-x-1/2 rounded-full"
                    style={{ left: X(t.doneAt ?? from), background: "var(--amber)" }}
                  />
                ))}
              </div>
            </div>
          )}
          <div className="relative">
            {/* 눈금 세로선과 지금 선 (막대 뒤) */}
            <div aria-hidden className="pointer-events-none absolute bottom-0 top-0" style={{ left: GUT, width: axisW }}>
              {ticks.map((t) => (
                <span key={t} className="absolute bottom-0 top-0 border-l" style={{ left: X(t), borderColor: "var(--line)", opacity: 0.55 }} />
              ))}
              {isToday && now >= from && now <= to && <span className="absolute bottom-0 top-0 w-[2px]" style={{ left: X(now), background: "var(--block)" }} />}
            </div>

            {teams.map((team) => {
              const open = fold.open(team.teamId, teams.length <= 3 || team.live);
              return (
                <div key={team.teamId} className="pb-1">
                  {/* 팀 머리줄: 왼쪽 이름 칸(고정)에 ▸/▾ 팀 이름과 건수. 접힌 줄은 오른쪽 시간 영역에 그 팀 막대를 한 줄로 합친다 */}
                  <div className="flex" style={{ height: 36 }}>
                    <button
                      onClick={() => fold.toggle(team.teamId, open)}
                      aria-expanded={open}
                      title={`${team.teamName} · ${team.count}건 (${open ? "눌러서 접기" : "눌러서 펼치기"})`}
                      className="sticky left-0 z-[3] flex shrink-0 flex-col justify-center overflow-hidden border-0 px-0 text-left"
                      style={{ width: GUT, background: "var(--bg2)", color: "var(--text)" }}
                    >
                      <span className="block min-w-0 truncate text-[12.5px] font-semibold">
                        <span className="mr-1 opacity-60">{open ? "▾" : "▸"}</span>
                        {team.teamName}
                      </span>
                      <span className="block text-[10.5px] opacity-60">{team.count}건</span>
                    </button>
                    <div className="relative shrink-0 overflow-hidden" style={{ width: axisW }}>
                      {!open && team.bars.map((b) => bar(b, 9))}
                    </div>
                  </div>
                  {open &&
                    team.members.map((m) => {
                      const mName = nameOf(m.bars[0]?.assignee, m.who);
                      return (
                        <div key={m.who} className="flex" style={{ height: m.lanes * ROW + 4 }}>
                          <span className="sticky left-0 z-[2] flex min-w-0 items-start pr-2 pt-0.5" style={{ width: GUT, background: "var(--bg2)" }} title={`${mName} (${m.who})`}>
                            <span className="mr-1.5 mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} />
                            <span className="min-w-0 truncate">{mName}</span>
                            <span className="ml-1 shrink-0 text-[10px] opacity-45">{m.who}</span>
                          </span>
                          <div className="relative shrink-0 overflow-hidden" style={{ width: axisW }}>
                            {m.bars.map((b) => {
                              // 같은 줄에서 다음 막대까지 남은 자리 (글자를 옆 막대 위에 쓰지 않도록)
                              const next = m.bars.filter((x) => x.lane === b.lane && x.start >= b.end).sort((a, c) => a.start - c.start)[0];
                              const endPx = X(Math.min(b.end, to));
                              const room = (next ? X(Math.max(next.start, from)) : axisW) - endPx - 6;
                              return bar(b, 1 + b.lane * ROW, room);
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {!isToday && <p className="m-0 mt-1 text-[11px] opacity-55">막대를 누르면 보고 내용과 카드 열기가 나와요</p>}
    </div>
  );
}

/** 목록 보기: 시간순 한 줄씩 (시작~끝 · 걸린 시간 · 팀원 · 제목 · 결과) */
function TodayList({
  bars,
  nameOf,
  picked,
  onPick,
}: {
  bars: { done: Bar[]; running: Bar[] };
  nameOf: (id: string | null | undefined, fallback: string) => string;
  picked: string | null;
  onPick: (id: string) => void;
}) {
  const rows = [...bars.done, ...bars.running].sort((a, b) => a.start - b.start);
  if (rows.length === 0) return <p className="m-0 py-3 text-[12.5px] opacity-55">끝난 카드가 아직 없어요. 카드가 끝나면 여기 줄로 들어와요.</p>;
  return (
    <ul className="m-0 flex max-h-[360px] list-none flex-col gap-0.5 overflow-y-auto p-0 text-[12.5px]">
      {rows.map((b) => (
        <li key={b.id}>
          <button
            type="button"
            onClick={() => onPick(b.id)}
            aria-pressed={picked === b.id}
            className="flex w-full min-w-0 items-start gap-2 rounded-md border-0 bg-transparent px-1.5 py-1 text-left"
            style={{ color: "var(--text)", background: picked === b.id ? "var(--chip)" : undefined }}
          >
            <span className="flex min-w-0 flex-auto flex-col">
              {/* 첫 줄: 시각 · 걸린 시간 · 팀원 (좁은 폭에서도 줄이 깨지지 않게 한 줄에 둔다) */}
              <span className="flex min-w-0 items-center gap-2 text-[11.5px] opacity-75">
                <span className="shrink-0 tabular-nums">
                  {b.fromPrev ? "◀ " : ""}
                  {hm(b.start)} ~ {b.running ? "지금" : hm(b.end)}
                </span>
                <span className="shrink-0 opacity-70">· {b.running ? "진행 중" : durText(b.end - b.start)}</span>
                <span className="min-w-0 truncate opacity-85">· {nameOf(b.assignee, b.who)}</span>
              </span>
              {/* 둘째 줄: 제목 · 결과 */}
              <span className="min-w-0 truncate">{b.title}</span>
              <span className="min-w-0 truncate text-[11.5px] opacity-60">{b.running ? "지금 하는 중" : firstLine(b.summary) || "보고 없음"}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 막대·목록 줄을 누르면 뜨는 작은 상세: 보고 첫 줄들과 '카드 열기' */
function BarDetail({
  bars,
  id,
  nameOf,
  onOpenTeam,
  onClose,
}: {
  bars: Bar[];
  id: string | null;
  nameOf: (id: string | null | undefined, fallback: string) => string;
  onOpenTeam?: (teamId: string) => void;
  onClose: () => void;
}) {
  const b = id ? bars.find((x) => x.id === id) : undefined;
  if (!b) return null;
  const lines = (b.summary ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);
  return (
    <div className="mt-2 rounded-xl border p-3 text-[12.5px]" style={{ borderColor: "var(--line)" }}>
      <p className="m-0 font-semibold" style={{ color: "var(--text)" }}>
        {b.title}
      </p>
      <p className="m-0 mt-0.5 opacity-70">
        {nameOf(b.assignee, b.who)} · {b.teamName} · {hm(b.start)} ~ {b.running ? "지금 (진행 중)" : hm(b.end)} · {durText(b.end - b.start)}
      </p>
      {lines.length > 0 ? (
        <ul className="m-0 mt-1.5 list-none p-0 opacity-85">
          {lines.map((l, i) => (
            <li key={i} className="truncate">
              {l}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 mt-1.5 opacity-55">보고 내용이 없어요</p>
      )}
      <div className="mt-2 flex gap-2">
        {onOpenTeam && (
          <button onClick={() => onOpenTeam(b.teamId)} className="rounded-full border-0 px-3 py-0.5" style={{ background: "var(--amber)", color: "#2B2520" }}>
            카드 열기
          </button>
        )}
        <button onClick={onClose} className="rounded-full border px-3 py-0.5" style={{ borderColor: "var(--line)", background: "transparent", color: "var(--text)" }}>
          닫기
        </button>
      </div>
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

/**
 * 해야 할 일을 상태별 묶음으로: 진행 중(위, 강조) → 나를 기다려요 → 검토 대기 → 대기.
 * 묶음마다 SHOW_MAX개까지 보이고 나머지는 'N개 더 보기'로 접는다. 줄을 누르면 그 카드(팀)를 연다.
 */
function Groups({
  cards,
  asks,
  filter,
  nameOf,
  onOpenTeam,
}: {
  cards: OpenTeam[];
  asks: WaitingAsk[];
  filter: Filter;
  nameOf: (id: string | null | undefined, fallback: string) => string;
  onOpenTeam?: (teamId: string) => void;
}) {
  const [more, setMore] = useState<Record<string, boolean>>({});
  const items = cards.flatMap((g) => g.items);
  const byStage = (stage: OpenCard["stage"]): Row[] =>
    items
      .filter((c) => c.stage === stage)
      .map((c) => ({ key: c.task.id, teamId: c.teamId, title: cardTitle(c.task), who: nameOf(c.task.assignee, c.who), code: c.who }));
  const askRows: Row[] = asks.map((a) => ({ key: a.key, teamId: a.teamId, title: a.text, who: nameOf(a.agentId, "팀원"), code: "" }));
  const groups: { k: string; label: string; rows: Row[]; accent?: boolean }[] = [
    { k: "running", label: "진행 중", rows: byStage("running"), accent: true },
    { k: "waiting", label: "나를 기다려요", rows: askRows },
    { k: "review", label: "검토 대기", rows: byStage("review") },
    { k: "queued", label: "대기", rows: byStage("queued") },
  ];
  const shown = groups.filter((g) => (filter === "all" || filter === g.k) && g.rows.length > 0);
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 border-t pt-2" style={{ borderColor: "var(--line)" }}>
      {shown.map((g) => {
        const open = !!more[g.k];
        const rows = open ? g.rows : g.rows.slice(0, SHOW_MAX);
        const left = g.rows.length - rows.length;
        return (
          <div key={g.k}>
            <p className="m-0 mb-1 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: g.accent ? "var(--block)" : "var(--text)" }}>
              {g.label} <span className="font-normal opacity-60">{g.rows.length}건</span>
            </p>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12.5px]">
              {rows.map((r) => {
                const body = (
                  <>
                    <span className="min-w-0 flex-auto truncate">{r.title}</span>
                    <span className="max-w-[86px] shrink-0 truncate text-[11px] opacity-60">{r.who}</span>
                  </>
                );
                return (
                  <li key={r.key}>
                    {onOpenTeam ? (
                      <button
                        onClick={() => onOpenTeam(r.teamId)}
                        title={`${r.title} · ${r.who}${r.code ? ` (${r.code})` : ""} · 카드 열기`}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-1.5 py-1 text-left hover:opacity-100"
                        style={{ color: "var(--text)", opacity: g.accent ? 1 : 0.9 }}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 px-1.5 py-1" title={r.title}>
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {g.rows.length > SHOW_MAX && (
              <button onClick={() => setMore((m) => ({ ...m, [g.k]: !open }))} aria-expanded={open} className="border-0 bg-transparent px-1.5 pt-0.5 text-[12px] opacity-70 hover:opacity-100" style={{ color: "var(--text)" }}>
                {open ? "접기" : `${left}개 더 보기`}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
