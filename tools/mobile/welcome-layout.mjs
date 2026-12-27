// Run by .argent/e2e/welcome-landscape-ios.yaml: the welcome headline must not overlap the drawn controller or the button.
import { argentTool } from './common.mjs';

const { description } = argentTool('describe', { udid: process.env.ARGENT_DEVICE_ID, raw: true });
const frame = id => {
  const line = description.split('\n').find(l => l.includes(id));
  const box = line?.match(/\(([\d.]+), ?([\d.]+), ?([\d.]+), ?([\d.]+)\)/);
  if (!box) throw new Error(`No frame for ${id}:\n${description}`);
  const [x, y, w, h] = box.slice(1).map(Number);
  return { left: x, top: y, right: x + w, bottom: y + h };
};
// By its words: the iOS tree this reads has no id for headings.
const text = frame('Eyes on the game.'), art = frame('welcome-art'), button = frame('welcome-start');
console.log(JSON.stringify({ text, art, button }));
for (const [name, box] of [['controller drawing', art], ['setup button', button]]) {
  if (text.right > box.left && box.right > text.left && text.bottom > box.top && box.bottom > text.top) {
    throw new Error(`The welcome headline overlaps the ${name}.`);
  }
}
