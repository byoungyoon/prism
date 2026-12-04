// 이 장 다듬어 줘 요청 글: 장 번호 묶기와 할 일 순서.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { polishNote, slideRanges, POLISH_MARK } from "../../src/deckai/polish.ts";

test("장 번호는 이어진 묶음으로 쓰고 1부터 센다", () => {
  assert.equal(slideRanges([0, 1, 2, 4]), "1~3, 5장");
  assert.equal(slideRanges([2]), "3장");
  assert.equal(slideRanges([4, 0, 1]), "1~2, 5장");
});

test("같은 장이 겹치거나 잘못된 번호는 빼고 센다", () => {
  assert.equal(slideRanges([1, 1, 1]), "2장");
  assert.equal(slideRanges([-1, 1.5, 3]), "4장");
  assert.equal(slideRanges([]), "");
});

test("요청 글은 표식으로 시작하고 고른 장과 할 일을 담는다", () => {
  const note = polishNote([0, 2], ["color", "align"]);
  assert.ok(note.startsWith(`${POLISH_MARK} 1, 3장을 다듬어 줘.`), note);
  assert.match(note, /할 일: 정렬, 색 맞추기\n/, "할 일은 고른 순서와 상관없이 정해진 순서");
  assert.match(note, /말한 장만 고치고/);
});

test("장이 없거나 할 일이 없으면 아무것도 보내지 않는다", () => {
  assert.equal(polishNote([], ["align"]), "");
  assert.equal(polishNote([0], []), "");
});
