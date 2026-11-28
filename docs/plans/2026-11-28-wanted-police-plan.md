# GTA-VN v2 — Hệ thống Truy nã & Cảnh sát AI (Wanted Level & Police Pursuit)

## Mục tiêu
Mang trải nghiệm đặc trưng nhất của GTA vào GTA-VN: khi người chơi gây rối (nổ súng nơi công cộng, hạ gục người chơi khác hoặc cảnh sát), hệ thống **Sao Truy nã (1–5 sao)** sẽ kích hoạt. Cảnh sát AI (đi bộ & xe tuần tra có đèn/còi hụ) sẽ truy đuổi và bắn trả theo cấp độ sao, buộc người chơi phải chiến đấu, cướp xe tẩu thoát hoặc ẩn nấp ngoài tầm nhìn để xóa truy nã.

## Quyết định kiến trúc
- **Server-authoritative AI**: Toàn bộ trạng thái `wanted` (0–5 sao), `wantedTimer` (đếm ngược thoát truy nã) và NPC Cảnh sát (`ServerPolice`, `PoliceVehicle`) chạy trên server trong `server/room.ts` ở 20 Hz tick.
- **Tái sử dụng `shared/sim/` & `shared/city.ts`**:
  - Cảnh sát đi bộ dùng `stepPlayer` + `isPositionFree` và `castShot` từ `shared/sim/combat.ts` để bắn hitscan chính xác theo vật cản thành phố.
  - Xe cảnh sát dùng `stepVehicle` từ `shared/sim/vehicle.ts` với AI điều hướng theo lưới đường phố (`WORLD.blockSize`, `WORLD.roadWidth` trong `shared/city.ts`).
- **Protocol gọn nhẹ (`shared/protocol.ts`)**:
  - Thêm `wanted: number` (0–5) và `wantedBlinking: boolean` vào `SelfSnapshot`.
  - Mở rộng `PlayerRow` hoặc thêm mảng `police?: PoliceRow[]` trong `SnapshotMessage` (lọc theo `INTEREST_RADIUS = 120 m` giống người chơi).
  - Thêm loại xe `'police'` vào `VehicleType` trong `shared/config.ts` (kèm đèn chớp xanh-đỏ trên nóc xe).
- **Audio & HUD procedural**:
  - WebAudio synth (`src/game/audio.ts`): tiếng còi hụ cảnh sát (two-tone wail/yelp) phát theo khoảng cách tới xe cảnh sát gần nhất.
  - HUD (`src/ui/hud.ts`): hiển thị 5 ngôi sao góc trên bên phải (dưới `$money`), nhấp nháy khi đang trong trạng thái trốn thoát (`evading`).
  - Minimap (`src/render/minimap.ts`): chấm xanh-đỏ nhấp nháy cho cảnh sát và vùng bán kính truy nã.

## Cơ chế gameplay chi tiết
1. **Tích lũy & Giảm sao Truy nã**:
   - Nổ súng gần người chơi khác hoặc trúng người chơi khác: tối thiểu **1 sao**.
   - Hạ gục 1 người chơi hoặc 1 cảnh sát: **+1 sao** (tối đa **5 sao**).
   - **Thoát truy nã (Cooldown)**: Khi không có cảnh sát nào trong bán kính phát hiện (`POLICE.sightRadius`, ví dụ 45 m, có kiểm tra raycast tầm nhìn), sao bắt đầu nhấp nháy và đếm ngược (`15s + wanted * 5s`). Hết giờ sẽ xóa toàn bộ sao và thưởng nhẹ tiền thoát truy nã (`+$25 * wanted`).
   - **Chết**: Hồi sinh về 0 sao, mất một phần tiền viện phí nhỏ (ví dụ `$50`, không âm).
2. **Cấp độ phản ứng theo số sao**:
   - **1 sao**: 1–2 cảnh sát đi bộ/tuần tra gần nhất áp sát, dùng súng lục (`pistol`), độ chính xác thấp.
   - **2 sao**: Thêm 1 xe cảnh sát (`police`) truy đuổi trên đường, 2 sĩ quan.
   - **3 sao**: Tối đa 2 xe cảnh sát + sĩ quan dùng `smg`, độ chính xác trung bình.
   - **4–5 sao**: Tối đa 3 xe cảnh sát + 4–6 sĩ quan tinh nhuệ, spawn ở rìa `INTEREST_RADIUS` phía trước hướng di chuyển của mục tiêu để chặn đầu.
3. **Tương tác với thế giới hiện có**:
   - Người chơi có thể bắn hạ cảnh sát để nhận thưởng nhỏ (`+$20`) hoặc cướp xe cảnh sát (`F`) khi cảnh sát đã bị hạ hoặc rời xe.
   - Killfeed hiển thị sự kiện hạ gục cảnh sát / bị cảnh sát hạ gục.

## Task list
- [ ] **P1 — Shared config & protocol**:
  - Thêm `POLICE` config (max units, sight radius, evade duration, accuracy, rewards) và `VehicleType = 'sedan' | 'sport' | 'truck' | 'police'` vào `shared/config.ts`.
  - Cập nhật `shared/protocol.ts` (`PROTOCOL_VERSION`, `SelfSnapshot.wanted`, `SelfSnapshot.evading`, `PoliceRow` trong `SnapshotMessage`) và validator.
- [ ] **P2 — Server Police AI & Wanted system**:
  - Tạo `server/police.ts` quản lý pool cảnh sát đi bộ & xe cảnh sát, state machine (`patrol` → `chase` → `combat` → `dead/despawn`), pathfinding đơn giản theo trục đường phố `shared/city.ts`.
  - Tích hợp vào `server/room.ts`: cập nhật `wanted` khi bắn/giết, trừ sao khi thoát tầm nhìn, reset sao khi chết, đưa `police` vào `buildSnapshot` theo `INTEREST_RADIUS`.
  - Lưu/không lưu `wanted` (reset về 0 khi disconnect để tránh spawn chết ngay khi vào lại).
- [ ] **P3 — Client Render, Audio, HUD & Minimap**:
  - `src/render/humanoid.ts`: thêm skin đồng phục cảnh sát (xanh đậm + mũ/huy hiệu procedural).
  - `src/render/car.ts`: thêm mẫu xe `'police'` (trắng-đen + thanh đèn xanh/đỏ nhấp nháy theo thời gian).
  - `src/ui/hud.ts` + `src/styles.css`: thanh 5 sao truy nã góc trên phải với hiệu ứng nhấp nháy khi `evading`.
  - `src/render/minimap.ts`: vẽ icon cảnh sát (chấm xanh/đỏ nhấp nháy).
  - `src/game/audio.ts`: tổng hợp âm thanh còi hụ cảnh sát (WebAudio oscillator) dựa theo khoảng cách tới xe cảnh sát gần nhất.
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/` cho logic tính sao, evade timer, và `PoliceRow` protocol validation.
  - Integration test trong `tests/server.test.ts`: bắn người chơi tăng sao, cảnh sát spawn trong snapshot, chết reset sao.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và smoke test `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Xe cảnh sát kẹt vào tòa nhà khi rẽ góc | Dùng ray/probe phía trước xe; nếu vận tốc thấp > 1.5s thì lùi nhẹ + bẻ lái hoặc despawn ngoài tầm nhìn người chơi |
| Quá nhiều NPC làm tụt tick 20 Hz | Giới hạn tổng NPC toàn server (ví dụ tối đa 16 cảnh sát + 6 xe) và chia tải AI |
| Bắn tường làm tăng sao oan | Chỉ tăng sao khi đạn trúng người chơi/cảnh sát hoặc bắn ở khoảng cách gần người chơi khác |
| Cảnh sát bắn quá rát gây ức chế | Giới hạn `fireInterval` của AI chậm hơn người chơi và thêm `aiSpread` theo cấp sao |
