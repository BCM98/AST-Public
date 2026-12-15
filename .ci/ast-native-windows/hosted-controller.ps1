param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$ExpectedHash,
  [Parameter(Mandatory=$true)][string]$Worker
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'This controller is restricted to an ephemeral GitHub-hosted Windows runner.'
}
if (-not [Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell.' }
$actual=(Get-FileHash -LiteralPath $Setup -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -cne $ExpectedHash.ToLowerInvariant()) { throw 'Candidate digest not approved by independent stage check.' }
$ref='b20a9e71d435df2d7fee023b656759cd54c660525b83c4641111237d63193026'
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
  if ($result.native_lifecycle_pass -ne $true) {
    throw 'Native runtime evidence recorded; Windows install/uninstall integration has an unresolved check.'
  }
} finally {
  if ($null -ne $account) { Remove-LocalUser -SID $account.SID -ErrorAction SilentlyContinue }
}

