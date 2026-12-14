#!/bin/sh
set -eu

case ${1:-} in
  start|stop|restart|status) exec systemctl "$1" mobilecp-relay ;;
  logs) exec journalctl -u mobilecp-relay -n 50 --no-pager ;;
  check)
    url=${2:-http://127.0.0.1:47910}
    body=$(curl -fsS --max-time 8 --retry 3 --retry-connrefused "${url%/}/healthz")
    [ "$body" = ok ] || { echo 'Unexpected health response' >&2; exit 1; }
    echo ok ;;
  *) echo 'Usage: mobilecp-relayctl start|stop|restart|status|logs|check [https://relay.example.com]' >&2; exit 2 ;;
esac
