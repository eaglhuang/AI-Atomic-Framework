import { defineCommandSpec } from '../shared.js';
import { commonCwdOption, commonHelpOption, commonJsonOption, commonPrettyOption } from './_common.js';
export default defineCommandSpec({
    name: 'resource-lock',
    summary: 'Serialize heavy machine-wide work (for example full test runs) behind a named cross-process lock.',
    positional: [{ name: 'action', summary: 'acquire | release | status | wait | run -- <cmd>', required: true }],
    options: [
        commonCwdOption,
        { flag: '--name', value: 'lock', summary: 'Lock name, for example heavy.' },
        { flag: '--actor', value: 'id', summary: 'Owner identity (defaults to ATM_ACTOR_ID).' },
        { flag: '--ttl-seconds', value: 'n', summary: 'Heartbeat lease; the lock is stale once it elapses without a heartbeat (default 600).' },
        { flag: '--timeout', value: 'seconds', summary: 'Wait up to this long; a busy lock then returns a queue ticket with position and estimate.' },
        { flag: '--force', summary: 'release only: release a lock owned by another actor (owner approval required).' },
        commonJsonOption,
        commonPrettyOption,
        commonHelpOption
    ],
    examples: [
        'node atm.mjs resource-lock run --name heavy --actor <actor> --timeout 1800 -- npm run validate:full',
        'node atm.mjs resource-lock status --name heavy --json'
    ]
});
