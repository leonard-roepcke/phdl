import { el, icon } from '../util/dom';
import { ICONS } from './icons';
import { createModal, type Modal } from './modal';
import type { Experience } from '../app/experience';

const CHOICES: [Experience, string, string][] = [
  ['beginner', ICONS.spark, 'I\'m new'],
  ['normal', ICONS.chip, 'I know logic gates'],
  ['pro', ICONS.code, 'Pro'],
];

export function createWelcome(onChoose: (level: Experience) => void): Modal {
  const choose = (level: Experience) => {
    modal.close();
    onChoose(level);
  };
  const modal = createModal('welcome-card', CHOICES.map(([level, markup, label]) =>
    el('button', { class: 'welcome-choice', attrs: { 'data-level': level }, on: { click: () => choose(level) } }, [icon(markup), el('span', { text: label })])));
  modal.root.firstElementChild?.setAttribute('aria-label', 'What do you know?');
  return modal;
}
