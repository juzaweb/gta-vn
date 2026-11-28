# GTA-VN v9 — Mở rộng Kho vũ khí & Lựu đạn (Shotgun, Carbine, Grenade & Melee)

## Mục tiêu
Làm phong phú trải nghiệm chiến đấu PvP và chống cảnh sát trong GTA-VN bằng bộ vũ khí kinh điển của dòng game GTA:
- **Súng hoa cải (Shotgun)**: Bắn chùm `8` viên đạn (`pellets: 8`) tỏa rộng, sát thương tầm gần cực lớn, thổi bay mục tiêu và gây hư hại mạnh cho xe.
- **Súng trường (Carbine / AK)**: Súng tự động tầm xa, sát thương ổn định, độ chính xác cao hơn `smg`, phù hợp đấu súng đường phố.
- **Lựu đạn nổ (Grenade)**: Vũ khí ném có quỹ đạo parabol vật lý, nảy nhẹ trên mặt đường/tường và phát nổ sau `2.2s` gây sát thương diện rộng (AoE) cho người chơi, NPC và xe cộ.
- **Cận chiến (Gậy bóng chày / Bat)**: Không tốn đạn, tầm đánh `2.2m`, đánh gục nhanh ở cự ly gần và không gây tiếng súng thu hút cảnh sát ngay lập tức.

## Quyết định kiến trúc
- **Tái sử dụng `WeaponSpec.pellets` trong `shared/config.ts` & `shared/sim/combat.ts`**:
  - `WeaponSpec` đã có sẵn trường `pellets: number` và `applySpread(...)`. Chỉ cần mở rộng `WeaponId = 'bat' | 'pistol' | 'smg' | 'shotgun' | 'carbine' | 'grenade'` và vòng lặp `for (let p = 0; p < spec.pellets; p++)` trong `server/room.ts` khi xử lý `ShootMessage`.
- **Server-authoritative Projectile cho Lựu đạn (`shared/sim/grenade.ts` hoặc `server/room.ts`)**:
  - Lựu đạn là thực thể vật lý đơn giản `(id, ownerId, x, y, z, vx, vy, vz, fuseRemaining)` cập nhật ở tick 20 Hz với trọng lực, va chạm `world.colliders` (nảy vận tốc theo trục va chạm với hệ số `0.45`), và phát nổ khi `fuseRemaining <= 0`.
  - Đồng bộ danh sách lựu đạn đang bay trong `SnapshotMessage` (`g?: GrenadeRow[]`) và phát event `{ k: 'explode', ... }` khi nổ (tái sử dụng hiệu ứng nổ xe đã có!).
- **Tích hợp với Cửa hàng Ammu-Nation**:
  - Người chơi mới vào game vẫn có `bat` + `pistol`; có thể mua `smg`, `shotgun`, `carbine` và `grenade` bằng `$money` tại Ammu-Nation (hoặc nhặt rơi từ người chơi/cảnh sát bị hạ).

## Cơ chế gameplay chi tiết
1. **Thông số vũ khí mới (`shared/config.ts`)**:
   - `bat` (phím `1` hoặc `0`): Cận chiến, `damage: 38`, `range: 2.3m`, `fireInterval: 0.45s`, không tốn đạn.
   - `pistol` (phím `2`): Giữ nguyên như hiện tại.
   - `smg` (phím `3`): Giữ nguyên như hiện tại.
   - `shotgun` (phím `4`): `pellets: 8`, `damage: 11/viên` (tổng 88 nếu trúng đủ), `spread: 0.085`, `magSize: 6`, `fireInterval: 0.78s`, `range: 36m`.
   - `carbine` (phím `5`): `damage: 19`, `fireInterval: 0.11s`, `magSize: 30`, `range: 135m`, `spread: 0.014`, `automatic: true`.
   - `grenade` (phím `6` hoặc phím tắt ném nhanh `G`): Tối đa `5` quả, thời gian nổ `2.2s`, bán kính nổ `7.5m`, sát thương tối đa `110` ở tâm nổ (giảm dần theo khoảng cách) + gây `85` damage lên xe trong bán kính.
2. **Hiển thị 3D & Hiệu ứng**:
   - `src/render/humanoid.ts`: tạo mesh riêng cho từng loại vũ khí cầm tay (gậy bóng chày dài, shotgun 2 nòng, carbine có băng đạn cong, quả lựu đạn tròn).
   - `src/render/effects.ts`: vẽ tia đạn shotgun (nhiều tia ngắn cùng lúc), model lựu đạn xoay trên không kèm đèn LED đỏ nhấp nháy, và sóng xung kích khi nổ.
   - `src/game/audio.ts`: tổng hợp âm thanh tiếng nổ `shotgun` trầm dày, tiếng `carbine` đanh, tiếng rút chốt/nảy lựu đạn và tiếng vung gậy `bat`.

## Task list
- [ ] **P1 — Shared Weapon Specs, Grenade Physics & Protocol**:
  - Cập nhật `shared/config.ts`: mở rộng `WeaponId`, `WEAPONS`, `WEAPON_ORDER`, `WEAPON_BY_INDEX`, và thêm `GRENADE` constants.
  - Tạo `shared/sim/grenade.ts`: hàm `stepGrenade(g, dt, colliders)` xử lý trọng lực, nảy tường/mặt đất (`y = 0.15`), và hàm tính sát thương AoE theo khoảng cách.
  - Cập nhật `shared/protocol.ts`: thêm `GrenadeRow` vào `SnapshotMessage` và hỗ trợ `weapon` index `0..5`.
- [ ] **P2 — Server Multi-Pellet, Melee & Grenade Loop**:
  - Cập nhật `server/room.ts`: xử lý bắn nhiều `pellets` (Shotgun), kiểm tra cận chiến hình nón/ray ngắn cho `bat`, spawn & cập nhật `ServerGrenade` mỗi tick, áp dụng AoE damage lên người chơi, police, civilian và xe cộ khi nổ.
- [ ] **P3 — Client Weapon Switching, 3D Models, HUD & Audio**:
  - `src/game/input.ts` & `src/game/game.ts`: phím `1–6` đổi vũ khí, phím `G` ném nhanh lựu đạn, giữ chuột để bắn tự động cho `carbine`/`smg`.
  - `src/render/humanoid.ts` & `src/render/effects.ts`: render model vũ khí mới trên tay nhân vật và render lựu đạn đang bay.
  - `src/ui/hud.ts` & `src/game/audio.ts`: hiển thị icon/tên vũ khí + số lựu đạn trên HUD, thêm âm thanh bắn Shotgun/Carbine/Bat.
- [ ] **P4 — Testing & Verification**:
  - Unit test trong `tests/sim.test.ts`: kiểm tra `stepGrenade` nảy mặt đất/tường, `createLoadout()` với vũ khí mới, và tính sát thương AoE.
  - Integration test trong `tests/server.test.ts`: bắn `shotgun` gây multi-pellet hit, ném `grenade` phát nổ gây sát thương AoE lên mục tiêu và xe.
  - Chạy `npm run typecheck`, `npm test`, `npm run build` và `scripts/smoke.mjs`.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Shotgun gửi 8 event `shot` riêng lẻ mỗi lần bóp cò gây phình snapshot | Gộp hoặc gửi `shot` gọn nhẹ; hoặc client tự fan-out `pellets` hiển thị từ 1 event `shot` kèm seed/góc hoặc tối đa 8 tia ngắn |
| Người chơi spam ném lựu đạn liên tục gây lag hoặc phá hủy hàng loạt xe | Áp dụng `fireInterval = 1.0s` cho `grenade`, giới hạn mang tối đa `5` quả và tối đa `24` quả lựu đạn đang bay cùng lúc trên server |
| Lựu đạn xuyên qua tường mỏng khi ném tốc độ cao | Chia bước di chuyển `stepGrenade` thành các sub-step nhỏ (`<= 0.35m`) trước khi kiểm tra va chạm `colliders` |
