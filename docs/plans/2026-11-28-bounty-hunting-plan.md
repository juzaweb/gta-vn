# GTA-VN v13 — Săn lùng & Tiền thưởng (Bounty Hunting)

## Mục tiêu
Mang cơ chế **Bounty** đặc trưng của GTA Online vào thành phố: bất kỳ ai cũng có thể treo tiền thưởng để thuê người khác "xử lý" một người chơi đang online. Đây là hệ thống PvP do người chơi khởi xướng, tạo ra căng thẳng và câu chuyện tự phát mà các hệ thống hiện tại (truy nã do AI cảnh sát, phi vụ PvE, sự kiện định kỳ) chưa có:
- **Đặt hợp đồng**: trả tiền ký quỹ tại bảng thông báo (`bounty` POI) bằng lệnh chat `/santlung <tên> <số tiền>`; tiền được server giữ hộ (escrow), không cộng cho ai cho tới khi có người nhận thưởng.
- **Mục tiêu bị đánh dấu**: mọi người chơi thấy vị trí mục tiêu trên minimap (và ngược lại, mục tiêu biết mình bị săn) trong thời hạn hợp đồng.
- **Nhận thưởng**: ai hạ gục mục tiêu trước khi hết hạn sẽ nhận toàn bộ tiền thưởng; không bị cộng sao truy nã như một vụ giết người bình thường (đúng chất "bounty kill" của GTA Online).
- **Hết hạn / mục tiêu rời**: hoàn tiền ký quỹ cho người đặt, không để tiền biến mất hoặc bị exploited.
- Tái sử dụng hoàn toàn `combat`, `money`, `chat`, `minimap`, `police` hiện có; không thêm vũ khí, xe hay loại NPC mới.

## Phạm vi
- **Trong phạm vi**: 1 POI bảng thông báo, 1 lệnh chat để đặt hợp đồng, tối đa 16 hợp đồng active toàn server, snapshot marker cho mọi client, thưởng/ký quỹ/hoàn tiền server-authoritative, HUD + minimap + âm thanh, unit/integration test.
- **Ngoài phạm vi**: không thêm NPC thợ săn riêng, không đổi vũ khí/xe, không đổi `PROTOCOL_VERSION` hay `InputMessage`, không thêm màn hình menu mới, không can thiệp vào phi vụ ngân hàng/sự kiện freemode hiện có (bounty là PvP tự do song song).

## Trải nghiệm người chơi (luồng 1 hợp đồng)
1. **Đặt hợp đồng**: người đặt đứng trong bán kính `bounty` POI ("Bảng Tin Săn Lùng", đặt gần đồn cảnh sát/trạm cảnh sát), gõ `/santlung Biker 800`. Server xác thực: người đặt không trùng mục tiêu, mục tiêu đang online, số tiền trong `[250, 5000]`, người đặt có đủ tiền, mỗi người tối đa 1 hợp đồng active và mỗi mục tiêu tối đa 1 hợp đồng. Tiền bị trừ ngay; broadcast `[Săn lùng] <người đặt> đã treo $800 cho đầu của <mục tiêu>!`.
2. **Theo dõi**: mọi client nhận `bounties` trong snapshot, vẽ marker `$` màu đỏ cam tại vị trí mục tiêu trên minimap (ép vào mép nếu ở ngoài tầm nhìn). Mục tiêu nhận thông báo riêng `[Săn lùng] Bạn bị treo thưởng $800 — cẩn thận!` và thấy panel cảnh báo trên HUD.
3. **Thực hiện hợp đồng**: bất kỳ người chơi khác (kể cả người đặt) hạ gục mục tiêu bằng súng, xe hoặc nổ xe. `GameRoom.killPlayer` gọi `BountyManager.onPlayerKilled`; manager trả tiền escrow cho người gây án mạng, broadcast `[Săn lùng] <kẻ săn> đã hạ <mục tiêu> và nhận $800!`, gỡ hợp đồng. Người săn vẫn nhận `$50` kill reward mặc định nhưng **không bị +1 sao** do cú giết này.
4. **Kết thúc không thành công**: hết `600s` hoặc mục tiêu disconnect → hợp đồng bị hủy, hoàn lại đúng số tiền cho người đặt (kể cả khi người đó đã offline, ghi thẳng vào profile SQLite), broadcast nhẹ `[Săn lùng] Hợp đồng cho <mục tiêu> đã hết hạn; tiền được hoàn trả.`

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const BOUNTY = {
    minAmount: 250,
    maxAmount: 5000,
    durationSec: 600,
    maxPerPlacer: 1,
    maxPerTarget: 1,
    maxGlobal: 16,
    placerCooldownSec: 60,
    poiRadius: 4,
  } as const;
  ```
- **POI mới (`shared/city.ts`)**: mở rộng `PoiKind` thành `'ammu' | 'spray' | 'robbery' | 'delivery' | 'bounty'`; thêm 1 POI `bounty` ("Bảng Tin Săn Lùng") vào `specs` trong `generatePois`. Dùng chung cơ chế chọn candidate, kiểm tra `isPositionFree(..., 3.2)` và khoảng cách ≥ 24 m; ưu tiên candidate gần đồn cảnh sát (điểm có xe `police` đỗ) bằng cách đưa spec vào nhóm POI trung tâm.
- **Server-authoritative manager (`server/bounties.ts` mới)**:
  - `BountyManager` giữ `active: Map<number, Bounty>` (key = `targetId`), `escrow` (tổng tiền đang giữ, chỉ để assert/telemetry), `placerCooldowns: Map<number, number>`, chạy trong tick 20 Hz của `GameRoom` cùng pattern `MissionManager` / `FreemodeEventManager`.
  - Bridge interface tối thiểu: `players`, `now`, `notify`, `broadcastEventMsg`, `awardMoney`, `profiles` — không phụ thuộc render hay input.
  - `tryPlace(placer, targetName, amount, room)` parse tên (không phân biệt hoa thường, khớp prefix duy nhất trong số người đang online), trả về kết quả `{ ok, reason }` để `handleChat` gửi notice cụ thể.
  - `onPlayerKilled(killerId, victim, room): boolean` — trả `true` nếu hợp đồng được nhận (để `damage()` bỏ qua `addWanted`); chỉ tính `killerId > 0` và `killerId !== victim.id`, loại cả kill do cảnh sát/xe không người lái (`killerId < 0`).
  - `removePlayer(playerId, room)` — hủy hợp đồng mà mục tiêu rời, hoàn tiền cho người đặt; xóa cooldown/bounty liên quan đến người rời nếu cần.
  - `tick(now, room)` — hết hạn thì hoàn tiền; dọn cooldown cũ (map ≤ 64 entry).
  - `snapshot(): BountySnapshot[]` — tối đa 16 dòng, mỗi dòng lấy tọa độ mới nhất từ `ServerPlayer.move` nên marker luôn đi theo mục tiêu.

## Protocol
- Thêm `BountySnapshot` và field `bounties?: BountySnapshot[]` vào `SnapshotMessage` (gửi cho mọi người cuối mỗi snapshot, bỏ qua nếu rỗng để tiết kiệm băng thông):
  ```ts
  interface BountySnapshot {
    targetId: number;
    targetName: string;
    x: number;
    z: number;
    amount: number;
    timeLeft: number;
  }
  ```
- Thêm `isValidBountySnapshot` dùng chung `isNum`/`isInt` hiện có để test dữ liệu server → client.
- **Không thêm `ClientMessage` mới**: dùng lệnh chat `/santlung ...` (parse trong `GameRoom.handleChat` trước khi broadcast, giống pattern `/huyheist` trong plan bank heist) và `interact` (`E`) tại POI chỉ để hiện hướng dẫn/danh sách hợp đồng. Không đụng `PROTOCOL_VERSION`, không đụng `InputMessage`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `BOUNTY` (mức tiền, thời hạn, giới hạn, cooldown, bán kính POI). |
| `shared/city.ts` | Thêm `'bounty'` vào `PoiKind` và 1 POI "Bảng Tin Săn Lùng" trong `generatePois`. |
| `shared/protocol.ts` | Thêm `BountySnapshot`, `bounties?` trong `SnapshotMessage`, `isValidBountySnapshot`. |
| `server/bounties.ts` (mới) | `BountyManager`: `tryPlace`, `onPlayerKilled`, `removePlayer`, `tick`, `snapshot`; ký quỹ & hoàn tiền. |
| `server/room.ts` | Khởi tạo manager; parse `/santlung` trong `handleChat`; route `handleInteract` tại POI; hook `killPlayer`/`removePlayer`/`tick`/`snapshotFor`. |
| `src/ui/hud.ts`, `src/styles.css` | Panel mục tiêu/banner cảnh báo, prompt `[E]` tại bảng tin. |
| `src/render/city.ts`, `src/render/effects.ts` | Biển POI và hiệu ứng phát sáng khi mục tiêu bị treo thưởng. |
| `src/render/minimap.ts`, `src/game/game.ts` | Marker `$` đi theo mục tiêu, đẩy `bounties` vào HUD/minimap. |
| `src/game/audio.ts` | Âm thanh đặt hợp đồng / nhận thưởng / cảnh báo mục tiêu. |
| `tests/bounties.test.ts` (mới), `tests/city.test.ts`, `tests/protocol.test.ts`, `tests/server.test.ts` | Test manager, POI, validator và integration 3 client. |

## Cơ chế gameplay chi tiết
1. **Đặt & xác thực**:
   - `handleChat` nhận text bắt đầu bằng `/santlung`; tách 3 token: lệnh, tên mục tiêu, số tiền nguyên. Lệnh hợp lệ nhưng sai điều kiện → `notify` riêng (`'warn'`/`'bad'`), **không broadcast** nội dung lệnh tới chat thường.
   - Kiểm tra theo thứ tự: đang đứng trong `bounty` POI (`nearestPoi(..., 'bounty', 1)`), `!dead`, `vehicleId === null`, amount hợp lệ, đủ tiền, không đặt cho chính mình, target online & chưa có bounty, placer chưa có bounty active và đã hết cooldown.
   - Trừ tiền placer, lưu `Bounty { id, targetId, placerId, placerToken, placerName, amount, expiresAt }`, đặt cooldown `60s`, broadcast + notify mục tiêu.
2. **Thưởng & trừng phạt**:
   - `killPlayer` gọi `bounties.onPlayerKilled(...)` ngay trước `events.push({ k: 'kill' ... })`. Nếu `claimed`, `damage()` bỏ qua `addWanted(killer, 1, true)`; nếu không, hành vi y hệt hiện tại (vẫn +1 sao, vẫn `$50`).
   - Tiền thưởng cộng qua `room.awardMoney(killer, amount)` (đã có `profiles.save` bên trong). Placer **không** nhận lại tiền khi hợp đồng thành công — đây là cái giá của việc thuê người.
   - Mục tiêu vẫn chịu hospital fee và mất sao như hiện tại nếu đang bị truy nã; bounty không can thiệp vào `wanted` của mục tiêu.
3. **Hoàn tiền & dọn dẹp**:
   - Hết hạn/disconnect: nếu placer online → `awardMoney(placer, amount)`; nếu offline → `profile = profiles.load(placerToken, placerName); profiles.save({ ...profile, money: profile.money + amount })`. Xóa bounty khỏi map.
   - `removePlayer` phải gọi `bounties.removePlayer` trước khi `profiles.save` để tiền hoàn trả không bị ghi đè bởi profile cũ.
   - Khi `players.size === 0`, `tick` vẫn chạy bình thường để hoàn tiền các hợp đồng còn tồn.
4. **Không có NPC săn lùng riêng**: người săn là người chơi thật; AI cảnh sát/civilians giữ nguyên vai trò hiện tại. Điều này giữ chi phí CPU và protocol thấp, đồng thời tránh trùng với plan `wanted-police`.

## Thứ tự thực hiện
- [x] **P1 — Shared Config, POI & Protocol**:
  - `shared/config.ts`: thêm `BOUNTY` (giá trị như trên).
  - `shared/city.ts`: thêm `'bounty'` vào `PoiKind` và 1 POI vào `generatePois`; đảm bảo id/name/radius hợp lệ, `findNearestPoi` trả đúng kind mới.
  - `shared/protocol.ts`: thêm `BountySnapshot`, `bounties?: BountySnapshot[]` vào `SnapshotMessage`, validator `isValidBountySnapshot`.
- [x] **P2 — Server Bounty Manager & Room Integration**:
  - Tạo `server/bounties.ts`: `tryPlace`, `onPlayerKilled`, `removePlayer`, `tick`, `snapshot`, hoàn tiền online/offline.
  - `server/room.ts`: khởi tạo `BountyManager`; parse `/santlung` trong `handleChat` (không broadcast lệnh); route `handleInteract` tại POI `bounty` để hiển thị hướng dẫn/danh sách; gọi `bounties.tick`, `bounties.removePlayer`; hook `killPlayer` trả cờ `claimed` để `damage` bỏ qua `addWanted`; gắn `bounties` vào `snapshotFor`.
- [x] **P3 — Client Minimap, HUD, POI & Audio**:
  - `src/render/minimap.ts`: vẽ marker `$` cho từng bounty (màu đỏ cam, nhấp nháy, ép vào mép như marker sự kiện), nổi bật marker nếu `targetId === self.id`.
  - `src/render/city.ts` & `src/render/effects.ts`: biển bảng POI `bounty` (màu đỏ cam) và cột sáng nhỏ khi có hợp đồng nhắm vào người chơi.
  - `src/ui/hud.ts` & `src/styles.css`: panel `[Săn lùng] Mục tiêu: <tên> · $<amount> · <mm:ss>` cho người có hợp đồng, banner cảnh báo đỏ cho mục tiêu; prompt `[E] Xem bảng săn lùng` tại POI.
  - `src/game/audio.ts`: tiếng "ting" khi đặt hợp đồng/nhận thưởng và cảnh báo ngắn cho mục tiêu.
- [x] **P4 — Testing & Verification**: chạy các test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/city.test.ts`: có POI `bounty`, id duy nhất, không nằm trong collider.
- `tests/protocol.test.ts`: validator `BountySnapshot` chấp nhận dữ liệu hợp lệ / từ chối số âm, `timeLeft` sai, tên thiếu.
- `tests/bounties.test.ts` (mới, clock giả): đặt hợp đồng trừ tiền & ký quỹ, từ chối tự treo/trùng mục tiêu/thiếu tiền/ngoài POI; hạ mục tiêu → thưởng đúng người, không +1 sao; hết hạn & disconnect → hoàn tiền; kill do cảnh sát không kích hoạt thưởng.
- `tests/server.test.ts`: 3 client (placer/hunter/target), đặt lệnh chat, kiểm tra `bounties` snapshot theo dõi vị trí target, hunter kill target → `money` tăng đúng, broadcast `event_msg`, không broadcast nội dung lệnh.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Tiền thưởng tối thiểu / tối đa | `$250` / `$5000` |
| Thời hạn hợp đồng | `600s` (10 phút) |
| Phí ký quỹ | Trừ ngay khi đặt; hoàn 100% nếu không ai nhận |
| Kill reward mặc định | `$50` (giữ nguyên, cộng thêm bounty) |
| Sao truy nã khi nhận bounty | Không cộng (khác giết người thường) |
| Giới hạn | 1 hợp đồng/người đặt, 1/mục tiêu, 16 toàn server; cooldown `60s` |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250–$350`/60 s, bank heist `$3000–$4800`/phi vụ 4 người. Bounty là tiền người chơi trả cho người chơi khác: không tạo tiền mới, chỉ chuyển giao rủi ro và tạo động cơ PvP liên tục.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Treo thưởng cho chính mình / cho người offline | Kiểm tra `placer.id !== target.id` và target phải có trong `players` tại thời điểm đặt |
| Trùng tên người chơi hoặc nhập sai tên | Khớp prefix không phân biệt hoa thường; nếu có > 1 kết quả hoặc 0 kết quả → notify, không trừ tiền |
| Nhận thưởng nhiều lần (nổ xe + bắn + ram cùng lúc) | `killPlayer` có guard `victim.dead`; bounty chỉ xử lý trong `killPlayer`, xóa bản ghi ngay khi trả thưởng |
| Cảnh sát/xe vô chủ hạ mục tiêu nhưng vẫn trả tiền | `onPlayerKilled` chỉ chấp nhận `killerId > 0` và là `ServerPlayer` |
| Mục tiêu disconnect để né hợp đồng | Cooldown vẫn tính; `removePlayer` hủy bounty và hoàn tiền, cooldown placer không bị reset |
| Người đặt disconnect trước khi hợp đồng kết thúc | Lưu `placerToken`/`placerName` trong bounty để hoàn tiền thẳng vào SQLite profile |
| Spam lệnh chat để dò tên người chơi | Dùng chung `CHAT_MIN_INTERVAL_MS` (900 ms) + cooldown `60s` + giới hạn 1 hợp đồng/người |
| Marker lộ vị trí người chơi ngoài tầm interest | Snapshot gửi tọa độ mục tiêu cho mọi người là cố ý (đúng cơ chế bounty); làm tròn 2 chữ số và giới hạn 16 dòng |
| Bounty kill bị coi là giết người thường bị +1 sao | `killPlayer` trả cờ `claimed`; `damage()` chỉ `addWanted` khi `!claimed` |
| Nhiều hợp đồng cùng lúc làm tăng kích thước snapshot | Giới hạn `maxGlobal = 16`, field `bounties` chỉ gửi khi có hợp đồng active |

## Definition of Done
- [x] Đặt được hợp đồng tại POI bằng lệnh chat, tiền ký quỹ được trừ đúng và broadcast thông báo.
- [x] Mọi client thấy marker `$` đi theo mục tiêu; mục tiêu thấy cảnh báo riêng.
- [x] Hạ gục mục tiêu trả đúng tiền cho người săn, không cộng sao, không trả lại cho placer.
- [x] Hết hạn / mục tiêu rời → hoàn tiền đúng người (kể cả offline).
- [x] Không nhận thưởng từ kill của cảnh sát/xe vô chủ; không thể treo thưởng cho chính mình hoặc người offline.
- [x] Toàn bộ test cũ + mới pass; `typecheck`, `build`, smoke test thành công.
