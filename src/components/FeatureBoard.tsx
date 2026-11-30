// 팀 탭의 날짜 칸반: 맨 왼쪽 '지금', 그 오른쪽으로 끝난 날짜 칸(최신이 왼쪽). 칸에는 기능 카드가 놓이고,
// 카드를 누르면 옆에 자세한 내용이 뜬다. 카드 모양은 작업 보드의 보고 카드와 같다.
import { useEffect, useState, type ReactNode } from "react";
import { columns, since, type Feature } from "../lib/featureBoard";
import { CheckBadge, brief } from "./MergeActions";

const CHIPS = 4;
const chip = "shrink-0 rounded px-1.5 text-[10.5px] font-medium";

/** 기능의 한 줄 요약: 가장 최근에 남긴 보고의 첫 줄 */
const lineOf = (f: Feature) => {
  const told = [...f.cards].sort((a, b) => b.updatedAt - a.updatedAt).find((t) => t.summary);
  return brief(told?.summary).split("\n")[0];
};
/** 검사를 돌린 카드 중 가장 최근 결과 */
const checkOf = (f: Feature) => [...f.cards].sort((a, b) => b.updatedAt - a.updatedAt).find((t) => t.check)?.check;

function FeatureCard({ f, anchor, picked, onPick, state, footer }: { f: Feature; anchor: string; picked: boolean; onPick: () => void; state?: ReactNode; footer?: ReactNode }) {
  const line = lineOf(f);
  const check = checkOf(f);
  const from = since(f);
  return (
    <li className="flex shrink-0 flex-col gap-1 rounded-lg px-2 py-1.5" style={{ background: "var(--glass2)", boxShadow: picked ? "0 0 0 2px var(--amber)" : "var(--shadow-sm)" }}>
      <button type="button" data-critter-anchor={anchor} aria-expanded={picked} onClick={onPick} className="flex w-full min-w-0 cursor-pointer flex-col gap-1 border-0 bg-transparent p-0 text-left">
        <span className="line-clamp-2 text-[12.5px] leading-snug font-semibold">{f.title}</span>
        {line && <span className="w-full truncate text-[12px] text-ink-2">{line}</span>}
        <span className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-ink-2">작업 {f.cards.length}개</span>
          {f.cards.slice(0, CHIPS).map((t) => (
            <span key={t.id} className={`${chip} font-mono`} style={{ background: "var(--chip)" }}>
              {t.id}
            </span>
          ))}
          {f.cards.length > CHIPS && <span className="text-[11px] text-ink-2">+{f.cards.length - CHIPS}</span>}
          {state}
          {check && <CheckBadge check={check} />}
          {from && (
            <span className={`${chip} text-ink-2`} style={{ border: "1px solid var(--line)" }}>
              {from}
            </span>
          )}
        </span>
      </button>
      {footer}
    </li>
  );
}

function ColumnBox({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={`${label} 칸`} className="glass flex min-h-0 w-[250px] shrink-0 snap-start flex-col rounded-2xl max-[500px]:w-[82%]">
      <h3 className="m-0 flex items-baseline gap-1.5 px-3 pt-2.5 pb-1.5 text-[13px] font-semibold">
        {label}
        <span className="text-[11.5px] font-normal text-ink-2">{count}건</span>
      </h3>
      <ul className="m-0 flex min-h-0 flex-auto list-none flex-col gap-1.5 overflow-y-auto px-2 pt-0.5 pb-2">{children}</ul>
    </section>
  );
}

export function FeatureBoard({
  pid,
  list,
  nowTools,
  stateOf,
  footerOf,
  detail,
}: {
  pid: string;
  list: Feature[];
  /** '지금' 칸 맨 위에 둘 것 (여러 장 적용하기) */
  nowTools?: ReactNode;
  /** '지금' 칸 카드의 상태 표시 */
  stateOf: (f: Feature) => ReactNode;
  /** '지금' 칸 카드 아래의 적용 결정 영역 */
  footerOf: (f: Feature) => ReactNode;
  detail: (f: Feature) => ReactNode;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const shown = list.find((f) => f.key === picked);
  useEffect(() => {
    if (!picked) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.isComposing && setPicked(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [picked]);

  const card = (f: Feature) => (
    <FeatureCard
      key={f.key}
      f={f}
      anchor={f.cards.map((t) => `task:${pid}:${t.id} report:${pid}:${t.id}`).join(" ")}
      picked={picked === f.key}
      onPick={() => setPicked(picked === f.key ? null : f.key)}
      state={f.now ? stateOf(f) : undefined}
      footer={f.now ? footerOf(f) : undefined}
    />
  );
  const current = list.filter((f) => f.now);

  return (
    <div className="relative flex min-h-[260px] min-w-0 flex-auto">
      <div className="flex min-w-0 flex-auto snap-x snap-proximity gap-2 overflow-x-auto pb-1">
        <ColumnBox label="지금" count={current.length}>
          {nowTools && <li className="shrink-0">{nowTools}</li>}
          {current.map(card)}
          {!current.length && <li className="px-1 py-2 text-[12px] text-ink-2">지금 하는 일이 없어요</li>}
        </ColumnBox>
        {columns(list.filter((f) => !f.now)).map((day) => (
          <ColumnBox key={day.key} label={day.label} count={day.features.length}>
            {day.features.map(card)}
          </ColumnBox>
        ))}
      </div>
      {shown && (
        <aside
          aria-label={`${shown.title} 자세한 내용`}
          className="absolute inset-y-0 right-0 z-20 flex w-full max-w-[460px] flex-col overflow-hidden rounded-2xl"
          style={{ background: "var(--bg2)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)" }}
        >
          <div className="flex shrink-0 items-start gap-2 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--line)" }}>
            <h3 className="m-0 min-w-0 flex-auto text-[14px] leading-snug font-semibold">{shown.title}</h3>
            <button autoFocus onClick={() => setPicked(null)} aria-label="자세한 내용 닫기" className="size-7 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0 text-ink-2 hover:bg-[var(--chip)]">
              ✕
            </button>
          </div>
          <div key={shown.key} className="flex min-h-0 flex-auto flex-col gap-2 overflow-y-auto p-2.5">
            {detail(shown)}
          </div>
        </aside>
      )}
    </div>
  );
}
