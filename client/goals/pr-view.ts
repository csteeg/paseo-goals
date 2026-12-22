import { prTemplates, type PrGoal } from "../../shared/goals/pr.ts";

// C4 v1 supplies display text in Dutch. Only translate known C4 system messages.
// Explicit budget and loop warnings take precedence over missing checks.
const reasons = new Map([
  ["Wacht op controle.", "Waiting for verification."],
  ["Nieuwe commit. Controleer de huidige versie.", "New commit. Check the latest version."],
  ["Oudere commit. Telt niet mee voor deze PR-versie.", "Earlier commit. It does not count towards this version."],
  ["Controleer deze teruggekeerde commit opnieuw.", "This commit is back. Check it again."],
  ["Ronde en PR-resultaat gecontroleerd.", "Round and PR outcome verified."],
  ["Wacht op herstel van de gemelde problemen.", "Waiting for reported issues to be fixed."],
  ["Wacht op de verwachte PR-versie.", "Waiting for the expected PR version."],
  ["De actuele commit ontbreekt.", "Current commit unavailable."],
  ["PR is gemerged.", "PR merged."],
  ["PR is gesloten.", "PR closed."],
  ["Review voor deze commit bevestigd.", "Review confirmed for this commit."],
  ["Actuele review ontbreekt.", "No review for the current commit."],
  ["Gecontroleerd op een eerdere commit.", "Checked on an earlier commit."],
  ["C4 voert een ronde uit.", "C4 is running a round."],
  ["Alle voorwaarden voor deze commit zijn bevestigd.", "All requirements for this commit are met."],
  ["Opgevolgd door een nieuwe fixronde.", "Superseded by another fix round."],
  [
    "Terugkerende fixcyclus. Controleer de oorzaak of verhoog de herhalingslimiet.",
    "Repeated fix cycle. Check the cause or raise the repetition limit.",
  ],
  ["Reviewbudget bereikt voor deze PR.", "Review budget reached for this PR."],
  ["Autofixbudget bereikt voor deze PR.", "Autofix budget reached for this PR."],
  ["Wacht op een verse PR-controle.", "Waiting for a fresh PR check."],
  ["Actuele PR-gegevens ontbreken.", "Current PR data unavailable."],
  ["C4 start de agent.", "C4 is starting the agent."],
  ["Wacht op beschikbaar agenttegoed.", "Waiting for agent credits."],
  ["Agent is bezig.", "Agent is working."],
  ["Poging afgebroken of mislukt.", "Attempt interrupted or failed."],
  ["C4 wacht op de ontwikkelaar.", "C4 is waiting for the developer."],
  ["Controleer de geblokkeerde ronde.", "Check the blocked round."],
  ["PR Checkers heeft deze commit vastgelegd.", "PR Checkers recorded this commit."],
  ["Wacht op een reviewbewijs voor deze commit.", "Waiting for evidence of a review on this commit."],
  ["Wacht op onafhankelijke controle van de PR.", "Waiting for an independent PR check."],
  ["Wacht op controle van de fix.", "Waiting for verification of the fix."],
  [
    "C4 kan de PR Goals niet veilig bijwerken. Controleer de eigenaar en lokale opslag.",
    "C4 could not update PR goals safely. Check ownership and local storage.",
  ],
]);

export const prMessage = (message: string) => reasons.get(message) ?? message;
export const prCriterion = (goal: Pick<PrGoal, "template" | "criteria">, index: number) =>
  prTemplates[goal.template].criteria[index] ?? goal.criteria[index]?.label ?? "";

export function prReason(goal: Pick<PrGoal, "template" | "criteria" | "reason">) {
  const missing = goal.criteria.findIndex((c) => !c.met);
  if (missing !== -1 && goal.reason.startsWith("Nog nodig · ")) return "Still needed · " + prCriterion(goal, missing);
  return prMessage(goal.reason);
}
