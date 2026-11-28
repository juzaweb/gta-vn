# GTA-VN v12 — Đại Phi Vụ Cướp Ngân Hàng (Co-op Bank Heist)

## Mục tiêu
Nâng cấp trải nghiệm "cướp tiệm 15 giây" hiện có thành **phi vụ ngân hàng nhiều giai đoạn, chơi nhóm 1–4 người** — đúng chất GTA:
- **Khoan két sắt**: giữ tiến độ khoan, quản lý nhiệt độ máy khoan, tiếng ồn làm cảnh sát kéo tới.
- **Hốt tiền**: két mở, cả nhóm tranh thủ nhặt túi tiền (mang nhiều thì chạy chậm).
- **Tẩu thoát**: mang tiền tới điểm rửa tiền trong khi bị truy nã 4 sao, chia tiền theo túi mang được.
- Tạo mục tiêu hợp tác thực sự: người khoan, người canh cảnh sát, người vác tiền, người lái xe đón.
- Tận dụng tối đa các hệ thống đã có: `police.ts` (wanted level & AI), `missions.ts` (khung quản lý phi vụ), POI/minimap, traffic, sát thương xe, gang (khi hoàn thành kế hoạch v10).

## Trải nghiệm người chơi (luồng 1 phi vụ)
1. **Bắt đầu (`drill`)**: đứng chân trước cổng `bank` POI, nhấn `E`. Điều kiện: `wanted === 0`, không ngồi xe, không đang làm mission khác. Phi vụ mở tối đa 4 người; đồng đội lại gần ngân hàng và nhấn `E` trong lúc đang khoan để gia nhập.
2. **Khoan két**: đi tới điểm két trong sân ngân hàng, nhấn `E` để **bật/tắt máy khoan**. Khi khoan: tiến độ +, nhiệt +; khi tắt: nhiệt giảm. Nhiệt chạm 100% → máy quá nhiệt, khóa 5 giây. Tiến độ 35% → chuông báo động, toàn bộ người tham gia bị **3 sao**; tiến độ 100% → két mở, nâng lên **4 sao**.
3. **Hốt tiền (`loot`)**: kéo dài 30 giây (có thể kết thúc sớm bằng `E` tại cổng ngân hàng). Két nhả `4 + 2 × số người` túi tiền (tối đa 12). Nhấn `E` gần đống tiền để nhặt từng túi; mỗi người mang tối đa 3 túi; mỗi túi làm tốc chạy giảm 20% (vẫn lái xe được).
4. **Tẩu thoát (`escape`)**: mang túi tới `fence` POI trong 240 giây. Tới điểm hẹn, túi được quy đổi thành tiền cho người mang + thưởng hoàn thành cho từng người còn sống. Người gục làm **rơi toàn bộ túi đang mang** tại chỗ; đồng đội nhặt lại trong 60 giây.
5. **Kết thúc**: thất bại khi hết giờ, tất cả người tham gia gục cùng lúc, hoặc tất cả rời/disconnect. Ngân hàng vào cooldown 5 phút; kết quả được broadcast toàn thành phố.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const HEISTS = {
    bankRadius: 5,
    vaultRadius: 2.5,
    drillProgressSec: 30,      // tổng thời gian khoan thực tế
    drillHeatPerSec: 42,
    drillCoolPerSec: 34,
    overheatLockSec: 5,
    alarmAtProgress: 0.35,
    alarmStars: 3,
    vaultStars: 4,
    lootWindowSec: 30,
    lootBagMin: 250,
    lootBagMax: 400,
    maxBagsPerPlayer: 3,
    bagSlowFactor: 0.8,
    escapeDurationSec: 240,
    fenceRadius: 5,
    dropPickupRadius: 3,
    dropLifetimeSec: 60,
    cooldownSec: 300,
    maxParticipants: 4,
    joinRadius: 25,
    completionBonus: 200,
  } as const;
  ```
- **POI mới (`shared/city.ts`)**:
  - Mở rộng `PoiKind = 'ammu' | 'spray' | 'robbery' | 'delivery' | 'bank' | 'fence'`.
  - Thêm **2 chi nhánh ngân hàng** (1 trung tâm, 1 ngoại ô) và **2 điểm rửa tiền** (kho/bến cảng) vào `generatePois`; ưu tiên block `'lot'`/`'park'` và giữ khoảng cách ≥ 24 m như POI hiện tại.
  - Điểm két dùng offset cố định trong bán kính POI (`vaultX/vaultZ` tính trong manager từ `poi.x/z` + `yaw`), không đặt trong collider.
- **Server-authoritative state machine (`server/heists.ts` mới)**:
  - `HeistManager` giữ `activeByBank`, `playerHeist`, `cooldowns`, `drops` và chạy trong tick 20 Hz của `GameRoom`, cùng pattern với `MissionManager` / `FreemodeEventManager`.
  - Bridge interface tối thiểu: `city`, `players`, `notify`, `broadcastEventMsg`, `addWanted`, `awardMoney` — không phụ thuộc vòng lặp render.
  - Toàn bộ tiến độ khoan, nhiệt, thời gian, nhặt/rơi túi, chia tiền đều tính trên server; client chỉ hiển thị.
- **Protocol gọn (`shared/protocol.ts`)**:
  - Thêm `HeistStage = 'drill' | 'loot' | 'escape'` và `HeistSnapshot` vào `SelfSnapshot` (chỉ gửi cho người đang tham gia):
    ```ts
    interface HeistSnapshot {
      stage: HeistStage;
      timeLeft: number;
      objective: 'drill' | 'grab' | 'deliver';
      x: number; z: number;          // mục tiêu hiện tại (két / điểm rửa tiền)
      bankX: number; bankZ: number;
      progress: number;              // 0..1 tiến độ khoan
      heat: number;                  // 0..1 nhiệt máy khoan
      overheat: number;              // giây còn khóa
      alarm: boolean;
      bags: number;                  // số túi đang mang
      bagValue: number;              // giá trị đang mang
      participants: number;
      drop?: { x: number; z: number }; // túi rơi gần nhất của đồng đội
    }
    ```
  - Không thêm `ClientMessage` mới: mọi thao tác dùng `interact` (`E`) hiện có; hủy phi vụ cá nhân dùng lệnh chat `/huyheist` (server parse trước khi broadcast).
  - Thêm `isValidHeistSnapshot` để test/validate dữ liệu server → client.

## Cơ chế gameplay chi tiết
1. **Bắt đầu & tham gia**:
   - `handleInteract` ưu tiên xử lý heist trước robbery/delivery nếu người chơi đang trong phi vụ.
   - Bắt đầu: kiểm tra cooldown ngân hàng, `wanted === 0`, `!dead`, `vehicleId === null`, không có mission active. Tạo heist với người khởi tạo, broadcast `[Ngân hàng] <tên> đang cướp <chi nhánh>!`.
   - Tham gia muộn: chỉ trong stage `drill`, còn slot, đứng trong `joinRadius`; nhấn `E` tại bank.
   - Không cho bắt đầu nếu người chơi đang tham gia heist khác hoặc đang làm `MissionManager` active.
2. **Khoan & báo động**:
   - Mỗi tick, nếu `drilling` và `overheat <= 0` và người khoan đứng trong `vaultRadius`: `progress += dt / drillProgressSec`, `heat += drillHeatPerSec * dt`.
   - Nhiệt ≥ 1 → `overheat = overheatLockSec`, `drilling = false`, notify "Máy khoan quá nhiệt!".
   - `progress ≥ alarmAtProgress` lần đầu → `alarm = true`, `addWanted(mỗi participant, 3, false)`, âm thanh chuông báo động toàn vùng.
   - `progress ≥ 1` → chuyển `loot`, `addWanted(..., 4, false)`.
   - Người khoan gục/rời vị trí → dừng khoan nhưng tiến độ giữ nguyên; người khác có thể tiếp tục.
3. **Hốt tiền**:
   - Khi mở két, sinh `bagCount = min(12, 4 + 2 * participants)` túi, mỗi túi `randInt(lootBagMin, lootBagMax)`.
   - Nhấn `E` trong `vaultRadius`: nếu `bags < maxBagsPerPlayer` và còn túi → nhận 1 túi (server trừ kho, cộng giá trị), cooldown thao tác 0.5 s để chống spam.
   - Hết `lootWindowSec` hoặc tất cả người tham gia đứng trong vùng cổng và nhấn `E` → chuyển `escape`; túi còn lại trong két bị mất.
4. **Tẩu thoát & chia tiền**:
   - Mỗi người mang túi riêng; không thể chuyển túi cho nhau (tránh exploit), nhưng túi rơi có thể nhặt.
   - Tới `fence` trong `fenceRadius`: mỗi người được cộng `bagValue + completionBonus` qua `room.awardMoney`; thông báo riêng và broadcast tổng tiền phi vụ.
   - Nếu người chơi gục: tạo `LootDrop { x, z, bags, value, expiresAt }`, xóa túi khỏi người đó. Bất kỳ participant nào nhấn `E` trong `dropPickupRadius` sẽ nhặt (tôn trọng `maxBagsPerPlayer`).
   - Phi vụ hoàn tất khi **tất cả participant còn sống** đã giao tiền (hoặc rời), hoặc khi hết giờ. Ai chưa giao thì mất phần chưa giao.
5. **Thất bại & dọn dẹp**:
   - Hết `escapeDurationSec`, tất cả participant `dead` cùng lúc, hoặc `participants.size === 0` → `fail`.
   - Xóa wanted? **Không** — người chơi vẫn phải tự thoát truy nã như bình thường.
   - Đặt cooldown `now + cooldownSec` cho ngân hàng, xóa drops, broadcast kết quả.

## Task list
- [ ] **P1 — Shared POIs, Config & Protocol**:
  - `shared/config.ts`: thêm `HEISTS` (giá trị như trên) và hằng số nhãn/phần thưởng.
  - `shared/city.ts`: thêm `'bank' | 'fence'` vào `PoiKind`; thêm 2 bank + 2 fence vào `generatePois`; đảm bảo `findNearestPoi` trả đúng kind mới.
  - `shared/protocol.ts`: thêm `HeistStage`, `HeistSnapshot`, field `heist?: HeistSnapshot` trong `SelfSnapshot`, validator `isValidHeistSnapshot`.
- [ ] **P2 — Server Heist Manager & Room Integration**:
  - Tạo `server/heists.ts`: state machine `drill → loot → escape → done/failed`, xử lý start/join, drill toggle, overheat, alarm, nhặt/rơi túi, chia tiền, cooldown, `/huyheist`.
  - `server/room.ts`: khởi tạo `HeistManager`; route `handleInteract` cho bank/fence và ưu tiên heist; gọi `heists.tick`, `onPlayerKilled`, `removePlayer`; chặn `Pay 'n' Spray` khi đang trong heist; gắn `heist` vào `snapshotFor`; chặn bắt đầu robbery/delivery khi đang heist.
  - `server/gameServer.ts`: parse `/huyheist` trong `handleChat` (hoặc tách lệnh trước broadcast); không thêm case message mới.
- [ ] **P3 — Client HUD, 3D Markers, Minimap & Audio**:
  - `src/ui/hud.ts` + `src/styles.css`: panel phi vụ riêng (giai đoạn, đếm ngược, thanh tiến độ khoan, thanh nhiệt, số túi/giá trị, số người), prompt `[E]` theo ngữ cảnh (bắt đầu / khoan / dừng khoan / nhặt túi / giao tiền), cảnh báo quá nhiệt.
  - `src/game/game.ts`: tính khoảng cách tới mục tiêu heist, đẩy `heist` vào `HudState`, vẽ mục tiêu trên minimap; prompt ưu tiên heist trước POI khác.
  - `src/render/city.ts`: thêm màu/marker cho `bank` (vàng kim) và `fence` (tím), biển hiệu ngân hàng; `src/render/effects.ts`: cột sáng tại két/điểm giao tiền khi đang làm phi vụ.
  - `src/render/minimap.ts`: icon `B`/`F`, vòng mục tiêu heist, icon túi tiền rơi.
  - `src/game/audio.ts`: vòng lặp tiếng khoan theo tiến độ, chuông báo động, tiếng nhặt túi và "ting" khi giao tiền.
- [ ] **P4 — Testing & Verification**:
  - `tests/city.test.ts`: có ≥ 2 bank và ≥ 2 fence, id duy nhất, không trùng collider.
  - `tests/protocol.test.ts`: validator `HeistSnapshot` chấp nhận hợp lệ / từ chối dữ liệu sai.
  - `tests/heists.test.ts` (mới, dùng clock giả): khoan → quá nhiệt → báo động đúng mốc; mở két → nhặt túi; tẩu thoát chia tiền; gục làm rơi túi; timeout thất bại; cooldown chặn start lần 2.
  - `tests/server.test.ts`: 2 client cùng tham gia, một người khoan, cả hai nhặt túi, giao tiền và kiểm tra `money` + `heist` snapshot; thử `E` khi `wanted > 0` bị từ chối.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Hạng mục | Giá trị |
|---|---|
| Túi tiền | `$250–$400`/túi |
| Túi tối đa mỗi người | 3 (`$750–$1,200`) |
| Tổng két (4 người) | tối đa 12 túi ≈ `$3,000–$4,800` |
| Thưởng hoàn thành | `+$200`/người sống sót |
| Cooldown | 5 phút/ngân hàng |
| Rủi ro | 3–4 sao, mất toàn bộ tiền chưa giao nếu gục/hết giờ |

So sánh: cướp tiệm `$200–$300`/90 giây, giao hàng `$250–$350`/60 giây. Heist thưởng cao hơn rõ rệt nhưng yêu cầu phối hợp, thời gian và đối mặt cảnh sát.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Điểm két hoặc fence rơi vào collider/tòa nhà | Tính offset từ POI, kiểm tra `isPositionFree(city, x, z, 1.2)` khi sinh; fallback về tâm POI |
| Người chơi bật/tắt khoan liên tục để né quá nhiệt | Mỗi lần bật có phí nhiệt tối thiểu; nhiệt chỉ giảm khi đứng yên 0.4 s; quá nhiệt khóa 5 s |
| Dùng `Pay 'n' Spray` để xóa 4 sao giữa phi vụ | `tryPayNSpray` từ chối nếu `heists.isParticipant(player)`; đồng thời `tick` duy trì tối thiểu 3–4 sao khi alarm |
| Nhận tiền 2 lần bằng cách chạm fence nhiều lần | Mỗi participant có cờ `delivered`; payout chạy đúng 1 lần/người/phi vụ |
| Người chơi thoát/disconnect giữa phi vụ | `removePlayer` gỡ participant, rơi túi tại vị trí cuối; nếu hết participant → fail + cooldown |
| Nhiều nhóm cùng lúc tại 2 ngân hàng | Mỗi bank có state riêng; một người chỉ thuộc một heist tại một thời điểm |
| Phi vụ quá tải server 64 người | Giới hạn 4 participant/phi vụ, tối đa 2 heist song song (2 bank), tính toán O(participants) mỗi tick |
| Người chơi đứng trong xe nhấn `E` | Bắt đầu/nhặt túi yêu cầu `vehicleId === null` (trừ giao tiền có thể trong xe? **Không** — phải xuống xe) |
| Lợi dụng chia tiền bằng clone/nhiều tab | Payout gắn `player.id` + token; profile autosave hiện có đã chống trùng token |
| Va chạm `E` với POI khác gần bank | POI cách ≥ 24 m; `handleInteract` route theo heist state trước, sau đó mới tới POI gần nhất |

## Definition of Done
- [ ] Bắt đầu được phi vụ solo và nhóm 2–4 người tại 2 ngân hàng khác nhau.
- [ ] Khoan có tiến độ/nhiệt/quá nhiệt, báo động đúng mốc 35% và 100%.
- [ ] Nhặt túi, chạy chậm khi mang tiền, rơi túi khi gục và nhặt lại được.
- [ ] Giao tiền tại fence, nhận đúng tiền + thưởng, broadcast kết quả, cooldown hoạt động.
- [ ] HUD/minimap/âm thanh phản ánh đúng từng giai đoạn.
- [ ] Toàn bộ test mới + cũ pass; `typecheck`, `build`, smoke test thành công.
