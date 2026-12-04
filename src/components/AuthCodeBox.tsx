import { useState } from "react";
import { api } from "../lib/api";
import { cleanAuthCode } from "../lib/authCode";

const amber = { background: "var(--amber)", color: "#2B2520" };

/** "받은 코드 붙여넣기": the code the Google sign-in page shows goes to the sign-in program's input.
 *  ⌘V / Ctrl+V and the right-click menu paste into the box as usual; the 붙여넣기 button reads the
 *  clipboard for those whose paste doesn't reach it. The code is kept nowhere: the box empties once
 *  it is sent. `onSent` gets it only so the screen can hide it from what it shows. */
export function AuthCodeBox({ ptyId, onSent }: { ptyId: number; onSent: (code: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async () => {
    const code = cleanAuthCode(text);
    if (!code) return setNote({ ok: false, text: "코드가 비어 있어요. 브라우저에서 'Copy to Clipboard'를 누른 뒤 여기에 붙여넣어 주세요." });
    setBusy(true);
    try {
      await api.loginSendCode(ptyId, code);
      onSent(code);
      setText("");
      setNote({ ok: true, text: "코드를 보냈어요. 연결을 마무리하는 중…" });
    } catch (e) {
      setNote({ ok: false, text: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(false);
    }
  };

  const pasteButton = async () => {
    try {
      const got = await navigator.clipboard.readText();
      if (!cleanAuthCode(got)) return setNote({ ok: false, text: "클립보드가 비어 있어요. 브라우저에서 'Copy to Clipboard'를 먼저 눌러 주세요." });
      setText(got.trim());
      setNote(null);
    } catch {
      setNote({ ok: false, text: "클립보드를 읽지 못했어요. 칸을 누르고 ⌘V(윈도우는 Ctrl+V)로 붙여넣어 주세요." });
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex flex-col gap-2 rounded-xl px-3 py-2.5"
      style={{ background: "var(--glass2)", border: "1px solid var(--line)" }}
    >
      <label htmlFor={`auth-code-${ptyId}`} className="text-[12.5px] leading-relaxed">
        브라우저에 <b>인증 코드</b>가 보이면 <b>Copy to Clipboard</b>를 누르고 아래 칸에 붙여넣은 뒤 <b>확인</b>을 눌러 주세요.
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={`auth-code-${ptyId}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="받은 코드 붙여넣기"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={busy}
          className="min-h-9 min-w-[180px] flex-auto rounded-lg px-3 font-mono text-[12.5px] outline-none"
          style={{ background: "var(--bg2)", border: "1px solid var(--line)" }}
        />
        <button type="button" onClick={() => void pasteButton()} disabled={busy} className="min-h-9 shrink-0 rounded-full px-3 text-[12.5px] whitespace-nowrap disabled:opacity-60" style={{ border: "1px solid var(--line)" }}>
          붙여넣기
        </button>
        <button type="submit" disabled={busy || !text.trim()} className="min-h-9 shrink-0 rounded-full border-0 px-4 text-[13px] font-semibold whitespace-nowrap disabled:opacity-50" style={amber}>
          {busy ? "보내는 중…" : "확인"}
        </button>
      </div>
      {note && (
        <span className="text-[12px]" style={{ color: note.ok ? "var(--work-ink)" : "var(--block-ink)" }}>
          {note.text}
        </span>
      )}
    </form>
  );
}
