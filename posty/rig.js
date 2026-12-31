/* Posty, moving. A small puppet: the still pictures in this folder are bent, blinked and
   waved in WebGL, so there is no video to download. See README.md.
     PostyRig.attach(el)                 el is a .posty element with data-pose; it takes over its <img>
     PostyRig.load(pose)                 resolves when that pose can be drawn
     PostyRig.draw(ctx, pose, t, opts)   one frame at t seconds, always the same for the same t (used for films)
   No WebGL 2, or "reduce motion" on: nothing happens and the still picture stays. */
(function () {
  'use strict';
  const BASE = document.currentScript ? new URL('.', document.currentScript.src).href : './posty/';

  // Measured on the pictures at 768 px on the long side. Written by the script that cut the parts.
  const ART = {
    wave: {'w': 551, 'h': 768, 'eyes': [[264.5, 218.4, 34.1, 36.3, -15.0], [395.0, 183.8, 22.9, 32.5, -18.9]], 'parts': [['patch', 0, 64, 254, 194, 206], ['arm', 101, 64, 254, 194, 206], ['lid', 202, 212, 162, 106, 110], ['lid', 259, 352, 134, 88, 102]], 'arm': [208, 414]},
    peek: {'w': 768, 'h': 473, 'eyes': [[355.2, 324.9, 51.9, 51.7, -12.8], [531.3, 270.2, 37.0, 47.9, -8.9]], 'parts': [['lid', 0, 284, 254, 140, 142], ['lid', 74, 478, 204, 112, 134]]},
    thinking: {'w': 637, 'h': 768, 'eyes': [[306.9, 261.1, 40.4, 43.4, -22.3], [444.8, 205.8, 30.0, 40.7, -31.2]], 'parts': [['patch', 0, 374, 356, 172, 202], ['arm', 90, 374, 356, 172, 202], ['lid', 180, 248, 198, 120, 124], ['lid', 244, 394, 148, 106, 116]], 'arm': [490, 500]},
    cheer: {'w': 583, 'h': 768, 'eyes': [], 'parts': [['patch', 0, 56, 264, 218, 212], ['arm', 113, 56, 264, 218, 212]], 'arm': [236, 420]},
    sleeping: {'w': 768, 'h': 530, 'eyes': [], 'parts': []},
    phone: {'w': 585, 'h': 768, 'eyes': [[284.7, 225.0, 38.0, 39.8, -11.1], [417.3, 193.7, 24.8, 35.9, -9.1]], 'parts': [['lid', 0, 228, 166, 114, 118], ['lid', 61, 374, 140, 90, 110]]},
    thumbs: {'w': 588, 'h': 768, 'eyes': [[291.3, 220.6, 40.2, 39.2, 41.4]], 'parts': [['patch', 0, 116, 274, 150, 208], ['arm', 79, 116, 274, 150, 208], ['lid', 158, 234, 162, 116, 116]], 'arm': [200, 440]},
    megaphone: {'w': 702, 'h': 768, 'eyes': [[305.7, 213.0, 39.7, 41.4, -28.9], [432.2, 167.7, 22.4, 31.0, -22.8]], 'parts': [['lid', 0, 246, 152, 118, 116], ['lid', 63, 390, 118, 86, 98]]}
  };

  // Where each pose bends. edge lists are [y, x] pairs.
  //   trunk: its left edge, where the bend starts and is complete, and the curl near the tip
  //   ear: the line it hangs from, how far it reaches, where it ends
  //   limbs: other parts that swing from a joint; blobs: soft spots (brows, mouth, belly, a tapping hand)
  const BEND = {
    wave: { neck: [290, 385], feet: [275, 760], trunk: { edge: [[60, 412], [120, 410], [180, 420], [240, 446]], from: 240, to: 90, at: [470, 215], tip: [470, 75] },
      ear: { edge: [[40, 250], [100, 195], [160, 160], [250, 148], [340, 170], [470, 165]], reach: 160, end: [475, 540] },
      limbs: [{ name: 'side', edge: [[370, 385], [420, 408], [480, 430], [570, 443]], side: 1, soft: 14, y: [360, 395], at: [398, 392] }],
      brows: [[236, 145, 46], [382, 105, 34]], mouth: [343, 305, 62], belly: [285, 560, 170] },
    thinking: { neck: [320, 435], feet: [310, 750], trunk: { edge: [[60, 476], [120, 474], [180, 484], [240, 506]], from: 250, to: 90, at: [545, 220], tip: [535, 75] },
      ear: { edge: [[60, 290], [120, 225], [200, 184], [270, 178], [360, 200], [450, 230], [540, 185]], reach: 180, end: [530, 580] },
      limbs: [], brows: [[260, 180, 46], [415, 112, 38]], mouth: [411, 338, 34], belly: [350, 580, 150] },
    cheer: { neck: [320, 392], feet: [300, 760], trunk: { edge: [[60, 428], [120, 424], [180, 436], [240, 462]], from: 240, to: 90, at: [485, 215], tip: [485, 75] },
      ear: { edge: [[60, 260], [120, 200], [200, 168], [270, 170], [360, 205], [490, 205]], reach: 170, end: [495, 560] },
      limbs: [{ name: 'side', edge: [[262, 512], [300, 494], [345, 470], [400, 438], [450, 462]], side: 1, soft: 16, y: [262, 272], y2: [440, 470], at: [462, 425] },
        { name: 'kick', edge: [[560, 200], [600, 250], [650, 285], [720, 290]], side: -1, soft: 60, y: [550, 620], at: [265, 610] }],
      brows: [[240, 160, 40], [382, 115, 34]], mouth: [352, 295, 66], belly: [345, 520, 150] },
    phone: { neck: [310, 388], feet: [310, 760], trunk: { edge: [[60, 440], [120, 438], [180, 446], [240, 472]], from: 240, to: 90, at: [500, 215], tip: [500, 75] },
      ear: { edge: [[40, 270], [100, 215], [180, 172], [260, 166], [350, 195], [460, 190]], reach: 165, end: [465, 530] },
      limbs: [], brows: [[246, 143, 46], [403, 110, 36]], mouth: [357, 312, 48], belly: [315, 590, 130], tap: [352, 392, 62] },
    thumbs: { neck: [310, 385], feet: [310, 760], trunk: { edge: [[60, 446], [120, 440], [180, 450], [240, 474]], from: 240, to: 90, at: [500, 215], tip: [500, 75] },
      ear: { edge: [[40, 270], [100, 215], [180, 172], [260, 170], [350, 200], [460, 190]], reach: 165, end: [470, 540] },
      limbs: [{ name: 'side', edge: [[360, 420], [420, 448], [500, 484], [560, 488]], side: 1, soft: 14, y: [355, 390], at: [430, 385] }],
      brows: [[258, 140, 46], [412, 118, 36]], mouth: [373, 308, 62], belly: [325, 570, 160] },
    megaphone: { neck: [300, 388], feet: [315, 760], trunk: { edge: [[60, 448], [120, 443], [160, 450], [215, 470]], from: 215, to: 85, at: [500, 200], tip: [500, 75] },
      ear: { edge: [[40, 290], [100, 225], [180, 182], [260, 174], [350, 205], [400, 215], [480, 160]], reach: 170, end: [485, 540] },
      limbs: [{ name: 'horn', edge: [[165, 590], [215, 548], [262, 478], [285, 424], [360, 424], [385, 466], [440, 474], [510, 486]], side: 1, soft: 8, y: [150, 175], y2: [505, 520], at: [470, 440] }],
      brows: [[268, 135, 46], [412, 95, 34]], mouth: [385, 302, 40], belly: [340, 580, 150] },
    sleeping: { neck: [430, 440], feet: [380, 525], trunk: { edge: [[205, 640], [250, 628], [300, 622], [350, 600], [420, 640]], from: 350, to: 250, at: [650, 335], tip: [660, 280] },
      ear: { edge: [[0, 520], [70, 480], [150, 390], [230, 330], [330, 285], [420, 220], [520, 120]], reach: 300, end: [330, 500] },
      limbs: [], brows: [[453, 180, 44], [613, 240, 28]], mouth: [440, 370, 34], belly: [300, 440, 120] },
    peek: { neck: [380, 431], feet: [380, 431], trunk: { edge: [[60, 572], [120, 566], [180, 572], [250, 582], [320, 610]], from: 330, to: 110, at: [640, 300], tip: [640, 100] },
      ear: { edge: [[60, 350], [120, 270], [200, 215], [300, 200], [431, 196]], reach: 190, end: [260, 425] },
      limbs: [], brows: [[300, 222, 50], [515, 155, 42]], mouth: [0, 0, 1], belly: [0, 0, 1] }
  };

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ease = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rand = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const drift = (t, seed) => (Math.sin(t * 0.83 + seed) + Math.sin(t * 1.37 + seed * 2.3) * 0.6 + Math.sin(t * 0.47 + seed * 1.7) * 0.8) / 2.4;
  // 0 to 1 to 0: up over `a` seconds, down over `d`
  const swell = (t, from, a, hold, d) => ease(from, from + a, t) * (1 - ease(from + a + hold, from + a + hold + d, t));
  // A spring settling after a push at `from`
  const ring = (t, from, hz, fade) => (t < from ? 0 : Math.sin((t - from) * TAU * hz) * Math.exp(-(t - from) * fade));
  function along(edge, y) {
    if (y <= edge[0][0]) return edge[0][1];
    for (let i = 1; i < edge.length; i += 1) {
      const [y1, x1] = edge[i];
      if (y <= y1) { const [y0, x0] = edge[i - 1]; return x0 + (x1 - x0) * (y - y0) / (y1 - y0); }
    }
    return edge[edge.length - 1][1];
  }

  // ---------- The acting: what every part does at t seconds into a pose ----------
  // Angles are in degrees, clockwise. Distances are in the 768 px picture.
  function blinkAt(t) {
    let shut = 0;
    const one = (at) => { const d = t - at; if (d > 0 && d < 0.24) shut = Math.max(shut, d < 0.08 ? ease(0, 0.08, d) : 1 - ease(0.11, 0.24, d)); };
    for (let k = Math.floor(t / 2.9) - 1; k <= Math.floor(t / 2.9); k += 1) {
      if (k < 0) continue;
      const at = k * 2.9 + 0.5 + rand(k) * 1.8;
      one(at);
      if (rand(k + 50) > 0.68) one(at + 0.3);
    }
    return shut;
  }
  // once: Posty waves on arrival and then only blinks and breathes
  function act(pose, t, once) {
    const breath = Math.sin(t * TAU / 3.4);
    // ear flicks, now and then
    const k = Math.floor(t / 4.3);
    const flick = ring(t, k * 4.3 + 1.6 + rand(k + 9) * 1.6, 2.6, 4.2);
    const p = {
      breath, lean: drift(t, 1) * 0.7, head: drift(t, 4) * 1.8, nod: breath * 1.5, trunk: drift(t * 1.5, 2) * 7, curl: drift(t * 1.7, 7) * 10,
      ear: (breath * 0.18 + drift(t, 3) * 0.3 + flick) * 13, arm: 0, armX: 0, armY: 0, side: drift(t, 6) * -1.6 - 1.4, kick: 0, horn: 0, tap: 0,
      up: 0, squash: 0, blink: blinkAt(t), lookX: clamp(drift(t * 0.8, 11) * 1.6, -1, 1) * 0.35, lookY: clamp(drift(t * 0.7, 5) * 1.5, -1, 1) * 0.2, brow: Math.max(0, drift(t, 8)) * 4, talk: 0
    };
    if (pose === 'wave') {
      // A proper wave on arrival, then a smaller one every so often
      const n = Math.floor(Math.max(0, t - 1) / 8.5);
      const s = n < 1 && t < 5 ? t : (t - 1) - n * 8.5;
      const big = n < 1 ? 1 : once ? 0 : 0.7;
      const e = swell(s, 0.25, 0.3, 1.75, 0.45) * big;
      const beat = Math.sin((s - 0.25) * TAU * 1.9);
      p.arm = e * (4 + beat * 15) + ring(s, 2.6, 1.8, 4) * 4 * big;
      p.head += e * (4.5 + Math.sin((s - 0.35) * TAU * 1.9) * 1.6);
      p.lean += e * (1.4 - beat * 0.7);
      p.trunk += e * (8 + Math.sin((s - 0.42) * TAU * 1.9) * 7);
      p.curl += e * Math.sin((s - 0.5) * TAU * 1.9) * 12;
      p.ear += e * Math.sin((s - 0.4) * TAU * 1.9) * 9;
      p.brow += e * 9;
      p.talk = e * (0.35 + 0.35 * Math.sin(s * TAU * 3.1));
      p.side -= e * 4;
      p.squash = swell(s, 0.05, 0.14, 0, 0.2) * 0.05 * big - swell(s, 0.24, 0.16, 0, 0.25) * 0.04 * big;
      p.lookX *= 1 - e; p.lookY *= 1 - e;
    } else if (pose === 'thinking') {
      // Eyes wander from one idea to the next while a paw taps the chin
      const n = Math.floor(t / 1.7);
      const go = ease(0, 0.22, t - n * 1.7);
      const spot = (i, s) => (i < 0 ? 0 : rand(i * 3 + s) * 2 - 1);
      p.lookX = (spot(n - 1, 1) + (spot(n, 1) - spot(n - 1, 1)) * go) * 0.95;
      p.lookY = (spot(n - 1, 2) + (spot(n, 2) - spot(n - 1, 2)) * go) * 0.55;
      const tap = Math.max(0, Math.sin(t * TAU * 1.25)) * (0.45 + 0.55 * ease(-0.3, 0.3, Math.sin(t * TAU / 4.4)));
      p.arm = -tap * 5; p.armY = tap * 3;
      p.head += Math.sin(t * TAU / 4.4) * 4 - tap * 0.6;
      p.trunk += Math.sin(t * TAU / 2.2) * 6;
      p.curl += Math.sin(t * TAU / 2.2 - 0.8) * 12;
      p.brow += 6 + Math.sin(t * TAU / 3.4) * 6;
    } else if (pose === 'cheer') {
      // Three jumps, then happy little bounces
      const wild = 1 - ease(2, 2.7, t) * 0.72;
      const f = (t * 1.45) % 1;
      const air = Math.sin(clamp((f - 0.16) / 0.68, 0, 1) * Math.PI);
      p.up = air * 62 * wild;
      p.squash = (f < 0.16 ? Math.sin(f / 0.16 * Math.PI) * 0.09 : -air * 0.035 + swell(f, 0.84, 0.08, 0, 0.08) * 0.05) * wild;
      p.arm = (air * 20 - 7) * wild + Math.sin(t * TAU * 2.9) * 3;
      p.side = (7 - air * 20) * wild;
      p.kick = (air * 16 - 5) * wild;
      p.ear += (0.5 - air) * 34 * wild;
      p.trunk += (air * 20 - 9) * wild;
      p.curl += Math.sin((f - 0.2) * TAU) * 16 * wild;
      p.head += Math.sin(t * TAU * 0.72) * 5 * wild;
      p.talk = air * 0.5;
      p.lean += Math.sin(t * TAU * 0.72) * 2.4 * wild;
    } else if (pose === 'phone') {
      // Tap, tap, tap, then a look up to see if you noticed
      const s = t % 5.6;
      const up = swell(s, 3.5, 0.28, 1.2, 0.3);
      const typing = 1 - swell(s, 3.2, 0.2, 1.7, 0.2);
      p.tap = Math.max(0, Math.sin(s * TAU * 2.7)) * (0.5 + 0.5 * Math.sin(s * 7.3)) * typing * 9;
      p.lookX = 0.55 * (1 - up) - 0.1 * up; p.lookY = 0.75 * (1 - up) - 0.1 * up;
      p.head += 3.5 * (1 - up) - 3 * up;
      p.nod += 5 * (1 - up);
      p.brow += up * 12; p.talk = up * 0.4;
      p.trunk += up * 9;
    } else if (pose === 'thumbs') {
      // Wind up, push the thumb forward, let it settle
      const s = t < 5 ? t : (t - 5) % 6;
      const wind = swell(s, 0.1, 0.18, 0, 0.12);
      const pop = ease(0.28, 0.42, s) * (1 - ease(1.7, 2.2, s));
      p.armY = wind * 12 - pop * 17 - ring(s, 0.42, 3.2, 5) * 9;
      p.arm = -wind * 5 + pop * 5 + ring(s, 0.42, 3.2, 5) * 5;
      p.squash = wind * 0.05 - ring(s, 0.3, 2.6, 5) * 0.05;
      p.head += pop * 6 - wind * 3; p.lean += pop * 1.6;
      p.trunk += pop * 10 + ring(s, 0.4, 2.2, 3) * 10;
      p.ear += ring(s, 0.4, 2.4, 3.2) * 20;
      p.brow += pop * 9; p.talk = pop * 0.35; p.side -= pop * 4;
    } else if (pose === 'megaphone') {
      // Calls out in short bursts
      const s = t % 4.2;
      const e = swell(s, 0.3, 0.18, 1.9, 0.4);
      const shout = e * Math.max(0, Math.sin((s - 0.3) * TAU * 1.55));
      p.horn = -e * 2.5 - shout * 4.5;
      p.lean += -swell(s, 0.02, 0.2, 0, 0.2) * 1.8 + e * 1.8 + shout * 1.2;
      p.head += -e * 1.5 - shout * 2.5;
      p.talk = shout * 0.9; p.brow += e * 7 + shout * 5;
      p.trunk += shout * 11; p.curl += shout * 14; p.ear += shout * 13;
      p.squash = -shout * 0.025;
    } else if (pose === 'sleeping') {
      const slow = Math.sin(t * TAU / 4.6);
      p.breath = slow * 2.6; p.head = slow * -1.4; p.nod = -slow * 5; p.lean = 0; p.ear = slow * 6 + flick * 7;
      p.trunk = slow * 5 + ring(t % 9.2, 6.4, 2.4, 3) * 8; p.curl = Math.sin(t * TAU / 4.6 - 0.9) * 10; p.brow = Math.max(0, ring(t % 9.2, 6.4, 1.2, 2)) * 5;
    } else if (pose === 'peek') {
      // Looks one way, then the other, then at you
      const s = t % 6.4;
      const left = swell(s, 0.9, 0.18, 1, 0.18); const right = swell(s, 2.5, 0.18, 1.1, 0.18);
      p.lookX = right * 0.8 - left; p.lookY = -0.1 * (left + right); p.head = 0; p.lean = 0; p.nod = 0; p.breath = 0;
      p.trunk += (right - left) * 9; p.brow += (left + right) * 9;
    }
    // Arriving: a quick stretch up into place
    if (t < 0.6) { const a = t / 0.6; p.squash += Math.cos(a * Math.PI * 2.5) * Math.exp(-a * 4) * 0.13; }
    return p;
  }

  // ---------- Bending ----------
  const STEP = 12;
  function mesh(art, bend, box, isArm) {
    const nx = Math.ceil(box[2] / STEP); const ny = Math.ceil(box[3] / STEP);
    const rest = new Float32Array((nx + 1) * (ny + 1) * 2); const w = [];
    let i = 0;
    for (let r = 0; r <= ny; r += 1) for (let c = 0; c <= nx; c += 1) {
      const x = box[0] + box[2] * c / nx; const y = box[1] + box[3] * r / ny;
      rest[i] = x; rest[i + 1] = y; i += 2;
      const v = { head: 1 - ease(bend.neck[1] - 35, bend.neck[1] + 50, y), lean: 1 - ease(bend.feet[1] - 330, bend.feet[1], y), trunk: 0, curl: 0, ear: 0, limbs: null, spots: null };
      if (bend.feet[1] === bend.neck[1]) v.head = 0;
      if (!isArm) {
        const tr = bend.trunk; const on = ease(-12, 12, x - along(tr.edge, y));
        v.trunk = on * (1 - ease(tr.to, tr.from, y));
        v.curl = on * ease(tr.tip[1] + 60, tr.tip[1] - 10, y) * ease(tr.tip[0] - 40, tr.tip[0] + 40, x);
        const e = bend.ear;
        v.ear = Math.pow(clamp((along(e.edge, y) - x) / e.reach, 0, 1), 1.25) * (1 - ease(e.end[0], e.end[1], y));
        v.limbs = bend.limbs.map((l) => ease(-l.soft, l.soft, (x - along(l.edge, y)) * l.side) * ease(l.y[0], l.y[1], y) * (l.y2 ? 1 - ease(l.y2[0], l.y2[1], y) : 1));
        const spot = (s) => { const d = ((x - s[0]) ** 2 + (y - s[1]) ** 2) / (s[2] * s[2]); return d < 1 ? (1 - d) * (1 - d) : 0; };
        v.spots = { brow: Math.max(spot(bend.brows[0]), spot(bend.brows[1])), mouth: spot(bend.mouth), belly: spot(bend.belly), tap: bend.tap ? spot(bend.tap) : 0 };
      }
      w.push(v);
    }
    const idx = new Uint16Array(nx * ny * 6); i = 0;
    for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) {
      const a = r * (nx + 1) + c; const b = a + nx + 1;
      idx.set([a, a + 1, b, a + 1, b + 1, b], i); i += 6;
    }
    return { rest, w, idx, out: new Float32Array(rest.length), isArm };
  }
  function bendMesh(m, art, bend, p) {
    const rad = Math.PI / 180;
    let x; let y;
    const turn = (deg, at, w) => { if (!w || !deg) return; const a = deg * rad * w; const c = Math.cos(a); const s = Math.sin(a); const dx = x - at[0]; const dy = y - at[1]; x = at[0] + dx * c - dy * s; y = at[1] + dx * s + dy * c; };
    const sy = 1 - p.squash; const sx = 1 + p.squash * 0.8;
    for (let i = 0; i < m.w.length; i += 1) {
      const w = m.w[i]; x = m.rest[i * 2]; y = m.rest[i * 2 + 1];
      if (m.isArm) { turn(p.arm, art.arm, 1); x += p.armX; y += p.armY; } else {
        const s = w.spots;
        if (s.mouth) y += (y - bend.mouth[1] + 14) * s.mouth * p.talk * 0.55;
        y -= s.brow * p.brow;
        if (s.belly) { x += (x - bend.belly[0]) * s.belly * p.breath * 0.03; y += (y - bend.belly[1]) * s.belly * p.breath * 0.015; }
        if (s.tap) { x += s.tap * p.tap * 0.55; y += s.tap * p.tap; }
        turn(p.curl, bend.trunk.tip, w.curl); turn(p.trunk, bend.trunk.at, w.trunk);
        x -= w.ear * p.ear; y -= w.ear * p.ear * 0.45;
        for (let k = 0; k < bend.limbs.length; k += 1) turn(p[bend.limbs[k].name], bend.limbs[k].at, w.limbs[k]);
      }
      y -= w.lean * p.breath * 1.6 - w.head * p.nod;
      turn(p.head, bend.neck, w.head); turn(p.lean, bend.feet, w.lean);
      x = bend.feet[0] + (x - bend.feet[0]) * sx; y = bend.feet[1] + (y - bend.feet[1]) * sy - p.up;
      m.out[i * 2] = x; m.out[i * 2 + 1] = y;
    }
  }

  // ---------- Drawing: one hidden WebGL canvas draws every Posty on the page ----------
  let gl = null; let glCanvas = null; let U = null; let buffers = null; let broken = false;
  const VERT = `#version 300 es
    in vec2 at; in vec2 rest; uniform vec4 view; out vec2 p;
    void main() { p = rest; gl_Position = vec4((at.x - view.x) / view.z * 2. - 1., 1. - (at.y - view.y) / view.w * 2., 0., 1.); }`;
  const FRAG = `#version 300 es
    precision highp float;
    in vec2 p; out vec4 color;
    uniform sampler2D pic; uniform sampler2D parts; uniform vec4 box; uniform vec2 partsSize; uniform float partX; uniform int kind;
    uniform vec4 eye[2]; uniform float tilt[2]; uniform vec4 lidBox[2]; uniform float lidX[2]; uniform float shut; uniform vec2 look;
    vec4 part(vec2 q, vec4 b, float x) {
      vec2 l = q - b.xy; if (l.x < 0. || l.y < 0. || l.x > b.z || l.y > b.w) return vec4(0.);
      return texture(parts, (l * .5 + vec2(x, 0.)) / partsSize);
    }
    void main() {
      if (kind == 1) { color = part(p, box, partX); return; }
      vec2 q = p; vec4 lid = vec4(0.);
      for (int i = 0; i < 2; i++) {
        if (eye[i].z <= 0.) continue;
        float c = cos(tilt[i]), s = sin(tilt[i]);
        vec2 d = p - eye[i].xy; vec2 e = vec2(d.x * c + d.y * s, -d.x * s + d.y * c) / eye[i].zw;
        float r = dot(e, e);
        if (r < 1.) q -= look * eye[i].zw * .34 * pow(1. - r, .8);
        if (shut > .001 && r < 2.2) {
          vec4 skin = part(p, lidBox[i], lidX[i]);
          // the lid's edge runs from the top curve of the eye to the bottom one
          float line = sqrt(max(0., 1. - min(e.x * e.x, 1.))) * (shut * 1.9 - 1.);
          float px = 1.6 / eye[i].w;
          float under = 1. - smoothstep(-px, px, e.y - line);
          float lash = (1. - smoothstep(.06, .17, abs(e.y - line))) * (1. - smoothstep(.8, 1.02, abs(e.x))) * smoothstep(0., .25, shut);
          // shut all the way, nothing of the eye shows below the lash either
          under = mix(under, 1., smoothstep(.9, 1., shut));
          vec4 l = skin * under; l.rgb = mix(l.rgb, vec3(.13, .0, .035) * skin.a, lash * .92); l.a = max(l.a, lash * skin.a);
          lid = l + lid * (1. - l.a);
        }
      }
      vec4 b = texture(pic, q / box.zw);
      // the faintest edge pixels would show as hairs where the picture is stretched
      color = (lid + b * (1. - lid.a)) * smoothstep(.03, .16, b.a);
    }`;
  function start() {
    if (gl || broken) return !!gl;
    glCanvas = document.createElement('canvas');
    gl = glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) { broken = true; return false; }
    // The system can take the graphics away (a phone in the background). Fall back to the stills, start again when it is back.
    glCanvas.addEventListener('webglcontextlost', () => { gl = null; loaded.clear(); live.forEach(drop); });
    const prog = gl.createProgram();
    [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(([type, src]) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); });
    gl.bindAttribLocation(prog, 0, 'at'); gl.bindAttribLocation(prog, 1, 'rest'); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn('Posty stays still:', gl.getProgramInfoLog(prog) || gl.getError()); gl = null; broken = true; return false; }
    gl.useProgram(prog);
    U = {}; ['view', 'pic', 'parts', 'box', 'partsSize', 'partX', 'kind', 'eye', 'tilt', 'lidBox', 'lidX', 'shut', 'look'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
    gl.uniform1i(U.pic, 0); gl.uniform1i(U.parts, 1);
    buffers = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
    gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }
  const picture = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('No picture at ' + src)); im.src = src; });
  function texture(source) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  const loaded = new Map();
  function load(pose) {
    if (!ART[pose]) return Promise.reject(new Error('Posty has no pose called ' + pose));
    if (!start()) return Promise.reject(new Error('No WebGL 2 here'));
    if (!loaded.has(pose)) loaded.set(pose, build(pose).catch((e) => { loaded.delete(pose); throw e; }));
    return loaded.get(pose);
  }
  async function build(pose) {
    const art = ART[pose]; const bend = BEND[pose];
    const [pic, parts] = await Promise.all([picture(`${BASE}${pose}.webp`), art.parts.length ? picture(`${BASE}parts/${pose}.webp`) : null]);
    if (!gl) throw new Error('Graphics were lost');
    let source = pic;
    const arm = art.parts.find((q) => q[0] === 'arm'); const patch = art.parts.find((q) => q[0] === 'patch');
    if (arm) {
      // Lift the arm off the picture and paint in what was behind it
      source = document.createElement('canvas'); source.width = pic.naturalWidth; source.height = pic.naturalHeight;
      const g = source.getContext('2d'); g.drawImage(pic, 0, 0);
      const put = ([, x, bx, by, bw, bh], dx, dy) => g.drawImage(parts, x, 0, bw / 2, bh / 2, bx / 2 + dx, by / 2 + dy, bw / 2, bh / 2);
      g.globalCompositeOperation = 'destination-out';
      [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1], [1, -1], [-1, 1]].forEach(([dx, dy]) => put(arm, dx, dy));
      g.globalCompositeOperation = 'source-over'; put(patch, 0, 0);
    }
    const lids = art.parts.filter((q) => q[0] === 'lid');
    const two = (f, n) => { const a = new Float32Array(2 * n); art.eyes.forEach((e, i) => a.set(f(e, lids[i]), i * n)); return a; };
    return {
      art, bend, arm, pic: texture(source), parts: parts ? texture(parts) : null, partsSize: parts ? [parts.naturalWidth, parts.naturalHeight] : [1, 1],
      body: mesh(art, bend, [0, 0, art.w, art.h], false), armMesh: arm ? mesh(art, bend, arm.slice(2), true) : null,
      eye: two((e) => e.slice(0, 4), 4), tilt: two((e) => [e[4] * Math.PI / 180], 1), lidBox: two((e, l) => l.slice(2), 4), lidX: two((e, l) => [l[1]], 1)
    };
  }
  // Draws one frame into the hidden canvas, w by h pixels, showing `view` (x, y, width, height) of the picture
  function render(kit, p, view, w, h) {
    if (glCanvas.width < w || glCanvas.height < h) { glCanvas.width = Math.max(glCanvas.width, w); glCanvas.height = Math.max(glCanvas.height, h); }
    gl.viewport(0, glCanvas.height - h, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, kit.pic); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, kit.parts || kit.pic);
    gl.uniform4fv(U.view, view); gl.uniform2fv(U.partsSize, kit.partsSize);
    gl.uniform4fv(U.eye, kit.eye); gl.uniform1fv(U.tilt, kit.tilt); gl.uniform4fv(U.lidBox, kit.lidBox); gl.uniform1fv(U.lidX, kit.lidX);
    gl.uniform1f(U.shut, p.blink); gl.uniform2f(U.look, p.lookX, p.lookY);
    const paint = (m, kind, box, x) => {
      bendMesh(m, kit.art, kit.bend, p);
      gl.uniform1i(U.kind, kind); gl.uniform4fv(U.box, box); gl.uniform1f(U.partX, x);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]); gl.bufferData(gl.ARRAY_BUFFER, m.out, gl.STREAM_DRAW); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[1]); gl.bufferData(gl.ARRAY_BUFFER, m.rest, gl.STREAM_DRAW); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[2]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STREAM_DRAW);
      gl.drawElements(gl.TRIANGLES, m.idx.length, gl.UNSIGNED_SHORT, 0);
    };
    paint(kit.body, 0, [0, 0, kit.art.w, kit.art.h], 0);
    if (kit.armMesh) paint(kit.armMesh, 1, kit.arm.slice(2), kit.arm[1]);
  }

  // One frame for a film: feet at (x, y), `height` pixels tall. Call load(pose) first. `set` changes any part by hand.
  async function draw(ctx, pose, t, { x = 0, y = 0, height = 384, set = null } = {}) {
    const kit = await load(pose); const { w, h } = kit.art; const k = height / 768; const pad = 170;
    const W = Math.ceil((w + pad * 2) * k); const H = Math.ceil((h + pad * 2) * k);
    render(kit, Object.assign(act(pose, t), set || {}), [-pad, -pad, W / k, H / k], W, H);
    ctx.drawImage(glCanvas, 0, 0, W, H, x - (w / 2 + pad) * k, y - (h + pad) * k, W, H);
  }

  // ---------- On the page ----------
  const live = new Set(); let frame = 0; let last = 0;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const watch = { x: 0, y: 0, until: 0 }; // where the person is pointing or typing
  const PAD = 0.24;
  function drop(d) { live.delete(d); d.canvas.remove(); d.el.classList.remove('is-moving'); delete d.el._posty; }
  async function attach(el) {
    if (el._posty || still.matches) return;
    const pose = ART[el.dataset.pose] ? el.dataset.pose : 'wave';
    el._posty = {};
    let kit;
    try { kit = await load(pose); } catch (e) { delete el._posty; return; }
    if (!el.isConnected || still.matches) { delete el._posty; return; }
    const d = { el, pose, kit, canvas: document.createElement('canvas'), t0: performance.now(), small: /posty-(xs|s)\b/.test(el.className), once: el.classList.contains('is-once'), lx: 0, ly: 0, poke: -9 };
    d.canvas.className = 'posty-canvas'; d.ctx = d.canvas.getContext('2d');
    el._posty = d; el.append(d.canvas); live.add(d);
    // Poke Posty and Posty hops
    el.addEventListener('pointerdown', () => { d.poke = performance.now(); });
    paint(d, performance.now(), 16);
    el.classList.add('is-moving');
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function paint(d, now, dt) {
    const { el, kit, canvas } = d; const W = el.clientWidth; const H = el.clientHeight;
    if (!W || !H) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3); const { w, h } = kit.art;
    // Small ones are a close-up of the face, cut round; the rest stand on the bottom edge
    const k = d.small ? W * 0.92 / w : Math.min(W / w, H / h);
    const px = d.small ? 0 : Math.round(Math.max(W, H) * PAD);
    const cw = Math.round((W + px * 2) * dpr); const ch = Math.round((H + px * 2) * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; canvas.style.cssText = `width:${W + px * 2}px;height:${H + px * 2}px;left:${-px}px;top:${-px}px`; }
    const t = (now - d.t0) / 1000; const p = act(d.pose, t, d.once);
    // Look at what the person is doing
    const near = now < watch.until && d.pose !== 'thinking' && d.pose !== 'sleeping';
    let gx = p.lookX; let gy = p.lookY;
    if (near) {
      const r = el.getBoundingClientRect(); const dx = watch.x - (r.left + r.width / 2); const dy = watch.y - (r.top + r.height * 0.3); const far = Math.hypot(dx, dy) || 1;
      const s = Math.min(1, far / 140); gx = dx / far * s; gy = dy / far * s * 0.8;
    }
    const f = 1 - Math.exp(-dt / 70); d.lx += (gx - d.lx) * f; d.ly += (gy - d.ly) * f; p.lookX = d.lx; p.lookY = d.ly;
    if (near && d.pose !== 'peek') { p.head += d.lx * 2.5; p.nod += d.ly * 4; }
    const s = (now - d.poke) / 1000;
    if (s < 1.2 && d.pose !== 'peek') {
      const hop = Math.sin(clamp((s - 0.1) / 0.34, 0, 1) * Math.PI);
      if (d.pose !== 'sleeping') p.up += hop * 34;
      p.squash += swell(s, 0, 0.08, 0, 0.1) * 0.1 + ring(s, 0.44, 3, 6) * 0.07; p.ear += hop * -16 + ring(s, 0.4, 2.8, 4) * 20; p.trunk += hop * 12; p.brow += hop * 10;
    }
    const left = d.small ? -(W / k - w) / 2 : w / 2 - (W / 2 + px) / k;
    const top = d.small ? -H * 0.08 / k : h - (H + px) / k;
    render(kit, p, [left, top, cw / dpr / k, ch / dpr / k], cw, ch);
    d.ctx.clearRect(0, 0, cw, ch); d.ctx.drawImage(glCanvas, 0, 0, cw, ch, 0, 0, cw, ch);
  }
  function tick(now) {
    frame = 0;
    const dt = Math.min(100, now - last);
    live.forEach((d) => { if (!d.el.isConnected || still.matches) drop(d); });
    if (!live.size) return;
    // 40 frames a second is plenty, and kind to the battery
    if (dt >= 23) {
      last = now;
      live.forEach((d) => { if (gl && onScreen(d.el)) paint(d, now, dt); });
    }
    frame = requestAnimationFrame(tick);
  }
  function onScreen(el) { if (!el.getClientRects().length || el.closest('.toast:not(.show)')) return false; const r = el.getBoundingClientRect(); return r.bottom > -60 && r.top < window.innerHeight + 60 && r.right > 0 && r.left < window.innerWidth; }

  window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { watch.x = e.clientX; watch.y = e.clientY; watch.until = performance.now() + 2500; } }, { passive: true });
  document.addEventListener('input', (e) => { const r = e.target.getBoundingClientRect && e.target.getBoundingClientRect(); if (r) { watch.x = r.left + Math.min(r.width, 40 + String(e.target.value || '').length * 7 % Math.max(60, r.width)); watch.y = r.top + r.height / 2; watch.until = performance.now() + 1800; } }, true);
  // Every .posty.is-live starts the (empty) postyLive animation when it appears, however it got on the page.
  document.addEventListener('animationstart', (e) => { if (e.animationName === 'postyLive') attach(e.target); });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.querySelectorAll('.posty.is-live').forEach(attach); });

  window.PostyRig = { attach, load, draw, act, poses: Object.keys(ART) };
}());
