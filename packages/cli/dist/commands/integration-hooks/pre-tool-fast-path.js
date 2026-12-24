/**
 * Pre-tool payloads that cannot change anything, so no repository state is read.
 *
 * The function is deliberately self-contained (no imports, no outer bindings):
 * the onefile launcher embeds its source and answers these calls without
 * extracting or loading the CLI. Anything it cannot prove harmless returns null
 * and takes the full check.
 */
export function classifyFastPathPreTool(payload) {
    const readOnlyTools = ['read', 'grep', 'glob', 'ls', 'list', 'search', 'view', 'open'];
    const shellTools = ['bash', 'shell', 'terminal', 'powershell'];
    const commandKeys = ['command', 'cmd', 'script', 'bash', 'shell_command'];
    const asRecord = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    const root = asRecord(payload);
    if (!root)
        return null;
    const toolName = root.tool_name ?? root.toolName;
    if (typeof toolName !== 'string')
        return null;
    const tool = toolName.trim().toLowerCase();
    const commands = [];
    for (const container of [root, asRecord(root.tool_input), asRecord(root.toolInput), asRecord(root.input), asRecord(root.arguments)]) {
        if (!container)
            continue;
        for (const key of commandKeys)
            if (container[key] !== undefined && container[key] !== '')
                commands.push(container[key]);
    }
    if (readOnlyTools.includes(tool))
        return commands.length === 0 ? 'read-only-tool' : null;
    if (!shellTools.includes(tool) || commands.length !== 1 || typeof commands[0] !== 'string')
        return null;
    // Allow list of characters: no quoting, escaping, chaining, pipes,
    // redirection, substitution, expansion, globbing or line breaks.
    const command = commands[0];
    if (!/^[A-Za-z0-9_./:=@%+,^~ -]+$/.test(command))
        return null;
    const [program, ...rest] = command.trim().split(/ +/);
    // Allow list of flags, matched whole: git accepts abbreviated long options,
    // so a deny list could be bypassed (for example --out=<file>).
    const flagsAllowed = (args, allowed) => args.every((arg) => !arg.startsWith('-') || allowed.test(arg));
    if (program === 'pwd')
        return rest.length === 0 ? 'look-only-command' : null;
    if (program === 'ls')
        return flagsAllowed(rest, /^-[lahAtrR1SF]+$/) ? 'look-only-command' : null;
    if (program === 'cat')
        return flagsAllowed(rest, /^-n$/) ? 'look-only-command' : null;
    if (program === 'head' || program === 'tail')
        return flagsAllowed(rest, /^(-n|-c|-\d+)$/) ? 'look-only-command' : null;
    if (program === 'wc')
        return flagsAllowed(rest, /^-[lwc]+$/) ? 'look-only-command' : null;
    if (program !== 'git' || !['status', 'log', 'diff', 'show'].includes(rest[0] ?? ''))
        return null;
    const gitFlags = /^(--|--short|-s|-sb|--porcelain|--branch|-b|--oneline|--stat|--shortstat|--numstat|--name-only|--name-status|--cached|--staged|--graph|--all|--decorate|--no-color|--abbrev-commit|-p|--patch|-\d+|-n|-u|-uno|--untracked-files=(no|all|normal)|--max-count=\d+|--(format|pretty|since)=[A-Za-z0-9%:._-]+)$/;
    return flagsAllowed(rest.slice(1), gitFlags) ? 'look-only-command' : null;
}
