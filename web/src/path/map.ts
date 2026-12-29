import { el, icon } from '../util/dom';
import { ICONS } from '../ui/icons';
import { closeButton, createModal, type Modal } from '../ui/modal';
import { LEVELS } from './levels';

export interface PathMap {
  modal: Modal;
  show(solved: string[], current: string): void;
}

export function createMap(onPick: (chip: string) => void): PathMap {
  const list = el('div', { class: 'path-map' });
  const modal = createModal('path-map-card', [
    el('header', { class: 'modal-head' }, [
      el('div', { class: 'modal-title' }, [icon(ICONS.spark), el('span', { text: 'From NAND to computer' })]),
      closeButton(() => modal.close()),
    ]),
    list,
  ]);
  return {
    modal,
    show(solved, current) {
      list.replaceChildren(...LEVELS.map((level, i) => {
        const done = solved.includes(level.chip);
        return el('button', {
          class: `path-stop${done ? ' is-done' : ''}${level.chip === current ? ' is-current' : ''}`,
          attrs: { 'data-chip': level.chip, ...(level.chip === current ? { 'aria-current': 'step' } : {}) },
          on: { click: () => { modal.close(); onPick(level.chip); } },
        }, [
          el('span', { class: 'path-number' }, [done ? icon(ICONS.check) : String(i + 1)]),
          el('span', { text: level.title }),
          el('code', { text: level.chip }),
        ]);
      }));
      modal.open();
    },
  };
}
