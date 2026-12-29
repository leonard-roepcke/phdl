import { el, icon } from '../util/dom';
import { ICONS, LOGO_MARK } from './icons';
import { createModal, type Modal } from './modal';
import type { Experience } from '../app/experience';

const CHOICES: { level: Experience; markup: string; title: string; text: string }[] = [
  { level: 'beginner', markup: ICONS.spark, title: 'I\'m new to this', text: 'Start with one gate. End with a computer.' },
  { level: 'normal', markup: ICONS.chip, title: 'I know logic gates', text: 'Build what you want. Puzzles if you like.' },
  { level: 'pro', markup: ICONS.code, title: 'I write HDL', text: 'Code, waveform and every control.' },
];

export function createWelcome(onChoose: (level: Experience) => void): Modal {
  const choose = (level: Experience) => {
    modal.close();
    onChoose(level);
  };
  const modal = createModal('welcome-card', [
    el('div', { class: 'welcome-brand' }, [el('span', { class: 'logo-mark', html: LOGO_MARK }), el('span', { text: 'phdl' })]),
    el('h1', { text: 'What do you know already?' }),
    el('div', { class: 'welcome-choices' }, CHOICES.map(({ level, markup, title, text }) =>
      el('button', { class: 'welcome-choice', attrs: { 'data-level': level }, on: { click: () => choose(level) } }, [
        icon(markup),
        el('strong', { text: title }),
        el('span', { text }),
      ]))),
    el('p', { class: 'welcome-foot', text: 'You can change this in Settings.' }),
  ]);
  return modal;
}
