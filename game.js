/* ==========================================================================
   LAST SLEIGH
   A small Christmas-Eve flight game. Everything you see is generated in code:
   geometry, colours, textures, particles and sound. No external assets.
   ========================================================================== */
(function () {
'use strict';

const T = window.THREE;
if (!T) {
  document.body.insertAdjacentHTML('beforeend', '<p style="position:fixed;inset:0;display:grid;place-items:center;color:#fff;font:16px sans-serif">Three.js could not be loaded. Check your connection and reload.</p>');
  return;
}
/* Phones and tablets (a coarse pointer) get a lighter world: fewer triangles and a shorter view. Desktop is untouched. */
const PHONE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

/* --------------------------------------------------------------------------
   0. Config & small utilities
   -------------------------------------------------------------------------- */
const GAME = {
  DURATION: 240,        // seconds from take-off to sunrise
  HOUSES: 40,
  BELLS: 50,
  CRUISE: 25,           // m/s
  BOOST: 47,
  BOOST_TIME: 1.5,
  BOOST_COOLDOWN: 3.0,
  GRAVITY: 17,
  PRESENT_INHERIT: 1.6, // presents are tossed forward, so they come down ahead of the sleigh, in view of the chase camera
  PRESENT_DRAG: 0.04
};

/* The public address of the game, used by the "Share on X" button on the end screen.
   Leave it empty to share whatever address the page is served from; set it to the real address
   (for example 'https://example.com/last-sleigh/') once the game is published. */
const GAME_URL = 'https://cranefomo.github.io/last-sleigh/';

/* ---- The loading screen: the start-up code fills the bar in as the world is built ---- */
const LOAD = { el: document.getElementById('loading'), bar: document.getElementById('loadbar'), note: document.getElementById('loadnote') };
function loadSet(k, text) {
  if (LOAD.bar) LOAD.bar.style.width = Math.round(Math.max(0, Math.min(1, k)) * 100) + '%';
  if (LOAD.note && text) LOAD.note.textContent = text;
}
function loadDone() {
  if (!LOAD.el) return;
  LOAD.el.classList.add('done');
  setTimeout(() => { LOAD.el.style.display = 'none'; }, 900);
}

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const sat = (x) => clamp(x, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
const fract = (x) => x - Math.floor(x);
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261224);
const rr = (a, b) => a + (b - a) * rng();

/* Integer-lattice value noise (deterministic, no tables). */
function hash2(ix, iz) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z, oct) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x, z); n += a; x = x * 2.03 + 17.1; z = z * 2.03 - 9.7; a *= 0.5; }
  return s / n;
}
function ridge(x, z, oct) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { const v = 1 - Math.abs(vnoise(x, z) * 2 - 1); s += a * v * v; n += a; x = x * 2.07 + 5.3; z = z * 2.07 - 3.1; a *= 0.5; }
  return s / n;
}
/* Periodic value noise for tileable textures (u,v in [0,1)). */
function pnoise(x, y, period, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % period) + period) % period, x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period, y1 = (y0 + 1) % period;
  const a = hash2(x0 + seed * 131, y0 + seed * 17), b = hash2(x1 + seed * 131, y0 + seed * 17);
  const c = hash2(x0 + seed * 131, y1 + seed * 17), d = hash2(x1 + seed * 131, y1 + seed * 17);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function pfbm(u, v, basePeriod, oct, seed) {
  let s = 0, a = 0.5, n = 0, p = basePeriod;
  for (let i = 0; i < oct; i++) { s += a * pnoise(u * p, v * p, p, seed + i * 7); n += a; a *= 0.5; p *= 2; }
  return s / n;
}

/* Colours: hex (sRGB) -> linear [r,g,b], which is what shaders and vertex colours want. */
function lin(hex) { const c = new T.Color(hex); return [c.r, c.g, c.b]; }
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

/* Piecewise cubic (Catmull-Rom style) interpolation through [t, value] keys. */
function hermite(keys, t) {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const k0 = keys[i], k1 = keys[i + 1];
  const h = k1[0] - k0[0], u = (t - k0[0]) / h;
  const m0 = i > 0 ? (k1[1] - keys[i - 1][1]) / (k1[0] - keys[i - 1][0]) : (k1[1] - k0[1]) / h;
  const m1 = i < n - 2 ? (keys[i + 2][1] - k0[1]) / (keys[i + 2][0] - k0[0]) : (k1[1] - k0[1]) / h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * k0[1] + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * k1[1] + (u3 - u2) * h * m1;
}

/* Distance from point to a polyline; also returns the parameter along it. */
function distToPolyline(pts, x, z) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = sat(t);
    const px = ax + dx * t - x, pz = az + dz * t - z;
    const d = px * px + pz * pz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/* --------------------------------------------------------------------------
   1. Geometry toolkit
   Everything in the game is assembled from a handful of primitives with a
   per-vertex colour, an emissive amount and a "tint slot" (so one instanced
   house mesh can wear many different paint colours).
   -------------------------------------------------------------------------- */
const _e = new T.Euler(), _q = new T.Quaternion(), _s = new T.Vector3(), _p = new T.Vector3();
/* Compose a transform: position, rotation (YXZ order), scale. */
function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new T.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(sx, sy, sz));
}

function roundedBox(w, h, d, r, n = 1) {
  const seg = 2 * n + 1;
  const g = new T.BoxGeometry(w, h, d, seg, seg, seg);
  const H = [w / 2, h / 2, d / 2];
  r = Math.min(r, H[0], H[1], H[2]);
  const pos = g.attributes.position, nor = g.attributes.normal;
  const remap = (v, Hh) => {
    const idx = Math.round((v / Hh + 1) * 0.5 * seg);
    /* the first n rings round the -edge and the last n the +edge; the two inner rings bound the flat face */
    const k = idx <= n ? n - idx : idx - n - 1;
    const th = (k / n) * Math.PI * 0.5;
    return (idx <= n ? -1 : 1) * (Hh - r + r * Math.sin(th));
  };
  for (let i = 0; i < pos.count; i++) {
    const v = [remap(pos.getX(i), H[0]), remap(pos.getY(i), H[1]), remap(pos.getZ(i), H[2])];
    const inner = [clamp(v[0], -(H[0] - r), H[0] - r), clamp(v[1], -(H[1] - r), H[1] - r), clamp(v[2], -(H[2] - r), H[2] - r)];
    let dx = v[0] - inner[0], dy = v[1] - inner[1], dz = v[2] - inner[2];
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-6) {
      dx /= len; dy /= len; dz /= len;
      pos.setXYZ(i, inner[0] + dx * r, inner[1] + dy * r, inner[2] + dz * r);
      nor.setXYZ(i, dx, dy, dz);
    } else pos.setXYZ(i, v[0], v[1], v[2]);
  }
  return g;
}

/* Phones build every curved part with half the segments (and plain boxes instead of rounded ones); desktop keeps the full detail. */
const segN = (n, min) => (PHONE ? Math.max(min, Math.round(n * 0.5)) : n);
const G = {
  box: (w, h, d) => new T.BoxGeometry(w, h, d),
  rbox: (w, h, d, r, n = 1) => (PHONE ? new T.BoxGeometry(w, h, d) : roundedBox(w, h, d, r, n)),
  sph: (r, ws = 14, hs = 10) => new T.SphereGeometry(r, segN(ws, 6), segN(hs, 4)),
  cyl: (rt, rb, h, seg = 12, open = false) => new T.CylinderGeometry(rt, rb, h, segN(seg, 5), 1, open),
  cone: (r, h, seg = 12, open = false) => new T.ConeGeometry(r, h, segN(seg, 5), 1, open),
  cap: (r, len, seg = 10) => new T.CapsuleGeometry(r, len, PHONE ? 2 : 4, segN(seg, 5)),
  tor: (R, r, rs = 8, ts = 18, arc = TAU) => new T.TorusGeometry(R, r, segN(rs, 4), segN(ts, 6), arc),
  ico: (r, detail = 1) => new T.IcosahedronGeometry(r, PHONE ? Math.min(detail, 1) : detail),
  lathe: (pts, seg = 16) => new T.LatheGeometry(pts.map((p) => new T.Vector2(p[0], p[1])), segN(seg, 6)),
  plane: (w, h) => new T.PlaneGeometry(w, h),
  /* Smooth tube through points. */
  tube: (pts, r, ts = 24, rs = 6, closed = false) =>
    new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(p[0], p[1], p[2])), closed, 'centripetal'), segN(ts, 8), r, segN(rs, 4), closed)
};

/* Flat-shaded geometry from a list of triangles (each a flat array of xyz). */
function flatGeo(tris) {
  const pos = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) { pos[i * 3] = tris[i][0]; pos[i * 3 + 1] = tris[i][1]; pos[i * 3 + 2] = tris[i][2]; }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
const quadTris = (a, b, c, d) => [a, b, c, a, c, d];
/* Triangular prism: triangle (base w, height h) in XY, extruded d along Z, base at y=0. */
function prism(w, h, d) {
  const hw = w / 2, hd = d / 2;
  const A = [-hw, 0, hd], B = [hw, 0, hd], Cc = [0, h, hd], D = [-hw, 0, -hd], E = [hw, 0, -hd], F = [0, h, -hd];
  return flatGeo([].concat(
    [A, B, Cc], [E, D, F],
    quadTris(A, Cc, F, D), quadTris(B, E, F, Cc), quadTris(A, D, E, B)
  ));
}
/* Extrude a 2D outline [[x,y],...] (optionally with holes) along +Z by depth. */
function extrude(outline, depth, holes = [], curveSegments = 10) {
  const shape = new T.Shape(outline.map((p) => new T.Vector2(p[0], p[1])));
  for (const h of holes) shape.holes.push(new T.Path(h.map((p) => new T.Vector2(p[0], p[1]))));
  return new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments });
}

/* Sweep a closed 2D profile [[u,v],...] along a 3D path. The frame is built from a
   reference vector, so planar paths (runners, rails) keep a stable orientation. */
function sweep(points, profile, opts = {}) {
  const n = points.length, m = profile.length;
  const P = points.map((p) => new T.Vector3(p[0], p[1], p[2]));
  const ref = new T.Vector3(opts.ref ? opts.ref[0] : 0, opts.ref ? opts.ref[1] : 1, opts.ref ? opts.ref[2] : 0).normalize();
  const pos = [], idx = [];
  const scale = opts.scale || (() => 1);
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
    const Tn = b.clone().sub(a).normalize();
    const N = ref.clone().sub(Tn.clone().multiplyScalar(ref.dot(Tn))).normalize();
    const B = new T.Vector3().crossVectors(Tn, N);
    const k = scale(i / (n - 1));
    for (let j = 0; j < m; j++) {
      const u = profile[j][0] * k, v = profile[j][1] * k;
      pos.push(P[i].x + N.x * u + B.x * v, P[i].y + N.y * u + B.y * v, P[i].z + N.z * u + B.z * v);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * m + j, b = i * m + (j + 1) % m, c = (i + 1) * m + (j + 1) % m, d = (i + 1) * m + j;
      idx.push(a, b, c, a, c, d);
    }
  }
  if (opts.caps !== false) {
    for (const end of [0, n - 1]) {
      const base = pos.length / 3;
      for (let j = 0; j < m; j++) pos.push(pos[(end * m + j) * 3], pos[(end * m + j) * 3 + 1], pos[(end * m + j) * 3 + 2]);
      for (let j = 1; j < m - 1; j++) {
        if (end === 0) idx.push(base, base + j + 1, base + j); else idx.push(base, base + j, base + j + 1);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/* Regular polygon profile (for tubes/rails), optionally squashed. */
function ngon(sides, rx, ry = rx, rot = 0) {
  const out = [];
  for (let i = 0; i < sides; i++) { const a = rot + (i / sides) * TAU; out.push([Math.cos(a) * rx, Math.sin(a) * ry]); }
  return out;
}
/* Sample a smooth curve through points (for use with sweep). */
function smoothPath(pts, n) {
  const c = new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(p[0], p[1], p[2])), false, 'centripetal');
  return c.getSpacedPoints(n).map((v) => [v.x, v.y, v.z]);
}

/* Loft a surface through rows of points (all rows the same length). */
function loft(rows, opts = {}) {
  const n = rows.length, m = rows[0].length;
  const pos = [], idx = [];
  for (const r of rows) for (const p of r) pos.push(p[0], p[1], p[2]);
  const mu = opts.closed ? m : m - 1;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < mu; j++) {
      const a = i * m + j, b = i * m + (j + 1) % m, c = (i + 1) * m + (j + 1) % m, d = (i + 1) * m + j;
      if (opts.flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
    }
  }
  if (opts.capStart) {
    const base = pos.length / 3;
    const r = rows[0];
    let cx = 0, cy = 0, cz = 0;
    for (const p of r) { cx += p[0]; cy += p[1]; cz += p[2]; }
    pos.push(cx / m, cy / m, cz / m);
    for (const p of r) pos.push(p[0], p[1], p[2]);
    for (let j = 0; j < m - 1; j++) { if (opts.flip) idx.push(base, base + 1 + j, base + 2 + j); else idx.push(base, base + 2 + j, base + 1 + j); }
  }
  if (opts.capEnd) {
    const base = pos.length / 3;
    const r = rows[n - 1];
    let cx = 0, cy = 0, cz = 0;
    for (const p of r) { cx += p[0]; cy += p[1]; cz += p[2]; }
    pos.push(cx / m, cy / m, cz / m);
    for (const p of r) pos.push(p[0], p[1], p[2]);
    for (let j = 0; j < m - 1; j++) { if (opts.flip) idx.push(base, base + 2 + j, base + 1 + j); else idx.push(base, base + 1 + j, base + 2 + j); }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const NOFX = [0, 0];
class GeoBuilder {
  constructor() { this.p = []; this.n = []; this.c = []; this.f = []; this.i = []; this.count = 0; }
  /* geo: BufferGeometry; color: [r,g,b] or fn(x,y,z,nx,ny,nz) in the part's local space;
     m: Matrix4; fx: [emissive, tintSlot] or fn(x,y,z). */
  add(geo, color, m, fx) {
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    const nm = m ? new T.Matrix3().getNormalMatrix(m) : null;
    const v = new T.Vector3(), nn = new T.Vector3();
    const base = this.count;
    const cf = typeof color === 'function', ff = typeof fx === 'function';
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i); nn.fromBufferAttribute(nor, i);
      const lx = v.x, ly = v.y, lz = v.z, lnx = nn.x, lny = nn.y, lnz = nn.z;
      if (m) { v.applyMatrix4(m); nn.applyMatrix3(nm).normalize(); }
      this.p.push(v.x, v.y, v.z); this.n.push(nn.x, nn.y, nn.z);
      const c = cf ? color(lx, ly, lz, lnx, lny, lnz) : color;
      this.c.push(c[0], c[1], c[2]);
      const f = ff ? fx(lx, ly, lz) : (fx || NOFX);
      this.f.push(f[0], f[1]);
    }
    if (geo.index) { const ix = geo.index; for (let i = 0; i < ix.count; i++) this.i.push(base + ix.getX(i)); }
    else for (let i = 0; i < pos.count; i++) this.i.push(base + i);
    this.count += pos.count;
    geo.dispose();
    return this;
  }
  build() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aColor', new T.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aFx', new T.Float32BufferAttribute(this.f, 2));
    g.setIndex(this.count > 65535 ? new T.Uint32BufferAttribute(this.i, 1) : new T.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/* Tileable brush-noise texture used for painterly shading, smoke and ice. */
function makeNoiseTexture(size) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, o = (y * size + x) * 4;
      data[o] = 255 * pfbm(u, v, 4, 4, 1);
      data[o + 1] = 255 * pfbm(u, v, 16, 4, 2);
      data[o + 2] = 255 * pnoise(u * 64, v * 64, 64, 3);
      data[o + 3] = 255 * pfbm(u, v, 8, 3, 4);
    }
  }
  const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/* --------------------------------------------------------------------------
   2. Shaders & materials
   One "painted" material lights almost everything: a soft two-step ramp from the
   moon (and later the sun), cool sky/bounce ambient, warm point lights, a rim
   glow, and brush noise that wobbles the light/shadow edge like a paint stroke.
   -------------------------------------------------------------------------- */
const U = {
  uTime: { value: 0 },
  uDawn: { value: 0 },
  uMoonDir: { value: new T.Vector3(-0.778, 0.438, -0.449).normalize() },
  uSunDir: { value: new T.Vector3(0.935, 0.085, 0.345).normalize() },
  uSkyTop: { value: new T.Color() },
  uSkyMid: { value: new T.Color() },
  uSkyHor: { value: new T.Color() },
  uSunGlow: { value: new T.Color() },
  uAmbSky: { value: new T.Color() },
  uAmbGround: { value: new T.Color() },
  uMoonCol: { value: new T.Color() },
  uSunCol: { value: new T.Color() },
  uRimCol: { value: new T.Color() },
  uFogDensity: { value: 0.0019 },
  uNoise: { value: null },
  uEmissive: { value: 1 },
  uPL: { value: [] },
  uPLCol: { value: [] },
  uSpot: { value: new T.Vector4(0, 0, 1, 0) },      /* x, z, radius, strength: a pool of light that travels with the sleigh */
  uSpotCol: { value: new T.Color(0, 0, 0) }
};
for (let i = 0; i < 6; i++) { U.uPL.value.push(new T.Vector4(0, -9999, 0, 1)); U.uPLCol.value.push(new T.Color(0, 0, 0)); }

const GLSL_COMMON = /* glsl */`
uniform float uTime;
uniform float uDawn;
uniform vec3 uMoonDir;
uniform vec3 uSunDir;
uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyHor;
uniform vec3 uSunGlow;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uMoonCol;
uniform vec3 uSunCol;
uniform vec3 uRimCol;
uniform float uFogDensity;
uniform sampler2D uNoise;
uniform float uEmissive;
uniform vec4 uPL[6];
uniform vec3 uPLCol[6];
uniform vec4 uSpot;
uniform vec3 uSpotCol;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

/* Sky colour for a direction: the shared gradient behind the dome, the fog and the ice. */
vec3 skyGradient(vec3 d) {
  float y = d.y;
  float t = clamp(y, 0.0, 1.0);
  vec3 c = mix(uSkyHor, uSkyMid, smoothstep(0.0, 0.3, t));
  c = mix(c, uSkyTop, smoothstep(0.22, 0.9, t));
  vec2 h = d.xz / max(length(d.xz), 1e-4);
  vec2 s = normalize(uSunDir.xz);
  float az = max(dot(h, s), 0.0);
  float glow = pow(az, 2.5) * exp(-max(y, 0.0) * 4.5);
  c += uSunGlow * glow;
  float anti = pow(max(-dot(h, s), 0.0), 2.0) * exp(-max(y, 0.0) * 6.0);
  c += uSunGlow * vec3(0.32, 0.2, 0.5) * anti * 0.22;
  c = mix(c, uSkyHor * 0.8, smoothstep(0.0, -0.3, y));
  return c;
}

vec3 fogColorFor(vec3 dir) {
  return skyGradient(normalize(vec3(dir.x, 0.04 + abs(dir.y) * 0.25, dir.z)));
}
float fogAmount(vec3 wpos) {
  float dist = length(wpos - cameraPosition);
  float hgt = smoothstep(-10.0, 140.0, wpos.y);
  float dd = dist * uFogDensity * mix(1.25, 0.8, hgt);
  return 1.0 - exp(-pow(dd, 1.6));
}
vec3 applyFog(vec3 col, vec3 wpos) {
  vec3 v = wpos - cameraPosition;
  return mix(col, fogColorFor(v / max(length(v), 1e-3)), fogAmount(wpos));
}

vec3 paintLight(vec3 N, vec3 wpos, vec3 V, float brush, float occ, float keyOcc, float fillK) {
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5);
  float km = dot(N, uMoonDir) + (brush - 0.5) * 0.5;
  float key = smoothstep(-0.2, 0.2, km) * 0.6 + smoothstep(0.3, 0.7, km) * 0.4;
  float ks = dot(N, uSunDir) + (brush - 0.5) * 0.45;
  float sun = smoothstep(-0.15, 0.45, ks);
  vec3 light = amb * occ + (uMoonCol * key + uSunCol * sun) * keyOcc;
  for (int i = 0; i < 6; i++) {
    vec3 L = uPL[i].xyz - wpos;
    float d2 = dot(L, L);
    float r = uPL[i].w;
    float att = clamp(1.0 - d2 / (r * r), 0.0, 1.0);
    att *= att;
    if (i == 0 || i == 1) att *= fillK;   /* light 0 is the lantern and light 1 the camera-side fill: neither is added to the moonlight on bare snow or ice; the lantern falls as a pool instead (lanternPool) */
    float nl = smoothstep(-0.3, 0.5, dot(N, L) * inversesqrt(d2 + 1e-3));
    light += uPLCol[i] * (att * nl);
  }
  /* the red nose: a soft pool of light on whatever lies beneath the lead reindeer */
  vec2 sd = wpos.xz - uSpot.xy;
  float sa = exp(-dot(sd, sd) / (uSpot.z * uSpot.z)) * uSpot.w * clamp(N.y * 0.8 + 0.4, 0.0, 1.0);
  light = light * (1.0 - 0.6 * sa) + uSpotCol * sa;
  return light;
}
vec3 rimLight(vec3 N, vec3 V, float occ) {
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  return uRimCol * fres * (0.35 + 0.65 * clamp(N.y * 0.5 + 0.6, 0.0, 1.0)) * occ;
}
/* The sleigh's lantern on bare snow and ice: a small soft golden pool that takes over from the cool moonlight, exactly as the lamps' pools do, so it reads gold rather than white */
vec3 lanternPool(vec3 wpos, vec3 N) {
  vec3 L = uPL[0].xyz - wpos;
  float d2 = dot(L, L);
  float k = clamp(1.0 - d2 / 56.25, 0.0, 1.0);   /* 7.5 m: the glow only shows when the sleigh skims the snow */
  k *= k * smoothstep(-0.3, 0.5, dot(N, L) * inversesqrt(d2 + 1e-3));
  return vec3(1.0, 0.38, 0.04) * (k * 1.5 * uPLCol[0].r);
}
vec3 snowLitUp(vec3 wpos, vec3 V) {
  vec3 light = paintLight(vec3(0.0, 1.0, 0.0), wpos, V, 0.5, 1.0, 1.0, 0.0);
  vec3 lp = lanternPool(wpos, vec3(0.0, 1.0, 0.0));
  return light * (1.0 - 0.75 * clamp(max(lp.r, max(lp.g, lp.b)), 0.0, 1.0)) + lp;
}
`;

const PAINT_VERT = /* glsl */`
attribute vec3 aColor;
attribute vec2 aFx;
#ifdef TINTS
attribute vec3 aTintA;
attribute vec3 aTintB;
attribute float aSeed;
varying float vSeed;
#endif
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying vec3 vO;
varying vec2 vFx;
#ifdef USE_SKINNING
uniform mat4 bindMatrix;
uniform mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;
mat4 getBoneMatrix(const in float i) {
  int size = textureSize(boneTexture, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  vec4 v1 = texelFetch(boneTexture, ivec2(x, y), 0);
  vec4 v2 = texelFetch(boneTexture, ivec2(x + 1, y), 0);
  vec4 v3 = texelFetch(boneTexture, ivec2(x + 2, y), 0);
  vec4 v4 = texelFetch(boneTexture, ivec2(x + 3, y), 0);
  return mat4(v1, v2, v3, v4);
}
#endif
void main() {
  #ifdef USE_INSTANCING
    mat4 m = modelMatrix * instanceMatrix;
  #else
    mat4 m = modelMatrix;
  #endif
  vec3 sp = position;
  vec3 sn = normal;
  #ifdef USE_SKINNING
    mat4 skin = getBoneMatrix(skinIndex.x) * skinWeight.x + getBoneMatrix(skinIndex.y) * skinWeight.y
      + getBoneMatrix(skinIndex.z) * skinWeight.z + getBoneMatrix(skinIndex.w) * skinWeight.w;
    skin = bindMatrixInverse * skin * bindMatrix;
    sp = (skin * vec4(sp, 1.0)).xyz;
    sn = mat3(skin) * sn;
  #endif
  vec4 wp = m * vec4(sp, 1.0);
  vW = wp.xyz;
  vO = position;
  vec3 s2 = vec3(dot(m[0].xyz, m[0].xyz), dot(m[1].xyz, m[1].xyz), dot(m[2].xyz, m[2].xyz));
  vN = normalize(mat3(m) * (sn / s2));
  vec3 col = aColor;
  #ifdef TINTS
    float mask = aFx.y;
    float m1 = step(0.5, mask) * step(mask, 1.5);
    float m2 = step(1.5, mask);
    col *= mix(vec3(1.0), aTintA, m1) * mix(vec3(1.0), aTintB, m2);
    /* slot 3 is skin: one of three tones, chosen by the instance seed */
    float sk = fract(aSeed * 5.7);
    vec3 skin = sk < 0.4 ? vec3(0.89, 0.55, 0.35) : (sk < 0.75 ? vec3(0.6, 0.36, 0.22) : vec3(0.3, 0.18, 0.12));
    col *= mix(vec3(1.0), skin, step(2.5, mask));
    vSeed = aSeed;
  #endif
  vColor = col;
  vFx = aFx;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PAINT_FRAG = GLSL_COMMON + /* glsl */`
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying vec3 vO;
varying vec2 vFx;
#ifdef TINTS
varying float vSeed;
#endif
uniform float uNoiseScale;
#ifdef TERRAIN
uniform sampler2D uLightmap;
uniform vec2 uLmScale;
uniform vec3 uSnowCol;
uniform vec3 uRockCol;
uniform sampler2D uPools;
#endif
void main() {
  vec3 N = normalize(vN);
  #ifdef DOUBLE_SIDED
    if (!gl_FrontFacing) N = -N;
  #endif
  vec3 V = normalize(cameraPosition - vW);
  #ifdef OBJ_NOISE
    vec3 np = vO * uNoiseScale;
  #else
    vec3 np = vW * uNoiseScale;
  #endif
  vec2 nuv = np.xz + np.y * vec2(0.61, 0.37);
  float brush = texture2D(uNoise, nuv).r * 0.62 + texture2D(uNoise, nuv * 3.3 + 0.31).g * 0.38;
  vec3 albedo = vColor * (0.88 + 0.24 * brush);
  float occ = 1.0;
  float keyOcc = 1.0;
  #ifdef TERRAIN
    vec2 lmUv = vW.xz * uLmScale + 0.5;
    vec4 lm = texture2D(uLightmap, lmUv);
    float slope = 1.0 - N.y;
    float rock = smoothstep(0.40, 0.60, slope + (brush - 0.5) * 0.3);
    vec3 snow = uSnowCol * mix(vec3(1.0), vec3(0.84, 0.88, 0.96), lm.b);
    albedo = mix(snow, uRockCol * (0.7 + 0.6 * brush), rock);
    float shore = 1.0 - smoothstep(0.0, 1.2, vW.y);
    keyOcc = mix(lm.r, 1.0, rock * 0.5);
    occ = mix(0.82, 1.0, keyOcc);
    vec3 pool = texture2D(uPools, lmUv).rgb * (1.0 - rock * 0.6) * 1.5 + lanternPool(vW, N) * (1.0 - rock * 0.6);
    float glintMask = (1.0 - rock) * (1.0 - shore) * (1.0 - lm.b * 0.7);
  #endif
  #ifdef TERRAIN
    float fillK = 0.0;
  #else
    float fillK = 1.0;
  #endif
  vec3 light = paintLight(N, vW, V, brush, occ, keyOcc, fillK);
  #ifdef TERRAIN
    /* coloured light takes over from the cool moonlight where it falls, so the pools read as gold or red rather than white */
    light = light * (1.0 - 0.75 * clamp(max(pool.r, max(pool.g, pool.b)), 0.0, 1.0)) + pool;
  #endif
  vec3 c = albedo * light + rimLight(N, V, occ);
  #ifdef DEER
    /* fur: a soft sheen at grazing angles, so the outline glows against the sky */
    float furRim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.4);
    c += (uRimCol * 0.9 + uAmbSky * 0.06) * furRim * (0.45 + 0.55 * clamp(N.y * 0.5 + 0.6, 0.0, 1.0));
  #endif
  #ifdef GLOSS
    /* eyes: a hard highlight from the moon and a soft one from the sky */
    c += uMoonCol * pow(max(dot(N, normalize(V + uMoonDir)), 0.0), 70.0) * 2.2
      + (uAmbSky + 0.2) * pow(max(dot(N, normalize(V + vec3(0.0, 1.0, 0.0))), 0.0), 26.0) * 0.5;
  #endif
  #ifdef TERRAIN
    vec3 Hs = normalize(V + uMoonDir);
    float sp = pow(max(dot(N, Hs), 0.0), 18.0);
    float gl = step(0.90, texture2D(uNoise, vW.xz * 1.9).b) * step(0.55, texture2D(uNoise, vW.xz * 0.23 + 0.5).a);
    c += uMoonCol * sp * gl * glintMask * 3.0;
    /* snow crystals: each cell of a fine grid flashes now and then, and takes the colour of whatever light falls on it */
    vec2 sc = vW.xz * 5.0;
    float sh = hash12(floor(sc));
    float tw = pow(0.5 + 0.5 * sin(uTime * (1.5 + sh * 6.0) + sh * 90.0 + dot(V.xz, vec2(9.0, 7.0))), 12.0);
    float spark = step(0.88, sh) * smoothstep(0.4, 0.06, length(fract(sc) - 0.5)) * tw * (1.0 - smoothstep(45.0, 150.0, length(cameraPosition - vW))) * glintMask;
    c += (uMoonCol * 1.3 + pool * 2.6 + vec3(0.09, 0.11, 0.2)) * spark * 2.4;
    c = mix(c, uSnowCol * snowLitUp(vW, V), shore);
  #endif
  float em = vFx.x;
  #ifdef TINTS
    em *= 0.84 + 0.16 * sin(uTime * 1.7 + vSeed * 37.0);
  #endif
  c += vColor * em * uEmissive;
  c = applyFog(c, vW);
  gl_FragColor = vec4(c, 1.0);
}
`;

const TERRAIN_U = {
  uLightmap: { value: null },
  uLmScale: { value: new T.Vector2(1 / 1040, 1 / 1040) },
  uSnowCol: { value: new T.Color(0xeef2fb) },
  uRockCol: { value: new T.Color(0x4a5673) },
  uPools: { value: null }
};

function paintMaterial(opts = {}) {
  const defines = {};
  if (opts.tints) defines.TINTS = '';
  if (opts.terrain) defines.TERRAIN = '';
  if (opts.objNoise) defines.OBJ_NOISE = '';
  if (opts.doubleSided) defines.DOUBLE_SIDED = '';
  if (opts.deer) defines.DEER = '';
  if (opts.gloss) defines.GLOSS = '';
  const uniforms = Object.assign({}, U, { uNoiseScale: { value: opts.noiseScale || 0.085 } });
  if (opts.terrain) Object.assign(uniforms, TERRAIN_U);
  return new T.ShaderMaterial({
    uniforms, defines,
    vertexShader: PAINT_VERT,
    fragmentShader: PAINT_FRAG,
    side: opts.doubleSided ? T.DoubleSide : T.FrontSide
  });
}

/* Small emissive bulbs (string lights, ornaments): instanced, twinkling, HDR so they bloom. */
function bulbMaterial(gain, minSize) {
  return new T.ShaderMaterial({
    uniforms: Object.assign({}, U, { uGain: { value: gain || 3.2 }, uMinSize: { value: minSize || 0 } }),
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute vec3 aTint;
      attribute float aPhase;
      attribute vec2 aBlink;     /* x: pattern (0 twinkle, 1 ripple, 2 chase, 3 sparkle, 4 alternate, 5 colours take turns), y: place in the pattern */
      uniform float uMinSize;
      varying vec3 vCol;
      varying vec3 vW;
      void main() {
        vec3 c = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        vec3 off = position * length(instanceMatrix[0].xyz);
        /* a bulb never shrinks below a couple of pixels, so a string still reads as a string from the air */
        float k = max(1.0, length(cameraPosition - c) * uMinSize / max(length(off), 1e-4));
        vec4 wp = vec4(c + off * k, 1.0);
        vW = wp.xyz;
        float ph = aPhase * 6.2831;
        float tw;
        if (aBlink.x < 0.5) tw = 0.78 + 0.22 * sin(uTime * 2.6 + ph);
        else if (aBlink.x < 1.5) tw = 0.2 + 0.8 * smoothstep(-0.25, 0.25, sin(uTime * 2.4 + aBlink.y * 1.3));
        else if (aBlink.x < 2.5) tw = 0.28 + 0.95 * pow(0.5 + 0.5 * sin(uTime * 3.4 - aBlink.y * 0.8), 6.0);
        else if (aBlink.x < 3.5) tw = 0.18 + 1.5 * pow(0.5 + 0.5 * sin(uTime * (6.0 + aPhase * 10.0) + ph), 10.0);
        else if (aBlink.x < 4.5) tw = 0.26 + 0.95 * smoothstep(-0.15, 0.15, sin(uTime * 2.6 + floor(aBlink.y + 0.5) * 3.14159));
        else tw = 0.26 + 0.95 * smoothstep(-0.3, 0.3, sin(uTime * 2.0 + mod(floor(aBlink.y + 0.5), 4.0) * 1.5708));
        vCol = aTint * tw;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: GLSL_COMMON + /* glsl */`
      uniform float uGain;
      varying vec3 vCol;
      varying vec3 vW;
      void main() {
        gl_FragColor = vec4(applyFog(vCol * uGain, vW), 1.0);
      }
    `
  });
}

/* Soft additive halos around lights (billboards). */
const GLOW_VERT = GLSL_COMMON + /* glsl */`
attribute vec4 aPos;
attribute vec4 aCol;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  vec3 c = aPos.xyz;
  vec3 toCam = cameraPosition - c;
  float dist = length(toCam);
  c += toCam / dist * min(1.0, aPos.w * 0.3);
  vec4 mv = viewMatrix * vec4(c, 1.0);
  float size = max(aPos.w, dist * 0.007);
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy * 2.0;
  vCol = aCol.rgb * (0.86 + 0.14 * sin(uTime * 3.1 + aCol.a * 50.0)) * exp(-pow(dist * uFogDensity, 1.6) * 1.4);
}
`;
const GLOW_FRAG = /* glsl */`
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float r2 = dot(vUv, vUv);
  float a = exp(-r2 * 5.5) * 0.55 + exp(-r2 * 30.0) * 0.6;
  a *= smoothstep(1.0, 0.55, sqrt(r2));
  gl_FragColor = vec4(vCol * a, 1.0);
}
`;
function glowMaterial() {
  return new T.ShaderMaterial({
    uniforms: U, vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending
  });
}

/* Volumetric light cones (street lamps, the lighthouse beam). */
function coneMaterial(color, intensity, groundFade) {
  return new T.ShaderMaterial({
    uniforms: Object.assign({}, U, { uColor: { value: new T.Color(color) }, uIntensity: { value: intensity || 1 }, uFadeH: { value: groundFade || 0 } }),
    vertexShader: GLSL_COMMON + /* glsl */`
      varying vec3 vN;
      varying vec3 vW;
      varying float vT;
      varying float vBase;
      void main() {
        #ifdef USE_INSTANCING
          mat4 m = modelMatrix * instanceMatrix;
        #else
          mat4 m = modelMatrix;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(m) * normal);
        vT = uv.y;
        vBase = (m * vec4(0.0, 0.0, 0.0, 1.0)).y - 1.9;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: GLSL_COMMON + /* glsl */`
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vN;
      varying vec3 vW;
      varying float vT;
      varying float vBase;
      uniform float uFadeH;
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float edge = abs(dot(vN / max(length(vN), 1e-4), V));
        float soft = pow(clamp(edge, 0.0, 1.0), 2.4);
        float along = pow(clamp(vT, 0.0, 1.0), 1.8);   /* uv.y can undershoot 0 on the rim under MSAA: pow() of a negative is undefined */
        float gnd = uFadeH > 0.0 ? smoothstep(0.0, uFadeH, vW.y - vBase) : 1.0;   /* melt into the snow instead of cutting it */
        float fogF = exp(-pow(length(cameraPosition - vW) * uFogDensity, 1.6));
        gl_FragColor = vec4(max(uColor * (soft * along * gnd * uIntensity * fogF), vec3(0.0)), 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide
  });
}

/* Frozen lake, river and the winter sea: one big sheet at y = 0. */
const ICE_FRAG = GLSL_COMMON + /* glsl */`
varying vec3 vW;
uniform sampler2D uHeightMap;
uniform vec2 uHmScale;
uniform vec3 uIceDeep;
uniform vec3 uIceLight;
uniform vec3 uSeaCol;
uniform vec3 uSnowCol;
void main() {
  vec3 toCam = cameraPosition - vW;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  float hT = texture2D(uHeightMap, vW.xz * uHmScale + 0.5).r * 16.0 - 8.0;
  float shore = smoothstep(-1.7, -0.2, hT);
  float seaF = max(vW.z - (395.0 - 0.45 * (vW.x - 150.0)), 85.0 - length(vW.xz - vec2(300.0, 340.0)));
  float open = smoothstep(30.0, 120.0, seaF);
  float n1 = texture2D(uNoise, vW.xz * 0.011).r;
  float n2 = texture2D(uNoise, vW.xz * 0.047 + 0.3).g;
  float n3 = texture2D(uNoise, vW.xz * 0.23).a;
  float detail = 1.0 / (1.0 + dist * 0.004);
  vec3 N = normalize(vec3((n2 - 0.5) * 0.05 + (n3 - 0.5) * 0.03 * detail, 1.0, (n1 - 0.5) * 0.05 + (n2 - 0.5) * 0.03 * detail));
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.02;
  R = normalize(R);
  vec3 sky = skyGradient(R);
  float md = max(dot(R, uMoonDir), 0.0);
  vec3 refl = uMoonCol * (pow(md, 260.0) * 7.0 + pow(md, 40.0) * 0.55 + pow(md, 8.0) * 0.08);
  float sd = max(dot(R, uSunDir), 0.0);
  refl += uSunCol * (pow(sd, 120.0) * 3.0 + pow(sd, 16.0) * 0.4);
  float fres = 0.05 + 0.95 * pow(max(1.0 - dot(N, V), 0.0), 4.0);
  vec3 iceCol = mix(uIceDeep, uIceLight, smoothstep(0.25, 0.75, n1 * 0.55 + n2 * 0.45));
  vec3 snowLit = uSnowCol * snowLitUp(vW, V);
  vec3 ice = iceCol * snowLitUp(vW, V) * 0.55;
  ice = mix(ice, sky + refl, clamp(fres * 1.1 + 0.12, 0.0, 1.0));
  float cr = abs(texture2D(uNoise, vW.xz * 0.019 + 0.7).g - 0.5);
  float crack = (1.0 - smoothstep(0.0, 0.010, cr)) * detail;
  ice = mix(ice, ice * 0.6 + sky * 0.1, crack * 0.7);
  float dust = smoothstep(0.50, 0.66, n1 * 0.45 + n2 * 0.35 + n3 * 0.2 + shore * 0.25);
  ice = mix(ice, snowLit, dust * 0.8);
  float wv = texture2D(uNoise, vW.xz * 0.017 + vec2(uTime * 0.012, uTime * 0.007)).r;
  float wv2 = texture2D(uNoise, vW.xz * 0.06 - vec2(uTime * 0.02, -uTime * 0.011)).g;
  vec3 Nw = normalize(vec3((wv - 0.5) * 0.3 + (wv2 - 0.5) * 0.16, 1.0, (wv2 - 0.5) * 0.3 + (wv - 0.5) * 0.16));
  vec3 Rw = reflect(-V, Nw);
  Rw.y = abs(Rw.y) + 0.02;
  Rw = normalize(Rw);
  float fresW = 0.04 + 0.96 * pow(max(1.0 - dot(Nw, V), 0.0), 5.0);
  float mdw = max(dot(Rw, uMoonDir), 0.0);
  float sdw = max(dot(Rw, uSunDir), 0.0);
  vec3 water = mix(uSeaCol * (uAmbSky * 1.2 + 0.02),
    skyGradient(Rw) + uMoonCol * (pow(mdw, 90.0) * 3.0 + pow(mdw, 12.0) * 0.3) + uSunCol * (pow(sdw, 60.0) * 2.5 + pow(sdw, 10.0) * 0.5), fresW);
  float floe = smoothstep(0.50, 0.56, n1 * 0.5 + n2 * 0.3 + n3 * 0.2 + (1.0 - open) * 0.22 - open * 0.12);
  vec3 sea = mix(water, ice, floe * (1.0 - smoothstep(0.75, 1.0, open)));
  vec3 col = mix(ice, sea, open);
  col = mix(col, snowLit, shore);
  gl_FragColor = vec4(applyFog(col, vW), 1.0);
}
`;
function iceMaterial(heightMap, hmScale) {
  return new T.ShaderMaterial({
    uniforms: Object.assign({}, U, {
      uHeightMap: { value: heightMap },
      uHmScale: { value: new T.Vector2(hmScale, hmScale) },
      uIceDeep: { value: new T.Color(0x4f7fa6) },
      uIceLight: { value: new T.Color(0xa9cfe0) },
      uSeaCol: { value: new T.Color(0x0a1c36) },
      uSnowCol: TERRAIN_U.uSnowCol
    }),
    vertexShader: /* glsl */`
      varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: ICE_FRAG
  });
}

/* Sky dome: gradient, stars, a big painted moon with a halo, dawn sun and soft clouds. */
const SKY_U = {
  uStars: { value: 1 },
  uMoonI: { value: 1 },
  uSunI: { value: 0 },
  uAurora: { value: 1 },
  uCloudLit: { value: new T.Color() },
  uCloudDark: { value: new T.Color() }
};
function skyMaterial() {
  return new T.ShaderMaterial({
    uniforms: Object.assign({}, U, SKY_U),
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: GLSL_COMMON + /* glsl */`
      varying vec3 vDir;
      uniform float uStars;
      uniform float uAurora;
      uniform float uMoonI;
      uniform float uSunI;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudDark;
      float hash13(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.zyx + 31.32);
        return fract((p.x + p.y) * p.z);
      }
      /* One layer of stars: a jittered point in some cells of a grid on the sphere. Every star blinks at its own speed. */
      vec3 starLayer(vec3 d, float scale, float density, float size) {
        vec3 sp = d * scale;
        vec3 cell = floor(sp);
        float h = hash13(cell);
        if (h > density) return vec3(0.0);
        vec3 f = fract(sp) - 0.5;
        vec3 off = (vec3(hash13(cell + 7.1), hash13(cell + 3.3), hash13(cell + 5.7)) - 0.5) * 0.6;
        float core = smoothstep(size, 0.0, length(f + off));
        float hs = hash13(cell + 11.7);
        float tw = 0.5 + 0.5 * sin(uTime * (0.7 + hs * 5.5) + h * 400.0);
        tw = mix(tw, smoothstep(0.5, 0.95, tw), step(0.78, hs));
        float mag = 0.3 + 1.4 * hs * hs;
        vec3 tint = mix(vec3(0.74, 0.86, 1.0), vec3(1.0, 0.9, 0.72), step(0.55, hash13(cell + 2.9)));
        tint = mix(tint, vec3(1.0, 0.74, 0.88), step(0.9, hash13(cell + 4.3)));
        return tint * (core * core * tw * mag);
      }
      /* A shooting star: a thin streak that crosses part of the sky once per period. */
      vec3 shootingStar(vec3 d, float seed, float period, float phase) {
        float T = uTime + phase;
        float cyc = floor(T / period);
        float t = T - cyc * period;
        if (t > 1.15) return vec3(0.0);
        float h1 = hash13(vec3(cyc, seed, 1.7)), h2 = hash13(vec3(cyc, seed, 5.3)), h3 = hash13(vec3(cyc, seed, 9.1));
        float az = h1 * 6.2831, el = 0.32 + h2 * 0.5;
        vec3 a = vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el));
        vec3 dir = normalize(vec3(-sin(az) + (h3 - 0.5) * 1.2, -0.3 - 0.3 * h2, cos(az) + (h1 - 0.5) * 1.2));
        float k = t / 1.15;
        vec3 head = normalize(a + dir * (k * 0.8));
        vec3 tail = normalize(a + dir * (max(k - 0.17, 0.0) * 0.8));
        vec3 ab = head - tail;
        float tt = clamp(dot(d - tail, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
        float dist = length(d - (tail + ab * tt));
        float w = 0.0016 + 0.0024 * tt;
        float glow = exp(-dist * dist / (w * w)) * (0.1 + 0.9 * tt * tt);
        return vec3(1.0, 0.95, 0.84) * (glow * smoothstep(0.0, 0.1, k) * (1.0 - smoothstep(0.72, 1.0, k)) * 2.8);
      }
      /* The aurora: tall curtains of green and pink light with fine vertical rays. They wander slowly across
         the sky and ripple along their length. */
      vec3 aurora(vec3 d) {
        if (d.y < 0.02) return vec3(0.0);
        vec2 p = d.xz / (d.y + 0.3);
        float t = uTime;
        p += vec2(sin(t * 0.13 + p.y * 0.45) * 0.34 + t * 0.016, cos(t * 0.095 + p.x * 0.38) * 0.26);
        float w1 = texture2D(uNoise, p * 0.07 + vec2(t * 0.007, 0.0)).r;
        float w2 = texture2D(uNoise, p * 0.13 + vec2(-t * 0.005, 0.4)).g;
        float band = texture2D(uNoise, vec2(p.x * 0.045 + w1 * 0.26 + t * 0.005, p.y * 0.19 + w2 * 0.13)).r;
        float rays = texture2D(uNoise, vec2(p.x * 0.9 + w1 * 0.5, p.y * 0.25 + t * 0.022)).a;
        float curtain = smoothstep(0.5, 0.78, band);
        float hgt = smoothstep(0.02, 0.15, d.y) * (1.0 - smoothstep(0.3, 0.75, d.y));
        float shimmer = 0.74 + 0.26 * sin(t * 1.2 + p.x * 3.0 + w2 * 12.0);
        float up = d.y + (w1 - 0.5) * 0.22;
        /* green along the lower edge, pink toward the top, and the two alternate along the length of a curtain */
        float hueN = texture2D(uNoise, p * 0.06 + vec2(0.37 + t * 0.003, 0.61)).g;
        vec3 c = mix(vec3(0.22, 0.95, 0.55), vec3(0.98, 0.40, 0.70), smoothstep(0.42, 0.7, hueN * 0.75 + up * 0.9 - 0.1));
        c = mix(c, vec3(0.56, 0.46, 0.95), smoothstep(0.42, 0.8, up));
        return c * (curtain * hgt * (0.55 + 0.45 * rays) * shimmer);
      }
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = skyGradient(d);
        float up = smoothstep(0.02, 0.3, d.y);
        /* the aurora lies behind the stars */
        col += aurora(d) * uAurora * 0.46;
        /* thousands of stars: a bright sparse layer and a fine faint one */
        vec3 st = starLayer(d, 150.0, 0.012, 0.34) * 1.9 + starLayer(d, 330.0, 0.03, 0.36) * 1.3;
        col += st * uStars * up;
        col += (shootingStar(d, 1.0, 9.0, 2.0) + shootingStar(d, 2.0, 14.0, 6.0)) * uStars * up;
        float ang = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
        float mr = 0.105;
        vec3 mu = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
        vec3 mv = cross(uMoonDir, mu);
        vec2 mp = vec2(dot(d, mu), dot(d, mv)) / mr;
        float disc = smoothstep(1.0, 0.94, length(mp));
        float mare = texture2D(uNoise, mp * 0.2 + 0.37).r * 0.6 + texture2D(uNoise, mp * 0.52 + 0.11).g * 0.4;
        float limb = sqrt(max(1.0 - dot(mp, mp), 0.0));
        vec3 moon = vec3(1.0, 0.97, 0.88) * (0.72 + 0.28 * limb) * mix(1.0, 0.72, smoothstep(0.47, 0.62, mare));
        col = mix(col, moon * 2.6 * uMoonI, disc);
        float halo = exp(-ang * 11.0) * 0.6 + exp(-ang * 3.6) * 0.24 + exp(-ang * 1.5) * 0.07;
        col += vec3(0.8, 0.86, 1.0) * halo * uMoonI * (1.0 - disc * 0.85);
        float sa = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
        float sunDisc = smoothstep(0.062, 0.046, sa);
        col += uSunGlow * (sunDisc * 7.0 + exp(-sa * 7.0) * 1.3 + exp(-sa * 2.2) * 0.35) * uSunI;
        vec2 cuv = d.xz / (d.y + 0.22) * 0.11 + vec2(uTime * 0.0016, uTime * 0.0007);
        float cn = texture2D(uNoise, cuv).r * 0.55 + texture2D(uNoise, cuv * 2.3 + 0.5).g * 0.3 + texture2D(uNoise, cuv * 5.1).a * 0.15;
        float dens = smoothstep(0.52, 0.74, cn) * smoothstep(0.0, 0.2, d.y) * (1.0 - smoothstep(0.5, 0.9, d.y));
        float sunAz = pow(max(dot(normalize(d.xz + 1e-5), normalize(uSunDir.xz)), 0.0), 2.0);
        float lit = clamp(exp(-ang * 2.2) * 0.9 + sunAz * 0.85, 0.0, 1.0);
        vec3 ccol = mix(uCloudDark, uCloudLit, lit);
        ccol += vec3(0.6, 0.7, 0.9) * smoothstep(0.5, 0.72, cn) * exp(-ang * 4.0) * 0.5 * uMoonI;
        col = mix(col, ccol, dens * 0.6);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: T.BackSide, depthTest: false, depthWrite: false
  });
}

/* --------------------------------------------------------------------------
   3. Post-processing
   Scene -> HDR target (MSAA) -> bloom pyramid -> optional depth-of-field ->
   filmic grade. Written by hand so the game needs nothing but three.js itself.
   -------------------------------------------------------------------------- */
const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
/* Depth-of-field settings are shared with the particle shaders, so each sprite can blur itself by its own depth. */
const DOFU = { uDof: { value: 0 }, uFocus: { value: 12 }, uFocusRange: { value: 30 } };
const FXU = { tDepth: { value: null }, uInvRes: { value: new T.Vector2(1, 1) }, uNear: { value: 0.5 }, uFar: { value: 4000 } };
const BLOOM_DOWN_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uThreshold;
uniform float uKnee;
vec3 samp(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
/* NaN test on the raw bits: the HLSL compiler is allowed to assume isnan() is false, a bit test cannot be folded away */
bool badPix(vec3 c) {
  return (floatBitsToUint(c.r) & 0x7fffffffu) > 0x7f800000u || (floatBitsToUint(c.g) & 0x7fffffffu) > 0x7f800000u || (floatBitsToUint(c.b) & 0x7fffffffu) > 0x7f800000u;
}
void main() {
  vec3 a = samp(vec2(-2.0, 2.0)), b = samp(vec2(0.0, 2.0)), c = samp(vec2(2.0, 2.0));
  vec3 d = samp(vec2(-2.0, 0.0)), e = samp(vec2(0.0, 0.0)), f = samp(vec2(2.0, 0.0));
  vec3 g = samp(vec2(-2.0, -2.0)), h = samp(vec2(0.0, -2.0)), i = samp(vec2(2.0, -2.0));
  vec3 j = samp(vec2(-1.0, 1.0)), k = samp(vec2(1.0, 1.0)), l = samp(vec2(-1.0, -1.0)), m = samp(vec2(1.0, -1.0));
  vec3 col;
  if (uFirst > 0.5) {
    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
    float w0 = 0.125 / (1.0 + luma(g0)), w1 = 0.125 / (1.0 + luma(g1)), w2 = 0.125 / (1.0 + luma(g2)), w3 = 0.125 / (1.0 + luma(g3)), w4 = 0.5 / (1.0 + luma(g4));
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    float br = max(col.r, max(col.g, col.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 1e-4);
    col *= max(soft, br - uThreshold) / max(br, 1e-4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  /* one bad pixel on a real GPU can be NaN or negative: stop it here, before it spreads down the pyramid */
  if (badPix(col)) col = vec3(0.0);
  gl_FragColor = vec4(clamp(col, 0.0, 48.0), 1.0);
}
`;
const BLOOM_UP_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tSrc;
uniform sampler2D tAdd;
uniform vec2 uTexel;
uniform float uRadius;
void main() {
  vec2 o = uTexel * uRadius;
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += (texture2D(tSrc, vUv + vec2(o.x, 0.0)).rgb + texture2D(tSrc, vUv - vec2(o.x, 0.0)).rgb + texture2D(tSrc, vUv + vec2(0.0, o.y)).rgb + texture2D(tSrc, vUv - vec2(0.0, o.y)).rgb) * 2.0;
  s += texture2D(tSrc, vUv + o).rgb + texture2D(tSrc, vUv - o).rgb + texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb + texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb;
  gl_FragColor = vec4(s / 16.0 + texture2D(tAdd, vUv).rgb, 1.0);
}
`;
const DOF_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uRadius;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  float rot = hash12(gl_FragCoord.xy) * 6.2831;
  for (int i = 0; i < 40; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 40.0);
    float a = fi * 2.399963 + rot;
    vec3 s = texture2D(tSrc, vUv + vec2(cos(a), sin(a)) * r * uRadius * uTexel).rgb;
    float w = 1.0 + dot(s, vec3(0.3, 0.5, 0.2)) * 0.7;
    acc += s * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}
`;
const FINAL_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tDof;
uniform sampler2D tDepth;
uniform sampler2D tFx;
uniform float uFx;
uniform float uBloom;
uniform float uDof;
uniform float uFocus;
uniform float uFocusRange;
uniform float uNear;
uniform float uFar;
uniform float uExposure;
uniform float uTime;
uniform float uVig;
uniform float uContrast;
uniform float uFade;
uniform float uSat;
uniform float uGrain;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
bool badPix(vec3 c) {
  return (floatBitsToUint(c.r) & 0x7fffffffu) > 0x7f800000u || (floatBitsToUint(c.g) & 0x7fffffffu) > 0x7f800000u || (floatBitsToUint(c.b) & 0x7fffffffu) > 0x7f800000u;
}
vec3 filmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec3 col = texture2D(tScene, vUv).rgb;
  if (badPix(col)) col = vec3(0.0);
  if (uDof > 0.002) {
    float d = texture2D(tDepth, vUv).r;
    float z = uNear * uFar / (uFar - d * (uFar - uNear));
    float coc = clamp((z - uFocus) / uFocusRange, 0.0, 1.0);
    coc = coc * coc * (3.0 - 2.0 * coc);
    col = mix(col, texture2D(tDof, vUv).rgb, coc * uDof);
  }
  col += texture2D(tBloom, vUv).rgb * uBloom;
  if (uFx > 0.5) { vec4 fx = texture2D(tFx, vUv); col = col * (1.0 - fx.a) + fx.rgb; }
  col = filmic(col * uExposure);
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col *= mix(vec3(0.97, 0.95, 1.08), vec3(1.05, 1.0, 0.94), smoothstep(0.04, 0.65, l));
  vec2 q = (vUv - 0.5) * vec2(1.0, 0.82);
  col *= mix(1.0 - uVig, 1.0, smoothstep(0.82, 0.22, length(q)));
  col = toSRGB(clamp(col * uFade, 0.0, 1.0));
  col += (hash12(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * uGrain;
  gl_FragColor = vec4(col, 1.0);
}
`;

const Post = {
  levels: 6,
  init(renderer) {
    this.renderer = renderer;
    const gl = renderer.getContext();
    this.hdr = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
    this.scene = new T.Scene();
    this.cam = new T.Camera();
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new T.Mesh(geo, null);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    const mk = (frag, uniforms) => new T.ShaderMaterial({ uniforms, vertexShader: FS_VERT, fragmentShader: frag, depthTest: false, depthWrite: false });
    this.matDown = mk(BLOOM_DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new T.Vector2() }, uFirst: { value: 0 }, uThreshold: { value: 0.92 }, uKnee: { value: 0.7 } });
    this.matUp = mk(BLOOM_UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new T.Vector2() }, uRadius: { value: 1.0 } });
    this.matDof = mk(DOF_FRAG, { tSrc: { value: null }, uTexel: { value: new T.Vector2() }, uRadius: { value: 7.0 } });
    this.matFinal = mk(FINAL_FRAG, {
      tScene: { value: null }, tBloom: { value: null }, tDof: { value: null }, tDepth: { value: null }, tFx: { value: null },
      uBloom: { value: 0.26 }, uDof: DOFU.uDof, uFocus: DOFU.uFocus, uFocusRange: DOFU.uFocusRange, uFx: { value: 0 },
      uNear: FXU.uNear, uFar: FXU.uFar, uExposure: { value: 1.0 }, uTime: { value: 0 },
      uVig: { value: 0.3 }, uFade: { value: 1 }, uSat: { value: 1.2 }, uContrast: { value: 0.25 }, uGrain: { value: 1.6 / 255 }
    });
    this.down = [];
    this.up = [];
    this.rtScene = null;
    this.rtFx = null;
    this.fxScene = new T.Scene();   /* snow and particles drawn after the depth-of-field, so the blur does not erase them */
    this.fxToggles = [];
    this.w = 0; this.h = 0;
  },
  setSize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    const type = this.hdr ? T.HalfFloatType : T.UnsignedByteType;
    const opts = { type, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false };
    if (this.rtScene) { this.rtScene.depthTexture.dispose(); this.rtScene.dispose(); }
    this.rtScene = new T.WebGLRenderTarget(w, h, { type, samples: this.samples, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: true });
    this.rtScene.depthTexture = new T.DepthTexture(w, h);
    this.rtScene.depthTexture.type = T.UnsignedIntType;
    for (const rt of this.down) rt.dispose();
    for (const rt of this.up) rt.dispose();
    this.down = []; this.up = [];
    let cw = w, ch = h;
    for (let i = 0; i < this.levels; i++) {
      cw = Math.max(2, cw >> 1); ch = Math.max(2, ch >> 1);
      this.down.push(new T.WebGLRenderTarget(cw, ch, opts));
      if (i < this.levels - 1) this.up.push(new T.WebGLRenderTarget(cw, ch, opts));
    }
    if (this.rtFx) this.rtFx.dispose();
    this.rtFx = new T.WebGLRenderTarget(w, h, opts);
    if (this.dofA) { this.dofA.dispose(); this.dofB.dispose(); }
    this.dofA = new T.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), opts);
    this.dofB = new T.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), opts);
  },
  pass(material, target) {
    this.mesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  },
  render(scene, camera) {
    const r = this.renderer;
    const f = this.matFinal.uniforms;
    const useDof = DOFU.uDof.value > 0.002;
    const useFx = useDof && this.fxScene.children.length > 0;
    /* while the lens is blurred, snow and particles are drawn afterwards instead of into the scene, where the blur would erase them */
    for (const t of this.fxToggles) { const on = t.on(); t.main.visible = on && !useFx; t.over.visible = on && useFx; }
    r.setRenderTarget(this.rtScene);
    r.render(scene, camera);
    if (useDof) {
      const u = this.matDown.uniforms;
      u.tSrc.value = this.rtScene.texture; u.uTexel.value.set(1 / this.w, 1 / this.h); u.uFirst.value = 0;
      this.pass(this.matDown, this.dofA);
      this.matDof.uniforms.tSrc.value = this.dofA.texture;
      this.matDof.uniforms.uTexel.value.set(1 / this.dofA.width, 1 / this.dofA.height);
      this.pass(this.matDof, this.dofB);
    }
    let src = this.rtScene;
    for (let i = 0; i < this.levels; i++) {
      const u = this.matDown.uniforms;
      u.tSrc.value = src.texture; u.uTexel.value.set(1 / src.width, 1 / src.height); u.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.matDown, this.down[i]);
      src = this.down[i];
    }
    let low = this.down[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) {
      const u = this.matUp.uniforms;
      u.tSrc.value = low.texture; u.tAdd.value = this.down[i].texture; u.uTexel.value.set(1 / low.width, 1 / low.height);
      this.pass(this.matUp, this.up[i]);
      low = this.up[i];
    }
    f.tScene.value = this.rtScene.texture;
    f.tBloom.value = low.texture;
    f.tDof.value = this.dofB.texture;
    f.tDepth.value = this.rtScene.depthTexture;
    FXU.tDepth.value = this.rtScene.depthTexture; FXU.uInvRes.value.set(1 / this.w, 1 / this.h);
    f.uNear.value = camera.near; f.uFar.value = camera.far; f.uTime.value = U.uTime.value;
    f.tFx.value = this.rtFx.texture; f.uFx.value = 0;
    if (useFx) {
      const ca = r.getClearAlpha();
      r.setClearAlpha(0);
      r.setRenderTarget(this.rtFx);
      r.render(this.fxScene, camera);
      r.setClearAlpha(ca);
      f.uFx.value = 1;
    }
    this.pass(this.matFinal, null);
  }
};

/* --------------------------------------------------------------------------
   4. Sky & the slow slide from night to dawn
   -------------------------------------------------------------------------- */
const sky = { mesh: null };

/* Keyframes over the 4 minutes. Colours are authored in sRGB hex. */
const DAWN_KEYS = [
  { t: 0.00, top: 0x2a2746, mid: 0x373258, hor: 0x4a496e, glow: 0x000000, ambSky: 0x646e8d, ambGnd: 0x41495e, moon: 0x8996bd, moonI: 1.0, sunI: 0.0, fog: 0.0016, stars: 1.0, aurora: 1.0, cloudLit: 0x4d4d65, cloudDark: 0x2b293f, exp: 1.0, con: 0.25 },
  { t: 0.45, top: 0x2e2b4d, mid: 0x3d3761, hor: 0x524f79, glow: 0x120a26, ambSky: 0x67718f, ambGnd: 0x434b60, moon: 0x8b98bf, moonI: 1.0, sunI: 0.0, fog: 0.0016, stars: 0.95, aurora: 0.9, cloudLit: 0x525266, cloudDark: 0x2d2b42, exp: 1.0, con: 0.25 },
  { t: 0.70, top: 0x241d5c, mid: 0x5a3f8c, hor: 0x9a6490, glow: 0x7a3460, ambSky: 0x7a78b8, ambGnd: 0x4e4a82, moon: 0x9a9ee0, moonI: 0.8, sunI: 0.0, fog: 0.0017, stars: 0.5, aurora: 0.45, cloudLit: 0xa06a90, cloudDark: 0x3a2e62, exp: 1.0, con: 0.18 },
  { t: 0.88, top: 0x3d3a86, mid: 0x9a6aa8, hor: 0xf09a86, glow: 0xff9060, ambSky: 0xa89cd2, ambGnd: 0x7c6c9e, moon: 0xc0bfe6, moonI: 0.6, sunI: 0.3, fog: 0.0017, stars: 0.12, aurora: 0.08, cloudLit: 0xffb094, cloudDark: 0x6a5a90, exp: 1.02, con: 0.08 },
  { t: 1.00, top: 0x5566ae, mid: 0xc892b4, hor: 0xffcc92, glow: 0xffb868, ambSky: 0xb8b4dc, ambGnd: 0x8478a8, moon: 0xdcdcea, moonI: 0.35, sunI: 1.0, fog: 0.0016, stars: 0.0, aurora: 0.0, cloudLit: 0xffd8b0, cloudDark: 0x9a8ab4, exp: 1.05, con: 0.0 }
];
const _kc = {};
function dawnSample(p) {
  let i = 0;
  while (i < DAWN_KEYS.length - 2 && p > DAWN_KEYS[i + 1].t) i++;
  const a = DAWN_KEYS[i], b = DAWN_KEYS[i + 1];
  return { a, b, k: sat((p - a.t) / (b.t - a.t)) };
}
function dawnColor(p, key, out) {
  const s = dawnSample(p);
  _kc.a = _kc.a || new T.Color(); _kc.b = _kc.b || new T.Color();
  _kc.a.setHex(s.a[key]); _kc.b.setHex(s.b[key]);
  return out.copy(_kc.a).lerp(_kc.b, s.k);
}
function dawnNumber(p, key) {
  const s = dawnSample(p);
  return lerp(s.a[key], s.b[key], s.k);
}

function buildSky(scene) {
  sky.mesh = new T.Mesh(new T.SphereGeometry(1, 48, 32), skyMaterial());
  sky.mesh.frustumCulled = false;
  sky.mesh.renderOrder = -1000;
  scene.add(sky.mesh);
}

function applyDawn(p) {
  dawnColor(p, 'top', U.uSkyTop.value);
  dawnColor(p, 'mid', U.uSkyMid.value);
  dawnColor(p, 'hor', U.uSkyHor.value);
  dawnColor(p, 'glow', U.uSunGlow.value);
  dawnColor(p, 'ambSky', U.uAmbSky.value);
  dawnColor(p, 'ambGnd', U.uAmbGround.value);
  dawnColor(p, 'moon', U.uMoonCol.value).multiplyScalar(0.5 * dawnNumber(p, 'moonI'));
  dawnColor(p, 'glow', U.uSunCol.value).multiplyScalar(0.55 * dawnNumber(p, 'sunI'));
  dawnColor(p, 'ambSky', U.uRimCol.value).multiplyScalar(0.5);
  U.uFogDensity.value = dawnNumber(p, 'fog') * GEO.fogMul;
  U.uDawn.value = p;
  SKY_U.uStars.value = dawnNumber(p, 'stars');
  SKY_U.uMoonI.value = dawnNumber(p, 'moonI');
  SKY_U.uSunI.value = dawnNumber(p, 'sunI');
  SKY_U.uAurora.value = dawnNumber(p, 'aurora');
  dawnColor(p, 'cloudLit', SKY_U.uCloudLit.value);
  dawnColor(p, 'cloudDark', SKY_U.uCloudDark.value);
  Post.matFinal.uniforms.uExposure.value = dawnNumber(p, 'exp');
  Post.matFinal.uniforms.uContrast.value = dawnNumber(p, 'con');
}

/* --------------------------------------------------------------------------
   5. The world: layout, height field, terrain mesh
   North is -z, east is +x, units are metres. The town sits on a plateau in the
   middle; a river runs from the lake in the north-west, round the south of
   town, under the covered bridge and out to a winter sea in the south-east.
   -------------------------------------------------------------------------- */
const TOWN_Y = 8;
const LAKE = { x: -300, z: -170, r: 104 };
const RIVER = [[-228, -100], [-242, -30], [-226, 55], [-172, 128], [-92, 172], [-10, 188], [48, 190], [105, 198], [165, 228], [218, 280], [262, 346], [292, 402]];
const RIVER_HALF = 13;
const LIGHT = { x: 150, z: 372 };
const BRIDGE = { x: 48, z0: 166, z1: 214, deckY: 11.5 };
const CHURCH = { x: 0, z: -62 };
const BIGTREE = { x: -16, z: 0 };
const RINK = { x: 18, z: 0, w: 30, d: 20 };
const TRACK_Y = 30;
const HILLS = [
  { x: -300, z: 250, r: 170, h: 34 }, { x: -390, z: 60, r: 150, h: 40 }, { x: -200, z: 340, r: 130, h: 24 },
  { x: -180, z: -270, r: 140, h: 30 }, { x: 300, z: -60, r: 150, h: 30 }, { x: 60, z: 330, r: 110, h: 14 },
  { x: -60, z: -340, r: 120, h: 24 }
];
const VALLEY = [[60, -190], [75, -300], [70, -390]];
/* Railway loop. The first six points are the stretch over the viaduct; the rest
   of the loop is hidden inside the hills (a tunnel). */
const TRACK_PTS = [
  [-62, -291], [-20, -299], [30, -303], [90, -303], [150, -299], [200, -290],
  [238, -272], [262, -310], [270, -350], [250, -395], [200, -425], [120, -440], [40, -440], [-40, -425], [-95, -395], [-115, -350], [-105, -312]
];

/* Streets (centre lines, half-width) — used for tree clearance and for painting the ground. */
const STREETS = [
  { pts: [[-190, 0], [190, 0]], w: 5 },
  { pts: [[48, -150], [48, 160]], w: 5 },
  { pts: [[-92, -140], [-92, 140]], w: 4.5 },
  { pts: [[140, -100], [140, 100]], w: 4.5 },
  { pts: [[-150, -100], [150, -100]], w: 4.5 },
  { pts: [[-150, 100], [150, 100]], w: 4.5 },
  { pts: [[48, 214], [70, 270], [112, 322], [138, 352]], w: 3.2 }
];
function seaF(x, z) {
  return Math.max(z - (395 - 0.45 * (x - 150)), 85 - Math.hypot(x - 300, z - 340));
}

/* ---- Railway -------------------------------------------------------------- */
const track = { samples: [], grid: null };
(function buildTrack() {
  const rot = TRACK_PTS.slice(11).concat(TRACK_PTS.slice(0, 11)); // start the loop deep inside the tunnel
  track.curve = new T.CatmullRomCurve3(rot.map((p) => new T.Vector3(p[0], TRACK_Y, p[1])), true, 'centripetal');
  track.len = track.curve.getLength();
  const N = 520;
  const raw = [];
  for (let i = 0; i < N; i++) {
    const u = i / N, p = track.curve.getPointAt(u), t = track.curve.getTangentAt(u);
    raw.push({ x: p.x, z: p.z, s: u * track.len, tx: t.x, tz: t.z });
  }
  const nearest = (x, z) => { let b = 0, bd = 1e9; raw.forEach((q, i) => { const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
  track.iA = nearest(TRACK_PTS[0][0], TRACK_PTS[0][1]);
  track.iB = nearest(TRACK_PTS[5][0], TRACK_PTS[5][1]);
  track.sA = raw[track.iA].s;
  track.sB = raw[track.iB].s;
  for (const q of raw) q.sv = (q.s >= track.sA && q.s <= track.sB) ? 0 : Math.min(Math.abs(q.s - track.sA), Math.abs(q.s - track.sB));
  track.samples = raw;
  const g = { x0: -150, z0: -480, cell: 4, nx: 116, nz: 58 };
  g.d = new Float32Array(g.nx * g.nz);
  g.sv = new Float32Array(g.nx * g.nz);
  for (let j = 0; j < g.nz; j++) {
    for (let i = 0; i < g.nx; i++) {
      const x = g.x0 + i * g.cell, z = g.z0 + j * g.cell;
      let best = 1e9, bi = 0;
      for (let k = 0; k < N; k++) { const q = raw[k], dx = q.x - x, dz = q.z - z, d = dx * dx + dz * dz; if (d < best) { best = d; bi = k; } }
      g.d[j * g.nx + i] = Math.sqrt(best);
      g.sv[j * g.nx + i] = raw[bi].sv;
    }
  }
  track.grid = g;
})();
const _tl = { d: 999, sv: 0 };
function trackLookup(x, z) {
  const g = track.grid, fx = (x - g.x0) / g.cell, fz = (z - g.z0) / g.cell;
  if (fx < 0 || fz < 0 || fx >= g.nx - 1 || fz >= g.nz - 1) { _tl.d = 999; _tl.sv = 0; return _tl; }
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const a = j * g.nx + i, b = a + 1, c = a + g.nx, e = c + 1;
  _tl.d = lerp(lerp(g.d[a], g.d[b], u), lerp(g.d[c], g.d[e], u), v);
  _tl.sv = lerp(lerp(g.sv[a], g.sv[b], u), lerp(g.sv[c], g.sv[e], u), v);
  return _tl;
}
const _tp = new T.Vector3(), _tt = new T.Vector3();
function trackAt(s) {
  const u = (((s % track.len) + track.len) % track.len) / track.len;
  track.curve.getPointAt(u, _tp);
  track.curve.getTangentAt(u, _tt);
  return { x: _tp.x, y: _tp.y, z: _tp.z, tx: _tt.x, tz: _tt.z };
}

/* ---- Houses: exactly forty, each with one chimney to deliver to -------------- */
const WALLS = [0xf1e2c4, 0xb9cfe0, 0xb8c9a6, 0xf0d48a, 0xc9685a, 0xf4f1ea, 0xe2b7b0, 0x8fb3b0, 0xcdbfae, 0xd9a066];
const TRIMS = [0x2f5d46, 0x7c2a2a, 0x2b3f66, 0xc9962f, 0x23473a, 0x5b2f4f, 0x8a3b2a];
const LIGHT_COLS = [0xffd9a0, 0xff5a4d, 0x5dff8f, 0x5aa8ff, 0xffc94d, 0xff7ac8, 0xfff3e0];
/* the same hues as saturated linear colours: a bulb that glows must stay colourful instead of washing out to white */
const BULB_COLS = [[1.0, 0.82, 0.5], [1.0, 0.035, 0.03], [0.04, 1.0, 0.12], [0.04, 0.16, 1.0], [1.0, 0.4, 0.04], [1.0, 0.08, 0.42], [1.0, 0.86, 0.66]];
const HOUSES = [];
function addHouse(x, z, face, variant, o) {
  const rot = face === 'S' ? 0 : face === 'N' ? Math.PI : face === 'E' ? Math.PI / 2 : face === 'W' ? -Math.PI / 2 : face;
  HOUSES.push(Object.assign({ x, z, rot, variant, outside: false }, o));
}
/* Town (28): Main Street, West Street, South Street, North Street. */
[[-170, -17, 'S', 0, 0, 0, 0], [-146, -17, 'S', 5, 2, 1, 1], [-122, -17, 'S', 1, 1, 2, 3], [-170, 17, 'N', 3, 3, 3, 4], [-146, 17, 'N', 2, 4, 4, 2], [-122, 17, 'N', 0, 5, 5, 5],
 [72, -17, 'S', 1, 6, 6, 6], [96, -17, 'S', 0, 7, 0, 3], [120, -17, 'S', 3, 8, 1, 0], [72, 17, 'N', 5, 9, 2, 4], [96, 17, 'N', 2, 0, 3, 1], [120, 17, 'N', 1, 2, 4, 2],
 [164, -17, 'S', 2, 3, 5, 5], [164, 17, 'N', 0, 4, 6, 6],
 [-109, -54, 'E', 0, 1, 1, 4], [-75, -54, 'W', 3, 5, 0, 0], [-109, 54, 'E', 5, 6, 2, 2], [-75, 54, 'W', 1, 7, 3, 6],
 [65, -54, 'W', 2, 8, 4, 3], [65, -78, 'W', 5, 9, 5, 1], [31, 54, 'E', 0, 2, 6, 5], [65, 54, 'W', 3, 0, 0, 4],
 [-60, -118, 'S', 1, 3, 1, 6], [-28, -118, 'S', 3, 4, 2, 2], [28, -118, 'S', 0, 1, 3, 0], [60, -118, 'S', 2, 6, 4, 3],
 [-124, -118, 'S', 4, 7, 6, 2], [124, -118, 'S', 3, 2, 1, 5]
].forEach((h, i) => addHouse(h[0], h[1], h[2], h[3], { wall: WALLS[h[4]], trim: TRIMS[h[5]], lights: h[6], multi: i % 4 === 1 }));
/* Outskirts (12): lake shore, hills, coast, the keeper's cottage, the viaduct valley. */
[[-205, -272, -0.745, 4, 9, 4, 0], [-432, -150, Math.PI / 2, 0, 5, 1, 4], [-322, -40, Math.PI, 5, 0, 2, 2], [-300, 228, Math.PI / 2, 4, 9, 5, 1],
 [-232, 150, -Math.PI / 2, 0, 7, 3, 6], [-372, 52, Math.PI / 2, 5, 3, 0, 3], [40, 322, Math.PI, 0, 1, 6, 5], [-120, 300, Math.PI / 2, 4, 9, 2, 0],
 [128, 352, Math.PI / 2, 0, 5, 1, 4], [-175, -305, 0, 4, 9, 3, 2], [78, -205, 0, 5, 2, 4, 1], [232, 40, -Math.PI / 2, 0, 8, 0, 6]
].forEach((h, i) => addHouse(h[0], h[1], h[2], h[3], { wall: WALLS[h[4]], trim: TRIMS[h[5]], lights: h[6], multi: i % 3 === 0, outside: true }));

/* ---- Height field --------------------------------------------------------- */
const PADS = [];
function heightBase(x, z) {
  const r = Math.hypot(x, z);
  const amp = smoothstep(140, 430, r);
  let h = TOWN_Y;
  if (amp > 0) {
    h += (fbm(x * 0.0042 + 11.3, z * 0.0042 - 4.1, 4) - 0.4) * 82 * amp + (vnoise(x * 0.023 + 3.3, z * 0.023 + 8.1) - 0.5) * 6 * amp;
    for (const k of HILLS) {
      const dx = x - k.x, dz = z - k.z, q = (dx * dx + dz * dz) / (k.r * k.r);
      if (q < 1) { const w = 1 - q; h += k.h * w * w; }
    }
    const m = smoothstep(540, 900, r);
    if (m > 0) h += m * m * (110 + 200 * ridge(x * 0.0024 + 7.7, z * 0.0024 + 2.2, 4));
    const vd = distToPolyline(VALLEY, x, z);
    if (vd < 130) h = lerp(5 + (vnoise(x * 0.05, z * 0.05) - 0.5) * 2, h, smoothstep(50, 130, vd));
    const lq = Math.hypot(x - LIGHT.x, z - (LIGHT.z - 6)) / 75;
    if (lq < 1) h = Math.max(h, lerp(h, 30, 1 - smoothstep(0.55, 1, lq)));
  }
  return h;
}
function initPads() {
  placeCabins();
  PADS.push({ x: BRIDGE.x, z: BRIDGE.z0 - 9, r: 6, b: 14, h: BRIDGE.deckY - 0.2 });
  PADS.push({ x: BRIDGE.x, z: BRIDGE.z1 + 9, r: 6, b: 14, h: BRIDGE.deckY - 0.2 });
  for (const c of CABINS) PADS.push({ x: c.x, z: c.z, r: 7, b: 8, h: Math.max(heightBase(c.x, c.z), 1.5) });
  for (const hs of HOUSES) if (hs.outside) PADS.push({ x: hs.x, z: hs.z, r: 7.5, b: 9, h: Math.max(heightBase(hs.x, hs.z), 1.5) });
}
function heightAt(x, z) {
  let h = heightBase(x, z);
  const r2 = x * x + z * z;
  if (r2 > 140 * 140) {
    for (const p of PADS) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r + p.b) h = lerp(p.h, h, smoothstep(p.r, p.r + p.b, d));
    }
    if (x > -150 && x < 310 && z > -480 && z < -252) {
      const t = trackLookup(x, z);
      if (t.d < 60) {
        if (t.sv <= 0.5) {
          const lim = TRACK_Y - 1.4;
          if (h > lim) h = lerp(lim, h, smoothstep(7, 24, t.d));
        } else {
          const target = TRACK_Y + 15 + 6 * vnoise(x * 0.03, z * 0.03);
          if (h < target) h = lerp(target, h, (1 - smoothstep(14, 52, t.d)) * smoothstep(0, 30, t.sv));
          if (t.d < 6 && t.sv < PORTAL_SV + 4) {
            const lim = lerp(TRACK_Y - 1.4, Math.max(h, TRACK_Y + 15), smoothstep(PORTAL_SV, PORTAL_SV + 2.5, t.sv));
            h = Math.min(h, lerp(lim, h, smoothstep(4, 6, t.d)));
          }
        }
      }
    }
    const ld = Math.hypot(x - LAKE.x, z - LAKE.z);
    if (ld < LAKE.r + 70) h = lerp(h, -5, smoothstep(-28, 8, LAKE.r + 18 * (vnoise(x * 0.021 + 50.5, z * 0.021 + 50.5) - 0.5) - ld));
    if (x > -270 && x < 320 && z > -130 && z < 420) {
      const rd = distToPolyline(RIVER, x, z);
      if (rd < RIVER_HALF + 26) h = lerp(h, -2.5, smoothstep(-22, 5, RIVER_HALF - rd));
    }
    const sf = seaF(x, z) + 18 * (vnoise(x * 0.017 + 9.1, z * 0.017 + 3.3) - 0.5);
    if (sf > -4) h = lerp(h, -9, smoothstep(-2, 16, sf));
  }
  return h;
}
/* What the sleigh would hit: land, or the ice sheet at y = 0. */
function groundAt(x, z) { return Math.max(heightAt(x, z), 0); }

const terrain = { mesh: null, N: 280, xs: null, hs: null };
function warp(u) { const a = Math.abs(u); return Math.sign(u) * (a * 620 + a * a * a * 880); }
function unwarp(x) {
  const ax = Math.abs(x);
  let a = Math.min(1, ax / 1500);
  for (let i = 0; i < 5; i++) a -= (880 * a * a * a + 620 * a - ax) / (2640 * a * a + 620);
  return Math.sign(x) * a;
}
/* Phones: split one merged mesh into square tiles, so the renderer can skip what is out of view or beyond the fog.
   The tiles share the vertex buffers and only the index lists differ, so the picture does not change. */
function splitForCulling(mesh, cell) {
  const g = mesh.geometry, idx = g.index.array, pos = g.attributes.position.array, v = new T.Vector3();
  const cells = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const key = Math.floor((pos[a] + pos[b] + pos[c]) / (3 * cell)) * 4096 + Math.floor((pos[a + 2] + pos[b + 2] + pos[c + 2]) / (3 * cell));
    let list = cells.get(key);
    if (!list) cells.set(key, list = []);
    list.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const parent = mesh.parent, out = [];
  for (const list of cells.values()) {
    const cg = new T.BufferGeometry();
    for (const name in g.attributes) cg.setAttribute(name, g.attributes[name]);
    cg.setIndex(new T.BufferAttribute(new Uint32Array(list), 1));
    const box = new T.Box3();
    for (let i = 0; i < list.length; i++) box.expandByPoint(v.fromArray(pos, list[i] * 3));
    cg.boundingBox = box;
    cg.boundingSphere = box.getBoundingSphere(new T.Sphere());
    const m = new T.Mesh(cg, mesh.material);
    m.renderOrder = mesh.renderOrder; m.matrixAutoUpdate = false; m.frustumCulled = true;
    parent.add(m); out.push(m);
  }
  parent.remove(mesh);
  return out;
}

/* Phones: instanced scenery keeps only the instances that can be seen in the GPU buffers, so the far plane and the edges
   of the view really do skip work. Each list is rewritten in a fixed order, so a detail level is still a prefix of that
   order, and the test view is wider than the real one, so nothing pops in between two updates. */
const CULL = { lists: [], frustum: new T.Frustum(), pm: new T.Matrix4(), sphere: new T.Sphere() };
const cullAttr = (attr) => ({ attr: attr, master: attr.array.slice(), size: attr.itemSize });
function cullAdd(mesh, radius, keep, extras) {
  const master = mesh.instanceMatrix.array.slice(), n = master.length / 16;
  const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
  for (let i = 0; i < n; i++) { x[i] = master[i * 16 + 12]; y[i] = master[i * 16 + 13]; z[i] = master[i * 16 + 14]; }
  CULL.lists.push({ mesh: mesh, x: x, y: y, z: z, radius: radius, keep: keep || [n, n, n], master: master, extras: extras || [] });
  mesh.count = 0;
}
function cullUpdate(camera) {
  if (!CULL.lists.length) return;
  const pm = CULL.pm, f = CULL.frustum, s = CULL.sphere;
  camera.updateMatrixWorld();
  const top = camera.near * Math.tan((camera.fov * 1.4 * Math.PI) / 360), right = top * camera.aspect;
  pm.makePerspective(-right, right, top, -top, camera.near, camera.far + 90);
  pm.multiply(camera.matrixWorldInverse);
  f.setFromProjectionMatrix(pm);
  const lv = GEO.level - 1;
  for (const c of CULL.lists) {
    const n = c.keep[lv], im = c.mesh.instanceMatrix.array, m = c.master, ex = c.extras;
    let k = 0;
    s.radius = c.radius;
    for (let i = 0; i < n; i++) {
      s.center.set(c.x[i], c.y[i], c.z[i]);
      if (!f.intersectsSphere(s)) continue;
      for (let j = 0; j < 16; j++) im[k * 16 + j] = m[i * 16 + j];
      for (const e of ex) { const em = e.master, eg = e.attr.array, sz = e.size; for (let j = 0; j < sz; j++) eg[k * sz + j] = em[i * sz + j]; }
      k++;
    }
    c.mesh.count = k;
    c.mesh.instanceMatrix.clearUpdateRanges(); if (k) c.mesh.instanceMatrix.addUpdateRange(0, k * 16); c.mesh.instanceMatrix.needsUpdate = true;
    for (const e of ex) { e.attr.clearUpdateRanges(); if (k) e.attr.addUpdateRange(0, k * e.size); e.attr.needsUpdate = true; }
  }
}

function buildTerrain(scene) {
  const N = terrain.N, n1 = N + 1;
  const xs = new Float32Array(n1);
  for (let i = 0; i < n1; i++) xs[i] = warp((i / N) * 2 - 1);
  const hs = new Float32Array(n1 * n1);
  const pos = new Float32Array(n1 * n1 * 3), nor = new Float32Array(n1 * n1 * 3);
  for (let j = 0; j < n1; j++) {
    for (let i = 0; i < n1; i++) {
      const h = heightAt(xs[i], xs[j]);
      hs[j * n1 + i] = h;
      const o = (j * n1 + i) * 3;
      pos[o] = xs[i]; pos[o + 1] = h; pos[o + 2] = xs[j];
    }
  }
  for (let j = 0; j < n1; j++) {
    for (let i = 0; i < n1; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(N, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N, j + 1);
      const dhdx = (hs[j * n1 + i1] - hs[j * n1 + i0]) / (xs[i1] - xs[i0]);
      const dhdz = (hs[j1 * n1 + i] - hs[j0 * n1 + i]) / (xs[j1] - xs[j0]);
      const inv = 1 / Math.hypot(dhdx, 1, dhdz), o = (j * n1 + i) * 3;
      nor[o] = -dhdx * inv; nor[o + 1] = inv; nor[o + 2] = -dhdz * inv;
    }
  }
  const idx = new Uint32Array(N * N * 6);
  let k = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * n1 + i, b = a + 1, c = a + n1, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
  geo.setIndex(new T.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  terrain.xs = xs; terrain.hs = hs;
  terrain.mesh = new T.Mesh(geo, paintMaterial({ terrain: true }));
  terrain.mesh.frustumCulled = false;
  terrain.mesh.matrixAutoUpdate = false;
  scene.add(terrain.mesh);
  if (PHONE) splitForCulling(terrain.mesh, 375);
}
function terrainHeightFast(x, z) {
  const N = terrain.N, n1 = N + 1, xs = terrain.xs, hs = terrain.hs;
  const fi = clamp((unwarp(x) + 1) * 0.5 * N, 0, N - 1e-4), fj = clamp((unwarp(z) + 1) * 0.5 * N, 0, N - 1e-4);
  const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j;
  const a = j * n1 + i;
  return lerp(lerp(hs[a], hs[a + 1], u), lerp(hs[a + n1], hs[a + n1 + 1], u), v);
}

/* Coarse height texture so the ice shader knows where the shoreline is. */
function buildHeightMap() {
  const S = 512, half = 800, data = new Uint8Array(S * S);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const x = ((i + 0.5) / S) * 2 * half - half, z = ((j + 0.5) / S) * 2 * half - half;
      data[j * S + i] = clamp(Math.round((terrainHeightFast(x, z) + 8) / 16 * 255), 0, 255);
    }
  }
  const tex = new T.DataTexture(data, S, S, T.RedFormat, T.UnsignedByteType);
  tex.minFilter = T.LinearFilter; tex.magFilter = T.LinearFilter;
  tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { tex, scale: 1 / (2 * half) };
}

function buildIce(scene, heightMap) {
  const geo = new T.PlaneGeometry(9000, 9000);
  geo.rotateX(-Math.PI / 2);
  const mesh = new T.Mesh(geo, iceMaterial(heightMap.tex, heightMap.scale));
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  return mesh;
}

/* ---- Painted ground: things to draw into the lightmap (filled in by the set pieces) ---- */
const GROUND = { shadows: [], pools: [], roads: [] };

/* ---- The scenic route the golden bells follow (closed loop) ------------------ */
/* It starts just north of the town and runs straight over the church and the square, so the houses with their
   chimneys and lights are in view from the first second; then the river and the bridge, the lighthouse, the
   coast, the lake and the viaduct bring the loop back round to the town. */
const ROUTE_PTS = [
  [44, 31, -186], [30, 28, -100], [20, 25, -46], [-2, 19, 8], [10, 18, 60], [-10, 16, 130], [0, 9, 184], [30, 5, 190],
  [48, 5, 190], [80, 6, 194], [140, 12, 215], [200, 18, 262], [232, 22, 292], [205, 42, 352], [150, 56, 402], [100, 50, 362],
  [30, 30, 372], [-90, 28, 368], [-200, 34, 310], [-290, 44, 200], [-335, 40, 70], [-330, 30, -60], [-300, 12, -150],
  [-250, 20, -235], [-160, 46, -290], [-60, 40, -300], [40, 38, -304], [140, 38, -300], [185, 40, -255], [62, 34, -240]
];
const route = { curve: null, len: 0 };
route.curve = new T.CatmullRomCurve3(ROUTE_PTS.map((p) => new T.Vector3(p[0], p[1], p[2])), true, 'centripetal');
route.len = route.curve.getLength();

/* ---- Scenery cabins beside the route ------------------------------------------------
   Small log cabins with lights stand along the route wherever it crosses open country, so the flight
   between the town, the lighthouse, the lake and the viaduct never feels empty. They are scenery only:
   the forty houses in HOUSES keep the deliveries. */
const CABINS = [];
const CABIN_WALLS = [0x8a5d3b, 0x7a5234, 0x9a6b45, 0x6e4a32, 0x84583a];
const CABIN_TRIMS = [0x2f5d46, 0x7c2a2a, 0x2b3f66, 0x23473a, 0xc9962f];
function cabinOk(x, z) {
  const h = heightBase(x, z);
  if (h < 3 || h > 80 || Math.hypot(x, z) < 186) return false;
  if (seaF(x, z) > -30) return false;
  if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 14) return false;
  if (distToPolyline(RIVER, x, z) < RIVER_HALF + 14) return false;
  if (Math.hypot(x - LIGHT.x, z - LIGHT.z) < 46) return false;
  if (Math.abs(x - BRIDGE.x) < 22 && z > BRIDGE.z0 - 30 && z < BRIDGE.z1 + 30) return false;
  if (x > -150 && x < 310 && z > -480 && z < -252 && trackLookup(x, z).d < 20) return false;
  for (const s of STREETS) if (distToPolyline(s.pts, x, z) < s.w + 9) return false;
  for (const hs of HOUSES) if (Math.hypot(hs.x - x, hs.z - z) < 34) return false;
  for (const c of CABINS) if (Math.hypot(c.x - x, c.z - z) < 48) return false;
  const e = 4;
  const sl = Math.hypot((heightBase(x + e, z) - heightBase(x - e, z)) / (2 * e), (heightBase(x, z + e) - heightBase(x, z - e)) / (2 * e));
  return sl <= 0.4;
}
function placeCabins() {
  const rs = mulberry32(4242);
  const N = 560, step = route.len / N, rp = [];
  for (let i = 0; i < N; i++) rp.push(route.curve.getPointAt(i / N));
  let side = 1, acc = 0, next = 120;
  for (let i = 0; i < N; i++) {
    acc += step;
    if (acc < next) continue;
    let done = false;
    for (let k = 0; k < 10 && !done; k++) {
      const j = (i + Math.round(rs() * 8)) % N, p = rp[j], q = rp[(j + 1) % N];
      const tl = Math.hypot(q.x - p.x, q.z - p.z) || 1, tx = (q.x - p.x) / tl, tz = (q.z - p.z) / tl;
      const off = (30 + rs() * 26) * (k % 2 ? -side : side), along = (rs() - 0.5) * 12;
      const x = p.x - tz * off + tx * along, z = p.z + tx * off + tz * along;
      let b = 0, bd = 1e9;
      for (let m = 0; m < N; m++) { const d2 = (rp[m].x - x) ** 2 + (rp[m].z - z) ** 2; if (d2 < bd) { bd = d2; b = m; } }
      if (bd < 30 * 30 || !cabinOk(x, z)) continue;
      const n = CABINS.length;
      CABINS.push({
        x, z, rot: Math.atan2(rp[b].x - x, rp[b].z - z) + (rs() - 0.5) * 0.5, variant: 6, outside: true, cabin: true,
        wall: CABIN_WALLS[n % CABIN_WALLS.length], trim: CABIN_TRIMS[(n * 3 + 1) % CABIN_TRIMS.length], lights: (n * 2 + 1) % 7,
        tx: rp[b].x, tz: rp[b].z
      });
      done = true;
    }
    if (done) { side = -side; next = acc + 112 + rs() * 44; } else next = acc + 30;
  }
}

/* --------------------------------------------------------------------------
   6. Nature: snow-laden pines (instanced) and rocks
   -------------------------------------------------------------------------- */
const PAL = {
  white: lin(0xf4f1ea), stone: lin(0x7b8698), stoneD: lin(0x59647a), roof: lin(0x4b3a3a), snow: lin(0xe9f0fa), snowSh: lin(0xbccde8),
  brick: lin(0x9a4b3b), brickD: lin(0x6e352c), dark: lin(0x1f1a1c), warm: lin(0xffc56e), warm2: lin(0xffdca0), green: lin(0x2c5a3e),
  red: lin(0xc23a34), redD: lin(0x9c2a26), gold: lin(0xe3b04a), wood: lin(0x7a5234), woodD: lin(0x563824), log: lin(0x8a5d3b),
  iron: lin(0x23262e), cream: lin(0xefe7d6), glass: lin(0xbfe0ee)
};

function addInstAttr(geo, name, data, size) {
  geo.setAttribute(name, new T.InstancedBufferAttribute(data, size));
}

/* The three pine shapes. The decorations hang their lights on the same tiers. */
const PINE_DEFS = [{ tiers: 5, r0: 2.3, h0: 3.0, trunk: 1.6 }, { tiers: 4, r0: 2.0, h0: 2.6, trunk: 1.2 }, { tiers: 3, r0: 1.5, h0: 2.1, trunk: 0.9 }];

/* The tiers of a pine in its own frame: each scalloped cone sits on the one below. */
function pineTiers(d) {
  const out = [];
  let y = d.trunk * 0.7, r = d.r0, h = d.h0;
  for (let i = 0; i < d.tiers; i++) {
    out.push({ y, h, r, seg: 10 + (i % 2) * 2, rot: i * 0.7 });
    y += h * 0.5; r *= 0.74; h *= 0.86;
  }
  out.top = out[out.length - 1].y + out[out.length - 1].h;
  return out;
}

/* A stylised pine: stacked scalloped cones, each with a cap of snow. */
function makePine(tiers, r0, h0, trunkH) {
  const b = new GeoBuilder();
  const TRUNK = lin(0x5a3d2b), GD = lin(0x1b4638), GL = lin(0x2f6b4f), SN = PAL.snow, SS = PAL.snowSh;
  b.add(G.cyl(0.15, 0.27, trunkH + 0.4, PHONE ? 4 : 6), TRUNK, M(0, (trunkH + 0.4) / 2 - 0.2, 0));
  let y = trunkH * 0.7, r = r0, h = h0;
  const shape = (cone, hh, rr, droop) => {
    const pos = cone.attributes.position, seg = cone.parameters.radialSegments;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getY(k) > -hh / 2 + 1e-3) continue;
      const x = pos.getX(k), z = pos.getZ(k);
      if (Math.hypot(x, z) < 1e-4) continue;
      const a = Math.atan2(z, x);
      const outer = Math.round(a / TAU * seg) % 2 === 0;
      const sc = outer ? 1.0 : 0.7;
      pos.setXYZ(k, x * sc, pos.getY(k) + (outer ? -droop : droop * 0.3) * hh, z * sc);
    }
    cone.computeVertexNormals();
    return cone;
  };
  for (let i = 0; i < tiers; i++) {
    const seg = PHONE ? 6 : 10 + (i % 2) * 2;
    b.add(shape(G.cone(r, h, seg), h, r, 0.15), (x, yy) => mix3(GD, GL, sat(0.45 + yy / h)), M(0, y + h / 2, 0, 0, i * 0.7, 0), [0, 1]);
    const sh = h * 0.74;
    b.add(shape(G.cone(r * 0.88, sh, seg, true), sh, r, 0.1), (x, yy) => mix3(SS, SN, sat(0.5 + yy / sh * 0.9)), M(0, y + h + 0.1 - sh / 2, 0, 0, i * 0.7, 0), [0, 2]);
    y += h * 0.5; r *= 0.74; h *= 0.86;
  }
  return b.build();
}

const TREES = [];   // {x,y,z,variant} for colliders / shadows
function treeOk(x, z, town) {
  const h = heightAt(x, z);
  if (h < 1.8 || h > 135) return false;
  const r = Math.hypot(x, z);
  if (!town && r < 172) return false;
  const e = 2.5;
  const sl = Math.hypot((heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e));
  if (sl > 0.8) return false;
  for (const hs of HOUSES) if ((hs.x - x) ** 2 + (hs.z - z) ** 2 < 13 * 13) return false;
  for (const c of CABINS) if ((c.x - x) ** 2 + (c.z - z) ** 2 < 11 * 11) return false;
  if (Math.hypot(x - LIGHT.x, z - LIGHT.z) < 15) return false;
  if (Math.abs(x - BRIDGE.x) < 14 && z > BRIDGE.z0 - 22 && z < BRIDGE.z1 + 22) return false;
  if (x > -150 && x < 310 && z > -480 && z < -252 && trackLookup(x, z).d < 12) return false;
  if (r < 270) for (const s of STREETS) if (distToPolyline(s.pts, x, z) < s.w + 5) return false;
  if (Math.hypot(x - CHURCH.x, z - CHURCH.z) < 30) return false;
  return true;
}

function scatterTrees() {
  const cell = 4.4, taken = new Set();
  const key = (x, z) => Math.floor(x / cell) * 4096 + Math.floor(z / cell);
  const free = (x, z) => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (taken.has((cx + i) * 4096 + (cz + j))) return false;
    return true;
  };
  const put = (x, z, variant, town) => {
    if (!treeOk(x, z, town) || !free(x, z)) return;
    taken.add(key(x, z));
    TREES.push({ x, z, y: heightAt(x, z) - 0.15, variant, rot: rr(0, TAU), s: rr(0.78, 1.32), sy: rr(0.9, 1.25), hue: rng(), town });
  };
  /* Hand-placed town trees: square corners, churchyard, back yards. */
  [[-36, -31], [36, -31], [-36, 31], [36, 31], [-15, -48], [15, -48], [-13, -82], [13, -82], [-24, -70], [24, -70],
   [-158, -27], [-134, -27], [-110, -27], [-158, 27], [-134, 27], [-110, 27], [-58, -27], [-58, 27],
   [84, -27], [108, -27], [132, -27], [84, 27], [108, 27], [132, 27], [176, -27], [176, 27],
   [-121, -40], [-63, -40], [-121, 68], [-63, 68], [77, -40], [77, -92], [19, 68], [77, 68],
   [-44, -128], [-12, -128], [44, -128], [76, -128], [-20, 112], [20, 112], [60, 112], [100, 112], [-60, 112], [-100, 112]
  ].forEach((p, i) => put(p[0], p[1], i % 5 === 0 ? 1 : 2, true));
  /* Forests on the hills. */
  let n = 0;
  for (let i = 0; i < 26000 && n < 1750; i++) {
    const a = rr(0, TAU), rad = Math.sqrt(rng()) * 860;
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const h = heightAt(x, z);
    const dens = fbm(x * 0.0058 + 31.7, z * 0.0058 - 12.9, 3);
    let p = smoothstep(0.38, 0.58, dens) * 0.92 + 0.05;
    p *= 1 - smoothstep(55, 135, h);
    if (rng() > p) continue;
    const q = rng();
    put(x, z, q < 0.3 ? 0 : q < 0.72 ? 1 : 2, false);
    n++;
  }
}

/* A ring of decorated pines round every cabin. They stand clear of the flight path. */
function plantCabinPines() {
  const rs = mulberry32(977);
  const rp = [];
  for (let i = 0; i < 420; i++) rp.push(route.curve.getPointAt(i / 420));
  const list = [];
  const ok = (x, z) => {
    if (!treeOk(x, z, true)) return false;
    for (const t of TREES) if ((t.x - x) ** 2 + (t.z - z) ** 2 < 5.2 * 5.2) return false;
    for (const t of list) if ((t.x - x) ** 2 + (t.z - z) ** 2 < 6.5 * 6.5) return false;
    for (const p of rp) if ((p.x - x) ** 2 + (p.z - z) ** 2 < 24 * 24) return false;
    return true;
  };
  for (const c of CABINS) {
    const n = 5 + Math.floor(rs() * 3);
    for (let k = 0, tries = 0; k < n && tries < 40; tries++) {
      const a = rs() * TAU, d = 9.5 + rs() * 9, x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      /* the side that faces the route stays open, so the door and the lights show */
      if (Math.sin(a + c.rot) > 0.6 && d < 14) continue;
      if (!ok(x, z)) continue;
      list.push({ x, z, y: heightAt(x, z) - 0.15, variant: Math.floor(rs() * 3), rot: rs() * TAU, s: 0.9 + rs() * 0.4, sy: 0.95 + rs() * 0.3, hue: rs(), deco: true });
      k++;
    }
  }
  /* where the route crosses bare snow with no cabin near, a few lit pines stand beside it */
  for (let i = 0; i < rp.length; i += 14) {
    const p = rp[i];
    if (Math.hypot(p.x, p.z) < 190 || heightAt(p.x, p.z) < 3) continue;
    let near = 0;
    for (const t of TREES) if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 < 45 * 45 && ++near >= 2) break;
    if (near >= 2) continue;
    const q = rp[(i + 1) % rp.length], tl = Math.hypot(q.x - p.x, q.z - p.z) || 1, tx = (q.x - p.x) / tl, tz = (q.z - p.z) / tl;
    for (let k = 0, tries = 0; k < 3 && tries < 24; tries++) {
      const off = (22 + rs() * 14) * (k % 2 ? -1 : 1), along = (rs() - 0.5) * 30;
      const x = p.x - tz * off + tx * along, z = p.z + tx * off + tz * along;
      if (!ok(x, z)) continue;
      list.push({ x, z, y: heightAt(x, z) - 0.15, variant: Math.floor(rs() * 3), rot: rs() * TAU, s: 1.0 + rs() * 0.4, sy: 1.0 + rs() * 0.3, hue: rs(), deco: true });
      k++;
    }
  }
  for (const t of list) TREES.push(t);
}

/* A fixed shuffle of the trees by position, so a phone can draw the first share of them. */
const treeRank = (t) => { const h = Math.sin(t.x * 12.9898 + t.z * 78.233) * 43758.5453; return h - Math.floor(h); };
const TREE_KEEP = [0.55, 0.38, 0.24], TREE_KEEP_DECO = [1, 0.7, 0.45];
function buildPines(scene) {
  const defs = PINE_DEFS;
  const mat = paintMaterial({ tints: true });
  const m4 = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), p = new T.Vector3(), s = new T.Vector3();
  const meshes = [];
  defs.forEach((d, v) => {
    let list = TREES.filter((t) => t.variant === v);
    /* phones draw a share of the forest: the town trees and the lit pines by the cabins first, then the forest in a fixed shuffle */
    if (PHONE) list = list.map((t) => ({ t, k: t.town ? -1 : (t.deco ? 0 : 1) + treeRank(t) })).sort((a, b) => a.k - b.k).map((o) => o.t);
    const geo = makePine(d.tiers, d.r0, d.h0, d.trunk);
    const tA = new Float32Array(list.length * 3), tB = new Float32Array(list.length * 3), seed = new Float32Array(list.length);
    const mesh = new T.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => {
      m4.compose(p.set(t.x, t.y - (PHONE ? 0.3 : 0), t.z), q.setFromEuler(e.set(0, t.rot, 0)), s.set(t.s, t.s * t.sy, t.s));
      mesh.setMatrixAt(i, m4);
      const c = new T.Color().setHSL(0.40 + t.hue * 0.07, 0.42, 0.5 + t.hue * 0.12);
      tA[i * 3] = c.r * 1.9; tA[i * 3 + 1] = c.g * 1.9; tA[i * 3 + 2] = c.b * 1.9;
      const w = 0.94 + t.hue * 0.1;
      tB[i * 3] = w; tB[i * 3 + 1] = w; tB[i * 3 + 2] = 1.0;
      seed[i] = t.hue;
    });
    addInstAttr(geo, 'aTintA', tA, 3); addInstAttr(geo, 'aTintB', tB, 3); addInstAttr(geo, 'aSeed', seed, 1);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    meshes.push(mesh);
    /* how many of them each phone detail level draws (the kept trees are always the first ones in the list) */
    if (PHONE) { const keep = TREE_KEEP.map((f, lv) => list.filter((t) => t.town || treeRank(t) < (t.deco ? TREE_KEEP_DECO[lv] : f)).length); cullAdd(mesh, 8.2 * Math.max(...list.map((t) => t.s * t.sy)), keep, [cullAttr(geo.attributes.aTintA), cullAttr(geo.attributes.aTintB), cullAttr(geo.attributes.aSeed)]); }
  });
  return meshes;
}

function buildRocks(scene) {
  const geo = new T.IcosahedronGeometry(1, PHONE ? 0 : 1);
  const pos = geo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
    const f = 1 + 0.26 * Math.sin(x * 5.1 + 1.3) * Math.sin(y * 4.3 + 0.7) + 0.18 * Math.sin(z * 6.7 + 2.1) * Math.sin(x * 3.1);
    pos.setXYZ(k, x * f, y * f * 0.8, z * f);
  }
  geo.computeVertexNormals();
  const ROCK = lin(0x56617a), ROCK_D = lin(0x3d465c), SN = PAL.snow;
  const b = new GeoBuilder();
  b.add(geo, (x, y, z, nx, ny) => (ny > 0.5 ? SN : mix3(ROCK_D, ROCK, sat(0.5 + y * 0.5 + 0.3 * Math.sin(x * 9 + z * 7)))));
  const g = b.build();
  const list = [];
  const tryRock = (x, z, s) => {
    const h = heightAt(x, z);
    if (h < -1.5) return;
    for (const hs of HOUSES) if ((hs.x - x) ** 2 + (hs.z - z) ** 2 < 12 * 12) return;
    for (const c of CABINS) if ((c.x - x) ** 2 + (c.z - z) ** 2 < 16 * 16) return;
    if (Math.hypot(x, z) < 175) return;
    list.push({ x, y: h - s * 0.25, z, s, rot: rr(0, TAU), sy: rr(0.7, 1.3) });
  };
  for (let i = 0; i < 70; i++) { const a = rr(0, TAU), d = rr(16, 46); tryRock(LIGHT.x + Math.cos(a) * d, LIGHT.z + Math.sin(a) * d, rr(1.2, 3.4)); }
  for (let i = 0; i < 60; i++) { const k = 1 + Math.floor(rng() * (RIVER.length - 3)); const p = RIVER[k], o = rr(-26, 26); tryRock(p[0] + o, p[1] + rr(-18, 18), rr(0.7, 1.9)); }
  for (let i = 0; i < 900 && list.length < 230; i++) {
    const a = rr(0, TAU), rad = Math.sqrt(rng()) * 780, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const e = 3, sl = Math.hypot((heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e));
    if (sl < 0.42) continue;
    tryRock(x, z, rr(1.2, 4.5));
  }
  const mesh = new T.InstancedMesh(g, paintMaterial({}), list.length);
  const m4 = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), p = new T.Vector3(), s = new T.Vector3();
  list.forEach((r, i) => {
    m4.compose(p.set(r.x, r.y, r.z), q.setFromEuler(e.set(rr(-0.3, 0.3), r.rot, rr(-0.3, 0.3))), s.set(r.s, r.s * r.sy, r.s));
    mesh.setMatrixAt(i, m4);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  if (PHONE) cullAdd(mesh, 1.7 * Math.max(...list.map((r) => r.s * r.sy)));
  return mesh;
}

/* --------------------------------------------------------------------------
   7. The town
   -------------------------------------------------------------------------- */
const COLLIDERS = [];   // {type:'box',x,y,z,hx,hy,hz,rot} or {type:'cyl',x,z,r,y0,y1}
const BULBS = [];       // {x,y,z,c:[r,g,b], s?: size, mode?: 0 twinkle | 1 blink | 2 chase | 3 sparkle, seq?: place in the pattern}
const ORNAMENTS = [];   // {x,y,z,c:[r,g,b],s, mode?, seq?}
const GLOWS = [];       // {x,y,z,size,c:[r,g,b]}
const LAMPS = [];       // {x,y,z}
const CHIMNEYS = [];    // {x,y,z,house,delivered}
const SKATERS = { mesh: null, list: [] };
const H = Math.PI / 2;     // quarter turn

/* The house shapes, in each kit's own frame. The decorations use these to find
   the roof edges, the door and the front garden of every house. */
const KIT_VOLUMES = [
  [{ cx: 0, cz: 0, w: 9, d: 7, wallH: 4.0, roofH: 3.0, over: 0.55, ridge: 'x' }],
  [{ cx: 0, cz: 0, w: 7, d: 8, wallH: 6.2, roofH: 3.8, over: 0.55, ridge: 'z' }],
  [{ cx: 1.0, cz: -0.75, w: 9, d: 6.5, wallH: 4.2, roofH: 3.2, over: 0.55, ridge: 'x' },
   { cx: -2.9, cz: 2.5, w: 5.2, d: 5.0, wallH: 4.0, roofH: 2.9, over: 0.55, ridge: 'z' }],
  [{ cx: 0, cz: 0, w: 11, d: 7, wallH: 4.0, roofH: 2.7, over: 0.55, ridge: 'x' }],
  [{ cx: 0, cz: 0, w: 6.5, d: 7.5, wallH: 1.5, roofH: 5.8, over: 0.7, ridge: 'z' }],
  [{ cx: 0, cz: 0, w: 8, d: 7, wallH: 3.8, roofH: 4.2, over: 0.55, ridge: 'x' }],
  [{ cx: 0, cz: 0, w: 6.4, d: 5.2, wallH: 2.7, roofH: 2.5, over: 0.6, ridge: 'x' }]
];
/* where the door is on each kit, and where its front garden fence stands */
const KIT_DOORS = [[-1.7, 3.5], [0, 4], [1.5, 2.5], [0, 3.5], [-1.3, 3.75], [-2.2, 3.5], [-1.2, 2.82]];
const KIT_FENCE = [6.4, 6.6, 7.6, 6.6, 6.4, 6.4, 4.6];
const KIT_FENCE_W = [5.5, 4.5, 6.5, 6.5, 4.3, 5.0, 4.4];
/* the roof lines the kits already light themselves, so they are not repeated */
const KIT_SKIP = [[[0]], [[4]], [[0], [4]], [[]], [[4]], [[0]], [[0], [1]]];
/* the giant tree in the square */
const BIGTREE_DEF = { tiers: 7, r0: 7.2, h0: 7.4, trunk: 2.8 };

function houseLocalToWorld(hs, p) {
  const c = Math.cos(hs.rot), s = Math.sin(hs.rot);
  return [hs.x + p[0] * c + p[2] * s, hs.y + p[1], hs.z - p[0] * s + p[2] * c];
}
function nearHouse(x, z, d) {
  for (const hs of HOUSES) if ((hs.x - x) ** 2 + (hs.z - z) ** 2 < d * d) return true;
  for (const c of CABINS) if ((c.x - x) ** 2 + (c.z - z) ** 2 < d * d) return true;
  return false;
}

/* Gable roof in a canonical frame (ridge along X), with a blanket of snow. */
function addGableRoof(add, ridgeLen, spanLen, baseY, roofH, over, roofCol, shingles) {
  const half = spanLen / 2, alpha = Math.atan2(roofH, half), slope = Math.hypot(roofH, half), S = slope + over;
  const ny = Math.cos(alpha), sn = Math.sin(alpha), rw = ridgeLen + 2 * over;
  const snowCol = (x, y) => mix3(PAL.snowSh, PAL.snow, sat(0.55 + y / 0.36 * 0.8));
  /* a point d metres down the slope from the ridge, lifted h above the boards */
  const at = (sg, d, h) => M(0, baseY + roofH - sn * d + ny * h, sg * (Math.cos(alpha) * d + sn * h), sg * alpha, 0, 0);
  for (const sg of [1, -1]) {
    if (!shingles) add(G.box(rw, 0.2, S), roofCol || PAL.roof, at(sg, S / 2, -0.1));
    else {
      /* rows of shingles, for a roof whose colour should show through the snow */
      const rows = 9, rl = S / rows;
      for (let i = 0; i < rows; i++) add(G.box(rw, 0.2, rl + 0.02), i % 2 ? roofCol : shingles, at(sg, (i + 0.5) * rl, -0.1));
    }
    if (!shingles) add(G.rbox(rw - 0.06, 0.36, S - 0.04, 0.16), snowCol, at(sg, S / 2, 0.2));
    else {
      /* snow lies along the ridge and the eaves, the shingles show between */
      add(G.rbox(rw - 0.06, 0.36, S * 0.3, 0.16), snowCol, at(sg, 0.02 + S * 0.15, 0.2));
      add(G.rbox(rw - 0.06, 0.36, S * 0.17, 0.16), snowCol, at(sg, S - 0.03 - S * 0.085, 0.2));
    }
    add(G.cyl(0.25, 0.25, rw - 0.1, 8), PAL.snow, M(0, baseY + roofH - sn * (S - 0.12) + ny * 0.22, sg * Math.cos(alpha) * (S - 0.12) + sg * sn * 0.22, 0, 0, Math.PI / 2));
  }
  add(G.cyl(0.27, 0.27, rw, 8), PAL.snow, M(0, baseY + roofH + 0.12, 0, 0, 0, Math.PI / 2));
}

/* Six house designs and the small scenery cabin. Each returns its geometry, string-light anchor points and chimney top. */
function buildHouseKits() {
  const rs = mulberry32(77);
  const hr = (a, b) => a + (b - a) * rs();

  function volume(b, o) {
    const cx = o.cx || 0, cz = o.cz || 0, w = o.w, d = o.d, wallH = o.wallH, roofH = o.roofH, ridge = o.ridge || 'x', over = o.over === undefined ? 0.55 : o.over;
    b.add(G.rbox(w + 0.3, 2.6, d + 0.3, 0.1), (x, y) => mix3(PAL.stoneD, PAL.stone, sat(0.5 + y / 2.6)), M(cx, -1.1, cz));
    b.add(G.rbox(w, wallH, d, 0.2), (x, y) => { const k = 0.78 + 0.22 * smoothstep(-wallH / 2, -wallH / 2 + 1.7, y); return [k, k, k]; }, M(cx, wallH / 2, cz), [0, 1]);
    if (o.corners !== false) for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(G.box(0.22, wallH, 0.22), PAL.white, M(cx + sx * (w / 2 - 0.02), wallH / 2, cz + sz * (d / 2 - 0.02)));
    const R = M(cx, 0, cz, 0, ridge === 'z' ? Math.PI / 2 : 0, 0);
    const add = (geo, color, m, fx) => b.add(geo, color, R.clone().multiply(m), fx);
    const ridgeLen = ridge === 'z' ? d : w, spanLen = ridge === 'z' ? w : d;
    addGableRoof(add, ridgeLen, spanLen, wallH, roofH, over, o.roofCol);
    for (const sg of [-1, 1]) add(prism(spanLen, roofH, 0.26), [1, 1, 1], M(sg * (ridgeLen / 2 - 0.13), wallH, 0, 0, Math.PI / 2, 0), [0, 1]);
  }
  function win(b, x, y, z, rot, ww, wh, o) {
    const m = M(x, y, z, 0, rot, 0);
    const add = (geo, color, mm, fx) => b.add(geo, color, m.clone().multiply(mm), fx);
    add(G.box(ww + 0.22, wh + 0.22, 0.14), PAL.white, M(0, 0, 0));
    const pw = ww / 2 - 0.04, ph = wh / 2 - 0.04;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) add(G.plane(pw, ph), PAL.warm, M(sx * (pw / 2 + 0.025), sy * (ph / 2 + 0.025), 0.075), [hr(1.7, 3.1), 0]);
    add(G.box(0.07, wh, 0.06), PAL.white, M(0, 0, 0.08));
    add(G.box(ww, 0.07, 0.06), PAL.white, M(0, 0, 0.08));
    add(G.box(ww + 0.4, 0.1, 0.3), PAL.white, M(0, -wh / 2 - 0.14, 0.13));
    add(G.sph(0.17, 6, 4), PAL.snow, M(0, -wh / 2 - 0.03, 0.22, 0, 0, 0, (ww + 0.3) / 0.34, 0.5, 0.8));
    if (!o || o.shutters !== false) for (const sx of [-1, 1]) add(G.box(ww * 0.44, wh + 0.14, 0.07), [1, 1, 1], M(sx * (ww / 2 + ww * 0.22 + 0.12), 0, 0.05), [0, 2]);
  }
  function door(b, x, z, rot) {
    const m = M(x, 0, z, 0, rot, 0);
    const add = (geo, color, mm, fx) => b.add(geo, color, m.clone().multiply(mm), fx);
    add(G.box(1.5, 2.45, 0.16), PAL.white, M(0, 1.22, 0));
    add(G.rbox(1.2, 2.2, 0.12, 0.04), [1, 1, 1], M(0, 1.1, 0.05), [0, 2]);
    add(G.plane(0.8, 0.34), PAL.warm, M(0, 1.92, 0.115), [1.7, 0]);
    add(G.tor(0.27, 0.075, 6, 12), PAL.green, M(0, 1.38, 0.13));
    for (let i = 0; i < 4; i++) add(G.sph(0.05, 5, 4), PAL.red, M(Math.cos(i * 1.57 + 0.78) * 0.27, 1.38 + Math.sin(i * 1.57 + 0.78) * 0.27, 0.19));
    add(G.sph(0.05, 6, 4), PAL.gold, M(0.42, 1.05, 0.13));
    add(G.rbox(2.0, 0.3, 0.9, 0.08), PAL.stone, M(0, 0.12, 0.5));
    add(G.sph(0.3, 6, 4), PAL.snow, M(-0.75, 0.3, 0.55, 0, 0, 0, 1.1, 0.5, 1.1));
  }
  function chimney(b, x, z, baseY, topY, w) {
    w = w || 1.0;
    const h = topY - baseY;
    b.add(G.rbox(w, h, w, 0.07), (xx, yy) => mix3(PAL.brickD, PAL.brick, sat(0.5 + yy / h + 0.25 * Math.sin(yy * 7))), M(x, baseY + h / 2, z));
    b.add(G.rbox(w + 0.26, 0.24, w + 0.26, 0.06), PAL.brickD, M(x, topY - 0.1, z));
    b.add(G.rbox(w + 0.34, 0.3, w + 0.34, 0.14), PAL.snow, M(x, topY + 0.12, z));
    b.add(G.box(w * 0.5, 0.1, w * 0.5), PAL.dark, M(x, topY + 0.29, z));
    return [x, topY + 0.32, z];
  }
  function bulbLine(out, a, b, n, sag) {
    const swags = Math.max(1, Math.round(n / 4));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) - (sag || 0.12) * (0.5 - 0.5 * Math.cos(t * TAU * swags)), lerp(a[2], b[2], t)]);
    }
  }
  const done = (b, bulbs, ch, dims) => Object.assign({ geo: b.build(), bulbs, chimney: ch }, dims);

  /* 0: cottage */
  const v0 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { w: 9, d: 7, wallH: 4.0, roofH: 3.0 });
    door(b, -1.7, 3.5, 0);
    win(b, 1.7, 2.15, 3.5, 0, 1.5, 1.5);
    win(b, -2.2, 2.15, -3.5, Math.PI, 1.4, 1.4); win(b, 2.2, 2.15, -3.5, Math.PI, 1.4, 1.4);
    win(b, 4.5, 2.15, 0, H, 1.3, 1.4); win(b, -4.5, 2.15, 0, -H, 1.3, 1.4);
    const ch = chimney(b, -2.7, -0.9, 4.4, 7.6);
    bulbLine(bulbs, [-4.9, 3.82, 4.06], [4.9, 3.82, 4.06], 13);
    return done(b, bulbs, ch, { w: 9, d: 7, wallH: 4.0, roofH: 3.0, ridge: 'x' });
  };
  /* 1: tall gable-fronted house */
  const v1 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { w: 7, d: 8, wallH: 6.2, roofH: 3.8, ridge: 'z' });
    door(b, 0, 4, 0);
    for (const sx of [-1, 1]) {
      win(b, sx * 1.95, 1.95, 4, 0, 1.15, 1.45); win(b, sx * 1.95, 4.7, 4, 0, 1.15, 1.45);
      win(b, 3.5, 1.95, sx * 1.9, H, 1.15, 1.4); win(b, 3.5, 4.7, sx * 1.9, H, 1.15, 1.4);
      win(b, -3.5, 1.95, sx * 1.9, -H, 1.15, 1.4); win(b, -3.5, 4.7, sx * 1.9, -H, 1.15, 1.4);
      win(b, sx * 1.6, 4.7, -4, Math.PI, 1.15, 1.4);
    }
    win(b, 0, 7.75, 4, 0, 0.9, 0.9, { shutters: false });
    const ch = chimney(b, 2.2, -1.6, 6.0, 10.5);   /* the mouth must stand clear of the ridge */
    bulbLine(bulbs, [-3.85, 6.0, 4.4], [0, 9.8, 4.4], 6); bulbLine(bulbs, [0, 9.8, 4.4], [3.85, 6.0, 4.4], 6);
    return done(b, bulbs, ch, { w: 7, d: 8, wallH: 6.2, roofH: 3.8, ridge: 'z' });
  };
  /* 2: L-shaped house */
  const v2 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { cx: 1.0, cz: -0.75, w: 9, d: 6.5, wallH: 4.2, roofH: 3.2 });
    volume(b, { cx: -2.9, cz: 2.5, w: 5.2, d: 5.0, wallH: 4.0, roofH: 2.9, ridge: 'z' });
    door(b, 1.5, 2.5, 0);
    win(b, 4.1, 2.15, 2.5, 0, 1.4, 1.5);
    win(b, -2.9, 2.1, 5.0, 0, 1.7, 1.5);
    win(b, -5.5, 2.1, 2.5, -H, 1.3, 1.4); win(b, 5.5, 2.15, -0.75, H, 1.3, 1.4);
    win(b, -1.2, 2.15, -4.0, Math.PI, 1.4, 1.4); win(b, 3.2, 2.15, -4.0, Math.PI, 1.4, 1.4);
    const ch = chimney(b, 0.4, 0.4, 5.0, 8.0);
    bulbLine(bulbs, [-0.1, 3.68, 3.06], [5.9, 3.68, 3.06], 8);
    bulbLine(bulbs, [-5.85, 3.8, 5.4], [-2.9, 6.7, 5.4], 5); bulbLine(bulbs, [-2.9, 6.7, 5.4], [0.05, 3.8, 5.4], 5);
    return done(b, bulbs, ch, { w: 11, d: 9, wallH: 4.2, roofH: 3.2, ridge: 'x', ox: 0, oz: 0.5 });
  };
  /* 3: farmhouse with a porch */
  const v3 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { w: 11, d: 7, wallH: 4.0, roofH: 2.7 });
    b.add(G.rbox(11, 0.36, 2.3, 0.08), PAL.wood, M(0, 0.18, 4.65));
    for (const px of [-5.2, -1.75, 1.75, 5.2]) b.add(G.cyl(0.1, 0.1, 2.6, 8), PAL.white, M(px, 1.66, 5.6));
    b.add(G.box(11.6, 0.16, 2.9), PAL.roof, M(0, 3.02, 4.72, 0.16, 0, 0));
    b.add(G.rbox(11.5, 0.3, 2.85, 0.13), PAL.snow, M(0, 3.22, 4.76, 0.16, 0, 0));
    for (const px of [-3.48, 3.48]) { b.add(G.box(3.3, 0.08, 0.08), PAL.white, M(px, 0.98, 5.6)); b.add(G.box(3.3, 0.08, 0.08), PAL.white, M(px, 0.58, 5.6)); }
    door(b, 0, 3.5, 0);
    win(b, -3.3, 2.1, 3.5, 0, 1.4, 1.5); win(b, 3.3, 2.1, 3.5, 0, 1.4, 1.5);
    win(b, 5.5, 2.1, 0, H, 1.3, 1.4); win(b, -5.5, 2.1, 0, -H, 1.3, 1.4);
    for (const px of [-3.4, 0, 3.4]) win(b, px, 2.1, -3.5, Math.PI, 1.3, 1.4);
    const ch = chimney(b, 3.7, -1.2, 4.5, 7.5);
    bulbLine(bulbs, [-5.7, 2.72, 6.18], [5.7, 2.72, 6.18], 14);
    return done(b, bulbs, ch, { w: 11, d: 9.4, wallH: 4.0, roofH: 2.7, ridge: 'x', oz: 1.2 });
  };
  /* 4: A-frame log cabin */
  const v4 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { w: 6.5, d: 7.5, wallH: 1.5, roofH: 5.8, ridge: 'z', over: 0.7, corners: false, roofCol: lin(0x5a4034) });
    for (const ly of [0.3, 0.8, 1.3]) {
      for (const sz of [-1, 1]) b.add(G.cyl(0.27, 0.27, 6.6, 8), [1, 1, 1], M(0, ly, sz * 3.75, 0, 0, H), [0, 1]);
      for (const sx of [-1, 1]) b.add(G.cyl(0.27, 0.27, 7.6, 8), [1, 1, 1], M(sx * 3.25, ly, 0, H, 0, 0), [0, 1]);
    }
    b.add(G.rbox(5.2, 0.32, 1.9, 0.06), PAL.wood, M(0, 0.16, 4.7));
    b.add(G.rbox(2.0, 0.2, 0.6, 0.05), PAL.woodD, M(0, 0.1, 5.9));
    door(b, -1.3, 3.75, 0);
    win(b, 1.35, 1.85, 3.75, 0, 1.3, 1.1, { shutters: false });
    win(b, 0, 4.3, 3.75, 0, 1.4, 1.8, { shutters: false });
    win(b, 3.25, 1.1, 0, H, 1.1, 0.8, { shutters: false }); win(b, -3.25, 1.1, 0, -H, 1.1, 0.8, { shutters: false });
    win(b, 0, 1.1, -3.75, Math.PI, 1.1, 0.8, { shutters: false });
    const ch = chimney(b, 1.5, -2.2, 3.2, 7.8, 0.9);   /* the mouth must stand clear of the ridge */
    bulbLine(bulbs, [-3.9, 1.3, 4.3], [0, 7.05, 4.3], 8); bulbLine(bulbs, [0, 7.05, 4.3], [3.9, 1.3, 4.3], 8);
    return done(b, bulbs, ch, { w: 6.5, d: 7.5, wallH: 1.5, roofH: 5.8, ridge: 'z' });
  };
  /* 5: steep cottage with a dormer */
  const v5 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { w: 8, d: 7, wallH: 3.8, roofH: 4.2 });
    b.add(G.rbox(1.9, 1.5, 1.7, 0.08), [1, 1, 1], M(1.4, 5.3, 2.05), [0, 1]);
    const R = M(1.4, 0, 2.05, 0, H, 0);
    addGableRoof((geo, color, m, fx) => b.add(geo, color, R.clone().multiply(m), fx), 1.9, 1.9, 6.05, 1.0, 0.25);
    b.add(prism(1.9, 1.0, 0.2), [1, 1, 1], M(1.4, 6.05, 2.82, 0, H, 0), [0, 1]);
    win(b, 1.4, 5.3, 2.9, 0, 1.1, 1.1, { shutters: false });
    door(b, -2.2, 3.5, 0);
    win(b, 1.4, 2.05, 3.5, 0, 1.5, 1.5);
    win(b, -2.0, 2.05, -3.5, Math.PI, 1.4, 1.4); win(b, 2.0, 2.05, -3.5, Math.PI, 1.4, 1.4);
    win(b, 4.0, 2.05, 0, H, 1.3, 1.4); win(b, -4.0, 2.05, 0, -H, 1.3, 1.4);
    const ch = chimney(b, -2.8, -1.0, 4.8, 8.2);
    bulbLine(bulbs, [-4.4, 3.22, 4.06], [4.4, 3.22, 4.06], 12);
    return done(b, bulbs, ch, { w: 8, d: 7, wallH: 3.8, roofH: 4.2, ridge: 'x' });
  };
  /* 6: the small log cabin that stands beside the route (scenery: nothing is delivered here) */
  const v6 = () => {
    const b = new GeoBuilder(), bulbs = [];
    volume(b, { w: 6.4, d: 5.2, wallH: 2.7, roofH: 2.5, over: 0.6, corners: false, roofCol: lin(0x4a382f) });
    for (const ly of [0.35, 0.85, 1.35, 1.85]) {
      for (const sz of [-1, 1]) b.add(G.cyl(0.25, 0.25, 6.5, 8), [1, 1, 1], M(0, ly, sz * 2.6, 0, 0, H), [0, 1]);
      for (const sx of [-1, 1]) b.add(G.cyl(0.25, 0.25, 5.3, 8), [1, 1, 1], M(sx * 3.2, ly, 0, H, 0, 0), [0, 1]);
    }
    /* the door and the windows stand a little proud of the logs, so the logs never hide them */
    door(b, -1.2, 2.82, 0);
    win(b, 1.5, 1.6, 2.82, 0, 1.2, 1.0, { shutters: false });
    win(b, 3.42, 1.6, 0, H, 1.1, 0.9, { shutters: false }); win(b, -3.42, 1.6, 0, -H, 1.1, 0.9, { shutters: false });
    win(b, 0.5, 1.6, -2.82, Math.PI, 1.2, 1.0, { shutters: false });
    const ch = chimney(b, 1.9, -1.1, 2.9, 5.9, 0.8);
    bulbLine(bulbs, [-3.8, 2.47, 3.17], [3.8, 2.47, 3.17], 9);
    bulbLine(bulbs, [-3.8, 2.47, -3.17], [3.8, 2.47, -3.17], 9);
    return done(b, bulbs, ch, { w: 6.4, d: 5.2, wallH: 2.7, roofH: 2.5, ridge: 'x' });
  };
  return [v0(), v1(), v2(), v3(), v4(), v5(), v6()];
}
let _houseKits = null;
function houseKits() { return _houseKits || (_houseKits = buildHouseKits()); }

/* ---- Phones: far houses as a plain shape ------------------------------------------------ */
const HOUSE_LOD = { groups: [] };
function lowHouseGeo(kit) {
  const b = new GeoBuilder();
  const w = kit.w, d = kit.d, wallH = kit.wallH, roofH = kit.roofH, ox = kit.ox || 0, oz = kit.oz || 0, rz = kit.ridge === 'z';
  const wall = (x, y) => { const k = 0.78 + 0.22 * smoothstep(-wallH / 2, -wallH / 2 + 1.7, y); return [k, k, k]; };
  b.add(G.box(w, wallH, d), wall, M(ox, wallH / 2, oz), [0, 1]);
  const half = (rz ? w : d) / 2 + 0.5, len = (rz ? d : w) + 1.0;
  b.add(prism(half * 2, roofH, len), PAL.snow, M(ox, wallH, oz, 0, rz ? 0 : Math.PI / 2, 0));
  const ch = kit.chimney;
  b.add(G.box(1.0, ch[1] - wallH, 1.0), PAL.brick, M(ch[0], (ch[1] + wallH) / 2, ch[2]));
  /* two lit windows on each long side, so a far house still glows */
  const wy = Math.min(2.1, wallH * 0.55);
  for (const sg of [1, -1]) for (const sx of [-1, 1]) {
    b.add(G.plane(1.3, 1.3), PAL.warm, M(ox + sx * w * 0.25, wy, oz + sg * (d / 2 + 0.06), 0, sg > 0 ? 0 : Math.PI, 0), [2.4, 0]);
    b.add(G.plane(1.3, 1.3), PAL.warm, M(ox + sg * (w / 2 + 0.06), wy, oz + sx * d * 0.25, 0, sg * H, 0), [2.4, 0]);
  }
  return b.build();
}
function houseLodAdd(full, items, lowGeo) {
  const n = items.length;
  const low = new T.InstancedMesh(lowGeo, full.material, n);
  const tA = new Float32Array(n * 3), tB = new Float32Array(n * 3), seed = new Float32Array(n);
  addInstAttr(lowGeo, 'aTintA', tA, 3); addInstAttr(lowGeo, 'aTintB', tB, 3); addInstAttr(lowGeo, 'aSeed', seed, 1);
  low.frustumCulled = false; low.matrixAutoUpdate = false; low.count = 0;
  full.instanceMatrix.setUsage(T.DynamicDrawUsage); low.instanceMatrix.setUsage(T.DynamicDrawUsage);
  full.parent.add(low);
  HOUSE_LOD.groups.push({ full: full, low: low, items: items });
}
/* Each house goes into the full mesh or the plain one, by its distance from the camera. */
function updateHouseLod(cx, cz, nearR) {
  for (const g of HOUSE_LOD.groups) {
    const fm = g.full.instanceMatrix.array, lm = g.low.instanceMatrix.array, fa = g.full.geometry.attributes, la = g.low.geometry.attributes;
    let nf = 0, nl = 0;
    for (const h of g.items) {
      const dist = Math.hypot(h.x - cx, h.z - cz);
      h.near = h.near ? dist < nearR + 12 : dist < nearR;
      if (h.near) { fm.set(h.m, nf * 16); fa.aTintA.array.set(h.tA, nf * 3); fa.aTintB.array.set(h.tB, nf * 3); fa.aSeed.array[nf] = h.seed; nf++; }
      else { lm.set(h.m, nl * 16); la.aTintA.array.set(h.tA, nl * 3); la.aTintB.array.set(h.tB, nl * 3); la.aSeed.array[nl] = h.seed; nl++; }
    }
    g.full.count = nf; g.low.count = nl;
    g.full.instanceMatrix.needsUpdate = true; g.low.instanceMatrix.needsUpdate = true;
    fa.aTintA.needsUpdate = true; fa.aTintB.needsUpdate = true; fa.aSeed.needsUpdate = true;
    la.aTintA.needsUpdate = true; la.aTintB.needsUpdate = true; la.aSeed.needsUpdate = true;
  }
}

function buildHouses(scene) {
  const kits = houseKits();
  const mat = paintMaterial({ tints: true });
  const groups = kits.map(() => []);
  HOUSES.forEach((hs) => groups[hs.variant].push(hs));
  const MULTI = [1, 4, 2, 3, 5];
  kits.forEach((kit, v) => {
    const list = groups[v];
    if (!list.length) return;
    const mesh = new T.InstancedMesh(kit.geo, mat, list.length);
    const tA = new Float32Array(list.length * 3), tB = new Float32Array(list.length * 3), seed = new Float32Array(list.length);
    list.forEach((hs, i) => {
      hs.y = heightAt(hs.x, hs.z);
      mesh.setMatrixAt(i, M(hs.x, hs.y, hs.z, 0, hs.rot, 0));
      tA.set(lin(hs.wall), i * 3); tB.set(lin(hs.trim), i * 3); seed[i] = rng();
      const ch = houseLocalToWorld(hs, kit.chimney);
      hs.chimney = ch;
      CHIMNEYS.push({ x: ch[0], y: ch[1], z: ch[2], house: hs, delivered: false });
      kit.bulbs.forEach((p, k) => {
        const w = houseLocalToWorld(hs, p);
        BULBS.push({ x: w[0], y: w[1], z: w[2], c: BULB_COLS[hs.multi ? MULTI[k % 5] : hs.lights], s: 1.25, mode: 1, seq: k });
      });
      const fr = houseLocalToWorld(hs, [0, 2.3, kit.d / 2 + 1.0]);
      GLOWS.push({ x: fr[0], y: fr[1], z: fr[2], size: 8.5, c: [0.3, 0.17, 0.07] });
      GROUND.shadows.push({ kind: 'box', x: hs.x, z: hs.z, w: kit.w, d: kit.d, rot: hs.rot, h: kit.wallH + kit.roofH * 0.55 });
      GROUND.pools.push({ x: fr[0], z: fr[2], r: 4.2, s: 0.4 });
      const ox = kit.ox || 0, oz = kit.oz || 0, c = Math.cos(hs.rot), s = Math.sin(hs.rot);
      const bx = hs.x + ox * c + oz * s, bz = hs.z - ox * s + oz * c;
      const hx = kit.ridge === 'z' ? kit.d / 2 : kit.w / 2, hz = kit.ridge === 'z' ? kit.w / 2 : kit.d / 2;
      COLLIDERS.push({ type: 'box', x: bx, y: hs.y + kit.wallH / 2, z: bz, hx: kit.w / 2, hy: kit.wallH / 2, hz: kit.d / 2, rot: hs.rot });
      const roof = { base: hs.y + kit.wallH, h: kit.roofH, half: (kit.ridge === 'z' ? kit.w : kit.d) / 2, z: kit.ridge === 'z' };
      COLLIDERS.push({ type: 'box', x: bx, y: hs.y + kit.wallH + kit.roofH * 0.25, z: bz, hx: kit.w / 2, hy: kit.roofH * 0.25, hz: kit.d / 2, rot: hs.rot, roof });
      COLLIDERS.push({ type: 'box', x: bx, y: hs.y + kit.wallH + kit.roofH * 0.75, z: bz, hx: hx * 0.5, hy: kit.roofH * 0.25, hz: hz * 0.5, rot: hs.rot, roof });
    });
    addInstAttr(kit.geo, 'aTintA', tA, 3); addInstAttr(kit.geo, 'aTintB', tB, 3); addInstAttr(kit.geo, 'aSeed', seed, 1);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    /* phones: the houses beyond a certain distance are drawn as a plain shape with lit windows instead of the full model */
    if (PHONE) houseLodAdd(mesh, list.map((hs, i) => ({ x: hs.x, z: hs.z, m: mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16), tA: tA.slice(i * 3, i * 3 + 3), tB: tB.slice(i * 3, i * 3 + 3), seed: seed[i], near: true })), lowHouseGeo(kit));
  });
}

/* The scenery cabins: one instanced mesh, lights along the eaves, no delivery chimney. */
function buildCabins(scene) {
  if (!CABINS.length) return;
  const kit = houseKits()[6];
  const mesh = new T.InstancedMesh(kit.geo, paintMaterial({ tints: true }), CABINS.length);
  const tA = new Float32Array(CABINS.length * 3), tB = new Float32Array(CABINS.length * 3), seed = new Float32Array(CABINS.length);
  CABINS.forEach((hs, i) => {
    hs.y = heightAt(hs.x, hs.z);
    mesh.setMatrixAt(i, M(hs.x, hs.y, hs.z, 0, hs.rot, 0));
    tA.set(lin(hs.wall), i * 3); tB.set(lin(hs.trim), i * 3); seed[i] = rng();
    kit.bulbs.forEach((p, k) => {
      const w = houseLocalToWorld(hs, p);
      BULBS.push({ x: w[0], y: w[1], z: w[2], c: BULB_COLS[hs.lights], s: 1.25, mode: 1, seq: k });
    });
    const fr = houseLocalToWorld(hs, [0, 2.0, kit.d / 2 + 1.0]);
    GLOWS.push({ x: fr[0], y: fr[1], z: fr[2], size: 7.5, c: [0.3, 0.17, 0.07] });
    GROUND.shadows.push({ kind: 'box', x: hs.x, z: hs.z, w: kit.w, d: kit.d, rot: hs.rot, h: kit.wallH + kit.roofH * 0.55 });
    GROUND.pools.push({ x: fr[0], z: fr[2], r: 4.0, s: 0.4 });
    COLLIDERS.push({ type: 'box', x: hs.x, y: hs.y + kit.wallH / 2, z: hs.z, hx: kit.w / 2, hy: kit.wallH / 2, hz: kit.d / 2, rot: hs.rot });
    COLLIDERS.push({ type: 'box', x: hs.x, y: hs.y + kit.wallH + kit.roofH * 0.25, z: hs.z, hx: kit.w / 2, hy: kit.roofH * 0.25, hz: kit.d / 2, rot: hs.rot });
    COLLIDERS.push({ type: 'box', x: hs.x, y: hs.y + kit.wallH + kit.roofH * 0.75, z: hs.z, hx: kit.w / 2 * 0.5, hy: kit.roofH * 0.25, hz: kit.d / 2 * 0.5, rot: hs.rot });
  });
  addInstAttr(kit.geo, 'aTintA', tA, 3); addInstAttr(kit.geo, 'aTintB', tB, 3); addInstAttr(kit.geo, 'aSeed', seed, 1);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
}

/* Street lamps: iron post, glowing lantern, a soft cone of light and a pool on the snow. */
function placeLamps() {
  for (const c of CABINS) { const p = houseLocalToWorld(c, [3.4, 0, 5.4]); LAMPS.push({ x: p[0], y: heightAt(p[0], p[2]), z: p[2] }); }
  for (const s of STREETS) {
    let acc = 10, side = 1;
    for (let i = 0; i < s.pts.length - 1; i++) {
      const ax = s.pts[i][0], az = s.pts[i][1], bx = s.pts[i + 1][0], bz = s.pts[i + 1][1];
      const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      while (acc < len) {
        const x = ax + dx * acc - dz * side * (s.w + 2.6), z = az + dz * acc + dx * side * (s.w + 2.6);
        if (!nearHouse(x, z, 6.5) && Math.hypot(x - BIGTREE.x, z - BIGTREE.z) > 12) LAMPS.push({ x, y: heightAt(x, z), z });
        acc += 31; side = -side;
      }
      acc -= len;
    }
  }
}
function makeLampGeo() {
  const b = new GeoBuilder();
  /* a candy-cane post: red and white stripes with a crook at the top */
  const CANE = lin(0xd9343a), STRIPE = lin(0xf7f2e6);
  b.add(G.cyl(0.16, 0.2, 0.3, 8), PAL.iron, M(0, 0.15, 0));
  for (let i = 0; i < 8; i++) {
    const h = 0.425;
    b.add(G.cyl(0.085, 0.095, h, 6, PHONE), i % 2 ? CANE : STRIPE, M(0, 0.3 + h * (i + 0.5), 0));
  }
  b.add(G.tube([[0, 3.6, 0], [0.28, 3.78, 0], [0.5, 3.58, 0], [0.46, 3.24, 0], [0.28, 3.14, 0]], 0.075, 12, 5), CANE, M(0, 0, 0));
  b.add(G.cyl(0.27, 0.1, 0.18, 8), PAL.iron, M(0, 3.72, 0));
  b.add(G.rbox(0.36, 0.46, 0.36, 0.06), PAL.warm, M(0, 4.02, 0), [3.6, 0]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(G.box(0.045, 0.5, 0.045), PAL.iron, M(sx * 0.18, 4.02, sz * 0.18));
  b.add(G.cone(0.34, 0.26, 8), PAL.iron, M(0, 4.4, 0));
  b.add(G.sph(0.22, 7, 5), PAL.snow, M(0, 4.47, 0, 0, 0, 0, 1.2, 0.5, 1.2));
  return b.build();
}
function buildLamps(scene) {
  const mesh = new T.InstancedMesh(makeLampGeo(), paintMaterial({}), LAMPS.length);
  const coneGeo = G.cone(3.4, 3.8, 14, true);
  const cones = new T.InstancedMesh(coneGeo, coneMaterial(0xffb060, 0.2, 0.9), LAMPS.length);
  LAMPS.forEach((l, i) => {
    mesh.setMatrixAt(i, M(l.x, l.y, l.z));
    cones.setMatrixAt(i, M(l.x, l.y + 3.85 - 1.9, l.z));
    GLOWS.push({ x: l.x, y: l.y + 4.02, z: l.z, size: 3.6, c: [1.0, 0.6, 0.26] });
    GROUND.pools.push({ x: l.x, z: l.z, r: 7.5, s: 1.0 });
    GROUND.shadows.push({ kind: 'blob', x: l.x, z: l.z, r: 0.5, h: 4.4 });
    COLLIDERS.push({ type: 'cyl', x: l.x, z: l.z, r: 0.35, y0: l.y, y1: l.y + 4.6 });
  });
  for (const m of [mesh, cones]) { m.instanceMatrix.needsUpdate = true; m.frustumCulled = false; m.matrixAutoUpdate = false; scene.add(m); }
  cones.renderOrder = 5;
  if (PHONE) { cullAdd(mesh, 4.8); cullAdd(cones, 4.0); }
}

function buildBulbs(scene) {
  /* phones: a cheaper bulb, and three in eight of them (a quarter, then an eighth, as the detail drops), spread evenly along each string */
  const rank = (i) => { const m = i & 7; return m === 0 ? 0 : m === 4 ? 1 : m === 2 ? 2 : m === 6 ? 3 : 4; };
  const order = BULBS.map((b, i) => i);
  if (PHONE) order.sort((a, b) => rank(a) - rank(b) || a - b);
  const phases = BULBS.map(() => rng());   /* one draw per bulb, in the same order as on desktop */
  const n = PHONE ? order.filter((i) => rank(i) <= 2).length : BULBS.length;
  const geo = PHONE ? new T.OctahedronGeometry(0.17, 0) : new T.IcosahedronGeometry(0.17, 0);
  const mesh = new T.InstancedMesh(geo, bulbMaterial(2.0, 0.002), n);
  const tint = new Float32Array(n * 3), phase = new Float32Array(n), blink = new Float32Array(n * 2);
  order.forEach((bi, i) => {
    if (PHONE && rank(bi) > 2) return;
    const b = BULBS[bi];
    mesh.setMatrixAt(i, M(b.x, b.y, b.z, 0, 0, 0, b.s || 1));
    tint.set(b.c.map((v) => v * (b.g || 1)), i * 3); phase[i] = phases[bi];
    blink[i * 2] = b.mode || 0; blink[i * 2 + 1] = b.seq || 0;
  });
  addInstAttr(geo, 'aTint', tint, 3); addInstAttr(geo, 'aPhase', phase, 1); addInstAttr(geo, 'aBlink', blink, 2);
  mesh.instanceMatrix.needsUpdate = true; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  if (PHONE) cullAdd(mesh, 0.4, [2, 1, 0].map((lv) => order.filter((i) => rank(i) <= lv).length), [cullAttr(geo.attributes.aTint), cullAttr(geo.attributes.aPhase), cullAttr(geo.attributes.aBlink)]);
  const ogeo = PHONE ? new T.IcosahedronGeometry(0.3, 0) : new T.IcosahedronGeometry(0.3, 1);
  const omesh = new T.InstancedMesh(ogeo, bulbMaterial(1.7, 0.0026), ORNAMENTS.length);
  const ot = new Float32Array(ORNAMENTS.length * 3), op = new Float32Array(ORNAMENTS.length), ob = new Float32Array(ORNAMENTS.length * 2);
  ORNAMENTS.forEach((o, i) => {
    omesh.setMatrixAt(i, M(o.x, o.y, o.z, 0, 0, 0, o.s));
    ot.set(o.c.map((v) => v * (o.g || 1)), i * 3); op[i] = rng();
    ob[i * 2] = o.mode || 0; ob[i * 2 + 1] = o.seq || 0;
  });
  addInstAttr(ogeo, 'aTint', ot, 3); addInstAttr(ogeo, 'aPhase', op, 1); addInstAttr(ogeo, 'aBlink', ob, 2);
  omesh.instanceMatrix.needsUpdate = true; omesh.frustumCulled = false; omesh.matrixAutoUpdate = false;
  scene.add(omesh);
  if (PHONE) cullAdd(omesh, 0.32 * Math.max(...ORNAMENTS.map((o) => o.s)), null, [cullAttr(ogeo.attributes.aTint), cullAttr(ogeo.attributes.aPhase), cullAttr(ogeo.attributes.aBlink)]);
}

/* ---- Presents (used under the big tree and for the ones you drop) ------------ */
const PRESENT_COLORS = [[0xd9343a, 0xffd75e], [0x2f7fd1, 0xffffff], [0x2fa56a, 0xff5a5a], [0xf2b632, 0xc0282c], [0x8a4fc7, 0xffd75e], [0xf07a2a, 0xffffff]];
/* A present: the box, a lid that sits a little proud of it, two bands of ribbon, and a bow of four loops, a knot and two tails. */
function presentParts(add, w, r, fa, fb) {
  const lid = mix3(w, [1, 1, 1], 0.16);
  add(G.rbox(0.86, 0.56, 0.86, 0.05), w, M(0, 0.28, 0), fa);
  add(G.rbox(0.93, 0.2, 0.93, 0.06), lid, M(0, 0.6, 0), fa);
  add(G.box(0.95, 0.72, 0.2), r, M(0, 0.36, 0), fb);
  add(G.box(0.2, 0.72, 0.95), r, M(0, 0.36, 0), fb);
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    add(G.tor(0.125, 0.042, 6, 12), r, M(Math.cos(a) * 0.17, 0.8, Math.sin(a) * 0.17, 0, -a, 0.3, 1.3, 0.8, 1.7), fb);
  }
  for (const sg of [-1, 1]) add(G.box(0.1, 0.025, 0.34), r, M(sg * 0.13, 0.715, 0.2, 0, sg * 0.55, 0), fb);
  add(G.sph(0.075, 8, 6), r, M(0, 0.77, 0, 0, 0, 0, 1, 0.8, 1), fb);
}
function makePresentGeo(wrapHex, ribbonHex, fxA, fxB) {
  const b = new GeoBuilder();
  presentParts((geo, color, m, fx) => b.add(geo, color, m, fx), lin(wrapHex), lin(ribbonHex), fxA || [0.1, 0], fxB || [0.24, 0]);
  return b.build();
}
/* The same present added straight into another builder, where it keeps its own colours. */
function addPresent(b, wrapHex, ribbonHex, m, fxA, fxB) {
  presentParts((geo, color, mm, fx) => b.add(geo, color, m.clone().multiply(mm), fx), lin(wrapHex), lin(ribbonHex), fxA || [0.1, 0], fxB || [0.24, 0]);
}
/* ---- The town square --------------------------------------------------------- */
/* The square's props and every decoration are gathered in one builder and
   drawn as a single mesh, so the decorations cost no extra draw calls. */
const TOWN_PROPS = new GeoBuilder();
function roundedRectPoints(hw, hd, r, seg) {
  const out = [];
  const corners = [[hw - r, hd - r, 0], [-(hw - r), hd - r, H], [-(hw - r), -(hd - r), Math.PI], [hw - r, -(hd - r), Math.PI + H]];
  for (const c of corners) for (let i = 0; i <= seg; i++) { const a = c[2] + (i / seg) * H; out.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]); }
  return out;
}
function buildSquare(scene) {
  const Y = TOWN_Y;
  /* The giant Christmas tree. Its lights, baubles, presents and star are
     added with the rest of the decorations, in 7d. */
  const treeGeo = makePine(BIGTREE_DEF.tiers, BIGTREE_DEF.r0, BIGTREE_DEF.h0, BIGTREE_DEF.trunk);
  /* the needles glow faintly, as if lit by the hundreds of bulbs they carry */
  { const col = treeGeo.attributes.aColor, fx = treeGeo.attributes.aFx; for (let i = 0; i < col.count; i++) if (col.getY(i) > col.getX(i)) fx.setX(i, 0.1); }
  const tree = new T.Mesh(treeGeo, paintMaterial({}));
  tree.position.set(BIGTREE.x, Y - 0.2, BIGTREE.z);
  tree.updateMatrix(); tree.matrixAutoUpdate = false;
  scene.add(tree);
  const treeTop = Y - 0.2 + pineTiers(BIGTREE_DEF).top;
  const props = TOWN_PROPS;
  /* a drift of snow round the foot of the tree */
  props.add(G.tor(6.6, 0.7, 8, 28), PAL.snow, M(BIGTREE.x, Y + 0.1, BIGTREE.z, H, 0, 0, 1, 1, 0.6));
  GROUND.shadows.push({ kind: 'blob', x: BIGTREE.x, z: BIGTREE.z, r: 7.4, h: 22 });
  /* a small pool of warm light at the foot of the tree; the plaza beyond it keeps the colour of the snow */
  GROUND.pools.push({ x: BIGTREE.x, z: BIGTREE.z, r: 13, s: 0.21 });
  COLLIDERS.push({ type: 'cyl', x: BIGTREE.x, z: BIGTREE.z, r: 4.8, y0: Y, y1: treeTop + 2, cone: [7.8, 1.2] });
  /* Rink boards */
  const pts = roundedRectPoints(RINK.w / 2, RINK.d / 2, 6, 9);
  /* the boards stand open at two places: a small gate on the south-east corner and the main entrance on the north-west one */
  const gapSeg = (i) => i === 3 || (i >= 3 + pts.length / 2 && i <= 5 + pts.length / 2);
  for (let i = 0; i < pts.length; i++) {
    if (gapSeg(i)) continue;
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, len = Math.hypot(b[0] - a[0], b[1] - a[1]), rot = Math.atan2(b[0] - a[0], b[1] - a[1]);
    props.add(G.box(0.22, 0.95, len + 0.06), PAL.white, M(RINK.x + mx, Y + 0.47, RINK.z + mz, 0, rot, 0));
    props.add(G.box(0.3, 0.12, len + 0.06), PAL.red, M(RINK.x + mx, Y + 0.98, RINK.z + mz, 0, rot, 0));
    props.add(G.box(0.26, 0.1, len + 0.06), PAL.snow, M(RINK.x + mx, Y + 1.07, RINK.z + mz, 0, rot, 0));
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) LAMPS.push({ x: RINK.x + sx * 16.6, y: Y, z: RINK.z + sz * 11.6 });
  GROUND.roads.push({ kind: 'rect', x: RINK.x, z: RINK.z, w: RINK.w + 3, d: RINK.d + 3, r: 7 });
  /* the ice's own blue-white glow, spilling onto the snow all round the boards */
  for (let i = 0; i < pts.length; i += 2) {
    if (i >= 22 && i <= 26) continue;
    GROUND.pools.push({ x: RINK.x + pts[i][0], z: RINK.z + pts[i][1], r: 6.5, s: 0.34, c: [0.42, 0.62, 1.0] });
  }
  /* Rink ice */
  const shape = new T.Shape(pts.map((p) => new T.Vector2(p[0], p[1])));
  const iceGeo = new T.ShapeGeometry(shape, 8);
  iceGeo.rotateX(-H);
  const iceMat = new T.ShaderMaterial({
    uniforms: Object.assign({}, U, { uTree: { value: new T.Vector2(BIGTREE.x, BIGTREE.z) }, uRink: { value: new T.Vector4(RINK.x, RINK.z, RINK.w / 2, RINK.d / 2) }, uIceA: { value: new T.Color(0x9cc9de) }, uIceB: { value: new T.Color(0xd4ecf5) } }),
    vertexShader: 'varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: GLSL_COMMON + /* glsl */`
      varying vec3 vW;
      uniform vec2 uTree;
      uniform vec4 uRink;
      uniform vec3 uIceA;
      uniform vec3 uIceB;
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float n = texture2D(uNoise, vW.xz * 0.09).g;
        float n2 = texture2D(uNoise, vW.xz * 0.31).a;
        vec3 N = normalize(vec3((n - 0.5) * 0.05, 1.0, (n2 - 0.5) * 0.05));
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.03;
        R = normalize(R);
        float fres = 0.08 + 0.92 * pow(clamp(1.0 - V.y, 0.0, 1.0), 4.0);
        vec3 base = mix(uIceA, uIceB, n) * snowLitUp(vW, V);
        float sc = abs(texture2D(uNoise, vW.xz * 0.13 + 0.2).r - 0.5);
        base += 0.1 * (1.0 - smoothstep(0.0, 0.012, sc));
        float warm = exp(-length(vW.xz - uTree) * 0.045) * 0.45 + 0.11;
        vec3 col = mix(base, skyGradient(R), fres * 0.7) + vec3(1.0, 0.62, 0.3) * warm * (0.16 + 0.5 * fres);
        col += uMoonCol * pow(max(dot(R, uMoonDir), 0.0), 60.0) * 1.5;
        /* the rink's own lights, mirrored in the ice: the coloured string along the boards and the warm ring of lights on the poles */
        vec2 q = vW.xz - uRink.xy;
        float blur = 0.35 + 0.5 * n2;
        float refl = 0.3 + 0.7 * fres;
        vec3 lights = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          bool low = i < 2;
          float h = low ? 1.2 : 4.3 - float(i - 2) * 1.1;
          vec2 hit = q + R.xz * ((h + 0.06) / R.y);
          float rr = low ? 6.0 : 7.6;
          vec2 e = low ? uRink.zw : uRink.zw + 1.6;
          vec2 d2 = abs(hit) - (e - rr);
          float d = length(max(d2, 0.0)) + min(max(d2.x, d2.y), 0.0) - rr;
          float band = exp(-d * d / (blur * blur));
          float ang = atan(hit.y, hit.x);
          if (low) {
            vec3 lc = 0.55 + 0.45 * cos(6.2831 * (ang * 0.4775 + vec3(0.0, 0.33, 0.67)));
            float beads = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(ang * 52.0), 2.0);
            lights += lc * band * beads * (0.8 + 0.2 * sin(uTime * 2.4 + ang * 3.0)) * (i == 0 ? 1.0 : 0.5);
          } else {
            vec3 wc = mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.82, 0.55), 0.5 + 0.5 * sin(ang * 9.0));
            float chase = 0.55 + 0.45 * pow(0.5 + 0.5 * sin(uTime * 3.4 - ang * 6.0), 2.0);
            lights += wc * band * chase * (i == 2 ? 0.75 : 0.4);
          }
        }
        col += lights * refl * 1.5;
        /* a soft blue-white glow of its own, brightest toward the middle of the ice */
        float mid = 1.0 - smoothstep(0.0, 1.0, length(q / uRink.zw));
        col += vec3(0.36, 0.58, 1.0) * (0.07 + 0.09 * mid) * (0.85 + 0.3 * n);
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }
    `
  });
  const ice = new T.Mesh(iceGeo, iceMat);
  ice.position.set(RINK.x, Y + 0.06, RINK.z);
  ice.updateMatrix(); ice.matrixAutoUpdate = false;
  scene.add(ice);
  /* Stalls, snowman, benches */
  const stall = (x, z, rot, ca, cb) => {
    const m = M(x, Y, z, 0, rot, 0);
    const add = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
    add(G.rbox(3.2, 1.0, 1.4, 0.06), PAL.wood, M(0, 0.5, 0));
    add(G.box(3.4, 0.08, 1.6), PAL.woodD, M(0, 1.04, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(G.box(0.1, 2.5, 0.1), PAL.woodD, M(sx * 1.55, 1.25, sz * 0.65));
    for (let i = 0; i < 6; i++) add(G.box(0.58, 0.07, 2.0), i % 2 ? ca : cb, M(-1.45 + i * 0.58, 2.58, 0.1, 0.22, 0, 0));
    add(G.rbox(3.5, 0.16, 2.05, 0.07), PAL.snow, M(0, 2.7, 0.1, 0.22, 0, 0));
    add(G.sph(0.16, 8, 6), PAL.warm, M(0, 2.2, 0.3), [3.4, 0]);
    add(G.box(0.5, 0.4, 0.5), PAL.woodD, M(-0.9, 1.28, 0)); add(G.box(0.45, 0.35, 0.45), PAL.red, M(0.8, 1.26, 0.1));
    const w = new T.Vector3(0, 2.2, 0.3).applyMatrix4(M(x, Y, z, 0, rot, 0));
    GLOWS.push({ x: w.x, y: w.y, z: w.z, size: 2.6, c: [0.9, 0.55, 0.24] });
    GROUND.pools.push({ x: w.x, z: w.z, r: 5, s: 0.65 });
    COLLIDERS.push({ type: 'box', x, y: Y + 1.3, z, hx: 1.8, hy: 1.3, hz: 1.0, rot });
  };
  stall(-30, -24, 0.5, PAL.red, PAL.white);
  stall(-6, -29, 0.0, lin(0x2f6b4f), PAL.white);
  const snowman = (x, z, rot) => {
    const m = M(x, Y, z, 0, rot, 0);
    const add = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
    add(G.sph(0.62, 14, 10), PAL.snow, M(0, 0.55, 0));
    add(G.sph(0.45, 14, 10), PAL.snow, M(0, 1.4, 0));
    add(G.sph(0.32, 14, 10), PAL.snow, M(0, 2.02, 0));
    add(G.cone(0.06, 0.34, 8), lin(0xf08a2a), M(0, 2.02, 0.42, H, 0, 0));
    for (const sx of [-1, 1]) add(G.sph(0.045, 6, 5), PAL.dark, M(sx * 0.12, 2.12, 0.28));
    for (let i = 0; i < 3; i++) add(G.sph(0.05, 6, 5), PAL.dark, M(0, 1.55 - i * 0.22, 0.43 - i * 0.02));
    add(G.cyl(0.3, 0.3, 0.06, 12), PAL.dark, M(0, 2.3, 0)); add(G.cyl(0.2, 0.22, 0.36, 12), PAL.dark, M(0, 2.5, 0));
    add(G.tor(0.3, 0.09, 6, 14), PAL.red, M(0, 1.78, 0, H, 0, 0));
    add(G.cyl(0.025, 0.03, 0.9, 5), PAL.woodD, M(0.62, 1.5, 0, 0, 0, -1.1)); add(G.cyl(0.025, 0.03, 0.9, 5), PAL.woodD, M(-0.62, 1.5, 0, 0, 0, 1.1));
    GROUND.shadows.push({ kind: 'blob', x, z, r: 0.7, h: 2.2 });
  };
  snowman(-33, 22, 0.9);
  snowman(34, -24, -0.7);
  const bench = (x, z, rot, taken) => {
    const m = M(x, Y, z, 0, rot, 0);
    const add = (geo, color, mm) => props.add(geo, color, m.clone().multiply(mm));
    add(G.box(1.9, 0.08, 0.5), PAL.wood, M(0, 0.5, 0)); add(G.box(1.9, 0.5, 0.08), PAL.wood, M(0, 0.86, -0.24, 0.15, 0, 0));
    if (!taken) add(G.sph(0.3, 6, 4), PAL.snow, M(0, 0.58, 0.02, 0, 0, 0, 2.9, 0.3, 0.7));
    for (const sx of [-1, 1]) add(G.box(0.08, 0.5, 0.46), PAL.iron, M(sx * 0.8, 0.25, 0));
  };
  /* the benches look onto the ice */
  bench(RINK.x - 6, RINK.z + 12.2, Math.PI); bench(RINK.x + 6, RINK.z + 12.2, Math.PI, true);
  bench(RINK.x - 6, RINK.z - 12.2, 0, true); bench(RINK.x + 6, RINK.z - 12.2, 0);
  GROUND.roads.push({ kind: 'rect', x: 0, z: 0, w: 82, d: 74, r: 10 });
  /* Skaters */
  const sb = new GeoBuilder();
  sb.add(G.cap(0.2, 0.5, 8), [1, 1, 1], M(0, 0.98, 0, 0, 0, 0, 1, 1, 0.85), [0, 1]);
  sb.add(G.sph(0.16, 10, 8), lin(0xf2c3a0), M(0, 1.56, 0));
  sb.add(G.sph(0.17, 10, 6), [1, 1, 1], M(0, 1.63, 0, 0, 0, 0, 1, 0.8, 1), [0, 2]);
  sb.add(G.sph(0.06, 6, 5), PAL.white, M(0, 1.79, 0));
  sb.add(G.tor(0.17, 0.06, 6, 12), [1, 1, 1], M(0, 1.36, 0, H, 0, 0), [0, 2]);
  for (const sx of [-1, 1]) {
    sb.add(G.cap(0.075, 0.5, 6), PAL.iron, M(sx * 0.1, 0.42, 0, 0, 0, sx * 0.06));
    sb.add(G.box(0.09, 0.07, 0.3), PAL.white, M(sx * 0.1, 0.05, -0.04));
    sb.add(G.cap(0.06, 0.42, 6), [1, 1, 1], M(sx * 0.36, 1.12, -0.05, 0, 0, sx * -1.0), [0, 1]);
  }
  const sgeo = sb.build();
  const N = 10;
  const smesh = new T.InstancedMesh(sgeo, paintMaterial({ tints: true, objNoise: true, noiseScale: 0.9 }), N);
  const coats = [0xd9343a, 0x2f7fd1, 0x2fa56a, 0xf2b632, 0x8a4fc7, 0xf07a2a, 0xe86a9a, 0x3aa6a6, 0xf4f1ea, 0x5a6fd0];
  const hats = [0xf4f1ea, 0xffd75e, 0xd9343a, 0x2f7fd1, 0xf4f1ea, 0x2fa56a, 0xf4f1ea, 0xf2b632, 0xd9343a, 0xf4f1ea];
  const tA = new Float32Array(N * 3), tB = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = i < 7 ? rr(2.4, 6.2) : 0;
    SKATERS.list.push({ cx: RINK.x + (i < 7 ? rr(-(12 - r), 12 - r) * 0.8 : 0), cz: RINK.z + (i < 7 ? rr(-(8.2 - r), 8.2 - r) * 0.8 : 0), r, w: (rng() < 0.5 ? -1 : 1) * rr(0.55, 0.95), ph: rr(0, TAU), type: i < 7 ? 0 : i < 9 ? 1 : 2, s: rr(0.92, 1.12) });
    tA.set(lin(coats[i]), i * 3); tB.set(lin(hats[i]), i * 3); seed[i] = rng();
  }
  addInstAttr(sgeo, 'aTintA', tA, 3); addInstAttr(sgeo, 'aTintB', tB, 3); addInstAttr(sgeo, 'aSeed', seed, 1);
  smesh.frustumCulled = false;
  scene.add(smesh);
  SKATERS.mesh = smesh;
  updateSkaters(0);
  buildRinkScene(scene);
}
/* The props of the square and the decorations, drawn as one mesh. */
function buildTownProps(scene) {
  const mesh = new T.Mesh(TOWN_PROPS.build(), paintMaterial({}));
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  scene.add(mesh);
  if (PHONE) splitForCulling(mesh, 120);
  return mesh;
}
const _sm = new T.Matrix4(), _sq = new T.Quaternion(), _se = new T.Euler(0, 0, 0, 'YXZ'), _sp = new T.Vector3(), _ss = new T.Vector3();
function updateSkaters(t) {
  if (!SKATERS.mesh) return;
  SKATERS.list.forEach((k, i) => {
    let x, z, vx, vz, lean = 0;
    if (k.type === 0) {
      const a = k.ph + k.w * t;
      x = k.cx + Math.cos(a) * k.r; z = k.cz + Math.sin(a) * k.r; vx = -Math.sin(a) * k.w; vz = Math.cos(a) * k.w;
      lean = -Math.sign(k.w) * 0.24;
    } else if (k.type === 1) {
      const a = k.ph + t * 0.6;
      x = RINK.x + Math.sin(a) * 6.5; z = RINK.z + Math.sin(a * 2) * 3.2; vx = Math.cos(a) * 6.5; vz = Math.cos(a * 2) * 6.4;
      lean = Math.sin(a * 2) * 0.2;
    } else {
      x = RINK.x + 9; z = RINK.z - 4.5; vx = Math.sin(t * 3.2); vz = -Math.cos(t * 3.2);
    }
    _se.set(0, Math.atan2(-vx, -vz), lean);
    _sm.compose(_sp.set(x, TOWN_Y + 0.06 + Math.abs(Math.sin(t * 2.2 + k.ph)) * 0.03, z), _sq.setFromEuler(_se), _ss.set(k.s, k.s, k.s));
    SKATERS.mesh.setMatrixAt(i, _sm);
  });
  SKATERS.mesh.instanceMatrix.needsUpdate = true;
}

/* ---- The rink's lights, entrance arch, cocoa stand and the crowd round it ---------- */
const RINK_CROWD = { bodies: [], arms: null, cups: null, list: [], path: null };
const COCOA = { x: 0, y: 0, z: 0, acc: 0 };
const WARM_COLS = [[1.0, 0.72, 0.36], [1.0, 0.58, 0.2], [1.0, 0.84, 0.58]];
const VILLAGER_COATS = [0xd9343a, 0x2f7fd1, 0x2fa56a, 0xf2b632, 0x8a4fc7, 0xf07a2a, 0xe86a9a, 0x3aa6a6, 0xf4f1ea, 0x3b4a8c];
const VILLAGER_HATS = [0xf4f1ea, 0xffd75e, 0xd9343a, 0x2f7fd1, 0x2fa56a, 0xe86a9a, 0x3aa6a6, 0x8a4fc7, 0xf07a2a, 0xf4f1ea];

/* Hand-drawn neon lettering for the rink's signs: every letter is a few pen strokes in a unit box. */
const SIGN_GLYPHS = {
  S: (g) => { g.moveTo(0.62, 0.82); g.bezierCurveTo(0.5, 1.04, 0.08, 1.02, 0.08, 0.74); g.bezierCurveTo(0.08, 0.5, 0.66, 0.52, 0.66, 0.26); g.bezierCurveTo(0.66, -0.02, 0.2, -0.04, 0.06, 0.18); },
  K: (g) => { g.moveTo(0.08, 0); g.lineTo(0.08, 1); g.moveTo(0.64, 1); g.lineTo(0.1, 0.46); g.moveTo(0.27, 0.6); g.lineTo(0.66, 0); },
  A: (g) => { g.moveTo(0.04, 0); g.lineTo(0.36, 1); g.lineTo(0.68, 0); g.moveTo(0.17, 0.34); g.lineTo(0.55, 0.34); },
  T: (g) => { g.moveTo(0.02, 1); g.lineTo(0.7, 1); g.moveTo(0.36, 1); g.lineTo(0.36, 0); },
  E: (g) => { g.moveTo(0.62, 1); g.lineTo(0.08, 1); g.lineTo(0.08, 0); g.lineTo(0.62, 0); g.moveTo(0.08, 0.5); g.lineTo(0.5, 0.5); },
  C: (g) => { g.ellipse(0.4, 0.5, 0.34, 0.5, 0, 0.8, TAU - 0.8); },
  O: (g) => { g.ellipse(0.36, 0.5, 0.32, 0.5, 0, 0, TAU); }
};
function makeSignTexture(text, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const unit = h * 0.56, gap = unit * 0.22, lw = unit * 0.17;
  const total = text.length * 0.72 * unit + (text.length - 1) * gap, x0 = (w - total) / 2, y0 = h * 0.5 + unit / 2;
  g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#ffffff';
  /* a soft halo round the tubes first, then the tubes themselves */
  for (let pass = 0; pass < 2; pass++) {
    g.shadowColor = '#ffffff'; g.shadowBlur = pass ? 0 : unit * 0.16; g.globalAlpha = pass ? 1 : 0.5; g.lineWidth = pass ? lw : lw * 1.5;
    for (let i = 0; i < text.length; i++) {
      g.save();
      g.translate(x0 + i * (0.72 * unit + gap), y0);
      g.scale(unit, -unit);
      g.beginPath();
      SIGN_GLYPHS[text[i]](g);
      g.restore();
      g.stroke();
    }
  }
  /* a little snowflake at each end */
  g.shadowBlur = 0; g.globalAlpha = 1; g.lineWidth = lw * 0.5;
  for (const sx of [x0 - unit * 0.4, x0 + total + unit * 0.4]) {
    for (let k = 0; k < 3; k++) {
      const a = k * Math.PI / 3, r = unit * 0.15;
      g.beginPath(); g.moveTo(sx - Math.cos(a) * r, h / 2 - Math.sin(a) * r); g.lineTo(sx + Math.cos(a) * r, h / 2 + Math.sin(a) * r); g.stroke();
    }
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
const SIGN_VERT = 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }';
const SIGN_FRAG = GLSL_COMMON + '\nuniform sampler2D uMap; uniform vec3 uCol; uniform float uGain; varying vec2 vUv; varying vec3 vW; void main(){ float a = texture2D(uMap, vUv).a; float fl = 0.93 + 0.07 * sin(uTime * 5.0) * sin(uTime * 1.3); float fog = exp(-pow(length(vW - cameraPosition) * uFogDensity, 1.6) * 1.4); gl_FragColor = vec4(uCol * (a * uGain * fl * fog), 1.0); }';
/* A sign is a glowing sheet of lettering laid just in front of its board. base: the board's frame; (ly, lz): where on it; turn: which way it faces. */
function placeSign(scene, tex, w, h, col, gain, base, ly, lz, turn) {
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), new T.ShaderMaterial({
    uniforms: Object.assign({}, U, { uMap: { value: tex }, uCol: { value: new T.Color(col[0], col[1], col[2]) }, uGain: { value: gain } }),
    vertexShader: SIGN_VERT, fragmentShader: SIGN_FRAG, transparent: true, depthWrite: false, blending: T.AdditiveBlending
  }));
  mesh.renderOrder = 6;
  mesh.position.copy(new T.Vector3(0, ly, lz).applyMatrix4(base));
  mesh.rotation.y = turn;
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  return mesh;
}

/* Poles round the rink with warm string lights between them, and a coloured string along the top of the boards. */
function buildRinkLights(props, Y) {
  const hw = RINK.w / 2, hd = RINK.d / 2, off = 1.6, cr = 6 + off, c45 = Math.SQRT1_2, POLE_H = 4.8;
  /* the two top corners of the arch's sign, where the strings from the neighbouring poles are tied */
  const ax = -(hw - 6) - 6 * c45, az = -(hd - 6) - 6 * c45, ay = 6.3;
  const ring = [
    [9, -hd - off, POLE_H], [3, -hd - off, POLE_H], [-3, -hd - off, POLE_H], [-9, -hd - off, POLE_H],
    [ax + 1.3 * c45, az - 1.3 * c45, ay, 1], [ax - 1.3 * c45, az + 1.3 * c45, ay, 1],
    [-hw - off, -4, POLE_H], [-hw - off, 0, POLE_H], [-hw - off, 4, POLE_H],
    [-(hw - 6) - cr * c45, (hd - 6) + cr * c45, POLE_H],
    [-9, hd + off, POLE_H], [-3, hd + off, POLE_H], [3, hd + off, POLE_H], [9, hd + off, POLE_H],
    [(hw - 6) + cr * c45, (hd - 6) + cr * c45, POLE_H],
    [hw + off, 4, POLE_H], [hw + off, 0, POLE_H], [hw + off, -4, POLE_H],
    [(hw - 6) + cr * c45, -(hd - 6) - cr * c45, POLE_H]
  ];
  let seq = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a[3] && b[3]) continue;
    const pts = [];
    for (let k = 0; k <= 6; k++) { const t = k / 6; pts.push([RINK.x + lerp(a[0], b[0], t), Y + lerp(a[2], b[2], t) - 0.12, RINK.z + lerp(a[1], b[1], t)]); }
    seq = decString(pts, { step: 0.85, sag: 0.5, cols: WARM_COLS, mode: 2, seq, s: 1.05 });
    props.add(G.tube(pts.map((p) => [p[0], p[1] - 0.09, p[2]]), 0.028, 14, 4), PAL.dark, M(0, 0, 0));
  }
  for (const p of ring) {
    if (p[3]) continue;
    const x = RINK.x + p[0], z = RINK.z + p[1];
    props.add(G.cyl(0.07, 0.1, POLE_H, 6), PAL.iron, M(x, Y + POLE_H / 2, z));
    props.add(G.cone(0.13, 0.22, 6), DEC_GOLD, M(x, Y + POLE_H + 0.11, z), [0.8, 0]);
    props.add(G.sph(0.14, 6, 5), PAL.snow, M(x, Y + 0.05, z, 0, 0, 0, 1.6, 0.6, 1.6));
    BULBS.push({ x, y: Y + POLE_H - 0.2, z, c: WARM_COLS[seq % 3], s: 1.5, mode: 2, seq }); seq++;
    COLLIDERS.push({ type: 'cyl', x, z, r: 0.2, y0: Y, y1: Y + POLE_H + 0.3 });
    GROUND.shadows.push({ kind: 'blob', x, z, r: 0.3, h: POLE_H });
  }
  const pts = roundedRectPoints(hw, hd, 6, 9), n = pts.length;
  let bseq = 0;
  for (let i = 0; i < n; i++) {
    if (i === 3 || (i >= 23 && i <= 25)) continue;
    const a = pts[i], b = pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.round(len / 1.15));
    for (let k = 0; k < m; k++) {
      const t = (k + 0.5) / m;
      BULBS.push({ x: RINK.x + lerp(a[0], b[0], t), y: Y + 1.2, z: RINK.z + lerp(a[1], b[1], t), c: DEC_COLS2[bseq % DEC_COLS2.length], s: 0.85, mode: 1, seq: bseq });
      bseq++;
    }
  }
}

/* The entrance: a candy-striped arch over the gap in the boards, with a glowing SKATE sign on top. */
function buildRinkArch(props, scene, Y) {
  const hw = RINK.w / 2, hd = RINK.d / 2, c45 = Math.SQRT1_2;
  const x = RINK.x - (hw - 6) - 6 * c45, z = RINK.z - (hd - 6) - 6 * c45, ry = Math.PI / 4;
  const base = M(x, Y, z, 0, ry, 0);
  const add = (geo, color, mm, fx) => props.add(geo, color, base.clone().multiply(mm), fx);
  const RED = lin(0xd9343a), WHITE = lin(0xf7f2e6), GOLD = lin(0xffd76a), BOARD = lin(0x16224a);
  const R = 1.75, postH = 3.3, sy = postH + R + 0.62;
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 6; k++) add(G.cyl(0.15, 0.15, postH / 6, 10), k % 2 ? WHITE : RED, M(sx * R, postH / 6 * (k + 0.5), 0));
    add(G.cyl(0.22, 0.26, 0.2, 10), PAL.iron, M(sx * R, 0.1, 0));
    add(G.sph(0.2, 10, 8), GOLD, M(sx * R, postH, 0), [0.9, 0]);
    const w = new T.Vector3(sx * R, 0, 0).applyMatrix4(base);
    COLLIDERS.push({ type: 'cyl', x: w.x, z: w.z, r: 0.26, y0: Y, y1: Y + postH + 1.2 });
    GROUND.shadows.push({ kind: 'blob', x: w.x, z: w.z, r: 0.4, h: 3.4 });
  }
  for (let k = 0; k < 12; k++) add(G.tor(R, 0.15, 8, 4, Math.PI / 12), k % 2 ? WHITE : RED, M(0, postH, 0, 0, 0, (k / 12) * Math.PI));
  for (let k = 0; k <= 12; k++) {
    const a = (k / 12) * Math.PI, w = new T.Vector3(Math.cos(a) * R, postH + Math.sin(a) * R, -0.2).applyMatrix4(base);
    BULBS.push({ x: w.x, y: w.y, z: w.z, c: WARM_COLS[k % 3], s: 1.2, mode: 2, seq: k });
  }
  add(G.rbox(3.7, 1.12, 0.16, 0.06), BOARD, M(0, sy, 0));
  for (const s of [-1, 1]) {
    add(G.rbox(3.86, 0.12, 0.22, 0.04), GOLD, M(0, sy + s * 0.6, 0), [0.6, 0]);
    add(G.cyl(0.045, 0.045, 0.58, 6), PAL.iron, M(s * 1.2, sy - 0.83, 0));
  }
  add(G.sph(0.3, 8, 6), PAL.snow, M(0, sy + 0.72, 0, 0, 0, 0, 5.6, 0.5, 0.8));
  const tex = makeSignTexture('SKATE', 512, 160);
  placeSign(scene, tex, 3.5, 1.09, [1.0, 0.84, 0.56], 2.6, base, sy, -0.09, ry + Math.PI);
  placeSign(scene, tex, 3.5, 1.09, [1.0, 0.84, 0.56], 2.6, base, sy, 0.09, ry);
  GLOWS.push({ x, y: Y + sy, z, size: 5.4, c: [0.5, 0.36, 0.19] });
  GROUND.pools.push({ x, z, r: 5, s: 0.5 });
}

/* The hot cocoa stand: a little counter under a striped awning, with a glowing sign and a steaming mug on the roof. */
function buildCocoaStand(props, scene, Y) {
  const x = RINK.x + 12, z = RINK.z - 17.2, sz = -0.1;
  const m = M(x, Y, z, 0, 0, 0);
  const add = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
  const WOOD = PAL.wood, WOOD_D = PAL.woodD, RED = lin(0xc8342f), CREAM = lin(0xf7efe0), GOLD = lin(0xffd76a), BOARD = lin(0x16224a);
  add(G.rbox(3.0, 1.0, 1.2, 0.06), WOOD, M(0, 0.5, 0));
  add(G.box(3.2, 0.08, 1.4), WOOD_D, M(0, 1.04, 0));
  add(G.rbox(3.04, 0.16, 0.06, 0.02), RED, M(0, 0.8, 0.61));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(G.box(0.1, 2.5, 0.1), WOOD_D, M(sx * 1.45, 1.25, sz * 0.55));
  for (let i = 0; i < 6; i++) add(G.box(0.56, 0.07, 1.9), i % 2 ? CREAM : RED, M(-1.4 + i * 0.56, 2.58, 0.15, 0.22, 0, 0));
  add(G.rbox(3.3, 0.16, 1.95, 0.07), PAL.snow, M(0, 2.7, 0.15, 0.22, 0, 0));
  /* a big red urn, a row of cups and a lantern on the counter */
  add(G.cyl(0.26, 0.3, 0.62, 12), RED, M(-0.95, 1.39, 0.1));
  add(G.cyl(0.31, 0.31, 0.06, 12), GOLD, M(-0.95, 1.45, 0.1), [0.4, 0]);
  add(G.sph(0.27, 10, 6), GOLD, M(-0.95, 1.72, 0.1, 0, 0, 0, 1, 0.45, 1), [0.4, 0]);
  add(G.cyl(0.035, 0.035, 0.2, 6), PAL.iron, M(-0.95, 1.88, 0.1));
  for (let i = 0; i < 4; i++) add(G.cyl(0.07, 0.055, 0.15, 8), CREAM, M(0.05 + i * 0.22, 1.16, 0.3));
  add(G.rbox(0.3, 0.4, 0.3, 0.05), PAL.warm, M(1.15, 1.28, 0.25), [3.2, 0]);
  add(G.cone(0.26, 0.2, 4), PAL.iron, M(1.15, 1.58, 0.25, 0, Math.PI / 4, 0));
  /* the sign: a board across the roof that reads from both sides, with a steaming mug on top */
  add(G.rbox(2.9, 0.84, 0.14, 0.05), BOARD, M(0, 3.34, sz));
  for (const s of [-1, 1]) {
    add(G.rbox(3.02, 0.1, 0.2, 0.03), GOLD, M(0, 3.34 + s * 0.46, sz), [0.6, 0]);
    add(G.box(0.07, 0.46, 0.07), PAL.iron, M(s * 1.2, 2.74, sz));
  }
  add(G.cyl(0.3, 0.34, 0.16, 12), PAL.iron, M(0, 3.9, sz));
  add(G.cyl(0.42, 0.36, 0.7, 14), RED, M(0, 4.3, sz));
  add(G.cyl(0.44, 0.44, 0.12, 14), CREAM, M(0, 4.24, sz));
  add(G.cyl(0.37, 0.37, 0.04, 14), lin(0x5a3320), M(0, 4.64, sz));
  add(G.tor(0.2, 0.055, 6, 12, Math.PI), RED, M(0.42, 4.3, sz, 0, 0, -H));
  for (const [dx, h] of [[-0.16, 0.5], [0.02, 0.62], [0.18, 0.46]]) {
    add(G.tube([[dx, 4.7, sz], [dx - 0.07, 4.7 + h * 0.33, sz], [dx + 0.06, 4.7 + h * 0.66, sz], [dx - 0.02, 4.7 + h, sz]], 0.04, 10, 5), lin(0xf4f8ff), M(0, 0, 0), [0.9, 0]);
  }
  const tex = makeSignTexture('COCOA', 512, 128);
  placeSign(scene, tex, 2.7, 0.675, [1.0, 0.8, 0.5], 2.6, m, 3.34, sz + 0.082, 0);
  placeSign(scene, tex, 2.7, 0.675, [1.0, 0.8, 0.5], 2.6, m, 3.34, sz - 0.082, Math.PI);
  GLOWS.push({ x, y: Y + 3.4, z: z + sz, size: 4.8, c: [0.75, 0.52, 0.26] });
  GLOWS.push({ x: x + 1.15, y: Y + 1.3, z: z + 0.45, size: 2.6, c: [0.9, 0.55, 0.24] });
  GROUND.pools.push({ x, z: z + 1.7, r: 6, s: 0.7 });
  GROUND.shadows.push({ kind: 'blob', x, z, r: 2.0, h: 2.8 });
  COLLIDERS.push({ type: 'box', x, y: Y + 1.3, z, hx: 1.7, hy: 1.3, hz: 0.9, rot: 0 });
  const u = new T.Vector3(-0.95, 2.0, 0.1).applyMatrix4(m);
  COCOA.x = u.x; COCOA.y = u.y; COCOA.z = u.z;
}
function fxCocoaSteam(dt, cam) {
  if (Math.hypot(COCOA.x - cam.x, COCOA.z - cam.z) > 240) return;
  COCOA.acc += dt * 5;
  while (COCOA.acc >= 1) {
    COCOA.acc -= 1;
    FX.puffs.spawn({
      x: COCOA.x + rr(-0.08, 0.08), y: COCOA.y, z: COCOA.z + rr(-0.08, 0.08),
      vx: rr(-0.15, 0.15), vy: rr(0.7, 1.1), vz: rr(-0.15, 0.15),
      life: rr(1.6, 2.4), s0: 0.12, s1: rr(0.5, 0.8), drag: 0.5, wind: 0.35, a: 0.32, fadeIn: 0.15, fadePow: 1.3,
      r: FX.lit[0] * 1.3 + 0.2, g: FX.lit[1] * 1.3 + 0.16, b: FX.lit[2] * 1.3 + 0.12
    });
  }
}

/* ---- The villagers: a body (adult, child or seated), two arms that move, and a cup for the cocoa drinkers ---- */
function villagerGeo(kind) {
  const b = new GeoBuilder();
  const W = [1, 1, 1], COAT = [0, 1], HAT = [0, 2], SKIN = [0, 3];
  const DARK = [0.1, 0.11, 0.16], BOOT = [0.2, 0.13, 0.1], CREAM = [0.95, 0.93, 0.88], CHEEK = [0.95, 0.45, 0.45];
  const kid = kind === 'kid', sit = kind === 'sit';
  for (const sx of [-1, 1]) {
    if (sit) {
      b.add(G.cap(0.085, 0.28, 6), DARK, M(sx * 0.11, 0.6, 0.2, H, 0, 0));
      b.add(G.cap(0.08, 0.3, 6), DARK, M(sx * 0.11, 0.36, 0.4));
      b.add(G.rbox(0.15, 0.12, 0.26, 0.04), BOOT, M(sx * 0.11, 0.09, 0.45));
    } else {
      b.add(G.cap(0.085, 0.34, 6), DARK, M(sx * 0.11, 0.36, 0));
      b.add(G.rbox(0.15, 0.12, 0.26, 0.04), BOOT, M(sx * 0.11, 0.07, 0.03));
    }
  }
  /* the coat: a bell of a shape with a hem in the scarf colour and three buttons */
  b.add(G.lathe([[0.0, 0.5], [0.29, 0.5], [0.33, 0.6], [0.31, 0.95], [0.26, 1.2], [0.15, 1.33], [0.0, 1.35]], 12), W, M(0, 0, 0), COAT);
  b.add(G.tor(0.315, 0.045, 6, 14), W, M(0, 0.56, 0, H, 0, 0), HAT);
  for (let i = 0; i < 3; i++) b.add(G.sph(0.028, 6, 5), PAL.dark, M(0, 0.78 + i * 0.16, 0.325 - i * 0.02));
  const hr = kid ? 0.235 : 0.2, hy = 1.34 + hr * 0.8;
  b.add(G.sph(hr, 14, 10), W, M(0, hy, 0), SKIN);
  for (const sx of [-1, 1]) {
    b.add(G.sph(hr * 0.11, 6, 5), PAL.dark, M(sx * hr * 0.36, hy + hr * 0.02, hr * 0.92));
    b.add(G.sph(hr * 0.16, 6, 5), CHEEK, M(sx * hr * 0.58, hy - hr * 0.28, hr * 0.75, 0, 0, 0, 1, 0.7, 0.5));
  }
  /* bobble hat and scarf */
  b.add(G.sph(hr * 1.05, 14, 8), W, M(0, hy + hr * 0.55, 0, 0, 0, 0, 1, 0.9, 1), HAT);
  b.add(G.tor(hr * 0.99, hr * 0.2, 6, 14), CREAM, M(0, hy + hr * 0.2, 0, H, 0, 0));
  b.add(G.sph(hr * 0.34, 8, 6), CREAM, M(0, hy + hr * 1.5, 0));
  b.add(G.tor(0.17, 0.075, 6, 14), W, M(0, 1.37, 0, H, 0, 0), HAT);
  b.add(G.rbox(0.13, 0.34, 0.06, 0.02), W, M(0.13, 1.19, 0.27, 0, 0, 0.12), HAT);
  return b.build();
}
function villagerArmGeo() {
  const b = new GeoBuilder();
  b.add(G.cap(0.078, 0.36, 6), [1, 1, 1], M(0, -0.24, 0), [0, 1]);
  b.add(G.tor(0.082, 0.035, 5, 10), [0.95, 0.93, 0.88], M(0, -0.45, 0, H, 0, 0));
  b.add(G.sph(0.095, 8, 6), [1, 1, 1], M(0, -0.54, 0, 0, 0, 0, 1, 1.15, 1), [0, 2]);
  return b.build();
}
function cupGeo() {
  const b = new GeoBuilder();
  b.add(G.cyl(0.066, 0.05, 0.14, 10), lin(0xf7efe0), M(0, 0.07, 0));
  b.add(G.cyl(0.069, 0.066, 0.04, 10), lin(0xd9343a), M(0, 0.09, 0));
  b.add(G.cyl(0.058, 0.058, 0.012, 10), lin(0x5a3320), M(0, 0.136, 0), [0.15, 0]);
  b.add(G.tor(0.04, 0.012, 5, 8, Math.PI), lin(0xf7efe0), M(0.066, 0.07, 0, 0, 0, -H));
  return b.build();
}
/* The path the walkers follow: a loop a few steps outside the boards, sampled at even spacing. */
function buildWalkPath(off) {
  const hw = RINK.w / 2 + off, hd = RINK.d / 2 + off, r = 6 + off, cx = hw - r, cz = hd - r, raw = [];
  const side = (x0, z0, x1, z1) => { const n = Math.max(2, Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.5)); for (let i = 0; i < n; i++) raw.push([lerp(x0, x1, i / n), lerp(z0, z1, i / n)]); };
  const arc = (ax, az, a0) => { for (let i = 0; i < 16; i++) { const a = a0 + (i / 16) * H; raw.push([ax + Math.cos(a) * r, az + Math.sin(a) * r]); } };
  side(cx, -hd, -cx, -hd); arc(-cx, -cz, Math.PI * 1.5);
  side(-hw, -cz, -hw, cz); arc(-cx, cz, Math.PI);
  side(-cx, hd, cx, hd); arc(cx, cz, H);
  side(hw, cz, hw, -cz); arc(cx, -cz, 0);
  const m = raw.length, cum = [0];
  for (let i = 0; i < m; i++) { const a = raw[i], b = raw[(i + 1) % m]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const len = cum[m], n = 512, x = new Float32Array(n), z = new Float32Array(n), tx = new Float32Array(n), tz = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * len;
    while (cum[j + 1] < s) j++;
    const a = raw[j], b = raw[(j + 1) % m], k = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    x[i] = RINK.x + lerp(a[0], b[0], k); z[i] = RINK.z + lerp(a[1], b[1], k);
  }
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n, dx = x[q] - x[p], dz = z[q] - z[p], l = Math.hypot(dx, dz) || 1;
    tx[i] = dx / l; tz[i] = dz / l;
  }
  return { n, len, x, z, tx, tz };
}
function buildVillagers(scene) {
  const rnd = mulberry32(0x7c0ffee), list = RINK_CROWD.list;
  RINK_CROWD.path = buildWalkPath(3.4);
  const P = RINK_CROWD.path;
  const add = (kind, act, lx, lz, o) => {
    const v = Object.assign({ kind, act, x: RINK.x + lx, z: RINK.z + lz, yaw: Math.atan2(-lx, -lz), coat: 0, hat: 1, s: 1, ph: rnd() * TAU, cup: false, lift: 0 }, o || {});
    v.coat = Math.floor(rnd() * VILLAGER_COATS.length);
    v.hat = (v.coat + 3 + Math.floor(rnd() * 4)) % VILLAGER_HATS.length;
    if (kind === 'kid') v.s = 0.62 + rnd() * 0.08; else if (kind !== 'sit') v.s = 0.96 + rnd() * 0.1;
    if (kind === 'sit') v.lift = 0.06;
    if (act !== 'walk') GROUND.shadows.push({ kind: 'blob', x: v.x, z: v.z, r: 0.42, h: 1.7 * v.s });
    list.push(v);
    return v;
  };
  /* a little knot by the entrance, people leaning on the boards, a queue at the cocoa stand */
  add('adult', 'wave', -17.3, -2.4); add('kid', 'wave', -17.7, 0.4); add('adult', 'cocoa', -17.1, 2.8, { cup: true });
  add('adult', 'wave', -1.6, -12.7); add('adult', 'cocoa', 0.4, -12.8, { cup: true }); add('kid', 'stand', 1.8, -12.5);
  add('adult', 'cocoa', -2.0, 12.7, { cup: true }); add('adult', 'stand', 0.2, 12.6);
  add('adult', 'wave', 17.3, -2.6); add('adult', 'cocoa', 17.7, 1.3, { cup: true });
  add('adult', 'cocoa', 11.3, -15.6, { cup: true, yaw: Math.PI }); add('kid', 'cocoa', 12.6, -15.4, { cup: true, yaw: Math.PI });
  /* a couple on each of two benches */
  add('adult', 'sit', -6.45, -12.1, { yaw: 0, cup: true }); add('adult', 'sit', -5.55, -12.1, { yaw: 0 });
  add('kid', 'sit', 5.55, 12.1, { yaw: Math.PI }); add('adult', 'sit', 6.45, 12.1, { yaw: Math.PI });
  /* and a stroll round the rink, both ways */
  for (let i = 0; i < 8; i++) add(i < 6 ? 'adult' : 'kid', 'walk', 0, 0, { s0: (i / 8) * P.len + rnd() * 6, dir: i % 2 ? 1 : -1, speed: (i < 6 ? 1.15 : 1.0) + rnd() * 0.25, lane: (rnd() - 0.5) * 0.7, cup: i === 1 || i === 5 });
  const kinds = ['adult', 'kid', 'sit'], tintMat = () => paintMaterial({ tints: true, objNoise: true, noiseScale: 0.9 });
  kinds.forEach((k, bi) => {
    const geo = villagerGeo(k), mine = list.filter((v) => v.kind === k), n = mine.length;
    const mesh = new T.InstancedMesh(geo, tintMat(), n);
    const tA = new Float32Array(n * 3), tB = new Float32Array(n * 3), seed = new Float32Array(n);
    mine.forEach((v, ii) => { v.bi = bi; v.ii = ii; tA.set(lin(VILLAGER_COATS[v.coat]), ii * 3); tB.set(lin(VILLAGER_HATS[v.hat]), ii * 3); seed[ii] = rnd(); });
    addInstAttr(geo, 'aTintA', tA, 3); addInstAttr(geo, 'aTintB', tB, 3); addInstAttr(geo, 'aSeed', seed, 1);
    mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(mesh);
    RINK_CROWD.bodies.push(mesh);
  });
  /* two arms for everyone */
  const na = list.length * 2, ageo = villagerArmGeo(), amesh = new T.InstancedMesh(ageo, tintMat(), na);
  const aA = new Float32Array(na * 3), aB = new Float32Array(na * 3), aseed = new Float32Array(na);
  list.forEach((v, i) => { for (let k = 0; k < 2; k++) { aA.set(lin(VILLAGER_COATS[v.coat]), (i * 2 + k) * 3); aB.set(lin(VILLAGER_HATS[v.hat]), (i * 2 + k) * 3); aseed[i * 2 + k] = rnd(); } });
  addInstAttr(ageo, 'aTintA', aA, 3); addInstAttr(ageo, 'aTintB', aB, 3); addInstAttr(ageo, 'aSeed', aseed, 1);
  amesh.frustumCulled = false; amesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(amesh);
  RINK_CROWD.arms = amesh;
  const nc = list.filter((v) => v.cup).length, cmesh = new T.InstancedMesh(cupGeo(), paintMaterial({}), nc);
  cmesh.frustumCulled = false; cmesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(cmesh);
  RINK_CROWD.cups = cmesh;
  updateVillagers(0);
}
const _vm = new T.Matrix4(), _vq = new T.Quaternion(), _ve = new T.Euler(), _vp = new T.Vector3(), _vs = new T.Vector3(), _va = new T.Matrix4(), _vb = new T.Matrix4(), _vh = new T.Vector3();
function updateVillagers(t) {
  const C = RINK_CROWD;
  if (!C.arms) return;
  let ai = 0, ci = 0;
  for (let i = 0; i < C.list.length; i++) {
    const v = C.list[i];
    let x = v.x, z = v.z, yaw = v.yaw, roll = 0, bob = 0;
    let lRx = 0, lRz = 0.12, rRx = 0, rRz = -0.12;
    if (v.act === 'walk') {
      const P = C.path, s = (((v.s0 + v.dir * v.speed * t) % P.len) + P.len) % P.len, f = s / P.len * P.n, i0 = Math.floor(f) % P.n, i1 = (i0 + 1) % P.n, k = f - Math.floor(f);
      const tx = lerp(P.tx[i0], P.tx[i1], k) * v.dir, tz = lerp(P.tz[i0], P.tz[i1], k) * v.dir;
      x = lerp(P.x[i0], P.x[i1], k) + tz * v.lane; z = lerp(P.z[i0], P.z[i1], k) - tx * v.lane;
      yaw = Math.atan2(tx, tz);
      const st = t * v.speed * 3.6 + v.ph;
      bob = Math.abs(Math.sin(st)) * 0.05; roll = Math.sin(st) * 0.07;
      lRx = Math.sin(st) * 0.5; rRx = v.cup ? -1.15 + Math.sin(st) * 0.05 : -Math.sin(st) * 0.5;
    } else if (v.act === 'wave') {
      yaw += Math.sin(t * 0.7 + v.ph) * 0.22;
      rRz = -2.5 + Math.sin(t * 7.5 + v.ph) * 0.36;
      bob = v.kind === 'kid' ? Math.abs(Math.sin(t * 5.2 + v.ph)) * 0.14 : Math.abs(Math.sin(t * 2.6 + v.ph)) * 0.03;
      roll = Math.sin(t * 2.6 + v.ph) * 0.05;
    } else if (v.act === 'cocoa') {
      yaw += Math.sin(t * 0.5 + v.ph) * 0.18;
      rRx = -1.15 - smoothstep(0.72, 0.92, Math.sin(t * 0.55 + v.ph) * 0.5 + 0.5) * 0.8;
      lRz = 0.12 + Math.sin(t * 1.3 + v.ph) * 0.05;
    } else if (v.act === 'sit') {
      yaw += Math.sin(t * 0.45 + v.ph) * 0.1;
      lRx = -0.8; rRx = v.cup ? -1.1 : -0.8; lRz = 0.1; rRz = -0.1;
      roll = Math.sin(t * 0.8 + v.ph) * 0.02;
    } else {
      yaw += Math.sin(t * 0.6 + v.ph) * 0.3;
      bob = Math.abs(Math.sin(t * 1.9 + v.ph)) * 0.015;
    }
    _ve.set(0, yaw, roll, 'YXZ');
    _vm.compose(_vp.set(x, TOWN_Y + v.lift + bob, z), _vq.setFromEuler(_ve), _vs.set(v.s, v.s, v.s));
    C.bodies[v.bi].setMatrixAt(v.ii, _vm);
    for (let side = 1; side >= -1; side -= 2) {
      _va.makeRotationFromEuler(_ve.set(side > 0 ? lRx : rRx, 0, side > 0 ? lRz : rRz, 'XYZ'));
      _vb.makeTranslation(side * 0.29, 1.2, 0).multiply(_va);
      _va.copy(_vm).multiply(_vb);
      C.arms.setMatrixAt(ai++, _va);
      if (side < 0 && v.cup) {
        _vh.set(0, -0.62, 0.03).applyMatrix4(_vb);
        C.cups.setMatrixAt(ci++, _va.copy(_vm).multiply(_vb.makeTranslation(_vh.x, _vh.y, _vh.z)));
      }
    }
  }
  for (const b of C.bodies) b.instanceMatrix.needsUpdate = true;
  C.arms.instanceMatrix.needsUpdate = true;
  C.cups.instanceMatrix.needsUpdate = true;
}
function buildRinkScene(scene) {
  buildRinkLights(TOWN_PROPS, TOWN_Y);
  buildRinkArch(TOWN_PROPS, scene, TOWN_Y);
  buildCocoaStand(TOWN_PROPS, scene, TOWN_Y);
  buildVillagers(scene);
}
/* ---- Church with the countdown clock ---------------------------------------- */
const CLOCK = { hands: [] };
function makeClockTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(256, 256, 30, 256, 256, 256);
  grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.8, '#fbf5e6'); grd.addColorStop(1, '#eadcb9');
  g.fillStyle = grd;
  g.beginPath(); g.arc(256, 256, 252, 0, TAU); g.fill();
  g.strokeStyle = '#3a2a22';
  g.lineWidth = 10; g.beginPath(); g.arc(256, 256, 240, 0, TAU); g.stroke();
  g.lineWidth = 3; g.beginPath(); g.arc(256, 256, 200, 0, TAU); g.stroke();
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * TAU, r0 = i % 5 === 0 ? 204 : 216, r1 = 232;
    g.lineWidth = i % 5 === 0 ? 7 : 2.5;
    g.beginPath(); g.moveTo(256 + Math.sin(a) * r0, 256 - Math.cos(a) * r0); g.lineTo(256 + Math.sin(a) * r1, 256 - Math.cos(a) * r1); g.stroke();
  }
  g.fillStyle = '#3a2a22';
  g.font = 'bold 46px Georgia, "Times New Roman", serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 1; i <= 12; i++) { const a = (i / 12) * TAU; g.fillText(String(i), 256 + Math.sin(a) * 164, 260 - Math.cos(a) * 164); }
  /* a little golden sun where the hands will meet at sunrise */
  g.fillStyle = '#e8a23a';
  g.beginPath(); g.arc(256, 256, 26, 0, TAU); g.fill();
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; g.beginPath(); g.moveTo(256 + Math.sin(a) * 34, 256 - Math.cos(a) * 34); g.lineTo(256 + Math.sin(a + 0.12) * 50, 256 - Math.cos(a + 0.12) * 50); g.lineTo(256 + Math.sin(a - 0.12) * 50, 256 - Math.cos(a - 0.12) * 50); g.fill(); }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function buildChurch(scene) {
  const b = new GeoBuilder();
  const Y = TOWN_Y, cx = CHURCH.x, cz = CHURCH.z, H = Math.PI / 2;
  const WALL = lin(0xece6da), STONE = lin(0x8b93a6), ROOF = lin(0x4a3f4a);
  const wallCol = (x, y) => { const k = 0.8 + 0.2 * smoothstep(-3.75, -1.5, y); return [WALL[0] * k, WALL[1] * k, WALL[2] * k]; };
  const nz = cz - 4, tz = cz + 10;
  /* Nave */
  b.add(G.rbox(11.6, 2.4, 20.6, 0.12), PAL.stone, M(cx, Y - 0.9, nz));
  b.add(G.rbox(11, 7.5, 20, 0.25), wallCol, M(cx, Y + 3.75, nz));
  const R = M(cx, 0, nz, 0, H, 0);
  addGableRoof((geo, color, m, fx) => b.add(geo, color, R.clone().multiply(m), fx), 20, 11, Y + 7.5, 7.0, 0.6, ROOF);
  for (const sg of [-1, 1]) b.add(prism(11, 7.0, 0.3), WALL, M(cx, Y + 7.5, nz + sg * 9.85, 0, H, 0));
  const JEWEL = [lin(0xffb84d), lin(0xff6f91), lin(0x5ad1c8), lin(0xb48cff), lin(0xffe08a), lin(0x6fa8ff)];
  for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) b.add(G.rbox(0.7, 6.2, 0.9, 0.08), STONE, M(cx + sx * 5.75, Y + 3.1, nz - 8.5 + i * 3.4));
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) {
    const m = M(cx + sx * 5.52, Y + 4.1, nz - 6.8 + i * 3.4, 0, sx * H, 0);
    b.add(G.box(1.56, 3.4, 0.12), PAL.dark, m.clone().multiply(M(0, 0, 0)));
    b.add(new T.CircleGeometry(0.78, 12, 0, Math.PI), PAL.dark, m.clone().multiply(M(0, 1.7, 0)));
    for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) b.add(G.plane(0.5, 0.66), JEWEL[(i * 3 + r * 2 + c + (sx > 0 ? 1 : 4)) % 6], m.clone().multiply(M(-0.29 + c * 0.58, -1.08 + r * 0.72, 0.07)), [1.9, 0]);
    for (let c = 0; c < 2; c++) b.add(new T.CircleGeometry(0.3, 8, 0, Math.PI), JEWEL[(i + c * 3 + 2) % 6], m.clone().multiply(M(-0.29 + c * 0.58, 1.72, 0.07)), [1.9, 0]);
    GLOWS.push({ x: cx + sx * 6.4, y: Y + 4.1, z: nz - 6.8 + i * 3.4, size: 5.5, c: [0.3, 0.17, 0.16] });
    GROUND.pools.push({ x: cx + sx * 9.5, z: nz - 6.8 + i * 3.4, r: 4.5, s: 0.42 });
  }
  /* Tower */
  b.add(G.rbox(6.0, 2.4, 6.0, 0.12), PAL.stone, M(cx, Y - 0.9, tz));
  b.add(G.rbox(5.6, 19, 5.6, 0.2), (x, y) => { const k = 0.82 + 0.18 * smoothstep(-9.5, -7, y); return [WALL[0] * k, WALL[1] * k, WALL[2] * k]; }, M(cx, Y + 9.5, tz));
  for (const y of [6.5, 12.2, 19.0]) b.add(G.rbox(5.9, 0.36, 5.9, 0.08), STONE, M(cx, Y + y, tz));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(G.box(0.5, 19, 0.5), STONE, M(cx + sx * 2.62, Y + 9.5, tz + sz * 2.62));
  /* Door and steps */
  const dm = M(cx, Y, tz + 2.8, 0, 0, 0);
  const dadd = (geo, color, mm, fx) => b.add(geo, color, dm.clone().multiply(mm), fx);
  dadd(G.box(2.9, 3.6, 0.2), STONE, M(0, 1.8, 0));
  dadd(G.rbox(2.4, 3.2, 0.16, 0.05), PAL.woodD, M(0, 1.6, 0.06));
  dadd(G.box(0.06, 3.2, 0.05), PAL.dark, M(0, 1.6, 0.16));
  for (const sx of [-1, 1]) dadd(G.sph(0.07, 6, 5), PAL.gold, M(sx * 0.18, 1.5, 0.2));
  dadd(G.tor(0.42, 0.11, 6, 14), PAL.green, M(0, 2.5, 0.2));
  for (let i = 0; i < 6; i++) dadd(G.sph(0.07, 5, 4), PAL.red, M(Math.cos(i * 1.047) * 0.42, 2.5 + Math.sin(i * 1.047) * 0.42, 0.3));
  dadd(G.rbox(5.0, 0.3, 1.5, 0.06), PAL.stone, M(0, 0.15, 0.9)); dadd(G.rbox(5.8, 0.3, 2.6, 0.06), PAL.stone, M(0, 0.0, 1.5));
  for (const sx of [-1, 1]) { dadd(G.sph(0.2, 8, 6), PAL.warm, M(sx * 2.0, 2.9, 0.35), [3.4, 0]); GLOWS.push({ x: cx + sx * 2.0, y: Y + 2.9, z: tz + 3.2, size: 3.4, c: [1.0, 0.6, 0.26] }); }
  /* Rose window */
  for (let i = 0; i < 8; i++) b.add(new T.CircleGeometry(1.3, 4, (i / 8) * TAU, TAU / 8), JEWEL[i % 6], M(cx, Y + 9.2, tz + 2.83), [1.9, 0]);
  b.add(new T.CircleGeometry(1.5, 20), PAL.dark, M(cx, Y + 9.2, tz + 2.81));
  b.add(new T.TorusGeometry(1.42, 0.12, 6, 24), STONE, M(cx, Y + 9.2, tz + 2.86));
  b.add(new T.CircleGeometry(0.4, 12), lin(0xffe08a), M(cx, Y + 9.2, tz + 2.87), [2.6, 0]);
  /* Belfry */
  /* the belfry glows like a lantern behind dark louvres, so the top of the tower never reads as a black square */
  b.add(G.box(4.2, 4.6, 4.2), lin(0xffbe6e), M(cx, Y + 21.3, tz), [1.25, 0]);
  for (let k = 0; k < 4; k++) for (const y of [-1.5, -0.5, 0.5, 1.5]) b.add(G.box(4.4, 0.2, 0.3), PAL.dark, M(cx + Math.sin(k * H) * 2.12, Y + 21.3 + y, tz + Math.cos(k * H) * 2.12, 0, k * H, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(G.rbox(0.8, 4.6, 0.8, 0.08), WALL, M(cx + sx * 2.45, Y + 21.3, tz + sz * 2.45));
  b.add(G.lathe([[0.06, 0.95], [0.3, 0.85], [0.44, 0.4], [0.58, 0.05], [0.8, -0.2], [0.84, -0.3]], 14), PAL.gold, M(cx, Y + 21.4, tz));
  b.add(G.rbox(6.1, 0.5, 6.1, 0.1), STONE, M(cx, Y + 23.75, tz));
  b.add(G.cone(4.3, 10.5, 4), ROOF, M(cx, Y + 29.15, tz, 0, Math.PI / 4, 0));
  b.add(G.cone(2.9, 7.0, 4), PAL.snow, M(cx, Y + 31.15, tz, 0, Math.PI / 4, 0));
  b.add(G.sph(0.38, 10, 8), PAL.gold, M(cx, Y + 34.7, tz));
  b.add(G.cyl(0.05, 0.05, 1.3, 6), PAL.gold, M(cx, Y + 35.5, tz));
  const mesh = new T.Mesh(b.build(), paintMaterial({}));
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  /* Clock faces and hands on all four sides */
  const tex = makeClockTexture();
  const faceMat = new T.ShaderMaterial({
    uniforms: Object.assign({}, U, { uMap: { value: tex }, uGain: { value: 1.45 } }),
    side: T.DoubleSide,   /* the dial is lit from inside the tower, so it also shows white if the camera ever sees its back */
    vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: GLSL_COMMON + /* glsl */`
      varying vec2 vUv;
      varying vec3 vW;
      uniform sampler2D uMap;
      uniform float uGain;
      void main() {
        gl_FragColor = vec4(applyFog(texture2D(uMap, vUv).rgb * uGain, vW), 1.0);
      }
    `
  });
  const faceGeo = new T.CircleGeometry(2.0, 44);
  const ringGeo = new GeoBuilder().add(G.tor(2.08, 0.13, 6, 32), PAL.gold, M(0, 0, 0)).build();
  const hourGeo = new GeoBuilder().add(G.box(0.26, 1.35, 0.07), PAL.dark, M(0, 0.5, 0)).build();
  const minGeo = new GeoBuilder().add(G.box(0.17, 1.95, 0.07), PAL.dark, M(0, 0.82, 0)).build();
  const handMat = paintMaterial({ objNoise: true, noiseScale: 1.5 });
  for (let k = 0; k < 4; k++) {
    const g = new T.Group();
    g.position.set(cx, Y + 15.2, tz);
    g.rotation.y = k * H;
    const face = new T.Mesh(faceGeo, faceMat); face.position.z = 2.83; g.add(face);
    GLOWS.push({ x: cx + Math.sin(k * H) * 3.3, y: Y + 15.2, z: tz + Math.cos(k * H) * 3.3, size: 9, c: [0.07, 0.065, 0.05] });
    GLOWS.push({ x: cx + Math.sin(k * H) * 2.7, y: Y + 21.3, z: tz + Math.cos(k * H) * 2.7, size: 7, c: [0.3, 0.17, 0.06] });
    const ring = new T.Mesh(ringGeo, handMat); ring.position.z = 2.86; g.add(ring);
    const hh = new T.Mesh(hourGeo, handMat); hh.position.z = 2.96; g.add(hh);
    const mh = new T.Mesh(minGeo, handMat); mh.position.z = 3.04; g.add(mh);
    CLOCK.hands.push({ mesh: hh, minute: false }, { mesh: mh, minute: true });
    scene.add(g);
  }
  COLLIDERS.push({ type: 'box', x: cx, y: Y + 5.5, z: nz, hx: 5.9, hy: 5.5, hz: 10.3, rot: 0 });
  COLLIDERS.push({ type: 'box', x: cx, y: Y + 12.2, z: nz, hx: 3.4, hy: 2.4, hz: 10.3, rot: 0 });
  COLLIDERS.push({ type: 'box', x: cx, y: Y + 12, z: tz, hx: 3.0, hy: 12, hz: 3.0, rot: 0 });
  COLLIDERS.push({ type: 'cyl', x: cx, z: tz, r: 2.6, y0: Y + 24, y1: Y + 35, cone: [3.7, 0.5] });
  GROUND.shadows.push({ kind: 'box', x: cx, z: nz, w: 11.6, d: 20.6, rot: 0, h: 11 });
  GROUND.shadows.push({ kind: 'box', x: cx, z: tz, w: 6, d: 6, rot: 0, h: 26 });
  GROUND.pools.push({ x: cx, z: tz + 6, r: 7, s: 0.75 });
}
/* The clock counts down to sunrise: 4:00 at take-off, both hands meet at twelve when the sun is up. */
function updateClock(remaining) {
  const hours = remaining / 60;
  for (const h of CLOCK.hands) h.mesh.rotation.z = -(h.minute ? hours % 1 : hours / 12) * TAU;
}

/* ---- The red covered bridge --------------------------------------------------- */
function buildBridge(scene) {
  const b = new GeoBuilder();
  const x = BRIDGE.x, zc = (BRIDGE.z0 + BRIDGE.z1) / 2, L = BRIDGE.z1 - BRIDGE.z0, dy = BRIDGE.deckY, W = 8, H = Math.PI / 2;
  const RED = lin(0xb3302a), RED_D = lin(0x8f2622);
  for (const sz of [-1, 1]) b.add(G.rbox(11, 17, 7, 0.3), (px, py) => mix3(PAL.stoneD, PAL.stone, sat(0.5 + py / 17 + 0.2 * Math.sin(px * 3 + py * 2))), M(x, dy - 8.5, zc + sz * (L / 2 + 1.5)));
  for (const z of [zc - 15.5, zc + 15.5]) {
    for (const sx of [-1, 1]) b.add(G.rbox(0.9, 14, 0.9, 0.08), PAL.woodD, M(x + sx * 3.5, dy - 7.3, z));
    b.add(G.box(7.6, 0.5, 0.7), PAL.woodD, M(x, dy - 1.0, z)); b.add(G.box(7.6, 0.4, 0.6), PAL.woodD, M(x, dy - 6.5, z));
    b.add(G.box(0.3, 9.6, 0.3), PAL.woodD, M(x, dy - 3.8, z, 0, 0, 0.85)); b.add(G.box(0.3, 9.6, 0.3), PAL.woodD, M(x, dy - 3.8, z, 0, 0, -0.85));
  }
  b.add(G.box(W + 0.4, 0.5, L), PAL.woodD, M(x, dy - 0.25, zc));
  for (const sx of [-1, 1]) {
    const wx = x + sx * (W / 2);
    b.add(G.rbox(0.3, 3.4, L, 0.05), (px, py, pz) => mix3(RED_D, RED, sat(0.5 + py / 3.4 + 0.18 * Math.sin(pz * 2.2))), M(wx, dy + 1.7, zc));
    b.add(G.box(0.4, 0.24, L + 0.2), PAL.white, M(wx, dy + 3.45, zc)); b.add(G.box(0.4, 0.24, L + 0.2), PAL.white, M(wx, dy + 0.2, zc));
    const bays = 12, bl = L / bays, diag = Math.hypot(bl - 0.3, 3.0), ang = Math.atan2(3.0, bl - 0.3);
    for (let i = 0; i <= bays; i++) b.add(G.box(0.4, 3.4, 0.24), PAL.white, M(wx, dy + 1.7, BRIDGE.z0 + i * bl));
    for (let i = 0; i < bays; i++) {
      const bz = BRIDGE.z0 + (i + 0.5) * bl;
      b.add(G.box(0.36, 0.2, diag), PAL.white, M(wx, dy + 1.8, bz, ang, 0, 0));
      b.add(G.box(0.36, 0.2, diag), PAL.white, M(wx, dy + 1.8, bz, -ang, 0, 0));
      if (i % 2 === 1) {
        b.add(G.box(0.34, 1.0, 1.3), PAL.dark, M(wx, dy + 2.4, bz));
        b.add(G.plane(1.1, 0.8), PAL.warm, M(wx + sx * 0.18, dy + 2.4, bz, 0, sx * H, 0), [2.4, 0]);
      }
    }
  }
  const R = M(x, 0, zc, 0, H, 0);
  addGableRoof((geo, color, m, fx) => b.add(geo, color, R.clone().multiply(m), fx), L + 1.0, W + 0.4, dy + 3.5, 2.9, 0.5, RED_D, RED);
  for (const sz of [-1, 1]) {
    const ez = zc + sz * (L / 2);
    for (const sx of [-1, 1]) b.add(G.box(0.44, 3.4, 0.44), PAL.white, M(x + sx * (W / 2), dy + 1.7, ez));
    b.add(G.box(W + 0.44, 0.3, 0.44), PAL.white, M(x, dy + 3.45, ez));
    b.add(prism(W + 0.4, 2.9, 0.22), PAL.white, M(x, dy + 3.5, ez));
    for (const sx of [-1, 1]) LAMPS.push({ x: x + sx * 5.4, y: heightAt(x + sx * 5.4, zc + sz * (L / 2 + 4.5)), z: zc + sz * (L / 2 + 4.5) });
  }
  for (const z of [zc - 14, zc, zc + 14]) {
    b.add(G.sph(0.22, 8, 6), PAL.warm, M(x, dy + 2.95, z), [3.6, 0]);
    GLOWS.push({ x, y: dy + 2.95, z, size: 3.0, c: [1.0, 0.6, 0.26] });
  }
  const MULTI = [1, 4, 2, 3, 5];
  for (const sx of [-1, 1]) for (let i = 0; i < 44; i++) {
    BULBS.push({ x: x + sx * (W / 2 + 0.66), y: dy + 3.36 - 0.1 * (0.5 - 0.5 * Math.cos((i / 44) * TAU * 11)), z: BRIDGE.z0 - 0.3 + (i / 43) * (L + 0.6), c: BULB_COLS[MULTI[i % 5]], s: 1.2, mode: 5, seq: i });
  }
  const mesh = new T.Mesh(b.build(), paintMaterial({}));
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  COLLIDERS.push({ type: 'box', x, y: dy + 3.0, z: zc, hx: W / 2 + 0.8, hy: 3.5, hz: L / 2 + 0.6, rot: 0 });
  for (const sz of [-1, 1]) COLLIDERS.push({ type: 'box', x, y: dy - 8.5, z: zc + sz * (L / 2 + 1.5), hx: 5.5, hy: 8.5, hz: 3.5, rot: 0 });
  for (const z of [zc - 15.5, zc + 15.5]) for (const sx of [-1, 1]) COLLIDERS.push({ type: 'cyl', x: x + sx * 3.5, z, r: 0.7, y0: -2, y1: dy });
}

/* ---- Lighthouse ---------------------------------------------------------------- */
const LIGHTHOUSE = { beam: null, baseY: 0, glow: 0 };
function buildLighthouse(scene) {
  const b = new GeoBuilder();
  const y0 = heightAt(LIGHT.x, LIGHT.z);
  LIGHTHOUSE.baseY = y0;
  const WHITE = lin(0xf1eee6), RED = lin(0xc23a34), H = Math.PI / 2;
  const prof = [];
  for (let i = 0; i <= 14; i++) { const t = i / 14; prof.push([lerp(3.7, 2.45, Math.pow(t, 0.8)) + (i === 0 ? 0.3 : 0), t * 21]); }
  b.add(G.lathe(prof, 24), (x, y) => ((y > 5 && y < 9) || (y > 14 && y < 18) ? RED : WHITE), M(LIGHT.x, y0 - 0.3, LIGHT.z));
  b.add(G.rbox(1.4, 2.4, 0.5, 0.06), PAL.woodD, M(LIGHT.x, y0 + 1.2, LIGHT.z - 3.75));
  b.add(G.rbox(1.9, 0.3, 1.2, 0.06), PAL.stone, M(LIGHT.x, y0 + 0.15, LIGHT.z - 4.4));
  for (const w of [[3.6, 0.6], [9.6, 2.2], [12.4, 4.0], [17.2, 5.6]]) {
    const a = w[1], r = lerp(3.7, 2.45, Math.pow(w[0] / 21, 0.8)) + 0.02;
    b.add(G.plane(0.7, 1.1), PAL.warm, M(LIGHT.x + Math.sin(a) * r, y0 + w[0], LIGHT.z + Math.cos(a) * r, 0, a, 0), [2.4, 0]);
  }
  b.add(G.cyl(3.4, 3.4, 0.3, 22), PAL.iron, M(LIGHT.x, y0 + 21.1, LIGHT.z));
  b.add(G.tor(3.3, 0.06, 6, 28), PAL.iron, M(LIGHT.x, y0 + 22.3, LIGHT.z, H, 0, 0));
  for (let i = 0; i < 12; i++) b.add(G.box(0.07, 1.1, 0.07), PAL.iron, M(LIGHT.x + Math.cos(i * 0.5236) * 3.3, y0 + 21.75, LIGHT.z + Math.sin(i * 0.5236) * 3.3));
  b.add(G.cyl(2.1, 2.1, 0.3, 16), PAL.iron, M(LIGHT.x, y0 + 21.4, LIGHT.z));
  b.add(G.cyl(1.95, 1.95, 3.1, 14, true), lin(0xfff0c0), M(LIGHT.x, y0 + 22.9, LIGHT.z), [2.6, 0]);
  for (let i = 0; i < 8; i++) b.add(G.box(0.1, 3.1, 0.1), PAL.iron, M(LIGHT.x + Math.cos(i * 0.7854) * 1.97, y0 + 22.9, LIGHT.z + Math.sin(i * 0.7854) * 1.97));
  b.add(G.cone(2.6, 2.4, 14), lin(0x9c2a26), M(LIGHT.x, y0 + 25.65, LIGHT.z));
  b.add(G.cone(2.0, 1.3, 14), PAL.snow, M(LIGHT.x, y0 + 26.3, LIGHT.z));
  b.add(G.sph(0.3, 8, 6), PAL.gold, M(LIGHT.x, y0 + 27.1, LIGHT.z));
  const mesh = new T.Mesh(b.build(), paintMaterial({ doubleSided: true }));
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  const beamGeo = G.cone(18, 250, 22, true);
  beamGeo.translate(0, -125, 0);
  beamGeo.rotateZ(H);
  const beam = new T.Mesh(beamGeo, coneMaterial(0xfff2c8, 0.62));
  beam.position.set(LIGHT.x, y0 + 22.9, LIGHT.z);
  beam.frustumCulled = false;
  beam.renderOrder = 6;
  scene.add(beam);
  LIGHTHOUSE.beam = beam;
  COLLIDERS.push({ type: 'cyl', x: LIGHT.x, z: LIGHT.z, r: 4.3, y0: y0 - 1, y1: y0 + 28 });
  GROUND.shadows.push({ kind: 'blob', x: LIGHT.x, z: LIGHT.z, r: 3.6, h: 24 });
  GROUND.pools.push({ x: LIGHT.x, z: LIGHT.z - 5, r: 6, s: 0.5 });
}
const _bv = new T.Vector3();
function updateLighthouse(t) {
  if (!LIGHTHOUSE.beam) return;
  const a = t * 0.62;
  LIGHTHOUSE.beam.rotation.y = a;
  /* the lamp flares when the beam sweeps past the camera */
  const dx = camera.position.x - LIGHT.x, dz = camera.position.z - LIGHT.z, d = Math.hypot(dx, dz) || 1;
  const facing = Math.max(0, (Math.cos(a) * dx - Math.sin(a) * dz) / d);
  const f = Math.pow(facing, 24);
  LIGHTHOUSE.glow = f;
  setDynGlow(0, LIGHT.x, LIGHTHOUSE.baseY + 22.9, LIGHT.z, 5 + f * 16, 1.0 + f * 2.2, 0.9 + f * 1.9, 0.66 + f * 1.3);
}

/* ---- Railway viaduct, tunnel mouths and the steam train -------------------------- */
const TRAIN = { cars: [], s: 0, speed: 15, smokeT: 0, chimney: new T.Vector3(), visible: true };
const PORTAL_SV = 13;
function hardRect(u0, u1, v0, v1) {
  return [[u0, v0], [u1, v0], [u1, v0], [u1, v1], [u1, v1], [u0, v1], [u0, v1], [u0, v0]];
}
function buildViaduct(scene) {
  const b = new GeoBuilder();
  const s0 = track.sA - 4, s1 = track.sB + 4, L = s1 - s0;
  const n = Math.round(L / 20), sp = L / n, a = sp / 2 - 1.6, spring = 17.5, deckB = TRACK_Y - 0.9;
  const outline = [[s0, -6], [s1, -6], [s1, deckB], [s0, deckB]];
  const holes = [];
  for (let k = 0; k < n; k++) {
    const sc = s0 + (k + 0.5) * sp, h = [[sc - a, -5.7], [sc - a, spring]];
    for (let i = 1; i < 12; i++) { const th = Math.PI - (i / 12) * Math.PI; h.push([sc + Math.cos(th) * a, spring + Math.sin(th) * a]); }
    h.push([sc + a, spring]); h.push([sc + a, -5.7]);
    holes.push(h);
  }
  const geo = extrude(outline, 6.4, holes, 4);
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const s = pos.getX(i), y = pos.getY(i), z = pos.getZ(i) - 3.2;
    const p = trackAt(s), rx = -p.tz, rz = p.tx;
    const ox = nor.getX(i), oy = nor.getY(i), oz = nor.getZ(i);
    pos.setXYZ(i, p.x + rx * z, y, p.z + rz * z);
    nor.setXYZ(i, p.tx * ox + rx * oz, oy, p.tz * ox + rz * oz);
  }
  const STONE_L = lin(0x9aa3b5);
  b.add(geo, (x, y) => mix3(PAL.stoneD, STONE_L, sat(0.35 + y / 34)));
  const pts = [];
  for (let s = s0; s <= s1 + 0.01; s += 2) { const p = trackAt(s); pts.push([p.x, p.y, p.z]); }
  const sw = (profile, color) => b.add(sweep(pts, profile, { ref: [0, 1, 0] }), color);
  sw(hardRect(-0.9, -0.45, -3.6, 3.6), STONE_L);
  for (const v of [-3.35, 3.35]) { sw(hardRect(-0.45, 0.55, v - 0.22, v + 0.22), PAL.stone); sw(hardRect(0.55, 0.8, v - 0.3, v + 0.3), PAL.snow); }
  for (const v of [-0.72, 0.72]) sw(hardRect(-0.45, -0.27, v - 0.06, v + 0.06), PAL.iron);
  for (let s = s0 + 1; s < s1; s += 1.3) { const p = trackAt(s); b.add(G.box(2.3, 0.12, 0.3), PAL.woodD, M(p.x, TRACK_Y - 0.4, p.z, 0, Math.atan2(p.tx, p.tz), 0)); }
  for (let i = 0; i <= n; i++) {
    const s = s0 + i * sp, p = trackAt(s), g = heightAt(p.x, p.z);
    if (g < TRACK_Y - 5) {
      COLLIDERS.push({ type: 'box', x: p.x, y: (g + TRACK_Y) / 2, z: p.z, hx: 1.7, hy: (TRACK_Y - g) / 2, hz: 3.3, rot: Math.atan2(p.tx, p.tz) });
      GROUND.shadows.push({ kind: 'box', x: p.x, z: p.z, w: 6.4, d: 3.2, rot: Math.atan2(p.tx, p.tz), h: TRACK_Y - g });
    }
  }
  for (let s = track.sA + 20, k = 0; s < track.sB - 10; s += 38, k++) {
    const p = trackAt(s), side = k % 2 ? 1 : -1;
    LAMPS.push({ x: p.x - p.tz * side * 3.35, y: TRACK_Y + 0.8, z: p.z + p.tx * side * 3.35 });
  }
  for (let s = track.sA; s < track.sB; s += 10) {
    const p = trackAt(s);
    COLLIDERS.push({ type: 'box', x: p.x, y: TRACK_Y - 0.2, z: p.z, hx: 3.7, hy: 1.0, hz: 5.2, rot: Math.atan2(p.tx, p.tz) });
  }
  /* Tunnel mouths */
  for (const end of [0, 1]) {
    const s = end ? track.sB - PORTAL_SV - 0.6 : track.sA + PORTAL_SV + 0.6, p = trackAt(s), dir = end ? -1 : 1;
    const ox = p.tx * dir, oz = p.tz * dir, rot = Math.atan2(ox, oz);
    const m = M(p.x, 0, p.z, 0, rot, 0);
    const add = (g2, color, mm, fx) => b.add(g2, color, m.clone().multiply(mm), fx);
    add(G.rbox(18, 40, 2.6, 0.15), (x, y) => mix3(PAL.stoneD, STONE_L, sat(0.3 + y / 40)), M(0, 20, -1.3));
    add(G.box(6.6, 5.2, 0.3), PAL.dark, M(0, TRACK_Y + 2.6, 0.06));
    add(new T.CircleGeometry(3.3, 18, 0, Math.PI), PAL.dark, M(0, TRACK_Y + 5.2, 0.07));
    add(new T.TorusGeometry(3.6, 0.42, 6, 18, Math.PI), STONE_L, M(0, TRACK_Y + 5.2, 0.12));
    for (const sx of [-1, 1]) add(G.box(0.85, 5.2, 0.5), STONE_L, M(sx * 3.6, TRACK_Y + 2.6, 0.12));
    add(G.rbox(18.6, 0.8, 3.2, 0.2), PAL.snow, M(0, 40.3, -1.3));
    COLLIDERS.push({ type: 'box', x: p.x - ox * 1.3, y: 20, z: p.z - oz * 1.3, hx: 9, hy: 20, hz: 1.3, rot });
  }
  const mesh = new T.Mesh(b.build(), paintMaterial({}));
  mesh.frustumCulled = false;
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  if (PHONE) splitForCulling(mesh, 120);
}
function buildTrain(scene) {
  const mat = paintMaterial({ objNoise: true, noiseScale: 0.5 });
  const DK = lin(0x1c3a31), BLK = lin(0x18181c), RED = lin(0xa8302a), BRASS = lin(0xd9a441), H = Math.PI / 2;
  const loco = new GeoBuilder();
  loco.add(G.box(2.3, 0.5, 7.6), BLK, M(0, 0.95, 1.6));
  loco.add(G.cyl(1.0, 1.0, 4.6, 16), DK, M(0, 2.1, 2.4, H, 0, 0));
  loco.add(G.cyl(1.03, 1.03, 0.55, 16), BLK, M(0, 2.1, 4.85, H, 0, 0));
  for (const z of [0.9, 2.3, 3.7]) loco.add(G.cyl(1.04, 1.04, 0.1, 16), BRASS, M(0, 2.1, z, H, 0, 0));
  loco.add(G.cyl(0.36, 0.3, 1.1, 10), BLK, M(0, 3.5, 3.9)); loco.add(G.cyl(0.52, 0.36, 0.3, 10), BLK, M(0, 4.15, 3.9));
  loco.add(G.sph(0.46, 12, 8), BRASS, M(0, 3.0, 2.2, 0, 0, 0, 1, 0.8, 1));
  loco.add(G.sph(0.3, 10, 8), BRASS, M(0, 3.0, 1.0, 0, 0, 0, 1, 0.8, 1));
  loco.add(G.rbox(0.5, 0.5, 0.4, 0.08), PAL.warm2, M(0, 3.05, 5.05), [4.6, 0]);
  loco.add(G.rbox(2.6, 2.5, 2.1, 0.16), RED, M(0, 2.55, -1.3));
  loco.add(G.rbox(2.9, 0.22, 2.6, 0.1), BLK, M(0, 3.9, -1.3)); loco.add(G.rbox(2.8, 0.26, 2.5, 0.12), PAL.snow, M(0, 4.1, -1.3));
  for (const sx of [-1, 1]) loco.add(G.plane(1.1, 0.9), PAL.warm, M(sx * 1.31, 2.9, -1.3, 0, sx * H, 0), [2.6, 0]);
  loco.add(G.plane(1.3, 0.7), PAL.warm, M(0, 3.1, -0.24), [2.2, 0]);
  loco.add(G.cone(1.25, 1.9, 4), RED, M(0, 0.72, 5.5, H, 0, 0, 1, 1, 0.6));
  for (const sx of [-1, 1]) {
    for (const z of [0.4, 1.7, 3.0]) loco.add(G.cyl(0.62, 0.62, 0.2, 14), RED, M(sx * 1.18, 0.62, z, 0, 0, H));
    loco.add(G.box(0.1, 0.14, 3.0), BRASS, M(sx * 1.34, 0.62, 1.7));
    for (const z of [-3.6, -5.4]) loco.add(G.cyl(0.5, 0.5, 0.2, 12), RED, M(sx * 1.18, 0.5, z, 0, 0, H));
  }
  loco.add(G.rbox(2.4, 1.7, 3.5, 0.14), DK, M(0, 1.9, -4.5));
  loco.add(G.rbox(2.3, 0.5, 3.2, 0.2), BLK, M(0, 2.95, -4.5)); loco.add(G.rbox(2.2, 0.24, 3.2, 0.1), PAL.snow, M(0, 3.22, -4.5));
  const car = new GeoBuilder();
  const CR = lin(0x9b2c2c), CREAM = lin(0xf0e2c0);
  car.add(G.rbox(2.6, 2.3, 8.3, 0.24), CR, M(0, 2.1, 0));
  car.add(G.box(2.64, 0.16, 8.34), CREAM, M(0, 1.72, 0)); car.add(G.box(2.64, 0.07, 8.34), BRASS, M(0, 1.86, 0));
  car.add(G.rbox(2.8, 0.36, 8.7, 0.16), lin(0x2c2c33), M(0, 3.38, 0)); car.add(G.rbox(2.7, 0.3, 8.6, 0.14), PAL.snow, M(0, 3.64, 0));
  car.add(G.box(2.2, 0.5, 7.6), BLK, M(0, 0.8, 0));
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 6; i++) car.add(G.plane(0.92, 0.82), PAL.warm, M(sx * 1.31, 2.45, -3.3 + i * 1.32, 0, sx * H, 0), [2.4, 0]);
    for (const z of [-2.9, 2.9]) car.add(G.cyl(0.5, 0.5, 0.2, 12), BLK, M(sx * 1.18, 0.5, z, 0, 0, H));
  }
  for (const sz of [-1, 1]) car.add(G.plane(0.8, 1.5), PAL.warm, M(0, 2.1, sz * 4.16, 0, sz > 0 ? 0 : Math.PI, 0), [1.6, 0]);
  const locoMesh = new T.Mesh(loco.build(), mat);
  const carGeo = car.build();
  const offsets = [0, -10.75, -19.2, -27.65];
  offsets.forEach((off, i) => {
    const m = i === 0 ? locoMesh : new T.Mesh(carGeo, mat);
    m.frustumCulled = false;
    scene.add(m);
    TRAIN.cars.push({ mesh: m, off, half: i === 0 ? 3.6 : 3.9, col: { type: 'box', x: 0, y: 0, z: 0, hx: 1.5, hy: 2.4, hz: i === 0 ? 6.6 : 4.3, rot: 0, dynamic: true } });
    COLLIDERS.push(TRAIN.cars[i].col);
  });
  TRAIN.s = 610;
  updateTrain(0);
}
const _tm = new T.Matrix4(), _lp = new T.Vector3();
function updateTrain(dt) {
  TRAIN.s = (TRAIN.s + TRAIN.speed * dt) % track.len;
  TRAIN.cars.forEach((c, i) => {
    const a = trackAt(TRAIN.s + c.off + c.half), b = trackAt(TRAIN.s + c.off - c.half);
    const dx = a.x - b.x, dz = a.z - b.z, rot = Math.atan2(dx, dz);
    c.mesh.position.set((a.x + b.x) / 2, TRACK_Y - 0.27, (a.z + b.z) / 2);
    c.mesh.rotation.y = rot;
    c.col.x = c.mesh.position.x; c.col.z = c.mesh.position.z; c.col.y = TRACK_Y + 1.9; c.col.rot = rot;
    if (i === 0) {
      TRAIN.chimney.set(0, 4.35, 3.9).applyMatrix4(_tm.makeRotationY(rot)).add(c.mesh.position);
      const lp = _lp.set(0, 3.05, 5.5).applyMatrix4(_tm).add(c.mesh.position);
      setDynGlow(1, lp.x, lp.y, lp.z, 4.2, 1.5, 1.15, 0.7);
      TRAIN.visible = heightAt(c.mesh.position.x, c.mesh.position.z) < TRACK_Y + 1;
    }
  });
}

/* ---- Glow sprites (static + a few that move) ----------------------------------- */
const glows = { stat: null, dyn: null, dynMax: 12 };
function buildGlows(scene) {
  const quad = new T.PlaneGeometry(1, 1);
  const mk = (list) => {
    const g = new T.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    const pos = new Float32Array(list.length * 4), col = new Float32Array(list.length * 4);
    list.forEach((o, i) => { pos.set([o.x, o.y, o.z, o.size], i * 4); col.set([o.c[0], o.c[1], o.c[2], rng()], i * 4); });
    const pa = new T.InstancedBufferAttribute(pos, 4), ca = new T.InstancedBufferAttribute(col, 4);
    g.setAttribute('aPos', pa); g.setAttribute('aCol', ca);
    g.instanceCount = list.length;
    const mesh = new T.Mesh(g, glowMaterial());
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    scene.add(mesh);
    return { pos: pa, col: ca };
  };
  glows.stat = mk(GLOWS);
  glows.dyn = mk(new Array(glows.dynMax).fill(0).map(() => ({ x: 0, y: -9999, z: 0, size: 0, c: [0, 0, 0] })));
}
function setDynGlow(i, x, y, z, size, r, g, b) {
  const d = glows.dyn;
  if (!d) return;
  d.pos.setXYZW(i, x, y, z, size);
  d.col.setXYZW(i, r, g, b, 0.37);
  d.pos.needsUpdate = true; d.col.needsUpdate = true;
}

/* ---- Painting the ground --------------------------------------------------------
   One canvas becomes the terrain's light map: R = moonlight (shadows), B = packed
   snow on streets and the square. A second texture holds the coloured light that
   spills from windows, lamps and fairy lights. */
function paintGround(renderer) {
  const S = 2048, half = 520, k = S / (2 * half);
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const X = (v) => (v + half) * k;
  const moon = U.uMoonDir.value, hl = Math.hypot(moon.x, moon.z), dx = -moon.x / hl, dz = -moon.z / hl, tanE = moon.y / hl;

  /* --- shadows (R) --- */
  const sh = mk(), sc = sh.getContext('2d');
  sc.fillStyle = 'rgb(255,255,255)'; sc.fillRect(0, 0, S, S);
  sc.globalCompositeOperation = 'darken';
  const shCol = (s) => { const v = Math.round(255 * (1 - s)); return 'rgb(' + v + ',255,255)'; };
  /* soft drifts so the snow is never one flat tone */
  const dr = mulberry32(4242);
  for (let i = 0; i < 260; i++) {
    const x = X((dr() * 2 - 1) * 500), y = X((dr() * 2 - 1) * 500), r = (18 + dr() * 60) * k;
    const g = sc.createRadialGradient(x, y, 0, x, y, r);
    const v = 255 - Math.round(14 + dr() * 16);
    g.addColorStop(0, 'rgba(' + v + ',255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    sc.fillStyle = g;
    sc.beginPath(); sc.arc(x, y, r, 0, TAU); sc.fill();
  }
  const hull = (pts) => {
    pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  };
  for (const s of GROUND.shadows) {
    sc.fillStyle = shCol(s.kind === 'box' ? 0.58 : 0.48);
    sc.beginPath();
    if (s.kind === 'box') {
      const c = Math.cos(s.rot), sn = Math.sin(s.rot), pts = [], off = s.h / tanE;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const lx = sx * s.w / 2, lz = sz * s.d / 2;
        const wx = s.x + lx * c + lz * sn, wz = s.z - lx * sn + lz * c;
        pts.push([X(wx), X(wz)], [X(wx + dx * off), X(wz + dz * off)]);
      }
      hull(pts).forEach((p, i) => (i ? sc.lineTo(p[0], p[1]) : sc.moveTo(p[0], p[1])));
    } else {
      const off = (s.h * 0.75) / tanE, ang = Math.atan2(dz, dx);
      sc.ellipse(X(s.x + dx * off * 0.5), X(s.z + dz * off * 0.5), (off * 0.5 + s.r) * k, s.r * k * 1.15, ang, 0, TAU);
    }
    sc.fill();
  }
  /* --- coloured light pools: { x, z, r, s, c?: [r,g,b] linear, dx?, dz?, r2? (an ellipse: r along (dx,dz), r2 across) } --- */
  const PS = 1024, pk = PS / (2 * half), WARM = [1.0, 0.38, 0.04];
  const acc = new Float32Array(PS * PS * 3);
  /* golden light spilling from the front windows of every house: a broad band along the facade */
  for (const hs of HOUSES) {
    if (hs.y === undefined) continue;
    const nx = Math.sin(hs.rot), nz = Math.cos(hs.rot);
    GROUND.pools.push({ x: hs.x + nx * 8.5, z: hs.z + nz * 8.5, r: 5.5, r2: 3, dx: nz, dz: -nx, s: 0.32, c: [1.0, 0.44, 0.05] });
  }
  for (const p of GROUND.pools) {
    const c = p.c || WARM, s = p.s === undefined ? 1 : p.s;
    const ux = p.dx === undefined ? 1 : p.dx, uz = p.dz || 0;
    const r1 = Math.max(1.2, p.r * pk), r2 = Math.max(1.2, (p.r2 || p.r) * pk), rm = Math.max(r1, r2);
    const cx = (p.x + half) * pk, cz = (p.z + half) * pk;
    const x0 = Math.max(0, Math.floor(cx - rm)), x1 = Math.min(PS - 1, Math.ceil(cx + rm));
    const z0 = Math.max(0, Math.floor(cz - rm)), z1 = Math.min(PS - 1, Math.ceil(cz + rm));
    for (let z = z0; z <= z1; z++) {
      const dz = z + 0.5 - cz;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const lx = dx * ux + dz * uz, lz = dz * ux - dx * uz;
        const q = (lx * lx) / (r1 * r1) + (lz * lz) / (r2 * r2);
        if (q >= 1) continue;
        /* a bright core under the lamp and a long tail that reaches zero with no slope, so there is never an edge to see */
        const f = (1 - q) * (1 - q) * Math.exp(-2.6 * q) * s, o = (z * PS + x) * 3;
        acc[o] += c[0] * f; acc[o + 1] += c[1] * f; acc[o + 2] += c[2] * f;
      }
    }
  }
  const pcan = mk(); pcan.width = pcan.height = PS;
  const pctx = pcan.getContext('2d'), pimg = pctx.createImageData(PS, PS), ppx = pimg.data;
  /* overlapping pools blend towards their sum instead of adding up, so a busy front garden glows without burning out */
  const soft = (v) => Math.round(255 * (1 - Math.exp(-1.15 * v)));
  for (let i = 0, n = PS * PS; i < n; i++) {
    ppx[i * 4] = soft(acc[i * 3]); ppx[i * 4 + 1] = soft(acc[i * 3 + 1]); ppx[i * 4 + 2] = soft(acc[i * 3 + 2]); ppx[i * 4 + 3] = 255;
  }
  pctx.putImageData(pimg, 0, 0);
  /* --- streets and the square (B) --- */
  const rd = mk(), rc = rd.getContext('2d');
  rc.fillStyle = '#000'; rc.fillRect(0, 0, S, S);
  rc.globalCompositeOperation = 'lighter';
  rc.strokeStyle = 'rgb(0,0,190)'; rc.lineCap = 'round'; rc.lineJoin = 'round';
  for (const s of STREETS) {
    rc.lineWidth = s.w * 2 * k;
    rc.beginPath();
    s.pts.forEach((p, i) => (i ? rc.lineTo(X(p[0]), X(p[1])) : rc.moveTo(X(p[0]), X(p[1]))));
    rc.stroke();
  }
  for (const r of GROUND.roads) {
    rc.fillStyle = 'rgb(0,0,150)';
    const x = X(r.x - r.w / 2), y = X(r.z - r.d / 2), w = r.w * k, h = r.d * k, q = r.r * k;
    rc.beginPath();
    rc.moveTo(x + q, y); rc.lineTo(x + w - q, y); rc.quadraticCurveTo(x + w, y, x + w, y + q); rc.lineTo(x + w, y + h - q); rc.quadraticCurveTo(x + w, y + h, x + w - q, y + h);
    rc.lineTo(x + q, y + h); rc.quadraticCurveTo(x, y + h, x, y + h - q); rc.lineTo(x, y + q); rc.quadraticCurveTo(x, y, x + q, y);
    rc.fill();
  }
  /* --- combine --- */
  const main = mk(), mc = main.getContext('2d');
  mc.fillStyle = 'rgb(255,0,0)'; mc.fillRect(0, 0, S, S);
  mc.filter = 'blur(8px)'; mc.globalCompositeOperation = 'multiply'; mc.drawImage(sh, 0, 0);
  /* the street mask adds its blue channel; multiplying by it would black out the moonlight */
  mc.filter = 'blur(3px)'; mc.globalCompositeOperation = 'lighter'; mc.drawImage(rd, 0, 0);
  mc.filter = 'none';
  const tex = new T.CanvasTexture(main);
  tex.flipY = false;
  tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  const ptex = new T.CanvasTexture(pcan);
  ptex.flipY = false;
  ptex.wrapS = ptex.wrapT = T.ClampToEdgeWrapping;
  ptex.minFilter = T.LinearMipmapLinearFilter;
  ptex.magFilter = T.LinearFilter;
  ptex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  ptex.needsUpdate = true;
  TERRAIN_U.uPools.value = ptex;
  TERRAIN_U.uLightmap.value = tex;
  TERRAIN_U.uLmScale.value.set(1 / (2 * half), 1 / (2 * half));
}

/* --------------------------------------------------------------------------
   7d. Christmas decorations: lit pines, roof garlands, front gardens, the
   lights strung over Main Street and the festival round the big tree.
   -------------------------------------------------------------------------- */
const DEC = { trees: 0, posts: 0, fences: 0, stars: 0 };

/* red, gold, green and blue - the four classic colours */
const DEC_COLS = [[1.0, 0.035, 0.03], [1.0, 0.4, 0.04], [0.04, 1.0, 0.12], [0.04, 0.16, 1.0]];
const DEC_COLS2 = [[1.0, 0.035, 0.03], [1.0, 0.4, 0.04], [0.04, 1.0, 0.12], [0.04, 0.16, 1.0], [1.0, 0.08, 0.42], [1.0, 0.86, 0.66]];
const DEC_RED = lin(0xd9343a), DEC_WHITE = lin(0xf7f2e6), DEC_GOLD = lin(0xffd76a), DEC_TREE = lin(0x24503a);
const DEC_STARS = [];

/* ---- helpers --------------------------------------------------------------- */

/* A run of lights along a polyline: the bulbs hang and sag between the anchors. */
function decString(pts, opt) {
  const step = opt.step || 1.1, sag = opt.sag === undefined ? 0.3 : opt.sag;
  const cols = opt.cols || DEC_COLS, mode = opt.mode === undefined ? 1 : opt.mode;
  let seq = opt.seq || 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const n = Math.max(1, Math.round(len / step));
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n;
      BULBS.push({
        x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t) - sag * Math.sin(Math.PI * t), z: lerp(a[2], b[2], t),
        c: cols[seq % cols.length], s: opt.s || 1, mode, seq
      });
      seq++;
    }
  }
  return seq;
}

/* ---- lit pines ------------------------------------------------------------- */

/* The outside radius of a pine at a height and an angle: the scalloped cones,
   each tier with its cap of snow lying on top. */
function pineRadius(tiers, y, ang) {
  let best = 0;
  const even = (i) => ((((i % 2) + 2) % 2) === 0);
  for (const t of tiers) {
    const top = t.y + t.h;
    if (y < t.y - 0.3 * t.h || y > top) continue;
    const u = (ang - t.rot) / TAU * t.seg;
    const k = Math.floor(u), fr = u - k;
    const coneR = (rBase, yb, yt, sc, drop) => {
      const b = yb + (sc === 1 ? -drop : drop * 0.3);
      const f = (yt - y) / Math.max(1e-3, yt - b);
      return rBase * sc * Math.max(0, f);
    };
    const sh = t.h * 0.74, ybS = t.y + t.h + 0.1 - sh, ytS = t.y + t.h + 0.1;
    const rad = (i) => (even(i)
      ? (y >= ybS ? coneR(t.r * 0.88, ybS, ytS, 1, 0.1 * sh) : coneR(t.r, t.y, top, 1, 0.15 * t.h))
      : (y >= ybS ? coneR(t.r * 0.88, ybS, ytS, 0.7, 0.1 * sh) : coneR(t.r, t.y, top, 0.7, 0.15 * t.h)));
    best = Math.max(best, rad(k) + (rad(k + 1) - rad(k)) * fr);
  }
  return Math.max(best, 0.08);
}

/* One geometry holding many copies of a shape, each with its own place. */
function bakeCopies(geo, list) {
  const sp = geo.attributes.position, sn = geo.attributes.normal;
  const n = list.length, total = n * sp.count;
  const P = new Float32Array(total * 3), N = new Float32Array(total * 3);
  const v = new T.Vector3(), nv = new T.Vector3(), m = new T.Matrix4(), q = new T.Quaternion();
  const e = new T.Euler(0, 0, 0, 'YXZ'), s = new T.Vector3();
  for (let i = 0; i < n; i++) {
    const st = list[i];
    m.compose(v.set(st.x, st.y, st.z), q.setFromEuler(e.set(st.tilt || 0, st.ry || 0, 0)), s.set(st.s, st.s, st.s));
    const nm = new T.Matrix3().getNormalMatrix(m);
    for (let k = 0; k < sp.count; k++) {
      const o = (i * sp.count + k) * 3;
      v.fromBufferAttribute(sp, k).applyMatrix4(m);
      nv.fromBufferAttribute(sn, k).applyMatrix3(nm).normalize();
      P[o] = v.x; P[o + 1] = v.y; P[o + 2] = v.z;
      N[o] = nv.x; N[o + 1] = nv.y; N[o + 2] = nv.z;
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(P, 3));
  g.setAttribute('normal', new T.BufferAttribute(N, 3));
  return g;
}

/* A star for the top of a tree: a flat gold star, cut once and instanced. */
function decStarGeo() {
  const pts = [];
  for (let i = 0; i < 10; i++) { const a = H + (i / 10) * TAU, r = i % 2 ? 0.44 : 1.0; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  const b = new GeoBuilder();
  b.add(extrude(pts, 0.3), DEC_GOLD, M(0, 0, 0), [3.4, 0]);
  return b.build();
}

/* Every town tree, the trees along the bell route and a scattering of the
   forest near the town get a spiral of lights and a star. */
function decPines(props) {
  const rp = [];
  for (let i = 0; i < 420; i++) rp.push(route.curve.getPointAt(i / 420));
  for (const t of TREES) {
    const r = Math.hypot(t.x, t.z);
    let pick = r < 172 || t.deco;
    if (!pick) {
      let d = 1e9;
      for (const p of rp) { const dx = t.x - p.x, dz = t.z - p.z, q = dx * dx + dz * dz; if (q < d) d = q; }
      if (d < 45 * 45) pick = true;
      else if (r <= 330 && t.hue < 0.3) pick = true;
    }
    if (!pick) continue;
    const tiers = pineTiers(PINE_DEFS[t.variant]);
    const n = Math.round(22 + (t.s - 0.78) * 30);
    const turns = 2.2 + t.s * 0.8;
    for (let k = 0; k < n; k++) {
      const u = n > 1 ? k / (n - 1) : 0;
      const ly = 0.85 + u * (tiers.top - 1.5);
      const ang = u * turns * TAU;
      const rad = pineRadius(tiers, ly, ang) + 0.06;
      const wa = ang - t.rot;
      BULBS.push({
        x: t.x + Math.cos(wa) * rad * t.s, y: t.y + ly * t.s * t.sy, z: t.z + Math.sin(wa) * rad * t.s,
        c: DEC_COLS[k % 4], s: 1.35, mode: [5, 4, 2, 3][t.variant % 4], seq: k
      });
    }
    const sy = t.y + (tiers.top + 0.55) * t.s * t.sy;
    /* three stars crossed, so the topper shows a star from the side and from the air */
    for (const [ry, tilt] of [[t.rot, -0.42], [t.rot + H, -0.42], [t.rot, -0.42 - H]]) DEC_STARS.push({ x: t.x, y: sy, z: t.z, s: 0.95 * t.s, ry, tilt });
    GLOWS.push({ x: t.x, y: sy, z: t.z, size: 1.5 + t.s * 0.9, c: [0.9, 0.62, 0.22] });
    const pc = DEC_COLS[(t.variant + Math.floor(t.hue * 4)) % 4];
    GROUND.pools.push({ x: t.x, z: t.z, r: 5 + t.s * 2.5, s: 0.24, c: [pc[0] * 0.3 + 0.2, pc[1] * 0.3 + 0.18, pc[2] * 0.3 + 0.15] });
    DEC.trees++;
  }
}

/* ---- roof garlands --------------------------------------------------------- */

/* The lines the lights follow on one roof volume, in the house's own frame. */
function roofPaths(vol) {
  const { cx, cz, w, d, wallH, roofH, over = 0.55, ridge } = vol;
  const ridgeLen = ridge === 'z' ? d : w, spanLen = ridge === 'z' ? w : d;
  const half = spanLen / 2, alpha = Math.atan2(roofH, half), slope = Math.hypot(roofH, half), S = slope + over;
  const ue = Math.cos(alpha) * S, ye = wallH + roofH - Math.sin(alpha) * S;
  const top = wallH + roofH + 0.45, out = [];
  if (ridge === 'x') {
    const hx = ridgeLen / 2;
    out.push([[cx - hx - over, ye, cz + ue], [cx + hx + over, ye, cz + ue]]);
    out.push([[cx - hx - over, ye, cz - ue], [cx + hx + over, ye, cz - ue]]);
    out.push([[cx - hx - over, top, cz], [cx + hx + over, top, cz]]);
    out.push([[cx - hx - over, ye, cz + ue], [cx - hx - over, top, cz], [cx - hx - over, ye, cz - ue]]);
    out.push([[cx + hx + over, ye, cz + ue], [cx + hx + over, top, cz], [cx + hx + over, ye, cz - ue]]);
  } else {
    const hz = ridgeLen / 2;
    out.push([[cx - ue, ye, cz - hz - over], [cx - ue, ye, cz + hz + over]]);
    out.push([[cx + ue, ye, cz - hz - over], [cx + ue, ye, cz + hz + over]]);
    out.push([[cx, top, cz - hz - over], [cx, top, cz + hz + over]]);
    out.push([[cx - ue, ye, cz - hz], [cx, top, cz - hz], [cx + ue, ye, cz - hz]]);
    out.push([[cx - ue, ye, cz + hz], [cx, top, cz + hz], [cx + ue, ye, cz + hz]]);
  }
  return out;
}

/* Lights along the eaves, the ridge and the gables of every roof. */
function decRoofs(props) {
  let seq = 0;
  for (const hs of HOUSES) {
    const vols = KIT_VOLUMES[hs.variant], skip = KIT_SKIP[hs.variant];
    const mode = [4, 5, 2, 1][(hs.variant + (hs.x > 0 ? 1 : 0) + (hs.z > 0 ? 2 : 0)) % 4];
    vols.forEach((vol, vi) => {
      const paths = roofPaths(vol);
      paths.forEach((pts, pi) => {
        if (skip[vi] && skip[vi].indexOf(pi) >= 0) return;
        const w = pts.map((p) => houseLocalToWorld(hs, p));
        seq = decString(w, { step: 0.95, sag: 0.3, cols: DEC_COLS2, mode, seq, s: 1.3 });
      });
    });
  }
}

/* ---- front gardens --------------------------------------------------------- */

/* A picket fence with a run of lights along the top rail. */
function decFence(props, ax, az, bx, bz, y, seq) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 2) return;
  const ux = dx / len, uz = dz / len, ry = Math.atan2(-uz, ux);
  const put = (geo, color, d, h, fx) => props.add(geo, color, M(ax + ux * d, y + h, az + uz * d, 0, ry, 0), fx);
  put(G.box(len, 0.08, 0.06), PAL.wood, len / 2, 0.34);
  put(G.box(len, 0.08, 0.06), PAL.wood, len / 2, 0.74);
  const n = Math.max(4, Math.round(len / 0.44));
  for (let i = 0; i <= n; i++) {
    const d = (i / n) * len;
    put(G.box(0.1, 0.78, 0.05), PAL.white, d, 0.45);
    put(G.cone(0.075, 0.16, 4), PAL.white, d, 0.92);
  }
  const np = Math.max(2, Math.round(len / 2.8));
  for (let i = 0; i <= np; i++) {
    const d = (i / np) * len;
    put(G.box(0.17, 1.12, 0.17), PAL.woodD, d, 0.56);
    put(G.cone(0.1, 0.18, 4), DEC_GOLD, d, 1.2, [1.1, 0]);
  }
  const pts = [];
  for (let i = 0; i <= 6; i++) { const d = (i / 6) * len; pts.push([ax + ux * d, y + 0.95, az + uz * d]); }
  decString(pts, { step: len / 8, sag: 0.22, cols: DEC_COLS2, mode: seq % 2 ? 4 : 5, seq, s: 1.25 });
  DEC.fences++;
}

/* A wreath on a door: greenery, a red bow and a few tiny lights. */
function decWreath(props, x, y, z, rot) {
  const m = M(x, y, z, 0, rot, 0);
  const put = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
  put(G.tor(0.44, 0.13, 6, 14), DEC_TREE, M(0, 0, 0));
  put(G.tor(0.47, 0.045, 5, 12), PAL.snow, M(0, 0, -0.02));
  put(G.tor(0.16, 0.055, 5, 10), DEC_RED, M(-0.15, -0.3, 0.05, 0, 0, 0.5, 1.2, 0.8, 1.5));
  put(G.tor(0.16, 0.055, 5, 10), DEC_RED, M(0.15, -0.3, 0.05, 0, 0, -0.5, 1.2, 0.8, 1.5));
  put(G.sph(0.08, 6, 5), DEC_RED, M(0, -0.25, 0.1));
  for (let i = 0; i < 5; i++) {
    const a = -1.0 + i * 0.5;
    const p = new T.Vector3(Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0.12).applyMatrix4(m);
    BULBS.push({ x: p.x, y: p.y, z: p.z, c: DEC_COLS[i % 4], s: 0.8, mode: 3, seq: i });
  }
}

/* A lantern that glows: a warm glass box in a little iron hood. */
function decLantern(props, x, y, z, rot, sc) {
  const m = M(x, y, z, 0, rot, 0, sc);
  const put = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
  put(G.cyl(0.055, 0.07, 0.55, 6), PAL.iron, M(0, 0.27, 0));
  put(G.rbox(0.27, 0.34, 0.27, 0.05), PAL.warm, M(0, 0.72, 0), [3.8, 0]);
  put(G.cone(0.24, 0.18, 6), PAL.iron, M(0, 0.97, 0));
  put(G.sph(0.05, 6, 4), DEC_GOLD, M(0, 1.08, 0));
  GLOWS.push({ x, y: y + 0.72 * sc, z, size: 2.1 * sc, c: [1.0, 0.64, 0.28] });
  GROUND.pools.push({ x, z, r: 3.4 * sc, s: 0.36 });
}

/* A snowman: three balls, a hat and a scarf. */
function decSnowman(props, x, y, z, rot, sc) {
  const m = M(x, y, z, 0, rot, 0, sc);
  const put = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
  put(G.sph(0.62, 12, 9), PAL.snow, M(0, 0.55, 0));
  put(G.sph(0.45, 12, 9), PAL.snow, M(0, 1.4, 0));
  put(G.sph(0.32, 12, 9), PAL.snow, M(0, 2.02, 0));
  put(G.cone(0.06, 0.34, 8), lin(0xf08a2a), M(0, 2.02, 0.42, H, 0, 0));
  for (const sx of [-1, 1]) put(G.sph(0.045, 6, 5), PAL.dark, M(sx * 0.12, 2.12, 0.28));
  for (let i = 0; i < 3; i++) put(G.sph(0.05, 6, 5), PAL.dark, M(0, 1.55 - i * 0.22, 0.43 - i * 0.02));
  put(G.cyl(0.3, 0.3, 0.06, 10), PAL.dark, M(0, 2.3, 0));
  put(G.cyl(0.2, 0.22, 0.36, 10), PAL.dark, M(0, 2.5, 0));
  put(G.tor(0.3, 0.09, 5, 12), DEC_RED, M(0, 1.78, 0, H, 0, 0));
  for (const sx of [-1, 1]) put(G.cyl(0.025, 0.03, 0.9, 5), PAL.woodD, M(sx * 0.62, 1.5, 0, 0, 0, sx * -1.1));
  GROUND.pools.push({ x, z, r: 3.6, s: 0.26, c: [0.5, 0.6, 0.9] });
}

/* A reindeer made of glowing wire: the yard favourite. */
function decReindeer(props, x, y, z, rot, sc) {
  const m = M(x, y, z, 0, rot, 0, sc);
  const put = (geo, color, mm, fx) => props.add(geo, color, m.clone().multiply(mm), fx);
  const E = [1.5, 0];
  put(G.cyl(0.26, 0.3, 1.15, 8), DEC_GOLD, M(0, 1.12, 0, 0, 0, H), E);
  put(G.cyl(0.14, 0.17, 0.62, 6), DEC_GOLD, M(0.5, 1.4, 0, 0, 0, -0.85), E);
  put(G.rbox(0.36, 0.3, 0.24, 0.06), DEC_GOLD, M(0.76, 1.62, 0), E);
  put(G.cone(0.09, 0.24, 6), DEC_GOLD, M(0.97, 1.58, 0, 0, 0, -H / 1.2), E);
  put(G.sph(0.06, 6, 5), DEC_RED, M(1.05, 1.58, 0), [1.4, 0]);
  for (const sz of [-1, 1]) put(G.cone(0.07, 0.24, 5), DEC_GOLD, M(0.68, 1.78, sz * 0.13, sz * 0.45, 0, 0.2), E);
  for (const sz of [-1, 1]) {
    put(G.cyl(0.03, 0.04, 0.44, 4), DEC_GOLD, M(0.7, 1.88, sz * 0.1, sz * 0.3, 0, -0.22), E);
    put(G.cyl(0.025, 0.035, 0.3, 4), DEC_GOLD, M(0.8, 2.08, sz * 0.16, sz * 0.5, 0, -0.4), E);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(G.cyl(0.05, 0.06, 0.95, 5), DEC_GOLD, M(sx * 0.36, 0.47, sz * 0.2), E);
  put(G.sph(0.1, 6, 5), DEC_GOLD, M(-0.6, 1.18, 0), E);
  for (let i = 0; i < 5; i++) {
    const p = new T.Vector3(-0.5 + i * 0.25, 1.42, 0).applyMatrix4(m);
    BULBS.push({ x: p.x, y: p.y, z: p.z, c: DEC_COLS[i % 4], s: 1.0, mode: 4, seq: i });
  }
  GLOWS.push({ x, y: y + 1.2 * sc, z, size: 3.2 * sc, c: [1.0, 0.78, 0.4] });
  GROUND.pools.push({ x, z, r: 4.2, s: 0.34, c: [0.9, 0.46, 0.06] });
}

/* A stack of presents with a bow and a string of tiny lights. */
function decGifts(props, x, y, z, rot, n, lights) {
  for (let i = 0; i < n; i++) {
    const pc = PRESENT_COLORS[(Math.abs(Math.round(x * 3 + z + i)) | 0) % PRESENT_COLORS.length];
    const s = 0.85 + (i % 3) * 0.22;
    addPresent(props, pc[0], pc[1], M(x + (i % 2) * 0.35, y + i * 0.5, z - (i % 2) * 0.3, 0, rot + i * 0.5, 0, s));
  }
  if (lights) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      BULBS.push({ x: x + Math.cos(a) * 0.9, y: y + 0.9, z: z + Math.sin(a) * 0.9, c: DEC_COLS[i % 4], s: 0.95, mode: 1, seq: i });
    }
    GLOWS.push({ x, y: y + 0.9, z, size: 2.4, c: [1.0, 0.8, 0.45] });
    GROUND.pools.push({ x, z, r: 3.2, s: 0.28 });
  }
}

/* Wreaths, fences, snowmen, reindeer, gifts and lanterns in every front garden. */
function decYards(props) {
  let seq = 0;
  const list = HOUSES.filter((hs) => !hs.outside);
  list.forEach((hs, i) => {
    const v = hs.variant, fz = KIT_FENCE[v], fw = KIT_FENCE_W[v];
    const L = (p) => houseLocalToWorld(hs, p);
    /* the fence along the front of the garden */
    const a = L([-fw, 0, fz]), b = L([fw, 0, fz]);
    const fy = heightAt(a[0], a[2]);
    decFence(props, a[0], a[2], b[0], b[2], fy, seq);
    seq += 10;
    /* a wreath on the door */
    const dr = KIT_DOORS[v];
    const w = L([dr[0], 1.38, dr[1] + 0.2]);
    decWreath(props, w[0], w[1], w[2], hs.rot);
    /* a lantern on the fence post by the path, and one beside the door step */
    const lp = L([-fw + 0.4, 0, fz]);
    decLantern(props, lp[0], heightAt(lp[0], lp[2]), lp[2], hs.rot, 1);
    const dl = L([dr[0] + 1.45, 0, dr[1] + 0.5]);
    decLantern(props, dl[0], heightAt(dl[0], dl[2]), dl[2], hs.rot, 0.9);
    /* snowmen, reindeer and gifts, spread along the garden */
    if (i % 2 === 0) {
      const p = L([-fw * 0.55, 0, fz - 1.7]);
      decSnowman(props, p[0], heightAt(p[0], p[2]), p[2], hs.rot + 0.4, 0.92);
    }
    if (i % 3 === 1) {
      const p = L([fw * 0.45, 0, fz - 1.9]);
      decReindeer(props, p[0], heightAt(p[0], p[2]), p[2], hs.rot + H, 0.95);
    }
    if (i % 2 === 1 || i % 5 === 0) {
      const p = L([fw * 0.1, 0, fz - 1.2]);
      decGifts(props, p[0], heightAt(p[0], p[2]), p[2], hs.rot, i % 3 === 1 ? 2 : 3, i % 4 === 1);
    }
  });
}

/* ---- streets --------------------------------------------------------------- */

/* Low posts at the kerb that carry strings of lights along the road. */
function decStreets(props) {
  let seq = 0;
  for (const s of STREETS) {
    for (let i = 0; i < s.pts.length - 1; i++) {
      const ax = s.pts[i][0], az = s.pts[i][1], bx = s.pts[i + 1][0], bz = s.pts[i + 1][1];
      const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      const step = 12, gap = 12;
      const first = Math.ceil(step * 0.5);
      for (const side of [-1, 1]) {
        let prev = null;
        for (let d = first; d < len; d += step) {
          const x = ax + dx * d - dz * side * (s.w + 1.0), z = az + dz * d + dx * side * (s.w + 1.0);
          /* the open middle of the square stays clear */
          if (s.pts[0][1] === 0 && s.pts[1][1] === 0 && Math.abs(x) < 46) { prev = null; continue; }
          const y = heightAt(x, z);
          for (let k = 0; k < 4; k++) props.add(G.cyl(0.07, 0.085, 0.3, 5), k % 2 ? DEC_RED : DEC_WHITE, M(x, y + 0.15 + k * 0.3, z));
          props.add(G.cone(0.12, 0.2, 6), DEC_GOLD, M(x, y + 1.32, z), [1.2, 0]);
          BULBS.push({ x, y: y + 1.45, z, c: DEC_COLS2[seq % DEC_COLS2.length], s: 1.45, mode: 4, seq });
          if (prev) {
            const pts = [];
            for (let k = 0; k <= 4; k++) {
              const t = k / 4;
              pts.push([lerp(prev[0], x, t), lerp(prev[1], y, t) + 1.1, lerp(prev[2], z, t)]);
            }
            seq = decString(pts, { step: gap / 4, sag: 0.35, cols: DEC_COLS2, mode: 2, seq, s: 1.25 });
          }
          prev = [x, y, z];
          seq++;
          DEC.posts++;
        }
      }
    }
  }
}

/* ---- the lights over Main Street ------------------------------------------- */

/* Catenaries of light between tall poles on both sides of the road. */
function decGarlands(props) {
  const poleZ = 8.4, topY = 17, lowY = 15.1;
  let seq = 0;
  for (let x = -180; x <= 180; x += 22) {
    if (Math.abs(x) < 48) continue;          // the middle of the square is left open
    for (const sz of [-1, 1]) {
      const z = sz * poleZ, y0 = heightAt(x, z);
      for (let k = 0; k < 12; k++) {
        const h = (topY - y0) / 12;
        props.add(G.cyl(0.11, 0.14, h, 6), k % 2 ? DEC_RED : DEC_WHITE, M(x, y0 + h * (k + 0.5), z), [0.34, 0]);
      }
      props.add(G.sph(0.28, 8, 6), DEC_GOLD, M(x, topY + 0.12, z), [1.8, 0]);
      BULBS.push({ x, y: topY - 0.3, z, c: DEC_COLS2[seq % DEC_COLS2.length], s: 1.6, mode: 5, seq });
      GROUND.pools.push({ x, z, r: 4.2, s: 0.3, c: [0.9, 0.42, 0.05] });
      seq++;
    }
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12, z = -poleZ + t * 2 * poleZ;
      const y = lowY + (topY - lowY) * Math.pow(Math.abs(2 * t - 1), 2);
      pts.push([x, y, z]);
    }
    decString(pts, { step: 1.1, sag: 0.16, cols: DEC_COLS2, mode: 5, seq, s: 1.4 });
    seq += 13;
    props.add(G.tube(pts.map((p) => [p[0], p[1] - 0.09, p[2]]), 0.035, 26, 4), PAL.dark);
  }
}

/* ---- the big tree in the square --------------------------------------------- */

/* The tree itself is built in the town; here it gets its lights, its ornaments,
   its star, its presents and a ring of little posts round the foot. */
function decBigTree(props) {
  const X = BIGTREE.x, Z = BIGTREE.z, Y = TOWN_Y - 0.2;
  const tiers = pineTiers(BIGTREE_DEF);
  const top = Y + tiers.top;
  /* six garlands of lights, spiralling up the tree */
  for (let g = 0; g < 6; g++) {
    for (let k = 0; k < 120; k++) {
      const u = k / 119;
      const ly = 2.2 + u * (tiers.top - 3.2);
      const ang = u * 7.5 * TAU + (g / 6) * TAU;
      const rad = pineRadius(tiers, ly, ang) + 0.2;
      BULBS.push({
        x: X + Math.cos(ang) * rad, y: Y + ly, z: Z + Math.sin(ang) * rad,
        c: DEC_COLS2[k % DEC_COLS2.length], s: 1.1, g: 0.39, mode: g % 2 ? 4 : 5, seq: k + g * 6
      });
    }
  }
  /* baubles */
  const ORN = [[1.0, 0.035, 0.03], [1.0, 0.4, 0.04], [0.04, 0.16, 1.0], [1.0, 0.9, 0.75], [1.0, 0.08, 0.42], [0.04, 1.0, 0.12]];
  for (let i = 0; i < 170; i++) {
    const t = i / 169;
    const ly = 2.6 + t * (tiers.top - 4.4);
    const ang = t * 13 * TAU + 0.4;
    const rad = pineRadius(tiers, ly, ang) * 0.92;
    ORNAMENTS.push({
      x: X + Math.cos(ang) * rad, y: Y + ly, z: Z + Math.sin(ang) * rad,
      c: ORN[i % ORN.length], s: 0.9 + (i % 5) * 0.13, g: 0.4, mode: i % 3 === 0 ? 3 : 0, seq: i
    });
  }
  /* the star on top, with rays */
  const sy = top + 1.7;
  for (const [ry, tilt] of [[0.35, -0.12], [0.35 + H, -0.12], [0.35, -0.12 - H]]) DEC_STARS.push({ x: X, y: sy, z: Z, s: 2.9, ry, tilt, big: true });
  GLOWS.push({ x: X, y: sy, z: Z, size: 7, c: [0.225, 0.155, 0.055] });
  GLOWS.push({ x: X, y: sy, z: Z, size: 16, c: [0.05, 0.035, 0.015] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    const dx = Math.cos(a), dy = Math.sin(a);
    for (const rot of [0, H]) {
      const c = Math.cos(rot), s = Math.sin(rot);
      const v = [dx * c - dy * s, dx * s + dy * c];
      props.add(flatGeo([[0, 0, 0], [v[0] * 6.4, v[1] * 6.4, 0], [v[0] * 6.4 + 0.4 * -v[1], v[1] * 6.4 + 0.4 * v[0], 0]]), DEC_GOLD, M(X, sy, Z), [0.65, 0]);
    }
  }
  /* presents round the foot */
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU + 0.3, d = 3.6 + (i % 4) * 0.85;
    const pc = PRESENT_COLORS[i % PRESENT_COLORS.length];
    addPresent(props, pc[0], pc[1], M(X + Math.cos(a) * d, TOWN_Y, Z + Math.sin(a) * d, 0, a * 1.7, 0, 1.0 + (i % 3) * 0.35));
  }
  /* a low ring of posts with lights round the tree */
  const RN = 18, rr = 8.2;
  let prev = null;
  for (let i = 0; i < RN; i++) {
    const a = (i / RN) * TAU, x = X + Math.cos(a) * rr, z = Z + Math.sin(a) * rr;
    props.add(G.cyl(0.09, 0.12, 1.5, 6), PAL.iron, M(x, TOWN_Y + 0.75, z));
    props.add(G.cone(0.15, 0.24, 6), DEC_RED, M(x, TOWN_Y + 1.6, z), [0.65, 0]);
    BULBS.push({ x, y: TOWN_Y + 1.8, z, c: DEC_COLS[i % 4], s: 1.5, mode: 4, seq: i });
    if (prev) {
      const pts = [];
      for (let k = 0; k <= 4; k++) {
        const t = k / 4, b = (i - 1 + t) / RN * TAU;
        pts.push([X + Math.cos(b) * rr, TOWN_Y + 1.35, Z + Math.sin(b) * rr]);
      }
      decString(pts, { step: 0.7, sag: 0.26, cols: DEC_COLS2, mode: 5, seq: i * 5, s: 1.3 });
    }
    prev = [x, z];
    DEC.posts++;
  }
  GROUND.pools.push({ x: X, z: Z, r: 9, s: 0.15, c: [1.0, 0.6, 0.1] });
}

/* ---- everything at once ----------------------------------------------------- */

/* ---- the cabins along the route ------------------------------------------------- */

/* Every cabin gets a wreath, a lantern by the door, a short fence, a snowman or a stack of gifts, lights along
   the verges of its roof and a lane of light that runs from its gate toward the route. */
function decCabins(props) {
  let seq = 0;
  CABINS.forEach((hs, i) => {
    const L = (p) => houseLocalToWorld(hs, p);
    const fz = KIT_FENCE[6], fw = KIT_FENCE_W[6], dr = KIT_DOORS[6];
    const a = L([-fw, 0, fz]), b = L([fw, 0, fz]);
    decFence(props, a[0], a[2], b[0], b[2], hs.y, seq);
    seq += 10;
    const w = L([dr[0], 1.38, dr[1] + 0.2]);
    decWreath(props, w[0], w[1], w[2], hs.rot);
    const dl = L([dr[0] + 1.45, 0, dr[1] + 0.6]);
    decLantern(props, dl[0], heightAt(dl[0], dl[2]), dl[2], hs.rot, 0.9);
    const gp = L([i % 2 ? fw * 0.62 : -fw * 0.62, 0, fz - 1.5]);
    if (i % 2) decGifts(props, gp[0], heightAt(gp[0], gp[2]), gp[2], hs.rot, 3, true);
    else decSnowman(props, gp[0], heightAt(gp[0], gp[2]), gp[2], hs.rot + 0.4, 0.9);
    for (const sx of [-1, 1]) {
      seq = decString([[sx * 3.8, 2.5, 3.15], [sx * 3.8, 5.5, 0], [sx * 3.8, 2.5, -3.15]].map((p) => L(p)), { step: 0.95, sag: 0, cols: DEC_COLS2, mode: 2, seq, s: 1.25 });
    }
    const g = L([0, 0, fz + 0.5]);
    const ux = hs.tx - g[0], uz = hs.tz - g[2], ul = Math.hypot(ux, uz) || 1;
    const len = clamp(ul - 20, 10, 32), n = Math.max(2, Math.round(len / 7));
    let prev = null;
    for (let k = 0; k <= n; k++) {
      const x = g[0] + ux / ul * len * (k / n), z = g[2] + uz / ul * len * (k / n), y = heightAt(x, z);
      for (let q = 0; q < 4; q++) props.add(G.cyl(0.07, 0.085, 0.3, 5), q % 2 ? DEC_RED : DEC_WHITE, M(x, y + 0.15 + q * 0.3, z));
      props.add(G.cone(0.12, 0.2, 6), DEC_GOLD, M(x, y + 1.32, z), [1.2, 0]);
      BULBS.push({ x, y: y + 1.45, z, c: DEC_COLS2[seq % DEC_COLS2.length], s: 1.45, mode: 4, seq });
      if (prev) {
        const pts = [];
        for (let q = 0; q <= 4; q++) { const t = q / 4; pts.push([lerp(prev[0], x, t), lerp(prev[1], y, t) + 1.1, lerp(prev[2], z, t)]); }
        seq = decString(pts, { step: 1.75, sag: 0.35, cols: DEC_COLS2, mode: 2, seq, s: 1.25 });
      }
      prev = [x, y, z];
      seq++;
      DEC.posts++;
    }
  });
}

function buildDecor(scene) {
  const props = TOWN_PROPS;
  const groups = [];
  const add = (name, fn) => { const a = BULBS.length; fn(); groups.push([name, BULBS.length - a]); };
  add('pines', () => decPines(props));
  add('roofs', () => decRoofs(props));
  add('yards', () => decYards(props));
  add('cabins', () => decCabins(props));
  add('streets', () => decStreets(props));
  add('garlands', () => decGarlands(props));
  add('bigtree', () => decBigTree(props));
  /* the stars on the trees, all of them in one piece of geometry */
  props.add(bakeCopies(decStarGeo(), DEC_STARS.filter((d) => !d.big)), DEC_GOLD, M(0, 0, 0), [3.4, 0]);
  /* the big tree's star is large, so it is lit a little less: it should sparkle, not flare */
  props.add(bakeCopies(decStarGeo(), DEC_STARS.filter((d) => d.big)), DEC_GOLD, M(0, 0, 0), [1.05, 0]);
  DEC.stars = DEC_STARS.length;
  buildTownProps(scene);
  window.__DECOR = {
    bulbs: BULBS.length, ornaments: ORNAMENTS.length, glows: GLOWS.length, pools: GROUND.pools.length,
    trees: DEC.trees, posts: DEC.posts, fences: DEC.fences, stars: DEC.stars, groups
  };
}

/* --------------------------------------------------------------------------
   8. The sleigh, its pilot and two reindeer
   Rig-local frame: +Z forward, +Y up, +X to the left.  Everything here is
   procedural: merged primitives with vertex colours, a few emissive bits and
   a couple of instanced meshes for the parts that have to move on their own
   (legs, reins, bells).
   -------------------------------------------------------------------------- */
const RIG = {
  root: null, head: null, sack: null, deer: [], phase: 0, breath: [0.3, 0.9],
  lanternPos: new T.Vector3(), center: new T.Vector3(),
  noses: [], redNose: new T.Vector3(), waveT: 0,
  bellMesh: null, strands: null, deerMs: 0, deerVerts: 0, deerTris: 0, hatPivot: null, shoulder: null, elbow: null,
  sparkT: 0, sparkN: 0
};
const DEER_X = 1.15, DEER_Y = 1.05;
const DEER_ROWS = [5.6, 8.35, 11.1, 14.15];   /* the four pairs, nearest the sleigh first; the lead pair runs a little ahead */
const DEER_STAGGER = 0.37;                    /* inside a pair the left one runs a little ahead of the right */
const DEER_Z = [];
for (let r = 0; r < DEER_ROWS.length; r++) DEER_Z.push(DEER_ROWS[r] + DEER_STAGGER / 2, DEER_ROWS[r] - DEER_STAGGER / 2);
const DEER_N = DEER_Z.length;
const DEER_LEAD = DEER_N - 2;                 /* the left reindeer of the lead pair: the one with the red nose */
const RIDER_POS = new T.Vector3(0, 1.10, -0.18);
const RIDER_SC = 0.96;

/* ---- shared scratch -------------------------------------------------------------- */
const _v1 = new T.Vector3(), _v2 = new T.Vector3(), _v3 = new T.Vector3();
const _q1 = new T.Quaternion(), _q2 = new T.Quaternion();
const _e1 = new T.Euler(), _m1 = new T.Matrix4(), _m2 = new T.Matrix4();
const _ONE = new T.Vector3(1, 1, 1), _AXY = new T.Vector3(0, 1, 0);

/* ---- Santa's arms: one pose is shared by the static arm and the waving one ---- */
const ARM = {
  shX: 0.46, shY: 0.86, shZ: 0.02, up: 0.40, fore: 0.36,
  rx: -0.72, rz: -0.10, erx: -0.62, wave: 1.8
};
/* Where the mittens rest, in rider space (side = +1 left, -1 right). */
function armHandLocal(side) {
  _e1.set(ARM.rx, 0, ARM.rz * side, 'YXZ'); _q1.setFromEuler(_e1);
  const elbow = new T.Vector3(0, -ARM.up, 0).applyQuaternion(_q1);
  _e1.set(ARM.erx, 0, 0, 'YXZ'); _q2.setFromEuler(_e1);
  const fore = new T.Vector3(0, -ARM.fore, 0).applyQuaternion(_q2).applyQuaternion(_q1);
  return elbow.add(fore).add(new T.Vector3(ARM.shX * side, ARM.shY, ARM.shZ));
}
function armElbowLocal(side) {
  _e1.set(ARM.rx, 0, ARM.rz * side, 'YXZ'); _q1.setFromEuler(_e1);
  return new T.Vector3(0, -ARM.up, 0).applyQuaternion(_q1).add(new T.Vector3(ARM.shX * side, ARM.shY, ARM.shZ));
}
const HAND_L = armHandLocal(1), HAND_R = armHandLocal(-1);
/* The same points in rig space: that is where the reins are hooked and where the
   dash has to be, so the mittens always rest on the reins. */
function handRig(p) { return new T.Vector3(RIDER_POS.x + RIDER_SC * p.x, RIDER_POS.y + RIDER_SC * p.y, RIDER_POS.z + RIDER_SC * p.z); }
const HAND_RIG = [handRig(HAND_R), handRig(HAND_L)];   /* [right(-x), left(+x)] */

/* ---- a geometry that already carries its own vertex colours (presents) --------- */
function addKeep(b, geo, m) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const col = geo.attributes.aColor, fxa = geo.attributes.aFx;
  const nm = m ? new T.Matrix3().getNormalMatrix(m) : null;
  const v = new T.Vector3(), nn = new T.Vector3();
  const base = b.count;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i); nn.fromBufferAttribute(nor, i);
    const lx = v.x, ly = v.y, lz = v.z;
    if (m) { v.applyMatrix4(m); nn.applyMatrix3(nm).normalize(); }
    b.p.push(v.x, v.y, v.z); b.n.push(nn.x, nn.y, nn.z);
    if (col) b.c.push(col.getX(i), col.getY(i), col.getZ(i)); else b.c.push(1, 1, 1);
    if (fxa) b.f.push(fxa.getX(i), fxa.getY(i)); else b.f.push(0, 0);
  }
  if (geo.index) { const ix = geo.index; for (let i = 0; i < ix.count; i++) b.i.push(base + ix.getX(i)); }
  else for (let i = 0; i < pos.count; i++) b.i.push(base + i);
  b.count += pos.count;
  geo.dispose();
  return b;
}

/* ============================================================================
   The sleigh
   ============================================================================ */
function buildSleighGeo() {
  const b = new GeoBuilder();
  const RED = lin(0xb5282c), RED_D = lin(0x7c1a1f), RED_L = lin(0xd8493f);
  const GOLD = lin(0xe9b94c), GOLD_D = lin(0xa2761f), GOLD_L = lin(0xffe291);
  const WOOD = lin(0x8a5a34), WOOD_D = lin(0x5d3a20), GREEN = lin(0x2c5a3e);
  const IRON = PAL.iron, LEATHER = lin(0x5c2f22), LEATHER_D = lin(0x3d1d15);

  /* --- runners: a polished gold rail that curls up at the front --- */
  const runPath = smoothPath([
    [0, 0.17, -2.0], [0, 0.09, -1.3], [0, 0.07, -0.15], [0, 0.085, 0.72],
    [0, 0.19, 1.16], [0, 0.5, 1.44], [0, 0.9, 1.4], [0, 1.11, 1.16], [0, 1.03, 0.95]
  ], 54);
  const runProf = ngon(8, 0.07, 0.048);
  for (const sx of [-1, 1]) {
    b.add(sweep(runPath, runProf, { ref: [1, 0, 0] }), (x, y) => mix3(GOLD_D, GOLD, sat(0.42 + y * 1.5)), M(sx * 0.74, 0, 0));
    b.add(G.sph(0.105, 12, 9), GOLD_L, M(sx * 0.74, 1.01, 0.95));
    b.add(G.tor(0.075, 0.02, 6, 12), GOLD_D, M(sx * 0.74, 0.9, 1.42, 1.2, 0, 0));
    /* little struts from the runner up to the body */
    for (const z of [-1.35, -0.5, 0.35]) b.add(G.cyl(0.045, 0.05, 0.42, 8), GOLD_D, M(sx * 0.74, 0.4, z));
  }
  /* cross braces, and the bar between the runners' curls that the pole hangs from */
  for (const z of [-1.55, -0.6, 0.45]) b.add(G.cyl(0.05, 0.05, 1.5, 8), GOLD_D, M(0, 0.3, z, 0, 0, Math.PI / 2));
  b.add(G.cyl(0.04, 0.04, 1.48, 8), GOLD, M(0, 1.01, 0.97, 0, 0, Math.PI / 2));

  /* --- the tub --- */
  b.add(G.rbox(1.46, 0.16, 2.8, 0.06), (x, y) => mix3(WOOD_D, WOOD, sat(0.5 + y * 2)), M(0, 0.58, -0.45));
  b.add(G.rbox(1.5, 0.06, 2.84, 0.03), GOLD_D, M(0, 0.665, -0.45));
  /* side panels: one outline, turned the same way on both sides */
  const top = [[1.4, 0.92], [1.3, 1.34], [0.95, 1.43], [0.45, 1.3], [0.0, 1.2], [-0.55, 1.22], [-1.05, 1.44], [-1.5, 1.68], [-1.82, 1.8], [-1.96, 1.6]];
  const outline = [[-1.7, 0.58], [1.24, 0.58]].concat(top, [[-1.94, 1.24], [-1.82, 0.86]]);
  const panel = extrude(outline, 0.09);
  panel.translate(0, 0, -0.045);
  const starPts = [];
  for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i / 10) * TAU, r = i % 2 ? 0.12 : 0.27; starPts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  for (const sx of [-1, 1]) {
    b.add(panel, (x, y) => mix3(RED_D, RED, sat(0.42 + (y - 0.58) / 1.1)), M(sx * 0.785, 0, 0, 0, -Math.PI / 2, 0));
    b.add(G.tube(top.map((p) => [sx * 0.785, p[1], p[0]]), 0.05, 52, 6), GOLD);
    b.add(G.box(0.035, 0.08, 2.6), GOLD_D, M(sx * 0.815, 0.72, -0.45));
    b.add(extrude(starPts, 0.04), GOLD_L, M(sx * 0.8, 0.98, 0.15, 0, sx * Math.PI / 2, 0));
    b.add(extrude(starPts, 0.04), GOLD_L, M(sx * 0.8, 1.28, -1.32, 0, sx * Math.PI / 2, 0, 0.62));
    /* a little gold scroll on the panel */
    b.add(G.tor(0.16, 0.028, 6, 16), GOLD, M(sx * 0.8, 0.86, -0.55, 0, sx * Math.PI / 2, 0, 1, 1.5, 0.5));
  }
  /* --- seat and back --- */
  b.add(G.rbox(1.2, 0.16, 0.66, 0.06), GREEN, M(0, 0.99, -0.24));
  b.add(G.rbox(1.24, 0.06, 0.7, 0.03), GOLD_D, M(0, 1.08, -0.24));
  b.add(G.rbox(1.22, 0.72, 0.12, 0.05), RED, M(0, 1.32, -0.66, -0.22, 0, 0));
  b.add(G.tube([[-0.58, 1.66, -0.75], [0, 1.72, -0.79], [0.58, 1.66, -0.75]], 0.06, 16, 6), GOLD);
  b.add(G.rbox(1.1, 0.12, 0.16, 0.05), lin(0xf3efe4), M(0, 1.72, -0.78));

  /* --- the dash, with the rein hooks where the mittens rest --- */
  b.add(G.rbox(1.44, 0.68, 0.12, 0.05), RED, M(0, 1.25, 0.317, 0.35, 0, 0));
  b.add(G.tube([[-0.72, 1.56, 0.43], [0, 1.6, 0.46], [0.72, 1.56, 0.43]], 0.045, 18, 6), GOLD);
  for (let i = 0; i < 2; i++) {
    const h = HAND_RIG[i];
    b.add(G.cyl(0.05, 0.06, 0.1, 8), GOLD_D, M(h.x, h.y - 0.09, h.z));
    b.add(G.tor(0.045, 0.012, 6, 12), GOLD_L, M(h.x, h.y + 0.03, h.z, 0.3, 0, 0));
  }

  /* --- lantern on its hooked pole --- */
  b.add(G.tube([[0.56, 1.1, 0.86], [0.56, 1.66, 0.98], [0.56, 1.96, 1.16], [0.56, 2.02, 1.4], [0.56, 1.9, 1.52]], 0.032, 24, 6), GOLD);
  b.add(G.sph(0.05, 8, 6), GOLD_L, M(0.56, 1.9, 1.52));
  b.add(G.cyl(0.11, 0.13, 0.05, 8), IRON, M(0.56, 1.58, 1.5));
  b.add(G.rbox(0.19, 0.26, 0.19, 0.04), PAL.warm, M(0.56, 1.74, 1.5), [3.6, 0]);
  b.add(G.cone(0.17, 0.14, 8), IRON, M(0.56, 1.93, 1.5));
  b.add(G.sph(0.035, 8, 6), GOLD_L, M(0.56, 2.02, 1.5));
  b.add(G.tor(0.05, 0.014, 5, 10), IRON, M(0.56, 2.0, 1.4, 0.4, 0, 0));
  for (const s2 of [-1, 1]) b.add(G.box(0.015, 0.28, 0.015), IRON, M(0.56 + s2 * 0.095, 1.74, 1.5));

  /* --- a candy cane hooked over the rail --- */
  b.add(G.tube([[0.66, 0.8, -0.05], [0.78, 1.12, -0.18], [0.8, 1.42, -0.3], [0.72, 1.62, -0.42], [0.58, 1.66, -0.5]], 0.042, 20, 6), lin(0xf6f2e8));
  for (let i = 0; i < 5; i++) b.add(G.tor(0.05, 0.017, 5, 10), lin(0xd9343a), M(0.69 + i * 0.02, 0.92 + i * 0.16, -0.08 - i * 0.05, 0.3, 0, -0.4));
  return b.build();
}

/* ============================================================================
   The sack of presents
   ============================================================================ */
function buildSackGeo() {
  const b = new GeoBuilder();
  const SACK = lin(0xa9683a), SACK_D = lin(0x5e3a1e), SACK_L = lin(0xc98a4e), ROPE = lin(0xe3cb96);
  const cloth = (x, y, z) => {
    const k = sat(0.45 + y / 1.0 + 0.16 * Math.sin(x * 8 + z * 6) + 0.1 * Math.sin(y * 11 + x * 4));
    return mix3(SACK_D, mix3(SACK, SACK_L, sat(k)), sat(k * 1.15));
  };
  b.add(G.sph(0.62, 18, 13), cloth, M(0, 0.62, 0, 0, 0, 0, 1, 1.1, 0.84));
  /* folds: creases of cloth running up the bag */
  for (let i = 0; i < 6; i++) {
    const a = 0.4 + i * 1.02;
    const c = Math.cos(a), s2 = Math.sin(a);
    b.add(G.tube([[c * 0.26, 0.16, s2 * 0.22], [c * 0.52, 0.56, s2 * 0.44], [c * 0.5, 0.98, s2 * 0.4], [c * 0.3, 1.26, s2 * 0.24]], 0.045, 12, 6), SACK_D);
  }
  /* a strap that holds the bag closed and a rope round the neck */
  b.add(G.tor(0.63, 0.045, 6, 22), lin(0x4a2c16), M(0, 0.66, 0, 0.35, 0, 0, 1, 1, 0.86));
  b.add(G.tor(0.19, 0.06, 8, 16), ROPE, M(0, 1.3, 0, Math.PI / 2, 0, 0));
  b.add(G.cone(0.31, 0.28, 12, true), cloth, M(0, 1.45, 0, Math.PI, 0, 0));
  b.add(G.tor(0.13, 0.03, 6, 12), ROPE, M(0, 1.2, 0, Math.PI / 2, 0, 0, 1, 0.8, 1));
  b.add(G.tor(0.07, 0.022, 5, 10), ROPE, M(0.13, 1.37, 0.07, 0.6, 0.4, 0.3));
  b.add(G.tor(0.07, 0.022, 5, 10), ROPE, M(-0.11, 1.4, -0.05, 0.6, -0.5, -0.3));
  /* presents, poking out of the mouth */
  const pcs = [[0.14, 1.44, 0.05, 0.5, 0.3, 0.42, 0], [-0.16, 1.48, -0.08, -0.3, 1.1, -0.5, 2], [0.02, 1.54, -0.15, 0.9, 2.0, 0.2, 4], [-0.04, 1.5, 0.14, 0.2, 0.4, 1.2, 1],
    [0.3, 1.36, 0.12, 0.7, 0.9, 0.9, 3], [-0.3, 1.38, 0.1, 0.6, -0.8, -0.9, 0], [0.1, 1.62, 0.2, -0.5, 0.2, 0.3, 2], [-0.12, 1.64, 0.16, -0.4, 1.6, -0.2, 4], [0.22, 1.6, -0.02, 0.2, 2.6, 0.8, 1], [-0.24, 1.58, -0.06, 0.3, -1.9, -0.7, 3]];
  for (const p of pcs) {
    const c = PRESENT_COLORS[p[6] % PRESENT_COLORS.length];
    addKeep(b, makePresentGeo(c[0], c[1]), M(p[0], p[1], p[2], p[3], p[4], p[5], 0.52));
  }
  /* a candy cane sticking out */
  b.add(G.tube([[0.22, 1.3, -0.1], [0.36, 1.7, -0.2], [0.44, 1.9, -0.22], [0.58, 1.96, -0.22], [0.66, 1.84, -0.22]], 0.044, 18, 6), lin(0xf6f2e8));
  for (let i = 0; i < 4; i++) b.add(G.tor(0.05, 0.018, 5, 10), lin(0xd9343a), M(0.27 + i * 0.05, 1.44 + i * 0.13, -0.13 - i * 0.025, 0.3, 0, -0.4));
  return b.build();
}

/* ============================================================================
   Santa
   ============================================================================ */
const RIDER = {
  coat: lin(0xc9282c), coatD: lin(0x941b21), coatL: lin(0xe0493d), fur: lin(0xf7f3ea),
  skin: lin(0xf3c6a5), cheek: lin(0xef8a83), nose: lin(0xe9786f), mitten: lin(0xfdfaf1),
  boot: lin(0x23262e), gold: lin(0xe9b94c), dark: lin(0x2a2024), mouth: lin(0x8a2a2a)
};
function buildRiderGeo() {
  const b = new GeoBuilder(), C = RIDER;
  /* the round body of the man */
  b.add(G.sph(0.5, 20, 14), (x, y, z) => mix3(C.coatD, C.coatL, sat(0.42 + y * 0.8)), M(0, 0.52, 0.02, 0, 0, 0, 1.06, 1.04, 0.94));
  b.add(G.sph(0.4, 18, 12), (x, y, z) => mix3(C.coat, C.coatL, sat(0.5 + z * 0.6)), M(0, 0.4, 0.24, 0, 0, 0, 1.06, 1.0, 0.86));
  b.add(G.cyl(0.54, 0.63, 0.34, 20), (x, y) => mix3(C.coatD, C.coat, sat(0.4 + y * 1.4)), M(0, 0.16, 0.0));
  /* fur hem */
  b.add(G.tor(0.63, 0.1, 8, 24), C.fur, M(0, 0.02, 0.0, Math.PI / 2, 0, 0, 1, 0.95, 0.92));
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    b.add(G.sph(0.085, 8, 6), C.fur, M(Math.cos(a) * 0.6, 0.0, Math.sin(a) * 0.55, 0, 0, 0, 1, 0.9, 1));
  }
  /* front placket and buttons */
  b.add(G.rbox(0.22, 0.94, 0.1, 0.05), C.fur, M(0, 0.52, 0.46));
  for (let i = 0; i < 4; i++) b.add(G.sph(0.045, 8, 6), C.gold, M(0.14, 0.72 - i * 0.2, 0.47));
  /* belt and buckle */
  b.add(G.tor(0.55, 0.075, 8, 24), C.boot, M(0, 0.36, 0.0, Math.PI / 2, 0, 0, 1.03, 1, 0.95));
  b.add(G.rbox(0.2, 0.17, 0.06, 0.03), C.gold, M(0, 0.36, 0.53));
  b.add(G.rbox(0.1, 0.08, 0.03, 0.02), C.boot, M(0, 0.36, 0.57));
  /* collar and neck */
  b.add(G.tor(0.25, 0.1, 8, 20), C.fur, M(0, 0.92, 0.02, Math.PI / 2, 0, 0, 1, 0.9, 1));
  b.add(G.sph(0.14, 12, 9), C.skin, M(0, 0.96, 0.04));
  /* the arm that holds the reins */
  const sh = new T.Vector3(ARM.shX, ARM.shY, ARM.shZ);
  const el = armElbowLocal(1), hd = HAND_L;
  b.add(G.tube([[sh.x, sh.y, sh.z], [el.x, el.y, el.z], [hd.x, hd.y, hd.z]], 0.115, 16, 9), (x, y) => mix3(C.coatD, C.coat, sat(0.4 + y * 0.6)));
  b.add(G.sph(0.13, 10, 8), C.coat, M(sh.x, sh.y, sh.z));
  b.add(G.tor(0.12, 0.045, 6, 14), C.fur, M(el.x, el.y, el.z, 0.7, 0, 0));
  b.add(G.tor(0.1, 0.04, 6, 14), C.fur, M(hd.x, hd.y + 0.02, hd.z, 0.7, 0, 0));
  b.add(G.sph(0.115, 12, 9), C.mitten, M(hd.x, hd.y, hd.z, 0, 0, 0, 1, 1.05, 1.15));
  b.add(G.sph(0.05, 8, 6), C.mitten, M(hd.x - 0.07, hd.y + 0.04, hd.z + 0.06));
  /* boots */
  for (const sx of [-1, 1]) {
    b.add(G.cyl(0.13, 0.14, 0.34, 12), C.boot, M(sx * 0.28, 0.14, 0.34));
    b.add(G.rbox(0.26, 0.18, 0.42, 0.07), C.boot, M(sx * 0.28, 0.0, 0.46));
    b.add(G.rbox(0.28, 0.07, 0.44, 0.03), C.dark, M(sx * 0.28, -0.05, 0.46));
    b.add(G.tor(0.15, 0.055, 7, 16), C.fur, M(sx * 0.28, 0.3, 0.34, Math.PI / 2, 0, 0));
    b.add(G.rbox(0.07, 0.07, 0.04, 0.02), C.gold, M(sx * 0.28, 0.22, 0.47));
  }
  return b.build();
}
function buildRiderHeadGeo() {
  const b = new GeoBuilder(), C = RIDER;
  /* face */
  b.add(G.sph(0.28, 18, 14), C.skin, M(0, 0.26, 0.0));
  for (const sx of [-1, 1]) {
    b.add(G.sph(0.07, 8, 6), C.skin, M(sx * 0.26, 0.3, -0.02));
    b.add(G.sph(0.038, 6, 5), C.skin, M(sx * 0.275, 0.3, 0.01));
    /* rosy cheeks */
    b.add(G.sph(0.085, 10, 7), C.cheek, M(sx * 0.175, 0.19, 0.2, 0, 0, 0, 1, 0.85, 0.5));
  }
  /* eyes, small and kind */
  for (const sx of [-1, 1]) {
    b.add(G.sph(0.042, 10, 8), C.fur, M(sx * 0.1, 0.325, 0.235));
    b.add(G.sph(0.024, 8, 6), C.dark, M(sx * 0.1, 0.323, 0.265));
    b.add(G.sph(0.01, 5, 4), [1, 1, 1], M(sx * 0.088, 0.337, 0.278));
  }
  /* round gold glasses */
  for (const sx of [-1, 1]) {
    b.add(G.tor(0.083, 0.013, 6, 18), C.gold, M(sx * 0.1, 0.325, 0.25));
    b.add(G.tube([[sx * 0.18, 0.325, 0.24], [sx * 0.24, 0.33, 0.14], [sx * 0.26, 0.31, 0.02]], 0.011, 10, 5), C.gold);
  }
  b.add(G.tube([[-0.02, 0.335, 0.255], [0, 0.345, 0.26], [0.02, 0.335, 0.255]], 0.012, 8, 5), C.gold);
  /* a white eyebrow over each lens */
  for (const sx of [-1, 1]) b.add(G.sph(0.055, 8, 6), C.fur, M(sx * 0.1, 0.405, 0.225, 0, 0, sx * 0.2, 1.5, 0.45, 0.6));
  /* nose */
  b.add(G.sph(0.058, 12, 9), C.nose, M(0, 0.245, 0.255, 0, 0, 0, 1, 0.9, 1.05));
  /* the beard: a mass with fluff on top */
  b.add(G.sph(0.25, 16, 12), C.fur, M(0, -0.04, 0.15, 0, 0, 0, 1.14, 1.12, 0.96));
  const puffs = [
    [0, -0.12, 0.22, 0.13], [-0.14, -0.08, 0.2, 0.115], [0.14, -0.08, 0.2, 0.115],
    [-0.2, 0.02, 0.13, 0.1], [0.2, 0.02, 0.13, 0.1], [-0.1, -0.18, 0.24, 0.105],
    [0.1, -0.18, 0.24, 0.105], [0, 0.03, 0.24, 0.1], [-0.22, -0.06, 0.05, 0.095],
    [0.22, -0.06, 0.05, 0.095]
  ];
  for (const p of puffs) b.add(G.sph(p[3], 9, 7), (x, y) => mix3(lin(0xe2ddd0), C.fur, sat(0.45 + y * 2)), M(p[0], p[1], p[2], 0, 0, 0, 1, 0.95, 1));
  /* moustache */
  for (const sx of [-1, 1]) {
    b.add(G.sph(0.085, 9, 7), C.fur, M(sx * 0.08, 0.185, 0.255, 0, 0, sx * 0.5, 1.1, 0.7, 0.8));
    b.add(G.sph(0.055, 8, 6), C.fur, M(sx * 0.15, 0.165, 0.235, 0, 0, sx * 0.8, 1.2, 0.7, 0.7));
  }
  /* hat: fur band and crown */
  b.add(G.tor(0.29, 0.09, 9, 24), C.fur, M(0, 0.47, -0.01, Math.PI / 2, 0, 0, 1, 0.95, 1));
  b.add(G.sph(0.29, 18, 12), (x, y) => mix3(C.coat, C.coatL, sat(0.4 + y * 0.9)), M(0, 0.61, -0.04, 0, 0, 0, 1, 0.88, 1));
  b.add(G.tor(0.2, 0.055, 7, 18), C.coatD, M(0, 0.72, -0.04, Math.PI / 2, 0, 0, 1, 0.9, 1));
  return b.build();
}
/* The floppy tail of the hat, with the pom-pom at its end: it swings on its own. */
function buildHatTailGeo() {
  const b = new GeoBuilder(), C = RIDER;
  b.add(G.cone(0.14, 0.46, 10, true), (x, y) => mix3(C.coatD, C.coat, sat(0.5 + y)), M(0, -0.2, -0.08, 1.15, 0, 0, 1, 1, 0.75));
  b.add(G.sph(0.115, 12, 9), C.fur, M(0, -0.42, -0.24));
  b.add(G.sph(0.05, 8, 6), C.fur, M(0.06, -0.36, -0.19));
  return b.build();
}
/* The waving arm: upper sleeve and forearm + mitten, each on its own pivot. */
function buildArmGeo(isUpper) {
  const b = new GeoBuilder(), C = RIDER;
  if (isUpper) {
    b.add(G.sph(0.13, 12, 9), C.coat, M(0, 0.02, 0));
    b.add(G.tube([[0, 0.0, 0], [0, -0.2, 0.01], [0, -0.4, 0.0]], 0.115, 12, 9), (x, y) => mix3(C.coatD, C.coat, sat(0.45 + y * 0.9)));
    b.add(G.tor(0.115, 0.05, 7, 16), C.fur, M(0, -0.38, 0, 0.9, 0, 0));
  } else {
    b.add(G.tube([[0, 0.02, 0], [0, -0.18, 0.01], [0, -0.36, 0.0]], 0.105, 12, 9), (x, y) => mix3(C.coatD, C.coat, sat(0.45 + y * 0.9)));
    b.add(G.tor(0.1, 0.042, 7, 16), C.fur, M(0, -0.31, 0, 0.9, 0, 0));
    b.add(G.sph(0.135, 12, 9), C.mitten, M(0, -0.37, 0.01, 0, 0, 0, 1, 1.1, 1.2));
    b.add(G.sph(0.06, 8, 6), C.mitten, M(0.085, -0.33, 0.06));
  }
  return b.build();
}

/* ============================================================================
   The reindeer
   Each animal is one continuous mesh grown from a signed-distance field: the
   barrel, neck, head, snout, ears, tail and legs are smooth-blended ellipsoids
   and round cones, meshed with surface nets and skinned to a small skeleton.
   Nothing is a separate capsule, so there is no seam anywhere.  Eyes, nose,
   antlers and the harness are rigid pieces that ride on the bones.
   ============================================================================ */
const DEER_SCALE = 1.2;                   /* about 20% bigger than before, next to the sleigh */
const DEER_LAG = 1.25;                    /* the pairs gallop out of step by this much */
const DEER_PAIR_LAG = 0.35;              /* and the two of a pair are nearly, but not quite, together */
const DEER_C = {
  fur: lin(0x96603a), furD: lin(0x5c3820), furL: lin(0xb88656), belly: lin(0xe6cda4), cream: lin(0xf4e8d0),
  white: lin(0xefe8da), hoof: lin(0x2b2224), antler: lin(0xdcbd88), antlerD: lin(0xb08a58),
  ear: lin(0xe6ad9c), nose: lin(0x2a1d1e), noseRed: lin(0xff2a22), eye: lin(0x1b1311),
  velvet: lin(0xc8202c), velvetD: lin(0x7c1220), gold: lin(0xf3c552), goldD: lin(0xa87a24), goldL: lin(0xffe59a),
  leather: lin(0x9a2a20), leatherD: lin(0x5e1a16), wood: lin(0x8f5d36), woodD: lin(0x5d3a20)
};

/* ---- bones: [name, parent, joint position in the deer's own space] ----------------- */
const DEER_BONES = [
  ['root', null, [0, 0, -0.3]],
  ['chest', 'root', [0, 0, 0.28]],
  ['neck', 'chest', [0, 0.338, 0.698]],
  ['head', 'neck', [0, 0.55, 0.8]],
  ['earL', 'head', [0.19, 0.72, 0.8]],
  ['earR', 'head', [-0.19, 0.72, 0.8]],
  ['tail', 'root', [0, 0.26, -0.52]],
  ['fuL', 'chest', [0.19, -0.1, 0.36]],
  ['flL', 'fuL', [0.19, -0.52, 0.375]],
  ['fuR', 'chest', [-0.19, -0.1, 0.36]],
  ['flR', 'fuR', [-0.19, -0.52, 0.375]],
  ['huL', 'root', [0.195, -0.08, -0.36]],
  ['hlL', 'huL', [0.195, -0.51, -0.45]],
  ['huR', 'root', [-0.195, -0.08, -0.36]],
  ['hlR', 'huR', [-0.195, -0.51, -0.45]]
];
const DEER_BI = {};
DEER_BONES.forEach((b, i) => { DEER_BI[b[0]] = i; });
const DEER_JOINT = (name) => DEER_BONES[DEER_BI[name]][2];

/* ---- signed-distance primitives -------------------------------------------------- */
function sdEllipsoid(x, y, z, r) {
  const ax = x / r[0], ay = y / r[1], az = z / r[2];
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
  const bx = ax / r[0], by = ay / r[1], bz = az / r[2];
  const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  return k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1;
}
function sdRoundCone(x, y, z, a, b, r1, r2) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz, rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const yy = pax * bax + pay * bay + paz * baz, zz = yy - l2;
  const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
  const x2 = qx * qx + qy * qy + qz * qz, y2 = yy * yy * l2, z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
}
/* A primitive: an ellipsoid (centre c, radii r, optional XYZ rotation) or a round cone (a, b, r1, r2).
   k is how softly it melts into what is already there, bone the joint it follows, col its colour. */
function deerEll(c, r, k, bone, col, rot) {
  const pr = { t: 0, c: c, r: r, k: k, bone: DEER_BI[bone], col: col, R: null, bb: null, split: false };
  if (rot) {
    const e = new T.Matrix4().makeRotationFromEuler(new T.Euler(rot[0], rot[1], rot[2], 'XYZ')).elements;
    pr.R = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]];
    const ex = (i) => Math.sqrt((e[i] * r[0]) ** 2 + (e[i + 4] * r[1]) ** 2 + (e[i + 8] * r[2]) ** 2);
    pr.bb = [c[0] - ex(0), c[1] - ex(1), c[2] - ex(2), c[0] + ex(0), c[1] + ex(1), c[2] + ex(2)];
  } else pr.bb = [c[0] - r[0], c[1] - r[1], c[2] - r[2], c[0] + r[0], c[1] + r[1], c[2] + r[2]];
  return pr;
}
function deerCone(a, b, r1, r2, k, bone, col) {
  const m = Math.max(r1, r2);
  return {
    t: 1, a: a, b: b, r1: r1, r2: r2, k: k, bone: DEER_BI[bone], col: col, split: false,
    bb: [Math.min(a[0], b[0]) - m, Math.min(a[1], b[1]) - m, Math.min(a[2], b[2]) - m,
    Math.max(a[0], b[0]) + m, Math.max(a[1], b[1]) + m, Math.max(a[2], b[2]) + m]
  };
}
function primDist(pr, x, y, z) {
  if (pr.t === 0) {
    let dx = x - pr.c[0], dy = y - pr.c[1], dz = z - pr.c[2];
    if (pr.R) {
      const R = pr.R, lx = R[0] * dx + R[1] * dy + R[2] * dz, ly = R[3] * dx + R[4] * dy + R[5] * dz, lz = R[6] * dx + R[7] * dy + R[8] * dz;
      dx = lx; dy = ly; dz = lz;
    }
    return sdEllipsoid(dx, dy, dz, pr.r);
  }
  return sdRoundCone(x, y, z, pr.a, pr.b, pr.r1, pr.r2);
}
function smin(a, b, k) {
  if (k <= 0) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - h * h * k * 0.25;
}
function sdfField(prims, x, y, z) {
  let d = 1e9;
  for (let i = 0; i < prims.length; i++) d = smin(d, primDist(prims[i], x, y, z), prims[i].k);
  return d;
}
/* The field on a regular grid.  Each primitive is only stamped into the cells it can reach. */
function sdfGrid(prims, min, max, h) {
  const nx = Math.ceil((max[0] - min[0]) / h) + 1, ny = Math.ceil((max[1] - min[1]) / h) + 1, nz = Math.ceil((max[2] - min[2]) / h) + 1;
  const F = new Float32Array(nx * ny * nz).fill(1);
  for (const pr of prims) {
    const g = pr.k + 3 * h, bb = pr.bb;
    const x0 = Math.max(0, Math.floor((bb[0] - g - min[0]) / h)), x1 = Math.min(nx - 1, Math.ceil((bb[3] + g - min[0]) / h));
    const y0 = Math.max(0, Math.floor((bb[1] - g - min[1]) / h)), y1 = Math.min(ny - 1, Math.ceil((bb[4] + g - min[1]) / h));
    const z0 = Math.max(0, Math.floor((bb[2] - g - min[2]) / h)), z1 = Math.min(nz - 1, Math.ceil((bb[5] + g - min[2]) / h));
    for (let z = z0; z <= z1; z++) {
      const pz = min[2] + z * h;
      for (let y = y0; y <= y1; y++) {
        const py = min[1] + y * h;
        let i = x0 + nx * (y + ny * z);
        for (let x = x0; x <= x1; x++, i++) F[i] = smin(F[i], primDist(pr, min[0] + x * h, py, pz), pr.k);
      }
    }
  }
  return { F: F, nx: nx, ny: ny, nz: nz, min: min, h: h };
}
function gridSample(G, x, y, z) {
  const F = G.F, nx = G.nx, ny = G.ny, sxy = nx * ny;
  const fx = clamp((x - G.min[0]) / G.h, 0, nx - 1.001), fy = clamp((y - G.min[1]) / G.h, 0, ny - 1.001), fz = clamp((z - G.min[2]) / G.h, 0, G.nz - 1.001);
  const ix = fx | 0, iy = fy | 0, iz = fz | 0, tx = fx - ix, ty = fy - iy, tz = fz - iz;
  const i = ix + nx * iy + sxy * iz;
  const a = F[i] * (1 - tx) + F[i + 1] * tx, b = F[i + nx] * (1 - tx) + F[i + nx + 1] * tx;
  const c = F[i + sxy] * (1 - tx) + F[i + sxy + 1] * tx, d = F[i + sxy + nx] * (1 - tx) + F[i + sxy + nx + 1] * tx;
  return (a * (1 - ty) + b * ty) * (1 - tz) + (c * (1 - ty) + d * ty) * tz;
}

/* ---- surface nets: one vertex per cell the surface passes through, quads across every sign change ---- */
const NET_CX = [0, 1, 0, 1, 0, 1, 0, 1], NET_CY = [0, 0, 1, 1, 0, 0, 1, 1], NET_CZ = [0, 0, 0, 0, 1, 1, 1, 1];
const NET_E0 = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3], NET_E1 = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7];
function surfaceNets(G) {
  const F = G.F, nx = G.nx, ny = G.ny, nz = G.nz, h = G.h, min = G.min;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1, sxy = nx * ny;
  const cell = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [], val = new Float32Array(8);
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) {
    let i = nx * (y + ny * z);
    for (let x = 0; x < cx; x++, i++) {
      val[0] = F[i]; val[1] = F[i + 1]; val[2] = F[i + nx]; val[3] = F[i + nx + 1];
      val[4] = F[i + sxy]; val[5] = F[i + sxy + 1]; val[6] = F[i + sxy + nx]; val[7] = F[i + sxy + nx + 1];
      let mask = 0;
      for (let c = 0; c < 8; c++) if (val[c] < 0) mask |= 1 << c;
      if (mask === 0 || mask === 255) continue;
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let e = 0; e < 12; e++) {
        const a = NET_E0[e], b = NET_E1[e], va = val[a], vb = val[b];
        if ((va < 0) === (vb < 0)) continue;
        const t = va / (va - vb);
        sx += NET_CX[a] + (NET_CX[b] - NET_CX[a]) * t; sy += NET_CY[a] + (NET_CY[b] - NET_CY[a]) * t; sz += NET_CZ[a] + (NET_CZ[b] - NET_CZ[a]) * t;
        n++;
      }
      cell[x + cx * (y + cy * z)] = pos.length / 3;
      pos.push(min[0] + (x + sx / n) * h, min[1] + (y + sy / n) * h, min[2] + (z + sz / n) * h);
    }
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
  };
  const cyz = cx * cy;
  for (let z = 1; z < cz; z++) for (let y = 1; y < cy; y++) {
    let i = 1 + nx * (y + ny * z);
    for (let x = 1; x < cx; x++, i++) {
      const v0 = F[i] < 0, c0 = x + cx * (y + cy * z);
      if (v0 !== (F[i + 1] < 0)) quad(cell[c0 - cx - cyz], cell[c0 - cyz], cell[c0], cell[c0 - cx], !v0);
      if (v0 !== (F[i + nx] < 0)) quad(cell[c0 - 1 - cyz], cell[c0 - 1], cell[c0], cell[c0 - cyz], !v0);
      if (v0 !== (F[i + sxy] < 0)) quad(cell[c0 - 1 - cx], cell[c0 - cx], cell[c0], cell[c0 - 1], !v0);
    }
  }
  return { pos: new Float32Array(pos), idx: idx };
}
/* Pull the vertices onto the surface and take their normals from the field's gradient. */
function settle(G, pos, nor) {
  const n = pos.length / 3, h = G.h, e = h * 0.5;
  for (let v = 0; v < n; v++) {
    let x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2], gx = 0, gy = 1, gz = 0;
    for (let it = 0; it < 3; it++) {
      gx = (gridSample(G, x + e, y, z) - gridSample(G, x - e, y, z)) / (2 * e);
      gy = (gridSample(G, x, y + e, z) - gridSample(G, x, y - e, z)) / (2 * e);
      gz = (gridSample(G, x, y, z + e) - gridSample(G, x, y, z - e)) / (2 * e);
      const g2 = gx * gx + gy * gy + gz * gz;
      if (g2 < 1e-6) break;
      if (it < 2) { const d = gridSample(G, x, y, z) / g2; x -= gx * d; y -= gy * d; z -= gz * d; }
    }
    const gl = Math.hypot(gx, gy, gz) || 1;
    pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
    nor[v * 3] = gx / gl; nor[v * 3 + 1] = gy / gl; nor[v * 3 + 2] = gz / gl;
  }
}

/* ---- the animal, as a list of primitives ------------------------------------------ */
const _fc = [0, 0, 0];
/* Fur colour from the direction the surface faces: dark along the back, warm on the flanks, cream underneath. */
function deerFur(ny) {
  const C = DEER_C;
  const a = smoothstep(0.2, 0.9, ny) * 0.9, b = smoothstep(0.15, -0.5, ny) * 0.55, u = smoothstep(-0.3, -0.8, ny);
  let r = lerp(C.fur[0], C.furD[0], a), g = lerp(C.fur[1], C.furD[1], a), bl = lerp(C.fur[2], C.furD[2], a);
  r = lerp(r, C.furL[0], b); g = lerp(g, C.furL[1], b); bl = lerp(bl, C.furL[2], b);
  _fc[0] = lerp(r, C.belly[0], u); _fc[1] = lerp(g, C.belly[1], u); _fc[2] = lerp(bl, C.belly[2], u);
  return _fc;
}
function deerPrims() {
  const C = DEER_C, P = [], FUR = { fur: 1 };
  const ell = (c, r, k, bone, col, rot) => { const pr = deerEll(c, r, k, bone, col, rot); P.push(pr); return pr; };
  const cone = (a, b, r1, r2, k, bone, col) => { P.push(deerCone(a, b, r1, r2, k, bone, col)); };
  const earCol = (x, y, z, nx, ny, nz) => mix3(deerFur(ny), C.ear, smoothstep(0.3, 0.75, nz));
  const muzzle = (x, y, z) => mix3(C.furL, C.belly, smoothstep(1.0, 1.17, z));
  const stocking = { fn: (x, y, z, nx, ny, nz) => mix3(deerFur(ny), C.furD, 0.45) };
  /* the barrel: one long ellipsoid that follows the hips at the back and the chest in front */
  ell([0, 0, 0], [0.31, 0.32, 0.54], 0.1, 'root', FUR).split = true;
  ell([0, 0.005, -0.33], [0.295, 0.31, 0.33], 0.1, 'root', FUR);
  ell([0, -0.005, 0.33], [0.315, 0.33, 0.34], 0.1, 'chest', FUR);
  ell([0, -0.08, 0.02], [0.26, 0.27, 0.44], 0.08, 'root', FUR).split = true;
  /* neck and head */
  cone([0, 0.1, 0.48], [0, 0.56, 0.8], 0.22, 0.155, 0.09, 'neck', FUR);
  ell([0, 0.66, 0.86], [0.225, 0.21, 0.225], 0.07, 'head', FUR);
  ell([0, 0.585, 1.05], [0.13, 0.108, 0.16], 0.07, 'head', { fn: muzzle });
  ell([0, 0.74, 0.97], [0.15, 0.09, 0.11], 0.06, 'head', FUR);
  ell([0, 0.845, 0.9], [0.085, 0.055, 0.085], 0.03, 'head', FUR);
  for (const s of [-1, 1]) {
    const L = s > 0 ? 'L' : 'R';
    ell([s * 0.115, 0.585, 0.92], [0.115, 0.1, 0.125], 0.06, 'head', FUR);                     /* cheek */
    ell([s * 0.095, 0.825, 0.84], [0.055, 0.055, 0.055], 0.035, 'head', FUR);                  /* the burr an antler grows from */
    ell([s * 0.28, 0.785, 0.8], [0.055, 0.115, 0.04], 0.025, 'ear' + L, { fn: earCol }, [0, 0, -s * 0.95]);
    /* legs: slim, tapering, with a small rounded hoof */
    cone([s * 0.19, -0.1, 0.36], [s * 0.19, -0.52, 0.375], 0.125, 0.078, 0.07, 'fu' + L, FUR);
    cone([s * 0.19, -0.52, 0.375], [s * 0.19, -0.8, 0.375], 0.074, 0.052, 0.03, 'fl' + L, stocking);
    ell([s * 0.19, -0.845, 0.385], [0.06, 0.058, 0.072], 0.012, 'fl' + L, C.hoof);
    cone([s * 0.195, -0.08, -0.36], [s * 0.195, -0.51, -0.45], 0.14, 0.08, 0.08, 'hu' + L, FUR);
    cone([s * 0.195, -0.51, -0.45], [s * 0.195, -0.8, -0.405], 0.074, 0.052, 0.03, 'hl' + L, stocking);
    ell([s * 0.195, -0.845, -0.395], [0.06, 0.058, 0.072], 0.012, 'hl' + L, C.hoof);
    /* the fluffy chest */
    ell([s * 0.12, 0.0, 0.585], [0.115, 0.125, 0.11], 0.05, 'chest', C.cream);
    ell([s * 0.09, -0.2, 0.47], [0.1, 0.1, 0.1], 0.05, 'chest', C.cream);
  }
  ell([0, -0.04, 0.6], [0.16, 0.17, 0.13], 0.06, 'chest', C.cream);
  ell([0, -0.17, 0.54], [0.13, 0.115, 0.12], 0.05, 'chest', C.cream);
  /* the tail: a short tuft that stands up and back, made of small soft clumps so its outline is fluffy */
  cone([0, 0.26, -0.5], [0, 0.4, -0.655], 0.06, 0.04, 0.03, 'tail', C.white);
  for (const q of [[0, 0.435, -0.67, 0.036], [0.036, 0.395, -0.68, 0.032], [-0.036, 0.395, -0.68, 0.032], [0, 0.36, -0.705, 0.034],
    [0.032, 0.325, -0.675, 0.03], [-0.032, 0.325, -0.675, 0.03]]) ell([q[0], q[1], q[2]], [q[3], q[3], q[3]], 0.014, 'tail', C.white);
  return P;
}

/* ---- the body mesh: vertices, normals, colours and joint weights -------------------- */
function buildDeerBody(cell = 0.017) {
  const prims = deerPrims();
  const G = sdfGrid(prims, [-0.47, -0.96, -0.8], [0.47, 0.96, 1.3], cell);
  const net = surfaceNets(G);
  const n = net.pos.length / 3;
  const pos = net.pos, nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  settle(G, pos, nor);
  const bw = new Float32Array(DEER_BONES.length), chest = DEER_BI.chest;
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2], nx = nor[v * 3], ny = nor[v * 3 + 1], nz = nor[v * 3 + 2];
    bw.fill(0);
    let cr = 0, cg = 0, cb = 0, cw = 0;
    for (let i = 0; i < prims.length; i++) {
      const pr = prims[i], d = primDist(pr, x, y, z), w = Math.exp(-(d < -0.05 ? -0.05 : d) / 0.035);
      if (pr.split) { const f = smoothstep(0.12, -0.22, z); bw[pr.bone] += w * f; bw[chest] += w * (1 - f); }
      else bw[pr.bone] += w;
      const c = pr.col.fur ? deerFur(ny) : (pr.col.fn ? pr.col.fn(x, y, z, nx, ny, nz) : pr.col);
      cr += c[0] * w; cg += c[1] * w; cb += c[2] * w; cw += w;
    }
    col[v * 3] = cr / cw; col[v * 3 + 1] = cg / cw; col[v * 3 + 2] = cb / cw;
    /* the four joints that pull hardest */
    let tot = 0;
    for (let k = 0; k < 4; k++) {
      let best = 0, bi = 0;
      for (let b = 0; b < bw.length; b++) if (bw[b] > best) { best = bw[b]; bi = b; }
      si[v * 4 + k] = bi; sw[v * 4 + k] = best; tot += best; bw[bi] = 0;
    }
    for (let k = 0; k < 4; k++) sw[v * 4 + k] /= tot;
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(nor, 3));
  g.setAttribute('aColor', new T.BufferAttribute(col, 3));
  g.setAttribute('aFx', new T.BufferAttribute(new Float32Array(n * 2), 2));
  g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
  g.setIndex(n > 65535 ? new T.Uint32BufferAttribute(net.idx, 1) : new T.Uint16BufferAttribute(net.idx, 1));
  g.computeBoundingSphere();
  return { geo: g, prims: prims, verts: n, tris: net.idx.length / 3 };
}

/* ---- rigid pieces ------------------------------------------------------------------- */
/* Antlers: thick, rounded and softly branched, grown from the same kind of field and mirrored. */
function buildDeerAntlerGeo(cell = 0.011) {
  const C = DEER_C, P = [];
  const chain = (pts) => {
    for (let i = 0; i < pts.length - 1; i++) P.push(deerCone(pts[i].slice(0, 3), pts[i + 1].slice(0, 3), pts[i][3], pts[i + 1][3], 0.035, 'head', null));
  };
  chain([[0.095, 0.83, 0.84, 0.048], [0.16, 1.0, 0.78, 0.044], [0.215, 1.16, 0.79, 0.04], [0.21, 1.3, 0.88, 0.036], [0.15, 1.39, 0.98, 0.032]]);
  chain([[0.14, 0.96, 0.8, 0.036], [0.19, 1.02, 0.93, 0.03], [0.185, 1.06, 1.04, 0.026]]);
  chain([[0.21, 1.13, 0.79, 0.034], [0.31, 1.2, 0.82, 0.029], [0.375, 1.29, 0.9, 0.025]]);
  chain([[0.21, 1.29, 0.88, 0.032], [0.285, 1.37, 0.9, 0.027], [0.315, 1.46, 0.97, 0.024]]);
  const G = sdfGrid(P, [0.02, 0.76, 0.68], [0.44, 1.52, 1.1], cell);
  const net = surfaceNets(G), n = net.pos.length / 3;
  const sp = net.pos, sn = new Float32Array(n * 3);
  settle(G, sp, sn);
  const pos = new Float32Array(n * 6), nor = new Float32Array(n * 6), col = new Float32Array(n * 6), idx = [];
  for (let v = 0; v < n; v++) {
    const x = sp[v * 3], y = sp[v * 3 + 1], z = sp[v * 3 + 2];
    const c = mix3(C.antlerD, C.antler, smoothstep(0.84, 1.22, y));
    for (let m = 0; m < 2; m++) {
      const s = m === 0 ? 1 : -1, o = (m === 0 ? v : n + v) * 3;
      pos[o] = s * x; pos[o + 1] = y; pos[o + 2] = z;
      nor[o] = s * sn[v * 3]; nor[o + 1] = sn[v * 3 + 1]; nor[o + 2] = sn[v * 3 + 2];
      col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2];
    }
  }
  for (let i = 0; i < net.idx.length; i += 3) idx.push(net.idx[i], net.idx[i + 1], net.idx[i + 2], n + net.idx[i], n + net.idx[i + 2], n + net.idx[i + 1]);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(nor, 3));
  g.setAttribute('aColor', new T.BufferAttribute(col, 3));
  g.setAttribute('aFx', new T.BufferAttribute(new Float32Array(n * 4), 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
/* Big glossy eyes: a dark ball with two white highlights. */
function buildDeerEyesGeo() {
  const b = new GeoBuilder(), C = DEER_C, up = new T.Vector3(0, 1, 0);
  for (const sx of [-1, 1]) {
    const E = new T.Vector3(sx * 0.112, 0.7, 1.03);
    const out = new T.Vector3(sx * 0.5, 0.12, 0.86).normalize();
    const t1 = new T.Vector3().crossVectors(up, out).normalize(), t2 = new T.Vector3().crossVectors(out, t1);
    b.add(G.sph(0.062, 20, 14), C.eye, M(E.x, E.y, E.z));
    const h1 = E.clone().addScaledVector(out, 0.05).addScaledVector(t2, 0.022).addScaledVector(t1, 0.014);
    const h2 = E.clone().addScaledVector(out, 0.055).addScaledVector(t2, -0.02).addScaledVector(t1, -0.016);
    b.add(G.sph(0.021, 10, 8), [1, 1, 1], M(h1.x, h1.y, h1.z), [1.1, 0]);
    b.add(G.sph(0.0095, 8, 6), [1, 1, 1], M(h2.x, h2.y, h2.z), [1.1, 0]);
  }
  return b.build();
}
/* Move a point onto the surface of the field. */
function snapToField(prims, p) {
  const e = 0.004;
  for (let it = 0; it < 6; it++) {
    const d = sdfField(prims, p.x, p.y, p.z);
    const gx = (sdfField(prims, p.x + e, p.y, p.z) - sdfField(prims, p.x - e, p.y, p.z)) / (2 * e);
    const gy = (sdfField(prims, p.x, p.y + e, p.z) - sdfField(prims, p.x, p.y - e, p.z)) / (2 * e);
    const gz = (sdfField(prims, p.x, p.y, p.z + e) - sdfField(prims, p.x, p.y, p.z - e)) / (2 * e);
    const g2 = gx * gx + gy * gy + gz * gz || 1;
    p.x -= gx * d / g2; p.y -= gy * d / g2; p.z -= gz * d / g2;
  }
  return p;
}
/* The nose (red and glowing on the leader) and a small smile under it. */
function buildDeerNoseGeo(prims, red) {
  const b = new GeoBuilder(), C = DEER_C;
  if (red) {
    b.add(G.sph(0.06, 18, 14), C.noseRed, M(0, 0.607, 1.2), [0.5, 0]);
    b.add(G.sph(0.014, 8, 6), [1, 0.75, 0.7], M(0.022, 0.636, 1.246), [1.0, 0]);
  } else {
    b.add(G.sph(0.054, 16, 12), C.nose, M(0, 0.607, 1.2, 0, 0, 0, 1.12, 0.9, 1));
    b.add(G.sph(0.012, 8, 6), [1, 1, 1], M(0.02, 0.632, 1.244), [0.6, 0]);
  }
  const m = [[-0.052, 0.558, 1.15], [-0.028, 0.539, 1.19], [0, 0.532, 1.2], [0.028, 0.539, 1.19], [0.052, 0.558, 1.15]]
    .map((q) => snapToField(prims, new T.Vector3(q[0], q[1], q[2])));
  b.add(G.tube(m.map((q) => [q.x, q.y, q.z]), 0.0065, 14, 5), C.nose);
  return b.build();
}

/* ---- the collar: a band that is laid on the neck where the field says the surface is ---- */
/* How far the surface lies from a point inside the body, along a direction. */
function surfRho(prims, base, u) {
  let lo = 0, hi = 0.8;
  for (let it = 0; it < 26; it++) {
    const m = (lo + hi) * 0.5;
    if (sdfField(prims, base.x + u.x * m, base.y + u.y * m, base.z + u.z * m) < 0) lo = m; else hi = m;
  }
  return (lo + hi) * 0.5;
}
/* A closed band round an axis that hugs the body: profile entries are [radial offset, axial offset, radial normal, axial normal]. */
function hugRing(prims, C, axis, ref, N, profile, lift, a0) {
  const e1 = ref.clone().addScaledVector(axis, -ref.dot(axis)).normalize();
  const e2 = new T.Vector3().crossVectors(axis, e1).normalize();
  const m = profile.length, pos = [], nor = [], idx = [], u = new T.Vector3(), base = new T.Vector3();
  for (let i = 0; i < N; i++) {
    const th = (i / N) * TAU;
    u.copy(e1).multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th));
    for (let j = 0; j < m; j++) {
      const pf = profile[j], ax = a0 + pf[1];
      base.set(C.x + axis.x * ax, C.y + axis.y * ax, C.z + axis.z * ax);
      const rho = surfRho(prims, base, u) + lift + pf[0];
      pos.push(base.x + u.x * rho, base.y + u.y * rho, base.z + u.z * rho);
      const nx = u.x * pf[2] + axis.x * pf[3], ny = u.y * pf[2] + axis.y * pf[3], nz = u.z * pf[2] + axis.z * pf[3], l = Math.hypot(nx, ny, nz) || 1;
      nor.push(nx / l, ny / l, nz / l);
    }
  }
  for (let i = 0; i < N; i++) {
    const i2 = (i + 1) % N;
    for (let j = 0; j < m; j++) {
      const j2 = (j + 1) % m, a = i * m + j, b = i * m + j2, c = i2 * m + j2, d = i2 * m + j;
      idx.push(a, c, b, a, d, c);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
const COLLAR_AXIS = new T.Vector3(0, 0.46, 0.32).normalize();
function buildDeerCollar(prims, side) {
  const b = new GeoBuilder(), C = DEER_C;
  const Cn = new T.Vector3().fromArray(DEER_JOINT('neck')), axis = COLLAR_AXIS, ref = new T.Vector3(1, 0, 0);
  const N = PHONE ? 28 : 56, W = 0.046, TH = 0.021, lift = TH - 0.012;
  const prof = [];
  const PN = PHONE ? 8 : 14;
  for (let j = 0; j < PN; j++) {
    const a = (j / PN) * TAU, c = Math.cos(a), s = Math.sin(a);
    prof.push([TH * Math.sign(c) * Math.pow(Math.abs(c), 0.55), W * Math.sign(s) * Math.pow(Math.abs(s), 0.55), c / TH, s / W]);
  }
  /* red velvet: bright on the face of the band, darker towards its edges */
  b.add(hugRing(prims, Cn, axis, ref, N, prof, lift, 0),
    (x, y, z, nx, ny, nz) => mix3(C.velvetD, C.velvet, sat(0.3 + 0.7 * (1 - Math.abs(ny * axis.y + nz * axis.z)))), null, [0.1, 0]);
  /* gold piping along both edges */
  const pipe = [];
  const QN = PHONE ? 4 : 6;
  for (let j = 0; j < QN; j++) { const q = (j / QN) * TAU; pipe.push([0.0075 * Math.cos(q), 0.0075 * Math.sin(q), Math.cos(q), Math.sin(q)]); }
  for (const a0 of [W * 0.9, -W * 0.9]) b.add(hugRing(prims, Cn, axis, ref, N, pipe, lift + TH * 0.45, a0), C.gold);
  /* one ring, on the side that faces the pole: the rein and the neck line hook on here */
  const u = new T.Vector3(side, 0, 0), rho = surfRho(prims, Cn, u);
  const ring = Cn.clone().addScaledVector(u, rho + lift + TH + 0.03);
  b.add(G.tor(0.032, 0.0085, 6, 14), C.gold, M(ring.x, ring.y, ring.z, 0, Math.PI / 2, 0));
  /* a row of small bells round the throat */
  const bells = [], e2 = new T.Vector3().crossVectors(axis, ref).normalize();
  for (let k = -5; k <= 5; k++) {
    const th = -Math.PI / 2 + k * 0.25;
    const u = ref.clone().multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th));
    const base = Cn.clone().addScaledVector(axis, -W * 0.8);
    bells.push(base.addScaledVector(u, surfRho(prims, base, u) + lift + TH * 0.5 + 0.022));
  }
  return { geo: b.build(), ring: ring, bells: bells };
}
/* A ring on the flank that faces the pole, where the trace hooks on. */
function buildDeerHipGeo(prims, side) {
  const b = new GeoBuilder(), C = DEER_C;
  const u = new T.Vector3(side, 0, 0), base = new T.Vector3(0, 0.1, -0.28), rho = surfRho(prims, base, u);
  b.add(G.sph(0.052, 10, 8), C.leather, M(side * (rho + 0.002), 0.1, -0.28, 0, 0, 0, 0.26, 1, 1));
  b.add(G.tor(0.03, 0.008, 6, 14), C.gold, M(side * (rho + 0.036), 0.1, -0.28, 0, Math.PI / 2, 0));
  return { geo: b.build(), ring: new T.Vector3(side * (rho + 0.036), 0.1, -0.28) };
}
/* A small golden bell, hanging from a point at its top. */
function buildBellGeo() {
  const b = new GeoBuilder(), C = DEER_C;
  /* a dome that flares to a lip, a clapper, and a loop to hang from */
  /* phones: a bell this small is a few pixels wide, so it is a plain dome */
  if (PHONE) { b.add(G.lathe([[0.0034, -0.029], [0.02, -0.0264], [0.0157, -0.005], [0.0017, 0.0187]], 5), (x, y) => mix3(C.goldD, C.gold, sat(0.55 + y * 18)), null, [0.3, 0]); return b.build(); }
  b.add(G.lathe([[0.0034, -0.029], [0.016, -0.0306], [0.02, -0.0264], [0.0183, -0.017], [0.0157, -0.005], [0.0123, 0.0068], [0.0068, 0.0153], [0.0017, 0.0187]], 12),
    (x, y) => mix3(C.goldD, C.gold, sat(0.55 + y * 18)), null, [0.3, 0]);
  b.add(G.sph(0.005, 6, 5), C.goldD, M(0, -0.0306, 0));
  b.add(G.tor(0.0072, 0.0026, 5, 10), C.gold, M(0, 0.023, 0));
  return b.build();
}

/* ---- the shafts: one long curved pole on each side, from the runner's curl out and alongside its deer ---- */
const COLLAR_RING_Z = 0.698 * DEER_SCALE, HIP_RING_Z = -0.28 * DEER_SCALE;
function pathAt(path, z) { let best = path[0]; for (const p of path) if (Math.abs(p[2] - z) < Math.abs(best[2] - z)) best = p; return best; }
/* The pole: one long tongue down the middle, from the bar between the runners' curls to the lead pair.
   Every reindeer is tied to it by a trace from its flank and a neck line from its collar. */
function buildPole() {
  const b = new GeoBuilder(), C = DEER_C;
  const zEnd = DEER_ROWS[DEER_ROWS.length - 1] + COLLAR_RING_Z + 0.3;
  const pts = [[0, 1.01, 0.97], [0, 1.04, 1.6], [0, 1.08, 2.6], [0, 1.13, 3.8], [0, 1.17, 5.0], [0, 1.2, 6.6]];
  for (let z = 9.2; z < zEnd - 1.2; z += 2.75) pts.push([0, 1.2, z]);
  pts.push([0, 1.22, zEnd]);
  const path = smoothPath(pts, 120);
  b.add(sweep(path, ngon(8, 0.03)), (x, y, z) => mix3(C.woodD, C.wood, sat(0.5 + 0.5 * Math.sin(z * 9 + y * 5))));
  b.add(G.sph(0.055, 12, 9), C.gold, M(0, 1.01, 0.97));
  const tip = path[path.length - 1];
  b.add(G.sph(0.05, 12, 9), C.goldL, M(tip[0], tip[1], tip[2]));
  /* a ring for each pair: one where the traces meet it, one where the neck lines do */
  const rings = [];
  for (const zr of DEER_ROWS) {
    for (const dz of [HIP_RING_Z, COLLAR_RING_Z]) {
      const p = pathAt(path, zr + dz);
      b.add(G.tor(0.042, 0.011, 6, 14), C.gold, M(p[0], p[1], p[2]));
      rings.push(new T.Vector3(p[0], p[1], p[2]));
    }
  }
  return { geo: b.build(), path: path, rings: rings };
}

/* ---- flexible straps (reins, tugs): one tube mesh, rebuilt every frame ---------------- */
const _tT = new T.Vector3(), _tN = new T.Vector3(), _tB = new T.Vector3();
class Strands {
  constructor(mat, defs) {
    const R = this.rad = 6;
    let rings = 0;
    for (const d of defs) { d.start = rings; rings += d.n; }
    const vc = rings * R;
    this.defs = defs;
    this.pos = new Float32Array(vc * 3); this.nor = new Float32Array(vc * 3);
    const col = new Float32Array(vc * 3), fx = new Float32Array(vc * 2), idx = [];
    for (const d of defs) {
      for (let i = 0; i < d.n; i++) for (let j = 0; j < R; j++) {
        const v = (d.start + i) * R + j;
        col[v * 3] = d.col[0]; col[v * 3 + 1] = d.col[1]; col[v * 3 + 2] = d.col[2];
      }
      for (let i = 0; i < d.n - 1; i++) for (let j = 0; j < R; j++) {
        const a = (d.start + i) * R + j, b = (d.start + i) * R + (j + 1) % R, c = (d.start + i + 1) * R + (j + 1) % R, e = (d.start + i + 1) * R + j;
        idx.push(a, b, c, a, c, e);
      }
    }
    const g = new T.BufferGeometry();
    this.aPos = new T.BufferAttribute(this.pos, 3); this.aPos.setUsage(T.DynamicDrawUsage);
    this.aNor = new T.BufferAttribute(this.nor, 3); this.aNor.setUsage(T.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('normal', this.aNor);
    g.setAttribute('aColor', new T.BufferAttribute(col, 3)); g.setAttribute('aFx', new T.BufferAttribute(fx, 2));
    g.setIndex(idx);
    this.mesh = new T.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }
  /* Lay strand i through pts[0 .. defs[i].n - 1]. */
  tube(i, pts) {
    const d = this.defs[i], n = d.n, R = this.rad, pos = this.pos, nor = this.nor;
    let o = d.start * R * 3;
    for (let k = 0; k < n; k++) {
      _tT.copy(pts[Math.min(n - 1, k + 1)]).sub(pts[Math.max(0, k - 1)]);
      if (_tT.lengthSq() < 1e-10) _tT.set(0, 0, 1);
      _tT.normalize();
      if (k === 0) { _tN.set(0, 1, 0); if (Math.abs(_tT.y) > 0.9) _tN.set(1, 0, 0); }
      _tN.addScaledVector(_tT, -_tN.dot(_tT)).normalize();
      _tB.crossVectors(_tT, _tN);
      const rr = d.r * (k === 0 || k === n - 1 ? 0.45 : 1);
      for (let j = 0; j < R; j++) {
        const a = (j / R) * TAU, c = Math.cos(a), s = Math.sin(a);
        const nx = _tN.x * c + _tB.x * s, ny = _tN.y * c + _tB.y * s, nz = _tN.z * c + _tB.z * s;
        pos[o] = pts[k].x + nx * rr; pos[o + 1] = pts[k].y + ny * rr; pos[o + 2] = pts[k].z + nz * rr;
        nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
        o += 3;
      }
    }
  }
  commit() { this.aPos.needsUpdate = true; this.aNor.needsUpdate = true; }
}

/* ============================================================================
   Build
   ============================================================================ */
const REIN_N = 120;
/* One reindeer: the skinned body plus the pieces that ride on its bones.  Every deer shares the same body mesh. */
function makeDeer(deer, parts, pole, mats, side, row, red) {
  const idx = row * 2 + (side > 0 ? 0 : 1), inn = side > 0 ? 0 : 1;   /* inn: the collar and flank ring that face the pole */
  const g = new T.Group();
  g.position.set(side * DEER_X, DEER_Y, DEER_Z[idx]);
  g.scale.setScalar(DEER_SCALE);
  const mesh = new T.SkinnedMesh(deer.geo, mats.deer);
  mesh.frustumCulled = false;
  g.add(mesh);
  const bones = {}, list = [];
  for (const def of DEER_BONES) { const b = new T.Bone(); b.name = def[0]; bones[def[0]] = b; list.push(b); }
  for (const def of DEER_BONES) {
    const J = def[2], par = def[1];
    if (par) { const P = DEER_JOINT(par); bones[def[0]].position.set(J[0] - P[0], J[1] - P[1], J[2] - P[2]); bones[par].add(bones[def[0]]); }
    else { bones[def[0]].position.set(J[0], J[1], J[2]); mesh.add(bones[def[0]]); }
  }
  g.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton(list));
  /* rigid pieces ride on the bones; `at` carries a piece built in deer space onto its bone */
  const at = (bone) => { const o = new T.Group(), J = DEER_JOINT(bone); o.position.set(-J[0], -J[1], -J[2]); bones[bone].add(o); return o; };
  const headAt = at('head'), chestAt = at('chest'), rootAt = at('root');
  const mAntlers = new T.Mesh(parts.antlers, mats.rig), mCollar = new T.Mesh(parts.collar[inn].geo, mats.rig);
  headAt.add(mAntlers);
  headAt.add(new T.Mesh(parts.eyes, mats.eye));
  headAt.add(new T.Mesh(parts.nose[red ? 0 : 1], mats.rig));
  chestAt.add(mCollar);
  rootAt.add(new T.Mesh(parts.hip[inn].geo, mats.rig));
  const nose = new T.Object3D();
  nose.position.set(0, 0.6, 1.27);
  headAt.add(nose);
  const legs = [];
  for (const k of [1, -1]) {
    const L = k > 0 ? 'L' : 'R';
    legs.push({ front: true, side: k, up: bones['fu' + L], lo: bones['fl' + L], hipX: 0, kneeX: 0, hipZ: 0 });
    legs.push({ front: false, side: k, up: bones['hu' + L], lo: bones['hl' + L], hipX: 0, kneeX: 0, hipZ: 0 });
  }
  /* a point given in deer space is kept relative to the joint of the bone it rides on, so that bone's matrix takes it straight to rig space */
  const onChest = (p) => p.clone().sub(new T.Vector3().fromArray(DEER_JOINT('chest')));
  const onRoot = (p) => p.clone().sub(new T.Vector3().fromArray(DEER_JOINT('root')));
  return {
    group: g, mesh: mesh, bones: bones, nose: nose, legs: legs, side: side, row: row, idx: idx, red: red, prims: deer.prims,
    lodAntlers: mAntlers, lodCollar: mCollar, lodInn: inn,
    chestM: new T.Matrix4(), rootM: new T.Matrix4(),
    bells: parts.collar[inn].bells.map(onChest),
    ringIn: onChest(parts.collar[inn].ring), hipRing: onRoot(parts.hip[inn].ring),
    /* the rein runs forward along the inner flank: two points that ride on the bones keep it clear of the body */
    wpFront: onChest(new T.Vector3(side * -0.358, 0.35, 0.25)), wpRear: onRoot(new T.Vector3(side * -0.408, 0.308, -0.5)),
    traceAt: pole.rings[row * 2], neckAt: pole.rings[row * 2 + 1],
    ringInW: new T.Vector3(), hipW: new T.Vector3(),
    trace: [new T.Vector3(), new T.Vector3(), new T.Vector3()], neck: [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  };
}
function buildRig(scene) {
  const mat = paintMaterial({ objNoise: true, noiseScale: 1.6, doubleSided: true });
  const mats = {
    rig: mat,
    deer: paintMaterial({ objNoise: true, noiseScale: 2.4, deer: true }),
    eye: paintMaterial({ objNoise: true, noiseScale: 0.6, gloss: true, doubleSided: true })
  };
  const root = new T.Group();
  RIG.deer.length = 0;

  const body = new T.Mesh(buildSleighGeo(), mat);
  root.add(body);

  const rider = new T.Group();
  rider.position.copy(RIDER_POS); rider.scale.setScalar(RIDER_SC);
  const riderMesh = new T.Mesh(buildRiderGeo(), mat);
  rider.add(riderMesh);
  const head = new T.Mesh(buildRiderHeadGeo(), mat);
  head.position.set(0, 1.0, 0.02);
  rider.add(head); root.add(rider);
  RIG.head = head;

  /* the hat's tail, on its own little pivot so it can flop */
  const hatPivot = new T.Group();
  hatPivot.position.set(0, 0.66, -0.12);
  hatPivot.add(new T.Mesh(buildHatTailGeo(), mat));
  head.add(hatPivot);

  /* the waving arm: shoulder -> elbow -> mitten */
  const shoulder = new T.Group();
  shoulder.position.set(-ARM.shX, ARM.shY, ARM.shZ);
  shoulder.add(new T.Mesh(buildArmGeo(true), mat));
  const elbow = new T.Group();
  elbow.position.set(0, -ARM.up, 0);
  elbow.add(new T.Mesh(buildArmGeo(false), mat));
  shoulder.add(elbow); rider.add(shoulder);

  const sack = new T.Mesh(buildSackGeo(), mat);
  sack.position.set(0, 0.72, -1.4); sack.scale.setScalar(0.66);
  root.add(sack);
  RIG.sack = sack;

  /* --- the reindeer: one body mesh, eight skeletons --- */
  const t0 = performance.now();
  const deer = buildDeerBody();
  const parts = {
    antlers: buildDeerAntlerGeo(), eyes: buildDeerEyesGeo(),
    nose: [buildDeerNoseGeo(deer.prims, true), buildDeerNoseGeo(deer.prims, false)],
    collar: [buildDeerCollar(deer.prims, -1), buildDeerCollar(deer.prims, 1)],
    hip: [buildDeerHipGeo(deer.prims, -1), buildDeerHipGeo(deer.prims, 1)]
  };
  const pole = buildPole();
  /* phones: three lighter versions of the body, the antlers and the collar for the detail ladder (the first is the starting level) */
  RIG.lods = PHONE ? [0.055, 0.068, 0.08].map((c) => {
    const d = buildDeerBody(c);
    return { body: d.geo, antlers: buildDeerAntlerGeo(c * 0.62), collar: [buildDeerCollar(d.prims, -1).geo, buildDeerCollar(d.prims, 1).geo] };
  }) : null;
  RIG.deerMs = performance.now() - t0;
  RIG.deerVerts = deer.verts; RIG.deerTris = deer.tris;
  root.add(new T.Mesh(pole.geo, mat));
  RIG.pole = pole;

  const bellMesh = new T.InstancedMesh(buildBellGeo(), mat, DEER_N * parts.collar[0].bells.length);
  bellMesh.frustumCulled = false; bellMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  root.add(bellMesh);

  const strands = new Strands(mat, [
    { n: REIN_N + 1, r: 0.017, col: DEER_C.leather }, { n: REIN_N + 1, r: 0.017, col: DEER_C.leather }
  ].concat(Array.from({ length: DEER_N * 2 }, () => ({ n: 3, r: 0.014, col: DEER_C.leatherD }))));
  root.add(strands.mesh);

  /* one rein a side: from Santa's hand, along the inner flank of each reindeer, to the lead pair */
  RIG.reinPts = []; RIG.reinBuf = [];
  for (let s = 0; s < 2; s++) {
    RIG.reinPts.push(Array.from({ length: 2 + DEER_ROWS.length * 3 }, () => new T.Vector3()));
    RIG.reinBuf.push(Array.from({ length: REIN_N + 1 }, () => new T.Vector3()));
  }

  for (let r = 0; r < DEER_ROWS.length; r++) {
    for (const side of [1, -1]) {
      const d = makeDeer(deer, parts, pole, mats, side, r, r === DEER_ROWS.length - 1 && side > 0);   /* the left one of the lead pair has the red nose */
      root.add(d.group);
      RIG.deer.push(d);
    }
  }
  RIG.noses = RIG.deer.map(() => new T.Vector3());

  scene.add(root);
  RIG.root = root;
  RIG.bellMesh = bellMesh; RIG.strands = strands;
  RIG.hatPivot = hatPivot; RIG.shoulder = shoulder; RIG.elbow = elbow;
  RIG.sparkT = 0.4;
  return root;
}

/* ============================================================================
   Animation
   ============================================================================ */
const _rootInv = new T.Matrix4(), _sc = new T.Vector3();
const _rp = [];
for (let i = 0; i < 6; i++) _rp.push(new T.Vector3());
/* A smooth curve through points (tangents from the chord lengths): n + 1 samples. */
function curvePts(out, pts, n) {
  const m = pts.length;
  for (let k = 0; k <= n; k++) {
    const u = (k / n) * (m - 1), s = Math.min(m - 2, Math.floor(u)), t = u - s;
    const p0 = pts[Math.max(0, s - 1)], p1 = pts[s], p2 = pts[s + 1], p3 = pts[Math.min(m - 1, s + 2)];
    const d01 = p0.distanceTo(p1) + 1e-4, d12 = p1.distanceTo(p2) + 1e-4, d23 = p2.distanceTo(p3) + 1e-4;
    const t2 = t * t, t3 = t2 * t, h1 = 2 * t3 - 3 * t2 + 1, h2 = t3 - 2 * t2 + t, h3 = -2 * t3 + 3 * t2, h4 = t3 - t2;
    const a = d12 / (d01 + d12), b = d12 / (d12 + d23);
    out[k].set(
      h1 * p1.x + h2 * (p2.x - p0.x) * a + h3 * p2.x + h4 * (p3.x - p1.x) * b,
      h1 * p1.y + h2 * (p2.y - p0.y) * a + h3 * p2.y + h4 * (p3.y - p1.y) * b,
      h1 * p1.z + h2 * (p2.z - p0.z) * a + h3 * p2.z + h4 * (p3.z - p1.z) * b);
  }
  return out;
}

function updateRig(dt, st) {
  const root = RIG.root;
  if (!root) return;
  root.position.set(st.x, st.y + st.bob, st.z);
  root.rotation.set(-st.pitch, st.yaw, st.roll, 'YXZ');
  const boost = st.boostK || 0;
  RIG.phase += dt * (5.2 + st.speed * 0.16 + boost * 3.2);
  const ph0 = RIG.phase;

  /* ---- the deer gallop ---- */
  for (let i = 0; i < RIG.deer.length; i++) {
    const d = RIG.deer[i], B = d.bones;
    const p = ph0 + d.row * DEER_LAG + (d.side > 0 ? 0 : DEER_PAIR_LAG);
    const g = d.group;
    g.position.set(d.side * DEER_X,
      DEER_Y + Math.sin(p * 2 + 0.6) * 0.05 + Math.sin(ph0 * 0.5 + i) * 0.03,
      DEER_Z[d.idx] + Math.sin(p * 2 + 1.3) * 0.05);
    g.rotation.set(Math.sin(p + 0.9) * 0.06 - 0.03, Math.sin(p * 0.5 + 1) * 0.03, Math.sin(p * 0.5) * 0.035);
    /* the spine flexes: stretched out as the legs reach, arched when they gather */
    const flex = Math.sin(p + 0.5);
    B.root.rotation.x = flex * 0.06;
    B.chest.rotation.x = -flex * 0.075;
    B.root.scale.set(1, 1, 1 + flex * 0.035);
    /* the head bobs against the pitch of the body */
    B.neck.rotation.set(Math.sin(p + 2.2) * 0.075 + 0.02, 0, 0);
    B.head.rotation.set(Math.sin(p + 2.9) * 0.06 - 0.03 + Math.sin(p * 4) * 0.012,
      Math.sin(p * 0.5 + 0.5 + i * 2) * 0.06, Math.sin(p * 0.5 + i) * 0.04);
    /* ears: streaming back, with a flick now and then */
    for (let e = 0; e < 2; e++) {
      const s = e === 0 ? 1 : -1;
      const cyc = (game.t * (0.41 + e * 0.07) + i * 0.37 + e * 0.53) % 1;
      const fl = cyc < 0.13 ? Math.sin((cyc / 0.13) * Math.PI) : 0;
      (e === 0 ? B.earL : B.earR).rotation.set(-0.12 + Math.sin(p * 2 + e) * 0.05 - fl * 0.3, 0, -s * (0.1 + fl * 0.5));
    }
    /* tail: lifted, wagging */
    B.tail.rotation.set(-0.22 + Math.sin(p * 2 + 0.8) * 0.1, Math.sin(p * 1.5 + i * 2.1) * 0.5 + Math.sin(p * 3.1) * 0.12, 0);
    /* legs: the front pair and the hind pair half a cycle apart, left and right a little apart again */
    for (const l of d.legs) {
      const ph = p + (l.front ? 0 : Math.PI - 0.4) + l.side * 0.42;
      if (l.front) {
        l.hipX = -0.12 + 0.5 * Math.sin(ph);
        l.kneeX = 0.1 + 0.9 * Math.max(0, Math.cos(ph + 0.65));
      } else {
        l.hipX = 0.2 - 0.5 * Math.sin(ph);
        l.kneeX = -(0.16 + 0.8 * Math.max(0, Math.cos(ph - 2.27)));
      }
      l.hipZ = l.side * 0.035 * Math.sin(ph * 0.5 + 1);
      l.up.rotation.set(l.hipX, 0, l.hipZ);
      l.lo.rotation.set(l.kneeX, 0, 0);
    }
  }

  /* ---- Santa ---- */
  if (RIG.waveT > 0) {
    RIG.waveT -= dt;
    if (RIG.waveT < 0) RIG.waveT = 0;
  }
  const wt = ARM.wave - RIG.waveT;
  let raise = 0;
  if (RIG.waveT > 0) {
    raise = Math.min(1, wt / 0.26);
    if (RIG.waveT < 0.42) raise = Math.min(raise, RIG.waveT / 0.42);
  }
  const sw = Math.sin(wt * 9.0);
  const sh = RIG.shoulder, el = RIG.elbow;
  /* up and out to the side, then a sweep round and a flick of the forearm */
  sh.rotation.set(
    lerp(ARM.rx, -2.74, raise),
    lerp(0, sw * 0.45, raise),
    lerp(ARM.rz * -1, -0.4 + sw * 0.1, raise), 'YXZ');
  el.rotation.set(lerp(ARM.erx, -0.15 + Math.sin(wt * 9.0 + 1.2) * 0.22, raise), 0, 0);
  RIG.head.rotation.y = damp(RIG.head.rotation.y, st.turn * 0.5, 4, dt);
  RIG.head.rotation.x = Math.sin(game.t * 1.3) * 0.04;
  if (RIG.hatPivot) RIG.hatPivot.rotation.x = 0.16 + Math.sin(game.t * 1.9) * 0.12 + st.roll * 0.3;
  RIG.sack.rotation.z = Math.sin(game.t * 2.1) * 0.03 - st.roll * 0.3;
  RIG.sack.rotation.x = Math.sin(game.t * 1.7 + 1) * 0.02;

  root.updateMatrixWorld(true);
  _rootInv.copy(root.matrixWorld).invert();
  for (const d of RIG.deer) {
    d.chestM.copy(d.bones.chest.matrixWorld).premultiply(_rootInv);
    d.rootM.copy(d.bones.root.matrixWorld).premultiply(_rootInv);
  }

  /* ---- the bells, swinging with the gallop ---- */
  let bi = 0;
  for (const d of RIG.deer) {
    const p = ph0 + d.row * DEER_LAG + (d.side > 0 ? 0 : DEER_PAIR_LAG);
    for (let j = 0; j < d.bells.length; j++) {
      _v1.copy(d.bells[j]).applyMatrix4(d.chestM);
      _e1.set(Math.sin(p * 2.1 + j * 1.7) * 0.3, 0, Math.sin(p * 1.6 + j) * 0.25, 'YXZ');
      _q1.setFromEuler(_e1);
      _v2.set(0, -0.024 * DEER_SCALE, 0).applyQuaternion(_q1).add(_v1);
      _m1.compose(_v2, _q1, _sc.setScalar(DEER_SCALE));
      RIG.bellMesh.setMatrixAt(bi++, _m1);
    }
  }
  RIG.bellMesh.instanceMatrix.needsUpdate = true;

  /* ---- reins, traces and neck lines: they always reach ---- */
  const S = RIG.strands;
  for (let i = 0; i < RIG.deer.length; i++) {
    const d = RIG.deer[i];
    d.ringInW.copy(d.ringIn).applyMatrix4(d.chestM);
    d.hipW.copy(d.hipRing).applyMatrix4(d.rootM);
    /* the trace: from the ring on the flank in to the pole */
    d.trace[0].copy(d.hipW); d.trace[2].copy(d.traceAt);
    d.trace[1].copy(d.trace[0]).add(d.trace[2]).multiplyScalar(0.5);
    d.trace[1].y -= 0.03;
    S.tube(2 + i * 2, d.trace);
    /* the neck line: from the ring on the collar in to the pole */
    d.neck[0].copy(d.ringInW); d.neck[2].copy(d.neckAt);
    d.neck[1].copy(d.neck[0]).add(d.neck[2]).multiplyScalar(0.5);
    d.neck[1].y -= 0.04;
    S.tube(3 + i * 2, d.neck);
  }
  for (let s = 0; s < 2; s++) {
    /* the rein: from Santa's hand, along the inner flank of every reindeer on this side, to the lead pair */
    const side = s === 0 ? -1 : 1, pts = RIG.reinPts[s];
    let k = 0;
    pts[k++].copy(HAND_RIG[s]);
    pts[k++].set(side * 0.56, 1.42, 2.6);
    for (let r = 0; r < DEER_ROWS.length; r++) {
      const d = RIG.deer[r * 2 + (side > 0 ? 0 : 1)];
      pts[k++].copy(d.wpRear).applyMatrix4(d.rootM);
      pts[k++].copy(d.wpFront).applyMatrix4(d.chestM);
      pts[k++].copy(d.ringInW);
    }
    S.tube(s, curvePts(RIG.reinBuf[s], pts, REIN_N));
  }
  S.commit();

  /* ---- the world-space points the game needs ---- */
  RIG.deer.forEach((d, i) => {
    d.nose.getWorldPosition(RIG.noses[i]);
  });
  RIG.redNose.copy(RIG.noses[DEER_LEAD]);
  RIG.lanternPos.set(0.56, 1.74, 1.5).applyMatrix4(root.matrixWorld);
  RIG.center.set(0, 1.4, 4.5).applyMatrix4(root.matrixWorld);

  /* ---- a spark or two off the bells ---- */
  RIG.sparkT -= dt;
  if (RIG.sparkT <= 0) {
    RIG.sparkT = 0.35 + (RIG.sparkN = (RIG.sparkN || 0) + 1) % 5 * 0.19;
    if (FX.sparks && RIG.bellMesh) {
      const d = RIG.deer[(RIG.sparkN || 1) % RIG.deer.length];
      const a = d.bells[(RIG.sparkN || 0) % d.bells.length];
      _v1.copy(a).applyMatrix4(d.chestM).applyMatrix4(root.matrixWorld);
      FX.sparks.spawn({
        x: _v1.x, y: _v1.y - 0.06, z: _v1.z,
        vx: (RIG.sparkN % 2 ? 1 : -1) * 0.4, vy: 0.55, vz: -0.2,
        life: 0.5, s0: 0.1, s1: 0.02, drag: 1.2, grav: 1.6, fadePow: 1.1, fadeIn: 0.06,
        r: 3.0, g: 2.3, b: 0.9
      });
    }
  }
}
/* Santa lifts a hand high and waves it: called when a present lands. */
RIG.wave = function () {
  RIG.waveT = ARM.wave;
  return RIG.waveT;
};

/* ---- play-testing aid: how far every strap, shaft, ring and bell stays from either reindeer ---- */
const _hcV = new T.Vector3(), _hcQ = new T.Vector3(), _hcG = new T.Matrix4(), _hcW = new T.Vector3();
const _hcA = new Float32Array(DEER_BONES.length), _hcP = DEER_BONES.map(() => new T.Vector3());
function harnessClearance(exact) {
  const root = RIG.root;
  root.updateMatrixWorld(true);
  const out = { min: 1e9, where: '', parts: {} };
  const note = (label, v) => {
    if (!(label in out.parts) || v < out.parts[label]) out.parts[label] = +v.toFixed(4);
    if (v < out.min) { out.min = +v.toFixed(4); out.where = label; }
  };
  /* the gap from a point in rig space (with radius r) to the nearer reindeer, as posed right now */
  /* each joint's frame, written in the deer's own space: a point there is moved back to where the joint's bind pose had it */
  for (const d of RIG.deer) {
    d.bindInv = d.bindInv || DEER_BONES.map(() => new T.Matrix4());
    for (let b = 0; b < DEER_BONES.length; b++) d.bindInv[b].copy(d.bones[DEER_BONES[b][0]].matrixWorld).invert().multiply(d.group.matrixWorld);
  }
  const gapField = (p, r) => {
    const acc = _hcA;
    acc.fill(1e9);
    _hcV.copy(p).applyMatrix4(root.matrixWorld);
    for (const d of RIG.deer) {
      _hcG.copy(d.group.matrixWorld).invert();
      _hcQ.copy(_hcV).applyMatrix4(_hcG);
      const hips = _hcQ.z < -0.05;
      for (let b = 0; b < DEER_BONES.length; b++) {
        const J = DEER_BONES[b][2], q = _hcP[b].copy(_hcQ).applyMatrix4(d.bindInv[b]);
        q.x += J[0]; q.y += J[1]; q.z += J[2];
      }
      /* every primitive is carried by its own joint, so each joint's share of the surface is the smooth union of its primitives */
      for (let i = 0; i < d.prims.length; i++) {
        const pr = d.prims[i], b = pr.split ? (hips ? 0 : 1) : pr.bone, q = _hcP[b];
        acc[b] = smin(acc[b], primDist(pr, q.x, q.y, q.z), pr.k);
      }
    }
    let best = 1e9;
    for (let b = 0; b < acc.length; b++) if (acc[b] < best) best = acc[b];
    return best * DEER_SCALE - r;
  };
  /* the same against the posed mesh itself: every skinned vertex, so the blends between joints are measured rather than estimated */
  const clouds = exact ? RIG.deer.map((d) => {
    const sk = d.mesh.skeleton, g = d.mesh.geometry, P = g.attributes.position.array, SI = g.attributes.skinIndex.array, SW = g.attributes.skinWeight.array;
    const n = P.length / 3, c = d.cloud && d.cloud.length === n * 3 ? d.cloud : (d.cloud = new Float32Array(n * 3));
    if (!d.bindPos || d.bindPos.length !== n * 3) {
      d.bindPos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        _hcV.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(d.mesh.bindMatrix);
        d.bindPos[i * 3] = _hcV.x; d.bindPos[i * 3 + 1] = _hcV.y; d.bindPos[i * 3 + 2] = _hcV.z;
      }
    }
    const Ms = sk.bones.map((b, i) => new T.Matrix4().multiplyMatrices(b.matrixWorld, sk.boneInverses[i]).elements);
    for (let i = 0; i < n; i++) {
      const px = d.bindPos[i * 3], py = d.bindPos[i * 3 + 1], pz = d.bindPos[i * 3 + 2];
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 4; k++) {
        const w = SW[i * 4 + k];
        if (w <= 0) continue;
        const e = Ms[SI[i * 4 + k]];
        x += w * (e[0] * px + e[4] * py + e[8] * pz + e[12]);
        y += w * (e[1] * px + e[5] * py + e[9] * pz + e[13]);
        z += w * (e[2] * px + e[6] * py + e[10] * pz + e[14]);
      }
      c[i * 3] = x; c[i * 3 + 1] = y; c[i * 3 + 2] = z;
    }
    return c;
  }) : null;
  const gapMesh = (p, r) => {
    _hcV.copy(p).applyMatrix4(root.matrixWorld);
    let best = 1e18;
    for (const c of clouds) for (let i = 0; i < c.length; i += 3) {
      const dx = c[i] - _hcV.x, dy = c[i + 1] - _hcV.y, dz = c[i + 2] - _hcV.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best) - r - 0.01;      /* the vertices are about 1.4 cm apart, so the surface can be a little nearer than the closest one */
  };
  const gap = exact ? gapMesh : gapField;
  for (const buf of RIG.reinBuf) for (const q of buf) note('rein', gap(q, 0.017));
  for (const q of RIG.pole.path) note('pole', gap(_hcW.set(q[0], q[1], q[2]), 0.03));
  for (const d of RIG.deer) {
    for (const q of d.trace) note('trace', gap(q, 0.014));
    for (const q of d.neck) note('neckLine', gap(q, 0.014));
    for (const q of d.bells) {
      _hcW.copy(q).applyMatrix4(d.chestM);
      _hcW.y -= 0.014 * DEER_SCALE;
      note('bell', gap(_hcW, 0.026 * DEER_SCALE));
    }
    note('collarRing', gap(_hcW.copy(d.ringIn).applyMatrix4(d.chestM), 0.04 * DEER_SCALE));
    note('hipRing', gap(_hcW.copy(d.hipRing).applyMatrix4(d.rootM), 0.012 * DEER_SCALE));
  }
  return out;
}

/* --------------------------------------------------------------------------
   9. Snow, smoke, mist and sparkles; the golden bells
   -------------------------------------------------------------------------- */
const WIND = new T.Vector3(1.7, 0, 0.9);

/* ---- Falling snow: one instanced draw call, animated entirely in the shader ---- */
const SNOW = { mesh: null, uCam: { value: new T.Vector3() }, uVel: { value: new T.Vector3() }, uBox: { value: new T.Vector3(72, 48, 72) } };
/* Blending for the pass that draws snow and particles after the depth-of-field (see Post.render): premultiplied, so one target holds both soft sprites and additive sparkles. */
const FX_BLEND = { transparent: true, depthTest: false, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor };
function buildSnow(scene) {
  const N = 7000, K = PHONE ? 4500 : N;   /* phones: fewer flakes, but the same random numbers are drawn */
  const quad = new T.PlaneGeometry(1, 1);
  const g = new T.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.attributes.position);
  const seed = new Float32Array(K * 4);
  for (let i = 0; i < N * 4; i++) { const v = rng(); if (i < K * 4) seed[i] = v; }
  g.setAttribute('aSeed', new T.InstancedBufferAttribute(seed, 4));
  g.instanceCount = K;
  if (PHONE) GEO.snow = g;
  const uni = { uCam: SNOW.uCam, uVel: SNOW.uVel, uBox: SNOW.uBox, uWind: { value: WIND }, uPools: TERRAIN_U.uPools, uLmScale: TERRAIN_U.uLmScale };
  const SNOW_VERT = GLSL_COMMON + /* glsl */`
      attribute vec4 aSeed;
      uniform vec3 uCam;
      uniform vec3 uVel;
      uniform vec3 uBox;
      uniform vec3 uWind;
      #ifdef OVERLAY
      uniform float uDof;
      uniform float uFocus;
      uniform float uFocusRange;
      #endif
      varying vec2 vUv;
      varying float vAsp;
      varying float vA;
      varying vec3 vW;
      void main() {
        float sp = 0.75 + aSeed.w * 0.6;
        vec3 fall = vec3(uWind.x, -2.7, uWind.z) * sp;
        vec3 p = aSeed.xyz * uBox + fall * uTime;
        p.x += sin(uTime * (0.5 + aSeed.w) + aSeed.x * 40.0) * 0.8;
        p.z += cos(uTime * (0.4 + aSeed.x) + aSeed.z * 40.0) * 0.8;
        vec3 c = uCam + vec3(0.0, 5.0, 0.0);
        p = mod(p - c + uBox * 0.5, uBox) - uBox * 0.5 + c;
        float dist = length(cameraPosition - p);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float size = 0.05 + 0.09 * aSeed.w * aSeed.w;
        float isFar = step(size, dist * 0.0022);
        size = max(size, dist * 0.0022);
        #ifdef OVERLAY
        /* the lens: far flakes melt into the blur, flakes near the lens swell into soft discs */
        float coc = clamp((-mv.z - uFocus) / uFocusRange, 0.0, 1.0);
        coc = coc * coc * (3.0 - 2.0 * coc);
        float cn = clamp((uFocus + mv.z) / uFocus * 1.1, 0.0, 1.0);
        float kb = 1.0 + max(coc * 3.2, cn * cn * 1.8) * uDof;
        size *= kb;
        #endif
        vec3 rv = (viewMatrix * vec4(uVel - fall, 0.0)).xyz;
        float sp2 = length(rv.xy);
        vec2 dir = sp2 > 1e-3 ? rv.xy / sp2 : vec2(1.0, 0.0);
        float len = size * (1.0 + min(sp2 * 0.016, 1.6) * smoothstep(0.4, 3.0, dist));
        mv.xy += dir * position.x * len + vec2(-dir.y, dir.x) * position.y * size;
        gl_Position = projectionMatrix * mv;
        vUv = position.xy * 2.0;
        vAsp = len / size;
        vec3 e = abs(p - c) / (uBox * 0.5);
        float edge = 1.0 - smoothstep(0.78, 1.0, max(e.x, max(e.y, e.z)));
        vA = edge * smoothstep(0.6, 2.2, dist) * (0.5 + 0.5 * aSeed.y) * (1.0 - 0.5 * isFar);
        #ifdef OVERLAY
        vA /= kb * sqrt(kb);
        #endif
        vW = p;
      }
    `;
  const SNOW_FRAG = GLSL_COMMON + /* glsl */`
      varying vec2 vUv;
      varying float vAsp;
      varying float vA;
      varying vec3 vW;
      #ifdef OVERLAY
      uniform sampler2D tDepth;
      uniform vec2 uInvRes;
      uniform float uNear;
      uniform float uFar;
      #endif
      uniform sampler2D uPools;
      uniform vec2 uLmScale;
      void main() {
        float d = length(vec2(vUv.x * vAsp, vUv.y));
        float a = smoothstep(1.0, 0.25, d) * vA;
        /* flakes take the colour of the lights they drift past */
        vec3 col = uAmbSky * 2.2 + uMoonCol * 1.3 + uSunCol * 1.2 + texture2D(uPools, vW.xz * uLmScale + 0.5).rgb * 2.4 + vec3(0.06);
        #ifdef OVERLAY
        float sd = uNear * uFar / (uFar - texture2D(tDepth, gl_FragCoord.xy * uInvRes).r * (uFar - uNear));
        float fd = uNear * uFar / (uFar - gl_FragCoord.z * (uFar - uNear));
        a *= clamp((sd - fd) / 0.25, 0.0, 1.0) * 0.85;
        gl_FragColor = vec4(applyFog(col, vW) * a, a);
        #else
        gl_FragColor = vec4(applyFog(col, vW), a * 0.85);
        #endif
      }
    `;
  const mat = new T.ShaderMaterial({ uniforms: Object.assign({}, U, uni), vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false });
  const mesh = new T.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  scene.add(mesh);
  SNOW.mesh = mesh;
  const over = new T.Mesh(g, new T.ShaderMaterial(Object.assign({ uniforms: Object.assign({}, U, uni, DOFU, FXU), vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, defines: { OVERLAY: 1 } }, FX_BLEND)));
  over.frustumCulled = false;
  over.renderOrder = 15;
  Post.fxScene.add(over);
  Post.fxToggles.push({ main: mesh, over: over, on: () => true });
}
/* ---- CPU particles drawn as soft billboards (smoke, mist) or additive sparkles ---- */
const PUFF_VERT = GLSL_COMMON + /* glsl */`
  attribute vec4 aPos;
  attribute vec4 aCol;
  attribute vec4 aMisc;
  #ifdef SPARK
  attribute vec3 aVel;       /* velocity, for the stars that are drawn out into streaks */
  #endif
  #ifdef OVERLAY
  uniform float uDof;
  uniform float uFocus;
  uniform float uFocusRange;
  #endif
  varying vec2 vUv;
  varying vec4 vCol;
  varying vec2 vMisc;
  varying float vAsp;
  void main() {
    vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
    float c = cos(aMisc.x), s = sin(aMisc.x);
    float sz = aPos.w;
    float fade = 1.0;
    vec2 pp = position.xy;
    #ifdef SPARK
    sz = max(sz, -mv.z * 0.0042);   /* a spark never shrinks below a few pixels, so far-off fireworks still read */
    if (aMisc.w > 0.0) {
      /* a firework star: the sprite is drawn out along its motion, like a streak of light */
      vec3 vv = (viewMatrix * vec4(aVel, 0.0)).xyz;
      float sv = length(vv.xy);
      vec2 dir = sv > 1e-3 ? vv.xy / sv : vec2(1.0, 0.0);
      float len = max(sz, sv * aMisc.w);
      mv.xy += dir * position.x * len + vec2(-dir.y, dir.x) * position.y * sz;
      gl_Position = projectionMatrix * mv;
      vUv = position.xy * 2.0;
      vAsp = len / sz;
      vCol = vec4(aCol.rgb, aCol.a * fade);
      vMisc = aMisc.yz;
      return;
    }
    #endif
    #ifdef CONF
    sz = max(sz, -mv.z * 0.0022);
    pp *= vec2(1.6, 0.9);
    pp.y *= 0.25 + 0.75 * abs(cos(aMisc.z));   /* the paper flips over as it falls */
    #endif
    #ifdef OVERLAY
    /* far smoke widens and thins by its own distance, as the lens would blur it */
    float coc = clamp((-mv.z - uFocus) / uFocusRange, 0.0, 1.0);
    coc = coc * coc * (3.0 - 2.0 * coc) * uDof;
    float kb = 1.0 + coc * 2.4;
    sz *= kb;
    fade = 1.0 / (kb * sqrt(kb));
    #endif
    mv.xy += vec2(pp.x * c - pp.y * s, pp.x * s + pp.y * c) * sz;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy * 2.0;
    vAsp = 1.0;
    vCol = vec4(aCol.rgb, aCol.a * fade);
    vMisc = aMisc.yz;
  }
`;
const PUFF_FRAG = GLSL_COMMON + /* glsl */`
  varying vec2 vUv;
  varying vec4 vCol;
  varying vec2 vMisc;
  #ifdef OVERLAY
  uniform sampler2D tDepth;
  uniform vec2 uInvRes;
  uniform float uNear;
  uniform float uFar;
  #endif
  void main() {
    float d = length(vUv);
    float n = texture2D(uNoise, vUv * 0.21 + vMisc.x * vec2(3.7, 9.1)).r;
    float n2 = texture2D(uNoise, vUv * 0.5 + vMisc.x * vec2(5.3, 1.7)).g;
    float a = smoothstep(1.0, 0.3, d + (n - 0.5) * 0.6 + (n2 - 0.5) * 0.25);
    vec3 col = vCol.rgb * (0.8 + 0.35 * smoothstep(-0.7, 0.8, vUv.y));
    #ifdef OVERLAY
    float sd = uNear * uFar / (uFar - texture2D(tDepth, gl_FragCoord.xy * uInvRes).r * (uFar - uNear));
    float fd = uNear * uFar / (uFar - gl_FragCoord.z * (uFar - uNear));
    a *= clamp((sd - fd) / 0.7, 0.0, 1.0) * vCol.a;
    gl_FragColor = vec4(col * a, a);
    #else
    gl_FragColor = vec4(col, a * vCol.a);
    #endif
  }
`;
const SPARK_FRAG = /* glsl */`
  varying vec2 vUv;
  varying vec4 vCol;
  varying vec2 vMisc;
  varying float vAsp;
  uniform float uTime;
  #ifdef OVERLAY
  uniform sampler2D tDepth;
  uniform vec2 uInvRes;
  uniform float uNear;
  uniform float uFar;
  #endif
  void main() {
    float d = length(vUv);
    float core = exp(-d * d * 16.0);
    float ray = exp(-abs(vUv.x) * 10.0 - abs(vUv.y) * 40.0) + exp(-abs(vUv.y) * 10.0 - abs(vUv.x) * 40.0);
    float tw = 0.55 + 0.45 * sin(uTime * 17.0 + vMisc.x * 60.0);
    float a = (core * 1.1 + ray * 1.2 * tw) * smoothstep(1.0, 0.5, d);
    if (vAsp > 1.01) {
      /* a streak: a thin line along the motion, brightest in the middle */
      a = exp(-abs(vUv.x) * 2.4) * exp(-vUv.y * vUv.y * 14.0) * (0.95 + 0.3 * tw) * smoothstep(1.0, 0.8, abs(vUv.x));
    }
    #ifdef OVERLAY
    float sd = uNear * uFar / (uFar - texture2D(tDepth, gl_FragCoord.xy * uInvRes).r * (uFar - uNear));
    float fd = uNear * uFar / (uFar - gl_FragCoord.z * (uFar - uNear));
    a *= clamp((sd - fd) / 0.2, 0.0, 1.0);
    gl_FragColor = vec4(vCol.rgb * (a * vCol.a), 0.0);
    #else
    gl_FragColor = vec4(vCol.rgb * (a * vCol.a), 1.0);
    #endif
  }
`;
/* Confetti: little slips of bright paper. */
const CONF_FRAG = /* glsl */`
  varying vec2 vUv;
  varying vec4 vCol;
  varying vec2 vMisc;
  #ifdef OVERLAY
  uniform sampler2D tDepth;
  uniform vec2 uInvRes;
  uniform float uNear;
  uniform float uFar;
  #endif
  void main() {
    vec2 q = abs(vUv);
    float a = step(q.x, 0.86) * step(q.y, 0.86) * vCol.a;
    vec3 col = vCol.rgb * (0.7 + 0.5 * (1.0 - q.y));
    #ifdef OVERLAY
    float sd = uNear * uFar / (uFar - texture2D(tDepth, gl_FragCoord.xy * uInvRes).r * (uFar - uNear));
    float fd = uNear * uFar / (uFar - gl_FragCoord.z * (uFar - uNear));
    a *= clamp((sd - fd) / 0.2, 0.0, 1.0);
    gl_FragColor = vec4(col * a, a);
    #else
    gl_FragColor = vec4(col, a);
    #endif
  }
`;
class Particles {
  constructor(max, kind) {
    this.max = max; this.next = 0; this.count = 0;
    this.p = new Float32Array(max * 4); this.c = new Float32Array(max * 4); this.m = new Float32Array(max * 4);
    this.items = [];
    for (let i = 0; i < max; i++) this.items.push({ live: false });
    const quad = new T.PlaneGeometry(1, 1);
    const g = new T.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    this.aP = new T.InstancedBufferAttribute(this.p, 4).setUsage(T.DynamicDrawUsage);
    this.aC = new T.InstancedBufferAttribute(this.c, 4).setUsage(T.DynamicDrawUsage);
    this.aM = new T.InstancedBufferAttribute(this.m, 4).setUsage(T.DynamicDrawUsage);
    g.setAttribute('aPos', this.aP); g.setAttribute('aCol', this.aC); g.setAttribute('aMisc', this.aM);
    if (kind === 'spark') {
      this.v = new Float32Array(max * 3);
      this.aV = new T.InstancedBufferAttribute(this.v, 3).setUsage(T.DynamicDrawUsage);
      g.setAttribute('aVel', this.aV);
    }
    g.instanceCount = 0;
    this.geo = g;
    const frag = kind === 'spark' ? SPARK_FRAG : kind === 'confetti' ? CONF_FRAG : PUFF_FRAG;
    const defs = kind === 'spark' ? { SPARK: 1 } : kind === 'confetti' ? { CONF: 1 } : {};
    const mat = new T.ShaderMaterial({
      uniforms: U, vertexShader: PUFF_VERT, fragmentShader: frag, defines: defs,
      transparent: true, depthWrite: false, blending: kind === 'spark' ? T.AdditiveBlending : T.NormalBlending
    });
    this.mesh = new T.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = kind === 'spark' ? 30 : kind === 'confetti' ? 25 : 20;
    this.mesh.visible = false;
    /* the same particles, drawn after the depth-of-field while that is on (title and intro) */
    const mat2 = new T.ShaderMaterial(Object.assign({
      uniforms: Object.assign({}, U, DOFU, FXU), vertexShader: PUFF_VERT, fragmentShader: frag, defines: Object.assign({ OVERLAY: 1 }, defs)
    }, FX_BLEND));
    this.over = new T.Mesh(g, mat2);
    this.over.frustumCulled = false;
    this.over.renderOrder = this.mesh.renderOrder;
    this.over.visible = false;
    Post.fxScene.add(this.over);
    Post.fxToggles.push({ main: this.mesh, over: this.over, on: () => g.instanceCount > 0 });
  }
  spawn(o) {
    let it = null;
    for (let k = 0; k < this.max; k++) {
      const c = this.items[(this.next + k) % this.max];
      if (!c.live) { it = c; this.next = (this.next + k + 1) % this.max; break; }
    }
    if (!it) { it = this.items[this.next]; this.next = (this.next + 1) % this.max; }
    it.x = o.x; it.y = o.y; it.z = o.z;
    it.vx = o.vx || 0; it.vy = o.vy || 0; it.vz = o.vz || 0;
    it.life = o.life || 1; it.age = 0;
    it.s0 = o.s0 || 0.5; it.s1 = o.s1 === undefined ? it.s0 : o.s1;
    it.r = o.r; it.g = o.g; it.b = o.b; it.a = o.a === undefined ? 1 : o.a;
    it.grav = o.grav || 0; it.drag = o.drag || 0; it.wind = o.wind || 0;
    it.rot = o.rot === undefined ? rng() * TAU : o.rot; it.vr = o.vr || 0;
    it.vf = o.vf || 0; it.flip = rr(0, TAU); it.streak = o.streak || 0;
    it.seed = rng(); it.fadeIn = o.fadeIn || 0; it.fadePow = o.fadePow === undefined ? 1 : o.fadePow;
    it.live = true;
  }
  update(dt) {
    let n = 0;
    const P = this.p, C = this.c, Mi = this.m, V = this.v;
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      if (!it.live) continue;
      it.age += dt;
      const k = it.age / it.life;
      if (k >= 1) { it.live = false; continue; }
      const dr = Math.max(0, 1 - it.drag * dt);
      it.vx *= dr; it.vy = it.vy * dr - it.grav * dt; it.vz *= dr;
      const wk = it.wind * (0.35 + k * 1.4);
      it.x += (it.vx + WIND.x * wk) * dt; it.y += it.vy * dt; it.z += (it.vz + WIND.z * wk) * dt;
      it.rot += it.vr * dt; it.flip += it.vf * dt;
      const o = n * 4;
      P[o] = it.x; P[o + 1] = it.y; P[o + 2] = it.z; P[o + 3] = it.s0 + (it.s1 - it.s0) * Math.pow(k, 0.6);
      const fin = it.fadeIn > 0 ? Math.min(1, k / it.fadeIn) : 1;
      C[o] = it.r; C[o + 1] = it.g; C[o + 2] = it.b; C[o + 3] = it.a * fin * Math.pow(1 - k, it.fadePow);
      Mi[o] = it.rot; Mi[o + 1] = it.seed; Mi[o + 2] = it.flip; Mi[o + 3] = it.streak || 0;
      if (V) { V[n * 3] = it.vx; V[n * 3 + 1] = it.vy; V[n * 3 + 2] = it.vz; }
      n++;
    }
    this.count = n;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) {
      for (const a of [this.aP, this.aC, this.aM]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
      if (this.aV) { this.aV.clearUpdateRanges(); this.aV.addUpdateRange(0, n * 3); this.aV.needsUpdate = true; }
    }
  }
}

const FX = { puffs: null, sparks: null, confetti: null, chimneys: [], trainT: 0, lit: [0, 0, 0], fwd: new T.Vector3(0, 0, 1) };
function fxInit(scene) {
  FX.puffs = new Particles(1500, 'puff');
  FX.sparks = new Particles(3400, 'spark');
  FX.confetti = new Particles(700, 'confetti');
  scene.add(FX.puffs.mesh, FX.sparks.mesh, FX.confetti.mesh);
  for (const ch of CHIMNEYS) { const e = { ch, timer: rng() * 0.5, gold: 0 }; ch.fx = e; FX.chimneys.push(e); }
}
function fxClear() {
  for (const it of FX.puffs.items) it.live = false;
  for (const it of FX.sparks.items) it.live = false;
  for (const it of FX.confetti.items) it.live = false;
  for (const e of FX.chimneys) e.gold = 0;
}
function fxAmbient() {
  const a = U.uAmbSky.value, m = U.uMoonCol.value, s = U.uSunCol.value;
  FX.lit[0] = a.r * 1.7 + m.r * 0.6 + s.r * 0.7 + 0.04;
  FX.lit[1] = a.g * 1.7 + m.g * 0.6 + s.g * 0.7 + 0.04;
  FX.lit[2] = a.b * 1.7 + m.b * 0.6 + s.b * 0.7 + 0.04;
}
function fxSmoke(dt, cam) {
  fxAmbient();
  for (const e of FX.chimneys) {
    const ch = e.ch, d = Math.hypot(ch.x - cam.x, ch.z - cam.z);
    e.timer -= dt;
    if (e.gold > 0) e.gold -= dt;
    if (e.timer > 0 || d > 520 || ch.frozenT > 0) continue;
    e.timer = d < 160 ? 0.34 : d < 330 ? 0.7 : 1.5;
    const gold = e.gold > 0;
    FX.puffs.spawn({
      x: ch.x + rr(-0.15, 0.15), y: ch.y + 0.25, z: ch.z + rr(-0.15, 0.15),
      vx: rr(-0.25, 0.25), vy: rr(1.5, 2.2), vz: rr(-0.25, 0.25),
      life: rr(6.0, 8.5), s0: 0.55, s1: rr(2.8, 3.8), drag: 0.42, wind: 0.55, a: 0.4, fadeIn: 0.06, fadePow: 1.3, vr: rr(-0.3, 0.3),
      r: FX.lit[0] + (gold ? 1.6 : 0.42), g: FX.lit[1] + (gold ? 1.05 : 0.2), b: FX.lit[2] + (gold ? 0.25 : 0.04)
    });
  }
  if (TRAIN.visible) {
    FX.trainT -= dt;
    if (FX.trainT <= 0) {
      FX.trainT = 0.085;
      FX.puffs.spawn({
        x: TRAIN.chimney.x, y: TRAIN.chimney.y, z: TRAIN.chimney.z,
        vx: rr(-0.5, 0.5), vy: rr(3.5, 5.0), vz: rr(-0.5, 0.5),
        life: rr(3.5, 5.0), s0: 0.9, s1: rr(4.5, 6.5), drag: 0.55, wind: 0.8, a: 0.55, fadeIn: 0.05, fadePow: 1.2,
        r: FX.lit[0] * 1.25 + 0.06, g: FX.lit[1] * 1.25 + 0.06, b: FX.lit[2] * 1.25 + 0.06
      });
    }
  }
}
function fxBreath(dt) {
  for (let i = 0; i < 2; i++) {
    RIG.breath[i] -= dt;
    if (RIG.breath[i] > 0) continue;
    RIG.breath[i] = 0.75 + rng() * 0.45;
    const n = RIG.noses[i], f = FX.fwd;
    const carry = sleigh.speed;
    for (let k = 0; k < 5; k++) {
      FX.puffs.spawn({
        x: n.x, y: n.y, z: n.z,
        vx: f.x * (carry + rr(1.0, 2.2)) + rr(-0.3, 0.3), vy: f.y * carry + rr(-0.4, 0.2), vz: f.z * (carry + rr(1.0, 2.2)) + rr(-0.3, 0.3),
        life: rr(0.6, 1.0), s0: 0.07, s1: rr(0.28, 0.46), drag: 1.6, wind: 0.3, a: 0.42, fadeIn: 0.12, fadePow: 1.4,
        r: FX.lit[0] * 1.5 + 0.08, g: FX.lit[1] * 1.5 + 0.08, b: FX.lit[2] * 1.5 + 0.08
      });
    }
  }
}
function fxDelivery(x, y, z) {
  for (let i = 0; i < 54; i++) {
    const a = rr(0, TAU), up = rr(0.25, 1), s = rr(3, 10);
    FX.sparks.spawn({
      x, y: y + 0.3, z, vx: Math.cos(a) * s * (1 - up * 0.5), vy: up * s * 1.1 + 2, vz: Math.sin(a) * s * (1 - up * 0.5),
      life: rr(0.7, 1.5), s0: rr(0.35, 0.8), s1: 0.05, grav: 9, drag: 1.2, fadePow: 0.7, r: 3.2, g: 2.3, b: 0.8
    });
  }
  /* a tall plume, so the burst reads from a distance */
  for (let i = 0; i < 16; i++) {
    const a = rr(0, TAU), s = rr(0.6, 2.6);
    FX.sparks.spawn({
      x: x + rr(-0.3, 0.3), y: y + 0.4, z: z + rr(-0.3, 0.3), vx: Math.cos(a) * s, vy: rr(13, 21), vz: Math.sin(a) * s,
      life: rr(1.0, 1.8), s0: rr(0.45, 0.95), s1: 0.08, grav: 12, drag: 0.5, fadePow: 0.8, r: 3.4, g: 2.5, b: 0.9
    });
  }
  FX.sparks.spawn({ x, y: y + 0.6, z, life: 0.55, s0: 1.5, s1: 9, a: 1.6, fadePow: 1.5, fadeIn: 0.1, r: 2.6, g: 1.8, b: 0.6 });
  /* a burst of coloured confetti that flutters down over the roof */
  const CC = [[1.5, 0.06, 0.08], [1.5, 0.7, 0.04], [0.05, 1.1, 0.2], [0.05, 0.4, 1.5], [1.5, 0.1, 0.7], [1.4, 1.4, 1.4], [0.6, 0.1, 1.5]];
  for (let i = 0; i < 80; i++) {
    const a = rr(0, TAU), up = rr(0.45, 1), s = rr(3, 9.5), c = CC[i % CC.length];
    FX.confetti.spawn({
      x: x + rr(-0.3, 0.3), y: y + 0.4, z: z + rr(-0.3, 0.3), vx: Math.cos(a) * s * (1 - up * 0.4), vy: up * s * 1.5 + 3, vz: Math.sin(a) * s * (1 - up * 0.4),
      life: rr(2.2, 3.8), s0: rr(0.24, 0.42), s1: rr(0.24, 0.42), grav: 5, drag: 2.6, wind: 0.7, fadeIn: 0.03, fadePow: 0.35, vf: rr(6, 16), r: c[0], g: c[1], b: c[2], a: 1
    });
  }
}
function fxBell(x, y, z) {
  /* a burst of golden sparkles */
  for (let i = 0; i < 46; i++) {
    const a = rr(0, TAU), u = rr(-0.5, 1), s = rr(2.5, 8);
    FX.sparks.spawn({
      x, y, z, vx: Math.cos(a) * s, vy: u * s, vz: Math.sin(a) * s,
      life: rr(0.6, 1.3), s0: rr(0.3, 0.7), s1: 0.04, drag: 2.0, grav: 2.5, fadePow: 0.8, r: 3.2, g: 2.2, b: 0.6
    });
  }
  /* a ring of glitter that opens out around the bell */
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * TAU, s = rr(6.5, 8.5);
    FX.sparks.spawn({
      x, y, z, vx: Math.cos(a) * s, vy: rr(-0.6, 0.6), vz: Math.sin(a) * s,
      life: rr(0.5, 0.8), s0: rr(0.3, 0.5), s1: 0.05, drag: 3.2, fadePow: 0.7, r: 3.2, g: 2.5, b: 0.9
    });
  }
  /* a few that hang in the air and drift down */
  for (let i = 0; i < 14; i++) {
    FX.sparks.spawn({
      x: x + rr(-1.2, 1.2), y: y + rr(-0.8, 1.2), z: z + rr(-1.2, 1.2), vx: rr(-0.8, 0.8), vy: rr(-0.6, 0.9), vz: rr(-0.8, 0.8),
      life: rr(1.2, 2.2), s0: rr(0.2, 0.4), s1: 0.03, drag: 1.2, grav: 1.0, fadeIn: 0.1, fadePow: 1.0, r: 3.0, g: 2.2, b: 0.7
    });
  }
  FX.sparks.spawn({ x, y, z, life: 0.45, s0: 1.5, s1: 8, a: 1.5, fadePow: 1.5, fadeIn: 0.08, r: 3.0, g: 2.2, b: 0.7 });
}
function fxBoost(x, y, z) {
  /* a fan of sparks to either side and below, so the camera flies through the gap rather than through the burst */
  const f = FX.fwd, h = Math.hypot(f.x, f.z) || 1, fx = f.x / h, fz = f.z / h, sx = fz, sz = -fx;
  for (let i = 0; i < 70; i++) {
    const side = (rng() < 0.5 ? -1 : 1) * rr(3, 10), back = rr(1, 7), k = rng();
    FX.sparks.spawn({
      x: x + sx * rr(-0.9, 0.9), y: y + rr(-0.6, 0.7), z: z + sz * rr(-0.9, 0.9),
      vx: -fx * back + sx * side, vy: rr(-3.5, 1.5), vz: -fz * back + sz * side,
      life: rr(0.45, 0.95), s0: rr(0.16, 0.4), s1: 0.04, drag: 2.4, grav: 2, fadePow: 0.9,
      r: 3.0, g: 1.6 + k * 1.2, b: 0.7 + k * 2.0
    });
  }
  FX.sparks.spawn({ x, y: y + 0.3, z, life: 0.4, s0: 1.4, s1: 5, a: 0.8, fadePow: 1.5, fadeIn: 0.12, r: 2.2, g: 1.8, b: 1.4 });
}
/* while a chimney is locked, the sleigh sheds gold sparkles */
function fxLockAura(x, y, z, n) {
  for (let i = 0; i < n; i++) {
    const a = rr(0, TAU), r = rr(0.9, 2.1);
    FX.sparks.spawn({
      x: x + Math.cos(a) * r, y: y + rr(-0.9, 1.4), z: z + Math.sin(a) * r,
      vx: Math.cos(a) * 1.5, vy: rr(0.5, 2.5), vz: Math.sin(a) * 1.5,
      life: rr(0.25, 0.5), s0: rr(0.12, 0.3), s1: 0.03, drag: 1.0, fadePow: 0.8, r: 3.2, g: 2.3, b: 0.8
    });
  }
}
function fxGlitter(x, y, z, n) {
  for (let i = 0; i < n; i++) {
    FX.sparks.spawn({
      x: x + rr(-0.1, 0.1), y: y + rr(-0.05, 0.1), z: z + rr(-0.1, 0.1),
      vx: rr(-0.5, 0.5), vy: rr(-0.7, 0.2), vz: rr(-0.5, 0.5),
      life: rr(1.0, 2.0), s0: rr(0.12, 0.26), s1: 0.03, drag: 0.8, grav: 0.5, fadeIn: 0.08, fadePow: 1.0, r: 1.5, g: 1.35, b: 1.0
    });
  }
}
/* ---- Fireworks over the town: every twenty seconds a few shells climb and burst ---- */
const FIREWORKS = { next: 20, shells: [], flash: 0, x: 0, y: 0, z: 0, c: [1, 1, 1] };
/* colours are linear and deliberately pure: the filmic curve lifts anything above a few percent, so a pastel here would wash out to white */
const FW_COLS = [[3.0, 0.1, 0.08], [3.0, 1.35, 0.06], [0.08, 2.4, 0.22], [0.1, 0.55, 3.0], [2.6, 0.1, 2.2], [2.6, 2.1, 1.1]];
function fxBurst(x, y, z, ci) {
  const c = FW_COLS[ci % FW_COLS.length], c2 = FW_COLS[(ci + 3) % FW_COLS.length];
  const sp = rr(44, 54);
  /* an outer ball of one colour around a smaller ball of another */
  for (let layer = 0; layer < 2; layer++) {
    const n = layer ? 36 : 72, col = layer ? c2 : c, v = sp * (layer ? 0.5 : 1);
    for (let i = 0; i < n; i++) {
      /* evenly spread over the sphere, so the burst is a ball of stars rather than a cloud */
      const u = (i + 0.5) / n * 2 - 1, a = i * 2.39996 + rr(-0.1, 0.1), q = Math.sqrt(1 - u * u), s = v * rr(0.9, 1.0);
      FX.sparks.spawn({
        x, y, z, vx: Math.cos(a) * q * s, vy: u * s, vz: Math.sin(a) * q * s,
        life: rr(1.8, 2.6), s0: rr(1.7, 2.5), s1: 0.5, grav: 5, drag: 1.15, fadePow: 0.55, streak: 0.3, r: col[0], g: col[1], b: col[2]
      });
    }
  }
  /* a core of glitter that hangs in the air and twinkles out */
  for (let i = 0; i < 46; i++) {
    const u = rr(-1, 1), a = rr(0, TAU), q = Math.sqrt(1 - u * u), s = sp * rr(0.12, 0.42);
    FX.sparks.spawn({
      x, y, z, vx: Math.cos(a) * q * s, vy: u * s, vz: Math.sin(a) * q * s,
      life: rr(2.4, 3.6), s0: rr(0.7, 1.2), s1: 0.15, grav: 3.5, drag: 2.2, fadePow: 0.5, r: 2.6, g: 2.2, b: 1.3
    });
  }
  FX.sparks.spawn({ x, y, z, life: 0.6, s0: 12, s1: 54, a: 1.3, fadePow: 1.6, fadeIn: 0.05, r: c[0] * 0.5 + 1, g: c[1] * 0.5 + 1, b: c[2] * 0.5 + 1 });
  FIREWORKS.flash = 1; FIREWORKS.x = x; FIREWORKS.y = y; FIREWORKS.z = z; FIREWORKS.c = c;
  sndFirework();
}
function fxFireworks(dt) {
  FIREWORKS.next -= dt;
  if (FIREWORKS.flash > 0) FIREWORKS.flash = Math.max(0, FIREWORKS.flash - dt * 1.6);
  if (FIREWORKS.next <= 0) {
    FIREWORKS.next += 20;
    const base = Math.floor(rng() * FW_COLS.length);
    for (let i = 0; i < 4; i++) {
      const a = rr(0, TAU), d = rr(10, 95);
      FIREWORKS.shells.push({ wait: i * rr(0.45, 0.8), rise: 1.4, x: Math.cos(a) * d, z: Math.sin(a) * d, y0: TOWN_Y + 4, y: rr(72, 108), ci: base + i });
    }
  }
  for (let i = FIREWORKS.shells.length - 1; i >= 0; i--) {
    const s = FIREWORKS.shells[i];
    if (s.wait > 0) { s.wait -= dt; continue; }
    s.rise -= dt;
    const k = sat(1 - s.rise / 1.4), y = s.y0 + (s.y - s.y0) * (1 - (1 - k) * (1 - k)), riseV = (s.y - s.y0) * 2 * (1 - k) / 1.4;
    /* the rising shell sheds a tail of sparks at a fixed rate per second, wherever the frame rate */
    s.acc = (s.acc || 0) + dt * 70;
    for (; s.acc >= 1; s.acc -= 1) FX.sparks.spawn({ x: s.x, y: y - riseV * dt * rng(), z: s.z, vx: rr(-0.6, 0.6), vy: rr(-2, 0), vz: rr(-0.6, 0.6), life: rr(0.3, 0.6), s0: rr(1.2, 1.8), s1: 0.2, drag: 1, fadePow: 1, r: 2.4, g: 1.7, b: 0.8 });
    if (s.rise <= 0) { fxBurst(s.x, s.y, s.z, s.ci); FIREWORKS.shells.splice(i, 1); }
  }
}
/* ---- The sleigh's golden trail: a few sparks from each runner every frame ---- */
function fxTrail(x, y, z, n, bx, bz) {
  for (let i = 0; i < n; i++) {
    /* bx, bz: how far the sleigh moved this frame, so the sparks are spread along it rather than bunched */
    const k = rng();
    FX.sparks.spawn({
      x: x - bx * k + rr(-0.12, 0.12), y: y + rr(-0.05, 0.12), z: z - bz * k + rr(-0.12, 0.12),
      vx: rr(-0.5, 0.5), vy: rr(-0.7, 0.3), vz: rr(-0.5, 0.5),
      life: rr(1.2, 2.2), s0: rr(0.14, 0.36), s1: 0.03, drag: 0.7, grav: 0.4, fadeIn: 0.05, fadePow: 1.0, r: 3.2, g: 2.2, b: 0.6
    });
  }
}
function fxSnowPuff(x, y, z, n, spread) {
  for (let i = 0; i < n; i++) {
    FX.puffs.spawn({
      x: x + rr(-spread, spread), y: y + rr(0, spread * 0.5), z: z + rr(-spread, spread),
      vx: rr(-1.6, 1.6), vy: rr(0.4, 2.2), vz: rr(-1.6, 1.6),
      life: rr(0.8, 1.6), s0: 0.4, s1: rr(1.2, 2.4), drag: 1.6, grav: 0.6, wind: 0.4, a: 0.5, fadeIn: 0.08, fadePow: 1.3,
      r: FX.lit[0] * 1.5 + 0.08, g: FX.lit[1] * 1.5 + 0.08, b: FX.lit[2] * 1.5 + 0.08
    });
  }
}

/* ---- Trees in a lookup grid (collisions, brushing through the tops, bell clearance) ---- */
const TREE_GRID = { cell: 12, map: new Map() };
const gridKey = (i, j) => (i + 512) * 2048 + (j + 512);
function treeGridBuild() {
  const tops = [8.44, 6.7, 4.92], rad = [2.3, 2.0, 1.5];
  for (const t of TREES) {
    t.h = tops[t.variant] * t.s * t.sy;
    t.r = rad[t.variant] * t.s;
    const k = gridKey(Math.floor(t.x / 12), Math.floor(t.z / 12));
    let a = TREE_GRID.map.get(k);
    if (!a) { a = []; TREE_GRID.map.set(k, a); }
    a.push(t);
  }
}
function treeClearY(x, z, y) {
  const list = TREE_GRID.map.get(gridKey(Math.floor(x / 12), Math.floor(z / 12)));
  let out = y;
  if (list) for (const t of list) if (Math.hypot(t.x - x, t.z - z) < t.r + 2.2) out = Math.max(out, t.y + t.h + 1.6);
  return out;
}

/* ---- Fifty golden bells along the scenic route ------------------------------------ */
const BELLS = [];
const BELL_FX = { mesh: null, glowPos: null };
const BELL_S = 2.3;        // the size of a bell at close range
const BELL_PICK = 5.6;     // how close the sleigh must pass to collect one
/* The bells' halo: a soft pulsing disc that sits just behind the bell, so the gold reads against it. */
function bellGlowMaterial() {
  return new T.ShaderMaterial({
    uniforms: U,
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute vec4 aPos;
      attribute vec4 aCol;
      varying vec2 vUv;
      varying vec3 vCol;
      void main() {
        vec3 c = aPos.xyz;
        vec3 toCam = cameraPosition - c;
        float dist = length(toCam);
        c -= toCam / dist * aPos.w * 0.14;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        float size = max(aPos.w, dist * 0.007);
        mv.xy += position.xy * size;
        gl_Position = projectionMatrix * mv;
        vUv = position.xy * 2.0;
        vCol = aCol.rgb * (0.9 + 0.1 * sin(uTime * 3.1 + aCol.a * 50.0)) * exp(-pow(dist * uFogDensity, 1.6) * 1.4);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vCol;
      void main() {
        float r2 = dot(vUv, vUv);
        float a = exp(-r2 * 4.2) * 0.5 + exp(-r2 * 16.0) * 0.42;
        a *= smoothstep(1.0, 0.5, sqrt(r2));
        gl_FragColor = vec4(vCol * a, 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending
  });
}
function buildBells(scene) {
  const b = new GeoBuilder();
  const GOLD = lin(0xffcf40), GOLD_D = lin(0xd9961a), RED = lin(0xd9343a);
  b.add(G.lathe(PHONE ? [[0.02, 0.44], [0.16, 0.36], [0.23, 0.08], [0.37, -0.15], [0.28, -0.1], [0.02, -0.06]] : [[0.02, 0.44], [0.1, 0.43], [0.16, 0.36], [0.19, 0.22], [0.23, 0.08], [0.32, -0.06], [0.37, -0.15], [0.35, -0.17], [0.28, -0.1], [0.02, -0.06]], PHONE ? 6 : 20), (x, y) => mix3(GOLD_D, GOLD, sat(0.5 + y / 0.5)), M(0, 0, 0), [0.62, 0]);
  b.add(G.tor(0.352, 0.034, 6, PHONE ? 14 : 22), GOLD, M(0, -0.15, 0, H, 0, 0), [1.7, 0]);   /* the lip catches the light */
  b.add(G.sph(0.095, 10, 8), GOLD, M(0, -0.18, 0), [1.3, 0]);
  if (!PHONE) b.add(G.tor(0.05, 0.018, 5, 10), GOLD_D, M(0, 0.47, 0));
  for (const sx of [-1, 1]) b.add(PHONE ? new T.TorusGeometry(0.1, 0.035, 3, 6) : G.tor(0.1, 0.035, 6, 12), RED, M(sx * 0.1, 0.56, 0, 0, 0, sx * 0.5));
  b.add(G.sph(0.055, 8, 6), RED, M(0, 0.53, 0));
  const geo = b.build();
  const N = GAME.BELLS;
  for (let i = 0; i < N; i++) {
    const p = route.curve.getPointAt((i + 0.5) / N);
    let y = Math.max(p.y, groundAt(p.x, p.z) + 4.5);
    const tl = trackLookup(p.x, p.z);
    if (tl.d < 14 && tl.sv < 1) y = Math.max(y, TRACK_Y + 10.5);
    if (Math.abs(p.x - BRIDGE.x) < 6 && p.z > BRIDGE.z0 - 2 && p.z < BRIDGE.z1 + 2) y = Math.min(y, BRIDGE.deckY - 4.2);
    y = treeClearY(p.x, p.z, y);
    BELLS.push({ x: p.x, y, z: p.z, got: false, ph: rng() * TAU });
  }
  /* The ground can rise between two neighbours (the hills west of the viaduct do), so lift the bells until
     every straight leg between them clears the snow with room to spare and no leg is steeper than the
     sleigh climbs comfortably. The sleigh aims just under the line through two bells and cannot fly
     lower than 2.6 m above the ground. */
  const LEG_CLEAR = 4.6, LEG_SLOPE = 0.3;
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < N; i++) {
      const a = BELLS[(i - 1 + N) % N], b = BELLS[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(4, Math.round(len / 2.5));
      for (let k = 1; k < n; k++) {
        const t = k / n, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        const need = groundAt(x, z) + LEG_CLEAR - (a.y + (b.y - a.y) * t);
        if (need > 1e-3) { const w = 1 / ((1 - t) * (1 - t) + t * t); a.y += need * (1 - t) * w; b.y += need * t * w; moved = true; }
      }
      const rise = a.y - b.y, lim = LEG_SLOPE * len;
      if (rise > lim) { b.y = a.y - lim; moved = true; }
      else if (rise < -lim) { a.y = b.y - lim; moved = true; }
    }
    if (!moved) break;
  }
  const mesh = new T.InstancedMesh(geo, paintMaterial({ objNoise: true, noiseScale: 2.0, doubleSided: true }), N);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
  BELL_FX.mesh = mesh;
  const quad = new T.PlaneGeometry(1, 1);
  const gg = new T.InstancedBufferGeometry();
  gg.index = quad.index;
  gg.setAttribute('position', quad.attributes.position);
  const gp = new Float32Array(N * 4), gc = new Float32Array(N * 4);
  BELLS.forEach((bl, i) => { gp.set([bl.x, bl.y, bl.z, BELL_S * 2.7], i * 4); gc.set([1.0, 0.7, 0.18, rng()], i * 4); });
  const gpa = new T.InstancedBufferAttribute(gp, 4).setUsage(T.DynamicDrawUsage);
  gg.setAttribute('aPos', gpa);
  gg.setAttribute('aCol', new T.InstancedBufferAttribute(gc, 4));
  gg.instanceCount = N;
  const gm = new T.Mesh(gg, bellGlowMaterial());
  gm.frustumCulled = false;
  gm.renderOrder = 11;
  scene.add(gm);
  BELL_FX.glowPos = gpa;
  updateBells(0);
}
const _bm = new T.Matrix4();
const _bs = new T.Vector3();
function updateBells(t, dt) {
  dt = dt || 0;
  const cp = camera.position;
  for (let i = 0; i < BELLS.length; i++) {
    const bl = BELLS[i];
    if (bl.got) { BELL_FX.mesh.setMatrixAt(i, _bm.makeScale(0, 0, 0)); continue; }
    const d = Math.hypot(bl.x - cp.x, bl.y - cp.y, bl.z - cp.z);
    /* a bell grows with distance, so it still reads as a bell from the far side of the valley */
    const k = BELL_S * clamp(d / 85, 1, 3), y = bl.y + Math.sin(t * 1.6 + bl.ph) * 0.4;
    BELL_FX.mesh.setMatrixAt(i, _bm.makeRotationY(t * 1.1 + bl.ph).setPosition(bl.x, y, bl.z).scale(_bs.set(k, k, k)));
    BELL_FX.glowPos.setXYZW(i, bl.x, y, bl.z, k * (2.7 + 0.65 * Math.sin(t * 2.6 + bl.ph)));
    /* a trickle of golden glitter falls from every bell in view */
    if (dt > 0 && d < 330) {
      bl.spark += dt * 9;
      while (bl.spark >= 1) {
        bl.spark -= 1;
        const q = k * 0.32, sz = Math.min(2.2, k / BELL_S);
        FX.sparks.spawn({
          x: bl.x + rr(-q, q), y: y + rr(-q, q * 0.6), z: bl.z + rr(-q, q), vx: rr(-0.5, 0.5), vy: rr(-1.5, 0.1), vz: rr(-0.5, 0.5),
          life: rr(1.1, 2.3), s0: rr(0.15, 0.32) * sz, s1: 0.03, drag: 0.7, grav: 0.5, fadeIn: 0.08, fadePow: 1.0, r: 3.0, g: 2.1, b: 0.55
        });
      }
    }
  }
  BELL_FX.mesh.instanceMatrix.needsUpdate = true;
  BELL_FX.glowPos.needsUpdate = true;
}
function bellsReset() {
  BELLS.forEach((bl, i) => { bl.got = false; bl.spark = 0; BELL_FX.glowPos.setXYZW(i, bl.x, bl.y, bl.z, BELL_S * 2.7); });
  BELL_FX.glowPos.needsUpdate = true;
}
function bellHide(i) {
  const bl = BELLS[i];
  BELL_FX.glowPos.setXYZW(i, bl.x, -9999, bl.z, 0);
  BELL_FX.glowPos.needsUpdate = true;
}

/* --------------------------------------------------------------------------
   10. Sound: everything is synthesised with WebAudio (no samples)
   -------------------------------------------------------------------------- */
const Snd = { ctx: null, master: null, echo: null, noise: null, windGain: null, windFilter: null, muted: false, musicOn: false, next: 0, step: 0, jingleT: 0 };
const SND_VOL = 0.55;   /* master volume: gentle by design */
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function sndInit() {
  if (Snd.ctx) { sndWake(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  const ctx = new AC();
  Snd.ctx = ctx;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 20; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.25;
  Snd.master = ctx.createGain();
  Snd.master.gain.value = Snd.muted ? 0 : SND_VOL;
  Snd.master.connect(comp); comp.connect(ctx.destination);
  /* a soft echo for the chimes */
  const delay = ctx.createDelay(1.0), fb = ctx.createGain(), wet = ctx.createGain();
  delay.delayTime.value = 0.23; fb.gain.value = 0.28; wet.gain.value = 0.3;
  Snd.echo = ctx.createGain();
  Snd.echo.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(Snd.master);
  /* shared noise buffer */
  const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  Snd.noise = buf;
  /* wind bed */
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; src.loop = true;
  f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6;
  g.gain.value = 0;
  src.connect(f); f.connect(g); g.connect(Snd.master); src.start();
  Snd.windFilter = f; Snd.windGain = g;
  Snd.next = ctx.currentTime + 0.4; Snd.step = 0; Snd.musicOn = true;
}
function sndMute(m) {
  Snd.muted = m;
  if (Snd.master) Snd.master.gain.setTargetAtTime(m ? 0 : SND_VOL, Snd.ctx.currentTime, 0.05);
  syncMute();
}
/* Browsers only let sound start from a click, tap or key press, and on some phones it has to be the end
   of the tap: this runs on every one of those events until the audio context is running. */
function sndWake() {
  if (game.paused) return;
  const c = Snd.ctx;
  /* the first gesture after take-off builds the audio inside it, not before (the mute button and the badge on the title screen stay silent) */
  if (!c) { if (game.mode !== 'title') sndInit(); return; }
  if (c.state === 'running') return;
  const p = c.resume();
  if (p && p.catch) p.catch(() => {});
}
function sndTone(freq, gain, dur, o) {
  const ctx = Snd.ctx;
  if (!ctx) return;
  o = o || {};
  const t0 = ctx.currentTime + (o.delay || 0);
  const osc = ctx.createOscillator(), g = ctx.createGain();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + (o.glide || dur));
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + (o.attack || 0.005));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g); g.connect(Snd.master);
  if (o.echo) g.connect(Snd.echo);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}
function sndNoise(dur, gain, o) {
  const ctx = Snd.ctx;
  if (!ctx) return;
  o = o || {};
  const t0 = ctx.currentTime + (o.delay || 0);
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = Snd.noise; src.loop = true;
  f.type = o.type || 'bandpass'; f.Q.value = o.q || 1;
  f.frequency.setValueAtTime(o.f0 || 1000, t0);
  if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + (o.attack || 0.01));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f); f.connect(g); g.connect(Snd.master);
  src.start(t0, Math.random() * 1.5); src.stop(t0 + dur + 0.05);
}
function sndBellTone(freq, gain, dur, delay, echo) {
  sndTone(freq, gain, dur, { delay, echo });
  sndTone(freq * 2.76, gain * 0.32, dur * 0.45, { delay, echo });
  sndTone(freq * 5.4, gain * 0.12, dur * 0.22, { delay });
}
const PENTA = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 1318.51, 1479.98];
function sndChime(combo) {
  const i = Math.min(Math.max(combo, 1) - 1, PENTA.length - 3);
  sndBellTone(PENTA[i], 0.16, 1.6, 0, true);
  sndBellTone(PENTA[i + 2], 0.13, 1.8, 0.09, true);
  sndNoise(0.35, 0.035, { type: 'highpass', f0: 6000, f1: 9000 });
}
/* a bright three-note chime that climbs as the bells come in */
function sndBellPick(n) {
  const P = [1568, 1760, 2093, 2349.3, 2637, 3136], f = P[(n || 0) % P.length];
  sndBellTone(f, 0.15, 1.0, 0, true); sndBellTone(f * 1.5, 0.12, 1.1, 0.06, true); sndBellTone(f * 2, 0.085, 1.3, 0.12, true);
  sndNoise(0.3, 0.03, { type: 'highpass', f0: 7000, f1: 11000 });
}
function sndDrop() { sndTone(520, 0.07, 0.2, { to: 240, glide: 0.18 }); }
function sndBoost() {
  sndNoise(0.9, 0.2, { f0: 300, f1: 2600, q: 1.4, attack: 0.08 });
  [880, 1174.66, 1479.98, 1760].forEach((f, i) => sndBellTone(f, 0.05, 0.5, 0.05 + i * 0.06, true));
}
function sndBump() { sndTone(120, 0.22, 0.2, { to: 55, glide: 0.16 }); sndNoise(0.18, 0.08, { type: 'lowpass', f0: 500, f1: 150 }); }
function sndLock() { sndTone(1568, 0.035, 0.09, { to: 2093, glide: 0.05 }); }
function sndFirework() {
  sndTone(95, 0.1, 0.5, { to: 42, glide: 0.45 });
  sndNoise(0.9, 0.045, { delay: 0.12, f0: 2600, f1: 900, q: 0.8 });
  sndNoise(0.5, 0.02, { delay: 0.5, type: 'highpass', f0: 5000, f1: 8000 });
}
function sndMiss() { sndNoise(0.2, 0.05, { type: 'lowpass', f0: 700, f1: 200 }); }
function sndFanfare() {
  [587.33, 739.99, 880, 1174.66, 1479.98].forEach((f, i) => sndBellTone(f, 0.1, 1.8, i * 0.13, true));
  sndBellTone(293.66, 0.12, 3, 0.65, true); sndBellTone(440, 0.08, 3, 0.65, true);
}

/* A small original music-box tune in G major: sixteen bars, arpeggios under a simple melody. */
const MUS = {
  beat: 60 / 84 / 2,
  chords: [[55, 62, 67, 71], [52, 59, 64, 67], [48, 55, 60, 64], [50, 57, 62, 66], [55, 62, 67, 71], [47, 54, 59, 62], [48, 55, 60, 64], [50, 57, 62, 66],
    [52, 59, 64, 67], [48, 55, 60, 64], [55, 62, 67, 71], [50, 57, 62, 66], [52, 59, 64, 67], [48, 55, 60, 64], [50, 57, 62, 66], [55, 62, 67, 71]],
  arp: [0, 1, 2, 3, 1, 2, 3, 2],
  mel: [[71, 74, 79, 74], [76, 71, 67, 71], [72, 76, 79, 76], [78, 74, 69, 0], [71, 74, 79, 83], [81, 78, 74, 78], [76, 79, 84, 79], [81, 78, 74, 0],
    [79, 76, 71, 76], [79, 76, 72, 76], [74, 79, 83, 79], [81, 78, 74, 0], [83, 79, 76, 79], [84, 79, 76, 79], [81, 83, 84, 83], [79, 0, 0, 0]]
};
function sndMusic() {
  const ctx = Snd.ctx;
  if (!ctx || !Snd.musicOn) return;
  const now = ctx.currentTime;
  if (Snd.next < now - 0.5) Snd.next = now + 0.1;
  while (Snd.next < now + 0.3) {
    const s = Snd.step, bar = Math.floor(s / 8) % 16, i = s % 8, delay = Math.max(0, Snd.next - now);
    const ch = MUS.chords[bar];
    const a = midiHz(ch[MUS.arp[i]]);
    sndTone(a, 0.03, 1.3, { delay });
    sndTone(a * 2, 0.009, 0.6, { delay });
    if (i === 0) sndTone(midiHz(ch[0] - 12), 0.06, 2.6, { delay, attack: 0.02 });
    if (i % 2 === 0) {
      const m = MUS.mel[bar][i / 2];
      if (m) {
        const f = midiHz(m);
        sndTone(f, 0.05, 2.1, { delay, echo: true });
        sndTone(f * 2, 0.014, 0.9, { delay });
        sndTone(f * 4.01, 0.004, 0.4, { delay });
      }
    }
    Snd.next += MUS.beat;
    Snd.step++;
  }
}
/* --------------------------------------------------------------------------
   10b. Frost: the mischievous flying snowman on his sled of ice
   -------------------------------------------------------------------------- */
const FROST_CFG = { first: 40, gapMin: 45, gapMax: 60, warn: 3, visit: 24, slow: 1.5, freeze: 10, hitR: 3.4, shakeR: 6.5, grab: 0.9, tauntAt: 9.5, throws: 3, scale: 1.1, mid: 2.08, bonus: 1000, hit: 500 };
const frand = mulberry32(0xf057);
const FROST = {
  state: 'away', t: 0, clock: 0, next: FROST_CFG.first, visitT: 0, streak: 0, visits: 0, steals: 0, hits: 0, shakes: 0, escapes: 0, proofs: 0, throws: 0, freezes: 0,
  pos: new T.Vector3(), from: new T.Vector3(), vel: new T.Vector3(), yaw: 0, side: 1,
  root: null, tilt: null, body: null, sled: null, armL: null, armR: null, flakes: null, balls: null, cap: null, aim: null, list: [],
  frozen: null, frozenT: 0, lock: false, grabT: 0, nextGrab: 0, nextThrow: 0, nextFreeze: 0, thrown: 0, threw: false, froze: false, taunted: false, grabWarned: false,
  laughT: 0, laughDur: 1, throwT: -1, jetAcc: 0, trailAcc: 0, tipT: 0, warned: false
};

/* ---- Frost's sounds ---- */
function sndFrostJingle() {
  /* a sneaking little tune: tiptoe notes over a plucked bass */
  [392, 466.16, 523.25, 493.88, 392, 311.13, 392].forEach((f, i) => sndTone(f, 0.07, 0.13, { delay: i * 0.15, type: 'triangle', echo: true }));
  [98, 98, 116.54, 98].forEach((f, i) => sndTone(f, 0.09, 0.16, { delay: i * 0.3, type: 'sine' }));
}
function sndFrostLaugh() {
  for (let i = 0; i < 6; i++) {
    const f = 760 * (1 - i * 0.055);
    sndTone(f, 0.085, 0.1, { delay: i * 0.12, type: 'triangle', to: f * 0.8, glide: 0.09 });
    sndTone(f * 1.5, 0.03, 0.08, { delay: i * 0.12, type: 'sine', to: f * 1.2, glide: 0.08 });
  }
}
function sndFrostThrow() { sndNoise(0.32, 0.07, { f0: 500, f1: 2400, q: 1.2 }); sndTone(300, 0.05, 0.25, { to: 700, glide: 0.2, type: 'triangle' }); }
function sndFrostSplat() { sndTone(170, 0.18, 0.24, { to: 60, glide: 0.2 }); sndNoise(0.28, 0.1, { type: 'lowpass', f0: 2000, f1: 300 }); }
function sndFrostSteal() { [659.25, 622.25, 587.33, 523.25].forEach((f, i) => sndTone(f, 0.09, 0.16, { delay: i * 0.13, type: 'triangle', to: f * 0.94, glide: 0.14 })); }
function sndFrostYelp() { sndTone(520, 0.1, 0.34, { to: 1500, glide: 0.13, type: 'triangle' }); sndTone(1500, 0.06, 0.2, { delay: 0.15, to: 700, glide: 0.18, type: 'triangle' }); }
function sndFrostAway() { sndTone(950, 0.06, 0.55, { to: 280, glide: 0.5, type: 'triangle' }); }
function sndFrostFreeze() { [2093, 2637, 3136, 4186].forEach((f, i) => sndBellTone(f, 0.05, 0.7, i * 0.045, true)); sndNoise(0.4, 0.03, { type: 'highpass', f0: 6000, f1: 10000 }); }
function sndFrostTink() { sndBellTone(2793.8, 0.09, 0.35, 0, true); sndNoise(0.1, 0.04, { type: 'highpass', f0: 5000 }); }
function sndFrostWhoop() { sndTone(260, 0.07, 0.4, { to: 620, glide: 0.36, type: 'triangle' }); }
function sndFrostBonus() { [783.99, 987.77, 1174.66, 1567.98, 1975.53].forEach((f, i) => sndBellTone(f, 0.1, 1.2, i * 0.09, true)); }
function sndFrostPoof() { sndNoise(0.5, 0.12, { type: 'lowpass', f0: 2600, f1: 240 }); sndTone(240, 0.1, 0.3, { to: 90, glide: 0.25 }); }
function fxFrostBurst(x, y, z, n) {
  for (let i = 0; i < n; i++) {
    const a = rr(0, TAU), u = rr(-0.6, 1), s = rr(2, 8);
    FX.sparks.spawn({ x, y, z, vx: Math.cos(a) * s, vy: u * s, vz: Math.sin(a) * s, life: rr(0.4, 0.9), s0: rr(0.2, 0.5), s1: 0.04, drag: 2.0, grav: 2, fadePow: 0.8, r: 1.0, g: 2.0, b: 3.2 });
  }
  FX.sparks.spawn({ x, y, z, life: 0.35, s0: 1.0, s1: 5, a: 1.0, fadePow: 1.5, fadeIn: 0.1, r: 0.8, g: 1.6, b: 2.6 });
}

/* ---- Frost's material: soft snow with a cold subsurface glow and sparkles, plus a flap for the scarf ----
   aFx.x is the emissive strength; aFx.y is 2 on snow, 0 on everything else, and (0, 1] along the scarf tails (how far from the knot). */
const FROST_VERT = /* glsl */`
attribute vec3 aColor;
attribute vec2 aFx;
uniform float uFlap;
uniform float uTime;
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying vec3 vO;
varying vec2 vFx;
void main() {
  #ifdef USE_INSTANCING
    mat4 m = modelMatrix * instanceMatrix;
  #else
    mat4 m = modelMatrix;
  #endif
  vec3 sp = position;
  float kind = aFx.y;
  float w = kind * step(kind, 1.5);
  if (w > 0.0) {
    float ph = uTime * 9.0 - w * 3.4;
    sp.y += sin(ph) * 0.26 * w * uFlap;
    sp.x += cos(ph * 0.83 + 1.0) * 0.12 * w * uFlap;
  }
  vec4 wp = m * vec4(sp, 1.0);
  vW = wp.xyz; vO = position;
  vec3 s2 = vec3(dot(m[0].xyz, m[0].xyz), dot(m[1].xyz, m[1].xyz), dot(m[2].xyz, m[2].xyz));
  vN = normalize(mat3(m) * (normal / s2));
  vColor = aColor;
  vFx = vec2(aFx.x, step(1.5, kind));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const FROST_FRAG = GLSL_COMMON + /* glsl */`
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying vec3 vO;
varying vec2 vFx;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  vec3 np = vO * 1.7;
  vec2 nuv = np.xz + np.y * vec2(0.61, 0.37);
  float brush = texture2D(uNoise, nuv).r * 0.6 + texture2D(uNoise, nuv * 3.1 + 0.31).g * 0.4;
  vec3 albedo = vColor * (0.9 + 0.2 * brush);
  float snow = vFx.y;
  /* the light wraps round the snow, so the shadow side never goes dead */
  float km = (dot(N, uMoonDir) + 0.4) / 1.4;
  float key = smoothstep(0.0, 1.0, km);
  float ks = (dot(N, uSunDir) + 0.55) / 1.55;
  float sun = smoothstep(0.0, 1.0, ks);
  vec3 light = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * 1.15 + uMoonCol * key * 1.25 + uSunCol * sun;
  for (int i = 0; i < 2; i++) {
    vec3 L = uPL[i].xyz - vW;
    float d2 = dot(L, L), r = uPL[i].w;
    float att = clamp(1.0 - d2 / (r * r), 0.0, 1.0);
    light += uPLCol[i] * att * att * smoothstep(-0.3, 0.5, dot(N, L) * inversesqrt(d2 + 1e-3));
  }
  vec3 c = albedo * light;
  /* the creases between the three snowballs sit in soft shadow */
  float c1 = (vO.y - 1.89) / 0.17, c2 = (vO.y - 2.41) / 0.13;
  c *= 1.0 - 0.36 * (exp(-c1 * c1) + exp(-c2 * c2)) * snow;
  float nv = clamp(dot(N, V), 0.0, 1.0);
  /* a soft fill from the viewer, so that he reads as snow against the blue night */
  c += albedo * (0.04 + 0.11 * nv) * snow * vec3(0.86, 0.93, 1.0);
  /* light scattering inside the snow: a faint blue from within, and a cold rim */
  c += vec3(0.1, 0.2, 0.38) * pow(1.0 - nv, 1.6) * snow * (0.5 + 0.5 * (1.0 - key));
  c += (uRimCol + vec3(0.07, 0.14, 0.28)) * pow(1.0 - nv, 3.0) * (0.25 + 0.75 * snow);
  /* crystals that flash as he turns */
  vec2 sc = vO.xy * 26.0 + vO.z * 17.0;
  float sh = hash12(floor(sc));
  float tw = pow(0.5 + 0.5 * sin(uTime * (2.0 + sh * 7.0) + sh * 60.0 + dot(V, vec3(11.0, 7.0, 5.0))), 10.0);
  c += vec3(0.75, 0.9, 1.0) * step(0.9, sh) * tw * 1.1 * snow;
  /* a soft glaze, as if he had been out in the frost */
  c += uMoonCol * pow(max(dot(N, normalize(V + uMoonDir)), 0.0), 40.0) * 0.8;
  c += vColor * vFx.x * uEmissive;
  gl_FragColor = vec4(applyFog(c, vW), 1.0);
}
`;
function frostMaterial() {
  return new T.ShaderMaterial({ uniforms: Object.assign({}, U, { uFlap: { value: 1 } }), vertexShader: FROST_VERT, fragmentShader: FROST_FRAG });
}

/* ---- Frost's parts ---- */
function frostBodyGeo() {
  const b = new GeoBuilder();
  const SNOW = [0.93, 0.96, 1.0], SNOW_FX = [0, 2];
  const COAL = [0.05, 0.05, 0.07], CARROT = lin(0xf08a2a), CARROT_D = lin(0xc8641a);
  const SCARF = lin(0x1f3a7a), SCARF_L = lin(0x3d5fb0), HAT = lin(0x15151a), HAT_L = lin(0x2c2c36), BAND = lin(0x8a1f2a);
  const EYE = lin(0x2aa6ff), SOCKET = lin(0x0a1830), BROW = lin(0x6fb2ee), ICE = lin(0xd8f2ff), HOLLY = lin(0x7fd6c2), BERRY = lin(0xe0343a);
  /* three snowballs, a little squashed so he feels alive */
  b.add(G.sph(0.95, 28, 20), SNOW, M(0, 1.33, 0, 0, 0, 0, 1, 0.9, 1), SNOW_FX);
  b.add(G.sph(0.72, 26, 18), SNOW, M(0, 1.93, 0, 0, 0, 0, 1, 0.9, 1), SNOW_FX);
  b.add(G.sph(0.55, 24, 18), SNOW, M(0, 2.65, 0, 0, 0, 0, 1, 0.91, 1), SNOW_FX);
  /* eyes that glow icy blue, half shut under heavy lids, with frosty brows drawn down toward the nose */
  for (const sx of [-1, 1]) {
    const ry = sx * 0.377;      /* the eyes sit on the curve of the head and look out along it */
    b.add(G.tor(0.135, 0.03, 6, 18), SOCKET, M(sx * 0.2, 2.73, 0.488, 0, ry, 0, 1, 1.12, 1), [0.04, 0]);
    b.add(G.sph(0.13, 14, 10), EYE, M(sx * 0.2, 2.73, 0.455, 0, ry, 0, 0.95, 1.1, 0.6), [2.2, 0]);
    b.add(G.sph(0.045, 8, 6), [1, 1, 1], M(sx * 0.226, 2.72, 0.52, 0, ry, 0, 1, 1, 0.5), [3.0, 0]);
    b.add(G.sph(0.16, 12, 8), SNOW, M(sx * 0.2, 2.83, 0.43, 0, 0, sx * 0.3, 1.05, 0.5, 0.95), SNOW_FX);
    b.add(G.rbox(0.34, 0.085, 0.1, 0.035), BROW, M(sx * 0.22, 2.97, 0.42, 0, sx * 0.25, sx * 0.42), [0.35, 0]);
  }
  /* a crooked carrot nose: one piece, then a second that kinks upward */
  b.add(G.cone(0.1, 0.42, 10), CARROT, M(0, 2.63, 0.72, H + 0.12, 0, 0.1));
  b.add(G.cone(0.062, 0.3, 8), CARROT_D, M(0.03, 2.655, 1.03, H - 0.3, 0.2, 0));
  /* a grin of coal pebbles that curls up at one corner: a cheeky smirk */
  for (let i = 0; i < 7; i++) {
    const u = i / 6 * 2 - 1, x = u * 0.29, y = 2.44 - 0.075 * (1 - u * u) + 0.07 * Math.max(0, u) * Math.max(0, u);
    const z = Math.sqrt(Math.max(0.01, 0.3025 - x * x - ((y - 2.65) / 0.91) * ((y - 2.65) / 0.91)));
    b.add(G.sph(0.058 + (i % 2) * 0.008, 7, 5), COAL, M(x, y, z + 0.01, 0.3, 0, 0.4, 1, 0.85, 0.7), [0.12, 0]);
  }
  b.add(G.sph(0.04, 6, 5), COAL, M(0.345, 2.545, 0.36, 0, 0, 0, 1, 1.5, 0.7), [0.12, 0]);
  for (const y of [1.7, 1.92]) b.add(G.sph(0.075, 8, 6), COAL, M(0, y, Math.sqrt(0.5184 - ((y - 1.93) / 0.9) * ((y - 1.93) / 0.9)) + 0.01, 0, 0, 0, 1, 1, 0.7), [0.1, 0]);
  /* a battered top hat, tilted to one side, with a frozen sprig of holly and icicles on the brim */
  const hat = M(0.05, 3.06, -0.02, -0.1, 0, -0.26);
  const hadd = (geo, color, mm, fx) => b.add(geo, color, hat.clone().multiply(mm), fx);
  hadd(G.cyl(0.66, 0.66, 0.05, 22), HAT, M(0, 0.02, 0, 0, 0, 0, 1, 1, 1.06));
  hadd(G.tor(0.66, 0.035, 6, 22), HAT_L, M(0, 0.045, 0, H, 0, 0, 1, 1.06, 1));
  hadd(G.lathe([[0.0, 0.04], [0.39, 0.04], [0.4, 0.3], [0.43, 0.6], [0.4, 0.74], [0.3, 0.77], [0.0, 0.78]], 20), (x, y, z) => (z < -0.2 && y > 0.35 ? HAT_L : HAT), M(0, 0.04, 0, 0, 0, 0, 0.94, 1, 1.04));
  hadd(G.cyl(0.405, 0.4, 0.13, 20), BAND, M(0, 0.13, 0, 0, 0, 0, 0.94, 1, 1.04), [0.1, 0]);
  hadd(G.rbox(0.2, 0.2, 0.02, 0.01), HAT_L, M(0.22, 0.46, 0.36, 0, 0.5, 0.12));
  for (const [a, r] of [[0.3, 0.2], [1.3, 0.22], [2.4, 0.2]]) hadd(G.sph(0.1, 8, 6), HOLLY, M(-0.3 + Math.cos(a) * r, 0.17 + Math.sin(a) * r * 0.5, 0.34 + Math.cos(a) * 0.05, 0, 0, a, 1.5, 0.22, 0.8), [0.5, 0]);
  for (let i = 0; i < 3; i++) hadd(G.sph(0.05, 8, 6), BERRY, M(-0.3 + (i - 1) * 0.07, 0.17 + (i % 2) * 0.05, 0.4), [0.5, 0]);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + 0.2, h = 0.12 + ((i * 7) % 5) * 0.035;
    hadd(G.cone(0.035, h, 6), ICE, M(Math.cos(a) * 0.63, -h / 2, Math.sin(a) * 0.66, Math.PI, 0, 0), [1.1, 0]);
  }
  /* the scarf: a knitted wrap round the neck, a knot, and two tattered tails that flap behind him */
  b.add(G.tor(0.5, 0.15, 8, 22), (x, y, z) => (Math.floor((Math.atan2(z, x) / TAU + 1) * 14) % 2 ? SCARF : SCARF_L), M(0, 2.2, 0, H, 0, 0, 1, 1, 0.95), [0.06, 0]);
  b.add(G.sph(0.2, 10, 8), SCARF_L, M(-0.34, 2.2, -0.42, 0, 0, 0, 1.2, 0.9, 1), [0.06, 0]);
  const tail = (m, L, w0) => {
    const rows = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8, z = -L * t, w = w0 * (1 - 0.25 * t), y = 0.05 * Math.sin(t * 3);
      rows.push([[-w / 2, y - 0.03, z], [w / 2, y - 0.03, z], [w / 2, y + 0.03, z], [-w / 2, y + 0.03, z]]);
    }
    b.add(loft(rows, { flip: true, capEnd: true }), (x, y, z) => (Math.floor(-z / 0.24) % 2 ? SCARF : SCARF_L), m, (x, y, z) => [0.08, clamp(-z / L, 0.02, 1)]);
    for (let i = -1; i <= 1; i++) b.add(G.cone(0.07, 0.24, 4), SCARF_L, m.clone().multiply(M(i * w0 * 0.3, 0, -L - 0.1, -H, 0, 0, 1, 1, 0.35)), [0.08, 1.0]);
  };
  tail(M(-0.38, 2.2, -0.5, 0.12, 0.3, 0), 1.7, 0.34);
  tail(M(-0.18, 2.12, -0.52, -0.1, -0.15, 0), 1.35, 0.3);
  return b.build();
}
function frostArmGeo(side) {
  const b = new GeoBuilder();
  const TWIG = lin(0x5a3b22), TWIG_D = lin(0x3d2716), MITT = lin(0xd9343a), CUFF = lin(0xf4f1ea), ICE = lin(0xd8f2ff);
  /* the arm hangs from the shoulder; the twig forks twice before the mitten, and icicles hang from it */
  b.add(G.cyl(0.04, 0.055, 1.05, 7), TWIG, M(0, -0.52, 0));
  b.add(G.cyl(0.022, 0.035, 0.36, 5), TWIG_D, M(side * 0.12, -0.62, 0.02, 0, 0, side * 0.9));
  b.add(G.cyl(0.02, 0.03, 0.28, 5), TWIG_D, M(side * -0.1, -0.8, -0.02, 0, 0, side * -0.8));
  b.add(G.tor(0.11, 0.05, 6, 12), CUFF, M(0, -0.98, 0, H, 0, 0));
  b.add(G.sph(0.17, 12, 10), MITT, M(0, -1.14, 0, 0, 0, 0, 1, 1.2, 0.8), [0.1, 0]);
  b.add(G.sph(0.075, 8, 6), MITT, M(side * -0.15, -1.06, 0.03, 0, 0, 0, 1.2, 1, 1), [0.1, 0]);
  for (let i = 0; i < 3; i++) b.add(G.cone(0.028, 0.14 + i * 0.04, 5), ICE, M(side * 0.03, -0.3 - i * 0.25, -0.06, Math.PI, 0, 0), [1.1, 0]);
  return b.build();
}
function frostSledGeo() {
  const b = new GeoBuilder();
  const ICE = lin(0xc4ecff), ICE_D = lin(0x7fc4ee), ICE_L = lin(0xf2fbff);
  for (const sx of [-1, 1]) {
    b.add(G.tube([[sx * 0.62, 0.07, -1.35], [sx * 0.62, 0.07, 0.6], [sx * 0.62, 0.1, 1.05], [sx * 0.62, 0.3, 1.4], [sx * 0.62, 0.62, 1.5], [sx * 0.62, 0.86, 1.36]], 0.075, 28, 7), ICE, M(0, 0, 0), [0.3, 0]);
    b.add(G.sph(0.1, 8, 6), ICE_L, M(sx * 0.62, 0.86, 1.36), [0.45, 0]);
    b.add(G.sph(0.075, 6, 5), ICE, M(sx * 0.62, 0.07, -1.35), [0.3, 0]);
    for (const z of [-0.95, -0.1, 0.7]) b.add(G.cyl(0.05, 0.05, 0.4, 6), ICE_D, M(sx * 0.62, 0.26, z), [0.25, 0]);
  }
  b.add(G.tube([[-0.62, 0.86, 1.36], [0, 0.9, 1.4], [0.62, 0.86, 1.36]], 0.05, 10, 6), ICE_D, M(0, 0, 0), [0.3, 0]);
  for (let i = 0; i < 5; i++) b.add(G.rbox(0.2, 0.07, 2.4, 0.03), i % 2 ? ICE : ICE_L, M(-0.44 + i * 0.22, 0.47, -0.2), [0.3, 0]);
  b.add(G.rbox(1.3, 0.09, 0.1, 0.03), ICE_D, M(0, 0.42, -1.25), [0.3, 0]);
  /* the nozzle of the frost jet at the back */
  b.add(G.cyl(0.16, 0.24, 0.42, 10), ICE_D, M(0, 0.3, -1.5, H, 0, 0), [0.5, 0]);
  b.add(G.cyl(0.13, 0.13, 0.04, 10), lin(0xbfefff), M(0, 0.3, -1.72, H, 0, 0), [2.0, 0]);
  return b.build();
}
function frostFlakeGeo() {
  const b = new GeoBuilder();
  for (let k = 0; k < 3; k++) b.add(G.box(0.3, 0.03, 0.03), lin(0xeaf8ff), M(0, 0, 0, 0, 0, k * Math.PI / 3), [1.0, 0]);
  return b.build();
}
function frostBallGeo() {
  const b = new GeoBuilder();
  b.add(G.ico(0.34, 2), [0.8, 0.88, 1.0], M(0, 0, 0, 0, 0, 0, 1, 0.92, 1), [0.08, 2]);
  return b.build();
}
function frostCapGeo() {
  const b = new GeoBuilder();
  const ICE = lin(0x6fc4ff), ICE_L = lin(0xb8e6ff);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU, r = i ? 0.42 : 0, h = i ? 0.7 + (i % 3) * 0.22 : 1.25;
    b.add(G.cone(0.26 - (i % 2) * 0.06, h, 5), i % 2 ? ICE : ICE_L, M(Math.cos(a) * r, h / 2 - 0.1, Math.sin(a) * r, (i ? 0.35 : 0) * Math.sin(a), a, (i ? 0.35 : 0) * -Math.cos(a)), [0.22, 0]);
  }
  b.add(G.cyl(0.75, 0.85, 0.3, 8), ICE, M(0, 0.05, 0), [0.15, 0]);
  return b.build();
}
function buildFrost(scene) {
  const F = FROST, mat = () => frostMaterial();
  F.root = new T.Group(); F.tilt = new T.Group(); F.body = new T.Group();
  F.root.add(F.tilt); F.tilt.add(F.body);
  F.sled = new T.Mesh(frostSledGeo(), mat()); F.tilt.add(F.sled);
  F.body.add(new T.Mesh(frostBodyGeo(), mat()));
  F.armL = new T.Mesh(frostArmGeo(1), mat()); F.armR = new T.Mesh(frostArmGeo(-1), mat());
  F.armL.position.set(0.6, 2.1, 0.1); F.armR.position.set(-0.6, 2.1, 0.1);
  F.body.add(F.armL, F.armR);
  /* the swirl of snowflakes that never leaves him */
  F.flakes = new T.InstancedMesh(frostFlakeGeo(), mat(), 36);
  F.flakes.instanceMatrix.setUsage(T.DynamicDrawUsage); F.flakes.frustumCulled = false;
  F.body.add(F.flakes);
  F.root.scale.setScalar(FROST_CFG.scale);
  F.root.visible = false;
  scene.add(F.root);
  /* the snowballs he throws */
  F.balls = new T.InstancedMesh(frostBallGeo(), mat(), 4);
  F.balls.instanceMatrix.setUsage(T.DynamicDrawUsage); F.balls.frustumCulled = false; F.balls.visible = false;
  scene.add(F.balls);
  for (let i = 0; i < 4; i++) F.list.push({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, acc: 0 });
  /* the ice that closes over a frozen chimney */
  F.cap = new T.Mesh(frostCapGeo(), mat()); F.cap.visible = false; scene.add(F.cap);
  /* the ring that shows when a present dropped now would hit him */
  F.aim = new T.Mesh(new T.RingGeometry(2.3, 2.52, 64), new T.ShaderMaterial({
    uniforms: { uCol: { value: new T.Color(0.45, 0.85, 1.0) }, uTime: U.uTime },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 uCol; uniform float uTime; varying vec2 vP; void main(){ float r = length(vP); float a = smoothstep(2.3, 2.37, r) * smoothstep(2.52, 2.45, r); float dash = 0.6 + 0.4 * sin(atan(vP.y, vP.x) * 12.0 - uTime * 4.0); gl_FragColor = vec4(uCol * (a * dash * 0.9), 1.0); }',
    transparent: true, depthWrite: false, depthTest: false, blending: T.AdditiveBlending
  }));
  F.aim.renderOrder = 13; F.aim.visible = false; scene.add(F.aim);
  frostReset();
}

/* ---- Frost's behaviour ---- */
const _fa = new T.Vector3(), _fb = new T.Vector3(), _fm = new T.Matrix4(), _fq = new T.Quaternion(), _fe = new T.Euler(), _fs = new T.Vector3();
const _fld = new T.Vector3();
/* how far the sleigh will have travelled in the next t seconds if it keeps its speed and its turn */
function frostLead(t, out) {
  const s = sleigh, n = 6, h = t / n, w = s.turn * (1.25 - 0.3 * s.boostK) * h, vh = Math.hypot(s.vel.x, s.vel.z);
  let x = 0, z = 0, yaw = s.yaw;
  for (let i = 0; i < n; i++) { yaw += w * (i + 0.5); x += Math.sin(yaw) * vh * h; z += Math.cos(yaw) * vh * h; }
  return out.set(x, s.vel.y * t, z);
}
/* where he likes to be: beside the sleigh (on the far side from the camera), right at the sack, or ahead of it, just under the arc of a dropped present */
function frostAnchor(kind, out) {
  const s = sleigh, fl = Math.hypot(s.fwd.x, s.fwd.z) || 1, ux = s.fwd.x / fl, uz = s.fwd.z / fl;
  if (kind === 'taunt') {
    /* he sits exactly where a present dropped now comes down half a second from now, measured from where the sleigh will be by then */
    const t = 0.55, f = (1 - Math.exp(-GAME.PRESENT_DRAG * t)) / GAME.PRESENT_DRAG;
    frostLead(t, _fld);
    return out.set(s.x + s.vel.x * GAME.PRESENT_INHERIT * f - _fld.x, s.y + 0.2 + (s.vel.y * 0.4 - 2.0) * t - 0.5 * GAME.GRAVITY * t * t - _fld.y - FROST_CFG.mid, s.z + s.vel.z * GAME.PRESENT_INHERIT * f - _fld.z);
  }
  if (kind === 'sack') return out.set(s.x - s.fwd.x * 2.6, s.y + 1.2, s.z - s.fwd.z * 2.6);
  return out.set(s.x - uz * 7 + ux * 5, s.y + 2, s.z + ux * 7 + uz * 5);
}
function frostHide() {
  const F = FROST;
  F.root.visible = false; F.aim.visible = false; F.lock = false;
  setDynGlow(0, 0, -9999, 0, 0, 0, 0, 0); setDynGlow(1, 0, -9999, 0, 0, 0, 0, 0); setDynGlow(8, 0, -9999, 0, 0, 0, 0, 0);
}
function frostReset() {
  const F = FROST;
  frostThaw(true);
  F.state = 'away'; F.t = 0; F.clock = 0; F.next = FROST_CFG.first; F.visitT = 0; F.streak = 0; F.visits = 0; F.steals = 0; F.hits = 0; F.shakes = 0; F.escapes = 0; F.proofs = 0; F.throws = 0; F.freezes = 0;
  F.throwT = -1; F.laughT = 0; F.warned = false; F.thrown = 0; F.grabWarned = false;
  for (const b of F.list) b.live = false;
  if (F.balls) { F.balls.count = 0; F.balls.visible = false; }
  if (F.root) frostHide();
}
function frostArrive() {
  const F = FROST, s = sleigh, fl = Math.hypot(s.fwd.x, s.fwd.z) || 1, ux = s.fwd.x / fl, uz = s.fwd.z / fl;
  F.visits++;
  /* he comes back every 45 to 60 seconds, counted from the moment he arrived */
  F.next = F.clock + FROST_CFG.gapMin + frand() * (FROST_CFG.gapMax - FROST_CFG.gapMin);
  F.state = 'warn'; F.t = 0; F.visitT = 0; F.nextThrow = 2.4; F.nextGrab = 17; F.nextFreeze = 5; F.grabT = 0; F.thrown = 0; F.threw = false; F.froze = false; F.taunted = false; F.throwT = -1; F.laughT = 0; F.lock = false;
  F.side = frand() < 0.5 ? 1 : -1;
  F.from.set(s.x + ux * 85 - uz * 62 * F.side, s.y + 15, s.z + uz * 85 + ux * 62 * F.side);
  F.pos.copy(F.from);
  F.yaw = Math.atan2(s.x - F.pos.x, s.z - F.pos.z);
  sndFrostJingle();
  if (!F.warned) { F.warned = true; hudToast('Frost is coming!  Hit him with a present'); }
}
/* why: 'steal' (he got a present), 'shake' (the sleigh boosted him off), 'bored' (he gave up), 'end' (the night is over) */
function frostLeave(why) {
  const F = FROST, s = sleigh;
  if (F.state === 'away' || F.state === 'flee') return;
  if (why === 'steal') F.streak = 0;
  else if (why === 'shake' || why === 'bored') {
    F.streak++; F.escapes++;
    if (F.streak >= 3) { F.streak = 0; F.proofs++; game.score += FROST_CFG.bonus; hudToast('FROST-PROOF!  +' + FROST_CFG.bonus); sndFrostBonus(); }
  }
  F.state = 'flee'; F.t = 0; F.lock = false;
  if (why === 'steal') { F.laughT = F.laughDur = 1.6; sndFrostLaugh(); }
  else if (why === 'shake') sndFrostYelp();
  else if (why === 'bored') sndFrostAway();
  _fa.set(F.pos.x - s.x, 0, F.pos.z - s.z);
  if (_fa.lengthSq() < 1) _fa.set(1, 0, 0);
  _fa.normalize();
  F.vel.set(_fa.x * 0.75 + s.fwd.x * 0.5, 0.45, _fa.z * 0.75 + s.fwd.z * 0.5).normalize().multiplyScalar(46);
}
/* a present hit him: he flails for a moment, then bursts into a puff of snow */
function frostBurst() {
  const F = FROST;
  if (F.state === 'away' || F.state === 'warn' || F.state === 'flee' || F.state === 'burst') return;
  F.state = 'burst'; F.t = 0; F.lock = false; F.hits++;
  game.score += FROST_CFG.hit;
  hudPopup(F.pos.x, F.pos.y + 3.8, F.pos.z, 'GOTCHA!  +' + FROST_CFG.hit, 'ice');
  sndFrostYelp();
}
function frostVanish() {
  const F = FROST, x = F.pos.x, y = F.pos.y + 2.1, z = F.pos.z;
  for (let i = 0; i < 46; i++) {
    const a = rr(0, TAU), u = rr(-0.5, 1), s = rr(2, 9);
    FX.puffs.spawn({ x: x + rr(-0.8, 0.8), y: y + rr(-1, 1), z: z + rr(-0.8, 0.8), vx: Math.cos(a) * s * (1 - Math.abs(u) * 0.5), vy: u * s + 2, vz: Math.sin(a) * s * (1 - Math.abs(u) * 0.5), life: rr(0.9, 1.9), s0: 0.7, s1: rr(2.6, 4.6), drag: 2.2, grav: 1.2, wind: 0.5, a: 0.75, fadeIn: 0.05, fadePow: 1.2, r: FX.lit[0] * 1.5 + 0.5, g: FX.lit[1] * 1.5 + 0.62, b: FX.lit[2] * 1.5 + 0.8 });
  }
  fxFrostBurst(x, y, z, 50);
  sndFrostPoof();
  F.state = 'away'; F.t = 0;
  frostHide();
}
/* the sleigh boosts: if Frost is close, he is shaken off */
function frostShake() {
  const F = FROST, s = sleigh;
  if (F.state === 'away' || F.state === 'warn' || F.state === 'flee' || F.state === 'burst') return;
  /* close means at the sack: a boost while he is still hovering beside the sleigh does nothing */
  if (F.state !== 'grab' && F.pos.distanceTo(_fa.set(s.x, s.y, s.z)) > FROST_CFG.shakeR) return;
  F.shakes++;
  hudPopup(s.x, s.y + 3.2, s.z, 'SHAKEN OFF!', 'ice');
  frostLeave('shake');
}
function frostFreeze(ch) {
  const F = FROST;
  frostThaw(true);
  F.frozen = ch; ch.frozenT = FROST_CFG.freeze; F.frozenT = FROST_CFG.freeze; F.freezes++;
  F.cap.position.set(ch.x, ch.y + 0.15, ch.z); F.cap.visible = true;
  fxFrostBurst(ch.x, ch.y + 0.6, ch.z, 26);
  sndFrostFreeze();
  hudPopup(ch.x, ch.y + 1.8, ch.z, 'FROZEN!', 'ice');
}
function frostThaw(quiet) {
  const F = FROST, ch = F.frozen;
  if (!ch) return;
  ch.frozenT = 0; F.frozen = null; F.frozenT = 0; F.cap.visible = false;
  setDynGlow(9, 0, -9999, 0, 0, 0, 0, 0);
  if (!quiet) fxSnowPuff(ch.x, ch.y + 0.4, ch.z, 8, 0.6);
}
/* a chimney near the sleigh that has not had its present yet */
function frostPickChimney() {
  const s = sleigh, near = [];
  for (const ch of CHIMNEYS) {
    if (ch.delivered || ch.frozenT > 0) continue;
    const d = Math.hypot(ch.x - s.x, ch.z - s.z);
    if (d < 120) near.push([d, ch]);
  }
  if (!near.length) return null;
  near.sort((a, b) => a[0] - b[0]);
  return near[Math.floor(frand() * Math.min(5, near.length))][1];
}
function frostThrow() {
  const F = FROST, s = sleigh;
  let b = null;
  for (const o of F.list) if (!o.live) { b = o; break; }
  if (!b) return;
  const hx = F.pos.x, hy = F.pos.y + 2.6, hz = F.pos.z, v = 36, vx = s.vel.x, vy = s.vel.y, vz = s.vel.z;
  const dx = s.x - hx, dy = s.y + 1.0 - hy, dz = s.z - hz;
  /* where the sleigh will be when the snowball gets there */
  const a = vx * vx + vy * vy + vz * vz - v * v, bq = 2 * (dx * vx + dy * vy + dz * vz), c = dx * dx + dy * dy + dz * dz;
  let t = (-bq - Math.sqrt(Math.max(0, bq * bq - 4 * a * c))) / (2 * a);
  if (!(t > 0.2 && t < 4)) t = 1.2;
  /* half the time he misses on purpose, so a steady hand is never punished */
  const miss = frand() < 0.5 ? 4.6 : 1.3, ma = frand() * TAU;
  const ax = s.x + vx * t + Math.cos(ma) * miss, ay = s.y + 1.0 + vy * t + (frand() - 0.5) * 1.5, az = s.z + vz * t + Math.sin(ma) * miss;
  b.live = true; b.age = 0; b.acc = 0; b.x = hx; b.y = hy; b.z = hz;
  b.vx = (ax - hx) / t; b.vy = (ay - hy) / t; b.vz = (az - hz) / t;
  F.throws++; F.thrown++;
  sndFrostThrow();
}
/* would a present dropped right now, with no chimney locked, hit him? (he keeps pace with the sleigh) */
function frostWouldHit(at) {
  const s = sleigh, o = _pd, R = FROST_CFG.hitR - 1.4;      /* the ring shows only when the hit is all but certain */
  launchPresent(o, s);
  /* he keeps pace with the sleigh, so he is followed along the arc the sleigh is flying, from where he is heading (at) */
  const vh = Math.hypot(s.vel.x, s.vel.z), w = s.turn * (1.25 - 0.3 * s.boostK) / 120;
  let fx = at.x, fy = at.y + FROST_CFG.mid, fz = at.z, yaw = s.yaw;
  for (let i = 0; i < 96; i++) {
    stepPresent(o, 1 / 60);
    yaw += w; fx += Math.sin(yaw) * vh / 60; fz += Math.cos(yaw) * vh / 60; fy += s.vel.y / 60; yaw += w;
    const dx = o.x - fx, dy = o.y - fy, dz = o.z - fz;
    if (dx * dx + dy * dy + dz * dz < R * R) return true;
  }
  return false;
}
function frostBalls(dt) {
  const F = FROST, s = sleigh;
  let n = 0, first = null;
  for (const b of F.list) {
    if (!b.live) continue;
    if (!first) first = b;
    b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    b.acc += dt * 40;
    while (b.acc >= 1) { b.acc -= 1; FX.sparks.spawn({ x: b.x + rr(-0.2, 0.2), y: b.y + rr(-0.2, 0.2), z: b.z + rr(-0.2, 0.2), vx: rr(-0.6, 0.6), vy: rr(-0.6, 0.6), vz: rr(-0.6, 0.6), life: rr(0.3, 0.6), s0: rr(0.2, 0.4), s1: 0.04, drag: 1, fadePow: 0.9, r: 1.2, g: 2.0, b: 3.0 }); }
    const dx = b.x - s.x, dy = b.y - (s.y + 1.0), dz = b.z - s.z;
    let gone = b.age > 4 || b.y < groundFast(b.x, b.z) + 0.3;
    if (!gone && dx * dx + dy * dy + dz * dz < 2.7 * 2.7) {
      gone = true;
      s.slowT = FROST_CFG.slow;      /* a fresh second and a half, never more */
      fxFrostBurst(b.x, b.y, b.z, 22); sndFrostSplat(); CAM.shake = 0.3;
    }
    if (gone) { b.live = false; fxSnowPuff(b.x, b.y, b.z, 6, 0.6); continue; }
    _fm.compose(_fb.set(b.x, b.y, b.z), _fq.setFromEuler(_fe.set(b.age * 5, b.age * 3, 0)), _fs.setScalar(1));
    F.balls.setMatrixAt(n++, _fm);
  }
  F.balls.count = n; F.balls.visible = n > 0;
  if (n > 0) { F.balls.instanceMatrix.needsUpdate = true; setDynGlow(8, first.x, first.y, first.z, 1.9, 0.16, 0.36, 0.62); }
  else setDynGlow(8, 0, -9999, 0, 0, 0, 0, 0);
}
function frostUpdate(dt) {
  const F = FROST, s = sleigh, playing = game.mode === 'play';
  frostBalls(dt);
  if (F.frozenT > 0) { F.frozenT -= dt; if (F.frozenT <= 0) frostThaw(false); }
  if (F.frozen) setDynGlow(9, F.frozen.x, F.frozen.y + 1.0, F.frozen.z, 3.6 + Math.sin(game.t * 6) * 0.3, 0.1, 0.28, 0.55);
  if (playing) F.clock += dt;      /* his clock is play time: it stops while the game is paused, and runs on while he is about */
  if (F.state === 'away') {
    if (playing && F.clock >= F.next && !game.allDone) frostArrive();
    if (F.state === 'away') { frostHide(); return; }
  } else if (!playing && F.state !== 'flee' && F.state !== 'burst') frostLeave('end');
  F.t += dt;
  _fb.copy(F.pos);
  let st = 0, lean = 0, face = Math.atan2(s.x - F.pos.x, s.z - F.pos.z), spin = 0, flail = false;
  let lRx = 0, lRz = 1.75, rRx = 0, rRz = -1.75;
  if (F.state === 'warn') {
    F.pos.copy(F.from);
    if (F.t >= FROST_CFG.warn) { F.state = 'enter'; F.t = 0; F.laughT = F.laughDur = 1.4; sndFrostLaugh(); }
    frostHide();
    return;
  }
  if (F.state === 'enter') {
    const u = sat(F.t / 3.2), e = u * u * (3 - 2 * u);
    frostAnchor('side', _fa);
    F.pos.lerpVectors(F.from, _fa, e); F.pos.y += Math.sin(u * Math.PI) * 9;
    if (u >= 1) { F.state = 'hover'; F.t = 0; }
  } else if (F.state === 'hover') {
    F.visitT += dt;
    frostAnchor('side', _fa);
    F.pos.addScaledVector(s.vel, dt);      /* he keeps pace with the sleigh, so he stays exactly where the anchor puts him */
    F.pos.lerp(_fa, 1 - Math.exp(-2.6 * dt));
    if (F.throwT < 0 && F.thrown < FROST_CFG.throws && F.visitT >= F.nextThrow) { F.throwT = 0; F.threw = false; }
    if (F.throwT < 0 && !F.froze && F.visitT >= F.nextFreeze) {
      const ch = frostPickChimney();
      if (ch) {
        /* a bolt of frost from his hand to the chimney */
        for (let i = 0; i <= 14; i++) { const k = i / 14; FX.sparks.spawn({ x: lerp(F.pos.x, ch.x, k) + rr(-0.3, 0.3), y: lerp(F.pos.y + 2, ch.y + 0.6, k) + rr(-0.3, 0.3), z: lerp(F.pos.z, ch.z, k) + rr(-0.3, 0.3), vx: rr(-0.5, 0.5), vy: rr(-0.5, 0.5), vz: rr(-0.5, 0.5), life: rr(0.35, 0.7), s0: rr(0.3, 0.6), s1: 0.05, drag: 1, fadePow: 0.9, r: 0.9, g: 1.9, b: 3.2 }); }
        frostFreeze(ch); F.froze = true;
      } else F.nextFreeze = F.visitT + 3;
    }
    if (F.throwT < 0 && F.thrown >= 1 && !F.taunted && F.visitT >= FROST_CFG.tauntAt) { F.state = 'taunt'; F.t = 0; F.taunted = true; F.laughT = F.laughDur = 1.2; sndFrostLaugh(); }
    else if (F.throwT < 0 && F.taunted && F.visitT >= F.nextGrab) { F.state = 'grab'; F.t = 0; F.grabT = 0; sndFrostWhoop(); if (!F.grabWarned) { F.grabWarned = true; hudToast(TOUCH.on ? 'He is at the sack!  Boost!' : 'He is at the sack!  Shift!'); } }
    if (F.visitT >= FROST_CFG.visit) frostLeave('bored');
  } else if (F.state === 'grab') {
    F.visitT += dt;
    frostAnchor('sack', _fa);
    F.pos.addScaledVector(s.vel, dt);
    F.pos.lerp(_fa, 1 - Math.exp(-3.4 * dt));
    lean = 0.35; lRx = rRx = -1.4;
    if (F.pos.distanceTo(_fa) < 3.3) F.grabT += dt; else F.grabT = Math.max(0, F.grabT - dt);
    if (F.grabT >= FROST_CFG.grab) {
      if (game.presents > 0 && !game.allDone) { game.presents--; F.steals++; hudPopup(s.x, s.y + 3.2, s.z, 'STOLEN!', 'bad'); sndFrostSteal(); }
      else hudPopup(s.x, s.y + 3.2, s.z, 'EMPTY SACK!', 'bad');
      frostLeave('steal');
    } else if (F.t > 4.2 || F.visitT >= FROST_CFG.visit) { F.state = 'hover'; F.t = 0; F.nextGrab = F.visitT + 6; if (F.visitT >= FROST_CFG.visit) frostLeave('bored'); }
  } else if (F.state === 'taunt') {
    F.visitT += dt;
    frostAnchor('taunt', _fa);
    F.pos.addScaledVector(s.vel, dt);
    F.pos.lerp(_fa, 1 - Math.exp(-9 * dt));
    /* the ring round him shows only while a plain drop would land on him, and no chimney has the present instead */
    F.lock = !AIM.lock && F.t > 0.9 && frostWouldHit(_fa);
    lRz = 2.4 + Math.sin(game.t * 9) * 0.4; rRz = -2.4 - Math.sin(game.t * 9 + 1.5) * 0.4;
    if (F.t > 4.6 || F.visitT >= FROST_CFG.visit) { F.state = 'hover'; F.t = 0; F.lock = false; F.nextGrab = F.visitT + 2.8; F.nextThrow = F.visitT + 0.5; if (F.visitT >= FROST_CFG.visit) frostLeave('bored'); }
  } else if (F.state === 'flee') {
    F.pos.addScaledVector(F.vel, dt);
    face = Math.atan2(F.vel.x, F.vel.z);
    lRz = 2.2; rRz = -2.2;
    if (F.t > 2.6) { F.state = 'away'; F.t = 0; frostHide(); return; }
  } else if (F.state === 'burst') {
    flail = true;
    if (F.t >= 0.55) { frostVanish(); return; }
  }
  /* the throw: he winds up (squash), lets fly (stretch), then settles */
  if (F.throwT >= 0) {
    F.throwT += dt;
    if (F.throwT < 0.42) { const u = sat(F.throwT / 0.3); st = -u; rRx = 1.3 * u; rRz = -1.5; }
    else {
      if (!F.threw) { F.threw = true; frostThrow(); F.nextThrow = F.visitT + 4.5 + frand() * 1.5; }
      st = Math.max(0, 1 - (F.throwT - 0.42) / 0.4); rRx = -1.7 * st; rRz = -1.5;
    }
    if (F.throwT > 0.85) F.throwT = -1;
  }
  if (F.laughT > 0) {
    F.laughT -= dt;
    const k = 1 - Math.max(0, F.laughT) / F.laughDur;
    spin = k * k * TAU * 2;
    lRz = 2.1; rRz = -2.1;
  }
  if (flail) {
    lRz = 1.8 + Math.sin(game.t * 38) * 1.1; rRz = -1.8 - Math.sin(game.t * 38 + 1) * 1.1;
    lRx = Math.sin(game.t * 31) * 1.0; rRx = Math.sin(game.t * 29 + 2) * 1.0;
    spin = F.t * 14;
  }
  /* he never flies through the houses, and never under the snow */
  _c.set(F.pos.x, F.pos.y + 1.6, F.pos.z); _push.set(0, 0, 0);
  collideSphere(_c, 1.7, _push);
  F.pos.add(_push);
  const g = groundFast(F.pos.x, F.pos.z) + 2.2;
  if (F.pos.y < g) F.pos.y = g;
  if (dt > 0) F.vel.subVectors(F.pos, _fb).divideScalar(dt);
  F.yaw += angDiff(F.yaw, face) * (1 - Math.exp(-5 * dt));
  /* pose */
  const t = game.t, vis = F.state !== 'burst' || F.t < 0.5;
  F.root.visible = vis;
  F.root.position.copy(F.pos);
  F.root.rotation.y = F.yaw + spin;
  F.tilt.position.y = Math.sin(t * 2.3) * 0.25;
  F.tilt.rotation.z = Math.sin(t * 1.7) * 0.09 + (flail ? Math.sin(t * 30) * 0.3 : 0);
  F.tilt.rotation.x = Math.sin(t * 1.3 + 1) * 0.06 + lean;
  F.body.scale.set(1 - 0.1 * st, 1 + 0.2 * st, 1 - 0.1 * st);
  F.armL.rotation.set(lRx + Math.sin(t * 2.1) * 0.12, 0, lRz + Math.sin(t * 3.1) * 0.22);
  F.armR.rotation.set(rRx + Math.sin(t * 2.3 + 1) * 0.12, 0, rRz - Math.sin(t * 3.1 + 1.3) * 0.22);
  for (let i = 0; i < 36; i++) {
    const a = i * 2.39996 + t * (0.9 + (i % 5) * 0.16) * (i % 2 ? 1 : -1), r = 1.9 + (i % 7) * 0.16, h = 0.4 + (i % 9) * 0.33 + Math.sin(t * 2 + i) * 0.15;
    _fm.compose(_fb.set(Math.cos(a) * r, h, Math.sin(a) * r), _fq.setFromEuler(_fe.set(t * 2 + i, t * 1.3 + i, i)), _fs.setScalar(0.5 + 0.2 * Math.sin(t * 3 + i * 1.7)));
    F.flakes.setMatrixAt(i, _fm);
  }
  F.flakes.instanceMatrix.needsUpdate = true;
  /* the frost jet behind the sled, and the glitter he leaves in the air */
  const sy = Math.sin(F.yaw), cy = Math.cos(F.yaw), jx = F.pos.x - sy * 1.3, jy = F.pos.y + 0.3, jz = F.pos.z - cy * 1.3;
  F.jetAcc += dt * 60;
  while (F.jetAcc >= 1) {
    F.jetAcc -= 1;
    FX.sparks.spawn({ x: jx + rr(-0.1, 0.1), y: jy + rr(-0.1, 0.1), z: jz + rr(-0.1, 0.1), vx: F.vel.x * 0.45 - sy * rr(4, 9) + rr(-1.2, 1.2), vy: rr(-1.4, 1.4), vz: F.vel.z * 0.45 - cy * rr(4, 9) + rr(-1.2, 1.2), life: rr(0.3, 0.6), s0: rr(0.3, 0.6), s1: 0.05, drag: 1.4, fadePow: 0.9, r: 0.35, g: 1.1, b: 2.2 });
  }
  F.trailAcc += dt * 28;
  while (F.trailAcc >= 1) {
    F.trailAcc -= 1;
    /* the glitter he leaves hangs in the air behind him, clear of his face */
    FX.sparks.spawn({ x: F.pos.x - sy * 1.5 + rr(-0.7, 0.7), y: F.pos.y + rr(0, 2.4), z: F.pos.z - cy * 1.5 + rr(-0.7, 0.7), vx: F.vel.x * 0.12 + rr(-0.8, 0.8), vy: rr(-0.6, 0.5), vz: F.vel.z * 0.12 + rr(-0.8, 0.8), life: rr(0.9, 1.8), s0: rr(0.1, 0.22), s1: 0.03, drag: 0.8, grav: 0.3, fadeIn: 0.06, fadePow: 1.0, r: 0.6, g: 1.2, b: 2.0 });
  }
  setDynGlow(0, F.pos.x, F.pos.y + FROST_CFG.mid, F.pos.z, 6, 0.05, 0.14, 0.3);
  setDynGlow(1, jx, jy, jz, 2.2, 0.2, 0.55, 1.0);
  F.aim.visible = F.lock;
  if (F.lock) {
    F.aim.position.set(F.pos.x, F.pos.y + FROST_CFG.mid, F.pos.z);
    F.aim.lookAt(camera.position);
    F.aim.scale.setScalar(1 + 0.06 * Math.sin(t * 9));
  }
}
/* the frost on the edges of the screen, and the arrow that warns where he is coming from */
function frostHud() {
  const F = FROST, k = sat(sleigh.slowT / 0.45);
  if (HUD.last.frost !== k) { HUD.last.frost = k; HUD.el.frost.style.opacity = k.toFixed(2); }
  let show = game.mode === 'play' && F.state !== 'away' && F.state !== 'burst';
  let ax = 0, ay = 0;
  if (show) {
    _hv.copy(F.pos).project(camera);
    const behind = _hv.z > 1;
    ax = behind ? -_hv.x : _hv.x; ay = behind ? -_hv.y : _hv.y;
    /* while he is still far off the arrow points to where he is coming from, even when that spot is inside the picture */
    const far = F.state === 'warn' || (F.state === 'enter' && F.pos.distanceTo(sleigh) > 45);
    if (!behind && !far && Math.abs(ax) < 0.9 && Math.abs(ay) < 0.86) show = false;
  }
  if (show !== HUD.last.warn) { HUD.last.warn = show; HUD.el.warn.classList.toggle('on', show); }
  if (show) {
    const a = Math.atan2(-ay, ax), w = view.w, h = view.h, mx = w / 2 - 58;
    const c = Math.cos(a), sn = Math.sin(a);
    /* the arrow rides on a rectangle that stays clear of the score, the clock and the touch buttons */
    const q = Math.min(mx / Math.max(1e-4, Math.abs(c)), (sn < 0 ? h / 2 - Math.max(96, h * 0.24) : h / 2 - Math.max(84, h * 0.12)) / Math.max(1e-4, Math.abs(sn)));
    HUD.el.warn.style.transform = 'translate(' + (w / 2 + c * q).toFixed(1) + 'px,' + (h / 2 + sn * q).toFixed(1) + 'px) rotate(' + a.toFixed(3) + 'rad)';
  }
}
/* speed: 0..1, boost: 0..1, flying: whether the sleigh is under way */
function sndUpdate(dt, speed, boost, flying) {
  const ctx = Snd.ctx;
  if (!ctx) return;
  const t = ctx.currentTime;
  Snd.windGain.gain.setTargetAtTime(flying ? 0.035 + speed * 0.035 + boost * 0.07 : 0.02, t, 0.3);
  Snd.windFilter.frequency.setTargetAtTime(380 + speed * 500 + boost * 700, t, 0.3);
  if (flying) {
    Snd.jingleT -= dt;
    if (Snd.jingleT <= 0) {
      Snd.jingleT = 0.2 + (1 - speed) * 0.1;
      const base = [2637, 3136, 3520, 4186, 4699];
      for (let i = 0; i < 3; i++) sndTone(base[(Math.random() * base.length) | 0] * (0.98 + Math.random() * 0.04), 0.014 + speed * 0.012, 0.11, { delay: i * 0.03 + Math.random() * 0.02 });
    }
  }
  sndMusic();
}

/* --------------------------------------------------------------------------
   11. The game: input, flight, collisions, presents, bells, score and time
   -------------------------------------------------------------------------- */
/* The flight starts just north of the town, already heading for it: the church, the square and the houses with
   their chimneys and lights are in view from the first second. */
const START = { x: 44, y: 31, z: -186, yaw: 0, routeYaw: 0 };
{ const t = route.curve.getTangentAt(0); START.routeYaw = Math.atan2(t.x, t.z); START.yaw = START.routeYaw - 0.42; }
const CAPTURE = 2.5;          // how close to a chimney mouth a present must fall to go in
const LOCK_R = 1.6;           // the ring turns gold only when the present is certain to land (well inside CAPTURE)
const ASSIST_CONE = 0.9;      // how far off the flight path (tan of the angle) a chimney may be and still be thrown at
const ASSIST_LEAD = 6;        // metres ahead of the sleigh the present must come down, so the burst is always in view
const ASSIST_REACH = 2.6;     // the toss may be up to this many times the sleigh's speed
const ASSIST_MIN_T = 0.4;     // seconds of fall the assist needs before it will lock on
const COMBO_WINDOW = 9;       // seconds a combo stays alive
const SUN_YAW = Math.atan2(0.935, 0.345);
const groundFast = (x, z) => Math.max(terrainHeightFast(x, z), 0);

const sleigh = {
  x: START.x, y: START.y, z: START.z, yaw: START.yaw, pitch: 0, roll: 0, speed: 0, turn: 0, climb: 0, bob: 0,
  boostT: 0, boostCd: 0, boostK: 0, bumpT: 0, dropCd: 0, brushT: 0, scrapeT: 0, slowT: 0,
  fwd: new T.Vector3(0, 0, 1), vel: new T.Vector3()
};
const game = {
  mode: 'title', modeT: 0, t: 0, time: GAME.DURATION, dawn: 0, score: 0, presents: 0, bells: 0, combo: 0, bestCombo: 0, comboT: 0,
  camMode: 0, paused: false, allDone: false, bonus: 0, flashT: 0, flashX: 0, flashY: 0, flashZ: 0, hintT: 0,
  wantDrop: false, wantBoost: false, auto: null, input: { turn: 0, pitch: 0 }
};

/* ---- Input ----------------------------------------------------------------------- */
const keys = Object.create(null);
const KEYMAP = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  Space: 'drop', ShiftLeft: 'boost', ShiftRight: 'boost'
};
function onConfirm() {
  if (game.mode === 'title') startGame();
  else if (game.mode === 'end' && game.modeT > 1.2) restart();
}
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = KEYMAP[e.code];
  if (k) {
    e.preventDefault();
    if (e.repeat) return;
    keys[k] = true;
    if (k === 'drop') { if (game.mode === 'title') { sndInit(); onConfirm(); } else game.wantDrop = true; }   /* a key press is a gesture too */
    if (k === 'boost') game.wantBoost = true;
    return;
  }
  if (e.repeat) return;
  if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); sndInit(); onConfirm(); }
  else if (e.code === 'KeyC') cycleCam();
  else if (e.code === 'KeyR') { if (game.mode !== 'title') restart(); }
  else if (e.code === 'KeyM') { sndMute(!Snd.muted); hudToast(Snd.muted ? 'Sound off' : 'Sound on'); }
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
});
window.addEventListener('keyup', (e) => { const k = KEYMAP[e.code]; if (k) { keys[k] = false; e.preventDefault(); } });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
window.addEventListener('pointerdown', () => { if (game.mode === 'title' && !touchPortrait()) onConfirm(); });
/* a tap, a click or the end of a touch is what browsers accept as the gesture that may start sound */
for (const ev of ['pointerup', 'touchend', 'click']) window.addEventListener(ev, sndWake, true);

/* ---- Touch controls: a joystick on the left, DROP and BOOST on the right, optional tilt steering ---- */
const TOUCH = { on: false, id: -1, turn: 0, pitch: 0, tilt: false, cal: false, x0: 0, tiltTurn: 0 };
const PORTRAIT = window.matchMedia ? window.matchMedia('(orientation: portrait) and (pointer: coarse)') : null;
const touchPortrait = () => !!(PORTRAIT && PORTRAIT.matches);
function setTouch(on) {
  if (TOUCH.on === on) return;
  TOUCH.on = on;
  document.body.classList.toggle('touch', on);
  if (!on) { TOUCH.turn = 0; TOUCH.pitch = 0; TOUCH.tiltTurn = 0; }
}
function tiltSet(on) {
  const b = document.getElementById('btnTilt');
  const mark = (v) => { TOUCH.tilt = v; TOUCH.cal = false; if (!v) TOUCH.tiltTurn = 0; if (b) b.setAttribute('aria-pressed', String(v)); };
  if (!on) { mark(false); return; }
  const D = window.DeviceOrientationEvent;
  if (!D) { hudToast('Tilt is not available here'); return; }
  /* iPhones ask for permission, and only from inside the tap itself */
  if (typeof D.requestPermission === 'function') {
    D.requestPermission().then((r) => { if (r === 'granted') { mark(true); hudToast('Tilt steering on'); } else hudToast('Tilt permission was declined'); }).catch(() => hudToast('Tilt is not available here'));
  } else { mark(true); hudToast('Tilt steering on'); }
}
function touchInit() {
  const $ = (id) => document.getElementById(id);
  const zone = $('stickZone'), stick = $('stick'), knob = $('knob');
  if (!zone || !stick || !knob) return;
  const move = (e) => {
    const r = stick.getBoundingClientRect(), R = r.width / 2;
    let dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
    /* a small dead zone in the middle, then a straight ramp out to the rim; pushing the stick up climbs */
    const m = Math.min(1, d / R), k = d > 0 ? (m < 0.14 ? 0 : (m - 0.14) / 0.86) / d : 0;
    TOUCH.turn = -dx * k; TOUCH.pitch = -dy * k;
  };
  const end = (e) => {
    if (e.pointerId !== TOUCH.id) return;
    TOUCH.id = -1; TOUCH.turn = 0; TOUCH.pitch = 0;
    knob.style.transform = '';
  };
  zone.addEventListener('pointerdown', (e) => {
    if (TOUCH.id !== -1) return;
    TOUCH.id = e.pointerId;
    if (zone.setPointerCapture) { try { zone.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } }
    move(e);
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === TOUCH.id) { move(e); e.preventDefault(); } });
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  zone.addEventListener('lostpointercapture', end);
  const hold = (el, fn) => {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      el.classList.add('down');
      if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } }
      fn();
    });
    const up = () => el.classList.remove('down');
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  };
  hold($('btnDrop'), () => { if (game.mode === 'title') onConfirm(); else game.wantDrop = true; });
  hold($('btnBoost'), () => { game.wantBoost = true; });
  const tb = $('btnTilt');
  if (tb) tb.addEventListener('click', () => tiltSet(!TOUCH.tilt));
  window.addEventListener('deviceorientation', (e) => {
    if (!TOUCH.tilt || e.beta === null || e.gamma === null) return;
    const a = screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : (typeof window.orientation === 'number' ? window.orientation : 0);
    /* the phone's own axes turn with the screen: take the tilt along the screen's left-to-right axis */
    const x = a === 90 ? e.beta : (a === -90 || a === 270) ? -e.beta : a === 180 ? -e.gamma : e.gamma;
    if (!TOUCH.cal) { TOUCH.x0 = x; TOUCH.cal = true; }
    const d = x - TOUCH.x0;
    TOUCH.tiltTurn = Math.abs(d) < 2.5 ? 0 : clamp(-(d - Math.sign(d) * 2.5) / 17, -1, 1);
  });
  window.addEventListener('orientationchange', () => { TOUCH.cal = false; });
  /* a phone or tablet: the controls are there from the start; a touchscreen laptop: from the first touch */
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) setTouch(true);
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') setTouch(true); }, true);
}
function readInput() {
  const a = game.auto;
  const turn = (keys.left ? 1 : 0) - (keys.right ? 1 : 0) + TOUCH.turn + TOUCH.tiltTurn;
  const pitch = (keys.up ? 1 : 0) - (keys.down ? 1 : 0) + TOUCH.pitch;
  game.input.turn = a && a.turn !== undefined ? a.turn : clamp(turn, -1, 1);
  game.input.pitch = a && a.pitch !== undefined ? a.pitch : clamp(pitch, -1, 1);
}

/* ---- Run control ------------------------------------------------------------------ */
function setMode(m) {
  game.mode = m;
  game.modeT = 0;
  syncBody();
  if (m === 'title') { showTitle(true); showHud(false); showEnd(false); }
  else if (m === 'intro') { showTitle(false); showHud(true); }
  else if (m === 'play') { showTitle(false); showHud(true); showEnd(false); }
  else if (m === 'sunrise') { showTitle(false); }
  else if (m === 'end') { showEnd(true); showHud(false); }
}
function resetRun() {
  const s = sleigh;
  s.x = START.x; s.y = START.y; s.z = START.z; s.yaw = START.yaw; s.pitch = 0; s.roll = 0; s.speed = 0; s.turn = 0; s.climb = 0;
  s.boostT = 0; s.boostCd = 0; s.boostK = 0; s.bumpT = 0; s.dropCd = 0; s.slowT = 0;
  game.time = GAME.DURATION; game.dawn = 0; game.score = 0; game.presents = 0; game.bells = 0; game.combo = 0; game.bestCombo = 0; game.comboT = 0;
  game.allDone = false; game.bonus = 0; game.flashT = 0; game.hintT = 0; game.wantDrop = false; game.wantBoost = false;
  for (const ch of CHIMNEYS) ch.delivered = false;
  bellsReset();
  frostReset();
  fxClear();
  for (const p of PRESENTS.list) p.live = false;
  camSnap();
  applyDawn(0);
}
function startGame() { resetRun(); setMode('intro'); }
function restart() { resetRun(); setMode('play'); fadeIn(); }
/* The page shows the touch controls on a touch device, and only while a flight is on. */
function syncBody() { document.body.classList.toggle('playing', (game.mode === 'intro' || game.mode === 'play') && !game.paused); }
function togglePause() {
  if (game.mode !== 'play' && game.mode !== 'intro') return;
  game.paused = !game.paused;
  showPause(game.paused);
  syncBody();
  if (Snd.ctx) { if (game.paused) Snd.ctx.suspend(); else Snd.ctx.resume(); }
}

/* ---- Collisions ------------------------------------------------------------------- */
const COL_GRID = { map: new Map() };
function colGridBuild() {
  for (const c of COLLIDERS) {
    if (c.dynamic) continue;
    const R = (c.type === 'box' ? Math.hypot(c.hx, c.hz) : c.r) + 4;
    for (let i = Math.floor((c.x - R) / 24); i <= Math.floor((c.x + R) / 24); i++) {
      for (let j = Math.floor((c.z - R) / 24); j <= Math.floor((c.z + R) / 24); j++) {
        const k = gridKey(i, j);
        let a = COL_GRID.map.get(k);
        if (!a) { a = []; COL_GRID.map.set(k, a); }
        a.push(c);
      }
    }
  }
}
function pushBox(b, c, r, push) {
  const dx = c.x - b.x, dz = c.z - b.z, cs = Math.cos(b.rot), sn = Math.sin(b.rot);
  const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs, ly = c.y - b.y;
  const ex = lx - clamp(lx, -b.hx, b.hx), ey = ly - clamp(ly, -b.hy, b.hy), ez = lz - clamp(lz, -b.hz, b.hz);
  const d2 = ex * ex + ey * ey + ez * ez;
  if (d2 >= r * r) return false;
  let ox = 0, oy = 0, oz = 0;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2), k = (r - d) / d;
    ox = ex * k; oy = ey * k; oz = ez * k;
  } else {
    const px = b.hx - Math.abs(lx), py = b.hy - Math.abs(ly), pz = b.hz - Math.abs(lz);
    if (py <= px && py <= pz) oy = (ly >= 0 ? 1 : -1) * (py + r);
    else if (px <= pz) ox = (lx >= 0 ? 1 : -1) * (px + r);
    else oz = (lz >= 0 ? 1 : -1) * (pz + r);
  }
  push.x += ox * cs + oz * sn; push.z += -ox * sn + oz * cs; push.y += oy;
  return true;
}
function pushCyl(b, c, r, push) {
  if (c.y - r > b.y1 || c.y + r < b.y0) return false;
  const dx = c.x - b.x, dz = c.z - b.z, d = Math.hypot(dx, dz), R = b.r + r;
  if (d >= R) return false;
  if (c.y > b.y1) { push.y += b.y1 + r - c.y; return true; }
  if (d < 1e-3) push.x += R;
  else { const k = (R - d) / d; push.x += dx * k; push.z += dz * k; }
  return true;
}
/* Adds to "push" the smallest displacement that frees a sphere from the scenery. */
function collideSphere(c, r, push) {
  const list = COL_GRID.map.get(gridKey(Math.floor(c.x / 24), Math.floor(c.z / 24)));
  if (list) for (const b of list) { if (b.type === 'box') pushBox(b, c, r, push); else pushCyl(b, c, r, push); }
  for (const car of TRAIN.cars) pushBox(car.col, c, r, push);
  const tl = TREE_GRID.map.get(gridKey(Math.floor(c.x / 12), Math.floor(c.z / 12)));
  if (tl) {
    for (const t of tl) {
      const dx = c.x - t.x, dz = c.z - t.z, d = Math.hypot(dx, dz), R = 0.5 * t.s + r;
      if (d < R && c.y - r < t.y + t.h * 0.55 && c.y + r > t.y) {
        if (d < 1e-3) push.x += R; else { const k = (R - d) / d; push.x += dx * k; push.z += dz * k; }
      }
    }
  }
}
const RIG_SPHERES = [{ ox: 0, oy: 1.1, oz: 0, r: 1.35 }].concat(DEER_ROWS.map((z) => ({ ox: 0, oy: 1.3, oz: z, r: 1.65 })));
const _c = new T.Vector3(), _push = new T.Vector3();
function collideRig(dt) {
  const s = sleigh, cs = Math.cos(s.yaw), sn = Math.sin(s.yaw);
  _push.set(0, 0, 0);
  for (const sp of RIG_SPHERES) {
    _c.set(s.x + sp.ox * cs + sp.oz * sn, s.y + sp.oy, s.z - sp.ox * sn + sp.oz * cs);
    collideSphere(_c, sp.r, _push);
  }
  if (_push.lengthSq() < 1e-10) return;
  s.x += _push.x; s.y += _push.y; s.z += _push.z;
  if (Math.hypot(_push.x, _push.z) > 1e-4) s.yaw += angDiff(s.yaw, Math.atan2(_push.x, _push.z)) * Math.min(1, dt * 2.2);
  s.speed = Math.max(15, s.speed - 30 * dt);
  if (s.bumpT <= 0) {
    s.bumpT = 0.55;
    sndBump();
    fxSnowPuff(_c.x, _c.y, _c.z, 6, 1.0);
    CAM.shake = 0.4;
  }
}
/* What a falling present runs into: it lands on a roof or the ground (true), or bounces off a wall. */
function presentHit(o, py) {
  const list = COL_GRID.map.get(gridKey(Math.floor(o.x / 24), Math.floor(o.z / 24)));
  if (list) {
    for (const b of list) {
      if (b.type === 'box') {
        if (o.y >= b.y + b.hy + 0.3 || o.y <= b.y - b.hy - 0.3) continue;
        const dx = o.x - b.x, dz = o.z - b.z, cs = Math.cos(b.rot), sn = Math.sin(b.rot);
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        const ex = b.hx + 0.3 - Math.abs(lx), ez = b.hz + 0.3 - Math.abs(lz);
        if (ex <= 0 || ez <= 0) continue;
        if (py >= b.y + b.hy - 0.3) {
          /* a gable roof: rest on the slope rather than on the flat top of the collision box */
          let y = b.y + b.hy + 0.3;
          if (b.roof) y = b.roof.base + b.roof.h * (1 - Math.min(1, Math.abs(b.roof.z ? lx : lz) / b.roof.half)) + 0.3;
          o.y = y;
          return true;
        }
        let nx, nz, e;
        if (ex < ez) { const k = lx >= 0 ? 1 : -1; nx = cs * k; nz = -sn * k; e = ex; }
        else { const k = lz >= 0 ? 1 : -1; nx = sn * k; nz = cs * k; e = ez; }
        o.x += nx * (e + 0.02); o.z += nz * (e + 0.02);
        const vn = o.vx * nx + o.vz * nz;
        if (vn < 0) { o.vx -= 1.3 * vn * nx; o.vz -= 1.3 * vn * nz; }
      } else if (o.y > b.y0 - 0.3 && o.y < b.y1 + 0.3) {
        const dx = o.x - b.x, dz = o.z - b.z, d = Math.hypot(dx, dz);
        if (d >= b.r + 0.3) continue;
        if (py >= b.y1 - 0.3) { o.y = b.y1 + 0.3; return true; }
        const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0, e = b.r + 0.32 - d;
        o.x += nx * e; o.z += nz * e;
        const vn = o.vx * nx + o.vz * nz;
        if (vn < 0) { o.vx -= 1.3 * vn * nx; o.vz -= 1.3 * vn * nz; }
      }
    }
  }
  const g = groundFast(o.x, o.z) + 0.34;
  if (o.y <= g) { o.y = g; return true; }
  return false;
}
/* ---- Flight ----------------------------------------------------------------------- */
function updateFlight(dt) {
  const s = sleigh, inp = game.input;
  s.turn = damp(s.turn, inp.turn, 5.5, dt);
  s.climb = damp(s.climb, inp.pitch, 4.5, dt);
  if (s.boostT > 0) s.boostT -= dt;
  if (s.boostCd > 0) s.boostCd -= dt;
  s.boostK = damp(s.boostK, s.boostT > 0 ? 1 : 0, s.boostT > 0 ? 9 : 3, dt);
  const target = ((s.boostT > 0 ? GAME.BOOST : GAME.CRUISE) - s.pitch * 4) * (s.slowT > 0 ? 0.55 : 1);      /* a snowball hit slows the sleigh */
  s.speed = damp(s.speed, target, s.boostT > 0 ? 5 : 1.8, dt);
  s.yaw += s.turn * (1.25 - 0.3 * s.boostK) * dt;
  s.pitch = damp(s.pitch, s.climb * 0.52, 3.2, dt);
  s.roll = damp(s.roll, -s.turn * (0.55 + 0.15 * s.boostK), 4.2, dt);
  const cp = Math.cos(s.pitch);
  s.fwd.set(Math.sin(s.yaw) * cp, Math.sin(s.pitch), Math.cos(s.yaw) * cp);
  s.vel.copy(s.fwd).multiplyScalar(s.speed);
  s.x += s.vel.x * dt; s.y += s.vel.y * dt; s.z += s.vel.z * dt;
  s.bob = Math.sin(game.t * 1.7) * 0.22;
  /* the edge of the map: ease the sleigh back toward town */
  const r = Math.hypot(s.x, s.z);
  if (r > 640) {
    s.yaw += angDiff(s.yaw, Math.atan2(-s.x, -s.z)) * Math.min(1, dt * 3.2 * smoothstep(640, 780, r));
    if (r > 800) { s.x *= 800 / r; s.z *= 800 / r; }
  }
  const floor = groundFast(s.x, s.z) + 2.6;
  if (s.y < floor) {
    s.y = floor;
    if (s.pitch < 0.1) s.pitch = damp(s.pitch, 0.1, 9, dt);
    if (s.scrapeT <= 0) { s.scrapeT = 0.12; fxSnowPuff(s.x + s.fwd.x * 3, floor - 2.4, s.z + s.fwd.z * 3, 2, 0.8); }
  }
  if (s.scrapeT > 0) s.scrapeT -= dt;
  const ceil = Math.max(140, floor + 45);
  if (s.y > ceil) { s.y = ceil; if (s.pitch > 0) s.pitch = damp(s.pitch, 0, 9, dt); }
  collideRig(dt);
  /* brushing through the top of a pine shakes the snow off */
  if (s.brushT > 0) s.brushT -= dt;
  else {
    const tl = TREE_GRID.map.get(gridKey(Math.floor(s.x / 12), Math.floor(s.z / 12)));
    if (tl) {
      for (const t of tl) {
        if (Math.hypot(t.x - s.x, t.z - s.z) < t.r * 0.9 && s.y > t.y + 2 && s.y < t.y + t.h + 1.5) {
          s.brushT = 0.3;
          fxSnowPuff(t.x, t.y + t.h * 0.8, t.z, 4, t.r * 0.6);
          sndNoise(0.35, 0.03, { type: 'highpass', f0: 2600, f1: 5200 });
          break;
        }
      }
    }
  }
}
function tryBoost() {
  const s = sleigh;
  if (s.boostCd > 0) return;
  s.boostT = GAME.BOOST_TIME;
  s.boostCd = GAME.BOOST_TIME + GAME.BOOST_COOLDOWN;
  fxBoost(s.x - s.fwd.x * 1.5, s.y + 0.6, s.z - s.fwd.z * 1.5);
  sndBoost();
  frostShake();
}

/* ---- Presents --------------------------------------------------------------------- */
const PRESENTS = { max: 28, list: [], mesh: null };
function buildPresents(scene) {
  const geo = makePresentGeo(0xffffff, 0xffffff, [0.16, 1], [0.22, 2]);
  geo.translate(0, -0.36, 0);
  const N = PRESENTS.max;
  const mesh = new T.InstancedMesh(geo, paintMaterial({ tints: true, objNoise: true, noiseScale: 2.5 }), N);
  const tA = new Float32Array(N * 3), tB = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const pc = PRESENT_COLORS[i % PRESENT_COLORS.length];
    tA.set(lin(pc[0]), i * 3); tB.set(lin(pc[1]), i * 3); seed[i] = rng();
    PRESENTS.list.push({ live: false, dead: false, age: 0, state: 0, restT: 0, scale: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, glit: 0 });
  }
  addInstAttr(geo, 'aTintA', tA, 3); addInstAttr(geo, 'aTintB', tB, 3); addInstAttr(geo, 'aSeed', seed, 1);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
  PRESENTS.mesh = mesh;
  updatePresents(0);
}
function dropPresent() {
  const s = sleigh;
  if (s.dropCd > 0) return;
  s.dropCd = 0.3;
  let it = PRESENTS.list[0];
  for (const p of PRESENTS.list) { if (!p.live) { it = p; break; } if (p.age > it.age) it = p; }
  it.live = true; it.dead = false; it.age = 0; it.state = 0; it.restT = 0; it.scale = 1; it.glit = 0;
  it.x = s.x; it.y = s.y + 0.2; it.z = s.z;
  it.x = s.x; it.y = s.y + 0.2; it.z = s.z;
  it.vy = s.vel.y * 0.4 - 2.0;
  if (AIM.lock) predictDrop();      /* the ring was gold: throw so that the present lands in that chimney */
  if (AIM.lock) { it.vx = AIM.svx; it.vz = AIM.svz; }
  else { it.vx = s.vel.x * GAME.PRESENT_INHERIT + rr(-0.2, 0.2); it.vz = s.vel.z * GAME.PRESENT_INHERIT + rr(-0.2, 0.2); }
  it.rx = rr(0, TAU); it.ry = rr(0, TAU); it.rz = rr(0, TAU); it.wx = rr(-5, 5); it.wy = rr(-3, 3); it.wz = rr(-5, 5);
  sndDrop();
}
function chimneyAt(x, y, z, r) {
  for (const ch of CHIMNEYS) {
    if (ch.delivered || ch.frozenT > 0) continue;      /* a frozen chimney is closed */
    const dx = x - ch.x, dz = z - ch.z;
    if (dx * dx + dz * dz < r * r && y < ch.y + 0.55 && y > ch.y - 1.0) return ch;
  }
  return null;
}
function deliver(ch, p) {
  ch.delivered = true;
  p.state = 2; p.restT = 0; p.x = ch.x; p.y = ch.y; p.z = ch.z; p.vx = p.vy = p.vz = 0;
  game.presents++;
  game.combo = game.comboT > 0 ? game.combo + 1 : 1;
  game.comboT = COMBO_WINDOW;
  game.bestCombo = Math.max(game.bestCombo, game.combo);
  const pts = 100 * game.combo;
  game.score += pts;
  game.flashT = 0.9; game.flashX = ch.x; game.flashY = ch.y; game.flashZ = ch.z;
  fxDelivery(ch.x, ch.y, ch.z);
  if (RIG.wave) RIG.wave();   /* Santa waves when a present lands */
  if (ch.fx) ch.fx.gold = 7;
  sndChime(game.combo);
  hudPopup(sleigh.x, sleigh.y + 3.0, sleigh.z, '+' + pts, true);   /* at the sleigh, so it is always in view */
  if (game.presents >= GAME.HOUSES && !game.allDone) {
    game.allDone = true;
    game.bonus = Math.round(game.time) * 10;
    game.score += game.bonus;
    sndFanfare();
    hudToast('Every chimney delivered!  +' + game.bonus + ' time bonus');
  }
}
function updatePresents(dt) {
  const mesh = PRESENTS.mesh;
  for (let i = 0; i < PRESENTS.list.length; i++) {
    const p = PRESENTS.list[i];
    if (p.live) {
      p.age += dt;
      if (p.state === 0) {
        const py = p.y;
        stepPresent(p, dt);
        p.rx += p.wx * dt; p.ry += p.wy * dt; p.rz += p.wz * dt;
        let got = null;
        if (!p.dead && p.vy < 0) {
          for (let k = 1; k <= 2 && !got; k++) {
            const f = k / 2;
            got = chimneyAt(p.x - p.vx * dt * (1 - f), p.y - p.vy * dt * (1 - f), p.z - p.vz * dt * (1 - f), CAPTURE);
          }
        }
        if (got) deliver(got, p);
        else {
          if (!p.dead && p.vy < 0) {
            /* a frozen chimney is closed: the present bounces off the ice */
            const fc = FROST.frozen;
            if (fc && FROST.frozenT > 0) {
              const dx = p.x - fc.x, dz = p.z - fc.z;
              if (dx * dx + dz * dz < CAPTURE * CAPTURE && p.y < fc.y + 0.9 && p.y > fc.y - 0.5) {
                p.dead = true; p.vy = Math.abs(p.vy) * 0.45 + 3.5; p.vx *= 0.5; p.vz *= 0.5;
                fxFrostBurst(fc.x, fc.y + 0.5, fc.z, 16); sndFrostTink();
              }
            }
            /* a present that comes down on Frost while he is showing off bursts him */
            if (!p.dead && FROST.state === 'taunt') {
              const dx = p.x - FROST.pos.x, dy = p.y - (FROST.pos.y + FROST_CFG.mid), dz = p.z - FROST.pos.z;
              if (dx * dx + dy * dy + dz * dz < FROST_CFG.hitR * FROST_CFG.hitR) { p.live = false; fxBell(p.x, p.y, p.z); frostBurst(); }
            }
          }
          if (p.live) {
            if (presentHit(p, py)) landPresent(p);
            if (p.age > 14) p.live = false;
            p.glit -= dt;
            if (p.glit <= 0) { p.glit = 0.07; fxGlitter(p.x, p.y, p.z, 1); }
          }
        }
      } else if (p.state === 1) {
        p.restT += dt;
        if (p.restT > 5) { p.scale = Math.max(0, 1 - (p.restT - 5) * 2); if (p.scale <= 0) p.live = false; }
      } else {
        p.restT += dt;
        p.scale = Math.max(0, 1 - p.restT * 4);
        p.y -= dt * 2.2;
        if (p.scale <= 0) p.live = false;
      }
    }
    if (p.live) _pm.compose(_pp.set(p.x, p.y, p.z), _pq.setFromEuler(_pe.set(p.rx, p.ry, p.rz)), _ps.setScalar(p.scale * 1.25));
    else _pm.makeScale(0, 0, 0);
    mesh.setMatrixAt(i, _pm);
  }
  mesh.instanceMatrix.needsUpdate = true;
}
function landPresent(p) {
  p.state = 1; p.restT = 0;
  p.vx = p.vy = p.vz = 0; p.wx = p.wy = p.wz = 0;
  p.rx = 0; p.rz = 0;
  fxSnowPuff(p.x, p.y, p.z, 3, 0.4);
  sndMiss();
}

/* ---- Where a present dropped now would come down (the aiming ring) ---------------- */
const AIM = { mesh: null, mat: null, lock: null, x: 0, y: 0, z: 0, k: 0, svx: 0, svz: 0, along: 0, side: 0, sx: 0, sy: 0, sz: 0, shown: false, was: false, acc: 0 };
const _dv = new T.Vector3(), _up = new T.Vector3(0, 1, 0);
function buildAim(scene) {
  const geo = new T.RingGeometry(0.66, 1.0, 64);
  geo.rotateX(-Math.PI / 2);
  const mat = new T.ShaderMaterial({
    uniforms: { uCol: { value: new T.Color(0.75, 0.86, 1.0) }, uA: { value: 0.5 }, uTime: U.uTime },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 uCol; uniform float uA; uniform float uTime; varying vec2 vP; void main(){ float r = length(vP); float a = smoothstep(0.66, 0.8, r) * smoothstep(1.0, 0.9, r); float dash = 0.75 + 0.25 * sin(atan(vP.y, vP.x) * 8.0 + uTime * 2.0); gl_FragColor = vec4(uCol * (a * uA * dash), 1.0); }',
    transparent: true, depthWrite: false, blending: T.AdditiveBlending
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  mesh.visible = false;
  scene.add(mesh);
  AIM.mesh = mesh; AIM.mat = mat;
}
const _pd = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
const _pt = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
/* exact for any step size: constant gravity and light air drag */
function stepPresent(p, dt) {
  const k = GAME.PRESENT_DRAG, e = Math.exp(-k * dt), f = (1 - e) / k;
  p.x += p.vx * f; p.z += p.vz * f;
  p.vx *= e; p.vz *= e;
  p.y += p.vy * dt - 0.5 * GAME.GRAVITY * dt * dt;
  p.vy -= GAME.GRAVITY * dt;
}
/* the velocity a present leaves the sleigh with: tossed forward, so it comes down ahead of the sleigh */
function launchPresent(o, s) {
  o.x = s.x; o.y = s.y + 0.2; o.z = s.z;
  o.vx = s.vel.x * GAME.PRESENT_INHERIT; o.vy = s.vel.y * 0.4 - 2.0; o.vz = s.vel.z * GAME.PRESENT_INHERIT;
}
/* follows an arc at the frame rate until it lands or passes within r of a chimney mouth; returns that chimney, or null */
function flyPresent(o, yStop, r) {
  const h = 1 / 60;
  for (let i = 0; i < 170; i++) {
    const py = o.y;
    stepPresent(o, h);
    if (o.vy < 0) {
      const ch = chimneyAt(o.x, o.y, o.z, r);
      if (ch) return ch;
      if (yStop !== undefined && o.y < yStop) return null;
    }
    if (presentHit(o, py)) { const g = groundFast(o.x, o.z) + 0.4; if (o.y < g) o.y = g; return null; }
  }
  return null;
}
function predictDrop() {
  const s = sleigh, o = _pd, g = GAME.GRAVITY, k = GAME.PRESENT_DRAG;
  launchPresent(o, s);
  const nvx = o.vx, nvz = o.vz;
  AIM.lock = null; AIM.along = 0; AIM.side = 0;
  /* the plain toss: where a present released now would come down */
  const nat = flyPresent(o, undefined, LOCK_R);
  AIM.x = o.x; AIM.y = o.y; AIM.z = o.z;
  if (nat) { AIM.lock = nat; AIM.svx = nvx; AIM.svz = nvz; AIM.x = nat.x; AIM.y = nat.y + 0.12; AIM.z = nat.z; return; }
  /* the assist: a chimney ahead that the toss could be aimed at, so that it comes down in view ahead of the sleigh */
  const y0 = s.y + 0.2, vy0 = s.vel.y * 0.4 - 2.0;
  const vh = Math.hypot(s.vel.x, s.vel.z);
  if (vh < 4) return;
  const ux = s.vel.x / vh, uz = s.vel.z / vh;
  const far = vh * ASSIST_REACH * 2.6 + 2;
  let best = null, bc = 1e9, bvx = 0, bvz = 0, bal = 0, bla = 0;
  for (const ch of CHIMNEYS) {
    if (ch.delivered || ch.frozenT > 0) continue;
    const dx = ch.x - s.x, dz = ch.z - s.z;
    const ahead = dx * ux + dz * uz, side = -dx * uz + dz * ux;
    if (ahead < 8 || ahead > far || Math.abs(side) > ahead * ASSIST_CONE) continue;
    const dy = y0 - (ch.y + 0.1);
    if (dy < 1.2) continue;
    const T = (vy0 + Math.sqrt(vy0 * vy0 + 2 * g * dy)) / g;
    if (T < ASSIST_MIN_T || T > 2.6) continue;
    /* never slower than the sleigh plus a lead, never more than a hard throw */
    if (ahead < vh * T + ASSIST_LEAD || ahead > vh * T * ASSIST_REACH) continue;
    const f = k / (1 - Math.exp(-k * T));
    const vx = dx * f, vz = dz * f;
    const ax = vx - nvx, az = vz - nvz;
    const al = ax * ux + az * uz, la = -ax * uz + az * ux;
    const c = (al * al + la * la) / (vh * vh);
    if (c < bc) { bc = c; best = ch; bvx = vx; bvz = vz; bal = al; bla = la; }
  }
  if (!best) return;
  /* nothing may be in the way of that toss */
  const t = _pt;
  launchPresent(t, s); t.vx = bvx; t.vz = bvz;
  const got = flyPresent(t, best.y - 1.5, LOCK_R);
  if (!got) return;
  AIM.lock = got; AIM.svx = bvx; AIM.svz = bvz; AIM.along = bal; AIM.side = bla;
  AIM.x = got.x; AIM.y = got.y + 0.12; AIM.z = got.z;
}
function updateAim(dt) {
  const on = game.mode === 'play' || game.mode === 'intro';
  AIM.mesh.visible = on;
  if (!on) return;
  predictDrop();
  if (AIM.lock && !AIM.was) sndLock();
  AIM.was = !!AIM.lock;
  if (AIM.lock && game.mode === 'play') {
    AIM.acc += dt * 100;
    const n = Math.floor(AIM.acc);
    AIM.acc -= n;
    if (n > 0) fxLockAura(sleigh.x, sleigh.y + 0.9, sleigh.z, n);
  }
  AIM.k = damp(AIM.k, AIM.lock ? 1 : 0, 12, dt);
  /* the ring glides to its mark instead of jumping */
  if (!AIM.shown || Math.abs(AIM.x - AIM.sx) + Math.abs(AIM.y - AIM.sy) + Math.abs(AIM.z - AIM.sz) > 12) { AIM.sx = AIM.x; AIM.sy = AIM.y; AIM.sz = AIM.z; AIM.shown = true; }
  const rk = 1 - Math.exp(-28 * dt);
  AIM.sx += (AIM.x - AIM.sx) * rk; AIM.sy += (AIM.y - AIM.sy) * rk; AIM.sz += (AIM.z - AIM.sz) * rk;
  AIM.mesh.position.set(AIM.sx, AIM.sy, AIM.sz);
  /* lean the ring toward the camera, so that it reads from the low chase view */
  _dv.set(camera.position.x - AIM.sx, 0, camera.position.z - AIM.sz).normalize().multiplyScalar(0.342);
  _dv.y = 0.94;
  AIM.mesh.quaternion.setFromUnitVectors(_up, _dv.normalize());
  const pulse = 1 + AIM.k * (0.35 + 0.12 * Math.sin(game.t * 9));
  AIM.mesh.scale.setScalar((AIM.lock ? 2.1 : 2.4) * pulse);
  AIM.mat.uniforms.uA.value = AIM.lock ? 3.2 : 1.5;
  AIM.mat.uniforms.uCol.value.setRGB(lerp(0.95, 1.9, AIM.k), lerp(0.98, 1.35, AIM.k), lerp(1.0, 0.35, AIM.k));
}

/* ---- Bells ------------------------------------------------------------------------ */
function updateBellPickup() {
  const s = sleigh;
  for (let i = 0; i < BELLS.length; i++) {
    const b = BELLS[i];
    if (b.got) continue;
    const dx = b.x - s.x, dy = b.y - (s.y + 1.2), dz = b.z - s.z;
    const ex = b.x - (s.x + s.fwd.x * 5.2), ey = b.y - (s.y + 1.4 + s.fwd.y * 5.2), ez = b.z - (s.z + s.fwd.z * 5.2);
    if (dx * dx + dy * dy + dz * dz < BELL_PICK * BELL_PICK || ex * ex + ey * ey + ez * ez < BELL_PICK * BELL_PICK) {
      b.got = true;
      bellHide(i);
      game.bells++;
      game.score += 50;
      fxBell(b.x, b.y, b.z);
      sndBellPick(game.bells);
      hudPopup(b.x, b.y + 0.6, b.z, '+50', false);
      if (game.bells === GAME.BELLS) hudToast('All 50 bells!');
    }
  }
}

/* ---- Lights that travel with the sleigh --------------------------------------------- */
function updateLights(dt) {
  const L = U.uPL.value, C = U.uPLCol.value;
  L[0].set(RIG.lanternPos.x, RIG.lanternPos.y, RIG.lanternPos.z, 9);
  C[0].setRGB(1.0, 0.63, 0.3);
  _c.copy(camera.position).sub(RIG.center);
  const d = _c.length() || 1;
  L[1].set(RIG.center.x + _c.x / d * 7, RIG.center.y + _c.y / d * 7 + 2.5, RIG.center.z + _c.z / d * 7, 18);
  C[1].setRGB(0.34, 0.42, 0.62);
  if (game.flashT > 0) {
    game.flashT -= dt;
    const k = Math.max(0, game.flashT / 0.9);
    L[2].set(game.flashX, game.flashY + 1.5, game.flashZ, 17);
    C[2].setRGB(2.6 * k, 1.8 * k, 0.6 * k);
    setDynGlow(3, game.flashX, game.flashY + 0.8, game.flashZ, 9 * k + 1, 2.4 * k, 1.7 * k, 0.6 * k);
  } else { C[2].setRGB(0, 0, 0); setDynGlow(3, 0, -9999, 0, 0, 0, 0, 0); }
  const bk = sleigh.boostK;
  if (bk > 0.01) {
    L[3].set(RIG.center.x - sleigh.fwd.x * 4, RIG.center.y, RIG.center.z - sleigh.fwd.z * 4, 14);
    C[3].setRGB(1.5 * bk, 1.25 * bk, 1.0 * bk);
    setDynGlow(4, RIG.center.x - sleigh.fwd.x * 2.5, RIG.center.y, RIG.center.z - sleigh.fwd.z * 2.5, 5 * bk, 1.6 * bk, 1.3 * bk, 1.0 * bk);
  } else { C[3].setRGB(0, 0, 0); setDynGlow(4, 0, -9999, 0, 0, 0, 0, 0); }
  /* the lead reindeer's red nose: a glow on the nose and a pool of red light on the snow beneath it */
  const rn = RIG.redNose || RIG.noses[0];
  const hgt = Math.max(0, rn.y - groundFast(rn.x, rn.z));
  const nk = 1 / (1 + hgt * 0.16);
  U.uSpot.value.set(rn.x, rn.z, 2.6 + hgt * 0.16, nk);   /* small when the team flies high, so it never becomes a blob on the snow */
  U.uSpotCol.value.setRGB(2.3 * nk, 0.2 * nk, 0.14 * nk);
  setDynGlow(5, rn.x, rn.y, rn.z, 0.42, 0.5, 0.035, 0.03);
  L[4].set(rn.x, rn.y, rn.z, 1.0);
  C[4].setRGB(0.2, 0.025, 0.018);
  /* a firework lights the town for a moment */
  if (FIREWORKS.flash > 0) {
    const k = FIREWORKS.flash, c = FIREWORKS.c;
    L[5].set(FIREWORKS.x, FIREWORKS.y, FIREWORKS.z, 150);
    C[5].setRGB(c[0] * 0.9 * k, c[1] * 0.9 * k, c[2] * 0.9 * k);
    setDynGlow(6, FIREWORKS.x, FIREWORKS.y, FIREWORKS.z, 26 + 30 * k, c[0] * 0.5 * k, c[1] * 0.5 * k, c[2] * 0.5 * k);
  } else { C[5].setRGB(0, 0, 0); setDynGlow(6, 0, -9999, 0, 0, 0, 0, 0); }
  const lk = AIM.k;   /* the lantern flares gold while a chimney is locked */
  /* a small warm flame with a faint halo (it used to be a big orange blob that hid Santa) */
  setDynGlow(2, RIG.lanternPos.x, RIG.lanternPos.y, RIG.lanternPos.z, 0.62 + lk * 0.4, 0.95 + lk * 0.5, 0.62 + lk * 0.3, 0.3 + lk * 0.05);
  setDynGlow(7, RIG.lanternPos.x, RIG.lanternPos.y, RIG.lanternPos.z, 1.5 + lk * 1.3, 0.13 + lk * 0.22, 0.075 + lk * 0.12, 0.03 + lk * 0.02);
}

/* ---- One simulation step ------------------------------------------------------------- */
function updateGame(dt) {
  const s = sleigh;
  game.t += dt;
  game.modeT += dt;
  if (s.dropCd > 0) s.dropCd -= dt;
  if (s.bumpT > 0) s.bumpT -= dt;
  if (s.slowT > 0) s.slowT = Math.max(0, s.slowT - dt);
  readInput();
  const free = game.mode === 'sunrise' || game.mode === 'end';
  if (game.mode === 'title') {
    s.speed = 0; s.turn = 0;
    s.bob = Math.sin(game.t * 1.5) * 0.3;
    s.roll = Math.sin(game.t * 0.6) * 0.04;
    s.pitch = Math.sin(game.t * 0.9) * 0.03;
    s.fwd.set(Math.sin(s.yaw), 0, Math.cos(s.yaw));
    s.vel.set(0, 0, 0);
  } else {
    if (game.mode === 'intro' && game.modeT > 2.4) setMode('play');
    else if (game.mode === 'sunrise' && game.modeT > 3.2) setMode('end');
    if (free) {
      /* ride off into the sunrise */
      game.input.turn = clamp(angDiff(s.yaw, SUN_YAW) * 2, -1, 1);
      game.input.pitch = 0.22;
    } else {
      if (game.wantBoost) tryBoost();
      if (game.wantDrop) dropPresent();
      /* while the camera swoops round, ease the nose toward the first leg of the route */
      if (game.mode === 'intro' && !game.auto && !keys.left && !keys.right) game.input.turn = clamp(angDiff(s.yaw, START.routeYaw) * 2.5, -1, 1);
    }
    game.wantBoost = false; game.wantDrop = false;
    updateFlight(dt);
    if (game.mode === 'play') {
      if (!game.allDone) game.time -= dt;
      game.comboT -= dt;
      if (game.comboT <= 0) game.combo = 0;
      game.hintT += dt;
      if (game.time <= 0) { game.time = 0; setMode('sunrise'); }
    }
    updateBellPickup();
    if (game.allDone && game.dawn >= 1 && game.mode === 'play') setMode('sunrise');
  }
  const target = game.allDone ? 1 : 1 - game.time / GAME.DURATION;
  game.dawn = game.allDone ? Math.min(1, game.dawn + dt / 5) : target;
  if (game.allDone) game.time = GAME.DURATION * (1 - game.dawn);   /* the last of the night runs out as the sky hurries to dawn */
  applyDawn(game.dawn);
  updateClock(Math.max(0, game.time));
  FX.fwd.copy(s.fwd);
  updateRig(dt, s);
  updateTrain(dt);
  updateLighthouse(game.t);
  updateSkaters(game.t);
  updateVillagers(game.t);
  updateBells(game.t, dt);
  frostUpdate(dt);
  fxSmoke(dt, camera.position);
  fxCocoaSteam(dt, camera.position);
  fxBreath(dt);
  fxFireworks(dt);
  if (s.speed > 6) {
    /* a sparkling golden trail from the runners: the same number of sparks per second at any frame rate */
    const cs = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    TRAIL.acc += dt * 230 * sat(s.speed / 24);
    const n = Math.floor(TRAIL.acc);
    TRAIL.acc -= n;
    if (n > 0) for (const sx of [-1, 1]) fxTrail(s.x - s.fwd.x * 1.7 + sx * 0.74 * cs, s.y + s.bob + 0.1, s.z - s.fwd.z * 1.7 - sx * 0.74 * sn, Math.round(n / 2), s.fwd.x * s.speed * dt, s.fwd.z * s.speed * dt);
  }
  FX.puffs.update(dt);
  FX.sparks.update(dt);
  FX.confetti.update(dt);
  updatePresents(dt);
  updateAim(dt);
  updateCamera(dt);
  updateLights(dt);
  SNOW.uCam.value.copy(camera.position);
  SNOW.uVel.value.copy(CAM.vel);
  hudUpdate(dt);
  sndUpdate(dt, sat(s.speed / GAME.BOOST), s.boostK, game.mode !== 'title');
}
const TRAIL = { acc: 0 };
const _pm = new T.Matrix4(), _pp = new T.Vector3(), _pq = new T.Quaternion(), _pe = new T.Euler(), _ps = new T.Vector3();

/* --------------------------------------------------------------------------
   12. Cameras, HUD, title and end screens
   -------------------------------------------------------------------------- */
const CAM = {
  pos: new T.Vector3(), look: new T.Vector3(), rig: new T.Vector3(), vel: new T.Vector3(), last: new T.Vector3(),
  yaw: START.yaw, roll: 0, shake: 0, free: null, fov: 58, sway: 0, swayV: 0
};
const CAM_MODES = [
  /* Chase: a raised three-quarter view from behind the left shoulder, aimed at the middle of the team */
  { name: 'Chase', back: 10.5, up: 10.5, ahead: 9.5, lift: 2.6, side: 10, fov: 58, sway: 1, swaySide: 2.4, swayLook: 1.6, swayRoll: 0.02, yawRate: 6.25, rollK: 0.1 },
  { name: 'Close', back: 6.4, up: 3.1, ahead: 11, lift: 0.5, fov: 64 },
  { name: 'Wide', back: 19, up: 9.5, ahead: 4, lift: 0, fov: 52 }
];
const TITLE_CAM = { yaw: 1.27, dist: 16.5, up: 3.2, lookZ: 5.5, lookY: 0.5, fov: 50 };   /* a three-quarter view from above, measured from the sleigh's heading: all eight deer, the harness and the sleigh */
const _cp = new T.Vector3(), _cl = new T.Vector3(), _tpos = new T.Vector3(), _tlook = new T.Vector3(), _bk = new T.Vector3();
const _cq = new T.Vector3(), _an = new T.Vector3();

function camSnap() {
  const s = sleigh;
  CAM.rig.set(s.x, s.y, s.z);
  CAM.yaw = s.yaw;
  CAM.roll = 0;
  CAM.sway = 0; CAM.swayV = 0;
  CAM.last.set(s.x, s.y, s.z);
  CAM.vel.set(0, 0, 0);
}
function cycleCam() {
  if (game.mode === 'title') return;
  game.camMode = (game.camMode + 1) % CAM_MODES.length;
  hudToast(CAM_MODES[game.camMode].name + ' camera');
}
function titlePose(t, pos, look) {
  const s = sleigh, a = s.yaw + TITLE_CAM.yaw + Math.sin(t * 0.13) * 0.05, d = TITLE_CAM.dist + Math.sin(t * 0.17) * 0.4;
  pos.set(s.x + Math.sin(a) * d, s.y + TITLE_CAM.up + Math.sin(t * 0.21) * 0.25, s.z + Math.cos(a) * d);
  look.set(s.x + Math.sin(s.yaw) * TITLE_CAM.lookZ, s.y + TITLE_CAM.lookY + s.bob * 0.5, s.z + Math.cos(s.yaw) * TITLE_CAM.lookZ);
}
/* ---- Camera collision ---------------------------------------------------------------
   The camera hangs on a boom from the sleigh, and the flight code already keeps the sleigh out of
   every collider, so there is always a clear line from the sleigh to somewhere the camera can be.
   When a building gets in the way the boom is shortened to just short of the wall or, if that would
   bring the camera in on top of Santa, swung up over the sleigh instead. */
const CAM_MARGIN = 1.2;   /* metres kept between the camera and any wall; the near plane is 0.5 m away */
function boxGap2(b, x, y, z) {
  const ey = Math.abs(y - b.y) - b.hy;
  const dx = x - b.x, dz = z - b.z, cs = Math.cos(b.rot), sn = Math.sin(b.rot);
  const ex = Math.abs(dx * cs - dz * sn) - b.hx, ez = Math.abs(dx * sn + dz * cs) - b.hz;
  const px = ex > 0 ? ex : 0, py = ey > 0 ? ey : 0, pz = ez > 0 ? ez : 0;
  return px * px + py * py + pz * pz;
}
/* True when the point is closer than m metres to a building, the giant tree, the spire or the train. */
function camBlocked(x, y, z, m) {
  const list = COL_GRID.map.get(gridKey(Math.floor(x / 24), Math.floor(z / 24)));
  if (list) {
    for (const b of list) {
      if (b.type === 'box') { if (boxGap2(b, x, y, z) < m * m) return true; }
      else if (b.r >= 2 && y > b.y0 - m && y < b.y1 + m) {
        const r = b.cone ? lerp(b.cone[0], b.cone[1], sat((y - b.y0) / (b.y1 - b.y0))) : b.r;
        if (Math.hypot(x - b.x, z - b.z) < r + m) return true;
      }
    }
  }
  for (const car of TRAIN.cars) if (boxGap2(car.col, x, y, z) < m * m) return true;
  return false;
}
/* How far along the straight line from a to p the way stays clear: the whole length, or the last clear sample. */
function camReach(ax, ay, az, px, py, pz) {
  const dx = px - ax, dy = py - ay, dz = pz - az, len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return len;
  const n = Math.ceil(len / 0.3);
  for (let i = 1; i <= n; i++) {
    const d = i / n;
    /* the sleigh itself may be scraping along a wall, so the margin starts small at its end of the boom */
    if (camBlocked(ax + dx * d, ay + dy * d, az + dz * d, d * len < 2.5 ? 0.8 + 0.16 * d * len : CAM_MARGIN)) return len * (i - 1) / n;
  }
  return len;
}
/* Moves p (a Vector3) out of any building; allowRaise swings the boom up over the sleigh rather than pulling it in close. */
function camSolve(p, allowRaise) {
  const s = sleigh, ax = s.x, ay = s.y + 1.1, az = s.z;
  const dx = p.x - ax, dy = p.y - ay, dz = p.z - az, len = Math.hypot(dx, dy, dz);
  if (len < 0.01) return;
  const reach = camReach(ax, ay, az, p.x, p.y, p.z);
  if (reach >= len - 1e-3) return;
  if (allowRaise && reach < 6.5) {
    const h = Math.hypot(dx, dz), L = Math.min(len, 8.5);
    if (h > 1e-3) {
      const ux = dx / h, uz = dz / h;
      for (let el = Math.max(Math.atan2(dy, h), 0.35) + 0.1; el <= 1.56; el += 0.1) {
        const qx = ax + ux * Math.cos(el) * L, qy = ay + Math.sin(el) * L, qz = az + uz * Math.cos(el) * L;
        if (camReach(ax, ay, az, qx, qy, qz) >= L - 1e-3) { p.set(qx, qy, qz); return; }
      }
    }
  }
  const k = reach / len;
  p.set(ax + dx * k, ay + dy * k, az + dz * k);
}
function updateCamera(dt) {
  const s = sleigh, c = camera;
  if (dt > 0) CAM.vel.copy(c.position).sub(CAM.last).multiplyScalar(1 / dt).clampLength(0, 60);
  CAM.last.copy(c.position);
  if (CAM.free) {
    c.position.copy(CAM.free.pos);
    c.lookAt(CAM.free.look);
    if (c.fov !== CAM.free.fov) { c.fov = CAM.free.fov; c.updateProjectionMatrix(); }
    Post.matFinal.uniforms.uDof.value = 0;
    return;
  }
  const m = CAM_MODES[game.camMode];
  const k = 1 - Math.exp(-14 * dt);
  CAM.rig.x += (s.x - CAM.rig.x) * k; CAM.rig.y += (s.y + s.bob - CAM.rig.y) * k; CAM.rig.z += (s.z - CAM.rig.z) * k;
  CAM.yaw += angDiff(CAM.yaw, s.yaw) * (1 - Math.exp(-(m.yawRate || 3.4) * dt));
  const sy = Math.sin(CAM.yaw), cy = Math.cos(CAM.yaw);
  /* a gentle sway on turns: a soft spring follows the turn, swings the camera a little to the outside of the
     bend, leads the look into it and leans the horizon */
  const swK = (m.sway || 0) * (game.mode === 'play' || game.mode === 'intro' ? 1 : 0);
  CAM.swayV += ((s.turn * swK - CAM.sway) * 8.5 - CAM.swayV * 3.4) * dt;
  CAM.sway += CAM.swayV * dt;
  const side = (m.side || 0) - CAM.sway * (m.swaySide || 0), sl = CAM.sway * (m.swayLook || 0);
  _cp.set(CAM.rig.x - sy * m.back + cy * side, CAM.rig.y + m.up - s.pitch * m.back * 0.45, CAM.rig.z - cy * m.back - sy * side);
  _cl.set(s.x + s.fwd.x * m.ahead + cy * sl, s.y + s.bob + m.lift + s.fwd.y * m.ahead * 0.7, s.z + s.fwd.z * m.ahead - sy * sl);
  let fov = m.fov + s.boostK * 9, dof = 0;
  if (game.mode === 'title' || game.mode === 'intro') {
    titlePose(game.t, _tpos, _tlook);
    let e = game.mode === 'title' ? 0 : sat(game.modeT / 2.4);
    e = e * e * (3 - 2 * e);
    /* swing round the sleigh rather than cutting through it: move the angle and the distance about the rig */
    const a0 = Math.atan2(_tpos.x - CAM.rig.x, _tpos.z - CAM.rig.z), r0 = Math.hypot(_tpos.x - CAM.rig.x, _tpos.z - CAM.rig.z);
    const a1 = Math.atan2(_cp.x - CAM.rig.x, _cp.z - CAM.rig.z), r1 = Math.hypot(_cp.x - CAM.rig.x, _cp.z - CAM.rig.z);
    const da = (((a1 - a0) % TAU) + TAU) % TAU, a = a0 + da * e, r = lerp(r0, r1, e);
    _cp.set(CAM.rig.x + Math.sin(a) * r, lerp(_tpos.y, _cp.y, e), CAM.rig.z + Math.cos(a) * r);
    _cl.lerpVectors(_tlook, _cl, e);
    fov = lerp(TITLE_CAM.fov, fov, e);
    dof = 1 - e;
  } else if (game.mode === 'sunrise' || game.mode === 'end') {
    const e = smoothstep(0, 1, game.modeT / 6);
    _bk.set(-s.fwd.x, 0, -s.fwd.z);
    _cp.addScaledVector(_bk, e * 13);
    _cp.y += e * 5;
  }

  const kp = 1 - Math.exp(-(game.mode === 'title' ? 30 : 11) * dt);
  _cq.copy(_cp);
  camSolve(_cp, true);
  /* when a wall shortens the boom or swings it up over the sleigh, look nearer the sleigh so that it stays in the picture */
  _an.set(s.x, s.y + 1.1, s.z);
  const kLook = 0.45 + 0.55 * sat(_cp.distanceTo(_an) / Math.max(1e-3, _cq.distanceTo(_an)));
  const raise = sat((Math.atan2(_cp.y - _an.y, Math.hypot(_cp.x - _an.x, _cp.z - _an.z)) - Math.atan2(_cq.y - _an.y, Math.hypot(_cq.x - _an.x, _cq.z - _an.z))) / 0.7);
  const kl = kLook * (1 - 0.45 * raise);
  _cl.set(s.x + (_cl.x - s.x) * kl, s.y + (_cl.y - s.y) * kl, s.z + (_cl.z - s.z) * kl);
  CAM.pos.lerp(_cp, kp);
  CAM.look.lerp(_cl, kp);
  const g = groundFast(CAM.pos.x, CAM.pos.z) + 1.3;
  if (CAM.pos.y < g) CAM.pos.y = g;
  camSolve(CAM.pos, false);   /* whatever the easing did, the camera itself is never inside a building */
  c.position.copy(CAM.pos);
  if (CAM.shake > 0) {
    CAM.shake = Math.max(0, CAM.shake - dt * 1.6);
    c.position.x += Math.sin(game.t * 71) * CAM.shake * 0.25;
    c.position.y += Math.sin(game.t * 93 + 1) * CAM.shake * 0.25;
  }
  c.lookAt(CAM.look);
  CAM.roll = damp(CAM.roll, -s.roll * (m.rollK === undefined ? 0.3 : m.rollK) + CAM.sway * (m.swayRoll || 0), 4, dt);
  c.rotateZ(CAM.roll);
  const nf = damp(c.fov, fov, 5, dt);
  if (Math.abs(nf - c.fov) > 0.01) { c.fov = nf; c.updateProjectionMatrix(); }
  const f = Post.matFinal.uniforms;
  f.uDof.value = dof;
  f.uFocus.value = c.position.distanceTo(CAM.look);
  f.uFocusRange.value = 34;
}

/* ---- HUD ------------------------------------------------------------------------- */
const HUD = { el: {}, last: {}, popups: 0, endScore: 0, endT: 0 };
function hudInit() {
  for (const id of ['hud', 'score', 'combo', 'combobar', 'time', 'timebar', 'presents', 'bells', 'boost', 'hint', 'title', 'end', 'finalScore',
    'endPresents', 'endBells', 'endCombo', 'endMsg', 'again', 'popups', 'toast', 'pause', 'fade', 'share', 'mute', 'badge', 'btnBoost', 'frost', 'warn']) HUD.el[id] = document.getElementById(id);
  HUD.el.again.addEventListener('click', (e) => { e.stopPropagation(); if (game.mode === 'end') onConfirm(); });
  HUD.el.pause.addEventListener('click', () => { if (game.paused) togglePause(); });
  /* these sit on top of the game: a tap on one of them must not also start or restart a flight */
  HUD.el.share.addEventListener('click', (e) => { e.stopPropagation(); window.open(shareUrl(), '_blank', 'noopener'); });
  HUD.el.mute.addEventListener('pointerdown', (e) => e.stopPropagation());
  HUD.el.mute.addEventListener('click', (e) => { e.stopPropagation(); sndMute(!Snd.muted); });
  HUD.el.badge.addEventListener('pointerdown', (e) => e.stopPropagation());
  syncMute();
}
function syncMute() {
  const b = HUD.el.mute;
  if (!b) return;
  b.classList.toggle('off', Snd.muted);
  b.setAttribute('aria-pressed', String(Snd.muted));
  b.setAttribute('aria-label', Snd.muted ? 'Sound off' : 'Sound on');
}
/* The address the "Share on X" button opens: the result, plus the game's address when it has one. */
function shareUrl() {
  const text = 'I delivered ' + game.presents + '/' + GAME.HOUSES + ' presents and scored ' + Math.round(game.score).toLocaleString('en-US') + ' in LAST SLEIGH';
  let url = GAME_URL;
  if (!url && (location.protocol === 'http:' || location.protocol === 'https:') && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) url = location.href.split('#')[0];
  return 'https://x.com/intent/post?text=' + encodeURIComponent(text) + (url ? '&url=' + encodeURIComponent(url) : '');
}
function hudSet(id, v) {
  if (HUD.last[id] !== v) { HUD.last[id] = v; HUD.el[id].textContent = v; }
}
function hudUpdate(dt) {
  hudSet('score', String(game.score));
  hudSet('presents', String(game.presents));
  hudSet('bells', String(game.bells));
  const t = Math.max(0, Math.ceil(game.time));
  hudSet('time', Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'));
  const w = (sat(game.time / GAME.DURATION) * 100).toFixed(1) + '%';
  if (HUD.last.bar !== w) { HUD.last.bar = w; HUD.el.timebar.style.width = w; }
  const low = t <= 30 && game.mode === 'play';
  if (HUD.last.low !== low) { HUD.last.low = low; HUD.el.time.classList.toggle('low', low); }
  const combo = game.combo > 1 && game.mode === 'play';
  if (HUD.last.combo !== combo) { HUD.last.combo = combo; HUD.el.combo.classList.toggle('on', combo); }
  if (combo) {
    hudSet('combo', '×' + game.combo);
    const cw = (sat(game.comboT / COMBO_WINDOW) * 100).toFixed(0) + '%';
    if (HUD.last.cw !== cw) { HUD.last.cw = cw; HUD.el.combobar.style.width = cw; }
  }
  const bp = sleigh.boostCd > 0 ? 1 - sat(sleigh.boostCd / (GAME.BOOST_TIME + GAME.BOOST_COOLDOWN)) : 1;
  const bs = bp >= 1 ? 'ready' : bp.toFixed(2);
  if (HUD.last.bp !== bs) { HUD.last.bp = bs; HUD.el.boost.style.setProperty('--p', bp); HUD.el.boost.classList.toggle('ready', bp >= 1); HUD.el.btnBoost.classList.toggle('cool', bp < 1); }
  const hint = game.mode === 'play' && game.hintT < 12;
  if (HUD.last.hint !== hint) { HUD.last.hint = hint; HUD.el.hint.classList.toggle('on', hint); }
  if (game.mode === 'end') {
    HUD.endT += dt;
    const k = sat(HUD.endT / 1.6);
    hudSet('finalScore', String(Math.round(HUD.endScore * (1 - Math.pow(1 - k, 3)))));
  }
  frostHud();
}
const _hv = new T.Vector3();
function hudPopup(x, y, z, text, gold) {
  _hv.set(x, y, z).project(camera);
  if (_hv.z > 1 || _hv.z < -1 || HUD.popups > 10) return;
  const el = document.createElement('div');
  /* deliveries take the next festive colour; a bell is always gold */
  el.className = 'popup ' + (gold === 'ice' ? 'ice' : gold === 'bad' ? 'bad' : gold ? 'c' + (HUD.popN = ((HUD.popN || 0) + 1) % 5) : 'gold');
  el.textContent = text;
  el.style.left = ((_hv.x * 0.5 + 0.5) * 100).toFixed(2) + '%';
  el.style.top = ((-_hv.y * 0.5 + 0.5) * 100).toFixed(2) + '%';
  HUD.el.popups.appendChild(el);
  HUD.popups++;
  el.addEventListener('animationend', () => { el.remove(); HUD.popups--; });
}
let toastTimer = 0;
function hudToast(text) {
  const el = HUD.el.toast;
  el.textContent = text;
  el.classList.remove('on');
  void el.offsetWidth;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}
function showTitle(on) { HUD.el.title.classList.toggle('show', on); }
function showHud(on) { HUD.el.hud.classList.toggle('show', on); }
function showPause(on) { HUD.el.pause.classList.toggle('show', on); }
function fadeIn() {
  const el = HUD.el.fade;
  el.classList.remove('on');
  void el.offsetWidth;
  el.classList.add('on');
}
function showEnd(on) {
  const el = HUD.el.end;
  if (on) {
    const p = game.presents, b = game.bells;
    HUD.el.endPresents.textContent = p + '/' + GAME.HOUSES;
    HUD.el.endBells.textContent = b + '/' + GAME.BELLS;
    HUD.el.endCombo.textContent = game.bestCombo > 1 ? '×' + game.bestCombo : '–';
    HUD.el.endMsg.textContent = p >= GAME.HOUSES ? 'Every chimney in town has its present. A perfect flight!'
      : p >= 30 ? 'The town wakes up to a sleigh-load of presents.'
      : p >= 15 ? 'A few chimneys are still waiting for next year.'
      : 'The sun beat you to it this time.';
    HUD.endScore = game.score;
    HUD.endT = 0;
    HUD.el.finalScore.textContent = '0';
  }
  el.classList.toggle('show', on);
}

/* --------------------------------------------------------------------------
   13. Start-up and the main loop
   -------------------------------------------------------------------------- */
const canvas = document.getElementById('view');
let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
} catch (err) {
  loadSet(0, 'This game needs WebGL 2. Please try a recent version of Chrome, Edge or Firefox.');
  throw err;
}
renderer.setPixelRatio(1);
renderer.info.autoReset = false;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(58, 1, 0.5, PHONE ? 760 : 4000);

/* Resolution steps the game falls back through if the frame rate drops. */
const QUALITY = [{ scale: 1.0, samples: 4 }, { scale: 0.85, samples: 4 }, { scale: 0.72, samples: 2 }, { scale: 0.6, samples: 0 }, { scale: 0.5, samples: 0 }];
const view = { w: 0, h: 0, level: 0, locked: false, acc: 0, n: 0, cool: 2, failed: {}, fps: 0 };
/* Phones: geometry steps that follow the resolution ladder (level 0 is the desktop scene, 1 to 3 are phones only). */
const GEO = { level: 0, snow: null, fogMul: 1, near: 175 };
const GEO_NEAR = [0, 175, 125, 85], GEO_FOG = [1, 2.1, 2.6, 3.2], GEO_FAR = [4000, 760, 640, 540];
const geoFor = (level) => (PHONE ? (level >= 3 ? 3 : level >= 2 ? 2 : 1) : 0);
function applyGeo(g) {
  if (!PHONE || g === GEO.level) return;
  GEO.level = g;
  if (GEO.snow) GEO.snow.instanceCount = [4500, 3200, 2400][g - 1];
  const lods = RIG.lods;
  if (lods) for (const d of RIG.deer) {
    const L = lods[g - 1];
    d.mesh.geometry = L.body; d.lodAntlers.geometry = L.antlers; d.lodCollar.geometry = L.collar[d.lodInn];
  }
  GEO.fogMul = GEO_FOG[g]; GEO.near = GEO_NEAR[g];
  camera.far = GEO_FAR[g]; FXU.uFar.value = GEO_FAR[g]; camera.updateProjectionMatrix();
  U.uFogDensity.value = dawnNumber(game.dawn, 'fog') * GEO.fogMul;
  if (HOUSE_LOD.groups.length) updateHouseLod(camera.position.x, camera.position.z, GEO.near);
  cullUpdate(camera);
}
function setLevel(l) { view.level = l; resize(); applyGeo(geoFor(l)); }
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5), q = QUALITY[view.level];
  const w = Math.max(2, Math.round(innerWidth * dpr * q.scale)), h = Math.max(2, Math.round(innerHeight * dpr * q.scale));
  if (w === view.w && h === view.h) return;
  view.w = w; view.h = h;
  renderer.setSize(w, h, false);
  Post.samples = q.samples;
  Post.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

/* ---- Build the world ------------------------------------------------------------- */
let buildMs = 0;
/* The world is built in a few stages with a pause between them, so the loading bar can move while it happens.
   The order of the calls is the order the scenery was laid out in: the seeded random numbers depend on it. */
async function boot() {
  const t0 = performance.now();
  const paint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  const stages = [
    ['Lighting the sky', () => { U.uNoise.value = makeNoiseTexture(256); Post.init(renderer); resize(); buildSky(scene); initPads(); }],
    ['Raising the mountains', () => { buildTerrain(scene); const hm = buildHeightMap(); buildIce(scene, hm); scatterTrees(); plantCabinPines(); buildPines(scene); buildRocks(scene); }],
    ['Building the town', () => { buildHouses(scene); buildCabins(scene); buildChurch(scene); buildBridge(scene); buildLighthouse(scene); buildViaduct(scene); buildTrain(scene); }],
    ['Hanging the lights', () => { placeLamps(); buildSquare(scene); buildLamps(scene); buildDecor(scene); buildBulbs(scene); buildGlows(scene); }],
    ['Painting the snow', () => { paintGround(renderer); treeGridBuild(); colGridBuild(); }],
    ['Harnessing the reindeer', () => { buildRig(scene); buildPresents(scene); buildAim(scene); buildBells(scene); buildSnow(scene); fxInit(scene); buildFrost(scene); fxGlitter(0, -400, 0, 3); }],
    ['Almost ready', () => { hudInit(); applyDawn(0); camSnap(); setMode('title'); updateCamera(1); CAM.vel.set(0, 0, 0); updateGame(1 / 60); applyGeo(geoFor(view.level)); }]
  ];
  touchInit();
  /* phones and tablets start one step down the quality ladder, and settle lower by themselves if they need to */
  view.level = TOUCH.on ? 1 : 0; view.cool = TOUCH.on ? 1 : 2;
  if (PHONE) terrain.N = 160;   /* about a third of the ground triangles */
  for (let i = 0; i < stages.length; i++) {
    loadSet(i / stages.length, stages[i][0]);
    await paint();
    stages[i][1]();
  }
  loadSet(1, 'Ready');
  await paint();
  buildMs = performance.now() - t0;
}

/* ---- Loop ------------------------------------------------------------------------ */
let last = performance.now();
function adapt(raw) {
  if (view.locked || game.frozen || game.paused || touchPortrait() || raw > 0.25) return;
  view.acc += raw; view.n++;
  if (view.acc < 1.5) return;
  const avg = view.acc / view.n;
  view.acc = 0; view.n = 0;
  view.fps = 1 / avg;
  if (view.cool > 0) { view.cool--; return; }
  const slow = TOUCH.on ? 0.0185 : 0.0205;   /* on a phone, step down as soon as a noticeable share of frames is late */
  if (avg > slow && view.level < QUALITY.length - 1) { view.failed[view.level] = true; view.level++; view.cool = 2; setLevel(view.level); }
  else if (avg < 0.0118 && view.level > 0 && !view.failed[view.level - 1]) { view.level--; view.cool = 4; setLevel(view.level); }
}
function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.max(0, (now - last) / 1000);   /* the first frame's timestamp can be older than "last": never step backwards */
  last = now;
  if (document.hidden) return;
  if (touchPortrait()) {   /* the rotate hint covers the screen: nothing to draw, so the phone can rest */
    if (view.frames === undefined) { view.frames = 0; loadDone(); }
    view.frames++;
    return;
  }
  if (!game.frozen && !game.paused) updateGame(Math.min(raw, 0.05));
  U.uTime.value = game.t;
  renderer.info.reset();
  Post.render(scene, camera);
  adapt(raw);
  if (view.frames === undefined) { view.frames = 0; loadDone(); }
  view.frames++;
  if (PHONE && view.frames % 3 === 0) { cullUpdate(camera); updateHouseLod(camera.position.x, camera.position.z, GEO.near); }
}
boot().then(() => {
  requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => { if (document.hidden && game.mode === 'play' && !game.paused) togglePause(); });
  window.__LS.buildMs = buildMs;
  window.__LS.ready = true;
}).catch((err) => {
  console.error(err);
  loadSet(1, 'Something went wrong while building the world. Please reload the page.');
});

/* ---- Hooks for automated play-testing --------------------------------------------- */
window.__LS = {
  ready: false, game, sleigh, camera, renderer, scene, U, Post, T, applyDawn, CAM, CAM_MODES, AIM, BELLS, CHIMNEYS, COLLIDERS, TREES, PRESENTS, RIG, FX, FIREWORKS, FROST, view, buildMs, fxDelivery, fxBurst,
  Snd, TOUCH, adapt, shareUrl, touchPortrait, geo: GEO, applyGeo, cull() { if (PHONE) { cullUpdate(camera); updateHouseLod(camera.position.x, camera.position.z, GEO.near); } },
  cabins: CABINS, route, START,
  start: startGame, restart, setMode,
  freeze(b) { game.frozen = b; },
  step(dt, n) { for (let i = 0; i < (n || 1); i++) updateGame(dt); U.uTime.value = game.t; },
  setInput(o) { game.auto = o; },
  setQuality(l) { view.locked = true; setLevel(l); },
  setTime(t) { game.time = t; },
  teleport(x, y, z, yaw, pitch) { sleigh.x = x; sleigh.y = y; sleigh.z = z; if (yaw !== undefined) sleigh.yaw = yaw; if (pitch !== undefined) sleigh.pitch = pitch; camSnap(); },
  camMode(i) { game.camMode = i; },
  freeCam(pos, look, fov) {
    CAM.free = pos ? { pos: new T.Vector3(pos[0], pos[1], pos[2]), look: new T.Vector3(look[0], look[1], look[2]), fov: fov || 58 } : null;
    if (CAM.free) { camera.position.copy(CAM.free.pos); camera.lookAt(CAM.free.look); camera.fov = CAM.free.fov; camera.updateProjectionMatrix(); Post.matFinal.uniforms.uDof.value = 0; }
  },
  stats() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, programs: renderer.info.programs.length, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }; },
  state() {
    return {
      mode: game.mode, time: game.time, dawn: game.dawn, score: game.score, presents: game.presents, bells: game.bells, combo: game.combo, best: game.bestCombo,
      pos: [sleigh.x, sleigh.y, sleigh.z], yaw: sleigh.yaw, pitch: sleigh.pitch, speed: sleigh.speed, fps: view.fps, level: view.level,
      lock: AIM.lock ? CHIMNEYS.indexOf(AIM.lock) : -1, aim: [AIM.x, AIM.y, AIM.z], particles: [FX.puffs.count, FX.sparks.count], size: [view.w, view.h]
    };
  },
  info() { return { chimneys: CHIMNEYS.length, bells: BELLS.length, trees: TREES.length, colliders: COLLIDERS.length, trackLen: track.len, routeLen: route.len }; },
  hitTest(x, y, z, r) { const p = new T.Vector3(); _c.set(x, y, z); collideSphere(_c, r || 1, p); return [p.x, p.y, p.z]; },
  camBlocked(x, y, z, m) { return camBlocked(x, y, z, m === undefined ? CAM_MARGIN : m); },
  ground(x, z) { return groundFast(x, z); },
  harnessClearance(exact) { return harnessClearance(exact); },
  hudPopup(x, y, z, text, gold) { hudPopup(x, y, z, text, gold); },
  deerInfo() { return { ms: RIG.deerMs, verts: RIG.deerVerts, tris: RIG.deerTris }; },
  frostInfo() {
    const F = FROST;
    return { state: F.state, t: F.t, clock: F.clock, next: F.next, visitT: F.visitT, pos: [F.pos.x, F.pos.y, F.pos.z], dist: F.pos.distanceTo(new T.Vector3(sleigh.x, sleigh.y, sleigh.z)), streak: F.streak,
      visits: F.visits, steals: F.steals, hits: F.hits, shakes: F.shakes, escapes: F.escapes, proofs: F.proofs, throws: F.throws, thrown: F.thrown, freezes: F.freezes,
      frozen: F.frozen ? CHIMNEYS.indexOf(F.frozen) : -1, frozenT: F.frozenT, lock: F.lock, slowT: sleigh.slowT };
  },
  frostVisit() { if (FROST.state === 'away') frostArrive(); },
  frostFreezeAt(i) { frostFreeze(CHIMNEYS[i]); }
};
})();

