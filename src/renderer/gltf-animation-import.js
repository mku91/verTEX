import { frameOf, MAX_FPS, normalized } from './animation.js';
import { freeName, latinName } from './names.js';
import { ImportError } from './import-error.js';

const properties = new Map([['translation', 'position'], ['rotation', 'rotation'], ['scale', 'scale']]);

// glTF cubic tangents are derivatives per second, not editor ease presets.
// Bake the Hermite curve while keeping the original key times as well.
function samples(times, output, mode, fps) {
  const { values, size } = output;
  const at = (i) => Array.from(values.subarray(i * size, (i + 1) * size));
  const result = [];
  for (let i = 0; i < times.length; i++) {
    const time = times[i];
    if (mode !== 'CUBICSPLINE') {
      result.push({ time, value: at(i) });
      continue;
    }
    const a = at(i * 3 + 1);
    result.push({ time, value: a });
    if (i + 1 === times.length) continue;
    const span = times[i + 1] - time;
    const parts = Math.ceil(span * fps);
    if (parts > 1000000) throw new ImportError('broken', 'animation duration');
    const b = at(i * 3 + 4);
    const out = at(i * 3 + 2);
    const incoming = at(i * 3 + 3);
    for (let k = 1; k < parts; k++) {
      const t = k / parts;
      const u = 1 - t;
      const value = a.map((v, j) => u * u * (1 + 2 * t) * v + t * t * (3 - 2 * t) * b[j]
        + span * (t * u * u * out[j] - t * t * u * incoming[j]));
      result.push({ time: time + span * t, value });
    }
  }
  return result;
}

// Entry indices are resolved to fresh object ids by Editor.importModel.
// The importer folds rest scale into the geometry and child offsets.
export function clipsOf(gltf, entries, nodeEntries, accessor, skipped) {
  const clips = [];
  const names = new Set();
  for (const animation of gltf.animations ?? []) {
    const channels = [];
    const times = new Set();
    for (const channel of animation.channels ?? []) {
      const property = properties.get(channel.target?.path);
      if (!property) {
        skipped.add('animation channels');
        continue;
      }
      const entry = nodeEntries.get(channel.target.node);
      if (entry === undefined) continue; // a different scene
      const sampler = animation.samplers?.[channel.sampler];
      if (!sampler) throw new ImportError('broken', 'animation sampler');
      const input = accessor(sampler.input);
      const output = accessor(sampler.output);
      const mode = sampler.interpolation ?? 'LINEAR';
      if (!['LINEAR', 'STEP', 'CUBICSPLINE'].includes(mode) ||
          input.size !== 1 || !input.count || output.size !== (property === 'rotation' ? 4 : 3) ||
          output.count !== input.count * (mode === 'CUBICSPLINE' ? 3 : 1) ||
          !input.values.every((v, i) => Number.isFinite(v) && v >= 0 && (!i || v > input.values[i - 1])) ||
          !output.values.every(Number.isFinite)) throw new ImportError('broken', 'animation sampler');
      for (const time of input.values) times.add(time);
      channels.push({ entry, property, input, output, mode });
    }
    if (!channels.length) continue;
    const label = animation.name || 'Animation';
    const loop = typeof animation.extras?.loop === 'boolean' ? animation.extras.loop : /[-_]loop$/i.test(label);
    const name = freeName(latinName(label.replace(/[-_]loop$/i, '')) || 'Animation', names);
    names.add(name);
    // Prefer a grid on which all imported keys land on whole frames.
    const keyTimes = [...times];
    const fps = [30, 60, 24, 25, 48, 50, 100, MAX_FPS].find((rate) =>
      keyTimes.every((t) => Math.abs(t * rate - Math.round(t * rate)) < 0.0001)) ?? MAX_FPS;
    const tracks = [];
    let length = 1;
    for (const { entry, property, input, output, mode } of channels) {
      const { parent } = entries[entry];
      const factor = parent === null ? [1, 1, 1] : entries[parent].worldScale;
      const rest = gltf.nodes[entries[entry].sourceNode].scale ?? [1, 1, 1];
      const keys = [];
      let previous = null;
      for (const sample of samples(input.values, output, mode, fps)) {
        const frame = frameOf(sample.time * fps);
        let value = sample.value;
        if (property === 'position') value = value.map((v, axis) => v * factor[axis]);
        if (property === 'scale') value = value.map((v, axis) => rest[axis] ? v / rest[axis] : v);
        if (property === 'rotation') {
          if (!value.some(Boolean)) throw new ImportError('broken', 'animation quaternion');
          value = normalized(value);
          if (previous && previous.reduce((sum, n, k) => sum + n * value[k], 0) < 0) value = value.map((n) => -n);
          previous = value;
        }
        if (!Number.isSafeInteger(Math.ceil(frame)) || !value.every(Number.isFinite)) throw new ImportError('broken', 'animation key');
        if (keys.at(-1)?.frame === frame) keys.pop();
        keys.push({ frame, value, interpolation: mode === 'STEP' ? 'step' : 'linear' });
        length = Math.max(length, Math.ceil(frame));
      }
      tracks.push({ entry, property, keys });
    }
    clips.push({ name, fps, length, loop, tracks });
  }
  return clips;
}
