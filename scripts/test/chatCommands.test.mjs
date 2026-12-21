// 총괄 채팅의 '/' 명령: 해석(문자열 → 명령+인자), 팝업 항목, 모르는 명령 제안, 상태 줄 (src/lib/chatCommands.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS, findCommand, nearestCommands, parseCommand, popupItems, statusLine } from "../../src/lib/chatCommands.ts";

test("'/'로 시작하지 않으면 명령이 아니다", () => {
  assert.equal(parseCommand("모델 바꿔줘"), null);
  assert.equal(parseCommand("  팀장 아님"), null);
});

test("한글 이름과 영어 별칭이 같은 명령을 가리킨다", () => {
  assert.equal(findCommand("모델").name, "모델");
  assert.equal(findCommand("model").name, "모델");
  assert.equal(findCommand("MANAGER").name, "팀장", "영어 별칭은 대소문자를 가리지 않는다");
  assert.equal(findCommand("new").name, "새대화");
  assert.equal(findCommand("stop").name, "멈춤");
  assert.equal(findCommand("없는명령"), undefined);
});

test("인자는 공백으로 나누고, 할 일은 나머지 글 전체를 준다", () => {
  const r = parseCommand("/모델 팀장 opus");
  assert.equal(r.ok, true);
  assert.equal(r.cmd.name, "모델");
  assert.deepEqual(r.args, ["팀장", "opus"]);

  const m = parseCommand("/팀장 장바구니 버그  고치기 ");
  assert.equal(m.cmd.name, "팀장");
  assert.equal(m.rest, "장바구니 버그  고치기");
});

test("'/'만 치면 명령 목록(도움)이다", () => {
  const r = parseCommand("/");
  assert.equal(r.ok, true);
  assert.equal(r.cmd.name, "도움");
});

test("모르는 명령은 가까운 명령을 제안한다", () => {
  const r = parseCommand("/모들 opus");
  assert.equal(r.ok, false);
  assert.equal(r.word, "모들");
  assert.ok(r.near.includes("/모델"), `제안: ${r.near}`);
  assert.deepEqual(nearestCommands("zzzzzz"), []);
});

test("팝업: '/'만 치면 전체 명령, 글자를 치면 걸러진다", () => {
  assert.deepEqual(
    popupItems("/").map((i) => i.label),
    COMMANDS.map((c) => `/${c.name}`),
  );
  assert.deepEqual(popupItems("/모").map((i) => i.label), ["/모델"]);
  assert.deepEqual(popupItems("/ne").map((i) => i.label), ["/새대화"], "영어 별칭으로도 걸러진다");
  assert.deepEqual(popupItems("모델"), [], "'/'로 시작하지 않으면 팝업이 없다");
});

test("팝업: 인자를 고르는 다음 단계가 있다", () => {
  // 명령 이름 뒤에 빈칸 → 역할 고르기
  assert.deepEqual(popupItems("/모델 ").map((i) => i.label), ["총괄", "팀장", "작업자"]);
  // 역할을 고르면 모델 고르기, 글자를 치면 걸러진다
  assert.deepEqual(popupItems("/모델 팀장 ").map((i) => i.label), ["haiku", "sonnet", "opus"]);
  assert.deepEqual(popupItems("/모델 팀장 o").map((i) => i.label), ["opus"]);
  assert.equal(popupItems("/모델 팀장 o")[0].insert, "/모델 팀장 opus ");
  // 자유 글을 받는 명령은 고를 것이 없다
  assert.deepEqual(popupItems("/팀장 "), []);
  assert.deepEqual(popupItems("/멈춤 ").map((i) => i.label), ["전체"]);
});

test("팝업에서 고른 항목이 이미 글과 같으면 Enter는 실행으로 본다", () => {
  const [only] = popupItems("/상태");
  assert.equal(only.insert.trim(), "/상태");
  const [opus] = popupItems("/모델 팀장 opus");
  assert.equal(opus.insert.trim(), "/모델 팀장 opus");
});

test("상태 줄: 카드 단계별 수와 팀원 상태", () => {
  const line = statusLine("쇼핑몰", {
    agents: [
      { role: "lead", status: "wait" },
      { role: "mgr", status: "work" },
      { role: "worker", status: "work" },
      { role: "worker", status: "off" },
      { role: "worker", status: "done" },
    ],
    tasks: [{ stage: "running" }, { stage: "review" }, { stage: "queued" }, { stage: "queued" }],
  });
  assert.equal(line, "쇼핑몰: 진행 중 1 · 적용 대기 1 · 대기 2 · 총괄 지시를 기다리는 중 · 팀원 2명 중 2명 일하는 중");
});

test("상태 줄: 팀원이 없으면 팀원 말은 없다", () => {
  const line = statusLine("블로그", { agents: [{ role: "lead", status: "off" }], tasks: [] });
  assert.equal(line, "블로그: 진행 중 0 · 적용 대기 0 · 대기 0 · 총괄 퇴근");
});
