import { applyEdits, createScanner, findNodeAtLocation, getNodeValue, modify, parseTree, type FormattingOptions, type ParseError } from 'jsonc-parser';

export class ConfigMergeError extends Error {}

export function parseConfigJson(text: string): unknown {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: true });
  if (tree && errors.length === 0) return getNodeValue(tree) as unknown;
  const lines = text.slice(0, errors[0]?.offset ?? 0).split(/\r\n|\r|\n/);
  throw new ConfigMergeError(`not valid JSON (line ${lines.length}, column ${(lines.at(-1)?.length ?? 0) + 1})`);
}

export function jsonObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function jsonFormatting(text: string): FormattingOptions {
  const indent = /^[\t ]+(?="|[}\]])/m.exec(text)?.[0];
  return { insertSpaces: !indent?.startsWith('\t'), tabSize: indent?.length ?? 2, eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

export function editConfigJson(text: string, path: string[], value: unknown): string {
  try {
    if (value === undefined) {
      // Removing a member with modify() also consumes trivia between properties, including the user's comments.
      const tree = parseTree(text);
      const property = tree && findNodeAtLocation(tree, path)?.parent;
      if (!property) return text;
      const scanner = createScanner(text, true);
      scanner.setPosition(property.offset + property.length);
      scanner.scan();
      if (text[scanner.getTokenOffset()] !== ',') {
        const siblings = property.parent?.children ?? [];
        const previous = siblings[siblings.indexOf(property) - 1];
        if (!previous) return applyEdits(text, [{ offset: property.offset, length: property.length, content: '' }]);
        scanner.setPosition(previous.offset + previous.length);
        scanner.scan();
        if (text[scanner.getTokenOffset()] !== ',') throw new ConfigMergeError('missing property separator');
      }
      return applyEdits(text, [
        { offset: property.offset, length: property.length, content: '' },
        { offset: scanner.getTokenOffset(), length: 1, content: '' },
      ]);
    }
    return applyEdits(text, modify(text, path, value, { formattingOptions: jsonFormatting(text) }));
  } catch {
    throw new ConfigMergeError(`could not safely edit ${path.join('.')}`);
  }
}
