import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { getInvalidModeratorIds, getModeratorIds } from '../../src/config/staff.js';
import { mentionStaff } from '../../src/services/staffQueue.js';

afterEach(() => { delete process.env.MODERATOR_IDS; });

test('only real Discord IDs are mentioned, and the owner always is', () => {
    process.env.MODERATOR_IDS = '300000000000000001, someone,,<@300000000000000002>, 300000000000000003 ';
    assert.deepEqual(getModeratorIds(), ['300000000000000001', '300000000000000003']);
    assert.deepEqual(getInvalidModeratorIds(), ['someone', '<@300000000000000002>']);
    assert.deepEqual(mentionStaff({ ownerId: '300000000000000009' }, 'x').allowedMentions,
        { parse: [], users: ['300000000000000009', '300000000000000001', '300000000000000003'] });
});
