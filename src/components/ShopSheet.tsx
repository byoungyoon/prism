// 상점: 고양이 탭은 츄르로 '뽑기'(확률표·보유 목록·뽑기 연출), 강화 탭은 가진 고양이 강화(EnhancePanel), 소품 탭은 물건마다 그림·이름·가격과 [사기]/[보유]. 츄르 받는 법은 '더 받으려면?' 말풍선으로만.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useApp } from "../store";
import { api, type GachaInfo } from "../lib/api";
import { EARN, RARITY_CLASS, SHOP, type ShopEntry } from "../lib/shop";
import { COATS, type Coat } from "./critters/pixel/coats";
import { frameSize, strip } from "./critters/pixel/render";
import { EnhancePanel } from "./EnhancePanel";
import { ART_SIZE, shopArt } from "./shopArt";

const spring = { type: "spring" as const, stiffness: 320, damping: 30 };

/** 뽑기 연출 한 번: 흔들기(1.1초) → 열기(0.9초) → 끝(잔액·보유·사무실 반영) */
const SHAKE_MS = 1100;
const DONE_MS = 2000;

/** 도트 그림 한 장 (소품·뽑기 상자) */
function PixelArt({ name }: { name: string }) {
  return <img src={shopArt(name)} width={ART_SIZE} height={ART_SIZE} alt="" draggable={false} style={{ imageRendering: "pixelated" }} />;
}

/** 소품 그림 */
function ItemPicture({ e }: { e: ShopEntry }) {
  return (
    <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-[12px]" style={{ background: "var(--chip)" }}>
      <PixelArt name={e.name} />
    </span>
  );
}

/** 사무실과 같은 도트 고양이가 앉은 모습. silhouette면 털색 없이 회색 그림자 (아직 못 얻은 고양이). level이면 강화 장식까지 */
export function CatPicture({ coat, silhouette = false, level = 0 }: { coat: Coat; silhouette?: boolean; level?: number }) {
  // 그림 한 칸에서 위쪽 빈 곳(감정 표시 자리)은 잘라내고, 발은 칸 아래 같은 자리에 둔다. 장식이 있으면 칸에 맞게 줄인다.
  // 그림자 모양은 흰 고양이로 통일
  const lv = silhouette ? 0 : level;
  const url = strip(silhouette ? COATS[0] : coat, "look", [1], "plain", lv);
  const { fw, fh } = frameSize(lv);
  const fit = lv > 0 ? Math.min(56 / fw, 49 / fh) : 1;
  return (
    <span aria-hidden="true" className="relative block size-14 shrink-0 overflow-hidden rounded-[12px]" style={{ background: "var(--chip)" }}>
      <img
        src={url}
        width={fw * fit}
        height={fh * fit}
        alt=""
        draggable={false}
        className="absolute max-w-none"
        style={{
          left: (56 - fw * fit) / 2,
          top: 49 - fh * fit,
          imageRendering: "pixelated",
          filter: silhouette ? "brightness(0) invert(0.5)" : undefined,
          opacity: silhouette ? 0.35 : 1,
        }}
      />
    </span>
  );
}

/** 등급 표시: 등급마다 다른 색의 작은 알약 (레전더리만 은은하게 반짝인다) */
function RarityBadge({ tier }: { tier: string }) {
  return <span className={`rarity ${RARITY_CLASS[tier] ?? "rarity-base"}`}>{tier}</span>;
}

/** 소품 카드 (격자 한 칸): 그림 · 이름 · 설명 · [가격 + 사기/가짐/모자람] 한 줄. 세 상태가 한눈에 갈리게 테두리·흐림·글자색을 다르게 */
function ItemCard({ e, owned, churu, busy, onBuy }: { e: ShopEntry; owned: boolean; churu: number; busy: boolean; onBuy: () => void }) {
  const short = !owned && churu < e.price;
  const need = e.price - churu;
  return (
    <li
      className="flex h-full flex-col items-center gap-2 rounded-2xl p-3 text-center"
      style={{
        background: owned ? "color-mix(in srgb, var(--work) 10%, transparent)" : "var(--tile)",
        border: `1px solid ${owned ? "color-mix(in srgb, var(--work) 45%, transparent)" : "var(--line)"}`,
      }}
    >
      <span style={short ? { opacity: 0.5, filter: "grayscale(0.6)" } : undefined}>
        <ItemPicture e={e} />
      </span>
      <div className={`flex w-full min-w-0 flex-col gap-0.5 ${short ? "opacity-60" : ""}`}>
        <span className="truncate text-[13.5px] font-semibold">{e.name}</span>
        <span className="truncate text-[11.5px] text-ink-2" title={e.hint}>
          {e.hint}
        </span>
      </div>
      <div className="mt-auto flex w-full items-center justify-between gap-1.5">
        <span className={`flex items-center gap-1 font-mono text-[12.5px] font-semibold ${owned || short ? "text-ink-2" : ""}`}>
          <span aria-hidden="true">🐟</span>
          {e.price.toLocaleString("ko-KR")}
        </span>
        {owned ? (
          <span className="rounded-full px-2.5 py-1 text-[12px] font-semibold" style={{ background: "color-mix(in srgb, var(--work) 22%, transparent)", color: "var(--work-ink)" }}>
            ✓ 가짐
          </span>
        ) : short ? (
          <span className="rounded-full px-2 py-1 text-[11px] font-semibold" style={{ background: "var(--block-bg)", color: "var(--block-ink)" }}>
            {need.toLocaleString("ko-KR")}개 더 필요
          </span>
        ) : (
          <button
            onClick={onBuy}
            disabled={busy}
            aria-label={`${e.name} 사기 (${e.price}츄르)`}
            className="rounded-full px-3.5 py-1 text-[12.5px] font-semibold disabled:opacity-45"
            style={{ background: "var(--navy)", color: "var(--me-fg)" }}
          >
            사기
          </button>
        )}
      </div>
    </li>
  );
}

/** 츄르 받는 법 안내 */
const WAYS = [
  {
    icon: "💬",
    title: "AI가 일하면",
    text: `AI가 쓴 토큰(글의 양) ${EARN.tokensPerChuru.toLocaleString("ko-KR")}개마다 1츄르. 가장 많이 모이는 방법이에요.`,
  },
  {
    icon: "📅",
    title: "매일 출석",
    text: `하루 첫 접속에 ${EARN.attendBase}츄르. 매일 이어서 오면 하루에 ${EARN.attendStep}씩 늘어 ${EARN.attendBase + EARN.attendExtraMax}까지, 7일째마다 ${EARN.attendWeekBonus} 더 받아요. 하루를 거르면 처음부터예요.`,
  },
  {
    icon: "✅",
    title: "작업 완료",
    text: `작업 카드 하나가 완료되면 ${EARN.cardReward}츄르 (하루 ${EARN.cardDailyMax}장까지).`,
  },
  {
    icon: "🐱",
    title: "고양이와 놀기",
    text: `사무실의 고양이를 눌러 쓰다듬거나, 휴게실 고양이를 들어 올렸다 놓으면 ${EARN.petReward}츄르 (하루 ${EARN.petDailyMax}번까지).`,
  },
  {
    icon: "🎁",
    title: "업데이트 보상",
    text: `새 버전으로 업데이트하고 처음 켜면 ${EARN.updateReward}츄르 (버전마다 한 번, 새로 설치해도 받아요).`,
  },
];

/** '더 받으려면?' 버튼 아래에 뜨는 작은 말풍선: 츄르 받는 법 (따로 탭은 없다) */
function EarnPopover({ onClose }: { onClose: () => void }) {
  return (
    <motion.div
      id="earn-pop"
      role="dialog"
      aria-label="츄르 받는 법"
      initial={{ opacity: 0, y: -4, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.97 }}
      transition={{ duration: 0.14 }}
      className="absolute top-[calc(100%+8px)] right-0 z-20 w-[340px] max-w-[calc(100vw-48px)] rounded-2xl p-3"
      style={{ background: "var(--bg2)", border: "1px solid var(--line)", boxShadow: "var(--shadow)", transformOrigin: "top right" }}
    >
      {/* 말풍선 꼬리 */}
      <span aria-hidden="true" className="absolute -top-[6px] right-8 size-3 rotate-45" style={{ background: "var(--bg2)", borderLeft: "1px solid var(--line)", borderTop: "1px solid var(--line)" }} />
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[12.5px] font-semibold">츄르 받는 법</span>
        <button onClick={onClose} aria-label="닫기" className="rounded-full px-1.5 text-[13px] leading-none text-ink-2">
          ✕
        </button>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {WAYS.map((w) => (
          <li key={w.title} className="flex items-start gap-2">
            <span aria-hidden="true" className="w-5 shrink-0 text-center text-[14px] leading-[1.45]">
              {w.icon}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-[12px] font-semibold">{w.title}</span>
              <span className="text-[11.5px] leading-snug text-ink-2">{w.text}</span>
            </div>
          </li>
        ))}
      </ul>
    </motion.div>
  );
}

/** 뽑기 연출 상태. stage: 흔드는 중 → 열리는 중 → 끝 (끝나야 잔액·보유가 바뀐다) */
type Reveal = { stage: "shake" | "open" | "done"; cat: string; isNew: boolean };

export function ShopSheet() {
  const open = useApp((s) => s.shopOpen);
  const close = () => useApp.getState().openShop(false);
  const churu = useApp((s) => s.churu);
  const owned = useApp((s) => s.owned);
  const buyItem = useApp((s) => s.buyItem);
  const startGacha = useApp((s) => s.startGacha);
  const releaseGacha = useApp((s) => s.releaseGacha);
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<"cat" | "enhance" | "item">("cat");
  /** '더 받으려면?' 말풍선이 열려 있는지 */
  const [earnOpen, setEarnOpen] = useState(false);
  const earnRef = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<GachaInfo | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  /** 뽑기 요청~연출 끝까지 true: 중복 클릭 방지 */
  const pulling = useRef(false);
  /** 상점이 열려 있는 동안만 true (닫힌 뒤 도착한 응답·타이머가 상태를 건드리지 않게) */
  const alive = useRef(false);
  const timers = useRef<number[]>([]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  /** 상점을 닫으면 연출을 멈추고, 미뤄 둔 잔액·보유 반영을 한다 (뽑기 결과는 이미 저장돼 있다) */
  const reset = () => {
    alive.current = false;
    pulling.current = false;
    clearTimers();
    setReveal(null);
    releaseGacha();
  };

  useEffect(() => {
    if (!open) {
      reset();
      return;
    }
    alive.current = true;
    setNote(null);
    void api.gachaInfo().then(setInfo).catch(() => {});
    const esc = (ev: KeyboardEvent) => ev.key === "Escape" && close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => clearTimers(), []);

  // 말풍선: 바깥을 누르거나 Esc면 닫는다 (Esc는 상점보다 말풍선을 먼저 닫는다)
  useEffect(() => {
    if (!earnOpen) return;
    const down = (ev: PointerEvent) => {
      if (!earnRef.current?.contains(ev.target as Node)) setEarnOpen(false);
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      setEarnOpen(false);
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", esc, true);
    };
  }, [earnOpen]);

  useEffect(() => {
    if (!open) setEarnOpen(false);
  }, [open]);

  const buy = async (e: ShopEntry) => {
    setBusy(true);
    setNote(null);
    const err = await buyItem(e.id);
    setBusy(false);
    setNote(err ? { text: err, ok: false } : { text: `${e.name}을(를) 샀어요`, ok: true });
  };

  const pull = async () => {
    if (pulling.current) return;
    pulling.current = true;
    setNote(null);
    const r = await startGacha();
    if (!alive.current) {
      // 뽑는 사이에 상점을 닫았다: 결과는 저장돼 있고 반영은 이미 풀렸다
      releaseGacha();
      pulling.current = false;
      return;
    }
    if (!r.ok) {
      pulling.current = false;
      setNote({ text: r.reason, ok: false });
      return;
    }
    const { cat, isNew } = r.res;
    if (reduce) {
      // 동작 줄이기: 연출 없이 바로 결과
      setReveal({ stage: "done", cat, isNew });
      releaseGacha();
      pulling.current = false;
      return;
    }
    setReveal({ stage: "shake", cat, isNew });
    timers.current.push(
      window.setTimeout(() => setReveal((v) => (v ? { ...v, stage: "open" } : v)), SHAKE_MS),
      window.setTimeout(() => {
        setReveal((v) => (v ? { ...v, stage: "done" } : v));
        releaseGacha();
        pulling.current = false;
      }, DONE_MS),
    );
  };

  const have = (coat: string) => owned.includes(`cat:${coat}`);
  const animating = reveal !== null && reveal.stage !== "done";
  const price = info?.price ?? 0;
  const short = Math.max(0, price - churu);
  const allCollected = info !== null && info.cats.every((c) => have(c.id));
  const pullDisabled = !info || animating || allCollected || short > 0;
  const revealCoat = reveal ? COATS.find((c) => `cat:${c.id}` === reveal.cat) : undefined;
  const revealWord = revealCoat?.word ?? "";
  /** 고양이 등급: 흰 고양이는 '기본', 나머지는 뽑기 정보에서 */
  const tierOf = (id: string) => (id === "white" ? "기본" : info?.cats.find((x) => x.id === id)?.tier ?? "");
  const revealTier = revealCoat ? tierOf(revealCoat.id) : "";
  const list = SHOP;

  return (
    <AnimatePresence>
      {open && (
        <motion.div key="shop" className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div aria-hidden="true" onClick={close} className="absolute inset-0 bg-black/30" />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="상점"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={spring}
            className="relative flex max-h-[84vh] w-[520px] max-w-full flex-col gap-3 overflow-hidden rounded-2xl p-5 max-[480px]:p-4"
            style={{ background: "color-mix(in srgb, var(--bg2) 97%, transparent)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)" }}
          >
            <div className="flex flex-col gap-0.5">
              <span className="text-[17px] font-semibold">츄르 상점</span>
              <span className="text-[12px] text-ink-2">고양이는 뽑기로 얻고 강화로 꾸며요. 휴게실·놀이방 물건은 상점에서 얻어요</span>
            </div>

            {/* 내 츄르: 크게 */}
            <div
              className="flex items-center gap-3 rounded-2xl px-4 py-3"
              style={{ background: "color-mix(in srgb, var(--amber) 16%, transparent)", border: "1px solid color-mix(in srgb, var(--amber) 35%, transparent)" }}
            >
              <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full text-[22px]" style={{ background: "var(--tile)" }}>
                🐟
              </span>
              <div className="flex min-w-0 flex-col">
                <span className="text-[12px] font-medium text-ink-2">내 츄르</span>
                <span className="font-mono text-[24px] leading-tight font-bold">
                  {churu.toLocaleString("ko-KR")}
                  <span className="ml-1 font-sans text-[14px] font-semibold">개</span>
                </span>
              </div>
              <div ref={earnRef} className="relative ml-auto shrink-0">
                <button
                  onClick={() => setEarnOpen((v) => !v)}
                  aria-expanded={earnOpen}
                  aria-controls="earn-pop"
                  className="rounded-full px-3 py-1.5 text-[12px] font-medium"
                  style={{ background: "var(--tile)", border: "1px solid var(--line)" }}
                >
                  더 받으려면?
                </button>
                <AnimatePresence>{earnOpen && <EarnPopover onClose={() => setEarnOpen(false)} />}</AnimatePresence>
              </div>
            </div>

            <div role="tablist" aria-label="상점 목록" className="flex gap-2">
              {(
                [
                  ["cat", "고양이"],
                  ["enhance", "강화"],
                  ["item", "소품"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className="min-h-9 rounded-full px-4 text-[12.5px] font-medium"
                  style={tab === k ? { background: "var(--navy)", color: "var(--me-fg)" } : { border: "1px solid var(--line)" }}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "cat" ? (
              <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
                {/* 뽑기 패널: 연출 칸 + 버튼 */}
                <div className="flex items-center gap-3 rounded-2xl p-3" style={{ border: "1px solid var(--line)" }}>
                  <span className="flex size-16 shrink-0 items-center justify-center rounded-[16px]" style={{ background: "var(--chip)" }}>
                    {!reveal || reveal.stage === "shake" ? (
                      <motion.span
                        aria-hidden="true"
                        animate={reveal && !reduce ? { rotate: [0, -8, 8, -8, 8, 0], x: [0, -3, 3, -3, 3, 0] } : undefined}
                        transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
                      >
                        <PixelArt name="뽑기 상자" />
                      </motion.span>
                    ) : revealCoat ? (
                      <motion.span initial={reduce ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}>
                        <CatPicture coat={revealCoat} />
                      </motion.span>
                    ) : null}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span role="status" aria-live="polite" className="text-[13.5px] font-semibold">
                      {!reveal ? "고양이 뽑기" : reveal.stage === "shake" ? "두근두근…" : reveal.isNew ? "새 고양이!" : "이미 가진 고양이"}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                      {reveal && reveal.stage !== "shake" ? (
                        <>
                          {revealTier && <RarityBadge tier={revealTier} />}
                          <span>{revealWord} 고양이</span>
                        </>
                      ) : (
                        `한 번에 ${price.toLocaleString("ko-KR")}츄르 (같은 고양이가 나와도 값은 같아요)`
                      )}
                    </span>
                    {allCollected ? (
                      <span className="text-[11.5px]" style={{ color: "var(--block-ink)" }}>고양이를 모두 모았어요</span>
                    ) : (
                      short > 0 && <span className="text-[11.5px]" style={{ color: "var(--block)" }}>츄르가 {short.toLocaleString("ko-KR")}개 모자라요</span>
                    )}
                  </div>
                  <button
                    onClick={() => void pull()}
                    disabled={pullDisabled}
                    aria-label={`고양이 뽑기 (${price}츄르)`}
                    className="shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold disabled:opacity-45"
                    style={{ background: "var(--navy)", color: "var(--me-fg)" }}
                  >
                    고양이 뽑기 · {price.toLocaleString("ko-KR")}츄르
                  </button>
                </div>

                {/* 확률표 */}
                {info && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-semibold">뽑기 확률 (한 마리당)</span>
                    <ul className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-1 p-0 text-[12px] text-ink-2">
                      {info.cats.map((c) => (
                        <li key={c.id} className="flex items-center justify-between gap-2">
                          <span>{COATS.find((x) => x.id === c.id)?.word ?? c.id}</span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <RarityBadge tier={c.tier} />
                            <span className="w-8 text-right font-mono">{c.percent}%</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 보유 목록: 없는 고양이는 실루엣 */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-semibold">
                    내 고양이 {COATS.filter((c) => have(c.id)).length}/{COATS.length}
                  </span>
                  <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
                    {COATS.map((c) => {
                      const got = have(c.id);
                      const tier = tierOf(c.id);
                      return (
                        <li key={c.id} className="flex flex-col items-center gap-1 rounded-2xl p-2" style={{ border: "1px solid var(--line)" }}>
                          <CatPicture coat={c} silhouette={!got} />
                          <span className="text-[12px] font-semibold">{got ? `${c.word} 고양이` : "아직 없어요"}</span>
                          {tier && <RarityBadge tier={tier} />}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            ) : tab === "enhance" ? (
              <EnhancePanel />
            ) : (
              <ul aria-label="소품" className="m-0 grid min-h-0 list-none content-start grid-cols-3 gap-2 overflow-y-auto p-0 pr-1 max-[480px]:grid-cols-2">
                {list.map((e) => (
                  <ItemCard key={e.id} e={e} owned={owned.includes(e.id)} churu={churu} busy={busy} onBuy={() => void buy(e)} />
                ))}
              </ul>
            )}

            {/* 아래 줄: 사기·뽑기 결과 알림 + 닫기 (알림이 목록을 밀어내지 않게 여기 둔다) */}
            <div className="flex items-center justify-between gap-3">
              <p aria-live="polite" className="m-0 min-w-0 text-[12.5px] font-medium" style={{ color: note?.ok ? "var(--work-ink)" : "var(--block-ink)" }}>
                {note?.text ?? ""}
              </p>
              <button onClick={close} className="min-h-9 shrink-0 rounded-full px-4 text-[12.5px] font-medium" style={{ border: "1px solid var(--line)" }}>
                닫기
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
