#!/bin/sh
# Runs in the backup service of docker-compose.yml. Old backups are only deleted
# after a new one was saved, so a broken database never costs you the good ones.
umask 077

while true; do
    file="/backups/daily-$(date -u +%Y%m%d-%H%M%S).dump"
    if pg_dump --format=custom --no-owner --no-privileges --file="$file.tmp" \
        && pg_restore --list "$file.tmp" > /dev/null \
        && mv "$file.tmp" "$file"; then
        echo "Backup saved: $file"
        find /backups -name 'daily-*.dump' -mtime +7 -delete
        wait_seconds=86400
    else
        rm -f "$file.tmp"
        echo "BACKUP FAILED. Trying again in an hour." >&2
        wait_seconds=3600
    fi
    sleep "$wait_seconds"
done
