#!/usr/bin/env bash
# Sends test ETH from the Sepolia admin wallet to the two demo customers (you run this, it moves funds).
#   bash scripts/demo-fund-sepolia.sh
# Amounts cover each customer's registration fees (0.005 ETH per car; customer 1 gets 3 cars, customer 2 gets 2)
# plus gas. The fees come back to the admin wallet, which is also the contract's treasury.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/bin:$PATH"
set -a; . "$root/contracts/.env.sepolia"; . "$root/api/.env.demo"; set +a

# MetaMask can upgrade an imported account to a "smart account" (EIP-7702); the RPC then allows only one
# transaction in flight for it. So wait for each transfer and retry if the node says the limit is reached.
send() {
  for attempt in 1 2 3 4 5 6; do
    if cast send "$1" --value "$2" --private-key "$DEPLOYER_PRIVATE_KEY" --rpc-url "$SEPOLIA_RPC_URL" > /dev/null 2> /tmp/fund-demo.err; then
      echo "sent $2 to $1"
      sleep 15
      return 0
    fi
    if grep -q "in-flight" /tmp/fund-demo.err; then echo "  waiting for the previous transaction (attempt $attempt)..."; sleep 15; else cat /tmp/fund-demo.err; return 1; fi
  done
  echo "Gave up sending to $1"; return 1
}
# Only top up a customer who has less than they need, so re-running never double-funds.
topup() {
  have="$(cast balance "$1" --rpc-url "$SEPOLIA_RPC_URL" --ether)"
  if python3 -c "import sys; sys.exit(0 if float('$have') >= float('$3') else 1)"; then
    echo "$1 already has $have ETH, skipping"
  else
    send "$1" "$2"
  fi
}
topup "$CUSTOMER_1_ADDRESS" "${AMOUNT_1:-0.016ether}" 0.015
topup "$CUSTOMER_2_ADDRESS" "${AMOUNT_2:-0.011ether}" 0.010
echo
for a in "$CUSTOMER_1_ADDRESS" "$CUSTOMER_2_ADDRESS"; do
  echo "$a  $(cast balance "$a" --rpc-url "$SEPOLIA_RPC_URL" --ether) ETH"
done
