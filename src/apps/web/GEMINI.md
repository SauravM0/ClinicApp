# Web UI & Penpot Design System Rules (`src/apps/web/`)

- **Mandatory skill:** On EVERY UI improvement, layout change, or visual polish in `src/apps/web/`, activate and follow `.agents/skills/penpot-ui-sync/SKILL.md`.
- **Single token source:** Never introduce hardcoded theme colors, radii, or layout sizes in components or `app/globals.css` without defining them in `src/apps/web/design/penpot-tokens.json` and `:root` in `src/apps/web/app/globals.css`.
- **Penpot MCP first (when connected):** If Penpot MCP tools are active, prototype and update the layout/tokens in Penpot first, then sync into `penpot-tokens.json` -> `globals.css` -> portal components.
- **Portal isolation:** Keep `portals/{doctor,lab,reception,medical,admin}/` strictly isolated with zero cross-portal imports, and verify `tests/unit/penpot-tokens.test.ts`, `lint`, `build:web`, and mobile width (`<= 390px`) after every UI change.
