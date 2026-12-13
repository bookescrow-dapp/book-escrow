// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// OpenZeppelin v5：Remix 會自動從 npm 抓這些檔案，不用另外安裝
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/**
 * @title BookEscrow：校園二手教科書交易託管
 * @notice 狀態機：Listed → Paid → Completed / Refunded / Disputed；Listed → Cancelled
 *         款項一律記入 pendingWithdrawals，使用者自己呼叫 withdraw() 領（Pull 模式）
 */
contract BookEscrow is AccessControl, ReentrancyGuard, EIP712 {
    // ───────────────────────── 角色 ─────────────────────────

    /// @notice 仲裁者角色：只能裁決 Disputed 狀態的交易
    bytes32 public constant ARBITER_ROLE = keccak256("ARBITER_ROLE");

    /// @notice EIP-712 面交確認訊息的型別雜湊，前端簽章時的 types 要跟這裡完全一致
    bytes32 public constant CONFIRM_TYPEHASH =
        keccak256("Confirm(uint256 listingId,address buyer,uint256 deadline)");

    /// @notice metadataURI 長度上限，避免有人塞超長字串浪費儲存空間
    uint256 public constant MAX_URI_LENGTH = 256;

    /// @notice 批次查詢一次最多回傳幾筆，避免 RPC 呼叫太重
    uint256 public constant MAX_BATCH = 50;

    // ───────────────────────── 資料結構 ─────────────────────────

    /// @dev 數字對照（前端讀到的 status 是 uint8）：
    ///      0 Listed, 1 Paid, 2 Completed, 3 Refunded, 4 Disputed, 5 Cancelled
    enum Status {
        Listed,
        Paid,
        Completed,
        Refunded,
        Disputed,
        Cancelled
    }

    struct Listing {
        address seller;          // 賣方
        address buyer;           // 買方（尚未購買時為 address(0)）
        uint256 price;           // 書款（wei）
        uint256 sellerDeposit;   // 上架時快照的賣方保證金
        uint256 buyerDeposit;    // 上架時快照的買方保證金
        uint64 deliveryPeriod;   // 上架時快照的面交期限長度（秒）
        uint64 paidAt;           // 付款時間（unix 秒）
        uint64 deliveryDeadline; // 面交截止時間 = paidAt + deliveryPeriod
        Status status;           // 目前狀態
        bytes32 isbnHash;        // keccak256(ISBN 字串)
        bytes32 evidenceHash;    // 爭議證據雜湊（例如照片 SHA-256）
        string metadataURI;      // 例如 ipfs://Qm...，書名、照片等鏈下資料
    }

    // ───────────────────────── 狀態變數 ─────────────────────────

    /// @notice 所有上架紀錄；id 從 0 開始，有效範圍是 0 ~ nextListingId - 1
    mapping(uint256 => Listing) public listings;

    /// @notice 下一筆上架會拿到的 id，同時也等於目前總上架筆數
    uint256 public nextListingId;

    /// @notice 每個地址可提領的餘額（Pull 模式）
    mapping(address => uint256) public pendingWithdrawals;

    /// @notice 每個買方目前進行中（Paid 或 Disputed）的交易數
    mapping(address => uint256) public activeTrades;

    /// @notice 可調參數（只影響之後新建立的交易）
    uint256 public sellerDepositAmount = 0.001 ether;
    uint256 public buyerDepositAmount = 0.001 ether;
    uint64 public deliveryPeriod = 7 days;
    uint256 public maxActiveTrades = 3;

    // ───────────────────────── 事件 ─────────────────────────
    // listingId / seller / buyer 都設成 indexed，前端可直接用 filter 撈「我買的 / 我賣的」

    event BookListed(
        uint256 indexed listingId,
        address indexed seller,
        uint256 price,
        bytes32 isbnHash,
        string metadataURI
    );
    event ListingCancelled(uint256 indexed listingId, address indexed seller);
    event BookPurchased(
        uint256 indexed listingId,
        address indexed buyer,
        address indexed seller,
        uint64 deliveryDeadline
    );
    event DeliveryConfirmed(uint256 indexed listingId, address indexed buyer, address indexed seller);
    event TimeoutRefunded(uint256 indexed listingId, address indexed buyer, address indexed seller);
    event DisputeRaised(uint256 indexed listingId, address indexed raiser, bytes32 evidenceHash);
    event DisputeResolved(uint256 indexed listingId, address indexed arbiter, bool refundBuyer);
    event Withdrawn(address indexed account, uint256 amount);
    event ParamsUpdated(
        uint256 sellerDeposit,
        uint256 buyerDeposit,
        uint64 deliveryPeriod,
        uint256 maxActiveTrades
    );

    // ───────────────────────── 自訂錯誤 ─────────────────────────
    // Remix 會直接顯示錯誤名稱，比字串省 gas

    error ListingNotFound(uint256 listingId);
    error InvalidStatus(uint256 listingId, Status current);
    error NotSeller();
    error NotBuyer();
    error NotParty();
    error WrongPayment(uint256 expected, uint256 actual);
    error InvalidPrice();
    error InvalidURI();
    error SellerCannotBuy();
    error TooManyActiveTrades(uint256 limit);
    error SignatureExpired();
    error InvalidSigner();
    error DeadlineNotReached();
    error DeadlinePassed();
    error NothingToWithdraw();
    error TransferFailed();
    error InvalidParams();
    error InvalidRange();

    // ───────────────────────── 建構子 ─────────────────────────

    /// @dev EIP-712 domain：name = "BookEscrow"、version = "1"，前端簽章時要用同樣的值
    constructor() EIP712("BookEscrow", "1") {
        // 部署者為管理者；仲裁者之後用 grantRole(ARBITER_ROLE, 地址) 指派
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // ───────────────────────── 修飾子 ─────────────────────────

    /// @dev 確認這筆 listing 存在（seller 不為 0 代表有建立過）
    modifier exists(uint256 listingId) {
        if (listings[listingId].seller == address(0)) revert ListingNotFound(listingId);
        _;
    }

    // ───────────────────────── 賣方：上架 / 下架 ─────────────────────────

    /**
     * @notice 上架一本書，必須附上賣方保證金
     * @param isbnHash    keccak256(ISBN 字串)，例如 ethers.id("9789861234567")
     * @param metadataURI 例如 "ipfs://QmWnjo2jWCWQUyGf9a42NQkLmNrpLnd7biEMBhKqdLaiuZ"
     * @param price       書款（wei）
     * @return listingId  這筆上架的 id
     */
    function listBook(bytes32 isbnHash, string calldata metadataURI, uint256 price)
        external
        payable
        returns (uint256 listingId)
    {
        // 檢查：價格、URI 長度、保證金金額
        if (price == 0) revert InvalidPrice();
        uint256 uriLength = bytes(metadataURI).length;
        if (uriLength == 0 || uriLength > MAX_URI_LENGTH) revert InvalidURI();
        if (msg.value != sellerDepositAmount) revert WrongPayment(sellerDepositAmount, msg.value);

        // 更新狀態：建立 listing，並快照當下的保證金與期限
        listingId = nextListingId++;
        Listing storage l = listings[listingId];
        l.seller = msg.sender;
        l.price = price;
        l.sellerDeposit = msg.value;
        l.buyerDeposit = buyerDepositAmount;
        l.deliveryPeriod = deliveryPeriod;
        l.status = Status.Listed;
        l.isbnHash = isbnHash;
        l.metadataURI = metadataURI;

        emit BookListed(listingId, msg.sender, price, isbnHash, metadataURI);
    }

    /**
     * @notice 賣方下架（只限 Listed 狀態），保證金退回待提領餘額
     */
    function cancelListing(uint256 listingId) external exists(listingId) {
        Listing storage l = listings[listingId];
        if (msg.sender != l.seller) revert NotSeller();
        if (l.status != Status.Listed) revert InvalidStatus(listingId, l.status);

        // 先改狀態再記帳（CEI）
        l.status = Status.Cancelled;
        pendingWithdrawals[l.seller] += l.sellerDeposit;

        emit ListingCancelled(listingId, l.seller);
    }

    // ───────────────────────── 買方：購買 ─────────────────────────

    /**
     * @notice 購買，msg.value 必須剛好等於 書款 + 買方保證金
     *         可先呼叫 getBuyAmount(id) 查要付多少
     */
    function buyBook(uint256 listingId) external payable exists(listingId) {
        Listing storage l = listings[listingId];
        if (l.status != Status.Listed) revert InvalidStatus(listingId, l.status);
        if (msg.sender == l.seller) revert SellerCannotBuy();
        if (activeTrades[msg.sender] >= maxActiveTrades) revert TooManyActiveTrades(maxActiveTrades);

        uint256 expected = l.price + l.buyerDeposit;
        if (msg.value != expected) revert WrongPayment(expected, msg.value);

        // 更新狀態：記錄買方、付款時間與面交截止時間
        uint64 nowTs = uint64(block.timestamp);
        l.buyer = msg.sender;
        l.paidAt = nowTs;
        l.deliveryDeadline = nowTs + l.deliveryPeriod;
        l.status = Status.Paid;
        activeTrades[msg.sender] += 1;

        emit BookPurchased(listingId, msg.sender, l.seller, l.deliveryDeadline);
    }

    // ───────────────────────── 面交確認（EIP-712 簽章） ─────────────────────────

    /**
     * @notice 賣方提交買方的鏈下簽章，驗證通過後放款
     * @param deadline  簽章有效期限（unix 秒），前端設為「現在 + 60 秒」
     * @param signature 買方對 Confirm(listingId, buyer, deadline) 的 EIP-712 簽章
     */
    function confirmDelivery(uint256 listingId, uint256 deadline, bytes calldata signature)
        external
        exists(listingId)
    {
        Listing storage l = listings[listingId];
        if (msg.sender != l.seller) revert NotSeller();
        if (l.status != Status.Paid) revert InvalidStatus(listingId, l.status);
        if (block.timestamp > deadline) revert SignatureExpired();

        // 驗證簽章確實來自這筆交易的買方（簽章綁定 listingId + buyer，無法拿去別筆用）
        bytes32 digest = getConfirmDigest(listingId, l.buyer, deadline);
        if (ECDSA.recover(digest, signature) != l.buyer) revert InvalidSigner();

        // 狀態只能從 Paid 轉 Completed 一次，所以同一張簽章無法重放
        l.status = Status.Completed;
        activeTrades[l.buyer] -= 1;

        // 記帳：書款 + 賣方保證金給賣方；買方保證金退回買方
        pendingWithdrawals[l.seller] += l.price + l.sellerDeposit;
        pendingWithdrawals[l.buyer] += l.buyerDeposit;

        emit DeliveryConfirmed(listingId, l.buyer, l.seller);
    }

    // ───────────────────────── 逾時退款 ─────────────────────────

    /**
     * @notice 超過面交期限仍未確認（且不在爭議中），買方取回全部款項，賣方保證金歸買方
     */
    function claimTimeoutRefund(uint256 listingId) external exists(listingId) {
        Listing storage l = listings[listingId];
        if (msg.sender != l.buyer) revert NotBuyer();
        if (l.status != Status.Paid) revert InvalidStatus(listingId, l.status);
        if (block.timestamp <= l.deliveryDeadline) revert DeadlineNotReached();

        l.status = Status.Refunded;
        activeTrades[l.buyer] -= 1;

        // 書款 + 買方保證金 + 賣方保證金（放鳥補償）全部給買方
        pendingWithdrawals[l.buyer] += l.price + l.buyerDeposit + l.sellerDeposit;

        emit TimeoutRefunded(listingId, l.buyer, l.seller);
    }

    // ───────────────────────── 爭議與仲裁 ─────────────────────────

    /**
     * @notice 買方或賣方在期限內發起爭議，交易凍結（逾時退款暫停）
     * @param evidenceHash 證據雜湊，例如書況照片的 SHA-256
     */
    function raiseDispute(uint256 listingId, bytes32 evidenceHash) external exists(listingId) {
        Listing storage l = listings[listingId];
        if (msg.sender != l.buyer && msg.sender != l.seller) revert NotParty();
        if (l.status != Status.Paid) revert InvalidStatus(listingId, l.status);
        if (block.timestamp > l.deliveryDeadline) revert DeadlinePassed();

        l.status = Status.Disputed;
        l.evidenceHash = evidenceHash;

        emit DisputeRaised(listingId, msg.sender, evidenceHash);
    }

    /**
     * @notice 仲裁者裁決爭議
     * @param refundBuyer true = 買方勝（退款，賣方保證金歸買方）；false = 賣方勝（放款，買方保證金歸賣方）
     */
    function resolveDispute(uint256 listingId, bool refundBuyer)
        external
        onlyRole(ARBITER_ROLE)
        exists(listingId)
    {
        Listing storage l = listings[listingId];
        // 仲裁者只能動 Disputed 的交易
        if (l.status != Status.Disputed) revert InvalidStatus(listingId, l.status);

        uint256 total = l.price + l.sellerDeposit + l.buyerDeposit;
        activeTrades[l.buyer] -= 1;

        if (refundBuyer) {
            l.status = Status.Refunded;
            pendingWithdrawals[l.buyer] += total;
        } else {
            l.status = Status.Completed;
            pendingWithdrawals[l.seller] += total;
        }

        emit DisputeResolved(listingId, msg.sender, refundBuyer);
    }

    // ───────────────────────── 提領（唯一真正轉出 ETH 的地方） ─────────────────────────

    /**
     * @notice 提領自己的待提領餘額；先歸零再轉帳，並加 nonReentrant 防重入
     */
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        // 先歸零（Effects），再轉帳（Interactions）
        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();

        emit Withdrawn(msg.sender, amount);
    }

    // ───────────────────────── 管理者 ─────────────────────────

    /**
     * @notice 調整參數，只影響之後新上架的書（已上架的用快照值）
     * @param newDeliveryPeriod 面交期限（秒），Demo 放鳥情境可設 120
     */
    function setParams(
        uint256 newSellerDeposit,
        uint256 newBuyerDeposit,
        uint64 newDeliveryPeriod,
        uint256 newMaxActiveTrades
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newDeliveryPeriod == 0 || newMaxActiveTrades == 0) revert InvalidParams();

        sellerDepositAmount = newSellerDeposit;
        buyerDepositAmount = newBuyerDeposit;
        deliveryPeriod = newDeliveryPeriod;
        maxActiveTrades = newMaxActiveTrades;

        emit ParamsUpdated(newSellerDeposit, newBuyerDeposit, newDeliveryPeriod, newMaxActiveTrades);
    }

    // ───────────────────────── 前端查詢用 view ─────────────────────────

    /// @notice 取得 EIP-712 digest，方便前端或測試比對簽章內容
    function getConfirmDigest(uint256 listingId, address buyer, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(CONFIRM_TYPEHASH, listingId, buyer, deadline)));
    }

    /// @notice 購買時要付的總金額（書款 + 買方保證金）
    function getBuyAmount(uint256 listingId) external view exists(listingId) returns (uint256) {
        Listing storage l = listings[listingId];
        return l.price + l.buyerDeposit;
    }

    /// @notice 回傳整個 struct，ethers 讀到的是有欄位名稱的物件，比 listings(id) 好用
    function getListing(uint256 listingId) external view exists(listingId) returns (Listing memory) {
        return listings[listingId];
    }

    /**
     * @notice 批次讀取，市集頁可以一次撈一頁，不用逐筆呼叫
     * @param fromId 起始 id
     * @param count  筆數（超過 MAX_BATCH 會被截斷，超過總數也會被截斷）
     */
    function getListings(uint256 fromId, uint256 count) external view returns (Listing[] memory page) {
        if (fromId >= nextListingId) revert InvalidRange();
        if (count > MAX_BATCH) count = MAX_BATCH;
        uint256 end = fromId + count;
        if (end > nextListingId) end = nextListingId;

        page = new Listing[](end - fromId);
        for (uint256 i = fromId; i < end; i++) {
            page[i - fromId] = listings[i];
        }
    }
}
