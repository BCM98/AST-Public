param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$NodeBinary,
  [Parameter(Mandatory=$true)][string]$Out
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Assert([bool]$Pass, [string]$Reason) { if (-not $Pass) { throw $Reason } }
$me = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
Assert (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) 'Installer test must not have administrator rights'
$env:AST_HOME = Join-Path $env:USERPROFILE 'AST-Workspace'
Remove-Item Env:AST_THREE_ROOT -ErrorAction SilentlyContinue
$setupRoot = Join-Path $env:LOCALAPPDATA 'AST-Preview-1.1'
Assert ($setupRoot.StartsWith($env:USERPROFILE + '\',[StringComparison]::OrdinalIgnoreCase)) 'Worker user profile was not loaded'
Assert (-not (Test-Path -LiteralPath $setupRoot)) 'Test account must be fresh'
Assert (-not (Test-Path -LiteralPath $env:AST_HOME)) 'Test runtime data must be fresh'
$beforeMachine = [Environment]::GetEnvironmentVariable('Path','Machine')
$beforeUser = [Environment]::GetEnvironmentVariable('Path','User')
$unreg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTPreview11'
$shortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AST 1.1 Preview.lnk'
$install = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru -Wait
Assert ($install.ExitCode -eq 0) 'NSIS standard-user install exit code was not zero'
Assert ((Test-Path -LiteralPath $unreg) -and (Test-Path -LiteralPath $shortcut)) 'Per-user install registration or shortcut missing'
Assert (-not (Test-Path -LiteralPath $env:AST_HOME)) 'Setup unexpectedly initialized AST data'
Assert (([Environment]::GetEnvironmentVariable('Path','Machine') -ceq $beforeMachine) -and
        ([Environment]::GetEnvironmentVariable('Path','User') -ceq $beforeUser)) 'Setup unexpectedly changed PATH'
$mf = Get-Content -LiteralPath (Join-Path $setupRoot 'WINDOWS-DRAFT-SHA256.json') -Raw | ConvertFrom-Json
Assert ($mf.source_tree -ceq '46685e646cd2739ae724f622e38e5ff08e5fd334') 'Installer source tree differs'
$matched = 0
foreach ($record in $mf.files.PSObject.Properties) {
  Assert ($record.Name -match '^[A-Za-z0-9_./\-]+$' -and -not ($record.Name.Split('/') -contains '..')) 'Unsafe installed manifest name'
  $file = Join-Path $setupRoot ($record.Name.Replace('/','\'))
  Assert ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ieq $record.Value) 'Installed payload hash mismatch'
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
    $digest = (Get-FileHash -LiteralPath $sample -Algorithm SHA256).Hash.ToLowerInvariant()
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
$markSha = (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash
$proofManifest = $g.evidence
$proofSha = (Get-FileHash -LiteralPath $proofManifest -Algorithm SHA256).Hash
$uninstaller = Join-Path $setupRoot 'Uninstall.exe'
$un = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait -WorkingDirectory $env:TEMP
Assert ($un.ExitCode -eq 0) 'Uninstaller returned nonzero'
for ($i=0; $i -lt 30 -and ((Test-Path -LiteralPath $setupRoot) -or (Test-Path -LiteralPath $unreg)); $i++) {
  Start-Sleep -Milliseconds 200
}
Assert ((-not (Test-Path -LiteralPath $setupRoot)) -and (-not (Test-Path -LiteralPath $unreg)) -and (-not (Test-Path -LiteralPath $shortcut))) 'Uninstaller did not remove program/registration/shortcut'
Assert (((Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash -ceq $markSha) -and
        ((Get-FileHash -LiteralPath $proofManifest -Algorithm SHA256).Hash -ceq $proofSha)) 'Uninstaller damaged retained user data'
Assert (([Environment]::GetEnvironmentVariable('Path','Machine') -ceq $beforeMachine) -and
        ([Environment]::GetEnvironmentVariable('Path','User') -ceq $beforeUser)) 'Lifecycle changed PATH'
@{ native_os = [Environment]::OSVersion.Version.ToString(); standard_user = $true; installed_manifest_matched = $matched;
   png = 'PASS'; glb = 'PASS'; selected_input_hashes = $sampleHash; locales = @('vi','en','zh-Hans');
   locale_persisted = $true; no_tool_files_downloaded_or_bundled = $true; paths_unchanged = $true;
   uninstalled = $true; user_data_retained = $true; real_node_auto_download = 'NOT_RUN';
   rendered_browser_screenshot = 'NOT_RUN'; external_ai = 'NOT_AUTHORIZED'
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Out 'evidence.json') -Encoding UTF8

