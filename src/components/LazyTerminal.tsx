// The terminal (xterm, the biggest library here) loads the first time one shows, not with the first
// screen. Same props as TerminalView; nothing shows while it loads (a moment, from local files).
import { lazy, Suspense, type ComponentProps } from "react";

const Terminal = lazy(() => import("./TerminalView").then((m) => ({ default: m.TerminalView })));

export function TerminalView(props: ComponentProps<typeof Terminal>) {
  return (
    <Suspense fallback={null}>
      <Terminal {...props} />
    </Suspense>
  );
}
