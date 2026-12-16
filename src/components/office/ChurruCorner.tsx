import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useApp } from "../../store";

const REWARD_MS = 2600;
const REWARD_WORD = { attend: "출석", card: "작업 완료", pet: "고양이", gift: "선물" } as const;

/**
 * 사무실 칸 안 한쪽 모서리의 츄르 잔액 버튼. 누르면 상점이 열리고, 보상 알림('+N 출석' 등)은 그 옆에 뜬다.
 * 방 바닥의 쓰다듬기·들어 올리기 동작과 겹치지 않게 이 칸의 포인터 이벤트는 방으로 퍼지지 않는다.
 */
export function ChurruCorner() {
  const churu = useApp((s) => s.churu);
  return (
    <div className="of-churu" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => useApp.getState().openShop(true)}
        aria-label={`츄르 상점 (잔액 ${churu}개)`}
        title="츄르로 고양이 털색과 휴게실 물건을 사요"
        className="of-churu-btn flex min-h-9 items-center gap-1.5 rounded-full px-3 max-[480px]:px-2 text-[12.5px] font-medium"
        style={{ border: "1px solid var(--line)", background: "var(--bg1)" }}
      >
        <span aria-hidden="true">🐟</span>
        <span className="font-mono">{churu.toLocaleString("ko-KR")}</span>
        <span className="max-[820px]:hidden">츄르</span>
      </button>
      <RewardFlash />
    </div>
  );
}

/** 츄르를 받으면 잔액 옆에 '+N 출석'이 잠깐 뜬다 (여러 개면 하나씩) */
function RewardFlash() {
  const note = useApp((s) => s.rewardNotes[0]);
  const id = note?.id;
  useEffect(() => {
    if (id === undefined) return;
    const t = window.setTimeout(() => useApp.getState().dropReward(id), REWARD_MS);
    return () => window.clearTimeout(t);
  }, [id]);
  const week = note?.kind === "attend" && note.streak % 7 === 0;
  return (
    <span role="status" className="pointer-events-none absolute top-1/2 right-[calc(100%+6px)] z-40 -translate-y-1/2 max-[820px]:top-[calc(100%+6px)] max-[820px]:right-0 max-[820px]:translate-y-0">
      <AnimatePresence mode="wait">
        {note && (
          <motion.span
            key={note.id}
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="block rounded-full px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap"
            style={{ background: "var(--amber)", color: "#2B2520", boxShadow: "var(--shadow)" }}
          >
            +{note.amount} {note.gift?.label ?? REWARD_WORD[note.kind]}
            {week ? ` · ${note.streak}일 연속 보너스` : note.kind === "attend" && note.streak > 1 ? ` · ${note.streak}일 연속` : ""}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}
