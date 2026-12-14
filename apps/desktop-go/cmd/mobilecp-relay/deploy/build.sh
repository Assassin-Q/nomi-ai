#!/bin/sh
set -eu

case ${1:-} in
  amd64|arm64) arch=$1 ;;
  *) echo 'Usage: sh build.sh amd64|arm64' >&2; exit 2 ;;
esac
out="$PWD/mobilecp-relay-linux-$arch.tar.gz"
cd "$(dirname "$0")"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -o "$stage/mobilecp-relay" ..
cp install.sh relayctl.sh mobilecp-relay.service nginx.conf Caddyfile "$stage/"
COPYFILE_DISABLE=1 tar -czf "$out" -C "$stage" mobilecp-relay install.sh relayctl.sh mobilecp-relay.service nginx.conf Caddyfile
printf '%s\n' "$out"
