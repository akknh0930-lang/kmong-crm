$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$dst = $PSScriptRoot
$tmp = Join-Path $env:TEMP ("kmong_crm_upd_" + $PID)
$zip = Join-Path $tmp "latest.zip"

Write-Host "============================================================"
Write-Host "  크몽 간편 영업 CRM - 원클릭 자동 업데이트"
Write-Host "============================================================"
Write-Host ""
Write-Host "[1/3] GitHub에서 최신 버전을 내려받는 중..."

New-Item -ItemType Directory -Path $tmp -Force | Out-Null

try {
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $url = "https://github.com/akknh0930-lang/kmong-crm/archive/refs/heads/main.zip?t=$ts"
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing

    Write-Host "[2/3] 압축을 풀고 최신 파일로 덮어쓰는 중..."
    $ext = Join-Path $tmp "src"
    Expand-Archive -LiteralPath $zip -DestinationPath $ext -Force

    $root = (Get-ChildItem -LiteralPath $ext -Directory | Select-Object -First 1).FullName
    if (-not $root) {
        throw "압축 해제 폴더를 찾지 못했습니다."
    }

    Get-ChildItem -LiteralPath $root -Force | ForEach-Object {
        if ($_.Name -eq '.git' -or ($_.Name -eq '자동업데이트.bat' -and (Test-Path -LiteralPath (Join-Path $dst $_.Name)))) { return }
        Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force
    }

    $mfPath = Join-Path $dst "manifest.json"
    $ver = (Get-Content -LiteralPath $mfPath -Raw -Encoding UTF8 | ConvertFrom-Json).version
    Write-Host "[3/3] 업데이트 완료! 현재 설치된 버전: v$ver" -ForegroundColor Green
    Write-Host ""
    Write-Host "------------------------------------------------------------"
    Write-Host "  마지막 1단계: 크롬에서 적용하기"
    Write-Host "  1) chrome://extensions 페이지에서 새로고침(↻) 클릭"
    Write-Host "  2) 열려있는 크몽 메시지함 탭에서 F5 새로고침 1회"
    Write-Host "------------------------------------------------------------"
} finally {
    if (Test-Path -LiteralPath $tmp) {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}
