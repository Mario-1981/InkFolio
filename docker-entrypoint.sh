#!/bin/sh
set -eu

# Validate and apply timezone (TZ)
if [ -n "${TZ:-}" ]; then
  case "$TZ" in
    *..*|/*)
      echo "WARN: Ignoriere ungültige TZ-Angabe: $TZ" >&2
      ;;
    *)
      if [ -f "/usr/share/zoneinfo/$TZ" ]; then
        export TZ
        if [ "$(id -u)" = "0" ]; then
          ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime
          printf '%s\n' "$TZ" > /etc/timezone
        fi
      else
        echo "WARN: Zeitzone '$TZ' wurde unter /usr/share/zoneinfo nicht gefunden – nutze Standard." >&2
      fi
      ;;
  esac
fi

# If container was already started as non-root (e.g. docker run --user ...), execute directly
if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

# Validate numeric PUID / PGID (defaults: 1000:1000)
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

case "$PUID" in
  ''|*[!0-9]*)
    echo "ERROR: PUID muss eine positive ganze Zahl sein (erhalten: '$PUID')." >&2
    exit 1
    ;;
esac

case "$PGID" in
  ''|*[!0-9]*)
    echo "ERROR: PGID muss eine positive ganze Zahl sein (erhalten: '$PGID')." >&2
    exit 1
    ;;
esac

# Synchronize the 'node' user/group with requested PUID/PGID (-o allows existing IDs like Unraid/Synology GID 100)
CURRENT_GID="$(id -g node 2>/dev/null || echo 1000)"
CURRENT_UID="$(id -u node 2>/dev/null || echo 1000)"

if [ "$PGID" != "$CURRENT_GID" ]; then
  groupmod -o -g "$PGID" node
fi

if [ "$PUID" != "$CURRENT_UID" ] || [ "$PGID" != "$CURRENT_GID" ]; then
  usermod -o -u "$PUID" -g "$PGID" node
fi

# Ensure persistent data directory exists and is owned by PUID:PGID
mkdir -p /app/data
chown "${PUID}:${PGID}" /app
chown -R "${PUID}:${PGID}" /app/data

# Drop privileges and replace shell process so tini forwards signals directly to Node.js
exec su-exec "${PUID}:${PGID}" "$@"
