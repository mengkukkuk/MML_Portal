$interface = "Radmin VPN"
$targetIP = "192.168.73.55"
$port = 4000
$ruleName = "Radmin 4000"

$ip = (
Get-NetIPAddress `
        -InterfaceAlias $interface `
        -AddressFamily IPv4 `
        -ErrorAction Stop
).IPAddress

# Test destination server
if (-not (Test-NetConnection $targetIP `
    -Port $port -InformationLevel Quiet)) {

    throw "Destination server is unreachable."
}

# Enable IP Helper Service
Set-Service iphlpsvc -StartupType Automatic
Start-Service iphlpsvc

# Configure Port Forwarding
netsh interface portproxy add v4tov4 `
    listenaddress=$ip `
    listenport=$port `
    connectaddress=$targetIP `
    connectport=$port

if ($LASTEXITCODE -ne 0) {
    throw "PortProxy configuration failed."
}

# Remove previous firewall rule
Get-NetFirewallRule `
    -DisplayName $ruleName `
    -ErrorAction SilentlyContinue |
        Remove-NetFirewallRule

# Configure restricted firewall rule
New-NetFirewallRule `
    -DisplayName $ruleName `
    -Direction Inbound `
    -InterfaceAlias $interface `
    -Protocol TCP `
    -LocalAddress $ip `
    -LocalPort $port `
    -RemoteAddress "26.0.0.0/8" `
    -Action Allow

Write-Host "Open on C: http://${ip}:${port}/" `
    -ForegroundColor Green