// 재현 테스트: "허락·질문 답을 기다리는 팀원이 일 안 하는 것처럼 빠졌다" (T-277).
// 허락을 기다리는 팀원은 status가 "block"이다. 팀 탭 격자에서 빠지지 않고, 칸에 '허락 기다리는 중'을 달아야 한다.
//   node --test scripts/test/   (pnpm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { busyCrew, isWorkingNow, waitingWord } from "../../src/lib/crew.ts";

const now = 1_000_000;
const agent = (id, name, role, status, taskId = null, extra = {}) => ({ id, name, role, status, taskId, statusSince: now, restSince: null, ...extra });
const task = (id, stage, assignee) => ({ id, stage, assignee, title: id });
const perm = (agentId, answer = null) => ({ id: 1, kind: "permission", permission: { agentId, tool: "Bash", detail: "npm i", answer } });
const esc = (agentId, answer = null) => ({ id: 2, kind: "escalation", escalation: { agentId, answer } });
const team = (agents, tasks, chat = []) => ({ agents, tasks, chat });

test("허락을 기다리는 팀원(block)도 일하는 중으로 본다", () => {
  assert.equal(isWorkingNow(agent("w1", "W1", "worker", "block")), true);
  assert.equal(isWorkingNow(agent("w1", "W1", "worker", "work")), true);
  assert.equal(isWorkingNow(agent("w1", "W1", "worker", "wait")), false);
  assert.equal(isWorkingNow(agent("w1", "W1", "worker", "done")), false);
});

test("허락 요청이 열린 동안 칸에서 빠지지 않고 '허락 기다리는 중'이 붙는다", () => {
  const t = team([agent("w1", "W1", "worker", "block", "T-1")], [task("T-1", "running", "w1")], [perm("w1")]);
  assert.deepEqual(busyCrew(t).map((a) => a.id), ["w1"], "격자에 남아야 한다");
  assert.equal(waitingWord(t.agents[0], t, now), "허락 기다리는 중");
});

test("질문(escalation)을 기다리는 동안도 '답 기다리는 중'으로 남는다", () => {
  const t = team([agent("w1", "W1", "worker", "block", "T-1")], [task("T-1", "running", "w1")], [esc("w1")]);
  assert.deepEqual(busyCrew(t).map((a) => a.id), ["w1"]);
  assert.equal(waitingWord(t.agents[0], t, now), "답 기다리는 중");
});

test("답이 나면 원래대로 일하는 중으로 돌아가고 표시가 사라진다", () => {
  const working = agent("w1", "W1", "worker", "work", "T-1");
  const t = team([working], [task("T-1", "running", "w1")], [perm("w1", "allow")]);
  assert.equal(waitingWord(working, t, now), null);
  assert.deepEqual(busyCrew(t).map((a) => a.id), ["w1"]);
});

test("다른 팀원의 허락 요청은 이 팀원의 표시가 아니다", () => {
  const t = team([agent("w1", "W1", "worker", "work", "T-1")], [task("T-1", "running", "w1")], [perm("w2")]);
  assert.equal(waitingWord(t.agents[0], t, now), null);
});
