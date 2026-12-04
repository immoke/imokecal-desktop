# Create the release signing identity once, on the publisher's Windows account.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$keyDirectory = Join-Path $root '.update-signing'
$privateFile = Join-Path $keyDirectory 'private-key.dpapi'
$publicFile = Join-Path $root 'src/main/update-public-key.json'
if ((Test-Path -LiteralPath $privateFile) -or (Test-Path -LiteralPath $publicFile)) {
  throw 'An update signing identity already exists. Restore its private key instead of generating a replacement.'
}
Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
function To-Base64Url([byte[]]$bytes) {
  return [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}
$rsa = [System.Security.Cryptography.RSA]::Create(3072)
$secret = $null
try {
  $private = $rsa.ExportParameters($true)
  $fields = @{}
  foreach ($name in @('D', 'DP', 'DQ', 'Exponent', 'InverseQ', 'Modulus', 'P', 'Q')) {
    $fields[$name] = [Convert]::ToBase64String($private.$name)
  }
  $secret = [Text.Encoding]::UTF8.GetBytes(($fields | ConvertTo-Json -Compress))
  $public = $rsa.ExportParameters($false)
  $protected = [System.Security.Cryptography.ProtectedData]::Protect(
    $secret, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser
  )
  [void][IO.Directory]::CreateDirectory($keyDirectory)
  [IO.File]::WriteAllBytes($privateFile, $protected)
  @{ kty = 'RSA'; n = (To-Base64Url $public.Modulus); e = (To-Base64Url $public.Exponent) } |
    ConvertTo-Json -Compress | Set-Content -LiteralPath $publicFile -Encoding ascii
} finally {
  if ($null -ne $secret) { [Array]::Clear($secret, 0, $secret.Length) }
  $rsa.Dispose()
}
