# Generate UXP panel icon (transparent bg + brand rounded square + white glyph U+4E24)
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File make-icons.ps1
Add-Type -AssemblyName System.Drawing

$root = Join-Path $PSScriptRoot "qtna-panel\icons"
New-Item -ItemType Directory -Force -Path $root | Out-Null
$glyph = [string][char]0x4E24

function New-Icon([int]$size, [string]$file) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [Math]::Max(0, [Math]::Round($size * 0.04))
  $radius = [Math]::Round($size * 0.22)
  $rect = New-Object System.Drawing.RectangleF($pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad))
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $radius * 2
  $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
  $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
  $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
  $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $brand = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 184, 67, 106))
  $g.FillPath($brand, $path)

  $font = New-Object System.Drawing.Font("Microsoft YaHei", ([Math]::Round($size * 0.62)), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
  $fmt.FormatFlags = [System.Drawing.StringFormatFlags]::NoClip
  $textRect = New-Object System.Drawing.RectangleF(0, 0, $size, $size)
  $g.DrawString($glyph, $font, $white, $textRect, $fmt)

  $bmp.Save((Join-Path $root $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $font.Dispose(); $brand.Dispose(); $white.Dispose(); $path.Dispose()
}

New-Icon 23 "icon.png"
New-Icon 46 "icon@2x.png"
Write-Output ("icons -> " + $root)
Get-ChildItem $root | ForEach-Object { Write-Output ($_.Name + " " + $_.Length + " bytes") }
