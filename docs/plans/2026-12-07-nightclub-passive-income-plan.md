# GTA-VN v19 — Club đêm & Thu nhập thụ động (Nightclub Empire)

## Mục tiêu
GTA-VN đã có nhiều cách **tiêu tiền một lần** (vũ khí, độ xe, nhà an toàn, casino, heist) nhưng chưa có **tài sản sinh tiền dài hạn** kiểu Nightclub/Business của GTA Online: người chơi mua một cơ sở, giữ độ "hot" bằng hoạt động chủ động, rồi thu tiền định kỳ. Đây là mảnh ghép còn thiếu trong vòng lặp **Kiếm tiền → Đầu tư → Duy trì → Thu lợi → Đầu tư lớn hơn**.

Plan này thêm **một hệ thống duy nhất: Club đêm thu nhập thụ động**:
- **4 điểm club cố định** (mỗi hub một điểm: downtown, port, mine, west) — người chơi mua **tối đa 1 club**; mỗi điểm chỉ có **1 chủ sở hữu**. Giá dao động `$2.500–$4.500` theo khu vực.
- **Độ nổi tiếng (popularity 0–100)** giảm dần theo thời gian; chủ club **tăng popularity** bằng cách tổ chức party trả phí (`$200`, +25, cooldown 5 phút; có đồng đội băng đảng đứng gần +10). Đây là phần **chủ động** của vòng lặp.
- **Doanh thu đêm**: mỗi 15 phút server cộng 1 "đêm" vào ví club: `round((300 + tier×220) × popularity/100) − (60 + tier×40)`, tối đa **3 đêm tích lũy**. Người chơi đứng tại cửa club nhấn `E` để **thu tiền + 45 RP**; tiền đã thu và popularity được lưu SQLite.
- **3 cấp nâng cấp** (`$1.200 / $2.600 / $4.500`) tăng doanh thu nhưng cũng tăng phí vận hành, tạo quyết định kinh tế thực sự thay vì "mua rồi quên".
- **Không tạo POI, NPC, xe, vũ khí hay bản đồ mới**: 4 điểm club là overlay tọa độ cố định trong `shared/config.ts`, tự động tìm chỗ trống trên city/terrain hiện có. **Không sửa `generatePois`**, nên `city.version` không đổi và nhà an toàn đã mua của mọi người không bị xóa (`server/room.ts:492`).

## Phạm vi
- **Trong phạm vi**: `NIGHTCLUB` config + bộ 4 `BusinessSite`, resolve tọa độ deterministic ở `shared/`, một `NightlifeManager` server-authoritative, 1 `ClientMessage`, 1 `ServerMessage`, 1 `GameEvent`, 1 optional field trên `SelfSnapshot`, 1 bảng SQLite mới, 1 hộp thoại UI + hotkey, marker minimap/full map, 2 cue audio, unit + protocol + persistence + integration test.
- **Ngoài phạm vi**: không thêm POI kind mới, không đổi `generateCity`/`generatePois`/`city.version`, không đổi vật lý xe/người, không thêm loại xe hay vũ khí, không mở rộng hệ thống sao/cảnh sát, không thêm interior, không thêm lệnh chat, không đổi casino/bounty/heist/missions/taxi/gang, không thêm achievement hay level unlock (chỉ 1 RP reason + 1 counter âm thầm), **không** xử lý logic tù giam của plan `busted-jail` (chỉ dùng cờ `dead/respawning` hiện có để từ chối thu tiền).
- **Không trùng plan hiện có**:
  - `economy-shops-missions` = giao dịch mua bán/phi vụ tức thì; ở đây là tài sản có **dòng tiền theo thời gian**.
  - `gangs-safehouse` = nhà ở, hồi HP, garage, respawn; ở đây là **địa điểm kinh doanh**, không cho nghỉ ngơi/garage/đổi spawn.
  - `casino-lucky-seven` = rủi ro gambling bằng chip; ở đây là thu nhập **ỔN ĐỊNH**, không dùng chip.
  - `reputation-progression` chỉ nhận 1 reason `nightclubPayout` mới; không đụng 24 achievement hay daily objectives.
  - `busted-jail` (đang mở) và `chop-shop-hotwire` (đang mở) là nguồn tiền/số phận khác; club không bán xe, không giảm sao, không bảo lãnh.
  - Các nhánh từ xa đã có plan ambulance/fishing/stock-market/collectibles/... — club đêm không nằm trong nhóm nào.

## Trải nghiệm người chơi (một vòng đêm club)
1. **Mua**: người chơi đi tới cánh cửa phát sáng của club (vòng bán kính `5 m`), HUD hiện `[E] Mua Club đêm · $2.500` (hoặc `$3.200/$3.800/$4.500`). Nhấn `E`: server kiểm tra tiền, chỗ trống, và atomic insert; trừ tiền, gán chủ, phát `[Club đêm] <tên> vừa mua <tên club>!`, mở hộp thoại quản lý.
2. **Quản lý**: hộp thoại (mở bằng `E` tại cửa hoặc `V` ở bất cứ đâu) hiện: popularity (thanh), doanh thu đang chờ, cấp độ, thời gian tới đêm tiếp, chi phí nâng cấp, cooldown party. Các nút: `Tổ chức party ($200)`, `Nâng cấp`, `Thu tiền`.
3. **Giữ popularity**: popularity khởi đầu `50`, rớt `0.33/phút` (tức ~20 điểm/giờ chơi) xuống tối thiểu `0`. Party cộng `+25` (tối đa 100), có đồng đội cùng băng trong `8 m` cộng thêm `+10`, cooldown 5 phút. Không party → doanh thu dần về 0, bắt buộc người chơi quay lại club.
4. **Thu đêm**: mỗi 15 phút (timestamp tuyệt đối của server), mỗi club có chủ nhận 1 đêm doanh thu vào `pending`; ví club chứa tối đa 3 đêm — đứng lâu không thu được vô hạn. Mỗi lần cộng đêm popularity giảm thêm `8` (phí "hao mòn thương hiệu").
5. **Thu tiền**: tại cửa club, nút `Thu tiền` hoặc `E` khi có `pending > 0`: cộng `$pending` vào `$money`, cộng `45 RP`, phát event `business_payout` (toast + tiếng tiền). Cooldown thu `10 s`. Nếu popularity quá thấp khiến doanh thu âm, tiền thu `0` (không trừ ví người chơi; phí vận hành chỉ khấu trừ vào doanh thu).
6. **Ngắt kết nối**: mọi trạng thái (chủ, cấp, popularity, `pending`, `lastAccrual`) nằm trong SQLite; reconnect thấy nguyên trạng thái. Vì `lastAccrual` là timestamp, club vẫn tích tối đa 3 đêm khi offline, nhưng popularity đã rớt nên offline không in tiền.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export interface BusinessSite {
    name: string;
    x: number;
    z: number;
    price: number;
  }

  export const NIGHTCLUB = {
    sites: [
      { name: 'Club Neon · Trung Tâm', x: 150, z: -90, price: 4500 },
      { name: 'Club Cảng · Bến Tàu', x: -700, z: -420, price: 3200 },
      { name: 'Club Mỏ · Đồi Đỏ', x: 600, z: 520, price: 3800 },
      { name: 'Club Tây · Ngoại Ô', x: -950, z: 900, price: 2500 },
    ] as readonly BusinessSite[],
    radius: 5,
    interactExtraRadius: 0.5,
    freeRadius: 7,
    searchStep: 4,
    searchMax: 12,
    popularityStart: 50,
    popularityDecayPerMin: 0.33,
    popularityPerNight: 8,
    promotionCost: 200,
    promotionGain: 25,
    promotionGangBonus: 10,
    promotionGangRadius: 8,
    promotionCooldownSec: 300,
    accrualSec: 900,
    maxPendingNights: 3,
    collectCooldownSec: 10,
    baseIncome: 300,
    incomePerTier: 220,
    upkeepBase: 60,
    upkeepPerTier: 40,
    upgradeCosts: [1200, 2600, 4500] as readonly number[],
    maxTier: 3,
  } as const;
  ```
  Thêm `RP_REWARDS.nightclubPayout = 45` (`shared/config.ts:797`). **Không bump `PROTOCOL_VERSION`**: field/event mới đều optional/additive; plan jail đang giữ bước 11→12.
- **Resolve tọa độ không đổi city version (`shared/businessSites.ts` mới)**:
  - `resolveBusinessSites(city: CityLayout)` lấy 4 tọa độ trong `NIGHTCLUB.sites`, xoay spiral `searchStep = 4 m`, tối đa `searchMax = 12` vòng, chọn điểm đầu tiên thỏa `isLand(x,z)` và `isPositionFree(city,x,z,NIGHTCLUB.freeRadius)` (`shared/city/generate.ts:218`), lấy `y = heightAt(x,z)`; cache theo `city.version`.
  - Hàm này là pure và chạy **giống hệt trên server lẫn client** (cùng seed/city/terrain), nên marker 3D/minimap và kiểm tra khoảng cách server không bao giờ lệch. Không động `PoiKind`, `POI_RADII`, `generatePois`, `city.version`, `safehouse_version`.
- **Manager server-authoritative (`server/nightlife.ts` mới)**:
  ```ts
  export type BusinessError =
    | 'not-owner' | 'taken' | 'not-near' | 'moving' | 'not-enough'
    | 'cooldown' | 'max-tier' | 'dead' | 'blocked';

  export interface NightlifeRoomBridge {
    sites: readonly ResolvedBusinessSite[];
    players: Map<number, ServerPlayer>;
    now(): number;
    isNearSite(x: number, z: number, site: BusinessSite, extra: number): boolean;
    gangMatesNear(player: ServerPlayer, x: number, z: number, radius: number): number;
    awardMoney(player: ServerPlayer, amount: number): void;
    awardRp(player: ServerPlayer, reason: 'nightclubPayout', amount?: number): void;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    profiles: ProfileStore;
  }

  export class NightlifeManager {
    load(): void;
    offer(player: ServerPlayer): BusinessOffer | null;
    handle(player: ServerPlayer, action: BusinessAction, site: number, room: NightlifeRoomBridge): BusinessError | null;
    tick(now: number, room: NightlifeRoomBridge): void;
    stateFor(player: ServerPlayer): BusinessStateMessage | null;
    flush(player: ServerPlayer): void;
    flushAll(): void;
  }
  ```
  - Mọi quyết định (giá, ownership, popularity, tiền, cooldown) nằm ở server; client chỉ gửi `action` + `site` và hiển thị dữ liệu nhận được. `offer` trả `null` khi không đứng gần club để không tốn băng thông.
  - `handle` là nơi duy nhất trừ/cộng tiền và ghi DB. Dùng transaction SQLite cho `buy`: `INSERT INTO businesses (...) VALUES (...) ON CONFLICT(site_id) DO NOTHING` rồi kiểm tra `owner_token === player.token`; nếu insert thất bại → `taken`, không trừ tiền (cùng mô hình atomic với `tryBuySafehouse` ở `server/room.ts:764–1013`).
- **Persistence (`server/persistence.ts`)**: bảng `businesses (site_id INTEGER PRIMARY KEY, owner_token TEXT NOT NULL, tier INTEGER NOT NULL DEFAULT 0, popularity REAL NOT NULL DEFAULT 50, pending INTEGER NOT NULL DEFAULT 0, nights INTEGER NOT NULL DEFAULT 0, last_accrual INTEGER NOT NULL, updated_at INTEGER NOT NULL)` + `meta.business_version` riêng. Không `ALTER TABLE players`, không đụng `safehouse_version`; đổi layout 4 site thì chỉ reset bảng này bằng `business_version`, nhà an toàn nguyên vẹn. `flush` gọi từ autosave 30 s và on-disconnect (`server/gameServer.ts:291`, `:333`).
- **RP (`server/progression.ts`)**: thêm `'nightclubPayout'` vào `RpReason` (`:24`) và `BASE_REWARDS` (`:71`); `progression.bump(player, 'nightclubNights', nights)` để theo dõi counter mà **không** thêm achievement. Dùng chung `GameRoom.awardRp` (`server/room.ts:2946`).
- **Không có input message mới cho hành động**: dùng `BusinessMessage` mới (xem Protocol), gửi từ hộp thoại hoặc phím `E`. Hotkey `V` (chưa dùng; `B` gang, `P` progression, `M` map — `src/game/input.ts:70–80`) mở hộp thoại club ở mọi nơi, `E` ưu tiên cửa club khi đang đứng gần.

## Protocol
- Thêm `ClientMessage`:
  ```ts
  export type BusinessAction = 'buy' | 'promote' | 'upgrade' | 'collect';
  export interface BusinessMessage {
    t: 'business';
    action: BusinessAction;
    site: number;
  }
  ```
  `parseClientMessage` (`shared/protocol.ts:600–794`) validate `action` thuộc enum, `site` là int `0..NIGHTCLUB.sites.length-1`; mọi giá trị tiền/popularity đều do server tính.
- Thêm `ServerMessage` (chỉ gửi cho chủ, dirty-based như `progression`):
  ```ts
  export interface BusinessStateMessage {
    t: 'business_state';
    site: number;
    tier: number;
    popularity: number;   // 0..100
    pending: number;      // $ đang chờ thu
    nights: number;       // 0..3
    nextAccrual: number;  // timestamp ms
    promoteReady: number; // timestamp ms
    collectReady: number; // timestamp ms
    incomePerNight: number;
  }
  ```
- Thêm vào `SelfSnapshot` (optional, client đọc `?? null`):
  ```ts
  export interface BusinessOffer {
    site: number;
    action: 'buy' | 'open' | 'collect';
    price?: number;
    pending?: number;
    reason?: 'taken' | 'dead' | 'blocked';
  }
  businessOffer?: BusinessOffer | null;
  ```
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'business_payout'; id: number; site: number; amount: number; nights: number }
  ```
  Dùng cho toast/âm thanh; không vào killfeed.
- Thêm `isValidBusinessState` dùng chung `isNum`/`isInt` (kiểm tra `popularity 0..100`, `nights 0..3`, `pending >= 0`, `tier 0..3`); test theo pattern `isValidTaxiStateMessage` (`tests/protocol.test.ts`).
- **Không đổi** `InputMessage`, `VehicleRow`, `PlayerRow`, `WelcomeMessage`, `PROTOCOL_VERSION`. Client cũ rơi qua `default` của switch `ServerMessage` (`src/net/client.ts:157`) và bỏ qua `businessOffer?`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `BusinessSite`, `NIGHTCLUB`, `RP_REWARDS.nightclubPayout = 45`. |
| `shared/businessSites.ts` (mới) | `ResolvedBusinessSite`, `resolveBusinessSites(city)` — spiral search, `isLand`, `isPositionFree`, `heightAt`, cache theo `city.version`. |
| `shared/protocol.ts` | `BusinessAction`, `BusinessMessage`, `BusinessStateMessage`, `BusinessOffer`, `SelfSnapshot.businessOffer?`, event `business_payout`, `isValidBusinessState`, validate trong `parseClientMessage`. |
| `server/nightlife.ts` (mới) | `NightlifeManager`: `load`, `offer`, `handle`, `tick`, `stateFor`, `flush`, `flushAll`; công thức doanh thu, decay, party, nâng cấp, cooldown. |
| `server/persistence.ts` | Bảng `businesses`, `StoredBusiness`, CRUD atomic (`claimBusiness`, `saveBusiness`, `listBusinesses`, `clearBusinessesForVersion`), `business_version` meta. |
| `server/progression.ts` | `'nightclubPayout'` trong `RpReason` + `BASE_REWARDS`. |
| `server/room.ts` | Khởi tạo/load manager; `handleBusiness` trong dispatch; ưu tiên `business` trong `handleInteract` khi gần site; `offer` trong `snapshotFor`; `tick` gọi `nightlife.tick`; `stateFor` đẩy message khi join/dirty; flush cùng autosave/disconnect. |
| `server/gameServer.ts` | Thêm case `'business'` vào switch dispatch (`:214–260`); không đổi transport, tick hay rate limit. |
| `src/net/client.ts` | Handler `onBusinessState`, case `'business_state'`, `sendBusiness(action, site)`. |
| `src/main.ts` | Wire `onBusinessState` → `game.handleBusinessState`. |
| `src/game/input.ts` | Hotkey `KeyV` → callback `onClub` (không đụng B/P/M/Enter). |
| `src/game/game.ts` | Panel `NightclubUI`; đọc `self.businessOffer` để hiện prompt `[E]`; xử lý event `business_payout` (toast + audio); đồng bộ state; ưu tiên club trong `updateActions` (`:838`) trước nhánh fallback. |
| `src/ui/nightclub.ts` (mới) | Hộp thoại quản lý club (popularity, pending, tier, nút party/upgrade/collect), pattern giống `src/ui/safehouse.ts`. |
| `src/ui/hud.ts`, `src/styles.css` | Prompt `[E] Mua/Mở club`, thanh popularity nhỏ trong panel, toast thu tiền. |
| `src/render/minimap.ts`, `src/ui/map.ts` | Icon "N" cho 4 site (từ `resolveBusinessSites`, **không** đọc POI), nhấp nháy khi `pending > 0`; chú thích map. |
| `src/render/effects.ts` | Beacon cổng club (dùng API beacon hiện có) + nháy khi có `pending`. |
| `src/game/audio.ts` | 2 cue: `clubBuy()` (nhạc nền ngắn + tiếng champagne) và `clubPayout()` (tiếng tiền/register). |
| `tests/nightlife.test.ts` (mới) | Manager + công thức + cooldown + decay + cap, clock giả. |
| `tests/businessSites.test.ts` (mới) | 4 site resolve trên land, không đụng collider, deterministic, **city.version không đổi**. |
| `tests/protocol.test.ts` | `BusinessMessage` validator, `isValidBusinessState`, tương thích snapshot thiếu field. |
| `tests/persistence.test.ts` | Atomic claim 2 client cùng site, flush/reload state, `business_version` không xóa safehouse. |
| `tests/server.test.ts` | 2 client integration: mua, party, nâng cấp, tick cộng đêm, thu tiền, event gửi đúng. |

## Cơ chế gameplay chi tiết
1. **Resolve site**: `resolveBusinessSites(city)` chạy lúc `GameRoom` khởi tạo và lúc client build world. Nếu tọa độ gốc nằm trong building, spiral tìm chỗ trống gần nhất; nếu không tìm được (cực kỳ hiếm), bỏ site đó khỏi danh sách active và log cảnh báo — **không** fallback sang sinh POI mới.
2. **Mua (`action: 'buy'`)**: yêu cầu `!player.dead`, `!heists.isParticipant`, `player.vehicleId === null`, `self` đứng trong `radius + 0.5` của site, chưa sở hữu club nào (`profiles.listBusinesses().some(owner === token)`), site chưa có chủ, tiền ≥ `site.price`. Thành công: atomic claim + trừ tiền + `popularity = 50`, `tier = 0`, `pending = 0`, `nights = 0`, `lastAccrual = now`, flush DB, notify, broadcast `event_msg`, đẩy `business_state`.
3. **Party (`action: 'promote'`)**: chỉ chủ, trong radius, `promoteReady <= now`, có tiền `$200`; `popularity = min(100, popularity + 25 + (gangMatesNear(...) > 0 ? 10 : 0))`; `promoteReady = now + 300 s`; flush; notify "Club rực rỡ hơn (+X popularity)". Cùng một token không tự cộng bonus (kiểm tra `mate.token !== player.token`).
4. **Nâng cấp (`action: 'upgrade'`)**: chỉ chủ, trong radius, `tier < 3`, tiền ≥ `upgradeCosts[tier]`; trừ tiền, `tier++`, flush. `incomePerNight` và `upkeep` đều tăng; người chơi tự cân nhắc lời ròng.
5. **Tích đêm (`tick`)**: với mỗi club có chủ, `elapsed = floor((now - lastAccrual) / 900_000)`; nếu `elapsed > 0`: `nights = min(3, nights + elapsed)`, `lastAccrual += elapsed × 900_000` (không đổi phần dư), `popularity = max(0, popularity - 8 × elapsed)`. Ngoài ra decay liên tục `popularity = max(0, popularity - 0.33 × dt/60)` mỗi tick. Chỉ đẩy `business_state` khi `dirty` (đổi popularity > 0.5, nights hoặc pending) — tránh spam 20 Hz.
6. **Công thức (`payoutFor`)**:
   ```ts
   const gross = Math.round((NIGHTCLUB.baseIncome + tier * NIGHTCLUB.incomePerTier) * popularity / 100);
   const upkeep = NIGHTCLUB.upkeepBase + tier * NIGHTCLUB.upkeepPerTier;
   return Math.max(0, gross - upkeep);
   ```
   `pending` được cộng **theo từng đêm** tại thời điểm đêm đó chốt (dùng popularity hiện tại), không tính lại toàn bộ khi thu — tránh thao túng bằng cách party rồi thu nhiều đêm cùng lúc.
7. **Thu tiền (`action: 'collect'`)**: chỉ chủ, trong radius, `!dead`, `pending > 0`, `collectReady <= now`; `awardMoney(pending)`, `awardRp('nightclubPayout', 45 × min(nights, 3))`, `bump('nightclubNights', nights)`, đặt `pending = 0`, `nights = 0`, `collectReady = now + 10 s`, flush, đẩy `business_payout` + toast `+$.${amount} (+${rp} RP)`.
8. **Offer & UI**: `offer` trả `{site, action:'buy', price}` khi chưa có club; `{site, action:'open'}` khi có club nhưng `pending === 0`; `{site, action:'collect', pending}` khi có tiền chờ; `reason: 'taken'` nếu site thuộc người khác. Client dùng `businessOffer` làm prompt ưu tiên trong `HudState.interactPrompt`; hộp thoại `V` hiện mọi thông tin kể cả khi không đứng gần (chỉ đọc, nút hành động bị disable kèm lý do).
9. **Thứ tự tương tác**: trong `updateActions` (`src/game/game.ts:838`), sau heist và trước nhánh fallback: nếu `self.businessOffer` tồn tại và đang đi bộ → `sendBusiness(action, site)` (với `buy` mở dialog xác nhận; `collect` gửi thẳng). Các POI cũ (taxi/casino/ammu/customs/safehouse) giữ nguyên thứ tự vì site club là tọa độ riêng, không chồng POI.
10. **Tương tác hệ thống khác**: club không xóa sao, không hồi HP, không lưu xe, không cho respawn; từ chối khi `dead`, trong heist, đang lái xe. Gang chỉ cho bonus party, không chia tiền — tránh tranh cãi ownership.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, site resolver & protocol**: `shared/config.ts`, `shared/businessSites.ts`, `shared/protocol.ts` (+ validator).
- [ ] **P2 — Persistence & server manager**: `server/persistence.ts` (bảng + CRUD atomic), `server/nightlife.ts`, `server/progression.ts`, `server/room.ts`, `server/gameServer.ts`.
- [ ] **P3 — Client UI, map & audio**: `src/net/client.ts`, `src/main.ts`, `src/game/input.ts`, `src/game/game.ts`, `src/ui/nightclub.ts`, `src/ui/hud.ts`, `src/styles.css`, `src/render/minimap.ts`, `src/ui/map.ts`, `src/render/effects.ts`, `src/game/audio.ts`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `node scripts/smoke.mjs`.

## Test
- `tests/businessSites.test.ts` (mới): 4 site đều resolve ra `isLand === true`, không nằm trong collider (`isPositionFree`), `y === heightAt`, kết quả giống nhau giữa hai lần gọi và giữa `generateCity(seed)` với `getCity(seed)`; **`city.version` và tập POI giữ nguyên** so với fixture hiện tại (không sửa generator).
- `tests/nightlife.test.ts` (mới, clock giả): popularity 50 + tier 0 → đêm đầu `$90` (gross 150 − upkeep 60); tier 3 + popularity 100 → `$840` (gross 1560 − upkeep 180); upkeep không đưa `pending` về âm; decay `0.33/phút` và `−8/đêm` clamp ở 0; party cộng đúng `+25`, `+35` khi có gang mate, từ chối trong cooldown 300 s; upgrade đúng `$1.200/$2.600/$4.500` và chặn tier 4; `pending` cap 3 đêm dù offline 10 giờ; `collect` cộng tiền/RP đúng, reset pending/nights, chặn spam trong 10 s; từ chối `taken`, `not-owner`, `not-near`, `dead`, `not-enough`.
- `tests/protocol.test.ts`: `parseClientMessage` chấp nhận `business` hợp lệ, từ chối `site` âm/ngoài range, `action` lạ, field thiếu; `isValidBusinessState` chấp nhận biên `popularity 0/100`, `nights 0/3`, từ chối NaN/số âm/tier 4; snapshot thiếu `businessOffer` vẫn parse.
- `tests/persistence.test.ts`: two clients cùng `claimBusiness(0)` → chỉ một thành công, người thua không mất tiền; `saveBusiness`/`listBusinesses` giữ tier/popularity/pending qua `close()` + mở lại; `business_version` cũ chỉ clear bảng `businesses`, bảng `safehouses` vẫn giữ nguyên.
- `tests/server.test.ts`: 2 client thật qua `createGameServer({port:0,...})`; A mua site 0, B nhận `notice` "đã có chủ" và tiền giữ nguyên; A gửi `promote`, `upgrade`, đẩy clock 15 phút bằng API room, nhận `business_state` với `pending > 0`; gửi `collect` → money tăng đúng, RP tăng, nhận event `business_payout`; spamcollect lần 2 không cộng tiền thêm; confirm không có POI/version change.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Giá mua club | `$2.500` (Tây) / `$3.200` (Cảng) / `$3.800` (Mỏ) / `$4.500` (Trung tâm); tối đa 1 club/người, 1 chủ/site |
| Doanh thu/đêm | tier 0 `pop 50` = `$90`; tier 0 `pop 100` = `$240`; tier 3 `pop 100` = `$840` |
| Phí vận hành/đêm | `$60` (tier 0) → `$180` (tier 3), chỉ khấu trừ vào doanh thu |
| Chi phí nâng cấp | `$1.200` / `$2.600` / `$4.500` (tối đa tier 3) |
| Party | `$200`, `+25` popularity (`+35` có đồng đội), cooldown 300 s → chi phí duy trì ~`$400/giờ` nếu chơi liên tục |
| Chu kỳ & cap | 15 phút/đêm, tối đa 3 đêm (~45 phút) tích lũy; thu có cooldown 10 s |
| RP | `45 × số đêm` (tối đa 135) mỗi lần thu, thấp hơn cướp tiệm 120 RP nhưng không cần bắn nhau |

So sánh: cướp tiệm `$200–$300`/90 s (~`$8.000/giờ` nếu farm), giao hàng `$250`/60 s, heist `$3.000–$4.800`/phi vụ. Club tier 3 chơi đều ~`$840/15 phút` = `$3.360/giờ` trừ `$400` party. Club **thấp hơn phi vụ tức thì** nhưng **không cần chống cảnh sát, không cooldown rủi ro**, và trả công cho người chơi quay lại sau mỗi phi vụ — đúng chất GTA Online: business là nền, heist/mission là đỉnh.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa POI làm đổi `city.version`, xóa nhà an toàn | **Không sinh POI**; 4 site là overlay config + spiral resolver; test khóa `city.version` và tập POI. |
| Site rơi vào building/void | `isLand` + `isPositionFree` + spiral; fallback bỏ site, log cảnh báo, không sinh geometry mới. |
| Hai người mua cùng một site | `INSERT ... ON CONFLICT DO NOTHING` trong 1 transaction, kiểm tra `owner_token` sau insert; tiền chỉ trừ sau khi claim thành công. |
| Nhiều club cùng một người | `listBusinesses()` lọc theo token; mọi `handle` kiểm tra owner của **site đó** và giới hạn 1 club/profile. |
| Farm offline/ping server | `lastAccrual` là timestamp server; elapsed tính theo `now` server, cap 3 đêm, popularity rớt `−8/đêm` nên offline gần như không thu được gì. |
| Spam `E`/`V` để cộng tiền nhiều lần | `collectReady` 10 s, `pending = 0` ngay trong handler đồng bộ, cooldown lưu DB. |
| Thao túng popularity bằng party rồi thu nhiều đêm | Tính tiền **từng đêm lúc chốt**, không tính lại khi thu; party có cooldown 300 s. |
| Upkeep làm ví người chơi bị âm | `payoutFor` clamp `max(0, gross − upkeep)`; phí chỉ khấu trừ vào doanh thu club, không trừ `$money`. |
| Party bonus từ đồng đội giả (alt account) | Cần cùng gang **và** trong `8 m`, loại trừ chính mình; bonus tối đa `+10`, không nhân lên theo số người. |
| Client cũ / reconnect không hiểu message mới | `business_state` rơi qua `default` của `src/net/client.ts`; `businessOffer?`, event mới optional; state gửi lại ngay khi join. |
| Đang chết / trong heist / trong xe vẫn thu tiền | `handle` kiểm tra `dead`, `heists.isParticipant`, `vehicleId === null` trên server, không tin client. |
| DB cũ thiếu bảng | `CREATE TABLE IF NOT EXISTS` + `meta.business_version` riêng; không `ALTER TABLE players`, không đụng `safehouse_version`. |
| Marker client lệch server do cache city khác version | `resolveBusinessSites` cache theo `city.version`, client đã có bước so sánh `worldVersion/terrainVersion` (`src/game/game.ts:346`); test deterministic khóa kết quả. |

## Definition of Done
- [ ] Có đúng 4 club trên bản đồ, mỗi club 1 chủ, 1 người tối đa 1 club; mua trừ tiền đúng và site bị chiếm thì từ chối không mất tiền.
- [ ] Popularity giảm theo thời gian; party tăng đúng `+25/+35` và có cooldown 5 phút; nâng cấp đúng 3 tier với giá tương ứng.
- [ ] Sau 15 phút có đêm doanh thu, tối đa 3 đêm; thu tiền cộng `$` + RP đúng, phát `business_payout`, spam bị chặn.
- [ ] Reconnect giữ nguyên club/tier/popularity/pending; `business_version` không làm mất nhà an toàn đã mua.
- [ ] `city.version` và tập POI **không đổi**; không thêm POI kind hay file map binary.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
