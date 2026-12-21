// 채팅을 메신저처럼: 카드 칩은 처음 한 번만, 한 글자 답은 숨김, 같은 요청의 일은 작업 카드 하나 (src/lib/chatFlow.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawnIn, firstMentions, isBlip, workGroups } from "../../src/lib/chatFlow.ts";
import { newCardTest } from "../../src/lib/newCard.ts";

let id = 0;
const msg = (kind, text, taskIds = [], extra = {}) => ({ id: ++id, kind, text, taskIds, ...extra });

test("한 글자·기호뿐인 총괄 답은 숨긴다", () => {
  assert.equal(isBlip(msg("lead", "✓")), true);
  assert.equal(isBlip(msg("lead", " — ")), true);
  assert.equal(isBlip(msg("lead", "…")), true);
  assert.equal(isBlip(msg("lead", "네")), true);
  assert.equal(isBlip(msg("lead", "좋아요")), false);
  assert.equal(isBlip(msg("me", "✓")), false); // 내 말은 그대로
});

test("카드 칩은 처음 나온 메시지에만, 보고에는 안 붙는다", () => {
  const a = msg("lead", "T-1, T-2, T-3 맡겼어요", ["T-1", "T-2", "T-3"]);
  const r1 = msg("report", "T-1 끝", ["T-1", "T-2", "T-3"]);
  const b = msg("lead", "T-2 다시, T-4 추가", ["T-2", "T-4"]);
  const chips = firstMentions([a, r1, b]);
  assert.deepEqual(chips.get(a.id), ["T-1", "T-2", "T-3"]);
  assert.equal(chips.has(r1.id), false);
  assert.deepEqual(chips.get(b.id), ["T-4"]);
});

test("같은 요청에서 나간 카드는 작업 카드 하나, 접수 줄 자리에 — 보고는 그 카드로 흡수", () => {
  const me = msg("me", "기린 소개서 만들어줘");
  const lead = msg("lead", "T-1 T-2 T-3", ["T-1", "T-2", "T-3"]);
  const r1 = msg("report", "T-1 적용했어요", ["T-1"]);
  const blip = msg("lead", "✓");
  const r2 = msg("report", "T-2 적용했어요", ["T-2"]);
  const me2 = msg("me", "다른 일");
  const lead2 = msg("lead", "T-4 맡김", ["T-4"]);
  const r4 = msg("report", "T-4 완료", ["T-4"]);
  const { groups, at, absorbed } = workGroups([me, lead, r1, blip, r2, me2, lead2, r4]);
  assert.equal(groups.length, 2);
  const g = at.get(lead.id);
  assert.deepEqual(g.cards, ["T-1", "T-2", "T-3"]);
  assert.equal(absorbed.get(r1.id), g);
  assert.equal(absorbed.get(r2.id), g);
  assert.equal(g.last, r2);
  assert.deepEqual(Object.keys(g.reports), ["T-1", "T-2"]);
  assert.deepEqual(at.get(lead2.id).cards, ["T-4"]);
  assert.equal(absorbed.get(r4.id), at.get(lead2.id));
  assert.equal(absorbed.has(blip.id), false);
});

test("한 번에 온 보고 묶음(batch)도 같은 작업 카드로 흡수", () => {
  const me = msg("me", "둘 다");
  const lead = msg("lead", "T-1 T-2", ["T-1", "T-2"]);
  const both = msg("report", "둘 다 적용했어요", ["T-1"], { batch: ["T-1", "T-2"] });
  const { at, absorbed } = workGroups([me, lead, both]);
  const g = at.get(lead.id);
  assert.equal(absorbed.get(both.id), g);
  assert.deepEqual(Object.keys(g.reports), ["T-1", "T-2"]);
});

test("요청보다 한참 전에 만든 옛 카드는 새 작업 카드에 넣지 않는다", () => {
  const me = msg("me", "T-1 어떻게 됐어?", [], { at: 100_000 });
  const lead = msg("lead", "T-1은 끝났고 T-9를 새로 맡겼어요", ["T-1", "T-9"], { at: 101_000 });
  const old = msg("report", "T-1 이야기", ["T-1"], { at: 102_000 });
  const test = newCardTest([
    { id: "T-1", createdAt: 1_000 },
    { id: "T-9", createdAt: 100_500 },
  ]);
  const { at, absorbed } = workGroups([me, lead, old], test);
  assert.deepEqual(at.get(lead.id).cards, ["T-9"]);
  assert.equal(absorbed.has(old.id), false);
});

test("총괄의 답(report 종류)은 채팅 보기에서 본문째 보인다. 작업 카드가 품은 것만 보고 보기에서 나온다", () => {
  // 채팅 보기: 일반 답·답(report)·알림 모두 보임
  assert.equal(drawnIn("chat", "lead", false, false), true);
  assert.equal(drawnIn("chat", "report", false, false), true);
  assert.equal(drawnIn("chat", "notice", false, false), true);
  // 작업 카드에 접힌 보고는 채팅 보기에 다시 보인다 (본문이 안 보이던 자리)
  assert.equal(drawnIn("chat", "report", false, true), true);
  assert.equal(drawnIn("all", "report", false, true), false, "전체 보기는 카드 안에서만");
  assert.equal(drawnIn("report", "report", false, true), false);
  // 보고 보기: 보고만
  assert.equal(drawnIn("report", "report", false, false), true);
  assert.equal(drawnIn("report", "lead", false, false), false);
  // 작업 카드가 붙은 메시지는 모든 보기에 보임
  assert.equal(drawnIn("report", "report", true, false), true);
});

test("사용자 질문 뒤의 총괄 일반 답은 작업 카드에 접히지 않는다", () => {
  const me = msg("me", "질문");
  const lead = msg("lead", "답변입니다");
  const { absorbed } = workGroups([me, lead], () => true);
  assert.equal(absorbed.has(lead.id), false);
});
