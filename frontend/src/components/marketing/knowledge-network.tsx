"use client";

import { AdaptiveDpr, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";

import { pointer as windowPointer } from "./pointer";

/**
 * Sources converging into an answer: four clusters of nodes (docs, logs, incidents, code), each feeding a hub,
 * each hub feeding the central query node. Pulses travel inward along the links, the way retrieval pulls
 * evidence from every source toward one answer. Colors come from the CSS provenance tokens.
 */

const SOURCES = ["--docs", "--logs", "--incident", "--code"] as const;
const DIRECTIONS = [
  new THREE.Vector3(-1, 0.55, 0.3),
  new THREE.Vector3(1, 0.5, -0.25),
  new THREE.Vector3(-0.85, -0.6, -0.35),
  new THREE.Vector3(0.9, -0.55, 0.35),
];
const NODES_PER_SOURCE = 34;
const PULSES = 56;

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function cssColor(variable: string, fallback: string): THREE.Color {
  if (typeof window === "undefined") return new THREE.Color(fallback);
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return new THREE.Color(value || fallback);
}

interface Graph {
  nodes: { position: THREE.Vector3; source: number }[];
  hubs: THREE.Vector3[];
  segments: { from: THREE.Vector3; to: THREE.Vector3; source: number }[];
}

function buildGraph(): Graph {
  const rand = seeded(7);
  const hubs = DIRECTIONS.map((d) => d.clone().normalize().multiplyScalar(1.45));
  const nodes: Graph["nodes"] = [];
  const segments: Graph["segments"] = [];
  DIRECTIONS.forEach((dir, source) => {
    const base = dir.clone().normalize();
    for (let i = 0; i < NODES_PER_SOURCE; i++) {
      const jitter = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(1.9);
      const position = base.clone().multiplyScalar(2.4 + rand() * 1.3).add(jitter);
      nodes.push({ position, source });
      segments.push({ from: position, to: hubs[source]!, source });
    }
    segments.push({ from: hubs[source]!, to: new THREE.Vector3(0, 0, 0), source });
  });
  return { nodes, hubs, segments };
}

function Network({ animate }: { animate: boolean }) {
  const group = useRef<THREE.Group>(null);
  const pulseRef = useRef<THREE.Points>(null);
  const core = useRef<THREE.Mesh>(null);
  const graph = useMemo(() => buildGraph(), []);
  const colors = useMemo(
    () => SOURCES.map((v, i) => cssColor(v, ["#5ec2e6", "#e8b04a", "#e8707a", "#7fc9a0"][i]!)),
    [],
  );
  const fg = useMemo(() => cssColor("--fg", "#e6e9ee"), []);

  const nodeMesh = useMemo(() => {
    const geometry = new THREE.SphereGeometry(0.045, 10, 10);
    const material = new THREE.MeshBasicMaterial({ toneMapped: false });
    const mesh = new THREE.InstancedMesh(geometry, material, graph.nodes.length + graph.hubs.length);
    const m = new THREE.Matrix4();
    graph.nodes.forEach((n, i) => {
      m.makeScale(1, 1, 1).setPosition(n.position);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, colors[n.source]!);
    });
    graph.hubs.forEach((h, i) => {
      m.makeScale(2.2, 2.2, 2.2).setPosition(h);
      mesh.setMatrixAt(graph.nodes.length + i, m);
      mesh.setColorAt(graph.nodes.length + i, colors[i]!);
    });
    return mesh;
  }, [graph, colors]);

  const lines = useMemo(() => {
    const positions = new Float32Array(graph.segments.length * 6);
    const lineColors = new Float32Array(graph.segments.length * 6);
    graph.segments.forEach((s, i) => {
      positions.set([s.from.x, s.from.y, s.from.z, s.to.x, s.to.y, s.to.z], i * 6);
      const c = colors[s.source]!;
      lineColors.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(lineColors, 3));
    const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3 });
    return new THREE.LineSegments(geometry, material);
  }, [graph, colors]);

  const pulses = useMemo(() => {
    const rand = seeded(11);
    const state = Array.from({ length: PULSES }, () => ({
      segment: Math.floor(rand() * graph.segments.length),
      t: rand(),
      speed: 0.25 + rand() * 0.35,
    }));
    const positions = new Float32Array(PULSES * 3);
    const pulseColors = new Float32Array(PULSES * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(pulseColors, 3));
    const material = new THREE.PointsMaterial({ size: 0.075, vertexColors: true, transparent: true, opacity: 0.95, toneMapped: false });
    return { state, geometry, material, rand };
  }, [graph]);

  // Three tilted orbits around the core: where retrieved evidence circles before it reaches an answer.
  const rings = useMemo(() => {
    const accent = cssColor("--accent", "#38bdf8");
    const ai = cssColor("--ai", "#a5b4fc");
    return [
      { r: 1.45, tilt: [1.2, 0.2, 0], color: accent, opacity: 0.35 },
      { r: 2.35, tilt: [1.35, -0.35, 0.4], color: ai, opacity: 0.22 },
      { r: 3.3, tilt: [1.1, 0.45, -0.3], color: accent, opacity: 0.14 },
    ].map(({ r, tilt, color, opacity }) => {
      const pts = Array.from({ length: 129 }, (_, i) => {
        const a = (i / 128) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0);
      });
      const loop = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity }),
      );
      loop.rotation.set(tilt[0]!, tilt[1]!, tilt[2]!);
      return loop;
    });
  }, []);

  // Glow: one Points layer of soft radial sprites over every node, plus a larger halo on hubs and the core.
  // Additive on dark backgrounds (reads as bloom), normal blending on light ones. One draw call, no
  // post-processing pass.
  const glow = useMemo(() => {
    const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.25, "rgba(255,255,255,0.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(c);
    const make = (points: THREE.Vector3[], tints: THREE.Color[], size: number, opacity: number) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(points.flatMap((p) => [p.x, p.y, p.z])), 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(tints.flatMap((t) => [t.r, t.g, t.b])), 3));
      const material = new THREE.PointsMaterial({
        map: texture, size, vertexColors: true, transparent: true, opacity, depthWrite: false, toneMapped: false,
        blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      return new THREE.Points(geometry, material);
    };
    return [
      make(graph.nodes.map((n) => n.position), graph.nodes.map((n) => colors[n.source]!), 0.42, dark ? 0.55 : 0.35),
      make(graph.hubs, colors, 1.5, dark ? 0.8 : 0.45),
      make([new THREE.Vector3(0, 0, 0)], [fg], 2.2, dark ? 0.55 : 0.25),
    ];
  }, [graph, colors, fg]);

  const pointer = useRef({ x: 0, y: 0 });
  const stars = useRef<THREE.Points>(null);
  // Full-screen layout: the graph sits in the right half on desktop and behind the text on narrow screens.
  const width = useThree((s) => s.size.width);
  const wide = width >= 1024;

  const starfield = useMemo(() => {
    const rand = seeded(23);
    const positions = new Float32Array(900 * 3);
    for (let i = 0; i < 900; i++) {
      const r = 7 + rand() * 9;
      const t = rand() * Math.PI * 2;
      const u = rand() * 2 - 1;
      const k = Math.sqrt(1 - u * u);
      positions.set([r * k * Math.cos(t), r * k * Math.sin(t) * 0.7, -Math.abs(r * u) - 2], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({ size: 0.035, color: fg, transparent: true, opacity: 0.55, sizeAttenuation: true, toneMapped: false });
    return { geometry, material };
  }, [fg]);

  useFrame((frame, delta) => {
    pointer.current.x += (windowPointer.x - pointer.current.x) * 0.05;
    pointer.current.y += (windowPointer.y - pointer.current.y) * 0.05;
    if (group.current) {
      group.current.position.set(wide ? 2.6 : 0, wide ? 0 : 0.9, 0);
      group.current.scale.setScalar(wide ? 1.05 : 0.8);
      // A slow sway plus pointer parallax: the scene leans toward the cursor.
      const sway = animate ? Math.sin(frame.clock.elapsedTime * 0.25) * 0.14 : 0;
      group.current.rotation.y = sway + pointer.current.x * 0.35;
      group.current.rotation.x = pointer.current.y * -0.25;
      group.current.rotation.z = pointer.current.x * -0.06;
    }
    if (stars.current && animate) {
      stars.current.rotation.z += delta * 0.008;
      stars.current.position.x = pointer.current.x * -0.25;
      stars.current.position.y = pointer.current.y * -0.15;
    }
    const pos = pulses.geometry.getAttribute("position") as THREE.BufferAttribute;
    const col = pulses.geometry.getAttribute("color") as THREE.BufferAttribute;
    pulses.state.forEach((p, i) => {
      if (animate) p.t += delta * p.speed;
      if (p.t >= 1) {
        p.t = 0;
        p.segment = Math.floor(pulses.rand() * graph.segments.length);
      }
      const s = graph.segments[p.segment]!;
      const point = s.from.clone().lerp(s.to, p.t);
      pos.setXYZ(i, point.x, point.y, point.z);
      const c = colors[s.source]!;
      col.setXYZ(i, c.r, c.g, c.b);
    });
    pos.needsUpdate = true;
    col.needsUpdate = true;
    if (core.current && animate) {
      const scale = 1 + Math.sin(frame.clock.elapsedTime * 1.6) * 0.06;
      core.current.scale.setScalar(scale);
    }
  });

  return (
    <>
    <points ref={stars} geometry={starfield.geometry} material={starfield.material} />
    <group ref={group}>
      {rings.map((r, i) => <primitive key={i} object={r} />)}
      <primitive object={lines} />
      {glow.map((g2, i) => <primitive key={`glow-${i}`} object={g2} />)}
      <primitive object={nodeMesh} />
      <points ref={pulseRef} geometry={pulses.geometry} material={pulses.material} />
      <mesh ref={core}>
        <sphereGeometry args={[0.16, 24, 24]} />
        <meshBasicMaterial color={fg} toneMapped={false} />
      </mesh>
    </group>
    </>
  );
}

export default function KnowledgeNetwork({ reducedMotion, paused = false }: { reducedMotion: boolean; paused?: boolean }) {
  // Capped device pixel ratio: the layer is slightly blurred anyway, so extra pixels buy nothing.
  const [dpr, setDpr] = useState(1.25);
  return (
    <Canvas
      camera={{ position: [0, 0, 10.5], fov: 45 }}
      dpr={dpr}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      frameloop={paused ? "never" : reducedMotion ? "demand" : "always"}
      aria-hidden
    >
      <PerformanceMonitor onDecline={() => setDpr(0.85)} onIncline={() => setDpr(1.25)} />
      <AdaptiveDpr pixelated />
      <Network animate={!reducedMotion} />
    </Canvas>
  );
}
