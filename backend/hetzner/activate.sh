#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
exec 9>/run/lock/cloud-calendars-api.lock
flock -n 9
conf=/etc/nginx/conf.d/cloud-calendars-api.conf
old=$(sed -nE 's/.*proxy_pass http:\/\/127.0.0.1:(947[12]);/\1/p' "$conf")
case "$old" in 9471) port=9472;; 9472) port=9471;; *) exit 1;; esac
previous=$(docker ps --filter "publish=$old" --format '{{.Names}}' | grep '^cloud-calendars-api-')
[[ "$previous" =~ ^cloud-calendars-api-[0-9a-z-]+$ ]]
cp -p "$conf" nginx.previous
release=${1:?release required}
sh start.sh "$release" "$port" enabled
rollback() {
  cp -p nginx.previous "$conf"
  nginx -t && systemctl reload nginx
  docker update --restart=no "cloud-calendars-api-$release"
  docker stop "cloud-calendars-api-$release"
}
trap rollback ERR
curl --retry 8 --retry-all-errors --retry-delay 2 --max-time 10 -fsS "http://127.0.0.1:$port/public-bookings" >/dev/null
curl -fsS "http://127.0.0.1:$port/auth/providers" >/dev/null
sed -i "s/127.0.0.1:$old;/127.0.0.1:$port;/" "$conf"
nginx -t
systemctl reload nginx
sleep 2
curl --resolve api.cloud-calendars.com:443:127.0.0.1 -fsS https://api.cloud-calendars.com/public-bookings >/dev/null
trap - ERR
docker update --restart=no "$previous"
docker stop -t 45 "$previous"
