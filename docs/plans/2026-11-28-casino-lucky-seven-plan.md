# GTA-VN v14 — Casino "Lucky Seven" (Slot Machine & Roulette)

## Mục tiêu
Mang "Diamond Casino & Resort" vào GTA-VN dưới dạng một điểm đến giải trí có thật: người chơi đổi tiền mặt lấy chip, chơi **Slot Lucky 7** và **Roulette Đỏ/Đen** rồi đổi chip lại thành tiền. Đây là cải thiện có giá trị vì:
- **Tiền có nơi để tiêu**: hiện toàn bộ kinh tế (cướp tiệm, giao hàng, sự kiện, kill reward, heist) chỉ tạo tiền; casino là money sink tự nhiên, giúp tiền không bị lạm phát vô hạn.
- **Điểm tụ họp xã hội mới**: một POI chung nơi người chơi gặp nhau, xem người khác trúng jackpot và trò chuyện, khác với các POI "nhấn E rồi đi" hiện tại.
- **Căng thẳng kiểu GTA**: quay slots/đặt cược có rủi ro thật nhưng được giới hạn chặt (cược bằng chip, không nợ, không chuyển chip), không tạo ra tiền mới.
- **Server-authoritative & kiểm chứng được**: RNG, trả thưởng và ví chip nằm hoàn toàn trên server; client chỉ gửi tham số lựa chọn và hiển thị kết quả.
- Tận dụng lại `city` POI, modal kiểu `ShopUI`, HUD/minimap, `GameEvent`, `ProfileStore` và WebAudio hiện có; không cần asset ngoài.

## Phạm vi
- **Trong phạm vi**: 1 POI `casino`; 1 client message `casino` với 4 action (`buy`, `cashout`, `slots`, `redblack`); ví chip lưu SQLite; bảng trả thưởng cố định; cooldown 0.9 s/người; modal UI + 3 máy slot và bàn roulette dựng bằng geometry có sẵn; icon minimap, beacon, HUD chip; hiệu ứng/âm thanh; unit + integration test.
- **Ngoài phạm vi**: không chuyển chip giữa người chơi, không chip miễn phí/cho vay/tính lãi, không poker/tournament/bảng xếp hạng, không "casino heist" (đã có plan bank heist riêng), không vũ khí/xe/NPC/lệnh chat mới, không dịch vụ thanh toán thật, không external service hay DB mới.
- Không trùng plan hiện có: bounty là PvP treo thưởng, bank heist là phi vụ co-op, freemode event là đua/chiếm vùng; casino là giải trí tiêu tiền theo lượt, chạy song song và không sửa luồng phi vụ nào.

## Trải nghiệm người chơi (luồng 1 phiên)
1. **Vào casino**: đi bộ tới "Casino Lucky Seven" (POI mới), thấy prompt `[E] Vào Casino`. Nhấn `E` → mở modal giống `Ammu-Nation` (pointer lock được nhả, input tạm tắt). Modal hiện `$ tiền mặt`, `chip`, các nút **Mua chip** (`$100/$500/$1000`), **Đổi chip** (100/500/1000 chip), **Slot** (cược 50/100/250 chip) và **Đỏ/Đen** (chọn màu + cược 50/100/250 chip).
2. **Đổi chip**: mua 1:1 bằng tiền mặt, trừ tiền/cộng chip ngay trên server và lưu profile. Chip không thể xin/cho/chuyển; đổi lại tiền cũng 1:1 tại quầy cùng một modal.
3. **Quay Slot Lucky 7**: chọn cược, bấm "Quay". Server quay 3 cuộn (7 biểu tượng, `7` là hiếm nhất) và trả sự kiện `casino_result`. Client quay hiệu ứng cuộn ~1.2 s rồi lộ kết quả; trúng thì cộng chip, có tiếng "ting" và toast; trúng ≥ `1000` chip thì broadcast `[Casino] <tên> trúng jackpot!` cho cả thành phố.
4. **Đỏ/Đen**: chọn đỏ hoặc đen và mức cược; server quay số `0..36` (`0` là green, nhà cái thắng; số lẻ = đỏ, số chẵn ≠ 0 = đen). Trúng nhận `2 × cược` (gồm cả vốn), thất bại mất cược; kết quả hiện số quay và màu trong modal.
5. **Rời đi**: đóng modal bằng `Esc`/`E` hoặc đi ra khỏi POI/bị gục → modal tự đóng, input và pointer lock được khôi phục như `ShopUI`. Chip giữ lại khi chết (không rơi, không bị trừ phí bệnh viện) và được lưu cùng profile.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const CASINO = {
    poiRadius: 4.5,
    interactionRadius: 1.5,
    exchangeAmounts: [100, 500, 1000] as readonly number[],
    stakes: [50, 100, 250] as readonly number[],
    maxChips: 50000,
    rollCooldownSec: 0.9,
    maxPayout: 5000,
    reelWeights: [20, 20, 18, 16, 12, 9, 5] as readonly number[],
    payouts: { tripleSeven: 15, tripleSame: 5, twoSevens: 3, pair: 2, miss: 0 },
    jackpotBroadcastMin: 1000,
    wheelSlots: 37,
  } as const;
  ```
- **POI mới (`shared/city.ts`)**: mở rộng `PoiKind` thành `'ammu' | 'spray' | 'robbery' | 'delivery' | 'casino'`; thêm 1 spec "Casino Lucky Seven" vào `generatePois`, chọn candidate từ block `lot`/`park`, giữ khoảng cách ≥ 24 m với POI khác và kiểm tra `isPositionFree(..., 4)`. Vì POI nằm trong hash phiên bản city, client/server cùng sinh ra một bản đồ như hiện nay.
- **Ví chip là một phần profile (`server/persistence.ts`)**: thêm cột `chips INTEGER NOT NULL DEFAULT 0` + migration `ALTER TABLE` cùng pattern `armor`/`unlocked_weapons`; `StoredProfile`/`ProfileRow` có `chips`, `load` clamp về `[0, CASINO.maxChips]`, `save` ghi vào upsert. Mỗi thao tác casino gọi `GameRoom.savePlayer(player)` ngay trong cùng handler (không chờ autosave 30 s).
- **Server-authoritative manager (`server/casino.ts` mới)**:
  - `CasinoManager` nhận `random: () => number` injectable (truyền `room.random` để test deterministic), giữ `cooldowns: Map<number, number>` (tối đa 64 entry, dọn trong `tick(now)`).
  - Định nghĩa `CasinoPlayer` tối thiểu `{ id, name, money, chips, dead, vehicleId }` để tránh import vòng từ `room.ts`; bridge gồm `now`, `notify`, `broadcastEventMsg`, `savePlayer`, `events`.
  - `handle(player, msg, ctx, atCasino)` là entry point duy nhất; tách `buy`, `cashout`, `spin`, `playRedBlack` thành private method; mọi thay đổi `money`/`chips` và `savePlayer` xảy ra đồng bộ trong một lượt, trước khi đẩy event kết quả.
  - Không phụ thuộc render/input; không đọc snapshot của client.
- **Modal là UI thứ ba**: `src/ui/casino.ts` theo mẫu `src/ui/shop.ts` (`innerHTML` + `instanceof` cache + class `.visible` + `onKeyDown` Escape/E). Phải thêm vào các guard loại trừ lẫn nhau của `chat`/`shop` trong `game.ts` và vào auto-close khi chết/rời POI.
- **Kết quả đi qua `GameEvent`**: event toàn cục theo tick như `shot`/`kill`, mang `id` để client chỉ tự quay cuộn cho chính mình; jackpot dùng `event_msg` để broadcast. Không thêm field mảng mới vào snapshot.

## Protocol
- Tăng `PROTOCOL_VERSION` `6 → 7` (message + event + field profile/snapshot mới).
- Thêm client message:
  ```ts
  export type CasinoAction = 'buy' | 'cashout' | 'slots' | 'redblack';
  export interface CasinoMessage {
    t: 'casino';
    action: CasinoAction;
    amount?: number;            // buy/cashout: nằm trong CASINO.exchangeAmounts
    stake?: number;             // slots/redblack: nằm trong CASINO.stakes
    color?: 'red' | 'black';    // chỉ bắt buộc với redblack
  }
  ```
- `parseClientMessage`: case `'casino'` dùng `isInt` sẵn có; kiểm tra `action` whitelist, `amount`/`stake` nằm trong whitelist config, `color` đúng `'red' | 'black'` và chỉ có nghĩa với `redblack`; mọi giá trị ngoài whitelist → `{ ok: false, error: 'invalid-casino' }`. Không tin bất kỳ kết quả/quay số nào từ client.
- Thêm biến thể `GameEvent`:
  ```ts
  | {
      k: 'casino_result';
      id: number;
      game: 'slots' | 'redblack';
      stake: number;
      payout: number;
      reels?: [number, number, number];
      color?: 'red' | 'black';
      number?: number;
    }
  ```
- Thêm `chips?: number` vào `SelfSnapshot` và `WelcomeMessage.profile` (để tương thích rolling deploy; client đọc `?? 0`). Không đổi `InputMessage`, không đổi `interact`: client tự mở modal tại POI như Ammu-Nation, server không cần route `interact` mới.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `CASINO`; tăng `PROTOCOL_VERSION` lên `7`. |
| `shared/city.ts` | Thêm `'casino'` vào `PoiKind` và 1 POI trong `generatePois`. |
| `shared/protocol.ts` | Thêm `CasinoAction`, `CasinoMessage`, parse/validate, biến thể `casino_result`, `chips?` trong `SelfSnapshot`/`WelcomeMessage.profile`. |
| `server/persistence.ts` | Cột `chips` + migration + clamp/load/save trong `StoredProfile`/`ProfileRow`. |
| `server/casino.ts` (mới) | `CasinoManager`: exchange, payout table, roulette, cooldown, RNG injectable, event/jackpot. |
| `server/room.ts` | `ServerPlayer.chips`, khởi tạo manager trong constructor, `savePlayer`, `handleCasino`, gọi `casino.tick` trong `tick`, đưa `chips` vào `snapshotFor`/`welcomeFor`/`profileOf`. |
| `server/gameServer.ts` | Dispatch case `'casino'` tới `room.handleCasino` trong switch hiện có. |
| `src/ui/casino.ts` (mới), `src/styles.css` | Modal casino, bảng cược, cuộn slot, lịch sử kết quả ngắn; CSS overlay z-index 40 giống shop. |
| `src/game/game.ts` | `openCasino()`/auto-close, consume interact tại POI casino, đẩy `chips` vào HUD, animate `casino_result`, toast/jackpot. |
| `src/net/client.ts` | `sendCasino(action, params)`. |
| `src/ui/hud.ts` | Hiện số chip cạnh tiền, prompt `[E] Vào Casino`. |
| `src/render/city.ts`, `src/render/minimap.ts`, `src/render/effects.ts` | Máy slot/bàn roulette 3D, biển POI màu hồng `0xe879f9`, icon `C`, beacon jackpot ngắn. |
| `src/game/audio.ts` | `chip()`, `slotSpin()`, `slotWin()`, `slotLose()` bằng `tone`/`noiseBurst` hiện có. |
| `tests/casino.test.ts` (mới), `tests/protocol.test.ts`, `tests/city.test.ts`, `tests/server.test.ts` | Test payout/RNG/cooldown/exchange, validator, POI, integration 2 client + reconnect. |

## Cơ chế gameplay chi tiết
1. **Validation & cooldown (theo thứ tự trong `handleCasino`)**: `!dead`, `vehicleId === null`, `atCasino` (`nearestPoi(..., 'casino', CASINO.interactionRadius)`), message hợp lệ, `now >= cooldowns.get(id)`. Thất bại → `notify(..., 'warn'|'bad')`, không đổi số dư, không đặt cooldown. Thành công → đặt `cooldowns[id] = now + CASINO.rollCooldownSec`.
2. **Đổi chip (không tạo/khủng tiền)**: `buy`: `amount ∈ exchangeAmounts`, `money >= amount`, `chips + amount <= maxChips`; `cashout`: `chips >= amount`. Cộng/trừ đối xứng (`money ± amount`, `chips ∓ amount`), `savePlayer` một lần, notify. Tỷ giá 1:1 cả hai chiều nên không có arbitrage; không cho chuyển chip cho người khác.
3. **Slot Lucky 7**:
   - `rollReel()`: `r = random() * 100`, cộng dần `reelWeights` (tổng 100) → trả index `0..6`; `6` = biểu tượng `7`.
   - `multiplier(reels)`: 3 giống hệt → `7` ? `15` : `5`; else đúng 2 cuộn là `7` → `3`; else có cặp bất kỳ → `2`; else `0`. Thứ tự này tránh đếm đôi jackpot/pair.
   - `payout = Math.min(CASINO.maxPayout, stake * multiplier)`; cộng chip; `savePlayer`; đẩy `casino_result` với `reels`; nếu `payout >= 1000` → `broadcastEventMsg('[Casino] <tên> trúng jackpot <payout> chip!', 'ok')`.
    - Kỳ vọng trả thưởng ≈ **95.8%** với `reelWeights` và bảng trên (pair ~79.3%, triple thường ~14.2%, đôi 7 ~2.1%, jackpot ~0.2%); nhà cái giữ ~4.2%.
4. **Đỏ/Đen**: `n = Math.floor(random() * 37)`; đỏ thắng khi `n` lẻ, đen thắng khi `n` chẵn và `n !== 0`; `0` luôn thua. `payout = hit ? stake * 2 : 0`; event chứa `number` và `color` để client hiện "23 Đỏ — thắng +100 chip". RTP ≈ 97.3%.
5. **Chống lạm dụng**: client gửi tham số (action, amount, stake, color) chứ không gửi kết quả; RNG nằm trong `CasinoManager` (injectable để test), chạy trên tick/server handler; mọi số là integer đã validate; payout bị cap; `maxChips` bị cap; cooldown + token bucket `RATE_LIMITS.messagesPerSecond` chặn spam; `tick()` dọn cooldown cũ. Chết/disconnect không làm rơi chip; `saveAll()` đưa `chips` vào profile như các field khác.
6. **Phản hồi client**: `casino_result` với `id === self.id` → quay hoạt ảnh cuộn rồi hiện kết quả; `audio.slotWin()`/`slotLose()`/toast; chip mới lấy từ `self.chips` ở snapshot kế tiếp. Người khác chỉ thấy jackpot qua `event_msg` (không lộ từng lượt cược nhỏ), tránh spam chat.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, POI, protocol & persistence**:
  - `shared/config.ts`: thêm `CASINO`, bump `PROTOCOL_VERSION = 7`.
  - `shared/city.ts`: thêm `'casino'` vào `PoiKind`, 1 POI "Casino Lucky Seven" trong `generatePois`; đảm bảo id duy nhất, không nằm trong collider, cách POI khác ≥ 24 m; test POI.
  - `shared/protocol.ts`: `CasinoAction`, `CasinoMessage`, nhánh parse/validate, `casino_result`, `chips?` trong `SelfSnapshot`/`WelcomeMessage.profile`.
  - `server/persistence.ts`: cột + migration + clamp `chips`.
- [ ] **P2 — Server casino manager & room integration**:
  - Tạo `server/casino.ts`: `CasinoManager` với RNG injectable, `handle/buy/cashout/spin/playRedBlack/tick`, cooldown, payout, jackpot.
  - `server/room.ts`: `ServerPlayer.chips`, khởi tạo manager trong constructor (dùng tham số `random` truyền vào), `savePlayer`, `handleCasino`, hook `tick`, đưa `chips` vào `welcomeFor`/`snapshotFor`/`profileOf`.
  - `server/gameServer.ts`: case `'casino'` → `room.handleCasino(player, message)`.
- [ ] **P3 — Client UI, render, minimap & audio**:
  - `src/net/client.ts`: `sendCasino`; `src/game/input.ts` giữ nguyên `E`, `src/game/game.ts`: ưu tiên POI casino trong `updateActions`, `openCasino`/auto-close, guard chồng modal, xử lý `casino_result`, đẩy chip vào HUD.
  - `src/ui/casino.ts` (mới) + `src/styles.css`: modal đặt cược/đổi chip/kết quả; đồng bộ số dư mỗi frame như shop.
  - `src/ui/hud.ts`, `src/render/city.ts`, `src/render/minimap.ts`, `src/render/effects.ts`: chip trong HUD, prompt, POI/máy slot/bàn roulette, icon `C`, beacon jackpot.
  - `src/game/audio.ts`: 4 cue WebAudio mới.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/casino.test.ts` (mới, RNG stub + clock giả): đúng bảng trả thưởng cho triple-7/triple thường/đôi 7/cặp/trượt; cap payout; mua/đổi chip đúng 1:1, từ chối thiếu tiền/chip, vượt `maxChips`, amount/stake ngoài whitelist; cooldown chặn lượt thứ hai; roulette đỏ/đen/0; jackpot chỉ broadcast khi ≥ 1000; `savePlayer` được gọi đúng 1 lần/lượt; `tick` dọn cooldown.
- `tests/protocol.test.ts`: `parseClientMessage` chấp nhận 4 action hợp lệ; từ chối action lạ, `amount`/`stake` âm hoặc ngoài whitelist, `color` sai/thiếu với `redblack`, field thừa kiểu string.
- `tests/city.test.ts`: có POI `casino`, id duy nhất, không nằm trong collider, giữ khoảng cách với POI khác.
- `tests/server.test.ts`: 2 client join kiểm tra `chips` trong welcome/snapshot; gửi `buy → slots → cashout`, kiểm tra `money`/`chips` sau mỗi bước và `casino_result`; reconnect vẫn giữ chip; thử action khi ở xa POI/trong xe/khi chết → bị từ chối; spam 2 lượt liên tiếp → lượt 2 bị cooldown.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Tỷ giá đổi | `$1 = 1 chip`, đổi lại cùng tỷ giá (không phí) |
| Mua/đổi chip | `$100 / $500 / $1000` mỗi lần |
| Mức cược | `50 / 100 / 250` chip |
| Slot paytable | Triple `7` ×15, triple thường ×5, đúng 2 cuộn `7` ×3, cặp ×2, trượt ×0 |
| Slot RTP | ≈ 95.8% (nhà cái ≈ 4.2%) |
| Roulette RTP | ≈ 97.3% (1 ô green trong 37) |
| Trả thưởng tối đa | `5000` chip/lượt |
| Ví chip tối đa | `50000` chip |
| Cooldown | `0.9 s`/người (mọi action) |
| Jackpot broadcast | `≥ 1000` chip |

So sánh: cướp tiệm `$200–$300`/90 s, bounty `$250–$5000`, bank heist `$3000–$4800`/phi vụ. Casino không tạo tiền mới: toàn bộ chip đều mua bằng tiền kiếm được, và kỳ vọng người chơi thua ~2–4% mỗi lượt — đóng vai trò money sink ổn định.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Nhân đôi tiền/chip bằng disconnect giữa lượt | Cộng/trừ cả hai trường trong cùng handler đồng bộ, `savePlayer` trước khi gửi event; test reconnect ngay sau spin |
| Chip mất khi server restart/autosave chưa chạy | Lưu ngay sau mỗi action + có trong `saveAll()`/disconnect; migration giữ nguyên giá trị profile cũ |
| Client gửi kết quả giả hoặc số âm/lớn | Server chỉ nhận action/amount/stake/color đã whitelist; RNG & payout hoàn toàn server-side; cap payout/maxChips |
| Spam lượt quay gây flood event/DB | Cooldown 0.9 s + message bucket hiện có; chỉ broadcast jackpot có ngưỡng |
| Trúng cặp và đôi 7/three-of-a-kind tính trùng | Branch `multiplier` theo thứ tự 3 giống → 2×7 → cặp; test với RNG stub cho từng trường hợp |
| Modal casino chồng với shop/chat, mất pointer lock | Thêm `casino.isOpen()` vào mọi guard trong `game.ts`; đóng khi chết/đổi POI/rời POI như shop |
| POI casino nằm trong nhà hoặc đè POI khác | Sinh từ block `lot`/`park`, `isPositionFree(..., 4)`, khoảng cách ≥ 24 m; có test |
| Client/server khác phiên bản proto khi deploy | `chips?` và field mới optional, client `?? 0`; bump `PROTOCOL_VERSION = 7` để theo dõi; client vẫn check `worldVersion` như trước |
| Người chơi lạm dụng casino để "rửa" tiền từ phi vụ | Không cho chuyển chip; tỷ giá 1:1; không làm thay đổi wanted hay che giấu tiền — chỉ đổi hình thức, xét theo thiết kế sandbox |
| Âm thanh quay liên tục gây ồn | Cue ngắn (< 0.5 s), chỉ phát cho người chơi thực hiện, tắt cùng modal/dispose |

## Definition of Done
- [ ] Đứng tại POI casino, nhấn `E` mở modal và mua/đổi chip 1:1, số dư lưu qua reconnect.
- [ ] Slot quay 3 cuộn với payout đúng bảng, jackpot broadcast, roulette đỏ/đen/xanh đúng luật.
- [ ] Mọi kết quả do server quyết định; cooldown, cap và validator chặn spam/số bất hợp lệ.
- [ ] HUD/minimap/3D/âm thanh phản ánh đúng casino; modal không xung đột shop/chat.
- [ ] Test mới + cũ pass; `typecheck`, `build`, smoke test thành công.
