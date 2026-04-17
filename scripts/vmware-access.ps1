$ErrorActionPreference = "Stop"

function Write-Usage {
  Write-Host 'Usage: vmware-access.bat [vmx_path] [ssh_user] [ssh_port] [nat|bridged]'
  Write-Host 'If vmx_path is omitted, the helper searches common VMware locations and prompts when multiple .vmx files are found.'
  Write-Host 'If ssh_user or network mode is omitted, the helper prompts for them interactively.'
  Write-Host 'Example: vmware-access.bat'
  Write-Host 'Example: vmware-access.bat deploy 2222 nat'
  Write-Host 'Example: vmware-access.bat "C:\VMs\LostAndFound\LostAndFound.vmx" deploy 2222 nat'
}

function New-StringList {
  param(
    [string[]]$Values
  )

  $list = [System.Collections.Generic.List[string]]::new()
  foreach ($value in $Values) {
    if (-not [string]::IsNullOrWhiteSpace($value)) {
      [void]$list.Add($value)
    }
  }

  return $list
}

function Is-VmxPath {
  param(
    [string]$Value
  )

  if ([string]::IsNullOrWhiteSpace($Value)) {
    return $false
  }

  return ($Value -match '(?i)\.vmx$')
}

function Resolve-ExistingPath {
  param(
    [string]$Value
  )

  if ([string]::IsNullOrWhiteSpace($Value)) {
    return $null
  }

  if (Test-Path -LiteralPath $Value) {
    return (Resolve-Path -LiteralPath $Value).Path
  }

  return $null
}

function Get-VmxSearchRoots {
  $roots = [System.Collections.Generic.List[string]]::new()
  $myDocuments = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::MyDocuments)
  $desktop = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Desktop)
  $publicDocuments = $null
  $currentLocation = (Get-Location).Path

  if (-not [string]::IsNullOrWhiteSpace($env:PUBLIC)) {
    $publicDocuments = Join-Path -Path $env:PUBLIC -ChildPath "Documents"
  }

  $virtualMachines = $null
  if (-not [string]::IsNullOrWhiteSpace($myDocuments)) {
    $virtualMachines = Join-Path -Path $myDocuments -ChildPath "Virtual Machines"
  }

  foreach ($candidate in @(
    $PSScriptRoot,
    $myDocuments,
    $virtualMachines,
    $desktop,
    $publicDocuments
  )) {
    if (-not [string]::IsNullOrWhiteSpace($candidate) -and (Test-Path -LiteralPath $candidate)) {
      if (-not $roots.Contains($candidate)) {
        [void]$roots.Add($candidate)
      }
    }
  }

  if (-not [string]::IsNullOrWhiteSpace($currentLocation)) {
    $currentParent = Split-Path -Path $currentLocation -Parent
    if ($currentParent -and $currentParent -ne $currentLocation) {
      if (-not $roots.Contains($currentLocation)) {
        [void]$roots.Add($currentLocation)
      }
    }
  }

  return $roots.ToArray()
}

function Get-VmxCandidates {
  param(
    [string[]]$Roots
  )

  $candidates = [System.Collections.Generic.List[string]]::new()

  foreach ($root in $Roots) {
    try {
      Get-ChildItem -Path $root -Filter *.vmx -File -Recurse -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        ForEach-Object {
          if (-not $candidates.Contains($_.FullName)) {
            [void]$candidates.Add($_.FullName)
          }
        }
    } catch {
      # Best-effort discovery only.
    }
  }

  return $candidates.ToArray()
}

function Select-FromList {
  param(
    [string]$Title,
    [string]$Prompt,
    [string[]]$Items
  )

  if ($Items.Count -eq 0) {
    throw "No items available for selection."
  }

  if ($Items.Count -eq 1) {
    return $Items[0]
  }

  Write-Host $Title
  for ($index = 0; $index -lt $Items.Count; $index++) {
    Write-Host ("  [{0}] {1}" -f ($index + 1), $Items[$index])
  }

  while ($true) {
    $response = Read-Host $Prompt

    if ([string]::IsNullOrWhiteSpace($response)) {
      return $Items[0]
    }

    if ($response -match '^\d+$') {
      $selectedIndex = [int]$response
      if ($selectedIndex -ge 1 -and $selectedIndex -le $Items.Count) {
        return $Items[$selectedIndex - 1]
      }
    }

    $resolvedPath = Resolve-ExistingPath -Value $response
    if ($resolvedPath -and (Is-VmxPath -Value $resolvedPath)) {
      return $resolvedPath
    }

    Write-Host "Enter a number from 1 to $($Items.Count) or paste an existing path." -ForegroundColor Yellow
  }
}

function Prompt-SshUser {
  param(
    [string]$DefaultValue
  )

  $response = Read-Host "Choose the SSH user to use [$DefaultValue]"
  if ([string]::IsNullOrWhiteSpace($response)) {
    return $DefaultValue
  }

  return $response.Trim()
}

function Prompt-NetworkMode {
  param(
    [string]$DefaultValue
  )

  return Select-FromList -Title "Choose the network mode to use:" -Prompt "Choose the network mode number" -Items @("nat", "bridged")
}

function Resolve-VmxPath {
  param(
    [string]$RequestedPath
  )

  if (-not [string]::IsNullOrWhiteSpace($RequestedPath)) {
    $explicitPath = Resolve-ExistingPath -Value $RequestedPath
    if ($explicitPath) {
      return $explicitPath
    }

    throw "VMX file not found: $RequestedPath"
  }

  if (-not [string]::IsNullOrWhiteSpace($env:VMWARE_VMX_PATH)) {
    $envPath = Resolve-ExistingPath -Value $env:VMWARE_VMX_PATH
    if ($envPath) {
      return $envPath
    }

    throw "VMWARE_VMX_PATH points to a missing VMX file: $env:VMWARE_VMX_PATH"
  }

  $searchRoots = Get-VmxSearchRoots
  $candidates = Get-VmxCandidates -Roots $searchRoots

  if ($candidates.Count -eq 0) {
    throw "No .vmx file was found automatically. Place the VMX next to vmware-access.bat, set VMWARE_VMX_PATH, or pass the VMX path as the first argument."
  }

  return Select-FromList -Title "Detected VMX files:" -Prompt "Choose the VMX number to use, or paste an existing VMX path" -Items $candidates
}

function Get-VmrunPath {
  $candidates = @(
    "$env:ProgramFiles\VMware\VMware Workstation\vmrun.exe",
    "$env:ProgramFiles(x86)\VMware\VMware Workstation\vmrun.exe",
    "$env:ProgramFiles\VMware\VMware Player\vmrun.exe",
    "$env:ProgramFiles(x86)\VMware\VMware Player\vmrun.exe"
  )

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }

  return "vmrun"
}

function Add-CandidateIp {
  param(
    [System.Collections.Generic.List[string]]$Candidates,
    [string]$CandidateIp
  )

  if ([string]::IsNullOrWhiteSpace($CandidateIp)) {
    return
  }

  $trimmed = $CandidateIp.Trim()
  if ($trimmed -notmatch '^\d{1,3}(?:\.\d{1,3}){3}$') {
    return
  }

  if (-not $Candidates.Contains($trimmed)) {
    [void]$Candidates.Add($trimmed)
  }
}

function Get-GuestIpCandidates {
  param(
    [string]$Vmrun,
    [string]$Path
  )

  $candidates = [System.Collections.Generic.List[string]]::new()
  $macAddresses = [System.Collections.Generic.HashSet[string]]::new()

  try {
    $primary = & $Vmrun getGuestIPAddress $Path 2>$null | Select-Object -First 1
    Add-CandidateIp -Candidates $candidates -CandidateIp $primary
  } catch {
    # Keep scanning below even if the primary lookup fails.
  }

  try {
    foreach ($line in Get-Content -LiteralPath $Path -ErrorAction Stop) {
      if ($line -match '^\s*ethernet\d+\.(?:generatedAddress|address)\s*=\s*"(.*?)"\s*$') {
        $normalized = (($Matches[1] -replace '[^0-9A-Fa-f]', '')).ToUpperInvariant()
        if ($normalized.Length -eq 12) {
          [void]$macAddresses.Add($normalized)
        }
      }
    }
  } catch {
    # VMX parsing is best-effort; the primary lookup above is still useful.
  }

  if ($macAddresses.Count -gt 0) {
    foreach ($line in arp -a 2>$null) {
      if ($line -match '^\s*(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9A-Fa-f-]{17})\s+') {
        $ip = $Matches[1]
        $mac = (($Matches[2] -replace '-', '')).ToUpperInvariant()
        if ($macAddresses.Contains($mac)) {
          Add-CandidateIp -Candidates $candidates -CandidateIp $ip
        }
      }
    }
  }

  try {
    $neighborCommand = Get-Command Get-NetNeighbor -ErrorAction SilentlyContinue
    if ($neighborCommand) {
      foreach ($entry in Get-NetNeighbor -AddressFamily IPv4 -ErrorAction SilentlyContinue) {
        if ($entry.LinkLayerAddress) {
          $mac = (($entry.LinkLayerAddress -replace '[-:]', '')).ToUpperInvariant()
          if ($macAddresses.Contains($mac)) {
            Add-CandidateIp -Candidates $candidates -CandidateIp $entry.IPAddress
          }
        }
      }
    }
  } catch {
    # Best-effort only.
  }

  return $candidates.ToArray()
}

function Select-GuestIp {
  param(
    [string[]]$Candidates
  )

  if ($Candidates.Count -eq 0) {
    throw "Failed to detect any guest IP candidates. Make sure the VM is running and VMware Tools is installed."
  }

  Write-Host "Detected guest IP candidates:"
  for ($index = 0; $index -lt $Candidates.Count; $index++) {
    Write-Host ("  [{0}] {1}" -f ($index + 1), $Candidates[$index])
  }

  while ($true) {
    $response = Read-Host "Choose the IP number to use, or paste an IPv4 address"

    if ([string]::IsNullOrWhiteSpace($response)) {
      return $Candidates[0]
    }

    if ($response -match '^\d+$') {
      $selectedIndex = [int]$response
      if ($selectedIndex -ge 1 -and $selectedIndex -le $Candidates.Count) {
        return $Candidates[$selectedIndex - 1]
      }
    }

    if ($response -match '^\d{1,3}(?:\.\d{1,3}){3}$') {
      return $response
    }

    Write-Host "Enter a number from 1 to $($Candidates.Count) or a valid IPv4 address." -ForegroundColor Yellow
  }
}

function Confirm-ClipboardCopy {
  param(
    [string]$Summary
  )

  $answer = Read-Host "Copy this summary to clipboard? [Y/n]"
  if ($answer -match '^(?i:n|no)$') {
    return $false
  }

  if (Get-Command Set-Clipboard -ErrorAction SilentlyContinue) {
    Set-Clipboard -Value $Summary
  } else {
    $Summary | clip.exe
  }

  return $true
}

function Parse-Arguments {
  param(
    [string[]]$Values
  )

  $items = New-StringList -Values $Values
  $vmxPath = $null
  $sshUser = "deploy"
  $sshPort = "2222"
  $networkMode = "nat"
  $sshUserProvided = $false
  $sshPortProvided = $false
  $networkModeProvided = $false

  if ($items.Count -gt 0 -and (Is-VmxPath -Value $items[0])) {
    $vmxPath = $items[0]
    [void]$items.RemoveAt(0)
  }

  if ($items.Count -gt 0) {
    $sshUser = $items[0]
    $sshUserProvided = $true
    [void]$items.RemoveAt(0)
  }

  if ($items.Count -gt 0) {
    $sshPort = $items[0]
    $sshPortProvided = $true
    [void]$items.RemoveAt(0)
  }

  if ($items.Count -gt 0) {
    $networkMode = $items[0]
    $networkModeProvided = $true
    [void]$items.RemoveAt(0)
  }

  if ($items.Count -gt 0) {
    Write-Usage
    throw "Too many arguments provided."
  }

  return [pscustomobject]@{
    VmxPath = $vmxPath
    SshUser = $sshUser
    SshPort = $sshPort
    NetworkMode = $networkMode
    SshUserProvided = $sshUserProvided
    SshPortProvided = $sshPortProvided
    NetworkModeProvided = $networkModeProvided
  }
}

try {
  $parsed = Parse-Arguments -Values $args
  $VmxPath = Resolve-VmxPath -RequestedPath $parsed.VmxPath
  if ($parsed.SshUserProvided) {
    $SshUser = $parsed.SshUser
  } else {
    $SshUser = Prompt-SshUser -DefaultValue $parsed.SshUser
  }

  $SshPort = $parsed.SshPort

  if ($parsed.NetworkModeProvided) {
    $NetworkMode = $parsed.NetworkMode
  } else {
    $NetworkMode = Prompt-NetworkMode -DefaultValue $parsed.NetworkMode
  }
} catch {
  Write-Error $_.Exception.Message
  exit 1
}

try {
  $vmrun = Get-VmrunPath
  $candidateIps = Get-GuestIpCandidates -Vmrun $vmrun -Path $VmxPath
  $selectedIp = Select-GuestIp -Candidates $candidateIps

  if ($NetworkMode -ieq "bridged") {
    $ipLabel = "Guest LAN IP"
    $networkNote = "Bridged mode exposes the guest directly on the LAN."
  } else {
    $ipLabel = "Guest NAT IP"
    $networkNote = "NAT mode uses the guest on VMware's private network."
  }

  $webUrl = "https://$selectedIp/"
  $sshUrl = "ssh $SshUser@$selectedIp -p $SshPort"
  $summary = @(
    "VMware network mode: $NetworkMode"
    "$ipLabel: $selectedIp"
    "Web access: $webUrl"
    "SSH access: $sshUrl"
    $networkNote
  ) -join [Environment]::NewLine

  Write-Host $summary
  if (Confirm-ClipboardCopy -Summary $summary) {
    Write-Host ""
    Write-Host "Copied to clipboard. Paste with Ctrl+V."
  } else {
    Write-Host ""
    Write-Host "Skipped clipboard copy."
  }
} catch {
  Write-Error $_.Exception.Message
  exit 1
}
