import * as THREE from 'three';
import { ImportError } from './import-error.js';

const decoder = new TextDecoder();
function* records(bytes) {
  const lines = decoder.decode(bytes).replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.split('#', 1)[0].trim();
    if (!line) continue;
    const command = line.split(/\s+/, 1)[0];
    yield [command, line.slice(command.length).trim(), index + 1];
  }
}

function broken(line) {
  throw new ImportError('broken', 'OBJ ' + line);
}

// Indices are 1-based, or relative to the end of the list at this face.
function indexOf(text, count, line) {
  const n = Number(text);
  const index = n < 0 ? count + n : n - 1;
  if (!Number.isInteger(n) || index < 0 || index >= count) broken(line);
  return index;
}

function numbers(text, count, line) {
  const values = text.split(/\s+/).slice(0, count).map(Number);
  if (values.length < count || !values.every(Number.isFinite)) broken(line);
  return values;
}

const unquote = (text) => text.replace(/^"(.*)"$/, '$1');

// Only load local companion files supplied by the file picker bridge.
export async function sceneOfObj(file, readBeside) {
  const vertices = [];
  const places = [];
  const entries = [];
  const images = [];
  const skipped = new Set();
  const materials = new Map();
  const libraries = new Set();
  const groups = new Map();
  let object = file.name || 'Mesh';
  let material = '';
  for (const [command, text, line] of records(file.bytes)) {
    switch (command) {
      case 'v':
        vertices.push(new THREE.Vector3(...numbers(text, 3, line)));
        break;
      case 'vt': {
        const [u, v] = numbers(text, 2, line);
        places.push([u, 1 - v]);
        break;
      }
      case 'o': case 'g':
        object = text || file.name || 'Mesh';
        break;
      case 'mtllib':
        libraries.add(unquote(text));
        break;
      case 'usemtl':
        material = text;
        break;
      case 'p': case 'l':
        skipped.add('lines');
        break;
      case 'f': {
        // An editor mesh has one atlas. Keep different materials separate.
        const group = object + '\0' + material;
        if (!groups.has(group)) {
          const entry = { name: object, kind: 'mesh', parent: null, matrix: new THREE.Matrix4(), points: [], faces: [] };
          groups.set(group, { entry, indices: new Map(), material });
          entries.push(entry);
        }
        const { entry, indices } = groups.get(group);
        const loop = [];
        const uv = [];
        for (const token of text.split(/\s+/)) {
          const [vertex, texcoord] = token.split('/');
          const source = indexOf(vertex, vertices.length, line);
          if (!indices.has(source)) indices.set(source, entry.points.push(vertices[source].clone()) - 1);
          loop.push(indices.get(source));
          if (texcoord) uv.push(places[indexOf(texcoord, places.length, line)]);
        }
        if (loop.length > 3 && loop[0] === loop.at(-1)) {
          if (uv.length === loop.length) uv.pop();
          loop.pop();
        }
        if (new Set(loop).size !== loop.length || loop.length < 3) broken(line);
        entry.faces.push({ loop, uv: uv.length === loop.length ? uv : null, image: null });
        break;
      }
    }
  }

  for (const library of libraries) {
    const bytes = await readBeside(library);
    if (!bytes) {
      skipped.add('materials');
      continue;
    }
    let current = null;
    for (const [command, text] of records(bytes)) {
      if (command === 'newmtl') current = text;
      if (current && command === 'map_Kd') {
        const path = text.replace(/^(?:-(?:s|o|t)\s+(?:[-+.\deE]+\s+){1,3}|-\w+\s+\S+\s+)*/, '');
        const folder = library.slice(0, Math.max(library.lastIndexOf('/'), library.lastIndexOf('\\')) + 1);
        materials.set(current, folder + unquote(path));
      }
    }
  }
  const imageIds = new Map();
  for (const { entry, material } of groups.values()) {
    if (!entry.faces.some((face) => face.uv)) continue;
    const path = materials.get(material);
    if (!imageIds.has(path)) {
      const bytes = path ? await readBeside(path) : null;
      if (path && !bytes) skipped.add('external pictures');
      const name = path || file.name || 'UV';
      const mimeType = /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : 'image/png';
      imageIds.set(path, images.push({ name, bytes, mimeType, blank: !bytes }) - 1);
    }
    for (const face of entry.faces) if (face.uv) face.image = imageIds.get(path);
  }
  return { entries, images, skipped: [...skipped] };
}
