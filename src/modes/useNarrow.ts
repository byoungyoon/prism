import { useEffect, useState } from "react";

/** Phone-sized window (the 820 px cut the phone tab layout uses). */
export function useNarrow() {
  const q = "(max-width: 820px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}
