# GTA-VN v19 — Săn Kho Báu Danh Lam (Landmark Treasure Hunt)

## Mục tiêu
Bản đồ 2880 m có 14 địa danh được đặt tên (`plaza`, `bank`, `casino`, `harbour_crane`, `mine`, `observatory` … — `shared/city/poi.ts:453-468`), nhưng hiện chỉ là **4 viên kim cương trang trí trên bản đồ `M`** (`src/ui/map.ts:242-251`): không có lý do gì để đi tới Đài Thiên Văn Bắc hay Cần Cẩu Cảng bằng taxi/trực thăng, và toàn bộ vùng ngoại ô chỉ phục vụ cảnh quan.

Plan này biến 14 địa danh đó thành **14 kho báu có thật, tìm một lần cho mỗi profile**, lấy cảm hứng từ hệ thống collectibles / treasure hunt của GTA Online:
- Đến gần địa danh, thấy rương phát sáng và kim cương vàng trên minimap; nhấn `E` để khai quật.
- Server kiểm tra vị trí/trạng thái, trả tiền + RP theo từng khu vực, lưu vào SQLite và cập nhật tiến trình vĩnh viễn (kể cả reconnect/restart).
- Đủ 14/14 → thưởng hoàn thành + broadcast toàn thành phố; 2 thành tựu mới ăn vào hệ thống progression có sẵn.

Đây là cải thiện có giá trị vì nó **tạo mục tiêu dài hạn cho thế giới mở**, kích hoạt lại taxi/helipad/đường dài đã xây mà không cần thêm POI, xe, NPC, vũ khí hay physics mới.

## Phạm vi
- **Trong phạm vi**: `TREASURE` config; 14 site dẫn xuất từ `city.landmarks` (không sinh POI); `TreasureManager` server-authoritative; bảng SQLite lưu site đã tìm + cờ thưởng hoàn thành; 1 `ServerMessage` (`treasure_state`), 1 `GameEvent` (`treasure_found`); tái dùng `interact` (`E`), HUD prompt/toast, minimap, bản đồ `M`, beacon/hiệu ứng, WebAudio; 2 thành tựu + 1 metric; 1 RP reason; unit + integration test.
- **Ngoài phạm vi**: không đổi `generatePois`/`LANDMARK_SPECS` (xem rủi ro `city.version`), không thêm `ClientMessage`, không bump `PROTOCOL_VERSION`, không mở modal/menu riêng, không thêm object/va chạm vào city, không đổi police/heist/bounty/casino/chop-shop/jail, không thêm daily objective (site chỉ tìm được một lần nên daily không thể hoàn thành sau khi đã tìm hết), không cho phép tìm lại site cũ để farm.
- **Không trùng plan hiện có**: `asteroid-world-2880` tạo ra 14 landmark nhưng chỉ dùng để vẽ bản đồ (ở đây chỉ đọc); `economy-shops-missions` là phi vụ ngắn hạn lặp lại (ở đây là thu thập một lần); `reputation-progression` định nghĩa khung RP/achievement (ở đây chỉ thêm 1 reason, 1 metric, 2 achievement); `busted-jail` và `chop-shop-hotwire` là hai luồng đang mở — plan này không đụng vào flag, sao, xe hay POI của chúng.

## Trải nghiệm người chơi (luồng 1 lần khai quật)
1. **Tìm điểm**: đi/đạp xe hoặc dùng taxi/trực thăng tới một địa danh. Trong bán kính 90 m, một cột sáng vàng nhỏ xuất hiện tại vị trí rương; minimap vẽ kim cương vàng cho site **chưa tìm**, xám rỗng cho site **đã tìm** (cả hai chỉ trong 200 m). Bản đồ `M` tô vàng các kim cương đã khai quật.
2. **Khai quật**: đứng gần rương (≤ 3.5 m), HUD hiện `[E] Khai quật <tên địa danh> · +$X · +Y RP`. Nhấn `E` → server xác thực rồi cộng tiền/RP tức thì, phát event `treasure_found`: toast `Đã khai quật <tên> · +$X · +Y RP (n/14)`, hiệu ứng chớp vàng + tiếng "ting". Rương biến mất với người chơi đó vĩnh viễn.
3. **Hoàn thành**: khi site thứ 14 được tìm, cộng `$2500` + `800 RP` một lần duy nhất, broadcast `[Kho báu] <tên> đã khai quật toàn bộ 14 kho báu danh lam!`, event mang `bonus: true` để client chơi nhạc fanfare. Panel `P` hiện 2 achievement mới (7/14 site).
4. **Trở lại**: rương đã tìm không còn ánh sáng/prompt, nhưng địa danh vẫn giữ nguyên vai trò cũ (bank để cướp, casino để chơi, helipad để lên trực thăng…). Profile lưu ở SQLite nên reconnect/server restart không mất tiến trình.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const TREASURE = {
    interactRadius: 3.5,
    beaconRadius: 90,
    spotSearchRadius: 12,
    spotClearance: 1.6,
    maxSlopeDeg: 30,
    perSiteCooldownSec: 15,
    tiers: [
      { cash: 120, rp: 40 },  // downtown: plaza, fountain, bank, casino
      { cash: 220, rp: 70 },  // port/residential: night_market, parking_garage, container_yard, harbour_crane, pier
      { cash: 350, rp: 100 }, // mine/canyon/north/coast: mine, crater_arena, observatory, radar, airstrip
    ] as const,
    bonus: { cash: 2500, rp: 800 },
  } as const;
  ```
  Thêm `treasureFound`/`treasureComplete` vào `RP_REWARDS` (mức `treasureFound` dùng làm fallback; `amount` được truyền theo tier). **Không bump `PROTOCOL_VERSION`**: field/message/event mới đều optional hoặc nằm trong switch có `default`, cùng nguyên tắc với plan `chop-shop` để tránh va chạm với bước 11→12 đang mở.
- **Site dẫn xuất, không sinh POI (`server/collectibles.ts` mới)**: `TREASURE_TIERS: Record<string, 0 | 1 | 2>` khớp 14 `LandmarkKind`; `buildSites(city)` map `city.landmarks` → `{ id: landmark.kind, name, x, y, z, cash, rp }`. Dùng `kind` làm `siteId` (duy nhất trong `LANDMARK_SPECS`) thay vì `landmark.id` để không bị lệch nếu sau này đổi thứ tự mảng. Vị trí rương không phải lúc nào cũng đứng được: công thức tìm `digSpot` thử vòng tròn `r = 0, 4, 8, 12` (16 hướng), chọn điểm đầu tiên thỏa `world.land`, `isPositionFree(city, x, z, TREASURE.spotClearance)` và `world.slope?.(x,z).deg <= maxSlopeDeg`; fallback về tọa độ landmark nếu không có điểm hợp lệ. Chạy **một lần lúc khởi tạo** `GameRoom`, không đụng deterministic generator hay `city.version`.
- **Manager server-authoritative (`server/collectibles.ts`)**:
  ```ts
  export interface TreasureRoomBridge {
    city: CityLayout;
    world: StepWorld;
    players: Map<number, ServerPlayer>;
    now(): number;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
  }
  export class TreasureManager {
    readonly sites: TreasureSite[];
    attach(player: ServerPlayer, found: readonly string[], bonusClaimed: boolean): void;
    detach(playerId: number): void;
    stateFor(playerId: number): TreasureStateMessage;
    offer(player: ServerPlayer, room: TreasureRoomBridge): TreasureSite | null;
    collect(player: ServerPlayer, room: TreasureRoomBridge): CollectResult;
    tick(now: number): void;
  }
  ```
  Mỗi player có `{ found: Set<string>, bonusClaimed }` trong bộ nhớ; `offer` chỉ đọc để hiện prompt, `collect` kiểm tra lại mọi điều kiện và là nơi duy nhất cộng tiền/RP/ghi DB/đẩy state. `tick` dọn map cooldown theo site (`≤ 14` entry). Không đọc input, không render, không tin tọa độ từ client (`InteractMessage` không có payload).
- **Persistence (`server/persistence.ts`)**: bảng `treasure_sites (token, site_id, found_at, PRIMARY KEY(token, site_id))` và `treasure_bonuses (token PRIMARY KEY, claimed_at)`; `CREATE TABLE IF NOT EXISTS` trong `db.exec` hiện tại, `loadTreasure(token)` trả `{ found, bonusClaimed }`, `saveTreasureSite(token, siteId)`/`claimTreasureBonus(token)` dùng `INSERT ... ON CONFLICT DO NOTHING` để idempotent. Ghi ngay trong handler (`awardMoney` đã gọi `profiles.save` ở `server/room.ts:1570` cho tiền); không cần đưa vào autosave 30 s.
- **Progression (`server/progression.ts`, `shared/achievements.ts`)**: thêm `'treasureFound' | 'treasureComplete'` vào `RpReason`/`BASE_REWARDS`; thêm `'landmarksFound'` vào `AchievementMetric` **và** `TRACKED_METRICS`; 2 achievement `treasure_7` (target 7, 300 RP/$600) và `treasure_14` (target 14, 1000 RP/$2500); gọi `progression.bump(player, 'landmarksFound', 1, this)` ngay sau `award`. Panel `P` tự động hiển thị nhờ `ACHIEVEMENTS` + `counters` có sẵn (`src/ui/progression.ts:208`).

## Protocol
- Thêm server → client message (gửi lúc join và sau mỗi lần khai quật; **không** đưa vào snapshot 20 Hz):
  ```ts
  interface TreasureSiteInfo {
    id: string;      // LandmarkKind, ví dụ 'harbour_crane'
    name: string;
    x: number;
    y: number;
    z: number;
    cash: number;
    rp: number;
  }
  interface TreasureStateMessage {
    t: 'treasure_state';
    sites: TreasureSiteInfo[];   // 14 site tĩnh, client tự lọc theo khoảng cách
    found: string[];             // id đã khai quật của riêng player này
    bonusClaimed: boolean;
  }
  ```
  Client cũ rơi qua `default` của switch trong `NetClient` và bỏ qua hoàn toàn. Validator `isValidTreasureStateMessage` dùng `isNum`/`isInt`: `t` đúng, `sites.length <= 16`, id/site name không rỗng, tọa độ finite, `cash`/`rp >= 0`, `found` không trùng và là tập con của `sites`, `bonusClaimed` là boolean.
- Thêm biến thể `GameEvent`:
  ```ts
  | {
      k: 'treasure_found';
      id: number;
      site: string;
      name: string;
      cash: number;
      rp: number;
      count: number;
      total: number;
      bonus: boolean;
    }
  ```
  Gửi riêng cho người khai quật qua `this.events`; completion broadcast dùng `event_msg` có sẵn để mọi người thấy mà không flood. Client cũ bỏ qua qua `default` của `applyEvents` (`src/game/game.ts:1571`).
- **Không đổi** `ClientMessage`, `InputMessage`, `SelfSnapshot`, `SnapshotMessage`, `WelcomeMessage`, `PlayerRow`, `VehicleRow`, `PROTOCOL_VERSION`: dùng `interact` (`E`) hiện có, không bump version.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `TREASURE`; `RP_REWARDS.treasureFound`, `RP_REWARDS.treasureComplete`. Giữ `PROTOCOL_VERSION = 11`. |
| `shared/protocol.ts` | `TreasureSiteInfo`, `TreasureStateMessage`, entry trong `ServerMessage`, biến thể `treasure_found`, `isValidTreasureStateMessage`. |
| `shared/achievements.ts` | `landmarksFound` trong `AchievementMetric` + `TRACKED_METRICS`; 2 achievement `treasure_7`, `treasure_14`. |
| `server/collectibles.ts` (mới) | `buildSites`/`digSpot`, `TreasureManager`: `attach/detach/stateFor/offer/collect/tick`, cooldown, idempotency, event. |
| `server/persistence.ts` | 2 bảng `treasure_sites`/`treasure_bonuses`; `loadTreasure`, `saveTreasureSite`, `claimTreasureBonus`. |
| `server/progression.ts` | `RpReason` + `BASE_REWARDS` cho `treasureFound`/`treasureComplete`; `DAILY_METRIC` **không** đổi. |
| `server/room.ts` | Field `readonly treasures = new TreasureManager(this.city, this.world)` sau các manager khác (`:214-224`); `attach` trong `addPlayer` (sau `progression.attach`, dùng `profiles.loadTreasure`), `detach` khi rời; nhánh `treasures.offer` trong `handleInteract` (`:1854`, sau taxi, trước POI `robbery`/`delivery`); `treasures.tick` trong `tick`; gửi `stateFor` lúc join và sau mỗi lần collect. |
| `server/gameServer.ts` | Không đổi switch client message (`interact` đã route sẵn ở `:231`); chỉ dùng path gửi `treasure_state` của room. |
| `src/net/client.ts` | `NetHandlers.onTreasureState`, import type, case `'treasure_state'` trong switch (`:146`). |
| `src/game/game.ts` | Lưu `treasureState`; handler cập nhật state; prompt `[E] Khai quật …` trong `updateActions` (`:1426`); event `treasure_found` → toast/audio/effect (`:1571`). |
| `src/ui/map.ts` | Kim cương landmark (`:242`): tô vàng nếu id nằm trong `found`, thêm nhãn tên khi zoom cao. |
| `src/render/minimap.ts` | Tham số optional `treasure` trong `draw` (`:93`), vẽ kim cương vàng/rỗng cho site trong 200 m, mũi tên rìa cho site chưa tìm gần nhất. |
| `src/render/effects.ts` | 1 beacon vàng procedural tại site chưa tìm trong 90 m + chớp khi collect; tái dùng material/geometry có sẵn, không thêm collider. |
| `src/game/audio.ts` | `treasureFound()` và `treasureComplete()` bằng `tone`/`noiseBurst` hiện có. |
| `src/ui/hud.ts`, `src/styles.css` | Prompt/toast và dòng tiến trình `n/14` trong HUD; màu vàng kho báu. |
| `tests/collectibles.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts`, `tests/progression.test.ts` | Test manager, validator, integration 2 client, khóa `city.version`, cập nhật số achievement 24 → 26. |

## Cơ chế gameplay chi tiết
1. **Khởi tạo site**: `TreasureManager` nhận `city`/`world` từ `GameRoom`, map 14 landmark → 14 site với tier theo bảng `TREASURE_TIERS`; tính `digSpot`/cache 14 entry. Nếu một landmark bị đổi sau này, `city.version` đổi theo signature (`shared/city/generate.ts:174`) nhưng id theo `kind` vẫn khớp và DB không mất.
2. **Attach**: `addPlayer` đọc `profiles.loadTreasure(token)`, gọi `treasures.attach(player, found, bonusClaimed)`, rồi `send(player, treasures.stateFor(player.id))` ngay sau welcome/progression để client có full site list. `removePlayer` gọi `detach` để map không lớn dần theo lượt vào/ra.
3. **Offer**: `player.dead === false`, `vehicleId === null`, không trong heist (`heists.isParticipant`), site chưa có trong `found`, `now >= siteCooldown[siteId]`, và `hypot(player.move.x - site.x, player.move.z - site.z) <= TREASURE.interactRadius`. Trả `null` nếu không thỏa để không tốn băng thông; client tự lọc site theo `sites`/`found` nhận được lúc join.
4. **Collect** (`handleInteract`, sau nhánh taxi/generic POI): gọi lại toàn bộ điều kiện ở bước 3 trên server → nếu sai gửi `notice` cụ thể (`'warn'`) và không đổi số dư. Thành công: `profiles.saveTreasureSite`, `awardMoney(player, site.cash)`, `progression.award(player, 'treasureFound', site.rp, this)`, `progression.bump(..., 'landmarksFound', 1, this)`, cập nhật cooldown `$now + 15s`, đẩy `treasure_found`, gửi `treasure_state` mới. Nếu `found.size === sites.length && !bonusClaimed` → `profiles.claimTreasureBonus`, cộng bonus cash/RP, event với `bonus: true` + `broadcastEventMsg`. Mọi thay đổi tiền/DB/state xảy ra trong một handler đồng bộ.
5. **Phản hồi client**: `treasure_state` chỉ thay `found`/`bonusClaimed` (site list giữ nguyên), client vẽ lại minimap/full map; `treasure_found` hiện toast, chớp beacon, `audio.treasureFound()`; `bonus: true` → `audio.treasureComplete()` và dùng luôn `event_msg` broadcast để chat hệ thống.
6. **Chống farm/griefing**: mỗi site lưu `PRIMARY KEY(token, site_id)` → tối đa 14 lần/profile; cooldown site 15 s chặn spam hai người cùng bấm; client không gửi site id hay tọa độ; từ chối khi đang xe/chết/trong heist; RP có hourly cap của progression cho các reason có farm (ở đây reason mới không nằm trong `AntiFarmKey`, nhưng giới hạn 14 site/đời là đủ).

## Thứ tự thực hiện
- [ ] **P1 — Shared config, protocol, achievement**: `TREASURE`, `RP_REWARDS`; `TreasureStateMessage`/validator/`treasure_found`; `landmarksFound` metric + 2 achievement. Chạy `pnpm typecheck` sớm để bắt union `RpReason`/`AchievementMetric` thiếu branch.
- [ ] **P2 — Persistence & server manager**: 2 bảng + 3 method trong `persistence.ts`; `server/collectibles.ts` (`buildSites`, `digSpot`, `attach/detach/stateFor/offer/collect/tick`); `server/progression.ts` reason mới; room attach/detach/handleInteract/tick/send.
- [ ] **P3 — Client HUD, map, minimap, beacon, audio**: `NetClient` handler; `game.ts` prompt + event; `map.ts`/`minimap.ts` marker; `effects.ts` beacon; `audio.ts` cue; CSS.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/collectibles.test.ts` (mới, `ProfileStore(':memory:')` + clock giả theo pattern `tests/taxi.test.ts:37`): 14 site được sinh từ landmark, mỗi id/tier đúng, `digSpot` nằm trên land và không nằm trong collider (kiểm tra bằng `isPositionFree`), `cash`/`rp` đúng tier; `offer` trả `null` khi đang xe/chết/trong heist/ngoài 3.5 m/site đã tìm; collect cộng đúng tiền + RP + counter, ghi DB, spam `E` lần 2 không cộng thêm; site thứ 14 cộng bonus đúng 1 lần, reconnect `loadTreasure` vẫn đủ 14 và `bonusClaimed`; cooldown 15 s chặn site vừa tìm; `tick` dọn cooldown; landmark bị block hoàn toàn vẫn có fallback tọa độ hợp lệ.
- `tests/protocol.test.ts`: `isValidTreasureStateMessage` chấp nhận state 14 site hợp lệ, từ chối id trùng/NaN/tọa độ âm vô hạn/`found` chứa id lạ/`bonusClaimed` không phải boolean/`sites` quá 16; `parseClientMessage` vẫn chấp nhận `interact` không payload.
- `tests/server.test.ts`: 2 client join → mỗi bên nhận `treasure_state` với cùng 14 site nhưng `found` riêng; đặt player A tại `digSpot` của 1 site, gửi `interact` → money/RP tăng, nhận `treasure_found`, `found` của A có 1 site và của B rỗng; A bấm lại → không đổi tiền; A disconnect/reconnect → vẫn 1 site; overlap với POI `bank`/`casino` vẫn giữ nguyên luồng cũ.
- `tests/city.test.ts`: `generateCity().version` không đổi so với fixture hiện tại, `generateLandmarks` vẫn 14 entry và id/kind không trùng (không sửa generator).
- `tests/progression.test.ts`: cập nhật `expect(ACHIEVEMENTS).toHaveLength(24)` thành `26`; kiểm tra `treasure_7`/`treasure_14` unlock đúng khi bump counter tới 7/14.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| 4 site downtown (`plaza`, `fountain`, `bank`, `casino`) | `$120` + `40 RP` mỗi site |
| 5 site port/residential (`night_market`, `parking_garage`, `container_yard`, `harbour_crane`, `pier`) | `$220` + `70 RP` mỗi site |
| 5 site xa (`mine`, `crater_arena`, `observatory`, `radar`, `airstrip`) | `$350` + `100 RP` mỗi site |
| Tổng 14 site | `$3070` + `810 RP` |
| Bonus hoàn thành (1 lần) | `$2500` + `800 RP` |
| Tổng tối đa/profile | `$5570` + `1610 RP` + 2 achievement (`900 RP`, `$3100`) |
| Cooldown | `15 s` mỗi site, chỉ chặn spam; mỗi site **một lần/profile vĩnh viễn** |

So sánh: cướp tiệm `$200–$300`/90 s và giao hàng `$250`/60 s là luồng lặp; bank heist `$3000–$4800`/phi vụ 4 người. Kho báu cho tổng `$5570` nhưng phải khám phá toàn bộ 2880 m — tương đương vài phi vụ heist, chia nhỏ trên nhiều chuyến đi, không thể farm lại. Chi phí taxi (`TAXI.fare`) và nhiên liệu/thời gian di chuyển vẫn do người chơi chịu.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa landmark/POI làm đổi `city.version`, xóa nhà an toàn đã mua (`server/room.ts:493`) | **Không** đụng `LANDMARK_SPECS`/`generatePois`/signature; chỉ đọc `city.landmarks` lúc runtime. Test khóa `city.version` trong `city.test.ts`. |
| Địa danh nằm trong tòa nhà / trên dốc / sát bờ void | `digSpot` tìm vòng tròn ≤ 12 m với `world.land` + `isPositionFree(city, x, z, 1.6)` + `slope <= 30°`, fallback về tọa độ gốc; cache 14 entry lúc khởi tạo; beacon dùng tọa độ đã resolve. |
| Farm tiền bằng vào/ra hoặc nhiều client cùng bấm | `PRIMARY KEY(token, site_id)` + `INSERT ... ON CONFLICT DO NOTHING`; set `found` trong memory được nạp lại từ DB khi join; cooldown 15 s/site; server tự tính tiền. |
| Client gửi site lạ/tọa độ giả hoặc thao tác trong xe/chết | `InteractMessage` không có payload; `collect` lấy vị trí từ `player.move` và danh sách site từ `city.landmarks`, không tin client; từ chối bằng `notice`. |
| Ăn tiền thưởng hoàn thành 2 lần sau reconnect/restart | Bảng `treasure_bonuses` riêng + cờ `bonusClaimed` trong state; chỉ trả khi `found.size === sites.length && !bonusClaimed`. |
| Trùng luồng `E` tại bank/casino/heist/taxi | `handleInteract` giữ thứ tự heist → bounty → taxi → **treasure** → POI generic; treasure chỉ nhận khi đứng ≤ 3.5 m từ `digSpot`, không chặn cướp/chơi bài. |
| Client/server lệch version khi deploy | Không bump protocol; `treasure_state` là `ServerMessage` mới (client cũ rơi qua `default`), event nằm trong `ev` (switch có `default`), client mới xử lý server cũ vì `stateFor` luôn gửi đủ 14 site. |
| Progress/DB ghi không đồng bộ gây mất site khi disconnect ngay sau `E` | `saveTreasureSite` + `awardMoney` (đã `profiles.save`) + `progression.award/bump` chạy trong cùng handler trước khi đẩy event/state; test reconnect ngay sau interact. |
| Minimap/rương lộ toàn bộ bản đồ làm mất cảm giác khám phá | Chỉ gửi site list kèm tọa độ cho chính player, client vẽ beacon trong 90 m và marker minimap trong 200 m; bản đồ `M` vẫn hiện 14 kim cương như cũ, chỉ đổi màu khi đã tìm. |
| Daily objective bị kẹt khi đã tìm hết site | Không thêm daily metric; achievement là counter vĩnh viễn nên vẫn hợp lệ với thiết kế một lần/profile. |

## Definition of Done
- [ ] 14 kho báu (4/5/5) xuất phát từ landmark có sẵn, `city.version` không đổi, không POI/collider mới.
- [ ] Đứng gần rương có prompt + beacon + marker minimap; nhấn `E` cộng đúng cash/RP, toast/event, prompt biến mất vĩnh viễn.
- [ ] Bấm lại/ở xe/khi chết/khi trong heist không nhận thêm tiền; site của người chơi này không lộ cho người khác.
- [ ] 14/14 cộng bonus đúng 1 lần, broadcast toàn thành phố, 2 achievement mở khóa đúng.
- [ ] Reconnect + restart server vẫn giữ `found`/`bonusClaimed`; test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
