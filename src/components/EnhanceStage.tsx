// 고양이 강화 연출: 전체 화면 덮개(상점 밖까지). 모으는 중(긴장) → 성공 / 실패 / 파괴 → 클릭·확인·Esc로 닫기.
// 그림 크기는 가정하지 않는다: 이미지의 실제 크기(naturalWidth/Height)를 읽어 고정 상자에 비율 유지로 맞춘다.
import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import type { Enhanced } from "../lib/api";
import { EVOLVE_NAMES, enhanceTitle, isEvolution } from "../lib/enhance";
import { type Coat } from "./critters/pixel/coats";
import { strip } from "./critters/pixel/render";

/** 모으는 중(긴장) 길이 */
const TENSION_MS = 1400;
/** 그림 상자 한 변의 최대 크기 (이미지 비율대로 이 안에 맞춘다) */
const BOX = 240;
/** 파괴 조각 격자 */
const GRID = 6;
const SPARKS = ["#ffd84d", "#ffffff", "#7fe7ff", "#ff9ad5", "#9dff8a"];

/** 0~1 사이의 고정된 값 (같은 번호면 늘 같다. 다시 그려도 흔들리지 않게) */
const rnd = (n: number) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** 이미지의 실제 크기 (로드 전에는 null) */
function useNatural(url: string) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (live) setSize({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  return size;
}

/** 실제 비율을 지키며 maxW × maxH 안에 맞춘 크기 (아직 못 읽었으면 상자 크기) */
function fitBox(nat: { w: number; h: number } | null, maxW: number, maxH: number) {
  if (!nat || nat.w <= 0 || nat.h <= 0) return { w: maxW, h: maxH };
  const s = Math.min(maxW / nat.w, maxH / nat.h);
  return { w: Math.round(nat.w * s), h: Math.round(nat.h * s) };
}

/** 한 단계의 고양이 그림 (strip 원본 그대로; 크기는 이미지에서 읽는다) */
export const levelUrl = (coat: Coat, level: number) => strip(coat, "look", [1], "plain", level);

type PicProps = Omit<ComponentProps<typeof motion.img>, "src" | "width" | "height" | "alt">;

/** 큰 그림 한 장 (box는 fitBox로 구한 실제 비율 크기) */
function BigPicture({ url, box, ...rest }: { url: string; box: { w: number; h: number } } & PicProps) {
  return <motion.img src={url} width={box.w} height={box.h} alt="" draggable={false} className="max-w-none" style={{ imageRendering: "pixelated" }} {...rest} />;
}

/** 글자 하나씩 쾅쾅 찍히는 칭호 */
function Slam({ text, start }: { text: string; start: number }) {
  return (
    <span className="inline-flex flex-wrap justify-center text-[17px] font-semibold">
      {Array.from(text).map((ch, i) => (
        <motion.span
          key={i}
          className="inline-block whitespace-pre"
          initial={{ scale: 2.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: start + i * 0.06, type: "spring", stiffness: 520, damping: 16 }}
        >
          {ch}
        </motion.span>
      ))}
    </span>
  );
}

/** 금이 가는 선 (실패) */
function Cracks() {
  const lines = useMemo(
    () =>
      Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2 + rnd(i) * 0.4;
        const r1 = 18 + rnd(i + 3) * 10;
        const r2 = 45 + rnd(i + 7) * 12;
        const mx = 50 + Math.cos(a + 0.2) * r1;
        const my = 50 + Math.sin(a + 0.2) * r1;
        return `M50 50 L${mx.toFixed(1)} ${my.toFixed(1)} L${(50 + Math.cos(a) * r2).toFixed(1)} ${(50 + Math.sin(a) * r2).toFixed(1)}`;
      }),
    [],
  );
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
      {lines.map((d, i) => (
        <motion.path
          key={i}
          d={d}
          fill="none"
          stroke="#ffffff"
          strokeWidth={0.6}
          vectorEffect="non-scaling-stroke"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.9 }}
          transition={{ delay: 0.25 + i * 0.03, duration: 0.3, ease: "easeOut" }}
        />
      ))}
    </svg>
  );
}

/** 파괴: 그림을 격자 조각으로 나눠 사방으로 날린다 (각 조각은 같은 그림의 일부를 잘라 보여준다) */
function Shards({ url, box }: { url: string; box: { w: number; h: number } }) {
  const cw = box.w / GRID;
  const ch = box.h / GRID;
  return (
    <div className="absolute" style={{ width: box.w, height: box.h }}>
      {Array.from({ length: GRID * GRID }, (_, i) => {
        const c = i % GRID;
        const r = Math.floor(i / GRID);
        const ang = rnd(i) * Math.PI * 2;
        const dist = 160 + rnd(i + 40) * 200;
        return (
          <motion.div
            key={i}
            className="absolute overflow-hidden"
            style={{ left: c * cw, top: r * ch, width: cw, height: ch }}
            initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
            animate={{ x: Math.cos(ang) * dist, y: Math.sin(ang) * dist + 120, rotate: (rnd(i + 9) - 0.5) * 540, opacity: 0 }}
            transition={{ duration: 1.1, ease: "easeIn", delay: 0.05 + rnd(i + 21) * 0.12 }}
          >
            <img src={url} alt="" draggable={false} className="absolute max-w-none" style={{ width: box.w, height: box.h, left: -c * cw, top: -r * ch, imageRendering: "pixelated" }} />
          </motion.div>
        );
      })}
    </div>
  );
}

/** 빛 알갱이 한 개 (모양·색·움직임은 부모가 정한다) */
type SparkMotion = ComponentProps<typeof motion.span>;
function Spark({ size, color, initial, anim, transition }: { size: number; color: string; initial: { x: number | string; y: number | string; opacity?: number }; anim: SparkMotion["animate"]; transition: SparkMotion["transition"] }) {
  return <motion.span aria-hidden="true" className="absolute block" style={{ width: size, height: size, background: color, left: "50%", top: "50%", marginLeft: -size / 2, marginTop: -size / 2 }} initial={initial} animate={anim} transition={transition} />;
}

/** 강화 연출 덮개. `res`가 없으면 모으는 중 (요청이 아직 안 돌아왔다). */
export function EnhanceStage({ coat, from, res, reduce, onClose }: { coat: Coat; from: number; res: Enhanced | null; reduce: boolean; onClose: () => void }) {
  const [tensionDone, setTensionDone] = useState(reduce);
  const motionOn = !reduce;

  // 긴장 시간이 지나야 결과를 보여준다 (요청이 더 늦게 와도 연출은 끝까지 간다)
  useEffect(() => {
    if (reduce) return;
    const t = window.setTimeout(() => setTensionDone(true), TENSION_MS);
    return () => window.clearTimeout(t);
  }, [reduce]);

  // Esc는 상점보다 먼저 이 덮개가 받는다 (상점까지 닫히지 않게)
  useEffect(() => {
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [onClose]);

  const showResult = res !== null && tensionDone;
  const outcome = showResult ? res.outcome : undefined;
  const to = res ? res.to : from;
  // 결과 그림은 결과를 보여줄 때만 쓴다 (긴장 중에 결과가 새지 않게)
  const fromUrl = useMemo(() => levelUrl(coat, from), [coat, from]);
  const toUrl = useMemo(() => levelUrl(coat, to), [coat, to]);
  const fromNat = useNatural(fromUrl);
  const toNat = useNatural(toUrl);
  const fromBox = fitBox(fromNat, BOX, BOX);
  const toBox = fitBox(toNat, BOX, BOX);
  const evolved = outcome === "success" && isEvolution(to);
  const legend = outcome === "success" && to >= 20;
  const epic = outcome === "success" && to >= 15 && !legend;
  const gold = outcome === "success" && to >= 10 && !epic && !legend;
  const sparkCount = 14 + Math.round(to * 2.2);
  const shakeAmp = outcome === "success" ? 4 + to * 0.7 : outcome === "destroy" ? 18 : 6;

  const headline = outcome === "success" ? `강화 성공!! +${to}` : outcome === "fail" ? "실패…" : outcome === "destroy" ? "파괴!" : "";
  const sub =
    outcome === "success"
      ? evolved
        ? `진화! ${EVOLVE_NAMES[to]}`
        : "새 칭호"
      : outcome === "fail"
        ? `단계는 그대로 +${from}`
        : outcome === "destroy"
          ? "+0으로 돌아갔어요 (고양이는 무사해요)"
          : "";
  const title = outcome === "fail" ? enhanceTitle(from) : outcome === "destroy" ? enhanceTitle(0) : enhanceTitle(to);
  const headSize = legend ? "text-[64px] md:text-[78px]" : epic ? "text-[52px]" : gold ? "text-[44px]" : "text-[38px]";
  const shake = (amp: number) => (motionOn ? { x: [0, -amp, amp, -amp * 0.8, amp * 0.6, -amp * 0.3, 0] } : {});

  /** 그림 칸: 긴장 중엔 고양이가 떨고, 결과가 오면 결과 연출을 한다 */
  const picture = () => {
    if (!showResult) {
      return (
        <motion.div className="absolute inset-0 flex items-end justify-center" animate={motionOn ? { x: [0, -3, 3, -3, 3, 0], scale: [1, 1.06, 1] } : {}} transition={{ duration: 0.2, repeat: Infinity }}>
          <BigPicture url={fromUrl} box={fromBox} />
        </motion.div>
      );
    }
    if (outcome === "destroy") {
      return (
        <>
          {motionOn ? (
            <>
              <motion.div className="absolute inset-0 flex items-end justify-center" initial={{ opacity: 1 }} animate={{ opacity: [1, 1, 0], x: [0, -6, 6, -6, 6, 0] }} transition={{ duration: 0.5, times: [0, 0.6, 1] }}>
                <BigPicture url={fromUrl} box={fromBox} />
              </motion.div>
              <div className="absolute inset-0 flex items-end justify-center">
                <Shards url={fromUrl} box={fromBox} />
              </div>
            </>
          ) : null}
          <motion.div className="absolute inset-0 flex items-end justify-center" initial={{ opacity: motionOn ? 0 : 1 }} animate={{ opacity: 1 }} transition={{ delay: motionOn ? 1.7 : 0, duration: 0.6 }}>
            <BigPicture url={toUrl} box={toBox} />
          </motion.div>
        </>
      );
    }
    if (outcome === "fail") {
      return (
        <>
          <motion.div
            className="absolute inset-0 flex items-end justify-center"
            initial={motionOn ? { y: -90 } : false}
            animate={motionOn ? { y: [-90, 0, 0, 0], scaleY: [1, 1, 0.8, 1] } : {}}
            transition={{ duration: 0.9, times: [0, 0.35, 0.5, 1], ease: "easeIn" }}
          >
            <motion.div className="flex items-end justify-center" initial={false} animate={{ filter: "grayscale(1)" }} transition={{ duration: 0.6, delay: motionOn ? 0.3 : 0 }}>
              <BigPicture url={toUrl} box={toBox} />
            </motion.div>
          </motion.div>
          {motionOn && <Cracks />}
        </>
      );
    }
    if (evolved && motionOn) {
      return (
        <>
          <motion.div className="absolute inset-0 flex items-end justify-center" initial={{ opacity: 1, filter: "brightness(1)" }} animate={{ opacity: [1, 1, 0], filter: ["brightness(1)", "brightness(4)", "brightness(4)"] }} transition={{ duration: 1.5, times: [0, 0.45, 1] }}>
            <BigPicture url={fromUrl} box={fromBox} />
          </motion.div>
          <motion.div className="absolute inset-0 flex items-end justify-center" initial={{ opacity: 0, filter: "brightness(4)" }} animate={{ opacity: [0, 0, 1], filter: ["brightness(4)", "brightness(4)", "brightness(1)"] }} transition={{ duration: 1.8, times: [0, 0.5, 1] }}>
            <BigPicture url={toUrl} box={toBox} />
          </motion.div>
        </>
      );
    }
    // 성공(일반), 또는 동작 줄이기
    return (
      <motion.div className="absolute inset-0 flex items-end justify-center" initial={motionOn ? { scale: 0.6 } : false} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 18 }}>
        <BigPicture url={toUrl} box={toBox} />
      </motion.div>
    );
  };

  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="고양이 강화"
      className="fixed inset-0 z-[70] flex cursor-pointer items-center justify-center overflow-hidden"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      {/* 어둠: 긴장 때부터 어두워지고, +20 성공은 한 번 완전히 암전한다 */}
      <motion.div aria-hidden="true" className="absolute inset-0 bg-black" initial={{ opacity: 0 }} animate={{ opacity: legend && showResult ? [0.94, 1, 0.96] : 0.94 }} transition={{ duration: 0.4 }} />

      {/* 번쩍임: 성공은 하얗게 한 번, 파괴는 빨갛게 두 번 (초당 3번을 넘지 않게) */}
      {motionOn && outcome === "success" && (
        <motion.div aria-hidden="true" className="absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.95, 0] }} transition={{ duration: 0.45 }} />
      )}
      {motionOn && outcome === "destroy" && (
        <motion.div aria-hidden="true" className="absolute inset-0 bg-[#ff2a2a]" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.8, 0, 0.55, 0] }} transition={{ duration: 0.9 }} />
      )}

      {/* 긴장 중: 빛 알갱이가 가장자리에서 고양이로 모여든다 */}
      {motionOn && !showResult && (
        <div aria-hidden="true" className="absolute inset-0">
          {Array.from({ length: 36 }, (_, i) => {
            const ang = (i / 36) * Math.PI * 2;
            const r = 300 + rnd(i) * 120;
            const x0 = Math.cos(ang) * r;
            const y0 = Math.sin(ang) * r;
            return (
              <Spark
                key={i}
                size={4 + (i % 3) * 2}
                color={SPARKS[i % SPARKS.length]}
                initial={{ x: x0, y: y0, opacity: 0 }}
                anim={{ x: [x0, 0], y: [y0, 0], opacity: [0, 1, 0] }}
                transition={{ duration: 1.2, ease: "easeIn", repeat: Infinity, delay: rnd(i + 5) * 0.6 }}
              />
            );
          })}
        </div>
      )}

      <motion.div
        className="relative flex flex-col items-center gap-3 px-6 text-center text-white"
        animate={showResult ? shake(shakeAmp) : motionOn ? { x: [0, -2, 2, -2, 2, 0] } : {}}
        transition={showResult ? { duration: outcome === "destroy" ? 0.6 : 0.5, ease: "easeOut" } : { duration: 0.22, repeat: Infinity }}
      >
        {/* 성공: 빛기둥 · 빛 고리 · 회전 광선 · 파티클 폭발 · +20은 금빛 비 */}
        {motionOn && outcome === "success" && (
          <>
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-[-40vh] left-1/2 h-[120vh] w-[140px] -translate-x-1/2 origin-bottom"
              style={{ background: "linear-gradient(to top, rgba(255,240,170,0.95), rgba(255,255,255,0.35) 60%, transparent)" }}
              initial={{ scaleY: 0, opacity: 0.95 }}
              animate={{ scaleY: 1, opacity: [0.95, 0.95, 0] }}
              transition={{ duration: 1.6, ease: "easeOut" }}
            />
            {(epic || legend) && (
              <motion.div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 size-[140%] -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ background: "conic-gradient(from 0deg, transparent 0 8%, rgba(255,220,120,0.55) 11%, transparent 15%, transparent 33%, rgba(255,220,120,0.45) 36%, transparent 40%, transparent 58%, rgba(255,220,120,0.5) 61%, transparent 65%, transparent 83%, rgba(255,220,120,0.4) 86%, transparent 90%)" }}
                initial={{ rotate: 0, opacity: 0 }}
                animate={{ rotate: legend ? 720 : 360, opacity: [0, 0.9, 0] }}
                transition={{ duration: legend ? 3 : 2, ease: "easeOut" }}
              />
            )}
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 size-[70vmin] -translate-x-1/2 -translate-y-1/2 rounded-full border-[6px]"
              style={{ borderColor: legend ? "#ffd84d" : gold ? "#ffe9a0" : "#ffffff" }}
              initial={{ scale: 0.2, opacity: 0.9 }}
              animate={{ scale: 2.2, opacity: 0 }}
              transition={{ duration: 0.9, ease: "easeOut" }}
            />
            {Array.from({ length: sparkCount }, (_, i) => {
              const ang = (i / sparkCount) * Math.PI * 2 + rnd(i) * 0.3;
              const r = 150 + to * 12 + rnd(i + 3) * 110;
              return (
                <Spark
                  key={`b${i}`}
                  size={8 + (i % 3) * 3}
                  color={SPARKS[i % SPARKS.length]}
                  initial={{ x: 0, y: 0, opacity: 1 }}
                  anim={{ x: Math.cos(ang) * r, y: Math.sin(ang) * r, rotate: 540, opacity: [1, 1, 0] }}
                  transition={{ duration: 0.9 + rnd(i + 8) * 0.5, ease: "easeOut", delay: 0.05 }}
                />
              );
            })}
            {legend && (
              <>
                <motion.div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 size-[120vmin] -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{ background: "radial-gradient(circle, rgba(255,226,120,0.9), rgba(255,200,80,0.2) 45%, transparent 70%)" }}
                  initial={{ scale: 0, opacity: 1 }}
                  animate={{ scale: 1.2, opacity: 0 }}
                  transition={{ duration: 1.4, ease: "easeOut" }}
                />
                {Array.from({ length: 60 }, (_, i) => (
                  <Spark
                    key={`r${i}`}
                    size={6 + (i % 4) * 2}
                    color={i % 2 ? "#ffd84d" : "#fff6cc"}
                    initial={{ x: (rnd(i) - 0.5) * 1000, y: "-60vh", opacity: 0 }}
                    anim={{ y: "110vh", opacity: [0, 1, 1, 0] }}
                    transition={{ duration: 2.2 + rnd(i + 2), ease: "linear", delay: 0.4 + rnd(i + 4) * 1.2, repeat: 1 }}
                  />
                ))}
              </>
            )}
          </>
        )}

        {/* 그림 칸: 실제 비율을 지키는 상자 */}
        <div className="relative flex items-end justify-center" style={{ width: BOX, height: BOX }}>
          {picture()}
        </div>

        {/* 글자: 결과를 읽어 준다 (aria-live) */}
        <div role="status" aria-live="assertive" className="flex flex-col items-center gap-2">
          {!showResult ? (
            <span className="text-[18px] font-semibold tracking-wide">{res === null ? "모으는 중…" : "거의 다 됐어요…"}</span>
          ) : (
            <>
              {motionOn && outcome === "success" ? (
                <motion.span className={`${headSize} font-black`} style={{ textShadow: "0 0 18px rgba(255,220,120,0.9)" }} initial={{ scale: 3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.15, type: "spring", stiffness: 380, damping: 14 }}>
                  {headline}
                </motion.span>
              ) : motionOn && outcome === "destroy" ? (
                <motion.span className={`${headSize} font-black`} style={{ color: "#ff6b6b", textShadow: "0 0 16px rgba(255,40,40,0.9)" }} initial={{ scale: 2, opacity: 0 }} animate={{ scale: 1, opacity: 1, x: [0, -5, 5, -5, 5, 0] }} transition={{ scale: { delay: 0.4, type: "spring", stiffness: 400, damping: 12 }, opacity: { delay: 0.4 }, x: { delay: 0.8, duration: 0.5 } }}>
                  {headline}
                </motion.span>
              ) : motionOn && outcome === "fail" ? (
                <motion.span className={`${headSize} font-black text-[#d8d8d8]`} initial={{ opacity: 0 }} animate={{ opacity: 1, x: [0, -7, 7, -7, 7, 0] }} transition={{ opacity: { delay: 0.5 }, x: { delay: 0.6, duration: 0.55, repeat: 1 } }}>
                  {headline}
                </motion.span>
              ) : (
                <span className={`${headSize} font-black ${outcome === "destroy" ? "text-[#ff6b6b]" : outcome === "fail" ? "text-[#d8d8d8]" : ""}`}>{headline}</span>
              )}
              <span className="text-[15px]" style={{ color: outcome === "destroy" ? "#ffb3b3" : undefined }}>
                {motionOn && outcome === "success" ? <Slam text={title} start={0.5} /> : <span className="font-semibold">{title}</span>}
              </span>
              <span className="text-[13px] opacity-90">{sub}</span>
            </>
          )}
        </div>

        {showResult ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="mt-2 min-h-10 rounded-full px-5 text-[13px] font-semibold"
            style={{ background: "#ffffff", color: "#1d1d22" }}
          >
            확인
          </button>
        ) : (
          <span className="text-[11.5px] opacity-70">화면을 누르면 닫아요</span>
        )}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

/** 결과 한 줄 (패널 안내 문구용) */
export function outcomeLine(res: Enhanced): string {
  if (res.outcome === "success") return `강화 성공! +${res.to} · ${enhanceTitle(res.to)}`;
  if (res.outcome === "fail") return `실패… 단계는 그대로 +${res.from}`;
  return "파괴! +0으로 돌아갔어요 (고양이는 무사해요)";
}
