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
const DROP_MARGIN = 30; // px around the folder that still counts as "home"
const SPRING = 0.0002; // steering strength toward the line slot
const FLOATING_GROUP = -1; // Matter group: same negative group = never collide
const REBURST_COOLDOWN = 900; // ms after re-homing before hover can burst again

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

function floatingLayout(root: HTMLElement, station: StationDef) {
  const room = root.getBoundingClientRect();
  const folder = (station.el.querySelector('canvas') ?? station.el).getBoundingClientRect();
  const narrow = window.matchMedia('(max-width: 760px)').matches;
  const origin = {
    x: folder.left - room.left + folder.width / 2,
    y: folder.top - room.top + folder.height * 0.48,
  };
  const gutter = 12;
  const left = narrow ? gutter : folder.right - room.left + 34;
  const perRow = Math.max(1, Math.floor((room.width - left - gutter + SLOT_GAP) / SLOT_W));
  const rowCount = Math.ceil(station.items.length / perRow);
  const top = CHIP / 2 + 10;
  const bottom = Math.max(top, room.height - CHIP / 2 - 18);
  const rowStep = Math.min(CHIP + 16, (bottom - top) / Math.max(1, rowCount - 1));
  const rowSpan = (rowCount - 1) * rowStep;
  const firstRow = narrow
    ? Math.max(top, Math.min(folder.bottom - room.top + 56, bottom - rowSpan))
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
function initStatic(root: HTMLElement, stations: StationDef[]): void {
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
    });
  }
}

export function initStackPhysics(root: HTMLElement, stations: StationDef[]): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    initStatic(root, stations);
    return;
  }

  const engine = Matter.Engine.create();
  const world = engine.world;
  const gravityForceY = () => engine.gravity.y * engine.gravity.scale;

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
    statics.floor = Matter.Bodies.rectangle(w / 2, h + 25, w + 400, 50, { isStatic: true });
    statics.left = Matter.Bodies.rectangle(-25, h / 2 - 400, 50, h + 1600, { isStatic: true });
    statics.right = Matter.Bodies.rectangle(w + 25, h / 2 - 400, 50, h + 1600, { isStatic: true });
    statics.top = Matter.Bodies.rectangle(w / 2, -800, w + 400, 50, { isStatic: true });
    Matter.World.add(world, [statics.floor, statics.left, statics.right, statics.top]);
  };
  buildBounds();
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(buildBounds, 150);
  });

  const chips = new Set<Chip>();
  const home = new Map<StationDef, StackItem[]>();
  for (const st of stations) home.set(st, [...st.items]);

  const rootRect = () => root.getBoundingClientRect();

  // dropping a chip back removes it from under the cursor, which makes the
  // pointer "enter" the folder and would immediately burst it back out —
  // a short cooldown (and no bursts mid-drag) keeps returned items inside
  const cooldownUntil = new Map<StationDef, number>();
  let dragging = false;

  const burst = (st: StationDef) => {
    if (dragging || performance.now() < (cooldownUntil.get(st) ?? 0)) return;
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
          collisionFilter: { group: FLOATING_GROUP, category: 1, mask: 0 },
        });
        root.appendChild(el);
        Matter.World.add(world, body);
        chips.add({
          item,
          el,
          body,
          station: st,
          floatUntil: startedAt + duration + FLOAT_MS,
          phase: index * 0.7,
          target,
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

  Matter.Events.on(engine, 'beforeUpdate', () => {
    const now = engine.timing.timestamp;
    for (const c of chips) {
      if (now < c.floatUntil) {
        const g = gravityForceY() * c.body.mass;
        Matter.Body.applyForce(c.body, c.body.position, { x: 0, y: -g });
        if (c.launch) {
          guideLaunch(c, c.launch, now);
        } else if (!c.el.classList.contains('dragging')) {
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
    }
  });

  // dragging — listen on the parent (.room): the physics root itself has
  // pointer-events:none, so it never receives events over empty space
  const mouse = Matter.Mouse.create(root.parentElement ?? root);
  const mouseConstraint = Matter.MouseConstraint.create(engine, {
    mouse,
    constraint: { stiffness: 0.2, render: { visible: false } },
  });
  Matter.World.add(world, mouseConstraint);

  const chipByBody = (body: Matter.Body) => {
    for (const c of chips) if (c.body === body) return c;
    return null;
  };

  const overHome = (c: Chip) => {
    const rr = rootRect();
    const fr = c.station.el.getBoundingClientRect();
    const x = c.body.position.x + rr.left;
    const y = c.body.position.y + rr.top;
    return (
      x > fr.left - DROP_MARGIN &&
      x < fr.right + DROP_MARGIN &&
      y > fr.top - DROP_MARGIN &&
      y < fr.bottom + DROP_MARGIN
    );
  };

  Matter.Events.on(mouseConstraint, 'startdrag', (ev) => {
    const c = chipByBody((ev as unknown as { body: Matter.Body }).body);
    if (c) {
      if (c.launch) finishLaunch(c);
      c.el.classList.add('dragging');
    }
    dragging = true;
  });

  Matter.Events.on(mouseConstraint, 'enddrag', (ev) => {
    dragging = false;
    const c = chipByBody((ev as unknown as { body: Matter.Body }).body);
    if (!c) return;
    c.el.classList.remove('dragging');
    c.station.el.classList.remove('drop-ready');
    if (overHome(c)) {
      cooldownUntil.set(c.station, performance.now() + REBURST_COOLDOWN);
      // put it back home
      chips.delete(c);
      Matter.World.remove(world, c.body);
      const fr = c.station.el.getBoundingClientRect();
      const rr = rootRect();
      c.el.classList.add('absorbed');
      c.el.style.transform = `translate(${fr.left - rr.left + fr.width / 2 - CHIP / 2}px, ${fr.top - rr.top + fr.height / 2 - CHIP / 2}px) scale(0.1)`;
      setTimeout(() => c.el.remove(), 260);
      home.get(c.station)!.push(c.item);
      c.station.el.dispatchEvent(new CustomEvent('stack:home', { bubbles: true }));
    }
  });

  // highlight the home folder while its icon is dragged over it
  Matter.Events.on(engine, 'afterUpdate', () => {
    const dragged = mouseConstraint.body ? chipByBody(mouseConstraint.body) : null;
    for (const st of stations) st.el.classList.toggle('drop-ready', !!dragged && dragged.station === st && overHome(dragged));
  });

  // physics + DOM sync loop
  const runner = Matter.Runner.create();
  Matter.Runner.run(runner, engine);
  const sync = () => {
    for (const c of chips) {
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
