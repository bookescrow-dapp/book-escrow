// 確認前端手寫的合約介面與實際部署的 ABI 一致，合約改版時這裡會先失敗
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Interface } from 'ethers';
import { abi } from '../src/chain/abi.ts';

const full = JSON.parse(readFileSync(new URL('../../contracts/abi/BookEscrow.json', import.meta.url), 'utf8'));
const deployed = new Interface(Array.isArray(full) ? full : full.abi);

test('前端 ABI 的每個項目都存在於合約，且參數與回傳欄位相同', () => {
  const signatures = new Set(deployed.fragments.filter(fragment => fragment.type !== 'constructor').map(fragment => `${fragment.type} ${fragment.format('sighash')}`));
  for (const fragment of new Interface(abi).fragments) {
    assert.ok(signatures.has(`${fragment.type} ${fragment.format('sighash')}`), fragment.format('full'));
  }
  const fields = (source: Interface) => source.getFunction('getListings')!.outputs[0]!.arrayChildren!.components!.map(item => `${item.type} ${item.name}`);
  assert.deepEqual(fields(new Interface(abi)), fields(deployed));
});

test('每個合約錯誤都有中文說明', async () => {
  const { explain } = await import('../src/chain/errors.ts');
  const fallback = explain({});
  for (const fragment of new Interface(abi).fragments.filter(item => item.type === 'error')) {
    const name = fragment.format('sighash').split('(')[0]!;
    assert.notEqual(explain({ revert: { name } }), fallback, name);
  }
});
