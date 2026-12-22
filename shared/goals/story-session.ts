const ACTION_LABEL = "c4-action",
  TARGET_LABEL = "c4-target",
  WORK_ITEM_METADATA = "c4.workItem";
function progressTarget(
  labels: Readonly<Record<string, string>>,
  metadata: Readonly<Record<string, unknown>>,
  target: string,
  key: string,
) {
  const label = labels[target];
  if (label !== undefined) {
    const match = /^AB#([1-9]\d{0,8})$/i.exec(label);
    return match ? Number(match[1]) : null;
  }
  const item = metadata[key];
  return typeof item === "number" && Number.isSafeInteger(item) && item > 0 ? item : null;
}
function interactiveAction(action: string | undefined) {
  return !action || ["start-dev", "qa-prepare", "qa-execute"].includes(action);
}

export function targetOf(labels: Readonly<Record<string, string>>, metadata: Readonly<Record<string, unknown>>) {
  const id = progressTarget(labels, metadata, TARGET_LABEL, WORK_ITEM_METADATA);
  if (labels[TARGET_LABEL] !== undefined && metadata[WORK_ITEM_METADATA] !== undefined && metadata[WORK_ITEM_METADATA] !== id) return null;
  return id;
}
export function storySession(labels: Readonly<Record<string, string>>, metadata: Readonly<Record<string, unknown>>) {
  return (
    interactiveAction(labels[ACTION_LABEL]) &&
    targetOf(labels, metadata) !== null &&
    !["c4.studioJob", "c4.autofix.round", "c4.review", "c4.studioReviewHead", "c4.prGoalAttempt"].some((k) => metadata[k] != null) &&
    metadata["goals.managed"] !== true &&
    labels["goals-managed"] !== "true"
  );
}
