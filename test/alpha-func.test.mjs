import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alphaCutoff, alphaState, readAttr } from '../i3r2/scene.mjs';

const attr = (hex) => readAttr(Buffer.from(hex, 'hex'), { cls: 'i3AlphaFuncAttr', id: 1, off: 0 });

test('i3AlphaFuncAttr: the reference byte first, then the D3DCMP', () => {
  assert.deepEqual(attr('9600000005'), { cls: 'i3AlphaFuncAttr', id: 1, ref: 150, func: 5 }); // XinyiPlaza_Leaf_01_rs
  assert.equal(attr('6400010005').ref, 100); // bytes 1..3 are not part of it
});

test('alphaCutoff: ref / 255, above 0 for ref 0', () => {
  assert.equal(alphaCutoff({ i3AlphaFuncAttr: attr('9600000005') }), 150 / 255);
  const zero = alphaCutoff({ i3AlphaFuncAttr: attr('0000000005') });
  assert.ok(zero > 0 && zero < 1 / 255);
  assert.equal(alphaCutoff({}), zero); // the engine's default: GREATER, 0
});

test('alphaState: opaque, cutout, blended cutout or blended', () => {
  const on = { value: true }, off = { value: false }, i3AlphaFuncAttr = attr('9600000005'), alphaCutoff = 150 / 255;
  const mode = (hex) => readAttr(Buffer.from(hex, 'hex'), { cls: 'i3BlendModeAttr', id: 1, off: 0 });
  const test = { i3AlphaTestEnableAttr: on, i3AlphaFuncAttr }, both = { ...test, i3BlendEnableAttr: on, i3BlendModeAttr: mode('050601') };
  assert.deepEqual(alphaState({ i3AlphaFuncAttr }, true), {}); // alpha without test or blending is not transparency
  assert.deepEqual(alphaState(both, false), {});
  assert.deepEqual(alphaState(test, true), { alphaMode: 'MASK', alphaCutoff });
  assert.deepEqual(alphaState(both, true), { alphaMode: 'MASK', alphaCutoff, blend: true });
  assert.deepEqual(alphaState({ ...both, i3BlendModeAttr: mode('050301') }, true), { alphaMode: 'MASK', alphaCutoff, blend: [5, 3] });
  assert.deepEqual(alphaState({ ...both, i3ZWriteEnableAttr: off }, true), { alphaMode: 'BLEND' });
  assert.deepEqual(alphaState({ ...both, i3AlphaTestEnableAttr: off }, true), { alphaMode: 'BLEND' });
  assert.deepEqual(alphaState({ ...both, i3ZWriteEnableAttr: off, i3BlendModeAttr: mode('050201') }, true), { alphaMode: 'BLEND', blend: [5, 2] });
});
