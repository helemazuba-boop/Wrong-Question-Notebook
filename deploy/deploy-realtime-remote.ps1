[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$')]
    [string]$Tag = "latest",

    [string]$AliyunSshHost = "aliyun",

    [string]$RealtimeContainerName = "wqn-realtime",

    # Bind only on loopback. nginx on the host reaches wqn-realtime
    # at 127.0.0.1:8080. Do NOT use 0.0.0.0.
    [string]$RealtimePortMap = "127.0.0.1:8080:8080",

    [ValidatePattern('^[A-Za-z0-9_.-]+$')]
    [string]$AliyunEnvFile = ".env.wqn-realtime",

    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$')]
    [string]$AliyunNetworkName = "wqn-runtime",

    [string]$RealtimeRepo = "wqn-realtime",

    [string]$SourceEnvFile,

    [switch]$ValidateOnly
)
if ($ValidateOnly) {
    $script = 'update-env.sh'
    $arguments = @('--check', '--service', 'realtime')
} else {
    $script = 'release.sh'
    $arguments = @('--only-realtime', '--pull-existing', '--rt-tag', $Tag, '--rt-repo', $RealtimeRepo,
        '--ssh-host', $AliyunSshHost, '--rt-container', $RealtimeContainerName, '--rt-port', $RealtimePortMap,
        '--network', $AliyunNetworkName, '--remote-rt-env', $AliyunEnvFile)
}
if ($SourceEnvFile) { $arguments += @('--env-file', $SourceEnvFile) }
& (Join-Path $PSScriptRoot 'native-release.ps1') $script @arguments
exit $LASTEXITCODE
