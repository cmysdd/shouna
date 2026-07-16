# make-icons.ps1 — generate PWA icons (rounded green tile + white glyph)
# Usage: powershell -ExecutionPolicy Bypass -File make-icons.ps1
# NOTE: kept ASCII-only to avoid PowerShell code-page issues; the glyph is set via Unicode code point below.
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\icons'
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

# Chinese character "收" (U+6536)
$Glyph = [string][char]0x6536

function New-Icon {
    param([int]$Size, [string]$Path, [bool]$Maskable = $false)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

    $green = [System.Drawing.Color]::FromArgb(255, 59, 125, 91)
    $brush = New-Object System.Drawing.SolidBrush($green)

    if ($Maskable) {
        $g.FillRectangle($brush, 0, 0, $Size, $Size)
    } else {
        $g.Clear([System.Drawing.Color]::Transparent)
        $r = [int]($Size * 0.22)
        $d = $r * 2
        $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
        $gp.AddArc(0, 0, $d, $d, 180, 90)
        $gp.AddArc($Size - $d, 0, $d, $d, 270, 90)
        $gp.AddArc($Size - $d, $Size - $d, $d, $d, 0, 90)
        $gp.AddArc(0, $Size - $d, $d, $d, 90, 90)
        $gp.CloseFigure()
        $g.FillPath($brush, $gp)
    }

    $fontSize = if ($Maskable) { [int]($Size * 0.42) } else { [int]($Size * 0.5) }
    $font = New-Object System.Drawing.Font('Microsoft YaHei', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
    $rect = New-Object System.Drawing.RectangleF(0, 0, $Size, $Size)
    $g.DrawString($Glyph, $font, $white, $rect, $sf)

    $g.Dispose()
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "saved $Path"
}

New-Icon -Size 192 -Path (Join-Path $outDir 'icon-192.png')
New-Icon -Size 512 -Path (Join-Path $outDir 'icon-512.png')
New-Icon -Size 512 -Path (Join-Path $outDir 'icon-maskable-512.png') -Maskable $true
New-Icon -Size 180 -Path (Join-Path $outDir 'apple-touch-icon.png')
Write-Host 'done.'
