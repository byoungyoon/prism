// 업데이트 확인 (T-162): 창 포커스 확인은 10분 간격, '나중에'와 직접 확인, 설치 중에는 바꾸지 않기.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpdateChecker, CHECK_EVERY, FOCUS_GAP } from "../../src/lib/updateCheck.ts";

function setup() {
  const world = { now: 0, version: null, offline: false, calls: 0, closed: [] };
  const checker = createUpdateChecker(
    async () => {
      world.calls++;
      if (world.offline) throw new Error("offline");
      const version = world.version;
      return version && { version, close: async () => void world.closed.push(version) };
    },
    () => world.now,
  );
  return { world, checker };
}

test("30분마다 확인하고, 포커스 확인은 마지막 확인에서 10분이 지나야 한다", async () => {
  assert.equal(CHECK_EVERY, 30 * 60 * 1000);
  const { world, checker } = setup();
  await checker.checkOnFocus();
  world.now = FOCUS_GAP - 1;
  assert.equal(checker.checkOnFocus(), null);
  assert.equal(world.calls, 1);
  world.now = FOCUS_GAP;
  await checker.checkOnFocus();
  assert.equal(world.calls, 2);
});

test("직접 확인은 바로 하고, 최신·실패·새 버전을 알려준다", async () => {
  const { world, checker } = setup();
  assert.equal(await checker.checkByHand(), "latest");
  world.offline = true;
  assert.equal(await checker.checkByHand(), "failed");
  world.offline = false;
  world.version = "0.4.1";
  assert.equal(await checker.checkByHand(), "found");
  assert.equal(checker.getState().update.version, "0.4.1");
});

test("동시에 부르면 한 번만 확인한다", async () => {
  const { world, checker } = setup();
  await Promise.all([checker.check(), checker.checkByHand()]);
  assert.equal(world.calls, 1);
});

test("'나중에' 뒤 자동 확인은 조용하고, 직접 확인하면 알림이 다시 뜬다", async () => {
  const { world, checker } = setup();
  world.version = "0.4.1";
  await checker.check();
  checker.dismiss();
  await checker.check();
  assert.equal(checker.getState().dismissed, "0.4.1");
  await checker.checkByHand();
  assert.equal(checker.getState().dismissed, null);
});

test("더 새 버전은 바꿔 들고, 같은 버전이나 설치 중에 온 것은 닫는다", async () => {
  const { world, checker } = setup();
  world.version = "0.4.1";
  await checker.check();
  const first = checker.getState().update;
  await checker.check();
  assert.equal(checker.getState().update, first);
  world.version = "0.4.2";
  await checker.check();
  assert.equal(checker.getState().update.version, "0.4.2");
  checker.setInstalling(true);
  world.version = "0.4.3";
  await checker.check();
  assert.equal(checker.getState().update.version, "0.4.2");
  assert.deepEqual(world.closed, ["0.4.1", "0.4.1", "0.4.3"]);
});
