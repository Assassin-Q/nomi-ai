#!/bin/sh
set -eu

cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo 'Run sudo sh install.sh' >&2; exit 1; }
[ "$(uname -s)" = Linux ] || { echo 'Linux required' >&2; exit 1; }
version=$(systemctl --version | awk 'NR == 1 {print $2}')
[ "$version" -ge 250 ] || { echo 'systemd 250+ required' >&2; exit 1; }
./mobilecp-relay -h >/dev/null
secret=/etc/mobilecp-relay/access-secret
install -d -m 0700 /etc/mobilecp-relay
if [ ! -e "$secret" ]; then
  (umask 077; set -C; openssl rand -hex 32 > "$secret")
fi
[ -s "$secret" ] || { echo "Empty secret at $secret" >&2; exit 1; }
install -m 0755 mobilecp-relay /usr/local/bin/mobilecp-relay
install -m 0755 relayctl.sh /usr/local/bin/mobilecp-relayctl
install -m 0644 mobilecp-relay.service /etc/systemd/system/mobilecp-relay.service
systemctl daemon-reload
systemctl enable mobilecp-relay
systemctl restart mobilecp-relay
/usr/local/bin/mobilecp-relayctl check
echo "Access secret file: $secret"
