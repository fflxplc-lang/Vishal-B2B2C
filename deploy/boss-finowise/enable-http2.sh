#!/usr/bin/env bash
# Serves boss.finowise.com over HTTP/2. Run once, as root, on the VPS:
#   bash /home/finowise-b2c/app/deploy/boss-finowise/enable-http2.sh
#
# Why (11-12-2026): over HTTP/1.1 a browser opens at most six connections to
# one site, shared by all of that site's tabs. Saves and reads queued behind
# one another ("Saving..." for minutes). Over HTTP/2 every request of a browser
# shares one connection, with up to 128 running at once, so nothing waits for a
# free connection any more.
#
# What it does: adds HTTP/2 to the HTTPS server block of the finowise-b2c nginx
# site, and nothing else. It keeps a copy of the site file first, checks the
# new configuration with `nginx -t`, and reloads nginx. If the check or the
# reload fails, the copy is put back and nginx carries on as it was. It does
# not touch the app, its data, or any other site. Safe to re-run: it says so
# and stops if HTTP/2 is already on.
set -euo pipefail

DOMAIN="${DOMAIN:-boss.finowise.com}"
SITE="${SITE:-/etc/nginx/sites-available/finowise-b2c}"
BACKUP_DIR="${BACKUP_DIR:-/etc/nginx}"     # outside sites-enabled, so nginx never loads the copy

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[31mSTOPPED: %s\033[0m\n' "$*" >&2; exit 1; }
reload_nginx() { systemctl reload nginx 2>/dev/null || nginx -s reload; }

[ "$(id -u)" = 0 ] || die "run this as root"
command -v nginx >/dev/null || die "nginx is not installed here"
[ -f "$SITE" ] || die "$SITE is not there (run setup.sh first)"

say "nginx site $SITE"
if grep -qE '^[[:space:]]*http2[[:space:]]+on[[:space:]]*;' "$SITE" \
   || grep -qE '^[[:space:]]*listen[[:space:]][^;#]*443[^;#]*[[:space:]]http2([[:space:];]|$)' "$SITE"; then
  echo "HTTP/2 is already on; nothing changed."
  exit 0
fi
grep -qE '^[[:space:]]*listen[[:space:]][^;#]*443[^;#]*ssl' "$SITE" \
  || die "no HTTPS (listen 443 ssl) in $SITE; run setup.sh's HTTPS step first. Nothing changed."

# nginx 1.25.1 and later: "http2 on;" in the server block. Earlier: "http2" on the listen line.
VER=$(nginx -v 2>&1 | sed -n 's|.*nginx/\([0-9.]*\).*|\1|p')
NEW_STYLE=0
[ "$(printf '%s\n1.25.1\n' "$VER" | sort -V | head -1)" = "1.25.1" ] && NEW_STYLE=1
echo "nginx $VER: $([ $NEW_STYLE = 1 ] && echo 'adding "http2 on;"' || echo 'adding http2 to the listen 443 lines')"

STAMP=$(date -u +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_DIR/finowise-b2c.before-http2.$STAMP"
cp -p "$SITE" "$BACKUP"
echo "copy kept: $BACKUP"

TMP=$(mktemp)
if [ $NEW_STYLE = 1 ]; then
  # once per server block, right after its first "listen ... 443 ... ssl" line
  awk '
    /^[[:space:]]*server[[:space:]]*\{/ { done = 0 }
    { print }
    !done && /^[[:space:]]*listen[[:space:]][^;#]*443[^;#]*ssl/ {
      match($0, /^[[:space:]]*/); print substr($0, 1, RLENGTH) "http2 on; # added by enable-http2.sh"; done = 1
    }' "$SITE" > "$TMP"
else
  sed -E '/^[[:space:]]*listen[[:space:]][^;#]*443[^;#]*ssl/ s/([[:space:]]ssl)([[:space:];])/\1 http2\2/' "$SITE" > "$TMP"
fi
cat "$TMP" > "$SITE"      # written in place: the sites-enabled link keeps pointing at it
rm -f "$TMP"
echo "--- what changed:"
diff "$BACKUP" "$SITE" || true

put_back() { cat "$BACKUP" > "$SITE"; nginx -t >/dev/null 2>&1 && reload_nginx || true; die "$1 The site file was put back as it was; nginx carries on as before."; }

say "Checking and reloading nginx"
nginx -t || put_back "nginx did not accept the change."
reload_nginx || put_back "nginx did not reload."
echo "nginx reloaded"

say "Checking https://$DOMAIN"
sleep 1
GOT=$(curl -s -o /dev/null -w '%{http_version}' --http2 --noproxy '*' --max-time 15 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" ${CURL_EXTRA:-} || true)
if [ "$GOT" = "2" ]; then
  echo "HTTP/2 is on: browsers now send every request over one shared connection."
else
  echo "nginx accepted the change, but this check got HTTP version '${GOT:-none}'."
  echo "If the site is up, that can be a firewall or DNS detail of this check; open the site in"
  echo "Chrome, press F12 > Network, and look at the Protocol column (h2 means HTTP/2)."
  echo "To undo:  cat $BACKUP > $SITE && nginx -t && systemctl reload nginx"
fi
