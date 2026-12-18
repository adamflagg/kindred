# frontend/src/kit/

The app-wide design kit: every module (Summer, Family Camp, Analytics, admin, Camperships) builds its UI from these parts. The rules, and the export that implements each, are in `docs/reference/design-language.md`.

- **A new pattern goes into `kit/` first, with tests**, and gets a rule in the design-language doc naming the export. Only then does a page use it.
- **Variants, not copies.** A module that needs something different gets a prop (a look or an option) or a sibling component (different behaviour) here. Never a module kit, never a near-copy on a page.
- **The kit imports no module.** `kitBoundary.guard.test.ts` fails on an import from a module folder (`components/`, `pages/`, `layouts/`, `config/`, `hooks/`, `contexts/`, `services/`, `providers/`, `tours/`, `help/`), a dynamic `import()` included. Aid-only pieces built from the kit live in `components/camperships/common/`.
- **Tokens come from `tokens.ts`** (sizes, colours) and `kitStyles.ts` (grid colours, bands, pills, chips, table and tab classes). Aid-only class strings (status tones, household chip colours, the stage strip) live in `components/camperships/common/aidStyles.ts`, and aid-only marks and pills in `common/Pills.tsx`. No raw `text-*` size where a role exists. Do not use exports marked `@deprecated`.
- **The ratchet.** `kitRatchet.guard.test.ts` holds every app file, kit pieces included (`KIT_EXEMPT_REPLACEMENT` spares the replacement primitives, and a family plan may add one; `KIT_EXEMPT_DEBT` spares the final pieces' dark-mode debt as of plan 00, and each of its entries only falls), to its count in `kit-ratchet-baseline.json` (raw selects, Listboxes, tables, CSV downloads, light palette colours with no `dark:` partner, and `provisional` registry entries per registry file and family). A cleanup lowers the count in the same PR: `KIT_RATCHET_WRITE=1 npx vitest run src/kit/kitRatchet.guard.test.ts`. CI rejects a rising total. A new measure joins only once the kit offers its replacement.
- **Capture (C1).**
  - Every kit component has an entry in `kit/registry/`.
  - A capture adds `provisional` entries only to its own registry file; the PR that finishes a family adds it to that file's `captured`.
  - Specimens use fictional data and pass no `className`. Captured class strings stay in the piece's file; a provisional constant in `tokens.ts`/`kitStyles.ts` needs its own entry.
  - Proof: `kit/capture/<slug>.capture.test.tsx` + `expectFixture` (fixtures written with `CAPTURE_WRITE=1` on the unmigrated code, commit A only), plus `kheavy bash frontend/scripts/kit-css-proof.sh <base> <head>` printing EQUAL.
  - Gallery at `/kit-gallery.html` (dev server only); run `npx tsx scripts/kit-fingerprint.ts` before a C2 pass.
- **Visual changes hold for the owner.** Anything with visual impact waits for the owner's eyes before merge.
