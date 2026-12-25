# Teleonomy examples

Working examples for [Teleonomy](https://teleonomy.com/?utm_source=github&utm_medium=referral&utm_campaign=readme&utm_content=teleonomy-examples), cloud machines for AI agents that work for a long time.

| Example | What it shows |
|---|---|
| [claude-code-always-on](claude-code-always-on) | Give Claude Code a task on a machine, close your computer, and read the result later |
| [machine-per-user](machine-per-user) | Preview, create, reuse and remove a machine through the TypeScript SDK |
| [agent-prompts](agent-prompts) | Run a code review or create meeting notes in a managed agent session |

The always-on example uses the [Teleonomy CLI](https://github.com/teleonomy/teleonomy-cli). The TypeScript examples use Node.js 22.18 or newer and the SDK release archive. Each README includes setup and verification steps. Live calls require a Teleonomy account.

A question or a problem: open an [issue](https://github.com/teleonomy/teleonomy-examples/issues). Licensed under [Apache-2.0](LICENSE).

## Build the SDK for these examples

Use Node.js 22.18 or newer. From the repository root, build the same SDK revision that CI tests.

```sh
git clone https://github.com/teleonomy/typescript.git ../teleonomy-typescript
(
  cd ../teleonomy-typescript
  git checkout --detach 5148b8c751901c2621673080d6ffbd148372db23
  npm ci --ignore-scripts
  npm pack
)
for app in machine-per-user agent-prompts; do
  (
    cd "$app"
    npm install --no-save --ignore-scripts ../../teleonomy-typescript/teleonomy-sdk-0.1.0.tgz
    npm test
  )
done
```

The tests run locally with dummy credentials. For live use, set the token and project for the intended API origin together. Omitting `TELEONOMY_API_URL` selects production. A token never selects a deployment.
