import net from 'node:net';
import { spawn } from 'node:child_process';

// Windows Edge only listens on the Windows loopback, which WSL2 (NAT mode) cannot reach, and we
// refuse to bind the debug port to a non-loopback interface. Instead every TCP connection to
// 127.0.0.1:<port> inside WSL is piped over stdio through powershell.exe to 127.0.0.1:<port> on
// Windows. Nothing is exposed on any network interface.
// The local port must differ from the Windows one: WSL's localhost forwarding would otherwise claim the
// Windows-side port and Edge could no longer bind its debug port.
function bridgeScript(port) {
  return `
$ErrorActionPreference = 'Stop'
$c = New-Object System.Net.Sockets.TcpClient
try { $c.Connect('127.0.0.1', ${port}) } catch { [Console]::Error.WriteLine('connect failed'); exit 3 }
$c.NoDelay = $true
$n = $c.GetStream()
$i = [Console]::OpenStandardInput()
$o = [Console]::OpenStandardOutput()
$a = $n.CopyToAsync($o)
$b = $i.CopyToAsync($n)
[void][System.Threading.Tasks.Task]::WaitAny(@($a, $b))
$c.Close()
`;
}

export function bridgeCommand(port) {
  const encoded = Buffer.from(bridgeScript(port), 'utf16le').toString('base64');
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded]];
}

export async function startTunnel(remotePort) {
  const [cmd, args] = bridgeCommand(remotePort);
  const children = new Set();
  const server = net.createServer(socket => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    children.add(child);
    socket.pipe(child.stdin);
    child.stdout.pipe(socket);
    const done = () => {
      children.delete(child);
      socket.destroy();
      child.kill();
    };
    socket.on('close', done);
    socket.on('error', done);
    child.on('exit', done);
    child.stdin.on('error', () => {});
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    close() {
      server.close();
      for (const c of children) c.kill();
    },
  };
}
