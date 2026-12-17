#!/bin/sh
cd "$(dirname "$0")"
[ -f node_modules/express/package.json ] || npm install --omit=dev
exec node server.js
