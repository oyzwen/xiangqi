import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  readonly configured: boolean;
  send(msg: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export class MailerNotConfiguredError extends Error {
  constructor() {
    super('服务端尚未配置邮箱发信（SMTP），请联系管理员配置');
  }
}

export function readSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;
  if (!host || !user || !pass) return null;
  const port = Number(env.SMTP_PORT || 465);
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE.toLowerCase() === 'true' : port === 465;
  const from = env.SMTP_FROM?.trim() || `文哥象棋 <${user}>`;
  return { host, port, secure, user, pass, from };
}

function stripCrlf(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeWord(value: string): string {
  const clean = stripCrlf(value);
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function extractAddress(from: string): string {
  const match = /<([^<>@\s]+@[^<>@\s]+)>/.exec(from);
  return stripCrlf(match ? match[1] : from);
}

function formatFromHeader(from: string): string {
  const clean = stripCrlf(from);
  const match = /^(.*?)<([^<>@\s]+@[^<>@\s]+)>$/.exec(clean);
  if (!match) return clean;
  const name = match[1].trim().replace(/^"|"$/g, '');
  const addr = match[2].trim();
  return name ? `${encodeMimeWord(name)} <${addr}>` : addr;
}

function wrapBase64(b64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join('\r\n');
}

interface SmtpResponse {
  code: number;
  lines: string[];
}

class SmtpConnection {
  private buffer = '';
  private queue: SmtpResponse[] = [];
  private waiter: { resolve: (r: SmtpResponse) => void; reject: (e: Error) => void } | null = null;
  private fatal: Error | null = null;
  private currentLines: string[] = [];

  constructor(private socket: net.Socket | tls.TLSSocket) {
    this.attach(socket);
  }

  private attach(sock: net.Socket | tls.TLSSocket) {
    sock.setTimeout(15_000);
    sock.on('data', (chunk: Buffer) => this.onData(chunk));
    sock.on('error', (err: Error) => this.fail(err));
    sock.on('timeout', () => this.fail(new Error('SMTP 连接超时')));
    sock.on('close', () => this.fail(new Error('SMTP 连接已关闭')));
  }

  upgradeToTls(servername: string): Promise<void> {
    const raw = this.socket;
    raw.removeAllListeners('data');
    raw.removeAllListeners('error');
    raw.removeAllListeners('timeout');
    raw.removeAllListeners('close');
    return new Promise((resolve, reject) => {
      const secured = tls.connect({ socket: raw, servername });
      secured.once('secureConnect', () => {
        this.socket = secured;
        this.attach(secured);
        resolve();
      });
      secured.once('error', reject);
    });
  }

  private onData(chunk: Buffer) {
    this.buffer += chunk.toString('utf8');
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      if (line.length < 3) continue;
      this.currentLines.push(line);
      if (line[3] === ' ' || line.length === 3) {
        const resp: SmtpResponse = { code: Number(line.slice(0, 3)), lines: this.currentLines };
        this.currentLines = [];
        if (this.waiter) {
          const w = this.waiter;
          this.waiter = null;
          w.resolve(resp);
        } else {
          this.queue.push(resp);
        }
      }
    }
  }

  private fail(err: Error) {
    if (this.fatal) return;
    this.fatal = err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(err);
    }
  }

  read(): Promise<SmtpResponse> {
    if (this.queue.length) return Promise.resolve(this.queue.shift()!);
    if (this.fatal) return Promise.reject(this.fatal);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  async command(line: string, expectedCodes: number[]): Promise<SmtpResponse> {
    await new Promise<void>((resolve, reject) => {
      this.socket.write(`${line}\r\n`, (err) => (err ? reject(err) : resolve()));
    });
    const resp = await this.read();
    if (!expectedCodes.includes(resp.code)) {
      throw new Error(`SMTP 错误 (${resp.code}): ${resp.lines.join(' ')}`);
    }
    return resp;
  }

  async sendData(payload: string): Promise<void> {
    // RFC 5321 dot-stuffing
    const stuffed = payload.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    await new Promise<void>((resolve, reject) => {
      this.socket.write(`${stuffed}\r\n.\r\n`, (err) => (err ? reject(err) : resolve()));
    });
    const resp = await this.read();
    if (resp.code !== 250) {
      throw new Error(`SMTP 发送正文失败 (${resp.code}): ${resp.lines.join(' ')}`);
    }
  }

  close() {
    this.socket.destroy();
  }
}

async function openSocket(config: SmtpConfig): Promise<net.Socket | tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const sock = config.secure
      ? tls.connect({ host: config.host, port: config.port, servername: config.host })
      : net.connect({ host: config.host, port: config.port });
    const event = config.secure ? 'secureConnect' : 'connect';
    sock.setTimeout(15_000);
    const onTimeout = () => {
      sock.destroy();
      reject(new Error('连接 SMTP 服务器超时'));
    };
    const onError = (err: Error) => {
      sock.off('timeout', onTimeout);
      reject(err);
    };
    sock.once('timeout', onTimeout);
    sock.once('error', onError);
    sock.once(event, () => {
      sock.off('timeout', onTimeout);
      sock.off('error', onError);
      resolve(sock);
    });
  });
}

async function sendViaSmtp(config: SmtpConfig, msg: MailMessage): Promise<void> {
  const socket = await openSocket(config);
  const conn = new SmtpConnection(socket);
  try {
    const greet = await conn.read();
    if (greet.code !== 220) throw new Error(`SMTP 握手失败 (${greet.code})`);
    const fromAddr = extractAddress(config.from);
    const ehloHost = fromAddr.split('@')[1] || 'localhost';
    let ehlo = await conn.command(`EHLO ${ehloHost}`, [250]);
    const caps = () => ehlo.lines.join('\n').toUpperCase();
    if (!config.secure && caps().includes('STARTTLS')) {
      await conn.command('STARTTLS', [220]);
      await conn.upgradeToTls(config.host);
      ehlo = await conn.command(`EHLO ${ehloHost}`, [250]);
    }
    if (caps().includes('AUTH') && caps().includes('PLAIN')) {
      const token = Buffer.from(`\0${config.user}\0${config.pass}`, 'utf8').toString('base64');
      await conn.command(`AUTH PLAIN ${token}`, [235]);
    } else {
      await conn.command('AUTH LOGIN', [334]);
      await conn.command(Buffer.from(config.user, 'utf8').toString('base64'), [334]);
      await conn.command(Buffer.from(config.pass, 'utf8').toString('base64'), [235]);
    }
    const toAddr = stripCrlf(msg.to);
    await conn.command(`MAIL FROM:<${fromAddr}>`, [250]);
    await conn.command(`RCPT TO:<${toAddr}>`, [250, 251]);
    await conn.command('DATA', [354]);
    const headers = [
      `From: ${formatFromHeader(config.from)}`,
      `To: <${toAddr}>`,
      `Subject: ${encodeMimeWord(msg.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${randomUUID()}@${ehloHost}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ].join('\r\n');
    const body = wrapBase64(Buffer.from(msg.text, 'utf8').toString('base64'));
    await conn.sendData(`${headers}\r\n\r\n${body}`);
    await conn.command('QUIT', [221]).catch(() => {});
  } finally {
    conn.close();
  }
}

export function createSmtpMailer(config: SmtpConfig | null): Mailer {
  if (!config) {
    return {
      configured: false,
      async send() {
        throw new MailerNotConfiguredError();
      },
    };
  }
  return {
    configured: true,
    send: (msg) => sendViaSmtp(config, msg),
  };
}
