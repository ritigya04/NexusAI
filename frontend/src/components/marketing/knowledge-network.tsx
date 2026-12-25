"use client";

import { AdaptiveDpr, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";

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
    const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.22 });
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

  const pointer = useRef({ x: 0, y: 0 });

  useFrame((frame, delta) => {
    pointer.current.x += (frame.pointer.x - pointer.current.x) * 0.04;
    pointer.current.y += (frame.pointer.y - pointer.current.y) * 0.04;
    if (group.current) {
      if (animate) group.current.rotation.y += delta * 0.06;
      group.current.rotation.x = pointer.current.y * 0.18;
      group.current.rotation.z = pointer.current.x * -0.06;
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
    <group ref={group}>
      <primitive object={lines} />
      <primitive object={nodeMesh} />
      <points ref={pulseRef} geometry={pulses.geometry} material={pulses.material} />
      <mesh ref={core}>
        <sphereGeometry args={[0.16, 24, 24]} />
        <meshBasicMaterial color={fg} toneMapped={false} />
      </mesh>
    </group>
  );
}

export default function KnowledgeNetwork({ reducedMotion }: { reducedMotion: boolean }) {
  const [dpr, setDpr] = useState(1.5);
  return (
    <Canvas
      camera={{ position: [0, 0, 8.6], fov: 45 }}
      dpr={dpr}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      frameloop={reducedMotion ? "demand" : "always"}
      aria-hidden
    >
      <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(1.5)} />
      <AdaptiveDpr pixelated />
      <Network animate={!reducedMotion} />
    </Canvas>
  );
}
