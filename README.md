# Paseo Goals

A standalone Paseo plugin for keeping an agent's objective, constraints and acceptance criteria visible in ordinary chats. No project tracker or company account is required.

## Try it

Use a separate test profile for this preview. A Paseo server plugin runs with the permissions of your daemon. Review the code before installing.

```sh
paseo plugin install git:csteeg/paseo-goals
```

1. **Smart** is the default. You can switch Goals to **Off** under **Settings → Paseo Goals**.
2. Open a fresh interactive chat. Select the ring with a plus sign near the message box to enter a goal, or ask the agent to track a task in Smart mode. For example, ask it to compare two approaches, list assumptions and recommend one without editing any files.
3. For a non-code result, turn off the clean-commit requirement. For code, confirm evidence on the commit you actually checked. A changed commit or a dirty worktree requires rechecking.
4. Open **Goals** in the sidebar. Select an entry to review evidence, stop the goal or return to its agent. The **Needs attention** filter highlights questions, conflicts and reviews.

## Behavior

There are two modes. Choose **Change** under the current mode in a chat to pick one for that session. **Host default** follows the host setting. Reopen the session after changing modes.

- **Off** disables this plugin's controls. An existing native goal can keep running. Stop it before switching off.
- **Smart** lets the current model choose clear, iterative tasks, including a request to implement an agreed plan, such as a Superpowers plan. Writing a plan alone does not authorize implementation. Questions and brainstorming stay in chat. Classification depends on the model calling the tool. You can also enter a goal yourself with **New goal**.

Saved settings from earlier versions still load: Monitor becomes Off, and Manual, Suggest and Always become Smart.

- The plugin adds a tool and instructions to eligible chats. It leaves the original message intact. A native start sends a separate `/goal` command to an idle agent. There is no independent scheduler or extra model call for every message.
- The coupling with the native goal is one way. The plugin starts it, reads its status and clears it with **Stop**. A goal cannot be changed: stop it and start a new one. A goal you pause or resume by hand is followed. One you change or clear by hand shows as a conflict, which **Unlink locally** removes. If Claude had already ended the goal, `/goal clear` or `/goal reset` closes it here too at the next status check.
- A Claude goal ends with a stop clause: Claude Code may end it while the only work left waits on a person. The goal then shows as blocked. After answering, use **Finish work**: the goal goes to review and closes once every criterion has evidence.
- The agent reports evidence. A finished goal with evidence for every criterion closes as **Done**, and you can still reject it.

## Checking a native start

A board entry records a request. In a Codex or Claude Code chat, check its status before assuming the provider has started work.

- **Native start queued** means Paseo will automatically check this chat when idle. After a successful turn it listens for idle for up to one minute. If the provider is still updating or the queue is busy, it checks again after 0.6, 2 and 5 seconds. Only the original session with no other native goal can receive the command. No extra AI turn or background polling is needed for these checks.
- **Awaiting provider** means a start is being attempted. **Start unconfirmed** means delivery is uncertain. Open the original chat and use **Refresh** in the goal details. Do not send a second `/goal`.
- **Native active** means the provider recorded the expected goal for this session.
- **Not started** means no command was sent. After automatic checks run out, the draft stays available. **Start when idle** asks Paseo to check and start in one step. If the provider already confirms a free session, use **Retry native start**.
- When you resume a chat, Paseo can recover an unchanged first start request saved by older versions within the past 24 hours if the plugin explicitly recorded a pre-send status failure. This happens once. Opening the board never requests a start.
- **Tracking only** means the plugin tracks criteria locally. This includes earlier local records. The plugin never upgrades them to native execution on its own.

## Progress in chat

Select the progress ring above the message box to see the goal title, status, next step and evidence. A plus sign opens an empty session's goal panel. Three dots indicate a pending command. A dashed ring means there is no current percentage to show. A dash in the center indicates an out-of-date status. Open **Show last status** to see a previous message if the current check also returned a message.

The ring shows the percentage of confirmed criteria. A verified goal shows **100%**. A red **?** marks a question. A red **!** means blocked work, a limit or a failed start. A purple eye marks review and a green check marks a finished goal.

The criteria bar uses solid color for confirmed criteria and a lighter segment for evidence reported by the agent that still needs a check. **3/3** can still need review. **Done** means closed on the agent’s evidence, **Verified** that every criterion was confirmed. An out-of-date goal or a goal without criteria has no bar.

The **Needs attention** filter counts each affected goal once across sessions on this host. It includes open decisions, drafts, reviews, provider issues and blocked work. Questions and blockers also have a separate summary. Select **View actions** to filter the list.

### Answering questions

Open a goal marked **Needs input**. Select one of the proposed answers to send it immediately, or type your own and choose **Send answer**. The plugin sends the answer to the original session and queues it behind a running turn. An existing queue must clear first. Check the original chat if delivery is uncertain. The plugin never retries an uncertain send automatically.

The agent can highlight one recommended answer. Choose **While waiting for an answer** in host settings.

- **Continue independently** is the default. The agent may work on unrelated parts of the current goal. The question stays open.
- **Wait** tells the agent to stop until you reply. The plugin also rejects a final report while a question is pending.
- **Use recommendation** allows a provisional local choice only when the agent explicitly marks its recommendation as reversible. You can still answer. When no eligible recommendation exists, the agent can continue independent work.

These are instructions for the current agent. They never generate a user reply, grant permission, override external approval requirements or start another agent. The tool returns the current instruction on each read or update with an active question.

### Results

A finished goal displays a result card in the goal details. It shows the criteria, commit when available, and any summary and files the agent reported. Choose a reported file to open it in a native Paseo file tab. The available viewers depend on your client. Paths are checked at report time and again when opened. Only files listed in the original workspace report are eligible. The plugin does not store or serve file contents.

Reopen existing chats after updating the plugin so the agent receives the new tool schema and instructions. The agent can report its current step, ask a question or provide a final report with the `step` action of `paseo_goal`.

```json
{
  "kind": "step",
  "step": "Compare the remaining options",
  "question": "Which format should I deliver?",
  "choices": ["Short memo", "Detailed report"],
  "recommendation": "Short memo",
  "reversible": true
}
```

Use `question: null` for progress updates without a new question. This preserves an existing question. A successful answer through the panel clears it. If the user answered directly in the chat, set `resolved: true` together with `question: null`. Before finishing, include a `report` with a `summary` and an array of up to twelve workspace-relative `files`. Use an empty array for text-only work.

### Reducing chat context

At session open the plugin registers a short trigger and a small tool definition. Simple questions unrelated to a goal need no tool call. The agent starts goal work with `{"action":{"kind":"read"}}`. The response explains how to start a goal, work on the existing goal or wait for the user. The plugin checks the full input schema and permissions on every call.

Use a bare `read` to recover instructions after context compaction. A refresh with the current active goal ID and revision skips repeated instructions. A finished goal no longer returns work instructions. Earlier tool results can remain in conversation history until the provider compacts it. This uses the existing tool responses and never reloads a running session or polls the model.

Use `read` when the current goal is unknown or stale. After a successful change, reuse the returned goal ID and revision. Creation also returns the criterion IDs and their text and source. Subsequent changes return a compact status with any warnings and pending decisions. A full `read` and the board still show the evidence.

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

A batch saves one revision. An invalid, repeated or already reviewed criterion rejects the whole batch. The single `evidence` action remains available. Neither action confirms evidence.

## How the board updates

The board and visible chat tabs subscribe to the same live feed of saved goals on the selected host. Each tab uses Paseo's agent ID directly. The session indicator has a subscription that only receives changes to that session. Creating or updating a goal with the progress ring or `paseo_goal` pushes a new snapshot. The plugin loads its own records once and shares the snapshot across subscribers. It does not scan all chats. A standalone `/goal` command outside this plugin can be visible in the original chat without becoming a board entry. Provider state is checked after a turn and when the goal is opened or refreshed.

The interface and built-in instructions are in English. Requests, existing evidence and agent messages keep their original language.

## When a goal closes

A goal closes once the work is finished and every criterion has evidence or your confirmation, with no open question. For code, the evidence must belong to the current clean commit. You can reject a criterion afterwards, which reopens the goal for review. **Recheck** rereads the commit. For locally tracked work, **Finish work** ends the work.

## Compatibility and storage

Requires Paseo 0.20.2 or newer. Tested on the 0.20.2 daemon using the 0.20.2 SDK. Native controls depend on a matching session, readable state and an advertised goal command. Status checks run on demand. They add no polling loop. A temporarily missing native session ID leaves existing details read-only until Paseo can confirm the session again.

- **Claude Code** looks up the session UUID in the current profile, including shortened project names for long paths. If the file is absent there, it checks up to 256 entries under that profile’s projects folder for a unique match. It reads backwards in 512 KiB blocks up to 128 MiB, usually stopping at a recent goal marker. It retains up to 64 results in memory and checks file identity, size and timestamps before reuse. An incomplete scan, ambiguous file or concurrent update cannot prove a session is empty.
- **Codex** opens the local goal database read-only. An absolute top-level `sqlite_home` in `config.toml` takes priority over `CODEX_SQLITE_HOME`, then `CODEX_HOME` or the default profile. Ambiguous overrides block native commands.

Other providers support local tracking only. Native command tests use simulated agents. Live model behavior still needs validation.

A chat about one work item counts as an ordinary chat. Imports, managed jobs and other integrations do not get an active tool. Avoid older plugins that also issue goal commands.

Goals saved by earlier versions still load. Parts that no longer exist, such as audits, execution plans, version history and story links, are dropped the next time a record is saved.

By default, the daemon stores its own JSON history and writer lock under `PASEO_HOME/paseo-goals` or `~/.paseo/paseo-goals`. Set `PASEO_GOALS_DATA` to an absolute, private, per-profile directory to override this. Goal details can contain sensitive text. Keep credentials and confidential material out of them. Stop a goal before deleting its local history. Deleting a record does not erase the provider's chat transcript.

## Development

Use Node.js 24 and run `npm ci` followed by `npm run check`. The tests use temporary directories, fake provider sessions and synthetic evidence.
