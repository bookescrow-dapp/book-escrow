# 在 Basescan 驗證 BookEscrow 原始碼（API key 只存在本次執行的環境變數，結束即清除）
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

# 從部署紀錄讀合約地址
$dep = Get-Content "deployments\baseSepolia.json" -Raw | ConvertFrom-Json
Write-Host "要驗證的合約：$($dep.address)"

# 以遮蔽方式讀入 Etherscan API key
$secure = Read-Host "請貼上 Etherscan API key（畫面會顯示 *），按 Enter" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
if ($key -notmatch '^[A-Za-z0-9]{20,64}$') {
    Write-Host "格式不對：Etherscan API key 應該是一串英數字，目前長度 $($key.Length)" -ForegroundColor Red
    exit 1
}

$env:HARDHAT_VAR_ETHERSCAN_API_KEY = $key
$key = $null

try {
    # BookEscrow 建構子沒有參數，所以地址後面不用接其他東西
    npx hardhat verify --network baseSepolia $dep.address
    if ($LASTEXITCODE -ne 0) { throw "驗證失敗" }
    Write-Host "驗證完成" -ForegroundColor Green
}
finally {
    Remove-Item Env:HARDHAT_VAR_ETHERSCAN_API_KEY -ErrorAction SilentlyContinue
}
