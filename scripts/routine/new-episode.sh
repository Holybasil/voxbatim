#!/bin/zsh
[ -n "${ZSH_VERSION:-}" ] || exec /bin/zsh "$0" "$@"
set -u
REPO="${0:A:h:h:h}"
cd "$REPO" || exit 1
REMOTE=(--remote-control)
STAMP=$(date +%F-%H%M)
DAY=${STAMP[1,10]}
SID=$(uuidgen | tr '[:upper:]' '[:lower:]')

if [[ "${1:-}" == "--probe" ]]; then
  SESSION="voxbatim-new-episode-probe"
  TMUX_RUN=(tmux -L "$SESSION" -f /dev/null)
  NAME="new-episode-probe $DAY"
  NIGHT="routine/probes"
  OUT="$NIGHT/$(date +%F-%H%M%S).txt"
  PROMPT="This is a connection test of the nightly launcher. Do only these seven steps:
1. Read the first line of .claude/routine/local-task-prompt.md and the first 3 lines of public/podcast-folder/index.json.
2. With Bash, run echo \"VOXBATIM_NIGHT_DIR=\$VOXBATIM_NIGHT_DIR\".
3. With Bash, run sleep 120 in the background (run_in_background), then stop it with TaskStop.
4. Send with PushNotification: Nightly launcher test: it can read and write the repository.
5. Load mcp__plugin_todoist_todoist__user-info with ToolSearch and call it. Todoist is optional.
6. With Write, put these in $OUT, verbatim: what you read from each file (or the error), the output of step 2, what TaskStop returned, what PushNotification returned, and the timezone from step 5 (or the error, which means Todoist is not connected).
7. Run ${TMUX_RUN[*]} kill-session -t $SESSION"
else
  SESSION="voxbatim-new-episode-$STAMP"
  TMUX_RUN=(tmux -L "$SESSION" -f /dev/null)
  NAME="new-episode $STAMP"
  NIGHT="routine/new-episode/$STAMP"
  CHOSEN=""
  WHERE="with Remote Control on, and I will answer from my phone"
  if [[ -n "${1:-}" ]]; then
    [[ "$1" == https://podcasts.apple.com/*\?i=* ]] || { echo "not an Apple Podcasts episode link (needs ?i=): $1" >&2; exit 1; }
    CHOSEN="
Tonight's episode is already chosen: $1 . Skip section 1 and pick no candidates; treat it as my choice and start from section 2."
    REMOTE=(--name)
    WHERE="on this Mac, and I will answer there"
  fi
  PROMPT="Read .claude/routine/local-task-prompt.md in full, then follow it exactly. If it cannot be read, tell me so with PushNotification and finish.$CHOSEN
Tonight's folder is $NIGHT/, which is what the prompt means by tonight's folder.
You run in the tmux session $SESSION $WHERE.
When the whole flow is done and nothing is waiting on me (including when I want no episode tonight), run ${TMUX_RUN[*]} kill-session -t $SESSION last. Do not run it while something is waiting on me."
fi

CLAUDE_BIN=$(command -v claude) || { echo "claude is not on PATH" >&2; exit 1; }
command -v tmux >/dev/null || { echo "tmux is not on PATH" >&2; exit 1; }

if [[ "${1:-}" != "--probe" ]]; then
  PRIOR=$(node scripts/routine/prior-night.ts --today "$DAY")
  PRIOR_EXIT=$?
  if (( PRIOR_EXIT == 3 )) && [[ -n "${1:-}" ]]; then
    print -u2 -- "$PRIOR"
    exit 1
  elif (( PRIOR_EXIT == 3 )); then
    SESSION="voxbatim-new-episode-notify-$DAY"
    TMUX_RUN=(tmux -L "$SESSION" -f /dev/null)
    NAME="new-episode-notify $DAY"
    NIGHT=""
    PROMPT="Do only these two steps, nothing else:
1. Send this sentence with PushNotification, verbatim: $PRIOR
2. Run ${TMUX_RUN[*]} kill-session -t $SESSION"
  elif (( PRIOR_EXIT != 0 )); then
    print -u2 -- "prior-night.ts failed (exit $PRIOR_EXIT); the night goes on"
  elif [[ -n "$PRIOR" && -n "${1:-}" ]]; then
    print -- "$PRIOR"
  elif [[ -n "$PRIOR" ]]; then
    PROMPT="$PROMPT
When you send the \"Three candidates are ready\" notification, add this sentence after it: $PRIOR"
  fi
fi
if $TMUX_RUN has-session -t "=$SESSION" 2>/dev/null; then
  echo "$SESSION is already running; attach with: ${TMUX_RUN[*]} attach -t $SESSION" >&2
  exit 1
fi

[[ -n "$NIGHT" ]] && mkdir -p "$NIGHT"
if [[ "${1:-}" != "--probe" && -n "$NIGHT" ]]; then
  node scripts/routine/prune-routine.ts || print -u2 -- "routine/ cleanup failed; the night goes on"
  print -r -- "$SID" > "$NIGHT/session.txt"
  print -r -- "→ $NIGHT/" > routine/latest.md
fi

$TMUX_RUN start-server \; set-option -g remain-on-exit on \; new-session -d -s "$SESSION" -c "$REPO" \
  env CLAUDE_CODE_DISABLE_NOTIFICATION_PRESENCE_CHECK=1 VOXBATIM_NIGHT_DIR="$NIGHT" \
  "$CLAUDE_BIN" "${REMOTE[@]}" "$NAME" \
  --session-id "$SID" \
  --model opus \
  --effort high \
  --permission-mode acceptEdits \
  --allowedTools "Bash,Skill,PushNotification,AskUserQuestion,ToolSearch,TaskStop,WebSearch,WebFetch,mcp__plugin_todoist_todoist__add-tasks,mcp__plugin_todoist_todoist__add-reminders,mcp__plugin_todoist_todoist__user-info,mcp__plugin_todoist_todoist__find-projects,SendUserFile" \
  --tools "Bash,Read,Write,Edit,Skill,AskUserQuestion,PushNotification,ToolSearch,WebSearch,WebFetch,SendUserFile,TaskStop" \
  --strict-mcp-config \
  --mcp-config '{"mcpServers":{"plugin:todoist:todoist":{"type":"http","url":"https://ai.todoist.net/mcp"}}}' \
  --settings '{"enabledPlugins":{"todoist@doist":false}}' \
  -- "$PROMPT" || exit 1
sleep 10
if [[ -z "$NIGHT" ]] && ! $TMUX_RUN has-session 2>/dev/null; then
  echo "$SESSION sent its one notification and closed itself: $PRIOR"
  exit 0
fi
if [[ "$($TMUX_RUN display-message -p -t "=$SESSION:" '#{pane_dead}' 2>/dev/null)" != 0 ]]; then
  echo "$SESSION: claude exited at startup; its last screen:" >&2
  $TMUX_RUN capture-pane -p -S - -t "=$SESSION:" 2>/dev/null | sed '/^[[:space:]]*$/d' | tail -20 >&2
  $TMUX_RUN kill-server 2>/dev/null
  exit 1
fi
if $TMUX_RUN capture-pane -p -t "=$SESSION:" 2>/dev/null | grep -q "trust this folder"; then
  echo "$SESSION: claude is waiting at the question whether you trust this folder, so nothing ran. Run claude in $REPO once, choose \"Yes, I trust this folder\", quit it, then run this again." >&2
  $TMUX_RUN kill-server 2>/dev/null
  exit 1
fi
$TMUX_RUN set-option -g remain-on-exit off
echo "started $SESSION ($NAME), session $SID, folder $NIGHT; attach with: ${TMUX_RUN[*]} attach -t $SESSION"
