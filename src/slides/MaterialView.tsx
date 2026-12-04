// 참고 자료 탭 (사진·PDF·글 파일): 읽기 전용 간단한 보기. 고치지 않는다.
// 탭이 활성화될 때마다 새로 읽는다(마운트 때 읽음), 그래서 AI가 바꾼 뒤에도 최신 내용이 보인다.
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { fromBase64 } from "../engines/bytes";
import { useApp } from "../store";

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const TEXT = new Set(["txt", "md", "markdown", "csv", "json", "html", "svg"]);

export const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

type Loaded = { kind: "image" | "pdf" | "text" | "other"; url?: string; text?: string };

export function MaterialView({ path }: { path: string }) {
  const pid = useApp((s) => s.projectId);
  const setError = useApp((s) => s.setError);
  const [state, setState] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    if (!pid) return;
    let alive = true;
    let url: string | undefined;
    setState(null);
    setFailed("");
    const ext = extOf(path);
    api
      .leadFileBytes(pid, path)
      .then(({ b64 }) => {
        if (!alive) return;
        if (IMAGE.has(ext) || ext === "pdf") {
          const mime = ext === "pdf" ? "application/pdf" : `image/${ext === "jpg" ? "jpeg" : ext}`;
          url = URL.createObjectURL(new Blob([Uint8Array.from(fromBase64(b64))], { type: mime }));
          setState({ kind: ext === "pdf" ? "pdf" : "image", url });
        } else if (TEXT.has(ext)) {
          // html·svg는 그림이 아니라 글로 보여 준다 (스크립트를 돌리지 않는다)
          setState({ kind: "text", text: new TextDecoder("utf-8").decode(fromBase64(b64)) });
        } else {
          setState({ kind: "other" });
        }
      })
      .catch((e) => {
        if (!alive) return;
        setFailed(typeof e === "string" ? e : e instanceof Error ? e.message : "파일을 읽지 못했어요.");
        setError(e);
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [pid, path]);

  if (failed) {
    return (
      <div role="alert" className="m-auto p-6 text-[13.5px] text-ink-2">
        {failed}
      </div>
    );
  }
  if (!state) return <div className="m-auto p-6 text-[13px] text-ink-2">파일을 여는 중…</div>;

  return (
    <div className="flex min-h-0 min-w-0 flex-auto flex-col overflow-auto p-4" aria-label={`${path} 보기`}>
      {state.kind === "image" && <img src={state.url} alt={path} className="m-auto max-h-full max-w-full object-contain" />}
      {state.kind === "pdf" && <iframe src={state.url} title={path} className="min-h-[60vh] w-full flex-auto border-0 bg-white" />}
      {state.kind === "text" && <pre className="m-0 font-mono text-[12.5px] leading-[1.6] whitespace-pre-wrap break-words">{state.text}</pre>}
      {state.kind === "other" && <p className="m-auto max-w-[360px] text-center text-[13.5px] leading-[1.6] text-ink-2">이 형식은 여기서 미리 볼 수 없어요. 파일을 해당 앱에서 열어 주세요.</p>}
    </div>
  );
}
