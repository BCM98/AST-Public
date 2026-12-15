param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$NodeBinary,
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
  & $winps -NoLogo -NoProfile -NonInteractive -File $PSCommandPath -Setup $Setup -NodeBinary $NodeBinary -Out $Out -ExpectedUserSid $ExpectedUserSid -HydratedChild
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
$setupRoot = Join-Path $local 'AST-Preview-1.1'
Assert ((Test-OwnPlainAncestorChain $setupRoot) -and (Test-OwnPlainAncestorChain $env:AST_HOME)) 'Install or data path escaped the verified account'
Assert (-not (Test-Path -LiteralPath $setupRoot)) 'Test account must be fresh'
Assert (-not (Test-Path -LiteralPath $env:AST_HOME)) 'Test runtime data must be fresh'
$beforeMachine = [Environment]::GetEnvironmentVariable('Path','Machine')
$beforeUser = [Environment]::GetEnvironmentVariable('Path','User')
$unregSubkey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTPreview11'
$launcherExpected = Join-Path $setupRoot 'AST-Preview.cmd'
$uninstallerExpected = Join-Path $setupRoot 'Uninstall.exe'
function Read-AstUninstallView([Microsoft.Win32.RegistryView]$View) {
  $rootKey = $null
  $key = $null
  try {
    $rootKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,$View)
    $key = $rootKey.OpenSubKey($unregSubkey,$false)
    if ($null -eq $key) { return @{ read = $true; present = $false; expected_entry = $false } }
    $display = [string]$key.GetValue('DisplayName','')
    $target = ([string]$key.GetValue('UninstallString','')).Trim().Trim('"')
    return @{ read = $true; present = $true;
              expected_entry = ($display -ceq 'AST 1.1 Preview' -and $target -ieq $uninstallerExpected) }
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
      $candidate = Join-Path $full 'AST 1.1 Preview.lnk'
      $folderExists = Test-Path -LiteralPath $full -PathType Container -ErrorAction Stop
      if ($folderExists) { $isPresent = Test-Path -LiteralPath $candidate -PathType Leaf -ErrorAction Stop }
      if ($isPresent) {
        $item = Get-Item -LiteralPath $candidate -Force -ErrorAction Stop
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) {
          $shell = New-Object -ComObject WScript.Shell
          $link = $shell.CreateShortcut($candidate)
          $isVerified = ($link.TargetPath -ieq $launcherExpected -and $link.Arguments -ceq 'ui')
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
Assert ($mf.source_tree -ceq '46685e646cd2739ae724f622e38e5ff08e5fd334') 'Installer source tree differs'
$matched = 0
foreach ($record in $mf.files.PSObject.Properties) {
  Assert ($record.Name -match '^[A-Za-z0-9_./\-]+$' -and -not ($record.Name.Split('/') -contains '..')) 'Unsafe installed manifest name'
  $file = Join-Path $setupRoot ($record.Name.Replace('/','\'))
  Assert ((Get-AstSha256Hex $file) -ieq $record.Value) 'Installed payload hash mismatch'
  $matched += 1
}
Assert ($matched -eq 217) 'Installed manifest file count changed'
Assert (@(Get-ChildItem -LiteralPath $setupRoot -Recurse -File -Filter node.exe).Count -eq 0) 'Installer unexpectedly carries Node'
$launcher = Join-Path $setupRoot 'AST-Preview.cmd'
function Ast([string[]]$Argv) {
  $raw = & $launcher @Argv
  if ($LASTEXITCODE -ne 0) { throw ('AST CLI failed: ' + $Argv[0]) }
  return ($raw | Out-String | ConvertFrom-Json)
}
$v = Ast @('version')
Assert ($v.AST -ceq '1.1.0-preview.1') 'AST launcher did not start expected app/version'
$null = Ast @('init')
$start = Ast @('doctor')
Assert ((-not $start.agent_ready.'WF-IMAGE') -and (-not $start.agent_ready.'WF-GLB')) 'Fresh AST reported readiness before validation'
$im = Ast @('self-test','--workflow','WF-IMAGE')
Assert ($im.verified -eq 1 -and $im.agent_ready -and -not $im.external_agent_authorized) 'Native PNG self-test did not validate'
Assert (-not (Test-Path -LiteralPath (Join-Path $env:AST_HOME 'tools'))) 'AST initialized an unexpected vendor download folder'
Assert ((Get-Item -LiteralPath $NodeBinary).PSIsContainer -eq $false) 'Missing verified test Node'
$n = Ast @('tool-link','--tool','node','--source',$NodeBinary,'--confirm-link')
Assert ($n.state -ceq 'READY' -and $n.origin -ceq 'manual') 'Manual Node link was not verified'
$g = Ast @('self-test','--workflow','WF-GLB')
Assert ($g.verified -eq 1 -and $g.agent_ready -and -not $g.external_agent_authorized) 'Native GLB self-test did not validate'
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
  $loc = Api 'api/locale'
  Assert ($loc.locale -ceq 'vi') 'Fresh locale is not Vietnamese'
  foreach ($lang in @('vi','en','zh-Hans')) {
    $changed = Api 'api/locale' @{locale=$lang}
    Assert ($changed.locale -ceq $lang) 'Locale round-trip did not return selected language'
    $loc = Api 'api/locale'
    Assert ($loc.locale -ceq $lang -and $loc.labels.PSObject.Properties[$lang].Value.'app.title') 'Requested localized UI strings missing'
  }
  $sampleHash = @{}
  foreach ($k in @('png','glb')) {
    $wf = if ($k -eq 'png') { 'WF-IMAGE' } else { 'WF-GLB' }
    $sample = Join-Path $setupRoot ('app\samples\sample.'+$k)
    $raw = [IO.File]::ReadAllBytes($sample)
    $digest = (Get-AstSha256Hex $sample)
    $job = Api 'api/inspect' @{workflow=$wf;filename=('cloud-sample.'+$k);bytes=[Convert]::ToBase64String($raw)}
    Assert ($job.state -ceq 'REVIEW_REQUIRED' -and $job.success -eq 1) 'Selected sample failed through Windows GUI server API'
    $receipt = Api ('api/receipt/'+$job.job_id)
    $record = $receipt.items.PSObject.Properties['Upload'+$digest.Substring(0,20)].Value
    Assert ($record.input_hash -ceq $digest) 'Windows selected-file receipt refers to a different file'
    $sampleHash[$k] = $digest
  }
  Stop-AstUi
  Start-AstUi
  Assert ((Api 'api/locale').locale -ceq 'zh-Hans') 'Locale not retained across native app restart'
} finally { Stop-AstUi }
$marker = Join-Path $env:AST_HOME 'preserve-user-data.txt'
Set-Content -LiteralPath $marker -Value 'synthetic private data retention check' -Encoding Ascii
$markSha = (Get-AstSha256Hex $marker)
$proofManifest = $g.evidence
$proofSha = (Get-AstSha256Hex $proofManifest)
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
Assert (((Get-AstSha256Hex $marker) -ceq $markSha) -and
        ((Get-AstSha256Hex $proofManifest) -ceq $proofSha)) 'Uninstaller damaged retained user data'
Assert (([Environment]::GetEnvironmentVariable('Path','Machine') -ceq $beforeMachine) -and
        ([Environment]::GetEnvironmentVariable('Path','User') -ceq $beforeUser)) 'Lifecycle changed PATH'
@{ native_os = [Environment]::OSVersion.Version.ToString(); standard_user = $true; verified_profile = $profileFlags; installed_manifest_matched = $matched;
   png = 'PASS'; glb = 'PASS'; selected_input_hashes = $sampleHash; locales = @('vi','en','zh-Hans');
   locale_persisted = $true; no_tool_files_downloaded_or_bundled = $true; paths_unchanged = $true;
   uninstalled = ($installFilesRemoved -and $uninstallIntegrationPassed); user_data_retained = $true;
   payload_removed = $installFilesRemoved; before_uninstall_integration = $installIntegration;
   after_uninstall_integration = $uninstallIntegration; install_integration_pass = $installIntegrationPassed;
   uninstall_integration_clear = $uninstallIntegrationPassed;
   windows_release_ready = ($installIntegrationPassed -and $installFilesRemoved -and $uninstallIntegrationPassed);
   real_node_auto_download = 'NOT_RUN';
   rendered_browser_screenshot = 'NOT_RUN'; external_ai = 'NOT_AUTHORIZED'
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Out 'evidence.json') -Encoding UTF8

