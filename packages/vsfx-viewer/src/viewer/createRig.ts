import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CubeNavigator } from '../viewport/cubeNavigator';
import type { ViewerCamera, ViewerLights } from './types';

/** Các đối tượng Three.js nền của khung nhìn, dựng trên renderer + scene do `createViewer` cấp:
 *  hai camera, OrbitControls, đèn gắn camera, môi trường IBL, nhóm `world`, nhóm nắp mặt cắt, ViewCube. */
export interface ViewerRig {
  perspCamera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  /** camera đang dùng lúc khởi tạo (mặc định orthographic; 1st Person dùng perspective) */
  camera: ViewerCamera;
  controls: OrbitControls;
  lights: ViewerLights;
  world: THREE.Group;
  capGroup: THREE.Group;
  cubeNav: CubeNavigator;
  /** môi trường studio (PMREM) — chỉ gán cho vật liệu PBR (kính), xem `SceneModel.setEnvironment` */
  envMap: THREE.Texture;
  dispose(): void;
}

export function createRig(gl: THREE.WebGLRenderer, scene: THREE.Scene, host: HTMLElement): ViewerRig {
  const perspCamera = new THREE.PerspectiveCamera(40, 1, 0.25, 1e6);
  const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  // khung nhìn camera do engine tự cập nhật khi đổi kích thước (resize trong engine.ts); cờ `manual` giữ cho
  // trường hợp renderer do React Three Fiber quản (R3F bỏ qua camera có `manual`)
  (perspCamera as { manual?: boolean }).manual = true;
  (orthoCamera as { manual?: boolean }).manual = true;
  const camera: ViewerCamera = orthoCamera; // mặc định orthographic; 1st Person dùng perspective
  const controls = new OrbitControls(camera, gl.domElement);
  controls.enableDamping = false;
  controls.minDistance = 0.01;
  controls.screenSpacePanning = true;

  // Phối sáng: môi trường studio (IBL) cho độ chuyển sắc mềm + đèn bán cầu (createViewer) + đèn môi trường và
  // đèn định hướng gắn vào camera (~60°), nên mặt đang nhìn luôn được chiếu sáng, không phụ thuộc hướng xoay model.
  // Cường độ hạ so với mặc định của three-gltf-viewer (0.3 / 0.8π): vật liệu IFC/Revit vốn nhạt, giữ nguyên thì trắng bị cháy.
  scene.add(perspCamera);
  scene.add(orthoCamera);
  const pmrem = new THREE.PMREMGenerator(gl);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  // KHÔNG gán scene.environment: từ three r16x nó áp cả cho MeshLambertMaterial (tường, sàn…) -> cộng thêm ánh sáng môi
  // trường làm cả model sáng bệch. Chỉ vật liệu kính (MeshStandardMaterial) nhận môi trường, như hồi three 0.160.
  const ambient = new THREE.AmbientLight(0xffffff, 1.1);
  const main = new THREE.DirectionalLight(0xffffff, 1.15);
  main.position.set(0.5, 0, 0.866);
  camera.add(ambient, main);

  const world = new THREE.Group();
  world.rotation.x = -Math.PI / 2;            // file dùng Z lên -> Three dùng Y lên
  scene.add(world);
  const capGroup = new THREE.Group();
  scene.add(capGroup);

  gl.localClippingEnabled = true;

  const cubeNav = new CubeNavigator();
  cubeNav.setViewportSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);

  return {
    perspCamera, orthoCamera, camera, controls,
    lights: { ambient, main },
    world, capGroup, cubeNav,
    envMap: envTex,
    dispose() {
      controls.dispose();
      cubeNav.dispose();
      scene.remove(perspCamera, orthoCamera, world, capGroup);
      envTex.dispose();
      pmrem.dispose();
    },
  };
}
