// 로그인 페이지가 "앱에 붙여넣으세요"라고 보여 주는 코드 (Gemini/Antigravity). 화면은 components/AuthCodeBox.tsx.

/** 붙여넣은 글에서 코드만: 복사할 때 딸려 온 공백·줄바꿈을 뺀다. 코드일 수 없으면 null. */
export function cleanAuthCode(raw: string): string | null {
  const code = raw.replace(/\s+/g, "");
  if (!code || code.length > 4096 || /[\x00-\x1f\x7f]/.test(code)) return null;
  return code;
}

/** 화면에 보여 줄 글에서 보낸 코드를 가린다. */
export function hideCodes(text: string, codes: readonly string[]): string {
  return codes.reduce((t, c) => (c ? t.split(c).join("[가림]") : t), text);
}
