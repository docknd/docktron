import { useEffect, useRef } from "react";

export type CorePhase = "idle" | "listening" | "thinking" | "speaking";

/**
 * The Docktron core: a living particle sphere with orbital rings, drawn on
 * canvas (no images, no WebGL dependency). It breathes when idle, opens up
 * and brightens while listening, spins faster while thinking, and pulses
 * while speaking. Teal/mint with a violet rim — Docktron's own identity.
 */
export function DocktronCore({ phase, size = 300 }: { phase: CorePhase; size?: number }) {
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

    // Points on a sphere (fibonacci), each with a slight personal drift.
    const N = 850;
    const pts = Array.from({ length: N }, (_, i) => {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = i * 2.399963;
      return { x: Math.cos(theta) * r, y, z: Math.sin(theta) * r, drift: (i % 17) / 17 };
    });
    let angle = 0;
    let raf = 0;
    let energy = 0.25;

    const draw = (t: number) => {
      const ph = phaseRef.current;
      const target = ph === "listening" ? 1 : ph === "speaking" ? 0.85 : ph === "thinking" ? 0.65 : 0.25;
      energy += (target - energy) * 0.05;
      angle += 0.0016 + energy * 0.006;
      const w = canvas.width;
      const cx = w / 2;
      const cy = w / 2;
      const breathe = 1 + Math.sin(t / (ph === "speaking" ? 220 : 1400)) * (0.02 + energy * 0.05);
      const R = w * 0.30 * breathe * (1 + energy * 0.08);
      ctx.clearRect(0, 0, w, w);

      // Halo
      const halo = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.9);
      halo.addColorStop(0, `rgba(46,230,168,${0.16 + energy * 0.14})`);
      halo.addColorStop(0.55, `rgba(20,184,166,${0.07 + energy * 0.06})`);
      halo.addColorStop(1, "rgba(124,92,255,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.9, 0, Math.PI * 2);
      ctx.fill();

      // Orbital rings
      for (const [tilt, rad, alpha] of [[0.42, 1.45, 0.5], [-0.3, 1.62, 0.32]] as const) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt + Math.sin(t / 9000) * 0.05);
        ctx.scale(1, 0.34);
        ctx.strokeStyle = `rgba(153,246,228,${alpha * (0.5 + energy * 0.6)})`;
        ctx.lineWidth = Math.max(1, dpr * 0.7);
        ctx.beginPath();
        ctx.arc(0, 0, R * rad, 0, Math.PI * 2);
        ctx.stroke();
        // orbiting satellite dot
        const sa = angle * 2.2 + tilt * 4;
        ctx.fillStyle = "rgba(190,255,235,0.95)";
        ctx.beginPath();
        ctx.arc(Math.cos(sa) * R * rad, Math.sin(sa) * R * rad, dpr * 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Particles, back to front
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const projected = pts.map((pt) => {
        const wobble = 1 + Math.sin(t / 900 + pt.drift * 12) * 0.03 * (1 + energy);
        const x = (pt.x * cos - pt.z * sin) * wobble;
        const z = pt.x * sin + pt.z * cos;
        return { sx: cx + x * R, sy: cy + pt.y * R * 0.96, z, drift: pt.drift };
      }).sort((a, b) => a.z - b.z);
      for (const pt of projected) {
        const depth = (pt.z + 1) / 2; // 0 back, 1 front
        const violet = pt.drift > 0.86;
        const alpha = 0.08 + depth * (0.35 + energy * 0.5);
        ctx.fillStyle = violet
          ? `rgba(167,139,250,${alpha})`
          : `rgba(${120 + Math.round(depth * 80)},255,${215 + Math.round(depth * 30)},${alpha})`;
        const rad = dpr * (0.6 + depth * 1.5) * (1 + energy * 0.35);
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return (
    <canvas
      ref={ref}
      className="dh-core-canvas"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Docktron core, ${phase}`}
    />
  );
}
