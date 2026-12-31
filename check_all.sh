#!/usr/bin/env bash
# PURPOSE: One command for chronos-docs: runs every check and exits non-zero on any failure or warning.
# One command for chronos-docs: runs every check and exits non-zero on any failure or warning.
set -euo pipefail
cd "$(dirname "$0")"
node --test scripts/test-onboarding.mjs
node --test scripts/test-docs.mjs
node --test scripts/test-conformance.mjs
node scripts/conformance.mjs
node usb/test-usb.mjs
echo "check_all: PASS"
