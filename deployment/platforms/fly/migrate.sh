#!/usr/bin/env bash
# deploy-templates/fly/migrate.sh — one-shot idempotent setup for Orbin on Fly.io
# Usage: bash deploy-templates/fly/migrate.sh
# Override region:  FLY_REGION=sin bash deploy-templates/fly/migrate.sh
# Override org:     FLY_ORG=my-org bash deploy-templates/fly/migrate.sh
set -euo pipefail

REGION="${FLY_REGION:-iad}"
ORG="${FLY_ORG:-personal}"

# ── prereq check ──────────────────────────────────────────────────────────────
if ! command -v flyctl &>/dev/null; then
  echo "ERROR: flyctl not found. Install: curl -L https://fly.io/install.sh | sh" >&2
  exit 1
fi

echo "==> Using region=${REGION} org=${ORG}"

# ── create apps (idempotent) ───────────────────────────────────────────────────
echo "==> Creating apps..."
fly apps create orbin-api --org "${ORG}" 2>/dev/null || echo "  orbin-api already exists"
fly apps create orbin-ws  --org "${ORG}" 2>/dev/null || echo "  orbin-ws already exists"
fly apps create orbin-web --org "${ORG}" 2>/dev/null || echo "  orbin-web already exists"

# ── postgres cluster ───────────────────────────────────────────────────────────
echo "==> Creating Postgres cluster orbin-postgres (shared-cpu-1x, 10 GB)..."
fly postgres create \
  --name orbin-postgres \
  --region "${REGION}" \
  --vm-size shared-cpu-1x \
  --volume-size 10 \
  2>/dev/null || echo "  orbin-postgres already exists"

# ── volumes ───────────────────────────────────────────────────────────────────
echo "==> Creating volumes..."
fly volumes create orbin_api_data --app orbin-api --size 5  --region "${REGION}" 2>/dev/null \
  || echo "  orbin_api_data volume already exists (or use 'fly volumes list --app orbin-api')"
fly volumes create orbin_ws_data  --app orbin-ws  --size 1  --region "${REGION}" 2>/dev/null \
  || echo "  orbin_ws_data volume already exists"

# ── attach postgres ───────────────────────────────────────────────────────────
echo "==> Attaching Postgres to orbin-api (sets DATABASE_URL secret)..."
fly postgres attach --app orbin-api orbin-postgres 2>/dev/null \
  || echo "  DATABASE_URL already set on orbin-api"

echo "==> Attaching Postgres to orbin-ws (sets DATABASE_URL secret)..."
fly postgres attach --app orbin-ws orbin-postgres 2>/dev/null \
  || echo "  DATABASE_URL already set on orbin-ws"

# ── pgvector extensions ────────────────────────────────────────────────────────
echo "==> Enabling pgvector, pg_trgm, pgcrypto on orbin-postgres..."
echo "CREATE EXTENSION IF NOT EXISTS vector; \
CREATE EXTENSION IF NOT EXISTS pg_trgm; \
CREATE EXTENSION IF NOT EXISTS pgcrypto;" \
  | fly postgres connect --app orbin-postgres

# ── generate secrets ───────────────────────────────────────────────────────────
echo "==> Generating secrets..."
JWT_SECRET="$(openssl rand -hex 32)"
ENCRYPTION_KEY="$(openssl rand -hex 32)"
INTERNAL_SECRET="$(openssl rand -hex 32)"
ORBIN_KEK="$(openssl rand -base64 32)"
INSTALL_BOOTSTRAP_TOKEN="$(openssl rand -hex 32)"
# GNU date (-d) used here; on macOS use: date -u -v+24H +%Y-%m-%dT%H:%M:%SZ
INSTALL_BOOTSTRAP_TOKEN_EXPIRES_AT="$(date -u -d '+24 hours' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null \
  || date -u -v+24H +%Y-%m-%dT%H:%M:%SZ)"

# ── set secrets on api ────────────────────────────────────────────────────────
echo "==> Setting required secrets on orbin-api..."
fly secrets set --app orbin-api \
  JWT_SECRET="${JWT_SECRET}" \
  ENCRYPTION_KEY="${ENCRYPTION_KEY}" \
  INTERNAL_SECRET="${INTERNAL_SECRET}" \
  ORBIN_KEK="${ORBIN_KEK}" \
  INSTALL_BOOTSTRAP_TOKEN="${INSTALL_BOOTSTRAP_TOKEN}" \
  INSTALL_BOOTSTRAP_TOKEN_EXPIRES_AT="${INSTALL_BOOTSTRAP_TOKEN_EXPIRES_AT}" \
  NEXT_PUBLIC_API_URL="https://orbin-web.fly.dev/api" \
  NEXT_PUBLIC_WS_URL="wss://orbin-web.fly.dev/ws" \
  NEXT_PUBLIC_APP_URL="https://orbin-web.fly.dev" \
  CORS_ORIGINS="https://orbin-web.fly.dev"

# ── mirror shared secrets to ws ───────────────────────────────────────────────
# Fly does not expose secret values across apps — copy them explicitly.
echo "==> Mirroring JWT_SECRET + INTERNAL_SECRET to orbin-ws..."
fly secrets set --app orbin-ws \
  JWT_SECRET="${JWT_SECRET}" \
  INTERNAL_SECRET="${INTERNAL_SECRET}"

# ── print bootstrap token info ────────────────────────────────────────────────
echo ""
echo "==> Bootstrap token info (save these somewhere safe):"
echo "    INSTALL_BOOTSTRAP_TOKEN         = ${INSTALL_BOOTSTRAP_TOKEN}"
echo "    INSTALL_BOOTSTRAP_TOKEN_EXPIRES_AT = ${INSTALL_BOOTSTRAP_TOKEN_EXPIRES_AT}"
echo ""
echo "    Present this token at /auth/register to receive platform-owner role."
echo "    It expires in 24 hours. Re-generate if needed:"
echo "    fly secrets set --app orbin-api INSTALL_BOOTSTRAP_TOKEN=\$(openssl rand -hex 32) \\"
echo "      INSTALL_BOOTSTRAP_TOKEN_EXPIRES_AT=\$(date -u -d '+24 hours' +%Y-%m-%dT%H:%M:%SZ)"
echo ""

# ── optional AI provider keys reminder ────────────────────────────────────────
echo "==> Optional: set one or more AI provider keys on orbin-api:"
echo "    fly secrets set --app orbin-api OPENAI_API_KEY=sk-..."
echo "    fly secrets set --app orbin-api ANTHROPIC_API_KEY=sk-ant-..."
echo "    fly secrets set --app orbin-api GEMINI_API_KEY=..."
echo "    fly secrets set --app orbin-api OPENROUTER_API_KEY=..."
echo "    fly secrets set --app orbin-api TOGETHER_API_KEY=..."
echo "    fly secrets set --app orbin-api FIREWORKS_API_KEY=..."
echo "    fly secrets set --app orbin-api OPENCODE_ZEN_API_KEY=..."
echo "    fly secrets set --app orbin-api GROQ_API_KEY=..."
echo "    fly secrets set --app orbin-api CEREBRAS_API_KEY=..."
echo "    fly secrets set --app orbin-api DEEPSEEK_API_KEY=..."
echo "    fly secrets set --app orbin-api MISTRAL_API_KEY=..."
echo "    fly secrets set --app orbin-api COHERE_API_KEY=..."
echo "    fly secrets set --app orbin-api XAI_API_KEY=..."
echo "    fly secrets set --app orbin-api PERPLEXITY_API_KEY=..."
echo "    fly secrets set --app orbin-api DEEPINFRA_API_KEY=..."
echo "    fly secrets set --app orbin-api NVIDIA_API_KEY=..."
echo "    fly secrets set --app orbin-api MINIMAX_API_KEY=..."
echo "    fly secrets set --app orbin-api MOONSHOT_API_KEY=..."
echo "    fly secrets set --app orbin-api ZHIPU_API_KEY=..."
echo ""
echo "==> Setup complete. Now deploy:"
echo "    fly deploy --app orbin-api --config deploy-templates/fly/api.toml"
echo "    fly deploy --app orbin-ws  --config deploy-templates/fly/ws.toml"
echo "    fly deploy --app orbin-web --config deploy-templates/fly/web.toml"
echo ""
echo "See deploy-templates/fly/DEPLOY.md for full operator instructions."
