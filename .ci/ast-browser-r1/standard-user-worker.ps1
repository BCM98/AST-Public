param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$NodeBinary,
  [Parameter(Mandatory=$true)][string]$Out,
  [Parameter(Mandatory=$true)][string]$ExpectedUserSid,
  [string]$RgBinary = '',
  [ValidateSet('none','rg','all')][string]$VendorMode = 'none',
  [switch]$HydratedChild
)
if ($VendorMode -cne 'none') { throw 'Vendor downloads are not part of this exact QA.' }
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
  $child = @('-NoLogo','-NoProfile','-NonInteractive','-File',$PSCommandPath,'-Setup',$Setup,'-NodeBinary',$NodeBinary,'-Out',$Out,'-ExpectedUserSid',$ExpectedUserSid,'-HydratedChild')
  if ($RgBinary) { $child += @('-RgBinary',$RgBinary) }
  if ($VendorMode -cne 'none') { $child += @('-VendorMode',$VendorMode) }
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
$setupRoot = Join-Path $local 'AST-Preview-1.2'
Assert ((Test-OwnPlainAncestorChain $setupRoot) -and (Test-OwnPlainAncestorChain $env:AST_HOME)) 'Install or data path escaped the verified account'
Assert (-not (Test-Path -LiteralPath $setupRoot)) 'Test account must be fresh'
Assert (-not (Test-Path -LiteralPath $env:AST_HOME)) 'Test runtime data must be fresh'
$beforeMachine = [Environment]::GetEnvironmentVariable('Path','Machine')
$beforeUser = [Environment]::GetEnvironmentVariable('Path','User')
$unregSubkey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTPreview12'
$launcherExpected = Join-Path $setupRoot 'runtime\pythonw.exe'
$entryExpected = Join-Path $setupRoot 'app\launcher.py'
$argsExpected = '-I -B -X utf8 "' + $entryExpected + '" ui --open-browser'
$script:verifiedAstShortcut = $null
$uninstallerExpected = Join-Path $setupRoot 'Uninstall.exe'
$iconExpected = Join-Path $setupRoot 'AST.ico'
function Read-AstUninstallView([Microsoft.Win32.RegistryView]$View) {
  $rootKey = $null
  $key = $null
  try {
    $rootKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,$View)
    $key = $rootKey.OpenSubKey($unregSubkey,$false)
    if ($null -eq $key) { return @{ read = $true; present = $false; expected_entry = $false } }
    $display = [string]$key.GetValue('DisplayName','')
    $displayIcon = ([string]$key.GetValue('DisplayIcon','')).Trim().Trim('"')
    $target = ([string]$key.GetValue('UninstallString','')).Trim().Trim('"')
    return @{ read = $true; present = $true;
              expected_entry = ($display -ceq 'AST 1.2 Preview' -and $target -ieq $uninstallerExpected -and $displayIcon -ieq $iconExpected) }
  } catch {
    return @{ read = $false; present = $false; expected_entry = $false }
  } finally {
    if ($null -ne $key) { $key.Dispose() }
    if ($null -ne $rootKey) { $rootKey.Dispose() }
  }
}
function Get-AstShortcutState {
  $shellPrograms = Read-OwnKnownFolder ([Environment+SpecialFolder]::Programs)
  $shellMenu = Read-OwnKnownFolder ([Environment+SpecialFolder]::StartMenu)
  $candidates = [ordered]@{ shell_programs = $shellPrograms
    shell_startmenu_programs = $(if (Get-OwnFullPath $shellMenu) { Join-Path $shellMenu 'Programs' } else { '' })
    appdata_default = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') }
  $results = [ordered]@{}
  $anyPresent = $false
  $anyVerified = $false
  $anyDiagnosticUnknown = $false
  foreach ($id in $candidates.Keys) {
    $full = Get-OwnFullPath $candidates[$id]
    if (-not $full) {
      $results[$id] = @{recognized_user_folder=$false; probe='SKIPPED_OUTSIDE_OR_EMPTY'; folder_exists=$false; present=$false; expected_target=$false}
      continue
    }
    if (-not (Test-OwnPlainAncestorChain $full)) {
      $anyDiagnosticUnknown = $true
      $results[$id] = @{recognized_user_folder=$true; probe='BLOCKED_PATH_OR_ACCESS'; folder_exists=$false; present=$false; expected_target=$false}
      continue
    }
    $folderExists = $false
    $isPresent = $false
    $isVerified = $false
    $probe = 'CHECKED'
    try {
      $candidate = Join-Path $full 'AST 1.2 Preview.lnk'
      $folderExists = Test-Path -LiteralPath $full -PathType Container -ErrorAction Stop
      if ($folderExists) { $isPresent = Test-Path -LiteralPath $candidate -PathType Leaf -ErrorAction Stop }
      if ($isPresent) {
        $item = Get-Item -LiteralPath $candidate -Force -ErrorAction Stop
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) {
          $shell = New-Object -ComObject WScript.Shell
          $link = $shell.CreateShortcut($candidate)
          $iconParts = ([string]$link.IconLocation).Trim() -split ',\s*', 2
          $shortcutIconOk = $iconParts.Count -eq 2 -and $iconParts[0].Trim('"') -ieq $iconExpected -and $iconParts[1] -ceq '0'
          $isVerified = ($link.TargetPath -ieq $launcherExpected -and $link.Arguments -ceq $argsExpected -and $shortcutIconOk)
          if ($isVerified -and -not $script:verifiedAstShortcut) { $script:verifiedAstShortcut = $candidate }
        }
      }
    } catch {
      $probe = 'UNKNOWN_ACCESS_OR_SHELL'
      $anyDiagnosticUnknown = $true
    }
    $results[$id] = @{recognized_user_folder=$true; probe=$probe; folder_exists=$folderExists;
                     present=$isPresent; expected_target=$isVerified}
    $anyPresent = $anyPresent -or $isPresent
    $anyVerified = $anyVerified -or $isVerified
  }
  return @{ present=$anyPresent; expected_target=$anyVerified; diagnostic_unknown=$anyDiagnosticUnknown; locations=$results }
}
function Get-AstInstallIntegration {
  return @{ hkcu_64=(Read-AstUninstallView ([Microsoft.Win32.RegistryView]::Registry64));
            hkcu_32=(Read-AstUninstallView ([Microsoft.Win32.RegistryView]::Registry32));
            shortcut=(Get-AstShortcutState) }
}
$install = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru -Wait
Assert ($install.ExitCode -eq 0) 'NSIS standard-user install exit code was not zero'
$installIntegration = Get-AstInstallIntegration
$installIntegrationPassed = (($installIntegration.hkcu_64.expected_entry -or $installIntegration.hkcu_32.expected_entry) -and $installIntegration.shortcut.expected_target)
@{ scope='standard-user per-user integration before running AST'; result=$installIntegration;
   expected_integration_present=$installIntegrationPassed } |
  ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $Out 'install-integration.json') -Encoding UTF8
Assert (-not (Test-Path -LiteralPath $env:AST_HOME)) 'Setup unexpectedly initialized AST data'
Assert (([Environment]::GetEnvironmentVariable('Path','Machine') -ceq $beforeMachine) -and
        ([Environment]::GetEnvironmentVariable('Path','User') -ceq $beforeUser)) 'Setup unexpectedly changed PATH'
$mf = Get-Content -LiteralPath (Join-Path $setupRoot 'WINDOWS-DRAFT-SHA256.json') -Raw | ConvertFrom-Json
Assert ($mf.source_tree -ceq '1ff795c721524c612472f72b1158adcd1041f1c6' -and $mf.source_commit -ceq '52a0a52054c535d06ef84cac321984ca3e32fe52') 'Installer source commit/tree differs'
$matched = 0
foreach ($record in $mf.files.PSObject.Properties) {
  Assert ($record.Name -match '^[A-Za-z0-9_./\-]+$' -and -not ($record.Name.Split('/') -contains '..')) 'Unsafe installed manifest name'
  $file = Join-Path $setupRoot ($record.Name.Replace('/','\'))
  Assert ((Get-AstSha256Hex $file) -ieq $record.Value) 'Installed payload hash mismatch'
  $matched += 1
}
Assert ($matched -eq 248) 'Installed manifest file count changed'
Assert ($mf.icons.'ast.ico' -ceq 'd62d3cb3ff43145b8a227b3ac8ee8191075c2d2c0d1ed5e71fbd8bf2495c93d7' -and
        $mf.icons.'ast-setup.ico' -ceq '87ad7a033ac6e41c7267a7636ecb91af981eb3c5d8c8b7994a27edd89b184746' -and
        (Get-AstSha256Hex $iconExpected) -ceq $mf.icons.'ast.ico') 'Branded package icons differ'
foreach ($vendor in @('node.exe','rg.exe')) {
  Assert (@(Get-ChildItem -LiteralPath $setupRoot -Recurse -File -Filter $vendor).Count -eq 0) 'Setup unexpectedly bundles a vendor tool'
}
$launcher = Join-Path $setupRoot 'AST-Preview.cmd'
function Ast([string[]]$Argv) {
  $raw = & $launcher @Argv
  if ($LASTEXITCODE -ne 0) { throw ('AST CLI failed: ' + $Argv[0]) }
  return ($raw | Out-String | ConvertFrom-Json)
}
$v = Ast @('version')
Assert ($v.AST -ceq '1.2.0-preview.2') 'AST launcher did not start expected app/version'
$null = Ast @('init')
$start = Ast @('doctor')
$requested = @('WF-IMAGE','WF-GLB','WF-CHARACTER','WF-ANIMATION','WF-GAMEPLAY')
foreach ($w in $requested) {
  $entry=$start.agent_ready.PSObject.Properties[$w]
  Assert ($null -ne $entry -and $entry.Value -eq $false) 'Fresh AST reported readiness before validation'
}
Assert (-not $start.external_agent_authorized) 'Fresh AST unexpectedly authorized an external AI agent'
$plan = Ast @('toolbox')
Assert (@($plan.rows).Count -eq 47 -and @($plan.workflows | Where-Object active).Count -eq 5) 'Unexpected native toolbox rows/workflows'
Assert (@($plan.rows | Where-Object {$_.category -ne 'placeholder' -and $_.id -ne 'Blender Python'}).Count -eq 40) 'Unexpected default toolbox count'
Assert ($plan.legacy_skill_counts.total -eq 111 -and -not $plan.external_agent_authorized) 'Unexpected skill registry or authorization state'
Assert (-not (Test-Path -LiteralPath (Join-Path $env:AST_HOME 'tools'))) 'Init unexpectedly installed a vendor tool'
Assert ((Get-Item -LiteralPath $NodeBinary).PSIsContainer -eq $false) 'Missing hosted runner Node'
$n = Ast @('tool-link','--tool','node','--source',$NodeBinary,'--confirm-link')
Assert ($n.state -ceq 'READY' -and $n.origin -ceq 'manual') 'Manual Node link was not verified'
$tested = @('WF-IMAGE','WF-GLB','WF-CHARACTER','WF-ANIMATION')
$rgStatus = 'NOT_RUN_HOST_RG_NOT_PRESENT'
if ($RgBinary) {
  try {
    $rgi = Ast @('tool-link','--tool','rg','--source',$RgBinary,'--confirm-link')
    Assert ($rgi.state -ceq 'READY' -and $rgi.origin -ceq 'manual') 'Existing hosted Ripgrep could not be verified'
    $tested += 'WF-GAMEPLAY'
    $rgStatus = 'HOST_PREINSTALLED_VERIFIED'
  } catch { $rgStatus = 'NOT_RUN_HOST_RG_NOT_VERIFIED' }
}
$nativeResult = [ordered]@{}
$proofs = @{}
foreach ($w in $tested) {
  $first = Ast @('self-test','--workflow',$w)
  Assert ($first.verified -eq 1 -and $first.agent_ready -and -not $first.external_agent_authorized -and $first.cache_hits -eq 0) 'Native cold self-test did not validate'
  $again = Ast @('self-test','--workflow',$w)
  Assert ($again.verified -eq 1 -and $again.agent_ready -and -not $again.external_agent_authorized -and $again.cache_hits -eq 1) 'Native replay did not validate'
  Assert ($first.telemetry.ai_calls -eq 0 -and $again.telemetry.ai_calls -eq 0 -and $again.telemetry.external_process_logs -eq 0) 'AI/cache telemetry differs'
  $nativeResult[$w] = @{cold='PASS'; verified_cache='PASS'; cache_hits=$again.cache_hits; ai_calls=0; external_processes_cold=$first.telemetry.external_process_logs}
  $proofs[$w] = @{path=$first.evidence;sha=(Get-AstSha256Hex $first.evidence)}
}
if ($tested -notcontains 'WF-GAMEPLAY') {
  $nativeResult['WF-GAMEPLAY'] = @{cold=$rgStatus;verified_cache='NOT_RUN'}
}
Assert (-not (Test-Path -LiteralPath (Join-Path $env:AST_HOME 'tools'))) 'Manual link unexpectedly installed a vendor tool'
$uiProc = $null
$base = $null
$logid = 0
function Start-AstUi {
  $script:logid += 1
  $uiStd = Join-Path $Out ('ui-' + $script:logid + '.txt')
  $uiErr = Join-Path $Out ('ui-' + $script:logid + '.err')
  $py = Join-Path $setupRoot 'runtime\python.exe'
  $entry = Join-Path $setupRoot 'app\launcher.py'
  $args = '-I -B -X utf8 "' + $entry + '" ui'
  $script:uiProc = Start-Process -FilePath $py -ArgumentList $args -PassThru -RedirectStandardOutput $uiStd -RedirectStandardError $uiErr
  for ($i=0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 150
    if ($script:uiProc.HasExited) { throw 'Native AST UI process exited during startup' }
    if (Test-Path -LiteralPath $uiStd) {
      $line = Get-Content -LiteralPath $uiStd | Select-Object -First 1
      if ($line -match '^http://127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{30,}\/$') {
        $script:base = [Uri]$line
        return
      }
    }
  }
  throw 'Native AST UI did not expose its loopback URL'
}
function Stop-AstUi {
  if ($null -ne $script:uiProc -and -not $script:uiProc.HasExited) {
    $script:uiProc.Kill()
    $script:uiProc.WaitForExit(5000) | Out-Null
  }
  if ($null -ne $script:uiProc) { $script:uiProc.Dispose() }
  $script:uiProc = $null
}
function Api([string]$Route, [object]$Data = $null) {
  $target = [Uri]::new($script:base,$Route)
  Assert ($target.IsLoopback -and $target.Host -ceq '127.0.0.1') 'UI endpoint left the loopback address'
  $client = [System.Net.WebClient]::new()
  $client.Proxy = $null
  $client.Encoding = [Text.Encoding]::UTF8
  try {
    if ($null -eq $Data) { return ($client.DownloadString($target) | ConvertFrom-Json) }
    $client.Headers['Content-Type'] = 'application/json'
    $client.Headers['Origin'] = 'http://' + $target.Authority
    return ($client.UploadString($target, 'POST', ($Data | ConvertTo-Json -Depth 10 -Compress)) | ConvertFrom-Json)
  } finally { $client.Dispose() }
}
try {
  Start-AstUi
  $uiClient = [System.Net.WebClient]::new()
  $uiClient.Proxy = $null
  try {
    $html = [Convert]::ToBase64String($uiClient.DownloadData($script:base))
    $css = [Convert]::ToBase64String($uiClient.DownloadData([Uri]::new($script:base,'style.css')))
    Assert ($html -ceq [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $setupRoot 'app\ui\index.html')))) 'Native launch served a different branded UI'
    Assert ($css -ceq [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $setupRoot 'app\ui\style.css')))) 'Native launch served different branded styles'
  } finally { $uiClient.Dispose() }
  $up = Api 'api/updates'
  Assert ($up.state -ceq 'NO_KEY' -and -not $up.auto -and -not $up.install -and -not $up.supported -and -not $up.can_install -and $up.current -ceq '1.2.0-preview.2') 'Unpinned update defaults are not safely disabled'
  foreach ($route in @('api/updates-policy','api/updates-install')) {
    $denied = $false
    try { $null = Api $route @{enabled=$true} }
    catch {
      $e = $_.Exception
      while ($e -and -not ($e -is [System.Net.WebException])) { $e=$e.InnerException }
      if ($e -and $e.Response -and [int]$e.Response.StatusCode -eq 409) { $denied = $true }
    }
    Assert $denied 'Unpinned preview accepted an automatic update opt-in'
  }
  $unchanged = Api 'api/updates-check' @{}
  Assert ($unchanged.state -ceq 'NO_KEY' -and -not (Test-Path -LiteralPath (Join-Path $env:AST_HOME 'updates'))) 'Unexpected package staging in the unpinned preview'
  $loc = Api 'api/locale'
  Assert ($loc.locale -ceq 'vi') 'Fresh locale is not Vietnamese'
  foreach ($lang in @('vi','en','zh-Hans')) {
    $changed = Api 'api/locale' @{locale=$lang}
    Assert ($changed.locale -ceq $lang) 'Locale round-trip did not return selected language'
    $loc = Api 'api/locale'
    Assert ($loc.locale -ceq $lang -and $loc.labels.PSObject.Properties[$lang].Value.'app.title') 'Requested localized UI strings missing'
  }
  $snapshot = Api 'api/toolbox'
  Assert (@($snapshot.rows).Count -eq 47 -and -not $snapshot.external_agent_authorized) 'Unexpected toolbox API catalog'
  $offerCheck='NOT_RUN_NO_MISSING_APPROVED_TOOL'
  $offerTarget=@($snapshot.rows | Where-Object {$_.state -ceq 'MISSING' -and $_.mode -ceq 'AUTO_INSTALLABLE'} | Select-Object -First 1)
  if ($offerTarget.Count -eq 1) {
    $review=Api 'api/toolbox-offer' @{tools=@($offerTarget[0].id)}
    Assert ($review.state -ceq 'CONSENT_REQUIRED' -and @($review.items).Count -eq 1 -and $review.items[0].tool -ceq $offerTarget[0].id) 'Tool review does not match selected option'
    $decline=Api 'api/toolbox-decline' @{nonce=$review.nonce}
    Assert ($decline.state -ceq 'DECLINED' -and -not (Test-Path -LiteralPath (Join-Path $env:AST_HOME 'tools'))) 'Decline unexpectedly initiated provisioning'
    $offerCheck='PASS'
  }
  $sampleHash = @{}
  $sampleFiles = @{ 'WF-IMAGE'='sample.png'; 'WF-GLB'='sample.glb'; 'WF-CHARACTER'='rig.glb';
                    'WF-ANIMATION'='rig.glb'; 'WF-GAMEPLAY'='sample.cs' }
  foreach ($wf in $tested) {
    $sample = Join-Path (Join-Path $setupRoot 'app\samples') $sampleFiles[$wf]
    $raw = [IO.File]::ReadAllBytes($sample)
    $digest = (Get-AstSha256Hex $sample)
    $requestBody = @{workflow=$wf;filename=$sampleFiles[$wf];bytes=[Convert]::ToBase64String($raw)}
    if ($wf -ceq 'WF-GAMEPLAY') { $requestBody['query']='Awake' }
    $job = Api 'api/inspect' $requestBody
    $expected = if ($wf -ceq 'WF-GAMEPLAY') {'DONE'} else {'REVIEW_REQUIRED'}
    Assert ($job.state -ceq $expected -and $job.success -eq 1 -and -not $job.PSObject.Properties['agent_ready']) 'Windows selected-file check failed or falsely set self-test readiness'
    $receipt = Api ('api/receipt/'+$job.job_id)
    $record = $receipt.items.PSObject.Properties['Upload'+$digest.Substring(0,20)].Value
    Assert ($record.input_hash -ceq $digest -and $receipt.workflow_id -ceq $wf) 'Windows selected-file receipt refers to a different file/flow'
    $sampleHash[$wf] = $digest
  }
  $closing = Api 'api/quit' @{}
  Assert ($closing.state -ceq 'CLOSING' -and $script:uiProc.WaitForExit(8000)) 'Studio did not exit cleanly'
  Assert (-not (Test-Path -LiteralPath (Join-Path $env:AST_HOME 'config\release-attempt.json'))) 'An unpinned application attempted an upgrade'
  Stop-AstUi
  Start-AstUi
  Assert ((Api 'api/locale').locale -ceq 'zh-Hans') 'Locale not retained across native app restart'
  $renewed=Api 'api/toolbox'
  foreach ($w in $tested) {
    $actual = @($renewed.workflows | Where-Object {$_.id -ceq $w})
    Assert ($actual.Count -eq 1 -and $actual[0].ready) 'Verified workflow did not retain readiness across restart'
  }
  Assert (-not $renewed.external_agent_authorized) 'Native setup unexpectedly authorized external AI'
} finally { Stop-AstUi }

# Separate binary/launcher contract evidence from actual desktop/browser visibility.
Assert ((Get-AstSha256Hex $launcherExpected) -ceq 'd72294fb338bc2fc8896d25a7395a4db466425427e1559e77185d5135a830681') 'Installed pythonw identity mismatch'
Assert ((Get-AstSha256Hex $entryExpected) -ceq '93cecf82dead168d4f651a9b152848678f32a0be177505c0968a591dccd38f86') 'Installed launcher entry mismatch'
Assert ($null -ne $script:verifiedAstShortcut) 'Installed Start link did not bind to pythonw and the app entry'
$runtime = Join-Path $setupRoot 'runtime\python.exe'
$output = & $runtime -I -B -X utf8 (Join-Path $PSScriptRoot 'controlled-launch.py') (Join-Path $setupRoot 'app') 2>$null
Assert ($LASTEXITCODE -eq 0 -and ($output -join '') -eq 'PACKAGED_CONTROLLED_DISPATCH_PASS') 'Controlled browser dispatch and fallback checks did not pass'
function Get-OwnedAstPythonw {
  $result = @()
  foreach ($p in @(Get-CimInstance -ClassName Win32_Process -Filter "Name='pythonw.exe'" -ErrorAction Stop)) {
    if ($p.ExecutablePath -ine $launcherExpected -or $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { continue }
    $o = Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction Stop
    if ($o.ReturnValue -eq 0 -and $o.Sid -ceq $ExpectedUserSid) { $result += $p }
  }
  return $result
}
$oldHome=$env:AST_HOME
$env:AST_HOME=Join-Path $Out 'browser-shortcut-workspace'
$browserGui=@{outcome='NOT_RUN';reason='DesktopProbeUnavailable'}
$linkSpawn=@{attempted=$false;exact_image_args_sid_session=$false}
$beforePids=@()
$pidProofPossible=$false
try {
  try {
    $beforePids=@(Get-OwnedAstPythonw | ForEach-Object ProcessId)
    $pidProofPossible=$true
  } catch { }
  $pwsh = Get-Command pwsh.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -ne $pwsh -and $pidProofPossible) {
    # A missing/corrupt result cannot license a second shortcut attempt.
    $browserGui=@{outcome='NOT_VERIFIED';reason='UnrecognizedGuiFixtureResult'}
    $guiText = & $pwsh.Source -NoProfile -NonInteractive -STA -File (Join-Path $PSScriptRoot 'test-default-browser-window.ps1') -Tool AST -Shortcut Programs -Phase ColdWindow -ExecutableSHA256 'd72294fb338bc2fc8896d25a7395a4db466425427e1559e77185d5135a830681' -EntrySHA256 '93cecf82dead168d4f651a9b152848678f32a0be177505c0968a591dccd38f86' 2>$null
    try {
      $parsed = ($guiText -join '') | ConvertFrom-Json
      if ($parsed.outcome -cin @('PASS','FAIL','NOT_RUN','NOT_VERIFIED') -and $parsed.reason -cmatch '^[A-Za-z0-9]{1,80}$') {
        $browserGui=@{outcome=$parsed.outcome;reason=$parsed.reason}
      }
    } catch { }
  }
  if ($browserGui.outcome -eq 'NOT_RUN' -and $pidProofPossible) {
    # The GUI preflight has not launched this link. This is the sole .lnk start
    # for ineligible hosts, and proves process wiring only, not browser GUI.
    $info=[Diagnostics.ProcessStartInfo]::new()
    $info.FileName=$script:verifiedAstShortcut; $info.Verb='open'; $info.UseShellExecute=$true
    $linkSpawn.attempted=$true
    try {
      $starter=[Diagnostics.Process]::Start($info)
      if ($null -ne $starter) { $starter.Dispose() }
      for ($i=0;$i -lt 36;$i++) {
        foreach ($app in @(Get-OwnedAstPythonw)) {
          if ($beforePids -contains $app.ProcessId -or -not $app.CommandLine) { continue }
          $tail=' -I -B -X utf8 "'+$entryExpected+'" ui --open-browser'
          $expected1='"'+$launcherExpected+'"'+$tail
          $expected2=$launcherExpected+$tail
          if ($app.CommandLine.Trim() -ieq $expected1 -or $app.CommandLine.Trim() -ieq $expected2) {
            $linkSpawn.exact_image_args_sid_session=$true
            break
          }
        }
        if ($linkSpawn.exact_image_args_sid_session) { break }
        Start-Sleep -Milliseconds 250
      }
    } catch { }
  }
} finally {
  $env:AST_HOME=$oldHome
  if ($pidProofPossible) {
    try {
      foreach ($app in @(Get-OwnedAstPythonw)) {
        if ($beforePids -notcontains $app.ProcessId) {
          Stop-Process -Id $app.ProcessId -ErrorAction SilentlyContinue
          $finished = Get-Process -Id $app.ProcessId -ErrorAction SilentlyContinue
          if ($null -ne $finished) { $null=$finished.WaitForExit(1500); $finished.Dispose() }
        }
      }
    } catch { }
  }
}
$vendorProof = [ordered]@{mode='none'; stage='NOT_RUN'}
$vendorFiles = @()

$marker = Join-Path $env:AST_HOME 'preserve-user-data.txt'
Set-Content -LiteralPath $marker -Value 'synthetic private data retention check' -Encoding Ascii
$markSha = (Get-AstSha256Hex $marker)

$uninstaller = Join-Path $setupRoot 'Uninstall.exe'
$un = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait -WorkingDirectory $env:TEMP
Assert ($un.ExitCode -eq 0) 'Uninstaller returned nonzero'
for ($i=0; $i -lt 30 -and (Test-Path -LiteralPath $setupRoot); $i++) {
  Start-Sleep -Milliseconds 200
}
$uninstallIntegration = Get-AstInstallIntegration
$installFilesRemoved = -not (Test-Path -LiteralPath $setupRoot)
$uninstallIntegrationPassed = ($uninstallIntegration.hkcu_64.read -and $uninstallIntegration.hkcu_32.read -and
  -not ($uninstallIntegration.hkcu_64.present -or $uninstallIntegration.hkcu_32.present -or $uninstallIntegration.shortcut.present -or $uninstallIntegration.shortcut.diagnostic_unknown))
Assert ((Get-AstSha256Hex $marker) -ceq $markSha) 'Uninstaller damaged retained user data'
foreach ($fp in $proofs.Values) { Assert ((Get-AstSha256Hex $fp.path) -ceq $fp.sha) 'Uninstaller damaged a workflow proof' }
foreach ($fp in $vendorFiles) { Assert ((Get-AstSha256Hex $fp.path) -ceq $fp.sha) 'Uninstaller damaged a per-user vendor file or workflow proof' }
Assert (([Environment]::GetEnvironmentVariable('Path','Machine') -ceq $beforeMachine) -and
        ([Environment]::GetEnvironmentVariable('Path','User') -ceq $beforeUser)) 'Lifecycle changed PATH'
@{ native_os = [Environment]::OSVersion.Version.ToString(); standard_user = $true; verified_profile = $profileFlags; installed_manifest_matched = $matched;
   setup_manifest_present = $true; native_branded_ui_served = $true; branded_icon_paths_and_hash = $installIntegrationPassed; workflow_results = $nativeResult; native_vendor_offer_decline = $offerCheck;
   selected_input_hashes = $sampleHash; toolbox_default_rows=40; toolbox_full_rows=47; locales = @('vi','en','zh-Hans');
   updater_preview='NO_KEY'; rejected_unsigned_auto_activation=$true; clean_studio_exit=$true;
   production_auto_install='NOT_RUN_NO_TRUST_PINS'; locale_persisted = $true; no_tools_bundled_by_setup = $true;
   no_tool_files_downloaded_or_bundled = ($VendorMode -ceq 'none'); paths_unchanged = $true;
   vendor_qa = $vendorProof; vendor_payload_retained = ($vendorFiles.Count -gt 0);
   uninstalled = ($installFilesRemoved -and $uninstallIntegrationPassed); user_data_retained = $true;
   payload_removed = $installFilesRemoved; before_uninstall_integration = $installIntegration;
   after_uninstall_integration = $uninstallIntegration; install_integration_pass = $installIntegrationPassed;
   uninstall_integration_clear = $uninstallIntegrationPassed;
   native_lifecycle_pass = ($installIntegrationPassed -and $installFilesRemoved -and $uninstallIntegrationPassed);
   real_node_auto_download = $(if ($VendorMode -ceq 'all') {'PASS'} else {'NOT_RUN'});
   real_rg_auto_download = $(if ($VendorMode -cne 'none') {'PASS'} else {'NOT_RUN'}); ripgrep_baseline=$rgStatus;
   packaged_controlled_local_browser='PASS'; shortcut_pythonw_target='PASS'; shortcut_process_contract=$linkSpawn; default_browser_gui=$browserGui;
   rendered_browser_screenshot = 'NOT_RUN'; external_ai = 'NOT_AUTHORIZED'
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Out 'evidence.json') -Encoding UTF8
