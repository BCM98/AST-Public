[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('Create','TrustRoot','TrustPublisher','Sign','Verify','UntrustRoot','UntrustPublisher','RemoveKey')][string]$Action,
  [Parameter(Mandatory)][string]$Fixtures,
  [ValidateSet('','1.3.0','1.3.1')][string]$Version='',
  [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$Thumbprint
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or $env:GITHUB_REPOSITORY -cne 'BCM98/AST-Public' -or
    $env:GITHUB_REF -cne 'refs/heads/qa/ast-stable-signed') { throw 'Only isolated AST Windows QA' }

$root=(Resolve-Path -LiteralPath $Fixtures).Path
$expected='^'+[regex]::Escape($env:PUBLIC.TrimEnd('\'))+'\\AST-Signed-QA-[a-f0-9]{32}\\fixtures$'
if ($root -notmatch $expected) { throw 'Unexpected fixture folder' }
$subject='CN=AST Synthetic Upgrade QA'
$publicPath=Join-Path $root 'qa-only.cer'
if ($Action -ceq 'Create') {
  if (Test-Path -LiteralPath $publicPath) { throw 'Unused fixture slot required' }
  $c=New-SelfSignedCertificate -Subject $subject -Type CodeSigningCert -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddHours(8)
  if (-not $c.HasPrivateKey) { throw 'No transient key' }
  [IO.File]::WriteAllBytes($publicPath,$c.RawData)
} else {
  $public=[System.Security.Cryptography.X509Certificates.X509Certificate2]::new($publicPath)
  if ($public.HasPrivateKey -or $public.Subject -cne $subject -or $public.Thumbprint -cne $Thumbprint) {
    throw 'Synthetic certificate does not match expected identity'
  }
  if ($Action -in @('TrustRoot','TrustPublisher','UntrustRoot','UntrustPublisher')) {
    $name=if ($Action.EndsWith('Root')) {'Root'} else {'TrustedPublisher'}
    $store=[Security.Cryptography.X509Certificates.X509Store]::new($name,'CurrentUser')
    try {
      $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
      if ($Action.StartsWith('Untrust')) { $store.Remove($public) } else { $store.Add($public) }
      $count=$store.Certificates.Find([Security.Cryptography.X509Certificates.X509FindType]::FindByThumbprint,$Thumbprint,$false).Count
      if (($Action.StartsWith('Untrust') -and $count -ne 0) -or ($Action.StartsWith('Trust') -and $count -ne 1)) {
        throw 'Requested CurrentUser store state did not change'
      }
    } finally { $store.Close(); $public.Dispose() }
  } elseif ($Action -ceq 'RemoveKey') {
    $p='Cert:\CurrentUser\My\'+$Thumbprint
    if (Test-Path -LiteralPath $p) {
      $own=Get-Item -LiteralPath $p
      if ($own.Subject -cne $subject) { throw 'Unexpected signing key' }
      Remove-Item -LiteralPath $p -DeleteKey -Force
    }
    $public.Dispose()
  } else {
    if ($Version -ceq '') { throw 'Version is required to sign or verify' }
    $setup=Join-Path $root ('AST-'+$Version+'-Windows-x64-Setup.exe')
    if ($Action -ceq 'Sign') {
      $key=Get-Item -LiteralPath ('Cert:\CurrentUser\My\'+$Thumbprint)
      if (-not $key.HasPrivateKey -or $key.Subject -cne $subject) { throw 'Transient key unavailable' }
      $null=Set-AuthenticodeSignature -FilePath $setup -Certificate $key -HashAlgorithm SHA256 -IncludeChain EndEntity
    }
    $sig=Get-AuthenticodeSignature -LiteralPath $setup
    if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or $sig.SignerCertificate.Thumbprint -cne $Thumbprint) {
      throw 'Native Authenticode verification failed'
    }
    $pe=[Diagnostics.FileVersionInfo]::GetVersionInfo($setup)
    if ($pe.ProductName -cne 'AST' -or $pe.ProductVersion -cne $Version -or $pe.FileDescription -cne 'AST-AUTO-1') {
      throw 'Unexpected signed AST installer version resource'
    }
    $public.Dispose()
  }
}
