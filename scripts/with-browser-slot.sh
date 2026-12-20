#!/usr/bin/env bash
# Shared Mac browser-test wrapper (D10 O1).
# Usage: scripts/with-browser-slot.sh <command...>
#
# Waits for the 5-minute load average to drop below 8, takes one of the two
# shared browser slots atomically, heartbeats it every 30 s, runs the command
# at low priority (nice -n 10), and always releases its own slot on exit.
set -u

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <command...>" >&2
  exit 2
fi

DEFAULT_LOAD_MAC="sysctl -n vm.loadavg"
DEFAULT_LOAD_LINUX="cat /proc/loadavg"
SLOT_POLL_S="${JB_SLOT_POLL_S:-30}"
LOAD_POLL_S="${JB_LOAD_POLL_S:-60}"

SLOT_DIRS_RAW="${JB_SLOT_DIRS:-/tmp/svolta-browser.lock /tmp/svolta-browser.lock.2}"
# JB_SLOT_DIRS is whitespace- or colon-separated; default is the two paths above.
IFS=' :' read -r -a SLOTS <<< "$SLOT_DIRS_RAW"

MY_SLOT=""
HEARTBEAT_PID=""

log() {
  printf '[with-browser-slot] %s\n' "$*"
}

read_load() {
  local raw=""
  if [ -n "${JB_LOADAVG_CMD:-}" ]; then
    raw=$(eval "$JB_LOADAVG_CMD" 2>/dev/null || true)
  elif [ -r /proc/loadavg ]; then
    raw=$(eval "$DEFAULT_LOAD_LINUX" 2>/dev/null || true)
  else
    raw=$(eval "$DEFAULT_LOAD_MAC" 2>/dev/null || true)
  fi
  local parsed
  parsed=$(printf '%s\n' "$raw" | awk '
    {
      n = 0
      for (i = 1; i <= NF; i++) {
        if ($i ~ /^[0-9]+(\.[0-9]+)?$/) {
          n++
          v[n] = $i
        }
      }
      if (n >= 2) print v[2]
      else if (n == 1) print v[1]
    }')
  if [ -z "$parsed" ]; then
    echo "0"
  else
    echo "$parsed"
  fi
}

load_too_high() {
  local load="$1"
  awk -v value="$load" 'BEGIN { exit !((value + 0) >= 8) }'
}

pid_alive() {
  local pid="$1"
  [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null
}

owner_of() {
  local slot="$1"
  local owner=""
  if [ -f "$slot/pid" ]; then
    owner=$(cat "$slot/pid" 2>/dev/null || true)
    owner="${owner//[[:space:]]/}"
  fi
  printf '%s' "$owner"
}

# Try to take one specific slot. Returns 0 and sets MY_SLOT on success.
try_take_slot() {
  local slot="$1"
  if mkdir "$slot" 2>/dev/null; then
    printf '%s\n' "$$" > "$slot/pid"
    MY_SLOT="$slot"
    return 0
  fi

  local owner
  owner=$(owner_of "$slot")
  if pid_alive "$owner"; then
    return 1
  fi

  # The existing folder has no living owner: take it over under a second
  # mkdir-based guard so two takers can never both claim the same dead slot.
  local guard="${slot}.takeover"
  if ! mkdir "$guard" 2>/dev/null; then
    return 1
  fi
  local recheck
  recheck=$(owner_of "$slot")
  if pid_alive "$recheck" || [ ! -d "$slot" ]; then
    rmdir "$guard" 2>/dev/null || true
    return 1
  fi
  if ! printf '%s\n' "$$" > "$slot/pid" 2>/dev/null; then
    rmdir "$guard" 2>/dev/null || true
    return 1
  fi
  MY_SLOT="$slot"
  rmdir "$guard" 2>/dev/null || true
  return 0
}

cleanup() {
  trap - EXIT INT TERM
  if [ -n "${HEARTBEAT_PID:-}" ]; then
    # Stop the heartbeat loop and its current sleep child; never wait for a
    # 30 s sleep that the signal may not have interrupted yet.
    pkill -TERM -P "$HEARTBEAT_PID" 2>/dev/null || true
    kill "$HEARTBEAT_PID" 2>/dev/null || true
    HEARTBEAT_PID=""
  fi
  if [ -n "${MY_SLOT:-}" ] && [ -d "$MY_SLOT" ]; then
    local owner
    owner=$(owner_of "$MY_SLOT")
    if [ "$owner" = "$$" ]; then
      rm -rf "$MY_SLOT"
      log "slot released: $MY_SLOT"
    fi
  fi
}

trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

while true; do
  load=$(read_load)
  if load_too_high "$load"; then
    log "5-min load average ${load} >= 8; waiting ${LOAD_POLL_S}s"
    sleep "$LOAD_POLL_S"
    continue
  fi

  acquired=0
  if [ "${#SLOTS[@]}" -gt 0 ]; then
    for slot in "${SLOTS[@]}"; do
      if try_take_slot "$slot"; then
        acquired=1
        break
      fi
    done
  fi
  if [ "$acquired" -eq 1 ]; then
    break
  fi
  log "browser slots busy; waiting ${SLOT_POLL_S}s"
  sleep "$SLOT_POLL_S"
done

log "slot taken: $MY_SLOT (pid $$)"
# Heartbeat the slot folder while the run lasts. Detach its stdio so an
# in-flight sleep can never keep a caller's pipes open after this script exits.
(
  while true; do
    sleep 30
    if [ -d "$MY_SLOT" ]; then
      touch "$MY_SLOT" 2>/dev/null || exit 0
    else
      exit 0
    fi
  done
) </dev/null >/dev/null 2>&1 &
HEARTBEAT_PID=$!

nice -n 10 "$@"
status=$?
exit "$status"
