import * as Vitest from '@effect/vitest';
import type { DomainId } from '../../registry/domains.ts';
import { type Config, DOMAIN_CONFIG } from '../index.js';

Vitest.describe('types', () => {
  Vitest.it('gives every domain exactly one config slice', () => {
    Vitest.expectTypeOf<keyof typeof DOMAIN_CONFIG>().toEqualTypeOf<DomainId>();
  });

  Vitest.it('keys the config by domain plus $schema, all optional', () => {
    Vitest.expectTypeOf<keyof Config>().toEqualTypeOf<DomainId | '$schema'>();
    Vitest.expectTypeOf<{}>().toExtend<Config>();
  });
});
