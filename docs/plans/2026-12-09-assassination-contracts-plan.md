# GTA-VN v19 — Hợp đồng Ám sát (Assassination Contracts)

## Mục tiêu
Thành phố hiện có hai dạng "săn người" nhưng đều không phải hợp đồng ám sát kiểu GTA: `bounty-hunting` là **người chơi treo thưởng cho người chơi khác** (escrow, minimap, hoàn tiền khi hết hạn), còn `missions`/`bank-heist` là cướp/giao hàng. NPC dân thường thì chỉ biết đi và bỏ chạy (`server/civilians.ts:59`). Thiếu một vòng lặp **nhận hợp đồng → tìm mục tiêu → nhận diện → hạ mục tiêu → tẩu thoát** với mục tiêu là NPC có vệ sĩ, trả thưởng theo độ khó.

Plan này thêm **một hệ thống duy nhất: hợp đồng ám sát NPC**:
- **Khởi tạo bằng lệnh chat `/hopdong`** (cùng pattern `/santlung`, `/huyheist`): không thêm POI, không đổi `generatePois`, không bump `city.version` — tránh xóa nhà an toàn đã mua (`server/room.ts:493`).
- **Mục tiêu là dân thường đã có**: server chọn một civilian ở hub xa người nhận hợp đồng, gắn vai trò `target` + 2–3 `guard`. Họ vẫn đi bằng `stepPlayer`, vẫn bắn/hit bằng `castShot`/`appendShotTargets` như mọi NPC, nên **không thêm loại entity, không sửa protocol entity**.
- **Ba giai đoạn**: `hunt` (đi tới gần mục tiêu, nhấn `E` để nhận diện — hiện marker tên) → `kill` (hạ đúng mục tiêu; vệ sĩ bắn lại, tiếng súng gây 1–2 sao như quy tắc hiện tại) → `escape` (rời khỏi hiện trường ≥ 120 m trong 120 s). Xong mới trả tiền + RP + broadcast.
- **Kỷ lục & chống farm**: `contractsDone` lưu trong `progression.counters` đã có; cooldown 180 s/người, trần 6 hợp đồng/giờ dùng `consumeHourly`, mục tiêu luôn sinh cách ≥ 300 m, từ chối khi đang có sao/có hợp đồng khác/trong heist/đang bị giam/trong xe.
- **Không thêm achievement/unlock, vũ khí, xe hay ClientMessage mới**: dùng `E` (`InteractMessage`) và lệnh chat có sẵn.

## Phạm vi
- **Trong phạm vi**: config `CONTRACTS`, 1 RP reason + 1 counter, 2 field optional trên `ServerCivilian`, 1 field optional `SelfSnapshot.contract?`, 1 cặp `GameEvent`, 1 `ContractManager` server-authoritative, 1 lệnh chat `/hopdong`, panel HUD + marker minimap/bản đồ, 2 cue âm thanh, unit + integration test.
- **Ngoài phạm vi**: không sinh POI/kind mới, không sửa `shared/city.ts` hay `generatePois`, không đổi `city.version`; không thêm `ClientMessage`/case message mới (chat dùng handler có sẵn, nhận diện dùng `E`); không thêm bảng/cột SQLite (dùng `progression.counters`); không thêm vũ khí/xe/achievement; không viết lại AI cảnh sát hay luật sao (chỉ gọi `addWanted`); không đổi luật bounty, casino, heist, jail, chop-shop đang mở.
- **Không trùng plan hiện có**: `bounty-hunting` là **PvP do người chơi treo tiền** và trả tiền cho người hạ — ở đây mục tiêu là NPC, không có người đặt/escrow, không broadcast danh tính thực của người nhận; `expanded-arsenal-grenades` chỉ định nghĩa vũ khí (ở đây chỉ gọi `handleShoot` có sẵn); `reputation-progression` là nguồn RP/counter (chỉ cắm reason); `living-city-vehicle-damage` và `gangs-safehouse` không đụng hàng; `busted-jail`/`chop-shop-hotwire` đang mở là hình phạt và bán xe — hợp đồng là nguồn thu nhập riêng, không chia POI hay cooldown. Cả hai plan mở đều chiếm bước protocol 11→12; plan này **không bump** `PROTOCOL_VERSION` để tránh xung đột.

## Trải nghiệm người chơi (luồng 1 hợp đồng)
1. **Nhận việc**: đang ở downtown, không có sao, không trong xe, không có hợp đồng → gõ `/hopdong`. Server chọn mục tiêu ở hub xa nhất (≥ 300 m), sinh thông báo riêng: `Hợp đồng #7 · Mục tiêu: Trùm chợ đêm · Cách 610 m · Thưởng $720 · 240 s`. Minimap hiện mũi tên mờ chỉ hướng (chưa rõ tên cho tới khi nhận diện).
2. **Nhận diện (`hunt`)**: người chơi đi tới trong 20 m của mục tiêu và nhấn `E`. Server kiểm tra tầm nhìn/cự ly, đặt tên thật + vòng đỏ quanh NPC trên HUD/minimap, chuyển sang `kill`, bắt đầu đếm 240 s. Nhầm `E` ở POI khác vẫn ưu tiên hợp đồng trước POI (`handleInteract` route sớm).
3. **Hạ mục tiêu (`kill`)**: 2–3 vệ sĩ đứng cạnh bắn lại (`castShot`, cùng cơ chế cảnh sát nhưng id âm civilian); bắn trúng dân thường/vệ sĩ → +1 sao, bắn trúng mục tiêu → +2 sao như quy tắc当前. Khi mục tiêu gục, server ghi `killedAt`, chuyển `escape`, gửi toast `Mục tiêu đã bị hạ · Rời hiện trường!`. Nếu mục tiêu chết do cảnh sát/xe/người khác → thất bại, không tiền.
4. **Tẩu thoát (`escape`)**: đi ≥ 120 m từ điểm hạ trong 120 s. HUD hiện đồng hồ + khoảng cách; tới ngưỡng → `$base + $6/100m + $90/vệ sĩ đã hạ`, trần `$1200`, cộng 180 RP, ghi `contractsDone`, broadcast `[Hợp đồng] <tên> đã hoàn thành "Trùm chợ đêm" · $720`. Có 2 cue: tiếng còi báo động lúc nhận diện, tiếng "ting" lúc nhận tiền.
5. **Thất bại**: hết giờ ở bất kỳ giai đoạn nào, người nhận bị hạ/bị bắt (nếu plan jail landed)/rời server, hoặc mục tiêu chết không phải do người nhận → hủy hợp đồng, cooldown vẫn áp dụng, không tiền, notify rõ lý do.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const CONTRACTS = {
    command: '/hopdong',
    minDistanceToTarget: 300,
    identifyRadius: 20,
    huntSec: 240,
    escapeSec: 120,
    escapeDistance: 120,
    guardMin: 2,
    guardMax: 3,
    guardHp: 90,
    guardDamage: 7,
    guardFireSec: 2.1,
    guardRange: 38,
    cooldownSec: 180,
    hourlyCap: 6,
    maxCash: 1200,
    baseCash: 480,
    cashPer100m: 60,
    guardCash: 90,
    wantedOnIdentify: 1,
    wantedOnKill: 2,
  } as const;
  ```
  Thêm `RP_REWARDS.contract = 180`, `RP_HOURLY_CAPS.contract = 6`. **Không bump `PROTOCOL_VERSION`**: field/event mới optional, client cũ rơi qua `default` của `applyEvents`.
- **NPC tái dùng (`server/civilians.ts`)**: thêm `contractRole?: 'target' | 'guard'` và `contractOwnerId?: number` vào `ServerCivilian` (mặc định `undefined`). `appendShotTargets`/`damageCivilian`/`rowsFor` **giữ nguyên mọi id âm vàCivilianRow** — mục tiêu/vệ sĩ vẫn là civilian nên client không cần row mới. `damageCivilian` sau khi ghi `dead = true` gọi optional `room.onContractNpcKilled?.(civ, attacker, now)` để manager cập nhật giai đoạn. Vệ sĩ dùng `skin` cố định (đồ đen) để phân biệt trong render; target có vòng đỏ vẽ từ `self.contract` (không đụng `CivilianRow`).
- **Counter (`shared/achievements.ts`)**: thêm `'contractsDone'` vào `AchievementMetric` (`:3`) — **không** thêm spec vào `ACHIEVEMENTS`, nên không mở achievement; chỉ là khóa trong bảng `progression.counters` (`server/persistence.ts:171`) đã lưu SQLite. Thêm `'contract'` vào `RpReason` + `BASE_REWARDS` (`server/progression.ts:24,71`) và `AntiFarmKey` (`:39`).
- **Manager server-authoritative (`server/contracts.ts` mới)**:
  ```ts
  export interface ContractRoomBridge {
    city: CityLayout;
    now(): number;
    random(): number;
    civilians: CivilianManager;
    players: Map<number, ServerPlayer>;
    events: GameEvent[];
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    addWanted(player: ServerPlayer, stars: number, increment: boolean): void;
    awardMoney(player: ServerPlayer, amount: number): void;
    consumeHourly(playerId: number, key: 'contract', now?: number): boolean;
    award(player: ServerPlayer, reason: 'contract', amount?: number): void;
    bump(player: ServerPlayer, metric: 'contractsDone', by?: number): void;
  }
  export class ContractManager {
    start(player: ServerPlayer, now: number, room: ContractRoomBridge): string;
    identify(player: ServerPlayer, now: number, room: ContractRoomBridge): boolean;
    onNpcKilled(civ: ServerCivilian, killer: ServerPlayer | null, now: number, room: ContractRoomBridge): void;
    handleInteract(player: ServerPlayer, now: number, room: ContractRoomBridge): boolean;
    tick(dt: number, now: number, room: ContractRoomBridge): void;
    snapshot(playerId: number, now: number): ContractSnapshot | null;
    onPlayerGone(playerId: number): void;
  }
  ```
  Mọi quyết định (chọn mục tiêu, tính tiền, cooldown, timeout, cách vệ sĩ bắn) nằm ở server; client chỉ gửi `/hopdong` và `E`. Manager không render, không đọc input thô.
- **Chat & interact**: `GameRoom.handleChat` (`server/room.ts:1768`) intercept `/hopdong` **trước** khi echo/broadcast (giữ nguyên pattern `BOUNTY_CHAT_COMMAND` ở `:1778`); `/hopdong huy` hủy hợp đồng đang chạy. `handleInteract` (`:1854`) gọi `contracts.handleInteract` **sau** jail/heist/bounty nhưng **trước** POI info, để `E` gần mục tiêu không bị POI kế bên chiếm. Không thêm case trong `server/gameServer.ts`.
- **Snapshot & scope**: `SelfSnapshot.contract` chỉ gửi cho chính người nhận (`snapshotFor`, `:2689`), không gửi cho 63 người còn lại — tránh lộ danh tính mục tiêu trước khi nhận diện. Kết quả/broadcast đi qua `GameEvent`, ai cũng thấy sau khi xong.

## Protocol
- Thêm vào `SelfSnapshot` (optional, client đọc `?? null`):
  ```ts
  interface ContractSnapshot {
    phase: 'hunt' | 'kill' | 'escape';
    targetId: number;          // id civilian (positive), dùng để vẽ vòng marker
    targetName: string;        // chỉ là "???" trong phase hunt
    x: number; z: number; y?: number;
    timeLeft: number;
    distance: number;          // tới mục tiêu (hunt/kill) hoặc tới hiện trường (escape)
    guardsLeft: number;
    reward: number;
    /** Lý do thất bại gần nhất, nếu có. */
    reason?: 'timeout' | 'target_lost' | 'contractor_down';
  }
  contract?: ContractSnapshot | null;
  ```
  `x/z` làm tròn 2 chữ số, `timeLeft/distance/reward` làm tròn số nguyên; `y?` để tương thích địa hình dốc.
- Thêm biến thể `GameEvent`:
  ```ts
  | { k: 'contract_done'; id: number; target: number; name: string; payout: number; rp: number }
  | { k: 'contract_failed'; id: number; reason: 'timeout' | 'target_lost' | 'contractor_down' }
  ```
  Dùng cho toast/broadcast/âm thanh; client cũ rơi qua `default`.
- Thêm `isValidContractSnapshot` dùng chung `isNum`, kiểm tra `phase` thuộc enum, `targetId >= 1`, `distance >= 0`, `timeLeft >= 0`, `reward >= 0`, `reason` thuộc enum. Cập nhật `tests/protocol.test.ts` theo pattern `isValidTaxiStateMessage` (`shared/protocol.ts:855`).
- **Không đổi** `ClientMessage`, `ServerMessage`, `InputMessage`, `CivilianRow`, `PlayerRow`, `WelcomeMessage` hay `PROTOCOL_VERSION`.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `CONTRACTS`; `RP_REWARDS.contract = 180`; `RP_HOURLY_CAPS.contract = 6`. |
| `shared/achievements.ts` | Thêm `'contractsDone'` vào `AchievementMetric` (không spec). |
| `shared/protocol.ts` | `ContractSnapshot`, `SelfSnapshot.contract?`, 2 event, `isValidContractSnapshot`. |
| `server/contracts.ts` (mới) | `ContractManager`: `start/identify/onNpcKilled/handleInteract/tick/snapshot/onPlayerGone`; chọn mục tiêu, vệ sĩ, tính tiền, cooldown/giờ, timeout. |
| `server/civilians.ts` | 2 field optional trên `ServerCivilian`; hook `onContractNpcKilled` trong `damageCivilian` lúc chết; giữ nguyên `rowsFor`/shot id. |
| `server/progression.ts` | `'contract'` trong `RpReason`/`BASE_REWARDS`/`AntiFarmKey`. |
| `server/room.ts` | Khởi tạo manager; intercept `/hopdong` + `/hopdong huy` trong `handleChat` (`:1768`); `E` nhận diện trong `handleInteract` (`:1854`); implement bridge (`onContractNpcKilled`, `consumeHourly`, `award`, `bump`); hook `tick` (`:2229`), `killPlayer`, `removePlayer`, `snapshotFor` (`:2689`). |
| `server/gameServer.ts` | Không đổi (case `chat`/`interact` đã có); chỉ kiểm tra 2 event mới được gửi như các event khác. |
| `src/game/game.ts` | Gõ lệnh qua `sendChat` có sẵn; đọc `self.contract` → HUD/map; xử lý 2 event (toast/killfeed kiểu sự kiện + audio). |
| `src/ui/hud.ts`, `src/styles.css` | Panel hợp đồng (giai đoạn, tên mục tiêu sau nhận diện, đồng hồ, khoảng cách, số vệ sĩ, thưởng), prompt `[E] Nhận diện mục tiêu`, toast thưởng/thất bại. |
| `src/render/minimap.ts`, `src/ui/map.ts` | Mũi tên chỉ hướng tới mục tiêu (mờ trước nhận diện, đỏ sau), vòng hiện trường lúc escape; bản đồ `M` hiện tên/kỷ lục hợp đồng. |
| `src/game/audio.ts` | 2 cue: `contractAlert()` (còi ngắn lúc nhận diện) và `contractPaid()` (ting tiền). |
| `tests/contracts.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/city.test.ts` | Test manager/validator/integration; khóa `city.version`. |

## Cơ chế gameplay chi tiết
1. **Start (`/hopdong`, `handleChat`)**: từ chối nếu `player.dead`, `player.vehicleId !== null`, `wanted > 0`, `jailedUntil > now` (nếu plan jail landed), đang trong heist/mission/bounty/contract khác, hoặc cooldown chưa hết. Chọn hub xa nhất từ `DISTRICTS`/POI đã có sao cho `dist >= CONTRACTS.minDistanceToTarget`; chọn civilian còn sống gần hub đó, gán `contractRole = 'target'`, `contractOwnerId = player.id`; chọn 2–3 civilian khác trong 25 m làm `guard`, đặt `hp = guardHp`, `skin` đồ đen. Lưu contract `{ playerId, targetId, guardIds, phase: 'hunt', startedAt, reward, cooldownUntil }`. **Không** gọi `consumeHourly` lúc start (chỉ trừ khi hoàn thành).
2. **Nhận diện (`E`, `handleInteract`)**: trong `identifyRadius`, sau kiểm tra `now < startedAt + huntSec` → `targetName` lộ ra, `phase = 'kill'`, `addWanted(player, wantedOnIdentify, false)`, `notify` + `contractAlert()`; vệ sĩ bắt đầu đuổi/bắn trong `tick` bằng `castShot` (dùng cùng origin/dir helpers như `server/police.ts:572`), mỗi `guardFireSec` một phát, trúng player → `this.damage(...)`. Ngoài tầm → `notice` "Lại gần mục tiêu hơn", không đổi phase.
3. **Hạ mục tiêu**: `onContractNpcKilled` được gọi từ `damageCivilian` (`server/civilians.ts:226`). Chỉ `attacker?.id === contract.playerId` mới tính thắng; nếu `civ.contractRole === 'guard'` thì chỉ giảm `guardsLeft` (vẫn cộng `guardCash` vào `reward` khi chốt); nếu `target` thì `phase = 'escape'`, `escapeFrom = {x,z}`, `killedAt = now`, `addWanted(player, wantedOnKill, false)`. Mục tiêu chết do xe/cảnh sát/người khác (`attacker === null` hoặc id khác) → `fail('target_lost')`.
4. **Escape & chốt**: mỗi tick, nếu `hypot(player.move.x - escapeFrom.x, ...) >= escapeDistance` trước `killedAt + escapeSec` → `consumeHourly(player.id, 'contract', now)`; nếu còn hạn thì `awardMoney`, `progression.award(player,'contract',180,this)`, `bump('contractsDone')`, `flushPlayer`, broadcast `contract_done`, đặt cooldown `now + 180`. Nếu `consumeHourly` chặn → `fail('timeout')` với notify "Đã quá hạn hợp đồng trong giờ này" (không tiền). Hết `escapeSec` → `fail('timeout')`.
5. **Dọn dẹp**: `tick` xử lý mọi hợp đồng đang chạy (kể cả chủ offline bị `removePlayer` gọi `onPlayerGone` → hủy không phạt); `killPlayer`/jail gọi `fail('contractor_down')`; giải phóng `contractRole`/`contractOwnerId` trên NPC (hoặc để chúng tự despawn theo `CIVILIANS.despawnDeadSec`/despawn khoảng cách như cũ). Mỗi player có **tối đa 1** hợp đồng; tổng hợp đồng toàn server bị chặn bởi hourly cap trên từng người, không cần global cap.
6. **Phản hồi client**: `self.contract` → panel/minimap (tên `???` trước nhận diện, marker đỏ sau); `contract_done` → toast + broadcast + `contractPaid()`; `contract_failed` → toast tone `bad`; client **không** tự tính tiền/cooldown/tên mục tiêu. `/hopdong` chỉ gửi chuỗi chat, server parse.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, metric & protocol**:
  - `shared/config.ts`: `CONTRACTS`, `RP_REWARDS.contract`, `RP_HOURLY_CAPS.contract`.
  - `shared/achievements.ts`: `'contractsDone'`.
  - `shared/protocol.ts`: `ContractSnapshot`, `SelfSnapshot.contract?`, 2 event, `isValidContractSnapshot`.
- [ ] **P2 — Server manager & room integration**:
  - Tạo `server/contracts.ts`: vòng đời `hunt → kill → escape`, chọn mục tiêu/vệ sĩ, fired shots, payout, cooldown, timeout.
  - `server/civilians.ts`: field role/owner + hook lúc chết.
  - `server/progression.ts`: reason `'contract'`.
  - `server/room.ts`: chat/interact/tick/kill/remove hooks, bridge, `snapshotFor`.
- [ ] **P3 — Client HUD, map & audio**:
  - `src/game/game.ts`: panel từ `self.contract`, event toast/killfeed, `/hopdong` qua `sendChat`.
  - `src/ui/hud.ts` + `src/styles.css`: panel + prompt + toast.
  - `src/render/minimap.ts`, `src/ui/map.ts`, `src/game/audio.ts`: marker, mũi tên, 2 cue.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/contracts.test.ts` (mới, clock giả + bridge stub + civilian giả): start từ chối khi có sao/trong xe/cooldown/trong heist; mục tiêu luôn cách ≥ 300 m; 2–3 vệ sĩ được gắn; `E` ngoài 20 m không đổi phase, trong 20 m → `kill` + 1 sao + tên lộ ra; hạ mục tiêu bởi đúng người → `escape`, bởi người khác/xe/cảnh sát → `target_lost`; hạ vệ sĩ tăng `reward` đúng `$90` mỗi người; chốt escape đúng `$480 + $60/100m + $90×guards`, trần `$1200`, RP 180; hết 240 s ở `hunt`, hết 120 s ở `escape` → `timeout`; cú thứ 2 trong 180 s → từ chối; cú thứ 7 trong cùng giờ → `timeout` không tiền; `contractsDone` tăng đúng 1; disconnect/kill hủy hợp đồng không tiền; NPC cũ được thả role khi hủy.
- `tests/protocol.test.ts`: `isValidContractSnapshot` chấp nhận `targetName = '???'`, `y` thiếu, `timeLeft = 0`; từ chối NaN/số âm/phase lạ/reason lạ/thiếu field; `parseClientMessage` vẫn chấp nhận `chat` như cũ.
- `tests/server.test.ts`: 2 client, client 1 gõ `/hopdong` (không echo vào chat thường), snapshot `self.contract` chỉ có ở client 1; đặt civilian mục tiêu/vệ sĩ gần client 1 bằng API room, gửi `interact` → phase `kill`; bắn hạ mục tiêu → `escape`; đi xa 120 m → `contract_done`, money/RP chỉ tăng ở client 1; client 2 thử `E` → không nhận hợp đồng.
- `tests/city.test.ts`: `city.version` không đổi (không sửa `generatePois`/POI).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Thưởng base | `$480` + `$60/100 m` quãng đường lúc hạ + `$90/vệ sĩ`, trần `$1200` |
| RP | `180` (bằng cướp tiệm, thấp hơn bank heist 900) |
| Cooldown | `180 s`/người; trần `6` hợp đồng/giờ |
| Thời hạn | `240 s` tìm + nhận diện, `120 s` tẩu thoát |
| Rủi ro | +1 sao lúc nhận diện, +2 sao lúc hạ mục tiêu; vệ sĩ bắn lại (7 dmg/2.1 s) |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, bounty do người chơi đặt tùy số tiền treo, bank heist `$3000–$4800`/phi vụ 4 người. Contract cho `$480–$1200` cho 1 người nhưng tốn 2–6 phút, đi xa ≥ 300 m, đối mặt vệ sĩ và 2–3 sao — cao hơn phi vụ nhỏ, thấp rõ rệt heist có tổ chức.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Sửa POI làm đổi `city.version`, mất nhà an toàn | Dùng lệnh chat + civilian có sẵn; **không** gọi `generatePois`; có test khóa `city.version`. |
| Nhầm contract NPC với dân thường khi bắn | Vẫn là civilian, dùng chung `appendShotTargets`/`damageCivilian` với id âm `CIVILIAN_ID_OFFSET`; chỉ khác `contractRole` ⇒ không đổi protocol hit. |
| Mục tiêu chết oan do xe traffic/cảnh sát | `onNpcKilled` chỉ chốt thắng khi `attacker.id === contract.playerId`; mọi nguồn khác → `target_lost`. |
| Client gõ `/hopdong` liên tục để farm | Cooldown 180 s + `consumeHourly('contract')` 6/giờ, chỉ consume lúc chốt; `handleChat` intercept trước broadcast. |
| Spawn mục tiêu ngay cạnh người chơi | Chọn hub có `dist >= 300 m`; nếu không còn hub hợp lệ → từ chối start với notify rõ. |
| Bắn vệ sĩ nhưng coi như hạ mục tiêu | Phân biệt `contractRole === 'target' | 'guard'`; guards chỉ cộng `$90` vào reward. |
| Đổi tên/giai đoạn do client tự gửi | Không có ClientMessage mới; mọi giá trị (`targetName`, `phase`, `reward`, `timeLeft`) do server ghi vào snapshot. |
| Reconnect/disconnect giữa hợp đồng | `onPlayerGone` hủy không phạt; cooldown ngắn nằm trong `ServerPlayer`, hourly cap nằm ở `progression` đã lưu SQLite. |
| Bị bắt/bị bắn chết giữa hợp đồng | `killPlayer` (và jail nếu landed) gọi `fail('contractor_down')`; không broadcast kết quả, không RP. |
| Vệ sĩ bắn cảnh sát/dân khác gây lộ luật sao | Vệ sĩ chỉ bắn người nhận hợp đồng và chỉ khi trong `guardRange` + nhìn thấy; dùng `castShot` với shooter id âm civilian, không gọi `addWanted` cho nạn nhân khác. |
| Client cũ không hiểu field/event mới | `contract?` optional (`?? null`), event nằm trong `GameEvent[]` có `default`; không bump protocol để tránh xung đột với jail/chop-shop. |
| Payload tăng khi có nhiều hợp đồng | `self.contract` chỉ gửi cho chính người nhận; mục tiêu/vệ sĩ đi trong `CivilianRow` có sẵn; event gửi 1 lần lúc chốt. |

## Definition of Done
- [ ] `/hopdong` nhận hợp đồng NPC ở hub xa, không echo vào chat thường, không đổi POI/`city.version`.
- [ ] `E` nhận diện đúng mục tiêu trong 20 m → lộ tên + marker, +1 sao; hạ đúng mục tiêu → +2 sao và sang escape.
- [ ] Hạ bởi người khác / hết giờ / bị bắt → thất bại, không tiền, notify đúng lý do.
- [ ] Escape đúng quãng đường trong hạn → tiền/RP cộng đúng, `contractsDone` tăng, broadcast `contract_done`.
- [ ] Cooldown 180 s và trần 6 cú/giờ chặn farm; snapshot chỉ gửi cho người nhận.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
