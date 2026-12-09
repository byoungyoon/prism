// 작업 카드 한 줄의 상태: 맡김 → 작업 중 → 확인 중 → ✓ 적용됨, 버튼은 사용자가 정할 때만 (src/lib/workPhase.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { headline, phaseOf } from "../../src/lib/workPhase.ts";

const t = (stage, extra = {}) => ({ id: "T-1", stage, followOf: null, ...extra });
const auto = { auto: true, answered: false, leadBusy: false };

test("단계마다 쉬운 말", () => {
  assert.equal(phaseOf(t("queued"), auto).label, "맡김");
  assert.deepEqual(phaseOf(t("running", { progress: { percent: 42 } }), auto), { kind: "work", label: "작업 중", percent: 42 });
  assert.equal(phaseOf(t("review"), auto).kind, "check");
  assert.equal(phaseOf(t("done"), auto).label, "✓ 적용됨");
});

test("자동 적용이면 총괄이 검사하는 동안 버튼이 없다", () => {
  assert.equal(phaseOf(t("review", { check: "passed" }), { ...auto, answered: true, leadBusy: true }).kind, "check");
});

test("검사 실패·총괄이 적용 못 하고 답을 끝냈을 때만 사용자에게 묻는다", () => {
  assert.deepEqual(phaseOf(t("review", { check: "failed" }), auto), { kind: "ask", label: "검사 실패", action: "그래도 적용" });
  assert.equal(phaseOf(t("review"), { ...auto, answered: true }).kind, "ask");
});

test("자동 적용이 꺼져 있으면 보고가 오면 바로 적용하기", () => {
  assert.equal(phaseOf(t("review"), { auto: false, answered: false, leadBusy: true }).action, "적용하기");
});

test("다시 하는 중·되돌림", () => {
  assert.equal(phaseOf(t("review"), { ...auto, redo: { id: "T-2" } }).label, "다시 하는 중 (T-2)");
  assert.equal(phaseOf(t("done", { undone: true }), auto).label, "↩ 되돌림");
});

test("모두 적용되면 한 줄로 접힌다, 문구에 합치기·머지 없음", () => {
  const done = phaseOf(t("done"), auto);
  const h = headline([done, done, done]);
  assert.deepEqual(h, { text: "3개 모두 적용됐어요", folded: true, tone: "done" });
  const mixed = headline([done, phaseOf(t("review", { check: "failed" }), auto), phaseOf(t("running"), auto)]);
  assert.equal(mixed.folded, false);
  assert.equal(mixed.tone, "ask");
  for (const s of [h.text, mixed.text, headline([phaseOf(t("queued"), auto)]).text]) assert.doesNotMatch(s, /합치|머지|브랜치/);
});

test("끝난 카드 요약: 쉬운 말 줄만, 기술 문구는 뺀다", async () => {
  const { plainLines } = await import("../../src/lib/workPhase.ts");
  const report = "버튼 색을 바꿔서 어두운 화면에서도 글이 잘 보여요.\n새 메뉴 '설정 › 테마'에서 고를 수 있어요.\n브랜치 prism/c217/t-245 커밋 1a2b3c4d\ntsc·test 통과\n- 세 번째 줄";
  assert.deepEqual(plainLines(report, 3), ["버튼 색을 바꿔서 어두운 화면에서도 글이 잘 보여요.", "새 메뉴 '설정 › 테마'에서 고를 수 있어요.", "세 번째 줄"]);
  assert.deepEqual(plainLines("한 줄 요약 — 브랜치 x 확인 후 complete_task", 3), ["한 줄 요약"]);
  assert.deepEqual(plainLines("", 3), []);
});
