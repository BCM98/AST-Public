#!/bin/bash
set -Eeuo pipefail
[[ $# == 2 ]] || exit 2
qa_source=$1
out=$2
case "$qa_source" in /mnt/[a-z]/*) ;; *) echo "Unexpected checked-out recipe path"; exit 2 ;; esac
case "$out" in /mnt/[a-z]/*) ;; *) echo "Unexpected Windows scratch path"; exit 2 ;; esac
[[ $(dpkg --print-architecture) == amd64 ]] || exit 2
export DEBIAN_FRONTEND=noninteractive
export TZ=UTC
# Package manager accepts only the signed archives from the pre-pinned base image.
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -qq update
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -yqq --no-install-recommends install python3 git ca-certificates
work=$(mktemp -d /tmp/ast-ci.XXXXXXXX)
mkdir "$work/recipe"
for f in rebuild-pinned.py vendor-inputs.json ast-draft.nsi.template uninstall-fixed.nsh expected-payload-sha256.json WINDOWS-DRAFT.txt; do
  cp -- "$qa_source/$f" "$work/recipe/$f"
done
cd "$work"
timeout 180 python3 -I -B -X utf8 "$work/recipe/rebuild-pinned.py" --output "$work/build"
exe="$work/build/AST-1.2-Windows-x64-Draft-Setup.exe"
printf '%s  %s\n' 9872c3a568f6801ee098bf32162e0fb6446a32c68b7ae2f777b15d2d023503ba "$exe" | sha256sum --strict --check
cp -- "$exe" "$out/AST-1.2-Windows-x64-Draft-Setup.exe"
