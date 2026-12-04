# GTA-VN v19 — Ca Trực Cứu Thương (Ambulance Vigilante)

## Mục tiêu
Thành phố đã có phi vụ kiếm tiền (cướp tiệm, giao hàng, heist), sự kiện định kỳ, bounty, taxi và nhiều loại xe, nhưng lại thiếu một công việc **tự khởi động, lặp lại được và có kỹ năng**: không có việc cụ thể để làm khi đang ngồi trong một chiếc xe đặc biệt. GTA San Andreas có Vigilante: lên xe cứu thương, nhận một ca, chở bệnh nhân tới bệnh viện trong thời hạn, mỗi lần thành công lên một cấp và thưởng cao hơn.

Plan này thêm **đúng một hệ thống: ca trực cứu thương server-authoritative**:
- **Xe cứu thương (`ambulance`)** — loại phương tiện thứ 7, đậu sẵn tại 4 điểm điều phối suy ra từ `CLUSTER_HUBS`/`city.spawns` (không sinh POI, không đổi `generatePois`/`city.version`).
- **Ca trực theo cấp 1–12**: nhấn `E` trong xe tại điểm điều phối để bắt đầu; server sinh bệnh nhân quanh khu vực, người chơi tới chỗ, dừng xe, nhấn `E` để đón rồi chở về điểm điều phối, nhấn `E` để giao. Mỗi ca có đồng hồ đếm ngược; giao thành công → cấp tiếp theo, hết giờ/ xe hỏng/ xuống xe → kết thúc ca.
- **Thưởng tăng theo cấp** ($60 khi đón + $120–$540 khi giao, + RP), lưu tiến trình cứu chữa vĩnh viễn vào progression (counter `rescues`, 3 thành tựu). Không phạt tiền khi thất bại.
- **Không tin client**: bệnh nhân, vị trí, đồng hồ, số cấp và tiền đều do server quyết; client chỉ gửi `E` như mọi interact hiện có.
- **Tái dùng toàn bộ hạ tầng**: `E`, `InputMessage`, cờ đèn/siren, `tickVehicles` wreck/respawn, HUD prompt/panel, minimap, audio, progression.

## Phạm vi
- **Trong phạm vi**: thêm 1 `VehicleType` + spec/render, 4 điểm điều phối suy ra từ city có sẵn, config `VIGILANTE`, `RP_REWARDS`, 2 metric + 3 achievement, `VigilanteManager` server-authoritative, 2 field optional trong snapshot + 4 biến thể `GameEvent` + validator, HUD/minimap/effects/audio, unit + integration test.
- **Ngoài phạm vi**: không thêm POI, NPC dân sự mới, vũ khí, phím hay lệnh chat; không đổi `generatePois`, `city.version`, terrain hay vật lý `stepVehicle` (chỉ dùng spec xe mới); không đổi AI cảnh sát/luật sao, bounty, casino, heist, chop-shop, jail; không làm xe cứu hỏa, máy bay, nước/bơi; không bump `PROTOCOL_VERSION` (mọi field/new event đều optional, xe lạ rơi về `sedan` ở client cũ); không lưu ca đang chạy vào SQLite (reconnect kết thúc ca như heist).
- **Không trùng plan hiện có**: `economy-shops-missions` định nghĩa cướp tiệm/giao hàng có POI cố định — ở đây là công việc tự khởi động, mục tiêu động và không có POI mới; `taxi` là đi tắt giá cố định giữa 4 hub — ở đây là lái xe thật, đón/trả bệnh nhân; `freemode-events` là sự kiện toàn server có lịch — ở đây là ca cá nhân bất cứ lúc nào; `living-city-vehicle-damage` định nghĩa hỏng/nổ xe — ở đây chỉ gọi vòng đời wreck/respawn có sẵn; `rampage-challenge` (PR đang mở) là dọn NPC bằng súng theo thời hạn — ở đây là cứu người bằng xe, không bắn; `weapon-mods-ammu-nation` (PR đang mở) độ súng, không đụng xe cứu thương; `reputation-progression` chỉ là chỗ cắm RP/achievement. Các plan collectibles/fishing/stock-market/stunt-jumps không chạm hệ thống này.

## Trải nghiệm người chơi (luồng 1 ca cứu thương)
1. Người chơi thấy chiếc xe cứu thương trắng đỏ đậu tại điểm điều phối gần hub nhất (downtown / cảng / mỏ / thị trấn tây). Nhấn `F` vào ghế lái; còi và đèn cảnh báo bật nhẹ.
2. Đứng yên trong vòng 6 m của điểm điều phối, HUD hiện `[E] Bắt đầu ca cứu thương · Cấp 1`. Nhấn `E`: server phát `vigilante_start`, mở đồng hồ 100 s và sinh bệnh nhân đầu tiên cách đó 80–260 m; minimap hiện dấu chéo đỏ, HUD hiện `CA CỨU THƯƠNG · Cấp 1 · 1:40 · 0/3`.
3. Lái tới bệnh nhân, dừng xe (≤ 2 m/s trong 0.8 s) trong bán kính 3.5 m, HUD hiện `[E] Đón bệnh nhân`. Nhấn `E`: bệnh nhân biến mất, xe chở 1 người, cộng ngay $60; đồng hồ không dừng.
4. Lái về điểm điều phối, dừng xe, HUD hiện `[E] Giao bệnh nhân · +$155 · +30 RP`. Nhấn `E`: cộng tiền/RP, counter `rescues` tăng, cấp lên 2, đồng hồ cộng thêm 12 s, bệnh nhân mới xuất hiện. Mỗi ca tối đa 3 bệnh nhân tồn tại cùng lúc và tối đa 12 cấp.
5. Hết giờ, xe nổ/hỏng, xuống xe, chết hoặc reconnect → `vigilante_end`, không phạt tiền; thành tựu ở mốc 10/50 lần cứu và cấp 12 vẫn giữ lại.
6. Xe bị người khác chiếm hoặc bệnh nhân do ca khác sinh ra → không đón được; chỉ tài xế đang có ca nhận tiền.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export type VehicleType = /* 6 loại cũ */ | 'ambulance';
  export const VIGILANTE = {
    dispatchRadius: 6,
    patientRadius: 3.5,
    stopSpeed: 2,
    stopSec: 0.8,
    spawnRadius: 260,
    minSpawnRadius: 80,
    maxPatients: 3,
    patientLifetime: 75,
    levelTimeBase: 100,
    levelTimePerLevel: 12,
    maxLevel: 12,
    pickupCash: 60,
    deliverCashBase: 120,
    deliverCashPerLevel: 35,
    maxPayout: 900,
    bayCooldownSec: 20,
  } as const;
  ```
  `VEHICLES.ambulance` dùng `index: 6`, `maxSpeed: 28`, `accel: 10`, `seats: 2`, `radius: 1.6`, `height: 2.2`, `maxHp: 260`, colors trắng/đỏ; thêm vào cuối `VEHICLE_ORDER` và `VEHICLE_BY_INDEX` — **không đổi index 0–5**, nên `VehicleRow` và client cũ vẫn đọc đúng 6 loại cũ (`VEHICLE_BY_INDEX[row[1]] ?? 'sedan'` ở `src/net/prediction.ts:178`).
  Thêm `vigilanteDelivery: 30`, `vigilanteComplete: 600` vào `RP_REWARDS` (`:797`); RP không cấp theo level unlock.
- **Điểm điều phối không đổi bản đồ**: `VigilanteManager` lấy 4 `CLUSTER_HUBS` (`shared/city/types.ts:273`), chọn `city.spawns` gần nhất mỗi hub thỏa `isPositionFree(this.city, x, z, 2.6)` (`shared/city/generate.ts`), lùi vào 8 m theo hướng đường nếu cần; lưu `{id, x, z, y, yaw}`. `GameRoom` tạo 4 xe `ambulance` với `spawnSpot` là 4 điểm này trong constructor (`server/room.ts:249`) → tái dùng hoàn toàn vòng đời `wrecked → respawn` của `tickVehicles` (`:2260`).
- **Manager server-authoritative (`server/vigilante.ts` mới)**:
  ```ts
  export interface VigilanteRoomBridge {
    city: CityLayout;
    world: StepWorld;
    now(): number;
    random: () => number;
    players: Map<number, ServerPlayer>;
    vehicles: Map<number, ServerVehicle>;
    notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
    broadcastEvent(event: GameEvent): void;
    awardRp(player: ServerPlayer, amount: number): void;
    bump(player: ServerPlayer, metric: AchievementMetric, by?: number): void;
    flushProgression(player: ServerPlayer): void;
  }
  export class VigilanteManager {
    readonly bays: DispatchBay[];
    constructor(city: CityLayout, world: StepWorld, random: () => number);
    handleInteract(player: ServerPlayer, now: number, room: VigilanteRoomBridge): boolean;
    tick(dt: number, now: number, room: VigilanteRoomBridge): void;
    end(playerId: number, reason: EndReason, room: VigilanteRoomBridge): void;
    stateFor(playerId: number): VigilanteState | undefined;
    rowsFor(playerId: number): PatientRow[];
  }
  ```
  `handleInteract` trả `true` khi đã xử lý để `GameRoom.handleInteract` (`:1854`) dừng các nhánh POI khác. `tick` đếm giờ, hết hạn bệnh nhân, dọn ca của player ngắt kết nối/xuống xe/xe nổ.
- **Trạng thái bệnh nhân**: `{id, x, y, z, assignedTo, expiresAt, zone}` chỉ nằm trong manager; mỗi bệnh nhân gắn `assignedTo = player.id`, nên không ai khác đón được. Spawn dùng `random` của room (server-owned), `isLand` + `isPositionFree` + quét vòng tròn 8 m nếu điểm đầu bị chắn; tối đa 3 ca đồng thời.
- **Tiến triển (`shared/achievements.ts`, `server/progression.ts`)**: thêm 2 metric `rescues` và `vigilanteLevel` vào `AchievementMetric`/`TRACKED_METRICS` (`:3`, `:64`), spec `rescue_10` (metric `rescues`, target 10, +150 RP/$300), `rescue_50` (target 50, +500 RP/$1.000), `vigilante_12` (metric `vigilanteLevel`, target 12, +600 RP/$1.200 — `bump(player, 'vigilanteLevel', level, this)` chỉ gọi một lần khi ca chạm cấp 12). `RpReason` nhận thêm `'vigilanteDelivery' | 'vigilanteComplete'` với `BASE_REWARDS` tương ứng. Cập nhật `expect(ACHIEVEMENTS).toHaveLength(27)` tại `tests/progression.test.ts:64`.
- **Không có ClientMessage mới**: đón/giao/bắt đầu đều là `E` (`InteractMessage` hiện có). `InputMessage.lights` đã có cho đèn; còi là tự động theo ca, không cần input.

## Protocol
- Thêm vào `shared/protocol.ts` (toàn bộ optional/additive, client/server cũ bỏ qua an toàn):
  ```ts
  export interface VigilanteState {
    active: boolean;
    level: number;
    timeLeft: number;
    carrying: number; // 0 hoặc 1
    delivered: number;
    zone: number;     // index vào CLUSTER_HUBS
  }

  /** `[id, x, y, z, timeLeft, assignedTo]` */
  export type PatientRow = [number, number, number, number, number, number];

  // SelfSnapshot:
  vigilante?: VigilanteState;

  // SnapshotMessage:
  pt?: PatientRow[];

  // GameEvent:
  | { k: 'vigilante_start'; id: number; zone: number }
  | { k: 'vigilante_pickup'; id: number; patientId: number }
  | { k: 'vigilante_deliver'; id: number; level: number; payout: number; rp: number; total: number }
  | {
      k: 'vigilante_end';
      id: number;
      level: number;
      delivered: number;
      reason: 'timeout' | 'wrecked' | 'exit' | 'left' | 'death' | 'complete';
    }
  ```
- Thêm `isValidVigilanteState` và `isValidPatientRow` theo pattern `isValidTaxiStateMessage`/`isValidBountySnapshot` (`shared/protocol.ts:855`, `:843`): `level >= 0 && <= VIGILANTE.maxLevel`, `timeLeft >= 0`, `carrying` là 0/1, `zone` trong `0..3`, row đúng 6 số finite và `id/assignedTo >= 1`.
- **Không đổi** `ClientMessage`, `ServerMessage` union, `PlayerRow`, `VehicleRow`, `WelcomeMessage` hay `PROTOCOL_VERSION = 11`. Event mới nằm trong mảng `ev` có nhánh `default` (`src/game/game.ts:1740`); index xe 6 rơi về `sedan` ở client cũ thay vì crash.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `VehicleType` + `VEHICLES.ambulance` (index 6), `VEHICLE_ORDER`/`VEHICLE_BY_INDEX`, `VIGILANTE`, `RP_REWARDS.vigilanteDelivery`/`vigilanteComplete`. |
| `shared/achievements.ts` | Metric `rescues` + 3 achievement; cập nhật `TRACKED_METRICS`. |
| `shared/protocol.ts` | `VigilanteState`, `PatientRow`, `SelfSnapshot.vigilante?`, `SnapshotMessage.pt?`, 4 `GameEvent`, 2 validator. |
| `server/vigilante.ts` (mới) | `VigilanteManager`: bay, sinh bệnh nhân, state machine, pickup/deliver/end, chống farm. |
| `server/progression.ts` | `RpReason += 'vigilanteDelivery' | 'vigilanteComplete'`, `BASE_REWARDS` tương ứng. |
| `server/room.ts` | Khởi tạo manager + 4 xe cứu thương (`:249`); nhánh `vigilante.handleInteract` trong `handleInteract` (`:1854`, trước heist/bounty nhưng chỉ khi đang lái ambulance tại bay); hook `vigilante.tick` trong `tick` (`:2137`); end ca trong `removePlayer` (`:402`), `killPlayer` (`:1624`) và `forceExitVehicle` (`:2906`); `self.vigilante` + `snap.pt` trong `snapshotFor` (`:2689`). |
| `server/gameServer.ts` | Không đổi — `interact`/snapshot/event đã có sẵn; test integration xác nhận 4 event mới đi qua wire. |
| `src/render/car.ts` | `CarVisual` nhận diện `ambulance`: thân trắng, sọc đỏ, cụm đèn trên nóng nhấp nháy theo `sirenActive` (`update` đã có tham số này ở `:358`). |
| `src/render/effects.ts` | `syncPatients(rows)` theo mẫu `syncGrenades` (`:164`): dấu chéo đỏ + vòng sáng dưới đất; `vigilantePickup(x, y, z)`. |
| `src/render/minimap.ts` | Tham số `patients: readonly PatientRow[]` cuối `draw` (`:93`), vẽ dấu chéo đỏ. |
| `src/ui/hud.ts`, `src/styles.css` | `HudState.vigilante?: VigilanteState | null` (`:10`), panel cấp/thời hạn/chở bệnh nhân, prompt `[E]` ưu tiên khi trong xe cứu thương. |
| `src/game/audio.ts` | 3 cue: `vigilanteStart()`, `vigilantePickup()`, `vigilanteDeliver()`; tái dùng `siren()` cho còi. |
| `src/game/game.ts` | `handleSnapshot` (`:398`) lưu state/rows; `handleServerError` không đổi; `updateActions` (`:838`) gửi `sendInteract` khi có prompt ca; `applyEvents` (`:1571`) xử lý 4 event mới; truyền patients vào `minimap.draw`. |
| `tests/vigilante.test.ts` (mới), `tests/sim.test.ts`, `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/progression.test.ts` | Test state machine, spec xe trong `stepVehicle`, validator, integration 2 client, cập nhật assert 27 achievement. |
| `docs/plans/2026-12-04-ambulance-vigilante-plan.md`, `TASKS.md` | Plan này + một dòng task checkbox. |

## Cơ chế gameplay chi tiết
1. **Khởi tạo**: `GameRoom` constructor (`:249`) tạo `this.vigilante = new VigilanteManager(this.city, this.world, this.random)`, rồi tạo 4 xe `ambulance` tại `manager.bays` y hệt cách tạo xe đậu/parking (`:265`), gắn `spawnSpot` để `tickVehicles` tự hồi sinh sau 15 s nếu hỏng.
2. **Bắt đầu ca (`handleInteract`)**: yêu cầu `player.vehicleId !== null`, xe type `ambulance`, `player.seat === 0`, `!car.wrecked`, trong `dispatchRadius` của một bay, `now >= bayCooldownUntil[zone]`, player không đang trong heist. Nếu chưa có ca: tạo state `{active:true, level:1, timeLeft:100, carrying:0, delivered:0, zone}`, sinh 1 bệnh nhân, đẩy `vigilante_start`, set cooldown bay 20 s. Nếu đã có ca: chỉ xử lý khi đang `carrying` và đứng trong bay → giao bệnh nhân.
3. **Đón bệnh nhân**: `E` khi `distance(player ↔ patient) <= 3.5`, `|speed| <= 2`, thời gian dừng tích lũy ≥ 0.8 s (dùng field `patientStopTime` trên player, reset ngay khi vượt ngưỡng — mẫu `sprayStopTime` ở `server/room.ts:2179`), `state.carrying === 0`, bệnh nhân còn hạn và `assignedTo === player.id`. Thành công: `carrying = 1`, xóa patient, `awardMoney(pickupCash)`, phát `vigilante_pickup`.
4. **Giao bệnh nhân**: `E` trong bay như trên; tính `payout = min(maxPayout, deliverCashBase + deliverCashPerLevel * level)`, `awardMoney`, `progression.award(..., 'vigilanteDelivery', vigilanteDelivery, this)`, `progression.bump(player, 'rescues', 1, this)`, `state.level++`, `state.timeLeft += levelTimePerLevel`, `state.carrying = 0`, `state.delivered++`, sinh patient mới, phát `vigilante_deliver`. Ở `level === maxLevel`: cộng thưởng `vigilanteComplete` RP + cash, `bump` counter cấp 12, broadcast `event_msg`, rồi kết thúc ca `reason: 'complete'` (thêm vào union).
5. **Kết thúc ca (`end`)**: các lý do `timeout | wrecked | exit | left | death | complete`; dọn mọi patient của player, xóa state, phát `vigilante_end`, **không** trừ tiền/xóa RP đã nhận. Gọi từ `tick` khi `timeLeft <= 0`, từ `tickVehicles` khi xe hỏng, từ `forceExitVehicle`/`removePlayer`/`killPlayer`.
6. **Snapshot**: `snapshotFor` gán `self.vigilante = manager.stateFor(player)` (chỉ cho người đang có ca) và `snap.pt = manager.rowsFor(player)` (chỉ bệnh nhân của ca đó, tối đa 3 row). Không gửi danh sách 4 bay mỗi tick — client đã có `CLUSTER_HUBS` từ config/world seed để vẽ icon điểm điều phối nếu cần; ưu tiên dùng beacon từ `vigilante.zone`.
7. **Client**: `handleSnapshot` lưu state, `effects.syncPatients(rows ?? [])`; `updateActions` ưu tiên prompt ca khi `self.vigilante` active (trước prompt spray/customs), `E` gửi `sendInteract()` như thường; `applyEvents` hiện toast/audio/beacon; HUD panel đếm ngược `mm:ss`. Client **không** tự tính tiền/cấp/thời hạn.
8. **Chống farm & lỗi thường gặp**: một ca chỉ có 1 bệnh nhân trên xe; bệnh nhân gắn `assignedTo`, xe của người khác không nhận; pickup cần dừng xe 0.8 s; mỗi bay cooldown 20 s; RP chỉ trả khi giao; reconnect không lưu ca nên không farm bằng spam join; bệnh nhân spawn trên đất trống và có fallback vòng tròn 8 m; nếu xe nổ lúc đang chở, ca kết thúc, không mất tiền đã nhận.

## Thứ tự thực hiện
- [ ] **P1 — Shared**: `VehicleType`/`VEHICLES.ambulance`/index 6, `VIGILANTE`, RP rewards, metric + 3 achievement, protocol field/event/validator.
- [ ] **P2 — Server**: `VigilanteManager`, 4 bay + 4 xe trong `GameRoom`, hook `handleInteract`/`tick`/`end`, progression reason, snapshot.
- [ ] **P3 — Client**: render xe + patient marker, HUD prompt/panel, minimap, audio, event handling.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/vigilante.test.ts` (mới, `new ProfileStore(':memory:')` + `GameRoom` + clock giả + RNG seeded):
  - 4 bay thuộc 4 hub, cách nhau > 200 m, mỗi bay có đúng 1 xe `ambulance` và `spawnSpot` khớp; `city.version` và danh sách POI không đổi so với fixture.
  - `E` trong xe tại bay → có `vigilante_start`, state `level = 1`, `timeLeft = 100`, đúng 1 patient row `assignedTo = player.id`; `E` ngoài bay/không phải ambulance/không phải ghế lái → `false`, không state.
  - Đón: dừng ≤ 2 m/s trong 0.8 s trong 3.5 m → $60, `carrying = 1`, patient biến mất; chạy quá nhanh hoặc dừng chưa đủ 0.8 s → không đón; patient của player khác → không đón.
  - Giao tại bay → đúng `min(900, 120 + 35 * level)`, RP 30, counter `rescues + 1`, level tăng, timeLeft cộng 12, patient mới xuất hiện; spam `E` khi `carrying = 0` → không cộng tiền.
  - Hết giờ / xe `wrecked` / xuống xe / disconnect / chết → `vigilante_end` đúng reason, patient bị dọn, không âm tiền; mốc 10/50 rescue và cấp 12 mở đúng achievement.
  - Level 12 → payout bị cap $900, `vigilanteComplete` RP + cash, broadcast `event_msg`.
- `tests/sim.test.ts`: `stepVehicle` với spec `ambulance` tăng tốc/phanh/đi dốc như xe thường; `VEHICLE_BY_INDEX[6] === 'ambulance'`, index 0–5 giữ nguyên.
- `tests/protocol.test.ts`: `isValidVigilanteState` chấp nhận state hợp lệ, từ chối `level > 12`/`timeLeft < 0`/`carrying = 2`/`zone = 4`/thiếu field; `isValidPatientRow` chấp nhận tuple 6 số, từ chối `assignedTo = 0`/độ dài sai/NaN; `parseClientMessage` vẫn chấp nhận `interact` không có message mới.
- `tests/server.test.ts`: 2 client, A start ca, B ngồi xe cứu thương khác → B không thấy patient của A, không nhận tiền khi đón trùng vị trí; gửi `interact` qua wire → A nhận `vigilante_deliver` với payout đúng; snapshot A có `vigilante`, snapshot B không có.
- `tests/progression.test.ts`: cập nhật `expect(ACHIEVEMENTS).toHaveLength(27)` (`:64`) và kiểm tra 3 spec mới.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Đón bệnh nhân | `$60` ngay lập tức, tối đa 1 người/xe |
| Giao bệnh nhân | `$120 + $35 × cấp`, trần `$900` ($155 ở cấp 1 → $540 ở cấp 12) |
| RP | `30` mỗi lần giao + `600` khi đạt cấp 12 |
| Thưởng thành tựu | 10 lần cứu: +150 RP/$300; 50 lần: +500 RP/$1.000; cấp 12: +600 RP/$1.200 |
| Ca 12 cấp hoàn hảo | ~`$60×12 + $4.170 = $4.890` + `360 RP` + `600 RP`, tốn nhiều phút lái xe và rủi ro hết giờ |
| So sánh | Cướp tiệm `$200–$300`/90 s; giao hàng `$250`/60 s; bank heist `$3.000–$4.800` chia cho 4 người. Ca cứu thương cho tổng tương đương heist nhưng chỉ đạt được nếu giữ xe an toàn và liên tục thành công — phù hợp với hoạt động phụ, không in tiền vô tội vạ. |

Không có level unlock mới (đúng nguyên tắc "cấp độ không cho lợi thế chiến đấu" của plan `reputation-progression`); RP chỉ mở achievement/skin.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Thêm xe làm change `city.version`, mất nhà an toàn | Không đụng `generatePois`/`generateCity`; 4 bay và 4 xe được suy ra trong `GameRoom` từ `CLUSTER_HUBS`/`city.spawns`, test khóa version + POI. |
| Index xe 6 làm client cũ crash | Client cũ dùng `VEHICLE_BY_INDEX[row[1]] ?? 'sedan'` (`src/net/prediction.ts:178`); không bump protocol; index 0–5 giữ nguyên. |
| Bệnh nhân sinh ra trong tường/void | `isLand` + `isPositionFree` + fallback quét vòng 8 m; test quét mọi patient trong nhiều tick. |
| Xe nổ hoặc player xuống xe lúc đang chở bệnh nhân | `end(..., 'wrecked' | 'exit')` dọn patient, giữ tiền đã nhận, không trả thêm; `tickVehicles` tái sinh xe tại `spawnSpot` như xe đậu. |
| Hai người tranh cùng một bệnh nhân | `assignedTo` + xóa patient ngay khi đón; `pickup` kiểm tra lại trên server; chỉ tài xế (`seat === 0`) được thưởng. |
| Farm bằng xe đậu/spam `E` | Yêu cầu dừng xe 0.8 s, cooldown 20 s/bay, 1 bệnh nhân/xe, RP trả khi giao, ca tối đa 12 cấp. |
| Prompt `E` chèo prompt Pay 'n' Spray/customs/heist | `handleInteract` xử lý ca trước, nhưng chỉ khi đang lái `ambulance` và gần bay; client ưu tiên prompt ca trong `updateActions`, còn lại giữ nguyên thứ tự cũ. |
| Reconnect mất ca giữa chừng | Ca là trạng thái phiên (như heist), cố tình không lưu; counter/rescue và achievement vẫn persistent; notify rõ lý do. |
| Trạm điều phối trùng POI hoặc chặn đường | Chọn `city.spawns` gần hub nhất thỏa `isPositionFree(..., 2.6)`, lùi 8 m nếu cần; không tạo collider/POI mới. |
| Test cũ assert 24 achievement | Cập nhật `tests/progression.test.ts:64` lên 27 trong cùng PR. |

## Definition of Done
- [ ] Có 4 điểm điều phối + 4 xe cứu thương, không đổi `city.version`, không thêm POI.
- [ ] Ca 1–12 chạy đúng: bắt đầu, đón (dừng xe), giao, hết giờ/wreck/exit/death kết thúc; tiền/RP/level/payout đúng.
- [ ] Bệnh nhân chỉ thuộc một ca, không farm được; achievement 10/50/cấp 12 và broadcast cấp 12 hoạt động.
- [ ] Xe cứu thương render được, còi/đèn, patient marker + minimap + HUD prompt/panel + toast/audio đầy đủ; client không tự tính thưởng.
- [ ] Không thêm ClientMessage, không bump protocol, reconnect/restart giữ counter nhưng kết thúc ca; DB cũ tương thích.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
