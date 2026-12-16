#!/bin/bash
set -Eeuo pipefail
[[ $# == 2 ]]
case "$1" in /mnt/[a-z]/*) ;; *) exit 2;; esac
case "$2" in /mnt/[a-z]/*) ;; *) exit 2;; esac
[[ $(dpkg --print-architecture) == amd64 ]]
export DEBIAN_FRONTEND=noninteractive TZ=UTC LC_ALL=C.UTF-8
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -qq update
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -yqq --no-install-recommends install python3 git ca-certificates
cd "$(mktemp -d /tmp/ast-qa.XXXXXXXX)"
git init -q source
git -C source -c core.autocrlf=false fetch -q --no-tags --depth=1 https://github.com/BCM98/AST-Public.git 2489c613cb99a301d9af2c935c3bd024bde66cf9 b94c465ef29dc80bc3f918a43a5b82a57aec6653
git -C source -c core.autocrlf=false checkout -q --detach 2489c613cb99a301d9af2c935c3bd024bde66cf9
test "$(git -C source rev-parse HEAD)" = 2489c613cb99a301d9af2c935c3bd024bde66cf9
test "$(git -C source rev-parse 'HEAD^{tree}')" = da83a2c8d1f6a4072516b2c542665474c089d6d1
mkdir icons
for file in ast.ico ast-setup.ico; do
    git -C source show "b94c465ef29dc80bc3f918a43a5b82a57aec6653:.ci/ast-branded-windows/branding/$file" > "icons/$file"
done
timeout 240 python3 -B -X utf8 source/packaging/ast/build_windows.py --repo source --revision 2489c613cb99a301d9af2c935c3bd024bde66cf9 --tree da83a2c8d1f6a4072516b2c542665474c089d6d1 --icons icons --output "$PWD/build"
exe="$PWD/build/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe"
printf '%s  %s\n' 41d1d31c106ee31ac546c0f46fc197945c97bde3af9a66ea412f6af4557a1b33 "$exe" | sha256sum --strict --check
cp -- "$exe" "$2/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe"
