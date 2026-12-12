import {
  AmbientLight, BackSide, BoxGeometry, DirectionalLight, Float32BufferAttribute,
  FrontSide, Mesh, MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry,
  Scene, SRGBColorSpace, Texture, WebGLRenderer,
} from 'three';

const across = 40;
const down = 10;

function paper() {
  const geometry = new PlaneGeometry(1, 1, across, down);
  const colors = new Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3);
  for (let i = 0; i < colors.count; i++) {
    const u = geometry.attributes.uv.getX(i);
    const shade = (.83 + .17 * geometry.attributes.uv.getY(i)) * (1 - 0.56 * Math.exp(-u * 34));
    colors.setXYZ(i, shade, shade, shade * .985);
  }
  geometry.setAttribute('color', colors);
  return geometry;
}

// Integrate unit-length tangents outwards from the binding. The bottom corner
// leads the turn, but the paper never stretches and the spine never moves.
function bend(geometry: PlaneGeometry, turn: number) {
  const points = geometry.attributes.position;
  const curl = Math.sin(Math.PI * turn);
  for (let row = 0; row <= down; row++) {
    const v = row / down;
    let x = 0, z = 0;
    for (let col = 0; col <= across; col++) {
      const u = col / across;
      const binding = .011 * Math.exp(-u * 10) - .019 * Math.exp(-u * 60);
      points.setXYZ(row * (across + 1) + col, x, .5 - v, z + binding);
      const angle = Math.PI * turn + curl * (1.04 * (u - .46) + .29 * (v - .5) * u);
      x += Math.cos(angle) / across;
      z += Math.sin(angle) / across;
    }
  }
  points.needsUpdate = true;
  geometry.computeVertexNormals();
}

export function createGuestbook(canvas: HTMLCanvasElement, sources: string[], ready: () => void, failed: () => void) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) throw new Error('WebGL 2 unavailable');
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  // Leave headroom for the raised edge when the page is perpendicular to the book.
  const camera = new PerspectiveCamera(19, 1.55, .1, 12);
  camera.position.set(0, -.65, 4.4);
  camera.lookAt(0, .07, 0);
  const key = new DirectionalLight(0xfffaf3, 3.6);
  key.position.set(-.35, 3.6, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: .5, far: 9 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = .004;
  key.shadow.radius = 4;
  key.shadow.intensity = .75;
  scene.add(key, new AmbientLight(0xffffff, .62));

  const cover = new Mesh(new BoxGeometry(2.084, 1.08, .036), new MeshLambertMaterial({ color: 0x282625 }));
  cover.position.z = -.071;
  scene.add(cover);
  const stack = new BoxGeometry(.994, 1, .049);
  const edges = new MeshLambertMaterial({ color: 0xded7ca });
  for (const side of [-1, 1]) {
    const block = new Mesh(stack, edges);
    block.position.set(side * .503, 0, -.027);
    scene.add(block);
  }

  const turning = paper();
  function face(left: boolean, moving: boolean) {
    const geometry = moving ? turning : paper();
    if (!moving) bend(geometry, left ? 1 : 0);
    const material = new MeshLambertMaterial({ vertexColors: true, side: left ? BackSide : FrontSide });
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = !moving;
    mesh.castShadow = moving;
    mesh.position.z = moving ? .001 : 0;
    scene.add(mesh);
    return mesh;
  }
  const left = face(true, false), right = face(false, false);
  const front = face(false, true), back = face(true, true);
  const pages = [left, front, back, right];
  const textures = new Map<number, Texture>();
  const loading = new Set<number>();
  let disposed = false, presented = false, progress = 0;
  function load(index: number) {
    if (!sources[index] || loading.has(index) || textures.has(index)) return;
    loading.add(index);
    const img = new Image();
    img.src = sources[index];
    img.decode().then(() => {
      if (disposed) return;
      const texture = new Texture(img);
      texture.colorSpace = SRGBColorSpace;
      if (index % 2 === 0) {
        texture.repeat.x = -1;
        texture.offset.x = 1;
      }
      texture.needsUpdate = true;
      textures.set(index, texture);
      loading.delete(index);
      draw(progress);
    }).catch(failed);
  }

  function draw(value: number) {
    progress = value;
    const spread = Math.min(Math.floor(value), sources.length / 2 - 2);
    const start = spread * 2;
    for (let i = start; i < start + 4; i++) load(i);
    if (pages.some((_, i) => !textures.has(start + i))) return;
    for (let i = start - 2; i < start + 6; i++) load(i);
    for (const [i, texture] of textures) {
      if (i < start - 2 || i >= start + 6) {
        texture.dispose();
        textures.delete(i);
      }
    }
    pages.forEach(({ material }, i) => {
      if (!material.map) material.needsUpdate = true;
      material.map = textures.get(start + i)!;
    });
    const turn = value - spread;
    bend(turning, turn);
    left.visible = turn < 1;
    right.visible = turn > 0;
    renderer.render(scene, camera);
    if (!presented) {
      presented = true;
      ready();
    }
  }

  const resize = new ResizeObserver(() => {
    const width = Math.min(2048, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2)));
    if (!width) return;
    renderer.setSize(width, Math.round(width / camera.aspect), false);
    draw(progress);
  });
  resize.observe(canvas);
  return {
    draw,
    dispose() {
      disposed = true;
      resize.disconnect();
      textures.forEach(texture => texture.dispose());
      for (const face of pages) face.material.dispose();
      for (const geometry of [turning, left.geometry, right.geometry, cover.geometry, stack]) geometry.dispose();
      cover.material.dispose();
      edges.dispose();
      key.shadow.dispose();
      renderer.dispose();
    },
  };
}
