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
git -C source -c core.autocrlf=false fetch -q --no-tags --depth=1 https://github.com/BCM98/AST-Public.git 52a0a52054c535d06ef84cac321984ca3e32fe52 b94c465ef29dc80bc3f918a43a5b82a57aec6653
git -C source -c core.autocrlf=false checkout -q --detach 52a0a52054c535d06ef84cac321984ca3e32fe52
test "$(git -C source rev-parse HEAD)" = 52a0a52054c535d06ef84cac321984ca3e32fe52
test "$(git -C source rev-parse 'HEAD^{tree}')" = 1ff795c721524c612472f72b1158adcd1041f1c6
mkdir icons
for file in ast.ico ast-setup.ico; do
    git -C source show "b94c465ef29dc80bc3f918a43a5b82a57aec6653:.ci/ast-branded-windows/branding/$file" > "icons/$file"
done
timeout 240 python3 -B -X utf8 source/packaging/ast/build_windows.py --repo source --revision 52a0a52054c535d06ef84cac321984ca3e32fe52 --tree 1ff795c721524c612472f72b1158adcd1041f1c6 --icons icons --output "$PWD/build"
exe="$PWD/build/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe"
printf '%s  %s\n' e0aefa923c9b4bb3e46f69a63b4ef689f40826962339f74648ff325809bc40ad "$exe" | sha256sum --strict --check
cp -- "$exe" "$2/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe"
