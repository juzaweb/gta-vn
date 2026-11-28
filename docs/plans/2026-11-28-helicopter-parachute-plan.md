# GTA-VN v11 — Trực thăng & Nhảy dù (Helicopter & Parachute)

## Mục tiêu
Mở rộng chiều không gian thứ 3 (bầu trời) cho GTA-VN với phương tiện bay và cơ chế nhảy dù đặc trưng của GTA:
- **Trực thăng (Helicopter — Maverick & Police Chopper)**: Đỗ sẵn tại các bãi đáp trực thăng (Helipad) trên sân thượng thấp/bãi đất trống (`lot`), cho phép người chơi leo lên lái bay lượn trên toàn thành phố, ngắm toàn cảnh từ trên cao.
- **Nhảy dù (Parachute)**: Khi người chơi nhảy ra khỏi trực thăng (`F`) hoặc rơi từ độ cao lớn (`y > 12m`), có thể bấm `Space` để bung dù lượn từ từ xuống mặt đường an toàn thay vì bị sát thương rơi.

## Quyết định kiến trúc
- **Mở rộng `VehicleType` với mô phỏng bay 3D (`shared/config.ts`, `shared/sim/helicopter.ts`)**:
  - Thêm `heli` (Maverick dân sự) và `police_heli` (Trực thăng cảnh sát, có thể xuất hiện ở truy nã 4–5 sao hoặc đỗ ở đồn).
  - Thêm cao độ `y`, vận tốc dọc `vy`, `pitch` và `roll` nghiêng thân máy bay khi tăng tốc/rẽ để tạo cảm giác bay chân thực.
  - Trực thăng khi bay trên cao (`y > maxBuildingHeight` hoặc kiểm tra va chạm AABB có chiều cao `box.maxY`) chỉ va chạm với các tòa nhà cao hơn cao độ hiện tại của nó!
- **Cơ chế Rơi & Bung dù (`shared/sim/player.ts`, `server/room.ts`)**:
  - Thêm trạng thái `parachuting: boolean` trên `PlayerState` (và cờ bit trong `SelfSnapshot` / `PlayerRow`).
  - Khi `vy < -8` và `y > 5`, nhấn `Space` kích hoạt `parachuting = true`: giới hạn tốc độ rơi tối đa (`vy = -4.5 m/s`), tăng khả năng điều khiển lượn ngang (`glideSpeed = 11 m/s`), và tự động thu dù khi chạm đất (`y <= 0.05`).
  - Thêm sát thương rơi (Fall Damage) nhẹ nếu rơi từ độ cao `> 10m` mà không bung dù.
- **3D Model Trực thăng & Dù (`src/render/car.ts`, `src/render/humanoid.ts`)**:
  - Dựng mesh trực thăng low-poly gồm thân cabin, đuôi dài, càng trượt, cánh quạt chính trên nóc và cánh quạt đuôi quay liên tục theo tốc độ động cơ.
  - Dựng mesh vòm dù (canopy + dây dù) gắn phía trên nhân vật khi `parachuting === true`.

## Cơ chế gameplay chi tiết
1. **Điều khiển Trực thăng**:
   - Lên/xuống trực thăng bằng phím `F` giống ô tô.
   - `W` / `S`: Nghiêng mũi tiến / lùi.
   - `A` / `D`: Xoay hướng (yaw).
   - `Shift` (hoặc `Space` trong trực thăng): Tăng lực nâng (bay lên).
   - `Ctrl` / `C` (hoặc `handbrake`): Giảm lực nâng (hạ cánh).
   - Bãi đáp trực thăng (`helipad`): 2–3 điểm có chữ `H` vàng trên nền bê tông, đánh dấu trên Minimap.
2. **Nhảy dù từ trên không**:
   - Nhấn `F` khi đang ở trên không -> nhân vật nhảy ra khỏi trực thăng, bắt đầu rơi tự do; trực thăng mất người lái sẽ tự lượn chậm và rơi xuống đất (phát nổ nếu va chạm mạnh!).
   - Nhấn `Space` để bung dù, dùng `W/A/S/D` để điều hướng lượn đến vị trí mong muốn (ví dụ: nóc nhà, đường lớn hoặc thoát vòng vây cảnh sát).
3. **Âm thanh & HUD**:
   - `src/game/audio.ts`: tổng hợp tiếng cánh quạt trực thăng (`chop-chop-chop` LFO low-pass noise) thay đổi tần số khi cất cánh, và tiếng gió rít khi rơi tự do / mở dù.
   - `src/ui/hud.ts`: hiển thị đồng hồ độ cao (`ALT: 42m`) khi đang lái trực thăng hoặc đang nhảy dù, kèm gợi ý `[Space] Bung dù` khi rơi tự do.

## Task list
- [ ] **P1 — Shared Helicopter Physics, Parachute & Protocol**:
  - Cập nhật `shared/config.ts`: thêm `heli` (và tùy chọn `police_heli`) vào `VehicleType` / `VEHICLES`, thêm thông số `HELI_PHYSICS` và `PARACHUTE`.
  - Tạo `shared/sim/helicopter.ts`: hàm `stepHelicopter(...)` xử lý lực nâng, di chuyển 3D `(x, y, z)`, kiểm tra va chạm 3D theo `box.maxY` của các tòa nhà trong `shared/city.ts`.
  - Cập nhật `shared/sim/player.ts`: hỗ trợ trạng thái `parachuting`, tốc độ rơi/lượn dù và tính fall damage khi tiếp đất không mở dù.
  - Cập nhật `shared/protocol.ts`: thêm `y` (cao độ) cho `VehicleRow` hoặc đồng bộ `y` trong `VehicleRow`, thêm cờ `parachuting` và input nâng/hạ độ cao (`lift: number` hoặc tái sử dụng `jump`/`sprint`).
- [ ] **P2 — Server Helicopter Spawns, 3D Collision & Parachute**:
  - Cập nhật `shared/city.ts` & `server/room.ts`: thêm `2–3` bãi đáp `helipad` và spawn trực thăng; mô phỏng bay 3D ở tick 20 Hz; xử lý trực thăng rơi nổ nếu bỏ lái trên cao; đồng bộ trạng thái `parachuting` và fall damage.
- [ ] **P3 — Client 3D Helicopter, Rotor Animation, Parachute & Audio**:
  - `src/render/car.ts` & `src/render/city.ts`: dựng mesh trực thăng (cánh quạt quay mượt theo tốc độ) và vẽ bãi đáp chữ `H`.
  - `src/render/humanoid.ts`: dựng mesh vòm dù khi nhân vật `parachuting`.
  - `src/game/camera.ts`, `src/game/input.ts` & `src/game/game.ts`: điều chỉnh góc camera lùi xa hơn khi bay trực thăng, dự đoán bay & lượn dù mượt mà.
  - `src/ui/hud.ts` & `src/game/audio.ts`: hiển thị độ cao `ALT`, nhắc phím bung dù, và âm thanh cánh quạt/gió.
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/sim.test.ts`: kiểm tra `stepHelicopter` cất cánh/hạ cánh, va chạm tòa nhà theo độ cao `y`, và `stepPlayer` ở trạng thái `parachuting`.
  - Integration test trong `tests/server.test.ts`: lên trực thăng bay lên cao, nhảy ra bung dù và tiếp đất an toàn.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| `shared/city.ts` hiện chỉ tạo `colliders` dạng `Aabb` 2D hoặc có chiều cao khác nhau | Đảm bảo mỗi `building` collider giữ đúng `maxY = building.height` để trực thăng bay cao hơn `maxY` không bị kẹt tường vô hình |
| Trực thăng bay ra khỏi ranh giới bản đồ thành phố | Kẹp tọa độ `(x, z)` trong `WORLD_HALF_SIZE` và giới hạn trần bay `maxY = 85m` |
| Trực thăng bị bỏ rơi trên không hoặc kẹt trên nóc nhà khó lấy lại | Trực thăng bỏ lái trên không sẽ rơi xuống đất và tự hủy/respawn tại Helipad sau `15s` |
