# GTA-VN v22 — Độ vũ khí tại Ammu-Nation (Weapon Mods & Suppressor)

## Mục tiêu
Ammu-Nation hiện chỉ bán 4 khẩu súng cố định với thông số đóng băng trong `WEAPONS` (`shared/config.ts:112`): mua xong là `(damage, magSize, spread, range)` không bao giờ đổi, `Loadout` cũng không có chỗ lưu độ lại (`shared/sim/combat.ts:190`). Trong khi đó GTA có một vòng lặp rất quan trọng: mang súng tới tiệm, gắn giảm thanh / băng dài / kính ngắm, rồi dùng lại trong phi vụ — giảm thanh còn đổi luật truy nã (bắn không có nhân chứng thì không lên sao).

Plan này thêm **một hệ thống duy nhất: độ vũ khí vĩnh viễn tại POI `ammu` hiện có**:
- **3 loại mod** áp dụng cho 4 súng: `suppressor` (giảm thanh: −15% damage, −20% tầm, bắn im lặng với dân thường nếu không ai nhìn thấy), `extmag` (băng dài +50%), `scope` (spread ×0.7, tầm ×1.15).
- **Sở hữu vĩnh viễn theo profile**: bitmask `weaponMods` lưu SQLite, giữ qua reconnect/chết/bị tù (khác với vũ khí bị tịch thu). Chỉ mua khi đã có súng tương ứng, đúng danh sách tương thích, chưa có mod đó, đang đứng ở `ammu`, còn tiền.
- **Hiệu lực thật trên server**: `currentSpec()`/`weaponSpec()` là nguồn duy nhất trả thông số đã mod, nên cả bắn, nạp đạn, reload và HUD đều dùng chung một công thức; không client nào tự tính damage hay tự trừ tiền.
- **Giảm thanh ảnh h tới sao**: chỉ chặn sao "nghe tiếng súng" (`nearOtherPlayer` ở `server/room.ts:1338` và `civilians.alertGunshot` ở `:1252`); bắn trúng cảnh sát/người chơi/dân thường vẫn lên sao như cũ (`wanted-police` không bị viết lại).
- **Không POI, vũ khí, loại đạn hay achievements mới**: tái dùng `ammu`, `ShopUI`, `progression`, `combat`, HUD, audio, minimap.

## Phạm vi
- **Trong phạm vi**: `WEAPON_MODS` config, `MOD_BITS` bitmask, 1 `WeaponModMessage`, `SelfSnapshot.weaponMods?`, optional `shot.s?`, 1 cột SQLite `weapon_mods`, một `WeaponModsManager` server-authoritative, panel "Độ vũ khí" trong ShopUI, mod meshes trên nhân vật, unit + integration test.
- **Ngoài phạm vi**: không đổi `WEAPONS` gốc, không thêm súng/đạn/grenade, không sinh POI hay đổi `generatePois` (mỗi đổi ở đó đổi `city.version` và xóa nhà an toàn đã mua — `server/room.ts:493`), không đổi AI cảnh sát/heist/bounty/casino/chop shop/jail, không thêm level unlock (thẳng hàng với nguyên tắc "level không cho lợi thế chiến đấu" của plan `reputation-progression`), không thêm achievement counters, không bump `PROTOCOL_VERSION`.
- **Không trùng plan hiện có**: `economy-shops-missions` định nghĩa Ammu-Nation và giá súng (ở đây chỉ mở rộng cùng quầy, không cửa hàng mới); `expanded-arsenal-grenades` thêm vũ khí (ở đây không thêm vũ khí); `vehicle-tuning-nitro` là độ **xe** ở LS Customs (ở đây là độ **súng** ở Ammu-Nation, config/message riêng); `wanted-police` giữ nguyên luật sao (ở đây chỉ thêm một ngoại lệ có nhân chứng cho giảm thanh); `busted-jail` tịch thu súng nhưng không xóa mod đã mua; `chop-shop-hotwire`, `stunt-jumps-airtime`, `rampage-challenge`, `hidden-packages-collectibles` không đụng tới súng.

## Trải nghiệm người chơi (luồng 1 lần độ súng)
1. **Vào tiệm**: đứng trong POI `ammu`, nhấn `E` → ShopUI mở như hiện tại. Panel cũ (phím 1–7) giữ nguyên; panel mới "ĐỘ VŨ KHÍ" liệt kê 4 súng đã sở hữu và tối đa 3 mod/súng, mỗi ô hiện giá và trạng thái (`Đã có` / `Chưa có súng` / `Không đủ tiền`).
2. **Mua**: click `Giảm thanh · $450` trên Súng lục → server trừ tiền, cộng 25 RP, gắn bit mod vào loadout, lưu profile ngay, notify `Đã gắn Giảm thanh cho Súng lục (-$450)`. HUD đổi `12/48` thành `12/48 · Giảm thanh` và băng của SMG thành `45` nếu có băng dài.
3. **Dùng giảm thanh**: đứng bắn SMG đã gắn giảm thanh chỗ vắng → không có cảnh báo dân thường, không lên sao dù có người chơi khác trong `POLICE.nearShotRadius`; tracer mảnh hơn, tiếng súng nhỏ hơn. Bắn trúng người chơi/cảnh sát/dân thường → vẫn +1 sao y hệt cũ.
4. **Ra ngoài đời**: mod đi theo profile: chết hồi sinh, bị bắt tịch thu súng, reconnect, server restart → súng phải mua lại nhưng mod vẫn có; nạp lại đạn tự đúng sức chứa băng dài.

## Quyết định kiến trúc
- **Config tập trung (`shared/config.ts`)**:
  ```ts
  export type WeaponModId = 'suppressor' | 'extmag' | 'scope';
  export const MOD_ORDER: readonly WeaponModId[] = ['suppressor', 'extmag', 'scope'];
  export const MOD_BITS = 3;
  export const WEAPON_MODS = {
    suppressor: {
      label: 'Giảm thanh', price: 450,
      weapons: ['pistol', 'smg', 'carbine'] as readonly WeaponId[],
      damage: 0.85, range: 0.8,
    },
    extmag: {
      label: 'Băng dài', price: 300,
      weapons: ['pistol', 'smg', 'shotgun', 'carbine'] as readonly WeaponId[],
      magSize: 1.5,
    },
    scope: {
      label: 'Kính ngắm', price: 350,
      weapons: ['smg', 'carbine'] as readonly WeaponId[],
      spread: 0.7, range: 1.15,
    },
  } as const;
  export const SUPPRESSOR_WITNESS_RADIUS = 18;
  ```
  Thêm `weaponMod: 25` vào `RP_REWARDS` (`shared/config.ts:797`). Không đụng `UNLOCKS` (`:816`) hay `SHOP_PRICES` (`:583`). Bit packing: `1 << (WEAPONS[weapon].index * MOD_BITS + MOD_ORDER.indexOf(mod))` → cao nhất bit 17, vừa trong `INTEGER` SQLite.
- **Tính chất một nguồn (`shared/sim/combat.ts`)**:
  ```ts
  export interface Loadout { // bổ sung
    mods: number;            // bitmask đã sở hữu, 0 = không mod
  }
  export function modBit(weapon: WeaponId, mod: WeaponModId): number;
  export function moddedSpec(weapon: WeaponId, mods: number): WeaponSpec;
  export function weaponSpec(loadout: Loadout, weapon: WeaponId): WeaponSpec;
  export function sanitizeWeaponMods(bits: number): number;
  ```
  `moddedSpec` clone `WEAPONS[weapon]` rồi nhân đúng hệ số (làm tròn `magSize`/`range` ở cuối, clamp `spread >= 0`, damage ≥ 1). `currentSpec(loadout) = weaponSpec(loadout, loadout.current)`; `consumeShot`, `startReload`, `tickWeapon`, `refillAllAmmo`, `unlockWeapon` đều đổi từ `WEAPONS[...]` sang `weaponSpec(...)` để băng dài có tác dụng ở mọi chỗ. Khi mods = 0, `moddedSpec` trả thông số **giống hệt hiện tại** (test khóa regression).
- **Manager server-authoritative (`server/weaponMods.ts` mới)**:
  ```ts
  export type ModError = 'dead' | 'in-vehicle' | 'not-at-ammu' | 'no-weapon'
    | 'incompatible' | 'owned' | 'reloading' | 'poor';
  export interface WeaponModsRoomBridge {
    atAmmu(x: number, z: number): boolean;
    notify(id: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
    save(player: ServerPlayer): void;
    awardRp(player: ServerPlayer): void;
  }
  export class WeaponModsManager {
    buy(player: ServerPlayer, weapon: WeaponId, mod: WeaponModId, bridge: WeaponModsRoomBridge): ModError | null;
    canBuy(player: ServerPlayer, weapon: WeaponId, mod: WeaponModId, now: number): ModError | null;
    sanitize(bits: number): number;
  }
  ```
  `canBuy` là nơi duy nhất kiểm tra điều kiện; `buy` gọi lại `canBuy`, trừ tiền, `loadout.mods |= bit`, cộng băng dài vào `ammo.mag` ngay (`mag += newMag - oldMag`), `bridge.save` + `bridge.awardRp`. Không đọc input/render, không tin bitmask từ client.
- **Witness giảm thanh (`server/room.ts:1198`)**: `const suppressed = hasMod(loadout, 'suppressor')`; chỉ gọi `this.civilians.alertGunshot` (`:1252`) khi `!suppressed || this.civilians.anyNear(origin.x, origin.z, SUPPRESSOR_WITNESS_RADIUS)`; chỉ cộng sao `nearOtherPlayer` (`:1338`) khi `!suppressed`. Các `addWanted` khi trúng cop/player (`:1328`, `:1335`) và `civilians.damageCivilian` (khi dân chết) giữ nguyên.
- **Không có message song song**: mua mod dùng `WeaponModMessage` riêng (`t: 'mod'`, index số như `TuneMessage.neon`), đi qua `gameServer.ts` case `mod`. Súng/mods trong snapshot là optional; client cũ đọc `?? 0` và bỏ qua `shot.s`.

## Protocol
- Thêm `ClientMessage`:
  ```ts
  export interface WeaponModMessage { t: 'mod'; weapon: number; mod: number; }
  ```
  `weapon` là index trong `WEAPON_ORDER`, `mod` là index trong `MOD_ORDER`. `parseClientMessage` (`shared/protocol.ts:600`) kiểm tra `isInt` + range; trả `invalid-mod`; mọi index lạ bị từ chối trước khi tới room.
- Thêm vào `SelfSnapshot` (optional, client đọc `?? 0`):
  ```ts
  /** Bitmask các mod vũ khí đã mua; chỉ gửi cho chính người chơi. */
  weaponMods?: number;
  ```
- Mở rộng event `shot` (`:431`) với `s?: boolean` — `true` khi cú bắn dùng giảm thanh. Client cũ bỏ qua field; client mới thu nhỏ tracer và giảm gain âm thanh.
- Thêm `isValidWeaponModMessage` dùng chung `isInt`; test trong `tests/protocol.test.ts` theo pattern `isValidTaxiStateMessage`.
- **Không đổi** `ServerMessage`, `PlayerRow`, `VehicleRow`, `WelcomeMessage`, `SHOP_PRICES`, `PROTOCOL_VERSION`: field/event mới optional và message mới được parse chặt, client/server cũ vẫn tương thích; tránh va bước bump đang mở của plan jail.

## Thay đổi theo file
| File | Thay đổi |
|---|---|
| `shared/config.ts` | `WeaponModId`, `MOD_ORDER`, `MOD_BITS`, `WEAPON_MODS`, `SUPPRESSOR_WITNESS_RADIUS`; `RP_REWARDS.weaponMod = 25`. |
| `shared/sim/combat.ts` | `Loadout.mods`, `modBit`, `moddedSpec`, `weaponSpec`, `sanitizeWeaponMods`, `hasMod`; `currentSpec`/`consumeShot`/`startReload`/`tickWeapon`/`refillAllAmmo`/`unlockWeapon`/`createLoadout` dùng spec đã mod; `createLoadout(unlocked, mods = 0)`. |
| `shared/protocol.ts` | `WeaponModMessage`, `MOD_ORDER` import, case parse + `isValidWeaponModMessage`, `SelfSnapshot.weaponMods?`, `shot.s?`. |
| `server/weaponMods.ts` (mới) | `WeaponModsManager`: `canBuy`, `buy`, `sanitize`, danh sách lỗi, trừ tiền + cộng băng + save + RP. |
| `server/progression.ts` | `'weaponMod'` trong `RpReason` (`:24`) và `BASE_REWARDS` (`:71`). |
| `server/room.ts` | `addPlayer` truyền `profile.weaponMods` vào `createLoadout` (`:354`); khởi tạo manager; case `handleShoot` suppressed (`:1252`, `:1338`) + `shot.s`; `handleMod`; `handleShop` dùng `weaponSpec` qua `refillAllAmmo`; `snapshotFor` gửi `weaponMods` (`:2763`); `profileOf` (`:2982`) lưu lại bitmask. |
| `server/gameServer.ts` | case `'mod'` trong dispatch (`:214`) gọi `room.handleMod`; không đổi snapshot/event. |
| `server/persistence.ts` | `weapon_mods INTEGER NOT NULL DEFAULT 0` + migration trong `migrateColumns` (`:200`), `StoredProfile.weaponMods`, load/save/clamp qua `sanitizeWeaponMods`, upsert ở `:261`. |
| `src/net/client.ts` | `sendMod(weapon: number, mod: number): void` (gần `:219`). |
| `src/ui/shop.ts` | Callback `onMod`, panel "ĐỘ VŨ KHÍ" (chọn súng bằng chip, click mod), `show/sync` nhận `weaponMods`, disable theo sở hữu/tương thích/tiền; phím 1–7 giữ nguyên. |
| `src/game/game.ts` | Wire `onMod`, truyền `self.weaponMods ?? 0` vào shop/HUD, dùng `moddedSpec` cho hiển thị đạn, `shot.s` → tracer nhỏ + audio nhỏ; `setWeapon(index, mods)` cho avatar/remote. |
| `src/render/humanoid.ts`, `src/render/character.ts` | Thêm 3 mesh nhỏ (ống giảm thanh, kính ngắm, băng dài) vào từng nhóm súng; `setWeapon(index, mods)` toggle ẩn/hiện, cập nhật interface `CharacterView` (`character.ts:59`). |
| `src/game/audio.ts` | `shoot(weaponIndex, volume, suppressed = false)` giảm gain và chớp sáng khi `suppressed`. |
| `src/styles.css` | Style chip chọn súng, hàng mod, trạng thái `owned`/`locked` trong `.shop-card`. |
| `tests/weaponMods.test.ts` (mới), `tests/protocol.test.ts`, `tests/persistence.test.ts`, `tests/server.test.ts` | Test spec/bitmask/guard/suppressor, validator, migration, integration 2 client; khóa `mods = 0` không đổi thông số cũ. |

## Cơ chế gameplay chi tiết
1. **Tính thông số (`moddedSpec`)**: nhân hệ số rồi `Math.round` cho `magSize` (pistol 12→18, smg 30→45, shotgun 6→9, carbine 30→45) và `range`; `damage` nhân 0.85 (pistol 24→20.4); `spread` nhân 0.7. Mod stack được (vd SMG vừa giảm thanh vừa băng dài vừa kính: damage 9.35, mag 45, spread 0.0224, range 97.75). Không mod → trả `WEAPONS[weapon]` nguyên vẹn.
2. **Mua (`handleMod`)**: kiểm tra `dead`, `vehicleId !== null`, `atAmmu` (dùng chung `nearestPoi(..., 'ammu', 1.2)` như `handleShop` ở `server/room.ts:1901`), `hasWeapon`, mod nằm trong `WEAPON_MODS[mod].weapons`, chưa có bit, `!isReloading`, `money >= price`. Thành công: trừ tiền, `progression.award(player, 'weaponMod', ...)`, notify, lưu profile ngay — không chờ autosave 30 s.
3. **Băng dài & reload**: lúc mua cộng ngay phần chênh vào `ammo.mag`; `startReload`/`tickWeapon` dùng `weaponSpec` nên nạp tới sức chứa mới; `refillAllAmmo` (mua `'ammo'`) cũng đổ đầy băng mới. Từ chối mua khi đang reload để tránh lệch `reloadEnd`.
4. **Giảm thanh & sao**: trong `handleShoot`, `suppressed = hasMod(loadout, 'suppressor')` chỉ áp cho súng (bat/grenade không có mod). Bỏ `civilians.alertGunshot` khi không có dân thường trong 18 m; bỏ `addWanted(player, 1, false)` nhánh `nearOtherPlayer` khi suppressed. Trúng cop/player vẫn `addWanted` như `:1328`/`:1335`; dân chết vẫn cộng sao qua `civilians.ts:234`. Đẩy `shot.s = suppressed` để client chỉnh hiệu ứng.
5. **Profile & vòng đời**: `profileOf` ghi `loadout.mods`; `addPlayer` tạo loadout với `(profile.unlockedWeapons, profile.weaponMods)`; `killPlayer`/bust gọi `createLoadout(...)` nhưng truyền mods cũ → mất súng, giữ mod (đúng chất tài sản cố định trong GTA). `sanitizeWeaponMods` chặn bit lạ từ DB cũ/override.
6. **Phản hồi client**: `self.weaponMods` → ShopUI hiển thị "Đã gắn", HUD hiện biểu tượng mod cạnh tên súng và sức chứa băng mới; `shot.s` → `effects.tracer` mảnh hơn + `audio.shoot(..., true)`; mod meshes hiện trên avatar và nhân vật khác. Client **không** tự trừ tiền hay tự tính damage.

## Thứ tự thực hiện
- [ ] **P1 — Shared config, combat & protocol**:
  - `shared/config.ts`: `WEAPON_MODS`, `MOD_ORDER`, `MOD_BITS`, `SUPPRESSOR_WITNESS_RADIUS`, `RP_REWARDS.weaponMod`.
  - `shared/sim/combat.ts`: `Loadout.mods`, `modBit`, `moddedSpec`, `weaponSpec`, `sanitizeWeaponMods`, `hasMod`; thay mọi `WEAPONS[...]` nội bộ bằng `weaponSpec`.
  - `shared/protocol.ts`: `WeaponModMessage`, parse + validator, `SelfSnapshot.weaponMods?`, `shot.s?`.
- [ ] **P2 — Server manager, persistence & room**:
  - `server/weaponMods.ts`: `canBuy`, `buy`, `sanitize`.
  - `server/progression.ts`: reason `weaponMod`.
  - `server/persistence.ts`: cột + migration + load/save/clamp.
  - `server/room.ts`, `server/gameServer.ts`: case `mod`, suppressed shot, `shot.s`, snapshot/profile wiring.
- [ ] **P3 — Client UI, render, audio**:
  - `src/net/client.ts`, `src/ui/shop.ts`, `src/game/game.ts`, `src/styles.css`: panel độ súng, HUD, wiring.
  - `src/render/humanoid.ts`, `src/render/character.ts`, `src/game/audio.ts`: mod meshes + suppressed cue.
- [ ] **P4 — Testing & verification**: chạy toàn bộ test dưới đây, sau đó `pnpm typecheck`, `pnpm test`, `pnpm build` và (nếu có Chrome) `scripts/smoke.mjs`.

## Test
- `tests/weaponMods.test.ts` (mới): `moddedSpec('pistol', 0)` deep-equal `WEAPONS.pistol`; extmag cho pistol 18 / smg 45 / shotgun 9 / carbine 45; suppressor damage 24→20.4 và range 110→88; scope spread 0.032→0.0224; stack 3 mod đúng công thức; `modBit` không đụng bit của súng khác; `sanitizeWeaponMods(-1 | 1<<31 | 0x3ffff)` chỉ giữ bit hợp lệ; `canBuy` trả `no-weapon`, `incompatible` (scope cho shotgun), `owned`, `poor`, `reloading`; `buy` trừ đúng $450 cho suppressor pistol, tăng mag ngay, save + 25 RP, và không mua được lần 2.
- `tests/protocol.test.ts`: `parseClientMessage` chấp nhận `{t:'mod',weapon:2,mod:0}`, từ chối `weapon = -1/6/1.5/NaN`, `mod = -1/3/'0'`; `isValidWeaponModMessage` chấp nhận 0, từ chối field thiếu; vẫn chấp nhận `shop`/`interact` cũ.
- `tests/combat.test.ts`: với `mods = 0`, `currentSpec`/`consumeShot`/`startReload`/`tickWeapon` giữ y hệt baseline hiện tại (đảm bảo các plan cũ không regression); với extmag, `tickWeapon` nạp tới 45 và `refillAllAmmo` đổ đúng băng mới.
- `tests/server.test.ts`: 2 client trong Ammu-Nation, client A mua súng rồi mua suppressor → snapshot `self.weaponMods` có bit, money trừ đúng, nhận `notice`, RP +25; bắn chỗ vắng có người khác trong `nearShotRadius` → `wanted` vẫn 0 và event `shot.s === true`; bắn trúng client B → +1 sao như cũ; client B không có mod → bắn cùng chỗ vẫn +1 sao; spam `{t:'mod'}` lần 2 → không trừ tiền thêm; client ngoài POI → `not-at-ammu`.
- `tests/persistence.test.ts`: DB cũ (không có cột `weapon_mods`) mở lên tự động có cột default 0; save/load giữ bitmask; giá trị lạ bị `sanitizeWeaponMods` chặn.
- `tests/city.test.ts`: `generateCity` vẫn trả `ammu` POI như fixture và `city.version` không đổi (không sửa generator).
- Chạy `pnpm typecheck`, `pnpm test`, `pnpm build`, `scripts/smoke.mjs`.

## Cân bằng kinh tế
| Mod | Giá | RP | Tác dụng | Súng áp dụng |
|---|---|---|---|---|
| Giảm thanh | $450 | 25 | −15% damage, −20% tầm, im lặng khi không có nhân chứng | Súng lục, SMG, Carbine |
| Băng dài | $300 | 25 | +50% băng | Súng lục, SMG, Shotgun, Carbine |
| Kính ngắm | $350 | 25 | spread ×0.7, tầm ×1.15 | SMG, Carbine |

Chi phí tối đa: Súng lục $750, SMG $1.100, Shotgun $300, Carbine $1.100 → $3.250 nếu độ toàn kho (chưa tính $1.000 tiền mua súng). So sánh: SMG $250, Carbine $450, giáp $120, thuốc $60, nạp đạn $50, Pay 'n' Spray $100; cướp tiệm $200–$300/90 s, chop shop $99–$320/lần. Độ một khẩu tốn vài phi vụ nhỏ, RP cố định 25/lần (thấp hơn `tunePurchase` 20 nhưng không farm được vì mỗi mod mua một lần), không tạo tiền mới. Giảm thanh yếu đi ở damage/tầm nên không phải "mua là mạnh hơn": đổi lấy khả năng bắn lén, đúng chất GTA.

## Rủi ro & Edge cases
| Rủi ro | Giảm thiểu |
|---|---|
| Đổi `currentSpec` làm sai damage của mọi súng cũ | `moddedSpec(weapon, 0)` trả nguyên `WEAPONS[weapon]`; test khóa baseline cho `castPellets`, `consumeShot`, reload. |
| Giảm thanh thành "bất khả xâm phạm" (bắn không sao mãi) | Chỉ chặn sao do **tiếng súng**; trúng cop/player/dân thường vẫn +1 sao; có dân trong 18 m vẫn `alertGunshot`. |
| Dân thường báo động dù đã giảm thanh | Dùng `civilians.anyNear` làm nhân chứng; không witness thì bỏ alert, có witness thì giữ nguyên luật cũ. |
| Băng dài mua lúc đang reload làm lệch `reloadEnd` | `canBuy` trả `reloading`; chỉ cho mua khi `!isReloading`; lúc mua cộng phần chênh vào `mag` ngay. |
| Client gửi bitmask giả để mở mod miễn phí | Client chỉ gửi 2 index, server tự tính bit và tự kiểm tra tiền/sở hữu; `weaponMods` snapshot là read-only. |
| DB cũ/lạ có bit ngoài 0..17 | `sanitizeWeaponMods` mask theo `WEAPON_ORDER.length * MOD_BITS`; load clamp, không parse JSON người dùng. |
| Reconnect/chết/bị tù mất mod đã mua | `weaponMods` nằm trong `StoredProfile`, truyền vào `createLoadout` cả lúc hồi sinh lẫn lúc `addPlayer`. |
| Nhầm luồng mua súng/phím 1–7 | Panel mod click-only, không chiếm `Digit1..Digit7`; `Esc`/`E` vẫn đóng shop như cũ. |
| Đụng POI/city.version làm mất nhà an toàn | Không sửa `generatePois`; tái dùng `ammu` qua `nearestPoi` hiện có; test khóa `city.version`. |
| Client/server cũ không hiểu field mới | `weaponMods?`/`shot.s?` optional, message `'mod'` được parse riêng; `PROTOCOL_VERSION` giữ nguyên để không va plan jail. |
| Mod mesh làm tăng draw call khi có 64 người | 3 mesh nhỏ tái dùng geometry/material tĩnh, ẩn mặc định và chỉ hiện theo bit; không thêm texture. |

## Definition of Done
- [ ] Đứng ở Ammu-Nation mở được panel "ĐỘ VŨ KHÍ", mua đúng 3 loại mod cho đúng súng tương thích; tiền/RP trừ/cộng đúng và lưu profile ngay.
- [ ] `magSize`/`spread`/`damage`/`range` thay đổi đúng công thức ở cả server lẫn HUD; `mods = 0` giữ nguyên thông số cũ.
- [ ] SMG giảm thanh bắn chỗ vắng không lên sao, không báo dân thường nếu không có nhân chứng; bắn trúng người/cảnh sát vẫn +1 sao.
- [ ] Chết, bị bắt, reconnect, restart vẫn giữ mod; nạp đạn đúng băng dài; spam mua không trừ tiền lần 2.
- [ ] Không thêm POI, không đổi `city.version`, không bump `PROTOCOL_VERSION`, không đụng achievement/unlock.
- [ ] Toàn bộ test cũ + mới pass; `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke test thành công.
