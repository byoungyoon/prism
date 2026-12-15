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

/**
 * One PTY can be on screen in several places at once (the worker's own screen and a team-tab tile).
 * Each place has its own xterm, so output is written once into each and never twice into one.
 * The size is shared: the place mounted last (top of the stack) sets the PTY size; the others draw
 * at that same size (clipped, not reflowed), so two places never fight over resize.
 */
interface Sizer {
  /** draw at the size the top place chose */
  apply(cols: number, rows: number): void;
  /** the top place: fit to its own box and tell the PTY */
  refit(): void;
}
const sizers = new Map<number, Sizer[]>();

function enlist(id: number, s: Sizer) {
  sizers.set(id, [...(sizers.get(id) ?? []), s]);
  s.refit();
}

function leave(id: number, s: Sizer) {
  const rest = (sizers.get(id) ?? []).filter((x) => x !== s);
  if (rest.length) sizers.set(id, rest);
  else sizers.delete(id);
  rest[rest.length - 1]?.refit();
}

function isTop(id: number, s: Sizer) {
  const list = sizers.get(id) ?? [];
  return list[list.length - 1] === s;
}

function settle(id: number, cols: number, rows: number) {
  for (const s of sizers.get(id) ?? []) s.apply(cols, rows);
  void pty.resize(id, cols, rows);
}

interface Props {
  /** Attach to an existing backend PTY (an agent). It keeps running after unmount. */
  ptyId?: number | null;
  /** Without `ptyId`: spawn a private shell here, killed on unmount. */
  cwd?: string;
  /** A small place in a grid (team tab): no WebGL, no focus grab; it still takes input and scrolls. */
  tile?: boolean;
  fontSize?: number;
  className?: string;
}

export function TerminalView({ ptyId, cwd, tile, fontSize, className }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  // the reader has scrolled up from the newest output: stop following and offer a way back down
  const [up, setUp] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", D2Coding, Menlo, Consolas, monospace',
      fontSize: fontSize ?? 13,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorInactiveStyle: "none",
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
    if (!tile) {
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
    let listed = false;
    const owned = ptyId == null;
    // a reader at the bottom keeps following the newest line through a size change; one scrolled up stays put
    const keepBottom = (change: () => void) => {
      const { viewportY, baseY } = term.buffer.active;
      const wasAtBottom = viewportY >= baseY;
      change();
      if (wasAtBottom) term.scrollToBottom();
      sync();
    };
    const sizer: Sizer = {
      apply: (cols, rows) => keepBottom(() => term.resize(cols, rows)),
      refit: () => {
        if (id == null) return;
        keepBottom(() => fit.fit());
        settle(id, term.cols, term.rows);
      },
    };

    (async () => {
      try {
        if (id == null) id = await pty.spawnShell(term.cols, term.rows, cwd);
        if (disposed) {
          if (owned) void pty.kill(id);
          return;
        }
        detach = await pty.attach(id, (b) => term.write(b));
        if (disposed) {
          detach();
          return;
        }
        listed = true;
        enlist(id, sizer);
      } catch (err) {
        term.write(`\x1b[31m터미널 연결 실패: ${err}\x1b[0m\r\n`);
      }
    })();

    const input = term.onData((d) => id != null && void pty.write(id, d));
    // only the top place's box decides the size; the others are drawn at it
    const observer = new ResizeObserver(() => {
      if (id != null && isTop(id, sizer)) sizer.refit();
    });
    observer.observe(host);
    if (!tile) term.focus();

    return () => {
      disposed = true;
      observer.disconnect();
      unkeep();
      scrolled.dispose();
      written.dispose();
      termRef.current = null;
      input.dispose();
      detach?.();
      if (listed && id != null) leave(id, sizer);
      if (owned && id != null) void pty.kill(id);
      term.dispose();
    };
  }, [ptyId, cwd, tile, fontSize]);

  return (
    <div className={`relative ${className ?? ""}`}>
      <div ref={hostRef} className="h-full w-full overflow-hidden" />
      {up && (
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
