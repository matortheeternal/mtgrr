const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/**
 * Polls `check` until it returns a truthy value, then returns that value.
 * `check` may throw to abort waiting early.
 */
export async function waitFor(check, label, { timeoutMs = 30000, intervalMs = 100 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await pause(intervalMs);
    }
    throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
}
