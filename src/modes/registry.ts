// Every work mode the 관제탑 can show in its main area. A new mode is one more entry in MODES
// (its screen goes in its own file under src/modes/). The picker, the saved choice and the
// screen all read from here.
import type { ComponentType } from "react";
import { DefaultMode } from "./DefaultMode";
import { PptxMode } from "./PptxMode";

export interface WorkMode {
  id: string;
  /** short name on the button and in the list: "기본" */
  name: string;
  emoji: string;
  /** one line under the name in the list */
  desc: string;
  /** what the main area shows in this mode */
  Screen: ComponentType;
}

export const MODES: WorkMode[] = [
  { id: "default", name: "기본", emoji: "🏢", desc: "총괄 채팅 · 사무실 · 작업 보드", Screen: DefaultMode },
  { id: "pptx", name: "PPTX", emoji: "📊", desc: "총괄 채팅 옆에서 발표 자료를 미리 보기", Screen: PptxMode },
];

export const DEFAULT_MODE = "default";

export function modeById(id: string): WorkMode | undefined {
  return MODES.find((m) => m.id === id);
}
