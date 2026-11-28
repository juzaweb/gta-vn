# GTA-VN v16 — Thế giới Tiểu Hành Tinh 2880 m (Asteroid World)

## Mục tiêu

Nâng thế giới từ **một ô vuông 576 m có tường bao** thành **một tiểu hành tinh 2880 × 2880 m có địa hình thật**, để cảm giác "thành phố lớn" đến từ địa lý chứ không từ số mét:

1. **Hình dạng tiểu hành tinh**: khối đất bất quy tắc (bờ biển gợn sóng + vịnh + mũi đất) nổi giữa **khoảng không vũ trụ**, không còn 4 bức tường AABB. Rơi khỏi rìa = rơi vào vũ trụ.
2. **Địa hình thật, đi được**: đồi, núi, hẻm núi, miệng hố va chạm — tất cả nằm trong `heightfield` deterministic và ảnh hưởng tới di chuyển, tầm nhìn, tốc độ xe.
3. **Xe có trục Y**: dốc, cầu vượt, hầm xuyên núi. Đây là refactor lớn nhất: `CarState` hiện là 2D thuần.
4. **Collision dọc cho người đi bộ**: hầm bộ hành, mái nhà, cầu thang, ban công.
5. **Thành phố trong tiểu hành tinh**: giữ 864 m downtown hiện tại làm lõi, bọc ngoài bằng 4 vùng địa lý có luật riêng.

Kết quả đo được của bản mẫu (xem §2): **4.14 km² đất liền**, cao độ −52…+177 m, 63% diện tích trung tâm có độ dốc < 6° (đủ để xây).

**Ngoài phạm vi**: nước/bơi lội, vật lý không trọng lực, quỹ đạo/thiên văn thật, nhiều tiểu hành tinh.

---

## 1. Số đo hiện trạng (baseline, đo trên code hôm nay)

| Chỉ số | Hiện tại | Ghi chú |
|---|---|---|
| Kích thước | 576 × 576 m = 0.33 km² | `WORLD = {blocksX: 8, blockSize: 56, roadWidth: 16}` |
| Toà nhà | 152 | `subdivide` đệ quy 2 cấp |
| Collider | 156 | 152 toà + 4 tường bao |
| POI | 24 | 73 POI/km² — quá dày |
| Xe đỗ | 48 | `MAX_VEHICLES` |
| Chiều cao | 8–39 m, TB 18.8 | `boost` theo khoảng cách tâm |
| `resolveCircle` | **2.0 µs**/call (156 box) | quét tuyến tính toàn bộ collider |
| `resolveCircle` @ 2880 m | **49.2 µs**/call (4757 box) | → phải có spatial grid |
| LOS ray @ 2880 m | **222 µs**/call | cảnh sát bắn 20 phát/tick = 4.4 ms/tick |
| Ground texture | 2048² cho 576 m = **3.5 px/m** | @2880 m = 0.71 px/m (vạch kẻ biến mất) |
| `fogFar` | 360–460 m | @576 m nhìn thấy mép map |
| `INTEREST_RADIUS` | 120 m | @2880 m chỉ thấy 0.8% map |
| Xe | **2D thuần** (`CarState = {x,z,yaw,speed,steer}`) | không có `y`, không có `pitch/roll` |
| Player | có `y`, `supportHeight()` lọc `maxY` | nhưng `resolveCircle` **bỏ qua `minY`** → không thể làm hầm |

### 1.1 Bốn phát hiện quyết định thiết kế

**(a) Hiệu năng không phải nút thắt.** 2880 m với 4757 collider chỉ tốn ~46% 1 core nếu quét tuyến tính. Thêm grid thì còn ~3%. Không cần lo performance, cần lo **nội dung**.

**(b) `resolveCircle` hiện tại không thể làm hầm.** Nó chỉ so `box.maxY <= feetY + 0.02`, hoàn toàn bỏ qua `minY`. Đo thực tế: player đứng trong hầm (mái `y 7..8.5`) bị **đẩy văng ra khỏi hầm**. Đã kiểm chứng bản sửa có `headY`: hầm đi được, mái đi được, tường vẫn chặn.

**(c) Xe 2D là refactor bắt buộc, không phải tuỳ chọn.** `CarState` không có `y`. `VehicleRow` **đã có** ô `y` (index 3) nhưng `server/room.ts:2495` luôn gửi `0` cho xe. `src/net/prediction.ts:123` hardcode `this.state.y = 0`. Cần: thêm `y/vy/pitch/roll` vào `CarState`, sửa 3 chỗ gửi/nhận, sửa `stepVehicle`.

**(d) Xuống dốc cần "step-down snap", không chỉ gravity.** Đo trên đồi 20°: mode gravity thuần → **676/900 tick bay khỏi mặt đất** (nảy liên tục). Mode có snap → **0/900**. Phải sửa `stepPlayer`.

---

## 2. Bản mẫu địa hình tiểu hành tinh (đã chạy, số thật)

```
                                                    RÌA VŨ TRỤ
                                @@^^
                              @@@^^^^@                     núi Bắc
                             #@@@^^^^^
                           ###@@@^^^^^^
                      #@@####@@@@^^^^^^
                  @@@@@@######@@@^^^^^^^
                @^^^@@@@#######@@^^^^^^^
               ^^^^^@@@#########@@^^^^^^
             @^^^^^@@@@####=####@@@@^^^^@
             ^^^^^@@@@@###===#####@@@@^^@
            ^^^^^^@@@@###=======####@@@@@
             ^^^^@@@@###==========####@@@
               ^^@@@###=============#####
               ^@@@##==================##
                @@##=====================
                @@#======================
          ~     #@@#======================          ← vịnh cảng
                .:###===========================
                ...:###=========================####
               ......=###========================###@
              ........:###======================####@@
             @=.........========================###@@@@
        #####@@#:.......:=======================##@@@@^@
        ####=####=.....:========================##@@@^^^
        ####====###:...:=======================##@@@^^^^
        ####=====###=::========================##@@@^^^^@
        ###========###=========================##@@^^^^^@
        ###====================================##@@^^^^^
        ======================X================#@@^^^^^^      ← X = downtown
        ===============================##======#@@^^^^^^
        ##===========================::=###===##@@^^^^^^
         #==========================:...:###==##@@^^^^^^      ← hẻm núi
         #==========================:.....=#####@@^^^^^^
         ##========================:.......:#@@@@@^^^^^^
         #==========================.........=@@^^^^^^^^
         =========================####=.......=@^^^^^^^^
        ===========================#@@=......:.=@^^^^^^@
        ===========================##==:.....:::=@^^^^^
        ==========================##:..::.....=:==#@^^^
       ===========================#=.....::...==:==#@@
       ===========================#:.......:=:##:::==
       ===========================#:....O...=@@@=:::             ← O = miệng hố va chạm
      #####=======================#=........:#^^@=
      =####=##====================##.......::=@
      #####=##====================##:.....:::
      =#######=====================##=:.::=
      ===####===######=============#@@#===
      ======###########==    =====####@@@
      =====###########        ===#######
       ====##########          =#######
        ====######               ###==
         #==####
```

| Thông số | Giá trị đo được |
|---|---|
| Bán kính khung | 1440 m (2880 × 2880) |
| Diện tích đất | **4.14 km²** (49.9% khung) |
| Cao độ | **−52 … +177 m** |
| Plateau downtown | **0 m** (phẳng tuyệt đối, r = 780 m) |
| Sinh heightfield @8 m | **361×361, 126 ms, 0.50 MB** |
| Sinh @6 m | 481×481, 159 ms, 0.88 MB |
| Sinh @4 m | 721×721, 397 ms, 1.98 MB |
| `heightAt()` bilinear | **0.099 µs**/call |
| Đất xây được (dốc < 6°) | **63%** vùng trung tâm 1600 m |
| Chunk 360 m | 64 chunk × 7200 tam giác |

Quyết định: **plateau downtown = 0 m tuyệt đối**. Toàn bộ code hiện tại (`generateCity`, POI, spawn, parking, safehouse) giả định `y = 0`, nên địa hình **chỉ dâng ra ngoài** bán kính 780 m. Không phải sửa một dòng nào trong `shared/city.ts` cho phần lõi.

---

## 3. Quyết định kiến trúc

### 3.1 `shared/terrain.ts` — nguồn sự thật duy nhất

```ts
export interface TerrainData {
  seed: number;
  version: string;
  /** Half extent of the asteroid frame, metres (1440). */
  half: number;
  /** Heightfield resolution in metres (8). */
  res: number;
  /** Grid dimension = floor(half*2 / res) + 1. */
  n: number;
  /** Row-major heights, n*n, Float32Array. 0 inside the downtown disc. */
  heights: Float32Array;
  /** Land mask, n*n, Uint8 stick 0|255 — 255 = solid ground. */
  land: Uint8Array;
  /** Coast polyline sampled every 8 m, for the cliff mesh. */
  coast: Array<{ x: number; z: number; h: number }>;
}

export const TERRAIN_M = {
  half: 1440,
  res: 8,
  cityDisc: 780,       // flat plateau radius
  cityBlend: 300,      // smoothstep from plateau to terrain
  voidFloor: -160,     // kill plane for anyone who falls off
  coastDrop: 90,       // cliff height at the waterline
} as const;

/** Bilinear height at a world position. 0.099 µs. Deterministic. */
export function heightAt(t: TerrainData, x: number, z: number): number;
/** True when (x,z) is solid ground. */
export function isLand(t: TerrainData, x: number, z: number): boolean;
/** Signed surface normal, for vehicle pitch/roll and prop placement. */
export function slopeAt(t: TerrainData, x: number, z: number): { dx: number; dz: number; deg: number };
export function generateTerrain(seed?: number): TerrainData;
```

**Land mask** (sinh hình dạng, không phải hình tròn):

```ts
const th = Math.atan2(z, x);
const rr = Math.hypot(x, z);
const wobble =
  1
  + 0.14 * Math.sin(3 * th + 0.7)
  + 0.10 * Math.sin(5 * th + 2.1)
  + 0.06 * Math.sin(7 * th + 4.3)
  + 0.16 * (fbm(cos(th) * 2 + 9, sin(th) * 2 + 5, 3) - 0.5);
let edge = 1440 * 0.82 * wobble;
// Vịnh cảng ăn lõm vào bờ
for (const bay of BAYS) {
  const d = Math.hypot(x - bay.x, z - bay.z) / bay.r;
  if (d < 1) edge = Math.min(edge, rr * (0.4 + 0.6 * d * d));
}
const land = 1 - smoothstep(edge - 80, edge + 25, rr);
```

Ba đặc trưng địa hình bắt buộc (mỗi cái là một "câu chuyện" gameplay):

| Đặc trưng | Toạ độ | Gameplay |
|---|---|---|
| **Miệng hố va chạm** | (520, 640), bán kính 300, sâu 55 m, vành nâng 38 m | Đấu trường vòng tròn tự nhiên, cover vành, parachute landing, heli đáp đáy |
| **Hẻm núi** | trục hướng 0.55 rad, rộng 110, sâu 62 m | Đường đua drift, cầu vượt bắc ngang, phục kích hai bên vách |
| **Vịnh cảng** | (−950, −560), bán kính 280 | Cảng container, tàu, mố cầu, helipad trên mỏm đá |
| **Núi Bắc** | cung góc −2.4…−1.8 rad, cao tới 177 m | Chắn tầm nhìn (không thấy mép map), radar/observatory landmark |

**Coast**: vách đá dựng đứng cao `coastDrop = 90 m` từ mặt đất xuống `voidFloor`. Đây là "bức tường" mới thay cho AABB cũ — nhưng là địa hình, nên không cắt cảm giác.

### 3.2 `shared/sim/colliderGrid.ts` — grid không gian cho collider

Đo thực tế trên 4757 collider / 2880 m:

| Thao tác | Tuyến tính | Có grid (cell 32 m) | Tăng tốc |
|---|---|---|---|
| `resolveCircle` | 49.18 µs | **2.55 µs** | **19.3×** |
| LOS ray 60 m | 222.29 µs | **5.06 µs** | **43.9×** |
| Ứng viên / truy vấn | 4757 | **1.8** | — |

```ts
export class ColliderGrid {
  constructor(cellSize = 32);
  insert(box: Aabb): void;                 // insert vào mọi cell mà footprint chạm
  query(x: number, z: number, r: number, out?: Aabb[]): Aabb[];
  /** Candidate list for a swept capsule along a segment (vehicles at speed). */
  querySegment(x0: number, z0: number, x1: number, z1: number, r: number): Aabb[];
}
```

`ColliderGrid` được build **một lần** khi room khởi tạo, không rebuild mỗi tick. Collider là static nên grid bất biến.

### 3.3 `StepWorld` — xuyên tham số qua toàn bộ sim

Đây là thay đổi API lan rộng nhất, phải làm **trước** mọi thứ khác:

```ts
// shared/sim/world.ts
export interface StepWorld {
  /** Static AABB colliders, already bucketed. */
  grid: ColliderGrid;
  /** Ground height sampler. Downtown returns 0. */
  ground(x: number, z: number): number;
  /** True when the point is over solid ground (not the void). */
  land(x: number, z: number): boolean;
}

// TRƯỚC
export function stepPlayer(state: PlayerMoveState, input: FootInput, colliders: readonly Aabb[]): PlayerStepResult;
export function stepVehicle(state: CarState, input: CarInput, type: VehicleType, colliders: readonly Aabb[], tuning?: VehicleTuning): boolean;

// SAU
export function stepPlayer(state: PlayerMoveState, input: FootInput, world: StepWorld): PlayerStepResult;
export function stepVehicle(state: CarState, input: CarInput, type: VehicleType, world: StepWorld, tuning?: VehicleTuning): boolean;
```

Callers phải sửa (đã liệt kê đầy đủ):

| File | Dòng | Vai trò |
|---|---|---|
| `shared/sim/player.ts` | 112 | định nghĩa |
| `shared/sim/vehicle.ts` | 86 | định nghĩa |
| `shared/sim/helicopter.ts` | 60 | clamp biên → dùng `land()` |
| `shared/sim/grenade.ts` | 96 | `groundY` thay vì hằng số |
| `src/net/prediction.ts` | 78, 109, 139 | client prediction |
| `server/room.ts` | 997, 1027 | player + xe của người chơi |
| `server/civilians.ts` | 89, 119 | dân thường |
| `server/police.ts` | 425, 476 | cảnh sát (xe + bộ) |
| `server/traffic.ts` | 111 | giao thông NPC |
| `server/events.ts` | 337 | xe bọc thép |
| `tests/sim.test.ts`, `tests/tuning.test.ts`, `tests/flight.test.ts` | nhiều | phải dựng `StepWorld` giả lập phẳng |

### 3.4 Collision dọc cho player (`resolveCircleV`)

```ts
/**
 * Push a circle out of AABBs, respecting vertical span.
 * A box is skipped when its top is below the feet (step over) OR its base is
 * above the head (walk under). `headY` defaults to feetY + 1.8.
 */
export function resolveCircleV(
  pos: Vec2,
  radius: number,
  boxes: readonly Aabb[],
  iterations = 2,
  feetY = 0,
  headY = feetY + 1.8,
): boolean;
```

Kiểm chứng với hầm thật (mái `y 7..8.5`, vách hai bên `y 0..7`):

| Trường hợp | `resolveCircle` cũ | `resolveCircleV` mới |
|---|---|---|
| Player đi trong hầm (`y=0`) | ❌ bị đẩy văng ra ngoài | ✅ đi qua tự do |
| Player đứng trên mái (`y=8.5`) | ✅ | ✅ |
| Xe chạy dưới cầu (`y=0`, cao 1.7) | ❌ bị chặn | ✅ chạy qua |
| Vách hầm | ✅ chặn | ✅ chặn |

Chi phí: 4.09 → **9.44 µs** cho 400 box (2.3× chậm hơn), nhưng nhờ grid còn 1.8 ứng viên/truy vấn nên thực tế **~3 µs**, không đáng kể.

### 3.5 Xe có trục Y — refactor `CarState`

```ts
// TRƯỚC
export interface CarState { x: number; z: number; yaw: number; speed: number; steer: number; }

// SAU
export interface CarState {
  x: number;
  z: number;
  /** Skid height. Follows the terrain, the deck of a bridge, or a tunnel floor. */
  y: number;
  yaw: number;
  speed: number;
  steer: number;
  /** Vertical velocity while airborne off a crest. */
  vy: number;
  /** Nose attitude from the slope along the heading, radians. */
  pitch: number;
  /** Bank from the cross-slope, radians. */
  roll: number;
  /** True while the wheels are off the ground. */
  airborne: boolean;
}
```

`stepVehicle` mới, theo thứ tự:

1. **Ground sample** tại `(x,z)` → `gy = world.ground(x,z)` (đã tính cả sàn cầu/hầm trong `ground()`).
2. **Slope gate**: `atan(slope)` > `VEHICLE_SLOPE.limitDeg` (30°) → `speed` giảm về 0 (trượt xuống), không cho leo. Đo được: sedan accel 9.5 m/s² leo được tới **44.1°** nếu không có gate → phải có gate cứng.
3. **Grade force**: `speed -= 9.81 * sin(pitch) * dt`. Ở dốc 20.6° lực ngược 3.69 m/s² (sedan accel 9.5 → leo được nhưng chậm).
4. **Di chuyển XZ** như hiện tại nhưng collision dùng `resolveCircleV(feetY = y, headY = y + height)`.
5. **Vertical**: nếu `y > gy + 0.05` → `vy -= g*dt`, `y += vy*dt`; nếu không → bám ground, `vy = 0`, `airborne = false`.
6. **Crest launch**: khi qua đỉnh dốc `vy > 0` thì giữ `vy` → xe bay lên thật (đây là thứ làm dốc vui).
7. **Pitch/roll**: từ `slopeAt()`, damp về giá trị mục tiêu.

Sửa 3 chỗ gửi/nhận:

| File | Dòng | Trước | Sau |
|---|---|---|---|
| `server/room.ts` | 2495 | `vehicle.heli ? vehicle.heli.y : 0` | `vehicle.heli ? vehicle.heli.y : vehicle.car.y` |
| `server/room.ts` | 2499-2500 | `heli ? heli.pitch : 0` | `heli ? heli.pitch : vehicle.car.pitch` |
| `src/net/prediction.ts` | 123 | `this.state.y = 0` | `this.state.y = this.car.y` |
| `src/game/game.ts` | 847-848 | chỉ `visual.x/z` cho xe mình lái | thêm `visual.y` |

`VehicleRow` **không đổi schema** — đã có 15 ô với `y`, `pitch`, `roll` sẵn. Đây là may mắn lớn: không phải bump protocol.

### 3.6 Cầu, hầm, dốc — biểu diễn bằng AABB có `minY`

Không cần hệ thống collision mới. Mọi thứ là `Aabb`:

```
CẦU VƯỢT (2 chiều, xe chạy trên, người đi dưới):
  deck  = makeAabb(x, z, 14, 120, 0.6, deckY)        // y: deckY .. deckY+0.6
  ramp1 = 6 bậc AABB, mỗi bậc dài 8 m, cao +4 m       // dốc 26.5°
  ramp2 = 6 bậc AABB đối xứng
  trụ   = 2 cột makeAabb(…, 2, 2, deckY, 0)

HẦM XUYÊN NÚI:
  floor = terrain lower (heightfield đã đào)
  roof  = makeAabb(x, z, w, d, 1.5, floorY + 7)       // y: floor+7 .. floor+8.5
  wallL/wallR = makeAabb(…, 1, d, 7, floorY)

CẦU THANG BỘ (lên nóc):
  bậc  = makeAabb(…, 1.4, 2.2, 0.30) × N              // 0.30 < 0.35 ngưỡng walk-up
```

Ràng buộc đã đo:
- Bậc thang phải **≤ 0.30 m** (ngưỡng walk-up của `stepPlayer` là `feetY + 0.35`).
- Dốc xe tối đa **30°** nếu muốn mọi loại xe leo được (truck accel thấp hơn sedan).
- Ở 20 Hz (`dt = 0.05`) sprint 7.6 m/s trên dốc 30° dâng **0.219 m/tick** — vẫn dưới 0.35, an toàn. Nhưng nếu ai đó gửi `dt` lớn hơn thì phải **clamp dt ≤ 0.05** trong `stepPlayer`.

### 3.7 Ground texture — rủi ro lớn nhất, phải đổi kiến trúc

Hiện tại: một `CanvasTexture` 2048² bake toàn map (`src/render/city.ts:16`). Ở 2880 m:

| Độ phân giải | px/m | RAM texture | Kết luận |
|---|---|---|---|
| 2048² | 0.71 | 16 MB | ❌ vạch kẻ 0.28 m = 0.2 px, biến mất |
| 4096² | 1.42 | 64 MB | ⚠️ vẫn mờ |
| 8192² | 2.84 | 268 MB | ❌ không khả thi trên browser |
| **Chunked material** | ∞ | ~40 MB | ✅ **chọn cái này** |

Kiến trúc mới, **ba lớp tách rời**:

1. **Terrain splat** — `MeshStandardMaterial` trên terrain mesh, vertex-color theo cao độ/độ dốc (cỏ/vàng/đá/tuyết). Không texture.
2. **Road tiles** — mỗi block asphalt là một mesh phẳng riêng với texture lặp 12 m (`scaleBoxUV` đã có sẵn logic tương tự).
3. **Decal vạch kẻ** — `LineSegments` hoặc plane mỏng sinh theo road graph, **không bake**.

Minimap/world-map thì vẫn bake canvas, nhưng ở **2048² cho cả 2880 m = 0.71 px/m** là đủ cho bản đồ (không cần đọc vạch kẻ trên bản đồ).

### 3.8 Protocol: chỉ thêm, không phá

`PROTOCOL_VERSION` 1 → 2. Thay đổi:

```ts
// shared/protocol.ts — WelcomeMessage.cfg
cfg: {
  …,
  worldSize: number;
  worldVersion: string;
  /** NEW: terrain signature, so the client regenerates the same asteroid. */
  terrainVersion: string;
  /** NEW: heightfield resolution, the client must match. */
  terrainRes: number;
};
// WelcomeMessage
spawn: { x: number; y: number; z: number; yaw: number };   // + y
```

`PoiPoint` và `SpawnPoint` thêm `y: number` (mặc định 0 cho downtown). Không đổi `PlayerRow`/`VehicleRow` — cả hai đã có ô `y`.

---

## 4. Quận trong tiểu hành tinh

Giữ **`blocksX/Z = 40`** (`blockSize 56`, `roadWidth 16`, `pitch 72`) → lưới 40×40 = 1600 block, phủ đúng 2880 m. Gán `district` cho `CityBlock` và bỏ hẳn 4 tường bao.

| Vùng | Vị trí (m) | Nội dung | Block kind mix |
|---|---|---|---|
| **Downtown** | tâm, bán kính 432 | Toàn bộ gameplay hiện tại + casino + RP | build 100%, tower/plaza |
| **Commercial** | vành trong 432–760 | Phố đèn, hẻm, chợ đêm, LS Customs | build 70 / lot 15 / park 15 |
| **Residential** | vành 760–1080 (đông/nam) | Nhà ống, sân, safehouse rẻ, robbery | build 50 / park 35 / lot 15 |
| **Cảng Công nghiệp** | vịnh (−950,−560) r 280 | Container yard, fence, helipad, kho | lot 40 / build 60 |
| **Khu mỏ (miệng hố)** | (520, 640) r 300 | Mỏ, cần cẩu, đấu trường vòng tròn | lot 50 / build 50 |
| **Hẻm núi** | trục 0.55 rad | Đường đua, cầu vượt, phục kích | lot 70 / build 30 |
| **Núi Bắc** | cung −2.4…−1.8 rad | Observatory, radar, đường mòn | park 100% (không xây) |
| **Bờ biển** | vành ngoài | Bến tàu, mố cầu, bãi đáp | park 60 / lot 40 |

**Luật gán**: `districtAt(x, z, terrain)` là hàm thuần (không random) → deterministic, không cần lưu. Block nào tâm nằm trên `!isLand()` thì **bỏ hoàn toàn** (không sinh toà nhà). Đo được: ~50% block bị loại, còn ~800 block xây được.

### 4.1 Ngân sách nội dung (bắt buộc đi kèm 2880 m)

| Hạng mục | Hiện tại (576 m) | Mục tiêu (2880 m) | Ghi chú |
|---|---|---|---|
| POI | 24 | **130–180** | phân cụm, không rải đều |
| Toà nhà | 152 | **3500–4600** | đo được 4594 @ n=40 |
| Xe đỗ | 48 | **320–400** | tăng `MAX_VEHICLES` |
| Traffic NPC | 16 | **96–128** | phải despawn theo khoảng cách |
| Dân thường | 40 | **200–260** | `maxGlobal` + despawn |
| Safehouse | 5 | **20–24** | 5 → 22 |
| Helipad | 3 | **10–12** | 3 downtown + 7 vùng |
| Landmark | 0 | **14** | mỗi vùng 1–2 |
| Cầu/hầm cho xe | 0 | **8–10** | 3 cầu vượt hẻm núi, 2 cầu trong thành phố, 3 hầm xuyên núi |

**Luật POI phân cụm** (thay `pickNearestTo` rải đều):

- Mỗi cụm có **hub** (downtown / cảng / mỏ / thị trấn tây). POI trong cụm phải cách hub ≤ 160 m và cách nhau ≥ 40 m.
- Giữa các cụm: **khoảng trống có chủ đích** — hẻm núi, núi, bờ biển. Đây là thứ tạo cảm giác "xa".
- POI ngoài downtown phải **cách nhau ≥ 900 m** (≈ 40 s lái sedan ở 26 m/s) → mỗi chuyến đi là một quyết định.

### 4.2 `INTEREST_RADIUS` 120 → 200

Đo payload thật (JSON, 20 Hz, dựa trên density hiện tại):

| Radius | Xe | Player | Cop | Civ | KB/snapshot | KB/s mỗi client | MB/s cho 64 người |
|---|---|---|---|---|---|---|---|
| **120** | 15 | 2 | 6 | 14 | 1.6 | 33 | 2.0 |
| 160 | 22 | 4 | 8 | 19 | 2.2 | 45 | 2.8 |
| **200** | 30 | 6 | 10 | 23 | 2.9 | **57** | **3.6** |
| 220 | 35 | 7 | 11 | 26 | 3.2 | 65 | 4.0 |
| 260 | 47 | 10 | 13 | 30 | 4.1 | 82 | 5.1 |

Chọn **200 m**: 57 KB/s/client là thoải mái cho WebSocket, và 200 m ở 2880 m cho thấy 4.4% map (so với 0.8% hiện tại). Có thể lên 220 nếu server mạnh.

### 4.3 Bù lại khoảng cách: fast travel

Với 2880 m, đi bộ từ cảng về downtown mất **5,5 phút**. Bắt buộc có:

- **Helipad** (10–12 cái): đáp gần POI chính.
- **Taxi** ở mỗi hub: trả tiền, dịch chuyển tức thời giữa các hub (không vào POI).
- **Spawn point** ưu tiên hub gần nhất với nơi chết (không phải luôn downtown).

---

## 5. Task list

### P0 — Nền tảng (bắt buộc trước tất cả)

- [ ] **P0.1** `shared/terrain.ts`: `TerrainData`, `generateTerrain()`, `heightAt()`, `isLand()`, `slopeAt()`. FBM dùng perm-table (không cấp phát trong vòng lặp). Test determinism + độ chính xác bilinear.
- [ ] **P0.2** `shared/sim/colliderGrid.ts`: `ColliderGrid` với `insert/query/querySegment`. Test: kết quả `query` ⊇ tập tuyến tính lọc theo AABB.
- [ ] **P0.3** `shared/sim/world.ts`: interface `StepWorld` + `createStepWorld(terrain, colliders)`. Đây là seam duy nhất giữa terrain và sim.
- [ ] **P0.4** Thread `StepWorld` qua `stepPlayer`, `stepVehicle`, `stepHelicopter`, `stepGrenade`; cập nhật **11 call site** ở §3.3. Cập nhật 3 file test cũ để dựng world phẳng (`ground = () => 0`, `grid` rỗng).
- [ ] **P0.5** `shared/config.ts`: `WORLD` → 40×40; `TERRAIN_M`; `VEHICLE_SLOPE = { limitDeg: 30, gravity: 9.81 }`; `INTEREST_RADIUS = 200`; `MAX_VEHICLES = 400`.
- [ ] **P0.6** `shared/protocol.ts`: `PROTOCOL_VERSION = 2`; thêm `terrainVersion`, `terrainRes` vào `cfg`; `spawn.y`, `PoiPoint.y`, `SpawnPoint.y`.
- [ ] **P0.7** Xoá 4 tường bao trong `generateCity`; thay bằng kiểm tra `isLand()`.

**Nghiệm thu P0**: `pnpm typecheck`, `pnpm test` xanh; `generateCity(1337).colliders.length` giảm (không còn 4 tường); grid trả về đúng.

### P1 — Địa hình tiểu hành tinh

- [ ] **P1.1** `landMask` với wobble 3/5/7 hài + FBM + 2 vịnh. Kiểm tra: chu vi gợn sóng, không tròn, `land fraction ∈ [45%, 55%]`.
- [ ] **P1.2** `heightField`: plateau 0 trong `r ≤ 780`, smoothstep 780→1080, núi theo 3 cung góc, miệng hố (bowl + vành), hẻm núi (carve + vách), FBM chi tiết 3 m.
- [ ] **P1.3** Coast cliff: sinh `coast[]` từ biên `landMask`, dựng mesh vách đá dọc polyline, drop 90 m xuống `voidFloor`.
- [ ] **P1.4** Kill plane: ai có `y < voidFloor + 5` → chết "lạc vào vũ trụ", respawn sau `PLAYER.respawnDelay`. Cảnh báo HUD 3 s trước khi rơi.
- [ ] **P1.5** Helipad/heli clamp: `stepHelicopter` clamp vào `land()` + margin thay vì `WORLD_HALF_SIZE`. Heli **được** bay ra ngoài rìa nhưng bị gió đẩy lại (damp `vx/vz` về hướng tâm khi `!isLand`).
- [ ] **P1.6** Test `tests/terrain.test.ts`: deterministic theo seed; `heightAt` = 0 trong downtown; `heightAt` khớp giá trị tại 4 góc cell; `isLand` loại đúng vùng void; `slopeAt` < 6° cho ≥ 60% vùng trung tâm.

**Nghiệm thu P1**: ảnh ASCII của terrain (như §2) được assert trong test ở dạng thống kê (land %, height range), không phải so chuỗi.

### P2 — Xe có trục Y (dốc, cầu vượt, hầm)

> Đây là refactor lớn nhất. Không được làm gộp với P1 để còn rollback được.

- [ ] **P2.1** `CarState` + `y/vy/pitch/roll/airborne`; `createCarState(x, z, yaw, y = 0)`.
- [ ] **P2.2** `stepVehicle` 7 bước ở §3.5. Giữ nguyên toàn bộ logic `tuning`/`nitro`/`handbrake`.
- [ ] **P2.3** `ground()` trả về **sàn có thể đứng**: `max(terrainHeight, deck của cầu/hầm tại (x,z))`. Cần phân biệt "mặt đất" và "sàn công trình" để xe chọn đúng. Dùng `ColliderGrid.query` + lọc `box.minY ≤ feetY + climb` và `box.maxY ≥ feetY - 0.5`.
- [ ] **P2.4** Bậc dốc: sinh ramp bằng N bậc AABB (`VEHICLE_RAMP.stepHeight = 0.28`), đảm bảo dốc ≤ 30° và mỗi bậc ≤ 0.28 m để `stepVehicle` xử lý như ground liên tục.
- [ ] **P2.5** `VehicleRow`: sửa `server/room.ts:2495/2499/2500` gửi `car.y`, `car.pitch`, `car.roll`.
- [ ] **P2.6** `src/net/prediction.ts:123` dùng `this.car.y`; `src/game/game.ts:847` dùng `visual.y` cho xe mình lái; `src/render/car.ts` áp `pitch/roll` cho bánh tiếp xúc dốc.
- [ ] **P2.7** Reconciliation: sai số `y` phải được tính vào ngưỡng snap. Hiện chỉ tính `errorX² + errorY² + errorZ² > 16` — `errorY` sẽ nhảy khi xe lên/xuống dốc, cần ngưỡng riêng cho trục Y (`> 4`).
- [ ] **P2.8** Gen 3 cầu vượt hẻm núi, 2 cầu trong thành phố, 3 hầm xuyên núi. Mỗi cái có `deck`, `ramp`, `trụ`.
- [ ] **P2.9** Test `tests/vehicleTerrain.test.ts`: xe leo dốc 20° được, dốc 35° bị chặn; xe lên cầu vượt rồi xuống; xe chạy dưới cầu không bị chặn; xe băng qua đỉnh dốc thì bay lên (`airborne = true`) rồi tiếp đất.

**Nghiệm thu P2**: chạy `pnpm dev`, lái xe lên cầu vượt hẻm núi và xuống, FPS không đổi, không giật khi reconciliation.

### P3 — Collision dọc cho player (hầm, mái, cầu thang)

- [ ] **P3.1** `resolveCircleV(pos, radius, boxes, iterations, feetY, headY)` trong `shared/math.ts`.
- [ ] **P3.2** `stepPlayer`: dùng `resolveCircleV`, và **step-down snap** (đo được: 0/900 tick bay so với 676/900):

```ts
// sau khi đã di chuyển XZ
const gNew = world.ground(state.x, state.z);
if (gNew - state.y > STEP_UP) { /* huỷ di chuyển: dốc quá cao */ }
if (state.onGround && state.y - gNew <= STEP_UP) {
  state.y = gNew; state.vy = 0; state.onGround = true;  // bám dốc xuống
} else {
  // gravity + landing như hiện tại
}
```
- [ ] **P3.3** `supportHeight()` phải tính cả terrain: `max(terrainHeightAt, supportHeight(colliders))`. Nếu không, player đứng trên đồi sẽ rơi xuyên xuống `y = 0`.
- [ ] **P3.4** Giữ nguyên `fallDamageFor` — rơi từ núi 177 m sẽ chết, đúng ý đồ.
- [ ] **P3.5** Cầu thang bộ: helper `addStaircase(x, z, yaw, fromY, toY)` sinh bậc 0.30 m. Dùng cho 6 toà downtown + bãi đỗ xe 3 tầng.
- [ ] **P3.6** Test `tests/verticalCollision.test.ts`: đi trong hầm (không bị đẩy), đứng trên mái, leo cầu thang lên nóc, rơi từ mái → mất máu, xuống dốc không nảy.

**Nghiệm thu P3**: parachute đáp lên mái nhà downtown; đi bộ xuyên hầm bộ hành dưới đại lộ.

### P4 — Quận, block kit và POI theo vùng

- [ ] **P4.1** `districtAt(x, z, terrain): DistrictId` — hàm thuần, 8 vùng ở §4.
- [ ] **P4.2** Bỏ block có tâm trên `!isLand()`; gán `district` + `heightProfile` cho `CityBlock`.
- [ ] **P4.3** 8 archetype block (`tower`, `plaza`, `rowhouse`, `market`, `courtyard`, `housing`, `warehouse`, `container_yard`) thay `subdivide` thuần. `container_yard` dùng `InstancedMesh` cho container.
- [ ] **P4.4** `generatePois` phân cụm theo hub, có `y` từ `heightAt`, tôn trọng `minSeparation 900 m` giữa các cụm.
- [ ] **P4.5** Landmark 14 cái: quảng trường tâm, ngân hàng, casino, chợ đêm, bãi đỗ 3 tầng, container yard, cần cẩu cảng, mỏ, observatory, radar, bến tàu, đài phun nước, sân bay nhỏ, đấu trường miệng hố.
- [ ] **P4.6** Safehouse 5 → 22, giá theo vùng (cảng rẻ, downtown đắt).
- [ ] **P4.7** Cập nhật `tests/city.test.ts`: số POI theo loại, mọi POI trên đất liền, POI spacing, safehouse clear collider.

**Nghiệm thu P4**: `generateCity` sinh ~800 block xây được, 130–180 POI, 14 landmark, tất cả nằm trên `isLand()`.

### P5 — Render, sky, bản đồ

- [ ] **P5.1** Terrain mesh chia **64 chunk 360 m**, mỗi chunk 7200 tam giác, LOD 2 mức (chi tiết / thô), `frustumCulled = true` + khoảng cách chunk.
- [ ] **P5.2** Ground material: vertex-color theo cao độ/độ dốc (cỏ/vàng/đá/tuyết). **Bỏ** `createCityCanvas` khỏi ground.
- [ ] **P5.3** Road tiles riêng: mỗi block asphalt một mesh, texture lặp 12 m. Decal vạch kẻ bằng `LineSegments` (không bake).
- [ ] **P5.4** Sky: thay `SphereGeometry` shader bằng **bầu trời vũ trụ** — gradient đen, ngôi sao dày, 1 hành tinh lớn treo trên trời (decal trên dome), không khí mỏng ở đường chân trời. Đêm/ngày vẫn giữ `worldTime` nhưng "ngày" = mặt trời chiếu xiên.
- [ ] **P5.5** `fogNear/fogFar` scale theo 2880: `fogFar` sáng 700–800, đêm 620–700, sương mù 380–460. Cập nhật `STOPS` trong `src/render/scene.ts`.
- [ ] **P5.6** Minimap: `VIEW_RADIUS` 85 → **200**, bản đồ nền 2048² cho 2880 m. Thêm icon POI ngoài tầm nhìn ở mép vòng tròn (mũi tên chỉ hướng).
- [ ] **P5.7** Bản đồ đầy đủ phím `M`: canvas 1200×1200, vẽ terrain + đường + POI + hub + vị trí bản thân, pan/zoom nhẹ. Đây là thứ bắt buộc khi map lớn.
- [ ] **P5.8** Shadow camera: `left/right/top/bottom = ±95` hiện tại quá nhỏ cho 2880 m. Giữ nguyên theo **camera-relative** (shadow box đi theo người chơi) — kiểm tra `scene.followPlayer` đã làm được chưa, nếu chưa thì thêm.

**Nghiệm thu P5**: 60 FPS ở downtown, 45+ FPS ở cảng; không thấy mép map từ trung tâm; `M` mở bản đồ toàn tiểu hành tinh.

### P6 — Hệ thống gameplay scale

- [ ] **P6.1** Traffic: `maxGlobal` 16 → 128, spawn theo **hub gần nhất** (không phải chỉ quanh player), despawn khi > 400 m khỏi mọi player. Lane offset phải theo `ground()`.
- [ ] **P6.2** Civilians: `maxGlobal` 40 → 240, chọn block theo `districtAt`, despawn > 350 m.
- [ ] **P6.3** Police: `POLICE.despawnDist` scale lên; xe cảnh sát dùng `stepVehicle` mới (đi được dốc); heli cảnh sát clamp theo `land()`.
- [ ] **P6.4** Missions/heists: POI target phải chọn theo cụm, `vaultSpot`/`fence` dùng `isPositionFree` có tính terrain.
- [ ] **P6.5** Freemode events: race checkpoint phải đi theo **road graph có `ground()`** (hiện chỉ dùng giao lộ trên lưới phẳng); turf zone chỉ chọn plaza/park/container yard; armored truck spawn trên đường có địa hình.
- [ ] **P6.6** Bounty: target spawn ở hub xa người chơi nhất, ping minimap 15 s.
- [ ] **P6.7** Fast travel: taxi ở mỗi hub (UI + trừ tiền + cooldown 60 s).

**Nghiệm thu P6**: 64 bot giả lập (hoặc 8 client thật) chạy 10 phút, không tụt tick dưới 18 Hz, không có NPC mắc kẹt trên dốc.

### P7 — Kiểm thử & đo

- [ ] **P7.1** Unit: terrain, colliderGrid, verticalCollision, vehicleTerrain, city (số lượng POI/landmark).
- [ ] **P7.2** Integration (`tests/server.test.ts`): vào game trên terrain dốc, di chuyển, không rơi xuyên; xe lên cầu; hầm đi được qua mạng.
- [ ] **P7.3** Protocol round-trip với `PROTOCOL_VERSION = 2`, `spawn.y`, `PoiPoint.y`.
- [ ] **P7.4** Benchmark script `scripts/bench-world.mjs`: in ra gen ms, collider count, `resolveCircle` µs, payload KB/snapshot. Ghi vào README.
- [ ] **P7.5** `scripts/smoke.mjs`: thêm ảnh chụp downtown, cảng, miệng hố, hẻm núi.
- [ ] **P7.6** Cập nhật `README.md` (map mới, controls `M`, content budget) và `TASKS.md`.

---

## 6. Rủi ro & biện pháp

| Rủi ro | Mức | Biện pháp |
|---|---|---|
| **Ground texture 8192² nổ RAM** | Cao | Đã bỏ bake: terrain vertex-color + road tiles + decal (§3.7). P5.1–P5.3 là bắt buộc, không phải "nice to have". |
| **Xe 2D → 3D làm hỏng reconciliation** | Cao | Ngưỡng snap riêng cho trục Y; test lái liên tục 5 phút không giật; giữ `stepVehicle` deterministic (chỉ dùng `world.ground`, không random). |
| **`stepPlayer` step-down làm sai prediction** | Cao | Cùng code hai phía, cùng `StepWorld`; test `tests/prediction` replay 300 tick client == server. |
| **Sinh terrain 397 ms @4 m chặn boot** | Vừa | Dùng 8 m cho server (126 ms), 8 m cho client (nhất quán, tránh lệch địa hình); 4 m chỉ khi precompute offline. |
| **Địa hình lệch giữa client và server** | Cao | `terrainVersion` trong welcome; client **từ chối** vào nếu lệch; cùng `mulberry32` seed + cùng độ phân giải. |
| **NPC kẹt trên dốc** | Vừa | `stepPlayer` có slope gate; NPC có "unstuck" xoay hướng sau 2 s kẹt (đã có logic tương tự cho traffic `stuckSec`). |
| **Player rơi khỏi rìa liên tục** | Vừa | Kill plane + respawn ở hub gần nhất; cảnh báo HUD; heli bị gió đẩy lại. |
| **1600 block × 4594 toà = geometry nổ** | Vừa | Chỉ dựng toà trong **bán kính hiển thị** ~700 m quanh camera (streaming theo chunk); merge geometry theo chunk. |
| **`version` hash đổi → mất profile cũ** | Vừa | `version` chỉ dùng cache, không lưu DB. Nhưng `spawn.y` và safehouse dựa vào POI id → POI id sẽ đổi. Phải **reset safehouse** khi đổi world (migration: xoá bảng `safehouses` nếu `worldVersion` khác). |
| **Payload snapshot tăng** | Thấp | Đo được 57 KB/s @200 m. Có thể bật lại 120 m nếu server yếu, miễn có fast travel. |
| **Shadow camera 95 m quá nhỏ** | Thấp | Shadow box theo camera (camera-relative), không theo map. |

---

## 7. Thứ tự thực thi & ước lượng

| Phase | Nội dung | Phụ thuộc | Ước lượng |
|---|---|---|---|
| **P0** | Terrain module + collider grid + `StepWorld` + protocol v2 | — | 2 ngày |
| **P1** | Địa hình tiểu hành tinh + coast + kill plane | P0 | 2 ngày |
| **P2** | Xe có trục Y + cầu/hầm | P0, P1 | 3 ngày |
| **P3** | Collision dọc + step-down + cầu thang | P0, P1 | 1.5 ngày |
| **P4** | Quận + archetype + POI cụm + landmark | P1 | 3 ngày |
| **P5** | Terrain render + sky vũ trụ + bản đồ | P1, P4 | 3 ngày |
| **P6** | Traffic/civ/police/event scale + fast travel | P2, P4 | 2.5 ngày |
| **P7** | Test, benchmark, docs | tất cả | 1.5 ngày |

**P2 và P3 song song được** (khác file: `vehicle.ts` vs `player.ts`). **P4 song song với P2/P3** (chỉ chạm `city.ts`).

Đường găng: P0 → P1 → P2 → P6 → P7 = **~11 ngày**. Toàn bộ ~18.5 ngày công.

---

## 8. Tiêu chí nghiệm thu tổng

1. **Hình dạng**: chụp minimap toàn cảnh, không còn góc vuông; ≥ 45% diện tích là void; bờ biển gợn sóng với ≥ 2 vịnh.
2. **Địa hình thật**: chạy từ downtown ra cảng mất 50–70 s sedan và có ≥ 15 m chênh cao trên đường đi.
3. **Xe**: leo dốc 20° được, dừng ở 30°+, lên/xuống 3 cầu vượt, xuyên 3 hầm.
4. **Người đi bộ**: đi qua hầm bộ hành, leo cầu thang lên nóc downtown, nhảy dù đáp lên mái, rơi từ núi thì chết.
5. **Void**: rơi khỏi rìa → chết "lạc vào vũ trụ" → respawn ở hub gần nhất.
6. **Không thấy mép map** từ tâm: `fogFar ≤ size / 3.6` (≈ 800 m) và có địa hình chắn.
7. **Hiệu năng**: 60 FPS downtown, ≥ 45 FPS ở cảng; server tick ≥ 19 Hz với 32 player + 128 traffic + 240 dân.
8. **Payload**: ≤ 60 KB/s/client ở `INTEREST_RADIUS = 200`.
9. **Test**: `pnpm typecheck`, `pnpm test`, `pnpm build` xanh; `scripts/smoke.mjs` chụp 4 vùng.
