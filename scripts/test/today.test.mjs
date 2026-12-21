// 오늘 패널: 끝난 카드 막대·진행 중 막대·일지(시간대 묶음)·할 일 저장. node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { barsOn, journalOn, openByTeam, doneDays, parseTodos, addTodo, toggleTodo, removeTodo, doneTodos, dayKey, dayBounds } from "../../src/components/today/todayData.ts";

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

test("전날부터 이어진 카드는 fromPrev로 표시되고 시작 시각은 그날 0시로 잘린다", () => {
  const prev = new Date(2026, 11, 15, 23).getTime();
  const { done } = barsOn([team([task({ startedAt: prev, reportedAt: at(10) }), task({ id: "x", startedAt: at(9), reportedAt: at(9, 30) })])], day, at(15));
  const prevBar = done.find((b) => b.id === "t");
  assert.equal(prevBar.fromPrev, true);
  assert.equal(prevBar.start, dayBounds(day).start);
  assert.equal(done.find((b) => b.id === "x").fromPrev, false);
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

// ── 일지 ──

test("일지: 끝난 일은 보고 시각의 시간대로 묶고, 최신 시간대·최신 줄이 위", () => {
  const teams = [team([
    task({ id: "a", startedAt: at(9), reportedAt: at(9, 30) }),
    task({ id: "b", startedAt: at(10), reportedAt: at(10, 10) }),
    task({ id: "c", startedAt: at(10, 20), reportedAt: at(10, 50) }),
  ])];
  const j = journalOn(teams, day, at(15));
  assert.deepEqual(j.hours.map((h) => h.label), ["10시", "09시"]);
  assert.deepEqual(j.hours[0].items.map((x) => x.id), ["c", "b"]);
  assert.equal(j.hours[1].items[0].id, "a");
  assert.equal(j.finished, 3);
});

test("일지: 진행 중 카드는 위 묶음에 먼저 시작한 순으로, 시간대에는 안 든다", () => {
  const teams = [team([
    task({ id: "r2", stage: "running", startedAt: at(13, 30) }),
    task({ id: "r1", stage: "running", startedAt: at(12) }),
    task({ id: "d", startedAt: at(9), reportedAt: at(9, 5) }),
  ])];
  const j = journalOn(teams, day, at(14, 12));
  assert.deepEqual(j.running.map((x) => x.id), ["r1", "r2"]);
  assert.equal(j.running[0].since, at(12));
  assert.equal(j.running[0].end, null);
  assert.deepEqual(j.hours.map((h) => h.label), ["09시"]);
  // 지난 날에는 진행 중이 없다
  assert.equal(journalOn(teams, "2026-12-15", at(14, 12)).running.length, 0);
});

test("일지: 결과 배지 상태 — 적용함(되돌리지 않음), 끝남, 안 됨", () => {
  const teams = [team([
    task({ id: "ap", startedAt: at(9), reportedAt: at(9, 10), applied: "abc123" }),
    task({ id: "un", startedAt: at(9), reportedAt: at(9, 20), applied: "def456", undone: true }),
    task({ id: "fa", stage: "failed", startedAt: at(9), reportedAt: at(9, 30), summary: "빌드 실패" }),
  ])];
  const j = journalOn(teams, day, at(15));
  const status = Object.fromEntries(j.hours.flatMap((h) => h.items).map((x) => [x.id, x.status]));
  assert.deepEqual(status, { ap: "applied", un: "done", fa: "failed" });
  assert.equal(j.finished, 3);
});

test("일지: 같은 카드는 한 줄, 다시 한 일(followOf)은 표시가 붙는 다른 줄", () => {
  const first = task({ id: "x", startedAt: at(9), reportedAt: at(9, 30) });
  const again = task({ id: "y", followOf: "x", startedAt: at(10), reportedAt: at(10, 30) });
  const j = journalOn([team([first, again]), team([first])], day, at(15));
  const all = j.hours.flatMap((h) => h.items);
  assert.equal(all.length, 2);
  assert.equal(all.find((x) => x.id === "x").followUp, false);
  assert.equal(all.find((x) => x.id === "y").followUp, true);
});

test("일지 머리 문장: 끝낸 팀·건수 · 안 됨 · 진행 중 · 가장 바쁜 팀 (숫자로만)", () => {
  const teams = [
    { projectId: "p1", projectName: "TeamSystem-UI", tasks: [
      task({ id: "1", startedAt: at(9), reportedAt: at(9, 30) }),
      task({ id: "2", startedAt: at(10), reportedAt: at(10, 30) }),
      task({ id: "3", stage: "running", startedAt: at(13) }),
    ] },
    { projectId: "p2", projectName: "myTeam", tasks: [
      task({ id: "4", startedAt: at(11), reportedAt: at(11, 30) }),
      task({ id: "5", stage: "failed", startedAt: at(11), reportedAt: at(11, 40) }),
    ] },
  ];
  const j = journalOn(teams, day, at(14));
  assert.equal(j.headline, "오늘 2개 팀에서 3건 끝냄 · 1건 안 됨 · 지금 1건 진행 중 · 가장 바쁜 팀 TeamSystem-UI");
});

test("일지 머리 문장: 아무 일도 없으면 기본 문장, 지난 날은 '그날'", () => {
  assert.equal(journalOn([], day, at(15)).headline, "오늘 기록된 일이 아직 없어요");
  assert.equal(journalOn([], "2026-12-15", at(15)).headline, "이날 기록된 일이 없어요");
  const teams = [{ projectId: "p1", projectName: "팀", tasks: [task({ startedAt: at(9), reportedAt: at(9, 30) })] }];
  assert.equal(journalOn(teams, day, at(15)).headline, "오늘 1개 팀에서 1건 끝냄 · 가장 바쁜 팀 팀");
  // 지난 날(지금은 다른 날)이면 '그날'
  assert.equal(journalOn(teams, day, new Date(2026, 11, 20).getTime()).headline, "그날 1개 팀에서 1건 끝냄 · 가장 바쁜 팀 팀");
});
