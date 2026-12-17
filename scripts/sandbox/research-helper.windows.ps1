# Ryze governed read-only researcher helper for Windows AppContainer.
# The caller supplies bounded inputs through environment variables. No JSON parsing,
# dynamic evaluation, command execution, network calls or PowerShell modules are used.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$Forbidden = @('.env', '.git', 'node_modules', 'secrets', 'credentials', 'data', 'files', '.ssh', '.aws', '.npmrc')

function Decode-Input([string]$name) {
  $encoded = [Environment]::GetEnvironmentVariable($name)
  if ([string]::IsNullOrEmpty($encoded)) { return '' }
  try {
    return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
  } catch {
    throw 'invalid-input-encoding'
  }
}

function Escape-Json([string]$value) {
  $builder = [Text.StringBuilder]::new()
  foreach ($character in $value.ToCharArray()) {
    $code = [int][char]$character
    switch ($code) {
      34 { [void]$builder.Append('\"'); continue }
      92 { [void]$builder.Append('\\'); continue }
      8  { [void]$builder.Append('\b'); continue }
      9  { [void]$builder.Append('\t'); continue }
      10 { [void]$builder.Append('\n'); continue }
      12 { [void]$builder.Append('\f'); continue }
      13 { [void]$builder.Append('\r'); continue }
      default {
        if ($code -lt 32) { [void]$builder.Append(('\u{0:x4}' -f $code)) }
        else { [void]$builder.Append($character) }
      }
    }
  }
  return $builder.ToString()
}

function Emit-Json([string]$json) {
  [Console]::Out.WriteLine($json)
  exit 0
}

function Emit-Error([string]$code) {
  Emit-Json ('{"ok":false,"error":"' + (Escape-Json $code) + '"}')
}

function Resolve-InSnapshot([string]$relative, [bool]$allowRoot) {
  if ($null -eq $relative -or $relative.Length -gt 400) { throw 'invalid-path' }
  if ([string]::IsNullOrWhiteSpace($relative)) {
    if ($allowRoot) { $relative = '.' } else { throw 'invalid-path' }
  }
  if ($relative -notmatch '^[A-Za-z0-9._/-]{1,240}$') { throw 'invalid-path' }
  $normalized = $relative.Replace('\', '/')
  if ($normalized.StartsWith('/') -or $normalized -match '^[A-Za-z]:' -or $normalized.Split('/').Contains('..')) {
    throw 'path-escape-rejected'
  }
  $segments = @($normalized.Split('/') | Where-Object { $_ -ne '' -and $_ -ne '.' })
  foreach ($segment in $segments) {
    if ($Forbidden -contains $segment.ToLowerInvariant()) { throw 'path-protected' }
  }
  $root = [IO.Path]::GetFullPath($env:RYZE_RESEARCH_ROOT).TrimEnd([char[]]@('\', '/'))
  if (-not [IO.Directory]::Exists($root)) { throw 'research-root-missing' }
  $rootAttributes = [IO.File]::GetAttributes($root)
  if (($rootAttributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'symlink-escape-rejected' }
  $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $normalized.Replace('/', [IO.Path]::DirectorySeparatorChar)))
  $prefix = $root + [IO.Path]::DirectorySeparatorChar
  if (-not [string]::Equals($target, $root, [StringComparison]::OrdinalIgnoreCase) -and
      -not $target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'path-escape-rejected'
  }
  $cursor = $root
  foreach ($segment in $segments) {
    $cursor = [IO.Path]::Combine($cursor, $segment)
    if (-not [IO.File]::Exists($cursor) -and -not [IO.Directory]::Exists($cursor)) { throw 'path-not-found' }
    $attributes = [IO.File]::GetAttributes($cursor)
    if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'symlink-escape-rejected' }
  }
  return $target
}

function Test-Binary([byte[]]$bytes, [int]$count) {
  $limit = [Math]::Min(4096, $count)
  for ($index = 0; $index -lt $limit; $index++) {
    if ($bytes[$index] -eq 0) { return $true }
  }
  return $false
}

try {
  $operation = [string]$env:RYZE_RESEARCH_OP
  $root = $env:RYZE_RESEARCH_ROOT
  if ([string]::IsNullOrWhiteSpace($root) -or -not [IO.Directory]::Exists($root)) { Emit-Error 'research-root-missing' }
  $relative = Decode-Input 'RYZE_RESEARCH_PATH_B64'

  if ($operation -eq 'stat') {
    $target = Resolve-InSnapshot $relative $false
    $attributes = [IO.File]::GetAttributes($target)
    if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) {
      Emit-Json '{"ok":true,"kind":"dir","size":0}'
    }
    $size = ([IO.FileInfo]::new($target)).Length
    Emit-Json ('{"ok":true,"kind":"file","size":' + [string]$size + '}')
  }

  if ($operation -eq 'read_file') {
    $target = Resolve-InSnapshot $relative $false
    if ([IO.Directory]::Exists($target)) { Emit-Error 'not-a-file' }
    $maximum = 32768
    if ($env:RYZE_RESEARCH_MAX_BYTES -match '^\d+$') { $maximum = [Math]::Min([Math]::Max([int]$env:RYZE_RESEARCH_MAX_BYTES, 1), 65536) }
    $stream = [IO.File]::Open($target, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
      $length = $stream.Length
      $limit = [int][Math]::Min($length, $maximum)
      $buffer = New-Object byte[] $limit
      $read = 0
      while ($read -lt $limit) {
        $amount = $stream.Read($buffer, $read, $limit - $read)
        if ($amount -le 0) { break }
        $read += $amount
      }
    } finally { $stream.Dispose() }
    if (Test-Binary $buffer $read) { Emit-Error 'binary-file' }
    $text = [Text.Encoding]::UTF8.GetString($buffer, 0, $read)
    $escaped = Escape-Json $text
    $truncated = if ($length -gt $maximum) { 'true' } else { 'false' }
    Emit-Json ('{"ok":true,"content":"' + $escaped + '","bytes":' + [string]$read + ',"truncated":' + $truncated + '}')
  }

  if ($operation -eq 'list_dir') {
    if ([string]::IsNullOrEmpty($relative)) { $relative = '.' }
    $target = Resolve-InSnapshot $relative $true
    if (-not [IO.Directory]::Exists($target)) { Emit-Error 'not-a-directory' }
    $jsonItems = @()
    $count = 0
    foreach ($item in [IO.Directory]::EnumerateFileSystemEntries($target)) {
      if ($count -ge 500) { break }
      $count++
      $name = [IO.Path]::GetFileName($item)
      if ($Forbidden -contains $name.ToLowerInvariant()) { continue }
      try {
        $attributes = [IO.File]::GetAttributes($item)
        if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        $kind = if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { 'dir' } else { 'file' }
        $jsonItems += ('{"name":"' + (Escape-Json $name.Substring(0, [Math]::Min(200, $name.Length))) + '","kind":"' + $kind + '"}')
      } catch { continue }
    }
    Emit-Json ('{"ok":true,"entries":[' + ($jsonItems -join ',') + ']}')
  }

  if ($operation -eq 'grep') {
    $pattern = Decode-Input 'RYZE_RESEARCH_PATTERN_B64'
    if ([string]::IsNullOrEmpty($pattern) -or $pattern.Length -gt 200) { Emit-Error 'invalid-pattern' }
    $regex = $null
    if ($env:RYZE_RESEARCH_REGEX -eq 'true') {
      try { $regex = [regex]::new($pattern, [Text.RegularExpressions.RegexOptions]::CultureInvariant, [TimeSpan]::FromMilliseconds(100)) }
      catch { Emit-Error 'invalid-regex' }
    }
    $maximum = 40
    if ($env:RYZE_RESEARCH_MAX_RESULTS -match '^\d+$') { $maximum = [Math]::Min([Math]::Max([int]$env:RYZE_RESEARCH_MAX_RESULTS, 1), 100) }
    if ([string]::IsNullOrEmpty($relative)) { $relative = '.' }
    $start = Resolve-InSnapshot $relative $true
    if (-not [IO.Directory]::Exists($start)) { Emit-Error 'not-a-directory' }
    $stack = [Collections.Generic.Stack[string]]::new()
    $stack.Push($start)
    $matches = @()
    $filesScanned = 0
    $bytesScanned = 0
    $stop = $false
    while ($stack.Count -gt 0 -and -not $stop -and $matches.Count -lt $maximum -and $filesScanned -lt 4000 -and $bytesScanned -lt 4194304) {
      $directory = $stack.Pop()
      foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($directory)) {
        if ($matches.Count -ge $maximum -or $filesScanned -ge 4000 -or $bytesScanned -ge 4194304) { $stop = $true; break }
        $name = [IO.Path]::GetFileName($entry)
        if ($Forbidden -contains $name.ToLowerInvariant()) { continue }
        try {
          $attributes = [IO.File]::GetAttributes($entry)
          if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
          if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { $stack.Push($entry); continue }
          $info = [IO.FileInfo]::new($entry)
          if ($info.Length -gt 524288) { continue }
          $bytes = [IO.File]::ReadAllBytes($entry)
          $filesScanned++
          $bytesScanned += $bytes.Length
          if ($bytesScanned -gt 4194304) { $stop = $true; continue }
          if (Test-Binary $bytes $bytes.Length) { continue }
          $text = [Text.Encoding]::UTF8.GetString($bytes)
          $lines = [regex]::Split($text, '\r?\n')
          for ($lineIndex = 0; $lineIndex -lt $lines.Length -and $matches.Count -lt $maximum; $lineIndex++) {
            $line = $lines[$lineIndex]
            if ($line.Length -gt 2000) { $line = $line.Substring(0, 2000) }
            $hit = $false
            if ($regex) { $hit = $regex.IsMatch($line) }
            else { $hit = $line.IndexOf($pattern, [StringComparison]::Ordinal) -ge 0 }
            if ($hit) {
              $relativeFile = $entry.Substring($root.TrimEnd([char[]]@('\', '/')).Length).TrimStart([char[]]@('\', '/')).Replace('\', '/')
              $matches += ('{"file":"' + (Escape-Json $relativeFile) + '","line":' + [string]($lineIndex + 1) + ',"text":"' + (Escape-Json $line.Substring(0, [Math]::Min(240, $line.Length))) + '"}')
            }
          }
        } catch [Text.RegularExpressions.RegexMatchTimeoutException] {
          Emit-Error 'regex-timeout'
        } catch {
          continue
        }
      }
    }
    Emit-Json ('{"ok":true,"matches":[' + ($matches -join ',') + '],"filesScanned":' + [string]$filesScanned + ',"bytesScanned":' + [string]$bytesScanned + '}')
  }

  Emit-Error 'unknown-operation'
} catch {
  $message = [string]$_.Exception.Message
  if ($message -match '^(invalid-path|path-escape-rejected|path-protected|path-not-found|symlink-escape-rejected|research-root-missing|not-a-file|not-a-directory|binary-file|invalid-input-encoding)$') {
    Emit-Error $message
  }
  Emit-Error 'operation-failed'
}) { throw 'invalid-path' }
  $normalized = $relative.Replace('\', '/')
  if ($normalized.StartsWith('/') -or $normalized -match '^[A-Za-z]:' -or $normalized.Split('/').Contains('..')) {
    throw 'path-escape-rejected'
  }
  $segments = @($normalized.Split('/') | Where-Object { $_ -ne '' -and $_ -ne '.' })
  foreach ($segment in $segments) {
    if ($Forbidden -contains $segment.ToLowerInvariant()) { throw 'path-protected' }
  }
  $root = [IO.Path]::GetFullPath($env:RYZE_RESEARCH_ROOT).TrimEnd([char[]]@('\', '/'))
  if (-not [IO.Directory]::Exists($root)) { throw 'research-root-missing' }
  $rootAttributes = [IO.File]::GetAttributes($root)
  if (($rootAttributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'symlink-escape-rejected' }
  $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $normalized.Replace('/', [IO.Path]::DirectorySeparatorChar)))
  $prefix = $root + [IO.Path]::DirectorySeparatorChar
  if (-not [string]::Equals($target, $root, [StringComparison]::OrdinalIgnoreCase) -and
      -not $target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'path-escape-rejected'
  }
  $cursor = $root
  foreach ($segment in $segments) {
    $cursor = [IO.Path]::Combine($cursor, $segment)
    if (-not [IO.File]::Exists($cursor) -and -not [IO.Directory]::Exists($cursor)) { throw 'path-not-found' }
    $attributes = [IO.File]::GetAttributes($cursor)
    if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'symlink-escape-rejected' }
  }
  return $target
}

function Test-Binary([byte[]]$bytes, [int]$count) {
  $limit = [Math]::Min(4096, $count)
  for ($index = 0; $index -lt $limit; $index++) {
    if ($bytes[$index] -eq 0) { return $true }
  }
  return $false
}

try {
  $operation = [string]$env:RYZE_RESEARCH_OP
  $root = $env:RYZE_RESEARCH_ROOT
  if ([string]::IsNullOrWhiteSpace($root) -or -not [IO.Directory]::Exists($root)) { Emit-Error 'research-root-missing' }
  $relative = Decode-Input 'RYZE_RESEARCH_PATH_B64'

  if ($operation -eq 'stat') {
    $target = Resolve-InSnapshot $relative $false
    $attributes = [IO.File]::GetAttributes($target)
    if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) {
      Emit-Json '{"ok":true,"kind":"dir","size":0}'
    }
    $size = ([IO.FileInfo]::new($target)).Length
    Emit-Json ('{"ok":true,"kind":"file","size":' + [string]$size + '}')
  }

  if ($operation -eq 'read_file') {
    $target = Resolve-InSnapshot $relative $false
    if ([IO.Directory]::Exists($target)) { Emit-Error 'not-a-file' }
    $maximum = 32768
    if ($env:RYZE_RESEARCH_MAX_BYTES -match '^\d+$') { $maximum = [Math]::Min([Math]::Max([int]$env:RYZE_RESEARCH_MAX_BYTES, 1), 65536) }
    $stream = [IO.File]::Open($target, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
      $length = $stream.Length
      $limit = [int][Math]::Min($length, $maximum)
      $buffer = New-Object byte[] $limit
      $read = 0
      while ($read -lt $limit) {
        $amount = $stream.Read($buffer, $read, $limit - $read)
        if ($amount -le 0) { break }
        $read += $amount
      }
    } finally { $stream.Dispose() }
    if (Test-Binary $buffer $read) { Emit-Error 'binary-file' }
    $text = [Text.Encoding]::UTF8.GetString($buffer, 0, $read)
    $escaped = Escape-Json $text
    $truncated = if ($length -gt $maximum) { 'true' } else { 'false' }
    Emit-Json ('{"ok":true,"content":"' + $escaped + '","bytes":' + [string]$read + ',"truncated":' + $truncated + '}')
  }

  if ($operation -eq 'list_dir') {
    if ([string]::IsNullOrEmpty($relative)) { $relative = '.' }
    $target = Resolve-InSnapshot $relative $true
    if (-not [IO.Directory]::Exists($target)) { Emit-Error 'not-a-directory' }
    $items = [IO.Directory]::EnumerateFileSystemEntries($target)
    $jsonItems = @()
    $count = [Math]::Min(500, $items.Length)
    for ($itemIndex = 0; $itemIndex -lt $count; $itemIndex++) {
      $item = $items[$itemIndex]
      $name = [IO.Path]::GetFileName($item)
      if ($Forbidden -contains $name.ToLowerInvariant()) { continue }
      try {
        $attributes = [IO.File]::GetAttributes($item)
        if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        $kind = if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { 'dir' } else { 'file' }
        $jsonItems += ('{"name":"' + (Escape-Json $name.Substring(0, [Math]::Min(200, $name.Length))) + '","kind":"' + $kind + '"}')
      } catch { continue }
    }
    Emit-Json ('{"ok":true,"entries":[' + ($jsonItems -join ',') + ']}')
  }

  if ($operation -eq 'grep') {
    $pattern = Decode-Input 'RYZE_RESEARCH_PATTERN_B64'
    if ([string]::IsNullOrEmpty($pattern) -or $pattern.Length -gt 200) { Emit-Error 'invalid-pattern' }
    $regex = $null
    if ($env:RYZE_RESEARCH_REGEX -eq 'true') {
      try { $regex = [regex]::new($pattern, [Text.RegularExpressions.RegexOptions]::CultureInvariant, [TimeSpan]::FromMilliseconds(100)) }
      catch { Emit-Error 'invalid-regex' }
    }
    $maximum = 40
    if ($env:RYZE_RESEARCH_MAX_RESULTS -match '^\d+$') { $maximum = [Math]::Min([Math]::Max([int]$env:RYZE_RESEARCH_MAX_RESULTS, 1), 100) }
    if ([string]::IsNullOrEmpty($relative)) { $relative = '.' }
    $start = Resolve-InSnapshot $relative $true
    if (-not [IO.Directory]::Exists($start)) { Emit-Error 'not-a-directory' }
    $stack = [Collections.Generic.Stack[string]]::new()
    $stack.Push($start)
    $matches = @()
    $filesScanned = 0
    $bytesScanned = 0
    $stop = $false
    while ($stack.Count -gt 0 -and -not $stop -and $matches.Count -lt $maximum -and $filesScanned -lt 4000 -and $bytesScanned -lt 4194304) {
      $directory = $stack.Pop()
      foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($directory)) {
        if ($matches.Count -ge $maximum -or $filesScanned -ge 4000 -or $bytesScanned -ge 4194304) { $stop = $true; break }
        $name = [IO.Path]::GetFileName($entry)
        if ($Forbidden -contains $name.ToLowerInvariant()) { continue }
        try {
          $attributes = [IO.File]::GetAttributes($entry)
          if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
          if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { $stack.Push($entry); continue }
          $info = [IO.FileInfo]::new($entry)
          if ($info.Length -gt 524288) { continue }
          $bytes = [IO.File]::ReadAllBytes($entry)
          $filesScanned++
          $bytesScanned += $bytes.Length
          if ($bytesScanned -gt 4194304) { $stop = $true; continue }
          if (Test-Binary $bytes $bytes.Length) { continue }
          $text = [Text.Encoding]::UTF8.GetString($bytes)
          $lines = [regex]::Split($text, '\r?\n')
          for ($lineIndex = 0; $lineIndex -lt $lines.Length -and $matches.Count -lt $maximum; $lineIndex++) {
            $line = $lines[$lineIndex]
            if ($line.Length -gt 2000) { $line = $line.Substring(0, 2000) }
            $hit = $false
            if ($regex) { $hit = $regex.IsMatch($line) }
            else { $hit = $line.IndexOf($pattern, [StringComparison]::Ordinal) -ge 0 }
            if ($hit) {
              $relativeFile = $entry.Substring($root.TrimEnd([char[]]@('\', '/')).Length).TrimStart([char[]]@('\', '/')).Replace('\', '/')
              $matches += ('{"file":"' + (Escape-Json $relativeFile) + '","line":' + [string]($lineIndex + 1) + ',"text":"' + (Escape-Json $line.Substring(0, [Math]::Min(240, $line.Length))) + '"}')
            }
          }
        } catch [Text.RegularExpressions.RegexMatchTimeoutException] {
          Emit-Error 'regex-timeout'
        } catch {
          continue
        }
      }
    }
    Emit-Json ('{"ok":true,"matches":[' + ($matches -join ',') + '],"filesScanned":' + [string]$filesScanned + ',"bytesScanned":' + [string]$bytesScanned + '}')
  }

  Emit-Error 'unknown-operation'
} catch {
  $message = [string]$_.Exception.Message
  if ($message -match '^(invalid-path|path-escape-rejected|path-protected|path-not-found|symlink-escape-rejected|research-root-missing|not-a-file|not-a-directory|binary-file|invalid-input-encoding)$') {
    Emit-Error $message
  }
  Emit-Error 'operation-failed'
}