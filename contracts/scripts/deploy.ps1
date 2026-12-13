# BookEscrow 部署腳本（Base Sepolia）
# 私鑰只放在這個 PowerShell 行程的環境變數裡，不寫進任何檔案，腳本結束就清掉
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

# 1. 以遮蔽方式讀入私鑰（畫面只會顯示 *）
$secure = Read-Host "請貼上測試錢包私鑰（右鍵或 Ctrl+Shift+V 貼上，畫面會顯示 *），按 Enter" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

# 2. 基本格式檢查：64 個十六進位字元（可帶 0x）
$plain = $plain.Trim()
if ($plain -notmatch '^(0x)?[0-9a-fA-F]{64}$') {
    Write-Host "格式不對：私鑰應該是 64 個十六進位字元（可帶 0x），目前長度 $($plain.Length)" -ForegroundColor Red
    exit 1
}

# 3. Hardhat 2 會讀 HARDHAT_VAR_<名稱> 環境變數當作 vars 的值
$env:HARDHAT_VAR_BASE_SEPOLIA_PRIVATE_KEY = $plain
$plain = $null

try {
    # 4. 部署前檢查：地址與餘額
    npx hardhat run scripts/check.js --network baseSepolia
    if ($LASTEXITCODE -ne 0) { throw "部署前檢查失敗" }

    # 5. 使用者確認後才部署
    $ans = Read-Host "確認要部署到 Base Sepolia 嗎？(y/n)"
    if ($ans -ne "y") { Write-Host "已取消"; exit 0 }

    npx hardhat run scripts/deploy.js --network baseSepolia
    if ($LASTEXITCODE -ne 0) { throw "部署失敗" }
    Write-Host "部署完成，結果已寫入 deployments\baseSepolia.json" -ForegroundColor Green
}
finally {
    # 6. 不論成功失敗都清掉環境變數
    Remove-Item Env:HARDHAT_VAR_BASE_SEPOLIA_PRIVATE_KEY -ErrorAction SilentlyContinue
}
