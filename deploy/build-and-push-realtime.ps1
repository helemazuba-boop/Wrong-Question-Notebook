param(
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$')]
    [string]$Tag = "latest",

    [switch]$RecreateBuilder,

    [string]$RealtimeRepo = "wqn-realtime",
    [string]$SourceEnvFile
)
$arguments = @('--only-realtime', '--no-deploy', '--rt-tag', $Tag, '--rt-repo', $RealtimeRepo)
if ($RecreateBuilder) { $arguments += '--recreate-builders' }
if ($SourceEnvFile) { $arguments += @('--env-file', $SourceEnvFile) }
& (Join-Path $PSScriptRoot 'native-release.ps1') 'release.sh' @arguments
exit $LASTEXITCODE
