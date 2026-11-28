# GTA-VN v3 — Thành phố Sống động & Hư hại Xe (Living City & Vehicle Damage)

## Mục tiêu
Biến thành phố trong GTA-VN từ một bản đồ tĩnh thành một đô thị sống động đậm chất GTA:
- **Dân thường (NPC Pedestrians)**: đi bộ trên vỉa hè, biết hoảng loạn bỏ chạy khi nghe tiếng súng hoặc bị tấn công, rơi tiền khi bị hạ và kích hoạt hệ thống truy nã (`Wanted`).
- **Giao thông tự động (NPC Traffic)**: xe dân sự chạy tuần hoàn theo làn đường trên lưới phố, dừng trước vật cản/ngã tư, và người chơi có thể **cướp xe đang chạy** (`F`) đúng chất GTA.
- **Hư hại & Phá hủy Xe (Vehicle Health & Explosions)**: xe có thanh máu (`hp`), bốc khói và bốc cháy khi hư hại nặng, phát nổ gây sát thương diện rộng cho người chơi, NPC và xe lân cận.

## Quyết định kiến trúc
- **Server-authoritative AI & Physics**:
  - Toàn bộ NPC dân thường (`CivilianManager` trong `server/civilians.ts`) và xe giao thông (`TrafficManager` trong `server/traffic.ts`) chạy trên server trong vòng lặp 20 Hz của `server/room.ts`.
  - Tái sử dụng `stepPlayer` (`shared/sim/player.ts`) và `stepVehicle` (`shared/sim/vehicle.ts`) kết hợp `isPositionFree` (`shared/city.ts`) để bảo đảm NPC không đi xuyên tường và va chạm nhất quán với người chơi.
  - Xe giao thông là các `ServerVehicle` thực thụ trong `room.vehicles` (có cờ `npcControlled` hoặc được quản lý ID bởi `TrafficManager`), giúp việc cướp xe (`F`), va chạm xe-xe, và bắn trúng xe diễn ra trên cùng một hệ thống.
- **Mở rộng Combat & Va chạm (`shared/sim/combat.ts`)**:
  - Bổ sung kiểm tra tia đạn trúng xe (AABB/bounding box xoay theo `yaw` hoặc hình trụ theo `VEHICLES[type].radius` & `height`) để đạn từ người chơi và cảnh sát có thể gây sát thương lên xe.
  - Tính sát thương va chạm (ramming): khi xe lao vào người chơi/NPC ở tốc độ cao (`speed > threshold`), gây sát thương tỷ lệ theo tốc độ và kích hoạt truy nã nếu nạn nhân là dân thường hoặc cảnh sát.
- **Protocol gọn nhẹ (`shared/protocol.ts` & `shared/config.ts`)**:
  - Tăng `PROTOCOL_VERSION` lên `4`.
  - Mở rộng `VehicleRow` thêm `hp` (hoặc phần trăm máu `0..100`) để client hiển thị thanh máu xe, khói, lửa và trạng thái cháy đen (`wreck`).
  - Thêm `civilians?: CivilianRow[]` (dạng tuple `[id, x, z, yaw, skin, flags]`, lọc theo `INTEREST_RADIUS = 120 m`) vào `SnapshotMessage`.
  - Thêm sự kiện `{ k: 'explode'; id: number; x: number; y: number; z: number }` vào `GameEvent` để kích hoạt hiệu ứng nổ và âm thanh trên client.
- **Render & Audio procedural (`src/`)**:
  - `src/render/car.ts` & `src/render/effects.ts`: thêm particle khói/lửa gắn theo xe hư hại, vật liệu cháy đen cho xác xe (`wreck`), và hiệu ứng vụ nổ (quả cầu lửa + sóng xung kích + khói).
  - `src/game/audio.ts`: tổng hợp âm thanh tiếng nổ (low-pass noise burst + sub-bass drop) và tiếng còi/la hét nhẹ hoặc va chạm xe bằng WebAudio.
  - `src/ui/hud.ts`: hiển thị thanh máu xe (`Vehicle HP`) ở góc dưới bên phải khi người chơi đang lái xe.

## Cơ chế gameplay chi tiết
1. **Dân thường đi bộ (Civilians)**:
   - Spawn trên phần vỉa hè (`WORLD.sidewalk`) dọc theo các `CityBlock` trong `shared/city.ts`, giới hạn pool toàn server (ví dụ tối đa `40` NPC, tự tái sinh ở rìa `INTEREST_RADIUS` khi có người chơi gần đó).
   - Trạng thái AI:
     - `walk`: đi dọc theo cạnh block trên vỉa hè, rẽ vuông góc ở góc phố hoặc đi vòng tránh vật cản.
     - `flee`: kích hoạt trong `8–12s` khi có tiếng súng nổ gần (`< 25 m`), vụ nổ (`< 40 m`), hoặc bị va chạm; NPC chạy với tốc độ `sprintSpeed * 0.85` ra xa nguồn nguy hiểm.
   - Tương tác:
     - Bắn hạ hoặc tông chết dân thường: rơi/thưởng `$10–$25` và **tăng +1 sao truy nã** (nếu đang `0` sao -> lên `1` sao).
2. **Giao thông thành phố (Traffic Cars)**:
   - Duy trì pool xe giao thông (ví dụ `14–18` xe thuộc loại `sedan`, `sport`, `truck`) chạy trên các trục đường (`pitch = blockSize + roadWidth`).
   - Điều hướng theo làn đường bên phải: chạy thẳng dọc đường, tới giao lộ có xác suất rẽ trái/phải hoặc đi thẳng; giảm tốc/dừng nếu phát hiện xe khác hoặc người chơi đứng ngay phía trước (`probe` khoảng cách `8–10 m`).
   - **Cướp xe đang chạy (Carjacking)**: khi người chơi nhấn `F` gần xe giao thông (kể cả đang chạy chậm hoặc dừng), tài xế NPC bị đẩy ra ngoài thành dân thường đang `flee`, người chơi lập tức vào ghế lái; nếu có cảnh sát hoặc dân thường chứng kiến gần đó, lên **1 sao truy nã**.
3. **Hư hại & Nổ xe (Vehicle Damage & Explosions)**:
   - Mỗi loại xe trong `VEHICLES` (`shared/config.ts`) có `maxHp` riêng (ví dụ: `sport: 160`, `sedan: 200`, `police: 240`, `truck: 320`).
   - Xe nhận sát thương từ: đạn bắn trúng, va chạm mạnh vào tường hoặc xe khác ở tốc độ cao, và ảnh hưởng từ vụ nổ lân cận.
   - Ngưỡng hư hại:
     - `hp <= 50%`: xe bốc khói xám.
     - `hp <= 20%`: động cơ bốc cháy (máu tự tụt dần `8 hp/s` như trong GTA).
     - `hp === 0`: xe **phát nổ**! Phát sự kiện `explode`, gây sát thương diện rộng trong bán kính `8 m` (lên tới `110` sát thương ở tâm, giảm dần theo khoảng cách) cho người chơi, cảnh sát, dân thường và kích nổ dây chuyền xe bên cạnh nếu máu thấp. Tài xế bên trong bị hất/hạ gục; xác xe tồn tại `15s` rồi despawn/respawn xe mới ở bãi đỗ.

## Task list
- [ ] **P1 — Shared Config, Protocol & Combat/Vehicle Physics**:
  - Cập nhật `shared/config.ts`: tăng `PROTOCOL_VERSION = 4`, thêm `maxHp` vào `VehicleSpec` (`VEHICLES`), thêm `CIVILIANS`, `TRAFFIC`, và `VEHICLE_DAMAGE` config (ngưỡng khói/cháy, bán kính nổ, sát thương va chạm).
  - Cập nhật `shared/protocol.ts`: thêm `CivilianRow`, mở rộng `VehicleRow` thêm `hp`, thêm `civilians?: CivilianRow[]` vào `SnapshotMessage`, thêm `{ k: 'explode'; ... }` vào `GameEvent`, cập nhật validator.
  - Cập nhật `shared/sim/combat.ts`: bổ sung kiểm tra ray-hit lên xe (hàm `castShot` hỗ trợ danh sách xe hoặc `VehicleTarget`) để bắn trúng xe trả về `{ kind: 'vehicle', targetId }`.
- [ ] **P2 — Server Traffic, Civilians & Vehicle Explosion**:
  - Tạo `server/civilians.ts` (`CivilianManager`): quản lý pool dân thường đi bộ trên vỉa hè, state machine `walk` / `flee`, phản ứng với tiếng súng & vụ nổ, xử lý tử vong & kích hoạt truy nã.
  - Tạo `server/traffic.ts` (`TrafficManager`): quản lý xe giao thông chạy theo làn đường trên lưới `shared/city.ts`, né va chạm phía trước, rẽ tại ngã tư, xử lý sự kiện tài xế bị cướp xe.
  - Cập nhật `server/room.ts`: tích hợp `CivilianManager` và `TrafficManager` vào tick 20 Hz; thêm `hp`/`maxHp`/`burning` cho `ServerVehicle`; xử lý sát thương đạn, tông xe (ramming), xe cháy và vụ nổ dây chuyền; đưa `civilians` vào `buildSnapshot` theo `INTEREST_RADIUS`.
- [ ] **P3 — Client Rendering, Audio & Vehicle HUD**:
  - `src/net/interpolation.ts` & `src/game/game.ts`: đồng bộ/nội suy danh sách `civilians`, đọc `hp` của xe và xử lý sự kiện `explode`.
  - `src/render/car.ts` & `src/render/effects.ts`: hiển thị khói/lửa trên xe hư hại, đổi màu xác xe cháy đen (`wreck`), và render hiệu ứng vụ nổ 3D.
  - `src/render/humanoid.ts`: tái sử dụng mesh humanoid để render NPC dân thường với skin đa dạng và animation chạy/đi bộ.
  - `src/game/audio.ts`: thêm âm thanh vụ nổ xe và tiếng va chạm mạnh bằng WebAudio.
  - `src/ui/hud.ts` & `src/styles.css`: thêm thanh máu xe (`Vehicle HP`) hiển thị khi người chơi đang lái xe.
- [ ] **P4 — Testing & Verification**:
  - Viết unit test trong `tests/` cho: `castShot` bắn trúng xe, logic kích nổ & sát thương lan, `CivilianRow` / `explode` protocol validation.
  - Viết integration test trong `tests/server.test.ts`: bắn nổ xe gây `explode` event, dân thường xuất hiện trong snapshot, bắn/tông dân thường tăng sao truy nã.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và smoke test `scripts/smoke.mjs` để xác nhận hoạt động ổn định.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Xe giao thông dồn ứ thành hàng dài tại ngã tư (gridlock) | Thêm bộ đếm `stuckTime`: nếu xe đứng kẹt quá `4s` ngoài tầm nhìn hoặc kẹt cứng tại giao lộ, cho phép lùi/đổi hướng hoặc despawn nhẹ ngoài tầm nhìn người chơi |
| Tổng số NPC (dân thường + cảnh sát + xe) làm chậm tick 20 Hz | Giới hạn cứng pool toàn server (`MAX_CIVILIANS = 40`, `MAX_TRAFFIC = 16`), chỉ chạy `stepPlayer`/`stepVehicle` cho NPC trong vùng có người chơi gần (`INTEREST_RADIUS * 1.3`) |
| Nổ dây chuyền hàng loạt gây lag hoặc sập server | Giới hạn độ sâu/delay kích nổ (xe bị nổ lan tụt máu về `0` và nổ ở tick kế tiếp hoặc sau `0.2s`), tránh đệ quy vô hạn trong cùng 1 frame |
| Người chơi tự bắn trúng xe mình đang lái | Bỏ qua `inVehicle` của chính người bắn trong `castShot` khi kiểm tra va chạm tia đạn với xe |
| Quá nhiều xe bị phá hủy làm thành phố trống trơn | Xác xe tự động despawn sau `15s` và hệ thống tự hồi phục xe mới tại `parking` hoặc làn đường rìa bản đồ |
