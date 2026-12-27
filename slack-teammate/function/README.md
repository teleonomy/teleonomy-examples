# Slack Teammate on Functions

Install a new Slack app with a signed HTTP endpoint. A mention starts a Session. Replies in the same thread continue that Session without a second mention. Other threads stay separate. After setup you can close your computer.

## Before setup

- Use Node.js 22.18 or newer on macOS or Linux with a browser.
- Choose a trusted Teleonomy deployment with Functions, Skills, Agent Config and webhook alarms enabled. Set `TELEONOMY_API_ORIGIN` to its HTTPS API origin. The SDK default is https://api.teleonomy.com. Alpha operations can be unavailable on this host.
- Use a dedicated running Machine with a managed Identity and working Codex login. Start with an empty configuration and only the automatic Teleonomy API rule. The installer checks existing Functions, access and conflicting skills. It uses the same Identity for the Function and Sessions. Slack access also applies to work on that Machine. Running the Machine, Functions and model can incur charges.
- Use an operator who can administer those project resources and install Slack apps. Have a Slack App Configuration access token for the target workspace ready. Enter it only at the hidden prompt.

## Install

From the repository root, replace the three example IDs with your project ID, dedicated Identity ID and Slack workspace ID.

```sh
cd slack-teammate
npm ci --ignore-scripts
cd function
npm run plan -- prj_example prn_example T123
npm run setup -- prj_example prn_example T123
```

Plan is offline. Setup opens Teleonomy sign-in and Slack consent in your browser. Review the app, selected workspace and scopes. It creates the app, encrypts its signing and OAuth material for Broker, deploys a Function, sets the returned webhook URL, pins the minutes and standup skills, sets instructions and adds the Bot rules. Keep the local checkpoint. Wait for **Installed** before inviting the bot.

The app subscribes to app mentions and public and private channel messages. It requests app_mentions:read, channels:history, groups:history, chat:write and reactions:write. Every member of a joined channel can send work to the Machine. Slack can deliver unrelated traffic to the webhook. The adapter drops unrelated messages before storing work or calling Sessions. A first mention inside a thread can include earlier messages from that thread if Slack permits the history request. File references include names and IDs. Direct messages are excluded.

## Check delivery

Invite the app to a private test channel. Mention it with a simple calculation. In its thread, ask for one more without mentioning it. Check for one response per input and two Turns in one Session. An unrelated parent and unmentioned reply should create no Turn. Run `npm test` for simulated setup and delivery without external calls.

## Recovery

Cancelling before token entry leaves no checkpoint. Re-run the same command after interrupted OAuth consent. Setup validates recorded resources before resuming. If the checkpoint shows pending access, rerun the same command to verify the existing installation. This check only reads remote resources and marks the local installation complete when all expected rules match. Missing or changed rules stop verification without repeating the update. An incomplete create, changed source, unknown checkpoint or completed install stops automatic replay. Keep the checkpoint and inspect the recorded resources before taking action. A lost Slack response can mean a post succeeded. Check the thread and Runs before reconciling the blocked conversation.

For removal, stop event delivery for the created app, reconcile outstanding work, delete its Function, then remove only its two Bot rules and new credentials. Preserve the Teleonomy API rule. Restore the original Identity configuration and remove only unreferenced skills created for this installation. Uninstall the created Slack app. Check for intervening changes first.

See [design and limits](../DESIGN.md). Each Function has bounded state. This example admits up to 48 pending jobs and rejects new work above 56,000 bytes. Session mappings consume capacity over time. It requires complete Codex output with an explicit final answer.
