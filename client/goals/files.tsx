import { useState, useRef } from "react";
import { useRpc, useWorkspaceLayout, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Pressable, Text, View } from "react-native";
import { goalFile } from "../../shared/rpc/goals.ts";
import type { GoalSummary } from "../../shared/goals/model.ts";

type Props = { goal: GoalSummary; files: string[]; c: PluginSurfaceProps["theme"]["colors"]; onOpened?: () => void };

export function ReportedFiles(props: Props) {
  const { goal, files, c } = props;
  if (!files.length || goal.stale) return null;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: c.foregroundMuted }}>Files reported by the agent</Text>
      {goal.workspaceId ? (
        <WorkspaceFiles {...props} workspaceId={goal.workspaceId} />
      ) : (
        files.map((file) => (
          <Text key={file} selectable style={{ color: c.foreground }}>
            {file}
          </Text>
        ))
      )}
    </View>
  );
}

function WorkspaceFiles({ goal, files, workspaceId, c, onOpened }: Props & { workspaceId: string }) {
  const check = useRpc(goalFile);
  const layout = useWorkspaceLayout(workspaceId);
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState("");
  const lock = useRef(false);
  const open = async (name: string) => {
    if (lock.current) return;
    lock.current = true;
    setOpening(name);
    setError(false);
    try {
      const file = await check({ agentId: goal.agentId, id: goal.id, name });
      if (file.workspaceId !== workspaceId) throw Error();
      layout.open({ panelId: "paseo/file", params: { path: file.path } });
      onOpened?.();
    } catch {
      setError(true);
    } finally {
      lock.current = false;
      setOpening("");
    }
  };
  return (
    <>
      {files.map((file) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"Open " + file}
          disabled={!!opening}
          key={file}
          onPress={() => void open(file)}
          style={{ paddingVertical: 7 }}
        >
          <Text style={{ color: c.accent }}>
            {file} {opening === file ? "…" : "↗"}
          </Text>
        </Pressable>
      ))}
      {error && (
        <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>
          Could not open this file. Check the original workspace.
        </Text>
      )}
    </>
  );
}
