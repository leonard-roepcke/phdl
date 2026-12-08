import { RangeSetBuilder, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { isLayoutLine } from '../schematic/saved-layout';

function hiddenRanges(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    if (!isLayoutLine(line.text)) continue;
    const from = number > 1 && doc.line(number - 1).text.trim() === '' ? doc.line(number - 1).from : line.from;
    builder.add(from, line.to, Decoration.replace({ block: true }));
  }
  return builder.finish();
}

const hiddenField = StateField.define<DecorationSet>({
  create: hiddenRanges,
  update: (value, transaction) => (transaction.docChanged ? hiddenRanges(transaction.state) : value),
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
});

export function hiddenLayoutLines(): Extension {
  return hiddenField;
}
