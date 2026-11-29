export WEBGIS_NO_AUTOINSTALL=1

alias e="cd ~/e"
alias ej="cd ~/e/arcgis-js-api"
alias ej2="cd ~/e/arcgis-js-api.2"
alias ej3="cd ~/e/arcgis-js-api.3"
alias ec="cd ~/e/calcite-design-system/packages/components/src/components"
alias ec2="cd ~/e/calcite-design-system-2/packages/components/src/components"

# If I am working on multiple branches at once, or want to quickly test
# something, it is convenient to have multiple cloned instances, rather
# than have to stash, stop build watchers, switch branch, install dependencies,
# build all monorepo packages, and then back
function w() {
  if [[ $# -eq 0 && -t 0 ]]; then
    cdawc ""
  else
    /usr/bin/w "$@"
  fi
}
alias w1="cd ~/1"
alias w2="cd ~/2"
alias ww="cd ~/2"
alias w3="cd ~/3"
alias w4="cd ~/4"
alias w5="cd ~/5"
alias w6="cd ~/6"
alias w7="cd ~/7"
alias wv="cd /Volumes/v/1"

function cdawc() {
  local subpath=$1
  local basepath

  if [[ $PWD =~ "^(($HOME|/Volumes/v)/[0-9]+)(/.*)?$" ]]; then
    basepath=${match[1]}
  else
    basepath="$HOME/1"
  fi

  cd "${basepath:-$MATCH}/${subpath}" || echo "Directory not found: ${basepath}/$subpath"
}

function wm() {
  cdawc "packages/map-packages/map-components"
}
function ws() {
  cdawc "packages/support-packages"
}
function wl() {
  cdawc "packages/support-packages/lit-compiler"
}
function wll() {
  cdawc "packages/support-packages/lit"
}
function wc() {
  if [[ $# -eq 0 && -t 0 ]]; then
    cdawc "packages/coding-packages/coding-components"
  else
    /usr/bin/wc "$@"
  fi
}
function wto() {
  cdawc "packages/support-packages/toolkit"
}
function wsn() {
  cdawc "packages/support-packages/node-toolkit"
}
function wb() {
  cdawc "packages/ba-packages/ba-components"
}
function wa() {
  cdawc "packages/support-packages/api-extractor"
}
function waip() {
  cdawc "packages/ai-packages/ai-playground"
}
function wsc() {
  cdawc "packages/support-packages/monorepo-cli"
}
function wsm() {
  cdawc "packages/support-packages/monorepo-config"
}
function wst() {
  cdawc "packages/support-packages/monorepo-toolkit"
}
function wso() {
  cdawc "packages/support-packages/codemod"
}
function wp() {
  cdawc "packages/support-packages/prettier-config"
}
function we() {
  cdawc "packages/support-packages/eslint-config"
}
function wtt() {
  cdawc "packages/test-packages"
}
function wt() {
  cdawc "packages/test-packages/lit-test-components"
}
function wtc() {
  cdawc "packages/test-packages/lit-package-consumer"
}
function wch() {
  cdawc "packages/charts-packages/charts-components"
}
function wd() {
  cdawc "packages/docs/app"
}
function wdd() {
  cdawc "packages/docs/project/docs"
}
function wdm() {
  cdawc "packages/docs/project-mcp"
}
function wco() {
  cdawc "packages/common-packages/common-components"
}
function wj() {
  cdawc "packages/core-packages/core"
}
function wai() {
  cdawc "packages/ai-packages/ai-components"
}
function wi() {
  cdawc "packages/imagery-packages/imagery-components"
}
function wmc() {
  cdawc "packages/map-config-packages/map-config-components"
}
function wpo() {
  cdawc "packages/portal-packages/portal-components"
}
function wmb() {
  cdawc "packages/map-packages/embeddable-components"
}
