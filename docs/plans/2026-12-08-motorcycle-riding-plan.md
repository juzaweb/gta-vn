# GTA-VN v19 — Xe máy & Văn hóa Biker (Motorcycles & Biker Rides)

## Mục tiêu
Thế giới đã có 6 loại xe nhưng **mọi phương tiện mặt đất đều là xe 4 bánh**: cùng một cảm giác lái, cùng một kiểu vào cua, cùng một khả năng chở 4 người và bắn từ ghế phụ. Trong khi đó xe máy là một phần rất đặc trưng của GTA (xe máy đường phố, sport bike, biker crew, wheelie/stoppie) và là cách tự nhiên để tận dụng mạng lưới dốc, cầu, hầm của thế giới tiểu hành tinh 2880 m mà không cần thêm bản đồ mới.

Plan này thêm **một hệ thống duy nhất: xe máy có vật lý 2 bánh**, gắn vào hệ thống xe hiện có:
- **Hai loại xe mới**: `bike` (xe máy đường phố) và `sport_bike` (xe thể thao), được dựng sẵn tại một tập con xác định của các chỗ đậu xe hiện có (`server/room.ts:265`) — không sinh POI, không đổi `city.version`.
- **Cảm giác lái 2 bánh**: nghiêng người theo cua (`roll`), wheelie khi đạp ga + giữ `Space`, stoppie khi phanh + giữ `Space`; xe vẫn đi trên terrain/bridge/tunnel và lao qua đỉnh dốc như `stepVehicle` hiện tại (`shared/sim/vehicle.ts:274`).
- **Đánh đổi rõ ràng**: 1 chỗ ngồi, cực mỏng, HP thấp, **không bắn từ xe, không chở khách**, nhưng tăng tốc và tốc độ tối đa cao hơn sedan — đúng kiểu "rủi ro cao, linh hoạt cao" của GTA.
- **Tái dùng mọi thứ có sẵn**: `F` vào/xuống xe, `WASD`, `Shift` (nitro nếu đã lắp), Pay 'n' Spray, LS Customs (chỉ nâng cấp có sẵn), damage/explosion/respawn, muốn truy nã, garage, gang, HUD và audio.

## Phạm vi
- **Trong phạm vi**: 2 `VehicleType` mới + 2 `VehicleSpec`, helper `isBikeType`, config `BIKE_PHYSICS`, một `shared/sim/bike.ts` (`stepBike`), spawn xe máy từ parking spots, logic mount/drive-by/garage, visual 2 bánh + người nghiêng, HUD prompt, audio, unit + integration test.
- **Ngoài phạm vi**: không thêm POI, NPC, vũ khí, lệnh chat hay `ClientMessage` mới; không đổi AI cảnh sát/giao thông/dân thường; không đổi hệ thống sao, heist, bounty, casino, taxi, progression hay achievements; không thêm mục độ xe, chế độ đường đua hay hệ thống mũ bảo hiểm; không tạo collectible, không đổi terrain/chiều cao (`city.version` và `terrain.version` giữ nguyên).
- **Không trùng plan hiện có**: `asteroid-world-2880` tạo parking/road/bridge — ở đây chỉ chọn một phần parking để dựng xe máy, không sửa generator; `vehicle-tuning-nitro` định nghĩa engine/nitro/neon — xe máy dùng đúng nâng cấp đó, không thêm mod; `living-city-vehicle-damage` định nghĩa HP/nổ/xe tái sinh — xe máy đi chung vòng đời đó; `wanted-police` và `busted-jail` định nghĩa đuổi bắt/bị bắt — không đụng AI hay luật tù; `gangs-safehouse` định nghĩa garage — xe máy được cất như xe khác, không thêm nhà; `chop-shop-hotwire` (đang mở) định nghĩa bán xe tại `fence` — khi plan đó triển khai chỉ cần thêm `bike: 0, sport_bike: 0` vào bảng `payouts` để không biến xe máy thành nguồn farm; `helicopter-parachute` là đường bay, ở đây là mặt đất.

## Trải nghiệm người chơi (luồng 1 lần đi xe)
1. **Tìm xe**: đi bộ tới một chỗ đậu có xe máy (khoảng 1/17 số chỗ đậu, tối đa 24 xe, phân bố đều nhờ hash tọa độ). HUD hiện `[F] Lái xe máy · <tên xe>` thay vì prompt xe hơi.
2. **Lái**: nhấn `F` vào ghế lái duy nhất. `WASD` đạp ga/phanh/quay; xe **nghiêng theo hướng cua** (người chơi khác thấy rõ qua `VehicleRow[14]`). Giữ `Space` khi đang đạp ga → nhấc bánh trước (wheelie); giữ `Space` khi phanh → stoppie. `Shift` vẫn dùng nitro nếu xe đã được lắp bình tại LS Customs.
3. **Rủi ro**: xe HP thấp (90–110), sốc khi đâm vào tường/cây hoặc rơi từ cầu gây damage như xe hơi; ngã xe ở tốc độ cao làm người chơi bị thương nhẹ. Không thể bắn hay ném lựu đạn khi đang ngồi trên xe; nhấn `F` để xuống xe rồi mới chiến đấu.
4. **Sau chuyến đi**: xe hư thì nổ theo cơ chế hiện có và tái sinh đúng chỗ đậu gốc (`spawnSpot` mang loại xe máy), có thể rửa tại Pay 'n' Spray, cất vào garage, độ động cơ/nitro/neon như xe khác.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export type VehicleType =
    | 'sedan' | 'sport' | 'truck' | 'police' | 'heli' | 'police_heli'
    | 'bike' | 'sport_bike';

  export function isBikeType(type: VehicleType): boolean {
    return type === 'bike' || type === 'sport_bike';
  }

  export const BIKE_PHYSICS = {
    maxLean: 0.55,          // rad, ~31°
    leanRate: 6,            // damp toward the steer/speed target
    wheelieSpeed: 4,        // m/s before the front wheel can lift
    maxWheelie: 0.42,       // rad
    wheelieRate: 3.5,
    stoppieBrakeMultiplier: 1.6,
    bailSpeed: 12,          // m/s crash that also hurts the rider
    bailDamage: 18,
    spawnEvery: 17,         // deterministic parking-spot stride
    spawnCap: 24,
  } as const;
  ```
  Thêm 2 entry cuối `VEHICLES` (`index: 6, 7`, `seats: 1`, một `seatOffsets`, `radius: 0.55`, bánh xe `length ≈ 2.1`, `width ≈ 0.8`, `maxHp: 110/90`) và **append** vào cuối `VEHICLE_ORDER`/`VEHICLE_BY_INDEX` (`shared/config.ts:390–405`) để không đổi index 0–5 đã lưu trong DB và snapshot cũ.
- **State xe (`shared/sim/vehicle.ts:16–32`)**: thêm 3 field tuỳ chọn trên `CarState` — `lean?: number`, `wheelie?: number`, `stoppie?: number` — khởi tạo `0` trong `createCarState`. Xe 4 bánh vẫn dùng `pitch`/`roll` như cũ; xe máy dùng `roll` để trình chiếu nghiêng (field `VehicleRow[14]` đã có).
- **Physics dùng chung (`shared/sim/bike.ts` mới)**: `stepBike(state, input, type, world, tuning)` gọi `stepVehicle` trước (địa hình, dốc, crest, tunnel, va chạm, nitroengine), rồi chỉ override tư thế 2 bánh:
  ```ts
  export function stepBike(
    state: CarState,
    input: CarInput,
    type: VehicleType,
    world: StepWorld,
    tuning?: VehicleTuning,
  ): boolean;
  ```
  `targetLean = clamp(steer * (|speed| / spec.maxSpeed) * BIKE_PHYSICS.maxLean, ±maxLean)`; `roll = damp(roll, targetLean, leanRate, dt)`. Wheelie/stoppie chỉ khi `!airborne`, `|speed| ≥ wheelieSpeed` và `handbrake === true`; `pitch` được damp tới `±maxWheelie`; stoppie tăng phanh bằng `stoppieBrakeMultiplier`. Không tự tính tiền/RP/sao; trả về `collided` từ `stepVehicle`.
- **Predictor (`src/net/prediction.ts:121`)**: chọn `stepBike` thay `stepVehicle` khi `isBikeType(this.carType)` để client tự lái mượt trước khi snapshot tới; server vẫn là nguồn chân lý (`applyServer` reconciliation giữ nguyên).
- **Spawn không đổi city (`server/room.ts:265–283`)**: trong vòng lặp parking, nếu `hashString('gta-vn.bike:' + spot.x + ':' + spot.z) % BIKE_PHYSICS.spawnEvery === 0` và chưa đạt `spawnCap` thì thay `type` bằng `bike` hoặc `sport_bike` (bit tiếp theo của hash); `spawnSpot` lưu **loại đã thay** để `tickVehicles` (`server/room.ts:2260`) tái sinh đúng xe máy. `TRAFFIC_TYPES` (`server/traffic.ts`) không đổi: giao thông nền vẫn là xe hơi để không phải viết AI 2 bánh.
- **Không có ClientMessage/Protocol mới**: `F` là `VehicleMessage` hiện có, `Space` đã là `handbrake` (`src/game/game.ts:819`), nghiêng xe đi trong `VehicleRow[14]` sẵn có. **Không bump `PROTOCOL_VERSION`**: plan `busted-jail` đã dự kiến chiếm bước 11→12; client cũ thiếu type 6/7 rơi về fallback `?? 'sedan'` (`src/game/game.ts:1006`) thay vì crash.

## Protocol
- **Không đổi** `ClientMessage`, `ServerMessage`, `GameEvent`, `SelfSnapshot`, `VehicleRow` (đã có 15 field, trong đó `[13] pitch` và `[14] roll`), `WelcomeMessage` hay `PROTOCOL_VERSION`.
- Thêm hai type vào `VehicleType` và `VEHICLE_BY_INDEX`; snapshot chỉ mang số `6`/`7` ở `VehicleRow[1]`.
- Validator hiện có không cần sửa: `parseClientMessage` vẫn nhận `vehicle` như cũ; client nhân `VEHICLE_BY_INDEX[row[1]] ?? 'sedan'`, server nhân `VEHICLE_BY_INDEX[...]` ở mọi nơi tiêu thụ type index.
- Thêm test khóa độ dài `VEHICLE_BY_INDEX === 8` và `VEHICLE_BY_INDEX[6|7]` đúng tên, để không ai chèn type giữa làm lệch index đã lưu.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `VehicleType += bike/sport_bike`, `isBikeType`, `BIKE_PHYSICS`, 2 `VehicleSpec`, append 2 index vào `VEHICLE_ORDER`/`VEHICLE_BY_INDEX`. |
| `shared/sim/vehicle.ts` | 3 field tuỳ chọn (`lean`, `wheelie`, `stoppie`) trên `CarState`, khởi tạo trong `createCarState`. |
| `shared/sim/bike.ts` (mới) | `stepBike`: lean/wheelie/stoppie, gọi lại `stepVehicle`, trả `collided`. |
| `server/room.ts` | Spawn xe máy từ parking (`constructor`), gọi `stepBike` trong `handleInput:1068`, chặn bắn/ném khi `isBikeType` (`handleShoot:1200`), phạt người cưỡi khi crash > `bailSpeed`, giữ nguyên garage/PnS/respawn. |
| `server/gameServer.ts` | Không đổi; snapshot xe đã mang type index + roll. |
| `server/traffic.ts`, `server/police.ts`, `server/civilians.ts` | Không đổi; traffic không dùng xe máy, cảnh sát đuổi theo `VehicleRow` như xe khác. |
| `src/net/prediction.ts` | Chọn `stepBike` cho `isBikeType(this.carType)`; reconciliation giữ nguyên. |
| `src/render/car.ts` | `BikeVisual` implements `VehicleVisual` (khung, 2 bánh, đèn, neon, flame, wreck); `createVehicleVisual` trả `BikeVisual` cho 2 type mới. |
| `src/game/game.ts` | Prompt `[F] Lái xe máy`, nghiêng/group rotation lấy `car.roll`, ẩn crosshair drive-by, cue audio khi wheelie/ngã. |
| `src/ui/hud.ts`, `src/styles.css` | Prompt F riêng cho xe máy; chỉ báo "Wheelie"/"Stoppie" ngắn ở góc vehicle HUD. |
| `src/render/minimap.ts`, `src/ui/map.ts` | Chú thích loại xe mới trong legend (nếu có); không thêm POI/icon mới. |
| `src/game/audio.ts` | 1 cue tiếng máy cao hơn + 1 cue "bail" khi ngã xe; radio giữ nguyên. |
| `tests/bike.test.ts` (mới), `tests/sim.test.ts`, `tests/vehicleTerrain.test.ts`, `tests/server.test.ts`, `tests/city.test.ts`, `tests/protocol.test.ts` | Test physics, spawn deterministic, mount/seat/shoot, `city.version` không đổi, index map. |

## Cơ chế gameplay chi tiết
1. **Spawn (`server/room.ts:265`)**: lọc parking spot bằng hash tọa độ, tối đa 24 xe; gán `type`, `maxHp = VEHICLES[type].maxHp`, `tuning = createVehicleTuning(type)` và `spawnSpot.type = type`. Vì không sửa `generateCity`, mọi POI/safehouse đã mua giữ nguyên.
2. **Mount & seat (`enterVehicle`, `server/room.ts:1651`)**: `bike.seats === 1` nên `freeSeat` chỉ trả `0`; người thứ 2 nhấn `F` nhận notice "Xe máy chỉ có một chỗ". Carjack traffic vẫn là xe hơi, không đổi luật +1 sao.
3. **Lái & nghiêng (`handleInput`, `server/room.ts:1068`)**:
   - Nhánh `car.heli` giữ nguyên; nhánh còn lại gọi `stepBike` khi `isBikeType(car.type)`, nếu không thì `stepVehicle`.
   - `msg.handbrake` (Space) trên xe máy là cần wheelie/stoppie, không phải phanh tay 4 bánh; `player.move.onGround = !car.car.airborne`.
   - `collided` và `preSpeed > BIKE_PHYSICS.bailSpeed` → ngoài `damageVehicle` gọi `this.damage(player, BIKE_PHYSICS.bailDamage, -player.id, now)` (dùng cùng đường `killPlayer` hiện có), rồi reset `wheelie/stoppie` để không dính tư thế.
4. **Chiến đấu**: `handleShoot` (`server/room.ts:1200`) và `throwGrenade` (`server/room.ts:1445`) từ chối khi `player.vehicleId !== null && isBikeType(type)`: người chơi phải xuống xe. Melee/drive-by vì thế không thể farm từ xe máy.
5. **Tuning & economy**: LS Customs (`server/room.ts:2026`) vẫn nâng engine Lv1–3/lắp nitro/neon/armor theo đúng bảng giá cũ; Pay 'n' Spray sửa và xóa sao như cũ; garage lưu type index 6/7 trong column hiện có. **Không** thêm RP reason hay achievement mới.
6. **Hiển thị**: `VehicleRow[14] = r2(car.car.roll)` đã được gửi; `Game.syncVehicles` dùng `rotation.set(pitch, yaw, roll)` cho xe máy giống xe hơi, `BikeVisual` dựng 2 bánh + rider nghiêng theo group. Client tự lái bằng `stepBike` nên roll local khớp roll server.
7. **Tương tác plan khác**: khi `chop-shop-hotwire` được triển khai, `CHOP_SHOP.payouts` phải có `bike: 0, sport_bike: 0` (hoặc giá rất thấp) để tránh farm; `markHot`/`clean` vẫn hoạt động trên xe máy như xe khác. `busted-jail` không cần sửa vì không thêm flag player mới.

## Thứ tự thực hiện
- [ ] **P1 — Shared config & physics**:
  - `shared/config.ts`: type, helper, `BIKE_PHYSICS`, 2 spec, append index map.
  - `shared/sim/vehicle.ts`: field tuỳ chọn; `shared/sim/bike.ts`: `stepBike`.
- [ ] **P2 — Server**:
  - `server/room.ts`: spawn deterministic, nhánh `stepBike`, guard shoot/grenade, bail damage, giữ vòng đời xe.
- [ ] **P3 — Client visual, HUD & audio**:
  - `src/net/prediction.ts`, `src/render/car.ts`, `src/game/game.ts`, `src/ui/hud.ts`, `src/styles.css`, `src/render/minimap.ts`, `src/ui/map.ts`, `src/game/audio.ts`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/bike.test.ts` (mới, `StepWorld` giả + clock giả): `stepBike` nghiêng đúng hướng khi `steer` trái/phải, `roll` bị clamp ở `±maxLean`, damp về 0 khi thả lái; wheelie chỉ bật khi `|speed| ≥ 4` + `handbrake` + `throttle > 0` + không airborne; stoppie giảm quãng đường phanh so với `stepVehicle`; không sinh NaN ở speed 0; `collided` được truyền nguyên từ `stepVehicle`.
- `tests/sim.test.ts`, `tests/vehicleTerrain.test.ts`: xe máy đi qua ramp/hàn/bridge không xuyên địa hình; lao qua crest rồi hạ cánh đúng `surfaceHeight`; roll xe hơi không đổi khi chạy `stepVehicle`.
- `tests/server.test.ts`: room có đúng ≤24 xe loại 6/7 và `spawnSpot.type` khớp; 2 client — người thứ nhất `F` vào xe máy thành công, người thứ 2 `F` bị từ chối; gửi `shoot`/grenade khi cưỡi bị bỏ qua; `F` xuống xe rồi bắn được; xe nổ tái sinh đúng chỗ với type ban đầu.
- `tests/city.test.ts`: `generateCity().version` không đổi so với fixture (không sửa generator/POI).
- `tests/protocol.test.ts`: `VEHICLE_BY_INDEX[6] === 'bike'`, `[7] === 'sport_bike'`, độ dài 8, các index 0–5 giữ nguyên.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| `bike` | 30 m/s, accel 12, HP 110, radius 0.55, 1 chỗ |
| `sport_bike` | 40 m/s, accel 18, HP 90, radius 0.55, 1 chỗ |
| So với sedan/sport | 26/34 m/s, accel 9.5/14, HP 200/160, 4/2 chỗ |
| Nghiêng tối đa | 0.55 rad (`~31°`), damp 6/s |
| Wheelie / stoppie | 0.42 rad, ngưỡng 4 m/s, phanh stoppie ×1.6 |
| Ngã xe | crash > 12 m/s → -18 HP người cưỡi + damage xe như thường |
| Số xe dựng sẵn | ≤24 (≈6% parking), không xe máy giao thông |
| Chi phí | $0 để lấy xe; nâng cấp dùng bảng LS Customs và Pay 'n' Spray hiện có; **không RP/event mới** |

Xe máy không in tiền: mọi thu nhập vẫn đến từ robbery/delivery/heist/bounty/taxi đã có, và xe máy chỉ là phương tiện tới đó nhanh hơn nhưng dễ chết hơn. Việc cấm bắn từ xe và cấm chở khách là hai giới hạn chính để xe máy không trở thành "xe thể thao 2 bánh" lấn át hoàn toàn xe hơi.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Index type mới làm lệch xe đã lưu trong SQLite/snapshot | Append ở cuối (6/7), giữ nguyên 0–5; test khóa `VEHICLE_BY_INDEX`; garage đọc index cũ vẫn đúng. |
| Client cũ crash khi gặp type 6/7 | Không bump protocol; mọi nơi đọc index có fallback `?? 'sedan'` (`src/game/game.ts:1006`, `src/net/prediction.ts:178`). |
| Đổi generator POI làm mất nhà đã mua | Chỉ đổi lựa chọn `type` lúc spawn trong `GameRoom`, không đụng `generateCity`/`generatePois`; test khóa `city.version`. |
| Xe máy quá mạnh, thành xe tăng 2 bánh | HP thấp, 1 chỗ, cấm bắn/cấm chở khách, tốc độ cao nhưng dễ ngã; bảng cân bằng nằm ở `BIKE_PHYSICS` và `VEHICLES`. |
| Người chơi lợi dụng wheelie để xuyên tường/đi trên không | `stepBike` luôn gọi `stepVehicle` trước, va chạm/AABB/airborne vẫn do `StepWorld` quyết; wheelie chỉ đổi `pitch`, không đổi vị trí. |
| Stoppie + handbrake nhầm thành phanh tay của xe hơi | `handleInput` phân nhánh theo `isBikeType` trước khi gọi `stepBike`; xe 4 bánh giữ nguyên `stepVehicle`. |
| Crash liên tục gây farm/giật HUD | Damage rider dùng đường `damage` hiện có với `bailSpeed`, đi chung cooldown/kill flow; reset `wheelie/stoppie` sau crash. |
| Xe máy bị kẹt dưới gầm cầu / tái sinh sai chỗ | `spawnSpot` lưu cả `type`; `tickVehicles` dùng lại logic "chỗ đậu trống thì tái sinh" như xe hơi. |
| Chop-shop bán xe máy lấy tiền (plan đang mở) | Ghi chú trong plan này: bổ sung `bike/sport_bike: 0` vào `CHOP_SHOP.payouts` khi triển khai v18. |
| Gang/griefing: chiếm xe máy của người khác | Dùng nguyên luật carjack + witness + `ownerToken` hiện có; xe máy không có luật riêng. |

## Definition of Done
- [ ] Có đúng 2 loại xe mới, spawn deterministic ≤24 chiếc, không đổi `city.version`/`terrain.version`.
- [ ] Vào cua nghiêng đúng hướng, wheelie/stoppie hoạt động theo ngưỡng tốc độ; client predictor dùng cùng `stepBike`.
- [ ] Xe máy chỉ 1 chỗ, không bắn/không ném lựu đạn khi cưỡi, xuống xe thì chiến đấu bình thường.
- [ ] Xe máy dùng chung damage/explosion/respawn, PnS, LS Customs, garage; crash tốc độ cao làm người cưỡi mất HP.
- [ ] Không thêm POI, ClientMessage, event, RP reason hay achievement; index 0–5 giữ nguyên.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
