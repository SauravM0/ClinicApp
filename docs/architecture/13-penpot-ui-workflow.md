# 13 — Penpot UI Design & Token Sync Workflow

## 1. Purpose
Keep every future UI improvement across the 5 role portals (`doctor`, `lab`, `reception`, `medical`, `admin`) driven by **Penpot** (`github.com/penpot/penpot`, MPL-2.0) and locked to a single W3C Design Token contract.

## 2. Files Added
- **W3C DTCG Token Source:** `src/apps/web/design/penpot-tokens.json` (natively importable/exportable via Penpot's Tokens panel).
- **CSS Variables Layer:** `:root` custom properties in `src/apps/web/app/globals.css` mapped 1:1 to `penpot-tokens.json`.
- **Automated Token Parity Test:** `tests/unit/penpot-tokens.test.ts` (runs with `npm --prefix src run test:unit` and fails if `penpot-tokens.json` and `globals.css` drift).
- **Mandatory Agent Skill & Rule:** `.agents/skills/penpot-ui-sync/SKILL.md` and `src/apps/web/GEMINI.md` (automatically loaded whenever editing `src/apps/web/`).

## 3. Connecting Live Penpot MCP (Optional Local/Self-Hosted Bridge)
1. Start Penpot + its official MCP server (`github.com/penpot/penpot/tree/develop/mcp`, default local Streamable HTTP port `4401`) or use your Penpot instance's MCP endpoint (`https://<penpot-host>/mcp/stream`).
2. Add the Penpot entry to `.agents/mcp_config.json`:
   ```json
   "penpot": { "url": "http://127.0.0.1:4401/mcp" }
   ```
3. Open your clinic design file in Penpot, import `src/apps/web/design/penpot-tokens.json`, and connect the Penpot MCP plugin so future agent sessions edit Penpot frames and sync tokens automatically before modifying React/CSS.
