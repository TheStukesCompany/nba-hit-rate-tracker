#!/usr/bin/env bash
set -euo pipefail

# Sync Ball Up Top environment variables from .env (or shell env) to Netlify.
# Usage:
#   ./scripts/sync-netlify-env.sh [--dry-run] [--env-file path/to/.env]

SITE_ID="${NETLIFY_SITE_ID:-e0807179-06aa-4526-974b-855f1ab6df92}"
ENV_FILE=".env"
DRY_RUN=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --env-file)
      ENV_FILE="${2:-}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--dry-run] [--env-file path/to/.env]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -f "$ENV_FILE" ]]; then
  echo "Loading environment variables from $ENV_FILE"
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
else
  echo "No $ENV_FILE found; reading from current shell environment."
fi

REQUIRED_VARS=(
  SUPABASE_URL
  SUPABASE_ANON_KEY
  SUPABASE_SERVICE_ROLE_KEY
  STRIPE_SECRET_KEY
  STRIPE_WEBHOOK_SECRET
  STRIPE_PRO_PRICE_ID
  SYNC_SECRET
  SITE_URL
)

OPTIONAL_VARS=(
  BALLDONTLIE_API_KEY
  ODDS_API_KEY
  STRIPE_PRO_ANNUAL_PRICE_ID
  STRIPE_SHARP_PRICE_ID
  AFFILIATE_DK_URL
  AFFILIATE_FD_URL
  AFFILIATE_PP_URL
  AFFILIATE_UD_URL
  ERROR_WEBHOOK_URL
  PLAUSIBLE_DOMAIN
  GA_MEASUREMENT_ID
)

ALL_VARS=("${REQUIRED_VARS[@]}" "${OPTIONAL_VARS[@]}")

missing_required=()
for key in "${REQUIRED_VARS[@]}"; do
  if [[ -z "${!key:-}" ]]; then
    missing_required+=("$key")
  fi
done

if [[ ${#missing_required[@]} -gt 0 ]]; then
  echo "WARNING: Missing required production variables:" >&2
  for key in "${missing_required[@]}"; do
    echo "  - $key" >&2
  done
  if [[ "$DRY_RUN" == "false" ]]; then
    echo "Aborting live sync. Fill in required vars or pass --dry-run to preview." >&2
    exit 1
  fi
fi

# Warn if affiliate URLs are still bare homepage placeholders (netlify/functions/config.mjs:18-23)
check_placeholder() {
  local key="$1"
  local placeholder="$2"
  local val="${!key:-}"
  if [[ -z "$val" || "$val" == "$placeholder" ]]; then
    echo "WARNING: $key is unset or still set to placeholder ($placeholder)" >&2
  fi
}

check_placeholder "AFFILIATE_DK_URL" "https://sportsbook.draftkings.com/"
check_placeholder "AFFILIATE_FD_URL" "https://sportsbook.fanduel.com/"
check_placeholder "AFFILIATE_PP_URL" "https://app.prizepicks.com/"
check_placeholder "AFFILIATE_UD_URL" "https://underdogfantasy.com/"

if [[ "$DRY_RUN" == "false" ]]; then
  if ! command -v netlify >/dev/null 2>&1; then
    echo "ERROR: netlify CLI is not installed. Run: npm install -g netlify-cli" >&2
    exit 1
  fi
  if [[ -z "${NETLIFY_AUTH_TOKEN:-}" ]] && ! netlify status >/dev/null 2>&1; then
    echo "ERROR: Netlify CLI is not authenticated. Run 'netlify login' or export NETLIFY_AUTH_TOKEN." >&2
    exit 1
  fi
fi

mask_val() {
  local v="$1"
  local len=${#v}
  if (( len <= 8 )); then
    printf '%s' "****"
  else
    printf '%s...%s' "${v:0:4}" "${v: -4}"
  fi
}

synced=0
skipped=0

for key in "${ALL_VARS[@]}"; do
  val="${!key:-}"
  if [[ -z "$val" ]]; then
    echo "SKIP  $key (empty)"
    ((skipped++)) || true
    continue
  fi

  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY   $key=$(mask_val "$val")"
  else
    netlify env:set "$key" "$val" --site "$SITE_ID" >/dev/null
    echo "SET   $key=$(mask_val "$val")"
  fi
  ((synced++)) || true
done

echo ""
echo "Summary: $synced variable(s) processed, $skipped skipped (siteId=$SITE_ID, dryRun=$DRY_RUN)."
