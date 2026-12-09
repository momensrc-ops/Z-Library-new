#!/bin/sh
# KUAL action: install Z-Library to /mnt/us/zlibrary (DEST). Mirrors `kpm install`.
. "$(dirname -- "$0")/kual_lib.sh"
kual_init
cd -- "$EXT_ROOT" || { kual_msg "cannot cd to extension root"; exit 1; }
if [ ! -f "./zlibrary/sbin/zlibraryd" ]; then
    kual_msg "daemon missing: build zlibraryd (see README) and copy it to zlibrary/sbin/"
    exit 1
fi
pkg_install
kual_msg "installed to $DEST"
