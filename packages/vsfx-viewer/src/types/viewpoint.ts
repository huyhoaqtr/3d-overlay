import type { MarkupItem } from './markup';

export interface VpVec3 {
  x: number;
  y: number;
  z: number;
}

export interface OrthogonalCameraData {
  view_point: VpVec3;
  direction: VpVec3;
  up_vector: VpVec3;
  field_width: number;
  field_height: number;
  view_to_world_scale?: number;
}

export interface PerspectiveCameraData {
  view_point: VpVec3;
  direction: VpVec3;
  up_vector: VpVec3;
  field_of_view: number;
}

export interface ClippingPlaneData {
  location: VpVec3;
  direction: VpVec3;
}

export interface SavedSectionState {
  type: 'x' | 'y' | 'z';
  /** Điểm trên mặt cắt (toạ độ local của `world`, mm) */
  point: [number, number, number];
  /** Vector pháp tuyến đơn vị (toạ độ local của `world`) */
  normal: [number, number, number];
}

export interface SavedMeasurePath {
  /** Các điểm đo (toạ độ local của `world`, mm) */
  points: [number, number, number][];
}

export interface SavedLayerState {
  name: string;
  hiddenIds: number[];
  colors?: [number, number][];
}

export interface ViewerStateSnapshot {
  explode?: number;
  section?: SavedSectionState | null;
  layers?: SavedLayerState[];
  measures?: SavedMeasurePath[];
  markups?: MarkupItem[];
}

export interface Viewpoint {
  guid: string;
  description: string;
  index?: number;
  orthogonal_camera?: OrthogonalCameraData;
  perspective_camera?: PerspectiveCameraData;
  clipping_planes?: ClippingPlaneData[];
  viewer_state?: ViewerStateSnapshot;
  custom_fields?: {
    timestamp?: string;
    activeDraggerName?: string;
  };
}
