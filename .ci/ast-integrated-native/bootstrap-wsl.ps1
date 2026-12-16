param([Parameter(Mandatory)][string]$RecipeRoot)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ARCH -ne 'X64') {
  throw 'This harness is only for an ephemeral GitHub-hosted Windows x64 runner.'
}
if ($env:GITHUB_REPOSITORY -cne 'BCM98/AST-Public' -or $env:GITHUB_REF -cne 'refs/heads/qa/ast-integrated-native') { throw 'Unexpected QA repository or branch.' }
$recipe = (Resolve-Path -LiteralPath $RecipeRoot).Path
if (!(Test-Path -LiteralPath (Join-Path $recipe 'recipe-linux.sh') -PathType Leaf)) { throw 'Missing sealed recipe.' }
$jobDir = Join-Path $env:RUNNER_TEMP ("ast-native-" + [Guid]::NewGuid().ToString('N'))
New-Item -Path $jobDir -ItemType Directory | Out-Null
$distro = "ASTQA-" + $env:GITHUB_RUN_ID + "-" + $env:GITHUB_RUN_ATTEMPT
$tarfile = Join-Path $jobDir 'debian-trixie-amd64-rootfs.tar.gz'
$uri = 'https://raw.githubusercontent.com/debuerreotype/docker-debian-artifacts/865e49bb5782df1fa4b4c4d8d474e3583b67bfda/trixie/slim/oci/blobs/rootfs.tar.gz'
$rootSHA = '40748add9f4f6f944f334cbfc286590d6e93f60fb06f6ee7ffa1b894080ad861'
Invoke-WebRequest -Uri $uri -OutFile $tarfile -MaximumRedirection 0 -TimeoutSec 75
if ((Get-Item -LiteralPath $tarfile).Length -ne 29842182 -or (Get-FileHash -LiteralPath $tarfile -Algorithm SHA256).Hash.ToLowerInvariant() -cne $rootSHA) {
  throw 'Debian WSL root filesystem size or SHA-256 did not match the pin.'
}
function Convert-ToWslPath([string]$WindowsPath) {
  if ($WindowsPath -notmatch '^[a-zA-Z]:\\[^:*?"<>|]+$') { throw 'Only local absolute drive paths are accepted.' }
  '/mnt/' + $WindowsPath.Substring(0,1).ToLowerInvariant() + '/' + ($WindowsPath.Substring(3) -replace '\\','/')
}
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
& $wsl --import $distro (Join-Path $jobDir 'distro') $tarfile --version 1
if ($LASTEXITCODE -ne 0) { throw 'WSL 1 Debian import on Windows Server 2022 failed.' }
try {
  $linuxScript = (Convert-ToWslPath $recipe) + '/recipe-linux.sh'
  & $wsl -d $distro -u root --exec /bin/bash $linuxScript (Convert-ToWslPath $recipe) (Convert-ToWslPath $jobDir)
  if ($LASTEXITCODE -ne 0) { throw 'Pinned installer rebuild did not pass.' }
} finally {
  & $wsl --terminate $distro | Out-Null
  & $wsl --unregister $distro | Out-Null
}
$setup = Join-Path $jobDir 'AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe'
$expected = '41d1d31c106ee31ac546c0f46fc197945c97bde3af9a66ea412f6af4557a1b33'
$hash = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
if ((Get-Item -LiteralPath $setup).Length -ne 19603368 -or $hash -cne $expected) {
  throw "Exact candidate SHA mismatch (${hash}); not executing a different installer."
}
"AST_INSTALLER_PATH=$setup" | Add-Content -Encoding utf8 -LiteralPath $env:GITHUB_ENV
Write-Host "AST exact source-only rebuild SHA-256=$hash"
