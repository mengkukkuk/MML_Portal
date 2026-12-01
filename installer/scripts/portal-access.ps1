<#
.SYNOPSIS
    Reports how MMLPortal is exposed on this server. Changes nothing.

.DESCRIPTION
    Run on the server that hosts the MMLPortal IIS site, to find why other devices can't open it
    or why their browsers warn about the certificate. Run as administrator for the full report:
    without it the IIS site and firewall rules cannot be read.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\portal-access.ps1
#>
[CmdletBinding()]
param(
    [string]$HostName = "www.eof-mmlportal-toat.net",
    [int]$HttpsPort = 443,
    [int]$HttpPort = 80,
    [string]$SiteName = "MMLPortal"
)

$ErrorActionPreference = "Stop"

function Test-IsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Does a firewall LocalPort value (a port, a list, ranges, or "Any") include this port?
function Test-PortListed($localPort, [int]$port) {
    foreach ($item in @($localPort)) {
        if ("$item" -match '^\d+$' -and [int]$item -eq $port) { return $true }
        if ("$item" -match '^(\d+)-(\d+)$' -and $port -ge [int]$Matches[1] -and $port -le [int]$Matches[2]) { return $true }
    }
    return $false
}

# Enabled inbound allow rules that can admit traffic to IIS on one of the ports. IIS listens
# through http.sys (the System process), so rules tied to some other program or to a Store app
# do not apply to it.
function Get-WebAllowRules([int[]]$ports) {
    $portById = @{}
    Get-NetFirewallPortFilter -PolicyStore ActiveStore -All | ForEach-Object { $portById[$_.InstanceID] = $_ }
    $appById = @{}
    Get-NetFirewallApplicationFilter -PolicyStore ActiveStore -All | ForEach-Object { $appById[$_.InstanceID] = $_ }
    $addressById = @{}
    Get-NetFirewallAddressFilter -PolicyStore ActiveStore -All | ForEach-Object { $addressById[$_.InstanceID] = $_ }
    $serviceById = @{}
    Get-NetFirewallServiceFilter -PolicyStore ActiveStore -All | ForEach-Object { $serviceById[$_.InstanceID] = $_ }

    $rules = Get-NetFirewallRule -PolicyStore ActiveStore -Direction Inbound -Action Allow -Enabled True
    foreach ($rule in $rules) {
        $portFilter = $portById[$rule.InstanceID]
        if (-not $portFilter -or $portFilter.Protocol -notin @("TCP", "UDP", "Any")) { continue }
        $app = $appById[$rule.InstanceID]
        if ($app -and $app.Program -and $app.Program -notin @("Any", "System")) { continue }
        if ($app -and $app.Package) { continue }
        $service = $serviceById[$rule.InstanceID]
        if ($service -and $service.Service -and $service.Service -ne "Any") { continue }

        $namesPort = @($ports | Where-Object { Test-PortListed $portFilter.LocalPort $_ }).Count -gt 0
        $anyPort = @($portFilter.LocalPort) -contains "Any"
        if (-not $namesPort -and -not $anyPort) { continue }

        [pscustomobject]@{
            DisplayName = $rule.DisplayName
            LocalPort   = (@($portFilter.LocalPort) -join ",")
            From        = (@($addressById[$rule.InstanceID].RemoteAddress) -join ",")
            Source      = "$($rule.PolicyStoreSourceType)"
        }
    }
}

# TLS handshake and one GET, naming the site as a browser would. Returns the certificate that
# is actually served and whether this machine trusts it.
function Test-Https([string]$connectTo, [string]$name, [int]$port) {
    $result = [pscustomobject]@{ Connected = $false; Subject = ""; Names = ""; Expires = $null; Problem = ""; Status = "" }
    $client = New-Object Net.Sockets.TcpClient
    try {
        $pending = $client.BeginConnect($connectTo, $port, $null, $null)
        if (-not $pending.AsyncWaitHandle.WaitOne(5000)) { throw "no answer within 5 seconds" }
        $client.EndConnect($pending)
        $result.Connected = $true
        $script:policyErrors = $null
        $callback = [Net.Security.RemoteCertificateValidationCallback] {
            param($sender, $certificate, $chain, $errors)
            $script:policyErrors = $errors
            $true
        }
        $stream = New-Object Net.Security.SslStream($client.GetStream(), $false, $callback)
        $stream.ReadTimeout = 10000
        $stream.AuthenticateAsClient($name, $null, [Security.Authentication.SslProtocols]::Tls12, $false)
        $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($stream.RemoteCertificate)
        $result.Subject = $cert.Subject
        $result.Names = (@($cert.DnsNameList | ForEach-Object { $_.Unicode }) -join ",")
        $result.Expires = $cert.NotAfter
        $result.Problem = "$script:policyErrors"
        $request = [Text.Encoding]::ASCII.GetBytes("GET / HTTP/1.1`r`nHost: $name`r`nConnection: close`r`n`r`n")
        $stream.Write($request, 0, $request.Length)
        $result.Status = (New-Object IO.StreamReader($stream)).ReadLine()
    } catch {
        $result.Problem = $_.Exception.Message
    } finally {
        $client.Close()
    }
    $result
}

function Write-Section([string]$title) { Write-Output ""; Write-Output "=== $title ===" }

Write-Section "Server"
Write-Output "Computer: $env:COMPUTERNAME   Administrator shell: $(Test-IsAdmin)"
Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
    ForEach-Object { Write-Output "  $($_.IPAddress)  ($($_.InterfaceAlias))" }

Write-Section "Services"
foreach ($name in "W3SVC", "mml-api") {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    Write-Output "  ${name}: $(if ($service) { $service.Status } else { 'not installed' })"
}
try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8088/health" -TimeoutSec 5
    Write-Output "  backend health: $($health | ConvertTo-Json -Compress)"
} catch {
    Write-Output "  backend health: FAILED - $($_.Exception.Message)"
}

Write-Section "IIS site '$SiteName'"
try {
    Import-Module WebAdministration
    $site = Get-Website -Name $SiteName | Where-Object { $_.Name -eq $SiteName }
    if (-not $site) {
        Write-Output "  not found"
    } else {
        Write-Output "  state: $($site.State)"
        Get-WebBinding -Name $SiteName | ForEach-Object { Write-Output "  binding: $($_.protocol) $($_.bindingInformation)" }
    }
} catch {
    Write-Output "  cannot read (run as administrator): $($_.Exception.Message)"
}

Write-Section "Listening ports"
# 8088 is the backend. An installed one listens on 127.0.0.1 only.
foreach ($port in $HttpPort, $HttpsPort, 8088) {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
    $on = @($listeners | ForEach-Object { $_.LocalAddress } | Select-Object -Unique) -join ", "
    Write-Output "  ${port}: $(if ($listeners) { "listening on $on" } else { 'NOT listening' })"
    if ($port -eq 8088 -and @($listeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') })) {
        Write-Output "  WARNING: the backend on 8088 is open beyond this computer."
    }
}

Write-Section "HTTPS as $HostName (from this server)"
$https = Test-Https "127.0.0.1" $HostName $HttpsPort
if (-not $https.Connected) {
    Write-Output "  cannot connect: $($https.Problem)"
} else {
    Write-Output "  certificate: $($https.Subject)"
    Write-Output "  names: $($https.Names)"
    Write-Output "  expires: $($https.Expires)"
    Write-Output "  problem seen here: $($https.Problem)"
    Write-Output "  response: $($https.Status)"
}

Write-Section "hosts file"
$entries = @(Get-Content "$env:WinDir\System32\drivers\etc\hosts" |
    Where-Object { $_ -notmatch '^\s*#' -and $_ -match "\s$([regex]::Escape($HostName))(\s|#|$)" })
if ($entries) { $entries | ForEach-Object { Write-Output "  $_" } } else { Write-Output "  no entry for $HostName" }

Write-Section "Firewall profiles"
Write-Output (Get-NetFirewallProfile -PolicyStore ActiveStore | Format-Table Name, Enabled, DefaultInboundAction | Out-String).Trim()
Get-NetConnectionProfile -ErrorAction SilentlyContinue |
    ForEach-Object { Write-Output "  $($_.InterfaceAlias): $($_.NetworkCategory)" }

Write-Section "Inbound allow rules that admit port $HttpPort or $HttpsPort"
try {
    $rules = @(Get-WebAllowRules @($HttpPort, $HttpsPort))
    if ($rules) { Write-Output ($rules | Format-List DisplayName, LocalPort, From, Source | Out-String).Trim() }
    else { Write-Output "(none) - other devices cannot connect through Windows Firewall" }
} catch {
    Write-Output "  cannot read (run as administrator): $($_.Exception.Message)"
}

Write-Section "Firewall products"
try {
    Get-CimInstance -Namespace "root/SecurityCenter2" -ClassName FirewallProduct |
        ForEach-Object { Write-Output "  third party: $($_.displayName)" }
} catch {
    Write-Output "  cannot read (normal on Windows Server)"
}
