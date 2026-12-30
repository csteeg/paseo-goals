import { useSettings, useRpc, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useRef, useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import { preferences } from "../../shared/settings.ts";
import { goalRead, goalChange, type GoalResponse } from "../../shared/rpc/goals.ts";
import { goalStateLabel } from "../../shared/goals/display.ts";
import { GoalProgress } from "./progress.tsx";
import { reportedCount } from "../../shared/goals/model.ts";
import { Plan } from "./plan.tsx";
import { ReportedFiles } from "./files.tsx";
import { Question, Result, useStalled } from "./activity.tsx";
import { completion } from "../../shared/goals/activity.ts";
import type { DecisionMode, Criterion, GoalAction, GoalDetail as Detail } from "../../shared/goals/model.ts";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
type Palette = PluginSurfaceProps["theme"]["colors"];
import { Action, Field, row, type Controls } from "./controls.tsx";
import { GoalEditor } from "./editor.tsx";
import { useGoalFeed, useGoals } from "./use-goals.ts";
import { canRevise, changeTarget, criteriaDiff, forAgent, goalControls, released, scopeDiff, terminal } from "./view.ts";
import { ModePicker } from "./mode.tsx";

const date = (at: string) => new Date(at).toLocaleString("en-GB");
const duration = (seconds: number) => (seconds < 60 ? Math.floor(seconds) + " s" : Math.floor(seconds / 60) + " min");
const status = { open: "Open", reported: "Reported by agent", confirmed: "Confirmed", failed: "Failed", stale: "Recheck" };
const origin = { story: "Story", user: "Request", ci: "CI" };
const actor = { user: "User", agent: "Agent", provider: "Provider" };
const checkedBy: Record<Detail["verification"], string> = {
  off: "Nobody has to check these: the goal completes when the agent finishes. You can still confirm or reject one.",
  basic: "The goal closes by itself once the work is finished and every criterion has evidence. Reject one if it is wrong.",
  independent: "A separate Codex agent checks these after the work is finished. You can also confirm or reject one yourself.",
  strict: "A separate Codex agent checks these after the work is finished. Then you approve the result.",
};
const removeIcons: Record<ReturnType<typeof goalControls>["removeLabel"], string> = {
  "Clear native goal": "Eraser",
  "Delete history": "Trash2",
  "Dismiss proposal": "X",
  "Unlink locally": "Unlink",
  Stop: "Square",
};

function Evidence({
  c,
  criterion,
  writable,
  busy,
  submit,
  canConfirm,
  rejectOnly = false,
}: { criterion: Criterion; writable: boolean; canConfirm: boolean; rejectOnly?: boolean } & Controls) {
  const [edit, setEdit] = useState(false);
  const [note, setNote] = useState("");
  const send = async (kind: "confirm" | "reject") => {
    if (await submit({ kind, criterionId: criterion.id, note: note.trim() })) {
      setEdit(false);
      setNote("");
    }
  };
  const tone =
    criterion.status === "failed"
      ? c.statusDanger
      : criterion.status === "confirmed"
        ? c.statusSuccess
        : criterion.status === "stale"
          ? c.statusWarning
          : c.foregroundMuted;
  return (
    <View style={{ padding: 12, borderColor: c.border, borderWidth: 1, borderRadius: 8, gap: 6, backgroundColor: c.surface1 }}>
      <Text style={{ color: tone, fontWeight: "600", fontSize: 12 }}>
        {origin[criterion.source]} · {status[criterion.status]}
      </Text>
      <Text selectable style={{ color: c.foreground }}>
        {criterion.text}
      </Text>
      {!!criterion.note && (
        <Text selectable style={{ color: c.foregroundMuted, fontSize: 13 }}>
          {criterion.note}
        </Text>
      )}
      {!!criterion.at && (
        <Text selectable style={{ color: c.foregroundMuted, fontSize: 12 }}>
          {date(criterion.at)}
          {criterion.head && " · " + criterion.head.slice(0, 12)}
        </Text>
      )}
      {(writable || rejectOnly) &&
        criterion.source !== "ci" &&
        (edit ? (
          <View style={{ gap: 8 }}>
            <Field c={c} label="What did you check?" value={note} set={setNote} multi max={600} />
            <View style={row}>
              {!rejectOnly && (
                <Action
                  c={c}
                  label="Confirm"
                  icon="Check"
                  primary
                  disabled={busy || !canConfirm || !note.trim()}
                  onPress={() => void send("confirm")}
                />
              )}
              <Action c={c} label="Reject" icon="X" danger disabled={busy || !note.trim()} onPress={() => void send("reject")} />
              <Action c={c} label="Cancel" icon="Undo2" disabled={busy} onPress={() => setEdit(false)} />
            </View>
          </View>
        ) : (
          <View style={row}>
            {/* A rejected or outdated note is no evidence, so those need a new note. */}
            {!rejectOnly && (criterion.status === "open" || criterion.status === "reported") && (
              <Action
                c={c}
                label="Confirm"
                icon="Check"
                primary={criterion.status === "reported"}
                disabled={busy || !canConfirm}
                // Confirming replaces the note, so keep what the agent reported as the evidence.
                onPress={() =>
                  void submit({ kind: "confirm", criterionId: criterion.id, note: criterion.note || "Confirmed by the user." })
                }
              />
            )}
            <Action
              c={c}
              label={rejectOnly ? "Reject" : "Add note or reject"}
              icon="ClipboardCheck"
              disabled={busy}
              onPress={() => setEdit(true)}
            />
          </View>
        ))}
    </View>
  );
}

function ScopeChanges({ goal, c, busy, submit, writable }: { goal: Detail; writable: boolean } & Controls) {
  if (!goal.pendingScope && !goal.incoming) return null;
  const story = goal.criteria.filter((item) => item.source === "story").map((item) => item.text);
  return (
    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: c.statusWarning, padding: 12, gap: 8 }}>
      {goal.incoming && (
        <>
          <Text style={{ color: c.statusWarning, fontWeight: "600" }}>Story updated</Text>
          <Text selectable style={{ color: c.foreground }}>
            {criteriaDiff(story, goal.incoming).join("\n") || "The order of the criteria has changed."}
          </Text>
          {writable && goal.state !== "limited" && (
            <Action
              c={c}
              label="Use updated story criteria"
              icon="Check"
              disabled={busy}
              onPress={() => void submit({ kind: "acceptSource" })}
            />
          )}
        </>
      )}
      {goal.pendingScope && (
        <>
          <Text style={{ color: c.statusWarning, fontWeight: "600" }}>Agent proposal</Text>
          <Text selectable style={{ color: c.foreground }}>
            {scopeDiff(goal.scope, goal.pendingScope).join("\n") || "The order of the criteria has changed."}
          </Text>
          {writable && (
            <View style={row}>
              {goal.state !== "limited" && (
                <Action
                  c={c}
                  label={(goal.state === "paused" || goal.state === "blocked") && !goal.incoming ? "Accept and resume" : "Accept changes"}
                  icon="Check"
                  disabled={busy}
                  onPress={() => void submit({ kind: "acceptRevision" })}
                />
              )}
              <Action c={c} label="Decline" icon="X" disabled={busy} onPress={() => void submit({ kind: "dismissRevision" })} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

function GoalNotice({ c, goal, message }: { c: Palette; goal: Detail; message: string }) {
  const [expanded, setExpanded] = useState(false);
  const saved = goal.message && goal.message !== message ? goal.message : "";
  const secondary = goal.stale && !!message && !!saved && !goal.nativeStart;
  if (!message && !saved) return null;
  return (
    <View style={{ gap: 4 }}>
      {!!message && (
        <Text selectable style={{ color: c.foregroundMuted }}>
          {message}
        </Text>
      )}
      {secondary && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          style={{ alignSelf: "flex-start", paddingVertical: 5 }}
        >
          <Text style={{ color: c.foreground, fontSize: 13 }}>{expanded ? "Hide last status" : "Show last status"}</Text>
        </Pressable>
      )}
      {!!saved && (!secondary || expanded) && (
        <Text selectable style={{ color: c.foregroundMuted }}>
          {saved}
        </Text>
      )}
    </View>
  );
}

function RecordView({
  c,
  data,
  goal,
  busy,
  submit,
  edit,
  onOpened,
  statusCheck,
  decisionMode,
  stalled,
}: {
  onOpened: () => void;
  statusCheck?: React.ReactNode;
  decisionMode: DecisionMode;
  stalled: boolean;
  data: GoalResponse;
  goal: Detail;
  edit: () => void;
} & Controls) {
  const [history, setHistory] = useState(false);
  const [confirmed, setConfirm] = useState<{ action: "delete" | "stop"; revision: number } | null>(null);
  const confirm = confirmed?.revision === goal.revision ? confirmed.action : null;
  const heading = { fontWeight: "600", fontSize: 14, color: c.foreground } as const;
  const muted = { color: c.foregroundMuted, fontSize: 12 };
  const final = terminal(goal);
  const actions = goalControls(goal, data.writable, data.nativeAvailable, data.nativeCanQueue);
  const writable = actions.mutable;
  const canEdit = writable && !goal.pendingScope && !goal.incoming && goal.state !== "limited";
  const result = completion(goal);
  const blocked = goal.plan.find((item) => item.status === "blocked");
  const canConfirm = !goal.stale && (goal.scope.requiresCode === false || !!goal.head);
  // Only the independent levels run a check of their own. The others just reread the commit and PR.
  const independent = goal.verification === "independent" || goal.verification === "strict";
  const verifyLabel = !independent
    ? goal.scope.requiresCode === false
      ? "Recheck"
      : "Recheck code"
    : goal.state === "review"
      ? "Verify independently"
      : "Verify";
  const command = (label: string, icon: string, action: GoalAction, primary = false) => (
    <Action c={c} label={label} icon={icon} primary={primary} disabled={busy} onPress={() => void submit(action)} />
  );
  return (
    <>
      <View style={{ gap: 5 }}>
        <Text style={muted}>
          {goal.story ? "AB#" + goal.story.id : "Personal"} · {goal.provider}
          {!goal.native && !goal.nativeStart && ["paused", "blocked", "review"].includes(goal.state) && " · Tracking only"}
          {goal.seconds != null && " · " + duration(goal.seconds)}
        </Text>
        {result ? (
          <Result goal={{ ...goal, reported: reportedCount(goal.criteria) }} result={result} c={c} onOpened={onOpened} />
        ) : (
          <>
            <Text accessibilityRole="header" selectable style={{ ...heading, fontSize: 18 }}>
              {goal.title}
            </Text>
            {!goal.stale && <GoalProgress c={c} goal={{ ...goal, reported: reportedCount(goal.criteria) }} />}
          </>
        )}
        <Text style={muted}>
          {goal.stale ? goalStateLabel(goal) + " · Last update" : "Updated"} · {date(goal.updatedAt)}
        </Text>
      </View>
      {goal.state === "draft" && !goal.stale && !goal.pendingScope && !goal.incoming ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.foregroundMuted }}>
            {goal.nativeStart === "failed" ? "Draft saved. No native command was sent. " : "Draft only. "}
            {!goal.total
              ? "Choose Revise to add a testable criterion."
              : !data.writable
                ? "Switch to an active mode to edit this goal."
                : data.nativeCanQueue && actions.start
                  ? "Paseo can check automatically and start when this chat is free."
                  : statusCheck
                    ? "Check the original session before starting."
                    : actions.start
                      ? "Review the goal before starting."
                      : ""}
          </Text>
          {!!data.message && <Text style={muted}>{data.message}</Text>}
          {!!goal.message && !goal.nativeStart && goal.message !== data.message && <Text style={muted}>{goal.message}</Text>}
          <View style={row}>
            {statusCheck}
            {actions.start &&
              command(
                data.nativeCanQueue ? "Start when idle" : goal.nativeStart === "failed" ? "Retry native start" : "Start proposed goal",
                "Play",
                { kind: "start" },
                true,
              )}
            {canEdit && <Action c={c} label="Revise" icon="Pencil" disabled={busy} onPress={edit} />}
          </View>
        </View>
      ) : (
        <GoalNotice key={goal.revision} c={c} goal={goal} message={data.message} />
      )}
      {!goal.stale && !goal.question && (goal.state === "blocked" || goal.state === "limited" || (goal.state === "active" && blocked)) && (
        <Text style={{ color: c.statusDanger, fontWeight: "600" }}>
          {goal.state === "limited"
            ? "Check the provider limit."
            : blocked
              ? "Blocked · " + blocked.title
              : "Check the blocker in the original session."}
        </Text>
      )}
      <ScopeChanges goal={goal} writable={writable && !final} c={c} busy={busy} submit={submit} />
      <Question
        mode={decisionMode}
        key={JSON.stringify([goal.id, goal.question])}
        goal={goal}
        c={c}
        busy={busy}
        submit={submit}
        writable={writable}
      />
      {goal.response?.delivery === "sent" && !final && <Text style={muted}>Answer sent · {goal.response.answer}</Text>}
      {!!goal.step && !goal.stale && !final && <Text style={{ color: c.foregroundMuted }}>{goal.step}</Text>}
      <Plan goal={goal} c={c} showTime={goal.state === "active" && !goal.question && !goal.incoming && !goal.pendingScope && !stalled} />
      {!result && goal.report && <ReportedFiles goal={goal} files={goal.report.files} c={c} onOpened={onOpened} />}
      <Text selectable style={{ color: c.foreground }}>
        {goal.scope.objective}
      </Text>
      {!!goal.scope.constraints && (
        <Text selectable style={{ color: c.foreground }}>
          <Text style={heading}>Constraints{"\n"}</Text>
          {goal.scope.constraints}
        </Text>
      )}
      <View style={{ gap: 6, borderColor: c.border, borderWidth: 1, borderRadius: 10, padding: 12 }}>
        <Text style={{ color: c.foreground, fontWeight: "600" }}>
          Verification · {goal.verification}
          {goal.repairs > 0 ? " · Repair attempts: " + goal.repairs : ""}
        </Text>
        {goal.audit && (
          <>
            <Text style={{ color: goal.audit.state === "passed" ? c.statusSuccess : c.statusWarning }}>
              {goal.audit.state === "obsolete" ? "This check is out of date. Run it again." : goal.audit.message}
            </Text>
            {goal.audit.reviewer && (
              <Text selectable style={muted}>
                Codex · {goal.audit.reviewer} · {date(goal.audit.at)}
              </Text>
            )}
            {goal.audit.items.map((v) => (
              <View key={v.criterionId} style={{ gap: 2 }}>
                <Text style={{ color: v.result === "pass" ? c.statusSuccess : c.statusWarning }}>
                  {v.result === "pass" ? "Passed" : v.result === "fail" ? "Failed" : "Insufficient evidence"} ·{" "}
                  {goal.criteria.find((x) => x.id === v.criterionId)?.text}
                </Text>
                <Text selectable style={{ color: c.foreground }}>
                  {v.finding}
                </Text>
              </View>
            ))}
            {goal.audit.state === "passed" &&
              goal.verification === "strict" &&
              !goal.audit.approved &&
              writable &&
              goal.state === "review" &&
              canConfirm &&
              command("Approve and finish", "ShieldCheck", { kind: "approveVerification" }, true)}
          </>
        )}
      </View>
      {writable && goal.native && goal.provider === "claude" && !final && (
        <Text style={muted}>Pausing stops the current Claude run. Resuming starts the same goal again.</Text>
      )}
      <View style={row}>
        {actions.pause && command("Pause", "Pause", { kind: "pause" })}
        {actions.resume && !goal.pendingScope && !goal.incoming && command("Resume", "Play", { kind: "resume" }, true)}
        {canEdit && (goal.state !== "draft" || goal.stale) && canRevise(goal) && (
          <Action c={c} label="Revise" icon="Pencil" disabled={busy} onPress={edit} />
        )}
        {actions.verify &&
          (goal.state !== "draft" || goal.stale) &&
          goal.audit?.state !== "running" &&
          goal.audit?.state !== "passed" &&
          command(verifyLabel, independent ? "ShieldCheck" : "RefreshCw", { kind: "verify" })}
        {writable && !goal.native && goal.state === "active" && !goal.question && command("Finish work", "Flag", { kind: "finish" })}
        {actions.remove && !confirm && (
          <Action
            c={c}
            label={actions.removeLabel}
            icon={removeIcons[actions.removeLabel]}
            danger
            disabled={busy}
            onPress={() => setConfirm({ action: actions.deleteHistory ? "delete" : "stop", revision: goal.revision })}
          />
        )}
      </View>
      {confirm && actions.remove && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.statusDanger }}>{actions.warning}</Text>
          <View style={row}>
            <Action
              c={c}
              label="Confirm"
              icon="Check"
              danger
              disabled={busy}
              onPress={() =>
                void submit({ kind: confirm }).then((ok) => {
                  if (ok) setConfirm(null);
                })
              }
            />
            <Action c={c} label="Cancel" icon="Undo2" disabled={busy} onPress={() => setConfirm(null)} />
          </View>
        </View>
      )}
      <Text style={heading}>Acceptance criteria</Text>
      {!!goal.criteria.length && <Text style={muted}>{checkedBy[goal.verification]}</Text>}
      {!!goal.head && (
        <Text selectable style={muted}>
          Commit {goal.head}
        </Text>
      )}
      {!!goal.prUrl && (
        <Text selectable style={muted}>
          {goal.prUrl}
        </Text>
      )}
      {actions.verify && goal.scope.requiresCode !== false && !goal.head && goal.state !== "draft" && goal.id !== "observed" && (
        <Text style={{ color: c.foregroundMuted }}>
          Commit your changes and make sure the working tree is clean. Then select {verifyLabel}.
        </Text>
      )}
      {!goal.criteria.length && <Text style={muted}>Add at least one criterion so Paseo Goals can verify this goal.</Text>}
      {goal.criteria.map((item) => (
        <Evidence
          key={item.id + "-" + item.at + "-" + goal.head}
          c={c}
          criterion={item}
          submit={submit}
          busy={busy}
          canConfirm={canConfirm}
          writable={canEdit && goal.state !== "draft"}
          rejectOnly={data.writable && !goal.story && goal.state === "verified" && goal.verification === "basic"}
        />
      ))}
      <Action c={c} label={history ? "Hide history" : "Show request and history"} icon="History" onPress={() => setHistory(!history)} />
      {history && (
        <View style={{ gap: 8 }}>
          <Text style={heading}>Original request</Text>
          <Text selectable style={{ color: c.foreground }}>
            {goal.original}
          </Text>
          {goal.history.map((version, i) => {
            const next = goal.history[i + 1]?.scope ?? goal.scope;
            return (
              <View key={version.revision} style={{ gap: 4, borderTopWidth: 1, borderColor: c.border, paddingVertical: 8 }}>
                <Text style={muted}>
                  Version {version.revision} · {actor[version.actor]} · {date(version.at)}
                </Text>
                <Text selectable style={heading}>
                  {version.reason}
                </Text>
                <Text selectable style={{ color: c.foreground }}>
                  {scopeDiff(version.scope, next).join("\n")}
                </Text>
                {version.criteria.map((item) => (
                  <Text key={item.id} selectable style={muted}>
                    {status[item.status]} · {item.text}
                    {item.note && " · " + item.note}
                  </Text>
                ))}
              </View>
            );
          })}
        </View>
      )}
    </>
  );
}

type ViewProps = {
  c: Palette;
  hostId: string;
  close: () => void;
  openWorkspace?: PluginHostNavigationActions["openWorkspace"];
  openAgent?: PluginHostNavigationActions["openAgent"] | null;
};

export function GoalDetail({ goalId, ...props }: ViewProps & { goalId: string }) {
  const goal = useGoals(props.hostId).find((g) => g.id === goalId);
  if (!goal) return <Text style={{ color: props.c.foregroundMuted }}>This goal is not available on this host yet.</Text>;
  return <GoalPanel {...props} agentId={goal.agentId} id={goalId} />;
}

export function GoalPanel({ c, hostId, agentId, id, close, openAgent, openWorkspace }: ViewProps & { agentId: string; id?: string }) {
  const read = useRpc(goalRead);
  const change = useRpc(goalChange);
  const settings = useSettings(preferences);
  const mode = settings.status === "ready" ? settings.values.goalMode : "off";
  const cache = useQueryClient();
  const key = ["paseo-goals", hostId, "goal", agentId, id ?? null, mode];
  const details = useQuery({
    queryKey: key,
    queryFn: () => read(id ? { agentId, id } : { agentId }),
    enabled: mode !== "off",
    retry: false,
    gcTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<"new" | Detail | null>(null);
  const data = details.data;
  const goal = data?.goal;
  const { goals, plan, suggestion } = useGoalFeed(hostId, agentId);
  const live = id ? goals.find((g) => g.id === id) : forAgent(goals, agentId);
  const stalled = useStalled(live ? [live] : [], settings.status === "ready" ? settings.values.stallMinutes : 0);
  const refresh = details.refetch;
  useEffect(() => {
    if (mode !== "off" && !busy && live && (!goal || live.id !== goal.id || live.revision > goal.revision)) void refresh();
  }, [live?.revision, live?.id, mode, busy, refresh, goal?.id, goal?.revision]);
  if (mode === "off") return <Text style={{ color: c.foregroundMuted }}>Goals is off on this host.</Text>;
  if (!data)
    return details.isError ? (
      <Action c={c} label="Could not load goal · Retry" icon="RefreshCw" onPress={() => void refresh()} />
    ) : (
      <Text style={{ color: c.foregroundMuted }}>Loading goal…</Text>
    );
  const submit = async (action: GoalAction) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await cache.cancelQueries({ queryKey: key });
      const result = await change({
        agentId,
        ...changeTarget(goal, action.kind),
        requestId: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2),
        action,
      });
      if (action.kind === "delete") close();
      else if (action.kind === "mode") await refresh();
      else cache.setQueryData(key, result);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Change not confirmed. Refresh the goal.");
      await refresh();
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const newAllowed = data.writable && !id && (!goal || released(goal));
  const waiting = suggestion === "waiting";
  const checkNative =
    data.nativeRequired && !data.nativeAvailable && !data.nativeCanQueue && (!goal || goal.state === "draft" || newAllowed);
  const draftCheck = checkNative && goal?.state === "draft" && !goal.stale && !goal.incoming && !goal.pendingScope;
  const form = editor === "new" ? newAllowed : !!editor && editor.id === goal?.id && data.writable && !!goal && !terminal(goal);
  const scopeChanged =
    !!editor &&
    editor !== "new" &&
    (JSON.stringify(editor.scope) !== JSON.stringify(goal?.scope) || !!goal?.pendingScope || !!goal?.incoming);
  const controls = { c, busy: busy || details.isError, submit };
  return (
    <View style={{ gap: 12 }}>
      {openAgent && (
        <View style={row}>
          <Action c={c} label="Open session" icon="ExternalLink" onPress={() => openAgent({ agentId, serverId: hostId })} />
        </View>
      )}
      {live && stalled.has(live.id) && (
        <Text style={{ color: c.statusWarning }}>
          No recent progress. Last change {date(live.progressAt ?? live.updatedAt)}. Check the session before intervening.
        </Text>
      )}
      {details.isError && !error && (
        <Text accessibilityRole="alert" selectable style={{ color: c.statusDanger }}>
          These details may be out of date. Refresh the goal.
        </Text>
      )}
      {(form || !goal) && !!data.message && (
        <Text selectable style={{ color: checkNative || data.nativeCanQueue ? c.foregroundMuted : c.statusWarning }}>
          {data.message}
        </Text>
      )}
      {form && scopeChanged && (
        <Text style={{ color: c.statusWarning }}>This goal changed while you were editing. Copy your changes and reopen the form.</Text>
      )}
      {form ? (
        <GoalEditor
          key={goal?.id ?? "new"}
          {...controls}
          linked={!!data.linked}
          native={data.nativeAvailable}
          canQueue={data.nativeCanQueue}
          nativeRequired={data.nativeRequired}
          before={editor && editor !== "new" ? editor.scope : undefined}
          changed={scopeChanged}
          cancel={() => setEditor(null)}
        />
      ) : goal ? (
        <RecordView
          key={goal.id}
          statusCheck={
            draftCheck ? (
              <Action
                c={c}
                label={details.isFetching ? "Checking…" : "Check native status"}
                icon="RefreshCw"
                disabled={busy || details.isFetching}
                onPress={() => void refresh()}
              />
            ) : undefined
          }
          onOpened={() =>
            goal.workspaceId && openWorkspace ? openWorkspace({ workspaceId: goal.workspaceId, serverId: hostId }) : close()
          }
          decisionMode={settings.status === "ready" ? settings.values.decisionMode : "independent"}
          stalled={stalled.has(goal.id)}
          {...controls}
          data={data}
          goal={goal.story && live?.id === goal.id && live.revision === goal.revision && plan ? { ...goal, step: live.step, plan } : goal}
          edit={() => setEditor(goal)}
        />
      ) : (
        <Text style={{ color: c.foreground, fontWeight: "600" }}>
          {data.mode === "off"
            ? "Goals is off for this chat."
            : checkNative || data.nativeCanQueue
              ? "No saved goal in Paseo Goals."
              : "This session has no goal yet."}
        </Text>
      )}
      {!form && newAllowed && (
        <View style={{ gap: 8 }}>
          <View style={row}>
            <Action
              c={c}
              label={waiting ? "Asking agent…" : "Suggest with AI"}
              icon="Sparkles"
              primary
              disabled={controls.busy || waiting}
              onPress={() => void submit({ kind: "suggest" })}
            />
            <Action c={c} label="New goal" icon="Plus" disabled={controls.busy || waiting} onPress={() => setEditor("new")} />
          </View>
          <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 18 }} accessibilityLiveRegion="polite">
            {waiting
              ? "Waiting for this chat’s agent to propose a goal."
              : suggestion === "empty"
                ? "No draft was saved. Check the agent’s reply in this chat."
                : suggestion === "uncertain"
                  ? "Delivery is uncertain. Check the chat before asking again."
                  : "Ask this chat’s agent for an editable draft. Uses one chat turn. You decide when to start."}
          </Text>
        </View>
      )}
      {!form && checkNative && !draftCheck && data.writable && (
        <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
          Check when the chat is idle. You can start a draft once the provider confirms there is no existing goal.
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" selectable style={{ color: c.statusDanger }}>
          {error}
        </Text>
      )}
      {((!form && !draftCheck) || details.isError) && (
        <View style={row}>
          <Action
            c={c}
            label={details.isFetching ? "Refreshing…" : checkNative ? "Check native status" : "Refresh"}
            icon="RefreshCw"
            disabled={busy || details.isFetching}
            onPress={() => void refresh()}
          />
        </View>
      )}
      {!form && !id && mode !== "monitor" && (
        <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingTop: 6 }}>
          <ModePicker
            c={c}
            host={mode}
            value={data.override ?? null}
            disabled={controls.busy || waiting}
            onChange={(mode) => void submit({ kind: "mode", mode })}
          />
        </View>
      )}
    </View>
  );
}
