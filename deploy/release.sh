#!/usr/bin/env bash
set -Eeuo pipefail

# WQN native WSL release orchestrator
# - Runs entirely from Ubuntu/WSL
# - Builds App + Realtime in parallel
# - Pushes both images before any deploy happens
# - Direct network by default; only WQN_BUILD_PROXY explicitly enables a build proxy
# - Uses Docker Desktop through WSL Integration

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SOURCE_DEPLOY_DIR="$PROJECT_ROOT/deploy"
WEB_DIR="$PROJECT_ROOT/web"
ENV_OVERRIDE="${WQN_ENV_FILE:-}"
CONFIG="$SCRIPT_DIR/release_config.py"
BUILDKIT_CONFIG="$SOURCE_DEPLOY_DIR/buildkit-config.toml"
ENV_POLICY_FILE="$SOURCE_DEPLOY_DIR/release-env-policy.sh"


SKIP_APP=0
DEFAULT_BUILDER=0
PULL_ONLY=0
REMOTE_RT_ENV=".env.wqn-realtime"
NO_DEPLOY=0
SKIP_REALTIME=0
RECREATE_BUILDERS=0
APP_TAG=""
RT_TAG=""
SSH_HOST="aliyun"
APP_CONTAINER="wqn-app"
APP_PORT="127.0.0.1:3000:3000"
RT_CONTAINER="wqn-realtime"
RT_PORT="127.0.0.1:8080:8080"
RUNTIME_NETWORK="wqn-runtime"
REMOTE_ENV_FILE=".env.wqn-app"
RT_REPO="wqn-realtime"

usage() {
  cat <<'USAGE'
Usage:
  ./deploy/release.sh [APP_TAG] [options]

Options:
  --env-file PATH           Explicit configuration instead of main worktree web/.env.production
  --only-realtime           Select only Realtime
  --tag TAG                 App image tag (same as positional APP_TAG)
  --rt-tag TAG              Realtime image tag (default: APP_TAG-rt)
  --no-deploy               Build + push only
  --skip-realtime           Skip Realtime build/deploy
  --recreate-builders       Force recreation of both Buildx builders
  --ssh-host HOST           ECS SSH host/alias (default: aliyun)
  --app-container NAME      App container name (default: wqn-app)
  --app-port HOST:CONTAINER App port mapping (default: 127.0.0.1:3000:3000)
  --rt-container NAME       Realtime container name (default: wqn-realtime)
  --rt-port HOST:CONTAINER  Realtime port mapping (default: 127.0.0.1:8080:8080)
  --network NAME            Docker runtime network (default: wqn-runtime)
  --remote-env PATH         App runtime env; relative paths are under $HOME
                            (default: .env.wqn-app; Realtime is fixed at
                            ~/.env.wqn-realtime)
  -h, --help                Show help

Network policy:
  Normal release: direct via Docker Desktop -> F50P/OpenClash.
  Emergency explicit proxy only:
    WQN_BUILD_PROXY=http://127.0.0.1:7897 ./deploy/release.sh
  Optional bypass list:
    WQN_BUILD_NO_PROXY=localhost,127.0.0.1,::1
USAGE
}

while (($#)); do
  case "$1" in
    --env-file) ENV_OVERRIDE="${2:?missing --env-file path}"; shift 2 ;;
    --only-realtime) SKIP_APP=1; shift ;;
    --build-proxy) export WQN_BUILD_PROXY="${2:?missing proxy}"; shift 2 ;;
    --no-build-proxy) export WQN_BUILD_PROXY=""; shift ;;
    --default-builder) DEFAULT_BUILDER=1; shift ;;
    --pull-existing) PULL_ONLY=1; shift ;;
    --rt-repo) RT_REPO="${2:?missing repository}"; shift 2 ;;
    --remote-rt-env) REMOTE_RT_ENV="${2:?missing Realtime env path}"; shift 2 ;;
    --tag)
      [[ $# -ge 2 ]] || { echo "ERROR: --tag requires a value" >&2; exit 2; }
      APP_TAG="$2"; shift 2 ;;
    --rt-tag)
      [[ $# -ge 2 ]] || { echo "ERROR: --rt-tag requires a value" >&2; exit 2; }
      RT_TAG="$2"; shift 2 ;;
    --no-deploy)
      NO_DEPLOY=1; shift ;;
    --skip-realtime)
      SKIP_REALTIME=1; shift ;;
    --recreate-builders)
      RECREATE_BUILDERS=1; shift ;;
    --ssh-host)
      [[ $# -ge 2 ]] || { echo "ERROR: --ssh-host requires a value" >&2; exit 2; }
      SSH_HOST="$2"; shift 2 ;;
    --app-container)
      [[ $# -ge 2 ]] || { echo "ERROR: --app-container requires a value" >&2; exit 2; }
      APP_CONTAINER="$2"; shift 2 ;;
    --app-port)
      [[ $# -ge 2 ]] || { echo "ERROR: --app-port requires a value" >&2; exit 2; }
      APP_PORT="$2"; shift 2 ;;
    --rt-container)
      [[ $# -ge 2 ]] || { echo "ERROR: --rt-container requires a value" >&2; exit 2; }
      RT_CONTAINER="$2"; shift 2 ;;
    --rt-port)
      [[ $# -ge 2 ]] || { echo "ERROR: --rt-port requires a value" >&2; exit 2; }
      RT_PORT="$2"; shift 2 ;;
    --network)
      [[ $# -ge 2 ]] || { echo "ERROR: --network requires a value" >&2; exit 2; }
      RUNTIME_NETWORK="$2"; shift 2 ;;
    --remote-env)
      [[ $# -ge 2 ]] || { echo "ERROR: --remote-env requires a value" >&2; exit 2; }
      REMOTE_ENV_FILE="$2"; shift 2 ;;
    -h|--help)
      usage; exit 0 ;;
    --*)
      echo "ERROR: unknown option: $1" >&2
      usage >&2
      exit 2 ;;
    *)
      if [[ -z "$APP_TAG" ]]; then
        APP_TAG="$1"
        shift
      else
        echo "ERROR: unexpected argument: $1" >&2
        exit 2
      fi ;;
  esac
done

TAG_RE='^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$'
if [[ -n "$APP_TAG" && ! "$APP_TAG" =~ $TAG_RE ]]; then
  echo "ERROR: invalid app tag: $APP_TAG" >&2
  exit 2
fi
if [[ -n "$RT_TAG" && ! "$RT_TAG" =~ $TAG_RE ]]; then
  echo "ERROR: invalid realtime tag: $RT_TAG" >&2
  exit 2
fi
if [[ ! "$APP_PORT" =~ ^[0-9.:]+:[0-9]+$ ]]; then
  echo "ERROR: invalid --app-port: $APP_PORT" >&2
  exit 2
fi
if [[ ! "$RT_PORT" =~ ^[0-9.:]+:[0-9]+$ ]]; then
  echo "ERROR: invalid --rt-port: $RT_PORT" >&2
  exit 2
fi
case "$REMOTE_ENV_FILE" in
  .env.production|~/.env.production|*/.env.production)
    echo "ERROR: --remote-env may not use the retired .env.production path." >&2
    exit 2
    ;;
esac

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "ERROR: required command not found: $1" >&2
    exit 1
  }
}

step() {
  printf '\n[%s] %s\n' "$(date +%H:%M:%S)" "$*"
}

require_cmd docker
require_cmd git
require_cmd python3
require_cmd ssh
require_cmd scp
require_cmd sha256sum
require_cmd sed

(( !(SKIP_APP && SKIP_REALTIME) )) || { echo "No service selected" >&2; exit 2; }
ENV_FILE="$(python3 "$CONFIG" path "$ENV_OVERRIDE")"
printf 'Configuration source: %s\n' "$ENV_FILE"
umask 077
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
case "$ENV_FILE" in
  "$WEB_DIR"/.env.*) ;; # excluded by web/.dockerignore
  "$WEB_DIR"/*) echo "Use an ENV file outside the Docker context or a root .env.* file" >&2; exit 2 ;;
esac
cp -- "$ENV_FILE" "$stage/build.env"
python3 "$CONFIG" nul "$stage/build.env" > "$stage/values"
if [[ ! -f "$WEB_DIR/Dockerfile" ]]; then
  echo "ERROR: missing $WEB_DIR/Dockerfile" >&2
  exit 1
fi
if [[ ! -f "$ENV_POLICY_FILE" ]]; then
  echo "ERROR: release env policy/remote deploy helper is missing under $SCRIPT_DIR" >&2
  exit 1
fi
if (( ! SKIP_REALTIME )) && [[ ! -f "$WEB_DIR/Dockerfile.realtime" ]]; then
  echo "ERROR: missing $WEB_DIR/Dockerfile.realtime" >&2
  exit 1
fi

# Load .env.production safely into an associative array. We deliberately do not
# `source` it, because dotenv files are data, not shell programs.
declare -A DOTENV=()
while IFS= read -r -d '' key && IFS= read -r -d '' value; do
  DOTENV["$key"]="$value"
done < "$stage/values"

getv() {
  local key="$1"
  # Release configuration comes from web/.env.production. Stale exported
  # variables must not silently override the reviewed production source.
  if [[ -v "DOTENV[$key]" ]]; then
    printf '%s' "${DOTENV[$key]}"
  fi
}

hasv() { [[ -v "DOTENV[$1]" ]]; }

get_build_override() {
  local key="$1"
  # Preserve the documented one-shot build proxy override. It cannot alter
  # runtime origins, credentials, or database routing.
  if [[ -v "$key" ]]; then
    printf '%s' "${!key}"
  else
    getv "$key"
  fi
}

# shellcheck source=deploy/release-env-policy.sh
source "$ENV_POLICY_FILE"

is_placeholder() {
  case "$1" in
    sb_publishable_replace_me|sb_secret_replace_me|your_anon_key_here|your_service_role_key_here|your_dashscope_api_key_here|replace_with_32_byte_base64_key|replace_with_long_random_secret|https://data.example.invalid|https://your-domain.com|https://your-project-id.supabase.co|replace_with_stepfun_api_key|sk-replace_me)
      return 0 ;;
    *) return 1 ;;
  esac
}

require_values() {
  local missing=() key value
  for key in "$@"; do
    value="$(getv "$key")"
    if [[ -z "$value" ]] || is_placeholder "$value"; then
      missing+=("$key")
    fi
  done
  if ((${#missing[@]})); then
    echo "ERROR: required .env.production values are missing/placeholders:" >&2
    printf '  %s\n' "${missing[@]}" >&2
    exit 1
  fi
}

# Build/push requirements from the existing WQN release scripts.
require_values ACR_SERVER ACR_NAMESPACE
if (( ! PULL_ONLY )); then require_values ACR_USERNAME ACR_PASSWORD; fi
if (( ! SKIP_APP )); then require_values ACR_REPO NEXT_SERVER_ACTIONS_ENCRYPTION_KEY; fi
service=all
if (( SKIP_APP )); then service=realtime; elif (( SKIP_REALTIME )); then service=app; fi
if (( ! NO_DEPLOY )); then
  python3 "$SCRIPT_DIR/env_update.py" --check --env-file "$stage/build.env" --service "$service"
fi

ACR_SERVER="$(getv ACR_SERVER)"
ACR_NAMESPACE="$(getv ACR_NAMESPACE)"
ACR_REPO="$(getv ACR_REPO)"
ACR_USERNAME="$(getv ACR_USERNAME)"
ACR_PASSWORD="$(getv ACR_PASSWORD)"

if [[ -z "$APP_TAG" ]]; then
  STAMP="$(date +%Y%m%d-%H%M%S)"
  GIT_SHA="$(git -C "$PROJECT_ROOT" rev-parse --short HEAD 2>/dev/null || true)"
  [[ -n "$GIT_SHA" ]] || GIT_SHA="nogit"
  # A dirty tree must not carry the same tag as the commit it sits on.
  if [[ -n "$(git -C "$PROJECT_ROOT" status --porcelain 2>/dev/null)" ]]; then
    GIT_SHA="${GIT_SHA}-dirty"
  fi
  APP_TAG="${STAMP}-${GIT_SHA}"
fi
[[ -n "$RT_TAG" ]] || RT_TAG="${APP_TAG}-rt"

APP_IMAGE="${ACR_SERVER}/${ACR_NAMESPACE}/${ACR_REPO}:${APP_TAG}"
RT_IMAGE="${ACR_SERVER}/${ACR_NAMESPACE}/${RT_REPO}:${RT_TAG}"

# Explicit build proxy only. Ordinary HTTP_PROXY/HTTPS_PROXY are intentionally
# ignored so stale shell/system proxy settings cannot hijack a release.
BUILD_PROXY="$(get_build_override WQN_BUILD_PROXY)"
BUILD_NO_PROXY="$(get_build_override WQN_BUILD_NO_PROXY)"
if [[ -n "$BUILD_PROXY" && -z "$BUILD_NO_PROXY" ]]; then
  BUILD_NO_PROXY="localhost,127.0.0.1,::1"
fi

# Ensure this orchestrator itself does not inherit stale generic proxy vars.
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY \
      http_proxy https_proxy all_proxy no_proxy || true

builder_proxy_url() {
  local p="$1"
  [[ -n "$p" ]] || return 0
  p="${p/\/\/127.0.0.1:/\/\/host.docker.internal:}"
  p="${p/\/\/localhost:/\/\/host.docker.internal:}"
  printf '%s' "$p"
}

BUILDER_PROXY="$(builder_proxy_url "$BUILD_PROXY")"

builder_fingerprint() {
  local config_hash="none"
  if [[ -f "$BUILDKIT_CONFIG" ]]; then
    config_hash="$(sha256sum "$BUILDKIT_CONFIG" | awk '{print $1}')"
  fi
  printf '%s\n' "driver_encoding=csv-v1" "config=$config_hash" "proxy=$BUILDER_PROXY" "no_proxy=$BUILD_NO_PROXY" |
    sha256sum | awk '{print $1}'
}

buildx_driver_opt() {
  # Buildx parses each --driver-opt as CSV after shell parsing. Keep commas
  # inside one field, and double embedded quotes according to CSV rules.
  local escaped="${1//\"/\"\"}"
  printf '"%s"' "$escaped"
}

ensure_builder() {
  local name="$1"
  if (( RECREATE_BUILDERS )) && docker buildx inspect "$name" >/dev/null 2>&1; then
    docker buildx rm --force "$name" >/dev/null
  fi
  if ! docker buildx inspect "$name" >/dev/null 2>&1; then
    step "Creating Buildx builder: $name"
    local args=(buildx create --name "$name" --driver docker-container)

    if [[ -n "$BUILDER_PROXY" ]]; then
      args+=(
        --driver-opt "$(buildx_driver_opt "env.HTTP_PROXY=$BUILDER_PROXY")"
        --driver-opt "$(buildx_driver_opt "env.HTTPS_PROXY=$BUILDER_PROXY")"
        --driver-opt "$(buildx_driver_opt "env.http_proxy=$BUILDER_PROXY")"
        --driver-opt "$(buildx_driver_opt "env.https_proxy=$BUILDER_PROXY")"
      )
      if [[ -n "$BUILD_NO_PROXY" ]]; then
        args+=(
          --driver-opt "$(buildx_driver_opt "env.NO_PROXY=$BUILD_NO_PROXY")"
          --driver-opt "$(buildx_driver_opt "env.no_proxy=$BUILD_NO_PROXY")"
        )
      fi
    fi

    [[ -f "$BUILDKIT_CONFIG" ]] && args+=(--config "$BUILDKIT_CONFIG")
    docker "${args[@]}" >/dev/null
  fi

  step "Bootstrapping Buildx builder: $name"
  docker buildx inspect "$name" --bootstrap >/dev/null

}

append_build_arg_if_set() {
  local array_name="$1" key="$2" value
  value="$(getv "$key")"
  [[ -n "$value" ]] || return 0
  local -n out="$array_name"
  out+=(--build-arg "${key}=${value}")
}

append_proxy_build_args() {
  local array_name="$1"
  local -n out="$array_name"
  [[ -n "$BUILDER_PROXY" ]] || return 0
  out+=(
    --build-arg "HTTP_PROXY=$BUILDER_PROXY"
    --build-arg "HTTPS_PROXY=$BUILDER_PROXY"
    --build-arg "http_proxy=$BUILDER_PROXY"
    --build-arg "https_proxy=$BUILDER_PROXY"
  )
  if [[ -n "$BUILD_NO_PROXY" ]]; then
    out+=(
      --build-arg "NO_PROXY=$BUILD_NO_PROXY"
      --build-arg "no_proxy=$BUILD_NO_PROXY"
    )
  fi
}

build_app() {
  local server_actions_key
  server_actions_key="$(getv NEXT_SERVER_ACTIONS_ENCRYPTION_KEY)"
  local args=(
    docker buildx build
    --builder "$APP_BUILDER"
    --platform linux/amd64
    --provenance=false
    --secret id=next_server_actions_encryption_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
    --push
    -t "$APP_IMAGE"
    -f "$WEB_DIR/Dockerfile"
  )

  local key
  for key in "${APP_BUILD_KEYS[@]}"; do append_build_arg_if_set args "$key"; done
  args+=(--build-arg "BASE_NODE_IMAGE=$APP_BASE" --build-arg "WQN_BUILD_SECRET_VERSION=$SECRET_VERSION")
  args+=(--label "cn.wqn.release.build-inputs.v1=$APP_SIGNATURE" --label "org.opencontainers.image.revision=$REVISION")
  args+=(--metadata-file "$stage/app.metadata")
  append_proxy_build_args args
  args+=(.)

  cd "$WEB_DIR"
  NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$server_actions_key" "${args[@]}"
}

build_realtime() {
  local args=(
    docker buildx build
    --builder "$RT_BUILDER"
    --platform linux/amd64
    --provenance=false
    --push
    -t "$RT_IMAGE"
    -f "$WEB_DIR/Dockerfile.realtime"
  )
  append_proxy_build_args args
  args+=(--build-arg "BASE_NODE_IMAGE=$RT_BASE" --metadata-file "$stage/realtime.metadata")
  args+=(--label "cn.wqn.release.build-inputs.v1=$RT_SIGNATURE" --label "org.opencontainers.image.revision=$REVISION")
  args+=(.)

  cd "$WEB_DIR"
  "${args[@]}"
}

deploy_all() {
  local args=(--release --env-file "$ENV_FILE" --built-from "$stage/build.env" --service "$service"
    --ssh-host "$SSH_HOST" --network "$RUNTIME_NETWORK" --app-container "$APP_CONTAINER"
    --app-port "$APP_PORT" --app-file "$REMOTE_ENV_FILE" --realtime-container "$RT_CONTAINER"
    --realtime-port "$RT_PORT" --realtime-file "$REMOTE_RT_ENV")
  local component ref digest
  for component in app realtime; do
    [[ "$service" == all || "$component" == "$service" ]] || continue
    if [[ "$component" == app ]]; then ref="$APP_IMAGE"; else ref="$RT_IMAGE"; fi
    if (( ! PULL_ONLY )); then
      digest="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["containerimage.digest"])' "$stage/$component.metadata")"
      [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "Missing image digest" >&2; return 1; }
      ref="${ref%:*}@$digest"
    fi
    args+=("--$component-image" "$ref")
  done
  python3 "$SCRIPT_DIR/env_update.py" "${args[@]}"
}

printf '\n========================================\n'
printf ' WQN WSL Release\n'
printf '========================================\n'
printf 'Project:        %s\n' "$PROJECT_ROOT"
printf 'Build engine:   %s\n' "$SCRIPT_DIR/release.sh"
printf 'App tag:        %s\n' "$APP_TAG"
printf 'Realtime tag:   %s\n' "$RT_TAG"
printf 'App image:      %s\n' "$APP_IMAGE"
if (( ! SKIP_REALTIME )); then
  printf 'Realtime image: %s\n' "$RT_IMAGE"
fi
if [[ -n "$BUILD_PROXY" ]]; then
  printf 'Build proxy:    configured\n'
else
  printf 'Build proxy:    direct (Docker Desktop -> F50P/OpenClash)\n'
fi
if (( NO_DEPLOY )); then
  printf 'Deploy:         disabled\n'
else
  printf 'Deploy:         %s\n' "$SSH_HOST"
  printf 'App env:        %s\n' "$REMOTE_ENV_FILE"
  if (( ! SKIP_REALTIME )); then
    printf 'Realtime env:   ~/.env.wqn-realtime\n'
  fi
fi
printf '========================================\n'

if (( PULL_ONLY )); then deploy_all; exit; fi
REVISION="$(git -C "$PROJECT_ROOT" rev-parse HEAD)"
APP_BASE="$(python3 "$CONFIG" base "$stage/build.env" app)"
RT_BASE="$(python3 "$CONFIG" base "$stage/build.env" realtime)"
SECRET_VERSION="$(python3 "$CONFIG" secret-version "$stage/build.env")"
APP_SIGNATURE="$(python3 "$CONFIG" signature "$stage/build.env" app)"
RT_SIGNATURE="$(python3 "$CONFIG" signature "$stage/build.env" realtime)"
fingerprint="$(builder_fingerprint)"
APP_BUILDER="wqn-app-${fingerprint:0:16}"
RT_BUILDER="wqn-realtime-${fingerprint:0:16}"
step "Checking Docker Desktop / Buildx"
if ! docker info >/dev/null 2>&1; then
  cat >&2 <<'ERR'
ERROR: Docker daemon is unavailable from this WSL distro.
Enable Docker Desktop -> Settings -> Resources -> WSL Integration for Ubuntu,
Apply/Restart Docker Desktop, then retry.
ERR
  exit 1
fi
docker buildx version >/dev/null

step "Logging into ACR"
printf '%s\n' "$ACR_PASSWORD" |
  docker login "$ACR_SERVER" --username "$ACR_USERNAME" --password-stdin

# Initialize builders before parallel build output begins. This also recreates
# old builders once when their old proxy/config fingerprint differs.
# Configuration-addressed builder names share cache across worktrees. Serialize
# initialization/recreation and keep explicit recreation away from active builds.
lock_dir="${XDG_CACHE_HOME:-$HOME/.cache}/wqn-buildx"
mkdir -p "$lock_dir"
exec 9>"$lock_dir/$fingerprint.lock"
flock -x 9
if (( DEFAULT_BUILDER )); then
  APP_BUILDER=default; RT_BUILDER=default
else
  if (( ! SKIP_APP )); then ensure_builder "$APP_BUILDER"; fi
  if (( ! SKIP_REALTIME )); then ensure_builder "$RT_BUILDER"; fi
fi
step "Starting parallel build + push"
APP_PID=""
if (( ! SKIP_APP )); then
  (build_app 2>&1 | sed -u 's/^/[APP] /') &
  APP_PID=$!
fi

if (( ! SKIP_REALTIME )); then
  (
    set -o pipefail
    build_realtime 2>&1 | sed -u 's/^/[RT ] /'
  ) &
  RT_PID=$!
else
  RT_PID=""
fi

set +e
APP_RC=0
if [[ -n "$APP_PID" ]]; then wait "$APP_PID"; APP_RC=$?; fi
if [[ -n "$RT_PID" ]]; then
  wait "$RT_PID"
  RT_RC=$?
else
  RT_RC=0
fi
set -e
flock -u 9

printf '\nBuild results: app=%d realtime=%d\n' "$APP_RC" "$RT_RC"
if (( APP_RC != 0 || RT_RC != 0 )); then
  echo "ERROR: build phase failed; nothing will be deployed." >&2
  exit 1
fi

step "Both requested images were built and pushed"

if (( NO_DEPLOY )); then
  echo "Release stopped after push (--no-deploy)."
  exit 0
fi

deploy_all

printf '\n========================================\n'
printf ' WQN release complete\n'
printf ' App:      %s\n' "$APP_IMAGE"
if (( ! SKIP_REALTIME )); then
  printf ' Realtime: %s\n' "$RT_IMAGE"
fi
printf '========================================\n'
