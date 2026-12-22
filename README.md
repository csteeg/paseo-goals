# Paseo Goals

A standalone Paseo plugin for keeping an agent's objective, constraints and acceptance criteria visible in ordinary chats. The interface is currently in Dutch. No project tracker or company account is required.

## Try it

Use a separate test profile for this preview. A Paseo server plugin runs with the permissions of your daemon. Review the code before installing.

```sh
paseo plugin install git:csteeg/paseo-goals
```

1. Open **Settings → Paseo Goals** on the host. The default **Monitor** mode is read-only. Make sure no other plugin manages goals for ordinary chats. Confirm this in the settings to select **Smart**, or choose **Manual** or **Suggest** for explicit starts.
2. Open a fresh interactive chat. Choose **Goal** near the message box to enter a goal, or ask the agent to track a task in Smart mode. For example, ask it to compare two approaches, list assumptions and recommend one without editing any files.
3. For a non-code result, turn off the clean-commit requirement. For code, confirm evidence on the commit you actually checked. A changed commit or a dirty worktree requires rechecking.
4. Open **Goals** in the sidebar. Select an entry to review evidence, see changes, pause, resume or return to its agent. The **Aandacht nodig** filter highlights questions, conflicts and pending checks.

## Behavior

- **Uit** disables this plugin's controls. An existing native goal can keep running. Pause it before switching off.
- **Monitor** reads status. **Manual** allows an explicit proposal. **Suggest** lets the agent propose substantial tasks. Start proposals yourself.
- **Smart** lets the current model choose clear, iterative tasks. **Always** includes short execution requests. Both modes instruct the agent to leave questions and brainstorming alone. Classification depends on the model.
- The plugin adds a tool and instructions to eligible chats. It leaves the original message intact. A native start sends a separate `/goal` command to an idle agent. There is no independent scheduler or extra model call for every message.
- The agent reports evidence. The user confirms or rejects it. A provider finishing a task does not verify the acceptance criteria. Scope changes suggested by the agent need approval.

## Compatibility and storage

Tested with the Paseo 0.20.2 daemon and 0.19 SDK. Native controls depend on a matching session, readable state and an advertised goal command. Codex uses a read-only local goal database. Claude Code uses the current session's local transcript. Claude pause clears its native goal and explicit resume starts it again. Other providers support local tracking only. Native command tests use simulated agents. Live model behavior still needs validation.

The plugin reserves ordinary chats. It skips managed jobs, history and sessions marked for another integration. C4 can be installed alongside it and owns its work-item sessions and PR jobs. There is no sharing of goal files between plugins. Avoid older plugins that also issue goal commands.

By default, the daemon stores its own JSON history and writer lock under `PASEO_HOME/paseo-goals` or `~/.paseo/paseo-goals`. Set `PASEO_GOALS_DATA` to an absolute, private, per-profile directory to override this. Goal details can contain sensitive text. Keep credentials and confidential material out of them. Stop a goal before deleting its local history. Deleting a record does not erase the provider's chat transcript.

## Development

Use Node.js 24 and run `npm ci` followed by `npm run check`. The tests use temporary directories, fake provider sessions and synthetic evidence. The `GoalSources` interface is optional. This standalone host supplies no external tracker, PR scheduler or automatic account handoff.
