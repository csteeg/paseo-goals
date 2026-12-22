/** Session ownership is fixed by the host, independent of plugin ordering and settings.
 * A reserved or malformed integration label must never fall back to ordinary chat. */
export function personalSession(labels: Readonly<Record<string, string>>, metadata: Readonly<Record<string, unknown>>) {
  return (
    !Object.keys(labels).some((key) => key.startsWith("c4-")) &&
    !Object.keys(metadata).some((key) => key.startsWith("c4.")) &&
    metadata["goals.managed"] !== true &&
    labels["goals-managed"] !== "true"
  );
}
export const goalToolNames = new Set(["paseo_goal", "goal_manager", "c4_goal"]);
