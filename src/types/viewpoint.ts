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

export interface Viewpoint {
  guid: string;
  description: string;
  index?: number;
  orthogonal_camera?: OrthogonalCameraData;
  perspective_camera?: PerspectiveCameraData;
  clipping_planes?: ClippingPlaneData[];
  custom_fields?: {
    timestamp?: string;
    activeDraggerName?: string;
  };
}
