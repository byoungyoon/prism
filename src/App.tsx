import { lazy, Suspense, useEffect, useState } from "react";
import { isRemote, onConnection } from "./lib/transport";
import { AnimatePresence, motion } from "motion/react";
import { useApp, type View } from "./store";
import { TopBar } from "./components/TopBar";
import { syncWorkMode } from "./modes/store";
import { AccountSheet } from "./components/AccountSheet";
import { Onboarding } from "./components/Onboarding";
import { PermissionSheet } from "./components/PermissionSetup";
import { UpdateBanner } from "./components/UpdateBanner";
import { QuitConfirm } from "./components/QuitConfirm";
import { CoatMenu } from "./components/CoatMenu";
import { InstallNotice } from "./components/InstallNotice";
import { useEngineEdit } from "./engines/editing";
import { HomeScreen } from "./screens/HomeScreen";
import { SlidesHome } from "./screens/SlidesHome";
import { SLIDES } from "./lib/variant";
import { useShallow } from "zustand/react/shallow";

// The first screen (home) is in the entry bundle; the rest loads when first shown, so the window
// paints sooner. SLIDES is fixed per build (lib/variant.ts): each app's bundle has only its own home.
const ModeScreen = lazy(() => import("./modes/ModeScreen").then((m) => ({ default: m.ModeScreen })));
const AgentScreen = lazy(() => import("./screens/AgentScreen").then((m) => ({ default: m.AgentScreen })));
const SettingsScreen = lazy(() => import("./screens/SettingsScreen").then((m) => ({ default: m.SettingsScreen })));
const EngineStage = lazy(() => import("./engines/EngineStage").then((m) => ({ default: m.EngineStage })));
// 대시보드 is Prism's only (Prism Slides never opens it)
const Dashboard = __PRISM_SLIDES__ ? () => null : lazy(() => import("./components/dashboard/Dashboard").then((m) => ({ default: m.Dashboard })));

const page = {
  initial: { opacity: 0, scale: 0.985 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.985 },
  transition: { type: "spring" as const, stiffness: 260, damping: 28 },
};

/** Keep the app exactly as tall as what's visible: on a phone the on-screen keyboard covers the
 * bottom of the layout viewport, which would hide the chat input. */
function useVisibleHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
      // iOS scrolls the page up to reveal the focused input; the app frame never scrolls
      if (window.scrollY || vv.offsetTop) window.scrollTo(0, 0);
    };
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    return () => {
      vv.removeEventListener("resize", apply);
      vv.removeEventListener("scroll", apply);
    };
  }, []);
}
function Screen({ view }: { view: View }) {
  switch (view.name) {
    case "home":
      // Prism Slides starts by choosing a work folder; Prism keeps its project list
      return SLIDES ? <SlidesHome /> : <HomeScreen />;
    case "main":
      return <ModeScreen />;
    case "agent":
      return <AgentScreen id={view.id} />;
    case "settings":
      return <SettingsScreen />;
  }
}

function viewKey(v: View) {
  if (v.name === "agent") return `agent:${v.id}`;
  return v.name;
}

function ErrorToast() {
  const { error, setError } = useApp(useShallow((s) => ({ error: s.error, setError: s.setError })));
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error, setError]);
  return (
    <AnimatePresence>
      {error && (
        <motion.div
          role="alert"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          className="glass absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-3 text-[13px]"
          style={{ border: "1px solid var(--block)" }}
        >
          <span className="size-2 shrink-0 rounded-full" style={{ background: "var(--block)" }} />
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-xs text-ink-2 underline">
            닫기
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** 기념 선물 안내: 닫을 때까지 남는다 */
function GiftNotice() {
  const { message, close } = useApp(useShallow((s) => ({ message: s.giftNotice, close: s.closeGiftNotice })));
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          className="glass absolute top-[104px] left-1/2 max-[820px]:top-[148px] z-50 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 rounded-2xl py-2.5 pr-2.5 pl-4 text-[13px] font-medium"
          style={{ border: "1.5px solid var(--amber)", boxShadow: "var(--shadow)" }}
        >
          <span aria-hidden="true">🎁</span>
          <span>{message}</span>
          <button onClick={close} className="min-h-8 shrink-0 rounded-full border-0 px-3.5 text-[12.5px] font-semibold" style={{ background: "var(--amber)", color: "#2B2520" }}>
            확인
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Phone only: a small pill while the live connection is down and being re-established. */
function ReconnectBadge() {
  const [up, setUp] = useState(true);
  useEffect(() => (isRemote ? onConnection(setUp) : undefined), []);
  if (up) return null;
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-2 z-50 -translate-x-1/2 rounded-full px-3 py-1 text-xs"
      style={{ background: "var(--text)", color: "var(--bg1)", opacity: 0.9 }}
    >
      다시 연결 중…
    </div>
  );
}

export default function App() {
  const { dark, view, init, go } = useApp(useShallow((s) => ({ dark: s.dark, view: s.view, init: s.init, go: s.go })));
  // only whether there is a team: subscribing to the snapshot would re-render the whole app on every update
  const hasTeam = useApp((s) => !!(s.projectId && s.teams[s.projectId]));
  // an outside editor (figcraft…) open on a team's file: it takes the main area while the main view shows
  const editTarget = useEngineEdit((s) => s.target);
  const tucked = useEngineEdit((s) => s.tucked);
  // 확장의 대시보드: 지금 화면 자리를 대신 차지한다
  const dash = useApp((s) => s.dashboardOpen);
  const editing = !!editTarget && !tucked && view.name === "main" && !dash;

  useVisibleHeight();

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    void syncWorkMode();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("t-dark", dark);
    root.classList.toggle("t-light", !dark);
  }, [dark]);

  // team screens need a team
  useEffect(() => {
    if ((view.name === "main" || view.name === "agent") && !hasTeam) go({ name: "home" });
  }, [view, hasTeam, go]);

  return (
    <div
      className="relative flex h-full max-w-full flex-col overflow-hidden"
      style={{ background: "linear-gradient(160deg, var(--bg1), var(--bg2))", color: "var(--text)" }}
    >
      {/* clipped on their own: blobs poking past the window made the app frame scrollable */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-[180px] left-[30%] size-[520px] rounded-full" style={{ background: "radial-gradient(closest-side, var(--blob1), transparent)" }} />
        <div className="absolute -right-[120px] -bottom-[160px] size-[460px] rounded-full" style={{ background: "radial-gradient(closest-side, var(--blob2), transparent)" }} />
      </div>

      <TopBar />

      <AnimatePresence mode="wait">
        {/* hidden, not unmounted, while editing or on the 대시보드: 사무실(고양이·휴게실), chat drafts and open panels keep their state */}
        <motion.div key={viewKey(view)} {...page} hidden={editing || dash} className="relative flex min-h-0 flex-auto flex-col">
          <Suspense fallback={null}>
            <Screen view={view} />
          </Suspense>
        </motion.div>
      </AnimatePresence>
      {/* 대시보드는 열 때만 붙여서 웹 칸이 사무실 위에 남지 않게 한다 */}
      {dash && (
        <div className="relative flex min-h-0 min-w-0 flex-auto flex-col p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] max-[820px]:p-2">
          <Suspense fallback={null}>
            <Dashboard />
          </Suspense>
        </div>
      )}
      {/* kept mounted while a file is open, so the editor's unsaved edits survive a trip to another screen */}
      {editTarget && (
        <Suspense fallback={null}>
          <EngineStage target={editTarget} hidden={!editing} />
        </Suspense>
      )}

      {editTarget && tucked && view.name === "main" && !dash && (
        <button onClick={() => useEngineEdit.setState({ tucked: false })} className="glass mx-auto mb-2 min-h-8 max-w-[calc(100%-24px)] shrink-0 truncate rounded-full px-4 text-[12.5px] font-semibold" style={{ border: "1.5px solid var(--amber)" }}>
          열어 둔 파일 편집으로 돌아가기
        </button>
      )}

      <AccountSheet />
      <Onboarding />
      <PermissionSheet />
      <UpdateBanner />
      <InstallNotice />
      <QuitConfirm />
      <CoatMenu />
      <GiftNotice />
      <ReconnectBadge />
      <ErrorToast />
    </div>
  );
}
