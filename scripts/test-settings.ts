/**
 * Loaded before every node test (`node --import`): the suites run as the setup in
 * `shared/settings.test.json`, whatever `shared/settings.json` says. `vitest.config.ts` does the same
 * for `src/`. A test about this repository's own episode files reads `shared/settings.json` itself.
 */
import { registerHooks } from "node:module"

registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier === "./settings.json" ? "./settings.test.json" : specifier, context),
})
