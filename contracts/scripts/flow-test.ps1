# 在 Base Sepolia 跑一輪完整交易流程（私鑰只存在本次執行的環境變數，結束即清除）
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

$secure = Read-Host "請貼上賣方（部署錢包）私鑰，畫面會顯示 *，按 Enter" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
if ($plain -notmatch '^(0x)?[0-9a-fA-F]{64}$') {
    Write-Host "格式不對：私鑰應該是 64 個十六進位字元（可帶 0x）" -ForegroundColor Red
    exit 1
}
$env:HARDHAT_VAR_BASE_SEPOLIA_PRIVATE_KEY = $plain
$plain = $null

try {
    npx hardhat run scripts/flow-test.js --network baseSepolia
    if ($LASTEXITCODE -ne 0) { throw "流程測試失敗" }
}
finally {
    Remove-Item Env:HARDHAT_VAR_BASE_SEPOLIA_PRIVATE_KEY -ErrorAction SilentlyContinue
}
