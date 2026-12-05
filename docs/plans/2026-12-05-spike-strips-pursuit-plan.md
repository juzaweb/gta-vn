# GTA-VN v19 — Băng gai truy đuổi (Spike Strips Pursuit)

## Mục tiêu
Truy nã 1–5 sao hiện có đủ lực lượng: cảnh sát đi bộ bắn, xe cảnh sát đuổi và trực thăng hỗ trợ (`server/police.ts:64`, `server/police.ts:422`), nhưng ở 4–5 sao **mọi cuộc đuổi bắt vẫn chỉ là bắn/đâm cho nổ xe**. Người chơi có thể phóng nhanh vô hạn trên một chiếc sedan nguyên vẹn, và Pay 'n' Spray xóa sao trong một chạm (`server/room.ts:2102`) — thiếu một công cụ "chốt đường" đặc trưng của GTA: cảnh sát triển khai **băng gai** trước xe đang bỏ chạy, thủng lốp, giảm tốc độ/tay lái để lực lượng phía sau kịp tới.

Plan này thêm **một hệ thống duy nhất: băng gai do cảnh sát triển khai**, không phải item của người chơi:
- Ở **4–5 sao**, khi người chơi đang lái xe trên mặt đất với vận tốc đủ cao, cảnh sát đặt một dải băng gai **phía trước trên đường**, có **2,5 s cảnh báo** (HUD + minimap + âm thanh) rồi mới kích hoạt.
- Xe(player) chạm dải băng bị **thủng lốp** (`tireDamage` 0→2): cắt tốc độ ngay, giảm gia tốc/tốc độ tối đa/độ nhạy tay lái trong `stepVehicle`. Ở mức 2 xe vẫn chạy được (~55% tốc độ), không bị "khóa" vĩnh viễn.
- Mỗi dải chỉ thủng **một xe một lần**, tối đa 2 lần/người, có cooldown 45 s/người và trần 8 dải toàn map; hết hạn 75 s thì tự biến mất. Sửa lại bằng **Pay 'n' Spray hiện có** ($100, đồng thời xóa sao) — không thêm cửa hàng hay phí mới.
- Tái dùng `police`, `world.grid`, `spaceIsFree`, `stepVehicle`, `PAY_N_SPRAY`, snapshot/HUD/minimap/audio hiện có; **không thêm POI, NPC, vũ khí, xe hay ClientMessage mới**.

## Phạm vi
- **Trong phạm vi**: config `SPIKE_STRIPS`, 1 util hình học trong `shared/math.ts`, 1 field `tireDamage` trên `ServerVehicle`, 1 map lịch sử vị trí trong manager, 1 manager `server/spikeStrips.ts`, optional `VehicleRow[15]`/`SelfSnapshot.tireDamage?`/`SnapshotMessage.spikes?`, 2 event, HUD/minimap/3D/audio, unit + integration test.
- **Ngoài phạm vi**: không đổi AI đi bộ/bắn của cảnh sát, không đổi luật tăng/giảm sao, không cho người chơi tự đặt băng gai (không có lệnh chat hay message mới), không thêm RP/tiền thưởng/phạt mới, không sửa generator POI hay `city.version`, không thêm cột SQLite (tình trạng lốp gắn với xe đang tồn tại, xe hủy/respawn là sạch), không can thiệp jail/chop-shop/heist/bounty/casino.
- **Không trùng plan hiện có**: `wanted-police` định nghĩa sao/cảnh sát/chết do bắn; plan này chỉ thêm một **công cụ chốt đường** ở sao cao, vẫn gọi lại `police.tick` và không thay thế cái chết. `living-city-vehicle-damage` định nghĩa đâm/nổ/xác xe; thủng lốp là trạng thái mới, không cộng HP hay gọi `explodeVehicle`. `busted-jail` là kết cục bị tóm; `vehicle-tuning-nitro` là nâng cấp do người chơi mua; `chop-shop-hotwire` là vòng đời xe nóng. **Không trùng 8 plan nhánh đang mở** (ambulance, fishing, collectibles, rampage, stock, stunt jumps, weapon mods, space parts): không có nghề mới, vật phẩm sưu tầm, vũ khí hay bài nhảy nào ở đây.

## Trải nghiệm người chơi (luồng 1 lần chốt đường)
1. **Đuổi bắt**: người chơi 4 sao đang đi sedan ~24 m/s trên đường chính. Sau 45 s kể từ lần triển khai trước (hoặc lần đầu trong cuộc đuổi), `SpikeStripManager` chọn một điểm đường thẳng trước xe 55–95 m, snap vào tâm làn, đặt dải băng dài 9 m ngang đường.
2. **Cảnh báo**: HUD chớp `⚠ CẢNH SÁAT TRẢI BĂNG GAI — 2s`, minimap hiện vạch vàng nhấp nháy, audio có tiếng còi ngắn. Trong 2,5 s đó dải **chưa có va chạm**: người chơi còn thời gian phanh/lái tránh.
3. **Thủng lốp**: xe đi qua dải đã kích hoạt → `tireDamage = 1`, tốc độ cắt ngay ~78%, HUD báo `Lốp hư 1/2`, có tiếng xì hơi + khói nhẹ sau bánh. Xe vẫn điều khiển được nhưng tốn hơn để tăng tốc và khó vào cua. Nếu chạm dải thứ hai (sau cooldown) → mức 2 (~55% tốc độ), vẫn về được gara.
4. **Thoát**: chạy tới Pay 'n' Spray, nhấn `E` như cũ → `$100`, xe hồi HP/đổi màu/**xóa `tireDamage` về 0** và xóa sao; cảnh sát rút đi, không còn dải mới. Hoặc đợi 75 s dải tự hết hạn; dải cũ không bao giờ đâm xe lần 2.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const SPIKE_STRIPS = {
    minStars: 4,
    minTargetSpeed: 10,
    deployCooldownSec: 45,
    globalMax: 8,
    placeAheadMin: 55,
    placeAheadMax: 95,
    placeSectorRad: 0.55,
    roadRadius: 2.0,
    warnSec: 2.5,
    lifetimeSec: 75,
    length: 9,
    halfWidth: 0.7,
    minHitSpeed: 6,
    maxPuncture: 2,
    /** [nguyên vẹn, hư 1, hư 2] */
    speedMul: [1, 0.78, 0.55] as readonly number[],
    accelMul: [1, 0.72, 0.45] as readonly number[],
    steerMul: [1, 0.82, 0.6] as readonly number[],
  } as const;
  ```
  Không đụng `PLAYER_FLAG` (không cần flag mới), **không bump `PROTOCOL_VERSION`** (đang là 11): mọi field/event mới optional, client cũ bỏ qua an toàn. Không thêm RP vào `RP_REWARDS`.
- **Hình học dùng chung (`shared/math.ts`)**: thêm thuần `segmentsIntersectXZ(a1, a2, b1, b2, margin)` (cross product, không side effect) để so đoạn di chuyển của xe với đoạn băng gai. Xe chạy 34 m/s với `dt` 0,1 vẫn đi ~3,4 m/tick, nên **không được** chỉ so bán kính tại điểm hiện tại.
- **Trạng thái xe (`server/room.ts:175`)**: thêm `tireDamage: number` (`0..SPIKE_STRIPS.maxPuncture`, mặc định 0) vào `ServerVehicle`; mọi nơi tạo xe (`spawnPoliceCar` `server/police.ts:322`, traffic, events, heists, garage restore, respawn `tickVehicles` `server/room.ts:2297`) dùng helper khởi tạo nên tự động nhận 0. Không lưu vào SQLite: respawn xe đã là sạch.
- **Manager server-authoritative (`server/spikeStrips.ts` mới)**:
  ```ts
  export interface SpikeStrip {
    id: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    targetId: number;
    armedAt: number;
    expiresAt: number;
    hits: Set<number>;
  }
  export interface SpikeRoomBridge {
    city: CityLayout;
    world: StepWorld;
    players: Map<number, ServerPlayer>;
    vehicles: Map<number, ServerVehicle>;
    events: GameEvent[];
    now(): number;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    allocateStripId(): number;
  }
  export class SpikeStripManager {
    readonly strips = new Map<number, SpikeStrip>();
    private readonly lastPos = new Map<number, { x: number; z: number }>();
    private readonly lastDeployAt = new Map<number, number>();
    tick(dt: number, now: number, room: SpikeRoomBridge): void;
    rowsFor(px: number, pz: number): SpikeStripRow[];
  }
  ```
  `tick` làm 3 việc theo thứ tự: dọn strip hết hạn → chọn mục tiêu & triển khai → so giao nhau và thủng lốp. Manager không đọc input/render, không tin client. `lastPos` được cập nhật mỗi tick từ vị trí xe hiện tại, nên so được quỹ đạo **giữa các tick** dù `handleInput` (`server/room.ts:1056`) chạy ngoài tick.
- **Vị trí đặt**: dùng lại chiến lược snap làn đường của `findRoadSpawn` (`server/police.ts:356`) nhưng chỉ lấy phía trước theo `forwardX/forwardZ(car.yaw)` ± `placeSectorRad`, khoảng cách 55–95 m; kiểm tra `spaceIsFree(room.world.grid, x, z, roadRadius)`, `room.world.land`, `slope.deg <= VEHICLE_SLOPE.limitDeg`, không có xe/strip nào trong 7/8 m, không nằm trong 25 m của người chơi. Không tìm được chỗ hợp lệ → bỏ lượt, cooldown **không** bị tiêu (thử lại tick sau).
- **Hiệu ứng lên sim (`shared/sim/vehicle.ts`)**: mở rộng `VehicleTuning` (`:42`) với `tireDamage?: number`; `tuningMultipliers` (`:83`) nhân `accel`/`maxSpeed` theo bảng; `stepVehicle` (`:155`) nhân `steerTarget` theo bảng. Các caller cũ (traffic `server/traffic.ts:123`, cảnh sát `server/police.ts:488`, events `server/events.ts:447`) không truyền field → giữ nguyên hành vi. Driver (`server/room.ts:1068`) và client prediction (`src/net/prediction.ts:123`) phải truyền cùng giá trị để không lệch quỹ đạo.
- **Không có ClientMessage mới**: chỉnh lốp là hệ quả của cảnh sát, người chơi không gửi lệnh; sửa lốp dùng `InteractMessage` (`E`) của Pay 'n' Spray có sẵn.

## Protocol
- `VehicleRow` (`shared/protocol.ts:197`) thêm phần tử cuối **optional** chỉ số 15: `tireDamage` (0..2); comment cập nhật thành `[..., pitch, roll, tireDamage?]`. Client cũ dùng `?? 0`.
- Thêm type và field snapshot:
  ```ts
  /** [id, x, y, z, yaw, armed(0|1)] */
  export type SpikeStripRow = [number, number, number, number, number, number];
  /** Dải băng gai trong INTEREST_RADIUS; chỉ có khi đang có đuổi bắt. */
  spikes?: SpikeStripRow[];
  ```
  Chỉ gửi cho client có strip trong bán kính, tối đa 8 row/snaphot — không tăng payload của phần còn lại.
- Thêm vào `SelfSnapshot` (optional): `tireDamage?: number` — tốc độ/lái do server tính; client không tự cộng.
- Thêm 2 biến thể `GameEvent` (`shared/protocol.ts:431`):
  ```ts
  | { k: 'spike_deploy'; id: number; x: number; z: number }
  | { k: 'tire_puncture'; id: number; v: number; level: number }
  ```
- Thêm `isValidSpikeStripRow` theo pattern `isValidTaxiStateMessage` (`shared/protocol.ts:855`): `id >= 1`, `armed` chỉ 0/1, `x/y/z/yaw` finite, độ dài đúng 6, từ chối NaN/số âm/field thiếu. Test `parseClientMessage` vẫn không đổi.
- **Không đổi** `ClientMessage`, `WelcomeMessage`, `INPUT_RATE`, `PROTOCOL_VERSION`, `city.version`, `terrainVersion`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `SPIKE_STRIPS` cạnh `POLICE` (`:498`); giữ nguyên `PROTOCOL_VERSION`. |
| `shared/math.ts` | Thêm `segmentsIntersectXZ` thuần, có unit test riêng. |
| `shared/protocol.ts` | `SpikeStripRow`, `SnapshotMessage.spikes?`, `SelfSnapshot.tireDamage?`, `VehicleRow[15]?`, 2 event, `isValidSpikeStripRow`. |
| `shared/sim/vehicle.ts` | `VehicleTuning.tireDamage?`; `tuningMultipliers` và `stepVehicle` áp 3 bảng hệ số. |
| `server/spikeStrips.ts` (mới) | `SpikeStripManager`: deploy/arm/expire/collision, cooldown, trần toàn cục, `rowsFor`. |
| `server/room.ts` | `ServerVehicle.tireDamage`; khởi tạo manager; hook `spikeStrips.tick` sau `tickVehicles` (`:2229`); truyền tireDamage vào `stepVehicle` (`:1068`); reset trong `tryPayNSpray` (`:2102`) và lúc respawn xe; đưa `spikes` vào `snapshotFor` (`:2689`) và `tireDamage` vào `VehicleRow` (`:2744`)/`self` (`:2767`). |
| `server/police.ts` | Không đổi AI; chỉ đảm bảo `spikeStrips.tick` chạy sau `police.tick` (`:2219`) và test dùng `spawnPoliceCar` (`:314`) làm nguồn triển khai. |
| `src/net/prediction.ts` | Đọc `row[15] ?? 0` trong `applyServer` (`:169`), lưu `tireDamage`, truyền vào `stepVehicle` (`:123`). |
| `src/net/interpolation.ts` | `vehiclePose` (`:89`) thêm `tireDamage: row[15] ?? 0` vào `VehiclePose`. |
| `src/render/effects.ts` | `syncSpikeStrips(rows)` theo mẫu `syncGrenades` (`:164`): thanh băng gai đen/vàng, nhấp nháy trước khi arm, dọn theo id; `clear()` dọn luôn. |
| `src/render/minimap.ts` | Vẽ vạch ngang màu vàng cho mỗi strip trong `VIEW_RADIUS` ngay sau vòng xe (`:129`), nhấp nháy khi chưa arm. |
| `src/game/game.ts` | Truyền `snapshot.spikes` vào effects/minimap; `applyEvents` (`:1571`) xử lý `spike_deploy`/`tire_puncture`; khói lốp hư trong vòng render (`:1034`); đưa `self.tireDamage` vào HUD. |
| `src/ui/hud.ts`, `src/styles.css` | Dòng cảnh báo đếm ngược 2,5 s và badge `Lốp hư 1/2 · về Pay 'n' Spray ($100)`, tone vàng/đỏ (`hud.ts:575`). |
| `src/game/audio.ts` | 2 cue ngắn: `spikeDeploy()` (còi + tiếng kim loại) và `tirePuncture()` (xì hơi). |
| `tests/spikeStrips.test.ts` (mới), `tests/tireDamage.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/sim.test.ts`, `tests/city.test.ts` | Test manager, sim, validator, integration 2 client, khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **Điều kiện triển khai**: mỗi tick, với mỗi người chơi có `wanted >= SPIKE_STRIPS.minStars`, `dead === false`, `seat === 0`, `vehicleId !== null`, xe không wrecked/không heli, `speed >= minTargetSpeed`, không `heists.isParticipant`, `now >= lastDeployAt.get(id) + 45`, chưa có strip còn sống của người đó, và `strips.size < 8`. Chọn mục tiêu có `wanted` cao nhất nếu vượt trần (giống `ensureForces` `server/police.ts:249`).
2. **Đặt & cảnh báo**: tạo strip với `armedAt = now + 2.5`, `expiresAt = now + 75`, `y = world.ground(x, z)`; ghi `lastDeployAt`; đẩy `{ k: 'spike_deploy' }` + `notify(target.id, 'Cảnh sát đang trải băng gai! Tránh đường!', 'warn')`. Trước `armedAt`, `rowsFor` vẫn trả row với `armed = 0` để client nhấp nháy nhưng `checkCrossings` bỏ qua.
3. **So va chạm**: `lastPos` lưu vị trí xe sau mỗi tick; ở tick sau lấy đoạn `lastPos → (car.x, car.z)`, cắt với 2 đầu mút của strip (`yaw`, `length`, `halfWidth`) qua `segmentsIntersectXZ`; yêu cầu `|speed| >= minHitSpeed`, xe không wrecked, không heli, `driverId > 0` (chỉ xe do người chơi lái; xe cảnh sát `driverId < 0` và traffic không bị tính). Mỗi strip loại trừ xe đã đâm qua `hits`. Vì so **đoạn**, xe nhanh không "xuyên" qua dải dù tick dài.
4. **Hậu quả**: `vehicle.tireDamage = Math.min(maxPuncture, vehicle.tireDamage + 1)`; `car.car.speed *= speedMul[level]` (cú giật ngay); đẩy `{ k: 'tire_puncture'; id: driverId; v: vehicle.id; level }`; notify "Lốp bị thủng 1/2 · tốc độ giảm, về Pay 'n' Spray". Không cộng/phạt tiền, không cộng RP, không gọi `damageVehicle`/`addWanted`.
5. **Sửa & vòng đời**: `tryPayNSpray` (`server/room.ts:2119`) thêm `vehicle.tireDamage = 0` trong lần thanh toán thành công (cùng chỗ đặt lại HP/explodeAt/đổi màu). Xe nổ/respawn hoặc rời garage tạo xe mới → `tireDamage = 0`. `tick` dọn strip khi `now >= expiresAt`, dọn `lastPos` của xe không còn tồn tại và `lastDeployAt` cũ (> 10 phút) để map không phình.
6. **Phản hồi client**: event `spike_deploy` → toast/còi + vạch minimap nháy; `tire_puncture` → toast đỏ + `audio.tirePuncture()`; `self.tireDamage` → badge HUD; `VehicleRow[15]` → prediction và mô hình xe có khói nhẹ sau bánh. Client **không** tự tính tốc độ, thời hạn hay va chạm.
7. **Tương tác hệ thống khác**: jail (`busted-jail`) vẫn ưu tiên khi bị tóm — xe đã `releaseVehicle` nên không còn mục tiêu; chop-shop/chợ xe vẫn bán được xe thủng lốp (giá theo HP như cũ); heist bị loại khỏi deploy để không chặn đường tẩu thoát; Pay 'n' Spray vẫn bị chặn trong heist (`server/room.ts:2103`) nên không thể vừa sửa lốp vừa xóa sao giữa phi vụ.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, math & protocol**: `SPIKE_STRIPS`, `segmentsIntersectXZ`, `SpikeStripRow`, optional snapshot/row/event fields, `isValidSpikeStripRow`.
- [ ] **P2 — Sim & server**: `VehicleTuning.tireDamage` + hệ số trong `stepVehicle`/`tuningMultipliers`; tạo `server/spikeStrips.ts`; `server/room.ts` field/hook/snapshot/reset; kiểm tra `police.tick` chạy trước manager.
- [ ] **P3 — Client**: prediction/interpolation đọc `row[15]`; effects + minimap vẽ strip; HUD cảnh báo/badge lốp; audio 2 cue; khói lốp hư.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/spikeStrips.test.ts` (mới, clock giả + room stub): 4/5 sao + xe mặt đất + speed ≥ 10 → deploy; 1–3 sao, đi bộ, xe đậu, trực thăng, đang heist, đang cooldown, đã có strip hoặc vượt trần 8 → không deploy; điểm đặt nằm trước xe 55–95 m, trên `land`, tránh collider/xe/strip khác; `armed = 0` trong 2,5 s đầu không gây thủng; sau arm, đoạn di chuyển cắt ngang strip → `tireDamage = 1`, xe thứ 2 chạm dải thứ 2 → 2, lần 3 clamp ở 2; xe cùng một dải không bị thủng lại; traffic/cảnh sát/không có driver không bị tính; strip hết 75 s biến mất; `rowsFor` chỉ trả strip trong bán kính; `segmentsIntersectXZ` đúng với cắt ngang, song song, chạm mút, và đoạn dài 5 m không bị trượt.
- `tests/tireDamage.test.ts` (mới): `stepVehicle` với `tireDamage` 0/1/2 cho cùng input → tốc độ đạt được và bán kính xoay giảm theo bảng; không truyền field → kết quả y hệt hiện tại; `tuningMultipliers` phản ánh accel/speed đúng; speed sau puncture được cắt ngay.
- `tests/protocol.test.ts`: `isValidSpikeStripRow` chấp nhận `armed = 0/1`, từ chối NaN/âm/số thực/field thiếu/thừa; `parseClientMessage` không có message mới vẫn hoạt động; `VehicleRow[15]` optional (client đọc `?? 0`).
- `tests/server.test.ts`: 2 client, set `wanted = 4`, cho A vào xe đang chạy, tick tới khi `snapshot.spikes` xuất hiện và nhận `spike_deploy`; di chuyển xe cắt ngang strip → `self.tireDamage = 1`, nhận `tire_puncture`, snapshot `v[15] = 1`; gửi `interact` tại Pay 'n' Spray → `tireDamage = 0`, money trừ đúng $100; spam qua dải cũ không cộng lần 2; B dùng cùng dải không làm A mất thêm; không có POI/cột DB mới.
- `tests/city.test.ts`, `tests/sim.test.ts`: `city.version` giữ nguyên fixture; các test xe/cảnh sát/traffic cũ vẫn pass vì caller không truyền `tireDamage`.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng
| Hạng mục | Giá trị |
|---|---|
| Ngưỡng triển khai | 4–5 sao, xe mặt đất, `speed >= 10 m/s`, không trong heist |
| Cảnh báo | 2,5 s (HUD + minimap + audio) trước khi dải có tác dụng |
| Cooldown / trần | 45 s/người, 1 dải sống/người, tối đa 8 dải toàn map, 75 s/dải |
| Tốc độ sau thủng | 78% (mức 1) / 55% (mức 2), cắt ngay + giới hạn gia tốc 72%/45% |
| Tay lái | 82% / 60% độ nhạy — vẫn vào cua được, không "khóa" xe |
| Sửa lốp | $100 tại Pay 'n' Spray có sẵn (cùng lần xóa sao/sửa HP) |
| Thu nhập/RP | 0 — công cụ ép nhịp đuổi bắt, không phải vòng lặp kiếm tiền |

So sánh: cướp tiệm $200–300/90 s, giao hàng $250/60 s, chop shop $99–320/lần, bank heist $3000–4800/phi vụ. Băng gai không phát tiền nên không in tiền; giá trị của nó là **thay đổi tốc độ chơi**: sao cao không còn là "đạp ga thẳng" nhưng vẫn có phản ứng và lối thoát hợp lệ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Người chơi thấy bất công vì băng gai "từ trời rơi" | Cảnh báo 2,5 s + đặt tối thiểu 55 m phía trước + chỉ 4–5 sao + cooldown 45 s; không đặt ngay dưới bánh xe. |
| Dải làm xe chết máy/âm vĩnh viễn | Tối đa 2 lần, mức 2 vẫn giữ 55% tốc độ/60% lái; Pay 'n' Spray sửa trong cùng lần xóa sao; xe respawn luôn sạch. |
| Client prediction lệch quỹ đạo sau khi thủng lốp | `VehicleRow[15]` và `SelfSnapshot.tireDamage` đưa cùng số vào `stepVehicle` ở `src/net/prediction.ts:123`; server vẫn là nguồn sự thật. |
| Xe nhanh "xuyên" qua dải giữa 2 tick | So giao nhau của **đoạn** vị trí trước/sau thay vì bán kính tĩnh; dt input tối đa 0,1 s đã nằm trong test. |
| Dải đè nhà/đường cấm hoặc đặt trên dốc không đi được | Dùng snap làn như `findRoadSpawn` + `spaceIsFree` + `world.land` + ngưỡng `VEHICLE_SLOPE.limitDeg`; không tìm được chỗ → bỏ lượt, không đốt cooldown. |
| Griefing: người chơi tự đặt băng gai để farm/khóa người khác | Không có ClientMessage/chat lệnh mới; chỉ `SpikeStripManager` tạo strip từ `police` state mục tiêu 4–5 sao; xe cảnh sát/traffic không bị tính vào `hits`. |
| Nhiều đuổi bắt cùng lúc làm payload/perf tăng | Trần 8 strip, chỉ gửi strip trong `INTEREST_RADIUS`, dọn `lastPos`/`lastDeployAt` cũ mỗi tick; va chạm chỉ xét xe còn sống. |
| Ăn vào luồng heist/jail/chop-shop | Loại heist participant khỏi deploy; jail gọi `releaseVehicle` trước khi strip mới kịp chạy; chop-shop vẫn bán xe thủng lốp theo HP; không đụng luồng `handleInteract` của heist/bounty/taxi/spray. |
| Reconnect/restart mất trạng thái lốp | `tireDamage` là trạng thái xe trên thế giới, không phải profile; xe bị hủy/respawn về 0 như thiết kế, không cần migration SQLite. |
| Client cũ không hiểu event/row mới | Field optional (`?? 0`), event nằm trong `ev` có `default`, **không bump protocol** để tránh xung đột với các plan đang mở; server vẫn áp dụng hiệu ứng đầy đủ. |
| Thay đổi `city.version`, mất nhà an toàn đã mua | Không sửa `generatePois` hay bất kỳ file `shared/city/*`; có test khóa `city.version`. |

## Definition of Done
- [ ] 4–5 sao + xe đang chạy → có dải băng gai phía trước, HUD/minimap/audio cảnh báo 2,5 s trước khi arm.
- [ ] 1–3 sao, đi bộ, xe đậu, trực thăng, heist → không deploy; cooldown 45 s, trần 8 dải, hết 75 s tự xóa.
- [ ] Xe player đi qua dải arm → `tireDamage` tăng (tối đa 2), tốc độ giảm đúng bảng, nhận `tire_puncture`, có khói/tiếng xì; mỗi dải chỉ tính một lần cho mỗi xe.
- [ ] Pay 'n' Spray đặt lại `tireDamage = 0` cùng lúc sửa xe/xóa sao; xe respawn sạch; không phát tiền hay RP.
- [ ] Prediction/interpolation dùng chung `VehicleRow[15]`; không đổi POI, `city.version`, `PROTOCOL_VERSION`, DB hay ClientMessage.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
