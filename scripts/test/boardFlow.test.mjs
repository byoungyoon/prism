// 작업 보드: 다시 하기로 대체된 카드는 보고함에 남지 않고, 기다리는 쪽(나·총괄·팀원)이 갈린다 (src/lib/boardFlow.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { STALE_MS, isStale, supersededIds, waiterOf } from "../../src/lib/boardFlow.ts";

const t = (id, stage, extra = {}) => ({ id, title: id, stage, followOf: null, updatedAt: 0, check: null, ...extra });

test("다시 하는 중인 카드는 대체된 카드로 표시된다 (새 카드가 실패하면 아니다)", () => {
  const tasks = [t("T-167", "review"), t("T-168", "review", { followOf: "T-167" })];
  assert.deepEqual([...supersededIds(tasks)], ["T-167"]);
  const failed = [t("T-167", "review"), t("T-168", "failed", { followOf: "T-167" })];
  assert.equal(supersededIds(failed).size, 0);
});

test("이어서 한 번 더 다시 하면 할아버지 카드까지 대체된다", () => {
  const tasks = [t("T-1", "review"), t("T-2", "review", { followOf: "T-1" }), t("T-3", "running", { followOf: "T-2" })];
  assert.deepEqual([...supersededIds(tasks)].sort(), ["T-1", "T-2"]);
});

test("나를 기다리는 카드는 수동 적용이거나 검사 실패일 때", () => {
  assert.equal(waiterOf(t("T-1", "review"), false), "me");
  assert.equal(waiterOf(t("T-1", "review", { check: "failed" }), true), "me");
  assert.equal(waiterOf(t("T-1", "review", { check: "passed" }), true), "lead");
});

test("팀원이 하는 중이면 팀원, 끝났으면 아무도 아니다", () => {
  assert.equal(waiterOf(t("T-1", "running"), true), "member");
  assert.equal(waiterOf(t("T-1", "done"), true), "none");
});

test("10분이 넘은 보고만 오래 머문 것으로 본다", () => {
  const now = 1_000_000_000;
  assert.equal(isStale(t("T-1", "review", { updatedAt: now - STALE_MS + 1000 }), now), false);
  assert.equal(isStale(t("T-1", "review", { updatedAt: now - STALE_MS - 1000 }), now), true);
});
