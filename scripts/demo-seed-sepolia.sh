#!/usr/bin/env bash
# Registers the five demo cars on the hosted site (apply, approve on-chain, pay the fee), for two demo customers.
# Run after funding the customers (scripts/demo-fund-sepolia.sh). Safe to run again: it resumes where it stopped.
#   bash scripts/demo-seed-sepolia.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:$PATH"
set -a
. "$root/contracts/.env.sepolia"; . "$root/api/.env.production"; . "$root/api/.env.demo"
set +a
cd "$root/api"
API_URL="${API_URL:-https://autonova-blue.vercel.app}" \
RPC_URL="$SEPOLIA_RPC_URL" \
ADMIN_KEY="$DEPLOYER_PRIVATE_KEY" \
STAFF_EMAIL="$HOSTED_ADMIN_EMAIL" STAFF_PASSWORD="$HOSTED_ADMIN_PASSWORD" \
CUSTOMER_1_KEY="$CUSTOMER_1_KEY" CUSTOMER_2_KEY="$CUSTOMER_2_KEY" CUSTOMER_PASSWORD="$CUSTOMER_PASSWORD" \
  npx tsx scripts/demo-seed.ts
