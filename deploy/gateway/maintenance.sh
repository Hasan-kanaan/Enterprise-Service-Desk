#!/bin/sh
set -eu

file=/var/lib/gateway/maintenance
case "${1:-status}" in
  on) touch "$file" ;;
  off) rm -f "$file" ;;
  status) ;;
  *)
    echo "Use: maintenance on, off or status" >&2
    exit 1
    ;;
esac
if [ -f "$file" ]; then echo on; else echo off; fi
