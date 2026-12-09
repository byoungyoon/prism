// 상점 '강화' 탭: 가진 고양이 하나를 골라 츄르로 강화한다. 연출 없이 결과(성공·실패, 새 단계)를 바로 한 줄로 보여 준다.
// +0~+20. 4단계마다 리본 → 망토 → 왕관 → 날개 → 후광이 하나씩 붙고, 사이 단계는 색이 바뀌며 칭호가 오른다 (lib/enhance.ts).
// 가격·확률(성공·유지·하락·초기화)은 Rust(enhance_info)가 정하고, 누르기 전에 한 줄로 보여 준다. 츄르는 결과와 상관없이 낸다.
import { useEffect, useState } from "react";
import { useApp } from "../store";
import { api, type EnhanceInfo } from "../lib/api";
import { DECOR_FROM, DECOR_WORD, ENHANCE_DECOR, ENHANCE_MAX, clampEnhance, enhanceTitle, oddsLine, outcomeLine, type Outcome } from "../lib/enhance";
import { COATS, type Coat } from "./critters/pixel/coats";
import { CatPicture } from "./ShopSheet";
import { frameSize, strip } from "./critters/pixel/render";

const DECOR_ICON: Record<string, string> = { ribbon: "🎀", cape: "🧣", crown: "👑", wings: "🪽", halo: "✨" };

/** 큰 고양이 그림 (도트 2배). 장식이 있어도 없어도 발 위치가 같다 */
const BIG_W = 152;
const BIG_H = 144;
function BigCat({ coat, level }: { coat: Coat; level: number }) {
  const { fw, fh } = frameSize(level);
  const url = strip(coat, "look", [1], "plain", level);
  return (
    <span aria-hidden="true" className="relative block shrink-0 overflow-hidden rounded-[16px]" style={{ width: BIG_W, height: BIG_H, background: "var(--chip)" }}>
      <img
        src={url}
        width={fw * 2}
        height={fh * 2}
        alt=""
        draggable={false}
        className="absolute max-w-none"
        style={{ left: (BIG_W - fw * 2) / 2, top: BIG_H - fh * 2 + 4, imageRendering: "pixelated" }}
      />
    </span>
  );
}

type Result = { coat: string; outcome: Outcome; from: number; to: number };

/** 결과 글자색: 성공 초록, 유지 회색, 하락·초기화 빨강 */
const OUTCOME_INK: Record<Outcome, string> = { success: "var(--work-ink)", keep: "var(--ink-2)", drop: "var(--block-ink)", reset: "var(--block-ink)" };

export function EnhancePanel() {
  const churu = useApp((s) => s.churu);
  const owned = useApp((s) => s.owned);
  const levels = useApp((s) => s.enhance);
  const enhanceCat = useApp((s) => s.enhanceCat);
  const mine = COATS.filter((c) => owned.includes(`cat:${c.id}`));
  const [pick, setPick] = useState<string>(mine[0]?.id ?? "white");
  const [info, setInfo] = useState<EnhanceInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.enhanceInfo().then(setInfo).catch(() => {});
  }, []);

  const coat = mine.find((c) => c.id === pick) ?? mine[0] ?? COATS[0];
  const level = clampEnhance(levels[coat.id] ?? 0);
  const max = info?.maxLevel ?? ENHANCE_MAX;
  const step = info?.steps.find((s) => s.level === level);
  const atMax = level >= max;
  const short = step ? Math.max(0, step.price - churu) : 0;

  const choose = (id: string) => {
    setPick(id);
    setResult(null);
    setError(null);
  };

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await enhanceCat(coat.id);
    setBusy(false);
    if (r.ok) setResult({ coat: r.res.coat, outcome: r.res.outcome ?? (r.res.success ? "success" : "keep"), from: r.res.from, to: r.res.to });
    else setError(r.reason);
  };

  const shown = result && result.coat === coat.id ? result : null;

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
      {/* 고른 고양이: 큰 그림 + 칭호 + 장식 + 강화 버튼 */}
      <div className="flex items-center gap-4 rounded-2xl p-3 max-[480px]:flex-col" style={{ border: "1px solid var(--line)" }}>
        <BigCat coat={coat} level={level} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-[12px] text-ink-2">{coat.word} 고양이</span>
          <span className="text-[16px] leading-tight font-semibold">
            <span className="mr-1.5 font-mono" style={{ color: "var(--amber)" }}>
              +{level}
            </span>
            {enhanceTitle(level)}
          </span>
          {/* 장식: 얻은 것은 또렷하게, 아직인 것은 흐리게 */}
          <ul aria-label="장식" className="m-0 flex list-none flex-wrap gap-1 p-0">
            {ENHANCE_DECOR.map((d, i) => {
              const got = level >= DECOR_FROM[i];
              return (
                <li
                  key={d}
                  title={`+${DECOR_FROM[i]} ${DECOR_WORD[d]}`}
                  className="flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px]"
                  style={{ background: got ? "color-mix(in srgb, var(--amber) 20%, transparent)" : "var(--chip)", opacity: got ? 1 : 0.45 }}
                >
                  <span aria-hidden="true">{DECOR_ICON[d]}</span>
                  {DECOR_WORD[d]}
                </li>
              );
            })}
          </ul>
          {atMax ? (
            <span className="text-[12px] font-medium" style={{ color: "var(--work-ink)" }}>
              최고 단계예요! 더 강화할 수 없어요
            </span>
          ) : step ? (
            <span className="flex flex-col text-[11.5px] text-ink-2">
              <span>다음: +{level + 1} {enhanceTitle(level + 1)}</span>
              <span className="font-medium text-ink">{oddsLine(step)}</span>
            </span>
          ) : null}
          {!atMax && (
            <button
              onClick={() => void go()}
              disabled={busy || !step || short > 0}
              aria-label={`강화하기 (${step?.price ?? 0}츄르)`}
              className="self-start rounded-full px-4 py-2 text-[12.5px] font-semibold disabled:opacity-45"
              style={{ background: "var(--navy)", color: "var(--me-fg)" }}
            >
              강화하기 · {(step?.price ?? 0).toLocaleString("ko-KR")}츄르
            </button>
          )}
          {!atMax && short > 0 && (
            <span className="text-[11.5px]" style={{ color: "var(--block)" }}>
              츄르가 {short.toLocaleString("ko-KR")}개 모자라요
            </span>
          )}
          {/* 결과: 바로 한 줄 */}
          <span role="status" aria-live="polite" className="text-[14px] font-semibold" style={{ color: shown ? OUTCOME_INK[shown.outcome] : undefined }}>
            {shown ? outcomeLine(shown.outcome, shown.to) : ""}
          </span>
          {error && (
            <span className="text-[12px]" style={{ color: "var(--block-ink)" }}>
              {error}
            </span>
          )}
        </div>
      </div>

      {/* 강화할 고양이 고르기 */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] font-semibold">강화할 고양이</span>
        <ul className="m-0 grid list-none grid-cols-4 gap-2 p-0 max-[480px]:grid-cols-3">
          {mine.map((c) => {
            const lv = clampEnhance(levels[c.id] ?? 0);
            const on = c.id === coat.id;
            return (
              <li key={c.id}>
                <button
                  onClick={() => choose(c.id)}
                  aria-pressed={on}
                  aria-label={`${c.word} 고양이 +${lv}`}
                  className="flex w-full flex-col items-center gap-1 rounded-2xl p-2"
                  style={{ border: on ? "2px solid var(--navy)" : "1px solid var(--line)" }}
                >
                  <CatPicture coat={c} level={lv} />
                  <span className="text-[11.5px] font-semibold">
                    {c.word} <span className="font-mono" style={{ color: "var(--amber)" }}>+{lv}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
