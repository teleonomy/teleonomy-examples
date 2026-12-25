# One machine per user

This TypeScript application creates a machine in your project for a user ID. It records the returned machine name locally so a repeat run can read it by ID. The user ID is an application key. Machine access and authentication remain your responsibility.

Use Node.js 22.18 or newer. From this directory install the release candidate with `npm install --no-save /path/to/teleonomy-sdk-0.1.0.tgz`. Set `TELEONOMY_PROJECT` and a project-scoped `TELEONOMY_TOKEN` in your environment. The default origin is production. Use only a trusted API origin with a matching token.

```sh
npm start -- preview alice
npm start -- apply alice
npm start -- apply alice
npm start -- inspect alice
npm start -- remove alice
```

Preview is local. Apply authorizes creation of a billable Ubuntu machine with two CPUs, 8 GiB of memory and a new boot volume. The first run prints the machine name and current state. A creating machine may take time to boot. Repeat apply to check its state. Remove requests soft deletion of the recorded machine and its automatically created boot volume. The project's retention policy applies.

Keep the private `.teleonomy/` directory in this checkout. Never copy state from untrusted sources. If the server response is lost, a pending record blocks another create. Run `npm start -- inspect alice` to print the state file path, pending status and matching machines. Inspect only reads the project. Verify unconfirmed matches against the original request in the dashboard. Clear the pending file only after confirming the request failed or cleaning up the created machine. A matching display name alone never authorizes adoption or removal.

Run `npm test` for offline lifecycle tests. The application manages one user's machine per invocation. For a multi-host deployment use a shared, transactional ownership store.

See [Build the SDK](../README.md#build-the-sdk-for-these-examples) for the exact package revision and install commands.
