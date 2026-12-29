// 讀取面交 QR Code：從圖片檔或相機，讀到內容後交給 onResult
export type OnResult = (text: string) => void;

const context = (canvas: HTMLCanvasElement) => canvas.getContext('2d', { willReadFrequently: true })!;

export async function scanFile(file: File): Promise<string> {
  const { default: jsQR } = await import('jsqr');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = context(canvas);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const result = jsQR(data.data, data.width, data.height);
    if (!result) throw new Error('這張圖片沒有可讀取的 QR Code，請換一張或貼上面交碼。');
    return result.data;
  } finally { bitmap.close(); }
}

// 回傳停止相機的函式；影片元素已離開畫面時回傳 undefined
export async function startCamera(video: HTMLVideoElement, onResult: OnResult): Promise<(() => void) | undefined> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('相機需要 HTTPS 或本機網址，也可改用 QR 圖片或貼上面交碼。');
  const { default: jsQR } = await import('jsqr');
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } }); }
  catch { throw new Error('相機未啟用。你可以改用 QR 圖片或貼上面交碼。'); }
  let frame = 0;
  let lastScan = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
    window.cancelAnimationFrame(frame);
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    video.hidden = true;
  };
  // 等待相機授權時對話框可能已經關閉
  const visible = () => video.isConnected && Boolean(video.closest('dialog')?.open);
  if (!visible()) { stop(); return undefined; }
  video.hidden = false;
  video.srcObject = stream;
  try { await video.play(); }
  catch { stop(); throw new Error('相機無法播放，請改用 QR 圖片或貼上面交碼。'); }
  if (!visible()) { stop(); return undefined; }
  const canvas = document.createElement('canvas');
  const ctx = context(canvas);
  const scan = (time: number) => {
    if (stopped) return;
    if (!visible()) { stop(); return; }
    if (video.videoWidth && time - lastScan > 120) {
      lastScan = time;
      canvas.width = Math.min(800, video.videoWidth);
      canvas.height = Math.max(1, Math.round(video.videoHeight * canvas.width / video.videoWidth));
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(data.data, data.width, data.height);
      if (result) { stop(); onResult(result.data); return; }
    }
    frame = window.requestAnimationFrame(scan);
  };
  frame = window.requestAnimationFrame(scan);
  return stop;
}
