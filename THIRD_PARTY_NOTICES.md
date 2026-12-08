# Third-party notices

ACC itself is MIT licensed (see `LICENSE`). It includes or uses the following third-party material.

## Archify (Apache-2.0)

`registry/tools/vendor/archify/` is a vendored copy of Archify v3.3.4, licensed under the Apache License 2.0.
Its `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` and `LICENSE-MIT` (for code from before the license change)
are kept in that folder. Changes made by ACC are listed in `registry/tools/vendor/archify/ACC-MODIFICATIONS.md`.

## Embedding model (downloaded at runtime)

The memory index downloads `Xenova/multilingual-e5-small` from Hugging Face into `~/.acc/models/` the first
time it needs embeddings. The model is not committed to this repository or shipped in the npm package.
It is published under the MIT license by its authors; check the model card for the current terms.

## npm dependencies

Dependencies keep their own licenses. See `pnpm-lock.yaml` for the exact versions.
