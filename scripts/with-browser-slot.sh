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
HEARTBEAT_S="${JB_HEARTBEAT_S:-30}"

SLOT_DIRS_RAW="${JB_SLOT_DIRS:-/tmp/svolta-browser.lock /tmp/svolta-browser.lock.2}"
# JB_SLOT_DIRS is whitespace- or colon-separated; default is the two paths above.
IFS=' :' read -r -a SLOTS <<< "$SLOT_DIRS_RAW"

MY_SLOT=""
HEARTBEAT_PID=""
COMMAND_PID=""
SLEEP_PID=""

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
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  local err=""
  if err=$(kill -0 "$pid" 2>&1); then
    return 0
  fi
  # kill -0 fails for a live process owned by another user (EPERM): alive.
  case "$err" in
    *permitted*|*EPERM*) return 0 ;;
    *) return 1 ;;
  esac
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

# Age of a file or folder in whole seconds (portable stat: GNU then BSD).
path_age_s() {
  local path="$1"
  local mtime=""
  mtime=$(stat -c %Y "$path" 2>/dev/null || stat -f %m "$path" 2>/dev/null) || {
    echo -1
    return
  }
  case "$mtime" in
    ''|*[!0-9]*)
      echo -1
      return
      ;;
  esac
  local now
  now=$(date +%s)
  echo $((now - mtime))
}

# A slot folder with no pid file may belong to a taker that has just made it
# and has not written its pid yet: give it 60 s before treating it as dead.
slot_is_fresh() {
  local slot="$1"
  local age
  age=$(path_age_s "$slot")
  [ "$age" -ge 0 ] && [ "$age" -lt 60 ]
}

slot_is_held() {
  local slot="$1"
  [ -d "$slot" ] || return 1
  local owner
  owner=$(owner_of "$slot")
  if [ -z "$owner" ]; then
    slot_is_fresh "$slot"
    return $?
  fi
  pid_alive "$owner"
}

# A takeover guard is stale when its holder is dead or it is older than 2 min.
guard_is_stale() {
  local guard="$1"
  [ -d "$guard" ] || return 1
  local holder
  holder=$(owner_of "$guard")
  if [ -n "$holder" ] && [[ "$holder" =~ ^[0-9]+$ ]] && ! pid_alive "$holder"; then
    return 0
  fi
  local age
  age=$(path_age_s "$guard")
  [ "$age" -gt 120 ]
}

# Try to take one specific slot. Returns 0 and sets MY_SLOT on success.
try_take_slot() {
  local slot="$1"
  if mkdir "$slot" 2>/dev/null; then
    printf '%s\n' "$$" > "$slot/pid"
    MY_SLOT="$slot"
    return 0
  fi

  if slot_is_held "$slot"; then
    return 1
  fi

  # The existing folder has no living owner: take it over under a second
  # mkdir-based guard so two takers can never both claim the same dead slot.
  local guard="${slot}.takeover"
  if ! mkdir "$guard" 2>/dev/null; then
    if guard_is_stale "$guard"; then
      rm -rf "$guard" 2>/dev/null || true
      if ! mkdir "$guard" 2>/dev/null; then
        return 1
      fi
    else
      return 1
    fi
  fi
  printf '%s\n' "$$" > "$guard/pid" 2>/dev/null || true
  if slot_is_held "$slot" || [ ! -d "$slot" ]; then
    rm -rf "$guard" 2>/dev/null || true
    return 1
  fi
  if ! printf '%s\n' "$$" > "$slot/pid" 2>/dev/null; then
    rm -rf "$guard" 2>/dev/null || true
    return 1
  fi
  MY_SLOT="$slot"
  rm -rf "$guard" 2>/dev/null || true
  return 0
}

cleanup() {
  trap - EXIT INT TERM
  # Stop only processes this wrapper started, by captured PID; never by name.
  if [ -n "${COMMAND_PID:-}" ]; then
    kill -TERM "$COMMAND_PID" 2>/dev/null || true
    wait "$COMMAND_PID" 2>/dev/null || true
    COMMAND_PID=""
  fi
  if [ -n "${SLEEP_PID:-}" ]; then
    kill -TERM "$SLEEP_PID" 2>/dev/null || true
    wait "$SLEEP_PID" 2>/dev/null || true
    SLEEP_PID=""
  fi
  if [ -n "${HEARTBEAT_PID:-}" ]; then
    # The heartbeat stops the sleep child it started when it gets this TERM.
    kill -TERM "$HEARTBEAT_PID" 2>/dev/null || true
    wait "$HEARTBEAT_PID" 2>/dev/null || true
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

wait_sleep() {
  sleep "$1" &
  SLEEP_PID=$!
  wait "$SLEEP_PID" 2>/dev/null || true
  SLEEP_PID=""
}

while true; do
  load=$(read_load)
  if load_too_high "$load"; then
    log "5-min load average ${load} >= 8; waiting ${LOAD_POLL_S}s"
    wait_sleep "$LOAD_POLL_S"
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
  wait_sleep "$SLOT_POLL_S"
done

log "slot taken: $MY_SLOT (pid $$)"
# Heartbeat the slot folder while the run lasts. Detach its stdio so an
# in-flight sleep can never keep a caller's pipes open after this script exits.
# The heartbeat remembers the sleep PID it started and stops only that child
# when its own captured PID receives TERM/INT.
(
  SLEEP_PID=""
  trap 'if [ -n "${SLEEP_PID:-}" ]; then kill -TERM "$SLEEP_PID" 2>/dev/null || true; fi; exit 0' TERM INT
  while true; do
    sleep "$HEARTBEAT_S" &
    SLEEP_PID=$!
    wait "$SLEEP_PID" 2>/dev/null || true
    SLEEP_PID=""
    if [ -d "$MY_SLOT" ]; then
      touch "$MY_SLOT" 2>/dev/null || exit 0
    else
      exit 0
    fi
  done
) </dev/null >/dev/null 2>&1 &
HEARTBEAT_PID=$!

nice -n 10 "$@" &
COMMAND_PID=$!
wait "$COMMAND_PID"
status=$?
COMMAND_PID=""
exit "$status"
