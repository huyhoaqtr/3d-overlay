import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CubeNavigator } from '../components/viewport/cubeNavigator';
import type { ViewerCamera, ViewerLights } from './types';

/** Các đối tượng Three.js nền: renderer, scene, hai camera, OrbitControls, đèn, nhóm `world`, ViewCube. */
export interface ViewerBase {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  perspCamera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  /** camera đang dùng lúc khởi tạo (mặc định orthographic; 1st Person dùng perspective) */
  camera: ViewerCamera;
  controls: OrbitControls;
  lights: ViewerLights;
  world: THREE.Group;
  capGroup: THREE.Group;
  cubeNav: CubeNavigator;
  dispose(): void;
}

export function createBase(el: HTMLDivElement): ViewerBase {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  el.insertBefore(renderer.domElement, el.firstChild);

  const scene = new THREE.Scene();
  const perspCamera = new THREE.PerspectiveCamera(40, 1, 0.25, 1e6);
  const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  const camera: ViewerCamera = orthoCamera; // mặc định orthographic; 1st Person dùng perspective
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 0.01;
  controls.screenSpacePanning = true;

  // Phối sáng: môi trường studio (IBL) cho độ chuyển sắc mềm + đèn chính ấm từ một phía (tạo tương phản mặt sáng/tối)
  // + đèn phụ lạnh phía đối diện (giữ mặt khuất không bị bẩn/xám) + bán cầu nhẹ.
  scene.add(perspCamera);
  scene.add(orthoCamera);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  // Theo three-gltf-viewer: RoomEnvironment + đèn môi trường + đèn định hướng gắn vào camera (~60°), nên mặt đang nhìn
  // luôn được chiếu sáng, không phụ thuộc hướng xoay model. Cường độ hạ so với mặc định của họ (0.3 / 0.8π):
  // vật liệu IFC/Revit vốn nhạt, giữ nguyên thì trắng bị cháy (đã so bằng mắt trên file_4).
  const hemi = new THREE.HemisphereLight(0xffffff, 0xf1f5f9, 2.1);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xffffff, 1.1);
  const main = new THREE.DirectionalLight(0xffffff, 1.15);
  main.position.set(0.5, 0, 0.866);
  camera.add(ambient, main);

  const world = new THREE.Group();
  world.rotation.x = -Math.PI / 2;            // file dùng Z lên -> Three dùng Y lên
  scene.add(world);
  const capGroup = new THREE.Group();
  scene.add(capGroup);

  renderer.localClippingEnabled = true;

  const cubeNav = new CubeNavigator();
  cubeNav.setViewportSize(el.clientWidth || window.innerWidth, el.clientHeight || window.innerHeight);

  return {
    renderer, scene, perspCamera, orthoCamera, camera, controls,
    lights: { ambient, main },
    world, capGroup, cubeNav,
    dispose() {
      controls.dispose();
      cubeNav.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
