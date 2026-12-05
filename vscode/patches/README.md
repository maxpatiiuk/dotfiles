# Local VS Code web patches

Proxy the VS Code update service to apply patches.

Patches are defined in [src/patches/](./src/patches).

The service currently handles only `server-darwin-arm64-web/stable`.

## Try an isolated instance

From this directory, install dependencies and start the update service:

```sh
rm -rf "$HOME/.cache/vscode-patches-defaults-v1" "$HOME/.cache/vscode-patches-defaults-v1-portable"
npm ci --ignore-scripts
npm start -- --port 48008 --data-dir "$HOME/.cache/vscode-patches-defaults-v1"
```

In another terminal, create a separate portable profile and start the launcher:

```sh
mkdir -p "$HOME/.cache/vscode-patches-defaults-v1-portable"
VSCODE_PORTABLE="$HOME/.cache/vscode-patches-defaults-v1-portable" \
  VSCODE_CLI_UPDATE_URL=http://127.0.0.1:48008 \
  "$HOME/Documents/code/Code.app/Contents/Resources/app/bin/code-tunnel" serve-web \
  --host 127.0.0.1 --port 48007 \
  --cli-data-dir "$HOME/.cache/vscode-patches-defaults-v1-cli" \
  --server-data-dir "$HOME/.cache/vscode-patches-defaults-v1-server" \
  --accept-server-license-terms
```

Check `http://127.0.0.1:48008/status` and the service's terminal for preparation
failures. An unavailable or incompatible new release returns an error, rather
than offering VS Code update. Failures are also reported in
`~/d/🟥 vscode-patch.md`.

## Development

```sh
npm test
npm run typecheck
```
