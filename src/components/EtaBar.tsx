// 진행 중인 카드 한 줄: 얇은 막대 + "60% · 약 5분 남음". 팀원이 알린 퍼센트가 없으면 지난 카드들로 짐작한 값.
import { useEffect, useState } from "react";
import type { Task } from "../lib/api";
import { eta } from "../lib/featureBoard";

/** 남은 시간 글자가 흘러가도록 가끔 다시 그린다 */
function useMinuteTick(ms = 20_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function EtaBar({ task, all, className = "" }: { task: Task; all: Task[]; className?: string }) {
  const now = useMinuteTick();
  const e = eta(task, all, now);
  if (!e) return null;
  const words = [e.label, e.left].filter(Boolean).join(" · ");
  const reported = task.progress?.percent ?? null;
  const why = !e.guess
    ? "팀원이 알려 준 진행 상황이에요"
    : reported == null
      ? "팀원이 아직 진행 상황을 알리지 않아 지난 작업들이 걸린 시간으로 짐작했어요"
      : `팀원이 마지막으로 알린 건 ${reported}%예요. 그 뒤로 시간이 지나 짐작해서 보여 드려요`;
  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`} title={[e.note, why].filter(Boolean).join(" — ")}>
      <span
        role="progressbar"
        aria-label={`${task.id} 진행`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={e.percent ?? undefined}
        aria-valuetext={words}
        className="relative h-1 min-w-[40px] flex-auto overflow-hidden rounded-full"
        style={{ background: "var(--chip)" }}
      >
        {e.percent != null && (
          <span
            className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
            style={{
              width: `${Math.max(3, e.percent)}%`,
              background: "var(--amber)",
              opacity: e.guess ? 0.55 : 1,
            }}
          />
        )}
      </span>
      <span className="shrink-0 text-[11px] text-ink-2 tabular-nums">{words}</span>
    </div>
  );
}

/** 팀원이 알린 지금 하는 일 한마디 (없으면 아무것도) */
export function EtaNote({ task }: { task: Task }) {
  const note = task.stage === "running" ? task.progress?.note : null;
  return note ? <span className="truncate text-[11px] text-ink-2">{note}</span> : null;
}
