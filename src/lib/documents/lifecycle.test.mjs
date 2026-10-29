import assert from "node:assert/strict";
import test from "node:test";
import {
  assertDocumentLifecycleTransition,
  canTransitionDocumentLifecycle,
  DOCUMENT_LIFECYCLE_STATES,
  DocumentLifecycleError,
} from "./lifecycle.mjs";

test("defines all requested document lifecycle states", () => {
  assert.deepEqual(DOCUMENT_LIFECYCLE_STATES, [
    "uploaded",
    "processing",
    "review_required",
    "approved",
    "rejected",
    "failed",
  ]);
});

test("allows only forward processing and explicit review transitions", () => {
  for (const [from, to] of [
    ["uploaded", "processing"],
    ["uploaded", "failed"],
    ["processing", "review_required"],
    ["processing", "failed"],
    ["review_required", "approved"],
    ["review_required", "rejected"],
    ["failed", "processing"],
  ]) {
    assert.equal(canTransitionDocumentLifecycle(from, to), true);
    assert.equal(assertDocumentLifecycleTransition(from, to), to);
  }
});

test("prevents reprocessing, approval bypass, and changes to terminal states", () => {
  for (const [from, to] of [
    ["uploaded", "approved"],
    ["processing", "approved"],
    ["review_required", "processing"],
    ["approved", "processing"],
    ["approved", "rejected"],
    ["rejected", "approved"],
    ["unknown", "uploaded"],
  ]) {
    assert.equal(canTransitionDocumentLifecycle(from, to), false);
    assert.throws(
      () => assertDocumentLifecycleTransition(from, to),
      DocumentLifecycleError,
    );
  }
});
