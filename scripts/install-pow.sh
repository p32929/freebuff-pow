#!/usr/bin/env bash
# Installs this fork as `freebuff-pow`, beside (not over) the npm `freebuff`:
#   curl -fsSL https://raw.githubusercontent.com/p32929/freebuff-pow/main/scripts/install-pow.sh | bash
# Needs git and bun. Run it again to update. FREEBUFF_POW_DIR (the clone,
# default ~/.freebuff-pow) and FREEBUFF_POW_BIN (default ~/.local/bin) move it.
set -euo pipefail

dir="${FREEBUFF_POW_DIR:-$HOME/.freebuff-pow}"
bin="${FREEBUFF_POW_BIN:-$HOME/.local/bin}"
repo="https://github.com/p32929/freebuff-pow.git"

if [ -d "$dir/.git" ]; then
  git -C "$dir" pull --ff-only
else
  git clone --depth 1 "$repo" "$dir"
fi
cd "$dir"
bun install

# The release build's public client settings (the same ones the official
# binary carries); no secret is among them.
export NEXT_PUBLIC_CB_ENVIRONMENT=prod
export NEXT_PUBLIC_CODEBUFF_APP_URL=https://www.codebuff.com
export NEXT_PUBLIC_FREEBUFF_APP_URL=https://freebuff.com
export NEXT_PUBLIC_SUPPORT_EMAIL=support@codebuff.com
export NEXT_PUBLIC_POSTHOG_API_KEY=none
export NEXT_PUBLIC_POSTHOG_HOST_URL=https://us.i.posthog.com
export NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=none
export NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL=https://billing.stripe.com/p/login/cN22bea8W6Ra2is144
export NEXT_PUBLIC_WEB_PORT=3000
bun freebuff/cli/build.ts "0.0.0-pow.$(git rev-parse --short HEAD)"

mkdir -p "$bin"
# Its own settings and sign-in: a locally built binary keeps its token in
# the credentials file, where the npm freebuff keeps it in the Keychain, so
# sharing ~/.config/manicode would have each undo the other's sign-in.
printf '#!/bin/sh\n: "${FREEBUFF_CONFIG_DIR:=$HOME/.config/freebuff-pow}"\nexport FREEBUFF_CONFIG_DIR\nexec "%s/cli/bin/freebuff" "$@"\n' "$dir" > "$bin/freebuff-pow"
chmod +x "$bin/freebuff-pow"
echo "Installed: $bin/freebuff-pow (sign in once with: freebuff-pow login)"
