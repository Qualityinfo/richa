import './style.css';
import { ARENAS } from './data/fighters';
import { loadAllAssets } from './engine/assets';
import { ArcadeAudio } from './engine/audio';
import { FightSimulation } from './engine/fight';
import { InputManager } from './engine/input';
import { ArcadeRenderer } from './engine/renderer';
import { ArenaId, FighterId, GameMode, ScreenState } from './types';

async function bootstrap() {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fde047';
    ctx.font = '18px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('CARREGANDO SPRITES...', canvas.width / 2, canvas.height / 2);
  }

  const assets = await loadAllAssets();
  const renderer = new ArcadeRenderer(canvas, assets);
  const input = new InputManager();
  const audio = new ArcadeAudio();

  let screen: ScreenState = 'title';
  let titleIdx = 0;
  let mode: GameMode = 'cpu';
  let p1Id: FighterId = 'kenji';
  let p2Id: FighterId = 'kuro';
  let arenaId: ArenaId = 'dojo';
  let selectStep: 'p1' | 'p2' | 'arena' = 'p1';
  let vsTimer = 0;
  let resultIdx = 0;
  let sim: FightSimulation | null = null;
  let tick = 0;

  const roster: FighterId[] = ['kenji', 'kuro', 'lula', 'goku', 'khazan'];
  const arenaIds: ArenaId[] = ARENAS.map((a) => a.id);

  function startMatch() {
    input.clearBuffers();
    sim = new FightSimulation(p1Id, p2Id, mode, audio);
    screen = 'fight';
    audio.startBgm();
  }

  function update() {
    tick++;
    input.beginFrame();

    const t = input.touch.getState();

    const up = input.isCodePressed('ArrowUp') || input.isCodePressed('KeyW') || t.upPressed;
    const down = input.isCodePressed('ArrowDown') || input.isCodePressed('KeyS') || t.downPressed;
    const left = input.isCodePressed('ArrowLeft') || input.isCodePressed('KeyA') || t.leftPressed;
    const right = input.isCodePressed('ArrowRight') || input.isCodePressed('KeyD') || t.rightPressed;
    const confirm =
      input.isCodePressed('Enter') ||
      input.isCodePressed('Space') ||
      input.isCodePressed('KeyU') ||
      t.lpPressed ||
      t.hpPressed ||
      t.lkPressed ||
      t.hkPressed ||
      t.specialPressed;
    const back = input.isCodePressed('Escape') || input.isCodePressed('Backspace') || t.menuPressed;

    if (up || down || left || right || confirm) {
      audio.unlock();
    }

    if (input.isCodePressed('KeyM') || t.mutePressed) {
      const isMuted = audio.toggleMute();
      input.touch.setMutedIcon(isMuted);
      if (!isMuted && screen === 'fight') audio.startBgm();
    }

    if (screen === 'title') {
      if (up) {
        titleIdx = (titleIdx + 2) % 3;
        audio.menuMove();
      } else if (down) {
        titleIdx = (titleIdx + 1) % 3;
        audio.menuMove();
      } else if (confirm) {
        mode = titleIdx === 0 ? 'cpu' : titleIdx === 1 ? 'versus' : 'training';
        selectStep = 'p1';
        screen = 'select';
        audio.menuConfirm();
      }
      renderer.renderTitle(titleIdx, tick);
    } else if (screen === 'select') {
      if (back) {
        if (selectStep === 'arena') selectStep = 'p2';
        else if (selectStep === 'p2') selectStep = 'p1';
        else screen = 'title';
        audio.menuMove();
      } else if (selectStep === 'p1') {
        if (left) {
          p1Id = roster[(roster.indexOf(p1Id) + roster.length - 1) % roster.length];
          audio.menuMove();
        } else if (right) {
          p1Id = roster[(roster.indexOf(p1Id) + 1) % roster.length];
          audio.menuMove();
        } else if (confirm) {
          selectStep = 'p2';
          audio.menuConfirm();
        }
      } else if (selectStep === 'p2') {
        if (left) {
          p2Id = roster[(roster.indexOf(p2Id) + roster.length - 1) % roster.length];
          audio.menuMove();
        } else if (right) {
          p2Id = roster[(roster.indexOf(p2Id) + 1) % roster.length];
          audio.menuMove();
        } else if (confirm) {
          selectStep = 'arena';
          audio.menuConfirm();
        }
      } else if (selectStep === 'arena') {
        if (up || down || left || right) {
          arenaId = arenaIds[(arenaIds.indexOf(arenaId) + 1) % arenaIds.length];
          audio.menuMove();
        } else if (confirm) {
          audio.menuConfirm();
          vsTimer = 95;
          screen = 'vs';
        }
      }
      renderer.renderSelect(mode, p1Id, p2Id, arenaId, selectStep, tick);
    } else if (screen === 'vs') {
      vsTimer--;
      renderer.renderVsSplash(p1Id, p2Id, arenaId);
      if (vsTimer <= 0 || confirm) {
        startMatch();
      }
    } else if (screen === 'fight' && sim) {
      if (input.isCodePressed('Escape') || t.menuPressed) {
        audio.stopBgm();
        screen = 'title';
        audio.menuMove();
      } else {
        if (mode === 'training' && input.isCodePressed('KeyH')) {
          sim.showHitboxes = !sim.showHitboxes;
          audio.menuMove();
        }

        sim.update(input);
        renderer.renderFight(sim, arenaId, input.history[0], audio.muted, tick);

        if (sim.phase === 'match_over') {
          resultIdx = 0;
          screen = 'result';
          audio.stopBgm();
        }
      }
    } else if (screen === 'result' && sim) {
      sim.update(input);
      renderer.renderFight(sim, arenaId, input.history[0], audio.muted, tick);
      renderer.renderResultOverlay(sim, resultIdx);

      if (up) {
        resultIdx = (resultIdx + 2) % 3;
        audio.menuMove();
      } else if (down) {
        resultIdx = (resultIdx + 1) % 3;
        audio.menuMove();
      } else if (confirm) {
        audio.menuConfirm();
        if (resultIdx === 0) {
          startMatch();
        } else if (resultIdx === 1) {
          selectStep = 'p1';
          screen = 'select';
        } else {
          screen = 'title';
        }
      }
    }

    input.endFrame();
  }

  // Fixed 60fps loop
  const STEP = 1000 / 60;
  let lastTime = performance.now();
  let acc = 0;

  function loop(now: number) {
    const dt = Math.min(50, now - lastTime);
    lastTime = now;
    acc += dt;
    while (acc >= STEP) {
      update();
      acc -= STEP;
    }
    requestAnimationFrame(loop);
  }

  requestAnimationFrame(loop);
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function setupPwa() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  const installBtn = document.getElementById('btn-install-pwa');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    installBtn?.classList.add('visible');
  });

  installBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBtn.classList.remove('visible');
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installBtn?.classList.remove('visible');
  });
}

setupPwa();

bootstrap().catch((err) => {
  console.error(err);
});
