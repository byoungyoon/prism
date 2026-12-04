// macOS 권한 준비: AI 팀원이 일하는 도중에 'Prism이 … 폴더에 접근하려고 합니다' 같은 창이
// 뜨지 않도록, 필요한 허락을 한 화면에서 차례로 받아 둔다. 첫 실행 안내(Onboarding)의 한 단계로,
// 그리고 설정 화면의 '권한 준비 다시 열기'로 연다.
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { api, type FolderAccess, type PermPane, type PermStatus } from "../lib/api";
import { isRemote } from "../lib/transport";

const spring = { type: "spring" as const, stiffness: 300, damping: 30 };
export const IS_MAC = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

/** 이 기기에서 권한 준비 화면을 한 번 보여줬는가 (기존 사용자에게 한 번만 띄운다) */
const SEEN_KEY = "prism.permsSeen";
/** 폴더·알림은 묻지 않고 확인할 방법이 없어서, 마지막으로 해 본 결과를 기억해 둔다 */
const MEMO_KEY = "prism.permsMemo";

type Memo = { folders?: FolderAccess[]; notified?: boolean };
const readMemo = (): Memo => {
  try {
    return JSON.parse(localStorage.getItem(MEMO_KEY) ?? "{}") as Memo;
  } catch {
    return {};
  }
};
const writeMemo = (m: Memo) => {
  try {
    localStorage.setItem(MEMO_KEY, JSON.stringify(m));
  } catch {
    /* private mode */
  }
};
export const markPermsSeen = () => {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* private mode */
  }
};

/** 설정 화면 등에서 권한 준비 창을 연다 */
export const usePermSheet = create<{ open: boolean; show: () => void; hide: () => void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

const FOLDER_NAMES: Record<FolderAccess["id"], string> = { desktop: "데스크탑", documents: "문서", downloads: "다운로드" };

type State = "ok" | "todo" | "off" | "unknown";

function Badge({ state }: { state: State }) {
  const text = { ok: "허락됨", todo: "아직 안 함", off: "막혀 있음", unknown: "확인 필요" }[state];
  const bg = { ok: "var(--work)", todo: "var(--chip)", off: "var(--block)", unknown: "var(--chip)" }[state];
  const color = state === "ok" || state === "off" ? "#fff" : "var(--text2)";
  return (
    <span className="shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold" style={{ background: bg, color }}>
      {state === "ok" ? "✓ " : ""}
      {text}
    </span>
  );
}

function Row({ n, title, state, children }: { n: number; title: string; state: State; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 rounded-xl px-4 py-3" style={{ border: `1px solid ${state === "ok" ? "var(--work)" : "var(--line)"}` }}>
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold" style={{ background: state === "ok" ? "var(--work)" : "var(--chip)", color: state === "ok" ? "#fff" : "var(--text2)" }}>
        {state === "ok" ? "✓" : n}
      </span>
      <div className="flex min-w-0 flex-auto flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[14px] font-semibold">{title}</span>
          <Badge state={state} />
        </div>
        {children}
      </div>
    </li>
  );
}

const btn = "min-h-9 rounded-full px-4 text-[12.5px] font-semibold disabled:opacity-40";
const primary = { background: "var(--amber)", color: "#2B2520" };
const soft = { border: "1px solid var(--line)" };

/** 권한 항목 목록. 첫 실행 안내와 권한 준비 창이 같이 쓴다. */
export function PermissionList() {
  const [status, setStatus] = useState<PermStatus | null>(null);
  const [memo, setMemo] = useState<Memo>(readMemo);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api.permStatus().then(setStatus, () => setStatus({ mac: IS_MAC, screen: false, fullDisk: null }));
  }, []);
  useEffect(() => {
    refresh();
    // 시스템 설정에서 켜고 돌아오면 바로 반영한다
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const save = (m: Memo) => {
    setMemo(m);
    writeMemo(m);
  };
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
      refresh();
    }
  };
  const openPane = (pane: PermPane) => void run(`pane-${pane}`, () => api.permOpenSettings(pane));

  const fullDisk: State = status?.fullDisk === true ? "ok" : status?.fullDisk === false ? "todo" : "unknown";
  const deniedFolders = memo.folders?.filter((f) => !f.ok) ?? [];
  const folders: State = fullDisk === "ok" || (memo.folders && !deniedFolders.length) ? "ok" : deniedFolders.length ? "off" : "todo";
  const screen: State = status?.screen ? "ok" : "todo";
  const notify: State = memo.notified ? "ok" : "todo";

  return (
    <div className="flex flex-col gap-3">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        <Row n={1} title="전체 디스크 접근 권한 (추천)" state={fullDisk}>
          <span className="text-[12.5px] leading-relaxed text-ink-2">
            켜 두면 AI 팀원이 문서·데스크탑·다운로드나 다른 앱 폴더를 볼 때마다 묻는 창이 더 이상 뜨지 않아요. 아래 버튼을 누르고, 열린 목록에서 <b>Prism</b>을 켜 주세요.
            목록에 없으면 + 를 눌러 응용 프로그램 폴더의 Prism을 골라 주세요.
          </span>
          {fullDisk !== "ok" && (
            <div className="flex gap-2">
              <button className={btn} style={primary} disabled={busy !== null} onClick={() => openPane("full_disk")}>
                설정 열기
              </button>
            </div>
          )}
        </Row>

        <Row n={2} title="문서 · 데스크탑 · 다운로드 폴더" state={folders}>
          <span className="text-[12.5px] leading-relaxed text-ink-2">
            {fullDisk === "ok"
              ? "전체 디스크 접근 권한이 있어서 따로 허락할 필요 없어요."
              : "버튼을 누르면 macOS가 폴더마다 한 번씩 물어봐요. 모두 '허용'을 눌러 주세요. 지금 한 번 허락하면 일하는 도중에는 묻지 않아요."}
          </span>
          {memo.folders && fullDisk !== "ok" && (
            <span className="text-[12px] text-ink-2">
              {memo.folders.map((f) => `${FOLDER_NAMES[f.id]} ${f.ok ? "✓" : "✕"}`).join(" · ")}
            </span>
          )}
          {fullDisk !== "ok" && (
            <div className="flex flex-wrap gap-2">
              <button
                className={btn}
                style={folders === "ok" ? soft : primary}
                disabled={busy !== null}
                onClick={() => void run("folders", async () => save({ ...memo, folders: await api.permAskFolders() }))}
              >
                {busy === "folders" ? "허락 창을 기다리는 중…" : folders === "ok" ? "다시 확인" : "지금 허락하기"}
              </button>
              {deniedFolders.length > 0 && (
                <button className={btn} style={soft} disabled={busy !== null} onClick={() => openPane("files")}>
                  막힌 폴더 설정 열기
                </button>
              )}
            </div>
          )}
        </Row>

        <Row n={3} title="화면 기록" state={screen}>
          <span className="text-[12.5px] leading-relaxed text-ink-2">
            AI 팀원이 바뀐 화면을 사진으로 찍어 보여줄 때 필요해요. 허락한 뒤에는 Prism을 한 번 껐다 켜야 적용될 수 있어요.
          </span>
          {screen !== "ok" && (
            <div className="flex flex-wrap gap-2">
              <button className={btn} style={primary} disabled={busy !== null} onClick={() => void run("screen", async () => void (await api.permAskScreen()))}>
                허락하기
              </button>
              <button className={btn} style={soft} disabled={busy !== null} onClick={() => openPane("screen")}>
                설정 열기
              </button>
            </div>
          )}
        </Row>

        <Row n={4} title="알림" state={notify}>
          <span className="text-[12.5px] leading-relaxed text-ink-2">
            팀원이 허락을 기다리거나 일이 끝나면 알려줘요. 시험 알림을 보내면 macOS가 알림을 허용할지 물어봐요. 알림이 안 보이면 설정에서 Prism 알림을 켜 주세요.
          </span>
          <div className="flex flex-wrap gap-2">
            <button
              className={btn}
              style={notify === "ok" ? soft : primary}
              disabled={busy !== null}
              onClick={() => void run("notify", async () => {
                await api.permAskNotify();
                save({ ...memo, notified: true });
              })}
            >
              {notify === "ok" ? "다시 보내기" : "시험 알림 보내기"}
            </button>
            <button className={btn} style={soft} disabled={busy !== null} onClick={() => openPane("notifications")}>
              설정 열기
            </button>
          </div>
        </Row>
      </ol>
      {error && (
        <span role="alert" className="text-[12px]" style={{ color: "var(--block)" }}>
          {error}
        </span>
      )}
    </div>
  );
}

/** 권한 준비 창. 설정에서 열거나, 이미 첫 실행 안내를 마친 사람에게 이 기기에서 한 번 띄운다. */
export function PermissionSheet() {
  const { open, show, hide } = usePermSheet();

  useEffect(() => {
    if (isRemote || !IS_MAC) return;
    let seen = false;
    try {
      seen = localStorage.getItem(SEEN_KEY) === "1";
    } catch {
      return;
    }
    if (seen) return;
    // 첫 실행 안내를 아직 안 끝냈으면 그 안내가 권한 단계를 보여준다
    api.prefs().then((p) => p.onboarded && show(), () => {});
  }, [show]);

  const close = () => {
    markPermsSeen();
    hide();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="perm-sheet"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 z-[65] flex items-center justify-center overflow-y-auto py-8"
          style={{ background: "rgba(20,16,12,0.35)" }}
          onClick={(e) => e.target === e.currentTarget && close()}
        >
          <motion.section
            role="dialog"
            aria-label="권한 준비하기"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={spring}
            className="glass relative flex w-[min(600px,calc(100%-32px))] flex-col gap-5 rounded-[26px] p-7 max-[820px]:w-[calc(100%-24px)] max-[820px]:p-5"
          >
            <PermIntro />
            <PermissionList />
            <button onClick={close} className="min-h-11 rounded-full border-0 text-[14px] font-semibold" style={{ background: "var(--amber)", color: "#2B2520" }}>
              다 됐어요
            </button>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function PermIntro() {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="m-0 text-[22px] font-semibold">필요한 허락을 미리 받아 둘게요</h1>
      <p className="m-0 text-[13.5px] leading-relaxed text-ink-2">
        AI 팀원이 일하는 도중에 macOS 허락 창이 갑자기 뜨지 않도록, 지금 한 번에 받아 둬요. 위에서부터 차례로 눌러 주세요. 건너뛰어도 되고, 나중에 설정에서 다시 열 수 있어요.
      </p>
    </div>
  );
}
