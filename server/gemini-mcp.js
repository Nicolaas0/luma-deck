// Started by agy as the "console" MCP server of one Gemini session. It only carries bytes between agy and
// the deck: the tools run inside the deck (server/gemini-bridge.js, server/console-tools.js).
import net from 'node:net';

const { LUMA_PIPE, LUMA_PIPE_KEY } = process.env;
const socket = net.connect(LUMA_PIPE, () => {
  socket.write(`${LUMA_PIPE_KEY}\n`);
  process.stdin.pipe(socket);
});
socket.pipe(process.stdout);
socket.on('error', (e) => { process.stderr.write(`Luma console: ${e.message}\n`); process.exit(1); });
socket.on('close', () => process.exit(0));
process.stdin.on('end', () => socket.end());
