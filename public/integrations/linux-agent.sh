#!/bin/sh
# IIM Linux agent - reports this machine to IIM (IT Infra Manager).
# Usage:  ./linux-agent.sh https://iim.yourcompany.com iim_xxxxxxxx
# Run daily from cron:  0 6 * * *  /opt/iim/linux-agent.sh https://iim.yourcompany.com iim_xxx
SERVER="${1:?server url}"; KEY="${2:?api key}"
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
HOST=$(hostname -s 2>/dev/null || hostname); FQDN=$(hostname -f 2>/dev/null || echo "$HOST")
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
OSN=$( . /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-$(uname -s)}" ); OSV=$( . /etc/os-release 2>/dev/null; echo "${VERSION_ID:-$(uname -r)}" )
SERIAL=$(cat /sys/class/dmi/id/product_serial 2>/dev/null || true); MODEL=$(cat /sys/class/dmi/id/product_name 2>/dev/null || true)
if systemctl is-active --quiet wazuh-agent 2>/dev/null; then AGENT=Yes; else AGENT=No; fi
BODY=$(printf '{"match":"name","assets":[{"name":"%s","type":"Server","fqdn":"%s","ip":"%s","os":"%s","osVer":"%s","model":"%s","serial":"%s","agent":"%s"}]}' \
  "$(esc "$HOST")" "$(esc "$FQDN")" "$(esc "$IP")" "$(esc "$OSN")" "$(esc "$OSV")" "$(esc "$MODEL")" "$(esc "$SERIAL")" "$AGENT")
curl -fsS -X POST "${SERVER%/}/api/v1/ingest" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d "$BODY"; echo
