# docs

The ctxmoor documentation site: [Astro](https://astro.build) +
[Starlight](https://starlight.astro.build). It is a workspace app, so
dependencies are installed by `bun install` at the repository root.

## Commands

Run from the repository root:

```bash
bun run --cwd apps/docs dev       # dev server at http://localhost:4321
bun run --cwd apps/docs build     # static output in apps/docs/dist/
bun run --cwd apps/docs preview   # serve the built output
```

The docs app is not part of `bun run verify`. Build it separately when you change
pages, config or frontmatter.

## Layout

```
astro.config.mjs                  site title and sidebar
src/content.config.ts             Starlight content collection
src/content/docs/
  index.mdx                       landing page
  guides/                         task-oriented pages
  reference/                      contract pages (tools, security)
public/                           static assets
```

Every `.md` / `.mdx` file under `src/content/docs/` becomes a route based on its
path. `guides/installation.md` is served at `/guides/installation/`.

## Adding a page

1. Create the file with `title` and `description` frontmatter.
2. Add it to the `sidebar` in `astro.config.mjs` — pages are not listed
   automatically unless you use `autogenerate`.
3. Link with a trailing slash (`/guides/daemon/`).
4. Run `bun run --cwd apps/docs build` to check frontmatter, links and components.

Starlight's built-in components (`Card`, `CardGrid`, `Tabs`, `Steps`, asides) are
available in `.mdx` files. Icon names must come from Starlight's built-in set.

## Writing conventions

- Contributor-facing pages are written in English. The Chinese-language product
  specification lives in `design/ow-context-platform/` and is not duplicated here.
- Describe what the code does, not what a design document once proposed. Read the
  implementation in `apps/daemon` and `packages/core` before writing a contract
  page, and name the file that owns the behaviour.
- State limitations plainly. No marketing copy, no invented benchmark numbers.
- When a page and the code disagree, the code wins and the page is a bug.
