// CPU time used by a process group (Linux only): the sum of user and system
// time of every live process in the group, from /proc. Returns null where
// /proc is unavailable.
import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';

const TICKS_PER_SECOND = 100;

async function processStat(pid) {
    try {
        const text = await readFile(`/proc/${pid}/stat`, 'utf8');
        // The command name (field 2) may contain spaces; fields after it are fixed.
        const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
        return { pgrp: Number(fields[2]), ticks: Number(fields[11]) + Number(fields[12]) };
    } catch {
        return null;
    }
}

export async function groupCpuSeconds(pgid) {
    if (os.platform() !== 'linux') return null;
    const entries = await readdir('/proc').catch(() => null);
    if (!entries) return null;
    let ticks = 0;
    for (const entry of entries) {
        if (!/^\d+$/.test(entry)) continue;
        const stat = await processStat(entry);
        if (stat?.pgrp === pgid) ticks += stat.ticks;
    }
    return ticks / TICKS_PER_SECOND;
}
