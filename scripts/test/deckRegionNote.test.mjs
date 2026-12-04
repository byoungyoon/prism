// 영역 지정 메모: 슬라이드 밖 작업대·경계에 걸친 도형은 짧은 표시가 붙는다.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { regionNote } from "../../src/modes/deckRegionNote.ts";

test("작업대 도형은 (밖), 걸친 도형은 (걸침)이 붙는다", () => {
  const note = regionNote("옮겨줘", [
    { slide: 0, box: { x: 0, y: 0, w: 100, h: 100 }, slideW: 100, slideH: 100, hit: [{ id: 1, name: "사각형", place: "out" }, { id: 2, text: "제목", place: "edge" }, { id: 3, name: "원", place: "in" }] },
  ]);
  assert.match(note, /#1 사각형 \(밖\), #2 "제목" \(걸침\), #3 원$/);
});
