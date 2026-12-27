# ZA-171: one request per case. Never change system DNS or follow redirects.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^192\.168\.31\.(?:[1-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$')]
    [string]$MacIPv4
)

$name = 'mac-mini-de-emmanuel.local'
$timing = 'remote=%{remote_ip} http=%{http_code} lookup=%{time_namelookup} connect=%{time_connect} first_byte=%{time_starttransfer} total=%{time_total}'

function Measure-TestingRequest {
    param([string]$Target, [string]$Path, [string[]]$Options = @())
    $url = "http://${Target}:3101$Path"
    Write-Output "$(Get-Date -Format o) $url $Options"
    $trace = & curl.exe -q --noproxy '*' --silent --show-error --verbose --connect-timeout 5 --max-time 8 --output NUL --write-out $timing @Options $url 2>&1
    $code = $LASTEXITCODE
    $trace | ForEach-Object { $_.ToString() } |
        Where-Object { $_ -match '^(\*\s+(IPv[46]:|Trying |connect to )|curl:|remote=)' }
    Write-Output "exit=$code"
}

# Start with the session URL before warming up name resolution.
Measure-TestingRequest $MacIPv4 '/'
Measure-TestingRequest $name '/'
Measure-TestingRequest $name '/' @('-4')
Measure-TestingRequest $name '/' @('-6')
Measure-TestingRequest $name '/' @('--resolve', "${name}:3101:$MacIPv4")
Measure-TestingRequest $MacIPv4 '/api/health'
Measure-TestingRequest $name '/api/health'
