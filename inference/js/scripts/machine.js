import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const NOISE = /\((?:R|TM)\)|\b(?:\d+-Core )?Processor\b|\bCPU\b/gi;
const SPACES = /\s+/g;
const NOT_SLUG = /[^a-z0-9]+/g;
const EDGE_DASHES = /^-+|-+$/g;
const PRETTY_NAME = /^PRETTY_NAME="?([^"\n]*)"?$/m;

function run(command, args) {
    try {
        const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
        return execFileSync(command, args, options);
    } catch {
        return null;
    }
}

function physicalCores() {
    const found = run('lscpu', ['-p=core']);
    if (!found) return null;
    const cores = found.split('\n').filter(line => line && !line.startsWith('#'));
    return new Set(cores).size || null;
}

function nvidia(query) {
    const args = [`--query-gpu=${query}`, '--format=csv,noheader,nounits'];
    const found = run('nvidia-smi', args);
    return found ? found.trim().split('\n')[0].split(', ') : null;
}

function gpu() {
    const found = nvidia('name,memory.total');
    if (!found) return null;
    const [name, memoryMiB] = found;
    return { name, memoryGB: Math.round(Number(memoryMiB) / 1024) };
}

function osName() {
    try {
        return PRETTY_NAME.exec(fs.readFileSync('/etc/os-release', 'utf8'))?.[1];
    } catch {
        return os.type();
    }
}

/**
 * What the machine is made of; the same on every run. Matches
 * training/benchmarks/machine.py, so both name a machine alike.
 * @returns {object} The CPU, cores, threads, memory and GPU.
 */
export function hardware() {
    const model = os.cpus()[0]?.model ?? os.arch();
    return {
        cpu: model.replace(NOISE, '').replace(SPACES, ' ').trim(),
        cores: physicalCores(),
        threads: os.availableParallelism(),
        memoryGB: Math.round(os.totalmem() / 1024 ** 3),
        gpu: gpu()
    };
}

/**
 * A name for the machine, from its CPU and GPU.
 * @param {object} found - What hardware() returned.
 * @returns {string} The machine's name.
 */
export function machineId(found) {
    const parts = [found.cpu, ...found.gpu ? [found.gpu.name] : []];
    return parts.join(' ').toLowerCase().replace(NOT_SLUG, '-').replace(EDGE_DASHES, '');
}

/**
 * What the run used; can change between runs on one machine.
 * @param {object} versions - Package versions, by name.
 * @returns {object} The OS, kernel, Node and package versions, and GPU driver.
 */
export function software(versions) {
    return {
        os: osName(),
        kernel: os.release(),
        node: process.versions.node,
        ...versions,
        nvidiaDriver: nvidia('driver_version')?.[0] ?? null
    };
}
