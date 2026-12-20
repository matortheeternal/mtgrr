"""The machine a benchmark runs on: its hardware, which names it, and the
software it ran with, which a result records."""
import os
import platform
import re
import subprocess

import torch

NOT_SLUG = re.compile(r'[^a-z0-9]+')
NOISE = re.compile(r'\((?:R|TM)\)|\b(?:\d+-Core )?Processor\b|\bCPU\b', re.IGNORECASE)


def cpuinfo(field):
    with open('/proc/cpuinfo') as file:
        for line in file:
            name, _, value = line.partition(':')
            if name.strip() == field:
                return value.strip()
    return None


def memory_gb():
    with open('/proc/meminfo') as file:
        for line in file:
            if line.startswith('MemTotal:'):
                return round(int(line.split()[1]) / 1024 ** 2)
    return None


def nvidia_driver():
    try:
        found = subprocess.run(['nvidia-smi', '--query-gpu=driver_version', '--format=csv,noheader'],
                               capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError):
        return None
    return found.stdout.strip().split('\n')[0] or None


def gpu():
    if not torch.cuda.is_available():
        return None
    properties = torch.cuda.get_device_properties(0)
    return {'name': properties.name, 'memoryGB': round(properties.total_memory / 1024 ** 3)}


def hardware():
    """What the machine is made of; the same on every run."""
    cpu = NOISE.sub('', cpuinfo('model name') or platform.processor()).strip()
    cpu = re.sub(r'\s+', ' ', cpu)
    cores = cpuinfo('cpu cores')
    return {
        'cpu': cpu,
        'cores': int(cores) if cores else None,
        'threads': os.cpu_count(),
        'memoryGB': memory_gb(),
        'gpu': gpu(),
    }


def machine_id(found):
    """A name for the machine, from its CPU and GPU."""
    parts = [found['cpu']] + ([found['gpu']['name']] if found['gpu'] else [])
    return NOT_SLUG.sub('-', ' '.join(parts).lower()).strip('-')


def software():
    """What the run used; can change between runs on one machine."""
    try:
        import onnxruntime
        onnx_version = onnxruntime.__version__
    except ImportError:
        onnx_version = None
    try:
        release = platform.freedesktop_os_release()
    except OSError:
        release = {}
    return {
        'os': release.get('PRETTY_NAME', platform.system()),
        'kernel': platform.release(),
        'python': platform.python_version(),
        'torch': torch.__version__,
        'onnxruntime': onnx_version,
        'nvidiaDriver': nvidia_driver(),
    }
