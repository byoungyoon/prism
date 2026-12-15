// 실시간 화면 따라가기 판단: 맨 아래 근처면 따라가고, 사용자가 위로 올리면 멈춘다.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { FOLLOW_GAP, UP_KEYS, followAfterScroll, gapOf, movedUp } from "../../src/lib/followScroll.ts";

// 화면 높이 500, 내용 2000 → 맨 아래 위치는 top 1500
const at = (top, lastTop = top) => ({ top, lastTop, scrollHeight: 2000, clientHeight: 500 });

test("맨 아래 근처 기준은 80px", () => {
  assert.equal(FOLLOW_GAP, 80);
  assert.equal(gapOf(at(1500)), 0);
  assert.equal(gapOf(at(1420)), 80);
});

test("따라가는 중에는 스크롤 이벤트가 와도 계속 따라간다 (프로그램이 옮긴 스크롤은 멈춤이 아니다)", () => {
  // 새 줄이 와서 아직 맨 아래까지 못 내려간 위치, 또는 내용이 줄어 위치가 줄어든 경우
  assert.equal(followAfterScroll(true, at(900, 700)), true);
  assert.equal(followAfterScroll(true, at(1200, 1250)), true);
  assert.equal(followAfterScroll(true, at(1500)), true);
});

test("멈춘 뒤 맨 아래 근처(80px 안)까지 사용자가 내려오면 다시 따라간다", () => {
  assert.equal(followAfterScroll(false, at(1430, 1400)), true); // gap 70, 내려가는 중
  assert.equal(followAfterScroll(false, at(1400, 1300)), false); // gap 100, 아직 멀다
});

test("멈춘 뒤 위로 움직이는 스크롤은 맨 아래 근처여도 다시 따라가지 않는다", () => {
  // 휠로 10px 올린 직후: gap 10이지만 위로 움직였다
  assert.equal(followAfterScroll(false, at(1490, 1500)), false);
});

test("사용자가 위로 올린 것은 움직임으로 본다", () => {
  assert.equal(movedUp(at(1300, 1500)), true);
  assert.equal(movedUp(at(1500, 1500)), false);
  assert.equal(movedUp(at(1499.5, 1500)), false); // 1px 오차는 무시
});

test("위쪽 키는 멈춤 입력이다", () => {
  for (const k of ["ArrowUp", "PageUp", "Home"]) assert.equal(UP_KEYS.has(k), true, k);
  assert.equal(UP_KEYS.has("ArrowDown"), false);
  assert.equal(UP_KEYS.has("End"), false);
});
