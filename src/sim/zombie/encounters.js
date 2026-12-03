import { CONFIG } from '../../config.js';
import { SIEGES, encounterAnnouncement } from '../../data/zombie/sieges.js';
import { createRng, random } from '../rng.js';
import { endlessSieges } from './progression.js';

export function encounterAt(index, seed = CONFIG.seed) {
  const endless = endlessSieges(index);
  if (!endless) return SIEGES[index - 1];

  const rotation = Math.floor(random(createRng(seed)) * SIEGES.length);
  const pattern = SIEGES[(rotation + endless - 1) % SIEGES.length];
  const { maxHorde, endless: { maxRunnerShare, maxBruteShare } } = CONFIG.zombie;
  const mixRng = createRng(seed + endless);
  const mix = { runner: random(mixRng) * maxRunnerShare, brute: random(mixRng) * maxBruteShare };
  let allocated = 0, original = 0;
  const waves = pattern.waves.map(wave => {
    original += wave.size;
    const through = Math.round(maxHorde * original / pattern.count);
    const size = through - allocated;
    allocated = through;
    return { ...wave, size };
  });
  return {
    ...pattern, count: maxHorde, waves, mix,
    announcement: encounterAnnouncement(pattern.approach, mix, maxHorde),
  };
}

export function spawnSchedule(encounter, seed) {
  const schedule = [];
  for (const { start, seconds, entries, size, groupSize, groupWindow } of encounter.waves) {
    const groups = Math.ceil(size / groupSize);
    for (let i = 0; i < size; i++) {
      const group = Math.floor(i / groupSize);
      const t = start + (group + (i % groupSize) / groupSize * groupWindow) * seconds / groups;
      schedule.push({ t, ...entries[group % entries.length] });
    }
  }
  schedule.sort((a, b) => a.t - b.t);

  const { runner, brute } = encounter.mix;
  const runners = Math.floor(runner * schedule.length), brutes = Math.floor(brute * schedule.length);
  const kinds = Array(schedule.length).fill('shambler');
  kinds.fill('runner', 0, runners).fill('brute', runners, runners + brutes);
  if (runners || brutes) {
    const rng = createRng(seed);
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(random(rng) * (i + 1));
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }
  }
  for (let i = 0; i < schedule.length; i++) schedule[i].kind = kinds[i];
  return schedule;
}

export function zombieHpMultiplier(index) {
  const { hpPerSiege, maxHpBonus } = CONFIG.zombie.endless;
  return 1 + Math.min(maxHpBonus, endlessSieges(index) * hpPerSiege);
}
