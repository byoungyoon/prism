// 팀 탭의 날짜 칸반: 맨 왼쪽 '지금', 그 오른쪽으로 끝난 날짜 칸(최신이 왼쪽). 한 일을 돌아보는 화면이라
// 여기서는 아무것도 결정하지 않는다. 카드를 누르면 옆에 그 기능이 흘러온 흐름도가 뜬다.
import { useEffect, useState, type ReactNode } from "react";
import type { Agent, Task } from "../lib/api";
import { EtaBar, EtaNote } from "./EtaBar";
import { columns, featureLine, leading, since, stateOf, steps, type Feature, type State } from "../lib/featureBoard";

const CHIPS = 4;
const chip = "shrink-0 rounded px-1.5 text-[10.5px] font-medium";

function StateWord({ state }: { state: State }) {
  return (
    <span className="shrink-0 text-[11px] font-semibold" style={{ color: state.problem ? "var(--block-ink)" : "var(--text2)" }}>
      {state.word}
    </span>
  );
}

/** '지금' 칸 카드는 제목과 상태만, 끝난 카드는 한 일 한 줄 */
function FeatureCard({ f, agents, all, anchor, picked, onPick }: { f: Feature; agents: Agent[]; all: Task[]; anchor: string; picked: boolean; onPick: () => void }) {
  const from = since(f);
  const lead = f.now ? leading(f, agents) : undefined;
  return (
    <li className="flex shrink-0 flex-col rounded-lg px-2 py-1.5" style={{ background: "var(--glass2)", boxShadow: picked ? "0 0 0 2px var(--amber)" : "var(--shadow-sm)" }}>
      <button type="button" data-critter-anchor={anchor} aria-expanded={picked} onClick={onPick} className="flex w-full min-w-0 cursor-pointer flex-col gap-1 border-0 bg-transparent p-0 text-left">
        <span className="line-clamp-2 text-[12.5px] leading-snug font-semibold">{f.now ? f.title : featureLine(f)}</span>
        {lead ? (
          <>
            <span className="flex min-w-0 items-baseline gap-1.5">
              <StateWord state={stateOf(lead, agents)} />
              <EtaNote task={lead} />
            </span>
            {lead.stage === "running" && <EtaBar task={lead} all={all} />}
          </>
        ) : (
          <span className="flex flex-wrap items-center gap-1">
            {f.cards.slice(0, CHIPS).map((t) => (
              <span key={t.id} className={`${chip} font-mono`} style={{ background: "var(--chip)" }}>
                {t.id}
              </span>
            ))}
            {f.cards.length > CHIPS && <span className="text-[11px] text-ink-2">+{f.cards.length - CHIPS}</span>}
            {from && (
              <span className={`${chip} text-ink-2`} style={{ border: "1px solid var(--line)" }}>
                {from}
              </span>
            )}
          </span>
        )}
      </button>
    </li>
  );
}

const dayOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

/** 위에서 아래로: 점과 화살표로 이은 단계마다 날짜와 한 줄. 안 끝난 단계는 빈 점 */
function Flow({ f, agents }: { f: Feature; agents: Agent[] }) {
  const list = steps(f, agents);
  return (
    <ol aria-label="흐름도" className="m-0 flex list-none flex-col p-0">
      {list.map((s, i) => (
        <li key={s.id} className="flex gap-2.5">
          <span aria-hidden="true" className="flex w-3 shrink-0 flex-col items-center">
            <span
              className="mt-[3px] size-3 shrink-0 rounded-full"
              style={s.state ? { border: `2px solid ${s.state.problem ? "var(--block)" : "var(--text2)"}` } : { background: "var(--amber)" }}
            />
            {i < list.length - 1 && (
              <>
                <span className="mt-0.5 w-0.5 flex-auto" style={{ background: "var(--line)" }} />
                <svg width="10" height="7" viewBox="0 0 10 7" className="mb-0.5 shrink-0 text-ink-2">
                  <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </>
            )}
          </span>
          <div className="flex min-w-0 flex-auto flex-col gap-0.5 pb-4">
            <span className="flex items-center gap-1.5">
              <span className="text-[11.5px] text-ink-2">{dayOf(s.at)}</span>
              {s.state && <StateWord state={s.state} />}
            </span>
            <span className="text-[13px] leading-snug break-words select-text">{s.text}</span>
          </div>
        </li>
      ))}
    </ol>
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

export function FeatureBoard({ pid, list, agents }: { pid: string; list: Feature[]; agents: Agent[] }) {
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
      agents={agents}
      all={all}
      anchor={f.cards.map((t) => `task:${pid}:${t.id} report:${pid}:${t.id}`).join(" ")}
      picked={picked === f.key}
      onPick={() => setPicked(picked === f.key ? null : f.key)}
    />
  );
  const current = list.filter((f) => f.now);
  const all = list.flatMap((f) => f.cards);

  return (
    <div className="relative flex min-h-[260px] min-w-0 flex-auto">
      <div className="flex min-w-0 flex-auto snap-x snap-proximity gap-2 overflow-x-auto pb-1">
        <ColumnBox label="지금" count={current.length}>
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
          <div key={shown.key} className="min-h-0 flex-auto overflow-y-auto px-3.5 pt-3">
            <Flow f={shown} agents={agents} />
          </div>
        </aside>
      )}
    </div>
  );
}
