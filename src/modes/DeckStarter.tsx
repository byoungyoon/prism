// PPTX 탭의 시작 도우미: 발표 자료가 아직 없을 때 보인다. 한 줄 주제 + 장수·분위기, 또는 가지고 있는
// 문서·메모 파일로 '만들기'를 누르면 PPTX AI(자기 대화)에게 초안 만들기 지시문과 첨부가 간다.
// 보낸 뒤엔 DeckDrafting이 진행을 보여주고, 파일이 생기면 DeckPreview가 캔버스로 바꾼다.
import { useEffect, useRef, useState, type DragEvent } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "../lib/api";
import { isRemote } from "../lib/transport";
import { useApp } from "../store";
import { EXAMPLES, MOODS, SLIDE_COUNTS, isDocFile, starterPrompt, type Mood } from "./deckStart";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const inTauri = () => !isRemote && "__TAURI_INTERNALS__" in window;

const pill = (on: boolean) =>
  ({
    background: on ? "var(--navy)" : "var(--chip)",
    color: on ? "var(--me-fg)" : "var(--text)",
    border: "1px solid var(--line)",
  }) as const;

export function DeckStarter({ pid, onStarted, onImport }: { pid: string; onStarted: () => void; onImport: () => void }) {
  const setError = useApp((s) => s.setError);
  const [topic, setTopic] = useState("");
  const [slides, setSlides] = useState<number>(0);
  const [mood, setMood] = useState<Mood>("자동");
  const [files, setFiles] = useState<string[]>([]); // 첨부된 파일 (앱 첨부 폴더의 경로)
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const keep = (names: string[]) => {
    const bad = names.filter((n) => !isDocFile(n));
    setSkipped(bad.map(baseName));
    return bad;
  };

  /** 데스크톱: 끌어 놓은 파일 경로를 첨부 폴더로 복사 */
  const attachPaths = async (paths: string[]) => {
    const bad = keep(paths);
    const ok = paths.filter((p) => !bad.includes(p));
    if (!ok.length) return;
    try {
      const copied = await api.attachFiles(pid, ok);
      setFiles((f) => [...f, ...copied]);
    } catch (e) {
      setError(`파일을 붙이지 못했어요: ${messageOf(e)}`);
    }
  };

  /** 브라우저(원격)·파일 고르기: 내용을 올린다 */
  const attachBlobs = async (list: File[]) => {
    const bad = keep(list.map((f) => f.name));
    for (const f of list.filter((x) => !bad.includes(x.name))) {
      try {
        const path = await api.attachBlob(pid, f.name, f);
        setFiles((x) => [...x, path]);
      } catch (e) {
        setError(`파일을 붙이지 못했어요: ${messageOf(e)}`);
      }
    }
  };

  // 데스크톱 앱은 Finder에서 끌어 놓은 파일이 창 이벤트로 온다: 이 칸 위에 놓인 것만 받는다
  useEffect(() => {
    if (!inTauri()) return;
    const under = (p?: { x: number; y: number }) => {
      const r = box.current?.getBoundingClientRect();
      if (!r || !p || !r.width) return false;
      const x = p.x / window.devicePixelRatio;
      const y = p.y / window.devicePixelRatio;
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    let off: (() => void) | undefined;
    let gone = false;
    void getCurrentWebview()
      .onDragDropEvent((ev) => {
        const t = ev.payload.type;
        const here = under("position" in ev.payload ? ev.payload.position : undefined);
        if (t === "enter" || t === "over") setDropping(here);
        else if (t === "leave") setDropping(false);
        else if (t === "drop") {
          setDropping(false);
          if (here) void attachPaths(ev.payload.paths);
        }
      })
      .then((u) => (gone ? u() : (off = u)));
    return () => {
      gone = true;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    if (inTauri()) return; // 위의 창 이벤트가 받는다
    void attachBlobs([...e.dataTransfer.files]);
  };

  const pickFiles = () => fileInput.current?.click();

  const canMake = !busy && (topic.trim().length > 0 || files.length > 0);
  const make = async () => {
    if (!canMake) return;
    setBusy(true);
    try {
      await api.sendToDeck(pid, starterPrompt({ topic, slides, mood, files }));
      onStarted();
    } catch (e) {
      setError(`보내지 못했어요: ${messageOf(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex size-full flex-col items-center overflow-y-auto p-6 text-[var(--text)]" style={{ background: "var(--bg1)" }}>
      <form
        aria-label="발표 자료 시작 도우미"
        className="my-auto flex w-full max-w-[560px] flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <div className="flex flex-col gap-1 text-center">
          <h2 className="m-0 text-[19px] font-bold">어떤 발표 자료를 만들까요?</h2>
          <p className="m-0 text-[13px] text-ink-2">한 줄로 적거나 가지고 있는 자료를 놓으면, AI가 초안을 통째로 만들어요</p>
        </div>

        <input
          autoFocus
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="예: 10장짜리 회사 소개"
          aria-label="만들 발표 자료 한 줄 설명"
          disabled={busy}
          className="min-h-12 w-full rounded-2xl border-0 px-4 text-[15px] outline-none"
          style={{ background: "var(--bg2)", color: "var(--text)", border: "1px solid var(--line)", boxShadow: "var(--shadow-sm)" }}
        />

        <div className="flex flex-wrap justify-center gap-1.5" aria-label="예시">
          {EXAMPLES.map((t) => (
            <button key={t} type="button" onClick={() => setTopic(t)} className="min-h-8 rounded-full px-3 text-[12px]" style={pill(false)}>
              {t}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: "var(--bg2)", border: "1px solid var(--line)" }}>
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="장수">
            <span className="w-12 shrink-0 text-[12px] font-semibold text-ink-2">장수</span>
            {SLIDE_COUNTS.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={slides === n} onClick={() => setSlides(n)} className="min-h-8 rounded-full px-3 text-[12px] font-medium" style={pill(slides === n)}>
                {n ? `${n}장` : "알아서"}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="분위기">
            <span className="w-12 shrink-0 text-[12px] font-semibold text-ink-2">분위기</span>
            {MOODS.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mood === m} onClick={() => setMood(m)} className="min-h-8 rounded-full px-3 text-[12px] font-medium" style={pill(mood === m)}>
                {m === "자동" ? "알아서" : m}
              </button>
            ))}
          </div>
        </div>

        <div
          ref={box}
          role="button"
          tabIndex={0}
          aria-label="자료 파일 놓기"
          onClick={pickFiles}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              pickFiles();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={onDrop}
          className="flex cursor-pointer flex-col items-center gap-1 rounded-2xl px-4 py-5 text-center transition-colors"
          style={{ border: `1.5px dashed ${dropping ? "var(--amber)" : "var(--line)"}`, background: dropping ? "color-mix(in srgb, var(--amber) 12%, transparent)" : "transparent" }}
        >
          <span aria-hidden="true" className="text-[20px]">📄</span>
          <span className="text-[13px] font-semibold">{dropping ? "여기에 놓으면 붙어요" : "문서·메모 파일을 끌어다 놓거나 눌러서 고르세요"}</span>
          <span className="text-[11.5px] text-ink-2">txt · md · pdf · docx · hwp · xlsx 등 · 그 내용으로 초안을 만들어요</span>
        </div>

        {(files.length > 0 || skipped.length > 0) && (
          <div className="flex flex-wrap gap-1.5" aria-label="붙인 파일">
            {files.map((f) => (
              <span key={f} className="inline-flex max-w-full items-center gap-1 rounded-full py-1 pl-3 pr-1 text-[12px]" style={pill(false)}>
                <span className="truncate">{baseName(f)}</span>
                <button type="button" aria-label={`${baseName(f)} 빼기`} onClick={() => setFiles((x) => x.filter((y) => y !== f))} className="size-5 rounded-full border-0 bg-transparent text-[12px] text-ink-2">
                  ×
                </button>
              </span>
            ))}
            {skipped.length > 0 && <span className="text-[11.5px] text-[var(--amber)]">못 쓰는 파일이라 뺐어요: {skipped.join(", ")}</span>}
          </div>
        )}

        <button type="submit" disabled={!canMake} className="min-h-12 rounded-full border-0 text-[15px] font-bold disabled:opacity-45" style={{ background: "var(--amber)", color: "#2B2520" }}>
          {busy ? "보내는 중…" : "만들기"}
        </button>
        <button type="button" onClick={onImport} className="self-center border-0 bg-transparent text-[12.5px] text-ink-2 underline">
          이미 만든 pptx가 있으면 불러오기
        </button>
      </form>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={EXTS_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          void attachBlobs(list);
        }}
      />
    </div>
  );
}

const EXTS_ACCEPT = ".txt,.md,.markdown,.pdf,.docx,.doc,.hwp,.csv,.xlsx,.pptx,.rtf,.html,.json,.png,.jpg,.jpeg";

/** 초안을 만드는 동안: PPTX AI가 일하는 모습과 지난 시간. 파일이 생기면 DeckPreview가 캔버스로 바꾼다 */
export function DeckDrafting({ pid, since, onBack }: { pid: string; since: number; onBack: () => void }) {
  const team = useApp((s) => s.teams[pid]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ai = team?.deck ?? null;
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  const elapsed = sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`;
  // 시작한 뒤 AI가 남긴 마지막 말 (무엇을 하는지, 또는 왜 멈췄는지)
  const last = [...(team?.deckChat ?? [])].reverse().find((m) => m.kind === "lead" && m.at >= since - 1000);
  const stuck = ai?.stuck;
  // AI가 일을 마쳤는데(대기) 파일이 아직 없다: 대화를 보라고 알린다
  const idle = !!ai && ai.status === "wait" && !!last && sec > 5;
  const steps = ["자료 읽기", "구성 정하기", "슬라이드 만들기", "저장"];
  const step = Math.min(steps.length - 1, Math.floor(sec / 25));

  return (
    <div className="flex size-full flex-col items-center justify-center gap-4 p-6 text-center text-[var(--text)]" style={{ background: "var(--bg1)" }} role="status" aria-label="초안 만드는 중">
      {!stuck && !idle && <span aria-hidden="true" className="size-10 animate-spin rounded-full" style={{ border: "3px solid var(--line)", borderTopColor: "var(--amber)" }} />}
      <div className="flex flex-col gap-1">
        <span className="text-[16px] font-bold">{stuck ? "AI가 멈췄어요" : idle ? "AI가 답을 남겼어요" : "AI가 초안을 만들고 있어요"}</span>
        <span className="text-[12.5px] text-ink-2">
          {stuck ? stuck : idle ? "아직 발표 자료가 저장되지 않았어요. 왼쪽 대화에서 AI의 말을 확인해 주세요" : `${elapsed} 지남 · 보통 1~3분 걸려요. 다 되면 여기에 바로 보여요`}
        </span>
      </div>
      {!stuck && !idle && (
        <ol className="m-0 flex list-none flex-wrap justify-center gap-1.5 p-0" aria-label="진행 단계">
          {steps.map((s, i) => (
            <li key={s} className="rounded-full px-3 py-1 text-[11.5px] font-medium" style={i <= step ? { background: "var(--amber)", color: "#2B2520" } : { background: "var(--chip)", color: "var(--text)", opacity: 0.6 }}>
              {s}
            </li>
          ))}
        </ol>
      )}
      {last?.text && <p className="m-0 max-w-[420px] truncate text-[12px] text-ink-2" title={last.text}>“{last.text.replace(/\s+/g, " ").slice(0, 120)}”</p>}
      <button type="button" onClick={onBack} className="min-h-9 rounded-full px-4 text-[12.5px] font-semibold" style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--line)" }}>
        {stuck || idle ? "다시 시작하기" : "처음 화면으로"}
      </button>
    </div>
  );
}
