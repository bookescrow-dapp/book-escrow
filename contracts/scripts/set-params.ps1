# 管理者調整 BookEscrow 參數（私鑰只存在本次執行的環境變數，結束即清除）
param(
    [Parameter(Mandatory = $true)][string]$SellerDeposit,  # 賣方保證金（ETH），例如 0.00001
    [Parameter(Mandatory = $true)][string]$BuyerDeposit,   # 買方保證金（ETH）
    [long]$Period = 604800,                                # 面交期限（秒），預設 7 天
    [long]$MaxActive = 3                                   # 每人同時進行中交易上限
)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

# 以遮蔽方式讀入管理者私鑰
$secure = Read-Host "請貼上管理者（部署錢包）私鑰，畫面會顯示 *，按 Enter" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
if ($plain -notmatch '^(0x)?[0-9a-fA-F]{64}$') {
    Write-Host "格式不對：私鑰應該是 64 個十六進位字元（可帶 0x）" -ForegroundColor Red
    exit 1
}

$env:HARDHAT_VAR_BASE_SEPOLIA_PRIVATE_KEY = $plain
$plain = $null
$env:SELLER_DEP = $SellerDeposit
$env:BUYER_DEP = $BuyerDeposit
$env:PERIOD = "$Period"
$env:MAX_ACTIVE = "$MaxActive"

try {
    npx hardhat run scripts/set-params.js --network baseSepolia
    if ($LASTEXITCODE -ne 0) { throw "setParams 失敗" }
    Write-Host "參數已更新" -ForegroundColor Green
}
finally {
    # 清除所有暫存環境變數
    Remove-Item Env:HARDHAT_VAR_BASE_SEPOLIA_PRIVATE_KEY, Env:SELLER_DEP, Env:BUYER_DEP, Env:PERIOD, Env:MAX_ACTIVE -ErrorAction SilentlyContinue
}
