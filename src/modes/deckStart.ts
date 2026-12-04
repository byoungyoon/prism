// 시작 도우미(DeckStarter)가 PPTX AI에게 보내는 '초안 만들기' 지시문. 화면과 떨어진 순수 함수라 테스트한다.

/** 장수: 0은 AI가 정한다 */
export const SLIDE_COUNTS = [0, 5, 10, 15] as const;
export const MOODS = ["자동", "깔끔한", "발랄한", "진지한", "고급스러운"] as const;
export type Mood = (typeof MOODS)[number];

/** 한 줄 예시 (누르면 입력칸에 들어간다) */
export const EXAMPLES = ["우리 회사 소개", "신제품 제안서", "이번 분기 실적 보고", "팀 워크숍 안내", "투자 유치 발표"];

/** 끌어다 놓을 수 있는 자료 파일 */
export const DOC_EXTS = ["txt", "md", "markdown", "pdf", "docx", "doc", "hwp", "csv", "xlsx", "pptx", "rtf", "html", "json", "png", "jpg", "jpeg"];
export const isDocFile = (name: string) => DOC_EXTS.includes(name.split(".").pop()?.toLowerCase() ?? "");

/** LeadChat의 ATTACH_MARK와 같은 모양: 대화에서 첨부 칩으로 보인다 */
const ATTACH_MARK = "\n첨부 파일: ";

export interface StartRequest {
  topic: string;
  slides: number;
  mood: Mood;
  files: string[];
}

/** 시작 도우미의 요청 → PPTX AI에게 가는 한 덩어리 메시지 (첨부 파일이 있으면 끝에 붙는다) */
export function starterPrompt({ topic, slides, mood, files }: StartRequest): string {
  const subject = topic.trim() || (files.length ? "첨부한 자료의 내용" : "");
  const lines = [
    `[초안 만들기] ${subject} 발표 자료 초안을 처음부터 만들어줘.`,
    `- 장수: ${slides > 0 ? `${slides}장` : "내용에 맞게 알아서 (보통 6~10장)"}`,
    `- 분위기: ${mood === "자동" ? "주제에 어울리게 알아서" : mood}`,
  ];
  if (files.length) lines.push("- 첨부한 자료를 먼저 읽고, 그 내용을 바탕으로 구성해줘. 자료에 없는 숫자는 지어내지 말고 자리 표시로 남겨줘.");
  lines.push("- 묻지 말고 바로 끝까지 만들어서 발표자료.pptx에 저장해줘.");
  return lines.join("\n") + (files.length ? `${ATTACH_MARK}${files.join(", ")}` : "");
}
