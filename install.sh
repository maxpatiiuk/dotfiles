echo 🔴 WARNING!
echo 🔴 Read the contents of this file carefully before running it

# Use strict error checking
set -ue

PWD="${HOME}/g/dotfiles"

# If system is not Darwin, exit with code 1:
if [ "$(uname 2> /dev/null)" != "Darwin" ]; then
  echo 🔴 This install script works only on macOS.
  echo 🔴 Modifications may be required to make it work on other platforms.
  exit 1
fi

echo 🔵 Install xcode Developer Tools
xcode-select --install

echo 🔵 Install Homebrew
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew update
brew doctor
brew tap homebrew/cask-versions

echo 🔵 Install Homebrew Formulae and Casks
brew install curl
brew install wget
brew install git
brew install git-lfs
# And manually update to 24 in scripts/weekly.sh
brew install node24
brew install neovim
brew install ffmpeg
brew install gnupg
brew install pinentry-mac
brew install coreutils
brew install grep
brew install openssh
brew install screen
brew install yt-dlp
brew install awk
brew install macos-trash
brew install gh
brew install rustup
brew install python
# Used by Copilot
brew install ripgrep
brew install --cask iterm2
# WARNING: this would install an Intel version of Docker
brew install --cask docker
# NOTE: at one point browser integration was only available in the
# App Store version of bitwarden - check if that is still the case
brew install --cask bitwarden
brew install --cask google-chrome-beta
brew install --cask firefox-developer-edition
brew install --cask visual-studio-code
brew install --cask vlc
brew install --cask obs
brew install --cask surfshark
brew install --cask zoom
brew install --cask vnc-viewer
brew install --cask transmission
brew install --cask raycast

echo 🔵 Install pnpm
npm install --global pnpm

# Set macOS defaults
"${PWD}./macos.sh"

# For silicon macs
PINETRY_LOCATION="/opt/homebrew/bin/pinentry-mac"

# For Intel macs
# PINETRY_LOCATION="/usr/local/bin/pinentry-mac"

echo 🔵 Adding shortcut for Downloads directory
ln -s "${HOME}/Downloads" "${HOME}/d"

echo 🔵 Creating directories
mkdir -p "${HOME}/g"
mkdir -p "${HOME}/j"

echo 🔵 Cloning Git repos
(
  cd "${HOME}/g"
  git clone https://github.com/specify/specify7.git
  git clone https://github.com/maxpatiiuk/dir-explorer.git
  git clone https://github.com/specify/specify-tools.git
  git clone https://github.com/maxpatiiuk/custom-new-tab-page.git
  git clone https://github.com/maxpatiiuk/code-share.git
  git clone https://github.com/maxpatiiuk/dotfiles.git
)
(
  cd "${HOME}/j"
  git clone https://github.com/maxpatiiuk/max.patii.uk.git
  git clone https://github.com/maxpatiiuk/text-hoarder.git
)

echo 🔵 Configure GNU PGP
mkdir -p ~/.gnupg
echo 'use-agent' > ~/.gnupg/gpg.conf
chmod -R 700 ~/.gnupg
echo 🔵 "pinentry-program ${PINETRY_LOCATION}" >> ~/.gnupg/gpg-agent.conf
killall gpg-agent

echo 🔵 Installing Rust
rustup default stable

echo 🔵 Install global Python dependencies
pip install wheel

echo 🔵 Installing other ZSH plugins
git clone --depth=1 https://github.com/zsh-users/zsh-autosuggestions ${PWD}/zsh/custom/plugins/zsh-autosuggestions
git clone --depth=1 https://github.com/jeffreytse/zsh-vi-mode "${PWD}/zsh/custom/plugins/zsh-vi-mode"

echo 🔵 Replacing the default Git Config
ln -sf "${PWD}/git/.gitconfig" "${HOME}"

echo 🔵 Configuring Vim
mkdir -p "${HOME}/.vim/undo"
mkdir -p "${HOME}/.vim/backups"
mkdir -p "${HOME}/.vim/swaps"
ln -sf "${PWD}/vim/.vimrc" "${HOME}"
ln -sf "${PWD}/vim/spell" "${HOME}/.vim/"

echo 🔵 Linking misc files
ln -sf "${PWD}/zsh/.zshenv" "${HOME}"
ln -sf "${PWD}/zsh/.screenrc" "${HOME}"
sudo mkdir -p "/etc/docker/"
sudo ln -sf "${PWD}/docker/daemon.json" "/etc/docker/"

echo 🔵 Hard linking common files from \`code-share\`
ln "${HOME}/g/code-share/misc/images/mambo.jpg" "${HOME}/Documents/"
ln "${HOME}/g/code-share/misc/images/max_patiiuk_old.jpg" "${HOME}/Documents/"
ln "${HOME}/g/code-share/misc/images/max_patiiuk_1x1.jpg" "${HOME}/Documents/"
ln "${HOME}/g/code-share/misc/images/max_patiiuk.jpg" "${HOME}/Documents/"
ln "${HOME}/g/code-share/misc/images/wolf.jpg" "${HOME}/Documents/"

echo 🔵 Initializing Dir Explorer
(
  cd "${HOME}/g/dir-explorer"
  cargo build --release
)

echo 🔵 Initializing Text Hoarder
(
  cd "${HOME}/j/text-hoarder"
  npm i
)

echo 🔵 Linking launchctl .plist file
mkdir -p ~/Library/LaunchAgents/
ln -sf "${PWD}/scripts/uk.patii.max.task.plist" "${HOME}/Library/LaunchAgents/"
launchctl bootout "gui/$(id -u)" "${HOME}/Library/LaunchAgents/uk.patii.max.task.plist" 2>/dev/null || true
launchctl enable "gui/$(id -u)/uk.patii.max.task"
launchctl bootstrap "gui/$(id -u)" "${HOME}/Library/LaunchAgents/uk.patii.max.task.plist"

echo "Installing daily mind sync LaunchAgent"
plutil -lint "${PWD}/scripts/sync-mind/uk.patii.max.sync-mind.plist"
ln -sf "${PWD}/scripts/sync-mind/uk.patii.max.sync-mind.plist" "${HOME}/Library/LaunchAgents/"
launchctl bootout "gui/$(id -u)/uk.patii.max.sync-mind" 2>/dev/null || true
launchctl enable "gui/$(id -u)/uk.patii.max.sync-mind"
launchctl bootstrap "gui/$(id -u)" "${HOME}/Library/LaunchAgents/uk.patii.max.sync-mind.plist"

echo "Linking Copilot user instructions"
mkdir -p "${HOME}/.copilot"
ln -s "${PWD}/copilot/copilot-instructions.md" "${HOME}/.copilot/copilot-instructions.md"

# I'm opening VSCode on the web
echo 🔵 Linking VS Code web server launchctl .plist file
mkdir -p ~/Library/LaunchAgents/
plutil -lint ~/g/dotfiles/scripts/uk.patii.max.vscode-serve-web.plist
ln -sf ~/g/dotfiles/scripts/uk.patii.max.vscode-serve-web.plist ~/Library/LaunchAgents/
launchctl bootout "gui/$(id -u)/uk.patii.max.vscode-serve-web" 2>/dev/null || true
launchctl enable "gui/$(id -u)/uk.patii.max.vscode-serve-web"
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/uk.patii.max.vscode-serve-web.plist

if [ "${USER}" = "mak13180" ]; then
  # Run as root
  sudo ln -sf "${PWD}/scripts/killnessus/uk.patii.max.killnessus.plist" "/Library/LaunchDaemons/"
  sudo chown root:wheel /Library/LaunchDaemons/uk.patii.max.killnessus.plist
  sudo chmod 644 /Library/LaunchDaemons/uk.patii.max.killnessus.plist
  sudo launchctl bootout system /Library/LaunchDaemons/uk.patii.max.killnessus.plist 2>/dev/null || true
  sudo launchctl enable system/uk.patii.max.killnessus
  sudo launchctl bootstrap system /Library/LaunchDaemons/uk.patii.max.killnessus.plist
fi

echo 🔵 Update VS Code Icon
mv "/Applications/Visual Studio Code.app/Contents/Resources/Code.icns" "/Applications/Visual Studio Code.app/Contents/Resources/Code_original.icns"
cp "./vscode/icon.icns" "/Applications/Visual Studio Code.app/Contents/Resources/Code.icns"

echo 🔴 \#\#\# Private part \#\#\#
echo 🔴 This relies on a private \`maxpatiiuk/private-dotfiles\` repository
echo 🔴 You should comment out this part or replace it with your own
echo 🔴 private repository

(
  cd "${HOME}/g/"
  git clone https://github.com/maxpatiiuk/private-dotfiles.git
  cd private-dotfiles
  ./install.sh
)