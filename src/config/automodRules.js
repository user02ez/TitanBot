import {
    AutoModerationActionType,
    AutoModerationRuleEventType,
    AutoModerationRuleTriggerType,
} from 'discord.js';

// Rust regex, at most 10 patterns of 260 characters each.
export const DOXXING_PATTERNS = [
    // 555-123-4567, (555) 123 4567, +1 555.123.4567. Separators are required so that
    // Discord IDs and order numbers do not match.
    String.raw`(?:^|[^\d])(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)\s?|[2-9]\d{2}[\s.-])\d{3}[\s.-]\d{4}(?:[^\d]|$)`,
    // +44 20 7946 0958
    String.raw`(?:^|\s)\+\d{1,3}(?:[\s.-]\d{2,4}){2,4}(?:[^\d]|$)`,
    String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`,
    // 12 Oak Street, 1600 Pennsylvania Ave
    String.raw`(?i)\b\d{1,5}\s+(?:[a-z0-9.']+\s+){1,3}(?:street|st|avenue|ave|road|rd|lane|ln|boulevard|blvd|dr)\b`,
];

export const DOXXING_PHRASES = [
    'dox', 'doxx*', 'home address', 'lives at', 'real name is', 'phone number is', 'license plate',
];

/**
 * The three native Discord AutoMod rules. Spam is blocked before anyone sees it.
 * The doxxing rule only alerts staff and never removes a message.
 */
export function buildAutomodRules(alertChannelId) {
    const alert = { type: AutoModerationActionType.SendAlertMessage, metadata: { channel_id: alertChannelId } };
    const block = { type: AutoModerationActionType.BlockMessage };
    const rule = (name, trigger_type, trigger_metadata, actions) => ({
        name,
        event_type: AutoModerationRuleEventType.MessageSend,
        trigger_type,
        ...(trigger_metadata && { trigger_metadata }),
        actions,
        enabled: true,
    });

    return [
        rule('TitanBot: mention spam', AutoModerationRuleTriggerType.MentionSpam,
            { mention_total_limit: 5, mention_raid_protection_enabled: true }, [block, alert]),
        rule('TitanBot: spam', AutoModerationRuleTriggerType.Spam, null, [block, alert]),
        rule('TitanBot: possible doxxing', AutoModerationRuleTriggerType.Keyword,
            { keyword_filter: DOXXING_PHRASES, regex_patterns: DOXXING_PATTERNS }, [alert]),
    ];
}

// Discord allows only one rule of each of these types per server.
const SINGLE_RULE_TYPES = new Set([AutoModerationRuleTriggerType.MentionSpam, AutoModerationRuleTriggerType.Spam]);

/** Decide what to create, update or leave to the owner. Rules made by anyone else are never changed. */
export function planAutomodChanges(existing, wanted, botId) {
    return wanted.map((rule) => {
        const own = existing.find((entry) => entry.creator_id === botId && entry.name === rule.name && entry.trigger_type === rule.trigger_type);
        if (own) {
            return { action: 'update', id: own.id, rule };
        }
        const other = SINGLE_RULE_TYPES.has(rule.trigger_type)
            && existing.find((entry) => entry.trigger_type === rule.trigger_type);
        return other ? { action: 'conflict', existingName: other.name, rule } : { action: 'create', rule };
    });
}
