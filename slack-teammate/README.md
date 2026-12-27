# Slack Teammate

Use the [HTTP Function template](function/) for hosted delivery. The Socket Mode sample below runs on your own computer.

## Socket Mode

Mention **@Teammate** in an allowed public channel or send a direct message.
Follow up inside that thread without mentioning the bot again. Each root message
starts a separate Teleonomy session. For example, try the following exchange.

> @Teammate Yesterday I shipped the importer. Today I’m checking metrics. I need test data. Write my stand-up.

> In the same thread, add that Lee will supply test data tomorrow. Summarize our decisions and next steps.

The agent sees only messages forwarded after the first mention, including the mention
itself. It cannot read earlier Slack history. [Instructions](instructions.md) cover
minutes and stand-ups in the requester’s language.

## Set up Slack

1. Use [Create New App](https://api.slack.com/apps), select **From a manifest**, choose a test workspace and paste [manifest.yaml](manifest.yaml).
2. Install the app in that workspace. Set `SLACK_BOT_TOKEN` to the bot token from OAuth & Permissions. Under Basic Information, generate an app-level token with only `connections:write` and set `SLACK_APP_TOKEN`.
3. Invite the bot to a dedicated public test channel. Set `SLACK_TEAM_ID` to the workspace ID, `SLACK_CHANNEL_IDS` to the allowed public channel IDs and `SLACK_USER_IDS` to the allowed member IDs. Separate multiple IDs with commas. The user list also applies to direct messages.

[Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/) uses an outbound WebSocket. The manifest requests `app_mentions:read`, `im:history`, `channels:history` and `chat:write`. Channel events let the app recognize follow-ups without a mention. Slack may deliver other messages in channels the bot joins. The app discards unrelated events, edits, bot messages and events marked as externally shared before calling Teleonomy. Use a workspace and channels approved for agent processing. Replies are visible to everyone in the thread.

## Connect a Teleonomy agent

Use a dedicated project and a managed identity with its own machine and a signed-in coding agent. Give it only the capabilities needed for this conversation. Slack input can influence the agent’s tools. Prompt text is not an access control. Live requests may start a machine and incur compute and model charges.

Supply these settings through your process environment or secret manager. Keep credentials outside source control. The app requires an explicit HTTPS origin with no trailing slash.

| Variable | Value |
| --- | --- |
| TELEONOMY_API_URL | The trusted API origin of the test deployment |
| TELEONOMY_PROJECT | Project ID starting with `prj_` |
| TELEONOMY_IDENTITY | Active managed identity ID starting with `prn_` |
| TELEONOMY_TOKEN | Service token scoped to that project |
| TELEONOMY_HARNESS | `codex` (default) or `claude` |

Use Node.js 22.18 or newer. From this directory run the following commands.

```sh
npm ci
npm run typecheck
npm test
npm start
```

Keep one process running with a persistent working directory. Stop it with Ctrl+C.
Revoke tokens and uninstall the Slack app when retiring it. Stopping the process
leaves the agent, machine and sessions under the project owner’s control.

## How delivery works

The Slack adapter acknowledges events immediately. The application queues allowed
messages in arrival order per thread, calls `sessions.sendMessage`, then reads
that specific turn with `sessions.getTurn`. It posts plain text in the original
thread. After about two minutes it posts a timeout notice and stops polling.
Inspect the session in Teleonomy for late results.

Local `teammate.sqlite` stores delivery hashes, thread identifiers and session names.
It contains no message bodies or tokens. Keep this file private. It preserves thread
routing and suppresses duplicate turns across restarts. Use one instance. A crash
after acknowledgment or a failed Slack post can leave a turn without a reply.
This example has no durable delivery queue. Clearing the file loses conversation
links and duplicate protection. Remove it only after retiring the bot.

## Verify against a test deployment

`npm test` uses synthetic events and local HTTP fixtures. To check the public SDK
against a real test project, set the API origin, project and scoped token above.
Set `TRUSTED_TEST_ORIGIN` independently to the same trusted test origin, then run
`npm run test:staging`. The test refuses the default production API, creates a
temporary identity, sends two synthetic messages and a duplicate, checks for one
session and two pending turns, and deletes the identity. It needs no Slack tokens
or machine. It tests session routing only. Verify actual generation and delivery
with the example conversation in an authorized Slack channel.
