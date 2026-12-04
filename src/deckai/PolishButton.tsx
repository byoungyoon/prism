// 이 장 다듬어 줘: 도구줄 버튼과 작은 시트. 고른 장과 할 일을 골라 발표 자료 AI에게 보낸다.
import { useEffect, useState } from "react";
import { POLISH_TASKS, polishNote, slideRanges, type PolishTask } from "./polish";

/** 도구줄 버튼: 누르면 지금 보는 장으로 시트를 연다 */
export function PolishButton({ onClick, className }: { onClick(): void; className: string }) {
  return (
    <button type="button" title="고른 장을 AI가 정렬·여백·글 줄이기·색 맞추기로 다듬어요" onClick={onClick} className={className}>
      이 장 다듬어 줘
    </button>
  );
}

/** 작은 시트: 고른 장 표시, 할 일 체크, 다듬기 버튼. 보낸 뒤 닫는다 */
export function PolishSheet({ slides, onSend, onClose }: { slides: number[]; onSend(text: string): Promise<void>; onClose(): void }) {
  const [tasks, setTasks] = useState<PolishTask[]>(POLISH_TASKS.map((t) => t.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const where = slideRanges(slides);
  const text = polishNote(slides, tasks);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const toggle = (id: PolishTask) => setTasks((ts) => (ts.includes(id) ? ts.filter((t) => t !== id) : [...ts, id]));

  const send = async () => {
    if (!text || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSend(text);
      onClose();
    } catch (e) {
      setError(`보내지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="이 장 다듬어 줘"
      className="fixed top-24 left-1/2 z-50 flex w-72 -translate-x-1/2 flex-col gap-3 rounded-xl p-4 text-[12.5px]"
      style={{ background: "var(--bg1)", backdropFilter: "blur(16px)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
    >
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">이 장 다듬어 줘</h3>
        <button type="button" aria-label="닫기" onClick={onClose} disabled={busy} className="rounded-md px-1.5 hover:bg-[var(--chip)] disabled:opacity-35">
          ✕
        </button>
      </div>
      <p className="text-[var(--done)]">{where ? `고른 장: ${where}` : "고른 장이 없어요"}</p>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[11.5px] text-[var(--done)]">할 일</legend>
        {POLISH_TASKS.map((t) => (
          <label key={t.id} className="flex items-start gap-2">
            <input type="checkbox" checked={tasks.includes(t.id)} onChange={() => toggle(t.id)} disabled={busy} className="mt-0.5" style={{ accentColor: "var(--amber)" }} />
            <span>
              <span className="font-semibold">{t.label}</span>
              <span className="block text-[11.5px] text-[var(--done)]">{t.note}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <p className="text-[11.5px] text-[var(--done)]">다듬은 뒤에도 ⌘Z나 이전 버전으로 되돌릴 수 있어요.</p>
      {error && <p className="text-[11.5px] text-[var(--block-ink)]">{error}</p>}

      <button
        type="button"
        onClick={() => void send()}
        disabled={!text || busy}
        className="rounded-lg px-3 py-1.5 font-semibold disabled:opacity-35"
        style={{ background: "var(--amber)", color: "#2B2520" }}
      >
        {busy ? "보내는 중…" : "다듬기"}
      </button>
    </div>
  );
}
