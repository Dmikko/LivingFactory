#!/bin/sh
set -eu
exec /opt/factory/node_modules/.bin/codex "$@" -c 'model_provider="factory"' \
  -c 'model_providers.factory.name="Factory OpenAI API"' \
  -c 'model_providers.factory.base_url="http://model-egress:8084/v1"' \
  -c 'model_providers.factory.env_key="LF_MODEL_TRANSPORT"' \
  -c 'model_providers.factory.wire_api="responses"' \
  -c 'model_providers.factory.requires_openai_auth=false'
