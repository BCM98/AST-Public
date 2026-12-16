#!/bin/bash
set -Eeuo pipefail
[[ $# == 4 && $1 == /mnt/* && $2 == /mnt/* && $3 =~ ^[a-f0-9]{64}$ && $4 =~ ^[A-Fa-f0-9]{768}$ ]]
root=$1
out=$2
cert=$3
modulus=$4
export DEBIAN_FRONTEND=noninteractive TZ=UTC
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 -qq update
apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 -qy --no-install-recommends install git ca-certificates python3
work=$(mktemp -d /tmp/ast-upgrade.XXXXXXXX)
git init -q "$work/pins"
git -C "$work/pins" fetch --depth=1 --no-tags https://github.com/BCM98/AST-Public.git 22defafb9a9bea7e0bdc31f51f38335d683ead0c
git -C "$work/pins" -c core.autocrlf=false checkout --quiet --detach FETCH_HEAD
[[ $(git -C "$work/pins" rev-parse HEAD^{tree}) == 3bcb75f1c8bd3929d56837d63ca91bc3923056ce ]]
pins="$work/pins/.ci/ast-native-windows"
python3 -I -B -X utf8 "$pins/rebuild-pinned.py" --output "$work/base"
grep -q '"exact_reference_sha_match": true' "$work/base/build-result.json"
export NSISDIR="$work/base/nsis-tool/usr/share/nsis"
for v in 1.3.0 1.3.1; do
    python3 -I -B -X utf8 "$root/build.py" --qa-fixture --version "$v" --signer "$cert" --release-modulus "$modulus" \
      --media "$work/base/media" --expected "$pins/expected-payload-sha256.json" --out "$work/build-$v" \
      --makensis "$work/base/nsis-tool/usr/bin/makensis"
    cp -- "$work/build-$v/AST-$v-Windows-x64-Setup.exe" "$out/"
    cp -- "$work/build-$v/build-proof.json" "$out/build-proof-$v.json"
done
