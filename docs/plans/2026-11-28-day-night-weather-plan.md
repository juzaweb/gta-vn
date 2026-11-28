# GTA-VN v6 — Chu kỳ Ngày/Đêm, Thời tiết & Đèn thành phố (Day/Night Cycle & Weather)

## Mục tiêu
Tạo chiều sâu thị giác và không khí điện ảnh đặc trưng của GTA bằng hệ thống thời gian & thời tiết đồng bộ toàn server:
- **Chu kỳ Ngày/Đêm 24h**: Ánh sáng mặt trời thay đổi mượt mà từ bình minh, trưa nắng, hoàng hôn cam rực đến đêm tối.
- **Đèn Thành phố & Đèn Xe**: Ban đêm, đèn đường, đèn pha xe (`L` để bật/tắt, tự bật khi trời tối) và cửa sổ các tòa nhà tự động phát sáng.
- **Thời tiết Động (Clear / Rain / Fog)**: Mưa rơi kèm hạt nước trên camera/mặt đất, sương mù nhẹ và âm thanh tiếng mưa/sấm rền WebAudio.

## Quyết định kiến trúc
- **Server-authoritative Clock & Weather (`server/room.ts`, `shared/config.ts`)**:
  - Server giữ đồng hồ thế giới `worldTime` (`0..1`, đại diện `00:00` → `24:00`, ví dụ 1 ngày game = `12` phút thực tế) và `weather` (`'clear' | 'rain' | 'fog'`), chuyển đổi ngẫu nhiên mỗi `3–5` phút.
  - Gửi `worldTime` và `weather` trong `WelcomeMessage` và cập nhật nhẹ trong `SnapshotMessage` (hoặc mỗi giây / khi đổi thời tiết) để mọi người chơi nhìn thấy cùng một bầu trời.
- **Tối ưu GPU Three.js (`src/render/scene.ts`, `src/render/city.ts`, `src/render/car.ts`)**:
  - **Cửa sổ tòa nhà phát sáng**: Không tạo thêm hàng nghìn mesh đèn tốn draw-call; dùng canvas texture `emissiveMap` trên vật liệu tòa nhà trong `src/render/city.ts` và điều chỉnh `emissiveIntensity` theo `worldTime` (ban ngày `0`, ban đêm `0.85`).
  - **Đèn pha xe (`car.ts`)**: Dùng mesh chùm sáng bán trong suốt (`ConeGeometry` additive blending) gắn trước 2 đèn pha xe (không cần tạo nhiều `SpotLight` thật gây tụt FPS), kết hợp 1 `SpotLight` duy nhất cho xe người chơi đang lái.
  - **Đèn đường**: Tạo các cột đèn tại ngã tư bằng `InstancedMesh` với bóng đèn phát sáng vào ban đêm.
- **Không ảnh hưởng vật lý deterministic (`shared/sim/`)**:
  - Giữ nguyên `stepVehicle` và `stepPlayer` để không làm lệch client prediction/reconciliation (hoặc chỉ giảm nhẹ độ bám đường khi trời mưa nếu đồng bộ `weather` vào `stepVehicle`).

## Cơ chế gameplay chi tiết
1. **Chu kỳ Ngày/Đêm (24h)**:
   - `06:00–08:00`: Bình minh ánh hồng/vàng, sương nhẹ.
   - `08:00–17:00`: Ban ngày sáng rõ (`DirectionalLight` chiếu góc cao).
   - `17:00–19:30`: Hoàng hôn màu cam-tím rực rỡ.
   - `19:30–06:00`: Ban đêm xanh đậm, sao trời nhẹ, cửa sổ tòa nhà và đèn đường bật sáng; đèn pha xe tự động bật (người chơi có thể nhấn `L` để bật/tắt thủ công).
2. **Thời tiết (`clear`, `rain`, `fog`)**:
   - `rain`: Sinh hệ thống hạt mưa (`Points` buffer geometry chạy quanh camera người chơi), tăng độ ẩm/tối nhẹ bầu trời, phát âm thanh tiếng mưa rơi rào rào (`src/game/audio.ts`).
   - `fog`: Tăng mật độ `THREE.FogExp2` tạo cảm giác sương mù buổi sáng/đêm.
3. **Đồng hồ trên HUD (`src/ui/hud.ts`)**:
   - Hiển thị giờ trong ngày (ví dụ `21:45`) và biểu tượng thời tiết nhỏ gọn ở góc HUD.

## Task list
- [ ] **P1 — Shared Time & Weather Protocol**:
  - Thêm `TIME_CYCLE` (độ dài 1 ngày game) và `WeatherKind = 'clear' | 'rain' | 'fog'` vào `shared/config.ts`.
  - Thêm `worldTime: number` và `weather: WeatherKind` vào `WelcomeMessage` / `SnapshotMessage` (hoặc optional field) trong `shared/protocol.ts`, thêm cờ đèn pha trong `VehicleRow` hoặc `InputMessage` nếu đồng bộ phím `L`.
- [ ] **P2 — Server World Clock & Weather**:
  - Cập nhật `server/room.ts`: tiến `worldTime` theo `dt`, chuyển đổi `weather` định kỳ với thời lượng ngẫu nhiên, gửi kèm trong `welcome` và `snap`.
- [ ] **P3 — Client Sky, Lighting, Emissive City, Headlights & Rain**:
  - `src/render/scene.ts`: nội suy màu nền trời, sương mù (`Fog`), cường độ & góc `DirectionalLight` + `HemisphereLight` theo `worldTime`.
  - `src/render/city.ts`: thêm `emissiveMap` cửa sổ sáng cho tòa nhà và cột đèn đường `InstancedMesh` bật sáng ban đêm.
  - `src/render/car.ts`: thêm 2 cụm đèn pha + chùm sáng giả lập (và `SpotLight` cho xe đang lái), điều khiển bằng phím `L` (`src/game/input.ts`) hoặc tự động ban đêm.
  - `src/render/effects.ts`: thêm hiệu ứng hạt mưa (`RainSystem`) bám theo vị trí camera.
  - `src/game/audio.ts` & `src/ui/hud.ts`: thêm tiếng mưa nền WebAudio và đồng hồ `HH:MM` trên HUD.
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/` cho hàm tính `worldTime` wrap-around `0..1`, chuyển đổi thời tiết, và protocol validation.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs` (kiểm tra screenshot khung hình ban đêm/ngày).

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Thêm nhiều đèn (`PointLight`/`SpotLight`) làm tụt FPS trình duyệt | Chỉ dùng tối đa `1` `SpotLight` cho xe của người chơi hiện tại; toàn bộ đèn đường, đèn pha xe khác và cửa sổ dùng `emissive` / `MeshBasicMaterial` additive |
| Hạt mưa gây rối mắt hoặc tốn CPU | Dùng 1 `THREE.Points` cố định (ví dụ `600` hạt) wrap trong hộp `30x20x30 m` quanh camera trên GPU/vertex hoặc vòng lặp nhẹ |
| Ban đêm quá tối không nhìn thấy đường/người chơi | Giữ mức sáng tối thiểu (`HemisphereLight` intensity `>= 0.28`) và màu nền xanh đêm thay vì đen tuyệt đối |
