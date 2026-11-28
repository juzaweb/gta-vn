# GTA-VN v7 — Độ xe & Nitro (Los Santos Customs & Nitro)

## Mục tiêu
Biến việc lái xe trong GTA-VN trở nên phấn khích hơn với hệ thống **Độ xe (Vehicle Tuning)** và **Bình tăng tốc Nitro**:
- **Nitro Boost (`Shift` khi lái xe)**: Bơm lực đẩy tức thời cho xe kèm hiệu ứng lửa xanh phun ra từ ống xả, camera zoom nhẹ (`FOV` kick) và âm thanh tăng áp WebAudio.
- **Gara Độ xe (Los Santos Customs)**: Cho phép tiêu `$money` để nâng cấp xe đang lái:
  - Tăng cấp **Động cơ (Engine Lv1–Lv3)** -> tăng `maxSpeed` & `accel`.
  - Lắp **Bình Nitro (Nitro Kit)** -> mở khóa tăng tốc `Shift` và tự hồi bình theo thời gian.
  - Nâng cấp **Giáp xe (Armor Plating)** -> tăng `maxHp` của xe (kết hợp với hệ thống hư hại xe).
  - Lắp **Đèn gầm Neon (Underglow)** -> dải sáng màu nổi bật dưới gầm xe vào ban đêm.

## Quyết định kiến trúc
- **Deterministic Tuning trong `shared/sim/vehicle.ts`**:
  - Mở rộng `stepVehicle` nhận thêm tùy chọn `tuning?: VehicleTuning` (gồm `engineLevel: 0..3`, `nitroActive: boolean`) và `InputMessage` có cờ `boost: boolean` (nhấn `Shift` khi đang ngồi trong xe).
  - Cả client prediction và server authoritative simulation đều chạy cùng hệ số nhân tốc độ/gia tốc từ `engineLevel` và `nitroActive`, đảm bảo không bị giật/reconcile sai khi bật Nitro.
- **Trạng thái Nitro & Tuning trên `ServerVehicle` (`server/room.ts`)**:
  - Mỗi `ServerVehicle` lưu `engineLevel` (`0..3`), `hasNitro: boolean`, `nitro: number` (`0..100`), `neonColor: number` (`0 = tắt`, `1..6 = bảng màu neon`).
  - Nén gọn thông tin nâng cấp vào `VehicleRow` hoặc bitmask `flags` trong `shared/protocol.ts`, và gửi `nitro` (`0..100`) trong `SelfSnapshot` khi đang lái xe.
- **Vị trí Gara Độ xe (`shared/city.ts`)**:
  - Đặt `1–2` điểm **LS Customs** trên bản đồ (tách biệt hoặc cạnh các `CityBlock` loại `'lot'`), đánh dấu icon cờ lê/bánh răng trên Minimap và vòng sáng tím/vàng trên mặt đường.

## Cơ chế gameplay chi tiết
1. **Sử dụng Nitro (`Shift` trong xe)**:
   - Xe mặc định chưa có Nitro (hoặc xe `sport` có sẵn `50%` Nitro, các xe khác lắp tại gara).
   - Khi nhấn giữ `Shift` và đang đạp ga (`throttle > 0`): tiêu hao `25%/s` bình Nitro, tăng `+35%` gia tốc và `+25%` tốc độ tối đa, phun lửa xanh ở đuôi xe.
   - Khi nhả `Shift`: bình Nitro tự hồi chậm `6%/s` (hoặc hồi nhanh khi drift bằng `Space`!).
2. **Menu Độ xe (LS Customs)**:
   - Lái xe vào vùng LS Customs và nhấn `E` để mở menu nâng cấp cho chiếc xe hiện tại:
     - **Động cơ Lv1 / Lv2 / Lv3**: `$150` / `$300` / `$500` (`+10%` / `+20%` / `+30%` tốc độ & gia tốc).
     - **Lắp Bình Nitro**: `$250`.
     - **Đèn gầm Neon (6 màu)**: `$120`.
     - **Gia cố khung xe (+50% Max HP)**: `$200`.
3. **Hiệu ứng Thị giác & Âm thanh**:
   - Đèn gầm Neon: 1 mặt phẳng phát sáng (`MeshBasicMaterial` additive) đặt sát mặt đường dưới gầm xe.
   - Lửa Nitro: 2 cụm hạt/nón lửa xanh-trắng nhấp nháy ở ống xả phía sau xe.
   - Camera (`src/game/camera.ts`): tăng nhẹ `FOV` thêm `+6°–8°` khi đang bật Nitro để tạo cảm giác tốc độ.

## Task list
- [ ] **P1 — Shared Tuning, Nitro Physics & Protocol**:
  - Cập nhật `shared/config.ts`: thêm `TUNING_COSTS`, hệ số `ENGINE_MULTIPLIERS`, `NITRO` spec, và `NEON_COLORS`.
  - Cập nhật `shared/sim/vehicle.ts`: hỗ trợ `VehicleTuning` và `boost` trong `stepVehicle`.
  - Cập nhật `shared/city.ts`: thêm POI `'customs'` (LS Customs).
  - Cập nhật `shared/protocol.ts`: thêm `boost: boolean` vào `InputMessage`, `TuneMessage` (`{ t: 'tune'; upgrade: ... }`), `nitro` vào `SelfSnapshot`, và `tuningMask`/`neon` vào `VehicleRow`.
- [ ] **P2 — Server Vehicle Tuning & Nitro**:
  - Cập nhật `server/room.ts`: xử lý `TuneMessage` tại vị trí LS Customs (trừ `$money`, nâng cấp `ServerVehicle`), cập nhật lượng `nitro` tiêu hao/hồi phục theo tick 20 Hz, áp dụng `stepVehicle` với `tuning`.
- [ ] **P3 — Client Tuning UI, Neon, Exhaust Flame & FOV Kick**:
  - `src/game/input.ts` & `src/net/prediction.ts`: gửi `boost` (phím `Shift` khi ở trong xe) và dự đoán tốc độ Nitro mượt mà.
  - `src/render/car.ts` & `src/render/effects.ts`: thêm đèn gầm Neon và hiệu ứng lửa ống xả Nitro.
  - `src/game/camera.ts`: thêm hiệu ứng tăng `FOV` mượt khi đang bật Nitro.
  - `src/ui/hud.ts` & UI nâng cấp xe: thanh Nitro màu xanh cyan dưới thanh máu xe, và menu chọn nâng cấp LS Customs khi nhấn `E`.
  - `src/game/audio.ts`: tổng hợp âm thanh tiếng rít turbo/Nitro WebAudio.
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/` cho `stepVehicle` với `engineLevel` & `nitroActive`, logic hồi/tiêu hao Nitro và `TuneMessage` validation.
  - Integration test trong `tests/server.test.ts`: lái xe vào LS Customs mua Nitro/Engine và kiểm tra tốc độ/snapshot.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Xe độ Lv3 + Nitro chạy quá nhanh khiến va chạm xuyên tường | `stepVehicle` đã chia nhỏ bước di chuyển (`steps = Math.ceil(abs(travel) / 0.5)`); tăng giới hạn `steps` tối đa lên `6` hoặc `8` khi tốc độ > 40 m/s |
| Người chơi bị mất xe vừa độ khi ra ngoài đi bộ | Giữ nguyên `ServerVehicle` nâng cấp trong thế giới cho đến khi xe bị phá hủy hoặc server restart |
| Client prediction giật khi hết bình Nitro | Client tự mô phỏng mức `nitro` cục bộ theo `dt` và đồng bộ lại từ `SelfSnapshot.nitro` giống cơ chế vị trí |
