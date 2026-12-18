import { FIGHTERS, FLOOR_Y, STAGE_LEFT, STAGE_RIGHT } from "../data/fighters";
import {
  AttackButton,
  BeamEffect,
  FighterAction,
  FighterId,
  FighterRuntime,
  GameMode,
  InputSnapshot,
  MoveData,
  MoveType,
  Particle,
  Projectile,
  Rect,
} from "../types";
import { CpuAI } from "./ai";
import { ArcadeAudio } from "./audio";
import { InputManager } from "./input";
import { NetworkFightState } from "./online";

export type RoundPhase =
  | "intro"
  | "fighting"
  | "ko_slowmo"
  | "round_over"
  | "match_over";

const ATTACK_ACTIONS: MoveType[] = [
  "light_punch",
  "heavy_punch",
  "light_kick",
  "heavy_kick",
  "crouch_lp",
  "crouch_hp",
  "crouch_lk",
  "crouch_hk",
  "jump_lp",
  "jump_hp",
  "jump_lk",
  "jump_hk",
  "special",
];

function isAttackAction(a: FighterAction): a is MoveType {
  return (ATTACK_ACTIONS as string[]).includes(a);
}

function isCrouchAction(a: FighterAction): boolean {
  return (
    a === "crouch" ||
    a === "crouch_guard" ||
    a === "crouch_lp" ||
    a === "crouch_hp" ||
    a === "crouch_lk" ||
    a === "crouch_hk"
  );
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
  );
}

export class FightSimulation {
  public fighters: [FighterRuntime, FighterRuntime];
  public projectiles: Projectile[] = [];
  public beams: BeamEffect[] = [];
  public particles: Particle[] = [];
  public mode: GameMode;
  public roundNumber = 1;
  public phase: RoundPhase = "intro";
  public phaseTimer = 95;
  public roundTimerFrames = 99 * 60;
  public hitstopFrames = 0;
  public superFlashFrames = 0;
  public superFlashSlot: 0 | 1 | null = null;
  public shakeFrames = 0;
  public shakeIntensity = 0;
  public bannerText = "ROUND 1";
  public bannerSubtext = "";
  public winnerSlot: 0 | 1 | null = null;
  public showHitboxes = false;

  private nextProjectileId = 1;
  private ai = new CpuAI();
  private koSlowCounter = 0;
  private trainingHealDelay = 0;
  private remoteP2Snap: InputSnapshot | null = null;
  private remoteP2Special = false;
  private sfxQueue: string[] = [];

  constructor(
    p1Id: FighterId,
    p2Id: FighterId,
    mode: GameMode,
    private audio: ArcadeAudio,
  ) {
    this.mode = mode;
    this.fighters = [this.createFighter(0, p1Id), this.createFighter(1, p2Id)];
    this.startRound(1);
  }

  private createFighter(slot: 0 | 1, id: FighterId): FighterRuntime {
    const config = FIGHTERS[id];
    return {
      slot,
      config,
      x: slot === 0 ? 290 : 670,
      y: 0,
      vx: 0,
      vy: 0,
      facing: slot === 0 ? 1 : -1,
      hp: config.maxHp,
      displayHp: config.maxHp,
      meter: this.mode === "training" ? 100 : 0,
      roundsWon: 0,
      action: "idle",
      actionFrame: 0,
      stunFrames: 0,
      moveHasHit: false,
      moveHasSpawnedProjectile: false,
      airAttackUsed: false,
      walkDistance: 0,
      comboCount: 0,
      comboTimer: 0,
      flashFrames: 0,
      afterimages: [],
    };
  }

  public startRound(num: number): void {
    this.roundNumber = num;
    this.projectiles = [];
    this.beams = [];
    this.particles = [];
    this.hitstopFrames = 0;
    this.superFlashFrames = 0;
    this.superFlashSlot = null;
    this.shakeFrames = 0;
    this.roundTimerFrames = 99 * 60;

    for (const f of this.fighters) {
      f.x = f.slot === 0 ? 290 : 670;
      f.y = 0;
      f.vx = 0;
      f.vy = 0;
      f.facing = f.slot === 0 ? 1 : -1;
      f.hp = f.config.maxHp;
      f.displayHp = f.config.maxHp;
      f.action = "idle";
      f.actionFrame = 0;
      f.stunFrames = 0;
      f.moveHasHit = false;
      f.moveHasSpawnedProjectile = false;
      f.airAttackUsed = false;
      f.walkDistance = 0;
      f.comboCount = 0;
      f.comboTimer = 0;
      f.flashFrames = 0;
      f.afterimages = [];
      if (this.mode === "training") {
        f.meter = 100;
      }
    }

    if (this.mode === "training") {
      this.phase = "fighting";
      this.bannerText = "";
      this.bannerSubtext = "";
    } else {
      this.phase = "intro";
      this.phaseTimer = 105;
      this.bannerText = `ROUND ${num}`;
      this.bannerSubtext = "PREPARE-SE";
      this.audio.roundStart();
    }
  }

  public getHurtbox(f: FighterRuntime): Rect {
    if (f.action === "knockdown" || f.action === "ko") {
      return { x: f.x - 50, y: FLOOR_Y + f.y - 42, w: 100, h: 42 };
    }
    const crouched = isCrouchAction(f.action);
    const w = 68;
    const h = crouched ? 112 : 168;
    return {
      x: f.x - w / 2,
      y: FLOOR_Y + f.y - h,
      w,
      h,
    };
  }

  public getActiveHitbox(f: FighterRuntime): Rect | null {
    if (!isAttackAction(f.action)) return null;
    const move = f.config.moves[f.action];
    if (move.isProjectile || move.isBeam) return null;
    if (
      f.actionFrame >= move.startup &&
      f.actionFrame < move.startup + move.active
    ) {
      const hb = move.hitbox;
      const x = f.facing === 1 ? f.x + hb.ox : f.x - hb.ox - hb.w;
      return {
        x,
        y: FLOOR_Y + f.y + hb.oy,
        w: hb.w,
        h: hb.h,
      };
    }
    return null;
  }

  public setRemoteP2Input(snap: InputSnapshot, specialPressed: boolean): void {
    if (!this.remoteP2Snap) {
      this.remoteP2Snap = { ...snap };
    } else {
      // Preserve edge-triggered button presses until Host consumes them
      this.remoteP2Snap = {
        ...snap,
        lpPressed: this.remoteP2Snap.lpPressed || snap.lpPressed,
        hpPressed: this.remoteP2Snap.hpPressed || snap.hpPressed,
        lkPressed: this.remoteP2Snap.lkPressed || snap.lkPressed,
        hkPressed: this.remoteP2Snap.hkPressed || snap.hkPressed,
        upPressed: this.remoteP2Snap.upPressed || snap.upPressed,
      };
    }
    if (specialPressed) this.remoteP2Special = true;
  }

  public exportNetworkState(): NetworkFightState {
    const sfxEvents = this.sfxQueue.splice(0, this.sfxQueue.length);
    return {
      fighters: [
        {
          x: this.fighters[0].x,
          y: this.fighters[0].y,
          vx: this.fighters[0].vx,
          vy: this.fighters[0].vy,
          facing: this.fighters[0].facing,
          hp: this.fighters[0].hp,
          displayHp: this.fighters[0].displayHp,
          meter: this.fighters[0].meter,
          roundsWon: this.fighters[0].roundsWon,
          action: this.fighters[0].action,
          actionFrame: this.fighters[0].actionFrame,
          stunFrames: this.fighters[0].stunFrames,
          walkDistance: this.fighters[0].walkDistance,
          comboCount: this.fighters[0].comboCount,
          flashFrames: this.fighters[0].flashFrames,
        },
        {
          x: this.fighters[1].x,
          y: this.fighters[1].y,
          vx: this.fighters[1].vx,
          vy: this.fighters[1].vy,
          facing: this.fighters[1].facing,
          hp: this.fighters[1].hp,
          displayHp: this.fighters[1].displayHp,
          meter: this.fighters[1].meter,
          roundsWon: this.fighters[1].roundsWon,
          action: this.fighters[1].action,
          actionFrame: this.fighters[1].actionFrame,
          stunFrames: this.fighters[1].stunFrames,
          walkDistance: this.fighters[1].walkDistance,
          comboCount: this.fighters[1].comboCount,
          flashFrames: this.fighters[1].flashFrames,
        },
      ],
      projectiles: this.projectiles.map((p) => ({ ...p })),
      beams: this.beams.map((b) => ({ ...b })),
      roundNumber: this.roundNumber,
      phase: this.phase,
      roundTimerFrames: this.roundTimerFrames,
      bannerText: this.bannerText,
      bannerSubtext: this.bannerSubtext,
      winnerSlot: this.winnerSlot,
      superFlashFrames: this.superFlashFrames,
      shakeFrames: this.shakeFrames,
      shakeIntensity: this.shakeIntensity,
      sfxEvents,
    };
  }

  public applyNetworkState(state: NetworkFightState): void {
    this.updateParticles();
    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i];
      const nf = state.fighters[i];
      if (nf.hp < f.hp) {
        this.spawnHitSparks(nf.x, FLOOR_Y + nf.y - 110, "#fde047", 10);
      }
      f.x = nf.x;
      f.y = nf.y;
      f.vx = nf.vx;
      f.vy = nf.vy;
      f.facing = nf.facing;
      f.hp = nf.hp;
      f.displayHp = nf.displayHp;
      f.meter = nf.meter;
      f.roundsWon = nf.roundsWon;
      f.action = nf.action;
      f.actionFrame = nf.actionFrame;
      f.stunFrames = nf.stunFrames;
      f.walkDistance = nf.walkDistance;
      f.comboCount = nf.comboCount;
      f.flashFrames = nf.flashFrames;
    }

    this.projectiles = state.projectiles;
    this.beams = state.beams;
    this.roundNumber = state.roundNumber;
    this.phase = state.phase;
    this.roundTimerFrames = state.roundTimerFrames;
    this.bannerText = state.bannerText;
    this.bannerSubtext = state.bannerSubtext;
    this.winnerSlot = state.winnerSlot;
    this.superFlashFrames = state.superFlashFrames;
    this.shakeFrames = state.shakeFrames;
    this.shakeIntensity = state.shakeIntensity;

    for (const sfx of state.sfxEvents) {
      if (sfx === "hit_heavy") this.audio.hit(true);
      else if (sfx === "hit_light") this.audio.hit(false);
      else if (sfx === "block") this.audio.block();
      else if (sfx === "ko") this.audio.ko();
      else if (sfx === "round") this.audio.roundStart();
      else if (sfx === "victory") this.audio.victory();
      else if (sfx === "sp_fire") this.audio.specialFireball();
      else if (sfx === "sp_thunder") this.audio.specialThunder();
      else if (sfx === "sp_kame") this.audio.specialKamehameha();
    }
  }

  public update(input: InputManager): void {
    // Update particles & smooth HP bars always
    this.updateParticles();
    for (const f of this.fighters) {
      if (f.displayHp > f.hp) {
        f.displayHp = Math.max(f.hp, f.displayHp - 5.5);
      } else if (f.displayHp < f.hp) {
        f.displayHp = f.hp;
      }
      if (f.flashFrames > 0) f.flashFrames--;
      for (const ai of f.afterimages) ai.alpha -= 0.08;
      f.afterimages = f.afterimages.filter((ai) => ai.alpha > 0.02);
    }

    if (this.shakeFrames > 0) this.shakeFrames--;

    // Super flash dramatic pause
    if (this.superFlashFrames > 0) {
      this.superFlashFrames--;
      return;
    }

    // Hitstop impact freeze
    if (this.hitstopFrames > 0) {
      this.hitstopFrames--;
      return;
    }

    // KO slow-motion
    if (this.phase === "ko_slowmo") {
      this.koSlowCounter++;
      this.phaseTimer--;
      if (this.phaseTimer <= 0) {
        this.finishRound();
        return;
      }
      if (this.koSlowCounter % 3 !== 0) {
        return;
      }
    }

    // Round intro countdown
    if (this.phase === "intro") {
      this.phaseTimer--;
      if (this.phaseTimer === 40) {
        this.bannerText = "FIGHT!";
        this.bannerSubtext = "";
      }
      if (this.phaseTimer <= 0) {
        this.phase = "fighting";
        this.bannerText = "";
        this.bannerSubtext = "";
      }
      return;
    }

    if (this.phase === "round_over") {
      this.phaseTimer--;
      for (const f of this.fighters) {
        f.actionFrame++;
      }
      if (this.phaseTimer <= 0) {
        if (
          this.fighters[0].roundsWon >= 2 ||
          this.fighters[1].roundsWon >= 2
        ) {
          this.phase = "match_over";
          this.winnerSlot = this.fighters[0].roundsWon >= 2 ? 0 : 1;
          this.audio.victory();
        } else {
          this.startRound(this.roundNumber + 1);
        }
      }
      return;
    }

    if (this.phase === "match_over") {
      for (const f of this.fighters) f.actionFrame++;
      return;
    }

    // Round timer (skip in training)
    if (this.phase === "fighting" && this.mode !== "training") {
      this.roundTimerFrames = Math.max(0, this.roundTimerFrames - 1);
      if (this.roundTimerFrames === 0) {
        this.bannerText = "TIME OVER";
        this.phase = "round_over";
        this.phaseTimer = 110;
        const p1Pct = this.fighters[0].hp / this.fighters[0].config.maxHp;
        const p2Pct = this.fighters[1].hp / this.fighters[1].config.maxHp;
        if (p1Pct >= p2Pct) {
          this.fighters[0].roundsWon++;
          this.fighters[0].action = "victory";
          this.bannerSubtext = `${this.fighters[0].config.name} VENCEU!`;
        } else {
          this.fighters[1].roundsWon++;
          this.fighters[1].action = "victory";
          this.bannerSubtext = `${this.fighters[1].config.name} VENCEU!`;
        }
        return;
      }
    }

    // Read inputs for P1 and P2
    const p1Snap = input.getSnapshot(0, this.mode !== "versus");
    const p1Rec = input.recordPlayerInput(0, p1Snap, this.fighters[0].facing);

    let p2Snap = input.getSnapshot(1, false);
    let p2Rec = {
      dir: 5,
      attackPressed: null as AttackButton | null,
      qcfDetected: false,
    };

    if (this.mode === "versus") {
      p2Rec = input.recordPlayerInput(1, p2Snap, this.fighters[1].facing);
    } else if (this.mode === "online") {
      if (this.remoteP2Snap) {
        p2Snap = { ...this.remoteP2Snap };
        // Clear consumed edge flags
        this.remoteP2Snap.lpPressed = false;
        this.remoteP2Snap.hpPressed = false;
        this.remoteP2Snap.lkPressed = false;
        this.remoteP2Snap.hkPressed = false;
        this.remoteP2Snap.upPressed = false;
      } else {
        p2Snap = {
          left: false,
          right: false,
          up: false,
          down: false,
          lp: false,
          hp: false,
          lk: false,
          hk: false,
          lpPressed: false,
          hpPressed: false,
          lkPressed: false,
          hkPressed: false,
          upPressed: false,
        };
      }
      p2Rec = input.recordPlayerInput(1, p2Snap, this.fighters[1].facing);
      if (this.remoteP2Special) {
        p2Rec.qcfDetected = true;
        this.remoteP2Special = false;
      }
    } else if (this.mode === "cpu") {
      const aiOut = this.ai.computeInput(
        this.fighters[1],
        this.fighters[0],
        this.projectiles,
      );
      p2Snap = aiOut.snap;
      let btn: AttackButton | null = null;
      if (p2Snap.lpPressed) btn = "LP";
      else if (p2Snap.hpPressed) btn = "HP";
      else if (p2Snap.lkPressed) btn = "LK";
      else if (p2Snap.hkPressed) btn = "HK";
      p2Rec = {
        dir: 5,
        attackPressed: btn,
        qcfDetected: aiOut.triggerSpecial,
      };
    } else {
      // Training dummy: stands & auto-recovers
      p2Snap = {
        left: false,
        right: false,
        up: false,
        down: false,
        lp: false,
        hp: false,
        lk: false,
        hk: false,
        lpPressed: false,
        hpPressed: false,
        lkPressed: false,
        hkPressed: false,
        upPressed: false,
      };
    }

    // Update each fighter
    if (this.phase === "fighting") {
      this.updateFighter(
        this.fighters[0],
        this.fighters[1],
        p1Snap,
        p1Rec.attackPressed,
        p1Rec.qcfDetected,
      );
      this.updateFighter(
        this.fighters[1],
        this.fighters[0],
        p2Snap,
        p2Rec.attackPressed,
        p2Rec.qcfDetected,
      );
    } else {
      // ko_slowmo physics only
      for (const f of this.fighters) {
        this.applyPhysics(f);
        f.actionFrame++;
      }
    }

    // Resolve pushbox collision so fighters don't overlap
    this.resolvePushboxes();

    // Update projectiles & continuous beams (Kamehameha)
    this.updateProjectiles();
    this.updateBeams(p1Snap, p2Snap);

    // Check melee & projectile hits
    if (this.phase === "fighting") {
      this.checkMeleeHit(this.fighters[0], this.fighters[1], p2Snap);
      this.checkMeleeHit(this.fighters[1], this.fighters[0], p1Snap);
      this.checkProjectileHits(p1Snap, p2Snap);
    }

    // Training mode auto-heal & meter refill
    if (this.mode === "training") {
      this.fighters[0].meter = Math.min(100, this.fighters[0].meter + 0.6);
      const dummy = this.fighters[1];
      if (dummy.stunFrames > 0) {
        this.trainingHealDelay = 75;
      } else if (this.trainingHealDelay > 0) {
        this.trainingHealDelay--;
      } else if (dummy.hp < dummy.config.maxHp) {
        dummy.hp = Math.min(dummy.config.maxHp, dummy.hp + 20);
      }
    }
  }

  private updateFighter(
    f: FighterRuntime,
    opp: FighterRuntime,
    snap: ReturnType<InputManager["getSnapshot"]>,
    attackBtn: AttackButton | null,
    qcfDetected: boolean,
  ): void {
    f.actionFrame++;

    if (f.comboTimer > 0) {
      f.comboTimer--;
      if (f.comboTimer === 0) f.comboCount = 0;
    }

    const onGround = f.y === 0;

    // Auto-face opponent when grounded & neutral/walking/crouching
    if (
      onGround &&
      (f.action === "idle" ||
        f.action === "walk_fwd" ||
        f.action === "walk_back" ||
        f.action === "crouch")
    ) {
      f.facing = opp.x >= f.x ? 1 : -1;
    }

    // Handle hitstun / guardstun / knockdown
    if (
      f.action === "hitstun" ||
      f.action === "guard" ||
      f.action === "crouch_guard"
    ) {
      f.stunFrames--;
      f.vx *= 0.82;
      this.applyPhysics(f);
      if (f.stunFrames <= 0) {
        f.action = f.action === "crouch_guard" && snap.down ? "crouch" : "idle";
        f.actionFrame = 0;
        f.vx = 0;
      }
      return;
    }

    if (f.action === "knockdown") {
      f.stunFrames--;
      f.vx *= 0.86;
      this.applyPhysics(f);
      if (f.y === 0 && f.actionFrame === 12) {
        this.spawnDust(f.x, FLOOR_Y, 6);
      }
      if (f.stunFrames <= 0 && f.y === 0) {
        f.action = "idle";
        f.actionFrame = 0;
        f.vx = 0;
      }
      return;
    }

    if (f.action === "ko" || f.action === "victory") {
      f.vx *= 0.85;
      this.applyPhysics(f);
      return;
    }

    // Determine requested attack (standing, crouching, or jumping!)
    let requestedMove: MoveType | null = null;
    if (qcfDetected && f.meter >= 100 && onGround) {
      requestedMove = "special";
    } else if (attackBtn) {
      if (!onGround && !f.airAttackUsed) {
        if (attackBtn === "LP") requestedMove = "jump_lp";
        else if (attackBtn === "HP") requestedMove = "jump_hp";
        else if (attackBtn === "LK") requestedMove = "jump_lk";
        else if (attackBtn === "HK") requestedMove = "jump_hk";
      } else if (onGround && snap.down) {
        if (attackBtn === "LP") requestedMove = "crouch_lp";
        else if (attackBtn === "HP") requestedMove = "crouch_hp";
        else if (attackBtn === "LK") requestedMove = "crouch_lk";
        else if (attackBtn === "HK") requestedMove = "crouch_hk";
      } else if (onGround) {
        if (attackBtn === "LP") requestedMove = "light_punch";
        else if (attackBtn === "HP") requestedMove = "heavy_punch";
        else if (attackBtn === "LK") requestedMove = "light_kick";
        else if (attackBtn === "HK") requestedMove = "heavy_kick";
      }
    }

    // Currently performing an attack?
    if (isAttackAction(f.action)) {
      const move = f.config.moves[f.action];
      const total = move.startup + move.active + move.recovery;

      // Landing Cancel for air attacks (standard arcade jump-in combo!)
      if (move.isAir) {
        this.applyPhysics(f);
        if (f.y === 0) {
          f.action = snap.down ? "crouch" : "idle";
          f.actionFrame = 0;
          f.vx = 0;
          f.airAttackUsed = false;
          this.spawnDust(f.x, FLOOR_Y, 5);
          return;
        }
        if (f.actionFrame >= total) {
          f.action = "jump";
          f.actionFrame = 0;
        }
        return;
      }

      // Combo cancel window (only after connecting on hit or block)
      if (
        requestedMove &&
        f.moveHasHit &&
        move.cancelableInto.includes(requestedMove)
      ) {
        this.startAttack(f, requestedMove);
        return;
      }

      // Special projectile spawn (Kenji / Lula) or continuous beam spawn (Goku Kamehameha!)
      if (
        (move.isProjectile || move.isBeam) &&
        !f.moveHasSpawnedProjectile &&
        f.actionFrame >= move.startup
      ) {
        f.moveHasSpawnedProjectile = true;
        if (move.isBeam) {
          this.spawnBeam(f, move);
        } else {
          this.spawnProjectile(f, move);
        }
      }

      // Special electric dash (Kuro) or multi-hit Knife Combo Rush + Brutal Finisher Kick (Orlando)
      if (move.isComboRush) {
        const activeStart = move.startup;
        const flurryEnd = activeStart + 20;
        const finisherStart = flurryEnd + 2;
        const finisherEnd = activeStart + move.active;

        if (f.actionFrame >= activeStart && f.actionFrame < flurryEnd) {
          // Dash in during first 8 frames or until close to opponent
          const distToOpp = Math.abs(opp.x - f.x);
          f.vx = distToOpp > 88 ? f.facing * (move.dashSpeed ?? 12) : f.facing * 2.2;
          if (f.actionFrame % 3 === 0) {
            f.afterimages.push({
              x: f.x,
              y: f.y,
              facing: f.facing,
              pose: 'special_2',
              alpha: 0.6,
              tint: '#ef4444',
            });
          }
          // Reset moveHasHit every 5 frames to deliver 4 rapid knife slashes!
          if ((f.actionFrame - activeStart) % 5 === 0) {
            f.moveHasHit = false;
          }
        } else if (f.actionFrame === finisherStart) {
          // Launch the BRUTAL FINISHER KICK!
          f.moveHasHit = false;
          f.vx = f.facing * 7.5;
          this.audio.whoosh(true);
        } else if (f.actionFrame > finisherStart && f.actionFrame < finisherEnd) {
          f.vx *= 0.84;
        } else {
          f.vx *= 0.72;
        }
      } else if (move.dashSpeed) {
        if (
          f.actionFrame >= move.startup &&
          f.actionFrame < move.startup + move.active
        ) {
          f.vx = f.facing * move.dashSpeed;
          if (f.actionFrame % 2 === 0) {
            f.afterimages.push({
              x: f.x,
              y: f.y,
              facing: f.facing,
              pose: "special_2",
              alpha: 0.65,
              tint: "#00e5ff",
            });
            this.spawnLightning(f.x, FLOOR_Y + f.y - 90, "#00e5ff", 3);
          }
        } else {
          f.vx *= 0.72;
        }
      } else {
        f.vx *= 0.78;
      }

      this.applyPhysics(f);

      if (f.actionFrame >= total) {
        f.action = move.isCrouch && snap.down ? "crouch" : "idle";
        f.actionFrame = 0;
        f.vx = 0;
      }
      return;
    }

    // Start new attack from neutral/walk/crouch/air
    if (requestedMove) {
      this.startAttack(f, requestedMove);
      return;
    }

    // Jump
    if (onGround && snap.upPressed) {
      f.vy = f.config.jumpVelocity;
      const moveDir = (snap.right ? 1 : 0) - (snap.left ? 1 : 0);
      f.vx = moveDir * (f.config.walkSpeed * 1.08);
      f.action = "jump";
      f.actionFrame = 0;
      f.airAttackUsed = false;
      this.spawnDust(f.x, FLOOR_Y, 6);
      this.applyPhysics(f);
      return;
    }

    // Airborne
    if (!onGround) {
      this.applyPhysics(f);
      if (f.y === 0) {
        f.action = snap.down ? "crouch" : "idle";
        f.actionFrame = 0;
        f.vx = 0;
        f.airAttackUsed = false;
        this.spawnDust(f.x, FLOOR_Y, 5);
      }
      return;
    }

    // Crouch
    if (snap.down) {
      f.vx = 0;
      if (f.action !== "crouch") {
        f.action = "crouch";
        f.actionFrame = 0;
      }
      return;
    }

    // Walking (distance-synchronized 6-frame stride to eliminate foot sliding!)
    const moveDir = (snap.right ? 1 : 0) - (snap.left ? 1 : 0);
    if (moveDir !== 0) {
      const movingForward = moveDir === f.facing;
      const speed = movingForward ? f.config.walkSpeed : f.config.backWalkSpeed;
      f.vx = moveDir * speed;
      const nextAct: FighterAction = movingForward ? "walk_fwd" : "walk_back";
      if (f.action !== nextAct) {
        f.action = nextAct;
        f.actionFrame = 0;
      }

      const prevX = f.x;
      this.applyPhysics(f);
      const actualDx = f.x - prevX;

      // 1 full 6-frame double-stride = 132px of real ground travel (~22px per frame)
      const prevStep = Math.floor(Math.abs(f.walkDistance) / 66);
      f.walkDistance += actualDx * f.facing;
      const currStep = Math.floor(Math.abs(f.walkDistance) / 66);
      if (currStep !== prevStep && Math.abs(actualDx) > 0.1) {
        this.spawnDust(f.x - moveDir * 16, FLOOR_Y, 2);
      }
    } else {
      f.vx = 0;
      if (f.action !== "idle") {
        f.action = "idle";
        f.actionFrame = 0;
      }
    }
  }

  private startAttack(f: FighterRuntime, moveId: MoveType): void {
    const move = f.config.moves[moveId];
    f.action = moveId;
    f.actionFrame = 0;
    f.moveHasHit = false;
    f.moveHasSpawnedProjectile = false;

    if (move.isAir) {
      f.airAttackUsed = true;
      const heavy = moveId === "jump_hp" || moveId === "jump_hk";
      this.audio.whoosh(heavy);
      return;
    }

    f.vx = 0;

    if (move.meterCost > 0) {
      f.meter = Math.max(0, f.meter - move.meterCost);
      this.superFlashFrames = 14;
      this.superFlashSlot = f.slot;
      this.shakeFrames = 10;
      this.shakeIntensity = 6;
      if (f.config.id === "kuro") {
        this.audio.specialThunder();
        this.sfxQueue.push("sp_thunder");
      } else if (f.config.id === "goku" || f.config.id === "vegeta") {
        this.audio.specialKamehameha();
        this.sfxQueue.push("sp_kame");
      } else {
        this.audio.specialFireball();
        this.sfxQueue.push("sp_fire");
      }
      // Dramatic ring burst around fighter
      this.particles.push({
        x: f.x,
        y: FLOOR_Y + f.y - 105,
        vx: 0,
        vy: 0,
        size: 16,
        color: f.config.secondaryColor,
        alpha: 1,
        life: 0,
        maxLife: 22,
        kind: "ring",
      });
    } else {
      const heavy =
        moveId === "heavy_punch" ||
        moveId === "heavy_kick" ||
        moveId === "crouch_hp" ||
        moveId === "crouch_hk";
      this.audio.whoosh(heavy);
      if (heavy) {
        f.vx = f.facing * (move.isCrouch ? 3.5 : 4.5);
      }
    }
  }

  private spawnBeam(f: FighterRuntime, move: MoveData): void {
    const isBigBang = f.config.id === "vegeta";
    this.shakeFrames = 28;
    this.shakeIntensity = isBigBang ? 8 : 7;
    this.beams.push({
      ownerSlot: f.slot,
      beamPrefix: isBigBang ? "bigbang" : "kame",
      x: f.x + f.facing * (isBigBang ? 130 : 44),
      y: FLOOR_Y + f.y - (isBigBang ? 130 : 96),
      facing: f.facing,
      length: 52,
      maxLength: 880,
      height: isBigBang ? 70 : 64,
      age: 0,
      duration: move.active,
      hitCooldown: 0,
      hitsRemaining: 10,
      damagePerHit: move.damage,
      chipPerHit: move.chipDamage,
      active: true,
    });
  }

  private updateBeams(
    p1Snap: ReturnType<InputManager["getSnapshot"]>,
    p2Snap: ReturnType<InputManager["getSnapshot"]>,
  ): void {
    for (const b of this.beams) {
      if (!b.active) continue;
      b.age++;
      b.length = Math.min(b.maxLength, b.length + 46);
      if (b.hitCooldown > 0) b.hitCooldown--;

      // Continuous energy sparks along the beam
      if (b.age % 2 === 0) {
        const isBigBang = b.beamPrefix === "bigbang";
        const rx = b.x + b.facing * (Math.random() * b.length);
        this.particles.push({
          x: rx,
          y: b.y + (Math.random() - 0.5) * b.height,
          vx: b.facing * (3 + Math.random() * 5),
          vy: (Math.random() - 0.5) * 3,
          size: 4 + Math.random() * 5,
          color: isBigBang
            ? Math.random() < 0.45
              ? "#f5d0fe"
              : "#a855f7"
            : Math.random() < 0.5
              ? "#ffffff"
              : "#38bdf8",
          alpha: 0.95,
          life: 0,
          maxLife: 10,
          kind: "spark",
        });
      }

      // Multi-hit collision check
      if (
        this.phase === "fighting" &&
        b.hitsRemaining > 0 &&
        b.hitCooldown === 0
      ) {
        const att = this.fighters[b.ownerSlot];
        const def = this.fighters[b.ownerSlot === 0 ? 1 : 0];
        const defSnap = def.slot === 0 ? p1Snap : p2Snap;

        if (def.action !== "knockdown" && def.action !== "ko") {
          const beamRect: Rect = {
            x: b.facing === 1 ? b.x : b.x - b.length,
            y: b.y - b.height / 2,
            w: b.length,
            h: b.height,
          };
          const hurtbox = this.getHurtbox(def);
          if (rectsOverlap(beamRect, hurtbox)) {
            b.hitsRemaining--;
            b.hitCooldown = 6;
            const move = att.config.moves.special;
            const guard = this.evaluateBlock(def, defSnap, move.hitHeight);
            this.applyHit(
              att,
              def,
              move,
              guard.blocked,
              guard.crouchBlock,
              def.x,
              b.y,
            );
          }
        }
      }

      if (b.age >= b.duration) {
        b.active = false;
      }
    }
    this.beams = this.beams.filter((b) => b.active);
  }

  private spawnProjectile(f: FighterRuntime, move: MoveData): void {
    const isImposto = f.config.id === "lula";
    const isCrimson = f.config.id === "khazan";
    const isKnife = f.config.id === "orlando" && move.id === "heavy_punch";
    this.projectiles.push({
      id: this.nextProjectileId++,
      ownerSlot: f.slot,
      spritePrefix: isKnife ? "knife" : isImposto ? "imposto" : isCrimson ? "crimson" : "hadou",
      x: f.x + f.facing * (isImposto ? 90 : isKnife ? 64 : 76),
      y: FLOOR_Y + f.y - (isKnife ? 124 : 114),
      vx: f.facing * (isKnife ? 14.0 : isImposto ? 9.5 : isCrimson ? 11.2 : 10.5),
      radius: isKnife ? 22 : isImposto ? 42 : 30,
      damage: move.damage,
      chipDamage: move.chipDamage,
      hitstun: move.hitstun,
      blockstun: move.blockstun,
      hitstop: move.hitstop,
      pushback: move.pushback,
      color: isKnife ? "#e2e8f0" : isImposto ? "#facc15" : isCrimson ? "#f43f5e" : "#38bdf8",
      age: 0,
      active: true,
    });
  }

  private applyPhysics(f: FighterRuntime): void {
    f.x += f.vx;
    f.y += f.vy;

    if (f.y < 0) {
      f.vy += f.config.gravity;
    }
    if (f.y >= 0) {
      f.y = 0;
      f.vy = 0;
    }

    if (f.x < STAGE_LEFT) f.x = STAGE_LEFT;
    if (f.x > STAGE_RIGHT) f.x = STAGE_RIGHT;
  }

  private resolvePushboxes(): void {
    const [a, b] = this.fighters;
    // Allow jumping over each other cleanly
    if (Math.abs(a.y - b.y) > 95) return;

    const minDist = 66;
    const dx = b.x - a.x;
    const absDx = Math.abs(dx);
    if (absDx < minDist) {
      const push = (minDist - absDx) / 2;
      const dir = dx >= 0 ? 1 : -1;
      a.x = Math.max(STAGE_LEFT, Math.min(STAGE_RIGHT, a.x - dir * push));
      b.x = Math.max(STAGE_LEFT, Math.min(STAGE_RIGHT, b.x + dir * push));
    }
  }

  /**
   * Classic Arcade High / Low / Overhead Guard Check:
   * - 'low' (crouch kicks) MUST be blocked crouching (↙)
   * - 'overhead' (jump attacks) MUST be blocked standing (←)
   * - 'mid' (standing attacks, crouch punches, projectiles) can be blocked standing or crouching
   */
  private evaluateBlock(
    def: FighterRuntime,
    defSnap: ReturnType<InputManager["getSnapshot"]>,
    hitHeight: MoveData["hitHeight"],
  ): { blocked: boolean; crouchBlock: boolean } {
    if (def.y < 0) return { blocked: false, crouchBlock: false };
    if (isAttackAction(def.action))
      return { blocked: false, crouchBlock: false };
    if (
      def.action === "hitstun" ||
      def.action === "knockdown" ||
      def.action === "ko"
    ) {
      return { blocked: false, crouchBlock: false };
    }
    const holdingBack =
      def.facing === 1
        ? defSnap.left && !defSnap.right
        : defSnap.right && !defSnap.left;
    if (!holdingBack) return { blocked: false, crouchBlock: false };

    const crouching =
      defSnap.down || def.action === "crouch" || def.action === "crouch_guard";
    if (hitHeight === "low" && !crouching) {
      return { blocked: false, crouchBlock: false };
    }
    if (hitHeight === "overhead" && crouching) {
      return { blocked: false, crouchBlock: false };
    }
    return { blocked: true, crouchBlock: crouching };
  }

  private checkMeleeHit(
    att: FighterRuntime,
    def: FighterRuntime,
    defSnap: ReturnType<InputManager["getSnapshot"]>,
  ): void {
    if (att.moveHasHit) return;
    if (def.action === "knockdown" || def.action === "ko") return;
    const hitbox = this.getActiveHitbox(att);
    if (!hitbox) return;
    const hurtbox = this.getHurtbox(def);
    if (!rectsOverlap(hitbox, hurtbox)) return;

    att.moveHasHit = true;
    let move = att.config.moves[att.action as MoveType];
    // Orlando's Super Finisher Kick (final hit of Fúria da Lâmina deals brutal 82 dmg + knockdown!)
    if (move.isComboRush && att.actionFrame >= move.startup + 22) {
      move = {
        ...move,
        damage: 82,
        chipDamage: 18,
        hitstun: 36,
        blockstun: 20,
        hitstop: 12,
        pushback: 26,
        knockdown: true,
      };
    }
    const guard = this.evaluateBlock(def, defSnap, move.hitHeight);
    const impactX =
      (Math.max(hitbox.x, hurtbox.x) +
        Math.min(hitbox.x + hitbox.w, hurtbox.x + hurtbox.w)) /
      2;
    const impactY =
      (Math.max(hitbox.y, hurtbox.y) +
        Math.min(hitbox.y + hitbox.h, hurtbox.y + hurtbox.h)) /
      2;

    this.applyHit(
      att,
      def,
      move,
      guard.blocked,
      guard.crouchBlock,
      impactX,
      impactY,
    );
  }

  private updateProjectiles(): void {
    for (const p of this.projectiles) {
      if (!p.active) continue;
      p.x += p.vx;
      p.age++;

      if (p.age % 2 === 0) {
        const isImposto = p.spritePrefix === "imposto";
        const isCrimson = p.spritePrefix === "crimson";
        this.particles.push({
          x: p.x - Math.sign(p.vx) * (isImposto ? 64 : 16),
          y: p.y + (Math.random() - 0.5) * 32,
          vx: -Math.sign(p.vx) * (1 + Math.random() * 2.5),
          vy: (Math.random() - 0.5) * 2,
          size: 4 + Math.random() * 5,
          color: isImposto
            ? Math.random() < 0.5
              ? "#facc15"
              : "#ef4444"
            : isCrimson
              ? Math.random() < 0.5
                ? "#f43f5e"
                : "#581c87"
              : Math.random() < 0.5
                ? "#e0f2fe"
                : "#38bdf8",
          alpha: 0.9,
          life: 0,
          maxLife: 12,
          kind: "spark",
        });
      }

      if (p.x < -80 || p.x > 1040) {
        p.active = false;
      }
    }

    // Projectile clash
    for (let i = 0; i < this.projectiles.length; i++) {
      for (let j = i + 1; j < this.projectiles.length; j++) {
        const a = this.projectiles[i];
        const b = this.projectiles[j];
        if (!a.active || !b.active || a.ownerSlot === b.ownerSlot) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius) {
          a.active = false;
          b.active = false;
          this.spawnHitSparks((a.x + b.x) / 2, (a.y + b.y) / 2, "#38bdf8", 16);
          this.audio.hit(true);
        }
      }
    }

    this.projectiles = this.projectiles.filter((p) => p.active);
  }

  private checkProjectileHits(
    p1Snap: ReturnType<InputManager["getSnapshot"]>,
    p2Snap: ReturnType<InputManager["getSnapshot"]>,
  ): void {
    for (const p of this.projectiles) {
      if (!p.active) continue;
      const att = this.fighters[p.ownerSlot];
      const def = this.fighters[p.ownerSlot === 0 ? 1 : 0];
      const defSnap = def.slot === 0 ? p1Snap : p2Snap;

      const projRect: Rect = {
        x: p.x - p.radius,
        y: p.y - p.radius,
        w: p.radius * 2,
        h: p.radius * 2,
      };
      const hurtbox = this.getHurtbox(def);

      if (
        rectsOverlap(projRect, hurtbox) &&
        def.action !== "knockdown" &&
        def.action !== "ko"
      ) {
        p.active = false;
        const move =
          p.spritePrefix === "knife"
            ? att.config.moves.heavy_punch
            : att.config.moves.special;
        const guard = this.evaluateBlock(def, defSnap, move.hitHeight);
        this.applyHit(
          att,
          def,
          move,
          guard.blocked,
          guard.crouchBlock,
          p.x,
          p.y,
        );
      }
    }
  }

  private applyHit(
    att: FighterRuntime,
    def: FighterRuntime,
    move: MoveData,
    blocked: boolean,
    crouchBlock: boolean,
    impactX: number,
    impactY: number,
  ): void {
    const heavy =
      move.id === "heavy_punch" ||
      move.id === "heavy_kick" ||
      move.id === "crouch_hp" ||
      move.id === "crouch_hk" ||
      move.id === "jump_hp" ||
      move.id === "jump_hk" ||
      move.id === "special";

    this.hitstopFrames = move.hitstop;
    this.shakeFrames = heavy ? 10 : 4;
    this.shakeIntensity = move.id === "special" ? 9 : heavy ? 5 : 2;

    if (blocked) {
      def.action = crouchBlock ? "crouch_guard" : "guard";
      def.actionFrame = 0;
      def.stunFrames = move.blockstun;
      def.vx = att.facing * (move.pushback * 0.7);
      if (move.chipDamage > 0) {
        def.hp = Math.max(1, def.hp - move.chipDamage);
      }
      att.meter = Math.min(100, att.meter + move.meterGainBlock);
      def.meter = Math.min(100, def.meter + 6);
      this.audio.block();
      this.sfxQueue.push("block");
      this.spawnBlockSparks(impactX, impactY);
    } else {
      // Combo scaling
      if (def.action === "hitstun") {
        att.comboCount++;
      } else {
        att.comboCount = 1;
      }
      att.comboTimer = 90;
      const scale = Math.max(0.55, 1 - (att.comboCount - 1) * 0.12);
      const dmg = Math.round(move.damage * scale);

      def.hp = Math.max(0, def.hp - dmg);
      def.flashFrames = 6;

      if (move.knockdown && def.hp > 0) {
        def.action = "knockdown";
        def.actionFrame = 0;
        def.stunFrames = 38;
        def.vx = att.facing * (move.pushback * 0.75);
        def.vy = -6.5;
      } else {
        def.action = "hitstun";
        def.actionFrame = 0;
        def.stunFrames = move.hitstun;
        def.vx = att.facing * move.pushback;
      }

      att.meter = Math.min(100, att.meter + move.meterGainHit);
      def.meter = Math.min(100, def.meter + Math.round(dmg * 0.1));

      this.audio.hit(heavy);
      this.sfxQueue.push(heavy ? "hit_heavy" : "hit_light");
      this.spawnHitSparks(
        impactX,
        impactY,
        move.id === "special"
          ? att.config.secondaryColor
          : heavy
            ? "#ff9500"
            : "#fde047",
        heavy ? 18 : 10,
      );

      // KO check (skip KO in training mode)
      if (def.hp <= 0) {
        if (this.mode === "training") {
          def.hp = 1;
        } else {
          def.action = "ko";
          def.actionFrame = 0;
          def.vx = att.facing * 10;
          def.vy = -8;
          this.phase = "ko_slowmo";
          this.phaseTimer = 75;
          this.koSlowCounter = 0;
          this.bannerText = "K.O.!";
          this.bannerSubtext = "";
          this.shakeFrames = 20;
          this.shakeIntensity = 12;
          this.audio.ko();
          this.sfxQueue.push("ko");
        }
      }
    }
  }

  private finishRound(): void {
    this.phase = "round_over";
    this.phaseTimer = 110;
    const p1Alive = this.fighters[0].hp > 0;
    const p2Alive = this.fighters[1].hp > 0;

    if (p1Alive && !p2Alive) {
      this.fighters[0].roundsWon++;
      this.fighters[0].action = "victory";
      this.fighters[0].actionFrame = 0;
      this.bannerText = `${this.fighters[0].config.name} WINS!`;
      this.bannerSubtext =
        this.fighters[0].hp === this.fighters[0].config.maxHp ? "PERFECT!" : "";
    } else if (p2Alive && !p1Alive) {
      this.fighters[1].roundsWon++;
      this.fighters[1].action = "victory";
      this.fighters[1].actionFrame = 0;
      this.bannerText = `${this.fighters[1].config.name} WINS!`;
      this.bannerSubtext =
        this.fighters[1].hp === this.fighters[1].config.maxHp ? "PERFECT!" : "";
    } else {
      this.bannerText = "DOUBLE K.O.";
      this.bannerSubtext = "";
    }
  }

  private spawnHitSparks(
    x: number,
    y: number,
    color: string,
    count: number,
  ): void {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      size: 10,
      color,
      alpha: 1,
      life: 0,
      maxLife: 12,
      kind: "ring",
    });
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 3 + Math.random() * 9;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 3 + Math.random() * 5,
        color: i % 3 === 0 ? "#ffffff" : color,
        alpha: 1,
        life: 0,
        maxLife: 10 + Math.floor(Math.random() * 10),
        kind: "spark",
      });
    }
  }

  private spawnBlockSparks(x: number, y: number): void {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      size: 14,
      color: "#60a5fa",
      alpha: 0.95,
      life: 0,
      maxLife: 10,
      kind: "ring",
    });
    for (let i = 0; i < 8; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2 + Math.random() * 5;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 3 + Math.random() * 3,
        color: "#bae6fd",
        alpha: 1,
        life: 0,
        maxLife: 10,
        kind: "spark",
      });
    }
  }

  private spawnDust(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 32,
        y: y - 4,
        vx: (Math.random() - 0.5) * 3.5,
        vy: -0.8 - Math.random() * 2,
        size: 5 + Math.random() * 5,
        color: "rgba(235, 225, 210, 0.7)",
        alpha: 0.75,
        life: 0,
        maxLife: 16,
        kind: "dust",
      });
    }
  }

  private spawnLightning(
    x: number,
    y: number,
    color: string,
    count: number,
  ): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 50,
        y: y + (Math.random() - 0.5) * 60,
        vx: (Math.random() - 0.5) * 4,
        vy: (Math.random() - 0.5) * 4,
        size: 16 + Math.random() * 14,
        color,
        alpha: 1,
        life: 0,
        maxLife: 8,
        kind: "lightning",
        angle: Math.random() * Math.PI * 2,
      });
    }
  }

  private updateParticles(): void {
    for (const p of this.particles) {
      p.life++;
      p.x += p.vx;
      p.y += p.vy;
      if (p.kind === "ring") {
        p.size += 5.5;
      } else {
        p.vx *= 0.9;
        p.vy *= 0.9;
      }
      p.alpha = Math.max(0, 1 - p.life / p.maxLife);
    }
    this.particles = this.particles.filter((p) => p.life < p.maxLife);
  }
}
