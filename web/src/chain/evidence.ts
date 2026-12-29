// 證據的 SHA-256。提出爭議與仲裁者比對都用這個函式，兩邊才會算出同樣的結果。
// 文字經過不同系統或通訊軟體複製後，換行符號可能不同，先統一再計算。
export async function evidenceHash(input: File | string): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input.replace(/\r\n?/g, '\n').trim()) : await input.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `0x${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
