# GTA-VN v24 — Tiệm Thời Trang & Tạo Hình (Style Studio: Outfit, Hair & Tattoo)

## Mục tiêu
Mọi người chơi hiện chỉ có một `skin` số nguyên chọn lúc tạo profile (`WelcomeMessage.profile.skin`, `SKIN_COLORS`, `LEVEL_SKIN_UNLOCKS` trong `shared/config.ts:757`) và **không thể đổi hay mua lại**; trên đống đảo NPC/người chơi khác nhau, nhận diện nhân vật vì thế rất nghèo. GTA Online thì có Ammu-Nation cho súng, LS Customs cho xe — và **cửa hàng quần áo / tiệm cắt tóc / tiệm xăm** cho chính nhân vật: mua trang phục, kiểu tóc, hình xăm rồi mang nó vào mọi phi vụ.

Plan này thêm một hệ thống duy nhất, **tạo hình nhân vật server-authoritative**:
- **4 khe trang bị** (`outfit`, `hair`, `tattoo`, `accent`) với 20 lựa chọn (16 item có giá + 4 item mặc định miễn phí), mua một lần rồi đổi miễn phí; mặc định luôn là lựa chọn 0.
- **Quầy đặt tại các landmark có sẵn** (`night_market` / `plaza` trong `city.landmarks`), không sinh POI mới → `city.version` không đổi, không mất nhà an toàn đã mua (`server/room.ts:493`).
- **`E` để mở bảng**, chọn item và bấm mua/đội; server kiểm tra tiền, cấp độ, quyền sở hữu, trừ tiền, lưu SQLite rồi broadcast event `{ k: 'style' }` để **mọi client thấy ngay diện mạo mới**.
- **Lưu theo profile** qua 2 cột mới trong bảng `players`, sống qua reconnect/restart; client join muộn nhận diện qua `RosterEntry.style`.
- **Không tạo tiền mới** (là money sink), không đụng vũ khí/xe/NPC/phi vụ/bounty/casino/jail/chop-shop.

## Phạm vi
- **Trong phạm vi**: config `STYLE` + 20 item, `shared/style.ts` (pack/unpack bitmask), 2 cột SQLite + migration, `StyleMessage`/`StyleStateMessage`/event `style`, `SelfSnapshot.style?`/`styleOwned?`, `RosterEntry.style?`, `GameRoom.handleStyle`, panel UI, áp lên `Humanoid`/`Character`, 2 cue audio, unit + integration test.
- **Ngoài phạm vi**: không thêm POI/danh lam/xe/vũ khí/NPC, không đổi `generateCity`/`generatePois`/`city.version`, không đổi physics hay AI, không thêm lệnh chat (dùng `E` + panel), không cho đổi tóc/xăm giữa chiến đấu (chỉ tại quầy), không cho tặng/bán lại item, không nhập ảnh/tattoo tùy biến (danh mục cố định), không can thiệp `PROTOCOL_VERSION` hay luật các plan đang mở.
- **Không trùng plan/PR hiện có**: `economy-shops-missions` là mua vũ khí/đồ hồi máu tại POI; `vehicle-tuning-nitro` là độ xe (engine/nitro/neon/armor) tại LS Customs; `reputation-progression` chỉ là nơi cắm RP (ở đây thêm 1 reason nhỏ); `weapon-mods-ammu-nation` độ súng; `space-parts-collectibles` / `hidden-packages-collectibles` là sưu tầm một lần; các plan kia đều không chạm vào diện mạo nhân vật. Style Studio là **money sink thẩm mỹ, nhìn thấy được trên người mọi player**.

## Trải nghiệm người chơi (luồng mua 1 item)
1. **Tìm quầy**: HUD prompt `[E] Tiệm Thời Trang · Chợ Đêm Trung Tâm` hiện khi đi bộ trong bán kính 4,5 m của quầy (quầy đặt tại landmark `night_market`/`plaza` gần hub nhất; minimap icon kẻ sọc).
2. **Mở bảng**: nhấn `E` → server gửi `style_state` gồm `money`, `owned` (bitmask), `equipped` (bitmask), bảng giá và tên quầy. Panel 4 tab hiện 20 ô: ô đã mua có nút `Đội`, ô chưa mua có giá `$...`, ô khóa cấp độ hiện `Cần cấp X`.
3. **Mua/đội**: bấm `Áo Khoác Ven Biển ($250)` → client gửi `{ t: 'style', slot: 'outfit', item: 2 }`. Server kiểm tra đang đứng gần quầy, còn sống, không trong xe/tù, đủ tiền, đủ cấp; trừ tiền, set bit sở hữu, equip luôn, lưu DB ngay, cộng `+20 RP`, gửi lại `style_state` + broadcast `{ k: 'style', id, slot, item }` + toast `Đã mua Áo Khoác Ven Biển · -$250`. Các nút "Đội" trên item đã có không trừ tiền.
4. **Thấy trên người**: avatar tự áp ngay (`Humanoid.applyStyle` đổi màu áo/quần, thêm tóc/hình xăm/sọc accent); người chơi khác nhận event hoặc `roster.style` lúc join và áp y hệt. Reconnect → `profile.styleOwned/styleEquipped` nạp lại, không mất đồ đã mua.

## Quyết định kiến trúc
- **Config & catalog (`shared/config.ts` + `shared/style.ts` mới)**:
  ```ts
  export const STYLE = {
    poiRadius: 4.5,
    shopCount: 4,
    /** Giá theo index trong từng slot; index 0 luôn miễn phí. */
    prices: {
      outfit: [0, 150, 250, 400, 600],
      hair: [0, 100, 150, 200],
      tattoo: [0, 250, 350, 500],
      accent: [0, 60, 60, 60, 90, 90, 90],
    },
    /** Cấp độ tối thiểu để mua item cùng index; mặc định 1. */
    unlockAt: {
      outfit: [1, 1, 2, 4, 8],
      hair: [1, 1, 3, 5],
      tattoo: [1, 3, 6, 10],
      accent: [1, 1, 1, 2, 3, 4, 5],
    },
    labels: { /* 20 tên tiếng Việt, cố định */ },
  } as const;
  export type StyleSlot = keyof typeof STYLE.prices;
  ```
  `shared/style.ts` chứa:
  ```ts
  export const STYLE_SLOTS: readonly StyleSlot[];
  export const STYLE_ITEM_COUNT: number;                 // 20
  export function itemIndex(slot: StyleSlot, global: number): number;
  export function globalIndex(slot: StyleSlot, index: number): number;
  export function packEquipped(parts: Record<StyleSlot, number>): number; // 10 bit
  export function unpackEquipped(bits: number): Record<StyleSlot, number>;
  export function isValidEquipped(bits: number, owned: number): boolean;
  export function isValidOwned(bits: number): boolean;
  export function styleCost(slot: StyleSlot, index: number): number;
  ```
  Layout bit: `owned` dùng 20 bit thấp (outfit 0–4, hair 5–8, tattoo 9–12, accent 13–19); `equipped` gồm outfit (3 bit), hair (2), tattoo (2), accent (3) = 10 bit. Tất cả helper là pure, test được độc lập; `unpackEquipped` clamp index về 0 nếu slot không hợp lệ hoặc chưa sở hữu.

- **Lưu trữ (`server/persistence.ts`)**: mở rộng `ProfileRow`/`StoredProfile` với `styleOwned`, `styleEquipped`. Thêm 2 nhánh vào `migrateColumns()` (`:200`) theo đúng pattern `armor`/`chips`:
  ```sql
  ALTER TABLE players ADD COLUMN style_owned INTEGER NOT NULL DEFAULT 1
  ALTER TABLE players ADD COLUMN style_equipped INTEGER NOT NULL DEFAULT 0
  ```
  `load()` clamp `styleOwned & VALID_OWNED_MASK`, `styleEquipped` qua `isValidEquipped(bits, owned)`; `insert`/`upsert` ghi 2 cột mới. Profile cũ tự động có mặc định (bit 0 = item miễn phí đã sở hữu). Không thêm bảng/phím khóa chính mới.

- **Quầy không đổi city**: `GameRoom` sinh danh sách quầy trong constructor từ `this.city.landmarks.filter(l => l.kind === 'night_market' || l.kind === 'plaza')`, lấy tối đa `STYLE.shopCount` bằng cách chọn điểm gần 4 `CLUSTER_HUBS` nhất (dùng chung pattern `pickNearestTo` của `shared/city/poi.ts`). Vị trí là tọa độ landmark có sẵn + `y`, không insert collider/POI → `city.version` giữ nguyên, mọi nhà an toàn đã mua còn nguyên. Client đọc cùng `getCity()` (`src/game/game.ts:322`) nên prompt/icon khớp server mà không cần gửi tọa độ qua mạng.
- **Server-authoritative (`server/room.ts`)**: thêm `styleOwned`, `styleEquipped` vào `ServerPlayer` (`:120`); `addPlayer` nạp từ profile, `profileOf`/`savePlayer`/`saveAll` ghi lại. `handleStyle(player, slot, item, bridge)`: guard `!dead`, `vehicleId === null`, `!jailed`, có quầy trong `poiRadius`; validate slot/item qua `shared/style.ts`; nếu đã có bit → chỉ equip; nếu chưa → kiểm tra `player.level >= unlockAt`, `player.money >= cost`, trừ tiền, set bit, `progression.award(player, 'stylePurchase', RP_REWARDS.stylePurchase, this)`, `save(player)` ngay, gửi `style_state`, đẩy `{ k: 'style', ... }` vào `events`. Không tin bất kỳ dữ liệu nào từ client ngoài `slot`/`item` (cả hai đã validate).

## Protocol
- **Không đổi `PROTOCOL_VERSION`**: mọi field mới đều optional/additive, nhánh `default` của `applyEvents` đã bỏ qua event lạ; tránh xung đột với plan jail/chop-shop đang mở dự kiến chiếm bước 11→12.
- Thêm `ClientMessage`:
  ```ts
  interface StyleMessage { t: 'style'; slot: StyleSlot; item: number }
  ```
  `parseClientMessage` validate `slot ∈ STYLE_SLOTS` và `item` integer `0..STYLE.prices[slot].length-1`, trả `invalid-style` nếu sai. Router `server/gameServer.ts:214` thêm `case 'style': room.handleStyle(player, message.slot, message.item); break;`.
- Thêm `ServerMessage` (gửi riêng khi mở quầy/sau khi mua):
  ```ts
  interface StyleStateMessage {
    t: 'style_state';
    shop: string;
    money: number;
    owned: number;
    equipped: number;
  }
  ```
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'style'; id: number; slot: StyleSlot; item: number; bought: boolean }
  ```
  Client dùng để đổi diện mạo người khác ngay; `bought` để toast khác nhau (`Đã mua` / `Đã đổi`).
- Thêm field optional: `SelfSnapshot.style?: number`, `SelfSnapshot.styleOwned?: number`, `RosterEntry.style?: number`. `WelcomeMessage.profile` giữ nguyên (`skin` vẫn là tone da gốc). Validator `isValidStyleState` (owned/equipped integer không âm, equipped đã unpack hợp lệ) và `isValidStyleMessage` chung parser.
- **Không đổi** `InputMessage`, `VehicleRow`, `PlayerRow`, `SnapshotMessage.p` — tránh đụng interpolation hiện có.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `STYLE`, `StyleSlot`, `RP_REWARDS.stylePurchase = 20`. |
| `shared/style.ts` (mới) | Catalog/index helper, `packEquipped`/`unpackEquipped`, validator, `styleCost`. |
| `shared/protocol.ts` | `StyleMessage`, `StyleStateMessage`, event `style`, 3 field optional, 2 validator, union cập nhật. |
| `server/persistence.ts` | 2 cột + migration + clamp load/upsert trong `StoredProfile`/`ProfileRow`. |
| `server/room.ts` | 2 field `ServerPlayer`; sinh quầy từ landmark; `handleStyle`; hook `addPlayer`/`profileOf`/`savePlayer`/`saveAll`; gửi `style_state`; đưa `style`/`styleOwned` vào `snapshotFor`; roster style. |
| `server/gameServer.ts` | Thêm `case 'style'` trong switch (` :214`). |
| `server/progression.ts` | 1 `RpReason` + `BASE_REWARDS.stylePurchase`. |
| `src/ui/style.ts` (mới), `src/ui/menu.ts`, `src/ui/hud.ts`, `src/styles.css` | Panel 4 tab, nút mua/đội, prompt `[E]`, icon quầy, style CSS. |
| `src/render/humanoid.ts`, `src/render/character.ts` | `applyStyle(bits)`: màu áo/quần, lưới tóc, miếng xăm, sọc accent; gọi lại khi đổi. |
| `src/net/interpolation.ts`, `src/game/game.ts` | Lưu `style` trong pose, áp khi nhận event/roster; mở panel từ `style_state`, gửi `StyleMessage`. |
| `src/render/minimap.ts`, `src/render/city.ts` | Icon quầy + vỏ bạt nhỏ tại landmark (không thêm collider). |
| `src/game/audio.ts` | 2 cue: `styleBuy()` và `styleEquip()`. |
| `tests/style.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test pack/unpack, handler, persistence, validator, quầy ổn định. |

## Cơ chế gameplay chi tiết
1. **Mở quầy**: `handleInteract` xét style counter **sau** heist/bounty/taxi nhưng **trước** POI thường (tránh nuốt `E` khi đang đứng cạnh cửa hàng); chỉ khi `!dead`, `vehicleId === null`, không bị giam. Gửi `StyleStateMessage` với state mới nhất từ `ServerPlayer`.
2. **Mua/đội**: nếu `owned & bit` → đổi `equipped` miễn phí, notify `Đã đội ...`; ngược lại kiểm tra level và money, trừ tiền, set bit, cộng 20 RP, `save(player)` ngay (không chờ autosave 30 s), notify + broadcast. Nếu item index 0 (mặc định) → luôn miễn phí, cho phép "cởi" về mặc định.
3. **Đồng bộ**: `self.style` mỗi snapshot (10 bit) + `self.styleOwned` để HUD hiển thị đúng nút; `roster[].style` khi join; event `style` khi đổi giữa phiên. Client lưu `style` theo player id trong pose cache và gọi `applyStyle` mỗi khi giá trị khác trước → không tạo lại mesh mọi tick.
4. **Reconnect/restart**: `profileOf`/`saveAll`/disconnect ghi 2 cột; `addPlayer` đọc + clamp; item đã mua giữ nguyên, item chưa mua không equip được. Level gate đọc từ `player.level` do `ProgressionManager` duy trì.
5. **Không đụng city**: quầy chỉ là landmark có sẵn + icon/canvas render; không POI, không `spaceIsFree`, không `PoiKind` mới → `city.version` và `generatePois` giữ nguyên (nhà an toàn/taxi/bounty không bị reset).

## Thứ tự thực hiện
- [ ] **P1 — Config, style helpers & protocol**:
  - `shared/config.ts`: `STYLE`, `StyleSlot`, `RP_REWARDS.stylePurchase`.
  - `shared/style.ts`: helper pack/unpack/validate/cost + catalog 20 item.
  - `shared/protocol.ts`: 2 message, event, 3 field optional, validator; test parser.
- [ ] **P2 — Persistence & room handler**:
  - `server/persistence.ts`: 2 cột + migration + clamp + upsert.
  - `server/progression.ts`: `stylePurchase` reason/BASE_REWARDS.
  - `server/room.ts`: field player, quầy từ landmark, `handleStyle`, hook save/load/snapshot/roster.
  - `server/gameServer.ts`: route `style`.
- [ ] **P3 — Client UI, render, minimap & audio**:
  - `src/ui/style.ts` (mới) + `menu`/`hud`/`styles.css`: bảng 4 tab, prompt, icon.
  - `src/render/humanoid.ts`, `src/render/character.ts`: `applyStyle`.
  - `src/net/interpolation.ts`, `src/game/game.ts`: pose style, event/roster, gửi `StyleMessage`.
  - `src/render/minimap.ts`, `src/render/city.ts`, `src/game/audio.ts`: icon/canvas/2 cue.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/style.test.ts` (mới): `packEquipped`/`unpackEquipped` roundtrip cho mọi tổ hợp 5×4×4×7; `isValidOwned` chặn bit ≥ 20; `isValidEquipped` reset slot chưa sở hữu về 0; `styleCost` trả đúng bảng; `handleStyle`: mua trừ đúng tiền + set bit + 20 RP + event `bought: true`, mua lại không trừ tiền, equip item đã có không trừ tiền, item index 0 cởi miễn phí; guard ngoài quầy/trong xe/đang chết/thiếu tiền/chưa đủ level không đổi state; persistence `:memory:` load/save giữ owned+equipped; event `style` broadcast tới client khác, roster joiner có `style`.
- `tests/protocol.test.ts`: parser chấp nhận `style` hợp lệ, từ chối slot lạ/item âm/item vượt range/`item` không phải số; `StyleStateMessage`/event validator chấp nhận `equipped = 0`, từ chối bitmask âm/NaN; các message cũ vẫn parse bình thường.
- `tests/city.test.ts`: số quầy = `min(shopCount, landmark phù hợp)`, tọa độ ổn định giữa 2 lần sinh, vẫn nằm trong `city.landmarks` (không tạo POI/collider mới), `city.version` không đổi khi thêm Style Studio.
- `tests/server.test.ts`: 2 client, client A đứng quầy gửi `interact` → nhận `style_state`; gửi `style` mua item → `money` giảm đúng, client B nhận event và pose style đổi; A disconnect/reconnect → giữ item; spam lệnh với item không hợp lệ → không đổi tiền, không crash server.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Áo (4 item) | `$150 / $250 / $400 / $600` |
| Tóc (3 item) | `$100 / $150 / $200` |
| Xăm (3 item) | `$250 / $350 / $500` |
| Accent (6 item) | `$60 / $60 / $60 / $90 / $90 / $90` |
| Tổng mua toàn bộ 16 item có giá | `$3.400` (≈ 1 nửa bank heist, hoặc ~12 cướp tiệm) |
| RP mỗi lần mua | `20` (bằng `tunePurchase`, thấp hơn mọi phi vụ) |
| Đổi qua item đã mua | `$0`, không giới hạn |
| Level gate | Item cao nhất: áo cấp 8, tóc cấp 5, xăm cấp 10, accent cấp 5 |

So sánh: neon xe `$120`, engine III `$500`, shotgun `$300`, bank heist `$3.000–$4.800/phi vụ`. Style Studio là money sink chậm, không tạo tiền, không trả lại tiền khi đổi — đúng chất cửa hàng thời trang GTA.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Thêm quầy làm reset nhà an toàn/xe đã mua | Không đụng `generatePois`/`city.version`; quầy là landmark có sẵn + render thuần. |
| Client gửi item/outfit tùy ý để ăn cắp hoặc equip item chưa mua | Parser validate slot/item; server tự tính giá, tự kiểm tra `owned` và `level`, không tin client. |
| Bitmask lỗi làm crash unpack | Dùng helper pure có clamp; clamp lúc load DB; test roundtrip mọi tổ hợp. |
| Spam `E`/`style` gửi lại state liên tục | Mua xong mới gửi state; item đã sở hữu chỉ equip, không trừ tiền; dùng chung rate limit message. |
| Đổi đồ giữa lúc đang bị bắt/heist/drive-by | Guard `dead`/`vehicleId`/`jailed` + chỉ chấp nhận tại quầy; không cho mở panel từ menu toàn cục. |
| Client cũ không hiểu event/message mới | Field optional, event nằm trong `ev` có nhánh `default`; không bump `PROTOCOL_VERSION` để tránh xung đột jail/chop-shop. |
| Người chơi join muộn không thấy đồ đã mua | `RosterEntry.style` trong `WelcomeMessage` + `self.style` mỗi snapshot. |
| Tạo lại mesh đồ mỗi tick gây lag | Pose cache lưu `style`, chỉ gọi `applyStyle` khi giá trị đổi; tái dùng material của `Humanoid` hiện có. |
| Profile cũ thiếu cột mới | `migrateColumns` thêm với DEFAULT (`style_owned = 1`, `style_equipped = 0`), load clamp về item 0. |
| Trùng với weapon-mods/tuning | Style chỉ sửa diện mạo nhân vật, không chạm `loadout`/`tuningFlags`/`WEAPONS`. |

## Definition of Done
- [ ] 4 quầy xuất hiện tại landmark có sẵn, `city.version` không đổi, prompt `[E]` đúng bán kính.
- [ ] Mua item trừ đúng tiền, cộng 20 RP, set bit sở hữu, lưu DB ngay; mua lại/đội lại không trừ tiền.
- [ ] Level gate và guard chết/trong xe/in tù/out-of-radius hoạt động; parser từ chối payload giả.
- [ ] Diện mạo cập nhật trên chính mình và người khác qua event `style`; joiner thấy qua `RosterEntry.style`.
- [ ] Reconnect/restart giữ nguyên đồ đã mua; profile cũ migration không lỗi.
- [ ] Panel 4 tab, minimap/icon, 2 cue audio hiển thị đúng; không làm tăng tick time.
- [ ] Toàn bộ test mới + cũ pass; `typecheck`, `test`, `build`, smoke test thành công.
