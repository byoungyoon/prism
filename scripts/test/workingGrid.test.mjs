// 팀 탭 칸 격자 열 수 (src/lib/workingGrid.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { columnsFor } from "../../src/lib/workingGrid.ts";

test("칸 격자: 1명 화면 가득, 2명 좌우, 3~4명 2×2, 그 이상 3열", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(columnsFor), [1, 1, 2, 2, 2, 3, 3]);
});
