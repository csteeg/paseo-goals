# Paseo Goals

A standalone Paseo plugin for keeping an agent's objective, constraints and acceptance criteria visible in ordinary chats. No project tracker or company account is required.

## Try it

Use a separate test profile for this preview. A Paseo server plugin runs with the permissions of your daemon. Review the code before installing.

```sh
paseo plugin install git:csteeg/paseo-goals
```

1. **Smart** is the default for new hosts. Paseo Goals assumes it manages ordinary chats. You can change the mode under **Settings → Paseo Goals**. Existing mode and verification choices are preserved.
2. Open a fresh interactive chat. Select the ring with a plus sign near the message box to enter a goal, or ask the agent to track a task in Smart mode. For example, ask it to compare two approaches, list assumptions and recommend one without editing any files.
3. For a non-code result, turn off the clean-commit requirement. For code, confirm evidence on the commit you actually checked. A changed commit or a dirty worktree requires rechecking.
4. Open **Goals** in the sidebar. Select an entry to review evidence, see changes, pause, resume or return to its agent. The **Needs attention** filter highlights questions, conflicts and pending checks.

## Propose a goal from the conversation

Open the ring above the chat and choose **Suggest with AI**. This sends one visible request to the current agent when the chat and queue are idle. It uses the conversation already available to that agent. The plugin limits the request to a proposal, including in Smart and Always. Review the draft, choose **Revise** to edit it, then **Start proposed goal** or **Dismiss proposal**. If the task is unclear the agent can ask a question in the chat. **New goal** opens an empty form without a model call.

## Behavior

Choose **Change** under the current mode to compare all modes. **Host default** follows the host setting. Reopen the session after changing modes.

- **Off** disables this plugin's controls. An existing native goal can keep running. Pause it before switching off.
- **Monitor** reads status. **Manual** allows an explicit proposal. **Suggest** lets the agent propose substantial tasks. Start proposals yourself.
- **Smart** lets the current model choose clear, iterative tasks. **Always** includes short execution requests. Smart explicitly covers a request to implement an agreed plan, including a Superpowers plan. Writing a plan alone does not authorize implementation. Both modes instruct the agent to leave questions and brainstorming alone. Classification depends on the model calling the tool.
- The plugin adds a tool and instructions to eligible chats. It leaves the original message intact. A native start sends a separate `/goal` command to an idle agent. There is no independent scheduler or extra model call for every message.
- A Claude goal ends with a stop clause: Claude Code may end it while the only work left waits on a person. The goal then shows as blocked. Resume it once you have answered. If you clear a goal with `/goal clear` or `/goal reset` in the chat, it closes here too at the next status check. A goal you paused in Paseo stays paused. Use **Stop** for that one.
- The agent reports evidence. In Basic a finished goal with evidence for every criterion closes as **Done**, and you can still reject it. Scope changes suggested by the agent need approval. Ask the agent for another goal at any time, also while the goal is blocked or paused. Open the ring and choose **Accept and resume** to continue with the new version, or **Decline** to keep the old one.

## Checking a native start

A board entry records a request. In a Codex or Claude Code chat, check its status before assuming the provider has started work.

- **Native start queued** means Paseo will automatically check this chat when idle. After a successful turn it listens for idle for up to one minute. If the provider is still updating or the queue is busy, it checks again after 0.6, 2 and 5 seconds. Only the original session with no other native goal can receive the command. No extra AI turn or background polling is needed for these checks.
- **Awaiting provider** means a start is being attempted. **Start unconfirmed** means delivery is uncertain. Open the original chat and use **Refresh** in the goal details. Do not send a second `/goal`.
- **Native active** means the provider recorded the expected goal for this session.
- **Not started** means no command was sent. After automatic checks run out, the draft stays available. **Start when idle** asks Paseo to check and start in one step. If the provider already confirms a free session, use **Retry native start**.
- When you resume a chat in Smart or Always, Paseo can recover an unchanged first start request saved by older versions within the past 24 hours if the plugin explicitly recorded a pre-send status failure. This happens once. Saving a proposal, asking for an AI draft or opening the board never requests a start.
- **Tracking only** means the plugin tracks criteria locally. This includes earlier local records. The plugin never upgrades them to native execution on its own.

## Progress in chat

Select the progress ring above the message box to see the goal title, status, next step and evidence. A plus sign opens an empty session's goal panel. Three dots indicate a pending change or a running check. A dashed ring means there is no current percentage to show. A dash in the center indicates an out-of-date status. Open **Show last status** to see a previous message if the current check also returned a message.

The ring shows the percentage of the execution plan completed, including partial steps. Without a plan it uses the percentage of confirmed criteria. A verified goal shows **100%**. A red **?** marks a question. A red **!** means blocked work, a limit or a failed start. A clock marks inactivity, a purple eye marks review and a green check marks verification. A full plan can still need review. Open the progress ring to check verification.

The criteria bar uses solid color for confirmed criteria and a lighter segment for evidence reported by the agent that still needs a check. The bar tracks criteria. The remaining work may take more or less time than the completed work. **3/3** can still need review. **Done** means closed on the agent’s evidence, **Verified** that every criterion was confirmed. An out-of-date goal or a goal without criteria has no bar.

### Execution steps and inactivity

The execution plan has its own bar on the board and in the goal details. The ring and both plan bars use estimated minutes as weights. For example, a completed 10-minute step and a 90-minute step at 50% give 55% overall. Without estimates all steps count equally. In mixed plans a missing estimate gets the C4 default of 30 minutes. The remaining effort is shown only when all unfinished steps have estimates, running steps report positive progress and the goal is active without a blocker, outstanding decision or inactivity warning. This estimate describes work left at the latest update. It is not a countdown.

Expand a step to see dated changes to status, estimate and progress. The most recent 120 changes per goal are kept locally for the current scope. Stable IDs preserve history across renames and reordering. Older plans fall back to the title and its occurrence. History starts when the plugin observes changes. Linked C4 plans use the ticket fields available from the installed C4 version.

The lighter segment represents partial progress reported for running or blocked steps. Only a **Done** step counts as finished. A plan update never confirms an acceptance criterion. C4 owns linked story plans.

The **Needs attention** filter counts each affected goal once across sessions on this host. It includes open decisions, proposals, scope changes, reviews, provider issues, blocked work and inactivity. A blocked C4 readiness goal counts once per PR. Questions and blockers also have a separate summary. Select **View actions** to filter the list.

The default inactivity threshold is 30 minutes without a meaningful update. Choose **Warn when progress stops** in Settings to use 15, 30, 60 or 120 minutes, or turn the warning off. A long-running job can be healthy while silent. Check the original session before taking action. The client sets a local timer for the next deadline. No background job polls chats or restarts work.

### Answering questions

Open a goal marked **Needs input**. Select one of the proposed answers to send it immediately, or type your own and choose **Send answer**. The plugin sends the answer to the original session and queues it behind a running turn. An existing queue must clear first. Check the original chat if delivery is uncertain. The plugin never retries an uncertain send automatically.

The agent can highlight one recommended answer. Choose **While waiting for an answer** in host settings.

- **Continue independently** is the default. The agent may work on unrelated parts of the current goal. The question stays open.
- **Wait** tells the agent to stop until you reply. The plugin also rejects new plans and reports while a question is pending.
- **Use recommendation** allows a provisional local choice only when the agent explicitly marks its recommendation as reversible. You can still answer. When no eligible recommendation exists, the agent can continue independent work.

These are instructions for the current agent. They never generate a user reply, grant permission, override external approval requirements or start another agent. The tool returns the current instruction on each read or update with an active question.

### Results

A completed goal displays a result card in the goal details. The card distinguishes verified results from completion with verification off. It shows the verification level, criteria, commit when available, and any summary and files the agent reported. Choose a reported file to open it in a native Paseo file tab. The available viewers depend on your client. Paths are checked at report time and again when opened. Only files listed in the original workspace report are eligible. The plugin does not store or serve file contents.

Reopen existing chats after updating the plugin so the agent receives the new tool schema and instructions. The agent can update a personal plan, ask a question or provide a final report with the `step` action of `paseo_goal`. Omit both `plan` and `updates` to keep the current plan unchanged. For example, an update during a comparison might use this action.

```json
{
  "kind": "step",
  "step": "Compare the remaining options",
  "question": "Which format should I deliver?",
  "choices": ["Short memo", "Detailed report"],
  "recommendation": "Short memo",
  "reversible": true,
  "plan": [
    { "id": "sources", "title": "Collect sources", "status": "done", "estimateMinutes": 10 },
    { "id": "compare", "title": "Compare options", "status": "doing", "progress": 50, "estimateMinutes": 60 },
    { "id": "write", "title": "Write recommendation", "status": "todo", "estimateMinutes": 30 }
  ]
}
```

Use `question: null` for progress updates without a new question. This preserves an existing question. A successful answer through the panel clears it. If the user answered directly in the chat, set `resolved: true` together with `question: null`. Before finishing, include a `report` with a `summary` and an array of up to twelve workspace-relative `files`. Use an empty array for text-only work.

### Reducing chat context

At session open the plugin registers a short trigger and a small tool definition. Simple questions unrelated to a goal need no tool call. The agent starts goal work with `{"action":{"kind":"read"}}`. The response explains how to start or propose a goal, work on the existing goal or wait for the user. C4 sessions get instructions for the linked story plan. The plugin checks the full input schema and permissions on every call.

Use a bare `read` to recover instructions after context compaction. A refresh with the current active goal ID and revision skips repeated instructions. A finished goal no longer returns work instructions. Earlier tool results can remain in conversation history until the provider compacts it. This uses the existing tool responses and never reloads a running session or polls the model.

Use `read` when the current goal is unknown or stale. After a successful change, reuse the returned goal ID and revision. Creation also returns the criterion IDs and their text and source. Subsequent changes return a compact status with any warnings and pending decisions. A full `read` and the board still show the plan and evidence.

For a personal plan, send only changed steps by ID at each milestone. For example, the following action completes the comparison and starts writing.

```json
{
  "kind": "step",
  "step": "Write the recommendation",
  "question": null,
  "updates": [
    { "id": "compare", "status": "done" },
    { "id": "write", "status": "doing", "progress": 20 }
  ]
}
```

Updates retain step order, titles and estimates. Send a full `plan` instead to add, remove, reorder or rename steps or change estimates. Use `c4_progress` for linked story plans.

Submit evidence for several criteria together using the actual IDs from the goal.

```json
{
  "kind": "evidenceBatch",
  "items": [
    { "criterionId": "id-1", "note": "The comparison covers both requested options." },
    { "criterionId": "id-2", "note": "The report cites both primary sources." }
  ]
}
```

A batch saves one revision. An invalid, repeated, already reviewed or CI criterion rejects the whole batch. The single `evidence` action remains available. Neither action confirms evidence.

## How the board updates

The board and visible chat tabs subscribe to the same live feed of saved goals on the selected host. Each tab uses Paseo's agent ID directly. The session indicator has a subscription that only receives changes to that session and C4 availability. Creating or updating a goal with the progress ring or `paseo_goal` pushes a new snapshot. The plugin loads its own records once and shares the snapshot across subscribers. It does not scan all chats. A standalone `/goal` command outside this plugin can be visible in the original chat without becoming a board entry. Provider state is checked after a turn and when the goal is opened or refreshed.

The interface and built-in instructions are in English. Requests, story content, existing evidence and agent messages keep their original language.

## Verification

Choose the level before creating a goal. Each goal retains that level. Old records use Basic. To run a new independent check, the host setting must still match the goal. The UI can request another check after an error.

| Level           | Completion                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Off             | The provider or user finishes the task. The UI labels this unverified.                                                           |
| Basic (default) | Closes once the work is finished and every criterion has evidence or matching CI. You can reject. Story goals need confirmation. |
| Independent     | A separate background Codex agent reviews the result. It needs a configured Codex provider, even for a Claude worker.            |
| Strict          | The independent check must pass and you must approve the result in the UI.                                                       |

The check runs on an idle, completed native goal, or after **Finish work** for locally tracked work. The verifier receives the recorded request, objective, constraints, criteria, current evidence and commit in a new session. It can read the working folder. This uses model tokens and shares those inputs with the configured provider. Enable only in trusted workspaces. The worker can supply the recorded request. Review it before relying on the result.

The plugin requests a read-only sandbox and verifies the provider options before sending data. The agent gets no automatic approvals from Goals. Other installed integrations and provider permissions remain part of the trust boundary. Incomplete, duplicate or unrecognized findings, missing evidence, stale revisions and interruptions cannot pass. A model judgment is fallible. Use human review for important decisions. A verifier never grants a PR approval or merge.

Automatic repair is off by default. When enabled for code goals it can send a follow-up to the original idle chat on a definite failure, referencing only criterion IDs. The default limit is two attempts, adjustable from zero to five. A repeated failure on the same commit, a question or inconclusive evidence stops automatic work. An interrupted send is never replayed automatically.

## Automatic C4 link

With an active chat mode, Paseo Goals automatically connects to a compatible C4 plugin in the same daemon profile. The PR goal setting in C4 only controls PR tracking and budgets. Reopen a work-item chat. Paseo Goals alone manages interactive goals. C4 supplies the story identity, plan, acceptance criteria and PR checks. It can request summaries of linked goals and check plan ownership. Personal goals stay local. The Goals dashboard shows C4 PR Readiness, Review and Autofix as read-only projections. Only C4 schedules PR jobs. A missing peer blocks linked writes and leaves standalone chats usable.

Discovery files under `PASEO_HOME/goal-link` are private to the profile. Each active writer starts a loopback listener with a fresh key. Requests and replies use authenticated encryption. Keep the profile directory private, including its Windows ACL. There is no shared goal database. Both plugins send change notifications over the local connection. A lightweight version check every 30 seconds recovers missed notifications. Unchanged lists stay local. An older peer falls back to the original four-second interval. Story and ownership checks still run live before protected operations. No automatic import of earlier C4 draft records.

## Compatibility and storage

Requires Paseo 0.20.2 or newer. Tested on the 0.20.2 daemon using the 0.20.2 SDK. Native controls depend on a matching session, readable state and an advertised goal command. Status checks run on demand. They add no polling loop. A temporarily missing native session ID leaves existing details read-only until Paseo can confirm the session again.

- **Claude Code** looks up the session UUID in the current profile, including shortened project names for long paths. If the file is absent there, it checks up to 256 entries under that profile’s projects folder for a unique match. It reads backwards in 512 KiB blocks up to 128 MiB, usually stopping at a recent goal marker. It retains up to 64 results in memory and checks file identity, size and timestamps before reuse. An incomplete scan, ambiguous file or concurrent update cannot prove a session is empty.
- **Codex** opens the local goal database read-only. An absolute top-level `sqlite_home` in `config.toml` takes priority over `CODEX_SQLITE_HOME`, then `CODEX_HOME` or the default profile. Ambiguous overrides block native commands.

Claude pause clears its native goal and explicit resume starts it again. Other providers support local tracking only. Native command tests use simulated agents. Live model behavior still needs validation.

Ordinary chats work without C4. Imports, managed jobs and other integrations do not get an active tool. Avoid older plugins that also issue goal commands.

By default, the daemon stores its own JSON history and writer lock under `PASEO_HOME/paseo-goals` or `~/.paseo/paseo-goals`. Set `PASEO_GOALS_DATA` to an absolute, private, per-profile directory to override this. Goal details can contain sensitive text. Keep credentials and confidential material out of them. Stop a goal before deleting its local history. Deleting a record does not erase the provider's chat transcript.

## Development

Use Node.js 24 and run `npm ci` followed by `npm run check`. The tests use temporary directories, fake provider sessions and synthetic evidence. The `GoalSources` interface is optional. The C4 adapter discovers C4 automatically. This plugin has no PR scheduler or automatic account handoff.
