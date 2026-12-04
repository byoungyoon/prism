// 앱마다 모드가 고정된다: Prism은 기본, Prism Slides는 PPTX.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedMode } from "../../src/modes/appMode.ts";

test("Prism 본 앱은 늘 기본 모드", () => {
  assert.equal(fixedMode(false), "default");
});

test("Prism Slides는 늘 PPTX 모드", () => {
  assert.equal(fixedMode(true), "pptx");
});
