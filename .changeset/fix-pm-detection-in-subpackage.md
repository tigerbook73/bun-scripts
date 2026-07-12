---
"@tigerbook/run-scripts": patch
---

Fix package manager detection (`detectPm`) to walk up ancestor directories for lock files, so it correctly detects pnpm/bun/yarn/npm when run from a workspace subpackage instead of only checking the current directory. A lock file only counts when its directory also contains `package.json`, so a stray lock file in an unrelated ancestor can't cause a false match.
