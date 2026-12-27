# Dedicated operator tunnel. Never reuse the deploy identity or change the LAN.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^192\.168\.31\.(?:[1-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$')]
    [string]$MacIPv4,
    [switch]$CheckConfig
)

$ErrorActionPreference = 'Stop'
$identity = Join-Path $HOME '.ssh/zandaka_console_ed25519'
$knownHosts = Join-Path $HOME '.ssh/zandaka_testing_known_hosts'
$options = @(
    '-F', 'none', '-N', '-T', '-a', '-x',
    '-o', 'IdentitiesOnly=yes', '-o', "IdentityFile=`"$identity`"",
    '-o', 'StrictHostKeyChecking=yes', '-o', 'HostKeyAlias=zandaka-testing-mac',
    '-o', 'HostKeyAlgorithms=ssh-ed25519',
    '-o', "UserKnownHostsFile=`"$knownHosts`"", '-o', 'GlobalKnownHostsFile=none',
    '-o', 'UpdateHostKeys=no', '-o', 'PreferredAuthentications=publickey',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=5',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2',
    '-L', '127.0.0.1:3157:127.0.0.1:3101',
    "zandaka-console@$MacIPv4"
)
if ($CheckConfig) {
    & ssh.exe -G @options
    if ($LASTEXITCODE -ne 0) { throw 'Invalid SSH configuration.' }
    return
}
foreach ($file in @($identity, $knownHosts)) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing file: $file" }
}
Write-Output 'Keep this terminal open. After SSH authentication open http://127.0.0.1:3157/console. Ctrl+C closes the tunnel.'
& ssh.exe @options
if ($LASTEXITCODE -ne 0) { throw 'Operator tunnel failed. Do not enter credentials.' }
