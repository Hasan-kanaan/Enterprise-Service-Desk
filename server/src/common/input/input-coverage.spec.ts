import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

const files = sourceFiles(root).map((path) => ({
  path: relative(root, path).replace(/\\/g, '/'),
  text: readFileSync(path, 'utf8'),
}));

function decoratedProperties(text: string) {
  const lines = text.split(/\r?\n/);
  const found: { name: string; decorators: string; type: string }[] = [];
  lines.forEach((line, index) => {
    const match =
      /^\s+((?:@\w+\([^)]*\)\s*)*)(?:readonly\s+)?(\w+)[?!]?:\s*([^;=]+);/.exec(
        line,
      );
    if (!match) return;
    let start = index - 1;
    while (start >= 0 && lines[start].trim() && !/[;{]\s*$/.test(lines[start]))
      start -= 1;
    const decorators = [...lines.slice(start + 1, index), match[1]].join(' ');
    if (decorators.includes('@'))
      found.push({ name: match[2], decorators, type: match[3] });
  });
  return found;
}

describe('shared input rules cover every entry point', () => {
  it('parses every route id with ParseIdPipe', () => {
    const offenders = files
      .filter(({ text }) => /\bParseIntPipe\b|\bParseFloatPipe\b/.test(text))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it('validates every numeric id field in a DTO with IsId or IsIdArray', () => {
    const offenders = files.flatMap(({ path, text }) =>
      decoratedProperties(text)
        .filter(
          ({ name, type }) =>
            /^(id|\w+Id|\w+Ids)$/.test(name) && /\bnumber\b/.test(type),
        )
        .filter(({ decorators }) => !/@IsId(Array)?\(/.test(decorators))
        .map(({ name }) => `${path}:${name}`),
    );
    expect(offenders).toEqual([]);
  });

  it('validates every comma-separated id list in a DTO with IsIdList', () => {
    const offenders = files.flatMap(({ path, text }) =>
      decoratedProperties(text)
        .filter(
          ({ name, type }) => /Ids$/.test(name) && /\bstring\b/.test(type),
        )
        .filter(({ decorators }) => !/@IsIdList\(/.test(decorators))
        .map(({ name }) => `${path}:${name}`),
    );
    expect(offenders).toEqual([]);
  });

  it('lowercases and trims every email field', () => {
    const offenders = files.flatMap(({ path, text }) =>
      decoratedProperties(text)
        .filter(({ decorators }) => decorators.includes('@IsEmail('))
        .filter(({ decorators }) => !decorators.includes('@NormalizedEmail('))
        .map(({ name }) => `${path}:${name}`),
    );
    expect(offenders).toEqual([]);
  });
});
