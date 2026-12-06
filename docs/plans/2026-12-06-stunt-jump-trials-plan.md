# GTA-VN v19 — Thử thách Nhảy xe (Stunt Jump Trials)

## Mục tiêu
Thế giới đã có dốc, cầu vượt hẻm núi, hầm và sườn núi (`shared/city/structures.ts`, plan `asteroid-world-2880`), vật lý xe đã tính `airborne`, `vy`, `pitch`, `roll` và thực sự phóng xe qua đỉnh dốc (`shared/sim/vehicle.ts:270-306`, `LAUNCH_MIN_VY` ở `:113`), nitro/tuning cho phép tăng tốc trước khi nhảy (`shared/config.ts:446-496`). Thế nhưng **thời gian trên không hiện chỉ là rủi ro**: xe rơi xuống thì cộng hư hại, đáp xuống an toàn thì... không có chuyện gì xảy ra. Kỹ năng lái xe không được ghi nhận, không RP, không tiền, không phản hồi — khác với GTA (Stunt Jumps / stunt score trong GTA Online, nơi mỗi cú nhảy được chấm điểm và thưởng).

Plan này thêm **một hệ thống duy nhất: chấm điểm cú nhảy xe do server quyết định**, không cần POI hay tài sản mới:
- **Phát hiện cất cánh → bay → hạ cánh sạch** ngay trong vòng lặp Input hiện có (`server/room.ts:1056-1087`), dùng trạng thái xe authoritative trước/sau `stepVehicle` — client không tự tính điểm.
- **Điểm = thời gian bay + quãng đường + độ cao + số vòng xoay**, nhân với combo khi nhảy liên tiếp; tiền/RP chỉ trả cho cú đáp sạch (không va chạm, tốc độ còn cao, mất HP ít).
- **Chống farm**: tốc độ cất cánh tối thiểu, thời gian bay/quãng đường tối thiểu, cooldown, trần số lần thưởng mỗi giờ, reset khi thoát xe/chết/đổi xe; combo chỉ giữ trong cửa sổ ngắn.
- **Phản hồi đầy đủ**: HUD hiện đồng hồ bay/điểm dự kiến/combo, toast tiền + RP, event `stunt_landed` broadcast cho cú xuất sắc, 3 cue âm thanh mới, 2 thành tựu mới.
- **Không thêm POI, NPC, vũ khí, loại xe, phím bấm hay màn hình mới**: tái dùng dốc/cầu có sẵn, `InputMessage`, `progression`, `awardRp`, HUD, audio và minimap hiện có.

## Phạm vi
- **Trong phạm vi**: 1 config block, 1 type snapshot optional + 1 event, 1 metric + 2 thành tựu, 1 `RpReason`, một `StuntTrialsManager` server-authoritative, hook vào `handleInput`/`tick`/`snapshotFor`, HUD + audio, unit + integration test.
- **Ngoài phạm vi**: không sửa `generatePois` / `city.version` (mỗi thay đổi ở đó xóa nhà an toàn đã mua — `server/room.ts:493`), không thêm POI "điểm nhảy" hay bảng xếp hạng bản đồ, không thêm loại xe (đặc biệt không xe buýt/thuyền/tàu), không chấm điểm trực thăng (đi qua `flyHelicopter`, `server/room.ts:1128`), không thêm `ClientMessage` hay phím mới (`E`/`F`/`N` giữ nguyên), không đổi luật truy nã/cảnh sát/heist/bounty/casino/chop shop/jail, không đổi schema SQLite (best score chỉ là bộ nhớ server; điểm tích lũy đi qua counter `progression` có sẵn), không bump `PROTOCOL_VERSION` (hai plan `busted-jail` và `chop-shop` đang mở).
- **Không trùng plan hiện có**: `asteroid-world-2880` tạo dốc/cầu/hầm (ở đây chỉ tái dùng làm bàn đạp, không sinh geometry mới); `vehicle-tuning-nitro` tăng tốc/đèn gầm (ở đây chỉ là nguồn tốc độ cất cánh); `living-city-vehicle-damage` định nghĩa hư hại/vỡ xe (ở đây dùng `hpBefore - hpAfter` để đánh giá cú đáp); `reputation-progression` định nghĩa RP/thành tựu (ở đây chỉ thêm reason + metric); `busted-jail` và `chop-shop-hotwire` là hai luồng bị bắt/bán xe — stunt là luồng **thưởng cho kỹ năng lái** đầu tiên, đứng ngoài cả hai.

## Trải nghiệm người chơi (một lần nhảy)
1. **Tiếp cận**: người chơi tìm một đoạn dốc/cầu/cạnh hẻm núi có sẵn, tăng tốc (bấm `Shift` dùng Nitro nếu có). HUD không hiện prompt POI; chỉ có vạch "Tốc độ tốt để nhảy" khi `|speed| ≥ minTakeoffSpeed` và xe đang bám mặt đường.
2. **Cất cánh**: `stepVehicle` chuyển `airborne = false → true` (`shared/sim/vehicle.ts:280-292`). Server ghi lại vị trí/độ cao/tốc độ/yaw lúc rời mặt đường, phát `audio.stuntLaunch()`, HUD bắt đầu đếm `0.0s · 0m · +0`.
3. **Trên không**: mỗi input tick cộng dồn thời gian bay, quãng đường ngang, đỉnh cao và tổng góc xoay thân xe. HUD hiện điểm dự kiến tăng dần và badge `COMBO ×2` nếu còn trong cửa sổ nối cú trước.
4. **Đáp sạch**: `airborne = true → false`, không va chạm, `|speed| ≥ minLandingSpeed`, mất HP ≤ `maxHpLoss`, vẫn cùng xe/cùng ghế lái → điểm chốt, cộng tiền + RP + điểm tích lũy, toast `Nhảy đẹp · 420 điểm · +$168 · +42 RP`, `audio.stuntLand()`. Điểm ≥ `broadcastMinScore` hoặc kỷ lục cá nhân → broadcast `[Stunt] <tên> nhảy 620 điểm (combo ×3)!`.
5. **Hỏng**: bay quá ngắn/quãng đường quá ít, đáp quá chậm, mất HP quá nhiều, va tường hoặc xe nổ → `audio.stuntFail()`, toast "Nhảy hỏng", combo về 1; **không** trừ tiền, không trừ máu thêm (đã có sẵn cơ chế va chạm/xe nổ lo việc đó), không cộng điểm.
6. **Combo**: nhảy tiếp trong `comboWindowSec` → `×2, ×3, ×4` (trần). Rời xe, đổi xe, chết, disconnect, bị bắt (plan jail) hoặc bán xe (plan chop shop) → reset attempt + combo.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const STUNT_TRIALS = {
    minTakeoffSpeed: 10,
    minAirtimeSec: 0.6,
    minDistance: 12,
    minLandingSpeed: 6,
    maxHpLoss: 15,
    maxScore: 900,
    airtimePerSec: 40,
    distancePerM: 6,
    heightPerM: 5,
    spinBonus: 120,
    comboWindowSec: 20,
    maxCombo: 4,
    cooldownSec: 3,
    cashPerScore: 0.4,
    maxCash: 250,
    maxRp: 60,
    rewardedPerHour: 15,
    broadcastMinScore: 500,
  } as const;
  ```
  Thêm `stuntJump: 40` vào `RP_REWARDS` (`shared/config.ts:798`) làm base; `room.awardRp` vẫn nhận `amount` override theo điểm thực tế. Không đổi `PROTOCOL_VERSION`.
- **Trạng thái nằm trong manager, không trên `ServerPlayer`**: `StuntTrialsManager` (`server/stuntTrials.ts` mới) giữ `Map<playerId, StuntAttempt>`, `Map<playerId, StuntRewardBucket>`, `Map<playerId, number>` (best), `Map<playerId, number>` (combo Until). Room chỉ gọi `sample/reset/snapshot/tick`, nên không thêm field nào vào `ServerPlayer` (`server/room.ts:123-173`) và không lưu attempt vào SQLite. Dọn state trong `removePlayer` (`server/room.ts:402`).
  ```ts
  export interface StuntStep {
    playerId: number;
    vehicleId: number;
    before: Pick<CarState, 'x' | 'z' | 'y' | 'yaw' | 'speed' | 'airborne'>;
    after: Pick<CarState, 'x' | 'z' | 'y' | 'yaw' | 'speed' | 'airborne'>;
    dt: number;
    throttle: number;
    collided: boolean;
    hpBefore: number;
    hpAfter: number;
    now: number;
  }

  export class StuntTrialsManager {
    sample(player: ServerPlayer, step: StuntStep, bridge: StuntRoomBridge): void;
    reset(playerId: number): void;
    snapshot(playerId: number, now: number): StuntState | null;
    tick(now: number, bridge: StuntRoomBridge): void;
  }
  ```
  `sample` là nơi duy nhất đọc input/chuyển trạng thái và gọi bridge để cộng tiền/RP/đẩy event; manager không đọc socket hay render.
- **Hook điểm duy nhất (`server/room.ts:1067-1074`)**: chụp `before = {x,z,y,yaw,speed,airborne}` và `hpBefore` **trước** `stepVehicle(...)`, gọi `stunts.sample(player, {...after: car.car, dt: msg.dt, collided, hpAfter: car.hp, ...}, this)` **ngay sau** xử lý `collided`/damage. Đây là authoritative input đã qua budget check (`:1038-1046`), nên client không thể tự nhảy giả. Không hook vào `tickVehicles` (`:2260`) vì xe không có người lái thì không ai được điểm.
- **Bridge (`StuntRoomBridge`)**: `awardMoney(player, amount)`, `awardRp(playerId, 'stuntJump', 'stuntsLanded', amount)`, `bump(player, 'stuntPoints', points)`, `notify`, `broadcastEventMsg`, `push(event: GameEvent)`, `players: Map<number, ServerPlayer>`. Dùng lại nguyên hàm `awardRp` (`server/room.ts:2947-2970`) và `awardMoney` (`:1570`), mở rộng union `metric` để nhận `'stuntsLanded'`.
- **RP & thành tựu**: thêm `'stuntJump'` vào `RpReason` (`server/progression.ts:24-37`) và `BASE_REWARDS` (`:71-85`); thêm metric `'stuntsLanded'` và `'stuntPoints'` vào `AchievementMetric`/`TRACKED_METRICS` (`shared/achievements.ts:3-18,64-79`) với 2 spec mới: `stunt_10` (10 cú sạch, 250 RP/$500) và `stunt_1000` (1000 điểm tích lũy, 400 RP/$800). Cập nhật test đếm thành tựu (xem phần Test).
- **Không có ClientMessage mới**: cú nhảy là hệ quả của `InputMessage`/`stepVehicle`; `E`, `F`, `N`, chat giữ nguyên. `GameEvent` mới nằm trong mảng `ev` có sẵn.

## Protocol
- Thêm vào `SelfSnapshot` (`shared/protocol.ts:287-346`, optional để client cũ đọc `?? null`):
  ```ts
  export interface StuntState {
    /** Thời gian bay hiện tại, `0` khi xe đã đáp. */
    airSec: number;
    /** Quãng đường ngang tính từ lúc cất cánh, mét. */
    distance: number;
    /** Điểm sẽ nhận nếu đáp sạch ngay lúc này. */
    projected: number;
    /** Hệ số combo hiện tại, `1` khi không nối cú. */
    combo: number;
    /** Số giây còn lại trước khi combo hết hạn. */
    comboLeft: number;
    /** Điểm cao nhất trong phiên server này. */
    best: number;
  }
  stunt?: StuntState | null;
  ```
  Chỉ gửi cho người đang lái (`player.vehicleId !== null && seat === 0`) và chỉ khi đang bay hoặc combo còn hoạt động, nên không tăng payload của 63 người còn lại.
- Thêm biến thể `GameEvent` (`shared/protocol.ts:431-453`):
  ```ts
  | { k: 'stunt_landed'; id: number; v: number; score: number; cash: number; rp: number; combo: number; best: boolean }
  ```
- Thêm `isValidStuntState` dùng chung `isNum`/`clampInt`; validator kiểm tra `airSec`, `distance`, `projected`, `best` ≥ 0 và finite, `combo` nguyên `1..STUNT_TRIALS.maxCombo`, `comboLeft ≥ 0`. Theo pattern `isValidTaxiStateMessage` (`shared/protocol.ts:855-871`) và test tương ứng trong `tests/protocol.test.ts`.
- **Không đổi** `ClientMessage`, `ServerMessage`, `WelcomeMessage`, `PlayerRow`, `VehicleRow`, `GameEvent` cũ hay `PROTOCOL_VERSION`; event mới rơi qua `default` của `applyEvents` trên client cũ.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `STUNT_TRIALS`; `RP_REWARDS.stuntJump = 40`. |
| `shared/protocol.ts` | `StuntState`, `SelfSnapshot.stunt?`, event `stunt_landed`, `isValidStuntState`. |
| `shared/achievements.ts` | 2 metric mới + 2 achievement (`stunt_10`, `stunt_1000`) + `TRACKED_METRICS`. |
| `server/stuntTrials.ts` (mới) | `StuntTrialsManager`: `sample`, `reset`, `snapshot`, `tick`, `scoreOf`, anti-farm, combo. |
| `server/progression.ts` | `'stuntJump'` trong `RpReason` và `BASE_REWARDS`. |
| `server/room.ts` | Khởi tạo manager; chụp before/after trong `handleInput` (`:1067-1074`); reset trong `enterVehicle`/`exitVehicle` (`:1651-1766`), `killPlayer` (`:1624`), `teleportPlayer` (`:2915`), `removePlayer` (`:402`); hook `tick` (`:2218-2229`); đưa `stunt` vào `snapshotFor` (`:2763-2816`); mở rộng union `metric` của `awardRp` (`:2947`). |
| `server/gameServer.ts` | Không đổi (case `input` và snapshot/event đã có sẵn); chỉ kiểm tra integration event `stunt_landed` được gửi như các event khác. |
| `src/game/game.ts` | Đọc `self.stunt` đưa vào `HudState` (`:1458-1520`); xử lý event `stunt_landed` (toast + audio); giữ nguyên prompt POI (`:1394-1456`). |
| `src/ui/hud.ts`, `src/styles.css` | Panel "AIRTIME · DIST · DỰ KIẾN" khi đang bay, badge combo, popup điểm/toast; không thêm nút bấm. |
| `src/game/audio.ts` | 3 cue: `stuntLaunch()`, `stuntLand()`, `stuntFail()` theo pattern `checkpoint()`/`cash()` (`:489-478`). |
| `tests/stuntTrials.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/progression.test.ts`, `tests/city.test.ts` | Test manager/validator/integration/đếm achievement/khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **State machine trên authoritative input** (`StuntTrialsManager.sample`):
   - **Cất cánh**: `!before.airborne && after.airborne`, `before.speed ≥ minTakeoffSpeed`, `throttle > 0`, `!collided`, `!wrecked`, `vehicleId` trùng `player.vehicleId` và `seat === 0` → tạo attempt `{startX, startZ, startY, startAt, takeoffYaw, peakY: after.y, airSec: 0, path: 0, yawAccum: 0, vehicleId}`; nếu đã có attempt cũ thì hủy attempt cũ (tránh cộng đôi khi xe nảy nhiều lần).
   - **Đang bay**: `attempt && after.airborne` → `airSec += min(dt, 0.05)` (khớp `MAX_STEP_DT`, `shared/sim/vehicle.ts:107`), `path += hypot(after.x - before.x, after.z - before.z)`, `peakY = max(peakY, after.y)`, `yawAccum += wrapAngle(after.yaw - before.yaw)` (`shared/math.ts`). Có `collided` → đánh dấu `attempt.rough = true`.
   - **Hạ cánh**: `attempt && before.airborne && !after.airborne` → tính điểm rồi xóa attempt. Mọi trường hợp khác (thoát xe, chết, đổi xe, xe vỡ, timeout 8 s) → `reset(playerId)`.
2. **Công thức điểm** (`scoreOf`, làm tròn từng bước):
   ```
   base  = airSec * 40 + min(path, 250) * 6 + max(0, peakY - startY) * 5
   spins = floor(abs(yawAccum) / (2 * PI)) * 120
   raw   = min(900, round(base + spins))
   combo = 1 + 0.25 * (chain - 1)        // chain ∈ [1..4]
   score = round(raw * combo)
   ```
   Ví dụ: bay 1.4 s, đi 48 m, cao hơn 9 m, xoay 360°, combo ×2 → `(56 + 288 + 45 + 120) × 1.25 ≈ 636` điểm.
3. **Điều kiện thành công**: `airSec ≥ 0.6`, `path ≥ 12`, `|after.speed| ≥ 6`, `hpBefore - hpAfter ≤ 15`, `!rough`, `!wrecked`, cùng `vehicleId`. Thiếu điều kiện nào → `failed` với lý do `short | rough | slow | damaged`; chỉ notify khi `airSec > 0.3` để không spam. Không trừ tiền/máu thêm.
4. **Thưởng & chống farm**:
   - `cash = min(250, round(score * 0.4))`, `rp = min(60, round(score / 10))`, gọi `awardMoney` → `awardRp('stuntJump', 'stuntsLanded')` → `bump('stuntPoints', score)` → `flushPlayer`, đẩy `{k:'stunt_landed'}`.
   - Cooldown `3 s`/người tính từ lúc đáp; bucket `rewardedPerHour = 15` theo cửa sổ 3600 s (dùng `PROGRESSION.sessionWindowSec`). Khi hết hạn mức: vẫn hiện điểm và toast "Đã đạt giới hạn thưởng giờ này", nhưng **không** cộng tiền/RP/điểm tích lũy — chặn farm bằng cách nhảy đi nhảy lại tại một dốc.
   - Combo: nếu `now ≤ comboUntil` thì `chain = min(4, chain + 1)`, ngược lại `chain = 1`; `comboUntil = now + 20 s`. Fail/reset/exit/death → `chain = 1`.
   - Best score lưu trong `Map` của manager (theo `playerId`), reset khi manager khởi tạo lại; token/DB không đổi.
5. **Phản hồi client**: `self.stunt` → panel HUD; event `stunt_landed` → toast `Nhảy đẹp · <score> điểm · +$<cash> · +<rp> RP` (kèm "KỶ LỤC" nếu `best`), `audio.stuntLand()`; fail → `audio.stuntFail()` + toast ngắn. Client **không** tự tính điểm, tiền hay combo.
6. **Tương tác hệ thống khác**: Nitro (`shared/sim/vehicle.ts:99-104`) chỉ làm tăng tốc cất cánh, không nhân điểm riêng; xe hư nổ (`server/room.ts:2448-2568`) đặt `rough`/reset attempt; xe bọc thép của sự kiện và xe cảnh sát bị người chơi chiếm vẫn được chấm (chúng đi chung `stepVehicle`), nhưng không đổi luật sự kiện/truy nã; complex busted/jail và chop-shop (đang mở) gọi `stunts.reset` khi tịch thu/xem xe; cùng dốc có thể có nhiều người nhảy — mỗi `playerId` một attempt, không chặn nhau.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, protocol, achievements**:
  - `shared/config.ts`: `STUNT_TRIALS`, `RP_REWARDS.stuntJump`.
  - `shared/protocol.ts`: `StuntState`, `SelfSnapshot.stunt?`, event `stunt_landed`, `isValidStuntState`.
  - `shared/achievements.ts`: metric + 2 achievement + `TRACKED_METRICS`; cập nhật `tests/progression.test.ts`.
- [ ] **P2 — Server manager & room integration**:
  - Tạo `server/stuntTrials.ts`: state machine, `scoreOf`, combo, anti-farm, bridge calls.
  - `server/progression.ts`: reason `stuntJump`.
  - `server/room.ts`: hook sample/reset/tick/snapshot, mở rộng `awardRp`.
- [ ] **P3 — Client HUD & audio**:
  - `src/game/game.ts`: đưa `self.stunt` vào HUD, xử lý `stunt_landed`.
  - `src/ui/hud.ts` + `src/styles.css`: panel bay/combo/toast.
  - `src/game/audio.ts`: 3 cue mới.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/stuntTrials.test.ts` (mới, clock giả + room stub): cất cánh ở `speed = 12` có throttle → tạo attempt; `speed = 8` hoặc throttle = 0 → không tạo; bay 1.4 s/48 m/+9 m/360°/combo ×2 → 636 điểm (sai số làm tròn ±1); đáp `speed = 6` và mất 15 HP → thành công, `speed = 5` hoặc mất 16 HP → `slow`/`damaged`; `collided` → `rough`; bay 0.4 s → `short`; trần 900 điểm/combo ×4; cooldown 3 s chặn cú thứ 2; bucket 15 lần/giờ vẫn hiện điểm nhưng không cộng tiền; combo hết hạn sau 20 s; reset khi thoát/chết/đổi xe/disconnect; best score cập nhật đúng kỷ lục.
- `tests/protocol.test.ts`: `isValidStuntState` chấp nhận `combo = 1` và `airSec = 0`, từ chối NaN/âm/`combo = 5`/field thiếu; `parseClientMessage` vẫn chấp nhận `input` không có field mới.
- `tests/server.test.ts`: 2 client, đưa xe lên dốc/đỉnh bằng API room hiện có, giả lập input tăng tốc → rời mặt đường → đáp sạch, kiểm tra `self.stunt` trong lúc bay, `money`/`rp` tăng đúng, nhận `stunt_landed`, counter `stuntPoints` tăng; spam input nhảy thứ 2 trong 3 s → không cộng tiền thêm.
- `tests/progression.test.ts`: cập nhật kỳ vọng 26 achievement/id unique; `unlockedAchievements({ stuntPoints: 1000 }, 1)` trả đúng `stunt_10` và `stunt_1000`.
- `tests/city.test.ts`: `generateCity` vẫn trả cùng `city.version` so với fixture hiện tại (không sửa generator, không thêm POI).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Điểm cú nhảy tiêu biểu | ~180 (bay 1 s, 25 m) / ~640 (bay 1.4 s, 48 m, 360°, ×2) / trần 900 ×4 = 3600 (hiếm) |
| Tiền | `$0.4/điểm`, trần `$250`/cú; ~$72–$250 |
| RP | `điểm / 10`, trần `60`/cú; ~18–60 |
| Giới hạn | cooldown `3 s`, trần 15 cú có thưởng/giờ → tối đa ~$3750/h nếu nhảy liên tục (thấp hơn giao hàng `$250`/60 s và cần tìm dốc + đáp sạch) |
| Chi phí | `$0` — nhưng phải có xe, tốc độ ≥ 10 m/s, đáp không vỡ xe; hư xe thì mất tiền sửa tại Pay 'n' Spray (`$100`) |
| RP so sánh | cướp tiệm 120, giao hàng 140, chop shop 60, stunt ~18–60 → thưởng cho kỹ năng, không thay thế phi vụ |

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Client giả lập cú nhảy bằng input | Chỉ chấm từ `stepVehicle` trên server (`room.ts:1068`), dùng before/after authoritative + budget check; client không gửi điểm. |
| Farm tại một dốc | Tốc độ cất cánh ≥ 10, bay ≥ 0.6 s, đi ≥ 12 m, cooldown 3 s, trần 15 cú có thưởng/giờ; vượt trần vẫn hiện điểm nhưng không cộng. |
| Xe nảy lên xuống nhiều lần trong một cú | Mỗi lần cất cánh mới hủy attempt cũ; chỉ một attempt/`playerId` tồn tại. |
| Va tường/dính cầu nhưng vẫn đáp | `collided` từ `stepVehicle` (`:1068-1078`) đánh dấu `rough` → fail; mất HP > 15 cũng fail. |
| Đổi xe/thoát xe/chết/disconnect giữa lúc bay | `reset` ở `enterVehicle`/`exitVehicle`/`killPlayer`/`teleportPlayer`/`removePlayer`; attempt không sống sót qua reconnect (không lưu DB). |
| Trùng luồng jail/chop-shop đang mở | Không bump protocol, event nằm trong `ev`, field snapshot optional; jail/chop chủ động gọi `reset` khi tịch thu/bán xe. |
| Xe không người lái tự bay/nhảy | Manager chỉ `sample` trong nhánh driver của `handleInput`; `tickVehicles` không gọi chấm điểm. |
| Trực thăng nhảy dù bị nhầm thành stunt | `flyHelicopter` trả sớm trước nhánh `stepVehicle` (`room.ts:1059-1062`); parachute đi qua `stepPlayer` (`:1099-1124`). |
| Payload snapshot tăng | `self.stunt` chỉ gửi khi đang bay/combo còn hoạt động và chỉ cho người lái; 63 người còn lại không nhận field. |
| Client cũ không hiểu field/event mới | `stunt?` optional, event rơi qua `default` của `applyEvents`; không đổi `PROTOCOL_VERSION`. |
| Sửa POI làm đổi `city.version`, mất nhà an toàn | Không tạo POI, không đụng `generatePois`; test khóa `city.version`. |

## Definition of Done
- [ ] Cất cánh từ dốc/cầu có sẵn khi đủ tốc độ → HUD đếm thời gian/quãng đường/điểm dự kiến; client không tự tính điểm.
- [ ] Đáp sạch → tiền/RP/counter cộng đúng, event `stunt_landed`, toast + audio; đáp hỏng → không thưởng, combo reset.
- [ ] Combo ×2–×4 đúng cửa sổ 20 s; cooldown 3 s và trần 15 cú/giờ chặn farm.
- [ ] Reset đúng khi thoát xe/đổi xe/chết/teleport/disconnect; trực thăng/nhảy dù/xe không người lái không được chấm.
- [ ] Không thêm POI, không đổi `city.version`, không mất nhà an toàn đã mua, không bump protocol.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
