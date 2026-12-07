# GTA-VN v19 — Nhảy ramp & Điểm mạo hiểm (Stunt Jumps & Airtime)

## Mục tiêu
Thế giới 2880 m đã có ramp bậc thang, cầu dốc, hẻm núi và cơ chế phóng xe qua đỉnh dốc: `stepVehicle` đặt `CarState.airborne`, tích `vy`, nghiêng `pitch/roll` và hạ cánh (`shared/sim/vehicle.ts:271-309`), nhưng **trạng thái đó không mang lại điểm, tiền hay RP nào**. Người chơi có thể nhảy cầu ở downtown hay giả cầy ngoài crater cả ngày mà hệ thống không ghi nhận — trong khi GTA (đặc biệt Unique Stunt Jumps / Stunt Race) biến cú nhảy thành một vòng lặp phần thưởng riêng.

Plan này thêm **một hệ thống duy nhất: chấm điểm cú nhảy xe (stunt jumping)**, do server quyết định:
- **Phát hiện cất cánh – hạ cánh trên server**: đọc trạng thái `airborne` *trước và sau* lời gọi `stepVehicle` hiện có (`server/room.ts:1068`), tích thời gian bay, độ cao, quãng đường và số vòng xoay thân xe. **Không sửa `shared/sim/vehicle.ts`**, nên prediction của client và server vẫn khớp nhau hoàn toàn.
- **Cú nhảy hợp lệ**: bay ≥ 0.6 s, đi ≥ 12 m, cao ≥ 1.5 m, đáp xuống đất (không phải vũ trụ), xe không nổ, mất ≤ 15 HP và không đâm tường trong lúc bay. Điểm = thời gian + quãng đường + độ cao + số vòng xoay, nhân chuỗi combo (tối đa ×1.75) và thưởng thêm khi đang bị truy nã ≥ 3 sao.
- **Thưởng và anti-farm**: đổi điểm lấy tiền/RP có trần, riêng mỗi người 8 s, mỗi "điểm nhảy" (ô 40 m) 45 s, tối đa 20 cú được thưởng/giờ; không thưởng cho xe cảnh sát, xe traffic NPC, xe bọc thép hay trực thăng.
- **Phản hồi tức thì**: HUD hiện đồng hồ airtime/độ cao/combo ngay trên không, toast + âm thanh khi hạ cánh, optional `stunt` trong snapshot và event `stunt_landing`. Không thêm POI, NPC, loại xe, vũ khí hay phím mới.

## Phạm vi
- **Trong phạm vi**: config `STUNTS`, `StuntManager` server-authoritative, 1 optional field trong `SelfSnapshot`, 1 `GameEvent`, 1 RP reason + 2 achievement, banner HUD + 2 audio cue, unit/validator/integration test.
- **Ngoài phạm vi**: không đổi `shared/sim/vehicle.ts` hay bất kỳ hàm `step*` nào dùng chung; không thêm POI/kind/label mới, không sửa `generatePois`, không đổi `city.version` (mỗi thay đổi ở đó xóa sạch nhà an toàn đã mua — `server/room.ts:493`); không thêm menu, bảng xếp hạng riêng, lệnh chat, ClientMessage, key mới hay protocol version; không đổi AI cảnh sát, luật sao, kinh tế cửa hàng, heist, bounty, casino, jail hay chop shop.
- **Không trùng plan hiện có**: `asteroid-world-2880` tạo ramp/cầu/không gian để nhảy (ở đây chỉ tái dùng); `freemode-events` có đua checkpoint và turf war theo vòng/trận, không chấm airtime từng cú; `vehicle-tuning-nitro` tăng tốc/độ xe (giúp nhảy xa hơn nhưng không thưởng); `reputation-progression` là nguồn RP/achievement (chỉ cắm thêm reason + counter); `living-city-vehicle-damage` định nghĩa hư hại/wreck (dùng làm điều kiện hạ cánh sạch); `busted-jail` và `chop-shop-hotwire` đang mở là các luật bị bắt và bán xe, không đụng hàng. Stunt là **nguồn thu nhập theo kỹ năng lái**, đứng ngoài tất cả luồng đó.

## Trải nghiệm người chơi (luồng 1 cú nhảy)
1. **Tiếp cận ramp**: người chơi lái xe tới một dốc cầu/bậc thang/cạnh hẻm núi bất kỳ. Không cần tìm POI hay bấm phím — ramp đã có từ `shared/city/structures.ts:336-519` và `shared/sim/vehicle.ts:280-292`.
2. **Cất cánh**: khi `airborne` chuyển `false → true`, HUD hiện banner `AIRTIME 0.0s · ↑0 m · →0 m` và phát tiếng gió tăng dần. Server lưu vị trí/yaw/HP xe tại thời điểm rời mặt đất.
3. **Trên không**: mỗi input tick (30 Hz) cập nhật thời gian bay, độ cao lớn nhất so với mặt đất, quãng đường đã đi và góc xoay thân xe. Banner chạy mét và chuỗi combo `×2`, `×3`…
4. **Hạ cánh sạch**: `airborne` chuyển `true → false`, xe còn nguyên vẹn, không đâm vật cản, đáp trên đất liền → toast `Nhảy ramp · 1.4s · 38 m · +$52 (+40 RP)`; nếu điểm vượt kỷ lục cá nhân trong phiên thì hiện `KỶ LỤC CÁ NHÂN`. Cú tiếp theo trong 20 s được nhân combo.
5. **Hạ cánh hỏng**: đâm tường, rơi xuống vũ trụ, xe nổ hoặc xuống xe giữa chừng → không tiền/RP, combo về 0, toast `Hạ cánh hỏng` (chỉ hiện khi cú bay đã đủ dài). Cú quá ngắn/đi quá ít (nhảy ổ gà trên đường bằng) bị bỏ qua hoàn toàn, không spam toast.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const STUNTS = {
    minAirSec: 0.6,
    minDistance: 12,
    minHeight: 1.5,
    maxHeightForScore: 25,
    cleanHpLoss: 15,
    comboWindowSec: 20,
    maxCombo: 5,
    comboStep: 0.15,
    driverCooldownSec: 8,
    spotSize: 40,
    spotCooldownSec: 45,
    maxRewardsPerHour: 20,
    maxScore: 1600,
    cashPerPoint: 0.22,
    rpPerPoint: 0.16,
    maxCash: 320,
    maxRp: 220,
    wantedBonusMinStars: 3,
    wantedMultiplier: 1.2,
  } as const;
  ```
  Thêm `stuntLanding: 40` vào `RP_REWARDS` (`:797`). **Không bump `PROTOCOL_VERSION`**: field/event mới đều optional; `busted-jail` và `chop-shop-hotwire` đang chờ triển khai, bump ở đây chỉ tạo xung đột. Client cũ rơi qua `default` của `applyEvents` và bỏ qua `self.stunt`.
- **Không đụng shared sim**: `stepVehicle` (`shared/sim/vehicle.ts:155`) vẫn chạy y hệt trên client lẫn server. Server chỉ *quan sát* `airborne` trước/sau lời gọi và đọc `car.y/yaw/hp`. Đây là điểm khác biệt then chốt so với việc thêm logic vào physics dùng chung (sẽ gây lệch prediction).
- **Manager server-authoritative (`server/stunts.ts` mới)**:
  ```ts
  export interface StuntTakeoff {
    x: number; z: number; y: number; yaw: number; hp: number;
  }

  export interface StuntStep {
    wasAirborne: boolean;
    collided: boolean;
    dt: number;
    now: number;
  }

  export interface StuntRoomBridge {
    now(): number;
    ground(x: number, z: number): number;
    land(x: number, z: number): boolean;
    awardMoney(player: ServerPlayer, amount: number): void;
    awardRp(player: ServerPlayer, rp: number): void;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    pushEvent(event: GameEvent): void;
  }

  export class StuntManager {
    step(player: ServerPlayer, vehicle: ServerVehicle, takeoff: StuntTakeoff,
         sample: StuntStep, room: StuntRoomBridge): void;
    cancel(playerId: number): void;
    stateFor(playerId: number, now: number): StuntState | null;
    tick(now: number, room: StuntRoomBridge): void;
  }
  ```
  Không có `ClientMessage` mới: người chơi không "kích hoạt" stunt bằng lệnh, server tự nhận diện từ physics. `GameRoom` đã có sẵn mọi thứ bridge cần (`world.ground`/`world.land` ở `shared/sim/world.ts:22-49`, `awardMoney` ở `server/room.ts:1570`, `notify`/`events.push` ở `:1562-1568`); chỉ cần thêm 1 hàm `awardRp` nhỏ gọi `progression.award(player, 'stuntLanding', rp, this)` + `bump('stuntLandings', 1, this)` + `flushPlayer`.
- **Trạng thái nằm trong manager, không thêm field lên `ServerPlayer`/`ServerVehicle`**: `Map<playerId, StuntAttempt>` (đang bay), `Map<playerId, StuntProgress>` (combo, cooldown, best, lastScore, lastShownAt), `Map<string, number>` (spot cooldown), `Map<playerId, number[]>` (timestamp thưởng trong giờ). Reconnect/kill/exit gọi `cancel` là sạch; không lưu vào SQLite, không đổi schema profile.
- **Eligibility**: chỉ `player.seat === 0`, xe wheeled (`!vehicle.heli` — nhánh heli đã `return` ở `server/room.ts:1059`), `type !== 'police'`, không `npcTraffic`, không `armoredTruck`, chưa `wrecked`, không `heists.isParticipant(player.id)` (đang cầm túi tiền không được chia tay nhận thưởng giữa phi vụ). Trực thăng có nhảy dù riêng (`reputation-progression`) nên không tính vào đây.
- **Quy tắc chấm**: `airTime` cộng `min(msg.dt, 0.05)` khớp `MAX_STEP_DT` (`shared/sim/vehicle.ts:107`); `distance = hypot(landX - takeoffX, landZ - takeoffZ)`; `height = max(y - takeoffY, max over ticks(y - ground(x,z)))`; `spins = |wrapAngle(landYaw - takeoffYaw)| / (2π)`; `base = 90*airTime + 3.5*distance + 14*min(height, 25) + 260*spins`; `score = round(min(base, 1600) * (1 + 0.15*min(combo,5)))`. Tiền/RP: `cash = min(floor(score*0.22), 320)`, `rp = min(round(score*0.16), 220)`, nhân 1.2 nếu `player.wanted >= 3`.
- **RP & counter (`server/progression.ts`, `shared/achievements.ts`)**: thêm `'stuntLanding'` vào `RpReason` (`:24-37`) và `BASE_REWARDS` (`:71-85`); thêm metric `stuntLandings` và 2 achievement ổn định (`stunt_10` "Tài Xế Bay", `stunt_50` "Vua Nhảy Ramp"). Không đưa vào `DAILY_METRIC` (`:87-96`) để khỏi sinh objective mới; counter thiếu được coi là 0 nên profile cũ không bị hỏng.

## Protocol
- Thêm vào `SelfSnapshot` (optional; client đọc `?? null`):
  ```ts
  export interface StuntState {
    /** True từ lúc bánh xe rời mặt đất tới lúc chạm lại/hủy cú nhảy. */
    air: boolean;
    /** Giây trên không, làm tròn 2 chữ số. */
    airTime: number;
    /** Độ cao lớn nhất tính bằng mét, 1 chữ số. */
    height: number;
    /** Quãng đường ngang tính bằng mét, 1 chữ số. */
    distance: number;
    /** Số cú liên tiếp trong `STUNTS.comboWindowSec`, 0..5. */
    combo: number;
    /** Điểm của cú hạ cánh gần nhất. */
    lastScore: number;
    /** Kỷ lục điểm trong phiên đăng nhập này. */
    best: number;
  }
  stunt?: StuntState | null;
  ```
  Manager chỉ trả state khi `air === true`, `combo > 0` hoặc trong 6 s sau một cú được thưởng (`stateFor`), nên payload tăng ~0 byte với 63 người còn lại.
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'stunt_landing'; id: number; score: number; airTime: number;
      distance: number; height: number; combo: number; payout: number;
      rp: number; best: boolean }
  ```
  Client lọc `event.id === this.selfId`; không vào killfeed (không phải cú bắn/kill).
- Thêm `isValidStuntState` theo pattern `isValidTaxiStateMessage` (`shared/protocol.ts:855-871`), kiểm tra boolean, `airTime/height/distance/lastScore/best >= 0` và `combo` nguyên `0..STUNTS.maxCombo`, dùng chung `isNum`/`isInt` (`:575-585`); test trong `tests/protocol.test.ts`.
- **Không đổi** `ClientMessage`, `ServerMessage` union, `VehicleRow`, `PlayerRow`, `WelcomeMessage`, `GameRoom` tick order hay `PROTOCOL_VERSION`. Event mới nằm trong `GameEvent[]` có sẵn (`shared/protocol.ts:431-453`, gắn vào `snap.ev` ở `server/room.ts:2842`, clear ở `:2570`).

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `STUNTS`; `RP_REWARDS.stuntLanding = 40`. |
| `shared/protocol.ts` | `StuntState`, `SelfSnapshot.stunt?`, event `stunt_landing`, `isValidStuntState`. |
| `shared/achievements.ts` | Metric `stuntLandings` + 2 spec (`stunt_10`, `stunt_50`) trong `ACHIEVEMENTS`. |
| `server/stunts.ts` (mới) | `StuntManager`: `step`, `cancel`, `stateFor`, `tick`, `scoreOf`, anti-farm (cooldown người/ô/giờ). |
| `server/progression.ts` | `'stuntLanding'` trong `RpReason` và `BASE_REWARDS`. |
| `server/room.ts` | `readonly stunts = new StuntManager()` (`:214-224`); chụp `takeoff` trước `stepVehicle` và gọi `stunts.step` sau kiểm tra va chạm (`:1067-1078`); cancel trong `killPlayer`/`exitVehicle`/`forceExitVehicle`/`releaseVehicle`/`teleportPlayer`/`removePlayer`; `stunts.tick` (`:2218-2230`); `self.stunt` trong `snapshotFor` (`:2816-2819`); bridge `awardRp`. |
| `server/gameServer.ts` | Không đổi (case `input` và snapshot/event đã có); chỉ kiểm tra integration event `stunt_landing` đi ra đúng như các event khác. |
| `src/game/game.ts` | Truyền `stunt: self?.stunt ?? null` vào `HudState` (`:1458`); phát `audio.stuntLaunch()` trên cạnh `air: false → true`; xử lý `stunt_landing` trong `applyEvents` (`:1571-1744`). |
| `src/ui/hud.ts`, `src/styles.css` | Banner airtime (element `hud-stunt` mới trong `TEMPLATE` `:84-197`, cache ở constructor `:205-370`, render trong `update` `:376-581`), CSS cạnh block altitude; toast điểm/kỷ lục dùng `showToast` có sẵn (`:583-591`). |
| `src/game/audio.ts` | 2 cue: `stuntLaunch()` (gió tăng dần) và `stuntLand(combo)` (chuông 2 nâng, cao dần theo combo) dùng `tone`/`noiseBurst` (`:381-430`). |
| `tests/stunts.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts` | Unit manager, validator, integration room-level; đảm bảo `city.version` không đổi. |
| `README.md` | 1 dòng trong danh sách hệ thống đang có (`README.md:174`) — tài liệu, không ảnh hưởng runtime. |

## Cơ chế gameplay chi tiết
1. **Chụp cất cánh (`handleInput`, `server/room.ts:1056-1087`)**:
   - Trước `stepVehicle`, lưu `takeoff = { x: car.car.x, z: car.car.z, y: car.car.y, yaw: car.car.yaw, hp: car.hp }` và `wasAirborne = car.car.airborne`.
   - Sau `stepVehicle` + xử lý `collided`/damage, gọi `this.stunts.step(player, car, takeoff, { wasAirborne, collided, dt: Math.min(msg.dt, 0.05), now }, this)`. Gọi mọi tick có người lái xe, kể cả khi không có cú nhảy — manager thoát ngay nếu `!wasAirborne && !car.car.airborne`.
2. **Vòng đời cú nhảy (`StuntManager.step`)**:
   - `false → true`: tạo attempt nếu eligibility ở trên thỏa mãn; lưu `takeoff`, `startedAt = now`, `peak = 0`, `dirty = collided`, `hpAtTakeoff`. Không tạo attempt nếu đang có cooldown người/ô hoặc đã vượt cap giờ — vẫn cho HUD hiện airtime nhưng đánh dấu `rewardable = false` để người chơi hiểu mình đang bị hạn chế (toast `warn` nhẹ khi hạ cánh).
   - Trong lúc bay: `airTime += dt`; `peak = max(peak, car.car.y - takeoff.y, car.car.y - room.ground(x,z))`; `dirty ||= collided`; lưu `lastYaw` để tính xoay. Nếu `player.dead` hoặc `move.y < TERRAIN_M.voidFloor + 5` (đường chết ở `server/room.ts:2154`) → `cancel`.
   - `true → false`: finalize. `valid = airTime >= minAirSec && distance >= minDistance && height >= minHeight && !dirty && !vehicle.wrecked && car.hp >= hpAtTakeoff - cleanHpLoss && room.land(x,z) && rewardable`. `spins` dùng `wrapAngle` (`shared/math.ts`) để xử lý vượt ±π.
3. **Thưởng & combo**:
   - Hợp lệ: `combo = now <= progress.comboUntil ? min(combo + 1, maxCombo) : 1`; `score` theo công thức trên; `payout/rp` có trần; `room.awardMoney(player, payout)` (tự `profiles.save` — `server/room.ts:1573`) và `room.awardRp(player, rp)` (award+bump+flush). Cập nhật `best`, `lastScore`, `comboUntil = now + comboWindowSec`, `cooldownUntil = now + driverCooldownSec`, ô `(floor(x/spotSize), floor(z/spotSize))` hết hạn sau `spotCooldownSec`, đẩy timestamp vào list giờ. Đẩy `{ k: 'stunt_landing', ... }`; notify `ok` với chi tiết điểm/tiền/RP (client không tự tính).
   - Không hợp lệ nhưng bay đủ `minAirSec`: reset `combo = 0`, notify `bad` "Hạ cánh hỏng" hoặc "Điểm nhảy đang hạn chế" (tùy lý do); **không** trừ tiền, không cộng sao.
   - `cancel(playerId)`: xóa attempt; dùng ở mọi chỗ rời xe/chết/ngắt kết nối/teleport, và trong `tick` nếu driverId của xe không còn trỏ tới player đó.
4. **Anti-farm**: ô 40 m + 45 s chặn việc lặp lại một ramp; cooldown 8 s/người chặn spam giữa hai ramp gần nhau; cap 20 cú/giờ dùng `PROGRESSION.sessionWindowSec = 3600` (`shared/config.ts:793`) chặn farm dài hạn; yêu cầu ≥ 12 m ngăn nhảy ổ gà; mất HP/va chạm/xe nổ/void loại cú bẩn; xe police/traffic/armored/heli bị loại; combo chỉ tăng nếu hạ cánh tiếp theo trong 20 s nên không thể "để dành" qua phi vụ khác.
5. **Phản hồi client**: `self.stunt` → banner HUD; cạnh `air` tăng → `audio.stuntLaunch()`; event `stunt_landing` → `hud.showToast('Nhảy ramp · ... +$X (+Y RP)')`, `audio.stuntLand(combo)`, và `hud.showUnlock('STUNT', 'KỶ LỤC CÁ NHÂN')` nếu `best`. Client **không** tự tính điểm/tiền/cooldown.
6. **Tương tác hệ thống khác**: `heists.isParticipant` → không ghi điểm (tránh cầm túi tiền nhảy kiếm RP); wanted ≥ 3 sao → ×1.2 thưởng, nhưng không đổi sao; Pay 'n' Spray/garage/heist/bounty/taxi/chop shop giữ nguyên luồng xử lý, vì stunt không thêm `E` hay POI nào.

## Thứ tự thực hiện
- [ ] **P1 — Shared config & protocol**: `STUNTS`, `RP_REWARDS.stuntLanding`, `StuntState`, `SelfSnapshot.stunt?`, event `stunt_landing`, `isValidStuntState`, metric + 2 achievement.
- [ ] **P2 — Server manager & room integration**: tạo `server/stunts.ts`; `RpReason`/`BASE_REWARDS`; hook `handleInput` và cancel trong `room.ts`; `tick`, `snapshotFor`, `awardRp` bridge.
- [ ] **P3 — Client HUD, audio & docs**: banner/toast trong `hud.ts` + CSS; cạnh air + event trong `game.ts`; 2 cue trong `audio.ts`; 1 dòng trong `README.md`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs` với `CAR=1`.

## Test
- `tests/stunts.test.ts` (mới, clock giả + room stub): cú bay 1.3 s / 40 m / 8 m không va chạm trả đúng công thức và payout/RP có trần; bay 0.4 s, 8 m hoặc cao 0.8 m bị bỏ qua; đâm tường (`collided`), mất 20 HP, xe `wrecked`, đáp ngoài `land()` → không thưởng; combo liên tiếp tăng 15%/cú và reset sau `comboWindowSec`; bán kính ô 40 m + 45 s và cooldown 8 s chặn cú thứ hai; quá 20 cú/giờ không còn RP/tiền; xe police/heli/traffic/armored bị từ chối; `cancel` khi đổi xe/chết disconnect xóa attempt; `stateFor` trả `null` khi không có hoạt động và `best` giữ đúng trong phiên.
- `tests/protocol.test.ts`: `isValidStuntState` chấp nhận bộ đầy đủ, từ chối `combo = 6`, số âm, NaN, field thiếu; `parseClientMessage` vẫn không có message mới; `PROTOCOL_VERSION` vẫn 11.
- `tests/server.test.ts` (room-level + wire): dùng `fakeConnection` và `inputFor` (`tests/server.test.ts:42-69`), đặt xe `car.airborne = true` rồi đưa về `false` qua các input tick, kiểm tra `snapshotFor(player).stunt` xuất hiện, `room.events` có `stunt_landing`, money/RP tăng đúng; lặp ngay cú thứ hai → cooldown chặn; integration 2 client xác nhận event chỉ toast ở người nhảy, peer vẫn nhận snapshot bình thường.
- `tests/city.test.ts` / `tests/asteroidFixes.test.ts`: `generateCity` vẫn trả `city.version` như fixture (không sửa generator), ramp/bridge vẫn driveable — đảm bảo không mất nhà an toàn đã mua.

## Cân bằng
| Hạng mục | Giá trị |
|---|---|
| Ngưỡng hợp lệ | ≥ 0.6 s trên không, ≥ 12 m, ≥ 1.5 m cao, ≤ 15 HP mất, không đâm/xe nổ/void |
| Điểm | `90×giây + 3.5×mét + 14×độ cao(tối đa 25 m) + 260×vòng xoay`, trần 1600 |
| Combo | +15%/cú, tối đa ×1.75, cửa sổ 20 s |
| Tiền / RP | Tối đa `$320` / `220 RP` mỗi cú (0.22 / 0.16 điểm), ×1.2 khi ≥ 3 sao |
| Cooldown | 8 s/người, 45 s/ô 40 m, tối đa 20 cú được thưởng/giờ |
| Achievement | 10 cú (`+250 RP`, `$500`), 50 cú (`+900 RP`, `$1800`) |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, chop shop `$99–$320`/lần có rủi ro sao, bank heist `$3000–$4800`/phi vụ 4 người. Stunt cho `$40–$320` nhưng đổi lấy kỹ năng tìm ramp và hạ cánh sạch, không có rủi ro sao (trừ thưởng khi đang bị đuổi), nên là luồng thu nhập "an toàn nhưng có trần", thấp hơn phi vụ có tổ chức và không in tiền vô tội vạ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Lệch prediction client/server | Tuyệt đối không sửa `shared/sim/vehicle.ts`; server chỉ đọc `airborne/y/yaw/hp` sau khi `stepVehicle` chạy như client. |
| Bump protocol làm client cũ lỗi | `stunt?` optional, event nằm trong mảng `ev` có `default`, giữ `PROTOCOL_VERSION = 11` như hai plan đang mở. |
| Đổi POI làm mất nhà an toàn | **Không sinh POI/kind/label mới**, không đụng `generatePois` hay `city.version`; ramp/cầu có sẵn là đủ địa điểm. |
| Nhảy ổ gà/tại chỗ lấy tiền | Ngưỡng 0.6 s + 12 m + 1.5 m, cooldown 8 s và ô 40 m/45 s. |
| Xe đâm tường rồi vẫn tính combo | `collided` được OR trong suốt attempt; bất kỳ va chạm nào cũng mark `dirty`. |
| Rơi xuống vũ trụ / chết giữa chừng | `killPlayer` (`server/room.ts:1624`) và ngưỡng void (`:2154`) gọi `stunts.cancel`; không event, không thưởng. |
| Đổi xe / bị đẩy khỏi ghế / reconnect giữa lúc bay | `cancel` trong `exitVehicle`, `forceExitVehicle`, `releaseVehicle`, `teleportPlayer`, `removePlayer`; state manager không sống qua reconnect. |
| Driver rời xe nhưng `driverId` xe còn trỏ | `tick` đối chiếu attempt.driverId với `vehicle.driverId`/`player.vehicleId`, tự hủy nếu lệch. |
| Trực thăng, xe cảnh sát, xe traffic được thưởng | Eligibility chặn `heli`, `type === 'police'`, `npcTraffic`, `armoredTruck`; nhánh heli đã return trước khi gọi step stunt. |
| Payload snapshot tăng cho 64 người | `stateFor` chỉ trả state khi đang bay/combo còn hạn/6 s sau thưởng; 63 người còn lại `undefined` → bị `JSON.stringify` bỏ qua. |
| Achievement/profile cũ hỏng | Counter mới mặc định 0 (`shared/achievements.ts:20-21`), không đổi schema SQLite, không thêm daily objective. |
| Spam toast khi cú nhảy không hợp lệ | Chỉ notify khi bay đủ `minAirSec`; cú quá ngắn bị bỏ qua im lặng. |

## Definition of Done
- [ ] Cú nhảy đạt ngưỡng → HUD có airtime trên không, toast + event `stunt_landing`, tiền/RP cộng đúng, achievement counter tăng.
- [ ] Cú quá ngắn/đâm/xuống void/xe nổ/xe police/không phải driver → không thưởng, combo reset đúng.
- [ ] Combo, cooldown người/ô và cap giờ hoạt động đúng; spam cùng một ramp không in tiền.
- [ ] `stunt` chỉ xuất hiện trong snapshot của người đang nhảy (hoặc ngay sau đó), client cũ vẫn vào server.
- [ ] `shared/sim/vehicle.ts` không đổi; `city.version` không đổi; không mất nhà an toàn đã mua.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
