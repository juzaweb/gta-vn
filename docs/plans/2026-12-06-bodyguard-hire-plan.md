# GTA-VN v25 — Thuê Vệ sĩ (Bodyguard Hire)

## Mục tiêu
GTA luôn cho người chơi thuê đồng minh NPC đi cùng: vệ sĩ che chở, bắn trả và tạo cảm giác "có người làm cùng" mà không cần người thật. GTA-VN hiện có băng đảng (`[TAG]`, `/g`, miễn friendly-fire) và nhà an toàn (hồi máu, garage, hồi sinh) nhưng **đồng minh luôn là người chơi khác**: đi một mình, đang bị truy nã hoặc bị treo thưởng thì không có cách nào có người che chở. Đây là một khoảng trống rõ rệt của vòng lặp GTA sandbox.

Plan này thêm **một hệ thống duy nhất: thuê vệ sĩ NPC**:
- Thuê 1–2 vệ sĩ trong 120 s với `$500` (thắng lợi 0, cooldown 180 s) qua bảng điều khiển băng đảng/phím `B` — không thêm POI, không thêm phím, không chiếm luồng `E` của safehouse/heist/chop-shop.
- Vệ sĩ đi theo chủ, xếp đội hình sau lưng, tự bắn trả người chơi vừa gây sát thương cho chủ và cảnh sát đang đuổi chủ; không bắn đồng đội cùng băng, không bắn chủ, không nhận tiền thưởng.
- Vệ sĩ có HP, có thể bị bắn hạ (id âm riêng), tự hết hạn khi hết hợp đồng/chủ disconnect/cách quá xa.
- Server-authoritative: AI, mục tiêu, độ chính xác, HP, thời hạn và cooldown nằm hoàn toàn ở server; client chỉ gửi `hire`/`dismiss` và hiển thị dữ liệu snapshot.

## Phạm vi
- **Trong phạm vi**: config `BODYGUARD`; 1 client message `bodyguard` (2 action), 1 `BodyguardRow` optional trong snapshot, 1 optional field `self.bodyguards`, 2 `GameEvent` variant, validator; `BodyguardManager` server-authoritative với AI đi theo/bắn trả, hook vào `room.damage`/hit bucketing; UI bảng gang + HUD + humanoid + interpolation + audio; unit + integration test.
- **Ngoài phạm vi**: không sinh POI hay đổi `generatePois`/`city.version` (không mất nhà an toàn đã mua — `server/room.ts:493`); không đổi AI/SAO cảnh sát (`server/police.ts` giữ nguyên), không đổi luật bounty/casino/heist/taxi/chop-shop/jail; không đổi vũ khí/xe hay bảng `WEAPONS`; không thuê vệ sĩ cho người khác, không chuyển nhượng, không lưu vệ sĩ vào SQLite (hợp đồng là trạng thái phiên, tiền trả được lưu ngay); không thêm achievement/level unlock; **không bump `PROTOCOL_VERSION`** (field/row/event đều optional, client cũ rơi qua nhánh `default`; tránh xung đột với plan stock-market đang mở chiếm bước 11→12).
- **Không trùng plan hiện có**: `gangs-safehouse` định nghĩa băng đảng và nhà an toàn (ở đây chỉ dùng lại `isSameGang`/panel, không mua nhà hay đổi luật băng); `wanted-police` định nghĩa sao và cảnh sát (ở đây chỉ đọc mục tiêu của cop, không đụng AI); `bounty-hunting` là PvP treo thưởng (vệ sĩ không nhận/không chia tiền thưởng); `expanded-arsenal-grenades` định nghĩa súng và hit-scan (ở đây chỉ gọi lại `castShot`/`damageFromCop`); `busted-jail` và `chop-shop-hotwire` đang mở — không đụng flag, sao, `E`, xe hay POI của chúng. Các plan remote (`ambulance-vigilante`, `rampage-challenge`, `weapon-mods-ammu-nation`, `style-studio-clothing`) là NPC/phi vụ/thẩm mỹ khác; không ai chạm vào đồng minh NPC đi theo người chơi.

## Trải nghiệm người chơi (luồng 1 lần thuê)
1. **Thuê**: đang trên mặt đất, không trong heist/chết, nhấn `B` mở bảng băng đảng, bấm "Thuê vệ sĩ · $500". Server trừ tiền, lưu profile ngay, sinh 1–2 vệ sĩ cạnh chủ với hợp đồng 120 s, đẩy event `bodyguard_hire` + toast.
2. **Đi cùng**: hai vệ sĩ mặc bộ vest đen/tai nghe đi lệch sau chủ 2–3 m, tăng tốc khi bị bỏ lại hơn 12 m. Tên hiện khi lại gần; HUD góc trên hiện `Vệ sĩ 2 · 01:54`.
3. **Bắn trả**: một người chơi khác bắn chủ → trong 12 s người đó trở thành mục tiêu; vệ sĩ tiếp cận tới 8–14 m, có tầm nhìn thì bắn SMG với spread cố định. Cảnh sát đang đuổi chủ (khi có sao) cũng bị nhắm nếu trong tầm 35 m. Vệ sĩ cùng băng đảng/chủ không bao giờ bị nhắm.
4. **Bị hạ**: vệ sĩ có 90 HP, có thể trúng đạn và chết; event `bodyguard_down` hiện toast "Vệ sĩ bị hạ", xác biến mất sau 5 s và không respawn trong hợp đồng đó.
5. **Hết hạn/sa thải**: sau 120 s vệ sĩ tự rời đi kèm thông báo; bấm "Sa thải" trong panel giải tán ngay (không hoàn tiền, cooldown vẫn chạy). Cooldown 180 s tính từ lúc thuê; thuê lại sớm hơn → `notice` kèm số giây còn lại. Chủ disconnect → vệ sĩ biến mất, không lưu qua reconnect.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**, đặt cạnh `POLICE`/`CIVILIANS` (`:498-546`):
  ```ts
  export const BODYGUARD = {
    hireCost: 500,
    durationSec: 120,
    cooldownSec: 180,
    maxPerPlayer: 2,
    maxGlobal: 32,
    maxRows: 8,
    maxHealth: 90,
    walkSpeed: 5.2,
    sprintSpeed: 7,
    followRadius: 12,
    formationSpread: 2.2,
    sightRadius: 42,
    engageRadius: 35,
    standOffMin: 8,
    standOffMax: 14,
    fireInterval: 0.6,
    weapon: 'smg' as const,
    aiSpread: 0.07,
    aggroSec: 12,
    lostOwnerDist: 80,
    despawnDeadSec: 5,
  } as const;
  ```
  Dùng `PLAYER_FLAG` hiện có (`:761-769`) cho cờ `moving`/`sprinting`/`dead` trên row; `WEAPONS[BODYGUARD.weapon].index` để client vẽ súng. **Không bump `PROTOCOL_VERSION`**: mọi field mới optional, row nằm trong section optional, event đi trong mảng `ev` có nhánh `default`.
- **Không lưu DB**: chỉ `$500` trừ qua `player.money` + `savePlayer(player)` ngay trong handler (pattern casino `server/casino.ts:166-192`). Hợp đồng, HP và cooldown là state server-process; `ServerPlayer.bodyguardCooldownUntil` chỉ sống trong phiên, không vào `StoredProfile`.
- **Manager server-authoritative (`server/bodyguards.ts` mới)**, mô phỏng cấu trúc `server/police.ts:25-58` / `server/civilians.ts:19-51`:
  ```ts
  export interface ServerGuard {
    id: number;
    ownerId: number;
    move: PlayerMoveState;
    hp: number;
    dead: boolean;
    deadAt: number;
    expiresAt: number;
    targetId: number | null;
    nextFire: number;
    slot: number;
  }
  export type HireError = 'dead' | 'in-vehicle' | 'in-heist' | 'cooldown' | 'poor' | 'max' | 'global';

  export interface BodyguardRoomBridge {
    now(): number;
    random(): number;
    city: CityLayout;
    terrain: TerrainData;
    world: StepWorld;
    players: Map<number, ServerPlayer>;
    police: PoliceManager;
    events: GameEvent[];
    isSameGang(a: ServerPlayer, b: ServerPlayer): boolean;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    savePlayer(player: ServerPlayer): void;
    damageFromBodyguard(guardId: number, victim: ServerPlayer, amount: number, weapon: number): void;
  }

  export class BodyguardManager {
    readonly guards = new Map<number, ServerGuard>();
    hire(owner: ServerPlayer, now: number, room: BodyguardRoomBridge): HireError | null;
    dismiss(owner: ServerPlayer, now: number, room: BodyguardRoomBridge): void;
    noteAggression(attackerId: number, victimId: number, now: number): void;
    tick(dt: number, now: number, room: BodyguardRoomBridge): void;
    rowsFor(px: number, pz: number): BodyguardRow[];
    statusFor(ownerId: number, now: number): BodyguardStatus | null;
    appendShotTargets(out: ShotTarget[]): void;
    damageGuard(guardId: number, amount: number, shooterId: number, now: number, room: BodyguardRoomBridge): void;
    removeOwner(ownerId: number): void;
  }
  ```
  Manager giữ `aggro: Map<victimId, Map<attackerId, expiresAt>>`, `cooldowns`, `nextId`, `rowCandidates`; injectable `now`/`random` (`room.now`/`room.random`, lưu ý draw đầu tiên của room dùng cho weather — test phải seed lại như `tests/server.test.ts:1830`). Không import `room.ts` để tránh vòng lặp.
- **ID âm riêng**: `BODYGUARD_ID_OFFSET = 20000`; guard là target `-(20000 + guard.id)` trong `castShot`, tách biệt cops (`-id`) và civilians (`-(10000 + id)`). `positionOf`/`nameOf` trong `game.ts:1746-1769` và hit bucketing trong `room.ts:1285-1337` phải nhận thêm namespace này.
- **Panel dùng lại bảng gang**: thêm 2 nút + 1 dòng trạng thái vào `GangUI` (`src/ui/gang.ts:58-71`), callback `onHire`/`onDismiss` (`:4-10`), gọi `net.sendBodyguard(...)`. Không thêm phím mới (`B` đã mở panel, `Escape`/`B` đóng), không thêm POI; `E` tại safehouse vẫn là nghỉ ngơi như cũ.

## Protocol
- Thêm client message vào union `ClientMessage` (`shared/protocol.ts:167`):
  ```ts
  export type BodyguardAction = 'hire' | 'dismiss';
  export interface BodyguardMessage { t: 'bodyguard'; action: BodyguardAction; }
  ```
  `parseClientMessage` case `'bodyguard'` (`shared/protocol.ts:600`): chỉ chấp nhận `action ∈ {'hire','dismiss'}`, mọi field khác/sai kiểu → `{ ok: false, error: 'invalid-bodyguard' }`. Không có tham số do client chọn (số lượng, vị trí, mục tiêu, HP).
- Thêm row + section optional vào snapshot:
  ```ts
  /** [id, x, y, z, yaw, hp, weaponIndex, flags] — giống PoliceRow. */
  export type BodyguardRow = [number, number, number, number, number, number, number, number];
  export interface BodyguardStatus { count: number; expiresIn: number; cooldown: number; }
  ```
  `SnapshotMessage.bodyguards?: BodyguardRow[]` (`shared/protocol.ts:455`); `SelfSnapshot.bodyguards?: BodyguardStatus | null` (`:287`, client đọc `?? null`/`?? 0`). Server chỉ gửi row trong `INTEREST_RADIUS`, tối đa `BODYGUARD.maxRows = 8` — payload tăng ≤ ~250 B/client.
- Thêm `GameEvent` (`shared/protocol.ts:431`):
  ```ts
  | { k: 'bodyguard_hire'; id: number; count: number; duration: number }
  | { k: 'bodyguard_down'; id: number; guard: number }
  ```
  Dùng cho toast/âm thanh; không broadcast chat, không đưa vào killfeed.
- **Không đổi** `InputMessage`, `InteractMessage`, `PLAYER_FLAG`, `PlayerRow`, `VehicleRow`, `GangStateMessage`, `WelcomeMessage` hay `PROTOCOL_VERSION` (đang `11`). Validator mới `isValidBodyguardStatus` dùng `isInt`/`inRange` sẵn có (`shared/protocol.ts:575`) để test guard/row, theo pattern `isValidTaxiStateMessage` (`:855`).

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `BODYGUARD`, `BODYGUARD_ID_OFFSET`; không bump version. |
| `shared/protocol.ts` | `BodyguardMessage`, `BodyguardRow`, `BodyguardStatus`, parse case, 2 event, `isValidBodyguardStatus`. |
| `server/bodyguards.ts` (mới) | `BodyguardManager`: `hire/dismiss/noteAggression/tick/rowsFor/statusFor/appendShotTargets/damageGuard/removeOwner`, AI đi theo + bắn trả, aggro, cooldown, despawn. |
| `server/room.ts` | `ServerPlayer.bodyguardCooldownUntil`; manager field `:214` + khởi tạo trong constructor `:249`; teardown trong `removePlayer` `:402`; `handleBodyguard` + map `HireError` → `notice`; hook `noteAggression` trong `damage` `:1596`; hit bucketing cho id `-(20000+n)` trong `handleShoot` `:1285`; `damageFromBodyguard` cạnh `damageFromCop` `:1615`; hook `tick` `:2219`; `rowsFor`/`statusFor` vào `snapshotFor` `:2821`. |
| `server/gameServer.ts` | Dispatch case `'bodyguard'` → `room.handleBodyguard` trong switch hiện có (`:214`). |
| `src/net/client.ts` | `sendBodyguard(action)` cạnh `sendGang` (`:227`), không cần handler push mới (trạng thái đi qua snapshot + `GameEvent`). |
| `src/ui/gang.ts`, `src/styles.css` | 2 nút Thuê/Sa thải + dòng trạng thái, `GangCallbacks.onHire/onDismiss`, `sync` nhận `status`; CSS `.gang-*` (`:1711`). |
| `src/game/game.ts` | `bodyguardVisuals` map `:129`, dọn trong `handleWelcome`/`dispose`, `syncBodyguards` theo mẫu `syncPolice` `:1151`, map negative id trong `positionOf`/`nameOf` `:1746`, consume 2 event mới, đưa status vào `hud.update` `:1458`, mở rộng `anyPanelOpen` `:1137` (panel là gang panel, đã có). |
| `src/net/interpolation.ts` | `SnapshotView.bodyguards`, `BodyguardPose`, `bodyguardPose`, `sampleBodyguard` clone từ `samplePolice` `:276`; `push` đọc `message.bodyguards ?? []` `:136`. |
| `src/render/humanoid.ts` | `setBodyguard()` (`:143`, vest đen + tai nghe) cạnh `setPolice()`; dùng lại `setWeapon`/`setNameVisible`/`setDead`. |
| `src/ui/hud.ts` | Chip `Vệ sĩ N · mm:ss` cạnh `gangTagEl` `:222`, toast thuê/hạ/cooldown. |
| `src/game/audio.ts` | 1 cue `bodyguardHire()` bằng `tone`/`noiseBurst` hiện có. |
| `tests/bodyguards.test.ts` (mới), `tests/protocol.test.ts`, `tests/server.test.ts`, `tests/snapshotFixes.test.ts` | Test AI/guard lifecycle, validator, integration 2 client, optional snapshot field. |

## Cơ chế gameplay chi tiết
1. **Thuê (`handleBodyguard`, `server/room.ts`)**: kiểm tra theo thứ tự `!dead`, `vehicleId === null`, `!heists.isParticipant`, `now >= bodyguardCooldownUntil`, `money >= BODYGUARD.hireCost`, số guard của chủ `< maxPerPlayer`, tổng `< maxGlobal`; thất bại → `HireError` + `notice` cụ thể, không trừ tiền. Thành công → `money -= hireCost`, `savePlayer`, spawn `maxPerPlayer` guard ở vị trí trống quanh chủ (`spaceIsFree` từ `shared/city/blocks.ts:48` + `terrain.heightAt`), `expiresAt = now + durationSec`, `cooldown = now + cooldownSec`, đẩy `bodyguard_hire`, gửi `bodyguard_status` qua snapshot kế tiếp.
2. **Aggro (`noteAggression`)**: trong `room.damage` (`:1596`) và bucket hit player (`:1285`), nếu attacker là player và victim có vệ sĩ còn sống → ghi `aggro[victimId][attackerId] = now + aggroSec`. Không ghi khi attacker cùng băng với victim (đã bị `damage` chặn friendly-fire) hay khi victim chính là chủ của attacker. Map dọn trong `tick` mỗi giây, tối đa 64 entry/victim.
3. **Chọn mục tiêu (`tick`)**: với mỗi guard sống, ưu tiên player trong `aggro[ownerId]` còn hạn, không dead, không cùng băng, cách owner ≤ `engageRadius`; nếu owner có `wanted > 0`, xét thêm cop có `targetId === owner.id` trong `engageRadius`. Chọn người gần nhất có `hasLineOfSight` (copy pattern `server/police.ts:607` qua `world.grid.querySegment` + `castShot` + `segmentBlockedByTerrain`). Không có mục tiêu → `targetId = null`, về đội hình.
4. **Di chuyển & bắn**: không có mục tiêu → đi tới điểm lệch sau owner theo `slot` (`formationSpread`), sprint khi khoảng cách > `followRadius`, `stepPlayer(..., room.world)` như `server/police.ts:508`. Có mục tiêu → giữ khoảng `standOffMin..standOffMax`; nếu `los && now >= nextFire` → `castShot(origin, applySpread(shotDirection(yaw,pitch), BODYGUARD.aiSpread, room.random), WEAPONS.smg.range, targets, city.colliders, -(offset+guard.id), [], 0, {terrain})`; targets gồm player (trừ chủ/đồng băng) và cop (id `-cop.id`); khi hit player gọi `room.damageFromBodyguard`, khi hit cop gọi `room.damageFromCop`, khi hit xe dùng bucket xe hiện có. `nextFire = now + fireInterval`. Vệ sĩ **không** vào xe, không nhặt tiền, không cộng sao cho chủ.
5. **Bị bắn & chết (`damageGuard`)**: `handleShoot` nhận id `-(20000+n)` → `damageGuard`; HP về 0 → `dead = true`, `deadAt = now`, event `bodyguard_down`, xóa target, `tick` dọn xác sau `despawnDeadSec`. Khi guard hạ player: cộng `kills` cho chủ nhưng **không** cộng tiền, không cộng RP, không ảnh hưởng bounty escrow — tránh farm lẫn lợi dụng treo thưởng.
6. **Kết thúc hợp đồng**: hết `expiresAt`, chủ `dead`/disconnect, hoặc cách chủ > `lostOwnerDist` trong `lostTargetSec` → despawn + notice một lần. `removePlayer` gọi `removeOwner` để không còn guard "vô chủ"; `rowsFor` dùng interest radius + `maxRows`, `statusFor` trả `count/expiresIn/cooldown` cho HUD. Client không tự tính hạn/cooldown, không tự chọn mục tiêu.

## Thứ tự thực hiện
- [ ] **P1 — Shared config & protocol**: `shared/config.ts` (`BODYGUARD`, offset); `shared/protocol.ts` (message, row, status, event, parse/validator); update `tests/protocol.test.ts` (giữ `PROTOCOL_VERSION = 11`).
- [ ] **P2 — Server manager & room integration**: tạo `server/bodyguards.ts`; `ServerPlayer.bodyguardCooldownUntil`; manager field/khởi tạo/teardown; `handleBodyguard`; hook `noteAggression` + hit bucketing + `damageFromBodyguard`; hook `tick`; `snapshotFor`; dispatch `gameServer`.
- [ ] **P3 — Client panel, render, HUD & audio**: `src/net/client.ts` `sendBodyguard`; `src/ui/gang.ts` + CSS; `src/game/game.ts` sync/interp/events/HUD; `src/net/interpolation.ts`; `src/render/humanoid.ts` `setBodyguard()`; `src/ui/hud.ts`; `src/game/audio.ts`.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/bodyguards.test.ts` (mới, fake clock + room harness `ProfileStore(':memory:')` + `new GameRoom(store, () => clock, random)`): thuê trừ đúng `$500`, sinh 2 guard cạnh chủ, lưu profile ngay; từ chối `dead`/`in-vehicle`/`in-heist`/`poor`/`cooldown`/`max`/`global` không đổi tiền; aggro chỉ ghi khi player bắn chủ và hết hạn sau 12 s; guard bắn player có aggro, không bắn chủ/đồng băng, không bắn cop khi chủ 0 sao; bắn hạ guard qua id `-(20000+n)` → `bodyguard_down`, xác dọn sau 5 s; hết 120 s tự despawn, disconnect chủ dọn guard, cooldown 180 s chặn thuê lại; `rowsFor` giới hạn `maxRows = 8` và interest radius; `statusFor` trả `count/expiresIn/cooldown` đúng; tick 20 Hz với 8 players + 32 guard nằm trong ngân sách ~1 ms.
- `tests/protocol.test.ts`: `parseClientMessage` chấp nhận `hire`/`dismiss`, từ chối action lạ, field thừa, `t` sai; `isValidBodyguardStatus` chấp nhận `count = 0`, từ chối số âm/NaN/`expiresIn` vượt `durationSec` + 1; `PROTOCOL_VERSION` vẫn `11`.
- `tests/server.test.ts`: 2 client join, client A thuê → B nhận snapshot có `bodyguards` trong tầm, A có `self.bodyguards`; B bắn A → A's guard đổi mục tiêu sang B (assert targetId bằng stub); guard hạ B → `kills` của A tăng nhưng `money` không đổi; A rời POI heist không bị ảnh hưởng; spam `bodyguard` 2 lần → lần 2 `notice` cooldown; verify `E` tại bank vẫn start heist như cũ.
- `tests/snapshotFixes.test.ts`: `self.bodyguards` vắng mặt ở server cũ → client fallback; section `bodyguards` vắng mặt → interpolation không tạo visual; negative id namespace không lẫn với cop/civilian trong `positionOf`.
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Phí thuê | `$500` (trả một lần, không hoàn khi sa thải), lưu ngay |
| Số lượng / thời hạn | Tối đa `2` người/chủ, `120 s`, tối đa `32` toàn server |
| Cooldown | `180 s` tính từ lúc thuê, kể cả khi vệ sĩ bị hạ sớm |
| HP & sát thương | `90` HP, SMG `fireInterval 0.6 s`, spread `0.07`, tầm theo `WEAPONS.smg.range` |
| Tầm | Nhìn `42 m`, phản ứng trong `35 m`, giữ khoảng `8–14 m` |
| Aggro | `12 s` sau khi chủ bị bắn; không nhận tiền thưởng/RP/kills payout |
| Payload | Tối đa `8` row/client trong 200 m (~250 B) |

So sánh: cướp tiệm `$200–$300`/90 s, giao hàng `$250`/60 s, chop shop `$99–$320`/lần, casino thua ~2–4%/lượt. `$500` cho 120 s hộ vệ tương đương 1–2 phi vụ ngắn nhưng không tạo tiền trực tiếp — vệ sĩ chỉ phòng thân, không farm. Với 32 guard toàn server (~2% dân số NPC), chi phí tick và payload đều nhỏ so với 32 cop + 240 civilian hiện có.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Vệ sĩ thành "thợ săn thuê" farm tiền bounty/kills | Không payout, không chia bounty, cooldown 180 s, chỉ bắn mục tiêu đã gây sát thương cho chủ (hoặc cop đang đuổi chủ); test khẳng định `money` không đổi khi guard hạ player. |
| Bắn nhầm đồng đội/chủ | Loại chủ và mọi player cùng `isSameGang` khỏi targets; `damage` hiện có đã chặn friendly-fire; test dành riêng. |
| ID âm lẫn với cop/civilian | `BODYGUARD_ID_OFFSET = 20000` tách namespace; cập nhật đồng thời hit bucketing, `positionOf`, `nameOf`; test negative-id mapping. |
| Panel gang chồng/chặt nhầm luồng băng | Dùng lại panel `B` hiện có, thêm 2 nút + 1 dòng status; `anyPanelOpen` đã có `gang.isOpen()`; không lệnh chat/phím mới. |
| Sửa POI làm đổi `city.version`, mất nhà an toàn | Không sinh POI, không đụng `generatePois`; spawn guard bằng vị trí trống tạm thời quanh chủ. |
| Client giả mạo thuê/trạng thái | Chỉ gửi `action`; tiền, số lượng, hạn, HP, mục tiêu, spread do `BodyguardManager` quyết; validator whitelist action; `savePlayer` trong cùng handler. |
| Spam thuê/sa thải gây flood event/DB | Cooldown 180 s + message bucket 90/s; `notice` riêng, không chat broadcast; `savePlayer` chỉ lúc thuê. |
| Chủ vào xe bay/trực thăng → guard bị bỏ lại vĩnh viễn | Không cho thuê khi đang trong xe; `lostOwnerDist = 80 m` trong `lostTargetSec` → despawn có notice; guard không cố vào xe. |
| Guard tồn tại sau disconnect/restart | `removePlayer` → `removeOwner`; trạng thái không lưu SQLite, server restart khởi tạo manager rỗng; tiền đã trả vẫn lưu trong profile. |
| Tick cost khi nhiều guard đua nhau bắn | `maxGlobal = 32`, `maxRows = 8`, aggro map dọn mỗi giây, LOS dùng `querySegment` như police (không quét 5.5k collider); benchmark trong test. |
| Client/server khác proto khi deploy | Không bump version; row/section/event/`self.bodyguards` đều optional, client `??`/`default`, worldVersion vẫn check như trước. |

## Definition of Done
- [ ] `B` → "Thuê vệ sĩ · $500" trừ tiền đúng, sinh tối đa 2 guard, HUD hiện số lượng/thời hạn, panel có thể sa thải.
- [ ] Vệ sĩ đi theo đội hình, bắn trả người bắn chủ và cop đang đuổi; không bắn chủ/đồng băng, không nhận tiền thưởng hay RP.
- [ ] Vệ sĩ bị bắn hạ qua namespace id riêng; tự hết hạn 120 s, cooldown 180 s chặn thuê lại; disconnect dọn sạch.
- [ ] Không đổi POI/`city.version`, không đụng luật `E` của heist/safehouse/chop-shop, không đổi AI cảnh sát hay luật sao.
- [ ] Test mới + cũ pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
