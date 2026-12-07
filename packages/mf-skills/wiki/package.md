Import skill primitives into an OpenCode extension in 1 minute.

`@montflow/skills` is the Effect-first home for [skill](./skills.md) descriptors, the `mf skills` command (also `/mf-skills` in the OpenCode host), the /mf-skills interactive menu, and the `doctor` that installs the authoring skills.

## Use it

```typescript
import { Skill } from '@montflow/skills';
import { Effect } from 'effect';

const program = Effect.gen(function* () {
  const skill = yield* Skill.decodeUnknown({
    id: 'adversarial-review',
    name: 'adversarial-review',
    description: 'Hostile, bug-hunting code review.',
    skillId: 'a1b2c3d4e5f6a7b8',
    author: 'montflow',
    version: '1.0.0',
    license: 'MIT',
    groups: ['testing'],
    dependencies: [],
    body: 'Assume the code is broken. Prove otherwise.',
  });
  return Skill.encode(skill);
});
```

1. `Skill` — the Class: `id` (directory slug), `skillId` (16-hex frontmatter id),
   `name`, `description`, `author`, `version`, `license`, `groups`,
   `dependencies`, `diverged` (true when the frontmatter carries
   `metadata.diverged: true`), `body`.
2. `decodeUnknown` / `encode` — class codecs; `decodeSkillFile` /
   `encodeSkillFile` handle the whole `SKILL.md` file.
3. `isValidName(name)` — slug check. `slugify(raw)` — display name → slug.
4. `verifySkillFile(dirName, markdown)` — ownership-aware shape check
   (`mf skills verify`): `mf-*` skills must satisfy the full standard
   (`verifyStandardSkillFile`); a skill carrying `metadata.diverged: true` is
   exempt and reports `✓ diverged`; generic and vendored skills only have to
   exist. `hasMetadataFlag(markdown, flag)` reads one nested `metadata` flag
   (block and flow mappings, quoted scalars all count).
5. `mf skills` (terminal) / `/mf-skills` (OpenCode) — `doctor`, `list`, `show`,
   `verify`, `create`, `modify`, `delete` over `.agents/skills/`.
6. /mf-skills — the interactive menu: browse, list, manual or agentic
   create, show, modify, delete, re-verify.
   Agentic sessions dispatch through the adapter's `SessionDispatchPort`;
   `doctor` installs the
   `mf-skills-create` / `mf-skills-modify` authoring skills.

Storage paths and file shape are documented separately — see [storage](./storage.md) and [format](./format.md).

## Status

The npm package ships JavaScript, TypeScript declarations, and the skill payload. Install it with `mf packages install skills`.

## See also

- [Skills](./skills.md)
- [Storage](./storage.md)
- [Format](./format.md)
