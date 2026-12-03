#!/usr/bin/env bash
# Invoked from deploy.sh after the normal contract tests and packaging.
set -euo pipefail
: "${CALENDAR_SSH_HOST:?Set the SSH alias of the Cloud Calendars host}"
sshcmd=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes)
if [[ -n "${CALENDAR_SSH_CONFIG:-}" ]]; then sshcmd+=(-F "$CALENDAR_SSH_CONFIG"); fi
sshcmd+=("$CALENDAR_SSH_HOST")
stage=$1
release=$(date -u +%Y%m%d-%H%M%S)
dir=/opt/cloud-calendars-api/$release
cp "$HERE"/hetzner/{start.sh,activate.sh} "$HERE/hetzner-entry.cjs" "$stage/"
COPYFILE_DISABLE=1 tar -czf - -C "$stage" . | "${sshcmd[@]}" "sudo -n sh -ec 'mkdir $dir; cd $dir; tar xzf -; chmod -R a+rX .'"
"${sshcmd[@]}" "cd $dir && sudo -n bash activate.sh $release"
