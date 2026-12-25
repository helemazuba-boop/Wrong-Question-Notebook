[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$')]
    [string]$Tag = "latest",

    [string]$BuildProxy,

    [switch]$NoBuildProxy,

    [switch]$UseDefaultBuilder,

    [switch]$RecreateBuilder,

    [switch]$DeployAliyun,

    [string]$AliyunSshHost = "aliyun",

    [string]$AliyunContainerName = "wqn-app",

    [ValidatePattern('^[0-9.:]+:[0-9]+$')]
    [string]$AliyunPortMap = "127.0.0.1:3000:3000",

    [string]$AliyunEnvFile = ".env.wqn-app",

    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$')]
    [string]$AliyunNetworkName = "wqn-runtime",
    [string]$SourceEnvFile
)
$arguments = @('--skip-realtime', '--tag', $Tag, '--ssh-host', $AliyunSshHost,
    '--app-container', $AliyunContainerName, '--app-port', $AliyunPortMap,
    '--remote-env', $AliyunEnvFile, '--network', $AliyunNetworkName)
if (!$DeployAliyun) { $arguments += '--no-deploy' }
if ($UseDefaultBuilder) { $arguments += '--default-builder' }
if ($RecreateBuilder) { $arguments += '--recreate-builders' }
if ($NoBuildProxy) { $arguments += '--no-build-proxy' }
elseif ($BuildProxy) { $arguments += @('--build-proxy', $BuildProxy) }
if ($SourceEnvFile) { $arguments += @('--env-file', $SourceEnvFile) }
& (Join-Path $PSScriptRoot 'native-release.ps1') 'release.sh' @arguments
exit $LASTEXITCODE
