// Every error code this package's sources may answer an agent has a notice
// in a contract — its own, or one of the packages it builds on (the design system, the loader).
// Read as text, nothing run: see the loader's AgentErrorNotices.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codesWithoutNotice, loaderConstants } from '../../../symfony-loader/tests/js/AgentErrorNotices.ts';

const PACKAGES = new URL('../../../', import.meta.url);
const OWN = new URL('../../assets/', import.meta.url);
const BUILT_ON = ['symfony-design-system', 'symfony-loader'].map((name) => new URL(`${name}/assets/`, PACKAGES));

test('every code the stage answers has a notice', async () => {
  const missing = await codesWithoutNotice([OWN], [OWN, ...BUILT_ON], await loaderConstants(new URL('symfony-loader/', PACKAGES)));

  assert.deepEqual(missing, {}, `Codes with no notice in a contract: ${JSON.stringify(missing, null, 2)}`);
});
