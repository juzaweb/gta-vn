# GTA-VN v13 — Săn Tiền Thưởng (Bounty Hunting)

## Mục tiêu
Mang cơ chế **Bounty Hunting / Hit the Target** của GTA Online vào GTA-VN: biến việc thanh toán giữa người chơi thành một hợp đồng PvP do chính cộng đồng tạo ra.
1. Người chơi treo tiền thưởng lên một người chơi khác đang online; số tiền được **ký quỹ trên server** ngay lúc đặt.
2. Bất kỳ người chơi nào (không phải nạn nhân, không phải người đặt) hạ gục mục tiêu sẽ nhận toàn bộ tiền thưởng, được broadcast toàn thành phố.
3. Mục tiêu thấy cảnh báo trên HUD, còn thợ săn thấy mục tiêu trên minimap — tạo ra vòng lặp "cảnh giác ↔ truy đuổi" mà không cần thêm bản đồ hay chế độ chơi mới.
4. Hợp đồng **tồn tại khi mục tiêu offline** và tự hoàn tiền cho người đặt khi hết hạn/tự hủy; tận dụng hệ thống money/wanted/kill/profile đã có.

Khác với các plan hiện có: không phải cướp tiệm/giao hàng (v4), không phải sự kiện ngẫu nhiên của server (v5), không phải băng đảng/nhà an toàn (v10), không phải heist hợp tác PvE (v12) — đây là **hợp đồng PvP giữa người chơi với nhau**, do người chơi khởi tạo và thanh toán.

## Quyết định kiến trúc
- **Không thêm message type mới**: dùng lệnh chat `/bounty <tên> <số tiền>`, `/bounty` (xem hợp đồng đang đè lên mình), `/huybounty` (hủy hợp đồng mình đã đặt). `GameRoom.handleChat` parse lệnh trước khi broadcast chat, cùng pattern với lệnh `/huyheist` trong plan v12.
- **Server-authoritative `BountyManager` (`server/bounties.ts` mới)**: chạy trong tick 20 Hz của `GameRoom` theo pattern `MissionManager` / `FreemodeEventManager`. Toàn bộ ký quỹ, thời hạn, xác định người hạ gục và chi trả nằm trên server; client chỉ hiển thị.
- **Lưu bền vững trong SQLite (`server/persistence.ts`)**: bảng `bounties` mới; bridge tối thiểu cho manager: `players`, `now`, `notify`, `broadcastEventMsg`, `awardMoney`, `spendMoney`, `profiles`.
- **Ký quỹ hoàn tiền offline**: `ProfileStore.refund(token, amount)` dùng `UPDATE players SET money = money + ?` nên vẫn cộng tiền cho người đặt dù họ đang offline (không cần cột mới).
- **Tái dùng hệ thống hiện có**: `damage()`/`killPlayer()` (`server/room.ts:514`, `server/room.ts:535`) để xác định cú hạ gục; `GameEvent.notice`/`event_msg` cho thông báo; `GameAudio.cash`, `MinimapRenderer`, `Hud` cho presentation.

## Protocol
- `shared/config.ts` — thêm:
  ```ts
  export const BOUNTIES = {
    minAmount: 200,
    maxAmount: 5000,
    placementFee: 100,
    durationSec: 600,
    maxPerIssuer: 3,
    maxActive: 8,
    rewardKillFee: 50,       // vẫn cộng theo PLAYER.killReward hiện có
    tickPruneSec: 1,
  } as const;
  ```
- `shared/protocol.ts`:
  - `BountyBlip = [playerId: number, amount: number, timeLeft: number]` — danh sách ngắn (tối đa `maxActive`), chỉ chứa mục tiêu đang online.
  - `SelfBounty = { amount: number; issuer: string; timeLeft: number }`.
  - `SelfSnapshot.bounty?: SelfBounty` (chỉ gửi cho mục tiêu), `SnapshotMessage.bounties?: BountyBlip[]` (gửi cho tất cả, để minimap/HUD biết ai đang bị treo thưởng).
  - `parseBountyCommand(text: string): { kind: 'place'; name: string; amount: number } | { kind: 'list' | 'cancel' | 'help' } | null` — tách tên (có thể có dấu cách) và số tiền, validate `BOUNTIES.minAmount..maxAmount`, từ chối số không phải số nguyên; `null` nếu không phải lệnh bounty.
  - `isValidBountySnapshot(bounty: SelfBounty | undefined)` và `isValidBountyBlips(blips)` để test dữ liệu server → client.
  - Không đổi `GameEvent`, `PlayerRow`, `PROTOCOL_VERSION` (trường mới là optional, client cũ bỏ qua được).

## Cơ chế gameplay chi tiết
1. **Đặt hợp đồng**: gõ `/bounty Ten Nguoi 1000`. Điều kiện: người đặt còn sống, `money >= amount + placementFee`, chưa có quá `maxPerIssuer` hợp đồng, tên mục tiêu khớp chính xác (không phân biệt hoa thường) với một người đang online, mục tiêu không phải chính mình, mục tiêu chưa có hợp đồng nào. Server trừ `amount + placementFee` (`spendMoney`), lưu `bounties` với `target_token`, `issuer_token`, `issuer_name`, `amount`, `expires_at = now + 600s`, notify người đặt và broadcast `[Tiền thưởng] <người đặt> treo $X lên đầu <mục tiêu>!`. `placementFee` là phí burn (không hoàn).
2. **Thông báo cho mục tiêu**: ngay lúc đặt (hoặc lúc reconnect) mục tiêu nhận `notice` kèm số tiền + tên người đặt, HUD hiện panel cảnh báo và `timeLeft`; trên minimap mục tiêu là chấm vàng nhấp nháy.
3. **Săn thưởng**: khi `killPlayer` hạ gục một người có bounty, `BountyManager.onPlayerKilled(victim, killerId, room)` kiểm tra `killerId > 0`, `killerId !== victim.id`, `killer !== issuer`, rồi `awardMoney(killer, amount)`, xóa bounty khỏi DB, broadcast `[Tiền thưởng] <killer> đã hạ <mục tiêu> và nhận $X!` + phát `cash`. Cảnh sát hạ gục (killerId âm) **không** nhận thưởng; bounty vẫn còn. Người hạ gục vẫn chịu +1 sao như hiện tại.
4. **Hết hạn / hủy**: tick mỗi giây quét bounty hết hạn, `profiles.refund(issuer_token, amount)` (cộng cả vào `player.money` nếu online), xóa row, broadcast nhẹ. `/huybounty` hủy hợp đồng do chính người gõ đặt và hoàn `amount` (mất phí). Không hoàn tiền khi mục tiêu đã bị hạ gục.
5. **Offline / reconnect**: bounty gắn theo `token`, không theo player id. `onPlayerConnected(player)` gắn lại các row có `target_token === player.token` và gửi lại cảnh báo; `removePlayer` không xóa bounty. Giới hạn `maxActive` và `maxPerIssuer` để chặn spam.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `BOUNTIES` (mức tiền, phí, thời hạn, giới hạn). |
| `shared/protocol.ts` | Thêm `BountyBlip`, `SelfBounty`, field optional vào `SelfSnapshot`/`SnapshotMessage`, parser lệnh chat + validator. |
| `server/persistence.ts` | Thêm bảng `bounties` + `loadActiveBounties`, `insertBounty`, `deleteBounty`, `refund(token, amount)`. |
| `server/bounties.ts` (mới) | `BountyManager`: `handleCommand`, `place`, `cancel`, `onPlayerConnected`, `onPlayerKilled`, `tick`, `snapshotFor`, `blipsFor`. |
| `server/room.ts` | Khởi tạo manager; `spendMoney`; route lệnh `/bounty...` trong `handleChat` trước khi broadcast; gọi `onPlayerKilled` trong `killPlayer`, `onPlayerConnected` trong `addPlayer`, `tick` trong `tick`, gắn `bounty`/`bounties` trong `snapshotFor`. |
| `src/ui/hud.ts`, `src/styles.css` | Panel "bạn đang bị treo thưởng", danh sách bounty active, prompt lệnh trong help/chat; style màu vàng/đỏ. |
| `src/render/minimap.ts` | Blip vàng nhấp nháy cho mục tiêu trong 85 m, mũi tên cạnh màn hình khi ở ngoài; chú thích `$amount`. |
| `src/game/game.ts` | Đẩy `self.bounty`/`snap.bounties` vào HUD & minimap; phát `cash` khi có `event_msg` bounty; hiển thị help lệnh. |
| `tests/bounties.test.ts` (mới) | Unit test manager với fake clock + SQLite `:memory:`. |
| `tests/protocol.test.ts`, `tests/server.test.ts` | Test parser/validator + integration 2 client đặt/hạ gục/nhận tiền. |

## Test
- `tests/protocol.test.ts`: `/bounty Ten A 1000` parse đúng; sai cú pháp, amount âm/0/ngoài khoảng, self-command không phải bounty trả `null`; validator chấp nhận hợp lệ / từ chối amount và id sai.
- `tests/bounties.test.ts` (mới, clock giả + DB `:memory:`): đặt bounty trừ đúng `amount + placementFee`; từ chối tự treo / tên không online / trùng mục tiêu / thiếu tiền / quá `maxPerIssuer`; hạ gục → đúng hunter nhận tiền, broadcast; issuer và cảnh sát không nhận; hết hạn → hoàn tiền cả khi issuer offline; `/huybounty` hoàn tiền; mục tiêu reconnect → vẫn có bounty.
- `tests/server.test.ts`: 2 `TestClient` — A gõ `/bounty B 500`, B thấy `self.bounty`, A hạ B qua `shoot` → `money` của A tăng đúng `500 + killReward`, bounty biến mất, có `event_msg`; kiểm tra lệnh không bị broadcast như chat thường.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, và (nếu có Chrome) `scripts/smoke.mjs`.

## Thứ tự thực hiện
- [ ] **P1 — Shared config & protocol**: `BOUNTIES`, types, parser/validator + unit test parser.
- [ ] **P2 — Persistence & server manager**: bảng `bounties`, `refund`, `BountyManager` với clock giả và unit test riêng.
- [ ] **P3 — Room integration**: `spendMoney`, hook `handleChat`/`killPlayer`/`addPlayer`/`tick`/`snapshotFor`, integration test 2 client.
- [ ] **P4 — Client presentation**: HUD panel, minimap blip, âm thanh, help lệnh; chạy typecheck/test/build/smoke.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Tiền thưởng tối thiểu / tối đa | `$200` / `$5,000` |
| Phí đặt (burn) | `$100` |
| Ký quỹ | Trừ ngay lúc đặt; hoàn nếu hết hạn/tự hủy |
| Thời hạn hợp đồng | `10 phút` |
| Giới hạn | `3` hợp đồng/người đặt, `8` hợp đồng active toàn server, `1` hợp đồng/mục tiêu |
| Thưởng cho thợ săn | `amount + $50` (kill reward hiện có) |
| Rủi ro cho thợ săn | `+1 sao` truy nã khi hạ gục người chơi |

So sánh: cướp tiệm `$200–$300`/90 giây, giao hàng `$250–$350`/60 giây, heist `$3,000+`/5 phút. Bounty nằm ở mức trung bình nhưng là tiền **từ người chơi**, không phát từ server — không làm lạm phát kinh tế.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Treo thưởng rồi tự hạ gục để ăn tiền | `killerId !== victim.id` và `killer.token !== issuer_token` → từ chối chi trả, bounty giữ nguyên. |
| Nhiều người cùng hạ mục tiêu trong 1 tick | `killPlayer` chỉ gọi khi `hp <= 0` và `victim.dead` chuyển true; `damage()` return sớm với victim đã chết → chỉ cú đầu tiên claim. |
| Cảnh sát bắn chết mục tiêu | `killerId` âm (cop id) → không có `ServerPlayer` → không trả thưởng; hợp đồng còn hiệu lực. |
| Người đặt logout trước khi hết hạn | `ProfileStore.refund` cộng trực tiếp vào cột `money` của profile, không cần người đó online. |
| Mục tiêu logout/reconnect đổi player id | Lưu theo `token`; `onPlayerConnected` gắn lại bằng token; snapshot dùng id hiện tại. |
| Spam lệnh chat / đặt liên tục | Dùng lại `CHAT_MIN_INTERVAL_MS = 900`; kiểm tra `maxPerIssuer`, `maxActive`, số dư, cooldown mục tiêu. |
| Trùng tên người chơi | Yêu cầu khớp tên chính xác; nếu có >1 trùng thì từ chối và notify "tên không duy nhất". |
| Bounty treo lên người đang trong heist/sự kiện | Cho phép (đây là PvP tự do), nhưng `Pay 'n' Spray` vẫn xóa wanted bình thường — không can thiệp vào heist. |
| Nhiều tab cùng token join lại | `findByToken` + `removePlayer` hiện có gọi `onPlayerKilled` không hợp lệ; bounty vẫn khớp token, không nhân bản tiền. |

## Definition of Done
- [ ] Đặt/hủy/xem bounty bằng lệnh chat, tiền ký quỹ và phí trừ đúng, hoàn tiền khi hết hạn (kể cả offline).
- [ ] Mục tiêu nhận cảnh báo + blip vàng trên minimap; thợ săn nhận đúng tiền + broadcast khi hạ gục.
- [ ] Không tự claim, không cho cảnh sát claim, không claim trùng; bounty sống qua disconnect/reconnect.
- [ ] Toàn bộ test mới + cũ pass; `typecheck`, `build`, smoke test thành công.
