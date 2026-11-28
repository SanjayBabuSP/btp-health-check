export interface PropertyEntry {
  key: string;
  value: string;
  line: number;
}

export interface ParsedProperties {
  entries: Map<string, PropertyEntry>;
  duplicates: Array<{ key: string; lines: number[] }>;
}

/** Parses Java-style `.properties` content, including continuations and escapes. */
export function parseProperties(text: string): ParsedProperties {
  const entries = new Map<string, PropertyEntry>();
  const lineByKey = new Map<string, number[]>();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let pending = '';
  let startLine = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? '';
    const line = pending ? pending + raw.trimStart() : raw;
    const continues = /(?:^|[^\\])\\$/.test(line);
    const withoutContinuation = continues ? line.slice(0, -1) : line;

    if (continues) {
      if (!pending) {
        startLine = index + 1;
      }

      pending = `${withoutContinuation}`;
      continue;
    }

    if (!pending) {
      startLine = index + 1;
    }

    pending = '';
    const trimmed = withoutContinuation.trim();

    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      continue;
    }

    const separator = findSeparator(trimmed);
    const keyText = separator.index >= 0 ? trimmed.slice(0, separator.index) : trimmed;
    const valueText = separator.index >= 0 ? trimmed.slice(separator.index + 1).trimStart() : '';
    const key = unescapeProperty(keyText.trim());

    if (!key) {
      continue;
    }

    entries.set(key, {
      key,
      value: unescapeProperty(valueText),
      line: startLine,
    });
    lineByKey.set(key, [...(lineByKey.get(key) ?? []), startLine]);
  }

  const duplicates = [...lineByKey.entries()]
    .filter(([, lineNumbers]) => lineNumbers.length > 1)
    .map(([key, lineNumbers]) => ({ key, lines: lineNumbers }));

  return { entries, duplicates };
}

export interface ParsedCsv {
  languages: string[];
  entries: Map<string, Map<string, PropertyEntry>>;
}

/** Parses a CAP/UI5 CSV text bundle with a key column and one column per language. */
export function parseCsv(text: string): ParsedCsv {
  const rows = parseCsvRows(text.replace(/\r\n?/g, '\n'));
  const header = rows[0]?.cells.map((cell) => cell.trim()) ?? [];
  const languages = header.slice(1).filter(Boolean);
  const entries = new Map<string, Map<string, PropertyEntry>>();

  for (const language of languages) {
    entries.set(language, new Map());
  }

  for (const row of rows.slice(1)) {
    const key = row.cells[0]?.trim();

    if (!key) {
      continue;
    }

    languages.forEach((language, index) => {
      const value = row.cells[index + 1] ?? '';

      if (value !== '' && !entries.get(language)?.has(key)) {
        entries.get(language)?.set(key, { key, value, line: row.line });
      }
    });
  }

  return { languages, entries };
}

interface CsvRow {
  cells: string[];
  line: number;
}

function parseCsvRows(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        if (char === '\n') {
          line += 1;
        }

        cell += char;
      }

      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') {
      cells.push(cell);
      rows.push({ cells, line: rowLine });
      cells = [];
      cell = '';
      line += 1;
      rowLine = line;
    } else {
      cell += char;
    }
  }

  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    rows.push({ cells, line: rowLine });
  }

  return rows.filter((row) => row.cells.some((entry) => entry.trim() !== ''));
}

function findSeparator(line: string): { index: number } {
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (char === '\\') {
      index += 1;
      continue;
    }

    if (char === '=' || char === ':') {
      return { index };
    }

    if (char === ' ' || char === '\t') {
      return { index };
    }
  }

  return { index: -1 };
}

function unescapeProperty(value: string): string {
  return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_match, escape: string) => {
    if (escape.startsWith('u') && escape.length === 5) {
      return String.fromCharCode(Number.parseInt(escape.slice(1), 16));
    }

    switch (escape) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'f':
        return '\f';
      default:
        return escape;
    }
  });
}
