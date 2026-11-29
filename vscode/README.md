# VS Code

[Custom VSCode css styles](https://github.com/maxpatiiuk/code-share/blob/main/javascript/projects/web-refiner/scripts/vscode.dev/common.css)

## Web Server

I run VS Code from the browser. It is functionally identical. I prefer it is
Chrome tabs are less messy than macOS spaces, and give me more control:

- no transition animation
- can have a browser extension arrange them for me or custom shortcut to go to a
  precise tab

[A blog post about it](https://max.patii.uk/articles/google-chrome-is-my-window-manager/).

The web server is using a VSCode release server proxy that applies AST-based
transformations defined in [patches/](./patches/) to each new VS Code release.

### Setup

[The LaunchAgent](../scripts/uk.patii.max.vscode-serve-web.plist) runs
`code serve-web` on port `48000` at login.

The [patch service LaunchAgent](../scripts/uk.patii.max.vscode-patches.plist)
supplies patched releases on loopback port `48010`.

Install dependencies in [patch package](./patches/).

Create the connection token once and restrict access to it.

```sh
openssl rand -hex 24 > ~/.ssh/vscode-serve-web-token
chmod 600 ~/.ssh/vscode-serve-web-token
```

> Tip:
>
> Instead of opening `localhost:PORT` in your browser, open
> `vscode.localhost:PORT`.
>
> `ANYTHING.localhost` is a special domain that operating systems alias to
> `localhost`. This provides a more readable address, and permits you to write
> browser extensions that target only `vscode.localhost` and `vscode.dev`.

### Install Or Reload

[The installer](../install.sh) installs and starts both agents. To activate them
or apply changed patches:

```sh
npm --prefix ~/g/dotfiles/vscode/patches run activate
```

Run this from a terminal **outside** VS Code (such as Terminal.app or iTerm)
when there are no active Copilot chats. Do not run it from a VS Code integrated
terminal as this kills all VS Code-spawned processes.

It prepares and validates the release, updates the LaunchAgents, clears the
cached web server, and restarts both services.

Then, reload vscode browser tabs with cache bypass and check for
`[LocalPatches] Copilot remote reconnect enabled: continuous transient retries`
in DevTools.

### Inspect

Follow output and errors:

```sh
tail -n 100 -f ~/.local/state/vscode-serve-web.log ~/.local/state/vscode-serve-web.error.log
tail -n 100 -f ~/.local/state/vscode-patches.log ~/.local/state/vscode-patches.error.log
```

Show the process state, PID, and last exit code:

```sh
launchctl print "gui/$(id -u)/uk.patii.max.vscode-serve-web"
```

Patch service and activation failures are appended to `~/d/🟥 vscode-patch.md`.
The file is created only on failure; remove it after reviewing. Logs are
appended and are not automatically rotated.

### Stop

Stop without disabling on future logins:

```sh
launchctl bootout "gui/$(id -u)/uk.patii.max.vscode-serve-web"
```

(use `bootstrap` to reverse)

Prevent automatic loading:

```sh
launchctl disable "gui/$(id -u)/uk.patii.max.vscode-serve-web"
```

(do `enable` to reverse)

### Restart

Restart a loaded agent:

```sh
launchctl kickstart -k "gui/$(id -u)/uk.patii.max.vscode-serve-web"
```
