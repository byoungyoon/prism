import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { isLive, useApp, useCurrent } from "../store";
import { api, type AiPick, type ModelInfo, type PresetName, type Provider, type RoleConfig, type SlidesAi, type StorageInfo, type TeamConfig } from "../lib/api";
import { EffortPicker, ModelPicker } from "../components/ModelPicker";
import { SLIDES } from "../lib/variant";
import { Bot, Briefcase, ChevronLeft, Tower } from "../components/icons";
import { useShallow } from "zustand/react/shallow";
import { isRemote } from "../lib/transport";
import { updates, useUpdates } from "../lib/updates";
import type { CheckResult } from "../lib/updateCheck";
import { IS_MAC, usePermSheet } from "../components/PermissionSetup";

const spring = { type: "spring" as const, stiffness: 300, damping: 30 };

const PRESETS: { id: Exclude<PresetName, "custom">; label: string; note: string; roles: [string, RoleConfig["effort"]][] }[] = [
  { id: "save", label: "절약", note: "가볍게 굴려요", roles: [["sonnet", "medium"], ["haiku", "low"], ["haiku", "low"]] },
  { id: "bal", label: "균형", note: "판단은 똑똑한 AI, 실행은 가벼운 AI", roles: [["opus", "high"], ["sonnet", "medium"], ["haiku", "medium"]] },
  { id: "power", label: "파워", note: "품질 최우선", roles: [["opus", "xhigh"], ["opus", "high"], ["sonnet", "high"]] },
];

type RoleKey = "lead" | "managers" | "workers";
const ROLES: { key: RoleKey; name: string; desc: string; Icon: typeof Tower }[] = [
  { key: "lead", name: "총괄", desc: "나와 대화하고 일을 나눠요", Icon: Tower },
  { key: "managers", name: "팀장", desc: "작업을 나누고 결과를 확인해 적용해요", Icon: Briefcase },
  { key: "workers", name: "작업자", desc: "실제 작업을 하고 결과를 저장해요", Icon: Bot },
];

const PERMISSIONS: { id: TeamConfig["permissionMode"]; label: string; note: string; danger?: boolean }[] = [
  { id: "default", label: "매번 허락받기", note: "파일 수정도 허락받아요" },
  { id: "acceptEdits", label: "파일 수정은 알아서", note: "프로그램 실행만 허락받아요" },
  { id: "bypassPermissions", label: "전부 알아서", note: "허락 없이 다 실행해요 · 위험", danger: true },
];

const same = (a: TeamConfig, b: TeamConfig) => JSON.stringify(a) === JSON.stringify(b);

// PPTX 화면의 단축키 고르기: Prism Slides에만 있다 (Prism 빌드에는 PPTX 편집기 코드가 없다)
const KeyStylePicker = __PRISM_SLIDES__ ? lazy(() => import("../engines/pptx/ShortcutHelp").then((m) => ({ default: m.KeyStylePicker }))) : () => null;

const AGENTS: { id: Provider; label: string; sub: string }[] = [
  { id: "claude", label: "Claude", sub: "Claude Code" },
  { id: "codex", label: "Codex", sub: "ChatGPT" },
  { id: "antigravity", label: "Gemini", sub: "Google" },
];
const DEFAULT_MODEL: Record<Provider, string> = { claude: "sonnet", codex: "", antigravity: "" };

/** Codex models come from the backend (Codex reads its own model cache). */
function useModels(provider: Provider) {
  const [list, setList] = useState<ModelInfo[]>([]);
  useEffect(() => {
    if (provider === "claude") return setList([]);
    let alive = true;
    api
      .models(provider)
      .then((m) => alive && setList(provider === "antigravity" ? [{ id: "", label: "기본", note: "Antigravity가 알아서 골라요", efforts: [] }, ...m] : m))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [provider]);
  return list;
}

function RoleAgent({ uid, role, onChange }: { uid: string; role: RoleConfig; onChange: (p: Partial<RoleConfig>) => void }) {
  const accounts = useApp((s) => s.accounts);
  const openAccounts = useApp((s) => s.openAccounts);
  const models = useModels(role.agent);
  const account = accounts.find((a) => a.provider === role.agent && a.active);
  const current = models.find((m) => m.id === role.model);

  const pick = (agent: Provider) => {
    if (agent === role.agent) return;
    onChange({ agent, model: DEFAULT_MODEL[agent], effort: agent === "antigravity" ? "" : role.effort || "medium" });
  };
  // Codex: once its list loads, make sure a real model is selected
  useEffect(() => {
    if (role.agent === "codex" && models.length && !models.some((m) => m.id === role.model)) onChange({ model: models[0].id });
  }, [role.agent, role.model, models, onChange]);

  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="flex items-center justify-between text-[12px] font-medium text-ink-2">
          AI 프로그램
          {account && !account.status.loggedIn && (
            <button onClick={() => openAccounts(undefined, role.agent)} className="text-[11.5px] font-semibold underline" style={{ color: "var(--block-ink)" }}>
              로그인 필요
            </button>
          )}
        </span>
        <div role="radiogroup" aria-label="AI 프로그램" className="grid grid-cols-3 gap-0.5 rounded-xl p-[3px]" style={{ background: "var(--chip)" }}>
          {AGENTS.map((a) => {
            const on = a.id === role.agent;
            return (
              <button key={a.id} role="radio" aria-checked={on} onClick={() => pick(a.id)} className="relative flex min-h-10 flex-col items-center justify-center rounded-[9px] border-0 bg-transparent leading-tight" style={{ color: on ? "var(--text)" : "var(--text2)" }}>
                {on && <motion.span layoutId={`${uid}-agent`} transition={spring} className="absolute inset-0 rounded-[9px]" style={{ background: "var(--tile)", boxShadow: "0 2px 8px rgba(120,90,50,0.14), inset 0 1px 0 var(--glass-border)" }} />}
                <span className="relative text-[12.5px] font-semibold">{a.label}</span>
                <span className="relative text-[10.5px] opacity-70">{a.sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-[12px] font-medium text-ink-2">AI 모델</span>
        {role.agent === "claude" ? (
          <ModelPicker uid={uid} value={role.model} onChange={(model) => onChange({ model })} />
        ) : (
          <div role="radiogroup" aria-label="AI 모델" className="flex max-h-[148px] flex-col gap-1 overflow-y-auto pr-1">
            {models.length === 0 && <span className="text-[12px] text-ink-2">AI 모델 목록을 불러오는 중… ({role.agent}가 이 컴퓨터에 설치돼 있어야 해요)</span>}
            {models.map((m) => {
              const on = m.id === role.model;
              return (
                <button key={m.id} role="radio" aria-checked={on} onClick={() => onChange({ model: m.id })} className="relative flex min-h-9 items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 text-left" style={{ color: "var(--text)" }}>
                  {on && <motion.span layoutId={`${uid}-model`} transition={spring} className="absolute inset-0 rounded-lg" style={{ background: "var(--chip)", boxShadow: "inset 0 0 0 1.5px var(--amber)" }} />}
                  <span className="relative font-mono text-[12px] font-medium whitespace-nowrap">{m.label || m.id}</span>
                  <span className="relative min-w-0 truncate text-[11px] text-ink-2">{m.note}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {role.agent !== "antigravity" && (
        <div className="flex flex-col gap-2">
          <span className="text-[12px] font-medium text-ink-2">생각 깊이</span>
          <EffortPicker uid={uid} value={role.effort} onChange={(effort) => onChange({ effort })} />
          {role.agent === "codex" && current && current.efforts.length > 0 && !current.efforts.includes(role.effort) && role.effort && (
            <span className="text-[11px]" style={{ color: "var(--wait-ink)" }}>이 AI는 생각 깊이 {current.efforts.join(", ")}만 지원해요</span>
          )}
        </div>
      )}
    </>
  );
}

function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`glass flex flex-col gap-3.5 rounded-2xl p-5 ${className ?? ""}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-[13.5px] font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function fmtBytes(n: number) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** how much disk the members' work folders take, and a button to clear the ones nobody needs */
function WorkCopies({ projectId }: { projectId: string }) {
  const [info, setInfo] = useState<StorageInfo | "error" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setInfo(null);
    setNote(null);
    api.teamStorage(projectId).then(
      (s) => alive && setInfo(s),
      () => alive && setInfo("error"),
    );
    return () => {
      alive = false;
    };
  }, [projectId]);

  const clean = async () => {
    setBusy(true);
    try {
      const r = await api.teamCleanup(projectId);
      setNote(r.removed ? `${r.removed}개 지웠어요. ${fmtBytes(r.freedBytes)} 비웠어요.` : "지울 작업 폴더가 없어요.");
      setInfo(await api.teamStorage(projectId));
    } catch (e) {
      setNote(`정리하지 못했어요: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="작업 폴더 용량">
      {info === null && <span className="text-[12px] text-ink-2">용량을 재는 중…</span>}
      {info === "error" && <span className="text-[12px] text-ink-2">용량을 재지 못했어요.</span>}
      {info && info !== "error" && (
        <>
          <span className="text-[13.5px]">
            작업 폴더 {info.copies}개 · <b className="font-semibold">{fmtBytes(info.copiesBytes)}</b> · 공용 빌드 폴더 {fmtBytes(info.buildBytes)}
          </span>
          <span className="text-[12px] leading-relaxed text-ink-2">
            적용된 작업 폴더는 자동으로 지워요. 쉬는 작업자가 이어서 쓸 폴더는 남겨둬요. 적용되지 않은 건 끝난 뒤 7일이 지나면 정리 대상이 돼요. 브랜치는 지우지 않아요.
          </span>
          <div className="flex items-center gap-3">
            <span className="text-[12.5px] text-ink-2">
              정리 대상 {info.reclaimable}개 · {fmtBytes(info.reclaimableBytes)}
            </span>
            <div className="flex-auto" />
            <button
              disabled={busy || info.reclaimable === 0}
              onClick={() => void clean()}
              className="glass-soft min-h-9 rounded-full px-4 text-[13px] disabled:opacity-40"
            >
              {busy ? "정리 중…" : "작업 폴더 정리"}
            </button>
          </div>
          {note && <span className="text-[12px] text-ink-2">{note}</span>}
        </>
      )}
    </Card>
  );
}

/** look for a new version right now; installing it is offered by the update banner */
function AppUpdate() {
  const { update } = useUpdates();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);

  const look = async () => {
    setChecking(true);
    setResult(null);
    setResult(await updates.checkByHand());
    setChecking(false);
  };

  return (
    <Card
      title="앱 업데이트"
      aside={
        <button disabled={checking} onClick={() => void look()} className="glass-soft min-h-9 rounded-full px-4 text-[13px] disabled:opacity-40">
          {checking ? "확인 중…" : "업데이트 확인"}
        </button>
      }
    >
      <span role="status" className="text-[12px] leading-relaxed text-ink-2">
        {result === "latest"
          ? "최신 버전이에요."
          : result === "failed"
            ? "확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러주세요."
            : result === "found" && update
              ? `새 버전 ${update.version}이 나왔어요. 오른쪽 아래 알림에서 업데이트할 수 있어요.`
              : "앱을 켤 때, 켜둔 동안 30분마다, 앱 창으로 돌아올 때 알아서 확인해요."}
      </span>
    </Card>
  );
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  const btn = "flex size-8 items-center justify-center rounded-[10px] border-0 text-[15px] disabled:opacity-35";
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1 rounded-xl p-[3px]" style={{ background: "var(--chip)" }}>
      <button aria-label={`${label} 줄이기`} disabled={value <= min} onClick={() => onChange(value - 1)} className={btn} style={{ background: "var(--tile)" }}>
        −
      </button>
      <motion.span key={value} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="w-7 text-center font-mono text-[14px] font-medium">
        {value}
      </motion.span>
      <button aria-label={`${label} 늘리기`} disabled={value >= max} onClick={() => onChange(value + 1)} className={btn} style={{ background: "var(--tile)" }}>
        +
      </button>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="relative h-7 w-12 shrink-0 rounded-full border-0 p-0 transition-colors duration-200"
      style={{ background: on ? "var(--amber)" : "var(--chip)", boxShadow: "inset 0 0 0 1px var(--line)" }}
    >
      <motion.span
        layout
        transition={spring}
        className="absolute top-1 size-5 rounded-full"
        style={{ left: on ? 24 : 4, background: "#fff", boxShadow: "0 2px 6px rgba(0,0,0,0.18)" }}
      />
    </button>
  );
}

const toRole = (p: AiPick): RoleConfig => ({ agent: p.agent, model: p.model, effort: p.effort, max: 0 });
const toPick = (r: RoleConfig): AiPick => ({ agent: r.agent, model: r.model, effort: r.effort });
const sameAi = (a: AiPick, b: AiPick) => a.agent === b.agent && a.model === b.model && a.effort === b.effort;

/** Prism Slides only: the AI that 총괄 and 작업자 use (팀장은 언제나 총괄과 같다). Saved apart from Prism's own settings. */
function SlidesAiCard({ fallback }: { fallback: TeamConfig }) {
  const saved = useApp((s) => s.slidesAi);
  const setSlidesAi = useApp((s) => s.setSlidesAi);
  // nothing chosen yet: show what the teams use now
  const lead = saved ? saved.lead : toPick(fallback.lead);
  const workers = saved ? (saved.workers ?? null) : sameAi(toPick(fallback.lead), toPick(fallback.workers)) ? null : toPick(fallback.workers);
  const save = (next: SlidesAi) => void setSlidesAi(next);

  return (
    <Card title="AI 고르기">
      <span className="text-[12px] leading-relaxed text-ink-2">
        Prism Slides의 팀은 여기서 고른 AI로 일해요. 팀장은 항상 총괄과 같은 AI를 써요. Prism 앱의 팀 설정과는 따로 저장돼요. 저장하면 이후에 출근하는 팀부터 적용돼요.
      </span>
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-semibold">총괄</span>
        <RoleAgent uid="slides-lead" role={toRole(lead)} onChange={(patch) => save({ lead: toPick({ ...toRole(lead), ...patch }), workers })} />
      </div>
      <div className="flex flex-col gap-2">
        <span className="flex items-center justify-between text-[13px] font-semibold">
          작업자
          <span className="flex items-center gap-2 text-[12px] font-normal text-ink-2">
            총괄과 같게
            <Switch on={workers === null} onChange={(on) => save({ lead, workers: on ? null : lead })} label="작업자도 총괄과 같게" />
          </span>
        </span>
        {workers && <RoleAgent uid="slides-workers" role={toRole(workers)} onChange={(patch) => save({ lead, workers: toPick({ ...toRole(workers), ...patch }) })} />}
      </div>
    </Card>
  );
}

export function SettingsScreen() {
  const { project, team } = useCurrent();
  const { go, saveTeam } = useApp(useShallow((s) => ({ go: s.go, saveTeam: s.saveTeam })));
  const autoResume = useApp((s) => s.autoResume);
  const setAutoResume = useApp((s) => s.setAutoResume);
  const confirmQuit = useApp((s) => s.confirmQuit);
  const setConfirmQuit = useApp((s) => s.setConfirmQuit);
  const askAlert = useApp((s) => s.askAlert);
  const workAlert = useApp((s) => s.workAlert);
  const setAlert = useApp((s) => s.setAlert);
  const autoAllowSafe = useApp((s) => s.autoAllowSafe);
  const setAutoAllowSafe = useApp((s) => s.setAutoAllowSafe);
  const critters = useApp((s) => s.critters);
  const setCritters = useApp((s) => s.setCritters);
  const saved = project?.team;
  const [draft, setDraft] = useState<TeamConfig | undefined>(saved);

  useEffect(() => setDraft(saved), [saved]);

  if (!project || !draft || !saved) {
    return (
      <div className="m-auto flex flex-col items-center gap-3 text-ink-2">
        <span>열린 프로젝트가 없어요.</span>
        <button onClick={() => go({ name: "home" })} className="glass-soft min-h-9 rounded-full px-4 text-[13px]">
          홈으로
        </button>
      </div>
    );
  }

  const running = isLive(team);
  const dirty = !same(draft, saved);
  const setRole = (key: RoleKey, patch: Partial<RoleConfig>) =>
    setDraft((d) => d && { ...d, preset: "custom", [key]: { ...d[key], ...patch } });
  const applyPreset = (id: Exclude<PresetName, "custom">) => {
    const p = PRESETS.find((x) => x.id === id)!;
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, preset: id };
      ROLES.forEach((r, i) => (next[r.key] = { ...d[r.key], agent: "claude", model: p.roles[i][0], effort: p.roles[i][1] }));
      return next;
    });
  };


  return (
    <div className="relative flex min-h-0 flex-auto flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 px-6 pt-5 pb-28">
        {/* header */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => go({ name: running ? "main" : "home" })}
            className="glass-soft flex min-h-9 items-center gap-1 rounded-full pr-3.5 pl-2.5 text-[13px]"
          >
            <ChevronLeft size={15} />
            {running ? "관제탑" : "홈"}
          </button>
          <div className="flex flex-col">
            <h1 className="m-0 text-[22px] leading-tight font-semibold">팀 설정</h1>
            <span className="text-[12.5px] text-ink-2">{project.name} · 저장하면 이후에 출근하는 AI부터 적용돼요</span>
          </div>
          <div className="flex-auto" />
          {!SLIDES && (
          <div role="radiogroup" aria-label="추천 설정" className="glass flex gap-0.5 rounded-full p-1">
            {PRESETS.map((p) => {
              const on = draft.preset === p.id;
              return (
                <button
                  key={p.id}
                  role="radio"
                  aria-checked={on}
                  title={p.note}
                  onClick={() => applyPreset(p.id)}
                  className="relative min-h-9 rounded-full border-0 bg-transparent px-4 text-[13px] font-medium"
                  style={{ color: on ? "#2B2520" : "var(--text)" }}
                >
                  {on && <motion.span layoutId="preset-pill" transition={spring} className="absolute inset-0 rounded-full" style={{ background: "var(--amber)" }} />}
                  <span className="relative">{p.label}</span>
                </button>
              );
            })}
            <span className="relative flex min-h-9 items-center rounded-full px-3 text-[12px]" style={{ color: draft.preset === "custom" ? "var(--text)" : "var(--text2)", opacity: draft.preset === "custom" ? 1 : 0.5 }}>
              {draft.preset === "custom" && <motion.span layoutId="preset-pill" transition={spring} className="absolute inset-0 rounded-full" style={{ background: "var(--chip)" }} />}
              <span className="relative">직접 설정</span>
            </span>
          </div>
          )}
        </div>

        {/* Prism Slides: the AI is picked here for everyone (the team's own AI rows below are not used there) */}
        {SLIDES && <SlidesAiCard fallback={project.team} />}

        {/* role cards */}
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
          {ROLES.map(({ key, name, desc, Icon }, i) => {
            const r = draft[key];
            return (
              <motion.section
                key={key}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...spring, delay: i * 0.05 }}
                className="glass flex flex-col gap-4 rounded-2xl p-5"
              >
                <div className="flex items-center gap-3">
                  <span className="glass-soft flex size-11 items-center justify-center rounded-[14px]">
                    <Icon size={20} />
                  </span>
                  <div className="flex flex-auto flex-col">
                    <span className="text-[15px] font-semibold">{name}</span>
                    <span className="text-[12px] text-ink-2">{desc}</span>
                  </div>
                  {key === "lead" ? (
                    <span className="rounded-full px-2.5 py-1 text-[12px] text-ink-2" style={{ background: "var(--chip)" }}>
                      1명
                    </span>
                  ) : (
                    <Stepper label={`${name} 최대 인원`} value={r.max} min={key === "managers" ? 0 : 1} max={12} onChange={(max) => setRole(key, { max })} />
                  )}
                </div>

                {!SLIDES && <RoleAgent uid={`set-${key}`} role={r} onChange={(patch) => setRole(key, patch)} />}
              </motion.section>
            );
          })}
        </div>

        {/* limits & policy */}
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          <Card title="동시에 일하는 인원" aside={<span className="font-mono text-[15px] font-semibold">{draft.concurrent}</span>}>
            <input
              type="range"
              min={1}
              max={16}
              value={draft.concurrent}
              onChange={(e) => setDraft({ ...draft, concurrent: Number(e.target.value) })}
              aria-label="동시에 일하는 인원 상한"
              className="w-full"
              style={{ accentColor: "var(--amber)" }}
            />
            <span className="text-[12px] leading-relaxed text-ink-2">팀장·작업자가 한 번에 이만큼까지 돌아요. 넘치면 순서를 기다려요.</span>
          </Card>


          <Card title="원래 폴더 지키기" aside={<Switch on={draft.safe} onChange={(safe) => setDraft({ ...draft, safe })} label="원래 폴더 지키기" />}>
            <span className="text-[12px] leading-relaxed text-ink-2">
              {draft.safe
                ? "팀은 프로젝트를 복사한 작업 공간에서 팀 전용 브랜치로 일해요. 원래 폴더는 그대로고, 결과는 총괄에게 \"PR 올려줘\"라고 하면 PR로 보내요. 기존 프로젝트를 가져왔다면 켜두세요."
                : "팀이 원래 폴더에서 바로 일하고, 결과도 바로 적용돼요. 처음부터 Prism으로 만든 프로젝트처럼 부담 없는 경우에만 꺼두세요."}
            </span>
          </Card>

          <Card title="끝난 일 자동으로 적용하기" aside={<Switch on={draft.autoMerge} onChange={(autoMerge) => setDraft({ ...draft, autoMerge })} label="끝난 일 자동으로 적용하기" />}>
            <span className="text-[12px] leading-relaxed text-ink-2">
              {draft.autoMerge
                ? "팀원이 일을 마치고 보고하면 총괄이 확인한 뒤 알아서 적용해요. 겹치는 부분이 있거나 검사에 실패할 때만 물어봐요. main에 올리기와 배포는 언제나 먼저 물어봐요."
                : "보고가 오면 '적용 대기'에 쌓이고, 보고 카드의 적용하기 버튼을 눌러야 적용돼요."}
            </span>
          </Card>

          <Card title="어드바이저 (작업자가 막히면 상위 모델에게 조언받기)" aside={<Switch on={draft.advisor} onChange={(advisor) => setDraft({ ...draft, advisor })} label="어드바이저" />}>
            <span className="text-[12px] leading-relaxed text-ink-2">
              {draft.advisor
                ? "작업자가 판단이 필요하면 팀장 모델(없으면 총괄 모델)에게 바로 조언을 받아요. 작업자 모델보다 강한 모델일 때만 붙고, 지원하지 않는 Claude 버전이면 평소처럼 실행돼요."
                : "작업자는 판단이 필요해도 조언을 받지 않고, 막히면 팀장이나 총괄에게 올려요."}
            </span>
          </Card>

          <Card title="크롬 쓰기 (팀원이 크롬을 열고 조작해요)" aside={<Switch on={draft.chrome} onChange={(chrome) => setDraft({ ...draft, chrome })} label="크롬 쓰기" />}>
            <span className="text-[12px] leading-relaxed text-ink-2">
              {draft.chrome
                ? "팀원이 웹을 열어 확인하거나 화면을 테스트하고 조사할 수 있어요. Claude는 Claude in Chrome 확장을 쓰고(크롬에 확장이 연결돼 있어야 해요), Codex와 Antigravity는 chrome-devtools 도구를 써요. 크롬 조작은 자동 허락 대상이 아니에요."
                : "팀원은 크롬을 쓰지 않아요."}
            </span>
          </Card>

          <Card title="작업 공간 분리" aside={<Switch on={draft.isolate} onChange={(isolate) => setDraft({ ...draft, isolate })} label="작업 공간 분리" />}>
            <span className="text-[12px] leading-relaxed text-ink-2">
              팀장과 작업자가 각자 따로 복사한 작업 공간에서 일하고, 끝나면 윗선이 확인해서 적용해요. 끄면 같은 폴더를 함께 써서 서로 덮어쓸 수 있어요.
            </span>
          </Card>
        </div>

        <Card title="안전한 일은 자동 허락" aside={<Switch on={autoAllowSafe} onChange={(on) => void setAutoAllowSafe(on)} label="안전한 일은 자동 허락" />}>
          <span className="text-[12px] leading-relaxed text-ink-2">
            작업 폴더 안의 평범한 개발 일은 팀원이 묻지 않고 해요: 파일 보기·찾기, 프로젝트에 정해진 부품 설치(새 부품 추가는 제외), 빌드·타입검사·테스트, 화면 캡처, 작업 폴더 안 파일 고치기·사진 자르기, 자기 브랜치에 저장(커밋). 파일 지우기·옮기기, 작업 폴더 밖에 쓰기, 관리자 권한(sudo), 인터넷에서 받아 바로 실행하기, 올리기(push)·되돌리기(reset)처럼 위험한 일은 계속 물어봐요. 여러 명령을 이어 붙였으면 하나라도 위험하면 물어요. 모든 팀에 적용되고, 끄면 안전한 일도 허락을 구해요.
          </span>
        </Card>

        {!SLIDES && <Card title="앱을 켜면 지난번 팀 자동 출근" aside={<Switch on={autoResume} onChange={(on) => void setAutoResume(on)} label="앱을 켜면 지난번에 일하던 팀 자동 출근" />}>
          <span className="text-[12px] leading-relaxed text-ink-2">
            앱을 끌 때 출근해 있던 팀들이 앱을 켜면 알아서 다시 출근해요. 모든 팀에 적용되는 설정이고, 팀은 하던 일을 이어서 해요.
          </span>
        </Card>}

        <Card title="창을 닫거나 앱을 끌 때 한 번 물어보기" aside={<Switch on={confirmQuit} onChange={(on) => void setConfirmQuit(on)} label="창을 닫거나 앱을 끌 때 한 번 물어보기" />}>
          <span className="text-[12px] leading-relaxed text-ink-2">
            팀원이 일하는 중에 창을 닫거나(Cmd+W) 앱을 끄면(Cmd+Q) 먼저 물어봐요. 끄면 묻지 않고 바로 꺼요. 일하는 팀원이 없을 때와 업데이트로 다시 켤 때는 묻지 않아요.
          </span>
        </Card>

        {/* the desktop app's own settings: a phone browser has no say over this computer's notifications */}
        {!isRemote && (
          <>
            <AppUpdate />
            <Card title="허락이 필요할 때 알림" aside={<Switch on={askAlert} onChange={(on) => void setAlert("ask", on)} label="허락이 필요할 때 알림" />}>
              <span className="text-[12px] leading-relaxed text-ink-2">
                팀원이 내 허락을 기다리면 컴퓨터 알림으로 알려줘요. 알림을 누르면 그 팀의 허락 칸이 열려요. 그 팀을 보고 있을 때는 알리지 않아요. 알림이 안 오면 컴퓨터의 시스템 설정 &rarr; 알림에서 Prism을 허용해 주세요.
              </span>
            </Card>
            <Card title="일이 끝나면 알림" aside={<Switch on={workAlert} onChange={(on) => void setAlert("work", on)} label="일이 끝나면 알림" />}>
              <span className="text-[12px] leading-relaxed text-ink-2">
                총괄에게 일이 끝났다는 보고가 오거나 마무리(적용)되면 알려줘요. 일이 실패하거나 막혔을 때도 알려줘요. 알림을 누르면 그 팀이 열려요. 그 팀을 보고 있을 때는 알리지 않아요.
              </span>
            </Card>
          </>
        )}

        {/* desktop only (also shown in dev previews so scripts/shot.mjs can open it) */}
        {IS_MAC && (!isRemote || import.meta.env.DEV) && (
          <Card
            title="macOS 권한 준비"
            aside={
              <button onClick={() => usePermSheet.getState().show()} className="glass-soft min-h-9 rounded-full px-4 text-[13px]">
                다시 열기
              </button>
            }
          >
            <span className="text-[12px] leading-relaxed text-ink-2">
              폴더 접근 · 화면 기록 · 알림 허락을 한 화면에서 다시 받아요. 일하는 도중에 macOS 허락 창이 자꾸 뜨면 여기서 &lsquo;전체 디스크 접근 권한&rsquo;을 켜 주세요.
            </span>
          </Card>
        )}

        <WorkCopies projectId={project.id} />

        <Card title="캐릭터 보기" aside={<Switch on={critters} onChange={setCritters} label="팀원 캐릭터 보기" />}>
          <span className="text-[12px] leading-relaxed text-ink-2">
            팀원들을 동글동글한 캐릭터로 보여줘요. 앱 화면 곳곳을 돌아다니며 자기 일이 있는 곳(작업 보드, 보고, 허락 요청, 편집 화면)으로 걸어가요. 이 기기에만 적용되고, 기기에서 &lsquo;동작 줄이기&rsquo;를 켜두면 움직임은 멈춰요.
          </span>
        </Card>

        {SLIDES && (
          <Card title="발표 자료 단축키">
            <span className="text-[12px] leading-relaxed text-ink-2">
              PPTX 화면에서 쓸 단축키 방식을 골라요. 이 기기에 저장되고, PPTX 화면 도구줄의 &lsquo;?&rsquo; 버튼이나 <kbd>?</kbd> 키로 목록을 볼 수 있어요.
            </span>
            <Suspense fallback={null}>
              <KeyStylePicker />
            </Suspense>
          </Card>
        )}

        <Card title="허락 방식">
          <div role="radiogroup" aria-label="허락 방식" className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            {PERMISSIONS.map((p) => {
              const on = draft.permissionMode === p.id;
              const tint = p.danger ? "var(--block)" : "var(--navy)";
              return (
                <button
                  key={p.id}
                  role="radio"
                  aria-checked={on}
                  onClick={() => setDraft({ ...draft, permissionMode: p.id })}
                  className="relative flex flex-col items-start gap-0.5 rounded-xl px-4 py-3 text-left transition-colors"
                  style={{
                    background: on ? (p.danger ? "var(--block-bg)" : "var(--glass2)") : "transparent",
                    border: `1.5px solid ${on ? tint : "var(--line)"}`,
                  }}
                >
                  <span className="text-[13.5px] font-semibold" style={{ color: on && p.danger ? "var(--block-ink)" : "var(--text)" }}>
                    {p.label}
                  </span>
                  <span className="text-[12px] text-ink-2">{p.note}</span>
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* floating save bar */}
      <AnimatePresence>
        {dirty && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={spring}
            className="glass fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100%-24px)] -translate-x-1/2 max-[820px]:bottom-[max(0.75rem,env(safe-area-inset-bottom))] items-center gap-3 rounded-full py-2 pr-2 pl-5"
          >
            <span className="size-2 rounded-full" style={{ background: "var(--amber)" }} />
            <span className="text-[13px] whitespace-nowrap">저장하지 않은 변경이 있어요</span>
            <button onClick={() => setDraft(saved)} className="min-h-9 rounded-full border-0 bg-transparent px-3.5 text-[13px] whitespace-nowrap text-ink-2">
              되돌리기
            </button>
            <button
              onClick={() => void saveTeam(draft)}
              className="min-h-9 rounded-full border-0 px-5 text-[13px] font-semibold whitespace-nowrap"
              style={{ background: "var(--amber)", color: "#2B2520", boxShadow: "0 8px 20px rgba(var(--amber-rgb),0.4)" }}
            >
              저장
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
