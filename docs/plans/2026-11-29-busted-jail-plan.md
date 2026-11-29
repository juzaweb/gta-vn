# GTA-VN v17 — Bị bắt & Tù giam (Busted & Jail)

## Mục tiêu
Hiện tại truy nã 1–5 sao chỉ có **một** kết cục: cảnh sát bắn chết người chơi → hồi sinh sau 4 s, mất $50 viện phí, về 0 sao (`server/room.ts:1594`). Đây là điểm thiếu lớn nhất so với GTA: ở sao cao, cảnh sát **bắt giữ (BUSTED)** thay vì giết — tịch thu vũ khí, phạt tiền, đưa vào phòng giam, bắt đợi hoặc đóng tiền bảo lãnh.

Plan này thêm kết cục thứ hai cho hệ thống truy nã:
- **Bị bắt thay vì chết**: khi cảnh sát đi bộ áp sát (≤ 9 m) và hạ gục người chơi đang có **từ 3 sao trở lên**, server chuyển sang trạng thái `busted` thay vì `kill`: không có killfeed "bị bắn chết", không thưởng cho người giết, không cộng sao, không nhận thưởng bounty.
- **Hình phạt có thật**: tịch thu vũ khí (loadout về mặc định như khi chết), phạt tiền theo số sao, teleport vào phòng giam tại POI đồn cảnh sát, đếm ngược 60/90/120 s. Người chơi khác vẫn thấy người đó đứng sau song (flag mới trong `PlayerRow`).
- **Bảo lãnh bằng `E`**: nhấn `E` trong phòng giam trả tiền bảo lãnh (cao hơn tiền phạt một chút) để ra ngay; không có nợ, không vượt quá số tiền đang có. Không trả thì ngồi đủ giờ rồi được thả tự động về cửa đồn, vẫn 0 sao.
- **Không né được bằng reconnect**: `jailedUntil` được lưu vào profile SQLite; vào lại trong thời hạn vẫn ở trong tù với phần thời gian còn lại.
- Tái dùng toàn bộ `police`, `combat`, `spawn`, `profiles`, `interact`, HUD/minimap/audio hiện có; không thêm NPC, vũ khí, xe hay manager kinh tế mới.

## Phạm vi
- **Trong phạm vi**: 1 POI `jail` (đồn cảnh sát có phòng giam + cửa thả), 1 flag `PLAYER_FLAG.jailed`, 1 field `SelfSnapshot.jail?`, 1 event `busted`, 1 cột SQLite `jailed_until`, overlay HUD đếm ngược + nút bảo lãnh qua phím `E` hiện có, icon minimap, 2 cue âm thanh, unit + integration test.
- **Ngoài phạm vi**: không viết lại AI cảnh sát hay cơ chế sao (`server/police.ts` giữ nguyên), không thêm lệnh chat/message/client mới (`E` là đủ), không thêm màn hình menu riêng, không đổi luật bounty/casino/heist/safehouse, không chuyển tù thành phạt vĩnh viễn hay mất profile, không thêm NPC tù nhân, không can thiệp plan asteroid world đang mở.
- Không trùng plan hiện có: `wanted-police` chỉ định nghĩa tăng/giảm sao + cái chết & viện phí $50; `bounty-hunting` là PvP do người chơi treo thưởng; `gangs-safehouse` là nghỉ nhà an toàn xóa 2 sao. Jail là **kết cục khi bị cảnh sát tóm**, chạy sau cùng và không thay thế ba luồng đó.

## Trải nghiệm người chơi (luồng 1 lần bị bắt)
1. **Áp sát**: người chơi có 4 sao, đang chạy bộ, 2 cảnh sát đi bộ đuổi tới trong vòng 9 m và bắn trúng cú cuối cùng. `damageFromCop` thấy điều kiện `busted` → gọi `JailManager.bust` thay vì `killPlayer`.
2. **BUSTED**: HUD chớp đỏ `[BUSTED]`, broadcast `[Cảnh sát] <tên> đã bị bắt giữ!`, `event_msg` + hiệu ứng còi/đóng cửa tù. Tiền phạt (ví dụ $350 ở 4 sao) bị trừ ngay, vũ khí bị tịch thu, xe đang lái (nếu có) được trả về chỗ đậu, `wanted` về 0 nên cảnh sát cũ tự rút đi.
3. **Trong phòng giam**: nhân vật xuất hiện trong ô giam tại đồn, không di chuyển/bắn/lái/mua đồ được; mọi người khác thấy flag "đang bị giam" và minimap hiện icon `J` tại đồn. Overlay hiện `Tù: 01:30 · Phạt $350 · [E] Bảo lãnh $500`. Chat vẫn dùng được (kể cả `/g`).
4. **Ra tù**: nhấn `E` → trừ $500 (nếu đủ tiền), hoặc đợi hết 90 s. Server teleport ra đúng cửa đồn, hồi đầy HP/armor, loadout mặc định, 0 sao, gửi `respawn` event để client khôi phục camera/audio, notify `Đã được thả · Tránh xa đồn cảnh sát một lát!`.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const JAIL = {
    minStars: 3,                                  // 1–2 sao vẫn là "chết" như hiện tại
    captureRadius: 9,                             // cảnh sát đi bộ phải áp sát
    poiRadius: 5,
    durationsSec: [0, 0, 0, 60, 90, 120] as readonly number[],
    fines: [0, 0, 0, 200, 350, 500] as readonly number[],
    bailCosts: [0, 0, 0, 300, 500, 750] as readonly number[],
    releaseRadius: 4,
  } as const;
  ```
  Thêm `jailed: 128` vào `PLAYER_FLAG` (bit mới, các bit cũ giữ nguyên). Bump `PROTOCOL_VERSION` `10 → 11`.
- **POI mới (`shared/city.ts`)**: mở rộng `PoiKind` thành `... | 'jail'`; thêm 1 spec "Đồn Cảnh Sát — Phòng Giam" trong `generatePois`, chọn candidate gần trung tâm bằng `pickNearestTo(candidates, size * 0.12, 24, used, [])`, kiểm tra `isPositionFree(..., 4)`. Mở rộng `PoiPoint` với `releasePos?: PoiPos` (chỉ jail dùng), tái dùng `safehouseSpots(...)` để lấy `spawnPos` (trong ô giam) và `releasePos` (ngay cửa). Vì POI nằm trong hash phiên bản city, client/server cùng sinh một bản đồ như hiện nay.
- **Trạng thái player (`server/room.ts`)**: thêm `jailedUntil: number`, `jailStars: number`, `jailFine: number`, `jailBail: number` vào `ServerPlayer` (mặc định `0`). `jailedUntil > now` là nguồn sự thật duy nhất cho "đang bị giam"; không lưu boolean riêng để tránh lệch đồng hồ.
- **Manager server-authoritative (`server/jail.ts` mới)**:
  ```ts
  export interface JailRoomBridge {
    city: CityLayout;
    now(): number;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    save(player: ServerPlayer): void;
    releaseVehicle(player: ServerPlayer): void;
    events: GameEvent[];
  }
  export class JailManager {
    bust(target: ServerPlayer, copId: number, stars: number, room: JailRoomBridge): boolean;
    bail(target: ServerPlayer, room: JailRoomBridge): boolean;
    tick(now: number, room: JailRoomBridge): void;
    snapshot(player: ServerPlayer, now: number): JailSnapshot | null;
  }
  ```
  `bust` trừ tiền/clamp về 0, `save` ngay, đặt 4 field, reset `hp`/`armor`/`wanted`/`evadeTimer`/`loadout`, `releaseVehicle`, đẩy `{ k: 'busted' }`; `bail` chỉ trả khi `money >= jailBail`; `tick` thả tất cả người hết hạn; `snapshot` trả `null` nếu không bị giam. Không phụ thuộc render hay input; không đọc dữ liệu từ client.
- **Lưu trữ (`server/persistence.ts`)**: thêm cột `jailed_until INTEGER NOT NULL DEFAULT 0` + `ALTER TABLE` migration cùng pattern `armor`/`chips`; `StoredProfile`/`ProfileRow` có `jailedUntil`, `load` clamp về `[0, now + 120]` (chống giá trị cũ/lạ), `save` ghi vào upsert. `addPlayer` đọc giá trị này: nếu còn hạn → sinh ở ô giam với phần thời gian còn lại; nếu đã hết → xóa và dùng spawn bình thường.
- **Không có message mới**: bảo lãnh dùng `InteractMessage` (`E`) hiện có, được `GameRoom.handleInteract` xử lý **trước** mọi POI khác khi `jailedUntil > now`. Client không gửi kết quả/phạt/bảo lãnh tự tính.

## Protocol
- Tăng `PROTOCOL_VERSION` `10 → 11` (field self, event và flag mới).
- Thêm vào `SelfSnapshot` (optional để rolling deploy, client đọc `?? null`):
  ```ts
  interface JailSnapshot {
    timeLeft: number;   // giây, làm tròn 2 chữ số
    fine: number;       // số tiền đã bị phạt
    bailCost: number;   // chi phí bảo lãnh, luôn > 0 ở 3–5 sao
  }
  jail?: JailSnapshot | null;
  ```
  Chỉ gửi cho chính người bị giam trong `snapshotFor`, nên không tốn băng thông với 63 người còn lại.
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'busted'; id: number; target: number; stars: number; fine: number }
  ```
  Dùng cho killfeed/toast/âm thanh; `id` là cop (`< 0` nếu xe/cảnh sát), `target` là player bị bắt.
- Thêm `isValidJailSnapshot` dùng chung `isNum`/`isInt`; validator kiểm tra `timeLeft >= 0`, `fine`/`bailCost` integer không âm. Cập nhật comment schema `PlayerRow` để ghi bit `jailed = 128`.
- **Không đổi** `InputMessage`, `ClientMessage`, `WelcomeMessage.profile` hay `interact` payload. Flag `jailed` nằm trong ô flags có sẵn của `PlayerRow`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `JAIL`; thêm `PLAYER_FLAG.jailed = 128`; bump `PROTOCOL_VERSION = 11`. |
| `shared/city.ts` | Thêm `'jail'` vào `PoiKind`, `releasePos?: PoiPos` vào `PoiPoint`, 1 POI đồn/phòng giam trong `generatePois`. |
| `shared/protocol.ts` | `JailSnapshot`, `SelfSnapshot.jail?`, event `busted`, `isValidJailSnapshot`, comment flag. |
| `server/persistence.ts` | Cột + migration `jailed_until`; `StoredProfile`/`ProfileRow` load/save/clamp. |
| `server/jail.ts` (mới) | `JailManager`: `bust`, `bail`, `tick`, `snapshot`; phạt, tịch thu, thả tù. |
| `server/room.ts` | 4 field mới trên `ServerPlayer`; khởi tạo manager; nhánh `busted` trong `damageFromCop`; chặn input/shoot/shop/vehicle khi bị giam; ưu tiên `E` bảo lãnh; hook `tick`/`addPlayer`/`profileOf`/`savePlayer`/`removePlayer`; đưa `jail` vào `snapshotFor`; gọi abort mission/heist như `killPlayer`. |
| `server/gameServer.ts` | Không đổi (case `interact` đã có); chỉ đảm bảo snapshot/event `busted` được gửi như các event khác. |
| `src/game/game.ts` | Đọc `self.jail`, overlay/toggle, bảo lãnh qua `sendInteract`, chặn action khi bị giam, toast `BUSTED` và dọn event `busted` vào killfeed; khôi phục camera khi nhận `respawn`. |
| `src/ui/hud.ts`, `src/styles.css` | Overlay tù: đồng hồ `mm:ss`, tiền phạt, `[E] Bảo lãnh $X`, banner đỏ chớp, dòng killfeed "bị bắt". |
| `src/render/city.ts`, `src/render/minimap.ts` | Đồn nhỏ có song + biển `J`, icon `J` màu xanh dương tại POI jail, làm nổi bật nếu chính mình bị giam. |
| `src/render/humanoid.ts` | Tư thế đứng yên/không vũ khí cho nhân vật có flag `jailed` (dùng chung model cảnh sát/dân thường). |
| `src/game/audio.ts` | 2 cue ngắn: `busted()` (còi + tiếng cửa sập) và `released()` (ting nhẹ). |
| `tests/jail.test.ts` (mới), `tests/protocol.test.ts`, `tests/city.test.ts`, `tests/server.test.ts` | Test manager, validator, POI và integration 2 client. |

## Cơ chế gameplay chi tiết
1. **Điều kiện bắt giữ (trong `damageFromCop`, trước `killPlayer`)**:
   - `victim.wanted >= JAIL.minStars`, `victim.jailedUntil <= now`, `victim.vehicleId === null`, `killerId < 0` (id âm của cảnh sát đi bộ), và có cop tương ứng trong `police.cops` còn sống, cách victim `<= JAIL.captureRadius`.
   - Nếu đạt → `jailManager.bust(victim, copId, victim.wanted, this)`; **return sớm**, không đi vào `killPlayer`. Nếu không đạt → hành vi y hệt hiện tại (chết, `$50` viện phí, `kill` event).
   - Cảnh sát trong xe không tự bắn (`updateVehicleCop` chỉ lái), nên điều kiện "đi bộ áp sát" tự động loại trường hợp bị bắn từ xe cảnh sát lúc đang lái xe ở sao cao — vẫn xử lý như chết bình thường.
2. **Phạt & tịch thu**: `fine = JAIL.fines[stars]`; `money = Math.max(0, money - fine)` rồi `save(player)` ngay (không chờ autosave 30 s). Đặt `jailFine`, `jailBail = JAIL.bailCosts[stars]`, `jailStars`, `jailedUntil = now + JAIL.durationsSec[stars]`. `loadout = createLoadout(DEFAULT_UNLOCKED_WEAPONS)` (mất vũ khí đã mua cho đến khi mua lại — đúng chất GTA). `hp = PLAYER.maxHealth`, `armor = 0`, `wanted = 0`, `evading = false`, `evadeTimer = 0`, `releaseVehicle`.
   - Gọi `missions.onPlayerKilled` / `heists.onPlayerKilled` để hủy phi vụ đang chạy, nhưng **không** gọi `bounties.onPlayerKilled` (cảnh sát bắt không phải người săn nhận thưởng) và **không** cộng `kills`/RP/kill reward cho cop.
   - Teleport vào `jailPoi.spawnPos` bằng `createPlayerState`, `budget` reset, `seat = -1`, đẩy `{ k: 'busted' }` + `event_msg`.
3. **Trong tù**: `ServerPlayer.jailedUntil > now` thì `handleInput`, `handleShoot`, `handleReload`, `handleVehicle`, `handleShop`, `handleTune`, `handleCasino`, `handleGang`, `handleSafehouse`, `addWanted`, `damage` (từ người chơi khác) đều **bỏ qua sớm**; `handleChat` vẫn chạy. `tick` không tính quãng đường/RP, không tự động Pay 'n' Spray. Cờ `jailed` được đưa vào `rowsFor` để client render đúng.
4. **Bảo lãnh / hết hạn**: `handleInteract` kiểm tra jail **trước** `nearestPoi` (tránh nhầm POI khác ngay sát đồn). `bail()` trả `jailBail` nếu `money >= jailBail`, đặt `jailedUntil = 0`, gọi `release()`. `tick()` mọi player còn `jailedUntil <= now` cũng gọi `release()`. `release()` teleport tới `jailPoi.releasePos`, hồi HP/armor, loadout giữ nguyên mặc định, `save(player)` và đẩy `{ k: 'respawn' }` + notify.
5. **Reconnect & restart**: `profileOf` ghi `jailedUntil`; `saveAll()`/disconnect đều đưa field này xuống DB. `addPlayer` nếu `jailedUntil > now` thì đặt player vào ô giam, suy `stars` từ thời gian còn lại (`remaining = jailedUntil - now`, chọn sao nhỏ nhất có `JAIL.durationsSec[stars] >= remaining`, mặc định 3 nếu không khớp) rồi lấy `fines`/`bailCosts` từ config — không cần lưu thêm cột nào khác. Hết hạn trong lúc offline → vào lại ở spawn bình thường, không bị phạt thêm.
6. **Phản hồi client**: `self.jail` mỗi tick (khi có) → `HudState.jail`; overlay chặn phần điều khiển nhưng vẫn cho chat; `busted` event → toast + killfeed + `audio.busted()`; `respawn` event → `audio.released()` + reset camera/prediction như hồi sinh thường. Không client nào tự trừ tiền hay tự tính thời hạn.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, POI & protocol**:
  - `shared/config.ts`: `JAIL`, `PLAYER_FLAG.jailed`, `PROTOCOL_VERSION = 11`.
  - `shared/city.ts`: `'jail'` vào `PoiKind`, `releasePos?: PoiPos`, 1 POI "Đồn Cảnh Sát — Phòng Giam"; id duy nhất, không nằm trong collider, cách POI khác ≥ 24 m.
  - `shared/protocol.ts`: `JailSnapshot`, `SelfSnapshot.jail?`, event `busted`, `isValidJailSnapshot`, cập nhật comment `PlayerRow`.
- [ ] **P2 — Persistence, jail manager & room integration**:
  - `server/persistence.ts`: cột `jailed_until` + migration + clamp/load/save.
  - Tạo `server/jail.ts`: `bust`, `bail`, `tick`, `snapshot`, phạt/tịch thu/thả.
  - `server/room.ts`: 4 field trên `ServerPlayer`, khởi tạo manager, nhánh `busted` trong `damageFromCop`, guard trong các handler, `E` bảo lãnh ưu tiên, hook `tick`/`addPlayer`/`profileOf`/`savePlayer`/`saveAll`/`removePlayer`, `jail` trong `snapshotFor`.
- [ ] **P3 — Client HUD, render, minimap & audio**:
  - `src/game/game.ts`: đọc `self.jail`, chặn action, gọi `sendInteract` cho bảo lãnh, xử lý `busted`/`respawn`, toast + killfeed.
  - `src/ui/hud.ts` + `src/styles.css`: overlay đếm ngược, tiền phạt, prompt `[E] Bảo lãnh`, banner chớp.
  - `src/render/city.ts`, `src/render/minimap.ts`, `src/render/humanoid.ts`: đồn/song/biển `J`, icon minimap, tư thế bị giam.
  - `src/game/audio.ts`: `busted()` và `released()`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/jail.test.ts` (mới, clock giả + cop stub): 3/4/5 sao + cop trong 9 m → `busted`, trừ đúng `$200/$350/$500`, clamp về 0 khi tiền không đủ, `jailedUntil` đúng 60/90/120 s; 1–2 sao, cop ở 10 m, cop trong xe, hoặc đang trong xe → vẫn `kill` như cũ; không cộng `kills`, không trả bounty, không `kill` event; `bail` trừ đúng `$300/$500/$750` và thả ngay; hết hạn → thả về `releasePos`; bắn người đang bị giam → không đổi HP; reconnect trước hạn vẫn ở tù, sau hạn thì không.
- `tests/protocol.test.ts`: `isValidJailSnapshot` chấp nhận `timeLeft = 0`, từ chối số âm/NaN/field thiếu; `parseClientMessage` vẫn chấp nhận `interact` (không có message mới).
- `tests/city.test.ts`: có POI `jail`, id duy nhất, có `spawnPos` và `releasePos`, không nằm trong collider, giữ khoảng cách ≥ 24 m với POI khác.
- `tests/server.test.ts`: 2 client, set `wanted = 4` và cop gần bằng API room hiện có, gọi `damageFromCop` cú chí mạng → snapshot `self.jail` xuất hiện, money giảm đúng, `busted` event broadcast, không có `kill`; gửi `interact` → `jail` biến mất, nhận `respawn`, tiền trừ bảo lãnh đúng; spam `E` lần 2 → không trừ tiền thêm.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế & thời gian
| Số sao | Hình phạt khi bị bắt | Thời gian tù | Bảo lãnh (`E`) | Hành vi thay thế |
|---|---|---|---|---|
| 1–2 | — | — | — | Giữ nguyên: chết, $50 viện phí, hồi sinh 4 s |
| 3 | $200 | 60 s | $300 | Busted, mất vũ khí |
| 4 | $350 | 90 s | $500 | Busted, mất vũ khí |
| 5 | $500 | 120 s | $750 | Busted, mất vũ khí |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, bank heist `$3000–$4800`/phi vụ, casino là money sink ~2–4%/lượt. Tiền phạt tù tương đương vài phi vụ nhỏ, bảo lãnh đắt hơn 50% để thời gian vẫn có giá; không tạo tiền mới, không làm mất level/RP/chip/nhà an toàn. Bị bắt vẫn mất ít hơn bank heist nên không trở thành "hình phạt chết người".

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Bị bắt oan khi đang có 3 sao nhưng cop bắn từ xa | Bắt buộc cop đi bộ còn sống, cách ≤ 9 m và nạn nhân không ở trong xe; `damageFromCop` kiểm tra cop tồn tại trong map. |
| Bị bắt nhiều lần trong cùng cú bắn (bullet + grenade cùng tick) | Guard `victim.jailedUntil > now`, và `damage()`/damageFromCop bỏ qua nạn nhân đang bị giam. |
| Reconnect/disconnect để né tù hoặc né phạt | `jailedUntil` lưu SQLite ngay trong `bust`, khôi phục lúc `addPlayer`; tiền trừ + `save` đồng bộ trước event. |
| Mất tiền ngoài ý muốn khi server restart giữa lúc phạt | Trừ tiền và `save` trong cùng handler `bust`, rồi mới teleport/đẩy event; `saveAll` ghi field tù như thường. |
| Người chơi farm tiền/kill bằng cách bắn người đang bị giam | `damage()` bỏ qua nạn nhân bị giam; `jail` không phát `kill`/kill reward/RP. |
| Bounty bị "né" bằng cách đầu hàng cảnh sát | Cố ý: `bounties.onPlayerKilled` không được gọi, hợp đồng vẫn chạy tới hạn rồi hoàn tiền cho người đặt (đúng luật escrow hiện có). |
| Nhấn `E` nhầm POI ngay sát đồn | `handleInteract` xử lý jail trước `nearestPoi` và return sớm. |
| Tiền bảo lãnh không đủ / âm | `money >= bailCost` mới cho bảo lãnh; không vay, không âm; notify rõ "Không đủ tiền bảo lãnh". |
| POI jail đè nhà hoặc POI khác | Dùng `pickNearestTo` với gap 24 m + `isPositionFree(..., 4)`; có test riêng. |
| Client cũ không hiểu flag/event mới | Field `jail?` optional, flag là bit mới (client cũ bỏ qua), bump `PROTOCOL_VERSION = 11` để theo dõi; worldVersion vẫn kiểm tra như trước. |
| Không được thả do tick bỏ qua player bị giam | `tick` xử lý mọi player trong map, kể cả người đang bị giam; `release()` chạy trước guard input. |
| Xe đang lái bị biến mất khi bị bắt | Gọi `releaseVehicle` như `killPlayer`; xe về `spawnSpot`/garage theo cơ chế hiện có. |

## Definition of Done
- [ ] Cảnh sát áp sát ở 3–5 sao → `[BUSTED]`, không có `kill`, không thưởng/killfeed giết người, không trả bounty.
- [ ] 1–2 sao và các trường hợp bắn từ xa/trong xe vẫn chết và trả $50 viện phí như hiện tại.
- [ ] Tiền phạt đúng bảng, clamp về 0, lưu ngay; vũ khí bị tịch thu; `wanted` về 0 và cảnh sát rút đi.
- [ ] Nhấn `E` bảo lãnh hoặc hết giờ → thả về cửa đồn, hồi HP, 0 sao; spam `E` không trừ tiền lần 2.
- [ ] Reconnect trong hạn vẫn ở tù; sau hạn về spawn bình thường; không thể né phạt bằng disconnect.
- [ ] HUD/minimap/3D/audio phản ánh đúng; người chơi khác thấy flag "đang bị giam"; chat vẫn dùng được.
- [ ] Toàn bộ test mới + cũ pass; `typecheck`, `build`, smoke test thành công.
