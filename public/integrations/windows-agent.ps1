<#
  IIM Windows agent - reports this PC/server to IIM (IT Infra Manager).
  Usage:   .\windows-agent.ps1 -Server https://iim.yourcompany.com -Key iim_xxxxxxxx
  Run it daily with Task Scheduler (e.g. as SYSTEM, via GPO or your RMM). Needs a READ + WRITE API key for the client.
#>
param([Parameter(Mandatory)][string]$Server, [Parameter(Mandatory)][string]$Key, [string]$Type)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$os   = Get-CimInstance Win32_OperatingSystem
$cs   = Get-CimInstance Win32_ComputerSystem
$bios = Get-CimInstance Win32_BIOS
$ip   = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
         Where-Object { $_.IPAddress -notlike '169.254*' -and $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1).IPAddress
try { $fqdn = [System.Net.Dns]::GetHostEntry($env:COMPUTERNAME).HostName } catch { $fqdn = $env:COMPUTERNAME }
if (-not $Type) { $Type = if ($os.ProductType -eq 1) { 'Endpoint' } else { 'Server' } }
$agent = if (Get-Service -Name 'WazuhSvc' -ErrorAction SilentlyContinue) { 'Yes' } else { 'No' }
$asset = @{
  name = $env:COMPUTERNAME; type = $Type; fqdn = $fqdn; ip = $ip
  os = ($os.Caption -replace '^Microsoft ', ''); osVer = "$($os.Version) ($($os.BuildNumber))"
  model = $cs.Model; serial = $bios.SerialNumber; agent = $agent
  lastSeen = (Get-Date -Format 'yyyy-MM-dd')
}
$body = @{ match = 'name'; assets = @($asset) } | ConvertTo-Json -Depth 4
$r = Invoke-RestMethod -Method Post -Uri ($Server.TrimEnd('/') + '/api/v1/ingest') -Headers @{ Authorization = "Bearer $Key" } -ContentType 'application/json' -Body $body
Write-Output ("IIM: added={0} updated={1} unchanged={2}" -f $r.added, $r.updated, $r.unchanged)
