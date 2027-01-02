# Changelog

## [0.2.0](https://github.com/stalniy/casl-playground/compare/v0.1.0...v0.2.0) (2027-01-02)


### Features

* adds bridge to evaluate ability soure in a separate worker ([543320d](https://github.com/stalniy/casl-playground/commit/543320d3ab697f895f8cf1508ec3d0018d963bbf))
* adds embedded forms ([699aef8](https://github.com/stalniy/casl-playground/commit/699aef8af6aef2d8539b4d2d58f3609a35cb73ea))
* adds evaluation of field level permissions on SQL side ([#44](https://github.com/stalniy/casl-playground/issues/44)) ([441bd80](https://github.com/stalniy/casl-playground/commit/441bd8066f07d8224c339bd2682f11728cc0c37a))
* adds generation of AppAbility and exposure of schema.ts in ability editor ([#18](https://github.com/stalniy/casl-playground/issues/18)) ([5c30ea0](https://github.com/stalniy/casl-playground/commit/5c30ea0a92c90eaafa3542f403989d19b8573165))
* adds import path suggestions in ability editor ([3cda6d3](https://github.com/stalniy/casl-playground/commit/3cda6d3fd9c381ed35bf69ee185ecbddeb09b666))
* adds possibility to import real casl libs in ability editor ([9a249ca](https://github.com/stalniy/casl-playground/commit/9a249ca719f97bda9c037ffcd2582cc55bb6094e))
* adds possiblity to edit ability source if it cannot be evaluated ([#58](https://github.com/stalniy/casl-playground/issues/58)) ([06660c9](https://github.com/stalniy/casl-playground/commit/06660c91b379e0783f43ea518d3cdba91c808307))
* adds preloading screen ([332f9b6](https://github.com/stalniy/casl-playground/commit/332f9b67cc83633125913fc7b740b236b26fbc9d))
* adds support for types in ability editor ([c234636](https://github.com/stalniy/casl-playground/commit/c234636b54aaa94501b0aa8f49bff45e37dccb1b))
* allow editing non-enclosing embedded foreign keys ([#108](https://github.com/stalniy/casl-playground/issues/108)) ([122381c](https://github.com/stalniy/casl-playground/commit/122381ca735e61877a726362c4ed9a747eee2653))
* allow to reset session via UI on API error ([4b64b2e](https://github.com/stalniy/casl-playground/commit/4b64b2e8a0410da99dd619dc237e27ff2ded7887))
* definees semantic for embedded records permissions ([#51](https://github.com/stalniy/casl-playground/issues/51)) ([dc9cafc](https://github.com/stalniy/casl-playground/commit/dc9cafcc851e4a4cb4649756c89945f1219d8764))
* filters out non-readable fields from API response ([#46](https://github.com/stalniy/casl-playground/issues/46)) ([98f3b72](https://github.com/stalniy/casl-playground/commit/98f3b72539ce04cc41207172dac9279f4a8472c1))
* generates realistic seeds with faker ([#25](https://github.com/stalniy/casl-playground/issues/25)) ([489b946](https://github.com/stalniy/casl-playground/commit/489b946c1fe936500241d30f40a3542fc2b787ab))
* restrict which fields are shown in table and entity form based on permissions ([#45](https://github.com/stalniy/casl-playground/issues/45)) ([b92b896](https://github.com/stalniy/casl-playground/commit/b92b8960937df0d4d7e597d1fa97efe9d4f55703))
* restricts which fields can be updated ([#48](https://github.com/stalniy/casl-playground/issues/48)) ([1efeb30](https://github.com/stalniy/casl-playground/commit/1efeb304a51281096dbaf07ce5d6cf9a132fadd1))
* select foreign key constraints for embeddings ([108673e](https://github.com/stalniy/casl-playground/commit/108673ef966777f225db6e64009a1d51f7160c16)), closes [#43](https://github.com/stalniy/casl-playground/issues/43)
* separates UI related permission check done on API so they dont confuse user in trace ([337e068](https://github.com/stalniy/casl-playground/commit/337e0681de7488a2859a730f7d3b75213c7d3a31))
* stop restoring pg db from snapshot on every request ([9409567](https://github.com/stalniy/casl-playground/commit/94095671ad4887562ebc961b6a101886519b2620))
* support custom primary key types and defaults ([#105](https://github.com/stalniy/casl-playground/issues/105)) ([1fe3249](https://github.com/stalniy/casl-playground/commit/1fe32494fd1a4d6f317c025a88cce3e2e75c0bf2)), closes [#101](https://github.com/stalniy/casl-playground/issues/101)
* support cyclic foreign keys in schema seeds ([#106](https://github.com/stalniy/casl-playground/issues/106)) ([ce6cc08](https://github.com/stalniy/casl-playground/commit/ce6cc08ab3dc9b6b93ca26310857db039f7094bc))


### Bug Fixes

* avoid extra playground renders on context changes ([#80](https://github.com/stalniy/casl-playground/issues/80)) ([6790a5e](https://github.com/stalniy/casl-playground/commit/6790a5e982d301a4b4b8e8f223fb04c891e26a0c))
* clarify authorization predicates in the request inspector ([#83](https://github.com/stalniy/casl-playground/issues/83)) ([042ccb6](https://github.com/stalniy/casl-playground/commit/042ccb6b9da4eb2e4602014ed85e34094d9f09d8))
* creates pg dump snapshot in transaction ([8134cbb](https://github.com/stalniy/casl-playground/commit/8134cbb5288a99cc90ede5857811c56d6e76f9c5))
* distinguish entity routes from control endpoints ([6fddbd8](https://github.com/stalniy/casl-playground/commit/6fddbd82f77f63c762ca1063a8e948179c6963a8))
* encapsulates css styles in shadow root ([98974e2](https://github.com/stalniy/casl-playground/commit/98974e203dfa7976aea5926210fd81aaeb8aacd7))
* ensure records are uniquely indexed when their prymary key or embedded records foreign key are absent ([#49](https://github.com/stalniy/casl-playground/issues/49)) ([34fdbcb](https://github.com/stalniy/casl-playground/commit/34fdbcb7bc68d1cf3091f059e7aebb3872361306))
* format JSON object pairs in inspector SQL ([#84](https://github.com/stalniy/casl-playground/issues/84)) ([56ac5c3](https://github.com/stalniy/casl-playground/commit/56ac5c33403a06976d718457051f9a991e4e8d8c))
* generates types in monaco-editor based on embedding field ([#52](https://github.com/stalniy/casl-playground/issues/52)) ([1bd35c9](https://github.com/stalniy/casl-playground/commit/1bd35c93a6121c54addea19188298b8aaeef208f))
* guide schema changes through seed review ([#81](https://github.com/stalniy/casl-playground/issues/81)) ([d6f80cf](https://github.com/stalniy/casl-playground/commit/d6f80cf2b0f72990897b50ddd9d0abee245edc51))
* improves layout and request inspector seleted request ([#86](https://github.com/stalniy/casl-playground/issues/86)) ([457b6e8](https://github.com/stalniy/casl-playground/commit/457b6e8ef85d1bfbcdeffa87218d786cd2979879))
* make the request inspector span the full width ([#78](https://github.com/stalniy/casl-playground/issues/78)) ([b9f1cb9](https://github.com/stalniy/casl-playground/commit/b9f1cb9b2667974d3097786bb6d303e49486bb75))
* notify users when a service worker update is waiting ([#47](https://github.com/stalniy/casl-playground/issues/47)) ([22553a5](https://github.com/stalniy/casl-playground/commit/22553a53f719c4d1d357425a22370f5acfe749f7))
* properly highlight code in hover hints ([4c43191](https://github.com/stalniy/casl-playground/commit/4c4319154ffdb0d28c3c2118a2d96a7351867e31))
* reject DROP in submitted schema SQL ([#82](https://github.com/stalniy/casl-playground/issues/82)) ([1a71e1d](https://github.com/stalniy/casl-playground/commit/1a71e1d61d8ea549ac625103e66f8caa9c90e736)), closes [#72](https://github.com/stalniy/casl-playground/issues/72)
* scope membership tables and rules by tenant ([#22](https://github.com/stalniy/casl-playground/issues/22)) ([8c002ca](https://github.com/stalniy/casl-playground/commit/8c002cae4a296665f4c4161abcc0caf7c6efffce))
* smooth edit modal loading ([#79](https://github.com/stalniy/casl-playground/issues/79)) ([cf8e460](https://github.com/stalniy/casl-playground/commit/cf8e4601ebbf316b0f4486020cb5b91a5a6af5ca))


### Performance Improvements

* improves loading time of application under test by defering init for monaco editor ([fa7f72e](https://github.com/stalniy/casl-playground/commit/fa7f72e0644d83a88bd7299b5b74e0843062c208))
* preload pglite and replaces ts transpile with sucrase ([1b48684](https://github.com/stalniy/casl-playground/commit/1b48684eeb39ea049db9d03bdcbbd9a1d9212e26))
* warmup pglite on health request ([1031e8e](https://github.com/stalniy/casl-playground/commit/1031e8e3e5b53e6d48f3a4ecd665b3d2df564245))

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
