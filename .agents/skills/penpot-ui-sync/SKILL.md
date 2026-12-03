---
name: penpot-ui-sync
description: >-
  Use whenever designing, improving, styling, or refactoring any UI page, portal
  layout, color, typography, or component in src/apps/web/. Enforces Penpot
  W3C Design Token parity and Penpot MCP design-first workflow.
---

# Penpot UI Improvement Workflow

Always keep UI work synchronized with Penpot (`github.com/penpot/penpot`, MPL-2.0) and our W3C design token contract.

## Steps

1. **Check for a live Penpot MCP server first:**
   - If Penpot MCP tools are mounted in the session, inspect/update the target portal frame, component layout, spacing, and tokens in Penpot before writing JSX/CSS.
   - Export updated tokens from Penpot into [penpot-tokens.json](../../../src/apps/web/design/penpot-tokens.json).
2. **Update tokens before CSS:**
   - Every visual change (colors, radii, layout dimensions, typography) must be defined in `src/apps/web/design/penpot-tokens.json` using W3C DTCG format (`$type` / `$value`).
   - Map every token 1:1 into `:root` custom properties inside `src/apps/web/app/globals.css` (`--<group>-<token>: <value>;`).
   - Reuse existing semantic classes (`app-shell`, `card`, `card-title`, `pill`, `stats`, `forms-grid`, `field-row`, `table-wrap`, `secondary`, `btn-link`, `notice`, `error`) instead of duplicating inline styles or adding new CSS frameworks.
3. **Preserve portal isolation & accessibility:**
   - Keep UI edits strictly inside the owning `src/apps/web/portals/<role>/` and `src/apps/web/app/<role>/` directories (never cross-import across portals).
   - Maintain keyboard focus rings (`:focus-visible`), `role="alert"` / `role="status"` banners, and 390px mobile zero-horizontal-overflow (`scrollWidth <= innerWidth`).
4. **Verify parity & build:**
   - Run `npm --prefix src run test:unit` (executes `tests/unit/penpot-tokens.test.ts` to prove 100% token parity with `globals.css`).
   - Run `npm --prefix src run lint` and `npm --prefix src run build:web`.
