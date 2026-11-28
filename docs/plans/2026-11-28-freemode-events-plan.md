# GTA-VN v5 — Sự kiện Thế giới mở (Freemode Events)

## Mục tiêu
Mang không khí cạnh tranh sôi động của GTA Online Freemode vào thành phố GTA-VN: cứ mỗi vài phút, server sẽ tự động kích hoạt một **Sự kiện Thế giới mở** toàn bản đồ để người chơi (kể cả khi chơi 2–64 người) cùng tranh tài kiếm tiền thưởng lớn:
1. **Xe Bọc Thép Chở Tiền (Armored Truck Heist)**: Một xe tải bọc thép di chuyển qua thành phố; phá hủy hoặc cướp xe để thu tiền mặt rơi ra.
2. **Đua Checkpoint Thành Phố (Street Checkpoint Race)**: Chuỗi 6–8 vòng sáng checkpoint nối nhau qua các ngã tư; về đích nhanh nhất để nhận giải nhất/nhì/ba.
3. **Chiếm Vùng Lãnh Thổ (King of the Hill / Turf War)**: Một khu vực công viên hoặc quảng trường phát sáng trong `60s`; đứng giữ vùng để tích điểm và nhận thưởng chia theo hạng.

## Quyết định kiến trúc
- **Server-authoritative Event Scheduler (`server/events.ts`)**:
  - `FreemodeEventManager` chạy trên tick 20 Hz trong `server/room.ts`, luân phiên trạng thái `idle` (chờ `120–180s`) → `announce` (`15s` đếm ngược chuẩn bị) → `active` (`60–120s`) → `reward` (tổng kết & phát thưởng).
  - Không làm gián đoạn gameplay tự do: người chơi không bị ép dịch chuyển, có thể tự do tham gia bằng cách chạy/lái xe tới điểm sự kiện.
- **Protocol gọn nhẹ (`shared/protocol.ts`, `shared/config.ts`)**:
  - Thêm `FreemodeEventState` vào `SnapshotMessage` (chỉ gửi khi đang `announce` hoặc `active`): gồm `kind` (`'armored_truck' | 'race' | 'turf'`), `phase`, `timeLeft`, tọa độ mục tiêu `(x, z)` / checkpoint tiếp theo, và bảng xếp hạng rút gọn (`top: Array<[id, name, score]>`).
  - Thêm `GameEvent` `{ k: 'event_msg'; text: string }` (hoặc dùng kênh thông báo hệ thống) để hiển thị banner thông báo sự kiện bắt đầu/kết thúc trên HUD.
- **Tái sử dụng hệ thống hiện có**:
  - `armored_truck` dùng loại xe `'truck'` (màu kim loại xám/xanh đậm riêng, `maxHp` cao hơn bình thường, ví dụ `450`), di chuyển theo lưới đường từ `shared/city.ts`.
  - `race` & `turf` chỉ cần kiểm tra khoảng cách XZ tới tọa độ checkpoint/tâm vùng trên server.

## Cơ chế gameplay chi tiết
1. **Xe Bọc Thép Chở Tiền (`armored_truck`)**:
   - Spawn một xe bọc thép chạy quanh các trục đường chính trong `90s`.
   - Khi bị bắn nổ hoặc giảm `hp <= 0` (hoặc bị cướp và đưa tới điểm tẩu thoát): tung ra các cọc tiền (`$400–$600` tổng giá trị, chia cho người gây sát thương cuối/nhặt tiền) và lập tức gắn **3 sao truy nã** cho người phá xe.
2. **Đua Checkpoint (`race`)**:
   - Sinh lộ trình `8` checkpoint dọc theo các ngã tư (`pitch = blockSize + roadWidth`).
   - Người chơi chỉ cần đi qua điểm xuất phát trong lúc `announce`/`active` để tham gia; mỗi lần chạm checkpoint hiện tại sẽ phát âm thanh ting và chuyển sang checkpoint kế tiếp.
   - Top 3 người hoàn thành nhanh nhất nhận thưởng (`$350` / `$200` / `$100`).
3. **Chiếm Vùng Lãnh Thổ (`turf`)**:
   - Chọn ngẫu nhiên một `CityBlock` loại `'park'` hoặc `'lot'` làm vùng tranh chấp (`radius = 14 m`).
   - Mỗi giây đứng trong vùng cộng `+1` điểm cho người chơi (nhiều người cùng đứng vẫn cộng hoặc ưu tiên nếu không bị hạ gục). Hết `60s`, người nhiều điểm nhất thắng `$300` (hạng 2 `$150`).

## Task list
- [ ] **P1 — Shared Config & Protocol**:
  - Thêm `FREEMODE_EVENTS` config (thời gian chờ, thời lượng, bán kính, tiền thưởng) vào `shared/config.ts`.
  - Thêm `FreemodeEventState` vào `SnapshotMessage` và `event_msg` vào `GameEvent` trong `shared/protocol.ts` kèm validator.
- [ ] **P2 — Server Event Manager**:
  - Tạo `server/events.ts` (`FreemodeEventManager`) quản lý chu kỳ 3 loại sự kiện, sinh lộ trình checkpoint hợp lệ trên đường phố `shared/city.ts`, tính điểm `turf` và phần thưởng `armored_truck`.
  - Tích hợp vào `server/room.ts` (tick 20 Hz, gửi state trong `buildSnapshot`, cộng tiền vào `ServerPlayer.money` và lưu profile).
- [ ] **P3 — Client Banner, 3D Beacons, Minimap & Audio**:
  - `src/render/effects.ts`: vẽ cột ánh sáng/vòng tròn phát sáng 3D cho checkpoint đua xe và vùng `turf`.
  - `src/render/minimap.ts`: vẽ icon đặc biệt (vương miện/cờ đua/xe tải tiền) và vòng bán kính sự kiện trên minimap.
  - `src/ui/hud.ts` & `src/styles.css`: thêm banner sự kiện phía trên màn hình (tên sự kiện, đếm ngược, top 3 điểm/tiến độ).
  - `src/game/audio.ts`: âm thanh qua checkpoint và thông báo bắt đầu/thắng sự kiện.
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/` cho sinh lộ trình checkpoint, logic tính điểm `turf` và validation `FreemodeEventState`.
  - Integration test trong `tests/server.test.ts` kích hoạt nhanh một sự kiện và xác minh snapshot + phát thưởng.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Checkpoint đua xe đặt trúng vào tòa nhà | Luôn tính tọa độ checkpoint tại tâm ngã tư (`i * pitch`) nơi chắc chắn không có `Building` collider |
| Server chỉ có 1 người chơi vẫn kích hoạt sự kiện | Cho phép chơi solo để kiếm thưởng với `armored_truck` và `race` tính thời gian kỷ lục, hoặc bỏ qua `turf` nếu `< 2` người |
| Sự kiện kéo dài mãi không kết thúc khi người chơi thoát hết | Tự động hủy sự kiện và reset về `idle` nếu `players.size === 0` |
