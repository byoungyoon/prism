// 상점 '강화' 탭: 12종을 다 모으기 전에는 잠금 + 모은 수, 다 모으면 고양이를 골라 강화한다.
// 확률·츄르는 뒷단(enhance_info)이 준 값을 그대로 쓴다. 연출은 EnhanceStage가 맡는다.
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { useApp } from "../store";
import { api, type EnhanceInfo, type Enhanced } from "../lib/api";
import { ENHANCE_MAX, enhanceTitle, evolutionOf, isEvolution, EVOLVE_NAMES } from "../lib/enhance";
import { COATS, type Coat } from "./critters/pixel/coats";
import { EnhanceStage, levelUrl, outcomeLine } from "./EnhanceStage";
import { CatPicture } from "./ShopSheet";

/** 파괴 위험이 생기는 단계부터 안내한다 */
const DANGER_FROM = 12;

/** 지금 연출 중인 강화 한 번 */
type Run = { coat: Coat; from: number; res: Enhanced | null };

/** 큰 그림 미리보기: 실제 비율을 지키며 상자 안에 맞춘다 (고정 크기 가정 없음) */
function Preview({ url, max }: { url: string; max: number }) {
  return (
    <span className="flex items-center justify-center rounded-[16px]" style={{ width: max + 24, height: max + 24, background: "var(--chip)" }}>
      <img src={url} alt="" draggable={false} className="max-h-full max-w-full object-contain" style={{ width: "auto", height: "auto", maxWidth: max, maxHeight: max, imageRendering: "pixelated" }} />
    </span>
  );
}

/** 확률 한 줄: 성공 · 실패 · 파괴 (실패 = 100 - 성공 - 파괴) */
function Odds({ success, destroy }: { success: number; destroy: number }) {
  const fail = Math.max(0, 100 - success - destroy);
  const chip = (label: string, value: number, color: string) => (
    <span className="flex flex-col items-center gap-0.5 rounded-xl px-3 py-2" style={{ background: "var(--chip)", minWidth: 84 }}>
      <span className="text-[11.5px] text-ink-2">{label}</span>
      <span className="font-mono text-[14px] font-semibold" style={{ color }}>
        {value}%
      </span>
    </span>
  );
  return (
    <div className="flex flex-wrap justify-center gap-2" aria-label={`성공 ${success}%, 실패 ${fail}%, 파괴 ${destroy}%`}>
      {chip("성공", success, "var(--work)")}
      {chip("실패", fail, "var(--ink-2, #6b6b75)")}
      {chip("파괴", destroy, "var(--block)")}
    </div>
  );
}

/** 잠긴 상태: 12종 실루엣(모은 고양이만 색이 있다) + 남은 수 */
function Locked({ got, total }: { got: Set<string>; total: number }) {
  const have = got.size;
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl p-4 text-center" style={{ border: "1px solid var(--line)" }}>
      <span aria-hidden="true" className="text-[26px]">
        🔒
      </span>
      <span className="text-[14px] font-semibold">고양이 강화는 아직 잠겨 있어요</span>
      <span className="text-[12.5px] text-ink-2">
        고양이를 {total - have}종 더 모으면 열려요 ({have}/{total})
      </span>
      <ul aria-label="모은 고양이" className="m-0 grid w-full list-none grid-cols-4 gap-2 p-0">
        {COATS.map((c) => {
          const has = got.has(c.id);
          return (
            <li key={c.id} className="flex flex-col items-center gap-1">
              <CatPicture coat={c} silhouette={!has} />
              <span className="text-[11px] text-ink-2">{has ? c.word : "???"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function EnhancePanel() {
  const owned = useApp((s) => s.owned);
  const churu = useApp((s) => s.churu);
  const enhance = useApp((s) => s.enhance);
  const startEnhance = useApp((s) => s.startEnhance);
  const releaseEnhance = useApp((s) => s.releaseEnhance);
  const reduce = !!useReducedMotion();

  const gotIds = new Set(COATS.filter((c) => owned.includes(`cat:${c.id}`)).map((c) => c.id));
  const collected = gotIds.size;
  const unlocked = collected === COATS.length;

  const [info, setInfo] = useState<EnhanceInfo | null>(null);
  const [coatId, setCoatId] = useState("white");
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  /** 요청이 끝날 때까지 true: 중복 클릭 방지 (연출을 닫아도 요청이 끝나기 전엔 다시 못 누른다) */
  const busyRef = useRef(false);
  const runRef = useRef<Run | null>(null);
  /** 연출을 요청 도중에 닫았다: 결과가 오면 연출 없이 글로 알린다 */
  const closedEarly = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      // 탭을 바꾸거나 상점을 닫으면 미뤄 둔 반영을 푼다
      alive.current = false;
      releaseEnhance();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    void api
      .enhanceInfo()
      .then((i) => alive.current && setInfo(i))
      .catch(() => {});
  }, [unlocked]);

  const coat = COATS.find((c) => c.id === coatId) ?? COATS[0];
  const level = Math.min(ENHANCE_MAX, Math.max(0, Math.floor(enhance[coat.id] ?? 0)));
  const max = info?.maxLevel ?? ENHANCE_MAX;
  const price = info?.price ?? 0;
  const rate = info?.rates.find((r) => r.level === level);
  const short = Math.max(0, price - churu);
  const atMax = level >= max;

  const set = (r: Run | null) => {
    runRef.current = r;
    setRun(r);
  };

  const summary = (r: Enhanced) => ({ text: outcomeLine(r), ok: r.outcome === "success" });

  const pull = async () => {
    if (busyRef.current || !info || atMax || short > 0 || !unlocked) return;
    busyRef.current = true;
    setBusy(true);
    setNote(null);
    closedEarly.current = false;
    // 연출은 요청을 기다리는 동안에도 바로 뜬다 (모으는 중)
    set({ coat, from: level, res: null });
    const r = await startEnhance(coat.id);
    busyRef.current = false;
    if (alive.current) setBusy(false);
    if (!r.ok) {
      set(null);
      releaseEnhance();
      if (alive.current) setNote({ text: r.reason, ok: false });
      return;
    }
    if (closedEarly.current || !alive.current) {
      closedEarly.current = false;
      if (alive.current) setNote(summary(r.res));
      return;
    }
    set({ coat, from: level, res: r.res });
  };

  /** 연출 닫기 (클릭 · 확인 · Esc). 결과가 나왔으면 반영하고 글로 남긴다 */
  const closeRun = () => {
    const cur = runRef.current;
    if (!cur) return;
    if (cur.res) {
      setNote(summary(cur.res));
      set(null);
      releaseEnhance();
    } else {
      // 아직 요청 중: 연출만 닫고, 결과가 오면 글로 알린다
      closedEarly.current = true;
      set(null);
      releaseEnhance();
    }
  };

  const pickCoat = (id: string) => {
    if (busy) return;
    setCoatId(id);
    setNote(null);
  };

  const nextLevel = Math.min(max, level + 1);
  const nextEvolve = isEvolution(nextLevel);
  const evoName = evolutionOf(level);

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
      {!unlocked ? (
        <Locked got={gotIds} total={COATS.length} />
      ) : (
        <>
          {/* 고양이 고르기: 12종, 각자 현재 +N */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold">강화할 고양이</span>
            <ul role="listbox" aria-label="강화할 고양이" className="m-0 grid list-none grid-cols-6 gap-1.5 p-0">
              {COATS.map((c) => {
                const lv = Math.min(ENHANCE_MAX, Math.max(0, Math.floor(enhance[c.id] ?? 0)));
                const on = c.id === coat.id;
                return (
                  <li key={c.id}>
                    <button
                      role="option"
                      aria-selected={on}
                      aria-label={`${c.word} 고양이 +${lv}`}
                      onClick={() => pickCoat(c.id)}
                      disabled={busy}
                      className="flex w-full flex-col items-center gap-0.5 rounded-xl p-1 disabled:opacity-60"
                      style={{ border: on ? "2px solid var(--navy)" : "1px solid var(--line)" }}
                    >
                      <CatPicture coat={c} level={lv} />
                      <span className="font-mono text-[11px] font-semibold">+{lv}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* 지금 단계: 크게 보이는 그림 · 칭호 · +N */}
          <div className="flex flex-col items-center gap-2 rounded-2xl p-4 text-center" style={{ border: "1px solid var(--line)" }}>
            <Preview url={levelUrl(coat, level)} max={160} />
            <span className="font-mono text-[13px] font-semibold">
              {coat.word} 고양이 · +{level}
            </span>
            <span className="text-[15px] font-semibold">{enhanceTitle(level)}</span>
            {evoName && <span className="text-[12px] text-ink-2">진화 모습: {evoName}</span>}
            {atMax ? (
              <span className="text-[13px] font-semibold" style={{ color: "var(--block-ink)" }}>
                최고 단계예요 (+{max})
              </span>
            ) : (
              <>
                {/* 다음 단계 미리보기 */}
                <div className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ background: "var(--chip)" }}>
                  <Preview url={levelUrl(coat, nextLevel)} max={72} />
                  <div className="flex flex-col items-start gap-0.5 text-left">
                    <span className="text-[11.5px] text-ink-2">다음 +{nextLevel}{nextEvolve ? " · 진화!" : ""}</span>
                    <span className="text-[13px] font-semibold">{enhanceTitle(nextLevel)}</span>
                    {nextEvolve && <span className="text-[11.5px]" style={{ color: "var(--block-ink)" }}>{EVOLVE_NAMES[nextLevel]}로 바뀌어요</span>}
                  </div>
                </div>
                {rate ? (
                  <Odds success={rate.success} destroy={rate.destroy} />
                ) : (
                  <span className="text-[12px] text-ink-2">확률을 불러오는 중…</span>
                )}
              </>
            )}
            {!atMax && level >= DANGER_FROM && (
              <span className="text-[12px]" style={{ color: "var(--block-ink)" }}>
                파괴되면 +0으로 돌아가요 (고양이는 사라지지 않아요)
              </span>
            )}
            {!atMax && (
              <button
                onClick={() => void pull()}
                disabled={!info || busy || short > 0}
                aria-label={`강화하기 (${price}츄르)`}
                className="mt-1 min-h-10 rounded-full px-5 text-[13px] font-semibold disabled:opacity-45"
                style={{ background: "var(--navy)", color: "var(--me-fg)" }}
              >
                강화하기 · {price.toLocaleString("ko-KR")}츄르
              </button>
            )}
            {!atMax && short > 0 && <span className="text-[11.5px]" style={{ color: "var(--block)" }}>츄르가 {short.toLocaleString("ko-KR")}개 모자라요</span>}
          </div>
        </>
      )}

      <p aria-live="polite" className="m-0 min-h-[18px] text-center text-[12px]" style={{ color: note?.ok ? "var(--work)" : "var(--block-ink)" }}>
        {note?.text ?? ""}
      </p>

      {run && <EnhanceStage coat={run.coat} from={run.from} res={run.res} reduce={reduce} onClose={closeRun} />}
    </div>
  );
}
