# GTA-VN v19 — Thị trường Chứng khoán (Stock Market)

## Mục tiêu
Hiện tại tiền trong game chỉ đi theo các vòng lặp một lần: mua sắm/phi vụ (`economy-shops-missions`), casino (`casino-lucky-seven`), cướp ngân hàng (`bank-heist`), săn bounty, taxi, xe nóng (`chop-shop-hotwire`) — kiếm rồi tiêu ngay, không có nơi nào **giữ và tích lũy vốn**. GTA V/Online có sàn LCN/BAWSAQ: giá công ty biến động và **phản ứng trực tiếp với hành động của người chơi** (cướp ngân hàng → cổ phiếu ngân hàng tụt), biến mỗi phi vụ thành một quyết định đầu tư.

Plan này thêm **đúng một hệ thống: sàn chứng khoán server-authoritative**, mở bằng app điện thoại trong game (phím `I`, không cần POI mới):
- **6 mã niêm yết** gắn với các hệ thống đã có (ngân hàng, LS Customs, Ammu-Nation, taxi, casino, mỏ/giao hàng). Giá ngẫu nhiên có hồi về giá cơ sở, bị chặn trong biên ±50%.
- **Mua/bán bằng tiền thật** với spread 0.6%, giới hạn số lượng, cooldown, không bán khống, không vay. Lãi/lỗ thực tế được tính từ giá vốn lưu trong profile.
- **Giá phản ứng với thế giới**: cướp ngân hàng thành công làm `VCB` giảm 12%, độ xe làm `LSC` tăng, mua súng làm `AMMU` tăng, đi taxi làm `TAXI` tăng, đổi chip làm `CAS` tăng, giao hàng làm `ORE` tăng — mỗi hiệu ứng có cooldown riêng để chặn farm giá.
- **Cổ tức mỗi 5 phút** chi trả theo số cổ phiếu đang nắm, có trần; lưu holdings/giá/mốc cổ tức vào SQLite, reconnect/restart không mất và không ăn chặn offline.
- **Không đổi bản đồ**: không thêm POI, NPC, xe, vũ khí, achievement hay RP. Đặc biệt **không sửa `generatePois`** — mọi thay đổi ở đó đổi `city.version` và xóa nhà an toàn đã mua (`server/room.ts:493`).

## Phạm vi
- **Trong phạm vi**: `MARKET` config, `PROTOCOL_VERSION` 11 → 12, 1 client message + 1 server message, 1 manager `server/market.ts`, 1 bảng SQLite + 2 `meta` key, 6 hook một dòng vào các luồng thành công hiện có, app UI phím `I`, 2 cue audio, unit + integration test.
- **Ngoài phạm vi**: không vay/margin/short/sell khống, không crypto/forex, không niêm yết của người chơi hay IPO, không dữ liệu thị trường ngoài, không lệnh chat mới, không cột mới trên `players`, không đổi `PlayerRow`/`VehicleRow`/`WelcomeMessage`, không POI/icon bản đồ, không RP/cấp độ/achievement từ giao dịch, không đổi AI cảnh sát hay luật sao.
- **Không trùng plan hiện có**: `casino-lucky-seven` là gambling ngẫu nhiên bằng chip (ở đây là đầu tư có giá do server mô phỏng); `economy-shops-missions` và `chop-shop-hotwire` là tiêu/bán tài sản lấy tiền ngay (ở đây là dùng tiền để nắm tài sản sinh lời); `bank-heist` chỉ cung cấp một hook success, không sửa luật phi vụ; `asteroid-world-2880` đã chốt bản đồ — plan này không đụng generator. Các plan đang mở trên remote (fishing, collectibles, weapon mods, rampage, stunt jumps) không chạm hệ thống tài chính này; nếu weapon-mods merge trước thì hook `shop` vẫn là một dòng gọi thêm sau khi thanh toán thành công.

## Trải nghiệm người chơi (1 phiên đầu tư)
1. **Mở app**: đang ở downtown, nhấn `I` → app "MAZE EXCHANGE" hiện 6 mã, giá, % so với giá cơ sở, số dư tiền, cổ tức kế tiếp. Không mở được khi đang chết/trong xe/đang trong heist. Server gửi `market_state` ngay khi mở.
2. **Mua**: chọn `VCB` (giá $100.00), qty 5 → server tính ask `$100.30`/cổ phiếu, trừ `$502` (làm tròn lên), lưu 5 cổ phiếu với giá vốn `$502`. App cập nhật holdings, P/L và số dư.
3. **Sự kiện thế giới**: người chơi làm bank heist thành công → `VCB` tụt 12% trong 1 tick giá (có cooldown 45 s/mã). Những người nắm `VCB` thấy khoản lỗ của mình; người bán trước heist thì không.
4. **Giá chạy**: mỗi 5 s server cập nhật giá (biến động ±0.6% + lực hồi về giá cơ sở), đẩy `market_state` cho mọi client. Biểu đồ 20 điểm cuối được vẽ từ dữ liệu client nhận được, không lưu lịch sử trên server.
5. **Bán/chờ cổ tức**: bán 5 cổ phiếu ở bid `$88.xx` → hiện lỗ thực tế ngay trong app; hoặc giữ tới chu kỳ cổ tức 5 phút → nhận `shares × dividend` (có trần) qua tiền mặt, toast "[Sàn] Cổ tức +$X".
6. **Reconnect**: vào lại vẫn giữ holdings, giá vốn, bảng giá và mốc cổ tức; không bị phạt, không nhận cổ tức của khoảng thời gian offline.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export type MarketSymbol = 'VCB' | 'LSC' | 'AMMU' | 'TAXI' | 'CAS' | 'ORE';
  export const MARKET = {
    symbols: [
      { symbol: 'VCB',  name: 'Ngân hàng VCB',      base: 100, dividend: 1 },
      { symbol: 'LSC',  name: 'LS Customs',         base: 80,  dividend: 2 },
      { symbol: 'AMMU', name: 'Ammu-Nation',        base: 90,  dividend: 1 },
      { symbol: 'TAXI', name: 'Taxi Sài Gòn',       base: 60,  dividend: 1 },
      { symbol: 'CAS',  name: 'Lucky Seven Resort', base: 110, dividend: 3 },
      { symbol: 'ORE',  name: 'Asteroid Mining',    base: 70,  dividend: 2 },
    ] as const,
    tickSec: 5,
    spread: 0.006,            // 0.3% mỗi chiều
    orderCooldownSec: 2,
    maxOrderQty: 20,
    maxShares: 200,
    dividendSec: 300,
    maxDividend: 300,
    impactCooldownSec: 45,
    impactStep: 0.12,         // hệ số cho bankHeist; các hook khác 0.03..0.04
    revert: 0.08,
    volatility: 0.012,
    maxStep: 0.02,
    minMultiplier: 0.5,
    maxMultiplier: 2,
  } as const;
  ```
  `PROTOCOL_VERSION` `11 → 12` (message mới). Không bump `city.version`, không sửa `PLAYER_FLAG`.
- **Manager (`server/market.ts`, mới)**:
  ```ts
  export type MarketAction = 'bankHeist' | 'tune' | 'shop' | 'taxi' | 'casino' | 'delivery';
  export interface MarketRoomBridge {
    now(): number;
    random(): number;
    players: Map<number, ServerPlayer>;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    awardMoney(player: ServerPlayer, amount: number): void;
    charge(player: ServerPlayer, amount: number): boolean;
  }
  export class MarketManager {
    constructor(store: ProfileStore, now: () => number, random: () => number);
    tick(now: number, room: MarketRoomBridge): void;
    open(player: ServerPlayer, room: MarketRoomBridge): MarketState;
    order(player: ServerPlayer, action: 'buy' | 'sell', symbol: MarketSymbol, qty: number, room: MarketRoomBridge): MarketState;
    impact(kind: MarketAction, room?: MarketRoomBridge): void;
    snapshotFor(player: ServerPlayer, now: number): MarketState;
  }
  ```
  `tick` chạy giá và cổ tức; `order` là **nơi duy nhất** trừ/cộng tiền và sửa holdings; `impact` chỉ đổi giá, không trả tiền. Manager không đọc input, không render, không tin dữ liệu giá từ client. `charge` là helper mới trong `room.ts`: kiểm tra `money >= amount`, trừ, `savePlayer` trong cùng handler (đối xứng với `awardMoney` ở `server/room.ts:1570`).
- **Lưu trữ (`server/persistence.ts`)**: bảng mới `market_holdings(token TEXT, symbol TEXT, shares INTEGER NOT NULL, cost INTEGER NOT NULL, PRIMARY KEY(token, symbol))`; `MarketHoldingRow` + `getHoldings(token)`/`saveHolding(token, symbol, shares, cost)` (xóa row khi `shares <= 0`). Giá và mốc cổ tức dùng chung bảng `meta` có sẵn (`getMeta`/`setMeta`, `server/persistence.ts:465-480`) với key `market_prices` (JSON `{ [symbol]: price, at }`) và `market_dividend_at`. Không cần `ALTER TABLE players`.
- **Không có POI, không có event mới**: app mở bằng phím `I`; mọi phản hồi dùng `notice` (`GameEvent` có sẵn) và `market_state`; không đụng `GameEvent`, `SelfSnapshot` hay `handleInteract`.
- **Hook thế giới**: dùng pattern bridge optional như `heists.ts`/`events.ts` — `HeistRoomBridge` thêm `marketImpact?(kind: 'bankHeist')` (`server/heists.ts:9-30`), `CasinoRoomBridge` thêm `marketImpact?('casino')`, `server/missions.ts`/`room.ts` gọi trực tiếp `this.market.impact(...)` sau các nhánh đã hiện thông báo thành công. Mỗi hook nằm **sau** việc thanh toán/trao thưởng thành công, không bao giờ trước.

## Protocol
- Client gửi (mỗi lệnh ≤ 4 KB, đi qua `parseClientMessage` như mọi message khác):
  ```ts
  export interface MarketMessage {
    t: 'market';
    action: 'open' | 'buy' | 'sell';
    /** Bắt buộc với buy/sell, thuộc MARKET.symbols. */
    symbol?: MarketSymbol;
    /** Số nguyên 1..MARKET.maxOrderQty, chỉ buy/sell. */
    qty?: number;
  }
  ```
  Thêm `MarketMessage` vào `ClientMessage` (`shared/protocol.ts:167-182`) và case `market` trong `parseClientMessage` (trả `invalid-market-symbol` / `invalid-market-qty`). `open` bỏ qua `symbol`/`qty`; mọi giá/trừ tiền do server quyết.
- Server đẩy (khi mở app, sau mỗi lệnh, và mỗi `MARKET.tickSec` cho **mọi** player online):
  ```ts
  export interface MarketQuote { symbol: MarketSymbol; name: string; price: number; change: number }
  export interface MarketHolding { symbol: MarketSymbol; shares: number; cost: number; value: number; pnl: number }
  export interface MarketState {
    quotes: MarketQuote[];
    holdings: MarketHolding[];
    cash: number;
    /** Giây tới lệnh tiếp theo (0 = sẵn sàng). */
    cooldown: number;
    /** Giây tới kỳ cổ tức tiếp theo. */
    nextDividend: number;
    /** Phản hồi cho lệnh cuối, để UI toast mà không cần event mới. */
    lastOrder?: { action: 'buy' | 'sell'; symbol: MarketSymbol; qty: number; price: number };
  }
  export interface MarketStateMessage { t: 'market_state'; state: MarketState }
  ```
  Thêm vào `ServerMessage` (`shared/protocol.ts:536-545`). `MarketQuote` ~6 × 50 byte, gửi 1 lần/5 s nên không đáng kể so với 58 KB/s snapshot hiện tại. Thêm `isValidMarketState` dùng `isNum`/`isInt` theo pattern `isValidTaxiStateMessage` (`:855`) để test.
- **Không đổi** `InputMessage`, `InteractMessage`, `GameEvent`, `SnapshotMessage`, `SelfSnapshot`, `PlayerRow`, `VehicleRow`, `WelcomeMessage`. Client cũ bỏ qua message lạ; bump `PROTOCOL_VERSION = 12` chỉ để theo dõi (client hiện tại cũng không từ chối lệch version — chỉ so `city.version`/`terrainVersion` ở `src/game/game.ts:346-351`).

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `MARKET`, `MarketSymbol`; `PROTOCOL_VERSION = 12`. |
| `shared/protocol.ts` | `MarketMessage`, `MarketState`/`MarketQuote`/`MarketHolding`, `MarketStateMessage`, union cập nhật, case validate `market`, `isValidMarketState`. |
| `server/market.ts` (mới) | `MarketManager`: `tick`/`open`/`order`/`impact`/`snapshotFor`; giá, spread, cooldown, cổ tức, chống farm. |
| `server/persistence.ts` | Bảng `market_holdings`, `MarketHoldingRow`, `getHoldings`/`saveHolding`; dùng `getMeta`/`setMeta` cho giá + mốc cổ tức. |
| `server/room.ts` | Khởi tạo manager (`:249-305`), helper `charge` cạnh `awardMoney` (`:1570`), `handleMarket`, case trong `gameServer.ts`, hook `impact` sau tune (`:2097`)/shop/taxi/casino/delivery, `market.tick` trong `tick` (`:2218-2229`), push `market_state` định kỳ, guard dead/inVehicle/heist, `saveAll` không cần đổi (persistence tự ghi trong lệnh). |
| `server/gameServer.ts` | `case 'market': room.handleMarket(player, message)` trong switch (`:214-260`). |
| `server/heists.ts` | `marketImpact?` trong `HeistRoomBridge` (`:9-30`), gọi trong `finishHeist` (`:612-638`). |
| `server/casino.ts` | `marketImpact?` trong bridge, gọi sau khi đổi chip `buy` thành công. |
| `server/missions.ts` | Gọi `room.market.impact('delivery')` sau khi cộng tiền giao hàng (`:191-201`). |
| `src/game/input.ts` | `KeyI` → callback `onMarket` (`:71-80`), queue `marketQueued` + `takeMarket()`. |
| `src/net/client.ts` | `onMarketState` trong `NetHandlers` (`:37-47`), dispatch `market_state` (`:115-157`), `sendMarket(action, symbol, qty)` cạnh `sendCasino` (`:235`). |
| `src/main.ts` | Wire `onMarketState` → `game.handleMarketState` (`:28-53`). |
| `src/game/game.ts` | Construct `MarketUI` + callback đóng panel, mở/toggle phím `I`, `handleMarketState`, tự đóng khi chết/vào xe, dòng help `I · Chứng khoán`, gọi `sendMarket` từ UI. |
| `src/ui/market.ts` (mới) | Overlay bảng giá, nút Mua/Bán, chọn qty 1/5/10/tối đa, holdings + P/L, đồng hồ cổ tức, 20 điểm giá gần nhất. Pattern giống `casino.ts`/`taxi.ts`. |
| `src/styles.css` | `.market-*`: overlay, bảng, màu xanh tăng/đỏ giảm, thanh P/L; giữ nguyên layout HUD. |
| `src/game/audio.ts` | 2 cue ngắn: `order()` (ting+click) và `dividend()` (ting dài hơn); dùng trong `applyEvents` nhánh `notice` theo text `[Sàn]`. |
| `tests/market.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts` | Test manager, validator, integration 2 client; không sửa `city.version`. |
| `README.md`, `TASKS.md` | Controls `I`, architecture `server/market.ts`, danh sách hệ thống, dòng task mới. |

## Cơ chế gameplay chi tiết
1. **Chu kỳ giá (`tick`, mỗi 5 s)**: `next = price * (1 + ((base - price) / base) * 0.08 + (random() - 0.5) * 0.012)`; bước bị clamp ±2%, giá bị clamp `[0.5 * base, 2 * base]`, làm tròn 2 chữ số. `change` trong quote là `(price / base - 1) * 100`, làm tròn 2 chữ số. Dùng `this.random()` để test deterministic (inject được như RNG casino ở `tests/server.test.ts:1837-1848`). Lưu `market_prices` mỗi lần tick (6 số, ghi nhỏ).
2. **Impact**: `impact(kind)` tra hệ số (`bankHeist: -0.12`, `tune: +0.04`, `shop: +0.03`, `taxi: +0.03`, `casino: +0.04`, `delivery: +0.04`), bỏ qua nếu `now - lastImpact[kind] < 45 s`, nhân giá rồi clamp biên ±50%, lưu ngay. Mã bị ảnh hưởng: `VCB`, `LSC`, `AMMU`, `TAXI`, `CAS`, `ORE` theo thứ tự trên. Không phát tiền/RP/killfeed; chỉ notify trong phi vụ gốc là đủ.
3. **Lệnh mua**: `handleMarket` từ chối nếu `player.dead`, `player.vehicleId !== null`, `heists.isParticipant(player.id)`, hoặc `player.marketCooldownUntil > now`. Validate `symbol`/`qty` **lại trên server** (không tin client). `ask = ceil(price * (1 + 0.003) * qty)`; `charge(player, ask)` phải thành công mới ghi holdings: `shares += qty`, `cost += ask`, giới hạn `shares <= 200`. Đặt cooldown 2 s, notify `Đã mua 5 VCB · -$502`, đẩy `market_state`.
4. **Lệnh bán**: kiểm tra `shares >= qty`; `bid = floor(price * (1 - 0.003) * qty)`; `pnl = bid - round(qty * cost / shares)`; `shares -= qty`, `cost = round(cost * shares / oldShares)`, xóa row khi về 0; `awardMoney(player, bid)` (tự save). Không cho bán khi đang âm unlikely; notify kèm `+/-$pnl`.
5. **Cổ tức**: trong `tick`, nếu `now - lastDividendAt >= 300`, duyệt holdings, `payout = min(300, sum(shares * dividend))`, cộng bằng `awardMoney` cho từng player online có holdings, cập nhật `market_dividend_at = now` **trước** khi phát (tránh phát lại nếu crash giữa chừng). Người offline vẫn giữ cổ phiếu nhưng không nhận kỳ đó — số dư offline không bị "lãi chồng lãi" khi đứng yên.
6. **Đẩy state**: `tick` gọi `snapshotFor` cho từng player và gửi `market_state` qua `conn.send` mỗi 100 tick (5 s); `handleMarket` (`open`/lệnh) gửi ngay cho người đó. Client lưu `latestMarket`, `MarketUI.sync` nếu đang mở; nếu không mở thì HUD chỉ hiện toast từ `notice`, không mở panel tự động.
7. **Guard & anti-farm**: cooldown 2 s/lệnh; tối đa 20 cổ phiếu/lệnh, 200/mã; spread là chi phí giao dịch cho server; không short, không vay, không lệnh âm; impact có cooldown 45 s/mã; giá bị biên; cổ tức có trần; không RP; không giao dịch khi chết/trong xe/trong heist. Tổng hợp lại: lợi nhuận tối đa có ý nghĩa nhưng không in tiền — mọi lãi đều cần vốn ban đầu và thời gian.
8. **Reconnect/restart**: `addPlayer` không cần field mới (`money` đã có); `MarketManager` đọc holdings theo token từ SQLite khi mở/lệnh; giá đọc từ `meta`; mốc cổ tức đọc từ `meta`. Lệnh được xử lý đồng bộ trong 1 handler: trừ tiền → lưu → cập nhật holdings → gửi state; disconnect giữa chừng không tạo ra cổ phiếu "miễn phí" hay tiền âm.

## Thứ tự thực hiện
- [ ] **P1 — Shared config & protocol**:
  - `shared/config.ts`: `MARKET`, `MarketSymbol`, `PROTOCOL_VERSION = 12`.
  - `shared/protocol.ts`: message/state/types, union, validator `market`, `isValidMarketState`.
- [ ] **P2 — Persistence & server manager**:
  - `server/persistence.ts`: bảng `market_holdings`, get/save holdings, meta key cho giá + cổ tức.
  - Tạo `server/market.ts`: tick giá, impact, mua/bán, cổ tức, snapshot.
  - `server/room.ts`: `charge`, `handleMarket`, khởi tạo/tick manager, periodic push, hook impact; `server/gameServer.ts` case mới.
  - `server/heists.ts`, `server/casino.ts`, `server/missions.ts`: hook success (1 dòng mỗi nơi).
- [ ] **P3 — Client app**:
  - `src/game/input.ts`: `KeyI`; `src/net/client.ts`: handler + `sendMarket`; `src/main.ts` wire.
  - `src/ui/market.ts` + `src/styles.css`: overlay bảng giá, qty, holdings/P/L, cổ tức; `src/game/game.ts` toggle/gating/toast.
  - `src/game/audio.ts`: `order()`, `dividend()`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs` + chụp app `I` nếu thêm env.

## Test
- `tests/market.test.ts` (mới, clock/RNG giả + `ProfileStore(':memory:')`): giá tiến đúng công thức deterministic, clamp ±2%/tick và biên `[0.5b, 2b]`, hồi về base; `impact('bankHeist')` trừ đúng 12% `VCB` và bị chặn lần 2 trong 45 s; mua 5 `VCB` trừ đúng `ceil(ask*5)`, holdings/cost đúng, cooldown 2 s, qty > 20 bị từ chối; bán 3 cổ phiếu cộng đúng bid, P/L đúng, holdings giảm và cost được tính lại; bán hết xóa row; mua quá `$500` ban đầu hoặc quá 200 cổ phiếu bị từ chối không đổi tiền; cổ tức trả đúng `shares*dividend`, clamp `$300`, không trả lần 2 cùng kỳ; reload `ProfileStore` vẫn đọc được holdings/giá/mốc cổ tức.
- `tests/protocol.test.ts`: `parseClientMessage` chấp nhận `open`, `buy`/`sell` hợp lệ; từ chối symbol lạ, qty 0/âm/fractional/>20, action lạ; JSON round-trip `MarketStateMessage`; `isValidMarketState` chấp nhận holdings rỗng/cooldown 0, từ chối price âm/NaN/thiếu field.
- `tests/server.test.ts`: 2 client qua `TestClient`, gửi `{t:'market',action:'open'}` → nhận `market_state` với 6 quote; gửi `buy` → money giảm đúng, snapshot `self.money` cập nhật; client 2 gửi `buy` cùng mã → giá quote không đổi do client (chỉ server tick đổi); gửi `sell` → money tăng, holdings về 0; spam lệnh thứ 2 trong 2 s → `notice` cooldown, tiền giữ nguyên; disconnect/reconnect → holdings vẫn có trong state.
- `tests/city.test.ts` / `tests/protocol.test.ts`: `city.version` và `PROTOCOL_VERSION = 12` đúng fixture (không sửa generator). Không assert nội dung POI mới vì không có POI mới.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test.

## Cân bằng kinh tế
| Mã | Giá cơ sở | Cổ tức/cổ phiếu | Hook thế giới | Hệ số |
|---|---|---|---|---|
| `VCB` | $100 | $1 | Bank heist thành công | −12% |
| `LSC` | $80 | $2 | Nâng cấp xe tại LS Customs | +4% |
| `AMMU` | $90 | $1 | Mua súng/giáp/đạn | +3% |
| `TAXI` | $60 | $1 | Đi taxi | +3% |
| `CAS` | $110 | $3 | Đổi tiền lấy chip | +4% |
| `ORE` | $70 | $2 | Giao hàng hoàn thành | +4% |

| Hạng mục | Giá trị |
|---|---|
| Tiền bắt đầu | $500 (`PLAYER.startMoney`) → mua được ~5 cổ phiếu `VCB` |
| Spread | 0.3% mỗi chiều (ask/bid), làm tròn về số nguyên khi trừ/cộng |
| Phí ẩn | Không có phí cố định; spread là chi phí giao dịch |
| Giới hạn lệnh | 2 s cooldown, 1..20 cổ phiếu/lệnh, ≤ 200 cổ phiếu/mã |
| Biến động | ±0.6%/5 s + hồi về base, clamp ±2%/tick, cứng `[0.5×, 2×]` base |
| Cổ tức | Mỗi 300 s, trần $300/lượt/player |
| RP | 0 (cố ý: không tạo nguồn RP mới, tránh farm cấp độ) |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, chop shop `$99–$320`/lần, bank heist `$750–1200`/người. Sàn không phát tiền mới — nó **phân phối lại** và tạo rủi ro: mua `VCB` trước heist có thể lỗ 12% trong 5 s, trong khi bán đúng lúc thì lãi. Cổ tức $1–$3/cổ phiếu/5 phút là rất nhỏ so với phi vụ, nên đây là hoạt động dài hạn chứ không phải máy in tiền.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Tự pump giá bằng cách mua/mua súng lặp | Spread 3‰, impact 45 s/mã, biên ±50%, hồi về base; chi phí thật để đẩy giá cao hơn lợi ích có thể thu. |
| "Insider" lợi dụng chính phi vụ mình làm | Cố ý — đây là chất GTA; nhưng impact có cooldown, giá nằm trong biên, và phi vụ có cooldown riêng (`HEISTS.bankCooldownSec`). |
| Farm cổ tức bằng nhiều tài khoản/nhiều mã | Trần $300/lượt, cổ tức nhỏ, vốn ban đầu bị khóa trong holdings; không cộng RP. |
| Không nhận cổ tức khi offline → khiếu nại | Luật được ghi rõ trong UI ("cổ tức chỉ chi trả cho người online"); mốc lưu trong `meta`, không cộng dồn offline. |
| Client gửi giá/qty/pnl giả | Client chỉ gửi `action/symbol/qty`; mọi giá, tiền, P/L, cổ tức do server tính lại trong `order`. |
| Ghi DB trên hot path | 6 quote/5 s + holdings chỉ ghi trong lệnh; cùng tần suất với autosave/profile hiện có. |
| Mở app khi đang lái/heist/chết | Server guard ở `handleMarket`; client toggle bị chặn bởi `anyPanelOpen`/`self.dead`/`vehicleId`/heist state. |
| Va chạm phím `I` với UI khác | `I` chưa được dùng (`input.ts:71-86`); bindings cũ giữ nguyên. |
| Old client/server lệch | `market_state` lạ bị bỏ qua, `market` từ client cũ không tồn tại; bump `PROTOCOL_VERSION = 12` để tracking; không đụng `city.version` nên không mất nhà an toàn. |
| Xung đột với plan chop-shop/jail chưa merge | Chỉ dùng field/cooldown riêng trên `ServerPlayer`; nếu jail/chop-shop merge trước thì rebase phần khởi tạo manager, không đụng field của họ. |
| Crash giữa lúc trừ tiền và ghi holdings | Handler đồng bộ: `charge` (trừ + save) trước, ghi holdings ngay sau, rồi mới gửi state; profile SQLite là nguồn sự thật khi reconnect. |
| Giá bị "reset" sau restart server | Giá lưu trong `meta.market_prices`; nếu thiếu key (DB mới) thì dùng giá base. Không đọc file/client. |

## Definition of Done
- [ ] Nhấn `I` mở app với 6 mã, giá do server gửi; bảng cập nhật mỗi 5 s; không mở được khi chết/trong xe/trong heist.
- [ ] Mua/bán đúng ask/bid, trừ/cộng tiền đúng, holdings + giá vốn + P/L đúng, cooldown/qty/short/all guard chặn đúng.
- [ ] Bank heist/tune/shop/taxi/casino/delivery thành công → đúng mã tăng/giảm, có cooldown, không đổi tiền/RP từ impact.
- [ ] Cổ tức 5 phút/lần, trần $300, chỉ online; reconnect/restart giữ holdings/giá, không nhận lãi offline.
- [ ] Không POI mới, `city.version` không đổi (không mất safehouse), `PlayerRow`/`VehicleRow` không đổi, `PROTOCOL_VERSION = 12`.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
