# Stale SQLite catalog history aliases (state store)

Status: known-stale, documented on purpose. This is not a test to silence. Do not "fix" it by
copying the fingerprints that `test/scripts/sqlite-schema-catalog-equivalence.test.ts` expects into
the history file; that makes the test agree with the data instead of the data agree with the schema.

## What is stale

`scripts/lib/sqlite-schema-catalog-history.json`, store `state`, holds 25 historical catalog hashes
whose recorded fingerprint is not produced by any catalog in the current input set
(`scripts/lib/sqlite-schema-inputs.mts`). `pnpm db:postgres:gen` cannot alias them, so they are
absent from the generated catalog map
(`src/state/postgres-schema.generated/sqlite-state-catalogs.ts`).

## Why

The state schema source gained `aurohub_promotion_claims` at a position that is not its sorted place
(after `channel_pairing_requests` instead of after `audit_identity_keys`), and the generated
artifacts were not refreshed at that time. Every state catalog hash is the SHA-256 of the schema SQL,
and every predecessor variant (`getAurotroneStatePredecessorSchema`) is derived from the current
schema, so that single edit changed the hash of every state catalog at once. When the catalogs were
finally regenerated, the 25 hashes below had no fingerprint left to point at.

## Effect

A state database whose stored catalog hash is one of these cannot be resolved by
`readSqliteStateCatalog(hash)`. Code paths that require the catalog then fail with
`expected canonical shared-state catalog to be defined` (for example
`hasCanonicalAuditEventsSchema` in `src/state/aurotrone-state-db-audit-migration.ts`).

Verified: current, v41 and v40 shaped state databases still resolve through the current catalog
entry, so this does not block a fresh boot or a normal upgrade from v40/v41.

## Hashes

| historical catalog hash | recorded fingerprint (no current equivalent) |
| --- | --- |
| `0c3068a4622b9151d2321f80af94861f162d8288b6391c38d89822e20f856639` | `0d8a0829977f7e6ec02a3fa9febb23562a521779369ad959613d26c4a96d72fe` |
| `126f5f0137d7c19fb0907ad7f763a83d4b675d38190526623081dff1dad6ab99` | `8a47e464e648029da13f34055cf04b4337e35a37bfc83f8ff130959ecfeb29cc` |
| `1afe9a93ab5ff5ecdd8a5ef89f60ed9cf1246b4ffb6dd3b31bd782ca5e44ab9d` | `716519c2f5c5484e7061362cd55dc40f25c44fc55598446763c74152b11e4fc6` |
| `1e2662ff71a59cc056f70d661bddb4c6c0e86b36c4151490343ffd787b15891a` | `16da1fa5ae0e4e4c25f75803a1b39c8971b93c0a0a311edf4fbdefd50f33d0a2` |
| `20652e186439d870636fc9def6e16d67f0bc25efbc56bcbd190ab3711c594f0b` | `5e03dab2bf0ab007cdf397cb1e498ff89deb3dbb1bb0429acbe9a45b6e22e509` |
| `269874b20b213faf7f8c8ecb6cc4c759853ffd1d63b5f6a395180667ffb2a9b3` | `8060a02d609b6c8fe37e25568727275eaa76fb8908a93581083675afbdf3bd80` |
| `3075984cf7583cf173b40648a7b27d0cf683b2c9d38d218e6584da4efd0ef951` | `b866dbf70f630e748a46d2ad5a2c48c5d95bd4070784a9f7fcec3dc349d28af1` |
| `381aa534d8d5eb4bec164b7e73e83221d4d78bd8058c425a554dcb91c0e34c58` | `0c8dde495615c5c2a57ec8598ca9ece53f0ea5e72e963b92f1716a5e961106da` |
| `40222aeec53b8897045719a8d38a4b0658ffd1d21d4fd0fef11458c48ed5625b` | `0d8a0829977f7e6ec02a3fa9febb23562a521779369ad959613d26c4a96d72fe` |
| `41b7ccaf89f2ce0b2e8898c714693b62ccdeba93e7eea48612a2783d77a97f28` | `c070d1efc0b3e1f67ac4d5d5cc01bb5d57a7ddbf6f72b67da1888dd8a1cb4144` |
| `42740e063461d52643265d479219da2387ab3fa5e5cc81b4d6246f9aa0d635db` | `e4269effe4857bb036cf9700fc55f5a91f4738dd85961aa800922844534bc790` |
| `4e56c5e41efc168b041616342ae4f82d5a8ed156094aa21c0e3af94f42818f84` | `a3fdf467e241f535cad80e80fa4e0ae141d97d161c5b576a20eff616ab07d99c` |
| `537b715e8837d0ad7ba5c85a331e69c24f2d4e3594d5b2ce84dffd909f000242` | `c3bada33b27e7685a7fc5d7eb3d699dfc2efcabf56e167f7835e9f2cb5206282` |
| `5b971c4a36389f5654e0ef2b717fa98d2021f93c0d83871c3a8473a98ac80eb4` | `2cc7cdddc696451dabcb794cabd63052ba02e02accc1f872e71cf27db7644c47` |
| `5bde97da769150d9e0cc19830a835a11599f82cf51c544e629e9d7f5f205b3d5` | `70b4fd11db71810de8ee5166356977770b88edce037b477b3795972a1af93209` |
| `5ed7c4627eed8b68ddfcf5b4ffbd98c2085cc17c1ab55a1d69f07aee108f202d` | `b866dbf70f630e748a46d2ad5a2c48c5d95bd4070784a9f7fcec3dc349d28af1` |
| `6264725828330326643dd5229ef663b504c464533b83d89609c62fd1a039317b` | `27d07642858d5eb68405742c23571c90dba1382bb5af5d56cc4d89cd0b60c6eb` |
| `67f44246fa105b4fd3b35c746c90a45cfeb25a2c42267b3167f653249c79d698` | `86e7c9a00dde7ed65f4b8b27b24d603593e584a9165bf2035f0c9f162b0a9b75` |
| `6d3d5985c28174dffe934265721644dda70fb01ad73d03514d35e2ee70a97adc` | `a06d8d965a4799d247b9237439e304fb41eb841ca4ab48c5f347e242e979daa4` |
| `70d4911da3a20eea5722d511ecba901aa2b2038fe796e1a08a70526746823ac2` | `741a29dcfc9d07fd321a5ab1e68335a2b669f0b621784956820b16196865682a` |
| `72b159c32d775aad20b4d6e68d3f587c7d870d3b246e511ac241a0c6924e3047` | `e4269effe4857bb036cf9700fc55f5a91f4738dd85961aa800922844534bc790` |
| `7d11d7d4697bc1801299780d997ea946e5a9f2ac83c42266505ceceed9b16736` | `4f9399cc149bf2db295e215b148a6d7d8f5f8353ef087521c01bfdaee21687b1` |
| `7ed795835c94f05c1ef977fc923efe5546e8ffdba490daf0830f187f1dfb1d80` | `be6695458a7627c186add059bcf2639b5e9e9ddcd8dc53746b440f1ba77a5780` |
| `90569dbff4f9ac27a68a4c13ddd2baaeb92962f32e1a58a6790eb5baeeb453fc` | `0fc6212e574b5022f924a9ed41c6ffadb979ca10c37deb9fc7f3ecd8af9c03f8` |
| `9096cf259c2e77d4fe259f16d621ec058ce4c0eba8c825922241e394a2529226` | `c996a448c92c01e56601f0db4fcc6f0ec49aafec796042ef541df07f76b0ab3f` |

## How to fix it properly

Restore the schema variant (or an equivalent input) that produced each recorded fingerprint so the
generator can alias the hash again, then run `pnpm db:postgres:gen`. The equivalence test
`test/scripts/sqlite-schema-catalog-equivalence.test.ts` names each of these hashes together with the
fingerprint it expects, which is where the missing variants should come from.

`pnpm db:postgres:gen` warns instead of failing when a historical hash has no equivalent catalog.
That is deliberate: without it the generator aborts before writing anything, which is how the state
catalog went stale in the first place.
