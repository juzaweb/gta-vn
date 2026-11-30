# GTA-VN v20 — Điên Cuồng Rampage (Thử thách săn đuổi tại danh lam)

## Mục tiêu
Thành phố đã có bắn súng, dân thường, cảnh sát, RP/achievement và các sự kiện định kỳ, nhưng người chơi không thể **tự khởi động một thử thách chiến đấu ngắn hạn**: mọi nội dung combat hiện tại đều là phi vụ/kinh tế (`missions`), sự kiện có lịch (`freemode-events`), PvP treo thưởng (`bounty-hunting`) hoặc cướp ngân hàng co-op (`bank-heist`). Trong GTA (III/VC/SA), Rampage là hoạt động tự do đặc trưng: tới một điểm nhất định, cầm một khẩu súng được cấp, dọn một số lượng mục tiêu trong thời gian giới hạn, rồi được thưởng.

Plan này thêm **một hệ thống duy nhất: Rampage server-authoritative**:
- **Khởi động bằng `E` tại 4 danh lam có sẵn** (`plaza`, `crater_arena`, `container_yard`, `night_market` — một cái ở trung tâm, mỏ, cảng, khu thương mại). Không sinh POI mới, không sửa `generatePois`: mọi thay đổi ở đó đổi `city.version` và xóa sạch nhà an toàn đã mua (`shared/city/generate.ts:176`, `server/room.ts:493`).
- **Weapon grant có kiểm soát**: cấp SMG + đạn đầy cho duration, tự nạp đạn khi reload trong lúc chạy; nếu người chơi chưa từng mở khóa SMG thì thu lại khi kết thúc, không cho mang vũ khí miễn phí ra ngoài.
- **Thử thách có thật**: 90 s để hạ 20 mục tiêu NPC (dân thường/cảnh sát) trong vòng 45 m từ danh lam. Chỉ kill NPC **trong vòng tròn, do đúng người chơi đó gây ra** mới đếm; giết người chơi khác không đếm. Rời khỏi vòng > 2 s, lên xe, chết, reconnect → hủy, không thưởng.
- **Thưởng/phạt rõ ràng**: hoàn thành → tiền + RP + counter/metric achievement, kỷ lục thời gian còn lại; thất bại → $0, RP 0, vẫn chịu cooldown 120 s. Không trừ tiền/phạt nợ.
- Tái dùng `combat`, `police`, `civilians`, `progression`, HUD/minimap/audio và phím `E` hiện có; không thêm phím, lệnh chat hay `ClientMessage` mới.

## Phạm vi
- **Trong phạm vi**: config `RAMPAGE`, `RP_REWARDS.rampageComplete`, 1 metric + 2 achievement; `RampageManager` mới; 1 field optional trên `SelfSnapshot`; 2 biến thể `GameEvent`; 1 validator; 2 callback nhỏ trên bridge của police/civilians; HUD + minimap + bản đồ `M` + audio; unit + integration test.
- **Ngoài phạm vi**: không đổi `shared/city/*` (đặc biệt `generatePois`/signature), không đổi `PROTOCOL_VERSION`, không thêm POI/NPC/vũ khí/phương tiện/phím/lệnh chat, không sửa AI cảnh sát hay luật sao (chỉ clamp tạm thời xuống tối đa 2 sao trong arena), không đổi luật bounty/casino/heist/safehouse/chop-shop/stunt-jail đang mở, không lưu kỷ lục vào SQLite, không cho phép PvP đếm vào mục tiêu.
- **Không trùng plan hiện có**: `freemode-events` là sự kiện toàn server có lịch và bảng xếp hạng; ở đây là thử thách cá nhân khởi động tức thì tại điểm cố định. `bounty-hunting` là PvP do người chơi treo tiền; `expanded-arsenal` chỉ định nghĩa vũ khí; `progression` chỉ là nơi cắm RP/achievement; `busted-jail` là kết cục bị bắt (Rampage cố tình giữ sao ≤ 2 để không bị ngắt). `chop-shop-hotwire` và `stunt-jumps-airtime` (hai nhánh đang mở) lần lượt là kinh tế xe và kỹ năng lái; Rampage là kỹ năng bắn.

## Trải nghiệm người chơi (luồng 1 lần Rampage)
1. **Tới điểm**: người chơi đi bộ tới Quảng Trường Trung Tâm (điểm Rampage). HUD hiện `[E] Bắt đầu Rampage · Quảng Trường Trung Tâm · 20 mục tiêu / 90s`; bản đồ `M` và minimap tô vòng tròn vàng quanh danh lam.
2. **Bắt đầu**: nhấn `E`. Server kiểm tra đang đứng trong bán kính, không trong xe/heist, không đang hết cooldown, điểm chưa có người khác chiếm. Hợp lệ → broadcast `[Rampage] <tên> đã thách thức Quảng Trường Trung Tâm: 20 mục tiêu trong 90 giây!`, cấp SMG + đạn, đặt `wanted = max(wanted, 1)` để có cảnh sát làm mục tiêu, HUD mở panel `RAMPAGE 01:30 · 0/20`.
3. **Trong thử thách**: hạ dân thường/cảnh sát trong vòng 45 m → HUD tăng bộ đếm, mỗi kill có tiếng "ting" ngắn. Đạn SMG tự đầy mỗi lần `R`. Wanted bị giữ ở tối đa 2 sao trong lúc chạy (đủ cảnh sát, không bị BUSTED).
4. **Hoàn thành**: đạt 20 kill → end ngay. Toast `RAMPAGE HOÀN THÀNH · +$740 · +220 RP · 28s`, `audio.rampageEnd(true)`, broadcast `[Rampage] <tên> đã dọn sạch 20 mục tiêu tại <tên điểm>!`. Tiền/RP cộng server-side, `rampagesCleared += 1`, cooldown 120 s bắt đầu.
5. **Thất bại**: hết giờ mà chưa đủ kill, ra khỏi vòng > 2 s, lên xe, bị hạ gục hoặc disconnect → end không thưởng, toast ngắn `[Rampage] Thất bại: rời khỏi khu vực` (hoặc `hết giờ` / `bị hạ gục`), `audio.rampageEnd(false)`, cooldown vẫn áp dụng. SMG bị thu lại nếu đây là lần đầu người đó được cấp.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const RAMPAGE = {
    /** LandmarkKind được phép làm đấu trường; cố định để city.version không đổi. */
    arenas: ['plaza', 'crater_arena', 'container_yard', 'night_market'] as const,
    radius: 45,
    /** Tầm nhấn E quanh tâm danh lam. */
    interactExtraRadius: 8,
    durationSec: 90,
    targetKills: 20,
    cooldownSec: 120,
    /** Grace trước khi coi là bỏ của vòng. */
    leaveGraceSec: 2,
    maxGlobal: 4,
    weapon: 'smg' as const,
    maxWanted: 2,
    payoutBase: 350,
    payoutPerKill: 15,
    payoutPerSecLeft: 3,
    maxPayout: 900,
    rpPerKill: 4,
    maxRp: 260,
    hudDecaySec: 3,
  } as const;
  ```
  Thêm `rampageComplete: 140` vào `RP_REWARDS`. **Không bump `PROTOCOL_VERSION`** (đang có plan `busted-jail` dự kiến chiếm bước 11→12); field/event mới đều optional/additive, client cũ rơi qua nhánh `default` của `applyEvents`.
- **Arena từ landmark có sẵn (`shared/city/generate.ts:151,174`)**: `city.landmarks` đã chứa 14 danh lam với tọa độ ổn định. Thêm **helper thuần** `rampageArenas(landmarks)` trong `shared/city` (hoặc `shared/city/poi.ts`) lọc theo `RAMPAGE.arenas`; helper chỉ đọc dữ liệu, không đổi signature hash nên `city.version` giữ nguyên. Server gọi lúc khởi tạo `GameRoom`, client gọi lúc nhận `welcome` (`src/game/game.ts:323`) — hai bên cùng một danh sách, không gửi thêm payload.
- **Trạng thái nằm trong manager (`server/rampage.ts` mới)**: không thêm field dài hạn lên `ServerPlayer`. Mỗi attempt lưu `{ playerId, token, arenaId, startedAt, endsAt, kills, smgGranted, leftAt }` trong `Map<playerId, RampageAttempt>`; `occupied: Map<arenaId, playerId>`, `cooldownUntil: Map<token|playerId, number>`, `bestSecLeft: Map<token, number>` (chỉ trong phiên, reset khi restart).
  ```ts
  export type RampageFailReason = 'timeout' | 'left-arena' | 'death' | 'vehicle' | 'disconnect';
  export interface RampageRoomBridge {
    now(): number;
    players: Map<number, ServerPlayer>;
    events: GameEvent[];
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
    awardRp(player: ServerPlayer, amount: number): void;
    bump(player: ServerPlayer, metric: AchievementMetric, by: number): void;
    addWanted(player: ServerPlayer, stars: number, increment: boolean): void;
    isInHeist(playerId: number): boolean;
  }
  export class RampageManager {
    start(player: ServerPlayer, arena: Landmark, now: number, room: RampageRoomBridge): RampageStartResult;
    onNpcKilled(killerId: number, x: number, z: number, room: RampageRoomBridge): void;
    tick(now: number, room: RampageRoomBridge): void;
    abort(playerId: number, reason: RampageFailReason, room: RampageRoomBridge): void;
    forget(playerId: number, room: RampageRoomBridge): void;
    snapshot(playerId: number, now: number): RampageSnapshot | null;
    arenaUnder(x: number, z: number): Landmark | null;
  }
  ```
  `start` là nơi duy nhất cấp SMG/ghi cooldown; `onNpcKilled` là nơi duy nhất tăng `kills`; `tick` là nơi duy nhất tính tiền/RP và đẩy event kết thúc. Manager không đọc input, không render, không tin client.
- **Hook kill NPC tối thiểu**: thêm callback optional `onNpcKilled?(killerId: number, x: number, z: number)` vào bridge của `server/police.ts:41` (`PoliceRoomBridge`) và `server/civilians.ts:39` (`CivilianRoomBridge`), gọi **một lần ngay khi NPC chết và có attacker** tại `server/police.ts:184-200` và `server/civilians.ts:226-241`. `GameRoom` implement callback bằng `rampage.onNpcKilled(...)`. Không đụng `awardRp` (vốn bị cap hourly) nên đếm Rampage không bị limit bởi RP cap.
- **Không có ClientMessage mới**: dùng `InteractMessage` (`E`) đã có trong `gameServer.ts:231` → `GameRoom.handleInteract` (`server/room.ts:1854`). `E` trong tầm arena được xử lý **trước** POI thường nhưng **sau** heist/bounty/taxi để không chiếm luồng giao tiền `fence`. Client `game.ts:850-880` gọi `sendInteract()` khi đứng gần danh lam; không gửi tọa độ/kill count.
- **Không lưu SQLite**: cooldown/kỷ lục chỉ trong bộ nhớ như `taxi`/`stunt` — reconnect trong lúc chạy = hủy attempt, không cho "đợi offline rồi nhận thưởng".

## Protocol
- Thêm vào `SelfSnapshot` (optional, client đọc `?? null`; **chỉ gửi cho người đang có attempt hoặc trong `hudDecaySec` sau khi end**):
  ```ts
  interface RampageSnapshot {
    arenaId: number;
    name: string;
    timeLeft: number;
    kills: number;
    target: number;
    x: number;
    z: number;
    /** True khi đã ra khỏi vòng quá `leaveGraceSec` (sắp bị hủy). */
    leaving: boolean;
  }
  rampage?: RampageSnapshot | null;
  ```
  Số làm tròn 2 chữ số bằng `r2` (`server/room.ts:199`); không gửi cho 63 người còn lại.
- Thêm 2 biến thể `GameEvent`:
  ```ts
  | { k: 'rampage_started'; id: number; arena: number; name: string }
  | { k: 'rampage_ended'; id: number; success: boolean; kills: number; payout: number; rp: number; reason?: RampageFailReason }
  ```
  Dùng cho toast/killfeed kiểu sự kiện + audio; `reason` chỉ có khi `success === false`.
- Thêm `isValidRampageSnapshot` dùng chung `isNum`/`isInt` (`shared/protocol.ts:575-585`): `arenaId >= 1`, `name` không rỗng, `timeLeft >= 0`, `kills >= 0`, `target >= 1`, `leaving` là boolean.
- **Không đổi** `ClientMessage`, `ServerMessage` union, `PlayerRow`, `VehicleRow`, `WelcomeMessage` hay `PROTOCOL_VERSION`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `RAMPAGE`; `RP_REWARDS.rampageComplete = 140`. |
| `shared/achievements.ts` | Thêm metric `'rampagesCleared'` vào `AchievementMetric`/`TRACKED_METRICS`; 2 achievement `ramp_5` (5 lần, 200 RP/$400) và `ramp_25` (25 lần, 600 RP/$1200). |
| `shared/city/poi.ts` (hoặc `shared/city/index`) | Helper thuần `rampageArenas(landmarks)` lọc theo `RAMPAGE.arenas`; **không** sửa `generatePois`/signature/`city.version`. |
| `shared/protocol.ts` | `RampageSnapshot`, `SelfSnapshot.rampage?`, 2 event, `isValidRampageSnapshot`. |
| `server/rampage.ts` (mới) | `RampageManager`: `start`, `onNpcKilled`, `tick`, `abort`, `forget`, `snapshot`, `arenaUnder`; grant/thu SMG, cooldown, clamp wanted, payout/RP. |
| `server/police.ts`, `server/civilians.ts` | Thêm `onNpcKilled?` vào bridge + gọi khi NPC chết có attacker (2 chỗ). |
| `server/progression.ts` | `'rampage'` trong `RpReason` (`:24`) và `BASE_REWARDS` (`:71`); bridge `bump` đã có sẵn. |
| `server/room.ts` | Khởi tạo manager; implement 2 callback; nhánh `start` trong `handleInteract` (`:1854`); refill SMG trong `handleReload` (`:1834`); `abort` trong `killPlayer` (`:1624`)/`enterVehicle` (`:1651`)/void (`2154`); `forget` trong `removePlayer` (`:402`); hook `tick` (`:2218-2229`); `rampage` trong `snapshotFor` (`:2767-2815`). `gameServer.ts` không đổi. |
| `src/game/game.ts` | Giữ `city.landmarks` từ `welcome` (`:323`); prompt `[E]` ở `:850-880` và `:1394-1454`; đưa `self.rampage` vào `HudState`; xử lý 2 event trong `applyEvents` (`:1571+`). |
| `src/ui/hud.ts`, `src/styles.css` | `HudState.rampage?`, panel timer + thanh `kills/target`, cảnh báo `Rời khu vực!`, toast màu vàng cam. |
| `src/render/minimap.ts`, `src/ui/map.ts` | Vòng tròn vàng + nhãn tên tại 4 arena (dùng landmark, không phải POI); nhấp nháy khi đang chạy. |
| `src/game/audio.ts` | 3 cue tổng hợp bằng `tone`/`noiseBurst` có sẵn: `rampageStart()`, `rampageKill()`, `rampageEnd(success)`. |
| `tests/rampage.test.ts` (mới), `tests/protocol.test.ts`, `tests/progression.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test manager, validator, 26 achievement, integration 2 client, khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **Chọn arena**: `rampageArenas(city.landmarks)` trả đúng 4 entry theo config. `arenaUnder(x,z)` dùng `dist2XZ` (`shared/math.ts`), ưu tiên arena gần nhất nếu vòng tròn chồng lấp (thực tế 4 điểm cách xa nhau). Client dùng cùng helper để vẽ vòng và prompt.
2. **Bắt đầu (`handleInteract`)**: sau heist/bounty/taxi, nếu `player.vehicleId === null`, `!player.dead`, `!this.heists.isParticipant(player.id)` và có `arenaUnder(player.move.x, player.move.z, RAMPAGE.interactExtraRadius)` → `rampage.start(...)`. Kiểm tra `now >= cooldownUntil`, `occupied.size < maxGlobal`, arena chưa bị chiếm. Thành công: `addWanted(player, 1, false)` (chỉ khi đang 0 sao), grant SMG (`unlockWeapon` + `switchWeapon` từ `shared/sim/combat.ts:206,322`, lưu `smgGranted`), `events.push({k:'rampage_started'})`. Thất bại: `notify` cụ thể (`cooldown` / `đang có người chơi khác` / `đang trong heist` / `phải xuống xe`), return sớm **không** rơi vào POI thường.
3. **Đếm kill**: `onNpcKilled(killerId, x, z)` → bỏ qua nếu không có attempt, nếu `dist2XZ(x, z, arena.x, arena.z) > RAMPAGE.radius²`, hoặc NPC do xe/cảnh sát hạ (bridge chỉ gọi khi có `attacker` là player). Còn lại `attempt.kills += 1`; không cộng tiền/RP riêng cho từng kill (NPC đã trả `CIVILIANS.moneyMin..max` / `POLICE.killReward` như hiện tại). Giết người chơi khác (`room.damage`) **không** gọi callback này.
4. **Wanted & jail**: mỗi tick trong attempt, `player.wanted = Math.min(player.wanted, RAMPAGE.maxWanted)` và reset `evadeTimer` như AI thường. Cảnh sát vẫn spawn/tấn công, nhưng không bao giờ đạt 3 sao → plan `busted-jail` (`minStars: 3`) không ngắt Rampage. Sau khi end, clamp dừng, `wanted` hiện tại (≤2) tiếp tục luật cũ.
5. **Đạn**: `handleReload` gọi `startReload`; nếu attempt active và `player.loadout.current === 'smg'`, đặt `ammo.smg.mag = WEAPONS.smg.magSize`, `ammo.smg.reserve = WEAPONS.smg.reserveMax` trước khi reload → "đạn vô hạn" mà không đổi `WeaponSpec`. Khi end, nếu `smgGranted` thì xóa bit SMG khỏi `unlocked` và đưa `ammo.smg` về `{mag:0,reserve:0}`; nếu người chơi vốn đã có SMG thì giữ nguyên.
6. **Kết thúc thành công**: ngay khi `kills >= target` hoặc trong `tick` khi đạt ngưỡng: `timeLeft = max(0, endsAt - now)`, `payout = min(maxPayout, payoutBase + kills*payoutPerKill + floor(timeLeft)*payoutPerSecLeft)`, `rp = min(maxRp, RP_REWARDS.rampageComplete + kills*rpPerKill)`. Gọi `awardMoney` (đã `profiles.save`), `awardRp('rampage')`, `bump('rampagesCleared')`, flush progression; lưu `bestSecLeft` nếu cao hơn; `occupied.delete`, `cooldownUntil = now + 120`; đẩy `{k:'rampage_ended', success:true}`.
7. **Kết thúc thất bại / hủy**: `tick` phát hiện `now >= endsAt` → `'timeout'`; `dist2XZ(player, arena) > radius` liên tục > 2 s → `'left-arena'`; `killPlayer` → `'death'`; `enterVehicle` (ghế lái **hoặc** phụ) → `'vehicle'`; `removePlayer` → `'disconnect'`. Mọi đường cùng gọi `finish(success=false)`: không tiền/RP, không metric, vẫn giải phóng arena + set cooldown, đẩy event có `reason`, thu SMG nếu granted. `removePlayer` gọi `forget` để dọn map/cooldown cũ theo token.
8. **Snapshot/UI**: `snapshotFor` chỉ gắn `self.rampage = rampage.snapshot(player.id, now)` khi có giá trị. Client không tự tính thời gian/kills/tiền; `self.rampage` quyết định panel HUD, event quyết định toast/audio. Arena vẫn hiện vòng trên minimap/`M` ngay cả khi không có attempt để người chơi biết chỗ tới.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, achievement, city helper & protocol**:
  - `shared/config.ts`: `RAMPAGE`, `RP_REWARDS.rampageComplete`.
  - `shared/achievements.ts`: metric + `TRACKED_METRICS` + 2 entry (tổng 24 → 26).
  - `shared/city/poi.ts`: helper `rampageArenas`; test khóa `city.version` không đổi.
  - `shared/protocol.ts`: `RampageSnapshot`, `SelfSnapshot.rampage?`, 2 event, validator.
- [ ] **P2 — Server manager & integration**:
  - Tạo `server/rampage.ts` với vòng đời attempt, cooldown, grant/thu SMG, payout, clamp wanted.
  - `server/police.ts` + `server/civilians.ts`: callback `onNpcKilled`.
  - `server/progression.ts`: reason `rampage`.
  - `server/room.ts`: hook `handleInteract`/`handleReload`/`killPlayer`/`enterVehicle`/void/`removePlayer`/`tick`/`snapshotFor`; giữ nguyên thứ tự ưu tiên heist/bounty/taxi.
- [ ] **P3 — Client HUD, map & audio**:
  - `src/game/game.ts`: landmark list, prompt, HUD state, toast.
  - `src/ui/hud.ts` + `src/styles.css`, `src/render/minimap.ts`, `src/ui/map.ts`, `src/game/audio.ts`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/rampage.test.ts` (mới, clock giả + room stub): start đúng điều kiện; từ chối khi đang trong xe/heist/cooldown/arena bận; 20 kill trong 90 s → payout `min(900, 350 + 20*15 + floor(timeLeft)*3)`, RP `min(260, 140 + 20*4)`, event `rampage_ended` success, metric +1; kill ngoài vòng/kill player khác/kill do xe không đếm; hết giờ, rời vòng > 2 s, chết, lên xe, reconnect → fail $0/RP 0 + `reason` đúng + cooldown vẫn set; SMG bị thu nếu chưa từng mở, giữ nếu đã có; reload refill đạn; wanted không vượt 2 trong attempt.
- `tests/protocol.test.ts`: `isValidRampageSnapshot` chấp nhận `kills = 0`, `timeLeft = 0`, từ chối NaN/âm/field thiếu/`leaving` không phải boolean; `parseClientMessage` vẫn chấp nhận `interact`.
- `tests/progression.test.ts`: expectation `ACHIEVEMENTS` 24 → 26, id unique; `bump('rampagesCleared')` mở đúng `ramp_5`/`ramp_25`.
- `tests/server.test.ts`: 2 client, client A đứng tại `plaza`, gửi `interact` → nhận `rampage_started` + `self.rampage`; inject kill NPC trong vòng bằng API bridge → HUD đếm tăng; đạt target → money tăng đúng, RP tăng, nhận `rampage_ended`; client B không nhận `self.rampage` nhưng nhận event chung; spam `E` trong 120 s không tạo attempt thứ 2.
- `tests/city.test.ts`: `generateCity` vẫn trả 4 landmark đúng, `city.version` khớp fixture hiện tại (không sửa generator).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế & thời gian
| Hạng mục | Giá trị |
|---|---|
| Đấu trường | 4 danh lam có sẵn (1 trung tâm / 1 mỏ / 1 cảng / 1 thương mại), bán kính 45 m |
| Mục tiêu / thời hạn | 20 kill NPC / 90 s; phải ở trong vòng (grace 2 s), đi bộ |
| Payout | `$350 + $15/kill + $3/giây còn lại`, trần `$900`; điển hình `$740` khi còn 28 s |
| RP | `140 + 4/kill`, trần `260`; ~`220` cho 20 kill |
| Cooldown | `120 s`/người sau mọi attempt (kể cả thất bại); 1 attempt/arena toàn server |
| Achievement | 5 lần (200 RP/$400), 25 lần (600 RP/$1200) — cộng ~$1600 cho 25 lần |
| Wanted | Bắt đầu 1 sao nếu đang 0; clamp tối đa 2 sao trong attempt |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, stunt jump tối đa `$140`/25 s, bank heist `$3000–$4800`/phi vụ 4 người. Rampage trả ~`$740`/90 s nhưng người chơi phải tìm arena, sống sót giữa cảnh sát/dân thường hoảng loạn, bắn đủ 20 mục tiêu và chịu rủi ro bị hạ gục (mất attempt + cooldown). Không tạo tiền từ đứng yên, không in RP vô hạn nhờ cooldown + trần + cap theo số kill.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa POI làm đổi `city.version`, mất nhà an toàn đã mua | Dùng landmark có sẵn + helper chỉ đọc; test khóa `city.version` trong `tests/city.test.ts`. |
| Client giả mạo kill / tọa độ | Không có message mới; `onNpcKilled` chỉ được gọi từ `police.ts`/`civilians.ts` sau khi server `castPellets`/`damageCop`/`damageCivilian` xác nhận; vị trí lấy từ attacker do server lưu. |
| Farm bằng cách bắn dân thường rồi chạy ra khỏi vòng | Kill ngoài `RAMPAGE.radius` không đếm; rời vòng > 2 s hủy; cooldown 120 s cả khi fail. |
| Bị BUSTED ngắt giữa thử thách khi plan jail lên | Clamp `wanted <= 2` trong attempt (jail `minStars: 3`); sau end trả lại luật sao bình thường. |
| Free SMG mang ra ngoài | Chỉ grant khi start; nếu `smgGranted` thì thu bit + reset ammo ở mọi đường `finish`; nếu đã mua sẵn thì giữ nguyên. |
| Trùng luồng giao tiền heist tại `fence` / bảng bounty | `handleInteract` giữ thứ tự heist → bounty → taxi → rampage → POI; `isInHeist` chặn start. |
| Nhiều người cùng chiếm một arena, NPC pool cạn | `occupied` map 1 người/arena, `maxGlobal = 4`; 240 dân thường + 32 cảnh sát đủ cho 20 kill/90 s. |
| Reconnect để né thất bại rồi nhận thưởng | Mọi state nằm trong memory; `removePlayer` hủy attempt, không ghi SQLite, không trả tiền. |
| Đổi xe/ghế giữa chừng để claim kill của người khác | Attempt gắn `playerId`; `enterVehicle` (mọi ghế) gọi abort; kill của người chơi khác không đếm. |
| Phình snapshot | `self.rampage` chỉ gửi cho 1 người có attempt (+ `hudDecaySec`); 7 field, số làm tròn `r2`. |
| Client cũ không hiểu field/event | `rampage?` optional, event nằm trong mảng `ev` có nhánh `default`; không bump protocol để tránh xung đột với `busted-jail`. |
| Thêm achievement lệch progression/store | `unlockedAchievements` lọc theo id đã lưu (`achievements.ts:134`); metric mới nằm trong `counters: Record<string, number>`; không đổi schema SQLite; cập nhật test 24 → 26. |

## Definition of Done
- [ ] Đứng tại 1 trong 4 danh lam, HUD hiện `[E] Rampage`; nhấn `E` → SMG/đạn được cấp, `rampage_started`, panel đếm giờ mở.
- [ ] 20 kill NPC trong vòng → money/RP đúng công thức, `rampage_ended success`, achievement counter +1, cooldown 120 s, kỷ lục cập nhật.
- [ ] Hết giờ / rời vòng / lên xe / chết / reconnect → $0, RP 0, `reason` đúng, SMG thu lại nếu mới cấp, cooldown vẫn áp dụng.
- [ ] Kill ngoài vòng, kill người chơi khác, kill do xe không đếm; wanted trong attempt không vượt 2 sao.
- [ ] Không thêm POI, `city.version` không đổi, không mất nhà an toàn đã mua; không thêm phím/lệnh chat.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
