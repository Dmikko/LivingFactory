import * as T from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { bridge, character, cloud, island, sites } from "./models";
import type { AgentStatus } from "@factory/contracts";
export interface MapData {
  statuses: AgentStatus[];
  visible?: boolean[];
  paused: boolean;
}
const statusColors: Record<AgentStatus, string> = {
  idle: "#b3c4af",
  planning: "#ffd16a",
  working: "#8fc8ff",
  reviewing: "#c9abed",
  blocked: "#ea875e",
  completed: "#aad17a",
};
export function renderWorld(
  host: HTMLDivElement,
  labels: HTMLButtonElement[],
  getData: () => MapData,
  select: (i: number, agent: boolean) => void,
  onFailure: () => void,
) {
  const renderer = new T.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.domElement.setAttribute(
    "aria-label",
    "Interactive 3D factory islands",
  );
  host.prepend(renderer.domElement);
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-15, 15, 8, -8, 0.1, 140);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.enableZoom = false;
  controls.minPolarAngle = 0.76;
  controls.maxPolarAngle = 1.14;
  controls.minAzimuthAngle = -0.34;
  controls.maxAzimuthAngle = 0.34;
  const reset = () => {
    camera.position.set(0, 24, 39);
    controls.target.set(0, 0, 0);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
  };
  reset();
  scene.add(new T.HemisphereLight("#fff9e9", "#a3b1b4", 2.25));
  const sun = new T.DirectionalLight("#fff2d0", 2.45);
  sun.position.set(-10, 19, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -17,
    right: 17,
    top: 17,
    bottom: -17,
  });
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.0003;
  scene.add(sun);
  const meshes = sites.map((_, i) => {
    const mesh = island(i);
    mesh.userData = { index: i, agent: false };
    scene.add(mesh);
    return mesh;
  });
  for (const [a, b] of [
    [0, 1],
    [0, 2],
    [1, 3],
    [2, 3],
  ])
    scene.add(bridge(sites[a], sites[b]));
  for (const [x, y, z, s] of [
    [-12.6, -1.1, 2.0, 0.99],
    [10.9, -1.8, -7.9, 1.2],
    [-0.45, -2.2, 7.3, 0.69],
  ]) {
    const mesh = cloud();
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(s);
    scene.add(mesh);
  }
  const smoke = Array.from({ length: 4 }, () => {
    const puff = new T.Mesh(
      new T.IcosahedronGeometry(1, 0),
      new T.MeshBasicMaterial({
        color: "#dce5dc",
        transparent: true,
        depthWrite: false,
      }),
    );
    scene.add(puff);
    return puff;
  });
  const characters = sites.map(([x, , z], i) => {
    const mesh = character(i);
    mesh.position.set(x + 0.42, 0.17, z + 1.57);
    mesh.rotation.y = -0.34;
    mesh.userData = { index: i, agent: true };
    scene.add(mesh);
    return mesh;
  });
  const marks = characters.map((c) => {
    const mark = new T.Mesh(
      new T.OctahedronGeometry(0.125),
      new T.MeshBasicMaterial(),
    );
    mark.position.copy(c.position);
    mark.position.y = 1.53;
    mark.userData = c.userData;
    scene.add(mark);
    return mark;
  });
  const ghostMat = new T.MeshBasicMaterial({
    color: "#5d8583",
    transparent: true,
    opacity: 0.075,
    depthWrite: false,
  });
  for (const [x, , z] of sites) {
    const shadow = new T.Mesh(new T.CircleGeometry(1, 28), ghostMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(2.9, 2.2, 1);
    shadow.position.set(x + 0.2, -2.78, z - 0.23);
    scene.add(shadow);
  }
  const resize = () => {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    const aspect = width / height,
      half = Math.max(6.95, 13.25 / aspect);
    Object.assign(camera, {
      left: -half * aspect,
      right: half * aspect,
      top: half,
      bottom: -half,
    });
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();
  const ray = new T.Raycaster();
  const pick = (ev: PointerEvent) => {
    const b = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        ((ev.clientX - b.left) / b.width) * 2 - 1,
        1 - ((ev.clientY - b.top) / b.height) * 2,
      ),
      camera,
    );
    return ray.intersectObjects(
      [...meshes, ...characters, ...marks].filter((m) => m.visible),
      false,
    )[0]?.object.userData;
  };
  let down = [0, 0],
    hover = -1;
  const press = (e: PointerEvent) => {
    down = [e.clientX, e.clientY];
  };
  const release = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) {
      const hit = pick(e);
      if (hit) select(hit.index, hit.agent);
    }
  };
  const move = (e: PointerEvent) => {
    const hit = pick(e);
    hover = hit?.index ?? -1;
    renderer.domElement.style.cursor = hit ? "pointer" : "grab";
  };
  const leave = () => {
    hover = -1;
  };
  const canvas = renderer.domElement;
  canvas.addEventListener("pointerdown", press);
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("webglcontextlost", onFailure);
  let frame = 0,
    elapsed = 0,
    last = performance.now();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const animate = (now: number) => {
    const data = getData();
    if (!data.paused && !reduced.matches)
      elapsed += Math.min(now - last, 100) / 1000;
    last = now;
    controls.update();
    smoke.forEach((puff, i) => {
      const phase = (elapsed * 0.42 + i / 4) % 1;
      puff.visible = data.statuses[1] === "working";
      puff.position.set(
        sites[1][0] + 1.21 + phase * 0.65,
        3.15 + phase * 1.24,
        sites[1][2] + 0.12,
      );
      puff.scale.setScalar(0.13 + phase * 0.24);
      puff.material.opacity = (1 - phase) * 0.65;
    });
    sites.forEach(([x, , z], i) => {
      const p = new T.Vector3(x, i < 2 ? -1.35 : -1.96, z + 1.15).project(
          camera,
        ),
        label = labels[i];
      label.style.left = (p.x * 0.5 + 0.5) * 100 + "%";
      label.style.top = (0.5 - p.y * 0.5) * 100 + "%";
      label.classList.toggle("hover", hover === i);
      const status = data.statuses[i] ?? "idle",
        agent = characters[i],
        speed = {
          idle: 0,
          planning: 1.8,
          working: 5.2,
          reviewing: 2.6,
          blocked: 0,
          completed: 1.2,
        }[status];
      agent.visible = marks[i].visible = data.visible?.[i] ?? true;
      agent.position.y =
        0.17 +
        (speed
          ? Math.abs(Math.sin(elapsed * speed + i)) *
            (status === "working" ? 0.105 : 0.044)
          : 0);
      agent.rotation.z = speed
        ? Math.sin(elapsed * speed + i) * 0.055
        : status === "blocked"
          ? -0.12
          : 0;
      marks[i].material.color.set(statusColors[status]);
      marks[i].position.y = agent.position.y + 1.12;
      marks[i].rotation.y = elapsed * 0.8;
    });
    renderer.render(scene, camera);
    frame = requestAnimationFrame(animate);
  };
  frame = requestAnimationFrame(animate);
  return {
    reset,
    zoom: (factor: number) => {
      camera.zoom = T.MathUtils.clamp(camera.zoom * factor, 0.8, 1.55);
      camera.updateProjectionMatrix();
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      canvas.removeEventListener("webglcontextlost", onFailure);
      const materials = new Set<T.Material>();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          for (const mat of Array.isArray(o.material)
            ? o.material
            : [o.material])
            materials.add(mat);
        }
      });
      materials.forEach((m) => m.dispose());
      sun.shadow.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
