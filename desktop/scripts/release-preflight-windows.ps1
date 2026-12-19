param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$ApplicationDirectory,
    [Parameter(Mandatory)][string]$Report
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$required = $env:STEP_DESKTOP_REQUIRE_TRUSTED_INSTALLERS -eq 'true'
$result = [ordered]@{
    authenticode = 'not checked'
    defender = 'not checked'
    definitionsRefreshed = $false
    definitionsVersion = $null
}

try {
    $installerPath = (Resolve-Path -LiteralPath $Installer).Path
    $appPath = (Resolve-Path -LiteralPath $ApplicationDirectory).Path
    $signature = Get-AuthenticodeSignature -LiteralPath $installerPath
    $result.authenticode = $signature.Status.ToString()

    try {
        $defender = Get-MpComputerStatus
    } catch {
        Write-Warning 'Microsoft Defender Antivirus status is unavailable on this runner.'
        $defender = $null
    }

    if ($defender -and $defender.AMServiceEnabled -and $defender.AntivirusEnabled -and $defender.AMRunningMode -eq 'Normal') {
        try {
            Update-MpSignature
            $result.definitionsRefreshed = $true
        } catch {
            Write-Warning 'Could not refresh Defender definitions. The scan uses the definitions already installed.'
        }
        try {
            $defender = Get-MpComputerStatus
        } catch {
            # Seen on GitHub Windows runners: after a failed refresh the status provider fails to load. The earlier
            # status still names the installed platform and definitions, which is all the scan below needs.
            Write-Warning 'Could not read Defender status again after the refresh. Using the status read before it.'
        }
        $result.definitionsVersion = $defender.AntivirusSignatureVersion
        $scanner = Join-Path $env:ProgramData "Microsoft\Windows Defender\Platform\$($defender.AMProductVersion)\MpCmdRun.exe"
        if (-not (Test-Path -LiteralPath $scanner -PathType Leaf)) {
            $scanner = Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe'
        }
        $result.defender = 'failed'
        foreach ($target in @($installerPath, $appPath)) {
            # In custom scans this reports detections without changing the artifact being tested.
            $scan = & $scanner -Scan -ScanType 3 -File $target -DisableRemediation 2>&1 | Out-String
            $scanExit = $LASTEXITCODE
            Write-Host $scan
            if ($scanExit -ne 0) {
                # 0x800106ba: the Defender service is not running, so nothing was scanned. Treat it like a runner
                # without Defender; trusted-installer mode still fails below because the scan is not clean.
                if ($scan -match 'hr = 0x800106ba') {
                    Write-Warning 'Microsoft Defender could not scan on this runner (service not running).'
                    $result.defender = 'unavailable'
                    # The Actions pwsh wrapper exits with $LASTEXITCODE, which still holds the scanner's code.
                    $global:LASTEXITCODE = 0
                    break
                }
                throw "Defender reported a detection or scan error (exit code $scanExit)."
            }
        }
        if ($result.defender -eq 'failed') {
            $result.defender = 'clean'
        }
    } else {
        $result.defender = 'unavailable'
    }

    if ($result.authenticode -notin @('Valid', 'NotSigned')) {
        throw "Invalid installer Authenticode status: $($result.authenticode)"
    }
    if ($required -and ($result.authenticode -ne 'Valid' -or $result.defender -ne 'clean' -or -not $result.definitionsRefreshed)) {
        throw 'Trusted installer checks require valid Authenticode and a clean Defender scan with refreshed definitions.'
    }
} finally {
    $result | ConvertTo-Json | Set-Content -LiteralPath $Report -Encoding utf8
    if ($env:GITHUB_STEP_SUMMARY) {
        @(
            '### Windows installer checks'
            "- Authenticode: $($result.authenticode)"
            "- Microsoft Defender: $($result.defender)"
            "- Definitions refreshed: $($result.definitionsRefreshed)"
            '- SmartScreen reputation and Microsoft Store certification: not tested'
        ) | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding utf8
    }
}
