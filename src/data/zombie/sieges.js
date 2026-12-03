import { CONFIG } from '../../config.js';
import { ZOMBIE_ENTRIES } from './map.js';

const approaches = [
  'Three announced entries feed a steady attack.',
  'Two entries on the north side concentrate the horde. Expect deep corpse piles where it meets your walls.',
  'Three fronts approach from different directions.',
  'An opening attack from several directions is followed by a much heavier wave from the west.',
  'Two waves press the approaches. Expect the north and south fronts to come under renewed pressure.',
  'Dense rushes hit the eastern and southern approaches in quick succession.',
  'Repeated heavy waves threaten to overrun the western outer line. A smaller attack arrives later from the north and east.',
  'Two huge, dense waves strike different approaches in quick succession.',
  'Four fronts begin their assaults at once, using all eight entries.',
  'An attack from every side builds into dense rushes and a heavy second push in the east.',
];

const config = CONFIG.zombie;
export const SIEGES = config.encounters.map((encounter, index) => {
  const waves = encounter.waves.map(wave => ({
    seconds: config.spawnSeconds, groupSize: config.spawnGroupSize, groupWindow: config.spawnGroupWindow,
    ...wave, entries: wave.entries.map(i => ZOMBIE_ENTRIES[i]),
  }));
  const mix = { runner: 0, brute: 0, ...encounter.mix };
  const count = waves.reduce((sum, wave) => sum + wave.size, 0);
  return {
    entries: [...new Set(waves.flatMap(wave => wave.entries))], count,
    waves, mix, approach: approaches[index], announcement: encounterAnnouncement(approaches[index], mix, count),
  };
});

export function encounterAnnouncement(approach, mix, count) {
  const variants = [mix.runner * count >= 1 && 'runners', mix.brute * count >= 1 && 'brutes'].filter(Boolean);
  return variants.length ? `${approach} Expect ${variants.join(' and ')} among the shamblers.` : approach;
}
