import { createBlankLayer, type ChannelSet, type MaterialLayer, type MaterialRecord } from '@mki-ng/m3d/data';

/**
 * Material records for the demo. Their textures are drawn in code and handed over as data URLs,
 * so the demo needs no downloaded image and every record stays plain data.
 */
export interface SampleMaterial {
  id: string;
  label: string;
  /** Color of the swatch on its button. */
  swatch: string;
  record: MaterialRecord;
}

type Painter = (context: CanvasRenderingContext2D, size: number) => void;

function drawn(size: number, paint: Painter): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) paint(context, size);
  return canvas.toDataURL('image/png');
}

/** A plain weave in grays: threads cross over and under each other. */
const weave: Painter = (context, size) => {
  const threads = 8;
  const step = size / threads;
  context.fillStyle = '#3a3a3a';
  context.fillRect(0, 0, size, size);
  for (let row = 0; row < threads; row++) {
    for (let column = 0; column < threads; column++) {
      const across = (row + column) % 2 === 0;
      const x = column * step;
      const y = row * step;
      const shade = context.createLinearGradient(x, y, across ? x : x + step, across ? y + step : y);
      shade.addColorStop(0, '#7c7c7c');
      shade.addColorStop(0.5, '#e6e6e6');
      shade.addColorStop(1, '#7c7c7c');
      context.fillStyle = shade;
      const inset = step * 0.08;
      if (across) context.fillRect(x, y + inset, step, step - inset * 2);
      else context.fillRect(x + inset, y, step - inset * 2, step);
    }
  }
};

const checker =
  (light: string, dark: string): Painter =>
  (context, size) => {
    const half = size / 2;
    context.fillStyle = light;
    context.fillRect(0, 0, size, size);
    context.fillStyle = dark;
    context.fillRect(0, 0, half, half);
    context.fillRect(half, half, half, half);
  };

/** White with round black holes: black is fully transparent when used for opacity. */
const holes: Painter = (context, size) => {
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#000000';
  for (const [x, y] of [
    [0.25, 0.25],
    [0.75, 0.75],
  ] as const) {
    context.beginPath();
    context.arc(x * size, y * size, size * 0.17, 0, Math.PI * 2);
    context.fill();
  }
};

function record(channels: ChannelSet, layer: Partial<MaterialLayer> = {}): MaterialRecord {
  return { version: 1, layers: [{ ...createBlankLayer('base'), ...layer, channels }] };
}

const repeat = (count: number): MaterialLayer['uv'] => ({
  offsetX: 0,
  offsetY: 0,
  repeatX: count,
  repeatY: count,
  repeatMax: 10,
  rotation: 0,
});

/** Builds the sample records. Call it in the browser: the textures are drawn on a canvas. */
export function createSampleMaterials(): SampleMaterial[] {
  return [
    {
      id: 'lacquer',
      label: 'Red lacquer',
      swatch: '#c1121f',
      record: record({
        baseColor: { color: '#c1121f' },
        roughness: { value: 0.28 },
        clearcoat: { value: 1 },
        clearcoatRoughness: { value: 0.05 },
      }),
    },
    {
      id: 'weave',
      label: 'Tinted weave',
      swatch: '#2a6f97',
      record: record(
        {
          baseColor: { color: '#2a6f97', texture: drawn(256, weave) },
          roughness: { value: 0.85 },
          sheen: { value: 0.6, color: '#ffffff' },
          sheenRoughness: { value: 0.5 },
        },
        // The texture only supplies light and dark; the hue comes from the color.
        { grayscaleTint: true, uv: repeat(3) },
      ),
    },
    {
      id: 'checker',
      label: 'Checker',
      swatch: '#f1faee',
      record: record(
        {
          baseColor: { color: '#ffffff', texture: drawn(128, checker('#f1faee', '#1d3557')) },
          // Matte light squares next to glossy dark ones.
          roughness: { value: 1, texture: drawn(128, checker('#e0e0e0', '#303030')) },
        },
        { uv: repeat(2) },
      ),
    },
    {
      id: 'steel',
      label: 'Brushed steel',
      swatch: '#c9ccd1',
      record: record({
        baseColor: { color: '#c9ccd1' },
        metalness: { value: 1 },
        roughness: { value: 0.32 },
        anisotropy: { value: 0.85 },
      }),
    },
    {
      id: 'glass',
      label: 'Glass',
      swatch: '#d7efff',
      record: record({
        baseColor: { color: '#ffffff' },
        roughness: { value: 0.03 },
        ior: { value: 1.5 },
        opacity: { value: 0.08 },
      }),
    },
    {
      id: 'perforated',
      label: 'Perforated',
      swatch: '#f4a261',
      record: record(
        {
          baseColor: { color: '#f4a261' },
          roughness: { value: 0.6 },
          opacity: { value: 1, texture: drawn(128, holes) },
        },
        { uv: repeat(4) },
      ),
    },
  ];
}
