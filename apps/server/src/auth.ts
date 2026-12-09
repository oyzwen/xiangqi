import { hash, verify } from '@node-rs/argon2';
import jwt from 'jsonwebtoken';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { PublicUser, UserProfile } from '@xq/core';
import type { Database, EmailCodesTable, UsersTable } from './db';

export const newId = (n = 12) => randomBytes(n).toString('base64url').slice(0, n);

export interface TokenClaims {
  sub: string;
  name: string;
  guest: boolean;
}

export const nameSchema = z
  .string()
  .trim()
  .min(2, '用户名至少 2 个字符')
  .max(16, '用户名最多 16 个字符')
  .regex(/^[\p{L}\p{N}_-]+$/u, '用户名只能包含文字、数字、下划线和连字符');

export const passwordSchema = z.string().min(6, '密码至少 6 位').max(128, '密码最多 128 位');

export const emailSchema = z.string().trim().email('邮箱格式无效').max(120, '邮箱过长');

export const codeSchema = z.string().trim().regex(/^\d{6}$/, '请输入 6 位数字验证码');

export const registerSchema = z.object({
  email: emailSchema,
  code: codeSchema,
  name: nameSchema,
  password: passwordSchema,
});

export type EmailCodePurpose = 'register' | 'bind_email' | 'reset_password';

export const EMAIL_CODE_TTL_MS = 10 * 60_000;
export const EMAIL_CODE_COOLDOWN_MS = 60_000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

export class Auth {
  constructor(
    private db: Database,
    private secret: string,
    private codeCooldownMs = EMAIL_CODE_COOLDOWN_MS,
  ) {}

  sign(c: TokenClaims) {
    return jwt.sign(c, this.secret, { expiresIn: c.guest ? '7d' : '30d' });
  }

  verifyToken(token: string | undefined | null): TokenClaims | null {
    if (!token) return null;
    try {
      const d = jwt.verify(token, this.secret) as TokenClaims;
      return d && typeof d.sub === 'string' ? d : null;
    } catch {
      return null;
    }
  }

  private hashEmailCode(id: string, purpose: EmailCodePurpose, emailLower: string, code: string): string {
    return createHmac('sha256', this.secret).update(`${id}:${purpose}:${emailLower}:${code}`).digest('hex');
  }

  async register(name: string, password: string, email: string, code: string) {
    const trimmedEmail = email.trim();
    const emailLower = trimmedEmail.toLowerCase();
    const lower = name.toLowerCase();
    const codeRow = await this.verifyEmailCode({ email: trimmedEmail, purpose: 'register', code });
    const passwordHash = await hash(password);
    return this.db.transaction().execute(async (trx) => {
      const nameExists = await trx.selectFrom('users').select('id').where('name_lower', '=', lower).executeTakeFirst();
      if (nameExists) throw new HttpError(409, '用户名已被占用');
      const emailExists = await trx.selectFrom('users').select('id').where('email_lower', '=', emailLower).executeTakeFirst();
      if (emailExists) throw new HttpError(409, '该邮箱已注册账号');
      const consumed = await trx
        .updateTable('email_codes')
        .set({ used_at: Date.now() })
        .where('id', '=', codeRow.id)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      if (!Number(consumed.numUpdatedRows)) throw new HttpError(400, '验证码已使用，请重新获取');
      const row: UsersTable = {
        id: newId(),
        name,
        name_lower: lower,
        password_hash: passwordHash,
        avatar: null,
        email: trimmedEmail,
        email_lower: emailLower,
        rating: 1500,
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        created_at: Date.now(),
      };
      await trx.insertInto('users').values(row).execute();
      return row;
    });
  }

  async login(identifier: string, password: string) {
    const lower = identifier.trim().toLowerCase();
    const row = lower.includes('@')
      ? await this.db.selectFrom('users').selectAll().where('email_lower', '=', lower).executeTakeFirst()
      : await this.db.selectFrom('users').selectAll().where('name_lower', '=', lower).executeTakeFirst();
    if (!row || !(await verify(row.password_hash, password))) throw new HttpError(401, '用户名或密码错误');
    return row;
  }

  async changeName(userId: string, name: string): Promise<UsersTable> {
    const current = await this.db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst();
    if (!current) throw new HttpError(401, '账号不存在');
    const lower = name.toLowerCase();
    if (current.name === name) return current;
    const conflict = await this.db
      .selectFrom('users')
      .select('id')
      .where('name_lower', '=', lower)
      .where('id', '!=', userId)
      .executeTakeFirst();
    if (conflict) throw new HttpError(409, '用户名已被占用');
    await this.db.updateTable('users').set({ name, name_lower: lower }).where('id', '=', userId).execute();
    return { ...current, name, name_lower: lower };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst();
    if (!user) throw new HttpError(401, '账号不存在');
    if (!(await verify(user.password_hash, currentPassword))) {
      throw new HttpError(400, '当前密码错误');
    }
    if (currentPassword === newPassword) {
      throw new HttpError(400, '新密码不能与当前密码相同');
    }
    const passwordHash = await hash(newPassword);
    await this.db.updateTable('users').set({ password_hash: passwordHash }).where('id', '=', userId).execute();
  }

  async createEmailCode(opts: { userId: string | null; email: string; purpose: EmailCodePurpose }): Promise<{ id: string; code: string }> {
    const now = Date.now();
    const emailLower = opts.email.trim().toLowerCase();
    const latest = await this.db
      .selectFrom('email_codes')
      .select(['created_at'])
      .where('email_lower', '=', emailLower)
      .where('purpose', '=', opts.purpose)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (latest) {
      const waitMs = Number(latest.created_at) + this.codeCooldownMs - now;
      if (waitMs > 0) {
        throw new HttpError(429, `发送过于频繁，请 ${Math.ceil(waitMs / 1000)} 秒后再试`);
      }
    }
    const id = newId(16);
    const code = String(randomInt(100000, 1000000));
    const row: EmailCodesTable = {
      id,
      user_id: opts.userId,
      email_lower: emailLower,
      purpose: opts.purpose,
      code_hash: this.hashEmailCode(id, opts.purpose, emailLower, code),
      attempts: 0,
      expires_at: now + EMAIL_CODE_TTL_MS,
      used_at: null,
      created_at: now,
    };
    await this.db
      .updateTable('email_codes')
      .set({ used_at: now })
      .where('email_lower', '=', emailLower)
      .where('purpose', '=', opts.purpose)
      .where('used_at', 'is', null)
      .execute();
    await this.db.insertInto('email_codes').values(row).execute();
    return { id, code };
  }

  async deleteEmailCode(id: string): Promise<void> {
    await this.db.deleteFrom('email_codes').where('id', '=', id).execute();
  }

  async verifyEmailCode(opts: { email: string; purpose: EmailCodePurpose; code: string; userId?: string }): Promise<EmailCodesTable> {
    const now = Date.now();
    const emailLower = opts.email.trim().toLowerCase();
    let query = this.db
      .selectFrom('email_codes')
      .selectAll()
      .where('email_lower', '=', emailLower)
      .where('purpose', '=', opts.purpose)
      .where('used_at', 'is', null)
      .orderBy('created_at', 'desc')
      .limit(1);
    if (opts.userId) query = query.where('user_id', '=', opts.userId);
    const row = await query.executeTakeFirst();
    if (!row || Number(row.expires_at) < now) {
      throw new HttpError(400, '验证码无效或已过期，请重新获取');
    }
    if (Number(row.attempts) >= EMAIL_CODE_MAX_ATTEMPTS) {
      throw new HttpError(400, '验证码错误次数过多，请重新获取');
    }
    const expected = Buffer.from(row.code_hash, 'hex');
    const actual = Buffer.from(this.hashEmailCode(row.id, opts.purpose, emailLower, opts.code.trim()), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      await this.db
        .updateTable('email_codes')
        .set({ attempts: Number(row.attempts) + 1 })
        .where('id', '=', row.id)
        .execute();
      throw new HttpError(400, '验证码错误');
    }
    return row;
  }

  async bindEmail(userId: string, email: string, code: string): Promise<UsersTable> {
    const trimmed = email.trim();
    const emailLower = trimmed.toLowerCase();
    const codeRow = await this.verifyEmailCode({ email: trimmed, purpose: 'bind_email', code, userId });
    return this.db.transaction().execute(async (trx) => {
      const conflict = await trx
        .selectFrom('users')
        .select('id')
        .where('email_lower', '=', emailLower)
        .where('id', '!=', userId)
        .executeTakeFirst();
      if (conflict) throw new HttpError(409, '该邮箱已被其他账号绑定');
      const consumed = await trx
        .updateTable('email_codes')
        .set({ used_at: Date.now() })
        .where('id', '=', codeRow.id)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      if (!Number(consumed.numUpdatedRows)) throw new HttpError(400, '验证码已使用，请重新获取');
      const updated = await trx
        .updateTable('users')
        .set({ email: trimmed, email_lower: emailLower })
        .where('id', '=', userId)
        .executeTakeFirst();
      if (!Number(updated.numUpdatedRows)) throw new HttpError(401, '账号不存在');
      return trx.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirstOrThrow();
    });
  }

  async resetPasswordByEmail(email: string, code: string, newPassword: string): Promise<UsersTable> {
    const trimmed = email.trim();
    const codeRow = await this.verifyEmailCode({ email: trimmed, purpose: 'reset_password', code });
    if (!codeRow.user_id) throw new HttpError(400, '验证码无效');
    const passwordHash = await hash(newPassword);
    return this.db.transaction().execute(async (trx) => {
      const consumed = await trx
        .updateTable('email_codes')
        .set({ used_at: Date.now() })
        .where('id', '=', codeRow.id)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      if (!Number(consumed.numUpdatedRows)) throw new HttpError(400, '验证码已使用，请重新获取');
      const user = await trx.selectFrom('users').selectAll().where('id', '=', codeRow.user_id!).executeTakeFirst();
      if (!user) throw new HttpError(404, '账号不存在');
      await trx.updateTable('users').set({ password_hash: passwordHash }).where('id', '=', user.id).execute();
      return { ...user, password_hash: passwordHash };
    });
  }

  guest(): TokenClaims {
    return { sub: 'g_' + newId(10), name: '游客' + String(Math.floor(Math.random() * 9000) + 1000), guest: true };
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function toProfile(u: UsersTable): UserProfile {
  return {
    id: u.id,
    name: u.name,
    avatar: u.avatar,
    rating: Number(u.rating),
    guest: false,
    games: Number(u.games),
    wins: Number(u.wins),
    losses: Number(u.losses),
    draws: Number(u.draws),
    createdAt: Number(u.created_at),
  };
}

export function toSelfProfile(u: UsersTable): UserProfile {
  return {
    ...toProfile(u),
    email: u.email,
  };
}

export const GUEST_RATING = 1500;

export function guestUser(c: TokenClaims): PublicUser {
  return { id: c.sub, name: c.name, rating: GUEST_RATING, guest: true };
}
