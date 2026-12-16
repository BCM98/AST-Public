param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$ExpectedHash,
  [Parameter(Mandatory=$true)][string]$Worker,
  [ValidateSet("none","rg","all")][string]$VendorMode = "none"
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'This controller is restricted to an ephemeral GitHub-hosted Windows runner.'
}
if (-not [Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell.' }
$actual=(Get-FileHash -LiteralPath $Setup -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -cne $ExpectedHash.ToLowerInvariant()) { throw 'Candidate digest not approved by independent stage check.' }
$ref='9872c3a568f6801ee098bf32162e0fb6446a32c68b7ae2f777b15d2d023503ba'
if ($VendorMode -cne 'none') {
  if ($env:GITHUB_REPOSITORY -cne 'BCM98/AST-Public' -or $env:GITHUB_REF -cne 'refs/heads/qa/ast-12-updates' -or
      $env:GITHUB_EVENT_NAME -cne 'push' -or $env:RUNNER_ARCH -cne 'X64' -or $actual -cne $ref) {
    throw 'Vendor QA is restricted to the exact Windows x64 candidate on the hosted QA push branch.'
  }
  $vendorEvent=Get-Content -LiteralPath $env:GITHUB_EVENT_PATH -Raw | ConvertFrom-Json
  if ($vendorEvent.after -cne $env:GITHUB_SHA -or $vendorEvent.ref -cne $env:GITHUB_REF -or
      ([string]$vendorEvent.head_commit.message).TrimEnd([char[]]@([char]13,[char]10)) -cne ('QA: AST 1.2 updates consent ' + $VendorMode)) {
    throw 'Explicit vendor QA consent marker does not match the exact test mode and revision.'
  }
}
$node=(Get-Command 'node.exe' -CommandType Application -ErrorAction Stop).Source
$rgCommand=Get-Command 'rg.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$rg = if ($null -ne $rgCommand) { $rgCommand.Source } else { '' }
$base=Join-Path $env:PUBLIC ('AST-Cloud-Test-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $base
$data=Join-Path $base 'evidence'
$null=New-Item -ItemType Directory -Path $data
$exe=Join-Path $base 'AST-Setup-under-test.exe'
Copy-Item -LiteralPath $Setup -Destination $exe
if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $actual) { throw 'Copy damaged' }
$workerFile=Join-Path $base 'standard-user-worker.ps1'
Copy-Item -LiteralPath $Worker -Destination $workerFile
$user='ASTSmoke'+[Guid]::NewGuid().ToString('N').Substring(0,9)
$password=ConvertTo-SecureString ('A1!'+[Guid]::NewGuid().ToString('N')+'%pZ') -AsPlainText -Force
$credential=[PSCredential]::new(('.\'+$user),$password)
$account=$null
try {
  $account=New-LocalUser -Name $user -Password $password -Description 'Single-run isolated AST lifecycle smoke'
  if (Get-LocalGroupMember -SID 'S-1-5-32-544' | Where-Object {$_.SID -eq $account.SID}) { throw 'QA user unexpectedly admin.' }
  $rx='*'+$account.SID.Value+':(OI)(CI)RX'
  $mod='*'+$account.SID.Value+':(OI)(CI)M'
  & icacls.exe $base /grant $rx | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not grant isolated user read access.' }
  & icacls.exe $data /grant $mod | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not grant isolated user evidence write access.' }
  $winps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $args='-NoLogo -NoProfile -NonInteractive -File "'+$workerFile+'" -Setup "'+$exe+'" -NodeBinary "'+$node+'" -Out "'+$data+'"'
  $args += ' -ExpectedUserSid "'+$account.SID.Value+'"'
  if ($rg) { $args += ' -RgBinary "'+$rg+'"' }
  if ($VendorMode -cne 'none') { $args += ' -VendorMode '+$VendorMode }
  $job=Start-Process -FilePath $winps -Credential $credential -LoadUserProfile -WorkingDirectory $base -ArgumentList $args -PassThru -RedirectStandardOutput (Join-Path $base 'worker.out') -RedirectStandardError (Join-Path $base 'worker.err')
  if (-not $job.WaitForExit(360000)) { $job.Kill(); throw 'Standard-user lifecycle timed out.' }
  $ev=Join-Path $data 'evidence.json'
  $profileBootstrap=Join-Path $data 'profile-bootstrap.json'
  if (Test-Path -LiteralPath $profileBootstrap) {
    $safeFlags=Get-Content -LiteralPath $profileBootstrap -Raw | ConvertFrom-Json
    Write-Host ($safeFlags | ConvertTo-Json -Depth 4 -Compress)
  }
  $profileBinding=Join-Path $data 'profile-binding.json'
  if (Test-Path -LiteralPath $profileBinding) {
    $safeFlags=Get-Content -LiteralPath $profileBinding -Raw | ConvertFrom-Json
    Write-Host ($safeFlags | ConvertTo-Json -Depth 4 -Compress)
  }
  $integration=Join-Path $data 'install-integration.json'
  if (Test-Path -LiteralPath $integration) {
    $flags=Get-Content -LiteralPath $integration -Raw | ConvertFrom-Json
    Write-Host ($flags | ConvertTo-Json -Depth 6 -Compress)
  }
  $vendorEvidence=Join-Path $data 'vendor-qa.json'
  if ($VendorMode -cne 'none' -and (Test-Path -LiteralPath $vendorEvidence -PathType Leaf)) {
    # Only allowlisted status/version/hash facts; no loopback URL, consent nonce or user path.
    $vendorResult=Get-Content -LiteralPath $vendorEvidence -Raw | ConvertFrom-Json
    Write-Host ($vendorResult | ConvertTo-Json -Depth 8 -Compress)
  }
  if ($job.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $ev)) {
    if (Test-Path -LiteralPath (Join-Path $base 'worker.err')) {
      $err=Get-Content -LiteralPath (Join-Path $base 'worker.err') -Raw
      $err=$err.Replace($base,'<runner-scratch>').Replace($user,'<isolated-test-user>')
      Write-Host $err
    }
    throw ('Windows standard-user lifecycle failed (exit '+$job.ExitCode+').')
  }
  $result=Get-Content -LiteralPath $ev -Raw | ConvertFrom-Json
  $summary=[ordered]@{setup_sha256=$actual; exact_original_draft_binary=($actual -ceq $ref); windows_test=$result}
  $json=$summary | ConvertTo-Json -Depth 8
  Write-Host $json
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value $json }
  if ($VendorMode -cne 'none' -and ($result.vendor_qa.mode -cne $VendorMode -or $result.vendor_qa.stage -cne 'PASS' -or -not $result.vendor_payload_retained)) {
    throw 'Requested vendor provisioning proof did not pass.'
  }
  if ($result.native_lifecycle_pass -ne $true) {
    throw 'Native runtime evidence recorded; Windows install/uninstall integration has an unresolved check.'
  }
} finally {
  if ($null -ne $account) { Remove-LocalUser -SID $account.SID -ErrorAction SilentlyContinue }
}

