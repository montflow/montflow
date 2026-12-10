import { describe, expect, it } from 'vitest';
import { DOMAINS, DOMAIN_BY_ID, resolveDomain } from '../registry/domains.ts';

describe('registry/domains', () => {
  it('registers all 10 Montflow domains', () => {
    expect(DOMAINS).toHaveLength(10);
    const ids = DOMAINS.map((spec) => spec.id);
    expect(ids).toEqual([
      'skills',
      'prompts',
      'profiles',
      'references',
      'principles',
      'playbooks',
      'mode',
      'worktree',
      'wiki',
      'model-fallback',
    ]);

    for (const spec of DOMAINS) {
      expect(DOMAIN_BY_ID.get(spec.id)).toEqual(spec);
      expect(spec.packageName).toBe(`@montflow/${spec.id}`);
      expect(spec.description.length).toBeGreaterThan(0);
    }
  });

  it('resolveDomain accepts short ids and scoped package names', () => {
    expect(resolveDomain('skills')?.packageName).toBe('@montflow/skills');
    expect(resolveDomain('@montflow/skills')?.id).toBe('skills');
    expect(resolveDomain('model-fallback')?.packageName).toBe('@montflow/model-fallback');
    expect(resolveDomain('@montflow/model-fallback')?.id).toBe('model-fallback');
    expect(resolveDomain('  playbooks  ')?.id).toBe('playbooks');
  });

  it('resolveDomain returns undefined for unknown or empty inputs', () => {
    expect(resolveDomain('')).toBeUndefined();
    expect(resolveDomain('   ')).toBeUndefined();
    expect(resolveDomain('unknown')).toBeUndefined();
    expect(resolveDomain('@montflow/unknown')).toBeUndefined();
  });
});
