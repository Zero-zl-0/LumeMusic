#!/bin/bash
# Invoked from a private staging directory by deploy-ip.ps1 after accepting the LE terms.
set -euo pipefail
trap 'echo "LumeMusic installation stopped at line $LINENO." >&2' ERR
die() { echo "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "Run as root."
. /etc/os-release
[ "$ID:$VERSION_ID" = debian:12 ] || die "This installer targets Debian 12."
[ -d /run/systemd/system ] || die "systemd required."
ip=$1
[[ $ip =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "Invalid IPv4."
dir=$HOME/lumemusic-sync
site=/etc/nginx/conf.d/lumemusic-ip.conf
web=/var/www/lumemusic-acme
cert=lumemusic-ip
live=/etc/letsencrypt/live/$cert
bot=/opt/lumemusic-certbot/bin/certbot
export DEBIAN_FRONTEND=noninteractive
umask 022
if [ -f "$dir/.ip-install" ]; then
    grep -Fxq "$ip" "$dir/.ip-install" || die "IP change requires an account migration."
else
    [ ! -e "$dir" ] || die "Existing deployment directory. Please inspect it first."
    [ ! -e "$site" ] && [ ! -e "$live" ] || die "Existing TLS setup."
    [ ! -e /etc/nginx/nginx.conf ] || die "Existing Nginx detected. Fresh systems only."
    if command -v ss >/dev/null && [ -n "$(ss -Hlt 'sport = :80 or sport = :443 or sport = :8787')" ]; then
        die "Ports 80, 443 and 8787 must be available."
    fi
    install -d -m 700 "$dir"
    printf '%s\n' "$ip" > "$dir/.ip-install"
fi

apt-get update
apt-get install -y ca-certificates curl openssl python3-venv nginx
if ! command -v docker >/dev/null; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
    chmod 0644 /etc/apt/keyrings/docker.asc
    cat > /etc/apt/sources.list.d/lumemusic-docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: bookworm
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
    apt-get update
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
docker compose version
systemctl enable --now docker nginx
python3 -m venv /opt/lumemusic-certbot
/opt/lumemusic-certbot/bin/pip install --upgrade 'certbot>=5.4,<6'
python3 -c 'import ipaddress,sys; assert ipaddress.IPv4Address(sys.argv[1]).is_global' "$ip"

install -m 0644 service.mjs Dockerfile .dockerignore compose.yaml "$dir/"
cd "$dir"
if [ ! -f .env ]; then
    (umask 077; printf 'LUME_DOMAIN=%s\nLUME_INVITE=%s\n' "$ip" "$(openssl rand -hex 20)" > .env.new)
    mv .env.new .env
fi
chmod 0600 .env
grep -Fxq "LUME_DOMAIN=$ip" .env || die "Server address mismatch."
docker compose up -d --build --wait api
curl -fsS --max-time 8 http://127.0.0.1:8787/v1/health
echo

# Debian's default site may coexist on port 80. ACME sends this IP as Host.
install -d -m 755 "$web"
write_site() {
    cat > "$site.tmp" <<EOF
server {
    listen 80;
    server_name $ip;
    location ^~ /.well-known/acme-challenge/ { root $web; }
    location / { return 404; }
}
EOF
    if [ -s "$live/fullchain.pem" ] && [ -s "$live/privkey.pem" ]; then
        cat >> "$site.tmp" <<EOF
server {
    listen 443 ssl default_server;
    server_name $ip;
    ssl_certificate $live/fullchain.pem;
    ssl_certificate_key $live/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 13m;
    location /v1/ {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header Host \$host;
    }
    location / { return 404; }
}
EOF
    fi
    mv "$site.tmp" "$site"
    nginx -t
    systemctl reload nginx
}
write_site
args=(certonly --non-interactive --agree-tos --register-unsafely-without-email
      --preferred-profile shortlived --webroot -w "$web" --ip-address "$ip" --cert-name "$cert")
if [ ! -s "$live/fullchain.pem" ]; then
    "$bot" "${args[@]}" --dry-run
fi
"$bot" "${args[@]}" --keep-until-expiring
test -s "$live/fullchain.pem"
write_site

cat > /etc/systemd/system/lumemusic-renew.service <<EOF
[Unit]
Description=Renew LumeMusic IP certificate
After=network-online.target nginx.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=$bot renew --quiet --cert-name $cert --preferred-profile shortlived --no-random-sleep-on-renew --deploy-hook "/usr/sbin/nginx -t && /usr/bin/systemctl reload nginx"
EOF
cat > /etc/systemd/system/lumemusic-renew.timer <<'EOF'
[Unit]
Description=Check LumeMusic certificate every six hours

[Timer]
OnCalendar=*-*-* 00,06,12,18:00:00
RandomizedDelaySec=20m
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now lumemusic-renew.timer
systemctl start lumemusic-renew.service
systemctl is-active lumemusic-renew.timer
curl -fsS --retry 3 --max-time 10 --connect-to "$ip:443:127.0.0.1:443" "https://$ip/v1/health"
echo
