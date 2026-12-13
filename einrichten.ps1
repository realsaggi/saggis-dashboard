# Richtet den Helfer des Saggis Dashboards als Windows-Aufgabe ein (startet bei der Anmeldung, ohne Fenster).
$ordner = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $py) { $py = Join-Path (Split-Path (Get-Command python.exe).Source) 'pythonw.exe' }
$aktion = New-ScheduledTaskAction -Execute $py -Argument "`"$ordner\helfer.py`"" -WorkingDirectory $ordner
$ausloeser = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$einst = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName 'Saggis Dashboard' -Action $aktion -Trigger $ausloeser -Settings $einst -Force | Out-Null
Stop-ScheduledTask -TaskName 'Saggis Dashboard' -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'Saggis Dashboard'
Write-Host 'Saggis Dashboard: Helfer eingerichtet und gestartet.'
