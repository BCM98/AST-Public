#!/bin/bash
set -Eeuo pipefail
[[ $# == 2 ]] || exit 2
qa_source=$1
out=$2
case "$qa_source" in /mnt/[a-z]/*) ;; *) echo "Unexpected checked-out recipe path"; exit 2 ;; esac
case "$out" in /mnt/[a-z]/*) ;; *) echo "Unexpected Windows scratch path"; exit 2 ;; esac
[[ $(dpkg --print-architecture) == amd64 ]] || exit 2
export DEBIAN_FRONTEND=noninteractive TZ=UTC LC_ALL=C.UTF-8
# The disposable WSL filesystem uses authenticated Debian stable packages.
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -qq update
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -yqq --no-install-recommends install python3 git ca-certificates python3-pil inkscape=1.4-6
work=$(mktemp -d /tmp/ast-brand-ci.XXXXXXXX)
mkdir -p "$work/recipe/branding"
for f in rebuild-pinned.py apply-branding.py vendor-inputs.json ast-draft.nsi.template uninstall-fixed.nsh expected-payload-sha256.json WINDOWS-DRAFT.txt; do
  cp -- "$qa_source/$f" "$work/recipe/$f"
done
cp -- "$qa_source"/branding/{ast.svg,ast-setup.svg} "$work/recipe/branding/"
cd "$work"
timeout 180 python3 -I -B -X utf8 "$work/recipe/rebuild-pinned.py" --output "$work/base"
base_exe="$work/base/AST-1.2-Windows-x64-Draft-Setup.exe"
printf '%s  %s\n' 9872c3a568f6801ee098bf32162e0fb6446a32c68b7ae2f777b15d2d023503ba "$base_exe" | sha256sum --strict --check
timeout 150 python3 -I -B -X utf8 "$work/recipe/apply-branding.py" --base "$work/base" --out "$work/build"
exe="$work/build/ast-win/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe"
printf '%s  %s\n' 1397a023e7a390592584fbb2f08a9ca3756f07a5a55ad0f17f8f6e45e537cb1a "$exe" | sha256sum --strict --check
cp -- "$exe" "$out/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe"
