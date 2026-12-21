import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent } from "react";
import { OlderButton, useRecent } from "../lib/recent";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "../lib/api";
import { isRemote } from "../lib/transport";
import { AnimatePresence, motion } from "motion/react";
import { isLive, useApp } from "../store";
import type { BranchList, ChatMsg, PresetName, Project, TeamSnapshot } from "../lib/api";
import { STATUS } from "../data/types";
import { ArrowUp, Branch, ChevronDown, Gear, Power, Tower } from "./icons";
import { modelLabel } from "../data/models";
import { LiveWork } from "./LiveWork";
import { ChatFilter, FoldCard, firstLine, type ChatView } from "./ReportFold";
import { WorkCard } from "./WorkCard";
import { NoticeLine } from "./NoticeLine";
import { firstMentions, isBlip, workGroups } from "../lib/chatFlow";
import { newCardTest } from "../lib/newCard";
import { PermissionAsks } from "./PermissionAsks";
import { MergeGroup, ReportMerge, batchedIds, redoOf } from "./MergeActions";
import { Markdown } from "./Markdown";
import { catName } from "./critters/pixel/coats";
import { splitRegionNote } from "../modes/deckRegionNote";
import { runChatCommand } from "../lib/commandRun";
import { CommandMenu, CommandNoteLine, useCommandMenu } from "./CommandMenu";

const bubbleIn = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97 },
  transition: { type: "spring" as const, stiffness: 260, damping: 28 },
};

function Chips({ ids, team, onPick }: { ids: string[]; team: TeamSnapshot; onPick: (id: string) => void }) {
  const selectedCard = useApp((s) => s.selectedCard);
  const known = ids.map((id) => team.tasks.find((t) => t.id === id)).filter((t) => t != null);
  if (!known.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {known.map((t) => (
        <button
          key={t.id}
          onClick={() => onPick(t.id)}
          className="flex min-h-7 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors"
          style={{ background: "var(--chip)", border: `1px solid ${t.id === selectedCard ? "var(--navy)" : "transparent"}` }}
        >
          <span className="font-mono font-medium">{t.id}</span>
          {t.title}
        </button>
      ))}
    </div>
  );
}

export function EscalationCard({ m, team, projectId }: { m: ChatMsg; team: TeamSnapshot; projectId: string }) {
  const answerEscalation = useApp((s) => s.answerEscalation);
  const answer = (id: number, text: string) => answerEscalation(id, text, projectId);
  const [draft, setDraft] = useState("");
  const e = m.escalation!;
  const path = e.path.map((id) => (() => { const a = team.agents.find((x) => x.id === id); return a ? catName(a) : id; })()).join(" → ");
  const done = e.answer != null;
  return (
    <div
      data-critter-anchor={done ? undefined : `ask:${projectId}:${e.agentId}`}
      className="flex flex-col gap-2.5 rounded-[14px] px-[13px] py-3"
      style={done ? { background: "var(--glass2)", border: "1px solid var(--line)", opacity: 0.75 } : { background: "var(--block-bg)", border: "1px solid var(--block)" }}
    >
      <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: done ? "var(--text2)" : "var(--block-ink)" }}>
        <span className={`${done ? "" : "s-block"} size-[7px] rounded-full`} style={{ background: done ? "var(--done)" : "var(--block)" }} />
        {done ? "답함" : "막힘"} · {path}
      </span>
      <span className="leading-[1.55] whitespace-pre-wrap select-text">
        {e.taskId && <span className="font-mono font-medium">{e.taskId} </span>}
        {m.text}
      </span>
      {done ? (
        <span className="text-xs text-ink-2">→ {e.answer}</span>
      ) : (
        <>
          {e.options.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {e.options.map((o, j) => (
                <button
                  key={o}
                  onClick={() => answer(m.id, o)}
                  className="min-h-8 rounded-full px-3 text-[12.5px]"
                  style={j === 0 ? { border: 0, background: "var(--amber)", color: "#2B2520", fontWeight: 600 } : { border: "1px solid var(--line)", background: "var(--glass2)" }}
                >
                  {o}
                </button>
              ))}
            </div>
          )}
          <label className="flex items-center gap-1.5">
            <span className="sr-only">직접 답하기</span>
            <input
              value={draft}
              onChange={(ev) => setDraft(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" && !ev.nativeEvent.isComposing && draft.trim()) {
                  answer(m.id, draft.trim());
                  setDraft("");
                }
              }}
              placeholder="직접 답하기…"
              className="min-h-8 min-w-0 flex-auto rounded-full px-3 text-[12.5px] outline-none"
              style={{ background: "var(--glass2)", border: "1px solid var(--line)" }}
            />
          </label>
        </>
      )}
    </div>
  );
}

export const ATTACH_MARK = "\n첨부 파일: ";
export const baseName = (p: string) => p.split(/[\\/]/).pop()!.replace(/^\d{10,}-/, "");
export const isImage = (p: string) => /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i.test(p);

/** "text\n첨부 파일: a, b" → text + file chips */
export function MyMessage({ text }: { text: string }) {
  const [full, files] = text.includes(ATTACH_MARK) ? [text.split(ATTACH_MARK)[0], text.split(ATTACH_MARK)[1].split(", ")] : [text, []];
  // a PPTX region order: the order, and the region lines folded into one chip
  const region = splitRegionNote(full);
  const body = region ? region.order : full;
  return (
    <>
      {body}
      {region && <RegionChip count={region.count} slides={region.slides} detail={region.detail} />}
      {files.length > 0 && (
        <span className="mt-1.5 flex flex-wrap gap-1">
          {files.map((f) => (
            <span key={f} title={f} className="rounded-md px-1.5 py-0.5 text-[11px]" style={{ background: "rgba(255,255,255,0.18)" }}>
              {isImage(f) ? "🖼" : "📄"} {baseName(f)}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

/** '📍영역 2개 (4장)': opens to the lines the AI got */
function RegionChip({ count, slides, detail }: { count: number; slides: string; detail: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="mt-1.5 flex flex-col items-start gap-1">
      <button
        type="button"
        aria-expanded={open}
        title={open ? "접기" : "AI에게 같이 간 영역 정보 보기"}
        onClick={() => setOpen((o) => !o)}
        className="rounded-md border-0 px-1.5 py-0.5 text-[11px]"
        style={{ background: "rgba(255,255,255,0.18)", color: "inherit" }}
      >
        📍영역 {count}개{slides ? ` (${slides})` : ""} {open ? "▴" : "▾"}
      </button>
      {open && <span className="text-[11px] leading-snug opacity-85">{detail}</span>}
    </span>
  );
}

const PRESETS: { id: PresetName; label: string; note: string }[] = [
  { id: "save", label: "절약", note: "가벼운 AI 위주 · 작은 수정에 좋아요" },
  { id: "bal", label: "균형", note: "판단은 똑똑한 AI, 실행은 가벼운 AI" },
  { id: "power", label: "파워", note: "품질 최우선 · 사용량이 빨리 줄어요" },
];

/** The team's preset as a small pill that opens a menu (styled like the app, not the OS). */
function PresetMenu({ project }: { project: Project }) {
  const setPreset = useApp((s) => s.setPreset);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const preset = project.team.preset;
  const cur = PRESETS.find((p) => p.id === preset);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="mr-0.5">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${project.name} 추천 설정: ${cur?.label ?? "직접 설정"}`}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-7 items-center gap-1 rounded-full border-0 pr-2 pl-2.5 text-[12px] font-medium transition-colors"
        style={{ background: open ? "var(--amber)" : "var(--chip)", color: open ? "#2B2520" : "var(--text)" }}
      >
        {cur?.label ?? "직접 설정"}
        <ChevronDown size={12} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 160ms" }} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="추천 설정"
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="absolute top-[calc(100%+6px)] right-0 z-30 flex w-[200px] origin-top-right flex-col gap-0.5 rounded-xl p-1"
            style={{ background: "color-mix(in srgb, var(--bg2) 96%, transparent)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)" }}
          >
            {PRESETS.map((p) => {
              const on = p.id === preset;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  onClick={() => {
                    if (!on) void setPreset(p.id, project.id);
                    setOpen(false);
                  }}
                  className="flex items-start gap-2 rounded-lg border-0 px-2.5 py-2 text-left hover:bg-[var(--chip)]"
                  style={{ background: on ? "var(--glass2)" : "transparent" }}
                >
                  <span
                    className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-full"
                    style={{ border: `1.5px solid ${on ? "var(--amber)" : "color-mix(in srgb, var(--text) 30%, transparent)"}` }}
                  >
                    {on && <span className="size-1.5 rounded-full" style={{ background: "var(--amber)" }} />}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[12.5px] font-semibold">{p.label}</span>
                    <span className="text-[11px] leading-snug text-ink-2">{p.note}</span>
                  </span>
                </button>
              );
            })}
            <span className="px-2.5 pt-1 pb-1.5 text-[10.5px] text-ink-2">이후에 출근하는 AI부터 적용돼요</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The git branch the team works on, next to the project name — click to put the team on another
 *  (or a new) branch. Safe mode: the team's own branch in its copy of the project; PRs go from it. */
export function BranchTag({ team }: { team?: TeamSnapshot }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<BranchList | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState("");
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open || !team) return;
    setMsg(null);
    setList(null);
    void api.teamBranches(team.projectId).then(setList).catch((e) => setMsg(e instanceof Error ? e.message : String(e)));
    const outside = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", esc);
    };
  }, [open, team]);

  if (!team?.branch) return null;
  const safe = !!team.home;
  const name = team.branch;

  const choose = async (branch: string, create: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      await api.setTeamBranch(team.projectId, branch, create);
      setFresh("");
      setOpen(false);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    // not `relative`: the menu opens against the header around it, so it fits the panel
    <span ref={ref} className="flex max-w-[65%] min-w-0 shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          safe
            ? `팀 전용 브랜치예요 ('${team.home}'에서 시작). 원래 폴더는 그대로고, PR은 총괄에게 "PR 올려줘"라고 하면 돼요. 눌러서 바꿔요`
            : `원래 폴더의 '${team.branch}' 브랜치에서 바로 일해요. 눌러서 바꿔요`
        }
        className="flex min-w-0 items-center gap-1 rounded-md border-0 px-1.5 py-px font-mono text-[11px] font-normal text-ink-2 hover:text-[var(--text)]"
        style={{ background: open ? "var(--tile)" : "var(--chip)", outline: open ? "1px solid var(--amber)" : undefined }}
      >
        <Branch size={11} className="shrink-0" />
        <span className="truncate">{name}</span>
        <ChevronDown size={10} className="shrink-0" />
      </button>
      {open && (
        <span
          role="menu"
          className="absolute top-[calc(100%-4px)] right-3 left-3 z-40 flex max-w-[340px] flex-col gap-1 rounded-xl p-1.5 text-[12.5px] font-normal"
          style={{ background: "color-mix(in srgb, var(--bg2) 97%, transparent)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
        >
          <span className="px-2 pt-1 pb-0.5 text-[11.5px] leading-snug text-ink-2">
            {safe ? `팀이 이 브랜치에서 일해요. 원래 폴더는 그대로예요. 새 브랜치는 '${team.home}'에서 시작해요.` : "원래 폴더를 이 브랜치로 바꿔요."}
          </span>
          {!list && !msg && <span className="px-2 py-1 text-ink-2">불러오는 중…</span>}
          <span className="flex max-h-48 flex-col overflow-y-auto">
            {list?.list.map((b) => {
              const on = b === list.current;
              return (
                <button
                  key={b}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => !on && void choose(b, false)}
                  className="flex items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left font-mono text-[12px] hover:bg-[var(--chip)] disabled:opacity-60"
                  style={{ background: on ? "var(--glass2)" : "transparent" }}
                >
                  <span className="w-3 shrink-0 text-center" style={{ color: "var(--amber)" }}>
                    {on ? "●" : ""}
                  </span>
                  <span className="truncate">{b}</span>
                </button>
              );
            })}
          </span>
          <span className="flex items-center gap-1.5 border-t px-1 pt-1.5" style={{ borderColor: "var(--line)" }}>
            <input
              value={fresh}
              onChange={(e) => setFresh(e.target.value.replace(/\s/g, "-"))}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter" && fresh.trim()) void choose(fresh.trim(), true);
              }}
              placeholder={`새 브랜치 (${safe ? team.home : name}에서)`}
              aria-label="새 브랜치 이름"
              className="min-h-7 min-w-0 flex-auto rounded-lg px-2 font-mono text-[12px] outline-none"
              style={{ background: "var(--tile)", border: "1px solid var(--line)" }}
            />
            <button
              type="button"
              onClick={() => fresh.trim() && void choose(fresh.trim(), true)}
              disabled={!fresh.trim() || busy}
              className="min-h-7 shrink-0 rounded-lg border-0 px-2.5 text-[12px] font-semibold disabled:opacity-50"
              style={{ background: "var(--amber)", color: "#2B2520" }}
            >
              만들기
            </button>
          </span>
          {msg && (
            <span className="px-2 pb-1 text-[12px] leading-snug" style={{ color: "var(--block-ink)" }}>
              {msg}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

/** "총괄 대화 새로 시작": the 총괄 hands over to a fresh conversation (lighter on tokens). */
function RenewLead({ projectId, className, label }: { projectId: string; className?: string; label?: string }) {
  const setError = useApp((s) => s.setError);
  const [busy, setBusy] = useState(false);
  const renew = async () => {
    setBusy(true);
    try {
      await api.renewLead(projectId);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={() => void renew()}
      disabled={busy}
      aria-label="총괄 대화 새로 시작"
      title="총괄 대화 새로 시작 · 총괄이 인수인계 메모를 쓰고 새 대화로 이어가요 (카드·팀원은 그대로)"
      className={className}
    >
      {busy ? "…" : (label ?? "↻")}
    </button>
  );
}

/** The chat has grown long: say so, and offer a fresh start. */
const LONG_CHAT = 40;
function LongChatBar({ projectId }: { projectId: string }) {
  return (
    <div role="status" className="mx-3 mt-2 flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]" style={{ background: "var(--chip)" }}>
      <span className="min-w-0 flex-auto">대화가 길어졌어요. 새로 시작하면 가벼워져요.</span>
      <RenewLead projectId={projectId} label="새로 시작" className="shrink-0 rounded-full border-0 px-3 py-1 text-[12px] font-semibold disabled:opacity-60" />
    </div>
  );
}

/** The team's own controls, at the right of its 총괄 header: preset, settings, clock-out. */
export function TeamControls({ project, team }: { project: Project; team?: TeamSnapshot }) {
  const stopTeam = useApp((s) => s.stopTeam);
  const openIn = useApp((s) => s.openIn);
  const [confirmStop, setConfirmStop] = useState(false);
  const running = isLive(team);
  const btn = "flex size-7 shrink-0 items-center justify-center rounded-lg border-0 bg-transparent text-ink-2 hover:bg-[var(--chip)]";
  return (
    <div data-nodrag className="relative flex shrink-0 items-center gap-0.5">
      <PresetMenu project={project} />
      {running && <RenewLead projectId={project.id} className={btn} />}
      <button onClick={() => openIn(project.id, { name: "settings" })} aria-label={`${project.name} 팀 설정`} title="팀 설정" className={btn}>
        <Gear size={15} />
      </button>
      {running && (
        <button
          onClick={() => (confirmStop ? (setConfirmStop(false), void stopTeam(project.id)) : setConfirmStop(true))}
          onBlur={() => setConfirmStop(false)}
          aria-label={`${project.name} 팀 퇴근 (모든 AI 작업 종료)`}
          title="팀 퇴근"
          className={confirmStop ? "flex min-h-7 shrink-0 items-center gap-1 rounded-full border-0 px-2.5 text-[11.5px] font-semibold" : btn}
          style={confirmStop ? { background: "var(--block)", color: "#fff" } : undefined}
        >
          <Power size={14} />
          {confirmStop && "퇴근?"}
        </button>
      )}
    </div>
  );
}

/** The 총괄 went quiet or its program ended: say so and offer a clean restart (same conversation). */
function StuckBar({ reason, projectId, agentId }: { reason: string; projectId: string; agentId: string }) {
  const setError = useApp((s) => s.setError);
  const [busy, setBusy] = useState(false);
  const restart = async () => {
    setBusy(true);
    try {
      await api.pauseAgent(projectId, agentId);
      await api.resumeAgent(projectId, agentId);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="alert" className="flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]" style={{ background: "rgba(220,80,60,0.12)" }}>
      <span className="min-w-0 flex-auto">⚠ {reason}</span>
      <button
        onClick={() => void restart()}
        disabled={busy}
        className="shrink-0 rounded-full border-0 px-3 py-1 text-[12px] font-semibold disabled:opacity-60"
        style={{ background: "var(--block)", color: "#fff" }}
      >
        {busy ? "다시 시작하는 중…" : "멈추고 다시"}
      </button>
    </div>
  );
}

/**
 * One team's 총괄 chat. Without `projectId` it follows the current team. With several teams at
 * work, the 관제탑 stacks one per team (`projectId` + `multi`); touching one makes it the current
 * team, so the report feed and task board show its results.
 */
export function LeadChat({ projectId: forProject, multi = false, pptx = false }: { projectId?: string; multi?: boolean; pptx?: boolean } = {}) {
  const sendToLead = useApp((s) => s.sendToLead);
  const commandNotes = useApp((s) => s.commandNotes);
  const current = useApp((s) => s.projectId);
  const projectId = forProject ?? current;
  const team = useApp((s) => (projectId ? s.teams[projectId] : undefined));
  const project = useApp((s) => s.projects.find((p) => p.id === projectId));
  const switchTeam = useApp((s) => s.switchTeam);
  const selectCard = useApp((s) => s.selectCard);
  const [draft, setDraft] = useState("");
  const chatDraft = useApp((s) => s.chatDraft);
  // 팀 탭 '막힘'의 '총괄에게 물어보기'가 채워 둔 글을 입력창에 넣는다 (한 번만 쓰고 비운다)
  useEffect(() => {
    if (!multi && !pptx && chatDraft && chatDraft.projectId === projectId) {
      setDraft(chatDraft.text);
      useApp.setState({ chatDraft: null });
    }
  }, [chatDraft, projectId, multi, pptx]);
  const [view, setView] = useState<ChatView>("all");
  const [files, setFiles] = useState<string[]>([]);
  const [dropping, setDropping] = useState(false);
  // '/' commands in the box (T-293); the 총괄 chat's own box only (not the PPTX tab's)
  const cmdMenu = useCommandMenu(draft, setDraft, !pptx);
  const setError = useApp((s) => s.setError);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const lead = team?.agents.find((a) => a.role === "lead");
  // PPTX 탭: 총괄과 따로인 자기 AI와 자기 대화 (팀이 출근해 있으면 말할 수 있고, AI는 첫 말에 켜진다)
  const ai = pptx ? (team?.deck ?? undefined) : lead;
  const live = !!lead && lead.status !== "off";
  const queued = team?.tasks.filter((t) => t.stage === "queued").length ?? 0;
  const chat = (pptx ? team?.deckChat : team?.chat) ?? [];
  const asks = team?.chat ?? [];
  // 적용을 기다리는 카드 (보고가 채팅에 있는 것만) — 2장 이상이면 한 카드로 묶어 보여준다
  const batched = batchedIds(chat); // 보고 묶음 카드에 이미 있는 것은 빼고
  // 같은 요청에서 나간 일은 작업 카드 하나로 (보고·총괄의 답은 그 카드에 흡수), 카드 칩은 처음 나온 자리에만
  const tasks = team?.tasks;
  const flow = useMemo(() => ({ ...workGroups(pptx ? [] : chat, newCardTest(tasks ?? [])), chips: firstMentions(chat) }), [chat, tasks, pptx]);
  const inBundle = new Set(flow.groups.flatMap((g) => g.cards));
  const pending = (team?.tasks ?? []).filter((t) => t.stage === "review" && !batched.has(t.id) && !inBundle.has(t.id) && !redoOf(team?.tasks ?? [], t.id) && chat.some((m) => m.kind === "report" && m.taskIds[0] === t.id));
  const lastPendingMsgId = [...chat].reverse().find((m) => m.kind === "report" && pending.some((t) => t.id === m.taskIds[0]))?.id;
  const pendingPerms = asks.filter((m) => m.permission && !m.permission.answer && !m.permission.decider).length;
  // 팀원의 질문(escalation)은 PPTX 모드에서 보이지 않으니 세지도 않는다
  const waiting = pendingPerms + (pptx ? 0 : chat.filter((m) => m.escalation && !m.escalation.answer).length);
  const active = !multi || projectId === current;
  // turns since the last "여기서부터 새 대화" divider
  const sinceDivider = chat.length - 1 - chat.map((m) => m.kind).lastIndexOf("divider");
  const longChat = !pptx && live && sinceDivider >= LONG_CHAT;
  // what the current filter shows, newest RECENT_STEP of it drawn (older on request)
  // PPTX 모드: 보고·팀원 질문 카드는 팀 전용이라 뺀다 (말풍선·입력창·허락 질문은 그대로)
  const teamOnly = (m: ChatMsg) => pptx && (m.kind === "report" || m.kind === "escalation");
  const isAnchor = (m: ChatMsg) => flow.at.has(m.id);
  const listed = chat.filter(
    (m) =>
      m.kind !== "permission" &&
      !isBlip(m) &&
      !teamOnly(m) &&
      (isAnchor(m) || !flow.absorbed.has(m.id)) &&
      (view === "all" || m.kind === "divider" || (view === "report" ? m.kind === "report" || isAnchor(m) : m.kind !== "report")),
  );
  const recent = useRecent(listed, scrollRef, `${projectId}:${view}`);
  /** make this the team the report feed and board show */
  const openTeam = () => {
    if (multi && projectId && projectId !== current) switchTeam(projectId);
  };
  const pickCard = (id: string) => {
    openTeam();
    selectCard(id);
  };

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [chat.length, chat[chat.length - 1]?.id, chat[chat.length - 1]?.taskIds.length]);

  // changing the filter lands on the newest message, whatever was in view before
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [view]);

  const attach = async (paths: string[]) => {
    if (!projectId || !paths.length) return;
    try {
      const copied = await api.attachFiles(projectId, paths);
      setFiles((f) => [...f, ...copied]);
    } catch (e) {
      setError(e);
    }
  };

  const fileInput = useRef<HTMLInputElement>(null);

  /** browser (remote) side: upload the bytes instead of passing local paths */
  const uploadFiles = async (list: FileList | File[]) => {
    if (!projectId) return;
    for (const f of [...list]) {
      try {
        const path = await api.attachBlob(projectId, f.name || `파일-${Date.now()}`, f);
        setFiles((x) => [...x, path]);
      } catch (err) {
        setError(err);
      }
    }
  };

  const pickFiles = async () => {
    if (isRemote) return fileInput.current?.click();
    const picked = await open({ multiple: true });
    if (picked) void attach(Array.isArray(picked) ? picked : [picked]);
  };

  // pasted screenshots/images arrive as bytes
  const onPaste = async (e: ClipboardEvent<HTMLInputElement>) => {
    const items = [...e.clipboardData.files];
    if (!items.length || !projectId) return;
    e.preventDefault();
    for (const f of items) {
      try {
        const ext = f.type.split("/")[1] || "bin";
        const path = await api.attachBlob(projectId, f.name && f.name !== "image.png" ? f.name : `붙여넣기.${ext}`, f);
        setFiles((x) => [...x, path]);
      } catch (err) {
        setError(err);
      }
    }
  };

  // files dragged in from Finder / Explorer. With several chats on screen, only the one under the
  // cursor takes them (positions arrive in physical pixels).
  const under = (p?: { x: number; y: number }) => {
    // PPTX 탭: 오른쪽 시작 도우미도 파일을 받으니, 채팅 위에 놓인 것만 채팅이 받는다
    if (!multi && !pptx) return true;
    const r = sectionRef.current?.getBoundingClientRect();
    if (!r || !p) return false;
    const x = p.x / window.devicePixelRatio;
    const y = p.y / window.devicePixelRatio;
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  useEffect(() => {
    if (isRemote) return; // browsers get HTML drag-and-drop instead (see the section below)
    // the listener arrives asynchronously: if this effect is torn down first (StrictMode
    // mounts twice), drop it as soon as it lands — otherwise every drop attaches twice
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
          if (here) void attach(ev.payload.paths);
        }
      })
      .then((u) => (gone ? u() : (off = u)));
    return () => {
      gone = true;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, multi, pptx]);

  const submit = () => {
    const text = draft.trim();
    if (!pptx && projectId && text.startsWith("/") && !files.length) {
      // a '/' command runs here, never sent to the 총괄; it may put the text back to ask for more
      setDraft("");
      void runChatCommand(text, { targets: [projectId], shown: [projectId] }, text).then((out) => {
        if (out?.keep) setDraft(out.keep);
      });
      return;
    }
    if ((!text && !files.length) || !live) return;
    const body = (text || "첨부한 파일을 확인해줘.") + (files.length ? `${ATTACH_MARK}${files.join(", ")}` : "");
    if (pptx) {
      if (projectId) api.sendToDeck(projectId, body).catch(setError);
    } else void sendToLead(body, projectId ?? undefined);
    setDraft("");
    setFiles([]);
  };

  const leadStatus = ai ? STATUS[ai.status] : live ? STATUS.wait : STATUS.off;
  const leadLine = !live ? (lead ? "퇴근" : "출근 전") : !ai ? "지시 받는 중" : ai.status === "work" ? "생각하는 중" : ai.status === "off" ? "쉬는 중 · 말하면 이어서 해요" : "지시 받는 중";

  return (
    <section
      ref={sectionRef}
      data-critter-anchor={`lead:${projectId}`}
      aria-label={pptx ? "PPTX 채팅" : multi ? `${project?.name ?? ""} 총괄 채팅` : "총괄 채팅"}
      className={`glass flex min-w-0 flex-col overflow-hidden rounded-2xl transition-shadow ${multi ? "min-h-[240px] flex-[1_1_0]" : "max-w-[460px] flex-[1_1_400px]"}`}
      style={multi ? { boxShadow: active ? "0 0 0 1.5px var(--amber), var(--shadow-sm)" : "var(--shadow-sm), var(--hi)" } : undefined}
      onPointerDown={openTeam}
      onDragOver={(e) => {
        if (!isRemote) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => isRemote && setDropping(false)}
      onDrop={(e) => {
        if (!isRemote) return;
        e.preventDefault();
        setDropping(false);
        void uploadFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void uploadFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="relative flex items-center gap-2 py-3 pr-2.5 pl-3.5" style={{ borderBottom: "1px solid var(--line)" }}>
        {!multi && (
          <span className="glass-soft flex size-[34px] shrink-0 items-center justify-center rounded-xl">
            <Tower />
          </span>
        )}
        <div className="flex min-w-0 flex-auto flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <button
              onClick={openTeam}
              title={multi ? "이 팀 결과 보기" : undefined}
              className={`flex min-w-0 shrink items-center gap-1.5 rounded-md border-0 bg-transparent p-0 text-left text-sm font-semibold ${multi ? "hover:underline" : "cursor-default"}`}
            >
              <span className="truncate">{project?.name ?? "총괄"}</span>
              {waiting > 0 && (
                <span aria-label={`답해야 할 일 ${waiting}건`} title="답해야 할 일" className="shrink-0 rounded-full px-[6px] text-[11px] leading-[17px] font-semibold" style={{ background: "var(--block)", color: "#fff" }}>
                  {waiting}
                </span>
              )}
            </button>
            {!pptx && <BranchTag team={team} />}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap text-ink-2">
            <span className={`${leadStatus.cls} size-[7px] shrink-0 rounded-full`} style={{ background: leadStatus.color }} />
            <span className="truncate">
              {[multi ? null : (ai ?? lead) ? modelLabel((ai ?? lead)!.model) : null, leadLine, queued > 0 && !pptx ? `대기 ${queued}` : null].filter(Boolean).join(" · ")}
            </span>
          </span>
        </div>
        {project && !pptx && <TeamControls project={project} team={team} />}
      </div>

      {longChat && projectId && <LongChatBar projectId={projectId} />}
      {!pptx && chat.some((m) => m.kind === "report") && <ChatFilter value={view} onChange={setView} />}
      <div ref={scrollRef} className="flex min-w-0 flex-auto flex-col gap-3 overflow-x-hidden overflow-y-auto p-3.5 [overflow-wrap:anywhere]">
        {chat.length === 0 && (
          <p className="m-auto max-w-[220px] text-center text-[13px] leading-relaxed text-ink-2">
            {pptx ? "만들고 싶은 발표 자료를 말해보세요." : "총괄에게 하고 싶은 일을 말해보세요."}
            {!pptx && (
              <>
                <br />
                작업 카드로 쪼개서 팀에 나눠줘요.
              </>
            )}
          </p>
        )}
        <OlderButton hidden={recent.hidden} onClick={recent.more} />
        <AnimatePresence initial={false}>
          {team &&
            recent.visible.map((m) => {
              if (m.kind === "me") {
                // a message still in line behind the 총괄's turn: its place, and taking it back
                const wait = team.waiting?.find((w) => w.msgId === m.id && w.to === "lead");
                return (
                  <motion.div key={m.id} {...bubbleIn} className="flex max-w-[85%] flex-col items-end gap-1 self-end">
                    <div
                      className="rounded-[14px_14px_4px_14px] px-[13px] py-[9px] leading-normal whitespace-pre-wrap select-text"
                      style={{ background: "var(--me-bg)", color: "var(--me-fg)" }}
                    >
                      <MyMessage text={m.text} />
                    </div>
                    {wait && projectId && (
                      <span className="flex items-center gap-2 text-[11px] opacity-70">
                        대기 중 ({wait.position}번째)
                        <button type="button" className="underline" onClick={() => api.cancelToLead(projectId, m.id).catch(setError)}>
                          취소
                        </button>
                      </span>
                    )}
                  </motion.div>
                );
              }
              if (m.kind === "permission") return null; // gathered in the report feed
              if (m.kind === "notice")
                return (
                  <motion.div key={m.id} {...bubbleIn} className="flex w-full max-w-[92%] flex-col gap-2">
                    <NoticeLine m={m} tasks={team?.tasks ?? []} onOpen={pickCard} />
                  </motion.div>
                );
              if (m.kind === "divider")
                return (
                  <div key={m.id} role="separator" className="flex items-center gap-2 text-[11.5px] text-ink-2">
                    <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
                    {m.text}
                    <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
                  </div>
                );
              const work = flow.at.get(m.id);
              if (work) {
                // 이 요청의 작업 카드: 총괄의 접수 한 줄 아래에서 제자리에서 상태만 바뀐다
                const said = m.kind !== "report" && view !== "report";
                const fresh = (flow.chips.get(m.id) ?? []).filter((id) => !work.cards.includes(id));
                return (
                  <motion.div key={m.id} {...bubbleIn} className="flex w-full max-w-[92%] flex-col gap-2">
                    {said && <div className="glass-soft max-w-full min-w-0 self-start rounded-[14px_14px_14px_4px] px-[13px] py-[9px] leading-normal select-text"><Markdown text={m.text} /></div>}
                    {view !== "chat" && <WorkCard group={work} tasks={team.tasks} project={project} leadBusy={lead?.status === "work"} />}
                    {fresh.length > 0 && <Chips ids={fresh} team={team} onPick={pickCard} />}
                  </motion.div>
                );
              }
              if (view === "chat" && m.kind === "report") return null;
              if (view === "report" && m.kind !== "report") return null;
              if (m.kind === "report" && project && (m.batch?.length ?? 0) > 1) {
                // 한 번에 온 보고들은 한 장으로
                const cards = team.tasks.filter((t) => m.batch!.includes(t.id));
                if (cards.length)
                  return (
                    <motion.div key={m.id} {...bubbleIn} className="flex max-w-[92%] flex-col gap-2">
                      <MergeGroup project={project} tasks={cards} note={m.text} />
                    </motion.div>
                  );
              }
              if (m.kind === "report" && pending.length >= 2 && project && m.taskIds[0] && pending.some((t) => t.id === m.taskIds[0])) {
                // 같은 팀의 적용 대기 카드는 마지막 보고 자리에 한 카드로 묶는다
                if (m.id !== lastPendingMsgId) return null;
                return (
                  <motion.div key={m.id} {...bubbleIn} className="flex max-w-[92%] flex-col gap-2">
                    <MergeGroup project={project} tasks={pending} />
                  </motion.div>
                );
              }
              if (m.kind === "escalation")
                return (
                  <motion.div key={m.id} {...bubbleIn}>
                    <EscalationCard m={m} team={team} projectId={projectId!} />
                  </motion.div>
                );
              return (
                <motion.div key={m.id} {...bubbleIn} className="flex max-w-[92%] flex-col gap-2">
                  {m.kind === "report" ? (
                    <FoldCard
                      id={m.taskIds[0]}
                      failed={team.tasks.find((t) => t.id === m.taskIds[0])?.stage === "failed"}
                      // waiting to be applied: the words sit with the buttons below
                      line={team.tasks.find((t) => t.id === m.taskIds[0])?.stage === "review" ? "" : firstLine(m.text)}
                      text={m.text}
                      footer={project && <ReportMerge project={project} team={team} taskId={m.taskIds[0]} text={m.text} />}
                    />
                  ) : (
                    <div className="glass-soft rounded-[14px_14px_14px_4px] px-[13px] py-[9px] leading-normal select-text"><Markdown text={m.text} /></div>
                  )}
                  {!pptx && m.kind !== "report" && <Chips ids={flow.chips.get(m.id) ?? []} team={team} onPick={pickCard} />}
                </motion.div>
              );
            })}
        </AnimatePresence>
        {!pptx &&
          commandNotes
            .filter((n) => n.pid === null || n.pid === projectId)
            .map((n) => <CommandNoteLine key={n.id} note={n} />)}
        {ai?.status === "work" && <LiveWork agent={ai} />}
        {ai?.stuck && projectId && <StuckBar reason={ai.stuck} projectId={projectId} agentId={ai.id} />}
      </div>

      <AnimatePresence>
        {files.length > 0 && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="mx-3 mb-1.5 flex flex-wrap gap-1.5">
            {files.map((f) => (
              <span key={f} title={f} className="flex items-center gap-1 rounded-full py-1 pr-1 pl-2.5 text-[11.5px]" style={{ background: "var(--chip)" }}>
                {isImage(f) ? "🖼" : "📄"} <span className="max-w-[150px] truncate">{baseName(f)}</span>
                <button onClick={() => setFiles((x) => x.filter((y) => y !== f))} aria-label={`${baseName(f)} 빼기`} className="flex size-5 items-center justify-center rounded-full border-0 bg-transparent text-ink-2">
                  ×
                </button>
              </span>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      {team && project && (
        <div className="mx-3 mb-2">
          <PermissionAsks groups={[{ project, team }]} multi={multi} />
        </div>
      )}
      <div
        onClick={(e) => {
          // the empty space around the box focuses the input (never the attach button)
          if (e.target === e.currentTarget) e.currentTarget.querySelector("input")?.focus();
        }}
        className="glass-soft relative mx-3 mb-3 flex items-end gap-2 rounded-[14px] py-2 pr-2 pl-2"
        style={dropping && live ? { boxShadow: "0 0 0 2px var(--amber)" } : undefined}
      >
        <CommandMenu menu={cmdMenu} />
        {dropping && live && (
          <span className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[14px] text-[12.5px] font-semibold" style={{ background: "rgba(var(--amber-rgb),0.18)" }}>
            여기에 놓으면 첨부돼요
          </span>
        )}
        <button
          type="button"
          onClick={() => void pickFiles()}
          disabled={!live}
          aria-label="파일 첨부"
          title="파일 첨부 · 드래그하거나 이미지를 붙여넣어도 돼요"
          className="flex size-[34px] shrink-0 items-center justify-center rounded-[10px] border-0 bg-transparent text-ink-2 hover:bg-[var(--chip)] disabled:opacity-50"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
        </button>
        <input
          aria-label={pptx ? "발표 자료 AI에게 말하기" : "총괄에게 지시하기"}
          value={draft}
          disabled={!live}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => void onPaste(e)}
          onKeyDown={(e) => {
            if (cmdMenu.onKey(e)) return;
            if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
          }}
          placeholder={live ? (pptx ? "발표 자료에 대해 말하기" : multi ? "지시하기" : "총괄에게 지시하기") : "출근하면 지시할 수 있어요"}
          title={live ? (pptx ? "계속 말해도 돼요. 순서대로 처리해요" : "계속 말해도 돼요. 총괄이 순서대로 처리해요") : undefined}
          className="min-h-[34px] min-w-0 flex-auto border-0 bg-transparent text-[13.5px] outline-none disabled:opacity-60"
        />
        <button
          onClick={submit}
          disabled={!live}
          aria-label="보내기"
          className="flex size-[34px] shrink-0 items-center justify-center rounded-[10px] border-0 disabled:opacity-50"
          style={{ background: "var(--amber)", color: "#2B2520" }}
        >
          <ArrowUp size={16} />
        </button>
      </div>
    </section>
  );
}
