// 디자인 맞추기 패널: 도구줄 버튼을 누르면 이미 맞춘 결과 한 줄과 되돌리기를 보여 준다.
// '자세히'를 열면 예전 검사 화면(맞출 글꼴·글자색 고르기, AI에게 고르기, 다른 곳 목록, 하나씩 맞추기)이 그대로 나온다.
import { useMemo, useState } from "react";
import type { Deck } from "../engines/pptx/model";
import { useApp } from "../store";
import { api } from "../lib/api";
import { checkConsistency, fixAll, fixIssue, type Issue } from "./consistency";

export interface ConsistencyPanelProps {
  deck: Deck;
  /** the slide shown now (0-based) */
  cur: number;
  /** called after every change so the editor redraws (and the undo button updates) */
  onChange(): void;
  /** jump to a slide (0-based) */
  onPick(slide: number): void;
  onClose(): void;
  /** 버튼 한 번으로 맞춘 결과 (없으면 처음부터 자세히를 연다) */
  auto?: { summary: string; count: number; left: number; version: number };
  /** 방금 맞춘 것을 되돌린다 */
  onUndo?(): void;
}

const BTN = "rounded-md px-2 py-1 text-[12px] font-medium hover:bg-[var(--chip)] disabled:opacity-35";

export function ConsistencyPanel({ deck, cur, onChange, onPick, onClose, auto, onUndo }: ConsistencyPanelProps) {
  const projectId = useApp((s) => s.projectId);
  const [more, setMore] = useState(!auto);
  const [undone, setUndone] = useState(false);
  // 되돌리기는 맞춘 바로 다음에만 (그 뒤 다른 것을 고치면 숨긴다)
  const canUndo = !!auto && auto.count > 0 && !undone && deck.version === auto.version && deck.canUndo;
  // the chosen 기준 (null: the most used one)
  const [font, setFont] = useState<string | undefined>(undefined);
  const [color, setColor] = useState<string | undefined>(undefined);
  const [askedAi, setAskedAi] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // bumps after each change so the list is checked again
  const [tick, setTick] = useState(0);

  const result = useMemo(
    () => checkConsistency(deck.slides(), { font, color }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deck, deck.version, font, color, tick],
  );

  const bySlide = useMemo(() => {
    const map = new Map<number, Issue[]>();
    for (const issue of result.issues) map.set(issue.slide, [...(map.get(issue.slide) ?? []), issue]);
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [result]);

  const refresh = () => {
    setTick((t) => t + 1);
    onChange();
  };
  const fixOne = (issue: Issue) => {
    try {
      fixIssue(deck, issue);
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const fixEvery = () => {
    try {
      fixAll(deck, result.issues);
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const askAi = () => {
    if (!projectId) return;
    setAskedAi(true);
    api.sendToDeck(projectId, "[디자인 기준 골라 줘]").catch((e) => {
      setAskedAi(false);
      setErr(String(e));
    });
  };

  const ref = result.reference;
  const sizeText = (role: "제목" | "본문") => (ref.size[role] != null ? `${ref.size[role]}pt` : "—");

  return (
    <div
      role="dialog"
      aria-label="디자인 맞추기"
      className="absolute top-12 right-3 z-30 flex max-h-[70%] w-[340px] flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg2)] text-[12px] text-[var(--text)] shadow-lg"
    >
      <div className="flex items-center gap-1 border-b border-[var(--line)] px-3 py-2">
        <strong className="text-[13px]">디자인 맞추기</strong>
        <button type="button" aria-label="닫기" onClick={onClose} className={`${BTN} ml-auto`}>
          ✕
        </button>
      </div>

      {auto && (
        <div className="flex flex-col gap-1.5 border-b border-[var(--line)] px-3 py-2.5" aria-live="polite">
          <p className="text-[13px] font-semibold">{undone ? "되돌렸어요. 맞추기 전으로 돌아갔어요" : auto.summary}</p>
          {!undone && auto.left > 0 && <p className="text-[11px] text-[var(--done)]">자리가 다른 글 상자 {auto.left}개는 그대로 뒀어요. '자세히'에서 맞출 수 있어요.</p>}
          <div className="flex items-center gap-1">
            {canUndo && onUndo && (
              <button
                type="button"
                onClick={() => {
                  onUndo();
                  setUndone(true);
                  setTick((t) => t + 1);
                }}
                className={BTN}
                style={{ border: "1px solid var(--line)" }}
              >
                되돌리기
              </button>
            )}
            <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className={`${BTN} ml-auto text-[var(--done)]`}>
              {more ? "자세히 닫기 ▴" : "자세히 ▾"}
            </button>
          </div>
        </div>
      )}

      {more && details()}
    </div>
  );

  function details() {
    return (
      <>
        <div className="flex items-center gap-1 border-b border-[var(--line)] px-3 py-1.5 text-[11px] text-[var(--done)]">
          글 {result.checked}개 중 {result.issues.length}곳이 다른 장과 달라요
        </div>
        <div className="grid grid-cols-2 gap-2 border-b border-[var(--line)] px-3 py-2">
          <label className="flex flex-col gap-0.5">
            <span className="text-[11px] text-[var(--done)]">맞출 글꼴</span>
            <select
              value={ref.font ?? ""}
              onChange={(e) => setFont(e.target.value)}
              className="rounded-md border border-[var(--line)] bg-transparent px-1 py-0.5"
            >
              {result.fonts.map((f) => (
                <option key={f} value={f}>
                  {f || "기본 글꼴"}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[11px] text-[var(--done)]">맞출 글자색</span>
            <select
              value={ref.color ?? ""}
              onChange={(e) => setColor(e.target.value)}
              className="rounded-md border border-[var(--line)] bg-transparent px-1 py-0.5"
            >
              {result.colors.map((c) => (
                <option key={c} value={c}>
                  {c ? `#${c}` : "기본 글자색"}
                </option>
              ))}
            </select>
          </label>
          <div className="col-span-2 text-[11px] text-[var(--done)]">
            맞출 글자 크기: 제목 {sizeText("제목")} · 본문 {sizeText("본문")}
          </div>
          <button
            type="button"
            onClick={askAi}
            disabled={!projectId || askedAi}
            title="어떤 글꼴·색으로 맞출지 AI가 골라 줘요"
            className="col-span-2 rounded-md border border-[var(--line)] px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35"
          >
            {askedAi ? "AI에게 골라 달라고 했어요" : "AI에게 골라 달라고 하기"}
          </button>
        </div>

        <div className="flex items-center gap-1 border-b border-[var(--line)] px-3 py-1.5">
          <button type="button" onClick={fixEvery} disabled={!result.issues.length} className={BTN} style={{ background: "var(--navy)", color: "var(--me-fg)" }}>
            모두 맞추기
          </button>
          <span className="text-[11px] text-[var(--done)]">되돌리려면 ⌘Z 한 번</span>
        </div>

        {err && <div className="border-b border-[var(--line)] px-3 py-1.5 text-[11px] text-[var(--amber)]">{err}</div>}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {!result.issues.length && <p className="px-1 py-4 text-center text-[var(--done)]">모든 장의 디자인이 같아요</p>}
          {bySlide.map(([slide, list]) => (
            <section key={slide} className="mb-1">
              <button
                type="button"
                onClick={() => onPick(slide)}
                aria-current={slide === cur ? "true" : undefined}
                className={`w-full rounded-md px-2 py-1 text-left font-semibold hover:bg-[var(--chip)] ${slide === cur ? "bg-[var(--chip)]" : ""}`}
              >
                {slide + 1}장 <span className="font-normal text-[var(--done)]">({list.length}곳)</span>
              </button>
              <ul>
                {list.map((issue) => (
                  <li key={issue.id} className="flex items-center gap-1 px-1 py-0.5">
                    <button type="button" onClick={() => onPick(issue.slide)} className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-left hover:bg-[var(--chip)]">
                      <span className="block truncate">
                        {issue.slideNo}장 {issue.role} {issue.dimLabel}: {issue.current} → {issue.reference}
                      </span>
                      <span className="block truncate text-[11px] text-[var(--done)]">글 상자: {issue.shapeName}</span>
                    </button>
                    <button type="button" onClick={() => fixOne(issue)} className={BTN}>
                      맞추기
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </>
    );
  }
}
