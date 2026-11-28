# GTA-VN v8 — Bắn súng từ xe (Drive-By), Ghế phụ & Đài Radio trên xe

## Mục tiêu
Biến những pha rượt đuổi bằng xe trong GTA-VN thành trải nghiệm đúng chất GTA:
- **Drive-By Shooting**: Cho phép người chơi đang ngồi trong xe (cả tài xế lẫn ghế phụ) giơ súng `pistol` hoặc `smg` bắn ra ngoài cửa sổ theo hướng camera.
- **Ghế phụ (Passenger Seats)**: Mỗi xe `sedan` / `sport` / `police` / `truck` hỗ trợ thêm ghế phụ (tối thiểu 1 ghế phụ phía trước, `sedan`/`police` có thể 1–3 ghế phụ), cho phép đồng đội hoặc người chơi khác leo lên cùng xe (`F` khi xe đã có tài xế).
- **Đài phát thanh trên xe (Car Radio)**: Tự động phát nhạc nền tổng hợp bằng WebAudio theo 4 kênh (`V-Rock Synth`, `Saigon Lo-Fi`, `Phonk 808`, `Police Scanner`, và `Tắt Radio`), hiển thị banner tên kênh góc trên màn hình mỗi khi lên xe hoặc đổi kênh (`Q` / `Tab` / `N`).

## Quyết định kiến trúc
- **Multi-seat Vehicle State (`server/room.ts`, `shared/protocol.ts`)**:
  - Thay `driverId` đơn lẻ bằng cấu trúc ghế: `driverId: number` (ghế `0`) và `passengers: number[]` (ghế `1..maxSeats-1`), kèm `seatIndex` trong `SelfSnapshot` (`-1` nếu đi bộ, `0` = tài xế, `>= 1` = ghế phụ).
  - Trong `PlayerRow`, có thể giữ `inVehicle` và tính vị trí ngồi tương ứng theo offset cục bộ của từng ghế dựa trên `vehicle.yaw`.
- **Drive-By Combat (`shared/sim/combat.ts`, `server/room.ts`)**:
  - Cho phép `ShootMessage` hợp lệ ngay cả khi `player.inVehicle > 0`, giới hạn vũ khí Drive-By ở `pistol` và `smg` (không cho dùng súng hạng nặng/cận chiến khi đang lái).
  - Truyền `ignoreVehicleId = player.inVehicle` vào `castShot(...)` (đã có sẵn tham số này trong `shared/sim/combat.ts`!) để đạn không tự va vào chính chiếc xe mình đang ngồi.
  - Xuất phát điểm tia đạn (`origin`) đặt cao ngang cửa sổ xe (`y = 1.25`) và lệch nhẹ về phía cửa sổ theo hướng ngắm.
- **Client-only Procedural Car Radio (`src/game/audio.ts`, `src/ui/hud.ts`)**:
  - Toàn bộ Radio chạy 100% ở client bằng WebAudio API (sequencer loop nhẹ theo BPM, synth bass/lead/hi-hat, và nhiễu bộ đàm cảnh sát cho kênh `Police Scanner`), không tốn băng thông server.
  - Lưu kênh yêu thích của người chơi vào `localStorage` để tự bật lại khi lên xe tiếp theo.

## Cơ chế gameplay chi tiết
1. **Lên xe làm tài xế vs. Ghế phụ (`F`)**:
   - Xe trống: nhấn `F` -> vào ghế tài xế (`seat = 0`), điều khiển xe bình thường.
   - Xe đã có tài xế (và còn chỗ trống): nhấn `F` -> vào ghế phụ đầu tiên còn trống (`seat >= 1`). Ghế phụ không điều khiển `throttle`/`steer`, chỉ xoay camera ngắm và bắn.
   - Nếu tài xế xuống xe hoặc bị hạ, ghế phụ có thể xuống xe bằng `F` hoặc tự chuyển sang ghế lái nếu nhấn `F` lần nữa (hoặc giữ nguyên cơ chế xuống xe bằng `F`).
2. **Drive-By Shooting**:
   - Khi ở trong xe, người chơi vẫn dùng chuột trái để bắn `pistol` / `smg`, phím `R` để nạp đạn, `1`/`2` để đổi súng Drive-By.
   - Hiển thị tâm ngắm (crosshair) ở chế độ Drive-By và tia lửa/tracer xuất phát từ cửa sổ xe.
   - Trên model người chơi (`src/render/humanoid.ts`), khi ngồi trong xe và vừa bắn (`shotAt` gần đây), nhân vật hơi nghiêng/giơ tay qua cửa sổ xe.
3. **Đài Radio trên xe**:
   - Kênh 0: **Tắt Radio**
   - Kênh 1: **Saigon Lo-Fi** (90 BPM, hợp âm chill + vinyl crackle nhẹ)
   - Kênh 2: **V-Rock Synth** (118 BPM, bassline synthwave + arpeggio)
   - Kênh 3: **Night Phonk** (130 BPM, cowbell + sub-bass 808)
   - Kênh 4: **Police Scanner** (tiếng rè radio + bíp bộ đàm + thông báo tổng hợp khi có sao truy nã)
   - Nhấn `N` (hoặc cuộn chuột giữa khi đang lái) để chuyển kênh; hiện banner nổi mượt 2.5 giây.

## Task list
- [ ] **P1 — Shared Multi-seat & Drive-By Rules**:
  - Cập nhật `shared/config.ts`: thêm `seats` (số ghế) và `seatOffsets` cho từng `VehicleType` (`sedan: 4`, `police: 4`, `sport: 2`, `truck: 2`), thêm danh sách `DRIVEBY_WEAPONS`.
  - Cập nhật `shared/protocol.ts`: thêm `seat: number` vào `SelfSnapshot`, hỗ trợ thông tin hành khách trong `VehicleRow` hoặc `PlayerRow`.
- [ ] **P2 — Server Passenger & Drive-By Validation**:
  - Cập nhật `server/room.ts`: quản lý mảng `seats` trên `ServerVehicle`, xử lý `enter`/`exit` cho cả tài xế và ghế phụ, cập nhật vị trí hành khách đồng bộ theo xe ở mỗi tick.
  - Mở khóa `handleShoot` khi `inVehicle > 0` với vũ khí thuộc `DRIVEBY_WEAPONS` và truyền `ignoreVehicleId = player.inVehicle` vào `castShot`.
- [ ] **P3 — Client Drive-By Aiming, Passenger Sync & Car Radio**:
  - `src/game/game.ts` & `src/game/input.ts`: phân biệt điều khiển xe (`seat === 0`) và ngồi ghế phụ (`seat > 0`), cho phép bắn & nạp đạn trong xe, thêm phím `N` đổi kênh Radio.
  - `src/game/audio.ts`: thêm `CarRadioEngine` tổng hợp 4 kênh nhạc WebAudio và tự mute khi xuống xe hoặc mở chat.
  - `src/ui/hud.ts` & `src/styles.css`: thêm banner Radio kiểu bánh xe/hộp thông báo góc trên và chỉ báo ghế (`Tài xế` / `Ghế phụ`).
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/sim.test.ts` cho `castShot` với `ignoreVehicleId` khi bắn từ trong xe.
  - Integration test trong `tests/server.test.ts`: 2 người chơi cùng lên 1 xe (1 tài xế, 1 ghế phụ), ghế phụ bắn trúng mục tiêu bên ngoài mà không bắn trúng xe mình.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Bắn từ trong xe tự trúng hitbox xe đang ngồi | Truyền `ignoreVehicleId = player.inVehicle` vào `castShot` và đặt `origin` lệch ra rìa bán kính xe |
| Tài xế thoát game/ngắt kết nối giữa chừng khi đang chở ghế phụ | Khi `removePlayer` hoặc `exitVehicle` với `seat === 0`, dọn sạch ghế `0` để xe dừng tự nhiên bằng `drag`; ghế phụ vẫn có thể xuống xe bình thường |
| WebAudio Radio gây rè/tốn CPU trên trình duyệt | Dùng tối đa 2–3 oscillator/gain node tái sử dụng theo `AudioContext.currentTime` scheduler, tự dừng hoàn toàn khi `inVehicle === 0` |
