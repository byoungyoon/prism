// 실시간 화면 따라가기 판단: 맨 아래 근처면 따라가고, 사용자가 위로 올리면 멈춘다.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { followAfterScroll, gapOf, movedUp } from "../../src/lib/followScroll.ts";

// 화면 높이 500, 내용 2000 → 맨 아래 위치는 top 1500
const at = (top, lastTop = top) => ({ top, lastTop, scrollHeight: 2000, clientHeight: 500 });

test("처음 맨 아래에 있으면 따라간다", () => {
  assert.equal(followAfterScroll(true, at(1500)), true);
});

test("맨 아래 근처(80px 안)면 다시 따라간다", () => {
  assert.equal(followAfterScroll(false, at(1430, 1400)), true); // gap 70
  assert.equal(followAfterScroll(false, at(1400, 1300)), false); // gap 100, 아래로 가는 중이라도 아직 멀다
});

test("사용자가 위로 올리면 멈춘다", () => {
  assert.equal(followAfterScroll(true, at(1300, 1500)), false);
  assert.equal(movedUp(at(1300, 1500)), true);
});

test("프로그램이 맨 아래로 옮긴 스크롤(위치가 늘어남)은 멈추게 하지 않는다", () => {
  // 스마트 스크롤이 도중에 있을 때: 위치가 늘고 아직 멀다
  assert.equal(followAfterScroll(true, at(900, 700)), true);
});

test("내용이 줄어 브라우저가 맨 아래로 밀어 올린 스크롤은 올림이 아니다", () => {
  // 위치가 줄었지만 맨 아래(gap 0)에 있다
  const s = { top: 1200, lastTop: 1250, scrollHeight: 1700, clientHeight: 500 };
  assert.equal(gapOf(s), 0);
  assert.equal(movedUp(s), false);
  assert.equal(followAfterScroll(true, s), true);
});
