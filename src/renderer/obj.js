import * as THREE from 'three';
import { quaternionOf } from './frames.js';

// Wavefront has no parent transforms. Write the visible rest pose in world
// coordinates, keeping the editor's polygons and per-corner texture seams.
export function objOf(model, { name, meshes, pictures }) {
  const byId = new Map(model.objects.map((object) => [object.id, object]));
  const matrices = new Map();
  function matrixOf(id) {
    if (matrices.has(id)) return matrices.get(id);
    const object = byId.get(id);
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...object.position), quaternionOf(object.rotation), new THREE.Vector3(1, 1, 1),
    );
    if (object.parent != null) matrix.premultiply(matrixOf(object.parent));
    matrices.set(id, matrix);
    return matrix;
  }

  const encode = (lines) => new TextEncoder().encode(lines.join('\n') + '\n');
  const beside = {};
  const obj = ['# verTEX'];
  const materials = new Map();
  const atlases = new Map(model.atlases.map((atlas) => [atlas.id, atlas]));
  const mtl = ['newmtl plain', 'Kd 1 1 1'];
  const stem = name.replace(/[\\/:*?"<>|#\r\n]/g, '_') || 'model';
  if (pictures.size) obj.push('mtllib ' + stem + '.mtl');
  for (const [id, bytes] of pictures) {
    const material = 'atlas_' + (materials.size + 1);
    const image = stem + '_' + material + '.png';
    materials.set(id, material);
    mtl.push('', 'newmtl ' + material, 'Kd 1 1 1', 'map_Kd ' + image);
    beside[image] = bytes;
  }
  if (pictures.size) beside[stem + '.mtl'] = encode(mtl);
  const faces = new Map(meshes.map((object) => [object.id, []]));
  model.faces.forEach((face, i) => faces.get(model.vertexObject[face[0]])?.push(i));
  const indices = new Map();
  let texcoord = 0;
  for (const object of meshes) {
    const selected = faces.get(object.id);
    if (!selected.length) continue;
    obj.push('o ' + object.name.replace(/[\r\n#]/g, '_'));
    if (pictures.size) obj.push('usemtl ' + (materials.get(object.atlas) ?? 'plain'));
    const atlas = atlases.get(object.atlas);
    const matrix = matrixOf(object.id);
    for (const i of selected) {
      const corners = model.faces[i].map((vertex, k) => {
        if (!indices.has(vertex)) {
          const point = new THREE.Vector3(...model.vertices[vertex]).applyMatrix4(matrix);
          indices.set(vertex, indices.size + 1);
          obj.push('v ' + point.toArray().join(' '));
        }
        const uv = model.uvs?.[i]?.[k];
        if (!atlas || !uv) return indices.get(vertex);
        obj.push('vt ' + uv[0] / atlas.width + ' ' + (1 - uv[1] / atlas.height));
        return indices.get(vertex) + '/' + (++texcoord);
      });
      obj.push('f ' + corners.join(' '));
    }
  }
  return { bytes: encode(obj), beside };
}
