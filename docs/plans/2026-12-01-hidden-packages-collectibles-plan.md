# GTA-VN v21 — Gói Hàng Bí Mật (Hidden Packages / Collectibles)

## Mục tiêu
Thế giới đã phủ 2880 m địa hình thật, 8 quận, 14 danh lam, 22 nhà an toàn và taxi đi lại nhanh (`docs/plans/2026-11-28-asteroid-world-2880-plan.md`), nhưng **không có lý do gì để rời khỏi downtown trừ phi có phi vụ có lịch**: mọi nội dung kiếm tiền hiện tại đều nằm sẵn trong bán kính hub hoặc là sự kiện/bounty/heist định kỳ. Trong GTA (III/VC/SA là *hidden packages*, GTA V là các bộ sưu tập collectibles: spaceship parts, action figures, signal jammers…), sưu tầm là hoạt động tự do kinh điển: một danh sách hữu hạn các vật dụng ẩn khắp bản đồ, tìm được thì được thưởng, tiến trình lưu vĩnh viễn.

Plan này thêm **một hệ thống duy nhất: săn Gói Hàng Bí Mật server-authoritative**:
- **40 gói cố định, sinh thuần từ dữ liệu thế giới có sẵn** (`city` + `terrain`), không thêm POI, không sửa `generateCity`/`generatePois`, không đổi `city.version` (mọi thay đổi ở đó xóa sạch nhà an toàn đã mua — `server/room.ts:493`, `server/persistence.ts:482`).
- **Nhặt bằng phím `E` hiện có**, đi bộ tới trong vòng 2.6 m; server kiểm tra vị trí do **chính nó suy ra** từ helper thuần, không tin tọa độ client. Mỗi gói chỉ thưởng **một lần cho mỗi token**, lưu SQLite → sống qua reconnect/restart.
- **Thưởng theo cấp + mốc**: mỗi gói tiền/RP tăng dần theo tier; mốc 10/20/30 và hoàn thành 40/40 cộng thưởng lớn, broadcast nhẹ, mở 3 thành tựu mới. Không phạt, không trừ tiền khi thất bại.
- **Không thêm POI/NPC/xe/vũ khí/phím/lệnh chat**, không đổi vật lý, không đụng các hệ thống khác.

## Phạm vi
- **Trong phạm vi**: config `COLLECTIBLES`; helper thuần `shared/collectibles.ts`; bảng SQLite mới + 2 method; `CollectiblesManager` server-authoritative; `RpReason` + 3 achievement + 1 metric; `CollectibleRow`, `SnapshotMessage.c?`, `SelfSnapshot.collectedIds?`, 1 biến thể `GameEvent`, 1 validator; 3D marker + minimap/bản đồ `M` + HUD + audio; unit + integration test.
- **Ngoài phạm vi**: không sửa `shared/city/*`, `shared/terrain.ts`, `shared/sim/*` hay `PROTOCOL_VERSION` (mọi field/event mới đều optional/additive, client cũ rơi qua `default` của `applyEvents`); không sinh POI hay danh lam mới; không thêm daily objective (để khỏi đụng `reputation-progression`); không lưu kỷ lục thời gian/xếp hạng; không cho nhặt từ trên xe, nhảy dù hoặc trong heist/phi vụ.
- **Không trùng plan hiện có**: `asteroid-world-2880` tạo địa hình/hub nhưng không có nội dung tương tác tại các điểm xa; `economy-shops-missions` là phi vụ có POI và cooldown; `freemode-events` có lịch và bảng xếp hạng; `bounty-hunting` là PvP do người chơi treo tiền; `reputation-progression` chỉ là nơi cắm RP/achievement; `busted-jail` / `chop-shop-hotwire` (đã merge) và `rampage-challenge` / `stunt-jumps-airtime` (hai branch đang mở) lần lượt là kết cục bị bắt, kinh tế xe, kỹ năng bắn và kỹ năng lái. Sưu tầm là **động lực khám phá bản đồ, lưu vĩnh viễn**, đứng ngoài tất cả các luồng đó.

## Trải nghiệm người chơi (luồng 1 lần nhặt)
1. **Tìm thấy**: người chơi đi bộ tới góc bờ biển phía tây; trong tầm 120 m HUD hiện `KHO BÁU 07/40` và một cột sáng vàng nhấp nháy trên mặt đất (marker 3D), bản đồ `M` và minimap có dấu `?` màu vàng; nếu gói nằm ngoài màn hình minimap thì có mũi tên chỉ hướng (dùng lại `drawRimArrow`, `src/render/minimap.ts:46`).
2. **Nhặt**: đứng trong 2.6 m, HUD hiện `[E] Thu thập gói hàng · 07/40 · $270`. Nhấn `E`: server kiểm tra đang đứng, còn sống, không trong xe/heist/phi vụ, gói chưa được nhặt bởi token này → cộng tiền + RP, ghi `collectibles(token,id)`, đẩy event `collectible_found`, toast `GÓI HÀNG 07/40 · +$270 · +30 RP` và tiếng chime ngắn. Marker của người chơi này biến mất ngay; marker của người chơi khác vẫn còn (sưu tầm là cá nhân, không tranh giành được).
3. **Mốc**: ở gói thứ 10/20/30, toast lớn kèm `+§600 · +200 RP` và broadcast `[Kho báu] <tên> đã tìm được 10 gói hàng bí mật!`. Gói thứ 40 broadcast `[Kho báu] <tên> đã hoàn thành bộ sưu tập 40/40!`, cộng $3,000 + 900 RP và mở thành tựu `col_40`.
4. **Không nhặt được**: đang lái xe, đang gục, đang trong heist/robbery/delivery, đứng quá xa, hoặc gói đã nhặt → không trả tiền, không-event (trường hợp `already` được bỏ qua lặng lẽ để tránh spam `E`), HUD giữ nguyên. Không có cooldown: nguồn cung hữu hạn 40 cái nên không thể farm.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const COLLECTIBLES = {
    total: 40,
    seed: 90210,
    /** Mỗi quận 5 gói; 8 quận × 5 = 40. */
    perDistrict: 5,
    pickupRadius: 2.6,
    /** Tầm gửi marker 3D trong snapshot; bản đồ M vẽ đủ 40 từ helper. */
    viewRadius: 120,
    maxRows: 6,
    /** Khoảng cách tối thiểu tới POI/spawn và giữa hai gói. */
    poiClearance: 6,
    minSeparation: 60,
    maxSlopeDeg: 12,
    attempts: 32,
    basePayout: 150,
    perTier: 60,
    maxPayout: 420,
    rpPerPickup: 30,
    milestoneEvery: 10,
    milestoneCash: 600,
    milestoneRp: 200,
    completionCash: 3000,
    completionRp: 900,
  } as const;
  ```
  Thêm `collectibleFound: 30` vào `RP_REWARDS`. **Không bump `PROTOCOL_VERSION`**: đang có plan `busted-jail` dự kiến chiếm bước 11→12; field/event mới đều optional/additive.
- **Helper thuần (`shared/collectibles.ts` mới)** — trái tim của thiết kế:
  ```ts
  export interface Collectible {
    id: number;            // 1..40, ổn định
    x: number; z: number; y: number;
    district: DistrictId;
    label: string;         // "Gói hàng #07 · Cảng"
    tier: number;          // 0..3, dùng để tính tiền
  }
  export function collectiblesFor(city: CityLayout, terrain: TerrainData): Collectible[];
  ```
  Với mỗi `DistrictId` (8 quận) × 5 gói, RNG `mulberry32(hashString(\`${seed}|${district}|${i}\`))` lấy mẫu điểm trong vùng quận (lấy tâm từ `DISTRICTS`/`CLUSTER_HUBS`/danh lam cùng quận), rồi **từ chối** nếu `!isLand(terrain, x, z)`, `slopeAt(...).deg > maxSlopeDeg`, gần POI/spawn hơn `poiClearance`, hoặc gần gói đã chọn hơn `minSeparation`; thử lại tối đa `attempts` lần, fallback cuối là điểm cố định cách danh lam 12 m. `y = heightAt(terrain, x, z)`. Hàm **không ghi vào** `city`, không đổi signature hash, không random theo thời gian → server và client cùng `getCity()`/`getTerrain()` (đã khớp `worldVersion`/`terrainVersion` ở `src/game/game.ts:346-350`) ra đúng một danh sách. Không cần gửi danh sách tĩnh qua mạng.
- **Manager server-authoritative (`server/collectibles.ts` mới)**:
  ```ts
  export type CollectError = 'not-on-foot' | 'dead' | 'too-far' | 'blocked' | 'already';
  export interface CollectiblesRoomBridge {
    city: CityLayout;
    terrain: TerrainData;
    now(): number;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
  }
  export class CollectiblesManager {
    constructor(stashes: readonly Collectible[], store: ProfileStore);
    load(token: string): void;
    unload(token: string): void;
    isCollected(token: string, id: number): boolean;
    idsOf(token: string): number[];
    offer(player: ServerPlayer, radius: number): Collectible | null;
    collect(player: ServerPlayer, bridge: CollectiblesRoomBridge): 
      { ok: true; stash: Collectible; payout: number; count: number; milestone: boolean }
      | { ok: false; error: CollectError };
    rowsFor(player: ServerPlayer): CollectibleRow[];
  }
  ```
  `offer` chỉ đọc; `collect` là nơi duy nhất ghi DB và tính tiền. Manager không đọc input hay render. `blocked` = đang in heist hoặc có phi vụ active (`heists.isParticipant` / `missions.hasActive`).
- **Persistence (`server/persistence.ts`)**: thêm bảng
  ```sql
  CREATE TABLE IF NOT EXISTS collectibles (
    token TEXT NOT NULL, id INTEGER NOT NULL, found_at INTEGER NOT NULL,
    PRIMARY KEY (token, id)
  );
  ```
  và `loadCollected(token): Set<number>`, `markCollected(token, id): boolean` (`INSERT OR IGNORE`, `false` khi trùng), `countCollected(token): number` (để test/diagnostic). 40 dòng/token → chi phí không đáng kể. `load` gọi trong `GameRoom.addPlayer` (`server/room.ts:322`), `unload` trong `removePlayer` (`server/room.ts:408`); `markCollected` gọi **trong cùng handler đồng bộ** với `awardMoney` để không mất tiến trình khi reconnect.
- **RP & achievement**: thêm `'collectibleFound'` vào `RpReason` (`:24`) và `BASE_REWARDS` (`:71`); thêm `'collectiblesFound'` vào `AchievementMetric`/`TRACKED_METRICS` (`shared/achievements.ts:3,64`); thêm 3 spec `col_10`/`col_25`/`col_40`. **Không** thêm vào `DAILY_METRIC` hay template daily (`shared/objectives.ts`) — sưu tầm là tiến trình vĩnh viễn, không phải mục tiêu ngày.
- **Không có ClientMessage mới**: nhặt dùng `InteractMessage` (`E`) có sẵn. `handleInteract` (`server/room.ts:1854`) giữ nguyên thứ tự heist → bounty → taxi → POI, rồi gọi `collectibles.collect` như lớp cuối cùng khi người chơi đang đi bộ và không có POI được xử lý; không đụng `InputMessage`/`VehicleMessage`.

## Protocol
- Thêm type row (chỉ gửi cho người nhận, đã lọc gói đã nhặt):
  ```ts
  /** `[id, x, y, z]` — gói chưa nhặt gần nhất quanh người chơi. */
  export type CollectibleRow = [number, number, number, number];
  ```
  `SnapshotMessage.c?: CollectibleRow[]` (tối đa `maxRows = 6`, sắp theo khoảng cách; client đọc `?? []`).
- Thêm vào `SelfSnapshot` (optional, client đọc `?? []` để tương thích server cũ):
  ```ts
  collectedIds?: number[];  // id đã nhặt của token này, đã sort, tối đa 40 int
  ```
  Chỉ đi trong snapshot của **chính người chơi**, không làm phình payload của 63 người còn lại.
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'collectible_found'; id: number; playerId: number; collected: number;
      total: number; payout: number; rp: number; milestone: boolean }
  ```
  Dùng cho toast/âm thanh của người nhặt; milestone thì thêm một `event_msg` broadcast cho toàn server.
- Thêm `isValidCollectibleRow` dùng chung `isNum`/`isInt`; validator kiểm tra `id >= 1 && id <= COLLECTIBLES.total`, `y` hữu hạn, `x/z` hữu hạn. Cập nhật `tests/protocol.test.ts` theo pattern `isValidTaxiStateMessage` (`shared/protocol.ts:855`).
- **Không đổi** `ClientMessage`, `ServerMessage` union, `PlayerRow`, `VehicleRow`, `WelcomeMessage.cfg` hay `PROTOCOL_VERSION`. Client cũ bỏ qua `c`/`collectedIds` và rơi qua nhánh `default` của `applyEvents`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `COLLECTIBLES`; `RP_REWARDS.collectibleFound = 30`. |
| `shared/collectibles.ts` (mới) | `Collectible`, `collectiblesFor(city, terrain)` — helper thuần, deterministic. |
| `shared/protocol.ts` | `CollectibleRow`, `SnapshotMessage.c?`, `SelfSnapshot.collectedIds?`, event `collectible_found`, `isValidCollectibleRow`. |
| `shared/achievements.ts` | metric `'collectiblesFound'` + `TRACKED_METRICS`; 3 achievement `col_*`. |
| `server/persistence.ts` | bảng `collectibles`; `loadCollected` / `markCollected` / `countCollected`. |
| `server/collectibles.ts` (mới) | `CollectiblesManager`: `load/unload/isCollected/idsOf/offer/collect/rowsFor`. |
| `server/progression.ts` | `'collectibleFound'` trong `RpReason` và `BASE_REWARDS`. |
| `server/room.ts` | field `readonly collectibles` (`:221`); init với `collectiblesFor(this.city, this.terrain)` trong constructor (`:259-262`); `load/unload` trong `addPlayer`/`removePlayer`; nhánh nhặt cuối `handleInteract` (`:1854`); `c` và `collectedIds` trong `snapshotFor` (`:2689`). |
| `server/gameServer.ts` | Không đổi (case `interact` và snapshot/event đã có sẵn); chỉ kiểm tra integration event `collectible_found` được gửi như các event khác. |
| `src/game/game.ts` | `handleSnapshot`: `effects.syncCollectibles(snapshot.c ?? [])`; đọc `self.collectedIds` cho HUD/bản đồ; `applyEvents` (`:1571`) xử lý `collectible_found` (toast + audio, milestone broadcast). |
| `src/render/effects.ts` | `syncCollectibles(rows)`: pool mesh hộp vàng 0.7 m + cột sáng mỏng + vòng xoay, tái dùng `glowTexture`, cull theo `seen`, dispose trong `clear()` (`:536`). Tối đa 6 object/client. |
| `src/ui/hud.ts`, `src/styles.css` | Dòng `KHO BÁU n/40`, prompt `[E] Thu thập gói hàng`, toast màu vàng, thanh tiến trình mốc 10/20/30. |
| `src/render/minimap.ts`, `src/ui/map.ts` | Dấu `?` vàng cho gói chưa nhặt (đứng từ `collectiblesFor` + `collectedIds`), mũi tên mép vòng tròn cho gói gần nhất, gói đã nhặt mờ đi trên bản đồ `M`. |
| `src/game/audio.ts` | 1 cue `collected()` (chime 2 nốt + tiếng tiền) và 1 cue `milestone()` cho mốc. |
| `tests/collectibles.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test helper/manager, validator, integration 2 client + reconnect, khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **Sinh vị trí (`collectiblesFor`)**: 8 quận × 5 gói. Vùng quận lấy từ `DISTRICTS` (downtown/commercial/residential) và `CLUSTER_HUBS` + tâm danh lam (industrial/mine/canyon/mountain/coast). Mỗi điểm được rng theo `seed|district|i`, thử tối đa 32 lần; điều kiện: `isLand`, `slopeAt.deg <= 12`, cách mọi `PoiPoint` và `SpawnPoint` ≥ 6 m, cách gói đã chọn ≥ 60 m. Dùng lại `heightAt` cho `y`. Không đọc `Math.random`, không đọc đồng hồ. Test assert cùng input → cùng output.
2. **Offer & prompt**: `offer` tìm gói chưa nhặt gần nhất trong `pickupRadius`, bỏ qua khi `player.dead`, `player.vehicleId !== null`, `heists.isParticipant(player.id)` hoặc `missions.hasActive(player.id)`. Client cũng tự lọc `c` theo `self.collectedIds` nên marker đã nhặt không hiện; dù vậy server vẫn là nguồn quyết định duy nhất.
3. **Nhặt (`collect`)**: validate lại mọi điều kiện trên server (không tin client), rồi `markCollected` (INSERT OR IGNORE). Nếu trùng (`already`) trả lỗi lặng. `payout = min(maxPayout, basePayout + tier * perTier)`, `tier = floor((id - 1) / 10)` → $150/$210/$270/$330 (mốc cuối bị cap $420, thực tế không chạm). Gọi `awardMoney`, `progression.award(player, 'collectibleFound', payoutRp)`, `bump('collectiblesFound', 1)`, `flushPlayer`. Đẩy `collectible_found`, rồi `progression.checkAchievements` tự mở `col_*`.
4. **Mốc & hoàn thành**: `count % milestoneEvery === 0` → cộng `milestoneCash`/`milestoneRp` (dùng `award(..., amount)`), broadcast `event_msg`; `count === total` → cộng `completionCash`/`completionRp` và broadcast riêng. Mốc và completion chỉ xảy ra đúng một lần vì `markCollected` chặn trùng.
5. **Snapshot**: `rowsFor` lấy 6 gói chưa nhặt gần nhất trong `viewRadius = 120`, sort theo `dist2XZ`, ghi `r2` để ổn định payload. `collectedIds` lấy từ `idsOf(player.token)` (sort tăng). Cả hai đều optional ở phía client.
6. **Reconnect/restart**: DB ghi ngay trong handler; `addPlayer` load lại set theo token; `removePlayer` chỉ xóa cache trong RAM. Tiến trình không bị mất, kể cả khi server restart giữa chừng (khác với `rampage`/`stunt` chỉ lưu trong phiên).
7. **Tương tác với POI khác**: helper ép cách POI ≥ 6 m nhưng vẫn cho phép nằm trong cùng danh lam/plaza (nơi `rampage` đặt arena và `fence` của chop shop). Vì `handleInteract` xử lý heist/bounty/taxi/POI **trước**, đang đứng trong bán kính POI thì `E` vẫn ưu tiên phi vụ; gói chỉ nhặt được khi đứng ngoài vùng POI hoặc POI đó không có hành động — test chặn trường hợp chồng luồng.

## Thứ tự thực hiện
- [ ] **P1 — Shared helper, config & protocol**:
  - `shared/config.ts`: `COLLECTIBLES`, `RP_REWARDS.collectibleFound`.
  - `shared/collectibles.ts`: `collectiblesFor`, kiểm tra deterministic/land/slope/separation.
  - `shared/protocol.ts`: `CollectibleRow`, `c?`, `collectedIds?`, event `collectible_found`, `isValidCollectibleRow`.
  - `shared/achievements.ts`: metric + 3 achievement.
- [ ] **P2 — Persistence, manager & room integration**:
  - `server/persistence.ts`: bảng + 3 method, migration `CREATE TABLE IF NOT EXISTS`.
  - `server/collectibles.ts`: `CollectiblesManager` với `offer`/`collect`/`rowsFor`.
  - `server/progression.ts`: reason `collectibleFound`.
  - `server/room.ts`: khởi tạo manager, load/unload, nhánh cuối `handleInteract`, hook snapshot.
- [ ] **P3 — Client render, HUD, map & audio**:
  - `src/render/effects.ts`: marker vàng `syncCollectibles`.
  - `src/game/game.ts`: snapshot/event/toast; `src/ui/hud.ts` + `src/styles.css`: counter/prompt.
  - `src/render/minimap.ts`, `src/ui/map.ts`, `src/game/audio.ts`: dấu `?`, mũi tên, cue âm thanh.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/collectibles.test.ts` (mới, city + terrain thật): `collectiblesFor` trả đúng 40 id `1..40`, cùng input → cùng tọa độ, mọi gói `isLand` và `slope <= 12°`, cách nhau ≥ 60 m, cách mọi POI/spawn ≥ 6 m; `offer` trả `null` khi trong xe/dead/heist; `collect` thưởng đúng $150/$210/$270/$330 theo tier, trả `too-far` ngoài 2.6 m, `blocked` trong heist, `already` khi nhặt lần 2; mốc 10/20/30 cộng đúng $600/200 RP và broadcast 1 lần; gói 40 cộng $3,000/900 RP; `markCollected` trả `false` khi trùng; tạo manager mới từ cùng `store` vẫn thấy id cũ (mô phỏng reconnect); `rowsFor` trả ≤ 6 gói, sort theo khoảng cách, không chứa id đã nhặt.
- `tests/protocol.test.ts`: `isValidCollectibleRow` chấp nhận `[7, 12.5, 3, -40]`, từ chối id 0/41, NaN, row thiếu phần tử, field lạ; `parseClientMessage` vẫn chấp nhận `interact` mà không có message mới.
- `tests/server.test.ts`: 2 client (người nhặt + người quan sát), đặt người nhặt vào tọa độ gói 1 bằng API room hiện có, kiểm tra `self.collectedIds` rỗng và `snap.c` chứa gói đó; gửi `interact` → money tăng đúng, RP tăng 30, nhận `collectible_found`, `collectedIds` chứa 1, `c` không còn gói 1; client thứ 2 vẫn thấy gói 1 trong `c` (sưu tầm cá nhân); spam `E` lần 2 không trả tiền thêm; disconnect rồi join lại cùng token → gói 1 vẫn nằm trong `collectedIds`.
- `tests/city.test.ts`: `generateCity(1337).version` và số POI/landmark vẫn khớp fixture hiện tại (không sửa generator); helper không làm thay đổi `city` (so sánh snapshot trước/sau lời gọi).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Số gói | 40 (5/quận × 8 quận) |
| Tiền/gói theo tier | `$150` / `$210` / `$270` / `$330`, trần `$420` |
| RP/gói | `30` |
| Mốc 10/20/30 | `+$600` + `+200 RP` mỗi mốc |
| Hoàn thành 40/40 | `+$3,000` + `+900 RP` |
| Thành tựu | `col_10` (300 RP/$600), `col_25` (600 RP/$1,200), `col_40` (1,500 RP/$3,000) |
| Tổng nếu săn đủ | ≈ `$16,200` + ≈ `5,100 RP` (≈ lên cấp ~15 từ level 1) |

So sánh: cướp tiệm `$200–$300`/90 s, chop shop `$99–$320`/lần, bank heist `$3,000–$4,800`/phi vụ 4 người. Sưu tầm cho tổng tiền tương đương vài heist nhưng phải đi khắp 4.14 km², đi bộ tới từng điểm và không farm lại được — đây là **thưởng cho khám phá**, không phải nguồn thu nhập lặp, nên không in tiền vô tội vạ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa generator làm đổi `city.version`, mất nhà an toàn | Helper thuần **đọc** `city`/`terrain`, không sửa `shared/city/*`; test khóa `version` và fixture POI. |
| Client/server lệch tọa độ gói | Cùng `collectiblesFor`, cùng `getCity()/getTerrain()`; welcome đã khớp `worldVersion`/`terrainVersion` và client từ chối nếu lệch (`src/game/game.ts:346-350`). |
| Gói nằm trong núi/tường/không đi tới | Lọc `isLand`, `slope <= 12°`, cách POI/spawn 6 m; fallback có chỗ đứng hợp lệ; test assert trên city thật. |
| Gói chồng luồng heist/chop shop/rampage tại cùng danh lam | `handleInteract` ưu tiên heist/bounty/taxi/POI; `collect` trả `'blocked'` khi đang heist/phi vụ; test chặn. |
| Spam `E` farm tiền/RP | `markCollected` là `INSERT OR IGNORE` duy nhất; `already` trả lỗi lặng, không reward, không notify. |
| Nhiều tài khoản cùng nhặt một gói | Tiến trình theo `token`, mỗi token một lần; không chuyển nhượng được. |
| Reconnect giữa chừng mất tiến trình | Ghi DB trong cùng handler đồng bộ với `awardMoney`; load lại trong `addPlayer`. |
| Payload snapshot tăng | `c` ≤ 6 rows chỉ gửi quanh người chơi; `collectedIds` ≤ 40 int chỉ gửi cho self; event gửi người nhặt + broadcast khi milestone. |
| Marker 3D nổ geometry | Pool tối đa 6 mesh/client, tái dùng `glowTexture`, cull theo `seen`, dispose đúng trong `clear()`. |
| Client cũ không hiểu field/event mới | `c?`/`collectedIds?` optional, event nằm trong mảng `ev` có `default`; không bump protocol để tránh xung đột plan jail đang mở. |
| Achievement id trùng với plan khác | Prefix riêng `col_` + metric riêng `collectiblesFound`; không đụng `DAILY_METRIC`. |

## Definition of Done
- [ ] 40 gói được sinh deterministic từ `city` + `terrain`, nằm trên đất liền, cách POI/spawn ≥ 6 m, `city.version` không đổi.
- [ ] Đi bộ tới gói, HUD hiện prompt đúng giá do server tính; nhấn `E` → tiền/RP cộng đúng, event `collectible_found`, marker biến mất với riêng người đó; `E` lần 2 không thưởng.
- [ ] Mốc 10/20/30 và gói 40 cộng thưởng/broadcast/mở achievement đúng một lần.
- [ ] Trong xe, đang chết, đang heist/phi vụ hoặc quá xa → từ chối, không trừ tiền; reconnect cùng token giữ nguyên tiến trình.
- [ ] Bản đồ `M` và minimap hiện dấu `?` cho gói chưa nhặt và mờ đi gói đã nhặt; âm thanh/HUD hoạt động.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
