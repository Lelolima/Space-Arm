// Testes em Chrome headless (puppeteer-core): carregam as páginas, exercitam as
// interações principais e falham com qualquer erro de JavaScript ou de console.
// Rodar com `npm run test:browser`. Usa o Chrome instalado (CHROME_PATH sobrescreve).
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error('Chrome não encontrado; defina CHROME_PATH');
  return found;
}

let browser;
before(async () => {
  browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: ['--no-sandbox'] });
});
after(async () => {
  if (browser) await browser.close();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openPage(file, { seed = null } = {}) {
  const page = await browser.newPage();
  if (seed !== null) {
    await page.evaluateOnNewDocument((initial) => {
      let state = initial;
      Math.random = () => {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        return state / 4294967296;
      };
    }, seed);
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.split('\n')[0]}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.setViewport({ width: 1200, height: 800 });
  await page.goto(pathToFileURL(path.join(root, file)).href, { waitUntil: 'load' });
  return { page, errors };
}

const key = (page, type, k) => page.evaluate((t, kk) => window.dispatchEvent(new KeyboardEvent(t, { key: kk })), type, k);

// Todas as páginas devem carregar sem erros
const allPages = fs.readdirSync(root).filter((f) => f.endsWith('.html'));
for (const file of allPages) {
  test(`carrega sem erros: ${file}`, async () => {
    const { page, errors } = await openPage(file);
    await sleep(1500);
    await page.close();
    assert.deepStrictEqual(errors, []);
  });
}

test('space_arm.html: abre offline, inicia pela interface e limpa o teclado ao perder foco', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setRequestInterception(true);
  const remote = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) {
      remote.push(request.url());
      return request.abort();
    }
    return request.continue();
  });
  try {
    await page.goto(pathToFileURL(path.join(root, 'space_arm.html')).href, { waitUntil: 'load' });
    assert.equal(await page.$eval('#continue-game-btn', (element) => element.disabled), true);
    await page.click('#new-game-btn');
    assert.equal(await page.$eval('#main-menu', (element) => element.style.display), 'none');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'game-container');
    const initial = await page.$eval('#arm', (element) => parseFloat(element.style.left));
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction((x) => parseFloat(document.querySelector('#arm').style.left) > x + 10, {}, initial);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    const stopped = await page.$eval('#arm', (element) => element.style.left);
    await sleep(90);
    assert.equal(await page.$eval('#arm', (element) => element.style.left), stopped);
    await page.keyboard.up('ArrowRight');
    await page.focus('#save-progress-btn');
    await page.keyboard.press('Space');
    assert.match(await page.$eval('#message-box', (element) => element.textContent), /Progresso salvo/);
    assert.equal(await page.$('.projectile'), null);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'game-container');
    await page.keyboard.down('Space');
    await page.waitForSelector('.projectile');
    await page.keyboard.up('Space');
    await page.reload({ waitUntil: 'load' });
    assert.equal(await page.$eval('#continue-game-btn', (element) => element.disabled), false);
    await page.click('#continue-game-btn');
    assert.equal(await page.$eval('#main-menu', (element) => element.style.display), 'none');
    assert.deepStrictEqual(remote, []);
    assert.deepStrictEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('optimized_game.html: inicia, move, atira, troca opções e mostra FPS', async () => {
  const { page, errors } = await openPage('optimized_game.html');
  await page.waitForSelector('#start-button', { visible: true, timeout: 5000 });
  await page.click('#start-button');
  await sleep(300);
  await key(page, 'keydown', 'w');
  await key(page, 'keydown', ' ');
  await sleep(1000);
  const state = await page.evaluate(() => {
    const canvas = document.getElementById('game-canvas');
    return {
      fps: document.querySelector('div#fps-counter')?.textContent || '',
      canvasW: canvas.width,
      score: document.getElementById('score').textContent,
      weapon: document.getElementById('weapon').textContent,
    };
  });
  await page.click('#occlusion');
  await page.click('#fps-counter');
  const fpsHidden = await page.evaluate(() => document.querySelector('div#fps-counter').style.display);
  await key(page, 'keyup', ' ');
  await page.close();
  assert.deepStrictEqual(errors, []);
  assert.match(state.fps, /^FPS: \d+/);
  assert.ok(state.canvasW > 0);
  assert.match(state.score, /^Score: \d+/);
  assert.match(state.weapon, /^Weapon: /);
  assert.strictEqual(fpsHidden, 'none');
});

test('space_arm_3d.html: menu, configurações, novo jogo, tiro, troca de arma e save', async () => {
  const { page, errors } = await openPage('space_arm_3d.html');
  await page.evaluate(() => localStorage.clear());
  await page.waitForSelector('#new-game-btn', { visible: true, timeout: 5000 });
  // Configurações: desativa auto-aim e volta
  await page.click('#settings-btn');
  await page.select('#aim-assist-level', '0');
  await page.click('#settings-back-btn');
  const aim = await page.$eval('#aim-assist-indicator', (e) => e.textContent);
  await page.click('#settings-btn');
  await page.select('#aim-assist-level', '2');
  await page.click('#settings-back-btn');
  await page.click('#new-game-btn');
  await sleep(300);
  const armBefore = await page.$eval('#arm', (e) => e.style.left);
  await key(page, 'keydown', 'd');
  await key(page, 'keydown', ' ');
  await sleep(1200);
  await key(page, 'keydown', 'Tab');
  await key(page, 'keyup', 'Tab');
  await sleep(300);
  const state = await page.evaluate(() => ({
    armLeft: document.getElementById('arm').style.left,
    fps: document.getElementById('fps').textContent,
    projectiles: document.querySelectorAll('#ui-overlay .projectile').length,
    message: document.getElementById('message-box').textContent,
    menuHidden: document.getElementById('main-menu').style.display,
  }));
  await key(page, 'keyup', ' ');
  await key(page, 'keyup', 'd');
  await page.close();
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(aim, 'Auto-Aim: Inativo');
  assert.notStrictEqual(state.armLeft, armBefore, 'o braço se moveu');
  assert.match(state.fps, /^FPS: \d+/);
  assert.ok(state.projectiles > 0, 'houve disparos');
  assert.strictEqual(state.message, 'Arma: Míssil');
  assert.strictEqual(state.menuHidden, 'none');
});

test('space_combat_enhanced.html: dificuldade, instruções, início, tiro, troca de arma, mira e pausa', async () => {
  // Com a seed 42, a geometria antiga iniciava em gameOver no modo difícil.
  const { page, errors } = await openPage('space_combat_enhanced.html', { seed: 42 });
  try {
    await page.waitForSelector('#loading-screen', { hidden: true, timeout: 10000 });
    await page.waitForSelector('#start-game-btn', { visible: true, timeout: 10000 });
    await page.click('#instructions-btn');
    const instr = await page.$eval('#instructions-screen', (e) => e.style.display);
    await page.click('#back-to-menu-btn');
    await page.click('[data-difficulty="hard"]');
    await page.click('#start-game-btn');

    const initial = await page.evaluate(() => {
      const game = window.gameController;
      if (!game) return null;
      const { spaceship: ship, gameCanvas: canvas, worldSize } = game;
      return {
        state: game.gameState,
        shield: ship.shield,
        maxShield: ship.maxShield,
        worldSize,
        canvasSize: { width: canvas.width, height: canvas.height },
        overlaps: game.celestialBodies.some((b) =>
          Math.hypot(ship.x - b.x, ship.y - b.y) <= ship.width / 2 + b.radius * 0.8
        ),
        gameOver: Boolean(document.getElementById('game-over-screen')),
      };
    });
    assert.ok(initial, 'o controlador da variante foi criado');
    assert.strictEqual(initial.state, 'playing');
    assert.strictEqual(initial.shield, initial.maxShield);
    assert.strictEqual(initial.overlaps, false);
    assert.strictEqual(initial.gameOver, false);
    assert.deepStrictEqual(initial.worldSize, {
      width: initial.canvasSize.width * 3,
      height: initial.canvasSize.height * 3,
    });

    await key(page, 'keydown', 'Escape');
    await page.waitForSelector('#resume-btn', { visible: true, timeout: 5000 });
    const paused = await page.evaluate(() => window.gameController.gameState);
    await page.click('#resume-btn');
    const resumed = await page.evaluate(() => window.gameController.gameState);
    assert.strictEqual(paused, 'paused');
    assert.strictEqual(resumed, 'playing');

    await key(page, 'keydown', 'w');
    await key(page, 'keydown', ' ');
    await page.waitForFunction(() => window.gameController.projectiles.length > 0, { timeout: 5000 });
    await key(page, 'keyup', ' ');
    await key(page, 'keyup', 'w');
    await key(page, 'keydown', 'q');
    await key(page, 'keydown', 'e');
    await page.waitForFunction(() =>
      document.getElementById('weapon-display').textContent === 'ARMA: Homing Missile'
      && document.getElementById('targeting-indicator').textContent === 'MIRA AUTOMÁTICA: OFF',
    { timeout: 5000 });
    const state = await page.evaluate(() => ({
      difficulty: window.gameController.settings.difficulty,
      integration: Boolean(window.gameController.targetingIntegration),
    }));
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(instr, 'flex');
    assert.strictEqual(state.difficulty, 'hard');
    assert.ok(state.integration, 'TargetingSystemIntegration inicializado');
  } finally {
    await page.close();
  }
});
