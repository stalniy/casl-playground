# Changelog

## [0.2.0](https://github.com/stalniy/casl-playground/compare/v0.1.0...v0.2.0) (2026-12-14)


### Features

* adds bridge to evaluate ability soure in a separate worker ([543320d](https://github.com/stalniy/casl-playground/commit/543320d3ab697f895f8cf1508ec3d0018d963bbf))
* adds embedded forms ([699aef8](https://github.com/stalniy/casl-playground/commit/699aef8af6aef2d8539b4d2d58f3609a35cb73ea))
* adds generation of AppAbility and exposure of schema.ts in ability editor ([#18](https://github.com/stalniy/casl-playground/issues/18)) ([5c30ea0](https://github.com/stalniy/casl-playground/commit/5c30ea0a92c90eaafa3542f403989d19b8573165))
* adds import path suggestions in ability editor ([3cda6d3](https://github.com/stalniy/casl-playground/commit/3cda6d3fd9c381ed35bf69ee185ecbddeb09b666))
* adds possibility to import real casl libs in ability editor ([9a249ca](https://github.com/stalniy/casl-playground/commit/9a249ca719f97bda9c037ffcd2582cc55bb6094e))
* adds support for types in ability editor ([c234636](https://github.com/stalniy/casl-playground/commit/c234636b54aaa94501b0aa8f49bff45e37dccb1b))
* generates realistic seeds with faker ([#25](https://github.com/stalniy/casl-playground/issues/25)) ([489b946](https://github.com/stalniy/casl-playground/commit/489b946c1fe936500241d30f40a3542fc2b787ab))
* separates UI related permission check done on API so they dont confuse user in trace ([337e068](https://github.com/stalniy/casl-playground/commit/337e0681de7488a2859a730f7d3b75213c7d3a31))
* stop restoring pg db from snapshot on every request ([9409567](https://github.com/stalniy/casl-playground/commit/94095671ad4887562ebc961b6a101886519b2620))


### Bug Fixes

* distinguish entity routes from control endpoints ([6fddbd8](https://github.com/stalniy/casl-playground/commit/6fddbd82f77f63c762ca1063a8e948179c6963a8))
* encapsulates css styles in shadow root ([98974e2](https://github.com/stalniy/casl-playground/commit/98974e203dfa7976aea5926210fd81aaeb8aacd7))
* properly highlight code in hover hints ([4c43191](https://github.com/stalniy/casl-playground/commit/4c4319154ffdb0d28c3c2118a2d96a7351867e31))
* scope membership tables and rules by tenant ([#22](https://github.com/stalniy/casl-playground/issues/22)) ([8c002ca](https://github.com/stalniy/casl-playground/commit/8c002cae4a296665f4c4161abcc0caf7c6efffce))

## [0.1.0](https://github.com/stalniy/casl-playground/compare/v0.0.1...v0.1.0) (2026-12-07)


### Features

* adds documentation links ([924d682](https://github.com/stalniy/casl-playground/commit/924d6826607dfcffea6b0f273b3af1a8c94e78bf))
* adds logo, exampls and observability ([f5aea6d](https://github.com/stalniy/casl-playground/commit/f5aea6d5cd440bca9f8dee3e0bd6ab36e29dd91f))
* adds possibility to compose/replay request under another identity ([5e762cb](https://github.com/stalniy/casl-playground/commit/5e762cb253695936f3c9068b9336442e8beefc28))
* improve SQL formatting in tracing and app code ([08b7d1a](https://github.com/stalniy/casl-playground/commit/08b7d1a9db7c7275d6a0a3cc7aa75fd8b740780f))
* initial version ([83bb4c2](https://github.com/stalniy/casl-playground/commit/83bb4c2115039e55bfd381164fc02a77614bbb5c))


### Bug Fixes

* display abac abilities defs as others and adds About button ([0c5975f](https://github.com/stalniy/casl-playground/commit/0c5975f6a8c866cde7a2b745bb383a8b1dd97a91))
* fixes db paths ([00f19e2](https://github.com/stalniy/casl-playground/commit/00f19e2a93b2b6b7583c4fbeec490b52f37f2d2a))
* improves formatting of accessibleBy in tracing ([d416619](https://github.com/stalniy/casl-playground/commit/d41661910ed5471531c04684c8fea7fd1c9f6c82))
* sticky header ([e84ad8a](https://github.com/stalniy/casl-playground/commit/e84ad8acef1281797b2f12821e2b22a24accb269))
