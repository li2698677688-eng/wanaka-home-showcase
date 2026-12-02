const media = document.querySelector('video');
const pauseButton = document.querySelector('.video-control');
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const clips = [
  '08-platformer', '09-candy-dessert', '01-construction', '02-felt', '03-winter',
  '04-dark-adventure', '05-stone-temple', '06-sci-fi', '07-lowpoly-rocks',
];
const clipKey = 'wanaka.homepage.demo.video';
let nextClip = 0;

function play() {
  void media.play().catch(() => {
    pauseButton.textContent = 'Play animation';
  });
}

function showNextClip(autoplay = !motion.matches) {
  const current = nextClip;
  nextClip = (current + 1) % clips.length;
  const clip = './assets/video/' + clips[current];
  media.poster = new URL(clip + '.webp', import.meta.url);
  media.src = new URL(clip + '.mp4?v=2', import.meta.url);
  try {
    sessionStorage.setItem(clipKey, String(nextClip));
  } catch {
    // Playback works without storage.
  }
  if (autoplay) play();
}

if (document.body.dataset.variant === 'videos') {
  try {
    const stored = Number(sessionStorage.getItem(clipKey));
    if (Number.isInteger(stored) && stored >= 0 && stored < clips.length) nextClip = stored;
  } catch {
    // Start with the castle clip when storage is unavailable.
  }
  document.querySelector('.next-video').addEventListener('click', () => {
    showNextClip(!media.paused && !motion.matches);
  });
  showNextClip();
} else if (!motion.matches) {
  play();
}

pauseButton.textContent = motion.matches ? 'Play animation' : 'Pause animation';
media.addEventListener('playing', () => { pauseButton.textContent = 'Pause animation'; });
media.addEventListener('pause', () => { pauseButton.textContent = 'Play animation'; });
pauseButton.addEventListener('click', () => {
  if (media.paused) play();
  else media.pause();
});
motion.addEventListener('change', () => { if (motion.matches) media.pause(); });

const prompt = document.querySelector('#prompt');
const send = document.querySelector('.send');
const status = document.querySelector('#preview-status');
const chips = [...document.querySelectorAll('[data-prompt]')];

function fillPrompt(text) {
  prompt.value = text;
  prompt.dispatchEvent(new Event('input'));
  prompt.focus();
}
for (const chip of chips) chip.addEventListener('click', () => fillPrompt(chip.dataset.prompt));
document.querySelector('.shuffle').addEventListener('click', () => {
  const candidates = chips.filter((chip) => chip.dataset.prompt !== prompt.value);
  fillPrompt(candidates[Math.floor(Math.random() * candidates.length)].dataset.prompt);
});
document.querySelector('.new-project').addEventListener('click', () => fillPrompt(''));
prompt.addEventListener('input', () => {
  send.disabled = !prompt.value.trim();
  status.hidden = true;
});
document.querySelector('.composer').addEventListener('submit', (event) => {
  event.preventDefault();
  status.textContent = 'This is a homepage demo.';
  status.hidden = false;
});

const games = [
  ['Bread Blaster', 'Shooter', 'Bread_blaster'],
  ['Planet Loot', 'Adventure', 'Planet_loot'],
  ['Paw Dash', 'Platformer', 'Paw_dash'],
  ['Clash Arena', 'Action', 'Clash_arena'],
  ['Road Panic', 'Racing', 'Road_panic'],
  ['Float Catch', 'Casual', 'Float_catch'],
  ['Dark Room', 'Horror', 'Dark_room'],
  ['Deep Feast', 'Adventure', 'Deep_feast'],
  ['Escape Work', 'Puzzle', 'Fecape_work'],
  ['Cash Run', 'Simulation', 'Cash rayment'],
].map(([name, genre, cover], index) => ({
  name, genre, cover, featured: index < 6, multiplayer: index % 2 === 0,
  likes: 640 + index * 103, plays: 12500 + index * 1790,
}));

const filters = [...document.querySelectorAll('[data-filter]')];
const search = document.querySelector('#game-search');
const sections = document.querySelector('#game-sections');
const number = new Intl.NumberFormat('en', { notation: 'compact' });
let selected = 'all';

function gameCard(game) {
  const url = new URL('./assets/covers/' + game.cover + '.webp', import.meta.url);
  return `<article class="game-card">
    <div class="cover">
      <img src="${url}" loading="lazy" decoding="async" alt="">
      <span class="genre">${game.genre}${game.multiplayer ? ' · 2–4 players' : ''}</span>
      ${game.featured ? '<span class="featured">Featured</span>' : ''}
    </div>
    <div class="game-meta">
      <h3>${game.name}</h3>
      <div class="game-details"><span>Demo Studio</span><span aria-label="${game.likes} likes, ${game.plays} plays">♡ ${number.format(game.likes)} · ${number.format(game.plays)}</span></div>
    </div>
  </article>`;
}

function gameSection(title, items) {
  return `<section class="game-section" aria-label="${title}">
    <h2>${title}</h2>
    ${items.length ? `<div class="game-grid">${items.map(gameCard).join('')}</div>` : '<p class="empty">No games found.</p>'}
  </section>`;
}

function renderGames() {
  const query = search.value.trim().toLowerCase();
  const matches = games.filter((game) =>
    (game.name + ' ' + game.genre + ' demo studio').toLowerCase().includes(query));
  if (selected === 'all') {
    sections.innerHTML = gameSection('Weekly Hot', matches)
      + gameSection('Classic', [...matches].reverse().slice(0, 5));
  } else if (selected === 'featured') {
    sections.innerHTML = gameSection('Featured', matches.filter((game) => game.featured));
  } else if (selected === 'multiplayer') {
    sections.innerHTML = gameSection('Multiplayer Games', matches.filter((game) => game.multiplayer));
  } else {
    sections.innerHTML = gameSection('Weekly Hot', matches);
  }
}

for (const button of filters) button.addEventListener('click', () => {
  selected = button.dataset.filter;
  for (const filter of filters) filter.setAttribute('aria-pressed', String(filter === button));
  renderGames();
});
search.addEventListener('input', renderGames);
renderGames();

const canvas = document.querySelector('.ripple');
const ctx = canvas.getContext('2d');
const hero = document.querySelector('.hero');
const cell = 13;
const glyphs = '·.:+-=ox0#';
const stops = [...getComputedStyle(canvas).getPropertyValue('--new-project')
  .matchAll(/(#[\da-f]{6})\s+([\d.]+)%/gi)];
let width = 0;
let height = 0;
let frame = 0;
let ripples = [];

function clearWaves() {
  cancelAnimationFrame(frame);
  frame = 0;
  ripples = [];
  ctx?.clearRect(0, 0, width, height);
}

function draw(now) {
  frame = 0;
  ctx.clearRect(0, 0, width, height);
  const duration = motion.matches ? 400 : 2000;
  ripples = ripples.filter((ripple) => now - ripple.start < duration);
  if (!ripples.length) return;

  const waves = ripples.map(({ x, y, start }) => {
    const elapsed = Math.max(0, now - start);
    const radius = motion.matches ? 0 : elapsed * .46;
    const extent = Math.max(radius, cell * 2);
    const color = ctx.createLinearGradient(x - extent, 0, x + extent, 0);
    for (const [, hex, percent] of stops) color.addColorStop(Number(percent) / 100, hex);
    return { x, y, radius, color, fade: 1 - (elapsed / duration) ** 2 };
  });

  for (let y = cell / 2; y < height; y += cell) {
    for (let x = cell / 2; x < width; x += cell) {
      let strength = 0;
      let strongest = 0;
      let color;
      for (const wave of waves) {
        const distance = Math.hypot(x - wave.x, y - wave.y) - wave.radius;
        if (distance < -95 || distance > 44) continue;
        const offset = distance + (motion.matches ? 0 : 8 * Math.sin(x * .053 + y * .027));
        const crest = Math.exp(-.5 * (offset / 13) ** 2) * (.74 + .26 * Math.cos(x * .08 - y * .06));
        const wake = motion.matches ? 0 : .46 * Math.exp(-.5 * ((offset + 32) / 23) ** 2);
        const light = (crest + wake) * wave.fade;
        strength += light;
        if (light > strongest) {
          strongest = light;
          color = wave.color;
        }
      }
      if (strength < .08 || !color) continue;
      const energy = Math.min(strength, 1);
      ctx.fillStyle = color;
      ctx.globalAlpha = energy * .65;
      ctx.fillText(glyphs.charAt(Math.floor(energy * (glyphs.length - 1))), x, y);
    }
  }
  frame = requestAnimationFrame(draw);
}

hero.addEventListener('click', (event) => {
  if (!ctx || !(event.target instanceof Element) || event.target.closest('a,button,input,label,select,textarea,form')) return;
  if (!event.detail) return;
  const bounds = canvas.getBoundingClientRect();
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(bounds.width * scale);
  const pixelHeight = Math.round(bounds.height * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight || width !== bounds.width || height !== bounds.height) {
    clearWaves();
    width = bounds.width;
    height = bounds.height;
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.font = '400 12px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }
  if (ripples.length >= 6) ripples.shift();
  ripples.push({ x: event.clientX - bounds.left, y: event.clientY - bounds.top, start: performance.now() });
  if (!frame) frame = requestAnimationFrame(draw);
});
document.addEventListener('visibilitychange', clearWaves);
