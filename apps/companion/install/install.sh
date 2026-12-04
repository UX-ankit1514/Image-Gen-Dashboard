#!/bin/bash
# Creative Studio helper app: one-time setup on a Mac. The website shows this command, with a connect
# code of your own, under AI Connections > Sign in with ChatGPT. Paste it into Terminal:
#
#   curl -fsSL https://<site>/helper/install.sh | bash -s 'https://<site>/#123456'
#
# No admin password and no copy of the project needed. Everything goes in ~/.arnifi-companion/app:
#   creative-studio-helper.mjs        the helper, one file (it updates itself from the site on each start)
#   Creative Studio Helper.command    double-click it to start the helper by hand
#   node/                             Node.js, only when this Mac has no Node 22 or newer
# Then the helper starts in this window: it connects this Mac to the site, installs ChatGPT's tool (the
# Codex CLI) when it is missing, opens ChatGPT's own sign-in page in the browser and keeps running to
# make the images. From then on "Sign in with ChatGPT" on the website opens it by itself.
#
# ACS_PRIVATE_NODE=1 uses a private Node.js even when this Mac has one.

# Everything runs from main, so bash has read the whole script before any of it runs (curl | bash).
main() {
  set -u
  local line="${1:-${ACS_CONNECT:-}}"
  say() { printf '  %s\n' "$*"; }
  fail() { printf '\n  %s\n\n' "$*" >&2; exit 1; }

  printf '\n  Creative Studio helper: one-time setup\n  --------------------------------------\n'
  # the connect line from the website: https://<site>/#<6 digits>
  [[ "$line" =~ ^(https?://[A-Za-z0-9.-]+(:[0-9]+)?)/?#[0-9]{6}$ ]] \
    || fail "Copy the whole command from the website (AI Connections > Sign in with ChatGPT) and paste it again."
  local site="${BASH_REMATCH[1]}"
  [ "$(uname -s)" = Darwin ] || fail "This command is for a Mac. On Windows, choose Windows on the website and use that command."

  local app="$HOME/.arnifi-companion/app"
  mkdir -p "$app" || fail "Could not create $app."
  local tmp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/creative-studio-setup.XXXXXX")" || fail "Could not create a temporary folder."
  trap 'rm -rf "$tmp"' EXIT

  # ---- Node.js 22 or newer: the one this Mac has, else a private copy for the helper alone
  node_ok() {
    local v
    v="$("$1" -e 'process.stdout.write(process.versions.node.split(".")[0])' 2>/dev/null)" || return 1
    [ "${v:-0}" -ge 22 ] 2>/dev/null
  }
  local node="" n
  local found=("$app/node/bin/node")
  [ -n "${ACS_PRIVATE_NODE:-}" ] || found+=("$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node)
  for n in "${found[@]}"; do
    if [ -n "$n" ] && [ -x "$n" ] && node_ok "$n"; then node="$n"; break; fi
  done
  if [ -z "$node" ]; then
    local arch=x64 major file sum
    [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] && arch=arm64
    say "Downloading Node.js for the helper (one time)…"
    # Node 24 needs macOS 13.5 or newer; an older Mac gets Node 22
    for major in 24 22; do
      local dist="https://nodejs.org/dist/latest-v$major.x"
      curl -fsSL "$dist/SHASUMS256.txt" -o "$tmp/sums" || fail "Could not reach nodejs.org. Check your internet connection and paste the command again."
      file="$(awk -v s="-darwin-$arch.tar.gz" 'length($2) > length(s) && substr($2, length($2) - length(s) + 1) == s { print $2; exit }' "$tmp/sums")"
      sum="$(awk -v f="$file" '$2 == f { print $1; exit }' "$tmp/sums")"
      [ -n "$file" ] && [ -n "$sum" ] || fail "Could not find Node.js for this Mac on nodejs.org."
      curl -fL --progress-bar "$dist/$file" -o "$tmp/$file" || fail "The Node.js download failed. Check your internet connection and paste the command again."
      [ "$(shasum -a 256 "$tmp/$file" | awk '{ print $1 }')" = "$sum" ] || fail "The Node.js download was damaged. Paste the command again."
      rm -rf "$tmp/node" && mkdir "$tmp/node" && tar -xzf "$tmp/$file" -C "$tmp/node" --strip-components 1 || fail "Could not unpack Node.js."
      if node_ok "$tmp/node/bin/node"; then
        rm -rf "$app/node" && mv "$tmp/node" "$app/node" || fail "Could not move Node.js into $app."
        node="$app/node/bin/node"
        break
      fi
    done
    [ -n "$node" ] || fail "Node.js does not run on this Mac. Update macOS (Apple menu > System Settings > General > Software Update), then paste the command again."
  fi
  say "✓ Node.js $("$node" --version)"

  # ---- the helper itself
  curl -fsSL "$site/helper/creative-studio-helper.mjs" -o "$tmp/helper.mjs" \
    && head -c 200 "$tmp/helper.mjs" | grep -q 'creative-studio-helper bundle' \
    || fail "Could not download the helper from $site. Check your internet connection and paste the command again."
  mv -f "$tmp/helper.mjs" "$app/creative-studio-helper.mjs" || fail "Could not save the helper in $app."
  say "✓ Helper app"

  # ---- the launcher: what a double-click and the website's link start
  local launcher="$app/Creative Studio Helper.command"
  {
    echo '#!/bin/bash'
    echo "# Creative Studio helper, set up from $site. Double-click to start it; \"Sign in with ChatGPT\""
    echo '# on the website starts it too. Leave the window open while you use Creative Studio.'
    echo 'here="$(cd "$(dirname "$0")" && pwd)"'
    printf 'node=%q\n' "$node"
    echo '[ -x "$node" ] || node="$(command -v node)"'
    echo 'export PATH="$(dirname "$node"):$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"'
    echo '# the newest helper from the website on each start; the copy already here when that fails'
    printf 'site=%q\n' "$site"
    echo 'if [ -z "${ACS_NO_UPDATE:-}" ] && curl -fsSL --max-time 20 "$site/helper/creative-studio-helper.mjs" -o "$here/.update.mjs" 2>/dev/null \'
    echo '  && head -c 200 "$here/.update.mjs" | grep -q "creative-studio-helper bundle"; then'
    echo '  mv -f "$here/.update.mjs" "$here/creative-studio-helper.mjs"'
    echo 'fi'
    echo 'rm -f "$here/.update.mjs"'
    echo '"$node" "$here/creative-studio-helper.mjs" connect "$@"'
    echo 'echo'
    echo 'read -r -p "  The helper has stopped. Press Enter to close. "'
  } > "$launcher" && chmod +x "$launcher" || fail "Could not write $launcher."

  say "✓ Set up in $app"
  printf '\n  Starting the helper. Leave this window open while you use Creative Studio.\n'
  rm -rf "$tmp"
  trap - EXIT
  # questions are answered on the keyboard, not from the script coming through curl
  if { exec 3</dev/tty; } 2>/dev/null; then
    ACS_NO_UPDATE=1 exec "$launcher" "$line" --from-website <&3
  else
    ACS_NO_UPDATE=1 exec "$launcher" "$line" --from-website </dev/null
  fi
}

main "$@"
