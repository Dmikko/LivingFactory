#!/bin/sh
set -eu
case "$(pwd -P)" in
  /srv/living-factory/repo/.cache/worktrees/*) access=rw; seconds=1800 ;;
  /srv/living-factory/receipts/living-factory-plan-*) access=ro; seconds=120 ;;
  *) echo 'Unexpected runner workspace' >&2; exit 1 ;;
esac
# The trusted supervisor owns Docker. The agent receives only its workspace.
workspace="$(pwd -P)"
name="lf-agent-$(cat /proc/sys/kernel/random/uuid)"
# Keep the worktree's trusted Git pointer immutable during agent execution.
if [ "$access" = rw ]; then
  git_pointer="$workspace/.git"
  [ -f "$git_pointer" ] && [ ! -L "$git_pointer" ] || exit 1
fi
cleanup(){ docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'exit 143' TERM INT HUP
# Positional arguments after the image are passed directly to Codex.
start_agent(){
docker run --name "$name" --rm -i --init --user 1000:1000 --read-only \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 192 \
  --memory 1200m --cpus 1 --network lf_model --tmpfs /tmp:rw,size=96m \
  --tmpfs /home/node/.codex:rw,uid=1000,gid=1000,size=96m \
  -v "$workspace:$workspace:$access" \
  ${git_pointer:+--mount} ${git_pointer:+type=bind,src=$git_pointer,dst=$git_pointer,readonly} -w "$workspace" \
  -e LF_MODEL_TRANSPORT=local-only -e CODEX_HOME=/home/node/.codex \
  --entrypoint /usr/bin/timeout living-factory-agent:5.5 -k 5 "$seconds" /bin/sh /opt/factory/ops/cloud/agent-entrypoint.sh "$@"
}
exec 3<&0
start_agent "$@" <&3 &
pid=$!
wait "$pid"
