// 문서로 발표 초안: 작업 폴더의 문서·메모를 골라 총괄에게 보내는 '[문서로 초안]' 요청 글을 만든다.
// 화면과 떨어진 순수 함수라 테스트한다 (scripts/test/docToDeck.test.mjs).
import { MOODS, SLIDE_COUNTS, type Mood } from "../modes/deckStart.ts";

export { MOODS, SLIDE_COUNTS, type Mood };

/** 글 문서로 칠 확장자 (사진·표 파일·발표 파일은 뺀다) */
export const TEXT_DOC_EXTS = ["txt", "md", "markdown", "pdf", "docx", "doc", "hwp", "rtf", "html"];
export const isTextDoc = (name: string) => TEXT_DOC_EXTS.includes(name.split(".").pop()?.toLowerCase() ?? "");

export const DEFAULT_DRAFT_NAME = "문서 초안.pptx";

export interface DocDraftRequest {
  /** 골라 둔 문서의 전체 경로 */
  docs: string[];
  /** 장수: 0이면 AI가 정한다 */
  slides: number;
  mood: Mood;
  /** 저장할 파일 이름 (비우면 기본값) */
  fileName: string;
}

/** 저장할 파일 이름: 경로 구분자·금지 문자를 빼고 .pptx를 붙인다. 비면 기본값. */
export function draftFileName(raw: string): string {
  const base = raw
    .replace(/[\\/:*?"<>|\r\n\t]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/\.pptx$/i, "")
    .trim()
    .slice(0, 80)
    .trim();
  return base ? `${base}.pptx` : DEFAULT_DRAFT_NAME;
}

/** 총괄에게 보내는 '[문서로 초안]' 요청 한 덩어리 (문서 경로 목록, 장수, 분위기, 저장 파일 이름) */
export function docDraftPrompt({ docs, slides, mood, fileName }: DocDraftRequest): string {
  return [
    `[문서로 초안] 아래 ${docs.length}개 문서를 바탕으로 발표 자료 초안을 처음부터 만들어줘.`,
    "- 문서 경로:",
    ...docs.map((d) => `  - ${d}`),
    `- 장수: ${slides > 0 ? `${slides}장` : "내용에 맞게 알아서 (보통 6~10장)"}`,
    `- 분위기: ${mood === "자동" ? "주제에 어울리게 알아서" : mood}`,
    `- 저장할 파일: ${draftFileName(fileName)} (작업 폴더 안)`,
    "- 문서를 먼저 읽고(pdf·docx는 글을 뽑아서) 목차를 짠 뒤, 장별로 작업자에게 나눠 맡겨 합쳐줘. 자료에 없는 숫자는 지어내지 말고 자리 표시로 남겨줘.",
    "- 묻지 말고 바로 끝까지 만들어서 위 파일로 저장해줘.",
  ].join("\n");
}
