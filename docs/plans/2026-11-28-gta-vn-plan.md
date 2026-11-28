# GTA-VN — Web 3D MMO sandbox (Vite + TypeScript + Node/ws)

## Mục tiêu
Game web 3D nhiều người chơi lấy cảm hứng GTA: thành phố low-poly sinh hoàn toàn bằng code, đi bộ, lái xe, bắn súng, chat, HUD kiểu GTA. Server authoritative, client prediction/interpolation.

## Quyết định kiến trúc
- Client: Vite 8 + TypeScript 5.9 + Three.js 0.187 (vanilla).
- Server: Node 24 + `ws`, serve static `dist/`, một process.
- DB: `node:sqlite` built-in; bảng `players(token, name, money, skin, x, y, z, yaw, ...)`.
- Netcode: tick snapshot 20 Hz, input 30 Hz, interest radius 120 m, protocol JSON key ngắn, validator thủ công.
- Assets: procedural (box geometry, canvas texture, WebAudio synth).

## Phạm vi v1
Đi bộ/chạy/nhảy, 3 loại xe, 2 súng hitscan, HP/chết/hồi sinh, tiền, chat, killfeed, minimap, scoreboard, reconnect, lưu profile.
Ngoài phạm vi: cảnh sát, nhiệm vụ, shop, model GLTF, mobile, multi-room, account mật khẩu.

## Task list
- [x] P1 Scaffold + docs
- [x] P1 shared/config, shared/math, shared/city + test
- [x] P2 shared sim: player, vehicle, combat, spatial hash, protocol + test
- [x] P3 server: game loop, session, snapshot, persistence, static + integration test
- [x] P4 client netcode: prediction/reconciliation, interpolation
- [x] P4 client render: scene, city, humanoid, car, effects, minimap, input, camera
- [x] P5 gameplay: xe, súng, chết/hồi sinh, killfeed, tiền
- [x] P6 UI: menu, HUD, chat, scoreboard, reconnect; audio
- [x] P7 typecheck/test/build, smoke test 2 client, README

## Rủi ro
| Rủi ro | Giảm thiểu |
|---|---|
| Reconciliation giật | Ngưỡng snap/lerp, replay input, log error |
| Lệch resolve Vite/tsx | Import tương đối, pin version, verify sớm |
| Scope phình | Bám phạm vi v1 |
| Hiệu năng thành phố | Merge geometry, instancing, fog, DPR cap |
| node:sqlite experimental | Chỉ dùng DatabaseSync cơ bản, bọc trong persistence.ts |
