import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface DtcgToken {
  $type: string;
  $value: string;
}

type TokenGroup = Record<string, Record<string, DtcgToken>>;

const tokensPath = resolve(__dirname, '../../src/apps/web/design/penpot-tokens.json');
const cssPath = resolve(__dirname, '../../src/apps/web/app/globals.css');

describe('Penpot W3C design tokens parity', () => {
  it('defines valid DTCG tokens and matches :root CSS variables in globals.css', () => {
    const tokens = JSON.parse(readFileSync(tokensPath, 'utf8')) as TokenGroup;
    const css = readFileSync(cssPath, 'utf8');
    const rootMatch = css.match(/:root\s*\{([^}]*)\}/);
    expect(rootMatch).not.toBeNull();
    const rootBlock = rootMatch![1]!;

    const groups = Object.entries(tokens);
    expect(groups.length).toBeGreaterThanOrEqual(3);

    for (const [groupName, entries] of groups) {
      for (const [tokenName, token] of Object.entries(entries)) {
        expect(token.$type, `${groupName}.${tokenName} missing $type`).toBeTruthy();
        expect(token.$value, `${groupName}.${tokenName} missing $value`).toBeTruthy();
        const cssVar = `--${groupName}-${tokenName}`;
        expect(rootBlock).toContain(`${cssVar}: ${token.$value};`);
      }
    }
  });
});
