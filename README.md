# buff-match-bot

Discord 機器人：在語音群的指定頻道用 `/book` 預約 buff 服務，有資格的人按「接單」媒合，媒合成功後行程會同步到佈告欄的「本週預約行程表」。

這是**獨立的新專案、獨立的 bot 帳號**，不會影響 `discord-booking-bot`；技術棧與突襲王機器人相同（discord.js v14 + better-sqlite3，Node ≥ 22）。

## 使用流程

1. 使用者在預約頻道輸入 `/book`（需有「預約者」身分組）
2. 選日期（今天起 7 天）→ 彈出視窗填 **時間 `HH:MM`（台灣時間）、地圖、頻道（選填）、備註（選填）**
3. 頻道出現預約單，有「接單／編輯／取消預約」按鈕
4. 有「接單者」身分組的人按「接單」，**先點先贏**；訊息轉為「預約成功，已有人接單」並 @ 雙方，行程同步到佈告欄
5. 已媒合的單有「設定頻道／編輯／退單／取消預約」按鈕；頻道可事後由預約人或接單人補上，會 @ 對方並同步佈告欄
6. 到時間沒人接 → 訊息轉為「預約時間已過期，沒人接單」並 @ 預約人

規則摘要：
- 編輯：僅預約人。待接單時所有欄位都能改；**已媒合後時間與地圖視為鎖定**——若改了時間或地圖，單子會退回待接單、@ 原接單人，重新開單；只改頻道或備註則維持已媒合並通知接單人
- 取消：僅預約人，待接單與已媒合都可；已媒合時會通知接單人並從佈告欄移除
- 退單：僅接單人、時間未到前；單子回到待接單並從佈告欄移除
- 預約人不能接自己的單
- 佈告欄週期與突襲王相同：**週二 00:00 ～ 下週一**，一週一則 embed，原地編輯；時間到的行程會劃掉並標示「已結束」
- 沒有提醒功能；時間快到頻道仍未確定，由雙方自行私訊

## 設定（每個伺服器各自設定）

管理員（需「管理伺服器」權限）：

| 指令 | 說明 |
| --- | --- |
| `/setup booking-channel` | 設定預約頻道（`/book` 與接單訊息都在這裡） |
| `/setup bulletin-channel` | 設定佈告欄頻道（設定後立即發出本週行程表） |
| `/setup add-role` / `remove-role` | 新增／移除預約者或接單者身分組，可設多個 |
| `/setup show` | 查看目前設定 |

尚未設定頻道或身分組時，功能一律拒絕（不會預設全開）。

機器人在預約頻道與佈告欄頻道需要的權限：檢視頻道、發送訊息、嵌入連結、閱讀訊息記錄。

## 部署

```bash
npm install
cp .env.example .env      # 填入新 bot 的 DISCORD_TOKEN、CLIENT_ID（GUILD_ID 可選）
npm run deploy-commands   # 註冊 /book 與 /setup
npm start                 # 正式環境用 pm2：pm2 start src/index.js --name buff-match-bot
npm test                  # 單元與流程測試
```

邀請連結需勾選 scope：`bot`、`applications.commands`。Intents 只用到 Guilds，不需要開任何 Privileged Intent。

資料存在專案根目錄的 `data.sqlite`（可用 `DB_PATH` 改位置），備份這個檔案即可。

## 結構

```
src/index.js              啟動、每分鐘掃描、台灣午夜重整佈告欄
src/commands/             /book、/setup
src/handlers/             日期選單／視窗送出（booking）、按鈕與視窗（orders）
src/lib/bulletin.js       佈告欄同步（原地編輯、不重複發布）
src/lib/scan.js           逾時與結束處理
src/lib/orderView.js      預約單訊息畫面與按鈕
src/db/                   schema 與資料存取（狀態轉換用單一 UPDATE，保證先點先贏）
```
