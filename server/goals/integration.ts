import { setTimeout as wait } from "node:timers/promises";
import { decision } from "../../shared/goals/activity.ts";
import { waitForIdle } from "./idle.ts";
import { isDeepStrictEqual } from "node:util";
import { goalToolNames } from "../../shared/goals/routing.ts";
import { defineAgentTool, type PluginServerContext, type PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { Host as Paseo } from "./ports.ts";
import { goalChange, goalFile, goalRead, goalsWatch } from "../../shared/rpc/goals.ts";
import { evidenceBatch, goalAction, type GoalMode } from "../../shared/goals/model.ts";
import { openingPrompt, toolInstructions } from "./instructions.ts";
import { eligible, toolName, targetOf } from "./policy.ts";
import { Goals, reason, type GoalDeps } from "./service.ts";
import { terminal, requireGoal } from "./state.ts";

function toolInput(mode: GoalMode) {
  const [create, revise, step, evidence] = goalAction.options;
  // Paseo publishes the input side of the pipe. It parses every call through
  // both sides before execute, including updates from older conversations.
  // Clients can send an undeclared field as text, so declare every top-level field.
  // Some still send the revision as text. Publish both forms, or the daemon refuses it first.
  const envelope = z.looseObject({
    action: z.looseObject({ kind: z.string() }),
    id: z.string().optional(),
    revision: z.union([z.int().nonnegative(), z.string().regex(/^\d+$/).transform(Number)]).optional(),
    requestId: z.string().optional(),
  });
  return envelope.pipe(
    z.object({
      action: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("read") }),
        z.object({ kind: z.enum(["pause", "verify"]) }),
        mode === "smart" || mode === "always" ? create : create.extend({ kind: z.literal("propose") }),
        revise,
        step,
        evidence.extend({ kind: z.literal("evidence") }),
        evidenceBatch,
      ]),
      id: z.string().optional(),
      revision: z.number().int().nonnegative().optional(),
      requestId: z.string().trim().min(1).max(100).optional(),
    }),
  );
}
function tool(goals: Goals, agentId: string, mode: GoalMode, nonce: string, settings: GoalDeps["settings"], linked: boolean) {
  return defineAgentTool({
    name: toolName,
    description: "Goals. First action.kind=read.",
    input: toolInput(mode),
    execute: async ({ action, id, revision, requestId }, { agent, paseo, signal }) => {
      try {
        requireGoal(!signal.aborted && agent.id === agentId && !agent.background && !agent.parentAgentId);
        requireGoal(
          ["read", "create", "propose"].includes(action.kind) || (id !== undefined && revision !== undefined),
          "Send id and revision next to action, not inside it. Read the goal for the current values.",
        );
        const reply =
          action.kind === "read"
            ? await goals.read(paseo, agentId, undefined, { nonce, mode })
            : await goals.change(
                paseo,
                { agentId, id, revision: revision ?? 0, requestId: requestId ?? crypto.randomUUID(), action },
                { nonce, mode },
              );
        requireGoal(reply.mode === mode, "Reopen the session after changing the mode.");
        const g = reply.goal;
        const full = action.kind === "read";
        const creating = action.kind === "create" || action.kind === "propose";
        const result = {
          mode: reply.mode,
          instructions: toolInstructions(
            goals.proposalOnly(agentId) ? { ...reply, mode: "manual" } : reply,
            action.kind,
            linked,
            id,
            revision,
          ),
          whileWaiting:
            g?.question && !g.stale && (g.state === "active" || g.state === "blocked")
              ? decision((await settings()).decisionMode ?? "independent", g)
              : full
                ? null
                : undefined,
          message: full ? reply.message : reply.message || undefined,
          goal: g
            ? {
                id: g.id,
                revision: g.revision,
                state: g.state,
                scope: full ? g.scope : undefined,
                criteria: full ? g.criteria : creating ? g.criteria.map(({ id, text, source }) => ({ id, text, source })) : undefined,
                step: full ? g.step : undefined,
                plan: full && !g.story ? g.plan : undefined,
                report: full ? g.report : undefined,
                question: full ? g.question : (g.question ?? undefined),
                choices: full || g.question ? g.choices : undefined,
                recommendation: g.recommendation,
                message: full ? g.message : g.message || undefined,
                verification: g.verification,
                findings: g.audit?.state === "failed" ? g.audit.items : full ? [] : undefined,
                native: g.native && !g.stale,
                nativeActive: g.native && !g.stale && g.state === "active",
                nativeStart: g.nativeStart,
                stale: g.stale,
                scopeChange: !!g.pendingScope || !!g.incoming,
              }
            : null,
        };
        return { text: JSON.stringify(result), structuredContent: result };
      } catch (error) {
        return { text: reason(error), isError: true };
      }
    },
  });
}
async function rpc<T>(task: () => Promise<T>) {
  try {
    return await task();
  } catch (e) {
    // oxlint-disable-next-line preserve-caught-error -- an SDK error may contain a token, do not forward causes to clients.
    throw new Error(reason(e));
  }
}

export function registerGoals(server: PluginServerContext, deps: GoalDeps) {
  const goals = new Goals(deps);
  const timers = new Map<string, AbortController>();
  let closed = false;
  let c4Available = false;
  let host: Paseo | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let workChanged = false;
  let refreshing = false,
    queued = false;
  function refresh(stories: boolean) {
    if (!host || closed) return;
    workChanged ||= stories;
    if (refreshing) {
      queued = true;
      return;
    }
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      const check = workChanged;
      workChanged = false;
      if (!host || closed) return;
      refreshing = true;
      void goals
        .updateSources(host, check)
        .catch(() => {})
        .finally(() => {
          refreshing = false;
          if (queued) {
            queued = false;
            refresh(workChanged);
          }
        });
    }, 150);
    refreshTimer.unref?.();
  }
  server.handle(goalFile, ({ agentId, id, name }, { paseo }) => rpc(() => goals.file(paseo, agentId, id, name)));
  server.handle(goalRead, ({ agentId, id }, { paseo }) => rpc(() => goals.read(paseo, agentId, id)));
  server.handle(goalChange, (input, { paseo }) =>
    rpc(async () => {
      const reply = await goals.change(paseo, input);
      // A panel request can arrive when there will be no turn-end hook.
      if (reply.goal?.nativeStart === "queued" && ["create", "start", "resume", "acceptRevision"].includes(input.action.kind)) {
        const start = goals.queuedStart(input.agentId);
        if (start) schedule(paseo, input.agentId, true, start);
      }
      return reply;
    }),
  );
  // The sidebar, board and composers subscribe independently. Build one snapshot per update.
  async function snapshot() {
    const settings = await deps.settings();
    if (settings.goalMode !== "off") await goals.init();
    const list = settings.goalMode === "off" ? [] : goals.summaries();
    const sessions = new Map<string, (typeof list)[number]>();
    // Repository order is newest first. An open goal wins over newer history.
    for (const g of list) {
      const last = sessions.get(g.agentId);
      if (!last || (terminal(last) && !terminal(g))) sessions.set(g.agentId, g);
    }
    return { board: { goals: list, c4Available }, sessions };
  }
  let feed: ReturnType<typeof snapshot> | undefined;
  goals.listen(() => {
    feed = undefined;
  });
  server.handle(goalsWatch, ({ agentId, includePlan }, { push, signal, paseo }) => {
    let last: unknown;
    host = paseo;
    let busy = false,
      pending = false;
    const update = async () => {
      if (busy) {
        pending = true;
        return;
      }
      busy = true;
      try {
        do {
          pending = false;
          const current = (feed ??= snapshot());
          const event = await current;
          if (!closed && !signal.aborted && current === feed) {
            if (!agentId) await push(event.board);
            else {
              const goal = event.sessions.get(agentId);
              const row = {
                goals: goal ? [goal] : [],
                c4Available: event.board.c4Available,
                suggestion: goals.suggestion(agentId),
                result: goal ? goals.result(goal.id) : undefined,
                plan: goal && includePlan ? goals.currentPlan(goal.id) : undefined,
              };
              if (!isDeepStrictEqual(row, last)) {
                await push(row);
                last = row;
              }
            }
          }
        } while (pending && !signal.aborted && !closed);
      } catch {
        feed = undefined;
      } finally {
        busy = false;
      }
    };
    if (signal.aborted) return;
    const unsubscribe = goals.listen(update);
    signal.addEventListener("abort", unsubscribe, { once: true });
    update();
  });
  const cancel = (id: string) => {
    timers.get(id)?.abort();
    timers.delete(id);
  };
  const close = (id: string) => {
    cancel(id);
    goals.closed(id);
  };
  server.addHook("agent.close.after", async ({ agent }) => close(agent.id));
  async function opening(request: PluginSessionOpenRequest, owner: boolean) {
    if (!owner || request.background || request.purpose === "history" || !eligible(request.labels, request.metadata)) {
      if (request.purpose !== "history") close(request.agentId);
      return;
    }
    const settings = await deps.settings();
    const target = targetOf(request.labels, request.metadata);
    if (target !== null && (!deps.sources || (deps.sources.prepare && !(await deps.sources.prepare(target))))) {
      close(request.agentId);
      return;
    }
    const passive = request.reason === "import" || request.tools.some((t) => goalToolNames.has(t.name));
    cancel(request.agentId);
    const nonce = goals.opened(request.agentId, passive, settings);
    const mode = goals.mode(request.agentId, settings);
    if (mode === "off" || mode === "monitor") return;
    if (host && request.reason === "resume" && request.purpose === "interactive" && (mode === "smart" || mode === "always")) {
      const start = await goals.recoverUnsent(request, target, nonce, mode).catch(() => undefined);
      if (start && !closed && goals.queuedStart(request.agentId) === start) schedule(host, request.agentId, true, start);
    }
    return {
      tool: tool(goals, request.agentId, mode, nonce, deps.settings, target !== null),
      prompt: openingPrompt(mode),
    };
  }
  function ended(p: Paseo, id: string, success: boolean) {
    goals.endSuggestion(id);
    if (!success) goals.interrupt(id);
    schedule(p, id, success);
  }
  function schedule(p: Paseo, id: string, success: boolean, expected?: string) {
    cancel(id);
    if (closed) return;
    // Do not await ref.send from a blocking turn hook. Wait for the daemon to publish its idle state.
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void deps
        .settings()
        .then(async (settings) => {
          if (closed || settings.goalMode === "off" || settings.goalMode === "monitor") return;
          await goals.init();
          if (closed || signal.aborted || !goals.hasAgent(id)) return;
          const start = goals.queuedStart(id);
          if (expected && start !== expected) return;
          if (!start || !success) {
            await goals.afterTurn(p, id, success);
            return;
          }
          // No general polling. Back off only while this exact start is known to be unsent.
          let busy = false;
          try {
            for (const delay of [0, 600, 2000, 5000]) {
              if (delay) await wait(delay, undefined, { signal, ref: false });
              if (signal.aborted || goals.queuedStart(id) !== start) return;
              if (!(await waitForIdle(p, id, signal))) {
                // A failed check is not a running turn. Only a turn that ends can still send the start.
                const agent = (
                  await p.agents
                    .ref(id)
                    .refresh()
                    .catch(() => null)
                )?.agent;
                busy = !!agent && (agent.status === "running" || !!agent.activeTurn);
                break;
              }
              if ((await goals.afterTurn(p, id, true, { generation: start, signal })) !== "retry") break;
            }
          } finally {
            if (!signal.aborted && goals.queuedStart(id) === start) await goals.failStart(id, start, busy);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (timers.get(id) === controller) timers.delete(id);
        });
    }, 400);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    timer.unref?.();
    timers.set(id, controller);
  }
  return {
    goals,
    refresh,
    setC4Available(available: boolean) {
      if (c4Available === available) return;
      c4Available = available;
      goals.notify();
    },
    useHost: (p: Paseo) => {
      host = p;
    },
    opening,
    ended,
    close,
    stop: () => {
      closed = true;
      clearTimeout(refreshTimer);
      host = undefined;
      for (const id of timers.keys()) cancel(id);
      goals.stop();
    },
  };
}
