import { ARENAS, FIGHTERS, FLOOR_Y, STAGE_HEIGHT, STAGE_WIDTH } from '../data/fighters';
import {
  ArenaId,
  BeamEffect,
  FighterId,
  FighterRuntime,
  GameMode,
  InputHistoryEntry,
  Particle,
  Projectile,
} from '../types';
import { LoadedAssets } from './assets';
import { FightSimulation } from './fight';

const DIR_ARROWS: Record<number, string> = {
  1: '↙',
  2: '↓',
  3: '↘',
  4: '←',
  5: '•',
  6: '→',
  7: '↖',
  8: '↑',
  9: '↗',
};

interface ResolvedPose {
  pose: string;
  offsetX?: number;
  offsetY?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  slashArc?: 'light' | 'heavy' | 'kick' | 'guard';
}

export class ArcadeRenderer {
  private ctx: CanvasRenderingContext2D;

  constructor(
    canvas: HTMLCanvasElement,
    private assets: LoadedAssets
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
  }

  private drawText(
    text: string,
    x: number,
    y: number,
    size: number,
    color = '#ffffff',
    align: CanvasTextAlign = 'center',
    stroke = '#000000',
    strokeWidth = 4
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `${size}px "Press Start 2P", monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (strokeWidth > 0) {
      ctx.lineWidth = strokeWidth;
      ctx.strokeStyle = stroke;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  private resolvePose(f: FighterRuntime): ResolvedPose {
    const fighterSprites = this.assets.sprites[f.config.id];
    const has = (p: string) => Boolean(fighterSprites[p]);

    const attackPhase = (moveId: keyof typeof f.config.moves) => {
      const m = f.config.moves[moveId];
      if (f.actionFrame < m.startup) {
        const t = f.actionFrame / Math.max(1, m.startup);
        return { phase: 'startup' as const, t };
      }
      if (f.actionFrame < m.startup + m.active) {
        const t = (f.actionFrame - m.startup) / Math.max(1, m.active);
        return { phase: 'active' as const, t };
      }
      const t = (f.actionFrame - m.startup - m.active) / Math.max(1, m.recovery);
      return { phase: 'recovery' as const, t: Math.min(1, t) };
    };

    switch (f.action) {
      case 'idle': {
        const beat = Math.floor(f.actionFrame / 10) % 4;
        const bob = Math.sin(f.actionFrame * 0.14) * 0.022;
        return {
          pose: beat === 1 || beat === 2 ? 'idle_2' : 'idle_1',
          scaleY: 1 + bob,
          scaleX: 1 - bob * 0.5,
        };
      }
      case 'walk_fwd':
      case 'walk_back': {
        // Distance-synchronized 6-frame walk cycle (22px per frame = 132px per full double-stride)
        // Automatically plays forward when advancing (walkDistance increases) and reverse when retreating!
        const framesPerCycle = 6;
        const pxPerFrame = 22;
        const rawIdx = Math.floor(f.walkDistance / pxPerFrame);
        const frameIdx = ((rawIdx % framesPerCycle) + framesPerCycle) % framesPerCycle;
        return {
          pose: `walk_${frameIdx + 1}`,
        };
      }
      case 'jump': {
        const stretch = Math.max(-0.07, Math.min(0.08, -f.vy * 0.005));
        return {
          pose: 'jump',
          scaleY: 1 + stretch,
          scaleX: 1 - stretch * 0.5,
        };
      }
      case 'crouch': {
        const t = Math.min(1, f.actionFrame / 5);
        return {
          pose: 'crouch',
          scaleY: 1.06 - t * 0.06,
          scaleX: 0.96 + t * 0.04,
        };
      }
      case 'victory': {
        const pulse = Math.sin(f.actionFrame * 0.1) * 0.015;
        return { pose: 'victory', scaleY: 1 + pulse };
      }
      case 'guard': {
        const recoil = Math.max(0, 1 - f.actionFrame / 8) * -6;
        return { pose: 'guard', offsetX: recoil };
      }
      case 'crouch_guard': {
        const recoil = Math.max(0, 1 - f.actionFrame / 8) * -5;
        return { pose: has('crouch_guard') ? 'crouch_guard' : 'crouch', offsetX: recoil };
      }
      case 'hitstun': {
        const jitter = f.actionFrame < 6 ? (f.actionFrame % 2 === 0 ? -4 : 4) : 0;
        const recoil = Math.max(0, 1 - f.actionFrame / 14) * -10;
        return { pose: 'hit', offsetX: recoil + jitter };
      }
      case 'knockdown': {
        if (f.y < 0 && has('knockdown')) {
          return { pose: 'knockdown' };
        }
        return { pose: f.actionFrame < 14 && has('knockdown') ? 'knockdown' : 'ko' };
      }
      case 'ko':
        return { pose: 'ko' };

      case 'light_punch':
      case 'heavy_punch':
      case 'light_kick':
      case 'heavy_kick': {
        const p = attackPhase(f.action);
        const heavy = f.action === 'heavy_punch' || f.action === 'heavy_kick';
        const pose = f.config.moves[f.action].spritePose;
        if (p.phase === 'startup') {
          return {
            pose: f.action === 'heavy_kick' ? 'crouch' : 'idle_2',
            offsetX: (heavy ? -9 : -4) * p.t,
            scaleY: heavy ? 0.96 : 1.02,
          };
        }
        const snap = (heavy ? 13 : 8) * (p.phase === 'active' ? 1 : 1 - p.t);
        return {
          pose: p.phase === 'recovery' && p.t > 0.7 ? 'idle_1' : pose,
          offsetX: snap,
          scaleX: p.phase === 'active' ? (heavy ? 1.06 : 1.04) : 1,
        };
      }

      case 'crouch_lp':
      case 'crouch_hp':
      case 'crouch_lk':
      case 'crouch_hk': {
        const p = attackPhase(f.action);
        const heavy = f.action === 'crouch_hp' || f.action === 'crouch_hk';
        const pose = f.config.moves[f.action].spritePose;
        if (p.phase === 'startup') {
          return {
            pose: 'crouch',
            offsetX: (heavy ? -7 : -3) * p.t,
            scaleY: 0.96,
          };
        }
        const snap = (heavy ? 12 : 7) * (p.phase === 'active' ? 1 : 1 - p.t);
        return {
          pose: p.phase === 'recovery' && p.t > 0.72 ? 'crouch' : pose,
          offsetX: snap,
          scaleX: p.phase === 'active' ? (heavy ? 1.06 : 1.03) : 1,
        };
      }

      case 'jump_lp':
      case 'jump_hp':
      case 'jump_lk':
      case 'jump_hk': {
        const p = attackPhase(f.action);
        const heavy = f.action === 'jump_hp' || f.action === 'jump_hk';
        const pose = f.config.moves[f.action].spritePose;
        if (p.phase === 'startup') {
          return { pose: 'jump', rotation: -0.08 * p.t };
        }
        return {
          pose: p.phase === 'recovery' && p.t > 0.75 ? 'jump' : pose,
          offsetX: p.phase === 'active' ? (heavy ? 8 : 5) : 0,
          scaleX: p.phase === 'active' ? (heavy ? 1.06 : 1.03) : 1,
        };
      }

      case 'special': {
        const move = f.config.moves.special;
        if (f.actionFrame < move.startup) {
          const pulse = Math.sin(f.actionFrame * 0.9) * 0.04;
          return { pose: 'special_1', offsetX: -8, scaleX: 1 + pulse, scaleY: 1 - pulse };
        }
        // Orlando's Multi-Hit Knife Flurry -> Brutal Finisher Kick!
        if (move.isComboRush) {
          const flurryEnd = move.startup + 21;
          if (f.actionFrame < flurryEnd) {
            const alt = Math.floor(f.actionFrame / 3) % 2 === 0;
            return {
              pose: alt ? 'special_2' : 'light_punch',
              offsetX: alt ? 12 : 6,
              slashArc: alt ? 'heavy' : 'light',
            };
          }
          const recStart = move.startup + move.active;
          const ease =
            f.actionFrame >= recStart
              ? Math.max(0, 1 - (f.actionFrame - recStart) / Math.max(1, move.recovery))
              : 1;
          return {
            pose: 'heavy_kick',
            offsetX: 16 * ease,
            scaleX: 1 + 0.07 * ease,
          };
        }
        const recStart = move.startup + move.active;
        const ease =
          f.actionFrame >= recStart
            ? Math.max(0, 1 - (f.actionFrame - recStart) / Math.max(1, move.recovery))
            : 1;
        return {
          pose: 'special_2',
          offsetX: 12 * ease,
          scaleX: 1 + 0.05 * ease,
        };
      }
      default:
        return { pose: 'idle_1' };
    }
  }

  private drawFighterSprite(
    fighterId: FighterId,
    pose: string,
    x: number,
    y: number,
    facing: 1 | -1,
    scale: number,
    opts?: {
      alpha?: number;
      flash?: boolean;
      rotation?: number;
      scaleX?: number;
      scaleY?: number;
      tint?: string;
    }
  ): void {
    const img = this.assets.sprites[fighterId][pose] || this.assets.sprites[fighterId]['idle_1'];
    const meta = this.assets.manifest[fighterId][pose] || this.assets.manifest[fighterId]['idle_1'];
    if (!img || !meta) return;

    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(x), Math.round(y));
    ctx.scale(facing * (opts?.scaleX ?? 1), opts?.scaleY ?? 1);
    if (opts?.rotation) {
      ctx.rotate(opts.rotation);
    }
    if (opts?.alpha !== undefined) {
      ctx.globalAlpha = opts.alpha;
    }

    const drawW = Math.round(meta.w * scale);
    const drawH = Math.round(meta.h * scale);
    const drawX = -Math.round(meta.anchorX * scale);
    const drawY = -drawH;

    if (opts?.flash) {
      ctx.filter = 'brightness(2.5) contrast(1.4)';
    } else if (opts?.tint) {
      ctx.filter = 'hue-rotate(10deg) brightness(1.4) saturate(1.8)';
    }

    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  private drawSlashOverlay(f: FighterRuntime, kind: 'light' | 'heavy' | 'kick' | 'guard'): void {
    const ctx = this.ctx;
    const move = f.action !== 'guard' ? f.config.moves[f.action as keyof typeof f.config.moves] : null;
    if (move && (f.actionFrame < move.startup - 1 || f.actionFrame > move.startup + move.active + 2)) {
      return;
    }

    ctx.save();
    ctx.translate(f.x, FLOOR_Y + f.y - 115);
    ctx.scale(f.facing, 1);

    if (kind === 'guard') {
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(28, 0, 48, -Math.PI * 0.42, Math.PI * 0.42);
      ctx.stroke();
    } else if (kind === 'light') {
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(20, -14);
      ctx.lineTo(95, -18);
      ctx.stroke();
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(30, -6);
      ctx.lineTo(88, -10);
      ctx.stroke();
    } else if (kind === 'heavy') {
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(36, 0, 74, -Math.PI * 0.45, Math.PI * 0.35);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(36, 0, 68, -Math.PI * 0.4, Math.PI * 0.3);
      ctx.stroke();
    } else if (kind === 'kick') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(22, 18);
      ctx.lineTo(96, 8);
      ctx.stroke();
    }

    ctx.restore();
  }

  public renderFight(
    sim: FightSimulation,
    arenaId: ArenaId,
    inputHistoryP1: InputHistoryEntry[],
    muted: boolean,
    tick: number,
    onlinePingMs?: number
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // Camera shake
    if (sim.shakeFrames > 0) {
      const sx = (Math.random() - 0.5) * sim.shakeIntensity * 2;
      const sy = (Math.random() - 0.5) * sim.shakeIntensity * 2;
      ctx.translate(Math.round(sx), Math.round(sy));
    }

    // 1. Arena background
    const arenaImg = this.assets.arenas[arenaId];
    if (arenaImg) {
      ctx.drawImage(arenaImg, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    } else {
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    // Dramatic super-flash darken
    if (sim.superFlashFrames > 0) {
      ctx.fillStyle = 'rgba(0, 8, 28, 0.72)';
      ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    // 2. Ground shadows
    for (const f of sim.fighters) {
      const airScale = Math.max(0.45, 1 + f.y / 320);
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.beginPath();
      ctx.ellipse(f.x, FLOOR_Y + 4, 48 * airScale, 12 * airScale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Afterimages (Kuro dash)
    for (const f of sim.fighters) {
      for (const ai of f.afterimages) {
        this.drawFighterSprite(
          f.config.id,
          ai.pose,
          ai.x,
          FLOOR_Y + ai.y,
          ai.facing,
          f.config.scale,
          { alpha: ai.alpha * 0.65, tint: ai.tint }
        );
      }
    }

    // 4. Fighters (draw attacking fighter on top)
    const order =
      sim.fighters[0].action === 'hitstun' || sim.fighters[0].action === 'ko'
        ? [sim.fighters[0], sim.fighters[1]]
        : [sim.fighters[1], sim.fighters[0]];

    for (const f of order) {
      const resolved = this.resolvePose(f);
      const drawX = f.x + (resolved.offsetX ?? 0) * f.facing;
      const drawY = FLOOR_Y + f.y + (resolved.offsetY ?? 0);

      // P1 / P2 indicator arrow above head in 2P mirror match
      if (sim.fighters[0].config.id === sim.fighters[1].config.id) {
        this.drawText(
          f.slot === 0 ? 'P1' : 'P2',
          f.x,
          FLOOR_Y + f.y - 210,
          10,
          f.slot === 0 ? '#fde047' : '#38bdf8',
          'center',
          '#000',
          3
        );
      }

      this.drawFighterSprite(
        f.config.id,
        resolved.pose,
        drawX,
        drawY,
        f.facing,
        f.config.scale,
        {
          flash: f.flashFrames > 0,
          rotation: resolved.rotation,
          scaleX: resolved.scaleX,
          scaleY: resolved.scaleY,
        }
      );

      if (resolved.slashArc) {
        this.drawSlashOverlay(f, resolved.slashArc);
      }

      // Dedicated electric crescent sprite during Kuro's Raikiri Dash active frames
      if (
        f.config.id === 'kuro' &&
        f.action === 'special' &&
        f.actionFrame >= f.config.moves.special.startup &&
        f.actionFrame < f.config.moves.special.startup + f.config.moves.special.active
      ) {
        const frameKey = Math.floor(f.actionFrame / 3) % 2 === 0 ? 'raikiri_1' : 'raikiri_2';
        const vfxImg = this.assets.vfx[frameKey];
        if (vfxImg) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.translate(Math.round(f.x + f.facing * 56), Math.round(FLOOR_Y + f.y - 104));
          ctx.scale(f.facing, 1);
          ctx.drawImage(vfxImg, -vfxImg.width / 2, -vfxImg.height / 2);
          ctx.restore();
        }
      }

      // Training mode hitbox/hurtbox debug overlay
      if (sim.showHitboxes) {
        const hurt = sim.getHurtbox(f);
        ctx.save();
        ctx.strokeStyle = '#22c55e';
        ctx.fillStyle = 'rgba(34, 197, 94, 0.2)';
        ctx.lineWidth = 2;
        ctx.fillRect(hurt.x, hurt.y, hurt.w, hurt.h);
        ctx.strokeRect(hurt.x, hurt.y, hurt.w, hurt.h);

        const hit = sim.getActiveHitbox(f);
        if (hit) {
          ctx.strokeStyle = '#ef4444';
          ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
          ctx.fillRect(hit.x, hit.y, hit.w, hit.h);
          ctx.strokeRect(hit.x, hit.y, hit.w, hit.h);
        }
        ctx.restore();
      }
    }

    // 5. Projectiles & Continuous Beams (Hadou Wave, IMPOSTO, Kamehameha!)
    for (const p of sim.projectiles) {
      this.drawProjectile(p);
    }
    for (const b of sim.beams) {
      this.drawBeam(b);
    }

    // 6. Particles
    for (const p of sim.particles) {
      this.drawParticle(p);
    }

    ctx.restore();

    // 7. HUD (unshaken)
    this.drawHud(sim, inputHistoryP1, muted, tick, onlinePingMs);

    // 8. Center Banner (ROUND 1, FIGHT!, K.O.!, WINS)
    if (sim.bannerText) {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(0, STAGE_HEIGHT / 2 - 58, STAGE_WIDTH, 116);
      this.drawText(
        sim.bannerText,
        STAGE_WIDTH / 2,
        STAGE_HEIGHT / 2 - (sim.bannerSubtext ? 12 : 0),
        42,
        sim.bannerText === 'K.O.!' ? '#ff3b30' : '#fde047',
        'center',
        '#000000',
        8
      );
      if (sim.bannerSubtext) {
        this.drawText(
          sim.bannerSubtext,
          STAGE_WIDTH / 2,
          STAGE_HEIGHT / 2 + 34,
          15,
          '#ffffff',
          'center',
          '#000000',
          4
        );
      }
      ctx.restore();
    }

    // Subtle CRT scanlines
    this.drawScanlines();
  }

  private drawBeam(b: BeamEffect): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = false;

    const frameIdx = (Math.floor(b.age / 3) % 2) + 1;
    const prefix = b.beamPrefix || 'kame';
    const isBigBang = prefix === 'bigbang';
    const seg = this.assets.vfx[`${prefix}_beam_${frameIdx}`];
    const head = this.assets.vfx[`${prefix}_head_${frameIdx}`];
    const fade = b.age > b.duration - 8 ? Math.max(0, (b.duration - b.age) / 8) : 1;
    const scaleY = (0.9 + Math.sin(b.age * 0.9) * 0.12) * fade;

    ctx.globalAlpha = fade;
    ctx.translate(Math.round(b.x), Math.round(b.y));
    ctx.scale(b.facing, scaleY);

    // Outer DBZ energy aura (Purple for Big Bang Attack, Blue for Kamehameha)
    ctx.fillStyle = isBigBang
      ? 'rgba(168, 85, 247, 0.42)'
      : 'rgba(14, 165, 233, 0.35)';
    ctx.fillRect(0, -b.height * 0.72, b.length, b.height * 1.44);

    // Tiled 16-bit energy beam body
    if (seg) {
      for (let bx = 0; bx < b.length; bx += seg.width) {
        const drawW = Math.min(seg.width, b.length - bx);
        ctx.drawImage(seg, 0, 0, drawW, seg.height, bx, -seg.height / 2, drawW, seg.height);
      }
    } else {
      ctx.fillStyle = isBigBang ? '#a855f7' : '#38bdf8';
      ctx.fillRect(0, -b.height / 2, b.length, b.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, -b.height * 0.25, b.length, b.height * 0.5);
    }

    // Blazing origin sphere at palm + leading energy head
    if (head) {
      ctx.drawImage(head, -head.width * 0.38, -head.height / 2);
      ctx.drawImage(head, b.length - head.width * 0.52, -head.height / 2);
    }

    ctx.restore();
  }

  private drawProjectile(p: Projectile): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = false;

    const isImposto = p.spritePrefix === 'imposto';
    const isCrimson = p.spritePrefix === 'crimson';
    const isKnife = p.spritePrefix === 'knife';
    const frameCount = isKnife ? 2 : 3;
    const frameIdx = (Math.floor(p.age / 4) % frameCount) + 1;
    const sprite = this.assets.vfx[`${p.spritePrefix}_${frameIdx}`];
    const dir = Math.sign(p.vx) || 1;

    if (sprite) {
      if (!isKnife) {
        // Subtle ambient energy halo behind energy projectiles
        const grad = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.radius * 1.65);
        if (isImposto) {
          grad.addColorStop(0, 'rgba(250, 204, 21, 0.55)');
          grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        } else if (isCrimson) {
          grad.addColorStop(0, 'rgba(244, 63, 94, 0.65)');
          grad.addColorStop(1, 'rgba(88, 28, 135, 0)');
        } else {
          grad.addColorStop(0, 'rgba(125, 211, 252, 0.55)');
          grad.addColorStop(1, 'rgba(14, 165, 233, 0)');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 1.65, 0, Math.PI * 2);
        ctx.fill();
      }

      // Dedicated 16-bit animated projectile sprite
      // Keep "IMPOSTO" text readable left-to-right even when fired leftward!
      const pulse = 1 + Math.sin(p.age * 0.5) * 0.05;
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.scale((isImposto ? 1 : dir) * pulse, pulse);
      ctx.drawImage(
        sprite,
        Math.round(-sprite.width * (isImposto ? 0.5 : 0.65)),
        Math.round(-sprite.height / 2)
      );
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawParticle(p: Particle): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    if (p.kind === 'ring') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'lightning') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(p.x - p.size * 0.5, p.y - 6);
      ctx.lineTo(p.x, p.y + 4);
      ctx.lineTo(p.x + p.size * 0.5, p.y - 5);
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(
        Math.round(p.x - p.size / 2),
        Math.round(p.y - p.size / 2),
        Math.round(p.size),
        Math.round(p.size)
      );
    }
    ctx.restore();
  }

  private drawHud(
    sim: FightSimulation,
    inputHistoryP1: InputHistoryEntry[],
    muted: boolean,
    tick: number,
    onlinePingMs?: number
  ): void {
    const ctx = this.ctx;
    const [p1, p2] = sim.fighters;

    const barW = 370;
    const barH = 26;
    const barY = 26;
    const p1X = 34;
    const p2X = STAGE_WIDTH - 34 - barW;

    // P1 Health Bar (drains right-to-left)
    this.drawHealthBar(p1, p1X, barY, barW, barH, true);
    // P2 Health Bar (drains left-to-right)
    this.drawHealthBar(p2, p2X, barY, barW, barH, false);

    // Center Timer Box
    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3;
    ctx.fillRect(STAGE_WIDTH / 2 - 42, 16, 84, 48);
    ctx.strokeRect(STAGE_WIDTH / 2 - 42, 16, 84, 48);
    const secs =
      sim.mode === 'training'
        ? '∞'
        : String(Math.ceil(sim.roundTimerFrames / 60)).padStart(2, '0');
    this.drawText(secs, STAGE_WIDTH / 2, 42, 24, '#fde047', 'center', '#000', 4);
    ctx.restore();

    // Round Win Orbs
    if (sim.mode !== 'training') {
      for (let i = 0; i < 2; i++) {
        this.drawOrb(p1X + barW - 14 - i * 24, barY + barH + 16, p1.roundsWon > i, '#fde047');
        this.drawOrb(p2X + 14 + i * 24, barY + barH + 16, p2.roundsWon > i, '#fde047');
      }
    }

    // Names
    this.drawText(p1.config.name, p1X + 4, barY + barH + 17, 12, '#ffffff', 'left', '#000', 3);
    this.drawText(
      sim.mode === 'cpu' ? `${p2.config.name} (CPU)` : sim.mode === 'training' ? `${p2.config.name} (TREINO)` : p2.config.name,
      p2X + barW - 4,
      barY + barH + 17,
      12,
      '#ffffff',
      'right',
      '#000',
      3
    );

    // Combo Callouts
    if (p1.comboCount >= 2) {
      this.drawText(`${p1.comboCount} HITS!`, 110, 146, 20, '#fde047', 'left', '#000', 5);
    }
    if (p2.comboCount >= 2) {
      this.drawText(`${p2.comboCount} HITS!`, STAGE_WIDTH - 110, 146, 20, '#38bdf8', 'right', '#000', 5);
    }

    // Top-HUD Special Meters (placed cleanly under HP bars so mobile analog stick & buttons never cover them!)
    this.drawSpecialMeter(p1, 34, 86, 236, 13, true, tick);
    this.drawSpecialMeter(p2, STAGE_WIDTH - 34 - 236, 86, 236, 13, false, tick);

    // Training Mode Input History + Hint
    if (sim.mode === 'training') {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(14, 96, 132, 240);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 96, 132, 240);
      this.drawText('INPUTS', 80, 112, 9, '#38bdf8', 'center', '#000', 2);

      inputHistoryP1.slice(0, 9).forEach((entry, idx) => {
        const ry = 134 + idx * 22;
        const arrow = DIR_ARROWS[entry.dir] || '•';
        const btns = entry.buttons.join('+');
        const col = entry.specialTriggered ? '#fde047' : '#e2e8f0';
        this.drawText(
          `${arrow} ${btns}${entry.specialTriggered ? ' ★' : ''}`,
          24,
          ry,
          10,
          col,
          'left',
          '#000',
          2
        );
      });
      ctx.restore();

      this.drawText(
        `[H] HITBOXES: ${sim.showHitboxes ? 'ON' : 'OFF'}  |  ESPECIAL: ↓↘→ + U/I/J/K  |  [ESC] MENU`,
        STAGE_WIDTH / 2,
        STAGE_HEIGHT - 12,
        8,
        '#cbd5e1',
        'center',
        '#000',
        2
      );
    } else {
      const onlineTag =
        sim.mode === 'online'
          ? `ONLINE • PING ${onlinePingMs ?? 0}ms  |  `
          : '';
      this.drawText(
        `${onlineTag}[M] SOM: ${muted ? 'OFF' : 'ON'}  |  [ESC] MENU`,
        STAGE_WIDTH / 2,
        STAGE_HEIGHT - 12,
        8,
        sim.mode === 'online' ? '#38bdf8' : '#cbd5e1',
        'center',
        '#000',
        2
      );
    }
  }

  private drawHealthBar(
    f: FighterRuntime,
    x: number,
    y: number,
    w: number,
    h: number,
    isP1: boolean
  ): void {
    const ctx = this.ctx;
    const hpRatio = Math.max(0, f.hp / f.config.maxHp);
    const trailRatio = Math.max(0, f.displayHp / f.config.maxHp);

    ctx.save();
    // Background
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, w, h);

    // Delayed red damage trail
    const trailW = Math.round(w * trailRatio);
    ctx.fillStyle = '#dc2626';
    if (isP1) {
      ctx.fillRect(x + (w - trailW), y, trailW, h);
    } else {
      ctx.fillRect(x, y, trailW, h);
    }

    // Active HP fill
    const fillW = Math.round(w * hpRatio);
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    if (hpRatio < 0.25) {
      grad.addColorStop(0, '#fb923c');
      grad.addColorStop(1, '#ea580c');
    } else {
      grad.addColorStop(0, '#fef08a');
      grad.addColorStop(1, '#eab308');
    }
    ctx.fillStyle = grad;
    if (isP1) {
      ctx.fillRect(x + (w - fillW), y, fillW, h);
    } else {
      ctx.fillRect(x, y, fillW, h);
    }

    // Crisp arcade border
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  private drawOrb(cx: number, cy: number, filled: boolean, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fillStyle = filled ? color : '#1e293b';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private drawSpecialMeter(
    f: FighterRuntime,
    x: number,
    y: number,
    w: number,
    h: number,
    isP1: boolean,
    tick: number
  ): void {
    const ctx = this.ctx;
    const ready = f.meter >= 100;
    const ratio = Math.min(1, f.meter / 100);

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x, y, w, h);

    const fillW = Math.round(w * ratio);
    ctx.fillStyle = ready
      ? tick % 16 < 8
        ? '#fde047'
        : f.config.secondaryColor
      : f.config.secondaryColor;

    if (isP1) {
      ctx.fillRect(x, y, fillW, h);
    } else {
      ctx.fillRect(x + (w - fillW), y, fillW, h);
    }

    ctx.strokeStyle = ready ? '#fde047' : '#94a3b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    const label = ready ? 'ESPECIAL PRONTO!' : `ESP ${Math.floor(f.meter)}%`;
    this.drawText(
      label,
      isP1 ? x + 4 : x + w - 4,
      y + h + 11,
      7,
      ready ? '#fde047' : '#e2e8f0',
      isP1 ? 'left' : 'right',
      '#000',
      3
    );
    ctx.restore();
  }

  public renderTitle(selectedIdx: number, tick: number): void {
    const ctx = this.ctx;
    const dojo = this.assets.arenas.dojo;
    if (dojo) {
      ctx.drawImage(dojo, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }
    ctx.fillStyle = 'rgba(10, 14, 28, 0.62)';
    ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    // Showcase Kenji & Kuro sprites on sides
    const bob = Math.sin(tick * 0.08) * 3;
    this.drawFighterSprite('kenji', 'idle_1', 165, 455 + bob, 1, 1.35);
    this.drawFighterSprite('kuro', 'idle_1', STAGE_WIDTH - 165, 455 - bob, -1, 1.45);

    this.drawText('RICHA', STAGE_WIDTH / 2, 92, 54, '#fde047', 'center', '#7f1d1d', 10);
    this.drawText('ARCADE 16-BIT', STAGE_WIDTH / 2, 140, 18, '#38bdf8', 'center', '#000', 5);
    this.drawText('SPRITES GERADAS COM NANO BANANA 3', STAGE_WIDTH / 2, 168, 9, '#cbd5e1', 'center', '#000', 3);

    const items = [
      { label: '1P VS CPU', desc: 'LUTE CONTRA A INTELIGÊNCIA ARTIFICIAL' },
      { label: '2P LOCAL', desc: 'MESMO TECLADO (WASD VS SETAS)' },
      { label: 'ONLINE (SALA)', desc: 'CRIE UMA SALA OU ENTRE COM CÓDIGO' },
      { label: 'MODO TREINO', desc: 'HISTÓRICO DE INPUTS E HITBOXES' },
    ];

    items.forEach((item, idx) => {
      const y = 216 + idx * 46;
      const active = idx === selectedIdx;
      ctx.save();
      ctx.fillStyle = active ? 'rgba(250, 204, 21, 0.22)' : 'rgba(15, 23, 42, 0.72)';
      ctx.strokeStyle = active ? '#fde047' : '#475569';
      ctx.lineWidth = active ? 3 : 2;
      ctx.fillRect(STAGE_WIDTH / 2 - 175, y - 18, 350, 36);
      ctx.strokeRect(STAGE_WIDTH / 2 - 175, y - 18, 350, 36);
      ctx.restore();

      this.drawText(
        `${active ? '▶ ' : ''}${item.label}`,
        STAGE_WIDTH / 2,
        y,
        14,
        active ? '#fde047' : '#f8fafc',
        'center',
        '#000',
        4
      );
    });

    this.drawText(
      items[selectedIdx].desc,
      STAGE_WIDTH / 2,
      416,
      9,
      '#94a3b8',
      'center',
      '#000',
      3
    );

    this.drawText(
      '↑/↓ ESCOLHER   •   ENTER / ESPAÇO CONFIRMAR',
      STAGE_WIDTH / 2,
      485,
      10,
      tick % 40 < 24 ? '#ffffff' : '#94a3b8',
      'center',
      '#000',
      3
    );

    this.drawText(
      'P1: WASD + U(SF) I(SFrt) J(CF) K(CFrt)   |   P2: SETAS + NUM 4/5/1/2 (OU N/M/,/.)',
      STAGE_WIDTH / 2,
      516,
      8,
      '#cbd5e1',
      'center',
      '#000',
      2
    );

    this.drawScanlines();
  }

  public renderSelect(
    mode: GameMode,
    p1Id: FighterId,
    p2Id: FighterId,
    arenaId: ArenaId,
    step: 'p1' | 'p2' | 'arena',
    tick: number
  ): void {
    const ctx = this.ctx;
    const bg = this.assets.arenas[arenaId];
    if (bg) {
      ctx.drawImage(bg, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }
    ctx.fillStyle = 'rgba(8, 12, 24, 0.78)';
    ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    const modeTitle =
      mode === 'cpu' ? '1P VS CPU' : mode === 'versus' ? '2P LOCAL' : 'MODO TREINO';
    this.drawText(`SELEÇÃO — ${modeTitle}`, STAGE_WIDTH / 2, 38, 18, '#fde047', 'center', '#000', 4);

    // P1 Preview Card
    this.drawFighterCard(p1Id, 34, 72, 270, 310, 'PLAYER 1', step === 'p1', '#fde047', 1);
    // P2 Preview Card
    this.drawFighterCard(
      p2Id,
      STAGE_WIDTH - 34 - 270,
      72,
      270,
      310,
      mode === 'cpu' ? 'CPU' : mode === 'training' ? 'DUMMY' : 'PLAYER 2',
      step === 'p2',
      '#38bdf8',
      -1
    );

    // Center Fighter Roster & Arena Selector
    const cx = STAGE_WIDTH / 2;
    this.drawText(
      step === 'p1'
        ? 'ESCOLHA O LUTADOR P1'
        : step === 'p2'
        ? 'ESCOLHA O OPONENTE'
        : 'ESCOLHA A ARENA',
      cx,
      96,
      11,
      '#ffffff',
      'center',
      '#000',
      3
    );

    // Fighter buttons (7 fighters in crisp 4+3 arcade grid!)
    const roster: FighterId[] = ['kenji', 'kuro', 'lula', 'goku', 'khazan', 'vegeta', 'orlando'];
    roster.forEach((fid, idx) => {
      const boxW = 70;
      const boxH = 44;
      const gapX = 6;
      const gapY = 8;
      const isRow2 = idx >= 4;
      const rowCols = isRow2 ? 3 : 4;
      const colInRow = isRow2 ? idx - 4 : idx;
      const rowW = rowCols * boxW + (rowCols - 1) * gapX;
      const bx = Math.round(cx - rowW / 2 + colInRow * (boxW + gapX));
      const by = isRow2 ? 116 + boxH + gapY : 116;
      const isP1 = p1Id === fid;
      const isP2 = p2Id === fid;
      ctx.save();
      ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = isP1 ? '#fde047' : isP2 ? '#38bdf8' : '#475569';
      ctx.lineWidth = isP1 || isP2 ? 3 : 2;
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.restore();

      this.drawText(FIGHTERS[fid].name, bx + boxW / 2, by + 16, 7.5, '#ffffff', 'center', '#000', 3);
      this.drawText(
        isP1 && isP2 ? 'P1/P2' : isP1 ? 'P1' : isP2 ? 'P2' : '',
        bx + boxW / 2,
        by + 33,
        7,
        isP1 ? '#fde047' : '#38bdf8',
        'center',
        '#000',
        2
      );
    });

    // Arena selector cards
    this.drawText('ARENA DE COMBATE', cx, 232, 10, '#cbd5e1', 'center', '#000', 3);
    ARENAS.forEach((arena, idx) => {
      const ay = 252 + idx * 66;
      const selected = arena.id === arenaId;
      ctx.save();
      ctx.fillStyle = selected ? 'rgba(250, 204, 21, 0.2)' : 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = selected && step === 'arena' ? '#fde047' : selected ? '#38bdf8' : '#475569';
      ctx.lineWidth = selected ? 3 : 2;
      ctx.fillRect(cx - 135, ay, 270, 54);
      ctx.strokeRect(cx - 135, ay, 270, 54);
      ctx.restore();

      this.drawText(arena.name, cx, ay + 20, 9, selected ? '#fde047' : '#f1f5f9', 'center', '#000', 2);
      this.drawText(arena.subtitle, cx, ay + 39, 7, '#94a3b8', 'center', '#000', 2);
    });

    // Controls Reference Footer
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(34, 404, STAGE_WIDTH - 68, 92);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(34, 404, STAGE_WIDTH - 68, 92);
    ctx.restore();

    this.drawText('CONTROLES DE COMBATE', STAGE_WIDTH / 2, 422, 10, '#fde047', 'center', '#000', 3);
    this.drawText(
      'P1: WASD Mover/Pular/Agachar  •  U Soco Fraco  •  I Soco Forte  •  J Chute Fraco  •  K Chute Forte',
      STAGE_WIDTH / 2,
      446,
      8,
      '#f8fafc',
      'center',
      '#000',
      2
    );
    this.drawText(
      'P2: SETAS Mover  •  Numpad 4/5/1/2 (ou N/M/,/.)  •  DEFESA: Segurar p/ Trás  •  ESPECIAL: ↓↘→ + Ataque',
      STAGE_WIDTH / 2,
      470,
      8,
      '#38bdf8',
      'center',
      '#000',
      2
    );

    this.drawText(
      '←/→ TROCAR   •   ENTER CONFIRMAR   •   ESC VOLTAR',
      STAGE_WIDTH / 2,
      518,
      9,
      tick % 40 < 24 ? '#ffffff' : '#94a3b8',
      'center',
      '#000',
      3
    );

    this.drawScanlines();
  }

  private drawFighterCard(
    id: FighterId,
    x: number,
    y: number,
    w: number,
    h: number,
    tag: string,
    active: boolean,
    color: string,
    facing: 1 | -1
  ): void {
    const ctx = this.ctx;
    const cfg = FIGHTERS[id];
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = active ? color : '#475569';
    ctx.lineWidth = active ? 4 : 2;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();

    this.drawText(tag, x + w / 2, y + 22, 11, color, 'center', '#000', 3);
    this.drawFighterSprite(id, 'idle_1', x + w / 2, y + 235, facing, 1.05);
    this.drawText(cfg.name, x + w / 2, y + 258, 16, '#ffffff', 'center', '#000', 4);
    this.drawText(cfg.title, x + w / 2, y + 279, 8, cfg.accentColor, 'center', '#000', 2);
    this.drawText(cfg.specialName, x + w / 2, y + 297, 7, '#cbd5e1', 'center', '#000', 2);
  }

  public renderVsSplash(p1Id: FighterId, p2Id: FighterId, arenaId: ArenaId): void {
    const ctx = this.ctx;
    const bg = this.assets.arenas[arenaId];
    if (bg) ctx.drawImage(bg, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    ctx.fillStyle = 'rgba(5, 8, 22, 0.72)';
    ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    // Diagonal lightning split
    ctx.save();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(STAGE_WIDTH / 2 + 60, 0);
    ctx.lineTo(STAGE_WIDTH / 2 - 60, STAGE_HEIGHT);
    ctx.stroke();
    ctx.restore();

    this.drawFighterSprite(p1Id, 'special_1', 235, 425, 1, 1.45);
    this.drawFighterSprite(p2Id, 'special_1', STAGE_WIDTH - 235, 425, -1, 1.55);

    this.drawText(FIGHTERS[p1Id].name, 235, 468, 24, '#fde047', 'center', '#000', 6);
    this.drawText(FIGHTERS[p2Id].name, STAGE_WIDTH - 235, 468, 24, '#38bdf8', 'center', '#000', 6);
    this.drawText('VS', STAGE_WIDTH / 2, STAGE_HEIGHT / 2, 62, '#ff3b30', 'center', '#ffffff', 10);

    this.drawScanlines();
  }

  public renderResultOverlay(
    sim: FightSimulation,
    selectedIdx: number
  ): void {
    const ctx = this.ctx;
    const winner = sim.winnerSlot !== null ? sim.fighters[sim.winnerSlot] : sim.fighters[0];

    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(STAGE_WIDTH / 2 - 240, 120, 480, 300);
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 4;
    ctx.strokeRect(STAGE_WIDTH / 2 - 240, 120, 480, 300);
    ctx.restore();

    this.drawText(
      `${winner.config.name} VENCEU A LUTA!`,
      STAGE_WIDTH / 2,
      168,
      20,
      '#fde047',
      'center',
      '#000',
      5
    );
    this.drawText(
      `PLACAR: ${sim.fighters[0].roundsWon} x ${sim.fighters[1].roundsWon}`,
      STAGE_WIDTH / 2,
      204,
      12,
      '#cbd5e1',
      'center',
      '#000',
      3
    );

    const opts = ['REVANCHE', 'TROCAR PERSONAGEM / ARENA', 'MENU PRINCIPAL'];
    opts.forEach((label, idx) => {
      const y = 262 + idx * 48;
      const active = idx === selectedIdx;
      this.drawText(
        `${active ? '▶ ' : ''}${label}`,
        STAGE_WIDTH / 2,
        y,
        13,
        active ? '#fde047' : '#f1f5f9',
        'center',
        '#000',
        4
      );
    });
  }

  private drawScanlines(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    for (let y = 0; y < STAGE_HEIGHT; y += 4) {
      ctx.fillRect(0, y, STAGE_WIDTH, 1);
    }
    ctx.restore();
  }
}
