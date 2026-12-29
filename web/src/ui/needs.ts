import { has, type Experience, type Feature } from '../app/experience';

export function showNeeded(root: HTMLElement, experience: Experience): void {
  root.querySelectorAll<HTMLElement>('[data-needs]').forEach((element) => {
    element.hidden = !has(experience, element.dataset.needs as Feature);
  });
}
