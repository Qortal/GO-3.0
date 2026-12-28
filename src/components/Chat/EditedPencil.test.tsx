import { describe, expect, it } from 'vitest';
import { editMoments } from './EditedPencil';
import { editedItemFields, mergeEditTimes } from './editTimes';
import { formatMessageDetailMoment } from './messageDetailMoment';

describe('mergeEditTimes', () => {
  it('puts times from the history and from live edits together, each once', () => {
    expect(mergeEditTimes([30, 10], undefined, 20, [10], 30)).toEqual([
      10, 20, 30,
    ]);
  });

  it('leaves out what is no time', () => {
    expect(mergeEditTimes(null, 'x', 0, -1, NaN, undefined, [])).toEqual([]);
  });
});

describe('editedItemFields', () => {
  it('marks only a message with edit times', () => {
    expect(editedItemFields({ editTimestamps: [20, 10] })).toEqual({
      editTimestamp: 20,
      editTimestamps: [10, 20],
      isEdit: true,
    });
    expect(editedItemFields({})).toEqual({});
    expect(editedItemFields({ editTimestamps: [] })).toEqual({});
  });
});

describe('editMoments', () => {
  it('shows the ten newest of many', () => {
    const times = Array.from(
      { length: 12 },
      (_, index) => 1_800_000_000_000 + index * 60_000
    );
    const moments = editMoments(times);
    expect(moments).toHaveLength(11);
    expect(moments[0]).toBe(formatMessageDetailMoment(times[11]));
    expect(moments[10]).toBe('…');
  });

  it('names a minute with several edits once', () => {
    const minute = 1_800_000_000_000;
    expect(editMoments([minute, minute + 60_000, minute + 65_000])).toEqual([
      formatMessageDetailMoment(minute + 60_000),
      formatMessageDetailMoment(minute),
    ]);
  });
});
