# Code review and meeting notes

Run one of two prompts with an existing managed identity. The program prepends the instructions to the supplied text and queues one new session through the public SDK. It leaves the agent's saved configuration unchanged.

Use Node.js 22.18 or newer. From this folder, install the release candidate with `npm install --no-save /path/to/teleonomy-sdk-0.1.0.tgz`. Choose a project with an active managed identity, a machine and a signed-in coding agent. Set `TELEONOMY_PROJECT`, `TELEONOMY_IDENTITY` and a project-scoped `TELEONOMY_TOKEN` in your environment. Set `TELEONOMY_HARNESS=claude` for Claude Code. The default is Codex.

```sh
npm start -- preview reviewer changes.diff
npm start -- send reviewer changes.diff
npm start -- preview minutes transcript.txt
npm start -- send minutes transcript.txt
```

Preview reads the file locally and prints the destination, instructions and total message size. Inspect your input before sending. Use only trusted material and an identity with appropriate permissions. Sending shares the file contents with the coding agent and can wake a machine and incur usage charges.

Open the printed session in the dashboard to read the answer. A queued message is awaiting execution. For an uncertain submission, repeat the same send command with its original request UUID appended and the same file contents. A fresh UUID starts a separate submission. No persistent infrastructure is provisioned. The session follows the project's usual retention rules.

Run `npm test` for an offline test with a local HTTP server.

### Read a response

Run the printed `npm start -- result TURN_NAME` command with the same project and identity. It reads the turn once and prints JSON with the status, any output and the truncation flag when present. Repeat the read while the agent is working. Keep the output private. The command does not send another message.

See [Build the SDK](../README.md#build-the-sdk-for-these-examples) for the exact package revision and install commands.
