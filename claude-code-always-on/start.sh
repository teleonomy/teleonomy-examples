#!/usr/bin/env bash
# Gives Claude Code a task on a Teleonomy machine and leaves it working there.
# usage: ./start.sh MACHINE REPO_URL "TASK"
set -euo pipefail

if [ $# -ne 3 ]; then
  echo "usage: $0 MACHINE REPO_URL \"TASK\"" >&2
  exit 2
fi

{
  # %q quotes each value for the bash that reads this on the machine.
  printf 'repo=%q\ntask=%q\n' "$2" "$3"
  cat <<'REMOTE'
set -euo pipefail
dir=$HOME/$(basename "$repo" .git)

if ! claude auth status </dev/null >/dev/null 2>&1; then
  echo "Claude Code is not signed in on this machine. Open it with teleonomy ssh, run claude once, then try again." >&2
  exit 1
fi
if tmux has-session -t =agent 2>/dev/null; then
  echo "An agent is already working on this machine." >&2
  exit 1
fi

[ -d "$dir" ] || git clone "$repo" "$dir"
# Another repository of the same name may be there already.
if [ "$(git -C "$dir" remote get-url origin 2>/dev/null)" != "$repo" ]; then
  echo "$dir is already there and is not a clone of $repo." >&2
  exit 1
fi
printf '%s\n' "$task" >~/agent-task.txt
# tmux keeps the agent running after this connection closes.
# The machine is the sandbox, so Claude Code does not stop to ask.
tmux new-session -d -s agent -c "$dir" \
  'claude -p --dangerously-skip-permissions <~/agent-task.txt >~/agent.log 2>&1'
echo "Started in $dir. You can close your computer."
REMOTE
} | teleonomy ssh "$1" -- bash
