type Labels = Readonly<Record<string, string>>;
type Metadata = Readonly<Record<string, unknown>>;
const JOBS = ["c4.studioJob", "c4.autofix.round", "c4.review", "c4.studioReviewHead", "c4.prGoalAttempt"];

/** A C4 chat about one work item, such as AB#7, that a person is working in. */
function workItemChat(labels: Labels, metadata: Metadata) {
  const action = labels["c4-action"];
  if (action && !["start-dev", "qa-prepare", "qa-execute"].includes(action)) return false;
  const label = labels["c4-target"];
  const item = metadata["c4.workItem"];
  const match = label === undefined ? null : /^AB#([1-9]\d{0,8})$/i.exec(label);
  const target =
    label !== undefined ? match && Number(match[1]) : typeof item === "number" && Number.isSafeInteger(item) && item > 0 ? item : null;
  if (!target || (label !== undefined && item !== undefined && item !== target)) return false;
  return JOBS.every((key) => metadata[key] == null);
}

/** Goals manages ordinary and work item chats, never managed jobs.
 * A reserved or malformed integration label must never fall back to ordinary chat. */
export function eligible(labels: Labels, metadata: Metadata) {
  if (metadata["goals.managed"] === true || labels["goals-managed"] === "true") return false;
  const c4 = Object.keys(labels).some((key) => key.startsWith("c4-")) || Object.keys(metadata).some((key) => key.startsWith("c4."));
  return !c4 || workItemChat(labels, metadata);
}
export const goalToolNames = new Set(["paseo_goal", "goal_manager", "c4_goal"]);
