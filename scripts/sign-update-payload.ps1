param([Parameter(Mandatory = $true)][string]$PrivateKey)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
$payload = [Console]::In.ReadToEnd()
$privateBytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
  [IO.File]::ReadAllBytes($PrivateKey), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser
)
$rsa = [System.Security.Cryptography.RSA]::Create()
try {
  $fields = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString($privateBytes))
  $parameters = [System.Security.Cryptography.RSAParameters]::new()
  foreach ($name in @('D', 'DP', 'DQ', 'Exponent', 'InverseQ', 'Modulus', 'P', 'Q')) {
    $parameters.$name = [Convert]::FromBase64String($fields.$name)
  }
  $rsa.ImportParameters($parameters)
  $signature = $rsa.SignData([Text.Encoding]::UTF8.GetBytes($payload),
    [System.Security.Cryptography.HashAlgorithmName]::SHA256,
    [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  [Console]::Write([Convert]::ToBase64String($signature))
} finally {
  [Array]::Clear($privateBytes, 0, $privateBytes.Length)
  $rsa.Dispose()
}
