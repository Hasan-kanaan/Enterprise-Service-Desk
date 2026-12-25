#!/bin/sh
set -eu

file=/run/gateway/copies.conf
new=$file.new
active=" $* "
count=0
: > "$new"
names=""
for copy in $COPIES; do
  name=${copy%%=*}
  names="$names $name"
  case "$active" in
    *" $name "*) state=""; count=$((count + 1)) ;;
    *) state=" down" ;;
  esac
  echo "server ${copy#*=}:8000 max_fails=2 fail_timeout=5s$state;" >> "$new"
done
if [ "$count" -eq 0 ]; then
  rm "$new"
  echo "At least one of these copies has to stay:$names" >&2
  exit 1
fi
mv "$new" "$file"
if [ -s /run/gateway/nginx.pid ]; then
  nginx -t -q
  nginx -s reload
fi
echo "People are sent to: $*"
