# Teleonomy examples

Working examples for [Teleonomy](https://teleonomy.com/?utm_source=github&utm_medium=referral&utm_campaign=readme&utm_content=teleonomy-examples), cloud machines for AI agents that work for a long time.

| Example | What it shows |
|---|---|
| [claude-code-always-on](claude-code-always-on) | Give Claude Code a task on a machine, close your computer, and read the result later |
| [Slack Teammate on Functions](slack-teammate/function) | Install a signed HTTP webhook, continue threads in Sessions and reply through Broker |
| [Slack Socket Mode sample](slack-teammate) | Answer mentions, direct messages and thread replies with a managed agent over Slack Socket Mode |
| [machine-per-user](machine-per-user) | Preview, create, reuse and remove a machine through the TypeScript SDK |
| [agent-prompts](agent-prompts) | Run a code review or create meeting notes in a managed agent session |

The always-on example uses the [Teleonomy CLI](https://github.com/teleonomy/teleonomy-cli). The TypeScript examples use Node.js 22.18 or newer and the [published SDK](https://www.npmjs.com/package/@teleonomy/sdk). Each README includes setup and verification steps. Live calls require a Teleonomy account.

A question or a problem: open an [issue](https://github.com/teleonomy/teleonomy-examples/issues). Licensed under [Apache-2.0](LICENSE).

## Try a TypeScript example

Use Node.js 22.18 or newer. Run these commands from the repository root.

```sh
cd machine-per-user
npm ci
npm run typecheck
npm test
TELEONOMY_PROJECT=prj_demo npm start -- preview alice
```

Tests and preview run locally without a token. For live use, set the token and project for the intended API origin together. Omitting `TELEONOMY_API_URL` selects production. A token never selects a deployment.
