# GTA-VN v10 — Băng đảng (Gang/Crew) & Nhà an toàn (Safehouse)

## Mục tiêu
Tăng tính gắn kết xã hội MMO và tạo mục tiêu dài hạn để tiêu `$money` trong GTA-VN:
- **Hệ thống Băng đảng (Gang / Crew)**: Người chơi có thể tạo hoặc gia nhập băng đảng với tên viết tắt `[TAG]` hiển thị trước tên trên đầu và bảng điểm, tắt bắn nhầm đồng đội (Friendly-Fire), thấy vị trí đồng đội trên Minimap và trò chuyện kênh riêng (`/g <nội dung>`).
- **Nhà an toàn (Safehouse)**: Các căn hộ/biệt thự phân bố quanh thành phố mà người chơi có thể mua bằng `$money`. Sở hữu Safehouse cho phép:
  - Hồi sinh ngay tại cửa nhà thay vì điểm spawn ngẫu nhiên.
  - Bước vào vùng cửa nhà (`E`) để **hồi đầy 100 HP**, nạp lại cơ bản và **giảm 1–2 sao truy nã** (ẩn náu khỏi cảnh sát nếu chưa bị nhìn thấy trực tiếp).
  - Lưu trữ **1 chiếc xe cá nhân** (kèm màu sắc/độ xe nếu có) trước cửa Safehouse.

## Quyết định kiến trúc
- **Persistence bằng SQLite (`server/persistence.ts`)**:
  - Tận dụng `data/gta-vn.db` đã có sẵn: thêm bảng `gangs (id, tag, name, color, leader_token, created_at)` và `gang_members (token, gang_id, role)` cũng như `safehouses (poi_id, owner_token, saved_vehicle_type, saved_vehicle_color)`.
  - Dữ liệu băng đảng và chủ sở hữu Safehouse tồn tại qua các lần restart server.
- **Protocol & Snapshot nhẹ (`shared/protocol.ts`)**:
  - Thêm `GangMessage` (`create`, `join`, `leave`, `kick`) và `SafehouseMessage` (`buy`, `rest`, `spawn_toggle`) vào `ClientMessage`.
  - Đồng bộ `gangTag` và `gangColor` trong `JoinMessage`/bảng danh sách người chơi (`roster` event hoặc `WelcomeMessage`/`Snap`) để không làm phình `PlayerRow` mỗi tick.
- **Friendly-Fire Guard (`server/room.ts`)**:
  - Trong `handleShoot` và sát thương nổ/va chạm: nếu `shooter.gangId && shooter.gangId === target.gangId`, bỏ qua sát thương lên đồng đội (vẫn có thể bắn xe trống hoặc địch).

## Cơ chế gameplay chi tiết
1. **Băng đảng (Gang / Crew)**:
   - Lệnh nhanh qua Chat hoặc menu `B` / `G`:
     - Tạo băng đảng: tốn `$300`, chọn `[TAG]` (2–4 ký tự in hoa) và màu biểu tượng (6 màu).
     - Mời / Gia nhập: nhập `[TAG]` hoặc bấm nút mời người chơi gần cạnh.
   - Quyền lợi băng đảng:
     - Hiển thị `[TAG]` màu nổi bật trên nameplate 3D và Leaderboard (`Tab`).
     - Chấm đồng đội trên Minimap có vòng viền màu băng đảng (luôn hiển thị dù ở xa hơn bán kính thường).
     - Chat băng đảng: gõ `/g <tin nhắn>` chỉ thành viên cùng băng đảng nhận được.
2. **Nhà an toàn (Safehouse)**:
   - Đặt `4–6` Safehouse tại các khu vực khác nhau trên `shared/city.ts` (giá từ `$600` khu bình dân đến `$1500` khu trung tâm).
   - Đi tới vòng sáng xanh lá trước cửa nhà và nhấn `E`:
     - Nếu chưa có chủ: hiện hộp thoại **Mua Safehouse** với giá tiền.
     - Nếu là chủ (hoặc thành viên cùng băng đảng được chia sẻ): vào nghỉ ngơi -> hồi đầy `100 HP`, lưu trạng thái xe đang đỗ trước cửa (nếu có), và hạ bớt truy nã nếu đang ở trạng thái `evading`.
     - Cho phép chọn Safehouse làm **điểm hồi sinh mặc định** khi bị hạ.

## Task list
- [x] **P1 — Shared Safehouse POIs, Gang Types & Protocol**:
  - Cập nhật `shared/city.ts`: thêm `4–6` POI loại `'safehouse'` với `id`, `name`, `price`, `spawnPos`, `garagePos`.
  - Cập nhật `shared/config.ts`: thêm `GANG_CREATE_COST`, `GANG_COLORS`, `SAFEHOUSE_CONFIG`.
  - Cập nhật `shared/protocol.ts`: thêm `GangMessage`, `SafehouseMessage`, `gangTag`/`gangColor` vào player metadata và `safehouseStates` khi `welcome`/thay đổi.
- [x] **P2 — SQLite Persistence & Server Logic**:
  - Cập nhật `server/persistence.ts`: thêm schema & hàm CRUD cho `gangs`, `gang_members`, `safehouses`.
  - Cập nhật `server/room.ts`: xử lý tạo/vào/rời băng đảng, lọc chat `/g`, chặn friendly-fire giữa thành viên cùng băng đảng, xử lý mua/nghỉ ngơi tại Safehouse và hồi sinh tại Safehouse của chủ sở hữu.
- [x] **P3 — Client UI, Minimap & 3D World Markers**:
  - `src/render/city.ts` & `src/render/minimap.ts`: vẽ cổng Safehouse với vòng sáng tương tác + icon ngôi nhà trên Minimap, vẽ chấm đồng đội băng đảng nổi bật trên Minimap.
  - `src/ui/hud.ts` & `src/ui/menu.ts`: thêm panel quản lý Băng đảng (tạo/gia nhập/rời), bảng mua/sử dụng Safehouse khi nhấn `E`, và hiển thị `[TAG]` trên nameplate/leaderboard.
- [x] **P4 — Testing & Verification**:
  - Unit test trong `tests/city.test.ts` & `tests/protocol.test.ts`: validate các POI Safehouse, `GangMessage` và `SafehouseMessage`.
  - Integration test trong `tests/server.test.ts`: tạo băng đảng, kiểm tra chặn friendly-fire, mua Safehouse và hồi sinh tại Safehouse.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Người chơi lạm dụng Safehouse để thoát truy nã 5 sao ngay lập tức khi đang bị cảnh sát bắn | Chỉ cho phép hạ sao truy nã khi `evading === true` (không có cảnh sát nhìn thấy trực tiếp) và có cooldown `30s` |
| Trùng `[TAG]` băng đảng hoặc tên chứa ký tự đặc biệt | Validate `[A-Z0-9]{2,4}` trên cả client và server, ràng buộc `UNIQUE` trong SQLite |
| Nhiều người cùng tranh mua 1 Safehouse trong phòng đông | Server kiểm tra giao dịch nguyên tử (atomic check `owner_token === null` và trừ tiền trong 1 transaction SQLite) |
