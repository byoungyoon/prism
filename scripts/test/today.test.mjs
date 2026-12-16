// 오늘 패널: 끝난 카드 막대·진행 중 막대·겹침 줄 나누기·시간축 범위·할 일 저장. node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { barsOn, layoutLanes, hourRange, doneDays, parseTodos, addTodo, toggleTodo, removeTodo, doneTodos, dayKey, dayBounds } from "../../src/components/today/todayData.ts";

const day = "2026-12-16";
const at = (h, m = 0) => new Date(2026, 11, 16, h, m).getTime();
const task = (over) => ({ id: "t", title: "카드", stage: "done", who: "W1", assignee: "a1", createdAt: 0, updatedAt: 0, startedAt: null, reportedAt: null, ...over });
const team = (tasks) => ({ tasks });

test("끝난 카드는 시작~보고 시각 막대로 든다", () => {
  const { done, running } = barsOn([team([task({ startedAt: at(9), reportedAt: at(10, 30) })])], day, at(15));
  assert.equal(done.length, 1);
  assert.equal(done[0].start, at(9));
  assert.equal(done[0].end, at(10, 30));
  assert.equal(running.length, 0);
});

test("진행 중 카드는 오늘이면 시작~지금까지 늘어난 막대", () => {
  const { running } = barsOn([team([task({ stage: "running", startedAt: at(13) })])], day, at(14, 20));
  assert.equal(running.length, 1);
  assert.equal(running[0].end, at(14, 20));
});

test("진행 중 카드는 지난 날 달력에서는 나오지 않는다", () => {
  const { running } = barsOn([team([task({ stage: "running", startedAt: at(13) })])], "2026-12-15", at(14, 20));
  assert.equal(running.length, 0);
});

test("시작 시각이 없던 옛 끝난 카드는 끝 시각의 짧은 막대", () => {
  const { done } = barsOn([team([task({ reportedAt: at(11) })])], day, at(15));
  assert.equal(done.length, 1);
  assert.ok(done[0].end - done[0].start > 0 && done[0].end - done[0].start <= 60_000);
});

test("다른 날 카드는 그날 막대에 들지 않는다", () => {
  const { done } = barsOn([team([task({ startedAt: at(9), reportedAt: at(10) })])], "2026-12-15", at(15));
  assert.equal(done.length, 0);
});

test("같은 팀원은 같은 색", () => {
  const { done } = barsOn([team([task({ id: "a", who: "W2", startedAt: at(9), reportedAt: at(10) }), task({ id: "b", who: "W2", startedAt: at(11), reportedAt: at(12) }), task({ id: "c", who: "W3", startedAt: at(11), reportedAt: at(12) })])], day, at(15));
  assert.equal(done[0].color, done[1].color);
  assert.notEqual(done[0].color, done[2].color);
});

test("겹치는 막대는 옆 줄로 나란히", () => {
  const laid = layoutLanes([
    { id: "a", start: at(9), end: at(11) },
    { id: "b", start: at(10), end: at(12) },
    { id: "c", start: at(11, 30), end: at(13) },
  ]);
  const lane = Object.fromEntries(laid.map((x) => [x.id, x.lane]));
  assert.equal(lane.a, 0);
  assert.equal(lane.b, 1);
  assert.equal(lane.c, 0);
  assert.equal(laid[0].lanes, 2);
});

test("시간축은 08~22시, 그 밖의 막대가 있으면 넓힌다", () => {
  assert.deepEqual(hourRange(day, [{ start: at(10), end: at(11) }], at(15)), { from: 8, to: 22 });
  assert.deepEqual(hourRange(day, [{ start: at(6), end: at(23, 30) }], at(15)), { from: 6, to: 24 });
});

test("끝난 카드가 있는 날이 달력 점으로 나온다", () => {
  const set = doneDays([team([task({ reportedAt: at(10) })])]);
  assert.ok(set.has(dayKey(at(10))));
});

test("직접 적는 할 일: 추가·체크(시각 기록)·지우기, 날짜별로 나뉜다", () => {
  let m = addTodo({}, day, "  보고서 쓰기 ", "x1");
  assert.equal(m[day][0].text, "보고서 쓰기");
  m = addTodo(m, "2026-12-17", "내일 일", "x2");
  m = toggleTodo(m, day, "x1", at(16, 5));
  assert.equal(m[day][0].done, true);
  assert.equal(m[day][0].doneAt, at(16, 5));
  assert.equal(doneTodos(m, day).length, 1);
  assert.equal(doneTodos(m, "2026-12-17").length, 0);
  m = removeTodo(m, day, "x1");
  assert.equal(m[day].length, 0);
  assert.equal(addTodo(m, day, "   ", "x3"), m);
});

test("저장된 할 일이 깨졌으면 빈 목록으로 시작", () => {
  assert.deepEqual(parseTodos("이상한 값"), {});
  assert.deepEqual(parseTodos(null), {});
  assert.equal(parseTodos(JSON.stringify({ [day]: [{ id: "a", text: "b", done: false, doneAt: null }, 3] }))[day].length, 1);
});

test("날짜 키는 로컬 자정 기준", () => {
  assert.equal(dayKey(at(0, 1)), day);
  assert.equal(dayBounds(day).end - dayBounds(day).start >= 23 * 3_600_000, true);
});
