// 오늘 패널: 끝난 카드 막대·진행 중 막대·겹침 줄 나누기·시간축 범위·할 일 저장. node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { barsOn, layoutLanes, ganttRange, ganttTeams, openByTeam, doneDays, parseTodos, addTodo, toggleTodo, removeTodo, doneTodos, dayKey, dayBounds } from "../../src/components/today/todayData.ts";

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

test("시간축은 첫 일 30분 전 ~ 마지막 일 30분 뒤(오늘이면 지금까지), 하루 밖으로 나가지 않는다", () => {
  const bars = barsOn([team([task({ startedAt: at(10), reportedAt: at(11) }), task({ id: "b", startedAt: at(13), reportedAt: at(14) })])], day, at(15));
  // 오늘이면 끝은 지금(15시)
  assert.deepEqual(ganttRange(bars.done, day, at(15)), { from: at(9, 30), to: at(15) });
  // 지난 날이면 마지막 일 30분 뒤
  const past = "2026-12-15";
  const b2 = barsOn([team([task({ startedAt: at(10) - 86_400_000, reportedAt: at(11) - 86_400_000 })])], past, at(15));
  assert.deepEqual(ganttRange(b2.done, past, at(15)), { from: at(9, 30) - 86_400_000, to: at(11, 30) - 86_400_000 });
  assert.equal(ganttRange([], day, at(15)), null);
});

test("전날부터 이어진 카드는 시작을 범위에 넣지 않고 fromPrev로 표시", () => {
  const prev = new Date(2026, 11, 15, 23).getTime();
  const { done } = barsOn([team([task({ startedAt: prev, reportedAt: at(10) }), task({ id: "x", startedAt: at(9), reportedAt: at(9, 30) })])], day, at(15));
  const prevBar = done.find((b) => b.id === "t");
  assert.equal(prevBar.fromPrev, true);
  assert.equal(prevBar.start, dayBounds(day).start);
  assert.equal(done.find((b) => b.id === "x").fromPrev, false);
  // 시작 9시(anchored)부터 지금 15시까지 (전날 막대는 9시 전이어도 범위를 넓히지 않는다)
  assert.deepEqual(ganttRange(done, day, at(15)), { from: at(8, 30), to: at(15) });
});

test("팀별 묶음: 팀 → 팀원 줄, 겹치는 막대는 팀원 줄 안에서 옆으로", () => {
  const t1 = { projectId: "p1", projectName: "디자인팀", tasks: [task({ id: "a", who: "민지", startedAt: at(9), reportedAt: at(11) }), task({ id: "b", who: "민지", startedAt: at(10), reportedAt: at(10, 30) })] };
  const t2 = { projectId: "p2", projectName: "bank", tasks: [task({ id: "c", who: "준호", startedAt: at(9), reportedAt: at(10) })] };
  const bars = barsOn([t1, t2], day, at(15)).done;
  const g = ganttTeams(bars);
  assert.deepEqual(g.map((x) => x.teamName), ["디자인팀", "bank"]);
  assert.equal(g[0].count, 2);
  assert.equal(g[0].members[0].who, "민지");
  assert.equal(g[0].members[0].lanes, 2);
  // 접힌 줄에 쓸 팀 막대 전부, 지금 일하는 팀 표시
  assert.equal(g[0].bars.length, 2);
  assert.equal(g[0].live, false);
});

test("지금 일하는 팀은 live로 표시된다", () => {
  const t1 = { projectId: "p1", projectName: "디자인팀", tasks: [task({ id: "a", stage: "running", who: "민지", startedAt: at(13) })] };
  const bars = barsOn([t1], day, at(14)).running;
  assert.equal(ganttTeams(bars)[0].live, true);
});

test("지금 맡은 카드: 팀별, 진행 중 → 검토 대기 → 대기 순", () => {
  const teams = [
    { projectId: "p1", projectName: "디자인팀", tasks: [task({ id: "q", stage: "queued", createdAt: 1 }), task({ id: "r", stage: "running", createdAt: 3 }), task({ id: "v", stage: "review", createdAt: 2 })] },
    { projectId: "p2", projectName: "bank", tasks: [task({ id: "w", stage: "running", createdAt: 0 })] },
  ];
  const g = openByTeam(teams);
  assert.deepEqual(g.map((x) => x.teamName), ["디자인팀", "bank"]);
  assert.deepEqual(g[0].items.map((c) => c.task.id), ["r", "v", "q"]);
  assert.equal(g[0].items[1].label, "검토 대기");
  assert.equal(g[0].running, true);
  assert.equal(g[1].running, true);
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

test("카드 제목: 비었거나 '작업'이면 목표 첫 줄을 대신 쓴다", async () => {
  const { cardTitle, waitingByTeam } = await import("../../src/components/today/todayData.ts");
  assert.equal(cardTitle({ title: "작업", goal: "\n  보고서 표 정리\n두 번째 줄" }), "보고서 표 정리");
  assert.equal(cardTitle({ title: "  ", goal: "목표만" }), "목표만");
  assert.equal(cardTitle({ title: "시안 고치기", goal: "other" }), "시안 고치기");
  const teams = [{ projectId: "p1", projectName: "디자인팀", chat: [
    { id: 1, kind: "escalation", text: "어떤 색으로 할까요?\n세부", at: 5, escalation: { agentId: "a1", taskId: null, path: [], options: [], answer: null } },
    { id: 2, kind: "escalation", text: "끝난 질문", at: 6, escalation: { agentId: "a1", taskId: null, path: [], options: [], answer: "네" } },
  ] }];
  const asks = waitingByTeam(teams);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].text, "어떤 색으로 할까요?");
  assert.equal(asks[0].agentId, "a1");
});
