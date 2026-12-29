import { defineConfig } from 'astro/config';

// GitHub Pages 的網址是 https://<帳號>.github.io/<repo>/，網站會放在子路徑底下。
// 部署時由 workflow 帶入 BASE_PATH；本機開發或部署到 Netlify、Vercel 時不用設定，預設為根路徑。
// 這裡固定以斜線結尾，頁面就能直接用 import.meta.env.BASE_URL 組出站內連結。
const base = `${(process.env.BASE_PATH ?? '').replace(/\/+$/, '')}/`;

export default defineConfig({ base });
