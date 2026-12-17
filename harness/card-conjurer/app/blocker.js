// The browser's proxy, which refuses everything sent to it and records what
// was asked. Chromium sends every request that leaves the machine through its
// proxy (loopback ones, to the local server, go direct), so this is what keeps
// renders offline. Unlike request interception through DevTools, it costs the
// local requests nothing and never copies a request's body.
import http from 'node:http';

export default class Blocker {
    blocked = [];

    async start() {
        this.server = http.createServer((request, response) => {
            this.blocked.push(request.url);
            response.writeHead(403).end();
        });
        // HTTPS and WebSocket requests ask the proxy for a tunnel first.
        this.server.on('connect', (request, socket) => {
            this.blocked.push(`CONNECT ${request.url}`);
            socket.on('error', () => {});
            socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        });
        await new Promise(resolve => this.server.listen(0, '127.0.0.1', resolve));
        this.address = `127.0.0.1:${this.server.address().port}`;
        return this;
    }

    close() {
        this.server?.close();
        this.server?.closeAllConnections();
    }
}
