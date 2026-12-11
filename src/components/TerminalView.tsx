import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openUrl } from "@tauri-apps/plugin-opener";
import { pty } from "../lib/api";

// Warm palette matching docs/DESIGN.md; the terminal itself stays opaque (no blur) for perf.
const theme: ITheme = {
  background: "#00000000",
  foreground: "#efe6d8",
  cursor: "#f0b070",
  cursorAccent: "#221d18",
  selectionBackground: "#f0b07040",
  black: "#2b2520",
  red: "#d9725f",
  green: "#7fb08a",
  yellow: "#e2b866",
  blue: "#8fa3d6",
  magenta: "#c79ac0",
  cyan: "#8fc1c4",
  white: "#e8dfd2",
  brightBlack: "#7a6e62",
  brightRed: "#ec8b77",
  brightGreen: "#9cc9a6",
  brightYellow: "#f0cd85",
  brightBlue: "#aebde3",
  brightMagenta: "#ddb3d6",
  brightCyan: "#aad6d8",
  brightWhite: "#fbf6ef",
};

/**
 * CLIs like Claude Code repaint by erasing the scrollback (`ESC[3J`) and printing everything again.
 * xterm then drops a reader to the top and leaves them there, so put them back on the line they
 * were reading once it has been printed again. Someone at the bottom keeps following by itself.
 */
function keepReadingPosition(term: Terminal, host: HTMLElement): () => void {
  let line: number | null = null;
  let timer: number | undefined;
  const stop = () => {
    window.clearTimeout(timer);
    line = null;
  };
  const restore = () => {
    if (line == null) return;
    // past the end when the repaint came out shorter: xterm stops at the bottom and follows again
    term.scrollToLine(line);
    stop();
  };
  const erase = term.parser.registerCsiHandler({ final: "J" }, (params) => {
    const { type, viewportY, baseY } = term.buffer.active;
    if (params[0] === 3 && type === "normal" && (line != null || viewportY < baseY)) {
      line ??= viewportY;
      window.clearTimeout(timer);
      timer = window.setTimeout(restore, 1000);
    }
    return false; // xterm still does the erasing
  });
  const parsed = term.onWriteParsed(() => {
    if (line != null && term.buffer.active.baseY >= line) restore();
  });
  // the reader moving by hand (or typing, which xterm answers by going to the bottom) wins over putting them back
  const hands = ["wheel", "pointerdown", "touchstart", "keydown"] as const;
  for (const e of hands) host.addEventListener(e, stop, { capture: true, passive: true });
  return () => {
    stop();
    erase.dispose();
    parsed.dispose();
    for (const e of hands) host.removeEventListener(e, stop, { capture: true });
  };
}

interface Props {
  /** Attach to an existing backend PTY (an agent). It keeps running after unmount. */
  ptyId?: number | null;
  /** Without `ptyId`: spawn a private shell here, killed on unmount. */
  cwd?: string;
  /** Small preview: no input, no cursor, smaller font. */
  preview?: boolean;
  fontSize?: number;
  className?: string;
}

export function TerminalView({ ptyId, cwd, preview, fontSize, className }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  // the reader has scrolled up from the newest output: stop following and offer a way back down
  const [up, setUp] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", D2Coding, Menlo, Consolas, monospace',
      fontSize: fontSize ?? (preview ? 10 : 13),
      lineHeight: 1.2,
      cursorBlink: !preview,
      cursorInactiveStyle: "none",
      disableStdin: !!preview,
      allowTransparency: true,
      scrollback: 5_000, // about 3–5 thousand lines kept; the oldest go first
      theme,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_e, uri) => void openUrl(uri)));
    term.open(host);
    termRef.current = term;
    // a new terminal starts on the newest output; xterm keeps following it while the reader is at the bottom
    const sync = () => setUp(term.buffer.active.viewportY < term.buffer.active.baseY);
    const scrolled = term.onScroll(sync);
    const written = term.onWriteParsed(sync);
    if (!preview) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        // DOM renderer fallback
      }
    }
    fit.fit();
    const unkeep = keepReadingPosition(term, host);

    let id: number | undefined = ptyId ?? undefined;
    let detach: (() => void) | undefined;
    let disposed = false;
    const owned = ptyId == null;

    (async () => {
      try {
        if (id == null) id = await pty.spawnShell(term.cols, term.rows, cwd);
        if (disposed) {
          if (owned) void pty.kill(id);
          return;
        }
        detach = await pty.attach(id, (b) => term.write(b));
        if (disposed) detach();
        else if (!preview) void pty.resize(id, term.cols, term.rows);
      } catch (err) {
        term.write(`\x1b[31m터미널 연결 실패: ${err}\x1b[0m\r\n`);
      }
    })();

    const input = term.onData((d) => id != null && !preview && void pty.write(id, d));
    // previews don't own the PTY size; the full view does
    const resize = term.onResize(({ cols, rows }) => id != null && !preview && void pty.resize(id, cols, rows));
    // a resize (or the cell changing height) keeps a reader who was at the bottom on the newest line
    const observer = new ResizeObserver(() => {
      const { viewportY, baseY } = term.buffer.active;
      const wasAtBottom = viewportY >= baseY;
      fit.fit();
      if (wasAtBottom) term.scrollToBottom();
      sync();
    });
    observer.observe(host);
    if (!preview) term.focus();

    return () => {
      disposed = true;
      observer.disconnect();
      unkeep();
      scrolled.dispose();
      written.dispose();
      termRef.current = null;
      input.dispose();
      resize.dispose();
      detach?.();
      if (owned && id != null) void pty.kill(id);
      term.dispose();
    };
  }, [ptyId, cwd, preview, fontSize]);

  return (
    <div className={`relative ${className ?? ""}`}>
      <div ref={hostRef} className="h-full w-full" />
      {up && !preview && (
        <button
          onClick={() => termRef.current?.scrollToBottom()}
          className="absolute bottom-3 left-1/2 min-h-[32px] -translate-x-1/2 rounded-full px-3.5 text-[12.5px] font-semibold"
          style={{ background: "var(--amber)", color: "#1c1814" }}
        >
          맨 아래로 ↓
        </button>
      )}
    </div>
  );
}
