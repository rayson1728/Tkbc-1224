# 星光留言板（名 TBC）

平安夜攤位嘅留言板網站，同埋影相 booth 攞相嘅地方。放喺 Cloudflare Pages（免費 `*.pages.dev`），相同留言紙放 R2。

| 頁 | 網址 | 用途 |
|---|---|---|
| 公眾留言板 | `/` | 夜空轉盤睇留言（左右掃／拖／滾輪／← →），撳入翻出嚟放大、兩場分頁 |
| 攞相 | `/?p=<隨機碼>` | 4R 上面個 QR，彈出「你嘅尋星之旅相」，可以儲存張 4R |
| 同工上載 | `/staff` | 輸入數字密碼 → 影紙 → 自動執 → 拖四角 → 遮 → 上載 |
| 測試模式 | `/?test=1` | 同工密碼，睇同清走測試資料 |
| 相片後台 | `/photos` | 同工密碼。睇晒 photobooth 上載嘅相，按場同「慈光」tag 篩選，可以手動加／拎走 tag，一次過下載 zip |
| 打印隊列 | `/print` | 同工密碼。MacBook / iPad 睇住排緊邊張、印緊邊張（估計進度）、暫停／繼續、取消、重印、紙同色帶剩幾多 |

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
multipart/form-data: 4r (JPEG), seat (例如 A07), name, tag (cg = 慈光家人), print (1 = 加入打印隊列)
```

客人揀「領取數碼檔（慈光家人）」→ 相會加 `cg`（慈光）tag。相已經上載咗嘅話，photobooth 只送 `tag=cg`（唔使再送相）。

```
```

`<code>` 係 4R QR 入面嗰個隨機碼（6–40 個英文字母／數字）。只可以用呢個碼攞相，座位號碼攞唔到。

## 現場打印（iPad 影 → MacBook 印 → CP1300）

```
iPad photobooth ──上載 4R + print=1──▶ 留言板 (R2: photos/ + print/jobs/)
                                             ▲            │
                         打印隊列頁 /print ──┘            │ 每 3 秒問一次
                                                          ▼
                                  MacBook print-agent.sh ──lp (USB)──▶ CP1300
```

- 影完自動印一張；同一個相片碼只會排一次隊（iPad 上載失敗再試都唔會印兩張）。
- 進度係按時間估（CP1300 一張約 47 秒），打印機本身唔報 %。
- 紙盒 18 張、色帶 36 張：每印完一張自動減一，去到 0 自動暫停；打印機報冇紙／卡紙／冇色帶都會自動暫停，嗰張排返第一。
- MacBook 程式只用 macOS 本身有嘅 bash、curl、`lp`，唔使裝嘢；第一次會自動搵 CP1300、揀明信片無邊紙張。

### MacBook 設定（做一次）

1. USB 線接 CP1300，開機。系統設定 → 印表機與掃描器 → 加入 Canon SELPHY CP1300（冇 driver 就跟 macOS 提示下載）。
2. 開「終端機」(Terminal)，貼呢句再撳 Enter：
   ```
   curl -fsSL https://24-12-board.pages.dev/print-agent.sh -o ~/print-agent.sh && bash ~/print-agent.sh
   ```
3. 跟住問：留言板網址（直接 Enter）、BOOTH_KEY、打印機同紙張（自動揀好，直接 Enter）、印唔印測試相。
4. 見到「等緊新相…」就得，Terminal 開住唔好閂。部 Mac 唔會瞓覺。
5. 之後再開：Terminal 打 `bash ~/print-agent.sh`。重新設定：`bash ~/print-agent.sh --setup`；淨係試印：`--test`。

### 打印 API（Mac 程式用，X-Booth-Key）

| | |
|---|---|
| `POST /api/print/claim` | 攞下一張；答 `JOB <code> <seat> <img>` / `IDLE` / `PAUSED <原因>` / `BUSY <code>`（純文字） |
| `POST /api/print/<code>` `action=ping\|done\|error\|release` | 報進度；`error` = 排返第一 + 暫停 |
| `GET /api/print` | 成條隊（同工密碼都得） |
| `POST /api/print/<code>` `{action: cancel\|reprint\|top}` | 同工：取消、重印、置頂 |
| `POST /api/print/state` | 同工：暫停／繼續、紙同色帶數量 |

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
