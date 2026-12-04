// 문서로 발표 초안: 총괄에게 보내는 '[문서로 초안]' 요청 글과 저장 파일 이름 (src/deckai/docToDeck.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { docDraftPrompt, draftFileName, isTextDoc, DEFAULT_DRAFT_NAME } from "../../src/deckai/docToDeck.ts";

test("요청 글에 문서 경로·장수·분위기·저장 파일이 들어간다", () => {
  const t = docDraftPrompt({ docs: ["/a/메모.md", "/a/보고서.pdf"], slides: 10, mood: "깔끔한", fileName: "회사 소개" });
  assert.match(t, /^\[문서로 초안\] 아래 2개 문서/);
  assert.match(t, /  - \/a\/메모\.md/);
  assert.match(t, /  - \/a\/보고서\.pdf/);
  assert.match(t, /장수: 10장/);
  assert.match(t, /분위기: 깔끔한/);
  assert.match(t, /저장할 파일: 회사 소개\.pptx \(작업 폴더 안\)/);
  assert.match(t, /묻지 말고/);
});

test("장수·분위기를 안 고르면 AI가 정한다", () => {
  const t = docDraftPrompt({ docs: ["/a/메모.txt"], slides: 0, mood: "자동", fileName: "" });
  assert.match(t, /알아서/);
  assert.match(t, /주제에 어울리게/);
  assert.match(t, /저장할 파일: 문서 초안\.pptx/);
});

test("요청 글은 장별로 나눠 맡기고 합치라고 적는다", () => {
  const t = docDraftPrompt({ docs: ["/a/메모.md"], slides: 5, mood: "자동", fileName: "" });
  assert.match(t, /장별로 작업자에게 나눠 맡겨 합쳐줘/);
  assert.match(t, /pdf·docx는 글을 뽑아서/);
});

test("저장 파일 이름: .pptx를 붙이고 경로·금지 문자는 뺀다", () => {
  assert.equal(draftFileName("신제품 발표"), "신제품 발표.pptx");
  assert.equal(draftFileName("  초안.PPTX  "), "초안.pptx");
  assert.equal(draftFileName("../../etc/x"), "etcx.pptx");
  assert.equal(draftFileName("a/b:c*d?"), "abcd.pptx");
  assert.equal(draftFileName(""), DEFAULT_DRAFT_NAME);
  assert.equal(draftFileName("   "), DEFAULT_DRAFT_NAME);
  assert.equal(draftFileName("x".repeat(200)).length, 80 + ".pptx".length);
});

test("글 문서만 고를 수 있다 (사진·표·발표 파일은 뺀다)", () => {
  assert.ok(isTextDoc("메모.TXT"));
  assert.ok(isTextDoc("보고서.pdf"));
  assert.ok(isTextDoc("a.docx"));
  assert.ok(!isTextDoc("사진.jpg"));
  assert.ok(!isTextDoc("데이터.xlsx"));
  assert.ok(!isTextDoc("발표자료.pptx"));
  assert.ok(!isTextDoc("이름없음"));
});
