- Commit directly to main branch for now.
- Don't leave co-developed notes in commit message.
- tau's semantics are implementation-neutral: settle them in docs/spec
  before a runtime changes.
- Code follows Google's TypeScript style guide
  (https://google.github.io/styleguide/tsguide.html), checked by
  `pnpm lint` (eslint.config.js: gts with the guide's rules) and the
  build's isolatedDeclarations; `pnpm fix` formats and fixes what it can.
