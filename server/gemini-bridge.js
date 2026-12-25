// Gives agy the same console tools a Claude session has. agy takes only stdio MCP servers, and the tools
// live in this process, so each Gemini run opens a private pipe (random name and key) and agy starts
// server/gemini-mcp.js, which connects to it.
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const CHILD = fileURLToPath(new URL('./gemini-mcp.js', import.meta.url));

// makeServer() returns a fresh MCP server: one instance serves one connection.
export async function openConsoleBridge(makeServer) {
  const name = `luma-console-${randomBytes(16).toString('hex')}`;
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name.slice(0, 30)}.sock`);
  const key = randomBytes(24).toString('hex');
  const sockets = new Set();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    let transport = null;
    socket.on('close', () => { sockets.delete(socket); transport?.onclose?.(); });
    createInterface({ input: socket }).on('line', (line) => {
      if (!transport) {
        if (line !== key) return socket.destroy();
        transport = {
          async start() {},
          async send(message) { if (!socket.destroyed) socket.write(JSON.stringify(message) + '\n'); },
          async close() { socket.destroy(); },
        };
        // connect() sets its handlers before it first yields, so the next line already has somewhere to go.
        makeServer().connect(transport).catch((e) => { console.error('gemini console', e); socket.destroy(); });
        return;
      }
      try { transport.onmessage?.(JSON.parse(line)); } catch (e) { transport.onerror?.(e); }
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(address, resolve); });

  return {
    mcpServer: {
      name: 'console',
      command: process.execPath,
      args: [CHILD],
      env: [{ name: 'LUMA_PIPE', value: address }, { name: 'LUMA_PIPE_KEY', value: key }, { name: 'ELECTRON_RUN_AS_NODE', value: '1' }],
    },
    close() {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}
