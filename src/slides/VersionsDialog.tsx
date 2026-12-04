// '이전 버전 보기' 창: 한 파일의 사본 목록(시간 · 'AI가 바꾸기 전' 같은 표시 · 첫 장 썸네일)과,
// 고른 버전의 큰 미리보기 · '이 버전으로 되돌리기'. 되돌리기는 SlidesWorkArea가 한다(지금 상태를 먼저 사본으로 남긴다).
import { useEffect, useRef, useState } from "react";
import { Deck } from "../engines/pptx/model";
import { paintSlide, shownSlides } from "../engines/pptx/slideCanvas";
import { fromBase64 } from "../engines/bytes";
import { history, TAG_LABEL, whenLabel, type FileVersion } from "./versions";

interface Preview {
  url: string | null;
  slides: number;
}

/** 사본 하나의 첫 장 그림 (못 읽으면 url 없음) */
async function renderPreview(folder: string, name: string, id: string, px: number): Promise<Preview> {
  try {
    const deck = Deck.open(fromBase64(await history.read(folder, name, id)));
    const slides = shownSlides(deck);
    if (!slides.length) return { url: null, slides: 0 };
    const canvas = await paintSlide(slides[0], px);
    return { url: canvas.toDataURL("image/png"), slides: slides.length };
  } catch {
    return { url: null, slides: 0 };
  }
}

export function VersionsDialog({
  folder,
  name,
  busy,
  onRestore,
  onClose,
}: {
  folder: string;
  name: string;
  /** 지금 파일이 저장 중이면 되돌리기를 잠시 막는다 */
  busy: boolean;
  onRestore: (v: FileVersion) => Promise<void>;
  onClose: () => void;
}) {
  const [list, setList] = useState<FileVersion[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, Preview>>({});
  const [big, setBig] = useState<Preview | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    history
      .list(folder, name)
      .then((l) => {
        if (!alive) return;
        setList(l);
        setPick(l[0]?.id ?? null);
      })
      .catch((e) => alive && setErr(String(e instanceof Error ? e.message : e)));
    return () => {
      alive = false;
    };
  }, [folder, name]);

  // 썸네일: 위에서부터 하나씩 그린다 (한꺼번에 열면 큰 파일에서 멈칫한다)
  useEffect(() => {
    if (!list) return;
    let alive = true;
    void (async () => {
      for (const v of list) {
        if (!alive) return;
        const p = await renderPreview(folder, name, v.id, 160);
        if (!alive) return;
        setThumbs((t) => ({ ...t, [v.id]: p }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [list, folder, name]);

  // 고른 버전의 큰 미리보기
  useEffect(() => {
    if (!pick) return setBig(null);
    let alive = true;
    setBig(null);
    void renderPreview(folder, name, pick, 640).then((p) => alive && setBig(p));
    return () => {
      alive = false;
    };
  }, [pick, folder, name]);

  useEffect(() => {
    box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  const chosen = list?.find((v) => v.id === pick) ?? null;
  const restore = async () => {
    if (!chosen) return;
    setRestoring(true);
    setErr("");
    try {
      await onRestore(chosen);
      onClose();
    } catch (e) {
      setErr(`되돌리지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="이전 버전 보기"
        className="glass flex max-h-[min(640px,calc(100vh-32px))] w-[min(880px,100%)] flex-col overflow-hidden rounded-2xl outline-none"
      >
        <div className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-3">
          <div className="min-w-0 flex-auto">
            <p className="m-0 text-[15px] font-bold">이전 버전 보기</p>
            <p className="m-0 truncate text-[12px] text-ink-2">{name} · 저장할 때마다 자동으로 남아요 (최근 50개)</p>
          </div>
          <button type="button" onClick={onClose} aria-label="닫기" className="rounded-lg border-0 bg-transparent px-2 text-[18px] leading-none text-ink-2">
            ×
          </button>
        </div>
        <div className="flex min-h-0 flex-auto max-[700px]:flex-col">
          <ul aria-label="버전 목록" className="m-0 flex w-[300px] shrink-0 list-none flex-col gap-1 overflow-y-auto border-r border-[var(--line)] p-2 max-[700px]:max-h-[220px] max-[700px]:w-full max-[700px]:border-r-0 max-[700px]:border-b">
            {list === null && !err && <li className="px-2 py-3 text-[12.5px] text-ink-2">불러오는 중이에요…</li>}
            {list?.length === 0 && <li className="px-2 py-3 text-[12.5px] text-ink-2">아직 남은 버전이 없어요. 고치고 저장되면 여기에 쌓여요.</li>}
            {list?.map((v, i) => {
              const on = v.id === pick;
              const th = thumbs[v.id];
              const ai = v.tag === "ai";
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPick(v.id)}
                    className="flex w-full items-center gap-2.5 rounded-lg border-0 p-1.5 text-left"
                    style={{ background: on ? "var(--glass2)" : "transparent", outline: on ? "2px solid var(--amber)" : "none" }}
                  >
                    <span className="flex h-[45px] w-[80px] shrink-0 items-center justify-center overflow-hidden rounded bg-white" style={{ boxShadow: "0 0 0 1px var(--line)" }}>
                      {th?.url ? <img src={th.url} alt="" className="size-full object-contain" /> : <span className="text-[10px] text-[#888]">{th ? "미리보기 없음" : "…"}</span>}
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[13px] font-semibold">{whenLabel(v.at)}</span>
                      <span className="flex flex-wrap items-center gap-1">
                        <span
                          className="rounded px-1.5 text-[10.5px] font-semibold"
                          style={{ background: ai ? "var(--amber)" : "var(--chip)", color: ai ? "#2b2520" : "var(--text)" }}
                        >
                          {TAG_LABEL[v.tag] ?? v.tag}
                        </span>
                        {i === 0 && <span className="text-[10.5px] text-ink-2">가장 최근</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex min-h-0 min-w-0 flex-auto flex-col gap-3 p-4">
            <div className="flex min-h-[160px] flex-auto items-center justify-center rounded-xl bg-[var(--bg2)] p-3">
              {!chosen ? (
                <span className="text-[12.5px] text-ink-2">왼쪽에서 버전을 골라요</span>
              ) : big?.url ? (
                <img src={big.url} alt={`${whenLabel(chosen.at)} 버전 첫 장`} className="max-h-full max-w-full rounded bg-white object-contain" style={{ boxShadow: "var(--plane-shadow)" }} />
              ) : (
                <span className="text-[12.5px] text-ink-2">{big ? "미리보기를 만들 수 없어요" : "미리보기 만드는 중…"}</span>
              )}
            </div>
            {chosen && (
              <p className="m-0 text-[12.5px] text-ink-2">
                {whenLabel(chosen.at)} · {TAG_LABEL[chosen.tag] ?? chosen.tag}
                {big && big.slides > 0 ? ` · ${big.slides}장` : ""} · 되돌려도 지금 상태는 새 버전으로 남아요
              </p>
            )}
            {err && <p className="m-0 text-[12.5px]" style={{ color: "var(--red, #c0392b)" }}>{err}</p>}
            <div className="flex items-center justify-end gap-2">
              {busy && <span className="text-[12px] text-ink-2">저장 중이에요. 끝나면 되돌릴 수 있어요</span>}
              <button type="button" onClick={onClose} className="min-h-9 rounded-lg border-0 px-3" style={{ background: "var(--glass2)" }}>
                닫기
              </button>
              <button
                type="button"
                disabled={!chosen || restoring || busy}
                onClick={() => void restore()}
                className="min-h-9 rounded-lg border-0 px-3 font-semibold disabled:opacity-50"
                style={{ background: "var(--amber)", color: "#2b2520" }}
              >
                {restoring ? "되돌리는 중…" : "이 버전으로 되돌리기"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
