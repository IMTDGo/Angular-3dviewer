import {
  clampCameraSettings,
  cloneCameraSettings,
  DEFAULT_CAMERA_SETTINGS,
  loadPosePosition,
  mergeCameraSettings,
  millimetersPerWorldUnit,
  verticalFovDeg,
  viewPresetOffset,
  worldCenterDepth,
} from './camera-math';

const defaults = () => cloneCameraSettings(DEFAULT_CAMERA_SETTINGS);

describe('camera math', () => {
  it('VW-37 derives the vertical field of view from the lens, per fit axis', () => {
    expect(verticalFovDeg({ focalLengthMm: 23.5, fitAxis: 'vertical', sensorMm: 36 }, 1.5)).toBeCloseTo(74.9, 1);
    expect(verticalFovDeg({ focalLengthMm: 23.5, fitAxis: 'vertical', sensorMm: 36 }, 0.5)).toBeCloseTo(74.9, 1);
    const horizontal = verticalFovDeg({ focalLengthMm: 80, fitAxis: 'horizontal', sensorMm: 36 }, 2);
    expect(horizontal).toBeCloseTo((2 * Math.atan(36 / (2 * 80) / 2) * 180) / Math.PI, 10);
    expect(horizontal).toBeCloseTo(12.8, 1);
    expect(Number.isFinite(verticalFovDeg({ focalLengthMm: 50, fitAxis: 'horizontal', sensorMm: 36 }, 0))).toBeTrue();
  });

  it('VW-38 the default lens gives a vertical field of view of about 74.9 degrees', () => {
    expect(DEFAULT_CAMERA_SETTINGS).toEqual({
      focalLengthMm: 23.5,
      fitAxis: 'vertical',
      sensorMm: 36,
      dof: { enabled: false, fNumber: 2.8, focusDistance: 15, focusOnOrigin: true },
    });
    expect(verticalFovDeg(DEFAULT_CAMERA_SETTINGS, 1)).toBeCloseTo(74.9, 1);
  });

  it('VW-40 the load pose sits at radius 15, azimuth 240 degrees, height 3', () => {
    const pose = loadPosePosition(15, 240, 3);
    expect(pose.x).toBeCloseTo(-12.99, 3);
    expect(pose.y).toBe(3);
    expect(pose.z).toBeCloseTo(-7.5, 6);
  });

  it('VW-43 the world-center depth is the origin distance along the view, at least 0.001', () => {
    const pose = loadPosePosition(15, 240, 3);
    const length = Math.hypot(pose.x, pose.y, pose.z);
    const toward = { x: -pose.x / length, y: -pose.y / length, z: -pose.z / length };
    expect(worldCenterDepth(pose, toward)).toBeCloseTo(15.297, 3);
    const away = { x: -toward.x, y: -toward.y, z: -toward.z };
    expect(worldCenterDepth(pose, away)).toBe(0.001);
    expect(worldCenterDepth({ x: 0, y: 0, z: 0 }, toward)).toBe(0.001);
  });

  it('VW-219 merges partial updates and keeps the other fields', () => {
    const next = mergeCameraSettings(defaults(), { focalLengthMm: 50, dof: { fNumber: 4 } }, 15);
    expect(next.focalLengthMm).toBe(50);
    expect(next.sensorMm).toBe(36);
    expect(next.fitAxis).toBe('vertical');
    expect(next.dof).toEqual({ enabled: false, fNumber: 4, focusDistance: 15, focusOnOrigin: true });
  });

  it('VW-220 turning focus-on-origin off takes the current depth as the focus distance (scenario 30)', () => {
    const next = mergeCameraSettings(defaults(), { dof: { focusOnOrigin: false } }, 15.297);
    expect(next.dof.focusOnOrigin).toBeFalse();
    expect(next.dof.focusDistance).toBeCloseTo(15.297, 6);
    const explicit = mergeCameraSettings(defaults(), { dof: { focusOnOrigin: false, focusDistance: 4 } }, 15.297);
    expect(explicit.dof.focusDistance).toBe(4);
    const alreadyOff = mergeCameraSettings(explicit, { dof: { focusOnOrigin: false } }, 99);
    expect(alreadyOff.dof.focusDistance).toBe(4);
  });

  it('VW-221 clamps every field and replaces non-finite numbers by the defaults (scenario 31)', () => {
    expect(mergeCameraSettings(defaults(), { focalLengthMm: 5 }, 15).focalLengthMm).toBe(10);
    expect(mergeCameraSettings(defaults(), { focalLengthMm: 200 }, 15).focalLengthMm).toBe(80);
    const clamped = clampCameraSettings({
      focalLengthMm: NaN,
      fitAxis: 'diagonal' as never,
      sensorMm: 500,
      dof: { enabled: 1 as never, fNumber: 0.5, focusDistance: -3, focusOnOrigin: true },
    });
    expect(clamped).toEqual({
      focalLengthMm: 23.5,
      fitAxis: 'vertical',
      sensorMm: 100,
      dof: { enabled: false, fNumber: 1.4, focusDistance: 0.01, focusOnOrigin: true },
    });
    const more = clampCameraSettings({
      focalLengthMm: 35,
      fitAxis: 'horizontal',
      sensorMm: Infinity,
      dof: { enabled: true, fNumber: 99, focusDistance: NaN, focusOnOrigin: false },
    });
    expect(more).toEqual({
      focalLengthMm: 35,
      fitAxis: 'horizontal',
      sensorMm: 36,
      dof: { enabled: true, fNumber: 12, focusDistance: 15, focusOnOrigin: false },
    });
    const far = { ...defaults(), dof: { ...defaults().dof, focusDistance: 1e9 } };
    expect(clampCameraSettings(far).dof.focusDistance).toBe(1e9);
    // With a far plane the manual focus distance stops there.
    expect(clampCameraSettings(far, 1000).dof.focusDistance).toBe(1000);
    expect(mergeCameraSettings(defaults(), { dof: { focusDistance: 5000 } }, 15, 1000).dof.focusDistance).toBe(1000);
  });

  it('VW-208 VW-209 the six view presets sit 12 units from the target, top and bottom slightly off the pole', () => {
    expect(viewPresetOffset('top', 12, 0.001)).toEqual({ x: 0, y: 12, z: 0.001 });
    expect(viewPresetOffset('bottom', 12, 0.001)).toEqual({ x: 0, y: -12, z: 0.001 });
    expect(viewPresetOffset('left', 12, 0.001)).toEqual({ x: -12, y: 0, z: 0 });
    expect(viewPresetOffset('right', 12, 0.001)).toEqual({ x: 12, y: 0, z: 0 });
    expect(viewPresetOffset('front', 12, 0.001)).toEqual({ x: 0, y: 0, z: 12 });
    expect(viewPresetOffset('forward', 12, 0.001)).toBeNull();
    expect(viewPresetOffset('back', 12, 0.001)).toEqual({ x: 0, y: 0, z: -12 });
  });

  it('VW-213 an unknown view preset has no offset', () => {
    expect(viewPresetOffset('iso', 12, 0.001)).toBeNull();
    expect(viewPresetOffset('', 12, 0.001)).toBeNull();
  });

  it('VW-359 millimeters per world unit follow the length unit and the scale factor', () => {
    expect(millimetersPerWorldUnit(1, 0.4)).toBeCloseTo(25, 12);
    expect(millimetersPerWorldUnit(100, 20)).toBe(50);
    expect(millimetersPerWorldUnit(1, 20)).toBe(0.5);
  });
});
