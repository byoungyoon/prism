// 핸드폰(원격 접속)에서도 츄르를 쓸 수 있어야 한다: 상점·뽑기·강화·고양이 꾸미기 명령이
// api.ts가 부르는 이름과 인자 그대로 원격 목록(remote.rs dispatch)에 있는지 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const api = read("src/lib/api.ts");
const remote = read("src-tauri/src/remote.rs");

const COMMANDS = {
  shop_buy: ["id"],
  gacha_info: [],
  gacha_pull: [],
  enhance_info: [],
  enhance_cat: ["coat"],
  prefs_set_coat: ["member", "coat"],
  prefs_set_cat_name: ["member", "name"],
};

for (const [cmd, args] of Object.entries(COMMANDS)) {
  test(`원격에서 ${cmd}를 쓸 수 있다`, () => {
    assert.ok(api.includes(`"${cmd}"`), "api.ts가 부르는 명령이어야 한다");
    const arm = remote.split("\n").find((l) => l.trimStart().startsWith(`"${cmd}" =>`));
    assert.ok(arm, "remote.rs 원격 목록에 없다");
    assert.deepEqual([...arm.matchAll(/arg\(&a, "(\w+)"\)/g)].map((m) => m[1]), args);
  });
}

test("바뀐 츄르는 원격 화면에도 보낸다", () => {
  const events = remote.match(/^const EVENTS.*$/m)[0];
  assert.ok(events.includes('"prefs"'));
});
