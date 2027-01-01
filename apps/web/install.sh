#!/bin/sh
# Install Fabric for this user only: curl -fsSL SITE/install.sh | sh
# It puts the program in ~/.local/share/fabric and an icon among the applications. To remove it, delete that
# folder, ~/.local/bin/fabric, and the icon. Notebooks that were shared stay in each project's folder.
set -eu
main() {
  site="${FABRIC_SITE:-__SITE__}"
  home="${XDG_DATA_HOME:-$HOME/.local/share}/fabric"
  node_version=v22.23.4
  mkdir -p "$home" "$HOME/.local/bin" "$HOME/Fabric"
  new_enough() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=18?0:1)' 2>/dev/null; }
  node=$(command -v node || true)
  if [ -z "$node" ] || ! new_enough "$node" || ! command -v npm >/dev/null; then
    node="$home/node/bin/node"
    if [ ! -x "$node" ] || ! new_enough "$node"; then
      case "$(uname -s)-$(uname -m)" in
        Linux-x86_64) kind=linux-x64 ;; Linux-aarch64) kind=linux-arm64 ;;
        Darwin-arm64) kind=darwin-arm64 ;; Darwin-x86_64) kind=darwin-x64 ;;
        *) echo "Fabric needs Linux or macOS. Use the web version: $site" >&2; exit 1 ;;
      esac
      echo "Getting Node.js $node_version from nodejs.org..."
      name="node-$node_version-$kind.tar.gz"
      temp=$(mktemp -d); trap 'rm -rf "$temp"' EXIT
      curl -fsSL "https://nodejs.org/dist/$node_version/$name" -o "$temp/$name"
      curl -fsSL "https://nodejs.org/dist/$node_version/SHASUMS256.txt" | grep " $name\$" > "$temp/sums"
      (cd "$temp" && if command -v sha256sum >/dev/null; then sha256sum -c sums; else shasum -a 256 -c sums; fi) >/dev/null
      mkdir -p "$home/node"
      tar -xzf "$temp/$name" -C "$home/node" --strip-components 1
    fi
  fi
  PATH="$(dirname "$node"):$PATH"; export PATH
  echo "Installing Fabric..."
  npm install --prefix "$home/app" --ignore-scripts --no-audit --no-fund --loglevel error "$site/fabric-cli.tgz" >/dev/null
  # Opened again while it runs, Fabric shows the window that is already there.
  cat > "$home/fabric" <<RUN
#!/bin/sh
exec "$node" "$home/app/node_modules/@fabric/cli/dist/cli.js" "\$@"
RUN
  chmod +x "$home/fabric"
  # The command too, unless another program already has that name.
  command="$HOME/.local/bin/fabric"
  if [ ! -e "$command" ] || [ "$(readlink "$command")" = "$home/fabric" ]; then ln -sf "$home/fabric" "$command"; fi
  if [ "$(uname -s)" = Darwin ]; then
    app="$HOME/Applications/Fabric.app/Contents/MacOS"
    mkdir -p "$app"
    printf '#!/bin/sh\nexec "%s" open\n' "$home/fabric" > "$app/Fabric"
    chmod +x "$app/Fabric"
    where="Applications, in your user's folder"
  else
    apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
    mkdir -p "$apps"
    printf '[Desktop Entry]\nType=Application\nName=Fabric\nComment=Your AI agents, working on one document\nExec="%s" open\nIcon=accessories-text-editor\nTerminal=false\nCategories=Office;\n' "$home/fabric" > "$apps/fabric.desktop"
    where="your applications menu"
  fi
  echo "Done. Fabric is in $where."
  if [ -z "${FABRIC_NO_OPEN:-}" ]; then echo "Opening it now. Press Ctrl+C here to stop it."; cd "$HOME"; exec "$home/fabric" open; fi
}
main
