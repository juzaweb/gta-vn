# GTA-VN v4 — Vòng lặp Kinh tế, Cửa hàng & Phi vụ (Economy, Shops & Missions)

## Mục tiêu
Hoàn thiện vòng lặp gameplay đặc trưng của GTA (**Kiếm tiền → Nâng cấp trang bị → Rửa truy nã → Phi vụ lớn hơn**):
- **Ammu-Nation (Cửa hàng Vũ khí & Giáp)**: Cho phép tiêu `$money` để mua vũ khí mới (`shotgun`, `rifle`), nạp đầy đạn dự trữ, và mua **Giáp (`armor`, tối đa 100)**.
- **Pay 'n' Spray (Gara Sửa xe & Xóa Truy nã)**: Lái xe vào gara trả phí (`$100`) để sửa chữa, đổi màu sơn xe ngẫu nhiên và **xóa ngay lập tức toàn bộ Sao Truy nã** (nếu cảnh sát không nhìn thấy trực tiếp lúc vào gara hoặc theo cơ chế cooldown).
- **Phi vụ Thành phố (Missions — Cướp Tiệm & Giao Hàng Lậu)**: Các điểm tương tác trên bản đồ cho phép người chơi nhận nhiệm vụ kiếm tiền thưởng lớn (`$150–$400`), tạo xung đột tự nhiên với Cảnh sát AI và người chơi khác.

## Quyết định kiến trúc
- **Điểm dịch vụ cố định theo `CityLayout` (`shared/city.ts`)**:
  - Sinh deterministic các **POI (Points of Interest)** dựa trên `CityLayout.blocks` (`kind === 'lot'` hoặc ven đường):
    - `2` điểm **Ammu-Nation** (màu đỏ/vàng).
    - `2` gara **Pay 'n' Spray** (màu xanh dương/xanh lá, đủ rộng để lái xe vào).
    - `3–4` điểm **Tiệm tạp hóa / Kho hàng (Robbery & Delivery)** để kích hoạt phi vụ.
  - Cả server và client dùng chung tọa độ POI từ `shared/city.ts` nên minimap, 3D marker và kiểm tra khoảng cách trên server luôn đồng bộ tuyệt đối.
- **Mở rộng Vũ khí & Giáp (`shared/config.ts`, `shared/sim/combat.ts`)**:
  - Thêm `shotgun` (index `2`, `pellets: 6`, sát thương gần cực mạnh, `spread` cao) và `rifle` (index `3`, `automatic: true`, tầm xa, sát thương ổn định) vào `WEAPONS` và `WEAPON_ORDER`. `castShot` đã hỗ trợ `pellets` trên cấu hình `WeaponSpec`, chỉ cần mở rộng `Loadout` để theo dõi vũ khí đã mở khóa (`unlockedWeapons`) và phím `3`, `4` trên client.
  - Thêm `armor` (`0..100`) vào `ServerPlayer` và `SelfSnapshot`: khi nhận sát thương đạn/nổ, giáp hấp thụ trước (`100%` hoặc `75%`) rồi mới trừ `hp`.
- **Protocol & Persistence (`shared/protocol.ts`, `server/persistence.ts`)**:
  - Tăng `PROTOCOL_VERSION` khi cập nhật protocol.
  - Thêm `ClientMessage`:
    - `{ t: 'interact' }` (phím `E`): tương tác với POI gần nhất (mở/mua tại Ammu-Nation, kích hoạt Pay 'n' Spray, hoặc bắt đầu Cướp tiệm / Nhận hàng).
    - `{ t: 'shop'; item: 'shotgun' | 'rifle' | 'armor' | 'ammo' | 'heal' }`: gửi yêu cầu mua hàng lên server để xác thực tiền & khoảng cách tại Ammu-Nation.
  - Mở rộng `SelfSnapshot`: thêm `armor: number`, `unlockedWeapons: number` (bitmask), và trạng thái nhiệm vụ đang làm (`mission?: { kind: 'robbery' | 'delivery'; x: number; z: number; timeLeft: number; progress: number }`).
  - Lưu `armor` và `unlocked_weapons` (hoặc giữ vũ khí theo phiên/lưu SQLite trong `server/persistence.ts`) để đồng bộ trải nghiệm lâu dài.

## Cơ chế gameplay chi tiết
1. **Ammu-Nation & Giáp (`armor`)**:
   - Đứng trong vòng sáng Ammu-Nation (`radius = 3.5 m`) và nhấn `E` để mở menu mua nhanh (overlay gọn nhẹ, tự đóng khi nhấn `Esc`/`E` hoặc bước ra xa):
     - **Giáp chống đạn (+100 Armor)**: `$120`
     - **Hồi máu đầy (Medkit)**: `$60`
     - **Súng Shotgun (`3`)**: `$300` (kèm đạn)
     - **Súng Trường / Rifle (`4`)**: `$450` (kèm đạn)
     - **Nạp đầy đạn tất cả súng**: `$50`
   - Server kiểm tra vị trí người chơi có thực sự ở gần Ammu-Nation và đủ `$money` trước khi trừ tiền và cấp trang bị.
2. **Pay 'n' Spray (Sửa xe & Rửa sao)**:
   - Người chơi phải **đang ngồi trong xe** và lái vào vùng Pay 'n' Spray (`radius = 4.5 m`), nhấn `E` (hoặc tự kích hoạt sau `0.5s` dừng hẳn trong gara):
     - Trừ `$100` (nếu không đủ tiền thì thông báo trên HUD).
     - Đổi `colorIndex` của xe sang màu ngẫu nhiên khác, hồi đầy `hp` của xe (nếu đã tích hợp hư hại xe), và **xóa `wanted = 0`** ngay lập tức.
     - Kèm cooldown `30s` mỗi người chơi để tránh lạm dụng đứng lì trong gara bắn cảnh sát.
3. **Phi vụ Thành phố (Missions)**:
   - **Cướp Tiệm (Store Robbery)**:
     - Đến điểm Tiệm tạp hóa, nhấn `E` -> lập tức lên **2 sao truy nã** và bắt đầu đếm ngược `15s` giữ vị trí trong bán kính `8 m` quanh tiệm.
     - Hoàn thành: nhận `$200–$300` và tiệm vào thời gian hồi (`90s` toàn server). Nếu rời khỏi vùng `8 m` hoặc chết -> phi vụ thất bại.
   - **Giao Hàng Lậu (Smuggler Delivery)**:
     - Nhận gói hàng tại kho -> minimap & thế giới 3D hiện cột sáng đích đến cách đó `200–350 m`, giới hạn `60s`.
     - Đến đích trong thời gian quy định -> nhận `$250` (hoặc `$350` nếu hoàn thành khi đang bị truy nã). Người chơi khác có thể hạ người đang giữ hàng để cướp tiền thưởng!

## Task list
- [ ] **P1 — Shared POIs, Weapons & Protocol**:
  - Cập nhật `shared/city.ts`: thêm `PoiPoint` (`kind: 'ammu' | 'spray' | 'robbery' | 'delivery'`) sinh deterministic từ `CityLayout`.
  - Cập nhật `shared/config.ts`: thêm `shotgun` và `rifle` vào `WEAPONS` / `WEAPON_ORDER`, thêm `SHOP_PRICES`, `PAY_N_SPRAY`, `MISSIONS` config.
  - Cập nhật `shared/sim/combat.ts`: hỗ trợ `pellets` trong lượt bắn server/client, thêm `unlocked` bitmask vào `Loadout`.
  - Cập nhật `shared/protocol.ts`: thêm `InteractMessage`, `ShopMessage`, mở rộng `SelfSnapshot` (`armor`, `weaponsMask`, `mission`), cập nhật validator.
- [ ] **P2 — Server Economy, Shops & Missions**:
  - Tạo `server/missions.ts` (`MissionManager`): quản lý cooldown các tiệm cướp, tiến trình giữ vị trí `robbery`, và hợp đồng `delivery` cho từng người chơi.
  - Cập nhật `server/room.ts`: xử lý `shop` và `interact` (Ammu-Nation, Pay 'n' Spray, bắt đầu phi vụ), trừ giáp `armor` trước khi trừ `hp`, và phát sự kiện thông báo thưởng/mua hàng.
  - Cập nhật `server/persistence.ts`: lưu thêm `armor` và `unlocked_weapons` vào bảng `players` trong SQLite (kèm `ALTER TABLE` migration an toàn cho DB cũ).
- [ ] **P3 — Client 3D Markers, Shop UI, HUD & Minimap**:
  - `src/render/city.ts` & `src/render/effects.ts`: dựng biển hiệu/cổng gara procedural cho Ammu-Nation, Pay 'n' Spray và vòng sáng/cột beacon nhiệm vụ.
  - `src/ui/shop.ts` (hoặc mở rộng `src/ui/hud.ts`) + `src/styles.css`: popup mua sắm Ammu-Nation gọn nhẹ (hỗ trợ phím số `1–5` hoặc click), hiển thị thanh **Giáp (xanh dương)** cạnh thanh Máu, và bộ đếm thời gian Phi vụ trên HUD.
  - `src/render/minimap.ts`: vẽ icon chữ/ký hiệu cho Ammu-Nation (`A`), Pay 'n' Spray (`S`), Tiệm cướp (`$`), và điểm giao hàng đích.
  - `src/game/input.ts` & `src/game/game.ts`: thêm phím `E` (tương tác), phím `3`/`4` (đổi Shotgun/Rifle), và xử lý mở/đóng menu shop mượt mà với Pointer Lock.
  - `src/game/audio.ts`: thêm âm thanh mua hàng / tiếng xịt sơn gara / tiếng chuông báo cướp & hoàn thành phi vụ, cùng tiếng súng Shotgun & Rifle.
- [ ] **P4 — Testing & Verification**:
  - Viết unit test trong `tests/`: logic trừ giáp `armor`, `pellets` của Shotgun, `ShopMessage` / `InteractMessage` validation, và SQLite migration trong `persistence.ts`.
  - Viết integration test trong `tests/server.test.ts`: mua vũ khí/giáp tại Ammu-Nation, lái xe vào Pay 'n' Spray xóa sao truy nã, hoàn thành phi vụ Cướp tiệm nhận tiền.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và smoke test `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Pointer Lock bị kẹt khi mở UI cửa hàng Ammu-Nation | Tự động `document.exitPointerLock()` khi mở shop và hỗ trợ chọn nhanh bằng phím `1–5` hoặc click chuột; đóng shop sẽ nhắc click lại để khóa chuột |
| DB SQLite cũ thiếu cột `armor` / `unlocked_weapons` | Chạy kiểm tra `PRAGMA table_info(players)` khi khởi tạo `ProfileStore` và `ALTER TABLE ADD COLUMN` nếu chưa có |
| Người chơi spam Pay 'n' Spray liên tục để bất tử trước cảnh sát | Áp dụng cooldown `30s` giữa các lần sử dụng Pay 'n' Spray cho mỗi người chơi |
| Bắn Shotgun (`6` pellets) gây spam 6 `GameEvent` `shot` mỗi phát | Gộp hoặc chỉ gửi 1-3 tia đại diện, hoặc tối ưu event `shot` gọn nhẹ để không vượt `MAX_MESSAGE_BYTES` |
