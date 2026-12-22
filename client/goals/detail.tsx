import { useSettings, useRpc, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useRef, useEffect } from "react";
import { Text, View } from "react-native";
import { preferences } from "../../shared/settings.ts";
import { goalRead, goalChange, type GoalResponse } from "../../shared/rpc/goals.ts";
import { goalStateLabel, goalCountLabel, goalQuestion } from "../../shared/goals/display.ts";
import type { Criterion, GoalAction, GoalDetail as Detail, GoalMode } from "../../shared/goals/model.ts";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
type Palette = PluginSurfaceProps["theme"]["colors"];
import { Action, Field, row, type Controls } from "./controls.tsx";
import { GoalEditor } from "./editor.tsx";
import { useGoals } from "./use-goals.ts";
import { criteriaDiff, forAgent, goalControls, released, scopeDiff, terminal } from "./view.ts";
import { modes } from "./settings.tsx";

const date = (at: string) => new Date(at).toLocaleString("nl-NL");
const duration = (seconds: number) => (seconds < 60 ? Math.floor(seconds) + " s" : Math.floor(seconds / 60) + " min");
const status = { open: "Open", reported: "Door agent gemeld", confirmed: "Bevestigd", failed: "Mislukt", stale: "Opnieuw controleren" };
const origin = { story: "Story", user: "Opdracht", ci: "CI" };
const actor = { user: "Gebruiker", agent: "Agent", provider: "Provider" };
const planStatus: Record<string, string> = { todo: "Te doen", doing: "Bezig", done: "Klaar", blocked: "Geblokkeerd" };

function Evidence({
  c,
  criterion,
  writable,
  busy,
  submit,
  canConfirm,
}: { criterion: Criterion; writable: boolean; canConfirm: boolean } & Controls) {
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
      {writable &&
        criterion.source !== "ci" &&
        (edit ? (
          <View style={{ gap: 8 }}>
            <Field c={c} label="Wat heb je gecontroleerd?" value={note} set={setNote} multi max={600} />
            <View style={row}>
              <Action
                c={c}
                label="Bevestigen"
                primary
                disabled={busy || !canConfirm || !note.trim()}
                onPress={() => void send("confirm")}
              />
              <Action c={c} label="Afkeuren" danger disabled={busy || !note.trim()} onPress={() => void send("reject")} />
              <Action c={c} label="Annuleren" disabled={busy} onPress={() => setEdit(false)} />
            </View>
          </View>
        ) : (
          <View style={row}>
            <Action c={c} label="Beoordelen" disabled={busy} onPress={() => setEdit(true)} />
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
          <Text style={{ color: c.statusWarning, fontWeight: "600" }}>Story gewijzigd</Text>
          <Text selectable style={{ color: c.foreground }}>
            {criteriaDiff(story, goal.incoming).join("\n") || "De volgorde van de criteria is gewijzigd."}
          </Text>
          {writable && (
            <Action c={c} label="Nieuwe storycriteria overnemen" disabled={busy} onPress={() => void submit({ kind: "acceptSource" })} />
          )}
        </>
      )}
      {goal.pendingScope && (
        <>
          <Text style={{ color: c.statusWarning, fontWeight: "600" }}>Voorstel van de agent</Text>
          <Text selectable style={{ color: c.foreground }}>
            {scopeDiff(goal.scope, goal.pendingScope).join("\n") || "De volgorde van de criteria is gewijzigd."}
          </Text>
          {writable && (
            <View style={row}>
              <Action c={c} label="Wijziging accepteren" disabled={busy} onPress={() => void submit({ kind: "acceptRevision" })} />
              <Action c={c} label="Afwijzen" disabled={busy} onPress={() => void submit({ kind: "dismissRevision" })} />
            </View>
          )}
        </>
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
  newGoal,
  edit,
}: { data: GoalResponse; goal: Detail; newGoal: (() => void) | null; edit: () => void } & Controls) {
  const [history, setHistory] = useState(false);
  const [confirmed, setConfirm] = useState<{ action: "delete" | "stop"; revision: number } | null>(null);
  const confirm = confirmed?.revision === goal.revision ? confirmed.action : null;
  const heading = { fontWeight: "600", fontSize: 14, color: c.foreground } as const;
  const muted = { color: c.foregroundMuted, fontSize: 12 };
  const final = terminal(goal);
  const actions = goalControls(goal, data.writable, data.nativeAvailable);
  const writable = actions.mutable;
  const canEdit =
    writable && !final && !goal.pendingScope && !goal.incoming && ["active", "draft", "review", "paused", "blocked"].includes(goal.state);
  const question = goalQuestion(goal);
  const canConfirm = !goal.stale && (goal.scope.requiresCode === false || !!goal.head);
  const command = (label: string, action: GoalAction, primary = false) => (
    <Action c={c} label={label} primary={primary} disabled={busy} onPress={() => void submit(action)} />
  );
  return (
    <>
      <View style={{ gap: 5 }}>
        <Text style={muted}>
          {goal.story ? "AB#" + goal.story.id : "Persoonlijk"} · {goal.provider}
          {!goal.native && " · Alleen bijhouden"}
          {goal.seconds != null && " · " + duration(goal.seconds)}
        </Text>
        <Text accessibilityRole="header" selectable style={{ ...heading, fontSize: 18 }}>
          {goal.title}
        </Text>
        <Text style={{ ...heading, color: goal.stale ? c.statusWarning : goal.state === "verified" ? c.statusSuccess : c.foreground }}>
          {goalStateLabel(goal)} · {goalCountLabel(goal)}
        </Text>
        <Text style={muted}>
          {goal.stale ? "Laatste bekende stand" : "Bijgewerkt"} · {date(goal.updatedAt)}
        </Text>
      </View>
      {question && (
        <Text selectable style={{ ...heading, color: c.statusWarning }}>
          Wacht op jou · {question}
        </Text>
      )}
      {!!goal.step && !final && <Text style={{ color: c.foregroundMuted }}>{goal.step}</Text>}
      {!!goal.message && goal.message !== data.message && <Text style={{ color: c.statusWarning }}>{goal.message}</Text>}
      <Text selectable style={{ color: c.foreground }}>
        {goal.scope.objective}
      </Text>
      {!!goal.scope.constraints && (
        <Text selectable style={{ color: c.foreground }}>
          <Text style={heading}>Randvoorwaarden{"\n"}</Text>
          {goal.scope.constraints}
        </Text>
      )}
      <View style={{ gap: 6, borderColor: c.border, borderWidth: 1, borderRadius: 10, padding: 12 }}>
        <Text style={{ color: c.foreground, fontWeight: "600" }}>
          Verificatie · {goal.verification}
          {goal.repairs > 0 ? " · " + goal.repairs + " herstelrondes" : ""}
        </Text>
        {goal.audit && (
          <>
            <Text style={{ color: goal.audit.state === "passed" ? c.statusSuccess : c.statusWarning }}>
              {goal.audit.state === "obsolete" ? "Verouderde controle. Controleer opnieuw." : goal.audit.message}
            </Text>
            {goal.audit.reviewer && (
              <Text selectable style={muted}>
                Codex · {goal.audit.reviewer} · {date(goal.audit.at)}
              </Text>
            )}
            {goal.audit.items.map((v) => (
              <View key={v.criterionId} style={{ gap: 2 }}>
                <Text style={{ color: v.result === "pass" ? c.statusSuccess : c.statusWarning }}>
                  {v.result === "pass" ? "Voldaan" : v.result === "fail" ? "Afgekeurd" : "Onvoldoende bewijs"} ·{" "}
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
              command("Goedkeuren en afronden", { kind: "approveVerification" }, true)}
          </>
        )}
      </View>
      <ScopeChanges goal={goal} writable={writable && !final} c={c} busy={busy} submit={submit} />
      {writable && goal.native && goal.provider === "claude" && !final && (
        <Text style={muted}>Bij pauzeren stopt de huidige Claude-run. Hervatten start hetzelfde doel opnieuw.</Text>
      )}
      <View style={row}>
        {actions.start && !goal.pendingScope && !goal.incoming && command("Voorstel starten", { kind: "start" }, true)}
        {actions.pause && command("Pauzeren", { kind: "pause" })}
        {actions.resume && !goal.pendingScope && !goal.incoming && command("Hervatten", { kind: "resume" }, true)}
        {canEdit && <Action c={c} label="Bijsturen" disabled={busy} onPress={edit} />}
        {actions.verify &&
          goal.audit?.state !== "running" &&
          goal.audit?.state !== "passed" &&
          command(
            goal.state === "review" && ["independent", "strict"].includes(goal.verification) ? "Onafhankelijk controleren" : "Controleren",
            { kind: "verify" },
          )}
        {writable && !goal.native && goal.state === "active" && !goal.question && command("Uitvoering afronden", { kind: "finish" })}
        {data.writable && final && newGoal && <Action c={c} label="Nieuwe Goal" disabled={busy} onPress={newGoal} />}
        {actions.remove && !confirm && (
          <Action
            c={c}
            label={actions.removeLabel}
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
              label="Bevestigen"
              danger
              disabled={busy}
              onPress={() =>
                void submit({ kind: confirm }).then((ok) => {
                  if (ok) setConfirm(null);
                })
              }
            />
            <Action c={c} label="Annuleren" disabled={busy} onPress={() => setConfirm(null)} />
          </View>
        </View>
      )}
      {!!goal.plan.length && (
        <View style={{ gap: 4 }}>
          <Text style={heading}>Plan</Text>
          {goal.plan.map((item, i) => (
            <Text key={i} style={{ color: c.foreground }}>
              {planStatus[item.status] ?? item.status} · {item.title}
            </Text>
          ))}
        </View>
      )}
      <Text style={heading}>Acceptatiecriteria</Text>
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
      {goal.scope.requiresCode !== false && !goal.head && !final && goal.state !== "draft" && goal.id !== "observed" && (
        <Text style={{ color: c.statusWarning }}>Voor bevestiging is een schone Git-commit nodig. Kies daarna Controleren.</Text>
      )}
      {!goal.criteria.length && (
        <Text style={muted}>Er zijn nog geen criteria. Zonder criteria kan Paseo Goals deze Goal niet verifiëren.</Text>
      )}
      {goal.criteria.map((item) => (
        <Evidence
          key={item.id + "-" + item.at + "-" + goal.head}
          c={c}
          criterion={item}
          submit={submit}
          busy={busy}
          canConfirm={canConfirm}
          writable={canEdit && goal.state !== "draft"}
        />
      ))}
      <Action c={c} label={history ? "Historie verbergen" : "Opdracht en historie bekijken"} onPress={() => setHistory(!history)} />
      {history && (
        <View style={{ gap: 8 }}>
          <Text style={heading}>Oorspronkelijke opdracht</Text>
          <Text selectable style={{ color: c.foreground }}>
            {goal.original}
          </Text>
          {goal.history.map((version, i) => {
            const next = goal.history[i + 1]?.scope ?? goal.scope;
            return (
              <View key={version.revision} style={{ gap: 4, borderTopWidth: 1, borderColor: c.border, paddingVertical: 8 }}>
                <Text style={muted}>
                  Versie {version.revision} · {actor[version.actor]} · {date(version.at)}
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

type ViewProps = { c: Palette; hostId: string; close: () => void; openAgent?: PluginHostNavigationActions["openAgent"] | null };

export function GoalDetail({ goalId, ...props }: ViewProps & { goalId: string }) {
  const goal = useGoals(props.hostId).find((g) => g.id === goalId);
  if (!goal) return <Text style={{ color: props.c.foregroundMuted }}>Deze Goal is nog niet beschikbaar op deze host.</Text>;
  return <GoalPanel {...props} agentId={goal.agentId} id={goalId} />;
}

export function GoalPanel({ c, hostId, agentId, id, close, openAgent }: ViewProps & { agentId: string; id?: string }) {
  const read = useRpc(goalRead);
  const change = useRpc(goalChange);
  const settings = useSettings(preferences);
  const mode = settings.status === "ready" ? settings.values.goalMode : "off";
  const enabled = settings.status === "ready" && settings.values.goalStandaloneDisabled;
  const cache = useQueryClient();
  const key = ["paseo-goals", hostId, "goal", agentId, id ?? null, mode, enabled];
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
  const goals = useGoals(hostId);
  const live = id ? goals.find((g) => g.id === id) : forAgent(goals, agentId);
  const refresh = details.refetch;
  useEffect(() => {
    if (mode !== "off" && !busy && live && (!goal || live.id !== goal.id || live.revision > goal.revision)) void refresh();
  }, [live?.revision, live?.id, mode, busy, refresh, goal?.id, goal?.revision]);
  if (mode === "off") return <Text style={{ color: c.foregroundMuted }}>Goals staat uit voor deze host.</Text>;
  if (!data)
    return details.isError ? (
      <Action c={c} label="Laden mislukt · Opnieuw" onPress={() => void refresh()} />
    ) : (
      <Text style={{ color: c.foregroundMuted }}>Goal laden…</Text>
    );
  const submit = async (action: GoalAction) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError("");
    const existing = action.kind === "create" || action.kind === "mode" ? null : goal;
    try {
      await cache.cancelQueries({ queryKey: key });
      const result = await change({
        agentId,
        ...(existing ? { id: existing.id } : {}),
        revision: existing?.revision ?? 0,
        requestId: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2),
        action,
      });
      if (action.kind === "delete") close();
      else if (action.kind === "mode") await refresh();
      else cache.setQueryData(key, result);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "De wijziging is niet bevestigd. Lees de Goal opnieuw.");
      await refresh();
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const newAllowed = data.writable && !id && (!goal || released(goal));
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
          <Action c={c} label="Naar sessie" onPress={() => openAgent({ agentId, serverId: hostId })} />
        </View>
      )}
      {details.isError && !error && (
        <Text accessibilityRole="alert" selectable style={{ color: c.statusDanger }}>
          Deze gegevens zijn mogelijk verouderd. Ververs de Goal.
        </Text>
      )}
      {!!data.message && (
        <Text selectable style={{ color: c.statusWarning }}>
          {data.message}
        </Text>
      )}
      {form && scopeChanged && (
        <Text style={{ color: c.statusWarning }}>
          Deze Goal is ondertussen gewijzigd. Kopieer je aanpassingen en open het formulier opnieuw.
        </Text>
      )}
      {form ? (
        <GoalEditor
          key={goal?.id ?? "new"}
          {...controls}
          linked={!!data.linked}
          native={data.nativeAvailable}
          before={editor && editor !== "new" ? editor.scope : undefined}
          changed={scopeChanged}
          cancel={() => setEditor(null)}
        />
      ) : goal ? (
        <RecordView
          key={goal.id}
          {...controls}
          data={data}
          goal={goal}
          newGoal={newAllowed ? () => setEditor("new") : null}
          edit={() => setEditor(goal)}
        />
      ) : (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.foreground }}>Deze sessie heeft nog geen Goal.</Text>
          {newAllowed && <Action c={c} label="Nieuwe Goal" primary disabled={controls.busy} onPress={() => setEditor("new")} />}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" selectable style={{ color: c.statusDanger }}>
          {error}
        </Text>
      )}
      {(!form || details.isError) && (
        <View style={row}>
          <Action
            c={c}
            label={details.isFetching ? "Verversen…" : "Verversen"}
            disabled={busy || details.isFetching}
            onPress={() => void refresh()}
          />
        </View>
      )}
      {!form && !id && enabled && mode !== "monitor" && (
        <SettingsCard>
          <SettingsSelect<GoalMode | "host">
            label="Modus voor deze sessie"
            hint="Heropen de sessie na wijzigen om nieuwe instructies te laden. Een native doel kan actief blijven."
            options={[{ value: "host", label: "Hostinstelling (" + mode + ")" }, ...modes]}
            disabled={controls.busy}
            value={data.override ?? "host"}
            onValueChange={(value) => void submit({ kind: "mode", mode: value === "host" ? null : value })}
          />
        </SettingsCard>
      )}
    </View>
  );
}
