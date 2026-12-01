# GTA-VN v18 — Trộm xe & Tiệm tháo xe (Hotwire & Chop Shop)

## Mục tiêu
Thành phố đã có cướp xe đang chạy (`enterVehicle` carjack NPC traffic ở `server/room.ts:1692`, +1 sao khi có nhân chứng), nhà an toàn có garage (`server/room.ts:900`), Pay 'n' Spray sửa xe/xóa sao (`server/room.ts:2102`), nhưng **chiếc xe sau khi trộm vô giá trị**: không có trạng thái "xe nóng", không ai trả tiền cho nó, và có thể cất thẳng vào garage như xe hợp pháp. Đây là một lỗ hổng lớn của vòng lặp GTA: ăn trộm → tránh cảnh sát → rửa/xe hoặc bán ở tiệm tháo xe.

Plan này thêm **một hệ thống duy nhất: chợ xe trộm / tiệm tháo xe**, gắn vào các POI `fence` ("Điểm Rửa Tiền") hiện có:
- **Xe nóng (hot vehicle)**: mọi xe do người chơi chiếm quyền điều khiển mà không phải xe của mình đều mang `hotUntil`; xe của người chơi khác còn có `ownerToken` để nhận diện và bảo vệ. Xe tự hết nóng sau 3 phút, hoặc rửa sạch ngay tại Pay 'n' Spray (đổi biển số/sơn — đã có sẵn cơ chế).
- **Bán xe tại `fence`**: ngồi ghế lái, đỗ yên trong bán kính `fence`, nhấn `E` → server định giá theo loại xe + độ bền + trạng thái nóng, trả tiền + RP, hủy xe và đẩy nó vào vòng đời wreck/respawn có sẵn. Xe nóng bán rẻ hơn xe đã rửa; bán xe nóng có rủi ro +2 sao nếu có cảnh sát/nhân chứng nhìn thấy.
- **Chống griefing & farm**: từ chối bán xe có `ownerToken` của người khác, có cooldown cá nhân + cooldown mỗi điểm, trần payout, từ chối xe cảnh sát/trực thăng/xe bọc tháp, từ chối đang trong heist. Garage cũng từ chối cất xe nóng/xe của người khác.
- **Không thêm POI, NPC, vũ khí hay loại xe mới**: tái dùng `fence`, `spray`, `safehouse`, `police`, `progression`, `combat`, HUD và audio hiện có.

## Phạm vi
- **Trong phạm vi**: 2 field mới trên `ServerVehicle`, 2 field mới trên `ServerPlayer`, `CHOP_SHOP` config, một `ChopShopManager` server-authoritative, 1 event + 1 optional field trong snapshot, prompt HUD/âm thanh, unit + integration test.
- **Ngoài phạm vi**: không đổi AI cảnh sát, không đổi hệ thống sao (chỉ gọi `addWanted` hiện có), không thêm lệnh chat hay ClientMessage mới (`E` là đủ), không thêm màn hình/menu riêng, không thêm achievements hay level unlock, không đổi luật bounty/casino/heist, không tạo loại xe hoặc POI mới (đặc biệt **không** sửa `generatePois`: mỗi thay đổi ở đó đổi `city.version` và xóa sạch nhà an toàn đã mua — `server/room.ts:493`).
- **Không trùng plan hiện có**: `economy-shops-missions` định nghĩa cửa hàng/phi vụ và Pay 'n' Spray (ở đây chỉ gọi lại để rửa xe); `wanted-police` định nghĩa sao và đuổi bắt (ở đây chỉ là nguồn phát sao); `gangs-safehouse` định nghĩa mua nhà/garage (ở đây chỉ thêm điều kiện "xe nóng không được cất"); `living-city-vehicle-damage` định nghĩa hư hại/xe nổ (ở đây chỉ tái dùng vòng đời wreck→respawn); `busted-jail` đang mở là kết cục bị bắt. Chop shop là **nguồn thu nhập và tiêu thụ xe** mới, đứng sau tất cả các luồng đó.

## Trải nghiệm người chơi (luồng 1 lần bán xe)
1. **Chiếm xe**: người chơi đến một parked car, nhấn `F` vào ghế lái. Xe được đánh dấu nóng 180 s (`hotUntil`); nếu là xe của người chơi khác thì hiện thông báo "[Chợ đen] Xe của <chủ> đang bị trộm" cho chủ (nếu online) và +1 sao như carjack hiện tại khi có nhân chứng/cảnh sát thấy.
2. **Rửa hoặc bán nóng**: người chơi có hai lựa chọn: chạy tới Pay 'n' Spray (trả $100, xóa sao và `hotUntil = 0` — giá trị đầy đủ khi bán), hoặc chạy thẳng tới POI `fence` gần nhất và bán xe nóng với giá ~55%.
3. **Bán xe**: dừng xe (|speed| ≤ 2.5 m/s trong 0.6 s) trong bán kính `fence` + 0.5 m, HUD hiện `[E] Tháo xe · $240 · xe nóng`. Nhấn `E`: server trừ xe khỏi thế giới (xe vỡ/wreck 15 s rồi tái sinh ở chỗ đậu gốc như cơ chế hiện có), cộng tiền + 60 RP, phát event `vehicle_chopped`, broadcast `[Chợ đen] <tên> vừa "xử lý" một chiếc <loại xe> tại <tên POI>!`. Xe nóng và có cảnh sát/nhân chứng trong 30 m → +2 sao.
4. **Không bán được**: xe đang chạy, xe đồng đội/người chơi khác (`ownerToken`), xe cảnh sát/trực thăng/xe bọc thép, đang trong heist, đang cooldown, hoặc điểm vừa có người bán → `notice` giải thích cụ thể; không trừ tiền, không mất xe.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const CHOP_SHOP = {
    poiKind: 'fence' as const,
    interactExtraRadius: 0.5,
    stopSpeed: 2.5,
    stopSec: 0.6,
    cooldownSec: 90,
    perPoiCooldownSec: 120,
    heatSec: 180,
    witnessRadius: 30,
    hotStars: 2,
    hotMultiplier: 0.55,
    conditionFloor: 0.4,
    maxPayout: 420,
    payouts: { sedan: 180, sport: 320, truck: 240, police: 0, heli: 0, police_heli: 0 },
  } as const;
  ```
  Thêm `chopSale: 60` vào `RP_REWARDS`. **Không bump `PROTOCOL_VERSION`**: đang có plan `busted-jail` dự kiến chiếm bước 11→12; các field/event mới đều optional và client cũ bỏ qua an toàn.
- **Trạng thái xe (`server/room.ts`)**: thêm `hotUntil: number` (mặc định `0`, `> now` là nóng) và `ownerToken?: string` vào `ServerVehicle`. `ownerToken` được gán khi xe garage được hồi sinh (`restoreGarageVehicle`, `server/room.ts:927`) và khi một chiếc xe được lưu vào garage (`tryRestAtSafehouse` → `saveSafehouseVehicle`, `server/room.ts:900`); xe đậu sẵn và xe traffic không có chủ. Thêm `chopCooldownUntil: number`, `chopStopTime: number` vào `ServerPlayer` (mặc định `0`).
- **Manager server-authoritative (`server/chopShop.ts` mới)**:
  ```ts
  export type ChopError = 'not-driver' | 'not-near' | 'moving' | 'cooldown' | 'blocked' | 'owned' | 'busy';

  export interface ChopRoomBridge {
    city: CityLayout;
    now(): number;
    vehicles: Map<number, ServerVehicle>;
    players: Map<number, ServerPlayer>;
    findPoi(x: number, z: number, kind: PoiKind, extra: number): PoiPoint | null;
    awardMoney(player: ServerPlayer, amount: number): void;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    addWanted(player: ServerPlayer, stars: number, increment: boolean): void;
    anyWitness(x: number, z: number, radius: number, room: GameRoom): boolean;
  }

  export class ChopShopManager {
    offer(player: ServerPlayer, now: number, room: ChopRoomBridge): ChopOffer | null;
    sell(player: ServerPlayer, now: number, room: ChopRoomBridge): { ok: true; payout: number; poi: PoiPoint } | { ok: false; error: ChopError };
    markHot(vehicle: ServerVehicle, ownerToken: string | undefined, now: number): void;
    clean(vehicle: ServerVehicle): void;
    tick(now: number, room: ChopRoomBridge): void;
  }
  ```
  `offer` trả `null` khi không phải lái xe hoặc không đứng trong `fence` (để không tốn băng thông); `sell` là nơi duy nhất tính tiền và trạng thái. Manager không đọc input hay render; mọi quyết định nằm ở server.
- **Witness & hình phạt**: `anyWitness` gom `civilians.anyNear(x, z, CHOP_SHOP.witnessRadius)` và `police.anyCopSees(player, room)` — đúng nguồn đã dùng cho carjack (`server/room.ts:1704`). `hotStars` chỉ cộng khi bán xe nóng có nhân chứng; bán xe đã rửa không cộng sao.
- **RP (`server/progression.ts`)**: thêm `'chopSale'` vào `RpReason` (`:24`) và `BASE_REWARDS` (`:71`); gọi `progression.bump(player, 'carsChopped', 1, this)` để theo dõi counter mà không thêm achievement.
- **Không có ClientMessage mới**: bán xe dùng `InteractMessage` (`E`) hiện có. `handleInteract` vẫn xử lý `spray` trước, rồi thử `chopShop.sell` khi có POI `fence` — không đụng `InputMessage` hay `VehicleMessage`.

## Protocol
- Thêm vào `SelfSnapshot` (optional, client đọc `?? null` để tương thích server cũ):
  ```ts
  interface ChopOffer {
    poi: number;
    /** Số tiền server sẽ trả nếu nhấn E ngay lúc này. */
    payout: number;
    hot: boolean;
    /** Giây còn lại tới lượt bán tiếp theo (0 = sẵn sàng). */
    cooldown: number;
    /** Lý do không bán được, nếu có. */
    reason?: 'cooldown' | 'owned' | 'blocked' | 'moving' | 'busy';
  }
  chopOffer?: ChopOffer | null;
  ```
  Chỉ gửi cho người đang lái xe đứng trong `fence`, nên không tăng payload của 63 người còn lại.
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'vehicle_chopped'; id: number; v: number; poi: number; payout: number; hot: boolean }
  ```
  Dùng cho toast/âm thanh/killfeed kiểu sự kiện (không phải kill); `v` là id xe đã bị hủy.
- Thêm `isValidChopOffer` dùng chung `isNum`/`isInt`; validator kiểm tra `payout >= 0`, `cooldown >= 0`, `reason` thuộc enum, `poi >= 1`. Cập nhật test `tests/protocol.test.ts` theo pattern `isValidTaxiStateMessage`.
- **Không đổi** `ClientMessage`, `ServerMessage` union, `VehicleRow`, `PlayerRow`, `WelcomeMessage` hay `PROTOCOL_VERSION`. Event mới nằm trong `GameEvent[]` có sẵn; client cũ rơi qua nhánh `default` của `applyEvents`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `CHOP_SHOP`; thêm `RP_REWARDS.chopSale = 60`. |
| `shared/protocol.ts` | `ChopOffer`, `SelfSnapshot.chopOffer?`, event `vehicle_chopped`, `isValidChopOffer`. |
| `server/chopShop.ts` (mới) | `ChopShopManager`: `offer`, `sell`, `markHot`, `clean`, `tick`; định giá, cooldown, witness, chống griefing. |
| `server/progression.ts` | `'chopSale'` trong `RpReason` và `BASE_REWARDS`. |
| `server/room.ts` | 2 field trên `ServerVehicle` + 2 field trên `ServerPlayer`; khởi tạo manager; gán/hủy `ownerToken` trong `restoreGarageVehicle`/`tryRestAtSafehouse`; mark hot trong `enterVehicle`; rửa hot trong `tryPayNSpray`; guard hot/owner trong `saveSafehouseVehicle`; nhánh bán trong `handleInteract` khi đang trong xe; hook `tick`; đưa `chopOffer` vào `snapshotFor`. |
| `server/gameServer.ts` | Không đổi (case `interact` và snapshot/event đã có sẵn); chỉ kiểm tra integration event `vehicle_chopped` được gửi như các event khác. |
| `src/game/game.ts` | Đọc `self.chopOffer` để hiện prompt `[E] Tháo xe · $X`; xử lý event `vehicle_chopped` (toast + audio); E trong xe đã sẵn sàng gửi `sendInteract`. |
| `src/ui/hud.ts`, `src/styles.css` | Prompt bán xe trong `interactPrompt` (ưu tiên hơn prompt `fence` mặc định), màu đỏ cam cho xe nóng, dòng toast "Đã bán xe". |
| `src/render/minimap.ts`, `src/ui/map.ts` | Giữ nguyên icon `fence` có sẵn (`minimap.ts:147`, `map.ts:20`), đổi nhãn chú thích thành "Tiệm tháo xe / Rửa tiền"; nhấp nháy nhẹ khi có `chopOffer`. |
| `src/game/audio.ts` | 1 cue `chopped()` (tiếng máy ép + tiếng tiền) và 1 cue ngắn `hotVehicle()` khi trộm xe có nhân chứng. |
| `tests/chopShop.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test manager, validator, integration 2 client, đảm bảo không đổi `city.version`. |

## Cơ chế gameplay chi tiết
1. **Đánh dấu xe nóng (`enterVehicle`, `server/room.ts:1651`)**:
   - Sau khi xác định `best`/`bestSeat` hợp lệ và trước khi gán ghế: nếu `bestSeat === 0` và `!best.ownerToken || best.ownerToken !== player.token` → `chopShop.markHot(best, best.ownerToken, now)`; nếu `best.ownerToken && best.ownerToken !== player.token` và có witness → `addWanted(player, 1, false)` (giữ nguyên luồng carjack traffic hiện tại thay vì cộng đôi).
   - Nếu `best.ownerToken === player.token` → không nóng; nếu `hotUntil <= now` thì coi như đã nguội (không kéo dài). `markHot` chỉ ghi `hotUntil = now + CHOP_SHOP.heatSec` khi đang không nóng.
2. **Rửa xe (`tryPayNSpray`, `server/room.ts:2102`)**: trong lần thanh toán thành công, gọi `chopShop.clean(vehicle)` → `hotUntil = 0`. Giữ `ownerToken` (rửa xe không xóa quyền sở hữu); notify hiện thêm "đổi biển số/xóa xe nóng".
3. **Garage (`saveSafehouseVehicle`, `server/room.ts:900`)**: trước khi ghi DB, từ chối nếu `vehicle.hotUntil > now` ("Hãy rửa xe tại Pay 'n' Spray trước") hoặc `vehicle.ownerToken` thuộc về người khác. Khi ghi thành công, gắn `vehicle.ownerToken = house.ownerToken` để xe này về sau được nhận diện là tài sản của chủ nhà. `restoreGarageVehicle` (`server/room.ts:927`) cũng gắn `ownerToken` như nhau.
4. **Offer & bán (`ChopShopManager`)**:
   - `offer` cần `player.seat === 0`, `vehicleId !== null`, xe không wrecked, POI `fence` trong `poi.radius + 0.5`, không `heists.isParticipant`. `payout = calcPayout(vehicle, hot, now)`, làm tròn về số nguyên.
   - `sell` kiểm tra lại **mọi** điều kiện trên server (không tin client): không có owner lạ; `type` phải có `payout > 0`; tốc độ ≤ `stopSpeed` trong ít nhất `stopSec` (dùng `chopStopTime`, reset ngay khi vượt ngưỡng); `player.chopCooldownUntil <= now`; `lastSaleAt[poi.id] + 120 <= now`.
   - Thành công: `awardMoney`, `progression.award(player, 'chopSale')`, `bump('carsChopped')`, flush progression; nếu `hot && anyWitness(...)` → `addWanted(player, CHOP_SHOP.hotStars, false)`; đẩy `{ k: 'vehicle_chopped' }`; xóa xe khỏi ghế người lái (dùng `forceExitVehicle`/`clearSeat` trước khi hủy), đặt `wrecked = true`, `wreckedAt = now`, `hp = 0`, `explodeAt = 0` để `tickVehicles` (`server/room.ts:2260`) tự dọn sau 15 s và tái sinh xe mới tại `spawnSpot` như hiện tại; đặt 2 cooldown. Trước khi hủy, dùng `vehicleOccupants` (`server/room.ts:1184`) để gọi `forceExitVehicle` cho **mọi** người trong xe, không chỉ người lái.
   - `tick(now, room)`: dọn `lastSaleAt` cũ (map ≤ 6 entry) và đặt lại `hotUntil = 0` cho xe đã hết hạn — tránh field "nóng" tồn tại vĩnh viễn trên xe không ai lái.
5. **Phản hồi client**: `self.chopOffer` → `HudState.interactPrompt` (ưu tiên), hiện `$payout` và chữ "xe nóng"; event `vehicle_chopped` → toast "Đã tháo xe · +$X (+60 RP)", `audio.chopped()`, không cộng killfeed; trộm xe có witness → `audio.hotVehicle()` + notify. Client **không** tự tính tiền/sao/thời hạn.
6. **Tương tác heist**: POI `fence` cũng là điểm giao tiền của bank heist. `handleInteract` giữ nguyên thứ tự: heist (`server/room.ts:1869`) → bounty → taxi → **in-vehicle spray/chop**; người đang trong heist bị `offer`/`sell` từ chối bằng `'blocked'`, nên không cướp được luồng giao tiền.

## Thứ tự thực hiện
- [ ] **P1 — Shared config & protocol**:
  - `shared/config.ts`: `CHOP_SHOP`, `RP_REWARDS.chopSale`.
  - `shared/protocol.ts`: `ChopOffer`, `SelfSnapshot.chopOffer?`, event `vehicle_chopped`, `isValidChopOffer`.
- [ ] **P2 — Server manager & room integration**:
  - Tạo `server/chopShop.ts`: `offer`, `sell`, `markHot`, `clean`, `tick`, `calcPayout`, witness check.
  - `server/progression.ts`: reason `chopSale`.
  - `server/room.ts`: field mới, owner/hot lifecycle, guard garage, nhánh bán trong `handleInteract`, hook `tick`, `snapshotFor`.
- [ ] **P3 — Client HUD, map & audio**:
  - `src/game/game.ts`: prompt từ `self.chopOffer`, event `vehicle_chopped`.
  - `src/ui/hud.ts` + `src/styles.css`: prompt/toast xe nóng.
  - `src/render/minimap.ts`, `src/ui/map.ts`, `src/game/audio.ts`: nhãn POI, cue âm thanh.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/chopShop.test.ts` (mới, clock giả + room stub): bán xe nóng sedan được `round(180 × 0.55)` và xe đã rửa được đúng `$180`; xe hư 50% trả đúng `180 × 0.5`; sport cap ở `$420`; trả `blocked` cho police/heli/police_heli, `owned` cho xe có `ownerToken` khác, `moving` khi speed > 2.5, `cooldown` khi bán lần 2 trong 90 s, `busy` khi POI vừa bán trong 120 s; bán xe nóng có witness → +2 sao, không witness hoặc xe sạch → 0 sao; `markHot` không kéo dài thời gian xe đang nóng; `tick` dọn `hotUntil` hết hạn; hủy xe đặt `wrecked` và `tickVehicles` tái sinh đúng `spawnSpot`.
- `tests/protocol.test.ts`: `isValidChopOffer` chấp nhận `payout = 0`, `cooldown = 0`, từ chối số âm/NaN/`reason` lạ/field thiếu; `parseClientMessage` vẫn chấp nhận `interact` mà không có message mới.
- `tests/server.test.ts`: 2 client (thủ + chủ xe), gán `ownerToken` cho xe, cho thủ vào ghế lái, đặt xe tại POI `fence` bằng API room hiện có, kiểm tra `self.chopOffer` xuất hiện; gửi `interact` → money tăng đúng, RP tăng 60, nhận `vehicle_chopped`, xe chuyển `wrecked`; spam `E` lần 2 → không trả tiền thêm; xe của chủ → `notice` từ chối và money giữ nguyên.
- `tests/city.test.ts`: `generateCity` vẫn trả `fence` POI ở 4 hub và `city.version` không đổi so với fixture hiện tại (không sửa generator).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Giá bán xe nóng | `$99` sedan / `$176` sport / `$132` truck (55% giá sạch) |
| Giá bán xe đã rửa | `$180` / `$320` / `$240`, trần `$420` |
| Chi phí rửa xe | `$100` tại Pay 'n' Spray (đã có), đồng thời xóa sao |
| RP mỗi lần bán | `60` (thấp hơn cướp tiệm `120`, giao hàng `140`) |
| Cooldown | `90 s`/người + `120 s`/điểm; tối đa 6 điểm `fence` |
| Xe nóng | `180 s`, +2 sao khi bán có nhân chứng; carjack vẫn +1 sao như cũ |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, bank heist `$3000–$4800`/phi vụ 4 người ($750–1200/người). Chop shop kiếm `$99–$320`/lần nhưng phải tìm xe, lái tới điểm rửa hoặc chịu giá rẻ, và có rủi ro truy nã — thấp hơn rõ rệt phi vụ có tổ chức nhưng cao hơn phí rửa xe, nên vòng lặp có ý nghĩa mà không in tiền vô tội vạ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa POI làm đổi `city.version`, xóa nhà an toàn của mọi người | **Không sinh POI mới**; tái dùng 6 `fence` có sẵn, giữ nguyên `generatePois`/signature. Có test khóa `city.version`. |
| Griefing: bán xe của người khác/gang mate | `ownerToken` được gắn lúc lưu/hồi sinh garage; `sell` từ chối mọi owner lạ kể cả đã rửa; chủ nhận notify khi xe bị trộm. |
| Farm tiền bằng xe đậu sẵn vô chủ | Cooldown 90 s/người + 120 s/điểm, trần $420, RP thấp, xe phải đỗ yên 0.6 s trong vòng POI; cùng thứ tự kiểm tra như Pay 'n' Spray. |
| Bán xe đang có người đi cùng (hành khách) | `sell` yêu cầu `player.seat === 0` và gọi `clearSeat`/`forceExitVehicle` cho **mọi** occupant trước khi hủy xe; passenger bị đẩy ra ngoài an toàn như `exitVehicle`. |
| Nhầm luồng giao tiền heist tại `fence` | Heist được xử lý trước; `offer`/`sell` trả `'blocked'` khi `heists.isParticipant`; UI chỉ hiện prompt chop khi `self.chopOffer` tồn tại. |
| Xe nóng tồn tại mãi sau khi server reboot/dump | `hotUntil` là timestamp tuyệt đối, `tick` dọn khi hết hạn; không lưu vào SQLite (xe đậu được sinh lại từ `spawnSpot`). |
| Reconnect/trong lúc bán | Toàn bộ trạng thái bán nằm trong một handler đồng bộ; tiền cộng qua `awardMoney` (có `profiles.save`) trước event; reconnect không nhận lại xe đã hủy. |
| Client cũ không hiểu field/event mới | `chopOffer?` optional, event nằm trong mảng `ev` (switch có `default`), không bump protocol để tránh xung đột với plan jail đang mở. |
| Tài xế lợi dụng lỗi làm xe biến mất vĩnh viễn | Dùng vòng đời `wrecked` + `spawnSpot` hiện có của `tickVehicles`; nếu chỗ đậu bị chiếm, xe tái sinh khi trống như xe nổ hiện nay. |
| Bán trực thăng/cảnh sát/xe bọc thép lấy tiền | Bảng `payouts` cho 0 ở các loại đó, `sell` trả `'blocked'` trước khi tính tiền. |

## Definition of Done
- [ ] Vào xe không phải của mình → xe mang `hotUntil`; xe của mình thì không; xe của người khác có chủ → notify chủ và +1 sao khi có nhân chứng (không cộng đôi).
- [ ] Pay 'n' Spray xóa `hotUntil`; garage từ chối xe nóng/xe của người khác và gắn `ownerToken` khi lưu thành công.
- [ ] Đỗ xe tại `fence`, HUD hiện đúng giá do server tính; nhấn `E` → tiền/RP cộng đúng, event `vehicle_chopped`, xe vào wreck/respawn; cooldown chặn bán lần 2.
- [ ] Xe nóng có nhân chứng bị +2 sao; xe sạch/không nhân chứng không bị cộng; heist không bị chặn hoặc chiếm luồng.
- [ ] Không thêm POI, không đổi `city.version`, không mất nhà an toàn đã mua.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
