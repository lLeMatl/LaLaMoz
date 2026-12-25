/* Export geometry from the copied Brackeys Blender models for the browser canvas port.
 * Requires `blendfile` (MIT) installed as a local development dependency.
 * Run: node scripts/export_fruit_ninja_meshes.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBlendFile, readMeshGeometry, triangulateMeshGeometry } from 'blendfile';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'assets/games/fruit-ninja-replica/Fruit Ninja Replica/Assets/Models');
const round = (value) => Math.round(Number(value) * 100000) / 100000;

async function readModel(filename) {
  const file = parseBlendFile(await readFile(join(SOURCE, filename)));
  const objects = file.listDatablocks('OB');
  const meshes = objects.map((object) => {
    const mesh = object.followPointer('data');
    const geometry = readMeshGeometry(mesh);
    const triangles = triangulateMeshGeometry(geometry);
    return {
      name: object.datablockName,
      positions: Array.from(geometry.positions, round),
      triangles: Array.from(triangles.vertexIndices),
      materials: Array.from(triangles.faceIndices, (face) => Number(geometry.faceMaterialIndices[face] || 0)),
      rotation: Array.from(object.readMember('rot'), round),
    };
  });
  return { blenderVersion: file.blenderVersion, meshes };
}

const whole = await readModel('Watermelon.blend');
const sliced = await readModel('Watermelon_Sliced.blend');
if (whole.meshes.length !== 1 || sliced.meshes.length !== 2) throw new Error('Expected one whole mesh and two sliced halves');
const output = join(ROOT, 'assets/games/fruit-ninja-replica/web-meshes.json');
await writeFile(output, `${JSON.stringify({ source: 'Brackeys/Fruit-Ninja-Replica', whole: whole.meshes[0], sliced: sliced.meshes }, null, 0)}\n`);
console.log(`Exported Blender ${whole.blenderVersion} watermelon (${whole.meshes[0].triangles.length / 3} triangles) and two sliced halves to ${output}`);
