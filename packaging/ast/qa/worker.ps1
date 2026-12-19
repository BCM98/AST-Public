param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$NodeBinary,
  [Parameter(Mandatory=$true)][string]$Out,
  [Parameter(Mandatory=$true)][string]$ExpectedUserSid,
  [string]$RgBinary = '',
  [ValidateSet('none','rg','all')][string]$VendorMode = 'none',
  [switch]$HydratedChild
)
if ($VendorMode -cnotin @('none','all')) { throw 'Unexpected QA scope' }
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
$launchArgsExpected = '-I -B -X utf8 "' + (Join-Path $setupRoot 'app\launcher.py') + '" ui --open-browser'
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
          $isVerified = ($link.TargetPath -ieq $launcherExpected -and $link.Arguments -ceq $launchArgsExpected -and $shortcutIconOk)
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
$expected = Get-Content -Raw -LiteralPath (Join-Path (Split-Path $PSCommandPath -Parent) 'expected.json') | ConvertFrom-Json
Assert ($mf.source_tree -ceq $expected.tree -and $mf.source_commit -ceq $expected.commit) 'Installer source commit/tree differs'
$matched = 0
foreach ($record in $mf.files.PSObject.Properties) {
  Assert ($record.Name -match '^[A-Za-z0-9_./\-]+$' -and -not ($record.Name.Split('/') -contains '..')) 'Unsafe installed manifest name'
  $file = Join-Path $setupRoot ($record.Name.Replace('/','\'))
  Assert ((Get-AstSha256Hex $file) -ieq $record.Value) 'Installed payload hash mismatch'
  $matched += 1
}
$installedFiles=@(Get-ChildItem -LiteralPath $setupRoot -Recurse -File).Count
Assert ($matched -ge 248 -and $installedFiles -eq ($matched + 2)) 'Installed manifest file count changed'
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
Assert ($v.AST -ceq '1.2.0-preview.3') 'AST launcher did not start expected app/version'
$freshMap=Join-Path $Out 'lotus50'
$null=Ast @('map3d-preview','--preset','lotus50','--output',$freshMap)
Assert ((Test-Path -LiteralPath (Join-Path $freshMap 'ui/map3d/index.html')) -and (Test-Path -LiteralPath (Join-Path $freshMap 'map-report.json'))) 'Installed bundled 50m preset missing'
$null = Ast @('init')
$start = Ast @('doctor')
$requested = @('WF-IMAGE','WF-GLB','WF-CHARACTER','WF-ANIMATION','WF-GAMEPLAY')
foreach ($w in $requested) {
  $entry=$start.agent_ready.PSObject.Properties[$w]
  Assert ($null -ne $entry -and $entry.Value -eq $false) 'Fresh AST reported readiness before validation'
}
Assert (-not $start.external_agent_authorized) 'Fresh AST unexpectedly authorized an external AI agent'
$plan = Ast @('toolbox')
Assert (@($plan.rows).Count -eq 47 -and @($plan.workflows | Where-Object active).Count -ge 5) 'Unexpected native toolbox rows/workflows'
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
  $args = '-I -B -X utf8 "' + $entry + '" ui --no-open-browser'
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
  Assert ($up.state -ceq 'NO_KEY' -and -not $up.auto -and -not $up.install -and -not $up.supported -and -not $up.can_install -and $up.current -ceq '1.2.0-preview.3') 'Unpinned update defaults are not safely disabled'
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
# Isolate only AST data and AST's discovery env for this child. Do not remove or modify
# preinstalled programs; leave both PATH registry scopes and process PATH unchanged.
$vendorProof = [ordered]@{mode=$VendorMode; stage='NOT_RUN'}
$vendorFiles = @()
if ($VendorMode -cne 'none') {
  $pins = @{
    node=@{version='26.15.0';url='https://nodejs.org/dist/v26.15.0/win-x64/node.exe';
      source='https://nodejs.org/download/release/v26.15.0/SHASUMS256.txt.asc';bytes=99895112;exeBytes=99895112;
      payload='833569f1bb586ea2e7547383f02b5f1fc3fb70fd9204399c40625603c3794588';
      exe='833569f1bb586ea2e7547383f02b5f1fc3fb70fd9204399c40625603c3794588'}
    rg=@{version='15.2.0';url='https://github.com/BurntSushi/ripgrep/releases/download/15.2.0/ripgrep-15.2.0-x86_64-pc-windows-msvc.zip';
      source='https://api.github.com/repos/BurntSushi/ripgrep/releases/tags/15.2.0';bytes=1789611;exeBytes=4218880;
      payload='71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5';
      exe='14231169855ec5205cf5a1b6f1db358ff4aed4247c86b69ce8aae647c77f6680'}
  }
  function Assert-VendorOffer($Offer, [string[]]$Selection) {
    Assert ($Offer.state -ceq 'CONSENT_REQUIRED' -and $Offer.nonce -cmatch '^[A-Za-z0-9_-]{43}$' -and
            $Offer.expires_in -gt 0 -and $Offer.expires_in -le 300 -and @($Offer.items).Count -eq $Selection.Count) 'Vendor offer has unexpected selection or consent metadata'
    foreach ($id in $Selection) {
      $matchesOffer=@($Offer.items | Where-Object {$_.tool -ceq $id})
      Assert ($matchesOffer.Count -eq 1) 'Vendor offer selected a different tool'
      $item=$matchesOffer[0]
      $pin=$pins[$id]
      Assert ($item.version -ceq $pin.version -and $item.url -ceq $pin.url -and $item.checksum_source -ceq $pin.source -and
              $item.sha256 -ceq $pin.payload -and $item.bytes -eq $pin.bytes -and
              $item.scope -ceq 'per-user' -and $item.architecture -ceq 'windows-x64') 'Vendor offer did not match the independently approved official pin'
    }
  }
  function Assert-NoVendorFiles {
    Assert (-not (Test-Path -LiteralPath $vendorToolDir) -and -not (Test-Path -LiteralPath $vendorConfig)) 'Vendor bytes or configuration appeared without consent'
  }
  $selectedVendors=@('rg')
  $vendorFlows=@('WF-GAMEPLAY')
  if ($VendorMode -ceq 'all') {
    $selectedVendors=@('node','rg')
    $vendorFlows+=@('WF-GLB','WF-CHARACTER','WF-ANIMATION')
  }
  $savedHome=$env:AST_HOME
  $savedProgramFiles=$env:ProgramFiles
  $savedProgramW6432=$env:ProgramW6432
  $vendorProof.stage='isolate'
  try {
    $env:AST_HOME=Join-Path $actualUserProfile 'AST-Vendor-QA-Workspace'
    $emptyDiscovery=Join-Path $actualUserProfile 'AST-Vendor-QA-EmptyDiscovery'
    Assert ((Test-OwnPlainAncestorChain $env:AST_HOME) -and (Test-OwnPlainAncestorChain $emptyDiscovery) -and
            -not (Test-Path -LiteralPath $env:AST_HOME) -and -not (Test-Path -LiteralPath $emptyDiscovery)) 'Vendor QA must use wholly fresh local per-user paths'
    $null=New-Item -ItemType Directory -Path $emptyDiscovery
    $env:ProgramFiles=$emptyDiscovery
    $env:ProgramW6432=$emptyDiscovery
    $vendorToolDir=Join-Path $env:AST_HOME 'tools'
    $vendorConfig=Join-Path $env:AST_HOME 'config\tools.json'
    $null=Ast @('init')
    Start-AstUi
    $initialVendor=Api 'api/toolbox'
    Assert ($initialVendor.auto_install_supported -and -not $initialVendor.external_agent_authorized -and
            @($initialVendor.workflows | Where-Object ready).Count -eq 0) 'New vendor scope was not empty or not eligible'
    foreach ($id in @('node','rg')) {
      $rows=@($initialVendor.rows | Where-Object {$_.id -ceq $id})
      Assert ($rows.Count -eq 1 -and $rows[0].state -ceq 'MISSING' -and $rows[0].mode -ceq 'AUTO_INSTALLABLE') 'Runner tool leaked into process-local discovery'
    }
    Assert (($initialVendor.required_downloads.tool -join ',') -ceq 'node,rg') 'One-click display did not inventory exactly the two missing tools'
    foreach ($item in $initialVendor.required_downloads) {
      $pin=$pins[$item.tool]
      Assert ($item.sha256 -ceq $pin.payload -and $item.url -ceq $pin.url -and $item.bytes -eq $pin.bytes -and $item.version -ceq $pin.version -and $item.scope -ceq 'per-user' -and $item.architecture -ceq 'windows-x64') 'Displayed plan does not match reviewed files'
    }
    Assert-NoVendorFiles
    $vendorProof.isolated_discovery_and_false_ready=$true

    $vendorProof.stage='review-decline'
    $singleOffer=Api 'api/toolbox-offer' @{tools=@('rg')}
    Assert-VendorOffer $singleOffer @('rg')
    Assert-NoVendorFiles
    $withoutConsentRejected=$false
    try {
      $null=Api 'api/toolbox-confirm' @{nonce=$singleOffer.nonce;consent=$false}
    } catch {
      $caught=$_.Exception
      while ($null -ne $caught -and $caught -isnot [System.Net.WebException]) { $caught=$caught.InnerException }
      if ($null -ne $caught -and $null -ne $caught.Response) {
        $response=$caught.Response
        $withoutConsentRejected=([int]$response.StatusCode -eq 409)
        $response.Close()
      }
    }
    Assert $withoutConsentRejected 'Confirm without explicit true was not rejected'
    Assert-NoVendorFiles
    $declined=Api 'api/toolbox-decline' @{nonce=$singleOffer.nonce}
    Assert ($declined.state -ceq 'DECLINED' -and -not $declined.external_agent_authorized) 'Declining the one exact selected tool did not work'
    Assert-NoVendorFiles
    $vendorProof.before_consent_and_decline_no_vendor_files=$true
    $vendorProof.explicit_false_rejected=$true

    $vendorProof.stage='approved-real-provision'
    $approved=Api 'api/toolbox-offer' @{tools=@($initialVendor.required_downloads.tool)}
    Assert-VendorOffer $approved $selectedVendors
    Assert-NoVendorFiles
    $vendorProof.reviewed_tools=$selectedVendors
    # This exact mode was opted in by the disposable runner's authorized QA trigger.
    # Use AST Studio's actual confirmation endpoint, never curl/replace a vendor binary.
    $done=Api 'api/toolbox-confirm' @{nonce=$approved.nonce;consent=$true}
    $vendorProof.batch_state=@('INSTALLED','PARTIAL','FAILED') | Where-Object {$_ -ceq $done.state} | Select-Object -First 1
    $vendorProof.install_states=@($done.tools | ForEach-Object {
      Assert ($_.tool -cin $selectedVendors -and $_.state -cin @('READY','FAILED') -and $_.reason -cmatch '^[A-Z_]{1,44}$') 'Unexpected vendor response'
      @{tool=$_.tool;state=$_.state;reason=$_.reason}
    })
    Assert ($done.state -ceq 'INSTALLED' -and @($done.tools).Count -eq $selectedVendors.Count -and -not $done.external_agent_authorized) 'Real vendor install did not completely succeed'
    $vendorProof.stage='readback-pinned-payload'
    $actualTools=@(Get-ChildItem -LiteralPath $vendorToolDir -Force | Sort-Object Name)
    Assert ((($actualTools | ForEach-Object Name) -join ',') -ceq ($selectedVendors -join ',')) 'Not exactly the selected vendor directories'
    $config=Get-Content -LiteralPath $vendorConfig -Raw | ConvertFrom-Json
    Assert (@($config.PSObject.Properties).Count -eq $selectedVendors.Count) 'Tool receipt count did not match approved selection'
    $vendorFiles+=@{path=$vendorConfig;sha=(Get-AstSha256Hex $vendorConfig)}
    $vendorProof.tools=[ordered]@{}
    foreach ($id in $selectedVendors) {
      $pin=$pins[$id]
      $listing=@($done.tools | Where-Object {$_.tool -ceq $id})
      Assert ($listing.Count -eq 1 -and $listing[0].state -ceq 'READY' -and $listing[0].version -ceq $pin.version) 'Confirmed installer did not return the selected exact version'
      $dir=Join-Path $vendorToolDir $id
      $expectedDir=Join-Path $dir $pin.version
      $expectedExe=Join-Path $expectedDir ($id+'.exe')
      Assert ((Test-OwnPlainAncestorChain $expectedExe) -and
              @(Get-ChildItem -LiteralPath $dir -Force).Count -eq 1 -and
              @(Get-ChildItem -LiteralPath $expectedDir -Force).Count -eq 1) 'Vendor added files outside the exact final single-executable layout'
      $sha=Get-AstSha256Hex $expectedExe
      $status=Ast @('tool-status','--tool',$id)
      $record=$config.PSObject.Properties[$id].Value
      Assert ($sha -ceq $pin.exe -and (Get-Item -LiteralPath $expectedExe).Length -eq $pin.exeBytes -and
              $record.path -ieq $expectedExe -and $record.version -ceq $pin.version -and
              $record.sha256 -ceq $sha -and $record.vendor_sha256 -ceq $pin.payload -and $record.origin -ceq 'vendor' -and
              $status.path -ieq $expectedExe -and $status.version -ceq $pin.version -and
              $status.sha256 -ceq $sha -and $status.origin -ceq 'vendor' -and $status.state -ceq 'READY') 'Vendor receipt, byte hash, location or live health did not match'
      $vendorFiles+=@{path=$expectedExe;sha=$sha}
      $vendorProof.tools[$id]=@{version=$pin.version;exe_sha256=$sha;exe_bytes=$pin.exeBytes;payload_sha256_receipt=$pin.payload;origin='vendor'}
    }

    $vendorProof.stage='workflow-proofs'
    $health=Api 'api/health'
    Assert (-not $health.external_agent_authorized) 'Provisioning unexpectedly authorized AI'
    $vendorProof.workflows=[ordered]@{}
    foreach ($wf in $vendorFlows) {
      $entry=$done.self_tests.PSObject.Properties[$wf].Value
      Assert ($entry.verified -eq 1 -and $entry.job_id -cmatch '^J[0-9a-f]{14}$' -and
              $done.workflows_ready.PSObject.Properties[$wf].Value -eq $true -and
              $health.agent_ready.PSObject.Properties[$wf].Value -eq $true) 'Install did not run and verify the expected workflow automatically'
      $original=Ast @('validate','--job',$entry.job_id)
      Assert ($original.verified -eq 1 -and (Test-OwnPlainAncestorChain $original.manifest) -and
              $original.manifest.StartsWith($env:AST_HOME+'\',[StringComparison]::OrdinalIgnoreCase)) 'Auto-run proof did not validate inside isolated vendor workspace'
      $again=Ast @('self-test','--workflow',$wf)
      Assert ($again.verified -eq 1 -and $again.cache_hits -eq 1 -and $again.agent_ready -and
              $again.telemetry.ai_calls -eq 0 -and $again.telemetry.external_process_logs -eq 0) 'Vendor workflow did not reuse its validated proof'
      $vendorFiles+=@{path=$original.manifest;sha=(Get-AstSha256Hex $original.manifest)}
      $vendorProof.workflows[$wf]=@{first_auto_validation='PASS';verified=1;cached_replay='PASS';ai_calls_replay=0}
    }
    Assert (-not $health.agent_ready.'WF-IMAGE') 'Unrelated workflow became ready without its own test'
    if ($VendorMode -ceq 'rg') {
      foreach ($wf in @('WF-GLB','WF-CHARACTER','WF-ANIMATION')) {
        Assert (-not $health.agent_ready.PSObject.Properties[$wf].Value) 'Unselected Node workflow falsely became ready'
      }
    }
    $codeFile=Join-Path (Join-Path $setupRoot 'app\samples') 'sample.cs'
    $codeHash=Get-AstSha256Hex $codeFile
    $code=Api 'api/inspect' @{workflow='WF-GAMEPLAY';filename='sample.cs';query='Awake';bytes=[Convert]::ToBase64String([IO.File]::ReadAllBytes($codeFile))}
    Assert ($code.state -ceq 'DONE' -and $code.success -eq 1 -and -not $code.PSObject.Properties['agent_ready']) 'Selected-file gameplay inspection did not validate independently'
    $codeReceipt=Api ('api/receipt/'+$code.job_id)
    Assert ($codeReceipt.workflow_id -ceq 'WF-GAMEPLAY' -and
            $codeReceipt.items.PSObject.Properties['Upload'+$codeHash.Substring(0,20)].Value.input_hash -ceq $codeHash) 'Gameplay receipt did not match the selected source bytes'
    $vendorProof.gameplay_selected_file_sha256=$codeHash
    Stop-AstUi
    Start-AstUi
    $readiness=Api 'api/toolbox'
    foreach ($wf in $vendorFlows) {
      $row=@($readiness.workflows | Where-Object {$_.id -ceq $wf})
      Assert ($row.Count -eq 1 -and $row[0].ready) 'Vendor-enabled readiness did not survive restart'
    }
    Assert (@($readiness.required_downloads).Count -eq 0) 'Repeated setup offered already installed components'
    Assert (-not $readiness.external_agent_authorized) 'Restart unexpectedly authorized AI'
    $vendorProof.readiness_persisted_without_external_ai=$true
    $vendorProof.stage='PASS'
  } catch {
    # Do not print loopback URLs, exception arguments, nonce, credential or profile paths.
    throw ('Vendor QA stopped at: ' + $vendorProof.stage)
  } finally {
    Stop-AstUi
    $env:AST_HOME=$savedHome
    $env:ProgramFiles=$savedProgramFiles
    $env:ProgramW6432=$savedProgramW6432
    $vendorProof | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $Out 'vendor-qa.json') -Encoding UTF8
  }
}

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
   rendered_browser_screenshot = 'NOT_RUN'; external_ai = 'NOT_AUTHORIZED'
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Out 'evidence.json') -Encoding UTF8
