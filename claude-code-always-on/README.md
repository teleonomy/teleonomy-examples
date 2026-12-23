# Claude Code on a machine that stays on

Give Claude Code a task, close your computer, and read the result later. The agent works on a Teleonomy machine, which does not pause by itself when it is idle.

## Set up

Install the CLI and sign in:

```sh
curl -fsSL https://teleonomy.com/install | sh
```

Create a machine, unless the install command already made one, and open it:

```sh
teleonomy create dev
teleonomy ssh dev
```

Claude Code is already there. Sign in to it once with your own account, tell git whose name goes on the commits, then leave with `exit`:

```sh
claude auth login
git config --global user.name "Your Name"
git config --global user.email you@example.com
exit
```

## Give it a task

On your computer:

```sh
git clone https://github.com/teleonomy/teleonomy-examples
cd teleonomy-examples/claude-code-always-on
./start.sh dev https://github.com/octocat/Hello-World "Write a short CONTRIBUTING.md and commit it"
```

[`start.sh`](start.sh) clones the repository on the machine and starts Claude Code in `tmux`, which keeps it running after you disconnect. You can close your computer.

## See what it did

The agent is still working while this lists a session named `agent`:

```sh
teleonomy ssh dev -- tmux ls
```

When it is done and nothing else runs in `tmux`, this says `no server running`.

Then read its answer and its commits:

```sh
teleonomy ssh dev -- cat agent.log
teleonomy ssh dev -- git -C Hello-World log --stat
```

To go on from there, open the machine and continue the same conversation:

```sh
teleonomy ssh dev
cd Hello-World
claude --continue
```

## What the agent may do

`start.sh` runs Claude Code with `--dangerously-skip-permissions`, so it does not stop to ask. It can change anything on the machine and use whatever you signed in to there. Use a machine that holds nothing else, and repositories you trust.

To limit where it can send data, allow only the hosts it needs. This applies to every machine of the project:

```sh
teleonomy egress set api.anthropic.com claude.ai platform.claude.com github.com
```

To allow every host again, run `teleonomy egress set '*'`.

Unless you connected GitHub to the project or signed in to it on the machine, a private repository cannot be cloned and the agent cannot push.

## Clean up

```sh
teleonomy suspend dev    # keeps memory and files
teleonomy delete dev     # kept for 7 days
```
