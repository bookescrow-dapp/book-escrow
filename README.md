# BookEscrow

BookEscrow 是校園二手教科書交易託管專案。前端透過 MetaMask 操作部署在 Base Sepolia 的合約 [`0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5`](https://sepolia.basescan.org/address/0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5)，使用測試 ETH。

| 目錄 | 負責組別 | 起始內容 |
| --- | --- | --- |
| `web/` | 前端（2 人） | Astro 市集、我的交易、仲裁後台及操作流程 |
| `contracts/` | 合約與部署（2 人） | 合約、測試、ABI 與部署紀錄 |
| `db/` | 資料庫（2 人） | 資料庫與 API 成果的交接清單 |

## 啟動前端

安裝 Node.js 24，從儲存庫根目錄執行：

```sh
cd web
npm ci
npm run dev
```

開啟終端機顯示的本機網址。提交前執行 `npm test` 和 `npm run build`。

## 試跑前端

需要兩個裝了 MetaMask 的瀏覽器（或同一個 MetaMask 的兩個帳號），一個當賣方、一個當買方，都要有 Base Sepolia 測試 ETH。沒有錢包也能瀏覽市集。

1. 賣方連接 MetaMask，按「上架書籍」。
2. 買方在市集購買，書款與保證金會鎖在合約。
3. 面交時，買方到「我的交易」按「顯示面交碼」並簽章，賣方按「掃碼確認面交」掃描 QR Code、選擇 QR 圖片或貼上面交碼，60 秒內有效。
4. 雙方各自到「我的交易」提領款項。

逾期退款：管理者先在「仲裁後台」把面交期限調成 1 分鐘，再上架新書、購買並等待逾期。爭議：管理者先在「仲裁後台」指派仲裁者，當事人提出爭議後由仲裁者裁決。

## 書籍資料放在哪裡

合約的 `metadataURI` 接受兩種格式，上限 256 bytes：

- `ipfs://<CID>`：指向 `api/metadata/book.js` 產生的 JSON。
- `data:application/json,{…}`：直接把書名、ISBN、書況等精簡 JSON 寫在鏈上。上架表單預設用這種，因為 GitHub Pages 不能執行 `api/` 的上傳服務。

爭議只會把證據（照片或文字）的 SHA-256 寫到鏈上，原始證據要由當事人另外交給仲裁者，再用仲裁後台比對。

## 前端結構

- `web/src/chain/`：合約設定、ABI、錢包連線、讀寫合約、面交碼與書籍資料。
- `web/src/layouts/app.ts`：頁面事件與流程。`views.ts` 產生畫面，`scanner.ts` 處理相機與 QR 圖片。
- 連到其他鏈或合約時，建置前設定 `PUBLIC_CHAIN_ID`、`PUBLIC_RPC_URL`、`PUBLIC_CONTRACT_ADDRESS`。
- `web/public/market-hero.jpg` 是以內建圖像生成工具製作的首頁書堆主視覺。提示重點是深森林綠棚景、橘褐與奶油色有使用痕跡的課本、右側堆疊構圖和自然光，畫面無文字與標誌。

## 部署

`main` 的 `web/` 有更新時，`.github/workflows/deploy-pages.yml` 會自動測試、建置並部署到 GitHub Pages。儲存庫的 Settings → Pages → Source 要選「GitHub Actions」。

## 組內協作

從 `main` 開分支，在自己負責的目錄工作，再開 Pull Request 請組員審閱。合約與資料介面定稿後，把交接資訊寫進各自目錄的 README，前端組可依照這些資訊串接。
