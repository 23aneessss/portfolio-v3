import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const PLATE_SIZE = 12;
export const MAX_STACK = 8;
export const EXPORT_WIDTH = 1600;
export const EXPORT_HEIGHT = 900;
export const EXPORT_CREDIT = 'Built in Aness Bouziani’s portfolio';
const EXPORT_ASPECT = EXPORT_WIDTH / EXPORT_HEIGHT;

const CELL_COUNT = PLATE_SIZE ** 2;
const MAX_CUBES = CELL_COUNT * MAX_STACK;
const BLOCK_HEIGHT = 0.82;
const CENTER = (PLATE_SIZE - 1) / 2;
const PLATE_EDGE = (PLATE_SIZE + 0.1) / 2;
const FLOOR_Y = -0.29;
const HOME = { radius: PLATE_SIZE * 2.25, polar: Math.PI * 0.31, azimuth: Math.PI / 4 };
const HOME_TARGET = new THREE.Vector3(0, 0.45, 0);
const white = new THREE.Color(0xffffff);

export interface BuildPiece {
  name: string;
  image: HTMLImageElement;
  color: number;
}

type Plate = readonly (readonly BuildPiece[])[];
type Snap = { cell: number; lift: number };
type Target = { cell: number; piece?: BuildPiece; erase: boolean; height: number };
type CameraMotion = {
  from: THREE.Spherical;
  to: THREE.Spherical;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  started: number;
};

function column(cell: number): number {
  return cell % PLATE_SIZE - CENTER;
}

function row(cell: number): number {
  return Math.floor(cell / PLATE_SIZE) - CENTER;
}

function buildCorners(plate: Plate): THREE.Vector3[] {
  const edges = [-PLATE_EDGE, PLATE_EDGE];
  const corners = edges.flatMap((x) => edges.map((z) => new THREE.Vector3(x, FLOOR_Y, z)));
  plate.forEach((stack, cell) => {
    if (!stack.length) return;
    const top = stack.length * BLOCK_HEIGHT + 0.04;
    for (const dx of [-0.49, 0.49]) {
      for (const dz of [-0.49, 0.49]) corners.push(new THREE.Vector3(column(cell) + dx, top, row(cell) + dz));
    }
  });

  return corners;
}

function exportFrameFor(camera: THREE.PerspectiveCamera, corners: THREE.Vector3[]) {
  const inverse = camera.quaternion.clone().invert();
  const inView = corners.map((point) => point.clone().applyQuaternion(inverse));
  const center = new THREE.Box3().setFromPoints(inView).getCenter(new THREE.Vector3());
  const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const distance = Math.max(...inView.map((point) => {
    const p = point.sub(center);
    return p.z + Math.max(Math.abs(p.x) / (slope * EXPORT_ASPECT * 0.88), Math.abs(p.y) / (slope * 0.79));
  }));
  const target = center.clone().applyQuaternion(camera.quaternion);
  center.z += distance * 1.03;
  return { target, position: center.applyQuaternion(camera.quaternion) };
}

function drawExportCredit(context: CanvasRenderingContext2D): void {
  context.font = '500 21px system-ui, sans-serif';
  context.textAlign = 'right';
  context.textBaseline = 'bottom';
  context.fillStyle = '#475b71';
  context.fillText(EXPORT_CREDIT, EXPORT_WIDTH - 40, EXPORT_HEIGHT - 30);
}

export function createPlateView(canvas: HTMLCanvasElement, invalidate: () => void) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#eaf1f8');
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 150);
  camera.position.setFromSphericalCoords(HOME.radius, HOME.polar, HOME.azimuth).add(HOME_TARGET);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(HOME_TARGET);
  controls.minDistance = 3.2;
  controls.maxDistance = HOME.radius * 1.7;
  controls.minPolarAngle = 0.025;
  controls.maxPolarAngle = Math.PI / 2 - 0.08;
  controls.rotateSpeed = 0.65;
  controls.zoomSpeed = 0.75;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = false;
  controls.maxTargetRadius = PLATE_SIZE + 1;
  controls.update();
  controls.addEventListener('change', invalidate);

  let motion: CameraMotion | null = null;
  let editorView: { position: THREE.Vector3; target: THREE.Vector3; aspect: number } | null = null;
  controls.addEventListener('start', () => { motion = null; });

  const ambient = new THREE.HemisphereLight(0xffffff, 0xb1c4df, 2.05);
  const key = new THREE.DirectionalLight(0xfff5e7, 2.65);
  key.position.set(-5, 10, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  const shadowExtent = PLATE_SIZE + 2;
  Object.assign(key.shadow.camera, {
    left: -shadowExtent, right: shadowExtent, top: shadowExtent, bottom: -shadowExtent, near: 0.3, far: 28,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.035;
  scene.add(ambient, key);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    new THREE.MeshStandardMaterial({ color: 0xdce7f5, roughness: 0.95 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  floor.receiveShadow = true;
  scene.add(floor);

  const base = new THREE.Mesh(
    new RoundedBoxGeometry(PLATE_EDGE * 2, 0.26, PLATE_EDGE * 2, 2, 0.07),
    new THREE.MeshStandardMaterial({ color: 0xa6bdd5, roughness: 0.66 }),
  );
  base.position.y = -0.16;
  base.castShadow = true;
  base.receiveShadow = true;
  scene.add(base);

  const matrix = new THREE.Matrix4();
  const tiles = new THREE.InstancedMesh(
    new RoundedBoxGeometry(0.974, 0.08, 0.974, 1, 0.027),
    new THREE.MeshStandardMaterial({ color: 0xc9d9e7, roughness: 0.71 }),
    CELL_COUNT,
  );
  tiles.receiveShadow = true;

  const pinGeometry = new THREE.CylinderGeometry(0.067, 0.075, 0.047, 12);
  const basePins = new THREE.InstancedMesh(
    pinGeometry,
    new THREE.MeshStandardMaterial({ color: 0xc9d9e7, roughness: 0.58 }),
    CELL_COUNT,
  );
  basePins.receiveShadow = true;
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    tiles.setMatrixAt(cell, matrix.makeTranslation(column(cell), -0.04, row(cell)));
    basePins.setMatrixAt(cell, matrix.makeTranslation(column(cell), 0.014, row(cell)));
  }
  tiles.instanceMatrix.needsUpdate = true;
  basePins.instanceMatrix.needsUpdate = true;
  scene.add(tiles, basePins);

  const cubeGeometry = new RoundedBoxGeometry(0.966, 0.783, 0.966, 2, 0.044);
  const cubes = new THREE.InstancedMesh(
    cubeGeometry,
    new THREE.MeshStandardMaterial({ roughness: 0.47 }),
    MAX_CUBES,
  );
  cubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cubes.castShadow = true;
  cubes.receiveShadow = true;
  cubes.frustumCulled = false;
  cubes.count = 0;

  const studs = new THREE.InstancedMesh(
    pinGeometry,
    new THREE.MeshStandardMaterial({ roughness: 0.37 }),
    MAX_CUBES * 2,
  );
  studs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  studs.receiveShadow = true;
  studs.frustumCulled = false;
  studs.count = 0;

  const stickerGeometry = new THREE.PlaneGeometry(0.57, 0.57).rotateX(-Math.PI / 2);
  const stickers = new Map<BuildPiece, THREE.InstancedMesh>();
  const cubeCells: number[] = [];
  const blockColor = new THREE.Color();
  let tallestStack = 0;

  const preview = new THREE.Mesh(cubeGeometry, new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0.35, depthWrite: false,
  }));
  const marker = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false }),
  );
  const guide = new THREE.Group();
  guide.add(preview, marker);
  guide.visible = false;
  scene.add(cubes, studs, guide);
  renderer.shadowMap.needsUpdate = true;

  function stickerFor(piece: BuildPiece): THREE.InstancedMesh {
    const previous = stickers.get(piece);
    if (previous) return previous;
    const imageCanvas = document.createElement('canvas');
    imageCanvas.width = imageCanvas.height = 128;
    const context = imageCanvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(imageCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    function paint(): void {
      context.clearRect(0, 0, 128, 128);
      context.beginPath();
      context.arc(64, 64, 60, 0, Math.PI * 2);
      context.fillStyle = '#f8fbff';
      context.fill();
      const { image } = piece;
      if (image.complete && image.naturalWidth && image.naturalHeight) {
        const scale = 86 / Math.max(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale;
        const height = image.naturalHeight * scale;
        context.drawImage(image, (128 - width) / 2, (128 - height) / 2, width, height);
      } else {
        context.fillStyle = '#20334e';
        context.font = '700 38px system-ui';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(piece.name.slice(0, 3), 64, 64);
      }
      texture.needsUpdate = true;
    }
    paint();
    if (!piece.image.complete) piece.image.addEventListener('load', () => { paint(); invalidate(); }, { once: true });

    const batch = new THREE.InstancedMesh(stickerGeometry, new THREE.MeshBasicMaterial({
      map: texture, transparent: true, alphaTest: 0.08, toneMapped: false,
    }), MAX_CUBES);
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    batch.frustumCulled = false;
    batch.count = 0;
    stickers.set(piece, batch);
    scene.add(batch);
    return batch;
  }

  function setBuild(plate: Plate, snap?: Snap): void {
    cubeCells.length = 0;
    tallestStack = 0;
    for (const batch of stickers.values()) batch.count = 0;
    plate.forEach((stack, cell) => {
      tallestStack = Math.max(tallestStack, stack.length);
      const x = column(cell);
      const z = row(cell);
      stack.forEach((piece, level) => {
        const index = cubeCells.push(cell) - 1;
        const floorY = level * BLOCK_HEIGHT + (snap?.cell === cell && level === stack.length - 1 ? snap.lift : 0);
        cubes.setMatrixAt(index, matrix.makeTranslation(x, floorY + BLOCK_HEIGHT / 2, z));
        cubes.setColorAt(index, blockColor.setHex(piece.color));
        const faceY = floorY + (BLOCK_HEIGHT + 0.783) / 2;
        const batch = stickerFor(piece);
        batch.setMatrixAt(batch.count++, matrix.makeTranslation(x, faceY + 0.004, z));
        for (const [pin, offset] of [-0.34, 0.34].entries()) {
          studs.setMatrixAt(index * 2 + pin, matrix.makeTranslation(x + offset, faceY + 0.016, z));
          studs.setColorAt(index * 2 + pin, blockColor.setHex(piece.color).lerp(white, 0.22));
        }
      });
    });
    cubes.count = cubeCells.length;
    studs.count = cubes.count * 2;
    cubes.instanceMatrix.needsUpdate = true;
    studs.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true;
    if (studs.instanceColor) studs.instanceColor.needsUpdate = true;
    cubes.computeBoundingSphere();
    for (const batch of stickers.values()) batch.instanceMatrix.needsUpdate = true;
    renderer.shadowMap.needsUpdate = true;
  }

  function setTarget(target?: Target): void {
    guide.visible = !!target;
    if (!target) return;
    const x = column(target.cell);
    const z = row(target.cell);
    const y = target.height * BLOCK_HEIGHT;
    preview.visible = !!target.piece && !target.erase && target.height < MAX_STACK;
    marker.visible = !preview.visible;
    if (preview.visible && target.piece) {
      preview.material.color.setHex(target.piece.color);
      preview.position.set(x, y + BLOCK_HEIGHT / 2, z);
    } else {
      marker.material.color.setHex(target.erase ? 0xdf5370 : 0x4788dc);
      marker.position.set(x, y > 0 ? y - 0.009 : 0.006, z);
    }
  }

  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const intersection = new THREE.Vector3();
  function pick(clientX: number, clientY: number): number | null {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    camera.updateMatrixWorld();
    ray.setFromCamera(pointer, camera);
    const cube = ray.intersectObject(cubes, false)[0];
    if (cube?.instanceId !== undefined) return cubeCells[cube.instanceId];
    if (!ray.ray.intersectPlane(ground, intersection)) return null;
    const col = Math.floor(intersection.x + PLATE_SIZE / 2);
    const r = Math.floor(intersection.z + PLATE_SIZE / 2);
    return col >= 0 && col < PLATE_SIZE && r >= 0 && r < PLATE_SIZE ? r * PLATE_SIZE + col : null;
  }

  function moveCamera(
    change: (orbit: THREE.Spherical) => void,
    immediate: boolean,
    toTarget = controls.target.clone(),
  ): void {
    const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const to = from.clone();
    change(to);
    to.phi = THREE.MathUtils.clamp(to.phi, controls.minPolarAngle, controls.maxPolarAngle);
    to.radius = THREE.MathUtils.clamp(to.radius, controls.minDistance, controls.maxDistance);
    if (immediate) {
      motion = null;
      controls.target.copy(toTarget);
      camera.position.setFromSpherical(to).add(toTarget);
      controls.update();
    } else {
      motion = { from, to, fromTarget: controls.target.clone(), toTarget, started: performance.now() };
    }
    invalidate();
  }

  function advance(time: number): boolean {
    if (!motion) return false;
    const { from, to, fromTarget, toTarget, started } = motion;
    const progress = THREE.MathUtils.clamp((time - started) / 360, 0, 1);
    const eased = 1 - (1 - progress) ** 3;
    controls.target.lerpVectors(fromTarget, toTarget, eased);
    camera.position.setFromSphericalCoords(
      THREE.MathUtils.lerp(from.radius, to.radius, eased),
      THREE.MathUtils.lerp(from.phi, to.phi, eased),
      THREE.MathUtils.lerp(from.theta, to.theta, eased),
    ).add(controls.target);
    controls.update();
    if (progress === 1) motion = null;
    return !!motion;
  }

  let viewportWidth = 0;
  let viewportHeight = 0;
  function resize(width: number, height: number): void {
    if (viewportWidth === width && viewportHeight === height) return;
    viewportWidth = width;
    viewportHeight = height;
    renderer.setSize(width, height, false);
    camera.aspect = editorView ? EXPORT_ASPECT : width / height;
    camera.updateProjectionMatrix();
  }

  function fitPreview(plate: Plate): void {
    motion = null;
    const frame = exportFrameFor(camera, buildCorners(plate));
    camera.position.copy(frame.position);
    controls.target.copy(frame.target);
    controls.update();
    invalidate();
  }

  function beginPreview(plate: Plate): void {
    editorView = { position: camera.position.clone(), target: controls.target.clone(), aspect: camera.aspect };
    camera.aspect = EXPORT_ASPECT;
    camera.updateProjectionMatrix();
    guide.visible = false;
    fitPreview(plate);
  }

  function endPreview(): void {
    if (!editorView) return;
    motion = null;
    camera.position.copy(editorView.position);
    controls.target.copy(editorView.target);
    camera.aspect = editorView.aspect;
    editorView = null;
    camera.updateProjectionMatrix();
    controls.update();
    invalidate();
  }

  function snapshot(): HTMLCanvasElement {
    const output = document.createElement('canvas');
    output.width = EXPORT_WIDTH;
    output.height = EXPORT_HEIGHT;
    const context = output.getContext('2d')!;
    const pixelRatio = renderer.getPixelRatio();
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(EXPORT_WIDTH, EXPORT_HEIGHT, false);
      renderer.render(scene, camera);
      context.drawImage(canvas, 0, 0);
      drawExportCredit(context);
    } finally {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(viewportWidth, viewportHeight, false);
      invalidate();
    }
    return output;
  }

  return {
    setBuild, setTarget, pick, resize, advance, beginPreview, fitPreview, endPreview, snapshot,
    render: () => renderer.render(scene, camera),
    orbit: (azimuth: number, polar: number, immediate: boolean) => moveCamera((v) => { v.theta += azimuth; v.phi += polar; }, immediate),
    zoom: (factor: number, immediate: boolean) => moveCamera((v) => { v.radius *= factor; }, immediate),
    top: (immediate: boolean) => moveCamera((v) => { v.phi = 0.028; }, immediate),
    isTopView: () => controls.getPolarAngle() < 0.09,
    reset: (immediate: boolean) => moveCamera((v) => {
      v.radius = HOME.radius + Math.max(0, tallestStack - 3) * 0.9;
      v.phi = HOME.polar;
      v.theta += Math.atan2(Math.sin(HOME.azimuth - v.theta), Math.cos(HOME.azimuth - v.theta));
    }, immediate, new THREE.Vector3(0, Math.max(HOME_TARGET.y, tallestStack * BLOCK_HEIGHT / 2 - 0.6), 0)),
  };
}

