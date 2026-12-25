#!/usr/bin/env bash
# One row per supported input. A service receives only its own projection.
# All preview values are private. Optional empty values fall back to image defaults.
env_policy() {
  cat <<'POLICY'
NEXT_PUBLIC_SUPABASE_URL app required app-build
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY app required app-build
WQN_SUPABASE_EXPECTED_HOST both required app-build
WQN_ALLOW_HTTP_SUPABASE_ORIGIN both app-build
SUPABASE_SECRET_KEY both required
NEXT_PUBLIC_APP_URL app app-build
NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL app app-build
SITE_URL app required app-build
CRON_SECRET app required
AI_PROVIDER app
WORD_REVIEW_ALGORITHM app visible
AI_PROVIDER_BASE_URL app
AI_PROVIDER_API_KEY app
GEMINI_API_KEY app
ANTHROPIC_API_KEY app
AI_MODEL_EXTRACTION app visible
AI_MODEL_CATEGORISATION app
AI_MODEL_PROBLEM_MARKING app
AI_MODEL_DIGEST app visible
AI_REQUEST_TIMEOUT_MS app
AI_EXTRACTION_PROVIDER_MAX_RPS app
DASHSCOPE_API_KEY app required
NVIDIA_API_KEY app
DASHSCOPE_CHAT_API_KEY app
DASHSCOPE_CHAT_API_KEY_STD app
DASHSCOPE_CHAT_API_KEY_PRO app
DASHSCOPE_ENDPOINT app
DASHSCOPE_OPENAI_BASE_URL app
DASHSCOPE_OPENAI_BASE_URL_STD app
DASHSCOPE_OPENAI_BASE_URL_PRO app
DASHSCOPE_ASR_MODEL app
DASHSCOPE_ASR_TASK_URL app
DASHSCOPE_TASK_STATUS_BASE_URL app
DASHSCOPE_ASR_LANGUAGE_HINTS app
DASHSCOPE_ASR_POLL_INTERVAL_MS app
DASHSCOPE_ASR_POLL_ATTEMPTS app
DASHSCOPE_CHAT_MODEL app
DASHSCOPE_CHAT_MODEL_STD app visible
DASHSCOPE_CHAT_MODEL_PRO app visible
STEPFUN_API_KEY app
STEPFUN_ASR_URL app
STEPFUN_ASR_MODEL app
STEPFUN_ASR_LANGUAGE app
STEPFUN_ASR_HOTWORDS app
STEPFUN_ASR_ENABLE_ITN app
WQN_ESP32_AI_ASR_PROVIDER app
WQN_ESP32_AI_ASR_FALLBACK_PROVIDER app
WQN_ESP32_AI_CHAT_PROVIDER app
WQN_ESP32_AI_SYSTEM_PROMPT app
WQN_ESP32_STD_PROGRESSIVE_DISCLOSURE app
WQN_ESP32_STD_VISUALS app
WQN_STD_VISUAL_RENDER_URL app
WQN_STD_VISUAL_RENDER_SECRET app
WQN_ESP32_STD_SYSTEM_PROMPT app
WQN_ESP32_AI_PUBLIC_BASE_URL app required
WQN_ESP32_AI_AUDIO_URL_SECRET app required
WQN_ESP32_AI_AUDIO_TMP_DIR app
WQN_ESP32_AI_AUDIO_URL_TTL_MS app
WQN_ESP32_AI_PROVIDER_TIMEOUT_MS app
WQN_ESP32_AI_LLM_TIMEOUT_MS app
WQN_ESP32_AI_ASR_TIMEOUT_MS app
WQN_ESP32_AI_TURN_TIMEOUT_MS app
WQN_ESP32_AI_STREAM_EVENT_ID_BASE app
WQN_REALTIME_PROXY_SECRET both required
WQN_INTERNAL_API_ALLOWED_HOST app required
PROBLEM_MARKING_SECRET app
PROBLEM_MARKING_ENGINE app
PROBLEM_MARKING_AGENT_SECRET app
PROBLEM_REVIEW_PROJECTION_SECRET app required
WQN_OPENCODE_SERVER_URL app
WQN_OPENCODE_DIRECTORY app
WQN_OPENCODE_SERVER_USERNAME app
WQN_OPENCODE_SERVER_PASSWORD app
WQN_OPENCODE_ALLOWED_USER_IDS app
WQN_OPENCODE_AGENT app
WQN_OPENCODE_MODEL app
WQN_OPENCODE_FALLBACK_MODEL app
WQN_OPENCODE_FALLBACK_ENABLED app
WQN_OPENCODE_FALLBACK_POLICY_JSON app
WQN_OPENCODE_CONTROL_SECRET app
WQN_OPENCODE_USER_BINDINGS_JSON app
WQN_OPENCODE_EVENT_IDLE_TIMEOUT_MS app
WQN_OPENCODE_EVENT_MAX_DURATION_MS app
VAPID_PUBLIC_KEY app
VAPID_PRIVATE_KEY app
VAPID_SUBJECT app
WQN_OPENCODE_PROMPT_TIMEOUT_MS app
WQN_OPENCODE_PENDING_POLL_MS app visible
NVIDIA_ENDPOINT app
PROBLEM_MARKING_AGENT_BUNDLE_PATH app
SUPABASE_URL realtime required
STEP_API_KEY realtime required
STEP_TTS_MODEL realtime
STEP_TTS_REALTIME_URL realtime
WQN_AI_REALTIME_ENABLED realtime visible
WQN_FLASH_WEB_SEARCH_ENABLED realtime visible
WQN_INTERNAL_API_BASE realtime required
WQN_FLASH_PROXY_BIND realtime
WQN_FLASH_PROXY_PORT realtime
WQN_FLASH_ALLOWED_VOICES realtime
LOG_LEVEL realtime visible
BASE_NODE_IMAGE build base
NEXT_SERVER_ACTIONS_ENCRYPTION_KEY build secret
SUPABASE_SERVICE_ROLE_KEY forbidden
TARGET_DATABASE_URL migration
IMAGE tooling
PORT image-default
WQN_MARK_CONCURRENCY worker
WQN_MARK_OPENCODE_URL worker
WQN_MARK_OPENCODE_DIRECTORY worker
WQN_MARK_OPENCODE_USERNAME worker
WQN_MARK_OPENCODE_PASSWORD worker
WQN_ESP32_AI_STREAMING_MODE retired
WQN_ESP32_AI_STREAM_TIMEOUT_MS retired
WQN_ESP32_AI_STREAM_ASR_POLL_INTERVAL_MS retired
WQN_ESP32_AI_STREAM_MAX_TOOLS_PER_TURN retired
WQN_ESP32_AI_STREAM_REQUEST_CACHE_HOURS retired
WQN_ESP32_AI_STREAM_REDIS_URL retired
WQN_AI_STREAMING_ENABLED retired
STEP_TTS_HTTP_URL retired
STEP_TTS_DEFAULT_VOICE retired
STEP_TTS_DEFAULT_SAMPLE_RATE retired
WQN_FLASH_PROXY_PATH retired
WQN_FLASH_VAD_PREFIX_PADDING_MS retired
WQN_FLASH_VAD_SILENCE_DURATION_MS retired
WQN_FLASH_VAD_THRESHOLD retired
WQN_FLASH_MAX_AUDIO_MS retired
WQN_FLASH_IDLE_TIMEOUT_S retired
WQN_FLASH_MAX_CONCURRENT_PER_DEVICE retired
WQN_RATE_LIMIT_REALTIME_DEVICE_MAX retired
WQN_RATE_LIMIT_REALTIME_DEVICE_WINDOW_MS retired
WQN_FLASH_SESSION_TTL_DAYS retired
WQN_ESP32_DEVICES_PREFERRED_TIER_DEFAULT retired
SENTRY_DSN_REALTIME retired
WQN_ESP32_AI_TRANSCRIBE_CHAT_MOCK development
WQN_ESP32_AGENT_TRANSCRIBE_MOCK development
WQN_BUILD_PROXY tool
WQN_BUILD_NO_PROXY tool
ACR_SERVER registry
ACR_NAMESPACE registry
ACR_REPO registry
ACR_USERNAME registry
ACR_PASSWORD registry
POLICY
}

APP_RUNTIME_KEYS=() REALTIME_RUNTIME_KEYS=() APP_BUILD_KEYS=() SHARED_RUNTIME_KEYS=()
APP_REQUIRED_RUNTIME_KEYS=() REALTIME_REQUIRED_RUNTIME_KEYS=()
APP_FORBIDDEN_RUNTIME_KEYS=() REALTIME_FORBIDDEN_RUNTIME_KEYS=()
while read -r key owner flags; do
  [[ "$owner" != image-default ]] || continue
  case "$owner" in
    app|both) APP_RUNTIME_KEYS+=("$key"); [[ "$flags" != *required* ]] || APP_REQUIRED_RUNTIME_KEYS+=("$key");;
    *) APP_FORBIDDEN_RUNTIME_KEYS+=("$key");;
  esac
  case "$owner" in
    realtime|both) REALTIME_RUNTIME_KEYS+=("$key"); [[ "$flags" != *required* ]] || REALTIME_REQUIRED_RUNTIME_KEYS+=("$key");;
    *) REALTIME_FORBIDDEN_RUNTIME_KEYS+=("$key");;
  esac
  [[ "$owner" != both ]] || SHARED_RUNTIME_KEYS+=("$key")
  [[ "$flags" != *app-build* ]] || APP_BUILD_KEYS+=("$key")
done < <(env_policy)
unset key owner flags

runtime_keys_for() {
  case "$1" in
    app) printf '%s\n' "${APP_RUNTIME_KEYS[@]}" ;;
    realtime) printf '%s\n' "${REALTIME_RUNTIME_KEYS[@]}" ;;
    *)
      printf 'ERROR: unknown runtime component: %s\n' "$1" >&2
      return 2
      ;;
  esac
}

forbidden_runtime_keys_for() {
  case "$1" in
    app) printf '%s\n' "${APP_FORBIDDEN_RUNTIME_KEYS[@]}" ;;
    realtime) printf '%s\n' "${REALTIME_FORBIDDEN_RUNTIME_KEYS[@]}" ;;
    *)
      printf 'ERROR: unknown runtime component: %s\n' "$1" >&2
      return 2
      ;;
  esac
}

make_forbidden_key_file() {
  local component="$1" out="$2"
  forbidden_runtime_keys_for "$component" > "$out"
  chmod 600 "$out"
}

make_runtime_env() {
  local component="$1" out="$2" key value
  if [[ "$component" == app ]]; then validate_opencode_runtime_policy || return 1; fi
  : > "$out"
  chmod 600 "$out"

  while IFS= read -r key; do
    value="$(getv "$key")"
    [[ -n "$value" ]] || continue
    if [[ "$value" == *$'\r'* || "$value" == *$'\n'* ]]; then
      printf 'ERROR: %s contains a newline and cannot be put in a Docker env file.\n' "$key" >&2
      return 1
    fi
    printf '%s=%s\n' "$key" "$value" >> "$out"
  done < <(runtime_keys_for "$component")
}

validate_opencode_runtime_policy() {
  local opencode_key opencode_value
  for opencode_key in WQN_OPENCODE_PROVIDER_ID WQN_OPENCODE_MODEL_ID; do
    if { declare -F hasv >/dev/null && hasv "$opencode_key"; } || [[ -n "$(getv "$opencode_key")" ]]; then
      printf 'ERROR: Remove %s and configure WQN_OPENCODE_MODEL.\n' "$opencode_key" >&2
      return 1
    fi
  done
  local opencode_policy_dir
  opencode_policy_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../web/scripts" && pwd)"
  {
    for opencode_key in WQN_OPENCODE_SERVER_URL WQN_OPENCODE_MODEL WQN_OPENCODE_FALLBACK_MODEL WQN_OPENCODE_FALLBACK_ENABLED WQN_OPENCODE_FALLBACK_POLICY_JSON WQN_OPENCODE_CONTROL_SECRET WQN_OPENCODE_USER_BINDINGS_JSON; do
      opencode_value="$(getv "$opencode_key")"
      printf '%s\0%s\0' "$opencode_key" "$opencode_value"
    done
  } | node "$opencode_policy_dir/validate-opencode-env.mjs" --nul
}

make_env_hash_manifest() {
  local env_file="$1" out="$2" line key value digest
  : > "$out"
  chmod 600 "$out"
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -n "$line" ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    digest="$(printf '%s' "$value" | sha256sum | awk '{print $1}')"
    printf '%s=%s\n' "$key" "$digest" >> "$out"
  done < "$env_file"
}

validate_supabase_runtime_policy() {
  local app_url realtime_url expected_host allowed_http legacy_key
  app_url="$(getv NEXT_PUBLIC_SUPABASE_URL)"
  realtime_url="$(getv SUPABASE_URL)"
  expected_host="$(getv WQN_SUPABASE_EXPECTED_HOST)"
  allowed_http="$(getv WQN_ALLOW_HTTP_SUPABASE_ORIGIN)"
  legacy_key="$(getv SUPABASE_SERVICE_ROLE_KEY)"

  if [[ -n "$legacy_key" ]]; then
    cat >&2 <<'ERR'
ERROR: SUPABASE_SERVICE_ROLE_KEY is still populated in web/.env.production.
Migrate to SUPABASE_SECRET_KEY and remove the legacy value before deployment;
release.sh never uploads the legacy key to either runtime.
ERR
    return 1
  fi

  python3 - "$app_url" "$realtime_url" "$expected_host" "$allowed_http" <<'PY'
import sys
from urllib.parse import urlsplit

app_raw, realtime_raw, expected_host, allowed_http = sys.argv[1:]

def parse(name, raw):
    try:
        value = urlsplit(raw)
    except ValueError as exc:
        raise SystemExit(f"ERROR: {name} is not a valid URL: {exc}")
    if value.scheme not in {"http", "https"} or not value.hostname:
        raise SystemExit(f"ERROR: {name} must be an absolute HTTP(S) URL")
    host = value.hostname.lower().rstrip(".")
    if host == "supabase.co" or host.endswith(".supabase.co"):
        raise SystemExit(f"ERROR: {name} still points to Supabase Cloud")
    return value, host

app, app_host = parse("NEXT_PUBLIC_SUPABASE_URL", app_raw)
realtime, realtime_host = parse("SUPABASE_URL", realtime_raw)
expected = expected_host.lower().rstrip(".")
if not expected:
    raise SystemExit("ERROR: WQN_SUPABASE_EXPECTED_HOST is required")
if app_host != expected or realtime_host != expected:
    raise SystemExit("ERROR: App and Realtime Supabase URLs must match WQN_SUPABASE_EXPECTED_HOST")
if app.scheme != realtime.scheme or app.netloc.lower() != realtime.netloc.lower():
    raise SystemExit("ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_URL must use the same origin")

origin = f"{app.scheme}://{app.netloc}"
if app.scheme == "http":
    if allowed_http != origin:
        raise SystemExit("ERROR: HTTP Supabase requires WQN_ALLOW_HTTP_SUPABASE_ORIGIN to exactly match its origin")
elif allowed_http:
    raise SystemExit("ERROR: WQN_ALLOW_HTTP_SUPABASE_ORIGIN must be empty when Supabase uses HTTPS")
PY
}
