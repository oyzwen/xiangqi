import { Kysely, PostgresDialect, SqliteDialect, sql, type Generated } from 'kysely';
import SQLite from 'better-sqlite3';
import pg from 'pg';

export interface UsersTable {
  id: string;
  name: string;
  /** 小写用户名，用于唯一性 */
  name_lower: string;
  password_hash: string;
  avatar: string | null;
  email: string | null;
  /** 小写邮箱，用于唯一性 */
  email_lower: string | null;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  created_at: number;
}

export interface EmailCodesTable {
  id: string;
  user_id: string | null;
  email_lower: string;
  purpose: string; // 'bind_email' | 'reset_password'
  code_hash: string;
  attempts: number;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

export interface GamesTable {
  id: string;
  red_id: string;
  black_id: string;
  red_name: string;
  black_name: string;
  red_rating: number;
  black_rating: number;
  red_delta: number;
  black_delta: number;
  result: string; // 1-0 / 0-1 / 1/2-1/2
  reason: string;
  rated: number; // 0/1
  tc: string;
  start_fen: string;
  moves: string; // 空格分隔的 ICCS
  move_count: number;
  created_at: number;
  seq: Generated<number>;
}

export interface DB {
  users: UsersTable;
  games: GamesTable;
  email_codes: EmailCodesTable;
}

export type Database = Kysely<DB>;

/** DATABASE_URL 以 postgres:// 开头时用 PostgreSQL，否则为 SQLite 文件路径（默认 data.db，测试用 :memory:） */
export function createDb(url = process.env.DATABASE_URL ?? 'data.db'): Database {
  if (/^postgres(ql)?:\/\//.test(url)) {
    return new Kysely<DB>({ dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: url, max: 10 }) }) });
  }
  const sqlite = new SQLite(url);
  sqlite.pragma('journal_mode = WAL');
  return new Kysely<DB>({ dialect: new SqliteDialect({ database: sqlite }) });
}

export async function migrate(db: Database) {
  const isPg = (db as unknown as { getExecutor(): { adapter: { constructor: { name: string } } } })
    .getExecutor()
    .adapter.constructor.name.includes('Postgres');
  await db.schema
    .createTable('users')
    .ifNotExists()
    .addColumn('id', 'varchar(32)', (c) => c.primaryKey())
    .addColumn('name', 'varchar(32)', (c) => c.notNull())
    .addColumn('name_lower', 'varchar(32)', (c) => c.notNull().unique())
    .addColumn('password_hash', 'text', (c) => c.notNull())
    .addColumn('avatar', 'text')
    .addColumn('email', 'varchar(128)')
    .addColumn('email_lower', 'varchar(128)')
    .addColumn('rating', 'integer', (c) => c.notNull().defaultTo(1500))
    .addColumn('games', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('wins', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('losses', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('draws', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'bigint', (c) => c.notNull())
    .execute();
  const users = (await db.introspection.getMetadata()).tables.find((table) => table.name === 'users');
  if (users && !users.columns.some((column) => column.name === 'avatar')) {
    await db.schema.alterTable('users').addColumn('avatar', 'text').execute();
  }
  if (users && !users.columns.some((column) => column.name === 'email')) {
    await db.schema.alterTable('users').addColumn('email', 'varchar(128)').execute();
  }
  if (users && !users.columns.some((column) => column.name === 'email_lower')) {
    await db.schema.alterTable('users').addColumn('email_lower', 'varchar(128)').execute();
  }
  await db.schema.createIndex('users_email_lower').ifNotExists().unique().on('users').column('email_lower').execute();
  await db.schema
    .createTable('email_codes')
    .ifNotExists()
    .addColumn('id', 'varchar(32)', (c) => c.primaryKey())
    .addColumn('user_id', 'varchar(32)')
    .addColumn('email_lower', 'varchar(128)', (c) => c.notNull())
    .addColumn('purpose', 'varchar(32)', (c) => c.notNull())
    .addColumn('code_hash', 'varchar(128)', (c) => c.notNull())
    .addColumn('attempts', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('expires_at', 'bigint', (c) => c.notNull())
    .addColumn('used_at', 'bigint')
    .addColumn('created_at', 'bigint', (c) => c.notNull())
    .execute();
  await db.schema.createIndex('email_codes_lookup').ifNotExists().on('email_codes').columns(['email_lower', 'purpose', 'created_at']).execute();
  await db.schema
    .createTable('games')
    .ifNotExists()
    .addColumn('seq', isPg ? 'serial' : 'integer', (c) => (isPg ? c.primaryKey() : c.primaryKey().autoIncrement()))
    .addColumn('id', 'varchar(32)', (c) => c.notNull().unique())
    .addColumn('red_id', 'varchar(32)', (c) => c.notNull())
    .addColumn('black_id', 'varchar(32)', (c) => c.notNull())
    .addColumn('red_name', 'varchar(32)', (c) => c.notNull())
    .addColumn('black_name', 'varchar(32)', (c) => c.notNull())
    .addColumn('red_rating', 'integer', (c) => c.notNull())
    .addColumn('black_rating', 'integer', (c) => c.notNull())
    .addColumn('red_delta', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('black_delta', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('result', 'varchar(8)', (c) => c.notNull())
    .addColumn('reason', 'varchar(32)', (c) => c.notNull())
    .addColumn('rated', 'integer', (c) => c.notNull())
    .addColumn('tc', 'varchar(16)', (c) => c.notNull())
    .addColumn('start_fen', 'text', (c) => c.notNull())
    .addColumn('moves', 'text', (c) => c.notNull())
    .addColumn('move_count', 'integer', (c) => c.notNull())
    .addColumn('created_at', 'bigint', (c) => c.notNull())
    .execute();
  await db.schema.createIndex('games_red').ifNotExists().on('games').column('red_id').execute();
  await db.schema.createIndex('games_black').ifNotExists().on('games').column('black_id').execute();
  await sql`select 1`.execute(db);
}
