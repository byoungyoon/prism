// The PPTX mode's read-only preview: the 총괄 folder's fixed file 발표자료.pptx (the AI makes and
// edits it there). It checks the file's stamp every 1.5 s and reloads the deck when it changed. The
// DeckCraft screen is shown as is (its slide list and big slide); no editing overlay here.
import { useEffect, useRef, useState } from "react";
import { save as pickSavePath } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/api";
import { isRemote } from "../lib/transport";
import { useApp } from "../store";
import { deckcraft } from "../engines/deckcraft";
import { engineAvailable } from "../engines/registry";
import { fromBase64, toBase64 } from "../engines/bytes";
import { DeckRegion } from "./DeckRegion";

const TICK_MS = 1500;
const READY_MS = 15000;
const MAIN_FILE = "발표자료.pptx";
const EMPTY_TEXT = '왼쪽 대화창에 "회사 소개 발표 자료 5장 만들어줘"처럼 말해 보세요';
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Status = "loading" | "empty" | "ready" | "failed";

/** Desktop: the person picks the place; the web build (and a desktop write that fails) downloads. */
async function saveDeck(name: string, bytes: Uint8Array): Promise<void> {
  if (!isRemote && "__TAURI_INTERNALS__" in window) {
    const path = await pickSavePath({ defaultPath: name, filters: [{ name: "PowerPoint", extensions: ["pptx"] }] });
    if (!path) return;
    await api.writeFileBytes(path, toBase64(bytes));
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: PPTX_MIME }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DeckPreview({ hidden = false }: { hidden?: boolean }) {
  const pid = useApp((s) => s.projectId);
  const setError = useApp((s) => s.setError);
  // whether this build ships the DeckCraft web app; undefined while checking
  const [installed, setInstalled] = useState<boolean | undefined>(undefined);
  const [status, setStatus] = useState<Status>("loading");
  const [failMsg, setFailMsg] = useState("");
  const [saving, setSaving] = useState(false);
  // 영역 지정: 켜면 미리보기 위를 드래그해 영역을 골라 총괄에게 시킨다 (DeckRegion)
  const [region, setRegion] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let alive = true;
    engineAvailable(deckcraft).then((ok) => alive && setInstalled(ok));
    return () => {
      alive = false;
    };
  }, []);

  // the frame shows the file; a change in its stamp reloads it
  useEffect(() => {
    if (!pid || installed !== true) return;
    let alive = true;
    let busy = false; // one check (or load) at a time: a slow load must not overlap the next tick
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shownStamp = ""; // stamp of the copy the frame shows now
    const win = () => frame.current?.contentWindow ?? null;
    setStatus("loading");
    setFailMsg("");

    (async () => {
      // the frame starts on its own: wait for the engine's API on it
      const t0 = Date.now();
      for (;;) {
        if (!alive) return;
        const w = win();
        let ok = false;
        try {
          ok = !!w && deckcraft.ready(w);
        } catch {
          ok = false;
        }
        if (ok) break;
        if (Date.now() - t0 > READY_MS) {
          setFailMsg("미리보기가 제때 열리지 않았어요. 잠시 뒤에 다시 열어 보세요.");
          setStatus("failed");
          return;
        }
        await sleep(200);
      }

      const tick = async (first: boolean) => {
        const w = win();
        if (!alive || !w || busy) return;
        busy = true;
        try {
          const stamp = await api.leadFileStamp(pid, MAIN_FILE);
          if (!alive) return;
          if (stamp === "missing") {
            // not made yet (or removed): nothing shown → the hint; a deck already shown stays
            if (!shownStamp) setStatus("empty");
            return;
          }
          if (stamp !== shownStamp) {
            const got = await api.leadFileBytes(pid, MAIN_FILE);
            if (!alive) return;
            await deckcraft.load(w, fromBase64(got.b64), MAIN_FILE);
            shownStamp = got.stamp;
            setStatus("ready");
          }
        } catch (e) {
          // the first load failing is shown; a later hiccup (dropped link, busy engine) retries
          if (alive && first) {
            setFailMsg(messageOf(e));
            setStatus("failed");
          }
        } finally {
          busy = false;
        }
      };

      await tick(true);
      const loop = async () => {
        await tick(false);
        if (alive) timer = setTimeout(loop, TICK_MS);
      };
      if (alive) timer = setTimeout(loop, TICK_MS);
    })();

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pid, installed]);

  const save = async () => {
    if (!pid) return;
    if (status === "empty") {
      setError("아직 발표 자료가 없어요. 왼쪽 대화창에서 먼저 만들어 달라고 해 보세요");
      return;
    }
    setSaving(true);
    try {
      // the same bytes the frame shows (the 총괄 folder's copy)
      const { b64 } = await api.leadFileBytes(pid, MAIN_FILE);
      await saveDeck(MAIN_FILE, fromBase64(b64));
    } catch (e) {
      setError(`저장하지 못했어요: ${messageOf(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const body = (() => {
    if (!pid) return <Center text="팀이 있으면 여기에 발표 자료가 보여요" />;
    if (installed === undefined) return <Center text="미리보기를 준비하는 중…" />;
    if (installed === false) {
      return (
        <Center>
          <span className="max-w-[380px] text-[14px] leading-relaxed text-[var(--text)]">이 앱에 발표 자료 미리보기(DeckCraft)가 설치돼 있지 않아요 (설치 필요).</span>
          <span className="max-w-[380px] text-[12.5px] text-ink-2">{MAIN_FILE} · 슬라이드를 보여 줄 수 없어요. 파일은 아래 버튼으로 저장할 수 있어요.</span>
        </Center>
      );
    }
    return (
      <>
        <iframe ref={frame} src={deckcraft.url} title={`${MAIN_FILE} 미리보기`} className="block size-full border-0" />
        <DeckRegion frame={frame} on={region && status === "ready" && !hidden} onOff={() => setRegion(false)} />
        {status !== "ready" && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center text-[14px] leading-relaxed text-ink-2" style={{ background: "var(--bg1)" }}>
            {status === "empty" ? EMPTY_TEXT : status === "failed" ? failMsg : "미리보기를 불러오는 중…"}
          </div>
        )}
      </>
    );
  })();

  return (
    <section aria-label="발표 자료 미리보기" className={`${hidden ? "hidden" : "flex"} relative min-h-0 min-w-0 flex-auto flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]`}>
      <div className="glass flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5">
        <span aria-hidden="true" className="text-[16px]">📊</span>
        <span className="min-w-0 flex-auto truncate font-mono text-[13px] font-semibold" title={`총괄 폴더의 ${MAIN_FILE}`}>
          {MAIN_FILE}
        </span>
        {installed && status === "ready" && (
          <button
            onClick={() => setRegion((r) => !r)}
            aria-pressed={region}
            title="미리보기 위를 드래그해 고친 영역을 총괄에게 알려 줘요"
            className="min-h-8 shrink-0 rounded-full px-3.5 text-[12.5px] font-semibold"
            style={region ? { background: "var(--navy)", color: "var(--me-fg)", border: "1px solid var(--navy)" } : { background: "transparent", color: "var(--text)", border: "1px solid var(--line)" }}
          >
            {region ? "영역 지정 끄기" : "영역 지정"}
          </button>
        )}
        <button
          onClick={() => void save()}
          disabled={!pid || saving}
          className="min-h-8 shrink-0 rounded-full border-0 px-3.5 text-[12.5px] font-semibold disabled:opacity-50"
          style={{ background: "var(--amber)", color: "#2B2520" }}
        >
          {saving ? "저장하는 중…" : "pptx로 저장"}
        </button>
      </div>
      <div className="relative min-h-0 flex-auto overflow-hidden rounded-2xl bg-white" style={{ border: "1px solid var(--glass-border)" }}>
        {body}
      </div>
    </section>
  );
}

function Center({ text, children }: { text?: string; children?: React.ReactNode }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-[14px] text-[var(--text)]" style={{ background: "var(--bg1)" }}>
      {text ? <span className="text-ink-2">{text}</span> : children}
    </div>
  );
}
