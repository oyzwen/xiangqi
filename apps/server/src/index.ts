import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createApp } from './app';
import { createDb, migrate } from './db';
import { createSmtpMailer, readSmtpConfig } from './mailer';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
let secret = process.env.JWT_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === 'production') {
    console.error('生产环境必须设置 JWT_SECRET');
    process.exit(1);
  }
  // 开发环境：密钥持久化到本地文件，重启服务后登录仍然有效
  const file = '.dev-jwt-secret';
  if (existsSync(file)) secret = readFileSync(file, 'utf8').trim();
  else {
    secret = randomBytes(32).toString('hex');
    writeFileSync(file, secret, { mode: 0o600 });
  }
  console.warn(`未设置 JWT_SECRET，使用开发密钥文件 ${file}`);
}
const corsOrigin = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) : true;

const db = createDb();
await migrate(db);
const smtp = readSmtpConfig();
if (!smtp) console.warn('未配置 SMTP_HOST / SMTP_USER / SMTP_PASS，邮箱验证码功能将暂不可用');
const server = await createApp({ db, jwtSecret: secret, corsOrigin, logger: true, mailer: createSmtpMailer(smtp) });
await server.app.listen({ port, host });

const shutdown = async () => {
  await server.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
