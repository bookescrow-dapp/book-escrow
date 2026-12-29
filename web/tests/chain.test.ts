import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AbiCoder, Interface, Wallet, id } from 'ethers';
import { abi } from '../src/chain/abi.ts';
import { evidenceHash } from '../src/chain/evidence.ts';
import { readUri } from '../src/chain/listing.ts';
import { explain, isUnauthorized } from '../src/chain/errors.ts';
import { byteLength, encodeInline, imageUrl, ipfsPath, isIsbn, cleanIsbn, isbnHash, loadInfo, parseInfo, readLimited } from '../src/chain/metadata.ts';
import { checkTicket, confirmDomain, confirmTypes, decodeTicket, encodeTicket } from '../src/chain/ticket.ts';

const cid = 'QmWnjo2jWCWQUyGf9a42NQkLmNrpLnd7biEMBhKqdLaiuZ';
const domain = confirmDomain(84532, '0x2c87059c8F1Ef52BAd5AB3999323042aDA3134a5');

test('書籍資料寫進 data URI 後可以完整讀回，包含特殊字元', async () => {
  const uri = encodeInline({ title: '100% C# 入門 & "實戰"', isbn: '9789861234567', category: '資訊工程', condition: '良好', author: '', image: '' });
  const info = await loadInfo(uri);
  assert.equal(info.title, '100% C# 入門 & "實戰"');
  assert.equal(info.category, '資訊工程');
  assert.equal(info.author, '');
});

test('一般長度的中文書籍資料加上照片 CID 放得進 256 bytes', () => {
  assert.ok(byteLength(encodeInline({ title: '資料結構與演算法', isbn: '9789861234567', condition: '有明顯使用痕跡', category: '資訊工程', image: `ipfs://${cid}` })) <= 256);
});

test('只接受有效的 IPFS CID，擋下外部網址與路徑跳脫', () => {
  assert.equal(ipfsPath(`ipfs://${cid}`), cid);
  assert.equal(ipfsPath(`ipfs://${cid}/book.json`), `${cid}/book.json`);
  for (const bad of ['https://evil.example/a.png', 'javascript:alert(1)', `ipfs://${cid}/../x`, `ipfs://${cid}"onerror=`, 'ipfs://', '']) {
    assert.equal(ipfsPath(bad), '', bad);
    assert.equal(imageUrl(bad), '', bad);
  }
  assert.equal(imageUrl(`ipfs://${cid}`, 99), '');
});

test('外部 JSON 缺欄位或型別錯誤時安全處理', () => {
  assert.throws(() => parseInfo({}), /書名/);
  assert.throws(() => parseInfo(null), /格式/);
  const info = parseInfo({ title: 'x'.repeat(500), category: '<b>', image: 'http://a', isbn: 123 });
  assert.equal(info.title.length, 80);
  assert.equal(info.category, '其他');
  assert.equal(info.image, '');
  assert.equal(info.isbn, '123');
});

test('某筆上架的 metadataURI 是亂碼時，只影響那一筆', () => {
  const source = new Interface(abi);
  const zero = '0x' + '00'.repeat(32);
  const address = '0x' + '11'.repeat(20);
  const tuple = source.getFunction('getListings')!.outputs[0]!.format('sighash').replace(/string\)/, 'bytes)');
  const row = (uri: string) => [address, address, 1, 1, 1, 1, 1, 1, 0, zero, zero, uri];
  const good = '0x' + Buffer.from('ipfs://ok').toString('hex');
  const [page] = source.decodeFunctionResult('getListings', AbiCoder.defaultAbiCoder().encode([tuple], [[row('0xff'), row(good)]]));
  assert.deepEqual(Array.from(page, (item: { metadataURI: string }) => readUri(item)), ['', 'ipfs://ok']);
});

test('IPFS 內容超過上限就停止下載', async () => {
  assert.equal(await readLimited(new Response('{"title":"書"}')), '{"title":"書"}');
  await assert.rejects(readLimited(new Response('x'.repeat(50)), 40), /過大/);
});

test('ISBN 去除連字號後檢查並雜湊', () => {
  assert.equal(cleanIsbn('978-986-123-4567'), '9789861234567');
  assert.ok(isIsbn('9789861234567') && isIsbn('986123456X') && !isIsbn('12345'));
  assert.equal(isbnHash('9789861234567'), id('9789861234567'));
});

test('面交碼：正確的買方簽章通過，其他情況被擋下', async () => {
  const buyer = Wallet.createRandom();
  const deadline = 2_000_000_000;
  const signature = await buyer.signTypedData(domain, confirmTypes, { listingId: 7, buyer: buyer.address, deadline });
  const ticket = decodeTicket(encodeTicket({ listingId: 7, deadline, signature }));
  const expected = { listingId: 7, buyer: buyer.address, now: deadline - 30 };
  assert.doesNotThrow(() => checkTicket(ticket, expected, domain));
  assert.throws(() => checkTicket(ticket, { ...expected, listingId: 8 }, domain), /#7/);
  assert.throws(() => checkTicket(ticket, { ...expected, now: deadline }, domain), /過期/);
  assert.throws(() => checkTicket(ticket, { ...expected, buyer: Wallet.createRandom().address }, domain), /買方/);
  assert.throws(() => checkTicket({ ...ticket, deadline: deadline + 600 }, expected, domain), /買方/);
  assert.throws(() => checkTicket(ticket, expected, { ...domain, chainId: 1 }), /買方/);
});

test('不是面交碼的 QR 內容會被拒絕', () => {
  for (const bad of ['', 'hello', 'null', '[]', '{}', '{"listingId":"","deadline":1,"signature":"0x"}', 'https://example.com']) {
    assert.throws(() => decodeTicket(bad), /有效的面交碼/, bad);
  }
});

test('錢包與節點錯誤轉成中文，不外露技術內容', () => {
  assert.match(explain({ code: 'ACTION_REJECTED' }), /取消/);
  assert.match(explain({ code: 4001 }), /取消/);
  assert.match(explain({ code: 'INSUFFICIENT_FUNDS' }), /不足/);
  // Base Sepolia 公開節點回報餘額不足的樣子
  assert.match(explain({ code: 'CALL_EXCEPTION', shortMessage: 'missing revert data', info: { error: { code: -32003, message: 'EVM error: OutOfFunds' } } }), /不足/);
  assert.equal(explain(new Error('請填寫書名。')), '請填寫書名。');
  assert.equal(explain(new Error('boom')), '交易無法完成，請稍後再試。');
  // MetaMask 4100 經過 ethers 包裝後的樣子
  const unauthorized = Object.assign(new Error('could not coalesce error'), { code: 'UNKNOWN_ERROR', error: { code: 4100, message: 'not authorized' } });
  assert.ok(isUnauthorized(unauthorized) && !isUnauthorized({ code: 4001 }) && !isUnauthorized(null));
  assert.match(explain(unauthorized), /授權/);
  assert.match(explain({ code: -32603 }), /-32603/);
  assert.equal(explain(undefined), '操作失敗，請再試一次。');
});

test('證據雜湊：多行文字不受換行符號影響，內容不同就不符', async () => {
  const expected = await evidenceHash('第一行\n第二行');
  assert.equal(await evidenceHash('第一行\r\n第二行\r\n'), expected);
  assert.notEqual(await evidenceHash('第一行第二行'), expected);
  assert.equal(await evidenceHash('abc'), '0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  // 檔案要逐位元組比對，不能改動換行
  assert.notEqual(await evidenceHash(new File(['a\r\nb'], 'a.txt')), await evidenceHash(new File(['a\nb'], 'a.txt')));
});
