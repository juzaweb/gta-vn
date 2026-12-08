# GTA-VN v19 — Nghề Taxi: Chở khách tính giá (Taxi Driver Job)

## Mục tiêu
Bốn bến taxi hiện tại (`server/taxi.ts:38-136`, POI `taxi` ở 4 hub) chỉ bán **dịch chuyển tức thì $120** — người chơi không bao giờ thực sự lái xe chở ai. Trong GTA, nghề taxi là một vòng lặp riêng: đón hành khách, lái tới nơi, nhận tiền theo quãng đường và thời gian, có tip nếu chạy nhanh. Đây là lỗ hổng rõ ràng nhất trong hệ kinh tế hiện nay: mọi phương thức kiếm tiền đều là cướp/giao hàng/casino, không có công việc hợp pháp nào cần lái xe thật.

Plan này thêm **một hệ thống duy nhất: ca taxi có hành khách thật**, server-authoritative:
- **Nhận ca tại bến**: `E` mở hộp thoại taxi hiện có, chọn "Nhận ca" → server chọn một dân thường đang đứng gần bến làm hành khách và một sedan đậu gần đó làm taxi; sinh điểm đến ngẫu nhiên từ `city.spawns` cách 250–1100 m.
- **Đón & chở**: người chơi vào ghế lái (`F`), hành khách biến mất khỏi thế giới (đánh dấu `passenger` trong `CivilianRow`), HUD hiện mục tiêu + đồng hồ giá tiền tăng dần. Client không tự tính tiền: mọi số liệu nằm trong `SelfSnapshot.taxiJob?` do server gửi.
- **Trả khách bằng `E`**: đỗ yên (≤ 2.5 m/s) trong 9 m của điểm đến → `E` → server trả `$60 + $0.55/m + $0.8/s` + tip tối đa $80 (trần $500), cộng 60 RP, thả hành khách đi bộ tại chỗ, cooldown 45 s.
- **Hủy ca an toàn**: rời ghế, xe nổ/wreck, người chơi chết/bị bắt/teleport/disconnect hoặc quá 10 phút → hủy ca, hành khách được thả về chế độ đi bộ, **không** trả tiền. Không lưu ca vào SQLite (không thể exploit bằng reconnect).
- **Không thêm POI, xe hay NPC mới**: tái dùng bến taxi, dân thường, sedan đậu sẵn, `awardMoney`, `awardRp`, HUD marker, hộp thoại taxi và audio. Không đụng fast travel `$120` hiện có — hai luồng cùng bến nhưng cooldown riêng.

## Phạm vi
- **Trong phạm vi**: 1 config `TAXI_JOB` + 1 `RP_REWARDS.taxiFare` + 1 constant `CIVILIAN_FLAG`, 2 field trên `ServerPlayer`, 1 field trên `ServerCivilian`, 1 `ClientMessage` (`taxi_job`), 1 optional `SelfSnapshot.taxiJob?`, 1 `GameEvent`, 1 manager `server/taxiJob.ts`, nút trong `src/ui/taxi.ts`, HUD fare meter, marker, 2 cue audio, unit + integration test.
- **Ngoài phạm vi**: không sinh POI/khu bến mới (giữ nguyên `generatePois`, `city.version` — tránh xóa nhà an toàn như `server/room.ts:493`), không đổi giá/cooldown/fast travel của `server/taxi.ts`, không thêm loại xe (chỉ sedan có sẵn), không đổi AI cảnh sát/hệ thống sao, không thêm lệnh chat, không lưu ca vào DB, không đổi luật bounty/casino/heist/chop shop/jail, không đổi thể thức `CivilianRow` (chỉ dùng bit flag mới trong ô flags có sẵn).
- **Không trùng plan hiện có**: `economy-shops-missions` định nghĩa cướp tiệm/giao hàng (ở đây là công việc chở khách, không có mục tiêu phạm pháp); `living-city-vehicle-damage` định nghĩa dân thường/wreck (ở đây chỉ mượn dân thường làm hành khách và vòng đời xe); `taxi` fast travel vẫn là dịch chuyển tức thì, không bị thay thế; `busted-jail` và `chop-shop-hotwire` đang mở không đụng `handleTaxi`, `enterVehicle` của ca taxi (chop shop chỉ đụng `enterVehicle` để đánh dấu xe nóng — manager taxi chỉ **đọc** xe, không ghi field xe), và không đụng `damageFromCop`.

## Trải nghiệm người chơi (luồng một ca taxi)
1. **Nhận ca**: người chơi đứng trong bến taxi, nhấn `E` → hộp thoại hiện 4 hub như cũ, plus một nút `[Ca] Nhận hành khách · ~$180`. Nhấn nút → server trả lời "Đã nhận ca: đón <tên dân> bằng sedan #123, tới Khu Cảng (620 m)". Fast travel vẫn dùng các nút số `1`–`4` như hiện tại.
2. **Đón khách**: người chơi nhấn `F` vào sedan đang đậu cạnh bến; `TaxiJobManager.board` đánh dấu dân thường là hành khách (ẩn khỏi render, không thể bắn), HUD hiện `TAXI · 620 m · 00:00 · $60`.
3. **Chở**: trong lúc lái, đồng hồ chạy theo server time, giá tăng dần theo quãng route; mũi tên minimap chỉ điểm trả khách. Người chơi có thể bắn/chạy trốn như thường, nhưng rời ghế là ca hủy.
4. **Trả khách**: đỗ trong vòng 9 m, tốc độ ≤ 2.5 m/s → HUD hiện `[E] Trả khách · $214 (+60 RP)`. Nhấn `E` → tiền + RP cộng, toast `Đã trả khách · +$214 · +60 RP · tip $34`, hành khách xuất hiện lại và đi bộ, tiếng đồng hồ taxi "ting", cooldown 45 s trước ca kế tiếp.
5. **Ca hỏng**: xe nổ, bị bắn chết, bị cảnh sát bắt, disconnect, hoặc bấm "Bỏ ca" → ca đóng, không tiền, không phạt, hành khách trở lại bến đi bộ.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const TAXI_JOB = {
    passengerRadius: 40,   // dân thường gần bến được nhận làm khách
    carRadius: 30,         // sedan đậu gần bến làm taxi
    minRouteM: 250,
    maxRouteM: 1100,
    dropRadius: 9,
    stopSpeed: 2.5,
    fareBase: 60,
    farePerMeter: 0.55,
    farePerSec: 0.8,
    tipMax: 80,
    maxFare: 500,
    cooldownSec: 45,
    maxJobSec: 600,
  } as const;
  export const CIVILIAN_FLAG = { waiting: 128, passenger: 256 } as const;
  ```
  Thêm `taxiFare: 60` vào `RP_REWARDS` (`:797`). **Không bump `PROTOCOL_VERSION`** (vẫn 11): field `taxiJob?` optional, event nằm trong mảng `ev`, client cũ bỏ qua được; message mới đi qua whitelist nên client cũ không gửi cũng không ảnh hưởng.
- **Trạng thái (`server/room.ts:123`, `server/civilians.ts:21`)**: thêm `taxiJobId: number | null`, `taxiJobCooldownUntil: number` vào `ServerPlayer`; thêm `passengerOf: number | null` vào `ServerCivilian` và mở rộng `state` thành `'walk' | 'flee' | 'waiting' | 'passenger'`. Không thêm field nào lên `ServerVehicle` (để tránh va chạm với `hotUntil`/`ownerToken` của plan chop shop).
- **Manager server-authoritative (`server/taxiJob.ts` mới)**:
  ```ts
  export type TaxiJobError =
    | 'no-stand' | 'no-car' | 'no-passenger' | 'busy' | 'cooldown'
    | 'not-driver' | 'not-near' | 'moving' | 'no-job';

  export interface TaxiJobBridges {
    now(): number;
    city: CityLayout;
    world: StepWorld;
    players: Map<number, ServerPlayer>;
    vehicles: Map<number, ServerVehicle>;
    civilians: Map<number, ServerCivilian>;
    nearestPoi(x: number, z: number, kind?: PoiKind, extraRadius?: number): PoiPoint | null;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
    /** Thin room wrapper: `progression.award(player, 'taxiFare', undefined, this)`. */
    awardTaxiFare(player: ServerPlayer): void;
  }
  export class TaxiJobManager {
    accept(player: ServerPlayer, now: number, room: TaxiJobBridges): TaxiJobResult;
    board(player: ServerPlayer, vehicle: ServerVehicle, now: number): void;
    dropoff(player: ServerPlayer, now: number, room: TaxiJobBridges): TaxiJobResult;
    cancel(playerId: number, room: TaxiJobBridges): void;   // release passenger, no pay
    tick(now: number, room: TaxiJobBridges): void;
    snapshot(player: ServerPlayer, now: number): TaxiJobSnapshot | null;
  }
  ```
  Mọi quyết định (chọn khách, chọn xe, chọn điểm đến, tính giá) nằm ở manager; client chỉ gửi ý định `accept`/`cancel`/`dropoff`.
- **Không đổi luồng taxi cũ**: `handleTaxi(hub)` (`server/room.ts`) giữ nguyên teleport `$120`/cooldown 60 s. `handleInteract` khi ở bến vẫn gửi `taxi.stateFor` như hiện tại (`:1873-1875`); nút "Nhận ca" trong UI gọi message mới. Hai cooldown là hai field riêng (`taxiCooldownUntil` hiện có trong `TaxiManager` và `taxiJobCooldownUntil` mới).
- **Không có phím mới**: `(accept|cancel|dropoff)` gửi từ các nút trong hộp thoại taxi; `E` trong xe đã có và được dùng để trả khách (nhánh `handleInteract` khi `player.vehicleId !== null` ở `room.ts:1858-1867` cần thêm 1 dòng trước `return`).

## Protocol
- Thêm `ClientMessage`:
  ```ts
  export interface TaxiJobMessage {
    t: 'taxi_job';
    action: 'accept' | 'cancel' | 'dropoff';
  }
  ```
  `parseClientMessage` trả `invalid-taxi-job-action` cho action lạ; không có field số từ client (chống chỉnh giá/điểm đến).
- Thêm vào `SelfSnapshot` (optional, client đọc `?? null`):
  ```ts
  interface TaxiJobSnapshot {
    status: 'waiting' | 'driving' | 'arrived';
    passengerId: number;
    vehicleId: number;
    /** Điểm trả khách do server chọn, không phải từ client. */
    x: number; y: number; z: number;
    /** Chiều dài lộ trình đã chốt lúc nhận ca, metres. */
    meters: number;
    elapsed: number;   // giây
    /** Giá ước tính cập nhật mỗi tick; chỉ server trả tiền cuối cùng. */
    fare: number;
  }
  taxiJob?: TaxiJobSnapshot | null;
  ```
  Chỉ gửi cho người có ca (`snapshotFor`), nên payload của 63 người còn lại không đổi.
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'taxi_fare'; id: number; fare: number; rp: number; meters: number; tip: number }
  ```
  Dùng cho toast/audio, không phải killfeed.
- Thêm `isValidTaxiJobSnapshot` dùng chung `isNum`/`isInt`; kiểm tra enum `status`, `passengerId >= 1`, `vehicleId >= 1`, tọa độ finite, `meters >= 0`, `elapsed >= 0`, `fare >= 0`. Pattern y hệt `isValidTaxiStateMessage` (`protocol.ts:855`).
- **Không đổi** `ServerMessage` union, `PlayerRow`, `VehicleRow`, `CivilianRow` (chỉ dùng bit mới), `WelcomeMessage`, `PLAYER_FLAG`, `PROTOCOL_VERSION`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `TAXI_JOB`, `CIVILIAN_FLAG`; `RP_REWARDS.taxiFare = 60`. |
| `shared/protocol.ts` | `TaxiJobMessage` + parser case, `TaxiJobSnapshot`, `SelfSnapshot.taxiJob?`, event `taxi_fare`, `isValidTaxiJobSnapshot`. |
| `server/taxiJob.ts` (mới) | `TaxiJobManager`: `accept`, `board`, `dropoff`, `cancel`, `tick`, `snapshot`, định giá, chọn khách/xe/điểm đến. |
| `server/civilians.ts` | `state` mở rộng `waiting`/`passenger`, `passengerOf`, bỏ qua AI/despawn cho khách đang chở, `rowsFor` gắn `CIVILIAN_FLAG`. |
| `server/progression.ts` | `'taxiFare'` vào `RpReason` và `BASE_REWARDS`. |
| `server/persistence.ts` | Không đổi (ca không lưu DB; money/RP đã có sẵn cơ chế save). |
| `server/room.ts` | 2 field trên `ServerPlayer`; khởi tạo manager (`:214`); `board` trong `enterVehicle`; `dropoff` trong nhánh in-vehicle của `handleInteract` (`:1858`); `cancel` trong `exitVehicle`/`forceExitVehicle`/`killPlayer`/`explodeVehicle`/`removePlayer`; hook `tick` (`:2218`); `taxiJob` trong `snapshotFor`. |
| `server/gameServer.ts` | Thêm `case 'taxi_job'` (`:249`) gọi `room.handleTaxiJob(player, message.action)`; không đổi các case khác. |
| `src/ui/taxi.ts` | Thêm nút "Nhận ca"/"Bỏ ca" + dòng ca đang chạy vào callbacks/UI (`TaxiCallbacks.onAccept`, `onCancel`, `onDropoff`). |
| `src/game/game.ts` | Gửi `taxi_job` từ UI, đọc `self.taxiJob` → HUD/marker/prompt `E`, xử lý event `taxi_fare`. |
| `src/ui/hud.ts`, `src/styles.css` | Fare meter `TAXI · $X · 620 m · 00:45`, mũi tên tới điểm trả, prompt `[E] Trả khách`. |
| `src/render/humanoid.ts`, `src/render/minimap.ts`, `src/ui/map.ts` | Ẩn dân có flag `passenger`; làm nổi bật `waiting`; marker mục tiêu taxi (dùng chung đường vẽ marker mission). |
| `src/game/audio.ts` | 2 cue: `taxiPickup()` (ting đồng hồ + tiếng mở cửa) và `taxiDropoff()` (ting + tiếng tiền). |
| `tests/taxiJob.test.ts` (mới), `tests/protocol.test.ts`, `tests/taxi.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test manager, validator, fast travel không đổi, integration 2 client, `city.version` không đổi. |

## Cơ chế gameplay chi tiết
1. **Nhận ca (`accept`)**: yêu cầu `!player.dead`, `player.vehicleId === null`, có POI `taxi` trong `TAXI.poiRadius + 0.5` (dùng `findPoi` như `room.ts:1873`), không có ca nào (`taxiJobId === null`), `now >= taxiJobCooldownUntil`. Chọn dân thường gần nhất còn sống, không `flee`, không có `passengerOf`, trong bán kính 40 m; chọn sedan không wrecked, `driverId === null`, trong 30 m; nếu thiếu → `no-passenger`/`no-car` + notify cụ thể. Chọn `spawn` từ `city.spawns` có khoảng cách `[minRouteM, maxRouteM]` bằng   random của room, lưu `dest = { x, z, y }`. Đặt `civ.state = 'waiting'`, `civ.passengerOf = player.id` (đứng yên chờ xe tới), lưu job theo `player.id`, `player.taxiJobId = job.id`.
2. **Đón khách (`board`, gọi trong `enterVehicle`)**: nếu `player.taxiJobId` khớp và `vehicle.id === job.vehicleId` và `player.seat === 0` → đánh dấu `job.boarded = true`, `civ.state = 'passenger'`, giữ `passengerOf` để client ẩn; `rowsFor` của dân thường gắn `CIVILIAN_FLAG.passenger`, `tick` bỏ qua bước/AI/despawn cho khách. Nếu người chơi vào xe khác → không board, ca vẫn `waiting` (có thể thoát xe rồi vào đúng xe).
3. **Chở & định giá (`tick` + `snapshot`)**: `elapsed = now - job.startedAt`; `fare = clamp(round(60 + job.meters * 0.55 + elapsed * 0.8), 60, 500)`. `tip = round(80 * clamp(1 - elapsed / (job.meters / 12), 0, 1))`, cộng vào lúc trả khách. `status = arrived` khi `dist2XZ(vehicle.car.x, vehicle.car.z, dest.x, dest.z) <= 81` và `world.land(dest.x, dest.z)`. Client chỉ hiển thị số nhận được, không tính lại.
4. **Trả khách (`dropoff`)**: kiểm tra lại trên server `player.seat === 0`, `player.vehicleId === job.vehicleId`, `!car.wrecked`, `|speed| <= 2.5`, trong `dropRadius`, `job.boarded`, `status === arrived`. Gọi `awardMoney(fare + tip)`, `awardTaxiFare(player)`, đặt `taxiJobCooldownUntil = now + 45`, đẩy `{ k: 'taxi_fare' }`, thả dân thường tại điểm trả (`state='walk'`, `passengerOf=null`, `move` mới), xóa job và `taxiJobId`. Không cộng sao, không ảnh hưởng bounty/heist.
5. **Hủy ca (`cancel`)**: gọi từ `exitVehicle`/`forceExitVehicle`/`killPlayer`/`explodeVehicle`/`removePlayer` và từ `tick` khi `now - startedAt > maxJobSec` hoặc hành khách bị giết. Thả dân thường tại vị trí hiện tại (nếu xe nổ) hoặc bến (nếu disconnect), xóa job, **không** trả tiền, **không** set cooldown (tránh phạt người chơi do lỗi hệ thống). `room.ts:1641` (`releaseVehicle`) là điểm chung để hook `exitVehicle` và `killPlayer`.
6. **Phản hồi client**: `self.taxiJob` → `TaxiUI` hiện dòng ca + HUD marker/fare; `E` trong xe chỉ gửi `dropoff` khi `status === arrived` (người chơi vẫn dùng `E` cho Pay 'n' Spray ở POI `spray` nếu đang đỗ đó — manager trả `not-near` nếu không có ca, giữ nguyên luồng cũ). Event `taxi_fare` → toast + `audio.taxiDropoff()`; lúc `passenger` board lần đầu → `audio.taxiPickup()`.
7. **Tương tác hệ khác**: ca taxi bị hủy nếu bị bắt (jail plan gọi releaseVehicle) hoặc xe bị bán tại chop shop (chop shop gọi forceExitVehicle cho mọi occupant) — cả hai đi qua hook cancel. Không có ca nào lưu DB, nên reconnect trong lúc có ca → ca mất, hành khách trở về pool; đây là hành vi cố ý và được notify rõ ràng trong UI ("Ca kết thúc khi bạn rời game").

## Thứ tự thực hiện
- [ ] **P1 — Shared config & protocol**:
  - `shared/config.ts`: `TAXI_JOB`, `CIVILIAN_FLAG`, `RP_REWARDS.taxiFare`.
  - `shared/protocol.ts`: `TaxiJobMessage` + parser, `TaxiJobSnapshot`, `SelfSnapshot.taxiJob?`, event `taxi_fare`, `isValidTaxiJobSnapshot`.
- [ ] **P2 — Server manager, civilians & room integration**:
  - Tạo `server/taxiJob.ts`: `accept`, `board`, `dropoff`, `cancel`, `tick`, `snapshot`, định giá.
  - `server/civilians.ts`: trạng thái `waiting`/`passenger`, `passengerOf`, flag row.
  - `server/progression.ts`: reason `taxiFare`; `server/room.ts`: field, hook, `handleTaxiJob`, `awardTaxiFare`, `snapshotFor`.
  - `server/gameServer.ts`: case `taxi_job`.
- [ ] **P3 — Client UI, marker, HUD & audio**:
  - `src/ui/taxi.ts`: nút nhận/bỏ ca; `src/game/game.ts`: message + event + prompt.
  - `src/ui/hud.ts` + `src/styles.css`: fare meter/marker; `src/render/humanoid.ts`/`minimap.ts`/`src/ui/map.ts`: ẩn khách, marker.
  - `src/game/audio.ts`: `taxiPickup()`, `taxiDropoff()`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/taxiJob.test.ts` (mới, clock giả + room stub): `accept` thành công trả đúng passenger/vehicle/dest từ 4 bến, route nằm `[250, 1100]`, từ chối `busy`/`cooldown`/`no-car`/`no-passenger`/`no-stand`; `board` chỉ khi đúng xe + ghế 0; `dropoff` trả đúng `clamp(60 + 0.55*m + 0.8*s + tip, 60, 500)` và 60 RP, xe đang chạy/ngoài 9 m/không boarded → từ chối; `cancel` không trả tiền và trả dân về `walk`; tự hủy sau 600 s; hành khách chết → hủy; `snapshot` trả `null` khi không có ca.
- `tests/protocol.test.ts`: `isValidTaxiJobSnapshot` chấp nhận `fare = 0`, `elapsed = 0`, từ chối NaN/số âm/status lạ/thiếu field; `parseClientMessage` chấp nhận 3 action, từ chối action lạ và field `fare` do client gửi thêm (bỏ qua an toàn).
- `tests/taxi.test.ts`: fast travel `$120`/cooldown 60 s/4 hub giữ nguyên; ca taxi và fast travel có cooldown độc lập (nhận ca không block `1`–`4`, đi taxi không block nhận ca).
- `tests/server.test.ts`: 2 client; client A đứng bến gửi `taxi_job accept`, `enter` đúng sedan, kiểm tra `self.taxiJob.status`; đưa xe tới dest bằng API room, gửi `interact` → money tăng đúng, RP +60, event `taxi_fare`, dân thường trở lại `walk`; gửi `dropoff` lần 2 → `no-job`, tiền không đổi; client B gửi `dropoff` → từ chối (không có ca).
- `tests/city.test.ts`: `generateCity` vẫn có 4 POI `taxi` và `city.version` không đổi so với fixture hiện tại (không sửa generator).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng
| Hạng mục | Giá trị |
|---|---|
| Giá cơ bản + quãng đường | `$60 + $0.55/m`, route 250–1100 m → `$198–$665` trước cap |
| Giá thời gian | `$0.8/s`; tip tối đa `$80` nếu về trước `meters/12` giây |
| Trần payout | `$500`/ca, RP `60`/ca |
| Cooldown | `45 s`/người, tối đa ~1 ca/45 s → `$500–$660/phút` lý thuyết |
| So sánh | Cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, chop shop `$99–$320`/lần, bank heist `$3000–$4800`/phi vụ |

Ca taxi dài hơn giao hàng (phải tìm xe, đón khách, đỗ đúng chỗ) nên payout cao hơn là hợp lý, nhưng trần $500 + cooldown 45 s giữ nó dưới bank heist và không vượt xa delivery. Không có chi phí nhiên liệu hay sửa xe nên vẫn là money sink thấp — bù lại người chơi phải lái thật qua địa hình 2880 m.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa POI làm đổi `city.version`, xóa nhà an toàn | **Không sinh POI**, tái dùng 4 bến `taxi` có sẵn; có test khóa `city.version`. |
| Nhầm với fast travel `$120` | Hai luồng, hai cooldown riêng; hộp thoại taxi giữ nguyên nút `1`–`4`, nút ca là khu riêng; test `tests/taxi.test.ts` khẳng định độc lập. |
| Hành khách bị despawn giữa ca | `civilians.tick` bỏ qua despawn khi `passengerOf !== null`; `rowsFor` gắn flag mới; `cancel` luôn trả về `walk`. |
| Hành khách bị bắn/ xe bị bán / người chơi bị bắt | `cancel` hook ở `killPlayer`, `explodeVehicle`, `forceExitVehicle`, `removePlayer` (bao gồm jail/chop shop); không payout, không cooldown phạt. |
| Client chỉnh giá/điểm đến | `TaxiJobMessage` chỉ có `action`; server chọn dest từ `city.spawns`, tính giá trong `dropoff`; `self.taxiJob` là nguồn hiển thị duy nhất. |
| Reconnect để giữ ca/kiếm tiền | Ca không lưu DB; disconnect hủy ca, hành khách về lại pool; tiền/RP đã cộng vẫn save qua `awardMoney`/`progression`. |
| Farm bằng ca ngắn đi vòng | Route tối thiểu 250 m do server chọn, trần $500, cooldown 45 s; `dropoff` yêu cầu đỗ yên 2.5 m/s trong 9 m. |
| Va chạm bit flag với jail plan | Dùng `CIVILIAN_FLAG` riêng (`128`/`256`) cho `CivilianRow`, không đụng `PLAYER_FLAG.jailed = 128` của plan jail. |
| Client cũ không hiểu field/message mới | `taxiJob?` optional, event nằm trong `ev` có `default`, message mới không ảnh hưởng client cũ (kết nối cũ vẫn gửi `taxi`/`interact` bình thường). |
| Xe taxi bị người khác chiếm (`ownerToken` của chop shop) | `accept` chỉ chọn xe `driverId === null`, không có chủ riêng; `board` kiểm tra lại `vehicle.id === job.vehicleId` — nếu xe đã bị trộm, ca tự hủy, không trả tiền. |

## Definition of Done
- [ ] Đứng bến nhấn `E`, chọn "Nhận ca" → có hành khách thật, xe sedan và điểm đến do server chọn; fast travel vẫn chạy bình thường.
- [ ] Vào đúng xe → hành khách ẩn, HUD hiện mục tiêu + giá chạy theo server; rời ghế/xe nổ/chết/disconnect → hủy ca, không tiền.
- [ ] Đỗ trong 9 m với tốc độ ≤ 2.5 m/s, nhấn `E` → trả đúng tiền + tip + 60 RP, event `taxi_fare`, dân thường đi bộ tiếp, cooldown 45 s.
- [ ] Cooldown taxi job và fast travel độc lập; spam `dropoff` không trả tiền lần 2; client không thể gửi giá/điểm đến.
- [ ] Không đổi `city.version`, không mất nhà an toàn, không đụng jail/chop shop, không bump `PROTOCOL_VERSION`.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
