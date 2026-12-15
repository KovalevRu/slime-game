import { VIEW_HEIGHT, VIEW_WIDTH } from "./types.ts";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Tri3 {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  baseColor: readonly [number, number, number];
  emissive?: number;
}

interface ProjectedTri {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
  depth: number;
  fill: string;
  stroke: string;
}

function sub(p: Vec3, q: Vec3): Vec3 {
  return { x: p.x - q.x, y: p.y - q.y, z: p.z - q.z };
}

function cross(u: Vec3, v: Vec3): Vec3 {
  return {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x,
  };
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function dot(u: Vec3, v: Vec3): number {
  return u.x * v.x + u.y * v.y + u.z * v.z;
}

function rotateY(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.z * s, y: v.y, z: v.x * s + v.z * c };
}

function addBoxTris(
  out: Tri3[],
  cx: number,
  baseY: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  color: readonly [number, number, number],
  emissive = 0,
): void {
  const hw = w / 2;
  const hd = d / 2;
  const topY = baseY + h;
  const v: Vec3[] = [
    { x: cx - hw, y: baseY, z: cz - hd },
    { x: cx + hw, y: baseY, z: cz - hd },
    { x: cx + hw, y: topY, z: cz - hd },
    { x: cx - hw, y: topY, z: cz - hd },
    { x: cx - hw, y: baseY, z: cz + hd },
    { x: cx + hw, y: baseY, z: cz + hd },
    { x: cx + hw, y: topY, z: cz + hd },
    { x: cx - hw, y: topY, z: cz + hd },
  ];
  const faces: [number, number, number, number][] = [
    [0, 1, 2, 3],
    [5, 4, 7, 6],
    [4, 0, 3, 7],
    [1, 5, 6, 2],
    [3, 2, 6, 7],
  ];
  for (const [i0, i1, i2, i3] of faces) {
    out.push({ a: v[i0]!, b: v[i1]!, c: v[i2]!, baseColor: color, emissive });
    out.push({ a: v[i0]!, b: v[i2]!, c: v[i3]!, baseColor: color, emissive });
  }
}

function addPyramidTris(
  out: Tri3[],
  cx: number,
  baseY: number,
  cz: number,
  radius: number,
  height: number,
  sides: number,
  color: readonly [number, number, number],
  emissive = 0,
): void {
  const apex: Vec3 = { x: cx, y: baseY + height, z: cz };
  const ring: Vec3[] = [];
  for (let i = 0; i < sides; i += 1) {
    const a = (i / sides) * Math.PI * 2 + Math.PI / sides;
    ring.push({ x: cx + Math.cos(a) * radius, y: baseY, z: cz + Math.sin(a) * radius });
  }
  for (let i = 0; i < sides; i += 1) {
    const p1 = ring[i]!;
    const p2 = ring[(i + 1) % sides]!;
    out.push({ a: p1, b: p2, c: apex, baseColor: color, emissive });
  }
}

function addOctaCrystal(
  out: Tri3[],
  cx: number,
  cy: number,
  cz: number,
  r: number,
  h: number,
  rot: number,
  color: readonly [number, number, number],
): void {
  const top: Vec3 = { x: cx, y: cy + h, z: cz };
  const bot: Vec3 = { x: cx, y: cy - h, z: cz };
  const pts: Vec3[] = [];
  for (let i = 0; i < 4; i += 1) {
    const a = rot + (i * Math.PI) / 2;
    pts.push({ x: cx + Math.cos(a) * r, y: cy, z: cz + Math.sin(a) * r });
  }
  for (let i = 0; i < 4; i += 1) {
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % 4]!;
    out.push({ a: p1, b: p2, c: top, baseColor: color, emissive: 0.48 });
    out.push({ a: p2, b: p1, c: bot, baseColor: color, emissive: 0.3 });
  }
}

function buildIslandMesh(): Tri3[] {
  const tris: Tri3[] = [];
  const cols = 8;
  const rows = 8;
  const radius = 9.2;
  const grid: Vec3[][] = [];

  for (let gz = 0; gz <= rows; gz += 1) {
    const row: Vec3[] = [];
    for (let gx = 0; gx <= cols; gx += 1) {
      const nx = (gx / cols - 0.5) * 2;
      const nz = (gz / rows - 0.5) * 2;
      const dist = Math.hypot(nx, nz);
      const hill =
        Math.sin(nx * 2.1 + 0.3) * Math.cos(nz * 2.1 - 0.4) * 0.45 +
        (dist < 0.42 ? 0.25 : 0);
      const drop = dist > 0.85 ? -(dist - 0.85) * 3.8 : 0;
      row.push({ x: nx * radius, y: hill + drop, z: nz * radius });
    }
    grid.push(row);
  }

  for (let gz = 0; gz < rows; gz += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const p00 = grid[gz]![gx]!;
      const p10 = grid[gz]![gx + 1]!;
      const p01 = grid[gz + 1]![gx]!;
      const p11 = grid[gz + 1]![gx + 1]!;
      const avgY = (p00.y + p10.y + p01.y + p11.y) / 4;
      const color: readonly [number, number, number] =
        avgY > 0.15
          ? [86, 114, 72]
          : avgY > -0.25
            ? [64, 88, 60]
            : [49, 68, 54];
      tris.push({ a: p00, b: p10, c: p11, baseColor: color });
      tris.push({ a: p00, b: p11, c: p01, baseColor: color });
    }
  }

  // Faceted rocky floating island base under the terrain
  const rockApex: Vec3 = { x: 0, y: -4.8, z: 0 };
  const rimPts: Vec3[] = [];
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    const rr = radius * (i % 2 === 0 ? 1.15 : 1.02);
    rimPts.push({ x: Math.cos(a) * rr, y: -0.55, z: Math.sin(a) * rr });
  }
  for (let i = 0; i < 12; i += 1) {
    const p1 = rimPts[i]!;
    const p2 = rimPts[(i + 1) % 12]!;
    tris.push({ a: p1, b: p2, c: rockApex, baseColor: [56, 52, 46] });
  }

  return tris;
}

const STATIC_ISLAND = buildIslandMesh();
const STAR_SEEDS = Array.from({ length: 64 }, (_, i) => ({
  x: ((Math.sin(i * 127.1) + 1) * 0.5) * VIEW_WIDTH,
  y: ((Math.sin(i * 311.7) + 1) * 0.5) * (VIEW_HEIGHT * 0.72),
  r: 0.8 + (i % 3) * 0.6,
  phase: i * 0.9,
}));

export function renderMenu3dScene(
  ctx: CanvasRenderingContext2D,
  time: number,
  pointerOffset: { x: number; y: number } = { x: 0, y: 0 },
): void {
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_HEIGHT);
  sky.addColorStop(0, "#0d1116");
  sky.addColorStop(0.55, "#151d24");
  sky.addColorStop(1, "#191814");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  const centerScreenX = VIEW_WIDTH * 0.64;
  const centerScreenY = VIEW_HEIGHT * 0.5;

  const glow = ctx.createRadialGradient(
    centerScreenX,
    centerScreenY - 40,
    20,
    centerScreenX,
    centerScreenY - 40,
    470,
  );
  glow.addColorStop(0, "rgba(226, 167, 67, 0.24)");
  glow.addColorStop(0.45, "rgba(78, 134, 158, 0.10)");
  glow.addColorStop(1, "rgba(13, 17, 22, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  for (const star of STAR_SEEDS) {
    const tw = 0.35 + 0.55 * Math.sin(time * 1.4 + star.phase);
    ctx.fillStyle = `rgba(244, 232, 206, ${tw.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tris: Tri3[] = [...STATIC_ISLAND];

  // Central Substation & glowing beacon crystal
  addBoxTris(tris, 0, 0.1, 0, 2.8, 1.8, 2.8, [74, 68, 56]);
  addPyramidTris(tris, 0, 1.9, 0, 2.2, 1.8, 4, [212, 156, 66], 0.22);
  addOctaCrystal(tris, 0, 4.7 + Math.sin(time * 2.2) * 0.25, 0, 0.62, 0.95, time * 1.15, [246, 194, 88]);

  // Diesel generator block + smokestack
  addBoxTris(tris, -4.4, 0.0, -2.0, 2.5, 1.6, 2.2, [104, 82, 62]);
  addBoxTris(tris, -4.9, 1.6, -2.2, 0.55, 1.3, 0.55, [174, 92, 66]);
  addPyramidTris(tris, -4.2, 1.6, -1.9, 1.4, 0.85, 4, [132, 110, 82]);

  // Residential blocks (B1-B2)
  addBoxTris(tris, -3.5, 0.0, 3.8, 2.1, 1.3, 1.8, [142, 86, 68]);
  addPyramidTris(tris, -3.5, 1.3, 3.8, 1.5, 0.95, 4, [186, 114, 78]);
  addBoxTris(tris, -0.6, 0.0, 4.4, 2.0, 1.25, 1.8, [138, 84, 66]);
  addPyramidTris(tris, -0.6, 1.25, 4.4, 1.45, 0.9, 4, [182, 110, 74]);

  // Water pump & purifier station
  addBoxTris(tris, 4.6, 0.0, 2.2, 2.5, 1.25, 2.1, [54, 98, 122], 0.15);
  addPyramidTris(tris, 4.6, 1.25, 2.2, 1.65, 0.8, 6, [88, 154, 182], 0.2);

  // Greenhouse
  addBoxTris(tris, 3.8, 0.0, -2.8, 2.7, 1.1, 2.0, [68, 118, 76], 0.14);
  addPyramidTris(tris, 3.8, 1.1, -2.8, 1.8, 0.9, 4, [122, 188, 116], 0.22);

  // Low-poly wind turbine + rotating blades
  addBoxTris(tris, 5.4, 0.0, -4.8, 0.45, 4.3, 0.45, [184, 190, 186]);
  const hub: Vec3 = { x: 5.4, y: 4.3, z: -4.5 };
  const bladeSpin = time * 2.1;
  for (let b = 0; b < 3; b += 1) {
    const a = bladeSpin + (b * Math.PI * 2) / 3;
    const tip: Vec3 = { x: hub.x + Math.cos(a) * 2.2, y: hub.y + Math.sin(a) * 2.2, z: hub.z + 0.15 };
    const sideA: Vec3 = { x: hub.x + Math.cos(a + 0.26) * 0.42, y: hub.y + Math.sin(a + 0.26) * 0.42, z: hub.z + 0.06 };
    tris.push({ a: hub, b: sideA, c: tip, baseColor: [236, 228, 208], emissive: 0.22 });
  }

  // 4 orbiting optimization crystals above the village
  const orbitNodes: Array<{ pos: Vec3; color: readonly [number, number, number] }> = [
    {
      pos: { x: Math.cos(time * 0.45) * 6.4, y: 3.4 + Math.sin(time * 1.4) * 0.3, z: Math.sin(time * 0.45) * 6.4 },
      color: [236, 174, 72],
    },
    {
      pos: { x: Math.cos(time * 0.45 + 1.57) * 6.4, y: 3.6 + Math.cos(time * 1.2) * 0.3, z: Math.sin(time * 0.45 + 1.57) * 6.4 },
      color: [96, 182, 212],
    },
    {
      pos: { x: Math.cos(time * 0.45 + 3.14) * 6.4, y: 3.3 + Math.sin(time * 1.5 + 1) * 0.3, z: Math.sin(time * 0.45 + 3.14) * 6.4 },
      color: [138, 192, 112],
    },
    {
      pos: { x: Math.cos(time * 0.45 + 4.71) * 6.4, y: 3.7 + Math.cos(time * 1.3 + 2) * 0.3, z: Math.sin(time * 0.45 + 4.71) * 6.4 },
      color: [224, 118, 92],
    },
  ];
  for (let i = 0; i < orbitNodes.length; i += 1) {
    const node = orbitNodes[i]!;
    addOctaCrystal(tris, node.pos.x, node.pos.y, node.pos.z, 0.4, 0.62, time * 1.5 + i, node.color);
  }

  // Elevated aerial camera looking DOWN onto the floating island
  const yaw = time * 0.16 + pointerOffset.x * 0.25;
  const pitch = -0.44 + pointerOffset.y * 0.06;
  const camY = 8.4;
  const camDist = 20.5;
  const fov = 780;
  const sunDir = normalize({ x: 0.55, y: 0.85, z: -0.4 });
  const cPitch = Math.cos(pitch);
  const sPitch = Math.sin(pitch);

  const toCamera = (p: Vec3): Vec3 => {
    const ry = rotateY(p, yaw);
    const dy = ry.y - camY;
    const dz = ry.z + camDist;
    return {
      x: ry.x,
      y: dy * cPitch - dz * sPitch,
      z: dy * sPitch + dz * cPitch,
    };
  };

  const projectCam = (c: Vec3): { sx: number; sy: number } => ({
    sx: centerScreenX + (c.x * fov) / c.z,
    sy: centerScreenY - (c.y * fov) / c.z,
  });

  const projected: ProjectedTri[] = [];
  for (const tri of tris) {
    const ca = toCamera(tri.a);
    const cb = toCamera(tri.b);
    const cc = toCamera(tri.c);
    if (ca.z < 2.2 || cb.z < 2.2 || cc.z < 2.2) continue;

    const sa = projectCam(ca);
    const sb = projectCam(cb);
    const sc = projectCam(cc);

    const normal = normalize(cross(sub(tri.b, tri.a), sub(tri.c, tri.a)));
    const diff = Math.max(0.22, Math.abs(dot(normal, sunDir)) * 0.85 + 0.25);
    const em = tri.emissive ?? 0;
    const lit = Math.min(1.28, diff + em);
    const r = Math.min(255, Math.round(tri.baseColor[0] * lit));
    const g = Math.min(255, Math.round(tri.baseColor[1] * lit));
    const b = Math.min(255, Math.round(tri.baseColor[2] * lit));

    projected.push({
      ax: sa.sx,
      ay: sa.sy,
      bx: sb.sx,
      by: sb.sy,
      cx: sc.sx,
      cy: sc.sy,
      depth: (ca.z + cb.z + cc.z) / 3,
      fill: `rgb(${r}, ${g}, ${b})`,
      stroke: `rgba(${Math.min(255, r + 24)}, ${Math.min(255, g + 24)}, ${Math.min(255, b + 24)}, 0.42)`,
    });
  }

  projected.sort((l, r) => r.depth - l.depth);
  for (const t of projected) {
    ctx.beginPath();
    ctx.moveTo(t.ax, t.ay);
    ctx.lineTo(t.bx, t.by);
    ctx.lineTo(t.cx, t.cy);
    ctx.closePath();
    ctx.fillStyle = t.fill;
    ctx.fill();
    ctx.strokeStyle = t.stroke;
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }

  // Energy arcs from central crystal to orbiting method gems
  const centerCam = toCamera({ x: 0, y: 4.5, z: 0 });
  const centerProj = projectCam(centerCam);
  for (let i = 0; i < orbitNodes.length; i += 1) {
    const node = orbitNodes[i]!;
    const npCam = toCamera(node.pos);
    if (npCam.z < 2.2) continue;
    const np = projectCam(npCam);
    const [cr, cg, cb] = node.color;
    ctx.save();
    ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, 0.55)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerProj.sx, centerProj.sy);
    ctx.lineTo(np.sx, np.sy);
    ctx.stroke();

    const pulseT = (time * 0.75 + i * 0.25) % 1;
    const px = centerProj.sx + (np.sx - centerProj.sx) * pulseT;
    const py = centerProj.sy + (np.sy - centerProj.sy) * pulseT;
    ctx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
    ctx.beginPath();
    ctx.arc(px, py, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
