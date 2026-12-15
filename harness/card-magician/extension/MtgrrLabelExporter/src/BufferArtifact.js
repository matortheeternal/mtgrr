export default class BufferArtifact extends ExportArtifact {
    constructor(buffer) {
        super();
        this.buffer = buffer;
    }

    async toBuffer() {
        return this.buffer;
    }
}
