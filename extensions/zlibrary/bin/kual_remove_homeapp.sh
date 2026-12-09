#!/bin/sh
# KUAL action: remove the zlibrary Home-screen launcher document. Leaves zlibrary
# itself installed at /mnt/us/zlibrary; launch via KUAL -> Launch Z-Library instead.
. "$(dirname -- "$0")/kual_lib.sh"
kual_init
_doc="/mnt/us/documents/${PKG_ID}.sh"
if [ -f "$_doc" ]; then
    rm -f "$_doc"
    kual_msg "home launcher removed — use Launch Z-Library"
else
    kual_msg "no home launcher to remove"
fi
