import { deflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    const entry = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = entry ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

/**
 * 零依赖纯 Node RGBA -> PNG 编码器（RGB + Alpha 8-bit TrueColor）。
 */
export function encodeRgbaToPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const rowStride = width * 4;
  const raw = Buffer.alloc((rowStride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const destRow = y * (rowStride + 1);
    raw[destRow] = 0; // Filter type 0 (None)
    const srcStart = y * rowStride;
    raw.set(rgba.subarray(srcStart, srcStart + rowStride), destRow + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export interface IcoPngFrame {
  readonly size: number;
  readonly png: Buffer;
}

/**
 * 将多尺寸 PNG 帧打包为现代 Windows ICO 容器（支持 PNG 压缩帧，含 256×256 高清图标）。
 */
export function encodePngsToIco(frames: readonly IcoPngFrame[]): Buffer {
  const count = frames.length;
  const header = Buffer.alloc(6 + count * 16);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(count, 4);

  let offset = header.length;
  for (let i = 0; i < count; i += 1) {
    const frame = frames[i];
    if (frame === undefined) {
      continue;
    }
    const entryOffset = 6 + i * 16;
    const dimByte = frame.size >= 256 ? 0 : frame.size;
    header[entryOffset] = dimByte;
    header[entryOffset + 1] = dimByte;
    header[entryOffset + 2] = 0; // color palette
    header[entryOffset + 3] = 0; // reserved
    header.writeUInt16LE(1, entryOffset + 4); // planes
    header.writeUInt16LE(32, entryOffset + 6); // bpp
    header.writeUInt32LE(frame.png.length, entryOffset + 8);
    header.writeUInt32LE(offset, entryOffset + 12);
    offset += frame.png.length;
  }

  return Buffer.concat([header, ...frames.map((f) => f.png)]);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function sdRoundedBox(px: number, py: number, bx: number, by: number, radius: number): number {
  const qx = Math.abs(px) - bx + radius;
  const qy = Math.abs(py) - by + radius;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-9) {
    return false;
  }
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function sampleAppIconPixel(
  nx: number,
  ny: number,
  monochrome: boolean,
): [number, number, number, number] {
  // 归一化坐标 nx, ny ∈ [-1, 1]
  const boxDist = sdRoundedBox(nx, ny, 0.9, 0.9, 0.32);
  if (boxDist > 0) {
    return [0, 0, 0, 0];
  }

  const r = Math.hypot(nx, ny);
  const inPlayTriangle = pointInTriangle(nx, ny, -0.17, -0.32, -0.17, 0.32, 0.35, 0.0);
  const outerRing = Math.abs(r - 0.62) < 0.068;
  const innerArc = Math.abs(r - 0.45) < 0.036 && (ny < -0.18 || ny > 0.18 || nx < -0.25);

  if (monochrome) {
    // macOS 菜单栏 Template 图标（单色黑 + Alpha 通道，系统自动适配深浅色）
    if (inPlayTriangle || outerRing) {
      return [0, 0, 0, 255];
    }
    if (Math.abs(boxDist) < 0.08) {
      return [0, 0, 0, 175];
    }
    return [0, 0, 0, 0];
  }

  // 深邃岩板青色底 + 柔和径向氛围高光
  const gradT = clamp01((nx + ny + 1.8) / 3.6);
  let cr = 14 + (24 - 14) * gradT;
  let cg = 27 + (47 - 27) * gradT;
  let cb = 36 + (58 - 36) * gradT;

  const glow = clamp01(1 - Math.hypot(nx + 0.15, ny + 0.25) / 1.15);
  cr += glow * 16;
  cg += glow * 54;
  cb += glow * 64;

  // 1px 克制微高光外框
  if (boxDist > -0.055) {
    const rim = clamp01((-ny + 1) * 0.5);
    const blend = 0.22 + rim * 0.26;
    cr = cr * (1 - blend) + 186 * blend;
    cg = cg * (1 - blend) + 236 * blend;
    cb = cb * (1 - blend) + 248 * blend;
  }

  // 外圈声波/黑胶光环
  if (outerRing) {
    const ringGrad = clamp01((nx + 0.7) / 1.4);
    cr = 34 + (94 - 34) * ringGrad;
    cg = 211 + (234 - 211) * ringGrad;
    cb = 238 + (212 - 238) * ringGrad;
  } else if (innerArc) {
    cr = cr * 0.48 + 56 * 0.52;
    cg = cg * 0.48 + 189 * 0.52;
    cb = cb * 0.48 + 248 * 0.52;
  }

  // 居中几何播放三角徽章
  if (inPlayTriangle) {
    const triT = clamp01((ny + 0.32) / 0.64);
    cr = 224 + (103 - 224) * triT * 0.55;
    cg = 247 + (232 - 247) * triT * 0.45;
    cb = 254 + (249 - 254) * triT * 0.35;
  }

  return [Math.round(cr), Math.round(cg), Math.round(cb), 255];
}

/**
 * 渲染抗锯齿摇光音乐品牌图标（4×4 超采样，零外部依赖）。
 */
export function renderAppIconRgba(
  size: number,
  options?: { readonly monochrome?: boolean },
): Uint8Array {
  const monochrome = options?.monochrome === true;
  const rgba = new Uint8Array(size * size * 4);
  const sub = size >= 256 ? 2 : 4;
  const invSub = 1 / sub;
  const invTotal = 1 / (sub * sub);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          const nx = ((x + (sx + 0.5) * invSub) / size) * 2 - 1;
          const ny = ((y + (sy + 0.5) * invSub) / size) * 2 - 1;
          const [r, g, b, a] = sampleAppIconPixel(nx, ny, monochrome);
          sumR += r * a;
          sumG += g * a;
          sumB += b * a;
          sumA += a;
        }
      }

      const avgA = sumA * invTotal;
      const idx = (y * size + x) * 4;
      if (avgA > 0.5) {
        rgba[idx] = Math.round(sumR / sumA);
        rgba[idx + 1] = Math.round(sumG / sumA);
        rgba[idx + 2] = Math.round(sumB / sumA);
        rgba[idx + 3] = Math.round(avgA);
      }
    }
  }

  return rgba;
}

export type ThumbarGlyphKind = 'previous' | 'play' | 'pause' | 'next';

function isInsideThumbarGlyph(kind: ThumbarGlyphKind, nx: number, ny: number): boolean {
  switch (kind) {
    case 'play':
      return pointInTriangle(nx, ny, -0.34, -0.52, -0.34, 0.52, 0.52, 0.0);
    case 'pause': {
      const leftBar = nx >= -0.44 && nx <= -0.14 && ny >= -0.5 && ny <= 0.5;
      const rightBar = nx >= 0.14 && nx <= 0.44 && ny >= -0.5 && ny <= 0.5;
      return leftBar || rightBar;
    }
    case 'previous': {
      const bar = nx >= -0.56 && nx <= -0.34 && ny >= -0.48 && ny <= 0.48;
      const tri = pointInTriangle(nx, ny, 0.52, -0.48, 0.52, 0.48, -0.26, 0.0);
      return bar || tri;
    }
    case 'next': {
      const bar = nx >= 0.34 && nx <= 0.56 && ny >= -0.48 && ny <= 0.48;
      const tri = pointInTriangle(nx, ny, -0.52, -0.48, -0.52, 0.48, 0.26, 0.0);
      return bar || tri;
    }
    default:
      return false;
  }
}

/**
 * 渲染 Windows 任务栏缩略图播控按钮（ThumbarButtons）高清抗锯齿纯白图标（32×32 PNG）。
 */
export function renderThumbarGlyphPng(kind: ThumbarGlyphKind, size = 32): Buffer {
  const rgba = new Uint8Array(size * size * 4);
  const sub = 4;
  const invSub = 1 / sub;
  const invTotal = 1 / (sub * sub);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let hit = 0;
      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          const nx = ((x + (sx + 0.5) * invSub) / size) * 2 - 1;
          const ny = ((y + (sy + 0.5) * invSub) / size) * 2 - 1;
          if (isInsideThumbarGlyph(kind, nx, ny)) {
            hit += 1;
          }
        }
      }
      if (hit > 0) {
        const idx = (y * size + x) * 4;
        rgba[idx] = 242;
        rgba[idx + 1] = 248;
        rgba[idx + 2] = 252;
        rgba[idx + 3] = Math.round(255 * hit * invTotal);
      }
    }
  }

  return encodeRgbaToPng(size, size, rgba);
}
