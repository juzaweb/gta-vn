# GTA-VN v22 — Mưa & Đường trơn (Weather-Aware Driving)

## Mục tiêu
Chu kỳ ngày/đêm và thời tiết đã chạy (`docs/plans/2026-11-28-day-night-weather-plan.md`): `wx` được server đồng bộ, client dựng mây/mưa/sương mù, bật đèn pha và phát tiếng mưa (`src/game/game.ts:401`, `:611`). Nhưng **mưa hiện chỉ là hiệu ứng thị giác**: `stepVehicle` (`shared/sim/vehicle.ts:155`) luôn dùng cùng một độ bám, phanh và lực cản dù trời mưa hay trời quang. Kết quả là người chơi phóng như thường trên mặt đường ướt, mất hẳn cảm giác "drive in the rain" vốn là đặc trưng của GTA V/Online, trong khi thế giới 2880 m có cả hẻm núi dốc và đường cao tốc.

Plan này thêm **một cải thiện duy nhất: vật lý lái xe phụ thuộc thời tiết**, server-authoritative và chia sẻ với client prediction:
- **Mưa làm giảm bám đường**: xoay xe chậm hơn, phanh dài hơn, lực cản lớn hơn; handbrake dễ trượt hơn — đúng cảm giác GTA khi trời mưa.
- **Không có nội dung/nền kinh tế mới**: không POI, xe, vũ khí, NPC, achievement, RP hay tiền; không đổi map hay `city.version`.
- **Không đổi protocol**: `wx` đã có trong `SnapshotMessage` (`shared/protocol.ts:473`) nên client đã biết trời mưa; chỉ cần dùng giá trị đó trong sim. Không field/event/`ClientMessage` mới, không bump `PROTOCOL_VERSION`.
- **Mặc định tương thích 100%**: `CarInput.grip` là optional, mọi call site cũ (tests, generator, traffic, police, events) vẫn chạy như khô ráo khi không truyền.

## Phạm vi
- **Trong phạm vi**: config `WET_ROAD`, hàm `roadGrip(weather)` trong `shared/worldTime.ts`, `CarInput.grip?` + 3 hệ số trong `stepVehicle`, truyền grip từ `GameRoom.weather` và từ client predictor, hiệu ứng đường ướt/spray bánh xe, HUD nhắc "đường trơn", unit test + test regression.
- **Ngoài phạm vi**: không đổi `WORLD`, `VEHICLES`, `VEHICLE_SLOPE`, `VEHICLE_DAMAGE`, `NITRO`; không đổi weather roll/cycle (`TIME_CYCLE` giữ nguyên xác suất mưa 28%); không đổi AI cảnh sát, sao, bounty, heist, taxi, chop shop, jail; không thêm POI hay landmark (đụng `generatePois` đổi `city.version` và xóa nhà an toàn đã mua — `server/room.ts:493`); không thêm lệnh chat hay input mới; không chỉnh upper/lower bound tốc độ tối đa.
- **Không trùng plan hiện có**: `day-night-weather` tạo mưa/fog/đèn nhưng **không đụng vật lý** (ở đây chỉ cắm vào bước sim đã có); `vehicle-tuning-nitro` đổi động cơ/nitro (ở đây không đụng multipliers, grip nhân độc lập); `living-city-vehicle-damage` là va chạm/hư hại (ở đây không đổi sát thương); `asteroid-world-2880` tạo dốc/ramps (ở đây vẫn giữ nguyên `surfaceGradeAt`/slope gate); `busted-jail` và `chop-shop-hotwire` đang mở không liên quan. Các plan sưu tầm/stunt/fishing đang mở ở branch khác cũng không đụng `shared/sim/vehicle.ts`.

## Trải nghiệm người chơi (luồng 1 cơn mưa)
1. **Chuyển trời**: server đổi `weather` sang `rain` theo `TIME_CYCLE`, snapshot gửi `wx: 'rain'` như hiện nay. Client hiện toast `Thời tiết: Mưa` (`src/game/game.ts:1244`) và HUD đổi dòng thời tiết thành `Mưa · đường trơn 70%` — người chơi biết ngay phải giảm tốc.
2. **Lái trên đường ướt**: xe vẫn tăng tốc như cũ nhưng vô lăng phản ứng chậm hơn ~30%, phanh từ 26 m/s đi thêm ~8 m, handbrake vào cua dễ trượt đuôi. Đường có lớp phản chiếu ướt và spray bánh xe khi chạy nhanh; tiếng mưa đã có tiếp tục đổ thêm (không thêm audio mới bắt buộc).
3. **Hết mưa/fog**: `wx` đổi, grip về `1`, xe lại bám như cũ ngay trong tick snapshot tiếp theo — không cần reconnect, không lưu trạng thái.
4. **Không đổi luật khác**: vẫn +1 sao khi ram cảnh sát, vẫn nổ xe khi đâm tốc độ cao (`VEHICLE_DAMAGE`), vẫn áp dụng ramp/grade và nitro như cũ; chỉ thay "độ bám" chứ không thay sát thương hay tốc độ tối đa.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export const WET_ROAD = {
    /** Độ bám khi trời mưa; 1 = khô ráo, càng nhỏ càng trơn. */
    rainGrip: 0.7,
    /** Hệ số nhân thêm vào drag theo phần grip bị mất. */
    dragGain: 0.5,
    /** Tốc độ tối thiểu để spray bánh xe xuất hiện. */
    spraySpeed: 9,
  } as const;
  ```
  Không thêm RP reward, không sửa `RP_REWARDS`, không thêm achievement.
- **Hàm thuần dùng chung (`shared/worldTime.ts`)**:
  ```ts
  export function roadGrip(weather: WeatherKind): number {
    return weather === 'rain' ? WET_ROAD.rainGrip : 1;
  }
  ```
  Một nguồn sự thật cho cả server lẫn client; fog trả `1` (fog chỉ ảnh hưởng tầm nhìn, hiện đã có trong render). Có test khô/mưa/fog.
- **Sim tách biệt (`shared/sim/vehicle.ts`)**: thêm `grip?: number` vào `CarInput` (`:23`), trong `stepVehicle` dùng `const grip = input.grip ?? 1;` rồi áp dụng ở đúng 3 chỗ:
  - `steeringGrip = Math.min(1, absSpeed / 2.5) * grip` (`:175`) → đổi hướng chậm hơn khi ướt;
  - `spec.brake * input.throttle * grip * dt` (`:180`, `:186`) → phanh và lùi phanh dài hơn;
  - `const drag = spec.drag * (input.handbrake ? 4 : 1) * (1 + (1 - grip) * WET_ROAD.dragGain)` (`:192`) → mất đà nhiều hơn nhưng **không** đổi accel/tốc độ tối đa.
  Không đụng `surfaceGradeAt`, `MAX_SNAP_DOWN`, `PARK_SPEED`, `resolveCircleV` — mọi dốc/ramps/collider giữ nguyên.
- **Server**: `GameRoom` đã có `weather: WeatherKind` (`:228`); bước `stepVehicle` duy nhất của người chơi (`server/room.ts:1068`) truyền `grip: roadGrip(this.weather)`. Traffic (`server/traffic.ts:123`), cảnh sát (`server/police.ts:488`) và xe bọc thép (`server/events.ts:447`) nhận thêm `weather` qua room bridge (mỗi bridge đã có `world`; thêm 1 field `weather: WeatherKind`) rồi truyền cùng grip — xe NPC cũng trượt, thế giới nhất quán. Không manager mới, không tick mới.
- **Client prediction (`src/net/prediction.ts:123`)**: `Predictor` giữ `weather: WeatherKind` (mặc định `TIME_CYCLE.startWeather`), được cập nhật từ `snapshot.wx` trong `src/game/game.ts:401` trước khi step; truyền `grip: roadGrip(this.weather)` vào `stepVehicle`. Server vẫn là nguồn thẩm quyền: nếu wx đến trễ 1 tick, khác biệt chỉ là cảm giác, snapshot hiệu chỉnh ngay.
- **Protocol**: **không đổi**. `SnapshotMessage.wx?: WeatherKind` (`shared/protocol.ts:473`) và `WelcomeMessage.weather` (`:512`) đã đủ; `CarInput` là kiểu nội bộ của sim, không phải message mạng; client cũ/server cũ vẫn tương thích.

## Protocol
- Không thêm field vào `SelfSnapshot`, `SnapshotMessage`, `WelcomeMessage`, `GameEvent`, `ClientMessage` hay `ServerMessage`; không đổi `VehicleRow` (grip không cần replicate — mọi client tự derive từ `wx`).
- Không thêm validator, không bump `PROTOCOL_VERSION` (đang 11), để tránh xung đột với plan `busted-jail` dự kiến chiếm bước 11→12.
- Test `tests/protocol.test.ts` chỉ cần xác nhận snapshot vẫn mang `wx` hợp lệ như hiện tại — không sửa expect cũ.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | Thêm `WET_ROAD` (rainGrip, dragGain, spraySpeed). |
| `shared/worldTime.ts` | Hàm thuần `roadGrip(weather)` dùng chung server/client. |
| `shared/sim/vehicle.ts` | `CarInput.grip?`; 3 hệ số trong `stepVehicle` (steer / brake / drag); mặc định `1`. |
| `server/room.ts` | Truyền `grip` vào `stepVehicle` (`:1068`); bump weather bridge cho traffic/police/events. |
| `server/traffic.ts`, `server/police.ts`, `server/events.ts` | Thêm `weather: WeatherKind` vào bridge; truyền `grip: roadGrip(room.weather)` cho `stepVehicle`. |
| `src/net/prediction.ts` | `weather` field + `grip: roadGrip(this.weather)` trong `stepVehicle` (`:123`). |
| `src/game/game.ts` | Cập nhật `predictor.weather` từ `snapshot.wx` (`:401`); đẩy `wetRoad` vào HUD (`:1514`). |
| `src/render/roads.ts` | Lớp phản chiếu/asphalt ướt khi mưa (đổi material color/roughness theo weather, không sinh geometry mới). |
| `src/render/effects.ts` | Spray bánh xe khi `weather === 'rain'` và `speed > WET_ROAD.spraySpeed` (dùng particle pool hiện có). |
| `src/ui/hud.ts`, `src/styles.css` | Dòng `Mưa · đường trơn 70%` cạnh nhãn thời tiết (`:417`), màu xanh dương nhạt. |
| `tests/sim.test.ts`, `tests/worldTime.test.ts`, `tests/vehicleTerrain.test.ts` | Test dry/wet, regression grip mặc định, `roadGrip` map. |

## Cơ chế gameplay chi tiết
1. **Nguồn thời tiết**: `GameRoom.weather` được `advanceWorldTime`/`pickWeather` cập nhật trong `tick()` (`server/room.ts:2137`) và đã nằm trong mọi snapshot (`wx`). Không thêm cache, không lưu DB — thời tiết là trạng thái thế giới, không phải profile.
2. **Áp dụng grip**: chỉ 3 dòng trong `stepVehicle` đổi; `grip` là số trong `[WET_ROAD.rainGrip, 1]` do `roadGrip` trả, server clamp lần nữa bằng `clamp(grip, 0.5, 1)` để chặn giá trị lạ nếu sau này có nguồn khác. Accel, maxSpeed, nitro, slope limit, damage **không đổi**.
3. **Xe NPC**: thêm `weather` vào 3 bridge interface; room truyền `this.weather`; traffic/police/armored truck cùng trượt nên người chơi không thấy "xe NPC bám đường hơn mình". Không đụng AI pathfinding hay tốc độ cruise (`TRAFFIC.cruiseSpeed` giữ nguyên).
4. **Prediction**: `Predictor.weather` cập nhật ngay khi nhận snap có `wx`; giữa 2 snap (50 ms) client dùng weather cuối cùng — khác biệt tối đa 1 tick, server vẫn quyết vị trí cuối. Không gửi input bổ sung.
5. **Hiệu ứng & HUD**: `roads.ts` đổi thông số material của asphalt existing (không tạo mesh/POI/collider mới, không đụng `city.version`); `effects.ts` dùng pool sẵn; HUD chỉ đổi text/class của element đã có. Mưa vẫn dùng `audio.rain()` cũ.
6. **Không farm/kinh tế**: không tiền/RP/achievement bị đổi, không cooldown, không tương tác `E`, không trạng thái lưu profile — rủi ro exploit bằng thời tiết bằng không.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, helper & sim**:
  - `shared/config.ts`: `WET_ROAD`.
  - `shared/worldTime.ts`: `roadGrip`.
  - `shared/sim/vehicle.ts`: `CarInput.grip?` + 3 hệ số, default `1`.
- [ ] **P2 — Server & client authoritative wiring**:
  - `server/room.ts:1068` truyền grip; bridge traffic/police/events lấy `weather` từ room.
  - `src/net/prediction.ts` + `src/game/game.ts:401`: predictor dùng `wx`.
- [ ] **P3 — Visual/HUD feedback**:
  - `src/render/roads.ts`, `src/render/effects.ts`, `src/ui/hud.ts` + `src/styles.css`: đường ướt, spray, nhãn grip.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs` với override thời tiết `rain` để so sánh ảnh.

## Test
- `tests/worldTime.test.ts` (mới hoặc bổ sung): `roadGrip('rain') === WET_ROAD.rainGrip`, `roadGrip('clear') === roadGrip('fog') === 1`, giá trị nằm trong `[0.5, 1]`.
- `tests/sim.test.ts`: cùng input 60 tick trên flat world, xe mưa có `|yaw|` nhỏ hơn xe khô ≥ 25% khi đánh lái, quãng đường dừng từ 20 m/s dài hơn ≥ 20%, vận tốc tối đa sau 5 s throttle **chênh ≤ 1%** (chứng minh không đổi accel/top speed); `grip` không truyền → kết quả **byte-equal** với fixture cũ (regression).
- `tests/vehicleTerrain.test.ts`, `tests/asteroidFixes.test.ts`, `tests/districts.test.ts`, `tests/tuning.test.ts`: chạy lại nguyên vẹn để khẳng định ramp/grade/collider/nitro không đổi khi dùng default grip.
- `tests/protocol.test.ts`: snapshot vẫn có `wx` hợp lệ, không expect field mới; `parseClientMessage` không đổi; `PROTOCOL_VERSION` vẫn 11.
- `tests/server.test.ts`: 2 client, room `weather = 'rain'`, cùng lệnh input drive 2 s → tọa độ xe khác room `weather = 'clear'` theo hướng trượt dự kiến; đổi weather giữa chừng → grip đổi ngay tick sau; reconnect không mang trạng thái grip (derive từ `wx`).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng vật lý
| Hạng mục | Khô ráo | Mưa | Ghi chú |
|---|---|---|---|
| Grip | `1.0` | `0.7` | fog = 1.0 |
| Tốc độ tối đa | `26 m/s` (sedan) | `26 m/s` | **không đổi** |
| Gia tốc | `9.5 m/s²` | `9.5 m/s²` | **không đổi** |
| Lái (yaw/steer) | 100% | 70% | vào cua cần sớm hơn |
| Phanh | `18 m/s²` | `12.6 m/s²` | dừng từ 26 m/s: `18.8 m` → `26.8 m` |
| Drag | `0.55/s` | `0.72/s` | `dragGain = 0.5` |
| Handbrake | drift cũ | dễ trượt đuôi hơn | dùng chung grip |

So sánh: mưa kéo dài 180–300 s và chiếm 28% thời gian (`TIME_CYCLE.weatherWeights`), nhưng không đem lại tiền/RP — đây là thử thách kỹ năng, không phải luồng farm. Xe mưa chậm hơn ở cua và phanh nhưng vẫn đi thẳng tốt, nên không làm heist/race bất khả thi; người chơi có thể đợi hết mưa hoặc dùng nitro như cũ để bù tốc độ.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Prediction lệch khi `wx` đổi giữa 2 snap | Client lưu weather cuối từ snap, server vẫn authoritative; clamp grip `[0.5,1]`; tối đa 1 tick (50 ms) khác biệt. |
| Test cũ so sánh số học chính xác bị hỏng | `grip` optional, default `1`; khi không truyền, biểu thức nhân `1` giữ nguyên kết quả — có test byte-equal. |
| Xe trượt rơi khỏi đường/dốc | Không đụng `surfaceGradeAt`, `PARK_SPEED` hay `resolveCircleV`; grip chỉ đổi yaw/phanh/drag, vẫn bám mặt đất theo `world.ground`. |
| NPC xe bám hơn người chơi | Thêm `weather` vào bridge của traffic/police/events, cùng `roadGrip`; test server so sánh 2 weather. |
| Fog bị hiểu nhầm là trơn | `roadGrip('fog') = 1`; fog đã có ảnh hưởng tầm nhìn ở render — test khóa. |
| Đụng `city.version` / mất nhà an toàn | Không sửa `shared/city/*`, không sinh POI hay geometry; chỉ đổi material/particle render. |
| Hiệu ứng mưa trùng audio cũ | Dùng lại `audio.rain()` và `effects.setRain()`; không thêm cue/particle system mới. |
| Grip bị client gửi lên để gian lận | `grip` **không** nằm trong `InputMessage`; server tự derive từ `weather` của chính nó. |
| Mưa làm race/heist thất bại ngoài ý muốn | Không đổi top speed/accel; kiểm tra `tests/sim.test.ts` chênh ≤ 1% và smoke chế độ rain. |

## Definition of Done
- [ ] `roadGrip` map đúng 3 WeatherKind; `stepVehicle` dùng grip ở 3 chỗ, mặc định `1`.
- [ ] Server, traffic, police, armored truck và client prediction cùng dùng một nguồn grip từ `wx`.
- [ ] Mưa: lái chậm hơn ~30%, phanh dài hơn ≥ 20%, top speed/accel không đổi; fog không trơn.
- [ ] Đường ướt/spray/HUD hiển thị đúng, audio mưa cũ vẫn chạy; không POI/DB/protocol mới.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
