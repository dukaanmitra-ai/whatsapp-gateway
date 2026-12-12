# Changelog

## [1.1.0](https://github.com/dukaanmitra-ai/whatsapp-gateway/compare/v1.0.0...v1.1.0) (2026-12-12)


### Features

* configure funding rails for GitHub Sponsors and sovereign UPI partners ([478c285](https://github.com/dukaanmitra-ai/whatsapp-gateway/commit/478c285e8797888473034e5b6c44574d7342eda2))
* externalize WhatsApp session and QR state to Redis SessionStore ([#15](https://github.com/dukaanmitra-ai/whatsapp-gateway/issues/15)) ([0604637](https://github.com/dukaanmitra-ai/whatsapp-gateway/commit/060463753ea34019cb016bb954178da0c8ecc814))
* initial release of DukaanMitra free self-hosted WhatsApp Gateway (OpenWA) ([c05dd0a](https://github.com/dukaanmitra-ai/whatsapp-gateway/commit/c05dd0ae9752d67dcf022ec0f8c776d053ebe4b0))
* **rbac:** require Bearer auth and canonical 5-tier RBAC on all gateway routes with CI ([#16](https://github.com/dukaanmitra-ai/whatsapp-gateway/issues/16)) ([8ef80ec](https://github.com/dukaanmitra-ai/whatsapp-gateway/commit/8ef80ec4775be51ab3a2384777719ba98d766708))


### Bug Fixes

* **docker:** rewrite Dockerfile for dist/gateway.js with npm ci and non-root user ([#14](https://github.com/dukaanmitra-ai/whatsapp-gateway/issues/14)) ([a3a09d9](https://github.com/dukaanmitra-ai/whatsapp-gateway/commit/a3a09d95e78622dd594281eb35fe773b3175e5b7))
