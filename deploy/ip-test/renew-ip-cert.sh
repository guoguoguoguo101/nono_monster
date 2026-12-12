#!/bin/sh
set -eu
/usr/bin/docker run --rm -v /etc/letsencrypt/ip:/etc/letsencrypt -v /var/lib/letsencrypt-ip:/var/lib/letsencrypt -v /var/log/letsencrypt-ip:/var/log/letsencrypt -v /opt/nonomonster/html:/var/www/html certbot/certbot@sha256:c5698da859429ccee0fcc299a8000368198222d1f9e789ab6e388b491e8ce06d renew --non-interactive --no-random-sleep-on-renew "$@"
/usr/bin/docker exec nonomonster-nginx nginx -t
/usr/bin/docker exec nonomonster-nginx nginx -s reload
