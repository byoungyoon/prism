// A card's results, opened from the 작업 보드: 미리보기 · 바뀐 내용 · 편집 열기, and for a finished card
// "이어서 시키기". It opens as a window over the app, since the board's column is too narrow for a preview.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../store";
import { api, type FileStat, type Project, type Task, type TeamSnapshot } from "../lib/api";
import { ENGINE_EXTS, engineAvailable, engineFor } from "../engines/registry";
import type { EngineDef } from "../engines/types";
import { useEngineEdit } from "../engines/editing";
import { EngineFileCard } from "../engines/EngineFileCard";
import { catName } from "./critters/pixel/coats";

export type ResultView = "preview" | "diff" | "edit";

const VIEWS: { id: ResultView; label: string }[] = [
  { id: "preview", label: "미리보기" },
  { id: "diff", label: "바뀐 내용" },
  { id: "edit", label: "편집 열기" },
];

const isPreviewable = (p: string) => /\.(html?|svg)$/i.test(p);

type EngineRow = { path: string; engine: EngineDef };
type Results = {
  /** committed files an outside editor doesn't open */
  plain: FileStat[];
  previews: FileStat[];
  /** files an editor opens: the committed ones and those still only in the member's folder */
  engines: EngineRow[];
  error: boolean;
};

/** What the card left behind; null while it's being read. Read again when the card changes. */
function useResults(pid: string, task: Task): Results | null {
  const [results, setResults] = useState<Results | null>(null);
  useEffect(() => {
    let alive = true;
    setResults(null);
    void Promise.all([api.taskFiles(pid, task.id).catch(() => null), api.taskEngineFiles(pid, task.id, ENGINE_EXTS).catch(() => [])]).then(([files, live]) => {
      if (!alive) return;
      const engines = new Map<string, EngineRow>();
      for (const f of [...(files ?? []), ...live]) {
        const engine = engineFor(f.path);
        if (engine) engines.set(f.path, { path: f.path, engine });
      }
      const plain = (files ?? []).filter((f) => !engineFor(f.path));
      setResults({ plain, previews: plain.filter((f) => isPreviewable(f.path)), engines: [...engines.values()], error: files === null });
    });
    return () => {
      alive = false;
    };
  }, [pid, task.id, task.stage, task.updatedAt]);
  return results;
}

/** Which of the three there is something to show for */
const viewsOf = (r: Results) => VIEWS.filter((v) => (v.id === "preview" ? r.previews : v.id === "diff" ? r.plain : r.engines).length > 0);

/** The small text links under a card waiting to be applied. Nothing to show: nothing at all. */
export function ResultLinks({ project, team, task }: { project: Project; team: TeamSnapshot; task: Task }) {
  const results = useResults(project.id, task);
  const openEdit = useEngineEdit((s) => s.open);
  const [view, setView] = useState<ResultView | null>(null);
  const views = results ? viewsOf(results) : [];
  if (!views.length) return null;

  const pick = async (v: ResultView) => {
    // one file and its editor is there: straight to the editing screen
    const only = v === "edit" && results!.engines.length === 1 ? results!.engines[0] : null;
    if (only && (await engineAvailable(only.engine))) openEdit({ projectId: project.id, taskId: task.id, path: only.path, engine: only.engine });
    else setView(v);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-2">
      {views.map((v, i) => (
        <span key={v.id} className="flex items-center gap-x-1.5">
          {i > 0 && <span aria-hidden="true">·</span>}
          <button onClick={() => void pick(v.id)} aria-label={`${task.id} ${v.label}`} className="min-h-7 cursor-pointer border-0 bg-transparent p-0 text-[12px] text-ink-2 underline hover:text-[var(--text)]">
            {v.label}
          </button>
        </span>
      ))}
      {view && <ResultWindow project={project} team={team} task={task} start={view} onClose={() => setView(null)} />}
    </div>
  );
}

/** `start`: the view it opens on (left out: a finished card, with its report and 이어서 시키기) */
export function ResultWindow({ project, team, task, start, onClose }: { project: Project; team: TeamSnapshot; task: Task; start?: ResultView; onClose: () => void }) {
  const results = useResults(project.id, task);
  const [view, setView] = useState<ResultView | null>(start ?? null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.isComposing && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const views = results ? viewsOf(results) : [];
  const finished = task.stage === "done" || task.stage === "failed";

  return createPortal(
    <div className="fixed inset-0 z-[52] flex items-center justify-center p-4 max-[820px]:p-2" style={{ background: "rgba(20,14,8,0.4)" }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`${task.id} 결과`} className="flex max-h-full w-full max-w-[720px] flex-col overflow-hidden rounded-2xl" style={{ background: "var(--bg2)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)" }}>
        <div className="flex shrink-0 items-start gap-2 px-4 py-3" style={{ borderBottom: "1px solid var(--line)" }}>
          <h2 className="m-0 min-w-0 flex-auto text-[14px] leading-snug font-semibold">
            <span className="mr-2 font-mono text-[12px] text-ink-2">{task.id}</span>
            {task.title}
          </h2>
          <button autoFocus onClick={onClose} aria-label="결과 창 닫기" className="size-7 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0 text-ink-2 hover:bg-[var(--chip)]">
            ✕
          </button>
        </div>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-3">
          {!start && task.summary && <p className="m-0 text-[13px] leading-relaxed break-words whitespace-pre-wrap select-text">{task.summary}</p>}
          {!results && <span className="text-[12px] text-ink-2">결과 불러오는 중…</span>}
          {results && !views.length && <span className="text-[12px] text-ink-2">{results.error ? "이 카드는 열어 볼 수 있는 결과 파일이 없어요." : "바뀐 파일이 없어요."}</span>}
          {views.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {views.map((v) => (
                <button key={v.id} onClick={() => setView(view === v.id ? null : v.id)} aria-pressed={view === v.id} className="min-h-8 cursor-pointer rounded-full border-0 px-3.5 text-[12.5px] font-semibold" style={view === v.id ? { background: "var(--navy)", color: "var(--me-fg)" } : { background: "var(--chip)", color: "var(--text)" }}>
                  {v.label}
                </button>
              ))}
            </div>
          )}
          {results && view === "edit" && <EditList pid={project.id} taskId={task.id} rows={results.engines} onOpened={onClose} />}
          {results && (view === "preview" || view === "diff") && <FileView key={view} pid={project.id} taskId={task.id} kind={view} files={view === "preview" ? results.previews : results.plain} />}
          {finished && <FollowUp project={project} team={team} task={task} />}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The files an editor opens. Without the editor, the card says so and offers a plain look. */
function EditList({ pid, taskId, rows, onOpened }: { pid: string; taskId: string; rows: EngineRow[]; onOpened: () => void }) {
  const openEdit = useEngineEdit((s) => s.open);
  const [raw, setRaw] = useState<string | null>(null);
  return (
    <>
      {rows.map((f) => (
        <EngineFileCard
          key={f.path}
          engine={f.engine}
          path={f.path}
          onOpen={() => {
            openEdit({ projectId: pid, taskId, path: f.path, engine: f.engine });
            onOpened();
          }}
          onView={() => setRaw(f.path)}
        />
      ))}
      {raw && <FileView key={raw} pid={pid} taskId={taskId} kind="diff" files={[{ path: raw, added: -1, removed: -1 }]} />}
    </>
  );
}

/** One file at a time: its preview or what changed in it, with the others a tap away. */
function FileView({ pid, taskId, kind, files }: { pid: string; taskId: string; kind: "preview" | "diff"; files: FileStat[] }) {
  const [picked, setPicked] = useState(files[0]?.path);
  const [content, setContent] = useState<{ path: string; text: string; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!picked) return;
    let alive = true;
    setContent(null);
    (kind === "preview" ? api.taskFile(pid, taskId, picked) : api.taskDiff(pid, taskId, picked))
      .then((text) => alive && setContent({ path: picked, text }))
      .catch((e) => alive && setContent({ path: picked, text: String(e), failed: true }));
    return () => {
      alive = false;
    };
  }, [pid, taskId, kind, picked]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
        {files.map((f) => {
          const on = f.path === picked;
          return (
            <button key={f.path} onClick={() => setPicked(f.path)} aria-pressed={on} title={f.path} className="flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border-0 px-2.5 font-mono text-[11.5px]" style={{ background: on ? "var(--navy)" : "var(--chip)", color: on ? "var(--me-fg)" : "var(--text)" }}>
              <span className="max-w-[260px] truncate max-[820px]:max-w-[55vw]">{f.path}</span>
              {f.added >= 0 && (
                <span className="opacity-80">
                  +{f.added} −{f.removed}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {!content && <span className="text-[12px] text-ink-2">불러오는 중…</span>}
      {content?.failed && <span className="text-[12px]" style={{ color: "var(--block-ink)" }}>열지 못했어요: {content.text}</span>}
      {content && !content.failed && kind === "preview" && (
        // sandboxed: scripts run, but no access to the app
        <iframe title={`${content.path} 미리보기`} srcDoc={content.text} sandbox="allow-scripts" className="block h-[360px] w-full shrink-0 rounded-xl border-0 bg-white" />
      )}
      {content && !content.failed && kind === "diff" && (
        <pre className="m-0 max-h-80 shrink-0 overflow-auto rounded-xl p-3 font-mono text-[11.5px] leading-relaxed select-text" style={{ background: "var(--term-bg)", color: "#e8dfd2" }}>
          {content.text.split("\n").map((l, i) => (
            <div key={i} style={{ color: l.startsWith("+") && !l.startsWith("+++") ? "#9cc9a6" : l.startsWith("-") && !l.startsWith("---") ? "#ec8b77" : l.startsWith("@@") ? "#aebde3" : undefined }}>
              {l || " "}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

/** The newest card in this one's line of work: more work goes there, so one in progress isn't overtaken. */
function newestOf(task: Task, tasks: Task[]) {
  const line = new Set([task.id]);
  let newest = task;
  for (const t of [...tasks].sort((a, b) => a.createdAt - b.createdAt)) {
    if (t.followOf && line.has(t.followOf)) {
      line.add(t.id);
      if (t.createdAt >= newest.createdAt) newest = t;
    }
  }
  return newest;
}

/** "이어서 시키기": hand more work on this card to whoever did it. */
function FollowUp({ project, team, task }: { project: Project; team: TeamSnapshot; task: Task }) {
  const setError = useApp((s) => s.setError);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const target = newestOf(task, team.tasks);
  const doer = team.agents.find((a) => a.id === target.assignee);
  const note = "m-0 pt-2 text-[12px] text-ink-2";
  const line = { borderTop: "1px solid var(--line)" };

  if (sent) return <p role="status" className={note} style={line}>맡겼어요. 진행 상황은 작업 보드에서 볼 수 있어요.</p>;
  if (!doer) return <p className={note} style={line}>이 일을 한 팀원이 지금은 팀에 없어요. 이어서 할 일은 왼쪽 채팅에서 총괄에게 말해 주세요.</p>;
  if (target.stage === "queued") return <p className={note} style={line}>이어서 맡긴 {target.id}가 아직 시작 전이에요.</p>;

  const who = catName(doer);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await api.followUp(project.id, target.id, t);
      setSent(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 pt-3" style={line}>
      <input
        aria-label={`${who}에게 이어서 시킬 일`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void send()}
        placeholder={`${who}에게 이어서 시킬 일 (예: 버튼 색을 파란색으로)`}
        className="glass-soft min-h-9 min-w-0 flex-[1_1_220px] rounded-xl border-0 px-3 text-[13px] outline-none"
      />
      <button onClick={() => void send()} disabled={!text.trim() || busy} className="min-h-9 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[12.5px] font-semibold disabled:opacity-50" style={{ background: "var(--amber)", color: "#2B2520" }}>
        {busy ? "보내는 중…" : "이어서 시키기"}
      </button>
    </div>
  );
}
