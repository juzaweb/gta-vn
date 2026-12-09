# GTA-VN v19 — Đại lý Xe & Đăng ký Xe (Vehicle Dealership & Owned Cars)

## Mục tiêu
Sau 18 phiên bản, người chơi có tiền, có LS Customs để độ xe, có tiệm tháo xe để bán xe trộm, có nhà an toàn để cất **một** chiếc xe — nhưng **vẫn không có cách nào mua một chiếc xe hợp pháp**. Mọi xe đậu ngoài đường đều vô chủ (ai cũng có thể carjack), xe trong garage chỉ lấy được bằng cách đi tìm/xe trộm rồi cất, và tiền kiếm được không có "đích đến" dài hạn nào liên quan đến xe. Đây là một lỗ hổng rất rõ của vòng lặp GTA: *kiếm tiền → mua xe → độ xe → sở hữu thật*.

Plan này thêm **một hệ thống duy nhất: đại lý xe gắn vào các POI `customs` hiện có**:
- **Mua xe tại LS Customs**: đứng trên mặt đất trong bán kính `customs`, nhấn `E` → mở showroom, chọn mẫu (sedan/sport/truck) + màu, server tính giá, trừ tiền ngay, tạo chiếc xe **đã đăng ký** (`ownerToken`) và giao tới chỗ đậu dự phòng gần đại lý.
- **Sở hữu có thật**: xe đăng ký có chủ; người khác vẫn có thể carjack (đúng chất GTA, +1 sao khi có nhân chứng) nhưng **không độ xe được, không bán được tại tiệm tháo xe**, và chủ nhận thông báo. Tên field `ownerToken` được chọn trùng với plan `chop-shop-hotwire` để hai hệ thống tích hợp sau này không xung đột.
- **Lưu vĩnh viễn**: tối đa 2 xe đăng ký/người, lưu bảng SQLite mới `owned_vehicles`, hồi sinh khi chủ vào lại (kể cả sau restart server), gọi xe về đại lý bất kỳ với phí $150 và cooldown 120 s.
- **Không sinh POI, NPC, loại xe hay vũ khí mới**: tái dùng `customs`, `city.parking`, `progression`, `police`, HUD/minimap/audio. `city.version` **không đổi**, nên nhà an toàn đã mua của mọi người không bị xóa (`server/room.ts:493`).

## Phạm vi
- **Trong phạm vi**: 1 config `DEALERSHIP`, 1 `ClientMessage` + 1 `ServerMessage` + 2 `GameEvent` + validator, 1 `DealershipManager` server-authoritative, 1 bảng SQLite + 4 method store, 2 field mới trên `ServerVehicle` + 1 field trên `ServerPlayer`, 1 panel UI, prompt HUD/icon minimap/2 cue audio, unit + integration test.
- **Ngoài phạm vi**: không thêm POI/kind mới, không sửa `generatePois`, không thêm loại xe/màu mới (dùng `VEHICLES[type].colors`), không thêm lệnh chat, không cho phép chuyển nhượng xe giữa người chơi, không cho phép xe chung của băng, không sửa luật carjack/truy nã/chop shop/safehouse/tuning, không làm xe bị hủy khi chủ offline, không bump `PROTOCOL_VERSION`.
- **Không trùng plan hiện có**:
  - `vehicle-tuning-nitro` = **nâng cấp xe đang có** tại `customs` (ở đây chỉ dùng chung POI, luồng độ xe giữ nguyên khi đang ngồi trong xe).
  - `economy-shops-missions` = cửa hàng vũ khí/heal/phi vụ (ở đây là mặt hàng xe, không đụng `handleShop`).
  - `chop-shop-hotwire` = **bán** xe trộm và đánh dấu xe nóng (ở đây là **mua** xe hợp pháp; dùng chung tên `ownerToken`, không sửa luật bán).
  - `gangs-safehouse` = mua nhà/garage, mỗi nhà 1 khe cất xe (ở đây không phụ thuộc nhà, 2 khe đăng ký riêng).
  - `reputation-progression` = gate `UNLOCKS.customs = 8` được tái dùng; chỉ thêm 1 lý do RP mới.
  - Các plan nhẹ khác (taxi, fishing, stunt jumps, collectibles, v.v.) không liên quan đến sở hữu phương tiện.

## Trải nghiệm người chơi (luồng 1 lần mua xe)
1. **Vào đại lý**: người chơi đứng gần biển LS Customs, HUD hiện `[E] LS Customs — Mua xe / Gọi xe`. Nhấn `E` → server đẩy `dealership_state`, client mở panel showroom.
2. **Chọn xe**: panel hiện 3 mẫu `Sedan $900`, `Sport $2400`, `Truck $1500` kèm ảnh/info, ví tiền, số khe đăng ký (`1/2`), nút `[1–3] Chọn`, mũi tên `←/→` đổi màu, `Enter` xác nhận, `R` gọi xe.
3. **Giao xe**: sau khi xác nhận, tiền bị trừ ngay (`$900`), toast `Đã mua Sedan · +40 RP · xe đang được giao`, âm thanh chìa khóa xe. Xe mới xuất hiện tại chỗ đậu dự phòng gần đại lý (cùng chỗ với các xe park sẵn, không chồng lên xe đang đậu), biển `[XE CỦA BẠN]` trên minimap. Người chơi vào xe bằng `F` như bình thường.
4. **Sở hữu & bảo vệ**: nếu người khác carjack chiếc xe này, chủ đang online nhận `[Đại lý] Xe của bạn đang bị chiếm quyền` (kẻ trộm vẫn +1 sao như carjack thường); kẻ đó đem vào Customs thì bị từ chối độ xe, đem vào `fence` thì bị plan chop-shop từ chối bán nhờ `ownerToken`.
5. **Gọi xe về**: đi tới bất kỳ LS Customs nào, `E`, chọn xe trong khe → trả `$150`, xe được đưa về chỗ đậu trống gần đại lý hiện tại (bỏ qua xe đang có người lái), cooldown 120 s. Dùng khi xe bị kẹt ở đầu kia bản đồ.
6. **Không mua được**: đang trong xe, đang chết, cấp < 8, không đứng trong `customs`, không đủ tiền, đã đủ 2 khe, đang cooldown, đang trong heist/nhiệm vụ, hoặc không có chỗ đậu trống → `notice` nêu đúng lý do, **không trừ tiền, không tạo xe**.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const DEALERSHIP = {
    poiKind: 'customs' as const,
    interactExtraRadius: 0.5,
    maxSlots: 2,
    saleTypes: ['sedan', 'sport', 'truck'] as const,
    prices: { sedan: 900, sport: 2400, truck: 1500 },
    recallCost: 150,
    cooldownSec: 120,
    bayRadius: 70,          // tìm chỗ đậu trong city.parking quanh POI
    bayClearRadius: 8,      // không xe/player nào trong bán kính này
    witnessRadius: 25,      // carjack xe có chủ -> +1 sao như hiện tại
    priceRp: 40,
  } as const;
  ```
  Thêm `vehiclePurchase: 40` vào `RP_REWARDS` (`shared/config.ts:797`). **Không bump `PROTOCOL_VERSION`** (`=11`, `shared/config.ts:1`): mọi field/message mới đều additive, client/server cũ rơi qua `default`.
- **Trạng thái xe (`server/room.ts:175–197`)**: thêm `ownerToken?: string` (chủ đăng ký; cùng tên với plan chop-shop) và `dealershipSlot?: number` (1..2, để biết cần ghi đè khe nào). Xe park/traffic/cảnh sát không có hai field này. `ServerPlayer` thêm `dealershipCooldownUntil: number` (mặc định `0`).
- **Manager server-authoritative (`server/dealership.ts` mới)**:
  ```ts
  export type DealershipError =
    | 'not-on-foot' | 'not-near' | 'dead' | 'level' | 'busy'
    | 'poor' | 'full' | 'cooldown' | 'bad-type' | 'bad-color' | 'no-bay';

  export interface DealershipRoomBridge {
    city: CityLayout;
    now(): number;
    players: Map<number, ServerPlayer>;
    vehicles: Map<number, ServerVehicle>;
    findPoi(x: number, z: number, kind: PoiKind, extra: number): PoiPoint | null;
    hasUnlock(playerId: number, unlock: 'customs'): boolean;
    isPositionFree(x: number, z: number, radius: number): boolean;
    allocateVehicleId(): number;
    awardMoney(player: ServerPlayer, amount: number): void;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    send(player: ServerPlayer, message: ServerMessage): void;
    events: GameEvent[];
  }

  export class DealershipManager {
    offer(player: ServerPlayer, room: DealershipRoomBridge): void;   // push dealership_state
    buy(player: ServerPlayer, type: VehicleType, color: number, room: DealershipRoomBridge):
      { ok: true; vehicle: ServerVehicle; slot: number } | { ok: false; error: DealershipError };
    recall(player: ServerPlayer, slot: number, room: DealershipRoomBridge):
      { ok: true; vehicle: ServerVehicle } | { ok: false; error: DealershipError };
    restore(player: ServerPlayer, room: DealershipRoomBridge): void; // khi addPlayer
    persist(player: ServerPlayer, room: DealershipRoomBridge): void; // khi save/leave
    releaseVehicle(vehicle: ServerVehicle, room: DealershipRoomBridge): void;
    tick(now: number, room: DealershipRoomBridge): void;
  }
  ```
  Manager không đọc input/render; mọi quyết định (giá, màu, khe, chỗ đậu, cooldown) nằm ở server.
- **Chỗ đậu giao xe**: lọc `city.parking` trong `bayRadius` quanh POI `customs`, giữ các điểm `isPositionFree(x, z, bayClearRadius)` và không có player/xe nào trong `bayClearRadius`; chọn theo `(vehicleId + poi.id) % candidates.length` để xe của hai người không chồng nhau. Nếu rỗng → `buy`/`recall` trả `'no-bay'` **trước khi trừ tiền**.
- **Lưu trữ (`server/persistence.ts`)**: bảng mới, additive:
  ```sql
  CREATE TABLE IF NOT EXISTS owned_vehicles (
    token TEXT NOT NULL,
    slot INTEGER NOT NULL,
    type TEXT NOT NULL,
    color INTEGER NOT NULL DEFAULT 0,
    x REAL NOT NULL, z REAL NOT NULL, yaw REAL NOT NULL,
    engine_level INTEGER NOT NULL DEFAULT 0,
    nitro INTEGER NOT NULL DEFAULT 0,
    armor INTEGER NOT NULL DEFAULT 0,
    neon_color INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (token, slot)
  );
  ```
  Thêm `listOwnedVehicles(token)`, `saveOwnedVehicle(row)`, `deleteOwnedVehicle(token, slot)`, `clearOwnedVehicles(token)` — cùng pattern `safehouses`/`progression`. Không đụng `migrateColumns()` của bảng `players`.
- **Không có lệnh chat mới**: mở panel dùng `InteractMessage` (`E`) hiện có; mua/gọi xe dùng một `DealershipMessage` duy nhất. Client **không** tự tính giá/trừ tiền/cấp RP.

## Protocol
- Thêm vào `ClientMessage` (`shared/protocol.ts:178`):
  ```ts
  export interface DealershipMessage {
    t: 'dealership';
    action: 'list' | 'buy' | 'recall';
    /** Bắt buộc với `buy`, phải nằm trong `DEALERSHIP.saleTypes`. */
    type?: VehicleType;
    /** Index trong `VEHICLES[type].colors`, mặc định 0. */
    color?: number;
    /** Bắt buộc với `recall`, 1..DEALERSHIP.maxSlots. */
    slot?: number;
  }
  ```
- Thêm `ServerMessage` mới, đẩy cho chính người chơi khi mở panel và sau mỗi giao dịch (giống `TaxiStateMessage`):
  ```ts
  export interface DealershipStateMessage {
    t: 'dealership_state';
    money: number;
    cooldown: number;
    slots: Array<{ slot: number; type: VehicleType | null; color: number }>;
    catalog: Array<{ type: VehicleType; label: string; price: number; colors: number[] }>;
  }
  ```
- Thêm 2 biến thể `GameEvent` (`shared/protocol.ts:431–453`):
  ```ts
  | { k: 'vehicle_purchased'; id: number; v: number; type: VehicleType; slot: number; cost: number }
  | { k: 'vehicle_recalled'; id: number; v: number; slot: number; cost: number }
  ```
- Thêm `isValidDealershipStateMessage` theo pattern `isValidTaxiStateMessage` (`shared/protocol.ts:855`): kiểm tra `money`/`cooldown` không âm, `slots` độ dài đúng `maxSlots`, `slot` trong `[1,2]`, `type` thuộc `VEHICLE_ORDER` hoặc `null`, `catalog` khớp config, màu là số nguyên không âm.
- **Không đổi** `InputMessage`, `ShopMessage`, `TuneMessage`, `SelfSnapshot`, `WelcomeMessage` hay `PROTOCOL_VERSION`. Parse lỗi trả `invalid-dealership-action/type/color/slot`, xử lý trong `parseClientMessage` (`shared/protocol.ts:600`).

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `DEALERSHIP`, `RP_REWARDS.vehiclePurchase = 40`. |
| `shared/protocol.ts` | `DealershipMessage`, `DealershipStateMessage`, 2 event, `isValidDealershipStateMessage`, parse case `dealership`. |
| `server/dealership.ts` (mới) | `DealershipManager`: `offer`, `buy`, `recall`, `restore`, `persist`, `releaseVehicle`, `tick`; chọn chỗ đậu, validate, chống farm. |
| `server/persistence.ts` | Bảng `owned_vehicles` + 4 method; không migration cột cũ. |
| `server/room.ts` | 2 field trên `ServerVehicle` + 1 trên `ServerPlayer`; khởi tạo manager; nhánh mở showroom trong `handleInteract` (trên mặt đất tại `customs`); guard `handleTune` với owner lạ; guard `enterVehicle` (carjack xe có chủ → notify chủ); hook `addPlayer`/`removePlayer`/`saveAll`/`savePlayer`/`tick`; đẩy event mua/gọi xe. |
| `server/gameServer.ts` | Thêm case `'dealership'` vào switch message (`:214–260`); không đổi vòng tick/snapshot. |
| `src/net/client.ts` | `sendDealership(action, type?, color?, slot?)`, handler `dealership_state` → `Game.handleDealershipState`. |
| `src/ui/dealership.ts` (mới), `src/styles.css` | Panel showroom theo pattern `TuneUI` (`src/ui/tune.ts`): 3 mẫu xe, 2 khe, chọn màu bằng `←/→`, phím `1–3`/`R`/`Enter`, disable nút khi thiếu tiền/cooldown. |
| `src/game/game.ts` | `E` tại `customs` khi `inVehicle === 0` → `sendInteract()` (server push state) thay vì rơi vào nhánh mặc định (`:850–875`); prompt `[E] LS Customs — Mua xe / Gọi xe` (`:1434`); handler state/event, toast + âm thanh; `anyPanelOpen()` (`:1137`) thêm panel mới. |
| `src/render/minimap.ts` (`:134–179`), `src/ui/map.ts` | Nhãn `customs` thành "LS Customs / Đại lý Xe"; chấm màu xanh lá khi có xe đăng ký gần đó. |
| `src/game/audio.ts` | 2 cue: `carBought()` (ting + tiếng chìa khóa) và `carRecalled()` (còi ngắn). |
| `tests/dealership.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test manager, validator, integration 2 client, khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **Mở showroom (`handleInteract`, `server/room.ts:1854`)**: giữ nguyên thứ tự heist → bounty → taxi; thêm nhánh `nearestPoi(player.move.x, player.move.z, 'customs', 0.5)` **khi `player.vehicleId === null`** → `dealership.offer(player, this)` → `return`. Khi đang trong xe, `handleInteract` vẫn chỉ xử lý `spray`, và client vẫn mở tune panel như hiện tại. Guard `player.dead`, `heists.isParticipant`, `missions.hasActive`, và (`jailedUntil > now` nếu plan jail đã merge).
2. **`buy`**: kiểm tra lại **mọi** điều kiện trên server (không tin client): `player.vehicleId === null`, POI `customs` trong `poi.radius + 0.5`, `progression.hasUnlock(player.id, 'customs')`, `type ∈ DEALERSHIP.saleTypes`, `color` là index hợp lệ của `VEHICLES[type].colors`, `money >= prices[type]`, slot trống, cooldown hết, có chỗ đậu. Trừ tiền qua `awardMoney` (đã `save` ngay, `server/room.ts:1570`), `progression.award(player, 'vehiclePurchase')`, tạo xe bằng `createVehicleState`/cùng đường với `city.parking` nhưng gắn `ownerToken`, `dealershipSlot`, `colorSeed = color`, `spawnSpot` = chỗ đậu đã chọn, tuning mặc định, HP đầy. Ghi `owned_vehicles` trước khi đẩy event. Cooldown 120 s.
3. **Giao xe & vòng đời**: xe đăng ký nằm trong `this.vehicles` như xe park thường, nên `tickVehicles` (`server/room.ts:2260`) vẫn xử lý va chạm/hư hại/nổ. Khi `wrecked`, `DealershipManager.releaseVehicle` xóa row khỏi `owned_vehicles` → khe trống lại (xe nổ = mất xe, đúng chất GTA; không tự động bồi thường). Khi hết `wreckDespawnSec`, `tickVehicles` không tái sinh xe có `ownerToken` (xe đăng ký chỉ hồi sinh lại từ DB khi chủ vào lại hoặc gọi xe).
4. **`recall`**: chỉ chủ (`player.token === vehicle.ownerToken`), slot hợp lệ, tiền ≥ `$150`, cooldown hết, không đang trong xe/hết máu/heist. Chọn chỗ đậu trống quanh POI hiện tại; teleport xe (`car.x/z/yaw`, dừng `speed = 0`), đẩy occupant ra an toàn bằng `forceExitVehicle` nếu có người lạ ngồi trong, ghi lại DB, trừ tiền + save, đẩy `vehicle_recalled`. Không tạo xe mới → không thể nhân bản.
5. **Khôi phục khi vào lại (`addPlayer`, `server/room.ts:340`)**: `dealership.restore` đọc `listOwnedVehicles(token)`, tạo lại từng xe trong `this.vehicles` tại tọa độ đã lưu nếu `isPositionFree` và không có xe/player trong `bayClearRadius`; nếu chỗ cũ bị chiếm thì dùng chỗ đậu đại lý gần nhất; nếu vẫn không có thì giữ row trong DB và thử lại ở tick tiếp theo (tối đa 60 s). Không cộng tiền, không cộng RP.
6. **Lưu khi rời/go routine (`removePlayer`, `savePlayer`, `saveAll`)**: `persist` ghi lại vị trí/yaw/tuning của mọi xe có `ownerToken === player.token` còn sống; xe đang `wrecked` thì xóa row. `awardMoney` và mọi giao dịch đã `save` ngay nên restart giữa chừng không mất tiền/tài sản.
7. **Bảo vệ sở hữu**: `handleTune` (`server/room.ts:2024`) từ chối nếu `car.ownerToken && car.ownerToken !== player.token`; `enterVehicle` (`server/room.ts:1651`) nếu xe có chủ khác → vẫn cho carjack nhưng `notify` chủ online + +1 sao như hiện tại (dùng chung `civilians.anyNear`/`police.anyCopSees`). Plan chop-shop sẽ đọc cùng field `ownerToken` để từ chối bán xe có chủ — không cần sửa ở đây.
8. **Phản hồi client**: `dealership_state` → panel showroom; `vehicle_purchased`/`vehicle_recalled` → toast `Đã mua/gọi xe · -$X` (giá đã bị server trừ, client không tự trừ), `audio.carBought()/carRecalled()`, không vào killfeed. HUD prompt ưu tiên `[E] LS Customs — Mua xe / Gọi xe` khi trên mặt đất, `[E] LS Customs — Độ xe...` khi trong xe. Client không tự trừ tiền hay tự tạo xe.
9. **Chống farm & griefing**: mua có cooldown 120 s + tối đa 2 khe + giá xe cao; gọi xe có phí; giá mua > giá bán xe trộm (`chop-shop` tối đa `$420`) nên không tạo tiền; khe xe nổ bị xóa; mọi giao dịch một handler đồng bộ; token trùng đã bị `findByToken` kick session cũ (`gameServer.ts`).

## Thứ tự thực hiện
- [ ] **P1 — Shared config, protocol & store**:
  - `shared/config.ts`: `DEALERSHIP`, `RP_REWARDS.vehiclePurchase`.
  - `shared/protocol.ts`: `DealershipMessage`, `DealershipStateMessage`, 2 event, validator + parse case.
  - `server/persistence.ts`: bảng `owned_vehicles` + 4 method.
- [ ] **P2 — Manager & room integration**:
  - Tạo `server/dealership.ts`: `offer`, `buy`, `recall`, `restore`, `persist`, `releaseVehicle`, `tick`, `pickBay`.
  - `server/room.ts`: field mới, khởi tạo manager, nhánh showroom trong `handleInteract`, guard `handleTune`/`enterVehicle`, hook `addPlayer`/`removePlayer`/`savePlayer`/`saveAll`/`tick`, event.
  - `server/gameServer.ts`: case `'dealership'`.
- [ ] **P3 — Client panel, HUD, minimap & audio**:
  - `src/net/client.ts`: send/handler; `src/game/game.ts`: prompt, panel, event, `anyPanelOpen()`.
  - `src/ui/dealership.ts` + `src/styles.css`; `src/render/minimap.ts`, `src/ui/map.ts`, `src/game/audio.ts`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/dealership.test.ts` (mới, clock giả + room stub): mua sedan/sport/truck trừ đúng `$900/$2400/$1500`, cộng đúng 40 RP, gắn `ownerToken`/`dealershipSlot`, xe đậu trong `bayRadius` và không có vật thể nào trong `bayClearRadius`; từ chối `not-on-foot`, `not-near`, `dead`, `level` (cấp 7), `poor`, `full` (khe 3), `cooldown`, `bad-type` (heli/police), `bad-color`, `no-bay` — mọi trường hợp từ chối giữ nguyên tiền; `recall` trừ `$150`, teleport đúng chỗ, không tạo xe thứ 3, đẩy occupant lạ ra; xe nổ → xóa row, khe trống; `restore` hồi đúng 2 xe sau `restart` store.
- `tests/protocol.test.ts`: `parseClientMessage` chấp nhận `dealership` `list/buy/recall`, từ chối `type` lạ, `color` âm/NaN, `slot = 0/3`, action lạ; `isValidDealershipStateMessage` chấp nhận `slots` có `type: null`, từ chối độ dài sai/cooldown âm/catalog lệch config.
- `tests/server.test.ts`: 2 client (chủ + người lạ), chủ đứng tại `customs`, `interact` → nhận `dealership_state`, gửi `dealership buy` → tiền giảm đúng, nhận `vehicle_purchased`, có xe mang `ownerToken`; spam mua lần 2 → không trừ tiền thêm (cooldown/full); người lạ gọi `recall` xe của chủ → `notice` từ chối; người lạ ngồi vào xe rồi `tune` tại customs → từ chối.
- `tests/city.test.ts`: `generateCity` vẫn trả đủ POI `customs`, và `city.version` **không đổi** so với fixture hiện tại (không sửa generator).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Sedan / Sport / Truck | `$900` / `$2400` / `$1500` |
| Gọi xe về (bất kỳ đại lý) | `$150`, cooldown `120 s` |
| Khe đăng ký | `2` xe/người; xe nổ = mất khe |
| RP mỗi lần mua | `40` (gấp 2 lần độ xe `20`, nhưng có cooldown nên không farm được) |
| Gate | cấp `8` (`UNLOCKS.customs`, dùng chung LS Customs) |
| So sánh thu nhập | cướp tiệm `$200–300`/90 s, giao hàng `$250`/60 s, chop shop `$99–$320`/xe, bank heist `$750–1200`/người |

Sport `$2400` tương đương ~10 phi vụ giao hàng hoặc 3–4 cướp tiệm: đủ đau để quyết định có ý nghĩa, nhưng vẫn đạt được sau vài phiên chơi. Chop shop bán tối đa `$420` nên **không** thể mua xe rồi bán lại kiếm lời (xe đăng ký bị từ chối bán). Toàn bộ là money sink: không phát tiền mới.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Thêm POI làm đổi `city.version`, xóa nhà an toàn | **Không sinh POI mới**: tái dùng `customs`, không đụng `generatePois`; có test khóa `city.version`. |
| Xe đăng ký chồng lên xe park/traffic | `pickBay` lọc `city.parking` theo `isPositionFree` + bán kính `bayClearRadius`, luân phiên theo `(vehicleId + poi.id)`; hết chỗ → `no-bay`, không trừ tiền. |
| Spoof giá/màu/loại xe từ client | Server đọc bảng `DEALERSHIP.prices` và `VEHICLES[type].colors`; `type`/`color` nằm ngoài danh sách → `bad-type`/`bad-color`. |
| Nhân bản xe bằng `recall` hoặc reconnect | `recall` teleport cùng `vehicleId`; `persist`/`restore` ghi theo `PRIMARY KEY(token, slot)`; mỗi slot tối đa 1 xe. |
| Griefing: người lạ độ/bán xe của chủ | `handleTune` từ chối owner lạ; `ownerToken` được plan chop-shop dùng để từ chối bán; chủ nhận notify khi bị carjack. |
| Mất xe/tiền khi restart giữa giao dịch | `awardMoney` + `saveOwnedVehicle` trong cùng handler đồng bộ, trước khi đẩy event; `saveAll` ghi định kỳ. |
| Xung đột phím với tune/shop panel | Panel mới chỉ mở khi `player.vehicleId === null`; trong xe vẫn mở tune; `anyPanelOpen()` chặn mở chồng. |
| Nhầm luồng heist/taxi tại `customs` | Nhánh heist/bounty/taxi được xử lý trước; `dealership` trả `'busy'` khi đang heist/nhiệm vụ. |
| Xe đang có hành khách bị gọi về | `recall` gọi `forceExitVehicle` cho mọi occupant như `exitVehicle`; không ai bị kẹt trong xe. |
| Chỗ đậu cũ bị lấp khi chủ vào lại | `restore` thử chỗ cũ, rồi chỗ đậu đại lý gần nhất, rồi retry mỗi tick trong 60 s; row không bị xóa nhầm. |
| Client/server cũ không hiểu message mới | Không bump protocol; `dealership_state` rơi qua `default` của client cũ, `dealership` message bị server cũ trả `unknown-type` kèm error message. |

## Definition of Done
- [ ] Đứng tại `customs` (không trong xe) nhấn `E` → mở showroom, mua được 3 mẫu với giá đúng, tiền/RP trừ/cộng đúng, xe giao tới chỗ đậu trống.
- [ ] Xe mang `ownerToken` + `dealershipSlot`; người lạ không độ xe, không gọi xe; chủ nhận notify khi xe bị chiếm.
- [ ] Tối đa 2 khe, cooldown 120 s, gọi xe `$150` không tạo xe mới; spam `E`/`Enter` không trừ tiền lần 2.
- [ ] Xe/nhà sống qua disconnect + restart store; xe nổ thì xóa khe; `city.version` không đổi, không mất nhà an toàn đã mua.
- [ ] HUD/minimap/audio/panel phản ánh đúng; toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
