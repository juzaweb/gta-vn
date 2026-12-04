# GTA-VN v19 — Săn Linh Kiện Vũ trụ (Space Parts Collectibles)

## Mục tiêu
Thế giới tiểu hành tinh 2880 m đã có 8 quận, 14 landmark và 12 bãi đáp (`shared/city/poi.ts:453`), nhưng phần lớn bản đồ — đài thiên văn, trạm ra-đa, bến tàu, mỏ đá, sân bay — chỉ là cảnh vật: người chơi không có lý do gì để đi tới đó. Các vòng lặp hiện có đều diễn ra ở POI trung tâm (cướp tiệm, giao hàng, độ xe, casino, heist), còn chuyến đi đường dài chỉ cho vài RP quãng đường.

GTA V có "Spaceship Parts": 50 mảnh ghép rải rác khắp bản đồ, nhặt được thì lưu vĩnh viễn và mở khóa phần thưởng. Plan này thêm **đúng một hệ thống** theo tinh thần đó, khớp với bối cảnh tiểu hành tinh của GTA-VN:

- **30 Linh kiện Vũ trụ** nằm ở 30 điểm cố định đã được snap lên đất, trải khắp downtown, cảng, mỏ, hẻm núi, núi bắc, thị trấn tây và sân bay. Client và server cùng sinh ra danh sách từ một hàm pure dùng chung — không gửi 30 tọa độ qua mạng.
- **Nhặt bằng `E`** khi đứng gần (≤ 2.5 m), không có ClientMessage hay menu mới. Server kiểm tra mọi điều kiện, ghi SQLite `INSERT OR IGNORE`, cộng `$150` + `60 RP`, phát event `collectible_found`; mỗi tài khoản chỉ nhận thưởng một lần cho mỗi linh kiện.
- **Lưu vĩnh viễn theo token**: bảng `collectibles(token, spot_id)` mới, không đụng cột `players`. Reconnect/restart vẫn giữ số đã nhặt; linh kiện đã nhặt biến mất chỉ với người đó, người khác vẫn thấy của họ.
- **Mục tiêu dài hạn**: 2 thành tựu mới ở mốc 10 và 30 linh kiện, hiển thị trong panel "Thành tựu" hiện có; cột mốc 30 có broadcast toàn server.
- **Không sinh POI, không đổi xe/vũ khí/chế độ lái**: tái dùng `E`, HUD prompt/toast, beacon, minimap, map, audio và progression đã có.

## Phạm vi
- **Trong phạm vi**: `COLLECTIBLES` + `RP_REWARDS.collectible` trong config; `shared/collectibles.ts` (generator thuần); bảng SQLite mới + 2 method store; `server/collectibles.ts` server-authoritative; 1 field optional trong `SelfSnapshot` (`collectedParts`), 1 biến thể `GameEvent`, 1 metric + 2 achievement; prompt/toast/marker/beacon/2 cue âm thanh; unit + integration test.
- **Ngoài phạm vi**: không thêm POI (`generatePois` giữ nguyên, `city.version` không đổi → không mất nhà an toàn đã mua — `server/room.ts:493`), không thêm `ClientMessage`/`ServerMessage` mới, không thêm panel/menu, không thêm xe/vũ khí, không làm nước/bơi/thuyền, không cho trao đổi/bán linh kiện, không reset theo ngày, không respawn linh kiện đã nhặt, không PvP cướp linh kiện, không đụng luật bounty/casino/heist/taxi/chop-shop/jail.
- **Không trùng plan hiện có**: `reputation-progression` định nghĩa khung RP/achievement (ở đây chỉ thêm 1 reason + 1 metric + 2 spec); `asteroid-world-2880` định nghĩa địa hình/landmark (ở đây chỉ dùng `TerrainData` có sẵn để đặt điểm); `economy-shops-missions` là phi vụ có thời hạn ở POI (ở đây là khám phá một lần, không cooldown); `freemode-events` là sự kiện luân phiên có điểm số (ở đây là mục tiêu cá nhân vĩnh viễn); `chop-shop-hotwire` và `busted-jail` đang mở — luồng `E` của cả hai vẫn giữ nguyên thứ tự ưu tiên.

## Trải nghiệm người chơi (luồng 1 lần nhặt)
1. **Tìm**: người chơi đi bộ tới một điểm có linh kiện (ví dụ đài thiên văn phía bắc). Trong vòng 120 m, một cột sáng xanh dương nhấp nháy và khối bát diện quay chậm đánh dấu vị trí; minimap hiện chấm `✦`, full map `M` hiện tất cả điểm **chưa nhặt** của riêng người đó.
2. **Prompt**: đứng trong bán kính 2.5 m, HUD hiện `[E] Nhặt Linh kiện Vũ trụ · 12/30` (ưu tiên sau heist, trước prompt POI thường). Trong xe, đang chết, đang trong heist hoặc đang bị giam → không hiện prompt.
3. **Nhặt**: nhấn `E` → server trừ/cộng `$150`, `+60 RP`, lưu `spot_id`, xóa marker của điểm đó, toast `Đã nhặt Linh kiện Vũ trụ 07 · 13/30`, tiếng chime ngắn. Broadcast `[Khám phá] <tên> vừa tìm thấy Linh kiện Vũ trụ 07 (13/30)`; riêng lần cuối broadcast thêm `đã tìm thấy toàn bộ 30 linh kiện!`.
4. **Tiến triển**: mốc 10 mở `parts_10` (+200 RP, +$500), mốc 30 mở `parts_30` (+1200 RP, +$2500). Panel `P → Thành tựu` hiện `13/30`; nhấn `E` lần nữa tại điểm cũ chỉ nhận notice `Linh kiện này bạn đã nhặt rồi`, không cộng tiền/RP.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const COLLECTIBLES = {
    count: 30,
    pickupRadius: 2.5,
    maxHeightDelta: 3,
    rewardCash: 150,
    beaconRadius: 120,
    markerColor: 0x38e8ff,
    broadcastAtEvery: 5,
  } as const;
  ```
  Thêm `collectible: 60` vào `RP_REWARDS` (`:797`). **Không bump `PROTOCOL_VERSION`**: field self là optional, event nằm trong mảng `ev` có nhánh `default`; tránh xung đột với 2 plan jail/chop-shop đang mở.
- **Generator pure (`shared/collectibles.ts` mới)**:
  ```ts
  export interface CollectibleSpot {
    id: number;       // 1..30, ổn định theo thứ tự anchor — không bao giờ sắp xếp lại
    x: number;
    y: number;
    z: number;
    name: string;     // "Linh kiện 07 · Đài Thiên Văn Bắc"
    district: string;
  }
  export function generateCollectibleSpots(
    terrain: TerrainData,
    colliders: ColliderGrid,
  ): CollectibleSpot[];
  ```
  30 anchor cố định (dùng tọa độ landmark tại `shared/city/poi.ts:453–468` cộng các điểm rải ở 4 hub `CLUSTER_HUBS`): 10 downtown, 4 cảng, 4 mỏ, 4 thị trấn tây, 2 hẻm núi, 4 núi bắc, 3 sân bay/bờ biển. Mỗi anchor đi qua `snapToLand` (`shared/city/poi.ts:440`, export thêm từ khóa `export`, **không đổi logic**) và kiểm tra trống bằng cùng pattern `safehouseSpots`/`ColliderGrid` (`shared/city/poi.ts:94`); lấy `y = heightAt(terrain, x, z)`. Không RNG từ thời gian hay trạng thái server. Client gọi hàm này trong `buildWorld` (`src/game/game.ts:322–324`) với `getCity()/getTerrain()` như server → cùng tọa độ mà không cần gửi qua mạng.
- **Lưu trữ (`server/persistence.ts`)**: thêm bảng
  ```sql
  CREATE TABLE IF NOT EXISTS collectibles (
    token TEXT NOT NULL,
    spot_id INTEGER NOT NULL,
    collected_at INTEGER NOT NULL,
    PRIMARY KEY (token, spot_id)
  );
  CREATE INDEX IF NOT EXISTS idx_collectibles_token ON collectibles(token);
  ```
  cùng khối `CREATE TABLE` tại `:134–196` (chạy mỗi lần mở DB nên tự migration, không cần đụng `migrateColumns()` `:200`). Thêm `listCollectibles(token): number[]` (trả id đã collect, clamp `1..COLLECTIBLES.count`) và `markCollectible(token, spotId): boolean` (`INSERT OR IGNORE`, trả `changes > 0`) cạnh các method khác tại `:324–635`. Không sửa `StoredProfile`/`ProfileRow`/upsert `players`.
- **Manager server-authoritative (`server/collectibles.ts` mới)**:
  ```ts
  export type CollectError = 'not-on-foot' | 'not-near' | 'collected' | 'blocked';

  export interface CollectibleRoomBridge {
    now(): number;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
    awardRp(player: ServerPlayer, reason: 'collectible'): void;
    isHeistParticipant(id: number): boolean;
    isJailed(id: number): boolean;
    events: GameEvent[];
  }

  export class CollectibleManager {
    constructor(spots: readonly CollectibleSpot[], store: ProfileStore) {}
    attach(token: string): void;        // load set từ DB, cache Map<token, Set<number>>
    detach(token: string): void;
    found(token: string): number[];     // copy, dùng cho self snapshot
    offer(player: ServerPlayer, room: CollectibleRoomBridge): CollectibleSpot | null;
    collect(player: ServerPlayer, room: CollectibleRoomBridge):
      { ok: true; spot: CollectibleSpot; total: number } | { ok: false; error: CollectError };
  }
  ```
  `offer` chỉ đọc/rẻ; `collect` là nơi duy nhất ghi DB, cộng tiền/RP và đẩy event. Cache `Map<token, Set<number>>` được nạp lúc `attach` (`GameRoom.addPlayer`, `room.ts:322`) và xóa lúc `detach` (`removePlayer`, `room.ts:402`) — không query DB mỗi tick.
- **Progression (`server/progression.ts`, `shared/achievements.ts`)**: `'collectible'` trong `RpReason` (`:24`) và `BASE_REWARDS` (`:71`); `'partsFound'` trong `AchievementMetric` (`achievements.ts:3`) + `TRACKED_METRICS` (`:64`); 2 spec `parts_10`/`parts_30` trong `ACHIEVEMENTS` (`:36`). Dùng `progression.award(player, 'collectible')` + `progression.bump(player, 'partsFound', 1, this)` như các luồng khác. Cập nhật test khẳng định "24 achievements" (`tests/progression.test.ts:63–65`) thành 26.
- **Không có message/client mới**: nhặt dùng `InteractMessage` (`E`) có sẵn, được `GameRoom.handleInteract` xử lý sau heist/bounty/taxi và trước nhánh POI thường (`server/room.ts:1869–1878`). `handleShop`/`handleTune`/`handleCasino` không đụng. `gameServer.ts:214–260` không đổi.

## Protocol
- Thêm vào `SelfSnapshot` (`shared/protocol.ts:287`), client đọc `?? []` để tương thích server cũ:
  ```ts
  /** Id các linh kiện đã nhặt (1..COLLECTIBLES.count), chỉ gửi cho chính người chơi. */
  collectedParts?: number[];
  ```
  Tối đa 30 số nguyên, chỉ nằm trong self snapshot (không nhân 64 người). Client tự trừ danh sách này khỏi `generateCollectibleSpots` để vẽ marker và tính nearest — server không tin client tính toán.
- Thêm biến thể `GameEvent` (`shared/protocol.ts:431`):
  ```ts
  | { k: 'collectible_found'; id: number; player: number; spot: number; total: number }
  ```
  `id`/`player` là player nhặt, `spot` là id linh kiện, `total` là tổng đã nhặt sau lần này. Dùng cho toast/âm thanh/broadcast; không đi vào killfeed "giết người".
- Thêm `isValidCollectibleProgress(ids: unknown): ids is number[]` cạnh các validator khác (`shared/protocol.ts:796–912`): phải là mảng, `length <= COLLECTIBLES.count`, phần tử `isInt` trong `1..count`, không trùng; theo pattern `isValidTaxiStateMessage`.
- **Không đổi** `ClientMessage`, `ServerMessage`, `InputMessage`, `WelcomeMessage`, `VehicleRow`, `PlayerRow`, `PROTOCOL_VERSION`. Event mới rơi qua `default` của `applyEvents` (`src/game/game.ts:1571`) trên client cũ; field mới optional.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `COLLECTIBLES`; `RP_REWARDS.collectible = 60`. |
| `shared/collectibles.ts` (mới) | `CollectibleSpot`, `generateCollectibleSpots(terrain, colliders)`, 30 anchor cố định. |
| `shared/city/poi.ts` | Export `snapToLand` (`:440`) — chỉ thêm từ khóa, không đổi output/`city.version`. |
| `shared/protocol.ts` | `SelfSnapshot.collectedParts?`, event `collectible_found`, `isValidCollectibleProgress`. |
| `shared/achievements.ts` | `partsFound` metric + `TRACKED_METRICS` + 2 spec `parts_10`/`parts_30`. |
| `server/persistence.ts` | Bảng + index `collectibles`; `listCollectibles`, `markCollectible`. |
| `server/collectibles.ts` (mới) | `CollectibleManager`: `attach`, `detach`, `found`, `offer`, `collect`; cache theo token. |
| `server/progression.ts` | `RpReason 'collectible'`, `BASE_REWARDS.collectible`. |
| `server/room.ts` | Khởi tạo manager trong ctor (`:249–262`); `attach`/`detach` trong `addPlayer`/`removePlayer`; nhánh nhặt trong `handleInteract` (`:1869`); `collectedParts` trong `snapshotFor` (`:2767`); bridge `awardMoney`/`awardRp`/`isHeistParticipant`/`isJailed`. |
| `server/gameServer.ts` | Không đổi (case `interact` `:231` và snapshot/event đã có sẵn); chỉ kiểm tra integration event. |
| `src/game/game.ts` | Sinh spots trong `buildWorld` (`:322`); đọc `self.collectedParts` để lọc marker + beacon (`:693`); prompt `E` (`:1367`, `:838`); event `collectible_found` trong `applyEvents` (`:1571`). |
| `src/render/effects.ts` | `setCollectibleBeacon(target)` theo mẫu `setBountyBeacon` (`:322`), cột sáng cyan + ring nhỏ. |
| `src/render/city.ts` | Mesh bát diện phát sáng tại mỗi spot chưa nhặt trong bán kính 200 m, quay chậm; ẩn khi đã nhặt (tái dùng pattern stream POI `:334+`). |
| `src/render/minimap.ts`, `src/ui/map.ts` | Dấu `✦` xanh cho spot chưa nhặt; thêm entry legend map (`:12–25`); không đổi baked map canvas. |
| `src/ui/hud.ts`, `src/styles.css` | `HudState.collectedParts`, prompt `[E] Nhặt Linh kiện Vũ trụ · n/30`, toast xanh, thanh tiến trình nhỏ trong HUD. |
| `src/game/audio.ts` | 2 cue: `collectible()` (chime) và `collectibleComplete()` (fanfare khi 30/30). |
| `tests/collectibles.test.ts` (mới) | Generator ổn định, manager, persist, anti-dup, reward. |
| `tests/progression.test.ts` | Sửa kỳ vọng `24 → 26` achievements (`:63–65`). |
| `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Validator, integration 2 client, khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **Sinh điểm**: 30 anchor ordered, snap bằng `snapToLand`, lọc collider bằng `ColliderGrid` (fallback tìm trong bán kính 8→96 m như `snapToLand`), làm tròn 0.1 m, `id = index + 1`. Không đụng `generatePois`, không đụng `LANDMARK_SPECS` — chỉ đọc tọa độ landmark để làm anchor. Thêm/sửa anchor = thay đổi id của các điểm sau nó, vì vậy anchor chỉ được **thêm ở cuối** trong tương lai.
2. **Offer (`CollectibleManager.offer`)**: yêu cầu `!player.dead`, `player.vehicleId === null && player.seat === -1`, `!heists.isParticipant(player.id)`, `!isJailed(player.id)`, và spot chưa có trong set của token. Khoảng cách XZ ≤ `pickupRadius`, `|player.move.y - spot.y| ≤ maxHeightDelta` (tránh nhặt linh kiện trên nóc/nhảy qua). Trả spot gần nhất; `null` nếu không có (HUD ẩn prompt).
3. **Collect (`CollectibleManager.collect`)**: kiểm tra lại **mọi** điều kiện ở server (không tin client). Gọi `store.markCollectible(token, spot.id)` **trước** khi thưởng: `false` → trả `'collected'`, không cộng gì. Thành công: `awardMoney(+150)`, `award(player, 'collectible')`, `bump(player, 'partsFound', 1, room)`, thêm id vào cache, đẩy `{ k: 'collectible_found' }`, notify toast, và broadcast mỗi 5 linh kiện hoặc khi `total === COLLECTIBLES.count` (tránh spam chat). Không cooldown — số lượng hữu hạn 30 là giới hạn tự nhiên.
4. **Ưu tiên `E`**: `handleInteract` giữ nguyên thứ tự `in-vehicle spray → heists → bounties → taxi → **collectibles** → robbery/delivery/safehouse`. Người đang trong xe đã bị chặn ở nhánh đầu (`:1858–1867`), nên không cướp luồng chop-shop/spray. Bị giam (nếu plan jail landed) bị chặn bởi `isJailed`. Heist vẫn được xử lý trước nên không mất luồng giao tiền tại `fence`.
5. **Phản hồi client**: `self.collectedParts` → lọc spots → `setCollectibleBeacon(nearest trong 120 m)`, mesh + minimap/map marker; prompt do client dựng nhưng **không** tự tính tiền/RP/lưu. Event `collectible_found` → toast + `audio.collectible()`; `total === count` → `audio.collectibleComplete()` + toast vàng. Client cũ bỏ qua field/event mới an toàn.
6. **Reconnect/restart**: `attach` đọc `listCollectibles(token)` từ SQLite; `detach` chỉ xóa cache. DB là nguồn sự thật; `markCollectible` có `PRIMARY KEY (token, spot_id)` nên spam `E` hoặc double-click không thể nhân đôi reward dù có race giữa 2 connection cùng token.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, generator & protocol**:
  - `shared/config.ts`: `COLLECTIBLES`, `RP_REWARDS.collectible`.
  - `shared/collectibles.ts`: 30 anchor, `generateCollectibleSpots`, export `snapToLand` ở `shared/city/poi.ts`.
  - `shared/protocol.ts`: `collectedParts?`, event `collectible_found`, `isValidCollectibleProgress`.
  - `shared/achievements.ts`: metric + 2 spec; cập nhật kỳ vọng test đếm achievement.
- [ ] **P2 — Persistence, manager & room integration**:
  - `server/persistence.ts`: bảng/index + `listCollectibles`/`markCollectible`.
  - Tạo `server/collectibles.ts`: cache, `offer`, `collect`, bridge.
  - `server/progression.ts`: reason `collectible`.
  - `server/room.ts`: field manager, attach/detach, nhánh `E`, `snapshotFor`, bridge.
- [ ] **P3 — Client markers, HUD & audio**:
  - `src/game/game.ts`: spots, lọc đã nhặt, beacon, prompt, event.
  - `src/render/effects.ts`, `src/render/city.ts`: cột sáng + mesh bát diện.
  - `src/render/minimap.ts`, `src/ui/map.ts`, `src/ui/hud.ts`, `src/styles.css`: dấu `✦`, prompt, toast, progress.
  - `src/game/audio.ts`: 2 cue.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/collectibles.test.ts` (mới, DB `:memory:` + room stub): `generateCollectibleSpots` trả đúng 30 id liên tiếp, mọi điểm nằm trên land, y khớp `heightAt`, gọi 2 lần cho cùng output (deterministic); `offer` trả spot khi đứng trong 2.5 m, `null` khi trong xe/cách 3 m/cao hơn 3 m/đang heist/đang bị giam/đã nhặt; `collect` cộng đúng `$150` + `60 RP`, tăng `partsFound`, đẩy `collectible_found`, ghi DB; `collect` lần 2 trả `'collected'` và không cộng tiền/RP; 2 connection cùng token cùng nhặt 1 spot chỉ 1 bên nhận thưởng; mốc 10 và 30 mở đúng achievement; reconnect (`detach`/`attach` lại) vẫn thấy id đã nhặt.
- `tests/protocol.test.ts`: `isValidCollectibleProgress` chấp nhận `[]` và mảng 1..30 tăng dần, từ chối số âm/0/31/NaN/trùng/quá 30 phần tử/không phải mảng; `parseClientMessage` vẫn chấp nhận `interact` không payload mới.
- `tests/city.test.ts`: `city.version` không đổi so với fixture hiện tại (không sửa `generatePois`); 30 anchor không trùng POI/landmark hiện có và không nằm trong collider.
- `tests/progression.test.ts`: cập nhật `ACHIEVEMENTS` từ 24 → 26, id unique, metric `partsFound` có trong `TRACKED_METRICS`.
- `tests/server.test.ts`: 2 client đi tới cùng 1 spot, client A gửi `interact` → money +150, `self.collectedParts` chứa id, event broadcast; client B nhặt cùng spot vẫn nhận reward riêng (không chặn người khác); spam `E` của A không cộng thêm; reconnect A vẫn thấy spot đã nhặt; nhặt trong heist/từ trong xe không cộng.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng
| Hạng mục | Giá trị |
|---|---|
| Số linh kiện | 30 (mỗi tài khoản một lần, vĩnh viễn) |
| Phần thưởng | `$150` + `60 RP` / linh kiện → tối đa `$4500` + `1800 RP` |
| Mốc 10 | `parts_10`: +`200 RP`, +`$500` |
| Mốc 30 | `parts_30`: +`1200 RP`, +`$2500`, broadcast toàn server |
| Tổng khóa | `$7500`, `3500 RP` (chưa tính level-up cash) |
| Bán kính nhặt | 2.5 m, chênh cao ≤ 3 m, không cooldown |
| Broadcast | mỗi 5 linh kiện + lần cuối; không gửi mỗi lần |

So sánh: cướp tiệm `$200–300`/90 s, giao hàng `$250`/60 s, chop shop `$99–$320`/lần, bank heist `$3000–$4800`/phi vụ. Tổng `$7500` của bộ sưu tập chỉ bằng ~2 phi vụ heist nhưng phải đi khắp 2880 m, nên là phần thưởng khám phá một lần, không phải nguồn tiền lặp lại — không in tiền vô tội vạ, không cạnh tranh với vòng lặp phi vụ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Đổi `city.version`, mất nhà an toàn đã mua | Không đụng `generatePois`/`LANDMARK_SPECS`; chỉ export `snapToLand`. Test khóa `city.version`. |
| Client/server lệch tọa độ spot | Cùng hàm pure `generateCollectibleSpots` + cùng `TerrainData`/`ColliderGrid` từ `getCity()/getTerrain()`; không gửi tọa độ qua mạng; có test deterministic. |
| Farm tiền bằng spam `E` / 2 connection cùng token | `PRIMARY KEY (token, spot_id)` + `INSERT OR IGNORE`, ghi DB trước khi thưởng; cache set chặn ngay trong tick. |
| Nhặt nhầm POI khác ngay sát điểm | `handleInteract` xử lý collectible trước nhánh POI thường nhưng sau heist/bounty/taxi; prompt chỉ hiện khi `offer()` trả spot. |
| Nhặt từ trên cao / trong xe / trong heist / trong tù | Kiểm tra `seat === -1`, `vehicleId === null`, `|Δy| ≤ 3`, `!isHeistParticipant`, `!isJailed` ở cả `offer` và `collect`. |
| Xung đột với chop-shop/jail đang mở | Không bump protocol, không field xe; nhánh xe của `handleInteract` return trước; guard jail gọi qua bridge tùy plan đó landed hay không. |
| Spot nằm trong building hoặc rơi vào void | `snapToLand` + lọc `ColliderGrid` với fallback vòng tròn; test khẳng định mọi spot là land và không collide. |
| Payload self snapshot tăng | Tối đa 30 int, chỉ gửi cho chính người đó; client tự tính marker từ spot list có sẵn. |
| Client cũ không hiểu field/event mới | `collectedParts?` optional (`?? []`), event nằm trong `ev` có `default`, không bump `PROTOCOL_VERSION`. |
| Sửa/sắp xếp lại anchor làm đổi id của người chơi đã nhặt | Anchor chỉ thêm ở cuối; id = index + 1, có test khóa thứ tự 30 anchor. |
| DB cũ chưa có bảng `collectibles` | `CREATE TABLE IF NOT EXISTS` chạy trong constructor `ProfileStore` như mọi bảng khác; không cần migration column. |

## Definition of Done
- [ ] 30 spot được sinh giống hệt trên server và client, nằm trên đất, không đổi `city.version`.
- [ ] Đứng gần spot + `E` → `$150`, `60 RP`, `partsFound +1`, event `collectible_found`, marker biến mất chỉ với người đó.
- [ ] Nhặt lại / spam `E` / 2 connection cùng token → không cộng tiền/RP lần 2; reconnect vẫn giữ tiến trình.
- [ ] Trong xe, đang chết, đang heist, đang bị giam → không nhặt được; luồng `E` của heist/bounty/taxi/spray/chop-shop không bị chiếm.
- [ ] Mốc 10/30 mở đúng 2 achievement; panel thành tựu hiển thị 26/26 spec; broadcast lần cuối.
- [ ] HUD/minimap/map/beacon/audio phản ánh đúng; client cũ vẫn vào server được.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
