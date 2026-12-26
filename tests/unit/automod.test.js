import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutoModerationActionType, AutoModerationRuleTriggerType } from 'discord.js';
import { setUpAutomod } from '../../src/services/automodSetup.js';
import { buildAutomodRules, DOXXING_PATTERNS, DOXXING_PHRASES, planAutomodChanges } from '../../src/config/automodRules.js';

const CHANNEL = '400000000000000080';
const GUILD = '200000000000000080';
const BOT = '100000000000000080';
const rules = buildAutomodRules(CHANNEL);
// JavaScript has no inline (?i), so turn it into the equivalent flag.
const patterns = DOXXING_PATTERNS.map((source) => source.startsWith('(?i)')
    ? new RegExp(source.slice(4), 'i')
    : new RegExp(source));
const isFlagged = (text) => patterns.some((pattern) => pattern.test(text));

test('every AutoMod rule alerts the staff channel, and only the spam rules block', () => {
    for (const { actions } of rules) {
        assert.equal(actions.find(({ type }) => type === AutoModerationActionType.SendAlertMessage).metadata.channel_id, CHANNEL);
    }
    const blocking = rules.filter(({ actions }) => actions.some(({ type }) => type === AutoModerationActionType.BlockMessage));
    assert.deepEqual(blocking.map(({ trigger_type }) => trigger_type),
        [AutoModerationRuleTriggerType.MentionSpam, AutoModerationRuleTriggerType.Spam]);
});

test('the watchlist stays within the limits Discord accepts', () => {
    assert.ok(DOXXING_PATTERNS.length <= 10 && DOXXING_PATTERNS.every((source) => source.length <= 260));
    assert.ok(DOXXING_PHRASES.every((phrase) => phrase.length <= 60));
});

test('the watchlist flags phone numbers, emails and street addresses', () => {
    for (const text of [
        'call 555-123-4567', '(555) 123 4567', 'his cell is +1 555.123.4567 lol', '+44 20 7946 0958',
        'mail john.doe@example.co.uk', '12 Oak Street', 'he is at 1600 Pennsylvania ave now',
    ]) assert.ok(isFlagged(text), text);
});

test('the watchlist ignores ordinary chat, IDs and prices', () => {
    for (const text of [
        '300000000000000080', 'BTC hit 104,250.55 today', 'patch 1.2.3 is out', 'raid at 7:30, need 5 more people',
        'I waited 5 hours in court', 'see https://example.com/2026/12/26/story', '@here gg', 'that took 10 minutes',
    ]) assert.ok(!isFlagged(text), text);
});

test('setup creates missing rules, updates its own and never touches yours', () => {
    const [mention, spam, doxxing] = rules;
    assert.deepEqual(planAutomodChanges([], rules, BOT).map(({ action }) => action), ['create', 'create', 'create']);
    const plan = planAutomodChanges([
        { id: '1', name: mention.name, trigger_type: mention.trigger_type, creator_id: BOT },
        { id: '2', name: 'My spam rule', trigger_type: spam.trigger_type },
        { id: '3', name: 'My words', trigger_type: doxxing.trigger_type },
        { id: '4', name: doxxing.name, trigger_type: doxxing.trigger_type, creator_id: 'someone else' },
    ], rules, BOT);
    assert.deepEqual(plan.map(({ action }) => action), ['update', 'conflict', 'create']);
    assert.equal(plan[0].id, '1');
    assert.equal(plan[1].existingName, 'My spam rule');
});

const missingPermissions = () => Object.assign(new Error('Missing Permissions'), { code: 50013 });

/** Answers like Discord and keeps the rules that exist. failOn picks a call to refuse. */
function fakeRest({ failOn = () => null } = {}) {
    const stored = new Map();
    const writes = [];
    const call = (method, answer) => async (route, { body } = {}) => {
        const error = failOn({ method, route, body });
        if (error) throw error;
        if (method !== 'get') writes.push(method);
        return answer(route, body);
    };
    return {
        stored, writes,
        get: call('get', (route) => {
            if (route.startsWith('/channels/')) return { id: CHANNEL, guild_id: GUILD, name: 'staff-queue' };
            if (route.startsWith('/users/')) return { id: BOT };
            return [...stored.values()];
        }),
        post: call('post', (_route, body) => {
            const rule = { ...body, id: String(stored.size + 1), creator_id: BOT };
            stored.set(rule.id, rule);
            return rule;
        }),
        patch: call('patch', () => ({})),
        delete: call('delete', (route) => { stored.delete(route.split('/').at(-1)); }),
    };
}

const setUp = (rest, apply = true) => setUpAutomod({ rest, guildId: GUILD, channelId: CHANNEL, apply, log: () => {} });

test('setup creates the three rules once, and a second run only updates them', async () => {
    const rest = fakeRest();
    assert.equal(await setUp(rest, false), true);
    assert.deepEqual(rest.writes, []);
    await setUp(rest);
    await setUp(rest);
    assert.deepEqual(rest.writes, ['post', 'post', 'post', 'patch', 'patch', 'patch']);
    for (const { actions } of rest.stored.values()) assert.ok(actions.some(({ metadata }) => metadata?.channel_id === CHANNEL));
});

test('without Manage Server the setup says so and changes nothing', async () => {
    const rest = fakeRest({ failOn: ({ route }) => (route.includes('auto-moderation') ? missingPermissions() : null) });
    await assert.rejects(setUp(rest), /needs the Manage Server permission/);
    assert.deepEqual(rest.writes, []);
});

test('if one rule is refused, the rules created before it are removed again', async () => {
    const rest = fakeRest({ failOn: ({ method, body }) => (method === 'post' && body.name === rules[2].name ? missingPermissions() : null) });
    await assert.rejects(setUp(rest), /Manage Server/);
    assert.equal(rest.stored.size, 0);
});

test('a staff channel in another server is refused before anything is changed', async () => {
    const rest = fakeRest();
    await assert.rejects(setUpAutomod({ rest, guildId: '1', channelId: CHANNEL, apply: true, log: () => {} }), /is not in the server/);
    assert.deepEqual(rest.writes, []);
});
