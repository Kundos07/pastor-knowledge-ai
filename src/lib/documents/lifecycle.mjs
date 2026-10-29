export const DOCUMENT_LIFECYCLE_STATES = Object.freeze([
  "uploaded",
  "processing",
  "review_required",
  "approved",
  "rejected",
  "failed",
]);

const transitions = new Map([
  ["uploaded", new Set(["processing", "failed"])],
  ["processing", new Set(["review_required", "failed"])],
  ["review_required", new Set(["approved", "rejected"])],
  ["approved", new Set()],
  ["rejected", new Set()],
  ["failed", new Set(["processing"])],
]);

export class DocumentLifecycleError extends Error {
  constructor(from, to) {
    super(`Invalid document lifecycle transition: ${from} -> ${to}.`);
    this.name = "DocumentLifecycleError";
    this.from = from;
    this.to = to;
  }
}

export function canTransitionDocumentLifecycle(from, to) {
  return transitions.get(from)?.has(to) ?? false;
}

export function assertDocumentLifecycleTransition(from, to) {
  if (!canTransitionDocumentLifecycle(from, to)) {
    throw new DocumentLifecycleError(from, to);
  }
  return to;
}
