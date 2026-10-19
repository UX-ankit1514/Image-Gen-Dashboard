#!/bin/bash
# Run by "Creative Studio Helper.app" when the website opens a creative-studio:// link (or when the app
# itself is opened): starts the helper in a new Terminal window, with that link.
# A throwaway .command file carries the link, so Terminal needs no extra permission to run it.
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
link="${1:-}"
# only the website's own link shape: letters, digits, - _ and /, nothing a shell could act on
if [ -n "$link" ] && ! [[ "$link" =~ ^creative-studio://[A-Za-z0-9/_-]*$ ]]; then exit 1; fi
tmp="$(mktemp -d "${TMPDIR:-/tmp}/creative-studio.XXXXXX")" || exit 1
cmd="$tmp/Creative Studio Helper.command"
{
  echo '#!/bin/bash'
  printf 'rm -rf %q\n' "$tmp"
  printf 'exec %q' "$repo/Creative Studio Helper.command"
  [ -n "$link" ] && printf ' %q' "$link"
  echo
} > "$cmd"
chmod +x "$cmd"
open -a Terminal "$cmd"
