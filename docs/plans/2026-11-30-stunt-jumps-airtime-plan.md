# GTA-VN v19 — Stunt Jumps & Thưởng Airtime (Nhảy dốc, Hạ cánh & Kỷ lục)

## Mục tiêu
Thế giới 2880 m hiện đã có dốc, cầu vượt, mái nhà và cơ chế xe **rời mặt đất thật sự** (`CarState.airborne` / `vy` trong `shared/sim/vehicle.ts:16-32`, launch ở `:280-292`, landing ở `:294-306`), nhưng những cú nhảy đó trôi đi vô giá trị: không HUD, không tiền, không RP, không kỷ lục. Trong GTA, stunt jump là một trong những hoạt động tự do đặc trưng nhất: tìm dốc, vào ga đúng tốc độ, bay cao, hạ cánh gọn và được thưởng.

Plan này thêm **một hệ thống duy nhất: Stunt Jumps server-authoritative**. Mọi pha nhảy đạt ngưỡng (thời gian trên không, quãng đường, độ cao, hạ cánh an toàn) được server tự nhận diện từ mô phỏng xe có sẵn, trả tiền + RP, lưu kỷ lục cá nhân trong phiên, bật toast/âm thanh và thanh `AIRTIME` trên HUD. Không thêm POI, không sinh dốc mới, không sửa vật lý xe, không tin client.

## Phạm vi
- **Trong phạm vi**: config `STUNTS`; `StuntManager` mới; 1 field optional trên `SelfSnapshot`; 1 biến thể `GameEvent`; 1 `RpReason` + metric `'stuntJumps'` + 2 achievement; HUD/âm thanh; unit + integration test.
- **Ngoài phạm vi**: không đổi `stepVehicle`, `shared/terrain.ts`, `shared/city/*` hay `city.version` (mọi thay đổi ở đó xóa nhà an toàn đã mua — `server/room.ts:493`); không thêm POI/NPC/xe/vũ khí; không đổi luật rơi/trượt xe hay fall damage của người đi bộ; không thêm chat command hay `ClientMessage` mới (không cần input mới); không lưu kỷ lục vào SQLite; không đụng plan `busted-jail`, `chop-shop-hotwire`, `freemode-events`, `vehicle-tuning-nitro` hay `helicopter-parachute`.
- **Không trùng plan hiện có**: `freemode-events` là đua checkpoint/turf có lịch và bảng xếp hạng, ở đây là kỹ năng lái tự do không cần đăng ký; `vehicle-tuning-nitro` chỉ đổi thông số xe, ở đây thưởng cách dùng thông số đó; `helicopter-parachute` thưởng hạ cánh bằng dù trên không, ở đây chỉ xe có bánh; `progression` chỉ là nơi cắm RP/achievement; `living-city-vehicle-damage` định nghĩa hư hại xe, ở đây không đổi luật hư hại.

## Trải nghiệm người chơi (luồng 1 cú nhảy)
1. Người chơi lao lên một dốc/crest có sẵn bằng xe thường hoặc xe đã độ Nitro. Khi bánh rời mặt đất với vận tốc lên dương (`vy >= minLaunchVy`), server bắt đầu một lần thử và HUD hiện `AIRTIME 0.0s · 0m` kèm thanh nhỏ màu vàng cam.
2. Trong lúc bay, HUD cập nhật thời gian, quãng đường và độ cao tối đa so với điểm rời dốc. Nếu cú nhảy không đạt ngưỡng (bay quá thấp/ngắn), HUD vẫn hiện số nhưng không đổi màu thành "HỢP LỆ".
3. Hạ cánh xuống mặt đất/cầu mà xe không nổ, còn tốc độ → server tính tiền/RP, đẩy event `stunt_landed`: toast `STUNT JUMP! +$89 · +20 RP · 1.2s · 31m`, cue tiếng gió + tiếng tiền, kỷ lục cá nhân trong phiên được cập nhật. Nếu đây là cú xa nhất của người chơi trong phiên, toast kèm `KỶ LỤC MỚI`.
4. Cú nhảy không đạt (dưới 0.55 s / 18 m / 2.5 m cao, rơi từ vách đá xuống thấp hơn 1.5 m so với điểm phóng, xe nổ, đổi xe/ghế giữa chừng) → không trả tiền, không toast lỗi, HUD ẩn sau `hudDecaySec`. Không bao giờ trừ tiền/phạt.
5. Sau một cú được thưởng, người chơi có `cooldownSec = 25` trước khi cú tiếp theo được tính tiền; HUD hiển thị đồng hồ nhỏ `STUNT 18s` trong thời gian chờ.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const STUNTS = {
    minLaunchVy: 0.5,        // phải bật lên từ dốc, không phải rơi khỏi mép
    minAirSec: 0.55,
    minDistance: 18,
    minPeak: 2.5,
    maxDrop: 1.5,            // hạ cánh không thấp hơn launch.y - maxDrop
    landingMinSpeed: 4,      // hạ cánh vẫn còn điều khiển được xe
    cooldownSec: 25,
    payoutBase: 30,
    payoutPerMeter: 1.2,
    payoutPerAirSec: 40,
    payoutPerPeakM: 6,
    maxPayout: 140,
    hudAfterSec: 0.25,
    hudDecaySec: 1.2,
  } as const;
  ```
  Thêm `stuntLanding: 20` vào `RP_REWARDS`. **Không bump `PROTOCOL_VERSION`**: field và event mới đều optional/additive, client cũ rơi qua nhánh `default` của `applyEvents`.
- **Không thêm state vào `ServerPlayer`**: toàn bộ trạng thái một cú nhảy nằm trong `Map<playerId, StuntAttempt>` của manager, kèm `cooldownUntil` và `best` cũng nằm trong manager. Lý do: dữ liệu này chỉ có nghĩa trong vài giây, không cần lưu SQLite và không làm phình `ServerPlayer`/`PlayerRow`.
- **Manager server-authoritative (`server/stunts.ts` mới)**: quan sát **trước và sau** lệnh `stepVehicle` trong `server/room.ts:1067-1074`, nơi server đã mô phỏng xe thật bằng `msg.dt` đã qua budget gate (`:1038-1046`).
  ```ts
  export interface StuntHudState {
    air: number;
    distance: number;
    peak: number;
    valid: boolean;
  }

  export interface StuntResult {
    payout: number;
    rp: number;
    air: number;
    distance: number;
    peak: number;
    best: boolean;
  }

  export interface StuntSnapshotBefore {
    x: number; y: number; z: number;
    vy: number; speed: number; airborne: boolean;
  }

  export interface StuntRoomBridge {
    now(): number;
    events: GameEvent[];
    awardMoney(player: ServerPlayer, amount: number): void;
    awardRp(player: ServerPlayer, amount: number): void;
    bump(player: ServerPlayer, metric: AchievementMetric, by: number): void;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  }

  export class StuntManager {
    observe(
      player: ServerPlayer,
      vehicleId: number,
      before: StuntSnapshotBefore,
      after: CarState,
      dt: number,
      bridge: StuntRoomBridge,
    ): StuntResult | null;
    snapshot(playerId: number, now: number): StuntHudState | null;
    cancel(playerId: number): void;
    forget(playerId: number): void;
    tick(now: number): void;
  }
  ```
  `observe` là nơi **duy nhất** tính tiền/RP/đẩy event; manager không đọc input, không render, không gọi `Math.random` cho payout.
- **Vòng đời cú nhảy**: `observe` chuyển trạng thái `idle → flying → settled`. Chỉ bắt đầu khi `before.airborne === false && after.airborne === true && before.vy >= STUNTS.minLaunchVy`. Khi đang `flying`, mỗi input tick cộng `air += dt`, lấy `distance = hypot(after.x - launch.x, after.z - launch.z)` và `peak = max(peak, after.y - launch.y)`. Khi `after.airborne === false` → đánh giá ngưỡng rồi về `idle`. Mọi đường ra bất thường (đổi xe, xuống xe, chết, xe nổ, reconnect, timeout 12 s) gọi `cancel(playerId)`.
- **Chống farm**: cooldown 25 s/người chỉ được ghi **sau một cú thành công**; ngoài ra phải phóng từ dốc (`vy > 0`), hạ cánh không thấp hơn điểm phóng quá 1.5 m (loại "nhảy từ vách đá"), xe không `wrecked`, vẫn đúng người lái đúng xe, và tổng payout bị cap. Không cho cộng tiền khi đang `dead`, đang trong heist (`heists.isParticipant`, dùng bridge giống pattern `chopShop`) hoặc `npcTraffic`.
- **Client chỉ hiển thị**: `self.stunt` quyết định HUD; event `stunt_landed` quyết định toast/cue. Client không tự tính thời gian/độ cao/tiền để tránh khai thác độ trễ.

## Protocol
- Thêm vào `SelfSnapshot` (optional, client đọc `?? null`; chỉ gửi cho người đang có attempt hoặc vừa hạ cánh trong `hudDecaySec`):
  ```ts
  stunt?: StuntHudState | null;
  ```
  `StuntHudState` như định nghĩa ở trên; các số làm tròn 2 chữ số bằng `r2` của `room.ts:199`, `valid = true` khi đã đủ 3 ngưỡng tối thiểu tại thời điểm đó.
- Thêm biến thể `GameEvent` (không có parser runtime hiện nay; client switch theo `k`):
  ```ts
  | {
      k: 'stunt_landed';
      id: number;
      payout: number;
      rp: number;
      air: number;
      distance: number;
      peak: number;
      best: boolean;
    }
  ```
- Thêm `isValidStuntHudState` dùng chung `isNum` (`shared/protocol.ts:575`), kiểm tra `air/distance/peak >= 0` và `valid` là boolean; cập nhật `tests/protocol.test.ts` theo pattern `isValidTaxiStateMessage`.
- **Không đổi** `ClientMessage`, `InputMessage`, `VehicleRow`, `PlayerRow`, `WelcomeMessage` hay `ServerMessage` union; không cần key/input/phím mới.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `STUNTS`; `RP_REWARDS.stuntLanding = 20`. |
| `shared/achievements.ts` | Thêm `'stuntJumps'` vào `AchievementMetric`/`TRACKED_METRICS`; 2 achievement: `stunt_10` "Người Nhảy Dốc" (10 lần, 150 RP/$300) và `stunt_50` "Vua Airtime" (50 lần, 500 RP/$1000). |
| `shared/protocol.ts` | `StuntHudState`, `SelfSnapshot.stunt?`, event `stunt_landed`, `isValidStuntHudState`. |
| `server/stunts.ts` (mới) | `StuntManager`: `observe`, `snapshot`, `cancel`, `forget`, `tick`; state machine, payout, cooldown, kỷ lục phiên. |
| `server/progression.ts` | `'stuntLanding'` trong `RpReason` (`:24`) và `BASE_REWARDS` (`:71`). |
| `server/room.ts` | Khởi tạo manager; chụp `before` quanh `stepVehicle` trong `handleInput` (`:1067-1074`) và gọi `observe`; bridge `awardRp`/`bump`/`awardMoney`/`events`; `cancel` trong `exitVehicle`/`enterVehicle`/`killPlayer`/wreck/void;`forget` trong `removePlayer`; hook `tick()` (`:2218-2229`); đưa `stunt` vào `snapshotFor` (`:2767-2815`). `gameServer.ts` không đổi. |
| `src/game/game.ts` | Đọc `self.stunt` trong `update` (`:530-776`) và đưa vào `HudState`; xử lý `stunt_landed` trong `applyEvents` (`:1571-1744`) bằng toast + `audio.stuntLanding()`; không cộng vào killfeed. |
| `src/ui/hud.ts`, `src/styles.css` | `HudState.stunt?` (`:10-65`) + render thanh `AIRTIME` góc dưới giữa, màu cam khi `valid`, đồng hồ cooldown, dòng toast kỷ lục. |
| `src/game/audio.ts` | 2 cue tổng hợp: `stuntLaunch()` (whoosh ngắn khi rời dốc) và `stuntLanding()` (whoosh + tiếng tiền) dùng `noiseBurst`/`tone` có sẵn (`:381-430`). |
| `tests/stunts.test.ts` (mới), `tests/protocol.test.ts`, `tests/progression.test.ts`, `tests/server.test.ts` | Test state machine với `crestWorld`, validator, cập nhật expectation 24 → 26 achievement, integration 2 client. |

## Cơ chế gameplay chi tiết
1. **Chụp trạng thái xe (`server/room.ts:1067`)**: trước `stepVehicle`, lưu `before = { x, y, z, vy, speed, airborne }` của `car.car`. Sau lệnh, gọi `this.stunts.observe(player, car.id, before, car.car, msg.dt, bridge)`. Gọi đúng trong nhánh `car && car.driverId === player.id`; ghế phụ (`:1090-1095`) và trực thăng (`:1059-1062`) không bao giờ vào stunt manager. `msg.dt` đã bị chặn bởi sim budget nên không thể đẩy thời gian nhảy giả.
2. **Bắt đầu cú nhảy**: `!before.airborne && after.airborne && before.vy >= 0.5` → tạo `StuntAttempt { vehicleId, launchX/Y/Z, air: 0, peak: 0, startedAt: now, valid: true }`. Xe rơi khỏi mép (`vy < 0.5`, typical falling off a cliff) vẫn có thể hiện HUD airtime nhưng `valid = false` và sẽ không trả tiền.
3. **Theo dõi trên không**: mỗi tick cộng `air`, cập nhật `peak`, `distance`, đồng hồ `expiresAt = startedAt + 12` để tự `cancel` nếu xe bị kẹt trên không (lỗi world/collider). `snapshot(playerId, now)` trả dữ liệu đã `r2` khi `air >= STUNTS.hudAfterSec`, hoặc trong `hudDecaySec` sau khi hạ cánh; ngoài ra trả `null`.
4. **Hạ cánh & tính tiền**: `before.airborne && !after.airborne` → kiểm tra theo thứ tự: cùng người lái/xe, `!car.wrecked`, `!player.dead`, `!this.heists.isParticipant(player.id)`, `!car.npcTraffic`, `now >= cooldownUntil`, `air >= 0.55`, `distance >= 18`, `peak >= 2.5`, `after.y >= launchY - 1.5`, `abs(after.speed) >= 4`. Payout làm tròn:
   `min(140, round(30 + distance * 1.2 + air * 40 + peak * 6))`.
   Ví dụ cú 31 m / 1.2 s / 4 m cao → `30 + 37 + 48 + 24 = 139` (trần). Cú vừa đủ ngưỡng → `$89`.
5. **Thưởng & kỷ lục**: `bridge.awardMoney` (đã có `profiles.save`, `room.ts:1570`), `bridge.awardRp('stuntLanding')` → `progression.award`, `bridge.bump('stuntJumps', 1)` → check 2 achievement. So sánh `distance` với `bestByPlayer` (Map trong manager, reset khi server restart) để đặt `best`; đẩy `{ k:'stunt_landed' }` vào `this.events` trước khi `gameServer.ts:288` clear event. Ghi `cooldownUntil = now + 25`.
6. **Hủy an toàn**: `cancel(playerId)` được gọi từ `exitVehicle`, `enterVehicle`, `killPlayer`, void/respawn, `damageVehicle` khi `wrecked = true`, và `removePlayer`. Mọi attempt bị hủy chỉ xóa HUD/state, không trả tiền, không đẩy event.
7. **Phản hồi client**: `self.stunt` → `HudState.interactPrompt` không bị chiếm; thanh riêng `AIRTIME` hiện `air`, `distance`, `peak`, đổi màu khi `valid`. Event `stunt_landed` → toast vàng + `audio.stuntLanding()`, `best = true` thì thêm dòng "KỶ LỤC MỚI". `stuntLaunch()` được gọi ngay khi HUD chuyển từ `null` sang có giá trị. Không phát âm thanh cho cú không hợp lệ.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, achievements & protocol**:
  - `shared/config.ts`: `STUNTS`, `RP_REWARDS.stuntLanding`.
  - `shared/achievements.ts`: metric `'stuntJumps'`, 2 entry, `TRACKED_METRICS`.
  - `shared/protocol.ts`: `StuntHudState`, `SelfSnapshot.stunt?`, event `stunt_landed`, `isValidStuntHudState`.
- [ ] **P2 — Server manager & room integration**:
  - Tạo `server/stunts.ts`: `observe`/`snapshot`/`cancel`/`forget`/`tick`, payout, cooldown, best.
  - `server/progression.ts`: reason `stuntLanding`.
  - `server/room.ts`: bridge, hook quanh `stepVehicle`, cancel sites, tick, snapshot; giữ nguyên mọi handler khác.
- [ ] **P3 — Client HUD & audio**:
  - `src/game/game.ts`: consume `self.stunt`, event `stunt_landed`.
  - `src/ui/hud.ts`, `src/styles.css`, `src/game/audio.ts`: thanh airtime, cooldown, toast, 2 cue.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/stunts.test.ts` (mới, dùng `crestWorld(runM, riseM)` từ `tests/support/world.ts:38` + `flatWorld` + clock giả + bridge stub):
  - Xe tăng tốc qua crest → nhận đúng payout `min(140, round(...))`, `rp = 20`, event `stunt_landed`, `stuntJumps = 1`, cooldown bắt đầu; cú tiếp theo ngay lập tức không trả tiền.
  - Cú nhảy ngắn (`air < 0.55` hoặc `distance < 18` hoặc `peak < 2.5`) → payout `0`, không event, cooldown không đổi.
  - Rơi khỏi vách cao xuống thấp hơn `launch.y - 1.5` → không trả dù `air/distance` lớn.
  - `vy < 0.5` lúc rời mặt đất (lăn xuống dốc) → không bắt đầu attempt hợp lệ.
  - Đổi xe/ghế, xe `wrecked`, người chơi chết, hoặc quá 12 s → `cancel`, không trả tiền.
  - `best` chỉ bật khi quãng đường vượt cú trước trong cùng phiên; `forget` dọn state khi disconnect.
  - `snapshot` trả `null` khi `air < 0.25`, trả số đã `r2` khi bay, và vẫn tồn tại `hudDecaySec` sau hạ cánh.
  - Ghế phụ và trực thăng không tạo attempt (`observe` không bao giờ được gọi từ các nhánh đó).
- `tests/protocol.test.ts`: `isValidStuntHudState` chấp nhận `air = distance = peak = 0`, từ chối NaN/âm/field thiếu/`valid` không phải boolean; `parseClientMessage` vẫn chấp nhận `input`/`vehicle` cũ không có field mới.
- `tests/progression.test.ts`: cập nhật expectation `ACHIEVEMENTS` `24 → 26`, id unique; `bump(player, 'stuntJumps', ...)` mở đúng `stunt_10`/`stunt_50` mà không mở achievement khác.
- `tests/server.test.ts`: 2 client, inject `crestWorld` cho room, đưa xe vào dốc, gửi `input` có throttle/steer để tạo cú nhảy thật bằng `stepVehicle`; kiểm tra client nhận `self.stunt`, sau hạ cánh money tăng đúng, RP tăng 20, nhận `stunt_landed`, và spam input không tạo thêm payout trong 25 s; client thứ 2 không nhận `stunt` nhưng nhận event chung như mọi `GameEvent`.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế & thời gian
| Hạng mục | Giá trị |
|---|---|
| Ngưỡng cú hợp lệ | `0.55 s` / `18 m` / `2.5 m` cao, phóng với `vy >= 0.5`, hạ cánh không thấp hơn `1.5 m`, tốc độ `>= 4 m/s` |
| Payout | `$30 + $1.2/m + $40/s + $6/m cao`, trần `$140`; điển hình `$89–$139` |
| RP | `20`/cú (bằng 1/7 cướp tiệm, 1/7 giao hàng) |
| Cooldown | `25 s`/người, chỉ sau cú thành công |
| Achievement | 10 lần (150 RP/$300), 50 lần (500 RP/$1000) — cộng dồn ~$1300 cho 50 cú |
| Kỷ lục | theo dõi quãng đường xa nhất **trong phiên**, không lưu SQLite |

So sánh: giao hàng `$250`/60 s, cướp tiệm `$200–$300`/90 s, bank heist `$3000–$4800`/phi vụ 4 người. Stunt jump trả tối đa `$140`/25 s (~`$336`/phút) nhưng người chơi phải tìm dốc, giữ tốc độ và hạ cánh gọn — rẻ hơn phi vụ có tổ chức, không in tiền khi đứng yên, và thưởng cho kỹ năng lái vốn đã được mô phỏng sẵn.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Client giả mạo cú nhảy/gửi tọa độ | Không có message mới; `observe` chỉ đọc trạng thái xe do server `stepVehicle` tính từ input đã qua budget gate (`room.ts:1038-1046`). |
| Farm bằng cách lặp một dốc nhỏ | Cooldown 25 s + 3 ngưỡng tối thiểu + cap $140 + RP thấp + không thưởng khi tốc độ hạ cánh < 4 m/s. |
| "Nhảy" từ vách đá xuống nhận tiền khủng | `vy >= 0.5` lúc phóng và `landing.y >= launch.y - 1.5` loại rơi tự do xuống thấp hơn. |
| Đổi xe/passenger giữa chừng để claim cú của người khác | Attempt gắn `playerId + vehicleId`; mọi nhánh `enter`/`exit`/wreck/dead gọi `cancel`; ghế phụ không bao giờ được gọi `observe`. |
| Xe nổ hoặc rơi vào void khi đang bay | `cancel` ở `damageVehicle`/void/respawn; event hạ cánh chỉ đẩy khi `!car.wrecked`. |
| Phình payload snapshot | `stunt` chỉ gửi cho người có attempt hoặc trong `hudDecaySec`; 4 số làm tròn `r2`, không mảng. |
| Client cũ không hiểu field/event | `stunt?` optional, event nằm trong mảng `ev` có nhánh `default`; không bump protocol (welcome.version chỉ mang tính thông tin). |
| Thêm achievement làm lệch progression/store | `unlockedAchievements` lọc theo id đã lưu (`achievements.ts:134`), metric mới nằm trong `counters` dạng `Record<string, number>`; cập nhật test đếm 24 → 26. Không đổi schema SQLite. |
| Lạm dụng event toast/âm thanh với cú không hợp lệ | Manager chỉ đẩy `stunt_landed` sau khi mọi ngưỡng và cooldown passed; HUD `valid` là gợi ý, không phải nguồn trả thưởng. |
| Đụng luồng heist/jail đang mở | `observe` bỏ qua participant heist; jail (nếu triển khai) chặn input ở `handleInput`, nên tự động không nhảy được. |

## Definition of Done
- [ ] Lái xe qua crest/dốc, HUD hiện `AIRTIME` với thời gian/quãng đường/độ cao; màu đổi sang hợp lệ khi đạt ngưỡng.
- [ ] Hạ cánh an toàn → money + payout đúng công thức, RP +20, event `stunt_landed`, toast + audio, kỷ lục cập nhật; cú thứ hai trong 25 s không trả tiền.
- [ ] Cú ngắn, rơi từ vách, xe nổ, đổi xe/ghế, ghế phụ/trực thăng → không trả tiền và không event.
- [ ] 2 achievement mới mở đúng ở 10/50 cú; không schema SQLite hay `city.version` nào thay đổi; không thêm POI/phím.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
