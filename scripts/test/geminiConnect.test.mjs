import { test } from "node:test";
import assert from "node:assert/strict";

import { installLimitMs, timeoutReason, within } from "../../src/lib/installWatch.ts";
import { cleanAuthCode, hideCodes } from "../../src/lib/authCode.ts";

test("설치는 시간 제한이 있다: 맥 Git만 더 오래 기다린다", () => {
  assert.equal(installLimitMs("agy", true), 20 * 60_000);
  assert.equal(installLimitMs("agy", false), 20 * 60_000);
  assert.equal(installLimitMs("git", true), 60 * 60_000);
  assert.equal(installLimitMs("git", false), 20 * 60_000);
  assert.match(timeoutReason("agy", true), /20분.*다시 시도/);
});

test("답이 없는 확인은 정해진 시간 뒤 대신할 값으로 끝난다", async () => {
  const never = new Promise(() => {});
  assert.equal(await within(never, 20, "늦음"), "늦음");
  assert.equal(await within(Promise.resolve("됨"), 1000, "늦음"), "됨");
  assert.equal(await within(Promise.reject(new Error("x")), 1000, "실패"), "실패");
});

test("붙여넣은 인증 코드에서 공백·줄바꿈을 뺀다", () => {
  assert.equal(cleanAuthCode("  4/0AeX-abc_123 \n"), "4/0AeX-abc_123");
  assert.equal(cleanAuthCode("   \n"), null);
  assert.equal(cleanAuthCode("ab\u0007cd"), null);
  assert.equal(cleanAuthCode("a".repeat(5000)), null);
});

test("보낸 코드는 화면에 보이는 글에서 가린다", () => {
  assert.equal(hideCodes("code 4/0SECRET ok 4/0SECRET", ["4/0SECRET"]), "code [가림] ok [가림]");
  assert.equal(hideCodes("그대로", []), "그대로");
});
