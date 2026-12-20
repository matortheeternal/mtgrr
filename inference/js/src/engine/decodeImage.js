import sharp from 'sharp';

export async function decodeRgbImage(filePath) {
    const { data, info } = await sharp(filePath, { failOn: 'none' })
        .raw()
        .toBuffer({ resolveWithObject: true });

    const { width, height, channels } = info;
    if (channels === 3) {
        const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        return { data: view, width, height, channels: 3 };
    }

    const rgb = new Uint8Array(width * height * 3);
    if (channels === 4) {
        for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
            rgb[j] = data[i];
            rgb[j + 1] = data[i + 1];
            rgb[j + 2] = data[i + 2];
        }
        return { data: rgb, width, height, channels: 3 };
    }
    if (channels === 1 || channels === 2) {
        for (let i = 0, j = 0; i < data.length; i += channels, j += 3) {
            const v = data[i];
            rgb[j] = v;
            rgb[j + 1] = v;
            rgb[j + 2] = v;
        }
        return { data: rgb, width, height, channels: 3 };
    }
    throw new Error(`Unsupported channel count ${channels} in ${filePath}`);
}

export async function decodeGrayscaleImage(filePath) {
    const { data, info } = await sharp(filePath)
        .raw()
        .toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;
    if (channels === 1) {
        const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        return { data: view, width, height, channels: 1 };
    }
    const gray = new Uint8Array(width * height);
    for (let i = 0, j = 0; j < gray.length; i += channels, j++)
        gray[j] = data[i];
    return { data: gray, width, height, channels: 1 };
}
