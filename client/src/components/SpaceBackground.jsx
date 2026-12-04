import { useEffect, useRef } from 'react';

export function SpaceBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let animId = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    // 1. 140 drifting stars at 3 parallax speeds
    const stars = Array.from({ length: 140 }, (_, i) => {
      const layer = i % 3; // 0 = far, 1 = mid, 2 = near
      const speedFactor = layer === 0 ? 0.14 : layer === 1 ? 0.32 : 0.58;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: layer === 0 ? 0.9 : layer === 1 ? 1.4 : 2.1,
        vx: speedFactor * (0.6 + Math.random() * 0.4),
        vy: -speedFactor * (0.45 + Math.random() * 0.35),
        phase: Math.random() * Math.PI * 2,
        twinkleSpeed: 0.0018 + Math.random() * 0.0028,
        color:
          i % 7 === 0
            ? '251, 146, 60'
            : i % 11 === 0
              ? '253, 224, 71'
              : '255, 255, 255',
      };
    });

    // 2. Glowing solar-orange (#F97316) & amber (#FB923C) energy orbs
    const orbs = [
      {
        x: width * 0.18,
        y: height * 0.25,
        r: 210,
        vx: 0.22,
        vy: 0.14,
        phase: 0,
        rgb: '249, 115, 22',
      },
      {
        x: width * 0.82,
        y: height * 0.35,
        r: 250,
        vx: -0.18,
        vy: 0.2,
        phase: 1.7,
        rgb: '251, 146, 60',
      },
      {
        x: width * 0.52,
        y: height * 0.82,
        r: 230,
        vx: 0.15,
        vy: -0.16,
        phase: 3.1,
        rgb: '234, 88, 12',
      },
      {
        x: width * 0.28,
        y: height * 0.68,
        r: 165,
        vx: -0.2,
        vy: -0.12,
        phase: 4.5,
        rgb: '249, 115, 22',
      },
    ];

    // 3. 7 rotating wireframe/glowing orange asteroids & satellites
    const spaceObjects = Array.from({ length: 7 }, (_, i) => {
      const isSatellite = i % 3 === 0;
      const sides = 6 + (i % 3);
      const radii = Array.from(
        { length: sides },
        () => 0.68 + Math.random() * 0.42
      );
      return {
        type: isSatellite ? 'satellite' : 'asteroid',
        x: Math.random() * width,
        y: Math.random() * height,
        size: isSatellite ? 14 + (i % 2) * 4 : 13 + (i % 4) * 5,
        vx: (i % 2 === 0 ? 1 : -1) * (0.28 + Math.random() * 0.32),
        vy: -0.18 - Math.random() * 0.25,
        angle: Math.random() * Math.PI * 2,
        rotSpeed: (i % 2 === 0 ? 1 : -1) * (0.004 + Math.random() * 0.006),
        radii,
      };
    });

    // 4. Periodic diagonal shooting stars
    const shootingStars = [];
    let nextShootAt = 800;

    const spawnShootingStar = () => {
      const startX = Math.random() * width * 0.75;
      const startY = Math.random() * height * 0.45;
      shootingStars.push({
        x: startX,
        y: startY,
        vx: 9.5 + Math.random() * 4,
        vy: 5.5 + Math.random() * 2.5,
        len: 95 + Math.random() * 55,
        life: 0,
        maxLife: 48 + Math.random() * 18,
      });
    };

    const drawPolygonAsteroid = (obj) => {
      ctx.save();
      ctx.translate(obj.x, obj.y);
      ctx.rotate(obj.angle);
      ctx.beginPath();
      const count = obj.radii.length;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const r = obj.size * obj.radii[i];
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.shadowBlur = 14;
      ctx.shadowColor = 'rgba(249, 115, 22, 0.75)';
      ctx.strokeStyle = 'rgba(251, 146, 60, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.fillStyle = 'rgba(249, 115, 22, 0.08)';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    const drawSatellite = (obj) => {
      ctx.save();
      ctx.translate(obj.x, obj.y);
      ctx.rotate(obj.angle);
      ctx.shadowBlur = 14;
      ctx.shadowColor = 'rgba(249, 115, 22, 0.85)';
      ctx.strokeStyle = 'rgba(253, 186, 116, 0.8)';
      ctx.lineWidth = 1.4;

      // Central core diamond
      const s = obj.size * 0.45;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s, 0);
      ctx.closePath();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.16)';
      ctx.fill();
      ctx.stroke();

      // Solar wing panels
      const wingW = obj.size * 0.9;
      const wingH = obj.size * 0.34;
      ctx.strokeRect(-s - wingW - 3, -wingH / 2, wingW, wingH);
      ctx.strokeRect(s + 3, -wingH / 2, wingW, wingH);
      ctx.restore();
    };

    const render = (time) => {
      ctx.fillStyle = '#050508';
      ctx.fillRect(0, 0, width, height);

      // Draw glowing solar-orange / amber nebulae orbs
      for (const orb of orbs) {
        orb.x += orb.vx;
        orb.y += orb.vy;
        if (orb.x < -orb.r) orb.x = width + orb.r;
        if (orb.x > width + orb.r) orb.x = -orb.r;
        if (orb.y < -orb.r) orb.y = height + orb.r;
        if (orb.y > height + orb.r) orb.y = -orb.r;

        const pulse = 1 + 0.14 * Math.sin(time * 0.0012 + orb.phase);
        const radius = orb.r * pulse;
        const grad = ctx.createRadialGradient(
          orb.x,
          orb.y,
          0,
          orb.x,
          orb.y,
          radius
        );
        grad.addColorStop(0, `rgba(${orb.rgb}, 0.24)`);
        grad.addColorStop(0.5, `rgba(${orb.rgb}, 0.08)`);
        grad.addColorStop(1, 'rgba(5, 5, 8, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw & move 140 twinkling stars
      for (const star of stars) {
        star.x += star.vx;
        star.y += star.vy;
        if (star.x > width + 4) star.x = -4;
        if (star.y < -4) star.y = height + 4;

        const alpha =
          0.35 + 0.65 * Math.sin(time * star.twinkleSpeed + star.phase);
        ctx.fillStyle = `rgba(${star.color}, ${Math.max(0.15, alpha).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw & move rotating geometric space objects
      for (const obj of spaceObjects) {
        obj.x += obj.vx;
        obj.y += obj.vy;
        obj.angle += obj.rotSpeed;
        const pad = obj.size * 2;
        if (obj.x > width + pad) obj.x = -pad;
        if (obj.x < -pad) obj.x = width + pad;
        if (obj.y < -pad) obj.y = height + pad;
        if (obj.y > height + pad) obj.y = -pad;

        if (obj.type === 'satellite') {
          drawSatellite(obj);
        } else {
          drawPolygonAsteroid(obj);
        }
      }

      // Periodic diagonal shooting stars
      if (time >= nextShootAt) {
        spawnShootingStar();
        nextShootAt = time + 2200 + Math.random() * 2400;
      }

      for (let i = shootingStars.length - 1; i >= 0; i--) {
        const s = shootingStars[i];
        s.x += s.vx;
        s.y += s.vy;
        s.life += 1;

        const progress = s.life / s.maxLife;
        const opacity = progress < 0.2 ? progress / 0.2 : 1 - (progress - 0.2) / 0.8;
        const mag = Math.hypot(s.vx, s.vy);
        const tailX = s.x - (s.vx / mag) * s.len;
        const tailY = s.y - (s.vy / mag) * s.len;

        const grad = ctx.createLinearGradient(tailX, tailY, s.x, s.y);
        grad.addColorStop(0, 'rgba(249, 115, 22, 0)');
        grad.addColorStop(0.6, `rgba(251, 146, 60, ${(opacity * 0.75).toFixed(2)})`);
        grad.addColorStop(1, `rgba(255, 255, 255, ${opacity.toFixed(2)})`);

        ctx.save();
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.4;
        ctx.shadowBlur = 12;
        ctx.shadowColor = 'rgba(249, 115, 22, 0.9)';
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
        ctx.restore();

        if (s.life >= s.maxLife) {
          shootingStars.splice(i, 1);
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      data-testid="space-canvas"
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-0"
    />
  );
}
