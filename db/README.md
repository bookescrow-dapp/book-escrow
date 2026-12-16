# 資料庫

本專案採用「鏈上合約狀態 + 鏈下 IPFS（Pinata）」混合儲存，不設傳統 SQL 後端。前端模組位於 `db/`：`ipfsService.js`（簽名上傳與 Metadata 存取）與 `dbQueryService.js`（合併鏈上與 IPFS 查詢）。

## 1. 市集、交易列表與爭議案件的查詢介面

| 用途 | 函式 | 說明 |
| :--- | :--- | :--- |
| 市集／全部書籍 | `getAllBooks(contract)` | 讀取所有 Listing 並合併公開 IPFS Metadata，市集頁篩選 `status === "Listed"` |
| 單筆交易詳情 | `getSingleBook(contract, listingId)` | 依 `listingId` 取得鏈上狀態與公開 IPFS 資料 |
| 我的交易 | 呼叫 `getAllBooks(contract)` 後前端篩選 | 買方：`buyer === currentAddress`；賣方：`seller === currentAddress` |
| 爭議案件列表 | 呼叫 `getAllBooks(contract)` 後篩選 `status === "Disputed"`，並呼叫 `getDisputeEvents(contract, listingId)` | 從 `DisputeRaised` 事件取得 `raiser`、`evidenceHash`、`evidenceURI`（需與合約組確認是否含 `evidenceURI`） |
| 賣家歷史成交數 | `getSellerCompletedCount(contract, sellerAddress)` | 統計 `DeliveryCompleted` 事件筆數 |

## 2. 請求與回應欄位、錯誤格式、驗證方式

### 公開上架 Metadata JSON（由後端 `POST /api/metadata/book` 驗證並寫入 IPFS，不含聯絡方式）
```json
{
  "title": "資料結構與演算法（第五版）",
  "isbn": "9789861234567",
  "condition": "九成新，無劃記",
  "image": "ipfs://<imageCID>",
  "createdAt": 1733976000
}
```

### 查詢回應物件（`getSingleBook` / `getAllBooks` 單筆）
```json
{
  "listingId": 1,
  "seller": "0x...",
  "buyer": "0x0000000000000000000000000000000000000000",
  "priceEth": "0.005",
  "sellerDepositEth": "0.001",
  "buyerDepositEth": "0",
  "deadline": 0,
  "status": "Listed",
  "title": "資料結構與演算法（第五版）",
  "isbn": "9789861234567",
  "condition": "九成新，無劃記",
  "imageUrl": "[https://gateway.pinata.cloud/ipfs/](https://gateway.pinata.cloud/ipfs/)<imageCID>"
}
```
查詢模組暫以 `Listed`、`Paid`、`Completed`、`Refunded`、`Disputed`、`Cancelled` 的順序解讀狀態。串接前請依正式 ABI 核對狀態順序、`listings` 回傳欄位及事件參數。

### 錯誤格式
- 上傳／檔案檢查失敗：`throw new Error("<中文錯誤訊息>")`（前端以 `try / catch` 讀 `err.message` 顯示）。
- 鏈上單筆查詢失敗時回傳 `null`。只有 IPFS 讀取失敗時，仍會回傳鏈上交易資料，並使用預設書名。

### 本機與部署環境
- Pinata 金鑰僅存於伺服端環境變數 `PINATA_JWT`（搭配 `PINATA_GATEWAY`、`SESSION_SECRET`），前端不使用 `PUBLIC_PINATA_JWT`。
- 在儲存庫根目錄安裝 `api/` 與 `db/` 的套件。前端仍由 `web/` 的 Astro 專案建置。只有靜態前端時，無法提供 `/api/` 路由。
- 公開寫入端點需要由可信後端完成錢包驗證後簽發的 Bearer session。此版本只提供驗證端，前端演示身分無法用來簽發 session。`SESSION_SECRET` 請設定至少 32 bytes 的隨機祕密。

## 3. 書況圖片與爭議證據的上傳和存取方式

- **書況照片上傳**：呼叫 `uploadImageToIPFS(file, { authToken })` → 向 `POST /api/uploads/book-photo` 取得 60 秒簽名 URL（限 JPEG／PNG／WebP、上限 5 MB）→ 以 `FormData` 上傳並由回應 `data.cid` 組成 `ipfs://<CID>` → 再呼叫 `uploadBookMetadata(...)` 取得 `metadataURI`。
- **爭議證據上傳與檢視**：兩個端點目前回傳 `503`。啟用前需接上合約與登入流程，由後端根據 `listingId` 查詢交易當事人和仲裁權限，並確認請求的 CID 屬於該筆交易後才簽發短效連結。
- **公開資料讀取**：公開 Metadata 與書況圖片免金鑰，將 `ipfs://<CID>` 轉為 `https://gateway.pinata.cloud/ipfs/<CID>` 載入。
