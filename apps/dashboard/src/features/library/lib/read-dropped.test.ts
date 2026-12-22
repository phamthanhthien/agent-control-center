import { describe, expect, it } from 'vitest';
import { DROP_MAX_FILES, DropTooBigError, readPicked } from './read-dropped';

const file = (name: string, relative = '', size = 1): File => {
  const made = new File([new Uint8Array(size)], name);
  if (relative) Object.defineProperty(made, 'webkitRelativePath', { value: relative });
  return made;
};
const list = (files: File[]): FileList => Object.assign([...files], { item: (index: number) => files[index] ?? null }) as unknown as FileList;

describe('readPicked', () => {
  it('keeps the folder path of each file and skips node_modules and .git', () => {
    const picked = readPicked(list([file('SKILL.md', 'pdf/SKILL.md'), file('x.js', 'pdf/node_modules/x/x.js'), file('HEAD', 'pdf/.git/HEAD'), file('a.md')]));
    expect(picked.map((item) => item.path)).toEqual(['pdf/SKILL.md', 'a.md']);
  });

  it('stops on too many files', () => {
    const many = Array.from({ length: DROP_MAX_FILES + 1 }, (_, index) => file(`f${index}.md`));
    expect(() => readPicked(list(many))).toThrow(DropTooBigError);
  });

  it('returns nothing for no selection', () => {
    expect(readPicked(null)).toEqual([]);
  });
});
