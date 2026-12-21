// '오늘' 탭(사무실 탭 옆)의 대시보드. 위: 날짜 한 줄(◀ ▶ · 달력 팝오버) + 요약 알약(누르면 아래가 걸러진다).
// 아래 왼편 '오늘 한 일'은 하루 일지: 맨 위 '지금 하는 중', 그 아래 끝난 일을 시간대별(최신이 위)로 묶는다.
// 한 줄 = 카드 한 장 (끝난 시각 · 걸린 시간 · 팀 꼬리표 · 팀원 · 제목 · 결과 배지 · 보고 첫 줄). 누르면 보고 전문과 '카드 열기'.
// 오른편 '오늘 해야 할 일'은 상태별 묶음(진행 중 → 나를 기다려요 → 검토 대기 → 대기)과 직접 적는 할 일.
// 폭이 1100px 이상이면 옆 배치, 좁거나 휴대폰 폭이면 위아래로 놓인다.
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../../store";
import type { Agent } from "../../lib/api";
import { catName } from "../critters/pixel/coats";
import {
  addTodo,
  barsOn,
  cardTitle,
  dayKey,
  doneDays,
  doneTodos,
  firstLine,
  journalOn,
  openByTeam,
  parseTodos,
  removeTodo,
  toggleTodo,
  TODO_KEY,
  waitingByTeam,
  type Journal,
  type JournalItem,
  type JournalStatus,
  type OpenCard,
  type OpenTeam,
  type TodoMap,
  type WaitingAsk,
} from "./todayData";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const SHOW_MAX = 5; // 해야 할 일 묶음마다 먼저 보이는 줄 수
const pad = (n: number) => String(n).padStart(2, "0");

type Filter = "all" | "done" | "running" | "review" | "todo";

/** 1분마다 새로 그린다 (지금 선·진행 중 시간이 늘어난다) */
function useNow() {
  const [now, set] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** 요소의 가로 너비 (창을 줄이면 배치가 다시 정해진다) */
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

/** 결과 배지 (진행 중은 배지가 없다) */
const BADGE: Record<Exclude<JournalStatus, "running">, { label: string; bg: string; fg: string; border: string }> = {
  applied: { label: "적용함", bg: "var(--amber)", fg: "#2B2520", border: "var(--amber)" },
  done: { label: "끝남", bg: "transparent", fg: "var(--text)", border: "var(--line)" },
  failed: { label: "안 됨", bg: "transparent", fg: "#B42318", border: "#B42318" },
};

type Row = { key: string; teamId: string; title: string; who: string; code: string };
type Names = (id: string | null | undefined, fallback: string) => string;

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
  // 패널이 1100px 이상이면 해야 할 일을 옆에(340px 고정), 좁으면 일지 아래로 내려 일지가 폭을 다 쓰게 한다
  const wide = !compact && rootW >= 1100;
  const [filter, setFilter] = useState<Filter>("all");
  const [detail, setDetail] = useState<string | null>(null);
  const isToday = day === today;
  const bars = useMemo(() => barsOn(teams, day, now), [teams, day, now]);
  const journal = useMemo(() => journalOn(teams, day, now), [teams, day, now]);
  const dots = useMemo(() => doneDays(teams), [teams]);
  const cards = useMemo(() => (isToday ? openByTeam(teams) : []), [teams, isToday]);
  const asks = useMemo(() => (isToday ? waitingByTeam(teams) : []), [teams, isToday]);
  const mine = todos[day] ?? [];

  // 팀원 id → 고양이 이름·역할 (일지와 오른쪽 목록에 쓴다)
  const agentOf = useMemo(() => {
    const m = new Map<string, Agent>();
    for (const t of teams) for (const a of t.agents ?? []) m.set(a.id, a);
    return m;
  }, [teams]);
  const nameOf: Names = (id, fallback) => {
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

      {/* 아래: 오늘 한 일(일지) | 오늘 해야 할 일 (좁은 화면에서는 위아래) */}
      <div className={`grid min-h-0 gap-4 ${wide ? "grid-cols-[minmax(0,1fr)_340px]" : "grid-cols-1"}`}>
        <section aria-label="오늘 한 일" className="flex min-w-0 flex-col">
          <h3 className="m-0 mb-0.5 text-[13px] font-semibold" style={{ color: "var(--text)" }}>
            오늘 한 일 <span className="font-normal opacity-60">{journal.finished}건</span>
          </h3>
          <p className="m-0 mb-2 text-[12px] opacity-70">{journal.headline}</p>
          <JournalList journal={journal} isToday={isToday} now={now} nameOf={nameOf} picked={detail} onPick={(id) => setDetail((d) => (d === id ? null : id))} onOpenTeam={onOpenTeam} />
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
 * 하루 일지. 맨 위 '지금 하는 중'(먼저 시작한 순), 그 아래 끝난 일을 시간대별 소제목(최신이 위)으로 묶는다.
 * 줄을 누르면 그 줄 아래에 보고 전문과 '카드 열기'가 펼쳐진다. 긴 일지는 이 칸 안에서 스크롤한다.
 */
function JournalList({
  journal,
  isToday,
  now,
  nameOf,
  picked,
  onPick,
  onOpenTeam,
}: {
  journal: Journal;
  isToday: boolean;
  now: number;
  nameOf: Names;
  picked: string | null;
  onPick: (id: string) => void;
  onOpenTeam?: (teamId: string) => void;
}) {
  if (journal.running.length === 0 && journal.hours.length === 0) {
    return <p className="m-0 py-3 text-[12.5px] opacity-55">{isToday ? "아직 끝난 일이 없어요. 카드가 끝나면 시간순으로 여기 들어와요." : "이날 기록된 일이 없어요."}</p>;
  }
  const rowProps = { now, nameOf, picked, onPick, onOpenTeam };
  return (
    <div className="flex max-h-[460px] min-w-0 flex-col gap-2 overflow-y-auto pr-1">
      {journal.running.length > 0 && (
        <div>
          <p className="m-0 mb-0.5 text-[12px] font-semibold" style={{ color: "var(--block)" }}>
            지금 하는 중 <span className="font-normal opacity-60">{journal.running.length}건</span>
          </p>
          <ul className="m-0 flex list-none flex-col p-0">
            {journal.running.map((it) => (
              <JournalRow key={it.id} item={it} {...rowProps} />
            ))}
          </ul>
        </div>
      )}
      {journal.hours.map((h) => (
        <div key={h.hour}>
          <p className="m-0 mb-0.5 border-t pt-1.5 text-[12px] font-semibold" style={{ borderColor: "var(--line)", color: "var(--text)" }}>
            {h.label} <span className="font-normal opacity-60">{h.items.length}건</span>
          </p>
          <ul className="m-0 flex list-none flex-col p-0">
            {h.items.map((it) => (
              <JournalRow key={it.id} item={it} {...rowProps} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** 일지 한 줄: 시각 · 걸린 시간 · 팀 꼬리표 · 팀원(작게) · 제목 · 배지, 그 아래 보고 첫 줄(회색, 한 줄) */
function JournalRow({
  item,
  now,
  nameOf,
  picked,
  onPick,
  onOpenTeam,
}: {
  item: JournalItem;
  now: number;
  nameOf: Names;
  picked: string | null;
  onPick: (id: string) => void;
  onOpenTeam?: (teamId: string) => void;
}) {
  const running = item.status === "running";
  const open = picked === item.id;
  const badge = item.status === "running" ? null : BADGE[item.status];
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(item.id)}
        aria-expanded={open}
        aria-label={`${item.title} · ${item.teamName}`}
        className="flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md border-0 bg-transparent px-1.5 py-1 text-left"
        style={{ color: "var(--text)", background: open ? "var(--chip)" : undefined }}
      >
        <span className="flex w-full min-w-0 items-center gap-2 text-[11.5px]">
          <span className="shrink-0 tabular-nums opacity-80">{running ? `${hm(item.since)} 시작` : hm(item.end ?? now)}</span>
          <span className="shrink-0 tabular-nums" style={{ color: running ? "var(--block)" : undefined, fontWeight: running ? 600 : undefined, opacity: running ? 1 : 0.7 }}>
            {running ? `${durText(now - item.since)}째` : durText((item.end ?? now) - item.since)}
          </span>
          <span className="min-w-0 max-w-[120px] shrink truncate rounded-full border px-1.5 leading-[16px]" style={{ borderColor: "var(--line)" }} title={item.teamName}>
            {item.teamName}
          </span>
          <span className="min-w-0 shrink truncate text-[10.5px] opacity-50">{nameOf(item.assignee, item.who)}</span>
          {badge && (
            <span className="ml-auto shrink-0 rounded-full border px-1.5 text-[10.5px] leading-[16px]" style={{ background: badge.bg, color: badge.fg, borderColor: badge.border }}>
              {badge.label}
            </span>
          )}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate font-medium">{item.title}</span>
          {item.followUp && <span className="shrink-0 text-[10.5px] opacity-55">이어서</span>}
        </span>
        {!running && <span className="min-w-0 truncate text-[11.5px] opacity-55">{firstLine(item.summary) || "보고 없음"}</span>}
      </button>
      {open && <JournalDetail item={item} onOpenTeam={onOpenTeam} />}
    </li>
  );
}

/** 일지 줄을 누르면 펼쳐지는 보고 전문과 '카드 열기' */
function JournalDetail({ item, onOpenTeam }: { item: JournalItem; onOpenTeam?: (teamId: string) => void }) {
  const text = (item.summary ?? "").trim();
  return (
    <div className="mx-1.5 mb-1 mt-0.5 rounded-lg border p-2.5 text-[12.5px]" style={{ borderColor: "var(--line)" }}>
      <p className="m-0 text-[11.5px] opacity-65">
        {item.teamName} · {hm(item.since)} ~ {item.end == null ? "지금 (진행 중)" : hm(item.end)}
      </p>
      <p className="m-0 mt-1.5 max-h-[220px] overflow-y-auto whitespace-pre-wrap break-words opacity-90">
        {text || (item.end == null ? "아직 보고가 없어요" : "보고 내용이 없어요")}
      </p>
      {onOpenTeam && (
        <div className="mt-2 flex gap-2">
          <button onClick={() => onOpenTeam(item.teamId)} className="rounded-full border-0 px-3 py-0.5" style={{ background: "var(--amber)", color: "#2B2520" }}>
            카드 열기
          </button>
        </div>
      )}
    </div>
  );
}

/** 그날 체크한 할 일 목록 */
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
  nameOf: Names;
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
