// The main area of the 관제탑: whichever work mode is chosen renders its own screen.
import { modeById, MODES } from "./registry";
import { useWorkMode } from "./store";

export function ModeScreen() {
  const mode = useWorkMode((s) => s.mode);
  const { Screen } = modeById(mode) ?? MODES[0];
  return <Screen />;
}
