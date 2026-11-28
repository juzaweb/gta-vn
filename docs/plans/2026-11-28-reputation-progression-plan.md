# GTA-VN v13 — Danh vọng, Cấp độ & Thành tựu (Reputation Progression)

## Mục tiêu
Sau 12 phiên bản, GTA-VN đã có rất nhiều **hoạt động** (bắn súng, cướp tiệm, giao hàng, sự kiện thế giới mở, độ xe, băng đảng, nhà an toàn, trực thăng, cướp ngân hàng) nhưng **không có lý do dài hạn để chơi tiếp**: tiền chỉ dùng để mua đồ, và mọi thứ reset về 0 khi hết tiền.

Plan này thêm **tầng meta-progression** đúng chất GTA Online:
- **RP (Reputation Points) & Cấp độ 1–100**: mọi hoạt động có ý nghĩa đều cấp RP; lên cấp mở khoá nội dung và trao phần thưởng tiền.
- **Thành tựu (Achievements)**: 24 thành tựu theo mốc, hiển thị toast khi mở khoá, lưu vĩnh viễn trong SQLite.
- **Mục tiêu hàng ngày (Daily Objectives)**: 3 mục tiêu/ngày, reset theo ngày thực, thưởng RP + tiền — tạo thói quen quay lại mỗi ngày.
- **Bảng Cấp độ trên Scoreboard**: cấp + thanh RP của từng người, tạo cảm giác tiến bộ xã hội.

Nguyên tắc thiết kế: **không tạo lợi thế sức mạnh trực tiếp** (không tăng damage/HP theo cấp) để giữ cân bằng PvP. Cấp độ mở khoá **nội dung và tiện ích/thẩm mỹ** (skin, màu neon, mũ bảo hiểm, spawn xe, dung lượng túi đạn), không phải chỉ số chiến đấu.

## Trải nghiệm người chơi
1. **Kiếm RP**: hạ gục người chơi/NPC cảnh sát/dân thường, hoàn thành cướp tiệm, giao hàng, sự kiện thế giới mở, cướp ngân hàng, thoát truy nã, mua/nâng cấp xe, chiếm vùng. Mỗi hành động có bảng RP riêng (xem dưới).
2. **Lên cấp**: thanh RP đầy → lên cấp, toast lớn `LÊN CẤP 12`, và phần thưởng tiền theo cấp. RP dư được giữ lại (không mất).
3. **Mở khoá**: tại các mốc cấp, mở skin mới, màu neon mới, mũ/nón, và mốc `50` mở **phi vụ cấp cao** (bank heist yêu cầu cấp ≥ 10 để bắt đầu).
4. **Thành tựu**: mở khoá tự động khi đạt mốc (ví dụ `Hạ 50 người`, `Cướp 10 ngân hàng`, `Bay 1000m bằng trực thăng`), hiện toast + lưu DB + xem được trong panel `P`.
5. **Mục tiêu hàng ngày**: 3 mục tiêu ngẫu nhiên có seed theo ngày (ví dụ `Hạ 5 cảnh sát`, `Hoàn thành 2 phi vụ giao hàng`, `Lái 3km`), hiện trong panel `P` với thanh tiến độ, thưởng lớn khi đủ cả 3.

## Quyết định kiến trúc

### 1. Config tập trung (`shared/config.ts`)
```ts
export const PROGRESSION = {
  maxLevel: 100,
  /** RP needed to go from level n to n+1 grows linearly then flattens. */
  rpBase: 120,
  rpPerLevel: 45,
  /** Cash reward for reaching a level: base + level * perLevel. */
  levelCashBase: 150,
  levelCashPerLevel: 40,
  /** Daily objectives: how many per day and the completion bonus. */
  dailyCount: 3,
  dailyBonusRp: 900,
  dailyBonusCash: 1200,
  /** Rolling window that counts toward "per session" achievements. */
  sessionWindowSec: 3600,
} as const;

/** RP awarded per action. Every value is a small, tunable number. */
export const RP_REWARDS = {
  playerKill: 35,
  copKill: 25,
  civilianKill: 6,
  robbery: 120,
  delivery: 140,
  freemodeArmoredTruck: 180,
  freemodeRaceFinish: [160, 90, 45] as readonly number[],
  freemodeTurfTop: [200, 100] as readonly number[],
  bankHeistComplete: 900,
  bankHeistBag: 45,
  evadeWanted: 30,      // per star cleared
  tunePurchase: 20,
  safehousePurchase: 60,
  gangCreate: 80,
  heliDistancePerKm: 25,
  driveDistancePerKm: 8,
} as const;

export const UNLOCKS = {
  /** Level required before a feature is usable at all. */
  bankHeist: 10,
  helicopter: 4,
  grenade: 6,
  customs: 8,
} as const;

/** Cosmetic/skin unlocks by level, purely visual. */
export const LEVEL_SKIN_UNLOCKS: readonly number[] = [3, 7, 12, 20, 30, 45, 60, 80, 100];
```

### 2. Thành tựu (`shared/achievements.ts` mới)
Định nghĩa khai báo (declarative), mỗi thành tựu là một bộ đếm có ngưỡng:
```ts
export type AchievementMetric =
  | 'playerKills' | 'copKills' | 'civilianKills'
  | 'robberies' | 'deliveries' | 'heists'
  | 'eventsWon' | 'carsTuned' | 'safehousesOwned'
  | 'heliKm' | 'driveKm' | 'wantedEvaded'
  | 'grenadeKills' | 'parachuteLandings' | 'level';

export interface AchievementSpec {
  id: string;                 // stable id stored in SQLite
  label: string;              // Vietnamese display name
  metric: AchievementMetric;
  target: number;
  rp: number;                 // RP granted on unlock
  cash: number;               // cash granted on unlock
}

export const ACHIEVEMENTS: readonly AchievementSpec[] = [
  { id: 'kill_10',    label: 'Tay Súng Mới',        metric: 'playerKills', target: 10,  rp: 150, cash: 300 },
  { id: 'kill_50',    label: 'Sát Thủ Đường Phố',   metric: 'playerKills', target: 50,  rp: 400, cash: 800 },
  { id: 'kill_250',   label: 'Ác Mộng Los Santos',  metric: 'playerKills', target: 250, rp: 1200, cash: 2500 },
  { id: 'cop_25',     label: 'Kẻ Thù Của Luật',     metric: 'copKills',    target: 25,  rp: 300, cash: 600 },
  { id: 'cop_150',    label: 'Cuộc Chiến Cảnh Sát', metric: 'copKills',    target: 150, rp: 900, cash: 1800 },
  { id: 'civ_50',     label: 'Bạo Loạn',            metric: 'civilianKills', target: 50, rp: 200, cash: 400 },
  { id: 'rob_10',     label: 'Cướp Vặt',            metric: 'robberies',  target: 10,  rp: 250, cash: 500 },
  { id: 'rob_50',     label: 'Chuyên Gia Cướp Tiệm', metric: 'robberies', target: 50,  rp: 800, cash: 1600 },
  { id: 'del_10',     label: 'Người Giao Hàng',     metric: 'deliveries', target: 10,  rp: 250, cash: 500 },
  { id: 'del_50',     label: 'Ông Trùm Vận Chuyển', metric: 'deliveries', target: 50,  rp: 800, cash: 1600 },
  { id: 'heist_1',    label: 'Vụ Cướp Đầu Tiên',    metric: 'heists',     target: 1,   rp: 500, cash: 1000 },
  { id: 'heist_10',   label: 'Băng Cướp Ngân Hàng', metric: 'heists',     target: 10,  rp: 1500, cash: 3000 },
  { id: 'event_5',    label: 'Người Của Sự Kiện',   metric: 'eventsWon',  target: 5,   rp: 350, cash: 700 },
  { id: 'tune_5',     label: 'Thợ Độ Xe',           metric: 'carsTuned',  target: 5,   rp: 200, cash: 450 },
  { id: 'house_1',    label: 'Có Nhà Rồi',          metric: 'safehousesOwned', target: 1, rp: 300, cash: 0 },
  { id: 'heli_50',    label: 'Phi Công',            metric: 'heliKm',     target: 50,  rp: 400, cash: 800 },
  { id: 'drive_100',  label: 'Tài Xế Đường Dài',    metric: 'driveKm',    target: 100, rp: 250, cash: 500 },
  { id: 'evade_10',   label: 'Biến Mất Không Dấu',  metric: 'wantedEvaded', target: 10, rp: 300, cash: 600 },
  { id: 'nade_10',    label: 'Không Cần Ngắm',      metric: 'grenadeKills', target: 10, rp: 250, cash: 500 },
  { id: 'chute_15',   label: 'Hạ Cánh An Toàn',     metric: 'parachuteLandings', target: 15, rp: 250, cash: 500 },
  { id: 'lvl_10',     label: 'Cấp 10',              metric: 'level',      target: 10,  rp: 0,   cash: 1000 },
  { id: 'lvl_25',     label: 'Cấp 25',              metric: 'level',      target: 25,  rp: 0,   cash: 3000 },
  { id: 'lvl_50',     label: 'Cấp 50',              metric: 'level',      target: 50,  rp: 0,   cash: 8000 },
  { id: 'lvl_100',    label: 'Huyền Thoại GTA-VN',  metric: 'level',      target: 100, rp: 0,   cash: 25000 },
];
```
Hàm thuần, test được:
```ts
export function levelForRp(rp: number): number;         // 1..maxLevel
export function rpForLevel(level: number): number;      // total RP at the start of that level
export function rpProgress(rp: number): { level: number; into: number; span: number };
export function unlockedAchievements(counters: Metrics, level: number): AchievementSpec[];
```

### 3. Mục tiêu hàng ngày (`shared/objectives.ts` mới, thuần)
- Seed theo **ngày UTC** (`YYYY-MM-DD`) + token người chơi → mỗi người có bộ 3 mục tiêu riêng nhưng deterministic (server tự tính, không cần lưu DB ngoài tiến độ).
- Metric tái dùng `AchievementMetric`, cộng thêm vài metric "trong ngày": `dayPlayerKills`, `dayRobberies`, `dayDeliveries`, `dayDriveKm`, `dayCopKills`, `dayHeists`, `dayEventsWon`.
- Ngưỡng nhỏ: 3–8 đơn vị. Hoàn thành đủ 3 → `dailyBonusRp` + `dailyBonusCash`.

### 4. Lưu trữ (`server/persistence.ts`)
Bảng mới, tất cả `CREATE TABLE IF NOT EXISTS`, additive:
```sql
CREATE TABLE IF NOT EXISTS progression (
  token TEXT PRIMARY KEY,
  rp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  counters TEXT NOT NULL DEFAULT '{}',   -- JSON của AchievementMetric -> number
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS achievements (
  token TEXT NOT NULL,
  achievement_id TEXT NOT NULL,
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (token, achievement_id)
);
CREATE TABLE IF NOT EXISTS daily_objectives (
  token TEXT NOT NULL,
  day TEXT NOT NULL,                     -- YYYY-MM-DD
  progress TEXT NOT NULL DEFAULT '{}',   -- JSON metric -> number (chỉ trong ngày)
  claimed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (token, day)
);
```
- `StoredProfile` mở rộng thêm `rp: number` và `level: number` (đọc trong `load`, ghi trong `save`) để không phải query riêng mỗi lần autosave.
- `counters` lưu JSON: đơn giản, không cần migration khi thêm metric mới (metric thiếu = 0).

### 5. Protocol (`shared/protocol.ts`, bump `PROTOCOL_VERSION` 8 → 9)
- `SelfSnapshot` thêm `rp: number`, `level: number` (nhỏ, mỗi tick).
- Message mới chỉ gửi khi thay đổi, **không nhét vào snapshot**:
```ts
export interface ProgressionMessage {
  t: 'progression';
  rp: number;
  level: number;
  /** Achievements unlocked in this update, so the client can toast them. */
  unlocked: Array<{ id: string; label: string; rp: number; cash: number }>;
  daily: Array<{ id: string; label: string; target: number; progress: number }>;
  dailyClaimed: boolean;
}
```
- `ClientMessage` thêm `{ t: 'objectives' }` (mở panel, xin dữ liệu) — hoặc tái dùng `progression` gửi định kỳ 5 s. Chọn cách đơn giản: server **push `ProgressionMessage`** cho chính người chơi mỗi khi RP/thành tựu/mục tiêu đổi, và khi join.
- `RosterEntry` thêm `level?: number` để scoreboard hiện cấp.
- Validator `isValidProgressionMessage` để test.

### 6. Máy chủ (`server/progression.ts` mới)
```ts
export interface ProgressionRoomBridge {
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  awardMoney(player: ServerPlayer, amount: number): void;
  send(player: ServerPlayer, message: ServerMessage): void;
}

export class ProgressionManager {
  readonly state = new Map<number, PlayerProgression>();   // by player id
  attach(player: ServerPlayer): void;      // load from store, push snapshot
  detach(playerId: number): void;          // save + clear
  award(player: ServerPlayer, reason: RpReason, amount?: number): void;
  bump(player: ServerPlayer, metric: AchievementMetric, by?: number): void;
  tick(dt: number, now: number, room: ProgressionRoomBridge): void;  // daily rollover, distance accrual
  rowsFor(players: Map<number, ServerPlayer>): ...
}
```
- `award()` là **single entry point**: cộng RP, kiểm tra lên cấp (có thể lên nhiều cấp một lúc), phát tiền thưởng, chạy kiểm tra thành tựu, cập nhật mục tiêu ngày, push `ProgressionMessage`.
- Chống farm: RP cho `civilianKill` có cooldown/giới hạn (ví dụ tối đa 40 lần/giờ), `driveDistancePerKm` chỉ tính khi tốc độ > 3 m/s để chống đứng yên cày.
- **Tất cả tính toán ở server**; client chỉ hiển thị. Không có đường nào để client tự cộng RP.

### 7. Điểm nối vào hệ thống hiện có (`server/room.ts`)
| Sự kiện | Nối ở đâu | Metric/RP |
|---|---|---|
| Hạ người chơi | `killPlayer` | `playerKills`, `RP_REWARDS.playerKill` |
| Hạ cảnh sát | `damageFromCop` / kill cop path | `copKills`, `RP_REWARDS.copKill` |
| Hạ dân thường | `damageCivilian` kill | `civilianKills`, có cap/giờ |
| Cướp tiệm xong | `MissionManager` callback | `robberies`, `RP_REWARDS.robbery` |
| Giao hàng xong | `MissionManager` callback | `deliveries`, `RP_REWARDS.delivery` |
| Sự kiện thế giới mở | `FreemodeEventManager` payout | `eventsWon`, RP theo hạng |
| Cướp ngân hàng xong | `HeistManager` payout | `heists`, `RP_REWARDS.bankHeistComplete` |
| Thoát truy nã | nhánh `evadeTimer <= 0` trong `tick` | `wantedEvaded`, RP theo số sao |
| Độ xe | `handleTune` thành công | `carsTuned`, `RP_REWARDS.tunePurchase` |
| Mua nhà an toàn | `handleSafehouse` buy thành công | `safehousesOwned`, RP tương ứng |
| Tạo băng đảng | `handleGang` create | `RP_REWARDS.gangCreate` |
| Quãng đường | `tick` theo `player.move` / `car.car.speed` | `driveKm`, `heliKm` |
| Hạ bằng lựu đạn | `explodeGrenade` | `grenadeKills` |
| Tiếp đất bằng dù | `stepPlayer` result `parachuteDeployed` + land | `parachuteLandings` |

Các manager (`missions`, `events`, `heists`) hiện nhận một bridge interface. Mở rộng bridge của chúng thêm **một** method optional `awardRp?(playerId, reason)` để không phá vỡ kiến trúc; `GameRoom` implement bằng cách gọi `progression.award`.

### 8. Gate nội dung theo cấp (`UNLOCKS`)
- `bankHeist: 10`: `HeistManager` từ chối bắt đầu nếu `level < 10`, notify rõ lý do.
- `helicopter: 4`: `enterVehicle` từ chối lái `heli` dưới cấp 4 (xe vẫn đứng đó).
- `grenade: 6`: Ammu-Nation không bán `grenade` dưới cấp 6; `throwGrenade` từ chối nếu chưa mở.
- `customs: 8`: LS Customs từ chối mở menu dưới cấp 8.
- Gate kiểm tra **server-side**, client chỉ ẩn/hiện cho khớp.

### 9. Client
- `src/ui/progression.ts` mới: panel `P` gồm 3 tab — Cấp độ (thanh RP, mốc mở khoá kế tiếp), Thành tựu (danh sách, đã mở khoá/đang tiến độ), Mục tiêu ngày (3 mục tiêu + nút nhận thưởng khi đủ).
- `src/ui/hud.ts`: level badge cạnh tên, thanh RP mảnh dưới thanh máu, toast `LÊN CẤP`, toast thành tựu; scoreboard thêm cột `Cấp`.
- `src/styles.css`: style panel + badge.
- `src/game/audio.ts`: âm thanh lên cấp (hợp âm tăng) và âm thanh mở thành tựu (ting 2 nốt).
- `src/net/client.ts` + `src/main.ts`: handler `onProgression`.
- `src/game/game.ts`: giữ `progression` state, mở/đóng panel `P`, đẩy vào `HudState`.

## Task list
- [ ] **P1 — Shared progression math, achievements, objectives & protocol**
  - `shared/config.ts`: `PROGRESSION`, `RP_REWARDS`, `UNLOCKS`, `LEVEL_SKIN_UNLOCKS`, bump `PROTOCOL_VERSION` → 9.
  - `shared/achievements.ts` mới: `AchievementMetric`, `AchievementSpec`, `ACHIEVEMENTS`, `levelForRp`, `rpForLevel`, `rpProgress`, `unlockedAchievements`.
  - `shared/objectives.ts` mới: metric ngày, `dailyObjectivesFor(token, day)`, ngưỡng deterministic theo seed.
  - `shared/protocol.ts`: `SelfSnapshot.rp`/`level`, `ProgressionMessage`, `RosterEntry.level`, validator.
- [ ] **P2 — Persistence & ProgressonManager**
  - `server/persistence.ts`: 3 bảng mới + `loadProgression`, `saveProgression`, `unlockAchievement`, `listAchievements`, `loadDaily`, `saveDaily`; `StoredProfile.rp/level`.
  - `server/progression.ts` mới: `ProgressionManager` với `award`, `bump`, `tick`, chống farm, phát tiền thưởng, push message.
  - `server/room.ts`: khởi tạo manager, `attach`/`detach`, nối 14 điểm sự kiện trong bảng trên, gate `UNLOCKS`, `progression` trong `snapshotFor`, `level` trong roster.
  - Mở rộng bridge của `missions`/`events`/`heists` thêm `awardRp?`.
- [ ] **P3 — Client panel, HUD badge, level-up & achievement feedback**
  - `src/ui/progression.ts` + `src/styles.css`: panel 3 tab, thanh tiến độ, danh sách thành tựu, nút nhận thưởng ngày.
  - `src/ui/hud.ts`: badge cấp, thanh RP, toast lên cấp/thành tựu, cột cấp ở scoreboard.
  - `src/game/game.ts`, `src/net/client.ts`, `src/main.ts`, `src/game/input.ts`: phím `P`, wiring state, ẩn panel theo `anyPanelOpen()`.
  - `src/game/audio.ts`: âm thanh lên cấp + mở thành tựu.
- [ ] **P4 — Testing & verification**
  - `tests/progression.test.ts` mới: `levelForRp`/`rpProgress` biên (0 RP, đúng mốc, vượt max), lên nhiều cấp một lần, `unlockedAchievements` chỉ trả thành tựu mới, cap chống farm.
  - `tests/objectives.test.ts` mới: cùng ngày cùng token → cùng bộ mục tiêu; khác ngày → khác; đủ 3 → bonus đúng 1 lần.
  - `tests/protocol.test.ts`: validator `ProgressionMessage` hợp lệ/không hợp lệ.
  - `tests/server.test.ts`: hạ người chơi cộng RP + lên cấp phát tiền; thành tựu mở đúng 1 lần; gate cấp chặn heist/heli dưới ngưỡng.
  - `tests/persistence.test.ts` (hoặc trong server.test.ts): RP/counters/thành tựu sống qua restart store.
  - Chạy `npm run typecheck`, `npm test`, `npm run build`.

## Cân bằng kinh tế & tốc độ lên cấp
| Hoạt động | RP | Ghi chú |
|---|---|---|
| Hạ người chơi | 35 | Nguồn RP chính khi PvP |
| Hạ cảnh sát | 25 | Có cap 40 lần/giờ để chống farm |
| Hạ dân thường | 6 | Cap 40 lần/giờ |
| Cướp tiệm | 120 | ~90 s cooldown |
| Giao hàng | 140 | 60 s |
| Sự kiện thế giới mở | 90–200 | Theo hạng |
| Cướp ngân hàng | 900 + 45/túi | Yêu cầu cấp 10, cooldown 5 phút |
| Thoát truy nã | 30/sao | Thưởng cho việc sống sót |
| Mục tiêu ngày (đủ 3) | 900 + $1200 | Một lần/ngày |

Với `rpBase 120`, `rpPerLevel 45`: cấp 10 cần ~3,100 RP (khoảng 20–25 phi vụ), cấp 50 ~62,000 RP, cấp 100 ~250,000 RP — đủ dài cho một mùa nhưng không bất khả thi. RP dư luôn được giữ nên không bao giờ "mất" tiến độ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Farm RP bằng cách giết dân thường/cảnh sát vô hạn | Cap theo giờ trong `ProgressionManager` (đếm trong `counters` + mốc thời gian), RP dân thường rất thấp |
| Farm RP quãng đường bằng cách đứng yên hoặc lái vòng tròn | Chỉ tính khi `absSpeed > 3 m/s`, cộng dồn theo `dt` thực, cap km/giờ |
| Client tự báo đã hoàn thành mục tiêu | Mục tiêu tính 100% server-side từ metric server; client không gửi tiến độ |
| Lên nhiều cấp cùng lúc (heist 900 RP) | Vòng `while` trong `award`, phát tiền từng cấp, một toast tổng hợp |
| Hai tab cùng token cộng RP trùng | `ProfileStore` đã chống trùng token (`findByToken` kick session cũ); counters đọc/ghi qua một manager duy nhất |
| Mất RP khi server restart giữa phiên | `save` đã autosave 30 s; thêm save ngay khi lên cấp và khi mở thành tựu |
| Mục tiêu ngày đổi giữa phiên khi qua nửa đêm UTC | `tick` phát hiện đổi ngày → rollover: chốt tiến độ cũ, sinh bộ mới, push message |
| Cấp độ làm mất cân bằng PvP | Không có bất kỳ bonus damage/HP/speed nào theo cấp; chỉ mở khoá nội dung/thẩm mỹ |
| Người chơi mới thấy bị bỏ xa | Cấp 1–5 lên rất nhanh (RP thấp), trao tiền thưởng sớm để tạo đà |
| Thành tựu mở lại sau restart | Bảng `achievements` có PRIMARY KEY (token, achievement_id); `INSERT OR IGNORE` |
| Panel `P` xung đột phím với panel khác | Dùng chung `anyPanelOpen()` để chặn mở chồng |

## Definition of Done
- [ ] RP được cộng từ cả 14 điểm sự kiện; lên cấp đúng công thức, phát tiền thưởng đúng.
- [ ] 24 thành tựu mở đúng một lần, lưu qua restart, có toast và xem lại được trong panel.
- [ ] 3 mục tiêu ngày deterministic theo ngày + token, rollover đúng nửa đêm, bonus đúng một lần.
- [ ] Gate cấp hoạt động server-side cho bank heist, trực thăng, lựu đạn, LS Customs.
- [ ] HUD có badge cấp + thanh RP; scoreboard có cột cấp; panel `P` đầy đủ 3 tab.
- [ ] Không có bonus sức mạnh nào theo cấp (giữ cân bằng PvP).
- [ ] Toàn bộ test mới + cũ pass; `typecheck`, `build` thành công.
