#!/usr/bin/env bash
# Provision only a disposable GitHub-hosted Linux runner. Keep normal-user
# execution, namespace isolation, memory bounds and all kernel policy intact.
set -euo pipefail
test "$GITHUB_ACTIONS" = true
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$(id -u)" != 0
sudo apt-get update
sudo apt-get install -y --no-install-recommends util-linux fonts-noto-cjk fontconfig libcap-dev libselinux1-dev meson ninja-build
work="$(mktemp -d "$RUNNER_TEMP"/sestina-tools.XXXXXXXX)"
cd "$work"
# Ubuntu 22.04's bubblewrap 0.6 lacks the --size limit used by the Host probe.
curl --fail --silent --show-error --location --retry 3 --proto '=https' \
  https://codeload.github.com/containers/bubblewrap/tar.gz/refs/tags/v0.11.0 -o bubblewrap.tar.gz
echo 'cfeeb15fcc47d177d195f06fdf0847e93ee3aa6bf46f6ac0a141fa142759e2c3  bubblewrap.tar.gz' | sha256sum --check -
tar xzf bubblewrap.tar.gz
meson setup build bubblewrap-0.11.0
ninja -C build bwrap
sudo install -o root -g root -m 0755 build/bwrap /usr/bin/bwrap
/usr/bin/bwrap --help | grep -F -- '--size'
test -x /usr/bin/python3
unshare --user --map-root-user --net -- /usr/bin/true

# Use a single-face font as well as the distro's TTC collections. Canvas must
# see the family directly, not just a fallback selected by fontconfig.
curl --fail --silent --show-error --location --retry 3 --proto '=https' \
  'https://raw.githubusercontent.com/google/fonts/2894aab31764f10f29c421bdfd2340d3b382d384/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf' -o NotoSansSC.ttf
echo 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da  NotoSansSC.ttf' | sha256sum --check -
sudo install -D -m 0644 NotoSansSC.ttf /usr/share/fonts/truetype/sestina-ci/NotoSansSC.ttf
fc-cache -f
fc-match -f '%{family}\n' 'Noto Sans SC' | grep -F 'Noto Sans SC'
