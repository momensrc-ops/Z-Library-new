#!/bin/sh
# Builds the ARM (Kindle kindlehf) daemon. Needs Go >= 1.21; no other dependencies.
cd "$(dirname "$0")/zlibraryd" && CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=7 go build -trimpath -ldflags "-s -w" -o ../../extensions/zlibrary/zlibrary/sbin/zlibraryd .
