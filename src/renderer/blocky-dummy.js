import * as THREE from 'three';
import { quaternionOf } from './frames.js';

// Knight's rest pose in its original units. Joint offsets are parent-local,
// while EditableMesh stores both pivots and geometry in world space.
export function addBlockyDummy(mesh, parent, origin, floor) {
  const scale = 1 / 3;
  const turn = quaternionOf(parent?.rotation);
  const first = mesh.objects.length;
  const vertices = [];

  function place(object, owner, offset) {
    object.parent = owner?.id ?? null;
    const point = new THREE.Vector3(...offset).multiplyScalar(scale).applyQuaternion(turn);
    point.add(owner ? new THREE.Vector3().fromArray(owner.pivot) : origin);
    object.pivot = point.toArray();
    if (parent?.rotation) object.rotation = [...parent.rotation];
    return object;
  }

  function node(name, owner, offset) {
    mesh.addObject(name, 'node');
    return place(mesh.objects.at(-1), owner, offset);
  }

  // The mesh pivot can differ from the centre of its box.
  function box(name, owner, offset, size, center) {
    const indices = mesh.addCube(1, name);
    const object = place(mesh.objects.at(-1), owner, offset);
    delete object.atlas;
    const pivot = new THREE.Vector3().fromArray(object.pivot);
    const dimensions = new THREE.Vector3(...size);
    const shift = new THREE.Vector3(...center);
    for (const i of indices) {
      const v = mesh.vertices[i];
      v.y -= 0.5;
      v.multiply(dimensions).add(shift).multiplyScalar(scale).applyQuaternion(turn).add(pivot);
    }
    vertices.push(...indices);
  }

  const zero = [0, 0, 0];
  const main = node('BLOCKY_DUMMY', null, zero);
  main.parent = parent?.id ?? null;
  const body = node('BODY', main, [0, 9, 0]);
  function leg(side, x) {
    const thigh = node(side + '_LEG', body, [x, -2, 0]);
    box(side + '_THIGH', thigh, zero, [2, 3, 2], [0, -1.5, 0]);
    const shin = node(side + '_KNEE', thigh, [0, -3, 0]);
    // End the shin at the foot so the two blocks have no overlapping sides.
    box(side + '_SHIN', shin, zero, [2, 3, 2], [0, -1.5, 0]);
    const foot = node(side + '_ANKLE', shin, [0, -3.5, 0]);
    box(side + '_FOOT', foot, [0, 0, 2], [2, 1, 3], [0, 0, -1.5]);
  }
  function arm(side, x) {
    const shoulder = node(side + '_ARM', body, [x, 1, 0]);
    box(side + '_UPPER_ARM', shoulder, [0, -1, 0], [2, 3, 2], [0, 0.5, 0]);
    const elbow = node(side + '_ELBOW', shoulder, [0, -2, 0]);
    box(side + '_FOREARM', elbow, [0, -2, 0], [2, 4, 2], zero);
    node(side + '_WRIST', elbow, [0, -4, 0]);
  }

  leg('RIGHT', -1);
  arm('RIGHT', -3);
  const head = node('HEAD', body, [0, 2, 0]);
  box('HEAD_MESH', head, zero, [4, 4, 4], [0, 2, 0]);
  arm('LEFT', 3);
  leg('LEFT', 1);
  const chest = node('CHEST', body, zero);
  box('CHEST_MESH', chest, zero, [4, 4, 2], zero);

  if (floor) {
    const bottom = Math.min(...vertices.map((i) => mesh.vertices[i].y));
    for (const i of vertices) mesh.vertices[i].y -= bottom;
    for (const object of mesh.objects.slice(first)) object.pivot[1] -= bottom;
  }
  return { main, vertices };
}
