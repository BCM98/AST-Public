param(
  [Parameter(Mandatory=$true)][string]$Fixtures,
  [Parameter(Mandatory=$true)][string]$Out,
  [Parameter(Mandatory=$true)][string]$ExpectedUserSid,
  [switch]$HydratedChild
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Assert([bool]$Pass, [string]$Reason) { if (-not $Pass) { throw $Reason } }
# PowerShell 5.1 on the fresh test profile may omit the Get-FileHash function.
# Read the installed files as streams with .NET; no module, privileges or installation required.
function Get-AstSha256Hex([string]$Path) {
  $file = $null
  $algorithm = $null
  try {
    $file = [IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    return [BitConverter]::ToString($algorithm.ComputeHash($file)).Replace('-','').ToLowerInvariant()
  } finally {
    if ($null -ne $algorithm) { $algorithm.Dispose() }
    if ($null -ne $file) { $file.Dispose() }
  }
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$me = [Security.Principal.WindowsPrincipal]::new($identity)
Assert (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) 'Installer test must not have administrator rights'
Assert ($identity.User.Value -eq $ExpectedUserSid -and $ExpectedUserSid -match '^S-1-5-21-(?:[0-9]+-){3}[0-9]+$') 'Worker identity does not match the minted isolated account'
# ProfileList is queried only for the SID of the executing test token. Never probe inherited home paths.
$profileBase = $null
$profileRecord = $null
$usersBase = $null
$loadedUserHive = $null
try {
  $profileBase = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine,[Microsoft.Win32.RegistryView]::Registry64)
  $profileRecord = $profileBase.OpenSubKey(('Software\Microsoft\Windows NT\CurrentVersion\ProfileList\'+$identity.User.Value),$false)
  Assert ($null -ne $profileRecord) 'Isolated account profile is not registered after LoadUserProfile'
  $rawProfile = [string]$profileRecord.GetValue('ProfileImagePath','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $usersBase = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::Users,[Microsoft.Win32.RegistryView]::Registry64)
  $loadedUserHive = $usersBase.OpenSubKey($identity.User.Value,$false)
  Assert ($null -ne $loadedUserHive) 'The executing test SID does not have a loaded user hive'
} finally {
  if ($null -ne $loadedUserHive) { $loadedUserHive.Dispose() }
  if ($null -ne $usersBase) { $usersBase.Dispose() }
  if ($null -ne $profileRecord) { $profileRecord.Dispose() }
  if ($null -ne $profileBase) { $profileBase.Dispose() }
}
# Only the operating system's own drive is allowed as an expansion in ProfileImagePath.
$osDrive = [IO.Path]::GetPathRoot([Environment]::SystemDirectory).TrimEnd('\')
if ($rawProfile -match '^%SystemDrive%\\') {
  $rawProfile = $osDrive + $rawProfile.Substring('%SystemDrive%'.Length)
}
Assert ($rawProfile -match '^[A-Za-z]:\\[^%]+$') 'Isolated profile path is not an absolute local path'
$actualUserProfile = [IO.Path]::GetFullPath($rawProfile).TrimEnd('\')
$script:ownProfilePrefix = $actualUserProfile + '\'
# Directly validate the profile directory and ancestors before inspecting descendant known folders.
$info = Get-Item -LiteralPath $actualUserProfile -Force -ErrorAction Stop
Assert ($info.PSIsContainer -and ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) 'Isolated user profile is not a plain hydrated directory'
$parent = $info.Parent
while ($null -ne $parent) {
  Assert (($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) 'Isolated profile ancestry contains a reparse directory'
  $parent = $parent.Parent
}
$inheritedUserProfileMatched = ($env:USERPROFILE -ieq $actualUserProfile)
$inheritedLocal = $env:LOCALAPPDATA
$inheritedRoaming = $env:APPDATA
# Only process-local values are reset. Shell paths are queried without Create and verified against this SID's profile.
$env:USERPROFILE = $actualUserProfile
$env:HOME = $actualUserProfile
$env:HOMEDRIVE = [IO.Path]::GetPathRoot($actualUserProfile).TrimEnd('\')
$env:HOMEPATH = $actualUserProfile.Substring($env:HOMEDRIVE.Length)
$env:LOCALAPPDATA = Join-Path $actualUserProfile 'AppData\Local'
$env:APPDATA = Join-Path $actualUserProfile 'AppData\Roaming'
function Read-OwnKnownFolder([Environment+SpecialFolder]$Folder) {
  try {
    $candidate = [Environment]::GetFolderPath($Folder,[Environment+SpecialFolderOption]::DoNotVerify)
    if ([string]::IsNullOrWhiteSpace($candidate)) { return '' }
    return $candidate
  } catch { return '' }
}
function Get-OwnFullPath([string]$Path) {
  try {
    if ([string]::IsNullOrWhiteSpace($Path) -or $Path -notmatch '^[A-Za-z]:\\') { return '' }
    $normalized = [IO.Path]::GetFullPath($Path)
    if (-not $normalized.StartsWith($script:ownProfilePrefix,[StringComparison]::OrdinalIgnoreCase)) { return '' }
    return $normalized
  } catch { return '' }
}
function Test-OwnPlainAncestorChain([string]$Path) {
  $cursor = Get-OwnFullPath $Path
  if (-not $cursor) { return $false }
  while ($cursor.StartsWith($script:ownProfilePrefix,[StringComparison]::OrdinalIgnoreCase)) {
    try {
      $item = Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { return $false }
    } catch [System.Management.Automation.ItemNotFoundException] {
      # A fresh leaf need not exist. Still check its own existing ancestors.
    } catch { return $false }
    $cursor = [IO.Path]::GetDirectoryName($cursor)
  }
  return ($cursor -ieq $actualUserProfile)
}
# An alternate-credential PowerShell process can arrive with the runner's environment.
# Hydrate the exact SID-derived conventional folders, then launch a clean process with the
# same non-admin token. No Shell KnownFolder call is made in the outer process.
$standardLocal = Join-Path $actualUserProfile 'AppData\Local'
$standardRoaming = Join-Path $actualUserProfile 'AppData\Roaming'
$standardTemp = Join-Path $standardLocal 'Temp'
Assert ((Test-OwnPlainAncestorChain $standardLocal) -and (Test-OwnPlainAncestorChain $standardRoaming) -and (Test-OwnPlainAncestorChain $standardTemp)) 'Standard profile paths are not plain paths owned by the minted account'
Assert ((Test-Path -LiteralPath $standardLocal -PathType Container) -and (Test-Path -LiteralPath $standardRoaming -PathType Container)) 'Minted user profile AppData is not hydrated'
if (-not (Test-Path -LiteralPath $standardTemp -PathType Container)) { New-Item -ItemType Directory -Path $standardTemp | Out-Null }
$env:USERPROFILE = $actualUserProfile
$env:HOME = $actualUserProfile
$env:LOCALAPPDATA = $standardLocal
$env:APPDATA = $standardRoaming
$env:AST_HOME = Join-Path $actualUserProfile 'AST-Workspace'
$env:TEMP = $standardTemp
$env:TMP = $standardTemp
Remove-Item Env:AST_THREE_ROOT -ErrorAction SilentlyContinue
if (-not $HydratedChild) {
  @{
    isolated_token_sid_verified=$true; profile_hive_loaded=$true; profile_directory_hydrated=$true
    inherited_profile_matched=$inheritedUserProfileMatched; inherited_local_appdata_matched=($inheritedLocal -ieq $standardLocal)
    inherited_roaming_appdata_matched=($inheritedRoaming -ieq $standardRoaming)
    fresh_process_requested=$true; set_temp_within_verified_profile=$true
  } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Out 'profile-bootstrap.json') -Encoding UTF8
  $winps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $child = @('-NoLogo','-NoProfile','-NonInteractive','-File',$PSCommandPath,'-Fixtures',$Fixtures,'-Out',$Out,'-ExpectedUserSid',$ExpectedUserSid,'-HydratedChild')
  & $winps @child
  exit $LASTEXITCODE
}
Assert ($inheritedUserProfileMatched -and $inheritedLocal -ieq $standardLocal -and $inheritedRoaming -ieq $standardRoaming) 'Hydrated child did not inherit the isolated process environment'
$local = Get-OwnFullPath (Read-OwnKnownFolder ([Environment+SpecialFolder]::LocalApplicationData))
$roaming = Get-OwnFullPath (Read-OwnKnownFolder ([Environment+SpecialFolder]::ApplicationData))
$programs = Get-OwnFullPath (Read-OwnKnownFolder ([Environment+SpecialFolder]::Programs))
$profileFlags = [ordered]@{
  isolated_token_sid_verified=$true; profile_hive_loaded=$true; profile_directory_hydrated=$true
  fresh_process_verified=$true; inherited_profile_matched=$inheritedUserProfileMatched
  inherited_local_appdata_matched=($inheritedLocal -ieq $standardLocal)
  inherited_roaming_appdata_matched=($inheritedRoaming -ieq $standardRoaming)
  local_appdata_under_verified_profile=[bool]$local; roaming_appdata_under_verified_profile=[bool]$roaming
  programs_under_verified_profile=[bool]$programs; environment_set_to_verified_profile=$true
}
$profileFlags | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Out 'profile-binding.json') -Encoding UTF8
# Guard default NSIS destination and shell shortcut target before execution; never allow outside-account writes.
Assert ($local -and $roaming -and $programs) 'Fresh hydrated child still cannot resolve all per-user Shell KnownFolders safely'
Assert ($local -ieq $standardLocal -and $roaming -ieq $standardRoaming) 'Shell AppData differs from locally hydrated isolated profile'
Assert ((Test-OwnPlainAncestorChain $local) -and (Test-OwnPlainAncestorChain $roaming) -and (Test-OwnPlainAncestorChain $programs)) 'Known folders are not plain paths in the minted account profile'
# All test writes since process hydration stay in the test profile's own paths.
Assert ($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') 'Fixture test requires disposable host'
$beforeMachine=[Environment]::GetEnvironmentVariable('Path','Machine')
$beforeUser=[Environment]::GetEnvironmentVariable('Path','User')
$fixturesRoot=(Resolve-Path -LiteralPath $Fixtures).Path
$certPath=Join-Path $fixturesRoot 'qa-only.cer'
$cert=[Security.Cryptography.X509Certificates.X509Certificate2]::new($certPath)
Assert (-not $cert.HasPrivateKey -and $cert.Subject -eq 'CN=AST Synthetic Upgrade QA') 'Unexpected signer fixture'
$trustAttempted=@()
. (Join-Path $PSScriptRoot 'bounded-cert.ps1')
$process=$null
$step='setup-trust'
try {
  foreach ($action in @('TrustRoot','TrustPublisher')) {
    $trustAttempted+= $action
    Invoke-BoundedCert -Prefix worker -Action $action -Fixtures $fixturesRoot -Logs $Out -Thumbprint $cert.Thumbprint -Seconds 25
  }
  $n=Join-Path $fixturesRoot 'AST-1.3.0-Windows-x64-Setup.exe'
  $next=Join-Path $fixturesRoot 'AST-1.3.1-Windows-x64-Setup.exe'
  foreach ($version in @('1.3.0','1.3.1')) {
    Invoke-BoundedCert -Prefix worker -Action Verify -Fixtures $fixturesRoot -Logs $Out -Thumbprint $cert.Thumbprint -Version $version -Seconds 40
  }
  $step='manual-bootstrap'
  $deploy = Join-Path $local 'AST-Release'
  $link=Join-Path $programs 'AST Studio.lnk'
  Assert (-not (Test-Path -LiteralPath $deploy) -and -not (Test-Path -LiteralPath $link)) 'Fixture test profile is not fresh'
  Write-Host 'QA_STAGE START worker.manual-bootstrap'
  $setup = Start-Process -FilePath $n -ArgumentList '/S' -PassThru -WorkingDirectory $env:TEMP
  if (-not $setup.WaitForExit(80000)) {
    Write-Host 'QA_STAGE TIMEOUT worker.manual-bootstrap'
    if (-not $setup.HasExited) { $setup.Kill() }
    throw 'Verified signed bootstrap did not finish in 80 seconds'
  }
  Write-Host ('QA_STAGE '+$(if ($setup.ExitCode -eq 0) {'PASS'} else {'FAILED'})+' worker.manual-bootstrap')
  Assert ($setup.ExitCode -eq 0 -and (Test-Path -LiteralPath $link -PathType Leaf)) 'Signed bootstrap did not create known shortcut'
  $setup.Dispose()
  $pointer=Join-Path $deploy 'active.json'
  $old = Get-Content -LiteralPath $pointer -Raw | ConvertFrom-Json
  Assert ($old.active -ceq '1.3.0' -and $old.anchor -ceq '1.3.0' -and $null -eq $old.previous) 'Invalid old active pointer'
  $lnkHash=Get-AstSha256Hex $link
  $shell=New-Object -ComObject WScript.Shell
  $launcher=$shell.CreateShortcut($link)
  $anchor=Join-Path $deploy 'versions\1.3.0'
  $py=Join-Path $anchor 'runtime\python.exe'
  $dispatch=Join-Path $anchor 'release_dispatch.py'
  Assert ($launcher.TargetPath -ieq $py -and $launcher.Arguments.Contains($dispatch)) 'Shortcut requires trusted bootstrap dispatcher'
  function Ast-FromShortcut([string[]]$Arguments) {
    $raw = & $py -I -B -X utf8 $dispatch @Arguments
    Assert ($LASTEXITCODE -eq 0) 'Retained anchor dispatcher unexpectedly failed'
    return ($raw | Out-String | ConvertFrom-Json)
  }
  Assert ((Ast-FromShortcut @('version')).AST -ceq '1.3.0') 'Shortcut does not launch old installed app'
  $null=Ast-FromShortcut @('init')
  $f = Ast-FromShortcut @('self-test','--workflow','WF-IMAGE')
  Assert ($f.verified -eq 1) 'Old workflow failed'
  $evidenceBefore=Get-AstSha256Hex $f.evidence
  $prefs=Join-Path $env:AST_HOME 'config\locale.json'
  $charset=[Text.UTF8Encoding]::new($false)
  [IO.File]::WriteAllText($prefs, '{"locale":"zh-Hans"}', $charset)
  $prefsHash=Get-AstSha256Hex $prefs
  $versionHash=Get-AstSha256Hex (Join-Path $anchor 'app\VERSION')

  $step='verified-stage'
  $staged=Join-Path $env:AST_HOME 'updates'
  $null=New-Item -ItemType Directory -Path $staged
  Copy-Item -LiteralPath $next -Destination $staged
  $pkg=Join-Path $staged 'AST-1.3.1-Windows-x64-Setup.exe'
  Assert ((Get-AstSha256Hex $pkg) -ceq (Get-AstSha256Hex $next)) 'Stage copy differs'
  $bodyPath=Join-Path $fixturesRoot 'update.json'
  $manifest=Get-Content -LiteralPath $bodyPath -Raw | ConvertFrom-Json
  Assert ($manifest.sha256 -ceq (Get-AstSha256Hex $pkg) -and $manifest.version -ceq '1.3.1') 'Independent manifest hash check failed'
  $receipt=@{
    tag='v1.3.1'
    body=[Convert]::ToBase64String([IO.File]::ReadAllBytes($bodyPath))
    signature=[Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $fixturesRoot 'update.json.sig')))
  } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText((Join-Path $staged 'verified.json'),$receipt,$charset)
  # Seeding only a signed offline feed proof; not modifying the app or faking its launcher,
  # and no external release endpoint is needed in this fixture run.
  $config=Join-Path $env:AST_HOME 'config\release-updates.json'
  $later=[DateTimeOffset]::UtcNow.AddHours(1).ToUnixTimeSeconds()
  [IO.File]::WriteAllText($config,('{"auto":true,"install":false,"next":'+$later+'}'),$charset)

  $step='studio-pre-release'
  $std=Join-Path $Out 'studio-stdout.txt'
  $err=Join-Path $Out 'studio-stderr.txt'
  $entry=Join-Path $anchor 'app\launcher.py'
  $process=Start-Process -FilePath $py -ArgumentList ('-I -B -X utf8 "'+$entry+'" ui') -PassThru -RedirectStandardOutput $std -RedirectStandardError $err
  $address=''
  for ($i=0; $i -lt 80; $i++) {
    if ($process.HasExited) { throw 'Studio ended before clean-quit test' }
    if (Test-Path -LiteralPath $std) {
      $line=Get-Content -LiteralPath $std | Select-Object -First 1
      if ($line -match '^http://127\.0\.0\.1:\d+/[A-Za-z0-9_-]{30,}/$') { $address=[Uri]$line; break }
    }
    Start-Sleep -Milliseconds 150
  }
  Assert ($address -is [Uri] -and $address.IsLoopback) 'Studio did not start loopback'
  function Api([string]$Route,[object]$Data=$null) {
    $target=[Uri]::new($address,$Route)
    Assert ($target.IsLoopback -and $target.Host -ceq '127.0.0.1') 'App request left loopback'
    $client=[System.Net.WebClient]::new()
    $client.Proxy=$null
    $client.Encoding=[Text.Encoding]::UTF8
    try {
      if ($null -eq $Data) { return ($client.DownloadString($target) | ConvertFrom-Json) }
      $client.Headers['Content-Type']='application/json'
      $client.Headers['Origin']='http://'+$target.Authority
      return ($client.UploadString($target,'POST',($Data | ConvertTo-Json -Compress)) | ConvertFrom-Json)
    } finally { $client.Dispose() }
  }
  $state=Api 'api/updates'
  Assert ($state.state -eq 'STAGED' -and -not $state.install -and $state.can_install) 'Stage should be signed and opt-in still off'
  $decision=Api 'api/updates-install' @{enabled=$true}
  Assert ($decision.install -and $decision.state -eq 'PENDING_EXIT' -and $decision.release.sha256 -ceq $manifest.sha256) 'Native user consent did not arm the signed update'
  Assert ((Get-Content -LiteralPath $pointer -Raw | ConvertFrom-Json).active -ceq '1.3.0') 'Upgrade applied before Studio exit'
  $step='clean-quit-native-apply'
  Assert ((Api 'api/quit' @{}).state -ceq 'CLOSING') 'Explicit Studio quit was not acknowledged'
  Assert ($process.WaitForExit(12000) -and $process.ExitCode -eq 0) 'Owning Studio did not exit cleanly'
  $attempt=Join-Path $env:AST_HOME 'config\release-attempt.json'
  $receipt=$null
  for ($i=0; $i -lt 180; $i++) {
    if (Test-Path -LiteralPath $attempt -PathType Leaf) {
      $receipt=Get-Content -LiteralPath $attempt -Raw | ConvertFrom-Json
      if ($receipt.state -ne 'STARTING') { break }
    }
    Start-Sleep -Milliseconds 500
  }
  if ($null -eq $receipt -or $receipt.state -ne 'EXITED' -or $receipt.exit_code -ne 0 -or $receipt.sha256 -cne $manifest.sha256) {
    $hint=if ($receipt) { $receipt.state+' '+$(if ($receipt.PSObject.Properties['exit_code']) {$receipt.exit_code}) } else { 'NO_ATTEMPT' }
    throw ('No completed signed native update: '+$hint)
  }
  $step='verify-activation-and-preservation'
  $got=Get-Content -LiteralPath $pointer -Raw | ConvertFrom-Json
  Assert ($got.active -ceq '1.3.1' -and $got.anchor -ceq '1.3.0' -and $got.previous -ceq '1.3.0') 'Wrong committed version pointer'
  Assert ((Get-AstSha256Hex $link) -ceq $lnkHash -and (Get-AstSha256Hex $prefs) -ceq $prefsHash -and
          (Get-AstSha256Hex $f.evidence) -ceq $evidenceBefore -and
          (Get-AstSha256Hex (Join-Path $anchor 'app\VERSION')) -ceq $versionHash) 'Old shortcut, app or data changed'
  Assert ((Ast-FromShortcut @('version')).AST -ceq '1.3.1') 'Original shortcut did not launch the upgraded application'
  Assert ((Ast-FromShortcut @('self-test','--workflow','WF-IMAGE')).verified -eq 1) 'Upgraded application did not run verified workflow'
  Assert (([Environment]::GetEnvironmentVariable('Path','Machine') -ceq $beforeMachine) -and
          ([Environment]::GetEnvironmentVariable('Path','User') -ceq $beforeUser)) 'PATH unexpectedly changed'
  @{ stage='PASS'; standard_user=$true; first='1.3.0'; upgraded='1.3.1'; signed_fixture_only=$true;
     signed_receipt_and_windows_authenticode=$true; explicit_quit=$true; original_shortcut=$true;
     previous_version_and_data_retained=$true; new_version_workflow_verified=$true; no_path_changes=$true
  } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $Out 'upgrade-proof.json') -Encoding UTF8
} catch {
  Write-Error ('Stable signed-only fixture stopped at '+$step+': '+$_.Exception.Message)
  exit 1
} finally {
  if ($process -and -not $process.HasExited) { $process.Kill() }
  foreach ($action in $trustAttempted) {
    $remove='Untrust'+$action.Substring(5)
    try { Invoke-BoundedCert -Prefix worker -Action $remove -Fixtures $fixturesRoot -Logs $Out -Thumbprint $cert.Thumbprint -Seconds 12 }
    catch { Write-Host ('QA_STAGE FAILED worker.cleanup.'+$remove) }
  }
  $cert.Dispose()
}
