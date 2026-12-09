import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { createDb, migrate } from '../src/db';

describe('旧账号数据库升级', () => {
  it('保留原账号并补充头像字段，重复启动也正常', async () => {
    const db = createDb(':memory:');
    try {
      await db.schema.createTable('users')
        .addColumn('id', 'varchar(32)', (column) => column.primaryKey())
        .addColumn('name', 'varchar(32)', (column) => column.notNull())
        .addColumn('name_lower', 'varchar(32)', (column) => column.notNull().unique())
        .addColumn('password_hash', 'text', (column) => column.notNull())
        .addColumn('rating', 'integer', (column) => column.notNull().defaultTo(1500))
        .addColumn('games', 'integer', (column) => column.notNull().defaultTo(0))
        .addColumn('wins', 'integer', (column) => column.notNull().defaultTo(0))
        .addColumn('losses', 'integer', (column) => column.notNull().defaultTo(0))
        .addColumn('draws', 'integer', (column) => column.notNull().defaultTo(0))
        .addColumn('created_at', 'bigint', (column) => column.notNull())
        .execute();
      await sql`insert into users (id, name, name_lower, password_hash, rating, games, wins, losses, draws, created_at)
        values ('existing', '老用户', '老用户', 'hash', 1520, 3, 2, 1, 0, 1)`.execute(db);
      await migrate(db);
      await migrate(db);
      const user = await db.selectFrom('users').selectAll().where('id', '=', 'existing').executeTakeFirstOrThrow();
      expect(user).toMatchObject({ name: '老用户', rating: 1520, games: 3, avatar: null, email: null, email_lower: null });
    } finally {
      await db.destroy();
    }
  });
});
