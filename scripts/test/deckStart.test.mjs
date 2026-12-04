// PPTX 시작 도우미가 PPTX AI에게 보내는 '초안 만들기' 지시문 (src/modes/deckStart.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { starterPrompt, isDocFile } from "../../src/modes/deckStart.ts";

test("한 줄 주제·장수·분위기가 지시문에 들어간다", () => {
  const t = starterPrompt({ topic: "회사 소개", slides: 10, mood: "깔끔한", files: [] });
  assert.match(t, /^\[초안 만들기\] 회사 소개/);
  assert.match(t, /10장/);
  assert.match(t, /깔끔한/);
  assert.doesNotMatch(t, /첨부 파일:/);
});

test("알아서 고르면 AI가 정하라고 한다", () => {
  const t = starterPrompt({ topic: "보고", slides: 0, mood: "자동", files: [] });
  assert.match(t, /알아서/);
  assert.match(t, /주제에 어울리게/);
});

test("파일만 있으면 첨부 자료가 주제가 되고, 끝에 첨부 파일 줄이 붙는다", () => {
  const t = starterPrompt({ topic: " ", slides: 5, mood: "자동", files: ["/a/메모.md", "/a/보고서.pdf"] });
  assert.match(t, /첨부한 자료의 내용/);
  assert.match(t, /먼저 읽고/);
  assert.ok(t.endsWith("\n첨부 파일: /a/메모.md, /a/보고서.pdf"));
});

test("자료 파일 종류 판별", () => {
  assert.ok(isDocFile("메모.TXT"));
  assert.ok(isDocFile("a.docx"));
  assert.ok(!isDocFile("앱.exe"));
  assert.ok(!isDocFile("이름없음"));
});
