import type { StackItem } from './stack-physics';
import { createPlateView, MAX_STACK, PLATE_SIZE, type BuildPiece } from './stack-plate';

interface PieceGroup {
  label: string;
  items: StackItem[];
}

interface TrayPiece {
  piece: BuildPiece;
  button: HTMLButtonElement;
  group: HTMLElement;
}

interface Edit {
  cell: number;
  previous: BuildPiece[];
}

const KEY_MOVES: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};

async function encodePng(output: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG encoding failed');
  return blob;
}

export function initStackBuilder(
  launcher: HTMLButtonElement,
  dialog: HTMLDialogElement,
  preview: HTMLDialogElement,
  groups: PieceGroup[],
) {
  const canvas = dialog.querySelector<HTMLCanvasElement>('[data-plate]')!;
  const editorStage = canvas.parentElement!;
  const exportStage = preview.querySelector<HTMLElement>('[data-export-stage]')!;

  const tray = dialog.querySelector<HTMLElement>('[data-tray]')!;
  const trayHint = dialog.querySelector<HTMLElement>('[data-tray-hint]')!;
  const unlockStatus = document.getElementById('stack-build-status');
  const status = dialog.querySelector<HTMLElement>('[data-status]')!;
  const undoButton = dialog.querySelector<HTMLButtonElement>('[data-undo]')!;
  const eraseButton = dialog.querySelector<HTMLButtonElement>('[data-erase]')!;
  const previewButton = dialog.querySelector<HTMLButtonElement>('[data-preview]')!;
  const previewLabel = dialog.querySelector<HTMLElement>('[data-preview-label]')!;
  const exportDownload = preview.querySelector<HTMLButtonElement>('[data-export-download]')!;
  const exportLabel = preview.querySelector<HTMLElement>('[data-export-label]')!;
  const exportStatus = preview.querySelector<HTMLElement>('[data-export-status]')!;
  const exportTop = preview.querySelector<HTMLButtonElement>('[data-export-top]')!;
  const topButton = dialog.querySelector<HTMLButtonElement>('[data-top]')!;
  const cameraHint = dialog.querySelector<HTMLElement>('[data-camera-hint]')!;
  const exportCameraHint = preview.querySelector<HTMLElement>('[data-export-camera-hint]')!;
  const plate: BuildPiece[][] = Array.from({ length: PLATE_SIZE ** 2 }, () => []);
  const history: Edit[] = [];
  const trayPieces = new Map<StackItem, TrayPiece>();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const touchInput = window.matchMedia('(hover: none) and (pointer: coarse)');
  let view: ReturnType<typeof createPlateView> | undefined;
  let buildChanged = true;
  let unlocked = 0;
  let selected: TrayPiece | undefined;
  let dragged: TrayPiece | undefined;
  let erasing = false;
  let preparingPreview = false;
  let downloading = false;
  let builderSession = 0;
  let previewSession = 0;
  let hoverCell: number | null = null;
  let keyboardCell = Math.floor(PLATE_SIZE / 2) * (PLATE_SIZE + 1);
  let frame = 0;
  let snap: { cell: number; started: number } | null = null;
  const pointers = new Set<number>();
  let placementPress: { id: number; x: number; y: number } | null = null;

  function setCameraHint(touch: boolean): void {
    const hint = touch
      ? 'Swipe to orbit · Pinch to zoom · Two fingers to pan'
      : 'Drag to orbit · Scroll to zoom · Right-drag to pan';
    cameraHint.textContent = hint;
    exportCameraHint.textContent = hint;
  }
  setCameraHint(touchInput.matches);
  touchInput.addEventListener('change', (event) => setCameraHint(event.matches));

  function queueDraw(): void {
    if (dialog.open && view && !frame) frame = requestAnimationFrame(draw);
  }

  function draw(time: number): void {
    frame = 0;
    if (!dialog.open || !view) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    view.resize(width, height);

    if (preview.open) {
      const moving = view.advance(time);
      exportTop.setAttribute('aria-pressed', String(view.isTopView()));
      view.render();
      if (moving) queueDraw();
      return;
    }

    let landing: { cell: number; lift: number } | undefined;
    const updateBuild = buildChanged || !!snap;
    if (snap) {
      const progress = Math.min(1, Math.max(0, (time - snap.started) / 190));
      if (progress < 1) landing = { cell: snap.cell, lift: 0.44 * (1 - progress) ** 2 };
      else snap = null;
    }
    if (updateBuild) {
      view.setBuild(plate, landing);
      buildChanged = false;
    }

    const moving = view.advance(time);
    const hovered = pointers.size || moving ? null : hoverCell ?? (canvas.matches(':focus-visible') ? keyboardCell : null);
    const piece = (dragged ?? selected)?.piece;
    view.setTarget(hovered === null || hovered === landing?.cell ? undefined : {
      cell: hovered, height: plate[hovered].length, piece, erase: erasing,
    });
    const topActive = String(view.isTopView());
    if (topButton.getAttribute('aria-pressed') !== topActive) topButton.setAttribute('aria-pressed', topActive);
    view.render();
    if (landing || moving) queueDraw();
  }

  function updateTools(): void {
    const empty = plate.every((stack) => !stack.length);
    undoButton.disabled = !history.length;
    eraseButton.disabled = empty;
    eraseButton.setAttribute('aria-pressed', String(erasing));
    previewButton.disabled = preparingPreview || empty;
    previewLabel.textContent = preparingPreview ? 'Preparing…' : 'Preview PNG';
    selected?.button.setAttribute('aria-pressed', String(!erasing));
  }

  function select(entry: TrayPiece): void {
    selected?.button.setAttribute('aria-pressed', 'false');
    selected = entry;
    erasing = false;
    status.textContent = `${entry.piece.name} selected.`;
    updateTools();
    queueDraw();
  }

  function getCell(event: MouseEvent): number | null {
    return view?.pick(event.clientX, event.clientY) ?? null;
  }

  function edit(cell: number, erase = erasing): void {
    const previous = plate[cell];
    if (erase) {
      const piece = previous.at(-1);
      if (!piece) return;
      plate[cell] = previous.slice(0, -1);
      snap = null;
      status.textContent = `${piece.name} removed.`;
      if (plate.every((stack) => !stack.length)) erasing = false;
    } else {
      const piece = selected?.piece;
      if (!piece) return;
      if (previous.length >= MAX_STACK) {
        status.textContent = `Up to ${MAX_STACK} cubes per square.`;
        return;
      }
      plate[cell] = [...previous, piece];
      snap = reducedMotion.matches ? null : { cell, started: performance.now() };
      status.textContent = `${piece.name} placed at level ${previous.length + 1}.`;
    }
    history.push({ cell, previous });
    keyboardCell = cell;
    buildChanged = true;
    updateTools();
    queueDraw();
  }

  function undo(): void {
    const change = history.pop();
    if (!change) return;
    plate[change.cell] = change.previous;
    buildChanged = true;
    if (plate.every((stack) => !stack.length)) erasing = false;
    snap = null;
    status.textContent = 'Last edit undone.';
    updateTools();
    queueDraw();
  }

  for (const group of groups) {
    const section = document.createElement('section');
    section.className = 'builder-part-group';
    section.hidden = true;
    const title = document.createElement('h3');
    title.textContent = group.label;
    const parts = document.createElement('div');
    parts.className = 'builder-parts';
    section.append(title, parts);
    tray.appendChild(section);

    for (const item of group.items) {
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.addEventListener('load', queueDraw);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'builder-part';
      button.draggable = true;
      button.hidden = true;
      button.title = item.name;
      button.style.setProperty('--part-color', `#${item.color.toString(16).padStart(6, '0')}`);
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', item.name);
      button.appendChild(image);
      parts.appendChild(button);

      const entry = { piece: { name: item.name, image, color: item.color }, button, group: section };
      trayPieces.set(item, entry);
      button.addEventListener('click', () => select(entry));
      button.addEventListener('dragstart', (event) => {
        if (!event.dataTransfer) return;
        dragged = entry;
        select(entry);
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData('text/plain', item.name);
      });
      button.addEventListener('dragend', () => {
        dragged = undefined;
        hoverCell = null;
        queueDraw();
      });
    }
  }

  launcher.addEventListener('click', () => {
    dialog.showModal();
    if (!view) {
      try {
        view = createPlateView(canvas, queueDraw);
      } catch {
        status.textContent = 'The 3D workspace couldn’t start. Check that WebGL is available.';
        return;
      }
    }
    selected?.button.focus({ preventScroll: true });
    queueDraw();
  });
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    builderSession++;
    if (preview.open) preview.close();
    hoverCell = null;
    snap = null;
    buildChanged = true;
    pointers.clear();
    placementPress = null;
  });
  undoButton.addEventListener('click', undo);
  eraseButton.addEventListener('click', () => {
    erasing = !erasing;
    status.textContent = erasing ? 'Choose a cube to remove.' : 'Place cubes on the plate.';
    updateTools();
    queueDraw();
  });
  dialog.querySelector('[data-rotate]')!.addEventListener('click', () => {
    clearHover();
    view?.orbit(Math.PI / 2, 0, reducedMotion.matches);
    status.textContent = 'Camera turned a quarter turn.';
  });
  topButton.addEventListener('click', () => {
    clearHover();
    view?.top(reducedMotion.matches);
    status.textContent = 'Overhead view.';
  });
  dialog.querySelector('[data-reset]')!.addEventListener('click', () => {
    clearHover();
    view?.reset(reducedMotion.matches);
    status.textContent = 'Camera reset.';
  });
  function restoreEditor(): void {
    if (canvas.parentElement !== exportStage) return;
    editorStage.prepend(canvas);
    canvas.setAttribute('aria-label', '3D build plate');
    canvas.setAttribute('aria-describedby', 'builder-keys');
    view?.endPreview();
    queueDraw();
  }

  for (const button of preview.querySelectorAll('[data-preview-close]')) {
    button.addEventListener('click', () => preview.close());
  }
  preview.addEventListener('close', () => {
    if (preview.open) return;
    restoreEditor();
    if (dialog.open) previewButton.focus({ preventScroll: true });
  });

  exportTop.addEventListener('click', () => view?.top(reducedMotion.matches));
  preview.querySelector('[data-export-fit]')!.addEventListener('click', () => view?.fitPreview(plate));

  previewButton.addEventListener('click', async () => {
    if (!view || preparingPreview) return;
    const session = builderSession;
    preparingPreview = true;
    updateTools();
    try {
      await Promise.allSettled([...new Set(plate.flat().map((piece) => piece.image))].map((image) => image.decode()));
      if (!dialog.open || session !== builderSession) return;
      snap = null;
      hoverCell = null;
      pointers.clear();
      placementPress = null;
      view.setBuild(plate);
      buildChanged = false;
      canvas.setAttribute('aria-label', 'Interactive PNG preview');
      canvas.setAttribute('aria-describedby', 'builder-export-keys');
      exportStage.prepend(canvas);
      view.beginPreview(plate);
      exportStatus.textContent = '';
      preview.showModal();
      previewSession++;
      queueDraw();
    } catch {
      restoreEditor();
      if (dialog.open && session === builderSession) status.textContent = 'Couldn’t open the PNG preview. Try again.';
    } finally {
      preparingPreview = false;
      updateTools();
    }
  });

  exportDownload.addEventListener('click', async () => {
    if (!view || !preview.open || downloading) return;
    const session = previewSession;
    downloading = true;
    exportDownload.disabled = true;
    exportLabel.textContent = 'Preparing…';
    exportStatus.textContent = '';
    try {
      const blob = await encodePng(view.snapshot());
      if (!preview.open || session !== previewSession) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'tech-stack-build.png';
      preview.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      if (preview.open && session === previewSession) exportStatus.textContent = 'Couldn’t create the PNG. Try again.';
    } finally {
      downloading = false;
      exportDownload.disabled = false;
      exportLabel.textContent = 'Download PNG';
    }
  });

  canvas.addEventListener('pointerdown', (event) => {
    setCameraHint(event.pointerType === 'touch');
    if (preview.open) return;
    pointers.add(event.pointerId);
    placementPress = pointers.size === 1 && event.isPrimary && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : null;
    clearHover();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (preview.open) return;
    if (placementPress?.id === event.pointerId && Math.hypot(event.clientX - placementPress.x, event.clientY - placementPress.y) > 5) {
      placementPress = null;
    }
    if (event.pointerType === 'touch' || pointers.size) return;
    hoverCell = getCell(event);
    queueDraw();
  });
  canvas.addEventListener('pointerup', (event) => {
    if (preview.open) return;
    pointers.delete(event.pointerId);
    if (placementPress?.id === event.pointerId) {
      if (Math.hypot(event.clientX - placementPress.x, event.clientY - placementPress.y) <= 5) {
        const cell = getCell(event);
        if (cell !== null) edit(cell);
      }
      placementPress = null;
    }
    queueDraw();
  });
  canvas.addEventListener('pointercancel', (event) => {
    if (preview.open) return;
    pointers.delete(event.pointerId);
    placementPress = null;
    clearHover();
  });
  function clearHover(): void {
    hoverCell = null;
    queueDraw();
  }
  canvas.addEventListener('pointerleave', clearHover);
  canvas.addEventListener('wheel', clearHover, { passive: true });
  canvas.addEventListener('dragleave', clearHover);
  canvas.addEventListener('dragover', (event) => {
    if (preview.open) {
      event.preventDefault();
      return;
    }
    if (!dragged) return;
    event.preventDefault();
    hoverCell = getCell(event);
    queueDraw();
  });
  canvas.addEventListener('drop', (event) => {
    if (preview.open) {
      event.preventDefault();
      return;
    }
    if (!dragged) return;
    event.preventDefault();
    const cell = getCell(event);
    if (cell !== null) edit(cell);
    dragged = undefined;
    clearHover();
  });
  canvas.addEventListener('focus', queueDraw);
  canvas.addEventListener('blur', queueDraw);
  canvas.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const move = KEY_MOVES[event.key];
    if (move) {
      event.preventDefault();
      if (preview.open || event.shiftKey) {
        clearHover();
        view?.orbit(move[0] * Math.PI / 12, move[1] * Math.PI / 12, reducedMotion.matches);
        return;
      }
      const col = Math.min(PLATE_SIZE - 1, Math.max(0, keyboardCell % PLATE_SIZE + move[0]));
      const row = Math.min(PLATE_SIZE - 1, Math.max(0, Math.floor(keyboardCell / PLATE_SIZE) + move[1]));
      keyboardCell = row * PLATE_SIZE + col;
      clearHover();
      status.textContent = `Column ${col + 1}, row ${row + 1}. ${plate[keyboardCell].length} cubes.`;
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      clearHover();
      view?.zoom(event.key === '-' ? 1.2 : 1 / 1.2, reducedMotion.matches);
    } else if (event.key === 'Enter' || event.key === ' ' || event.key === 'Delete' || event.key === 'Backspace') {
      if (preview.open) return;
      event.preventDefault();
      edit(keyboardCell, erasing || event.key === 'Delete' || event.key === 'Backspace');
    }
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'z' || (!event.metaKey && !event.ctrlKey) || event.shiftKey) return;
    event.preventDefault();
    undo();
  });
  new ResizeObserver(queueDraw).observe(canvas);
  updateTools();

  return (item: StackItem) => {
    const entry = trayPieces.get(item);
    if (!entry?.button.hidden) return;
    entry.piece.image.src = item.icon;
    entry.button.hidden = false;
    entry.group.hidden = false;
    unlocked++;
    trayHint.hidden = unlocked === trayPieces.size;
    if (launcher.hidden) {
      launcher.hidden = false;
      if (unlockStatus) unlockStatus.textContent = 'Build plate unlocked. Use the tech icons as bricks.';
    }
    if (!selected) select(entry);
  };
}
