(() => {
  'use strict';

  // ===== Utilities =====
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const rand = (min, max) => Math.random() * (max - min) + min;

  // ===== DOM =====
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });

  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const overlay = document.getElementById('overlay');
  const toast = document.getElementById('toast');

  const btnStart = document.getElementById('btnStart');
  const btnPause = document.getElementById('btnPause');
  const btnRestart = document.getElementById('btnRestart');
// ===== Persistent best score =====
  const BEST_KEY = 'neon_dodge_best_v1';
  const getBest = () => Number(localStorage.getItem(BEST_KEY) || 0);
  const setBest = (v) => localStorage.setItem(BEST_KEY, String(v));
  let best = getBest();
  bestEl.textContent = best;

  // ===== Game State =====
  const state = {
    running: false,
    paused: false,
    gameOver: false,
    t: 0,
    score: 0,
    level: 1,
    nextLevelAt: 10, // seconds
    lastTs: 0,
    pointer: { active: false, x: 0, y: 0 },
  };

  const player = {
    w: 54,
    h: 18,
    x: canvas.width / 2,
    y: canvas.height - 40,
    vx: 0,
    speed: 980,     // px/s acceleration
    maxSpeed: 540,  // px/s
    friction: 0.88
  };

  const hazards = [];
  const particles = [];

  // Difficulty knobs
  const diff = {
    spawnEvery: 0.55,     // seconds
    fallSpeed: 260,       // px/s base
    hazardSizeMin: 26,
    hazardSizeMax: 66,
    speedPerLevel: 36,
    spawnTightenPerLevel: 0.035,
    maxHazards: 18
  };

  let spawnTimer = 0;

  // ===== Input =====
  const keys = new Set();

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['arrowleft','arrowright','a','d','p',' '].includes(k)) e.preventDefault();

    keys.add(k);

    if (k === 'p') togglePause();
    if (k === ' ') {
      if (!state.running) startGame();
      else if (state.gameOver) restartGame();
    }
  }, { passive: false });

  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

  // Touch: swipe / drag horizontally
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    state.pointer.active = true;
    state.pointer.x = e.clientX;
    state.pointer.y = e.clientY;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.pointer.active) return;
    const dx = e.clientX - state.pointer.x;
    state.pointer.x = e.clientX;
    // convert drag to velocity influence
    player.vx += dx * 18;
  });
  canvas.addEventListener('pointerup', () => state.pointer.active = false);
  canvas.addEventListener('pointercancel', () => state.pointer.active = false);
// Buttons
  btnStart.addEventListener('click', startGame);
  btnRestart.addEventListener('click', restartGame);
  btnPause.addEventListener('click', togglePause);

  // ===== UX helpers =====
  let toastTimer = 0;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1200);
  }

  function setOverlayVisible(visible) {
    overlay.style.display = visible ? 'flex' : 'none';
    overlay.setAttribute('aria-hidden', String(!visible));
  }

  function setPauseUI() {
    btnPause.textContent = state.paused ? 'Resume' : 'Pause';
    btnPause.setAttribute('aria-pressed', String(state.paused));
  }

  // ===== Game logic =====
  function reset() {
    state.running = false;
    state.paused = false;
    state.gameOver = false;
    state.t = 0;
    state.score = 0;
    state.level = 1;
    state.nextLevelAt = 10;
    state.lastTs = 0;

    player.x = canvas.width / 2;
    player.y = canvas.height - 40;
    player.vx = 0;

    hazards.length = 0;
    particles.length = 0;
    spawnTimer = 0;

    scoreEl.textContent = '0';
    setPauseUI();
  }

  function startGame() {
    if (state.running) return;
    reset();
    state.running = true;
    setOverlayVisible(false);
    showToast('Mulai!');
requestAnimationFrame(loop);
  }

  function restartGame() {
    reset();
    state.running = true;
    setOverlayVisible(false);
    showToast('Restart');
requestAnimationFrame(loop);
  }

  function togglePause() {
    if (!state.running || state.gameOver) return;
    state.paused = !state.paused;
    setPauseUI();
    showToast(state.paused ? 'Paused' : 'Resume');
if (!state.paused) {
      state.lastTs = 0;
      requestAnimationFrame(loop);
    }
  }

  function endGame() {
    state.gameOver = true;
    state.running = false;
    setOverlayVisible(true);
    overlay.querySelector('h1').textContent = 'Game Over';
    overlay.querySelector('.muted').textContent = `Skor kamu: ${Math.floor(state.score)} • Tekan Space atau klik Restart`;

    best = Math.max(best, Math.floor(state.score));
    setBest(best);
    bestEl.textContent = best;

    // save to local leaderboard
    try{
      const rows = loadLB();
      rows.push({ name: (playerNameInput && playerNameInput.value ? playerNameInput.value : 'Player').slice(0,14) || 'Player', score: best, ts: Date.now() });
      saveLB(rows);
    }catch{}

}

  function spawnHazard() {
    if (hazards.length >= diff.maxHazards) return;

    const size = rand(diff.hazardSizeMin, diff.hazardSizeMax);
    const x = rand(size/2 + 10, canvas.width - size/2 - 10);
    const y = -size - 10;

    // Some hazards are "fast"
    const fastChance = clamp(0.08 + state.level * 0.02, 0.08, 0.28);
    const isFast = Math.random() < fastChance;

    hazards.push({
      x, y, size,
      vy: diff.fallSpeed + state.level * diff.speedPerLevel + (isFast ? 220 : 0),
      spin: rand(-2.2, 2.2),
      rot: rand(0, Math.PI * 2),
      fast: isFast
    });
  }

  function addParticles(x, y, n=18) {
    for (let i=0;i<n;i++){
      particles.push({
        x, y,
        vx: rand(-220, 220),
        vy: rand(-240, 40),
        life: rand(0.35, 0.75)
      });
    }
  }

  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh){
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function update(dt) {
    // level progression
    state.t += dt;
    state.score += dt * (10 + state.level * 1.4);
    scoreEl.textContent = String(Math.floor(state.score));

    if (state.t >= state.nextLevelAt) {
      state.level++;
      state.nextLevelAt += 10 + Math.min(state.level * 1.5, 18);
      showToast(`Level ${state.level}`);
}

    // spawn hazards
    const spawnEvery = clamp(diff.spawnEvery - state.level * diff.spawnTightenPerLevel, 0.22, 0.55);
    spawnTimer += dt;
    while (spawnTimer >= spawnEvery) {
      spawnTimer -= spawnEvery;
      spawnHazard();
    }

    // input -> acceleration
    const left = keys.has('arrowleft') || keys.has('a') ;
    const right = keys.has('arrowright') || keys.has('d') ;

    if (left) player.vx -= player.speed * dt;
    if (right) player.vx += player.speed * dt;

    // clamp speed, apply friction
    player.vx = clamp(player.vx, -player.maxSpeed, player.maxSpeed);
    player.vx *= Math.pow(player.friction, dt * 60);

    player.x += player.vx * dt;
    player.x = clamp(player.x, player.w/2 + 10, canvas.width - player.w/2 - 10);

    // hazards fall
    for (const h of hazards) {
      h.y += h.vy * dt;
      h.rot += h.spin * dt;
    }

    // remove offscreen
    for (let i = hazards.length - 1; i >= 0; i--) {
      if (hazards[i].y - hazards[i].size > canvas.height + 40) hazards.splice(i, 1);
    }

    // particles
    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 520 * dt; // gravity
      p.vx *= Math.pow(0.92, dt * 60);
    }
    for (let i=particles.length-1;i>=0;i--) if (particles[i].life <= 0) particles.splice(i,1);

    // collision
    const px = player.x - player.w/2;
    const py = player.y - player.h/2;
    for (const h of hazards) {
      const hx = h.x - h.size/2;
      const hy = h.y - h.size/2;
      if (rectsOverlap(px, py, player.w, player.h, hx, hy, h.size, h.size)) {
        addParticles(player.x, player.y, 22);
        endGame();
        return;
      }
    }
  }

  // ===== Render =====
  function drawBackground() {
    // Solid dark base
    ctx.fillStyle = '#060812';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle grid
    ctx.globalAlpha = 0.25;
    ctx.strokeStyle = '#142042';
    ctx.lineWidth = 1;

    const step = 36;
    for (let x = 0; x <= canvas.width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(canvas.width, y + 0.5);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Vignette
    const g = ctx.createRadialGradient(
      canvas.width/2, canvas.height/2, canvas.height*0.15,
      canvas.width/2, canvas.height/2, canvas.height*0.75
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = g;
    ctx.fillRect(0,0,canvas.width,canvas.height);
  }

  function drawPlayer() {
    // glow
    ctx.save();
    ctx.translate(player.x, player.y);

    ctx.shadowBlur = 24;
    ctx.shadowColor = 'rgba(0,229,255,0.35)';
    ctx.fillStyle = 'rgba(0,229,255,0.18)';
    roundRect(ctx, -player.w/2 - 6, -player.h/2 - 6, player.w + 12, player.h + 12, 14);
    ctx.fill();

    // body
    ctx.shadowBlur = 18;
    ctx.shadowColor = 'rgba(108,92,231,0.35)';
    ctx.fillStyle = 'rgba(108,92,231,0.72)';
    roundRect(ctx, -player.w/2, -player.h/2, player.w, player.h, 12);
    ctx.fill();

    // highlight line
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRect(ctx, -player.w/2 + 8, -player.h/2 + 3, player.w - 16, 4, 6);
    ctx.fill();

    ctx.restore();
  }

  function drawHazards() {
    for (const h of hazards) {
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.rotate(h.rot);

      // glow
      ctx.shadowBlur = h.fast ? 28 : 20;
      ctx.shadowColor = h.fast ? 'rgba(255,77,109,0.40)' : 'rgba(0,229,255,0.30)';
      ctx.fillStyle = h.fast ? 'rgba(255,77,109,0.70)' : 'rgba(0,229,255,0.70)';
      roundRect(ctx, -h.size/2, -h.size/2, h.size, h.size, 10);
      ctx.fill();

      // inner detail
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      roundRect(ctx, -h.size/2 + 6, -h.size/2 + 6, h.size - 12, h.size - 12, 8);
      ctx.stroke();

      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }

  function drawParticles() {
    ctx.save();
    for (const p of particles) {
      const a = clamp(p.life, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(p.x, p.y, 2, 2);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawHUD() {
    // bottom hint
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.font = '700 14px ui-sans-serif, system-ui';
    ctx.fillStyle = 'rgba(233,240,255,0.8)';
    ctx.fillText(`Level ${state.level}`, 16, 28);

    ctx.globalAlpha = 0.75;
    ctx.font = '600 12px ui-sans-serif, system-ui';
    ctx.fillStyle = 'rgba(0,229,255,0.75)';
    ctx.fillText('Fast blocks are red', 16, 48);
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w/2, h/2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function render() {
    drawBackground();
    drawHazards();
    drawPlayer();
    drawParticles();
    drawHUD();
  }

  // ===== Main Loop =====
  function loop(ts) {
    if (!state.running || state.paused) {
      render();
      return;
    }

    if (!state.lastTs) state.lastTs = ts;
    const dt = clamp((ts - state.lastTs) / 1000, 0, 0.033); // cap for stability
    state.lastTs = ts;

    update(dt);
    render();

    if (state.running && !state.paused) requestAnimationFrame(loop);
  }

    // footer year
  const y = document.getElementById('year');
  if (y) y.textContent = String(new Date().getFullYear());


  // ===== Leaderboard (Browser / LocalStorage) =====
  const btnLeaderboard = document.getElementById('btnLeaderboard');
  const lbModal = document.getElementById('leaderboardModal');
  const btnCloseLB = document.getElementById('btnCloseLB');
  const btnSubmitScore = document.getElementById('btnSubmitScore');
  const playerNameInput = document.getElementById('playerName');
  const lbRows = document.getElementById('lbRows');

  const LB_KEY = 'neon_dodge_lb_local_v1';

  function loadLB(){
    try { return JSON.parse(localStorage.getItem(LB_KEY) || '[]'); }
    catch { return []; }
  }
  function saveLB(rows){
    localStorage.setItem(LB_KEY, JSON.stringify(rows));
  }
  function formatTime(ts){
    const d = new Date(ts);
    return d.toLocaleString();
  }
  function escapeHtml(s){
    return String(s)
      .replaceAll('&','&amp;')
      .replaceAll('<','&lt;')
      .replaceAll('>','&gt;')
      .replaceAll('"','&quot;')
      .replaceAll("'","&#039;");
  }
  function renderLB(){
    const rows = loadLB()
      .sort((a,b) => b.score - a.score)
      .slice(0, 10);

    lbRows.innerHTML = rows.map((r, i) => `
      <div class="trow">
        <div>${i+1}</div>
        <div>${escapeHtml(r.name)}</div>
        <div class="score">${r.score}</div>
        <div>${formatTime(r.ts)}</div>
      </div>
    `).join('') || '<div class="trow"><div>—</div><div>Belum ada skor</div><div class="score">0</div><div>—</div></div>';
  }
  function openLB(){
    lbModal.classList.add('show');
    lbModal.setAttribute('aria-hidden','false');
    renderLB();
    playerNameInput.focus();
  }
  function closeLB(){
    lbModal.classList.remove('show');
    lbModal.setAttribute('aria-hidden','true');
  }

  if (btnLeaderboard){
    btnLeaderboard.addEventListener('click', openLB);
  }
  if (btnCloseLB){
    btnCloseLB.addEventListener('click', closeLB);
  }
  if (lbModal){
    lbModal.addEventListener('click', (e) => { if (e.target === lbModal) closeLB(); });
  }
  if (btnSubmitScore){
    btnSubmitScore.addEventListener('click', () => {
      const name = (playerNameInput.value || '').trim() || 'Player';
      const score = Math.floor(state.score);
      const rows = loadLB();
      rows.push({ name: name.slice(0,14), score, ts: Date.now() });
      saveLB(rows);
      renderLB();
      showToast('Skor tersimpan!');
    });
  }


    resizeCanvasToDisplaySize();

  // ===== Boot =====
  reset();
  setOverlayVisible(true);
  showToast('Siap');

  // keep canvas crisp on resize (CSS scales, internal fixed)
  window.addEventListener('resize', () => {
    // no internal resize needed; canvas uses fixed logical size for consistent physics
  });
})();
