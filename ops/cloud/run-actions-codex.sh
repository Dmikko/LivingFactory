#!/bin/sh
set -eu
case "$FACTORY_EXAM_CONTAINER" in
  lf-exam-agent-[a-f0-9]*) ;;
  *) exit 1 ;;
esac
exec docker exec -i "$FACTORY_EXAM_CONTAINER" /bin/sh /opt/factory/ops/cloud/agent-entrypoint.sh "$@" \
  -c model_providers.factory.supports_websockets=false \
  -c model_providers.factory.request_max_retries=0 \
  -c model_providers.factory.stream_max_retries=0
