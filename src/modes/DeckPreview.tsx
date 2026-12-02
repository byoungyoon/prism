// The PPTX mode's read-only preview: the newest team card that has a .pptx in its work copy (the
// 발표자료.pptx first). It checks the file every 2 s and loads a change by itself. The DeckCraft
// screen is shown as is (its slide list and big slide); no editing overlay here.
import { useEffect, useRef, useState } from "react";
import { save as pickSavePath } from "@tauri-apps/plugin-dialog";
import { api, type Task } from "../lib/api";
import { isRemote } from "../lib/transport";
import { useApp } from "../store";
import { deckcraft } from "../engines/deckcraft";
import { engineAvailable } from "../engines/registry";
import { fromBase64, toBase64 } from "../engines/bytes";

const TICK_MS = 2000;
const READY_MS = 15000;
const MAIN_FILE = "발표자료.pptx";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const basename = (p: string) => p.split(/[\\/]/).pop() || p;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Deck {
  taskId: string;
  title: string;
  path: string;
  name: string;
}

/** The newest card's .pptx (undefined while looking, null when no card has one). */
function useLatestDeck(pid: string | null, tasks: Task[] | undefined): Deck | null | undefined {
  const [found, setFound] = useState<Deck | null | undefined>(undefined);
  // the cards the search reads: a change in any of them (or a new card) starts it again
  const newest = [...(tasks ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
  const key = `${pid ?? ""}|${newest.map((t) => `${t.id}:${t.updatedAt}`).join(",")}`;

  useEffect(() => {
    if (!pid) {
      setFound(null);
      return;
    }
    let alive = true;
    (async () => {
      for (const t of newest) {
        const files = await api.taskEngineFiles(pid, t.id, [".pptx"]).catch(() => []);
        const pick = files.find((f) => basename(f.path) === MAIN_FILE) ?? files[0];
        if (pick) {
          if (alive) setFound({ taskId: t.id, title: t.title, path: pick.path, name: basename(pick.path) });
          return;
        }
      }
      if (alive) setFound(null);
    })();
    return () => {
      alive = false;
    };
    // `newest` is the list `key` describes; the key is what changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return found;
}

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
  const tasks = useApp((s) => (s.projectId ? s.teams[s.projectId]?.tasks : undefined));
  const setError = useApp((s) => s.setError);
  const deck = useLatestDeck(pid, tasks);
  // whether this build ships the DeckCraft web app; undefined while checking
  const [installed, setInstalled] = useState<boolean | undefined>(undefined);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [failMsg, setFailMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let alive = true;
    engineAvailable(deckcraft).then((ok) => alive && setInstalled(ok));
    return () => {
      alive = false;
    };
  }, []);

  // the deck the frame shows (without the engine there is no frame, only the name)
  const taskId = installed === true && deck ? deck.taskId : "";
  const path = installed === true && deck ? deck.path : "";

  useEffect(() => {
    if (!pid || !taskId) return;
    const name = basename(path);
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shownStamp = ""; // stamp of the copy the frame shows now
    const win = () => frame.current?.contentWindow ?? null;

    (async () => {
      setPhase("loading");
      setFailMsg("");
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
          setPhase("failed");
          return;
        }
        await sleep(200);
      }

      // one check: has the team's copy changed since the frame last loaded it
      const tick = async (first: boolean) => {
        const w = win();
        if (!alive || !w) return;
        try {
          const stamp = await api.taskFileStamp(pid, taskId, path);
          // gone (or not made yet): keep what the frame shows
          if (stamp !== "missing" && stamp !== shownStamp) {
            const got = await api.taskFileBytes(pid, taskId, path);
            if (!alive) return;
            await deckcraft.load(w, fromBase64(got.b64), name);
            shownStamp = got.stamp;
            if (alive) setPhase("ready");
          } else if (first && stamp === "missing") {
            setFailMsg("팀원이 아직 이 파일을 만들지 않았어요. 만들면 여기에 바로 보여요.");
          }
        } catch (e) {
          // the first load failing is shown; a later hiccup (dropped link, busy engine) retries
          if (alive && first) {
            setFailMsg(messageOf(e));
            setPhase("failed");
          }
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
  }, [pid, taskId, path]);

  const save = async () => {
    if (!pid || !deck) return;
    setSaving(true);
    try {
      // the team's copy: the frame only shows it, so this is the same file
      const { b64 } = await api.taskFileBytes(pid, deck.taskId, deck.path);
      await saveDeck(deck.name, fromBase64(b64));
    } catch (e) {
      setError(`저장하지 못했어요: ${messageOf(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const body = (() => {
    if (deck === undefined) return <Center text="발표 자료를 찾는 중…" />;
    if (deck === null) return <Center text={'채팅에서 "발표 자료 만들어줘"라고 말해 보세요'} />;
    if (installed === undefined) return <Center text="미리보기를 준비하는 중…" />;
    if (installed === false) {
      return (
        <Center>
          <span className="max-w-[380px] text-[14px] leading-relaxed text-[var(--text)]">이 앱에 발표 자료 미리보기(DeckCraft)가 설치돼 있지 않아요 (설치 필요).</span>
          <span className="max-w-[380px] text-[12.5px] text-ink-2">{deck.name} · 슬라이드를 보여 줄 수 없어요. 파일은 아래 버튼으로 저장할 수 있어요.</span>
        </Center>
      );
    }
    return (
      <>
        <iframe ref={frame} src={deckcraft.url} title={`${deck.name} 미리보기`} className="block size-full border-0" />
        {phase !== "ready" && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center text-[13px] text-ink-2" style={{ background: "var(--bg1)" }}>
            {failMsg || "미리보기를 불러오는 중…"}
          </div>
        )}
      </>
    );
  })();

  return (
    <section aria-label="발표 자료 미리보기" className={`${hidden ? "hidden" : "flex"} relative min-h-0 min-w-0 flex-auto flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]`}>
      <div className="glass flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5">
        <span aria-hidden="true" className="text-[16px]">📊</span>
        <span className="min-w-0 flex-auto truncate font-mono text-[13px] font-semibold" title={deck?.path}>
          {deck ? deck.name : "발표 자료"}
        </span>
        {deck && <span className="max-w-[40%] truncate text-[12px] text-ink-2" title={deck.title}>{deck.title}</span>}
        <button
          onClick={() => void save()}
          disabled={!deck || saving}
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
