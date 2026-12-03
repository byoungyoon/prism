// 한글 시험 발표자료의 왕복: Deck.open → setText → save → open. DOMParser·XMLSerializer는 jsdom으로 넣는다.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";

// one window for the parser and serializer the model uses (it only needs XML parsing, not a page)
const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const KO = "한글 수정 ✓";
const titleOf = (deck) => deck.slides()[0].shapes.find((s) => s.text.includes("회사 소개 발표"));

test("한글 발표자료를 열고 글자를 고쳐 저장하면 다시 열었을 때 같은 글자다", () => {
  const first = Deck.open(buildPptx());
  const title = titleOf(first);
  assert.ok(title, "1쪽 제목을 찾아야 해요");
  first.setText(0, title.id, KO);

  const saved = first.save();
  assert.ok(saved instanceof Uint8Array && saved.length > 0);

  const again = Deck.open(saved);
  const found = again.slides()[0].shapes.find((s) => s.id === title.id);
  assert.ok(found, "같은 도형 id가 그대로 있어야 해요");
  assert.equal(found.text, KO);
  // 손대지 않은 2쪽 제목은 그대로다
  assert.match(again.slides()[1].shapes.map((s) => s.text).join("\n"), /사업 현황/);
});

test("글자를 고친 뒤 되돌리면 원래 글자가 나온다 (메모리 실행 취소)", () => {
  const deck = Deck.open(buildPptx());
  const title = titleOf(deck);
  deck.setText(0, title.id, KO);
  assert.equal(deck.canUndo, true);
  deck.undo();
  assert.equal(titleOf(deck).text, "회사 소개 발표");
});
