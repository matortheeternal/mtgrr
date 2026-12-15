// Builds the answer keys for a rendered batch from the card YAML files it
// rendered and the labels Card Magician exported.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { answerKey } from './answerKey.js';

export const ANSWERS_FILE = 'answers.jsonl';

async function readJson(file) {
    return JSON.parse(await readFile(file, 'utf8'));
}

/**
 * @param {object} options
 * @param {string} options.batchDirectory
 * @param {string} options.outputDirectory - Where the labels were exported.
 * @param {object[]} options.cards - The batch manifest's cards.
 * @param {object} options.manaScribe
 * @returns {Promise<object[]>} one answer key per exported face image.
 */
export async function answerKeys({ batchDirectory, outputDirectory, cards, manaScribe }) {
    const keys = [];
    for (const card of cards) {
        if (!card.faces.length) continue;
        const yamlFile = path.join(batchDirectory, 'project', 'cards', `${card.baseName}.yml`);
        const cardData = YAML.parse(await readFile(yamlFile, 'utf8'));
        for (const face of card.faces) {
            const label = await readJson(path.join(outputDirectory, face.label));
            keys.push(answerKey({
                label, card: cardData, design: { id: card.designId, layout: card.layout }, manaScribe
            }));
        }
    }
    return keys;
}

/** Rebuilds the keys of a batch that was rendered earlier. */
export async function batchAnswers(batchDirectory, manaScribe) {
    const batch = await readJson(path.join(batchDirectory, 'batch.json'));
    return answerKeys({
        batchDirectory,
        outputDirectory: path.join(batchDirectory, batch.outputDirectory),
        cards: batch.cards,
        manaScribe
    });
}

export async function writeAnswers(batchDirectory, keys) {
    const lines = keys.map(key => JSON.stringify(key)).join('\n');
    await writeFile(path.join(batchDirectory, ANSWERS_FILE), lines ? `${lines}\n` : '');
}
