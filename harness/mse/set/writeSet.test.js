import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setFile } from './writeSet.js';

test('writes cards in MSE\'s format, with multi-line values and card styling indented', () => {
    const text = setFile([{
        stylesheet: 'm15-saga', styling: { chapter_textboxes: 'two' }, notes: 'Saga 1234',
        fields: { name: 'Saga', level_1_text: 'One\nTwo', sub_type: '' }
    }], { stylesheet: 'm15-saga', versions: { game: '2026-09-06', 'm15-saga': '2026-09-01' } });
    assert.equal(text, '﻿' + [
        'mse_version: 2.6.0',
        'game: magic',
        'game_version: 2026-09-06',
        'stylesheet: m15-saga',
        'stylesheet_version: 2026-09-01',
        'set_info:',
        '\tautomatic_reminder_text:',
        'card:',
        '\tstylesheet: m15-saga',
        '\tstylesheet_version: 2026-09-01',
        '\thas_styling: true',
        '\tstyling_data:',
        '\t\tchapter_textboxes: two',
        '\tnotes: Saga 1234',
        '\tname: Saga',
        '\tlevel_1_text:',
        '\t\tOne',
        '\t\tTwo',
        '\tsub_type:',
        ''
    ].join('\n'));
});
