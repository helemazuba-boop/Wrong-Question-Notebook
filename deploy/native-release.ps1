# Forward arguments as separate argv entries, including explicit Windows ENV paths.
$entry, $arguments = $args
if ($entry -notin @('release.sh', 'update-env.sh')) { throw 'Unknown release operation' }
if ($env:OS -eq 'Windows_NT') {
    & wsl.exe -d Ubuntu --cd "$PSScriptRoot" --exec bash "./$entry" @arguments
} else {
    & bash (Join-Path $PSScriptRoot $entry) @arguments
}
exit $LASTEXITCODE
