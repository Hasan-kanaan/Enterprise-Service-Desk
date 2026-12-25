#!/bin/sh
set -eu
names=""
for copy in $COPIES; do
  names="$names ${copy%%=*}"
done
copies $names
exec nginx -g "daemon off;"
