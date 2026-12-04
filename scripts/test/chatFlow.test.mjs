// 채팅을 메신저처럼: 카드 칩은 처음 한 번만, 한 글자 답은 숨김, 같은 요청의 보고는 한 상자 (src/lib/chatFlow.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { bundleReports, firstMentions, isBlip } from "../../src/lib/chatFlow.ts";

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

test("같은 요청에서 나간 카드의 보고는 한 묶음, 마지막 보고 자리에", () => {
  const me = msg("me", "기린 소개서 만들어줘");
  const lead = msg("lead", "T-1 T-2 T-3", ["T-1", "T-2", "T-3"]);
  const r1 = msg("report", "T-1 완료", ["T-1"]);
  const blip = msg("lead", "✓");
  const r2 = msg("report", "T-2 완료, T-3 남음", ["T-2", "T-3"]);
  const me2 = msg("me", "다른 일");
  const lead2 = msg("lead", "T-4 맡김", ["T-4"]);
  const r4 = msg("report", "T-4 완료", ["T-4"]);
  const { bundles, of } = bundleReports([me, lead, r1, blip, r2, me2, lead2, r4]);
  assert.equal(bundles.length, 2);
  const b = of.get(r1.id);
  assert.equal(b, of.get(r2.id));
  assert.deepEqual(b.cards, ["T-1", "T-2", "T-3"]);
  assert.equal(b.at, r2.id);
  assert.deepEqual(Object.keys(b.reports), ["T-1", "T-2"]);
  assert.deepEqual(of.get(r4.id).cards, ["T-4"]);
});

test("한 번에 온 보고 묶음(batch)은 따로 둔다", () => {
  const me = msg("me", "둘 다");
  const lead = msg("lead", "T-1 T-2", ["T-1", "T-2"]);
  const both = msg("report", "둘 다 끝", ["T-1"], { batch: ["T-1", "T-2"] });
  const { of } = bundleReports([me, lead, both]);
  assert.equal(of.has(both.id), false);
});
