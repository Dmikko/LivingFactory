import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Point = [number, number, number];
export const sites: Point[] = [
  [-7.3, 0, -4.5],
  [4.45, 0, -4.9],
  [-4.7, 0, 4.8],
  [7.55, 0, 4.3],
];
const clay = new T.MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.95,
});
const palette = {
  wood: "#92613c",
  dark: "#51473a",
  cream: "#fff0cc",
  glass: "#477779",
  brick: "#ce764e",
  metal: "#526f7b",
};
const { wood, dark, cream, glass, brick, metal } = palette;

// Bake static parts into one colored mesh per island, preserving island-level picking.
class Model {
  parts: T.BufferGeometry[] = [];
  add(
    shape: T.BufferGeometry,
    c: string,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const geo = shape.index ? shape.toNonIndexed() : shape;
    if (geo !== shape) shape.dispose();
    geo.deleteAttribute("uv");
    geo.computeVertexNormals();
    geo.applyMatrix4(
      new T.Matrix4().compose(
        new T.Vector3(x, y, z),
        new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)),
        new T.Vector3(1, 1, 1),
      ),
    );
    const tint = new T.Color(c),
      rgb = new Float32Array(geo.getAttribute("position").count * 3);
    for (let i = 0; i < rgb.length; i += 3) {
      rgb[i] = tint.r;
      rgb[i + 1] = tint.g;
      rgb[i + 2] = tint.b;
    }
    geo.setAttribute("color", new T.BufferAttribute(rgb, 3));
    this.parts.push(geo);
  }
  box(
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rz = 0,
  ) {
    this.add(new T.BoxGeometry(w, h, d), c, x, y, z, 0, 0, rz);
  }
  tube(
    c: string,
    x: number,
    y: number,
    z: number,
    top: number,
    base: number,
    h: number,
    n = 10,
  ) {
    this.add(new T.CylinderGeometry(top, base, h, n), c, x, y, z);
  }
  gem(
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    this.add(
      new T.IcosahedronGeometry(1, 0).scale(w, h, d),
      c,
      x,
      y,
      z,
      0,
      x * 0.8,
    );
  }
  bar(c: string, a: Point, b: Point, thickness: number) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b),
      dir = end.clone().sub(start);
    const shape = new T.CylinderGeometry(thickness, thickness, dir.length(), 6);
    shape.applyQuaternion(
      new T.Quaternion().setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        dir.normalize(),
      ),
    );
    const mid = start.lerp(end, 0.5);
    this.add(shape, c, mid.x, mid.y, mid.z);
  }
  finish() {
    const geometry = mergeGeometries(this.parts)!;
    this.parts.forEach((g) => g.dispose());
    const mesh = new T.Mesh(geometry, clay);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}
function random(seed: number) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function geology(m: Model, index: number) {
  const rand = random(720 + index),
    n = 13;
  const radial = Array.from({ length: n }, () => 0.9 + rand() * 0.16);
  const layers = [
    [1, 0.12],
    [1, -0.14],
    [0.98, -0.45],
    [0.93, -1.18],
    [0.7, -2.06],
    [0.2, -2.84],
  ];
  const stones = [
    "#8a7b60",
    "#ac9979",
    "#a18b6e",
    "#796e5e",
    "#bbab8b",
    "#98836d",
  ];
  const rings = layers.map(([r, y], layer) =>
    radial.map((v, j): Point => {
      const a = (j / n) * Math.PI * 2;
      return [
        Math.cos(a) * 3.46 * r * v + (layer > 2 ? rand() * 0.25 : 0),
        y + (layer > 1 ? rand() * 0.2 : 0),
        Math.sin(a) * 2.63 * r * v,
      ];
    }),
  );
  const tri = (a: Point, b: Point, c: Point, color: string) => {
    const g = new T.BufferGeometry().setAttribute(
      "position",
      new T.Float32BufferAttribute([...a, ...b, ...c], 3),
    );
    m.add(g, color, 0, 0, 0);
  };
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    tri(
      [0, 0.12, 0],
      rings[0][k],
      rings[0][j],
      ["#b7cf76", "#aec96a", "#b3cf70"][j % 3],
    );
    for (let l = 0; l < rings.length - 1; l++) {
      const color = () =>
        l === 0
          ? "#87a459"
          : l === 1
            ? "#b9aa75"
            : stones[Math.floor(rand() * stones.length)];
      tri(rings[l][j], rings[l][k], rings[l + 1][k], color());
      tri(rings[l][j], rings[l + 1][k], rings[l + 1][j], color());
    }
  }
  for (const [x, z, scale] of [
    [-1.67, 1.26, 0.77],
    [0.58, 1.48, 0.93],
    [1.81, 0.42, 0.66],
  ]) {
    m.gem("#93816b", x, -1.65, z, 0.62 * scale, 1.12 * scale, 0.54 * scale);
  }
  for (let j = 0; j < 32; j++) {
    const a = rand() * Math.PI * 2,
      r = 0.7 + rand() * 0.19,
      x = Math.cos(a) * 3.4 * r,
      z = Math.sin(a) * 2.63 * r;
    if (j % 4 === 0) m.gem("#99a28a", x, 0.23, z, 0.26, 0.17, 0.2);
    else {
      m.tube("#75954f", x, 0.24, z, 0, 0.07, 0.24, 4);
      m.gem(
        j % 2 ? "#f6cd67" : "#fff0ba",
        x + 0.06,
        0.34,
        z,
        0.075,
        0.07,
        0.075,
      );
    }
  }
  for (let j = 0; j < 7; j++)
    m.box(
      "#d6bd90",
      -0.9 + j * 0.31,
      0.135,
      1.39 + Math.sin(j * 0.48) * 0.15,
      0.39,
      0.035,
      0.57,
    );
  if (index === 2) {
    for (let i = 0; i < 4; i++) {
      const z = 1.99 + i * 0.055;
      m.box(
        i % 2 ? "#aad4ca" : "#7fbeb8",
        -1.17 + i * 0.13,
        -0.84 - i * 0.1,
        z,
        0.14,
        2.05 + i * 0.2,
        0.11,
      );
      m.gem("#b2d8cf", -1.17 + i * 0.13, -2.1 - i * 0.14, z, 0.06, 0.15, 0.06);
    }
  }
}
function pine(m: Model, x: number, z: number, h: number) {
  m.tube(wood, x, 0.15 + h * 0.24, z, 0.09, 0.13, h * 0.48, 6);
  for (let n = 0; n < 3; n++)
    m.tube(
      ["#537d52", "#639257", "#82aa60"][n],
      x,
      0.2 + h * (0.47 + n * 0.19),
      z,
      0,
      h * (0.34 - n * 0.07),
      h * (0.62 - n * 0.07),
      7,
    );
}
function tree(m: Model, x: number, z: number, h: number) {
  m.tube(wood, x, 0.65, z, 0.12, 0.16, 1.1, 7);
  m.gem("#92b655", x, h * 0.63, z, h * 0.43, h * 0.5, h * 0.4);
  m.gem("#b1c965", x - 0.26, h * 0.78, z + 0.04, h * 0.29, h * 0.34, h * 0.3);
}
function fence(m: Model, x: number, z: number, n: number) {
  m.box("#d2ba83", x + (n - 1) * 0.21, 0.55, z, (n - 1) * 0.42, 0.1, 0.09);
  for (let i = 0; i < n; i++) {
    m.box("#b99f71", x + i * 0.42, 0.42, z, 0.12, 0.59, 0.12);
    m.tube("#dfc995", x + i * 0.42, 0.75, z, 0, 0.095, 0.12, 4);
  }
}
function window(m: Model, x: number, y: number, z: number, w = 0.48) {
  m.box(cream, x, y, z, w + 0.13, 0.64, 0.1);
  m.box(glass, x, y, z + 0.06, w, 0.49, 0.06);
  m.box("#d7bd8d", x, y, z + 0.11, 0.045, 0.5, 0.04);
  m.box(wood, x, y - 0.32, z + 0.05, w + 0.19, 0.09, 0.19);
}
function gable(
  m: Model,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  roof: string,
) {
  const a = new T.Shape();
  a.moveTo(-w / 2, 0);
  a.lineTo(0, h);
  a.lineTo(w / 2, 0);
  a.closePath();
  m.add(
    new T.ExtrudeGeometry(a, { depth: d, bevelEnabled: false }),
    cream,
    x,
    y,
    z - d / 2,
  );
  const slope = Math.atan2(h, w / 2),
    length = Math.hypot(w / 2, h) + 0.17;
  for (const sign of [-1, 1]) {
    m.box(
      roof,
      x + (sign * w) / 4,
      y + h / 2 + 0.065,
      z,
      length,
      0.16,
      d + 0.27,
      -sign * slope,
    );
    for (let i = 0; i < 4; i++)
      m.box(
        roof,
        x + (sign * w) / 4,
        y + h / 2 + 0.155,
        z - d / 2 + (i * d) / 3,
        length,
        0.05,
        0.045,
        -sign * slope,
      );
  }
}
function cottage(m: Model) {
  m.box("#b7a285", 0, 0.34, -0.15, 2.32, 0.4, 1.65);
  m.box("#eed6a1", 0, 1.1, -0.15, 2.15, 1.42, 1.52);
  for (const x of [-1, 0, 1]) m.box(wood, x, 1.12, 0.64, 0.12, 1.43, 0.13);
  m.box(wood, 0, 1.72, 0.63, 2.2, 0.14, 0.14);
  window(m, -0.59, 1.15, 0.64);
  window(m, 0.57, 1.15, 0.64);
  gable(m, 0, 1.83, -0.16, 2.44, 1.84, 0.93, "#cb6945");
  m.box(brick, 0.72, 2.56, -0.55, 0.32, 1.0, 0.36);
  m.box("#e4aa7a", 0.72, 3.03, -0.55, 0.43, 0.14, 0.46);
  m.box("#e3c393", -1.15, 0.76, 0.25, 0.82, 1.2, 1.16);
  gable(m, -1.15, 1.36, 0.25, 1.05, 1.32, 0.51, "#b56445");
  m.box(dark, -1.16, 0.63, 0.85, 0.42, 0.82, 0.09);
  // A timber survey windmill gives the planning atelier a readable skyline.
  m.bar(wood, [-0.03, 2.2, 0.73], [-0.03, 2.2, 0.99], 0.11);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.41;
    const dx = Math.sin(a),
      dy = Math.cos(a);
    m.bar(
      dark,
      [-0.03, 2.2, 1.0],
      [-0.03 + dx * 0.94, 2.2 + dy * 0.94, 1.0],
      0.045,
    );
    m.box(
      "#f5dfae",
      -0.03 + dx * 0.62 + 0.08 * dy,
      2.2 + dy * 0.62 - 0.08 * dx,
      1.02,
      0.19,
      0.56,
      0.055,
      -a,
    );
  }
  m.gem("#ab7951", -0.03, 2.2, 1.08, 0.13, 0.13, 0.09);
  m.box(wood, 1.62, 0.62, 0.74, 0.97, 0.14, 0.68);
  m.box("#f5e5b3", 1.62, 0.71, 0.74, 0.73, 0.04, 0.47);
  for (const x of [1.29, 1.92]) m.box(dark, x, 0.37, 0.74, 0.13, 0.5, 0.39);
}
function workshop(m: Model) {
  m.box("#beb5a0", -0.25, 0.35, 0, 2.45, 0.43, 1.7);
  m.box("#e2c5a0", -0.25, 1, 0, 2.37, 1.14, 1.55);
  gable(m, -0.25, 1.57, 0, 2.6, 1.84, 0.65, "#557c91");
  m.box(metal, -0.17, 0.94, 0.8, 1.08, 1.03, 0.12);
  for (let i = 0; i < 5; i++)
    m.box("#89a5a7", -0.17, 0.65 + i * 0.14, 0.89, 0.87, 0.045, 0.045);
  window(m, -1.02, 1.1, 0.8, 0.35);
  window(m, 0.73, 1.1, 0.8, 0.32);
  for (const [x, h] of [
    [1.12, 2.95],
    [1.65, 2.36],
  ]) {
    m.tube("#ae7759", x, h / 2 + 0.15, -0.5, 0.255, 0.33, h, 10);
    for (let i = 0; i < 4; i++)
      m.tube(
        i === 3 ? metal : "#d5a17b",
        x,
        0.5 + (i * (h - 0.42)) / 3,
        -0.5,
        0.34,
        0.34,
        0.14,
        10,
      );
    m.tube("#414b4a", x, h + 0.16, -0.5, 0.22, 0.22, 0.025, 10);
  }
  for (const x of [-1.65, -1.99]) {
    m.tube(metal, x, 0.63, 0.47, 0.25, 0.26, 0.97);
    m.tube("#b4c6bc", x, 1.11, 0.47, 0.21, 0.27, 0.13);
  }
}
function laboratory(m: Model) {
  m.tube("#a4ae99", -0.48, 0.4, 0, 1.08, 1.14, 0.54, 12);
  m.tube("#eadfc3", -0.48, 1.03, 0, 0.98, 0.99, 0.85, 12);
  m.tube("#6d9b95", -0.48, 1.52, 0, 1.06, 1.09, 0.16, 12);
  m.add(
    new T.SphereGeometry(1.02, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2),
    "#71a7a2",
    -0.48,
    1.57,
    0,
  );
  m.box("#50787c", -0.48, 2.22, 0.39, 0.25, 0.25, 0.78);
  m.bar(metal, [-0.43, 2.39, 0.04], [-1.38, 2.94, 0.64], 0.2);
  m.bar("#dac592", [-1.25, 2.87, 0.55], [-1.45, 2.98, 0.68], 0.25);
  m.bar("#526d79", [-1.45, 2.98, 0.68], [-1.48, 3, 0.7], 0.205);
  m.box(cream, 0.98, 0.79, 0.09, 1.1, 1.23, 1.2);
  gable(m, 0.98, 1.4, 0.09, 1.29, 1.4, 0.5, "#79a997");
  window(m, 0.98, 0.99, 0.71);
  window(m, -0.52, 1.03, 0.95);
  for (let i = 0; i < 3; i++)
    m.box("#b7a98a", -0.51, 0.21 + i * 0.1, 1.42 - i * 0.16, 0.7, 0.15, 0.22);
}
function station(m: Model) {
  m.box("#c6b8a1", -0.58, 0.35, 0.1, 1.7, 0.43, 1.27);
  m.box("#f1d9ae", -0.58, 0.91, 0.1, 1.56, 0.82, 1.16);
  gable(m, -0.58, 1.34, 0.1, 1.77, 1.41, 0.66, "#bf7959");
  window(m, -0.59, 0.96, 0.71);
  const x = 0.87,
    z = -0.24;
  m.tube("#b8a485", x, 0.34, z, 0.63, 0.79, 0.42, 8);
  for (let i = 0; i < 5; i++)
    m.tube(
      i % 2 ? "#c87b56" : "#f2deb7",
      x,
      0.73 + i * 0.41,
      z,
      0.57 - i * 0.052,
      0.62 - i * 0.052,
      0.415,
      8,
    );
  m.tube(metal, x, 2.63, z, 0.6, 0.53, 0.15, 8);
  m.tube("#e7bb65", x, 2.96, z, 0.37, 0.38, 0.51, 8);
  for (let i = 0; i < 6; i++)
    m.box(
      metal,
      x + Math.cos((i * Math.PI) / 3) * 0.38,
      2.96,
      z + Math.sin((i * Math.PI) / 3) * 0.38,
      0.06,
      0.54,
      0.06,
    );
  m.tube("#516e72", x, 3.36, z, 0.06, 0.63, 0.35, 8);
  m.bar(metal, [x, 3.45, z], [x, 3.97, z], 0.035);
  for (let i = 0; i < 2; i++) {
    m.box(wood, -1.73 + i * 0.48, 0.41, 0.8, 0.42, 0.48, 0.43);
    m.box("#dbb17d", -1.73 + i * 0.48, 0.43, 1.03, 0.36, 0.06, 0.04, 0.7);
  }
}
export function island(index: number) {
  const m = new Model();
  geology(m, index);
  [cottage, workshop, laboratory, station][index](m);
  pine(m, -2.02, -0.85, 2.25);
  pine(m, -2.52, -0.31, 1.54);
  pine(m, 1.65, -1.26, 1.78);
  if (index % 2) pine(m, 2.26, 0.61, 1.21);
  else tree(m, 2.17, -0.25, 1.65);
  fence(m, -2.24, 1.14, 4);
  fence(m, 1.01, -1.69, 3);
  const flag = ["#db9564", "#6796b9", "#a492b8", "#d3aa5e"][index];
  m.bar(wood, [-1.67, 0.15, 1.56], [-1.67, 1.65, 1.56], 0.047);
  m.box(flag, -1.37, 1.44, 1.56, 0.6, 0.33, 0.035);
  const mesh = m.finish();
  mesh.rotation.y = [-0.37, -0.48, -0.4, -0.46][index];
  mesh.position.set(...sites[index]);
  return mesh;
}
export function bridge(a: Point, b: Point) {
  const m = new Model(),
    dir = new T.Vector3(b[0] - a[0], 0, b[2] - a[2]).normalize();
  const reach = 1 / Math.sqrt((dir.x / 3.08) ** 2 + (dir.z / 2.36) ** 2);
  const start = new T.Vector3(...a).addScaledVector(dir, reach),
    end = new T.Vector3(...b).addScaledVector(dir, -reach);
  const count = Math.ceil(start.distanceTo(end) / 0.34),
    side = new T.Vector3(-dir.z, 0, dir.x);
  const point = (i: number, offset: number, up: number): Point => {
    const v = start
      .clone()
      .lerp(end, i / count)
      .addScaledVector(side, offset);
    return [v.x, 0.12 - 0.38 * Math.sin((Math.PI * i) / count) + up, v.z];
  };
  for (let i = 0; i <= count; i++) {
    const [x, y, z] = point(i, 0, 0);
    m.add(
      new T.BoxGeometry(0.87, 0.11, 0.27),
      i % 3 === 0 ? "#b29464" : "#c4a376",
      x,
      y,
      z,
      0,
      Math.atan2(dir.x, dir.z),
    );
    for (const s of [-0.4, 0.4]) {
      if (i % 4 === 0 || i === count)
        m.bar(wood, point(i, s, 0), point(i, s, 0.52), 0.038);
      if (i < count)
        m.bar("#958464", point(i, s, 0.47), point(i + 1, s, 0.47), 0.025);
    }
  }
  return m.finish();
}
export function character(index: number) {
  const m = new Model(),
    coat = ["#c8833e", "#4e7998", "#9a74ac", "#ad7756"][index];
  m.box("#454b43", -0.105, 0.12, 0, 0.14, 0.23, 0.18);
  m.box("#454b43", 0.105, 0.12, 0, 0.14, 0.23, 0.18);
  m.box(coat, 0, 0.36, 0, 0.38, 0.36, 0.26);
  for (const s of [-1, 1])
    m.box(coat, s * 0.23, 0.36, 0, 0.12, 0.26, 0.16, s * 0.17);
  m.box("#d9b58c", 0, 0.66, 0, 0.34, 0.31, 0.31);
  m.box("#494c42", 0, 0.69, 0.159, 0.25, 0.095, 0.03);
  m.box("#f0d9a1", 0, 0.72, 0.18, 0.1, 0.035, 0.02);
  m.tube(coat, 0, 0.86, 0, 0.16, 0.25, 0.17, 8);
  m.box(coat, 0, 0.8, 0.06, 0.43, 0.065, 0.38);
  return m.finish();
}
export function cloud() {
  const m = new Model();
  m.gem("#f9fcf5", 0, 0, 0, 1.38, 0.4, 0.65);
  m.gem("#fafdf8", -0.36, 0.25, -0.04, 0.73, 0.51, 0.57);
  m.gem("#f4f9f3", 0.49, 0.16, 0.06, 0.68, 0.43, 0.52);
  const mesh = m.finish();
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
