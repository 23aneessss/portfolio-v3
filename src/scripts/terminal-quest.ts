import { PROJECTS } from '../data/projects';

export const HOME = '~';
export const PROJECTS_PATH = '~/projects';
export const VAULT_PATH = '~/vault';

const directories = [HOME, PROJECTS_PATH, '~/.notes', '~/lab', VAULT_PATH];
const storageKey = 'aness-terminal-flags-v1';

export const missions = [
  { title: 'The night shift', flag: 'FLAG{AFTER_HOURS}', hint: 'Some files stay off the regular directory listing.', command: 'ls -a ~' },
  { title: 'The invisible timer', flag: 'FLAG{FOCUS_LOCKED}', hint: 'The project field guide describes a Mac timer with an unusual home.', command: 'cat ~/projects/field-guide.txt' },
  { title: 'The lost signal', flag: 'FLAG{DOCK_ONLINE}', hint: 'The lab kept the receiver instructions and the original pager log.', command: 'cat ~/lab/readme.txt' },
] as const;

const files = new Map<string, string>([
  ['~/readme.txt', [
    'Hi, I’m Aness. I build full-stack apps and software for phones and Macs.',
    'Start in ~/projects to look around, or run mission to open the night shift log.',
  ].join('\n')],
  ['~/projects/readme.txt', [
    'This directory holds the projects in my portfolio.',
    'Use inspect <project> for a quick look, or cat <project> to open its full page.',
    'The field guide is in field-guide.txt.',
  ].join('\n')],
  ['~/projects/field-guide.txt', [
    'Find the Mac timer that opens its controls on hover and runs without a Dock icon.',
    'Inspect the project to read its build stamp.',
    '',
    'Join the mode and access values, in that order, with an underscore inside FLAG{…}.',
  ].join('\n')],
  ['~/.notes/readme.txt', [
    'Only one run passed. Its draft and handoff labels, in that order, form the flag.',
    'The results are in runs.log. The labels are in shift.log.',
    '',
    'Join the two labels with an underscore inside FLAG{…}.',
  ].join('\n')],
  ['~/.notes/runs.log', [
    '23:44  frost  failed',
    '23:52  iris   passed',
    '23:59  moss   cancelled',
  ].join('\n')],
  ['~/.notes/shift.log', [
    '23:41  frost  draft    early',
    '23:43  frost  handoff  draft',
    '23:46  iris   draft    after',
    '23:47  moss   draft    still',
    '23:48  iris   handoff  hours',
    '23:53  moss   handoff  pending',
  ].join('\n')],
  ['~/lab/readme.txt', [
    'The pager log arrived out of order. Start with the entries the receiver acknowledged (ACK).',
    'Read those call signs from earliest to latest and take their first letters.',
    'Send the four-letter word with tune <word>.',
    '',
    'The recording is in ~/lab/pager.log.',
  ].join('\n')],
  ['~/lab/pager.log', [
    '23:46  Kettle  ACK',
    '23:42  Loom    DROPPED',
    '23:41  Draft   ACK',
    '23:45  Canvas  ACK',
    '23:44  Aster   QUEUED',
    '23:43  Orbit   ACK',
  ].join('\n')],
  ['~/vault/readme.txt', [
    'You found everything from the night shift.',
    '',
    'The quiet corners of this portfolio are built around gestures. The terminal rewards',
    'a little curiosity. The Tech Stack starts with the same idea and turns it into a toy.',
    '',
    'Read blueprints.txt for a few more places to look.',
  ].join('\n')],
  ['~/vault/blueprints.txt', [
    'TECH STACK  Let the icons drop. The fallen pieces unlock the Build Plate.',
    '            Rescue one icon from each folder before it lands to find another surprise.',
    '',
    'CONTACT     Try holding an icon. The home screen has a second mode.',
    '',
    'ABOUT       The [citation needed] labels have a few things to say.',
  ].join('\n')],
]);

export interface TerminalEntry {
  name: string;
  path: string;
  kind: 'directory' | 'file' | 'project';
}

export function resolveTerminalPath(cwd: string, input: string): string {
  const target = input.toLowerCase().replace(/^\/home\/visitor(?=\/|$)/, HOME);
  const absolute = target === HOME || target.startsWith('~/') || target.startsWith('/');
  const segments = absolute ? [] : cwd.slice(2).split('/').filter(Boolean);
  for (const part of (absolute ? target.replace(/^~?\/+|^~$/, '') : target).split('/')) {
    if (part === '..') segments.pop();
    else if (part && part !== '.') segments.push(part);
  }
  return [HOME, ...segments].join('/');
}

export function isTerminalDirectory(path: string): boolean {
  return directories.includes(path);
}

export function readTerminalFile(path: string): string | undefined {
  return files.get(path);
}

export function terminalEntries(directory: string, hidden = false): TerminalEntry[] {
  const prefix = directory + '/';
  const entries: TerminalEntry[] = [];
  const add = (path: string, kind: TerminalEntry['kind']) => {
    if (!path.startsWith(prefix)) return;
    const name = path.slice(prefix.length);
    if (name.includes('/') || (!hidden && name.startsWith('.'))) return;
    entries.push({ name, path, kind });
  };
  for (const path of directories) add(path, 'directory');
  for (const path of files.keys()) add(path, 'file');
  if (directory === PROJECTS_PATH) for (const project of PROJECTS) add(prefix + project.slug, 'project');
  return entries;
}

export function loadFlags(): Set<string> {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(saved)) return new Set(missions.map(({ flag }) => flag).filter((flag) => saved.includes(flag)));
  } catch {
    // The quest still works for this visit if browser storage is unavailable.
  }
  return new Set();
}

export function saveFlags(flags: Set<string>): void {
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify([...flags]));
  } catch {
    // Keep the in-memory progress.
  }
}
