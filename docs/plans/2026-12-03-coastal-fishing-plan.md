# GTA-VN v23 — Câu cá Bờ biển (Coastal Fishing & Bait Economy)

## Mục tiêu
Tiểu hành tinh 2880 m có bờ biển, vịnh, bến cảng và vùng đất trống, nhưng ngoài phi vụ và các điểm POI thì bờ biển chỉ là ranh giới/chỗ rơi xuống `void`. Trong GTA V, câu cá là hoạt động phụ rất đặc trưng: mua cần + mồi, tìm bãi biển, thả câu, chờ cá cắn, giật cần đúng lúc, bán cá lấy tiền. Hiện tại chưa có plan nào trong `docs/plans/`, `TASKS.md` hay các PR đang mở (`stunt-jumps-airtime`, `rampage-challenge`, `hidden-packages-collectibles`, `weapon-mods-ammu-nation`) chạm tới hoạt động này.

Plan này thêm **một hệ thống duy nhất: câu cá server-authoritative ven biển**:
- **Điểm câu suy ra từ địa hình**: 12 bãi cố định sinh thuần từ `city` + `terrain` (`shared/fishing.ts`), không thêm POI, không sửa `generatePois`/`city.version` (mỗi thay đổi ở đó xóa sạch nhà an toàn đã mua — `server/room.ts:493`).
- **Vòng lặp casting có kỹ năng**: mua cần ($250) và mồi ($25/5 cái) tại Ammu-Nation đã có; `E` để thả câu (tiêu 1 mồi), server tự quyết định thời điểm cá cắn (2–7 s), `E` lần hai trong cửa sổ 1.4 s để giật cần — Perfect/Good/Late cho hệ số tiền/RP khác nhau; trễ quá thì cá thoát, không phạt tiền.
- **Cá thay đổi theo thời tiết & giờ**: cá chép ban ngày, cá trê ban đêm, cá hồi khi mưa, cá nóc khi sương mù, cá vàng và cá huyền thoại hiếm; dùng lại `worldTime`/`weather` đã có trong snapshot (`welcome`/`snap`) để chọn bảng cá — không đổi chu kỳ ngày/đêm hay hiệu ứng mưa/sương của plan `day-night-weather`.
- **Kinh tế có giới hạn**: mỗi bãi nghỉ 20 s, mỗi người tối đa 20 cá/giờ, ví mồi tối đa 20; cần & mồi lưu SQLite qua reconnect/restart; khôngfarm vô hạn bằng một bãi.
- **Không thêm NPC, xe, vũ khí, phím mới**: dùng `E`, `ShopUI`, progression, HUD, minimap và audio hiện có; không bump `PROTOCOL_VERSION` vì mọi field/event mới đều optional/additive.

## Phạm vi
- **Trong phạm vi**: config `FISHING`/`FISH_SPECIES`, helper thuần `shared/fishing.ts`, 2 cột SQLite + migration, `FishingManager` server-authoritative, mở rộng `ShopItem` với `rod`/`bait`, 1 optional field trên `SelfSnapshot` + 3 `GameEvent` variant + validator, 1 `RpReason` + 1 metric + 2 achievement, UI/3D ripple/minimap/audio, unit + integration test.
- **Ngoài phạm vi**: không sửa `shared/city/*`, `shared/terrain.ts`, `shared/sim/*`, `TIME_CYCLE`, bảng `WEAPONS`, luật sao/cảnh sát/bounty/casino/heist/chop-shop/jail; không sinh POI hay danh lam; không thêm phím/chat command/`ClientMessage` mới (`E` và `shop` là đủ); không thêm daily objective; không đổi `PROTOCOL_VERSION` (đang 11).
- **Không trùng plan hiện có**: `asteroid-world-2880` tạo bờ biển/địa hình nhưng không có tương tác ven biển; `day-night-weather` chỉ chiếu sáng/hạt mưa/sương — ở đây thời tiết chỉ đổi **bảng cá**, không đổi render; `economy-shops-missions` định nghĩa Ammu-Nation — ở đây chỉ thêm 2 hàng hàng hóa vào quầy cũ; `hidden-packages-collectibles` (PR đang mở) là 40 gói **hữu hạn nhặt một lần**, ở đây là hoạt động **lặp lại có tiêu hao mồi và canh thời gian**; `rampage-challenge` là bắn NPC, `stunt-jumps-airtime` là kỹ năng lái, `weapon-mods-ammu-nation` là độ súng — không đụng tới cần/mồi/cá; `reputation-progression` chỉ là nơi cắm RP/achievement.

## Trải nghiệm người chơi (luồng 1 lần câu)
1. **Chuẩn bị**: vào Ammu-Nation, nhấn `8` mua Cần câu ($250, chỉ một lần) và `9` mua Mồi ($25/5 cái, tối đa 20). HUD hiện `CẦN ✓ · MỒI 05`.
2. **Tìm bãi**: đi bộ tới một trong 12 bãi ven biển (minimap có vòng sóng `•`, bản đồ `M` có dấu `~`). Trong vòng 3.2 m, HUD hiện `[E] Thả câu · mồi x5 · Cá chép/Cá trê...`. Nhấn `E`: server trừ 1 mồi, phát tiếng "tõm", HUD hiện `ĐANG CHỜ...` với thanh đếm ngược.
3. **Cá cắn**: sau 2–7 s (do server RNG quyết định), event `fishing_bite` bật HUD thành `CÁ CẮN! [E]` trong 1.4 s kèm vòng sóng 3D tại mặt nước và tiếng "tách". Nhấn `E` trong `0.35 s` → Perfect ($×1.5), trong `0.8 s` → Good ($×1.0), còn lại → Late ($×0.6).
4. **Kết quả**: event `fishing_catch` hiện `CÁ HỒI · PERFECT · 1.8kg · +$143 · +30RP`, tiếng chime, cộng tiền/RP, counter `fishCaught` tăng; cá huyền thoại broadcast `[Câu cá] <tên> câu được Cá huyền thoại tại <bãi>!`. Quá cửa sổ hoặc bấm sớm khi chưa cắn → `fishing_miss`, mất mồi nhưng không phạt tiền và không cộng cooldown cá nhân.
5. **Không câu được**: chưa có cần, hết mồi, đang lái xe, đang gục, quá xa bãi, bãi vừa có người câu (20 s), hoặc đã quá 20 cá/giờ → `notice` ngắn giải thích; không trừ mồi trong các trường hợp này.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const FISHING = {
    spotCount: 12,
    minSeparation: 90,
    coastProbe: 6,
    maxSlopeDeg: 10,
    poiClearance: 8,
    interactRadius: 3.2,
    rodPrice: 250,
    baitPrice: 25,
    baitPerPack: 5,
    maxBait: 20,
    castDelayMinSec: 2,
    castDelayMaxSec: 7,
    biteWindowSec: 1.4,
    perfectSec: 0.35,
    goodSec: 0.8,
    spotCooldownSec: 20,
    hourlyCap: 20,
    viewRadius: 130,
    hudDecaySec: 2.5,
  } as const;

  export type FishWhen = 'day' | 'night' | 'rain' | 'fog' | 'any';
  export const FISH_SPECIES: readonly {
    id: string; label: string; cash: number; rp: number; weight: number; when: FishWhen;
  }[] = [
    { id: 'carp', label: 'Cá chép', cash: 45, rp: 12, weight: 32, when: 'day' },
    { id: 'catfish', label: 'Cá trê', cash: 70, rp: 16, weight: 28, when: 'night' },
    { id: 'trout', label: 'Cá hồi', cash: 95, rp: 20, weight: 18, when: 'rain' },
    { id: 'puffer', label: 'Cá nóc', cash: 120, rp: 24, weight: 12, when: 'fog' },
    { id: 'golden', label: 'Cá vàng', cash: 240, rp: 45, weight: 8, when: 'any' },
    { id: 'legend', label: 'Cá huyền thoại', cash: 600, rp: 100, weight: 2, when: 'any' },
  ];
  export const FISH_GRADE_MULTIPLIER = { perfect: 1.5, good: 1, late: 0.6 } as const;
  ```
  Thêm `rod: 250`, `bait: 25` vào `SHOP_PRICES`; `fishingCatch: 30` vào `RP_REWARDS`; `fishingCatch: 20` vào `RP_HOURLY_CAPS` và key tương ứng vào `AntiFarmKey` (`server/progression.ts:39`).
- **Helper thuần (`shared/fishing.ts` mới)**:
  ```ts
  export interface FishingSpot {
    id: number;
    x: number; z: number; y: number;
    label: string;
  }
  export function fishingSpotsFor(city: CityLayout, terrain: TerrainData): FishingSpot[];
  export function fishingCondition(worldTime: number, weather: WeatherKind): Exclude<FishWhen, 'any'>;
  export function pickFish(condition: FishConditionName, random: () => number): FishSpecies;
  ```
  `fishingSpotsFor` quét các ô lưới 60 m, giữ ô có `isLand(terrain,x,z)`, có ít nhất một hướng 6 m ra ngoài `!isLand` (bờ biển), `slopeAt(...).deg ≤ 10`, cách POI/spawn ≥ 8 m và cách bãi đã chọn ≥ 90 m; sắp xếp theo góc quanh tâm bản đồ để gán id `1..12`, cố định qua mọi lần chạy. Hàm **không ghi** vào `city`/`terrain`, không dùng thời gian → `city.version` và `terrainVersion` giữ nguyên; server gọi lúc khởi tạo `GameRoom`, client gọi sau `welcome` (`src/game/game.ts:322-352`) nên hai bên cùng danh sách, không gửi payload tĩnh. `pickFish` lọc `when === condition || 'any'`, chuẩn hóa `weight` rồi quay RNG injectable — deterministic trong test.
- **Manager server-authoritative (`server/fishing.ts` mới)**:
  ```ts
  export type FishingPhase = 'waiting' | 'bite';
  export type FishingGrade = 'perfect' | 'good' | 'late' | 'early' | 'miss';
  export interface FishingRoomBridge {
    now(): number;
    random(): number;
    worldTime(): number;
    weather(): WeatherKind;
    spots: FishingSpot[];
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    events: GameEvent[];
    awardMoney(id: number, amount: number): void;
    awardRp(id: number, amount: number): void;
    bump(id: number, metric: 'fishCaught' | 'fishLegendary', by: number): void;
    consumeHourly(id: number): boolean;
    consumeBait(player: ServerPlayer): boolean;
  }
  export class FishingManager {
    nearest(x: number, z: number): FishingSpot | null;
    interact(player: ServerPlayer, bridge: FishingRoomBridge): void;
    tick(bridge: FishingRoomBridge): void;
    cancel(playerId: number): void;
    snapshot(playerId: number, now: number): FishingSnapshot | undefined;
  }
  ```
  State nằm trong `Map<playerId, FishingAttempt>` (`spotId`, `castAt`, `biteAt`, `bitten`) + `Map<spotId, expiry>` cooldown; không thêm field ngắn hạn lên `ServerPlayer` ngoài `fishingRod`/`fishingBait` đã lưu profile. `tick()` nằm trong danh sách manager của `GameRoom.tick()` (`server/room.ts:2218-2229`), chuyển `waiting → bite` và hết hạn cửa sổ → `fishing_miss`.
- **Điểm nối `E` (`server/room.ts:1854-1897`)**: giữ nguyên thứ tự heist → bounty → taxi → POI; chỉ đổi nhánh `const poi = this.nearestPoi(...); if (!poi) return;` thành `if (!poi) { this.fishing.interact(player, this); return; }`. Bãi câu được sinh cách POI ≥ 8 m nên không chiếm quyền `E` của shop/nhà/phi vụ. `cancel()` gọi khi vào xe, chết, respawn, rời room và khi player đi quá `interactRadius * 2` khỏi bãi đang câu.
- **Lưu trữ (`server/persistence.ts`)**: thêm 2 cột `fishing_rod INTEGER NOT NULL DEFAULT 0`, `fishing_bait INTEGER NOT NULL DEFAULT 0` vào bảng `players` + 2 nhánh trong `migrateColumns()` (mẫu tại `:200-220`), đọc/ghi trong `StoredProfile`/`ProfileRow`/`load`/`save`, và đưa vào `profileOf()` (`server/room.ts:2972`) để `saveAll()` giữ cần/mồi. Không bảng/counter SQLite mới cho cá — dùng cột `progression.counters` có sẵn qua `bump`.
- **Mua hàng (`server/room.ts:1899`)**: mở rộng `ShopItem` với `'rod' | 'bait'`; `handleShop` kiểm tra đang ở `ammu` (đã có), `rod` chỉ mua khi chưa có, `bait` cộng `FISHING.baitPerPack` và clamp `FISHING.maxBait`, trừ tiền server-side, `notify`. `src/ui/shop.ts` thêm 2 hàng phím `8`/`9`; `src/game/input.ts` đã queue `Digit1`–`Digit6` — mở rộng lên `Digit9` chỉ cho panel shop.
- **Client**: `src/game/game.ts` truyền `self.fishing` vào `HudState`, thêm 3 case trong `applyEvents()` (`fishing_bite/catch/miss`); `src/render/minimap.ts` vẽ vòng sóng cho bãi trong `FISHING.viewRadius` từ `fishingSpotsFor`; `src/render/effects.ts` tái dùng pooled `wave` tại tọa độ event; `src/game/audio.ts` thêm 4 hook `castSplash/fishBite/reel/fishCatch` bằng `noiseBurst`/`tone` có sẵn.

## Protocol
```ts
/** Optional; absent on older servers — client reads `self.fishing?.rod ?? false`. */
export interface FishingSnapshot {
  phase: FishingPhase;
  /** Stable id from `fishingSpotsFor`, 1..12. */
  spot: number;
  /** Seconds until the bite while `waiting`, or remaining window while `bite`. */
  timeLeft: number;
  bait: number;
  rod: boolean;
}
```
```ts
export type GameEvent =
  // ... existing variants
  | { k: 'fishing_bite'; id: number; spot: number; x: number; y: number; z: number }
  | {
      k: 'fishing_catch';
      id: number;
      spot: number;
      species: string;
      label: string;
      weightKg: number;
      grade: Exclude<FishingGrade, 'miss'>;
      cash: number;
      rp: number;
    }
  | { k: 'fishing_miss'; id: number; spot: number; reason: 'early' | 'late' | 'moved' };
```
- Thêm `fishing?: FishingSnapshot` vào `SelfSnapshot` (`shared/protocol.ts:287-346`) và 3 variant vào `GameEvent` (`:431-453`). Thêm `isValidFishingSnapshot` theo mẫu `isValidBountySnapshot` (`:843`) để chặn `NaN`, `spot` ngoài `1..12`, `bait > FISHING.maxBait`.
- **Không bump `PROTOCOL_VERSION`** (đang 11): field optional, event mới rơi qua `default` của client cũ; client mới dùng `??`.
- **Chỉ mở rộng `ShopItem`** (`'rod' | 'bait'`) trong whitelist `parseClientMessage` (`shared/protocol.ts:600-794`) — không thêm `ClientMessage` hay sửa dispatch `server/gameServer.ts`.

## Thay đổi theo file
| File | Thay đổi |
| --- | --- |
| `shared/config.ts` | `FISHING`, `FISH_SPECIES`, `FISH_GRADE_MULTIPLIER`, `SHOP_PRICES.rod/bait`, `RP_REWARDS.fishingCatch`, `RP_HOURLY_CAPS.fishingCatch`. |
| `shared/fishing.ts` (mới) | `FishingSpot`, `fishingSpotsFor`, `fishingCondition`, `pickFish`. |
| `shared/achievements.ts` | Metric `fishCaught`, `fishLegendary`; achievement `fish_10` (250 RP/$500), `fish_legend_1` (500 RP/$1000). |
| `shared/protocol.ts` | `FishingSnapshot`, `SelfSnapshot.fishing?`, 3 event variant, `ShopItem` mở rộng, validator. |
| `server/fishing.ts` (mới) | `FishingManager`, bridge, cast/bite/reel/miss, cooldown, hourly cap, RNG. |
| `server/room.ts` | Khởi tạo manager + spots, bridge, hook `E` tại `:1879`, `tick()` tại `:2218`, `cancel` ở xe/chết/respawn/leave, mua rod/bait trong `handleShop`, `fishing` trong `snapshotFor`, `profileOf`. |
| `server/persistence.ts` | 2 cột + migration + load/save cho cần/mồi. |
| `server/progression.ts` | `RpReason`, `BASE_REWARDS`, `AntiFarmKey` cho `fishingCatch`. |
| `src/game/input.ts` | Queue `Digit7`–`Digit9` khi panel shop mở. |
| `src/ui/shop.ts` | 2 hàng `Cần câu`/`Mồi`, phím `8`/`9`, disable theo sở hữu/max/tiền. |
| `src/ui/hud.ts` + `src/styles.css` | Prompt `[E] Thả câu`, thanh chờ/cửa sổ `CÁ CẮN`, kết quả Perfect/Good/Late, class `.hud-fishing`. |
| `src/game/game.ts` | Truyền `self.fishing`, 3 case `applyEvents`, marker bãi trong `updateMinimap()`. |
| `src/render/effects.ts` | Vòng sóng tại bãi khi có event cắn/câu được. |
| `src/game/audio.ts` | 4 hook procedural. |
| `tests/fishing.test.ts` (mới) | Helper + manager + integration `GameRoom`. |
| `tests/protocol.test.ts` | Validator và snapshot optional. |

## Cơ chế gameplay chi tiết
1. **Danh sách bãi**: đúng 12 bãi, sinh từ lưới 60 m; bãi phải là đất liền, có nước trong vòng 6 m theo ít nhất một hướng, dốc ≤ 10°, cách POI/spawn ≥ 8 m và cách bãi khác ≥ 90 m; id ổn định theo góc quanh tâm. Nếu không đủ 12 ô hợp lệ thì lấy nhiều nhất có thể và `label` đánh số lại — không fallback ngẫu nhiên.
2. **Điều kiện câu**: đang sống, trên bộ (`vehicleId === null`), có cần, còn mồi, trong `FISHING.interactRadius` của bãi gần nhất, bãi hết cooldown 20 s (cooldown tính theo `spotId`, chia sẻ giữa người chơi nhưng mỗi người vẫn giữ mồi riêng).
3. **Thả câu**: `E` trừ đúng 1 mồi, đặt `phase='waiting'`, `biteAt = now + (min + random()*(max-min))`; gửi `fishing_bite` khi `tick()` tới thời điểm đó. Bấm `E` lúc `waiting` → giật sớm: `fishing_miss reason='early'`, mất mồi, không cooldown cá nhân.
4. **Giật cần**: trong cửa sổ 1.4 s, `delta = now - biteAt`; `delta ≤ 0.35` → Perfect, `≤ 0.8` → Good, còn lại Late. Ngoài cửa sổ khi `tick()` xử lý → `fishing_miss reason='late'`.
5. **Chọn cá**: `condition = fishingCondition(worldTime, weather)` (`night` khi giờ nằm ngoài 06:00–19:30 theo `TIME_CYCLE`, `rain`/`fog` ưu tiên hơn day/night), `pickFish(condition, random)` lọc `when === condition || 'any'` rồi quay trọng số. `weightKg = round(0.6 + random()*2.4, 1)`.
6. **Thưởng**: `cash = round(species.cash × gradeMultiplier)`, `rp = round(species.rp × gradeMultiplier)`; `consumeHourly` quyết định có trả RP hay không (bucket 3600 s, cap 20). Tiền vẫn trả nếu hết cap? Không — để tránh in tiền, `consumeHourly=false` → không tiền, không RP, chỉ `notice` "Đã đạt giới hạn câu cá mỗi giờ". Gọi `awardMoney`, `awardRp(playerId, 'fishingCatch', rp)`, `bump('fishCaught',1)`, `bump('fishLegendary',1)` nếu `species.id==='legend'`.
7. **Snapshot live**: `fishing` chỉ gửi cho player đang có attempt; `phase`, `spot`, `timeLeft` (đếm tới cắn hoặc tới hết cửa sổ), `bait`, `rod`. Khi không câu → không có field, client ẩn banner. Tổng chi phí 1 object optional/player, không thêm mảng snapshot.
8. **Dọn trạng thái**: `cancel()` khi đổi xe, chết, respawn, disconnect, rời bãi quá `2 × interactRadius` hoặc chuyển sang bãi khác (cú cũ tính miss `reason='moved'`, mồi đã tiêu không hoàn lại).
9. **Mua rod/bait**: rod `$250` một lần/profile; mỗi gói `$25` cho 5 mồi, clamp `$20` mồi; `handleShop` từ chối nếu đang trong xe/gục/không ở `ammu` bằng `notice` hiện có, không trừ tiền.

## Thứ tự thực hiện
- [ ] **P1 — Shared helper & contract**
  - [ ] `shared/config.ts`: config, species, price, RP, cap.
  - [ ] `shared/fishing.ts`: spots + condition + pickFish thuần.
  - [ ] `shared/protocol.ts`, `shared/achievements.ts`: snapshot/event/shop item/metric/achievement.
  - [ ] `pnpm typecheck`.
- [ ] **P2 — Server authority**
  - [ ] `server/fishing.ts`: manager + bridge + RNG injection.
  - [ ] `server/persistence.ts`: 2 cột + migration + load/save.
  - [ ] `server/progression.ts`, `server/room.ts`: RpReason, cap, shop, `E`, tick, cancel, snapshot, profile.
  - [ ] Integration test `GameRoom` + fake clock.
- [ ] **P3 — Client**
  - [ ] `src/ui/shop.ts`, `src/game/input.ts`: mua cần/mồi phím 8/9.
  - [ ] `src/ui/hud.ts`, `src/game/game.ts`, `src/styles.css`: banner + event + minimap.
  - [ ] `src/render/effects.ts`, `src/game/audio.ts`: ripple + 4 cue.
- [ ] **P4 — Verification**
  - [ ] `tests/fishing.test.ts`, bổ sung `tests/protocol.test.ts`.
  - [ ] `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Test
- `tests/fishing.test.ts` — helper (thuần, dùng `getCity()`/`getTerrain()` thật):
  - `fishingSpotsFor` trả id `1..N` ổn định qua 2 lần gọi, mỗi bãi `isLand`, dốc ≤ 10°, cách ≥ 8 m từ POI và ≥ 90 m từ bãi khác, có nước trong 6 m;
  - `fishingCondition(0.3,'clear') = 'day'`, `(0.9,'clear') = 'night'`, `(_,'rain') = 'rain'`, `(_,'fog') = 'fog'`; `pickFish('rain', ()=>0.99)` luôn nằm trong pool `{rain, any}`, RNG cố định cho cùng một output.
- `tests/fishing.test.ts` — manager (fake clock + RNG injectable):
  - cast trừ 1 mồi, `phase='waiting'`, `timeLeft` giảm; `E` sớm → `fishing_miss early`, không cooldown;
  - tick tới `biteAt` → `fishing_bite`; reel tại `+0.2s` → Perfect cash ×1.5, tại `+0.6s` → Good, tại `+1.2s` → Late; quá `+1.4s` → `miss late`;
  - di chuyển khỏi bãi → `miss moved`; cần/mồi/hết máu/không có POI → từ chối không trừ mồi;
  - bãi cooldown 20 s chặn cast thứ hai; 21 cá trong 3600 s → cá thứ 21 không tiền/RP; mồi clamp 20;
  - `fishLegendary` tăng đúng 1 khi RNG chọn legend; `fishing_catch` payload khớp `isValidFishingSnapshot`/event shape.
- Integration `GameRoom` (`ProfileStore(':memory:')`, `fakeConnection`, fake clock, inject RNG): mua rod+bait qua `handleShop`, `handleInteract` tại bãi đầu tiên từ helper, advance clock, reel, assert money/RP và event; `saveAll()` rồi room mới load cùng token vẫn có rod/bait.
- `tests/protocol.test.ts`: `isValidFishingSnapshot` chấp nhận payload hợp lệ, từ chối `NaN`/`spot = 13`/`bait = 21`; snapshot cũ thiếu `fishing` vẫn parse.
- Lệnh: `pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/smoke.mjs`.

## Cân bằng kinh tế & tiến trình
| Hạng mục | Giá trị |
| --- | --- |
| Cần câu / gói mồi | `$250` / `$25` cho 5 mồi (tối đa 20) |
| Giá cá cơ bản | `$45–$600` (hiếm nhất 2% trước hệ số) |
| Hệ số giật cần | Perfect `1.5` / Good `1.0` / Late `0.6` |
| RP/cá | `12–100` × hệ số, base reward `30` khi gọi `awardRp` không override |
| Cooldown / cap | 20 s/bãi, 20 cá/người/giờ, 1 mồi/cú |
| Trần thực tế | ~`$8,000`/giờ nếu mọi cá đều huyền thoại; kỳ vọng ~`$600–1,200`/giờ với pool thường |
| Achievement | `fish_10`: 250 RP + $500; `fish_legend_1`: 500 RP + $1000 |

So sánh: cướp tiệm cho `$200–300` mỗi 90 s nhưng cần +2 sao; câu cá cho `$45–240`/cú với chu kỳ 4–9 s và không sao — bù lại phải mua mồi, canh đúng cửa sổ 1.4 s và chịu cap 20/giờ. Cá huyền thoại ($600 × 1.5 = $900) ngang phi vụ ngân hàng ($~1000) nhưng xác suất 2%, nên không thay thế heist. RP/cá thấp hơn robbery (120) và heist (900), phù hợp hoạt động phụ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
| --- | --- |
| Helper sinh ít hơn 12 bãi do địa hình không đều | Lấy số bãi hợp lệ nhiều nhất, id ổn định theo góc; config `spotCount` là trần, không fallback ngẫu nhiên. |
| Bãi câu đè lên POI/minimap của plan khác | `poiClearance = 8 m`, `E` trong POI vẫn ưu tiên nhánh POI cũ (`server/room.ts:1878`). |
| Spam `E` để giật cần liên tục | Mỗi cast tiêu 1 mồi; `E` lúc `waiting` là miss; cap 20 cá/giờ; bãi cooldown 20 s. |
| Client gian lận gửi tọa độ bãi/thời gian giật | Không có `ClientMessage` mới; server tự suy bãi từ vị trí `player.move`, tự chốt `biteAt` và `delta` bằng đồng hồ server. |
| RNG khác nhau giữa server/client | Chỉ server quay cá; client chỉ render event; helper client thuần không dùng RNG. |
| Thời tiết đổi đúng lúc cá đang cắn | Fish pool chốt tại thời điểm reel bằng `worldTime()/weather()` lúc đó; event ghi rõ `species` nên HUD không đoán lại. |
| Reconnect giữa lúc chờ cá | `cancel()` ở `removePlayer` → mất mồi đã tiêu, không hoàn; save profile vẫn giữ rod/bait. |
| Cột SQLite mới trên DB cũ | `migrateColumns()` thêm `DEFAULT 0`, profile cũ có rod/bait = 0 như guest. |
| Snapshot phình / client cũ | 1 object optional/player, event additive, không bump version. |

## Definition of Done
- [ ] Mua cần + mồi tại Ammu-Nation, đi tới bãi ven biển, `E` → chờ → `CÁ CẮN!` → `E` → tiền/RP đúng grade, cá đúng điều kiện ngày/đêm/mưa/sương.
- [ ] Giật sớm/trễ, hết mồi, không có cần, rời bãi, bãi cooldown và cap giờ đều xử lý đúng, không trừ tiền oan.
- [ ] Cần/mồi sống qua reconnect/restart; 2 achievement mới mở đúng ngưỡng.
- [ ] Không POI/danh lam/`city.version` nào đổi; không đụng các hệ thống trong 4 PR đang mở.
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs` đều đạt.
