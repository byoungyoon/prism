// The captures of the changed screens: the small list under a report card, and the way into
// their own large window (ShotViewer).
import { useEffect, useState } from "react";
import { useApp } from "../store";
import { api, type Task } from "../lib/api";
import { isRemote } from "../lib/transport";

const mimeOf = (path: string) => (/\.jpe?g$/i.test(path) ? "image/jpeg" : /\.webp$/i.test(path) ? "image/webp" : "image/png");

/** Each capture as a data URL: undefined while it's being read, null when it can't be. */
export function useShotUrls(pid: string, taskId: string, paths: string[]): (string | null | undefined)[] {
  const key = [pid, taskId, ...paths].join("\n");
  const [read, setRead] = useState<{ key: string; urls: (string | null)[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all(
      paths.map((p) =>
        api
          .taskFileBytes(pid, taskId, p)
          .then((f) => `data:${mimeOf(p)};base64,${f.b64}`)
          .catch(() => null),
      ),
    ).then((urls) => alive && setRead({ key, urls }));
    return () => {
      alive = false;
    };
  }, [key]);
  return paths.map((_, i) => (read?.key === key ? read.urls[i] : undefined));
}

export type ShotsTarget = { pid: string; taskId: string; paths: string[]; start: number; dark: boolean };

/** The viewer page's address tail. */
export function shotsQuery(t: ShotsTarget): string {
  const q = new URLSearchParams({ shots: "1", project: t.pid, task: t.taskId, start: String(t.start), theme: t.dark ? "dark" : "light" });
  t.paths.forEach((p) => q.append("path", p));
  return q.toString();
}

/** What the viewer should show; null on the app's normal page. */
export function shotsFromQuery(search: string): ShotsTarget | null {
  const q = new URLSearchParams(search);
  const pid = q.get("project");
  const taskId = q.get("task");
  const paths = q.getAll("path");
  if (!q.has("shots") || !pid || !taskId || !paths.length) return null;
  const start = Math.min(Math.max(Math.trunc(Number(q.get("start"))) || 0, 0), paths.length - 1);
  return { pid, taskId, paths, start, dark: q.get("theme") === "dark" };
}

/** A separate app window; in a browser (remote access) a new tab. */
async function openShotsWindow(t: ShotsTarget): Promise<void> {
  const query = shotsQuery(t);
  if (isRemote) {
    if (!window.open(`${location.pathname}?${query}`, "_blank")) throw new Error("새 창이 막혔어요. 브라우저에서 팝업을 허용해 주세요");
    return;
  }
  await api.shotsOpen(t.pid, t.taskId, query, `${t.taskId} 바뀐 화면`);
}

/** The captures, read only once they're opened. Pressing one opens the window on that one. */
export function Shots({ pid, task }: { pid: string; task: Task }) {
  const paths = task.shots ?? [];
  const urls = useShotUrls(pid, task.id, paths);
  const setError = useApp((s) => s.setError);
  const dark = useApp((s) => s.dark);
  const open = (start: number) => void openShotsWindow({ pid, taskId: task.id, paths, start, dark }).catch(setError);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <button onClick={() => open(0)} aria-label={`${task.id} 캡처를 새 창으로 열기`} className="min-h-7 shrink-0 cursor-pointer self-end rounded-full border-0 px-2.5 text-[11.5px] font-semibold" style={{ background: "var(--chip)", color: "var(--text)" }}>
        ↗ 새 창으로 열기
      </button>
      <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
        {paths.map((p, i) =>
          urls[i] ? (
            <button key={p} onClick={() => open(i)} title="새 창으로 크게 보기" className="block w-full shrink-0 cursor-zoom-in border-0 bg-transparent p-0">
              <img src={urls[i]!} alt={`바뀐 화면 캡처 ${i + 1}`} className="block w-full rounded-lg" style={{ border: "1px solid var(--line)" }} />
            </button>
          ) : (
            <span key={p} className="text-[12px] text-ink-2">
              {urls[i] === null ? "캡처를 열지 못했어요" : "캡처 불러오는 중…"}
            </span>
          ),
        )}
      </div>
    </div>
  );
}
