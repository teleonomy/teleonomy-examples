# Slack Teammate on Teleonomy Functions

## Goal

A workspace member mentions the bot once and continues the same conversation in a thread. Unrelated traffic causes no model calls. The deployment runs independently of the installer's computer. This document specifies the HTTP implementation.

## Ownership

| Component | Decisions it owns |
|---|---|
| Example setup | Plan, build, authorize, deploy, verify, reconcile and remove the installation |
| Slack adapter | Manifest, event selection, thread keys, history, progress indicators, formatting and posting |
| Example channel module | Pending messages, thread-to-session mapping, ordering, result checks and delivery recovery |
| Teleonomy SDK | Typed calls to individual public operations |
| Function runtime | Verified webhook input, execution, durable state and resumption |
| Sessions | Input acceptance, execution order, Turn status and results |

Bundle the adapter and channel module into one Function. Keep the installer and provider administration credentials outside the bundle. No server-side Channel resource or SDK channel namespace is required.

## Resource model

```mermaid
flowchart TD
  P[Project] --> M[Machine]
  P --> I[Identity]
  P --> F[Function]
  P --> C[Credential]
  P --> K[Skill]
  I --> S[Session]
  S --> T[Turn]
  M -.->|runs as| I
  F -.->|runs as| I
  I -.->|access| C
  I -.->|agentConfig| K
```

Solid lines show resource parents. Dotted lines show references. The Machine runs the harness. The Session belongs to its managed Identity. Check the Function's execution Identity can send to that Session and read the corresponding Turns. A credential rule alone cannot authorize cross-Identity operations. Fail before writing if the deployment would require impersonation or an undocumented relay.

## Installation

1. Preview the project, existing Machine, execution identities, configuration changes, subscriptions, scopes, credential use and costs. Validate public API and runtime capabilities before creating anything.
2. Use a Slack App Configuration Token only during setup to manage the manifest. Register the signing secret for Broker verification. Bind the Bot credential through OAuth. Keep secrets out of logs, source, checkpoints and Run results.
3. Configure instructions and pin the minutes and standup skill revisions. Review changes affecting other conversations. Deploy the Function with a verified webhook. Point the app at its URI, complete consent and verify the installed scopes. Keep normal delivery disabled until ready.
4. Apply the approved credential access automatically. Restrict Bot operations to posting, enabled activity indicators and authorized thread history. Use the project's Teleonomy credential for Session calls. Verify each operation separately.
5. Record resource names, ownership, versions and source hash. Resume safely after cancellation. Reconcile uncertain creates before retrying. An identical setup must create no duplicates.

## Delivery contract

Subscribe to app_mention, message.channels and message.groups with app_mentions:read, channels:history and groups:history. Explain before consent that unrelated traffic in joined channels can reach the webhook. Direct messages are out of scope.

```mermaid
sequenceDiagram
  participant X as Slack
  participant F as Function
  participant S as Sessions
  participant M as Machine
  X->>F: Signed event
  F->>F: Select, deduplicate and persist work
  F-->>X: Acknowledge
  F->>S: SendMessage with stable request ID
  S-->>F: Session name and input ID
  S->>M: Dispatch Turn
  M-->>S: Report result
  F->>S: Read matching Turn on resume
  S-->>F: Status and result
  F-->>X: Reply through Broker
```

- Verify signatures before invoking the adapter. Answer URL verification without starting a Session. Ignore bot echoes, edits and unaddressed starts.
- Key conversations by workspace, bot, channel and root timestamp. Deduplicate app_mention and message deliveries by logical message ID. Ignore unknown threads before storing text, fetching history or sending input.
- For a first mention inside an existing thread, use only authorized earlier replies from the same thread. Treat quoted context as untrusted. Distinguish attachment metadata from file contents.
- Accept unmentioned follow-ups for known or pending conversations. Serialize initial sends. Persist the first Session name before submitting queued follow-ups. Never switch to a new Session silently.
- Persist pending work and the next wakeup before acknowledgment. Bound state usage. Reject overflow before acknowledging. Reuse request IDs on retries. Back off while a Turn is running.
- Only post a confirmed final answer for the matching Turn. Distinguish intermediate, absent, failed and cancelled results. Preserve complete long replies across chunks. Activity cleanup must never repeat a reply.

## Recovery and verification

Record delivery intent before posting. If acceptance is uncertain, quarantine that delivery for reconciliation. Avoid an automatic replay after a lost response. Stop new input and drain or reconcile pending work before rollback. Restore previous source and settings only after checking ownership, intervening changes and state compatibility.

Preserve an existing receiver until its conversation mappings and pending deliveries can be transferred. Never run two receivers for the same event. Keep the old endpoint and recovery record available until the rollback check passes.

Verify from a clean checkout using a published SDK, with dedicated Channel routes disabled. Check cancellation, repeated setup, invalid signatures, denied access, crash recovery and cleanup. In a private channel, verify one mention and one unmentioned follow-up produce two Turns in one Session. Verify an unrelated parent and reply produce no Turn. Confirm another thread is isolated. Record counts and versions without retaining Slack text or secrets.
