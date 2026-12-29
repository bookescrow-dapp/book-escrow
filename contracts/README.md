# 合約與部署

BookEscrow 已部署到 Base Sepolia，原始碼已在 Basescan 驗證，正常交易流程已在鏈上實測通過。

## 部署資訊

| 項目 | 值 |
| --- | --- |
| 測試網 | Base Sepolia（chain ID `84532`） |
| RPC | `https://sepolia.base.org` |
| 合約地址 | `0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5` |
| 部署區塊 | `70741646` |
| Basescan | https://sepolia.basescan.org/address/0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5#code |
| ABI | [`abi/BookEscrow.json`](abi/BookEscrow.json) |
| 部署紀錄 | [`deployments/baseSepolia.json`](deployments/baseSepolia.json) |

目前參數（管理者用 `setParams` 調整，只影響之後新上架的書）：

| 參數 | 值 |
| --- | --- |
| `sellerDepositAmount` | 0.00000001 ETH（`10000000000` wei） |
| `buyerDepositAmount` | 0.00000001 ETH（`10000000000` wei） |
| `deliveryPeriod` | 604800 秒（7 天） |
| `maxActiveTrades` | 3（只限制買方） |

付款金額不要寫死，每次先從合約讀：上架用 `sellerDepositAmount()`，購買用 `getBuyAmount(id)`。

## 讀取資料

listing id 從 0 開始，有效範圍是 `0` 到 `nextListingId - 1`。

- `getListings(fromId, count)`：批次讀取，一次最多 50 筆，回傳有欄位名稱的 struct 陣列。
- `getListing(id)`：讀單筆，id 不存在會 revert `ListingNotFound`。
- `listings(id)`：public mapping，回傳 12 個欄位的 tuple。
- `pendingWithdrawals(address)`：可提領餘額。

**列表不要靠撈歷史事件。** 公開 RPC 的 `eth_getLogs` 一次只能查 200 個區塊（約 7 分鐘）。市集、我買的、我賣的、賣方成交數，都用 `getListings` 讀完再在前端篩選。以下程式碼已在 Base Sepolia 實測：

```js
// 一次撈全部 listing（每批最多 50 筆）
async function loadAllListings(escrow) {
  const total = Number(await escrow.nextListingId());
  const all = [];
  for (let from = 0; from < total; from += 50) {
    const page = await escrow.getListings(from, 50);
    page.forEach((l, i) => all.push({ id: from + i, ...l.toObject() }));
  }
  return all;
}

const all = await loadAllListings(escrow);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const market = all.filter((l) => Number(l.status) === 0);   // 市集：Listed
const myBought = all.filter((l) => same(l.buyer, me));       // 我買的
const mySold = all.filter((l) => same(l.seller, me));        // 我賣的
const disputes = all.filter((l) => Number(l.status) === 4);  // 仲裁後台：爭議中
// 賣方成交數（含仲裁判賣方勝的交易）
const dealCount = (seller) => all.filter((l) => same(l.seller, seller) && Number(l.status) === 2).length;
```

事件只用來做即時更新：收到事件後，用 `getListing(id)` 重讀那一筆。

### Listing 欄位

| # | 欄位 | 型別 | 說明 |
| --- | --- | --- | --- |
| 0 | `seller` | address | 賣方 |
| 1 | `buyer` | address | 買方，未購買時為零地址 |
| 2 | `price` | uint256 | 書款（wei） |
| 3 | `sellerDeposit` | uint256 | 上架時快照的賣方保證金 |
| 4 | `buyerDeposit` | uint256 | 上架時快照的買方保證金 |
| 5 | `deliveryPeriod` | uint64 | 上架時快照的面交期限（秒） |
| 6 | `paidAt` | uint64 | 付款時間（unix 秒） |
| 7 | `deliveryDeadline` | uint64 | 面交截止時間（unix 秒），倒數用 |
| 8 | `status` | uint8 | 見下表 |
| 9 | `isbnHash` | bytes32 | `ethers.id("9789861234567")`，ISBN 不加連字號 |
| 10 | `evidenceHash` | bytes32 | 爭議證據雜湊 |
| 11 | `metadataURI` | string | `ipfs://<CID>` |

| status | 名稱 | 意義 |
| --- | --- | --- |
| 0 | Listed | 已上架 |
| 1 | Paid | 已付款，託管中 |
| 2 | Completed | 已放款給賣方（終態） |
| 3 | Refunded | 已退款給買方（終態） |
| 4 | Disputed | 爭議中，凍結 |
| 5 | Cancelled | 賣方已下架（終態） |

## 寫入函式

款項一律先記在 `pendingWithdrawals`，使用者要自己呼叫 `withdraw()` 才會收到 ETH。

| 函式 | 呼叫者 | value | 條件 |
| --- | --- | --- | --- |
| `listBook(isbnHash, metadataURI, price)` | 賣方 | `sellerDepositAmount()` | price > 0，URI 1–256 bytes |
| `cancelListing(id)` | 賣方 | 0 | Listed |
| `buyBook(id)` | 買方 | `getBuyAmount(id)` | Listed，不是賣方本人，進行中少於 3 筆 |
| `confirmDelivery(id, deadline, signature)` | 賣方 | 0 | Paid，買方簽章且未過期 |
| `claimTimeoutRefund(id)` | 買方 | 0 | Paid，已過 `deliveryDeadline` |
| `raiseDispute(id, evidenceHash)` | 買方或賣方 | 0 | Paid，未過 `deliveryDeadline` |
| `resolveDispute(id, refundBuyer)` | 仲裁者 | 0 | Disputed |
| `withdraw()` | 任何人 | 0 | 待提領餘額 > 0 |
| `setParams(sellerDep, buyerDep, period, maxActive)` | 管理者 | 0 | period、maxActive > 0 |

## 事件

`listingId`、`seller`、`buyer` 都是 indexed。

| 事件 | 參數（* 為 indexed） |
| --- | --- |
| `BookListed` | listingId*, seller*, price, isbnHash, metadataURI |
| `ListingCancelled` | listingId*, seller* |
| `BookPurchased` | listingId*, buyer*, seller*, deliveryDeadline |
| `DeliveryConfirmed` | listingId*, buyer*, seller* |
| `TimeoutRefunded` | listingId*, buyer*, seller* |
| `DisputeRaised` | listingId*, raiser*, evidenceHash |
| `DisputeResolved` | listingId*, arbiter*, refundBuyer |
| `Withdrawn` | account*, amount |
| `ParamsUpdated` | sellerDeposit, buyerDeposit, deliveryPeriod, maxActiveTrades |

## 面交 QR Code 簽章（EIP-712）

買方簽 `Confirm(uint256 listingId,address buyer,uint256 deadline)`，`deadline` 設為現在 + 60 秒，QR 每 30 秒重新產生。賣方掃碼後呼叫 `confirmDelivery`。domain 與 types 差一個字就會 revert `InvalidSigner`。

```js
const ESCROW = "0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5";
const domain = { name: "BookEscrow", version: "1", chainId: 84532, verifyingContract: ESCROW };
const types = {
  Confirm: [
    { name: "listingId", type: "uint256" },
    { name: "buyer", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

// 買方：產生 QR 內容
async function makeConfirmQR(signer, listingId) {
  const buyer = await signer.getAddress();
  const deadline = Math.floor(Date.now() / 1000) + 60;
  const signature = await signer.signTypedData(domain, types, { listingId, buyer, deadline });
  return JSON.stringify({ listingId: listingId.toString(), deadline, signature });
}

// 賣方：掃碼後送出（escrow 用賣方的 signer 建立）
async function submitConfirm(escrow, qrText) {
  const { listingId, deadline, signature } = JSON.parse(qrText);
  await (await escrow.confirmDelivery(listingId, deadline, signature)).wait();
}
```

除錯時可比對合約的 `getConfirmDigest(listingId, buyer, deadline)` 與 `ethers.TypedDataEncoder.hash(domain, types, value)`。

## 常見錯誤

| 錯誤 | 意思 |
| --- | --- |
| `WrongPayment(expected, actual)` | 付款金額不對 |
| `InvalidStatus(id, current)` | 目前狀態不能做這個操作 |
| `SellerCannotBuy` | 賣方買自己的書 |
| `TooManyActiveTrades(limit)` | 買方進行中交易已達上限 |
| `SignatureExpired` | QR 過期，請買方重新產生 |
| `InvalidSigner` | 簽章不是這筆交易的買方簽的 |
| `DeadlineNotReached` / `DeadlinePassed` | 面交期限還沒到 / 已經過了 |
| `NotSeller` / `NotBuyer` / `NotParty` | 呼叫者身分不對 |
| `AccessControlUnauthorizedAccount` | 沒有仲裁者或管理者權限 |

前端可用 `escrow.interface.parseError(e.data)` 取得錯誤名稱。

## 合約組操作

需要 Node.js，在 `contracts/` 底下執行：

```sh
npm ci
npm test
```

編譯設定：Solidity 0.8.28、optimizer 關閉、EVM `cancun`。OpenZeppelin 5.6 用到 Cancun 的 `mcopy`，EVM 設成 `paris` 會編譯失敗。用 Remix 時也要選 0.8.28 以上與 `cancun`。

鏈上操作的 PowerShell 腳本都在 `scripts/`。私鑰在執行時以遮蔽方式輸入，不會寫進任何檔案：

| 腳本 | 用途 |
| --- | --- |
| `deploy.ps1` | 部署新合約，覆寫 `deployments/baseSepolia.json` |
| `verify.ps1` | 在 Basescan 驗證原始碼（需要 etherscan.io 的 API key） |
| `set-params.ps1` | 管理者調整參數，例如 `-SellerDeposit 0.0001 -BuyerDeposit 0.0001 -Period 120` |
| `flow-test.ps1` | 在鏈上跑一輪上架、購買、簽章確認、提領，紀錄寫入 `deployments/flow-test-baseSepolia.json` |

唯讀檢查鏈上狀態：`npm run check:onchain`。

## 測試

- `test/BookEscrow.test.js`：17 個 Hardhat 測試，涵蓋正常完成、逾時退款、雙方各勝一次的爭議、過期簽章、他人簽章、簽章重放、重入攻擊、交易上限、參數快照與權限。
- `deployments/flow-test-baseSepolia.json`：Base Sepolia 上的完整流程紀錄，含每一步的交易 hash。

尚未在鏈上實測放鳥與爭議情境，仲裁者也還沒指派。
