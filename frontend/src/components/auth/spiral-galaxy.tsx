"use client";

import { useEffect, useRef } from "react";

/**
 * A tilted spiral galaxy drawn on a 2D canvas behind the sign-in card.
 *
 * Performance: one canvas, no DOM per particle, stars drawn with fillRect, devicePixelRatio capped at 1.5,
 * fewer particles on small screens, and the loop stops when the tab is hidden (requestAnimationFrame) or
 * when the user prefers reduced motion (a single static frame is drawn instead). Colors come from the CSS
 * theme variables, so the same scene renders as obsidian (dark) or frosted pastel (light).
 */

type Star = { r: number; a: number; size: number; tone: number; twinkle: number };
type Node = { r: number; a: number; tone: number; kind: "node" | "cluster" | "card" | "planet" | "bars" | "spark"; speed: number };

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Any CSS color -> [r, g, b] via a 1x1 canvas, so rgba() strings can be built with any alpha. */
function toRgb(color: string): [number, number, number] {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return [56, 189, 248];
  c.fillStyle = color;
  c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

export default function SpiralGalaxy() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dark = document.documentElement.classList.contains("dark");
    const tones = ["--accent", "--ai", "--logs", "--code"].map((v, i) => toRgb(cssVar(v, ["#38bdf8", "#a5b4fc", "#fbbf24", "#34d399"][i]!)));
    const starRgb = dark ? ([226, 232, 240] as const) : ([71, 85, 105] as const);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.innerWidth < 640;
    const rand = seeded(42);

    // Two logarithmic arms (r = a * e^(b*theta)) with scatter, plus a diffuse halo.
    const stars: Star[] = [];
    const armCount = small ? 380 : 900;
    for (let arm = 0; arm < 2; arm++) {
      for (let i = 0; i < armCount; i++) {
        const t = rand() * 3.4 * Math.PI;
        const r = 0.08 * Math.exp(0.21 * t);
        const spread = (rand() - 0.5) * 0.22 * r + (rand() - 0.5) * 0.04;
        stars.push({ r: r + spread, a: t + arm * Math.PI + (rand() - 0.5) * 0.35, size: rand() < 0.08 ? 1.8 : 1, tone: rand() < 0.35 ? Math.floor(rand() * 2) : -1, twinkle: rand() * 6.28 });
      }
    }
    for (let i = 0; i < (small ? 120 : 260); i++) {
      stars.push({ r: 0.15 + rand() * 1.15, a: rand() * 6.28, size: rand() < 0.1 ? 1.6 : 0.9, tone: -1, twinkle: rand() * 6.28 });
    }
    // Floating glass tiles on orbits: glowing nodes, small constellations and UI snippet cards.
    // Ordered by priority: phones keep the first six, larger screens show all of them.
    const nodes: Node[] = [
      { r: 0.62, a: 0.4, tone: 0, kind: "cluster", speed: 1 },
      { r: 0.95, a: 2.2, tone: 1, kind: "cluster", speed: 0.7 },
      { r: 0.48, a: 3.6, tone: 2, kind: "node", speed: 1.3 },
      { r: 1.05, a: 4.4, tone: 3, kind: "card", speed: 0.6 },
      { r: 1.1, a: 5.9, tone: 1, kind: "planet", speed: 0.5 },
      { r: 0.78, a: 5.5, tone: 0, kind: "node", speed: 0.9 },
      { r: 1.12, a: 1.2, tone: 2, kind: "card", speed: 0.55 },
      { r: 0.35, a: 5.0, tone: 3, kind: "node", speed: 1.5 },
      { r: 0.86, a: 3.0, tone: 0, kind: "bars", speed: 0.75 },
      { r: 0.7, a: 1.6, tone: 3, kind: "planet", speed: 0.85 },
      { r: 1.25, a: 3.4, tone: 1, kind: "spark", speed: 0.4 },
      { r: 0.55, a: 2.7, tone: 2, kind: "spark", speed: 1.1 },
    ].slice(0, small ? 6 : 12) as Node[];

    // Soft glow sprites, rendered once per color: nebula dust and bright stars are drawn by scaling these,
    // which is far cheaper than building radial gradients every frame.
    const sprite = (rgb: readonly [number, number, number] | [number, number, number]) => {
      const c = document.createElement("canvas");
      c.width = c.height = 32;
      const g2 = c.getContext("2d")!;
      const grad = g2.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`);
      grad.addColorStop(0.35, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.35)`);
      grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
      g2.fillStyle = grad;
      g2.fillRect(0, 0, 32, 32);
      return c;
    };
    const sprites = tones.map(sprite);
    const dust: { r: number; a: number; size: number; tone: number; alpha: number }[] = [];
    for (let arm = 0; arm < 2; arm++) {
      for (let i = 0; i < (small ? 70 : 150); i++) {
        const t = rand() * 3.2 * Math.PI;
        const r = 0.08 * Math.exp(0.21 * t);
        dust.push({ r: r + (rand() - 0.5) * 0.12 * r, a: t + arm * Math.PI + (rand() - 0.5) * 0.25, size: 24 + rand() * 60, tone: rand() < 0.6 ? 1 : 0, alpha: 0.08 + rand() * 0.14 });
      }
    }

    let w = 0;
    let h = 0;
    let dpr = 1;
    const rgba = (c: readonly [number, number, number] | [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    const geometry = () => ({ cx: w / 2, cy: h * 0.52, scale: Math.max(w, h) * (small ? 0.62 : 0.5), tilt: 0.42 });

    // The core glow and the orbit rings never move, so they are painted once per resize into an offscreen
    // layer and copied each frame; repainting a full-screen gradient every frame is the costliest step.
    const staticLayer = document.createElement("canvas");
    const paintStatic = () => {
      staticLayer.width = canvas.width;
      staticLayer.height = canvas.height;
      const s2 = staticLayer.getContext("2d");
      if (!s2) return;
      s2.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { cx, cy, scale, tilt } = geometry();
      const g = s2.createRadialGradient(cx, cy, 0, cx, cy, scale * 0.45);
      g.addColorStop(0, rgba(tones[1]!, dark ? 0.32 : 0.18));
      g.addColorStop(0.5, rgba(tones[0]!, dark ? 0.1 : 0.07));
      g.addColorStop(1, rgba(tones[0]!, 0));
      s2.fillStyle = g;
      s2.fillRect(0, 0, w, h);
      s2.lineWidth = 1;
      for (const [i, r] of [0.42, 0.78, 1.12].entries()) {
        s2.strokeStyle = rgba(i === 1 ? tones[1]! : tones[0]!, dark ? 0.16 - i * 0.03 : 0.22 - i * 0.04);
        s2.beginPath();
        s2.ellipse(cx, cy, r * scale, r * scale * tilt, -0.18, 0, Math.PI * 2);
        s2.stroke();
      }
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      // While the browser is resizing (device emulation, rotation) the canvas can briefly measure 0 x 0;
      // keep the previous size until it has a real one.
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintStatic();
    };
    resize();

    const draw = (time: number) => {
      const t = time / 1000;
      const { cx, cy, scale, tilt } = geometry(); // tilt: the disc is seen at an angle
      const spin = reduced ? 0 : t * 0.025;
      if (!w || !h) return;
      ctx.clearRect(0, 0, w, h);
      if (staticLayer.width && staticLayer.height) ctx.drawImage(staticLayer, 0, 0, w, h);

      // Nebula dust along the arms
      const rot = (x: number, y: number) => [x * Math.cos(-0.18) - y * Math.sin(-0.18), x * Math.sin(-0.18) + y * Math.cos(-0.18)] as const;
      for (const d of dust) {
        const a = d.a + spin * (1.4 - Math.min(d.r, 1.2) * 0.6);
        const [rx, ry] = rot(Math.cos(a) * d.r * scale, Math.sin(a) * d.r * scale * tilt);
        ctx.globalAlpha = d.alpha * (dark ? 1 : 0.7) * (0.6 + 0.4 * Math.sin(a));
        ctx.drawImage(sprites[d.tone]!, cx + rx - d.size / 2, cy + ry - d.size * tilt / 2, d.size, d.size * tilt * 1.3);
      }
      ctx.globalAlpha = 1;

      // Stars: nearer (lower) half drawn brighter for depth
      for (const s of stars) {
        const a = s.a + spin * (1.4 - Math.min(s.r, 1.2) * 0.6);
        const x = Math.cos(a) * s.r * scale;
        const y = Math.sin(a) * s.r * scale * tilt;
        const rx = x * Math.cos(-0.18) - y * Math.sin(-0.18);
        const ry = x * Math.sin(-0.18) + y * Math.cos(-0.18);
        const depth = 0.55 + 0.45 * Math.sin(a);
        const tw = reduced ? 1 : 0.75 + 0.25 * Math.sin(t * 1.5 + s.twinkle);
        const alpha = (dark ? 0.95 : 0.6) * depth * tw * (1 - Math.min(s.r / 1.7, 0.7));
        ctx.fillStyle = s.tone >= 0 ? rgba(tones[s.tone]!, Math.min(1, alpha * 1.3)) : rgba(starRgb, alpha);
        ctx.fillRect(cx + rx, cy + ry, s.size, s.size);
        if (s.size > 1.5) {
          ctx.globalAlpha = alpha * 0.6;
          ctx.drawImage(sprites[s.tone >= 0 ? s.tone : 0]!, cx + rx - 5, cy + ry - 5, 11, 11);
          ctx.globalAlpha = 1;
        }
      }

      // Floating tiles
      for (const n of nodes) {
        const a = n.a + spin * n.speed * 2;
        const x = Math.cos(a) * n.r * scale;
        const y = Math.sin(a) * n.r * scale * tilt;
        const px = cx + x * Math.cos(-0.18) - y * Math.sin(-0.18);
        const py = cy + x * Math.sin(-0.18) + y * Math.cos(-0.18) + (reduced ? 0 : Math.sin(t * 0.8 + n.a) * 4);
        const depth = 0.6 + 0.4 * Math.sin(a);
        const c = tones[n.tone]!;
        ctx.globalAlpha = depth;
        if (n.kind === "card") {
          const cw = small ? 64 : 84;
          const ch = small ? 38 : 48;
          ctx.fillStyle = dark ? "rgba(17,19,28,0.7)" : "rgba(255,255,255,0.75)";
          ctx.strokeStyle = rgba(c, 0.45);
          ctx.beginPath();
          ctx.roundRect(px - cw / 2, py - ch / 2, cw, ch, 8);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = rgba(c, 0.85);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let i = 0; i <= 8; i++) {
            const sx = px - cw / 2 + 8 + (i / 8) * (cw - 16);
            const sy = py + 6 - Math.sin(i * 0.9 + n.a) * 6 - i * 0.6;
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
          ctx.lineWidth = 1;
          ctx.fillStyle = rgba(starRgb, 0.35);
          ctx.fillRect(px - cw / 2 + 8, py - ch / 2 + 8, cw * 0.4, 3);
        } else if (n.kind === "cluster") {
          const pts = [[0, 0], [22, -14], [38, 4], [14, 22], [-18, 12], [30, 26]].map(([dx, dy]) => [px + dx! * (small ? 0.7 : 1), py + dy! * (small ? 0.7 : 1)] as const);
          ctx.strokeStyle = rgba(c, 0.45);
          ctx.beginPath();
          for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [3, 5], [1, 3]]) {
            ctx.moveTo(pts[i!]![0], pts[i!]![1]);
            ctx.lineTo(pts[j!]![0], pts[j!]![1]);
          }
          ctx.stroke();
          for (const [x2, y2] of pts) {
            ctx.fillStyle = rgba(c, 0.95);
            ctx.beginPath();
            ctx.arc(x2, y2, 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (n.kind === "planet") {
          const pr = small ? 9 : 12;
          const body = ctx.createRadialGradient(px - pr * 0.4, py - pr * 0.4, 1, px, py, pr);
          body.addColorStop(0, rgba(c, 0.95));
          body.addColorStop(1, dark ? rgba(c, 0.25) : rgba(c, 0.4));
          ctx.fillStyle = body;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = rgba(c, 0.7);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(px, py, pr * 1.9, pr * 0.55, -0.35, 0, Math.PI * 2);
          ctx.stroke();
          ctx.lineWidth = 1;
        } else if (n.kind === "bars") {
          const bw = small ? 54 : 70;
          const bh = small ? 34 : 42;
          ctx.fillStyle = dark ? "rgba(17,19,28,0.7)" : "rgba(255,255,255,0.75)";
          ctx.strokeStyle = rgba(c, 0.45);
          ctx.beginPath();
          ctx.roundRect(px - bw / 2, py - bh / 2, bw, bh, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = rgba(c, 0.85);
          [0.45, 0.7, 0.35, 0.9, 0.6].forEach((v, i) => {
            const barH = (bh - 14) * v;
            ctx.fillRect(px - bw / 2 + 8 + i * ((bw - 16) / 5), py + bh / 2 - 7 - barH, (bw - 16) / 5 - 3, barH);
          });
        } else if (n.kind === "spark") {
          const s4 = (small ? 7 : 9) * (reduced ? 1 : 0.85 + 0.15 * Math.sin(t * 2 + n.a));
          ctx.fillStyle = dark ? "rgba(226,232,240,0.85)" : rgba(c, 0.75);
          ctx.beginPath();
          ctx.moveTo(px, py - s4);
          ctx.quadraticCurveTo(px, py, px + s4, py);
          ctx.quadraticCurveTo(px, py, px, py + s4);
          ctx.quadraticCurveTo(px, py, px - s4, py);
          ctx.quadraticCurveTo(px, py, px, py - s4);
          ctx.fill();
        } else {
          const glow = ctx.createRadialGradient(px, py, 0, px, py, 26);
          glow.addColorStop(0, rgba(c, 0.55));
          glow.addColorStop(1, rgba(c, 0));
          ctx.fillStyle = glow;
          ctx.fillRect(px - 26, py - 26, 52, 52);
          ctx.fillStyle = dark ? "rgba(17,19,28,0.6)" : "rgba(255,255,255,0.7)";
          ctx.strokeStyle = rgba(c, 0.5);
          ctx.beginPath();
          ctx.arc(px, py, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = rgba(c, 1);
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    };

    let frame = 0;
    const loop = (time: number) => {
      draw(time);
      frame = requestAnimationFrame(loop);
    };
    if (reduced) draw(0);
    else frame = requestAnimationFrame(loop);

    const onResize = () => {
      resize();
      if (reduced) draw(0);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}
