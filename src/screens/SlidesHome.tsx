// Prism Slides 첫 화면: '작업 폴더 고르기'. 고른 폴더가 곧 작업 공간이 된다 (그 폴더를 루트로 한 프로젝트).
// 폴더 고르기, 새 폴더 만들기(기본 위치 ~/Prism Slides/<이름>), 최근 폴더 목록, 고른 폴더의 파일 목록.
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type FolderDoc, type RecentFolder } from "../lib/api";
import { isLive, useApp } from "../store";
import { requestOpenFile } from "../slides/viewed";
import { DocToDeck } from "../deckai/DocToDeck";

const messageOf = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
const shortPath = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");

const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** 이번 실행에서 마지막 폴더를 이미 자동으로 열었는가 */
let autoOpened = false;

export function SlidesHome() {
  const root = useApp((s) => s.root);
  const [recent, setRecent] = useState<RecentFolder[]>([]);
  /** the folder whose files are listed on the right */
  const [sel, setSel] = useState<RecentFolder | null>(null);
  const [docs, setDocs] = useState<FolderDoc[] | null>(null);
  const [docsErr, setDocsErr] = useState("");
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .recentFolders()
      .then((list) => {
        setRecent(list);
        // 다음에 켜면 마지막 폴더를 바로 연다 (첫 화면 건너뜀). 한 번만: '폴더 바꾸기'로 돌아와도 다시 열지 않는다
        const last = list[0];
        if (!autoOpened && last?.exists) {
          autoOpened = true;
          void openFolder(last.path);
        }
      })
      .catch((e) => useApp.getState().setError(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the files of the chosen folder (read again when the folder is picked)
  useEffect(() => {
    if (!sel || !sel.exists) return;
    let alive = true;
    setDocs(null);
    setDocsErr("");
    api
      .folderDocs(sel.path)
      .then((d) => alive && setDocs(d))
      .catch((e) => {
        if (!alive) return;
        setDocs([]);
        setDocsErr(messageOf(e));
      });
    return () => {
      alive = false;
    };
  }, [sel]);

  /** 폴더를 작업 공간으로 연다: 프로젝트를 만들거나(이미 있으면 그대로) 다시 열고, 총괄을 출근시킨다 */
  const openFolder = async (path: string, file?: string, draft?: string) => {
    if (busy) return;
    setBusy(true);
    const st = useApp.getState();
    try {
      const p = await api.importProject(path);
      await st.loadProjects();
      setRecent(await api.touchRecentFolder(p.path));
      if (file) requestOpenFile(file);
      if (isLive(st.teams[p.id])) {
        await st.openProject(p.id);
        st.go({ name: "main" });
      } else {
        await st.startTeam(p.id, p.path);
      }
      // 문서로 초안: 팀이 출근한 뒤 총괄에게 요청을 보낸다
      if (draft) await api.sendToLead(p.id, draft);
    } catch (e) {
      st.setError(e);
    } finally {
      setBusy(false);
    }
  };

  const pickFolder = async () => {
    try {
      const dir = await open({ directory: true, title: "작업 폴더 고르기", defaultPath: root || undefined });
      if (typeof dir === "string") await openFolder(dir);
    } catch (e) {
      useApp.getState().setError(e);
    }
  };

  const createNew = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    let p;
    try {
      p = await useApp.getState().createProject(name);
    } finally {
      setBusy(false);
    }
    if (p) {
      setNaming(false);
      setNewName("");
      await openFolder(p.path);
    }
  };

  const forget = async (f: RecentFolder) => {
    try {
      setRecent(await api.forgetRecentFolder(f.path));
      if (sel?.path === f.path) setSel(null);
    } catch (e) {
      useApp.getState().setError(e);
    }
  };

  const deckCount = docs?.filter((d) => d.kind === "deck").length ?? 0;

  return (
    <div className="relative flex min-h-0 flex-auto flex-col overflow-y-auto overflow-x-hidden" style={{ color: "var(--text)" }}>
      <div className="relative mx-auto flex w-full max-w-[1000px] flex-wrap items-start gap-8 px-8 pt-10 pb-10 max-[820px]:gap-5 max-[820px]:px-4 max-[820px]:pt-5">
        <section aria-labelledby="h-folders" className="flex min-w-0 flex-[1_1_360px] flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold tracking-[0.04em] text-ink-2">Prism Slides</span>
            <h1 id="h-folders" className="m-0 text-[26px] leading-[1.3] font-semibold max-[820px]:text-[22px]">
              어느 작업 폴더에서 일할까요?
            </h1>
            <span className="text-[13px] leading-[1.55] text-ink-2">폴더를 고르면 그 안의 발표 파일과 사진·문서를 바로 쓸 수 있어요.</span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void pickFolder()} className="glass min-h-11 flex-auto rounded-xl border-0 px-4 text-[14px] font-semibold disabled:opacity-50">
              폴더 열기
            </button>
            <button type="button" disabled={busy} onClick={() => setNaming((v) => !v)} className="min-h-11 flex-auto rounded-xl border-0 px-4 text-[14px] font-semibold disabled:opacity-50" style={{ background: "var(--amber)", color: "#2b2520" }}>
              새 폴더 만들기
            </button>
          </div>

          {naming && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void createNew();
              }}
              className="glass flex flex-col gap-1.5 rounded-xl p-3"
            >
              <label className="flex items-center gap-2">
                <span className="sr-only">새 폴더 이름</span>
                <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="폴더 이름 (예: 신제품 발표)" className="min-h-10 min-w-0 flex-auto border-0 bg-transparent text-[14px] outline-none" />
                <button type="submit" disabled={!newName.trim() || busy} className="min-h-10 shrink-0 rounded-lg border-0 px-4 text-[13px] font-semibold disabled:opacity-50" style={{ background: "var(--amber)", color: "#2b2520" }}>
                  만들기
                </button>
              </label>
              <span className="text-[12px] text-ink-2">{`${shortPath(root)} 안에 새 폴더를 만들어요.`}</span>
            </form>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-[12.5px] font-semibold text-ink-2">최근 폴더</span>
            {recent.length === 0 ? (
              <p className="m-0 rounded-xl px-3.5 py-3 text-[13px] leading-[1.55] text-ink-2" style={{ background: "var(--glass2)" }}>
                아직 연 폴더가 없어요. 폴더를 고르거나 새로 만들어 보세요.
              </p>
            ) : (
              recent.map((f) => (
                <div key={f.path} className="group relative">
                  <button
                    type="button"
                    disabled={!f.exists || busy}
                    aria-pressed={sel?.path === f.path}
                    onClick={() => setSel(f)}
                    onDoubleClick={() => void openFolder(f.path)}
                    className="glass flex w-full items-center gap-3 rounded-xl py-3 pr-14 pl-4 text-left disabled:opacity-45"
                    style={{ outline: sel?.path === f.path ? "1.5px solid var(--navy)" : "none", outlineOffset: -1 }}
                  >
                    <span className="flex min-w-0 flex-auto flex-col gap-0.5">
                      <span className="text-[14.5px] font-semibold break-words">{f.name}</span>
                      <span className="overflow-hidden font-mono text-xs text-ellipsis whitespace-nowrap text-ink-2">{shortPath(f.path)}</span>
                    </span>
                    <span className="shrink-0 text-xs text-ink-2">{f.exists ? "" : "없음"}</span>
                  </button>
                  <button type="button" onClick={() => void forget(f)} aria-label={`${f.name} 목록에서 빼기`} title="목록에서만 빠져요. 폴더는 그대로예요" className="absolute top-1/2 right-3 -translate-y-1/2 rounded-md border-0 bg-transparent px-2 py-1 text-[12px] text-ink-2 underline underline-offset-2">
                    빼기
                  </button>
                </div>
              ))
            )}
            {recent.length > 0 && <span className="px-1 text-[12px] text-ink-2">한 번 누르면 파일을 보고, 두 번 누르면 바로 그 폴더로 작업을 시작해요.</span>}
          </div>
        </section>

        <section aria-labelledby="h-files" className="glass flex min-w-0 flex-[1_1_360px] flex-col gap-4 rounded-[20px] p-6 max-[820px]:basis-full max-[820px]:p-4">
          {!sel ? (
            <p className="m-0 text-[13.5px] leading-[1.6] text-ink-2">왼쪽에서 폴더를 고르면 안의 발표 파일과 자료가 여기에 보여요.</p>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <h2 id="h-files" className="m-0 text-[18px] font-semibold break-words">
                  {sel.name}
                </h2>
                <span className="font-mono text-xs break-all text-ink-2">{shortPath(sel.path)}</span>
              </div>

              {!sel.exists ? (
                <p role="alert" className="m-0 text-[13px] leading-[1.6]">
                  이 폴더를 찾을 수 없어요. 옮겼거나 지웠을 수 있어요. 목록에서 빼 주세요.
                </p>
              ) : docs === null ? (
                <p className="m-0 text-[13px] text-ink-2">파일 목록을 읽는 중…</p>
              ) : (
                <>
                  {docsErr && (
                    <p role="alert" className="m-0 text-[13px] text-ink-2">
                      {docsErr}
                    </p>
                  )}
                  {docs.length === 0 ? (
                    <p className="m-0 text-[13px] leading-[1.6] text-ink-2">이 폴더에는 아직 발표 파일이나 자료가 없어요. 작업을 시작하면 시작 도우미로 초안을 만들 수 있어요.</p>
                  ) : (
                    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                      {docs.map((d) => (
                        <li key={d.path}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void openFolder(sel.path, d.name)}
                            className="flex w-full items-center gap-3 rounded-lg border-0 px-3 py-2 text-left disabled:opacity-50"
                            style={{ background: "var(--glass2)" }}
                          >
                            <span className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold" style={{ background: d.kind === "deck" ? "var(--amber)" : "var(--chip)", color: d.kind === "deck" ? "#2b2520" : "var(--text)" }}>
                              {d.kind === "deck" ? "발표" : "자료"}
                            </span>
                            <span className="min-w-0 flex-auto truncate text-[13.5px]">{d.name}</span>
                            <span className="shrink-0 text-[12px] text-ink-2">{sizeOf(d.size)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {deckCount === 0 && docs.length > 0 && <span className="text-[12px] text-ink-2">발표 파일이 아직 없어요. 작업을 시작하면 시작 도우미로 만들 수 있어요.</span>}
                  <DocToDeck docs={docs} busy={busy} onMake={(text) => void openFolder(sel.path, undefined, text)} />
                </>
              )}

              <button
                type="button"
                disabled={!sel.exists || busy}
                onClick={() => void openFolder(sel.path)}
                className="mt-auto min-h-12 rounded-full border-0 px-6 text-[15px] font-semibold disabled:opacity-50"
                style={{ background: "var(--amber)", color: "#2b2520" }}
              >
                {busy ? "준비하는 중…" : "이 폴더로 작업 시작"}
              </button>
              {sel.exists && <span className="text-[11.5px] leading-relaxed text-ink-2">처음 여는 폴더에는 변경 기록(git)을 만들어요. 폴더 안 파일은 그대로예요.</span>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
