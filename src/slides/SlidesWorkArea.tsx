// Prism Slides 작업 화면: 위쪽에 파일 탭 줄, 아래에 고른 파일. 발표 파일은 PptxMode(총괄 채팅 + 발표 미리보기)로,
// 사진·PDF·글 파일은 MaterialView로 연다. 탭 상태는 작업 폴더별로 기억한다(localStorage).
// DeckPreview 안쪽은 건드리지 않는다: 파일 경로 prop과 저장 상태 보고만 쓴다.
// 발표 파일은 DeckPreview가 고친 뒤 잠깐 쉬면 자동 저장한다. 여기서는 저장될 때마다, 그리고 AI(바깥)가 파일을
// 바꾼 것을 알아챌 때 작업 폴더의 `.prism-history/`에 사본을 남긴다(versions.ts). 탭 오른쪽 클릭·파일 메뉴의
// '이전 버전 보기'에서 골라 되돌린다.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type FolderDoc } from "../lib/api";
import { useApp } from "../store";
import { PptxMode } from "../modes/PptxMode";
import { DEFAULT_DECK_FILE, type SaveState } from "../modes/DeckPreview";
import { setViewedFile, takeRequestedFile } from "./viewed";
import { MaterialView, extOf } from "./MaterialView";
import { blankDeckBytes } from "./blankDeck";
import { toBase64 } from "../engines/bytes";
import { history, setHistoryOpener, type FileVersion } from "./versions";
import { VersionsDialog } from "./VersionsDialog";

type Kind = "deck" | "material";
/** 탭 한 개. stamp·changed·gone은 화면에서만 쓰고 저장하지 않는다 */
interface Tab {
  path: string;
  kind: Kind;
  /** the file's stamp when this tab last showed it (for the "바뀜" mark) */
  stamp?: string;
  /** the AI changed it while another tab was showing */
  changed?: boolean;
  /** the file is gone from the folder */
  gone?: boolean;
}
type Queued = { type: "switch" | "close"; path: string } | null;
/** 탭 오른쪽 클릭 메뉴 */
type TabMenu = { path: string; x: number; y: number } | null;
/** 내 저장 직후 이만큼은 바뀐 파일을 AI 변경으로 보지 않는다 (저장한 사본이 먼저 남도록) */
const OWN_SAVE_QUIET_MS = 6000;

const POLL_MS = 3000;
const keyFor = (folder: string) => `prism-slides-tabs:${folder}`;
export const kindOf = (name: string): Kind => (extOf(name) === "pptx" || extOf(name) === "deckcraft" ? "deck" : "material");
const isSaving = (s: SaveState) => s === "pending" || s === "saving" || s === "retrying";

interface Saved {
  tabs: { path: string; kind: Kind }[];
  active: string | null;
}

function loadSaved(folder: string): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(folder)) ?? "null");
    if (v && Array.isArray(v.tabs)) {
      const tabs = v.tabs.filter((t: { path?: unknown }) => t && typeof t.path === "string").map((t: { path: string }) => ({ path: t.path, kind: kindOf(t.path) }));
      return { tabs, active: typeof v.active === "string" ? v.active : null };
    }
  } catch {
    // 저장된 값이 깨졌으면 그냥 새로 연다
  }
  return { tabs: [], active: null };
}

export function SlidesWorkArea() {
  const pid = useApp((s) => s.projectId);
  const folder = useApp((s) => s.projects.find((p) => p.id === s.projectId)?.path ?? "");

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [docs, setDocs] = useState<FolderDoc[]>([]);
  const [menu, setMenu] = useState(false);
  const [deckSave, setDeckSave] = useState<SaveState>("idle");
  const [queued, setQueued] = useState<Queued>(null);
  const [tabMenu, setTabMenu] = useState<TabMenu>(null);
  /** '이전 버전 보기' 창을 연 파일 */
  const [versionsFor, setVersionsFor] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const setError = useApp((s) => s.setError);
  /** the deck the side preview shows while a file tab is active */

  // the latest tabs and active tab for the timer (it must not restart on every change)
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(active);
  activeRef.current = active;

  // ── 이전 버전 사본 ──
  /** 파일별로 마지막으로 사본을 남긴(또는 확인한) 내용의 stamp */
  const histStamp = useRef(new Map<string, string>());
  /** 사본 일은 한 줄로 (저장 사본과 AI 변경 사본이 엇갈리지 않게) */
  const histQueue = useRef<Promise<unknown>>(Promise.resolve());
  /** 지금 탭의 내 저장이 마지막으로 움직인 때 */
  const ownSaveAt = useRef(0);
  const busyRef = useRef(false);
  const ctx = useRef({ pid, folder });
  ctx.current = { pid, folder };
  const enqueue = <T,>(job: () => Promise<T>): Promise<T> => {
    const next = histQueue.current.then(job, job);
    histQueue.current = next.catch(() => undefined);
    return next;
  };
  /** 지금 파일 내용을 사본으로 남긴다 (이미 남긴 내용이면 건너뛴다). "outside"는 AI(바깥)가 바꾼 것 */
  const keepNow = (path: string, tag: "save" | "outside") =>
    enqueue(async () => {
      const { pid: p, folder: f } = ctx.current;
      if (!p || !f) return;
      const got = await api.leadFileBytes(p, path).catch(() => null);
      if (!got || histStamp.current.get(path) === got.stamp) return;
      await history.keep(f, path, got.b64, tag).catch(() => undefined);
      histStamp.current.set(path, got.stamp);
    });
  // 파일 메뉴(DeckEditor)의 '이전 버전 보기'는 지금 보는 발표 탭의 창을 연다
  setHistoryOpener(() => {
    const a = activeRef.current;
    if (a && kindOf(a) === "deck") setVersionsFor(a);
  });
  useEffect(() => () => setHistoryOpener(null), []);
  // 다른 폴더·프로젝트로 가면 처음부터
  useEffect(() => {
    histStamp.current = new Map();
  }, [pid, folder]);

  // '+' 메뉴는 '+'의 오른쪽 끝에 맞춰 왼쪽으로 펼친다. 그래도 창(앱 화면) 밖으로 넘치면 창 안으로 밀어 넣는다.
  // 앱 최상위(App.tsx)가 overflow-hidden이라 창 밖은 잘리므로 창 너비 기준으로 맞춘다.
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    el.style.transform = "";
    const r = el.getBoundingClientRect();
    const pad = 8;
    const vw = document.documentElement.clientWidth;
    let dx = 0;
    if (r.right > vw - pad) dx = vw - pad - r.right;
    if (r.left + dx < pad) dx = pad - r.left;
    el.style.transform = dx ? `translateX(${dx}px)` : "";
  }, [menu]);

  const activeTab = tabs.find((t) => t.path === active) ?? null;
  /** a deck tab with edits still being saved: switching now would lose them */
  const busySave = activeTab?.kind === "deck" && isSaving(deckSave);
  busyRef.current = busySave;

  // 내 저장: 움직이는 동안은 AI 변경으로 보지 않고, 저장이 끝나면 그 내용을 사본으로 남긴다
  useEffect(() => {
    if (activeTab?.kind !== "deck" || deckSave === "idle") return;
    ownSaveAt.current = Date.now();
    if (deckSave === "saved" && active) void keepNow(active, "save");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckSave]);

  // 발표 탭을 처음 볼 때: 지금 내용을 사본으로 (지난 사본과 다르면 앱이 꺼진 사이 AI가 바꾼 것이다)
  useEffect(() => {
    for (const t of tabs) if (t.kind === "deck" && !histStamp.current.has(t.path) && !t.gone) void keepNow(t.path, "outside");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.map((t) => t.path).join("\n"), pid, folder]);

  // 처음 열 때: 지난번 탭을 되살리고, 첫 화면이 고른 파일이 있으면 그 탭을 맨 앞에 연다
  useEffect(() => {
    const saved = loadSaved(folder);
    let next: Tab[] = saved.tabs.map((t) => ({ path: t.path, kind: t.kind }));
    const req = takeRequestedFile();
    if (req && !next.some((t) => t.path === req)) next = [...next, { path: req, kind: kindOf(req) }];
    if (next.length === 0) next = [{ path: DEFAULT_DECK_FILE, kind: "deck" }];
    let act = req ?? saved.active ?? next[0].path;
    if (!next.some((t) => t.path === act)) act = next[0].path;
    setTabs(next);
    setActive(act);
    setReady(true);
  }, [folder]);

  // 탭 상태 저장 (폴더별)
  useEffect(() => {
    if (!ready) return;
    localStorage.setItem(keyFor(folder), JSON.stringify({ tabs: tabs.map(({ path, kind }) => ({ path, kind })), active }));
  }, [ready, folder, tabs, active]);

  // 지금 보는 파일을 총괄에게 알린다 (api.sendToLead가 '[지금 보는 파일: …]'을 붙인다)
  useEffect(() => {
    if (!pid || !active) return;
    setViewedFile({ projectId: pid, path: active });
    return () => setViewedFile(null);
  }, [pid, active]);


  // 3초마다: 폴더 파일 목록, 각 탭 파일의 변경(stamp). 보고 있는 탭은 최신으로 맞추고, 다른 탭은 바뀌었으면 표시한다
  useEffect(() => {
    if (!ready || !pid) return;
    let alive = true;
    const tick = async () => {
      const list = await api.folderDocs(folder).catch(() => null);
      if (!alive) return;
      if (list) setDocs(list);
      const cur = tabsRef.current;
      const act = activeRef.current;
      const stamps = await Promise.all(cur.map((t) => api.leadFileStamp(pid, t.path).catch(() => null)));
      if (!alive) return;
      // 발표 파일이 내 저장 말고 바뀌었으면(AI가 고침): 바뀌기 전 사본에 'AI가 바꾸기 전' 표시를 하고 새 내용도 남긴다
      const quiet = busyRef.current || Date.now() - ownSaveAt.current < OWN_SAVE_QUIET_MS;
      cur.forEach((t, i) => {
        const s = stamps[i];
        const seen = histStamp.current.get(t.path);
        if (t.kind !== "deck" || !s || s === "missing" || seen === undefined || s === seen) return;
        if (t.path === act && quiet) return;
        void keepNow(t.path, "outside");
      });
      setTabs((prev) =>
        prev.map((t) => {
          const i = cur.findIndex((c) => c.path === t.path);
          const s = i >= 0 ? stamps[i] : null;
          // 없어짐은 작업 폴더(고른 폴더)에도 없고 총괄 작업 복사본에도 없을 때만 띄운다.
          // 총괄 쪽은 커밋된 파일만 보므로, 폴더에 있는 파일을 '없어짐'으로 잘못 띄우지 않게 한다.
          const inFolder = list ? list.some((d) => d.name === t.path) : null;
          const inLead = s == null ? null : s !== "missing";
          if (inFolder === null && inLead === null) return t;
          const gone = inFolder === true || inLead === true ? false : true;
          if (s == null) return { ...t, gone };
          if (t.path === act) return { ...t, stamp: s, changed: false, gone };
          if (t.stamp === undefined) return { ...t, stamp: s, gone };
          return { ...t, changed: t.changed || s !== t.stamp, gone };
        }),
      );
    };
    void tick();
    const h = setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(h);
    };
  }, [ready, pid, folder]);

  // 저장이 끝나면 미뤄 둔 탭 전환·닫기를 한다
  useEffect(() => {
    if (!queued || busySave) return;
    setQueued(null);
    if (queued.type === "switch") setActive(queued.path);
    else closeNow(queued.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, busySave]);

  const activate = (path: string) => {
    if (path === active) return;
    if (busySave) {
      setQueued({ type: "switch", path });
      return;
    }
    setActive(path);
  };

  const openFile = (name: string) => {
    setMenu(false);
    if (!tabs.some((t) => t.path === name)) setTabs((prev) => [...prev, { path: name, kind: kindOf(name) }]);
    activate(name);
  };

  /** '새 발표 만들기': 작업 폴더에 빈 발표 파일을 만들고 그 탭을 연다. 같은 이름이 있으면 번호를 붙인다 */
  const newDeck = async () => {
    if (!pid || creating) return;
    setCreating(true);
    try {
      let name = "새 발표.pptx";
      for (let n = 2; n < 100; n++) {
        // 목록에 없고, 총괄 쪽에도 없을 때만 쓴다 (에러는 없는 것으로 본다: 저장할 때 다시 알려 준다)
        const taken = docs.some((d) => d.name === name) || (await api.leadFileStamp(pid, name).catch(() => "missing")) !== "missing";
        if (!taken) break;
        name = `새 발표 ${n}.pptx`;
      }
      // 발표 탭은 총괄 쪽 작업 복사본에서 읽으므로 같은 곳에 쓴다 (작업 폴더와 같은 파일이 된다)
      await api.leadFileSave(pid, name, toBase64(blankDeckBytes()));
      openFile(name);
    } catch (e) {
      setError(e);
    } finally {
      setCreating(false);
    }
  };

  function closeNow(path: string) {
    const i = tabs.findIndex((t) => t.path === path);
    const next = tabs.filter((t) => t.path !== path);
    setTabs(next);
    if (path === active) setActive(next[Math.max(0, i - 1)]?.path ?? null);
  }

  /** 탭 닫기: 저장할 게 남아 있으면 저장이 끝난 뒤에 닫는다 */
  const askClose = (path: string) => {
    setTabMenu(null);
    if (path === active && busySave) {
      setQueued({ type: "close", path });
      return;
    }
    closeNow(path);
  };

  /** '이 버전으로 되돌리기': 지금 상태를 먼저 사본으로 남기고, 고른 버전을 파일에 쓴다 (열린 화면은 바뀐 파일을 다시 읽는다) */
  const restoreVersion = (path: string, v: FileVersion) =>
    enqueue(async () => {
      const { pid: p, folder: f } = ctx.current;
      if (!p || !f) throw new Error("작업 폴더가 없어요");
      const b64 = await history.read(f, path, v.id);
      const cur = await api.leadFileBytes(p, path).catch(() => null);
      if (cur) await history.keep(f, path, cur.b64, "restore");
      const stamp = await api.leadFileSave(p, path, b64);
      await history.keep(f, path, b64, "restored").catch(() => undefined);
      histStamp.current.set(path, stamp);
    });

  // 탭 메뉴: 바깥을 누르거나 Esc면 닫는다
  useEffect(() => {
    if (!tabMenu) return;
    const off = () => setTabMenu(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && off();
    window.addEventListener("pointerdown", off);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("pointerdown", off);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", off);
    };
  }, [tabMenu]);

  const move = (from: string, to: string) => {
    setTabs((prev) => {
      const a = prev.find((t) => t.path === from);
      if (!a) return prev;
      const rest = prev.filter((t) => t.path !== from);
      const at = rest.findIndex((t) => t.path === to);
      rest.splice(at < 0 ? rest.length : at, 0, a);
      return rest;
    });
  };

  if (!ready) return null;

  // the deck this tab shows (a file tab hides the preview, so only a deck tab reaches it)
  const deckFile = activeTab?.kind === "deck" ? activeTab.path : undefined;
  const isMaterial = activeTab?.kind === "material";

  return (
    <div className="relative flex min-h-0 min-w-0 flex-auto flex-col">
      {/* 탭이 하나도 없으면 탭 줄과 '+'를 감춘다 (가운데 시작 영역이 대신한다) */}
      {tabs.length > 0 && (
      /* '+'는 가로 스크롤 줄 밖에 둔다: 안에 있으면 열리는 메뉴가 잘려서 아무 반응 없어 보인다 */
      <div className="relative flex min-w-0 items-end gap-1 px-3 pt-2 max-[820px]:px-2">
      <div className="flex min-w-0 flex-auto items-end gap-1 overflow-x-auto" role="tablist" aria-label="열린 파일">
        {tabs.map((t) => {
          const on = t.path === active;
          const dirty = on && busySave;
          return (
            <div
              key={t.path}
              draggable
              onDragStart={() => setDragging(t.path)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragging && dragging !== t.path) move(dragging, t.path);
                setDragging(null);
              }}
              onDragEnd={() => setDragging(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setTabMenu({ path: t.path, x: e.clientX, y: e.clientY });
              }}
              className="flex max-w-[220px] min-w-0 shrink-0 items-center gap-1 rounded-t-lg px-2.5 py-1.5 text-[13px]"
              style={{ background: on ? "var(--glass2)" : "transparent", opacity: t.gone ? 0.5 : 1, fontWeight: on ? 600 : 400 }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => activate(t.path)}
                title={t.gone ? `${t.path} (폴더에서 없어졌어요)` : t.path}
                className="flex min-w-0 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit"
              >
                <span className="truncate" style={{ textDecoration: t.gone ? "line-through" : "none" }}>
                  {t.path}
                </span>
                {dirty && <span aria-label="저장 안 된 변경 있음 (곧 자동 저장돼요)" title="곧 자동 저장돼요" className="text-[10px]" style={{ color: "var(--amber)" }}>●</span>}
                {t.changed && !on && <span className="shrink-0 rounded px-1 text-[10.5px]" style={{ background: "var(--amber)", color: "#2b2520" }}>바뀜</span>}
                {t.gone && <span className="shrink-0 text-[10.5px] text-ink-2">없어짐</span>}
              </button>
              <button type="button" onClick={() => askClose(t.path)} aria-label={`${t.path} 닫기`} className="shrink-0 rounded border-0 bg-transparent px-1 text-[14px] leading-none text-ink-2">
                ×
              </button>
            </div>
          );
        })}
      </div>
        <div className="relative shrink-0 pb-1">
          <button type="button" aria-expanded={menu} onClick={() => setMenu((v) => !v)} className="min-h-8 rounded-lg border-0 px-2.5 text-[15px] font-semibold" style={{ background: "var(--glass2)" }}>
            +
          </button>
          {menu && (
            <div ref={menuRef} role="menu" aria-label="작업 폴더 파일" className="glass absolute top-full right-0 z-20 mt-1 flex max-h-[320px] w-[260px] max-w-[calc(100vw-16px)] flex-col gap-0.5 overflow-y-auto rounded-xl p-1.5">
              {docs.length === 0 && <span className="px-2 py-2 text-[12.5px] text-ink-2">이 폴더에 열 파일이 없어요.</span>}
              {docs.map((d) => (
                <button key={d.path} type="button" role="menuitem" onClick={() => openFile(d.name)} className="flex items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13px]">
                  <span className="shrink-0 rounded px-1.5 text-[10.5px] font-semibold" style={{ background: d.kind === "deck" ? "var(--amber)" : "var(--chip)", color: d.kind === "deck" ? "#2b2520" : "var(--text)" }}>
                    {d.kind === "deck" ? "발표" : "자료"}
                  </span>
                  <span className="min-w-0 truncate">{d.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      )}

      {queued && <p className="m-0 px-4 py-1 text-[12.5px] text-ink-2">저장하는 중이에요. 저장이 끝나면 바로 바뀌어요.</p>}
      {tabMenu && (
        <div
          role="menu"
          aria-label={`${tabMenu.path} 탭 메뉴`}
          onPointerDown={(e) => e.stopPropagation()}
          className="glass fixed z-40 flex w-[200px] flex-col gap-0.5 rounded-xl p-1.5 text-[13px]"
          style={{ left: Math.min(tabMenu.x, window.innerWidth - 208), top: tabMenu.y + 4 }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={kindOf(tabMenu.path) !== "deck"}
            title={kindOf(tabMenu.path) !== "deck" ? "발표 파일만 이전 버전이 남아요" : "자동 저장된 지난 버전을 보고 되돌려요"}
            onClick={() => {
              setVersionsFor(tabMenu.path);
              setTabMenu(null);
            }}
            className="rounded-lg border-0 bg-transparent px-2 py-1.5 text-left hover:bg-[var(--chip)] disabled:opacity-50"
          >
            이전 버전 보기…
          </button>
          <button type="button" role="menuitem" onClick={() => askClose(tabMenu.path)} className="rounded-lg border-0 bg-transparent px-2 py-1.5 text-left hover:bg-[var(--chip)]">
            탭 닫기
          </button>
        </div>
      )}
      {versionsFor && (
        <VersionsDialog
          folder={folder}
          name={versionsFor}
          busy={versionsFor === active && busySave}
          onRestore={(v) => restoreVersion(versionsFor, v)}
          onClose={() => setVersionsFor(null)}
        />
      )}

      {activeTab ? (
        <div className="relative flex min-h-0 min-w-0 flex-auto flex-col">
          <PptxMode
            deckFile={deckFile}
            onDeckState={setDeckSave}
            sideView={isMaterial ? <MaterialView key={activeTab.path} path={activeTab.path} /> : undefined}
          />
        </div>
      ) : (
        <div className="m-auto flex w-full max-w-[460px] flex-col items-center gap-5 p-6 text-center">
          <p className="m-0 text-[13px] text-ink-2">
            작업 폴더 · <span className="font-mono">{folder.split(/[\\/]/).filter(Boolean).pop() ?? folder}</span>
          </p>
          <button
            type="button"
            onClick={() => void newDeck()}
            disabled={creating || !pid}
            className="flex w-full flex-col items-center gap-1 rounded-2xl border-0 px-6 py-5 disabled:opacity-60"
            style={{ background: "var(--amber)", color: "#2b2520", boxShadow: "var(--plane-shadow)" }}
          >
            <span className="text-[18px] font-bold">{creating ? "만드는 중이에요…" : "새 발표 만들기"}</span>
            <span className="text-[12.5px] opacity-80">작업 폴더에 빈 발표 파일(.pptx)을 만들고 바로 열어요</span>
          </button>
          <div className="glass w-full rounded-xl p-3 text-left">
            <p className="m-0 px-1 pb-2 text-[13px] font-semibold">폴더 파일 열기</p>
            {docs.length === 0 && <p className="m-0 px-1 py-2 text-[12.5px] text-ink-2">이 폴더에 열 파일이 없어요.</p>}
            <div className="flex flex-col gap-0.5">
              {docs.slice(0, 6).map((d) => (
                <button key={d.path} type="button" onClick={() => openFile(d.name)} className="flex items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-2 text-left text-[13px] hover:bg-[var(--chip)]">
                  <span className="shrink-0 rounded px-1.5 text-[10.5px] font-semibold" style={{ background: d.kind === "deck" ? "var(--amber)" : "var(--chip)", color: d.kind === "deck" ? "#2b2520" : "var(--text)" }}>
                    {d.kind === "deck" ? "발표" : "자료"}
                  </span>
                  <span className="min-w-0 truncate">{d.name}</span>
                </button>
              ))}
            </div>
            {docs.length > 6 && <p className="m-0 px-1 pt-2 text-[12px] text-ink-2">나머지 {docs.length - 6}개는 탭을 연 뒤 ‘+’에서 골라요.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
