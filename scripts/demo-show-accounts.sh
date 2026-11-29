#!/usr/bin/env bash
# Prints the three hosted demo accounts and what to paste into MetaMask (Import account > Private key).
#   bash scripts/demo-show-accounts.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/bin:$PATH"
set -a; . "$root/contracts/.env.sepolia"; . "$root/api/.env.production"; . "$root/api/.env.demo"; set +a
admin_address="$(cast wallet address --private-key "$DEPLOYER_PRIVATE_KEY")"
cat <<OUT

1) Hosted Admin       $admin_address
   website login      $HOSTED_ADMIN_EMAIL  /  $HOSTED_ADMIN_PASSWORD
   MetaMask key       $DEPLOYER_PRIVATE_KEY

2) Customer 1         $CUSTOMER_1_ADDRESS
   website login      $CUSTOMER_1_EMAIL  /  $CUSTOMER_PASSWORD   (or just connect the wallet)
   MetaMask key       $CUSTOMER_1_KEY

3) Customer 2         $CUSTOMER_2_ADDRESS
   website login      $CUSTOMER_2_EMAIL  /  $CUSTOMER_PASSWORD   (or just connect the wallet)
   MetaMask key       $CUSTOMER_2_KEY

OUT
