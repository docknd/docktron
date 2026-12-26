import { useEffect, useRef } from "react";
import type { CoreTheme } from "../lib/docktron-theme";

export type CorePhase = "idle" | "listening" | "thinking" | "speaking";

/**
 * The Docktron core, canvas-rendered in five switchable themes
 * (Settings > Design). Default "Dot Core" matches Ahmad's screenshot:
 * a slowly rotating cyan wireframe/particle neural core inside a dotted
 * tick ring on near-black. Idle rotation is VERY slow; listening opens
 * and brightens it, thinking spins it up, speaking pulses it.
 */
export function DocktronCore({ phase, size = 320, theme = "dot" }: {
  phase: CorePhase; size?: number; theme?: CoreTheme;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    // Deterministic pseudo-random so the core looks the same every launch.
    let seed = 42;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

    // Deformed sphere nodes (the wireframe mesh).
    const N = theme === "universe" ? 1100 : 520;
    const nodes = Array.from({ length: N }, (_, i) => {
      if (theme === "universe") {
        const arm = i % 3;
        const dist = Math.pow(rand(), 0.6);
        const ang = arm * 2.1 + dist * 4.2 + (rand() - 0.5) * 0.55;
        return { x: Math.cos(ang) * dist, y: (rand() - 0.5) * 0.16 * (1 - dist), z: Math.sin(ang) * dist, drift: rand() };
      }
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = i * 2.399963;
      const deform = 0.82 + 0.30 * Math.abs(Math.sin(theta * 2.3 + y * 3.1)) * rand();
      return {
        x: Math.cos(theta) * r * deform,
        y: y * (0.9 + rand() * 0.25),
        z: Math.sin(theta) * r * deform,
        drift: rand(),
      };
    });
    // Mesh edges: connect each node to a few near neighbours (precomputed).
    const edges: [number, number][] = [];
    if (theme === "dot" || theme === "neural") {
      for (let i = 0; i < N; i += 2) {
        let best = -1, second = -1, bd = 9, sd = 9;
        for (let j = 0; j < N; j += 3) {
          if (j === i) continue;
          const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y, dz = nodes[i].z - nodes[j].z;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bd) { second = best; sd = bd; best = j; bd = d; }
          else if (d < sd) { second = j; sd = d; }
        }
        if (best >= 0) edges.push([i, best]);
        if (second >= 0 && i % 4 === 0) edges.push([i, second]);
      }
    }

    let angle = 0;
    let raf = 0;
    let energy = 0.2;

    const draw = (t: number) => {
      const ph = phaseRef.current;
      const target = ph === "listening" ? 1 : ph === "speaking" ? 0.85 : ph === "thinking" ? 0.6 : 0.2;
      energy += (target - energy) * 0.045;
      // VERY slow idle rotation (screenshot), faster only when active.
      angle += 0.00045 + energy * 0.0045;
      const w = canvas.width;
      const cx = w / 2, cy = w / 2;
      const breathe = 1 + Math.sin(t / (ph === "speaking" ? 240 : 2600)) * (0.012 + energy * 0.045);
      const R = w * 0.315 * breathe * (1 + energy * 0.07);
      ctx.clearRect(0, 0, w, w);

      // Bright heart + halo
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.75);
      const heart = theme === "reactor" ? "rgba(190,255,245," : "rgba(165,243,252,";
      halo.addColorStop(0, `${heart}${0.5 + energy * 0.4})`);
      halo.addColorStop(0.18, `rgba(34,211,238,${0.28 + energy * 0.25})`);
      halo.addColorStop(0.55, `rgba(8,145,178,${0.08 + energy * 0.08})`);
      halo.addColorStop(1, "rgba(8,145,178,0)");
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.75, 0, Math.PI * 2); ctx.fill();

      // Dotted tick ring (screenshot) — slow counter-rotation.
      if (theme === "dot" || theme === "reactor") {
        const ticks = 120;
        const ringR = R * 1.42;
        ctx.strokeStyle = `rgba(103,232,249,${0.35 + energy * 0.3})`;
        ctx.lineWidth = Math.max(1, dpr);
        for (let i = 0; i < ticks; i++) {
          const a = (i / ticks) * Math.PI * 2 - angle * 0.35;
          const len = (i % 10 === 0 ? 0.045 : 0.025) * w * 0.32;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * ringR, cy + Math.sin(a) * ringR);
          ctx.lineTo(cx + Math.cos(a) * (ringR + len), cy + Math.sin(a) * (ringR + len));
          ctx.stroke();
        }
      }

      if (theme === "reactor") {
        for (const [rad, alpha, width] of [[0.55, 0.9, 3], [0.8, 0.55, 2], [1.05, 0.35, 1.5]] as const) {
          ctx.strokeStyle = `rgba(94,234,212,${alpha * (0.6 + energy * 0.5)})`;
          ctx.lineWidth = dpr * width;
          ctx.beginPath(); ctx.arc(cx, cy, R * rad, angle * (rad > 0.8 ? -2 : 2), angle * (rad > 0.8 ? -2 : 2) + Math.PI * 1.65); ctx.stroke();
        }
        ctx.fillStyle = `rgba(220,255,250,${0.75 + energy * 0.25})`;
        ctx.beginPath(); ctx.arc(cx, cy, R * 0.30 * breathe, 0, Math.PI * 2); ctx.fill();
      } else if (theme === "humanoid") {
        // Calm particle face: oval head, two glowing eyes, soft mouth arc.
        const cos = Math.cos(angle * 0.6), sin = Math.sin(angle * 0.6);
        for (const pt of nodes) {
          const x = (pt.x * cos - pt.z * sin) * 0.78;
          const z = pt.x * sin + pt.z * cos;
          if (z < -0.25) continue;
          const depth = (z + 1) / 2;
          ctx.fillStyle = `rgba(153,246,228,${0.10 + depth * (0.35 + energy * 0.45)})`;
          ctx.beginPath();
          ctx.arc(cx + x * R, cy + pt.y * R * 1.18, dpr * (0.7 + depth * 1.3), 0, Math.PI * 2);
          ctx.fill();
        }
        for (const side of [-1, 1]) {
          const ex = cx + side * R * 0.34, ey = cy - R * 0.18;
          const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, R * 0.16);
          g.addColorStop(0, `rgba(220,255,250,${0.85})`);
          g.addColorStop(1, "rgba(34,211,238,0)");
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(ex, ey, R * 0.16, 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = `rgba(153,246,228,${0.5 + energy * 0.4})`;
        ctx.lineWidth = dpr * 1.6;
        ctx.beginPath();
        ctx.arc(cx, cy + R * 0.34, R * 0.30, Math.PI * 0.2, Math.PI * 0.8);
        ctx.stroke();
      } else {
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const tilt = theme === "universe" ? 0.42 : 0.18;
        const projected = nodes.map((pt) => {
          const wobble = 1 + Math.sin(t / 1600 + pt.drift * 14) * 0.025 * (1 + energy * 1.6);
          const x = (pt.x * cos - pt.z * sin) * wobble;
          const z = pt.x * sin + pt.z * cos;
          const y = pt.y * Math.cos(tilt) - z * Math.sin(tilt) * 0.55;
          return { sx: cx + x * R * (theme === "universe" ? 1.25 : 1), sy: cy + y * R, z, drift: pt.drift };
        });
        // Wireframe mesh first (cyan threads), then glowing nodes.
        if (edges.length) {
          ctx.lineWidth = Math.max(0.6, dpr * 0.55);
          for (const [a, b] of edges) {
            const pa = projected[a], pb = projected[b];
            const depth = ((pa.z + pb.z) / 2 + 1) / 2;
            ctx.strokeStyle = theme === "neural" && pa.drift > 0.8
              ? `rgba(167,139,250,${0.05 + depth * 0.30})`
              : `rgba(103,232,249,${0.05 + depth * (0.30 + energy * 0.35)})`;
            ctx.beginPath(); ctx.moveTo(pa.sx, pa.sy); ctx.lineTo(pb.sx, pb.sy); ctx.stroke();
          }
        }
        const sorted = [...projected].sort((a, b) => a.z - b.z);
        for (const pt of sorted) {
          const depth = (pt.z + 1) / 2;
          const violet = theme === "neural" && pt.drift > 0.85;
          ctx.fillStyle = violet
            ? `rgba(196,181,253,${0.15 + depth * 0.6})`
            : `rgba(${165 + Math.round(depth * 70)},${243},${252},${0.12 + depth * (0.45 + energy * 0.45)})`;
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, dpr * (0.55 + depth * 1.35) * (1 + energy * 0.3), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size, theme]);

  return (
    <canvas
      ref={ref}
      className="dh-core-canvas"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Docktron core (${theme}), ${phase}`}
    />
  );
}
