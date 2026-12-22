import { describe, expect, it } from 'vitest';
import { agentsSearchSchema } from './agents-search';

describe('agentsSearchSchema', () => {
  it('keeps a session id and the archived flag', () => {
    expect(agentsSearchSchema.parse({ session: '01HXYZ', archived: 1 })).toEqual({ session: '01HXYZ', archived: 1 });
  });

  it('keeps the reply flag a child card sets', () => {
    expect(agentsSearchSchema.parse({ session: 'c1', reply: 1 })).toEqual({ session: 'c1', reply: 1 });
    expect(agentsSearchSchema.parse({ session: 'c1', reply: 'x' })).toEqual({ session: 'c1' });
  });

  it('drops values that are not ids instead of failing', () => {
    expect(agentsSearchSchema.parse({ session: '../etc', archived: 'yes' })).toEqual({});
    expect(agentsSearchSchema.parse({})).toEqual({});
  });
});
