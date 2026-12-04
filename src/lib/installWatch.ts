// 설치를 얼마나 기다릴지와 언제 멈출지. 화면은 components/useInstall.ts.
// 설치 프로그램이 인터넷이 멈춘 채로 끝나지 않으면 "설치하는 중…"이 하루 종일 남았어요 (Gemini 제보).

/** 이만큼 지나도 안 끝나면 멈추고 이유와 다시 시도를 보여 준다. */
export function installLimitMs(tool: string, mac: boolean): number {
  // 맥의 Git은 Apple 설치 창이 따로 내려받아서 오래 걸릴 수 있어요
  if (tool === "git" && mac) return 60 * 60_000;
  // Node.js·Git(winget)·Gemini(약 230MB)는 느린 인터넷에서 오래 걸려요
  return 20 * 60_000;
}

export function timeoutReason(tool: string, mac: boolean): string {
  const min = Math.round(installLimitMs(tool, mac) / 60_000);
  return `${min}분이 지나도 설치가 끝나지 않아 멈췄어요. 인터넷 연결이 끊겼거나 매우 느릴 수 있어요. 연결을 확인한 뒤 '다시 시도'를 눌러 주세요.`;
}

/** 시간이 정해진 기다림: `ms` 안에 답이 없으면 `fallback`. */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });
}
