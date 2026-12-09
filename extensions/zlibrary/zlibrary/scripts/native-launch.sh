#!/bin/sh
# native-launch.sh — KUAL/KPM-independent launch path for the zlibrary Home-screen
# document scriptlet (/mnt/us/documents/zlibrary.sh).
#
# When the user taps the zlibrary document in the Kindle library, sh_integration
# runs the scriptlet, which calls this script. It does exactly what upstream
# kpm/launch.sh does: re-register the WAF (appreg.db lives on tmpfs /var, wiped
# each reboot), ensure the zlibraryd daemon is up, then bring the WAF to the
# foreground via appmgrd. No KPM and no KUAL required at runtime — only the
# /mnt/us/zlibrary tree (created once by `Install zlibrary` or `kpm install zlibrary`).
SD=/mnt/us/zlibrary/scripts
. "$SD/pkg-lib.sh" 2>/dev/null || {
    echo "[$(date)] native-launch: pkg-lib.sh missing at $SD — run Install zlibrary first" \
        >>/mnt/us/zlibrary/var/launch_log.txt 2>/dev/null
    exit 1
}
. "$SD/pkg.env"
mkdir -p "$DEST/data"
printf '{"view":"home","ts":%s}' "$(date +%s)" >"$DEST/data/open.json" 2>/dev/null
pkg_launch
