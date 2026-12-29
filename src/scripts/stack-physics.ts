/**
 * Folder-toy physics for the Tech Stack page.
 *
 * Each station is a 3D folder with a set of tech icons "living" inside it.
 * Hovering (or tapping) a folder sends its icons gliding into a floating row.
 * Each icon floats for ~10s; if it isn't dragged back into its folder in time,
 * gravity kicks in and it tumbles to the floor. Icons are draggable at any
 * moment — dropping one on its home folder puts it back.
 */
import Matter from 'matter-js';

export interface StackItem {
  name: string;
  icon: string;
  color: number;
}

export interface StationDef {
  /** hover/drop target — the folder wrapper element */
  el: HTMLElement;
  items: StackItem[];
}

const CHIP = 62; // icon card square, px
const SLOT_GAP = 12;
const SLOT_W = CHIP + SLOT_GAP;
const LAUNCH_INTERVAL = 58; // ms between icons leaving the folder
const FLOAT_MS = 10_000; // how long each icon holds the line before falling
const SPRING = 0.0002; // steering strength toward the line slot
const FLOATING_GROUP = -1; // Matter group: same negative group = never collide
const CHIP_CATEGORY = 0x0001;
const WALL_CATEGORY = 0x0002;
const REBURST_COOLDOWN = 900; // ms after re-homing before hover can burst again
const FLOOR_TAP_HEIGHT = 140;
const DOUBLE_TAP_MS = 340;

interface Launch {
  origin: Matter.Vector;
  startedAt: number;
  duration: number;
  lift: number;
  tilt: number;
  scale: number;
}

interface Chip {
  item: StackItem;
  el: HTMLDivElement;
  body: Matter.Body;
  station: StationDef;
  floatUntil: number;
  phase: number; // desyncs the drift wobble
  target: Matter.Vector;
  launch: Launch | null;
  hasLanded: boolean;
  bounce: { at: number; offset: number } | null;
}

function makeChipEl(item: StackItem): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'chip';
  el.title = item.name;
  const img = document.createElement('img');
  img.src = item.icon;
  img.alt = item.name;
  img.draggable = false;
  el.appendChild(img);
  return el;
}

function folderMouth(station: StationDef, room: DOMRect, folder: DOMRect): Matter.Vector {
  const canvas = station.el.querySelector('canvas');
  return {
    x: folder.left - room.left + folder.width / 2,
    y: folder.top - room.top + (canvas?.clientHeight ?? folder.height) * 0.48,
  };
}

function floatingLayout(root: HTMLElement, station: StationDef) {
  const room = root.getBoundingClientRect();
  const folder = station.el.getBoundingClientRect();
  const narrow = window.matchMedia('(max-width: 760px)').matches;
  const origin = folderMouth(station, room, folder);
  const gutter = 12;
  const left = narrow ? gutter : folder.right - room.left + 34;
  const perRow = Math.max(1, Math.floor((room.width - left - gutter + SLOT_GAP) / SLOT_W));
  const rowCount = Math.ceil(station.items.length / perRow);
  const top = CHIP / 2 + 10;
  const bottom = Math.max(top, room.height - CHIP / 2 - 18);
  const rowStep = Math.min(CHIP + 16, (bottom - top) / Math.max(1, rowCount - 1));
  const rowSpan = (rowCount - 1) * rowStep;
  const firstRow = narrow
    ? Math.max(top, Math.min(folder.bottom - room.top + 34, bottom - rowSpan))
    : Math.min(bottom, Math.max(origin.y, top + rowSpan));

  return {
    origin,
    slot(index: number): Matter.Vector {
      const row = Math.floor(index / perRow);
      const count = Math.min(perRow, station.items.length - row * perRow);
      const start = narrow ? (room.width - count * SLOT_W + SLOT_GAP) / 2 : left;
      return {
        x: start + CHIP / 2 + (index % perRow) * SLOT_W,
        y: firstRow + row * (narrow ? rowStep : -rowStep),
      };
    },
  };
}

function magnetFor(chip: Chip, room: DOMRect) {
  const folder = chip.station.el.getBoundingClientRect();
  const target = folderMouth(chip.station, room, folder);
  const dx = target.x - chip.body.position.x;
  const dy = target.y - chip.body.position.y;
  const distance = Math.hypot(dx / (folder.width * 0.5 + 40), dy / (folder.height * 0.46 + 28));
  return { target, dx, dy, strength: Math.max(0, 1 - distance) };
}

function floorContacts(floor: Matter.Body, pairs: Matter.Pair[]): Set<Matter.Body> {
  const grounded = new Set([floor]);
  // Follow contacts up through the pile so cards above the floor can bounce too.
  let expanded: boolean;
  do {
    expanded = false;
    for (const { bodyA, bodyB, isActive } of pairs) {
      if (!isActive || (bodyA.isStatic && bodyA !== floor) || (bodyB.isStatic && bodyB !== floor)) continue;
      const a = grounded.has(bodyA);
      const b = grounded.has(bodyB);
      if (a === b) continue;
      grounded.add(a ? bodyB : bodyA);
      expanded = true;
    }
  } while (expanded);
  grounded.delete(floor);
  return grounded;
}

function onFloorDoubleTap(room: HTMLElement, rebound: (clientX: number) => void): void {
  let press: { id: number; x: number; y: number; time: number } | null = null;
  let previous: { x: number; y: number; time: number; pointerType: string } | null = null;

  room.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const { clientX: x, clientY: y, pointerId: id } = event;
    if (y < room.getBoundingClientRect().bottom - FLOOR_TAP_HEIGHT || (event.target as Element).closest('.station, a')) {
      previous = null;
      press = null;
      return;
    }
    press = { id, x, y, time: performance.now() };
  });
  room.addEventListener('pointermove', (event) => {
    if (press?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
      press = null;
      previous = null;
    }
  });
  room.addEventListener('pointercancel', () => {
    press = null;
    previous = null;
  });
  room.addEventListener('pointerup', (event) => {
    if (press?.id !== event.pointerId) return;
    const { clientX: x, clientY: y, pointerType } = event;
    const time = performance.now();
    const isTap = time - press.time < DOUBLE_TAP_MS && Math.hypot(x - press.x, y - press.y) <= 10;
    press = null;
    if (!isTap) {
      previous = null;
      return;
    }
    if (previous && pointerType === previous.pointerType && time - previous.time <= DOUBLE_TAP_MS
      && Math.hypot(x - previous.x, y - previous.y) < 32) {
      previous = null;
      rebound(x);
    } else {
      previous = { x, y, time, pointerType };
    }
  });
}

function finishLaunch(chip: Chip): void {
  chip.launch = null;
  chip.el.style.opacity = '';
  chip.el.classList.remove('emerging');
  chip.body.collisionFilter.mask = 0xffffffff;
}

function guideLaunch(chip: Chip, launch: Launch, now: number): void {
  const progress = Math.min(1, (now - launch.startedAt) / launch.duration);
  const t = 1 - (1 - progress) ** 2;
  const u = 1 - t;
  const { origin, lift } = launch;
  const { target, body } = chip;
  // A cubic curve lifts the card clear of the folder before fanning it toward its slot.
  const leadX = target.x - (target.x - origin.x) * 0.22;
  const liftY = Math.max(CHIP / 2 + 10, origin.y - lift);
  const leadY = Math.max(CHIP / 2 + 10, target.y - lift * 0.65);
  Matter.Body.setPosition(body, {
    x: u ** 3 * origin.x + 3 * u * u * t * origin.x + 3 * u * t * t * leadX + t ** 3 * target.x,
    y: u ** 3 * origin.y + 3 * u * u * t * liftY + 3 * u * t * t * leadY + t ** 3 * target.y,
  });
  Matter.Body.setAngle(body, Math.sin(Math.PI * t) * launch.tilt);
  launch.scale = 1 - 0.52 * (1 - Math.min(1, progress / 0.7)) ** 3;
  chip.el.style.opacity = String(Math.min(1, progress / 0.24));
  if (progress >= 0.24 && body.collisionFilter.mask === 0) {
    chip.el.classList.remove('emerging');
    body.collisionFilter.mask = 0xffffffff;
  }
  if (progress === 1) finishLaunch(chip);
}

/** Static-list fallback when the visitor prefers reduced motion. */
function initStatic(stations: StationDef[], onPieceAvailable: (item: StackItem) => void): void {
  for (const st of stations) {
    const panel = document.createElement('div');
    panel.className = 'chip-panel';
    for (const item of st.items) {
      const chip = makeChipEl(item);
      panel.appendChild(chip);
    }
    panel.hidden = true;
    st.el.parentElement!.appendChild(panel);
    st.el.addEventListener('click', (e) => {
      e.preventDefault();
      panel.hidden = !panel.hidden;
      if (!panel.hidden) st.items.forEach(onPieceAvailable);
    });
  }
}

export function initStackPhysics(root: HTMLElement, stations: StationDef[], onPieceAvailable: (item: StackItem) => void): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    initStatic(stations, onPieceAvailable);
    return;
  }

  const engine = Matter.Engine.create();
  const world = engine.world;
  const gravityForceY = () => engine.gravity.y * engine.gravity.scale;
  const room = root.parentElement ?? root;

  // room bounds: floor at the bottom of the root, walls just outside the sides,
  // ceiling high above so throws can fly without escaping
  const statics = { floor: null as Matter.Body | null, left: null as Matter.Body | null, right: null as Matter.Body | null, top: null as Matter.Body | null };
  const buildBounds = () => {
    const w = root.clientWidth;
    const h = root.clientHeight;
    for (const key of ['floor', 'left', 'right', 'top'] as const) {
      const b = statics[key];
      if (b) Matter.World.remove(world, b);
    }
    const wall = { isStatic: true, collisionFilter: { category: WALL_CATEGORY } };
    statics.floor = Matter.Bodies.rectangle(w / 2, h + 25, w + 400, 50, wall);
    statics.left = Matter.Bodies.rectangle(-25, h / 2 - 400, 50, h + 1600, wall);
    statics.right = Matter.Bodies.rectangle(w + 25, h / 2 - 400, 50, h + 1600, wall);
    statics.top = Matter.Bodies.rectangle(w / 2, -800, w + 400, 50, wall);
    Matter.World.add(world, [statics.floor, statics.left, statics.right, statics.top]);
  };
  buildBounds();
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(buildBounds, 150);
  });

  const chips = new Map<Matter.Body, Chip>();
  const home = new Map<StationDef, StackItem[]>();
  for (const st of stations) home.set(st, [...st.items]);
  const rescuedStations = new Set<StationDef>();

  const rootRect = () => root.getBoundingClientRect();

  // dropping a chip back removes it from under the cursor, which makes the
  // pointer "enter" the folder and would immediately burst it back out —
  // a short cooldown (and no bursts mid-drag) keeps returned items inside
  const cooldownUntil = new Map<StationDef, number>();
  let dragged: Chip | undefined;

  const burst = (st: StationDef) => {
    if (dragged || performance.now() < (cooldownUntil.get(st) ?? 0)) return;
    const pending = home.get(st)!;
    if (!pending.length) return;
    const batch = pending.splice(0);
    const { origin, slot } = floatingLayout(root, st);

    batch.forEach((item, i) => {
      window.setTimeout(() => {
        const index = st.items.indexOf(item);
        const target = slot(index);
        const distance = Math.hypot(target.x - origin.x, target.y - origin.y);
        const duration = Math.min(820, 500 + distance * 0.34);
        const startedAt = engine.timing.timestamp;
        const el = makeChipEl(item);
        el.classList.add('emerging');
        el.style.opacity = '0';
        const body = Matter.Bodies.rectangle(origin.x, origin.y, CHIP, CHIP, {
          chamfer: { radius: 16 },
          restitution: 0.4,
          friction: 0.15,
          frictionAir: 0.09,
          collisionFilter: { group: FLOATING_GROUP, category: CHIP_CATEGORY, mask: 0 },
        });
        root.appendChild(el);
        Matter.World.add(world, body);
        chips.set(body, {
          item,
          el,
          body,
          station: st,
          floatUntil: startedAt + duration + FLOAT_MS,
          phase: index * 0.7,
          target,
          hasLanded: false,
          bounce: null,
          launch: {
            origin,
            startedAt,
            duration,
            lift: Math.min(96, 58 + distance * 0.045),
            tilt: index % 2 === 0 ? -0.17 : 0.13,
            scale: 0.48,
          },
        });
      }, i * LAUNCH_INTERVAL);
    });
    st.el.dispatchEvent(new CustomEvent('stack:burst', { bubbles: true }));
  };

  for (const st of stations) {
    st.el.addEventListener('pointerenter', () => burst(st));
    st.el.addEventListener('click', (e) => {
      e.preventDefault();
      burst(st);
    });
  }

  const groundedBodies = () => statics.floor
    ? floorContacts(statics.floor, engine.pairs.list)
    : new Set<Matter.Body>();

  Matter.Events.on(engine, 'collisionStart', () => {
    for (const body of groundedBodies()) {
      const chip = chips.get(body);
      if (!chip || chip.hasLanded) continue;
      chip.hasLanded = true;
      onPieceAvailable(chip.item);
    }
  });

  onFloorDoubleTap(room, (clientX) => {
    const x = clientX - rootRect().left;
    const now = engine.timing.timestamp;
    let bounced = false;
    for (const body of groundedBodies()) {
      const chip = chips.get(body);
      if (!chip || chip.bounce || now < chip.floatUntil) continue;
      const offset = body.position.x - x;
      chip.bounce = { offset, at: now + 35 + Math.min(850, Math.abs(offset) * 0.6) };
      bounced = true;
    }
    if (!bounced) return;
    const ripple = document.createElement('div');
    ripple.className = 'floor-ripple';
    ripple.style.left = `${x}px`;
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    root.appendChild(ripple);
  });

  Matter.Events.on(engine, 'beforeUpdate', () => {
    const now = engine.timing.timestamp;
    for (const c of chips.values()) {
      if (now < c.floatUntil) {
        const g = gravityForceY() * c.body.mass;
        Matter.Body.applyForce(c.body, c.body.position, { x: 0, y: -g });
        if (c.launch) {
          guideLaunch(c, c.launch, now);
        } else if (c !== dragged) {
          const dx = c.target.x - c.body.position.x;
          const dy = c.target.y + Math.sin(now / 800 + c.phase) * 6 - c.body.position.y;
          Matter.Body.applyForce(c.body, c.body.position, {
            x: dx * SPRING * c.body.mass,
            y: dy * SPRING * c.body.mass,
          });
          Matter.Body.setAngularVelocity(c.body, c.body.angularVelocity * 0.9 - c.body.angle * 0.03);
        }
      } else if (c.body.frictionAir > 0.03) {
        // float window over: normal air drag, and chips collide again so they
        // land and stack on the floor instead of passing through each other
        c.body.frictionAir = 0.02;
        c.body.collisionFilter.group = 0;
      }
      if (c.bounce && now >= c.bounce.at && c !== dragged) {
        const { offset } = c.bounce;
        const strength = Math.exp(-Math.abs(offset) / 480);
        const direction = Math.sign(offset);
        Matter.Body.setVelocity(c.body, { x: direction * (1 + 2 * strength), y: -5 - 9 * strength });
        Matter.Body.setAngularVelocity(c.body, direction * (0.02 + 0.08 * strength));
        c.bounce = null;
      }
    }
  });

  // dragging — listen on the parent (.room): the physics root itself has
  // pointer-events:none, so it never receives events over empty space
  const mouse = Matter.Mouse.create(room);
  const mouseConstraint = Matter.MouseConstraint.create(engine, {
    mouse,
    collisionFilter: { mask: CHIP_CATEGORY },
    constraint: { stiffness: 0.2, render: { visible: false } },
  });
  Matter.World.add(world, mouseConstraint);

  Matter.Events.on(mouseConstraint, 'startdrag', (ev) => {
    dragged?.el.classList.remove('dragging');
    dragged = chips.get((ev as unknown as { body: Matter.Body }).body);
    if (!dragged) return;
    if (dragged.launch) finishLaunch(dragged);
    dragged.bounce = null;
    dragged.el.classList.add('dragging');
  });

  room.addEventListener('touchcancel', () => {
    dragged?.el.classList.remove('dragging');
    dragged?.station.el.classList.remove('drop-ready');
    dragged = undefined;
    mouse.button = -1;
  });

  Matter.Events.on(mouseConstraint, 'enddrag', () => {
    const c = dragged;
    dragged = undefined;
    if (!c) return;
    const station = c.station;
    c.el.classList.remove('dragging');
    station.el.classList.remove('drop-ready');
    const { target, strength } = magnetFor(c, rootRect());
    const pointerDistance = Math.hypot(mouse.position.x - target.x, mouse.position.y - target.y);
    if (strength === 0 && pointerDistance > CHIP / 2) return;

    cooldownUntil.set(station, performance.now() + REBURST_COOLDOWN);
    chips.delete(c.body);
    Matter.World.remove(world, c.body);
    c.el.classList.add('absorbed');
    c.el.style.transform = `translate(${target.x - CHIP / 2}px, ${target.y - CHIP / 2}px) rotate(${c.body.angle}rad) scale(0.12)`;
    c.el.style.opacity = '0';
    window.setTimeout(() => c.el.remove(), 280);

    const items = home.get(station)!;
    items.push(c.item);
    station.el.dispatchEvent(new CustomEvent('stack:home', { bubbles: true }));
    if (items.length === station.items.length) station.el.dispatchEvent(new Event('stack:tidy'));
    if (!c.hasLanded) {
      rescuedStations.add(station);
      if (rescuedStations.size === stations.length) {
        rescuedStations.clear();
        root.dispatchEvent(new CustomEvent('stack:secret', { bubbles: true }));
      }
    }
  });

  // Pull gently toward the matching folder without overpowering the drag constraint.
  Matter.Events.on(engine, 'afterUpdate', () => {
    if (!dragged) return;
    const { dx, dy, strength } = magnetFor(dragged, rootRect());
    const el = dragged.station.el;
    el.classList.toggle('drop-ready', strength > 0);
    if (strength === 0) return;
    const pull = Math.min(1, strength * 2) * 0.00009 * dragged.body.mass;
    el.style.setProperty('--magnet-tilt', `${Math.max(-14, Math.min(14, -dx * 0.24))}deg`);
    el.style.setProperty('--magnet-shift', `${Math.max(-9, Math.min(9, -dy * 0.16))}px`);
    Matter.Body.applyForce(dragged.body, dragged.body.position, { x: dx * pull, y: dy * pull });
  });

  // physics + DOM sync loop
  const runner = Matter.Runner.create();
  Matter.Runner.run(runner, engine);
  const sync = () => {
    for (const c of chips.values()) {
      const { position, angle } = c.body;
      const scale = c.launch ? ` scale(${c.launch.scale})` : '';
      c.el.style.transform = `translate(${position.x - CHIP / 2}px, ${position.y - CHIP / 2}px) rotate(${angle}rad)${scale}`;
    }
    requestAnimationFrame(sync);
  };
  requestAnimationFrame(sync);

  // pause simulation when the tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) Matter.Runner.stop(runner);
    else Matter.Runner.run(runner, engine);
  });
}
