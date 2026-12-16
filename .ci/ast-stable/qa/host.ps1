param([Parameter(Mandatory)][string]$RecipeRoot)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function Assert([bool]$Pass,[string]$Why) { if (-not $Pass) { throw $Why } }
Assert ($env:GITHUB_ACTIONS -ceq 'true' -and $env:RUNNER_ENVIRONMENT -ceq 'github-hosted' -and
        $env:RUNNER_OS -ceq 'Windows' -and $env:RUNNER_ARCH -ceq 'X64' -and
        $env:GITHUB_REPOSITORY -ceq 'BCM98/AST-Public' -and $env:GITHUB_REF -ceq 'refs/heads/qa/ast-stable-signed' -and
        $env:GITHUB_EVENT_NAME -ceq 'push') 'This is for one disposable Windows cloud workflow only'
$event=Get-Content -LiteralPath $env:GITHUB_EVENT_PATH -Raw | ConvertFrom-Json
Assert ($event.after -ceq $env:GITHUB_SHA -and $event.ref -ceq $env:GITHUB_REF -and
        ([string]$event.head_commit.message).TrimEnd([char[]]@([char]13,[char]10)) -ceq 'QA: AST stable signed auto upgrade') 'Explicit QA marker not found'
function WslPath([string]$path) {
  Assert ($path -match '^[A-Za-z]:\\[^:*?"<>|]+$') 'Expected local runner path'
  '/mnt/'+$path.Substring(0,1).ToLowerInvariant()+'/'+($path.Substring(3) -replace '\\','/')
}
function Hex([byte[]]$b) { [BitConverter]::ToString($b).Replace('-','').ToLowerInvariant() }

$source=(Resolve-Path -LiteralPath $RecipeRoot).Path
$root=Join-Path $env:RUNNER_TEMP ('ast-upgrade-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
$os='ASTStableQA-'+$env:GITHUB_RUN_ID+'-'+$env:GITHUB_RUN_ATTEMPT
$wsl=Join-Path $env:SystemRoot 'System32\wsl.exe'
$tar=Join-Path $root 'pinned-debian.tar.gz'
$shared=Join-Path $env:PUBLIC ('AST-Signed-QA-'+[Guid]::NewGuid().ToString('N'))
$fixtureRoot=Join-Path $shared 'fixtures'
$evidence=Join-Path $shared 'evidence'
$null=New-Item -ItemType Directory -Path $fixtureRoot,$evidence -Force
$imported=$false
$cert=$null
$transientTrustRoots=$null
$manifestKey=$null
$account=$null
try {
  $v='https://raw.githubusercontent.com/debuerreotype/docker-debian-artifacts/865e49bb5782df1fa4b4c4d8d474e3583b67bfda/trixie/slim/oci/blobs/rootfs.tar.gz'
  Invoke-WebRequest -Uri $v -OutFile $tar -MaximumRedirection 0 -TimeoutSec 75
  Assert ((Get-Item -LiteralPath $tar).Length -eq 29842182 -and
          (Get-FileHash -LiteralPath $tar -Algorithm SHA256).Hash.ToLowerInvariant() -ceq '40748add9f4f6f944f334cbfc286590d6e93f60fb06f6ee7ffa1b894080ad861') 'Build environment SHA mismatch'

  # Private Authenticode key stays in the runner's disposable CurrentUser store;
  # manifest signing key exists only in this process's memory. No real release keys.
  $cert=New-SelfSignedCertificate -Subject 'CN=AST Synthetic Upgrade QA' -Type CodeSigningCert -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddHours(8)
  $publicOnly=[Security.Cryptography.X509Certificates.X509Certificate2]::new($cert.RawData)
  Assert (-not $publicOnly.HasPrivateKey) 'Test conveyance must be public only'
  [IO.File]::WriteAllBytes((Join-Path $fixtureRoot 'qa-only.cer'),$cert.RawData)
  $pin=Hex ([Security.Cryptography.SHA256]::HashData($cert.RawData))
  $manifestKey=[Security.Cryptography.RSA]::Create(3072)
  $modulus=Hex ($manifestKey.ExportParameters($false).Modulus)

  & $wsl --import $os (Join-Path $root 'distro') $tar --version 1
  Assert ($LASTEXITCODE -eq 0) 'Pinned WSL import failed'
  $imported=$true
  $script=(WslPath $source)+'/qa/build-in-wsl.sh'
  & $wsl -d $os -u root --exec /bin/bash $script (WslPath $source) (WslPath $fixtureRoot) $pin $modulus
  Assert ($LASTEXITCODE -eq 0) 'Signing fixtures could not be built'

  $transientTrustRoots=[Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
  $transientTrustRoots.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
  $transientTrustRoots.Add($publicOnly)
  foreach ($version in @('1.3.0','1.3.1')) {
    $setup=Join-Path $fixtureRoot ('AST-'+$version+'-Windows-x64-Setup.exe')
    $proof=Get-Content -LiteralPath (Join-Path $fixtureRoot ('build-proof-'+$version+'.json')) -Raw | ConvertFrom-Json
    Assert ($proof.installer_not_run -and $proof.qa_fixture -and $proof.version -ceq $version -and
          $proof.payload_count -eq 249 -and (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant() -ceq $proof.sha256) 'Unsigned build byte inventory failed'
    $null=Set-AuthenticodeSignature -FilePath $setup -Certificate $cert -HashAlgorithm SHA256 -IncludeChain EndEntity
    $s=Get-AuthenticodeSignature -LiteralPath $setup
    Assert ($s.Status -eq 'Valid' -and $s.SignatureType -eq 'Authenticode' -and
            $s.SignerCertificate.Thumbprint -ceq $cert.Thumbprint) 'Fixture binary is not authentically signed'
    $pe=[System.Diagnostics.FileVersionInfo]::GetVersionInfo($setup)
    Assert ($pe.ProductName -ceq 'AST' -and $pe.ProductVersion -ceq $version -and $pe.FileDescription -ceq 'AST-AUTO-1') 'Setup PE resources mismatch'
  }

  $next='AST-1.3.1-Windows-x64-Setup.exe'
  $p=Join-Path $fixtureRoot $next
  $body=[Text.Encoding]::UTF8.GetBytes((@{schema=1;product='AST';version='1.3.1';platform='windows-x64';filename=$next;
      sha256=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant();
      size=(Get-Item -LiteralPath $p).Length;expires=[datetime]::UtcNow.AddHours(6).ToString('yyyy-MM-ddTHH:mm:ssZ');
      install='per-user-nsis-s-v1'} | ConvertTo-Json -Compress))
  $sig=$manifestKey.SignData($body,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  Assert ($sig.Length -eq 384) 'Fixture manifest signature should be RSA-3072'
  [IO.File]::WriteAllBytes((Join-Path $fixtureRoot 'update.json'),$body)
  [IO.File]::WriteAllBytes((Join-Path $fixtureRoot 'update.json.sig'),$sig)

  $worker=Join-Path $shared 'standard-user.ps1'
  Copy-Item -LiteralPath (Join-Path $source 'qa\standard-user.ps1') -Destination $worker
  $name='ASTAuto'+[Guid]::NewGuid().ToString('N').Substring(0,9)
  $password=ConvertTo-SecureString ('A1!'+[Guid]::NewGuid().ToString('N')+'z%L') -AsPlainText -Force
  $account=New-LocalUser -Name $name -Password $password -Description 'Transient AST signed upgrade QA'
  Assert (-not (Get-LocalGroupMember -SID 'S-1-5-32-544' | Where-Object {$_.SID -eq $account.SID})) 'Worker cannot be admin'
  & icacls.exe $shared /grant ('*'+$account.SID.Value+':(OI)(CI)RX') | Out-Null
  Assert ($LASTEXITCODE -eq 0) 'Cannot grant standard user test-read'
  & icacls.exe $evidence /grant ('*'+$account.SID.Value+':(OI)(CI)M') | Out-Null
  Assert ($LASTEXITCODE -eq 0) 'Cannot grant standard user evidence-write'
  $winps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $args='-NoLogo -NoProfile -NonInteractive -File "'+$worker+'" -Fixtures "'+$fixtureRoot+'" -Out "'+$evidence+'" -ExpectedUserSid "'+$account.SID.Value+'"'
  $invoke=@{FilePath=$winps;Credential=([PSCredential]::new(('.\'+$name),$password));LoadUserProfile=$true;
            ArgumentList=$args;WorkingDirectory=$shared;PassThru=$true;
            RedirectStandardOutput=(Join-Path $shared 'worker.out');RedirectStandardError=(Join-Path $shared 'worker.err')}
  $job=Start-Process @invoke
  if (-not $job.WaitForExit(240000)) { $job.Kill(); throw 'Isolated worker exceeded 4 minutes' }
  $result=Join-Path $evidence 'upgrade-proof.json'
  if ($job.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $result -PathType Leaf)) {
    $lines=Get-Content -LiteralPath (Join-Path $shared 'worker.err') | Select-String -Pattern 'Stable signed-only fixture stopped at [a-z-]+:'
    if ($lines -and ([string]($lines | Select-Object -First 1)) -match 'Stable signed-only fixture stopped at [a-z-]+:') { Write-Host $Matches[0] }
    throw 'Standard user did not produce signed fixture upgrade proof'
  }
  $safe=Get-Content -LiteralPath $result -Raw | ConvertFrom-Json
  Assert ($safe.stage -ceq 'PASS' -and $safe.standard_user -and $safe.signed_fixture_only -and $safe.previous_version_and_data_retained) 'Incomplete fixture evidence'
  Write-Host ($safe | ConvertTo-Json -Compress)
} finally {
  if ($account) { Remove-LocalUser -SID $account.SID -ErrorAction SilentlyContinue }
  if ($manifestKey) { $manifestKey.Dispose() }
  if ($transientTrustRoots) { $transientTrustRoots.Remove($publicOnly); $transientTrustRoots.Close() }
  if ($cert) { Remove-Item -LiteralPath ('Cert:\CurrentUser\My\'+$cert.Thumbprint) -DeleteKey -Force -ErrorAction SilentlyContinue }
  if ($imported) {
    & $wsl --terminate $os | Out-Null
    & $wsl --unregister $os | Out-Null
  }
  foreach ($dir in @($root,$shared)) {
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
  }
}
