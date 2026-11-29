#!/usr/bin/env bash
# Sends test ETH from the Sepolia admin wallet to the two demo customers (you run this, it moves funds).
#   bash scripts/demo-fund-sepolia.sh
# Amounts cover each customer's registration fees (0.005 ETH per car; customer 1 gets 3 cars, customer 2 gets 2)
# plus gas. The fees come back to the admin wallet, which is also the contract's treasury.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/bin:$PATH"
set -a; . "$root/contracts/.env.sepolia"; . "$root/api/.env.demo"; set +a

send() {
  cast send "$1" --value "$2" --private-key "$DEPLOYER_PRIVATE_KEY" --rpc-url "$SEPOLIA_RPC_URL" > /dev/null
  echo "sent $2 to $1"
}
send "$CUSTOMER_1_ADDRESS" "${AMOUNT_1:-0.016ether}"
send "$CUSTOMER_2_ADDRESS" "${AMOUNT_2:-0.011ether}"
echo
for a in "$CUSTOMER_1_ADDRESS" "$CUSTOMER_2_ADDRESS"; do
  echo "$a  $(cast balance "$a" --rpc-url "$SEPOLIA_RPC_URL" --ether) ETH"
done
