#!/usr/bin/env bash
# external-check-loop.sh — independent external safety net for glm-provider.
# Sleeps 90s first so it NEVER races the sandbox boot (lesson from 2026-11-14:
# a tick at second 0 fought the boot and spawned a duplicate supervisor),
# then verifies the provider end-to-end every 30 minutes, forever.
# Verdicts append to .zscripts/provider-watchdog-check.log.
while true; do
    bash /home/z/my-project/scripts/provider-watchdog-check.sh >> /home/z/my-project/.zscripts/provider-watchdog-check.log 2>&1
    sleep 1800
done
