function Invoke-BoundedCert(
  [string]$Prefix,[string]$Action,[string]$Fixtures,[string]$Logs,
  [string]$Thumbprint='',[string]$Version='',[int]$Seconds=30
) {
  if ($Prefix -notin @('controller','worker') -or $Seconds -lt 5 -or $Seconds -gt 60) { throw 'Bad QA stage' }
  $scriptFile=Join-Path $PSScriptRoot 'cert-stage.ps1'
  if (-not (Test-Path -LiteralPath $scriptFile -PathType Leaf)) { throw 'Missing reviewed QA certificate helper' }
  $winps=Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
  $label=$Prefix+'.certificate.'+$Action+$(if ($Version) {'.'+$Version})
  $start=@{FilePath=$winps;
           ArgumentList=('-NoProfile -NoLogo -NonInteractive -File "'+$scriptFile+'" -Action '+$Action+' -Fixtures "'+$Fixtures+'"');
           PassThru=$true;RedirectStandardOutput=(Join-Path $Logs ($label+'.out'));RedirectStandardError=(Join-Path $Logs ($label+'.err'))}
  if ($Thumbprint) { $start.ArgumentList += ' -Thumbprint '+$Thumbprint }
  if ($Version) { $start.ArgumentList += ' -Version '+$Version }
  Write-Host ('QA_STAGE START '+$label)
  $process=Start-Process @start
  try {
    if (-not $process.WaitForExit(1000*$Seconds)) {
      Write-Host ('QA_STAGE TIMEOUT '+$label)
      if (-not $process.HasExited) { $process.Kill() }
      $null=$process.WaitForExit(3000)
      throw ('Timed out at '+$label)
    }
    if ($process.ExitCode -ne 0) {
      Write-Host ('QA_STAGE FAILED '+$label+' rc='+$process.ExitCode)
      throw ('Failed at '+$label)
    }
    Write-Host ('QA_STAGE PASS '+$label)
  } finally { $process.Dispose() }
}
