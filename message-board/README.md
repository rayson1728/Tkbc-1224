# 星光留言板（名 TBC）

平安夜攤位嘅留言板網站，同埋影相 booth 攞相嘅地方。放喺 Cloudflare Pages（免費 `*.pages.dev`），相同留言紙放 R2。

| 頁 | 網址 | 用途 |
|---|---|---|
| 公眾留言板 | `/` | 夜空轉盤睇留言（左右掃／拖／滾輪／← →），撳入翻出嚟放大、兩場分頁 |
| 攞相 | `/?p=<隨機碼>` | 4R 上面個 QR，彈出「你嘅尋星之旅相」，可以儲存張 4R |
| 同工上載 | `/staff` | 輸入數字密碼 → 影紙 → 自動執 → 拖四角 → 遮 → 上載 |
| 測試模式 | `/?test=1` | 同工密碼，睇同清走測試資料 |

## 點分場

按上載時間（香港時間）自動分，同工唔使揀：

- 13/12 00:00 – 14/12 06:00 → `FLIGHT 1213`
- 24/12 00:00 – 25/12 06:00 → `FLIGHT 1224`
- 其他時間 → `test`，公眾睇唔到

日子喺 `functions/_lib.js` 嘅 `EVENTS` 改。

## 部署（Cloudflare dashboard，做一次）

1. **R2** → Create bucket，名叫 `xingguang-board`。
   入去 bucket → Settings → Object lifecycle rules → 加一條「Delete objects after 60 days」。
2. **Workers & Pages** → Create → Pages → Connect to Git → 揀 `rayson1728/tkbc-1224`
   - Production branch：`main`
   - Root directory：`message-board`
   - Build command：留空；Build output directory：`public`
   - R2 binding 會自動跟 `wrangler.toml`（`BUCKET` → `xingguang-board`）
3. 個 project → Settings → Variables and Secrets，加兩個 **Secret**：
   - `STAFF_PIN`：同工數字密碼
   - `BOOTH_KEY`：一串長嘅隨機字（photobooth 上載相用）
4. Deployments → Retry deployment，等佢起好就有 `https://<名>.pages.dev`。
5. Photobooth admin 頁將 QR 網址改做 `https://<名>.pages.dev/?p=`。

## 影相 booth 上載相嘅 API

```
POST /api/photo/<code>
Header: X-Booth-Key: <BOOTH_KEY>
multipart/form-data: 4r (JPEG), seat (例如 A07)
```

`<code>` 係 4R QR 入面嗰個隨機碼（6–40 個英文字母／數字）。只可以用呢個碼攞相，座位號碼攞唔到。

## 本機試

```
npx wrangler pages dev --port 8788
```

喺 `message-board/.dev.vars` 寫 `STAFF_PIN=...` 同 `BOOTH_KEY=...`（呢個檔唔會入 git）。

## 背後

- 每張留言同相都記低建立時間（`customMetadata.created`），網站唔顯示。
- 超過 60 日嘅唔會再顯示，R2 lifecycle rule 會刪走。
- 上載前遮嘅格係直接畫落張相度，原相唔會上傳。
- 每張留言紙存兩個版本：原圖（最長 1600px）同縮圖（最長 600px，`thumbs/`）。轉盤用縮圖，撳入去放大先載原圖。
- 上載後 10 分鐘內同工可以收返；測試資料任何時間都可以清。
