# 資料庫

本專案採用「鏈上合約狀態 + 鏈下 IPFS（Pinata）」混合儲存，不設傳統 SQL 後端。模組檔案位於 `db/`：`ipfsService.js`（圖片／證據／Metadata 存取）與 `dbQueryService.js`（合併鏈上與 IPFS 查詢）。

## 1. 市集、交易列表與爭議案件的查詢介面

| 用途 | 函式 | 說明 |
| :--- | :--- | :--- |
| 市集／全部書籍 | `getAllBooks(contract)` | 讀取所有 Listing 並合併 IPFS Metadata，市集頁篩選 `status === "Listed"` |
| 單筆交易詳情 | `getSingleBook(contract, listingId)` | 依 `listingId` 取得鏈上狀態與 IPFS 資料 |
| 我的交易 | 呼叫 `getAllBooks(contract)` 後前端篩選 | 買方：`buyer === currentAddress`；賣方：`seller === currentAddress` |
| 爭議案件列表 | 呼叫 `getAllBooks(contract)` 後篩選 `status === "Disputed"`，並呼叫 `getDisputeEvents(contract, listingId)` | 從 `DisputeRaised` 事件取得 `raiser`、`evidenceHash`、`evidenceURI`（需與合約組確認是否含 `evidenceURI`） |
| 賣家歷史成交數 | `getSellerCompletedCount(contract, sellerAddress)` | 統計 `DeliveryCompleted` 事件筆數 |

## 2. 請求與回應欄位、錯誤格式、驗證方式

### 上架 Metadata JSON（寫入 IPFS，回傳 `ipfs://<CID>` 存入合約 `metadataURI`）
```json
{
  "title": "資料結構與演算法（第五版）",
  "isbn": "9789861234567",
  "condition": "九成新，無劃記",
  "contact": "Line: test_user",
  "image": "ipfs://<imageCID>",
  "createdAt": 1733976000
}
