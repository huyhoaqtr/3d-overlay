import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { createViewerEngine, type ViewerEngine, type ViewerEngineOptions } from '../engine';
import type { ViewerContext } from '../types';

export interface ViewerSceneProps extends Omit<ViewerEngineOptions, 'gl' | 'scene' | 'setCamera'> {
  /** màu nền (theme sáng / tối) */
  background: string;
  /** báo cho React (bên ngoài Canvas) khi engine sẵn sàng / bị huỷ */
  onEngine: (ctx: ViewerContext | null) => void;
}

/**
 * Nội dung bên trong `<Canvas>` của React Three Fiber: nền, đèn bán cầu (JSX) và engine imperative của Viewer.
 * Renderer, scene, kích thước và vòng lặp do R3F quản; engine được tạo trong effect và huỷ khi Canvas unmount.
 * Vẽ cảnh nằm ở `useFrame` ưu tiên 1 (có subscriber ưu tiên > 0 thì R3F không tự render), chỉ dựng khi `state.dirty`.
 */
export function ViewerScene({ background, onEngine, host, measureEl, fps, selection, callbacks, getHandle }: ViewerSceneProps) {
  const gl = useThree(s => s.gl);
  const scene = useThree(s => s.scene);
  const set = useThree(s => s.set);
  const size = useThree(s => s.size);
  const engine = useRef<ViewerEngine | null>(null);

  useEffect(() => {
    const e = createViewerEngine({
      gl, scene, host, measureEl, fps, selection, callbacks, getHandle,
      setCamera: camera => set({ camera }),
    });
    engine.current = e;
    set({ camera: e.ctx.camera });
    e.resize(size.width, size.height);
    onEngine(e.ctx);
    return () => {
      onEngine(null);
      e.dispose();
      engine.current = null;
    };
    // engine chỉ dựng lại khi renderer/scene/phần tử chứa đổi; size & callback đi qua ref/effect riêng
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, host, measureEl]);

  useEffect(() => {
    engine.current?.resize(size.width, size.height);
  }, [size.width, size.height]);

  // nền: gán trực tiếp rồi báo vẽ lại (engine chỉ dựng khi `dirty`, nên đổi JSX thôi sẽ không hiện ngay)
  useEffect(() => {
    scene.background = new THREE.Color(background);
    engine.current?.ctx.invalidate();
  }, [scene, background]);

  useFrame(() => engine.current?.tick(performance.now()), 1);

  return <hemisphereLight args={[0xffffff, 0xf1f5f9, 2.1]} />;
}
